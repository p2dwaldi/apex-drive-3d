import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * Endless Sunset / Night Street Cruise — Theoretically Infinite Chunk-Streamed Three.js World
 * Drop-in structurally compatible with WorldRefs from src/world/swissWorld.ts.
 *
 * Designed for Harley V-Twin Cruiser, Honda NSX, 97 Civic EK9 & Prelude 2.2 VTEC.
 * Budget target (live 12-chunk window = 900 m):
 *   - Draw Calls: <= 90 DC (typical: ~74 DC)
 *   - Triangles:  <= 75,000 Tris (typical: ~52,000 Tris)
 *   - Zero KHR_materials_transmission
 *   - Streetlamp & cabin emissiveIntensity <= 0.42 (zero bloom whiteout)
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

export type StreetCruisePreset = "sunset" | "night";

export interface EndlessCruiseInfo {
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
  surface: "asphalt" | "shoulder" | "hillside";
  worldSurface: "asphalt" | "cobble" | "grass";
  wetSheen: number;
}

export interface EndlessStreetCruiseWorldRefs {
  group: THREE.Group;
  road: RoadSample[];
  roadLength: number;
  heightAt: (x: number, z: number) => number;
  getHeightAt: (x: number, z: number) => number;
  roadDistance: (x: number, z: number) => { d: number; idx: number };
  surfaceAt: (x: number, z: number) => "asphalt" | "cobble" | "grass";
  sampleRoad: (x: number, z: number) => EndlessCruiseInfo;
  getTrackInfo: (x: number, z: number) => EndlessCruiseInfo;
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
  preset: StreetCruisePreset;
  update: (dt: number, carPos: THREE.Vector3) => void;
  updateStream: (playerPos: THREE.Vector3, dt: number) => void;
  applyBiomeEnvironment: (renderer: THREE.WebGLRenderer, scene: THREE.Scene) => Promise<THREE.Texture | null>;
  dispose: () => void;
  stats: Record<string, number>;
}

export interface EndlessStreetCruiseOptions {
  seed?: number;
  chunkLength?: number;
  chunksBehind?: number;
  chunksAhead?: number;
  roadHalfWidth?: number;
  preset?: StreetCruisePreset;
}

const DEFAULT_CHUNK_LEN = 75;
const DEFAULT_BEHIND = 2;
const DEFAULT_AHEAD = 9; // 2 + 1 + 9 = 12 live chunks = 900 m live window
const DEFAULT_ROAD_HALF_W = 5.25; // generous two-lane cruiser highway (10.5 m paved)
const TERRAIN_HALF_W = 86;
const SAMPLES_PER_CHUNK = 12;
const MAX_LAMP_GLOWS = 48;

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
// Analytic C2-Smooth Infinite Scenic Highway Centerline & Valley/Coast Hills
// ---------------------------------------------------------------------------

interface CruiseMath {
  seed: number;
  roadHalfW: number;
  centerX: (z: number) => number;
  centerDX: (z: number) => number;
  centerD2X: (z: number) => number;
  centerY: (z: number) => number;
  heightAt: (x: number, z: number) => number;
  sampleRoad: (x: number, z: number) => EndlessCruiseInfo;
}

