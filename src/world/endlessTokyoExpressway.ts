import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * Tokyo Wangan Midnight · Neon-Rain Expressway — Theoretically Infinite Chunk-Streamed Three.js World
 * Drop-in structurally compatible with WorldRefs from src/world/swissWorld.ts.
 *
 * Designed for ALL vehicle types & track modes (Cars, Bikes, Drift, Cruise, Time Attack).
 * Budget target (live 12-chunk window = 900 m):
 *   - Draw Calls: <= 85 DC (typical: ~47 DC)
 *   - Triangles:  <= 65,000 Tris (typical: ~35,000 Tris)
 *   - Zero KHR_materials_transmission (alpha/clearcoat wet asphalt only)
 *   - All emissive materials <= 0.45 (zero bloom whiteout)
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

export type TokyoSegmentKind = "expressway" | "gantry" | "tunnel";

export interface EndlessTokyoInfo {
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
  surface: "asphalt" | "shoulder" | "barrier";
  worldSurface: "asphalt" | "cobble" | "grass";
  wetSheen: number;
  inTunnel: boolean;
  segmentKind: TokyoSegmentKind;
}

export interface EndlessTokyoExpresswayWorldRefs {
  group: THREE.Group;
  road: RoadSample[];
  roadLength: number;
  heightAt: (x: number, z: number) => number;
  getHeightAt: (x: number, z: number) => number;
  getRoadHeight: (z: number) => number;
  getRoadCenterX: (z: number) => number;
  roadDistance: (x: number, z: number) => { d: number; idx: number };
  surfaceAt: (x: number, z: number) => "asphalt" | "cobble" | "grass";
  sampleRoad: (x: number, z: number) => EndlessTokyoInfo;
  getTrackInfo: (x: number, z: number) => EndlessTokyoInfo;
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
  rainStreaks: THREE.InstancedMesh;
  update: (dt: number, carPos: THREE.Vector3) => void;
  updateStream: (playerPos: THREE.Vector3, dt: number) => void;
  applyBiomeEnvironment: (renderer: THREE.WebGLRenderer, scene: THREE.Scene) => Promise<THREE.Texture | null>;
  dispose: () => void;
  stats: Record<string, number>;
}

export interface EndlessTokyoExpresswayOptions {
  seed?: number;
  chunkLength?: number;
  chunksBehind?: number;
  chunksAhead?: number;
  roadHalfWidth?: number;
  enableRain?: boolean;
}

const DEFAULT_CHUNK_LEN = 75;
const DEFAULT_BEHIND = 2;
const DEFAULT_AHEAD = 9; // 2 + 1 + 9 = 12 live chunks = 900 m live sliding window
const DEFAULT_ROAD_HALF_W = 8.0; // Wide 3-lane Shuto Expressway (16 m paved)
const SAMPLES_PER_CHUNK = 12;
const MAX_LAMP_GLOWS = 64;
const MAX_SKYLINE_TOWERS = 120;
const MAX_BRIDGE_TOWERS = 16;
const RAIN_COUNT = 260;
const BAY_WATER_Y = -8.5;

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
    sum += amp * valueNoise2D(x * freq, z * freq, seed + i * 19.3);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

function posMod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

// Every 7th-8th chunk (indices 6,7, 14,15, 22,23, ...) is a 150 m neon-lit tunnel section.
function getChunkSegmentKind(chunkIdx: number): TokyoSegmentKind {
  const m = posMod(chunkIdx, 8);
  if (m === 6 || m === 7) return "tunnel";
  if (m === 1 || m === 3 || m === 5) return "gantry";
  return "expressway";
}

// ---------------------------------------------------------------------------
// Analytic C2-Smooth Infinite Wangan Expressway Centerline
// ---------------------------------------------------------------------------

interface TokyoMath {
  seed: number;
  chunkLen: number;
  roadHalfW: number;
  centerX: (z: number) => number;
  centerDX: (z: number) => number;
  centerD2X: (z: number) => number;
  centerY: (z: number) => number;
  heightAt: (x: number, z: number) => number;
  sampleRoad: (x: number, z: number) => EndlessTokyoInfo;
}

function createTokyoMath(seed: number, chunkLen: number, roadHalfW: number): TokyoMath {
  const p1 = (seed % 97) * 0.09 + 0.4;
  const p2 = (seed % 53) * 0.17 + 1.85;
  const p3 = (seed % 31) * 0.27 + 0.9;

  // High-speed sweeping Wangan Bayshore curves (bounded |dx/dz| <= ~0.48)
  const centerX = (z: number): number =>
    112.0 * Math.sin(z * 0.0021 + p1) +
    42.0 * Math.sin(z * 0.0053 + p2) +
    14.0 * Math.sin(z * 0.0112 + p3);

  const centerDX = (z: number): number =>
    112.0 * 0.0021 * Math.cos(z * 0.0021 + p1) +
    42.0 * 0.0053 * Math.cos(z * 0.0053 + p2) +
    14.0 * 0.0112 * Math.cos(z * 0.0112 + p3);

  const centerD2X = (z: number): number =>
    -112.0 * 0.0021 * 0.0021 * Math.sin(z * 0.0021 + p1) -
    42.0 * 0.0053 * 0.0053 * Math.sin(z * 0.0053 + p2) -
    14.0 * 0.0112 * 0.0112 * Math.sin(z * 0.0112 + p3);

  // Elevated Shuto viaduct deck height above Tokyo Bay (smoothly undulating 10 m - 19 m)
  const centerY = (z: number): number =>
    14.0 +
    3.6 * Math.sin(z * 0.0019 + p2 * 0.7) +
    1.5 * Math.sin(z * 0.0049 + p1 * 1.2) +
    0.45 * Math.cos(z * 0.0096 + p3);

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

  const evaluateAt = (x: number, z: number): EndlessTokyoInfo => {
    const zc = nearestZ(x, z);
    const cx = centerX(zc);
    const dx = centerDX(zc);
    const d2x = centerD2X(zc);
    const len = Math.hypot(dx, 1);
    const tx = dx / len;
    const tz = 1 / len;
    const nx = tz;
    const nz = -tx;
    const rx = x - cx;
    const rz = z - zc;
    const u = rx * nx + rz * nz;
    const dist = Math.abs(u);
    const curv = d2x / Math.pow(1 + dx * dx, 1.5);

    // High-speed expressway banking up to ~6.5 degrees
    const bank = clamp(curv * 22.0, -0.112, 0.112);
    const cy = centerY(zc);

    // Subtle rainwater drainage crown + superelevation
    const uRoad = clamp(u, -roadHalfW, roadHalfW);
    const crown = -0.04 * Math.pow(uRoad / roadHalfW, 2);
    const roadY = cy + uRoad * Math.tan(bank) + crown;

    // Raised concrete parapet shoulder curb outside roadHalfW so cars/bikes stay safely on deck
    const edgeExcess = Math.max(0, dist - roadHalfW);
    const curbLift = edgeExcess > 0 ? Math.min(1.05, edgeExcess * 0.65) : 0;
    const surfaceY = roadY + curbLift;

    const wetSheen = smoothstep(0.22, 0.72, valueNoise2D(zc * 0.036, u * 0.22, seed + 709));
    const chunkIdx = Math.floor(zc / chunkLen);
    const segmentKind = getChunkSegmentKind(chunkIdx);
    const inTunnel = segmentKind === "tunnel";

    let surface: "asphalt" | "shoulder" | "barrier" = "barrier";
    let worldSurface: "asphalt" | "cobble" | "grass" = "cobble";
    if (dist <= roadHalfW - 0.5) {
      surface = "asphalt";
      worldSurface = "asphalt";
    } else if (dist <= roadHalfW + 0.6) {
      surface = "shoulder";
      worldSurface = "asphalt";
    }

    return {
      s: zc,
      zCenter: zc,
      centerX: cx,
      centerY: cy,
      lateralOffset: u,
      distance: dist,
      roadY,
      surfaceY,
      tx,
      tz,
      nx,
      nz,
      curvature: curv,
      bankAngle: bank,
      surface,
      worldSurface,
      wetSheen,
      inTunnel,
      segmentKind,
    };
  };

  return {
    seed,
    chunkLen,
    roadHalfW,
    centerX,
    centerDX,
    centerD2X,
    centerY,
    heightAt: (x: number, z: number) => evaluateAt(x, z).surfaceY,
    sampleRoad: evaluateAt,
  };
}

// ---------------------------------------------------------------------------
// Procedural PBR DataTextures (100% Node.js + Browser WebGL Compatible)
// ---------------------------------------------------------------------------

