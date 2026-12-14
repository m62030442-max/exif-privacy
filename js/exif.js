// Reads and removes photo metadata, entirely in the browser.
// Supports JPEG (APP1 Exif / XMP, APP13 IPTC, comments), PNG (eXIf, tEXt, iTXt, zTXt)
// and WebP (EXIF, XMP chunks). No network, no libraries.

const TAGS = {
  // IFD0
  0x010e: "ImageDescription", 0x010f: "Make", 0x0110: "Model", 0x0112: "Orientation",
  0x0131: "Software", 0x0132: "DateTime", 0x013b: "Artist", 0x8298: "Copyright",
  0x8769: "ExifIFD", 0x8825: "GPSIFD",
  // Exif sub-IFD
  0x829a: "ExposureTime", 0x829d: "FNumber", 0x8827: "ISO", 0x9003: "DateTimeOriginal",
  0x9004: "DateTimeDigitized", 0x9010: "OffsetTime", 0x9011: "OffsetTimeOriginal",
  0x920a: "FocalLength", 0xa420: "ImageUniqueID", 0xa430: "CameraOwnerName",
  0xa431: "BodySerialNumber", 0xa433: "LensMake", 0xa434: "LensModel",
  // IFD1
  0x0201: "ThumbnailOffset", 0x0202: "ThumbnailLength",
};
const GPS_TAGS = {
  0x01: "GPSLatitudeRef", 0x02: "GPSLatitude", 0x03: "GPSLongitudeRef", 0x04: "GPSLongitude",
  0x05: "GPSAltitudeRef", 0x06: "GPSAltitude", 0x07: "GPSTimeStamp", 0x10: "GPSImgDirectionRef",
  0x11: "GPSImgDirection", 0x1d: "GPSDateStamp",
};
const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

const ascii = (u8, start, len) => {
  let s = "";
  for (let i = start; i < start + len && i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return s;
};

/** Parses a TIFF block (the body of an Exif segment). Returns { tags, gps, count, thumb }. */
function parseTiff(u8, base) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const order = ascii(u8, base, 2);
  if (order !== "II" && order !== "MM") return null;
  const le = order === "II";
  const u16 = (o) => dv.getUint16(base + o, le);
  const u32 = (o) => dv.getUint32(base + o, le);
  const i32 = (o) => dv.getInt32(base + o, le);
  if (u16(2) !== 42) return null;

  const out = { tags: {}, gps: {}, count: 0, thumb: null };
  const seen = new Set();

  const readValue = (type, count, valOff) => {
    const size = (TYPE_SIZE[type] || 1) * count;
    const at = size <= 4 ? valOff : u32(valOff);
    if (base + at + size > u8.length) return undefined;
    if (type === 2) return ascii(u8, base + at, count).replace(/\0+$/, "").trim();
    const vals = [];
    for (let i = 0; i < Math.min(count, 64); i++) {
      const p = at + i * (TYPE_SIZE[type] || 1);
      if (type === 3) vals.push(u16(p));
      else if (type === 4) vals.push(u32(p));
      else if (type === 9) vals.push(i32(p));
      else if (type === 5) { const d = u32(p + 4); vals.push(d ? u32(p) / d : 0); }
      else if (type === 10) { const d = i32(p + 4); vals.push(d ? i32(p) / d : 0); }
      else vals.push(u8[base + p]);
    }
    if (type === 7) return ascii(u8, base + at, Math.min(count, 64)).replace(/\0+$/, "").trim();
    return count === 1 ? vals[0] : vals;
  };

  const walk = (off, names, into, depth) => {
    if (!off || seen.has(off) || depth > 4 || base + off + 2 > u8.length) return 0;
    seen.add(off);
    const n = u16(off);
    if (n > 1000) return 0;
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12;
      if (base + e + 12 > u8.length) break;
      const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
      const name = names[tag];
      if (tag === 0x8769) { walk(u32(e + 8), TAGS, out.tags, depth + 1); continue; }
      if (tag === 0x8825) { walk(u32(e + 8), GPS_TAGS, out.gps, depth + 1); continue; }
      out.count++;
      if (name) {
        try { const v = readValue(type, count, e + 8); if (v !== undefined && v !== "") into[name] = v; } catch { /* malformed */ }
      }
    }
    return u32(off + 2 + n * 12);
  };

  const ifd1 = walk(u32(4), TAGS, out.tags, 0);
  if (ifd1) {
    const t = {};
    walk(ifd1, TAGS, t, 1);
    if (t.ThumbnailOffset && t.ThumbnailLength) {
      const s = base + t.ThumbnailOffset;
      if (s + t.ThumbnailLength <= u8.length) out.thumb = u8.slice(s, s + t.ThumbnailLength);
    }
  }
  return out;
}

