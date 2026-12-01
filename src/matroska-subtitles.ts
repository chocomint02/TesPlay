// Reads text subtitles that are built into Matroska (MKV/WebM) files.
//
// The player engine already downloads the file's clusters as it plays. Subtitle
// blocks sit inside those clusters next to the video and audio they belong to,
// so instead of downloading the file a second time we watch the bytes the engine
// fetches and copy out only the subtitle blocks. Built-in subtitles are always
// timed to the file, which is why they are the safest automatic choice.

import type { PlayerSubtitleCue } from '@canvas-stream-player/contracts';

export type EmbeddedSubtitleTrack = {
  id: string;
  number: number;
  language: string | null;
  name: string | null;
  codec: 'srt' | 'ass' | 'webvtt';
  default: boolean;
  forced: boolean;
  hearingImpaired: boolean;
};
export type MatroskaHeader = { timestampScale: number; tracks: EmbeddedSubtitleTrack[] };

const ID = {
  EBML: 0x1a45dfa3, Segment: 0x18538067, Info: 0x1549a966, TimestampScale: 0x2ad7b1, Tracks: 0x1654ae6b,
  TrackEntry: 0xae, TrackNumber: 0xd7, TrackType: 0x83, CodecID: 0x86, Language: 0x22b59c, LanguageBCP47: 0x22b59d,
  Name: 0x536e, FlagDefault: 0x88, FlagForced: 0x55aa, FlagEnabled: 0xb9, FlagHearingImpaired: 0x55ab,
  Cluster: 0x1f43b675, Timestamp: 0xe7, SimpleBlock: 0xa3, BlockGroup: 0xa0, Block: 0xa1, BlockDuration: 0x9b,
} as const;
const CODECS: Record<string, EmbeddedSubtitleTrack['codec']> = { 'S_TEXT/UTF8': 'srt', 'S_TEXT/ASCII': 'srt', 'S_TEXT/ASS': 'ass', 'S_TEXT/SSA': 'ass', 'S_TEXT/WEBVTT': 'webvtt' };
const UNKNOWN_SIZE = -1;
const decoder = new TextDecoder();

/** EBML element ID (marker bits kept), or null when the bytes cannot start one. */
function readId(bytes: Uint8Array, at: number): { value: number; length: number } | null {
  const first = bytes[at];
  if (first === undefined) return null;
  const length = first >= 0x80 ? 1 : first >= 0x40 ? 2 : first >= 0x20 ? 3 : first >= 0x10 ? 4 : 0;
  if (!length || at + length > bytes.length) return null;
  let value = 0;
  for (let i = 0; i < length; i++) value = value * 256 + bytes[at + i];
  return { value, length };
}
/** EBML variable-size integer (marker bit removed). All-ones means "unknown size". */
function readSize(bytes: Uint8Array, at: number): { value: number; length: number } | null {
  const first = bytes[at];
  if (first === undefined || first === 0) return null;
  let length = 1;
  while (!(first & (0x80 >> (length - 1)))) length++;
  if (length > 8 || at + length > bytes.length) return null;
  let value = first & (0xff >> length), allOnes = value === (0xff >> length);
  for (let i = 1; i < length; i++) { value = value * 256 + bytes[at + i]; if (bytes[at + i] !== 0xff) allOnes = false; }
  return { value: allOnes ? UNKNOWN_SIZE : value, length };
}
function readUint(bytes: Uint8Array, at: number, size: number) {
  let value = 0;
  for (let i = 0; i < size; i++) value = value * 256 + bytes[at + i];
  return value;
}
const readString = (bytes: Uint8Array, at: number, size: number) => decoder.decode(bytes.subarray(at, at + size)).replace(/\0+$/, '');

function* children(bytes: Uint8Array, start: number, end: number) {
  let at = start;
  while (at < end) {
    const id = readId(bytes, at); if (!id) return;
    const size = readSize(bytes, at + id.length); if (!size) return;
    const data = at + id.length + size.length;
    const stop = size.value === UNKNOWN_SIZE ? end : Math.min(end, data + size.value);
    yield { id: id.value, data, end: stop, complete: size.value !== UNKNOWN_SIZE && data + size.value <= end };
    at = stop;
  }
}

