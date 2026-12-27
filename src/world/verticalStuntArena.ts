import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * Vertical Sky-Stunt Arena — Pure High-Gloss Multi-Level 3D Stunt Stadium
 * (~420 m x 420 m stadium bowl + 45 m vertical airspace)
 *
 * Drop-in structurally compatible with WorldRefs from src/world/swissWorld.ts
 * and 19.Luna's endless-tracks staging modules.
 *
 * Pure vertical stunt spectacle — ZERO dirt/enduro section:
 *   - Zone 1 (North-Center): 5-Floor Sky-Tower & Multi-Story Parking Decks
 *     (y = 0, 8, 16, 24, 32 m), tinted BLEND glass parapets, banked spiral ascent
 *     ramps, inter-floor jump gaps, and a Rooftop Mega-Catapult (32 -> 42.5 m).
 *   - Zone 2 (South-Center): 360-deg Mega-Bowl & Giant Halfpipe Spine Basin
 *     with curved quarterpipe perimeter walls & cyan/gold Boost-Pad Chevrons.
 *   - Zone 3 (East/West Wings & Overhead): Glossy Fiery-Orange Hot-Wheels
 *     Banked Wallride Arcs, 3-Tier Floating Sky-Islands (y = 12, 22, 34 m),
 *     orange connecting Sky-Ramps, and 8 Rotating Glowing Aerial Jump Rings.
 *
 * Budget target:
 *   - Draw Calls: <= 95 DC (typical: ~32 DC)
 *   - Triangles:  <= 75,000 Tris (typical: ~38,000 Tris)
 *   - Zero KHR_materials_transmission (0 transmission materials)
 *   - All emissiveIntensity <= 0.44 (zero bloom whiteout)
 *   - Zero NaNs, smooth elevation continuity, clean dispose()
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

export type ArenaZoneKind =
  | "apron"
  | "sky-tower-deck"
  | "sky-tower-spiral"
  | "sky-tower-catapult"
  | "mega-bowl"
  | "halfpipe-spine"
  | "wallride-west"
  | "wallride-east"
  | "sky-island"
  | "sky-ramp"
  | "stadium-rim";

export interface BoostPadDef {
  id: string;
  position: THREE.Vector3;
  heading: number;
  halfWidth: number;
  halfLength: number;
  boostStrength: number;
  zone: ArenaZoneKind;
}

export interface JumpRingDef {
  id: string;
  position: THREE.Vector3;
  radius: number;
  yaw: number;
  pitch: number;
  zone: ArenaZoneKind;
}

export interface VerticalArenaInfo {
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
  zone: ArenaZoneKind;
  floorIndex: number;
}

export interface VerticalStuntArenaOptions {
  seed?: number;
  arenaRadius?: number;
}

export interface VerticalStuntArenaWorldRefs {
  group: THREE.Group;
  road: RoadSample[];
  roadLength: number;
  heightAt: (x: number, z: number) => number;
  getHeightAt: (x: number, z: number) => number;
  heightAtWithHint: (x: number, z: number, currentY: number) => number;
  getRoadHeight: (z: number) => number;
  getRoadCenterX: (z: number) => number;
  roadDistance: (x: number, z: number) => { d: number; idx: number };
  surfaceAt: (x: number, z: number) => "asphalt" | "cobble" | "grass";
  sampleRoad: (x: number, z: number, currentY?: number) => VerticalArenaInfo;
  getTrackInfo: (x: number, z: number, currentY?: number) => VerticalArenaInfo;
  checkBoostPad: (pos: THREE.Vector3) => BoostPadDef | null;
  checkJumpRing: (pos: THREE.Vector3) => JumpRingDef | null;
  boostPads: BoostPadDef[];
  jumpRings: JumpRingDef[];
  skyTowerFloors: readonly number[];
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

// ---------------------------------------------------------------------------
// Math & Deterministic Noise Helpers
// ---------------------------------------------------------------------------

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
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
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum;
}

// ---------------------------------------------------------------------------
// Arena Layout Constants (420 m x 420 m Stadium + 45 m Airspace)
// ---------------------------------------------------------------------------

const ARENA_RADIUS = 205;
const RIM_INNER_R = 192;
const RIM_OUTER_R = 210;
const RIM_TOP_Y = 14.0;

// Zone 1: 5-Floor Sky-Tower (North-Center)
const TOWER_CX = 0;
const TOWER_CZ = -96;
const TOWER_HALF_W = 46; // 92 m wide (x in [-46, 46])
const TOWER_HALF_D = 32; // 64 m deep (z in [-128, -64])
const TOWER_FLOORS = [0, 8, 16, 24, 32] as const;

// West Banked Spiral Ascent Ramp docking onto all 5 floors
const SPIRAL_CX = -67.5;
const SPIRAL_CZ = -96;
const SPIRAL_R_MID = 15.5;
const SPIRAL_HALF_W = 5.5; // 11 m wide track
const SPIRAL_TURNS = 4; // 0 -> 8 -> 16 -> 24 -> 32 m

// East Express Switchback Ramp (x in [46, 62]) connecting floors smoothly
const EAST_RAMP_X0 = 46;
const EAST_RAMP_X1 = 60;
const EAST_RAMP_Z_NORTH = -122;
const EAST_RAMP_Z_SOUTH = -70;

// Rooftop Mega-Catapult (Floor 4, y = 32 -> 42.5 m)
const CATA_HALF_W = 10.5;
const CATA_Z_START = -118;
const CATA_Z_END = -54;
const CATA_Y_START = 32.0;
const CATA_Y_END = 42.5;

// Zone 2: 360-deg Mega-Bowl & Giant Halfpipe Spine (South-Center)
const BOWL_CX = 0;
const BOWL_CZ = 94;
const BOWL_INNER_R = 36;
const BOWL_WALL_R = 64;
const BOWL_OUTER_R = 82;
const BOWL_FLOOR_Y = -4.0;
const BOWL_LIP_Y = 9.5;

// Central Twin Giant Halfpipe Spine inside Mega-Bowl
const HP_HALF_W = 22;
const HP_HALF_L = 18;

// Zone 3: East & West Hot-Wheels Banked Wallride Arcs
const WALLRIDE_Z_HALF = 82;
const WALLRIDE_HALF_W = 7.5;

// Zone 3: 3-Tier Floating Sky-Islands (y = 12, 22, 34 m)
interface SkyIslandDef {
  id: string;
  cx: number;
  cz: number;
  y: number;
  radius: number;
  tier: number;
}

const SKY_ISLANDS: readonly SkyIslandDef[] = [
  { id: "island-t1-w", cx: -84, cz: 10, y: 12, radius: 17, tier: 1 },
  { id: "island-t1-e", cx: 84, cz: 10, y: 12, radius: 17, tier: 1 },
  { id: "island-t2-w", cx: -56, cz: -18, y: 22, radius: 15, tier: 2 },
  { id: "island-t2-e", cx: 56, cz: -18, y: 22, radius: 15, tier: 2 },
  { id: "island-t3-crown", cx: 0, cz: 14, y: 34, radius: 19, tier: 3 },
];

interface SkyRampDef {
  id: string;
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
  halfWidth: number;
}

const SKY_RAMPS: readonly SkyRampDef[] = [
  // Ground (y=0) -> Tier 1 (y=12)
  { id: "ramp-g-t1-w", x0: -84, y0: 0, z0: 56, x1: -84, y1: 12, z1: 24, halfWidth: 5.5 },
  { id: "ramp-g-t1-e", x0: 84, y0: 0, z0: 56, x1: 84, y1: 12, z1: 24, halfWidth: 5.5 },
  // Tier 1 (y=12) -> Tier 2 (y=22)
  { id: "ramp-t1-t2-w", x0: -76, y0: 12, z0: -2, x1: -63, y1: 22, z1: -11, halfWidth: 5.0 },
  { id: "ramp-t1-t2-e", x0: 76, y0: 12, z0: -2, x1: 63, y1: 22, z1: -11, halfWidth: 5.0 },
  // Tier 2 (y=22) -> Tier 3 Crown (y=34)
  { id: "ramp-t2-t3-w", x0: -44, y0: 22, z0: -10, x1: -15, y1: 34, z1: 7, halfWidth: 5.0 },
  { id: "ramp-t2-t3-e", x0: 44, y0: 22, z0: -10, x1: 15, y1: 34, z1: 7, halfWidth: 5.0 },
];

// ---------------------------------------------------------------------------
// Wallride Parametric Arc Helper (Smooth C-infinity Curve)
// ---------------------------------------------------------------------------

interface WallrideSample {
  cx: number;
  cz: number;
  cy: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  bankRad: number;
}

function sampleWallrideArc(side: -1 | 1, t: number): WallrideSample {
  // t in [0, 1] from South (Mega-Bowl side, z=+82) to North (Sky-Tower side, z=-82)
  const ct = clamp(t, 0, 1);
  const z = WALLRIDE_Z_HALF * (1 - 2 * ct);
  const sinArc = Math.sin(Math.PI * ct);
  const cx = side * (78 + 68 * sinArc);
  // Smooth elevation climb from y=0 (bowl level) up to apex y=15 m, docking at y=8 m (Sky-Tower Floor 1)
  const cy = ct * 8.0 + 11.0 * Math.pow(sinArc, 1.35);

  // Derivatives wrt t for exact tangent & normal
  const dzdt = -2 * WALLRIDE_Z_HALF;
  const dxdt = side * 68 * Math.PI * Math.cos(Math.PI * ct);
  const len = Math.hypot(dxdt, dzdt) || 1;
  const tx = dxdt / len;
  const tz = dzdt / len;
  // Outward lateral normal (pointing away from stadium center)
  const nx = side >= 0 ? -tz : tz;
  const nz = side >= 0 ? tx : -tx;
  // Steep Hot-Wheels vertical banking up to ~56 deg (0.98 rad) at apex
  const bankRad = 0.98 * Math.pow(sinArc, 1.25);

  return { cx, cz: z, cy, tx, tz, nx, nz, bankRad };
}

// ---------------------------------------------------------------------------
// Multi-Floor Analytical Surface Evaluation (Zero NaN, Continuous)
// ---------------------------------------------------------------------------

interface SurfaceCandidate {
  y: number;
  bankAngle: number;
  zone: ArenaZoneKind;
  floorIndex: number;
  worldSurface: "asphalt" | "cobble" | "grass";
  onSkyRamp: boolean;
}

