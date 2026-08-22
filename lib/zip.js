/**
 * ZIP writer. Text-like files use deflate; already-compressed and large binary
 * files use STORE so the browser does not create expensive temporary copies.
 */

const MAX_U32 = 0xffffffff;
const MAX_DEFLATE_BYTES = 16 * 1024 * 1024;

function u16(n) {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n, true);
  return b;
}
function u32(n) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0, true);
  return b;
}
function concat(chunks) {
  const len = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

export function crc32(data) {
  let c = 0xffffffff;
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export async function deflateRaw(data) {
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (typeof CompressionStream === "function") {
    try {
      const cs = new CompressionStream("deflate-raw");
      const ab = await new Response(new Blob([u8]).stream().pipeThrough(cs)).arrayBuffer();
      return new Uint8Array(ab);
    } catch (_) {}
  }
  try {
    const zlib = await import("node:zlib");
    if (zlib && typeof zlib.deflateRawSync === "function") {
      return new Uint8Array(zlib.deflateRawSync(u8));
    }
  } catch (_) {}
  return null;
}

/**
 * PNG/JPEG/WebP and GLB data are already compressed. Deflating them again is
 * normally slower, rarely saves space, and can double peak memory for a large
 * archive entry.
 */
export function shouldDeflateFile(name, size) {
  if (!size || size > MAX_DEFLATE_BYTES) return false;
  const lower = String(name || "").toLowerCase();
  if (/\.(?:png|jpe?g|webp|gif|avif|glb|zip|gz|bz2|7z|rar|mp[34]|webm|ogg|wasm)$/.test(lower)) {
    return false;
  }
  return true;
}

function fileBytes(data, enc) {
  if (data instanceof Uint8Array) return data;
  if (typeof data === "string") return enc.encode(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return new Uint8Array(data || []);
}

/**
 * Build a ZIP as a Blob. Keeping the local headers and payloads as Blob parts
 * avoids the old locals[] -> final Uint8Array full-archive copy.
 *
 * @param {{ name: string, data: Uint8Array|string|ArrayBuffer }[]} files
 * @returns {Promise<Blob>}
 */
export async function buildZipBlob(files) {
  const enc = new TextEncoder();
  const localParts = [];
  const central = [];
  let offset = 0;

  for (const f of files) {
    const name = enc.encode(String(f.name || "file").replace(/\\/g, "/"));
    const raw = fileBytes(f.data, enc);
    if (raw.length > MAX_U32) {
      throw new Error(`ZIP entry too large: ${f.name || "file"} (${raw.length} bytes)`);
    }
    const crc = crc32(raw);
    let payload = raw;
    let method = 0;
    if (shouldDeflateFile(f.name, raw.length)) {
      const compressed = await deflateRaw(raw);
      if (compressed && compressed.length < raw.length) {
        payload = compressed;
        method = 8;
      }
    }
    const localHeader = concat([
      u32(0x04034b50),
      u16(20),
      u16(0),
      u16(method),
      u16(0),
      u16(0),
      u32(crc),
      u32(payload.length),
      u32(raw.length),
      u16(name.length),
      u16(0),
      name,
    ]);
    if (offset + localHeader.length + payload.length > MAX_U32) {
      throw new Error(
        `ZIP exceeds the 4 GiB ZIP32 limit near ${f.name || "file"}; use GLB-only archive mode`
      );
    }
    localParts.push(localHeader, payload);
    central.push(
      concat([
        u32(0x02014b50),
        u16(20),
        u16(20),
        u16(0),
        u16(method),
        u16(0),
        u16(0),
        u32(crc),
        u32(payload.length),
        u32(raw.length),
        u16(name.length),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(offset),
        name,
      ])
    );
    offset += localHeader.length + payload.length;
  }

  const centralSize = central.reduce((sum, entry) => sum + entry.length, 0);
  if (files.length > 0xffff || offset + centralSize > MAX_U32) {
    throw new Error("ZIP exceeds ZIP32 limits; use GLB-only archive mode");
  }
  const end = concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(files.length),
    u16(files.length),
    u32(centralSize),
    u32(offset),
    u16(0),
  ]);
  return new Blob([...localParts, ...central, end], { type: "application/zip" });
}

/**
 * @param {{ name: string, data: Uint8Array|string|ArrayBuffer }[]} files
 * @returns {Promise<Uint8Array>}
 */
export async function buildZip(files) {
  const blob = await buildZipBlob(files);
  return new Uint8Array(await blob.arrayBuffer());
}
