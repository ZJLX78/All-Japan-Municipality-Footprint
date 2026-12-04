import { LEVELS, LEVEL_MAP } from "./i18n.js";
import { RULE_PRESETS, classifyMunicipalities } from "./footprint-core.js";

function formatFileSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

function formatDurationMin(mins, lang) {
  const m = Math.round(mins);
  if (m >= 60) {
    const h = (m / 60).toFixed(1);
    return lang === "ja" ? `${h}時間` : lang === "en" ? `${h}h` : `${h}小时`;
  }
  return lang === "ja" ? `${m}分` : lang === "en" ? `${m}m` : `${m}分钟`;
}

export class FootprintImportController {
  constructor({ getAppContext, onApply }) {
    this.getAppContext = getAppContext; // () => { data, muniById, prefByCode, lang, dict, muniName, prefName }
    this.onApply = onApply; // ({ levelsById, mergeMode }) => void

    this.worker = null;
    this.workerReady = false;
    this.workerInitPromise = null;
    this.jobSeq = 0;
    this.activeJobId = 0;

    this.files = [];
    this.fileReports = [];
    this.analysis = null;
    this.elapsedMs = 0;
    this.classified = null;
    this.overrides = new Map(); // muniId -> 0..5 manual override in preview

    this.preset = "standard";
    this.rules = { ...RULE_PRESETS.standard };
    this.previewTierFilter = null; // null | 1..5

    this._cacheDom();
    this._bindEvents();
  }

  _cacheDom() {
    this.els = {
      modal: document.getElementById("footprintModal"),
      btnClose: document.getElementById("btnCloseFpModal"),
      btnCancel: document.getElementById("btnCancelFp"),
      btnApply: document.getElementById("btnApplyFp"),

      dropzone: document.getElementById("fpDropzone"),
      fileInput: document.getElementById("fpFileInput"),
      filesBar: document.getElementById("fpFilesBar"),
      filesList: document.getElementById("fpFilesList"),
      btnAddMore: document.getElementById("btnFpAddMore"),
      btnClearFiles: document.getElementById("btnFpClearFiles"),

      progressBox: document.getElementById("fpProgressBox"),
      progressText: document.getElementById("fpProgressText"),
      progressPct: document.getElementById("fpProgressPct"),
      progressFill: document.getElementById("fpProgressFill"),

      messageBox: document.getElementById("fpMessageBox"),

      presetButtons: Array.from(document.querySelectorAll(".fp-preset-btn")),
      ignoreFlights: document.getElementById("fpIgnoreFlights"),
      btnCustomToggle: document.getElementById("btnFpCustomToggle"),
      customPanel: document.getElementById("fpCustomRulesPanel"),
      inputLivedNights: document.getElementById("fpInputLivedNights"),
      inputNightHours: document.getElementById("fpInputNightHours"),
      inputVisitMin: document.getElementById("fpInputVisitMin"),
      inputRestMin: document.getElementById("fpInputRestMin"),

      resultSection: document.getElementById("fpResultSection"),
      summaryBanner: document.getElementById("fpSummaryBanner"),
      tierFilters: document.getElementById("fpTierFilters"),
      previewList: document.getElementById("fpPreviewList"),
      mergeRadios: Array.from(document.querySelectorAll("input[name='fpMergeMode']")),
    };
  }

