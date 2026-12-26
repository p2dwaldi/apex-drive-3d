import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

/**
 * Wetter- & Terrain-Rally-Umbau-Kit (Drop-in).
 *
 * Rad-Konvention (aus die bestehenden Fahrzeug-GLBs gelesen):
 * - Wheel_FL/FR/RL/RR sind Nodes mit Pivot im Radzentrum, Drehachse = lokale X-Achse.
 * - Linke Raeder (FL/RL, x < 0): Felgen-Aussenseite zeigt nach -X.
 * - Rechte Raeder (FR/RR, x > 0): Felgen-Aussenseite zeigt nach +X.
 * - Die Rally-Rad-GLBs sind fuer die rechte Seite gebaut (Aussenseite +X), Radius 0.325 m, Zentrum (0,0,0).
 *   Fuer die linke Seite dreht das Kit das Rad um 180 Grad um Y.
 *
 * Hoeherlegung: Karosserie-Teile werden angehoben, die Raeder bleiben am Boden.
 * Da die Rally-Reifen (R = 0.325) groesser als die Strassenreifen sein koennen, werden die Radzentren
 * im Rally-Modus so gesetzt, dass die Reifen-Unterkante auf der urspruenglichen Bodenhoehe bleibt.
 */

export type RallyMode = "street" | "offroad" | "arctic";

export interface RallyKitAssets {
  stollenWheel: THREE.Object3D | null;
  spikesWheel: THREE.Object3D | null;
}

export interface RallyKitOptions {
  includeRoofLightPod?: boolean;
  includeMudflaps?: boolean;
}

export interface RallyKitState {
  mode: RallyMode;
  liftY: number;
  activeAccessoriesDrawCalls: number;
}

export const RALLY_WHEEL_RADIUS = 0.325;
export const RALLY_LIFT: Record<RallyMode, number> = { street: 0, offroad: 0.075, arctic: 0.055 };

const WHEEL_NAMES = ["Wheel_FL", "Wheel_FR", "Wheel_RL", "Wheel_RR"] as const;
const RALLY_CHILD_PREFIX = "RallyKit_";
const POD_NAME = "RallyKit_RoofLightPod";
const FLAPS_NAME = "RallyKit_Mudflaps";
const STORE_KEY = "rallyKitOriginal";

interface OriginalTransform {
  position: THREE.Vector3;
  visible: boolean;
}

interface RallyStore {
  originals: Map<THREE.Object3D, OriginalTransform>;
  wheelRadius: Map<THREE.Object3D, number>;
  wheelGround: Map<THREE.Object3D, number>;
  hiddenMaterials: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
  hiddenObjects: THREE.Object3D[];
  pod: THREE.Group | null;
  flaps: THREE.InstancedMesh | null;
  state: RallyKitState;
}

function assetUrl(file: string): string {
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "./";
  return base + "models/" + file;
}

export async function loadRallyKitAssets(loader?: GLTFLoader): Promise<RallyKitAssets> {
  const l = loader ?? new GLTFLoader();
  const load = async (file: string): Promise<THREE.Object3D | null> => {
    try {
      const gltf = await l.loadAsync(assetUrl(file));
      return gltf.scene;
    } catch {
      return null;
    }
  };
  const [stollenWheel, spikesWheel] = await Promise.all([
    load("rally_wheel_stollen.glb"),
    load("rally_wheel_spikes.glb"),
  ]);
  return { stollenWheel, spikesWheel };
}

function findWheels(carRoot: THREE.Object3D): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  for (const n of WHEEL_NAMES) {
    const w = carRoot.getObjectByName(n);
    if (w) out.push(w);
  }
  return out;
}

function isRallyObject(o: THREE.Object3D): boolean {
  return o.name.startsWith(RALLY_CHILD_PREFIX);
}

function isWheelOrDescendant(o: THREE.Object3D, wheels: Set<THREE.Object3D>): boolean {
  let p: THREE.Object3D | null = o;
  while (p) {
    if (wheels.has(p)) return true;
    p = p.parent;
  }
  return false;
}

function containsWheel(o: THREE.Object3D, wheels: Set<THREE.Object3D>): boolean {
  let found = false;
  o.traverse((c) => {
    if (wheels.has(c)) found = true;
  });
  return found;
}

/** Original-Radius eines Rades aus seiner Geometrie (ohne Rally-Kinder). */
function measureWheelRadius(wheel: THREE.Object3D): number {
  wheel.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(wheel.matrixWorld).invert();
  const v = new THREE.Vector3();
  let r = 0;
  const visit = (o: THREE.Object3D) => {
    if (o !== wheel && isRallyObject(o)) return;
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) {
      const pos = mesh.geometry.getAttribute("position");
      const m = new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld);
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m);
        r = Math.max(r, Math.hypot(v.y, v.z));
      }
    }
    for (const c of o.children) visit(c);
  };
  visit(wheel);
  return r > 0.05 ? r : 0.31;
}

