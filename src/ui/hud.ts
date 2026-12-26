import { StageHudState, formatStageTime } from "../world/stageRaceManager";

export type TrackMode = "endless" | "circuit" | "stage";

export interface StartMenuEntry {
  worldIdx: number;
  label: string;
}

export interface GmActions {
  worlds: string[];
  cars: string[];
  moods: string[];
  paints: string[];
  teleports: string[];
  scales: number[];
  endlessEntries: StartMenuEntry[];
  circuitEntries: StartMenuEntry[];
  stageEntries: StartMenuEntry[];
  getTrackMode: () => TrackMode;
  setTrackMode: (m: TrackMode) => void;
  getWorld: () => number;
  setWorld: (i: number) => void;
  getCar: () => number;
  setCar: (i: number) => void;
  getMood: () => number;
  setMood: (i: number) => void;
  getPaint: () => number;
  setPaint: (i: number) => void;
  teleport: (i: number) => void;
  getScale: () => number;
  setScale: (i: number) => void;
  getTelemetry: () => boolean;
  setTelemetry: (v: boolean) => void;
  onStartDrive: () => void;
}

function fmtTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec - Math.floor(sec)) * 100);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

export class Hud {
  root: HTMLDivElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  gm: HTMLDivElement;
  startEl: HTMLDivElement;
  lapEl: HTMLDivElement;
  arenaEl: HTMLDivElement;
  stagePillEl: HTMLDivElement;
  stageCountdownEl: HTMLDivElement;
  stageToastEl: HTMLDivElement;
  stageFinishEl: HTMLDivElement;
  gmOpen = false;
  startOpen = false;
  stageFinishOpen = false;
  sel = 0;
  startSel = 0;
  rows = ["Welt", "Fahrzeug", "Stimmung", "Lackfarbe", "Teleport", "UI-Skalierung", "Telemetrie"];
  tpIndex = 0;
  scale = 1;
  private lastSpeed = -1;
  private lastGear = "";
  private lastVtec: boolean | null = null;
  private powerLabel = "VTEC";
  private bannerTimer = 0;

  constructor(private actions: GmActions) {
    this.root = document.createElement("div");
    this.root.id = "hud";
    this.root.innerHTML = `
      <div class="hud-scale" id="hudScale">
        <div id="lapTimer"></div>
        <div id="arenaBadge"></div>
        <div id="stagePill"></div>
        <div id="stageCountdown"></div>
        <div id="stageToast"></div>
        <div id="telemetry"></div>
        <div id="banner"></div>
        <div id="cluster">
          <canvas id="tacho" width="600" height="600"></canvas>
          <div id="vtec">VTEC</div>
          <div id="speed"><div class="num">0</div><div class="unit">KM/H</div></div>
          <div id="gear">1</div>
          <div id="n2oBar" aria-hidden="true"><div id="n2oFill"></div></div>
        </div>
        <div id="badges"><div id="drift">DRIFT 0&deg;</div></div>
      </div>`;
    document.body.appendChild(this.root);
    this.canvas = this.root.querySelector("#tacho") as HTMLCanvasElement;
    this.ctx = this.canvas.getContext("2d")!;
    this.lapEl = this.root.querySelector("#lapTimer") as HTMLDivElement;
    this.arenaEl = this.root.querySelector("#arenaBadge") as HTMLDivElement;
    this.stagePillEl = this.root.querySelector("#stagePill") as HTMLDivElement;
    this.stageCountdownEl = this.root.querySelector("#stageCountdown") as HTMLDivElement;
    this.stageToastEl = this.root.querySelector("#stageToast") as HTMLDivElement;

    this.gm = document.createElement("div");
    this.gm.id = "gm";
    document.body.appendChild(this.gm);

    this.startEl = document.createElement("div");
    this.startEl.id = "startMenu";
    document.body.appendChild(this.startEl);

    this.stageFinishEl = document.createElement("div");
    this.stageFinishEl.id = "stageFinish";
    document.body.appendChild(this.stageFinishEl);
  }

  get anyMenuOpen() { return this.gmOpen || this.startOpen || this.stageFinishOpen; }

  setScale(s: number) {
    this.scale = s;
    const el = this.root.querySelector("#hudScale") as HTMLDivElement;
    el.style.transform = `scale(${s})`;
    el.style.transformOrigin = "center center";
    this.gm.style.scale = String(s);
    this.startEl.style.scale = String(s);
  }

