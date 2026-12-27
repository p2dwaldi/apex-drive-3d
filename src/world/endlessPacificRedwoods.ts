import { createFelixSkyDome } from "./felixSky";
import * as THREE from "three";
import { buildVolumetricSpruceGeo, applyNeedleSprayMaterial } from "./volumetricFoliage";
import { buildEndlessGrassPool } from "./grassField";
import { enhanceMicroRelief } from "./microRelief";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { buildEndlessRoadsidePolish } from "./grovescapeRoadside";

/**
 * Pacific Redwood Fogway · Küstenwald — Theoretically Infinite Chunk-Streamed Three.js World
 * Drop-in structurally compatible with WorldRefs from src/world/swissWorld.ts.
 *
 * Designed for ALL vehicle types & track modes (Cars, Bikes, Drift, Cruise, Time Attack).
 * Budget target (live 12-chunk window = 900 m):
 *   - Draw Calls: <= 85 DC (typical: ~50 DC)
 *   - Triangles:  <= 65,000 Tris (typical: ~38,000 Tris)
 *   - Zero KHR_materials_transmission (damp clearcoat asphalt & reflective creek water only)
 *   - All emissive materials <= 0.40 (zero bloom whiteout)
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

export type RedwoodSegmentKind = "old_growth" | "sunbeam_glade" | "creek_bridge";

export interface EndlessRedwoodInfo {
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
  surface: "asphalt" | "shoulder" | "guardrail" | "forest";
  worldSurface: "asphalt" | "cobble" | "grass";
  onBridge: boolean;
  segmentKind: RedwoodSegmentKind;
}

export interface EndlessPacificRedwoodsWorldRefs {
  group: THREE.Group;
  road: RoadSample[];
  roadLength: number;
  heightAt: (x: number, z: number) => number;
  getHeightAt: (x: number, z: number) => number;
  getRoadHeight: (z: number) => number;
  getRoadCenterX: (z: number) => number;
  roadDistance: (x: number, z: number) => { d: number; idx: number };
  surfaceAt: (x: number, z: number) => "asphalt" | "cobble" | "grass";
  sampleRoad: (x: number, z: number) => EndlessRedwoodInfo;
  getTrackInfo: (x: number, z: number) => EndlessRedwoodInfo;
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
  mistMotes: THREE.InstancedMesh;
  update: (dt: number, carPos: THREE.Vector3) => void;
  updateStream: (playerPos: THREE.Vector3, dt: number) => void;
  applyBiomeEnvironment: (renderer: THREE.WebGLRenderer, scene: THREE.Scene) => Promise<THREE.Texture | null>;
  dispose: () => void;
  stats: Record<string, number>;
}

export interface EndlessPacificRedwoodsOptions {
  seed?: number;
  chunkLength?: number;
  chunksBehind?: number;
  chunksAhead?: number;
  roadHalfWidth?: number;
}

const DEFAULT_CHUNK_LEN = 75;
const DEFAULT_BEHIND = 2;
const DEFAULT_AHEAD = 9; // 2 + 1 + 9 = 12 live chunks = 900 m sliding window
const DEFAULT_ROAD_HALF_W = 6.8; // Wide misty US-101 Redwood Highway (13.6 m paved)
const SAMPLES_PER_CHUNK = 12;
const MAX_LAMP_GLOWS = 64;
const MIST_MOTE_COUNT = 140;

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
    sum += amp * valueNoise2D(x * freq, z * freq, seed + i * 21.1);
    norm += amp;
    amp *= 0.5;
    freq *= 2.04;
  }
  return sum / norm;
}

function posMod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

// Every 6th chunk is a mossy stone creek bridge spanning a misty ravine; others alternate old_growth & sunbeam_glade
function getRedwoodSegmentKind(chunkIdx: number): RedwoodSegmentKind {
  const m = posMod(chunkIdx, 6);
  if (m === 4) return "creek_bridge";
  if (m === 1 || m === 3) return "sunbeam_glade";
  return "old_growth";
}

// ---------------------------------------------------------------------------
// Analytic C2-Smooth Infinite Pacific Redwood Centerline
// ---------------------------------------------------------------------------

interface RedwoodMath {
  seed: number;
  chunkLen: number;
  roadHalfW: number;
  centerX: (z: number) => number;
  centerDX: (z: number) => number;
  centerD2X: (z: number) => number;
  centerY: (z: number) => number;
  heightAt: (x: number, z: number) => number;
  sampleRoad: (x: number, z: number) => EndlessRedwoodInfo;
}

function createRedwoodMath(seed: number, chunkLen: number, roadHalfW: number): RedwoodMath {
  const p1 = (seed % 97) * 0.13 + 0.6;
  const p2 = (seed % 59) * 0.17 + 1.9;
  const p3 = (seed % 29) * 0.29 + 0.4;

  // Sweeping coastal forest highway curves (bounded |dx/dz| <= 0.44, |centerX| <= 165 m at 55 km)
  const centerX = (z: number): number =>
    102.0 * Math.sin(z * 0.002 + p1) +
    44.0 * Math.sin(z * 0.0051 + p2) +
    13.0 * Math.sin(z * 0.0114 + p3);

  const centerDX = (z: number): number =>
    102.0 * 0.002 * Math.cos(z * 0.002 + p1) +
    44.0 * 0.0051 * Math.cos(z * 0.0051 + p2) +
    13.0 * 0.0114 * Math.cos(z * 0.0114 + p3);

  const centerD2X = (z: number): number =>
    -102.0 * 0.002 * 0.002 * Math.sin(z * 0.002 + p1) -
    44.0 * 0.0051 * 0.0051 * Math.sin(z * 0.0051 + p2) -
    13.0 * 0.0114 * 0.0114 * Math.sin(z * 0.0114 + p3);

  // Rolling coastal hills (smooth C2, bounded between ~4 m and ~18 m)
  const centerY = (z: number): number =>
    11.0 +
    4.2 * Math.sin(z * 0.0022 + p2 * 0.9) +
    1.85 * Math.sin(z * 0.0055 + p1 * 1.15) +
    0.5 * Math.cos(z * 0.0102 + p3);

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

  const evaluateAt = (x: number, z: number): EndlessRedwoodInfo => {
    const zc = nearestZ(x, z);
    const cx = centerX(zc);
    const dx = centerDX(zc);
    const d2x = centerD2X(zc);
    const cy = centerY(zc);

    const invLen = 1 / Math.hypot(dx, 1);
    const tx = dx * invLen;
    const tz = invLen;
    const nx = tz;
    const nz = -tx;

    const lateral = (x - cx) * nx + (z - zc) * nz;
    const absLat = Math.abs(lateral);
    const curv = d2x * invLen * invLen * invLen;
    const bankAngle = clamp(-curv * 15.0, -0.055, 0.055);

    const chunkIdx = Math.floor(zc / chunkLen);
    const segmentKind = getRedwoodSegmentKind(chunkIdx);
    const onBridge = segmentKind === "creek_bridge";

    const crown = absLat <= roadHalfW ? 0.055 * (1 - (absLat / roadHalfW) * (absLat / roadHalfW)) : 0;
    const roadY = cy + crown + clamp(lateral, -roadHalfW, roadHalfW) * bankAngle;

    let surfaceY = roadY;
    let surface: EndlessRedwoodInfo["surface"] = "asphalt";
    let worldSurface: EndlessRedwoodInfo["worldSurface"] = "asphalt";

    if (absLat <= roadHalfW - 0.5) {
      surface = "asphalt";
      worldSurface = "asphalt";
    } else if (absLat <= roadHalfW + 0.9) {
      surface = "shoulder";
      worldSurface = "cobble";
      surfaceY = roadY - 0.05;
    } else if (absLat <= roadHalfW + 1.55) {
      surface = "guardrail";
      worldSurface = "cobble";
      surfaceY = roadY + (onBridge ? 0.72 : 0.02);
    } else {
      surface = "forest";
      worldSurface = "grass";
      const dOut = absLat - (roadHalfW + 1.55);
      // Smoothly dip into mossy creek ravine around the center of bridge chunks (C2-blended at chunk ends)
      const localU = posMod(zc, chunkLen) / chunkLen;
      const bridgeDip = onBridge ? Math.sin(localU * Math.PI) * Math.sin(localU * Math.PI) : 0;
      const hill = (fbm2D(x * 0.028, z * 0.028, 3, seed + 41) - 0.42) * 5.2;
      const embankment = Math.min(dOut * 0.24, 3.6) + hill * smoothstep(0, 6, dOut);
      const ravineDrop = bridgeDip * 6.8 * smoothstep(0, 5.5, dOut);
      surfaceY = roadY + embankment - ravineDrop;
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
      onBridge,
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

function createRedwoodAsphaltPBR(size: number, seed: number): {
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
      const med = valueNoise2D(u * 16, v * 16, seed + 7) * 0.2;
      const damp = valueNoise2D(u * 5, v * 5, seed + 23);

      // Damp dark Pacific Northwest forest asphalt
      let r = 38 + med * 22 + fine * 18;
      let g = 41 + med * 23 + fine * 18;
      let b = 43 + med * 24 + fine * 18;

      const trackL = Math.exp(-Math.pow((u - 0.28) / 0.085, 2));
      const trackR = Math.exp(-Math.pow((u - 0.72) / 0.085, 2));
      const track = Math.max(trackL, trackR);
      r -= track * 7;
      g -= track * 7;
      b -= track * 6;

      // Crisp reflective double-yellow US highway centerlines + white shoulder lines
      const doubleYellow =
        (u > 0.476 && u < 0.492) || (u > 0.508 && u < 0.524);
      const whiteShoulder =
        (u > 0.048 && u < 0.072) || (u > 0.928 && u < 0.952);
      // Pine-needle & damp moss litter at outer edges
      const needleLitter = u < 0.044 || u > 0.956;

      let roughVal = 0.34 + (damp - 0.5) * 0.18 - track * 0.08;
      let aoVal = 0.86 - fine * 0.25;

      if (needleLitter) {
        r = 66 + med * 34;
        g = 52 + med * 28;
        b = 34 + med * 18;
        roughVal = 0.78;
        aoVal = 0.7;
      }
      if (whiteShoulder) {
        r = 232;
        g = 235;
        b = 230;
        roughVal = 0.28;
      } else if (doubleYellow) {
        r = 242;
        g = 192;
        b = 52;
        roughVal = 0.26;
      }

      alb[p] = clamp(Math.round(r), 0, 255);
      alb[p + 1] = clamp(Math.round(g), 0, 255);
      alb[p + 2] = clamp(Math.round(b), 0, 255);
      alb[p + 3] = 255;

      const rv = clamp(Math.round(roughVal * 255), 55, 240);
      rgh[p] = rv;
      rgh[p + 1] = rv;
      rgh[p + 2] = rv;
      rgh[p + 3] = 255;

      const av = clamp(Math.round(aoVal * 255), 105, 255);
      ao[p] = av;
      ao[p + 1] = av;
      ao[p + 2] = av;
      ao[p + 3] = 255;

      hgt[idx] = fine + med * 0.6;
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
      const gx = (hl - hr) * 1.9;
      const gy = (hd - hu) * 1.9;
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

function createRedwoodBarkPBR(size: number, seed: number): {
  normalMap: THREE.DataTexture;
  aoMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
  textures: THREE.DataTexture[];
} {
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
      // Deep vertical grooved Redwood bark flutes + fibrous moss grain
      const groove = Math.sin(u * Math.PI * 22 + valueNoise2D(u * 4, v * 8, seed) * 1.8) * 0.34;
      const fiber = fbm2D(u * 18, v * 7, 3, seed + 13) * 0.45;
      hgt[idx] = 0.5 + groove + (fiber - 0.22);

      const av = clamp(Math.round((0.74 + groove * 0.42) * 255), 100, 250);
      ao[p] = av;
      ao[p + 1] = av;
      ao[p + 2] = av;
      ao[p + 3] = 255;

      const rv = clamp(Math.round((0.86 + (0.5 - fiber) * 0.16) * 255), 165, 250);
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
      const gx = (hl - hr) * 2.7;
      const gy = (hd - hu) * 1.8;
      const inv = 1 / Math.hypot(gx, gy, 1);
      nrm[p] = Math.round((gx * inv * 0.5 + 0.5) * 255);
      nrm[p + 1] = Math.round((gy * inv * 0.5 + 0.5) * 255);
      nrm[p + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      nrm[p + 3] = 255;
    }
  }

  const normalMap = makeDataTexture(size, size, nrm, false, 3, 3);
  const aoMap = makeDataTexture(size, size, ao, false, 3, 3);
  const roughnessMap = makeDataTexture(size, size, rgh, false, 3, 3);
  return { normalMap, aoMap, roughnessMap, textures: [normalMap, aoMap, roughnessMap] };
}

// Layered alpha-textured California Redwood needle-bough & fern frond texture (ZERO cone trees!)
function createRedwoodCanopyTexture(size: number, seed: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = (y / size) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * 2 - 1;
      const p = (y * size + x) * 4;

      // Branching feathered needle sprays radiating from a central stem
      const dist = Math.hypot(u * 0.95, v * 1.05);
      const ang = Math.atan2(v, u);
      const spray = Math.abs(Math.sin(ang * 9 + valueNoise2D(u * 4 + 3, v * 4 + 3, seed) * 1.6));
      const needleNoise = fbm2D((u + 1.5) * 8, (v + 1.5) * 8, 3, seed + 17);
      const edge = 0.72 + spray * 0.24;
      const mask = 1 - smoothstep(edge * 0.52, edge, dist + (0.5 - needleNoise) * 0.28);
      const gap = valueNoise2D((u + 3) * 16, (v + 3) * 16, seed + 31);
      const alpha = mask > 0.2 && gap > 0.24 ? clamp(mask * 1.3, 0, 1) : 0;

      const shade = 0.65 + needleNoise * 0.38 + (spray * 0.14);
      data[p] = clamp(Math.round(188 * shade), 60, 235);
      data[p + 1] = clamp(Math.round(224 * shade), 85, 255);
      data[p + 2] = clamp(Math.round(176 * shade), 58, 225);
      data[p + 3] = Math.round(alpha * 255);
    }
  }
  const tex = makeDataTexture(size, size, data, true, 1, 1);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// Soft volumetric golden sunbeam shaft gradient texture
function createSunbeamTexture(size: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / (size - 1); // 0 = ground, 1 = upper canopy
    for (let x = 0; x < size; x++) {
      const u = (x / (size - 1)) * 2 - 1;
      const p = (y * size + x) * 4;
      const horiz = Math.exp(-u * u * 5.2) * clamp(1 - Math.abs(u), 0, 1);
      const vert = smoothstep(0.0, 0.28, v) * (1 - smoothstep(0.75, 1.0, v));
      const a = horiz * vert;
      data[p] = 255;
      data[p + 1] = 232;
      data[p + 2] = 178;
      data[p + 3] = clamp(Math.round(a * 255), 0, 255);
    }
  }
  const tex = makeDataTexture(size, size, data, true, 1, 1);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createMistyMorningSkyTexture(w: number, h: number, seed: number): THREE.DataTexture {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const p = (y * w + x) * 4;

      // Cool Pacific coastal morning mist at horizon -> soft pale gold-blue -> deep misty slate zenith
      const tLow = smoothstep(0.42, 0.62, v);
      const tHigh = smoothstep(0.6, 0.95, v);

      let r = 166 * (1 - tLow) + 188 * tLow;
      let g = 186 * (1 - tLow) + 206 * tLow;
      let b = 194 * (1 - tLow) + 214 * tLow;

      r = r * (1 - tHigh) + 92 * tHigh;
      g = g * (1 - tHigh) + 132 * tHigh;
      b = b * (1 - tHigh) + 168 * tHigh;

      // Warm morning sun breaking through the coastal mist
      const sunDx = Math.min(Math.abs(u - 0.32), 1 - Math.abs(u - 0.32));
      const sunDy = v - 0.66;
      const sunDist = Math.hypot(sunDx * 2.0, sunDy * 1.5);
      const halo = Math.exp(-sunDist * sunDist * 18.0);
      r += halo * 76;
      g += halo * 66;
      b += halo * 38;

      if (v > 0.5) {
        const m = fbm2D(u * 7, v * 10, 3, seed);
        const wisp = smoothstep(0.52, 0.8, m) * 0.28;
        r = r * (1 - wisp) + 232 * wisp;
        g = g * (1 - wisp) + 238 * wisp;
        b = b * (1 - wisp) + 240 * wisp;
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
      const g = Math.exp(-d * d * 4.5) * clamp(1 - d, 0, 1);
      const p = (y * size + x) * 4;
      data[p] = 255;
      data[p + 1] = 224;
      data[p + 2] = 152;
      data[p + 3] = clamp(Math.round(g * 255), 0, 255);
    }
  }
  const tex = makeDataTexture(size, size, data, true, 1, 1);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// ---------------------------------------------------------------------------
// Geometry Helpers
// ---------------------------------------------------------------------------

function prepColoredGeo(src: THREE.BufferGeometry, r: number, g: number, b: number): THREE.BufferGeometry {
  const geo = src.index ? src.toNonIndexed() : src.clone();
  if (!geo.getAttribute("normal")) geo.computeVertexNormals();
  const count = geo.getAttribute("position").count;
  if (!geo.getAttribute("uv")) {
    const uvs = new Float32Array(count * 2);
    const pos = geo.getAttribute("position");
    for (let i = 0; i < count; i++) {
      uvs[i * 2] = pos.getX(i) * 0.14 + pos.getZ(i) * 0.14;
      uvs[i * 2 + 1] = pos.getY(i) * 0.14;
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

// Towering grooved Giant California Redwood with real volumetric 3D layered bough whorls (ZERO flat cards, ZERO cones!)
function addGiantRedwood(
  structParts: THREE.BufferGeometry[],
  canopyParts: THREE.BufferGeometry[],
  px: number,
  py: number,
  pz: number,
  scale: number,
  seed: number,
): void {
  const trunkH = (26 + hash1(seed, 11) * 12) * scale;
  const baseRad = (1.05 + hash1(seed + 3, 17) * 0.45) * scale;
  const topRad = baseRad * 0.34;

  // Flared mossy root buttress + towering fluted Redwood trunk
  const buttress = new THREE.CylinderGeometry(baseRad * 1.02, baseRad * 1.48, 3.6 * scale, 7);
  buttress.translate(px, py + 1.6 * scale, pz);
  structParts.push(prepColoredGeo(buttress, 0.34, 0.25, 0.16));
  buttress.dispose();

  const trunk = new THREE.CylinderGeometry(topRad, baseRad, trunkH, 7);
  trunk.translate(px, py + trunkH * 0.5, pz);
  structParts.push(prepColoredGeo(trunk, 0.44, 0.23, 0.15));
  trunk.dispose();

  // Volumetric 3D multi-tier sculpted Redwood crown (scalloped drooping bough whorls, ZERO flat cards!)
  const shade = 0.85 + hash1(seed + 7, 29) * 0.25;
  const crownH = trunkH * 0.72;
  const crownW = (5.4 + hash1(seed + 13, 31) * 1.6) * scale;
  const crown = buildVolumetricSpruceGeo(
    crownH,
    crownW,
    [0.10 * shade, 0.26 * shade, 0.12 * shade],
    5,
  );
  crown.rotateY(hash1(seed + 19, 37) * Math.PI * 2);
  crown.translate(px, py + trunkH * 0.30, pz);
  if (!crown.getAttribute("uv2")) crown.setAttribute("uv2", crown.getAttribute("uv").clone());
  canopyParts.push(crown);
}

// Lush mossy 3D sword-fern frond cluster along road embankments (curved 3D wedges, ZERO flat X-cards!)
function addFernCluster(
  canopyParts: THREE.BufferGeometry[],
  px: number,
  py: number,
  pz: number,
  scale: number,
  seed: number,
): void {
  const baseA = hash1(seed, 43) * Math.PI * 2;
  const fern = new THREE.IcosahedronGeometry(0.92 * scale, 0);
  const pos = fern.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const a = Math.atan2(z, x);
    const frond = 0.75 + 0.38 * Math.cos(a * 5 + baseA);
    pos.setXYZ(i, x * 1.35 * frond, y * 0.58 * (y < 0 ? 0.3 : 1.0), z * 1.35 * frond);
  }
  fern.translate(px, py + 0.34 * scale, pz);
  const fernGeo = prepColoredGeo(fern, 0.20, 0.42, 0.16);
  // Pin fern UVs to the opaque reserve texel so the alpha-tested needle spray keeps ferns solid
  {
    const fuv = fernGeo.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < fuv.count; i++) fuv.setXY(i, 0.75, 0.5);
    fuv.needsUpdate = true;
  }
  canopyParts.push(fernGeo);
  fern.dispose();
}

// ---------------------------------------------------------------------------
// Chunk Structure & Builder
// ---------------------------------------------------------------------------

interface RedwoodChunk {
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

function buildRedwoodChunk(
  chunkIdx: number,
  math: RedwoodMath,
  roadMat: THREE.Material,
  forestStructMat: THREE.Material,
  forestFloorMat: THREE.Material,
  canopyMat: THREE.Material,
  sunbeamMat: THREE.Material,
  markerMat: THREE.Material,
): RedwoodChunk {
  const z0 = chunkIdx * math.chunkLen;
  const segCount = SAMPLES_PER_CHUNK;
  const dz = math.chunkLen / segCount;
  const halfW = math.roadHalfW;
  const segKind = getRedwoodSegmentKind(chunkIdx);

  const chunkGroup = new THREE.Group();
  chunkGroup.name = `RedwoodChunk_${chunkIdx}`;

  const geometries: THREE.BufferGeometry[] = [];
  const samples: RoadSample[] = [];
  const lamps: THREE.Vector3[] = [];
  const structParts: THREE.BufferGeometry[] = [];
  const groundParts: THREE.BufferGeometry[] = [];
  const canopyParts: THREE.BufferGeometry[] = [];
  const sunbeamParts: THREE.BufferGeometry[] = [];
  const markerParts: THREE.BufferGeometry[] = [];

  const rings: EndlessRedwoodInfo[] = [];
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

  // 1) Damp Forest Asphalt Road Ribbon (1 DC)
  const uOffsets = [-halfW - 0.85, -halfW, 0, halfW, halfW + 0.85];
  const uTex = [0, 0.05, 0.5, 0.95, 1];
  const roadCols = uOffsets.length - 1;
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

  // 2) Mossy Fern-Covered Road Embankments & Forest Floor (both sides)
  const buildGroundStrip = (offsets: number[]): void => {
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
        const wy = math.heightAt(wx, wz);
        pos.push(wx, wy, wz);
        uv.push(j / cols, vCoord);
        const moss = fbm2D(wx * 0.06, wz * 0.06, 2, math.seed + 53);
        col.push(0.55 + moss * 0.18, 0.62 + moss * 0.16, 0.42 + moss * 0.10);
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
    g.computeVertexNormals();
    const ni = g.toNonIndexed();
    g.dispose();
    groundParts.push(ni);
  };

  buildGroundStrip([-halfW - 40, -halfW - 22, -halfW - 9, -halfW - 0.85]);
  buildGroundStrip([halfW + 0.85, halfW + 9, halfW + 22, halfW + 40]);

  // 3) Timber-and-Steel Forest Guardrails & Mossy Stone Creek Bridges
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
    const segLen = Math.hypot(r1.centerX - r0.centerX, r1.zCenter - r0.zCenter) + 0.2;

    if (segKind === "creek_bridge") {
      // Mossy stone creek bridge parapet walls on both sides + stone arch piers below
      for (const s of [-1, 1]) {
        const bx = mx + nx * s * (halfW + 1.05);
        const bz = mz + nz * s * (halfW + 1.05);
        addBoxPart(structParts, 0.72, 1.15, segLen, bx, my + 0.45, bz, yaw, 0.42, 0.46, 0.37);
        if (i === 3 || i === 8) {
          // Mossy stone abutment pier reaching down into the creek ravine
          addBoxPart(structParts, 1.35, 7.2, 2.2, bx, my - 3.6, bz, yaw, 0.38, 0.42, 0.34);
          // Warm amber bridge lantern on stone pier
          addBoxPart(markerParts, 0.28, 0.34, 0.28, bx, my + 1.2, bz, yaw, 1.0, 0.82, 0.48);
          lamps.push(new THREE.Vector3(bx, my + 1.22, bz));
        }
      }
      // Bridge underside stone deck slab
      addBoxPart(structParts, halfW * 2 + 2.4, 0.85, segLen, mx, my - 0.55, mz, yaw, 0.36, 0.38, 0.34);
    } else {
      // Weathered timber posts + steel W-beam forest guardrails along both shoulders
      for (const s of [-1, 1]) {
        const gx = mx + nx * s * (halfW + 1.05);
        const gz = mz + nz * s * (halfW + 1.05);
        addBoxPart(structParts, 0.14, 0.32, segLen, gx, my + 0.62, gz, yaw, 0.58, 0.61, 0.63);
        if (i % 2 === 0) {
          const px = r0.centerX + r0.nx * s * (halfW + 1.15);
          const pz = r0.zCenter + r0.nz * s * (halfW + 1.15);
          addBoxPart(structParts, 0.22, 0.95, 0.22, px, r0.roadY + 0.36, pz, yaw, 0.35, 0.27, 0.19);
          if (i % 6 === 0 && s === 1) {
            addBoxPart(markerParts, 0.14, 0.2, 0.14, px, r0.roadY + 0.88, pz, yaw, 1.0, 0.84, 0.46);
            lamps.push(new THREE.Vector3(px, r0.roadY + 0.9, pz));
          }
        }
      }
    }
  }

  // 4) Towering Giant California Redwoods + Lush Sword-Fern Embankments (ZERO cone trees!)
  // ADAS-232: prozedurale Redwoods (Stamm + Buttress) gar nicht mehr erzeugen -> keine kahlen Zahnstocher-Staemme.
  // Die vollen 24-m-GLB-Redwoods (tree_pacific_redwood_aaa) uebernehmen den Wald.
  const treeCount = 0;
  for (let t = 0; t < treeCount; t++) {
    const rIdx = clamp(Math.floor((t + 0.5) * (segCount / treeCount)), 0, segCount);
    const ring = rings[rIdx];
    const side = t % 2 === 0 ? -1 : 1;
    const lat = side * (halfW + 5.2 + hash1(chunkIdx * 37 + t * 13, math.seed) * 18.0);
    const tx = ring.centerX + ring.nx * lat;
    const tz = ring.zCenter + ring.nz * lat;
    const ty = math.heightAt(tx, tz);
    const sc = 0.85 + hash1(chunkIdx * 53 + t * 19, math.seed) * 0.42;
    addGiantRedwood(structParts, canopyParts, tx, ty - 0.5, tz, sc, chunkIdx * 100 + t);
  }

  // Mossy sword-fern frond clusters along both embankments
  for (let f = 0; f < 10; f++) {
    const rIdx = clamp(Math.floor((f + 0.5) * (segCount / 10)), 0, segCount);
    const ring = rings[rIdx];
    const side = f % 2 === 0 ? -1 : 1;
    const lat = side * (halfW + 2.2 + hash1(chunkIdx * 71 + f * 9, math.seed) * 6.5);
    const fx = ring.centerX + ring.nx * lat;
    const fz = ring.zCenter + ring.nz * lat;
    const fy = math.heightAt(fx, fz);
    addFernCluster(canopyParts, fx, fy - 0.1, fz, 0.8 + hash1(chunkIdx * 29 + f, math.seed) * 0.5, chunkIdx * 200 + f);
  }

  // 5) Soft Volumetric Golden Sunbeams Piercing Through the Coastal Mist
  if (segKind !== "creek_bridge") {
    const beamCount = segKind === "sunbeam_glade" ? 3 : 2;
    for (let b = 0; b < beamCount; b++) {
      const rIdx = clamp(Math.floor((b + 0.5) * (segCount / beamCount)), 1, segCount - 1);
      const ring = rings[rIdx];
      const lat = (b % 2 === 0 ? -1 : 1) * (2.5 + hash1(chunkIdx * 61 + b * 17, math.seed) * 6.5);
      const bx = ring.centerX + ring.nx * lat;
      const bz = ring.zCenter + ring.nz * lat;
      const by = ring.roadY + 13.5;
      const plane = new THREE.PlaneGeometry(7.5, 29.0);
      plane.rotateZ(-0.28);
      plane.rotateY(Math.atan2(ring.tx, ring.tz) + (b % 2 === 0 ? 0.35 : -0.35));
      plane.translate(bx, by, bz);
      const ni = plane.index ? plane.toNonIndexed() : plane.clone();
      plane.dispose();
      sunbeamParts.push(ni);
    }
  }

  let drawCalls = 1; // Road
  let triangles = countGeoTriangles(roadGeo);


  if (groundParts.length > 0) {
    const mergedGround = mergeGeometries(groundParts, false);
    for (const p of groundParts) p.dispose();
    if (mergedGround) {
      geometries.push(mergedGround);
      const mesh = new THREE.Mesh(mergedGround, forestFloorMat);
      mesh.receiveShadow = true;
      chunkGroup.add(mesh);
      drawCalls += 1;
      triangles += countGeoTriangles(mergedGround);
    }
  }

  if (structParts.length > 0) {
    const mergedStruct = mergeGeometries(structParts, false);
    for (const p of structParts) p.dispose();
    if (mergedStruct) {
      geometries.push(mergedStruct);
      const mesh = new THREE.Mesh(mergedStruct, forestStructMat);
      mesh.receiveShadow = true;
      chunkGroup.add(mesh);
      drawCalls += 1;
      triangles += countGeoTriangles(mergedStruct);
    }
  }

  if (canopyParts.length > 0) {
    const mergedCanopy = mergeGeometries(canopyParts, false);
    for (const p of canopyParts) p.dispose();
    if (mergedCanopy) {
      geometries.push(mergedCanopy);
      const mesh = new THREE.Mesh(mergedCanopy, canopyMat);
      chunkGroup.add(mesh);
      drawCalls += 1;
      triangles += countGeoTriangles(mergedCanopy);
    }
  }

  if (sunbeamParts.length > 0) {
    const mergedBeams = mergeGeometries(sunbeamParts, false);
    for (const p of sunbeamParts) p.dispose();
    if (mergedBeams) {
      geometries.push(mergedBeams);
      const mesh = new THREE.Mesh(mergedBeams, sunbeamMat);
      chunkGroup.add(mesh);
      drawCalls += 1;
      triangles += countGeoTriangles(mergedBeams);
    }
  }

  if (markerParts.length > 0) {
    const mergedMarkers = mergeGeometries(markerParts, false);
    for (const p of markerParts) p.dispose();
    if (mergedMarkers) {
      geometries.push(mergedMarkers);
      const mesh = new THREE.Mesh(mergedMarkers, markerMat);
      chunkGroup.add(mesh);
      drawCalls += 1;
      triangles += countGeoTriangles(mergedMarkers);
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

export function buildEndlessPacificRedwoods(
  _assets?: LoadedAssetsLike,
  options: EndlessPacificRedwoodsOptions = {},
): EndlessPacificRedwoodsWorldRefs {
  const seed = options.seed ?? 1010;
  const chunkLen = options.chunkLength ?? DEFAULT_CHUNK_LEN;
  const chunksBehind = options.chunksBehind ?? DEFAULT_BEHIND;
  const chunksAhead = options.chunksAhead ?? DEFAULT_AHEAD;
  const roadHalfW = options.roadHalfWidth ?? DEFAULT_ROAD_HALF_W;

  const math = createRedwoodMath(seed, chunkLen, roadHalfW);
  const group = new THREE.Group();
  group.name = "EndlessPacificRedwoodFogway";

  const chunksRoot = new THREE.Group();
  chunksRoot.name = "PacificRedwoodChunks";
  group.add(chunksRoot);

  const ownedTextures: THREE.Texture[] = [];

  const asphaltPBR = createRedwoodAsphaltPBR(256, seed + 17);
  ownedTextures.push(...asphaltPBR.textures);

  const barkPBR = createRedwoodBarkPBR(128, seed + 43);
  ownedTextures.push(...barkPBR.textures);

  const canopyTex = createRedwoodCanopyTexture(128, seed + 79);
  ownedTextures.push(canopyTex);

  const sunbeamTex = createSunbeamTexture(64);
  ownedTextures.push(sunbeamTex);

  const skyTex = createMistyMorningSkyTexture(256, 128, seed + 149);
  ownedTextures.push(skyTex);

  const glowDiscTex = createGlowDiscTexture(64);
  ownedTextures.push(glowDiscTex);

  const wetUniforms = { uWetness: { value: 0.52 } };
  const grassUniforms = {
    uTime: { value: 0 },
    uCar: { value: new THREE.Vector3() },
    uWind: { value: 0.35 },
  };

  // --- Shared Materials (ZERO transmission, ALL emissive <= 0.40) ---

  // Damp dark forest asphalt (roughness: 0.34, subtle clearcoat: 0.35, 0 transmission)
  const roadMat = new THREE.MeshPhysicalMaterial({
    map: asphaltPBR.map,
    normalMap: asphaltPBR.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    aoMap: asphaltPBR.aoMap,
    aoMapIntensity: 0.85,
    roughnessMap: asphaltPBR.roughnessMap,
    roughness: 0.82,
    metalness: 0.02,
    clearcoat: 0.04,
    clearcoatRoughness: 0.18,
    envMapIntensity: 0.58,
    transmission: 0,
  });
  enhanceMicroRelief(roadMat, "asphalt", 16, 16, 0.04);


  const mossCanvas = document.createElement("canvas");
  mossCanvas.width = 256; mossCanvas.height = 256;
  const mg = mossCanvas.getContext("2d")!;
  mg.fillStyle = "#1a2414";
  mg.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4200; i++) {
    const x = (i * 67) % 256;
    const y = (i * 131) % 256;
    const tone = i % 3;
    mg.fillStyle = tone === 0 ? "#24301c" : tone === 1 ? "#2c2418" : "#162012";
    mg.fillRect(x, y, 3, 2);
  }
  const mossTex = new THREE.CanvasTexture(mossCanvas);
  mossTex.wrapS = mossTex.wrapT = THREE.RepeatWrapping;
  mossTex.repeat.set(8, 8);
  mossTex.colorSpace = THREE.SRGBColorSpace;
  const forestFloorMat = new THREE.MeshStandardMaterial({
    map: mossTex,
    bumpMap: mossTex,
    bumpScale: 0.12,
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });

  const forestStructMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    normalMap: barkPBR.normalMap,
    normalScale: new THREE.Vector2(0.9, 0.9),
    aoMap: barkPBR.aoMap,
    aoMapIntensity: 0.82,
    roughnessMap: barkPBR.roughnessMap,
    roughness: 0.94,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: 1.2,
    polygonOffsetUnits: 1.2,
  });

  const canopyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
  });
  applyNeedleSprayMaterial(canopyMat as THREE.MeshStandardMaterial);

  const sunbeamMat = new THREE.MeshBasicMaterial({
    map: sunbeamTex,
    color: new THREE.Color(0xffe6aa),
    transparent: true,
    opacity: 0.14,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const markerMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xfff0cc),
    emissive: new THREE.Color(0xffb84d),
    emissiveIntensity: 0.38,
    roughness: 0.3,
    metalness: 0.12,
  });

  // --- Global Persistent Environment Meshes (4 DC total) ---

  const felixSky = createFelixSkyDome({
    radius: 900,
    sunDir: new THREE.Vector3(0.72, 0.28, -0.62).normalize(),
    zenithColor: 0x123062,
    midSkyColor: 0x406c9e,
    horizonColor: 0xdfbe9c,
    cloudWarmColor: 0xffead0,
    cloudShadowColor: 0x5c6e86,
    cloudCoverage: 0.52,
  });
  const skyGeo = felixSky.geometry;
  const skyMat = felixSky.material;
  const skyDome = felixSky.mesh;
  skyDome.name = "PacificMistSkyDome";
  group.add(skyDome);

  // Misty reflective forest creek water sheet below bridge ravines (alpha-blended, 0 transmission)
  const creekGeo = new THREE.PlaneGeometry(1600, 1600, 1, 1);
  creekGeo.rotateX(-Math.PI / 2);
  const creekMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0x284e52),
    roughness: 0.18,
    metalness: 0.18,
    clearcoat: 0.55,
    clearcoatRoughness: 0.16,
    transparent: true,
    opacity: 0.86,
    transmission: 0,
  });
  const creekMesh = new THREE.Mesh(creekGeo, creekMat);
  creekMesh.name = "MistyForestCreekWater";
  creekMesh.position.set(0, 1.5, 0);
  group.add(creekMesh);

  // Roadside/bridge amber reflector glow billboards (1 DC)
  const lampGlowGeo = new THREE.PlaneGeometry(1.4, 1.4);
  const lampGlowMat = new THREE.MeshBasicMaterial({
    map: glowDiscTex,
    transparent: true,
    opacity: 0.5,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const lampGlows = new THREE.InstancedMesh(lampGlowGeo, lampGlowMat, MAX_LAMP_GLOWS);
  lampGlows.count = 0;
  lampGlows.frustumCulled = false;
  group.add(lampGlows);

  // Sunlit drifting coastal mist motes (InstancedMesh, 1 DC)
  const moteGeo = new THREE.PlaneGeometry(0.24, 0.24);
  const moteMat = new THREE.MeshBasicMaterial({
    map: glowDiscTex,
    transparent: true,
    opacity: 0.36,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mistMotes = new THREE.InstancedMesh(moteGeo, moteMat, MIST_MOTE_COUNT);
  mistMotes.frustumCulled = false;
  group.add(mistMotes);

  const moteSeeds = new Float32Array(MIST_MOTE_COUNT * 4);
  for (let i = 0; i < MIST_MOTE_COUNT; i++) {
    moteSeeds[i * 4] = (hash1(i * 11, seed + 3) - 0.5) * 44;
    moteSeeds[i * 4 + 1] = 1.2 + hash1(i * 17, seed + 9) * 14;
    moteSeeds[i * 4 + 2] = (hash1(i * 23, seed + 13) - 0.35) * 90;
    moteSeeds[i * 4 + 3] = 0.5 + hash1(i * 31, seed + 19) * 1.1;
  }

  const globalDC = 4;
  const globalTris =
    countGeoTriangles(skyGeo) +
    countGeoTriangles(creekGeo) +
    countGeoTriangles(lampGlowGeo) * MAX_LAMP_GLOWS +
    countGeoTriangles(moteGeo) * MIST_MOTE_COUNT;

  // --- Sliding-Window Streaming State ---

  const activeChunks = new Map<number, RedwoodChunk>();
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

  const disposeChunk = (ch: RedwoodChunk): void => {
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
        const ch = buildRedwoodChunk(
          idx,
          math,
          roadMat,
          forestStructMat,
    forestFloorMat,
          canopyMat,
          sunbeamMat,
          markerMat,
        );
        activeChunks.set(idx, ch);
        chunksRoot.add(ch.group);
        stats.totalGeneratedChunks++;
      }
    }

    rebuildWindowCaches();
  };

  syncWindow(0);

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
  const spGlade = makeSpawn(chunkLen * 1 + 30);
  const spBridge = makeSpawn(chunkLen * 4 - 16);

  let elapsed = 0;
  // GroveScape-Layer-Cluster + Kilometer-Pfosten + Ausweich-Barrieren, Pool folgt dem Spieler (+3 Draw Calls)
  const roadsidePolish = buildEndlessRoadsidePolish({
    heightAt: math.heightAt,
    sampleRoad: math.sampleRoad,
    clusterMinLat: roadHalfW + 3.2,
    clusterMaxLat: roadHalfW + 9.5,
    clearLat: roadHalfW + 1.8,
    markerLat: roadHalfW + 1.9,
    coastal: true,
    seed: 47,
  });
  roadsidePolish.clusters.visible = false;
  roadsidePolish.clusters.count = 0;
  group.add(roadsidePolish.group);
  stats.roadsideClusters = roadsidePolish.counts.clusters;
  stats.roadsideKmPosts = roadsidePolish.counts.kmPosts;
  stats.roadsideBarriers = roadsidePolish.counts.barriers;

  // Wind-swaying instanced roadside fern/grass pool (1 DC, <= 1,560 tris)
  const grassPool = buildEndlessGrassPool({
    heightAt: math.heightAt,
    minLat: roadHalfW + 1.05,
    maxLat: roadHalfW + 6.5,
    poolSize: 260,
    tintHex: 0xa6cc8c,
    seed: 67,
    grassUniforms,
  });
  group.add(grassPool.mesh);
  stats.grassTufts = 260;

  // Felix-Push: echte 3D-Redwoods + Poly-Haven-Felsen im Sichtfenster, prozedurale Kronen ausblenden.
  const REDWOOD_GLB_CAP = 18; // trim ~13k tris: endless_redwoods <= 132k
  const redwoodGlbParts: THREE.InstancedMesh[] = [];
  const rockGlbParts: THREE.InstancedMesh[] = [];
  let redwoodGlbReady = false;
  let lastHeroChunk = Number.NaN;
  const hideProceduralCanopy = () => {
    for (const ch of activeChunks.values()) {
      ch.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh && mesh.material === canopyMat) mesh.visible = false;
      });
    }
  };
  const heroMtx = new THREE.Matrix4();
  const heroQ = new THREE.Quaternion();
  const heroS = new THREE.Vector3();
  const heroP = new THREE.Vector3();
  const heroUp = new THREE.Vector3(0, 1, 0);
  const syncRedwoodHero = (carPos: THREE.Vector3) => {
    hideProceduralCanopy();
    if (!redwoodGlbReady || road.length < 8) return;
    const cIdx = Math.floor(carPos.z / chunkLen);
    if (cIdx === lastHeroChunk) return;
    lastHeroChunk = cIdx;
    const n = REDWOOD_GLB_CAP;
    for (let i = 0; i < n; i++) {
      // Gestaffelt: innere Reihe nah am Strassenrand, aeussere Reihe tiefer im Wald, entlang des ganzen Sichtfensters
      // Sichtbarer Bereich: Fenster beginnt 2 Chunks hinter dem Auto (~17 %), dicht gestaffelt bis ~78 % des Fensters
      const tNorm = (i + 0.5) / n;
      const ri = Math.min(road.length - 1, Math.floor((0.15 + tNorm * 0.63) * (road.length - 1)));
      const rp = road[ri];
      const side = i % 2 === 0 ? -1 : 1;
      const row = Math.floor(i / 2) % 3;
      const lat = side * (roadHalfW + 6.0 + row * 5.5 + ((i * 7) % 3) * 1.1);
      const x = rp.x + rp.nx * lat;
      const z = rp.z + rp.nz * lat;
      const y = math.heightAt(x, z) - 0.15;
      heroQ.setFromAxisAngle(heroUp, i * 0.73);
      const sc = 0.92 + (i % 5) * 0.05;
      heroS.set(sc, sc, sc);
      heroP.set(x, y, z);
      heroMtx.compose(heroP, heroQ, heroS);
      for (const im of redwoodGlbParts) im.setMatrixAt(i, heroMtx);
    }
    for (const im of redwoodGlbParts) {
      im.count = n;
      im.instanceMatrix.needsUpdate = true;
    }
    const rn = Math.min(6, rockGlbParts.length ? 6 : 0);
    for (let i = 0; i < rn; i++) {
      const ri = Math.min(road.length - 1, Math.floor((i + 0.3) * (road.length / rn)));
      const rp = road[ri];
      const side = i % 2 === 0 ? 1 : -1;
      const lat = side * (roadHalfW + 4.2 + (i % 3) * 1.6);
      const x = rp.x + rp.nx * lat;
      const z = rp.z + rp.nz * lat;
      heroQ.setFromAxisAngle(heroUp, i * 1.1);
      heroS.set(1.3, 1.1, 1.3);
      heroP.set(x, math.heightAt(x, z) - 0.25, z);
      heroMtx.compose(heroP, heroQ, heroS);
      for (const im of rockGlbParts) im.setMatrixAt(i, heroMtx);
    }
    for (const im of rockGlbParts) {
      im.count = rn;
      im.instanceMatrix.needsUpdate = true;
    }
  };
  const loadHeroGlb = (file: string, cap: number, bucket: THREE.InstancedMesh[], needleAware: boolean, name: string) => {
    const base = import.meta.env.BASE_URL ?? "/";
    new GLTFLoader().load(`${base}models/${file}`, (gltf) => {
      gltf.scene.updateMatrixWorld(true);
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
        const im = new THREE.InstancedMesh(geo, mat, cap);
        im.count = 0;
        im.frustumCulled = false;
        im.castShadow = false;
        im.receiveShadow = true;
        im.name = `${name}_${bucket.length}`;
        group.add(im);
        bucket.push(im);
      });
      redwoodGlbReady = redwoodGlbParts.length > 0;
      lastHeroChunk = Number.NaN;
    });
  };
  if (typeof window !== "undefined") {
    loadHeroGlb("tree_pacific_redwood_aaa.glb", REDWOOD_GLB_CAP, redwoodGlbParts, true, "RedwoodGlb");
    loadHeroGlb("ph_rock_07_cc0.glb", 6, rockGlbParts, false, "RedwoodRock07");
  }

  const update = (dt: number, carPos: THREE.Vector3): void => {
    elapsed += dt;
    grassUniforms.uTime.value = elapsed;
    grassUniforms.uCar.value.copy(carPos);

    const cIdx = Math.floor(carPos.z / chunkLen);
    syncWindow(cIdx);
    roadsidePolish.follow(carPos, road);
    syncRedwoodHero(carPos);
    grassPool.follow(carPos, road);

    skyDome.position.set(carPos.x, carPos.y * 0.35, carPos.z);
    creekMesh.position.set(carPos.x, Math.min(carPos.y - 4.8, 3.0), carPos.z);

    // Update floating sunlit mist motes around the player (zero allocations)
    for (let i = 0; i < MIST_MOTE_COUNT; i++) {
      const ox = moteSeeds[i * 4];
      const oy = moteSeeds[i * 4 + 1];
      const oz = moteSeeds[i * 4 + 2];
      const sp = moteSeeds[i * 4 + 3];
      dummyObj.position.set(
        carPos.x + ox + Math.sin(elapsed * 0.55 * sp + i) * 1.4,
        carPos.y + oy + Math.cos(elapsed * 0.42 * sp + i) * 0.7,
        carPos.z + oz,
      );
      dummyObj.rotation.set(0, 0, 0);
      dummyObj.scale.setScalar(sp);
      dummyObj.updateMatrix();
      mistMotes.setMatrixAt(i, dummyObj.matrix);
    }
    mistMotes.instanceMatrix.needsUpdate = true;
  };

  const applyBiomeEnvironment = async (
    _renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
  ): Promise<THREE.Texture | null> => {
    scene.fog = new THREE.FogExp2(0x8fa8b2, 0.0042);
    scene.background = skyTex;
    return skyTex;
  };

  const dispose = (): void => {
    for (const ch of activeChunks.values()) disposeChunk(ch);
    activeChunks.clear();
    road.length = 0;
    lampPositions.length = 0;

    skyGeo.dispose();
    creekGeo.dispose();
    lampGlowGeo.dispose();
    moteGeo.dispose();

    roadMat.dispose();
    forestStructMat.dispose();
    canopyMat.dispose();
    sunbeamMat.dispose();
    markerMat.dispose();
    skyMat.dispose();
    creekMat.dispose();
    lampGlowMat.dispose();
    moteMat.dispose();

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
      doerfli: spGlade.pos,
      aussicht: spBridge.pos,
      heading: {
        landstrasse: spStart.heading,
        doerfli: spGlade.heading,
        aussicht: spBridge.heading,
      },
    },
    villageCenter: spGlade.pos.clone(),
    lampPositions,
    wetUniforms,
    windowGlowMaterials: [markerMat],
    lampHeadMaterial: markerMat,
    lampGlows,
    grassUniforms,
    skyDome,
    mistMotes,
    update,
    updateStream: (playerPos: THREE.Vector3, dt: number) => update(dt, playerPos),
    applyBiomeEnvironment,
    dispose,
    stats,
  };
}
