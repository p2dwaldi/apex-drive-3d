import * as THREE from "three";
import { NsxRig } from "./nsxModel";
import { WorldRefs } from "../world/swissWorld";

export interface DriveInput { throttle: number; brake: number; steer: number; handbrake: boolean; }

// NA2 3.2L VTEC: 6-Gang
const GEAR_RATIOS = [3.07, 1.96, 1.43, 1.125, 0.91, 0.72];
const FINAL_DRIVE = 4.062;
const WHEEL_R = 0.31;
const IDLE = 900, REDLINE = 8000, VTEC_RPM = 5800;
const TOP_SPEED = 75; // m/s ~ 270 km/h

const clamp = THREE.MathUtils.clamp;

/** Arcade-Drehmomentkurve mit deutlich spuerbarem VTEC-Schub ab ~5800 U/min. */
function powerFactor(rpm: number): number {
  const n = clamp((rpm - IDLE) / (REDLINE - IDLE), 0, 1);
  let p = 0.62 + 0.3 * n;
  if (rpm > VTEC_RPM) p += 0.42 * Math.min(1, (rpm - VTEC_RPM) / 450) * (1 - 0.25 * Math.max(0, (rpm - 7600) / 400));
  if (rpm >= REDLINE) p *= 0.35;
  return p;
}

/**
 * Arcade-Racer-Fahrverhalten: griffig, bissig, gutmuetig.
 * - Direkte, geschwindigkeitsabhaengige Lenkung mit hoher Kurvengrip-Reserve
 * - Kraeftige Beschleunigung, VTEC-Schub ab 5800 U/min
 * - Handbremse = kontrollierbarer Drift mit automatischem, sanftem Gegenlenken;
 *   der Driftwinkel ist begrenzt, das Auto bricht nie unkontrolliert aus.
 */
export class NsxPhysics {
  pos = new THREE.Vector3();
  heading = 0;
  vx = 0; vz = 0;
  yawRate = 0;
  steerAngle = 0;
  gear = 1;
  rpm = IDLE;
  wheelSpin = 0;
  bodyRoll = 0; bodyPitch = 0;
  vy = 0; airborne = false; airTime = 0; suspDip = 0; suspVel = 0; kickerCooldown = 0; slopePitch = 0;
  driftAngle = 0;
  slipRear = 0;
  braking = false;
  reversing = false;
  vtec = false;
  backfire = 0;
  shiftCooldown = 0;
  lastThrottle = 0;
  speed = 0;
  lateralSpeed = 0;
  surface: "asphalt" | "cobble" | "grass" = "asphalt";
  autoShift = true;
  driftBlend = 0;
  nitrousMul = 1;

  constructor(public rig: NsxRig, public world: WorldRefs) {}

  place(p: THREE.Vector3, heading: number) {
    this.pos.set(p.x, p.y, p.z);
    this.heading = heading;
    this.vx = this.vz = 0; this.yawRate = 0; this.gear = 1; this.rpm = IDLE;
    this.bodyRoll = this.bodyPitch = 0; this.driftBlend = 0;
    this.vy = 0; this.airborne = false; this.airTime = 0; this.suspDip = 0; this.suspVel = 0; this.kickerCooldown = 0;
  }

  get kmh() { return Math.abs(this.speed) * 3.6; }
  forward(out: THREE.Vector3) { return out.set(Math.sin(this.heading), 0, Math.cos(this.heading)); }

