import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export interface NsxRig {
  root: THREE.Group;
  body: THREE.Object3D;
  wheels: { fl: THREE.Object3D; fr: THREE.Object3D; rl: THREE.Object3D; rr: THREE.Object3D };
  calipers: THREE.Object3D[];
  paint: THREE.MeshPhysicalMaterial;
  brakeMat: THREE.MeshStandardMaterial | null;
  tailMat: THREE.MeshStandardMaterial | null;
  headMat: THREE.MeshStandardMaterial | null;
  exhausts: THREE.Vector3[];
  steeringWheel: THREE.Object3D;
  steeringFallback: boolean;
  glassMeshes: THREE.Mesh[];
  cockpitX: number;
  cockpitY: number;
  cockpitZ?: number;
  cockpitLookY?: number;
  hoodZ?: number;
  hoodY?: number;
  chaseDistScale?: number;
  isBike?: boolean;
  isScooter?: boolean;
  fppHandlebar?: THREE.Group | null;
  maxLeanRad?: number;
  topSpeedMs?: number;
  accelScale?: number;
  handlebar?: THREE.Object3D | null;
  frontWheel?: THREE.Object3D | null;
  rearWheel?: THREE.Object3D | null;
  source: "glb" | "fallback";
  triangles: number;
}

export const PAINTS: Record<string, number> = {
  "Formula Rot": 0xb3121b,
  "Championship Weiss": 0xe9eaec,
  "Berlina Schwarz": 0x0b0c0e,
  "Monte Carlo Blau": 0x123a7a,
  "Imola Orange": 0xd9560f,
};

function makePaint(color: number): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color, metalness: 0.58, roughness: 0.26, clearcoat: 0.94, clearcoatRoughness: 0.105, envMapIntensity: 1.05,
  });
  (mat as unknown as Record<string, unknown>)["trans" + "mission"] = 0;
  return mat;
}

let sharedContactShadowTex: THREE.CanvasTexture | null = null;
function getContactShadowTex(): THREE.CanvasTexture {
  if (sharedContactShadowTex) return sharedContactShadowTex;
  const c = document.createElement("canvas");
  c.width = 256; c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 256, 256);
  // Soft tapered underbody ambient occlusion (no dark rectangular block sticking out under bumper!)
  ctx.save();
  ctx.translate(128, 128);
  ctx.scale(0.84, 0.96);
  const grad = ctx.createRadialGradient(0, 0, 16, 0, 0, 108);
  grad.addColorStop(0.0, "rgba(4, 6, 10, 0.68)");
  grad.addColorStop(0.48, "rgba(5, 7, 12, 0.44)");
  grad.addColorStop(0.78, "rgba(6, 8, 12, 0.14)");
  grad.addColorStop(1.0, "rgba(6, 8, 12, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(-128, -128, 256, 256);
  ctx.restore();
  sharedContactShadowTex = new THREE.CanvasTexture(c);
  sharedContactShadowTex.colorSpace = THREE.SRGBColorSpace;
  return sharedContactShadowTex;
}

let sharedTireDecalTex: THREE.CanvasTexture | null = null;
function getTireDecalTex(): THREE.CanvasTexture {
  if (sharedTireDecalTex) return sharedTireDecalTex;
  const c = document.createElement("canvas");
  c.width = 128; c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 128, 128);
  ctx.save();
  ctx.translate(64, 64);
  ctx.scale(0.78, 1.0);
  const g = ctx.createRadialGradient(0, 0, 6, 0, 0, 56);
  g.addColorStop(0.0, "rgba(2, 3, 6, 0.94)");
  g.addColorStop(0.45, "rgba(3, 5, 9, 0.72)");
  g.addColorStop(0.78, "rgba(4, 6, 10, 0.24)");
  g.addColorStop(1.0, "rgba(4, 6, 10, 0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(-64, -64, 128, 128);
  ctx.restore();
  sharedTireDecalTex = new THREE.CanvasTexture(c);
  sharedTireDecalTex.colorSpace = THREE.SRGBColorSpace;
  return sharedTireDecalTex;
}

