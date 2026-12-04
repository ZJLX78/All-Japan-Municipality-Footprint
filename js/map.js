import { LEVEL_MAP } from "./i18n.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const DEFAULT_VB = { x: 0, y: 0, w: 1000, h: 1050 };

const COMPACT_PREFS = new Set(["11", "13", "14", "25", "27", "29", "37", "41"]);

export class JapanMap {
  constructor({
    svgEl,
    stageEl,
    landBaseLayerEl,
    muniLayerEl,
    prefLayerEl,
    shinkansenLayerEl,
    prefLabelLayerEl,
    hoverHighlightEl,
    selectedHighlightEl,
    onHover,
    onSelect,
  }) {
    this.svg = svgEl;
    this.stage = stageEl;
    this.landBaseLayer = landBaseLayerEl;
    this.muniLayer = muniLayerEl;
    this.prefLayer = prefLayerEl;
    this.shinkansenLayer = shinkansenLayerEl;
    this.prefLabelLayer = prefLabelLayerEl;
    this.hoverHighlight = hoverHighlightEl;
    this.selectedHighlight = selectedHighlightEl;
    this.onHover = onHover;
    this.onSelect = onSelect;

    this.vb = { ...DEFAULT_VB };
    this.animFrame = null;
    this.isPanning = false;
    this.panMoved = false;
    this.panStartClient = { x: 0, y: 0 };
    this.panStartVb = { ...DEFAULT_VB };

    this.muniEls = new Map();
    this.muniById = new Map();
    this.prefByCode = new Map();
    this.prefLabelEls = new Map();

    this._bindInteractions();
  }

  render(data, scores, lang = "zh") {
    this.meta = data.meta;
    const muniFrag = document.createDocumentFragment();
    for (const m of data.municipalities) {
      this.muniById.set(m.id, m);
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", m.d);
      path.setAttribute("class", "muni-path");
      path.dataset.id = m.id;
      const lvl = scores[m.id] || 0;
      path.style.fill = lvl === 0 ? "transparent" : (LEVEL_MAP[lvl] || LEVEL_MAP[0]).color;
      this.muniEls.set(m.id, path);
      muniFrag.appendChild(path);
    }
    this.muniLayer.replaceChildren(muniFrag);

    const landFrag = document.createDocumentFragment();
    const prefFrag = document.createDocumentFragment();
    const labelFrag = document.createDocumentFragment();
    for (const p of data.prefectures) {
      this.prefByCode.set(p.code, p);
      if (this.landBaseLayer) {
        const land = document.createElementNS(SVG_NS, "path");
        land.setAttribute("d", p.d);
        land.setAttribute("class", "land-base-path");
        landFrag.appendChild(land);
      }
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", p.d);
      path.setAttribute("class", "pref-path");
      prefFrag.appendChild(path);

      if (p.labelPos && this.prefLabelLayer) {
        const text = document.createElementNS(SVG_NS, "text");
        text.setAttribute("x", String(p.labelPos[0]));
        text.setAttribute("y", String(p.labelPos[1]));
        text.setAttribute("class", "pref-bg-label");
        const fontSize = p.code === "01" ? 13 : COMPACT_PREFS.has(p.code) ? 6.2 : 8.5;
        text.style.fontSize = `${fontSize}px`;
        text.textContent = p[lang] || p.ja;
        this.prefLabelEls.set(p.code, text);
        labelFrag.appendChild(text);
      }
    }
    this.landBaseLayer?.replaceChildren(landFrag);
    this.prefLayer.replaceChildren(prefFrag);
    this.prefLabelLayer?.replaceChildren(labelFrag);

    if (this.shinkansenLayer && Array.isArray(data.shinkansen)) {
      const shBaseFrag = document.createDocumentFragment();
      const shDashFrag = document.createDocumentFragment();
      for (const line of data.shinkansen) {
        const base = document.createElementNS(SVG_NS, "path");
        base.setAttribute("d", line.d);
        base.setAttribute("class", "shinkansen-base");
        const dash = document.createElementNS(SVG_NS, "path");
        dash.setAttribute("d", line.d);
        dash.setAttribute("class", "shinkansen-dash");
        shBaseFrag.appendChild(base);
        shDashFrag.appendChild(dash);
      }
      this.shinkansenLayer.replaceChildren(shBaseFrag, shDashFrag);
    }

    this._applyViewBox();
  }

  updatePrefLabels(lang) {
    for (const [code, el] of this.prefLabelEls.entries()) {
      const p = this.prefByCode.get(code);
      if (p) el.textContent = p[lang] || p.ja;
    }
  }

