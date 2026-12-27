import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { LoadedAssets } from "./assets";
import { RoadSample, WorldRefs } from "./swissWorld";

/**
 * Handcrafted High-End GT7 / The Crew 2 Multi-Zone Motorsport Stadium Arena
 * - Loads Blender-sculpted `models/apex_stunt_arena.glb` (31,460 Tris, 100 % Cycles AO, 0 Transmission)
 * - Exact analytical heightAt(x, z) matching X-Cross Stunt Ramps + NE Banked Drift Corner
 * - 3 active AI rival cars (V8 Fastback 69, Group-B Rally Turbo, 4x4 Baja Trophy) with arcade chase/drift AI & ramming bounce physics
 * - 48 smashable destruction props (crates, stunt boards, cones, tire stacks) with gravity, spin & bounce (Zero-GC InstancedMesh)
 * - Pooled soft-radial-alpha collision sparks, dark 3D debris chunks & progressive AI damage smoke (ZERO square pixels!)
 * - 100 % WorldRefs-compatible drop-in module
 */

export interface ArenaHudState {
  knockouts: number;
  smashedProps: number;
  activeRivals: number;
  totalProps: number;
}

export interface Gt7ArenaWorldRefs extends WorldRefs {
  hdriUrl: string;
  skyDome: THREE.Mesh;
  applyBiomeEnvironment: (renderer: THREE.WebGLRenderer, scene: THREE.Scene) => Promise<THREE.Texture | null>;
  getArenaHudState: () => ArenaHudState;
  dispose: () => void;
}

// ============================================================================
// EXACT ANALYTICAL HEIGHTFIELD (Blender (bx, by, bz) -> Three.js (x=bx, y=bz, z=-by))
// ============================================================================
function rampProfileZ(distFromCenter: number): number {
  const ad = Math.abs(distFromCenter);
  if (ad <= 4.5) return 3.2;
  if (ad >= 21.5) return 0.0;
  const t = (ad - 4.5) / (21.5 - 4.5);
  return 3.2 * 0.5 * (1.0 + Math.cos(Math.PI * t));
}

function arenaHeightAt(x: number, z: number): number {
  const bx = x;
  const by = -z;
  let h = 0.0;

  // 1. Twin X-Cross Concrete Stunt Jump Ramps (Center Plaza)
  const abx = Math.abs(bx);
  const aby = Math.abs(by);
  if (abx <= 7.2 && aby <= 21.6) {
    const edgeFade = abx <= 6.8 ? 1.0 : Math.max(0.0, 1.0 - (abx - 6.8) / 0.4);
    const hz = rampProfileZ(by) * edgeFade;
    if (hz > h) h = hz;
  }
  if (aby <= 7.2 && abx <= 21.6) {
    const edgeFade = aby <= 6.8 ? 1.0 : Math.max(0.0, 1.0 - (aby - 6.8) / 0.4);
    const hz = rampProfileZ(bx) * edgeFade;
    if (hz > h) h = hz;
  }

  // 2. NE High-Speed Banked Drift Corner (Blender center (+30, +30), R in [23, 47], ang in [-10 deg, +100 deg])
  const dx = bx - 30.0;
  const dy = by - 30.0;
  const r = Math.hypot(dx, dy);
  if (r >= 22.8 && r <= 47.4) {
    const ang = Math.atan2(dy, dx);
    const aStart = (-10.0 * Math.PI) / 180.0;
    const aEnd = (100.0 * Math.PI) / 180.0;
    if (ang >= aStart && ang <= aEnd) {
      const an = (ang - aStart) / (aEnd - aStart);
      const rn = Math.min(1.0, Math.max(0.0, (r - 23.0) / (47.0 - 23.0)));
      const easeA = Math.pow(Math.sin(Math.PI * an), 1.35);
      const hb = 3.6 * easeA * Math.pow(rn, 1.35);
      if (hb > h) h = hb;
    }
  }

  return h;
}

// ============================================================================
// PERIMETER STADIUM RACING SPLINE (Closed rounded-rectangle loop around the 180x180 m arena)
// ============================================================================
function buildPerimeterRoad(): { samples: RoadSample[]; length: number } {
  // Control points in Three.js (x, z) — South straight is z = +58 (Blender y = -58)
  const loopPts: [number, number][] = [
    [-26, 62], [0, 62], [32, 62], [58, 52],
    [66, 26], [66, 0], [66, -26], [56, -54],
    [28, -64], [0, -64], [-28, -64], [-56, -52],
    [-64, -24], [-64, 0], [-64, 26], [-54, 54],
  ];
  const curve = new THREE.CatmullRomCurve3(
    loopPts.map(([x, z]) => new THREE.Vector3(x, 0, z)),
    true,
    "centripetal",
    0.5
  );
  const N = 480;
  const pts = curve.getSpacedPoints(N);
  pts.pop();
  const samples: RoadSample[] = [];
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const a = pts[(i - 1 + pts.length) % pts.length];
    const b = pts[(i + 1) % pts.length];
    let tx = b.x - a.x;
    let tz = b.z - a.z;
    const l = Math.hypot(tx, tz) || 1;
    tx /= l;
    tz /= l;
    if (i > 0) s += Math.hypot(p.x - samples[i - 1].x, p.z - samples[i - 1].z);
    samples.push({
      x: p.x,
      z: p.z,
      tx,
      tz,
      nx: -tz,
      nz: tx,
      y: arenaHeightAt(p.x, p.z),
      s,
      curv: 0,
    });
  }
  for (let i = 0; i < samples.length; i++) {
    const prev = samples[(i - 2 + samples.length) % samples.length];
    const next = samples[(i + 2) % samples.length];
    samples[i].curv = Math.hypot(next.tx - prev.tx, next.tz - prev.tz) * 0.25;
  }
  const last = samples[samples.length - 1];
  const totalLen = s + Math.hypot(samples[0].x - last.x, samples[0].z - last.z);
  return { samples, length: totalLen };
}

// ============================================================================
// SOFT RADIAL-ALPHA SPRITE TEXTURE (ZERO SQUARE PIXELS!)
// ============================================================================
function createRadialSpriteTexture(
  innerRgba: string,
  midRgba: string,
  outerRgba: string,
  size = 64
): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d")!;
  const half = size * 0.5;
  const grad = g.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, innerRgba);
  grad.addColorStop(0.42, midRgba);
  grad.addColorStop(1.0, outerRgba);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ============================================================================