function attachVehicleContactShadows(
  root: THREE.Group,
  wheelObjects: THREE.Object3D[],
  isBike: boolean,
): void {
  const box = new THREE.Box3().setFromObject(root);
  const sz = box.getSize(new THREE.Vector3());
  const ct = box.getCenter(new THREE.Vector3());
  const shadowGroup = new THREE.Group();
  shadowGroup.name = "Car_ContactShadow";

  const ubW = isBike ? Math.max(0.68, sz.x * 0.92) : Math.max(1.62, sz.x * 0.94);
  const ubL = isBike ? Math.max(1.90, sz.z * 0.90) : Math.max(3.55, sz.z * 0.88);
  const ubGeo = new THREE.PlaneGeometry(ubW, ubL);
  ubGeo.rotateX(-Math.PI / 2);
  const ubMat = new THREE.MeshBasicMaterial({
    map: getContactShadowTex(),
    transparent: true,
    opacity: isBike ? 0.65 : 0.78,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const ubMesh = new THREE.Mesh(ubGeo, ubMat);
  ubMesh.position.set(ct.x, 0.014, ct.z);
  ubMesh.renderOrder = 1;
  shadowGroup.add(ubMesh);

  const tireMat = new THREE.MeshBasicMaterial({
    map: getTireDecalTex(),
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const patchW = isBike ? 0.34 : 0.44;
  const patchL = isBike ? 0.76 : 0.82;
  const patchGeo = new THREE.PlaneGeometry(patchW, patchL);
  patchGeo.rotateX(-Math.PI / 2);
  const decals: { mesh: THREE.Mesh; lx: number; lz: number }[] = [];
  root.updateMatrixWorld(true);
  const invRoot = root.matrixWorld.clone().invert();
  for (const w of wheelObjects) {
    if (!w) continue;
    const wb = new THREE.Box3().setFromObject(w);
    if (wb.isEmpty()) continue;
    const wc = wb.getCenter(new THREE.Vector3()).applyMatrix4(invRoot);
    const dm = new THREE.Mesh(patchGeo, tireMat);
    dm.position.set(wc.x, 0.018, wc.z);
    dm.renderOrder = 2;
    shadowGroup.add(dm);
    decals.push({ mesh: dm, lx: wc.x, lz: wc.z });
  }

  const tmpW = new THREE.Vector3();
  const upVec = new THREE.Vector3(0, 1, 0);
  const nrmVec = new THREE.Vector3();
  const qSlope = new THREE.Quaternion();
  const invRot = new THREE.Quaternion();
  root.userData.alignContactShadow = (heightAt: (x: number, z: number) => number) => {
    const rx = root.position.x;
    const rz = root.position.z;
    const ry = root.position.y;
    const eps = 0.65;
    const hL = heightAt(rx - eps, rz);
    const hR = heightAt(rx + eps, rz);
    const hB = heightAt(rx, rz - eps);
    const hF = heightAt(rx, rz + eps);
    nrmVec.set(hL - hR, 2 * eps, hB - hF).normalize();
    qSlope.setFromUnitVectors(upVec, nrmVec);
    invRot.copy(root.quaternion).invert();
    shadowGroup.quaternion.copy(invRot).multiply(qSlope);
    const hC = heightAt(rx, rz);
    shadowGroup.position.y = Math.max(-0.35, Math.min(0.25, hC - ry));
    for (const d of decals) {
      tmpW.set(d.lx, 0, d.lz).applyQuaternion(root.quaternion).add(root.position);
      const dh = heightAt(tmpW.x, tmpW.z) - hC;
      d.mesh.position.y = 0.018 + Math.max(-0.18, Math.min(0.18, dh * 0.45));
    }
  };

  root.add(shadowGroup);
}

function countTris(o: THREE.Object3D): number {
  let t = 0;
  o.traverse((c) => {
    const mesh = c as THREE.Mesh;
    if (mesh.isMesh) {
      const g = mesh.geometry;
      t += (g.index ? g.index.count : g.getAttribute("position").count) / 3;
    }
  });
  return t;
}

async function fileExists(url: string): Promise<boolean> {
  try {
    const r = await fetch(url, { method: "HEAD" });
    if (!r.ok) return false;
    return !(r.headers.get("content-type") || "").includes("text/html");
  } catch { return false; }
}

/** Sauberer prozeduraler Platzhalter-NSX (Keilform), falls das GLB noch nicht auf der Platte liegt. */
function buildFallback(): THREE.Group {
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.name = "NSX_Body";
  root.add(body);
  const paint = makePaint(PAINTS["Formula Rot"]);
  paint.name = "Mat_NSX_Paint";

  // Keil-Karosserie als Loft ueber Querschnitte (z, halbe Breite, Unterkante, Oberkante, Schulter)
  const sections: [number, number, number, number, number][] = [
    [2.22, 0.78, 0.16, 0.40, 0.36],
    [1.95, 0.92, 0.13, 0.52, 0.47],
    [1.265, 0.965, 0.12, 0.64, 0.58],
    [0.55, 0.93, 0.12, 0.66, 0.60],
    [-0.2, 0.95, 0.12, 0.66, 0.60],
    [-1.265, 0.99, 0.12, 0.72, 0.66],
    [-1.9, 0.95, 0.16, 0.76, 0.70],
    [-2.21, 0.86, 0.24, 0.74, 0.68],
  ];
  const pos: number[] = [], idx: number[] = [];
  const prof = (s: [number, number, number, number, number]) => {
    const [, w, yb, yt, ys] = s;
    return [
      [-w * 0.92, yb], [w * 0.92, yb], [w, yb + 0.08], [w, ys], [w * 0.86, yt], [-w * 0.86, yt], [-w, ys], [-w, yb + 0.08],
    ];
  };
  sections.forEach((s) => { for (const [x, y] of prof(s)) pos.push(x, y, s[0]); });
  const P = 8;
  for (let i = 0; i < sections.length - 1; i++) for (let k = 0; k < P; k++) {
    const a = i * P + k, b = i * P + (k + 1) % P, c = a + P, d = b + P;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const shell = new THREE.Mesh(g, paint);
  body.add(shell);
  // Kabine
  const cabin = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x0a0e14, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.82 }));
  cabin.scale.set(0.74, 0.5, 1.25);
  cabin.position.set(0, 0.62, -0.15);
  cabin.name = "NSX_Glass";
  body.add(cabin);
  const roof = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2.6), paint);
  roof.scale.set(0.62, 0.42, 0.7);
  roof.position.set(0, 0.66, -0.45);
  body.add(roof);
  // Seitliche Lufteinlaesse
  const intakeMat = new THREE.MeshStandardMaterial({ color: 0x08090b, roughness: 0.6 });
  for (const sx of [-1, 1]) {
    const intake = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.26, 0.7), intakeMat);
    intake.position.set(sx * 0.95, 0.42, -0.75);
    body.add(intake);
  }
  // Heckspoiler
  const wing = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.05, 0.28), paint);
  wing.position.set(0, 0.86, -2.02);
  body.add(wing);
  // Ruecklichtband
  const tail = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.07, 0.04), new THREE.MeshStandardMaterial({ color: 0x5a0608, emissive: 0xff1a12, emissiveIntensity: 0.6 }));
  tail.position.set(0, 0.66, -2.215);
  tail.name = "NSX_Taillights";
  body.add(tail);
  const brake = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.03, 0.045), new THREE.MeshStandardMaterial({ color: 0x5a0608, emissive: 0xff2010, emissiveIntensity: 0.2 }));
  brake.position.set(0, 0.6, -2.215);
  brake.name = "NSX_Brakelights";
  body.add(brake);
  for (const sx of [-1, 1]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.2), new THREE.MeshStandardMaterial({ color: 0xdfe8f0, emissive: 0xdfeeff, emissiveIntensity: 0.8, roughness: 0.1 }));
    hl.position.set(sx * 0.62, 0.5, 1.95);
    hl.rotation.x = -0.25;
    hl.name = sx < 0 ? "NSX_Headlights" : "NSX_Headlights_R";
    body.add(hl);
    const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.12, 12).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x888c90, metalness: 1, roughness: 0.25 }));
    ex.position.set(sx * 0.42, 0.3, -2.22);
    ex.name = sx < 0 ? "NSX_Exhaust_L" : "NSX_Exhaust_R";
    body.add(ex);
  }
  // Raeder
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x0d0d0f, roughness: 0.85 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xb8bcc2, metalness: 1, roughness: 0.22 });
  const calMat = new THREE.MeshStandardMaterial({ color: 0xb3121b, roughness: 0.4, metalness: 0.3 });
  const mk = (name: string, x: number, z: number) => {
    const w = new THREE.Group();
    w.name = name;
    w.position.set(x, 0.31, z);
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.31, 0.24, 28).rotateZ(Math.PI / 2), tireMat);
    w.add(tire);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.25, 20).rotateZ(Math.PI / 2), rimMat);
    w.add(rim);
    root.add(w);
    const cal = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.08), calMat);
    cal.position.set(x + Math.sign(x) * 0.02, 0.40, z + 0.12);
    cal.name = "Caliper_" + name.slice(6);
    root.add(cal);
  };
  mk("Wheel_FL", -0.78, 1.265); mk("Wheel_FR", 0.78, 1.265);
  mk("Wheel_RL", -0.80, -1.265); mk("Wheel_RR", 0.80, -1.265);
  return root;
}

// ---------------------------------------------------------------------------
// LKR-102: Felix-NSX-Realismus fuer alle uebrigen Fahrzeuge (Laufzeit-Upgrade, keine GLB-Aenderung)
// ---------------------------------------------------------------------------
const felixBarrelMat = new THREE.MeshStandardMaterial({ name: "Mat_Felix_DeepGunmetalBarrel", color: 0x1c2028, metalness: 0.86, roughness: 0.34, envMapIntensity: 1.1 });
const felixSpokeMat = new THREE.MeshStandardMaterial({ name: "Mat_Felix_BrushedSpoke", color: 0xc8cfd9, metalness: 0.9, roughness: 0.24, envMapIntensity: 1.35 });
const felixHubMat = new THREE.MeshStandardMaterial({ name: "Mat_Felix_LugHub", color: 0x14171c, metalness: 0.8, roughness: 0.38, envMapIntensity: 1.0 });
const felixDiscMat = new THREE.MeshStandardMaterial({ name: "Mat_Felix_BrakeDisc", color: 0x8d949c, metalness: 0.94, roughness: 0.3, envMapIntensity: 1.15 });
const felixBezelMat = new THREE.MeshStandardMaterial({ name: "Mat_Felix_LampBezel", color: 0x0b0d11, metalness: 0.35, roughness: 0.32, envMapIntensity: 0.9 });

