import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { createSoftCircleSpriteTexture } from "../render/softSprite";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { LoadedAssets, PBRSet, fbm, hash2 } from "./assets";
import { RoadSample, WorldRefs, ROAD_HALF_W, WORLD_HALF } from "./swissWorld";

export interface DesertWorldRefs extends WorldRefs {
  hdriUrl: string;
  skyDome: THREE.Mesh;
  applyBiomeEnvironment: (renderer: THREE.WebGLRenderer, scene: THREE.Scene) => Promise<THREE.Texture | null>;
  dispose: () => void;
}

/** Red-Rock Canyon & Gold-Duenen-Pass: geschwungene Hochgeschwindigkeits-Schleife */
const DESERT_LOOP: [number, number][] = [
  [-24, 152], [54, 146], [122, 114], [156, 48], [134, -18], [154, -84], [116, -138],
  [44, -154], [-18, -126], [-86, -152], [-144, -108], [-156, -34], [-128, 28], [-150, 94], [-98, 142],
];

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function setUV2(g: THREE.BufferGeometry): void {
  const uv = g.getAttribute("uv");
  if (uv) g.setAttribute("uv2", new THREE.BufferAttribute(new Float32Array(uv.array), 2));
}

function buildDesertRoad(): { samples: RoadSample[]; length: number } {
  const curve = new THREE.CatmullRomCurve3(
    DESERT_LOOP.map(([x, z]) => new THREE.Vector3(x, 0, z)),
    true,
    "centripetal",
    0.5,
  );
  const N = 1000;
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
    samples.push({ x: p.x, z: p.z, tx, tz, nx: -tz, nz: tx, y: 0, s, curv: 0 });
  }
  const m = samples.length;
  const length = s + Math.hypot(pts[0].x - samples[m - 1].x, pts[0].z - samples[m - 1].z);
  for (let i = 0; i < m; i++) {
    const a = samples[(i - 6 + m) % m];
    const b = samples[(i + 6) % m];
    const cross = a.tx * b.tz - a.tz * b.tx;
    const dot = a.tx * b.tx + a.tz * b.tz;
    samples[i].curv = Math.atan2(cross, dot) / 12;
  }
  for (let i = 0; i < m; i++) {
    const t = samples[i].s / length;
    // Sanfter Pass-Anstieg ueber die Gold-Duenen und durch die Canyon-Schlucht
    samples[i].y =
      4.2 * Math.sin(t * Math.PI * 2 + 0.4) +
      2.1 * Math.sin(t * Math.PI * 6 + 1.8) +
      0.85 * Math.cos(t * Math.PI * 8 + 0.3) +
      5.2;
  }
  for (let k = 0; k < 28; k++) {
    const ys = samples.map((q) => q.y);
    for (let i = 0; i < m; i++) {
      samples[i].y = (ys[(i - 1 + m) % m] + 2 * ys[i] + ys[(i + 1) % m]) / 4;
    }
  }
  return { samples, length };
}

class RoadIndex {
  cell = 12;
  map = new Map<number, number[]>();
  constructor(private road: RoadSample[]) {
    for (let i = 0; i < road.length; i++) {
      const cx = Math.floor(road[i].x / this.cell);
      const cz = Math.floor(road[i].z / this.cell);
      const key = cx * 4096 + cz;
      let arr = this.map.get(key);
      if (!arr) { arr = []; this.map.set(key, arr); }
      arr.push(i);
    }
  }
  nearest(x: number, z: number): { d: number; idx: number } {
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);
    let bestD2 = Infinity;
    let bestIdx = 0;
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const arr = this.map.get((cx + dx) * 4096 + (cz + dz));
        if (!arr) continue;
        for (let k = 0; k < arr.length; k++) {
          const i = arr[k];
          const p = this.road[i];
          const d2 = (x - p.x) ** 2 + (z - p.z) ** 2;
          if (d2 < bestD2) { bestD2 = d2; bestIdx = i; }
        }
      }
    }
    if (bestD2 === Infinity) {
      for (let i = 0; i < this.road.length; i += 4) {
        const p = this.road[i];
        const d2 = (x - p.x) ** 2 + (z - p.z) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestIdx = i; }
      }
    }
    return { d: Math.sqrt(bestD2), idx: bestIdx };
  }
}

function prepBiomeTex(t: THREE.Texture, srgb: boolean, repeatX: number, repeatY = repeatX): THREE.Texture {
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeatX, repeatY);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

function applyPbrToMaterial(
  mat: THREE.MeshStandardMaterial,
  baseUrl: string,
  prefix: string,
  repeatX: number,
  repeatY: number,
  loadedTextures: THREE.Texture[],
): void {
  const loader = new THREE.TextureLoader();
  const loadOne = (suffix: "diff" | "nor" | "arm", srgb: boolean, onLoad: (t: THREE.Texture) => void) => {
    loader.load(
      `${baseUrl}${prefix}_${suffix}.jpg`,
      (tex) => {
        prepBiomeTex(tex, srgb, repeatX, repeatY);
        loadedTextures.push(tex);
        onLoad(tex);
        mat.needsUpdate = true;
      },
      undefined,
      () => { /* Fallback-Textur aus LoadedAssets bleibt aktiv */ },
    );
  };
  loadOne("diff", true, (t) => { mat.map = t; });
  loadOne("nor", false, (t) => { mat.normalMap = t; });
  loadOne("arm", false, (t) => {
    mat.aoMap = t;
    mat.roughnessMap = t;
    mat.metalnessMap = t;
  });
}

function pbrMaterial(set: PBRSet, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    map: set.map,
    normalMap: set.normalMap,
    aoMap: set.aoMap,
    aoMapIntensity: 0.72,
    roughnessMap: set.roughnessMap,
    metalnessMap: set.metalnessMap,
    roughness: 0.92,
    metalness: 0.0,
    ...extra,
  });
}

/** Skulptierte, geschichtete Red-Rock-Mesa / Butte (echtes 3D-Stufenprofil) */
function makeMesaGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const tiers: [number, number, number, number, number][] = [
    // [rBottom, rTop, height, yCenter, radialSegs]
    [10.5, 8.2, 5.5, 2.75, 11],
    [7.8, 6.4, 5.8, 8.3, 11],
    [6.1, 5.2, 4.4, 13.3, 10],
    [4.9, 4.5, 2.2, 16.5, 9],
  ];
  for (let t = 0; t < tiers.length; t++) {
    const [rb, rt, h, yc, segs] = tiers[t];
    const g = new THREE.CylinderGeometry(rt, rb, h, segs, 2, false);
    const pos = g.getAttribute("position");
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const ang = Math.atan2(vz, vx);
      const n = 0.86 + 0.24 * Math.sin(ang * 3 + t * 1.3) + 0.12 * Math.cos(ang * 5 - t * 0.7);
      const ledge = 1 + 0.06 * Math.sin(vy * 1.7 + t);
      pos.setXYZ(i, vx * n * ledge, vy + yc, vz * n * ledge);
    }
    g.computeVertexNormals();
    parts.push(g);
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  setUV2(merged);
  return merged;
}