  setShinkansenVisible(visible) {
    if (!this.shinkansenLayer) return;
    this.shinkansenLayer.style.display = visible ? "" : "none";
  }

  updateMunicipalityColor(id, level) {
    const el = this.muniEls.get(id);
    if (!el) return;
    el.style.fill = level === 0 ? "transparent" : (LEVEL_MAP[level] || LEVEL_MAP[0]).color;
  }

  updateAllColors(scores) {
    for (const [id, el] of this.muniEls.entries()) {
      const lvl = scores[id] || 0;
      el.style.fill = lvl === 0 ? "transparent" : (LEVEL_MAP[lvl] || LEVEL_MAP[0]).color;
    }
  }

  setSelectedHighlight(id) {
    if (!id) {
      this.selectedHighlight.setAttribute("d", "");
      return;
    }
    const m = this.muniById.get(id);
    this.selectedHighlight.setAttribute("d", m ? m.d : "");
  }

  setHoverHighlight(id) {
    if (!id) {
      this.hoverHighlight.setAttribute("d", "");
      return;
    }
    const m = this.muniById.get(id);
    this.hoverHighlight.setAttribute("d", m ? m.d : "");
  }

  resetView() {
    this._animateToViewBox({ ...DEFAULT_VB });
  }

  zoomToBBox(bbox, paddingRatio = 0.22) {
    if (!bbox) return;
    const [x0, y0, x1, y1] = bbox;
    const bw = Math.max(12, x1 - x0);
    const bh = Math.max(12, y1 - y0);
    const padX = bw * paddingRatio;
    const padY = bh * paddingRatio;
    const targetW = bw + padX * 2;
    const targetH = bh + padY * 2;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;

    // Fit aspect ratio of the SVG container
    const rect = this.svg.getBoundingClientRect();
    const aspect = rect.width > 0 && rect.height > 0 ? rect.width / rect.height : 1;
    let finalW = targetW;
    let finalH = targetH;
    if (finalW / finalH > aspect) {
      finalH = finalW / aspect;
    } else {
      finalW = finalH * aspect;
    }
    finalW = Math.min(DEFAULT_VB.w * 1.15, Math.max(22, finalW));
    finalH = finalW / aspect;

    this._animateToViewBox({
      x: cx - finalW / 2,
      y: cy - finalH / 2,
      w: finalW,
      h: finalH,
    });
  }

  zoomToPrefecture(prefCode) {
    const p = this.prefByCode.get(prefCode);
    if (!p) return;
    this.zoomToBBox(p.bbox, 0.16);
  }

  zoomToMunicipality(id) {
    const m = this.muniById.get(id);
    if (!m) return;
    this.zoomToBBox(m.bbox, 1.4);
  }

  zoomBy(factor, clientCenter = null) {
    if (this.animFrame) {
      cancelAnimationFrame(this.animFrame);
      this.animFrame = null;
    }
    const rect = this.svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const newW = Math.min(DEFAULT_VB.w * 1.25, Math.max(18, this.vb.w * factor));
    const newH = this.vb.h * (newW / this.vb.w);

    let fx = 0.5;
    let fy = 0.5;
    if (clientCenter) {
      fx = (clientCenter.x - rect.left) / rect.width;
      fy = (clientCenter.y - rect.top) / rect.height;
    }

    const svgX = this.vb.x + fx * this.vb.w;
    const svgY = this.vb.y + fy * this.vb.h;

    this.vb = this._clampViewBox({
      x: svgX - fx * newW,
      y: svgY - fy * newH,
      w: newW,
      h: newH,
    });
    this._applyViewBox();
  }

  getCurrentViewBox() {
    return { ...this.vb };
  }

  _clampViewBox(vb) {
    const minX = -DEFAULT_VB.w * 0.35;
    const maxX = DEFAULT_VB.w * 1.35 - vb.w;
    const minY = -DEFAULT_VB.h * 0.35;
    const maxY = DEFAULT_VB.h * 1.35 - vb.h;
    return {
      x: Math.max(minX, Math.min(maxX, vb.x)),
      y: Math.max(minY, Math.min(maxY, vb.y)),
      w: vb.w,
      h: vb.h,
    };
  }

  _applyViewBox() {
    this.svg.setAttribute(
      "viewBox",
      `${this.vb.x.toFixed(2)} ${this.vb.y.toFixed(2)} ${this.vb.w.toFixed(2)} ${this.vb.h.toFixed(2)}`
    );
  }

