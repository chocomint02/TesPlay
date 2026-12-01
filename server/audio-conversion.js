import { spawn as spawnProcess, execFile } from "node:child_process";
import { promisify } from "node:util";
import { httpError } from "./security.js";

// Browser playback cannot decode some common film audio (AC-3, E-AC-3/DD+,
// DTS, TrueHD). For those sources the screen keeps the original video and
// plays a converted audio stream beside it.
//
// The converted audio is constant-bitrate MP3: at 48 kHz and 192 kbit/s every
// frame is exactly 576 bytes and lasts 1152 samples (24 ms). That makes the
// stream behave like an ordinary seekable file: byte position and time map to
// each other exactly, so any range request becomes "convert from frame k". It
// is wrapped in a minimal MP4 index (constant sample size, one chunk), which
// lets the player's demuxer compute positions directly instead of scanning.
export const SAMPLE_RATE = 48000;
export const SAMPLES_PER_FRAME = 1152;
export const FRAME_BYTES = 576;
const FRAME_SECONDS = SAMPLES_PER_FRAME / SAMPLE_RATE;
// Decoded LAME output lags its input by this many samples (encoder plus decoder
// delay). Starting the conversion this much later in the source cancels it, so
// converted audio stays aligned with the video from any starting point.
const ENCODER_DELAY_SECONDS = 1105 / SAMPLE_RATE;
export const MAX_CONVERTED_SECONDS = 6 * 3600;
// How far the converter may run ahead of what the player has asked for, and how
// much already-sent audio is kept for small backward reads and re-requests.
const LOOKAHEAD_BYTES = 2 * 1024 * 1024; // about 87 seconds
const RETAINED_BYTES = 1024 * 1024;
const IDLE_CLOSE_MS = 2 * 60_000;

const execute = promisify(execFile);

function box(type, ...parts) {
  const body = Buffer.concat(parts);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(body.length + 8, 0);
  header.write(type, 4, "latin1");
  return Buffer.concat([header, body]);
}
const fullBox = (type, version, flags, ...parts) => {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(((version & 0xff) << 24) | (flags & 0xffffff), 0);
  return box(type, head, ...parts);
};
const u32 = (...values) => {
  const out = Buffer.alloc(values.length * 4);
  values.forEach((value, index) => out.writeUInt32BE(value >>> 0, index * 4));
  return out;
};
const u16 = (...values) => {
  const out = Buffer.alloc(values.length * 2);
  values.forEach((value, index) => out.writeUInt16BE(value & 0xffff, index * 2));
  return out;
};
const MATRIX = u32(0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000);
function descriptor(tag, body) {
  // Four-byte length form, accepted by every MP4 reader.
  const size = body.length;
  return Buffer.concat([Buffer.from([tag, 0x80 | ((size >> 21) & 0x7f), 0x80 | ((size >> 14) & 0x7f), 0x80 | ((size >> 7) & 0x7f), size & 0x7f]), body]);
}

// The bytes before the audio frames: ftyp, moov and the mdat header.
export function convertedAudioHeader(frames) {
  const duration = frames * SAMPLES_PER_FRAME;
  const decoderConfig = Buffer.concat([
    Buffer.from([0x6b, 0x15]), // MPEG-1 audio (MP3); audio stream
    Buffer.from([(FRAME_BYTES >> 16) & 0xff, (FRAME_BYTES >> 8) & 0xff, FRAME_BYTES & 0xff]),
    u32(192000, 192000),
  ]);
  const esds = fullBox("esds", 0, 0, descriptor(0x03, Buffer.concat([
    u16(1), Buffer.from([0]), descriptor(0x04, decoderConfig), descriptor(0x06, Buffer.from([0x02])),
  ])));
  const mp4a = box("mp4a", Buffer.alloc(6), u16(1), Buffer.alloc(8), u16(2, 16, 0, 0), u32(SAMPLE_RATE * 65536), esds);
  const build = (chunkOffset) => {
    const stbl = box("stbl",
      fullBox("stsd", 0, 0, u32(1), mp4a),
      fullBox("stts", 0, 0, u32(1, frames, SAMPLES_PER_FRAME)),
      fullBox("stsc", 0, 0, u32(1, 1, frames, 1)),
      fullBox("stsz", 0, 0, u32(FRAME_BYTES, frames)),
      fullBox("stco", 0, 0, u32(1, chunkOffset)));
    const minf = box("minf", fullBox("smhd", 0, 0, u32(0)),
      box("dinf", fullBox("dref", 0, 0, u32(1), fullBox("url ", 0, 1))), stbl);
    const mdia = box("mdia",
      fullBox("mdhd", 0, 0, u32(0, 0, SAMPLE_RATE, duration), u16(0x55c4, 0)),
      fullBox("hdlr", 0, 0, u32(0), Buffer.from("soun"), u32(0, 0, 0), Buffer.from("SoundHandler\0")),
      minf);
    const trak = box("trak",
      fullBox("tkhd", 0, 3, u32(0, 0, 1, 0, duration, 0, 0), u16(0, 0, 0x0100, 0), MATRIX, u32(0, 0)),
      mdia);
    const moov = box("moov",
      fullBox("mvhd", 0, 0, u32(0, 0, SAMPLE_RATE, duration, 0x00010000), u16(0x0100, 0), u32(0, 0), MATRIX, u32(0, 0, 0, 0, 0, 0), u32(2)),
      trak);
    const ftyp = box("ftyp", Buffer.from("M4A "), u32(0), Buffer.from("M4A isomiso2mp41"));
    const mdatHeader = u32(8 + frames * FRAME_BYTES);
    return Buffer.concat([ftyp, moov, mdatHeader, Buffer.from("mdat")]);
  };
  // The chunk offset is the header's own length, which the offset does not change.
  return build(build(0).length);
}

