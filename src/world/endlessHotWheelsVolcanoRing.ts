import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * Volcano Magma-Speedway · Stunt Track — Theoretically Infinite Chunk-Streamed Hot-Wheels Cyber-Stunt World
 * Drop-in structurally compatible with WorldRefs from src/world/swissWorld.ts.
 *
 * Designed for ALL vehicle types & track modes (Cars, Bikes, Drift, Cruise, Time Attack).
 * Budget target (live 12-chunk window = 900 m):
 *   - Draw Calls: <= 85 DC (typical: ~53 DC)
 *   - Triangles:  <= 65,000 Tris (typical: ~35,000 Tris)
 *   - Zero KHR_materials_transmission (satin-charcoal grooved clearcoat stunt deck)
 *   - All emissive materials <= 0.44 (zero bloom whiteout)
 *   - Zero memory leaks & zero per-frame allocations (incl. instanced rising golden ember motes)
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

export type VolcanoSegmentKind = "magma-bridge" | "boost-gate" | "basalt-arch";

export interface EndlessVolcanoRingInfo {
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
  onBoostGate: boolean;
  inBasaltArch: boolean;
  overMagmaChasm: boolean;
  segmentKind: VolcanoSegmentKind;
}

export interface EndlessHotWheelsVolcanoRingWorldRefs {
  group: THREE.Group;
  road: RoadSample[];
  roadLength: number;
  heightAt: (x: number, z: number) => number;
  getHeightAt: (x: number, z: number) => number;
  getRoadHeight: (z: number) => number;
  getRoadCenterX: (z: number) => number;
  roadDistance: (x: number, z: number) => { d: number; idx: number };
  surfaceAt: (x: number, z: number) => "asphalt" | "cobble" | "grass";
  sampleRoad: (x: number, z: number) => EndlessVolcanoRingInfo;
  getTrackInfo: (x: number, z: number) => EndlessVolcanoRingInfo;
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
  emberMotes: THREE.InstancedMesh;
  update: (dt: number, carPos: THREE.Vector3) => void;
  updateStream: (playerPos: THREE.Vector3, dt: number) => void;
  applyBiomeEnvironment: (renderer: THREE.WebGLRenderer, scene: THREE.Scene) => Promise<THREE.Texture | null>;
  dispose: () => void;
  stats: Record<string, number>;
}

export interface EndlessHotWheelsVolcanoRingOptions {
  seed?: number;
  chunkLength?: number;
  chunksBehind?: number;
  chunksAhead?: number;
  roadHalfWidth?: number;
}

// ---------------------------------------------------------------------------
// Deterministic Hash & Noise Helpers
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
    freq *= 2.04;
    amp *= 0.5;
  }
  return sum;
}

function getVolcanoSegmentKind(chunkIdx: number): VolcanoSegmentKind {
  const mod = ((chunkIdx % 6) + 6) % 6;
  if (mod === 1 || mod === 4) return "boost-gate";
  if (mod === 2 || mod === 5) return "basalt-arch";
  return "magma-bridge";
}

// ---------------------------------------------------------------------------
// Deterministic C-infinity Infinite Volcanic Speedway Spline (Zero Drift at 55+ km)
// ---------------------------------------------------------------------------

interface VolcanoMath {
  roadHalfWidth: number;
  chunkLength: number;
  centerX: (z: number) => number;
  centerDX: (z: number) => number;
  centerD2X: (z: number) => number;
  centerY: (z: number) => number;
  centerDY: (z: number) => number;
  bankAngle: (z: number) => number;
  lavaFloorY: (x: number, z: number) => number;
  sampleRoad: (x: number, z: number) => EndlessVolcanoRingInfo;
  heightAt: (x: number, z: number) => number;
}

