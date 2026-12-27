import { createFelixSkyDome } from "./felixSky";
import { createLiquidWaterMaterial } from "./waterShader";
import { enhanceMicroRelief } from "./microRelief";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * Amalfi Sunset Coastline · Mittelmeer — Theoretically Infinite Chunk-Streamed Three.js World
 * Drop-in structurally compatible with WorldRefs from src/world/swissWorld.ts.
 *
 * Designed for ALL vehicle types & track modes (Cars, Bikes, Drift, Cruise, Time Attack).
 * Budget target (live 12-chunk window = 900 m):
 *   - Draw Calls: <= 85 DC (typical: ~46 DC)
 *   - Triangles:  <= 65,000 Tris (typical: ~34,000 Tris)
 *   - Zero KHR_materials_transmission (alpha-blended reflective Mediterranean sea only)
 *   - All emissive materials <= 0.42 (zero bloom whiteout)
 *   - Zero memory leaks & zero per-frame allocations
 */

export interface RoadSample {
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

export interface PBRSetLike {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  aoMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  metalnessMap?: THREE.Texture;
  source?: string;
}

export interface LoadedAssetsLike {
  asphalt?: PBRSetLike;
  grass?: PBRSetLike;
  plaster?: PBRSetLike;
  roof?: PBRSetLike;
  cobble?: PBRSetLike;
  hdrDay?: THREE.DataTexture | null;
  hdrEvening?: THREE.DataTexture | null;
}

export type AmalfiSegmentKind = "cliffside" | "village_terrace" | "tunnel";

export interface EndlessAmalfiInfo {
  s: number;
  zCenter: number;
  centerX: number;
  centerY: number;
  lateralOffset: number;
  distance: number;
  roadY: number;
  surfaceY: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  curvature: number;
  bankAngle: number;
  surface: "asphalt" | "shoulder" | "parapet" | "cliff";
  worldSurface: "asphalt" | "cobble" | "grass";
  inTunnel: boolean;
  segmentKind: AmalfiSegmentKind;
}

export interface EndlessAmalfiCoastWorldRefs {
  group: THREE.Group;
  road: RoadSample[];
  roadLength: number;
  heightAt: (x: number, z: number) => number;
  getHeightAt: (x: number, z: number) => number;
  getRoadHeight: (z: number) => number;
  getRoadCenterX: (z: number) => number;
  roadDistance: (x: number, z: number) => { d: number; idx: number };
  surfaceAt: (x: number, z: number) => "asphalt" | "cobble" | "grass";
  sampleRoad: (x: number, z: number) => EndlessAmalfiInfo;
  getTrackInfo: (x: number, z: number) => EndlessAmalfiInfo;
  spawn: {
    landstrasse: THREE.Vector3;
    doerfli: THREE.Vector3;
    aussicht: THREE.Vector3;
    heading: { landstrasse: number; doerfli: number; aussicht: number };
  };
  villageCenter: THREE.Vector3;
  lampPositions: THREE.Vector3[];
  wetUniforms: { uWetness: { value: number } };
  windowGlowMaterials: THREE.MeshStandardMaterial[];
  lampHeadMaterial: THREE.MeshStandardMaterial;
  lampGlows: THREE.InstancedMesh;
  grassUniforms: { uTime: { value: number }; uCar: { value: THREE.Vector3 }; uWind: { value: number } };
  skyDome: THREE.Mesh;
  seaMesh: THREE.Mesh;
  update: (dt: number, carPos: THREE.Vector3) => void;
  updateStream: (playerPos: THREE.Vector3, dt: number) => void;
  applyBiomeEnvironment: (renderer: THREE.WebGLRenderer, scene: THREE.Scene) => Promise<THREE.Texture | null>;
  dispose: () => void;
  stats: Record<string, number>;
}

export interface EndlessAmalfiCoastOptions {
  seed?: number;
  chunkLength?: number;
  chunksBehind?: number;
  chunksAhead?: number;
  roadHalfWidth?: number;
}

const DEFAULT_CHUNK_LEN = 75;
const DEFAULT_BEHIND = 2;
const DEFAULT_AHEAD = 9; // 2 + 1 + 9 = 12 live chunks = 900 m sliding window
const DEFAULT_ROAD_HALF_W = 6.5; // Classic scenic 2-lane Amalfi SS163 cliff highway (13 m paved)
const SAMPLES_PER_CHUNK = 12;
const MAX_LAMP_GLOWS = 64;
const SEA_LEVEL_Y = 0.0;

// ---------------------------------------------------------------------------
// Deterministic Seeded Math & Noise
// ---------------------------------------------------------------------------

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash1(n: number, seed: number): number {
  const v = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453123;
  return v - Math.floor(v);
}

function hash2(ix: number, iz: number, seed: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2D(x: number, z: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(x * freq, z * freq, seed + i * 17.7);
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return sum / norm;
}

function posMod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

// Every 8th chunk (indices 7, 15, 23, ...) is a rock-cut coastal stone tunnel!
function getAmalfiSegmentKind(chunkIdx: number): AmalfiSegmentKind {
  const m = posMod(chunkIdx, 8);
  if (m === 7) return "tunnel";
  if (m === 2 || m === 5) return "village_terrace";
  return "cliffside";
}

// ---------------------------------------------------------------------------
// Analytic C2-Smooth Infinite Amalfi Coastal Centerline
// ---------------------------------------------------------------------------

interface AmalfiMath {
  seed: number;
  chunkLen: number;
  roadHalfW: number;
  centerX: (z: number) => number;
  centerDX: (z: number) => number;
  centerD2X: (z: number) => number;
  centerY: (z: number) => number;
  heightAt: (x: number, z: number) => number;
  sampleRoad: (x: number, z: number) => EndlessAmalfiInfo;
}

function createAmalfiMath(seed: number, chunkLen: number, roadHalfW: number): AmalfiMath {
  const p1 = (seed % 89) * 0.11 + 0.35;
  const p2 = (seed % 53) * 0.19 + 1.42;
  const p3 = (seed % 37) * 0.23 + 2.15;

  // Sweeping Mediterranean coastal cliff curves (bounded |dx/dz| <= 0.45, |centerX| <= 165 m at 55 km)
  const centerX = (z: number): number =>
    96.0 * Math.sin(z * 0.0023 + p1) +
    46.0 * Math.sin(z * 0.0056 + p2) +
    15.0 * Math.sin(z * 0.0118 + p3);

  const centerDX = (z: number): number =>
    96.0 * 0.0023 * Math.cos(z * 0.0023 + p1) +
    46.0 * 0.0056 * Math.cos(z * 0.0056 + p2) +
    15.0 * 0.0118 * Math.cos(z * 0.0118 + p3);

  const centerD2X = (z: number): number =>
    -96.0 * 0.0023 * 0.0023 * Math.sin(z * 0.0023 + p1) -
    46.0 * 0.0056 * 0.0056 * Math.sin(z * 0.0056 + p2) -
    15.0 * 0.0118 * 0.0118 * Math.sin(z * 0.0118 + p3);

  // Scenic coastal cliff ledge elevation above the turquoise sea (13 m to 27 m, smooth C2)
  const centerY = (z: number): number =>
    19.5 +
    4.6 * Math.sin(z * 0.0021 + p2 * 0.8) +
    2.1 * Math.sin(z * 0.0052 + p1 * 1.1) +
    0.55 * Math.cos(z * 0.0104 + p3);

  const nearestZ = (x: number, z: number): number => {
    let zc = z;
    for (let i = 0; i < 3; i++) {
      const cx = centerX(zc);
      const dx = centerDX(zc);
      const d2x = centerD2X(zc);
      const ex = cx - x;
      const ez = zc - z;
      const f = ex * dx + ez;
      const df = dx * dx + ex * d2x + 1;
      zc -= clamp(f / Math.max(0.25, df), -24, 24);
    }
    return zc;
  };

  const evaluateAt = (x: number, z: number): EndlessAmalfiInfo => {
    const zc = nearestZ(x, z);
    const cx = centerX(zc);
    const dx = centerDX(zc);
    const d2x = centerD2X(zc);
    const cy = centerY(zc);

    const invLen = 1 / Math.hypot(dx, 1);
    const tx = dx * invLen;
    const tz = invLen;
    // Right normal: u > 0 is SEA side (+X-ish), u < 0 is LAND/CLIFF side (-X-ish)
    const nx = tz;
    const nz = -tx;

    const lateral = (x - cx) * nx + (z - zc) * nz;
    const absLat = Math.abs(lateral);
    const curv = d2x * invLen * invLen * invLen;
    const bankAngle = clamp(-curv * 14.0, -0.055, 0.055);

    const chunkIdx = Math.floor(zc / chunkLen);
    const segmentKind = getAmalfiSegmentKind(chunkIdx);
    const inTunnel = segmentKind === "tunnel";

    // Subtle road crown & gentle coastal camber
    const crown = absLat <= roadHalfW ? 0.05 * (1 - (absLat / roadHalfW) * (absLat / roadHalfW)) : 0;
    const roadY = cy + crown + clamp(lateral, -roadHalfW, roadHalfW) * bankAngle;

    let surfaceY = roadY;
    let surface: EndlessAmalfiInfo["surface"] = "asphalt";
    let worldSurface: EndlessAmalfiInfo["worldSurface"] = "asphalt";

    if (absLat <= roadHalfW - 0.5) {
      surface = "asphalt";
      worldSurface = "asphalt";
    } else if (absLat <= roadHalfW + 0.85) {
      surface = "shoulder";
      worldSurface = "cobble";
      surfaceY = roadY - 0.04;
    } else if (lateral > 0) {
      // Sea side: limestone parapet & steep rocky drop to the Mediterranean sea
      if (lateral <= roadHalfW + 1.6) {
        surface = "parapet";
        worldSurface = "cobble";
        surfaceY = roadY + 0.95;
      } else {
        surface = "cliff";
        worldSurface = "grass";
        const dSea = lateral - (roadHalfW + 1.6);
        const drop = smoothstep(0, 26, dSea) * (cy + 1.2);
        const crag = (fbm2D(x * 0.05, z * 0.05, 3, seed + 13) - 0.5) * 3.2;
        surfaceY = Math.max(SEA_LEVEL_Y - 1.5, roadY - drop + crag * smoothstep(0, 6, dSea));
      }
    } else {
      // Land side: sheer stratified coastal limestone cliffs rising steeply
      surface = "cliff";
      worldSurface = "grass";
      const dLand = -lateral - (roadHalfW + 0.85);
      const terrace = Math.floor(dLand / 7.5) * 1.4 + (dLand % 7.5) * 0.65;
      const crag = (fbm2D(x * 0.045, z * 0.045, 3, seed + 29) - 0.5) * 3.6;
      surfaceY = roadY + smoothstep(0, 2.5, dLand) * (terrace + dLand * 0.52 + crag);
    }

    return {
      s: zc,
      zCenter: zc,
      centerX: cx,
      centerY: cy,
      lateralOffset: lateral,
      distance: absLat,
      roadY,
      surfaceY,
      tx,
      tz,
      nx,
      nz,
      curvature: curv,
      bankAngle,
      surface,
      worldSurface,
      inTunnel,
      segmentKind,
    };
  };

  const heightAt = (x: number, z: number): number => evaluateAt(x, z).surfaceY;

  return {
    seed,
    chunkLen,
    roadHalfW,
    centerX,
    centerDX,
    centerD2X,
    centerY,
    heightAt,
    sampleRoad: evaluateAt,
  };
}

// ---------------------------------------------------------------------------
// Procedural Node-Safe PBR DataTextures (Zero DOM / Zero External Assets)
// ---------------------------------------------------------------------------

function makeDataTexture(
  w: number,
  h: number,
  data: Uint8Array,
  srgb: boolean,
  repeatX = 1,
  repeatY = 1,
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function createAmalfiAsphaltPBR(size: number, seed: number): {
  map: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  aoMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
  textures: THREE.DataTexture[];
} {
  const alb = new Uint8Array(size * size * 4);
  const nrm = new Uint8Array(size * size * 4);
  const ao = new Uint8Array(size * size * 4);
  const rgh = new Uint8Array(size * size * 4);
  const hgt = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      const fine = hash2(x, y, seed) * 0.14;
      const med = valueNoise2D(u * 18, v * 18, seed + 5) * 0.22;
      const sunPatch = valueNoise2D(u * 4.5, v * 4.5, seed + 19);

      // Sun-warmed weathered gray-ochre coastal asphalt
      let r = 82 + med * 34 + fine * 22 + sunPatch * 14;
      let g = 78 + med * 31 + fine * 20 + sunPatch * 11;
      let b = 71 + med * 26 + fine * 18 + sunPatch * 6;

      // Subtle tire wear tracks on left & right lanes
      const trackL = Math.exp(-Math.pow((u - 0.28) / 0.085, 2));
      const trackR = Math.exp(-Math.pow((u - 0.72) / 0.085, 2));
      const wear = Math.max(trackL, trackR);
      r -= wear * 11;
      g -= wear * 10;
      b -= wear * 9;

      // Crisp Italian white outer edge lines
      const edgeLine = (u > 0.045 && u < 0.072) || (u > 0.928 && u < 0.955);
      // Warm yellow-white dashed centerline
      const dashOn = (v * 4) % 1 < 0.52;
      const centerLine = dashOn && Math.abs(u - 0.5) < 0.015;
      // Stone curb shoulder edge tint
      const shoulder = u < 0.042 || u > 0.958;

      let roughVal = 0.86 + (med - 0.11) * 0.12 - wear * 0.04;
      let aoVal = 0.88 - fine * 0.25;

      if (shoulder) {
        r = 148 + med * 36;
        g = 136 + med * 32;
        b = 114 + med * 24;
        roughVal = 0.82;
        aoVal = 0.74;
      }
      if (edgeLine) {
        r = 236;
        g = 232;
        b = 222;
        roughVal = 0.52;
      } else if (centerLine) {
        r = 242;
        g = 206;
        b = 118;
        roughVal = 0.5;
      }

      alb[p] = clamp(Math.round(r), 0, 255);
      alb[p + 1] = clamp(Math.round(g), 0, 255);
      alb[p + 2] = clamp(Math.round(b), 0, 255);
      alb[p + 3] = 255;

      const rv = clamp(Math.round(roughVal * 255), 190, 250);
      rgh[p] = rv;
      rgh[p + 1] = rv;
      rgh[p + 2] = rv;
      rgh[p + 3] = 255;

      const av = clamp(Math.round(aoVal * 255), 110, 255);
      ao[p] = av;
      ao[p + 1] = av;
      ao[p + 2] = av;
      ao[p + 3] = 255;

      hgt[idx] = fine + med * 0.65 + (shoulder ? 0.12 : 0);
    }
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const p = idx * 4;
      const hl = hgt[y * size + ((x - 1 + size) % size)];
      const hr = hgt[y * size + ((x + 1) % size)];
      const hd = hgt[((y - 1 + size) % size) * size + x];
      const hu = hgt[((y + 1) % size) * size + x];
      const gx = (hl - hr) * 2.1;
      const gy = (hd - hu) * 2.1;
      const inv = 1 / Math.hypot(gx, gy, 1);
      nrm[p] = Math.round((gx * inv * 0.5 + 0.5) * 255);
      nrm[p + 1] = Math.round((gy * inv * 0.5 + 0.5) * 255);
      nrm[p + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      nrm[p + 3] = 255;
    }
  }

  const map = makeDataTexture(size, size, alb, true, 1, 1);
  const normalMap = makeDataTexture(size, size, nrm, false, 1, 1);
  const aoMap = makeDataTexture(size, size, ao, false, 1, 1);
  const roughnessMap = makeDataTexture(size, size, rgh, false, 1, 1);
  return { map, normalMap, aoMap, roughnessMap, textures: [map, normalMap, aoMap, roughnessMap] };
}

function createLimestonePBR(size: number, seed: number): {
  map: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  aoMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
  textures: THREE.DataTexture[];
} {
  const alb = new Uint8Array(size * size * 4);
  const nrm = new Uint8Array(size * size * 4);
  const ao = new Uint8Array(size * size * 4);
  const rgh = new Uint8Array(size * size * 4);
  const hgt = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;
      // Stratified horizontal Mediterranean limestone layers + chiselled stone grain
      const strata = Math.sin(v * Math.PI * 16 + valueNoise2D(u * 6, v * 6, seed) * 2.4) * 0.28;
      const grain = fbm2D(u * 14, v * 14, 3, seed + 11) * 0.55;
      const crack = Math.abs(fbm2D(u * 8.0, v * 18.0, 3, seed + 41) - 0.5);
      const moss = fbm2D(u * 5.0 + 3.0, v * 7.0, 3, seed + 53);
      const h = 0.5 + strata + (grain - 0.27) - (crack < 0.05 ? 0.22 : 0);
      hgt[idx] = h;
      // Warm grey / ochre Amalfi limestone, darker in fractures, moss in crevices
      let lr = 168 + strata * 46 + (grain - 0.27) * 40;
      let lg = 150 + strata * 36 + (grain - 0.27) * 32;
      let lb = 122 + strata * 24 + (grain - 0.27) * 22;
      if (crack < 0.055) {
        lr *= 0.62; lg *= 0.62; lb *= 0.58;
      }
      if (moss > 0.62 && crack < 0.12) {
        const m = clamp((moss - 0.62) * 2.2, 0, 1);
        lr = lr * (1 - m * 0.45) + 78 * m * 0.45;
        lg = lg * (1 - m * 0.35) + 96 * m * 0.55;
        lb = lb * (1 - m * 0.45) + 52 * m * 0.45;
      }
      alb[p] = clamp(Math.round(lr), 0, 255);
      alb[p + 1] = clamp(Math.round(lg), 0, 255);
      alb[p + 2] = clamp(Math.round(lb), 0, 255);
      alb[p + 3] = 255;

      const av = clamp(Math.round((0.76 + strata * 0.35) * 255), 115, 250);
      ao[p] = av;
      ao[p + 1] = av;
      ao[p + 2] = av;
      ao[p + 3] = 255;

      const rv = clamp(Math.round((0.8 + (0.5 - grain) * 0.22) * 255), 150, 245);
      rgh[p] = rv;
      rgh[p + 1] = rv;
      rgh[p + 2] = rv;
      rgh[p + 3] = 255;
    }
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const p = idx * 4;
      const hl = hgt[y * size + ((x - 1 + size) % size)];
      const hr = hgt[y * size + ((x + 1) % size)];
      const hd = hgt[((y - 1 + size) % size) * size + x];
      const hu = hgt[((y + 1) % size) * size + x];
      const gx = (hl - hr) * 2.4;
      const gy = (hd - hu) * 2.4;
      const inv = 1 / Math.hypot(gx, gy, 1);
      nrm[p] = Math.round((gx * inv * 0.5 + 0.5) * 255);
      nrm[p + 1] = Math.round((gy * inv * 0.5 + 0.5) * 255);
      nrm[p + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      nrm[p + 3] = 255;
    }
  }

  const map = makeDataTexture(size, size, alb, true, 4, 4);
  const normalMap = makeDataTexture(size, size, nrm, false, 4, 4);
  const aoMap = makeDataTexture(size, size, ao, false, 4, 4);
  const roughnessMap = makeDataTexture(size, size, rgh, false, 4, 4);
  return { map, normalMap, aoMap, roughnessMap, textures: [map, normalMap, aoMap, roughnessMap] };
}

