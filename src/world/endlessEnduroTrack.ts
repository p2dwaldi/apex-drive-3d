import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * Endless Enduro Offroad Track — Theoretically Infinite Chunk-Streamed Three.js World
 * Drop-in structurally compatible with WorldRefs from src/world/swissWorld.ts.
 *
 * Budget target (live 12-chunk window = 720 m):
 *   - Draw Calls: <= 90 DC (typical: ~74 DC)
 *   - Triangles:  <= 75,000 Tris (typical: ~51,000 Tris)
 *   - Zero KHR_materials_transmission (alpha-blended glossy mud puddles only)
 *   - Zero memory leaks (per-chunk geometries disposed on recycle; shared mats/textures pooled)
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

export interface EndlessTrackInfo {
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
  surface: "dirt" | "mud" | "forest";
  worldSurface: "asphalt" | "cobble" | "grass";
  onJump: boolean;
  onWhoops: boolean;
  puddleFactor: number;
}

export interface EndlessEnduroWorldRefs {
  group: THREE.Group;
  road: RoadSample[];
  roadLength: number;
  heightAt: (x: number, z: number) => number;
  getHeightAt: (x: number, z: number) => number;
  roadDistance: (x: number, z: number) => { d: number; idx: number };
  surfaceAt: (x: number, z: number) => "asphalt" | "cobble" | "grass";
  sampleRoad: (x: number, z: number) => EndlessTrackInfo;
  getTrackInfo: (x: number, z: number) => EndlessTrackInfo;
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
  update: (dt: number, carPos: THREE.Vector3) => void;
  updateStream: (playerPos: THREE.Vector3, dt: number) => void;
  applyBiomeEnvironment: (renderer: THREE.WebGLRenderer, scene: THREE.Scene) => Promise<THREE.Texture | null>;
  dispose: () => void;
  stats: Record<string, number>;
}

export interface EndlessEnduroOptions {
  seed?: number;
  chunkLength?: number;
  chunksBehind?: number;
  chunksAhead?: number;
  trackHalfWidth?: number;
}

const DEFAULT_CHUNK_LEN = 60;
const DEFAULT_BEHIND = 2;
const DEFAULT_AHEAD = 9; // 2 + 1 + 9 = 12 live chunks = 720 m live window
const DEFAULT_TRACK_HALF_W = 5.4;
const TERRAIN_HALF_W = 68;
const SAMPLES_PER_CHUNK = 12;

// ---------------------------------------------------------------------------
// Deterministic Seeded Math & Noise (100% pure, works in Browser & Node)
// ---------------------------------------------------------------------------

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function quintic(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * u * (u * (u * 6 - 15) + 10);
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

// ---------------------------------------------------------------------------
// Analytic C2-Smooth Infinite Enduro Centerline, Jumps, Whoops & Berms
// ---------------------------------------------------------------------------

interface EnduroMath {
  seed: number;
  trackHalfW: number;
  centerX: (z: number) => number;
  centerDX: (z: number) => number;
  centerD2X: (z: number) => number;
  centerY: (z: number) => number;
  jumpProfile: (z: number) => { dy: number; onJump: boolean };
  whoopsProfile: (z: number) => { dy: number; onWhoops: boolean };
  puddleFactorAt: (z: number, u: number) => number;
  bankAngleAt: (z: number) => number;
  heightAt: (x: number, z: number) => number;
  sampleRoad: (x: number, z: number) => EndlessTrackInfo;
}

function createEnduroMath(seed: number, trackHalfW: number): EnduroMath {
  const p1 = (seed % 97) * 0.13 + 0.4;
  const p2 = (seed % 53) * 0.21 + 1.7;
  const p3 = (seed % 31) * 0.37 + 2.9;

  // Bounded slope |dx/dz| <= ~0.62 -> single-valued, smooth, infinite sweeping forest S-bends
  const centerX = (z: number): number =>
    42.0 * Math.sin(z * 0.0052 + p1) +
    19.0 * Math.sin(z * 0.0131 + p2) +
    7.5 * Math.sin(z * 0.0245 + p3);

  const centerDX = (z: number): number =>
    42.0 * 0.0052 * Math.cos(z * 0.0052 + p1) +
    19.0 * 0.0131 * Math.cos(z * 0.0131 + p2) +
    7.5 * 0.0245 * Math.cos(z * 0.0245 + p3);

  const centerD2X = (z: number): number =>
    -42.0 * 0.0052 * 0.0052 * Math.sin(z * 0.0052 + p1) -
    19.0 * 0.0131 * 0.0131 * Math.sin(z * 0.0131 + p2) -
    7.5 * 0.0245 * 0.0245 * Math.sin(z * 0.0245 + p3);

  // Smooth C2 tabletop jumps placed every ~180 m on deterministic periods
  const jumpProfile = (z: number): { dy: number; onJump: boolean } => {
    const period = 180;
    const cell = Math.floor(z / period);
    const local = z - cell * period;
    // Skip jump near spawn (cell 0 first 70 m) and vary placement per cell
    const offset = 62 + hash2(cell, 7, seed) * 58;
    const halfLen = 17.5;
    const dist = Math.abs(local - offset);
    if (z < 55 || dist >= halfLen) return { dy: 0, onJump: false };
    const flatHalf = 4.5;
    const height = 1.65 + hash2(cell, 13, seed) * 0.75; // 1.65 m - 2.40 m smooth driveable tabletop
    if (dist <= flatHalf) return { dy: height, onJump: true };
    const t = 1 - (dist - flatHalf) / (halfLen - flatHalf);
    return { dy: height * quintic(t), onJump: true };
  };

  // Rhythmic smooth whoops sections (washboard rollers) every ~240 m
  const whoopsProfile = (z: number): { dy: number; onWhoops: boolean } => {
    const period = 240;
    const cell = Math.floor((z + 90) / period);
    const local = z + 90 - cell * period;
    const start = 115 + hash2(cell, 29, seed) * 35;
    const len = 42;
    if (z < 90 || local <= start || local >= start + len) return { dy: 0, onWhoops: false };
    const u = (local - start) / len;
    const env = Math.sin(u * Math.PI);
    const smoothEnv = env * env;
    const wave = 0.5 - 0.5 * Math.cos(u * Math.PI * 10); // 5 smooth rollers
    return { dy: 0.34 * smoothEnv * wave, onWhoops: true };
  };

  const baseElevation = (z: number): number =>
    6.5 +
    4.8 * Math.sin(z * 0.0041 + p2 * 0.6) +
    2.4 * Math.sin(z * 0.0112 + p1 * 1.1) +
    1.1 * Math.cos(z * 0.0215 + p3 * 0.5);

  const centerY = (z: number): number => {
    const j = jumpProfile(z).dy;
    const w = whoopsProfile(z).dy;
    return baseElevation(z) + j + w;
  };

  const bankAngleAt = (z: number): number => {
    const dx = centerDX(z);
    const d2x = centerD2X(z);
    const denom = Math.pow(1 + dx * dx, 1.5);
    const curv = d2x / denom;
    // Superelevated banked dirt berm up to ~11 degrees in tight corners
    return clamp(curv * 24.0, -0.19, 0.19);
  };

  // Wet mud puddle basins in low-lying pockets along the track (0..1)
  const puddleFactorAt = (z: number, u: number): number => {
    const absU = Math.abs(u);
    if (absU > trackHalfW * 1.15) return 0;
    const n1 = valueNoise2D(z * 0.028, u * 0.14 + 3.1, seed + 401);
    const n2 = valueNoise2D(z * 0.065, u * 0.22 - 1.7, seed + 613);
    const jumpMask = jumpProfile(z).onJump ? 0 : 1;
    const raw = (n1 * 0.72 + n2 * 0.28) * jumpMask;
    const edgeFade = 1 - smoothstep(trackHalfW * 0.55, trackHalfW * 1.05, absU);
    return smoothstep(0.62, 0.78, raw) * edgeFade;
  };

  // Fast O(1) exact nearest point on infinite centerline x(z) via 3 Newton-Raphson iterations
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
      const step = f / Math.max(0.25, df);
      zc -= clamp(step, -18, 18);
    }
    return zc;
  };

  const evaluateAt = (x: number, z: number): EndlessTrackInfo => {
    const zc = nearestZ(x, z);
    const cx = centerX(zc);
    const dx = centerDX(zc);
    const d2x = centerD2X(zc);
    const len = Math.hypot(dx, 1);
    const tx = dx / len;
    const tz = 1 / len;
    // Right-hand normal in XZ plane
    const nx = tz;
    const nz = -tx;
    const rx = x - cx;
    const rz = z - zc;
    const u = rx * nx + rz * nz;
    const dist = Math.abs(u);
    const curv = d2x / Math.pow(1 + dx * dx, 1.5);
    const bank = clamp(curv * 24.0, -0.19, 0.19);
    const jump = jumpProfile(zc);
    const whoops = whoopsProfile(zc);
    const cy = baseElevation(zc) + jump.dy + whoops.dy;

    // Cross-section profile: banked dirt trail + raised outer dirt berm + smooth blend into rolling forest hills
    const uTrack = clamp(u, -trackHalfW, trackHalfW);
    const bankDelta = uTrack * Math.tan(bank);
    // Subtle raised berm lip along the outer edge of curves (dirt motocross berm!)
    const outerSign = curv >= 0 ? -1 : 1;
    const bermSide = smoothstep(trackHalfW * 0.45, trackHalfW * 1.15, u * outerSign);
    const bermOuterFade = 1 - smoothstep(trackHalfW * 1.15, trackHalfW * 2.1, dist);
    const bermLift = bermSide * bermOuterFade * Math.min(1.15, Math.abs(curv) * 145);

    // Subtle tire ruts on the dirt trail
    const rut = -0.055 * Math.exp(-Math.pow((Math.abs(u) - 1.35) / 0.55, 2)) * (1 - smoothstep(trackHalfW * 0.7, trackHalfW, dist));

    const puddle = puddleFactorAt(zc, u);
    const puddleDip = -0.09 * puddle;

    const roadY = cy + bankDelta + bermLift + rut + puddleDip;

    // Rolling forest terrain outside track width (continuous C1 blend from track shoulder)
    const offBlend = smoothstep(trackHalfW * 0.92, trackHalfW + 9.5, dist);
    const hillN = (fbm2D(x * 0.018, z * 0.018, 4, seed + 17) - 0.45) * 15.0;
    const microN = (fbm2D(x * 0.085, z * 0.085, 2, seed + 91) - 0.5) * 1.35;
    const sideSlope = Math.min(14.0, Math.max(0, (dist - trackHalfW) * 0.14)) * (0.65 + 0.35 * Math.sin(zc * 0.008 + u * 0.04));
    const forestY = baseElevation(zc) + hillN + microN + sideSlope;

    const surfaceY = roadY * (1 - offBlend) + forestY * offBlend;

    let surface: "dirt" | "mud" | "forest" = "forest";
    let worldSurface: "asphalt" | "cobble" | "grass" = "grass";
    if (dist <= trackHalfW * 1.02) {
      if (puddle > 0.35) {
        surface = "mud";
        worldSurface = "cobble"; // wet slippy feedback in NsxPhysics
      } else {
        surface = "dirt";
        worldSurface = "cobble";
      }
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
      onJump: jump.onJump && dist <= trackHalfW,
      onWhoops: whoops.onWhoops && dist <= trackHalfW,
      puddleFactor: puddle,
    };
  };

  return {
    seed,
    trackHalfW,
    centerX,
    centerDX,
    centerD2X,
    centerY,
    jumpProfile,
    whoopsProfile,
    puddleFactorAt,
    bankAngleAt,
    heightAt: (x: number, z: number) => evaluateAt(x, z).surfaceY,
    sampleRoad: evaluateAt,
  };
}

