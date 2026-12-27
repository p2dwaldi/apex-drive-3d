/**
 * 100 % Prozeduraler Realismus-Audio-Synthesizer (Web Audio API, KEINE Hintergrundmusik, ZERO GC im Frame-Loop):
 * 1. Multi-Layer Motor + Auspuff-Resonator + VTEC-Crossover-Ansaugbellen + Schaltknall & Schubbetrieb-Blubbern:
 *    - "vtec_v6":    3.2L V6 VTEC (Crossover 5800 U/min)
 *    - "vtec_b16":   1.6L B16B Hochdrehzahl-VTEC-Screamer (Crossover 5900 U/min)
 *    - "vtec_h22":   2.2L H22A Kerniger VTEC-Coupe-Sound (Crossover 5500 U/min)
 *    - "v10_gt":     9000-U/min V10 Apex-GT F1/Super-GT-Screamer
 *    - "mx_450":     450cc Einzylinder-Enduro-Thumper
 *    - "vtwin_1800": 45-Grad V-Twin Cruiser-Grollen
 *    - "plasma":     Quanten-Plasma-Turbine
 * 2. Untergrund- & Aerodynamik-Foley: Reifen-Quietschen, nasse Gischt, Schotter/Sand, Eis-Spikes, Fahrtwind (>120 km/h)
 * 3. Natuerliche Biom-Umgebung (Alpenwind, Regen, Wuestenwind, Regenwald-Zirpen, Arktis-Sturm, Kosmos-Resonanz)
 */
export type EngineAudioMode = "vtec_v6" | "vtec_b16" | "vtec_h22" | "v10_gt" | "plasma" | "mx_450" | "vtwin_1800" | "rally_turbo" | "muscle_v8" | "baja_v8" | "derby_v8" | "hyper_tt" | "twin_turbo_i6" | "flat6_gt3";
export type AmbienceKind = "swiss" | "rain" | "desert" | "jungle" | "arctic" | "cosmic" | "astralis" | "enduro" | "street" | "tokyo" | "arena" | "skyloop" | "volcano" | "amalfi" | "redwoods" | "nordkapp";

