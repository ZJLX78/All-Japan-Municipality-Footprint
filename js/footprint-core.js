/**
 * High-performance GPX / CSV footprint parsing, Japan municipality spatial lookup,
 * visit segmentation, and 5-tier classification engine.
 *
 * Pure ES module with zero DOM dependencies so it runs identically in Web Workers
 * and Node.js test/benchmark scripts.
 */

// --- Exact Mercator Projections matching scripts/build_data.py ---
const SVG_W = 1000.0;
const SVG_H = 1050.0;
const DEG2RAD = Math.PI / 180.0;

function mercatorRaw(lon, lat) {
  const x = lon * DEG2RAD;
  const latC = lat < -85.0 ? -85.0 : lat > 85.0 ? 85.0 : lat;
  const y = Math.log(Math.tan(Math.PI * 0.25 + latC * DEG2RAD * 0.5));
  return [x, y];
}

const [MX0, MY1] = mercatorRaw(128.5, 45.75);
const [MX1, MY0] = mercatorRaw(149.1, 30.0);
const MAIN_SCALE = Math.min((SVG_W - 40) / (MX1 - MX0), (SVG_H - 40) / (MY1 - MY0));
const MAIN_OX = (SVG_W - (MX1 - MX0) * MAIN_SCALE) * 0.5;
const MAIN_OY = (SVG_H - (MY1 - MY0) * MAIN_SCALE) * 0.5;

const [OK_MX0, OK_MY1] = mercatorRaw(122.8, 28.0);
const [OK_MX1, OK_MY0] = mercatorRaw(131.5, 23.9);
const OK_BOX_X = 24.0;
const OK_BOX_Y = 24.0;
const OK_BOX_W = 320.0;
const OK_BOX_H = 210.0;
const OK_SCALE = Math.min((OK_BOX_W - 20) / (OK_MX1 - OK_MX0), (OK_BOX_H - 20) / (OK_MY1 - OK_MY0));
const OK_OX = OK_BOX_X + (OK_BOX_W - (OK_MX1 - OK_MX0) * OK_SCALE) * 0.5;
const OK_OY = OK_BOX_Y + (OK_BOX_H - (OK_MY1 - OK_MY0) * OK_SCALE) * 0.5;

const [OG_MX0, OG_MY1] = mercatorRaw(140.7, 27.85);
const [OG_MX1, OG_MY0] = mercatorRaw(142.5, 24.15);
const OG_BOX_X = 810.0;
const OG_BOX_Y = 860.0;
const OG_BOX_W = 166.0;
const OG_BOX_H = 166.0;
const OG_SCALE = Math.min((OG_BOX_W - 20) / (OG_MX1 - OG_MX0), (OG_BOX_H - 20) / (OG_MY1 - OG_MY0));
const OG_OX = OG_BOX_X + (OG_BOX_W - (OG_MX1 - OG_MX0) * OG_SCALE) * 0.5;
const OG_OY = OG_BOX_Y + (OG_BOX_H - (OG_MY1 - OG_MY0) * OG_SCALE) * 0.5;

// Broad Japan geographic bounding box for ultra-fast pre-filtering
export const JP_LAT_MIN = 20.0;
export const JP_LAT_MAX = 46.5;
export const JP_LON_MIN = 122.0;
export const JP_LON_MAX = 154.5;

export function isInJapanBBox(lat, lon) {
  return lat >= JP_LAT_MIN && lat <= JP_LAT_MAX && lon >= JP_LON_MIN && lon <= JP_LON_MAX;
}

function projectMainXY(lon, lat, out) {
  const mx = lon * DEG2RAD;
  const latC = lat < -85.0 ? -85.0 : lat > 85.0 ? 85.0 : lat;
  const my = Math.log(Math.tan(Math.PI * 0.25 + latC * DEG2RAD * 0.5));
  out[0] = MAIN_OX + (mx - MX0) * MAIN_SCALE;
  out[1] = MAIN_OY + (MY1 - my) * MAIN_SCALE;
}

function projectOkinawaXY(lon, lat, out) {
  const mx = lon * DEG2RAD;
  const latC = lat < -85.0 ? -85.0 : lat > 85.0 ? 85.0 : lat;
  const my = Math.log(Math.tan(Math.PI * 0.25 + latC * DEG2RAD * 0.5));
  out[0] = OK_OX + (mx - OK_MX0) * OK_SCALE;
  out[1] = OK_OY + (OK_MY1 - my) * OK_SCALE;
}

function projectOgasawaraXY(lon, lat, out) {
  let adjLon = lon;
  let adjLat = lat;
  if (adjLon > 143.0) {
    adjLon = 142.35;
    adjLat = 24.45;
  }
  const mx = adjLon * DEG2RAD;
  const latC = adjLat < -85.0 ? -85.0 : adjLat > 85.0 ? 85.0 : adjLat;
  const my = Math.log(Math.tan(Math.PI * 0.25 + latC * DEG2RAD * 0.5));
  out[0] = OG_OX + (mx - OG_MX0) * OG_SCALE;
  out[1] = OG_OY + (OG_MY1 - my) * OG_SCALE;
}

// --- Flat Typed-Array Spatial Index ---

/**
 * Parse SVG path `d` consisting of "Mx,y x,y ...Z" subpaths into arrays of Float32Array rings.
 */
function parseSvgPathToRings(d) {
  const rings = [];
  const len = d.length;
  let i = 0;

  while (i < len) {
    // Find next 'M'
    while (i < len && d.charCodeAt(i) !== 77) i++;
    if (i >= len) break;
    i++; // skip 'M'

    const coords = [];
    while (i < len) {
      const ch = d.charCodeAt(i);
      if (ch === 90 || ch === 122 || ch === 77) {
        if (ch === 90 || ch === 122) i++;
        break;
      }
      if (ch === 32 || ch === 44 || ch === 9 || ch === 10 || ch === 13) {
        i++;
        continue;
      }
      // Read number
      let start = i;
      while (i < len) {
        const c = d.charCodeAt(i);
        if ((c >= 48 && c <= 57) || c === 46 || c === 45 || c === 43 || c === 101 || c === 69) {
          i++;
        } else {
          break;
        }
      }
      if (i > start) {
        coords.push(parseFloat(d.slice(start, i)));
      }
    }

    const ptCount = coords.length >> 1;
    if (ptCount >= 3) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      const flat = new Float32Array(ptCount * 2);
      for (let k = 0; k < ptCount * 2; k += 2) {
        const x = coords[k];
        const y = coords[k + 1];
        flat[k] = x;
        flat[k + 1] = y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      rings.push({ flat, count: ptCount, minX, minY, maxX, maxY });
    }
  }
  return rings;
}

function pointInMunicipality(x, y, poly) {
  if (x < poly.minX || x > poly.maxX || y < poly.minY || y > poly.maxY) {
    return false;
  }
  // Even-odd ray-casting across all rings (handles MultiPolygons & interior holes)
  let inside = false;
  const rings = poly.rings;
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    if (x < ring.minX || x > ring.maxX || y < ring.minY || y > ring.maxY) continue;
    const flat = ring.flat;
    const n2 = ring.count * 2;
    let x1 = flat[n2 - 2];
    let y1 = flat[n2 - 1];
    for (let j = 0; j < n2; j += 2) {
      const x2 = flat[j];
      const y2 = flat[j + 1];
      if ((y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) {
        inside = !inside;
      }
      x1 = x2;
      y1 = y2;
    }
  }
  return inside;
}

function pointToPolyMinDistSq(x, y, poly, maxDist) {
  if (
    x < poly.minX - maxDist ||
    x > poly.maxX + maxDist ||
    y < poly.minY - maxDist ||
    y > poly.maxY + maxDist
  ) {
    return Infinity;
  }
  let best = Infinity;
  const rings = poly.rings;
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    if (
      x < ring.minX - maxDist ||
      x > ring.maxX + maxDist ||
      y < ring.minY - maxDist ||
      y > ring.maxY + maxDist
    ) {
      continue;
    }
    const flat = ring.flat;
    const n2 = ring.count * 2;
    let x1 = flat[n2 - 2];
    let y1 = flat[n2 - 1];
    for (let j = 0; j < n2; j += 2) {
      const x2 = flat[j];
      const y2 = flat[j + 1];
      const dx = x2 - x1;
      const dy = y2 - y1;
      const lenSq = dx * dx + dy * dy;
      let t = lenSq > 0 ? ((x - x1) * dx + (y - y1) * dy) / lenSq : 0;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const px = x1 + t * dx;
      const py = y1 + t * dy;
      const ddx = x - px;
      const ddy = y - py;
      const dSq = ddx * ddx + ddy * ddy;
      if (dSq < best) best = dSq;
      x1 = x2;
      y1 = y2;
    }
  }
  return best;
}

