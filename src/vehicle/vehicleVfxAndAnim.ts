import * as THREE from "three";

/**
 * Ultra-lean, zero-GC, 60-FPS drop-in Nitrous (N2O), Vehicle VFX & Chassis Animation module
 * designed for 19.Luna's vehicle game (NsxRig / NsxPhysics compatible).
 *
 * Budget guarantees:
 * - Total DrawCalls: 4 (<= 6 DC)
 * - Total Triangles: <= 1,100 (<= 1,500 Tris)
 * - Transmission: 0 everywhere
 * - Max Emissive Intensity: <= 0.44 (<= 0.45 cap)
 * - Zero per-frame geometry/material/vector allocations
 * - Headless Node + Browser compatible (64x64 Gaussian radial DataTexture)
 */

export type VfxSurface =
  | "asphalt"
  | "cobble"
  | "dirt"
  | "gravel"
  | "grass"
  | "snow"
  | "wet"
  | "rain";

export interface NitrousState {
  /** Remaining N2O tank normalized 0..1 (starts at 1.0 = 100%). */
  tank: number;
  /** True while N2O boost is actively firing. */
  active: boolean;
  /** Longitudinal force multiplier: 1.0 normal -> 1.42 active N2O. */
  boostForceMultiplier: number;
  /** Smooth eased camera FOV kick in degrees: 0..+9. */
  fovKickDeg: number;
  /** Normalized flame visual intensity 0..1. */
  flameIntensity: number;
  /** True while tank is actively recharging. */
  recharging: boolean;
}

export interface ChassisAnimInput {
  /** Forward throttle 0..1 */
  throttle: number;
  /** Brake pedal 0..1 */
  brake: number;
  /** Steering input -1..+1 (or normalized lateral G) */
  steer: number;
  /** Vehicle forward speed in km/h */
  speedKmh: number;
  /** Optional explicit lateral acceleration in m/s^2 */
  lateralAccelMs2?: number;
  /** Whether the vehicle is currently touching the ground (default true) */
  grounded?: boolean;
  /** Downward vertical velocity at impact in m/s (magnitude used on landing) */
  verticalVelocityMs?: number;
  /** Whether N2O boost is currently active (adds subtle extra squat) */
  nitrousActive?: boolean;
}

export interface ChassisAnimState {
  pitchRad: number;
  pitchVel: number;
  rollRad: number;
  rollVel: number;
  heaveM: number;
  heaveVel: number;
  wheelCompression: [number, number, number, number];
  wasGrounded: boolean;
  peakFallSpeed: number;
}

export interface ChassisAnimOutput {
  /** Body pitch in radians (+ = accel squat nose-up, - = braking nose-dive). */
  pitchRad: number;
  /** Body roll in radians (cornering lean). */
  rollRad: number;
  /** Vertical body heave in meters (negative = landing compression squash). */
  heaveM: number;
  /** Per-wheel suspension compression [FL, FR, RL, RR] in meters (0..0.14). */
  wheelCompression: [number, number, number, number];
}

export interface ReactiveLightsState {
  /** True when brakes are applied. */
  braking: boolean;
  /** Current gear (-1 = reverse, 0 = neutral, 1..6 = forward). */
  gear: number;
  /** True in dark, night, evening, or tunnel environments. */
  darkOrTunnel: boolean;
  /** Optional direct material references from NsxRig to avoid name lookup. */
  tailMat?: THREE.MeshStandardMaterial | null;
  brakeMat?: THREE.MeshStandardMaterial | null;
  headMat?: THREE.MeshStandardMaterial | null;
  reverseMat?: THREE.MeshStandardMaterial | null;
  /** Optional smooth delta time in seconds (default 1/60). */
  dt?: number;
}

export interface VehicleVfxUpdateInput {
  /** World-space vehicle root position. */
  position: THREE.Vector3;
  /** Vehicle yaw heading in radians (+Z forward, matching NsxPhysics). */
  heading: number;
  /** Forward speed in km/h (signed or unsigned). */
  speedKmh: number;
  /** Throttle 0..1 */
  throttle: number;
  /** Brake 0..1 */
  brake: number;
  /** Steering -1..+1 */
  steer: number;
  /** Current gear (-1 = reverse, 1..6 = forward). */
  gear: number;
  /** Engine RPM (e.g. 900..8200). */
  rpm: number;
  /** Rear/overall tire slip ratio 0..1+ (e.g. NsxPhysics.slipRear or driftBlend). */
  slipRatio: number;
  /** Surface under the tires. */
  surface: VfxSurface;
  /** True while player holds the Nitrous (N2O) button. */
  nitrousPressed: boolean;
  /** True if vehicle is grounded (default true). */
  grounded?: boolean;
  /** Vertical velocity in m/s (for jump landing squash). */
  verticalVelocityMs?: number;
  /** Optional external backfire pulse trigger (e.g. NsxPhysics.backfire > 0). */
  backfireTrigger?: boolean;
  /** Optional dark/tunnel flag for reactive lights. */
  darkOrTunnel?: boolean;
  /** Optional camera world position for particle billboarding. */
  cameraPosition?: THREE.Vector3;
}

export interface VehicleVfxConfig {
  /** Local-space exhaust tip offsets on vehicle root (up to 4). Defaults to twin rear exhausts. */
  exhaustOffsets?: THREE.Vector3[];
  /** Local-space wheel contact offsets [FL, FR, RL, RR]. */
  wheelOffsets?: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  /** Max pooled particles for tire smoke/dust/spray/vapor (default 160). */
  maxParticles?: number;
  /** Optional vehicle root for automatic reactive light updates. */
  vehicleRoot?: THREE.Object3D;
}

export interface VehicleVfxStats {
  drawCalls: number;
  triangles: number;
  activeParticles: number;
  maxEmissive: number;
  transmissionCount: number;
  disposed: boolean;
}

interface LightMaterialCache {
  tailMats: THREE.MeshStandardMaterial[];
  brakeMats: THREE.MeshStandardMaterial[];
  reverseMats: THREE.MeshStandardMaterial[];
  headMats: THREE.MeshStandardMaterial[];
  tailLevel: number;
  reverseLevel: number;
  headLevel: number;
}

