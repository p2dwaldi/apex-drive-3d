import { TrackMode, StartMenuEntry } from "./hud";
import {
  APEX_I18N,
  ApexLang,
  GraphicsPreset,
  VEHICLE_STATS,
  loadSavedGfx,
  loadSavedLang,
  loadSavedVolume,
  saveGfx,
  saveLang,
  saveVolume,
} from "./apexI18n";
import { xboxGlyph } from "./apexGlyphs";

export type StartMenuTab = "play" | "tracks" | "garage" | "settings" | "controls";
const TAB_ORDER: StartMenuTab[] = ["play", "tracks", "garage", "settings", "controls"];
const LANG_ORDER: ApexLang[] = ["gsw", "de", "en"];
const GFX_ORDER: GraphicsPreset[] = ["high", "balanced", "performance"];
const MODE_ORDER: TrackMode[] = ["endless", "circuit", "stage"];

export interface StartMenuCallbacks {
  endlessEntries: StartMenuEntry[];
  circuitEntries: StartMenuEntry[];
  stageEntries: StartMenuEntry[];
  cars: string[];
  paints: string[];
  getWorld: () => number;
  setWorld: (worldIdx: number) => void;
  getTrackMode: () => TrackMode;
  setTrackMode: (mode: TrackMode) => void;
  getCar: () => number;
  setCar: (carIdx: number) => void;
  getPaint: () => number;
  setPaint: (paintIdx: number) => void;
  onStartDrive: (sel: { worldIdx: number; trackMode: TrackMode }) => void;
  onVolumeChange: (vol01: number) => void;
  onGraphicsChange: (preset: GraphicsPreset) => void;
  onRotateShowcase: (deltaRad: number) => void;
  onOpenStateChange: (open: boolean) => void;
  getAllowedCarIndices?: (worldIdx: number) => number[];
  getWorldLockBadge?: (worldIdx: number, lang: ApexLang) => string | null;
  getWorldLabel?: (worldIdx: number, lang: ApexLang, fallback: string) => string;
}

export class ProfiStartMenu {
  open = false;
  activeTab: StartMenuTab = "play";
  lang: ApexLang = loadSavedLang();
  volume = loadSavedVolume();
  gfx: GraphicsPreset = loadSavedGfx();

  private root: HTMLDivElement;
  private panel: HTMLElement;
  private dragZone: HTMLDivElement;
  private showcaseBadge: HTMLDivElement;
  private promptBar: HTMLDivElement;

  private menuTrackMode: TrackMode = "stage";
  private menuWorldIdx = 15;
  private rowCursor = 0;

  // Mouse drag state on right 3D showcase half
  private dragging = false;
  private lastDragX = 0;

  constructor(private cb: StartMenuCallbacks) {
    this.root = document.createElement("div");
    this.root.id = "apexSplitMenu";
    this.root.className = "apx-split-root";

    this.panel = document.createElement("aside");
    this.panel.className = "apx-glass-panel";

    this.dragZone = document.createElement("div");
    this.dragZone.className = "apx-showcase-zone";

    this.showcaseBadge = document.createElement("div");
    this.showcaseBadge.className = "apx-showcase-badge";

    this.promptBar = document.createElement("div");
    this.promptBar.className = "apx-prompt-bar";

    this.root.append(this.panel, this.dragZone, this.showcaseBadge, this.promptBar);
    document.body.appendChild(this.root);

    this.bindMouseEvents();

    // Apply persisted audio/graphics settings on startup
    this.cb.onVolumeChange(this.volume / 100);
    this.cb.onGraphicsChange(this.gfx);
  }