function evalBaseStadiumSurface(x: number, z: number): SurfaceCandidate {
  const rCenter = Math.hypot(x, z);

  // 1. Outer Stadium Banked Rim (r > RIM_INNER_R)
  if (rCenter > RIM_INNER_R) {
    const u = clamp((rCenter - RIM_INNER_R) / (RIM_OUTER_R - RIM_INNER_R), 0, 1);
    const y = RIM_TOP_Y * u * u * (2.2 - 1.2 * u);
    const bankAngle = clamp(u * 0.65, 0, 0.65);
    return {
      y,
      bankAngle,
      zone: "stadium-rim",
      floorIndex: 0,
      worldSurface: "asphalt",
      onSkyRamp: false,
    };
  }

  // 2. Zone 2: 360-deg Mega-Bowl & Giant Halfpipe Spine (centered at (0, +94))
  const bx = x - BOWL_CX;
  const bz = z - BOWL_CZ;
  const br = Math.hypot(bx, bz);

  if (br < BOWL_OUTER_R) {
    // Check smooth drive-in portals at North (angle ~ -PI/2), East (0), West (PI)
    const ang = Math.atan2(bz, bx); // North is -PI/2, South is +PI/2
    const portalNorth = Math.exp(-Math.pow(Math.sin((ang + Math.PI * 0.5) * 0.5) / 0.16, 2));
    const portalEast = Math.exp(-Math.pow(Math.sin(ang * 0.5) / 0.13, 2));
    const portalWest = Math.exp(-Math.pow(Math.cos(ang * 0.5) / 0.13, 2));
    const portalMask = clamp(Math.max(portalNorth, portalEast, portalWest), 0, 1);

    // Base bowl profile: flat at -4.0 m inside BOWL_INNER_R, quarterpipe curve up to +9.5 m at BOWL_WALL_R,
    // then smooth roll-over back to 0 at BOWL_OUTER_R
    let bowlY = BOWL_FLOOR_Y;
    let bankAngle = 0;

    if (br <= BOWL_INNER_R) {
      bowlY = BOWL_FLOOR_Y;
    } else if (br <= BOWL_WALL_R) {
      const t = (br - BOWL_INNER_R) / (BOWL_WALL_R - BOWL_INNER_R);
      // Curved quarterpipe profile (smooth C1 at t=0)
      const quarterY = BOWL_FLOOR_Y + (BOWL_LIP_Y - BOWL_FLOOR_Y) * Math.pow(t, 2.15);
      // Portal drive-in ramp smoothly goes from -4.0 to 0.0
      const portalY = BOWL_FLOOR_Y + (0 - BOWL_FLOOR_Y) * smoothstep(0, 1, t);
      bowlY = quarterY * (1 - portalMask) + portalY * portalMask;
      bankAngle = (1 - portalMask) * clamp(t * 0.72, 0, 0.72);
    } else {
      const t = (br - BOWL_WALL_R) / (BOWL_OUTER_R - BOWL_WALL_R);
      const lipY = BOWL_LIP_Y * (1 - portalMask);
      bowlY = lipY * (1 - smoothstep(0, 1, t));
      bankAngle = -(1 - portalMask) * 0.35 * Math.sin(Math.PI * t);
    }

    // Central Twin Giant Halfpipe Spine inside the Mega-Bowl
    if (Math.abs(bx) <= HP_HALF_W && Math.abs(bz) <= HP_HALF_L) {
      const wx = 1 - smoothstep(HP_HALF_W - 4, HP_HALF_W, Math.abs(bx));
      const wz = 1 - smoothstep(HP_HALF_L - 4, HP_HALF_L, Math.abs(bz));
      const blend = wx * wz;
      // Twin parabolic troughs at |bx| = 9 m, rising to a central spine ridge at bx = 0 (+4.5 m)
      // and outer halfpipe walls at |bx| = 18 m (+6.2 m)
      const absX = Math.abs(bx);
      let spineH = 0;
      if (absX < 9.0) {
        const u = 1 - absX / 9.0;
        spineH = 8.5 * u * u; // from -4.0 up to +4.5 m at spine crest
      } else {
        const u = clamp((absX - 9.0) / 9.0, 0, 1);
        spineH = 10.2 * u * u; // from -4.0 up to +6.2 m at outer halfpipe lip
      }
      const hpY = BOWL_FLOOR_Y + spineH;
      const y = bowlY * (1 - blend) + Math.max(bowlY, hpY) * blend;
      return {
        y,
        bankAngle: blend > 0.25 ? clamp((absX - 9.0) * 0.055, -0.55, 0.55) : bankAngle,
        zone: blend > 0.25 ? "halfpipe-spine" : "mega-bowl",
        floorIndex: 0,
        worldSurface: "asphalt",
        onSkyRamp: false,
      };
    }

    return {
      y: bowlY,
      bankAngle,
      zone: "mega-bowl",
      floorIndex: 0,
      worldSurface: "asphalt",
      onSkyRamp: false,
    };
  }

  // 3. Default Polished Stadium Asphalt Apron
  return {
    y: 0,
    bankAngle: 0,
    zone: "apron",
    floorIndex: 0,
    worldSurface: "asphalt",
    onSkyRamp: false,
  };
}

function collectSurfaceCandidates(x: number, z: number): SurfaceCandidate[] {
  const cands: SurfaceCandidate[] = [evalBaseStadiumSurface(x, z)];

  // A. Zone 1: 5-Floor Sky-Tower Decks (y = 0, 8, 16, 24, 32 m)
  const tx = x - TOWER_CX;
  const tz = z - TOWER_CZ;
  if (Math.abs(tx) <= TOWER_HALF_W && Math.abs(tz) <= TOWER_HALF_D) {
    // Inter-floor jump gap cutouts on South edge of Floors 1, 2, 3 (|tx| < 12, tz > 20)
    const inJumpGap = Math.abs(tx) < 12 && tz > 20;
    for (let f = 0; f < TOWER_FLOORS.length; f++) {
      if (f >= 1 && f <= 3 && inJumpGap) continue;
      // Add slight launch kick-lip right before the South jump gap on Floors 1..3
      let y = TOWER_FLOORS[f];
      let onRamp = false;
      if (f >= 1 && f <= 3 && Math.abs(tx) < 12 && tz >= 10 && tz <= 20) {
        const u = (tz - 10) / 10;
        y += 1.6 * u * u;
        onRamp = true;
      }
      cands.push({
        y,
        bankAngle: 0,
        zone: "sky-tower-deck",
        floorIndex: f,
        worldSurface: "asphalt",
        onSkyRamp: onRamp,
      });
    }
  }

  // B. Rooftop Mega-Catapult Ramp (y = 32 -> 42.5 m)
  if (Math.abs(x - TOWER_CX) <= CATA_HALF_W && z >= CATA_Z_START && z <= CATA_Z_END) {
    const u = (z - CATA_Z_START) / (CATA_Z_END - CATA_Z_START);
    const y = CATA_Y_START + (CATA_Y_END - CATA_Y_START) * Math.pow(u, 1.55);
    cands.push({
      y,
      bankAngle: 0,
      zone: "sky-tower-catapult",
      floorIndex: 4,
      worldSurface: "asphalt",
      onSkyRamp: true,
    });
  }

  // C. West Banked Spiral Ascent Ramp (4 continuous turns: y = 0..32 m)
  const sx = x - SPIRAL_CX;
  const sz = z - SPIRAL_CZ;
  const sr = Math.hypot(sx, sz);
  if (sr >= SPIRAL_R_MID - SPIRAL_HALF_W && sr <= SPIRAL_R_MID + SPIRAL_HALF_W) {
    // Angle 0 at East side (+X) docking directly into Sky-Tower decks!
    let ang = Math.atan2(sz, sx);
    if (ang < 0) ang += Math.PI * 2;
    const fracTurn = ang / (Math.PI * 2); // [0, 1)
    const bankOffset = (sr - SPIRAL_R_MID) * Math.sin(0.14); // gentle 8-deg inward bank
    for (let turn = 0; turn < SPIRAL_TURNS; turn++) {
      const y = (turn + fracTurn) * 8.0 + bankOffset;
      cands.push({
        y,
        bankAngle: 0.14,
        zone: "sky-tower-spiral",
        floorIndex: clamp(Math.round(y / 8), 0, 4),
        worldSurface: "asphalt",
        onSkyRamp: true,
      });
    }
    // Top landing cap at y = 32 m near angle 0
    if (fracTurn < 0.04 || fracTurn > 0.985) {
      cands.push({
        y: 32.0 + bankOffset,
        bankAngle: 0.14,
        zone: "sky-tower-spiral",
        floorIndex: 4,
        worldSurface: "asphalt",
        onSkyRamp: true,
      });
    }
  }

  // Spiral-to-Tower Connector Bridges at x in [-50, -45], z in [-103, -89]
  if (x >= SPIRAL_CX + SPIRAL_R_MID + SPIRAL_HALF_W - 0.8 && x <= TOWER_CX - TOWER_HALF_W + 1.5 && Math.abs(z - TOWER_CZ) <= 6.5) {
    for (let f = 0; f < TOWER_FLOORS.length; f++) {
      cands.push({
        y: TOWER_FLOORS[f],
        bankAngle: 0,
        zone: "sky-tower-spiral",
        floorIndex: f,
        worldSurface: "asphalt",
        onSkyRamp: false,
      });
    }
  }

  // D. East Express Switchback Ramp (x in [46, 60], z in [-122, -70])
  if (x >= EAST_RAMP_X0 && x <= EAST_RAMP_X1 && z >= EAST_RAMP_Z_NORTH && z <= EAST_RAMP_Z_SOUTH) {
    const u = (z - EAST_RAMP_Z_NORTH) / (EAST_RAMP_Z_SOUTH - EAST_RAMP_Z_NORTH);
    // Alternating straight climbs between floors
    for (let f = 0; f < 4; f++) {
      const climb = f % 2 === 0 ? u : 1 - u;
      const y = f * 8.0 + climb * 8.0;
      cands.push({
        y,
        bankAngle: 0,
        zone: "sky-tower-spiral",
        floorIndex: f,
        worldSurface: "asphalt",
        onSkyRamp: true,
      });
    }
  }

  // E. East & West Glossy Fiery-Orange Hot-Wheels Wallride Arcs
  if (Math.abs(z) <= WALLRIDE_Z_HALF + 2 && Math.abs(x) >= 68 && Math.abs(x) <= 162) {
    const side: -1 | 1 = x < 0 ? -1 : 1;
    const t = clamp((WALLRIDE_Z_HALF - z) / (2 * WALLRIDE_Z_HALF), 0, 1);
    const ws = sampleWallrideArc(side, t);
    const dx = x - ws.cx;
    const dz = z - ws.cz;
    const lat = dx * ws.nx + dz * ws.nz;
    const effHalfW = WALLRIDE_HALF_W * Math.cos(ws.bankRad * 0.55);
    if (Math.abs(lat) <= Math.max(effHalfW, 5.2)) {
      const y = ws.cy + lat * Math.tan(ws.bankRad * 0.72);
      cands.push({
        y: Math.max(0, y),
        bankAngle: side * ws.bankRad,
        zone: side < 0 ? "wallride-west" : "wallride-east",
        floorIndex: 1,
        worldSurface: "asphalt",
        onSkyRamp: true,
      });
    }
  }

  // F. 3-Tier Floating Illuminated Sky-Islands (y = 12, 22, 34 m)
  for (const isl of SKY_ISLANDS) {
    const d = Math.hypot(x - isl.cx, z - isl.cz);
    if (d <= isl.radius) {
      cands.push({
        y: isl.y,
        bankAngle: 0,
        zone: "sky-island",
        floorIndex: isl.tier,
        worldSurface: "asphalt",
        onSkyRamp: false,
      });
    }
  }

  // G. Orange Connecting Sky-Ramps (0->12, 12->22, 22->34 m)
  for (const r of SKY_RAMPS) {
    const rx = r.x1 - r.x0;
    const rz = r.z1 - r.z0;
    const lenSq = rx * rx + rz * rz;
    if (lenSq < 1e-4) continue;
    const len = Math.sqrt(lenSq);
    const t = ((x - r.x0) * rx + (z - r.z0) * rz) / lenSq;
    if (t >= -0.02 && t <= 1.02) {
      const ct = clamp(t, 0, 1);
      const px = r.x0 + rx * ct;
      const pz = r.z0 + rz * ct;
      const lat = Math.hypot(x - px, z - pz);
      if (lat <= r.halfWidth) {
        const y = r.y0 + (r.y1 - r.y0) * smoothstep(0, 1, ct);
        cands.push({
          y,
          bankAngle: 0,
          zone: "sky-ramp",
          floorIndex: clamp(Math.round(y / 10), 0, 4),
          worldSurface: "asphalt",
          onSkyRamp: true,
        });
      }
    }
  }

  return cands;
}