class SpatialBucket {
  constructor(items, cellSize = 4.0) {
    this.cellSize = cellSize;
    this.invCell = 1.0 / cellSize;
    this.polys = [];
    const cellMap = new Map();

    for (let i = 0; i < items.length; i++) {
      const m = items[i];
      const rings = parseSvgPathToRings(m.d);
      if (rings.length === 0) continue;
      const [minX, minY, maxX, maxY] = m.bbox;
      const polyIdx = this.polys.length;
      this.polys.push({ id: m.id, minX, minY, maxX, maxY, rings });

      const gx0 = Math.floor(minX * this.invCell);
      const gx1 = Math.floor(maxX * this.invCell);
      const gy0 = Math.floor(minY * this.invCell);
      const gy1 = Math.floor(maxY * this.invCell);
      for (let gx = gx0; gx <= gx1; gx++) {
        for (let gy = gy0; gy <= gy1; gy++) {
          const key = (gx + 1024) * 4096 + (gy + 1024);
          let arr = cellMap.get(key);
          if (!arr) {
            arr = [];
            cellMap.set(key, arr);
          }
          arr.push(polyIdx);
        }
      }
    }

    // Freeze candidate arrays into compact Uint16Arrays for cache locality
    this.grid = new Map();
    for (const [k, arr] of cellMap.entries()) {
      this.grid.set(k, new Uint16Array(arr));
    }
    this.lastHint = -1;
  }

  lookupExact(x, y) {
    if (this.lastHint >= 0) {
      if (pointInMunicipality(x, y, this.polys[this.lastHint])) {
        return this.polys[this.lastHint].id;
      }
    }
    const gx = Math.floor(x * this.invCell);
    const gy = Math.floor(y * this.invCell);
    const cands = this.grid.get((gx + 1024) * 4096 + (gy + 1024));
    if (!cands) return null;
    for (let i = 0; i < cands.length; i++) {
      const idx = cands[i];
      if (idx === this.lastHint) continue;
      if (pointInMunicipality(x, y, this.polys[idx])) {
        this.lastHint = idx;
        return this.polys[idx].id;
      }
    }
    return null;
  }

  lookupNearest(x, y, maxDist) {
    const gx = Math.floor(x * this.invCell);
    const gy = Math.floor(y * this.invCell);
    const maxDistSq = maxDist * maxDist;
    let bestSq = maxDistSq;
    let bestIdx = -1;

    // Check current cell and immediate neighbors if near cell edge
    const gx0 = Math.floor((x - maxDist) * this.invCell);
    const gx1 = Math.floor((x + maxDist) * this.invCell);
    const gy0 = Math.floor((y - maxDist) * this.invCell);
    const gy1 = Math.floor((y + maxDist) * this.invCell);

    for (let cx = gx0; cx <= gx1; cx++) {
      for (let cy = gy0; cy <= gy1; cy++) {
        const cands = this.grid.get((cx + 1024) * 4096 + (cy + 1024));
        if (!cands) continue;
        for (let i = 0; i < cands.length; i++) {
          const idx = cands[i];
          const dSq = pointToPolyMinDistSq(x, y, this.polys[idx], maxDist);
          if (dSq < bestSq) {
            bestSq = dSq;
            bestIdx = idx;
          }
        }
      }
    }
    if (bestIdx >= 0) {
      this.lastHint = bestIdx;
      return this.polys[bestIdx].id;
    }
    return null;
  }
}

export class MunicipalitySpatialIndex {
  constructor(municipalities) {
    const mainList = [];
    const okList = [];
    const ogList = [];
    for (let i = 0; i < municipalities.length; i++) {
      const m = municipalities[i];
      if (m.pref === "47") okList.push(m);
      else if (m.id === "13421") ogList.push(m);
      else mainList.push(m);
    }
    this.main = new SpatialBucket(mainList, 4.0);
    this.okinawa = new SpatialBucket(okList, 5.0);
    this.ogasawara = new SpatialBucket(ogList, 8.0);
    this._pt = new Float64Array(2);
  }

  /**
   * Look up 5-digit municipality ID for WGS-84 (lat, lon).
   * @param {number} lat
   * @param {number} lon
   * @param {boolean} allowCoastalSnap - snap coastal points within ~400m of simplified coastline
   */
  lookup(lat, lon, allowCoastalSnap = true) {
    const pt = this._pt;

    // 1. Okinawa inset region
    if (lat >= 23.8 && lat <= 28.2 && lon >= 122.7 && lon <= 131.6) {
      projectOkinawaXY(lon, lat, pt);
      const id = this.okinawa.lookupExact(pt[0], pt[1]);
      if (id) return id;
    }

    // 2. Ogasawara inset region
    if (lat >= 24.0 && lat <= 28.0 && lon >= 140.5 && lon <= 154.5) {
      projectOgasawaraXY(lon, lat, pt);
      const id = this.ogasawara.lookupExact(pt[0], pt[1]);
      if (id) return id;
    }

    // 3. Mainland Japan (including Hokkaido, Honshu, Shikoku, Kyushu, Amami)
    projectMainXY(lon, lat, pt);
    const id = this.main.lookupExact(pt[0], pt[1]);
    if (id) return id;

    // 4. Optional tight coastal snap (for reclaimed land like Odaiba, Haneda, Kansai Airport, piers)
    if (allowCoastalSnap) {
      // 0.22 SVG units in main projection ≈ 440m
      const snappedMain = this.main.lookupNearest(pt[0], pt[1], 0.22);
      if (snappedMain) return snappedMain;

      if (lat >= 23.8 && lat <= 28.2 && lon >= 122.7 && lon <= 131.6) {
        projectOkinawaXY(lon, lat, pt);
        // Okinawa scale is slightly larger -> 0.45 SVG units ≈ 450m
        const snappedOk = this.okinawa.lookupNearest(pt[0], pt[1], 0.45);
        if (snappedOk) return snappedOk;
      }
      if (lat >= 24.0 && lat <= 28.0 && lon >= 140.5 && lon <= 154.5) {
        projectOgasawaraXY(lon, lat, pt);
        const snappedOg = this.ogasawara.lookupNearest(pt[0], pt[1], 0.5);
        if (snappedOg) return snappedOg;
      }
    }
    return null;
  }
}

// --- Fast Timestamp Parsing ---

/**
 * Ultra-fast ISO-8601 parser for standard GPX timestamps like "2024-02-01T17:29:41Z"
 * or "2024-02-01T17:29:41.123+09:00". Falls back to Date.parse for unusual formats.
 * Returns Unix timestamp in seconds (float) or NaN.
 */
export function parseIsoTimestampFast(str) {
  const s = str.trim();
  const len = s.length;
  // Fast path: YYYY-MM-DDTHH:MM:SSZ (or with .sss / +HH:MM / -HH:MM)
  if (
    len >= 19 &&
    s.charCodeAt(4) === 45 &&
    s.charCodeAt(7) === 45 &&
    (s.charCodeAt(10) === 84 || s.charCodeAt(10) === 32) &&
    s.charCodeAt(13) === 58 &&
    s.charCodeAt(16) === 58
  ) {
    const yr =
      (s.charCodeAt(0) - 48) * 1000 +
      (s.charCodeAt(1) - 48) * 100 +
      (s.charCodeAt(2) - 48) * 10 +
      (s.charCodeAt(3) - 48);
    const mo = (s.charCodeAt(5) - 48) * 10 + (s.charCodeAt(6) - 48);
    const dy = (s.charCodeAt(8) - 48) * 10 + (s.charCodeAt(9) - 48);
    const hr = (s.charCodeAt(11) - 48) * 10 + (s.charCodeAt(12) - 48);
    const mi = (s.charCodeAt(14) - 48) * 10 + (s.charCodeAt(15) - 48);
    const sc = (s.charCodeAt(17) - 48) * 10 + (s.charCodeAt(18) - 48);

    if (yr >= 1970 && yr <= 2100 && mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31) {
      let utcMs = Date.UTC(yr, mo - 1, dy, hr, mi, sc);
      let idx = 19;
      // Optional fractional seconds
      if (idx < len && s.charCodeAt(idx) === 46) {
        idx++;
        let frac = 0;
        let div = 1;
        while (idx < len) {
          const c = s.charCodeAt(idx);
          if (c >= 48 && c <= 57) {
            frac = frac * 10 + (c - 48);
            div *= 10;
            idx++;
          } else {
            break;
          }
        }
        utcMs += (frac / div) * 1000;
      }
      if (idx === len || (idx === len - 1 && (s.charCodeAt(idx) === 90 || s.charCodeAt(idx) === 122))) {
        return utcMs * 0.001;
      }
      // Timezone offset (+09:00 or -0500)
      const signCh = s.charCodeAt(idx);
      if (signCh === 43 || signCh === 45) {
        const sign = signCh === 43 ? 1 : -1;
        const rest = s.slice(idx + 1).replace(":", "");
        if (rest.length >= 4) {
          const tzH = parseInt(rest.slice(0, 2), 10);
          const tzM = parseInt(rest.slice(2, 4), 10);
          if (!Number.isNaN(tzH) && !Number.isNaN(tzM)) {
            utcMs -= sign * (tzH * 3600 + tzM * 60) * 1000;
            return utcMs * 0.001;
          }
        }
      }
    }
  }
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? NaN : ms * 0.001;
}