  private bindMouseEvents() {
    this.dragZone.addEventListener("pointerdown", (e) => {
      if (!this.open) return;
      this.dragging = true;
      this.lastDragX = e.clientX;
      this.dragZone.setPointerCapture?.(e.pointerId);
    });
    window.addEventListener("pointermove", (e) => {
      if (!this.dragging || !this.open) return;
      const dx = e.clientX - this.lastDragX;
      this.lastDragX = e.clientX;
      if (Math.abs(dx) > 0) this.cb.onRotateShowcase(-dx * 0.0085);
    });
    window.addEventListener("pointerup", () => {
      this.dragging = false;
    });

    this.panel.addEventListener("click", (e) => {
      const target = (e.target as HTMLElement)?.closest<HTMLElement>("[data-action]");
      if (!target) return;
      const act = target.dataset.action;
      if (act === "tab") {
        const tab = target.dataset.tab as StartMenuTab;
        if (TAB_ORDER.includes(tab)) this.setTab(tab);
      } else if (act === "launch") {
        this.launchRace();
      } else if (act === "mode") {
        const m = target.dataset.mode as TrackMode;
        if (MODE_ORDER.includes(m)) this.selectMode(m);
      } else if (act === "world") {
        const w = Number(target.dataset.world);
        if (Number.isFinite(w)) this.selectWorld(w);
      } else if (act === "car-step") {
        this.stepCar(Number(target.dataset.dir) || 1);
      } else if (act === "paint-step") {
        this.stepPaint(Number(target.dataset.dir) || 1);
      } else if (act === "lang") {
        const l = target.dataset.lang as ApexLang;
        if (LANG_ORDER.includes(l)) this.setLang(l);
      } else if (act === "vol-step") {
        this.stepVolume(Number(target.dataset.dir) || 1);
      } else if (act === "gfx") {
        const g = target.dataset.gfx as GraphicsPreset;
        if (GFX_ORDER.includes(g)) this.setGfx(g);
      }
    });
  }

  private entriesFor(mode: TrackMode): StartMenuEntry[] {
    if (mode === "endless") return this.cb.endlessEntries;
    if (mode === "circuit") return this.cb.circuitEntries;
    return this.cb.stageEntries;
  }

  syncFromGame() {
    this.menuTrackMode = this.cb.getTrackMode();
    const list = this.entriesFor(this.menuTrackMode);
    const cur = this.cb.getWorld();
    if (list.some((e) => e.worldIdx === cur)) this.menuWorldIdx = cur;
    else this.menuWorldIdx = list[0]?.worldIdx ?? cur;
  }

  openMenu(tab?: StartMenuTab) {
    this.open = true;
    if (tab && TAB_ORDER.includes(tab)) this.activeTab = tab;
    this.syncFromGame();
    this.rowCursor = 0;
    this.root.classList.add("open");
    this.cb.onOpenStateChange(true);
    this.render();
  }

  closeMenu() {
    this.open = false;
    this.dragging = false;
    this.root.classList.remove("open");
    this.cb.onOpenStateChange(false);
  }

  toggleMenu() {
    if (this.open) this.closeMenu();
    else this.openMenu();
  }

  setTab(tab: StartMenuTab) {
    this.activeTab = tab;
    this.rowCursor = 0;
    if (this.open) this.render();
  }

  cycleTab(dir: -1 | 1) {
    const idx = TAB_ORDER.indexOf(this.activeTab);
    this.activeTab = TAB_ORDER[(idx + dir + TAB_ORDER.length) % TAB_ORDER.length];
    this.rowCursor = 0;
    this.render();
  }

  setLang(lang: ApexLang) {
    this.lang = lang;
    saveLang(lang);
    this.render();
  }

  setGfx(preset: GraphicsPreset) {
    this.gfx = preset;
    saveGfx(preset);
    this.cb.onGraphicsChange(preset);
    this.render();
  }

  stepVolume(dir: number) {
    this.volume = Math.max(0, Math.min(100, this.volume + dir * 10));
    saveVolume(this.volume);
    this.cb.onVolumeChange(this.volume / 100);
    this.render();
  }

  selectMode(mode: TrackMode) {
    this.menuTrackMode = mode;
    this.cb.setTrackMode(mode);
    const list = this.entriesFor(mode);
    if (list.length > 0 && !list.some((e) => e.worldIdx === this.menuWorldIdx)) {
      this.menuWorldIdx = list[0].worldIdx;
    }
    if (this.cb.getWorld() !== this.menuWorldIdx) {
      this.cb.setWorld(this.menuWorldIdx);
    }
    this.render();
  }

  private allowedCarsFor(worldIdx: number): number[] {
    const custom = this.cb.getAllowedCarIndices?.(worldIdx);
    if (custom && custom.length > 0) return custom;
    return this.cb.cars.map((_, i) => i);
  }

  private enforceAllowedCar(worldIdx: number) {
    const allowed = this.allowedCarsFor(worldIdx);
    const cur = this.cb.getCar();
    if (!allowed.includes(cur)) {
      this.cb.setCar(allowed[0]);
    }
  }