  _animateToViewBox(target) {
    if (this.animFrame) cancelAnimationFrame(this.animFrame);
    const start = { ...this.vb };
    const startTime = performance.now();
    const duration = 260;

    const step = (now) => {
      const t = Math.min(1, (now - startTime) / duration);
      const ease = 1 - Math.pow(1 - t, 3);
      this.vb = {
        x: start.x + (target.x - start.x) * ease,
        y: start.y + (target.y - start.y) * ease,
        w: start.w + (target.w - start.w) * ease,
        h: start.h + (target.h - start.h) * ease,
      };
      this._applyViewBox();
      if (t < 1) {
        this.animFrame = requestAnimationFrame(step);
      } else {
        this.animFrame = null;
      }
    };
    this.animFrame = requestAnimationFrame(step);
  }

  _clientToSvgOffset(clientX, clientY, vb) {
    const rect = this.svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: vb.x + vb.w / 2, y: vb.y + vb.h / 2, scale: 1 };
    const scale = Math.max(vb.w / rect.width, vb.h / rect.height);
    const renderedW = vb.w / scale;
    const renderedH = vb.h / scale;
    const padX = (rect.width - renderedW) / 2;
    const padY = (rect.height - renderedH) / 2;
    return {
      x: vb.x + (clientX - rect.left - padX) * scale,
      y: vb.y + (clientY - rect.top - padY) * scale,
      scale,
      padX,
      padY,
      rect,
    };
  }

  _bindInteractions() {
    this.stage.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 0.8 : 1.25;
        this.zoomBy(factor, { x: e.clientX, y: e.clientY });
      },
      { passive: false }
    );

    // Prevent iOS Safari native page pinch-zoom inside the map stage
    for (const evtName of ["gesturestart", "gesturechange", "gestureend"]) {
      this.stage.addEventListener(
        evtName,
        (e) => {
          if (!e.target.closest?.(".zoom-controls, .level-popover, .map-breadcrumb")) {
            e.preventDefault();
          }
        },
        { passive: false }
      );
    }

    // Mouse-only pointer pan & hover (touch is handled by dedicated touch events below)
    this.stage.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "touch") return;
      if (e.button !== 0) return;
      if (e.target.closest(".zoom-controls, .level-popover, .map-breadcrumb")) return;
      if (this.animFrame) {
        cancelAnimationFrame(this.animFrame);
        this.animFrame = null;
      }
      this.isPanning = true;
      this.panMoved = false;
      this.panStartClient = { x: e.clientX, y: e.clientY };
      this.panStartVb = { ...this.vb };
      this.stage.classList.add("panning");
    });

    window.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch") return;
      if (this.isPanning) {
        const dxPx = e.clientX - this.panStartClient.x;
        const dyPx = e.clientY - this.panStartClient.y;
        if (Math.hypot(dxPx, dyPx) > 4) {
          this.panMoved = true;
        }
        if (this.panMoved) {
          const rect = this.svg.getBoundingClientRect();
          if (rect.width && rect.height) {
            const scale = Math.max(this.panStartVb.w / rect.width, this.panStartVb.h / rect.height);
            this.vb = this._clampViewBox({
              x: this.panStartVb.x - dxPx * scale,
              y: this.panStartVb.y - dyPx * scale,
              w: this.panStartVb.w,
              h: this.panStartVb.h,
            });
            this._applyViewBox();
          }
        }
        return;
      }

      const path = e.target.closest?.(".muni-path");
      if (path && this.stage.contains(path)) {
        const id = path.dataset.id;
        this.setHoverHighlight(id);
        this.onHover?.(id, { x: e.clientX, y: e.clientY });
      } else {
        this.setHoverHighlight(null);
        this.onHover?.(null, null);
      }
    });

    window.addEventListener("pointerup", (e) => {
      if (e.pointerType === "touch") return;
      if (!this.isPanning) return;
      this.isPanning = false;
      this.stage.classList.remove("panning");
      if (!this.panMoved) {
        const path = e.target.closest?.(".muni-path");
        if (path && this.stage.contains(path)) {
          this.onSelect?.(path.dataset.id, { x: e.clientX, y: e.clientY });
        } else if (!e.target.closest?.(".level-popover")) {
          this.onSelect?.(null, null);
        }
      }
    });

    this.stage.addEventListener("pointerleave", () => {
      this.setHoverHighlight(null);
      this.onHover?.(null, null);
    });

    // Dedicated Touch Events for mobile 1-finger pan & 2-finger pinch-zoom
    let isTouchPanning = false;
    let touchMoved = false;
    let touchStartClient = { x: 0, y: 0 };
    let touchStartVb = { ...DEFAULT_VB };
    let isPinching = false;
    let wasPinching = false;
    let pinchStartDist = 0;
    let pinchStartVb = { ...DEFAULT_VB };
    let pinchAnchorSvg = { x: 0, y: 0 };

    const touchDist = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
    const touchMid = (t1, t2) => ({
      x: (t1.clientX + t2.clientX) / 2,
      y: (t1.clientY + t2.clientY) / 2,
    });

    this.stage.addEventListener(
      "touchstart",
      (e) => {
        if (e.target.closest?.(".zoom-controls, .level-popover, .map-breadcrumb")) return;
        e.preventDefault();
        if (this.animFrame) {
          cancelAnimationFrame(this.animFrame);
          this.animFrame = null;
        }

        if (e.touches.length >= 2) {
          isTouchPanning = false;
          isPinching = true;
          wasPinching = true;
          pinchStartDist = Math.max(10, touchDist(e.touches[0], e.touches[1]));
          const mid = touchMid(e.touches[0], e.touches[1]);
          pinchStartVb = { ...this.vb };
          pinchAnchorSvg = this._clientToSvgOffset(mid.x, mid.y, pinchStartVb);
        } else if (e.touches.length === 1) {
          isPinching = false;
          isTouchPanning = true;
          touchMoved = false;
          touchStartClient = { x: e.touches[0].clientX, y: e.touches[0].clientY };
          touchStartVb = { ...this.vb };
        }
      },
      { passive: false }
    );

    this.stage.addEventListener(
      "touchmove",
      (e) => {
        if (e.target.closest?.(".zoom-controls, .level-popover, .map-breadcrumb")) return;
        e.preventDefault();

        if (e.touches.length >= 2 && isPinching) {
          const dist = Math.max(10, touchDist(e.touches[0], e.touches[1]));
          const mid = touchMid(e.touches[0], e.touches[1]);
          const zoomRatio = pinchStartDist / dist;
          const newW = Math.min(DEFAULT_VB.w * 1.25, Math.max(18, pinchStartVb.w * zoomRatio));
          const newH = pinchStartVb.h * (newW / pinchStartVb.w);

          const rect = this.svg.getBoundingClientRect();
          if (rect.width && rect.height) {
            const newScale = Math.max(newW / rect.width, newH / rect.height);
            const padX = (rect.width - newW / newScale) / 2;
            const padY = (rect.height - newH / newScale) / 2;
            this.vb = this._clampViewBox({
              x: pinchAnchorSvg.x - (mid.x - rect.left - padX) * newScale,
              y: pinchAnchorSvg.y - (mid.y - rect.top - padY) * newScale,
              w: newW,
              h: newH,
            });
            this._applyViewBox();
          }
          return;
        }

        if (e.touches.length === 1 && isTouchPanning && !wasPinching) {
          const dxPx = e.touches[0].clientX - touchStartClient.x;
          const dyPx = e.touches[0].clientY - touchStartClient.y;
          if (Math.hypot(dxPx, dyPx) > 6) {
            touchMoved = true;
          }
          if (touchMoved) {
            const rect = this.svg.getBoundingClientRect();
            if (rect.width && rect.height) {
              const scale = Math.max(touchStartVb.w / rect.width, touchStartVb.h / rect.height);
              this.vb = this._clampViewBox({
                x: touchStartVb.x - dxPx * scale,
                y: touchStartVb.y - dyPx * scale,
                w: touchStartVb.w,
                h: touchStartVb.h,
              });
              this._applyViewBox();
            }
          }
        }
      },
      { passive: false }
    );

    const endTouch = (e) => {
      if (e.touches.length === 0) {
        if (isTouchPanning && !touchMoved && !wasPinching && e.changedTouches.length === 1) {
          const t = e.changedTouches[0];
          const el = document.elementFromPoint(t.clientX, t.clientY);
          const path = el?.closest?.(".muni-path");
          if (path && this.stage.contains(path)) {
            this.onSelect?.(path.dataset.id, { x: t.clientX, y: t.clientY });
          } else if (!el?.closest?.(".level-popover")) {
            this.onSelect?.(null, null);
          }
        }
        isTouchPanning = false;
        isPinching = false;
        wasPinching = false;
        touchMoved = false;
      } else if (e.touches.length === 1) {
        // One finger remains after pinching: do not accidentally tap or jump
        isPinching = false;
        isTouchPanning = false;
      }
    };

    this.stage.addEventListener("touchend", endTouch, { passive: false });
    this.stage.addEventListener("touchcancel", endTouch, { passive: false });
  }
}