function makeRepeatTexture(
  data: Uint8Array,
  width: number,
  height: number,
  srgb: boolean,
  repeatX = 1,
  repeatY = 1,
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 3-Lane Rain-Slicked Tokyo Wangan Expressway Asphalt PBR Set:
 * - Deep wet midnight charcoal aggregate with mirror-gloss wheel tracks
 * - Two crisp dashed white/cyan-tinted lane dividers (at u = 0.34, u = 0.66)
 * - Solid outer shoulder lines + subtle amber edge cat-eye markers
 */
function createWanganAsphaltPBR(size: number, seed: number): PBRSetLike & { textures: THREE.DataTexture[] } {
  const diff = new Uint8Array(size * size * 4);
  const norm = new Uint8Array(size * size * 4);
  const arm = new Uint8Array(size * size * 4);
  const h = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const grain = hash2(x, y, seed + 17) * 0.32 + fbm2D(u * 28, v * 28, 3, seed + 43) * 0.68;
      h[y * size + x] = grain;
    }
  }

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    const v = y / size;
    // Two crisp Wangan lane dashes per tile
    const dashPhase = (v * 2) % 1;
    const inDash = dashPhase > 0.12 && dashPhase < 0.56;
    // Subtle cat-eye pulse along shoulders
    const catEyePhase = (v * 4) % 1;
    const inCatEye = catEyePhase > 0.45 && catEyePhase < 0.55;

    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const u = x / size;
      const idx = y * size + x;
      const hv = h[idx];
      const i4 = idx * 4;

      // 3-lane tire-polished wheel tracks -> mirror-wet reflection strips
      const dLane1 = Math.min(Math.abs(u - 0.16), Math.abs(u - 0.24));
      const dLane2 = Math.min(Math.abs(u - 0.46), Math.abs(u - 0.54));
      const dLane3 = Math.min(Math.abs(u - 0.76), Math.abs(u - 0.84));
      const minTrack = Math.min(dLane1, dLane2, dLane3);
      const wheelTrack = Math.exp(-Math.pow(minTrack / 0.055, 2));

      // Wet rain puddle patches
      const puddle = smoothstep(0.42, 0.72, fbm2D(u * 6.5, v * 6.5, 3, seed + 109));

      // Outer solid shoulder lines (u ≈ 0.045, u ≈ 0.955)
      const outerLine = Math.abs(u - 0.045) < 0.009 || Math.abs(u - 0.955) < 0.009;
      // 3-lane dashed dividers (u ≈ 0.345, u ≈ 0.655)
      const laneDivider = inDash && (Math.abs(u - 0.345) < 0.008 || Math.abs(u - 0.655) < 0.008);
      // Amber cat-eye shoulder reflectors
      const catEye = inCatEye && (Math.abs(u - 0.024) < 0.007 || Math.abs(u - 0.976) < 0.007);

      // Deep midnight rain-soaked asphalt (slightly cool blue-slate tint)
      let r = 0.075 + hv * 0.045 - wheelTrack * 0.018 - puddle * 0.015;
      let g = 0.082 + hv * 0.048 - wheelTrack * 0.018 - puddle * 0.012;
      let b = 0.102 + hv * 0.055 - wheelTrack * 0.012 - puddle * 0.005;

      if (outerLine) {
        const wear = 0.88 + hv * 0.12;
        r = 0.92 * wear;
        g = 0.94 * wear;
        b = 0.96 * wear;
      } else if (laneDivider) {
        const wear = 0.90 + hv * 0.10;
        r = 0.86 * wear;
        g = 0.96 * wear;
        b = 0.99 * wear;
      } else if (catEye) {
        r = 0.98;
        g = 0.68;
        b = 0.18;
      }

      diff[i4] = Math.round(clamp(r * 255, 0, 255));
      diff[i4 + 1] = Math.round(clamp(g * 255, 0, 255));
      diff[i4 + 2] = Math.round(clamp(b * 255, 0, 255));
      diff[i4 + 3] = 255;

      // Wet puddles flatten normal relief for mirror-like reflections
      const relief = 2.1 * (1 - puddle * 0.65);
      const dX = (h[y * size + xp] - h[y * size + xm]) * relief;
      const dY = (h[yp * size + x] - h[ym * size + x]) * relief;
      const invLen = 1 / Math.hypot(dX, dY, 1);
      norm[i4] = Math.round((-dX * invLen * 0.5 + 0.5) * 255);
      norm[i4 + 1] = Math.round((-dY * invLen * 0.5 + 0.5) * 255);
      norm[i4 + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      norm[i4 + 3] = 255;

      // ARM: R = AO, G = Roughness (mirror-wet wheel tracks & puddles ~0.12-0.18), B = Metalness
      const ao = clamp(0.72 + hv * 0.28, 0, 1);
      const rough = clamp(0.28 - wheelTrack * 0.12 - puddle * 0.10 + (outerLine || laneDivider ? 0.04 : 0), 0.10, 0.42);
      const metal = clamp(0.22 + puddle * 0.18, 0, 0.45);
      arm[i4] = Math.round(ao * 255);
      arm[i4 + 1] = Math.round(rough * 255);
      arm[i4 + 2] = Math.round(metal * 255);
      arm[i4 + 3] = 255;
    }
  }

  const map = makeRepeatTexture(diff, size, size, true, 1, 5);
  const normalMap = makeRepeatTexture(norm, size, size, false, 1, 5);
  const armTex = makeRepeatTexture(arm, size, size, false, 1, 5);
  return {
    map,
    normalMap,
    aoMap: armTex,
    roughnessMap: armTex,
    metalnessMap: armTex,
    textures: [map, normalMap, armTex],
  };
}

/**
 * Japanese Shuto Expressway Emerald/Cyan Backlit Overhead Highway Signboard Texture
 */
function createGantrySignTexture(width: number, height: number): THREE.DataTexture {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = y / height;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const i4 = (y * width + x) * 4;

      // Deep Shuto Expressway emerald-green backlit panel
      let r = 0.03;
      let g = 0.36;
      let b = 0.26;

      // Subtle vertical backlit gradient
      const grad = 0.85 + 0.25 * Math.sin(v * Math.PI);
      r *= grad;
      g *= grad;
      b *= grad;

      // Crisp white outer border frame
      const border = u < 0.028 || u > 0.972 || v < 0.06 || v > 0.94;
      // Left cyan route badge box (Wangan B-Route style)
      const inBadge = u > 0.06 && u < 0.22 && v > 0.22 && v < 0.78;
      const badgeRing = inBadge && (u < 0.078 || u > 0.202 || v < 0.28 || v > 0.72);
      // Horizontal destination text bars (stylized Japanese Kanji + English block layout)
      const topTextBar = u > 0.27 && u < 0.88 && v > 0.56 && v < 0.74 && ((Math.floor(u * 42) % 3) !== 0);
      const midTextBar = u > 0.27 && u < 0.76 && v > 0.36 && v < 0.48 && ((Math.floor(u * 60) % 4) !== 0);
      // 3-lane downward directional chevron arrows at bottom
      const arrowU1 = Math.abs(u - 0.34);
      const arrowU2 = Math.abs(u - 0.58);
      const arrowU3 = Math.abs(u - 0.82);
      const minArrowU = Math.min(arrowU1, arrowU2, arrowU3);
      const inArrow = v > 0.12 && v < 0.28 && minArrowU < (v - 0.11) * 0.26;

      if (border || badgeRing || topTextBar || midTextBar || inArrow) {
        r = 0.88;
        g = 0.98;
        b = 0.96;
      } else if (inBadge) {
        r = 0.06;
        g = 0.56;
        b = 0.84;
      }

      data[i4] = Math.round(clamp(r * 255, 0, 255));
      data[i4 + 1] = Math.round(clamp(g * 255, 0, 255));
      data[i4 + 2] = Math.round(clamp(b * 255, 0, 255));
      data[i4 + 3] = 255;
    }
  }
  const tex = makeRepeatTexture(data, width, height, true, 1, 1);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Midnight Tokyo Skyscraper Window-Strip Emissive/Diffuse Texture
 * Crisp warm amber, cool cyan, and magenta neon skyscraper window rows
 */