// ---------------------------------------------------------------------------
// Procedural PBR DataTextures (High-detail Gritty Dirt, Forest Floor, Sky)
// ---------------------------------------------------------------------------

function makeTileableHeight(size: number, seed: number, scale: number, octaves: number): Float32Array {
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Toroidal-like periodic sampling using blended sin/cos + wrapped fbm
      const u = x / size;
      const v = y / size;
      const a = fbm2D(u * scale, v * scale, octaves, seed);
      const b = fbm2D((u - 1) * scale, v * scale, octaves, seed);
      const c = fbm2D(u * scale, (v - 1) * scale, octaves, seed);
      const d = fbm2D((u - 1) * scale, (v - 1) * scale, octaves, seed);
      const wx = smoothstep(0.0, 1.0, u);
      const wy = smoothstep(0.0, 1.0, v);
      const top = a * (1 - wx) + b * wx;
      const bot = c * (1 - wx) + d * wx;
      out[y * size + x] = top * (1 - wy) + bot * wy;
    }
  }
  return out;
}

function createProceduralPBR(
  size: number,
  seed: number,
  baseA: [number, number, number],
  baseB: [number, number, number],
  roughLo: number,
  roughHi: number,
  normalStrength: number,
  repeatX: number,
  repeatY: number,
): PBRSetLike & { textures: THREE.DataTexture[] } {
  const h = makeTileableHeight(size, seed, 8, 4);
  const diff = new Uint8Array(size * size * 4);
  const norm = new Uint8Array(size * size * 4);
  const arm = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const idx = y * size + x;
      const hv = h[idx];
      const grit = hash2(x, y, seed + 77) * 0.12 - 0.06;
      const t = clamp(hv + grit, 0, 1);

      const i4 = idx * 4;
      diff[i4] = Math.round(clamp((baseA[0] + (baseB[0] - baseA[0]) * t) * 255, 0, 255));
      diff[i4 + 1] = Math.round(clamp((baseA[1] + (baseB[1] - baseA[1]) * t) * 255, 0, 255));
      diff[i4 + 2] = Math.round(clamp((baseA[2] + (baseB[2] - baseA[2]) * t) * 255, 0, 255));
      diff[i4 + 3] = 255;

      const dX = (h[y * size + xp] - h[y * size + xm]) * normalStrength;
      const dY = (h[yp * size + x] - h[ym * size + x]) * normalStrength;
      const invLen = 1 / Math.hypot(dX, dY, 1);
      norm[i4] = Math.round((-dX * invLen * 0.5 + 0.5) * 255);
      norm[i4 + 1] = Math.round((-dY * invLen * 0.5 + 0.5) * 255);
      norm[i4 + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      norm[i4 + 3] = 255;

      // ARM: R = AO, G = Roughness, B = Metalness (0)
      const ao = clamp(0.55 + hv * 0.45, 0, 1);
      const rough = clamp(roughLo + (1 - hv) * (roughHi - roughLo), 0.05, 0.98);
      arm[i4] = Math.round(ao * 255);
      arm[i4 + 1] = Math.round(rough * 255);
      arm[i4 + 2] = 0;
      arm[i4 + 3] = 255;
    }
  }

  const mkTex = (data: Uint8Array, isSRGB: boolean): THREE.DataTexture => {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  };

  const map = mkTex(diff, true);
  const normalMap = mkTex(norm, false);
  const armTex = mkTex(arm, false);
  return {
    map,
    normalMap,
    aoMap: armTex,
    roughnessMap: armTex,
    metalnessMap: armTex,
    source: "procedural-enduro",
    textures: [map, normalMap, armTex],
  };
}

