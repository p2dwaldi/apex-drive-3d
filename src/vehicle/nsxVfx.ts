import * as THREE from "three";
import { NsxRig } from "./nsxModel";
import { NsxPhysics } from "./nsxPhysics";

function radialTexture(inner: string, mid: string, outer: string): THREE.CanvasTexture {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const g = c.getContext("2d")!;
  g.clearRect(0, 0, 128, 128);
  const grad = g.createRadialGradient(64, 64, 1, 64, 64, 58);
  grad.addColorStop(0.0, inner);
  grad.addColorStop(0.32, mid);
  grad.addColorStop(0.68, outer);
  grad.addColorStop(0.92, "rgba(0,0,0,0)");
  grad.addColorStop(1.0, "rgba(0,0,0,0)");
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function beamRoadTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas"); c.width = 128; c.height = 256;
  const g = c.getContext("2d")!;
  g.clearRect(0, 0, 128, 256);
  // Forward-stretching headlight beam pool (bright near bottom/car, widening and fading far ahead)
  const grad = g.createRadialGradient(64, 198, 4, 64, 120, 118);
  grad.addColorStop(0.0, "rgba(238,246,255,0.88)");
  grad.addColorStop(0.28, "rgba(225,238,255,0.48)");
  grad.addColorStop(0.62, "rgba(205,224,255,0.16)");
  grad.addColorStop(0.92, "rgba(180,208,255,0.02)");
  grad.addColorStop(1.0, "rgba(0,0,0,0)");
  g.fillStyle = grad; g.fillRect(0, 0, 128, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export class NsxVfx {
  skids: THREE.InstancedMesh;
  skidMax = 1400;
  skidHead = 0;
  private lastSkid = [new THREE.Vector3(1e9, 0, 0), new THREE.Vector3(1e9, 0, 0)];
  private mtx = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private flames: THREE.Mesh[] = [];
  private flameLightTex: THREE.Mesh[] = [];
  headPools: THREE.Mesh[] = [];
  headCones: THREE.Mesh[] = [];
  headSpot: THREE.SpotLight;
  contact: THREE.Mesh;
  tailGlow: THREE.Mesh;
  private tmp = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);

  private plasmaMode = false;
  constructor(public scene: THREE.Scene, public rig: NsxRig, private heightAt: (x: number, z: number) => number) {
    // Reifenspuren: Ring-Buffer, Zero-GC
    const geo = new THREE.PlaneGeometry(0.25, 0.62).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color: 0x0a0a0b, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    this.skids = new THREE.InstancedMesh(geo, mat, this.skidMax);
    this.skids.count = 0;
    this.skids.frustumCulled = false;
    this.skids.renderOrder = 2;
    this.skids.name = "Skidmarks";
    scene.add(this.skids);

    // Backfire-Flammen
    for (let i = 0; i < 2; i++) {
      const fg = new THREE.ConeGeometry(0.09, 0.55, 10, 1, true);
      fg.rotateX(-Math.PI / 2);
      fg.translate(0, 0, -0.27);
      const fm = new THREE.MeshBasicMaterial({ color: 0xff8a2a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
      const f = new THREE.Mesh(fg, fm);
      const core = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.3, 8, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.15), new THREE.MeshBasicMaterial({ color: 0x6fb6ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      f.add(core);
      f.visible = false;
      scene.add(f);
      this.flames.push(f);
      this.flameLightTex.push(core);
    }

    // Echter weitreichender Xenon-Scheinwerferkegel (SpotLight, 0 extra Shadow-Pass, beleuchtet Strasse 40-85 m voraus)
    this.headSpot = new THREE.SpotLight(0xeef6ff, 0, 95, 0.44, 0.65, 1.38);
    this.headSpot.castShadow = false;
    this.headSpot.name = "VehicleHeadlightSpot";
    scene.add(this.headSpot);
    scene.add(this.headSpot.target);

    // Weitreichende Scheinwerfer-Lichtteppiche auf nassem Asphalt (leuchten 4-40 m voraus)
    const poolTex = beamRoadTexture();
    for (let i = 0; i < 2; i++) {
      const pg = new THREE.PlaneGeometry(5.6, 36).rotateX(-Math.PI / 2);
      const pm = new THREE.MeshBasicMaterial({
        map: poolTex,
        color: 0xeef6ff,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      });
      const p = new THREE.Mesh(pg, pm);
      p.renderOrder = 3;
      p.visible = false;
      scene.add(p);
      this.headPools.push(p);
    }

    // Dezente volumetrische Scheinwerfer-Lichtkegel in Regen/Nebel
    const coneGeo = new THREE.ConeGeometry(2.4, 18.0, 14, 1, true);
    coneGeo.rotateX(-Math.PI / 2);
    coneGeo.translate(0, 0, 9.0);
    for (let i = 0; i < 2; i++) {
      const cm = new THREE.MeshBasicMaterial({
        color: 0xdceeff,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const cone = new THREE.Mesh(coneGeo, cm);
      cone.renderOrder = 4;
      cone.visible = false;
      scene.add(cone);
      this.headCones.push(cone);
    }

    // Kontaktschatten
    const cg = new THREE.PlaneGeometry(2.5, 5.0).rotateX(-Math.PI / 2);
    const cm = new THREE.MeshBasicMaterial({ map: radialTexture("rgba(0,0,0,0.68)", "rgba(0,0,0,0.38)", "rgba(0,0,0,0.08)"), transparent: true, depthWrite: false, opacity: 0.8 });
    this.contact = new THREE.Mesh(cg, cm);
    this.contact.renderOrder = 1;
    scene.add(this.contact);

    // Roter Schein der Ruecklichter auf nassem Asphalt
    const tg = new THREE.PlaneGeometry(3.0, 3.6).rotateX(-Math.PI / 2);
    this.tailGlow = new THREE.Mesh(tg, new THREE.MeshBasicMaterial({ map: radialTexture("rgba(255,42,20,0.72)", "rgba(255,24,12,0.28)", "rgba(220,15,8,0.05)"), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.tailGlow.renderOrder = 3;
    scene.add(this.tailGlow);
  }

  private addSkid(a: THREE.Vector3, b: THREE.Vector3) {
    const mid = this.tmp.copy(a).add(b).multiplyScalar(0.5);
    const ang = Math.atan2(b.x - a.x, b.z - a.z);
    const len = a.distanceTo(b);
    this.q.setFromAxisAngle(this.up, ang);
    this.mtx.compose(mid, this.q, new THREE.Vector3(1, 1, Math.max(0.3, len / 0.62 + 0.15)));
    const idx = this.skidHead % this.skidMax;
    this.skids.setMatrixAt(idx, this.mtx);
    this.skidHead++;
    this.skids.count = Math.min(this.skidHead, this.skidMax);
    this.skids.instanceMatrix.needsUpdate = true;
  }

  setRig(rig: NsxRig, plasma: boolean) {
    this.rig = rig;
    this.plasmaMode = plasma;
    const outerCol = plasma ? 0x2ae8ff : 0xff8a2a;
    const innerCol = plasma ? 0xffc864 : 0x6fb6ff;
    for (let i = 0; i < this.flames.length; i++) {
      (this.flames[i].material as THREE.MeshBasicMaterial).color.setHex(outerCol);
      (this.flameLightTex[i].material as THREE.MeshBasicMaterial).color.setHex(innerCol);
    }
    this.contact.scale.set(rig.isBike ? 0.38 : 1, 1, rig.isBike ? 0.48 : 1);
    this.lastSkid[0].set(1e9, 0, 0);
    this.lastSkid[1].set(1e9, 0, 0);
  }

  setWorld(heightAt: (x: number, z: number) => number) {
    this.heightAt = heightAt;
    this.skids.count = 0;
    this.skidHead = 0;
    this.lastSkid[0].set(1e9, 0, 0);
    this.lastSkid[1].set(1e9, 0, 0);
  }

  update(phys: NsxPhysics, nightFactor: number, wetness: number, headIntensity: number) {
    const rig = this.rig;
    rig.root.updateMatrixWorld(true);
    // Bremsschlussleuchten
    if (rig.brakeMat) rig.brakeMat.emissiveIntensity = phys.braking ? 2.4 : 0.15;
    if (rig.tailMat) rig.tailMat.emissiveIntensity = 0.45 + nightFactor * 1.15 + (phys.braking ? 0.85 : 0);
    if (rig.headMat) rig.headMat.emissiveIntensity = nightFactor < 0.05 ? 0.14 : Math.min(1.05, 0.55 + headIntensity * 0.38);

    // Spuren der Hinterraeder
    const slip = phys.drifting || (phys.slipRear > 0.16 && phys.kmh > 30) || (phys.braking && phys.kmh > 70);
    const rear = [rig.wheels.rl, rig.wheels.rr];
    for (let i = 0; i < 2; i++) {
      const wp = new THREE.Vector3();
      rear[i].getWorldPosition(wp);
      wp.y = this.heightAt(wp.x, wp.z) + 0.058;
      if (slip) {
        if (this.lastSkid[i].x < 1e8 && this.lastSkid[i].distanceTo(wp) > 0.35) {
          this.addSkid(this.lastSkid[i], wp);
          this.lastSkid[i].copy(wp);
        } else if (this.lastSkid[i].x > 1e8) this.lastSkid[i].copy(wp);
      } else this.lastSkid[i].set(1e9, 0, 0);
    }

    // Backfire
    const bf = phys.backfire;
    for (let i = 0; i < 2; i++) {
      const f = this.flames[i];
      const e = rig.exhausts[i];
      const wp = this.tmp.copy(e).applyMatrix4(rig.root.matrixWorld);
      f.position.copy(wp);
      f.quaternion.copy(rig.root.quaternion);
      const on = bf > 0;
      f.visible = on;
      if (on) {
        const k = bf / 0.16;
        const flick = 0.75 + 0.25 * Math.sin(bf * 180 + i);
        (f.material as THREE.MeshBasicMaterial).opacity = k * flick;
        ((this.flameLightTex[i]).material as THREE.MeshBasicMaterial).opacity = k;
        f.scale.setScalar(0.8 + (1 - k) * 0.9);
      }
    }

    // Echter Vorwaerts-Xenon-Scheinwerfer (SpotLight + Lichtteppich + dezenter Kegel)
    const fwd = new THREE.Vector3(Math.sin(phys.heading), 0, Math.cos(phys.heading));
    const right = new THREE.Vector3(Math.cos(phys.heading), 0, -Math.sin(phys.heading));
    const beamOn = nightFactor > 0.18;
    const beamPower = beamOn ? Math.min(18, Math.max(14, 14.2 * nightFactor * Math.min(1.25, Math.max(1.0, headIntensity)))) : 0;
    this.headSpot.visible = beamOn;
    this.headSpot.intensity = beamPower;
    if (beamOn) {
      const noseDist = rig.isBike ? 1.15 : 2.15;
      const lampH = rig.isBike ? 0.95 : 0.76;
      const sx = phys.pos.x + fwd.x * noseDist;
      const sz = phys.pos.z + fwd.z * noseDist;
      const sy = this.heightAt(sx, sz) + lampH;
      this.headSpot.position.set(sx, sy, sz);
      const tx = phys.pos.x + fwd.x * 42.0;
      const tz = phys.pos.z + fwd.z * 42.0;
      const ty = this.heightAt(tx, tz);
      this.headSpot.target.position.set(tx, ty, tz);
      this.headSpot.target.updateMatrixWorld();
    }

    for (let i = 0; i < 2; i++) {
      const side = rig.isBike ? 0 : (i === 0 ? -0.64 : 0.64);
      const p = this.headPools[i];
      const px = phys.pos.x + fwd.x * 19.5 + right.x * side * 1.65;
      const pz = phys.pos.z + fwd.z * 19.5 + right.z * side * 1.65;
      const py = this.heightAt(px, pz) + 0.085;
      p.position.set(px, py, pz);
      p.rotation.set(0, phys.heading, 0);
      const poolOpacity = nightFactor * (0.26 + wetness * 0.12);
      (p.material as THREE.MeshBasicMaterial).opacity = Math.min(0.38, poolOpacity);
      p.visible = beamOn && (!rig.isBike || i === 0);

      const cone = this.headCones[i];
      const cx = phys.pos.x + fwd.x * (rig.isBike ? 1.05 : 2.05) + right.x * side;
      const cz = phys.pos.z + fwd.z * (rig.isBike ? 1.05 : 2.05) + right.z * side;
      const cy = this.heightAt(cx, cz) + (rig.isBike ? 0.88 : 0.66);
      cone.position.set(cx, cy, cz);
      cone.rotation.set(0.055, phys.heading, 0);
      (cone.material as THREE.MeshBasicMaterial).opacity = Math.min(0.085, nightFactor * (0.045 + wetness * 0.035));
      cone.visible = false; // Kein flacher Kegel-Ring im Bild; echtes SpotLight + Road-Beam-Pools
    }

    // Kontaktschatten
    this.contact.position.set(phys.pos.x, this.heightAt(phys.pos.x, phys.pos.z) + 0.05, phys.pos.z);
    this.contact.rotation.set(0, phys.heading, 0);

    // Ruecklicht-Schein
    const tx = phys.pos.x - fwd.x * 3.2, tz = phys.pos.z - fwd.z * 3.2;
    this.tailGlow.position.set(tx, this.heightAt(tx, tz) + 0.064, tz);
    this.tailGlow.rotation.set(0, phys.heading, 0);
    (this.tailGlow.material as THREE.MeshBasicMaterial).opacity = nightFactor * wetness * (phys.braking ? 0.26 : 0.20);
  }
}