/**
 * Parse flexible timestamp value (Unix s / ms / us / ns, ISO-8601, YYYY/MM/DD HH:MM:SS).
 * Returns Unix seconds or NaN.
 */
export function parseFlexibleTimestamp(raw) {
  if (!raw) return NaN;
  const s = raw.trim();
  if (!s) return NaN;

  // Fast numeric check
  const c0 = s.charCodeAt(0);
  if (c0 >= 48 && c0 <= 57) {
    // Pure number (integer or float)
    let isNum = true;
    let hasDot = false;
    for (let i = 1; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c === 46) {
        hasDot = true;
      } else if (c < 48 || c > 57) {
        isNum = false;
        break;
      }
    }
    if (isNum) {
      // Compact 14-digit YYYYMMDDHHmmss (e.g., 20240201172941) used by some GPS loggers
      if (!hasDot && s.length === 14) {
        const yr = parseInt(s.slice(0, 4), 10);
        const mo = parseInt(s.slice(4, 6), 10);
        const dy = parseInt(s.slice(6, 8), 10);
        const hr = parseInt(s.slice(8, 10), 10);
        const mi = parseInt(s.slice(10, 12), 10);
        const sc = parseInt(s.slice(12, 14), 10);
        if (yr >= 1970 && yr <= 2099 && mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31 && hr <= 23 && mi <= 59 && sc <= 59) {
          return Date.UTC(yr, mo - 1, dy, hr, mi, sc) * 0.001;
        }
      }
      const n = parseFloat(s);
      if (Number.isNaN(n)) return NaN;
      if (n > 1e16) return n * 1e-9; // nanoseconds
      if (n > 1e13) return n * 1e-6; // microseconds
      if (n > 1e11) return n * 1e-3; // milliseconds
      if (n > 1e8 && n < 4e9) return n; // seconds (1973..2096)
      return NaN;
    }
  }

  // Normalize slashes "2024/02/01 12:30:00" -> "2024-02-01T12:30:00"
  if (s.length >= 10 && s.charCodeAt(4) === 47 && s.charCodeAt(7) === 47) {
    const normalized = s.slice(0, 4) + "-" + s.slice(5, 7) + "-" + s.slice(8);
    return parseIsoTimestampFast(normalized);
  }
  return parseIsoTimestampFast(s);
}

// --- Growable Typed-Array Point Collector (low memory, zero GC churn) ---

export class JapanPointBuffer {
  constructor(initialCapacity = 16384) {
    this.cap = initialCapacity;
    this.len = 0;
    this.ts = new Float64Array(this.cap); // Unix seconds (NaN if missing)
    this.lat = new Float32Array(this.cap);
    this.lon = new Float32Array(this.cap);
    this.speed = new Float32Array(this.cap); // m/s (-1 if missing)
    this.alt = new Float32Array(this.cap); // meters (NaN if missing)
    this.acc = new Float32Array(this.cap); // meters (-1 if missing)
    this.validTsCount = 0;
  }

  push(ts, lat, lon, speed, alt, acc) {
    if (this.len === this.cap) {
      this._grow();
    }
    const i = this.len++;
    this.ts[i] = ts;
    this.lat[i] = lat;
    this.lon[i] = lon;
    this.speed[i] = speed;
    this.alt[i] = alt;
    this.acc[i] = acc;
    if (!Number.isNaN(ts)) this.validTsCount++;
  }

  _grow() {
    const nextCap = this.cap * 2;
    const grow64 = (a) => {
      const b = new Float64Array(nextCap);
      b.set(a);
      return b;
    };
    const grow32 = (a) => {
      const b = new Float32Array(nextCap);
      b.set(a);
      return b;
    };
    this.ts = grow64(this.ts);
    this.lat = grow32(this.lat);
    this.lon = grow32(this.lon);
    this.speed = grow32(this.speed);
    this.alt = grow32(this.alt);
    this.acc = grow32(this.acc);
    this.cap = nextCap;
  }
}

// --- High-Performance Streaming GPX Parser (Zero XML DOM!) ---

function extractAttrFloat(tagStr, attrName) {
  // Match attrName="value" or attrName = 'value'
  const len = tagStr.length;
  const aLen = attrName.length;
  let idx = tagStr.indexOf(attrName);
  while (idx >= 0) {
    if (idx === 0 || tagStr.charCodeAt(idx - 1) <= 32) {
      let p = idx + aLen;
      while (p < len && tagStr.charCodeAt(p) <= 32) p++;
      if (p < len && tagStr.charCodeAt(p) === 61) { // '='
        p++;
        while (p < len && tagStr.charCodeAt(p) <= 32) p++;
        const q = tagStr.charCodeAt(p);
        if (q === 34 || q === 39) {
          p++;
          const end = tagStr.indexOf(q === 34 ? '"' : "'", p);
          if (end > p) return parseFloat(tagStr.slice(p, end));
        }
        return NaN;
      }
    }
    idx = tagStr.indexOf(attrName, idx + 1);
  }
  return NaN;
}

function extractTagContent(block, openTag, closeTag) {
  const s = block.indexOf(openTag);
  if (s < 0) return null;
  const start = s + openTag.length;
  const e = block.indexOf(closeTag, start);
  if (e < 0) return null;
  return block.slice(start, e);
}

function extractSpeedFromGpxBlock(block) {
  // Support <gpxtpx:speed>, <ns3:speed>, <speed>
  let val = extractTagContent(block, "speed>", "<");
  if (val !== null) {
    const n = parseFloat(val);
    return Number.isNaN(n) ? -1 : n;
  }
  return -1;
}

function extractAccFromGpxBlock(block) {
  let val = extractTagContent(block, "<hAcc>", "</hAcc>");
  if (val === null) val = extractTagContent(block, "<accuracy>", "</accuracy>");
  if (val === null) val = extractTagContent(block, "<horizontalAccuracy>", "</horizontalAccuracy>");
  if (val !== null) {
    const n = parseFloat(val);
    return Number.isNaN(n) ? -1 : n;
  }
  return -1;
}

export class GpxStreamParser {
  constructor(pointBuffer) {
    this.buf = pointBuffer;
    this.carry = "";
    this.totalPoints = 0;
    this.japanPoints = 0;
    this.creator = "";
    this._checkedCreator = false;
  }