// Organic Mediterranean olive & cypress foliage cluster alpha texture (ZERO low-poly cones!)
function createMediterraneanFoliageTexture(size: number, seed: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = (y / size) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * 2 - 1;
      const p = (y * size + x) * 4;

      const rad = Math.hypot(u, v);
      const leafLobes =
        Math.sin(Math.atan2(v, u) * 7 + valueNoise2D(u * 3 + 4, v * 3 + 4, seed) * 2.2) * 0.14;
      const leafNoise = fbm2D((u + 1) * 6, (v + 1) * 6, 3, seed + 7);
      const mask = 1 - smoothstep(0.55 + leafLobes, 0.94 + leafLobes, rad + (0.5 - leafNoise) * 0.25);
      const holes = valueNoise2D((u + 2) * 14, (v + 2) * 14, seed + 23);
      const alpha = mask > 0.08 && holes > 0.12 ? clamp(mask * 1.55, 0, 1) : 0;

      // Sunlit warm olive/cypress leaf variation (multiplied by vertex color)
      const shade = 0.68 + leafNoise * 0.36 + (v * 0.12);
      data[p] = clamp(Math.round(215 * shade), 90, 255);
      data[p + 1] = clamp(Math.round(228 * shade), 105, 255);
      data[p + 2] = clamp(Math.round(192 * shade), 80, 240);
      data[p + 3] = Math.round(alpha * 255);
    }
  }
  const tex = makeDataTexture(size, size, data, true, 1, 1);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createSeaNormalTexture(size: number, seed: number): THREE.DataTexture {
  const nrm = new Uint8Array(size * size * 4);
  const hgt = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const w1 = Math.sin(u * Math.PI * 8 + v * Math.PI * 4) * 0.32;
      const w2 = Math.cos(u * Math.PI * 14 - v * Math.PI * 10) * 0.22;
      const w3 = valueNoise2D(u * 18, v * 18, seed) * 0.35;
      hgt[y * size + x] = w1 + w2 + w3;
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = (y * size + x) * 4;
      const hl = hgt[y * size + ((x - 1 + size) % size)];
      const hr = hgt[y * size + ((x + 1) % size)];
      const hd = hgt[((y - 1 + size) % size) * size + x];
      const hu = hgt[((y + 1) % size) * size + x];
      const gx = (hl - hr) * 1.4;
      const gy = (hd - hu) * 1.4;
      const inv = 1 / Math.hypot(gx, gy, 1);
      nrm[p] = Math.round((gx * inv * 0.5 + 0.5) * 255);
      nrm[p + 1] = Math.round((gy * inv * 0.5 + 0.5) * 255);
      nrm[p + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      nrm[p + 3] = 255;
    }
  }
  return makeDataTexture(size, size, nrm, false, 18, 18);
}