  setPowerBadge(label: string) {
    this.powerLabel = label;
    this.lastVtec = null;
    const el = this.root.querySelector("#vtec") as HTMLDivElement | null;
    if (el) el.textContent = label;
  }

  banner(text: string) {
    const b = this.root.querySelector("#banner") as HTMLDivElement;
    b.textContent = text;
    b.style.opacity = "1";
    this.bannerTimer = 2.2;
  }

  openStartMenu() {
    this.gmOpen = false;
    this.gm.style.display = "none";
    this.startOpen = true;
    this.startEl.style.display = "block";
    this.root.classList.add("menu-open");
    this.syncMenuSelectionFromGame();
    this.renderStartMenu();
  }

  closeStartMenu() {
    this.startOpen = false;
    this.startEl.style.display = "none";
    this.root.classList.remove("menu-open");
  }

  toggleStartMenu() {
    if (this.startOpen) this.closeStartMenu();
    else this.openStartMenu();
  }

  /** Explicit menu selection so the label and the launched world cannot diverge. */
  private menuWorldIdx: number | null = null;
  private menuTrackMode: TrackMode | null = null;

  private entriesFor(mode: TrackMode): StartMenuEntry[] {
    const a = this.actions;
    return mode === "endless" ? a.endlessEntries : mode === "circuit" ? a.circuitEntries : a.stageEntries;
  }

  private syncMenuSelectionFromGame() {
    this.menuTrackMode = this.actions.getTrackMode();
    const list = this.entriesFor(this.menuTrackMode);
    const current = this.actions.getWorld();
    if (list.some((e) => e.worldIdx === current)) this.menuWorldIdx = current;
    else this.menuWorldIdx = list[0]?.worldIdx ?? current;
  }

  /** World + mode that LOSFAHREN must launch, even if the preview switch is still settling. */
  getMenuLaunchSelection(): { worldIdx: number; trackMode: TrackMode } {
    if (this.menuWorldIdx === null || this.menuTrackMode === null) this.syncMenuSelectionFromGame();
    return { worldIdx: this.menuWorldIdx ?? this.actions.getWorld(), trackMode: this.menuTrackMode ?? this.actions.getTrackMode() };
  }

  startNav(up: boolean, down: boolean, left: boolean, right: boolean, confirm: boolean, back: boolean) {
    if (!this.startOpen) return;
    if (this.menuWorldIdx === null || this.menuTrackMode === null) this.syncMenuSelectionFromGame();
    if (back) {
      this.closeStartMenu();
      this.actions.onStartDrive();
      return;
    }
    const rowsCount = 4;
    if (up) this.startSel = (this.startSel + rowsCount - 1) % rowsCount;
    if (down) this.startSel = (this.startSel + 1) % rowsCount;
    const dir = (right ? 1 : 0) - (left ? 1 : 0);
    const a = this.actions;
    const modesOrder: TrackMode[] = ["endless", "circuit", "stage"];

    // A / Enter always starts the currently shown track. Left/Right changes the highlighted value.
    // Previously confirm on the Strecke row stepped to the next track, and the last entry wrapped
    // onto GT7 Stunt & Destruction Arena, so pressing A after picking a level launched the arena.
    if (confirm) {
      const sel = this.getMenuLaunchSelection();
      a.setTrackMode(sel.trackMode);
      if (a.getWorld() !== sel.worldIdx) a.setWorld(sel.worldIdx);
      this.closeStartMenu();
      a.onStartDrive();
      return;
    }

    if (dir !== 0 && this.startSel === 0) {
      const mode = this.menuTrackMode ?? a.getTrackMode();
      const curIdx = modesOrder.indexOf(mode);
      const nextMode = modesOrder[(curIdx + dir + modesOrder.length) % modesOrder.length];
      this.menuTrackMode = nextMode;
      a.setTrackMode(nextMode);
      const nextList = this.entriesFor(nextMode);
      if (nextList.length > 0 && !nextList.some((e) => e.worldIdx === this.menuWorldIdx)) {
        this.menuWorldIdx = nextList[0].worldIdx;
      }
      if (this.menuWorldIdx !== null && a.getWorld() !== this.menuWorldIdx) a.setWorld(this.menuWorldIdx);
    } else if (dir !== 0 && this.startSel === 1) {
      const mode = this.menuTrackMode ?? a.getTrackMode();
      const list = this.entriesFor(mode);
      if (list.length > 0) {
        const found = list.findIndex((e) => e.worldIdx === this.menuWorldIdx);
        const curPos = found >= 0 ? found : 0;
        const nextEntry = list[(curPos + dir + list.length) % list.length];
        this.menuWorldIdx = nextEntry.worldIdx;
        a.setWorld(nextEntry.worldIdx);
      }
    } else if (dir !== 0 && this.startSel === 2) {
      a.setCar((a.getCar() + dir + a.cars.length) % a.cars.length);
    }

    if (up || down || dir !== 0) this.renderStartMenu();
  }