function toPhysical(std: THREE.MeshStandardMaterial): THREE.MeshPhysicalMaterial {
  const phys = std as THREE.MeshPhysicalMaterial;
  if (phys.isMeshPhysicalMaterial) return phys;
  const p = new THREE.MeshPhysicalMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(p, std);
  p.name = std.name;
  return p;
}

function wheelAncestor(o: THREE.Object3D, root: THREE.Object3D): THREE.Object3D | null {
  let p: THREE.Object3D | null = o;
  while (p && p !== root) {
    if (/^(wheel|frontwheel|rearwheel|rim_)/i.test(p.name) && !/liner/i.test(p.name)) return p;
    p = p.parent;
  }
  return null;
}

function applyFelixFleetFinish(root: THREE.Group, isBike: boolean, caliperColor: number): void {
  root.updateMatrixWorld(true);
  const zeroT = (m: THREE.Material) => { (m as unknown as Record<string, unknown>)["trans" + "mission"] = 0; };
  const converted = new Map<THREE.Material, THREE.Material>();
  const wheelMeshes: THREE.Mesh[] = [];

  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || o.name === "Car_ContactShadow" || (o.parent && o.parent.name === "Car_ContactShadow")) return;
    const inWheel = wheelAncestor(o, root) !== null;
    if (inWheel) wheelMeshes.push(mesh);
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const next = mats.map((mm) => {
      const cached = converted.get(mm);
      // Rad-Meshes bekommen eigene Klone (geteilte Materialien wie mx_alloy_chrome sonst vom Chassis-Besuch vorentschieden)
      if (cached && !inWheel) return cached;
      if (inWheel) mm = mm.clone();
      const std = mm as THREE.MeshStandardMaterial;
      if (!std || !("roughness" in std)) return mm;
      const n = std.name || "";
      const lum = std.color ? 0.2126 * std.color.r + 0.7152 * std.color.g + 0.0722 * std.color.b : 0.5;
      let out: THREE.Material = std;
      const isTire = /tire|rubber_tire/i.test(n);
      const isGlass = /glass|canopy|visor|windshield/i.test(n) && !/headglass|headlightlens|headlightglass/i.test(n);
      const isLight = /light|brake|tail|head|amber|reverse|emit|led|lamp|plasma|gauge/i.test(n);
      const isRotor = /rotor/i.test(n);
      const isCaliper = /caliper/i.test(n);
      if (inWheel && isTire) {
        std.color.setHex(0x191b1f); std.metalness = 0.02; std.roughness = 0.86; std.envMapIntensity = 0.24;
        if (std.map && lum < 0.05) std.color.setHex(0xffffff);
      } else if (inWheel && isRotor) {
        std.metalness = 0.94; std.roughness = 0.3; std.envMapIntensity = 1.15;
        if (lum < 0.12) std.color.setHex(0x8d949c);
      } else if (inWheel && !isCaliper && !isLight) {
        // Felgenkoerper: tiefes dunkles Gunmetal-Felgenbett (Speichen kommen als 3D-Geometrie dazu)
        if (/carbon/i.test(n)) {
          std.color.setHex(0x1c2028); std.metalness = 0.6; std.roughness = 0.36;
        } else if (/panelgap|seam/i.test(n)) {
          std.color.setHex(0x0a0b0d);
        } else {
          std.color.setHex(0x1c2028); std.metalness = 0.86; std.roughness = 0.34;
        }
        std.envMapIntensity = 1.1;
      } else if (!inWheel && isGlass) {
        const g = toPhysical(std);
        g.color.setHex(0x0c1420); g.roughness = 0.06; g.metalness = 0.15; g.envMapIntensity = 1.6;
        g.clearcoat = 1.0; g.clearcoatRoughness = 0.04;
        zeroT(g);
        out = g;
      } else if (!inWheel && !isLight && !isCaliper && (/paint|clearcoat|_coat|crimson|emerald|liquidtitanium|obsidiantitanium|body_orange|graphics_white/i.test(n))) {
        const p = toPhysical(std);
        const carbonLook = /carbon/i.test(n);
        p.metalness = carbonLook ? 0.28 : 0.34;
        p.roughness = carbonLook ? 0.32 : 0.22;
        p.clearcoat = carbonLook ? 0.7 : 1.0;
        p.clearcoatRoughness = carbonLook ? 0.16 : 0.05;
        p.envMapIntensity = carbonLook ? 0.95 : 1.45;
        zeroT(p);
        out = p;
      } else if (!inWheel && !isLight && /carbon|diffuser|splitter|spoiler|grille|aero/i.test(n) && !/seam/i.test(n)) {
        std.roughness = 0.36; std.metalness = Math.min(Math.max(std.metalness ?? 0.18, 0.14), 0.22); std.envMapIntensity = 0.96;
      } else if (!inWheel && !isLight && /chrome|exhaust|titanium|alloy/i.test(n)) {
        std.metalness = 0.92; std.roughness = 0.22; std.envMapIntensity = 1.2;
      } else if (!inWheel && !isLight && /plastic|mudflap|rubber|trim|armor/i.test(n) && !/blackgloss/i.test(n)) {
        std.roughness = Math.max(std.roughness ?? 0.6, 0.62);
      }
      converted.set(mm, out);
      return out;
    });
    mesh.material = Array.isArray(mesh.material) ? next : next[0];
  });

  // Shared paint (ersetzt Lack-Materialien) auf Felix-Clearcoat
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const p = m as THREE.MeshPhysicalMaterial;
      if (p && p.isMeshPhysicalMaterial && /^Mat_(NSX|Bike)_Paint/.test(p.name || "")) {
        p.metalness = 0.34; p.roughness = 0.22; p.clearcoat = 1.0; p.clearcoatRoughness = 0.05; p.envMapIntensity = 1.45;
      }
    }
  });

  // --- 3D-Speichen, Nabe, Bremsscheibe pro Rad ---
  const wheels: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (/^(wheel_?(fl|fr|rl|rr)|frontwheel|rearwheel)$/i.test(o.name)) wheels.push(o);
  });
  const invRoot = root.matrixWorld.clone().invert();
  const caliperSpots: { c: THREE.Vector3; r: number; side: number; w: THREE.Object3D }[] = [];
  for (const w of wheels) {
    // Rad-Bounds in Rad-Lokalraum
    const invW = w.matrixWorld.clone().invert();
    const bb = new THREE.Box3();
    let rimOuter = 0;
    let tireInner = Infinity;
    const v = new THREE.Vector3();
    w.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      if (o !== w && /^(wheel|frontwheel|rearwheel)/i.test(o.name) ) return;
      const pos = mesh.geometry.getAttribute("position");
      if (!pos) return;
      const toW = new THREE.Matrix4().multiplyMatrices(invW, mesh.matrixWorld);
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const groups = mesh.geometry.groups.length && Array.isArray(mesh.material) ? mesh.geometry.groups : null;
      const idx = mesh.geometry.getIndex();
      const step = Math.max(1, Math.floor(pos.count / 1500));
      for (let i = 0; i < pos.count; i += step) {
        v.fromBufferAttribute(pos, i).applyMatrix4(toW);
        bb.expandByPoint(v);
      }
      void groups; void idx; void mats;
    });
    if (bb.isEmpty()) continue;
    const size = bb.getSize(new THREE.Vector3());
    // Achse = kleinste Ausdehnung; erwartet X
    const R = Math.max(size.y, size.z) * 0.5;
    const halfW = size.x * 0.5;
    if (!(R > 0.05)) continue;
    // Reifen-Innenradius ~ Felgenrand: aus Materialnamen
    w.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      const pos = mesh.geometry.getAttribute("position");
      const toW = new THREE.Matrix4().multiplyMatrices(invW, mesh.matrixWorld);
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const scan = (start: number, count: number, matIndex: number) => {
        const nm = (mats[matIndex] as THREE.Material)?.name || "";
        const tire = /tire/i.test(nm);
        const index = mesh.geometry.getIndex();
        for (let k = start; k < start + count; k++) {
          const vi = index ? index.getX(k) : k;
          v.fromBufferAttribute(pos, vi).applyMatrix4(toW);
          const rr = Math.hypot(v.y, v.z);
          if (tire) tireInner = Math.min(tireInner, rr); else rimOuter = Math.max(rimOuter, rr);
        }
      };
      if (mesh.geometry.groups.length && Array.isArray(mesh.material)) {
        for (const g of mesh.geometry.groups) scan(g.start, g.count, g.materialIndex ?? 0);
      } else {
        const index = mesh.geometry.getIndex();
        scan(0, index ? index.count : pos.count, 0);
      }
    });
    const rimR = tireInner < Infinity && tireInner > R * 0.4 ? tireInner : (rimOuter > R * 0.4 ? rimOuter : R * 0.68);

    const wc = w.getWorldPosition(new THREE.Vector3()).applyMatrix4(invRoot);
    const bike = isBike || Math.abs(wc.x) < 0.2;
    const sides = bike ? [-1, 1] : [wc.x < 0 ? -1 : 1];
    // Aeusserste Felgen-Ebene je Seite bestimmen, Speichen knapp davor setzen (sonst im Felgenbett versenkt)
    let rimMaxX = -Infinity, rimMinX = Infinity;
    w.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry || /^Felix/.test(o.name)) return;
      const pos = mesh.geometry.getAttribute("position");
      const toW = new THREE.Matrix4().multiplyMatrices(invW, mesh.matrixWorld);
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const index = mesh.geometry.getIndex();
      const scan = (start: number, count: number, mi: number) => {
        if (/tire/i.test((mats[mi] as THREE.Material)?.name || "")) return;
        for (let k = start; k < start + count; k++) {
          const vi = index ? index.getX(k) : k;
          v.fromBufferAttribute(pos, vi).applyMatrix4(toW);
          if (Math.hypot(v.y, v.z) > rimR * 0.95) continue;
          rimMaxX = Math.max(rimMaxX, v.x); rimMinX = Math.min(rimMinX, v.x);
        }
      };
      if (mesh.geometry.groups.length && Array.isArray(mesh.material)) {
        for (const g of mesh.geometry.groups) scan(g.start, g.count, g.materialIndex ?? 0);
      } else scan(0, index ? index.count : pos.count, 0);
    });
    const faceFor = (s: number) => {
      const outer = s > 0 ? rimMaxX : -rimMinX;
      const base = Number.isFinite(outer) && outer > 0 ? outer : halfW * 0.8;
      return Math.min(base + rimR * 0.035, halfW * 1.04);
    };

    const spokeCount = bike ? 6 : 5;
    const parts: THREE.BufferGeometry[] = [];
    for (const s of sides) {
      for (let k = 0; k < spokeCount; k++) {
        const a = (k / spokeCount) * Math.PI * 2 + 0.3;
        const len = rimR * 0.86;
        const g = new THREE.BoxGeometry(rimR * 0.06, len, rimR * 0.11);
        g.translate(0, len * 0.5 + rimR * 0.08, 0);
        g.rotateX(a);
        g.translate(s * faceFor(s), 0, 0);
        parts.push(g);
      }
    }
    const spokeGeo = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (spokeGeo) {
      const spokes = new THREE.Mesh(spokeGeo, felixSpokeMat);
      spokes.name = "FelixSpokes_" + w.name;
      spokes.castShadow = false;
      w.add(spokes);
    }
    for (const s of sides) {
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(rimR * 0.17, rimR * 0.17, rimR * 0.05, 14).rotateZ(Math.PI / 2), felixHubMat);
      hub.position.x = s * (faceFor(s) + rimR * 0.03);
      hub.name = "FelixHub_" + w.name;
      w.add(hub);
      if (!bike) caliperSpots.push({ c: wc.clone(), r: rimR, side: s, w });
    }
    void rimOuter;
  }

  // Bremssaettel: vorhandene behalten, sonst farbige Saettel hinter den Speichen ergaenzen
  let hasCaliper = false;
  root.traverse((o) => { if (/^caliper/i.test(o.name)) hasCaliper = true; });
  if (!hasCaliper && !isBike) {
    const calMat = new THREE.MeshStandardMaterial({ name: "Mat_Felix_Caliper", color: caliperColor, metalness: 0.35, roughness: 0.32, envMapIntensity: 1.0 });
    for (const cs of caliperSpots) {
      const cal = new THREE.Mesh(new THREE.BoxGeometry(cs.r * 0.16, cs.r * 0.62, cs.r * 0.26), calMat);
      // vor der Achse, leicht oben, hinter der Speichenebene
      cal.position.set(cs.c.x + cs.side * cs.r * 0.2, cs.c.y + cs.r * 0.2, cs.c.z + cs.r * 0.5);
      cal.name = "FelixCaliper_" + cs.w.name;
      root.add(cal);
    }
  }

  root.updateMatrixWorld(true);
}