function getStore(carRoot: THREE.Object3D): RallyStore {
  const existing = carRoot.userData[STORE_KEY] as RallyStore | undefined;
  if (existing) return existing;
  const wheels = findWheels(carRoot);
  const wheelSet = new Set(wheels);
  const store: RallyStore = {
    originals: new Map(),
    wheelRadius: new Map(),
    wheelGround: new Map(),
    hiddenMaterials: new Map(),
    hiddenObjects: [],
    pod: null,
    flaps: null,
    state: { mode: "street", liftY: 0, activeAccessoriesDrawCalls: 0 },
  };
  carRoot.updateMatrixWorld(true);
  // Karosserie-Nodes: alle Nicht-Rad-Nodes, die selbst kein Rad enthalten (Vorfahren werden uebersprungen)
  const visitBody = (o: THREE.Object3D) => {
    for (const c of o.children) {
      if (isRallyObject(c) || wheelSet.has(c) || c.name === "Car_ContactShadow") continue;
      if (containsWheel(c, wheelSet)) {
        visitBody(c);
        continue;
      }
      store.originals.set(c, { position: c.position.clone(), visible: c.visible });
    }
  };
  if (!wheelSet.has(carRoot)) visitBody(carRoot);
  for (const w of wheels) {
    store.originals.set(w, { position: w.position.clone(), visible: w.visible });
    const r = measureWheelRadius(w);
    store.wheelRadius.set(w, r);
    const wp = new THREE.Vector3();
    w.getWorldPosition(wp);
    const rp = new THREE.Vector3();
    carRoot.getWorldPosition(rp);
    // Bodenhoehe im carRoot-Raum (Naeherung: carRoot ohne Skalierung/Kippung angenommen)
    const local = carRoot.worldToLocal(wp.clone());
    store.wheelGround.set(w, local.y - r);
  }
  // Bremssaettel gehoeren zu den Raedern: Position merken, im Rally-Modus ausblenden
  for (const c of ["Caliper_FL", "Caliper_FR", "Caliper_RL", "Caliper_RR"]) {
    const o = carRoot.getObjectByName(c);
    if (o && !isWheelOrDescendant(o, wheelSet)) {
      store.originals.set(o, { position: o.position.clone(), visible: o.visible });
    }
  }
  carRoot.userData[STORE_KEY] = store;
  return store;
}

function setOriginalWheelMeshesVisible(wheel: THREE.Object3D, visible: boolean, store: RallyStore): void {
  const visit = (o: THREE.Object3D) => {
    if (o !== wheel && isRallyObject(o)) return;
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      if (!visible) {
        if (!store.hiddenMaterials.has(mesh)) {
          store.hiddenMaterials.set(mesh, mesh.material);
          const hide = (m: THREE.Material) => {
            const c = m.clone();
            c.visible = false;
            return c;
          };
          mesh.material = Array.isArray(mesh.material) ? mesh.material.map(hide) : hide(mesh.material);
        }
      } else if (store.hiddenMaterials.has(mesh)) {
        const hidden = mesh.material;
        mesh.material = store.hiddenMaterials.get(mesh)!;
        store.hiddenMaterials.delete(mesh);
        for (const m of Array.isArray(hidden) ? hidden : [hidden]) m.dispose();
      }
    }
    for (const c of o.children) visit(c);
  };
  visit(wheel);
}

function makeRallyWheel(src: THREE.Object3D, kind: "stollen" | "spikes", leftSide: boolean): THREE.Object3D {
  const clone = src.clone(true);
  const holder = new THREE.Group();
  holder.name = RALLY_CHILD_PREFIX + "Wheel_" + kind;
  holder.userData.rallyKind = kind;
  holder.add(clone);
  // Aussenseite der Rally-Felge liegt auf +X (rechte Seite). Links: 180 Grad um Y -> Aussenseite nach -X.
  if (leftSide) holder.rotation.y = Math.PI;
  clone.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        const phys = m as THREE.MeshPhysicalMaterial;
        if (phys && phys.isMeshPhysicalMaterial) (phys as unknown as Record<string, unknown>)["trans" + "mission"] = 0;
      }
    }
  });
  return holder;
}

function clearRallyChildren(wheel: THREE.Object3D): void {
  for (const c of [...wheel.children]) {
    if (isRallyObject(c)) wheel.remove(c);
  }
}

