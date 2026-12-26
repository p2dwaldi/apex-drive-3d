import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * Sky-Loop Canyon · Orange Track — Theoretically Infinite Chunk-Streamed Hot-Wheels Stunt World
 * Drop-in structurally compatible with WorldRefs from src/world/swissWorld.ts.
 *
 * Designed for ALL vehicle types & track modes (Cars, Bikes, Drift, Cruise, Time Attack).
 * Budget target (live 12-chunk window = 900 m):
 *   - Draw Calls: <= 85 DC (typical: ~54 DC)
 *   - Triangles:  <= 65,000 Tris (typical: ~34,000 Tris)
 *   - Zero KHR_materials_transmission (clearcoat glossy molded orange stunt plastic only)
 *   - All emissive materials <= 0.44 (zero bloom whiteout)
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

export type SkyLoopSegmentKind = "sky-track" | "boost-zone" | "speed-ring" | "sky-ramp";

export interface EndlessSkyLoopInfo {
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
  onBoostPad: boolean;
  onSkyRamp: boolean;
  inSpeedRing: boolean;
  segmentKind: SkyLoopSegmentKind;
}

export interface EndlessHotWheelsSkyLoopWorldRefs {
  group: THREE.Group;
  road: RoadSample[];
  roadLength: number;
  heightAt: (x: number, z: number) => number;
  getHeightAt: (x: number, z: number) => number;
  getRoadHeight: (z: number) => number;
  getRoadCenterX: (z: number) => number;
  roadDistance: (x: number, z: number) => { d: number; idx: number };
  surfaceAt: (x: number, z: number) => "asphalt" | "cobble" | "grass";
  sampleRoad: (x: number, z: number) => EndlessSkyLoopInfo;
  getTrackInfo: (x: number, z: number) => EndlessSkyLoopInfo;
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
  speedMotes: THREE.InstancedMesh;
  update: (dt: number, carPos: THREE.Vector3) => void;
  updateStream: (playerPos: THREE.Vector3, dt: number) => void;
  applyBiomeEnvironment: (renderer: THREE.WebGLRenderer, scene: THREE.Scene) => Promise<THREE.Texture | null>;
  dispose: () => void;
  stats: Record<string, number>;
}

export interface EndlessHotWheelsSkyLoopOptions {
  seed?: number;
  chunkLength?: number;
  chunksBehind?: number;
  chunksAhead?: number;
  roadHalfWidth?: number;
}

// ---------------------------------------------------------------------------
// Deterministic Hash & Utility Helpers
// ---------------------------------------------------------------------------

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function hash1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2(x: number, y: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2(x * freq, y * freq) * amp;
    freq *= 2.02;
    amp *= 0.5;
  }
  return sum;
}

function getChunkSegmentKind(chunkIdx: number): SkyLoopSegmentKind {
  const mod = ((chunkIdx % 8) + 8) % 8;
  if (mod === 2 || mod === 6) return "speed-ring";
  if (mod === 1 || mod === 5) return "boost-zone";
  if (mod === 4) return "sky-ramp";
  return "sky-track";
}

// ---------------------------------------------------------------------------
// Deterministic C-infinity Infinite Stunt Spline (Zero Drift at 55+ km)
// ---------------------------------------------------------------------------

interface SkyLoopMath {
  roadHalfWidth: number;
  chunkLength: number;
  centerX: (z: number) => number;
  centerDX: (z: number) => number;
  centerD2X: (z: number) => number;
  centerY: (z: number) => number;
  centerDY: (z: number) => number;
  bankAngle: (z: number) => number;
  canyonFloorY: (x: number, z: number) => number;
  sampleRoad: (x: number, z: number) => EndlessSkyLoopInfo;
  heightAt: (x: number, z: number) => number;
}

