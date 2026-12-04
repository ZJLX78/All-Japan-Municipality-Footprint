import {
  MunicipalitySpatialIndex,
  JapanPointBuffer,
  GpxStreamParser,
  CsvStreamParser,
  detectCsvSchema,
  analyzeJapanPoints,
} from "./footprint-core.js";
import { isZipBuffer, parseFwssArchive } from "./fwss-parser.js";

const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB streaming chunks

let spatialIndex = null;

function detectEncoding(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return "utf-8";
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return "utf-16le";
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return "utf-16be";
  }
  try {
    // Validate sample as strict UTF-8 (trim up to 4 trailing bytes in case sample sliced mid-char)
    const checkLen = bytes.length > 16 ? bytes.length - 4 : bytes.length;
    new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, checkLen));
    return "utf-8";
  } catch {
    // Fallback for GBK/GB18030 Chinese or Shift_JIS Japanese CSV exports
    try {
      const gbText = new TextDecoder("gb18030").decode(bytes);
      if (/(纬度|经度|时间|速度|精度)/.test(gbText)) return "gb18030";
    } catch {
      // ignore
    }
    try {
      const sjisText = new TextDecoder("shift_jis").decode(bytes);
      if (/(緯度|経度|日時|時刻|標高)/.test(sjisText)) return "shift_jis";
    } catch {
      // ignore
    }
    return "gb18030";
  }
}

function sniffFormat(fileName, sampleBytes, sampleText) {
  const lower = String(fileName || "").toLowerCase();
  if (isZipBuffer(sampleBytes) || lower.endsWith(".fwss")) {
    return "fwss";
  }
  const head = sampleText.slice(0, 1024).trimStart();
  if (
    head.startsWith("<?xml") ||
    head.includes("<gpx") ||
    head.includes("<trkpt") ||
    head.includes("<rtept") ||
    head.includes("<wpt")
  ) {
    return "gpx";
  }
  if (lower.endsWith(".gpx") || lower.endsWith(".xml")) return "gpx";
  return "csv";
}

self.onmessage = async (event) => {
  const msg = event.data;
  if (!msg || !msg.type) return;

  try {
    if (msg.type === "init") {
      const t0 = performance.now();
      spatialIndex = new MunicipalitySpatialIndex(msg.municipalities);
      self.postMessage({
        type: "initDone",
        ms: Math.round(performance.now() - t0),
      });
      return;
    }

    if (msg.type === "parseFiles") {
      if (!spatialIndex) {
        throw new Error("INDEX_NOT_READY");
      }
      const { files, jobId } = msg;
      const tStart = performance.now();
      const totalBytesAll = files.reduce((sum, f) => sum + (f.size || 0), 0) || 1;
      let processedBytesAll = 0;

      const pointBuf = new JapanPointBuffer();
      const fwssMuniPixels = new Map();
      const fileReports = [];

      for (let fi = 0; fi < files.length; fi++) {
        const file = files[fi];
        const fileSize = file.size || 0;

        // Read small head sample to detect binary ZIP/FWSS vs GPX vs CSV
        const sampleLen = Math.min(fileSize, 65536);
        const sampleBuf = await file.slice(0, sampleLen).arrayBuffer();
        const sampleBytes = new Uint8Array(sampleBuf);
        const isZip = isZipBuffer(sampleBytes) || String(file.name || "").toLowerCase().endsWith(".fwss");

        if (isZip) {
          self.postMessage({
            type: "progress",
            jobId,
            stage: "parsing",
            fileName: file.name,
            fileIndex: fi + 1,
            fileCount: files.length,
            percent: Math.min(82, Math.round(((processedBytesAll + fileSize * 0.2) / totalBytesAll) * 82)),
          });

          const fullBuf = await file.arrayBuffer();
          const fwssRes = await parseFwssArchive(fullBuf, spatialIndex, (ratio) => {
            const overallRatio = (processedBytesAll + fileSize * (0.2 + ratio * 0.8)) / totalBytesAll;
            self.postMessage({
              type: "progress",
              jobId,
              stage: "parsing",
              fileName: file.name,
              fileIndex: fi + 1,
              fileCount: files.length,
              percent: Math.min(82, Math.round(overallRatio * 82)),
            });
          });

          for (const [mid, px] of fwssRes.muniPixels.entries()) {
            fwssMuniPixels.set(mid, (fwssMuniPixels.get(mid) || 0) + px);
          }

          processedBytesAll += fileSize;
          fileReports.push({
            name: file.name,
            size: fileSize,
            format: "fwss",
            appHint: "FWSS",
            totalTiles: fwssRes.totalTiles,
            japanTiles: fwssRes.japanTiles,
            japanPixels: fwssRes.japanPixels,
            matchedMunis: fwssRes.muniPixels.size,
          });
          continue;
        }

        const encoding = detectEncoding(sampleBytes);
        const sampleText = new TextDecoder(encoding).decode(sampleBytes);
        const format = sniffFormat(file.name, sampleBytes, sampleText);

        let parser;
        if (format === "gpx") {
          parser = new GpxStreamParser(pointBuf);
        } else {
          const schema = detectCsvSchema(sampleText);
          parser = new CsvStreamParser(pointBuf, schema);
        }

        const decoder = new TextDecoder(encoding);
        let offset = 0;
        let lastProgressPost = 0;

        while (offset < fileSize) {
          const end = Math.min(fileSize, offset + CHUNK_SIZE);
          const sliceBuf = await file.slice(offset, end).arrayBuffer();
          offset = end;
          const isLast = offset >= fileSize;
          const chunkText = decoder.decode(sliceBuf, { stream: !isLast });
          parser.feed(chunkText);

          const now = performance.now();
          if (now - lastProgressPost >= 60 || isLast) {
            lastProgressPost = now;
            const overallRatio = (processedBytesAll + offset) / totalBytesAll;
            self.postMessage({
              type: "progress",
              jobId,
              stage: "parsing",
              fileName: file.name,
              fileIndex: fi + 1,
              fileCount: files.length,
              percent: Math.min(82, Math.round(overallRatio * 82)),
            });
          }
        }

        processedBytesAll += fileSize;
        const meta = parser.finish();
        fileReports.push({
          name: file.name,
          size: fileSize,
          encoding,
          ...meta,
        });
      }

      self.postMessage({
        type: "progress",
        jobId,
        stage: "matching",
        percent: 84,
      });

      const analysis = analyzeJapanPoints(
        pointBuf,
        spatialIndex,
        (ratio) => {
          self.postMessage({
            type: "progress",
            jobId,
            stage: "matching",
            percent: Math.min(99, 84 + Math.round(ratio * 15)),
          });
        },
        fwssMuniPixels
      );

      const elapsedMs = Math.round(performance.now() - tStart);

      self.postMessage({
        type: "result",
        jobId,
        elapsedMs,
        fileReports,
        analysis,
      });
    }
  } catch (err) {
    self.postMessage({
      type: "error",
      jobId: msg.jobId,
      code: err?.message || "UNKNOWN_ERROR",
    });
  }
};