function createVolcanoMath(seed: number, chunkLength: number, roadHalfWidth: number): VolcanoMath {
  const p1 = hash1(seed + 1.9) * Math.PI * 2;
  const p2 = hash1(seed + 4.3) * Math.PI * 2;
  const p3 = hash1(seed + 8.7) * Math.PI * 2;
  const py1 = hash1(seed + 12.1) * Math.PI * 2;
  const py2 = hash1(seed + 17.5) * Math.PI * 2;
  const py3 = hash1(seed + 23.3) * Math.PI * 2;

  // Dramatic volcanic banked sweeps — strictly bounded (|x| <= 82 m even at 55 km!)
  const f1 = 0.0049;
  const a1 = 48.0;
  const f2 = 0.0108;
  const a2 = 22.0;
  const f3 = 0.0192;
  const a3 = 10.0;

  // Dramatic magma-bridge crests & dives — strictly bounded (10 m .. 32 m above lava)
  const fy1 = 0.0062;
  const ay1 = 6.8;
  const fy2 = 0.0138;
  const ay2 = 3.2;
  const fy3 = 0.0252;
  const ay3 = 1.2;
  const baseY = 20.0;

  const centerX = (z: number): number =>
    Math.sin(z * f1 + p1) * a1 +
    Math.cos(z * f2 + p2) * a2 +
    Math.sin(z * f3 + p3) * a3;

  const centerDX = (z: number): number =>
    Math.cos(z * f1 + p1) * (a1 * f1) -
    Math.sin(z * f2 + p2) * (a2 * f2) +
    Math.cos(z * f3 + p3) * (a3 * f3);

  const centerD2X = (z: number): number =>
    -Math.sin(z * f1 + p1) * (a1 * f1 * f1) -
    Math.cos(z * f2 + p2) * (a2 * f2 * f2) -
    Math.sin(z * f3 + p3) * (a3 * f3 * f3);

  const centerY = (z: number): number =>
    baseY +
    Math.sin(z * fy1 + py1) * ay1 +
    Math.sin(z * fy2 + py2) * ay2 +
    Math.cos(z * fy3 + py3) * ay3;

  const centerDY = (z: number): number =>
    Math.cos(z * fy1 + py1) * (ay1 * fy1) +
    Math.cos(z * fy2 + py2) * (ay2 * fy2) -
    Math.sin(z * fy3 + py3) * (ay3 * fy3);

  const bankAngle = (z: number): number => {
    const dx = centerDX(z);
    const d2x = centerD2X(z);
    const denom = Math.pow(1 + dx * dx, 1.5);
    const curv = d2x / denom;
    return clamp(-curv * 36.0, -0.26, 0.26);
  };

  const lavaFloorY = (_x: number, _z: number): number => -18.0;

  const sampleRoad = (x: number, z: number): EndlessVolcanoRingInfo => {
    const cx = centerX(z);
    const dx = centerDX(z);
    const d2x = centerD2X(z);
    const invLen = 1 / Math.hypot(dx, 1);
    const tx = dx * invLen;
    const tz = invLen;
    const nx = tz;
    const nz = -tx;
    const lateralOffset = (x - cx) * invLen;
    const distance = Math.abs(lateralOffset);
    const curv = d2x * invLen * invLen * invLen;
    const bank = clamp(-curv * 36.0, -0.26, 0.26);
    const cy = centerY(z);
    const clampedU = clamp(lateralOffset, -roadHalfWidth, roadHalfWidth);
    const roadY = cy + Math.sin(bank) * clampedU;

    const chunkIdx = Math.floor(z / chunkLength);
    const localZ = ((z % chunkLength) + chunkLength) % chunkLength;
    const segKind = getVolcanoSegmentKind(chunkIdx);

    const onBoostGate =
      segKind === "boost-gate" &&
      distance < 2.6 &&
      (Math.abs(localZ - 22) < 6.0 || Math.abs(localZ - 54) < 6.0);
    const inBasaltArch =
      segKind === "basalt-arch" &&
      (Math.abs(localZ - 25) < 8.5 || Math.abs(localZ - 56) < 8.5);
    const overMagmaChasm = segKind === "magma-bridge";

    let surface: "asphalt" | "shoulder" | "barrier" = "asphalt";
    let worldSurface: "asphalt" | "cobble" | "grass" = "asphalt";
    let surfaceY = roadY;

    if (distance <= roadHalfWidth - 0.5) {
      surface = "asphalt";
      worldSurface = "asphalt";
      surfaceY = roadY;
    } else if (distance <= roadHalfWidth + 0.7) {
      surface = "barrier";
      worldSurface = "cobble";
      const lipT = clamp((distance - (roadHalfWidth - 0.5)) / 0.85, 0, 1);
      surfaceY = roadY + lipT * 1.0;
    } else {
      surface = "shoulder";
      worldSurface = "grass";
      const dropT = clamp((distance - (roadHalfWidth + 0.7)) / 10.0, 0, 1);
      const lavaY = lavaFloorY(x, z);
      surfaceY = roadY * (1 - dropT) + lavaY * dropT;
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
      onBoostGate,
      inBasaltArch,
      overMagmaChasm,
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
    lavaFloorY,
    sampleRoad,
    heightAt,
  };
}

// ---------------------------------------------------------------------------
// Procedural Headless-Safe DataTextures (0 DOM / 0 Canvas)
// ---------------------------------------------------------------------------

interface VolcanoTextures {
  deckColor: THREE.DataTexture;
  deckNormal: THREE.DataTexture;
  deckRoughness: THREE.DataTexture;
  deckAO: THREE.DataTexture;
  basaltColor: THREE.DataTexture;
  basaltNormal: THREE.DataTexture;
  basaltAO: THREE.DataTexture;
  lavaColor: THREE.DataTexture;
  lavaEmissive: THREE.DataTexture;
  skyTex: THREE.DataTexture;
  owned: THREE.Texture[];
}

function createVolcanoTextures(): VolcanoTextures {
  const owned: THREE.Texture[] = [];

  const mkTex = (data: Uint8Array, w: number, h: number, srgb: boolean, repeatX = 1, repeatY = 1): THREE.DataTexture => {
    const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeatX, repeatY);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    owned.push(t);
    return t;
  };

  // 1. Dark Satin-Charcoal Grooved Cyber-Stunt Speedway Deck (256x256)
  const sz = 256;
  const col = new Uint8Array(sz * sz * 4);
  const nrm = new Uint8Array(sz * sz * 4);
  const rgh = new Uint8Array(sz * sz * 4);
  const ao = new Uint8Array(sz * sz * 4);

  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      const u = x / (sz - 1);
      const v = y / (sz - 1);
      const idx = (y * sz + x) * 4;

      // Sharp dark volcanic basalt-asphalt aggregate (isotropic grain, no longitudinal smear)
      const micro = (fbm2(u * 52, v * 52, 3) - 0.5) * 18;
      const grit = (hash2(x * 2.7 + 0.4, y * 2.1 + 1.8) - 0.5) * 16;
      const chip = (hash2(Math.floor(x * 0.7) + 2.2, Math.floor(y * 0.7) + 5.5) - 0.5) * 12;
      let r = 28 + micro + grit + chip;
      let g = 26 + micro * 0.9 + grit * 0.85 + chip * 0.8;
      let b = 30 + micro * 0.85 + grit * 0.8 + chip * 0.75;

      // Electric-cyan twin centerline + molten-amber edge speed stripes
      const distCenter = Math.abs(u - 0.5);
      const isCyanCenter = Math.abs(distCenter - 0.018) < 0.007;
      const isAmberEdge = Math.abs(u - 0.09) < 0.012 || Math.abs(u - 0.91) < 0.012;
      const isDash = (Math.abs(u - 0.28) < 0.005 || Math.abs(u - 0.72) < 0.005) && ((v * 5) % 1) < 0.45;
      const bridgeJoint = Math.abs(((v * 3) % 1) - 0.5) < 0.014;
      const edgeDist = Math.min(u, 1 - u);
      const edgeAO = clamp(edgeDist / 0.1, 0.42, 1.0);

      let rough = 214 + grit * 0.5 + chip * 0.3; // matte basalt asphalt
      let nx = 128 + grit * 1.6 + (hash2(x * 4.1, y * 3.3) - 0.5) * 28;
      let ny = 128 + chip * 1.4 + (hash2(x * 1.9 + 6.0, y * 4.7) - 0.5) * 28;

      if (isCyanCenter) {
        r = 18;
        g = 232;
        b = 255;
        rough = 188;
      } else if (isAmberEdge || isDash) {
        r = 255;
        g = 146;
        b = 28;
        rough = 190;
      }

      if (bridgeJoint) {
        r *= 0.65;
        g *= 0.65;
        b *= 0.65;
        ny = 92;
        rough = 115;
      }

      const aoV = Math.round(clamp(edgeAO * (bridgeJoint ? 0.7 : 1.0) * 0.96, 0.35, 1.0) * 255);

      col[idx] = clamp(Math.round(r), 0, 255);
      col[idx + 1] = clamp(Math.round(g), 0, 255);
      col[idx + 2] = clamp(Math.round(b), 0, 255);
      col[idx + 3] = 255;

      nrm[idx] = clamp(Math.round(nx), 0, 255);
      nrm[idx + 1] = clamp(Math.round(ny), 0, 255);
      nrm[idx + 2] = 244;
      nrm[idx + 3] = 255;

      const rv = clamp(Math.round(rough), 176, 245);
      rgh[idx] = rv;
      rgh[idx + 1] = rv;
      rgh[idx + 2] = rv;
      rgh[idx + 3] = 255;

      ao[idx] = aoV;
      ao[idx + 1] = aoV;
      ao[idx + 2] = aoV;
      ao[idx + 3] = 255;
    }
  }

  const deckColor = mkTex(col, sz, sz, true, 1, 6);
  const deckNormal = mkTex(nrm, sz, sz, false, 1, 6);
  const deckRoughness = mkTex(rgh, sz, sz, false, 1, 6);
  const deckAO = mkTex(ao, sz, sz, false, 1, 6);

  // 2. Sculpted Volcanic Obsidian-Basalt Rock PBR Set (128x128)
  const bsz = 128;
  const bCol = new Uint8Array(bsz * bsz * 4);
  const bNrm = new Uint8Array(bsz * bsz * 4);
  const bAO = new Uint8Array(bsz * bsz * 4);
  for (let y = 0; y < bsz; y++) {
    for (let x = 0; x < bsz; x++) {
      const u = x / (bsz - 1);
      const v = y / (bsz - 1);
      const idx = (y * bsz + x) * 4;
      const n = fbm2(u * 10, v * 10, 3);
      const ridge = Math.abs(Math.sin((u * 8 + n * 2.2) * Math.PI));
      // Dark volcanic basalt with subtle warm scorched mineral flecks
      const r = 28 + ridge * 26 + n * 18;
      const g = 25 + ridge * 20 + n * 12;
      const b = 30 + ridge * 20 + n * 12;
      const aoV = Math.round(clamp(0.55 + ridge * 0.35 + n * 0.1, 0.4, 1.0) * 255);

      bCol[idx] = clamp(Math.round(r), 0, 255);
      bCol[idx + 1] = clamp(Math.round(g), 0, 255);
      bCol[idx + 2] = clamp(Math.round(b), 0, 255);
      bCol[idx + 3] = 255;

      bNrm[idx] = clamp(Math.round(128 + (n - 0.5) * 56), 0, 255);
      bNrm[idx + 1] = clamp(Math.round(128 + (ridge - 0.5) * 48), 0, 255);
      bNrm[idx + 2] = 232;
      bNrm[idx + 3] = 255;

      bAO[idx] = aoV;
      bAO[idx + 1] = aoV;
      bAO[idx + 2] = aoV;
      bAO[idx + 3] = 255;
    }
  }
  const basaltColor = mkTex(bCol, bsz, bsz, true, 2, 2);
  const basaltNormal = mkTex(bNrm, bsz, bsz, false, 2, 2);
  const basaltAO = mkTex(bAO, bsz, bsz, false, 2, 2);

  // 3. Deep Glowing Lava River Texture (128x128: dark cooled crust + molten amber fissures)
  const lsz = 128;
  const lCol = new Uint8Array(lsz * lsz * 4);
  const lEm = new Uint8Array(lsz * lsz * 4);
  for (let y = 0; y < lsz; y++) {
    for (let x = 0; x < lsz; x++) {
      const u = x / (lsz - 1);
      const v = y / (lsz - 1);
      const idx = (y * lsz + x) * 4;
      const n1 = fbm2(u * 8, v * 8, 3);
      const vein = Math.pow(clamp(1.0 - Math.abs(n1 - 0.5) * 5.2, 0, 1), 1.6);
      // Cooled basalt crust vs molten magma fissures
      lCol[idx] = clamp(Math.round(24 + vein * 230), 0, 255);
      lCol[idx + 1] = clamp(Math.round(18 + vein * 112), 0, 255);
      lCol[idx + 2] = clamp(Math.round(20 + vein * 24), 0, 255);
      lCol[idx + 3] = 255;

      lEm[idx] = clamp(Math.round(vein * 255), 0, 255);
      lEm[idx + 1] = clamp(Math.round(vein * 118), 0, 255);
      lEm[idx + 2] = clamp(Math.round(vein * 18), 0, 255);
      lEm[idx + 3] = 255;
    }
  }
  const lavaColor = mkTex(lCol, lsz, lsz, true, 8, 8);
  const lavaEmissive = mkTex(lEm, lsz, lsz, true, 8, 8);

  // 4. Dithered volcanic twilight sky dome (256x128, linear filtered)
  const sw = 256;
  const sh = 128;
  const sData = new Uint8Array(sw * sh * 4);
  for (let y = 0; y < sh; y++) {
    const v = y / (sh - 1);
    for (let x = 0; x < sw; x++) {
      const u = x / (sw - 1);
      const idx = (y * sw + x) * 4;
      const ash = fbm2(u * 7, v * 5, 2) * 22;
      let r: number;
      let g: number;
      let b: number;
      if (v > 0.48) {
        const t = (v - 0.48) / 0.52;
        // Glowing crimson-amber caldera horizon -> deep obsidian-indigo zenith
        r = 164 * (1 - t) + 14 * t + ash * (1 - t);
        g = 56 * (1 - t) + 16 * t + ash * 0.4 * (1 - t);
        b = 34 * (1 - t) + 32 * t;
      } else {
        const t = v / 0.48;
        // Molten magma under-glow rising from the chasm
        r = 110 * (1 - t) + 164 * t;
        g = 32 * (1 - t) + 56 * t;
        b = 14 * (1 - t) + 34 * t;
      }
      // (hash - 0.5) / 255 dithering breaks 8-bit horizontal bands
      const dither = (hash2(x * 1.37 + 0.17, y * 2.11 + 0.73) - 0.5);
      sData[idx] = clamp(Math.round(r + dither), 0, 255);
      sData[idx + 1] = clamp(Math.round(g + dither), 0, 255);
      sData[idx + 2] = clamp(Math.round(b + dither), 0, 255);
      sData[idx + 3] = 255;
    }
  }
  const skyTex = new THREE.DataTexture(sData, sw, sh, THREE.RGBAFormat);
  skyTex.mapping = THREE.EquirectangularReflectionMapping;
  skyTex.colorSpace = THREE.SRGBColorSpace;
  skyTex.magFilter = THREE.LinearFilter;
  skyTex.minFilter = THREE.LinearFilter;
  skyTex.generateMipmaps = false;
  skyTex.needsUpdate = true;
  owned.push(skyTex);

  return {
    deckColor,
    deckNormal,
    deckRoughness,
    deckAO,
    basaltColor,
    basaltNormal,
    basaltAO,
    lavaColor,
    lavaEmissive,
    skyTex,
    owned,
  };
}