function createSkyLoopMath(seed: number, chunkLength: number, roadHalfWidth: number): SkyLoopMath {
  const p1 = hash1(seed + 1.1) * Math.PI * 2;
  const p2 = hash1(seed + 2.3) * Math.PI * 2;
  const p3 = hash1(seed + 3.7) * Math.PI * 2;
  const py1 = hash1(seed + 5.1) * Math.PI * 2;
  const py2 = hash1(seed + 7.9) * Math.PI * 2;
  const py3 = hash1(seed + 11.3) * Math.PI * 2;

  // Sweeping Hot-Wheels canyon curves — strictly bounded (|x| <= 76 m even at 55 km!)
  const f1 = 0.0044;
  const a1 = 44.0;
  const f2 = 0.0098;
  const a2 = 21.0;
  const f3 = 0.0175;
  const a3 = 9.0;

  // Roller-coaster vertical undulations — strictly bounded (12 m .. 34 m above canyon floor)
  const fy1 = 0.0056;
  const ay1 = 7.2;
  const fy2 = 0.0124;
  const ay2 = 3.6;
  const fy3 = 0.0235;
  const ay3 = 1.4;
  const baseY = 22.0;

  const centerX = (z: number): number =>
    Math.sin(z * f1 + p1) * a1 +
    Math.sin(z * f2 + p2) * a2 +
    Math.cos(z * f3 + p3) * a3;

  const centerDX = (z: number): number =>
    Math.cos(z * f1 + p1) * (a1 * f1) +
    Math.cos(z * f2 + p2) * (a2 * f2) -
    Math.sin(z * f3 + p3) * (a3 * f3);

  const centerD2X = (z: number): number =>
    -Math.sin(z * f1 + p1) * (a1 * f1 * f1) -
    Math.sin(z * f2 + p2) * (a2 * f2 * f2) -
    Math.cos(z * f3 + p3) * (a3 * f3 * f3);

  const centerY = (z: number): number =>
    baseY +
    Math.sin(z * fy1 + py1) * ay1 +
    Math.cos(z * fy2 + py2) * ay2 +
    Math.sin(z * fy3 + py3) * ay3;

  const centerDY = (z: number): number =>
    Math.cos(z * fy1 + py1) * (ay1 * fy1) -
    Math.sin(z * fy2 + py2) * (ay2 * fy2) +
    Math.cos(z * fy3 + py3) * (ay3 * fy3);

  const bankAngle = (z: number): number => {
    const dx = centerDX(z);
    const d2x = centerD2X(z);
    const denom = Math.pow(1 + dx * dx, 1.5);
    const curv = d2x / denom;
    // Bank into the turn like a real Hot-Wheels banked stunt curve (up to ~14 deg)
    return clamp(-curv * 34.0, -0.24, 0.24);
  };

  const canyonFloorY = (x: number, z: number): number => {
    const n1 = Math.sin(x * 0.015 + z * 0.011) * 3.5;
    const n2 = Math.cos(x * 0.032 - z * 0.024) * 2.0;
    return -24.0 + n1 + n2;
  };

  const sampleRoad = (x: number, z: number): EndlessSkyLoopInfo => {
    const cx = centerX(z);
    const dx = centerDX(z);
    const d2x = centerD2X(z);
    const invLen = 1 / Math.hypot(dx, 1);
    const tx = dx * invLen;
    const tz = invLen;
    // Right-hand lateral normal in XZ plane
    const nx = tz;
    const nz = -tx;
    const lateralOffset = (x - cx) * invLen;
    const distance = Math.abs(lateralOffset);
    const curv = d2x * invLen * invLen * invLen;
    const bank = clamp(-curv * 34.0, -0.24, 0.24);
    const cy = centerY(z);
    const clampedU = clamp(lateralOffset, -roadHalfWidth, roadHalfWidth);
    const roadY = cy + Math.sin(bank) * clampedU;

    const chunkIdx = Math.floor(z / chunkLength);
    const localZ = ((z % chunkLength) + chunkLength) % chunkLength;
    const segKind = getChunkSegmentKind(chunkIdx);

    const onBoostPad =
      (segKind === "boost-zone" || segKind === "sky-ramp") &&
      distance < 2.2 &&
      ((localZ > 12 && localZ < 30) || (localZ > 44 && localZ < 62));

    const onSkyRamp = segKind === "sky-ramp" && distance < roadHalfWidth;
    const inSpeedRing =
      segKind === "speed-ring" &&
      (Math.abs(localZ - 24) < 5.5 || Math.abs(localZ - 54) < 5.5);

    let surface: "asphalt" | "shoulder" | "barrier" = "asphalt";
    let worldSurface: "asphalt" | "cobble" | "grass" = "asphalt";
    let surfaceY = roadY;

    if (distance <= roadHalfWidth - 0.55) {
      surface = "asphalt";
      worldSurface = "asphalt";
      surfaceY = roadY;
    } else if (distance <= roadHalfWidth + 0.65) {
      surface = "barrier";
      worldSurface = "cobble";
      // Raised molded orange-and-blue Hot-Wheels guide lip
      const lipT = clamp((distance - (roadHalfWidth - 0.55)) / 0.8, 0, 1);
      surfaceY = roadY + lipT * 0.95;
    } else {
      surface = "shoulder";
      worldSurface = "grass";
      // Smoothly drop toward canyon floor outside the elevated track deck
      const dropT = clamp((distance - (roadHalfWidth + 0.65)) / 10.0, 0, 1);
      const floorY = canyonFloorY(x, z);
      surfaceY = roadY * (1 - dropT) + floorY * dropT;
    }

    return {
      s: z,
      zCenter: z,
      centerX: cx,
      centerY: cy,
      lateralOffset,
      distance,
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
      onBoostPad,
      onSkyRamp,
      inSpeedRing,
      segmentKind: segKind,
    };
  };

  const heightAt = (x: number, z: number): number => sampleRoad(x, z).surfaceY;

  return {
    roadHalfWidth,
    chunkLength,
    centerX,
    centerDX,
    centerD2X,
    centerY,
    centerDY,
    bankAngle,
    canyonFloorY,
    sampleRoad,
    heightAt,
  };
}

// ---------------------------------------------------------------------------
// Procedural Headless-Safe DataTextures (0 DOM / 0 Canvas)
// ---------------------------------------------------------------------------

interface SkyLoopTextures {
  trackColor: THREE.DataTexture;
  trackNormal: THREE.DataTexture;
  trackRoughness: THREE.DataTexture;
  trackAO: THREE.DataTexture;
  mesaColor: THREE.DataTexture;
  mesaNormal: THREE.DataTexture;
  mesaAO: THREE.DataTexture;
  cloudTex: THREE.DataTexture;
  skyTex: THREE.DataTexture;
  owned: THREE.Texture[];
}