  update(dt: number, inp: DriveInput) {
    dt = Number.isFinite(dt) ? Math.max(0.0001, Math.min(dt, 1 / 30)) : 1 / 60;
    if (!Number.isFinite(this.nitrousMul) || this.nitrousMul <= 0) this.nitrousMul = 1;
    if (!Number.isFinite(this.pos.x) || !Number.isFinite(this.pos.y) || !Number.isFinite(this.pos.z) || !Number.isFinite(this.heading)) {
      this.place(this.world.spawn.landstrasse, this.world.spawn.heading.landstrasse);
    }
    let fwdX = Math.sin(this.heading), fwdZ = Math.cos(this.heading);
    let rgtX = Math.cos(this.heading), rgtZ = -Math.sin(this.heading);
    let u = this.vx * fwdX + this.vz * fwdZ;
    let v = this.vx * rgtX + this.vz * rgtZ;
    this.surface = this.world.surfaceAt(this.pos.x, this.pos.z);
    const offroad = this.surface === "grass";
    const gripScale = offroad ? 0.62 : this.surface === "cobble" ? 0.92 : 1.0;
    const speedAbs = Math.hypot(u, v);

    // Lenkung: direkt, bei Tempo etwas weniger Einschlag
    const maxSteer = 0.52 / (1 + speedAbs * 0.022);
    const steerTarget = -inp.steer * maxSteer; // rechts (+steer) = negativer Yaw-Winkel? siehe unten
    this.steerAngle += (steerTarget - this.steerAngle) * Math.min(1, dt * 12);

    // Drift-Zustand weich einblenden
    const wantDrift = inp.handbrake && u > 7;
    this.driftBlend += ((wantDrift ? 1 : 0) - this.driftBlend) * Math.min(1, dt * (wantDrift ? 7 : 3.2));

    // Gaenge
    this.shiftCooldown = Math.max(0, this.shiftCooldown - dt);
    const prevGear = this.gear;
    if (this.autoShift && this.shiftCooldown <= 0 && this.gear >= 1) {
      if (this.rpm > 7750 && this.gear < 6 && inp.throttle > 0.2) { this.gear++; this.shiftCooldown = 0.28; }
      else if (this.rpm < 2800 && this.gear > 1) { this.gear--; this.shiftCooldown = 0.25; }
    }
    const downshifted = this.gear < prevGear;

    // Drehzahl
    const gearRatio = GEAR_RATIOS[Math.max(0, this.gear - 1)];
    let rpmFromWheels = (Math.abs(u) / WHEEL_R) * gearRatio * FINAL_DRIVE * 60 / (Math.PI * 2);
    if (speedAbs < 4 && inp.throttle > 0.1) rpmFromWheels = Math.max(rpmFromWheels, IDLE + inp.throttle * 3400 * (1 - speedAbs / 4));
    const rpmTarget = clamp(rpmFromWheels, IDLE, REDLINE + 150);
    this.rpm += (rpmTarget - this.rpm) * Math.min(1, dt * 10);
    this.vtec = this.rpm >= VTEC_RPM;

    // Laengsdynamik (Arcade: kraeftig, punchy)
    this.reversing = false;
    let accel = 0;
    this.braking = false;
    if (u < 0.6 && inp.brake > 0.1 && inp.throttle < 0.05) {
      this.reversing = true;
      accel = -inp.brake * 6.5;
      if (u < -9) accel = 0;
    } else {
      const gearPunch = [1.0, 0.86, 0.74, 0.64, 0.56, 0.48][Math.max(0, this.gear - 1)];
      const shiftCut = this.shiftCooldown > 0.14 ? 0.35 : 1;
      const topFade = clamp(1 - Math.pow(Math.max(0, u) / (this.rig.topSpeedMs ?? TOP_SPEED), 3), 0, 1);
      accel = inp.throttle * 15.5 * (this.rig.accelScale ?? 1) * gearPunch * powerFactor(this.rpm) * shiftCut * topFade * (offroad ? 0.6 : 1) * this.nitrousMul;
      if (inp.brake > 0.03 && u > 0.2) {
        this.braking = true;
        accel -= inp.brake * 24;
      }
    }
    // Widerstaende
    accel -= 0.0022 * u * Math.abs(u) + 0.35 * Math.sign(u) * Math.min(1, Math.abs(u));
    if (inp.throttle < 0.05 && !this.reversing && u > 0.5) accel -= 1.6; // Motorbremsen
    if (offroad && u > 0) accel -= u * 0.6;
    if (this.driftBlend > 0.01) accel -= this.driftBlend * 1.2;
    if (this.braking && u - accel * dt < 0 && inp.brake > 0) { /* stoppt sauber */ }

    // Backfire
    const liftOff = this.lastThrottle > 0.7 && inp.throttle < 0.2;
    if ((liftOff && this.rpm > 5200) || (downshifted && this.rpm > 5000)) this.backfire = 0.16;
    this.lastThrottle = inp.throttle;
    this.backfire = Math.max(0, this.backfire - dt);

    // Gierrate: Arcade = Lenkwinkel gibt die Drehung direkt vor (sehr kontrollierbar)
    const L = 2.53;
    // steerAngle ist negativ bei Rechtslenkung; positive yawRate dreht nach links (heading steigt -> Richtung -X?)
    // heading: forward = (sin h, cos h). d/dh forward = (cos h, -sin h) = rechts. Also heading+ = rechts.
    // Darum yaw = -steerAngle-basiert: steerAngle negativ (rechts) -> yaw positiv.
    const steerYaw = -this.steerAngle;
    const speedForTurn = clamp(u / 3.0, -1, 1) * Math.min(Math.abs(u), 40);
    let yawGrip = (speedForTurn / L) * Math.tan(steerYaw) * 1.25 * gripScale;
    // Bei sehr hohem Tempo Kurvenradius begrenzen (max Querbeschleunigung ~ 1.6 g)
    const maxYaw = u > 4 ? (15.5 * gripScale) / Math.max(u, 4) : 3;
    yawGrip = clamp(yawGrip, -maxYaw, maxYaw);

    let beta = Math.atan2(v, Math.max(Math.abs(u), 0.5)); // Driftwinkel (rad), + = nach rechts rutschen
    let yawTarget: number;
    if (this.driftBlend > 0.01 || Math.abs(beta) > 0.05) {
      // Drift: gewuenschter Winkel aus Lenkung + Handbremse, Gegenlenken automatisch
      const dir = Math.sign(yawGrip || steerYaw || 1);
      const baseDrift = this.driftBlend * (0.22 + 0.26 * Math.abs(inp.steer)) * dir;
      const targetBeta = clamp(baseDrift, -0.62, 0.62);
      // Gierrate folgt Kurve + dreht die Nase in Richtung Wunsch-Driftwinkel
      const betaErr = targetBeta - beta;
      const driftYaw = yawGrip + clamp(betaErr * 3.2, -1.4, 1.4) * Math.max(this.driftBlend, 0.3);
      yawTarget = yawGrip + (driftYaw - yawGrip) * Math.max(this.driftBlend, Math.min(1, Math.abs(beta) * 4));
    } else {
      yawTarget = yawGrip;
    }
    this.yawRate += (yawTarget - this.yawRate) * Math.min(1, dt * 14);
    // Harte Sicherheitsgrenze gegen Ausbrechen
    this.yawRate = clamp(this.yawRate, -2.2, 2.2);

    this.heading += this.yawRate * dt;

    // Geschwindigkeit im Weltraum: Grip zieht den Geschwindigkeitsvektor zur Fahrzeugnase
    let wx = this.vx, wz = this.vz;
    u += accel * dt;
    if (this.braking && u < 0) u = 0;
    if (!this.reversing && inp.throttle < 0.02 && inp.brake < 0.02 && Math.abs(u) < 0.3) u *= Math.max(0, 1 - dt * 6);
    fwdX = Math.sin(this.heading); fwdZ = Math.cos(this.heading);
    rgtX = Math.cos(this.heading); rgtZ = -Math.sin(this.heading);
    // aktuelle Weltgeschwindigkeit beibehalten, dann laengs neu setzen
    const oldLat = wx * rgtX + wz * rgtZ;
    // Seitliche Haftung: Queranteil wird stark gedaempft, im Drift weniger
    const latDamp = THREE.MathUtils.lerp(11.0, 2.3, this.driftBlend) * gripScale;
    let lat = oldLat * Math.exp(-latDamp * dt);
    // Drift: Queranteil Richtung Ziel-Driftwinkel aufbauen
    if (this.driftBlend > 0.01 && u > 5) {
      const dir = Math.sign(this.yawRate || steerYaw || 1);
      // Geschwindigkeit rutscht nach aussen: bei Rechtskurve (yaw>0) rutscht Heck nach links => v negativ? rechts = +rgt
      const targetLat = -dir * Math.tan(0.22 + 0.26 * Math.abs(inp.steer)) * u * this.driftBlend;
      lat += (targetLat - lat) * Math.min(1, dt * 4.5);
    }
    // Driftwinkel hart begrenzen (nie unkontrolliert drehen)
    const maxBeta = 0.66;
    const maxLat = Math.tan(maxBeta) * Math.max(Math.abs(u), 1);
    lat = clamp(lat, -maxLat, maxLat);
    if (Math.abs(u) < 1.0) lat *= Math.max(0, 1 - dt * 8);

    this.vx = fwdX * u + rgtX * lat;
    this.vz = fwdZ * u + rgtZ * lat;
    this.pos.x += this.vx * dt;
    this.pos.z += this.vz * dt;

    const isGt7Arena = Boolean((this.world as unknown as { getArenaHudState?: unknown }).getArenaHudState);
    const isEndless = Boolean((this.world as unknown as { updateStream?: unknown; stageLengthMeters?: unknown }).updateStream || (this.world as unknown as { stageLengthMeters?: unknown }).stageLengthMeters);
    if (isGt7Arena) {
      const LIM = 88;
      if (this.pos.x > LIM) { this.pos.x = LIM; this.vx *= -0.35; }
      else if (this.pos.x < -LIM) { this.pos.x = -LIM; this.vx *= -0.35; }
      if (this.pos.z > LIM) { this.pos.z = LIM; this.vz *= -0.35; }
      else if (this.pos.z < -LIM) { this.pos.z = -LIM; this.vz *= -0.35; }
    } else if (!isEndless) {
      const rr = Math.hypot(this.pos.x, this.pos.z);
      if (rr > 205) { this.pos.x *= 205 / rr; this.pos.z *= 205 / rr; this.vx *= 0.5; this.vz *= 0.5; }
    }

    // Boden + Downhill-Schwerkraft, Kicker-Spruenge & 2-Rad-Federungs-Dip (Cross-Toeff vs E-Scooter)
    const hintFn = (this.world as unknown as { heightAtWithHint?: (x: number, z: number, curY: number) => number }).heightAtWithHint;
    const kickerFn = (this.world as unknown as { kickerImpulseAt?: (x: number, z: number) => number }).kickerImpulseAt;
    const rawGy = hintFn ? hintFn(this.pos.x, this.pos.z, this.pos.y) : this.world.heightAt(this.pos.x, this.pos.z);
    const gy = Number.isFinite(rawGy) ? rawGy : this.pos.y;
    const ahead = this.world.heightAt(this.pos.x + fwdX * 1.3, this.pos.z + fwdZ * 1.3);
    const behind = this.world.heightAt(this.pos.x - fwdX * 1.3, this.pos.z - fwdZ * 1.3);
    const slopePitch = Math.atan2(behind - ahead, 2.6);
    this.slopePitch = slopePitch;

    // Downhill gravity boost on steep descents (e.g. Foldline Sky Bridge > 70 km/h naturally!)
    if (slopePitch > 0.025 && u >= -1) {
      u += Math.sin(slopePitch) * 14.5 * dt;
    }

    if (this.kickerCooldown > 0) this.kickerCooldown = Math.max(0, this.kickerCooldown - dt);
    if (kickerFn) {
      const kImp = kickerFn(this.pos.x, this.pos.z);
      if (kImp > 0 && !this.airborne && this.kickerCooldown <= 0 && u > 8) {
        this.vy = kImp * clamp(u / 26, 0.55, 1.35);
        this.airborne = true;
        this.airTime = 0;
        this.kickerCooldown = 0.9;
      }
      if (this.airborne) {
        this.airTime += dt;
        this.vy -= 19.6 * dt;
        this.pos.y += this.vy * dt;
        if (this.pos.y <= gy) {
          const impactVy = Math.abs(this.vy);
          this.pos.y = gy;
          this.vy = 0;
          this.airborne = false;
          // Distinct landing suspension dip: plush & deep on Cross-Toeff vs crisp & snappy on E-Scooter!
          const dipScale = this.rig.isScooter ? 0.011 : 0.026;
          const maxDip = this.rig.isScooter ? 0.095 : 0.24;
          this.suspVel -= clamp(impactVy * dipScale * 9.5, 0.5, maxDip * 14);
        }
      } else {
        this.pos.y += (gy - this.pos.y) * Math.min(1, dt * 15);
      }
    } else {
      this.airborne = false;
      this.vy = 0;
      this.pos.y += (gy - this.pos.y) * Math.min(1, dt * 14);
    }

    // Damped spring-mass suspension recovery
    const omega = this.rig.isScooter ? 22 : 12;
    const damp = this.rig.isScooter ? 0.72 : 0.62;
    const suspAcc = -omega * omega * this.suspDip - 2 * damp * omega * this.suspVel;
    this.suspVel += suspAcc * dt;
    this.suspDip = clamp(this.suspDip + this.suspVel * dt, this.rig.isScooter ? -0.10 : -0.25, 0.06);
    const left = this.world.heightAt(this.pos.x - rgtX * 0.8, this.pos.z - rgtZ * 0.8);
    const right = this.world.heightAt(this.pos.x + rgtX * 0.8, this.pos.z + rgtZ * 0.8);
    const slopeRoll = Math.atan2(right - left, 1.6);

    const latG = (u * this.yawRate) / 9.81;
    let rollTarget: number;
    if (this.rig.isBike) {
      const maxLean = this.rig.maxLeanRad ?? 0.489;
      const speedFactor = clamp(Math.abs(u) / 16, 0, 1);
      const steerLean = clamp((this.steerAngle / 0.34) * maxLean * (0.28 + 0.72 * speedFactor), -maxLean, maxLean);
      rollTarget = steerLean + slopeRoll * 0.35;
    } else {
      rollTarget = clamp(-latG * 0.04, -0.065, 0.065) + slopeRoll;
    }
    const pitchTarget = clamp(-accel * 0.004, -0.04, 0.05) + slopePitch;
    this.bodyRoll += (rollTarget - this.bodyRoll) * Math.min(1, dt * (this.rig.isBike ? 8.5 : 7));
    this.bodyPitch += (pitchTarget - this.bodyPitch) * Math.min(1, dt * 7);

    this.speed = u;
    this.lateralSpeed = lat;
    beta = Math.atan2(lat, Math.max(Math.abs(u), 0.5));
    this.driftAngle = speedAbs > 2.5 ? THREE.MathUtils.radToDeg(beta) : 0;
    this.slipRear = Math.abs(beta);
    this.wheelSpin += (u / WHEEL_R) * dt;
    this.applyToRig();
  }