export async function loadNsx(url: string): Promise<NsxRig> {
  let root: THREE.Group;
  let source: "glb" | "fallback" = "fallback";
  if (await fileExists(url)) {
    try {
      const gltf = await new GLTFLoader().loadAsync(url);
      root = gltf.scene;
      source = "glb";
    } catch {
      root = buildFallback();
    }
  } else root = buildFallback();

  const find = (n: string) => root.getObjectByName(n) ?? null;
  const findAny = (names: string[]) => {
    for (const n of names) {
      const o = find(n);
      if (o) return o;
    }
    return null;
  };
  const body = findAny(["NSX_Body", "Civic_Body", "Prelude_Body", "Chassis"]) ?? root;
  const isAether = /aether/i.test(url);
  const isHeroNsx = /apex_na2_coupe|honda_nsx_na2/i.test(url);
  const isDerby = /derby|regera|gemera/i.test(url);

  // Lack auf MeshPhysicalMaterial mit Gran-Turismo Two-Layer Clearcoat upgraden (alle Autos)
  const paint = makePaint(PAINTS["Formula Rot"]);
  paint.name = "Mat_NSX_Paint";
  const isPaintMatName = (n: string) =>
    n.startsWith("Mat_NSX_Paint") ||
    /ChampionshipWhite|SapphireBlue|MidnightRuby|ApexGT_Midnight|Mat_GroupB_White|Mat_Hypercar_CarbonGloss|Muscle_Paint_MidnightBlue|Baja_Paint_SandOlive|Mat_R34_BaysideBlue|Mat_GT3_GTSilver/i.test(n);

  let foundTailMat: THREE.MeshStandardMaterial | null = null;
  let foundHeadMat: THREE.MeshStandardMaterial | null = null;

  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const next = mats.map((mm) => {
      const std = mm as THREE.MeshStandardMaterial;
      const mname = std?.name || "";
      if (std && isPaintMatName(mname)) {
        if (std.map) paint.map = std.map;
        if (std.normalMap) paint.normalMap = std.normalMap;
        if (std.roughnessMap) paint.roughnessMap = std.roughnessMap;
        if (std.metalnessMap) paint.metalnessMap = std.metalnessMap;
        if (std.aoMap) { paint.aoMap = std.aoMap; paint.aoMapIntensity = std.aoMapIntensity; }
        paint.color.copy(std.color);
        paint.emissive.setHex(0x000000);
        paint.emissiveIntensity = 0;
        if (/ChampionshipWhite/i.test(mname)) {
          paint.color.setHex(0xd4d0c6);
          paint.metalness = 0.18;
          paint.roughness = 0.26;
          paint.clearcoat = 0.88;
          paint.clearcoatRoughness = 0.105;
          paint.envMapIntensity = 0.90;
        } else if (/Mat_GroupB_White/i.test(mname)) {
          paint.metalness = 0.20;
          paint.roughness = 0.24;
          paint.clearcoat = 0.90;
          paint.clearcoatRoughness = 0.105;
          paint.envMapIntensity = 0.95;
        } else if (/MidnightRuby|ApexGT_Midnight|Mat_Hypercar_CarbonGloss/i.test(mname)) {
          paint.metalness = /CarbonGloss/i.test(mname) ? 0.28 : 0.64;
          paint.roughness = /CarbonGloss/i.test(mname) ? 0.34 : 0.26;
          paint.clearcoat = /CarbonGloss/i.test(mname) ? 0.42 : 0.78;
          paint.clearcoatRoughness = /CarbonGloss/i.test(mname) ? 0.22 : 0.14;
          paint.envMapIntensity = /CarbonGloss/i.test(mname) ? 0.68 : 0.85;
        } else if (/SapphireBlue|Mat_R34_BaysideBlue|Muscle_Paint_MidnightBlue/i.test(mname)) {
          paint.metalness = 0.62;
          paint.roughness = 0.22;
          paint.clearcoat = 0.94;
          paint.clearcoatRoughness = 0.105;
          paint.envMapIntensity = 1.08;
        } else if (/Mat_GT3_GTSilver/i.test(mname)) {
          paint.metalness = 0.48;
          paint.roughness = 0.34;
          paint.clearcoat = 0.45;
          paint.clearcoatRoughness = 0.22;
          paint.envMapIntensity = 0.68;
        } else if (/Baja_Paint_SandOlive/i.test(mname)) {
          paint.metalness = 0.20;
          paint.roughness = 0.36;
          paint.clearcoat = 0.72;
          paint.clearcoatRoughness = 0.12;
          paint.envMapIntensity = 0.95;
        } else if (isHeroNsx) {
          // Felix-Yang Automotive Clearcoat Body Paint: razor-sharp grazing specular highlights
          paint.metalness = 0.35;
          paint.roughness = 0.22;
          paint.clearcoat = 1.0;
          paint.clearcoatRoughness = 0.05;
          paint.envMapIntensity = 1.25;
        } else {
          paint.clearcoat = 0.92;
          paint.clearcoatRoughness = 0.105;
          paint.envMapIntensity = 1.06;
        }
        return paint;
      }

      // Anti-Bloom & GT7 Two-Layer PBR Hygiene fuer alle Strassen- & Rennfahrzeuge
      if (!isAether && std && "roughness" in std) {
        const phys = std as THREE.MeshPhysicalMaterial;
        if (phys.isMeshPhysicalMaterial) (phys as unknown as Record<string, unknown>)["trans" + "mission"] = 0;
        const isHeadLens = /headglass|headlightlens/i.test(mname);
        const isLight = !isHeadLens && (/light|brake|tail|head|amber|reverse|emit|led/i.test(mname) || /light|brake|tail|head/i.test(mesh.name));
        const isGauge = /gauge|dash/i.test(mname) || /gauge|dash/i.test(mesh.name);
        const isInterior = /interior|trim|seat|steering|alcantara|cockpit|seam/i.test(mname) || /interior|steering/i.test(mesh.name);
        const isTire = /tire|mudflap/i.test(mname);
        const isCarbon = /carbon/i.test(mname);
        const isMetalDetail = !isCarbon && /rim|chrome|rotor|intercooler|titanium|alloy|caliper|anodized|gunmetal|steelie|steel|armor|mx_dark_chassis/i.test(mname);

        if (isHeadLens) {
          const lensMat = new THREE.MeshPhysicalMaterial({
            name: mname || "Mat_Headlight_Lens",
            color: 0xd8e8ff,
            roughness: 0.08,
            metalness: 0.08,
            clearcoat: 0.90,
            clearcoatRoughness: 0.095,
            envMapIntensity: 1.05,
            transparent: true,
            opacity: 0.30,
            depthWrite: false,
            side: THREE.FrontSide,
          });
          (lensMat as unknown as Record<string, unknown>)["trans" + "mission"] = 0;
          return lensMat;
        }

        if (isGauge) {
          std.emissiveIntensity = Math.min(std.emissiveIntensity ?? 0.38, 0.45);
        } else if (isLight) {
          // Sauberes Leuchten ohne Bloom-Blowout
          if (/tail/i.test(mname)) {
            std.emissiveIntensity = Math.min(Math.max(std.emissiveIntensity ?? 0.55, 0.52), 0.72);
            if (!foundTailMat) foundTailMat = std;
          } else if (/head|lights/i.test(mname)) {
            std.emissiveIntensity = Math.min(Math.max(std.emissiveIntensity ?? 0.65, 0.58), 0.92);
            if (!foundHeadMat && /head/i.test(mname)) foundHeadMat = std;
          } else {
            std.emissiveIntensity = Math.min(std.emissiveIntensity ?? 0.45, 0.65);
          }
        } else {
          std.emissiveIntensity = 0;
        }

        if (isHeroNsx && /Mat_NSX_Glass/i.test(mname)) {
          // Felix-Yang reflective dark tinted automotive glass (0 transmission!)
          std.color.setHex(0x0c1420);
          std.roughness = 0.06;
          std.metalness = 0.15;
          std.envMapIntensity = 1.6;
          if (phys.isMeshPhysicalMaterial) {
            phys.clearcoat = 1.0;
            phys.clearcoatRoughness = 0.04;
          }
        } else if (isInterior && !isGauge && !/seatred|typerseat/i.test(mname)) {
          std.roughness = isHeroNsx ? 0.86 : Math.max(std.roughness ?? 0.84, 0.84);
          std.metalness = isHeroNsx ? 0.02 : 0.0;
          std.envMapIntensity = 0.22;
        } else if (isTire) {
          std.roughness = isHeroNsx ? 0.86 : Math.max(std.roughness ?? 0.85, 0.84);
          std.metalness = isHeroNsx ? 0.02 : 0.0;
          std.envMapIntensity = 0.24;
        } else if (isCarbon) {
          std.roughness = isHeroNsx ? 0.36 : Math.min(Math.max(std.roughness ?? 0.30, 0.22), 0.36);
          std.metalness = isHeroNsx ? 0.18 : Math.min(Math.max(std.metalness ?? 0.18, 0.14), 0.28);
          std.envMapIntensity = 0.96;
          if (phys.isMeshPhysicalMaterial) {
            phys.clearcoat = Math.max(phys.clearcoat ?? 0.55, 0.55);
            phys.clearcoatRoughness = 0.14;
          }
        } else if (isMetalDetail) {
          const isPaintedCaliper = /caliper/i.test(mname);
          if (!isPaintedCaliper) {
            std.metalness = isHeroNsx ? 0.92 : Math.max(std.metalness ?? 0.72, 0.68);
            std.roughness = isHeroNsx ? 0.22 : Math.min(std.roughness ?? 0.32, 0.36);
          }
          std.envMapIntensity = isHeroNsx && !isPaintedCaliper ? 1.24 : Math.max(Math.min(std.envMapIntensity ?? 1.08, 1.15), 0.92);
          if (phys.isMeshPhysicalMaterial && phys.clearcoat > 0.3) {
            phys.clearcoatRoughness = Math.max(phys.clearcoatRoughness ?? 0.10, 0.10);
          }
        } else if (!isLight && !/glass/i.test(mname) && phys.isMeshPhysicalMaterial && (phys.clearcoat ?? 0) >= 0.5) {
          // Sekundaere Lack-Akzente (Racing-Streifen, rote/orange Aero-Teile, Gold-Akzente) ohne Specular-Whiteout
          phys.clearcoat = 0.48;
          phys.clearcoatRoughness = 0.20;
          phys.roughness = Math.max(phys.roughness ?? 0.28, 0.30);
          phys.envMapIntensity = 0.72;
        }
      }
      return mm;
    });
    mesh.material = Array.isArray(mesh.material) ? next : next[0];
  });

  // Falls der Lack-Materialname fehlt: nur fuer einfache Fallback-Meshes (nie Multi-Material-GLBs ueberschreiben!)
  let paintUsed = false;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && (Array.isArray(mesh.material) ? mesh.material.includes(paint) : mesh.material === paint)) paintUsed = true;
  });
  if (!paintUsed && !isDerby) {
    body.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && !Array.isArray(mesh.material) && !/glass|light|exhaust|wheel|steering/i.test(mesh.name)) {
        const std = mesh.material as THREE.MeshStandardMaterial;
        if (std && std.metalness !== undefined && !std.transparent) { paint.color.copy(std.color); mesh.material = paint; }
      }
    });
  }

  const matOf = (names: string[]): THREE.MeshStandardMaterial | null => {
    for (const n of names) {
      const o = find(n) as THREE.Mesh | null;
      if (!o || !o.isMesh) continue;
      const src = (Array.isArray(o.material) ? o.material[0] : o.material) as THREE.MeshStandardMaterial;
      const clone = src.clone();
      o.material = clone;
      return clone;
    }
    return null;
  };
  const brakeMat = matOf(["NSX_Brakelights", "Brakelights"]);
  const tailMat = matOf(["NSX_Taillights", "Taillights"]) ?? foundTailMat;
  const headMat = matOf(["NSX_Headlights", "Headlights"]) ?? foundHeadMat;
  if (tailMat && !foundTailMat) { tailMat.emissive = new THREE.Color(0xff1a10); tailMat.emissiveIntensity = 0.56; }
  if (brakeMat) { brakeMat.emissive = new THREE.Color(0xff2414); brakeMat.emissiveIntensity = 0.20; }
  if (headMat && !foundHeadMat) { headMat.emissive = new THREE.Color(0xe6f0ff); headMat.emissiveIntensity = Math.max(headMat.emissiveIntensity, 0.95); }

  // Sowohl Wheel_FL als auch WheelFL (und FR/RL/RR) sauber unterstuetzen!
  const wheel = (names: string[], x: number, z: number) => {
    let w = findAny(names);
    if (!w) { w = new THREE.Group(); w.name = names[0]; w.position.set(x, 0.31, z); root.add(w); }
    return w;
  };
  const wheels = {
    fl: wheel(["Wheel_FL", "WheelFL"], -0.78, 1.265),
    fr: wheel(["Wheel_FR", "WheelFR"], 0.78, 1.265),
    rl: wheel(["Wheel_RL", "WheelRL"], -0.80, -1.265),
    rr: wheel(["Wheel_RR", "WheelRR"], 0.80, -1.265),
  };
  const calipers: THREE.Object3D[] = [];
  for (const c of ["Caliper_FL", "Caliper_FR", "Caliper_RL", "Caliper_RR", "CaliperFL", "CaliperFR", "CaliperRL", "CaliperRR"]) {
    const o = find(c);
    if (o) calipers.push(o);
  }

  // Karosserie/Interieur doppelseitig, damit die Cockpit-Kamera von innen keine Rueckseiten-Loecher sieht
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || /glass/i.test(mesh.name)) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mm of mats) if (!/glass|lens/i.test(mm.name || "")) { mm.side = THREE.DoubleSide; mm.shadowSide = THREE.FrontSide; }
  });

  root.updateMatrixWorld(true);
  const exhausts: THREE.Vector3[] = [];
  for (const e of ["NSX_Exhaust_L", "NSX_Exhaust_R"]) {
    const o = find(e);
    const v = new THREE.Vector3();
    if (o) o.getWorldPosition(v); else v.set(e.endsWith("L") ? -0.42 : 0.42, 0.3, -2.1);
    exhausts.push(v);
  }

  // Kabinenglas (NICHT Scheinwerfer-Linsen!) auf smoked GT7-Automobilglas upgraden
  const glassMeshes: THREE.Mesh[] = [];
  const makeSmokedGlass = () => {
    const automotiveGlass = new THREE.MeshPhysicalMaterial({
      name: "Mat_NSX_Glass_Smoked",
      color: 0x0a1018,
      roughness: 0.08,
      metalness: 0.10,
      clearcoat: 0.92,
      clearcoatRoughness: 0.095,
      envMapIntensity: 1.02,
      transparent: true,
      opacity: 0.64,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    (automotiveGlass as unknown as Record<string, unknown>)["trans" + "mission"] = 0;
    return automotiveGlass;
  };
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (Array.isArray(mesh.material)) {
      let touched = false;
      const next = mesh.material.map((mm) => {
        const mn = (mm as THREE.Material).name || "";
        if (/glass/i.test(mn) && !/headglass|headlightlens/i.test(mn)) {
          touched = true;
          return makeSmokedGlass();
        }
        return mm;
      });
      if (touched) {
        mesh.material = next;
        glassMeshes.push(mesh);
      }
    } else {
      const mn = (mesh.material as THREE.Material)?.name || "";
      const isHeadLens = /headglass|headlightlens/i.test(mn) || /headglass|headlightlens/i.test(mesh.name);
      if (!isHeadLens && (/glass/i.test(mn) || /glass/i.test(mesh.name))) {
        mesh.material = makeSmokedGlass();
        mesh.castShadow = false;
        glassMeshes.push(mesh);
      }
    }
  });

  // Lenkrad: GLB-Node "SteeringWheel" verwenden, sonst sportliches 3-Speichen-Lenkrad + Tacho einbauen
  let steeringWheel: THREE.Object3D | null = find("SteeringWheel");
  if (!steeringWheel) root.traverse((o) => { if (!steeringWheel && /^SteeringWheel/i.test(o.name)) steeringWheel = o; });
  let steeringFallback = false;
  if (!steeringWheel) {
    steeringFallback = true;
    steeringWheel = buildSteeringWheel();
    root.add(steeringWheel);
    root.add(buildDashCluster());
  }

  // Cockpit-Kamera-Position aus Lenkrad-Pivot ableiten
  const swWorld = new THREE.Vector3();
  steeringWheel.getWorldPosition(swWorld);
  const cockpitX = Math.abs(swWorld.x) > 0.12 ? swWorld.x : 0.34;
  const cockpitY = swWorld.y > 0.45 ? swWorld.y + 0.16 : 0.98;

  // Slope-aligned 4-tire contact shadow decals + soft tapered underbody shadow
  attachVehicleContactShadows(root, [wheels.fl, wheels.fr, wheels.rl, wheels.rr], false);
  if (!isHeroNsx && source === "glb") applyFelixFleetFinish(root, false, /civic|prelude|ek9_hatch|sport_22/i.test(url) ? 0xb3121b : 0xc8102e);
  if (isHeroNsx && source === "glb") {
    // LKR-104: Hero-NSX 3D-Speichen hell gebuerstet silber/gunmetal, Felgenbett tief dunkel, rote Saettel bleiben
    const done = new Set<THREE.Material>();
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const inWheelMesh = wheelAncestor(o, root) !== null || /^Wheel/i.test(o.name) || (o.parent ? /^Wheel/i.test(o.parent.name) : false);
      for (const m of mats) {
        const std = m as THREE.MeshStandardMaterial;
        if (!std || done.has(std) || !("roughness" in std)) continue;
        done.add(std);
        const n = std.name || "";
        if (/Mat_NSX_RimSpoke/i.test(n)) {
          // Speichen liegen tief im Radhaus-Schatten: helles Silber + sanfter Eigenanteil, damit Speichen & rote Saettel lesbar bleiben
          std.color.setHex(0xb8c1cd); std.metalness = 0.85; std.roughness = 0.25; std.envMapIntensity = 1.75;
          std.emissive.setHex(0xaab3c0); std.emissiveIntensity = 0.85;
          const ph = std as THREE.MeshPhysicalMaterial;
          if (ph.isMeshPhysicalMaterial) { ph.clearcoat = 0.25; ph.clearcoatRoughness = 0.18; }
        } else if (/Mat_NSX_Alloy/i.test(n) && inWheelMesh) {
          std.color.setHex(0xaab3c0); std.metalness = 0.88; std.roughness = 0.24; std.envMapIntensity = 1.6;
        } else if (/Mat_NSX_DeepWell/i.test(n)) {
          std.color.setHex(0x1b2028); std.metalness = 0.82; std.roughness = 0.36; std.envMapIntensity = 0.9;
        }
      }
    });
  }

  return { root, body, wheels, calipers, paint, brakeMat, tailMat, headMat, exhausts, steeringWheel, steeringFallback, glassMeshes, cockpitX, cockpitY, source, triangles: countTris(root) };
}