function createSkyLoopTextures(): SkyLoopTextures {
  const owned: THREE.Texture[] = [];

  // 1. Iconic Hot-Wheels Glossy Fiery-Orange Molded Stunt Track PBR Set (256x256)
  const sz = 256;
  const col = new Uint8Array(sz * sz * 4);
  const nrm = new Uint8Array(sz * sz * 4);
  const rgh = new Uint8Array(sz * sz * 4);
  const ao = new Uint8Array(sz * sz * 4);

  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      const u = x / (sz - 1); // across track width [0..1]
      const v = y / (sz - 1); // along track length [0..1]
      const idx = (y * sz + x) * 4;

      // Painted stunt-track orange over fine asphalt aggregate (matte, never chrome)
      const grain = (fbm2(u * 46, v * 46, 3) - 0.5) * 22;
      const grit = (hash2(x * 1.7, y * 1.3) - 0.5) * 16;
      const aggregate = (hash2(Math.floor(x * 0.55) + 3.1, Math.floor(y * 0.55) + 7.7) - 0.5) * 10;
      let r = 214 + grain + grit + aggregate;
      let g = 78 + grain * 0.55 + grit * 0.4 + aggregate * 0.4;
      let b = 16 + grain * 0.18 + grit * 0.12;

      // Twin crisp white & golden-yellow racing centerlines
      const distCenter = Math.abs(u - 0.5);
      const isWhiteLine = Math.abs(distCenter - 0.022) < 0.008;
      const isYellowLine = Math.abs(distCenter - 0.042) < 0.007;
      // Subtle dashed lane guides at u = 0.25 and u = 0.75
      const isSideDash = (Math.abs(u - 0.22) < 0.006 || Math.abs(u - 0.78) < 0.006) && ((v * 6) % 1) < 0.55;
      // Shoulder bevel darkening near rails
      const edgeDist = Math.min(u, 1 - u);
      const edgeAO = clamp(edgeDist / 0.11, 0.45, 1.0);
      // Expansion joint every track section
      const seamJoint = Math.abs(((v * 2) % 1) - 0.5) < 0.012;

      // Matte painted asphalt: high roughness, slight grain variation
      let rough = 214 + grit * 0.6 + aggregate * 0.4;
      const micro = (hash2(x * 3.3 + 1.1, y * 2.9 + 4.4) - 0.5) * 34;
      const micro2 = (fbm2(u * 64, v * 64, 2) - 0.5) * 28;
      let nx = 128 + micro + micro2;
      let ny = 128 + (hash2(x * 2.1 + 8.2, y * 3.7 + 1.6) - 0.5) * 34 + micro2 * 0.6;

      if (isWhiteLine) {
        r = 232;
        g = 228;
        b = 216;
        rough = 206;
      } else if (isYellowLine || isSideDash) {
        r = 226;
        g = 184;
        b = 36;
        rough = 208;
      }

      if (seamJoint) {
        r *= 0.78;
        g *= 0.78;
        b *= 0.78;
        ny -= 18;
        rough = 228;
      }

      const aoVal = Math.round(clamp(edgeAO * (seamJoint ? 0.72 : 1.0) * (0.94 + (grain / 22) * 0.04), 0.35, 1.0) * 255);

      col[idx] = clamp(Math.round(r * (0.86 + 0.14 * edgeAO)), 0, 255);
      col[idx + 1] = clamp(Math.round(g * (0.86 + 0.14 * edgeAO)), 0, 255);
      col[idx + 2] = clamp(Math.round(b * (0.86 + 0.14 * edgeAO)), 0, 255);
      col[idx + 3] = 255;

      nrm[idx] = clamp(Math.round(nx), 0, 255);
      nrm[idx + 1] = clamp(Math.round(ny), 0, 255);
      nrm[idx + 2] = 246;
      nrm[idx + 3] = 255;

      const rv = clamp(Math.round(rough), 190, 245);
      rgh[idx] = rv;
      rgh[idx + 1] = rv;
      rgh[idx + 2] = rv;
      rgh[idx + 3] = 255;

      ao[idx] = aoVal;
      ao[idx + 1] = aoVal;
      ao[idx + 2] = aoVal;
      ao[idx + 3] = 255;
    }
  }

  const mkTex = (data: Uint8Array, w: number, h: number, srgb: boolean, repeatX = 1, repeatY = 1): THREE.DataTexture => {
    const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeatX, repeatY);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    owned.push(t);
    return t;
  };

  const trackColor = mkTex(col, sz, sz, true, 1, 6);
  const trackNormal = mkTex(nrm, sz, sz, false, 1, 6);
  const trackRoughness = mkTex(rgh, sz, sz, false, 1, 6);
  const trackAO = mkTex(ao, sz, sz, false, 1, 6);

  // 2. Layered Red-Rock Sandstone Mesa PBR Set (128x128)
  const msz = 128;
  const mCol = new Uint8Array(msz * msz * 4);
  const mNrm = new Uint8Array(msz * msz * 4);
  const mAO = new Uint8Array(msz * msz * 4);
  for (let y = 0; y < msz; y++) {
    for (let x = 0; x < msz; x++) {
      const u = x / (msz - 1);
      const v = y / (msz - 1);
      const idx = (y * msz + x) * 4;
      // Irregular fractured red-sandstone: broken strata, vertical cracks, high-frequency grain
      const warp = fbm2(u * 3.2, v * 2.4, 3);
      const strataWave = Math.sin((v * 9.0 + warp * 1.8 + fbm2(u * 7, v * 3, 2) * 0.7) * Math.PI);
      const strata = strataWave * 0.5 + 0.5;
      const ledge = Math.pow(clamp(1.0 - Math.abs(strataWave), 0, 1), 3.0);
      const crackField = Math.abs(fbm2(u * 6.5 + 2.0, v * 11.0, 3) - 0.5);
      const crack = crackField < 0.045 ? 1 : 0;
      const grit = fbm2(u * 38, v * 38, 3);
      const grain = (hash2(x * 2.3, y * 1.9) - 0.5);
      const fracture = fbm2(u * 16 + 5.0, v * 16, 2);
      // Warm red sandstone / burnt sienna / ochre, darkened in cracks and under ledges
      let r = 156 + strata * 52 + (grit - 0.5) * 36 + grain * 18 - ledge * 28 - crack * 46;
      let g = 72 + strata * 32 + (grit - 0.5) * 22 + grain * 12 - ledge * 16 - crack * 28;
      let b = 42 + strata * 16 + (grit - 0.5) * 14 + grain * 8 - ledge * 10 - crack * 16;
      if (fracture > 0.62) {
        r += 14;
        g += 8;
        b += 4;
      }
      const aoV = Math.round(clamp(0.62 + strata * 0.22 + grit * 0.1 - crack * 0.28 - ledge * 0.12, 0.32, 1.0) * 255);

      mCol[idx] = clamp(Math.round(r), 0, 255);
      mCol[idx + 1] = clamp(Math.round(g), 0, 255);
      mCol[idx + 2] = clamp(Math.round(b), 0, 255);
      mCol[idx + 3] = 255;

      const nxm = (grit - 0.5) * 70 + grain * 36 + (fracture - 0.5) * 28;
      const nym = Math.cos((v * 9.0 + warp * 1.8) * Math.PI) * 46 + (grit - 0.5) * 40 + crack * 30;
      mNrm[idx] = clamp(Math.round(128 + nxm), 0, 255);
      mNrm[idx + 1] = clamp(Math.round(128 + nym), 0, 255);
      mNrm[idx + 2] = 228;
      mNrm[idx + 3] = 255;

      mAO[idx] = aoV;
      mAO[idx + 1] = aoV;
      mAO[idx + 2] = aoV;
      mAO[idx + 3] = 255;
    }
  }
  const mesaColor = mkTex(mCol, msz, msz, true, 3, 3);
  const mesaNormal = mkTex(mNrm, msz, msz, false, 3, 3);
  const mesaAO = mkTex(mAO, msz, msz, false, 3, 3);

  // 3. Soft Sunlit Cloud Deck Texture (128x128)
  const csz = 128;
  const cData = new Uint8Array(csz * csz * 4);
  for (let y = 0; y < csz; y++) {
    for (let x = 0; x < csz; x++) {
      const u = x / (csz - 1);
      const v = y / (csz - 1);
      const idx = (y * csz + x) * 4;
      const n = fbm2(u * 6, v * 6, 3);
      const billow = clamp((n - 0.28) * 1.9, 0, 1);
      // Warm golden-white sunlit cloud tops
      cData[idx] = Math.round(252 - (1 - billow) * 16);
      cData[idx + 1] = Math.round(240 - (1 - billow) * 26);
      cData[idx + 2] = Math.round(226 - (1 - billow) * 32);
      cData[idx + 3] = Math.round(billow * 175);
    }
  }
  const cloudTex = mkTex(cData, csz, csz, true, 5, 5);

  // 4. Sunlit Red-Rock Canyon Sky Dome Gradient (128x64)
  const sw = 128;
  const sh = 64;
  const sData = new Uint8Array(sw * sh * 4);
  for (let y = 0; y < sh; y++) {
    const v = y / (sh - 1); // 0 = bottom, 1 = zenith
    for (let x = 0; x < sw; x++) {
      const u = x / (sw - 1);
      const idx = (y * sw + x) * 4;
      // Crisp sunlit azure zenith -> warm golden peach horizon -> terracotta canyon glow below
      let r: number;
      let g: number;
      let b: number;
      if (v > 0.5) {
        const t = (v - 0.5) * 2; // 0 horizon .. 1 zenith
        r = 250 * (1 - t) + 38 * t;
        g = 198 * (1 - t) + 122 * t;
        b = 148 * (1 - t) + 224 * t;
      } else {
        const t = v * 2; // 0 nadir .. 1 horizon
        r = 172 * (1 - t) + 250 * t;
        g = 94 * (1 - t) + 198 * t;
        b = 64 * (1 - t) + 148 * t;
      }
      // Subtle warm sun glow near u = 0.25, v = 0.66
      const dSun = Math.hypot((u - 0.25) * 2.4, (v - 0.66) * 2.0);
      const sunGlow = Math.exp(-dSun * dSun * 14) * 58;
      sData[idx] = clamp(Math.round(r + sunGlow), 0, 255);
      sData[idx + 1] = clamp(Math.round(g + sunGlow * 0.85), 0, 255);
      sData[idx + 2] = clamp(Math.round(b + sunGlow * 0.5), 0, 255);
      sData[idx + 3] = 255;
    }
  }
  const skyTex = new THREE.DataTexture(sData, sw, sh, THREE.RGBAFormat);
  skyTex.mapping = THREE.EquirectangularReflectionMapping;
  skyTex.colorSpace = THREE.SRGBColorSpace;
  skyTex.needsUpdate = true;
  owned.push(skyTex);

  return {
    trackColor,
    trackNormal,
    trackRoughness,
    trackAO,
    mesaColor,
    mesaNormal,
    mesaAO,
    cloudTex,
    skyTex,
    owned,
  };
}

