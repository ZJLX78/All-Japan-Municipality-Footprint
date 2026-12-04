// Zero-dependency Fog of World (.fwss / Sync ZIP) binary parser.
//
// Format overview:
// - Standard ZIP archive containing zoom-9 base bitmap tiles under `Model/*/<name>`
//   (or `Sync/<name>` for zipped sync folders).
// - Filenames encode `tileId = y * 512 + x` using digit mask `olhwjsktri`
//   (plus 4 leading hex chars and 2 trailing checksum chars from `eizxdwknmo`).
// - Each tile payload is zlib-compressed:
//   - 32,768-byte header: 128 x 128 little-endian uint16 block indices (0 = absent, n >= 1 = block #n)
//   - N x 515-byte block payloads: 512 bytes (64 x 64 MSB-first 1-bit bitmap) + 3 aux bytes.
// - Global Web-Mercator raster resolution: 2^22 x 2^22 (~9.55m at equator).
// - Contains NO timestamps, speeds, or visit history — only 1-bit revealed geography.

const MAP_WIDTH = 512;
const TILE_WIDTH = 128;
const TILE_HEADER_LEN = TILE_WIDTH * TILE_WIDTH; // 16,384
const TILE_HEADER_SIZE = TILE_HEADER_LEN * 2; // 32,768
const BLOCK_BITMAP_SIZE = 512;
const BLOCK_SIZE = 515; // 512 bitmap + 3 aux bytes
const GLOBAL_N = 4194304; // 512 * 128 * 64 = 2^22
const RAD2DEG = 180.0 / Math.PI;

// Broad Japan zoom-9 tile bounds (lon 122.0..154.5, lat 20.0..46.5)
const JP_TILE_X_MIN = 429;
const JP_TILE_X_MAX = 475;
const JP_TILE_Y_MIN = 180;
const JP_TILE_Y_MAX = 228;

const MASK1 = "olhwjsktri";
const MASK2 = "eizxdwknmo";
const MASK1_MAP = Object.create(null);
for (let i = 0; i < MASK1.length; i++) {
  MASK1_MAP[MASK1.charCodeAt(i)] = i;
}

// 256-entry popcount lookup table for fast set-bit counting
const POPCOUNT = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  let v = i;
  let c = 0;
  while (v) {
    v &= v - 1;
    c++;
  }
  POPCOUNT[i] = c;
}

/**
 * Decode and validate a Fog of World base tile filename.
 * Returns { id, x, y } or null if invalid.
 */
export function decodeFwssTileFilename(rawName) {
  const name = String(rawName || "").trim();
  if (name.length < 7) return null;

  const middle = name.slice(4, -2);
  if (middle.length === 0 || middle.length > 7) return null;

  let id = 0;
  for (let i = 0; i < middle.length; i++) {
    const d = MASK1_MAP[middle.charCodeAt(i)];
    if (d === undefined) return null;
    id = id * 10 + d;
  }

  // Validate trailing 2-char checksum mask (derived from last 2 decimal digits of id)
  const idStr = String(id);
  const expectedTail = idStr
    .slice(-2)
    .split("")
    .map((ch) => MASK2.charAt(ch.charCodeAt(0) - 48))
    .join("");
  const actualTail = name.slice(-expectedTail.length);
  if (actualTail !== expectedTail) return null;

  const x = id % MAP_WIDTH;
  const y = Math.floor(id / MAP_WIDTH);
  if (x < 0 || x >= MAP_WIDTH || y < 0 || y >= MAP_WIDTH) return null;

  return { id, x, y };
}

/**
 * Encode a zoom-9 tile coordinate (x, y) into a valid Fog of World filename
 * (useful for synthetic test fixtures).
 */
export function encodeFwssTileFilename(x, y, prefix4 = "0000") {
  const id = y * MAP_WIDTH + x;
  const digits = String(id).split("").map(Number);
  const mid = digits.map((d) => MASK1.charAt(d)).join("");
  const tailAll = digits.map((d) => MASK2.charAt(d)).join("");
  const tail = tailAll.length >= 2 ? tailAll.slice(-2) : tailAll.padStart(2, MASK2.charAt(0));
  return `${prefix4.slice(0, 4)}${mid}${tail}`;
}