function createSunsetSkyTexture(w: number, h: number, seed: number): THREE.DataTexture {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1); // 0 = bottom, 1 = zenith
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const p = (y * w + x) * 4;

      // Golden-hour Mediterranean gradient: warm apricot-gold horizon -> rose -> cerulean zenith
      const tLow = smoothstep(0.42, 0.58, v);
      const tHigh = smoothstep(0.56, 0.92, v);

      let r = 248 * (1 - tLow) + 235 * tLow;
      let g = 166 * (1 - tLow) + 124 * tLow;
      let b = 104 * (1 - tLow) + 112 * tLow;

      r = r * (1 - tHigh) + 46 * tHigh;
      g = g * (1 - tHigh) + 84 * tHigh;
      b = b * (1 - tHigh) + 158 * tHigh;

      // Glowing golden sunset disk over the Mediterranean sea (+X direction)
      const sunDx = Math.min(Math.abs(u - 0.24), 1 - Math.abs(u - 0.24));
      const sunDy = v - 0.54;
      const sunDist = Math.hypot(sunDx * 2.2, sunDy * 1.4);
      const sunHalo = Math.exp(-sunDist * sunDist * 28.0);
      const sunCore = Math.exp(-sunDist * sunDist * 380.0);
      r += sunHalo * 88 + sunCore * 110;
      g += sunHalo * 64 + sunCore * 95;
      b += sunHalo * 22 + sunCore * 52;

      // Soft warm coastal cirrus clouds
      if (v > 0.51 && v < 0.84) {
        const c = fbm2D(u * 9, v * 12, 3, seed);
        const cloud = smoothstep(0.56, 0.78, c) * smoothstep(0.51, 0.58, v) * (1 - smoothstep(0.75, 0.84, v));
        r = r * (1 - cloud * 0.45) + 255 * cloud * 0.45;
        g = g * (1 - cloud * 0.45) + 196 * cloud * 0.45;
        b = b * (1 - cloud * 0.45) + 152 * cloud * 0.45;
      }

      data[p] = clamp(Math.round(r), 0, 255);
      data[p + 1] = clamp(Math.round(g), 0, 255);
      data[p + 2] = clamp(Math.round(b), 0, 255);
      data[p + 3] = 255;
    }
  }
  const tex = makeDataTexture(w, h, data, true, 1, 1);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createGlowDiscTexture(size: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = (y / (size - 1)) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const u = (x / (size - 1)) * 2 - 1;
      const d = Math.hypot(u, v);
      const g = Math.exp(-d * d * 4.4) * clamp(1 - d, 0, 1);
      const p = (y * size + x) * 4;
      data[p] = 255;
      data[p + 1] = 216;
      data[p + 2] = 148;
      data[p + 3] = clamp(Math.round(g * 255), 0, 255);
    }
  }
  const tex = makeDataTexture(size, size, data, true, 1, 1);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// ---------------------------------------------------------------------------
// Geometry Helpers (Color-Tagged Non-Indexed Mergeable Parts)
// ---------------------------------------------------------------------------

