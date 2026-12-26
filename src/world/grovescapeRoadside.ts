import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * GroveScape-style layered roadside nature clusters + Packsmith-style roadside landmarks.
 * Pooled InstancedMesh batches: exactly 3 draw calls per world
 * (clusters, kilometre marker posts, turnout barriers). Zero transmission, zero per-frame allocations
 * for static worlds; the endless Redwood world re-anchors the pool around the player.
 */

export interface RoadsideSample {
  x: number;
  z: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  y: number;
  s: number;
  curv: number;
}

export interface RoadsidePlacementOptions {
  road: RoadsideSample[];
  heightAt: (x: number, z: number) => number;
  /** Distance from (x, z) to the nearest road centre line. */
  roadDistance: (x: number, z: number) => number;
  /** Lateral offset (m) from centre line where clusters may start (outside shoulder/guardrail). */
  clusterMinLat: number;
  clusterMaxLat: number;
  /** Hard clearance: nothing is placed closer than this to the centre line. */
  clearLat: number;
  /** Lateral offset for kilometre posts and barriers. */
  markerLat: number;
  /** Spacing along the road between cluster anchors (m). */
  clusterStepM?: number;
  /** Spacing between kilometre posts (m). */
  kmStepM?: number;
  seed?: number;
  skip?: (p: RoadsideSample, side: number) => boolean;
  exclude?: (x: number, z: number) => boolean;
  closed?: boolean;
}

export interface RoadsidePolish {
  group: THREE.Group;
  clusters: THREE.InstancedMesh;
  kmPosts: THREE.InstancedMesh;
  barriers: THREE.InstancedMesh;
  counts: { clusters: number; kmPosts: number; barriers: number };
  minRoadDistance: number;
  /** Re-anchor pooled instances around the player (endless worlds). */
  follow: (carPos: THREE.Vector3, road: RoadsideSample[]) => void;
}

function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function colored(src: THREE.BufferGeometry, r: number, g: number, b: number): THREE.BufferGeometry {
  const geo = src.index ? src.toNonIndexed() : src;
  if (geo !== src) src.dispose();
  const n = geo.getAttribute("position").count;
  const cols = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    cols[i * 3] = r;
    cols[i * 3 + 1] = g;
    cols[i * 3 + 2] = b;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(cols, 3));
  if (!geo.getAttribute("uv")) geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  geo.computeVertexNormals();
  return geo;
}

function place(geo: THREE.BufferGeometry, x: number, y: number, z: number, rotY = 0, sx = 1, sy = 1, sz = 1): THREE.BufferGeometry {
  geo.scale(sx, sy, sz);
  if (rotY) geo.rotateY(rotY);
  geo.translate(x, y, z);
  return geo;
}

function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const m = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  m.computeBoundingSphere();
  return m;
}

/** Atlas: left half = alpha-cut pine/leaf card, right half = opaque white (solid parts keep vertex colours). */
function makeClusterAtlas(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 256;
  const g = c.getContext("2d")!;
  g.clearRect(0, 0, 256, 256);
  g.fillStyle = "#ffffff";
  g.fillRect(128, 0, 128, 256);
  // Conifer silhouette: stacked drooping branch tiers
  for (let t = 0; t < 9; t++) {
    const yTop = 14 + t * 25;
    const halfW = 8 + t * 5.6;
    const shade = 0.55 + t * 0.04;
    g.fillStyle = `rgb(${Math.round(34 * shade)},${Math.round(92 * shade)},${Math.round(40 * shade)})`;
    g.beginPath();
    g.moveTo(64, yTop);
    g.lineTo(64 + halfW, yTop + 30);
    g.quadraticCurveTo(64 + halfW * 0.5, yTop + 22, 64, yTop + 30);
    g.quadraticCurveTo(64 - halfW * 0.5, yTop + 22, 64 - halfW, yTop + 30);
    g.closePath();
    g.fill();
  }
  g.fillStyle = "#4a3322";
  g.fillRect(60, 236, 8, 20);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function solidUV(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.75, 0.5);
  uv.needsUpdate = true;
  return geo;
}

function cardUV(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.5, uv.getY(i));
  uv.needsUpdate = true;
  return geo;
}

function addCrossedCards(parts: THREE.BufferGeometry[], cx: number, cz: number, w: number, h: number, tint: [number, number, number]): void {
  for (let i = 0; i < 3; i++) {
    const q = new THREE.PlaneGeometry(w, h);
    q.translate(0, h * 0.5, 0);
    q.rotateY((i / 3) * Math.PI);
    q.translate(cx, 0, cz);
    parts.push(cardUV(colored(q, tint[0], tint[1], tint[2])));
  }
}

