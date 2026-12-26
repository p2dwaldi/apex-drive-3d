export type StagePhase = "idle" | "countdown" | "racing" | "finished";
export type StartLightState = "off" | "red3" | "red2" | "red1" | "go";

export interface StageHudState {
  active: boolean;
  phase: StagePhase;
  stageName: string;
  progressKm: number;
  totalKm: number;
  elapsedSec: number;
  countdownLabel: string;
  lightState: StartLightState;
  sectorSplits: (number | null)[];
  topSpeedKmh: number;
  toastText: string;
  toastAlpha: number;
}

export function formatStageTime(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  const cs = Math.floor((safe - Math.floor(safe)) * 100);
  return `${m}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

export class StageRaceManager {
  phase: StagePhase = "idle";
  stageName = "Nordkapp Fjord-Pass";
  totalMeters = 8000;
  sectorMarks = [2000, 4000, 6000];
  countdownTimer = 0;
  elapsedSec = 0;
  maxProgressM = 0;
  topSpeedKmh = 0;
  sectorSplits: (number | null)[] = [null, null, null];
  toastText = "";
  toastTimer = 0;
  goBannerTimer = 0;

  private readonly state: StageHudState = {
    active: false,
    phase: "idle",
    stageName: "Nordkapp Fjord-Pass",
    progressKm: 0,
    totalKm: 8.0,
    elapsedSec: 0,
    countdownLabel: "",
    lightState: "off",
    sectorSplits: [null, null, null],
    topSpeedKmh: 0,
    toastText: "",
    toastAlpha: 0,
  };

  start(stageName: string, totalMeters = 8000, skipCountdown = false) {
    this.stageName = stageName;
    this.totalMeters = totalMeters;
    this.sectorMarks = [totalMeters * 0.25, totalMeters * 0.5, totalMeters * 0.75];
    this.elapsedSec = 0;
    this.maxProgressM = 0;
    this.topSpeedKmh = 0;
    this.sectorSplits = [null, null, null];
    this.toastText = "";
    this.toastTimer = 0;
    if (skipCountdown) {
      this.phase = "racing";
      this.countdownTimer = 0;
      this.goBannerTimer = 0;
    } else {
      this.phase = "countdown";
      this.countdownTimer = 2.4;
      this.goBannerTimer = 0;
    }
  }

  stop() {
    this.phase = "idle";
    this.countdownTimer = 0;
    this.goBannerTimer = 0;
    this.toastTimer = 0;
  }

  skipCountdown() {
    if (this.phase === "countdown") {
      this.phase = "racing";
      this.countdownTimer = 0;
      this.goBannerTimer = 0.85;
    }
  }

  get isFrozenByCountdown(): boolean {
    return this.phase === "countdown";
  }

  update(dt: number, progressMeters: number, kmh: number): StageHudState {
    if (this.toastTimer > 0) this.toastTimer = Math.max(0, this.toastTimer - dt);
    if (this.goBannerTimer > 0) this.goBannerTimer = Math.max(0, this.goBannerTimer - dt);

    let lightState: StartLightState = "off";
    let countdownLabel = "";

    if (this.phase === "countdown") {
      this.countdownTimer -= dt;
      if (this.countdownTimer > 1.6) {
        lightState = "red3";
        countdownLabel = "3";
      } else if (this.countdownTimer > 0.8) {
        lightState = "red2";
        countdownLabel = "2";
      } else if (this.countdownTimer > 0) {
        lightState = "red1";
        countdownLabel = "1";
      } else {
        this.phase = "racing";
        this.countdownTimer = 0;
        this.goBannerTimer = 1.0;
        lightState = "go";
        countdownLabel = "GO!";
      }
    } else if (this.phase === "racing") {
      this.elapsedSec += dt;
      if (kmh > this.topSpeedKmh) this.topSpeedKmh = kmh;
      if (progressMeters > this.maxProgressM) this.maxProgressM = progressMeters;
      if (this.goBannerTimer > 0) {
        lightState = "go";
        countdownLabel = "GO!";
      }

      for (let i = 0; i < this.sectorMarks.length; i++) {
        if (this.sectorSplits[i] === null && this.maxProgressM >= this.sectorMarks[i]) {
          this.sectorSplits[i] = this.elapsedSec;
          this.toastText = `SEKTOR ${i + 1} · ${formatStageTime(this.elapsedSec)}`;
          this.toastTimer = 2.8;
        }
      }

      if (this.maxProgressM >= this.totalMeters - 12) {
        this.maxProgressM = this.totalMeters;
        this.phase = "finished";
        this.toastText = `ZIEL ERREICHT · ${formatStageTime(this.elapsedSec)}`;
        this.toastTimer = 4.0;
      }
    }

    const s = this.state;
    s.active = this.phase !== "idle";
    s.phase = this.phase;
    s.stageName = this.stageName;
    s.progressKm = Math.min(this.totalMeters, this.maxProgressM) / 1000;
    s.totalKm = this.totalMeters / 1000;
    s.elapsedSec = this.elapsedSec;
    s.countdownLabel = countdownLabel;
    s.lightState = lightState;
    s.sectorSplits = this.sectorSplits;
    s.topSpeedKmh = this.topSpeedKmh;
    s.toastText = this.toastText;
    s.toastAlpha = this.toastTimer > 0 ? Math.min(1, this.toastTimer * 1.6) : 0;
    return s;
  }
}