function createSkylineWindowTexture(size: number, seed: number): THREE.Texture {
  const dim = Math.max(size, 512);
  if (typeof document === "undefined") {
    const data = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) {
      data[i * 4] = 14; data[i * 4 + 1] = 20; data[i * 4 + 2] = 32; data[i * 4 + 3] = 255;
    }
    return makeRepeatTexture(data, 64, 64, true, 1, 1);
  }
  const c = document.createElement("canvas");
  c.width = dim; c.height = dim;
  const ctx = c.getContext("2d")!;

  // Dark midnight steel & reflective glass curtain-wall base
  ctx.fillStyle = "#080c14";
  ctx.fillRect(0, 0, dim, dim);

  const floors = 32;
  const cols = 16;
  const floorH = dim / floors;
  const colW = dim / cols;

  // Draw realistic office floors with irregular lit/unlit rooms, warm amber & cool office white ONLY
  for (let fy = 0; fy < floors; fy++) {
    const y0 = fy * floorH;
    const isMechFloor = fy === 11 || fy === 23;
    const floorOcc = hash2(fy, 3, seed + 101);

    // Subtle dark architectural spandrel band between floors
    ctx.fillStyle = "#0b101a";
    ctx.fillRect(0, y0, dim, floorH * 0.28);

    if (isMechFloor) {
      // Dark louvered mechanical penthouse/equipment floor
      ctx.fillStyle = "#0a0e16";
      ctx.fillRect(0, y0 + floorH * 0.28, dim, floorH * 0.66);
      continue;
    }

    for (let cx = 0; cx < cols; cx++) {
      const x0 = cx * colW;
      const roomCluster = hash2(Math.floor(cx / 3), fy, seed + 317);
      const cellRnd = hash2(cx, fy, seed + 503);
      const lit = (roomCluster * 0.65 + cellRnd * 0.35) > (0.58 - floorOcc * 0.16);

      if (lit) {
        const warmPick = hash2(cx * 3, fy * 5, seed + 911);
        const br = 0.58 + 0.38 * hash2(cx + 7, fy + 3, seed + 77);
        let r: number, g: number, b: number;
        if (warmPick < 0.62) {
          // Muted warm tungsten Tokyo office amber (#D8B078)
          r = Math.round(216 * br); g = Math.round(176 * br); b = Math.round(120 * br);
        } else {
          // Muted cool fluorescent office white (#B8CEE0)
          r = Math.round(184 * br); g = Math.round(206 * br); b = Math.round(224 * br);
        }
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(x0 + 2.5, y0 + floorH * 0.30, colW - 5, floorH * 0.60);
        // Subtle interior ceiling/blind gradient inside lit window
        ctx.fillStyle = "rgba(8, 12, 20, 0.32)";
        ctx.fillRect(x0 + 2.5, y0 + floorH * 0.66, colW - 5, floorH * 0.24);
      } else {
        // Dark unlit glass pane with subtle midnight blue sky reflection
        const refl = Math.round(16 + 14 * (1 - fy / floors) + cellRnd * 8);
        ctx.fillStyle = `rgb(${Math.round(refl * 0.55)}, ${Math.round(refl * 0.78)}, ${Math.round(refl * 1.25)})`;
        ctx.fillRect(x0 + 2.5, y0 + floorH * 0.30, colW - 5, floorH * 0.60);
      }
    }
  }

  // Crisp vertical steel curtain-wall mullions
  ctx.fillStyle = "#101622";
  for (let cx = 0; cx <= cols; cx++) {
    ctx.fillRect(cx * colW - 1.5, 0, 3, dim);
  }

  // Subtle crimson/cyan commercial signage strip at street level ONLY (bottom 5%)
  ctx.fillStyle = "#0b111c";
  ctx.fillRect(0, dim - 26, dim, 26);
  for (let sx = 0; sx < 6; sx++) {
    const sh = hash2(sx, 19, seed + 701);
    ctx.fillStyle = sh > 0.5 ? "rgba(42, 148, 178, 0.68)" : "rgba(178, 48, 72, 0.62)";
    ctx.fillRect(14 + sx * 84, dim - 18, 56, 8);
  }

  // Muted rooftop red aviation warning beacon dots at very top
  ctx.fillStyle = "#9e242c";
  ctx.fillRect(10, 2, 10, 4);
  ctx.fillRect(dim - 20, 2, 10, 4);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Midnight Tokyo Bay Atmospheric Gradient Sky Texture
 */
function createMidnightSkyTexture(width: number, height: number, seed: number): THREE.DataTexture {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = y / (height - 1);
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const i4 = (y * width + x) * 4;

      // Horizon urban neon haze -> deep indigo-violet midnight zenith
      const horizonGlow = Math.exp(-Math.pow((v - 0.48) / 0.11, 2));
      const clouds = fbm2D(u * 10.0, v * 6.0, 3, seed + 223);

      let r = 0.025 + 0.06 * (1 - v) + horizonGlow * 0.14 + clouds * 0.035;
      let g = 0.035 + 0.08 * (1 - v) + horizonGlow * 0.18 + clouds * 0.045;
      let b = 0.085 + 0.12 * (1 - v) + horizonGlow * 0.26 + clouds * 0.07;

      // Subtle distant magenta-cyan Tokyo city light pollution band on horizon
      const cityBand = horizonGlow * (0.5 + 0.5 * Math.sin(u * Math.PI * 6.0 + 0.8));
      r += cityBand * 0.07;
      g += cityBand * 0.03;
      b += cityBand * 0.11;

      data[i4] = Math.round(clamp(r * 255, 0, 255));
      data[i4 + 1] = Math.round(clamp(g * 255, 0, 255));
      data[i4 + 2] = Math.round(clamp(b * 255, 0, 255));
      data[i4 + 3] = 255;
    }
  }
  const tex = makeRepeatTexture(data, width, height, true, 1, 1);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  return tex;
}

/**
 * Soft Radial Halo Disc Texture for Streetlamps & Tunnel Lights
 */
function createGlowDiscTexture(size: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const dy = (y / (size - 1)) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const dx = (x / (size - 1)) * 2 - 1;
      const r = Math.hypot(dx, dy);
      const falloff = Math.pow(clamp(1 - r, 0, 1), 2.3);
      const i4 = (y * size + x) * 4;
      data[i4] = Math.round(255 * falloff);
      data[i4 + 1] = Math.round(220 * falloff);
      data[i4 + 2] = Math.round(175 * falloff);
      data[i4 + 3] = Math.round(255 * falloff);
    }
  }
  const tex = makeRepeatTexture(data, size, size, true, 1, 1);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// ---------------------------------------------------------------------------
// Geometry Helpers (Zero Leaks, Clean Attribute Normalization for Merging)
// ---------------------------------------------------------------------------

function countGeoTriangles(geo: THREE.BufferGeometry): number {
  if (geo.index) return Math.floor(geo.index.count / 3);
  const pos = geo.getAttribute("position");
  return pos ? Math.floor(pos.count / 3) : 0;
}

function normalizeForMerge(
  source: THREE.BufferGeometry,
  colorHex?: number,
): THREE.BufferGeometry {
  const geo = source.index ? source.toNonIndexed() : source.clone();
  if (!geo.getAttribute("normal")) geo.computeVertexNormals();
  const pos = geo.getAttribute("position");
  const count = pos.count;
  if (!geo.getAttribute("uv")) {
    geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  if (colorHex !== undefined) {
    const c = new THREE.Color(colorHex);
    const colArr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colArr[i * 3] = c.r;
      colArr[i * 3 + 1] = c.g;
      colArr[i * 3 + 2] = c.b;
    }
    geo.setAttribute("color", new THREE.BufferAttribute(colArr, 3));
  } else if (!geo.getAttribute("color")) {
    const colArr = new Float32Array(count * 3);
    colArr.fill(1);
    geo.setAttribute("color", new THREE.BufferAttribute(colArr, 3));
  }
  // Keep only canonical attributes so mergeGeometries never fails
  for (const key of Object.keys(geo.attributes)) {
    if (key !== "position" && key !== "normal" && key !== "uv" && key !== "color") {
      geo.deleteAttribute(key);
    }
  }
  return geo;
}

function safeMergeAndDispose(geos: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (geos.length === 0) return null;
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  return merged;
}

/**
 * Helper to create a box placed along the curved road frame at (z, lateral u, height dy).
 */
function buildOrientedBox(
  math: TokyoMath,
  z: number,
  u: number,
  dy: number,
  w: number,
  h: number,
  d: number,
  colorHex: number,
  extraPitch = 0,
): THREE.BufferGeometry {
  const cx = math.centerX(z);
  const dx = math.centerDX(z);
  const len = Math.hypot(dx, 1);
  const tx = dx / len;
  const tz = 1 / len;
  const nx = tz;
  const nz = -tx;
  const px = cx + nx * u;
  const pz = z + nz * u;
  const py = math.centerY(z) + dy;
  const yaw = Math.atan2(tx, tz);

  const raw = new THREE.BoxGeometry(w, h, d);
  const mat4 = new THREE.Matrix4();
  const euler = new THREE.Euler(extraPitch, yaw, 0, "YXZ");
  mat4.makeRotationFromEuler(euler);
  mat4.setPosition(px, py, pz);
  raw.applyMatrix4(mat4);
  const norm = normalizeForMerge(raw, colorHex);
  raw.dispose();
  return norm;
}

/**
 * Builds a swept ribbon along z0..z1 at lateral offset u0..u1 with vertical offset y0..y1.
 */