  feed(chunkText) {
    const text = this.carry ? this.carry + chunkText : chunkText;
    if (!this._checkedCreator && text.length > 0) {
      this._checkedCreator = true;
      const gpxIdx = text.indexOf("<gpx");
      if (gpxIdx >= 0) {
        const gpxEnd = text.indexOf(">", gpxIdx);
        if (gpxEnd > gpxIdx) {
          const hdr = text.slice(gpxIdx, gpxEnd + 1);
          const m = hdr.match(/creator\s*=\s*["']([^"']+)["']/i);
          if (m) this.creator = m[1];
        }
      }
    }

    const len = text.length;
    let pos = 0;

    // Maintain cached next-occurrence pointers for O(N) linear scanning!
    // Without caching, searching for absent <rtept>/<wpt> on every <trkpt> would be O(N^2).
    let iTrk = text.indexOf("<trkpt", 0);
    let iRte = text.indexOf("<rtept", 0);
    let iWpt = text.indexOf("<wpt", 0);

    while (pos < len) {
      if (iTrk >= 0 && iTrk < pos) iTrk = text.indexOf("<trkpt", pos);
      if (iRte >= 0 && iRte < pos) iRte = text.indexOf("<rtept", pos);
      if (iWpt >= 0 && iWpt < pos) iWpt = text.indexOf("<wpt", pos);

      let start = -1;
      let tagLen = 0;
      let closeTag = "";

      if (iTrk >= 0) {
        start = iTrk;
        tagLen = 6;
        closeTag = "</trkpt>";
      }
      if (iRte >= 0 && (start < 0 || iRte < start)) {
        start = iRte;
        tagLen = 6;
        closeTag = "</rtept>";
      }
      if (iWpt >= 0 && (start < 0 || iWpt < start)) {
        start = iWpt;
        tagLen = 4;
        closeTag = "</wpt>";
      }

      if (start < 0) {
        // Keep last 8 chars in case a tag like "<trkpt" is split across chunk boundary
        this.carry = len > 8 ? text.slice(len - 8) : text;
        return;
      }

      // Ensure tag name boundary (space, tab, newline, >, /)
      if (start + tagLen < len) {
        const nextCh = text.charCodeAt(start + tagLen);
        if (nextCh > 32 && nextCh !== 62 && nextCh !== 47) {
          pos = start + tagLen;
          continue;
        }
      }

      const openEnd = text.indexOf(">", start + tagLen);
      if (openEnd < 0) {
        this.carry = text.slice(start);
        return;
      }

      const isSelfClosing = text.charCodeAt(openEnd - 1) === 47; // '/'
      let endIdx = openEnd + 1;
      let body = "";

      if (!isSelfClosing) {
        const closeIdx = text.indexOf(closeTag, openEnd + 1);
        if (closeIdx < 0) {
          // Incomplete tag spanning into next chunk
          this.carry = text.slice(start);
          return;
        }
        body = text.slice(openEnd + 1, closeIdx);
        endIdx = closeIdx + closeTag.length;
      }

      this.totalPoints++;
      const openTagStr = text.slice(start + tagLen, openEnd);
      const lat = extractAttrFloat(openTagStr, "lat");
      const lon = extractAttrFloat(openTagStr, "lon");

      // Ultra-fast Japan bbox reject BEFORE parsing time/ele/extensions!
      if (!Number.isNaN(lat) && !Number.isNaN(lon) && isInJapanBBox(lat, lon)) {
        let ts = NaN;
        let alt = NaN;
        let speed = -1;
        let acc = -1;
        if (body) {
          const timeStr = extractTagContent(body, "<time>", "</time>");
          if (timeStr !== null) ts = parseIsoTimestampFast(timeStr);
          const eleStr = extractTagContent(body, "<ele>", "</ele>");
          if (eleStr !== null) {
            const e = parseFloat(eleStr);
            if (!Number.isNaN(e)) alt = e;
          }
          speed = extractSpeedFromGpxBlock(body);
          acc = extractAccFromGpxBlock(body);
        }
        this.buf.push(ts, lat, lon, speed, alt, acc);
        this.japanPoints++;
      }

      pos = endIdx;
    }

    this.carry = "";
  }

  finish() {
    if (this.carry) {
      const rem = this.carry;
      this.carry = "";
      this.feed(rem + "        ");
      this.carry = "";
    }
    return {
      format: "gpx",
      appHint: "GPX",
      totalPoints: this.totalPoints,
      japanPoints: this.japanPoints,
    };
  }
}

// --- Intelligent CSV Auto-Detector & Fast Chunked Scanner ---

function normalizeColName(name) {
  return String(name || "")
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_\-().（）[\]/]+/g, "");
}

function splitCsvLine(line, delim) {
  // Fast path: no quotes in line (99.9% of GPS CSVs)
  if (line.indexOf('"') < 0) {
    return line.split(delim);
  }
  const out = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQ = !inQ;
      }
    } else if (ch === delim && !inQ) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function detectDelimiter(sampleLines) {
  const candidates = [",", "\t", ";"];
  let bestDelim = ",";
  let bestScore = -1;

  for (const d of candidates) {
    const counts = [];
    for (const ln of sampleLines) {
      if (!ln.trim()) continue;
      counts.push(splitCsvLine(ln, d).length);
    }
    if (counts.length === 0) continue;
    const cols = counts[0];
    if (cols < 2) continue;
    const consistent = counts.filter((c) => c === cols).length / counts.length;
    const score = consistent * 100 + Math.min(cols, 20);
    if (score > bestScore) {
      bestScore = score;
      bestDelim = d;
    }
  }
  return bestDelim;
}

const COL_PATTERNS = {
  lat: [
    { re: /^(wgs84?lat|latitude|lat|纬度|緯度|gpslat|gpslatitude|positionlat)$/, score: 100 },
    { re: /^(latdeg|latdegree|startlat|locationlat|coordlat|pointlat|geolat)$/, score: 85 },
    { re: /(latitude|纬度|緯度)/, score: 75 },
    { re: /(^lat$|lat$)/, score: 65 },
  ],
  lon: [
    { re: /^(wgs84?lon|wgs84?lng|longitude|lon|lng|long|经度|経度|gpslon|gpslng|gpslongitude|positionlong|positionlon)$/, score: 100 },
    { re: /^(londeg|lngdeg|longdeg|startlon|locationlon|coordlon|pointlon|geolon|geolng)$/, score: 85 },
    { re: /(longitude|经度|経度)/, score: 75 },
    { re: /(^lon$|^lng$|^long$|lon$|lng$|long$)/, score: 65 },
  ],
  combinedCoord: [
    { re: /^(lonlat|latlon|latlng|lnglat|coordinates|coordinate|coord|location|wkt|geom|geometry|point|经纬度|緯度経度)$/, score: 90 },
  ],
  time: [
    { re: /^(timestamp|geotime|datatime|datetime|fixtime|isotst|tst|gpstime|utctime|utc|time|recordedat|createdat|时间|时间戳|日時|時刻|記録日時)$/, score: 100 },
    { re: /^(devicetime|timems|timesec|epoch|ts|unixtime|locatetime|locationtime|pointtime|loctime|recordtime|tracktime|localtimestamp|starttime|dateandtime)$/, score: 90 },
    { re: /^(servertime|updatetime|collecttime|ctime)$/, score: 80 },
    { re: /(timestamp|datetime|datatime|geotime|时间|日時|時刻)/, score: 75 },
    { re: /(time|date)/, score: 50 },
  ],
  dateOnly: [
    { re: /^(date|day|日期|日付|年月日)$/, score: 90 },
  ],
  timeOnly: [
    { re: /^(time|clock|时间|時刻)$/, score: 85 },
  ],
  speed: [
    { re: /^(speed|spd|velocity|vel|speedms|speedmps|enhancedspeed|速度)$/, score: 100 },
    { re: /^(speedkmh|speedkph|kmh|kph|speedmph|speedknots)$/, score: 95 },
    { re: /(speed|velocity|速度)/, score: 70 },
  ],
  alt: [
    { re: /^(altitude|alt|elevation|ele|height|enhancedaltitude|altitudem|elevationm|altm|elem|海拔|高度|標高)$/, score: 100 },
    { re: /(altitude|elevation|海拔|標高)/, score: 75 },
  ],
  acc: [
    { re: /^(accuracy|hacc|horizontalaccuracy|gpsaccuracy|accuracym|acc|precision|精度|水平精度)$/, score: 100 },
    { re: /(accuracy|hacc|精度)/, score: 75 },
  ],
};

function matchHeaderScore(normName, field) {
  // Penalize GCJ/BD coordinates slightly if WGS/standard lat/lon also exists
  let penalty = 0;
  if ((field === "lat" || field === "lon") && /(gcj|bd09|baidu|mars|amap)/.test(normName)) {
    penalty = 20;
  }
  if (field === "lon" && /(along|belong|prolong|oblong)/.test(normName)) {
    return 0;
  }
  if (field === "acc" && /(vertical|vacc|altitude)/.test(normName)) {
    return 0;
  }
  if (field === "time" && /(vertical|zone|offset|duration|elapsed|spent|stay|daytime|grouptime)/.test(normName)) {
    return 0;
  }
  const pats = COL_PATTERNS[field];
  for (let i = 0; i < pats.length; i++) {
    if (pats[i].re.test(normName)) {
      return Math.max(1, pats[i].score - penalty);
    }
  }
  return 0;
}

/**
 * Parse a single combined coordinate string such as:
 * - WKT: "POINT(139.7671 35.6812)" or "POINT Z (139.7671 35.6812 15)"
 * - Pair: "35.6812,139.7671" or "139.7671 35.6812"
 * Returns [lat, lon] or null.
 */