// DITHERED SMOOTH GOLDEN-HOUR SUNSET SKY DOME (ZERO BANDING!)
// ============================================================================
function buildSunsetSkyDome(): { mesh: THREE.Mesh; geo: THREE.BufferGeometry; mat: THREE.ShaderMaterial } {
  const geo = new THREE.SphereGeometry(420, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0.66, 0.54, 0.52).normalize() },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      uniform vec3 uSunDir;
      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 zenith = vec3(0.07, 0.11, 0.22);
        vec3 midSky = vec3(0.26, 0.22, 0.34);
        vec3 horizon = vec3(0.76, 0.42, 0.22);
        vec3 col = mix(horizon, midSky, smoothstep(0.0, 0.28, h));
        col = mix(col, zenith, smoothstep(0.22, 0.85, h));
        float sunCos = max(dot(d, uSunDir), 0.0);
        col += vec3(0.95, 0.62, 0.30) * pow(sunCos, 10.0) * 0.42;
        col += vec3(1.0, 0.88, 0.68) * pow(sunCos, 160.0) * 0.95;
        // Subtle blue-noise dither to eliminate 8-bit gradient banding
        col += (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, geo, mat };
}

// ============================================================================
// AI RIVAL DATA STRUCTURES (ZERO-GC)
// ============================================================================
interface AiRival {
  root: THREE.Group;
  placeholder: THREE.Mesh;
  wheels: THREE.Object3D[];
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  heading: number;
  speed: number;
  targetSpeed: number;
  waypointIdx: number;
  waypoints: [number, number][];
  chaseTimer: number;
  mode: "patrol" | "chase" | "knockout";
  damage: number;
  koTimer: number;
  spinVel: number;
  smokeAccum: number;
  wheelAngle: number;
  radius: number;
}

// ============================================================================
// SMASHABLE DESTRUCTION PROP DATA STRUCTURES (ZERO-GC)
// ============================================================================
type PropKind = "crate" | "board" | "cone" | "tire";

interface SmashProp {
  kind: PropKind;
  meshIdx: number;
  homePos: THREE.Vector3;
  homeRotY: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  angVel: THREE.Vector3;
  halfH: number;
  radius: number;
  smashed: boolean;
  settled: boolean;
  respawnTimer: number;
}