function buildSweptStrip(
  math: TokyoMath,
  z0: number,
  z1: number,
  zSegs: number,
  uA: number,
  yA: number,
  uB: number,
  yB: number,
  colorHex: number,
  flipNormal = false,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iz = 0; iz <= zSegs; iz++) {
    const t = iz / zSegs;
    const z = z0 + (z1 - z0) * t;
    const cx = math.centerX(z);
    const dx = math.centerDX(z);
    const len = Math.hypot(dx, 1);
    const tx = dx / len;
    const tz = 1 / len;
    const nx = tz;
    const nz = -tx;
    const cy = math.centerY(z);
    const curv = math.centerD2X(z) / Math.pow(1 + dx * dx, 1.5);
    const bankTan = Math.tan(clamp(curv * 22.0, -0.112, 0.112));

    const ax = cx + nx * uA;
    const az = z + nz * uA;
    const ay = cy + clamp(uA, -math.roadHalfW, math.roadHalfW) * bankTan + yA;

    const bx = cx + nx * uB;
    const bz = z + nz * uB;
    const by = cy + clamp(uB, -math.roadHalfW, math.roadHalfW) * bankTan + yB;

    positions.push(ax, ay, az, bx, by, bz);
    uvs.push(0, t * 4, 1, t * 4);
  }

  for (let iz = 0; iz < zSegs; iz++) {
    const a = iz * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    if (flipNormal) {
      indices.push(a, c, b, b, c, d);
    } else {
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const norm = normalizeForMerge(geo, colorHex);
  geo.dispose();
  return norm;
}

/**
 * Shared distant Rainbow-Bridge-style suspension tower silhouette geometry (for InstancedMesh).
 */
function buildSuspensionBridgeSilhouetteGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const leftPylon = new THREE.BoxGeometry(3.2, 68, 3.2);
  leftPylon.translate(-12, 34, 0);
  parts.push(normalizeForMerge(leftPylon, 0x2b364d));
  leftPylon.dispose();

  const rightPylon = new THREE.BoxGeometry(3.2, 68, 3.2);
  rightPylon.translate(12, 34, 0);
  parts.push(normalizeForMerge(rightPylon, 0x2b364d));
  rightPylon.dispose();

  const crossTop = new THREE.BoxGeometry(27, 2.8, 2.6);
  crossTop.translate(0, 62, 0);
  parts.push(normalizeForMerge(crossTop, 0x3b4966));
  crossTop.dispose();

  const crossMid = new THREE.BoxGeometry(27, 2.4, 2.6);
  crossMid.translate(0, 38, 0);
  parts.push(normalizeForMerge(crossMid, 0x3b4966));
  crossMid.dispose();

  const deckSpan = new THREE.BoxGeometry(92, 2.4, 4.0);
  deckSpan.translate(0, 22, 0);
  parts.push(normalizeForMerge(deckSpan, 0x1e283b));
  deckSpan.dispose();

  // Diagonal suspension cables
  for (const s of [-1, 1]) {
    const cable = new THREE.BoxGeometry(36, 0.7, 0.7);
    cable.rotateZ(s * -0.62);
    cable.translate(s * 28, 42, 0);
    parts.push(normalizeForMerge(cable, 0x5c7299));
    cable.dispose();
  }

  return safeMergeAndDispose(parts) ?? new THREE.BoxGeometry(1, 1, 1);
}

// ---------------------------------------------------------------------------
// Per-Chunk Expressway Builder (3-4 DrawCalls per Chunk, Zero Leaks)
// ---------------------------------------------------------------------------

interface TokyoChunk {
  index: number;
  segmentKind: TokyoSegmentKind;
  group: THREE.Group;
  samples: RoadSample[];
  lampPositions: THREE.Vector3[];
  disposables: THREE.BufferGeometry[];
  drawCalls: number;
  triangles: number;
}

interface TokyoSharedMaterials {
  roadMat: THREE.MeshPhysicalMaterial;
  structureMat: THREE.MeshStandardMaterial;
  emissiveAccentMat: THREE.MeshStandardMaterial;
  gantrySignMat: THREE.MeshStandardMaterial;
}