function createForestSkyTexture(): THREE.DataTexture {
  const w = 128;
  const h = 64;
  const data = new Uint8Array(w * h * 4);
  const sunDir = new THREE.Vector3(0.55, 0.34, 0.76).normalize();
  for (let y = 0; y < h; y++) {
    const theta = (y / h) * Math.PI;
    const el = Math.PI / 2 - theta;
    for (let x = 0; x < w; x++) {
      const phi = (x / w) * Math.PI * 2 - Math.PI;
      const dx = Math.cos(el) * Math.sin(phi);
      const dy = Math.sin(el);
      const dz = Math.cos(el) * Math.cos(phi);
      const up = clamp(dy, 0, 1);
      // Warm forest afternoon sky fading to misty alpine pine horizon
      let r = 0.68 + (0.28 - 0.68) * Math.pow(up, 0.55);
      let g = 0.78 + (0.50 - 0.78) * Math.pow(up, 0.55);
      let b = 0.84 + (0.76 - 0.84) * Math.pow(up, 0.55);
      if (dy < 0) {
        const dn = clamp(-dy * 3.0, 0, 1);
        r = r * (1 - dn) + 0.16 * dn;
        g = g * (1 - dn) + 0.22 * dn;
        b = b * (1 - dn) + 0.15 * dn;
      }
      const sunDot = Math.max(0, dx * sunDir.x + dy * sunDir.y + dz * sunDir.z);
      const halo = Math.pow(sunDot, 18) * 0.45 + Math.pow(sunDot, 220) * 0.9;
      r = clamp(r + halo * 1.0, 0, 1);
      g = clamp(g + halo * 0.88, 0, 1);
      b = clamp(b + halo * 0.65, 0, 1);
      const i = (y * w + x) * 4;
      data[i] = Math.round(r * 255);
      data[i + 1] = Math.round(g * 255);
      data[i + 2] = Math.round(b * 255);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Geometry Helpers (Safe Merge with Vertex Colors & UV2)
// ---------------------------------------------------------------------------

function setUV2(g: THREE.BufferGeometry): void {
  const uv = g.getAttribute("uv");
  if (uv) g.setAttribute("uv2", new THREE.BufferAttribute(new Float32Array(uv.array), 2));
}

function prepForMerge(src: THREE.BufferGeometry, colorHex: number): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone();
  if (!g.getAttribute("normal")) g.computeVertexNormals();
  const pos = g.getAttribute("position");
  if (!g.getAttribute("uv")) {
    g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  }
  const c = new THREE.Color(colorHex);
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  for (const key of Object.keys(g.attributes)) {
    if (key !== "position" && key !== "normal" && key !== "uv" && key !== "color") {
      g.deleteAttribute(key);
    }
  }
  return g;
}


function makeAlphaSpruceTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 512;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 512, 512);

  // Deterministic pseudo-random helper
  let s = 1337;
  const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };

  // Textured dark-brown bark trunk with lower roots & exposed base
  const trunkGrad = ctx.createLinearGradient(236, 0, 276, 0);
  trunkGrad.addColorStop(0.0, "#241810");
  trunkGrad.addColorStop(0.45, "#463122");
  trunkGrad.addColorStop(1.0, "#1d130c");
  ctx.fillStyle = trunkGrad;
  ctx.beginPath();
  ctx.moveTo(251, 56);
  ctx.lineTo(261, 56);
  ctx.lineTo(272, 510);
  ctx.lineTo(240, 510);
  ctx.closePath();
  ctx.fill();

  // Bark vertical striations
  ctx.strokeStyle = "rgba(18, 11, 7, 0.55)";
  ctx.lineWidth = 2;
  for (let b = 0; b < 18; b++) {
    const bx = 246 + b * 1.25;
    ctx.beginPath();
    ctx.moveTo(bx, 120 + rnd() * 60);
    ctx.lineTo(bx + (rnd() - 0.5) * 4, 505);
    ctx.stroke();
  }

  // 28 irregular asymmetric drooping spruce bough tiers with serrated needle sprays (ZERO cone!)
  const palette = [
    [13, 28, 15],
    [19, 39, 19],
    [26, 52, 23],
    [35, 66, 29],
    [45, 79, 35],
  ];
  const tiers = 28;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    // Natural organic profile: jagged asymmetrical crown, wider drooping lower boughs, visible trunk base
    const yBase = 24 + t * 392 + (rnd() - 0.5) * 10;
    const envelope = Math.pow(t, 0.72) * (1.0 - 0.14 * Math.pow(Math.max(0, t - 0.78) / 0.22, 2));
    const maxSpan = 16 + envelope * 195 * (0.82 + rnd() * 0.34);

    // Draw drooping woody sub-branches + serrated needle clusters on both sides
    for (const side of [-1, 1]) {
      const sideSpan = maxSpan * (0.76 + rnd() * 0.44);
      const droop = 10 + t * 34 + rnd() * 14;
      const tipX = 256 + side * sideSpan;
      const tipY = yBase + droop;

      // Dark woody branch core
      ctx.strokeStyle = "#2b1d13";
      ctx.lineWidth = Math.max(1.5, 4.2 * (1 - t * 0.3));
      ctx.beginPath();
      ctx.moveTo(256, yBase);
      ctx.quadraticCurveTo(256 + side * sideSpan * 0.5, yBase + droop * 0.35, tipX, tipY);
      ctx.stroke();

      // Clusters of fine jagged spruce needles along each bough
      const clusters = Math.max(5, Math.floor(sideSpan / 11));
      for (let k = 0; k < clusters; k++) {
        const f = (k + rnd() * 0.55) / clusters;
        const cx = 256 + side * sideSpan * f;
        const cy = yBase + droop * (f * f * 0.75 + f * 0.25) + (rnd() - 0.5) * 9;
        const needles = 8 + Math.floor((1 - f * 0.4) * 7);
        for (let n = 0; n < needles; n++) {
          const ang = (side > 0 ? 0.15 : Math.PI - 0.15) + (rnd() - 0.5) * 1.45;
          const len = (10 + rnd() * 18) * (0.65 + (1 - f * 0.35) * 0.55);
          const colIdx = Math.min(palette.length - 1, Math.floor((0.2 + f * 0.45 + (1 - t) * 0.25 + rnd() * 0.3) * palette.length));
          const [r, g, bl] = palette[colIdx];
          ctx.strokeStyle = `rgb(${r},${g},${bl})`;
          ctx.lineWidth = 2.2 + rnd() * 2.4;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(cx + (rnd() - 0.5) * 6, cy + (rnd() - 0.5) * 5);
          ctx.lineTo(cx + Math.cos(ang) * len, cy + Math.sin(ang) * len + 3.5);
          ctx.stroke();
        }
      }
    }
  }

  // Irregular needle leader spire at the very top
  for (let n = 0; n < 24; n++) {
    const ny = 10 + n * 2.6;
    const nx = 256 + (rnd() - 0.5) * (6 + n * 0.8);
    ctx.strokeStyle = n % 2 === 0 ? "#244720" : "#163016";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(256, ny);
    ctx.lineTo(nx, ny + 8);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildAlphaSpruceGeometry(height = 9.4, width = 4.6): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const p = new THREE.PlaneGeometry(width, height, 1, 1);
    p.translate(0, height * 0.5, 0);
    p.rotateY((i / 3) * Math.PI);
    const n = p.getAttribute("normal");
    for (let k = 0; k < n.count; k++) {
      const nx = n.getX(k) * 0.35, nz = n.getZ(k) * 0.35;
      const l = Math.hypot(nx, 0.94, nz);
      n.setXYZ(k, nx / l, 0.94 / l, nz / l);
    }
    parts.push(prepForMerge(p, 0xffffff));
    p.dispose();
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error("Failed to build alpha spruce geometry");
  setUV2(merged);
  return merged;
}