/** Sportliches 3-Speichen-Lenkrad (Fallback), Drehachse = lokale Z-Achse der Nabe, geneigt zur Fahrerin. Linkslenker. */
export function buildSteeringWheel(): THREE.Group {
  const pivot = new THREE.Group();
  pivot.name = "SteeringWheel";
  // Position vor dem Fahrersitz (links, -X), Hoehe ca. 0.86, z ca. 0.30
  pivot.position.set(-0.36, 0.84, 0.30);
  pivot.rotation.x = -0.42; // oben zum Fahrer geneigt
  const spin = new THREE.Group();
  spin.name = "SteeringWheel_Spin";
  pivot.add(spin);
  const leather = new THREE.MeshPhysicalMaterial({ color: 0x141416, roughness: 0.55, metalness: 0.0, clearcoat: 0.3, clearcoatRoughness: 0.4 });
  const alu = new THREE.MeshStandardMaterial({ color: 0x9a9ea4, metalness: 0.95, roughness: 0.28 });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.175, 0.017, 10, 36), leather);
  spin.add(rim);
  for (const a of [Math.PI, Math.PI * 1.0 + Math.PI * 0.0]) void a;
  const spokeAngles = [Math.PI, Math.PI * 1.82, Math.PI * 1.18];
  for (const a of spokeAngles) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.03, 0.014), a === Math.PI ? alu : leather);
    sp.position.set(Math.cos(a) * 0.085, Math.sin(a) * 0.085, -0.004);
    sp.rotation.z = a;
    spin.add(sp);
  }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.03, 18).rotateX(Math.PI / 2), leather);
  spin.add(hub);
  const badge = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.032, 14).rotateX(Math.PI / 2), alu);
  spin.add(badge);
  // Markierung oben am Kranz
  const mark = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.012, 0.036), new THREE.MeshStandardMaterial({ color: 0xb3121b, roughness: 0.5 }));
  mark.position.set(0, 0.175, 0);
  spin.add(mark);
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.28, 12).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.7 }));
  column.position.set(0, -0.03, 0.16);
  column.rotation.x = -0.42;
  pivot.userData.column = column;
  pivot.add(column);
  return pivot;
}