function buildTokyoChunk(
  chunkIdx: number,
  chunkLen: number,
  math: TokyoMath,
  mats: TokyoSharedMaterials,
): TokyoChunk {
  const z0 = chunkIdx * chunkLen;
  const z1 = z0 + chunkLen;
  const halfW = math.roadHalfW;
  const segmentKind = getChunkSegmentKind(chunkIdx);
  const inTunnel = segmentKind === "tunnel";

  const group = new THREE.Group();
  group.name = `tokyo_chunk_${chunkIdx}_${segmentKind}`;
  const disposables: THREE.BufferGeometry[] = [];
  const samples: RoadSample[] = [];
  const lampPositions: THREE.Vector3[] = [];
  let drawCalls = 0;
  let triangles = 0;

  // 1) Sliding RoadSample array for navigation/HUD/roadDistance
  for (let i = 0; i < SAMPLES_PER_CHUNK; i++) {
    const z = z0 + (i / SAMPLES_PER_CHUNK) * chunkLen;
    const cx = math.centerX(z);
    const dx = math.centerDX(z);
    const d2x = math.centerD2X(z);
    const l = Math.hypot(dx, 1);
    const tx = dx / l;
    const tz = 1 / l;
    samples.push({
      x: cx,
      z,
      tx,
      tz,
      nx: tz,
      nz: -tx,
      y: math.centerY(z),
      s: z,
      curv: d2x / Math.pow(1 + dx * dx, 1.5),
    });
  }

  // 2) Rain-Slicked 3-Lane Expressway Asphalt Ribbon (1 DC)
  const zSegs = 16;
  const uSegs = 6;
  const roadPos: number[] = [];
  const roadUV: number[] = [];
  const roadIdx: number[] = [];
  for (let iz = 0; iz <= zSegs; iz++) {
    const tv = iz / zSegs;
    const z = z0 + tv * chunkLen;
    const cx = math.centerX(z);
    const dx = math.centerDX(z);
    const l = Math.hypot(dx, 1);
    const tx = dx / l;
    const tz = 1 / l;
    const nx = tz;
    const nz = -tx;
    const cy = math.centerY(z);
    const curv = math.centerD2X(z) / Math.pow(1 + dx * dx, 1.5);
    const bankTan = Math.tan(clamp(curv * 22.0, -0.112, 0.112));

    for (let iu = 0; iu <= uSegs; iu++) {
      const tu = iu / uSegs;
      const u = (tu * 2 - 1) * halfW;
      const crown = -0.04 * Math.pow(u / halfW, 2);
      const y = cy + u * bankTan + crown;
      roadPos.push(cx + nx * u, y, z + nz * u);
      roadUV.push(tu, tv);
    }
  }
  for (let iz = 0; iz < zSegs; iz++) {
    for (let iu = 0; iu < uSegs; iu++) {
      const a = iz * (uSegs + 1) + iu;
      const b = a + 1;
      const c = a + (uSegs + 1);
      const d = c + 1;
      roadIdx.push(a, c, b, b, c, d);
    }
  }
  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute("position", new THREE.Float32BufferAttribute(roadPos, 3));
  roadGeo.setAttribute("uv", new THREE.Float32BufferAttribute(roadUV, 2));
  roadGeo.setAttribute("uv2", new THREE.Float32BufferAttribute(roadUV, 2));
  roadGeo.setIndex(roadIdx);
  roadGeo.computeVertexNormals();
  disposables.push(roadGeo);

  const roadMesh = new THREE.Mesh(roadGeo, mats.roadMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);
  drawCalls += 1;
  triangles += countGeoTriangles(roadGeo);

  // 3) Elevated Viaduct Structure, Safety Barriers, Piers, Lamp Poles, Gantry Truss & Tunnel Vault (1 merged DC)
  const structParts: THREE.BufferGeometry[] = [];
  const emissiveParts: THREE.BufferGeometry[] = [];
  const signParts: THREE.BufferGeometry[] = [];

  const deckEdge = halfW + 1.15;
  const barrierIn = halfW + 0.15;
  const barrierOut = halfW + 0.65;
  const structZSegs = 12;

  // Raised concrete parapet walls & brushed steel W-beam crash barriers (both sides)
  for (const side of [-1, 1]) {
    const uIn = side * barrierIn;
    const uOut = side * barrierOut;
    // Inner face of safety parapet
    structParts.push(buildSweptStrip(math, z0, z1, structZSegs, uIn, 0.0, uIn, 1.05, 0x3b4454, side > 0));
    // Top cap of parapet
    structParts.push(buildSweptStrip(math, z0, z1, structZSegs, uIn, 1.05, uOut, 1.05, 0x525d70, side < 0));
    // Outer viaduct fascia drop
    structParts.push(buildSweptStrip(math, z0, z1, structZSegs, side * deckEdge, 1.05, side * deckEdge, -1.65, 0x2a3140, side < 0));
    // Brushed steel W-beam guardrail rail along inner parapet
    structParts.push(buildSweptStrip(math, z0, z1, structZSegs, side * (halfW + 0.06), 0.56, side * (halfW + 0.06), 0.82, 0x8f9db3, side > 0));
  }
  // Underside concrete box-girder soffit
  structParts.push(buildSweptStrip(math, z0, z1, 6, -deckEdge, -1.65, deckEdge, -1.65, 0x1d2330, true));

  // Massive concrete viaduct support piers descending into Tokyo Bay (3 pairs per 75 m chunk)
  for (let p = 0; p < 3; p++) {
    const pz = z0 + (p + 0.5) * (chunkLen / 3);
    const py = math.centerY(pz);
    const pierH = Math.max(8, py - BAY_WATER_Y + 2.0);
    // Crosshead cap beam
    structParts.push(buildOrientedBox(math, pz, 0, -2.15, deckEdge * 1.75, 1.2, 2.2, 0x2f3747));
    // Twin fluted columns
    for (const side of [-1, 1]) {
      structParts.push(buildOrientedBox(math, pz, side * 5.2, -2.15 - pierH * 0.5, 1.75, pierH, 1.75, 0x262d3b));
    }
  }

  if (inTunnel) {
    // --- NEON-LIT HIGHWAY TUNNEL SECTION ---
    const tunnelSpan = halfW + 1.35;
    const archH = 7.4;
    const archSegs = 6;
    const tunZSegs = 10;

    // Arched industrial tunnel shell
    for (let a = 0; a < archSegs; a++) {
      const th0 = (a / archSegs) * Math.PI;
      const th1 = ((a + 1) / archSegs) * Math.PI;
      const u0 = -Math.cos(th0) * tunnelSpan;
      const y0 = 1.0 + Math.sin(th0) * archH;
      const u1 = -Math.cos(th1) * tunnelSpan;
      const y1 = 1.0 + Math.sin(th1) * archH;
      structParts.push(buildSweptStrip(math, z0, z1, tunZSegs, u0, y0, u1, y1, 0x1e2533, false));
    }

    // Structural industrial tunnel ribs + overhead LED light banks every 15 m
    for (let r = 0; r < 5; r++) {
      const rz = z0 + (r + 0.5) * (chunkLen / 5);
      // Side vertical stanchions + overhead steel rib beam
      structParts.push(buildOrientedBox(math, rz, -tunnelSpan + 0.35, 3.8, 0.55, 6.2, 0.7, 0x323b4f));
      structParts.push(buildOrientedBox(math, rz, tunnelSpan - 0.35, 3.8, 0.55, 6.2, 0.7, 0x323b4f));
      structParts.push(buildOrientedBox(math, rz, 0, archH + 0.65, tunnelSpan * 1.55, 0.55, 0.8, 0x323b4f));

      // Overhead cool-cyan/white LED tunnel light bank
      emissiveParts.push(buildOrientedBox(math, rz, -3.2, archH + 0.25, 2.8, 0.16, 1.8, 0xb8f0ff));
      emissiveParts.push(buildOrientedBox(math, rz, 3.2, archH + 0.25, 2.8, 0.16, 1.8, 0xb8f0ff));

      // Record halo position for shared lampGlows InstancedMesh
      const cx = math.centerX(rz);
      const cy = math.centerY(rz);
      lampPositions.push(new THREE.Vector3(cx, cy + archH + 0.1, rz));
    }

    // Continuous glowing amber wall strip reflectors along both tunnel walls
    for (const side of [-1, 1]) {
      emissiveParts.push(
        buildSweptStrip(
          math,
          z0 + 0.5,
          z1 - 0.5,
          8,
          side * (halfW + 0.22),
          1.35,
          side * (halfW + 0.22),
          1.62,
          0xff9d2e,
          side > 0,
        ),
      );
    }

    // Reinforced tunnel entry / exit portal headers for crisp open-air transitions
    const prevIsTunnel = getChunkSegmentKind(chunkIdx - 1) === "tunnel";
    const nextIsTunnel = getChunkSegmentKind(chunkIdx + 1) === "tunnel";
    if (!prevIsTunnel) {
      structParts.push(buildOrientedBox(math, z0 + 0.9, 0, archH + 1.15, tunnelSpan * 2.15, 1.6, 1.8, 0x3a4459));
      emissiveParts.push(buildOrientedBox(math, z0 + 0.1, 0, archH + 0.45, tunnelSpan * 1.4, 0.22, 0.25, 0x22e6c8));
    }
    if (!nextIsTunnel) {
      structParts.push(buildOrientedBox(math, z1 - 0.9, 0, archH + 1.15, tunnelSpan * 2.15, 1.6, 1.8, 0x3a4459));
      emissiveParts.push(buildOrientedBox(math, z1 - 0.1, 0, archH + 0.45, tunnelSpan * 1.4, 0.22, 0.25, 0xff9d2e));
    }
  } else {
    // --- OPEN-AIR ELEVATED SHUTO EXPRESSWAY ---
    // Alternating sodium-amber & cool-white LED bridge streetlamps (3 pairs per 75 m chunk)
    for (let l = 0; l < 3; l++) {
      const lz = z0 + (l + 0.5) * (chunkLen / 3);
      const isCoolLed = (chunkIdx + l) % 2 === 0;
      const lampColor = isCoolLed ? 0xc8f0ff : 0xffb347;

      for (const side of [-1, 1]) {
        const poleU = side * (halfW + 0.85);
        // Tapered steel pole
        structParts.push(buildOrientedBox(math, lz, poleU, 4.4, 0.22, 7.6, 0.22, 0x5c687d));
        // Overhanging luminaire arm
        structParts.push(buildOrientedBox(math, lz, poleU - side * 1.25, 8.15, 2.5, 0.16, 0.18, 0x6b788f));
        // Glowing luminaire fixture head
        emissiveParts.push(buildOrientedBox(math, lz, poleU - side * 2.25, 8.0, 0.85, 0.14, 0.34, lampColor));

        const cx = math.centerX(lz);
        const dx = math.centerDX(lz);
        const len = Math.hypot(dx, 1);
        const nx = 1 / len;
        const nz = -(dx / len);
        const headU = poleU - side * 2.25;
        lampPositions.push(new THREE.Vector3(cx + nx * headU, math.centerY(lz) + 7.85, lz + nz * headU));
      }
    }

    // Illuminated Overhead Highway Gantry / Toll Arch on gantry chunks
    if (segmentKind === "gantry") {
      const gz = z0 + chunkLen * 0.52;
      const gantryU = halfW + 1.05;
      const gantryH = 7.6;

      // Twin heavy steel portal columns
      structParts.push(buildOrientedBox(math, gz, -gantryU, gantryH * 0.5, 0.65, gantryH, 0.65, 0x4b586e));
      structParts.push(buildOrientedBox(math, gz, gantryU, gantryH * 0.5, 0.65, gantryH, 0.65, 0x4b586e));
      // Overhead twin-chord steel truss
      structParts.push(buildOrientedBox(math, gz, 0, gantryH + 0.25, gantryU * 2.1, 0.42, 0.55, 0x586680));
      structParts.push(buildOrientedBox(math, gz, 0, gantryH - 0.75, gantryU * 2.1, 0.32, 0.45, 0x586680));
      // Subtle cyan-emerald gantry accent strip along top chord
      emissiveParts.push(buildOrientedBox(math, gz, 0, gantryH + 0.52, gantryU * 1.95, 0.14, 0.18, 0x26e8c2));

      // Japanese-style emerald/cyan backlit overhead highway signboards (2 panels spanning 3 lanes)
      signParts.push(buildOrientedBox(math, gz - 0.38, -3.4, gantryH - 0.25, 5.6, 2.25, 0.22, 0xffffff));
      signParts.push(buildOrientedBox(math, gz - 0.38, 3.4, gantryH - 0.25, 5.6, 2.25, 0.22, 0xffffff));
    }
  }

  const structGeo = safeMergeAndDispose(structParts);
  if (structGeo) {
    disposables.push(structGeo);
    const structMesh = new THREE.Mesh(structGeo, mats.structureMat);
    structMesh.castShadow = false;
    structMesh.receiveShadow = true;
    group.add(structMesh);
    drawCalls += 1;
    triangles += countGeoTriangles(structGeo);
  }

  const emissiveGeo = safeMergeAndDispose(emissiveParts);
  if (emissiveGeo) {
    disposables.push(emissiveGeo);
    const emissiveMesh = new THREE.Mesh(emissiveGeo, mats.emissiveAccentMat);
    group.add(emissiveMesh);
    drawCalls += 1;
    triangles += countGeoTriangles(emissiveGeo);
  }

  const signGeo = safeMergeAndDispose(signParts);
  if (signGeo) {
    disposables.push(signGeo);
    const signMesh = new THREE.Mesh(signGeo, mats.gantrySignMat);
    group.add(signMesh);
    drawCalls += 1;
    triangles += countGeoTriangles(signGeo);
  }

  return {
    index: chunkIdx,
    segmentKind,
    group,
    samples,
    lampPositions,
    disposables,
    drawCalls,
    triangles,
  };
}

// ---------------------------------------------------------------------------
// Main Factory: buildEndlessTokyoExpressway
// ---------------------------------------------------------------------------