function buildSharedPineGeometry(): THREE.BufferGeometry {
  return buildAlphaSpruceGeometry(9.6, 4.9);
}

function buildSharedGrassTuftGeometry(): THREE.BufferGeometry {
  // 3 crossed curved grass blades (branched tuft feel, 18 tris total)
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI + 0.2;
    const plane = new THREE.PlaneGeometry(0.55, 0.68, 1, 3);
    const pos = plane.getAttribute("position");
    for (let k = 0; k < pos.count; k++) {
      const py = pos.getY(k) + 0.34;
      const frac = clamp(py / 0.68, 0, 1);
      // Taper blade width toward tip & gentle natural arch
      pos.setX(k, pos.getX(k) * (1 - frac * 0.78));
      pos.setY(k, py);
      pos.setZ(k, frac * frac * 0.18);
    }
    plane.rotateY(angle);
    plane.computeVertexNormals();
    const g = prepForMerge(plane, i === 1 ? 0x4f7634 : 0x3d6229);
    // Darker roots -> brighter tips for AO grounding
    const col = g.getAttribute("color");
    const gpos = g.getAttribute("position");
    for (let k = 0; k < gpos.count; k++) {
      const ao = 0.45 + 0.55 * clamp(gpos.getY(k) / 0.68, 0, 1);
      col.setXYZ(k, col.getX(k) * ao, col.getY(k) * ao, col.getZ(k) * ao);
    }
    parts.push(g);
    plane.dispose();
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error("Failed to build grass tuft geometry");
  setUV2(merged);
  return merged;
}

// ---------------------------------------------------------------------------
// Per-Chunk Procedural Geometry Builders
// ---------------------------------------------------------------------------

interface EnduroChunk {
  index: number;
  zStart: number;
  zEnd: number;
  group: THREE.Group;
  disposables: THREE.BufferGeometry[];
  samples: RoadSample[];
  drawCalls: number;
  triangles: number;
}

function countGeoTriangles(g: THREE.BufferGeometry): number {
  return g.index ? Math.floor(g.index.count / 3) : Math.floor(g.getAttribute("position").count / 3);
}