// ---------------------------------------------------------------------------
// Geometry Normalization & Merging Helpers (100% safe for mergeGeometries)
// ---------------------------------------------------------------------------

function normalizeGeo(raw: THREE.BufferGeometry, colorHex?: number): THREE.BufferGeometry {
  const geo = raw.index ? raw.toNonIndexed() : raw.clone();
  if (raw !== geo) raw.dispose();

  if (!geo.getAttribute("normal")) geo.computeVertexNormals();
  const count = geo.getAttribute("position").count;

  if (!geo.getAttribute("uv")) {
    const uvArr = new Float32Array(count * 2);
    geo.setAttribute("uv", new THREE.BufferAttribute(uvArr, 2));
  }
  if (!geo.getAttribute("uv1")) {
    const uv = geo.getAttribute("uv");
    geo.setAttribute("uv1", new THREE.BufferAttribute(new Float32Array(uv.array), 2));
  }

  const colArr = new Float32Array(count * 3);
  if (colorHex !== undefined) {
    const c = new THREE.Color(colorHex);
    for (let i = 0; i < count; i++) {
      colArr[i * 3] = c.r;
      colArr[i * 3 + 1] = c.g;
      colArr[i * 3 + 2] = c.b;
    }
  } else {
    colArr.fill(1);
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colArr, 3));

  for (const key of Object.keys(geo.attributes)) {
    if (key !== "position" && key !== "normal" && key !== "uv" && key !== "uv1" && key !== "color") {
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

function countGeoTris(geo: THREE.BufferGeometry): number {
  const idx = geo.index;
  if (idx) return Math.floor(idx.count / 3);
  const pos = geo.getAttribute("position");
  return pos ? Math.floor(pos.count / 3) : 0;
}

function buildOrientedBox(
  math: SkyLoopMath,
  z: number,
  u: number,
  dy: number,
  w: number,
  h: number,
  l: number,
  colorHex: number,
  tiltX = 0,
  followBank = true,
): THREE.BufferGeometry {
  const cx = math.centerX(z);
  const dx = math.centerDX(z);
  const invLen = 1 / Math.hypot(dx, 1);
  const tx = dx * invLen;
  const tz = invLen;
  const nx = tz;
  const nz = -tx;
  const bank = followBank ? math.bankAngle(z) : 0;
  const cy = math.centerY(z) + Math.sin(bank) * u + dy;

  const box = new THREE.BoxGeometry(w, h, l);
  const mat = new THREE.Matrix4();
  const heading = Math.atan2(tx, tz);
  const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
  const qBank = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), bank);
  const qTilt = tiltX !== 0
    ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), tiltX)
    : new THREE.Quaternion();
  // Follow the road pitch: boxes were yaw+bank only, so long girders stayed level and
  // punched triangular wedges up through the banked deck on climbs and drops.
  const pitch = Math.atan2(math.centerDY(z), Math.hypot(dx, 1));
  const qPitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -pitch);
  const q = qYaw.multiply(qPitch).multiply(qBank).multiply(qTilt);
  const pos = new THREE.Vector3(cx + nx * u, cy, z + nz * u);
  mat.compose(pos, q, new THREE.Vector3(1, 1, 1));
  box.applyMatrix4(mat);
  return normalizeGeo(box, colorHex);
}

// ---------------------------------------------------------------------------
// Chunk Builder (12 live chunks x 75 m = 900 m active window)
// ---------------------------------------------------------------------------

interface SkyLoopMaterials {
  trackMat: THREE.MeshPhysicalMaterial;
  structMat: THREE.MeshStandardMaterial;
  boostMat: THREE.MeshStandardMaterial;
  mesaMat: THREE.MeshStandardMaterial;
}

interface SkyLoopChunk {
  idx: number;
  zStart: number;
  zEnd: number;
  group: THREE.Group;
  disposables: THREE.BufferGeometry[];
  samples: RoadSample[];
  lampAnchors: THREE.Vector3[];
  drawCalls: number;
  triangles: number;
}