/** One layered cluster: alpha-card conifer + broadleaf sapling + underbrush shrubs + mossy boulder + wildflowers. */
function buildClusterGeometry(coastal: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const green: [number, number, number] = coastal ? [0.78, 0.95, 0.82] : [0.86, 1.0, 0.84];

  // Multi-scale conifer (alpha cards, soft organic silhouette)
  addCrossedCards(parts, -0.55, 0.1, 1.7, 3.1, green);
  // Broadleaf sapling
  parts.push(solidUV(place(colored(new THREE.CylinderGeometry(0.04, 0.07, 0.9, 5), 0.28, 0.20, 0.13), 0.62, 0.45, -0.25)));
  addCrossedCards(parts, 0.62, -0.25, 1.5, 1.35, coastal ? [0.62, 0.86, 0.52] : [0.72, 0.95, 0.5]);
  // lift broadleaf crown cards
  for (let i = parts.length - 3; i < parts.length; i++) parts[i].translate(0, 0.55, 0);

  // Underbrush shrubs
  parts.push(solidUV(place(colored(new THREE.IcosahedronGeometry(0.42, 1), 0.13, 0.29, 0.09), 0.05, 0.26, 0.62, 0.7, 1.25, 0.7, 1.05)));
  parts.push(solidUV(place(colored(new THREE.IcosahedronGeometry(0.32, 1), 0.17, 0.33, 0.11), -0.15, 0.2, -0.7, 1.9, 1.2, 0.68, 1.0)));

  // Mossy roadside boulder
  const rockGeo = solidUV(colored(new THREE.IcosahedronGeometry(0.46, 0), 0.40, 0.41, 0.40));
  {
    const pos = rockGeo.getAttribute("position") as THREE.BufferAttribute;
    const col = rockGeo.getAttribute("color") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      if (pos.getY(i) > 0.05) col.setXYZ(i, 0.17, 0.30, 0.11);
    }
  }
  parts.push(place(rockGeo, 0.95, 0.16, 0.55, 0.5, 1.2, 0.62, 0.95));

  // Wildflowers
  const blossoms: [number, number, number][] = [[0.92, 0.86, 0.30], [0.88, 0.88, 0.92], [0.62, 0.36, 0.78], [0.95, 0.55, 0.62]];
  for (let f = 0; f < 7; f++) {
    const a = (f / 7) * Math.PI * 2 + 0.4;
    const rr = 0.55 + (f % 3) * 0.22;
    const fx = Math.cos(a) * rr + 0.1;
    const fz = Math.sin(a) * rr - 0.05;
    const h = 0.26 + (f % 2) * 0.08;
    parts.push(solidUV(place(colored(new THREE.CylinderGeometry(0.012, 0.016, h, 3), 0.18, 0.36, 0.12), fx, h * 0.5, fz)));
    const b = blossoms[f % blossoms.length];
    parts.push(solidUV(place(colored(new THREE.IcosahedronGeometry(0.065, 0), b[0], b[1], b[2]), fx, h + 0.04, fz, 0, 1.2, 0.7, 1.2)));
  }
  return merged(parts);
}

/** Kilometre marker post: white stone post, dark cap, reflective white + amber strips. Origin at ground. */
function buildKmPostGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(place(colored(new THREE.BoxGeometry(0.16, 1.05, 0.16), 0.86, 0.86, 0.82), 0, 0.525, 0));
  parts.push(place(colored(new THREE.BoxGeometry(0.18, 0.08, 0.18), 0.10, 0.10, 0.11), 0, 1.06, 0));
  // Reflective strips on the road-facing side and the back
  for (const sz of [-1, 1]) {
    parts.push(place(colored(new THREE.BoxGeometry(0.12, 0.16, 0.012), 0.98, 0.98, 0.96), 0, 0.84, sz * 0.083));
    parts.push(place(colored(new THREE.BoxGeometry(0.12, 0.07, 0.012), 0.98, 0.62, 0.12), 0, 0.66, sz * 0.083));
  }
  return merged(parts);
}