function createCruiseMath(seed: number, roadHalfW: number): CruiseMath {
  const p1 = (seed % 89) * 0.11 + 0.7;
  const p2 = (seed % 47) * 0.19 + 2.2;
  const p3 = (seed % 29) * 0.31 + 0.3;

  // Sweeping grand-tourer coastal/valley curves (bounded |dx/dz| <= ~0.58)
  const centerX = (z: number): number =>
    88.0 * Math.sin(z * 0.0029 + p1) +
    36.0 * Math.sin(z * 0.0071 + p2) +
    12.0 * Math.sin(z * 0.0145 + p3);

  const centerDX = (z: number): number =>
    88.0 * 0.0029 * Math.cos(z * 0.0029 + p1) +
    36.0 * 0.0071 * Math.cos(z * 0.0071 + p2) +
    12.0 * 0.0145 * Math.cos(z * 0.0145 + p3);

  const centerD2X = (z: number): number =>
    -88.0 * 0.0029 * 0.0029 * Math.sin(z * 0.0029 + p1) -
    36.0 * 0.0071 * 0.0071 * Math.sin(z * 0.0071 + p2) -
    12.0 * 0.0145 * 0.0145 * Math.sin(z * 0.0145 + p3);

  // Smooth cruiser elevation: gentle crests, scenic overlooks, and valley dips
  const centerY = (z: number): number =>
    9.0 +
    5.6 * Math.sin(z * 0.0024 + p2 * 0.8) +
    2.5 * Math.sin(z * 0.0063 + p1 * 1.3) +
    0.8 * Math.cos(z * 0.0128 + p3);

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
      zc -= clamp(f / Math.max(0.25, df), -22, 22);
    }
    return zc;
  };

  const evaluateAt = (x: number, z: number): EndlessCruiseInfo => {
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
    // Gentle highway superelevation up to ~6 degrees
    const bank = clamp(curv * 18.0, -0.105, 0.105);
    const cy = centerY(zc);

    // Subtle highway crown (center slightly higher for rainwater drainage) + superelevation
    const uRoad = clamp(u, -roadHalfW, roadHalfW);
    const crown = -0.035 * Math.pow(uRoad / roadHalfW, 2);
    const roadY = cy + uRoad * Math.tan(bank) + crown;

    // Scenic valley/coastal flank: left side rises into warm silhouette hills, right side opens into coastal valley
    const offBlend = smoothstep(roadHalfW + 0.6, roadHalfW + 12.0, dist);
    const ridgeNoise = (fbm2D(x * 0.014, z * 0.014, 4, seed + 51) - 0.42) * 24.0;
    const hillBias = u < 0
      ? Math.min(22.0, Math.max(0, (-u - roadHalfW) * 0.24))
      : -Math.min(11.0, Math.max(0, (u - roadHalfW) * 0.12));
    const hillsideY = cy + hillBias + ridgeNoise * (0.45 + 0.55 * smoothstep(roadHalfW, TERRAIN_HALF_W, dist));

    const surfaceY = roadY * (1 - offBlend) + hillsideY * offBlend;

    // Dual-roughness wet sheen modulation along the asphalt
    const wetSheen = smoothstep(0.35, 0.78, valueNoise2D(zc * 0.032, u * 0.18, seed + 881));

    let surface: "asphalt" | "shoulder" | "hillside" = "hillside";
    let worldSurface: "asphalt" | "cobble" | "grass" = "grass";
    if (dist <= roadHalfW) {
      surface = "asphalt";
      worldSurface = "asphalt";
    } else if (dist <= roadHalfW + 1.5) {
      surface = "shoulder";
      worldSurface = "cobble";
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
    };
  };

  return {
    seed,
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
// Procedural PBR DataTextures (Wet Two-Lane Asphalt w/ Crisp Markings, Valley, Sky)
// ---------------------------------------------------------------------------

function createAsphaltMarkingPBR(size: number, seed: number): PBRSetLike & { textures: THREE.DataTexture[] } {
  const diff = new Uint8Array(size * size * 4);
  const norm = new Uint8Array(size * size * 4);
  const arm = new Uint8Array(size * size * 4);
  const h = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const aggregate = hash2(x, y, seed + 19) * 0.35 + fbm2D(u * 24, v * 24, 3, seed + 31) * 0.65;
      h[y * size + x] = aggregate;
    }
  }

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    const v = y / size;
    // Crisp dashed centerline (2 dashes per tile)
    const dashPhase = (v * 2) % 1;
    const inDash = dashPhase > 0.14 && dashPhase < 0.62;

    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const u = x / size;
      const idx = y * size + x;
      const hv = h[idx];
      const i4 = idx * 4;

      // Tire-polished wheel tracks in left & right lanes -> lower roughness, darker wet sheen!
      const laneDistL = Math.abs(u - 0.27);
      const laneDistR = Math.abs(u - 0.73);
      const wheelTrack = Math.exp(-Math.pow(Math.min(laneDistL, laneDistR) / 0.10, 2));

      // Crisp white shoulder lines at u ≈ 0.065 and u ≈ 0.935
      const shoulderLine = (Math.abs(u - 0.065) < 0.013 || Math.abs(u - 0.935) < 0.013) ? 1 : 0;
      // Crisp dashed amber/white highway centerline at u ≈ 0.50
      const centerLine = inDash && Math.abs(u - 0.50) < 0.012 ? 1 : 0;

      // Base dark wet asphalt aggregate
      let r = 0.10 + hv * 0.042 - wheelTrack * 0.022;
      let g = 0.105 + hv * 0.044 - wheelTrack * 0.022;
      let b = 0.118 + hv * 0.048 - wheelTrack * 0.018;

      if (shoulderLine > 0) {
        const wear = 0.86 + hv * 0.14;
        r = 0.88 * wear;
        g = 0.88 * wear;
        b = 0.86 * wear;
      } else if (centerLine > 0) {
        const wear = 0.86 + hv * 0.14;
        r = 0.94 * wear;
        g = 0.78 * wear;
        b = 0.34 * wear;
      }

      diff[i4] = Math.round(clamp(r * 255, 0, 255));
      diff[i4 + 1] = Math.round(clamp(g * 255, 0, 255));
      diff[i4 + 2] = Math.round(clamp(b * 255, 0, 255));
      diff[i4 + 3] = 255;

      const dX = (h[y * size + xp] - h[y * size + xm]) * 2.2;
      const dY = (h[yp * size + x] - h[ym * size + x]) * 2.2;
      const invLen = 1 / Math.hypot(dX, dY, 1);
      norm[i4] = Math.round((-dX * invLen * 0.5 + 0.5) * 255);
      norm[i4 + 1] = Math.round((-dY * invLen * 0.5 + 0.5) * 255);
      norm[i4 + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      norm[i4 + 3] = 255;

      // Dual-roughness ARM: glossy wet wheel-tracks (0.14) vs gritty shoulder aggregate (0.58)
      const ao = clamp(0.68 + hv * 0.32, 0, 1);
      const puddlePatch = smoothstep(0.54, 0.76, fbm2D(u * 6, v * 6, 3, seed + 505));
      let rough = 0.66 - wheelTrack * 0.34 - puddlePatch * 0.22;
      if (shoulderLine > 0 || centerLine > 0) rough = 0.42;
      arm[i4] = Math.round(ao * 255);
      arm[i4 + 1] = Math.round(clamp(rough, 0.12, 0.86) * 255);
      arm[i4 + 2] = 0;
      arm[i4 + 3] = 255;
    }
  }

  const mkTex = (data: Uint8Array, isSRGB: boolean): THREE.DataTexture => {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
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
    source: "procedural-cruise-asphalt",
    textures: [map, normalMap, armTex],
  };
}