export function convertedAudioLayout(durationSeconds) {
  const frames = Math.ceil(Math.min(durationSeconds, MAX_CONVERTED_SECONDS) / FRAME_SECONDS) + 1;
  const header = convertedAudioHeader(frames);
  return { frames, header, size: header.length + frames * FRAME_BYTES };
}

// Reads stream metadata. `input` is a file path or a loopback URL; network
// access is limited to plain HTTP so a source cannot make FFmpeg open other files.
export async function probeAudioSource({ ffprobe, input, network, signal, run = execute }) {
  const { stdout } = await run(ffprobe, [
    "-v", "error", "-protocol_whitelist", network ? "http,tcp" : "file",
    "-show_entries", "format=duration:stream=index,codec_type,codec_name,channels:stream_tags=language,title:stream_disposition=default",
    "-of", "json", input,
  ], { signal, timeout: 30_000, killSignal: "SIGKILL", maxBuffer: 1024 * 1024 });
  const data = JSON.parse(stdout);
  const duration = Number(data.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0)
    throw httpError(422, "This source does not report its length, so its audio cannot be converted.");
  const audio = (data.streams || []).filter((stream) => stream.codec_type === "audio").slice(0, 32).map((stream, ordinal) => ({
    ordinal,
    codec: String(stream.codec_name || "unknown").slice(0, 32),
    channels: Number.isInteger(stream.channels) ? stream.channels : null,
    language: typeof stream.tags?.language === "string" && /^[a-z]{2,3}$/i.test(stream.tags.language) && stream.tags.language !== "und" ? stream.tags.language.toLowerCase() : null,
    title: typeof stream.tags?.title === "string" ? stream.tags.title.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 80) : "",
    default: stream.disposition?.default === 1,
  }));
  if (!audio.length) throw httpError(422, "This source has no audio track to convert.");
  return { duration, audio };
}

let silentFrameCache;
// One silent frame, used to fill out the stream if the source's audio ends early.
async function silentFrame(ffmpeg, run = execute) {
  silentFrameCache ??= run(ffmpeg, [
    "-nostdin", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `anullsrc=r=${SAMPLE_RATE}:cl=stereo`,
    "-t", "0.5", "-c:a", "libmp3lame", "-b:a", "192k", "-write_xing", "0", "-id3v2_version", "0", "-f", "mp3", "pipe:1",
  ], { encoding: "buffer", timeout: 15_000, killSignal: "SIGKILL", maxBuffer: 1024 * 1024 })
    .then(({ stdout }) => {
      if (stdout.length < FRAME_BYTES * 6) throw new Error("FFmpeg did not produce MP3 audio.");
      return Buffer.from(stdout.subarray(FRAME_BYTES * 4, FRAME_BYTES * 5));
    })
    .catch((error) => { silentFrameCache = undefined; throw error; });
  return silentFrameCache;
}

// One converter process writing frames [startFrame, ...) into a window buffer.
class Encoder {
  constructor(startFrame) {
    this.base = startFrame * FRAME_BYTES; // data offset of chunks[0]
    this.chunks = [];
    this.buffered = 0;
    this.ended = false;
    this.failed = false; // FFmpeg stopped with an error rather than reaching the end of the audio
    this.waiters = new Set();
    this.process = null;
    this.furthest = this.base; // furthest byte a reader has asked this encoder for
    this.lastUsed = Date.now();
  }
  get end() { return this.base + this.buffered; }
  covers(position) { return position >= this.base && position <= this.end + LOOKAHEAD_BYTES; }
  notify() { for (const wake of this.waiters) wake(); this.waiters.clear(); }
  trim(keepFrom) {
    while (this.chunks.length && this.base + this.chunks[0].length <= keepFrom) {
      this.base += this.chunks[0].length;
      this.buffered -= this.chunks[0].length;
      this.chunks.shift();
    }
  }
  slice(from, max) {
    let offset = from - this.base;
    for (const chunk of this.chunks) {
      if (offset < chunk.length) return chunk.subarray(offset, offset + max);
      offset -= chunk.length;
    }
    return null;
  }
  // Resolves when more output arrives or the process ends; rejects if the reader leaves.
  wait(signal) {
    return new Promise((resolve, reject) => {
      const abort = () => { this.waiters.delete(wake); reject(signal.reason); };
      const wake = () => { signal.removeEventListener("abort", abort); resolve(); };
      this.waiters.add(wake);
      signal.addEventListener("abort", abort, { once: true });
    });
  }
}

