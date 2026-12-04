import { LEVELS, LEVEL_MAP, I18N } from "./i18n.js";

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildExportJsonPayload({ title, scores }) {
  const cleanScores = {};
  for (const [id, lvl] of Object.entries(scores)) {
    const n = Number(lvl);
    if (Number.isInteger(n) && n >= 1 && n <= 5) {
      cleanScores[id] = n;
    }
  }
  return {
    app: "japan-city-map",
    version: 1,
    title: title || "",
    exportedAt: new Date().toISOString(),
    scores: cleanScores,
  };
}

export function parseImportedJson(rawText, validIdsSet) {
  const parsed = JSON.parse(rawText);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Invalid JSON");
  }
  const sourceScores = parsed.scores && typeof parsed.scores === "object" ? parsed.scores : parsed;
  const resultScores = {};
  let count = 0;
  for (const [id, val] of Object.entries(sourceScores)) {
    if (!validIdsSet.has(id)) continue;
    const n = Number(val);
    if (Number.isInteger(n) && n >= 0 && n <= 5) {
      if (n > 0) {
        resultScores[id] = n;
        count += 1;
      }
    }
  }
  return {
    title: typeof parsed.title === "string" ? parsed.title : null,
    scores: resultScores,
    count,
  };
}

export async function renderShareCardPng({
  data,
  scores,
  lang,
  title,
  scope = "full",
  currentViewBox = null,
  stats,
}) {
  const dict = I18N[lang] || I18N.zh;
  const W = 1800;
  const H = 2160;
  const FONT =
    "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans', 'Microsoft YaHei', 'Yu Gothic', sans-serif";

  const mapBoxX = 40;
  const mapBoxY = 170;
  const mapBoxW = 1720;
  const mapBoxH = 1770;

  const vb =
    scope === "current" && currentViewBox
      ? currentViewBox
      : { x: 0, y: 0, w: data.meta.width, h: data.meta.height };

  const landBaseSvg = data.prefectures
    .map((p) => `<path d="${p.d}" fill="#ffffff" stroke="none"/>`)
    .join("");

  const compactPrefs = new Set(["11", "13", "14", "25", "27", "29", "37", "41"]);
  const prefLabelsSvg = data.prefectures
    .filter((p) => Array.isArray(p.labelPos))
    .map((p) => {
      const fs = p.code === "01" ? 13 : compactPrefs.has(p.code) ? 6.2 : 8.5;
      const name = p[lang] || p.ja;
      return `<text x="${p.labelPos[0]}" y="${p.labelPos[1]}" font-family="${FONT}" font-size="${fs}" font-weight="800" fill="rgba(15, 23, 42, 0.78)" stroke="rgba(255, 255, 255, 0.72)" stroke-width="1.5" stroke-linejoin="round" paint-order="stroke" text-anchor="middle" dominant-baseline="central">${escapeXml(
        name
      )}</text>`;
    })
    .join("");

  const muniPathsSvg = data.municipalities
    .map((m) => {
      const lvl = scores[m.id] || 0;
      const fill = lvl === 0 ? "transparent" : (LEVEL_MAP[lvl] || LEVEL_MAP[0]).color;
      return `<path d="${m.d}" fill="${fill}" stroke="#94a3b8" stroke-opacity="0.8" stroke-width="0.55" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
    })
    .join("");

  const prefPathsSvg = data.prefectures
    .map(
      (p) =>
        `<path d="${p.d}" fill="none" stroke="#475569" stroke-opacity="0.8" stroke-width="1.25" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`
    )
    .join("");

  // Legend cards across bottom (6 items)
  const cardW = 272;
  const gap = 17.6;
  const startX = 40;
  const legendY = 1972;
  const legendSvg = LEVELS.map((cfg, idx) => {
    const x = startX + idx * (cardW + gap);
    const info = dict.levels[cfg.level];
    const cnt = stats.counts[cfg.level] || 0;
    return `
      <g transform="translate(${x}, ${legendY})">
        <rect x="0" y="0" width="${cardW}" height="114" rx="14" fill="#f8fafc" stroke="#e2e8f0" stroke-width="2"/>
        <rect x="16" y="18" width="28" height="28" rx="6" fill="${cfg.color}" stroke="${cfg.borderColor}" stroke-width="2"/>
        <text x="54" y="38" font-family="${FONT}" font-size="23" font-weight="700" fill="#0f172a">${escapeXml(info.name)}</text>
        <text x="${cardW - 16}" y="38" text-anchor="end" font-family="${FONT}" font-size="20" font-weight="700" fill="#64748b">${cfg.level}${escapeXml(dict.scoreUnit)}</text>
        <text x="16" y="90" font-family="${FONT}" font-size="34" font-weight="800" fill="#0f172a">${cnt}</text>
        <text x="${cardW - 16}" y="88" text-anchor="end" font-family="${FONT}" font-size="18" font-weight="600" fill="#64748b">${escapeXml(dict.countUnit)}</text>
      </g>
    `;
  }).join("");

  const scoreLabel = `${stats.totalScore}`;
  const visitedLabel = `${stats.visitedCount} / ${data.municipalities.length}`;

  const svgDoc = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff"/>

  <!-- Header -->
  <text x="44" y="82" font-family="${FONT}" font-size="46" font-weight="800" fill="#0f172a">${escapeXml(
    title || dict.defaultMapTitle
  )}</text>
  <text x="44" y="126" font-family="${FONT}" font-size="22" font-weight="600" fill="#64748b">${escapeXml(
    dict.appName
  )}</text>

  <!-- Score Summary Pills -->
  <g transform="translate(1190, 34)">
    <rect x="0" y="0" width="265" height="106" rx="16" fill="#0f172a"/>
    <text x="24" y="36" font-family="${FONT}" font-size="20" font-weight="700" fill="#94a3b8">${escapeXml(
      dict.totalScore
    )}</text>
    <text x="24" y="86" font-family="${FONT}" font-size="48" font-weight="800" fill="#ffffff">${escapeXml(
      scoreLabel
    )} <tspan font-size="22" font-weight="600" fill="#cbd5e1">${escapeXml(dict.scoreUnit)}</tspan></text>
  </g>
  <g transform="translate(1475, 34)">
    <rect x="0" y="0" width="285" height="106" rx="16" fill="#f1f5f9" stroke="#cbd5e1" stroke-width="2"/>
    <text x="24" y="36" font-family="${FONT}" font-size="20" font-weight="700" fill="#64748b">${escapeXml(
      dict.visitedCount
    )}</text>
    <text x="24" y="84" font-family="${FONT}" font-size="38" font-weight="800" fill="#0f172a">${escapeXml(
      visitedLabel
    )}</text>
  </g>

  <!-- Map Canvas -->
  <rect x="${mapBoxX}" y="${mapBoxY}" width="${mapBoxW}" height="${mapBoxH}" rx="20" fill="#e6f0f8" stroke="#cbd5e1" stroke-width="2"/>
  <svg x="${mapBoxX + 10}" y="${mapBoxY + 10}" width="${mapBoxW - 20}" height="${mapBoxH - 20}" viewBox="${vb.x} ${vb.y} ${vb.w} ${vb.h}" preserveAspectRatio="xMidYMid meet">
    <rect x="24" y="24" width="320" height="210" rx="8" fill="rgba(255,255,255,0.62)" stroke="#94a3b8" stroke-width="1.2" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>
    <text x="34" y="44" font-family="${FONT}" font-size="13" font-weight="700" fill="#475569">${escapeXml(
      dict.okinawaInset
    )}</text>
    <rect x="810" y="860" width="166" height="166" rx="8" fill="rgba(255,255,255,0.62)" stroke="#94a3b8" stroke-width="1.2" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>
    <text x="820" y="878" font-family="${FONT}" font-size="13" font-weight="700" fill="#475569">${escapeXml(
      dict.ogasawaraInset
    )}</text>
    ${landBaseSvg}
    ${muniPathsSvg}
    ${prefPathsSvg}
    ${prefLabelsSvg}
  </svg>

  <!-- Legend -->
  ${legendSvg}

  <!-- Footer -->
  <text x="44" y="2128" font-family="${FONT}" font-size="18" font-weight="500" fill="#94a3b8">${escapeXml(
    dict.dataCredit
  )}</text>
  <text x="1756" y="2128" text-anchor="end" font-family="${FONT}" font-size="18" font-weight="600" fill="#94a3b8">${escapeXml(
    new Date().toISOString().slice(0, 10)
  )}</text>
</svg>`;

  const svgBlob = new Blob([svgDoc], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = (err) => reject(err);
      image.src = url;
    });

    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(img, 0, 0, W, H);

    const pngBlob = await new Promise((resolve) =>
      canvas.toBlob((blob) => resolve(blob), "image/png")
    );
    const dataUrl = canvas.toDataURL("image/png");
    return { pngBlob, dataUrl };
  } finally {
    URL.revokeObjectURL(url);
  }
}