export class VtecAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private oscs: OscillatorNode[] = [];
  private oscGains: GainNode[] = [];
  private engineFilter: BiquadFilterNode | null = null;
  private exhaustRes: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private noiseFilter: BiquadFilterNode | null = null;
  private noiseGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private screechGain: GainNode | null = null;
  private surfaceFilter: BiquadFilterNode | null = null;
  private surfaceGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private ambFilter: BiquadFilterNode | null = null;
  private ambGain: GainNode | null = null;
  private ambOsc: OscillatorNode | null = null;
  private ambOscGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private nitrousGain: GainNode | null = null;
  private nitrousFilter: BiquadFilterNode | null = null;
  private vtecMix = 0;
  private prevThrottle = 0;
  private burbleCooldown = 0;
  private mode: EngineAudioMode = "vtec_v6";
  private ambience: AmbienceKind = "swiss";
  enabled = true;
  started = false;
  private masterVolume = 0.8;

  setMasterVolume(vol01: number) {
    this.masterVolume = Math.max(0, Math.min(1, vol01));
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.masterVolume * 0.65, this.ctx.currentTime, 0.04);
    }
  }

  setMode(m: EngineAudioMode) {
    this.mode = m;
    if (this.oscs.length >= 7) {
      if (m === "plasma") {
        this.oscs.forEach((o, i) => { o.type = i % 2 === 0 ? "sine" : "triangle"; });
      } else if (m === "v10_gt" || m === "flat6_gt3") {
        const types: OscillatorType[] = ["sawtooth", "sawtooth", "triangle", "sawtooth", "triangle", "sawtooth", "sine"];
        this.oscs.forEach((o, i) => { o.type = types[i] ?? "sawtooth"; });
      } else if (m === "mx_450") {
        const types: OscillatorType[] = ["sawtooth", "square", "sawtooth", "triangle", "sawtooth", "triangle", "sine"];
        this.oscs.forEach((o, i) => { o.type = types[i] ?? "sawtooth"; });
      } else if (m === "vtwin_1800" || m === "muscle_v8" || m === "baja_v8" || m === "derby_v8") {
        const types: OscillatorType[] = ["triangle", "sawtooth", "triangle", "sawtooth", "sine", "triangle", "sine"];
        this.oscs.forEach((o, i) => { o.type = types[i] ?? "triangle"; });
      } else {
        const types: OscillatorType[] = ["sawtooth", "triangle", "sawtooth", "triangle", "sine", "sawtooth", "sine"];
        this.oscs.forEach((o, i) => { o.type = types[i] ?? "sine"; });
      }
    }
  }

  setAmbience(kind: AmbienceKind) {
    this.ambience = kind;
  }

  private lastSilentUnlockAt = 0;

  /** True when the Web Audio context exists but is still blocked/suspended. */
  isSuspended(): boolean {
    return !!this.ctx && this.ctx.state !== "running";
  }

  /**
   * Create the AudioContext if needed, resume it, and kick a 1-sample silent
   * buffer while suspended. Safe to call repeatedly (startup, gamepad, keys).
   */
  unlock() {
    try {
      this.start();
      const ctx = this.ctx;
      if (!ctx) return;
      if (ctx.state !== "running") {
        void ctx.resume().catch(() => {});
        const now = performance.now();
        if (now - this.lastSilentUnlockAt > 180) {
          this.lastSilentUnlockAt = now;
          const silent = ctx.createBuffer(1, 1, ctx.sampleRate || 22050);
          const src = ctx.createBufferSource();
          src.buffer = silent;
          src.connect(ctx.destination);
          src.start(0);
        }
      }
    } catch { /* Audio blockiert */ }
  }

  start() {
    if (this.started) {
      if (this.ctx && this.ctx.state !== "running") this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = 0.24;
      master.connect(ctx.destination);
      this.master = master;

      // Motor + Auspuff-Resonator (Peaking-Filter fuer authentisches Ansaug-/Auspuff-Timbre)
      const ef = ctx.createBiquadFilter();
      ef.type = "lowpass";
      ef.frequency.value = 600;
      ef.Q.value = 1.4;
      const res = ctx.createBiquadFilter();
      res.type = "peaking";
      res.frequency.value = 280;
      res.Q.value = 2.2;
      res.gain.value = 5.5;
      const eg = ctx.createGain();
      eg.gain.value = 0.0;
      ef.connect(res).connect(eg).connect(master);
      this.engineFilter = ef;
      this.exhaustRes = res;
      this.engineGain = eg;

      const types: OscillatorType[] = ["sawtooth", "triangle", "sawtooth", "triangle", "sine", "sawtooth", "sine"];
      for (let i = 0; i < 7; i++) {
        const o = ctx.createOscillator();
        o.type = types[i];
        o.frequency.value = 50;
        const g = ctx.createGain();
        g.gain.value = 0.1;
        o.connect(g).connect(ef);
        o.start();
        this.oscs.push(o);
        this.oscGains.push(g);
      }

      // Geteilter 2-Sekunden-Rauschpuffer (0 Allokationen im Update-Loop)
      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;

      const mkNoiseLayer = (type: BiquadFilterType, freq: number, Q: number) => {
        const src = ctx.createBufferSource();
        src.buffer = buf; src.loop = true;
        const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = Q;
        const g = ctx.createGain(); g.gain.value = 0.0;
        src.connect(f).connect(g).connect(master);
        src.start();
        return { f, g };
      };

      // Ansaug- & Auspuff-Rauschen
      const intake = mkNoiseLayer("bandpass", 420, 0.9);
      this.noiseFilter = intake.f; this.noiseGain = intake.g;
      const n2o = mkNoiseLayer("highpass", 2400, 0.7);
      this.nitrousFilter = n2o.f; this.nitrousGain = n2o.g;

      // Reifen-Drift-Quietschen
      const screech = mkNoiseLayer("bandpass", 1350, 7.2);
      this.screechFilter = screech.f; this.screechGain = screech.g;

      // Untergrund-Foley (Gischt / Schotter / Eis-Spikes)
      const surf = mkNoiseLayer("bandpass", 1600, 1.1);
      this.surfaceFilter = surf.f; this.surfaceGain = surf.g;

      // Aerodynamischer Fahrtwind (>120 km/h)
      const wind = mkNoiseLayer("bandpass", 520, 0.65);
      this.windFilter = wind.f; this.windGain = wind.g;

      // Natuerliche Biom-Umgebung (Wind / Regen / Regenwald / Kosmos-Resonanz — KEINE Musik!)
      const amb = mkNoiseLayer("bandpass", 450, 0.7);
      this.ambFilter = amb.f; this.ambGain = amb.g;

      const aOsc = ctx.createOscillator();
      aOsc.type = "sine";
      aOsc.frequency.value = 64;
      const aOscG = ctx.createGain();
      aOscG.gain.value = 0.0;
      aOsc.connect(aOscG).connect(master);
      aOsc.start();
      this.ambOsc = aOsc;
      this.ambOscGain = aOscG;

      this.started = true;
      this.setMode(this.mode);
    } catch { /* Audio blockiert */ }
  }

  /** Auspuff-Knall / Schubbetrieb-Blubbern (kurzer, knackiger Pop) */
  setNitrous(active: boolean) {
    if (!this.started || !this.ctx || !this.nitrousGain) return;
    const t = this.ctx.currentTime;
    this.nitrousGain.gain.setTargetAtTime(active && this.enabled ? 0.055 : 0.0001, t, active ? 0.04 : 0.12);
    this.nitrousFilter?.frequency.setTargetAtTime(active ? 3200 : 1800, t, 0.08);
  }

  pop(intensity = 1.0) {
    if (!this.started || !this.ctx || !this.master || !this.noiseBuf || !this.enabled) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.setValueAtTime(this.mode === "plasma" ? 950 : this.mode === "v10_gt" ? 420 : 210, t);
    f.Q.value = 1.6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.28 * intensity, t + 0.009);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.14);
    src.connect(f).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + 0.16);
  }

  update(
    dt: number,
    rpm: number,
    throttle: number,
    speedKmh: number,
    drift: number,
    active: boolean,
    wetness = 0.2,
  ) {
    if (!this.started || !this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(active && this.enabled ? 0.24 : 0.0001, t, 0.06);

    const cross = this.mode === "vtec_h22" ? 5500 : this.mode === "vtec_b16" ? 5900 : 5800;
    const vtecTarget = rpm > cross ? Math.min(1, (rpm - cross) / 420) : 0;
    this.vtecMix += (vtecTarget - this.vtecMix) * Math.min(1, dt * 11);
    const vm = this.vtecMix;
    const load = 0.35 + throttle * 0.65;

    // Schubbetrieb-Auspuff-Blubbern beim Gaswegnehmen bei hoher Drehzahl
    this.burbleCooldown = Math.max(0, this.burbleCooldown - dt);
    if (active && this.prevThrottle > 0.65 && throttle < 0.08 && rpm > 4600 && this.burbleCooldown <= 0) {
      this.pop(0.55);
      this.burbleCooldown = 0.38;
    }
    this.prevThrottle = throttle;

    if (this.mode === "plasma") {
      const baseHz = 72 + (rpm / 8000) * 340 + speedKmh * 0.45;
      const mults = [0.5, 1.0, 1.5, 2.0, 3.0, 4.5, 6.0];
      this.oscs.forEach((o, i) => o.frequency.setTargetAtTime(baseHz * mults[i], t, 0.04));
      const base = [0.32, 0.42, 0.24, 0.22, 0.14, 0.08, 0.04];
      const warp = [0.18, 0.34, 0.34, 0.32, 0.30, 0.24, 0.18];
      this.oscGains.forEach((g, i) => g.gain.setTargetAtTime(base[i] + (warp[i] - base[i]) * vm, t, 0.05));
      this.engineFilter?.frequency.setTargetAtTime((850 + rpm * 0.38) * (1 + vm * 1.1) * load + 320, t, 0.05);
      this.exhaustRes?.frequency.setTargetAtTime(520 + vm * 440, t, 0.06);
      if (this.engineFilter) this.engineFilter.Q.setTargetAtTime(2.4 + vm * 3.8, t, 0.05);
      this.engineGain?.gain.setTargetAtTime(0.11 + load * 0.14 + vm * 0.09, t, 0.05);
      this.noiseGain?.gain.setTargetAtTime(0.015 + vm * 0.06 + Math.min(speedKmh / 270, 1) * 0.05, t, 0.08);
      this.noiseFilter?.frequency.setTargetAtTime(900 + rpm * 0.25 + vm * 1100, t, 0.08);
    } else if (this.mode === "v10_gt") {
      // 9000-U/min V10 Apex-GT F1/Super-GT-Screamer (5 Zuendungen pro Umdrehung!)
      const scaledRpm = rpm * 1.125;
      const f0 = Math.max(24, (scaledRpm / 60) * 1.0);
      const mults = [1.0, 2.0, 2.5, 3.0, 5.0, 7.5, 10.0];
      this.oscs.forEach((o, i) => o.frequency.setTargetAtTime(f0 * mults[i], t, 0.018));
      const base = [0.26, 0.34, 0.44, 0.24, 0.38, 0.20, 0.12];
      const scream = [0.16, 0.28, 0.48, 0.26, 0.58, 0.46, 0.38];
      this.oscGains.forEach((g, i) => g.gain.setTargetAtTime(base[i] + (scream[i] - base[i]) * vm, t, 0.025));
      this.engineFilter?.frequency.setTargetAtTime((760 + scaledRpm * 0.46) * (1 + vm * 1.18) * load + 360, t, 0.025);
      this.exhaustRes?.frequency.setTargetAtTime(460 + scaledRpm * 0.09, t, 0.04);
      if (this.engineFilter) this.engineFilter.Q.setTargetAtTime(2.3 + vm * 3.5, t, 0.03);
      this.engineGain?.gain.setTargetAtTime(0.14 + load * 0.17 + vm * 0.11, t, 0.025);
      this.noiseGain?.gain.setTargetAtTime(0.025 + vm * 0.08 + Math.min(speedKmh / 290, 1) * 0.055, t, 0.05);
      this.noiseFilter?.frequency.setTargetAtTime(980 + scaledRpm * 0.34 + vm * 1450, t, 0.05);
    } else if (this.mode === "rally_turbo") {
      // Group-B Rally Turbo: rauer 5-Zyl./Turbo-Bark + Turbo-Spool + aggressives Ablass-Knallen
      const f0 = Math.max(20, (rpm / 60) * 1.25);
      const mults = [0.5, 1.0, 2.0, 2.5, 3.5, 5.0, 7.0];
      this.oscs.forEach((o, i) => o.frequency.setTargetAtTime(f0 * mults[i], t, 0.02));
      const base = [0.30, 0.42, 0.34, 0.32, 0.22, 0.14, 0.08];
      const boost = [0.22, 0.38, 0.46, 0.44, 0.38, 0.30, 0.24];
      const boostMix = Math.min(1, Math.max(0, (rpm - 3200) / 3600)) * throttle;
      this.oscGains.forEach((g, i) => g.gain.setTargetAtTime(base[i] + (boost[i] - base[i]) * boostMix, t, 0.03));
      this.engineFilter?.frequency.setTargetAtTime((620 + rpm * 0.36) * (1 + boostMix * 0.95) * load + 280, t, 0.03);
      this.exhaustRes?.frequency.setTargetAtTime(360 + rpm * 0.075, t, 0.04);
      if (this.engineFilter) this.engineFilter.Q.setTargetAtTime(2.6 + boostMix * 3.0, t, 0.03);
      this.engineGain?.gain.setTargetAtTime(0.15 + load * 0.17 + boostMix * 0.09, t, 0.03);
      // Turbo-Spool-Pfeifen ueber Noise-Filter
      this.noiseGain?.gain.setTargetAtTime(0.03 + boostMix * 0.095 + Math.min(speedKmh / 240, 1) * 0.04, t, 0.05);
      this.noiseFilter?.frequency.setTargetAtTime(1400 + rpm * 0.42 + boostMix * 1800, t, 0.05);
    } else if (this.mode === "muscle_v8" || this.mode === "baja_v8" || this.mode === "derby_v8") {
      // Tiefer amerikanischer Cross-Plane V8 (Muscle: sattes Grollen; Baja: roher Offroad-Bark)
      const isBaja = this.mode === "baja_v8" || this.mode === "derby_v8";
      const isDerby = this.mode === "derby_v8";
      const f0 = Math.max(16, (rpm / 60) * (isBaja ? 0.92 : 0.85));
      const mults = [0.5, 1.0, 1.5, 2.0, 3.0, 4.0, 5.5];
      this.oscs.forEach((o, i) => o.frequency.setTargetAtTime(f0 * mults[i], t, 0.025));
      const base = isBaja
        ? [0.46, 0.48, 0.36, 0.32, 0.24, 0.18, 0.12]
        : [0.52, 0.46, 0.30, 0.34, 0.20, 0.14, 0.08];
      const roar = isBaja
        ? [0.36, 0.44, 0.42, 0.44, 0.38, 0.30, 0.22]
        : [0.42, 0.46, 0.36, 0.42, 0.32, 0.24, 0.16];
      this.oscGains.forEach((g, i) => g.gain.setTargetAtTime(base[i] + (roar[i] - base[i]) * vm, t, 0.035));
      this.engineFilter?.frequency.setTargetAtTime((340 + rpm * (isBaja ? 0.28 : 0.23)) * load + 180, t, 0.035);
      this.exhaustRes?.frequency.setTargetAtTime((isBaja ? 210 : 165) + rpm * 0.04, t, 0.05);
      if (this.engineFilter) this.engineFilter.Q.setTargetAtTime(isBaja ? 2.4 : 1.9, t, 0.04);
      this.engineGain?.gain.setTargetAtTime(0.17 + load * 0.19 + vm * 0.07, t, 0.03);
      this.noiseGain?.gain.setTargetAtTime(0.025 + load * 0.055 + Math.min(speedKmh / 230, 1) * 0.04, t, 0.06);
      this.noiseFilter?.frequency.setTargetAtTime(isDerby ? 1280 + rpm * 0.36 : 520 + rpm * 0.18, t, 0.05);
    } else if (this.mode === "hyper_tt") {
      const f0 = Math.max(20, (rpm / 60) * 1.35);
      const mults = [0.5, 1.0, 1.5, 2.0, 3.0, 4.5, 6.5];
      this.oscs.forEach((o, i) => o.frequency.setTargetAtTime(f0 * mults[i], t, 0.016));
      const boostMix = Math.min(1, Math.max(0, (rpm - 2800) / 4200)) * throttle;
      const base = [0.30, 0.42, 0.36, 0.30, 0.26, 0.16, 0.10];
      const hi = [0.22, 0.36, 0.46, 0.40, 0.48, 0.36, 0.26];
      this.oscGains.forEach((g, i) => g.gain.setTargetAtTime(base[i] + (hi[i] - base[i]) * boostMix, t, 0.026));
      this.engineFilter?.frequency.setTargetAtTime((620 + rpm * 0.46) * (1 + boostMix * 1.1) * load + 280, t, 0.026);
      this.exhaustRes?.frequency.setTargetAtTime(360 + rpm * 0.07, t, 0.04);
      this.engineGain?.gain.setTargetAtTime(0.15 + load * 0.17 + boostMix * 0.11, t, 0.026);
      this.noiseGain?.gain.setTargetAtTime(0.03 + boostMix * 0.11 + Math.min(speedKmh / 320, 1) * 0.05, t, 0.04);
      this.noiseFilter?.frequency.setTargetAtTime(1750 + rpm * 0.52 + boostMix * 2100, t, 0.04);
    } else if (this.mode === "twin_turbo_i6") {
      // Seidiger Reihensechszylinder Twin-Turbo (RB26-Stil) + Twin-Turbo-Whine & Blow-Off
      const f0 = Math.max(22, (rpm / 60) * 1.5);
      const mults = [0.5, 1.0, 1.5, 2.0, 3.0, 4.5, 6.0];
      this.oscs.forEach((o, i) => o.frequency.setTargetAtTime(f0 * mults[i], t, 0.018));
      const boostMix = Math.min(1, Math.max(0, (rpm - 3500) / 3800)) * throttle;
      const base = [0.24, 0.38, 0.42, 0.28, 0.32, 0.18, 0.10];
      const hi = [0.16, 0.30, 0.48, 0.32, 0.50, 0.38, 0.28];
      this.oscGains.forEach((g, i) => g.gain.setTargetAtTime(base[i] + (hi[i] - base[i]) * boostMix, t, 0.028));
      this.engineFilter?.frequency.setTargetAtTime((680 + rpm * 0.40) * (1 + boostMix * 1.05) * load + 310, t, 0.028);
      this.exhaustRes?.frequency.setTargetAtTime(420 + rpm * 0.078, t, 0.04);
      if (this.engineFilter) this.engineFilter.Q.setTargetAtTime(2.5 + boostMix * 3.4, t, 0.03);
      this.engineGain?.gain.setTargetAtTime(0.14 + load * 0.16 + boostMix * 0.10, t, 0.028);
      this.noiseGain?.gain.setTargetAtTime(0.028 + boostMix * 0.10 + Math.min(speedKmh / 270, 1) * 0.045, t, 0.045);
      this.noiseFilter?.frequency.setTargetAtTime(1650 + rpm * 0.48 + boostMix * 1950, t, 0.045);
    } else if (this.mode === "flat6_gt3") {
      // 9000-U/min Saug-Boxer-6 GT3-Screamer mit metallischem Hochdrehzahl-Heulen
      const scaledRpm = rpm * 1.125;
      const f0 = Math.max(24, (scaledRpm / 60) * 1.5);
      const mults = [0.5, 1.0, 1.5, 2.0, 3.0, 4.5, 6.0];
      this.oscs.forEach((o, i) => o.frequency.setTargetAtTime(f0 * mults[i], t, 0.016));
      const base = [0.22, 0.36, 0.44, 0.26, 0.38, 0.22, 0.14];
      const scream = [0.14, 0.26, 0.50, 0.28, 0.58, 0.48, 0.40];
      this.oscGains.forEach((g, i) => g.gain.setTargetAtTime(base[i] + (scream[i] - base[i]) * vm, t, 0.022));
      this.engineFilter?.frequency.setTargetAtTime((780 + scaledRpm * 0.45) * (1 + vm * 1.15) * load + 350, t, 0.022);
      this.exhaustRes?.frequency.setTargetAtTime(480 + scaledRpm * 0.088, t, 0.038);
      if (this.engineFilter) this.engineFilter.Q.setTargetAtTime(2.4 + vm * 3.6, t, 0.028);
      this.engineGain?.gain.setTargetAtTime(0.14 + load * 0.17 + vm * 0.11, t, 0.024);
      this.noiseGain?.gain.setTargetAtTime(0.024 + vm * 0.075 + Math.min(speedKmh / 290, 1) * 0.05, t, 0.05);
      this.noiseFilter?.frequency.setTargetAtTime(1050 + scaledRpm * 0.35 + vm * 1400, t, 0.05);
    } else if (this.mode === "mx_450") {
      const f0 = Math.max(15, (rpm / 60) * 0.52);
      const mults = [1, 2, 3, 4, 6, 8, 10];
      this.oscs.forEach((o, i) => o.frequency.setTargetAtTime(f0 * mults[i], t, 0.02));
      const base = [0.58, 0.44, 0.34, 0.24, 0.16, 0.10, 0.06];
      const hot = [0.46, 0.48, 0.42, 0.34, 0.26, 0.18, 0.12];
      this.oscGains.forEach((g, i) => g.gain.setTargetAtTime(base[i] + (hot[i] - base[i]) * vm, t, 0.03));
      this.engineFilter?.frequency.setTargetAtTime((360 + rpm * 0.24) * (1 + vm * 0.7) * load + 200, t, 0.03);
      this.exhaustRes?.frequency.setTargetAtTime(190 + rpm * 0.03, t, 0.04);
      if (this.engineFilter) this.engineFilter.Q.setTargetAtTime(1.8 + throttle * 1.4, t, 0.04);
      this.engineGain?.gain.setTargetAtTime(0.14 + load * 0.17 + vm * 0.06, t, 0.03);
      this.noiseGain?.gain.setTargetAtTime(0.035 + throttle * 0.08 + Math.min(speedKmh / 180, 1) * 0.04, t, 0.05);
      this.noiseFilter?.frequency.setTargetAtTime(420 + rpm * 0.18, t, 0.05);
    } else if (this.mode === "vtwin_1800") {
      const f0 = Math.max(11, (rpm / 60) * 0.42);
      const mults = [0.5, 1.0, 1.45, 2.0, 2.9, 4.0, 5.0];
      this.oscs.forEach((o, i) => o.frequency.setTargetAtTime(f0 * mults[i], t, 0.035));
      const base = [0.66, 0.52, 0.36, 0.24, 0.14, 0.07, 0.04];
      const hot = [0.56, 0.50, 0.42, 0.32, 0.20, 0.12, 0.06];
      this.oscGains.forEach((g, i) => g.gain.setTargetAtTime(base[i] + (hot[i] - base[i]) * vm, t, 0.05));
      this.engineFilter?.frequency.setTargetAtTime((220 + rpm * 0.11) * (1 + vm * 0.5) * load + 120, t, 0.05);
      this.exhaustRes?.frequency.setTargetAtTime(115 + rpm * 0.02, t, 0.05);
      if (this.engineFilter) this.engineFilter.Q.setTargetAtTime(1.1 + throttle * 0.9, t, 0.05);
      this.engineGain?.gain.setTargetAtTime(0.16 + load * 0.16 + vm * 0.05, t, 0.05);
      this.noiseGain?.gain.setTargetAtTime(0.025 + throttle * 0.055 + Math.min(speedKmh / 200, 1) * 0.03, t, 0.08);
      this.noiseFilter?.frequency.setTargetAtTime(180 + rpm * 0.07, t, 0.08);
    } else if (this.mode === "vtec_b16") {
      const f0 = Math.max(20, (rpm / 60) * 1.15);
      const mults = [1, 2, 3, 4, 6, 8, 10];
      this.oscs.forEach((o, i) => o.frequency.setTargetAtTime(f0 * mults[i], t, 0.025));
      const base = [0.42, 0.40, 0.28, 0.22, 0.12, 0.06, 0.03];
      const hot = [0.28, 0.44, 0.46, 0.40, 0.34, 0.24, 0.16];
      this.oscGains.forEach((g, i) => g.gain.setTargetAtTime(base[i] + (hot[i] - base[i]) * vm, t, 0.03));
      this.engineFilter?.frequency.setTargetAtTime((520 + rpm * 0.28) * (1 + vm * 0.98) * load + 240, t, 0.035);
      this.exhaustRes?.frequency.setTargetAtTime(340 + vm * 320, t, 0.04);
      if (this.engineFilter) this.engineFilter.Q.setTargetAtTime(1.5 + vm * 2.8, t, 0.04);
      this.engineGain?.gain.setTargetAtTime(0.11 + load * 0.15 + vm * 0.08, t, 0.04);
      this.noiseGain?.gain.setTargetAtTime(0.02 + vm * 0.055 + Math.min(speedKmh / 240, 1) * 0.04, t, 0.08);
      this.noiseFilter?.frequency.setTargetAtTime(620 + rpm * 0.16 + vm * 850, t, 0.08);
    } else if (this.mode === "vtec_h22") {
      const f0 = Math.max(18, (rpm / 60) * 1.0);
      const mults = [1, 2, 3, 4, 5, 6, 8];
      this.oscs.forEach((o, i) => o.frequency.setTargetAtTime(f0 * mults[i], t, 0.028));
      const base = [0.54, 0.44, 0.30, 0.20, 0.10, 0.05, 0.03];
      const hot = [0.36, 0.46, 0.44, 0.34, 0.26, 0.18, 0.11];
      this.oscGains.forEach((g, i) => g.gain.setTargetAtTime(base[i] + (hot[i] - base[i]) * vm, t, 0.035));
      this.engineFilter?.frequency.setTargetAtTime((400 + rpm * 0.22) * (1 + vm * 0.85) * load + 190, t, 0.04);
      this.exhaustRes?.frequency.setTargetAtTime(250 + vm * 260, t, 0.04);
      if (this.engineFilter) this.engineFilter.Q.setTargetAtTime(1.3 + vm * 2.4, t, 0.04);
      this.engineGain?.gain.setTargetAtTime(0.12 + load * 0.15 + vm * 0.075, t, 0.04);
      this.noiseGain?.gain.setTargetAtTime(0.02 + vm * 0.05 + Math.min(speedKmh / 240, 1) * 0.04, t, 0.08);
      this.noiseFilter?.frequency.setTargetAtTime(480 + rpm * 0.13 + vm * 700, t, 0.08);
    } else {
      // vtec_v6 (3.2L V6 NSX VTEC)
      const f0 = Math.max(18, (rpm / 60) * 1.5);
      const mults = [0.5, 1, 1.5, 2, 3, 4, 6];
      this.oscs.forEach((o, i) => o.frequency.setTargetAtTime(f0 * mults[i], t, 0.03));
      const base = [0.46, 0.50, 0.24, 0.28, 0.14, 0.08, 0.03];
      const hot = [0.30, 0.45, 0.34, 0.44, 0.36, 0.26, 0.14];
      this.oscGains.forEach((g, i) => g.gain.setTargetAtTime(base[i] + (hot[i] - base[i]) * vm, t, 0.04));
      this.engineFilter?.frequency.setTargetAtTime((420 + rpm * 0.22) * (1 + vm * 0.90) * load + 200, t, 0.04);
      this.exhaustRes?.frequency.setTargetAtTime(280 + vm * 310, t, 0.04);
      if (this.engineFilter) this.engineFilter.Q.setTargetAtTime(1.3 + vm * 2.6, t, 0.04);
      this.engineGain?.gain.setTargetAtTime(0.12 + load * 0.14 + vm * 0.08, t, 0.04);
      this.noiseGain?.gain.setTargetAtTime(0.02 + vm * 0.05 + Math.min(speedKmh / 240, 1) * 0.045, t, 0.08);
      this.noiseFilter?.frequency.setTargetAtTime(500 + rpm * 0.14 + vm * 760, t, 0.08);
    }

    // 2. Reifen-Drift-Quietschen
    const sc = Math.min(1, drift) * Math.min(1, speedKmh / 35);
    this.screechGain?.gain.setTargetAtTime(sc * 0.11, t, 0.05);
    this.screechFilter?.frequency.setTargetAtTime(1180 + sc * 520, t, 0.05);

    // 3. Untergrund-Foley (Gischt / Schotter / Eis-Spikes)
    const spdNorm = Math.min(1, speedKmh / 140);
    if (this.ambience === "desert" || this.ambience === "enduro") {
      // Schotter / Sand-Knirschen
      this.surfaceFilter?.frequency.setTargetAtTime(950 + spdNorm * 900, t, 0.08);
      this.surfaceGain?.gain.setTargetAtTime(spdNorm * 0.045, t, 0.08);
    } else if (this.ambience === "arctic") {
      // Eis-Spike-Kratzen
      this.surfaceFilter?.frequency.setTargetAtTime(2400 + spdNorm * 1400, t, 0.08);
      this.surfaceGain?.gain.setTargetAtTime(spdNorm * 0.038, t, 0.08);
    } else if (wetness > 0.35) {
      // Nasse Asphalt-Gischt
      this.surfaceFilter?.frequency.setTargetAtTime(1750 + spdNorm * 1600, t, 0.08);
      this.surfaceGain?.gain.setTargetAtTime(spdNorm * wetness * 0.055, t, 0.08);
    } else {
      this.surfaceGain?.gain.setTargetAtTime(0.0001, t, 0.1);
    }

    // 4. Aerodynamischer Fahrtwind (>120 km/h)
    const windAmt = Math.max(0, (speedKmh - 120) / 140);
    this.windFilter?.frequency.setTargetAtTime(420 + windAmt * 980, t, 0.1);
    this.windGain?.gain.setTargetAtTime(windAmt * windAmt * 0.075, t, 0.1);

    // 5. Natuerliche Biom-Umgebung (KEINE Musik!)
    if (this.ambience === "tokyo") {
      // Regen auf Stadt-Asphalt + dumpfes Nacht-Rauschen (KEINE Musik!)
      this.ambFilter?.frequency.setTargetAtTime(1950, t, 0.2);
      this.ambGain?.gain.setTargetAtTime(0.044, t, 0.2);
      this.ambOsc?.frequency.setTargetAtTime(62, t, 0.3);
      this.ambOscGain?.gain.setTargetAtTime(0.008, t, 0.3);
    } else if (this.ambience === "rain") {
      this.ambFilter?.frequency.setTargetAtTime(2200, t, 0.2);
      this.ambGain?.gain.setTargetAtTime(0.042, t, 0.2);
      this.ambOscGain?.gain.setTargetAtTime(0.0001, t, 0.2);
    } else if (this.ambience === "arctic") {
      this.ambFilter?.frequency.setTargetAtTime(680, t, 0.2);
      this.ambGain?.gain.setTargetAtTime(0.034, t, 0.2);
      this.ambOscGain?.gain.setTargetAtTime(0.0001, t, 0.2);
    } else if (this.ambience === "desert") {
      this.ambFilter?.frequency.setTargetAtTime(460, t, 0.2);
      this.ambGain?.gain.setTargetAtTime(0.026, t, 0.2);
      this.ambOscGain?.gain.setTargetAtTime(0.0001, t, 0.2);
    } else if (this.ambience === "jungle") {
      this.ambFilter?.frequency.setTargetAtTime(3400, t, 0.2);
      this.ambGain?.gain.setTargetAtTime(0.022, t, 0.2);
      this.ambOscGain?.gain.setTargetAtTime(0.0001, t, 0.2);
    } else if (this.ambience === "arena") {
      // Offene Stadion-Luft & subtiles Arena-Hallenrauschen (KEINE Musik!)
      this.ambFilter?.frequency.setTargetAtTime(760, t, 0.2);
      this.ambGain?.gain.setTargetAtTime(0.024, t, 0.2);
      this.ambOsc?.frequency.setTargetAtTime(74, t, 0.3);
      this.ambOscGain?.gain.setTargetAtTime(0.004, t, 0.3);
    } else if (this.ambience === "skyloop") {
      // Hoehenwind im Canyon
      this.ambFilter?.frequency.setTargetAtTime(920, t, 0.2);
      this.ambGain?.gain.setTargetAtTime(0.028, t, 0.2);
      this.ambOscGain?.gain.setTargetAtTime(0.0001, t, 0.2);
    } else if (this.ambience === "volcano") {
      // Tiefes geothermisches Grollen & heisse Luft
      this.ambFilter?.frequency.setTargetAtTime(360, t, 0.2);
      this.ambGain?.gain.setTargetAtTime(0.032, t, 0.2);
      this.ambOsc?.frequency.setTargetAtTime(52, t, 0.3);
      this.ambOscGain?.gain.setTargetAtTime(0.014, t, 0.3);
    } else if (this.ambience === "amalfi") {
      // Sanfte Mittelmeer-Brise & ferne Brandung
      this.ambFilter?.frequency.setTargetAtTime(1450, t, 0.2);
      this.ambGain?.gain.setTargetAtTime(0.026, t, 0.2);
      this.ambOscGain?.gain.setTargetAtTime(0.0001, t, 0.2);
    } else if (this.ambience === "nordkapp") {
      // Kuestenwind am Fjord & feines Wasserrauschen (KEINE Musik!)
      this.ambFilter?.frequency.setTargetAtTime(1080, t, 0.2);
      this.ambGain?.gain.setTargetAtTime(0.030, t, 0.2);
      this.ambOscGain?.gain.setTargetAtTime(0.0001, t, 0.2);
    } else if (this.ambience === "redwoods") {
      // Nebelwald-Rauschen in hohen Mammutbaumkronen
      this.ambFilter?.frequency.setTargetAtTime(1180, t, 0.2);
      this.ambGain?.gain.setTargetAtTime(0.024, t, 0.2);
      this.ambOscGain?.gain.setTargetAtTime(0.0001, t, 0.2);
    } else if (this.ambience === "astralis" || this.ambience === "cosmic") {
      this.ambFilter?.frequency.setTargetAtTime(320, t, 0.2);
      this.ambGain?.gain.setTargetAtTime(0.014, t, 0.2);
      this.ambOsc?.frequency.setTargetAtTime(this.ambience === "astralis" ? 74 : 58, t, 0.3);
      this.ambOscGain?.gain.setTargetAtTime(0.018, t, 0.3);
    } else {
      // swiss / enduro / street: dezente Natur-Brise
      this.ambFilter?.frequency.setTargetAtTime(520, t, 0.2);
      this.ambGain?.gain.setTargetAtTime(0.016, t, 0.2);
      this.ambOscGain?.gain.setTargetAtTime(0.0001, t, 0.2);
    }
  }
}