  _bindEvents() {
    this.els.btnClose.addEventListener("click", () => this.close());
    this.els.btnCancel.addEventListener("click", () => this.close());
    this.els.modal.addEventListener("click", (e) => {
      if (e.target === this.els.modal) this.close();
    });

    // File selection & drag-and-drop
    this.els.dropzone.addEventListener("click", () => this.els.fileInput.click());
    this.els.dropzone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        this.els.fileInput.click();
      }
    });
    this.els.btnAddMore.addEventListener("click", () => this.els.fileInput.click());
    this.els.btnClearFiles.addEventListener("click", () => this._clearFiles());

    this.els.fileInput.addEventListener("change", (e) => {
      const selected = Array.from(e.target.files || []);
      e.target.value = "";
      if (selected.length > 0) this._addFiles(selected);
    });

    for (const evt of ["dragenter", "dragover"]) {
      this.els.dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.els.dropzone.classList.add("drag-over");
      });
    }
    for (const evt of ["dragleave", "drop"]) {
      this.els.dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.els.dropzone.classList.remove("drag-over");
      });
    }
    this.els.dropzone.addEventListener("drop", (e) => {
      const dropped = Array.from(e.dataTransfer?.files || []);
      if (dropped.length > 0) this._addFiles(dropped);
    });

    // Rule presets
    for (const btn of this.els.presetButtons) {
      btn.addEventListener("click", () => {
        const key = btn.dataset.preset;
        if (!key || !RULE_PRESETS[key]) return;
        this.preset = key;
        const keepIgnoreFlights = this.els.ignoreFlights.checked;
        this.rules = { ...RULE_PRESETS[key], ignoreFlights: keepIgnoreFlights };
        this._syncRuleInputsFromState();
        this._reclassifyAndRender();
      });
    }

    this.els.ignoreFlights.addEventListener("change", () => {
      this.rules.ignoreFlights = this.els.ignoreFlights.checked;
      this._reclassifyAndRender();
    });

    this.els.btnCustomToggle.addEventListener("click", () => {
      this.els.customPanel.classList.toggle("hidden");
    });

    const onThresholdChange = () => {
      this.preset = null;
      for (const b of this.els.presetButtons) b.classList.remove("active");
      const lived = Math.max(3, Number(this.els.inputLivedNights.value) || 30);
      const nightH = Math.max(1.5, Math.min(7, Number(this.els.inputNightHours.value) || 4));
      const visitM = Math.max(10, Number(this.els.inputVisitMin.value) || 45);
      const restM = Math.max(1, Number(this.els.inputRestMin.value) || 8);
      this.rules = {
        ...this.rules,
        livedNights: lived,
        livedSpanNights: Math.max(2, Math.round(lived * 0.5)),
        nightMinHours: nightH,
        visitMinMinutes: visitM,
        visitTotalMinutes: Math.round(visitM * 2),
        restMinMinutes: restM,
      };
      this._reclassifyAndRender();
    };

    for (const inp of [
      this.els.inputLivedNights,
      this.els.inputNightHours,
      this.els.inputVisitMin,
      this.els.inputRestMin,
    ]) {
      inp.addEventListener("change", onThresholdChange);
      inp.addEventListener("input", onThresholdChange);
    }

    this.els.btnApply.addEventListener("click", () => this._applyToMap());
  }

  open() {
    const ctx = this.getAppContext();
    if (!ctx.data) return;
    this.els.modal.classList.remove("hidden");
    this._syncRuleInputsFromState();
    this.refreshLanguage();
    // Pre-warm Worker spatial index immediately when modal opens
    this._ensureWorkerReady();
  }

  close() {
    this.els.modal.classList.add("hidden");
  }

  isOpen() {
    return !this.els.modal.classList.contains("hidden");
  }

  refreshLanguage() {
    if (!this.els.modal) return;
    this._renderFilesList();
    if (this.analysis) {
      this._renderPreview();
    } else {
      this._updateApplyButton(0);
    }
  }

  _syncRuleInputsFromState() {
    for (const b of this.els.presetButtons) {
      b.classList.toggle("active", b.dataset.preset === this.preset);
    }
    this.els.ignoreFlights.checked = Boolean(this.rules.ignoreFlights);
    this.els.inputLivedNights.value = String(this.rules.livedNights);
    this.els.inputNightHours.value = String(this.rules.nightMinHours);
    this.els.inputVisitMin.value = String(this.rules.visitMinMinutes);
    this.els.inputRestMin.value = String(this.rules.restMinMinutes);
  }

  _ensureWorkerReady() {
    if (this.workerReady) return Promise.resolve();
    if (this.workerInitPromise) return this.workerInitPromise;

    const ctx = this.getAppContext();
    const slimMunis = ctx.data.municipalities.map((m) => ({
      id: m.id,
      pref: m.pref,
      bbox: m.bbox,
      d: m.d,
    }));

    this.worker = new Worker(new URL("./footprint-worker.js", import.meta.url), {
      type: "module",
    });

    this.workerInitPromise = new Promise((resolve, reject) => {
      const onInitMsg = (e) => {
        if (e.data?.type === "initDone") {
          this.workerReady = true;
          this.worker.removeEventListener("message", onInitMsg);
          resolve();
        } else if (e.data?.type === "error") {
          this.worker.removeEventListener("message", onInitMsg);
          reject(new Error(e.data.code || "INIT_FAILED"));
        }
      };
      this.worker.addEventListener("message", onInitMsg);
      this.worker.addEventListener("message", (e) => this._handleWorkerMessage(e.data));
      this.worker.postMessage({ type: "init", municipalities: slimMunis });
    });

    return this.workerInitPromise;
  }

  _addFiles(newFiles) {
    // Append deduplicated by name+size+lastModified
    const seen = new Set(this.files.map((f) => `${f.name}|${f.size}|${f.lastModified}`));
    for (const f of newFiles) {
      const key = `${f.name}|${f.size}|${f.lastModified}`;
      if (!seen.has(key)) {
        seen.add(key);
        this.files.push(f);
      }
    }
    if (this.files.length === 0) return;
    this.overrides.clear();
    this.previewTierFilter = null;
    this._runAnalysis();
  }

  _clearFiles() {
    this.activeJobId++;
    this.files = [];
    this.fileReports = [];
    this.analysis = null;
    this.classified = null;
    this.overrides.clear();
    this.previewTierFilter = null;
    this.els.dropzone.classList.remove("hidden");
    this.els.filesBar.classList.add("hidden");
    this.els.progressBox.classList.add("hidden");
    this.els.resultSection.classList.add("hidden");
    this._setMessage("");
    this._updateApplyButton(0);
  }

  async _runAnalysis() {
    const { dict } = this.getAppContext();
    const jobId = ++this.jobSeq;
    this.activeJobId = jobId;

    this.els.dropzone.classList.add("hidden");
    this.els.filesBar.classList.remove("hidden");
    this._renderFilesList();
    this._setMessage("");
    this.els.resultSection.classList.add("hidden");
    this._updateApplyButton(0);

    this._showProgress(dict.fpStageInit, 5);

    try {
      await this._ensureWorkerReady();
      if (this.activeJobId !== jobId) return;
      this.worker.postMessage({
        type: "parseFiles",
        jobId,
        files: this.files,
      });
    } catch (err) {
      if (this.activeJobId !== jobId) return;
      this.els.progressBox.classList.add("hidden");
      this._setMessage(this._translateError(err?.message || "UNKNOWN"), "error");
    }
  }

  _handleWorkerMessage(msg) {
    if (!msg || msg.jobId !== this.activeJobId) return;
    const { dict } = this.getAppContext();

    if (msg.type === "progress") {
      if (msg.stage === "parsing") {
        const text = dict.fpStageParsing
          .replace("{file}", msg.fileName || "")
          .replace("{idx}", String(msg.fileIndex || 1))
          .replace("{total}", String(msg.fileCount || 1))
          .replace("{pct}", String(msg.percent || 0));
        this._showProgress(text, msg.percent || 0);
      } else if (msg.stage === "matching") {
        const text = dict.fpStageMatching.replace("{pct}", String(msg.percent || 0));
        this._showProgress(text, msg.percent || 0);
      }
      return;
    }

    if (msg.type === "error") {
      this.els.progressBox.classList.add("hidden");
      this._setMessage(this._translateError(msg.code), "error");
      return;
    }

    if (msg.type === "result") {
      this.els.progressBox.classList.add("hidden");
      this.fileReports = msg.fileReports || [];
      this.analysis = msg.analysis;
      this.elapsedMs = msg.elapsedMs || 0;
      this._renderFilesList();

      if (!this.analysis || this.analysis.municipalities.length === 0) {
        this._setMessage(dict.fpNoJapanMatch, "warn");
        this.els.resultSection.classList.add("hidden");
        this._updateApplyButton(0);
        return;
      }

      if (this.analysis.hasFwssData && !this.analysis.hasGpxCsvData) {
        this._setMessage(dict.fpFwssOnlyNote, "warn");
      } else if (this.analysis.hasFwssData && this.analysis.hasGpxCsvData) {
        this._setMessage(dict.fpFwssMixedNote, "warn");
      } else if (this.analysis.hasGpxCsvData && !this.analysis.hasTimestamps) {
        this._setMessage(dict.fpNoTimestampWarn, "warn");
      } else {
        this._setMessage("");
      }

      this._reclassifyAndRender();
    }
  }

  _translateError(code) {
    const { dict } = this.getAppContext();
    if (code === "CSV_NO_COORDS") return dict.fpErrCsvNoCoords;
    if (code === "CSV_EMPTY") return dict.fpErrCsvEmpty;
    if (code === "FWSS_INVALID_ZIP" || code === "FWSS_INVALID_TILE_PAYLOAD") {
      return dict.fpErrFwssInvalid;
    }
    if (code === "FWSS_NO_TILES") return dict.fpErrFwssNoTiles;
    return dict.fpErrGeneric.replace("{detail}", String(code || ""));
  }

  _showProgress(text, pct) {
    this.els.progressBox.classList.remove("hidden");
    this.els.progressText.textContent = text;
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    this.els.progressPct.textContent = `${clamped}%`;
    this.els.progressFill.style.width = `${clamped}%`;
  }

  _setMessage(text, kind = "warn") {
    if (!text) {
      this.els.messageBox.classList.add("hidden");
      this.els.messageBox.textContent = "";
      return;
    }
    this.els.messageBox.textContent = text;
    this.els.messageBox.classList.toggle("is-error", kind === "error");
    this.els.messageBox.classList.toggle("is-warn", kind !== "error");
    this.els.messageBox.classList.remove("hidden");
  }

  _renderFilesList() {
    const { dict } = this.getAppContext();
    const reportByName = new Map(this.fileReports.map((r) => [r.name, r]));

    const frag = document.createDocumentFragment();
    for (const f of this.files) {
      const rep = reportByName.get(f.name);
      const chip = document.createElement("div");
      chip.className = "fp-file-chip";

      const top = document.createElement("div");
      top.className = "fp-file-chip-top";
      const nameSpan = document.createElement("span");
      nameSpan.className = "fp-file-name";
      nameSpan.textContent = f.name;

      const metaSpan = document.createElement("span");
      metaSpan.className = "fp-file-size";
      metaSpan.textContent = rep
        ? `${rep.appHint} · ${formatFileSize(f.size)}`
        : formatFileSize(f.size);
      top.append(nameSpan, metaSpan);
      chip.appendChild(top);

      if (rep) {
        const sub = document.createElement("div");
        sub.className = "fp-file-chip-sub";
        if (rep.format === "fwss") {
          sub.textContent = dict.fpFileFwssSummary
            .replace("{total}", (rep.totalTiles || 0).toLocaleString())
            .replace("{jp}", (rep.japanTiles || 0).toLocaleString())
            .replace("{munis}", (rep.matchedMunis || 0).toLocaleString());
        } else {
          let subText = dict.fpFileSummary
            .replace("{total}", (rep.totalPoints || 0).toLocaleString())
            .replace("{jp}", (rep.japanPoints || 0).toLocaleString());
          if (rep.columnSummary) {
            if (rep.columnSummary.combined) {
              subText +=
                " · " +
                dict.fpFileColumnsCombined.replace("{coord}", rep.columnSummary.combined);
            } else {
              subText +=
                " · " +
                dict.fpFileColumns
                  .replace("{lat}", rep.columnSummary.lat)
                  .replace("{lon}", rep.columnSummary.lon);
            }
          }
          sub.textContent = subText;
        }
        chip.appendChild(sub);
      }

      frag.appendChild(chip);
    }
    this.els.filesList.replaceChildren(frag);
  }

  _reclassifyAndRender() {
    if (!this.analysis) return;
    this.classified = classifyMunicipalities(this.analysis, this.rules);
    this._renderPreview();
  }

  _getEffectiveItems() {
    if (!this.classified) return [];
    const out = [];
    for (const item of this.classified.items) {
      const effectiveLevel = this.overrides.has(item.id) ? this.overrides.get(item.id) : item.level;
      out.push({ ...item, effectiveLevel });
    }
    return out;
  }

  _formatReason(item) {
    const { dict, lang } = this.getAppContext();
    const hours = (item.totalSlowMin / 60).toFixed(1);
    const maxMin = formatDurationMin(item.maxDailySlowMin, lang);
    const totMin = formatDurationMin(item.totalSlowMin, lang);

    switch (item.reasonKey) {
      case "lived":
        return dict.fpReasonLived
          .replace("{nights}", String(item.nights))
          .replace("{days}", String(item.distinctDays))
          .replace("{hours}", hours);
      case "stayed":
        return dict.fpReasonStayed
          .replace("{nights}", String(item.nights))
          .replace("{hours}", hours);
      case "visited":
        return dict.fpReasonVisited.replace("{maxMin}", maxMin).replace("{totMin}", totMin);
      case "rested":
        return dict.fpReasonRested
          .replace("{maxMin}", maxMin)
          .replace("{days}", String(item.distinctDays));
      case "flight":
        return dict.fpReasonFlight.replace("{pts}", item.flightPoints.toLocaleString());
      case "fwss":
        return dict.fpReasonFwss.replace("{px}", (item.fwssPixels || 0).toLocaleString());
      case "noTimeHigh":
      case "noTimeMid":
      case "noTimeLow":
        return dict.fpReasonNoTime.replace("{pts}", item.groundPoints.toLocaleString());
      default:
        return dict.fpReasonPassed
          .replace("{visits}", String(Math.max(1, item.visits)))
          .replace("{pts}", item.groundPoints.toLocaleString());
    }
  }

  _renderPreview() {
    if (!this.classified || !this.analysis) return;
    const ctx = this.getAppContext();
    const { dict, muniById, prefByCode, muniName, prefName } = ctx;

    const allItems = this._getEffectiveItems();
    const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let activeCount = 0;
    let totalScore = 0;

    for (const it of allItems) {
      if (it.effectiveLevel > 0) {
        counts[it.effectiveLevel]++;
        activeCount++;
        totalScore += it.effectiveLevel;
      }
    }

    this.els.resultSection.classList.remove("hidden");

    const secStr = (this.elapsedMs / 1000).toFixed(2);
    let summary = dict.fpSummaryBar
      .replace("{count}", String(activeCount))
      .replace("{score}", String(totalScore))
      .replace("{sec}", secStr);
    if (this.rules.ignoreFlights && this.analysis.stats.flightPointsTotal > 0) {
      summary +=
        " " +
        dict.fpFlightFilteredNote.replace(
          "{count}",
          this.analysis.stats.flightPointsTotal.toLocaleString()
        );
    }
    this.els.summaryBanner.textContent = summary;

    // Tier filter chips
    const filterFrag = document.createDocumentFragment();
    const allChip = document.createElement("button");
    allChip.type = "button";
    allChip.className = `marked-tier-chip${this.previewTierFilter === null ? " active" : ""}`;
    allChip.textContent = `${dict.fpPreviewAll} (${activeCount})`;
    allChip.addEventListener("click", () => {
      this.previewTierFilter = null;
      this._renderPreview();
    });
    filterFrag.appendChild(allChip);

    for (const cfg of LEVELS) {
      if (cfg.level === 0) continue;
      const cnt = counts[cfg.level] || 0;
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `marked-tier-chip${this.previewTierFilter === cfg.level ? " active" : ""}`;
      chip.innerHTML = `<span class="legend-swatch" style="width:9px;height:9px;background:${cfg.color};border-color:${cfg.borderColor}"></span><span>${dict.levels[cfg.level].name} (${cnt})</span>`;
      chip.addEventListener("click", () => {
        this.previewTierFilter = this.previewTierFilter === cfg.level ? null : cfg.level;
        this._renderPreview();
      });
      filterFrag.appendChild(chip);
    }
    this.els.tierFilters.replaceChildren(filterFrag);

    // Filtered items sorted by effectiveLevel desc
    const visible = allItems
      .filter((it) => {
        if (this.previewTierFilter !== null) return it.effectiveLevel === this.previewTierFilter;
        return true;
      })
      .sort((a, b) => {
        if (b.effectiveLevel !== a.effectiveLevel) return b.effectiveLevel - a.effectiveLevel;
        if (b.nights !== a.nights) return b.nights - a.nights;
        return b.totalSlowMin - a.totalSlowMin;
      });

    const listFrag = document.createDocumentFragment();
    if (visible.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = dict.noResults;
      listFrag.appendChild(empty);
    } else {
      for (const it of visible) {
        const m = muniById.get(it.id);
        if (!m) continue;
        const p = prefByCode.get(m.pref);
        const row = document.createElement("div");
        row.className = `fp-preview-row${it.effectiveLevel === 0 ? " is-excluded" : ""}`;

        const info = document.createElement("div");
        info.className = "fp-preview-info";
        const titleDiv = document.createElement("div");
        titleDiv.className = "fp-preview-title";
        titleDiv.textContent = `${muniName(m)}${p ? ` · ${prefName(p)}` : ""}`;

        const reasonDiv = document.createElement("div");
        reasonDiv.className = "fp-preview-reason";
        reasonDiv.textContent = this._formatReason(it);
        info.append(titleDiv, reasonDiv);

        const btnGroup = document.createElement("div");
        btnGroup.className = "mini-level-group";
        for (let lvl = 5; lvl >= 0; lvl--) {
          const cfg = LEVEL_MAP[lvl];
          const b = document.createElement("button");
          b.type = "button";
          b.className = "mini-level-btn";
          if (it.effectiveLevel === lvl) {
            b.classList.add("active");
            b.style.background = cfg.color;
            b.style.color = cfg.textColor;
          }
          b.textContent = String(lvl);
          b.title = dict.levels[lvl].name;
          b.addEventListener("click", () => {
            this.overrides.set(it.id, lvl);
            this._renderPreview();
          });
          btnGroup.appendChild(b);
        }

        row.append(info, btnGroup);
        listFrag.appendChild(row);
      }
    }

    this.els.previewList.replaceChildren(listFrag);
    this._updateApplyButton(activeCount);
  }

  _updateApplyButton(count) {
    const { dict } = this.getAppContext();
    this.els.btnApply.textContent = dict.fpApplyBtn.replace("{count}", String(count));
    this.els.btnApply.disabled = count <= 0;
  }

  _applyToMap() {
    if (!this.classified) return;
    const allItems = this._getEffectiveItems();
    const levelsById = {};
    for (const it of allItems) {
      if (it.effectiveLevel >= 1 && it.effectiveLevel <= 5) {
        levelsById[it.id] = it.effectiveLevel;
      }
    }
    const mergeMode =
      this.els.mergeRadios.find((r) => r.checked)?.value || "higher";

    this.onApply({ levelsById, mergeMode });
    this.close();
  }
}