// ---------------------------------------------------------------------------
// Geometry Normalization & Merging Helpers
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
  math: VolcanoMath,
  z: number,
  u: number,
  dy: number,
  w: number,
  h: number,
  l: number,
  colorHex: number,
  tiltZ = 0,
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
  // Bank sign matches the deck (+u rises when bank > 0). The previous -bank rolled wide
  // underside girders the wrong way so one edge punched up through the deck as a black wedge.
  const qBank = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), bank + tiltZ);
  const pitch = Math.atan2(math.centerDY(z), Math.hypot(dx, 1));
  const qPitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -pitch);
  const q = qYaw.multiply(qPitch).multiply(qBank);
  const pos = new THREE.Vector3(cx + nx * u, cy, z + nz * u);
  mat.compose(pos, q, new THREE.Vector3(1, 1, 1));
  box.applyMatrix4(mat);
  return normalizeGeo(box, colorHex);
}

// ---------------------------------------------------------------------------
// Chunk Builder (12 live chunks x 75 m = 900 m active window)
// ---------------------------------------------------------------------------

interface VolcanoMaterials {
  deckMat: THREE.MeshPhysicalMaterial;
  structMat: THREE.MeshStandardMaterial;
  glowMat: THREE.MeshStandardMaterial;
  basaltMat: THREE.MeshStandardMaterial;
}