function dms(v, ref) {
  if (!Array.isArray(v) || v.length < 3) return null;
  let d = v[0] + v[1] / 60 + v[2] / 3600;
  if (ref === "S" || ref === "W") d = -d;
  return Number.isFinite(d) ? d : null;
}

/** Turns raw tags into the facts the page shows. */
function summarise(raw) {
  const t = raw.tags, g = raw.gps;
  const lat = dms(g.GPSLatitude, g.GPSLatitudeRef);
  const lon = dms(g.GPSLongitude, g.GPSLongitudeRef);
  const hasGps = lat !== null && lon !== null && !(lat === 0 && lon === 0);
  let alt = typeof g.GPSAltitude === "number" ? g.GPSAltitude : null;
  if (alt !== null && g.GPSAltitudeRef === 1) alt = -alt;

  const device = [t.Make, t.Model].filter(Boolean).join(" ").replace(/^(\w+) \1 /i, "$1 ");
  const date = t.DateTimeOriginal || t.DateTime || t.DateTimeDigitized || null;
  const lens = t.LensModel || null;
  const settings = [
    t.FNumber ? `f/${+t.FNumber.toFixed(1)}` : "",
    t.ExposureTime ? (t.ExposureTime < 1 ? `1/${Math.round(1 / t.ExposureTime)}s` : `${t.ExposureTime}s`) : "",
    t.ISO ? `ISO ${Array.isArray(t.ISO) ? t.ISO[0] : t.ISO}` : "",
    t.FocalLength ? `${+t.FocalLength.toFixed(1)}mm` : "",
  ].filter(Boolean).join(" · ");

  return {
    gps: hasGps ? { lat, lon, alt } : null,
    device: device || null,
    date: date ? formatDate(date, t.OffsetTimeOriginal || t.OffsetTime) : null,
    software: t.Software || null,
    owner: t.CameraOwnerName || t.Artist || null,
    serial: t.BodySerialNumber || null,
    lens,
    settings: settings || null,
    description: t.ImageDescription || null,
    copyright: t.Copyright || null,
    orientation: t.Orientation || 1,
  };
}