/**
 * Convert Web-Mercator zoom-22 global pixel center to WGS-84 (lat, lon).
 */
export function globalPixelToLatLon(globalX, globalY) {
  const lon = (globalX / GLOBAL_N) * 360.0 - 180.0;
  const n = Math.PI - (2.0 * Math.PI * globalY) / GLOBAL_N;
  const lat = Math.atan(Math.sinh(n)) * RAD2DEG;
  return [lat, lon];
}

/**
 * Decompress bytes using standard Web Streams DecompressionStream
 * ("deflate-raw" for ZIP entries, "deflate" for zlib-wrapped tile payloads).
 */
async function decompressBytes(compressedBytes, format) {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("FWSS_NO_DECOMPRESSION_STREAM");
  }
  const ds = new DecompressionStream(format);
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(compressedBytes).then(() => writer.close());

  const reader = ds.readable.getReader();
  const chunks = [];
  let totalLen = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    totalLen += value.byteLength;
  }
  await writePromise;

  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    out.set(chunks[i], offset);
    offset += chunks[i].byteLength;
  }
  return out;
}

/**
 * Check if buffer starts with ZIP local file header magic ("PK\x03\x04") or EOCD ("PK\x05\x06").
 */
export function isZipBuffer(bytes) {
  if (!bytes || bytes.length < 4) return false;
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
  );
}

/**
 * Read ZIP Central Directory entries without decompressing payloads.
 */
function readZipDirectory(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const len = bytes.length;

  if (len < 22) {
    throw new Error("FWSS_INVALID_ZIP");
  }

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from end
  const minPos = Math.max(0, len - 65557);
  let eocdPos = -1;
  for (let i = len - 22; i >= minPos; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new Error("FWSS_INVALID_ZIP");
  }

  let entryCount = view.getUint16(eocdPos + 10, true);
  let cdSize = view.getUint32(eocdPos + 12, true);
  let cdOffset = view.getUint32(eocdPos + 16, true);

  // Support ZIP64 EOCD if standard fields are saturated
  if (entryCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const locPos = eocdPos - 20;
    if (locPos >= 0 && view.getUint32(locPos, true) === 0x07064b50) {
      const zip64EocdOffset = Number(view.getBigUint64(locPos + 8, true));
      if (zip64EocdOffset + 56 <= len && view.getUint32(zip64EocdOffset, true) === 0x06064b50) {
        entryCount = Number(view.getBigUint64(zip64EocdOffset + 32, true));
        cdSize = Number(view.getBigUint64(zip64EocdOffset + 40, true));
        cdOffset = Number(view.getBigUint64(zip64EocdOffset + 48, true));
      }
    }
  }

  if (cdOffset + cdSize > len) {
    throw new Error("FWSS_INVALID_ZIP");
  }

  const decoder = new TextDecoder("utf-8");
  const entries = [];
  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;

  for (let i = 0; i < entryCount && pos + 46 <= cdEnd; i++) {
    if (view.getUint32(pos, true) !== 0x02014b50) break;

    const method = view.getUint16(pos + 10, true);
    let compSize = view.getUint32(pos + 20, true);
    let uncompSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    let localHeaderOffset = view.getUint32(pos + 42, true);

    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));

    // Handle ZIP64 extra field (header ID 0x0001) if needed
    if (
      (compSize === 0xffffffff || uncompSize === 0xffffffff || localHeaderOffset === 0xffffffff) &&
      extraLen >= 4
    ) {
      let ex = pos + 46 + nameLen;
      const exEnd = ex + extraLen;
      while (ex + 4 <= exEnd) {
        const tag = view.getUint16(ex, true);
        const sz = view.getUint16(ex + 2, true);
        if (tag === 0x0001) {
          let p = ex + 4;
          if (uncompSize === 0xffffffff && p + 8 <= ex + 4 + sz) {
            uncompSize = Number(view.getBigUint64(p, true));
            p += 8;
          }
          if (compSize === 0xffffffff && p + 8 <= ex + 4 + sz) {
            compSize = Number(view.getBigUint64(p, true));
            p += 8;
          }
          if (localHeaderOffset === 0xffffffff && p + 8 <= ex + 4 + sz) {
            localHeaderOffset = Number(view.getBigUint64(p, true));
          }
          break;
        }
        ex += 4 + sz;
      }
    }

    entries.push({
      name,
      method,
      compSize,
      uncompSize,
      localHeaderOffset,
    });

    pos += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