  refreshStartMenu() {
    if (this.startOpen) this.renderStartMenu();
  }

  private renderStartMenu() {
    const a = this.actions;
    if (this.menuWorldIdx === null || this.menuTrackMode === null) this.syncMenuSelectionFromGame();
    const mode = this.menuTrackMode ?? a.getTrackMode();
    const modeLabel =
      mode === "endless" ? "Unendliche Strecken" :
      mode === "circuit" ? "Rundstrecken mit Ziel" :
      "Etappen · Start → Ziel";
    const list = this.entriesFor(mode);
    const entry = list.find((e) => e.worldIdx === this.menuWorldIdx) ?? list.find((e) => e.worldIdx === a.getWorld()) ?? list[0];
    const carIdx = a.getCar();
    const carLabel = a.cars[carIdx];
    this.startEl.innerHTML = `
      <h1>APEX DRIVE</h1>
      <div class="sub">LIVE-GARAGE &amp; STRECKENWAHL</div>
      <div class="gm-row${this.startSel === 0 ? " sel" : ""}"><span>Modus</span><span class="val">&lsaquo; ${modeLabel} &rsaquo;</span></div>
      <div class="gm-row${this.startSel === 1 ? " sel" : ""}"><span>Strecke</span><span class="val">&lsaquo; ${entry.label} &rsaquo;</span></div>
      <div class="gm-row${this.startSel === 2 ? " sel" : ""}"><span>Fahrzeug <em class="idx">${carIdx + 1}/${a.cars.length}</em></span><span class="val">&lsaquo; ${carLabel} &rsaquo;</span></div>
      <div class="gm-row cta${this.startSel === 3 ? " sel" : ""}">LOSFAHREN</div>
      <div class="hint">[D-Pad / Pfeile] Waehlen &nbsp;&middot;&nbsp; [A / Enter] Starten &nbsp;&middot;&nbsp; [Start / Tab] Menue</div>
    `;
  }

  toggleGm() {
    if (this.startOpen) this.closeStartMenu();
    this.gmOpen = !this.gmOpen;
    this.gm.style.display = this.gmOpen ? "block" : "none";
    if (this.gmOpen) this.renderGm();
  }
  closeGm() { this.gmOpen = false; this.gm.style.display = "none"; }

  gmNav(up: boolean, down: boolean, left: boolean, right: boolean, confirm: boolean, back: boolean) {
    if (!this.gmOpen) return;
    if (back) { this.closeGm(); return; }
    if (up) this.sel = (this.sel + this.rows.length - 1) % this.rows.length;
    if (down) this.sel = (this.sel + 1) % this.rows.length;
    const dir = (right || confirm ? 1 : 0) - (left ? 1 : 0);
    const a = this.actions;
    if (dir !== 0) {
      if (this.sel === 0) a.setWorld((a.getWorld() + dir + a.worlds.length) % a.worlds.length);
      if (this.sel === 1) a.setCar((a.getCar() + dir + a.cars.length) % a.cars.length);
      if (this.sel === 2) a.setMood((a.getMood() + dir + a.moods.length) % a.moods.length);
      if (this.sel === 3) a.setPaint((a.getPaint() + dir + a.paints.length) % a.paints.length);
      if (this.sel === 4) { this.tpIndex = (this.tpIndex + dir + a.teleports.length) % a.teleports.length; if (confirm || right || left) a.teleport(this.tpIndex); }
      if (this.sel === 5) a.setScale((a.getScale() + dir + a.scales.length) % a.scales.length);
      if (this.sel === 6) a.setTelemetry(!a.getTelemetry());
    }
    if (up || down || dir !== 0) this.renderGm();
  }