const MAX_EMISSIVE_CAP = 0.44;
const BACKFIRE_DURATION_S = 0.09; // 90 ms crisp burst
const N2O_BOOST_MAX = 1.42;
const N2O_FOV_KICK_MAX_DEG = 9.0;
const N2O_CONSUME_RATE = 0.28; // ~3.5 s full tank burn
const N2O_RECHARGE_DRIFT = 0.22;
const N2O_RECHARGE_AIR = 0.26;
const N2O_RECHARGE_COAST = 0.10;
const N2O_RECHARGE_BASE = 0.035;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function finiteOr(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

/**
 * Generates a 64x64 soft circular Gaussian radial DataTexture (RGBA, smooth alpha falloff to 0 at edges).
 * Works identically in WebGL browsers and headless Node verification — ZERO boxy quads!
 */
export function createSoftGaussianDataTexture(size = 64): THREE.DataTexture {
  const s = Math.max(16, size | 0);
  const data = new Uint8Array(s * s * 4);
  const half = (s - 1) * 0.5;
  const invHalf = 1 / half;

  for (let y = 0; y < s; y++) {
    const dy = (y - half) * invHalf;
    for (let x = 0; x < s; x++) {
      const dx = (x - half) * invHalf;
      const r2 = dx * dx + dy * dy;
      const idx = (y * s + x) * 4;
      if (r2 >= 1.0) {
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = 0;
      } else {
        const edge = 1.0 - r2;
        const gaussian = Math.exp(-r2 * 3.8);
        const alpha = clamp(gaussian * edge * edge, 0, 1);
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = Math.round(alpha * 255);
      }
    }
  }

  const tex = new THREE.DataTexture(data, s, s, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Creates an initial spring-damper chassis animation state. */
export function createChassisAnimState(): ChassisAnimState {
  return {
    pitchRad: 0,
    pitchVel: 0,
    rollRad: 0,
    rollVel: 0,
    heaveM: 0,
    heaveVel: 0,
    wheelCompression: [0, 0, 0, 0],
    wasGrounded: true,
    peakFallSpeed: 0,
  };
}

/**
 * Spring-damper chassis suspension animation:
 * - Acceleration squat (+pitch)
 * - Braking nose-dive (-pitch)
 * - Cornering body-roll
 * - Arena jump-landing suspension squash (heave + 4-wheel compression)
 * Zero allocations when state and out are reused.
 */
export function computeChassisAnim(
  input: ChassisAnimInput,
  dtRaw: number,
  state: ChassisAnimState = createChassisAnimState(),
  out?: ChassisAnimOutput,
): ChassisAnimOutput {
  const dt = clamp(finiteOr(dtRaw, 1 / 60), 0.001, 0.05);
  const throttle = clamp(finiteOr(input.throttle, 0), 0, 1);
  const brake = clamp(finiteOr(input.brake, 0), 0, 1);
  const steer = clamp(finiteOr(input.steer, 0), -1, 1);
  const speedKmh = Math.abs(finiteOr(input.speedKmh, 0));
  const speedFactor = clamp(speedKmh / 110, 0, 1.35);
  const grounded = input.grounded !== false;
  const vertVel = finiteOr(input.verticalVelocityMs ?? 0, 0);

  if (!grounded) {
    const fallMag = Math.abs(vertVel);
    if (fallMag > state.peakFallSpeed) state.peakFallSpeed = fallMag;
  } else if (!state.wasGrounded) {
    const impact = Math.max(state.peakFallSpeed, Math.abs(vertVel), 2.5);
    const squashImpulse = clamp(impact * 0.24, 0.45, 2.4);
    state.heaveVel -= squashImpulse;
    state.pitchVel -= squashImpulse * 0.14;
    state.peakFallSpeed = 0;
  }
  state.wasGrounded = grounded;

  const accelTorque = throttle * (1.05 - 0.35 * clamp(speedKmh / 280, 0, 1)) * (input.nitrousActive ? 1.35 : 1.0);
  const brakeDive = brake * clamp(0.35 + speedFactor * 0.85, 0.25, 1.25);
  const targetPitch = grounded ? clamp((accelTorque * 0.058) - (brakeDive * 0.082), -0.105, 0.08) : 0.015;

  const latFactor =
    input.lateralAccelMs2 !== undefined
      ? clamp(finiteOr(input.lateralAccelMs2, 0) / 14, -1.2, 1.2)
      : steer * clamp(speedFactor * 1.15, 0, 1.15);
  const targetRoll = grounded ? clamp(-latFactor * 0.088, -0.115, 0.115) : 0;
  const targetHeave = grounded ? 0 : 0.045;

  const pitchK = 88.0;
  const pitchC = 14.5;
  state.pitchVel += ((targetPitch - state.pitchRad) * pitchK - state.pitchVel * pitchC) * dt;
  state.pitchRad = clamp(finiteOr(state.pitchRad + state.pitchVel * dt, 0), -0.14, 0.12);

  const rollK = 82.0;
  const rollC = 13.8;
  state.rollVel += ((targetRoll - state.rollRad) * rollK - state.rollVel * rollC) * dt;
  state.rollRad = clamp(finiteOr(state.rollRad + state.rollVel * dt, 0), -0.15, 0.15);

  const heaveK = 115.0;
  const heaveC = 15.5;
  state.heaveVel += ((targetHeave - state.heaveM) * heaveK - state.heaveVel * heaveC) * dt;
  state.heaveM = clamp(finiteOr(state.heaveM + state.heaveVel * dt, 0), -0.16, 0.10);

  const baseComp = grounded ? clamp(0.032 - state.heaveM * 0.85, 0, 0.14) : 0;
  const frontPitchDelta = -state.pitchRad * 0.42;
  const rearPitchDelta = state.pitchRad * 0.42;
  const leftRollDelta = -state.rollRad * 0.35;
  const rightRollDelta = state.rollRad * 0.35;

  const fl = grounded ? clamp(baseComp + frontPitchDelta + leftRollDelta, 0, 0.14) : 0;
  const fr = grounded ? clamp(baseComp + frontPitchDelta + rightRollDelta, 0, 0.14) : 0;
  const rl = grounded ? clamp(baseComp + rearPitchDelta + leftRollDelta, 0, 0.14) : 0;
  const rr = grounded ? clamp(baseComp + rearPitchDelta + rightRollDelta, 0, 0.14) : 0;

  state.wheelCompression[0] = fl;
  state.wheelCompression[1] = fr;
  state.wheelCompression[2] = rl;
  state.wheelCompression[3] = rr;

  if (out) {
    out.pitchRad = state.pitchRad;
    out.rollRad = state.rollRad;
    out.heaveM = state.heaveM;
    out.wheelCompression[0] = fl;
    out.wheelCompression[1] = fr;
    out.wheelCompression[2] = rl;
    out.wheelCompression[3] = rr;
    return out;
  }

  return {
    pitchRad: state.pitchRad,
    rollRad: state.rollRad,
    heaveM: state.heaveM,
    wheelCompression: [fl, fr, rl, rr],
  };
}

function getOrBuildLightCache(vehicleRoot: THREE.Object3D): LightMaterialCache {
  const existing = vehicleRoot.userData.__vfxLightCache as LightMaterialCache | undefined;
  if (existing) return existing;

  const cache: LightMaterialCache = {
    tailMats: [],
    brakeMats: [],
    reverseMats: [],
    headMats: [],
    tailLevel: 0.16,
    reverseLevel: 0,
    headLevel: 0.08,
  };

  const seen = new Set<THREE.Material>();
  vehicleRoot.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const objName = mesh.name || "";
    for (let i = 0; i < mats.length; i++) {
      const m = mats[i] as THREE.MeshStandardMaterial | undefined;
      if (!m || seen.has(m) || !("emissiveIntensity" in m)) continue;
      seen.add(m);
      const mName = m.name || "";
      const isLens = /headglass|headlightlens/i.test(mName) || /headglass|headlightlens/i.test(objName);
      if (isLens) continue;

      if (/reverse|backup/i.test(mName) || /reverse|backup/i.test(objName)) {
        cache.reverseMats.push(m);
      } else if (/brake/i.test(mName) || /brake/i.test(objName)) {
        cache.brakeMats.push(m);
      } else if (/tail/i.test(mName) || /tail/i.test(objName)) {
        cache.tailMats.push(m);
      } else if (/head|xenon|drl/i.test(mName) || /headlight/i.test(objName)) {
        cache.headMats.push(m);
      }
    }
  });

  vehicleRoot.userData.__vfxLightCache = cache;
  return cache;
}

const _reverseColor = new THREE.Color(0xf2f7ff);
const _xenonColor = new THREE.Color(0xdbeeff);
const _tailRedColor = new THREE.Color(0xff1e1e);

/**
 * Smoothly updates reactive vehicle lights on vehicleRoot (ZERO per-frame traversal/allocations):
 * - Taillights / brake lights boost on braking (strictly <= 0.44 emissive)
 * - Crisp white reverse light when gear === -1 (<= 0.42 emissive)
 * - Clean Xenon forward headlights in dark/tunnel worlds (<= 0.44 emissive)
 */
export function applyReactiveLights(vehicleRoot: THREE.Object3D, state: ReactiveLightsState): void {
  const cache = getOrBuildLightCache(vehicleRoot);
  const dt = clamp(finiteOr(state.dt ?? 1 / 60, 1 / 60), 0.001, 0.1);
  const blend = Math.min(1, dt * 14);

  const targetTail = state.braking ? MAX_EMISSIVE_CAP : state.darkOrTunnel ? 0.24 : 0.12;
  const targetReverse = state.gear === -1 ? 0.42 : 0.0;
  const targetHead = state.darkOrTunnel ? MAX_EMISSIVE_CAP : 0.08;

  cache.tailLevel += (targetTail - cache.tailLevel) * blend;
  cache.reverseLevel += (targetReverse - cache.reverseLevel) * blend;
  cache.headLevel += (targetHead - cache.headLevel) * blend;

  const tailVal = clamp(cache.tailLevel, 0, MAX_EMISSIVE_CAP);
  const revVal = clamp(cache.reverseLevel, 0, MAX_EMISSIVE_CAP);
  const headVal = clamp(cache.headLevel, 0, MAX_EMISSIVE_CAP);

  for (let i = 0; i < cache.tailMats.length; i++) {
    const m = cache.tailMats[i];
    m.emissive.copy(_tailRedColor);
    m.emissiveIntensity = tailVal;
  }
  for (let i = 0; i < cache.brakeMats.length; i++) {
    const m = cache.brakeMats[i];
    m.emissive.copy(_tailRedColor);
    m.emissiveIntensity = state.braking ? tailVal : tailVal * 0.45;
  }
  for (let i = 0; i < cache.reverseMats.length; i++) {
    const m = cache.reverseMats[i];
    m.emissive.copy(_reverseColor);
    m.emissiveIntensity = revVal;
  }
  for (let i = 0; i < cache.headMats.length; i++) {
    const m = cache.headMats[i];
    m.emissive.copy(_xenonColor);
    m.emissiveIntensity = headVal;
  }

  if (state.tailMat) {
    state.tailMat.emissive.copy(_tailRedColor);
    state.tailMat.emissiveIntensity = tailVal;
  }
  if (state.brakeMat) {
    state.brakeMat.emissive.copy(_tailRedColor);
    state.brakeMat.emissiveIntensity = state.braking ? tailVal : tailVal * 0.45;
  }
  if (state.reverseMat) {
    state.reverseMat.emissive.copy(_reverseColor);
    state.reverseMat.emissiveIntensity = revVal;
  }
  if (state.headMat) {
    state.headMat.emissive.copy(_xenonColor);
    state.headMat.emissiveIntensity = headVal;
  }
}

/** Builds a sleek sculpted exhaust flame cone pointing along local -Z (rear of vehicle). */
function buildSculptedFlameGeometry(radialSegments: number, length: number, maxRadius: number): THREE.BufferGeometry {
  const rings = 4;
  const ringZ = [0.0, -length * 0.22, -length * 0.62, -length];
  const ringR = [maxRadius * 0.58, maxRadius, maxRadius * 0.52, 0.004];

  const vertCount = rings * (radialSegments + 1);
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  let pIdx = 0;
  let uIdx = 0;
  for (let r = 0; r < rings; r++) {
    const z = ringZ[r];
    const rad = ringR[r];
    const v = 1.0 - r / (rings - 1);
    for (let s = 0; s <= radialSegments; s++) {
      const a = (s / radialSegments) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      positions[pIdx] = ca * rad;
      positions[pIdx + 1] = sa * rad;
      positions[pIdx + 2] = z;
      normals[pIdx] = ca;
      normals[pIdx + 1] = sa;
      normals[pIdx + 2] = 0.2;
      pIdx += 3;
      uvs[uIdx] = 0.5 + (s / radialSegments - 0.5) * 0.7;
      uvs[uIdx + 1] = 0.5 + (v - 0.5) * 0.85;
      uIdx += 2;
    }
  }

  const stride = radialSegments + 1;
  for (let r = 0; r < rings - 1; r++) {
    for (let s = 0; s < radialSegments; s++) {
      const a = r * stride + s;
      const b = a + 1;
      const c = (r + 1) * stride + s;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Main drop-in Nitrous + Vehicle VFX + Chassis Animation controller.
 * Add controller.group to your Three.js scene and call controller.update(dt, input) each frame.
 */
export class VehicleVfxAndAnim {
  readonly group = new THREE.Group();
  readonly nitrous: NitrousState = {
    tank: 1.0,
    active: false,
    boostForceMultiplier: 1.0,
    fovKickDeg: 0,
    flameIntensity: 0,
    recharging: false,
  };
  readonly chassis: ChassisAnimOutput = {
    pitchRad: 0,
    rollRad: 0,
    heaveM: 0,
    wheelCompression: [0, 0, 0, 0],
  };

  private readonly chassisState = createChassisAnimState();
  private readonly exhaustOffsets: THREE.Vector3[];
  private readonly wheelOffsets: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  private readonly vehicleRoot?: THREE.Object3D;
  private readonly softTex: THREE.DataTexture;

  private readonly n2oOuterMesh: THREE.InstancedMesh;
  private readonly n2oInnerMesh: THREE.InstancedMesh;
  private readonly n2oOuterMat: THREE.MeshStandardMaterial;
  private readonly n2oInnerMat: THREE.MeshStandardMaterial;

  private readonly particleMesh: THREE.InstancedMesh;
  private readonly particleMat: THREE.MeshBasicMaterial;
  private readonly maxParticles: number;
  private readonly pPosX: Float32Array;
  private readonly pPosY: Float32Array;
  private readonly pPosZ: Float32Array;
  private readonly pVelX: Float32Array;
  private readonly pVelY: Float32Array;
  private readonly pVelZ: Float32Array;
  private readonly pAge: Float32Array;
  private readonly pLife: Float32Array;
  private readonly pSize0: Float32Array;
  private readonly pSize1: Float32Array;
  private readonly pRot: Float32Array;
  private readonly pColorR: Float32Array;
  private readonly pColorG: Float32Array;
  private readonly pColorB: Float32Array;
  private particleCursor = 0;
  private activeParticleCount = 0;
  private wheelEmitAccum = 0;
  private vaporEmitAccum = 0;

  private readonly backfireMesh: THREE.InstancedMesh;
  private readonly backfireMat: THREE.MeshStandardMaterial;
  private backfireTimer = 0;
  private prevGear = 1;
  private prevThrottle = 0;
  private elapsedTime = 0;
  private disposed = false;

  private readonly _mat4 = new THREE.Matrix4();
  private readonly _pos = new THREE.Vector3();
  private readonly _scale = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _rotZ = new THREE.Quaternion();
  private readonly _axisZ = new THREE.Vector3(0, 0, 1);
  private readonly _lookMat = new THREE.Matrix4();
  private readonly _camPos = new THREE.Vector3();
  private readonly _up = new THREE.Vector3(0, 1, 0);
  private readonly _color = new THREE.Color();
  private readonly _chassisIn: ChassisAnimInput = {
    throttle: 0,
    brake: 0,
    steer: 0,
    speedKmh: 0,
    grounded: true,
    verticalVelocityMs: 0,
    nitrousActive: false,
  };
  private readonly _lightState: ReactiveLightsState = {
    braking: false,
    gear: 1,
    darkOrTunnel: false,
    dt: 1 / 60,
  };

  /** v1.0.6: Schnee-Biom (arctic / stage_alpine_grand_tour) -> pulvrige Schnee-Gischt. */
  snowBiome = false;
  snowSpraySpawns = 0;
  setSnowBiome(on: boolean): void {
    this.snowBiome = on;
    if (!on) this.snowSpraySpawns = 0;
  }

  constructor(config: VehicleVfxConfig = {}) {
    this.group.name = "VehicleVfxAndAnim_Root";
    this.vehicleRoot = config.vehicleRoot;
    this.maxParticles = clamp(config.maxParticles ?? 160, 32, 256);

    const rawExhausts = config.exhaustOffsets && config.exhaustOffsets.length > 0
      ? config.exhaustOffsets.slice(0, 4)
      : [new THREE.Vector3(-0.44, 0.28, -2.18), new THREE.Vector3(0.44, 0.28, -2.18)];
    this.exhaustOffsets = rawExhausts.map((v) => v.clone());

    this.wheelOffsets = config.wheelOffsets
      ? [
          config.wheelOffsets[0].clone(),
          config.wheelOffsets[1].clone(),
          config.wheelOffsets[2].clone(),
          config.wheelOffsets[3].clone(),
        ]
      : [
          new THREE.Vector3(-0.84, 0.06, 1.32),
          new THREE.Vector3(0.84, 0.06, 1.32),
          new THREE.Vector3(-0.86, 0.06, -1.28),
          new THREE.Vector3(0.86, 0.06, -1.28),
        ];

    this.softTex = createSoftGaussianDataTexture(64);
    const exhaustCount = this.exhaustOffsets.length;

    // DC #1: N2O Outer Electric-Blue Flame Cones
    const outerGeo = buildSculptedFlameGeometry(12, 1.05, 0.145);
    this.n2oOuterMat = new THREE.MeshStandardMaterial({
      name: "VFX_N2O_OuterFlame",
      color: 0x3f7dff,
      emissive: 0x1f5cff,
      emissiveIntensity: 0.42,
      roughness: 0.4,
      metalness: 0.0,
      map: this.softTex,
      transparent: true,
      opacity: 0.84,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.n2oOuterMesh = new THREE.InstancedMesh(outerGeo, this.n2oOuterMat, exhaustCount);
    this.n2oOuterMesh.name = "VFX_N2O_OuterCones";
    this.n2oOuterMesh.frustumCulled = false;
    this.n2oOuterMesh.visible = false;
    this.group.add(this.n2oOuterMesh);

    // DC #2: N2O Inner Cyan Core Cones
    const innerGeo = buildSculptedFlameGeometry(8, 0.62, 0.072);
    this.n2oInnerMat = new THREE.MeshStandardMaterial({
      name: "VFX_N2O_InnerCore",
      color: 0xd8fbff,
      emissive: 0x9ff6ff,
      emissiveIntensity: 0.44,
      roughness: 0.3,
      metalness: 0.0,
      map: this.softTex,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.n2oInnerMesh = new THREE.InstancedMesh(innerGeo, this.n2oInnerMat, exhaustCount);
    this.n2oInnerMesh.name = "VFX_N2O_InnerCones";
    this.n2oInnerMesh.frustumCulled = false;
    this.n2oInnerMesh.visible = false;
    this.group.add(this.n2oInnerMesh);

    // DC #3: Pooled Surface-Aware Tire Smoke / Dust / Snow / Rain Spray / Idle Vapor
    const quadGeo = new THREE.PlaneGeometry(1, 1);
    this.particleMat = new THREE.MeshBasicMaterial({
      name: "VFX_Pooled_SoftParticles",
      color: 0xffffff,
      map: this.softTex,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.particleMesh = new THREE.InstancedMesh(quadGeo, this.particleMat, this.maxParticles);
    this.particleMesh.name = "VFX_TireAndExhaustPool";
    this.particleMesh.frustumCulled = false;
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    this.pPosX = new Float32Array(this.maxParticles);
    this.pPosY = new Float32Array(this.maxParticles);
    this.pPosZ = new Float32Array(this.maxParticles);
    this.pVelX = new Float32Array(this.maxParticles);
    this.pVelY = new Float32Array(this.maxParticles);
    this.pVelZ = new Float32Array(this.maxParticles);
    this.pAge = new Float32Array(this.maxParticles);
    this.pLife = new Float32Array(this.maxParticles);
    this.pSize0 = new Float32Array(this.maxParticles);
    this.pSize1 = new Float32Array(this.maxParticles);
    this.pRot = new Float32Array(this.maxParticles);
    this.pColorR = new Float32Array(this.maxParticles);
    this.pColorG = new Float32Array(this.maxParticles);
    this.pColorB = new Float32Array(this.maxParticles);

    this._mat4.makeScale(0, 0, 0);
    this._color.setRGB(1, 1, 1);
    for (let i = 0; i < this.maxParticles; i++) {
      this.pLife[i] = 0;
      this.particleMesh.setMatrixAt(i, this._mat4);
      this.particleMesh.setColorAt(i, this._color);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    this.group.add(this.particleMesh);

    // DC #4: Crisp 90 ms Amber/Orange Backfire Pop Flash
    const backfireGeo = buildSculptedFlameGeometry(8, 0.46, 0.125);
    this.backfireMat = new THREE.MeshStandardMaterial({
      name: "VFX_Exhaust_BackfirePop",
      color: 0xffb23a,
      emissive: 0xff7a12,
      emissiveIntensity: 0.44,
      roughness: 0.35,
      metalness: 0.0,
      map: this.softTex,
      transparent: true,
      opacity: 0.90,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.backfireMesh = new THREE.InstancedMesh(backfireGeo, this.backfireMat, exhaustCount);
    this.backfireMesh.name = "VFX_BackfireFlashes";
    this.backfireMesh.frustumCulled = false;
    this.backfireMesh.visible = false;
    this.group.add(this.backfireMesh);
  }

  private nextRand(seedOffset: number): number {
    const x = Math.sin((this.elapsedTime * 127.1 + seedOffset * 311.7) * 1.13) * 43758.5453;
    return x - Math.floor(x);
  }

  private spawnParticle(
    wx: number, wy: number, wz: number,
    vx: number, vy: number, vz: number,
    life: number, size0: number, size1: number,
    r: number, g: number, b: number,
  ): void {
    const i = this.particleCursor;
    this.particleCursor = (i + 1) % this.maxParticles;
    this.pPosX[i] = wx; this.pPosY[i] = wy; this.pPosZ[i] = wz;
    this.pVelX[i] = vx; this.pVelY[i] = vy; this.pVelZ[i] = vz;
    this.pAge[i] = 0; this.pLife[i] = life;
    this.pSize0[i] = size0; this.pSize1[i] = size1;
    this.pRot[i] = this.nextRand(i + 17) * Math.PI * 2;
    this.pColorR[i] = r; this.pColorG[i] = g; this.pColorB[i] = b;
  }

  update(dtRaw: number, input: VehicleVfxUpdateInput): void {
    if (this.disposed) return;
    const dt = clamp(finiteOr(dtRaw, 1 / 60), 0.001, 0.05);
    this.elapsedTime += dt;

    const px = finiteOr(input.position.x, 0);
    const py = finiteOr(input.position.y, 0);
    const pz = finiteOr(input.position.z, 0);
    const heading = finiteOr(input.heading, 0);
    const sinH = Math.sin(heading);
    const cosH = Math.cos(heading);
    const speedKmh = Math.abs(finiteOr(input.speedKmh, 0));
    const throttle = clamp(finiteOr(input.throttle, 0), 0, 1);
    const brake = clamp(finiteOr(input.brake, 0), 0, 1);
    const slip = Math.abs(finiteOr(input.slipRatio, 0));
    const grounded = input.grounded !== false;
    const rpm = finiteOr(input.rpm, 900);
    const gear = input.gear | 0;

    // 1. NITROUS (N2O) SYSTEM
    const canFire = input.nitrousPressed && this.nitrous.tank > 0.015 && gear >= 1;
    if (canFire) {
      this.nitrous.active = true;
      this.nitrous.recharging = false;
      this.nitrous.tank = clamp(this.nitrous.tank - N2O_CONSUME_RATE * dt, 0, 1);
      if (this.nitrous.tank <= 0.001) {
        this.nitrous.tank = 0;
        this.nitrous.active = false;
      }
    } else {
      this.nitrous.active = false;
      let rechargeRate = N2O_RECHARGE_BASE;
      if (!grounded) rechargeRate += N2O_RECHARGE_AIR;
      else if (slip > 0.14 && speedKmh > 25) rechargeRate += N2O_RECHARGE_DRIFT * clamp(slip * 2.2, 0.4, 1.4);
      else if (throttle < 0.15 && speedKmh > 20) rechargeRate += N2O_RECHARGE_COAST;
      const prevTank = this.nitrous.tank;
      this.nitrous.tank = clamp(this.nitrous.tank + rechargeRate * dt, 0, 1);
      this.nitrous.recharging = this.nitrous.tank > prevTank + 1e-5;
    }

    const targetBoost = this.nitrous.active ? N2O_BOOST_MAX : 1.0;
    const targetFov = this.nitrous.active ? N2O_FOV_KICK_MAX_DEG : 0.0;
    const targetFlame = this.nitrous.active ? 1.0 : 0.0;
    const lerpA = Math.min(1, dt * (this.nitrous.active ? 10.0 : 6.0));
    this.nitrous.boostForceMultiplier += (targetBoost - this.nitrous.boostForceMultiplier) * lerpA;
    this.nitrous.fovKickDeg += (targetFov - this.nitrous.fovKickDeg) * lerpA;
    this.nitrous.flameIntensity += (targetFlame - this.nitrous.flameIntensity) * Math.min(1, dt * 16);

    // 2. BACKFIRE POP DETECTION (90 ms crisp burst on upshift or high-RPM throttle lift-off)
    const upshifted = gear > this.prevGear && this.prevGear >= 1;
    const highRpmLift = rpm > 5600 && this.prevThrottle > 0.65 && throttle < 0.18;
    if (upshifted || highRpmLift || input.backfireTrigger) {
      this.backfireTimer = BACKFIRE_DURATION_S;
    } else if (this.backfireTimer > 0) {
      this.backfireTimer = Math.max(0, this.backfireTimer - dt);
    }
    this.prevGear = gear;
    this.prevThrottle = throttle;

    // 3. UPDATE N2O FLAME CONES & BACKFIRE FLASHES AT EXHAUST TIPS
    const showN2O = this.nitrous.flameIntensity > 0.03;
    this.n2oOuterMesh.visible = showN2O;
    this.n2oInnerMesh.visible = showN2O;
    const showBackfire = this.backfireTimer > 0;
    this.backfireMesh.visible = showBackfire;

    if (showN2O || showBackfire) {
      this._quat.setFromAxisAngle(this._up, heading);
      for (let i = 0; i < this.exhaustOffsets.length; i++) {
        const eo = this.exhaustOffsets[i];
        const wx = px + eo.x * cosH + eo.z * sinH;
        const wy = py + eo.y;
        const wz = pz - eo.x * sinH + eo.z * cosH;

        if (showN2O) {
          const flicker = 0.84 + 0.30 * Math.sin(this.elapsedTime * 72 + i * 2.1) * Math.cos(this.elapsedTime * 43);
          const intensity = this.nitrous.flameIntensity;
          const lenScale = intensity * (0.85 + 0.45 * flicker);
          const radScale = intensity * (0.88 + 0.18 * flicker);
          this._pos.set(wx, wy, wz);
          this._scale.set(radScale, radScale, lenScale);
          this._mat4.compose(this._pos, this._quat, this._scale);
          this.n2oOuterMesh.setMatrixAt(i, this._mat4);
          this._scale.set(radScale * 0.9, radScale * 0.9, lenScale * 0.95);
          this._mat4.compose(this._pos, this._quat, this._scale);
          this.n2oInnerMesh.setMatrixAt(i, this._mat4);
        }

        if (showBackfire) {
          const tNorm = this.backfireTimer / BACKFIRE_DURATION_S;
          const burstScale = Math.sin(tNorm * Math.PI) * (0.9 + 0.25 * this.nextRand(i + 5));
          this._pos.set(wx, wy, wz);
          this._scale.set(burstScale, burstScale, burstScale * 1.15);
          this._mat4.compose(this._pos, this._quat, this._scale);
          this.backfireMesh.setMatrixAt(i, this._mat4);
        }
      }
      if (showN2O) {
        this.n2oOuterMat.emissiveIntensity = clamp(0.42 * this.nitrous.flameIntensity, 0, MAX_EMISSIVE_CAP);
        this.n2oInnerMat.emissiveIntensity = clamp(0.44 * this.nitrous.flameIntensity, 0, MAX_EMISSIVE_CAP);
        this.n2oOuterMesh.instanceMatrix.needsUpdate = true;
        this.n2oInnerMesh.instanceMatrix.needsUpdate = true;
      }
      if (showBackfire) {
        const tNorm = this.backfireTimer / BACKFIRE_DURATION_S;
        this.backfireMat.emissiveIntensity = clamp(0.44 * Math.sin(tNorm * Math.PI), 0, MAX_EMISSIVE_CAP);
        this.backfireMesh.instanceMatrix.needsUpdate = true;
      }
    }

    // 4. SURFACE-AWARE TIRE DUST / DRIFT SMOKE / RAIN SPRAY EMISSION
    if (grounded) {
      const surf: VfxSurface = this.snowBiome ? "snow" : input.surface;
      const isLoose = surf === "dirt" || surf === "gravel" || surf === "grass" || surf === "snow";
      const isWet = surf === "wet" || surf === "rain";

      let emitRate = 0;
      let emitAllFour = false;
      if (isWet && speedKmh > 22) {
        emitRate = clamp((speedKmh / 140) * 48 + slip * 35, 10, 75);
        emitAllFour = true;
      } else if (isLoose && speedKmh > 16) {
        emitRate = clamp((speedKmh / 110) * 44 + slip * 40, 10, 70);
        emitAllFour = true;
      } else if (slip > 0.12 && speedKmh > 20) {
        emitRate = clamp(slip * 95 + (speedKmh / 180) * 20, 12, 80);
        emitAllFour = false;
      }

      if (emitRate > 0) {
        this.wheelEmitAccum += emitRate * dt;
        const startWheel = emitAllFour ? 0 : 2;
        while (this.wheelEmitAccum >= 1.0) {
          this.wheelEmitAccum -= 1.0;
          const wIdx = startWheel + (Math.floor(this.nextRand(this.particleCursor) * (4 - startWheel)) % (4 - startWheel));
          const wo = this.wheelOffsets[wIdx];
          const wx = px + wo.x * cosH + wo.z * sinH + (this.nextRand(wIdx + 1) - 0.5) * 0.18;
          const wy = py + wo.y + 0.06;
          const wz = pz - wo.x * sinH + wo.z * cosH + (this.nextRand(wIdx + 2) - 0.5) * 0.18;
          const kickBack = clamp(speedKmh * 0.04, 0.8, 5.5);
          // v1.0.6: Schnee-Gischt hinter das Heck versetzen, damit sie in der Verfolger-Cam sichtbar aufwirbelt
          const snowBack = surf === "snow" ? 1.1 + clamp(speedKmh / 120, 0, 1.2) : 0;
          const sx = wx - sinH * snowBack;
          const sz = wz - cosH * snowBack;
          const vx = -sinH * kickBack + (this.nextRand(wIdx + 3) - 0.5) * 1.4;
          const vy = 0.65 + this.nextRand(wIdx + 4) * 1.1;
          const vz = -cosH * kickBack + (this.nextRand(wIdx + 5) - 0.5) * 1.4;

          if (surf === "wet" || surf === "rain") {
            // Feiner, nebliger Wasserspray: kleine Tropfen + groesserer Dunstschleier
            this.spawnParticle(wx, wy, wz, vx * 1.2, vy * 1.5, vz * 1.2, 0.42, 0.10, 0.55, 0.84, 0.92, 1.0);
            if ((this.particleCursor & 1) === 0) this.spawnParticle(wx, wy + 0.1, wz, vx * 0.6, vy * 0.9, vz * 0.6, 0.8, 0.35, 1.35, 0.80, 0.86, 0.94);
          } else if (surf === "snow") {
            // v1.0.6: pulvrige eisweiss / hellblaue Schnee-Gischt (0xdff2ff / 0xeef7ff), Zero-GC aus dem Pool
            const paleBlue = (this.particleCursor & 1) === 0;
            const puff = 1.0 + clamp(speedKmh / 160, 0, 0.9) + clamp(slip, 0, 1) * 0.45;
            if (paleBlue) this.spawnParticle(sx, wy + 0.05, sz, vx * 1.05, vy * 1.2, vz * 1.05, 0.95, 0.55 * puff, 2.3 * puff, 0.875, 0.949, 1.0);
            else this.spawnParticle(sx, wy + 0.05, sz, vx, vy * 1.1, vz, 0.9, 0.5 * puff, 2.1 * puff, 0.933, 0.969, 1.0);
            this.spawnParticle(sx - sinH * 0.6, wy + 0.25, sz - cosH * 0.6, vx * 0.55, vy * 0.75, vz * 0.55, 1.25, 0.9 * puff, 3.0 * puff, 0.90, 0.955, 1.0);
            this.snowSpraySpawns++;
          } else if (surf === "dirt" || surf === "gravel" || surf === "grass") {
            this.spawnParticle(wx, wy, wz, vx, vy * 1.1, vz, 0.82, 0.28, 1.42, 0.80, 0.66, 0.48);
          } else {
            // Geschichteter Drift-Rauch: dichter heller Kern-Puff + weicher, groesserer Schleier
            this.spawnParticle(wx, wy, wz, vx * 0.7, vy * 0.85, vz * 0.7, 0.7, 0.22, 0.95, 0.93, 0.94, 0.96);
            this.spawnParticle(wx, wy + 0.08, wz, vx * 0.5, vy * 1.0, vz * 0.5, 1.15, 0.42, 1.75, 0.80, 0.82, 0.86);
            // Feine heisse orange-goldene Drift-/Schleif-Funken
            if (slip > 0.3) {
              for (let k = 0; k < 2; k++) {
                const sv = 2.2 + this.nextRand(wIdx + 20 + k) * 3.0;
                this.spawnParticle(
                  wx, wy - 0.02, wz,
                  -sinH * sv + (this.nextRand(wIdx + 30 + k) - 0.5) * 2.4,
                  0.9 + this.nextRand(wIdx + 40 + k) * 1.6,
                  -cosH * sv + (this.nextRand(wIdx + 50 + k) - 0.5) * 2.4,
                  0.26, 0.07, 0.025, 1.0, 0.62, 0.18,
                );
              }
            }
          }
        }
      }
    }

    // 5. SUBTLE IDLE / LOW-SPEED EXHAUST VAPOR
    if (speedKmh < 38 && !this.nitrous.active) {
      this.vaporEmitAccum += (6.5 + (rpm / 8000) * 6.0) * dt;
      while (this.vaporEmitAccum >= 1.0) {
        this.vaporEmitAccum -= 1.0;
        const eIdx = this.particleCursor % this.exhaustOffsets.length;
        const eo = this.exhaustOffsets[eIdx];
        const wx = px + eo.x * cosH + eo.z * sinH;
        const wy = py + eo.y;
        const wz = pz - eo.x * sinH + eo.z * cosH;
        this.spawnParticle(
          wx, wy, wz,
          -sinH * 1.2 + (this.nextRand(eIdx + 9) - 0.5) * 0.35,
          0.38 + this.nextRand(eIdx + 10) * 0.25,
          -cosH * 1.2 + (this.nextRand(eIdx + 11) - 0.5) * 0.35,
          0.72, 0.11, 0.42, 0.76, 0.80, 0.85,
        );
      }
    }

    // 6. INTEGRATE POOLED PARTICLES (Billboarded, Zero-GC)
    if (input.cameraPosition) {
      this._camPos.copy(input.cameraPosition);
    } else {
      this._camPos.set(px - sinH * 8, py + 3.2, pz - cosH * 8);
    }

    let alive = 0;
    const drag = Math.exp(-2.2 * dt);
    for (let i = 0; i < this.maxParticles; i++) {
      const life = this.pLife[i];
      if (life <= 0) continue;
      const age = this.pAge[i] + dt;
      if (age >= life) {
        this.pLife[i] = 0;
        this._mat4.makeScale(0, 0, 0);
        this.particleMesh.setMatrixAt(i, this._mat4);
        continue;
      }
      alive++;
      this.pAge[i] = age;
      this.pVelX[i] *= drag;
      this.pVelZ[i] *= drag;
      this.pVelY[i] = this.pVelY[i] * drag + 0.18 * dt;
      const nx = this.pPosX[i] + this.pVelX[i] * dt;
      const ny = this.pPosY[i] + this.pVelY[i] * dt;
      const nz = this.pPosZ[i] + this.pVelZ[i] * dt;
      this.pPosX[i] = nx; this.pPosY[i] = ny; this.pPosZ[i] = nz;

      const u = age / life;
      const fadeEnvelope = u < 0.15 ? u / 0.15 : 1.0 - (u - 0.15) / 0.85;
      const size = (this.pSize0[i] + (this.pSize1[i] - this.pSize0[i]) * Math.sqrt(u)) * Math.max(0.05, fadeEnvelope);

      this._pos.set(nx, ny, nz);
      this._lookMat.lookAt(this._camPos, this._pos, this._up);
      this._quat.setFromRotationMatrix(this._lookMat);
      this._rotZ.setFromAxisAngle(this._axisZ, this.pRot[i] + age * 0.9);
      this._quat.multiply(this._rotZ);
      this._scale.set(size, size, 1);
      this._mat4.compose(this._pos, this._quat, this._scale);
      this.particleMesh.setMatrixAt(i, this._mat4);

      const bright = 0.45 + 0.55 * fadeEnvelope;
      this._color.setRGB(this.pColorR[i] * bright, this.pColorG[i] * bright, this.pColorB[i] * bright);
      this.particleMesh.setColorAt(i, this._color);
    }
    this.activeParticleCount = alive;
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;

    // 7. SPRING-DAMPER CHASSIS SUSPENSION ANIMATION
    this._chassisIn.throttle = throttle;
    this._chassisIn.brake = brake;
    this._chassisIn.steer = finiteOr(input.steer, 0);
    this._chassisIn.speedKmh = speedKmh;
    this._chassisIn.grounded = grounded;
    this._chassisIn.verticalVelocityMs = input.verticalVelocityMs ?? 0;
    this._chassisIn.nitrousActive = this.nitrous.active;
    computeChassisAnim(this._chassisIn, dt, this.chassisState, this.chassis);

    // 8. OPTIONAL AUTOMATIC REACTIVE LIGHTS ON VEHICLE ROOT
    if (this.vehicleRoot) {
      this._lightState.braking = brake > 0.08;
      this._lightState.gear = gear;
      this._lightState.darkOrTunnel = Boolean(input.darkOrTunnel);
      this._lightState.dt = dt;
      applyReactiveLights(this.vehicleRoot, this._lightState);
    }
  }

  getStats(): VehicleVfxStats {
    let drawCalls = 0;
    let triangles = 0;
    let maxEmissive = 0;
    let transmissionCount = 0;

    this.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh | THREE.InstancedMesh;
      if (!mesh.isMesh) return;
      drawCalls += 1;
      const geo = mesh.geometry;
      const baseTris = (geo.index ? geo.index.count : geo.getAttribute("position").count) / 3;
      const count = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1;
      triangles += Math.round(baseTris * count);
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (let i = 0; i < mats.length; i++) {
        const m = mats[i] as THREE.MeshStandardMaterial & { transmission?: number };
        if ("emissiveIntensity" in m && typeof m.emissiveIntensity === "number") {
          if (m.emissiveIntensity > maxEmissive) maxEmissive = m.emissiveIntensity;
        }
        if (typeof m.transmission === "number" && m.transmission > 0) {
          transmissionCount += 1;
        }
      }
    });

    return {
      drawCalls,
      triangles,
      activeParticles: this.activeParticleCount,
      maxEmissive,
      transmissionCount,
      disposed: this.disposed,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.n2oOuterMesh.geometry.dispose();
    this.n2oInnerMesh.geometry.dispose();
    this.particleMesh.geometry.dispose();
    this.backfireMesh.geometry.dispose();
    this.n2oOuterMat.dispose();
    this.n2oInnerMat.dispose();
    this.particleMat.dispose();
    this.backfireMat.dispose();
    this.softTex.dispose();
    if (this.group.parent) {
      this.group.parent.remove(this.group);
    }
    this.group.clear();
  }
}

/**
 * v1.0.6: Helle pulvrige Schnee-Randdecken (1 Mesh, 1 Draw Call) entlang beider Fahrbahnraender.
 * Wird pro Welt einmal gebaut und an world.group gehaengt.
 */
export function ensureRoadsideSnowCover(
  world: { group: THREE.Group; road: { x: number; y: number; z: number; nx: number; nz: number; s: number }[] },
  kind: string,
): THREE.Mesh | null {
  if (kind !== "arctic" && kind !== "stage_alpine_grand_tour") return null;
  const existing = world.group.getObjectByName("RoadsideSnowCover");
  if (existing) return existing as THREE.Mesh;
  const road = world.road;
  const n = road.length;
  if (n < 2) return null;
  const first = road[0], last = road[n - 1];
  const closed = Math.hypot(first.x - last.x, first.z - last.z) < 14;
  const inner = kind === "arctic" ? 4.72 : 6.95;
  const outer = kind === "arctic" ? 6.55 : 9.35;
  const crest = kind === "arctic" ? 0.66 : 0.34;
  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const cIn = new THREE.Color(0xf2f8ff);
  const cOut = new THREE.Color(0xd6e6f6);
  // Tris-Budget v1.0.6: nur jede 3. Strassenprobe (gleiches Randbild, ~1/3 der Tris).
  const snowStride = 3;
  const sampleIdx: number[] = [];
  for (let i = 0; i < n; i += snowStride) sampleIdx.push(i);
  if (!closed && sampleIdx[sampleIdx.length - 1] !== n - 1) sampleIdx.push(n - 1);
  const m = sampleIdx.length;
  const segs = closed ? m : m - 1;
  for (const side of [-1, 1]) {
    const base = pos.length / 3;
    for (let j = 0; j < m; j++) {
      const p = road[sampleIdx[j]];
      const wob = 0.18 * Math.sin(p.s * 0.21 + side) + 0.10 * Math.sin(p.s * 0.57);
      pos.push(p.x + p.nx * side * inner, p.y + 0.055, p.z + p.nz * side * inner);
      pos.push(p.x + p.nx * side * (outer + wob), p.y + crest, p.z + p.nz * side * (outer + wob));
      col.push(cIn.r, cIn.g, cIn.b, cOut.r, cOut.g, cOut.b);
      uv.push(0, p.s * 0.2, 1, p.s * 0.2);
    }
    for (let i = 0; i < segs; i++) {
      const a = base + i * 2;
      const b = base + ((i + 1) % m) * 2;
      if (side > 0) idx.push(a, a + 1, b, a + 1, b + 1, b);
      else idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    name: "RoadsideSnowCover_Powder",
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "RoadsideSnowCover";
  mesh.receiveShadow = true;
  world.group.add(mesh);
  return mesh;
}