function parseCombinedCoord(raw, preferLonFirst = false) {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;

  // WKT POINT(lon lat [z])
  if (s.charCodeAt(0) === 80 || s.charCodeAt(0) === 112) {
    const m = s.match(/^point(?:\s+[zm]{1,2})?\s*\(\s*([-+]?\d+(?:\.\d+)?)\s+([-+]?\d+(?:\.\d+)?)/i);
    if (m) {
      const lon = parseFloat(m[1]);
      const lat = parseFloat(m[2]);
      if (!Number.isNaN(lat) && !Number.isNaN(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
        return [lat, lon];
      }
    }
  }

  // Generic pair: "a,b" or "a b" or "a/b"
  const m = s.match(/^([-+]?\d+(?:\.\d+)?)\s*[,/\s]\s*([-+]?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const a = parseFloat(m[1]);
  const b = parseFloat(m[2]);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;

  if (Math.abs(a) > 90 && Math.abs(b) <= 90) return [b, a]; // a is clearly lon
  if (Math.abs(b) > 90 && Math.abs(a) <= 90) return [a, b]; // b is clearly lon
  return preferLonFirst ? [b, a] : [a, b];
}

/**
 * Intelligently infer CSV schema (delimiter, header row presence, column indices, speed unit, app hint)
 * from the first ~80 lines of the file.
 */
export function detectCsvSchema(sampleText) {
  const rawLines = sampleText
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .slice(0, 80);

  if (rawLines.length === 0) {
    throw new Error("CSV_EMPTY");
  }

  const delim = detectDelimiter(rawLines);
  const firstRow = splitCsvLine(rawLines[0], delim);
  const numCols = firstRow.length;

  // Determine whether first row is a header row (contains non-numeric column names)
  let nonNumericCount = 0;
  for (const cell of firstRow) {
    const t = cell.trim();
    if (t && Number.isNaN(Number(t))) nonNumericCount++;
  }
  const hasHeader = nonNumericCount >= Math.max(2, Math.ceil(numCols * 0.4));
  const headers = hasHeader ? firstRow.map((h) => h.trim()) : firstRow.map((_, i) => `col_${i}`);
  const dataRows = (hasHeader ? rawLines.slice(1) : rawLines).map((l) => splitCsvLine(l, delim));

  // 1. Score columns by header name
  const cols = {
    lat: -1,
    lon: -1,
    combinedCoord: -1,
    combinedPreferLonFirst: false,
    time: -1,
    dateOnly: -1,
    timeOnly: -1,
    speed: -1,
    alt: -1,
    acc: -1,
  };

  if (hasHeader) {
    const normHeaders = headers.map(normalizeColName);
    for (const field of ["lat", "lon", "combinedCoord", "time", "speed", "alt", "acc"]) {
      let bestIdx = -1;
      let bestSc = 0;
      for (let i = 0; i < normHeaders.length; i++) {
        const sc = matchHeaderScore(normHeaders[i], field);
        if (sc > bestSc) {
          bestSc = sc;
          bestIdx = i;
        }
      }
      cols[field] = bestIdx;
    }
    if (cols.combinedCoord >= 0) {
      const hNorm = normHeaders[cols.combinedCoord];
      cols.combinedPreferLonFirst = /(lonlat|lnglat|wkt|geom|point)/.test(hNorm);
    }

    // Check split date + time columns (e.g., "date" + "time")
    let dateIdx = -1;
    let timeOnlyIdx = -1;
    for (let i = 0; i < normHeaders.length; i++) {
      if (matchHeaderScore(normHeaders[i], "dateOnly") > 0 && dateIdx < 0) dateIdx = i;
      if (matchHeaderScore(normHeaders[i], "timeOnly") > 0 && timeOnlyIdx < 0) timeOnlyIdx = i;
    }
    if (dateIdx >= 0 && timeOnlyIdx >= 0 && dateIdx !== timeOnlyIdx && dataRows.length > 0) {
      const sampleDate = (dataRows[0][dateIdx] || "").trim();
      const sampleTime = (dataRows[0][timeOnlyIdx] || "").trim();
      if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(sampleDate) && /^\d{1,2}:\d{2}/.test(sampleTime)) {
        cols.dateOnly = dateIdx;
        cols.timeOnly = timeOnlyIdx;
        cols.time = -1;
      }
    }
  }

  // 2. Statistical value validation & headerless fallback!
  const sampleStats = [];
  for (let c = 0; c < numCols; c++) {
    let validNum = 0;
    let validTs = 0;
    let inLatRange = 0;
    let inLonRange = 0;
    let inJapanLat = 0;
    let inJapanLon = 0;
    let minVal = Infinity;
    let maxVal = -Infinity;
    const distinct = new Set();

    for (let r = 0; r < dataRows.length; r++) {
      const raw = (dataRows[r][c] || "").trim();
      if (!raw) continue;
      const num = Number(raw);
      if (!Number.isNaN(num)) {
        validNum++;
        distinct.add(raw);
        if (num < minVal) minVal = num;
        if (num > maxVal) maxVal = num;
        if (num >= -90 && num <= 90) inLatRange++;
        if (num >= -180 && num <= 180) inLonRange++;
        if (num >= 20 && num <= 46.5) inJapanLat++;
        if (num >= 122 && num <= 154.5) inJapanLon++;
      }
      if (!Number.isNaN(parseFlexibleTimestamp(raw))) {
        validTs++;
      }
    }
    sampleStats.push({
      c,
      validNum,
      validTs,
      inLatRange,
      inLonRange,
      inJapanLat,
      inJapanLon,
      minVal,
      maxVal,
      distinctCount: distinct.size,
      isConstant: distinct.size <= 1,
    });
  }

  // Detect swapped lat/lon if header matched but values clearly show lon > 90 in lat column!
  if (cols.lat >= 0 && cols.lon >= 0 && dataRows.length > 0) {
    const sLat = sampleStats[cols.lat];
    const sLon = sampleStats[cols.lon];
    if (sLat && sLon && sLat.validNum > 0 && sLon.validNum > 0) {
      if (Math.abs(sLat.maxVal) > 90 && Math.abs(sLon.maxVal) <= 90) {
        const tmp = cols.lat;
        cols.lat = cols.lon;
        cols.lon = tmp;
      }
    }
  }

  // Fallback inference when lat or lon couldn't be determined from headers
  if (cols.lat < 0 || cols.lon < 0) {
    const nRows = Math.max(1, dataRows.length);
    // Find timestamp first so we don't confuse it
    if (cols.time < 0 && cols.dateOnly < 0) {
      let bestT = -1;
      let bestTCount = 0;
      for (const st of sampleStats) {
        if (st.validTs >= nRows * 0.7 && st.validTs > bestTCount) {
          bestTCount = st.validTs;
          bestT = st.c;
        }
      }
      cols.time = bestT;
    }

    // Score remaining numeric non-constant columns for lon (East Asia / Japan: 100..155) and lat (15..55)
    let bestLon = cols.lon;
    let bestLat = cols.lat;

    if (bestLon < 0) {
      let bestScore = 0;
      for (const st of sampleStats) {
        if (st.c === cols.time || st.c === bestLat || st.validNum < nRows * 0.7) continue;
        // Prefer values in 100..160 (East Asia/Japan) with decimal precision
        if (st.minVal >= -180 && st.maxVal <= 180 && st.inLonRange >= nRows * 0.8) {
          const eastAsiaBonus = st.minVal >= 70 && st.maxVal <= 160 ? 50 : 0;
          const jpBonus = st.inJapanLon > 0 ? 30 : 0;
          const decBonus = st.distinctCount > 1 ? 15 : 0;
          const notLatBonus = st.maxVal > 90 ? 40 : 0;
          const sc = eastAsiaBonus + jpBonus + decBonus + notLatBonus;
          if (sc > bestScore) {
            bestScore = sc;
            bestLon = st.c;
          }
        }
      }
    }

    if (bestLat < 0) {
      let bestScore = 0;
      for (const st of sampleStats) {
        if (st.c === cols.time || st.c === bestLon || st.validNum < nRows * 0.7) continue;
        if (st.minVal >= -90 && st.maxVal <= 90 && st.inLatRange >= nRows * 0.8) {
          const midLatBonus = st.minVal >= 15 && st.maxVal <= 55 ? 50 : 0;
          const jpBonus = st.inJapanLat > 0 ? 30 : 0;
          const decBonus = st.distinctCount > 1 ? 15 : 0;
          const sc = midLatBonus + jpBonus + decBonus;
          if (sc > bestScore) {
            bestScore = sc;
            bestLat = st.c;
          }
        }
      }
    }

    cols.lat = bestLat;
    cols.lon = bestLon;
  }

  // Fallback for combined coordinate column (e.g., WKT POINT(lon lat) or "lat,lon")
  if (cols.lat < 0 || cols.lon < 0) {
    const nRows = Math.max(1, dataRows.length);
    if (cols.combinedCoord < 0) {
      for (let c = 0; c < numCols; c++) {
        if (c === cols.time || c === cols.dateOnly || c === cols.timeOnly) continue;
        let hits = 0;
        for (let r = 0; r < dataRows.length; r++) {
          if (parseCombinedCoord(dataRows[r][c], false)) hits++;
        }
        if (hits >= Math.max(1, Math.ceil(nRows * 0.7))) {
          cols.combinedCoord = c;
          break;
        }
      }
    } else {
      // Verify the header-matched combinedCoord column actually parses as coordinates
      let hits = 0;
      for (let r = 0; r < dataRows.length; r++) {
        if (parseCombinedCoord(dataRows[r][cols.combinedCoord], cols.combinedPreferLonFirst)) hits++;
      }
      if (hits === 0) cols.combinedCoord = -1;
    }
  } else {
    cols.combinedCoord = -1;
  }

  // Fallback for timestamp if still missing
  if (cols.time < 0 && cols.dateOnly < 0) {
    const nRows = Math.max(1, dataRows.length);
    for (const st of sampleStats) {
      if (st.c === cols.lat || st.c === cols.lon || st.c === cols.combinedCoord) continue;
      if (st.validTs >= nRows * 0.7) {
        cols.time = st.c;
        break;
      }
    }
  }

  if ((cols.lat < 0 || cols.lon < 0) && cols.combinedCoord < 0) {
    throw new Error("CSV_NO_COORDS");
  }

  // Speed unit detection (km/h -> 1/3.6, mph -> 0.44704, knots -> 0.514444)
  let speedScale = 1.0;
  if (cols.speed >= 0 && hasHeader) {
    const h = headers[cols.speed].toLowerCase();
    const normSet = new Set(headers.map(normalizeColName));
    if (h.includes("km") || h.includes("kph") || (normalizeColName(h) === "vel" && (normSet.has("tst") || normSet.has("isotst")))) {
      speedScale = 1 / 3.6;
    } else if (h.includes("mph")) {
      speedScale = 0.44704;
    } else if (h.includes("knot") || h.includes("kt")) {
      speedScale = 0.514444;
    }
  }

  return {
    delim,
    hasHeader,
    headers,
    cols,
    speedScale,
    appHint: "CSV",
    columnSummary: {
      lat: cols.combinedCoord >= 0 ? headers[cols.combinedCoord] : headers[cols.lat],
      lon: cols.combinedCoord >= 0 ? headers[cols.combinedCoord] : headers[cols.lon],
      combined: cols.combinedCoord >= 0 ? headers[cols.combinedCoord] : null,
      time:
        cols.dateOnly >= 0
          ? `${headers[cols.dateOnly]} + ${headers[cols.timeOnly]}`
          : cols.time >= 0
            ? headers[cols.time]
            : null,
      speed: cols.speed >= 0 ? headers[cols.speed] : null,
      alt: cols.alt >= 0 ? headers[cols.alt] : null,
      acc: cols.acc >= 0 ? headers[cols.acc] : null,
    },
  };
}

export class CsvStreamParser {
  constructor(pointBuffer, schema) {
    this.buf = pointBuffer;
    this.schema = schema;
    this.carry = "";
    this.skippedHeader = !schema.hasHeader;
    this.totalPoints = 0;
    this.japanPoints = 0;

    // Precompute max needed column index for ultra-fast early-stop scanning
    const c = schema.cols;
    this.cLat = c.lat;
    this.cLon = c.lon;
    this.cCombined = c.combinedCoord;
    this.combinedPreferLonFirst = Boolean(c.combinedPreferLonFirst);
    this.cTime = c.time;
    this.cDateOnly = c.dateOnly;
    this.cTimeOnly = c.timeOnly;
    this.cSpeed = c.speed;
    this.cAlt = c.alt;
    this.cAcc = c.acc;
    this.delim = schema.delim;
    this.speedScale = schema.speedScale;
  }

  _processLine(line) {
    const trimmed = line.endsWith("\r") ? line.slice(0, -1) : line;
    if (!trimmed) return;
    if (!this.skippedHeader) {
      this.skippedHeader = true;
      return;
    }

    const parts = splitCsvLine(trimmed, this.delim);
    let lat = NaN;
    let lon = NaN;
    if (this.cCombined >= 0) {
      const pair = parseCombinedCoord(parts[this.cCombined], this.combinedPreferLonFirst);
      if (!pair) return;
      lat = pair[0];
      lon = pair[1];
    } else {
      lat = parseFloat(parts[this.cLat]);
      lon = parseFloat(parts[this.cLon]);
    }
    if (Number.isNaN(lat) || Number.isNaN(lon)) return;

    this.totalPoints++;
    if (!isInJapanBBox(lat, lon)) return;

    let ts = NaN;
    if (this.cTime >= 0 && parts[this.cTime]) {
      ts = parseFlexibleTimestamp(parts[this.cTime]);
    } else if (this.cDateOnly >= 0 && this.cTimeOnly >= 0) {
      const combined = `${(parts[this.cDateOnly] || "").trim()} ${(parts[this.cTimeOnly] || "").trim()}`;
      ts = parseFlexibleTimestamp(combined);
    }

    let speed = -1;
    if (this.cSpeed >= 0 && parts[this.cSpeed] !== undefined && parts[this.cSpeed] !== "") {
      const s = parseFloat(parts[this.cSpeed]);
      if (!Number.isNaN(s) && s >= 0) speed = s * this.speedScale;
    }

    let alt = NaN;
    if (this.cAlt >= 0 && parts[this.cAlt] !== undefined && parts[this.cAlt] !== "") {
      const a = parseFloat(parts[this.cAlt]);
      if (!Number.isNaN(a)) alt = a;
    }

    let acc = -1;
    if (this.cAcc >= 0 && parts[this.cAcc] !== undefined && parts[this.cAcc] !== "") {
      const ac = parseFloat(parts[this.cAcc]);
      if (!Number.isNaN(ac) && ac >= 0) acc = ac;
    }

    this.buf.push(ts, lat, lon, speed, alt, acc);
    this.japanPoints++;
  }

  feed(chunkText) {
    const text = this.carry ? this.carry + chunkText : chunkText;
    let start = 0;
    let nl = text.indexOf("\n", start);
    while (nl >= 0) {
      this._processLine(text.slice(start, nl));
      start = nl + 1;
      nl = text.indexOf("\n", start);
    }
    this.carry = start < text.length ? text.slice(start) : "";
  }

  finish() {
    if (this.carry) {
      this._processLine(this.carry);
      this.carry = "";
    }
    return {
      format: "csv",
      appHint: this.schema.appHint,
      columnSummary: this.schema.columnSummary,
      totalPoints: this.totalPoints,
      japanPoints: this.japanPoints,
    };
  }
}

// --- Visit Segmentation & Per-Municipality Behavioral Metrics ---

const JST_OFFSET_SEC = 9 * 3600;
const DAY_SEC = 86400;

function approxDistMeters(lat1, lon1, lat2, lon2) {
  const dy = (lat2 - lat1) * 111320.0;
  const dx = (lon2 - lon1) * 111320.0 * Math.cos(((lat1 + lat2) * 0.5) * DEG2RAD);
  return Math.hypot(dx, dy);
}

/**
 * Compute overlap seconds with JST [23:00, 06:00] night window and add qualifying
 * night date IDs (overlap >= minNightSec) into targetMap (nightDayId -> overlapSec).
 */
function accumulateNightOverlap(t0, t1, nightOverlapMap) {
  if (t1 <= t0) return;
  const j0 = t0 + JST_OFFSET_SEC;
  const j1 = t1 + JST_OFFSET_SEC;
  const day0 = Math.floor(j0 / DAY_SEC) - 1;
  const day1 = Math.floor(j1 / DAY_SEC);
  for (let d = day0; d <= day1; d++) {
    const w0 = d * DAY_SEC + 23 * 3600;
    const w1 = w0 + 7 * 3600; // 06:00 next day JST
    const ov = Math.min(j1, w1) - Math.max(j0, w0);
    if (ov > 0) {
      nightOverlapMap.set(d, (nightOverlapMap.get(d) || 0) + ov);
    }
  }
}

function getOrCreateMuniMetric(map, id) {
  let m = map.get(id);
  if (!m) {
    m = {
      id,
      groundPoints: 0,
      flightPoints: 0,
      fwssPixels: 0,
      visits: 0,
      slowSecTotal: 0,
      maxVisitSlowSec: 0,
      maxDailySlowSec: 0,
      dailySlowMap: new Map(), // jstDayId -> slowSec
      nightOverlapMap: new Map(), // nightDayId -> stationaryNightSec (23:00-06:00 JST)
      daysSet: new Set(),
      firstTs: Infinity,
      lastTs: -Infinity,
    };
    map.set(id, m);
  }
  return m;
}

/**
 * Analyze collected Japan GPS points (and optional FWSS revealed municipality pixels)
 * using the spatial index and produce compact per-municipality behavioral summaries
 * that can be instantaneously re-classified under any rule preset or threshold.
 */
export function analyzeJapanPoints(pointBuf, spatialIndex, onProgress = null, fwssMuniPixels = null) {
  const n = pointBuf.len;
  const hasTimestamps = n > 0 && pointBuf.validTsCount >= Math.max(1, n * 0.5);

  // 1. Filter bad accuracy (> 500m) and sort by timestamp if timestamps exist
  const indices = new Int32Array(n);
  let validCount = 0;
  let droppedBadAcc = 0;

  for (let i = 0; i < n; i++) {
    const acc = pointBuf.acc[i];
    if (acc > 500) {
      droppedBadAcc++;
      continue;
    }
    indices[validCount++] = i;
  }

  let sortedIdx = indices.subarray(0, validCount);
  if (hasTimestamps && validCount > 1) {
    // Check if already sorted (very common for single GPX/CSV!)
    let isSorted = true;
    const tsArr = pointBuf.ts;
    for (let k = 1; k < validCount; k++) {
      if (tsArr[sortedIdx[k]] < tsArr[sortedIdx[k - 1]]) {
        isSorted = false;
        break;
      }
    }
    if (!isSorted) {
      sortedIdx.sort((a, b) => {
        const ta = tsArr[a];
        const tb = tsArr[b];
        if (Number.isNaN(ta)) return 1;
        if (Number.isNaN(tb)) return -1;
        return ta - tb;
      });
    }
  }

  // 2. Deduplicate & map every point to municipality + detect flights
  const mappedT = [];
  const mappedMuni = [];
  const mappedLat = [];
  const mappedLon = [];
  const mappedSpd = [];

  const metricsMap = new Map();
  let groundMatched = 0;
  let flightMatched = 0;
  let flightPointsTotal = 0;
  let unmatchedGround = 0;

  let prevT = -Infinity;
  let prevLat = 0;
  let prevLon = 0;
  const progressStep = Math.max(4000, Math.floor(validCount / 25));

  for (let k = 0; k < validCount; k++) {
    if (onProgress && k > 0 && k % progressStep === 0) {
      onProgress(k / validCount);
    }
    const i = sortedIdx[k];
    const t = pointBuf.ts[i];
    const lat = pointBuf.lat[i];
    const lon = pointBuf.lon[i];
    const spd = pointBuf.speed[i];
    const alt = pointBuf.alt[i];

    // Deduplicate identical timestamp + near-identical coords (when merging overlapping exports)
    if (hasTimestamps && !Number.isNaN(t) && t === prevT && Math.abs(lat - prevLat) < 1e-5 && Math.abs(lon - prevLon) < 1e-5) {
      continue;
    }

    // Implied speed check for flight detection when speed/alt missing
    let impliedSpd = -1;
    if (hasTimestamps && !Number.isNaN(t) && prevT > -Infinity) {
      const dt = t - prevT;
      if (dt > 0 && dt <= 600) {
        const dist = approxDistMeters(prevLat, prevLon, lat, lon);
        if (dist > 5000 && dt >= 25) {
          impliedSpd = dist / dt;
        }
      }
    }

    // Flight detection: > 95 m/s (342 km/h, safely above Shinkansen 320 km/h) or > 3800m (above Mt. Fuji 3776m)
    const isFlight = spd > 95.0 || (!Number.isNaN(alt) && alt > 3800.0) || impliedSpd > 115.0;

    prevT = !Number.isNaN(t) ? t : prevT;
    prevLat = lat;
    prevLon = lon;

    if (isFlight) {
      flightPointsTotal++;
      const mid = spatialIndex.lookup(lat, lon, false);
      if (mid) {
        flightMatched++;
        const m = getOrCreateMuniMetric(metricsMap, mid);
        m.flightPoints++;
        if (!Number.isNaN(t)) {
          if (t < m.firstTs) m.firstTs = t;
          if (t > m.lastTs) m.lastTs = t;
        }
      }
      continue;
    }

    // Ground point spatial lookup (with tight coastal snap)
    const mid = spatialIndex.lookup(lat, lon, true);
    if (!mid) {
      unmatchedGround++;
      continue;
    }
    groundMatched++;

    if (!hasTimestamps || Number.isNaN(t)) {
      const m = getOrCreateMuniMetric(metricsMap, mid);
      m.groundPoints++;
      continue;
    }

    mappedT.push(t);
    mappedMuni.push(mid);
    mappedLat.push(lat);
    mappedLon.push(lon);
    mappedSpd.push(spd);
  }

  // 3. Suppress isolated single-point GPS teleport glitches (A -> B (<20s, fast jump) -> A)
  const mLen = mappedMuni.length;
  const keep = new Uint8Array(mLen);
  keep.fill(1);
  for (let i = 1; i < mLen - 1; i++) {
    if (mappedMuni[i] !== mappedMuni[i - 1] && mappedMuni[i - 1] === mappedMuni[i + 1]) {
      const span = mappedT[i + 1] - mappedT[i - 1];
      if (span <= 25) {
        const d1 = approxDistMeters(mappedLat[i - 1], mappedLon[i - 1], mappedLat[i], mappedLon[i]);
        const d2 = approxDistMeters(mappedLat[i], mappedLon[i], mappedLat[i + 1], mappedLon[i + 1]);
        const jumpSpd = Math.min(d1, d2) / Math.max(1, span * 0.5);
        if (jumpSpd > 45) {
          keep[i] = 0;
        }
      }
    }
  }

  // 4. Segment continuous visits per municipality
  //    Also allow brief <5 min boundary bounce if returning within 1 km to same municipality
  const visits = [];
  for (let i = 0; i < mLen; i++) {
    if (!keep[i]) continue;
    const t = mappedT[i];
    const mid = mappedMuni[i];
    const lat = mappedLat[i];
    const lon = mappedLon[i];
    const spd = mappedSpd[i];

    // Check if we can continue the last visit (or merge across a tiny 1-visit <5min boundary blip)
    let targetVisit = null;
    if (visits.length > 0 && visits[visits.length - 1].mid === mid) {
      const prev = visits[visits.length - 1];
      const dt = t - prev.lastT;
      const dist = approxDistMeters(prev.lastLat, prev.lastLon, lat, lon);
      if (dt <= 2700 || (dt <= 18 * 3600 && dist <= 1500)) {
        targetVisit = prev;
      }
    } else if (visits.length >= 2 && visits[visits.length - 2].mid === mid) {
      // Brief border bounce: left M for < 5 min and returned within 1 km
      const prevSame = visits[visits.length - 2];
      const blip = visits[visits.length - 1];
      const blipDur = blip.lastT - blip.startT;
      const dt = t - prevSame.lastT;
      const dist = approxDistMeters(prevSame.lastLat, prevSame.lastLon, lat, lon);
      if (blipDur <= 300 && dt <= 600 && dist <= 1000) {
        targetVisit = prevSame;
      }
    }

    if (targetVisit) {
      const dt = t - targetVisit.lastT;
      const dist = approxDistMeters(targetVisit.lastLat, targetVisit.lastLon, lat, lon);
      if (dt > 0) {
        const impSpd = dist / dt;
        const effSpd = spd >= 0 ? Math.min(spd, impSpd) : impSpd;
        let slowAdd = 0;
        if (dt <= 1800) {
          if (effSpd <= 3.5) slowAdd = dt; // <= 12.6 km/h: walking / sightseeing / dining / resting
        } else {
          // Stationary indoor/sleep gap (already verified dist <= 1500m)
          slowAdd = dt;
        }
        if (slowAdd > 0) {
          targetVisit.slowSec += slowAdd;
          // Attribute slow time to JST calendar day(s)
          const dayId = Math.floor((targetVisit.lastT + dt * 0.5 + JST_OFFSET_SEC) / DAY_SEC);
          targetVisit.dailySlow.set(dayId, (targetVisit.dailySlow.get(dayId) || 0) + slowAdd);
        }
        // Stationary overnight overlap accumulation
        if (dist <= 1500 || impSpd <= 2.5) {
          accumulateNightOverlap(targetVisit.lastT, t, targetVisit.nightOverlap);
        }
      }
      targetVisit.lastT = t;
      targetVisit.lastLat = lat;
      targetVisit.lastLon = lon;
      targetVisit.pts++;
    } else {
      visits.push({
        mid,
        startT: t,
        lastT: t,
        lastLat: lat,
        lastLon: lon,
        pts: 1,
        slowSec: 0,
        dailySlow: new Map(),
        nightOverlap: new Map(),
      });
    }
  }

  // 5. Aggregate visits into per-municipality summaries
  for (let i = 0; i < visits.length; i++) {
    const v = visits[i];
    const m = getOrCreateMuniMetric(metricsMap, v.mid);
    m.groundPoints += v.pts;
    m.visits++;
    m.slowSecTotal += v.slowSec;
    if (v.slowSec > m.maxVisitSlowSec) m.maxVisitSlowSec = v.slowSec;
    if (v.startT < m.firstTs) m.firstTs = v.startT;
    if (v.lastT > m.lastTs) m.lastTs = v.lastT;

    for (const [dayId, sec] of v.dailySlow.entries()) {
      const next = (m.dailySlowMap.get(dayId) || 0) + sec;
      m.dailySlowMap.set(dayId, next);
      if (next > m.maxDailySlowSec) m.maxDailySlowSec = next;
    }

    // Merge overnight stationary overlap
    for (const [nightId, sec] of v.nightOverlap.entries()) {
      m.nightOverlapMap.set(nightId, (m.nightOverlapMap.get(nightId) || 0) + sec);
    }

    // Record visited JST calendar days
    const d0 = Math.floor((v.startT + JST_OFFSET_SEC) / DAY_SEC);
    const d1 = Math.floor((v.lastT + JST_OFFSET_SEC) / DAY_SEC);
    for (let d = d0; d <= d1; d++) m.daysSet.add(d);
  }

  // 5.5 Merge Fog of World (.fwss) revealed coverage (no timestamps — geographic presence only)
  let fwssMatchedMunis = 0;
  let fwssTotalPixels = 0;
  if (fwssMuniPixels && fwssMuniPixels.size > 0) {
    for (const [mid, px] of fwssMuniPixels.entries()) {
      if (px <= 0) continue;
      const m = getOrCreateMuniMetric(metricsMap, mid);
      m.fwssPixels += px;
      fwssMatchedMunis++;
      fwssTotalPixels += px;
    }
  }

  // 6. Serialize compact plain objects for Worker postMessage transfer
  const municipalities = [];
  for (const m of metricsMap.values()) {
    // Store night overlaps >= 1.5h as compact array of hours so user can adjust nightMinHours instantly!
    const nightHoursList = [];
    for (const sec of m.nightOverlapMap.values()) {
      if (sec >= 5400) {
        nightHoursList.push(Math.round((sec / 3600) * 100) / 100);
      }
    }
    let activeDays = 0;
    for (const sec of m.dailySlowMap.values()) {
      if (sec >= 1800) activeDays++;
    }
    const spanDays =
      m.firstTs < Infinity && m.lastTs > -Infinity
        ? Math.max(1, Math.round((m.lastTs - m.firstTs) / DAY_SEC) + 1)
        : 0;

    municipalities.push({
      id: m.id,
      groundPoints: m.groundPoints,
      flightPoints: m.flightPoints,
      fwssPixels: m.fwssPixels,
      visits: m.visits,
      distinctDays: m.daysSet.size,
      activeDays,
      spanDays,
      maxVisitSlowMin: Math.round((m.maxVisitSlowSec / 60) * 10) / 10,
      maxDailySlowMin: Math.round((m.maxDailySlowSec / 60) * 10) / 10,
      totalSlowMin: Math.round((m.slowSecTotal / 60) * 10) / 10,
      nightHoursList,
      firstTs: m.firstTs < Infinity ? m.firstTs : null,
      lastTs: m.lastTs > -Infinity ? m.lastTs : null,
    });
  }

  return {
    hasTimestamps,
    hasGpxCsvData: n > 0,
    hasFwssData: fwssMatchedMunis > 0,
    stats: {
      japanPointsRaw: n,
      droppedBadAcc,
      flightPointsTotal,
      groundMatched,
      flightMatched,
      unmatchedGround,
      fwssMatchedMunis,
      fwssTotalPixels,
    },
    municipalities,
  };
}

// --- Rule Presets & Instant Re-Classification ---

export const RULE_PRESETS = {
  standard: {
    ignoreFlights: true,
    livedNights: 30,
    livedSpanNights: 15,
    livedSpanDays: 60,
    nightMinHours: 4.0,
    visitMinMinutes: 45,
    visitTotalMinutes: 90,
    restMinMinutes: 8,
  },
  strict: {
    ignoreFlights: true,
    livedNights: 60,
    livedSpanNights: 30,
    livedSpanDays: 90,
    nightMinHours: 5.0,
    visitMinMinutes: 90,
    visitTotalMinutes: 180,
    restMinMinutes: 15,
  },
  relaxed: {
    ignoreFlights: true,
    livedNights: 14,
    livedSpanNights: 10,
    livedSpanDays: 30,
    nightMinHours: 3.0,
    visitMinMinutes: 25,
    visitTotalMinutes: 50,
    restMinMinutes: 5,
  },
};

/**
 * Classify analyzed municipality summaries into Levels 1..5 in < 1ms.
 */
export function classifyMunicipalities(analysis, customRules = {}) {
  const rules = { ...RULE_PRESETS.standard, ...customRules };
  const results = [];
  const tierCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let totalScore = 0;

  for (let i = 0; i < analysis.municipalities.length; i++) {
    const m = analysis.municipalities[i];
    const hasGround = m.groundPoints > 0;
    const hasFwss = (m.fwssPixels || 0) > 0;
    const hasFlight = m.flightPoints > 0;

    if (!hasGround && !hasFwss && (rules.ignoreFlights || !hasFlight)) {
      continue;
    }

    let level = 1;
    let nights = 0;
    let reasonKey = "passed";

    if (!hasGround) {
      if (hasFwss) {
        // Fog of World (.fwss) stores 1-bit revealed geography without timestamps -> strictly Level 1 (Passed)
        level = 1;
        reasonKey = "fwss";
      } else {
        // Flight-only municipality
        level = 1;
        reasonKey = "flight";
      }
    } else if (!analysis.hasTimestamps) {
      // Timestamp-free fallback: use point density heuristics
      if (m.groundPoints >= 150) {
        level = 3;
        reasonKey = "noTimeHigh";
      } else if (m.groundPoints >= 25) {
        level = 2;
        reasonKey = "noTimeMid";
      } else {
        level = 1;
        reasonKey = "noTimeLow";
      }
    } else {
      for (let j = 0; j < m.nightHoursList.length; j++) {
        if (m.nightHoursList[j] >= rules.nightMinHours) {
          nights++;
        }
      }

      if (
        nights >= rules.livedNights ||
        (nights >= rules.livedSpanNights && m.spanDays >= rules.livedSpanDays && m.activeDays >= 20)
      ) {
        level = 5;
        reasonKey = "lived";
      } else if (nights >= 1) {
        level = 4;
        reasonKey = "stayed";
      } else if (
        m.maxDailySlowMin >= rules.visitMinMinutes ||
        m.maxVisitSlowMin >= rules.visitMinMinutes ||
        m.totalSlowMin >= rules.visitTotalMinutes
      ) {
        level = 3;
        reasonKey = "visited";
      } else if (
        m.maxDailySlowMin >= rules.restMinMinutes ||
        m.maxVisitSlowMin >= rules.restMinMinutes
      ) {
        level = 2;
        reasonKey = "rested";
      } else {
        level = 1;
        reasonKey = "passed";
      }
    }

    tierCounts[level]++;
    totalScore += level;
    results.push({
      id: m.id,
      level,
      nights,
      reasonKey,
      distinctDays: m.distinctDays,
      maxDailySlowMin: m.maxDailySlowMin,
      totalSlowMin: m.totalSlowMin,
      groundPoints: m.groundPoints,
      flightPoints: m.flightPoints,
      fwssPixels: m.fwssPixels || 0,
      visits: m.visits,
    });
  }

  // Sort by level desc, then nights desc, then totalSlowMin desc, then groundPoints/fwssPixels desc
  results.sort((a, b) => {
    if (b.level !== a.level) return b.level - a.level;
    if (b.nights !== a.nights) return b.nights - a.nights;
    if (b.totalSlowMin !== a.totalSlowMin) return b.totalSlowMin - a.totalSlowMin;
    if (b.groundPoints !== a.groundPoints) return b.groundPoints - a.groundPoints;
    return b.fwssPixels - a.fwssPixels;
  });

  return {
    items: results,
    tierCounts,
    totalCount: results.length,
    totalScore,
  };
}