/** Parses the file header (the first few hundred KB) for its text subtitle tracks. Returns null for non-Matroska files. */
export function parseMatroskaHeader(bytes: Uint8Array): MatroskaHeader | null {
  if (readId(bytes, 0)?.value !== ID.EBML) return null;
  let timestampScale = 1_000_000;
  const tracks: EmbeddedSubtitleTrack[] = [];
  let sawTracks = false;
  for (const top of children(bytes, 0, bytes.length)) {
    if (top.id !== ID.Segment) continue;
    for (const element of children(bytes, top.data, top.end)) {
      if (element.id === ID.Cluster) break;
      if (element.id === ID.Info) for (const field of children(bytes, element.data, element.end))
        if (field.id === ID.TimestampScale) timestampScale = readUint(bytes, field.data, field.end - field.data) || timestampScale;
      if (element.id === ID.Tracks && element.complete) {
        sawTracks = true;
        for (const entry of children(bytes, element.data, element.end)) {
          if (entry.id !== ID.TrackEntry) continue;
          let number = 0, type = 0, codec = '', language = 'eng', bcp47 = '', name = '', isDefault = true, forced = false, enabled = true, hearingImpaired = false;
          for (const field of children(bytes, entry.data, entry.end)) {
            const size = field.end - field.data;
            if (field.id === ID.TrackNumber) number = readUint(bytes, field.data, size);
            else if (field.id === ID.TrackType) type = readUint(bytes, field.data, size);
            else if (field.id === ID.CodecID) codec = readString(bytes, field.data, size);
            else if (field.id === ID.Language) language = readString(bytes, field.data, size);
            else if (field.id === ID.LanguageBCP47) bcp47 = readString(bytes, field.data, size);
            else if (field.id === ID.Name) name = readString(bytes, field.data, size).slice(0, 200);
            else if (field.id === ID.FlagDefault) isDefault = readUint(bytes, field.data, size) === 1;
            else if (field.id === ID.FlagForced) forced = readUint(bytes, field.data, size) === 1;
            else if (field.id === ID.FlagEnabled) enabled = readUint(bytes, field.data, size) === 1;
            else if (field.id === ID.FlagHearingImpaired) hearingImpaired = readUint(bytes, field.data, size) === 1;
          }
          const kind = CODECS[codec];
          if (type !== 0x11 || !kind || !number || !enabled) continue;
          const lang = (bcp47 || language || '').trim();
          tracks.push({
            id: `embedded-${number}`, number, codec: kind, name: name || null,
            language: lang && lang !== 'und' ? lang : null, default: isDefault, forced,
            hearingImpaired: hearingImpaired || /\b(sdh|cc|hearing|hi)\b/i.test(name),
          });
        }
      }
    }
    break;
  }
  return sawTracks ? { timestampScale, tracks } : null;
}

/** Plain text of one subtitle block, by codec. */
export function blockText(payload: string, codec: EmbeddedSubtitleTrack['codec']) {
  let value = payload;
  if (codec === 'ass') {
    // Matroska stores ASS events as "ReadOrder,Layer,Style,Name,MarginL,MarginR,MarginV,Effect,Text".
    const parts = value.split(',');
    value = parts.length >= 9 ? parts.slice(8).join(',') : value;
    // Drawing commands draw shapes, not words.
    if (/\{[^}]*\\p[1-9]/.test(value)) return '';
    value = value.replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').replace(/\\h/g, ' ');
  } else value = value.replace(/<\/?(?:i|b|u|font|c)(?:\s[^>]*)?>/gi, '').replace(/\{\\[^}]*\}/g, '');
  return value.replace(/\r/g, '').split('\n').map(line => line.trim()).filter(Boolean).join('\n').slice(0, 8000);
}

type CueSink = (trackNumber: number, startSeconds: number, durationSeconds: number | null, payload: Uint8Array) => void;

/**
 * Incremental parser for one HTTP response body. It skips video and audio
 * blocks without copying them and hands subtitle blocks to the sink.
 * A body that starts mid-cluster resynchronises at the next cluster.
 */
export class ClusterScanner {
  private pending = new Uint8Array(0);
  private base = 0; // Stream position of pending[0].
  private skipTo = 0; // Stream position up to which bytes are ignored.
  private state: 'sync' | 'top' | 'cluster' = 'sync';
  private clusterEnd = Infinity;
  private clusterTime = 0;
  private group: { end: number; track: number; time: number; duration: number | null; payload: Uint8Array | null } | null = null;
  constructor(private wanted: (track: number) => boolean, private timestampScale: number, private sink: CueSink) {}