function formatDate(s, offset) {
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2})/.exec(s);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}${offset ? " (UTC" + offset + ")" : ""}` : s;
}

/** Splits a JPEG into segments up to the image data. */
function jpegSegments(u8) {
  if (u8[0] !== 0xff || u8[1] !== 0xd8) return null;
  const segs = [];
  let p = 2;
  while (p + 4 <= u8.length) {
    if (u8[p] !== 0xff) return null;
    const marker = u8[p + 1];
    if (marker === 0xff) { p++; continue; }
    if (marker === 0xda) { segs.push({ marker, start: p, end: u8.length, sos: true }); break; }
    if (marker === 0xd9) break;
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { p += 2; continue; }
    const len = (u8[p + 2] << 8) | u8[p + 3];
    segs.push({ marker, start: p, end: p + 2 + len, data: p + 4 });
    p += 2 + len;
  }
  return segs;
}

const isExif = (u8, at) => ascii(u8, at, 6) === "Exif\0\0";
const isXmp = (u8, at) => ascii(u8, at, 28) === "http://ns.adobe.com/xap/1.0/";

/** Detects the container. */
export function kind(u8) {
  if (u8[0] === 0xff && u8[1] === 0xd8) return "jpeg";
  if (ascii(u8, 0, 8) === "\x89PNG\r\n\x1a\n") return "png";
  if (ascii(u8, 0, 4) === "RIFF" && ascii(u8, 8, 4) === "WEBP") return "webp";
  if (ascii(u8, 4, 4) === "ftyp" && /hei|mif|avif/.test(ascii(u8, 8, 4))) return "heic";
  return "other";
}

/** Reads everything hidden in the file. */
export function read(u8) {
  const k = kind(u8);
  const res = { kind: k, raw: { tags: {}, gps: {}, count: 0, thumb: null }, blocks: [], extraBytes: 0 };
  const addTiff = (at) => {
    const r = parseTiff(u8, at);
    if (!r) return;
    Object.assign(res.raw.tags, r.tags);
    Object.assign(res.raw.gps, r.gps);
    res.raw.count += r.count;
    res.raw.thumb = res.raw.thumb || r.thumb;
  };

  if (k === "jpeg") {
    for (const s of jpegSegments(u8) || []) {
      if (s.sos) break;
      const len = s.end - s.start;
      if (s.marker === 0xe1 && isExif(u8, s.data)) { addTiff(s.data + 6); res.blocks.push("EXIF"); res.extraBytes += len; }
      else if (s.marker === 0xe1 && isXmp(u8, s.data)) { res.blocks.push("XMP"); res.extraBytes += len; }
      else if (s.marker === 0xed) { res.blocks.push("IPTC"); res.extraBytes += len; }
      else if (s.marker === 0xfe) { res.blocks.push("COMMENT"); res.extraBytes += len; }
    }
  } else if (k === "png") {
    let p = 8;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    while (p + 12 <= u8.length) {
      const len = dv.getUint32(p), type = ascii(u8, p + 4, 4);
      if (type === "eXIf") { addTiff(p + 8); res.blocks.push("EXIF"); res.extraBytes += len + 12; }
      else if (/^(tEXt|iTXt|zTXt)$/.test(type)) { res.blocks.push(ascii(u8, p + 8, 3) === "XML" ? "XMP" : "TEXT"); res.extraBytes += len + 12; }
      if (type === "IEND") break;
      p += len + 12;
    }
  } else if (k === "webp") {
    let p = 12;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    while (p + 8 <= u8.length) {
      const type = ascii(u8, p, 4), len = dv.getUint32(p + 4, true);
      if (type === "EXIF") { addTiff(isExif(u8, p + 8) ? p + 14 : p + 8); res.blocks.push("EXIF"); res.extraBytes += len + 8; }
      else if (type === "XMP ") { res.blocks.push("XMP"); res.extraBytes += len + 8; }
      p += 8 + len + (len & 1);
    }
  }
  res.blocks = [...new Set(res.blocks)];
  res.facts = summarise(res.raw);
  return res;
}

/**
 * Removes the metadata. JPEG with normal orientation: the hidden segments are cut out
 * byte by byte, so the picture itself is untouched. Anything else: the picture is drawn
 * onto a canvas (which applies the rotation) and saved again, which carries no metadata.
 */
export async function clean(u8, file) {
  const k = kind(u8);
  const info = read(u8);
  if (k === "jpeg" && info.facts.orientation === 1) {
    const segs = jpegSegments(u8);
    if (segs) {
      const keep = [u8.subarray(0, 2)];
      for (const s of segs) {
        const drop = (s.marker === 0xe1) || s.marker === 0xed || s.marker === 0xfe;
        if (!drop) keep.push(u8.subarray(s.start, s.end));
      }
      return { blob: new Blob(keep, { type: "image/jpeg" }), method: "lossless" };
    }
  }
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const c = document.createElement("canvas");
  c.width = bmp.width; c.height = bmp.height;
  c.getContext("2d").drawImage(bmp, 0, 0);
  bmp.close();
  const type = k === "png" ? "image/png" : k === "webp" ? "image/webp" : "image/jpeg";
  const blob = await new Promise((r, j) => c.toBlob((b) => (b ? r(b) : j(new Error("encode"))), type, 0.95));
  return { blob, method: "redraw" };
}
