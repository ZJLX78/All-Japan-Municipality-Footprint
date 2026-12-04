import { I18N, LEVELS, LEVEL_MAP, REGIONS } from "./i18n.js";
import { JapanMap } from "./map.js";
import { buildExportJsonPayload, parseImportedJson, renderShareCardPng } from "./export.js";
import { FootprintImportController } from "./footprint-ui.js";

const STORAGE_KEY = "japan_city_map_state_v1";
const LB_STORAGE_KEY = "japan_city_map_lb_v1";

class App {
  constructor() {
    this.lang = "zh";
    this.mode = "select"; // "select" | "brush"
    this.brushLevel = 4;
    this.showShinkansen = true;
    this.scores = {}; // { [muniId]: 1..5 }
    this.customTitle = "";
    this.activePrefCode = null;
    this.muniFilter = "all"; // "all" | "visited" | "unvisited"
    this.sidebarTab = "prefs"; // "prefs" | "marked"
    this.markedTierFilter = null; // null | 1..5
    this.searchQuery = "";
    this.selectedMuniId = null;

    this.data = null;
    this.muniById = new Map();
    this.prefByCode = new Map();
    this.munisByPref = new Map();
    this.map = null;
    this.lastExportBlob = null;
    this.lbMeta = { clientId: "", nickname: "", submitted: false };
    this.lbData = null;
    this.lbSubmitting = false;

    this._cacheDom();
    this._loadState();
    this._loadLbMeta();
    this._bindEvents();
    this._init();
  }

  _cacheDom() {
    this.els = {
      appNameLabel: document.getElementById("appNameLabel"),
      mapTitleInput: document.getElementById("mapTitleInput"),
      langButtons: Array.from(document.querySelectorAll(".lang-btn")),
      btnLeaderboard: document.getElementById("btnLeaderboard"),
      btnExportPng: document.getElementById("btnExportPng"),
      btnImportFootprint: document.getElementById("btnImportFootprint"),
      btnExportJson: document.getElementById("btnExportJson"),
      btnImportJson: document.getElementById("btnImportJson"),
      fileImportInput: document.getElementById("fileImportInput"),
      btnClearAll: document.getElementById("btnClearAll"),

      btnModeSelect: document.getElementById("btnModeSelect"),
      btnModeBrush: document.getElementById("btnModeBrush"),
      btnToggleShinkansen: document.getElementById("btnToggleShinkansen"),
      legendBar: document.getElementById("legendBar"),
      modeHintBar: document.getElementById("modeHintBar"),

      mapStage: document.getElementById("mapStage"),
      loadingOverlay: document.getElementById("loadingOverlay"),
      japanSvg: document.getElementById("japanSvg"),
      landBaseLayer: document.getElementById("landBaseLayer"),
      muniLayer: document.getElementById("muniLayer"),
      prefLayer: document.getElementById("prefLayer"),
      shinkansenLayer: document.getElementById("shinkansenLayer"),
      prefLabelLayer: document.getElementById("prefLabelLayer"),
      hoverHighlight: document.getElementById("hoverHighlight"),
      selectedHighlight: document.getElementById("selectedHighlight"),
      labelOkinawaInset: document.getElementById("labelOkinawaInset"),
      labelOgasawaraInset: document.getElementById("labelOgasawaraInset"),

      mapBreadcrumb: document.getElementById("mapBreadcrumb"),
      btnBreadcrumbReset: document.getElementById("btnBreadcrumbReset"),
      breadcrumbPrefName: document.getElementById("breadcrumbPrefName"),
      btnZoomIn: document.getElementById("btnZoomIn"),
      btnZoomOut: document.getElementById("btnZoomOut"),
      btnResetView: document.getElementById("btnResetView"),

      hudTotalScore: document.getElementById("hudTotalScore"),
      hudScoreUnit: document.getElementById("hudScoreUnit"),
      hudVisitedCount: document.getElementById("hudVisitedCount"),
      hudVisitedTotal: document.getElementById("hudVisitedTotal"),
      btnHudMarked: document.getElementById("btnHudMarked"),
      bottomStatsBar: document.getElementById("bottomStatsBar"),

      btnTabPrefs: document.getElementById("btnTabPrefs"),
      btnTabMarked: document.getElementById("btnTabMarked"),
      tabMarkedLabel: document.getElementById("tabMarkedLabel"),

      mapTooltip: document.getElementById("mapTooltip"),
      levelPopover: document.getElementById("levelPopover"),
      popoverTitle: document.getElementById("popoverTitle"),
      popoverSubtitle: document.getElementById("popoverSubtitle"),
      popoverLevels: document.getElementById("popoverLevels"),
      btnClosePopover: document.getElementById("btnClosePopover"),
      btnPopoverFocusPref: document.getElementById("btnPopoverFocusPref"),

      totalScoreValue: document.getElementById("totalScoreValue"),
      maxScoreLabel: document.getElementById("maxScoreLabel"),
      visitedCountValue: document.getElementById("visitedCountValue"),
      totalCountLabel: document.getElementById("totalCountLabel"),
      visitedProgressBar: document.getElementById("visitedProgressBar"),
      tierCountsGrid: document.getElementById("tierCountsGrid"),

      searchInput: document.getElementById("searchInput"),
      browserHeader: document.getElementById("browserHeader"),
      btnBackPrefs: document.getElementById("btnBackPrefs"),
      browserHeaderTitle: document.getElementById("browserHeaderTitle"),
      muniFilterBar: document.getElementById("muniFilterBar"),
      filterChips: Array.from(document.querySelectorAll(".filter-chip")),
      browserBody: document.getElementById("browserBody"),
      dataCreditLabel: document.getElementById("dataCreditLabel"),

      exportModal: document.getElementById("exportModal"),
      exportModalTitle: document.getElementById("exportModalTitle"),
      btnCloseExportModal: document.getElementById("btnCloseExportModal"),
      exportTitleLabel: document.getElementById("exportTitleLabel"),
      exportTitleInput: document.getElementById("exportTitleInput"),
      exportScopeLabel: document.getElementById("exportScopeLabel"),
      exportScopeFullLabel: document.getElementById("exportScopeFullLabel"),
      exportScopeCurrentLabel: document.getElementById("exportScopeCurrentLabel"),
      exportScopeRadios: Array.from(document.querySelectorAll("input[name='exportScope']")),
      exportPreviewStatus: document.getElementById("exportPreviewStatus"),
      exportPreviewImg: document.getElementById("exportPreviewImg"),
      btnCancelExport: document.getElementById("btnCancelExport"),
      btnDownloadPng: document.getElementById("btnDownloadPng"),

      leaderboardModal: document.getElementById("leaderboardModal"),
      btnCloseLbModal: document.getElementById("btnCloseLbModal"),
      lbTotalPlayers: document.getElementById("lbTotalPlayers"),
      lbMyScoreValue: document.getElementById("lbMyScoreValue"),
      lbNameInput: document.getElementById("lbNameInput"),
      btnLbSubmit: document.getElementById("btnLbSubmit"),
      lbSubmitFeedback: document.getElementById("lbSubmitFeedback"),
      lbMyRankBanner: document.getElementById("lbMyRankBanner"),
      btnLbRefresh: document.getElementById("btnLbRefresh"),
      lbStatusBox: document.getElementById("lbStatusBox"),
      lbTable: document.getElementById("lbTable"),
      lbTableBody: document.getElementById("lbTableBody"),

      toast: document.getElementById("toast"),
    };
  }