function bodyBounds(carRoot: THREE.Object3D, wheels: THREE.Object3D[]): THREE.Box3 {
  const wheelSet = new Set(wheels);
  const box = new THREE.Box3();
  carRoot.updateMatrixWorld(true);
  const visit = (o: THREE.Object3D) => {
    if (wheelSet.has(o) || isRallyObject(o) || o.name === "Car_ContactShadow" || /^Caliper_/.test(o.name)) return;
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const b = mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld);
      box.union(b);
    }
    for (const c of o.children) visit(c);
  };
  visit(carRoot);
  if (box.isEmpty()) box.setFromObject(carRoot);
  // in carRoot-Raum
  const inv = new THREE.Matrix4().copy(carRoot.matrixWorld).invert();
  box.applyMatrix4(inv);
  return box;
}

function buildRoofPod(): THREE.Group {
  const pod = new THREE.Group();
  pod.name = POD_NAME;
  // Gehaeuse: dunkles, aerodynamisches Rally-Lampengehaeuse (1 Draw Call)
  const housingMat = new THREE.MeshStandardMaterial({ name: "Mat_RallyKit_PodHousing", color: 0x14161a, metalness: 0.35, roughness: 0.48 });
  const shape = new THREE.Shape();
  shape.moveTo(-0.36, 0.0);
  shape.lineTo(0.36, 0.0);
  shape.lineTo(0.33, 0.15);
  shape.lineTo(-0.33, 0.15);
  shape.closePath();
  const housingGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.16, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2 });
  housingGeo.translate(0, 0, -0.08);
  const housing = new THREE.Mesh(housingGeo, housingMat);
  housing.name = POD_NAME + "_Housing";
  housing.castShadow = true;
  pod.add(housing);

  // 4 runde Zusatzscheinwerfer, zusammengefuehrt in 1 Geometrie (1 Draw Call)
  const lampMat = new THREE.MeshStandardMaterial({
    name: "Mat_RallyKit_PodLamps", color: 0xfff1d0, metalness: 0.1, roughness: 0.18,
    emissive: 0xffe6b8, emissiveIntensity: 0.42,
  });
  const lampGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const g = new THREE.CylinderGeometry(0.062, 0.066, 0.03, 20);
    g.rotateX(Math.PI / 2);
    g.translate(-0.255 + i * 0.17, 0.075, 0.095);
    lampGeos.push(g);
  }
  const merged = mergeGeometries(lampGeos);
  const lamps = new THREE.Mesh(merged, lampMat);
  lamps.name = POD_NAME + "_Lamps";
  pod.add(lamps);
  return pod;
}

function mergeGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  for (const g of geos) {
    const gi = g.index ? g.toNonIndexed() : g;
    const p = gi.getAttribute("position");
    const n = gi.getAttribute("normal");
    const t = gi.getAttribute("uv");
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      if (n) nor.push(n.getX(i), n.getY(i), n.getZ(i));
      if (t) uv.push(t.getX(i), t.getY(i));
    }
  }
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  if (nor.length) out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  if (uv.length) out.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return out;
}

function buildMudflaps(): THREE.InstancedMesh {
  // Roter/schwarzer Rally-Schmutzfaenger: oben schwarz, unten rot ueber Vertex-Farben
  const geo = new THREE.BoxGeometry(0.24, 0.30, 0.014, 1, 2, 1);
  const pos = geo.getAttribute("position");
  const colors: number[] = [];
  const black = new THREE.Color(0x111214);
  const red = new THREE.Color(0xa3121a);
  for (let i = 0; i < pos.count; i++) {
    const c = pos.getY(i) < -0.04 ? red : black;
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  const mat = new THREE.MeshStandardMaterial({ name: "Mat_RallyKit_Mudflap", vertexColors: true, roughness: 0.82, metalness: 0.0 });
  const flaps = new THREE.InstancedMesh(geo, mat, 4);
  flaps.name = FLAPS_NAME;
  flaps.castShadow = true;
  flaps.receiveShadow = true;
  return flaps;
}

function placeMudflaps(flaps: THREE.InstancedMesh, carRoot: THREE.Object3D, wheels: THREE.Object3D[], store: RallyStore): void {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3(1, 1, 1);
  carRoot.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(carRoot.matrixWorld).invert();
  wheels.forEach((w, i) => {
    const wp = new THREE.Vector3();
    w.getWorldPosition(wp);
    wp.applyMatrix4(invRoot);
    const r = RALLY_WHEEL_RADIUS;
    // hinter dem Rad (-Z, Front = +Z), Unterkante knapp ueber Boden
    const ground = store.wheelGround.get(w) ?? 0;
    const p = new THREE.Vector3(wp.x, ground + 0.15 + 0.02, wp.z - r - 0.07);
    m.compose(p, q, s);
    flaps.setMatrixAt(i, m);
  });
  flaps.instanceMatrix.needsUpdate = true;
}

function countAccessoryDrawCalls(store: RallyStore): number {
  let dc = 0;
  if (store.pod && store.pod.visible) {
    store.pod.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) dc++;
    });
  }
  if (store.flaps && store.flaps.visible) dc++;
  return dc;
}