  private renderGm() {
    const a = this.actions;
    const vals = [a.worlds[a.getWorld()], a.cars[a.getCar()], a.moods[a.getMood()], a.paints[a.getPaint()], a.teleports[this.tpIndex], `${Math.round(a.scales[a.getScale()] * 100)} %`, a.getTelemetry() ? "Ein" : "Aus"];
    let html = "<h1>GM-MENUE</h1>";
    this.rows.forEach((r, i) => { html += `<div class="gm-row${i === this.sel ? " sel" : ""}"><span>${r}</span><span class="val">&lsaquo; ${vals[i]} &rsaquo;</span></div>`; });
    html += `<div class="hint">[Hoch/Runter] Waehlen &nbsp; [Links/Rechts] Aendern &nbsp; [B] Schliessen</div>`;
    this.gm.innerHTML = html;
  }

  updateStage(st: StageHudState, menuOpen: boolean) {
    const show = st.active && !menuOpen;
    this.stagePillEl.style.display = show ? "block" : "none";
    if (show) {
      this.stagePillEl.textContent = `ETAPPE · ${st.progressKm.toFixed(1)} / ${st.totalKm.toFixed(1)} km · ${formatStageTime(st.elapsedSec)}`;
    }
    const showCd = show && st.countdownLabel.length > 0;
    this.stageCountdownEl.style.display = showCd ? "block" : "none";
    if (showCd) {
      this.stageCountdownEl.textContent = st.countdownLabel;
      this.stageCountdownEl.classList.toggle("go", st.countdownLabel === "GO!");
    }
    this.stageToastEl.style.opacity = show && st.toastAlpha > 0.01 ? String(st.toastAlpha) : "0";
    if (st.toastText) this.stageToastEl.textContent = st.toastText;

    const showFin = show && st.phase === "finished";
    if (showFin !== this.stageFinishOpen) {
      this.stageFinishOpen = showFin;
      this.stageFinishEl.style.display = showFin ? "block" : "none";
      if (showFin) {
        const s1 = st.sectorSplits[0] !== null ? formatStageTime(st.sectorSplits[0]) : "--:--.--";
        const s2 = st.sectorSplits[1] !== null ? formatStageTime(st.sectorSplits[1]) : "--:--.--";
        const s3 = st.sectorSplits[2] !== null ? formatStageTime(st.sectorSplits[2]) : "--:--.--";
        this.stageFinishEl.innerHTML = `
          <h1>ZIEL ERREICHT</h1>
          <div class="sub">${st.stageName.toUpperCase()}</div>
          <div class="gm-row sel"><span>Gesamtzeit</span><span class="val">${formatStageTime(st.elapsedSec)}</span></div>
          <div class="gm-row"><span>Sektor 1 (25 %)</span><span class="val">${s1}</span></div>
          <div class="gm-row"><span>Sektor 2 (50 %)</span><span class="val">${s2}</span></div>
          <div class="gm-row"><span>Sektor 3 (75 %)</span><span class="val">${s3}</span></div>
          <div class="gm-row"><span>Hoechstgeschwindigkeit</span><span class="val">${Math.round(st.topSpeedKmh)} km/h</span></div>
          <div class="hint">[A / Enter] Neu starten &nbsp;&middot;&nbsp; [B / Esc] Startmenue</div>
        `;
      }
    }
  }

  updateArena(visible: boolean, ko: number, smashed: number, total: number) {
    this.arenaEl.style.display = visible ? "block" : "none";
    if (!visible) return;
    this.arenaEl.textContent = `KO: ${ko} · DESTRUCTION: ${smashed}/${total}`;
  }

  updateLap(visible: boolean, lap: number, lapSec: number, bestSec: number | null) {
    this.lapEl.style.display = visible ? "block" : "none";
    if (!visible) return;
    const bestHtml = bestSec !== null ? `<div class="best">BEST ${fmtTime(bestSec)}</div>` : "";
    this.lapEl.innerHTML = `<div>RUNDE ${lap} &nbsp; ${fmtTime(lapSec)}</div>${bestHtml}`;
  }

  setNitrous(tank: number, active: boolean, hidden: boolean) {
    const bar = this.root.querySelector("#n2oBar") as HTMLDivElement | null;
    const fill = this.root.querySelector("#n2oFill") as HTMLDivElement | null;
    if (!bar || !fill) return;
    bar.style.display = hidden ? "none" : "block";
    const pct = Math.max(0, Math.min(1, tank)) * 100;
    fill.style.width = pct.toFixed(1) + "%";
    bar.classList.toggle("firing", active);
  }