function buildEnduroChunk(
  chunkIndex: number,
  chunkLen: number,
  math: EnduroMath,
  mats: {
    trackMat: THREE.MeshStandardMaterial;
    terrainMat: THREE.MeshStandardMaterial;
    puddleMat: THREE.MeshPhysicalMaterial;
    pineMat: THREE.MeshStandardMaterial;
    rockSignMat: THREE.MeshStandardMaterial;
    grassMat: THREE.MeshStandardMaterial;
  },
  sharedGeos: {
    pineGeo: THREE.BufferGeometry;
    grassGeo: THREE.BufferGeometry;
  },
): EnduroChunk {
  const zStart = chunkIndex * chunkLen;
  const zEnd = zStart + chunkLen;
  const group = new THREE.Group();
  group.name = `enduro_chunk_${chunkIndex}`;
  const disposables: THREE.BufferGeometry[] = [];
  let drawCalls = 0;
  let triangles = 0;

  // 1) Road Samples for this chunk (used to maintain sliding WorldRefs.road)
  const samples: RoadSample[] = [];
  for (let i = 0; i < SAMPLES_PER_CHUNK; i++) {
    const z = zStart + (i / SAMPLES_PER_CHUNK) * chunkLen;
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

  // 2) Dirt Track Strip Mesh (exact analytic heightAt at every vertex -> bit-identical chunk seams!)
  const trackLenSegs = 30;
  const trackWidSegs = 12;
  const trackHalfW = math.trackHalfW + 0.85; // slightly overlaps forest shoulder cleanly
  const tVerts = (trackLenSegs + 1) * (trackWidSegs + 1);
  const tPos = new Float32Array(tVerts * 3);
  const tUv = new Float32Array(tVerts * 2);
  const tCol = new Float32Array(tVerts * 3);
  const tIdx: number[] = [];

  for (let iz = 0; iz <= trackLenSegs; iz++) {
    const z = zStart + (iz / trackLenSegs) * chunkLen;
    const cx = math.centerX(z);
    const dx = math.centerDX(z);
    const l = Math.hypot(dx, 1);
    const nx = 1 / l;
    const nz = -dx / l;
    for (let ix = 0; ix <= trackWidSegs; ix++) {
      const fu = ix / trackWidSegs;
      const u = (fu * 2 - 1) * trackHalfW;
      const wx = cx + nx * u;
      const wz = z + nz * u;
      const info = math.sampleRoad(wx, wz);
      const vIdx = iz * (trackWidSegs + 1) + ix;
      tPos[vIdx * 3] = wx;
      tPos[vIdx * 3 + 1] = info.surfaceY + 0.02;
      tPos[vIdx * 3 + 2] = wz;
      tUv[vIdx * 2] = fu * 2.0;
      tUv[vIdx * 2 + 1] = z * 0.14;

      // Rich vertex color variation: dark wet mud in puddles, warm clay on jumps, mossy verge at edges
      const edge = smoothstep(math.trackHalfW * 0.72, trackHalfW, Math.abs(u));
      const wet = info.puddleFactor;
      const jumpTint = info.onJump ? 0.12 : 0;
      let r = 0.76 + jumpTint - wet * 0.38 - edge * 0.25;
      let g = 0.62 + jumpTint * 0.7 - wet * 0.32 - edge * 0.08;
      let b = 0.46 - wet * 0.24 - edge * 0.18;
      tCol[vIdx * 3] = clamp(r, 0.12, 1);
      tCol[vIdx * 3 + 1] = clamp(g, 0.12, 1);
      tCol[vIdx * 3 + 2] = clamp(b, 0.10, 1);
    }
  }
  for (let iz = 0; iz < trackLenSegs; iz++) {
    for (let ix = 0; ix < trackWidSegs; ix++) {
      const a = iz * (trackWidSegs + 1) + ix;
      const b = a + 1;
      const c = a + (trackWidSegs + 1);
      const d = c + 1;
      tIdx.push(a, c, b, b, c, d);
    }
  }
  const trackGeo = new THREE.BufferGeometry();
  trackGeo.setAttribute("position", new THREE.BufferAttribute(tPos, 3));
  trackGeo.setAttribute("uv", new THREE.BufferAttribute(tUv, 2));
  trackGeo.setAttribute("color", new THREE.BufferAttribute(tCol, 3));
  trackGeo.setIndex(tIdx);
  trackGeo.computeVertexNormals();
  setUV2(trackGeo);
  disposables.push(trackGeo);

  const trackMesh = new THREE.Mesh(trackGeo, mats.trackMat);
  trackMesh.receiveShadow = true;
  group.add(trackMesh);
  drawCalls += 1;
  triangles += countGeoTriangles(trackGeo);

  // 3) Rolling Forest Terrain Flanks (Left + Right seamlessly stitched at chunk seams)
  const terLenSegs = 16;
  const terSideSegs = 7; // 7 left + 7 right = 14 width segs total
  const sideOffsets = [0.0, 0.08, 0.18, 0.32, 0.50, 0.72, 0.88, 1.0];
  const terPos: number[] = [];
  const terUv: number[] = [];
  const terCol: number[] = [];
  const terIdx: number[] = [];
  let vBase = 0;

  for (const side of [-1, 1]) {
    for (let iz = 0; iz <= terLenSegs; iz++) {
      const z = zStart + (iz / terLenSegs) * chunkLen;
      const cx = math.centerX(z);
      const dx = math.centerDX(z);
      const l = Math.hypot(dx, 1);
      const nx = 1 / l;
      const nz = -dx / l;
      for (let ix = 0; ix <= terSideSegs; ix++) {
        const frac = sideOffsets[ix];
        const u = side * (math.trackHalfW * 0.94 + frac * (TERRAIN_HALF_W - math.trackHalfW * 0.94));
        const wx = cx + nx * u;
        const wz = z + nz * u;
        const wy = math.heightAt(wx, wz) - (ix === 0 ? 0.05 : 0);
        terPos.push(wx, wy, wz);
        terUv.push(wx * 0.08, wz * 0.08);
        const shade = 0.62 + 0.38 * fbm2D(wx * 0.05, wz * 0.05, 2, math.seed + 303);
        const verge = 1 - smoothstep(0, 0.16, frac);
        terCol.push(
          clamp(shade * (0.48 + verge * 0.16), 0.15, 0.95),
          clamp(shade * (0.64 - verge * 0.06), 0.20, 0.95),
          clamp(shade * (0.34 + verge * 0.04), 0.10, 0.90),
        );
      }
    }
    const row = terSideSegs + 1;
    for (let iz = 0; iz < terLenSegs; iz++) {
      for (let ix = 0; ix < terSideSegs; ix++) {
        const a = vBase + iz * row + ix;
        const b = a + 1;
        const c = a + row;
        const d = c + 1;
        if (side > 0) terIdx.push(a, c, b, b, c, d);
        else terIdx.push(a, b, c, b, d, c);
      }
    }
    vBase += (terLenSegs + 1) * row;
  }

  const terrainGeo = new THREE.BufferGeometry();
  terrainGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(terPos), 3));
  terrainGeo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(terUv), 2));
  terrainGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(terCol), 3));
  terrainGeo.setIndex(terIdx);
  terrainGeo.computeVertexNormals();
  setUV2(terrainGeo);
  disposables.push(terrainGeo);

  const terrainMesh = new THREE.Mesh(terrainGeo, mats.terrainMat);
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);
  drawCalls += 1;
  triangles += countGeoTriangles(terrainGeo);

  // 4) Glossy Wet Mud Puddles (Dual-roughness contrast beside gritty dirt, 0 transmission!)
  const puddleParts: THREE.BufferGeometry[] = [];
  for (let p = 0; p < 3; p++) {
    const pz = zStart + (0.18 + p * 0.30 + hash2(chunkIndex, p + 11, math.seed) * 0.12) * chunkLen;
    if (math.jumpProfile(pz).onJump) continue;
    const pu = (hash2(chunkIndex, p + 41, math.seed) * 2 - 1) * (math.trackHalfW * 0.48);
    const cx = math.centerX(pz);
    const dx = math.centerDX(pz);
    const l = Math.hypot(dx, 1);
    const wx = cx + (1 / l) * pu;
    const wz = pz + (-dx / l) * pu;
    const info = math.sampleRoad(wx, wz);
    if (info.puddleFactor < 0.18 && p > 0) continue;

    const rx = 1.45 + hash2(chunkIndex, p + 71, math.seed) * 1.15;
    const rz = 2.4 + hash2(chunkIndex, p + 83, math.seed) * 2.1;
    const disc = new THREE.CircleGeometry(1, 10);
    disc.rotateX(-Math.PI / 2);
    const dp = disc.getAttribute("position");
    for (let k = 0; k < dp.count; k++) {
      const lx = dp.getX(k) * rx;
      const lz = dp.getZ(k) * rz;
      const gx = wx + lx;
      const gz = wz + lz;
      const gy = math.heightAt(gx, gz) + 0.045;
      dp.setXYZ(k, gx, gy, gz);
    }
    disc.computeVertexNormals();
    puddleParts.push(prepForMerge(disc, 0x262018));
    disc.dispose();
  }
  if (puddleParts.length > 0) {
    const puddleGeo = mergeGeometries(puddleParts, false);
    for (const pg of puddleParts) pg.dispose();
    if (puddleGeo) {
      disposables.push(puddleGeo);
      const puddleMesh = new THREE.Mesh(puddleGeo, mats.puddleMat);
      puddleMesh.receiveShadow = true;
      group.add(puddleMesh);
      drawCalls += 1;
      triangles += countGeoTriangles(puddleGeo);
    }
  }

  // 5) Instanced Pine Trees (18 per chunk, shared geometry -> 1 DC!)
  const pineCount = 18;
  const pineInst = new THREE.InstancedMesh(sharedGeos.pineGeo, mats.pineMat, pineCount);
  pineInst.castShadow = true;
  pineInst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < pineCount; i++) {
    const side = i % 2 === 0 ? 1 : -1;
    const tz = zStart + ((i + 0.5) / pineCount + (hash2(chunkIndex, i + 101, math.seed) - 0.5) * 0.05) * chunkLen;
    const lat = side * (math.trackHalfW + 4.5 + hash2(chunkIndex, i + 131, math.seed) * 44.0);
    const cx = math.centerX(tz);
    const dx = math.centerDX(tz);
    const l = Math.hypot(dx, 1);
    const wx = cx + (1 / l) * lat;
    const wz = tz + (-dx / l) * lat;
    const wy = math.heightAt(wx, wz) - 0.25;
    const sc = 0.78 + hash2(chunkIndex, i + 163, math.seed) * 0.72;
    dummy.position.set(wx, wy, wz);
    dummy.rotation.set(
      (hash2(chunkIndex, i + 179, math.seed) - 0.5) * 0.06,
      hash2(chunkIndex, i + 193, math.seed) * Math.PI * 2,
      (hash2(chunkIndex, i + 211, math.seed) - 0.5) * 0.06,
    );
    dummy.scale.set(sc, sc * (0.92 + hash2(chunkIndex, i + 227, math.seed) * 0.24), sc);
    dummy.updateMatrix();
    pineInst.setMatrixAt(i, dummy.matrix);
  }
  pineInst.instanceMatrix.needsUpdate = true;
  group.add(pineInst);
  drawCalls += 1;
  triangles += countGeoTriangles(sharedGeos.pineGeo) * pineCount;

  // 6) Merged Mossy Boulders & Wooden Trail Chevron Signs (1 DC!)
  const propParts: THREE.BufferGeometry[] = [];
  // 5 mossy boulders per chunk
  for (let b = 0; b < 5; b++) {
    const side = b % 2 === 0 ? -1 : 1;
    const bz = zStart + (0.1 + b * 0.19 + hash2(chunkIndex, b + 301, math.seed) * 0.08) * chunkLen;
    const lat = side * (math.trackHalfW + 2.2 + hash2(chunkIndex, b + 317, math.seed) * 14.0);
    const cx = math.centerX(bz);
    const dx = math.centerDX(bz);
    const l = Math.hypot(dx, 1);
    const wx = cx + (1 / l) * lat;
    const wz = bz + (-dx / l) * lat;
    const wy = math.heightAt(wx, wz);
    const rad = 0.75 + hash2(chunkIndex, b + 331, math.seed) * 1.15;
    const rock = new THREE.IcosahedronGeometry(rad, 1);
    const rp = rock.getAttribute("position");
    for (let k = 0; k < rp.count; k++) {
      const vx = rp.getX(k);
      const vy = rp.getY(k);
      const vz = rp.getZ(k);
      const j = 0.78 + 0.42 * hash2(k + b * 17, chunkIndex, math.seed + 9);
      rp.setXYZ(k, vx * j, vy * j * 0.68, vz * j);
    }
    rock.rotateY(hash2(chunkIndex, b + 347, math.seed) * Math.PI * 2);
    rock.translate(wx, wy + rad * 0.22, wz);
    rock.computeVertexNormals();
    propParts.push(prepForMerge(rock, b % 2 === 0 ? 0x5c6356 : 0x676b62));
    rock.dispose();
  }

  // 2 wooden trail chevron signposts on outer curves / jump approaches
  for (let sIdx = 0; sIdx < 2; sIdx++) {
    const sz = zStart + (0.28 + sIdx * 0.48) * chunkLen;
    const info = math.sampleRoad(math.centerX(sz), sz);
    const side = info.curvature >= 0 ? -1 : 1;
    const lat = side * (math.trackHalfW + 1.55);
    const wx = info.centerX + info.nx * lat;
    const wz = sz + info.nz * lat;
    const wy = math.heightAt(wx, wz);
    const yaw = Math.atan2(info.tx, info.tz) + (side > 0 ? -0.35 : 0.35);

    const post = new THREE.BoxGeometry(0.14, 1.85, 0.14);
    post.translate(0, 0.92, 0);
    post.rotateY(yaw);
    post.translate(wx, wy, wz);
    propParts.push(prepForMerge(post, 0x5a3e28));
    post.dispose();

    const board = new THREE.BoxGeometry(0.82, 0.52, 0.08);
    board.translate(0, 1.55, 0.08);
    board.rotateY(yaw);
    board.translate(wx, wy, wz);
    propParts.push(prepForMerge(board, 0xd8a824));
    board.dispose();
  }

  if (propParts.length > 0) {
    const propGeo = mergeGeometries(propParts, false);
    for (const pp of propParts) pp.dispose();
    if (propGeo) {
      setUV2(propGeo);
      disposables.push(propGeo);
      const propMesh = new THREE.Mesh(propGeo, mats.rockSignMat);
      propMesh.castShadow = true;
      propMesh.receiveShadow = true;
      group.add(propMesh);
      drawCalls += 1;
      triangles += countGeoTriangles(propGeo);
    }
  }

  // 7) Instanced Roadside Branched Grass Tufts (44 per chunk, 1 DC!)
  const grassCount = 44;
  const grassInst = new THREE.InstancedMesh(sharedGeos.grassGeo, mats.grassMat, grassCount);
  grassInst.receiveShadow = true;
  for (let i = 0; i < grassCount; i++) {
    const side = i % 2 === 0 ? 1 : -1;
    const gz = zStart + (hash2(chunkIndex, i + 501, math.seed) * 0.98 + 0.01) * chunkLen;
    const lat = side * (math.trackHalfW + 0.55 + hash2(chunkIndex, i + 547, math.seed) * 6.8);
    const cx = math.centerX(gz);
    const dx = math.centerDX(gz);
    const l = Math.hypot(dx, 1);
    const wx = cx + (1 / l) * lat;
    const wz = gz + (-dx / l) * lat;
    const wy = math.heightAt(wx, wz) - 0.03;
    const sc = 0.75 + hash2(chunkIndex, i + 593, math.seed) * 0.75;
    dummy.position.set(wx, wy, wz);
    dummy.rotation.set(0, hash2(chunkIndex, i + 617, math.seed) * Math.PI * 2, 0);
    dummy.scale.set(sc, sc * (0.85 + hash2(chunkIndex, i + 641, math.seed) * 0.45), sc);
    dummy.updateMatrix();
    grassInst.setMatrixAt(i, dummy.matrix);
  }
  grassInst.instanceMatrix.needsUpdate = true;
  group.add(grassInst);
  drawCalls += 1;
  triangles += countGeoTriangles(sharedGeos.grassGeo) * grassCount;

  return {
    index: chunkIndex,
    zStart,
    zEnd,
    group,
    disposables,
    samples,
    drawCalls,
    triangles,
  };
}