/** Natuerlicher Red-Rock-Canyon-Bogen ueber der Wuestenstrasse */
function makeCanyonArchGeometry(): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-11.5, -1.5, 0),
    new THREE.Vector3(-9.8, 6.5, 0.4),
    new THREE.Vector3(-4.5, 12.2, 0.2),
    new THREE.Vector3(0, 13.6, 0),
    new THREE.Vector3(4.5, 12.0, -0.3),
    new THREE.Vector3(9.8, 6.2, -0.4),
    new THREE.Vector3(11.5, -1.5, 0),
  ]);
  const g = new THREE.TubeGeometry(curve, 22, 2.35, 8, false);
  const pos = g.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const hFactor = smoothstep(0, 13, y);
    const pinch = 1.0 - 0.22 * hFactor;
    const strata = 1.0 + 0.16 * Math.sin(y * 1.35 + x * 0.35) + 0.09 * Math.cos(z * 1.9);
    pos.setXYZ(i, x, y, z * pinch * strata * 1.18);
  }
  g.computeVertexNormals();
  setUV2(g);
  return g;
}

/** Skulptierter Saguaro-Kaktus (gerippter Stamm + 2 organische Arme, null Kegel-Baeume) */
function makeSaguaroGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.24, 0.30, 4.4, 7, 2, false);
  trunk.translate(0, 2.2, 0);
  const tp = trunk.getAttribute("position");
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i);
    const y = tp.getY(i);
    const z = tp.getZ(i);
    const ang = Math.atan2(z, x);
    const rib = 1.0 + 0.08 * Math.cos(ang * 8);
    tp.setXYZ(i, x * rib, y, z * rib);
  }
  trunk.computeVertexNormals();
  parts.push(trunk);

  const cap = new THREE.SphereGeometry(0.24, 7, 3, 0, Math.PI * 2, 0, Math.PI * 0.55);
  cap.translate(0, 4.38, 0);
  parts.push(cap);

  const armSpecs: { side: number; yBase: number; len: number }[] = [
    { side: 1, yBase: 2.05, len: 1.55 },
    { side: -1, yBase: 2.55, len: 1.25 },
  ];
  for (const a of armSpecs) {
    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(a.side * 0.16, a.yBase, 0),
      new THREE.Vector3(a.side * 0.72, a.yBase + 0.08, 0.04),
      new THREE.Vector3(a.side * 0.88, a.yBase + 0.55, 0.06),
      new THREE.Vector3(a.side * 0.86, a.yBase + a.len, 0.04),
    ]);
    const armGeo = new THREE.TubeGeometry(armCurve, 5, 0.165, 5, false);
    parts.push(armGeo);
    const armCap = new THREE.SphereGeometry(0.165, 5, 3);
    armCap.translate(a.side * 0.86, a.yBase + a.len, 0.04);
    parts.push(armCap);
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
  setUV2(merged);
  return merged;
}

/** Wuesten-Sandstein-Felsblock */
function makeBoulderGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1.0, 1);
  const pos = g.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = 0.78 + 0.32 * hash2(Math.round(x * 13), Math.round(z * 13), Math.round(y * 7) + 19);
    pos.setXYZ(i, x * n * 1.25, y * n * 0.72, z * n);
  }
  g.computeVertexNormals();
  setUV2(g);
  return g;
}

function makeSoftGlowTex(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 1, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,214,150,0.95)");
  grad.addColorStop(0.35, "rgba(255,168,90,0.45)");
  grad.addColorStop(1, "rgba(255,120,40,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Prozeduraler verzweigter Wuesten-Joshua-Tree (TreeGen-Muster, null Kegel-Baeume!) */
function makeJoshuaTreeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.12, 1.4, -0.06),
    new THREE.Vector3(-0.08, 2.7, 0.08),
  ]);
  parts.push(new THREE.TubeGeometry(trunk, 6, 0.20, 6, false));
  const forks: [THREE.Vector3, THREE.Vector3, THREE.Vector3][] = [
    [new THREE.Vector3(-0.05, 2.4, 0.06), new THREE.Vector3(0.75, 3.1, 0.35), new THREE.Vector3(1.15, 4.0, 0.52)],
    [new THREE.Vector3(-0.06, 2.5, 0.07), new THREE.Vector3(-0.78, 3.2, -0.28), new THREE.Vector3(-1.22, 4.1, -0.45)],
    [new THREE.Vector3(-0.08, 2.65, 0.08), new THREE.Vector3(0.18, 3.5, -0.72), new THREE.Vector3(0.32, 4.3, -1.05)],
  ];
  for (const [p0, p1, p2] of forks) {
    parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([p0, p1, p2]), 5, 0.11, 5, false));
    // Stachelige Blatt-Rosette an jeder Astspitze (Icosahedron-Stern, kein Kegel)
    const tuft = new THREE.SphereGeometry(0.46, 5, 4);
    tuft.translate(p2.x, p2.y, p2.z);
    parts.push(tuft);
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
  setUV2(merged);
  return merged;
}