  applyToRig() {
    const root = this.rig.root;
    root.position.set(this.pos.x, this.pos.y + this.suspDip, this.pos.z);
    root.rotation.set(0, this.heading, 0);
    this.rig.body.rotation.set(this.bodyPitch, 0, this.bodyRoll);
    if (this.rig.isBike) {
      if (this.rig.handlebar) this.rig.handlebar.rotation.set(0, this.steerAngle * 0.85, 0);
      if (this.rig.fppHandlebar) this.rig.fppHandlebar.rotation.set(0, this.steerAngle * 0.65, 0);
      if (this.rig.frontWheel) this.rig.frontWheel.rotation.set(this.wheelSpin, 0, 0);
      if (this.rig.rearWheel) this.rig.rearWheel.rotation.set(this.wheelSpin, 0, 0);
      return;
    }
    const w = this.rig.wheels;
    w.fl.rotation.set(this.wheelSpin, this.steerAngle, 0, "YXZ");
    w.fr.rotation.set(this.wheelSpin, this.steerAngle, 0, "YXZ");
    w.rl.rotation.set(this.wheelSpin, 0, 0);
    w.rr.rotation.set(this.wheelSpin, 0, 0);
    for (const c of this.rig.calipers) {
      if (c.name.endsWith("FL") || c.name.endsWith("FR")) c.rotation.set(0, this.steerAngle, 0);
    }
  }

  get drifting() {
    return (Math.abs(this.driftAngle) > 6 || this.driftBlend > 0.5) && this.kmh > 25;
  }
}