// Two converters at most: the player normally reads one position, and briefly
// two around a seek. More would only compete for the same source.
const MAX_ENCODERS = 2;

export function createAudioConverter({ ffmpeg, input, network, ordinal, frames, header, spawn = spawnProcess, onIdle = () => {} }) {
  const dataBytes = frames * FRAME_BYTES;
  const encoders = new Set();
  let idleTimer = null, readers = 0, closed = false, filler = null;

  function stop(encoder) {
    encoders.delete(encoder);
    encoder.process?.kill("SIGKILL");
    encoder.ended = true;
    encoder.notify();
  }
  function start(frame) {
    if (encoders.size >= MAX_ENCODERS)
      stop([...encoders].sort((a, b) => a.lastUsed - b.lastUsed)[0]);
    const current = new Encoder(frame);
    encoders.add(current);
    const seconds = frame * FRAME_SECONDS + ENCODER_DELAY_SECONDS;
    const child = spawn(ffmpeg, [
      "-nostdin", "-hide_banner", "-loglevel", "error",
      "-protocol_whitelist", network ? "http,tcp" : "file",
      "-ss", seconds.toFixed(6), "-i", input,
      "-map", `0:a:${ordinal}`, "-vn", "-sn", "-dn", "-map_metadata", "-1",
      "-ac", "2", "-ar", String(SAMPLE_RATE),
      "-c:a", "libmp3lame", "-b:a", "192k", "-write_xing", "0", "-id3v2_version", "0",
      "-f", "mp3", "pipe:1",
    ], { stdio: ["ignore", "pipe", "pipe"] });
    current.process = child;
    child.stderr.on("data", () => {}); // drained; the exit code reports failures
    child.stdout.on("data", (chunk) => {
      current.chunks.push(chunk);
      current.buffered += chunk.length;
      current.notify();
      // Stay a bounded distance ahead of the player; the pipe then holds FFmpeg back.
      if (current.end - current.furthest > LOOKAHEAD_BYTES) child.stdout.pause();
    });
    child.on("error", () => { current.failed = true; current.ended = true; current.notify(); });
    child.on("close", (code, killed) => {
      if (code !== 0 && !killed) current.failed = true;
      current.ended = true;
      current.process = null;
      current.notify();
    });
    return current;
  }
  function pick(position) {
    for (const encoder of encoders) if (encoder.covers(position) && !(encoder.failed && position >= encoder.end)) return encoder;
    return start(Math.floor(position / FRAME_BYTES));
  }
  function advance(encoder, position) {
    encoder.furthest = Math.max(encoder.furthest, position);
    encoder.lastUsed = Date.now();
    if (encoder.process && encoder.end - encoder.furthest <= LOOKAHEAD_BYTES) encoder.process.stdout.resume();
  }
  function touch() {
    clearTimeout(idleTimer);
    if (readers === 0 && !closed)
      idleTimer = setTimeout(() => { for (const encoder of [...encoders]) stop(encoder); onIdle(); }, IDLE_CLOSE_MS);
  }

  // Writes data bytes [from, to] (offsets within the frame data) to `write`.
  async function streamData(from, to, write, signal) {
    let position = from, restarts = 0;
    while (position <= to) {
      signal.throwIfAborted();
      if (closed) throw httpError(410, "This converted audio stream was closed.");
      const current = pick(position);
      advance(current, position);
      const available = current.slice(position, to - position + 1);
      if (available?.length) {
        position += available.length;
        restarts = 0;
        advance(current, position);
        current.trim(position - RETAINED_BYTES);
        await write(available);
        continue;
      }
      if (current.failed) {
        // FFmpeg stopped early (usually the source connection). Start again from here, a couple of times.
        stop(current);
        if (++restarts > 2) throw httpError(502, "The audio could not be converted.");
        continue;
      }
      if (current.ended) {
        // The audio finished before the promised length: fill the remainder with silence.
        filler ??= await silentFrame(ffmpeg);
        const within = position % FRAME_BYTES;
        const piece = filler.subarray(within, Math.min(FRAME_BYTES, within + to - position + 1));
        position += piece.length;
        await write(piece);
        continue;
      }
      await current.wait(signal);
    }
  }

  return {
    size: header.length + dataBytes,
    // Streams bytes [start, end] of the virtual file through `write`.
    async stream(start, end, write, signal) {
      readers++;
      clearTimeout(idleTimer);
      try {
        if (start < header.length) {
          await write(header.subarray(start, Math.min(header.length, end + 1)));
          start = header.length;
        }
        if (start <= end) await streamData(start - header.length, end - header.length, write, signal);
      } finally {
        readers--;
        touch();
      }
    },
    close() {
      closed = true;
      clearTimeout(idleTimer);
      for (const encoder of [...encoders]) stop(encoder);
    },
    get processes() { return [...encoders].filter((encoder) => encoder.process).length; },
  };
}