function selectCandidate(cands: SurfaceCandidate[], currentY: number): SurfaceCandidate {
  // Pick the highest drivable surface at or slightly above currentY (+2.6 m climb tolerance)
  // so cars smoothly ascend ramps/spirals without ever snapping up through upper-floor ceilings!
  const ceilingCutoff = currentY + 2.6;
  let bestBelow: SurfaceCandidate | null = null;
  let lowestAny = cands[0];

  for (let i = 0; i < cands.length; i++) {
    const c = cands[i];
    if (c.y < lowestAny.y) lowestAny = c;
    if (c.y <= ceilingCutoff) {
      if (bestBelow === null || c.y > bestBelow.y) {
        bestBelow = c;
      }
    }
  }
  return bestBelow ?? lowestAny;
}

// ---------------------------------------------------------------------------
// Boost Pads & Aerial Jump Rings Definitions
// ---------------------------------------------------------------------------

function createBoostPadDefs(): BoostPadDef[] {
  return [
    // Rooftop Mega-Catapult dual boost pads
    { id: "boost-catapult-1", position: new THREE.Vector3(0, 33.4, -102), heading: 0, halfWidth: 5.0, halfLength: 7.0, boostStrength: 1.85, zone: "sky-tower-catapult" },
    { id: "boost-catapult-2", position: new THREE.Vector3(0, 37.8, -74), heading: 0, halfWidth: 5.0, halfLength: 7.0, boostStrength: 2.1, zone: "sky-tower-catapult" },
    // Mega-Bowl & Halfpipe approach boost pads
    { id: "boost-bowl-north", position: new THREE.Vector3(0, -1.6, 46), heading: 0, halfWidth: 5.5, halfLength: 6.5, boostStrength: 1.65, zone: "mega-bowl" },
    { id: "boost-halfpipe-w", position: new THREE.Vector3(-9, -3.9, 94), heading: Math.PI * 0.5, halfWidth: 4.5, halfLength: 7.5, boostStrength: 1.75, zone: "halfpipe-spine" },
    { id: "boost-halfpipe-e", position: new THREE.Vector3(9, -3.9, 94), heading: -Math.PI * 0.5, halfWidth: 4.5, halfLength: 7.5, boostStrength: 1.75, zone: "halfpipe-spine" },
    { id: "boost-bowl-south", position: new THREE.Vector3(0, 1.5, 146), heading: Math.PI, halfWidth: 5.5, halfLength: 6.5, boostStrength: 1.7, zone: "mega-bowl" },
    // Wallride entry boosters
    { id: "boost-wallride-w", position: new THREE.Vector3(-88, 1.4, 72), heading: -Math.PI * 0.78, halfWidth: 5.0, halfLength: 6.5, boostStrength: 1.8, zone: "wallride-west" },
    { id: "boost-wallride-e", position: new THREE.Vector3(88, 1.4, 72), heading: Math.PI * 0.78, halfWidth: 5.0, halfLength: 6.5, boostStrength: 1.8, zone: "wallride-east" },
    // Sky-Tower ground launch & Crown Sky-Island booster
    { id: "boost-apron-center", position: new THREE.Vector3(0, 0.05, -26), heading: Math.PI, halfWidth: 5.5, halfLength: 7.0, boostStrength: 1.6, zone: "apron" },
    { id: "boost-crown-island", position: new THREE.Vector3(0, 34.05, 14), heading: 0, halfWidth: 5.0, halfLength: 6.5, boostStrength: 1.9, zone: "sky-island" },
  ];
}

function createJumpRingDefs(): JumpRingDef[] {
  return [
    // 3 High-Altitude Rings along Rooftop Mega-Catapult Trajectory
    { id: "ring-catapult-1", position: new THREE.Vector3(0, 44.0, -34), radius: 7.8, yaw: 0, pitch: 0.12, zone: "sky-tower-catapult" },
    { id: "ring-catapult-2", position: new THREE.Vector3(0, 41.5, -10), radius: 7.8, yaw: 0, pitch: 0.06, zone: "sky-island" },
    { id: "ring-catapult-3", position: new THREE.Vector3(0, 39.5, 14), radius: 8.0, yaw: 0, pitch: -0.05, zone: "sky-island" },
    // 2 Rings soaring above East & West Hot-Wheels Wallride Apexes
    { id: "ring-wallride-w", position: new THREE.Vector3(-145, 22.0, 0), radius: 7.5, yaw: 0, pitch: 0, zone: "wallride-west" },
    { id: "ring-wallride-e", position: new THREE.Vector3(145, 22.0, 0), radius: 7.5, yaw: 0, pitch: 0, zone: "wallride-east" },
    // 3 Rings above Mega-Bowl & Halfpipe Spine
    { id: "ring-bowl-north", position: new THREE.Vector3(0, 16.5, 52), radius: 7.5, yaw: 0, pitch: 0.08, zone: "mega-bowl" },
    { id: "ring-halfpipe-crown", position: new THREE.Vector3(0, 23.5, 94), radius: 8.2, yaw: Math.PI * 0.5, pitch: 0, zone: "halfpipe-spine" },
    { id: "ring-bowl-south", position: new THREE.Vector3(0, 17.0, 140), radius: 7.5, yaw: 0, pitch: -0.08, zone: "mega-bowl" },
  ];
}

// ---------------------------------------------------------------------------
// Procedural Headless-Safe PBR DataTextures (0 DOM / 0 Canvas)
// ---------------------------------------------------------------------------

interface ArenaTextures {
  asphaltColor: THREE.DataTexture;
  asphaltNormal: THREE.DataTexture;
  asphaltRough: THREE.DataTexture;
  asphaltAO: THREE.DataTexture;
  concreteColor: THREE.DataTexture;
  concreteNormal: THREE.DataTexture;
  concreteAO: THREE.DataTexture;
  orangeColor: THREE.DataTexture;
  orangeNormal: THREE.DataTexture;
  orangeRough: THREE.DataTexture;
  orangeAO: THREE.DataTexture;
  skyTex: THREE.DataTexture;
  owned: THREE.Texture[];
}