function buildTrackRibbon(
  math: SkyLoopMath,
  zStart: number,
  chunkLen: number,
  steps: number,
): THREE.BufferGeometry {
  const hw = math.roadHalfWidth;
  // Cross-section with glossy flat deck + bevelled inner lip
  const profileU = [-hw, -hw + 0.55, 0, hw - 0.55, hw];
  const profileY = [0.22, 0.0, 0.0, 0.0, 0.22];
  const cols = profileU.length;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const z = zStart + t * chunkLen;
    const cx = math.centerX(z);
    const cy = math.centerY(z);
    const dx = math.centerDX(z);
    const invLen = 1 / Math.hypot(dx, 1);
    const tx = dx * invLen;
    const tz = invLen;
    const nx = tz;
    const nz = -tx;
    const bank = math.bankAngle(z);
    const sinB = Math.sin(bank);
    const cosB = Math.cos(bank);

    for (let j = 0; j < cols; j++) {
      const u = profileU[j];
      const py = profileY[j];
      const px = cx + nx * (u * cosB);
      const pz = z + nz * (u * cosB);
      const y = cy + u * sinB + py * cosB;
      positions.push(px, y, pz);
      uvs.push((u + hw) / (2 * hw), t);
    }
  }

  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = (i + 1) * cols + j + 1;
      const d = i * cols + j + 1;
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return normalizeGeo(geo, 0xffffff);
}