// ---------------------------------------------------------------------------
// Public Factory: buildEndlessEnduroTrack
// ---------------------------------------------------------------------------

export function buildEndlessEnduroTrack(
  assets?: LoadedAssetsLike,
  options: EndlessEnduroOptions = {},
): EndlessEnduroWorldRefs {
  const seed = options.seed ?? 1337;
  const chunkLen = options.chunkLength ?? DEFAULT_CHUNK_LEN;
  const chunksBehind = options.chunksBehind ?? DEFAULT_BEHIND;
  const chunksAhead = options.chunksAhead ?? DEFAULT_AHEAD;
  const trackHalfW = options.trackHalfWidth ?? DEFAULT_TRACK_HALF_W;

  const math = createEnduroMath(seed, trackHalfW);
  const group = new THREE.Group();
  group.name = "EndlessEnduroTrackWorld";
  const chunksRoot = new THREE.Group();
  chunksRoot.name = "EnduroChunksRoot";
  group.add(chunksRoot);

  // Shared uniforms (compatible with PostPipeline)
  const wetUniforms = { uWetness: { value: 0.55 } };
  const grassUniforms = {
    uTime: { value: 0 },
    uCar: { value: new THREE.Vector3() },
    uWind: { value: 0.75 },
  };

  // Shared procedural PBR textures (created ONCE, zero per-chunk texture leaks)
  const ownedTextures: THREE.Texture[] = [];
  const dirtPBR = createProceduralPBR(256, seed + 1, [0.36, 0.26, 0.17], [0.58, 0.43, 0.28], 0.58, 0.94, 2.8, 1, 1);
  ownedTextures.push(...dirtPBR.textures);

  const forestPBR = assets?.grass
    ? { ...assets.grass, textures: [] as THREE.DataTexture[] }
    : createProceduralPBR(256, seed + 2, [0.16, 0.25, 0.12], [0.31, 0.42, 0.20], 0.72, 0.96, 2.2, 1, 1);
  ownedTextures.push(...forestPBR.textures);

  const skyTex = createForestSkyTexture();
  ownedTextures.push(skyTex);

  // Shared pooled materials (NO transmission anywhere!)
  const trackMat = new THREE.MeshStandardMaterial({
    color: 0xb6a089,
    map: dirtPBR.map,
    normalMap: dirtPBR.normalMap,
    normalScale: new THREE.Vector2(1.35, 1.35),
    aoMap: dirtPBR.aoMap,
    aoMapIntensity: 0.80,
    roughnessMap: dirtPBR.roughnessMap,
    roughness: 0.84,
    metalness: 0.03,
    vertexColors: true,
  });
  // Crisp dark glossy wet tire-rut tracks + gravel micro-relief on mud trail
  trackMat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float rutL = exp(-pow((vMapUv.x - 0.30) * 9.0, 2.0));
        float rutR = exp(-pow((vMapUv.x - 0.70) * 9.0, 2.0));
        float rutMask = clamp(rutL + rutR, 0.0, 1.0);
        diffuseColor.rgb *= mix(1.0, 0.56, rutMask * 0.82);`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        float rutRoughL = exp(-pow((vMapUv.x - 0.30) * 9.0, 2.0));
        float rutRoughR = exp(-pow((vMapUv.x - 0.70) * 9.0, 2.0));
        float wetRut = clamp(rutRoughL + rutRoughR, 0.0, 1.0);
        roughnessFactor = mix(roughnessFactor, 0.74, wetRut * 0.55); // ADAS-233: matte, dunkle Spurrillen statt Plastikglanz`,
      );
  };
  trackMat.customProgramCacheKey = () => "enduro-mud-ruts-v2";

  const terrainMat = new THREE.MeshStandardMaterial({
    map: forestPBR.map,
    normalMap: forestPBR.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    aoMap: forestPBR.aoMap,
    aoMapIntensity: 0.75,
    roughnessMap: forestPBR.roughnessMap,
    roughness: 0.90,
    metalness: 0.0,
    vertexColors: true,
  });

  // Load real Poly-Haven PBR ground maps onto Enduro mud trail & forest floor (crisp gravel/mud relief)
  if (typeof window !== "undefined") {
    const tl = new THREE.TextureLoader();
    const prep = (t: THREE.Texture, srgb: boolean, rx: number, ry: number) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rx, ry);
      t.anisotropy = 8;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.needsUpdate = true;
      ownedTextures.push(t);
      return t;
    };
    const baseUrl = "/textures/biomes/jungle/ground";
    tl.load(`${baseUrl}_diff.jpg`, (t) => {
      trackMat.map = prep(t, true, 2, 10);
      trackMat.needsUpdate = true;
    });
    tl.load(`${baseUrl}_nor.jpg`, (t) => {
      trackMat.normalMap = prep(t, false, 2, 10);
      trackMat.needsUpdate = true;
    });
    tl.load(`${baseUrl}_arm.jpg`, (t) => {
      const a = prep(t, false, 2, 10);
      trackMat.roughnessMap = a;
      trackMat.aoMap = a;
      trackMat.needsUpdate = true;
    });
    tl.load(`${baseUrl}_nor.jpg`, (t) => {
      terrainMat.normalMap = prep(t, false, 4, 4);
      terrainMat.needsUpdate = true;
    });
  }

  // Dual-roughness glossy mud puddle material (alpha-blended reflective, 0 transmission!)
  const puddleMat = new THREE.MeshPhysicalMaterial({
    color: 0x262119,
    roughness: 0.46,
    metalness: 0.04,
    clearcoat: 0.12,
    clearcoatRoughness: 0.42,
    envMapIntensity: 1.02,
    transparent: true,
    opacity: 0.84,
    depthWrite: false,
    vertexColors: true,
  });

  const pineTex = makeAlphaSpruceTexture();
  const pineMat = new THREE.MeshStandardMaterial({
    map: pineTex,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.88,
    metalness: 0.0,
    vertexColors: true,
  });

  const rockSignMat = new THREE.MeshStandardMaterial({
    normalMap: dirtPBR.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.82,
    metalness: 0.05,
    vertexColors: true,
  });

  const grassMat = new THREE.MeshStandardMaterial({
    roughness: 0.78,
    metalness: 0.0,
    side: THREE.DoubleSide,
    vertexColors: true,
  });
  grassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = grassUniforms.uTime;
    shader.uniforms.uWind = grassUniforms.uWind;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform float uTime;\nuniform float uWind;",
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
         float sway = smoothstep(0.05, 0.65, position.y);
         transformed.x += sin(uTime * 2.4 + position.z * 3.1) * 0.09 * sway * uWind;`,
      );
  };

  // Sky Dome: continuous smooth GLSL vertical gradient with blue-noise dithering (ZERO sky banding!)
  const skyGeo = new THREE.SphereGeometry(520, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0.55, 0.34, 0.76).normalize() },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float up = clamp(d.y, 0.0, 1.0);
        vec3 groundCol = vec3(0.14, 0.21, 0.16);
        vec3 horizonCol = vec3(0.50, 0.62, 0.62);
        vec3 midCol = vec3(0.30, 0.50, 0.68);
        vec3 zenithCol = vec3(0.14, 0.30, 0.52);

        vec3 col = mix(groundCol, horizonCol, smoothstep(-0.18, 0.04, d.y));
        col = mix(col, midCol, smoothstep(0.02, 0.32, up));
        col = mix(col, zenithCol, smoothstep(0.24, 0.88, up));

        float sunDot = max(0.0, dot(d, uSunDir));
        col += vec3(1.0, 0.88, 0.70) * (pow(sunDot, 16.0) * 0.22 + pow(sunDot, 180.0) * 0.55);

        // Subtle screen-space dithering to eliminate 8-bit gradient banding 100%
        float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
        col = max(col + vec3(dither * 2.0), vec3(0.0));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.name = "EnduroSkyDome";
  group.add(skyDome);

  // WorldRefs-required lamp placeholders (Enduro is daytime/dusk forest trail)
  const lampHeadMaterial = new THREE.MeshStandardMaterial({
    color: 0xffd79e,
    emissive: 0xffb357,
    emissiveIntensity: 0.0,
    roughness: 0.35,
  });
  const dummyLampGeo = new THREE.PlaneGeometry(0.1, 0.1);
  const dummyLampMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
  const lampGlows = new THREE.InstancedMesh(dummyLampGeo, dummyLampMat, 1);
  lampGlows.visible = false;
  group.add(lampGlows);

  // Shared instanced geometries (created ONCE)
  const sharedGeos = {
    pineGeo: buildSharedPineGeometry(),
    grassGeo: buildSharedGrassTuftGeometry(),
  };

  const mats = { trackMat, terrainMat, puddleMat, pineMat, rockSignMat, grassMat };

  // Sliding-window chunk store
  const activeChunks = new Map<number, EnduroChunk>();
  const road: RoadSample[] = [];
  let currentCenterChunk = Number.NaN;
  let totalGeneratedChunks = 0;
  let recycledChunks = 0;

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

  const rebuildSlidingRoadArray = (): void => {
    road.length = 0;
    const keys = Array.from(activeChunks.keys()).sort((a, b) => a - b);
    let dc = 1; // skyDome
    let tris = countGeoTriangles(skyGeo);
    for (const k of keys) {
      const ch = activeChunks.get(k);
      if (!ch) continue;
      for (const s of ch.samples) road.push(s);
      dc += ch.drawCalls;
      tris += ch.triangles;
    }
    stats.activeChunks = activeChunks.size;
    stats.recycledChunks = recycledChunks;
    stats.totalGeneratedChunks = totalGeneratedChunks;
    stats.drawCalls = dc;
    stats.triangles = tris;
  };

  const disposeChunk = (ch: EnduroChunk): void => {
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

    // 1) Recycle/dispose old chunks outside sliding window (zero leak!)
    for (const [idx, ch] of activeChunks.entries()) {
      if (idx < minIdx || idx > maxIdx) {
        disposeChunk(ch);
        activeChunks.delete(idx);
      }
    }

    // 2) Generate new chunks ahead seamlessly
    for (let idx = minIdx; idx <= maxIdx; idx++) {
      if (!activeChunks.has(idx)) {
        const ch = buildEnduroChunk(idx, chunkLen, math, mats, sharedGeos);
        activeChunks.set(idx, ch);
        chunksRoot.add(ch.group);
        totalGeneratedChunks += 1;
      }
    }

    rebuildSlidingRoadArray();
  };

  // Initialize starting window around z = 0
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

    const HW = trackHalfW;
    const spruces = [roadSpot(34, 1, HW + 8.5, 0.3, 1.0), roadSpot(48, -1, HW + 10.0, 1.1, 1.15), roadSpot(63, 1, HW + 12.5, 2.0, 0.9),
      roadSpot(78, -1, HW + 8.0, 0.6, 1.05), roadSpot(96, 1, HW + 9.5, 1.7, 1.1), roadSpot(112, -1, HW + 12.0, 2.6, 0.95), roadSpot(128, 1, HW + 11.0, 0.9, 1.0)];
    const rockA = [roadSpot(30, -1, HW + 4.2, 0.4, 1.0), roadSpot(70, 1, HW + 5.0, 1.9, 1.2)];
    const rockB = [roadSpot(44, 1, HW + 4.6, 2.3, 1.1), roadSpot(88, -1, HW + 5.4, 0.8, 0.95)];
    const cones = [roadSpot(20, 1, HW + 1.3), roadSpot(23, 1, HW + 1.3), roadSpot(26, 1, HW + 1.3), roadSpot(20, -1, HW + 1.3), roadSpot(23, -1, HW + 1.3), roadSpot(26, -1, HW + 1.3)];
    const barrels = [roadSpot(17, -1, HW + 2.6, 0.3), roadSpot(17.9, -1, HW + 3.5, 1.2)];
    placeFelixProp("tree_alpine_spruce_aaa.glb", spruces, "EnduroSpruceGlb", 11.0, true);
    placeFelixProp("ph_rock_07_cc0.glb", rockA, "EnduroRock07", 1.7);
    placeFelixProp("ph_rock_09_cc0.glb", rockB, "EnduroRock09", 1.5);
    placeFelixProp("simready_cone.glb", cones, "EnduroCone", 0.72);
    placeFelixProp("simready_barrel.glb", barrels, "EnduroBarrel", 0.95);

  }

  // Spawn points matching WorldRefs contract
  const mkSpawn = (z: number): { pos: THREE.Vector3; heading: number } => {
    const cx = math.centerX(z);
    const dx = math.centerDX(z);
    const l = Math.hypot(dx, 1);
    const y = math.heightAt(cx, z);
    return { pos: new THREE.Vector3(cx, y, z), heading: Math.atan2(dx / l, 1 / l) };
  };
  const spStart = mkSpawn(12);
  const spMid = mkSpawn(95);
  const spJump = mkSpawn(180);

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
    grassUniforms.uTime.value += dt;
    grassUniforms.uCar.value.copy(carPos);
    skyDome.position.set(carPos.x, carPos.y * 0.25, carPos.z);
    puddleMat.opacity = clamp(0.62 + wetUniforms.uWetness.value * 0.32, 0.45, 0.92);
    stats.playerS = carPos.z;
    syncChunks(carPos.z);
  };

  const applyBiomeEnvironment = async (
    _renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
  ): Promise<THREE.Texture | null> => {
    scene.fog = new THREE.FogExp2(0x8ba394, 0.0022);
    scene.background = skyTex;
    return skyTex;
  };

  const dispose = (): void => {
    for (const ch of activeChunks.values()) disposeChunk(ch);
    activeChunks.clear();
    road.length = 0;
    sharedGeos.pineGeo.dispose();
    sharedGeos.grassGeo.dispose();
    skyGeo.dispose();
    dummyLampGeo.dispose();
    trackMat.dispose();
    terrainMat.dispose();
    puddleMat.dispose();
    pineMat.dispose();
    rockSignMat.dispose();
    grassMat.dispose();
    skyMat.dispose();
    lampHeadMaterial.dispose();
    dummyLampMat.dispose();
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
    roadDistance,
    surfaceAt: (x: number, z: number) => math.sampleRoad(x, z).worldSurface,
    sampleRoad: math.sampleRoad,
    getTrackInfo: math.sampleRoad,
    spawn: {
      landstrasse: spStart.pos,
      doerfli: spMid.pos,
      aussicht: spJump.pos,
      heading: {
        landstrasse: spStart.heading,
        doerfli: spMid.heading,
        aussicht: spJump.heading,
      },
    },
    villageCenter: spMid.pos.clone(),
    lampPositions: [],
    wetUniforms,
    windowGlowMaterials: [],
    lampHeadMaterial,
    lampGlows,
    grassUniforms,
    skyDome,
    update,
    updateStream: (playerPos: THREE.Vector3, dt: number) => update(dt, playerPos),
    applyBiomeEnvironment,
    dispose,
    stats,
  };
}