function makeDataTex(
  data: Uint8Array,
  width: number,
  height: number,
  isColor: boolean,
  repeatX: number,
  repeatY: number,
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function createArenaTextures(): ArenaTextures {
  const owned: THREE.Texture[] = [];
  const sz = 256;

  // 1. Dark Polished Stadium Asphalt PBR Set (256x256)
  const aCol = new Uint8Array(sz * sz * 4);
  const aNrm = new Uint8Array(sz * sz * 4);
  const aRgh = new Uint8Array(sz * sz * 4);
  const aAO = new Uint8Array(sz * sz * 4);

  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      const u = x / (sz - 1);
      const v = y / (sz - 1);
      const idx = (y * sz + x) * 4;

      const micro = fbm2(u * 42, v * 42, 3);
      const agg = (hash2(x * 1.7, y * 1.7) - 0.5) * 18;
      const jointU = Math.abs(((u * 2) % 1) - 0.5) < 0.009;
      const jointV = Math.abs(((v * 2) % 1) - 0.5) < 0.009;
      const seam = jointU || jointV ? 0.78 : 1.0;

      const fineGrain = (hash2(x * 4.3, y * 3.9) - 0.5) * 22;
      const skid = Math.abs(Math.sin(v * 38.0 + u * 2.0)) < 0.08 ? 0.86 : 1.0;
      const laneWhite = Math.abs(u - 0.18) < 0.012 || Math.abs(u - 0.82) < 0.012;
      const laneAmber = Math.abs(u - 0.50) < 0.010;
      let base = (52 + micro * 26 + agg + fineGrain) * seam * skid;
      if (laneWhite) base = 188;
      else if (laneAmber) base = 150;
      aCol[idx] = clamp(Math.round(base * 0.98), 18, 220);
      aCol[idx + 1] = clamp(Math.round(base * 0.96), 18, 214);
      aCol[idx + 2] = clamp(Math.round(base * 0.90), 16, 200);
      aCol[idx + 3] = 255;

      const nx = 128 + (micro - 0.5) * 34 + (jointU ? -28 : 0);
      const ny = 128 + (agg * 0.9) + (jointV ? -28 : 0);
      aNrm[idx] = clamp(Math.round(nx), 64, 192);
      aNrm[idx + 1] = clamp(Math.round(ny), 64, 192);
      aNrm[idx + 2] = 248;
      aNrm[idx + 3] = 255;

      const rough = clamp(Math.round(92 + micro * 56 - (seam < 1 ? 18 : 0)), 52, 180);
      aRgh[idx] = rough;
      aRgh[idx + 1] = rough;
      aRgh[idx + 2] = rough;
      aRgh[idx + 3] = 255;

      const aoVal = clamp(Math.round((224 + micro * 28) * seam), 135, 255);
      aAO[idx] = aoVal;
      aAO[idx + 1] = aoVal;
      aAO[idx + 2] = aoVal;
      aAO[idx + 3] = 255;
    }
  }

  const asphaltColor = makeDataTex(aCol, sz, sz, true, 16, 16);
  const asphaltNormal = makeDataTex(aNrm, sz, sz, false, 16, 16);
  const asphaltRough = makeDataTex(aRgh, sz, sz, false, 16, 16);
  const asphaltAO = makeDataTex(aAO, sz, sz, false, 16, 16);
  owned.push(asphaltColor, asphaltNormal, asphaltRough, asphaltAO);

  // 2. Architectural Polished Concrete & Brushed Steel Deck PBR Set (256x256)
  const cCol = new Uint8Array(sz * sz * 4);
  const cNrm = new Uint8Array(sz * sz * 4);
  const cAO = new Uint8Array(sz * sz * 4);

  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      const u = x / (sz - 1);
      const v = y / (sz - 1);
      const idx = (y * sz + x) * 4;

      const n = fbm2(u * 18, v * 18, 3);
      const panelU = Math.abs(((u * 4) % 1) - 0.5) < 0.012;
      const panelV = Math.abs(((v * 4) % 1) - 0.5) < 0.012;
      const edge = panelU || panelV ? 0.82 : 1.0;

      const lum = (138 + (n - 0.5) * 32) * edge;
      cCol[idx] = clamp(Math.round(lum * 1.01), 60, 210);
      cCol[idx + 1] = clamp(Math.round(lum * 1.0), 60, 208);
      cCol[idx + 2] = clamp(Math.round(lum * 0.98), 58, 205);
      cCol[idx + 3] = 255;

      cNrm[idx] = clamp(Math.round(128 + (n - 0.5) * 26 + (panelU ? -24 : 0)), 70, 186);
      cNrm[idx + 1] = clamp(Math.round(128 + (n - 0.5) * 26 + (panelV ? -24 : 0)), 70, 186);
      cNrm[idx + 2] = 250;
      cNrm[idx + 3] = 255;

      const aoVal = clamp(Math.round((230 + (n - 0.5) * 24) * edge), 145, 255);
      cAO[idx] = aoVal;
      cAO[idx + 1] = aoVal;
      cAO[idx + 2] = aoVal;
      cAO[idx + 3] = 255;
    }
  }

  const concreteColor = makeDataTex(cCol, sz, sz, true, 6, 6);
  const concreteNormal = makeDataTex(cNrm, sz, sz, false, 6, 6);
  const concreteAO = makeDataTex(cAO, sz, sz, false, 6, 6);
  owned.push(concreteColor, concreteNormal, concreteAO);

  // 3. Glossy Fiery-Orange Hot-Wheels Track PBR Set (256x256)
  const oCol = new Uint8Array(sz * sz * 4);
  const oNrm = new Uint8Array(sz * sz * 4);
  const oRgh = new Uint8Array(sz * sz * 4);
  const oAO = new Uint8Array(sz * sz * 4);

  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      const u = x / (sz - 1);
      const v = y / (sz - 1);
      const idx = (y * sz + x) * 4;

      const grain = (fbm2(u * 22, v * 22, 2) - 0.5) * 12;
      const groove = Math.sin(u * Math.PI * 34) * 0.5 + 0.5;
      let r = 250 + grain - groove * 10;
      let g = 92 + grain * 0.6 - groove * 7;
      let b = 12 + grain * 0.2;

      const distC = Math.abs(u - 0.5);
      const isWhite = Math.abs(distC - 0.022) < 0.008;
      const isGold = Math.abs(distC - 0.044) < 0.007;
      const edgeAO = clamp(Math.min(u, 1 - u) / 0.1, 0.5, 1.0);
      const seam = Math.abs(((v * 2) % 1) - 0.5) < 0.012;

      let rough = 42 + groove * 14;
      let nx = 128 + Math.cos(u * Math.PI * 34) * 14;
      let ny = 128;

      if (isWhite) {
        r = 252;
        g = 250;
        b = 244;
        rough = 52;
      } else if (isGold) {
        r = 255;
        g = 212;
        b = 34;
        rough = 54;
      }
      if (seam) {
        r *= 0.78;
        g *= 0.78;
        b *= 0.78;
        ny = 98;
      }

      oCol[idx] = clamp(Math.round(r), 0, 255);
      oCol[idx + 1] = clamp(Math.round(g), 0, 255);
      oCol[idx + 2] = clamp(Math.round(b), 0, 255);
      oCol[idx + 3] = 255;

      oNrm[idx] = clamp(Math.round(nx), 64, 192);
      oNrm[idx + 1] = clamp(Math.round(ny), 64, 192);
      oNrm[idx + 2] = 250;
      oNrm[idx + 3] = 255;

      const rv = clamp(Math.round(rough), 34, 96);
      oRgh[idx] = rv;
      oRgh[idx + 1] = rv;
      oRgh[idx + 2] = rv;
      oRgh[idx + 3] = 255;

      const aoVal = clamp(Math.round(edgeAO * (seam ? 185 : 248)), 110, 255);
      oAO[idx] = aoVal;
      oAO[idx + 1] = aoVal;
      oAO[idx + 2] = aoVal;
      oAO[idx + 3] = 255;
    }
  }

  const orangeColor = makeDataTex(oCol, sz, sz, true, 1, 1);
  const orangeNormal = makeDataTex(oNrm, sz, sz, false, 1, 1);
  const orangeRough = makeDataTex(oRgh, sz, sz, false, 1, 1);
  const orangeAO = makeDataTex(oAO, sz, sz, false, 1, 1);
  owned.push(orangeColor, orangeNormal, orangeRough, orangeAO);

  // 4. Crisp Golden-Sunset Stadium HDR Equirectangular Sky Texture (256x128)
  const sw = 256;
  const sh = 128;
  const skyData = new Uint8Array(sw * sh * 4);
  for (let y = 0; y < sh; y++) {
    const v = y / (sh - 1); // 0 = bottom, 1 = zenith
    for (let x = 0; x < sw; x++) {
      const u = x / (sw - 1);
      const idx = (y * sw + x) * 4;

      // Golden-hour sunset sky gradient: warm amber horizon -> coral mid -> deep twilight indigo zenith
      let r: number;
      let g: number;
      let b: number;
      if (v < 0.46) {
        const t = v / 0.46;
        r = 52 + t * 140;
        g = 42 + t * 92;
        b = 58 + t * 52;
      } else if (v < 0.62) {
        const t = (v - 0.46) / 0.16;
        r = 252 - t * 68;
        g = 166 - t * 54;
        b = 98 + t * 38;
      } else {
        const t = (v - 0.62) / 0.38;
        r = 184 * (1 - t) + 22 * t;
        g = 112 * (1 - t) + 34 * t;
        b = 136 * (1 - t) + 84 * t;
      }

      // Warm golden sun disc near u = 0.22, v = 0.54
      const du = Math.min(Math.abs(u - 0.22), 1 - Math.abs(u - 0.22));
      const dv = v - 0.54;
      const sunD = Math.hypot(du * 2.0, dv);
      const sunGlow = Math.exp(-sunD * sunD * 42) * 95;
      const cloud = Math.max(0, fbm2(u * 10, v * 6, 3) - 0.52) * smoothstep(0.48, 0.72, v) * 65;

      skyData[idx] = clamp(Math.round(r + sunGlow + cloud * 1.1), 0, 255);
      skyData[idx + 1] = clamp(Math.round(g + sunGlow * 0.72 + cloud * 0.75), 0, 255);
      skyData[idx + 2] = clamp(Math.round(b + sunGlow * 0.32 + cloud * 0.45), 0, 255);
      skyData[idx + 3] = 255;
    }
  }

  const skyTex = new THREE.DataTexture(skyData, sw, sh, THREE.RGBAFormat);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  skyTex.mapping = THREE.EquirectangularReflectionMapping;
  skyTex.magFilter = THREE.LinearFilter;
  skyTex.minFilter = THREE.LinearFilter;
  skyTex.needsUpdate = true;
  owned.push(skyTex);

  return {
    asphaltColor,
    asphaltNormal,
    asphaltRough,
    asphaltAO,
    concreteColor,
    concreteNormal,
    concreteAO,
    orangeColor,
    orangeNormal,
    orangeRough,
    orangeAO,
    skyTex,
    owned,
  };
}

// ---------------------------------------------------------------------------
// Geometry Merge Normalization Helper (Always Non-Indexed + uv1 for AO)
// ---------------------------------------------------------------------------

function prepGeo(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute("normal")) g.computeVertexNormals();
  const posCount = g.getAttribute("position").count;
  if (!g.getAttribute("uv")) {
    g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(posCount * 2), 2));
  }
  if (!g.getAttribute("uv1")) {
    const uv = g.getAttribute("uv");
    g.setAttribute("uv1", new THREE.BufferAttribute(new Float32Array(uv.array), 2));
  }
  // Strip extra attributes so mergeGeometries never fails
  for (const key of Object.keys(g.attributes)) {
    if (key !== "position" && key !== "normal" && key !== "uv" && key !== "uv1") {
      g.deleteAttribute(key);
    }
  }
  return g;
}

function safeMerge(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const prepped = geos.map((g) => prepGeo(g));
  const merged = mergeGeometries(prepped, false);
  for (const g of prepped) g.dispose();
  if (!merged) {
    throw new Error("VerticalStuntArena: mergeGeometries returned null");
  }
  return merged;
}