function buildSandstoneCliff(
  mx: number,
  baseY: number,
  mz: number,
  topRadius: number,
  botRadius: number,
  mesaH: number,
  seed: number,
): THREE.BufferGeometry {
  const radial = 14;
  const rings = 7;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const radiusAt = (ring: number, k: number): number => {
    const t = ring / (rings - 1);
    const ang = (k / radial) * Math.PI * 2;
    const taper = botRadius * (1 - t) + topRadius * (0.72 + 0.18 * Math.sin(t * Math.PI)) * t;
    const jag = (fbm2(Math.cos(ang) * 2.4 + seed, Math.sin(ang) * 2.4 + t * 3.1, 3) - 0.5) * 0.42;
    const ledge = (ring % 2 === 0 ? 0.08 : -0.05) * (0.6 + hash1(seed + ring * 3.7 + k * 1.3));
    const spur = hash1(seed * 1.7 + k * 4.9) > 0.78 ? 0.16 : 0;
    return Math.max(1.2, taper * (1 + jag + ledge + spur));
  };

  for (let ring = 0; ring < rings; ring++) {
    const t = ring / (rings - 1);
    const y = baseY + t * mesaH + (ring > 0 && ring < rings - 1 ? (hash1(seed + ring * 8.1) - 0.5) * mesaH * 0.04 : 0);
    for (let k = 0; k <= radial; k++) {
      const kk = k % radial;
      const ang = (kk / radial) * Math.PI * 2 + seed * 0.15;
      const rad = radiusAt(ring, kk);
      const ox = (hash1(seed + ring * 2.2 + kk) - 0.5) * 0.8;
      const oz = (hash1(seed + ring * 3.3 + kk * 1.7) - 0.5) * 0.8;
      positions.push(mx + Math.cos(ang) * rad + ox, y, mz + Math.sin(ang) * rad * (0.82 + hash1(seed + 4.4) * 0.3) + oz);
      uvs.push(k / radial, t * 2.2);
    }
  }
  const cols = radial + 1;
  for (let ring = 0; ring < rings - 1; ring++) {
    for (let k = 0; k < radial; k++) {
      const a = ring * cols + k;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }
  // Broken cap
  const capCenter = positions.length / 3;
  const topY = baseY + mesaH;
  positions.push(mx, topY + 0.4, mz);
  uvs.push(0.5, 1);
  const topRing = (rings - 1) * cols;
  for (let k = 0; k < radial; k++) {
    indices.push(capCenter, topRing + k, topRing + k + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const flat = geo.toNonIndexed();
  geo.dispose();
  flat.computeVertexNormals();
  const shade = 0.92 + hash1(seed) * 0.08;
  const colored = normalizeGeo(flat, 0xffffff);
  const col = colored.getAttribute("color");
  const pos = colored.getAttribute("position");
  for (let i = 0; i < col.count; i++) {
    const yy = (pos.getY(i) - baseY) / Math.max(1, mesaH);
    const band = 0.86 + 0.14 * Math.sin(yy * Math.PI * 8 + seed);
    col.setXYZ(i, shade * band, shade * band * 0.96, shade * band * 0.92);
  }
  return colored;
}

function buildSkyLoopChunk(
  idx: number,
  chunkLen: number,
  math: SkyLoopMath,
  mats: SkyLoopMaterials,
): SkyLoopChunk {
  const zStart = idx * chunkLen;
  const zEnd = zStart + chunkLen;
  const segKind = getChunkSegmentKind(idx);
  const hw = math.roadHalfWidth;

  const group = new THREE.Group();
  group.name = `sky_loop_chunk_${idx}`;
  const disposables: THREE.BufferGeometry[] = [];
  const samples: RoadSample[] = [];
  const lampAnchors: THREE.Vector3[] = [];
  let drawCalls = 0;
  let triangles = 0;

  // Road samples for WorldRefs.road (every 7.5 m -> 10 samples/chunk)
  const sampleSteps = 10;
  for (let i = 0; i < sampleSteps; i++) {
    const z = zStart + (i / sampleSteps) * chunkLen;
    const cx = math.centerX(z);
    const info = math.sampleRoad(cx, z);
    samples.push({
      x: cx,
      z,
      tx: info.tx,
      tz: info.tz,
      nx: info.nx,
      nz: info.nz,
      y: info.centerY,
      s: z,
      curv: info.curvature,
    });
  }

  // 1. Iconic Glossy Orange Molded Track Deck (1 DC)
  const deckGeo = buildTrackRibbon(math, zStart, chunkLen, 16);
  disposables.push(deckGeo);
  const deckMesh = new THREE.Mesh(deckGeo, mats.trackMat);
  deckMesh.receiveShadow = true;
  group.add(deckMesh);
  drawCalls += 1;
  triangles += countGeoTris(deckGeo);

  // 2. Merged Structural Mesh: Raised Orange-and-Blue Guide Rails, Underside Box Girder, Steel Pylon Trusses, Speed-Ring Arch Frames (1 DC)
  const structGeos: THREE.BufferGeometry[] = [];
  const boostGeos: THREE.BufferGeometry[] = [];

  // Continuous segmented raised safety guide rails (orange inner + Hot-Wheels blue snap-connectors) + underside girder
  const railSegs = 8;
  const segL = chunkLen / railSegs + 0.35;
  for (let i = 0; i < railSegs; i++) {
    const zMid = zStart + (i + 0.5) * (chunkLen / railSegs);
    const steelSegment = i % 2 === 0;
    const railColor = steelSegment ? 0x8e959c : 0xa39c90; // brushed steel / weathered concrete
    // Left & Right raised safety barriers (steel beam over concrete base)
    structGeos.push(buildOrientedBox(math, zMid, -(hw + 0.24), 0.62, 0.38, 0.46, segL, railColor));
    structGeos.push(buildOrientedBox(math, zMid, +(hw + 0.24), 0.62, 0.38, 0.46, segL, railColor));
    structGeos.push(buildOrientedBox(math, zMid, -(hw + 0.24), 0.22, 0.46, 0.40, segL, 0x9a948a));
    structGeos.push(buildOrientedBox(math, zMid, +(hw + 0.24), 0.22, 0.46, 0.40, segL, 0x9a948a));
    // Safety chevron accents on the inner barrier face (amber / charcoal alternating)
    const chev = i % 2 === 0 ? 0xd9a21a : 0x2c3136;
    structGeos.push(buildOrientedBox(math, zMid, -(hw + 0.02), 0.64, 0.06, 0.28, segL * 0.42, chev));
    structGeos.push(buildOrientedBox(math, zMid, +(hw + 0.02), 0.64, 0.06, 0.28, segL * 0.42, chev));
    // Dark steel structural spine girder underneath the deck, dropped so it stays below the surface
    structGeos.push(buildOrientedBox(math, zMid, 0, -0.92, hw * 1.42, 0.72, segL, 0x3a424c));
  }

  // Structural steel pylon trusses reaching down into the red-rock canyon (2 per chunk)
  for (const localZ of [18.75, 56.25]) {
    const z = zStart + localZ;
    const cy = math.centerY(z);
    const floorY = math.canyonFloorY(math.centerX(z), z);
    const pierH = clamp(cy - floorY + 6.0, 20.0, 68.0);
    // Twin vertical steel truss legs + crossbeam
    structGeos.push(buildOrientedBox(math, z, -3.8, -pierH * 0.5 - 1.6, 0.95, pierH, 0.95, 0x3b495c, 0, false));
    structGeos.push(buildOrientedBox(math, z, +3.8, -pierH * 0.5 - 1.6, 0.95, pierH, 0.95, 0x3b495c, 0, false));
    structGeos.push(buildOrientedBox(math, z, 0, -4.2, 8.6, 0.75, 0.85, 0x4b5c72, 0, false));
    structGeos.push(buildOrientedBox(math, z, 0, -14.0, 8.4, 0.65, 0.75, 0x4b5c72, 0, false));
  }

  // Stunt Highlights per segmentKind
  if (segKind === "boost-zone" || segKind === "sky-ramp") {
    // Glowing cyan & gold Boost-Pad Chevrons embedded flush in the center of the track
    for (const baseZ of [14, 21, 28, 46, 53, 60]) {
      const z = zStart + baseZ;
      const colHex = baseZ % 2 === 0 ? 0x00e5ff : 0xffcc22;
      // Left & right angled chevron wings + glowing side edge trim
      boostGeos.push(buildOrientedBox(math, z, -1.05, 0.06, 1.85, 0.05, 0.75, colHex));
      boostGeos.push(buildOrientedBox(math, z, +1.05, 0.06, 1.85, 0.05, 0.75, colHex));
      boostGeos.push(buildOrientedBox(math, z + 0.55, 0, 0.065, 1.45, 0.05, 0.65, 0x00f0ff));
    }
    if (segKind === "sky-ramp") {
      // Sweeping launch side-fins along the sky-ramp crest
      for (const localZ of [20, 38, 56]) {
        const z = zStart + localZ;
        structGeos.push(buildOrientedBox(math, z, -(hw + 0.65), 1.4, 0.35, 2.1, 4.2, 0x7d858e));
        structGeos.push(buildOrientedBox(math, z, +(hw + 0.65), 1.4, 0.35, 2.1, 4.2, 0x7d858e));
        boostGeos.push(buildOrientedBox(math, z, -(hw + 0.45), 2.55, 0.22, 0.28, 3.8, 0xffcc22));
        boostGeos.push(buildOrientedBox(math, z, +(hw + 0.45), 2.55, 0.22, 0.28, 3.8, 0xffcc22));
        const cx = math.centerX(z);
        const cy = math.centerY(z);
        lampAnchors.push(new THREE.Vector3(cx, cy + 3.2, z));
      }
    }
  }

  if (segKind === "speed-ring") {
    // Giant glowing overhead Speed Rings & Stunt Arches (vertical loop-ring gates you blast right through!)
    for (const localZ of [24, 54]) {
      const z = zStart + localZ;
      const cx = math.centerX(z);
      const cy = math.centerY(z);
      const dx = math.centerDX(z);
      const invLen = 1 / Math.hypot(dx, 1);
      const heading = Math.atan2(dx * invLen, invLen);
      const bank = math.bankAngle(z);

      // Outer sculpted Hot-Wheels blue/orange structural arch ring
      const outerRing = new THREE.TorusGeometry(hw + 1.65, 0.58, 7, 18, Math.PI * 1.18);
      outerRing.rotateZ(-Math.PI * 0.09);
      const mOuter = new THREE.Matrix4();
      const q = new THREE.Quaternion()
        .setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading)
        .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -bank));
      mOuter.compose(new THREE.Vector3(cx, cy + 1.25, z), q, new THREE.Vector3(1, 1, 1));
      outerRing.applyMatrix4(mOuter);
      structGeos.push(normalizeGeo(outerRing, 0x1868e8));

      // Inner luminous cyan-gold speed ring trim
      const innerRing = new THREE.TorusGeometry(hw + 1.05, 0.22, 6, 18, Math.PI * 1.14);
      innerRing.rotateZ(-Math.PI * 0.07);
      innerRing.applyMatrix4(mOuter);
      boostGeos.push(normalizeGeo(innerRing, localZ === 24 ? 0x00e5ff : 0xffaa18));

      // Embedded threshold boost strip right under the speed ring
      boostGeos.push(buildOrientedBox(math, z, 0, 0.055, hw * 1.4, 0.05, 1.1, 0x00e5ff));
      lampAnchors.push(new THREE.Vector3(cx, cy + hw + 1.8, z));
    }
  } else {
    // Subtle overhead guide beacons on standard chunks for lampGlows continuity
    const zMid = zStart + chunkLen * 0.5;
    lampAnchors.push(new THREE.Vector3(math.centerX(zMid), math.centerY(zMid) + 2.4, zMid));
  }

  const mergedStruct = safeMergeAndDispose(structGeos);
  if (mergedStruct) {
    disposables.push(mergedStruct);
    const m = new THREE.Mesh(mergedStruct, mats.structMat);
    m.castShadow = false;
    m.receiveShadow = true;
    group.add(m);
    drawCalls += 1;
    triangles += countGeoTris(mergedStruct);
  }

  const mergedBoost = safeMergeAndDispose(boostGeos);
  if (mergedBoost) {
    disposables.push(mergedBoost);
    const m = new THREE.Mesh(mergedBoost, mats.boostMat);
    group.add(m);
    drawCalls += 1;
    triangles += countGeoTris(mergedBoost);
  }

  // 3. Sunlit Red-Rock Mesa Canyon Buttes flanking both sides (1 DC)
  const mesaGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const hVal = hash1(idx * 19.3 + i * 7.1);
    const hVal2 = hash1(idx * 31.7 + i * 11.9);
    const z = zStart + (i + 0.5) * (chunkLen / 4);
    const cx = math.centerX(z);
    const dist = 34 + hVal * 52;
    const mx = cx + side * dist;
    const topRadius = 7 + hVal2 * 14;
    const botRadius = topRadius * (1.45 + hVal * 0.35);
    const mesaH = 30 + hVal2 * 46;
    const baseFloor = math.canyonFloorY(mx, z) - 6.0;

    // Fractured layered red-sandstone cliff (irregular silhouette, stepped ledges)
    mesaGeos.push(buildSandstoneCliff(mx, baseFloor, z, topRadius, botRadius, mesaH, idx * 17.3 + i * 5.9));
  }

  const mergedMesa = safeMergeAndDispose(mesaGeos);
  if (mergedMesa) {
    disposables.push(mergedMesa);
    const m = new THREE.Mesh(mergedMesa, mats.mesaMat);
    m.receiveShadow = true;
    group.add(m);
    drawCalls += 1;
    triangles += countGeoTris(mergedMesa);
  }

  return {
    idx,
    zStart,
    zEnd,
    group,
    disposables,
    samples,
    lampAnchors,
    drawCalls,
    triangles,
  };
}