  update(dt: number, rpm: number, kmh: number, gear: number, reversing: boolean, vtec: boolean, driftDeg: number, _camLabel: string,
    telemetry: boolean, dc: number, tris: number, fps: number) {
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) (this.root.querySelector("#banner") as HTMLDivElement).style.opacity = "0";
    }
    const sp = Math.round(kmh);
    if (sp !== this.lastSpeed) { (this.root.querySelector("#speed .num") as HTMLDivElement).textContent = String(sp); this.lastSpeed = sp; }
    const g = reversing && kmh > 1 ? "R" : String(gear);
    if (g !== this.lastGear) { (this.root.querySelector("#gear") as HTMLDivElement).textContent = g; this.lastGear = g; }
    if (vtec !== this.lastVtec) {
      const v = this.root.querySelector("#vtec") as HTMLDivElement;
      v.classList.toggle("on", vtec);
      v.textContent = vtec ? `${this.powerLabel} AKTIV` : this.powerLabel;
      this.lastVtec = vtec;
    }
    const dr = this.root.querySelector("#drift") as HTMLDivElement;
    const showDr = Math.abs(driftDeg) > 10 && kmh > 25;
    dr.classList.toggle("on", showDr);
    if (showDr) dr.textContent = `DRIFT ${Math.round(Math.abs(driftDeg))}°`;

    const t = this.root.querySelector("#telemetry") as HTMLDivElement;
    t.style.display = telemetry ? "block" : "none";
    if (telemetry) t.textContent = `FPS ${fps.toFixed(0)}\nDC ${dc}\nTris ${tris.toLocaleString("de-CH")}`;
    this.drawTacho(rpm);
  }

  private drawTacho(rpm: number) {
    const c = this.ctx, W = 600, cx = 300, cy = 320, R = 250;
    c.clearRect(0, 0, W, W);
    const a0 = Math.PI * 0.78, a1 = Math.PI * 2.22;
    const ang = (r: number) => a0 + (a1 - a0) * Math.min(1, r / 8000);
    c.lineCap = "butt";
    c.strokeStyle = "rgba(10,12,16,0.55)";
    c.lineWidth = 46;
    c.beginPath(); c.arc(cx, cy, R, a0, a1); c.stroke();
    c.strokeStyle = "rgba(255,150,40,0.55)";
    c.lineWidth = 16;
    c.beginPath(); c.arc(cx, cy, R + 30, ang(5800), ang(8000)); c.stroke();
    const hot = rpm >= 5800;
    c.strokeStyle = rpm > 7600 ? "#ff3a2a" : hot ? "#ff9a2e" : "#e8eef6";
    c.lineWidth = 30;
    c.beginPath(); c.arc(cx, cy, R, a0, ang(rpm)); c.stroke();
    c.fillStyle = "#e6ebf2";
    c.font = "600 30px Arial";
    c.textAlign = "center"; c.textBaseline = "middle";
    for (let r = 0; r <= 8000; r += 1000) {
      const a = ang(r);
      const x1 = cx + Math.cos(a) * (R - 26), y1 = cy + Math.sin(a) * (R - 26);
      const x2 = cx + Math.cos(a) * (R - 50), y2 = cy + Math.sin(a) * (R - 50);
      c.strokeStyle = r >= 6000 ? "#ff6a4a" : "#dfe5ee";
      c.lineWidth = 5;
      c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
      c.fillStyle = r >= 6000 ? "#ff8a6a" : "#e6ebf2";
      c.fillText(String(r / 1000), cx + Math.cos(a) * (R - 80), cy + Math.sin(a) * (R - 80));
    }
    c.fillStyle = "rgba(255,170,70,0.9)";
    c.font = "600 22px Arial";
    const av = ang(6900);
    c.fillText(this.powerLabel === "V10 GT" ? "APEX ZONE" : "VTEC ZONE", cx + Math.cos(av) * (R + 62) - 10, cy + Math.sin(av) * (R + 62));
    c.fillStyle = "#aeb6c2";
    c.font = "500 24px Arial";
    c.fillText(`${Math.round(rpm)} U/MIN`, cx, cy + 150);
  }
}