function countGeoTris(geo: THREE.BufferGeometry): number {
  const idx = geo.index;
  if (idx) return Math.floor(idx.count / 3);
  const pos = geo.getAttribute("position");
  return pos ? Math.floor(pos.count / 3) : 0;
}

// ---------------------------------------------------------------------------
// Sculpted Procedural Mesh Builders
// ---------------------------------------------------------------------------

function buildStadiumFloorMeshGeo(): THREE.BufferGeometry {
  // Polar radial grid around the 420 m stadium, sculpted directly from evalBaseStadiumSurface
  // so the 360-deg Mega-Bowl, Twin Halfpipe Spine, and Outer Banked Rim match physics 1:1!
  const segX = 96;
  const segZ = 96;
  const size = ARENA_RADIUS * 2.04;
  const geo = new THREE.PlaneGeometry(size, size, segX, segZ);
  geo.rotateX(-Math.PI * 0.5);

  const pos = geo.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const c = evalBaseStadiumSurface(x, z);
    pos.setY(i, c.y);
  }
  geo.computeVertexNormals();
  return prepGeo(geo);
}

function buildRibbonStrip(
  samples: Array<{
    cx: number;
    cy: number;
    cz: number;
    nx: number;
    nz: number;
    halfW: number;
    bankRad: number;
    v: number;
  }>,
  thickness: number,
): THREE.BufferGeometry {
  const n = samples.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const cosB = Math.cos(s.bankRad);
    const sinB = Math.sin(s.bankRad);

    // 4 cross-section vertices: top-left, top-right, bottom-right, bottom-left
    const lx = s.cx - s.nx * s.halfW * cosB;
    const lz = s.cz - s.nz * s.halfW * cosB;
    const ly = s.cy - s.halfW * sinB;

    const rx = s.cx + s.nx * s.halfW * cosB;
    const rz = s.cz + s.nz * s.halfW * cosB;
    const ry = s.cy + s.halfW * sinB;

    positions.push(
      lx, ly, lz,
      rx, ry, rz,
      rx, ry - thickness, rz,
      lx, ly - thickness, lz,
    );
    uvs.push(
      0, s.v,
      1, s.v,
      1, s.v,
      0, s.v,
    );
  }

  for (let i = 0; i < n - 1; i++) {
    const a = i * 4;
    const b = (i + 1) * 4;
    // Top surface
    indices.push(a + 0, b + 0, a + 1, a + 1, b + 0, b + 1);
    // Right side
    indices.push(a + 1, b + 1, a + 2, a + 2, b + 1, b + 2);
    // Bottom surface
    indices.push(a + 2, b + 2, a + 3, a + 3, b + 2, b + 3);
    // Left side
    indices.push(a + 3, b + 3, a + 0, a + 0, b + 3, b + 0);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return prepGeo(geo);
}

// ---------------------------------------------------------------------------
// Main Arena Builder: buildVerticalStuntArena
// ---------------------------------------------------------------------------