// ---------------------------------------------------------------------------
// Public World Builder
// ---------------------------------------------------------------------------

export function buildEndlessHotWheelsSkyLoop(
  _assets?: LoadedAssetsLike,
  options: EndlessHotWheelsSkyLoopOptions = {},
): EndlessHotWheelsSkyLoopWorldRefs {
  const seed = options.seed ?? 7711;
  const chunkLen = options.chunkLength ?? 75;
  const chunksBehind = options.chunksBehind ?? 2;
  const chunksAhead = options.chunksAhead ?? 9;
  const roadHalfWidth = options.roadHalfWidth ?? 6.2;

  const math = createSkyLoopMath(seed, chunkLen, roadHalfWidth);
  const tex = createSkyLoopTextures();

  // Materials (0 transmission, emissive <= 0.44, real AO maps)
  const trackMat = new THREE.MeshPhysicalMaterial({
    map: tex.trackColor,
    normalMap: tex.trackNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: tex.trackRoughness,
    aoMap: tex.trackAO,
    aoMapIntensity: 0.85,
    roughness: 0.74,
    metalness: 0.06,
    clearcoat: 0.0,
    clearcoatRoughness: 0.85,
    vertexColors: true,
  });

  const structMat = new THREE.MeshStandardMaterial({
    aoMap: tex.trackAO,
    aoMapIntensity: 0.5,
    roughness: 0.36,
    metalness: 0.42,
    vertexColors: true,
  });

  const boostMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.43,
    roughness: 0.22,
    metalness: 0.15,
    vertexColors: true,
  });

  const mesaMat = new THREE.MeshStandardMaterial({
    map: tex.mesaColor,
    normalMap: tex.mesaNormal,
    normalScale: new THREE.Vector2(1.35, 1.35),
    aoMap: tex.mesaAO,
    aoMapIntensity: 0.9,
    roughness: 0.9,
    metalness: 0.02,
    vertexColors: true,
  });

  const mats: SkyLoopMaterials = { trackMat, structMat, boostMat, mesaMat };

  const group = new THREE.Group();
  group.name = "EndlessHotWheelsSkyLoop";

  const chunksRoot = new THREE.Group();
  chunksRoot.name = "SkyLoopChunksRoot";
  group.add(chunksRoot);

  // Global Sunlit Canyon Sky Dome (1 DC)
  const skyGeo = new THREE.SphereGeometry(680, 24, 14);
  const skyMat = new THREE.MeshBasicMaterial({
    map: tex.skyTex,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.frustumCulled = false;
  group.add(skyDome);

  // Soft Sunlit Cloud Deck below the canyon track (1 DC, alpha-blended, 0 transmission)
  const cloudGeo = new THREE.PlaneGeometry(1100, 1100, 1, 1);
  cloudGeo.rotateX(-Math.PI / 2);
  const cloudMat = new THREE.MeshBasicMaterial({
    map: tex.cloudTex,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
  });
  const cloudDeck = new THREE.Mesh(cloudGeo, cloudMat);
  cloudDeck.position.y = -18.0;
  group.add(cloudDeck);

  // Warm Terracotta Canyon Floor plane far below clouds (1 DC)
  const floorGeo = new THREE.PlaneGeometry(1200, 1200, 1, 1);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = new THREE.MeshStandardMaterial({
    map: tex.mesaColor,
    aoMap: tex.mesaAO,
    color: 0xc9744d,
    roughness: 0.95,
    metalness: 0.0,
  });
  const canyonFloor = new THREE.Mesh(floorGeo, floorMat);
  canyonFloor.position.y = -32.0;
  group.add(canyonFloor);

  // Instanced Lamp Glows (WorldRefs compatibility, 1 DC)
  const MAX_GLOWS = 64;
  const lampGlowGeo = new THREE.PlaneGeometry(1.8, 1.8);
  const lampGlowMat = new THREE.MeshBasicMaterial({
    color: 0xffe4a0,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const lampGlows = new THREE.InstancedMesh(lampGlowGeo, lampGlowMat, MAX_GLOWS);
  lampGlows.count = 0;
  lampGlows.frustumCulled = false;
  group.add(lampGlows);

  // Zero-Allocation Sunlit Canyon Speed Motes (1 DC)
  const MOTE_COUNT = 120;
  const moteGeo = new THREE.PlaneGeometry(0.14, 0.95);
  const moteMat = new THREE.MeshBasicMaterial({
    color: 0xffe8b5,
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const speedMotes = new THREE.InstancedMesh(moteGeo, moteMat, MOTE_COUNT);
  speedMotes.frustumCulled = false;
  group.add(speedMotes);

  const moteOffsets = new Float32Array(MOTE_COUNT * 4);
  for (let i = 0; i < MOTE_COUNT; i++) {
    moteOffsets[i * 4] = (hash1(i * 3.1 + seed) - 0.5) * 44;
    moteOffsets[i * 4 + 1] = hash1(i * 5.7 + seed) * 16 - 2;
    moteOffsets[i * 4 + 2] = (hash1(i * 9.3 + seed) - 0.5) * 70;
    moteOffsets[i * 4 + 3] = 6 + hash1(i * 13.7 + seed) * 10;
  }

  const GLOBAL_DC = 5; // skyDome, cloudDeck, canyonFloor, lampGlows, speedMotes
  const GLOBAL_TRIS =
    countGeoTris(skyGeo) +
    countGeoTris(cloudGeo) +
    countGeoTris(floorGeo) +
    MOTE_COUNT * 2;

  const activeChunks = new Map<number, SkyLoopChunk>();
  const road: RoadSample[] = [];
  const lampPositions: THREE.Vector3[] = [];
  const dummy = new THREE.Object3D();

  const wetUniforms = { uWetness: { value: 0.0 } };
  const grassUniforms = {
    uTime: { value: 0 },
    uCar: { value: new THREE.Vector3() },
    uWind: { value: 0.65 },
  };

  let currentCenterChunk = Number.NaN;
  let totalGeneratedChunks = 0;
  let recycledChunks = 0;
  let motePhase = 0;

  const stats: Record<string, number> = {
    chunkLength: chunkLen,
    windowLengthM: (chunksBehind + chunksAhead + 1) * chunkLen,
    activeChunks: 0,
    recycledChunks: 0,
    totalGeneratedChunks: 0,
    drawCalls: 0,
    triangles: 0,
    playerS: 0,
  };

  const rebuildSlidingState = (): void => {
    road.length = 0;
    lampPositions.length = 0;
    let dc = GLOBAL_DC;
    let tris = GLOBAL_TRIS;

    const sorted = Array.from(activeChunks.values()).sort((a, b) => a.idx - b.idx);
    for (const ch of sorted) {
      for (const s of ch.samples) road.push(s);
      for (const lp of ch.lampAnchors) lampPositions.push(lp);
      dc += ch.drawCalls;
      tris += ch.triangles;
    }

    const glowCount = Math.min(lampPositions.length, MAX_GLOWS);
    lampGlows.count = glowCount;
    for (let i = 0; i < glowCount; i++) {
      dummy.position.copy(lampPositions[i]);
      dummy.rotation.set(0, 0, 0);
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

  const disposeChunk = (ch: SkyLoopChunk): void => {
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
        const ch = buildSkyLoopChunk(idx, chunkLen, math, mats);
        activeChunks.set(idx, ch);
        chunksRoot.add(ch.group);
        totalGeneratedChunks += 1;
      }
    }

    rebuildSlidingState();
  };

  syncChunks(0);

  const mkSpawn = (z: number): { pos: THREE.Vector3; heading: number } => {
    const cx = math.centerX(z);
    const dx = math.centerDX(z);
    const invLen = 1 / Math.hypot(dx, 1);
    const y = math.heightAt(cx, z);
    return { pos: new THREE.Vector3(cx, y, z), heading: Math.atan2(dx * invLen, invLen) };
  };
  const spStart = mkSpawn(15);
  const spBoost = mkSpawn(95);
  const spRing = mkSpawn(170);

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

    skyDome.position.set(carPos.x, carPos.y * 0.12, carPos.z);
    cloudDeck.position.set(carPos.x, -18.0, carPos.z);
    canyonFloor.position.set(carPos.x, -32.0, carPos.z);
    tex.cloudTex.offset.set(carPos.x * 0.0012, -carPos.z * 0.0012);

    // Strictly enforce emissive <= 0.44
    if (boostMat.emissiveIntensity > 0.44) boostMat.emissiveIntensity = 0.44;

    // Zero-allocation sunlit speed-dust motes
    motePhase += safeDt;
    for (let i = 0; i < MOTE_COUNT; i++) {
      const ox = moteOffsets[i * 4];
      const oy = moteOffsets[i * 4 + 1];
      const oz = moteOffsets[i * 4 + 2];
      const spd = moteOffsets[i * 4 + 3];
      const driftZ = (((oz - motePhase * spd) % 70) + 70) % 70 - 35;
      const bobY = Math.sin(motePhase * 1.4 + i) * 0.4;
      dummy.position.set(carPos.x + ox, carPos.y + oy + bobY, carPos.z + driftZ);
      dummy.rotation.set(Math.PI * 0.5, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      speedMotes.setMatrixAt(i, dummy.matrix);
    }
    speedMotes.instanceMatrix.needsUpdate = true;

    stats.playerS = carPos.z;
    syncChunks(carPos.z);
  };

  const applyBiomeEnvironment = async (
    _renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
  ): Promise<THREE.Texture | null> => {
    scene.fog = new THREE.FogExp2(0xe8b58a, 0.0014);
    scene.background = tex.skyTex;
    return tex.skyTex;
  };

  const dispose = (): void => {
    for (const ch of activeChunks.values()) disposeChunk(ch);
    activeChunks.clear();
    road.length = 0;
    lampPositions.length = 0;

    skyGeo.dispose();
    cloudGeo.dispose();
    floorGeo.dispose();
    lampGlowGeo.dispose();
    moteGeo.dispose();

    trackMat.dispose();
    structMat.dispose();
    boostMat.dispose();
    mesaMat.dispose();
    skyMat.dispose();
    cloudMat.dispose();
    floorMat.dispose();
    lampGlowMat.dispose();
    moteMat.dispose();

    for (const t of tex.owned) t.dispose();
    tex.owned.length = 0;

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
      doerfli: spBoost.pos,
      aussicht: spRing.pos,
      heading: {
        landstrasse: spStart.heading,
        doerfli: spBoost.heading,
        aussicht: spRing.heading,
      },
    },
    villageCenter: spBoost.pos.clone(),
    lampPositions,
    wetUniforms,
    windowGlowMaterials: [boostMat],
    lampHeadMaterial: boostMat,
    lampGlows,
    grassUniforms,
    skyDome,
    speedMotes,
    update,
    updateStream: (playerPos: THREE.Vector3, dt: number) => update(dt, playerPos),
    applyBiomeEnvironment,
    dispose,
    stats,
  };
}