interface VolcanoChunk {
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

function buildSpeedwayRibbon(
  math: VolcanoMath,
  zStart: number,
  chunkLen: number,
  steps: number,
): THREE.BufferGeometry {
  const hw = math.roadHalfWidth;
  const profileU = [-hw, -hw + 0.5, 0, hw - 0.5, hw];
  const profileY = [0.24, 0.0, 0.0, 0.0, 0.24];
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


function buildBasaltFormation(
  sx: number,
  baseY: number,
  sz: number,
  radius: number,
  height: number,
  seed: number,
): THREE.BufferGeometry {
  const radial = 11;
  const rings = 6;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let ring = 0; ring < rings; ring++) {
    const t = ring / (rings - 1);
    const y = baseY + t * height;
    for (let k = 0; k <= radial; k++) {
      const kk = k % radial;
      const ang = (kk / radial) * Math.PI * 2 + seed * 0.21;
      const taper = radius * (1.05 - t * 0.62);
      const jag = (fbm2(Math.cos(ang) * 2.8 + seed, Math.sin(ang) * 2.8 + t * 4.0, 3) - 0.5) * 0.55;
      const col = (hash1(seed + kk * 3.1) - 0.5) * 0.28;
      const shelf = ring % 2 === 0 ? 0.1 : -0.06;
      const rad = Math.max(0.8, taper * (1 + jag + col + shelf));
      const ox = (hash1(seed + ring * 1.9 + kk) - 0.5) * radius * 0.12;
      const oz = (hash1(seed + ring * 2.7 + kk * 1.4) - 0.5) * radius * 0.12;
      positions.push(sx + Math.cos(ang) * rad + ox, y + (ring > 0 && ring < rings - 1 ? (hash1(seed + ring) - 0.5) * 1.2 : 0), sz + Math.sin(ang) * rad * 0.86 + oz);
      uvs.push(k / radial, t * 2.4);
    }
  }
  const cols = radial + 1;
  for (let ring = 0; ring < rings - 1; ring++) {
    for (let k = 0; k < radial; k++) {
      const a = ring * cols + k;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const cap = positions.length / 3;
  positions.push(sx + (hash1(seed) - 0.5) * radius * 0.2, baseY + height + radius * 0.08, sz);
  uvs.push(0.5, 1);
  const top = (rings - 1) * cols;
  for (let k = 0; k < radial; k++) indices.push(cap, top + k, top + k + 1);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  const flat = geo.toNonIndexed();
  geo.dispose();
  flat.computeVertexNormals();
  const colored = normalizeGeo(flat, 0x4a454c);
  const colAttr = colored.getAttribute("color");
  const pos = colored.getAttribute("position");
  const nrm = colored.getAttribute("normal");
  for (let i = 0; i < colAttr.count; i++) {
    const yy = (pos.getY(i) - baseY) / Math.max(1, height);
    const fissure = Math.abs(Math.sin(yy * 18.0 + seed + pos.getX(i) * 0.15));
    const glow = fissure > 0.93 ? 1 : 0;
    const shade = 0.72 + 0.28 * (0.5 + 0.5 * nrm.getY(i));
    colAttr.setXYZ(
      i,
      shade * 0.85 + glow * 0.55,
      shade * 0.78 + glow * 0.16,
      shade * 0.8 + glow * 0.04,
    );
  }
  return colored;
}

function createRadialGaussianSprite(size: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size * 2 - 1;
      const v = (y + 0.5) / size * 2 - 1;
      const d = Math.hypot(u, v);
      const g = Math.exp(-d * d * 5.2) * clamp(1 - d, 0, 1);
      const p = (y * size + x) * 4;
      data[p] = 255;
      data[p + 1] = 214;
      data[p + 2] = 140;
      data[p + 3] = Math.round(clamp(g, 0, 1) * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function buildVolcanoChunk(
  idx: number,
  chunkLen: number,
  math: VolcanoMath,
  mats: VolcanoMaterials,
): VolcanoChunk {
  const zStart = idx * chunkLen;
  const zEnd = zStart + chunkLen;
  const segKind = getVolcanoSegmentKind(idx);
  const hw = math.roadHalfWidth;

  const group = new THREE.Group();
  group.name = `volcano_ring_chunk_${idx}`;
  const disposables: THREE.BufferGeometry[] = [];
  const samples: RoadSample[] = [];
  const lampAnchors: THREE.Vector3[] = [];
  let drawCalls = 0;
  let triangles = 0;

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

  // 1. Dark Satin-Charcoal Grooved Speedway Deck (1 DC)
  const deckGeo = buildSpeedwayRibbon(math, zStart, chunkLen, 16);
  disposables.push(deckGeo);
  const deckMesh = new THREE.Mesh(deckGeo, mats.deckMat);
  deckMesh.receiveShadow = true;
  group.add(deckMesh);
  drawCalls += 1;
  triangles += countGeoTris(deckGeo);

  // 2. Merged Structural Bridge Deck, Armored Charcoal Rails, Chasm Piers & Boost-Gate Frames (1 DC)
  // 3. Merged Emissive Molten-Amber & Electric-Cyan Edge Rails, Boost Gates & Magma Veins (1 DC)
  const structGeos: THREE.BufferGeometry[] = [];
  const glowGeos: THREE.BufferGeometry[] = [];
  const basaltGeos: THREE.BufferGeometry[] = [];

  const railSegs = 8;
  const segL = chunkLen / railSegs + 0.35;
  for (let i = 0; i < railSegs; i++) {
    const zMid = zStart + (i + 0.5) * (chunkLen / railSegs);
    // Armored dark-charcoal lower barrier walls
    structGeos.push(buildOrientedBox(math, zMid, -(hw + 0.28), 0.48, 0.48, 0.92, segL, 0x262b34));
    structGeos.push(buildOrientedBox(math, zMid, +(hw + 0.28), 0.48, 0.48, 0.92, segL, 0x262b34));
    // Heavy volcanic bridge box girder underneath
    structGeos.push(buildOrientedBox(math, zMid, 0, -1.05, hw * 1.46, 0.9, segL, 0x2a3038));

    // Glowing molten-amber & electric-cyan edge rail strips along top of both barriers
    const stripColor = i % 2 === 0 ? 0xff7b14 : 0x00e5ff;
    glowGeos.push(buildOrientedBox(math, zMid, -(hw + 0.14), 0.96, 0.2, 0.16, segL * 0.92, stripColor));
    glowGeos.push(buildOrientedBox(math, zMid, +(hw + 0.14), 0.96, 0.2, 0.16, segL * 0.92, stripColor));
  }

  // Heavy Magma-Chasm Bridge Piers plunging into the glowing lava river (2 per chunk)
  for (const localZ of [18.75, 56.25]) {
    const z = zStart + localZ;
    const cy = math.centerY(z);
    const pierH = clamp(cy - (-18.0) + 5.0, 22.0, 62.0);
    structGeos.push(buildOrientedBox(math, z, -4.4, -pierH * 0.5 - 2.1, 1.35, pierH, 1.65, 0x242830, 0, false));
    structGeos.push(buildOrientedBox(math, z, +4.4, -pierH * 0.5 - 2.1, 1.35, pierH, 1.65, 0x242830, 0, false));
    structGeos.push(buildOrientedBox(math, z, 0, -5.0, 10.2, 1.1, 1.4, 0x2e333e, 0, false));
  }

  // Segment-Specific Stunt & Volcanic Highlights
  if (segKind === "boost-gate") {
    // Illuminated Cyber-Stunt Boost Gates (twin armored pillars + glowing cyan/amber overhead chevrons + deck boost pad)
    for (const localZ of [22, 54]) {
      const z = zStart + localZ;
      const cx = math.centerX(z);
      const cy = math.centerY(z);
      // Angled twin steel gate pylons
      structGeos.push(buildOrientedBox(math, z, -(hw + 1.15), 4.2, 1.1, 8.6, 1.5, 0x262c36, -0.14));
      structGeos.push(buildOrientedBox(math, z, +(hw + 1.15), 4.2, 1.1, 8.6, 1.5, 0x262c36, +0.14));
      structGeos.push(buildOrientedBox(math, z, 0, 8.4, hw * 2.15, 1.0, 1.6, 0x2c3240));
      // Glowing electric-cyan inner gate frame + molten-amber accent chevrons
      glowGeos.push(buildOrientedBox(math, z, -(hw + 0.55), 4.2, 0.28, 7.4, 0.42, 0x00e5ff, -0.14));
      glowGeos.push(buildOrientedBox(math, z, +(hw + 0.55), 4.2, 0.28, 7.4, 0.42, 0x00e5ff, +0.14));
      glowGeos.push(buildOrientedBox(math, z, 0, 7.85, hw * 1.95, 0.34, 0.48, 0xff8818));
      // Embedded glowing floor boost strip
      glowGeos.push(buildOrientedBox(math, z, 0, 0.055, 3.8, 0.05, 4.6, 0x00e5ff));
      glowGeos.push(buildOrientedBox(math, z + 3.2, 0, 0.055, 2.6, 0.05, 1.4, 0xff941a));
      lampAnchors.push(new THREE.Vector3(cx, cy + 7.6, z));
    }
  } else if (segKind === "basalt-arch") {
    // Giant Sculpted Volcanic Basalt Archways spanning over the speedway with glowing magma fissure veins
    for (const localZ of [25, 56]) {
      const z = zStart + localZ;
      const cx = math.centerX(z);
      const cy = math.centerY(z);
      const dx = math.centerDX(z);
      const invLen = 1 / Math.hypot(dx, 1);
      const heading = Math.atan2(dx * invLen, invLen);

      // Faceted dark obsidian-basalt rock arch (6-sided jagged torus span)
      const archGeo = new THREE.TorusGeometry(hw + 4.8, 2.35, 6, 12, Math.PI * 1.08);
      archGeo.rotateZ(-Math.PI * 0.04);
      const mArch = new THREE.Matrix4();
      const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
      mArch.compose(new THREE.Vector3(cx, cy - 0.5, z), qYaw, new THREE.Vector3(1, 1.15, 1.25));
      archGeo.applyMatrix4(mArch);
      basaltGeos.push(normalizeGeo(archGeo, 0x3b3840));

      // Glowing magma fissure vein hugging the inner arch ceiling
      const veinGeo = new THREE.TorusGeometry(hw + 2.55, 0.24, 5, 12, Math.PI * 1.02);
      veinGeo.applyMatrix4(mArch);
      glowGeos.push(normalizeGeo(veinGeo, 0xff5a12));
      lampAnchors.push(new THREE.Vector3(cx, cy + hw + 2.2, z));
    }
  } else {
    // Magma-Bridge: glowing under-bridge suspension fins & beacons
    for (const localZ of [20, 55]) {
      const z = zStart + localZ;
      structGeos.push(buildOrientedBox(math, z, -(hw + 1.0), 2.4, 0.65, 5.2, 1.4, 0x262b35));
      structGeos.push(buildOrientedBox(math, z, +(hw + 1.0), 2.4, 0.65, 5.2, 1.4, 0x262b35));
      glowGeos.push(buildOrientedBox(math, z, -(hw + 0.9), 4.9, 0.45, 0.55, 0.9, 0xff6e14));
      glowGeos.push(buildOrientedBox(math, z, +(hw + 0.9), 4.9, 0.45, 0.55, 0.9, 0xff6e14));
      lampAnchors.push(new THREE.Vector3(math.centerX(z), math.centerY(z) + 4.8, z));
    }
  }

  // Volcanic Caldera Basalt Spires & Jagged Cliffs flanking the magma chasm (merged with basalt arches -> 1 DC)
  for (let i = 0; i < 4; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const h1 = hash1(idx * 23.1 + i * 9.7);
    const h2 = hash1(idx * 41.3 + i * 13.3);
    const z = zStart + (i + 0.5) * (chunkLen / 4);
    const cx = math.centerX(z);
    const dist = 28 + h1 * 48;
    const sx = cx + side * dist;
    const spireH = 28 + h2 * 52;
    const spireR = 6 + h1 * 12;

    // Rugged multi-faceted volcanic basalt formation with fractured silhouette
    basaltGeos.push(buildBasaltFormation(sx, -20.0, z, spireR, spireH, idx * 13.7 + i * 6.3 + h2));
  }

  const mergedStruct = safeMergeAndDispose(structGeos);
  if (mergedStruct) {
    disposables.push(mergedStruct);
    const m = new THREE.Mesh(mergedStruct, mats.structMat);
    m.receiveShadow = true;
    group.add(m);
    drawCalls += 1;
    triangles += countGeoTris(mergedStruct);
  }

  const mergedGlow = safeMergeAndDispose(glowGeos);
  if (mergedGlow) {
    disposables.push(mergedGlow);
    const m = new THREE.Mesh(mergedGlow, mats.glowMat);
    group.add(m);
    drawCalls += 1;
    triangles += countGeoTris(mergedGlow);
  }

  const mergedBasalt = safeMergeAndDispose(basaltGeos);
  if (mergedBasalt) {
    disposables.push(mergedBasalt);
    const m = new THREE.Mesh(mergedBasalt, mats.basaltMat);
    m.receiveShadow = true;
    group.add(m);
    drawCalls += 1;
    triangles += countGeoTris(mergedBasalt);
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

export function buildEndlessHotWheelsVolcanoRing(
  _assets?: LoadedAssetsLike,
  options: EndlessHotWheelsVolcanoRingOptions = {},
): EndlessHotWheelsVolcanoRingWorldRefs {
  const seed = options.seed ?? 9944;
  const chunkLen = options.chunkLength ?? 75;
  const chunksBehind = options.chunksBehind ?? 2;
  const chunksAhead = options.chunksAhead ?? 9;
  const roadHalfWidth = options.roadHalfWidth ?? 6.2;

  const math = createVolcanoMath(seed, chunkLen, roadHalfWidth);
  const tex = createVolcanoTextures();

  // Materials (0 transmission, all emissive <= 0.44, real AO maps)
  const deckMat = new THREE.MeshPhysicalMaterial({
    map: tex.deckColor,
    normalMap: tex.deckNormal,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: tex.deckRoughness,
    aoMap: tex.deckAO,
    aoMapIntensity: 0.9,
    roughness: 0.78,
    metalness: 0.04,
    clearcoat: 0.0,
    clearcoatRoughness: 0.9,
    vertexColors: true,
  });

  const structMat = new THREE.MeshStandardMaterial({
    aoMap: tex.deckAO,
    aoMapIntensity: 0.6,
    roughness: 0.45,
    metalness: 0.62,
    vertexColors: true,
  });

  const glowMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.43,
    roughness: 0.24,
    metalness: 0.12,
    vertexColors: true,
  });

  const basaltMat = new THREE.MeshStandardMaterial({
    map: tex.basaltColor,
    normalMap: tex.basaltNormal,
    normalScale: new THREE.Vector2(0.9, 0.9),
    aoMap: tex.basaltAO,
    aoMapIntensity: 0.92,
    roughness: 0.86,
    metalness: 0.08,
    vertexColors: true,
  });

  const mats: VolcanoMaterials = { deckMat, structMat, glowMat, basaltMat };

  const group = new THREE.Group();
  group.name = "EndlessHotWheelsVolcanoRing";

  const chunksRoot = new THREE.Group();
  chunksRoot.name = "VolcanoRingChunksRoot";
  group.add(chunksRoot);

  // Global Volcanic Caldera Sky Dome (1 DC)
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

  // Deep Glowing Lava River Plane below the magma bridges (1 DC, emissive <= 0.42, 0 transmission)
  const lavaGeo = new THREE.PlaneGeometry(1200, 1200, 1, 1);
  lavaGeo.rotateX(-Math.PI / 2);
  const lavaMat = new THREE.MeshStandardMaterial({
    map: tex.lavaColor,
    emissive: new THREE.Color(0xff6414),
    emissiveMap: tex.lavaEmissive,
    emissiveIntensity: 0.42,
    roughness: 0.65,
    metalness: 0.05,
  });
  const lavaRiver = new THREE.Mesh(lavaGeo, lavaMat);
  lavaRiver.position.y = -18.0;
  group.add(lavaRiver);

  // Instanced Lamp Glows (WorldRefs compatibility, 1 DC)
  const MAX_GLOWS = 64;
  const emberSprite = createRadialGaussianSprite(64);
  const lampGlowGeo = new THREE.PlaneGeometry(2.0, 2.0);
  const lampGlowMat = new THREE.MeshBasicMaterial({
    map: emberSprite,
    color: 0xffa64d,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const lampGlows = new THREE.InstancedMesh(lampGlowGeo, lampGlowMat, MAX_GLOWS);
  lampGlows.count = 0;
  lampGlows.frustumCulled = false;
  group.add(lampGlows);

  // Zero-Allocation Instanced Rising Golden Ember Motes (1 DC)
  const EMBER_COUNT = 180;
  const emberGeo = new THREE.PlaneGeometry(0.22, 0.22);
  const emberMat = new THREE.MeshBasicMaterial({
    map: emberSprite,
    color: 0xffb033,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const emberMotes = new THREE.InstancedMesh(emberGeo, emberMat, EMBER_COUNT);
  emberMotes.frustumCulled = false;
  group.add(emberMotes);

  const emberData = new Float32Array(EMBER_COUNT * 4);
  for (let i = 0; i < EMBER_COUNT; i++) {
    emberData[i * 4] = (hash1(i * 4.7 + seed) - 0.5) * 60; // offset X
    emberData[i * 4 + 1] = hash1(i * 7.3 + seed) * 28; // initial Y cycle [0..28]
    emberData[i * 4 + 2] = (hash1(i * 11.1 + seed) - 0.5) * 80; // offset Z
    emberData[i * 4 + 3] = 2.4 + hash1(i * 15.9 + seed) * 4.2; // rise speed m/s
  }

  const GLOBAL_DC = 4; // skyDome, lavaRiver, lampGlows, emberMotes
  const GLOBAL_TRIS =
    countGeoTris(skyGeo) +
    countGeoTris(lavaGeo) +
    EMBER_COUNT * 2;

  const activeChunks = new Map<number, VolcanoChunk>();
  const road: RoadSample[] = [];
  const lampPositions: THREE.Vector3[] = [];
  const dummy = new THREE.Object3D();

  const wetUniforms = { uWetness: { value: 0.15 } };
  const grassUniforms = {
    uTime: { value: 0 },
    uCar: { value: new THREE.Vector3() },
    uWind: { value: 0.9 },
  };

  let currentCenterChunk = Number.NaN;
  let totalGeneratedChunks = 0;
  let recycledChunks = 0;
  let emberPhase = 0;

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

  const disposeChunk = (ch: VolcanoChunk): void => {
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
        const ch = buildVolcanoChunk(idx, chunkLen, math, mats);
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
  const spBoostGate = mkSpawn(92);
  const spBasaltArch = mkSpawn(172);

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
    lavaRiver.position.set(carPos.x, -18.0, carPos.z);

    // Gently flow the molten lava river beneath the chasm bridges
    const lavaFlow = grassUniforms.uTime.value * 0.015;
    tex.lavaColor.offset.set(carPos.x * 0.002 + lavaFlow * 0.4, -carPos.z * 0.002 - lavaFlow);
    tex.lavaEmissive.offset.copy(tex.lavaColor.offset);

    // Strictly enforce emissive <= 0.44
    if (glowMat.emissiveIntensity > 0.44) glowMat.emissiveIntensity = 0.44;
    if (lavaMat.emissiveIntensity > 0.44) lavaMat.emissiveIntensity = 0.44;

    // Zero-allocation rising golden ember motes
    emberPhase += safeDt;
    for (let i = 0; i < EMBER_COUNT; i++) {
      const ox = emberData[i * 4];
      const oy = emberData[i * 4 + 1];
      const oz = emberData[i * 4 + 2];
      const spd = emberData[i * 4 + 3];
      const riseY = ((oy + emberPhase * spd) % 28 + 28) % 28 - 10;
      const swirlX = Math.sin(emberPhase * 1.8 + i * 0.7) * 1.6;
      const swirlZ = Math.cos(emberPhase * 1.4 + i * 0.5) * 1.2;
      const pulse = 0.7 + 0.45 * Math.sin(emberPhase * 4.5 + i);
      dummy.position.set(carPos.x + ox + swirlX, carPos.y + riseY, carPos.z + oz + swirlZ);
      dummy.rotation.set(0, emberPhase * 0.9 + i, emberPhase * 0.6);
      dummy.scale.set(pulse, pulse, pulse);
      dummy.updateMatrix();
      emberMotes.setMatrixAt(i, dummy.matrix);
    }
    emberMotes.instanceMatrix.needsUpdate = true;

    stats.playerS = carPos.z;
    syncChunks(carPos.z);
  };

  const applyBiomeEnvironment = async (
    _renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
  ): Promise<THREE.Texture | null> => {
    scene.fog = new THREE.FogExp2(0x281312, 0.0019);
    scene.background = tex.skyTex;
    return tex.skyTex;
  };

  const dispose = (): void => {
    for (const ch of activeChunks.values()) disposeChunk(ch);
    activeChunks.clear();
    road.length = 0;
    lampPositions.length = 0;

    skyGeo.dispose();
    lavaGeo.dispose();
    lampGlowGeo.dispose();
    emberGeo.dispose();

    deckMat.dispose();
    structMat.dispose();
    glowMat.dispose();
    basaltMat.dispose();
    skyMat.dispose();
    lavaMat.dispose();
    lampGlowMat.dispose();
    emberMat.dispose();

    emberSprite.dispose();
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
      doerfli: spBoostGate.pos,
      aussicht: spBasaltArch.pos,
      heading: {
        landstrasse: spStart.heading,
        doerfli: spBoostGate.heading,
        aussicht: spBasaltArch.heading,
      },
    },
    villageCenter: spBoostGate.pos.clone(),
    lampPositions,
    wetUniforms,
    windowGlowMaterials: [glowMat, lavaMat],
    lampHeadMaterial: glowMat,
    lampGlows,
    grassUniforms,
    skyDome,
    emberMotes,
    update,
    updateStream: (playerPos: THREE.Vector3, dt: number) => update(dt, playerPos),
    applyBiomeEnvironment,
    dispose,
    stats,
  };
}