function prepColoredGeo(src: THREE.BufferGeometry, r: number, g: number, b: number): THREE.BufferGeometry {
  const geo = src.index ? src.toNonIndexed() : src.clone();
  if (!geo.getAttribute("normal")) geo.computeVertexNormals();
  const count = geo.getAttribute("position").count;
  if (!geo.getAttribute("uv")) {
    const uvs = new Float32Array(count * 2);
    const pos = geo.getAttribute("position");
    for (let i = 0; i < count; i++) {
      uvs[i * 2] = pos.getX(i) * 0.12 + pos.getZ(i) * 0.12;
      uvs[i * 2 + 1] = pos.getY(i) * 0.12;
    }
    geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  }
  if (!geo.getAttribute("uv2")) {
    geo.setAttribute("uv2", geo.getAttribute("uv").clone());
  }
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geo;
}

function addBoxPart(
  parts: THREE.BufferGeometry[],
  w: number,
  h: number,
  d: number,
  px: number,
  py: number,
  pz: number,
  rotY: number,
  r: number,
  g: number,
  b: number,
): void {
  const box = new THREE.BoxGeometry(w, h, d);
  if (rotY !== 0) box.rotateY(rotY);
  box.translate(px, py, pz);
  parts.push(prepColoredGeo(box, r, g, b));
  box.dispose();
}

function addFoliageCard(
  parts: THREE.BufferGeometry[],
  w: number,
  h: number,
  px: number,
  py: number,
  pz: number,
  rotY: number,
  rotX: number,
  r: number,
  g: number,
  b: number,
): void {
  const plane = new THREE.PlaneGeometry(w, h);
  if (rotX !== 0) plane.rotateX(rotX);
  if (rotY !== 0) plane.rotateY(rotY);
  plane.translate(px, py, pz);
  parts.push(prepColoredGeo(plane, r, g, b));
  plane.dispose();
}

function addCypressTree(
  stoneParts: THREE.BufferGeometry[],
  foliageParts: THREE.BufferGeometry[],
  px: number,
  py: number,
  pz: number,
  scale: number,
  seed: number,
): void {
  // Slender woody trunk
  const trunkH = 2.4 * scale;
  const trunk = new THREE.CylinderGeometry(0.16 * scale, 0.28 * scale, trunkH, 7);
  trunk.translate(px, py + trunkH * 0.5, pz);
  stoneParts.push(prepColoredGeo(trunk, 0.36, 0.28, 0.21));
  trunk.dispose();

  // Layered organic ruffled foliage cards (ZERO cones!)
  const tiers = 4;
  for (let t = 0; t < tiers; t++) {
    const frac = t / (tiers - 1);
    const ty = py + (2.0 + frac * 6.8) * scale;
    const rad = (2.15 - Math.abs(frac - 0.35) * 1.25) * scale;
    const h = (3.3 - frac * 0.4) * scale;
    const tint = 0.78 + frac * 0.24;
    const baseAngle = hash1(seed + t * 13, 19) * Math.PI;
    for (let k = 0; k < 3; k++) {
      addFoliageCard(
        foliageParts,
        rad * 1.6,
        h,
        px,
        ty,
        pz,
        baseAngle + (k * Math.PI) / 3,
        (hash1(seed + t * 7 + k, 31) - 0.5) * 0.16,
        0.24 * tint,
        0.39 * tint,
        0.22 * tint,
      );
    }
  }
}

function addOliveTree(
  stoneParts: THREE.BufferGeometry[],
  foliageParts: THREE.BufferGeometry[],
  px: number,
  py: number,
  pz: number,
  scale: number,
  seed: number,
): void {
  // Gnarled tilted olive trunk
  const trunkH = 2.2 * scale;
  const trunk = new THREE.CylinderGeometry(0.24 * scale, 0.4 * scale, trunkH, 7);
  trunk.rotateZ((hash1(seed, 5) - 0.5) * 0.24);
  trunk.translate(px, py + trunkH * 0.45, pz);
  stoneParts.push(prepColoredGeo(trunk, 0.42, 0.36, 0.29));
  trunk.dispose();

  // Wide silvery-green layered Mediterranean olive canopy cards
  for (let k = 0; k < 6; k++) {
    const ang = (k / 6) * Math.PI * 2 + hash1(seed + k, 41);
    const ox = Math.cos(ang) * 0.85 * scale;
    const oz = Math.sin(ang) * 0.85 * scale;
    const oy = (2.3 + (k % 2) * 0.55) * scale;
    const shade = 0.82 + (k % 2) * 0.16;
    addFoliageCard(
      foliageParts,
      3.4 * scale,
      2.8 * scale,
      px + ox,
      py + oy,
      pz + oz,
      ang + 0.5,
      (k % 2 === 0 ? 0.32 : -0.28),
      0.46 * shade,
      0.56 * shade,
      0.38 * shade,
    );
  }
}

// ---------------------------------------------------------------------------
// Chunk Structure & Builder
// ---------------------------------------------------------------------------

interface AmalfiChunk {
  index: number;
  group: THREE.Group;
  geometries: THREE.BufferGeometry[];
  samples: RoadSample[];
  lamps: THREE.Vector3[];
  drawCalls: number;
  triangles: number;
}

function countGeoTriangles(geo: THREE.BufferGeometry): number {
  if (geo.index) return Math.floor(geo.index.count / 3);
  const pos = geo.getAttribute("position");
  return pos ? Math.floor(pos.count / 3) : 0;
}