// ============================================================================
// MAIN WORLD BUILDER
// ============================================================================
export function buildGt7ArenaWorld(_assets: LoadedAssets): Gt7ArenaWorldRefs {
  const group = new THREE.Group();
  group.name = "GT7_Arena_World";

  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];
  const loadedTextures: THREE.Texture[] = [];

  const base = import.meta.env.BASE_URL || "/";
  const hdriUrl = `${base}textures/sky_evening.hdr`;

  // Sky Dome
  const sky = buildSunsetSkyDome();
  group.add(sky.mesh);
  disposableGeos.push(sky.geo);
  disposableMats.push(sky.mat);

  // Subtle dark safety ground skirt under the stadium apron (prevents any void edge far away)
  const skirtGeo = new THREE.RingGeometry(110, 420, 48);
  skirtGeo.rotateX(-Math.PI * 0.5);
  const skirtMat = new THREE.MeshStandardMaterial({
    color: 0x1e2126,
    roughness: 0.94,
    metalness: 0.0,
  });
  const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
  skirtMesh.position.y = -0.06;
  group.add(skirtMesh);
  disposableGeos.push(skirtGeo);
  disposableMats.push(skirtMat);

  // Scenic distant mountain/hill stadium backdrop ring outside walls (1 Draw Call, kills empty horizon void!)
  const ringSegs = 96;
  const hillPos = new Float32Array((ringSegs + 1) * 2 * 3);
  const hillCol = new Float32Array((ringSegs + 1) * 2 * 3);
  const hillIdx: number[] = [];
  for (let i = 0; i <= ringSegs; i++) {
    const ang = (i / ringSegs) * Math.PI * 2;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const rInner = 132, rOuter = 290;
    const ridgeH = 26 + 22 * Math.sin(ang * 5 + 0.7) + 14 * Math.cos(ang * 11 - 0.4) + 8 * Math.sin(ang * 19);
    hillPos.set([ca * rInner, -2.0, sa * rInner, ca * rOuter, Math.max(10, ridgeH), sa * rOuter], i * 6);
    hillCol.set([0.07, 0.08, 0.11, 0.12, 0.13, 0.17], i * 6);
    if (i < ringSegs) {
      const k = i * 2;
      hillIdx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
    }
  }
  const hillGeo = new THREE.BufferGeometry();
  hillGeo.setAttribute("position", new THREE.BufferAttribute(hillPos, 3));
  hillGeo.setAttribute("color", new THREE.BufferAttribute(hillCol, 3));
  hillGeo.setIndex(hillIdx);
  hillGeo.computeVertexNormals();
  const hillMat = new THREE.MeshBasicMaterial({ color: 0x3b4456, side: THREE.DoubleSide });
  const hillMesh = new THREE.Mesh(hillGeo, hillMat);
  group.add(hillMesh);
  disposableGeos.push(hillGeo);
  disposableMats.push(hillMat);

  // Wetness & Grass uniforms (WorldRefs compatibility)
  const wetUniforms = { uWetness: { value: 0.28 } };
  const grassUniforms = {
    uTime: { value: 0 },
    uCar: { value: new THREE.Vector3() },
    uWind: { value: 0.35 },
  };
  const windowGlowMaterials: THREE.MeshStandardMaterial[] = [];
  const lampHeadMaterial = new THREE.MeshStandardMaterial({
    color: 0xfff0d4,
    emissive: new THREE.Color(0xffdfa8),
    emissiveIntensity: 0.4,
    roughness: 0.25,
    metalness: 0.0,
  });
  disposableMats.push(lampHeadMaterial);

  // 4 Stadium Floodlight Pylon Positions (matching Blender (+/-85, +/-85, 30.4))
  const lampPositions: THREE.Vector3[] = [
    new THREE.Vector3(-84, 30.2, -84),
    new THREE.Vector3(84, 30.2, -84),
    new THREE.Vector3(84, 30.2, 84),
    new THREE.Vector3(-84, 30.2, 84),
  ];

  // Soft radial-alpha floodlight glow halos (InstancedMesh, ZERO square pixels!)
  const haloTex = createRadialSpriteTexture(
    "rgba(255,236,200,0.68)",
    "rgba(255,210,150,0.22)",
    "rgba(255,190,120,0.0)",
    64
  );
  loadedTextures.push(haloTex);
  const haloGeo = new THREE.PlaneGeometry(18, 18);
  const haloMat = new THREE.MeshBasicMaterial({
    map: haloTex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const lampGlows = new THREE.InstancedMesh(haloGeo, haloMat, lampPositions.length);
  const tmpM4 = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const tmpV = new THREE.Vector3();
  const tmpS = new THREE.Vector3(1, 1, 1);
  const lookM4 = new THREE.Matrix4();
  const upVec = new THREE.Vector3(0, 1, 0);
  const zeroVec = new THREE.Vector3(0, 6, 0);
  lampPositions.forEach((lp, i) => {
    lookM4.lookAt(lp, zeroVec, upVec);
    tmpQ.setFromRotationMatrix(lookM4);
    tmpM4.compose(lp, tmpQ, tmpS);
    lampGlows.setMatrixAt(i, tmpM4);
  });
  lampGlows.instanceMatrix.needsUpdate = true;
  group.add(lampGlows);
  disposableGeos.push(haloGeo);
  disposableMats.push(haloMat);

  // Warm Stadium Floodlight Fill & Bounce (keeps red-white grandstand seats, containers & gantry crisp!)
  const stadiumFill = new THREE.HemisphereLight(0xffe6c4, 0x423a32, 1.05);
  group.add(stadiumFill);
  const floodFrontLeft = new THREE.DirectionalLight(0xffdfb6, 0.95);
  floodFrontLeft.position.set(-68, 42, 74);
  group.add(floodFrontLeft);
  const floodRearBounce = new THREE.DirectionalLight(0xc6dcf8, 0.48);
  floodRearBounce.position.set(48, 36, -78);
  group.add(floodRearBounce);

  // ============================================================================
  // LOAD HANDCRAFTED HIGH-END BLENDER ARENA GLB (public/models/apex_stunt_arena.glb)
  // ============================================================================
  const gltfLoader = new GLTFLoader();
  const arenaHolder = new THREE.Group();
  arenaHolder.name = "GT7_Arena_GLB_Root";
  group.add(arenaHolder);

  gltfLoader.load(
    `${base}models/apex_stunt_arena.glb`,
    (gltf) => {
      const root = gltf.scene;
      root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.castShadow = false; // 100% Cycles-baked AO on stadium GLB
          mesh.receiveShadow = true;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            if (!m) continue;
            const std = m as THREE.MeshStandardMaterial;
            if (std.emissiveIntensity !== undefined && std.emissiveIntensity > 0.42) {
              std.emissiveIntensity = 0.42;
            }
            // Lift Cycles-AO stadium meshes with crisp PMREM IBL; clamp ALL non-metal floor/tarmac roughness >= 0.82 to eliminate specular oval!
            std.envMapIntensity = 1.38;
            if (std.metalness < 0.25 && !/Glass|Lamp|Light|Glow/i.test(std.name || "")) {
              std.roughness = Math.max(0.86, std.roughness);
              std.roughnessMap = null;
              std.envMapIntensity = 0.55;
            }
            // ADAS-233: satinierter Stahl (0.24) gegen matten Asphalt/Beton
            if (std.metalness >= 0.25 && !/Glass|Lamp|Light|Glow/i.test(std.name || "")) {
              std.roughness = 0.24;
            }
            if (/Asphalt/i.test(std.name || "")) {
              std.roughness = 0.94;
              std.metalness = 0.0;
              std.roughnessMap = null;
              std.envMapIntensity = 0.25;
              const phys = std as THREE.MeshPhysicalMaterial;
              if (phys.clearcoat !== undefined) phys.clearcoat = 0.0;
            }
          }
        }
      });
      arenaHolder.add(root);
    },
    undefined,
    (err) => {
      console.warn("[gt7ArenaWorld] Failed to load apex_stunt_arena.glb:", err);
    }
  );

  // ============================================================================
  // PERIMETER ROAD SPLINE & SPAWNS
  // ============================================================================
  const { samples: road, length: roadLength } = buildPerimeterRoad();

  const roadDistance = (x: number, z: number): { d: number; idx: number } => {
    let bestD2 = Infinity;
    let bestIdx = 0;
    for (let i = 0; i < road.length; i += 2) {
      const dx = x - road[i].x;
      const dz = z - road[i].z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
    return { d: Math.sqrt(bestD2), idx: bestIdx };
  };

  // Entire 180x180 m arena floor is drivable high-grip tarmac!
  const surfaceAt = (x: number, z: number): "asphalt" | "cobble" | "grass" => {
    if (Math.abs(x) <= 84 && Math.abs(z) <= 84) return "asphalt";
    return "cobble";
  };

  // ============================================================================
  // 48 SMASHABLE DESTRUCTION PROPS (4 InstancedMeshes, Zero-GC Physics!)
  // ============================================================================
  // Procedural PBR textures (albedo + bump) for all 48 destructible props (NO flat untextured cubes!)
  const mkCrateTex = () => {
    const c = document.createElement("canvas"); c.width = 256; c.height = 256;
    const g = c.getContext("2d")!;
    g.fillStyle = "#8c5c32"; g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 32) {
      g.fillStyle = y % 64 === 0 ? "#7c4e28" : "#96653a";
      g.fillRect(0, y, 256, 30);
      g.fillStyle = "#3a2210"; g.fillRect(0, y + 30, 256, 2);
    }
    g.fillStyle = "rgba(42,24,10,0.18)";
    for (let i = 0; i < 90; i++) g.fillRect((i * 43) % 256, (i * 19) % 256, 38, 2);
    g.strokeStyle = "#a87646"; g.lineWidth = 22;
    g.beginPath(); g.moveTo(18, 18); g.lineTo(238, 238); g.moveTo(238, 18); g.lineTo(18, 238); g.stroke();
    g.strokeStyle = "#5a381c"; g.lineWidth = 20; g.strokeRect(10, 10, 236, 236);
    g.fillStyle = "#2b3038";
    for (const [cx, cy] of [[0,0],[222,0],[0,222],[222,222]]) g.fillRect(cx, cy, 34, 34);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    loadedTextures.push(t); return t;
  };
  const mkBoardTex = () => {
    const c = document.createElement("canvas"); c.width = 256; c.height = 128;
    const g = c.getContext("2d")!;
    g.fillStyle = "#e6eaef"; g.fillRect(0, 0, 256, 128);
    g.fillStyle = "#d12a22";
    for (let x = -128; x < 384; x += 64) {
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 32, 0); g.lineTo(x + 96, 128); g.lineTo(x + 64, 128); g.closePath(); g.fill();
    }
    g.strokeStyle = "#20242c"; g.lineWidth = 10; g.strokeRect(5, 5, 246, 118);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    loadedTextures.push(t); return t;
  };
  const mkConeTex = () => {
    const c = document.createElement("canvas"); c.width = 128; c.height = 128;
    const g = c.getContext("2d")!;
    g.fillStyle = "#f25c16"; g.fillRect(0, 0, 128, 128);
    g.fillStyle = "#eef4fa"; g.fillRect(0, 34, 128, 18); g.fillRect(0, 68, 128, 16);
    g.fillStyle = "#1c1f24"; g.fillRect(0, 112, 128, 16);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    loadedTextures.push(t); return t;
  };
  const mkTireTex = () => {
    const c = document.createElement("canvas"); c.width = 128; c.height = 128;
    const g = c.getContext("2d")!;
    g.fillStyle = "#1b1d22"; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = "#2b2f38"; g.lineWidth = 6;
    for (let y = 0; y < 128; y += 16) { g.beginPath(); g.moveTo(0, y); g.lineTo(128, y + 8); g.stroke(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    loadedTextures.push(t); return t;
  };
  const crateTex = mkCrateTex();
  const boardTex = mkBoardTex();
  const coneTex = mkConeTex();
  const tireTex = mkTireTex();

  const crateGeo = new THREE.BoxGeometry(1.15, 1.05, 1.15);
  const crateMat = new THREE.MeshStandardMaterial({ map: crateTex, bumpMap: crateTex, bumpScale: 0.04, roughness: 0.82, metalness: 0.10 });
  const boardGeo = new THREE.BoxGeometry(2.4, 1.0, 0.22);
  const boardMat = new THREE.MeshStandardMaterial({ map: boardTex, bumpMap: boardTex, bumpScale: 0.025, roughness: 0.62, metalness: 0.08 });
  const coneGeo = new THREE.ConeGeometry(0.28, 0.78, 8);
  const coneMat = new THREE.MeshStandardMaterial({ map: coneTex, roughness: 0.52, metalness: 0.04 });
  const tirePropGeo = new THREE.TorusGeometry(0.36, 0.16, 6, 10);
  tirePropGeo.rotateX(Math.PI * 0.5);
  const tirePropMat = new THREE.MeshStandardMaterial({ map: tireTex, bumpMap: tireTex, bumpScale: 0.035, roughness: 0.88, metalness: 0.04 });

  disposableGeos.push(crateGeo, boardGeo, coneGeo, tirePropGeo);
  disposableMats.push(crateMat, boardMat, coneMat, tirePropMat);

  const props: SmashProp[] = [];
  const counts: Record<PropKind, number> = { crate: 0, board: 0, cone: 0, tire: 0 };

  const registerProp = (kind: PropKind, x: number, z: number, rotY = 0) => {
    const halfH = kind === "crate" ? 0.525 : kind === "board" ? 0.5 : kind === "cone" ? 0.39 : 0.16;
    const radius = kind === "board" ? 1.15 : kind === "crate" ? 0.75 : 0.45;
    const y0 = arenaHeightAt(x, z) + halfH;
    const meshIdx = counts[kind]++;
    props.push({
      kind,
      meshIdx,
      homePos: new THREE.Vector3(x, y0, z),
      homeRotY: rotY,
      pos: new THREE.Vector3(x, y0, z),
      vel: new THREE.Vector3(),
      rot: new THREE.Euler(0, rotY, 0),
      angVel: new THREE.Vector3(),
      halfH,
      radius,
      smashed: false,
      settled: true,
      respawnTimer: 0,
    });
  };

  // 16 Demolition Crates (grouped near X-Cross ramp exits & container chicane)
  const crateCoords: [number, number, number][] = [
    [-12, 24, 0.2], [-10.6, 24.4, 0.0], [12, 24, -0.2], [10.6, 24.3, 0.1],
    [-12, -24, 0.15], [-10.5, -24.2, 0.0], [12, -24, -0.1], [10.7, -24.1, 0.2],
    [-25, 16, 0.4], [-23.7, 16.5, 0.1], [-48, 28, -0.3], [-46.6, 27.6, 0.2],
    [28, 12, 0.3], [29.4, 12.2, 0.0], [44, -18, -0.2], [45.3, -17.5, 0.1],
  ];
  for (const [x, z, r] of crateCoords) registerProp("crate", x, z, r);

  // 12 Breakable Stunt Barrier Boards (lining stunt approaches & drift apex zones)
  const boardCoords: [number, number, number][] = [
    [-3.2, 27.5, 0.0], [3.2, 27.5, 0.0], [-3.2, -27.5, 0.0], [3.2, -27.5, 0.0],
    [27.5, -3.2, Math.PI * 0.5], [27.5, 3.2, Math.PI * 0.5],
    [-27.5, -3.2, Math.PI * 0.5], [-27.5, 3.2, Math.PI * 0.5],
    [-39, 8, 0.28], [-39, 22, 0.28], [48, -46, -0.78], [52, -42, -0.78],
  ];
  for (const [x, z, r] of boardCoords) registerProp("board", x, z, r);

  // 12 Motorsport Cones (slalom & drift clipping gates)
  for (let i = 0; i < 6; i++) {
    registerProp("cone", -18 + i * 7.2, 46, 0);
    registerProp("cone", -18 + i * 7.2, -46, 0);
  }

  // 8 Loose Rubber Tire Props (apex edge markers)
  const tireCoords: [number, number][] = [
    [-28, 34], [-44, 34], [28, -34], [44, -34],
    [-58, -10], [-58, 10], [58, -10], [58, 10],
  ];
  for (const [x, z] of tireCoords) registerProp("tire", x, z, 0);

  const propMeshes: Record<PropKind, THREE.InstancedMesh> = {
    crate: new THREE.InstancedMesh(crateGeo, crateMat, counts.crate),
    board: new THREE.InstancedMesh(boardGeo, boardMat, counts.board),
    cone: new THREE.InstancedMesh(coneGeo, coneMat, counts.cone),
    tire: new THREE.InstancedMesh(tirePropGeo, tirePropMat, counts.tire),
  };
  for (const k of Object.keys(propMeshes) as PropKind[]) {
    propMeshes[k].castShadow = false; // ADAS-233 Budget: kleine Smash-Props ohne eigenen Schattenwurf
    propMeshes[k].receiveShadow = true;
    group.add(propMeshes[k]);
  }

  const syncPropInstance = (p: SmashProp) => {
    tmpQ.setFromEuler(p.rot);
    tmpM4.compose(p.pos, tmpQ, tmpS);
    propMeshes[p.kind].setMatrixAt(p.meshIdx, tmpM4);
    propMeshes[p.kind].instanceMatrix.needsUpdate = true;
  };
  for (const p of props) syncPropInstance(p);

  // ============================================================================
  // POOLED IMPACT VFX: BRIGHT SPARKS + 3D DEBRIS CHUNKS + DAMAGE SMOKE (ZERO-GC!)
  // ============================================================================
  const SPARK_MAX = 160;
  const sparkPos = new Float32Array(SPARK_MAX * 3);
  const sparkVel = new Float32Array(SPARK_MAX * 3);
  const sparkLife = new Float32Array(SPARK_MAX);
  let sparkCursor = 0;

  const sparkTex = createRadialSpriteTexture(
    "rgba(255,248,210,1.0)",
    "rgba(255,158,36,0.85)",
    "rgba(255,80,10,0.0)",
    32
  );
  loadedTextures.push(sparkTex);
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute("position", new THREE.BufferAttribute(sparkPos, 3));
  const sparkMat = new THREE.PointsMaterial({
    map: sparkTex,
    size: 0.52,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
  });
  const sparkPoints = new THREE.Points(sparkGeo, sparkMat);
  sparkPoints.frustumCulled = false;
  group.add(sparkPoints);
  disposableGeos.push(sparkGeo);
  disposableMats.push(sparkMat);

  const SMOKE_MAX = 96;
  const smokePos = new Float32Array(SMOKE_MAX * 3);
  const smokeVel = new Float32Array(SMOKE_MAX * 3);
  const smokeLife = new Float32Array(SMOKE_MAX);
  let smokeCursor = 0;

  const smokeTex = createRadialSpriteTexture(
    "rgba(52,56,64,0.65)",
    "rgba(38,40,46,0.32)",
    "rgba(28,30,34,0.0)",
    64
  );
  loadedTextures.push(smokeTex);
  const smokeGeo = new THREE.BufferGeometry();
  smokeGeo.setAttribute("position", new THREE.BufferAttribute(smokePos, 3));
  const smokeMat = new THREE.PointsMaterial({
    map: smokeTex,
    size: 2.4,
    transparent: true,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const smokePoints = new THREE.Points(smokeGeo, smokeMat);
  smokePoints.frustumCulled = false;
  group.add(smokePoints);
  disposableGeos.push(smokeGeo);
  disposableMats.push(smokeMat);

  // Dark 3D tumbling debris chunks (InstancedMesh pool)
  const DEBRIS_MAX = 64;
  const debrisGeo = new THREE.BoxGeometry(0.26, 0.14, 0.34);
  const debrisMat = new THREE.MeshStandardMaterial({ color: 0x2c3038, roughness: 0.72, metalness: 0.35 });
  const debrisMesh = new THREE.InstancedMesh(debrisGeo, debrisMat, DEBRIS_MAX);
  debrisMesh.frustumCulled = false;
  group.add(debrisMesh);
  disposableGeos.push(debrisGeo);
  disposableMats.push(debrisMat);

  const debrisPos = new Float32Array(DEBRIS_MAX * 3);
  const debrisVel = new Float32Array(DEBRIS_MAX * 3);
  const debrisRot = new Float32Array(DEBRIS_MAX * 3);
  const debrisLife = new Float32Array(DEBRIS_MAX);
  let debrisCursor = 0;
  const hiddenScale = new THREE.Vector3(0.0001, 0.0001, 0.0001);
  for (let i = 0; i < DEBRIS_MAX; i++) {
    tmpM4.compose(tmpV.set(0, -50, 0), tmpQ.identity(), hiddenScale);
    debrisMesh.setMatrixAt(i, tmpM4);
  }
  debrisMesh.instanceMatrix.needsUpdate = true;

  // Deterministic pseudo-random (Zero-GC)
  let rngState = 133742;
  const rand = (): number => {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
    return rngState / 4294967296;
  };

  const spawnImpactBurst = (x: number, y: number, z: number, countSparks: number, countDebris: number) => {
    for (let i = 0; i < countSparks; i++) {
      const idx = sparkCursor % SPARK_MAX;
      sparkCursor++;
      const a = rand() * Math.PI * 2;
      const sp = 4.0 + rand() * 11.0;
      sparkPos[idx * 3] = x;
      sparkPos[idx * 3 + 1] = y + 0.5;
      sparkPos[idx * 3 + 2] = z;
      sparkVel[idx * 3] = Math.cos(a) * sp;
      sparkVel[idx * 3 + 1] = 3.2 + rand() * 6.5;
      sparkVel[idx * 3 + 2] = Math.sin(a) * sp;
      sparkLife[idx] = 0.35 + rand() * 0.45;
    }
    for (let i = 0; i < countDebris; i++) {
      const idx = debrisCursor % DEBRIS_MAX;
      debrisCursor++;
      const a = rand() * Math.PI * 2;
      const sp = 3.5 + rand() * 9.5;
      debrisPos[idx * 3] = x;
      debrisPos[idx * 3 + 1] = y + 0.6;
      debrisPos[idx * 3 + 2] = z;
      debrisVel[idx * 3] = Math.cos(a) * sp;
      debrisVel[idx * 3 + 1] = 4.2 + rand() * 6.8;
      debrisVel[idx * 3 + 2] = Math.sin(a) * sp;
      debrisRot[idx * 3] = rand() * 6.28;
      debrisRot[idx * 3 + 1] = rand() * 6.28;
      debrisRot[idx * 3 + 2] = rand() * 6.28;
      debrisLife[idx] = 1.6 + rand() * 1.1;
    }
  };

  const spawnSmokePuff = (x: number, y: number, z: number) => {
    const idx = smokeCursor % SMOKE_MAX;
    smokeCursor++;
    smokePos[idx * 3] = x + (rand() - 0.5) * 0.8;
    smokePos[idx * 3 + 1] = y + 0.9;
    smokePos[idx * 3 + 2] = z + (rand() - 0.5) * 0.8;
    smokeVel[idx * 3] = (rand() - 0.5) * 1.4;
    smokeVel[idx * 3 + 1] = 2.4 + rand() * 2.2;
    smokeVel[idx * 3 + 2] = (rand() - 0.5) * 1.4;
    smokeLife[idx] = 1.1 + rand() * 0.8;
  };

  // ============================================================================
  // 3 ACTIVE AI RIVAL CARS (Reusing verified GT7 Variety GLBs!)
  // ============================================================================
  const rivalSpecs: {
    file: string;
    color: number;
    start: [number, number];
    speed: number;
    waypoints: [number, number][];
  }[] = [
    {
      file: "car_muscle_v8_69_aaa.glb",
      color: 0x1a3868,
      start: [36, 56],
      speed: 22.0,
      waypoints: [[60, 44], [62, -24], [48, -56], [-24, -58], [-58, -32], [-56, 36], [0, 58]],
    },
    {
      file: "car_rally_groupb_aaa.glb",
      color: 0xc9282c,
      start: [-42, -52],
      speed: 24.5,
      waypoints: [[0, -28], [0, 26], [38, 34], [58, -28], [18, -56], [-36, -18], [-54, 42]],
    },
    {
      file: "car_offroad_4x4_buggy_aaa.glb",
      color: 0xc8a464,
      start: [28, -28],
      speed: 20.5,
      waypoints: [[28, 0], [-28, 0], [-42, 22], [-18, 56], [42, 50], [56, -42], [28, -28]],
    },
  ];

  const placeholderGeo = new THREE.BoxGeometry(1.9, 1.15, 4.3);
  disposableGeos.push(placeholderGeo);

  const rivals: AiRival[] = [];
  for (let i = 0; i < rivalSpecs.length; i++) {
    const spec = rivalSpecs[i];
    const root = new THREE.Group();
    root.name = `Arena_AI_Rival_${i + 1}`;
    const phMat = new THREE.MeshStandardMaterial({ color: spec.color, roughness: 0.32, metalness: 0.45 });
    disposableMats.push(phMat);
    const placeholder = new THREE.Mesh(placeholderGeo, phMat);
    placeholder.position.y = 0.65;
    placeholder.castShadow = true;
    root.add(placeholder);
    const y0 = arenaHeightAt(spec.start[0], spec.start[1]);
    root.position.set(spec.start[0], y0, spec.start[1]);
    group.add(root);

    const rival: AiRival = {
      root,
      placeholder,
      wheels: [],
      pos: new THREE.Vector3(spec.start[0], y0, spec.start[1]),
      vel: new THREE.Vector3(),
      heading: 0,
      speed: spec.speed * 0.6,
      targetSpeed: spec.speed,
      waypointIdx: 0,
      waypoints: spec.waypoints,
      chaseTimer: 4.0 + i * 3.5,
      mode: "patrol",
      damage: 0,
      koTimer: 0,
      spinVel: 0,
      smokeAccum: 0,
      wheelAngle: 0,
      radius: 2.25,
    };
    rivals.push(rival);

    // Async load real GT7 Variety GLB into rival root
    gltfLoader.load(
      `${base}models/${spec.file}`,
      (gltf) => {
        const model = gltf.scene;
        const foundWheels: THREE.Object3D[] = [];
        model.traverse((node) => {
          if ((node as THREE.Mesh).isMesh) {
            node.castShadow = false; // 100% Cycles-baked AO on rival GLBs
            node.receiveShadow = true;
          }
          if (/^Wheel[_]?(FL|FR|RL|RR)$/i.test(node.name)) {
            foundWheels.push(node);
          }
        });
        // ADAS-233 Budget: GLB-Primitives mit gleichem Material je Parent zusammenfassen (weniger DC, gleiche Optik).
        // Rad-Knoten bleiben unangetastet, damit die Raddrehung erhalten bleibt.
        model.updateMatrixWorld(true);
        const mergeParents: THREE.Object3D[] = [];
        model.traverse((node) => {
          if (node.children.some((c) => (c as THREE.Mesh).isMesh)) mergeParents.push(node);
        });
        for (const parent of mergeParents) {
          const buckets = new Map<THREE.Material, THREE.Mesh[]>();
          for (const child of parent.children) {
            const mesh = child as THREE.Mesh;
            if (!mesh.isMesh || Array.isArray(mesh.material) || mesh.children.length > 0) continue;
            if ((mesh as THREE.SkinnedMesh).isSkinnedMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) continue;
            if (/wheel|tire|rim/i.test(mesh.name) || /wheel/i.test(parent.name)) continue;
            const list = buckets.get(mesh.material) ?? [];
            list.push(mesh);
            buckets.set(mesh.material, list);
          }
          for (const [mat, meshes] of buckets) {
            if (meshes.length < 2) continue;
            const geos = meshes.map((m) => {
              const g = m.geometry.clone();
              m.updateMatrix();
              g.applyMatrix4(m.matrix);
              for (const key of Object.keys(g.attributes)) {
                if (!["position", "normal", "uv", "uv1", "color"].includes(key)) g.deleteAttribute(key);
              }
              if (!g.attributes.normal) g.computeVertexNormals();
              return g.index ? g.toNonIndexed() : g;
            });
            const merged = mergeGeometries(geos, false);
            for (const g of geos) g.dispose();
            if (!merged) continue;
            const mergedMesh = new THREE.Mesh(merged, mat);
            mergedMesh.name = (meshes[0].name || "RivalPart") + "_Merged";
            mergedMesh.castShadow = false;
            mergedMesh.receiveShadow = true;
            for (const m of meshes) {
              parent.remove(m);
              m.geometry.dispose();
            }
            parent.add(mergedMesh);
          }
        }
        rival.wheels = foundWheels;
        rival.placeholder.visible = false;
        rival.root.add(model);
      },
      undefined,
      () => {
        // Fallback placeholder stays visible if GLB unavailable
      }
    );
  }

  // ============================================================================
  // HUD STATE & REAL-TIME UPDATE LOOP (ZERO-GC!)
  // ============================================================================
  let knockouts = 0;
  let smashedProps = 0;
  const prevCarPos = new THREE.Vector3();
  const carVel = new THREE.Vector3();
  let hasPrevCar = false;
  const tmpEuler = new THREE.Euler();

  const getArenaHudState = (): ArenaHudState => {
    let active = 0;
    for (let i = 0; i < rivals.length; i++) {
      if (rivals[i].mode !== "knockout") active++;
    }
    return {
      knockouts,
      smashedProps,
      activeRivals: active,
      totalProps: props.length,
    };
  };

  const smashPropWithImpulse = (p: SmashProp, hitX: number, hitZ: number, vx: number, vz: number) => {
    if (!p.smashed) {
      p.smashed = true;
      smashedProps++;
    }
    p.settled = false;
    p.respawnTimer = 18.0;
    let dx = p.pos.x - hitX;
    let dz = p.pos.z - hitZ;
    const dl = Math.hypot(dx, dz) || 1;
    dx /= dl;
    dz /= dl;
    const impactSpd = Math.min(28.0, Math.max(8.0, Math.hypot(vx, vz) * 1.15));
    p.vel.set(dx * impactSpd + vx * 0.45, 5.5 + impactSpd * 0.28, dz * impactSpd + vz * 0.45);
    p.angVel.set((rand() - 0.5) * 11, (rand() - 0.5) * 12, (rand() - 0.5) * 11);
    spawnImpactBurst(p.pos.x, p.pos.y, p.pos.z, 10, 4);
  };

  const update = (rawDt: number, carPos: THREE.Vector3) => {
    tuneDetailShadows();
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    grassUniforms.uTime.value += dt;
    grassUniforms.uCar.value.copy(carPos);

    if (hasPrevCar) {
      carVel.subVectors(carPos, prevCarPos).divideScalar(dt);
      const sp = carVel.length();
      if (sp > 95) carVel.multiplyScalar(95 / sp);
    } else {
      carVel.set(0, 0, 0);
      hasPrevCar = true;
    }
    prevCarPos.copy(carPos);
    const playerSpeed = Math.hypot(carVel.x, carVel.z);

    // --- 1. UPDATE 3 AI RIVALS (Patrol / Chase / Ramming Bounce / Knockout) ---
    for (let i = 0; i < rivals.length; i++) {
      const r = rivals[i];
      if (r.mode === "knockout") {
        r.koTimer -= dt;
        r.vel.multiplyScalar(Math.max(0, 1.0 - dt * 2.4));
        r.spinVel *= Math.max(0, 1.0 - dt * 2.2);
        r.heading += r.spinVel * dt;
        r.pos.x += r.vel.x * dt;
        r.pos.z += r.vel.z * dt;
        r.smokeAccum += dt;
        if (r.smokeAccum >= 0.08) {
          r.smokeAccum = 0;
          spawnSmokePuff(r.pos.x, r.pos.y, r.pos.z);
        }
        if (r.koTimer <= 0) {
          // Respawn rival cleanly on opposite perimeter side
          r.mode = "patrol";
          r.damage = 0;
          r.spinVel = 0;
          r.speed = r.targetSpeed * 0.5;
          const wp = r.waypoints[r.waypointIdx];
          r.pos.set(wp[0], arenaHeightAt(wp[0], wp[1]), wp[1]);
        }
      } else {
        // Toggle between patrol & active player chase every few seconds
        r.chaseTimer -= dt;
        if (r.chaseTimer <= 0) {
          r.mode = r.mode === "chase" ? "patrol" : "chase";
          r.chaseTimer = r.mode === "chase" ? 6.5 : 8.5;
        }

        let tx: number;
        let tz: number;
        if (r.mode === "chase") {
          tx = carPos.x + carVel.x * 0.35;
          tz = carPos.z + carVel.z * 0.35;
        } else {
          const wp = r.waypoints[r.waypointIdx];
          tx = wp[0];
          tz = wp[1];
          if (Math.hypot(tx - r.pos.x, tz - r.pos.z) < 10.5) {
            r.waypointIdx = (r.waypointIdx + 1) % r.waypoints.length;
          }
        }

        const desiredHeading = Math.atan2(tx - r.pos.x, tz - r.pos.z);
        let diff = desiredHeading - r.heading;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const turnRate = 2.15;
        r.heading += Math.max(-turnRate * dt, Math.min(turnRate * dt, diff)) + r.spinVel * dt;
        r.spinVel *= Math.max(0, 1.0 - dt * 4.5);

        const cornerSlow = 1.0 - Math.min(0.45, Math.abs(diff) * 0.35);
        const goalSpeed = r.targetSpeed * cornerSlow;
        r.speed += (goalSpeed - r.speed) * Math.min(1.0, dt * 2.5);

        const fwdX = Math.sin(r.heading);
        const fwdZ = Math.cos(r.heading);
        // Blend forward drive with lateral drift/ramming momentum
        r.vel.x += (fwdX * r.speed - r.vel.x) * Math.min(1.0, dt * 3.2);
        r.vel.z += (fwdZ * r.speed - r.vel.z) * Math.min(1.0, dt * 3.2);
        r.pos.x += r.vel.x * dt;
        r.pos.z += r.vel.z * dt;

        // Progressive AI damage smoke when damaged >= 35%
        if (r.damage >= 35) {
          r.smokeAccum += dt;
          const interval = r.damage >= 70 ? 0.09 : 0.22;
          if (r.smokeAccum >= interval) {
            r.smokeAccum = 0;
            spawnSmokePuff(r.pos.x, r.pos.y, r.pos.z);
          }
        }
      }

      // Arena perimeter wall bounce (+/-81.5 m)
      if (r.pos.x > 81.5) { r.pos.x = 81.5; r.vel.x = -Math.abs(r.vel.x) * 0.55; }
      if (r.pos.x < -81.5) { r.pos.x = -81.5; r.vel.x = Math.abs(r.vel.x) * 0.55; }
      if (r.pos.z > 81.5) { r.pos.z = 81.5; r.vel.z = -Math.abs(r.vel.z) * 0.55; }
      if (r.pos.z < -81.5) { r.pos.z = -81.5; r.vel.z = Math.abs(r.vel.z) * 0.55; }

      // Player <-> AI Rival Ramming Collision!
      const pdx = r.pos.x - carPos.x;
      const pdz = r.pos.z - carPos.z;
      const pDist = Math.hypot(pdx, pdz);
      const minSep = r.radius + 2.15;
      if (pDist < minSep && pDist > 0.001) {
        const nx = pdx / pDist;
        const nz = pdz / pDist;
        const overlap = minSep - pDist;
        r.pos.x += nx * (overlap + 0.15);
        r.pos.z += nz * (overlap + 0.15);

        const relVx = carVel.x - r.vel.x;
        const relVz = carVel.z - r.vel.z;
        const closing = Math.max(4.0, relVx * nx + relVz * nz + playerSpeed * 0.35);
        r.vel.x += nx * closing * 1.15;
        r.vel.z += nz * closing * 1.15;
        r.spinVel += (nx * carVel.z - nz * carVel.x) * 0.18;
        const hitDmg = Math.min(55, closing * 2.1);
        r.damage += hitDmg;
        spawnImpactBurst((r.pos.x + carPos.x) * 0.5, r.pos.y + 0.5, (r.pos.z + carPos.z) * 0.5, 16, 6);
        if (r.damage >= 100 && r.mode !== "knockout") {
          r.mode = "knockout";
          r.koTimer = 6.5;
          knockouts++;
          spawnImpactBurst(r.pos.x, r.pos.y + 0.8, r.pos.z, 26, 10);
        }
      }

      r.pos.y = arenaHeightAt(r.pos.x, r.pos.z);
      r.root.position.copy(r.pos);
      r.root.rotation.set(0, r.heading, 0);
      r.wheelAngle += r.speed * dt * 2.4;
      for (let w = 0; w < r.wheels.length; w++) {
        r.wheels[w].rotation.x = r.wheelAngle;
      }
    }

    // --- 2. UPDATE 48 SMASHABLE DESTRUCTION PROPS (ZERO-GC!) ---
    for (let i = 0; i < props.length; i++) {
      const p = props[i];
      const dx = p.pos.x - carPos.x;
      const dz = p.pos.z - carPos.z;
      const hitR = p.radius + 2.05;
      if (dx * dx + dz * dz < hitR * hitR && playerSpeed > 1.5) {
        smashPropWithImpulse(p, carPos.x, carPos.z, carVel.x, carVel.z);
      }
      if (!p.settled) {
        p.vel.y -= 24.0 * dt;
        p.pos.x += p.vel.x * dt;
        p.pos.y += p.vel.y * dt;
        p.pos.z += p.vel.z * dt;
        p.rot.x += p.angVel.x * dt;
        p.rot.y += p.angVel.y * dt;
        p.rot.z += p.angVel.z * dt;
        const floorY = arenaHeightAt(p.pos.x, p.pos.z) + p.halfH;
        if (p.pos.y < floorY) {
          p.pos.y = floorY;
          if (Math.abs(p.vel.y) > 1.8) {
            p.vel.y = -p.vel.y * 0.36;
          } else {
            p.vel.y = 0;
          }
          p.vel.x *= Math.max(0, 1 - dt * 4.5);
          p.vel.z *= Math.max(0, 1 - dt * 4.5);
          p.angVel.multiplyScalar(Math.max(0, 1 - dt * 5.0));
          if (p.vel.lengthSq() < 0.08 && Math.abs(p.vel.y) < 0.05) {
            p.settled = true;
          }
        }
        syncPropInstance(p);
      }
      if (p.smashed && p.respawnTimer > 0) {
        p.respawnTimer -= dt;
        if (p.respawnTimer <= 0) {
          p.pos.copy(p.homePos);
          p.rot.set(0, p.homeRotY, 0);
          p.vel.set(0, 0, 0);
          p.angVel.set(0, 0, 0);
          p.settled = true;
          syncPropInstance(p);
        }
      }
    }

    // --- 3. UPDATE POOLED SPARKS, SMOKE & 3D DEBRIS CHUNKS ---
    let sparksDirty = false;
    for (let i = 0; i < SPARK_MAX; i++) {
      if (sparkLife[i] > 0) {
        sparkLife[i] -= dt;
        sparkVel[i * 3 + 1] -= 18.0 * dt;
        sparkPos[i * 3] += sparkVel[i * 3] * dt;
        sparkPos[i * 3 + 1] += sparkVel[i * 3 + 1] * dt;
        sparkPos[i * 3 + 2] += sparkVel[i * 3 + 2] * dt;
        if (sparkLife[i] <= 0) sparkPos[i * 3 + 1] = -50;
        sparksDirty = true;
      }
    }
    if (sparksDirty) (sparkGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    let smokeDirty = false;
    for (let i = 0; i < SMOKE_MAX; i++) {
      if (smokeLife[i] > 0) {
        smokeLife[i] -= dt;
        smokePos[i * 3] += smokeVel[i * 3] * dt;
        smokePos[i * 3 + 1] += smokeVel[i * 3 + 1] * dt;
        smokePos[i * 3 + 2] += smokeVel[i * 3 + 2] * dt;
        if (smokeLife[i] <= 0) smokePos[i * 3 + 1] = -50;
        smokeDirty = true;
      }
    }
    if (smokeDirty) (smokeGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    let debrisDirty = false;
    for (let i = 0; i < DEBRIS_MAX; i++) {
      if (debrisLife[i] > 0) {
        debrisLife[i] -= dt;
        debrisVel[i * 3 + 1] -= 22.0 * dt;
        debrisPos[i * 3] += debrisVel[i * 3] * dt;
        debrisPos[i * 3 + 1] += debrisVel[i * 3 + 1] * dt;
        debrisPos[i * 3 + 2] += debrisVel[i * 3 + 2] * dt;
        const fy = arenaHeightAt(debrisPos[i * 3], debrisPos[i * 3 + 2]) + 0.08;
        if (debrisPos[i * 3 + 1] < fy) {
          debrisPos[i * 3 + 1] = fy;
          debrisVel[i * 3 + 1] = -debrisVel[i * 3 + 1] * 0.3;
          debrisVel[i * 3] *= 0.85;
          debrisVel[i * 3 + 2] *= 0.85;
        }
        debrisRot[i * 3] += 6.0 * dt;
        debrisRot[i * 3 + 1] += 5.0 * dt;
        if (debrisLife[i] <= 0) {
          tmpM4.compose(tmpV.set(0, -50, 0), tmpQ.identity(), hiddenScale);
        } else {
          tmpEuler.set(debrisRot[i * 3], debrisRot[i * 3 + 1], debrisRot[i * 3 + 2]);
          tmpQ.setFromEuler(tmpEuler);
          tmpM4.compose(tmpV.set(debrisPos[i * 3], debrisPos[i * 3 + 1], debrisPos[i * 3 + 2]), tmpQ, tmpS);
        }
        debrisMesh.setMatrixAt(i, tmpM4);
        debrisDirty = true;
      }
    }
    if (debrisDirty) debrisMesh.instanceMatrix.needsUpdate = true;
  };

  const applyBiomeEnvironment = async (renderer: THREE.WebGLRenderer, scene: THREE.Scene): Promise<THREE.Texture | null> => {
    try {
      const hdr = await new HDRLoader().loadAsync(hdriUrl);
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new THREE.PMREMGenerator(renderer);
      const env = pmrem.fromEquirectangular(hdr).texture;
      pmrem.dispose();
      hdr.dispose();
      scene.environment = env;
      return env;
    } catch {
      return null;
    }
  };

  // ADAS-233 Budget: kleine NSX-Detailteile (Sattel, Scheiben, Interieur, Leuchten) werfen in der Arena keinen eigenen Schattenwurf.
  // Die Silhouette bleibt ueber Karosserie, Dach, Raeder und Fahrer erhalten; beim Verlassen der Arena wird der Originalzustand wiederhergestellt.
  const shadowRestore: THREE.Mesh[] = [];
  const detailShadowRe = /Caliper|BrakeDisc|DashGauges|Interior|SteeringWheel|Headlight|Taillight|Brakelight|LampBezel|Reflector|Exhaust|Diffuser|Grille|Seams|Mirror|CarbonTrim|HoodVent|FrontIntake|FrontLip|SideIntake|WheelLiners|TailFrame/i;
  const tuneDetailShadows = () => {
    const parent = group.parent;
    if (!parent || shadowRestore.length) return;
    parent.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.castShadow) return;
      let root: THREE.Object3D = mesh;
      while (root.parent && root.parent !== parent) root = root.parent;
      if (root === group) return;
      const label = (mesh.name || "") + " " + (mesh.parent ? mesh.parent.name || "" : "");
      if (!/NSX|Wheel_|Caliper|SteeringWheel|Driver/i.test(label + " " + root.name)) return;
      if (!detailShadowRe.test(label)) return;
      mesh.castShadow = false;
      shadowRestore.push(mesh);
    });
  };

  const dispose = () => {
    for (const m of shadowRestore) m.castShadow = true;
    shadowRestore.length = 0;
    for (const m of disposableMats) m.dispose();
    for (const t of loadedTextures) t.dispose();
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

    const arenaSpot = (x: number, z: number, rot = 0, s = 1): PropSpot => ({ x, y: arenaHeightAt(x, z), z, rot, s });
    const cones = [arenaSpot(-15.5, 52), arenaSpot(-15.5, 49.5), arenaSpot(-15.5, 47), arenaSpot(15.5, 52), arenaSpot(15.5, 49.5)];
    const barrels = [arenaSpot(-19.5, 50, 0.3), arenaSpot(-19.5, 48.6, 1.1)];
    const crates = [arenaSpot(-21.5, 45, 0.15), arenaSpot(21.5, 45, 0.2)];
    const woodBarrels = [arenaSpot(19.5, 48, 0.5), arenaSpot(20.4, 47.1, 1.3)];
    const benches = [arenaSpot(-23.5, 49, Math.PI * 0.5), arenaSpot(23.5, 49, -Math.PI * 0.5)];
    placeFelixProp("simready_cone.glb", cones, "Gt7Cone", 0.72);
    placeFelixProp("simready_barrel.glb", barrels, "Gt7Barrel", 0.95);
    placeFelixProp("simready_crate.glb", crates, "Gt7Crate", 0.8);
    placeFelixProp("ph_barrel_03_cc0.glb", woodBarrels, "Gt7PhBarrel", 0.92);
    placeFelixProp("ph_painted_wooden_bench_cc0.glb", benches, "Gt7Bench", 0.88);

  }

  return {
    group,
    road,
    roadLength,
    heightAt: arenaHeightAt,
    roadDistance,
    surfaceAt,
    spawn: {
      landstrasse: new THREE.Vector3(0, arenaHeightAt(0, 62), 62),
      doerfli: new THREE.Vector3(-42, arenaHeightAt(-42, 0), 0),
      aussicht: new THREE.Vector3(36, arenaHeightAt(36, -42), -42),
      heading: { landstrasse: Math.PI, doerfli: Math.PI * 0.5, aussicht: -Math.PI * 0.5 },
    },
    villageCenter: new THREE.Vector3(0, 0, 0),
    lampPositions,
    wetUniforms,
    windowGlowMaterials,
    lampHeadMaterial,
    lampGlows,
    grassUniforms,
    hdriUrl,
    skyDome: sky.mesh,
    applyBiomeEnvironment,
    getArenaHudState,
    update,
    dispose,
    stats: { rivals: rivals.length, props: props.length },
  };
}