/** Verzweigte goldene Wuesten-Grasbueschel (Grassworks-Muster: Zentralhalm + 3 Seitentriebe) */
function makeBranchedDesertTuft(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const blades: [number, number, number, number][] = [
    [0, 0.72, 0.09, 0.02],
    [1.2, 0.58, 0.08, 0.36],
    [2.8, 0.52, 0.08, 0.42],
    [4.6, 0.60, 0.08, 0.34],
  ];
  for (const [yaw, h, w, lean] of blades) {
    const pos = [
      -w * 0.5, 0, 0,
      w * 0.5, 0, 0,
      -w * 0.32, h * 0.55, lean * 0.45,
      w * 0.32, h * 0.55, lean * 0.45,
      0, h, lean,
    ];
    const uv = [0, 0, 1, 0, 0.15, 0.55, 0.85, 0.55, 0.5, 1];
    const idx = [0, 1, 2, 1, 3, 2, 2, 3, 4];
    const bg = new THREE.BufferGeometry();
    bg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    bg.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    bg.setIndex(idx);
    bg.rotateY(yaw);
    bg.computeVertexNormals();
    parts.push(bg);
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

/** Hybrid Ray-Marched Wuesten- & Red-Rock-Canyon-Fernhorizont + Nachmittagshimmel (1 Draw Call!) */
function makeDesertSkyDome(): { mesh: THREE.Mesh; uniforms: { uTime: { value: number } } } {
  const uniforms = { uTime: { value: 0 } };
  const geo = new THREE.SphereGeometry(1180, 36, 22);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec3 vDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.5);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float fbm2(vec2 p) {
        float s = 0.0; float a = 0.5;
        for (int i = 0; i < 4; i++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; }
        return s;
      }
      // Ray-Marched Red-Rock-Mesas & geschwungene Gold-Duenen am Fernhorizont
      float desertHorizonH(vec2 p) {
        float n = fbm2(p * 0.0020);
        float mesa = floor(n * 4.5) / 4.5 * 0.58 + n * 0.42;
        float dunes = sin(p.x * 0.007 + p.y * 0.004) * 14.0;
        return mesa * 125.0 + dunes - 16.0;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 horizon = vec3(0.96, 0.68, 0.44);
        vec3 midSky = vec3(0.46, 0.62, 0.84);
        vec3 zenith = vec3(0.14, 0.30, 0.58);
        vec3 col = mix(horizon, midSky, smoothstep(0.0, 0.28, h));
        col = mix(col, zenith, smoothstep(0.22, 0.88, h));
        vec3 sunDir = normalize(vec3(-0.72, 0.24, -0.65));
        float sd = max(dot(d, sunDir), 0.0);
        col += vec3(1.0, 0.78, 0.46) * pow(sd, 10.0) * 0.42;
        col += vec3(1.0, 0.94, 0.80) * pow(sd, 180.0) * 0.95;

        // Hybrid Ray-Marched Canyon-Horizont (nahtloser Uebergang hinter 3D-Terrain)
        if (d.y > -0.05 && d.y < 0.24) {
          float t = 300.0;
          bool hit = false;
          vec3 hp = vec3(0.0);
          for (int i = 0; i < 16; i++) {
            vec3 p = vec3(0.0, 10.0, 0.0) + d * t;
            if (p.y < desertHorizonH(p.xz)) { hit = true; hp = p; break; }
            t += 52.0;
          }
          if (hit) {
            float e = 14.0;
            float hL = desertHorizonH(hp.xz - vec2(e, 0.0));
            float hR = desertHorizonH(hp.xz + vec2(e, 0.0));
            float hD = desertHorizonH(hp.xz - vec2(0.0, e));
            float hU = desertHorizonH(hp.xz + vec2(0.0, e));
            vec3 n = normalize(vec3(hL - hR, 2.0 * e, hD - hU));
            float diff = max(dot(n, sunDir), 0.0);
            vec3 rockC = mix(vec3(0.46, 0.20, 0.14), vec3(0.86, 0.48, 0.28), diff);
            float fogF = smoothstep(300.0, 1140.0, t);
            col = mix(rockC, horizon, fogF * 0.86);
          }
        }
        float haze = exp(-abs(d.y) * 9.5) * (0.14 + 0.02 * sin(uTime * 0.5 + d.x * 6.0));
        col = mix(col, vec3(0.95, 0.72, 0.50), clamp(haze, 0.0, 0.45));
        if (d.y <= -0.05) col = mix(horizon * 0.72, vec3(0.32, 0.18, 0.10), clamp((-d.y - 0.05) * 3.5, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "Desert_HybridSkyDome";
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

export function buildDesertWorld(assets: LoadedAssets): DesertWorldRefs {
  const base = import.meta.env.BASE_URL ?? "/";
  const biomeBase = `${base}textures/biomes/desert/`;
  const hdriUrl = `${biomeBase}sky_desert.hdr`;

  const group = new THREE.Group();
  group.name = "DesertWorld";
  const stats: Record<string, number> = {};
  const loadedTextures: THREE.Texture[] = [];
  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => { disposableGeos.push(g); return g; };
  const trackMat = <T extends THREE.Material>(m: T): T => { disposableMats.push(m); return m; };

  const { samples: road, length: roadLength } = buildDesertRoad();
  const roadIndex = new RoadIndex(road);
  const roadDistance = (x: number, z: number) => roadIndex.nearest(x, z);

  // Stetiges 3D-Heightmap-Terrain: geschwungene Gold-Duenen + steile Red-Rock-Canyon-Waende
  const rawDesertHeight = (x: number, z: number): number => {
    const u = (x + WORLD_HALF) / (WORLD_HALF * 2);
    const v = (z + WORLD_HALF) / (WORLD_HALF * 2);
    const dunes =
      Math.sin(x * 0.036 + z * 0.018 + fbm(u * 4, v * 4, 4, 2, 11) * 3.2) * 3.4 +
      fbm(u * 6, v * 6, 6, 3, 27) * 9.5;
    // Geschichtete Canyon-Plateaus aussen und im Zentrum
    const r = Math.hypot(x, z);
    const outerRim = smoothstep(148, 206, r) * 32.0;
    const innerButte = (1.0 - smoothstep(18, 92, r)) * 22.0;
    const canyonNoise = fbm(u * 5 + 1.3, v * 5 + 2.7, 5, 3, 63);
    const stepped = Math.floor(canyonNoise * 5.0) / 5.0 * 0.65 + canyonNoise * 0.35;
    return dunes + (outerRim + innerButte) * (0.55 + stepped * 0.85) - 1.5;
  };

  const heightAt = (x: number, z: number): number => {
    const { d, idx } = roadIndex.nearest(x, z);
    const p = road[idx];
    if (d <= ROAD_HALF_W + 1.1) return p.y;
    const blend = smoothstep(ROAD_HALF_W + 1.1, ROAD_HALF_W + 14.0, d);
    return p.y * (1 - blend) + rawDesertHeight(x, z) * blend;
  };

  const surfaceAt = (x: number, z: number): "asphalt" | "cobble" | "grass" => {
    const { d } = roadIndex.nearest(x, z);
    if (d <= ROAD_HALF_W + 0.5) return "asphalt";
    if (d <= ROAD_HALF_W + 2.2) return "cobble";
    return "grass";
  };

  const wetUniforms = { uWetness: { value: 0.04 } };
  const grassUniforms = { uTime: { value: 0 }, uCar: { value: new THREE.Vector3() }, uWind: { value: 0.35 } };

  // 1. Himmel (SkyDome + HDRI-Hook)
  const sky = makeDesertSkyDome();
  trackGeo(sky.mesh.geometry);
  trackMat(sky.mesh.material as THREE.Material);
  group.add(sky.mesh);

  // 2. Stetiges 3D-Wuesten- & Canyon-Terrain (104x104 = 21,632 Tris)
  const seg = 76;
  const terrGeo = trackGeo(new THREE.PlaneGeometry(WORLD_HALF * 2, WORLD_HALF * 2, seg, seg));
  terrGeo.rotateX(-Math.PI / 2);
  const tPos = terrGeo.getAttribute("position");
  const tUv = terrGeo.getAttribute("uv");
  const tCol = new Float32Array(tPos.count * 3);
  const cSand = new THREE.Color(0xdca96c);
  const cGold = new THREE.Color(0xc98b4e);
  const cRedRock = new THREE.Color(0x9e472b);
  const cDarkCanyon = new THREE.Color(0x6c2e1c);
  const tmpC = new THREE.Color();

  for (let i = 0; i < tPos.count; i++) {
    const x = tPos.getX(i);
    const z = tPos.getZ(i);
    const y = heightAt(x, z);
    tPos.setY(i, y);
    tUv.setXY(i, (x + WORLD_HALF) / 22, (z + WORLD_HALF) / 22);
    const rockMix = smoothstep(8.5, 24.0, y);
    const strata = 0.5 + 0.5 * Math.sin(y * 1.15);
    tmpC.copy(cSand).lerp(cGold, smoothstep(2.0, 10.0, y));
    tmpC.lerp(cRedRock, rockMix * 0.85);
    tmpC.lerp(cDarkCanyon, rockMix * strata * 0.35);
    tCol[i * 3] = tmpC.r;
    tCol[i * 3 + 1] = tmpC.g;
    tCol[i * 3 + 2] = tmpC.b;
  }
  terrGeo.setAttribute("color", new THREE.BufferAttribute(tCol, 3));
  terrGeo.computeVertexNormals();
  setUV2(terrGeo);

  const sandMat = trackMat(pbrMaterial(assets.grass, { vertexColors: true, roughness: 0.94, metalness: 0.0 }));
  sandMat.normalScale.set(1.45, 1.45);
  applyPbrToMaterial(sandMat, biomeBase, "sand", 48, 48, loadedTextures);

  const terrMesh = new THREE.Mesh(terrGeo, sandMat);
  terrMesh.name = "Desert_Terrain";
  terrMesh.receiveShadow = true;
  group.add(terrMesh);

  // 3. Stetiger 3D-Canyon-Horizont-Ring (keine Papp-Berge!)
  {
    const radSegs = 72;
    const ringSegs = 8;
    const rMin = WORLD_HALF - 4;
    const rMax = 880;
    const pos: number[] = [];
    const uv: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    for (let j = 0; j <= ringSegs; j++) {
      const v = j / ringSegs;
      const rad = rMin + (rMax - rMin) * Math.pow(v, 1.38);
      for (let i = 0; i <= radSegs; i++) {
        const a = (i / radSegs) * Math.PI * 2;
        const x = Math.cos(a) * rad;
        const z = Math.sin(a) * rad;
        const n1 = fbm(Math.cos(a) * 1.4 + 2.1, Math.sin(a) * 1.4 + 2.1, 4, 3, 91);
        const n2 = fbm(x * 0.0028 + 3, z * 0.0028 + 3, 6, 3, 47);
        const mesaStep = Math.floor(n1 * 4) / 4 * 0.55 + n1 * 0.45;
        const ridge = smoothstep(0.08, 0.85, v) * (28 + mesaStep * 88 + n2 * 38);
        const y = j === 0 ? heightAt(x, z) - 0.8 : 4.0 + ridge - Math.pow(v, 3.0) * 14.0;
        pos.push(x, y, z);
        uv.push(x / 36, z / 36);
        tmpC.copy(cGold).lerp(cRedRock, smoothstep(0.1, 0.6, v)).lerp(cDarkCanyon, smoothstep(0.6, 0.95, v) * 0.5);
        col.push(tmpC.r, tmpC.g, tmpC.b);
      }
    }
    const stride = radSegs + 1;
    for (let j = 0; j < ringSegs; j++) {
      for (let i = 0; i < radSegs; i++) {
        const a = j * stride + i, b = a + 1, c = a + stride, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const hGeo = trackGeo(new THREE.BufferGeometry());
    hGeo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    hGeo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    hGeo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    hGeo.setIndex(idx);
    hGeo.computeVertexNormals();
    setUV2(hGeo);
    const hMat = trackMat(pbrMaterial(assets.plaster, { vertexColors: true, roughness: 0.95, metalness: 0.0 }));
    applyPbrToMaterial(hMat, biomeBase, "redrock", 1, 1, loadedTextures);
    const hMesh = new THREE.Mesh(hGeo, hMat);
    hMesh.name = "Desert_CanyonHorizon";
    group.add(hMesh);
  }

  // 4. Sonnengebleichter Wuesten-Asphalt, Schotter-Bankette & gelbe US-Pass-Markierung
  const nRoad = road.length;
  const hw = ROAD_HALF_W;
  const rPos: number[] = [];
  const rUv: number[] = [];
  const rIdx: number[] = [];
  const curbPos: number[] = [];
  const curbUv: number[] = [];
  const curbIdx: number[] = [];
  const edgePos: number[] = [];
  const edgeIdx: number[] = [];
  const centerPos: number[] = [];
  const centerIdx: number[] = [];

  for (let i = 0; i < nRoad; i++) {
    const p = road[i];
    const j = (i + 1) % nRoad;
    rPos.push(p.x - p.nx * hw, p.y + 0.03, p.z - p.nz * hw, p.x + p.nx * hw, p.y + 0.03, p.z + p.nz * hw);
    rUv.push(0, p.s * 0.11, 1, p.s * 0.11);
    const a0 = i * 2, a1 = i * 2 + 1, b0 = j * 2, b1 = j * 2 + 1;
    rIdx.push(a0, b0, a1, a1, b0, b1);

    for (const side of [-1, 1]) {
      const b = (i * 2 + (side < 0 ? 0 : 1)) * 2;
      const nb = (j * 2 + (side < 0 ? 0 : 1)) * 2;
      curbPos.push(p.x + p.nx * side * (hw - 0.04), p.y + 0.02, p.z + p.nz * side * (hw - 0.04));
      curbPos.push(p.x + p.nx * side * (hw + 1.35), p.y - 0.08, p.z + p.nz * side * (hw + 1.35));
      curbUv.push(0, p.s * 0.15, 1, p.s * 0.15);
      if (side > 0) curbIdx.push(b, b + 1, nb, b + 1, nb + 1, nb);
      else curbIdx.push(b, nb, b + 1, b + 1, nb, nb + 1);

      const eIn = hw - 0.28, eOut = hw - 0.14;
      edgePos.push(p.x + p.nx * side * eIn, p.y + 0.044, p.z + p.nz * side * eIn);
      edgePos.push(p.x + p.nx * side * eOut, p.y + 0.044, p.z + p.nz * side * eOut);
      if (side > 0) edgeIdx.push(b, b + 1, nb, b + 1, nb + 1, nb);
      else edgeIdx.push(b, nb, b + 1, b + 1, nb, nb + 1);
    }

    if (i % 10 < 5) {
      const q = road[j];
      const baseV = centerPos.length / 3;
      const cw = 0.095;
      centerPos.push(
        p.x - p.nx * cw, p.y + 0.046, p.z - p.nz * cw,
        p.x + p.nx * cw, p.y + 0.046, p.z + p.nz * cw,
        q.x - q.nx * cw, q.y + 0.046, q.z - q.nz * cw,
        q.x + q.nx * cw, q.y + 0.046, q.z + q.nz * cw,
      );
      centerIdx.push(baseV, baseV + 2, baseV + 1, baseV + 1, baseV + 2, baseV + 3);
    }
  }

  const roadGeo = trackGeo(new THREE.BufferGeometry());
  roadGeo.setAttribute("position", new THREE.Float32BufferAttribute(rPos, 3));
  roadGeo.setAttribute("uv", new THREE.Float32BufferAttribute(rUv, 2));
  roadGeo.setIndex(rIdx);
  roadGeo.computeVertexNormals();
  setUV2(roadGeo);

  const roadMat = trackMat(pbrMaterial(assets.asphalt, { color: 0xb9aa98, roughness: 0.86, metalness: 0.02 }));
  roadMat.normalScale.set(0.85, 0.85);
  applyPbrToMaterial(roadMat, biomeBase, "asphalt", 1, 1, loadedTextures);
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.name = "Desert_AsphaltRoad";
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  const curbGeo = trackGeo(new THREE.BufferGeometry());
  curbGeo.setAttribute("position", new THREE.Float32BufferAttribute(curbPos, 3));
  curbGeo.setAttribute("uv", new THREE.Float32BufferAttribute(curbUv, 2));
  curbGeo.setIndex(curbIdx);
  curbGeo.computeVertexNormals();
  setUV2(curbGeo);
  const curbMat = trackMat(pbrMaterial(assets.cobble, { color: 0xc89566, roughness: 0.94, metalness: 0.0 }));
  applyPbrToMaterial(curbMat, biomeBase, "sand", 2, 2, loadedTextures);
  const curbMesh = new THREE.Mesh(curbGeo, curbMat);
  curbMesh.name = "Desert_SandShoulder";
  curbMesh.receiveShadow = true;
  group.add(curbMesh);

  const edgeGeo = trackGeo(new THREE.BufferGeometry());
  edgeGeo.setAttribute("position", new THREE.Float32BufferAttribute(edgePos, 3));
  edgeGeo.setIndex(edgeIdx);
  edgeGeo.computeVertexNormals();
  const edgeMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xe6dcc8, roughness: 0.86, metalness: 0.0 }));
  const edgeMesh = new THREE.Mesh(edgeGeo, edgeMat);
  edgeMesh.name = "Desert_EdgeLines";
  group.add(edgeMesh);

  const centerGeo = trackGeo(new THREE.BufferGeometry());
  centerGeo.setAttribute("position", new THREE.Float32BufferAttribute(centerPos, 3));
  centerGeo.setIndex(centerIdx);
  centerGeo.computeVertexNormals();
  const centerMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xe5a932, roughness: 0.84, metalness: 0.0 }));
  const centerMesh = new THREE.Mesh(centerGeo, centerMat);
  centerMesh.name = "Desert_CenterLine";
  group.add(centerMesh);

  // 5. Red-Rock Mesas & Buttes (InstancedMesh)
  const redRockMat = trackMat(pbrMaterial(assets.plaster, { color: 0xc56946, roughness: 0.90, metalness: 0.02 }));
  redRockMat.normalScale.set(1.15, 1.15);
  applyPbrToMaterial(redRockMat, biomeBase, "redrock", 2, 2, loadedTextures);

  const mesaGeo = trackGeo(makeMesaGeometry());
  const mesaMats: THREE.Matrix4[] = [];
  const mtx = new THREE.Matrix4();
  const posV = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const scl = new THREE.Vector3();

  for (let k = 0; k < 220 && mesaMats.length < 38; k++) {
    const x = (hash2(k, 1, 101) * 2 - 1) * (WORLD_HALF - 22);
    const z = (hash2(k, 2, 101) * 2 - 1) * (WORLD_HALF - 22);
    const { d } = roadIndex.nearest(x, z);
    if (d < 24) continue;
    const y = heightAt(x, z) - 2.2;
    const sx = 0.85 + hash2(k, 3, 101) * 1.45;
    const sy = 0.75 + hash2(k, 4, 101) * 1.65;
    const sz = 0.85 + hash2(k, 5, 101) * 1.45;
    mesaMats.push(mtx.compose(posV.set(x, y, z), quat.setFromEuler(eul.set(0, hash2(k, 6, 101) * Math.PI * 2, 0)), scl.set(sx, sy, sz)).clone());
  }
  const mesaInst = new THREE.InstancedMesh(mesaGeo, redRockMat, mesaMats.length);
  mesaInst.name = "Desert_RedRockMesas";
  mesaInst.castShadow = false;
  mesaInst.receiveShadow = true;
  mesaMats.forEach((m, i) => mesaInst.setMatrixAt(i, m));
  mesaInst.instanceMatrix.needsUpdate = true;
  group.add(mesaInst);

  // 6. Red-Rock Canyon-Boegen ueber der Strasse (InstancedMesh)
  const archGeo = trackGeo(makeCanyonArchGeometry());
  const archFracs = [0.12, 0.29, 0.48, 0.67, 0.84, 0.94];
  const archInst = new THREE.InstancedMesh(archGeo, redRockMat, archFracs.length);
  archInst.name = "Desert_CanyonArches";
  archInst.castShadow = false;
  archInst.receiveShadow = true;
  archFracs.forEach((f, i) => {
    const p = road[Math.floor(f * nRoad) % nRoad];
    const yaw = Math.atan2(p.tx, p.tz);
    const sArch = 1.05 + (i % 3) * 0.14;
    mtx.compose(posV.set(p.x, p.y - 0.6, p.z), quat.setFromEuler(eul.set(0, yaw, 0)), scl.set(sArch, sArch, sArch));
    archInst.setMatrixAt(i, mtx);
  });
  archInst.instanceMatrix.needsUpdate = true;
  archInst.visible = false;
  group.add(archInst);

  // 7. Skulptierte Saguaro-Kakteen (InstancedMesh, null Kegel-Baeume!)
  const saguaroGeo = trackGeo(makeSaguaroGeometry());
  const saguaroMat = trackMat(pbrMaterial(assets.grass, { color: 0x5c6a3e, roughness: 0.92, metalness: 0.0 }));
  const saguaroMats: THREE.Matrix4[] = [];
  for (let k = 0; k < 600 && saguaroMats.length < 52; k++) {
    const x = (hash2(k, 1, 207) * 2 - 1) * (WORLD_HALF - 16);
    const z = (hash2(k, 2, 207) * 2 - 1) * (WORLD_HALF - 16);
    const { d } = roadIndex.nearest(x, z);
    if (d < ROAD_HALF_W + 4.0 || d > 95) continue;
    const y = heightAt(x, z) - 0.18;
    const sc = 0.72 + hash2(k, 3, 207) * 0.65;
    saguaroMats.push(mtx.compose(posV.set(x, y, z), quat.setFromEuler(eul.set(0, hash2(k, 4, 207) * Math.PI * 2, (hash2(k, 5, 207) - 0.5) * 0.08)), scl.set(sc, sc * (0.9 + hash2(k, 6, 207) * 0.35), sc)).clone());
  }
  const saguaroInst = new THREE.InstancedMesh(saguaroGeo, saguaroMat, saguaroMats.length);
  saguaroInst.name = "Desert_SaguaroCacti";
  saguaroInst.castShadow = false;
  saguaroInst.receiveShadow = true;
  saguaroMats.forEach((m, i) => saguaroInst.setMatrixAt(i, m));
  saguaroInst.instanceMatrix.needsUpdate = true;
  group.add(saguaroInst);

  // 7b. Prozedurale verzweigte Joshua-Trees (TreeGen-Muster, InstancedMesh, 1 DC)
  const joshuaGeo = trackGeo(makeJoshuaTreeGeometry());
  const joshuaMat = trackMat(pbrMaterial(assets.grass, { color: 0x625a3c, roughness: 0.90, metalness: 0.0 }));
  const joshuaMats: THREE.Matrix4[] = [];
  for (let k = 0; k < 280 && joshuaMats.length < 34; k++) {
    const x = (hash2(k, 1, 241) * 2 - 1) * (WORLD_HALF - 18);
    const z = (hash2(k, 2, 241) * 2 - 1) * (WORLD_HALF - 18);
    const { d } = roadIndex.nearest(x, z);
    if (d < ROAD_HALF_W + 6.5 || d > 90) continue;
    const y = heightAt(x, z) - 0.15;
    const sc = 0.78 + hash2(k, 3, 241) * 0.55;
    joshuaMats.push(mtx.compose(posV.set(x, y, z), quat.setFromEuler(eul.set(0, hash2(k, 4, 241) * Math.PI * 2, 0)), scl.set(sc, sc, sc)).clone());
  }
  const joshuaInst = new THREE.InstancedMesh(joshuaGeo, joshuaMat, joshuaMats.length);
  joshuaInst.name = "Desert_JoshuaTrees";
  joshuaInst.castShadow = false;
  joshuaMats.forEach((m, i) => joshuaInst.setMatrixAt(i, m));
  joshuaInst.instanceMatrix.needsUpdate = true;
  group.add(joshuaInst);

  // 7c. Verzweigte windanimierte Wuesten-Grasbueschel mit Fahrzeug-Biegung (Grassworks-Muster, 1 DC)
  const tuftGeo = trackGeo(makeBranchedDesertTuft());
  const tuftMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xb79958,
    roughness: 0.88,
    metalness: 0.0,
    side: THREE.DoubleSide,
  }));
  tuftMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = grassUniforms.uTime;
    shader.uniforms.uCar = grassUniforms.uCar;
    shader.uniforms.uWind = grassUniforms.uWind;
    shader.vertexShader = "uniform float uTime;\nuniform vec3 uCar;\nuniform float uWind;\n" + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      vec4 instW = instanceMatrix * vec4(transformed, 1.0);
      float stiff = uv.y * uv.y;
      float gust = sin(uTime * 2.2 + instW.x * 0.22 + instW.z * 0.16) * 0.20 * uWind;
      transformed.x += gust * stiff;
      vec2 away = instW.xz - uCar.xz;
      float dist = length(away);
      float push = smoothstep(3.6, 0.8, dist) * stiff * 0.65;
      transformed.xz += normalize(away + vec2(0.001)) * push;`,
    );
  };
  const tuftMats: THREE.Matrix4[] = [];
  for (let k = 0; k < 560 && tuftMats.length < 220; k++) {
    const x = (hash2(k, 1, 277) * 2 - 1) * (WORLD_HALF - 16);
    const z = (hash2(k, 2, 277) * 2 - 1) * (WORLD_HALF - 16);
    const { d } = roadIndex.nearest(x, z);
    if (d < ROAD_HALF_W + 2.2 || d > 32) continue;
    const y = heightAt(x, z) - 0.05;
    const sc = 0.72 + hash2(k, 3, 277) * 0.75;
    tuftMats.push(mtx.compose(posV.set(x, y, z), quat.setFromEuler(eul.set(0, hash2(k, 4, 277) * Math.PI * 2, 0)), scl.set(sc, sc, sc)).clone());
  }
  const tuftInst = new THREE.InstancedMesh(tuftGeo, tuftMat, tuftMats.length);
  tuftInst.name = "Desert_BranchedScrubTufts";
  tuftMats.forEach((m, i) => tuftInst.setMatrixAt(i, m));
  tuftInst.instanceMatrix.needsUpdate = true;
  group.add(tuftInst);

  // 8. Red-Rock-Felsbloecke & Geroell (InstancedMesh)
  const boulderGeo = trackGeo(makeBoulderGeometry());
  const boulderMats: THREE.Matrix4[] = [];
  for (let k = 0; k < 520 && boulderMats.length < 78; k++) {
    const x = (hash2(k, 1, 311) * 2 - 1) * (WORLD_HALF - 14);
    const z = (hash2(k, 2, 311) * 2 - 1) * (WORLD_HALF - 14);
    const { d } = roadIndex.nearest(x, z);
    if (d < ROAD_HALF_W + 2.6) continue;
    const y = heightAt(x, z) - 0.25;
    const sx = 0.7 + hash2(k, 3, 311) * 2.1;
    const sy = 0.5 + hash2(k, 4, 311) * 1.4;
    const sz = 0.7 + hash2(k, 5, 311) * 2.1;
    boulderMats.push(mtx.compose(posV.set(x, y, z), quat.setFromEuler(eul.set(hash2(k, 6, 311) * 0.4, hash2(k, 7, 311) * Math.PI * 2, 0)), scl.set(sx, sy, sz)).clone());
  }
  const boulderInst = new THREE.InstancedMesh(boulderGeo, redRockMat, boulderMats.length);
  boulderInst.name = "Desert_RedRockBoulders";
  boulderInst.castShadow = false;
  boulderInst.receiveShadow = true;
  boulderMats.forEach((m, i) => boulderInst.setMatrixAt(i, m));
  boulderInst.instanceMatrix.needsUpdate = true;
  group.add(boulderInst);

  // 9. Verwitterte Holz- & Stahl-Leitplanken in Kurven (InstancedMesh)
  const railPostGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.92, 0.14));
  const railBeamGeo = trackGeo(new THREE.BoxGeometry(0.10, 0.22, 3.6));
  const woodMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x6f5138, roughness: 0.88, metalness: 0.04 }));
  const steelMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x8e867c, roughness: 0.55, metalness: 0.65 }));
  const postList: THREE.Matrix4[] = [];
  const beamList: THREE.Matrix4[] = [];
  for (let i = 0; i < nRoad; i += 4) {
    const p = road[i];
    if (Math.abs(p.curv) < 0.011) continue;
    const side = p.curv > 0 ? -1 : 1;
    const ox = p.x + p.nx * side * (hw + 0.72);
    const oz = p.z + p.nz * side * (hw + 0.72);
    const yaw = Math.atan2(p.tx, p.tz);
    postList.push(mtx.compose(posV.set(ox, p.y + 0.42, oz), quat.setFromEuler(eul.set(0, yaw, 0)), scl.set(1, 1, 1)).clone());
    beamList.push(mtx.compose(posV.set(ox, p.y + 0.66, oz), quat.setFromEuler(eul.set(0, yaw, 0)), scl.set(1, 1, 1)).clone());
  }
  if (postList.length > 0) {
    const postInst = new THREE.InstancedMesh(railPostGeo, woodMat, postList.length);
    postInst.name = "Desert_GuardrailPosts";
    const beamInst = new THREE.InstancedMesh(railBeamGeo, steelMat, beamList.length);
    beamInst.name = "Desert_GuardrailBeams";
    postList.forEach((m, i) => postInst.setMatrixAt(i, m));
    beamList.forEach((m, i) => beamInst.setMatrixAt(i, m));
    postInst.instanceMatrix.needsUpdate = true;
    beamInst.instanceMatrix.needsUpdate = true;
    group.add(postInst, beamInst);
  }

  // 10. Solar-Wuesten-Begrenzungslampen entlang der Pass-Strasse (InstancedMesh)
  const lampPositions: THREE.Vector3[] = [];
  const lampPoleGeo = trackGeo(new THREE.CylinderGeometry(0.05, 0.07, 4.2, 6));
  const lampHeadGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.12, 0.22));
  const lampGlowGeo = trackGeo(new THREE.PlaneGeometry(1.1, 1.1));
  const lampPoleMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x5c4f45, roughness: 0.7, metalness: 0.5 }));
  const lampHeadMaterial = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffd29a,
    emissive: 0xffa64a,
    emissiveIntensity: 0.42,
    roughness: 0.35,
    metalness: 0.1,
  }));
  const glowTex = makeSoftGlowTex();
  loadedTextures.push(glowTex);
  const lampGlowMat = trackMat(new THREE.MeshBasicMaterial({
    map: glowTex,
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));

  const lampCount = 40;
  const lampPoleInst = new THREE.InstancedMesh(lampPoleGeo, lampPoleMat, lampCount);
  const lampHeadInst = new THREE.InstancedMesh(lampHeadGeo, lampHeadMaterial, lampCount);
  const lampGlows = new THREE.InstancedMesh(lampGlowGeo, lampGlowMat, lampCount);
  lampPoleInst.name = "Desert_LampPoles";
  lampHeadInst.name = "Desert_LampHeads";
  lampGlows.name = "Desert_LampGlows";

  for (let k = 0; k < lampCount; k++) {
    const idx = Math.floor((k / lampCount) * nRoad) % nRoad;
    const p = road[idx];
    const side = k % 2 === 0 ? 1 : -1;
    const lx = p.x + p.nx * side * (hw + 1.35);
    const lz = p.z + p.nz * side * (hw + 1.35);
    const ly = p.y;
    const yaw = Math.atan2(p.tx, p.tz);
    lampPositions.push(new THREE.Vector3(lx, ly + 4.1, lz));
    lampPoleInst.setMatrixAt(k, mtx.compose(posV.set(lx, ly + 2.1, lz), quat.setFromEuler(eul.set(0, yaw, 0)), scl.set(1, 1, 1)));
    lampHeadInst.setMatrixAt(k, mtx.compose(posV.set(lx - p.nx * side * 0.25, ly + 4.18, lz - p.nz * side * 0.25), quat.setFromEuler(eul.set(0, yaw, 0)), scl.set(1, 1, 1)));
    lampGlows.setMatrixAt(k, mtx.compose(posV.set(lx - p.nx * side * 0.25, ly + 4.05, lz - p.nz * side * 0.25), quat.setFromEuler(eul.set(0, yaw, 0)), scl.set(1, 1, 1)));
  }
  lampPoleInst.instanceMatrix.needsUpdate = true;
  lampHeadInst.instanceMatrix.needsUpdate = true;
  lampGlows.instanceMatrix.needsUpdate = true;
  group.add(lampPoleInst, lampHeadInst, lampGlows);

  // 11. Feiner Wuestenstaub / Hitzeflimmer-Partikel (1 Draw Call)
  const dustCount = 320;
  const dustPos = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustPos[i * 3] = (hash2(i, 1, 701) - 0.5) * 84;
    dustPos[i * 3 + 1] = 0.4 + hash2(i, 2, 701) * 10;
    dustPos[i * 3 + 2] = (hash2(i, 3, 701) - 0.5) * 84;
  }
  const dustGeo = trackGeo(new THREE.BufferGeometry());
  dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3));
  const dustMat = trackMat(new THREE.PointsMaterial({
    color: 0xf4c890,
    size: 0.34,
    map: createSoftCircleSpriteTexture(),
    transparent: true,
    alphaTest: 0.01,
    opacity: 0.36,
    depthWrite: false,
  }));
  const dustPoints = new THREE.Points(dustGeo, dustMat);
  dustPoints.name = "Desert_HeatDust";
  dustPoints.frustumCulled = false;
  group.add(dustPoints);

  // Spawns
  const pickSpawn = (frac: number) => {
    const p = road[Math.floor(frac * nRoad) % nRoad];
    return { pos: new THREE.Vector3(p.x, p.y, p.z), h: Math.atan2(p.tx, p.tz) };
  };
  const sp1 = pickSpawn(0.06);
  const sp2 = pickSpawn(0.38);
  let highIdx = 0;
  for (let i = 0; i < nRoad; i++) if (road[i].y > road[highIdx].y) highIdx = i;
  const sp3 = { pos: new THREE.Vector3(road[highIdx].x, road[highIdx].y, road[highIdx].z), h: Math.atan2(road[highIdx].tx, road[highIdx].tz) };

  const update = (dt: number, carPos: THREE.Vector3) => {
    grassUniforms.uTime.value += dt;
    grassUniforms.uCar.value.copy(carPos);
    sky.uniforms.uTime.value += dt;
    sky.mesh.position.copy(carPos);
    dustPoints.position.set(carPos.x, carPos.y, carPos.z);
    for (let i = 0; i < dustCount; i++) {
      dustPos[i * 3] += dt * (1.2 + (i % 5) * 0.22);
      if (dustPos[i * 3] > 42) dustPos[i * 3] = -42;
    }
    (dustGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
  };

  let biomeEnvTex: THREE.Texture | null = null;
  const applyBiomeEnvironment = async (renderer: THREE.WebGLRenderer, scene: THREE.Scene): Promise<THREE.Texture | null> => {
    try {
      const hdr = await new HDRLoader().loadAsync(hdriUrl);
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new THREE.PMREMGenerator(renderer);
      const env = pmrem.fromEquirectangular(hdr).texture;
      hdr.dispose();
      pmrem.dispose();
      biomeEnvTex = env;
      scene.environment = env;
      scene.fog = new THREE.FogExp2(0xe8b98c, 0.0021); // ADAS-232 warmer gold-pfirsich Horizont-Dunst
      return env;
    } catch {
      return null;
    }
  };

  const dispose = () => {
    disposableGeos.forEach((g) => g.dispose());
    disposableMats.forEach((m) => m.dispose());
    loadedTextures.forEach((t) => t.dispose());
    if (biomeEnvTex) biomeEnvTex.dispose();
  };

  stats.mesas = mesaMats.length;
  stats.arches = archFracs.length;
  stats.saguaros = saguaroMats.length;
  stats.joshuaTrees = joshuaMats.length;
  stats.scrubTufts = tuftMats.length;
  stats.boulders = boulderMats.length;
  stats.guardrails = postList.length;
  stats.lamps = lampCount;

  // ADAS-232 Felix-Push: vorgefertigte Poly-Haven-CC0-Felsen + NVIDIA-SimReady-Props (CC-BY-4.0), instanziiert.
  if (typeof window !== "undefined") {
    const propBase = import.meta.env.BASE_URL ?? "/";
    const propLoader = new GLTFLoader();
    type PropSpot = { x: number; z: number; rot: number; s: number };
    const placeFelixProp = (file: string, spots: PropSpot[], name: string, targetHeight: number, tint?: number) => {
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
          if (phys.isMeshStandardMaterial) {
            phys.roughness = Math.max(phys.roughness, 0.78);
            if (tint !== undefined) phys.color.multiply(new THREE.Color(tint));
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
            pv.set(sp.x, heightAt(sp.x, sp.z) - 0.12, sp.z);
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
    const rockA: PropSpot[] = [];
    const rockB: PropSpot[] = [];
    const cones: PropSpot[] = [];
    const barrels: PropSpot[] = [];
    const crates: PropSpot[] = [];
    const nR = road.length;
    const startIdx = Math.floor(0.06 * nR) % nR;
    for (let k = 0; k < 2; k++) {
      const r = road[(startIdx + [3, 9, 16, 24, 33, 43, 54, 66][k]) % nR];
      const side = k % 2 === 0 ? 1 : -1;
      const lat = ROAD_HALF_W + 5.2 + (k % 3) * 1.7;
      const spot = { x: r.x + r.nx * side * lat, z: r.z + r.nz * side * lat, rot: Math.atan2(r.tx, r.tz) + k * 0.7, s: 1.0 + (k % 3) * 0.25 };
      if (k % 2 === 0) rockA.push(spot); else rockB.push(spot);
    }
    for (let k = 0; k < 1; k++) {
      const r = road[(startIdx + 2 + k * 3) % nR];
      const side = k % 2 === 0 ? 1 : -1;
      const lat = ROAD_HALF_W + 2.3;
      cones.push({ x: r.x + r.nx * side * lat, z: r.z + r.nz * side * lat, rot: Math.atan2(r.tx, r.tz), s: 1 });
      if (k === 0) barrels.push({ x: r.x - r.nx * side * (ROAD_HALF_W + 3.2), z: r.z - r.nz * side * (ROAD_HALF_W + 3.2), rot: Math.atan2(r.tx, r.tz) + 0.3, s: 1 });
    }
    if (true) {
      for (let k = 0; k < 1; k++) {
        const r = road[(startIdx + 1 + k * 2) % nR];
        const lat = ROAD_HALF_W + 4.6;
        crates.push({ x: r.x + r.nx * lat, z: r.z + r.nz * lat, rot: Math.atan2(r.tx, r.tz) + 0.2 + k * 0.5, s: 1 });
      }
    }
    placeFelixProp("ph_rock_07_cc0.glb", rockA, "Desert" + "Rock07", 1.9, 0xffe2c4);
    placeFelixProp("ph_rock_09_cc0.glb", rockB, "Desert" + "Rock09", 2.3, 0xffe2c4);
    placeFelixProp("simready_cone.glb", cones, "Desert" + "Cone", 0.72);
    placeFelixProp("simready_barrel.glb", barrels, "Desert" + "Barrel", 0.95);
    placeFelixProp("simready_crate.glb", crates, "Desert" + "Crate", 0.8);
  }

  return {
    group,
    road,
    roadLength,
    heightAt,
    roadDistance,
    surfaceAt,
    spawn: {
      landstrasse: sp1.pos,
      doerfli: sp2.pos,
      aussicht: sp3.pos,
      heading: { landstrasse: sp1.h, doerfli: sp2.h, aussicht: sp3.h },
    },
    villageCenter: sp2.pos.clone(),
    lampPositions,
    wetUniforms,
    windowGlowMaterials: [],
    lampHeadMaterial,
    lampGlows,
    grassUniforms,
    update,
    stats,
    hdriUrl,
    skyDome: sky.mesh,
    applyBiomeEnvironment,
    dispose,
  };
}