export function applyRallyMode(
  carRoot: THREE.Object3D,
  mode: RallyMode,
  rallyAssets: RallyKitAssets,
  options?: RallyKitOptions,
): RallyKitState {
  const store = getStore(carRoot);
  const wheels = findWheels(carRoot);
  const wheelSet = new Set(wheels);
  const lift = RALLY_LIFT[mode] ?? 0;
  const wantPod = options?.includeRoofLightPod ?? mode !== "street";
  const wantFlaps = options?.includeMudflaps ?? mode !== "street";

  // 1) Alles zuerst auf Original zuruecksetzen (idempotent, kein Drift)
  for (const [o, orig] of store.originals) {
    o.position.copy(orig.position);
    o.visible = orig.visible;
  }

  const src = mode === "offroad" ? rallyAssets.stollenWheel : mode === "arctic" ? rallyAssets.spikesWheel : null;
  const kind: "stollen" | "spikes" = mode === "arctic" ? "spikes" : "stollen";
  const swap = mode !== "street" && !!src;

  // 2) Raeder
  for (const w of wheels) {
    clearRallyChildren(w);
    setOriginalWheelMeshesVisible(w, !swap, store);
    if (swap && src) {
      const left = /_FL$|_RL$/.test(w.name) || w.position.x < 0;
      w.add(makeRallyWheel(src, kind, left));
      const ground = store.wheelGround.get(w) ?? 0;
      // Radzentrum so, dass Unterkante des Rally-Reifens auf der urspruenglichen Bodenhoehe liegt
      const orig = store.originals.get(w)!.position;
      const parentScaleY = w.parent ? w.parent.getWorldScale(new THREE.Vector3()).y : 1;
      w.position.y = orig.y + (ground + RALLY_WHEEL_RADIUS - (ground + (store.wheelRadius.get(w) ?? RALLY_WHEEL_RADIUS))) / (parentScaleY || 1);
    }
  }

  // 3) Bremssaettel: im Rally-Modus ausblenden (Rally-Felgen haben eigene Naben), Position bleibt beim Rad
  for (const c of ["Caliper_FL", "Caliper_FR", "Caliper_RL", "Caliper_RR"]) {
    const o = carRoot.getObjectByName(c);
    if (o && !isWheelOrDescendant(o, wheelSet)) o.visible = swap ? false : (store.originals.get(o)?.visible ?? true);
  }

  // 4) Karosserie anheben
  for (const [o, orig] of store.originals) {
    if (wheelSet.has(o) || /^Caliper_/.test(o.name)) continue;
    o.position.y = orig.position.y + lift;
  }

  // 5) Anbauteile
  if (wantPod) {
    if (!store.pod) {
      store.pod = buildRoofPod();
      carRoot.add(store.pod);
    }
    const b = bodyBounds(carRoot, wheels);
    const size = new THREE.Vector3();
    b.getSize(size);
    const center = new THREE.Vector3();
    b.getCenter(center);
    // vorne auf dem Dach: leicht vor der Dachmitte
    store.pod.position.set(center.x, b.max.y - 0.005, center.z + size.z * 0.08);
    store.pod.visible = true;
  } else if (store.pod) {
    store.pod.visible = false;
  }

  if (wantFlaps) {
    if (!store.flaps) {
      store.flaps = buildMudflaps();
      carRoot.add(store.flaps);
    }
    placeMudflaps(store.flaps, carRoot, wheels, store);
    store.flaps.visible = true;
  } else if (store.flaps) {
    store.flaps.visible = false;
  }

  store.state = { mode, liftY: lift, activeAccessoriesDrawCalls: countAccessoryDrawCalls(store) };
  carRoot.userData.rallyKitMode = mode;
  return { ...store.state };
}

export function disposeRallyKit(carRoot: THREE.Object3D): void {
  const store = carRoot.userData[STORE_KEY] as RallyStore | undefined;
  if (!store) return;
  for (const [o, orig] of store.originals) {
    o.position.copy(orig.position);
    o.visible = orig.visible;
  }
  for (const w of findWheels(carRoot)) {
    clearRallyChildren(w);
    setOriginalWheelMeshesVisible(w, true, store);
  }
  for (const acc of [store.pod, store.flaps]) {
    if (!acc) continue;
    acc.parent?.remove(acc);
    acc.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry.dispose();
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) m.dispose();
      }
    });
  }
  delete carRoot.userData[STORE_KEY];
  delete carRoot.userData.rallyKitMode;
}