  selectWorld(worldIdx: number) {
    this.menuWorldIdx = worldIdx;
    if (this.cb.getWorld() !== worldIdx) {
      this.cb.setWorld(worldIdx);
    }
    this.enforceAllowedCar(worldIdx);
    this.render();
  }

  stepCar(dir: number) {
    const allowed = this.allowedCarsFor(this.menuWorldIdx);
    const cur = this.cb.getCar();
    const pos = Math.max(0, allowed.indexOf(cur));
    const next = allowed[(pos + dir + allowed.length) % allowed.length];
    this.cb.setCar(next);
    this.render();
  }

  stepPaint(dir: number) {
    const n = this.cb.paints.length;
    const next = (this.cb.getPaint() + dir + n) % n;
    this.cb.setPaint(next);
    this.render();
  }

  getLaunchSelection(): { worldIdx: number; trackMode: TrackMode } {
    return { worldIdx: this.menuWorldIdx, trackMode: this.menuTrackMode };
  }

  launchRace() {
    const sel = this.getLaunchSelection();
    this.cb.setTrackMode(sel.trackMode);
    this.closeMenu();
    this.cb.onStartDrive(sel);
  }

  refresh() {
    if (this.open) this.render();
  }

  /**
   * 100% blind controller & keyboard navigation:
   * - LB / RB (or [ / ] / 1-5): switch between the 5 sections
   * - L-Stick / D-Pad Up/Down: move row cursor
   * - L-Stick / D-Pad Left/Right: change active row value (Mode, World, Car, Paint, Language, Volume, Graphics)
   * - A / Enter: confirm / launch race
   * - B / Esc: return to Play tab (or close menu if already on Play)
   */
  navigate(
    up: boolean,
    down: boolean,
    left: boolean,
    right: boolean,
    confirm: boolean,
    back: boolean,
    tabPrev: boolean,
    tabNext: boolean,
  ) {
    if (!this.open) return;

    if (tabPrev) { this.cycleTab(-1); return; }
    if (tabNext) { this.cycleTab(1); return; }

    if (back) {
      if (this.activeTab !== "play") {
        this.setTab("play");
      } else {
        this.launchRace();
      }
      return;
    }

    const dir = (right ? 1 : 0) - (left ? 1 : 0);

    if (this.activeTab === "play") {
      const maxRows = 4; // 0: Launch, 1: Mode, 2: World, 3: Car
      if (up) this.rowCursor = (this.rowCursor + maxRows - 1) % maxRows;
      if (down) this.rowCursor = (this.rowCursor + 1) % maxRows;
      if (confirm) {
        this.launchRace();
        return;
      }
      if (dir !== 0) {
        if (this.rowCursor === 1) {
          const mi = MODE_ORDER.indexOf(this.menuTrackMode);
          this.selectMode(MODE_ORDER[(mi + dir + MODE_ORDER.length) % MODE_ORDER.length]);
          return;
        } else if (this.rowCursor === 2) {
          const list = this.entriesFor(this.menuTrackMode);
          const cur = Math.max(0, list.findIndex((e) => e.worldIdx === this.menuWorldIdx));
          this.selectWorld(list[(cur + dir + list.length) % list.length].worldIdx);
          return;
        } else if (this.rowCursor === 3) {
          this.stepCar(dir);
          return;
        }
      }
      if (up || down) this.render();
      return;
    }

    if (this.activeTab === "tracks") {
      const list = this.entriesFor(this.menuTrackMode);
      // Row 0 = Mode filter bar, Rows 1..list.length = worlds
      const total = list.length + 1;
      if (up) this.rowCursor = (this.rowCursor + total - 1) % total;
      if (down) this.rowCursor = (this.rowCursor + 1) % total;

      if (this.rowCursor === 0 && dir !== 0) {
        const mi = MODE_ORDER.indexOf(this.menuTrackMode);
        this.selectMode(MODE_ORDER[(mi + dir + MODE_ORDER.length) % MODE_ORDER.length]);
        return;
      }
      if (this.rowCursor > 0) {
        const entry = list[this.rowCursor - 1];
        if (entry && (up || down)) {
          this.selectWorld(entry.worldIdx);
          return;
        }
        if (entry && confirm) {
          this.selectWorld(entry.worldIdx);
          this.launchRace();
          return;
        }
      } else if (confirm) {
        this.launchRace();
        return;
      }
      if (up || down) this.render();
      return;
    }

    if (this.activeTab === "garage") {
      const maxRows = 2; // 0: Vehicle, 1: Paint
      if (up) this.rowCursor = (this.rowCursor + maxRows - 1) % maxRows;
      if (down) this.rowCursor = (this.rowCursor + 1) % maxRows;
      if (dir !== 0) {
        if (this.rowCursor === 0) this.stepCar(dir);
        else this.stepPaint(dir);
        return;
      }
      if (confirm) {
        this.launchRace();
        return;
      }
      if (up || down) this.render();
      return;
    }

    if (this.activeTab === "settings") {
      const maxRows = 3; // 0: Language, 1: Volume, 2: Graphics
      if (up) this.rowCursor = (this.rowCursor + maxRows - 1) % maxRows;
      if (down) this.rowCursor = (this.rowCursor + 1) % maxRows;
      if (dir !== 0) {
        if (this.rowCursor === 0) {
          const li = LANG_ORDER.indexOf(this.lang);
          this.setLang(LANG_ORDER[(li + dir + LANG_ORDER.length) % LANG_ORDER.length]);
          return;
        } else if (this.rowCursor === 1) {
          this.stepVolume(dir);
          return;
        } else if (this.rowCursor === 2) {
          const gi = GFX_ORDER.indexOf(this.gfx);
          this.setGfx(GFX_ORDER[(gi + dir + GFX_ORDER.length) % GFX_ORDER.length]);
          return;
        }
      }
      if (confirm) {
        if (this.rowCursor === 0) {
          const li = LANG_ORDER.indexOf(this.lang);
          this.setLang(LANG_ORDER[(li + 1) % LANG_ORDER.length]);
        } else if (this.rowCursor === 2) {
          const gi = GFX_ORDER.indexOf(this.gfx);
          this.setGfx(GFX_ORDER[(gi + 1) % GFX_ORDER.length]);
        }
        return;
      }
      if (up || down) this.render();
      return;
    }

    if (this.activeTab === "controls") {
      if (confirm) this.launchRace();
    }
  }