  _loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved.lang && I18N[saved.lang]) this.lang = saved.lang;
      if (saved.scores && typeof saved.scores === "object") this.scores = saved.scores;
      if (typeof saved.customTitle === "string") this.customTitle = saved.customTitle;
    } catch {
      // Ignore corrupt storage
    }
  }

  _saveState() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          lang: this.lang,
          customTitle: this.customTitle,
          scores: this.scores,
        })
      );
    } catch {
      // Ignore quota errors
    }
  }

  async _init() {
    this.map = new JapanMap({
      svgEl: this.els.japanSvg,
      stageEl: this.els.mapStage,
      landBaseLayerEl: this.els.landBaseLayer,
      muniLayerEl: this.els.muniLayer,
      prefLayerEl: this.els.prefLayer,
      shinkansenLayerEl: this.els.shinkansenLayer,
      prefLabelLayerEl: this.els.prefLabelLayer,
      hoverHighlightEl: this.els.hoverHighlight,
      selectedHighlightEl: this.els.selectedHighlight,
      onHover: (id, pt) => this._handleMapHover(id, pt),
      onSelect: (id, pt) => this._handleMapSelect(id, pt),
    });

    const resp = await fetch("./assets/japan-municipalities.json");
    this.data = await resp.json();

    for (const p of this.data.prefectures) {
      this.prefByCode.set(p.code, p);
      this.munisByPref.set(p.code, []);
    }
    for (const m of this.data.municipalities) {
      this.muniById.set(m.id, m);
      this.munisByPref.get(m.pref)?.push(m);
    }

    // Sanitize any invalid IDs from storage
    for (const id of Object.keys(this.scores)) {
      if (!this.muniById.has(id) || this.scores[id] <= 0) {
        delete this.scores[id];
      }
    }

    this.map.render(this.data, this.scores, this.lang);
    this.map.setShinkansenVisible(this.showShinkansen);
    this.els.loadingOverlay.classList.add("hidden");

    this.footprintUI = new FootprintImportController({
      getAppContext: () => ({
        data: this.data,
        muniById: this.muniById,
        prefByCode: this.prefByCode,
        lang: this.lang,
        dict: this._t(),
        muniName: (m) => this._muniName(m),
        prefName: (p) => this._prefName(p),
      }),
      onApply: (payload) => this._applyFootprintScores(payload),
    });

    this._applyLanguage();
  }

  _bindEvents() {
    // Language switcher
    for (const btn of this.els.langButtons) {
      btn.addEventListener("click", () => {
        const nextLang = btn.dataset.lang;
        if (nextLang && I18N[nextLang]) {
          this.lang = nextLang;
          this._saveState();
          this._applyLanguage();
        }
      });
    }

    // Editable map title
    this.els.mapTitleInput.addEventListener("input", () => {
      const val = this.els.mapTitleInput.value.trim();
      const defaultTitle = I18N[this.lang].defaultMapTitle;
      this.customTitle = val === defaultTitle ? "" : val;
      this._saveState();
    });

    // Interaction modes & Shinkansen overlay toggle
    this.els.btnModeSelect.addEventListener("click", () => this._setMode("select"));
    this.els.btnModeBrush.addEventListener("click", () => this._setMode("brush"));
    this.els.btnToggleShinkansen.addEventListener("click", () => {
      this.showShinkansen = !this.showShinkansen;
      this.els.btnToggleShinkansen.classList.toggle("active", this.showShinkansen);
      this.els.btnToggleShinkansen.setAttribute("aria-pressed", String(this.showShinkansen));
      this.map?.setShinkansenVisible(this.showShinkansen);
    });

    // Zoom & Reset
    this.els.btnZoomIn.addEventListener("click", () => this.map?.zoomBy(0.75));
    this.els.btnZoomOut.addEventListener("click", () => this.map?.zoomBy(1.33));
    this.els.btnResetView.addEventListener("click", () => this._resetToAllJapan());
    this.els.btnBreadcrumbReset.addEventListener("click", () => this._resetToAllJapan());

    // Popover close & focus
    this.els.btnClosePopover.addEventListener("click", () => this._closePopover());
    this.els.btnPopoverFocusPref.addEventListener("click", () => {
      if (!this.selectedMuniId) return;
      const m = this.muniById.get(this.selectedMuniId);
      if (m) {
        this._closePopover();
        this._focusPrefecture(m.pref);
      }
    });

    // Search & filter
    this.els.searchInput.addEventListener("input", () => {
      this.searchQuery = this.els.searchInput.value.trim();
      this._renderBrowser();
    });

    this.els.btnBackPrefs.addEventListener("click", () => {
      this.activePrefCode = null;
      this._renderBrowser();
      this._updateBreadcrumb();
    });

    for (const chip of this.els.filterChips) {
      chip.addEventListener("click", () => {
        this.muniFilter = chip.dataset.filter;
        for (const c of this.els.filterChips) {
          c.classList.toggle("active", c === chip);
        }
        this._renderBrowser();
      });
    }

    // JSON Export & Import & Clear & Footprint Import
    this.els.btnImportFootprint.addEventListener("click", () => {
      this._closePopover();
      this.footprintUI?.open();
    });
    this.els.btnExportJson.addEventListener("click", () => this._exportJson());
    this.els.btnImportJson.addEventListener("click", () => this.els.fileImportInput.click());
    this.els.fileImportInput.addEventListener("change", (e) => this._importJsonFile(e));
    this.els.btnClearAll.addEventListener("click", () => this._clearAll());

    // PNG Export Modal
    this.els.btnExportPng.addEventListener("click", () => this._openExportModal());

    // Leaderboard Modal
    this.els.btnLeaderboard.addEventListener("click", () => this._openLeaderboardModal());
    this.els.btnCloseLbModal.addEventListener("click", () => this._closeLeaderboardModal());
    this.els.leaderboardModal.addEventListener("click", (e) => {
      if (e.target === this.els.leaderboardModal) this._closeLeaderboardModal();
    });
    this.els.btnLbSubmit.addEventListener("click", () => this._submitLeaderboard());
    this.els.btnLbRefresh.addEventListener("click", () => this._fetchLeaderboard(true));
    this.els.lbNameInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        this._submitLeaderboard();
      }
    });

    // Sidebar Tabs & HUD shortcut
    this.els.btnTabPrefs.addEventListener("click", () => this._setSidebarTab("prefs"));
    this.els.btnTabMarked.addEventListener("click", () => this._setSidebarTab("marked"));
    this.els.btnHudMarked.addEventListener("click", () => this._setSidebarTab("marked", null));
    this.els.btnCloseExportModal.addEventListener("click", () => this._closeExportModal());
    this.els.btnCancelExport.addEventListener("click", () => this._closeExportModal());
    this.els.exportModal.addEventListener("click", (e) => {
      if (e.target === this.els.exportModal) this._closeExportModal();
    });
    this.els.exportTitleInput.addEventListener("input", () => this._refreshExportPreview());
    for (const r of this.els.exportScopeRadios) {
      r.addEventListener("change", () => this._refreshExportPreview());
    }
    this.els.btnDownloadPng.addEventListener("click", () => this._downloadExportPng());

    // Keyboard shortcuts (0-5 when popover open or brush mode; Escape closes popover/modal)
    window.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
      if (e.key === "Escape") {
        this._closePopover();
        this._closeExportModal();
        this._closeLeaderboardModal();
        this.footprintUI?.close();
        return;
      }
      if (/^[0-5]$/.test(e.key)) {
        const lvl = Number(e.key);
        if (this.selectedMuniId && !this.els.levelPopover.classList.contains("hidden")) {
          this._setScore(this.selectedMuniId, lvl);
          this._closePopover();
        } else if (this.mode === "brush") {
          this.brushLevel = lvl;
          this._renderLegend();
        }
      }
    });
  }

  _t() {
    return I18N[this.lang] || I18N.zh;
  }

  _muniName(m) {
    return m[this.lang] || m.ja;
  }

  _prefName(p) {
    return p[this.lang] || p.ja;
  }

  _applyLanguage() {
    const dict = this._t();
    document.documentElement.lang = this.lang === "zh" ? "zh-CN" : this.lang;

    for (const btn of this.els.langButtons) {
      btn.classList.toggle("active", btn.dataset.lang === this.lang);
    }

    this.els.appNameLabel.textContent = dict.appName;
    this.els.mapTitleInput.value = this.customTitle || dict.defaultMapTitle;
    this.els.mapTitleInput.title = dict.editTitleHint;
    this.els.searchInput.placeholder = dict.searchPlaceholder;
    this.els.labelOkinawaInset.textContent = dict.okinawaInset;
    this.els.labelOgasawaraInset.textContent = dict.ogasawaraInset;
    this.els.dataCreditLabel.textContent = dict.dataCredit;
    this.els.btnBreadcrumbReset.textContent = dict.allJapan;
    this.els.btnBackPrefs.textContent = `← ${dict.backToPrefs}`;
    this.els.exportModalTitle.textContent = dict.exportModalTitle;
    this.els.exportTitleLabel.textContent = dict.exportTitleLabel;
    this.els.exportScopeLabel.textContent = dict.exportScopeLabel;
    this.els.exportScopeFullLabel.textContent = dict.exportScopeFull;
    this.els.exportScopeCurrentLabel.textContent = dict.exportScopeCurrent;
    this.els.lbNameInput.placeholder = dict.leaderboardNamePlaceholder;
    this._updateLbSubmitButtonText();

    for (const el of document.querySelectorAll("[data-i18n]")) {
      const key = el.dataset.i18n;
      if (dict[key]) el.textContent = dict[key];
    }

    this._renderModeBar();
    this._renderLegend();
    this._renderStats();
    this._updateBreadcrumb();
    this._renderBrowser();
    this.map?.updatePrefLabels(this.lang);
    if (this.selectedMuniId && !this.els.levelPopover.classList.contains("hidden")) {
      this._renderPopoverContent(this.selectedMuniId);
    }
    if (!this.els.leaderboardModal.classList.contains("hidden")) {
      this._updateLbMyScoreSummary();
      if (this.lbData) this._renderLeaderboardData(this.lbData);
    }
    this.footprintUI?.refreshLanguage();
  }

  _setMode(mode) {
    this.mode = mode;
    if (mode === "brush") {
      this._closePopover();
    }
    this._renderModeBar();
    this._renderLegend();
  }

  _renderModeBar() {
    const dict = this._t();
    this.els.btnModeSelect.classList.toggle("active", this.mode === "select");
    this.els.btnModeBrush.classList.toggle("active", this.mode === "brush");
    this.els.mapStage.classList.toggle("brush-cursor", this.mode === "brush");
    this.els.modeHintBar.textContent = this.mode === "brush" ? dict.brushHint : dict.selectHint;
  }

  _renderLegend() {
    const dict = this._t();
    this.els.legendBar.replaceChildren(
      ...LEVELS.map((cfg) => {
        const pill = document.createElement("button");
        pill.type = "button";
        pill.className = "legend-pill";
        if (this.mode === "brush" && this.brushLevel === cfg.level) {
          pill.classList.add("brush-active");
        }
        const info = dict.levels[cfg.level];
        pill.innerHTML = `
          <span class="legend-swatch" style="background:${cfg.color};border-color:${cfg.borderColor}"></span>
          <span>${info.name}</span>
          <span class="legend-score">${cfg.level}${dict.scoreUnit}</span>
        `;
        pill.addEventListener("click", () => {
          this.brushLevel = cfg.level;
          if (this.mode !== "brush") {
            this.mode = "brush";
            this._closePopover();
            this._renderModeBar();
          }
          this._renderLegend();
        });
        return pill;
      })
    );
  }

  _computeStats() {
    const counts = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let totalScore = 0;
    let visitedCount = 0;
    const total = this.data ? this.data.municipalities.length : 1747;
    if (this.data) {
      for (const m of this.data.municipalities) {
        const lvl = this.scores[m.id] || 0;
        counts[lvl] = (counts[lvl] || 0) + 1;
        if (lvl > 0) {
          totalScore += lvl;
          visitedCount += 1;
        }
      }
    }
    return { totalScore, visitedCount, total, maxScore: total * 5, counts };
  }

  _renderStats() {
    const dict = this._t();
    const stats = this._computeStats();
    this.els.totalScoreValue.textContent = stats.totalScore.toLocaleString();
    this.els.maxScoreLabel.textContent = `/ ${stats.maxScore.toLocaleString()} (${dict.maxScorePrefix})`;
    this.els.visitedCountValue.textContent = stats.visitedCount.toLocaleString();
    this.els.totalCountLabel.textContent = `/ ${stats.total.toLocaleString()}`;

    const pct = stats.total > 0 ? (stats.visitedCount / stats.total) * 100 : 0;
    this.els.visitedProgressBar.style.width = `${pct.toFixed(1)}%`;

    // Update Map HUD (mirrors Export Share Card header pills)
    this.els.hudTotalScore.textContent = stats.totalScore.toLocaleString();
    this.els.hudScoreUnit.textContent = dict.scoreUnit;
    this.els.hudVisitedCount.textContent = stats.visitedCount.toLocaleString();
    this.els.hudVisitedTotal.textContent = `/ ${stats.total.toLocaleString()}`;
    this.els.tabMarkedLabel.textContent = `${dict.tabMarked} (${stats.visitedCount})`;

    this.els.tierCountsGrid.replaceChildren(
      ...LEVELS.map((cfg) => {
        const chip = document.createElement("div");
        chip.className = "tier-chip";
        const info = dict.levels[cfg.level];
        chip.innerHTML = `
          <div class="tier-chip-left">
            <span class="legend-swatch" style="width:10px;height:10px;background:${cfg.color};border-color:${cfg.borderColor}"></span>
            <span class="tier-chip-name">${info.name}</span>
          </div>
          <span class="tier-chip-count">${stats.counts[cfg.level]}</span>
        `;
        return chip;
      })
    );

    // Update Bottom 6-Tier Summary Bar (mirrors Export Card bottom legend)
    this.els.bottomStatsBar.replaceChildren(
      ...LEVELS.map((cfg) => {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "bottom-stat-card";
        if (this.sidebarTab === "marked" && this.markedTierFilter === cfg.level) {
          card.classList.add("active");
        }
        const info = dict.levels[cfg.level];
        const cnt = stats.counts[cfg.level] || 0;
        card.innerHTML = `
          <div class="bottom-stat-top">
            <div class="bottom-stat-name-wrap">
              <span class="legend-swatch" style="background:${cfg.color};border-color:${cfg.borderColor}"></span>
              <span class="bottom-stat-name">${info.name}</span>
            </div>
            <span class="bottom-stat-pts">${cfg.level}${dict.scoreUnit}</span>
          </div>
          <div class="bottom-stat-bottom">
            <span class="bottom-stat-count">${cnt.toLocaleString()}</span>
            <span class="bottom-stat-sub">${dict.countUnit}</span>
          </div>
        `;
        card.addEventListener("click", () => {
          if (cfg.level > 0) {
            const nextFilter =
              this.sidebarTab === "marked" && this.markedTierFilter === cfg.level ? null : cfg.level;
            this._setSidebarTab("marked", nextFilter);
          } else {
            this._setSidebarTab("prefs");
          }
        });
        return card;
      })
    );
  }

  _setSidebarTab(tab, tierFilter = undefined) {
    this.sidebarTab = tab;
    if (tierFilter !== undefined) {
      this.markedTierFilter = tierFilter;
    }
    if (tab === "marked") {
      this.searchQuery = "";
      this.els.searchInput.value = "";
    }
    this.els.btnTabPrefs.classList.toggle("active", tab === "prefs");
    this.els.btnTabMarked.classList.toggle("active", tab === "marked");
    this._renderStats();
    this._renderBrowser();
  }

  _setScore(id, level) {
    if (!this.muniById.has(id)) return;
    if (level <= 0) {
      delete this.scores[id];
    } else {
      this.scores[id] = level;
    }
    this._saveState();
    this.map.updateMunicipalityColor(id, level);
    this._renderStats();
    this._renderBrowser();
  }

  _handleMapHover(id, clientPt) {
    if (!id || !clientPt) {
      this.els.mapTooltip.classList.add("hidden");
      return;
    }
    const m = this.muniById.get(id);
    if (!m) return;
    const p = this.prefByCode.get(m.pref);
    const lvl = this.scores[id] || 0;
    const cfg = LEVEL_MAP[lvl];
    const dict = this._t();
    const lvlInfo = dict.levels[lvl];

    this.els.mapTooltip.innerHTML = `
      <div class="tooltip-title">${this._muniName(m)}</div>
      <div class="tooltip-meta">${p ? this._prefName(p) : ""}${m.ja !== this._muniName(m) ? ` · ${m.ja}` : ""}</div>
      <div class="tooltip-badge">
        <span class="tooltip-dot" style="background:${cfg.color}"></span>
        <span>${lvlInfo.name} (${lvl}${dict.scoreUnit})</span>
      </div>
    `;
    this.els.mapTooltip.classList.remove("hidden");

    const stageRect = this.els.mapStage.getBoundingClientRect();
    let left = clientPt.x - stageRect.left + 14;
    let top = clientPt.y - stageRect.top + 14;
    if (left + 220 > stageRect.width) left = clientPt.x - stageRect.left - 210;
    if (top + 80 > stageRect.height) top = clientPt.y - stageRect.top - 76;
    this.els.mapTooltip.style.left = `${Math.max(8, left)}px`;
    this.els.mapTooltip.style.top = `${Math.max(8, top)}px`;
  }

  _handleMapSelect(id, clientPt) {
    if (!id) {
      this._closePopover();
      return;
    }
    if (this.mode === "brush") {
      const current = this.scores[id] || 0;
      const nextLevel = current === this.brushLevel ? 0 : this.brushLevel;
      this._setScore(id, nextLevel);
      this.map.setSelectedHighlight(id);
      return;
    }

    this.selectedMuniId = id;
    this.map.setSelectedHighlight(id);
    this._renderPopoverContent(id);
    this._positionPopover(clientPt);
    this.els.levelPopover.classList.remove("hidden");
  }

  _renderPopoverContent(id) {
    const m = this.muniById.get(id);
    if (!m) return;
    const p = this.prefByCode.get(m.pref);
    const dict = this._t();
    const current = this.scores[id] || 0;

    this.els.popoverTitle.textContent = this._muniName(m);
    const subParts = [];
    if (p) subParts.push(this._prefName(p));
    if (m.ja !== this._muniName(m)) subParts.push(m.ja);
    if (m.kana) subParts.push(m.kana);
    this.els.popoverSubtitle.textContent = subParts.join(" · ");

    this.els.popoverLevels.replaceChildren(
      ...LEVELS.map((cfg) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "popover-level-btn";
        if (current === cfg.level) btn.classList.add("active");
        const info = dict.levels[cfg.level];
        btn.innerHTML = `
          <span class="popover-swatch" style="background:${cfg.color};color:${cfg.textColor};border-color:${cfg.borderColor}">${cfg.level}</span>
          <span class="popover-level-text">
            <span class="popover-level-name">${info.name}</span>
            <span class="popover-level-desc">${info.desc}</span>
          </span>
        `;
        btn.addEventListener("click", () => {
          this._setScore(id, cfg.level);
          this._closePopover();
        });
        return btn;
      })
    );

    this.els.btnPopoverFocusPref.textContent = `${dict.focusPref} (${p ? this._prefName(p) : ""})`;
  }

  _positionPopover(clientPt) {
    const stageRect = this.els.mapStage.getBoundingClientRect();
    const popW = 264;
    const popH = 340;
    let left = (clientPt ? clientPt.x - stageRect.left : stageRect.width / 2) + 14;
    let top = (clientPt ? clientPt.y - stageRect.top : stageRect.height / 2) - 40;
    if (left + popW > stageRect.width - 10) left = Math.max(10, left - popW - 28);
    if (top + popH > stageRect.height - 10) top = Math.max(10, stageRect.height - popH - 10);
    if (top < 10) top = 10;
    this.els.levelPopover.style.left = `${left}px`;
    this.els.levelPopover.style.top = `${top}px`;
  }

  _closePopover() {
    this.els.levelPopover.classList.add("hidden");
    this.selectedMuniId = null;
    this.map?.setSelectedHighlight(null);
  }

  _focusPrefecture(prefCode) {
    this.activePrefCode = prefCode;
    this.sidebarTab = "prefs";
    this.els.btnTabPrefs.classList.add("active");
    this.els.btnTabMarked.classList.remove("active");
    this.searchQuery = "";
    this.els.searchInput.value = "";
    this.map.zoomToPrefecture(prefCode);
    this._updateBreadcrumb();
    this._renderStats();
    this._renderBrowser();
  }

  _resetToAllJapan() {
    this.activePrefCode = null;
    this.map.resetView();
    this._updateBreadcrumb();
    this._renderBrowser();
  }

  _updateBreadcrumb() {
    if (!this.activePrefCode) {
      this.els.mapBreadcrumb.classList.add("hidden");
      return;
    }
    const p = this.prefByCode.get(this.activePrefCode);
    this.els.breadcrumbPrefName.textContent = p ? this._prefName(p) : "";
    this.els.mapBreadcrumb.classList.remove("hidden");
  }

  _renderBrowser() {
    if (!this.data) return;
    const dict = this._t();
    const q = this.searchQuery.toLowerCase();

    // 1. Search Mode
    if (q) {
      this.els.browserHeader.classList.remove("hidden");
      this.els.btnBackPrefs.classList.add("hidden");
      this.els.muniFilterBar.classList.add("hidden");

      const matches = [];
      for (const m of this.data.municipalities) {
        const p = this.prefByCode.get(m.pref);
        const hay = `${m.zh} ${m.ja} ${m.en} ${m.kana} ${p ? `${p.zh} ${p.ja} ${p.en}` : ""}`.toLowerCase();
        if (hay.includes(q)) {
          matches.push(m);
          if (matches.length >= 120) break;
        }
      }
      this.els.browserHeaderTitle.textContent = `${dict.searchResults} (${matches.length})`;
      if (matches.length === 0) {
        this.els.browserBody.innerHTML = `<div class="empty-state">${dict.noResults}</div>`;
        return;
      }
      this.els.browserBody.replaceChildren(...matches.map((m) => this._createMuniRow(m, true)));
      return;
    }

    // 1.5 Marked Regions Statistics Tab
    if (this.sidebarTab === "marked") {
      this.els.browserHeader.classList.add("hidden");
      this.els.muniFilterBar.classList.add("hidden");

      const stats = this._computeStats();
      const wrap = document.createElement("div");

      // Tier filter chips
      const filterRow = document.createElement("div");
      filterRow.className = "marked-tier-filters";
      const allChip = document.createElement("button");
      allChip.type = "button";
      allChip.className = `marked-tier-chip${this.markedTierFilter === null ? " active" : ""}`;
      allChip.textContent = `${dict.filterAll} (${stats.visitedCount})`;
      allChip.addEventListener("click", () => {
        this.markedTierFilter = null;
        this._renderStats();
        this._renderBrowser();
      });
      filterRow.appendChild(allChip);

      for (const cfg of LEVELS) {
        if (cfg.level === 0) continue;
        const cnt = stats.counts[cfg.level] || 0;
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = `marked-tier-chip${this.markedTierFilter === cfg.level ? " active" : ""}`;
        chip.innerHTML = `<span class="legend-swatch" style="width:9px;height:9px;background:${cfg.color};border-color:${cfg.borderColor}"></span><span>${dict.levels[cfg.level].name} (${cnt})</span>`;
        chip.addEventListener("click", () => {
          this.markedTierFilter = this.markedTierFilter === cfg.level ? null : cfg.level;
          this._renderStats();
          this._renderBrowser();
        });
        filterRow.appendChild(chip);
      }
      wrap.appendChild(filterRow);

      if (stats.visitedCount === 0) {
        const empty = document.createElement("div");
        empty.className = "empty-state";
        empty.textContent = dict.noMarkedYet;
        wrap.appendChild(empty);
        this.els.browserBody.replaceChildren(wrap);
        return;
      }

      let renderedAny = false;
      for (const cfg of LEVELS) {
        if (cfg.level === 0) continue;
        if (this.markedTierFilter !== null && this.markedTierFilter !== cfg.level) continue;
        const items = this.data.municipalities.filter((m) => (this.scores[m.id] || 0) === cfg.level);
        if (items.length === 0) continue;
        renderedAny = true;

        const grp = document.createElement("div");
        grp.className = "marked-group";
        const subtotal = items.length * cfg.level;
        const hdr = document.createElement("div");
        hdr.className = "marked-group-header";
        hdr.innerHTML = `
          <div class="marked-group-left">
            <span class="legend-swatch" style="background:${cfg.color};border-color:${cfg.borderColor}"></span>
            <span>${dict.levels[cfg.level].name} (${items.length})</span>
          </div>
          <span class="marked-group-right">${dict.subtotalLabel}: ${subtotal}${dict.scoreUnit}</span>
        `;
        grp.appendChild(hdr);
        for (const m of items) {
          grp.appendChild(this._createMuniRow(m, true));
        }
        wrap.appendChild(grp);
      }

      if (!renderedAny) {
        const empty = document.createElement("div");
        empty.className = "empty-state";
        empty.textContent = dict.noResults;
        wrap.appendChild(empty);
      }

      this.els.browserBody.replaceChildren(wrap);
      return;
    }

    // 2. Prefecture Drilldown Mode
    if (this.activePrefCode) {
      const p = this.prefByCode.get(this.activePrefCode);
      const list = this.munisByPref.get(this.activePrefCode) || [];
      const filtered = list.filter((m) => {
        const lvl = this.scores[m.id] || 0;
        if (this.muniFilter === "visited") return lvl > 0;
        if (this.muniFilter === "unvisited") return lvl === 0;
        return true;
      });

      this.els.browserHeader.classList.remove("hidden");
      this.els.btnBackPrefs.classList.remove("hidden");
      this.els.muniFilterBar.classList.remove("hidden");

      let prefScore = 0;
      for (const m of list) prefScore += this.scores[m.id] || 0;
      this.els.browserHeaderTitle.textContent = `${p ? this._prefName(p) : ""} · ${prefScore}${dict.scoreUnit}`;

      if (filtered.length === 0) {
        this.els.browserBody.innerHTML = `<div class="empty-state">${dict.noResults}</div>`;
        return;
      }
      this.els.browserBody.replaceChildren(...filtered.map((m) => this._createMuniRow(m, false)));
      return;
    }

    // 3. All 47 Prefectures Grouped by Region
    this.els.browserHeader.classList.add("hidden");
    this.els.muniFilterBar.classList.add("hidden");

    const groups = [];
    for (const regionKey of REGIONS) {
      const prefs = this.data.prefectures.filter((p) => p.region === regionKey);
      const sec = document.createElement("div");
      sec.className = "region-group";

      const title = document.createElement("h3");
      title.className = "region-title";
      title.textContent = dict.regions[regionKey];
      sec.appendChild(title);

      const grid = document.createElement("div");
      grid.className = "pref-grid";
      for (const p of prefs) {
        const munis = this.munisByPref.get(p.code) || [];
        let pScore = 0;
        let pVisited = 0;
        for (const m of munis) {
          const s = this.scores[m.id] || 0;
          if (s > 0) {
            pScore += s;
            pVisited += 1;
          }
        }
        const card = document.createElement("button");
        card.type = "button";
        card.className = "pref-card";
        card.innerHTML = `
          <div class="pref-card-top">
            <span class="pref-card-name">${this._prefName(p)}</span>
            <span class="pref-card-score">${pScore}${dict.scoreUnit}</span>
          </div>
          <div class="pref-card-sub">${pVisited} / ${munis.length}</div>
        `;
        card.addEventListener("click", () => this._focusPrefecture(p.code));
        grid.appendChild(card);
      }
      sec.appendChild(grid);
      groups.push(sec);
    }
    this.els.browserBody.replaceChildren(...groups);
  }

  _createMuniRow(m, showPref) {
    const p = this.prefByCode.get(m.pref);
    const current = this.scores[m.id] || 0;
    const row = document.createElement("div");
    row.className = "muni-row";

    const info = document.createElement("div");
    info.className = "muni-row-info";
    info.innerHTML = `
      <div class="muni-row-name">${this._muniName(m)}</div>
      <div class="muni-row-pref">${showPref && p ? `${this._prefName(p)} · ` : ""}${m.kana || m.ja}</div>
    `;
    info.addEventListener("click", () => {
      this.map.zoomToMunicipality(m.id);
      this.map.setSelectedHighlight(m.id);
    });

    const btnGroup = document.createElement("div");
    btnGroup.className = "mini-level-group";
    for (let lvl = 5; lvl >= 0; lvl--) {
      const cfg = LEVEL_MAP[lvl];
      const b = document.createElement("button");
      b.type = "button";
      b.className = "mini-level-btn";
      if (current === lvl) {
        b.classList.add("active");
        b.style.background = cfg.color;
        b.style.color = cfg.textColor;
      }
      b.textContent = String(lvl);
      b.title = this._t().levels[lvl].name;
      b.addEventListener("click", () => {
        this._setScore(m.id, lvl);
        this.map.setSelectedHighlight(m.id);
      });
      btnGroup.appendChild(b);
    }

    row.append(info, btnGroup);
    return row;
  }

  _exportJson() {
    const title = this.els.mapTitleInput.value.trim();
    const payload = buildExportJsonPayload({ title, scores: this.scores });
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `japan-city-map-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    this._showToast(this._t().exportedJsonToast);
  }

  _importJsonFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !this.data) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const validSet = new Set(this.data.municipalities.map((m) => m.id));
        const res = parseImportedJson(String(reader.result || ""), validSet);
        this.scores = res.scores;
        if (res.title) {
          this.customTitle = res.title;
          this.els.mapTitleInput.value = res.title;
        }
        this._saveState();
        this.map.updateAllColors(this.scores);
        this._renderStats();
        this._renderBrowser();
        this._showToast(this._t().importSuccess.replace("{count}", String(res.count)));
      } catch {
        this._showToast(this._t().importError);
      }
    };
    reader.readAsText(file);
  }

  _applyFootprintScores({ levelsById, mergeMode = "higher" }) {
    if (!this.data || !levelsById) return;
    let added = 0;
    let upgraded = 0;
    let affected = 0;

    if (mergeMode === "replace") {
      this.scores = {};
    }

    for (const [id, lvl] of Object.entries(levelsById)) {
      if (!this.muniById.has(id)) continue;
      const n = Number(lvl);
      if (!Number.isInteger(n) || n < 1 || n > 5) continue;

      const prev = this.scores[id] || 0;
      if (mergeMode === "emptyOnly") {
        if (prev === 0) {
          this.scores[id] = n;
          added++;
          affected++;
        }
      } else if (mergeMode === "replace") {
        this.scores[id] = n;
        added++;
        affected++;
      } else {
        // Smart merge: keep higher level
        if (prev === 0) {
          this.scores[id] = n;
          added++;
          affected++;
        } else if (n > prev) {
          this.scores[id] = n;
          upgraded++;
          affected++;
        }
      }
    }

    this._saveState();
    this.map.updateAllColors(this.scores);
    this._renderStats();
    this._renderBrowser();
    this._showToast(
      this._t()
        .fpImportSuccess.replace("{count}", String(affected))
        .replace("{added}", String(added))
        .replace("{upgraded}", String(upgraded))
    );
  }

  _clearAll() {
    if (!window.confirm(this._t().clearConfirm)) return;
    this.scores = {};
    this._saveState();
    this.map.updateAllColors(this.scores);
    this._closePopover();
    this._renderStats();
    this._renderBrowser();
  }

  _openExportModal() {
    if (!this.data) return;
    this.els.exportTitleInput.value = this.els.mapTitleInput.value.trim() || this._t().defaultMapTitle;
    this.els.exportModal.classList.remove("hidden");
    this._refreshExportPreview();
  }

  _closeExportModal() {
    this.els.exportModal.classList.add("hidden");
  }

  async _refreshExportPreview() {
    if (!this.data) return;
    const scope =
      this.els.exportScopeRadios.find((r) => r.checked)?.value === "current" ? "current" : "full";
    this.els.exportPreviewStatus.textContent = this._t().exportGenerating;
    this.els.exportPreviewStatus.classList.remove("hidden");
    this.els.exportPreviewImg.classList.add("hidden");

    try {
      const { pngBlob, dataUrl } = await renderShareCardPng({
        data: this.data,
        scores: this.scores,
        lang: this.lang,
        title: this.els.exportTitleInput.value.trim(),
        scope,
        currentViewBox: this.map.getCurrentViewBox(),
        stats: this._computeStats(),
      });
      this.lastExportBlob = pngBlob;
      this.els.exportPreviewImg.src = dataUrl;
      this.els.exportPreviewStatus.classList.add("hidden");
      this.els.exportPreviewImg.classList.remove("hidden");
    } catch (err) {
      this.els.exportPreviewStatus.textContent = String(err);
    }
  }

  _downloadExportPng() {
    if (!this.lastExportBlob) return;
    const url = URL.createObjectURL(this.lastExportBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `japan-city-map-${new Date().toISOString().slice(0, 10)}.png`;
    a.click();
    URL.revokeObjectURL(url);
  }

  _loadLbMeta() {
    try {
      const raw = localStorage.getItem(LB_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          if (typeof parsed.clientId === "string") this.lbMeta.clientId = parsed.clientId;
          if (typeof parsed.nickname === "string") this.lbMeta.nickname = parsed.nickname;
          if (typeof parsed.submitted === "boolean") this.lbMeta.submitted = parsed.submitted;
        }
      }
    } catch {
      // ignore
    }
    if (!this.lbMeta.clientId) {
      const rand =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID().replace(/-/g, "")
          : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
      this.lbMeta.clientId = `u_${rand}`;
      this._saveLbMeta();
    }
  }

  _saveLbMeta() {
    try {
      localStorage.setItem(LB_STORAGE_KEY, JSON.stringify(this.lbMeta));
    } catch {
      // ignore
    }
  }

  _updateLbSubmitButtonText() {
    const dict = this._t();
    if (this.lbSubmitting) {
      this.els.btnLbSubmit.textContent = dict.leaderboardSubmitting;
    } else {
      this.els.btnLbSubmit.textContent = this.lbMeta.submitted
        ? dict.leaderboardUpdate
        : dict.leaderboardSubmit;
    }
  }

  _updateLbMyScoreSummary() {
    const dict = this._t();
    const stats = this._computeStats();
    const countSuffix = dict.countUnit ? ` ${dict.countUnit}` : ` ${dict.municipalitiesUnit}`;
    this.els.lbMyScoreValue.textContent = `${stats.totalScore} ${dict.scoreUnit} · ${stats.visitedCount}${countSuffix}`;
  }

  _setLbFeedback(msg, isInfo = false) {
    if (!msg) {
      this.els.lbSubmitFeedback.classList.add("hidden");
      this.els.lbSubmitFeedback.textContent = "";
      return;
    }
    this.els.lbSubmitFeedback.textContent = msg;
    this.els.lbSubmitFeedback.classList.toggle("is-info", isInfo);
    this.els.lbSubmitFeedback.classList.remove("hidden");
  }

  _openLeaderboardModal() {
    if (!this.data) return;
    this._closePopover();
    this._setLbFeedback("");
    this._updateLbMyScoreSummary();
    this._updateLbSubmitButtonText();
    if (this.lbMeta.nickname && !this.els.lbNameInput.value) {
      this.els.lbNameInput.value = this.lbMeta.nickname;
    }
    this.els.leaderboardModal.classList.remove("hidden");
    this._fetchLeaderboard(false);
  }

  _closeLeaderboardModal() {
    this.els.leaderboardModal.classList.add("hidden");
  }

  async _fetchLeaderboard(fresh = false) {
    const dict = this._t();
    this.els.lbStatusBox.textContent = dict.leaderboardLoading;
    this.els.lbStatusBox.classList.remove("hidden");
    this.els.lbTable.classList.add("hidden");

    try {
      const params = new URLSearchParams({ limit: "50" });
      if (this.lbMeta.submitted && this.lbMeta.clientId) {
        params.set("clientId", this.lbMeta.clientId);
      }
      if (fresh) params.set("fresh", "1");

      const resp = await fetch(`/api/leaderboard?${params.toString()}`);
      if (resp.status === 404 || resp.status === 503) {
        this.lbData = null;
        this.els.lbTotalPlayers.classList.add("hidden");
        this.els.lbMyRankBanner.classList.add("hidden");
        this.els.lbStatusBox.textContent = dict.leaderboardErrOffline;
        this.els.lbStatusBox.classList.remove("hidden");
        this.els.lbTable.classList.add("hidden");
        return;
      }
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const data = await resp.json();
      this.lbData = data;
      this._renderLeaderboardData(data);
    } catch {
      this.lbData = null;
      this.els.lbStatusBox.textContent = dict.leaderboardErrGeneric;
      this.els.lbStatusBox.classList.remove("hidden");
      this.els.lbTable.classList.add("hidden");
    }
  }

  _renderLeaderboardData(data) {
    const dict = this._t();
    const total = Number(data?.totalPlayers) || 0;
    const entries = Array.isArray(data?.entries) ? data.entries : [];

    if (total > 0) {
      this.els.lbTotalPlayers.textContent = dict.leaderboardTotalPlayers.replace(
        "{count}",
        String(total)
      );
      this.els.lbTotalPlayers.classList.remove("hidden");
    } else {
      this.els.lbTotalPlayers.classList.add("hidden");
    }

    if (data?.me && data.me.rank) {
      this.els.lbMyRankBanner.textContent = dict.leaderboardMyRank
        .replace("{rank}", String(data.me.rank))
        .replace("{pct}", String(data.me.percentile ?? 100));
      this.els.lbMyRankBanner.classList.remove("hidden");
    } else {
      this.els.lbMyRankBanner.classList.add("hidden");
    }

    if (entries.length === 0) {
      this.els.lbStatusBox.textContent = dict.leaderboardEmpty;
      this.els.lbStatusBox.classList.remove("hidden");
      this.els.lbTable.classList.add("hidden");
      return;
    }

    this.els.lbStatusBox.classList.add("hidden");
    this.els.lbTable.classList.remove("hidden");

    const frag = document.createDocumentFragment();
    for (const row of entries) {
      const tr = document.createElement("tr");
      if (row.isMe) tr.classList.add("is-me");

      const tdRank = document.createElement("td");
      tdRank.className = "lb-col-rank";
      const badge = document.createElement("span");
      badge.className = "lb-rank-badge";
      if (row.rank <= 3) badge.classList.add(`rank-${row.rank}`);
      badge.textContent = String(row.rank);
      tdRank.appendChild(badge);

      const tdName = document.createElement("td");
      const nameWrap = document.createElement("div");
      nameWrap.className = "lb-name-cell";
      const nameSpan = document.createElement("span");
      nameSpan.textContent = row.name;
      nameWrap.appendChild(nameSpan);
      if (row.isMe) {
        const pill = document.createElement("span");
        pill.className = "lb-me-pill";
        pill.textContent = dict.leaderboardMeTag;
        nameWrap.appendChild(pill);
      }
      tdName.appendChild(nameWrap);

      const tdVisited = document.createElement("td");
      tdVisited.className = "lb-col-visited";
      tdVisited.textContent = String(row.visited);

      const tdScore = document.createElement("td");
      tdScore.className = "lb-col-score";
      tdScore.textContent = `${row.score} ${dict.scoreUnit}`;

      tr.append(tdRank, tdName, tdVisited, tdScore);
      frag.appendChild(tr);
    }

    this.els.lbTableBody.replaceChildren(frag);
  }

  async _submitLeaderboard() {
    if (this.lbSubmitting || !this.data) return;
    const dict = this._t();
    this._setLbFeedback("");

    const stats = this._computeStats();
    if (stats.totalScore <= 0 || stats.visitedCount <= 0) {
      this._setLbFeedback(dict.leaderboardErrZero);
      return;
    }

    const name = this.els.lbNameInput.value.trim().slice(0, 16);
    if (!name) {
      this._setLbFeedback(dict.leaderboardErrName);
      this.els.lbNameInput.focus();
      return;
    }

    this.lbSubmitting = true;
    this.els.btnLbSubmit.disabled = true;
    this._updateLbSubmitButtonText();

    try {
      const resp = await fetch("/api/leaderboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: this.lbMeta.clientId,
          name,
          scores: this.scores,
        }),
      });

      if (resp.status === 404 || resp.status === 503) {
        this._setLbFeedback(dict.leaderboardErrOffline, true);
        return;
      }
      if (resp.status === 429) {
        this._setLbFeedback(dict.leaderboardErrRateLimit);
        return;
      }

      const result = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        if (result.error === "ZERO_SCORE") {
          this._setLbFeedback(dict.leaderboardErrZero);
        } else if (result.error === "INVALID_NAME") {
          this._setLbFeedback(dict.leaderboardErrName);
        } else {
          this._setLbFeedback(dict.leaderboardErrGeneric);
        }
        return;
      }

      this.lbMeta.nickname = name;
      this.lbMeta.submitted = true;
      this._saveLbMeta();

      const rank = result?.me?.rank || 1;
      this._showToast(dict.leaderboardSuccessToast.replace("{rank}", String(rank)));
      await this._fetchLeaderboard(true);
    } catch {
      this._setLbFeedback(dict.leaderboardErrGeneric);
    } finally {
      this.lbSubmitting = false;
      this.els.btnLbSubmit.disabled = false;
      this._updateLbSubmitButtonText();
    }
  }

  _showToast(msg) {
    this.els.toast.textContent = msg;
    this.els.toast.classList.remove("hidden");
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this.els.toast.classList.add("hidden");
    }, 2800);
  }
}

window.addEventListener("DOMContentLoaded", () => {
  new App();
});