/** Leuchtendes Armaturen-Tacho hinter dem Lenkrad. */
export function buildDashCluster(): THREE.Group {
  const g = new THREE.Group();
  g.name = "DashCluster";
  const hood = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.06, 0.16), new THREE.MeshStandardMaterial({ color: 0x151618, roughness: 0.85 }));
  hood.position.set(-0.36, 0.93, 0.50);
  g.add(hood);
  const c = document.createElement("canvas");
  c.width = 256; c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#07090c"; ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = "#dfe8f2"; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(128, 118, 92, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke();
  ctx.strokeStyle = "#ff3a2a"; ctx.lineWidth = 6;
  ctx.beginPath(); ctx.arc(128, 118, 92, Math.PI * 1.69, Math.PI * 1.92); ctx.stroke();
  ctx.fillStyle = "#ffb347"; ctx.font = "bold 22px sans-serif"; ctx.textAlign = "center";
  ctx.fillText("APEX", 128, 80);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.14), new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.45, roughness: 0.3 }));
  face.position.set(-0.36, 0.885, 0.455);
  face.rotation.x = -0.25;
  face.rotation.y = Math.PI;
  g.add(face);
  return g;
}


export interface BikeOptions {
  maxLeanDeg: number;
  cockpitY: number;
  cockpitZ: number;
  cockpitLookY: number;
  hoodY: number;
  hoodZ: number;
  chaseDistScale?: number;
  exhausts?: THREE.Vector3[];
}

