import * as THREE from "three";

/** Sandros exakte 4 Kamera-Ansichten (Y / C) + Showcase fuer QA. */
export type CamMode = "Cockpit" | "Motorhaube" | "Verfolger Nah" | "Verfolger Fern" | "Showcase";
export const CAM_LABEL: Record<CamMode, string> = {
  Cockpit: "Cockpit", Motorhaube: "Motorhaube", "Verfolger Nah": "Verfolger Nah", "Verfolger Fern": "Verfolger Fern", Showcase: "Showcase",
};
const CYCLE: CamMode[] = ["Cockpit", "Motorhaube", "Verfolger Nah", "Verfolger Fern"];

export class SpringArmCamera {
  mode: CamMode = "Verfolger Nah";
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private vel = new THREE.Vector3();
  private lookVel = new THREE.Vector3();
  private smoothHeading = 0;
  private driftLag = 0;
  private fov = 58;
  private initialized = false;
  showcaseAngle = 0.7;
  showcaseDist = 6.2;
  showcaseHeight = 1.5;
  showcaseTargetY = 0.55;
  showcaseFov = 38;
  private tA = new THREE.Vector3();
  private tB = new THREE.Vector3();
  private tgt = new THREE.Vector3();
  private lk = new THREE.Vector3();

  constructor(public camera: THREE.PerspectiveCamera) {}

  cycle() {
    const i = CYCLE.indexOf(this.mode);
    this.mode = CYCLE[(i + 1) % CYCLE.length];
    this.initialized = false;
  }

  setMode(m: CamMode) { this.mode = m; this.initialized = false; }

  get isCockpit() { return this.mode === "Cockpit"; }

  private spring(cur: THREE.Vector3, vel: THREE.Vector3, target: THREE.Vector3, omega: number, dt: number) {
    const x = this.tA.copy(cur).sub(target);
    const tmp = this.tB.copy(vel).addScaledVector(x, omega).multiplyScalar(dt);
    const e = Math.exp(-omega * dt);
    cur.copy(target).addScaledVector(x.add(tmp), e);
    vel.addScaledVector(x, omega).multiplyScalar(e);
  }

  update(dt: number, carPos: THREE.Vector3, heading: number, speedKmh: number, driftAngleDeg: number, groundAt: (x: number, z: number) => number, _time: number,
    bodyPitch = 0, bodyRoll = 0, cockpitX = 0.34, cockpitY = 0.98, cockpitZ = -0.30, cockpitLookY = 0.62, hoodY = 1.10, hoodZ = 0.88, chaseDistScale = 1.0) {
    const cam = this.camera;
    const sp = Math.min(1, speedKmh / 240);
    const fx = Math.sin(heading), fz = Math.cos(heading);
    const rx = Math.cos(heading), rz = -Math.sin(heading);

    if (this.mode === "Showcase") {
      const a = this.showcaseAngle;
      cam.position.set(carPos.x + Math.sin(heading + a) * this.showcaseDist, carPos.y + this.showcaseHeight, carPos.z + Math.cos(heading + a) * this.showcaseDist);
      cam.lookAt(carPos.x, carPos.y + this.showcaseTargetY, carPos.z);
      if (Math.abs(cam.fov - this.showcaseFov) > 0.01) { cam.fov = this.showcaseFov; cam.updateProjectionMatrix(); }
      this.initialized = false;
      return;
    }

    if (this.mode === "Cockpit") {
      // Fahrer-Augenhoehe, Blick ueber Armaturenbrett/Lenkrad oder Motorrad-Lenker
      const leanLat = -Math.sin(bodyRoll) * cockpitY * 0.45;
      const ex = cockpitX + leanLat, ey = cockpitY * Math.cos(bodyRoll * 0.45), ez = cockpitZ;
      cam.position.set(carPos.x + rx * ex + fx * ez, carPos.y + ey - bodyPitch * ez, carPos.z + rz * ex + fz * ez);
      const look = this.lk.set(carPos.x + rx * ex + fx * 30, carPos.y + cockpitLookY - bodyPitch * 30, carPos.z + rz * ex + fz * 30);
      cam.up.set(Math.sin(bodyRoll) * rx, Math.cos(bodyRoll), Math.sin(bodyRoll) * rz);
      cam.lookAt(look);
      cam.up.set(0, 1, 0);
      this.fov += (68 + sp * 8 - this.fov) * Math.min(1, dt * 3);
      this.initialized = false;
    } else if (this.mode === "Motorhaube") {
      cam.position.set(carPos.x + fx * hoodZ, carPos.y + hoodY, carPos.z + fz * hoodZ);
      cam.lookAt(carPos.x + fx * 34, carPos.y + hoodY - 0.05, carPos.z + fz * 34);
      this.fov += (62 + sp * 10 - this.fov) * Math.min(1, dt * 3);
      this.initialized = false;
    } else {
      const far = this.mode === "Verfolger Fern";
      let dh = heading - this.smoothHeading;
      dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      if (!this.initialized) this.smoothHeading = heading;
      else this.smoothHeading += dh * Math.min(1, dt * (far ? 4.0 : 6.5));
      const lagTarget = THREE.MathUtils.clamp(-driftAngleDeg * 0.012, -0.35, 0.35);
      this.driftLag += (lagTarget - this.driftLag) * Math.min(1, dt * 3);
      const h = this.smoothHeading + this.driftLag;
      const dist = (far ? 10.5 + sp * 1.6 : 5.6 + sp * 0.9) * chaseDistScale;
      const height = (far ? 3.9 + sp * 0.3 : 1.75 + sp * 0.15) * (chaseDistScale < 0.9 ? 0.86 : 1.0);
      const target = this.tgt.set(carPos.x - Math.sin(h) * dist, carPos.y + height, carPos.z - Math.cos(h) * dist);
      const gy = groundAt(target.x, target.z) + 0.8;
      if (target.y < gy) target.y = gy;
      const lookAhead = far ? 7.0 : 5.0;
      const lookT = this.lk.set(carPos.x + fx * lookAhead, carPos.y + (far ? 1.1 : 0.8), carPos.z + fz * lookAhead);
      if (!this.initialized) {
        this.pos.copy(target); this.look.copy(lookT); this.vel.set(0, 0, 0); this.lookVel.set(0, 0, 0); this.initialized = true;
      }
      this.spring(this.pos, this.vel, target, far ? 5.5 : 8.5, dt);
      this.spring(this.look, this.lookVel, lookT, 10, dt);
      cam.position.copy(this.pos);
      cam.lookAt(this.look);
      const fovT = far ? 56 + sp * 12 : 60 + sp * 16;
      this.fov += (fovT - this.fov) * Math.min(1, dt * 3);
    }
    if (Math.abs(cam.fov - this.fov) > 0.01) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
  }
}