  push(chunk: Uint8Array) {
    let bytes = chunk, base = this.base + this.pending.length;
    if (this.pending.length) {
      const joined = new Uint8Array(this.pending.length + chunk.length);
      joined.set(this.pending); joined.set(chunk, this.pending.length);
      bytes = joined; base = this.base;
    }
    let at = Math.max(0, this.skipTo - base);
    for (let guard = 0; guard < 200000 && at < bytes.length; guard++) {
      const next = this.step(bytes, at, base + at);
      if (next === null) break;
      at = next;
      if (this.skipTo > base + at) at = Math.min(bytes.length, this.skipTo - base);
    }
    const end = base + bytes.length;
    if (at >= bytes.length) { this.pending = new Uint8Array(0); this.base = end; return; }
    // Unfinished element header or subtitle block: keep it (bounded) for the next chunk.
    if (bytes.length - at > 256 * 1024) { this.state = 'sync'; this.pending = new Uint8Array(0); this.base = end; return; }
    this.pending = bytes.slice(at); this.base = base + at;
  }

  private settle(position: number) {
    if (this.group && position >= this.group.end) {
      const group = this.group; this.group = null;
      if (group.payload) this.sink(group.track, group.time, group.duration, group.payload);
    }
    if (this.state === 'cluster' && position >= this.clusterEnd) this.state = 'top';
  }

  /** Returns the next offset in bytes, or null when more bytes are needed. */
  private step(bytes: Uint8Array, at: number, position: number): number | null {
    this.settle(position);
    if (this.state === 'sync') {
      for (let i = at; i + 4 <= bytes.length; i++) {
        if (bytes[i] !== 0x1f || bytes[i + 1] !== 0x43 || bytes[i + 2] !== 0xb6 || bytes[i + 3] !== 0x75) continue;
        if (i + 20 > bytes.length) return i === at ? null : i;
        const size = readSize(bytes, i + 4);
        if (!size) continue;
        // A real cluster starts with its timestamp, sometimes after a CRC-32 element.
        let first = i + 4 + size.length;
        if (bytes[first] === 0xbf && bytes[first + 1] === 0x84) first += 6;
        if (bytes[first] !== 0xe7) continue;
        this.state = 'top';
        return i;
      }
      return Math.max(at, bytes.length - 3) === at ? null : Math.max(at, bytes.length - 3);
    }
    if (bytes.length - at < 12) {
      // Element headers are at most 12 bytes; wait for more unless this is the true end.
      const id = readId(bytes, at), size = id && readSize(bytes, at + id.length);
      if (!id || !size) return null;
    }
    const id = readId(bytes, at);
    const size = id && readSize(bytes, at + id.length);
    if (!id || !size) { this.state = 'sync'; this.group = null; return at + 1; }
    const data = at + id.length + size.length, dataPosition = position + id.length + size.length;
    const known = size.value !== UNKNOWN_SIZE;
    if (id.value === ID.Cluster) {
      this.state = 'cluster'; this.group = null;
      this.clusterEnd = known ? dataPosition + size.value : Infinity;
      return data;
    }
    if (this.state === 'top') {
      // Cues, tags and other top-level elements between clusters.
      if (!known) { this.state = 'sync'; return data; }
      this.skipTo = dataPosition + size.value;
      return data;
    }
    if (!known) { this.state = 'sync'; this.group = null; return data; }
    const whole = data + size.value;
    if (id.value === ID.BlockGroup) {
      this.group = { end: dataPosition + size.value, track: 0, time: 0, duration: null, payload: null };
      return data;
    }
    if (id.value === ID.Timestamp || id.value === ID.BlockDuration) {
      if (whole > bytes.length) return null;
      const value = readUint(bytes, data, size.value);
      if (id.value === ID.Timestamp) this.clusterTime = value;
      else if (this.group) this.group.duration = value * this.timestampScale / 1e9;
      return whole;
    }
    if (id.value === ID.SimpleBlock || id.value === ID.Block) {
      const track = readSize(bytes, data);
      if (!track) return data + 8 > bytes.length ? null : (this.state = 'sync', at + 1);
      if (!this.wanted(track.value) || size.value > 64 * 1024) { this.skipTo = dataPosition + size.value; return data; }
      if (whole > bytes.length) return null;
      const header = data + track.length;
      const relative = ((bytes[header] << 8) | bytes[header + 1]) << 16 >> 16;
      const laced = (bytes[header + 2] & 0x06) !== 0;
      const payload = bytes.slice(header + 3, whole);
      const time = (this.clusterTime + relative) * this.timestampScale / 1e9;
      if (laced) { /* Laced subtitle blocks do not occur in practice. */ }
      else if (id.value === ID.Block && this.group) Object.assign(this.group, { track: track.value, time, payload });
      else this.sink(track.value, time, null, payload);
      return whole;
    }
    this.skipTo = dataPosition + size.value;
    return data;
  }
}