async function extractZipEntryBytes(buffer, entry) {
  const view = new DataView(buffer);
  const off = entry.localHeaderOffset;
  if (off + 30 > buffer.byteLength || view.getUint32(off, true) !== 0x04034b50) {
    throw new Error("FWSS_INVALID_ZIP");
  }
  const nameLen = view.getUint16(off + 26, true);
  const extraLen = view.getUint16(off + 28, true);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compSize;
  if (dataEnd > buffer.byteLength) {
    throw new Error("FWSS_INVALID_ZIP");
  }
  const rawSlice = new Uint8Array(buffer, dataStart, entry.compSize);
  if (entry.method === 0) {
    return rawSlice;
  }
  if (entry.method === 8) {
    return await decompressBytes(rawSlice, "deflate-raw");
  }
  throw new Error(`FWSS_UNSUPPORTED_ZIP_METHOD_${entry.method}`);
}

/**
 * Inflate a Fog of World tile payload (typically zlib-compressed; falls back if already raw).
 */
async function inflateTilePayload(entryBytes) {
  // Check zlib header (CM=8 => low nibble of byte 0 is 8, and (b0*256+b1)%31 === 0)
  if (
    entryBytes.length >= 2 &&
    (entryBytes[0] & 0x0f) === 8 &&
    ((entryBytes[0] << 8) | entryBytes[1]) % 31 === 0
  ) {
    return await decompressBytes(entryBytes, "deflate");
  }
  // Fallback: raw uncompressed tile payload
  if (entryBytes.length >= TILE_HEADER_SIZE) {
    return entryBytes;
  }
  throw new Error("FWSS_INVALID_TILE_PAYLOAD");
}