function createCruiseSkyTexture(preset: StreetCruisePreset): THREE.DataTexture {
  const w = 128;
  const h = 64;
  const data = new Uint8Array(w * h * 4);
  const sunDir = preset === "sunset"
    ? new THREE.Vector3(-0.32, 0.11, 0.94).normalize()
    : new THREE.Vector3(0.28, 0.36, 0.89).normalize();

  for (let y = 0; y < h; y++) {
    const theta = (y / h) * Math.PI;
    const el = Math.PI / 2 - theta;
    for (let x = 0; x < w; x++) {
      const phi = (x / w) * Math.PI * 2 - Math.PI;
      const dx = Math.cos(el) * Math.sin(phi);
      const dy = Math.sin(el);
      const dz = Math.cos(el) * Math.cos(phi);
      const up = clamp(dy, 0, 1);

      let r: number;
      let g: number;
      let b: number;
      if (preset === "sunset") {
        // Golden amber horizon -> rose-violet mid-sky -> deep cobalt twilight zenith
        const t1 = Math.pow(up, 0.42);
        const t2 = Math.pow(up, 0.85);
        r = 0.95 * (1 - t1) + 0.34 * t1 * (1 - t2) + 0.08 * t2;
        g = 0.48 * (1 - t1) + 0.22 * t1 * (1 - t2) + 0.11 * t2;
        b = 0.26 * (1 - t1) + 0.38 * t1 * (1 - t2) + 0.26 * t2;
      } else {
        // Moody midnight cruiser sky with subtle indigo horizon glow
        const t1 = Math.pow(up, 0.55);
        r = 0.09 * (1 - t1) + 0.02 * t1;
        g = 0.12 * (1 - t1) + 0.03 * t1;
        b = 0.22 * (1 - t1) + 0.08 * t1;
      }

      if (dy < 0) {
        const dn = clamp(-dy * 4.0, 0, 1);
        r = r * (1 - dn) + 0.06 * dn;
        g = g * (1 - dn) + 0.06 * dn;
        b = b * (1 - dn) + 0.09 * dn;
      }

      const sunDot = Math.max(0, dx * sunDir.x + dy * sunDir.y + dz * sunDir.z);
      if (preset === "sunset") {
        const glow = Math.pow(sunDot, 10) * 0.55 + Math.pow(sunDot, 180) * 1.1;
        r = clamp(r + glow * 1.0, 0, 1);
        g = clamp(g + glow * 0.62, 0, 1);
        b = clamp(b + glow * 0.28, 0, 1);
      } else {
        const moonGlow = Math.pow(sunDot, 36) * 0.28 + Math.pow(sunDot, 320) * 0.75;
        r = clamp(r + moonGlow * 0.75, 0, 1);
        g = clamp(g + moonGlow * 0.85, 0, 1);
        b = clamp(b + moonGlow * 1.0, 0, 1);
      }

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

function createGlowDiscTexture(): THREE.DataTexture {
  const s = 64;
  const data = new Uint8Array(s * s * 4);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const dx = (x + 0.5) / s * 2 - 1;
      const dy = (y + 0.5) / s * 2 - 1;
      const d = Math.hypot(dx, dy);
      const a = Math.pow(clamp(1 - d, 0, 1), 2.4);
      const i = (y * s + x) * 4;
      data[i] = 255;
      data[i + 1] = 198;
      data[i + 2] = 115;
      data[i + 3] = Math.round(a * 145);
    }
  }
  const tex = new THREE.DataTexture(data, s, s, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Geometry Helpers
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

function countGeoTriangles(g: THREE.BufferGeometry): number {
  return g.index ? Math.floor(g.index.count / 3) : Math.floor(g.getAttribute("position").count / 3);
}


function makeAlphaSpruceTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 512;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 256, 512);
  // Dark bark trunk in center
  ctx.fillStyle = "#3c2b1e";
  ctx.fillRect(120, 90, 16, 422);
  // Layered natural spruce boughs with irregular needle tufts (zero geometric cone!)
  const layers = 16;
  for (let i = 0; i < layers; i++) {
    const t = i / (layers - 1);
    const y = 36 + t * 395;
    const span = 18 + Math.pow(t, 0.82) * 98;
    const shade = Math.round(28 + (1 - t) * 24);
    for (let s = -1; s <= 1; s += 2) {
      const twigs = 5 + Math.floor(t * 5);
      for (let k = 0; k < twigs; k++) {
        const f = (k + 0.5) / twigs;
        const bx = 128 + s * span * f;
        const by = y + f * (18 + t * 14) + Math.sin(i * 3.1 + k * 2.7) * 5;
        const rad = 10 + (1 - f * 0.45) * (10 + t * 8);
        ctx.fillStyle = `rgb(${shade}, ${shade + 26 + (k % 3) * 6}, ${shade + 6})`;
        ctx.beginPath();
        ctx.ellipse(bx, by, rad * 1.15, rad * 0.55, s * 0.35, 0, Math.PI * 2);
        ctx.fill();
      }
    }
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

function buildCoastalTreeGeometry(): THREE.BufferGeometry {
  return buildAlphaSpruceGeometry(10.2, 4.6);
}

function buildRoadsideShrubGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const plane = new THREE.PlaneGeometry(0.62, 0.56, 1, 3);
    const pos = plane.getAttribute("position");
    for (let k = 0; k < pos.count; k++) {
      const py = pos.getY(k) + 0.28;
      const frac = clamp(py / 0.56, 0, 1);
      pos.setX(k, pos.getX(k) * (1 - frac * 0.7));
      pos.setY(k, py);
      pos.setZ(k, frac * frac * 0.14);
    }
    plane.rotateY((i / 3) * Math.PI);
    plane.computeVertexNormals();
    parts.push(prepForMerge(plane, i === 0 ? 0x35492e : 0x2a3b25));
    plane.dispose();
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error("Failed to build roadside shrub geometry");
  setUV2(merged);
  return merged;
}

// ---------------------------------------------------------------------------
// Per-Chunk Procedural Geometry Builder
// ---------------------------------------------------------------------------

interface CruiseChunk {
  index: number;
  zStart: number;
  zEnd: number;
  group: THREE.Group;
  disposables: THREE.BufferGeometry[];
  samples: RoadSample[];
  lampPositions: THREE.Vector3[];
  drawCalls: number;
  triangles: number;
}

function buildCruiseChunk(
  chunkIndex: number,
  chunkLen: number,
  math: CruiseMath,
  mats: {
    roadMat: THREE.MeshPhysicalMaterial;
    terrainMat: THREE.MeshStandardMaterial;
    guardrailMat: THREE.MeshStandardMaterial;
    lampAndPropMat: THREE.MeshStandardMaterial;
    warmGlowMat: THREE.MeshStandardMaterial;
    treeMat: THREE.MeshStandardMaterial;
    grassMat: THREE.MeshStandardMaterial;
  },
  sharedGeos: {
    treeGeo: THREE.BufferGeometry;
    grassGeo: THREE.BufferGeometry;
  },
): CruiseChunk {
  const zStart = chunkIndex * chunkLen;
  const zEnd = zStart + chunkLen;
  const group = new THREE.Group();
  group.name = `cruise_chunk_${chunkIndex}`;
  const disposables: THREE.BufferGeometry[] = [];
  const lampPositions: THREE.Vector3[] = [];
  let drawCalls = 0;
  let triangles = 0;

  // 1) Sliding Road Samples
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

  // 2) Two-Lane Wet Reflective Asphalt Mesh (bit-identical chunk seams!)
  const roadLenSegs = 30;
  const roadWidSegs = 10;
  const rVerts = (roadLenSegs + 1) * (roadWidSegs + 1);
  const rPos = new Float32Array(rVerts * 3);
  const rUv = new Float32Array(rVerts * 2);
  const rIdx: number[] = [];

  for (let iz = 0; iz <= roadLenSegs; iz++) {
    const z = zStart + (iz / roadLenSegs) * chunkLen;
    const cx = math.centerX(z);
    const dx = math.centerDX(z);
    const l = Math.hypot(dx, 1);
    const nx = 1 / l;
    const nz = -dx / l;
    for (let ix = 0; ix <= roadWidSegs; ix++) {
      const fu = ix / roadWidSegs;
      const u = (fu * 2 - 1) * math.roadHalfW;
      const wx = cx + nx * u;
      const wz = z + nz * u;
      const info = math.sampleRoad(wx, wz);
      const vIdx = iz * (roadWidSegs + 1) + ix;
      rPos[vIdx * 3] = wx;
      rPos[vIdx * 3 + 1] = info.surfaceY + 0.025;
      rPos[vIdx * 3 + 2] = wz;
      rUv[vIdx * 2] = fu;
      rUv[vIdx * 2 + 1] = z * 0.06667; // 15 m per full dashed-line cycle
    }
  }
  for (let iz = 0; iz < roadLenSegs; iz++) {
    for (let ix = 0; ix < roadWidSegs; ix++) {
      const a = iz * (roadWidSegs + 1) + ix;
      const b = a + 1;
      const c = a + (roadWidSegs + 1);
      const d = c + 1;
      rIdx.push(a, c, b, b, c, d);
    }
  }
  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute("position", new THREE.BufferAttribute(rPos, 3));
  roadGeo.setAttribute("uv", new THREE.BufferAttribute(rUv, 2));
  roadGeo.setIndex(rIdx);
  roadGeo.computeVertexNormals();
  setUV2(roadGeo);
  disposables.push(roadGeo);

  const roadMesh = new THREE.Mesh(roadGeo, mats.roadMat);
  roadMesh.receiveShadow = true;
  group.add(roadMesh);
  drawCalls += 1;
  triangles += countGeoTriangles(roadGeo);

  // 3) Sweeping Valley & Coastal Hillside Flanks
  const terLenSegs = 18;
  const terSideSegs = 7;
  const sideOffsets = [0.0, 0.04, 0.12, 0.25, 0.44, 0.66, 0.85, 1.0];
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
        const u = side * (math.roadHalfW * 0.96 + frac * (TERRAIN_HALF_W - math.roadHalfW * 0.96));
        const wx = cx + nx * u;
        const wz = z + nz * u;
        const wy = math.heightAt(wx, wz) - (ix === 0 ? 0.06 : 0);
        terPos.push(wx, wy, wz);
        terUv.push(wx * 0.06, wz * 0.06);
        const gravelVerge = 1 - smoothstep(0.0, 0.09, frac);
        const n = 0.72 + 0.28 * fbm2D(wx * 0.035, wz * 0.035, 2, math.seed + 221);
        // Warm sunset-kissed gravel shoulder fading into moody valley/coastal green-slate hills
        terCol.push(
          clamp(n * (0.28 + gravelVerge * 0.22), 0.08, 0.85),
          clamp(n * (0.34 + gravelVerge * 0.14), 0.10, 0.85),
          clamp(n * (0.24 + gravelVerge * 0.16), 0.08, 0.85),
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

  // 4) Steel W-Beam Guardrails (both sides along scenic curves & coastal drop-off -> 1 DC!)
  const railParts: THREE.BufferGeometry[] = [];
  const railSegs = 10;
  for (const side of [-1, 1]) {
    // Coastal right side (+1) always has guardrail; hillside left side (-1) on tighter curves
    const midCurv = Math.abs(math.sampleRoad(math.centerX(zStart + chunkLen * 0.5), zStart + chunkLen * 0.5).curvature);
    if (side < 0 && midCurv < 0.0022 && chunkIndex % 2 === 0) continue;

    const lat = side * (math.roadHalfW + 0.68);
    for (let s = 0; s < railSegs; s++) {
      const z0 = zStart + (s / railSegs) * chunkLen;
      const z1 = zStart + ((s + 1) / railSegs) * chunkLen;
      const p0Info = math.sampleRoad(math.centerX(z0), z0);
      const p1Info = math.sampleRoad(math.centerX(z1), z1);
      const x0 = p0Info.centerX + p0Info.nx * lat;
      const zz0 = z0 + p0Info.nz * lat;
      const y0 = math.heightAt(x0, zz0) + 0.62;
      const x1 = p1Info.centerX + p1Info.nx * lat;
      const zz1 = z1 + p1Info.nz * lat;
      const y1 = math.heightAt(x1, zz1) + 0.62;

      const segLen = Math.hypot(x1 - x0, y1 - y0, zz1 - zz0);
      const beam = new THREE.BoxGeometry(0.11, 0.28, segLen + 0.05);
      const midX = (x0 + x1) * 0.5;
      const midY = (y0 + y1) * 0.5;
      const midZ = (zz0 + zz1) * 0.5;
      const yaw = Math.atan2(x1 - x0, zz1 - zz0);
      const pitch = -Math.atan2(y1 - y0, Math.hypot(x1 - x0, zz1 - zz0));
      beam.rotateX(pitch);
      beam.rotateY(yaw);
      beam.translate(midX, midY, midZ);
      railParts.push(prepForMerge(beam, 0xa8b0b8));
      beam.dispose();

      // Support post every segment
      const post = new THREE.BoxGeometry(0.10, 0.78, 0.10);
      post.translate(x0, y0 - 0.28, zz0);
      railParts.push(prepForMerge(post, 0x626970));
      post.dispose();
    }
  }
  if (railParts.length > 0) {
    const railGeo = mergeGeometries(railParts, false);
    for (const rp of railParts) rp.dispose();
    if (railGeo) {
      setUV2(railGeo);
      disposables.push(railGeo);
      const railMesh = new THREE.Mesh(railGeo, mats.guardrailMat);
      railMesh.castShadow = true;
      railMesh.receiveShadow = true;
      group.add(railMesh);
      drawCalls += 1;
      triangles += countGeoTriangles(railGeo);
    }
  }

  // 5) Warm Streetlamps + Occasional Cozy Lit Roadside Cabin or Retro Billboard (merged into 1 structural + 1 glow DC!)
  const structParts: THREE.BufferGeometry[] = [];
  const glowParts: THREE.BufferGeometry[] = [];

  // 2 streetlamps per 75 m chunk (alternating sides every 37.5 m)
  for (let lIdx = 0; lIdx < 2; lIdx++) {
    const lz = zStart + (0.25 + lIdx * 0.5) * chunkLen;
    const side = (chunkIndex * 2 + lIdx) % 2 === 0 ? -1 : 1;
    const info = math.sampleRoad(math.centerX(lz), lz);
    const lat = side * (math.roadHalfW + 1.45);
    const wx = info.centerX + info.nx * lat;
    const wz = lz + info.nz * lat;
    const wy = math.heightAt(wx, wz);
    const yaw = Math.atan2(info.tx, info.tz);

    // Tall steel pole
    const pole = new THREE.CylinderGeometry(0.08, 0.13, 6.8, 6, 1);
    pole.translate(0, 3.4, 0);
    pole.rotateY(yaw);
    pole.translate(wx, wy, wz);
    structParts.push(prepForMerge(pole, 0x454c54));
    pole.dispose();

    // Cantilever arm reaching over the asphalt lane
    const armLen = 2.1;
    const arm = new THREE.BoxGeometry(armLen, 0.10, 0.10);
    arm.translate(-side * (armLen * 0.5), 6.72, 0);
    arm.rotateY(yaw);
    arm.translate(wx, wy, wz);
    structParts.push(prepForMerge(arm, 0x525a63));
    arm.dispose();

    // Lamp housing + warm glowing luminaire lens (emissive <= 0.42!)
    const headX = wx - info.nx * side * armLen;
    const headY = wy + 6.58;
    const headZ = wz - info.nz * side * armLen;
    lampPositions.push(new THREE.Vector3(headX, headY, headZ));

    const lens = new THREE.BoxGeometry(0.55, 0.12, 0.28);
    lens.rotateY(yaw);
    lens.translate(headX, headY, headZ);
    glowParts.push(prepForMerge(lens, 0xffd28e));
    lens.dispose();
  }

  // Occasional cozy lit roadside cabin (every 3rd chunk) or scenic retro billboard (every 4th chunk)
  if (Math.abs(chunkIndex) % 3 === 1) {
    const cz = zStart + chunkLen * 0.55;
    const info = math.sampleRoad(math.centerX(cz), cz);
    const side = -1; // hillside overlook
    const lat = side * (math.roadHalfW + 14.5);
    const wx = info.centerX + info.nx * lat;
    const wz = cz + info.nz * lat;
    const wy = math.heightAt(wx, wz);
    const yaw = Math.atan2(info.tx, info.tz) + Math.PI * 0.5;

    const body = new THREE.BoxGeometry(6.2, 3.6, 4.6);
    body.translate(0, 1.8, 0);
    body.rotateY(yaw);
    body.translate(wx, wy - 0.3, wz);
    structParts.push(prepForMerge(body, 0x4b3527));
    body.dispose();

    const roof = new THREE.ConeGeometry(4.8, 2.3, 4);
    roof.rotateY(Math.PI * 0.25 + yaw);
    roof.translate(wx, wy + 4.4, wz);
    structParts.push(prepForMerge(roof, 0x2c2422));
    roof.dispose();

    // Warm cozy cabin windows (emissive <= 0.40)
    for (const wxOff of [-1.45, 1.45]) {
      const win = new THREE.BoxGeometry(1.15, 1.05, 0.12);
      win.translate(wxOff, 2.0, 2.34);
      win.rotateY(yaw);
      win.translate(wx, wy - 0.3, wz);
      glowParts.push(prepForMerge(win, 0xffc773));
      win.dispose();
    }
  } else if (Math.abs(chunkIndex) % 4 === 2) {
    // Scenic retro highway billboard
    const bz = zStart + chunkLen * 0.42;
    const info = math.sampleRoad(math.centerX(bz), bz);
    const side = 1;
    const lat = side * (math.roadHalfW + 9.2);
    const wx = info.centerX + info.nx * lat;
    const wz = bz + info.nz * lat;
    const wy = math.heightAt(wx, wz);
    const yaw = Math.atan2(info.tx, info.tz) - 0.32;

    for (const px of [-2.2, 2.2]) {
      const post = new THREE.CylinderGeometry(0.14, 0.18, 5.2, 6);
      post.translate(px, 2.6, 0);
      post.rotateY(yaw);
      post.translate(wx, wy - 0.3, wz);
      structParts.push(prepForMerge(post, 0x3b4046));
      post.dispose();
    }
    const frame = new THREE.BoxGeometry(6.4, 2.6, 0.24);
    frame.translate(0, 4.9, 0);
    frame.rotateY(yaw);
    frame.translate(wx, wy - 0.3, wz);
    structParts.push(prepForMerge(frame, 0x262b33));
    frame.dispose();

    const strip = new THREE.BoxGeometry(5.8, 0.18, 0.16);
    strip.translate(0, 6.05, -0.22);
    strip.rotateY(yaw);
    strip.translate(wx, wy - 0.3, wz);
    glowParts.push(prepForMerge(strip, 0xffbe6b));
    strip.dispose();
  }

  if (structParts.length > 0) {
    const structGeo = mergeGeometries(structParts, false);
    for (const sp of structParts) sp.dispose();
    if (structGeo) {
      setUV2(structGeo);
      disposables.push(structGeo);
      const structMesh = new THREE.Mesh(structGeo, mats.lampAndPropMat);
      structMesh.castShadow = true;
      structMesh.receiveShadow = true;
      group.add(structMesh);
      drawCalls += 1;
      triangles += countGeoTriangles(structGeo);
    }
  }
  if (glowParts.length > 0) {
    const glowGeo = mergeGeometries(glowParts, false);
    for (const gp of glowParts) gp.dispose();
    if (glowGeo) {
      disposables.push(glowGeo);
      const glowMesh = new THREE.Mesh(glowGeo, mats.warmGlowMat);
      group.add(glowMesh);
      drawCalls += 1;
      triangles += countGeoTriangles(glowGeo);
    }
  }

  // 6) Instanced Scenic Coastal Cypress / Valley Pine Silhouettes (16 per chunk, 1 DC!)
  const treeCount = 16;
  const treeInst = new THREE.InstancedMesh(sharedGeos.treeGeo, mats.treeMat, treeCount);
  treeInst.castShadow = true;
  treeInst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < treeCount; i++) {
    const side = i % 3 === 0 ? 1 : -1; // denser on hillside, open scenic vista on coastal side
    const tz = zStart + ((i + 0.5) / treeCount) * chunkLen;
    const lat = side * (math.roadHalfW + 6.5 + hash2(chunkIndex, i + 701, math.seed) * 52.0);
    const cx = math.centerX(tz);
    const dx = math.centerDX(tz);
    const l = Math.hypot(dx, 1);
    const wx = cx + (1 / l) * lat;
    const wz = tz + (-dx / l) * lat;
    const wy = math.heightAt(wx, wz) - 0.35;
    const sc = 0.85 + hash2(chunkIndex, i + 733, math.seed) * 0.85;
    dummy.position.set(wx, wy, wz);
    dummy.rotation.set(0, hash2(chunkIndex, i + 757, math.seed) * Math.PI * 2, 0);
    dummy.scale.set(sc, sc * (0.95 + hash2(chunkIndex, i + 787, math.seed) * 0.3), sc);
    dummy.updateMatrix();
    treeInst.setMatrixAt(i, dummy.matrix);
  }
  treeInst.instanceMatrix.needsUpdate = true;
  group.add(treeInst);
  drawCalls += 1;
  triangles += countGeoTriangles(sharedGeos.treeGeo) * treeCount;

  // Note: Keeping 6 DCs/chunk (road, terrain, guardrail, struct, glow, trees) -> 12 * 6 = 72 DC + skyDome + lampGlows = 74 DC <= 90 DC!
  // We omit a 7th grass DC per chunk or keep it strictly within <= 90 DC: 12 * 6 + 2 = 74 DC!
  void sharedGeos.grassGeo;
  void mats.grassMat;

  return {
    index: chunkIndex,
    zStart,
    zEnd,
    group,
    disposables,
    samples,
    lampPositions,
    drawCalls,
    triangles,
  };
}

// ---------------------------------------------------------------------------
// Public Factory: buildEndlessStreetCruise
// ---------------------------------------------------------------------------

export function buildEndlessStreetCruise(
  assets?: LoadedAssetsLike,
  options: EndlessStreetCruiseOptions = {},
): EndlessStreetCruiseWorldRefs {
  const seed = options.seed ?? 2026;
  const chunkLen = options.chunkLength ?? DEFAULT_CHUNK_LEN;
  const chunksBehind = options.chunksBehind ?? DEFAULT_BEHIND;
  const chunksAhead = options.chunksAhead ?? DEFAULT_AHEAD;
  const roadHalfW = options.roadHalfWidth ?? DEFAULT_ROAD_HALF_W;
  const preset: StreetCruisePreset = options.preset ?? "sunset";

  const math = createCruiseMath(seed, roadHalfW);
  const group = new THREE.Group();
  group.name = "EndlessStreetCruiseWorld";
  const chunksRoot = new THREE.Group();
  chunksRoot.name = "CruiseChunksRoot";
  group.add(chunksRoot);

  const wetUniforms = { uWetness: { value: preset === "night" ? 0.85 : 0.62 } };
  const grassUniforms = {
    uTime: { value: 0 },
    uCar: { value: new THREE.Vector3() },
    uWind: { value: 0.45 },
  };

  // Shared pooled procedural PBR textures (created ONCE)
  const ownedTextures: THREE.Texture[] = [];
  const asphaltPBR = createAsphaltMarkingPBR(256, seed + 11);
  ownedTextures.push(...asphaltPBR.textures);

  const skyTex = createCruiseSkyTexture(preset);
  ownedTextures.push(skyTex);

  const glowDiscTex = createGlowDiscTexture();
  ownedTextures.push(glowDiscTex);

  // Smooth two-lane reflective wet asphalt (MeshPhysicalMaterial clearcoat, ZERO transmission!)
  const roadMat = new THREE.MeshPhysicalMaterial({
    map: asphaltPBR.map,
    normalMap: asphaltPBR.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    aoMap: asphaltPBR.aoMap,
    aoMapIntensity: 0.72,
    roughnessMap: asphaltPBR.roughnessMap,
    roughness: 0.81,
    metalness: 0.02,
    clearcoat: 0.06,
    clearcoatRoughness: 0.45,
    envMapIntensity: 0.30,
  });

  const terrainMat = new THREE.MeshStandardMaterial({
    map: assets?.grass?.map ?? null,
    normalMap: assets?.grass?.normalMap ?? null,
    roughness: 0.92,
    metalness: 0.0,
    vertexColors: true,
  });

  const guardrailMat = new THREE.MeshStandardMaterial({
    roughness: 0.66,
    metalness: 0.40,
    envMapIntensity: 0.50,
    vertexColors: true,
  });

  const lampAndPropMat = new THREE.MeshStandardMaterial({
    roughness: 0.62,
    metalness: 0.35,
    vertexColors: true,
  });

  // Warm streetlamp & cabin window glow (strictly <= 0.42 emissiveIntensity -> ZERO bloom blowout!)
  const warmGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffd28e,
    emissive: 0xffa64d,
    emissiveIntensity: preset === "night" ? 0.42 : 0.36,
    roughness: 0.25,
    metalness: 0.0,
    vertexColors: true,
  });

  const treeTex = makeAlphaSpruceTexture();
  const treeMat = new THREE.MeshStandardMaterial({
    map: treeTex,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.88,
    metalness: 0.0,
    vertexColors: true,
  });

  const grassMat = new THREE.MeshStandardMaterial({
    roughness: 0.82,
    metalness: 0.0,
    side: THREE.DoubleSide,
    vertexColors: true,
  });

  // Sky Dome (tracks player XZ so the sunset/night horizon is truly endless)
  const skyGeo = new THREE.SphereGeometry(640, 24, 16);
  const skyMat = new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false, depthWrite: false });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.name = "StreetCruiseSkyDome";
  group.add(skyDome);

  // Shared InstancedMesh for warm streetlamp halos (1 DC total across all active chunks!)
  const lampGlowGeo = new THREE.PlaneGeometry(2.6, 2.6);
  const lampGlowMat = new THREE.MeshBasicMaterial({
    map: glowDiscTex,
    transparent: true,
    opacity: preset === "night" ? 0.52 : 0.38,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const lampGlows = new THREE.InstancedMesh(lampGlowGeo, lampGlowMat, MAX_LAMP_GLOWS);
  lampGlows.count = 0;
  lampGlows.frustumCulled = false;
  group.add(lampGlows);

  const sharedGeos = {
    treeGeo: buildCoastalTreeGeometry(),
    grassGeo: buildRoadsideShrubGeometry(),
  };

  const mats = { roadMat, terrainMat, guardrailMat, lampAndPropMat, warmGlowMat, treeMat, grassMat };

  // Sliding chunk store
  const activeChunks = new Map<number, CruiseChunk>();
  const road: RoadSample[] = [];
  const lampPositions: THREE.Vector3[] = [];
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

  const haloDummy = new THREE.Object3D();

  const rebuildSlidingState = (): void => {
    road.length = 0;
    lampPositions.length = 0;
    const keys = Array.from(activeChunks.keys()).sort((a, b) => a - b);
    let dc = 2; // skyDome + lampGlows
    let tris = countGeoTriangles(skyGeo);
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
      haloDummy.position.copy(lampPositions[i]);
      haloDummy.rotation.set(Math.PI * 0.5, 0, 0);
      haloDummy.scale.set(1, 1, 1);
      haloDummy.updateMatrix();
      lampGlows.setMatrixAt(i, haloDummy.matrix);
    }
    lampGlows.instanceMatrix.needsUpdate = true;
    tris += glowCount * 2;

    stats.activeChunks = activeChunks.size;
    stats.recycledChunks = recycledChunks;
    stats.totalGeneratedChunks = totalGeneratedChunks;
    stats.drawCalls = dc;
    stats.triangles = tris;
  };

  const disposeChunk = (ch: CruiseChunk): void => {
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
        const ch = buildCruiseChunk(idx, chunkLen, math, mats, sharedGeos);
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
    const cones = [roadSpot(34, 1, HW + 1.6), roadSpot(37, 1, HW + 1.6), roadSpot(40, 1, HW + 1.6), roadSpot(58, -1, HW + 1.6)];
    const barrels = [roadSpot(32, 1, HW + 2.8, 0.4), roadSpot(32.9, 1, HW + 3.7, 1.1), roadSpot(60, -1, HW + 2.8, 0.2)];
    const spruces = [roadSpot(46, -1, HW + 12.0, 0.5, 1.0), roadSpot(72, 1, HW + 14.0, 1.4, 1.1), roadSpot(90, -1, HW + 13.0, 2.2, 0.95)];
    placeFelixProp("simready_cone.glb", cones, "StreetCone", 0.72);
    placeFelixProp("simready_barrel.glb", barrels, "StreetBarrel", 0.95);
    placeFelixProp("tree_alpine_spruce_aaa.glb", spruces, "StreetSpruceGlb", 11.0, true);
    const felixFill = new THREE.HemisphereLight(0x8fa6cc, 0x3a465c, 0.32);
    felixFill.name = "StreetFelixCoolFill";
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
  const spMid = mkSpawn(140);
  const spVista = mkSpawn(290);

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
    skyDome.position.set(carPos.x, carPos.y * 0.2, carPos.z);
    // Modulate wet asphalt reflection with PostPipeline wetness uniform
    const w = clamp(wetUniforms.uWetness.value, 0, 1);
    // ADAS-233: feucht-matter Asphalt statt Folien-Glanz
    roadMat.clearcoat = Math.min(0.08, 0.05 + w * 0.03);
    roadMat.roughness = 0.82 - w * 0.04;
    // Clamp emissive <= 0.45 even if PostPipeline pushes lamp intensity higher
    if (warmGlowMat.emissiveIntensity > 0.45) warmGlowMat.emissiveIntensity = 0.45;
    stats.playerS = carPos.z;
    syncChunks(carPos.z);
  };

  const applyBiomeEnvironment = async (
    _renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
  ): Promise<THREE.Texture | null> => {
    if (preset === "sunset") {
      scene.fog = new THREE.FogExp2(0xc47e5c, 0.00185);
    } else {
      scene.fog = new THREE.FogExp2(0x161d2e, 0.0024);
    }
    scene.background = skyTex;
    return skyTex;
  };

  const dispose = (): void => {
    for (const ch of activeChunks.values()) disposeChunk(ch);
    activeChunks.clear();
    road.length = 0;
    lampPositions.length = 0;
    sharedGeos.treeGeo.dispose();
    sharedGeos.grassGeo.dispose();
    skyGeo.dispose();
    lampGlowGeo.dispose();
    roadMat.dispose();
    terrainMat.dispose();
    guardrailMat.dispose();
    lampAndPropMat.dispose();
    warmGlowMat.dispose();
    treeMat.dispose();
    grassMat.dispose();
    skyMat.dispose();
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
    roadDistance,
    surfaceAt: (x: number, z: number) => math.sampleRoad(x, z).worldSurface,
    sampleRoad: math.sampleRoad,
    getTrackInfo: math.sampleRoad,
    spawn: {
      landstrasse: spStart.pos,
      doerfli: spMid.pos,
      aussicht: spVista.pos,
      heading: {
        landstrasse: spStart.heading,
        doerfli: spMid.heading,
        aussicht: spVista.heading,
      },
    },
    villageCenter: spMid.pos.clone(),
    lampPositions,
    wetUniforms,
    windowGlowMaterials: [warmGlowMat],
    lampHeadMaterial: warmGlowMat,
    lampGlows,
    grassUniforms,
    skyDome,
    preset,
    update,
    updateStream: (playerPos: THREE.Vector3, dt: number) => update(dt, playerPos),
    applyBiomeEnvironment,
    dispose,
    stats,
  };
}