export function buildVerticalStuntArena(
  _assets?: LoadedAssetsLike,
  options: VerticalStuntArenaOptions = {},
): VerticalStuntArenaWorldRefs {
  const _seed = options.seed ?? 777;
  void _seed;

  const group = new THREE.Group();
  group.name = "VerticalSkyStuntArena";

  const tex = createArenaTextures();
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];

  // -------------------------------------------------------------------------
  // High-Gloss PBR Materials (0 transmission, all emissive <= 0.44)
  // -------------------------------------------------------------------------

  const asphaltMat = new THREE.MeshStandardMaterial({
    map: tex.asphaltColor,
    normalMap: tex.asphaltNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: tex.asphaltRough,
    aoMap: tex.asphaltAO,
    aoMapIntensity: 0.9,
    roughness: 0.88,
    metalness: 0.03,
    envMapIntensity: 0.28,
    emissiveIntensity: 0,
  });

  const concreteMat = new THREE.MeshStandardMaterial({
    map: tex.concreteColor,
    normalMap: tex.concreteNormal,
    normalScale: new THREE.Vector2(0.65, 0.65),
    aoMap: tex.concreteAO,
    aoMapIntensity: 0.95,
    roughness: 0.90,
    metalness: 0.03,
    envMapIntensity: 0.32,
    emissiveIntensity: 0,
  });

  const brushedSteelMat = new THREE.MeshStandardMaterial({
    color: 0x3b4452,
    aoMap: tex.concreteAO,
    aoMapIntensity: 0.8,
    roughness: 0.24,
    metalness: 0.82,
    emissiveIntensity: 0,
  });

  // Glossy Fiery-Orange Hot-Wheels Clearcoat Track (0 transmission!)
  const orangeTrackMat = new THREE.MeshPhysicalMaterial({
    map: tex.orangeColor,
    normalMap: tex.orangeNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: tex.orangeRough,
    aoMap: tex.orangeAO,
    aoMapIntensity: 0.85,
    roughness: 0.82,
    metalness: 0.04,
    clearcoat: 0.08,
    clearcoatRoughness: 0.45,
    emissiveIntensity: 0,
  });

  // Iconic Hot-Wheels Electric Blue Guide Rails
  const blueRailMat = new THREE.MeshPhysicalMaterial({
    color: 0x0b74e8,
    aoMap: tex.concreteAO,
    aoMapIntensity: 0.7,
    roughness: 0.22,
    metalness: 0.2,
    clearcoat: 0.85,
    clearcoatRoughness: 0.14,
    emissiveIntensity: 0,
  });

  // Tinted BLEND Glass Safety Parapets (STRICTLY 0 transmission!)
  const glassParapetMat = new THREE.MeshStandardMaterial({
    color: 0x7ec8e8,
    roughness: 0.12,
    metalness: 0.25,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    side: THREE.DoubleSide,
    emissiveIntensity: 0,
  });

  // Glowing Cyan/Gold Boost-Pad Chevrons (emissiveIntensity <= 0.44)
  const boostCanvas = document.createElement("canvas");
  boostCanvas.width = 256;
  boostCanvas.height = 128;
  const bgx = boostCanvas.getContext("2d")!;
  bgx.fillStyle = "#1a1e24";
  bgx.fillRect(0, 0, 256, 128);
  bgx.strokeStyle = "#2c333c";
  bgx.lineWidth = 10;
  bgx.strokeRect(6, 6, 244, 116);
  for (let i = 0; i < 3; i++) {
    const x0 = 28 + i * 72;
    bgx.fillStyle = i === 1 ? "#ffb23a" : "#3ad6f0";
    bgx.beginPath();
    bgx.moveTo(x0, 22);
    bgx.lineTo(x0 + 46, 64);
    bgx.lineTo(x0, 106);
    bgx.lineTo(x0 + 16, 106);
    bgx.lineTo(x0 + 62, 64);
    bgx.lineTo(x0 + 16, 22);
    bgx.closePath();
    bgx.fill();
  }
  const boostTex = new THREE.CanvasTexture(boostCanvas);
  boostTex.colorSpace = THREE.SRGBColorSpace;
  const boostMat = new THREE.MeshStandardMaterial({
    map: boostTex,
    color: 0xffffff,
    emissive: new THREE.Color(0xffb23a),
    emissiveMap: boostTex,
    emissiveIntensity: 0.38,
    roughness: 0.46,
    metalness: 0.42,
  });

  // Glowing Gold/Amber Floor Strips & Ring Core (emissiveIntensity <= 0.42)
  const goldGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffc83d,
    emissive: new THREE.Color(0xffaa18),
    emissiveIntensity: 0.42,
    roughness: 0.28,
    metalness: 0.35,
  });

  // Stadium Floodlight Head Material (emissiveIntensity <= 0.42)
  const lampHeadMat = new THREE.MeshStandardMaterial({
    color: 0xfff2d6,
    emissive: new THREE.Color(0xffd999),
    emissiveIntensity: 0.42,
    roughness: 0.2,
    metalness: 0.1,
  });

  ownedMats.push(
    asphaltMat,
    concreteMat,
    brushedSteelMat,
    orangeTrackMat,
    blueRailMat,
    glassParapetMat,
    boostMat,
    goldGlowMat,
    lampHeadMat,
  );

  // Buckets for merged static geometry (keeps DrawCalls super lean!)
  const concreteGeos: THREE.BufferGeometry[] = [];
  const steelGeos: THREE.BufferGeometry[] = [];
  const orangeGeos: THREE.BufferGeometry[] = [];
  const blueRailGeos: THREE.BufferGeometry[] = [];
  const glassGeos: THREE.BufferGeometry[] = [];
  const boostGeos: THREE.BufferGeometry[] = [];
  const goldGlowGeos: THREE.BufferGeometry[] = [];

  const pushBox = (
    bucket: THREE.BufferGeometry[],
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ): void => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rx !== 0) g.rotateX(rx);
    if (ry !== 0) g.rotateY(ry);
    if (rz !== 0) g.rotateZ(rz);
    g.translate(x, y, z);
    bucket.push(g);
  };

  // -------------------------------------------------------------------------
  // 1. Sculpted Stadium Floor + 360-deg Mega-Bowl + Giant Halfpipe + Rim
  // -------------------------------------------------------------------------
  const floorGeo = buildStadiumFloorMeshGeo();
  ownedGeos.push(floorGeo);
  const floorMesh = new THREE.Mesh(floorGeo, asphaltMat);
  floorMesh.name = "ArenaStadiumFloor";
  floorMesh.receiveShadow = true;
  group.add(floorMesh);

  // Architectural Rim Coping Ring & Halfpipe Spine Crest Highlight
  const rimCoping = new THREE.TorusGeometry(RIM_OUTER_R - 1.5, 1.35, 8, 64);
  rimCoping.rotateX(Math.PI * 0.5);
  rimCoping.translate(0, RIM_TOP_Y + 0.4, 0);
  steelGeos.push(rimCoping);

  const bowlRimHighlight = new THREE.TorusGeometry(BOWL_WALL_R, 0.35, 6, 48);
  bowlRimHighlight.rotateX(Math.PI * 0.5);
  bowlRimHighlight.translate(BOWL_CX, BOWL_LIP_Y + 0.15, BOWL_CZ);
  goldGlowGeos.push(bowlRimHighlight);

  // -------------------------------------------------------------------------
  // 2. Zone 1: 5-Floor Sky-Tower & Multi-Story Parking Decks
  // -------------------------------------------------------------------------
  for (let f = 1; f < TOWER_FLOORS.length; f++) {
    const fy = TOWER_FLOORS[f];
    const hasJumpGap = f >= 1 && f <= 3;

    if (hasJumpGap) {
      // Main North-to-Mid deck slab (z in [-128, -76])
      pushBox(concreteGeos, TOWER_HALF_W * 2, 0.85, 52, TOWER_CX, fy - 0.425, TOWER_CZ - 6);
      // South-West & South-East flanking deck wings around the central 24 m Jump Gap
      pushBox(concreteGeos, 34, 0.85, 12, TOWER_CX - 29, fy - 0.425, TOWER_CZ + 26);
      pushBox(concreteGeos, 34, 0.85, 12, TOWER_CX + 29, fy - 0.425, TOWER_CZ + 26);
      // Subtle angled kick-lip before the jump gap
      pushBox(orangeGeos, 24, 0.45, 10.5, TOWER_CX, fy + 0.55, TOWER_CZ + 15, -0.15, 0, 0);
      // Glowing jump-gap edge indicator
      pushBox(boostGeos, 24, 0.18, 0.65, TOWER_CX, fy + 1.55, TOWER_CZ + 19.8);
    } else {
      // Full Floor 4 Rooftop slab
      pushBox(concreteGeos, TOWER_HALF_W * 2, 0.95, TOWER_HALF_D * 2, TOWER_CX, fy - 0.475, TOWER_CZ);
    }

    // Perimeter illuminated architectural floor-edge strip (emissive <= 0.42)
    pushBox(goldGlowGeos, TOWER_HALF_W * 2 + 0.3, 0.24, 0.28, TOWER_CX, fy - 0.15, TOWER_CZ - TOWER_HALF_D - 0.1);
    for (let s = -8; s <= 8; s++) {
      pushBox(goldGlowGeos, 2.2, 0.42, 0.08, TOWER_CX + s * 5.4, fy - 0.42, TOWER_CZ - TOWER_HALF_D - 0.22);
    }
    pushBox(goldGlowGeos, 34, 0.24, 0.28, TOWER_CX - 29, fy - 0.15, TOWER_CZ + TOWER_HALF_D + 0.1);
    pushBox(goldGlowGeos, 34, 0.24, 0.28, TOWER_CX + 29, fy - 0.15, TOWER_CZ + TOWER_HALF_D + 0.1);

    // Tinted BLEND Glass Safety Parapets + Brushed-Steel Handrails (leaving West/East ramp portals open)
    // North parapet
    pushBox(glassGeos, TOWER_HALF_W * 2 - 4, 1.35, 0.14, TOWER_CX, fy + 0.72, TOWER_CZ - TOWER_HALF_D + 0.25);
    pushBox(steelGeos, TOWER_HALF_W * 2 - 4, 0.14, 0.24, TOWER_CX, fy + 1.44, TOWER_CZ - TOWER_HALF_D + 0.25);
    // South flanking parapets
    pushBox(glassGeos, 32, 1.35, 0.14, TOWER_CX - 29, fy + 0.72, TOWER_CZ + TOWER_HALF_D - 0.25);
    pushBox(steelGeos, 32, 0.14, 0.24, TOWER_CX - 29, fy + 1.44, TOWER_CZ + TOWER_HALF_D - 0.25);
    pushBox(glassGeos, 32, 1.35, 0.14, TOWER_CX + 29, fy + 0.72, TOWER_CZ + TOWER_HALF_D - 0.25);
    pushBox(steelGeos, 32, 0.14, 0.24, TOWER_CX + 29, fy + 1.44, TOWER_CZ + TOWER_HALF_D - 0.25);

    // Under-deck brushed-steel structural I-beams for architectural depth
    pushBox(steelGeos, TOWER_HALF_W * 2 - 2, 0.55, 0.6, TOWER_CX, fy - 1.15, TOWER_CZ - 18);
    pushBox(steelGeos, TOWER_HALF_W * 2 - 2, 0.55, 0.6, TOWER_CX, fy - 1.15, TOWER_CZ + 10);
  }

  // Sculpted Octagonal Structural Piers supporting all 5 Sky-Tower Decks
  const pierCoords: Array<[number, number]> = [
    [-44, -126], [0, -126], [44, -126],
    [-44, -96], [44, -96],
    [-44, -66], [-14, -66], [14, -66], [44, -66],
  ];
  for (const [px, pz] of pierCoords) {
    const col = new THREE.CylinderGeometry(1.15, 1.45, 32.5, 8);
    col.translate(px, 16.25, pz);
    steelGeos.push(col);
  }

  // West Banked Spiral Ascent Ramp (4 continuous turns from y = 0 -> 32 m)
  const spiralSamples: Array<{
    cx: number; cy: number; cz: number; nx: number; nz: number; halfW: number; bankRad: number; v: number;
  }> = [];
  const spiralSteps = 96;
  for (let i = 0; i <= spiralSteps; i++) {
    const u = i / spiralSteps; // [0..1] across 4 full turns
    const ang = u * SPIRAL_TURNS * Math.PI * 2;
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    spiralSamples.push({
      cx: SPIRAL_CX + cosA * SPIRAL_R_MID,
      cy: u * 32.0,
      cz: SPIRAL_CZ + sinA * SPIRAL_R_MID,
      nx: cosA,
      nz: sinA,
      halfW: SPIRAL_HALF_W,
      bankRad: 0.14,
      v: u * 24,
    });
  }
  concreteGeos.push(buildRibbonStrip(spiralSamples, 0.65));

  // Spiral Central Core Tower + Outer Blue/Orange Safety Rail
  const spiralCore = new THREE.CylinderGeometry(5.5, 6.4, 34, 16);
  spiralCore.translate(SPIRAL_CX, 17, SPIRAL_CZ);
  steelGeos.push(spiralCore);

  // Spiral-to-Tower Connector Bridges at all 5 floors
  for (let f = 1; f < TOWER_FLOORS.length; f++) {
    pushBox(concreteGeos, 5.0, 0.65, 13.0, -47.2, TOWER_FLOORS[f] - 0.325, TOWER_CZ);
    pushBox(goldGlowGeos, 5.0, 0.18, 0.25, -47.2, TOWER_FLOORS[f] + 0.1, TOWER_CZ - 6.4);
    pushBox(goldGlowGeos, 5.0, 0.18, 0.25, -47.2, TOWER_FLOORS[f] + 0.1, TOWER_CZ + 6.4);
  }

  // East Express Switchback Ramp Slabs (4 segments)
  for (let f = 0; f < 4; f++) {
    const len = EAST_RAMP_Z_SOUTH - EAST_RAMP_Z_NORTH;
    const rise = 8.0;
    const hyp = Math.hypot(len, rise);
    const pitch = Math.atan2(rise, len) * (f % 2 === 0 ? -1 : 1);
    const cx = (EAST_RAMP_X0 + EAST_RAMP_X1) * 0.5;
    const cz = (EAST_RAMP_Z_NORTH + EAST_RAMP_Z_SOUTH) * 0.5;
    pushBox(concreteGeos, EAST_RAMP_X1 - EAST_RAMP_X0, 0.55, hyp, cx, f * 8 + 4 - 0.28, cz, pitch, 0, 0);
  }

  // Rooftop Mega-Catapult Ramp (Floor 4: y = 32 -> 42.5 m, glossy fiery-orange!)
  const cataSamples: Array<{
    cx: number; cy: number; cz: number; nx: number; nz: number; halfW: number; bankRad: number; v: number;
  }> = [];
  const cataSteps = 20;
  for (let i = 0; i <= cataSteps; i++) {
    const u = i / cataSteps;
    const z = CATA_Z_START + (CATA_Z_END - CATA_Z_START) * u;
    const y = CATA_Y_START + (CATA_Y_END - CATA_Y_START) * Math.pow(u, 1.55);
    cataSamples.push({
      cx: TOWER_CX,
      cy: y,
      cz: z,
      nx: 1,
      nz: 0,
      halfW: CATA_HALF_W,
      bankRad: 0,
      v: u * 6,
    });
  }
  orangeGeos.push(buildRibbonStrip(cataSamples, 0.75));
  // Blue side guide rails on the Rooftop Mega-Catapult
  for (const side of [-1, 1] as const) {
    const railSamples = cataSamples.map((s) => ({
      ...s,
      cx: s.cx + side * (CATA_HALF_W + 0.35),
      cy: s.cy + 0.85,
      halfW: 0.32,
    }));
    blueRailGeos.push(buildRibbonStrip(railSamples, 0.95));
  }

  // -------------------------------------------------------------------------
  // 3. Zone 3: Glossy Fiery-Orange Hot-Wheels Wallride Arcs (East & West)
  // -------------------------------------------------------------------------
  for (const side of [-1, 1] as const) {
    const wrSamples: Array<{
      cx: number; cy: number; cz: number; nx: number; nz: number; halfW: number; bankRad: number; v: number;
    }> = [];
    const wrSteps = 44;
    for (let i = 0; i <= wrSteps; i++) {
      const t = i / wrSteps;
      const ws = sampleWallrideArc(side, t);
      wrSamples.push({
        cx: ws.cx,
        cy: ws.cy,
        cz: ws.cz,
        nx: ws.nx,
        nz: ws.nz,
        halfW: WALLRIDE_HALF_W,
        bankRad: ws.bankRad,
        v: t * 18,
      });
    }
    orangeGeos.push(buildRibbonStrip(wrSamples, 0.6));

    // Iconic Blue/Orange Top & Bottom Guide Rails along each Wallride Arc
    for (const edge of [-1, 1] as const) {
      const railSamples = wrSamples.map((s) => {
        const cosB = Math.cos(s.bankRad);
        const sinB = Math.sin(s.bankRad);
        const off = edge * (WALLRIDE_HALF_W + 0.32);
        return {
          cx: s.cx + s.nx * off * cosB,
          cy: s.cy + off * sinB + 0.55,
          cz: s.cz + s.nz * off * cosB,
          nx: s.nx,
          nz: s.nz,
          halfW: 0.32,
          bankRad: s.bankRad,
          v: s.v,
        };
      });
      blueRailGeos.push(buildRibbonStrip(railSamples, 0.72));
    }

    // Architectural Steel A-Frame Support Pylons under each Wallride Arc
    for (let k = 1; k <= 5; k++) {
      const t = k / 6;
      const ws = sampleWallrideArc(side, t);
      if (ws.cy > 2.0) {
        const p = new THREE.CylinderGeometry(0.75, 1.15, ws.cy, 8);
        p.translate(ws.cx, ws.cy * 0.5, ws.cz);
        steelGeos.push(p);
      }
    }
  }

  // -------------------------------------------------------------------------
  // 4. Zone 3: 3-Tier Floating Sky-Islands & Orange Connecting Sky-Ramps
  // -------------------------------------------------------------------------
  for (const isl of SKY_ISLANDS) {
    // Sleek chamfered octagonal floating sky-deck
    const deck = new THREE.CylinderGeometry(isl.radius, isl.radius * 0.86, 1.4, 8);
    deck.translate(isl.cx, isl.y - 0.7, isl.cz);
    concreteGeos.push(deck);

    // Underside brushed-steel thruster/halo ring
    const underRing = new THREE.TorusGeometry(isl.radius * 0.78, 0.55, 6, 16);
    underRing.rotateX(Math.PI * 0.5);
    underRing.translate(isl.cx, isl.y - 1.55, isl.cz);
    steelGeos.push(underRing);

    // Glowing perimeter beacon ring (emissive <= 0.42)
    const glowRing = new THREE.TorusGeometry(isl.radius + 0.15, 0.22, 6, 24);
    glowRing.rotateX(Math.PI * 0.5);
    glowRing.translate(isl.cx, isl.y - 0.1, isl.cz);
    goldGlowGeos.push(glowRing);
  }

  for (const r of SKY_RAMPS) {
    const rx = r.x1 - r.x0;
    const rz = r.z1 - r.z0;
    const len = Math.hypot(rx, rz) || 1;
    const nx = -rz / len;
    const nz = rx / len;
    const steps = 12;
    const rSamples: Array<{
      cx: number; cy: number; cz: number; nx: number; nz: number; halfW: number; bankRad: number; v: number;
    }> = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      rSamples.push({
        cx: r.x0 + rx * t,
        cy: r.y0 + (r.y1 - r.y0) * smoothstep(0, 1, t),
        cz: r.z0 + rz * t,
        nx,
        nz,
        halfW: r.halfWidth,
        bankRad: 0,
        v: t * 5,
      });
    }
    orangeGeos.push(buildRibbonStrip(rSamples, 0.48));
    // Blue guide rails
    for (const edge of [-1, 1] as const) {
      const railSamples = rSamples.map((s) => ({
        ...s,
        cx: s.cx + edge * s.nx * (r.halfWidth + 0.26),
        cz: s.cz + edge * s.nz * (r.halfWidth + 0.26),
        cy: s.cy + 0.55,
        halfW: 0.24,
      }));
      blueRailGeos.push(buildRibbonStrip(railSamples, 0.65));
    }
  }

  // -------------------------------------------------------------------------
  // 5. Boost-Pad Chevron Strips (emissive <= 0.42)
  // -------------------------------------------------------------------------
  const boostPads = createBoostPadDefs();
  for (const bp of boostPads) {
    // 3 glowing angled chevron bars per boost pad
    for (let c = -1; c <= 1; c++) {
      const offZ = c * 3.2;
      const cosH = Math.cos(bp.heading);
      const sinH = Math.sin(bp.heading);
      const cx = bp.position.x + sinH * offZ;
      const cz = bp.position.z + cosH * offZ;
      pushBox(boostGeos, bp.halfWidth * 1.45, 0.024, 0.95, cx, bp.position.y + 0.012, cz, 0, bp.heading, 0);
    }
  }

  // -------------------------------------------------------------------------
  // 6. 12 Stadium Floodlight Pylons around the Perimeter Rim
  // -------------------------------------------------------------------------
  const lampPositions: THREE.Vector3[] = [];
  const PYLON_COUNT = 12;
  for (let i = 0; i < PYLON_COUNT; i++) {
    const ang = (i / PYLON_COUNT) * Math.PI * 2 + Math.PI / 12;
    const px = Math.cos(ang) * (RIM_OUTER_R - 2.0);
    const pz = Math.sin(ang) * (RIM_OUTER_R - 2.0);
    const baseY = RIM_TOP_Y - 1.0;
    const mastH = 34.0;

    // Tapered steel stadium mast
    const mast = new THREE.CylinderGeometry(0.65, 1.35, mastH, 8);
    mast.translate(px, baseY + mastH * 0.5, pz);
    steelGeos.push(mast);

    // Light gantry bar angled inward toward arena center
    const headY = baseY + mastH;
    const headX = Math.cos(ang) * (RIM_OUTER_R - 5.5);
    const headZ = Math.sin(ang) * (RIM_OUTER_R - 5.5);
    pushBox(steelGeos, 9.5, 1.6, 1.8, headX, headY, headZ, 0, -ang + Math.PI * 0.5, 0);
    lampPositions.push(new THREE.Vector3(headX, headY - 0.5, headZ));
  }

  // Merge static buckets into ultra-lean draw-call meshes
  const addMerged = (geos: THREE.BufferGeometry[], mat: THREE.Material, name: string): number => {
    if (geos.length === 0) return 0;
    const merged = safeMerge(geos);
    for (const g of geos) g.dispose();
    ownedGeos.push(merged);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.castShadow = mat !== glassParapetMat;
    mesh.receiveShadow = true;
    group.add(mesh);
    return countGeoTris(merged);
  };

  let totalTris = countGeoTris(floorGeo);
  let totalDrawCalls = 1; // floorMesh

  totalTris += addMerged(concreteGeos, concreteMat, "ArenaConcreteDecks");
  totalDrawCalls += 1;
  totalTris += addMerged(steelGeos, brushedSteelMat, "ArenaBrushedSteel");
  totalDrawCalls += 1;
  totalTris += addMerged(orangeGeos, orangeTrackMat, "ArenaOrangeHotWheelsTrack");
  totalDrawCalls += 1;
  totalTris += addMerged(blueRailGeos, blueRailMat, "ArenaBlueGuideRails");
  totalDrawCalls += 1;
  totalTris += addMerged(glassGeos, glassParapetMat, "ArenaGlassParapets");
  totalDrawCalls += 1;
  totalTris += addMerged(boostGeos, boostMat, "ArenaBoostChevrons");
  totalDrawCalls += 1;
  totalTris += addMerged(goldGlowGeos, goldGlowMat, "ArenaGoldBeaconStrips");
  totalDrawCalls += 1;

  // -------------------------------------------------------------------------
  // 7. 8 Rotating Glowing Aerial Jump Rings (Instanced / Animated)
  // -------------------------------------------------------------------------
  const jumpRings = createJumpRingDefs();
  const ringOuterGeo = prepGeo(new THREE.TorusGeometry(1.0, 0.085, 8, 28));
  const ringInnerGeo = prepGeo(new THREE.TorusGeometry(0.91, 0.042, 6, 28));
  ownedGeos.push(ringOuterGeo, ringInnerGeo);

  const ringOuterInst = new THREE.InstancedMesh(ringOuterGeo, brushedSteelMat, jumpRings.length);
  ringOuterInst.name = "ArenaJumpRingsOuter";
  const ringInnerInst = new THREE.InstancedMesh(ringInnerGeo, goldGlowMat, jumpRings.length);
  ringInnerInst.name = "ArenaJumpRingsGlow";
  group.add(ringOuterInst, ringInnerInst);
  totalDrawCalls += 2;
  totalTris += (countGeoTris(ringOuterGeo) + countGeoTris(ringInnerGeo)) * jumpRings.length;

  // -------------------------------------------------------------------------
  // 8. Stadium Floodlight Lamp Glows (InstancedMesh)
  // -------------------------------------------------------------------------
  const lampGlowGeo = new THREE.BoxGeometry(8.6, 1.1, 0.45);
  ownedGeos.push(lampGlowGeo);
  const lampGlows = new THREE.InstancedMesh(lampGlowGeo, lampHeadMat, lampPositions.length);
  lampGlows.name = "ArenaFloodlightGlows";
  const dummy = new THREE.Object3D();
  for (let i = 0; i < lampPositions.length; i++) {
    const lp = lampPositions[i];
    dummy.position.copy(lp);
    dummy.lookAt(0, 6, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    lampGlows.setMatrixAt(i, dummy.matrix);
  }
  lampGlows.instanceMatrix.needsUpdate = true;
  group.add(lampGlows);
  totalDrawCalls += 1;
  totalTris += countGeoTris(lampGlowGeo) * lampPositions.length;

  // -------------------------------------------------------------------------
  // 9. Golden-Sunset Stadium SkyDome & Sunlit Speed Motes
  // -------------------------------------------------------------------------
  const skyGeo = new THREE.SphereGeometry(620, 24, 16);
  ownedGeos.push(skyGeo);
  const skyMat = new THREE.MeshBasicMaterial({
    map: tex.skyTex,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  ownedMats.push(skyMat);
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.name = "ArenaSunsetSkyDome";
  group.add(skyDome);
  totalDrawCalls += 1;
  totalTris += countGeoTris(skyGeo);

  const MOTE_COUNT = 48;
  const moteGeo = new THREE.PlaneGeometry(0.18, 0.85);
  ownedGeos.push(moteGeo);
  const moteMat = new THREE.MeshBasicMaterial({
    color: 0xffdfaa,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  ownedMats.push(moteMat);
  const speedMotes = new THREE.InstancedMesh(moteGeo, moteMat, MOTE_COUNT);
  speedMotes.name = "ArenaSpeedMotes";
  speedMotes.visible = false;
  const moteOffsets = new Float32Array(MOTE_COUNT * 4);
  for (let i = 0; i < MOTE_COUNT; i++) {
    moteOffsets[i * 4 + 0] = (hash2(i, 1.3) - 0.5) * 60;
    moteOffsets[i * 4 + 1] = 1.5 + hash2(i, 2.7) * 24;
    moteOffsets[i * 4 + 2] = (hash2(i, 4.1) - 0.5) * 60;
    moteOffsets[i * 4 + 3] = 5 + hash2(i, 5.9) * 9;
  }
  group.add(speedMotes);
  totalDrawCalls += 1;
  totalTris += countGeoTris(moteGeo) * MOTE_COUNT;

  // -------------------------------------------------------------------------
  // 10. Representative Stunt Loop Road Samples (for Minimap / AI / roadDistance)
  // -------------------------------------------------------------------------
  const road: RoadSample[] = [];
  const RING_SAMPLES = 96;
  const LOOP_R = 110;
  for (let i = 0; i < RING_SAMPLES; i++) {
    const t = i / RING_SAMPLES;
    const ang = t * Math.PI * 2;
    const x = Math.cos(ang) * LOOP_R;
    const z = Math.sin(ang) * LOOP_R;
    const tx = -Math.sin(ang);
    const tz = Math.cos(ang);
    const nx = Math.cos(ang);
    const nz = Math.sin(ang);
    const y = evalBaseStadiumSurface(x, z).y;
    road.push({
      x,
      z,
      tx,
      tz,
      nx,
      nz,
      y,
      s: t * 2 * Math.PI * LOOP_R,
      curv: 1 / LOOP_R,
    });
  }
  const roadLength = 2 * Math.PI * LOOP_R;

  // -------------------------------------------------------------------------
  // Public Height, Query & Trigger Methods
  // -------------------------------------------------------------------------

  const heightAtWithHint = (x: number, z: number, currentY: number): number => {
    const sx = Number.isFinite(x) ? x : 0;
    const sz = Number.isFinite(z) ? z : 0;
    const sy = Number.isFinite(currentY) ? currentY : 2.0;
    const cands = collectSurfaceCandidates(sx, sz);
    return selectCandidate(cands, sy).y;
  };

  const heightAt = (x: number, z: number): number => heightAtWithHint(x, z, 2.0);

  const checkBoostPad = (pos: THREE.Vector3): BoostPadDef | null => {
    for (let i = 0; i < boostPads.length; i++) {
      const bp = boostPads[i];
      if (Math.abs(pos.y - bp.position.y) > 3.2) continue;
      const dx = pos.x - bp.position.x;
      const dz = pos.z - bp.position.z;
      const cosH = Math.cos(-bp.heading);
      const sinH = Math.sin(-bp.heading);
      const lx = dx * cosH - dz * sinH;
      const lz = dx * sinH + dz * cosH;
      if (Math.abs(lx) <= bp.halfWidth && Math.abs(lz) <= bp.halfLength) {
        return bp;
      }
    }
    return null;
  };

  const checkJumpRing = (pos: THREE.Vector3): JumpRingDef | null => {
    for (let i = 0; i < jumpRings.length; i++) {
      const jr = jumpRings[i];
      const d = pos.distanceTo(jr.position);
      if (d <= jr.radius + 1.2) {
        return jr;
      }
    }
    return null;
  };

  const _tmpPos = new THREE.Vector3();

  const sampleRoad = (x: number, z: number, currentY = 2.0): VerticalArenaInfo => {
    const sx = Number.isFinite(x) ? x : 0;
    const sz = Number.isFinite(z) ? z : 0;
    const sy = Number.isFinite(currentY) ? currentY : 2.0;
    const cands = collectSurfaceCandidates(sx, sz);
    const picked = selectCandidate(cands, sy);

    _tmpPos.set(sx, picked.y, sz);
    const onBoost = checkBoostPad(_tmpPos) !== null;
    const inRing = checkJumpRing(_tmpPos) !== null;

    const rDist = Math.hypot(sx, sz);
    const invR = rDist > 1e-4 ? 1 / rDist : 1;
    const nx = rDist > 1e-4 ? sx * invR : 1;
    const nz = rDist > 1e-4 ? sz * invR : 0;
    const tx = -nz;
    const tz = nx;

    return {
      s: Math.atan2(sz, sx) * LOOP_R,
      zCenter: sz,
      centerX: 0,
      centerY: picked.y,
      lateralOffset: sx,
      distance: Math.max(0, rDist - RIM_INNER_R),
      roadY: picked.y,
      surfaceY: picked.y,
      tx,
      tz,
      nx,
      nz,
      curvature: 0,
      bankAngle: picked.bankAngle,
      surface: rDist > RIM_OUTER_R - 2 ? "barrier" : "asphalt",
      worldSurface: picked.worldSurface,
      onBoostPad: onBoost,
      onSkyRamp: picked.onSkyRamp,
      inSpeedRing: inRing,
      zone: picked.zone,
      floorIndex: picked.floorIndex,
    };
  };

  const roadDistance = (x: number, z: number): { d: number; idx: number } => {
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
    return { d: Math.sqrt(bestD2), idx: bestIdx };
  };

  // -------------------------------------------------------------------------
  // Animation Loop (Zero Allocations, Strict Emissive <= 0.44)
  // -------------------------------------------------------------------------
  const wetUniforms = { uWetness: { value: 0.08 } };
  const grassUniforms = {
    uTime: { value: 0 },
    uCar: { value: new THREE.Vector3() },
    uWind: { value: 0.25 },
  };

  let elapsed = 0;

  const updateJumpRings = (t: number): void => {
    for (let i = 0; i < jumpRings.length; i++) {
      const jr = jumpRings[i];
      const bob = Math.sin(t * 1.4 + i * 0.9) * 0.35;
      dummy.position.set(jr.position.x, jr.position.y + bob, jr.position.z);
      dummy.rotation.set(jr.pitch, jr.yaw, t * 0.55 + i * 0.7);
      dummy.scale.setScalar(jr.radius);
      dummy.updateMatrix();
      ringOuterInst.setMatrixAt(i, dummy.matrix);
      ringInnerInst.setMatrixAt(i, dummy.matrix);
    }
    ringOuterInst.instanceMatrix.needsUpdate = true;
    ringInnerInst.instanceMatrix.needsUpdate = true;
  };
  updateJumpRings(0);

  const stats: Record<string, number> = {
    arenaDiameterM: ARENA_RADIUS * 2,
    skyTowerFloors: TOWER_FLOORS.length,
    boostPadCount: boostPads.length,
    jumpRingCount: jumpRings.length,
    drawCalls: totalDrawCalls,
    triangles: totalTris,
    activeChunks: 1,
    playerY: 0,
  };

  const update = (dt: number, carPos: THREE.Vector3): void => {
    const safeDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    elapsed += safeDt;
    grassUniforms.uTime.value = elapsed;
    grassUniforms.uCar.value.copy(carPos);

    skyDome.position.set(carPos.x, carPos.y * 0.1, carPos.z);

    // Animate glowing rotating aerial jump rings
    updateJumpRings(elapsed);

    // Subtle pulse strictly clamped <= 0.44
    const pulse = 0.36 + 0.06 * Math.sin(elapsed * 3.2);
    boostMat.emissiveIntensity = Math.min(0.44, pulse);
    goldGlowMat.emissiveIntensity = Math.min(0.44, 0.38 + 0.04 * Math.cos(elapsed * 2.4));

    // Zero-allocation sunlit stadium motes
    for (let i = 0; i < MOTE_COUNT; i++) {
      const ox = moteOffsets[i * 4 + 0];
      const oy = moteOffsets[i * 4 + 1];
      const oz = moteOffsets[i * 4 + 2];
      const spd = moteOffsets[i * 4 + 3];
      const driftZ = (((oz - elapsed * spd) % 60) + 60) % 60 - 30;
      const bobY = Math.sin(elapsed * 1.2 + i) * 0.45;
      dummy.position.set(carPos.x + ox, Math.max(0.8, carPos.y + oy + bobY - 8), carPos.z + driftZ);
      dummy.rotation.set(0, elapsed * 0.5 + i, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      speedMotes.setMatrixAt(i, dummy.matrix);
    }
    speedMotes.instanceMatrix.needsUpdate = true;

    stats.playerY = carPos.y;
  };

  const applyBiomeEnvironment = async (
    _renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
  ): Promise<THREE.Texture | null> => {
    scene.fog = new THREE.FogExp2(0xe3b18a, 0.00115);
    scene.background = tex.skyTex;
    return tex.skyTex;
  };

  const dispose = (): void => {
    for (const g of ownedGeos) g.dispose();
    ownedGeos.length = 0;
    for (const m of ownedMats) m.dispose();
    ownedMats.length = 0;
    for (const t of tex.owned) t.dispose();
    tex.owned.length = 0;
    group.clear();
    road.length = 0;
    lampPositions.length = 0;
    stats.drawCalls = 0;
    stats.triangles = 0;
    stats.activeChunks = 0;
  };

  // Spawns:
  // 1. landstrasse: Central Apron facing the 5-Floor Sky-Tower
  // 2. doerfli: Mega-Bowl North Launch Portal facing the Halfpipe Spine
  // 3. aussicht: Sky-Tower Rooftop Mega-Catapult (y = 32 m) facing the Aerial Jump Rings!
  const spawn = {
    landstrasse: new THREE.Vector3(0, heightAt(0, -18), -18),
    doerfli: new THREE.Vector3(0, heightAt(0, 32), 32),
    aussicht: new THREE.Vector3(0, heightAtWithHint(0, -118, 32), -118),
    heading: {
      landstrasse: Math.PI,
      doerfli: 0,
      aussicht: 0,
    },
  };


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

    const arenaSpot = (x: number, z: number, rot = 0, s = 1): PropSpot => ({ x, y: heightAt(x, z), z, rot, s });
    const cones = [arenaSpot(-6.5, -30), arenaSpot(-6.5, -33), arenaSpot(-6.5, -36), arenaSpot(6.5, -30), arenaSpot(6.5, -33), arenaSpot(6.5, -36)];
    const barrels = [arenaSpot(-8.2, -28, 0.3), arenaSpot(8.2, -28, 1.0), arenaSpot(-8.2, -38.5, 0.6), arenaSpot(8.2, -38.5, 1.4)];
    placeFelixProp("simready_cone.glb", cones, "VertCone", 0.72);
    placeFelixProp("simready_barrel.glb", barrels, "VertBarrel", 0.95);
    const felixFill = new THREE.HemisphereLight(0xb8c8e0, 0x4a5870, 0.26);
    felixFill.name = "VertFelixCoolFill";
    group.add(felixFill);

  }

  return {
    group,
    road,
    roadLength,
    heightAt,
    getHeightAt: heightAt,
    heightAtWithHint,
    getRoadHeight: (z: number) => heightAt(0, z),
    getRoadCenterX: (_z: number) => 0,
    roadDistance,
    surfaceAt: (x: number, z: number) => sampleRoad(x, z).worldSurface,
    sampleRoad,
    getTrackInfo: sampleRoad,
    checkBoostPad,
    checkJumpRing,
    boostPads,
    jumpRings,
    skyTowerFloors: TOWER_FLOORS,
    spawn,
    villageCenter: new THREE.Vector3(0, 0, 0),
    lampPositions,
    wetUniforms,
    windowGlowMaterials: [boostMat, goldGlowMat],
    lampHeadMaterial: lampHeadMat,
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