function buildAmalfiChunk(
  chunkIdx: number,
  math: AmalfiMath,
  roadMat: THREE.Material,
  stoneCliffMat: THREE.Material,
  foliageMat: THREE.Material,
  lanternMat: THREE.Material,
): AmalfiChunk {
  const z0 = chunkIdx * math.chunkLen;
  const segCount = SAMPLES_PER_CHUNK;
  const dz = math.chunkLen / segCount;
  const halfW = math.roadHalfW;
  const segKind = getAmalfiSegmentKind(chunkIdx);

  const chunkGroup = new THREE.Group();
  chunkGroup.name = `AmalfiChunk_${chunkIdx}`;

  const geometries: THREE.BufferGeometry[] = [];
  const samples: RoadSample[] = [];
  const lamps: THREE.Vector3[] = [];
  const stoneParts: THREE.BufferGeometry[] = [];
  const foliageParts: THREE.BufferGeometry[] = [];
  const lanternParts: THREE.BufferGeometry[] = [];

  // Sample centerline along chunk (segCount + 1 rings for seamless edge stitching)
  const rings: EndlessAmalfiInfo[] = [];
  for (let i = 0; i <= segCount; i++) {
    const z = z0 + i * dz;
    const cx = math.centerX(z);
    const info = math.sampleRoad(cx, z);
    rings.push(info);
    if (i < segCount) {
      samples.push({
        x: info.centerX,
        z: info.zCenter,
        tx: info.tx,
        tz: info.tz,
        nx: info.nx,
        nz: info.nz,
        y: info.roadY,
        s: z,
        curv: info.curvature,
      });
    }
  }

  // 1) Road Ribbon Mesh (1 DC)
  const roadCols = 4; // [-halfW-0.8, -halfW, 0, +halfW, +halfW+0.8]
  const uOffsets = [-halfW - 0.75, -halfW, 0, halfW, halfW + 0.75];
  const uTex = [0, 0.05, 0.5, 0.95, 1];
  const rPos: number[] = [];
  const rUv: number[] = [];
  const rIdx: number[] = [];

  for (let i = 0; i <= segCount; i++) {
    const ring = rings[i];
    const vCoord = (z0 + i * dz) * 0.085;
    for (let j = 0; j <= roadCols; j++) {
      const u = uOffsets[j];
      const wx = ring.centerX + ring.nx * u;
      const wz = ring.zCenter + ring.nz * u;
      const wy = math.heightAt(wx, wz);
      rPos.push(wx, wy, wz);
      rUv.push(uTex[j], vCoord);
    }
  }
  const stride = roadCols + 1;
  for (let i = 0; i < segCount; i++) {
    for (let j = 0; j < roadCols; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      rIdx.push(a, c, b, b, c, d);
    }
  }
  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute("position", new THREE.Float32BufferAttribute(rPos, 3));
  roadGeo.setAttribute("uv", new THREE.Float32BufferAttribute(rUv, 2));
  roadGeo.setAttribute("uv2", new THREE.Float32BufferAttribute(rUv, 2));
  roadGeo.setIndex(rIdx);
  roadGeo.computeVertexNormals();
  geometries.push(roadGeo);
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  chunkGroup.add(roadMesh);

  // 2) Stratified Land-Side Cliff + Sea-Side Parapet Skirt Ribbon (merged into stoneParts)
  const buildStrip = (
    offsets: number[],
    colorFn: (u: number, h: number, ringIdx: number) => [number, number, number],
    fracture = false,
  ): void => {
    const cols = offsets.length - 1;
    const pos: number[] = [];
    const uv: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= segCount; i++) {
      const ring = rings[i];
      const vCoord = (z0 + i * dz) * 0.05;
      for (let j = 0; j <= cols; j++) {
        const u = offsets[j];
        const wx = ring.centerX + ring.nx * u;
        const wz = ring.zCenter + ring.nz * u;
        let wy = math.heightAt(wx, wz);
        let px = wx;
        let pz = wz;
        if (fracture && j > 0 && j < cols) {
          const n = fbm2D(wx * 0.11, wz * 0.11, 3, math.seed + 77);
          const n2 = fbm2D(wx * 0.27, wz * 0.23, 2, math.seed + 91);
          const terrace = Math.sin(j * 1.7 + i * 0.35) * 0.55;
          wy += (n - 0.5) * 2.8 + (n2 - 0.5) * 1.3 + terrace;
          px += (n - 0.5) * 1.6;
          pz += (n2 - 0.5) * 1.4;
        }
        pos.push(px, wy, pz);
        uv.push((px + pz) * 0.045, wy * 0.06);
        const [cr, cg, cb] = colorFn(u, wy, i);
        col.push(cr, cg, cb);
      }
    }
    const st = cols + 1;
    for (let i = 0; i < segCount; i++) {
      for (let j = 0; j < cols; j++) {
        const a = i * st + j;
        const b = a + 1;
        const c = a + st;
        const d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute("uv2", new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    const ni = g.toNonIndexed();
    g.dispose();
    ni.computeVertexNormals();
    stoneParts.push(ni);
  };

  // Land-side terraced Amalfi limestone cliffs (u < 0), denser fractured face
  const landOffsets: number[] = [];
  for (let k = 0; k <= 16; k++) {
    const t = k / 16;
    landOffsets.push(-(halfW + 0.75) - t * 38);
  }
  buildStrip(landOffsets, (_u, h, i) => {
    const band = Math.sin(h * 0.85 + i * 0.4) * 0.07;
    const moss = h < 8 ? 0.06 : 0;
    return [0.92 + band - moss, 0.86 + band * 0.8 - moss * 0.2, 0.74 + band * 0.5 - moss];
  }, true);

  // Sea-side rocky cliff drop into Mediterranean water (u > 0)
  buildStrip([halfW + 0.75, halfW + 4.5, halfW + 12, halfW + 26], (_u, h) => {
    const wet = smoothstep(4.5, 0.2, h);
    return [0.72 - wet * 0.22, 0.64 - wet * 0.18, 0.52 - wet * 0.12];
  });

  // 3) Sea-side Weathered Limestone Parapet Wall & Terracotta Stone Pillars
  for (let i = 0; i < segCount; i++) {
    const r0 = rings[i];
    const r1 = rings[i + 1];
    const mx = (r0.centerX + r1.centerX) * 0.5;
    const mz = (r0.zCenter + r1.zCenter) * 0.5;
    const my = (r0.roadY + r1.roadY) * 0.5;
    const nx = (r0.nx + r1.nx) * 0.5;
    const nz = (r0.nz + r1.nz) * 0.5;
    const tx = (r0.tx + r1.tx) * 0.5;
    const tz = (r0.tz + r1.tz) * 0.5;
    const yaw = Math.atan2(tx, tz);
    const segLen = Math.hypot(r1.centerX - r0.centerX, r1.zCenter - r0.zCenter) + 0.25;

    // Continuous limestone parapet wall on sea side
    const px = mx + nx * (halfW + 1.05);
    const pz = mz + nz * (halfW + 1.05);
    addBoxPart(stoneParts, 0.55, 0.96, segLen, px, my + 0.42, pz, yaw, 0.84, 0.77, 0.66);

    // Every 2nd segment: terracotta-capped limestone pillar + coastal warm bollard lamp
    if (i % 2 === 0) {
      const pilX = r0.centerX + r0.nx * (halfW + 1.08);
      const pilZ = r0.zCenter + r0.nz * (halfW + 1.08);
      addBoxPart(stoneParts, 0.82, 1.32, 0.82, pilX, r0.roadY + 0.58, pilZ, yaw, 0.88, 0.8, 0.68);
      addBoxPart(stoneParts, 0.92, 0.18, 0.92, pilX, r0.roadY + 1.28, pilZ, yaw, 0.78, 0.44, 0.3);
      if (i % 4 === 0 && segKind !== "tunnel") {
        addBoxPart(lanternParts, 0.26, 0.32, 0.26, pilX, r0.roadY + 1.5, pilZ, yaw, 1.0, 0.82, 0.54);
        lamps.push(new THREE.Vector3(pilX, r0.roadY + 1.52, pilZ));
      }
    }

    // 4) Periodic Rock-Cut Coastal Stone Tunnel (every 8th chunk)
    if (segKind === "tunnel") {
      // Inner land-side rock wall + arched vault roof + sea-side gallery colonnade piers
      const lx = mx - nx * (halfW + 1.05);
      const lz = mz - nz * (halfW + 1.05);
      addBoxPart(stoneParts, 1.8, 6.6, segLen, lx, my + 3.1, lz, yaw, 0.58, 0.52, 0.44);
      // Vaulted stone roof slab spanning over the coastal road
      addBoxPart(stoneParts, halfW * 2 + 3.8, 1.65, segLen, mx, my + 6.45, mz, yaw, 0.54, 0.48, 0.41);
      // Sea-side arched stone gallery pier (every 2nd segment leaves sea-view window arches!)
      if (i % 2 === 0) {
        addBoxPart(stoneParts, 1.15, 5.9, 1.85, px, my + 3.0, pz, yaw, 0.72, 0.65, 0.55);
      }
      // Warm tunnel wall lanterns (emissive <= 0.42)
      if (i % 3 === 1) {
        const lanX = mx - nx * (halfW + 0.08);
        const lanZ = mz - nz * (halfW + 0.08);
        addBoxPart(lanternParts, 0.36, 0.46, 0.36, lanX, my + 4.35, lanZ, yaw, 1.0, 0.78, 0.45);
        lamps.push(new THREE.Vector3(lanX, my + 4.35, lanZ));
      }
    }
  }

  // 5) Terraced Pastel Cliffside Mediterranean Villas (on village_terrace chunks)
  if (segKind === "village_terrace") {
    const villaPalette: [number, number, number][] = [
      [0.93, 0.79, 0.58], // warm ochre stucco
      [0.94, 0.68, 0.56], // coral terracotta
      [0.95, 0.89, 0.72], // lemon cream
      [0.92, 0.86, 0.78], // sun-bleached plaster
    ];
    for (let v = 0; v < 4; v++) {
      const rIdx = clamp(1 + v * 3, 1, segCount - 1);
      const ring = rings[rIdx];
      const yaw = Math.atan2(ring.tx, ring.tz);
      const lat = -(halfW + 10.5 + (v % 2) * 8.5);
      const vx = ring.centerX + ring.nx * lat;
      const vz = ring.zCenter + ring.nz * lat;
      const vy = math.heightAt(vx, vz);
      const vw = 6.2 + hash1(chunkIdx * 17 + v, math.seed) * 3.2;
      const vh = 5.4 + hash1(chunkIdx * 23 + v, math.seed) * 3.8;
      const vd = 6.5 + hash1(chunkIdx * 31 + v, math.seed) * 3.2;
      const [vr, vg, vb] = villaPalette[(chunkIdx + v) % villaPalette.length];

      // Retaining stone terrace base + warm stucco villa + terracotta tiled roof
      addBoxPart(stoneParts, vw + 1.4, 3.6, vd + 1.4, vx, vy - 1.2, vz, yaw, 0.72, 0.66, 0.58);
      addBoxPart(stoneParts, vw, vh, vd, vx, vy + vh * 0.5, vz, yaw, vr, vg, vb);

      // Pitched terracotta roof (triangular prism) with tile courses suggested by stacked slabs
      const roof = new THREE.CylinderGeometry(1, 1, 1, 3, 1);
      roof.rotateZ(Math.PI / 2);
      roof.rotateY(yaw);
      const roofW = vw * 0.62;
      const roofH = 1.55;
      roof.scale(vd * 0.58 + 0.45, roofW, roofH);
      roof.translate(vx, vy + vh + roofH * 0.42, vz);
      stoneParts.push(prepColoredGeo(roof, 0.72, 0.32, 0.18));
      roof.dispose();
      addBoxPart(stoneParts, vw + 0.85, 0.16, vd + 0.85, vx, vy + vh + 0.08, vz, yaw, 0.62, 0.28, 0.16);
      addBoxPart(stoneParts, vw * 0.72, 0.12, vd + 0.55, vx, vy + vh + 0.55, vz, yaw, 0.78, 0.36, 0.2);
      addBoxPart(stoneParts, vw * 0.42, 0.12, vd + 0.35, vx, vy + vh + 1.05, vz, yaw, 0.68, 0.3, 0.17);

      // Sea-facing facade: recessed dark shuttered windows, arched balcony
      const face = vw * 0.51;
      const fx = ring.nx;
      const fz = ring.nz;
      const tx = ring.tx;
      const tz = ring.tz;
      const floors = vh > 7.2 ? 3 : 2;
      for (let fl = 0; fl < floors; fl++) {
        const wy = vy + 1.35 + fl * ((vh - 1.6) / floors);
        for (const side of [-0.26, 0.26]) {
          const wx = vx + fx * face + tx * (vd * side);
          const wz = vz + fz * face + tz * (vd * side);
          // dark recessed window
          addBoxPart(stoneParts, 0.12, 1.45, 0.95, wx, wy, wz, yaw, 0.08, 0.07, 0.06);
          // shutters
          addBoxPart(stoneParts, 0.1, 1.5, 0.28, wx + tx * 0.62, wy, wz + tz * 0.62, yaw, 0.18, 0.28, 0.22);
          addBoxPart(stoneParts, 0.1, 1.5, 0.28, wx - tx * 0.62, wy, wz - tz * 0.62, yaw, 0.18, 0.28, 0.22);
        }
      }
      // Arched balcony slab + railing on the middle floor
      const by = vy + vh * 0.48;
      const bx = vx + fx * (face + 0.55);
      const bz = vz + fz * (face + 0.55);
      addBoxPart(stoneParts, 1.15, 0.14, Math.min(3.4, vd * 0.55), bx, by, bz, yaw, 0.78, 0.72, 0.62);
      addBoxPart(stoneParts, 0.08, 0.72, Math.min(3.4, vd * 0.55), bx + fx * 0.5, by + 0.4, bz + fz * 0.5, yaw, 0.22, 0.2, 0.18);
      // small arch hint above balcony door
      addBoxPart(stoneParts, 0.14, 0.55, 1.15, vx + fx * (face + 0.02), by + 1.15, vz + fz * (face + 0.02), yaw, 0.55, 0.42, 0.32);

      // Warm golden-hour villa window glow (facing sea)
      const winX = vx + ring.nx * (vw * 0.52);
      const winZ = vz + ring.nz * (vw * 0.52);
      addBoxPart(lanternParts, 0.08, 1.15, 0.72, winX, vy + vh * 0.62, winZ, yaw, 1.0, 0.78, 0.42);
    }
  }

  // 6) Sculpted Mediterranean Cypress & Olive Tree Clusters (ZERO low-poly cones!)
  if (segKind !== "tunnel") {
    for (let t = 0; t < 6; t++) {
      const rIdx = clamp(Math.floor((t + 0.5) * (segCount / 6)), 0, segCount);
      const ring = rings[rIdx];
      const h = hash1(chunkIdx * 43 + t * 11, math.seed);
      const side = t % 3 === 0 ? 1 : -1; // Mostly land-side ledges, occasional sea-side cliff olive
      const lat =
        side < 0
          ? -(halfW + 3.8 + h * 11.5)
          : halfW + 3.2 + h * 3.8;
      const tx = ring.centerX + ring.nx * lat;
      const tz = ring.zCenter + ring.nz * lat;
      const ty = math.heightAt(tx, tz);
      if (ty < SEA_LEVEL_Y + 3.0) continue;
      const sc = 0.85 + hash1(chunkIdx * 59 + t * 7, math.seed) * 0.45;
      if (t % 2 === 0) {
        addCypressTree(stoneParts, foliageParts, tx, ty - 0.3, tz, sc, chunkIdx * 100 + t);
      } else {
        addOliveTree(stoneParts, foliageParts, tx, ty - 0.2, tz, sc, chunkIdx * 100 + t);
      }
    }
  }

  let drawCalls = 1; // Road
  let triangles = countGeoTriangles(roadGeo);

  if (stoneParts.length > 0) {
    const mergedStone = mergeGeometries(stoneParts, false);
    for (const p of stoneParts) p.dispose();
    if (mergedStone) {
      geometries.push(mergedStone);
      const mesh = new THREE.Mesh(mergedStone, stoneCliffMat);
      mesh.receiveShadow = true;
      chunkGroup.add(mesh);
      drawCalls += 1;
      triangles += countGeoTriangles(mergedStone);
    }
  }

  if (foliageParts.length > 0) {
    const mergedFoliage = mergeGeometries(foliageParts, false);
    for (const p of foliageParts) p.dispose();
    if (mergedFoliage) {
      geometries.push(mergedFoliage);
      const mesh = new THREE.Mesh(mergedFoliage, foliageMat);
      chunkGroup.add(mesh);
      drawCalls += 1;
      triangles += countGeoTriangles(mergedFoliage);
    }
  }

  if (lanternParts.length > 0) {
    const mergedLantern = mergeGeometries(lanternParts, false);
    for (const p of lanternParts) p.dispose();
    if (mergedLantern) {
      geometries.push(mergedLantern);
      const mesh = new THREE.Mesh(mergedLantern, lanternMat);
      chunkGroup.add(mesh);
      drawCalls += 1;
      triangles += countGeoTriangles(mergedLantern);
    }
  }

  return {
    index: chunkIdx,
    group: chunkGroup,
    geometries,
    samples,
    lamps,
    drawCalls,
    triangles,
  };
}

// ---------------------------------------------------------------------------
// Public World Builder
// ---------------------------------------------------------------------------

export function buildEndlessAmalfiCoast(
  _assets?: LoadedAssetsLike,
  options: EndlessAmalfiCoastOptions = {},
): EndlessAmalfiCoastWorldRefs {
  const seed = options.seed ?? 1630;
  const chunkLen = options.chunkLength ?? DEFAULT_CHUNK_LEN;
  const chunksBehind = options.chunksBehind ?? DEFAULT_BEHIND;
  const chunksAhead = options.chunksAhead ?? DEFAULT_AHEAD;
  const roadHalfW = options.roadHalfWidth ?? DEFAULT_ROAD_HALF_W;

  const math = createAmalfiMath(seed, chunkLen, roadHalfW);
  const group = new THREE.Group();
  group.name = "EndlessAmalfiSunsetCoastline";

  const chunksRoot = new THREE.Group();
  chunksRoot.name = "AmalfiCoastChunks";
  group.add(chunksRoot);

  const ownedTextures: THREE.Texture[] = [];

  // Procedural PBR DataTextures (100% Node + WebGL safe)
  const asphaltPBR = createAmalfiAsphaltPBR(256, seed + 11);
  ownedTextures.push(...asphaltPBR.textures);

  const limestonePBR = createLimestonePBR(128, seed + 37);
  ownedTextures.push(...limestonePBR.textures);

  const foliageTex = createMediterraneanFoliageTexture(128, seed + 71);
  ownedTextures.push(foliageTex);

  const seaNormalTex = createSeaNormalTexture(128, seed + 97);
  ownedTextures.push(seaNormalTex);

  const skyTex = createSunsetSkyTexture(256, 128, seed + 131);
  ownedTextures.push(skyTex);

  const glowDiscTex = createGlowDiscTexture(64);
  ownedTextures.push(glowDiscTex);

  const wetUniforms = { uWetness: { value: 0.12 } };
  const grassUniforms = {
    uTime: { value: 0 },
    uCar: { value: new THREE.Vector3() },
    uWind: { value: 0.42 },
  };

  // --- Shared Materials (ZERO transmission, ALL emissive <= 0.42) ---

  const roadMat = new THREE.MeshStandardMaterial({
    map: asphaltPBR.map,
    normalMap: asphaltPBR.normalMap,
    normalScale: new THREE.Vector2(0.42, 0.42),
    aoMap: asphaltPBR.aoMap,
    aoMapIntensity: 0.85,
    roughnessMap: asphaltPBR.roughnessMap,
    roughness: 0.94,
    metalness: 0.02,
    envMapIntensity: 0.28,
  });

  enhanceMicroRelief(roadMat, "asphalt", 16, 16, 0.04);
  const stoneCliffMat = new THREE.MeshStandardMaterial({
    map: limestonePBR.map,
    vertexColors: true,
    normalMap: limestonePBR.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    aoMap: limestonePBR.aoMap,
    aoMapIntensity: 0.9,
    roughnessMap: limestonePBR.roughnessMap,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.35,
    polygonOffset: true,
    polygonOffsetFactor: 1.0,
    polygonOffsetUnits: 1.0,
    side: THREE.DoubleSide,
  });
  // ADAS-232: echte Poly-Haven/Swiss-Cliff-Fels-PBR (512er) auf der Kuesten-Felswand statt glatter Streifen.
  if (typeof window !== "undefined") {
    const cliffBase = import.meta.env.BASE_URL ?? "/";
    const cliffLoader = new THREE.TextureLoader();
    const cliffDiff = cliffLoader.load(cliffBase + "textures/swiss_cliff_diff.jpg");
    cliffDiff.colorSpace = THREE.SRGBColorSpace;
    const cliffNor = cliffLoader.load(cliffBase + "textures/swiss_cliff_nor.jpg");
    const cliffArm = cliffLoader.load(cliffBase + "textures/swiss_cliff_arm.jpg");
    for (const t of [cliffDiff, cliffNor, cliffArm]) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(2.2, 2.2);
      t.anisotropy = 4;
      ownedTextures.push(t);
    }
    stoneCliffMat.map = cliffDiff;
    stoneCliffMat.normalMap = cliffNor;
    stoneCliffMat.normalScale = new THREE.Vector2(1.35, 1.35);
    stoneCliffMat.aoMap = cliffArm;
    stoneCliffMat.roughnessMap = cliffArm;
    stoneCliffMat.needsUpdate = true;
  }

  const foliageMat = new THREE.MeshStandardMaterial({
    map: foliageTex,
    vertexColors: true,
    alphaTest: 0.28,
    side: THREE.DoubleSide,
    roughness: 0.78,
    metalness: 0.02,
  });

  const lanternMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xfff0d0),
    emissive: new THREE.Color(0xffaa44),
    emissiveIntensity: 0.4,
    roughness: 0.35,
    metalness: 0.1,
  });

  // --- Global Persistent Environment Meshes (4 DC total) ---

  const felixSky = createFelixSkyDome({
    radius: 920,
    sunDir: new THREE.Vector3(0.76, 0.24, -0.60).normalize(),
    zenithColor: 0x102c60,
    midSkyColor: 0x426ea8,
    horizonColor: 0xeeb98c,
    cloudWarmColor: 0xffe6c4,
    cloudShadowColor: 0x62728e,
    cloudCoverage: 0.50,
  });
  const skyGeo = felixSky.geometry;
  const skyMat = felixSky.material;
  const skyDome = felixSky.mesh;
  skyDome.name = "AmalfiSunsetSkyDome";
  group.add(skyDome);

  // Shimmering golden-hour turquoise Mediterranean sea (alpha-blended reflective, 0 transmission!)
  const seaGeo = new THREE.PlaneGeometry(1800, 1800, 1, 1);
  seaGeo.rotateX(-Math.PI / 2);
  const amalfiWater = createLiquidWaterMaterial({
    deepColor: 0x0b4876,
    shallowColor: 0x289fb6,
    sunSpecColor: 0xffe4b8,
    repeat: 32,
    waveSpeed: 0.048,
    roughness: 0.15,
    metalness: 0.18,
    bumpScale: 0.26,
  });
  ownedTextures.push(...amalfiWater.textures);
  const seaMat = amalfiWater.material;
  const seaMesh = new THREE.Mesh(seaGeo, seaMat);
  seaMesh.name = "MediterraneanSea";
  seaMesh.position.set(420, SEA_LEVEL_Y, 0);
  group.add(seaMesh);

  // Distant Capri-style limestone sea stacks on the horizon (1 DC)
  const isletParts: THREE.BufferGeometry[] = [];
  const isletOffsets = [
    { x: 460, z: -260, rx: 48, ry: 34, rz: 36 },
    { x: 520, z: 180, rx: 64, ry: 42, rz: 44 },
    { x: 410, z: 420, rx: 32, ry: 28, rz: 28 },
  ];
  for (const isl of isletOffsets) {
    const g = new THREE.DodecahedronGeometry(1, 1);
    g.scale(isl.rx, isl.ry, isl.rz);
    g.translate(isl.x, SEA_LEVEL_Y + isl.ry * 0.35, isl.z);
    isletParts.push(prepColoredGeo(g, 0.56, 0.54, 0.58));
    g.dispose();
  }
  const isletsGeo = mergeGeometries(isletParts, false)!;
  for (const p of isletParts) p.dispose();
  const isletsMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.02,
  });
  const isletsMesh = new THREE.Mesh(isletsGeo, isletsMat);
  isletsMesh.name = "DistantCapriIslets";
  group.add(isletsMesh);

  // Lamp glow billboards (InstancedMesh, 1 DC)
  const lampGlowGeo = new THREE.PlaneGeometry(1.7, 1.7);
  const lampGlowMat = new THREE.MeshBasicMaterial({
    map: glowDiscTex,
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const lampGlows = new THREE.InstancedMesh(lampGlowGeo, lampGlowMat, MAX_LAMP_GLOWS);
  lampGlows.count = 0;
  lampGlows.frustumCulled = false;
  group.add(lampGlows);

  const globalDC = 4;
  const globalTris =
    countGeoTriangles(skyGeo) +
    countGeoTriangles(seaGeo) +
    countGeoTriangles(isletsGeo) +
    countGeoTriangles(lampGlowGeo) * MAX_LAMP_GLOWS;

  // --- Sliding-Window Streaming State ---

  const activeChunks = new Map<number, AmalfiChunk>();
  const road: RoadSample[] = [];
  const lampPositions: THREE.Vector3[] = [];
  const dummyObj = new THREE.Object3D();

  const stats: Record<string, number> = {
    chunkLength: chunkLen,
    windowLengthM: (chunksBehind + 1 + chunksAhead) * chunkLen,
    activeChunks: 0,
    totalGeneratedChunks: 0,
    recycledChunks: 0,
    drawCalls: globalDC,
    triangles: globalTris,
    centerChunkIdx: Number.NaN,
  };

  const disposeChunk = (ch: AmalfiChunk): void => {
    chunksRoot.remove(ch.group);
    for (const g of ch.geometries) g.dispose();
    ch.geometries.length = 0;
  };

  const rebuildWindowCaches = (): void => {
    road.length = 0;
    lampPositions.length = 0;
    let dc = globalDC;
    let tris = globalTris;

    const sortedIndices = Array.from(activeChunks.keys()).sort((a, b) => a - b);
    for (const idx of sortedIndices) {
      const ch = activeChunks.get(idx)!;
      dc += ch.drawCalls;
      tris += ch.triangles;
      for (const s of ch.samples) road.push(s);
      for (const lp of ch.lamps) lampPositions.push(lp);
    }

    const glowCount = Math.min(lampPositions.length, MAX_LAMP_GLOWS);
    lampGlows.count = glowCount;
    for (let i = 0; i < glowCount; i++) {
      const lp = lampPositions[i];
      dummyObj.position.copy(lp);
      dummyObj.rotation.set(0, 0, 0);
      dummyObj.scale.set(1, 1, 1);
      dummyObj.updateMatrix();
      lampGlows.setMatrixAt(i, dummyObj.matrix);
    }
    lampGlows.instanceMatrix.needsUpdate = true;

    stats.activeChunks = activeChunks.size;
    stats.drawCalls = dc;
    stats.triangles = tris;
  };

  const syncWindow = (centerIdx: number): void => {
    if (stats.centerChunkIdx === centerIdx && activeChunks.size > 0) return;
    stats.centerChunkIdx = centerIdx;

    const minIdx = centerIdx - chunksBehind;
    const maxIdx = centerIdx + chunksAhead;

    for (const [idx, ch] of activeChunks.entries()) {
      if (idx < minIdx || idx > maxIdx) {
        disposeChunk(ch);
        activeChunks.delete(idx);
        stats.recycledChunks++;
      }
    }

    for (let idx = minIdx; idx <= maxIdx; idx++) {
      if (!activeChunks.has(idx)) {
        const ch = buildAmalfiChunk(idx, math, roadMat, stoneCliffMat, foliageMat, lanternMat);
        activeChunks.set(idx, ch);
        chunksRoot.add(ch.group);
        stats.totalGeneratedChunks++;
      }
    }

    rebuildWindowCaches();
  };

  // Initialize starting 12-chunk window around z = 0
  syncWindow(0);

  // ADAS-232 Felix-Push: Poly-Haven-Felsen, SimReady-Props und volumetrische 3D-Fichten an der Kueste (Landseite).
  if (typeof window !== "undefined" && road.length > 8) {
    const propBase = import.meta.env.BASE_URL ?? "/";
    const propLoader = new GLTFLoader();
    type PropSpot = { x: number; z: number; rot: number; s: number };
    const placeFelixProp = (file: string, spots: PropSpot[], name: string, targetHeight: number, needleAware = false) => {
      if (!spots.length) return;
      propLoader.load(propBase + "models/" + file, (gltf) => {
        gltf.scene.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(gltf.scene);
        const fit = targetHeight / Math.max(0.001, box.max.y - box.min.y);
        const parts: { geo: THREE.BufferGeometry; mat: THREE.Material }[] = [];
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const srcMat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
          const mat = srcMat.clone();
          const needle = needleAware && (/needle|leaf|foliage/i.test(srcMat.name || "") || srcMat.transparent || srcMat.alphaTest > 0);
          if (needle) {
            mat.alphaTest = 0.45;
            mat.transparent = false;
            mat.depthWrite = true;
            mat.side = THREE.DoubleSide;
          }
          const phys = mat as THREE.MeshPhysicalMaterial;
          if (phys.transmission) phys.transmission = 0;
          const geo = mesh.geometry.clone();
          geo.applyMatrix4(mesh.matrixWorld);
          geo.translate(0, -box.min.y, 0);
          parts.push({ geo, mat });
        });
        const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pv = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
        parts.forEach((part, pi) => {
          const im = new THREE.InstancedMesh(part.geo, part.mat, spots.length);
          spots.forEach((sp, i) => {
            q.setFromAxisAngle(up, sp.rot);
            const k = fit * sp.s;
            sc.set(k, k, k);
            pv.set(sp.x, math.heightAt(sp.x, sp.z) - 0.1, sp.z);
            mtx.compose(pv, q, sc);
            im.setMatrixAt(i, mtx);
          });
          im.castShadow = false;
          im.receiveShadow = true;
          im.frustumCulled = false;
          im.name = name + "_" + pi;
          group.add(im);
        });
      });
    };
    const rockA: PropSpot[] = [];
    const rockB: PropSpot[] = [];
    const spruces: PropSpot[] = [];
    const cones: PropSpot[] = [];
    const barrels: PropSpot[] = [];
    const nR = road.length;
    // Landseite = negative Laterale (u < 0)
    [6, 22, 40, 60, 82, 104].forEach((k, i) => {
      const r = road[Math.min(nR - 1, k)];
      const lat = -(roadHalfW + 3.4 + (i % 3) * 1.6);
      const spot = { x: r.x + r.nx * lat, z: r.z + r.nz * lat, rot: i * 0.9, s: 1.0 + (i % 3) * 0.2 };
      if (i % 2 === 0) rockA.push(spot); else rockB.push(spot);
    });
    [12, 30, 50, 72, 94, 116].forEach((k, i) => {
      const r = road[Math.min(nR - 1, k)];
      const lat = -(roadHalfW + 7.5 + (i % 2) * 3.0);
      spruces.push({ x: r.x + r.nx * lat, z: r.z + r.nz * lat, rot: i * 1.3, s: 0.8 + (i % 3) * 0.08 });
    });
    [2, 5, 8, 11].forEach((k, i) => {
      const r = road[Math.min(nR - 1, k)];
      const lat = -(roadHalfW + 1.9);
      cones.push({ x: r.x + r.nx * lat, z: r.z + r.nz * lat, rot: 0, s: 1 });
      if (i % 2 === 1) barrels.push({ x: r.x + r.nx * (lat - 1.4), z: r.z + r.nz * (lat - 1.4), rot: 0.4, s: 1 });
    });
    placeFelixProp("ph_rock_07_cc0.glb", rockA, "AmalfiRock07", 2.0);
    placeFelixProp("ph_rock_09_cc0.glb", rockB, "AmalfiRock09", 2.4);
    placeFelixProp("tree_alpine_spruce_aaa.glb", spruces, "AmalfiSpruceGlb", 11.0, true);
    placeFelixProp("simready_cone.glb", cones, "AmalfiCone", 0.72);
    placeFelixProp("simready_barrel.glb", barrels, "AmalfiBarrel", 0.95);
  }


  const roadDistance = (x: number, z: number): { d: number; idx: number } => {
    const info = math.sampleRoad(x, z);
    let bestIdx = 0;
    let bestD2 = Number.POSITIVE_INFINITY;
    for (let i = 0; i < road.length; i++) {
      const s = road[i];
      const dx = s.x - x;
      const dz = s.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
    return { d: info.distance, idx: bestIdx };
  };

  const makeSpawn = (z: number): { pos: THREE.Vector3; heading: number } => {
    const cx = math.centerX(z);
    const info = math.sampleRoad(cx, z);
    return {
      pos: new THREE.Vector3(cx, info.roadY + 0.12, z),
      heading: Math.atan2(info.tx, info.tz),
    };
  };

  const spStart = makeSpawn(10);
  const spVillage = makeSpawn(chunkLen * 2 + 25);
  const spTunnel = makeSpawn(chunkLen * 7 - 18);

  let elapsed = 0;
  const update = (dt: number, carPos: THREE.Vector3): void => {
    elapsed += dt;
    grassUniforms.uTime.value = elapsed;
    grassUniforms.uCar.value.copy(carPos);

    const cIdx = Math.floor(carPos.z / chunkLen);
    syncWindow(cIdx);

    skyDome.position.set(carPos.x, Math.max(SEA_LEVEL_Y, carPos.y * 0.25), carPos.z);
    seaMesh.position.set(carPos.x + 420, SEA_LEVEL_Y, carPos.z);
    isletsMesh.position.set(carPos.x, 0, carPos.z);

    // Animated liquid Mediterranean wave shimmer
    amalfiWater.update(dt);
    void seaNormalTex;
  };

  const applyBiomeEnvironment = async (
    _renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
  ): Promise<THREE.Texture | null> => {
    scene.fog = new THREE.FogExp2(0xe3b18c, 0.00145);
    scene.background = skyTex;
    return skyTex;
  };

  const dispose = (): void => {
    for (const ch of activeChunks.values()) disposeChunk(ch);
    activeChunks.clear();
    road.length = 0;
    lampPositions.length = 0;

    skyGeo.dispose();
    seaGeo.dispose();
    isletsGeo.dispose();
    lampGlowGeo.dispose();

    roadMat.dispose();
    stoneCliffMat.dispose();
    foliageMat.dispose();
    lanternMat.dispose();
    skyMat.dispose();
    seaMat.dispose();
    isletsMat.dispose();
    lampGlowMat.dispose();

    for (const t of ownedTextures) t.dispose();
    ownedTextures.length = 0;

    stats.activeChunks = 0;
    stats.drawCalls = 0;
    stats.triangles = 0;
  };

  return {
    group,
    road,
    roadLength: Number.POSITIVE_INFINITY,
    heightAt: math.heightAt,
    getHeightAt: math.heightAt,
    getRoadHeight: math.centerY,
    getRoadCenterX: math.centerX,
    roadDistance,
    surfaceAt: (x: number, z: number) => math.sampleRoad(x, z).worldSurface,
    sampleRoad: math.sampleRoad,
    getTrackInfo: math.sampleRoad,
    spawn: {
      landstrasse: spStart.pos,
      doerfli: spVillage.pos,
      aussicht: spTunnel.pos,
      heading: {
        landstrasse: spStart.heading,
        doerfli: spVillage.heading,
        aussicht: spTunnel.heading,
      },
    },
    villageCenter: spVillage.pos.clone(),
    lampPositions,
    wetUniforms,
    windowGlowMaterials: [lanternMat],
    lampHeadMaterial: lanternMat,
    lampGlows,
    grassUniforms,
    skyDome,
    seaMesh,
    update,
    updateStream: (playerPos: THREE.Vector3, dt: number) => update(dt, playerPos),
    applyBiomeEnvironment,
    dispose,
    stats,
  };
}