/** Wooden turnout barrier: two posts + two horizontal rails with reflective end caps. Runs along local Z. */
function buildBarrierGeometry(stone: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const wood: [number, number, number] = stone ? [0.50, 0.49, 0.46] : [0.40, 0.28, 0.17];
  for (const sz of [-1.3, 1.3]) {
    parts.push(place(colored(new THREE.BoxGeometry(0.16, 0.95, 0.16), wood[0] * 0.85, wood[1] * 0.85, wood[2] * 0.85), 0, 0.475, sz));
    parts.push(place(colored(new THREE.BoxGeometry(0.17, 0.10, 0.17), 0.95, 0.95, 0.92), 0, 0.97, sz));
  }
  parts.push(place(colored(new THREE.BoxGeometry(0.08, 0.16, 2.9), wood[0], wood[1], wood[2]), 0, 0.78, 0));
  parts.push(place(colored(new THREE.BoxGeometry(0.08, 0.14, 2.9), wood[0] * 0.9, wood[1] * 0.9, wood[2] * 0.9), 0, 0.46, 0));
  return merged(parts);
}

interface Slot { x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number; tint: number }

export function buildRoadsidePolish(opts: RoadsidePlacementOptions, coastal = false): RoadsidePolish {
  const seed = opts.seed ?? 17;
  const step = opts.clusterStepM ?? 9;
  const kmStep = opts.kmStepM ?? 250;
  const road = opts.road;
  const clusters: Slot[] = [];
  const posts: Slot[] = [];
  const barriers: Slot[] = [];
  let minRoadDistance = Infinity;

  const clear = (x: number, z: number, reach: number): boolean => {
    const d = opts.roadDistance(x, z);
    if (d - reach < opts.clearLat) return false;
    if (opts.exclude && opts.exclude(x, z)) return false;
    return true;
  };

  let nextS = 0;
  let nextKm = 36;
  let k = 0;
  for (let i = 0; i < road.length; i++) {
    const p = road[i];
    if (p.s >= nextS) {
      nextS = p.s + step;
      k++;
      for (const side of [-1, 1]) {
        if (opts.skip && opts.skip(p, side)) continue;
        if (hash2(k, side + 5, seed) < 0.22) continue;
        const lat = opts.clusterMinLat + hash2(k, side + 9, seed + 1) * (opts.clusterMaxLat - opts.clusterMinLat);
        const along = (hash2(k, side + 13, seed + 2) - 0.5) * step * 0.6;
        const x = p.x + p.nx * side * lat + p.tx * along;
        const z = p.z + p.nz * side * lat + p.tz * along;
        const s = 1.35 + hash2(k, side + 17, seed + 3) * 0.9;
        // Cluster footprint radius ~1.6 m at scale 1
        if (!clear(x, z, 1.15 * s)) continue;
        const d = opts.roadDistance(x, z) - 1.15 * s;
        if (d < minRoadDistance) minRoadDistance = d;
        clusters.push({
          x, y: opts.heightAt(x, z) - 0.06, z,
          yaw: hash2(k, side + 21, seed + 4) * Math.PI * 2,
          sx: s, sy: s * (0.9 + hash2(k, side + 23, seed + 5) * 0.3), sz: s,
          tint: hash2(k, side + 27, seed + 6),
        });
      }
    }
    if (p.s >= nextKm) {
      nextKm = p.s + kmStep;
      for (const side of [-1, 1]) {
        if (opts.skip && opts.skip(p, side)) continue;
        const x = p.x + p.nx * side * opts.markerLat;
        const z = p.z + p.nz * side * opts.markerLat;
        const dPost = opts.roadDistance(x, z);
        if (dPost < opts.markerLat - 0.35) continue;
        if (opts.exclude && opts.exclude(x, z)) continue;
        const d = dPost - 0.12;
        if (d < minRoadDistance) minRoadDistance = d;
        posts.push({ x, y: opts.heightAt(x, z) - 0.04, z, yaw: Math.atan2(p.tx, p.tz), sx: 1, sy: 1, sz: 1, tint: 0.5 });
      }
    }
    // Turnout barriers on the outside of pronounced curves
    if (Math.abs(p.curv) > 0.004 && hash2(i, 3, seed + 8) > 0.975) {
      const outside = p.curv > 0 ? -1 : 1;
      if (!(opts.skip && opts.skip(p, outside))) {
        const x = p.x + p.nx * outside * (opts.markerLat + 0.6);
        const z = p.z + p.nz * outside * (opts.markerLat + 0.6);
        const dBar = opts.roadDistance(x, z);
        if (dBar >= opts.markerLat - 0.2 && !(opts.exclude && opts.exclude(x, z))) {
          const d = dBar - 0.2;
          if (d < minRoadDistance) minRoadDistance = d;
          barriers.push({ x, y: opts.heightAt(x, z) - 0.04, z, yaw: Math.atan2(p.tx, p.tz), sx: 1, sy: 1, sz: 1, tint: 0.5 });
        }
      }
    }
  }

  const natureMat = new THREE.MeshStandardMaterial({ map: makeClusterAtlas(), alphaTest: 0.42, vertexColors: true, roughness: 0.9, metalness: 0.0, side: THREE.DoubleSide });
  const postMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.05 });
  const barrierMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.0 });

  const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number, name: string) => {
    const im = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
    im.count = n;
    im.name = name;
    im.castShadow = false;
    im.receiveShadow = true;
    im.frustumCulled = false;
    return im;
  };
  const clusterMesh = mk(buildClusterGeometry(coastal), natureMat, clusters.length, "GroveScapeRoadsideClusters");
  const postMesh = mk(buildKmPostGeometry(), postMat, posts.length, "KilometreMarkerPosts");
  const barrierMesh = mk(buildBarrierGeometry(coastal), barrierMat, barriers.length, "TurnoutBarriers");

  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const write = (mesh: THREE.InstancedMesh, list: Slot[], tint: boolean) => {
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(0, s.yaw, 0);
      dummy.scale.set(s.sx, s.sy, s.sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (tint) {
        col.setRGB(0.86 + s.tint * 0.22, 0.9 + s.tint * 0.16, 0.82 + s.tint * 0.2);
        mesh.setColorAt(i, col);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  };
  write(clusterMesh, clusters, true);
  write(postMesh, posts, false);
  write(barrierMesh, barriers, false);

  const group = new THREE.Group();
  group.name = "RoadsidePolish_GroveScape_Packsmith";
  group.add(clusterMesh, postMesh, barrierMesh);

  // Endless follow support: slots stored relative to road samples are not needed for static worlds.
  const follow = (_carPos: THREE.Vector3, _road: RoadsideSample[]) => {};

  return {
    group,
    clusters: clusterMesh,
    kmPosts: postMesh,
    barriers: barrierMesh,
    counts: { clusters: clusters.length, kmPosts: posts.length, barriers: barriers.length },
    minRoadDistance: Number.isFinite(minRoadDistance) ? minRoadDistance : -1,
    follow,
  };
}

/**
 * Endless variant: a fixed pool of instances re-anchored to the streamed road window around the player.
 * Adds the same 3 draw calls and never allocates per frame.
 */
export function buildEndlessRoadsidePolish(args: {
  heightAt: (x: number, z: number) => number;
  sampleRoad: (x: number, z: number) => { centerX: number; zCenter: number; lateralOffset: number; nx: number; nz: number; tx: number; tz: number; curvature: number; onBridge?: boolean };
  clusterMinLat: number;
  clusterMaxLat: number;
  clearLat: number;
  markerLat: number;
  coastal?: boolean;
  seed?: number;
}): RoadsidePolish {
  const seed = args.seed ?? 41;
  const CLUSTER_N = 96;
  const POST_N = 8;
  const BARRIER_N = 6;
  const natureMat = new THREE.MeshStandardMaterial({ map: makeClusterAtlas(), alphaTest: 0.42, vertexColors: true, roughness: 0.9, metalness: 0.0, side: THREE.DoubleSide });
  const postMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.05 });
  const barrierMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.0 });
  const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number, name: string) => {
    const im = new THREE.InstancedMesh(geo, mat, n);
    im.count = n;
    im.name = name;
    im.castShadow = false;
    im.receiveShadow = true;
    im.frustumCulled = false;
    return im;
  };
  const clusterMesh = mk(buildClusterGeometry(!!args.coastal), natureMat, CLUSTER_N, "GroveScapeRoadsideClusters");
  const postMesh = mk(buildKmPostGeometry(), postMat, POST_N, "KilometreMarkerPosts");
  const barrierMesh = mk(buildBarrierGeometry(!!args.coastal), barrierMat, BARRIER_N, "TurnoutBarriers");
  const col = new THREE.Color();
  for (let i = 0; i < CLUSTER_N; i++) {
    const t = hash2(i, 27, seed + 6);
    col.setRGB(0.86 + t * 0.22, 0.9 + t * 0.16, 0.82 + t * 0.2);
    clusterMesh.setColorAt(i, col);
  }
  const dummy = new THREE.Object3D();
  const hide = new THREE.Matrix4().makeScale(0, 0, 0);
  let lastAnchor = Number.NaN;
  let minRoadDistance = Infinity;

  const group = new THREE.Group();
  group.name = "RoadsidePolish_GroveScape_Packsmith";
  group.add(clusterMesh, postMesh, barrierMesh);

  const follow = (carPos: THREE.Vector3, _road: RoadsideSample[]) => {
    // Re-anchor every 6 m of travel along z (road runs along z in the endless world)
    const anchor = Math.floor(carPos.z / 6);
    if (anchor === lastAnchor) return;
    lastAnchor = anchor;
    const baseZ = anchor * 6;
    minRoadDistance = Infinity;
    let ci = 0;
    for (let k = 0; k < CLUSTER_N / 2 && ci < CLUSTER_N; k++) {
      const z = baseZ - 60 + k * 7.5;
      for (const side of [-1, 1]) {
        if (ci >= CLUSTER_N) break;
        const idx = ci++;
        if (hash2(Math.round(z), side + 5, seed) < 0.22) { clusterMesh.setMatrixAt(idx, hide); continue; }
        const info = args.sampleRoad(0, z);
        if (info.onBridge) { clusterMesh.setMatrixAt(idx, hide); continue; }
        const lat = args.clusterMinLat + hash2(Math.round(z), side + 9, seed + 1) * (args.clusterMaxLat - args.clusterMinLat);
        const x = info.centerX + info.nx * side * lat;
        const zz = info.zCenter + info.nz * side * lat;
        const s = 1.35 + hash2(Math.round(z), side + 17, seed + 3) * 0.9;
        const probe = args.sampleRoad(x, zz);
        const dEdge = Math.abs(probe.lateralOffset) - 1.15 * s;
        if (dEdge < args.clearLat) { clusterMesh.setMatrixAt(idx, hide); continue; }
        if (dEdge < minRoadDistance) minRoadDistance = dEdge;
        dummy.position.set(x, args.heightAt(x, zz) - 0.06, zz);
        dummy.rotation.set(0, hash2(Math.round(z), side + 21, seed + 4) * Math.PI * 2, 0);
        dummy.scale.set(s, s * (0.9 + hash2(Math.round(z), side + 23, seed + 5) * 0.3), s);
        dummy.updateMatrix();
        clusterMesh.setMatrixAt(idx, dummy.matrix);
      }
    }
    let pi = 0;
    for (let k = 0; k < POST_N / 2 && pi < POST_N; k++) {
      const z = Math.floor((baseZ - 120) / 250) * 250 + 125 + k * 250;
      for (const side of [-1, 1]) {
        if (pi >= POST_N) break;
        const idx = pi++;
        const info = args.sampleRoad(0, z);
        const x = info.centerX + info.nx * side * args.markerLat;
        const zz = info.zCenter + info.nz * side * args.markerLat;
        dummy.position.set(x, args.heightAt(x, zz) - 0.04, zz);
        dummy.rotation.set(0, Math.atan2(info.tx, info.tz), 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        postMesh.setMatrixAt(idx, dummy.matrix);
      }
    }
    let bi = 0;
    for (let k = 0; k < 40 && bi < BARRIER_N; k++) {
      const z = baseZ - 80 + k * 9;
      const info = args.sampleRoad(0, z);
      if (info.onBridge) continue;
      if (Math.abs(info.curvature) <= 0.004 && k % 6 !== 0) continue;
      const outside = info.curvature > 0 ? -1 : 1;
      const x = info.centerX + info.nx * outside * (args.markerLat + 0.6);
      const zz = info.zCenter + info.nz * outside * (args.markerLat + 0.6);
      dummy.position.set(x, args.heightAt(x, zz) - 0.04, zz);
      dummy.rotation.set(0, Math.atan2(info.tx, info.tz), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      barrierMesh.setMatrixAt(bi++, dummy.matrix);
    }
    for (; bi < BARRIER_N; bi++) barrierMesh.setMatrixAt(bi, hide);
    clusterMesh.instanceMatrix.needsUpdate = true;
    postMesh.instanceMatrix.needsUpdate = true;
    barrierMesh.instanceMatrix.needsUpdate = true;
  };

  return {
    group,
    clusters: clusterMesh,
    kmPosts: postMesh,
    barriers: barrierMesh,
    counts: { clusters: CLUSTER_N, kmPosts: POST_N, barriers: BARRIER_N },
    get minRoadDistance() { return Number.isFinite(minRoadDistance) ? minRoadDistance : -1; },
    follow,
  };
}