function getBasename(path) {
  const norm = path.replace(/\\/g, "/");
  const idx = norm.lastIndexOf("/");
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

/**
 * Process a single decoded zoom-9 base tile into municipality revealed pixel counts.
 * Uses 4-corner block fast-path so interior blocks skip bit-by-bit scanning,
 * while border/coastal blocks inspect every set bit (~8m precision).
 */
function matchTileToMunicipalities(tileCoord, tileBytes, spatialIndex, muniPixelsMap) {
  if (tileBytes.length < TILE_HEADER_SIZE) {
    return 0;
  }
  const view = new DataView(tileBytes.buffer, tileBytes.byteOffset, tileBytes.byteLength);
  const tileBaseGX = tileCoord.x * 8192;
  const tileBaseGY = tileCoord.y * 8192;
  let tileMatchedPixels = 0;

  for (let i = 0; i < TILE_HEADER_LEN; i++) {
    const blockIdx = view.getUint16(i * 2, true);
    if (blockIdx === 0) continue;

    const blockStart = TILE_HEADER_SIZE + (blockIdx - 1) * BLOCK_SIZE;
    if (blockStart + BLOCK_SIZE > tileBytes.length) continue;

    // Count set bits in this 64x64 block
    let blockBits = 0;
    for (let b = 0; b < BLOCK_BITMAP_SIZE; b++) {
      blockBits += POPCOUNT[tileBytes[blockStart + b]];
    }
    if (blockBits === 0) continue;

    const bx = i & 127;
    const by = i >> 7;
    const blockGX = tileBaseGX + (bx << 6);
    const blockGY = tileBaseGY + (by << 6);

    // Fast-path: test the 4 corners of this ~500m block
    const [lat0, lon0] = globalPixelToLatLon(blockGX + 0.5, blockGY + 0.5);
    const [lat1, lon1] = globalPixelToLatLon(blockGX + 63.5, blockGY + 0.5);
    const [lat2, lon2] = globalPixelToLatLon(blockGX + 0.5, blockGY + 63.5);
    const [lat3, lon3] = globalPixelToLatLon(blockGX + 63.5, blockGY + 63.5);

    const m0 = spatialIndex.lookup(lat0, lon0, false);
    if (
      m0 &&
      m0 === spatialIndex.lookup(lat1, lon1, false) &&
      m0 === spatialIndex.lookup(lat2, lon2, false) &&
      m0 === spatialIndex.lookup(lat3, lon3, false)
    ) {
      muniPixelsMap.set(m0, (muniPixelsMap.get(m0) || 0) + blockBits);
      tileMatchedPixels += blockBits;
      continue;
    }

    // Border / coastline block: inspect every set bit accurately!
    for (let py = 0; py < 64; py++) {
      const rowOff = blockStart + (py << 3);
      const gy = blockGY + py + 0.5;
      // Precompute latitude once per row (constant across all 64 pixels in the row!)
      const rowLat = Math.atan(Math.sinh(Math.PI - (2.0 * Math.PI * gy) / GLOBAL_N)) * RAD2DEG;

      for (let byteCol = 0; byteCol < 8; byteCol++) {
        const byteVal = tileBytes[rowOff + byteCol];
        if (byteVal === 0) continue;

        const basePx = byteCol << 3;
        for (let bit = 0; bit < 8; bit++) {
          if ((byteVal & (0x80 >> bit)) === 0) continue;
          const gx = blockGX + basePx + bit + 0.5;
          const lon = (gx / GLOBAL_N) * 360.0 - 180.0;
          const mid = spatialIndex.lookup(rowLat, lon, true);
          if (mid) {
            muniPixelsMap.set(mid, (muniPixelsMap.get(mid) || 0) + 1);
            tileMatchedPixels++;
          }
        }
      }
    }
  }

  return tileMatchedPixels;
}

/**
 * Parse a Fog of World .fwss (or zipped Sync/) ArrayBuffer and return revealed Japan municipalities.
 */
export async function parseFwssArchive(arrayBuffer, spatialIndex, onProgress = null) {
  const entries = readZipDirectory(arrayBuffer);

  // Locate candidate base bitmap tile entries:
  // 1. Standard FWSS snapshot: `Model/*/<filename>`
  // 2. Fallback zipped Sync folder: `Sync/<filename>` (or root-level valid tile files)
  const modelStarEntries = [];
  const syncEntries = [];

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.name.endsWith("/") || e.compSize === 0) continue;
    const norm = e.name.replace(/\\/g, "/");
    const lower = norm.toLowerCase();
    const base = getBasename(norm);
    if (!base) continue;

    if (lower.includes("model/*/")) {
      const coord = decodeFwssTileFilename(base);
      if (coord) modelStarEntries.push({ entry: e, coord });
    } else if (lower.includes("sync/") || !norm.includes("/")) {
      // Ignore macOS metadata entries like __MACOSX/._...
      if (lower.includes("__macosx") || base.startsWith(".")) continue;
      const coord = decodeFwssTileFilename(base);
      if (coord) syncEntries.push({ entry: e, coord });
    }
  }

  const allTileEntries = modelStarEntries.length > 0 ? modelStarEntries : syncEntries;
  if (allTileEntries.length === 0) {
    throw new Error("FWSS_NO_TILES");
  }

  // Filter strictly to tiles intersecting Japan's zoom-9 bounding box BEFORE decompressing!
  const japanTiles = allTileEntries.filter(
    ({ coord }) =>
      coord.x >= JP_TILE_X_MIN &&
      coord.x <= JP_TILE_X_MAX &&
      coord.y >= JP_TILE_Y_MIN &&
      coord.y <= JP_TILE_Y_MAX
  );

  const muniPixels = new Map();
  let japanMatchedPixels = 0;

  for (let i = 0; i < japanTiles.length; i++) {
    const { entry, coord } = japanTiles[i];
    const zipBytes = await extractZipEntryBytes(arrayBuffer, entry);
    const tileBytes = await inflateTilePayload(zipBytes);
    japanMatchedPixels += matchTileToMunicipalities(coord, tileBytes, spatialIndex, muniPixels);

    if (onProgress) {
      onProgress((i + 1) / japanTiles.length);
    }
  }

  return {
    format: "fwss",
    appHint: "FWSS",
    totalTiles: allTileEntries.length,
    japanTiles: japanTiles.length,
    japanPixels: japanMatchedPixels,
    muniPixels,
  };
}