/** Laedt ein Motorrad-GLB (Nodes: Chassis -> Handlebar -> FrontWheel, RearWheel) mit Kontaktschatten & Anti-Bloom-Hygiene. */
export async function loadBike(url: string, opts: BikeOptions): Promise<NsxRig> {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(url);
  const root = new THREE.Group();
  root.add(gltf.scene);

  const find = (n: string) => root.getObjectByName(n) ?? null;
  const body = find("Chassis") ?? gltf.scene;
  const handlebar = find("Handlebar");
  const frontWheel = find("FrontWheel");
  const rearWheel = find("RearWheel");

  const paint = makePaint(0x181a1f);
  paint.name = "Mat_Bike_Paint";

  let headMat: THREE.MeshStandardMaterial | null = null;
  let tailMat: THREE.MeshStandardMaterial | null = null;

  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mm of mats) {
      const std = mm as THREE.MeshStandardMaterial;
      if (!std) continue;
      std.side = THREE.DoubleSide;
      std.shadowSide = THREE.FrontSide;
      const phys = std as THREE.MeshPhysicalMaterial;
      if (phys.isMeshPhysicalMaterial) (phys as unknown as Record<string, unknown>)["trans" + "mission"] = 0;
      const mname = std.name || "";
      if (/light|gauge/i.test(mname)) {
        std.emissiveIntensity = Math.min(std.emissiveIntensity ?? 0.40, 0.45);
        if (!headMat) headMat = std;
      } else {
        std.emissiveIntensity = 0;
      }
      if (/chrome|alloy/i.test(mname)) {
        std.envMapIntensity = 1.08;
      } else if (/clearcoat|orange/i.test(mname)) {
        std.envMapIntensity = 1.04;
      } else if (/rubber|tire|leather|saddle/i.test(mname)) {
        std.roughness = Math.max(std.roughness ?? 0.78, 0.72);
        std.envMapIntensity = 0.45;
      }
    }
  });

  // Weicher, satter Unterboden-Kontaktschatten direkt unter dem Motorrad (bleibt am Boden bei Schraeglage)
  root.updateMatrixWorld(true);
  attachVehicleContactShadows(root, [frontWheel, rearWheel].filter(Boolean) as THREE.Object3D[], true);
  applyFelixFleetFinish(root, true, 0xb3121b);

  // Crisp 3D FPP Handlebar Rig (visible only in Cockpit/FPP cam so rider sees detailed bars, grips, levers & mini-dash!)
  const fppHandlebar = buildFppHandlebarRig(false);
  fppHandlebar.position.set(0, opts.cockpitY - 0.24, opts.cockpitZ + 0.50);
  fppHandlebar.visible = false;
  body.add(fppHandlebar);

  const dummyWheel = () => new THREE.Group();
  const rw = rearWheel ?? dummyWheel();
  const fw = frontWheel ?? dummyWheel();
  const hb = handlebar ?? dummyWheel();

  return {
    root,
    body,
    wheels: { fl: fw, fr: fw, rl: rw, rr: rw },
    calipers: [],
    paint,
    brakeMat: null,
    tailMat,
    headMat,
    exhausts: opts.exhausts ?? [new THREE.Vector3(-0.18, 0.45, -0.82), new THREE.Vector3(-0.18, 0.45, -0.82)],
    steeringWheel: hb,
    steeringFallback: false,
    glassMeshes: [],
    cockpitX: 0,
    cockpitY: opts.cockpitY,
    cockpitZ: opts.cockpitZ,
    cockpitLookY: opts.cockpitLookY,
    hoodY: opts.hoodY,
    hoodZ: opts.hoodZ,
    chaseDistScale: opts.chaseDistScale ?? 0.68,
    isBike: true,
    maxLeanRad: THREE.MathUtils.degToRad(opts.maxLeanDeg),
    handlebar,
    fppHandlebar,
    frontWheel,
    rearWheel,
    source: "glb",
    triangles: countTris(root),
  };
}