  private render() {
    const t = APEX_I18N[this.lang];
    const carIdx = this.cb.getCar();
    const paintIdx = this.cb.getPaint();
    const carName = this.cb.cars[carIdx] ?? "Apex Coupe";
    const paintName = this.cb.paints[paintIdx] ?? "Silver";
    const stats = VEHICLE_STATS[carIdx] ?? VEHICLE_STATS[0];
    const list = this.entriesFor(this.menuTrackMode);
    const activeWorldEntry = list.find((e) => e.worldIdx === this.menuWorldIdx) ?? list[0];
    const rawWorldLabel = activeWorldEntry?.label ?? "Schweiz";
    const worldLabel = this.cb.getWorldLabel?.(this.menuWorldIdx, this.lang, rawWorldLabel) ?? rawWorldLabel;
    const lockBadge = this.cb.getWorldLockBadge?.(this.menuWorldIdx, this.lang) ?? null;
    const allowedCars = this.allowedCarsFor(this.menuWorldIdx);
    const allowedPos = Math.max(0, allowedCars.indexOf(carIdx));

    const tabsHtml = TAB_ORDER.map((id) => {
      const label = t.tabs[id];
      const active = id === this.activeTab ? " active" : "";
      return `<button type="button" class="apx-tab${active}" data-action="tab" data-tab="${id}">${label}</button>`;
    }).join("");

    let bodyHtml = "";

    if (this.activeTab === "play") {
      bodyHtml = `
        <div class="apx-section apx-play">
          <button type="button" class="apx-launch-btn${this.rowCursor === 0 ? " sel" : ""}" data-action="launch">
            ${xboxGlyph("A")}
            <span>${t.play.launchBtn}</span>
          </button>
          <div class="apx-summary-list">
            <div class="apx-row${this.rowCursor === 1 ? " sel" : ""}">
              <span class="apx-k">${t.play.activeMode}</span>
              <span class="apx-v">&lt; ${t.modes[this.menuTrackMode]} &gt;</span>
            </div>
            <div class="apx-row${this.rowCursor === 2 ? " sel" : ""}">
              <span class="apx-k">${t.play.activeWorld}</span>
              <span class="apx-v">&lt; ${worldLabel} &gt;</span>
            </div>
            <div class="apx-row${this.rowCursor === 3 ? " sel" : ""}">
              <span class="apx-k">${t.play.activeCar}</span>
              <span class="apx-v">&lt; ${carName} &gt;${lockBadge ? ` <span style="display:inline-block;margin-left:6px;padding:1px 7px;border-radius:999px;background:rgba(255,106,24,0.22);border:1px solid rgba(255,138,58,0.65);color:#ffd4a8;font-size:10px;font-weight:700;letter-spacing:.04em">${lockBadge}</span>` : ""}</span>
            </div>
            <div class="apx-row apx-row-static">
              <span class="apx-k">${t.play.activePaint}</span>
              <span class="apx-v">${paintName}</span>
            </div>
          </div>
          <div class="apx-quick-tip">${t.play.quickTip}</div>
        </div>
      `;
    } else if (this.activeTab === "tracks") {
      const modePills = MODE_ORDER.map((m) => {
        const cls = m === this.menuTrackMode ? "apx-pill active" : "apx-pill";
        return `<button type="button" class="${cls}" data-action="mode" data-mode="${m}">${t.modes[m]}</button>`;
      }).join("");

      const worldRows = list.map((e, i) => {
        const isCur = e.worldIdx === this.menuWorldIdx;
        const isSel = this.rowCursor === i + 1;
        return `<button type="button" class="apx-world-item${isCur ? " current" : ""}${isSel ? " sel" : ""}" data-action="world" data-world="${e.worldIdx}">
          <span class="apx-world-idx">${String(i + 1).padStart(2, "0")}</span>
          <span class="apx-world-name">${this.cb.getWorldLabel?.(e.worldIdx, this.lang, e.label) ?? e.label}</span>
          ${isCur ? '<span class="apx-dot"></span>' : ""}
        </button>`;
      }).join("");

      bodyHtml = `
        <div class="apx-section apx-tracks">
          <div class="apx-mode-bar${this.rowCursor === 0 ? " sel" : ""}">${modePills}</div>
          <div class="apx-world-list">${worldRows}</div>
        </div>
      `;
    } else if (this.activeTab === "garage") {
      const speedPct = Math.min(100, Math.round((stats.topSpeedKmh / 420) * 100));
      const statBars: [string, string, number, string][] = [
        [t.garage.statSpeed, `${stats.topSpeedKmh} km/h`, speedPct, "#ffd27a"],
        [t.garage.statAccel, `${stats.accel} / 100`, stats.accel, "#5ce1e6"],
        [t.garage.statHandling, `${stats.handling} / 100`, stats.handling, "#4ade80"],
        [t.garage.statNitrous, `${stats.nitrous} / 100`, stats.nitrous, "#a78bfa"],
        [t.garage.statClass, stats.classLabel[this.lang], stats.classTier, "#f97316"],
      ];
      const barsHtml = statBars.map(([label, valTxt, pct, col]) => `
        <div class="apx-stat">
          <div class="apx-stat-head">
            <span class="apx-stat-label">${label}</span>
            <span class="apx-stat-val">${valTxt}</span>
          </div>
          <div class="apx-bar-track">
            <div class="apx-bar-fill" style="width:${pct}%;background:${col}"></div>
          </div>
        </div>
      `).join("");

      bodyHtml = `
        <div class="apx-section apx-garage">
          <div class="apx-row${this.rowCursor === 0 ? " sel" : ""}">
            <span class="apx-k">${t.garage.vehicle} (${allowedPos + 1}/${allowedCars.length})${lockBadge ? ` · ${lockBadge}` : ""}</span>
            <span class="apx-stepper">
              <button type="button" class="apx-step-btn" data-action="car-step" data-dir="-1">&lt;</button>
              <span class="apx-v">${carName}</span>
              <button type="button" class="apx-step-btn" data-action="car-step" data-dir="1">&gt;</button>
            </span>
          </div>
          <div class="apx-row${this.rowCursor === 1 ? " sel" : ""}">
            <span class="apx-k">${t.garage.paint}</span>
            <span class="apx-stepper">
              <button type="button" class="apx-step-btn" data-action="paint-step" data-dir="-1">&lt;</button>
              <span class="apx-v">${paintName}</span>
              <button type="button" class="apx-step-btn" data-action="paint-step" data-dir="1">&gt;</button>
            </span>
          </div>
          <div class="apx-stats-box">${barsHtml}</div>
        </div>
      `;
    } else if (this.activeTab === "settings") {
      const langPills = LANG_ORDER.map((l) => {
        const active = l === this.lang ? " active" : "";
        return `<button type="button" class="apx-pill${active}" data-action="lang" data-lang="${l}">${l.toUpperCase()}</button>`;
      }).join("");
      const gfxPills = GFX_ORDER.map((g) => {
        const active = g === this.gfx ? " active" : "";
        return `<button type="button" class="apx-pill${active}" data-action="gfx" data-gfx="${g}">${t.settings.gfxNames[g]}</button>`;
      }).join("");

      bodyHtml = `
        <div class="apx-section apx-settings">
          <div class="apx-row${this.rowCursor === 0 ? " sel" : ""}">
            <span class="apx-k">${t.settings.language}</span>
            <span class="apx-pill-group">${langPills}</span>
          </div>
          <div class="apx-row${this.rowCursor === 1 ? " sel" : ""}">
            <span class="apx-k">${t.settings.volume}</span>
            <span class="apx-stepper">
              <button type="button" class="apx-step-btn" data-action="vol-step" data-dir="-1">-</button>
              <span class="apx-v">${this.volume} %</span>
              <button type="button" class="apx-step-btn" data-action="vol-step" data-dir="1">+</button>
            </span>
          </div>
          <div class="apx-row apx-row-col${this.rowCursor === 2 ? " sel" : ""}">
            <span class="apx-k">${t.settings.graphics}</span>
            <span class="apx-pill-group">${gfxPills}</span>
          </div>
          <div class="apx-quick-tip">${t.settings.langName[this.lang]} · ${t.settings.savedNote}</div>
        </div>
      `;
    } else if (this.activeTab === "controls") {
      const rowsHtml = t.controls.rows.map(([glyph, label, kb]) => `
        <div class="apx-ctrl-row">
          <span class="apx-ctrl-glyph">${xboxGlyph(glyph)}</span>
          <span class="apx-ctrl-label">${label}</span>
          <span class="apx-ctrl-kb">${kb}</span>
        </div>
      `).join("");
      bodyHtml = `
        <div class="apx-section apx-controls">
          <div class="apx-ctrl-head">${t.controls.heading}</div>
          <div class="apx-ctrl-grid">${rowsHtml}</div>
        </div>
      `;
    }

    this.panel.innerHTML = `
      <header class="apx-header">
        <div class="apx-brand">
          <div class="apx-title">${t.title}</div>
          <div class="apx-sub">${t.subtitle}</div>
        </div>
        <div class="apx-lang-badge">${this.lang.toUpperCase()}</div>
      </header>
      <nav class="apx-tabs">${tabsHtml}</nav>
      <div class="apx-body">${bodyHtml}</div>
    `;

    this.showcaseBadge.innerHTML = `
      <div class="apx-sc-car">${carName}${lockBadge ? ` <span style="display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;background:rgba(255,98,16,0.85);color:#fff;font-size:11px;font-weight:800;vertical-align:middle">${lockBadge}</span>` : ""}</div>
      <div class="apx-sc-meta">${stats.classLabel[this.lang]} &middot; ${stats.topSpeedKmh} km/h</div>
      <div class="apx-sc-hint">${xboxGlyph("RSTICK")} <span>${t.garage.showcaseHint}</span></div>
    `;

    this.promptBar.innerHTML = `
      <span class="apx-prompt">${xboxGlyph("LSTICK")} <span>${t.prompts.nav}</span></span>
      <span class="apx-prompt">${xboxGlyph("LBRB")} <span>${t.prompts.tabs}</span></span>
      <span class="apx-prompt">${xboxGlyph("RSTICK")} <span>${t.prompts.rotate}</span></span>
      <span class="apx-prompt">${xboxGlyph("A")} <span>${t.prompts.confirm}</span></span>
      <span class="apx-prompt">${xboxGlyph("B")} <span>${t.prompts.back}</span></span>
    `;
  }
}