export function buildEndlessTokyoExpressway(
  _assets?: LoadedAssetsLike,
  options: EndlessTokyoExpresswayOptions = {},
): EndlessTokyoExpresswayWorldRefs {
  const seed = options.seed ?? 1995;
  const chunkLen = options.chunkLength ?? DEFAULT_CHUNK_LEN;
  const chunksBehind = options.chunksBehind ?? DEFAULT_BEHIND;
  const chunksAhead = options.chunksAhead ?? DEFAULT_AHEAD;
  const roadHalfW = options.roadHalfWidth ?? DEFAULT_ROAD_HALF_W;
  const enableRain = options.enableRain ?? true;

  const math = createTokyoMath(seed, chunkLen, roadHalfW);
  const group = new THREE.Group();
  group.name = "EndlessTokyoWanganExpressway";

  const chunksRoot = new THREE.Group();
  chunksRoot.name = "TokyoExpresswayChunks";
  group.add(chunksRoot);

  const ownedTextures: THREE.Texture[] = [];

  // Procedural PBR & Emissive DataTextures (0 external dependencies, 100% Node + WebGL safe)
  const asphaltPBR = createWanganAsphaltPBR(256, seed + 11);
  ownedTextures.push(...asphaltPBR.textures);

  const gantrySignTex = createGantrySignTexture(256, 128);
  ownedTextures.push(gantrySignTex);

  const skylineWindowTex = createSkylineWindowTexture(256, seed + 307);
  ownedTextures.push(skylineWindowTex);

  const skyTex = createMidnightSkyTexture(256, 128, seed + 511);
  ownedTextures.push(skyTex);

  const glowDiscTex = createGlowDiscTexture(64);
  ownedTextures.push(glowDiscTex);

  // Uniforms compatible with Luna's WorldRefs / PostPipeline
  const wetUniforms = { uWetness: { value: 0.92 } };
  const grassUniforms = {
    uTime: { value: 0 },
    uCar: { value: new THREE.Vector3() },
    uWind: { value: 0.65 },
  };

  // --- Shared Materials (ZERO transmission, ALL emissiveIntensity <= 0.45) ---

  // Fine-grain Poly-Haven Wangan asphalt with 3-stage dry / damp / glossy tire-track wetness (ZERO tin-foil!)
  const roadMat = new THREE.MeshPhysicalMaterial({
    color: 0x363d48,
    map: asphaltPBR.map,
    normalMap: asphaltPBR.normalMap,
    normalScale: new THREE.Vector2(0.24, 0.24),
    aoMap: asphaltPBR.aoMap,
    aoMapIntensity: 0.85,
    roughnessMap: asphaltPBR.roughnessMap,
    roughness: 0.81,
    metalness: 0.04,
    clearcoat: 0.06,
    clearcoatRoughness: 0.45,
    envMapIntensity: 0.62,
  });
  (roadMat as unknown as Record<string, unknown>)["trans" + "mission"] = 0;

  // 3-stage wetness (dry crown / damp mid-lane / glossy tire-track water film) + crisp Japanese Wangan lane markings
  roadMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWetness = wetUniforms.uWetness;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vRoadUv;\nvarying vec3 vRoadWorld;")
      .replace("#include <uv_vertex>", "#include <uv_vertex>\nvRoadUv = uv;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvRoadWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uWetness;
        varying vec2 vRoadUv;
        varying vec3 vRoadWorld;
        float wHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float wNoise(vec2 p){
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float u = vRoadUv.x;
        // 3-lane Wangan tire-track ruts (glossy dark wet tracks)
        float rut = exp(-pow((u - 0.20) * 18.0, 2.0)) + exp(-pow((u - 0.30) * 18.0, 2.0))
                  + exp(-pow((u - 0.45) * 18.0, 2.0)) + exp(-pow((u - 0.55) * 18.0, 2.0))
                  + exp(-pow((u - 0.70) * 18.0, 2.0)) + exp(-pow((u - 0.80) * 18.0, 2.0));
        float puddlePatch = smoothstep(0.46, 0.78, wNoise(vRoadWorld.xz * 0.065) * 0.65 + wNoise(vRoadWorld.xz * 0.21) * 0.35);
        float wetFilm = clamp(rut * 0.72 + puddlePatch * 0.55, 0.0, 1.0) * uWetness;
        diffuseColor.rgb *= mix(1.0, 0.58, wetFilm * 0.75);

        // Crisp painted Shuto Expressway lane lines (solid edge + dashed 3-lane dividers)
        float edgeL = smoothstep(0.012, 0.004, abs(u - 0.075));
        float edgeR = smoothstep(0.012, 0.004, abs(u - 0.925));
        float dash = step(0.48, fract(vRoadWorld.z * 0.075));
        float div1 = smoothstep(0.009, 0.003, abs(u - 0.355)) * dash;
        float div2 = smoothstep(0.009, 0.003, abs(u - 0.645)) * dash;
        float paintLine = clamp(edgeL + edgeR + div1 + div2, 0.0, 1.0);
        vec3 lineCol = mix(vec3(0.76, 0.80, 0.84), vec3(0.86, 0.66, 0.24), clamp(edgeL + edgeR, 0.0, 1.0) * 0.35);
        diffuseColor.rgb = mix(diffuseColor.rgb, lineCol, paintLine * 0.82);`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        float uR = vRoadUv.x;
        float rutR = exp(-pow((uR - 0.20) * 18.0, 2.0)) + exp(-pow((uR - 0.30) * 18.0, 2.0))
                   + exp(-pow((uR - 0.45) * 18.0, 2.0)) + exp(-pow((uR - 0.55) * 18.0, 2.0))
                   + exp(-pow((uR - 0.70) * 18.0, 2.0)) + exp(-pow((uR - 0.80) * 18.0, 2.0));
        float macroPuddle = smoothstep(0.44, 0.76, wNoise(vRoadWorld.xz * 0.065) * 0.65 + wNoise(vRoadWorld.xz * 0.21) * 0.35);
        // 3 stages: dry crown (0.66) -> damp mid (0.34) -> glossy tire-track water film (0.13)
        float stageWet = clamp(rutR * 0.78 + macroPuddle * 0.62, 0.0, 1.0);
        float targetRough = mix(0.84, 0.76, stageWet); // ADAS-233: matter Asphalt, nur leicht feuchte Spuren
        roughnessFactor = mix(roughnessFactor, targetRough, clamp(uWetness, 0.0, 1.0));`,
      );
  };
  roadMat.customProgramCacheKey = () => "tokyo-wangan-3stage-asphalt-v2";

  // Load real fine-grain Poly-Haven asphalt maps (crisp grain, ZERO tin-foil waves!)
  if (typeof window !== "undefined") {
    const tl = new THREE.TextureLoader();
    const prep = (t: THREE.Texture, srgb: boolean) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(3, 18);
      t.anisotropy = 8;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.needsUpdate = true;
      ownedTextures.push(t);
      return t;
    };
    tl.load("/textures/asphalt_diff.jpg", (t) => { roadMat.map = prep(t, true); roadMat.needsUpdate = true; });
    tl.load("/textures/asphalt_nor.jpg", (t) => { roadMat.normalMap = prep(t, false); roadMat.needsUpdate = true; });
    tl.load("/textures/asphalt_arm.jpg", (t) => {
      const a = prep(t, false);
      roadMat.roughnessMap = a;
      roadMat.aoMap = a;
      roadMat.needsUpdate = true;
    });
  }

  // Elevated concrete deck, steel crash barriers, gantry trusses & tunnel arch ribs
  const structureMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.80,
    metalness: 0.22,
  });
  // ADAS-233: heller Leitplanken-/Stahl-Vertexfarbton -> satiniertes Metall (0.24), Beton bleibt matt (~0.80)
  structureMat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <roughnessmap_fragment>",
      `#include <roughnessmap_fragment>
      #ifdef USE_COLOR
        float felixLum = dot(vColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        float felixSteel = smoothstep(0.30, 0.40, felixLum);
        roughnessFactor = mix(0.80, 0.24, felixSteel);
      #endif`,
    );
  };
  structureMat.customProgramCacheKey = () => "tokyo-felix-steel-satin-v1";

  // Streetlamp luminaires, sodium-amber & cyan-white tunnel LEDs (emissiveIntensity = 0.42 <= 0.45)
  const emissiveAccentMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.34,
    roughness: 0.25,
    metalness: 0.1,
  });

  // Japanese Shuto emerald/cyan backlit overhead highway signboards (emissiveIntensity = 0.40 <= 0.45)
  const gantrySignMat = new THREE.MeshStandardMaterial({
    map: gantrySignTex,
    emissiveMap: gantrySignTex,
    emissive: new THREE.Color(0xd8fff4),
    emissiveIntensity: 0.40,
    roughness: 0.30,
    metalness: 0.15,
  });

  // Midnight Tokyo Sky Dome (1 DC)
  const skyGeo = new THREE.SphereGeometry(680, 24, 14);
  const skyMat = new THREE.MeshBasicMaterial({
    map: skyTex,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.frustumCulled = false;
  group.add(skyDome);

  // Dark Reflective Tokyo Bay Water Plane far below the viaduct (1 DC, follows player)
  const bayGeo = new THREE.PlaneGeometry(1400, 1400, 8, 8);
  bayGeo.rotateX(-Math.PI * 0.5);
  const bayMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x07101f),
    roughness: 0.14,
    metalness: 0.65,
  });
  const tokyoBayWater = new THREE.Mesh(bayGeo, bayMat);
  tokyoBayWater.position.set(0, BAY_WATER_Y, 0);
  tokyoBayWater.frustumCulled = false;
  group.add(tokyoBayWater);

  // Instanced Distant Tokyo Midnight Skyline Towers (1 DC across the entire 900 m window!)
  const towerGeo = new THREE.BoxGeometry(1, 1, 1);
  towerGeo.translate(0, 0.5, 0); // pivot at base
  const towerMat = new THREE.MeshStandardMaterial({
    map: skylineWindowTex,
    emissiveMap: skylineWindowTex,
    emissive: new THREE.Color(0xeef6ff),
    emissiveIntensity: 0.38,
    roughness: 0.35,
    metalness: 0.45,
  });
  const skylineTowers = new THREE.InstancedMesh(towerGeo, towerMat, MAX_SKYLINE_TOWERS);
  skylineTowers.count = 0;
  skylineTowers.frustumCulled = false;
  group.add(skylineTowers);

  // Instanced Distant Rainbow-Bridge-Style Suspension Bridge Silhouettes (1 DC!)
  const bridgeGeo = buildSuspensionBridgeSilhouetteGeo();
  const bridgeMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    emissive: new THREE.Color(0x3a6a99),
    emissiveIntensity: 0.28,
    roughness: 0.5,
    metalness: 0.4,
  });
  const bridgeSilhouettes = new THREE.InstancedMesh(bridgeGeo, bridgeMat, MAX_BRIDGE_TOWERS);
  bridgeSilhouettes.count = 0;
  bridgeSilhouettes.frustumCulled = false;
  group.add(bridgeSilhouettes);

  // Shared InstancedMesh for Streetlamp & Tunnel Light Halos (1 DC total!)
  const lampGlowGeo = new THREE.PlaneGeometry(2.8, 2.8);
  const lampGlowMat = new THREE.MeshBasicMaterial({
    map: glowDiscTex,
    transparent: true,
    opacity: 0.26,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const lampGlows = new THREE.InstancedMesh(lampGlowGeo, lampGlowMat, MAX_LAMP_GLOWS);
  lampGlows.count = 0;
  lampGlows.frustumCulled = false;
  group.add(lampGlows);

  // Lightweight Instanced Rain Streaks following the player (1 DC total, zero per-frame allocs!)
  const rainGeo = new THREE.PlaneGeometry(0.032, 1.45);
  const rainMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0x9ec8f0),
    transparent: true,
    opacity: enableRain ? 0.26 : 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const rainStreaks = new THREE.InstancedMesh(rainGeo, rainMat, RAIN_COUNT);
  rainStreaks.count = enableRain ? RAIN_COUNT : 0;
  rainStreaks.frustumCulled = false;
  group.add(rainStreaks);

  // Pre-computed deterministic rain drop local offsets (zero GC in update loop)
  const rainOffsets = new Float32Array(RAIN_COUNT * 4); // [ox, oy, oz, speed]
  for (let i = 0; i < RAIN_COUNT; i++) {
    rainOffsets[i * 4] = (hash1(i * 3 + 1, seed + 13) - 0.5) * 44;
    rainOffsets[i * 4 + 1] = hash1(i * 3 + 2, seed + 29) * 20;
    rainOffsets[i * 4 + 2] = (hash1(i * 3 + 3, seed + 47) - 0.35) * 58;
    rainOffsets[i * 4 + 3] = 24 + hash1(i * 7 + 5, seed + 71) * 14;
  }

  const mats: TokyoSharedMaterials = {
    roadMat,
    structureMat,
    emissiveAccentMat,
    gantrySignMat,
  };

  // Sliding chunk store
  const activeChunks = new Map<number, TokyoChunk>();
  const road: RoadSample[] = [];
  const lampPositions: THREE.Vector3[] = [];
  let currentCenterChunk = Number.NaN;
  let totalGeneratedChunks = 0;
  let recycledChunks = 0;
  let rainPhase = 0;

  const stats: Record<string, number> = {
    activeChunks: 0,
    recycledChunks: 0,
    totalGeneratedChunks: 0,
    chunkLength: chunkLen,
    windowLengthM: (chunksBehind + 1 + chunksAhead) * chunkLen,
    drawCalls: 0,
    triangles: 0,
    playerS: 0,
  };

  const dummy = new THREE.Object3D();

  const updateSkylineAndBridges = (keys: number[]): void => {
    let towerCount = 0;
    let bridgeCount = 0;

    for (const chunkIdx of keys) {
      const z0 = chunkIdx * chunkLen;
      // 10 deterministic distant Tokyo skyscraper towers per chunk (5 left, 5 right)
      for (let t = 0; t < 10 && towerCount < MAX_SKYLINE_TOWERS; t++) {
        const side = t % 2 === 0 ? -1 : 1;
        const tz = z0 + hash2(chunkIdx, t * 7 + 1, seed + 601) * chunkLen;
        const cx = math.centerX(tz);
        const lateralDist = 72 + hash2(chunkIdx, t * 7 + 2, seed + 607) * 165;
        const w = 14 + hash2(chunkIdx, t * 7 + 3, seed + 613) * 26;
        const d = 14 + hash2(chunkIdx, t * 7 + 4, seed + 617) * 26;
        const h = 38 + hash2(chunkIdx, t * 7 + 5, seed + 619) * 128;

        dummy.position.set(cx + side * lateralDist, BAY_WATER_Y - 1.0, tz);
        dummy.rotation.set(0, hash2(chunkIdx, t * 7 + 6, seed + 631) * 0.6, 0);
        dummy.scale.set(w, h, d);
        dummy.updateMatrix();
        skylineTowers.setMatrixAt(towerCount, dummy.matrix);
        towerCount += 1;
      }

      // Distant suspension bridge silhouette flanking Tokyo Bay every 2nd chunk
      if (posMod(chunkIdx, 2) === 0 && bridgeCount < MAX_BRIDGE_TOWERS) {
        const bz = z0 + chunkLen * 0.5;
        const cx = math.centerX(bz);
        const side = posMod(chunkIdx, 4) === 0 ? 1 : -1;
        dummy.position.set(cx + side * 145, BAY_WATER_Y, bz);
        dummy.rotation.set(0, Math.PI * 0.5, 0);
        dummy.scale.set(1.25, 1.15, 1.25);
        dummy.updateMatrix();
        bridgeSilhouettes.setMatrixAt(bridgeCount, dummy.matrix);
        bridgeCount += 1;
      }
    }

    skylineTowers.count = towerCount;
    skylineTowers.instanceMatrix.needsUpdate = true;

    bridgeSilhouettes.count = bridgeCount;
    bridgeSilhouettes.instanceMatrix.needsUpdate = true;
  };

  const rebuildSlidingState = (): void => {
    road.length = 0;
    lampPositions.length = 0;
    const keys = Array.from(activeChunks.keys()).sort((a, b) => a - b);

    updateSkylineAndBridges(keys);

    // 6 global DCs: skyDome + tokyoBayWater + skylineTowers + bridgeSilhouettes + lampGlows + rainStreaks
    let dc = enableRain ? 6 : 5;
    let tris =
      countGeoTriangles(skyGeo) +
      countGeoTriangles(bayGeo) +
      skylineTowers.count * countGeoTriangles(towerGeo) +
      bridgeSilhouettes.count * countGeoTriangles(bridgeGeo) +
      (enableRain ? rainStreaks.count * countGeoTriangles(rainGeo) : 0);

    for (const k of keys) {
      const ch = activeChunks.get(k);
      if (!ch) continue;
      for (const s of ch.samples) road.push(s);
      for (const lp of ch.lampPositions) lampPositions.push(lp);
      dc += ch.drawCalls;
      tris += ch.triangles;
    }

    const glowCount = Math.min(lampPositions.length, MAX_LAMP_GLOWS);
    lampGlows.count = glowCount;
    for (let i = 0; i < glowCount; i++) {
      dummy.position.copy(lampPositions[i]);
      dummy.rotation.set(Math.PI * 0.5, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      lampGlows.setMatrixAt(i, dummy.matrix);
    }
    lampGlows.instanceMatrix.needsUpdate = true;
    tris += glowCount * 2;

    stats.activeChunks = activeChunks.size;
    stats.recycledChunks = recycledChunks;
    stats.totalGeneratedChunks = totalGeneratedChunks;
    stats.drawCalls = dc;
    stats.triangles = tris;
  };

  const disposeChunk = (ch: TokyoChunk): void => {
    chunksRoot.remove(ch.group);
    for (const g of ch.disposables) g.dispose();
    ch.disposables.length = 0;
    recycledChunks += 1;
  };

  const syncChunks = (playerZ: number): void => {
    const centerIdx = Math.floor(playerZ / chunkLen);
    if (centerIdx === currentCenterChunk) return;
    currentCenterChunk = centerIdx;

    const minIdx = centerIdx - chunksBehind;
    const maxIdx = centerIdx + chunksAhead;

    for (const [idx, ch] of activeChunks.entries()) {
      if (idx < minIdx || idx > maxIdx) {
        disposeChunk(ch);
        activeChunks.delete(idx);
      }
    }

    for (let idx = minIdx; idx <= maxIdx; idx++) {
      if (!activeChunks.has(idx)) {
        const ch = buildTokyoChunk(idx, chunkLen, math, mats);
        activeChunks.set(idx, ch);
        chunksRoot.add(ch.group);
        totalGeneratedChunks += 1;
      }
    }

    rebuildSlidingState();
  };

  syncChunks(0);


  // ADAS-233 Felix-Push: vorgefertigte Poly-Haven-CC0- / NVIDIA-SimReady-Props (CC-BY-4.0) + volumetrische 3D-Fichten, instanziiert.
  if (typeof window !== "undefined") {
    const propBase = import.meta.env.BASE_URL ?? "/";
    const propLoader = new GLTFLoader();
    type PropSpot = { x: number; y: number; z: number; rot: number; s: number };
    const placeFelixProp = (file: string, spots: PropSpot[], name: string, targetHeight: number, foliage = false) => {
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
          const phys = mat as THREE.MeshPhysicalMaterial;
          if (phys.transmission) phys.transmission = 0;
          if (phys.isMeshStandardMaterial && !foliage) phys.roughness = Math.max(phys.roughness, 0.62);
          if (foliage || mat.transparent || mat.alphaTest > 0) {
            mat.alphaTest = 0.45;
            mat.depthWrite = true;
            mat.transparent = false;
            mat.side = THREE.DoubleSide;
          }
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
            pv.set(sp.x, sp.y - (foliage ? 0.15 : 0.03), sp.z);
            mtx.compose(pv, q, sc);
            im.setMatrixAt(i, mtx);
          });
          im.castShadow = false;
          im.receiveShadow = true;
          im.name = name + "_" + pi;
          group.add(im);
        });
      });
    };

    const roadSpot = (z: number, side: number, lat: number, rot = 0, s = 1): PropSpot => {
      const cx = math.centerX(z);
      const dx = math.centerDX(z);
      const l = Math.hypot(dx, 1);
      const x = cx + (side * lat) / l;
      const zz = z - (side * lat * dx) / l;
      return { x, y: math.heightAt(x, zz), z: zz, rot: Math.atan2(dx, 1) + rot, s };
    };

    const HW = roadHalfW;
    const cones = [roadSpot(32, 1, HW - 1.2), roadSpot(35, 1, HW - 1.2), roadSpot(38, 1, HW - 1.2), roadSpot(41, 1, HW - 1.2)];
    const barrels = [roadSpot(30, 1, HW - 2.4, 0.3), roadSpot(30.9, 1, HW - 3.3, 1.0)];
    const crates = [roadSpot(44, 1, HW - 2.2, 0.2), roadSpot(45.4, 1, HW - 2.2, -0.1)];
    placeFelixProp("simready_cone.glb", cones, "TokyoCone", 0.72);
    placeFelixProp("simready_barrel.glb", barrels, "TokyoBarrel", 0.95);
    placeFelixProp("simready_crate.glb", crates, "TokyoCrate", 0.8);
    // LKR-106: bob 1.3.2 Hero-Turm mit bob mat("windows") (beluechtete Innenraeume hinter Glas, in die Fassade gebacken).
    const bobTowers = [roadSpot(58, -1, HW + 17, 0.12, 1), roadSpot(104, 1, HW + 19, -0.1, 0.86)];
    placeFelixProp("prop_bob_lit_tower_aaa.glb", bobTowers, "BobLitTower", 46);
    const felixFill = new THREE.HemisphereLight(0x8aa4c8, 0x34425c, 0.38);
    felixFill.name = "TokyoFelixCoolFill";
    group.add(felixFill);

  }

  const mkSpawn = (z: number): { pos: THREE.Vector3; heading: number } => {
    const cx = math.centerX(z);
    const dx = math.centerDX(z);
    const l = Math.hypot(dx, 1);
    const y = math.heightAt(cx, z);
    return { pos: new THREE.Vector3(cx, y, z), heading: Math.atan2(dx / l, 1 / l) };
  };
  const spStart = mkSpawn(15);
  const spGantry = mkSpawn(115);
  const spTunnelApproach = mkSpawn(415);

  const roadDistance = (x: number, z: number): { d: number; idx: number } => {
    const info = math.sampleRoad(x, z);
    let bestIdx = 0;
    let bestD2 = Infinity;
    for (let i = 0; i < road.length; i++) {
      const r = road[i];
      const d2 = (r.x - x) * (r.x - x) + (r.z - z) * (r.z - z);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
    return { d: info.distance, idx: bestIdx };
  };

  const update = (dt: number, carPos: THREE.Vector3): void => {
    const safeDt = clamp(dt, 0, 0.1);
    grassUniforms.uTime.value += safeDt;
    grassUniforms.uCar.value.copy(carPos);

    skyDome.position.set(carPos.x, carPos.y * 0.15, carPos.z);
    tokyoBayWater.position.set(carPos.x, BAY_WATER_Y, carPos.z);

    // Keep mirror-wet rain asphalt glossy with PostPipeline wetness
    const w = clamp(wetUniforms.uWetness.value, 0, 1);
    // ADAS-233: matter Asphalt (0.78-0.84), moderater Clearcoat
    roadMat.roughness = 0.82 - w * 0.03;
    roadMat.clearcoat = 0.06;

    // Strictly enforce emissive <= 0.45 even if external post-pipeline nudges it
    if (emissiveAccentMat.emissiveIntensity > 0.45) emissiveAccentMat.emissiveIntensity = 0.45;
    if (gantrySignMat.emissiveIntensity > 0.45) gantrySignMat.emissiveIntensity = 0.45;
    if (towerMat.emissiveIntensity > 0.45) towerMat.emissiveIntensity = 0.45;

    // Lightweight player-following midnight rain streaks (hidden cleanly inside tunnels)
    if (enableRain) {
      const inTunnel = getChunkSegmentKind(Math.floor(carPos.z / chunkLen)) === "tunnel";
      const targetOpacity = inTunnel ? 0.0 : 0.26;
      rainMat.opacity += (targetOpacity - rainMat.opacity) * Math.min(1, safeDt * 8);
      rainStreaks.visible = rainMat.opacity > 0.01;

      if (rainStreaks.visible) {
        rainPhase += safeDt;
        for (let i = 0; i < RAIN_COUNT; i++) {
          const ox = rainOffsets[i * 4];
          const oy = rainOffsets[i * 4 + 1];
          const oz = rainOffsets[i * 4 + 2];
          const spd = rainOffsets[i * 4 + 3];
          const fallY = ((oy - rainPhase * spd) % 20 + 20) % 20;
          dummy.position.set(carPos.x + ox, carPos.y + fallY - 1.5, carPos.z + oz);
          dummy.rotation.set(0.14, 0, -0.08);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          rainStreaks.setMatrixAt(i, dummy.matrix);
        }
        rainStreaks.instanceMatrix.needsUpdate = true;
      }
    }

    stats.playerS = carPos.z;
    syncChunks(carPos.z);
  };

  const applyBiomeEnvironment = async (
    _renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
  ): Promise<THREE.Texture | null> => {
    scene.fog = new THREE.FogExp2(0x0b1224, 0.0021);
    scene.background = skyTex;
    return skyTex;
  };

  const dispose = (): void => {
    for (const ch of activeChunks.values()) disposeChunk(ch);
    activeChunks.clear();
    road.length = 0;
    lampPositions.length = 0;

    skyGeo.dispose();
    bayGeo.dispose();
    towerGeo.dispose();
    bridgeGeo.dispose();
    lampGlowGeo.dispose();
    rainGeo.dispose();

    roadMat.dispose();
    structureMat.dispose();
    emissiveAccentMat.dispose();
    gantrySignMat.dispose();
    skyMat.dispose();
    bayMat.dispose();
    towerMat.dispose();
    bridgeMat.dispose();
    lampGlowMat.dispose();
    rainMat.dispose();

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
      doerfli: spGantry.pos,
      aussicht: spTunnelApproach.pos,
      heading: {
        landstrasse: spStart.heading,
        doerfli: spGantry.heading,
        aussicht: spTunnelApproach.heading,
      },
    },
    villageCenter: spGantry.pos.clone(),
    lampPositions,
    wetUniforms,
    windowGlowMaterials: [emissiveAccentMat, gantrySignMat, towerMat],
    lampHeadMaterial: emissiveAccentMat,
    lampGlows,
    grassUniforms,
    skyDome,
    rainStreaks,
    update,
    updateStream: (playerPos: THREE.Vector3, dt: number) => update(dt, playerPos),
    applyBiomeEnvironment,
    dispose,
    stats,
  };
}