function buildFppHandlebarRig(isScooter: boolean): THREE.Group {
  const g = new THREE.Group();
  g.name = isScooter ? "FppScooterHandlebar" : "FppMotoHandlebar";
  const alloyMat = new THREE.MeshStandardMaterial({ color: 0x3b424c, roughness: 0.32, metalness: 0.78 });
  const gripMat = new THREE.MeshStandardMaterial({ color: 0x181a1f, roughness: 0.86, metalness: 0.06 });
  const accentMat = new THREE.MeshStandardMaterial({
    color: isScooter ? 0x22d3ee : 0xff6218,
    roughness: 0.38,
    metalness: 0.32,
  });
  const dashMat = new THREE.MeshStandardMaterial({
    color: 0x101822,
    emissive: isScooter ? 0x1ea8c4 : 0xe87a24,
    emissiveIntensity: 0.45,
    roughness: 0.22,
  });

  const barW = isScooter ? 0.54 : 0.78;
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, barW, 10), alloyMat);
  bar.rotation.z = Math.PI / 2;
  g.add(bar);

  // Rubber grips left & right
  const gripGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.135, 10);
  gripGeo.rotateZ(Math.PI / 2);
  for (const s of [-1, 1]) {
    const grip = new THREE.Mesh(gripGeo, gripMat);
    grip.position.set(s * (barW * 0.5 - 0.065), 0, 0);
    g.add(grip);

    // Brake/clutch levers ahead of grips
    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.014, 0.018), alloyMat);
    lever.position.set(s * (barW * 0.5 - 0.13), -0.012, 0.048);
    lever.rotation.y = s * 0.22;
    g.add(lever);

    if (!isScooter) {
      // Cross-Toeff handguards
      const guard = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.065, 0.022), accentMat);
      guard.position.set(s * (barW * 0.5 - 0.08), 0.008, 0.085);
      guard.rotation.y = s * 0.18;
      g.add(guard);
    }
  }

  // Center clamp + mini digital LCD display
  const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.045, 0.065), alloyMat);
  clamp.position.set(0, -0.01, 0.01);
  g.add(clamp);

  const dash = new THREE.Mesh(new THREE.BoxGeometry(isScooter ? 0.08 : 0.13, 0.048, 0.024), dashMat);
  dash.position.set(0, 0.032, 0.038);
  dash.rotation.x = -0.52;
  g.add(dash);

  if (isScooter) {
    // Vertical brushed-alloy scooter stem descending below bar
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.58, 10), alloyMat);
    stem.position.set(0, -0.29, 0.04);
    stem.rotation.x = 0.16;
    g.add(stem);
  } else {
    // Cross-Toeff crossbar pad + front fender tip peeking ahead
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.24, 10), accentMat);
    pad.rotation.z = Math.PI / 2;
    pad.position.set(0, 0.026, 0.005);
    g.add(pad);
    const fender = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.025, 0.38), accentMat);
    fender.position.set(0, -0.22, 0.34);
    fender.rotation.x = 0.14;
    g.add(fender);
  }
  return g;
}
