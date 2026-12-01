// Subtitle files come in many encodings. Decode them carefully so accented
// letters and punctuation survive, and repair text that was already garbled
// ("donâ€™t") by an earlier wrong conversion.

const utf8 = new TextDecoder("utf-8", { fatal: true });

// Older Windows code pages, chosen by the subtitle's language when a file is not UTF-8.
const legacyEncodings = {
  "windows-1250": ["cze", "ces", "cs", "pol", "pl", "hun", "hu", "slo", "slk", "sk", "slv", "sl", "hrv", "hr", "bos", "bs", "rum", "ron", "ro", "alb", "sqi", "sq", "srp"],
  "windows-1251": ["rus", "ru", "ukr", "uk", "bul", "bg", "bel", "be", "mac", "mkd", "mk", "scc"],
  "windows-1253": ["gre", "ell", "el"],
  "windows-1254": ["tur", "tr", "aze", "az"],
  "windows-1255": ["heb", "he"],
  "windows-1256": ["ara", "ar", "per", "fas", "fa", "urd", "ur"],
  "windows-1257": ["lit", "lt", "lav", "lv", "est", "et"],
  "windows-1258": ["vie", "vi"],
  "windows-874": ["tha", "th"],
  gbk: ["chi", "zho", "zh", "zhs", "ze", "zhe"],
  big5: ["zht"],
  shift_jis: ["jpn", "ja"],
  "euc-kr": ["kor", "ko"],
};
const encodingByLanguage = new Map(Object.entries(legacyEncodings).flatMap(([encoding, codes]) => codes.map((code) => [code, encoding])));

export function legacyEncoding(language) {
  const code = typeof language === "string" ? language.trim().toLowerCase().split(/[-_]/)[0] : "";
  return encodingByLanguage.get(code) || "windows-1252";
}

function decodeWith(encoding, bytes) {
  try {
    return new TextDecoder(encoding).decode(bytes);
  } catch {
    // An encoding this Node build lacks: Western European is the most common fallback.
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

// UTF-16 without a byte-order mark: every other byte of plain text is zero.
function utf16Without(bytes) {
  const sample = bytes.subarray(0, Math.min(bytes.length, 2000));
  let even = 0, odd = 0;
  for (let i = 0; i < sample.length; i++) if (sample[i] === 0) (i % 2 ? odd++ : even++);
  const half = sample.length / 2;
  if (half >= 8 && odd > half * 0.3 && even < half * 0.05) return "utf-16le";
  if (half >= 8 && even > half * 0.3 && odd < half * 0.05) return "utf-16be";
  return null;
}

export function decodeSubtitleBytes(buffer, language) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder("utf-8").decode(bytes.subarray(3));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return decodeWith("utf-16le", bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return decodeWith("utf-16be", bytes.subarray(2));
  const wide = utf16Without(bytes);
  if (wide) return decodeWith(wide, bytes);
  try {
    return utf8.decode(bytes);
  } catch {
    return decodeWith(legacyEncoding(language), bytes);
  }
}

// Characters as Windows-1252 (and Latin-1) display each byte value.
const byteOf = new Map();
const cp1252 = new TextDecoder("windows-1252");
for (let byte = 0; byte < 256; byte++) byteOf.set(cp1252.decode(Uint8Array.of(byte)), byte);
for (let byte = 0x80; byte < 0xa0; byte++) if (!byteOf.has(String.fromCharCode(byte))) byteOf.set(String.fromCharCode(byte), byte);

// Characters that plausibly appear in subtitles. A repair that would produce
// anything else (an unrelated script, a control code) is left alone, so real
// text such as German "Weiß…" is never rewritten.
function plausible(text) {
  const code = text.codePointAt(0);
  // C1 controls never occur in real text; they appear midway through undoing text garbled twice.
  return (code >= 0x80 && code <= 0x24f) || (code >= 0x370 && code <= 0x52f) || (code >= 0x590 && code <= 0x6ff)
    || (code >= 0x1e00 && code <= 0x1eff) || (code >= 0x2000 && code <= 0x206f) || (code >= 0x20a0 && code <= 0x20cf)
    || (code >= 0x2100 && code <= 0x21ff) || (code >= 0x2600 && code <= 0x27bf) || (code >= 0x3000 && code <= 0x30ff)
    || (code >= 0x4e00 && code <= 0x9fff) || (code >= 0xac00 && code <= 0xd7af) || code >= 0x1f000;
}

// Reverses UTF-8 text that was wrongly read as Windows-1252 and saved again
// ("â€™" → "’", "Ã©" → "é"). Only applied when the file shows the pattern at
// least twice, so a single coincidental pair in genuine text is kept.
export function repairMojibake(text) {
  for (let pass = 0; pass < 2; pass++) {
    let repaired = 0, output = "";
    for (let index = 0; index < text.length;) {
      const lead = byteOf.get(text[index]);
      const length = lead >= 0xc2 && lead <= 0xdf ? 2 : lead >= 0xe0 && lead <= 0xef ? 3 : lead >= 0xf0 && lead <= 0xf4 ? 4 : 0;
      if (length) {
        const bytes = [lead];
        for (let offset = 1; offset < length; offset++) {
          const next = byteOf.get(text[index + offset]);
          if (next === undefined || next < 0x80 || next > 0xbf) break;
          bytes.push(next);
        }
        if (bytes.length === length) {
          try {
            const character = utf8.decode(Uint8Array.from(bytes));
            if (plausible(character)) {
              output += character;
              index += length;
              repaired++;
              continue;
            }
          } catch {
            // Not a valid UTF-8 sequence: keep the original characters.
          }
        }
      }
      output += text[index];
      index++;
    }
    if (repaired < 2) return text;
    text = output; // A second pass undoes text that was garbled twice.
  }
  return text;
}

export function subtitleText(buffer, language) {
  return repairMojibake(decodeSubtitleBytes(buffer, language));
}