/** Cues collected per built-in track, kept sorted and de-duplicated across re-reads. */
export class EmbeddedCueStore {
  private cues = new Map<number, Map<string, PlayerSubtitleCue>>();
  private sorted = new Map<number, PlayerSubtitleCue[]>();
  private listeners = new Set<() => void>();
  private notifyTimer: ReturnType<typeof setTimeout> | undefined;
  constructor(public readonly header: MatroskaHeader) {}

  add: CueSink = (trackNumber, start, duration, payload) => {
    const track = this.header.tracks.find(candidate => candidate.number === trackNumber);
    if (!track || !(start >= 0)) return;
    const text = blockText(decoder.decode(payload), track.codec);
    if (!text) return;
    const key = `${Math.round(start * 1000)}:${text}`;
    let map = this.cues.get(trackNumber);
    if (!map) { map = new Map(); this.cues.set(trackNumber, map); }
    if (map.has(key) || map.size >= 20000) return;
    map.set(key, { id: `${track.id}-${key.slice(0, 200)}`, startSeconds: start, endSeconds: start + (duration && duration > 0 ? Math.min(duration, 30) : 4), text });
    this.sorted.delete(trackNumber);
    if (this.notifyTimer === undefined) this.notifyTimer = setTimeout(() => { this.notifyTimer = undefined; for (const listener of this.listeners) listener(); }, 250);
  };

  cuesFor(trackNumber: number): PlayerSubtitleCue[] {
    let list = this.sorted.get(trackNumber);
    if (!list) {
      list = [...(this.cues.get(trackNumber)?.values() || [])].sort((a, b) => a.startSeconds - b.startSeconds);
      this.sorted.set(trackNumber, list);
    }
    return list;
  }
  count(trackNumber: number) { return this.cues.get(trackNumber)?.size || 0; }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  dispose() { clearTimeout(this.notifyTimer); this.listeners.clear(); }
}

const CONTENT_RANGE = /^bytes (\d+)-\d+\/(?:\d+|\*)$/;

/**
 * Reads the playing file's header, and wraps the engine's fetch so the subtitle
 * blocks of every media response it reads are collected.
 */
export async function createEmbeddedSubtitleReader(mediaUrl: string, fetchFn: typeof fetch, signal: AbortSignal) {
  const target = new URL(mediaUrl, location.href);
  const response = await fetchFn(target.href, { headers: { Range: 'bytes=0-524287' }, credentials: 'same-origin', signal });
  if (!response.ok || !response.body) { void response.body?.cancel().catch(() => undefined); return null; }
  // Read only what was asked for, even if the server ignored the range.
  const reader = response.body.getReader(), parts: Uint8Array[] = [];
  let length = 0;
  while (length < 524288) { const { done, value } = await reader.read(); if (done) break; parts.push(value); length += value.length; }
  void reader.cancel().catch(() => undefined);
  const bytes = new Uint8Array(Math.min(length, 524288));
  let offset = 0;
  for (const part of parts) { const slice = part.subarray(0, bytes.length - offset); bytes.set(slice, offset); offset += slice.length; if (offset >= bytes.length) break; }
  const header = parseMatroskaHeader(bytes);
  if (!header?.tracks.length) return null;
  const store = new EmbeddedCueStore(header);
  const wanted = new Set(header.tracks.map(track => track.number));
  const tap: typeof fetch = async (input, init) => {
    const result = await fetchFn(input, init);
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.pathname !== target.pathname || url.origin !== target.origin || !result.body || ![200, 206].includes(result.status)) return result;
    const start = result.status === 206 ? Number(CONTENT_RANGE.exec(result.headers.get('content-range') || '')?.[1] ?? NaN) : 0;
    if (!Number.isFinite(start)) return result;
    const scanner = new ClusterScanner(track => wanted.has(track), header.timestampScale, store.add);
    let healthy = true;
    const copy = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        controller.enqueue(chunk);
        // Subtitles are a bonus: a parse problem must never disturb playback.
        if (healthy) try { scanner.push(chunk); } catch { healthy = false; }
      },
    });
    return new Response(result.body.pipeThrough(copy), { status: result.status, statusText: result.statusText, headers: result.headers });
  };
  return { header, store, fetch: tap };
}
