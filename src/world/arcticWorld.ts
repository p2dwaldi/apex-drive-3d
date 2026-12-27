import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { createSoftCircleSpriteTexture } from "../render/softSprite";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { LoadedAssets, PBRSet, fbm, hash2 } from "./assets";
import { RoadSample, WorldRefs, ROAD_HALF_W, WORLD_HALF } from "./swissWorld";

export interface ArcticWorldRefs extends WorldRefs {
  hdriUrl: string;
  skyDome: THREE.Mesh;
  applyBiomeEnvironment: (renderer: THREE.WebGLRenderer, scene: THREE.Scene) => Promise<THREE.Texture | null>;
  dispose: () => void;
}

/** Hochalpiner Gletscher-Eispass, Schneewaende & Polarlicht-Himmel */
const ARCTIC_LOOP: [number, number][] = [
  [-22, 150], [56, 142], [124, 102], [150, 34], [128, -32], [146, -94], [104, -142],
  [36, -150], [-26, -124], [-92, -148], [-144, -104], [-152, -30], [-122, 34], [-146, 98], [-94, 142],
];

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function setUV2(g: THREE.BufferGeometry): void {
  const uv = g.getAttribute("uv");
  if (uv) g.setAttribute("uv2", new THREE.BufferAttribute(new Float32Array(uv.array), 2));
}

function buildArcticRoad(): { samples: RoadSample[]; length: number } {
  const curve = new THREE.CatmullRomCurve3(
    ARCTIC_LOOP.map(([x, z]) => new THREE.Vector3(x, 0, z)),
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
    // Geschwungener Gletscherpass mit dramatischen Hoehenwechseln
    samples[i].y =
      5.4 * Math.sin(t * Math.PI * 2 + 0.8) +
      2.4 * Math.cos(t * Math.PI * 4 + 0.2) +
      1.1 * Math.sin(t * Math.PI * 6 + 1.5) +
      7.0;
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
      () => { /* Fallback aus LoadedAssets bleibt aktiv */ },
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
    roughness: 0.85,
    metalness: 0.02,
    ...extra,
  });
}

/** Zerkluefteter 3D-Gletscher-Eis-Serac (kristallines Prisma, null Kegel-Baeume!) */
function makeIceSeracGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const specs: [number, number, number, number, number, number][] = [
    // [rTop, rBot, h, ox, oz, tiltZ]
    [0.55, 1.85, 7.8, 0, 0, 0.06],
    [0.35, 1.15, 5.2, 1.25, 0.45, -0.18],
    [0.42, 1.20, 4.4, -1.10, -0.55, 0.22],
  ];
  for (let s = 0; s < specs.length; s++) {
    const [rt, rb, h, ox, oz, tz] = specs[s];
    const g = new THREE.CylinderGeometry(rt, rb, h, 6, 3, false);
    const pos = g.getAttribute("position");
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const facet = 0.78 + 0.36 * hash2(Math.round(vx * 7) + s * 13, Math.round(vz * 7), Math.round(vy * 3) + 17);
      const shear = (vy + h * 0.5) * tz;
      pos.setXYZ(i, vx * facet + shear + ox, vy + h * 0.5, vz * facet + oz);
    }
    g.computeVertexNormals();
    parts.push(g);
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  setUV2(merged);
  return merged;
}

/** Verschneiter Gletscher-Felsblock */
function makeGlacierRockGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1.0, 1);
  const pos = g.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = 0.74 + 0.38 * hash2(Math.round(x * 11), Math.round(z * 11), Math.round(y * 7) + 83);
    pos.setXYZ(i, x * n * 1.2, y * n * 0.85, z * n * 1.1);
  }
  g.computeVertexNormals();
  setUV2(g);
  return g;
}

/** Prozedurale sub-arktische verzweigte Winter-Birke (TreeGen-Muster, null Kegel-Baeume!) */
function makeFrostBirchGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.18, 1.5, 0.08),
    new THREE.Vector3(-0.08, 3.1, 0.14),
    new THREE.Vector3(0.12, 4.6, -0.06),
  ]);
  parts.push(new THREE.TubeGeometry(trunkCurve, 7, 0.14, 5, false));

  const branches: [THREE.Vector3, THREE.Vector3, THREE.Vector3][] = [
    [new THREE.Vector3(0.10, 1.8, 0.09), new THREE.Vector3(0.85, 2.6, 0.45), new THREE.Vector3(1.35, 3.4, 0.72)],
    [new THREE.Vector3(-0.04, 2.4, 0.12), new THREE.Vector3(-0.92, 3.2, -0.35), new THREE.Vector3(-1.45, 4.0, -0.68)],
    [new THREE.Vector3(0.05, 3.1, 0.08), new THREE.Vector3(0.55, 3.9, -0.75), new THREE.Vector3(0.95, 4.7, -1.15)],
    [new THREE.Vector3(0.08, 3.5, 0.02), new THREE.Vector3(-0.52, 4.3, 0.68), new THREE.Vector3(-0.88, 5.0, 1.02)],
  ];
  for (const [p0, p1, p2] of branches) {
    const bc = new THREE.CatmullRomCurve3([p0, p1, p2]);
    parts.push(new THREE.TubeGeometry(bc, 5, 0.065, 4, false));
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
  setUV2(merged);
  return merged;
}

/** Verzweigte arktische Tundra-Grasbueschel (Grassworks-Muster: Zentralhalm + 3 Seitentriebe) */
function makeBranchedTundraTuft(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const blades: [number, number, number, number][] = [
    [0, 0.62, 0.08, 0.0],
    [1.1, 0.50, 0.07, 0.34],
    [2.7, 0.46, 0.07, 0.38],
    [4.4, 0.52, 0.07, 0.32],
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

function makeWarmLanternTex(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 1, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,210,128,0.95)");
  grad.addColorStop(0.38, "rgba(255,154,68,0.45)");
  grad.addColorStop(1, "rgba(255,110,30,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Hybrid Ray-Marched Gletscher-Fernhorizont + Polar-Nachthimmel (1 Draw Call!) */
function makeArcticHybridSkyDome(): { mesh: THREE.Mesh; uniforms: { uTime: { value: number } } } {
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
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }
      float fbm2(vec2 p) {
        float s = 0.0; float a = 0.5;
        for (int i = 0; i < 4; i++) { s += a * vnoise(p); p *= 2.05; a *= 0.5; }
        return s;
      }
      // Ray-Marched Gletscher-Gipfelketten fuer den Fernbereich (> 220m)
      float glacierPeakH(vec2 p) {
        float r = abs(fbm2(p * 0.0022) - 0.5) * 2.0;
        float ridge = pow(1.0 - r, 1.8) * 145.0;
        return ridge + fbm2(p * 0.0065) * 32.0 - 18.0;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        // Tiefer Polar-Nachthimmel mit arktischem Horizont-Schimmer
        vec3 horizon = vec3(0.09, 0.17, 0.28);
        vec3 midNight = vec3(0.03, 0.07, 0.16);
        vec3 zenith = vec3(0.01, 0.02, 0.07);
        vec3 col = mix(horizon, midNight, smoothstep(0.0, 0.32, h));
        col = mix(col, zenith, smoothstep(0.28, 0.85, h));

        // Feine Sterne am Polarnacht-Himmel
        if (d.y > 0.04) {
          vec2 sg = floor(vec2(atan(d.z, d.x) * 110.0, asin(d.y) * 110.0));
          float st = hash21(sg);
          if (st > 0.992) {
            float twinkle = 0.65 + 0.35 * sin(uTime * 2.2 + st * 90.0);
            col += vec3(0.82, 0.90, 1.0) * smoothstep(0.04, 0.25, d.y) * twinkle * 0.75;
          }
        }

        // Sanftes Hintergrund-Polarlicht-Leuchten am Himmel
        float aBand = sin(d.x * 5.0 + uTime * 0.28) * 0.14 + cos(d.z * 4.0 - uTime * 0.22) * 0.10;
        float aMask = exp(-pow((d.y - 0.34 - aBand) * 6.5, 2.0)) * smoothstep(0.06, 0.26, d.y);
        float curtain = 0.55 + 0.45 * sin(d.x * 19.0 + d.z * 11.0 + uTime * 0.65);
        vec3 auroraCol = mix(vec3(0.12, 0.92, 0.58), vec3(0.52, 0.30, 0.96), smoothstep(0.18, 0.58, d.y));
        col += auroraCol * aMask * curtain * 0.62;

        // Hybrid Ray-Marched Fernhorizont-Gletschergipfel (nahtlos ueber 3D-Terrain)
        if (d.y > -0.06 && d.y < 0.26) {
          float t = 280.0;
          bool hit = false;
          vec3 hp = vec3(0.0);
          for (int i = 0; i < 18; i++) {
            vec3 p = vec3(0.0, 12.0, 0.0) + d * t;
            float gh = glacierPeakH(p.xz);
            if (p.y < gh) { hit = true; hp = p; break; }
            t += 48.0;
          }
          if (hit) {
            float e = 12.0;
            float hL = glacierPeakH(hp.xz - vec2(e, 0.0));
            float hR = glacierPeakH(hp.xz + vec2(e, 0.0));
            float hD = glacierPeakH(hp.xz - vec2(0.0, e));
            float hU = glacierPeakH(hp.xz + vec2(0.0, e));
            vec3 n = normalize(vec3(hL - hR, 2.0 * e, hD - hU));
            vec3 moonDir = normalize(vec3(-0.45, 0.58, 0.68));
            float diff = max(dot(n, moonDir), 0.0);
            vec3 peakCol = mix(vec3(0.10, 0.16, 0.25), vec3(0.46, 0.62, 0.78), diff);
            peakCol += vec3(0.06, 0.24, 0.22) * max(n.y, 0.0);
            float fogF = smoothstep(280.0, 1150.0, t);
            col = mix(peakCol, horizon, fogF * 0.82);
          }
        }
        if (d.y <= -0.06) col = mix(horizon * 0.6, vec3(0.03, 0.06, 0.11), clamp((-d.y - 0.06) * 4.0, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "Arctic_HybridSkyDome";
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

/** 3D-Polarlicht-Vorhaenge (animierte wellende Aurora-Baender hoch am Nachthimmel, 1 Draw Call) */
function makeAuroraRibbons(): { mesh: THREE.Mesh; uniforms: { uTime: { value: number } } } {
  const uniforms = { uTime: { value: 0 } };
  const parts: THREE.BufferGeometry[] = [];
  const ribbonSpecs = [
    { radius: 420, yBase: 145, height: 85, arcStart: -1.4, arcEnd: 1.5, phase: 0.0 },
    { radius: 520, yBase: 175, height: 95, arcStart: -0.6, arcEnd: 2.3, phase: 2.1 },
    { radius: 470, yBase: 158, height: 78, arcStart: 1.8, arcEnd: 4.5, phase: 4.2 },
  ];
  const segU = 36;
  for (const r of ribbonSpecs) {
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= segU; i++) {
      const u = i / segU;
      const ang = r.arcStart + (r.arcEnd - r.arcStart) * u;
      const waveR = r.radius + Math.sin(u * Math.PI * 3.0 + r.phase) * 45.0;
      const x = Math.cos(ang) * waveR;
      const z = Math.sin(ang) * waveR;
      pos.push(x, r.yBase, z, x * 1.06, r.yBase + r.height, z * 1.06);
      uv.push(u, 0, u, 1);
      if (i < segU) {
        const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    parts.push(g);
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
    vertexShader: `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        float sway = sin(uv.x * 14.0 + uTime * 0.55) * 14.0 * uv.y;
        p.x += sway;
        p.z += cos(uv.x * 11.0 - uTime * 0.42) * 12.0 * uv.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float edgeX = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);
        float edgeY = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.25, vUv.y);
        float rays = 0.5 + 0.5 * sin(vUv.x * 46.0 + uTime * 0.9 + sin(vUv.x * 13.0 - uTime * 0.4) * 2.4);
        float pulse = 0.72 + 0.28 * sin(uTime * 0.45 + vUv.x * 8.0);
        vec3 green = vec3(0.08, 0.95, 0.55);
        vec3 cyan = vec3(0.12, 0.78, 0.95);
        vec3 violet = vec3(0.56, 0.22, 0.92);
        vec3 col = mix(green, cyan, smoothstep(0.15, 0.55, vUv.y));
        col = mix(col, violet, smoothstep(0.55, 0.95, vUv.y));
        float alpha = edgeX * edgeY * (0.28 + 0.72 * rays) * pulse * 0.42;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  const mesh = new THREE.Mesh(merged, mat);
  mesh.name = "Arctic_AuroraRibbons";
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

/** Wobble-FX Kristall-Gletscher-Eis-Material (Oberflaechen-Risse, tiefe Blau-Absorption, null verbotene Glaspasse!) */
function makeCrystallineIceMaterial(fallback: PBRSet): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0x72c6f0,
    normalMap: fallback.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    aoMap: fallback.aoMap,
    aoMapIntensity: 0.6,
    roughness: 0.16,
    metalness: 0.18,
    envMapIntensity: 1.75,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      "#include <common>",
      "#include <common>\nvarying vec3 vIceWorldPos;",
    );
    shader.vertexShader = shader.vertexShader.replace(
      "#include <worldpos_vertex>",
      "#include <worldpos_vertex>\nvIceWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;",
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <common>",
      "#include <common>\nvarying vec3 vIceWorldPos;",
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <color_fragment>",
      `#include <color_fragment>
      // Wobble-FX Ice Preset: Surface Caustics (interne Eis-Risse) + tiefe Gletscherblau-Absorption
      float crackA = abs(sin(vIceWorldPos.x * 1.45 + vIceWorldPos.y * 0.95) * cos(vIceWorldPos.z * 1.35 - vIceWorldPos.y * 0.7));
      float crackLine = smoothstep(0.08, 0.0, crackA);
      float depthTint = clamp((vIceWorldPos.y - 4.0) * 0.06, 0.0, 1.0);
      vec3 deepGlacier = vec3(0.09, 0.34, 0.62);
      vec3 frostTip = vec3(0.76, 0.92, 1.0);
      diffuseColor.rgb = mix(deepGlacier, frostTip, depthTint * 0.65 + 0.2);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.98, 1.0), crackLine * 0.55);`,
    );
  };
  return mat;
}

export function buildArcticWorld(assets: LoadedAssets): ArcticWorldRefs {
  const base = import.meta.env.BASE_URL ?? "/";
  const biomeBase = `${base}textures/biomes/arctic/`;
  const hdriUrl = `${biomeBase}sky_arctic.hdr`;

  const group = new THREE.Group();
  group.name = "ArcticWorld";
  const stats: Record<string, number> = {};
  const loadedTextures: THREE.Texture[] = [];
  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => { disposableGeos.push(g); return g; };
  const trackMat = <T extends THREE.Material>(m: T): T => { disposableMats.push(m); return m; };

  const { samples: road, length: roadLength } = buildArcticRoad();
  const roadIndex = new RoadIndex(road);
  const roadDistance = (x: number, z: number) => roadIndex.nearest(x, z);

  // Stetiges 3D-Gletscher-Terrain mit steilen Schneewaenden entlang des Passes
  const rawArcticHeight = (x: number, z: number): number => {
    const u = (x + WORLD_HALF) / (WORLD_HALF * 2);
    const v = (z + WORLD_HALF) / (WORLD_HALF * 2);
    const baseSnow = fbm(u * 5, v * 5, 5, 3, 19) * 20.0 + fbm(u * 12, v * 12, 12, 2, 73) * 3.8;
    const r = Math.hypot(x, z);
    const outerGlacier = smoothstep(145, 206, r) * 38.0;
    const centerPeak = (1.0 - smoothstep(12, 85, r)) * 26.0;
    return baseSnow + outerGlacier + centerPeak - 2.0;
  };

  const heightAt = (x: number, z: number): number => {
    const { d, idx } = roadIndex.nearest(x, z);
    const p = road[idx];
    if (d <= ROAD_HALF_W + 1.0) return p.y;
    // Steile geraeumte Schneewand direkt neben der Fahrbahn (d = 5.75..9.5m)
    const snowWall = smoothstep(ROAD_HALF_W + 1.0, ROAD_HALF_W + 4.0, d) * (1.0 - smoothstep(ROAD_HALF_W + 6.5, ROAD_HALF_W + 14.0, d)) * 2.6;
    const blend = smoothstep(ROAD_HALF_W + 1.0, ROAD_HALF_W + 12.0, d);
    return p.y * (1 - blend) + rawArcticHeight(x, z) * blend + snowWall;
  };

  const surfaceAt = (x: number, z: number): "asphalt" | "cobble" | "grass" => {
    const { d } = roadIndex.nearest(x, z);
    if (d <= ROAD_HALF_W + 0.5) return "asphalt";
    if (d <= ROAD_HALF_W + 2.0) return "cobble";
    return "grass";
  };

  const wetUniforms = { uWetness: { value: 0.48 } };
  const grassUniforms = { uTime: { value: 0 }, uCar: { value: new THREE.Vector3() }, uWind: { value: 0.65 } };

  // 1. Hybrid Ray-Marched Gletscher-Fernhorizont & Polar-Nachthimmel (1 DC) + 3D-Aurora-Vorhaenge (1 DC)
  const sky = makeArcticHybridSkyDome();
  trackGeo(sky.mesh.geometry);
  trackMat(sky.mesh.material as THREE.Material);
  group.add(sky.mesh);

  const aurora = makeAuroraRibbons();
  trackGeo(aurora.mesh.geometry);
  trackMat(aurora.mesh.material as THREE.Material);
  group.add(aurora.mesh);

  // 2. Stetiges 3D-Schnee- & Gletscher-Terrain (104x104 = 21,632 Tris)
  const seg = 104;
  const terrGeo = trackGeo(new THREE.PlaneGeometry(WORLD_HALF * 2, WORLD_HALF * 2, seg, seg));
  terrGeo.rotateX(-Math.PI / 2);
  const tPos = terrGeo.getAttribute("position");
  const tUv = terrGeo.getAttribute("uv");
  const tCol = new Float32Array(tPos.count * 3);
  const cSnow = new THREE.Color(0xc9d5e2); // ADAS-232 Schnee-Albedo <= 0.84 Helligkeit
  const cBlueShadow = new THREE.Color(0x8ea4be); // kuehles Schieferblau in Schneeschatten
  const cIceRock = new THREE.Color(0x4b5c70);
  const tmpC = new THREE.Color();

  for (let i = 0; i < tPos.count; i++) {
    const x = tPos.getX(i);
    const z = tPos.getZ(i);
    const { d: rd } = roadIndex.nearest(x, z);
    const dep = rd < ROAD_HALF_W + 1.8 ? 0.40 * (1 - smoothstep(ROAD_HALF_W + 0.2, ROAD_HALF_W + 1.8, rd)) : 0;
    const y = heightAt(x, z) - dep;
    tPos.setY(i, y);
    tUv.setXY(i, (x + WORLD_HALF) / 20, (z + WORLD_HALF) / 20);
    tmpC.copy(cSnow).lerp(cBlueShadow, smoothstep(5.0, 22.0, y) * 0.55);
    tmpC.lerp(cIceRock, smoothstep(26.0, 44.0, y) * 0.72);
    tCol[i * 3] = tmpC.r;
    tCol[i * 3 + 1] = tmpC.g;
    tCol[i * 3 + 2] = tmpC.b;
  }
  terrGeo.setAttribute("color", new THREE.BufferAttribute(tCol, 3));
  terrGeo.computeVertexNormals();
  setUV2(terrGeo);

  const snowMat = trackMat(pbrMaterial(assets.plaster, { vertexColors: true, roughness: 0.86, metalness: 0.0 }));
  snowMat.normalScale.set(0.18, 0.18);
  applyPbrToMaterial(snowMat, biomeBase, "snow", 14, 14, loadedTextures);
  // Dual-scale rotated world-space fBM UV-breakup (eliminates herringbone snow tiling!)
  snowMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vSnowWorld;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvSnowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vSnowWorld;
        float sHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float sNoise(vec2 p){
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(sHash(i), sHash(i + vec2(1.0, 0.0)), f.x), mix(sHash(i + vec2(0.0, 1.0)), sHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }`,
      )
      .replace(
        "#include <map_fragment>",
        `#ifdef USE_MAP
          vec2 rotUv = mat2(0.7986, -0.6018, 0.6018, 0.7986) * (vMapUv * 0.41) + vec2(0.37, 0.61);
          float macroBlend = sNoise(vSnowWorld.xz * 0.032) * 0.65 + sNoise(vSnowWorld.xz * 0.095) * 0.35;
          vec4 cA = texture2D(map, vMapUv);
          vec4 cB = texture2D(map, rotUv);
          vec4 sampledDiffuseColor = mix(cA, cB, smoothstep(0.22, 0.78, macroBlend));
          // Subtle wind-sculpted drift shading to break up flat snow expanses
          sampledDiffuseColor.rgb *= mix(0.90, 1.06, macroBlend);
          diffuseColor *= sampledDiffuseColor;
        #endif`,
      );
  };
  snowMat.customProgramCacheKey = () => "arctic-snow-dualscale-v2";
  const terrMesh = new THREE.Mesh(terrGeo, snowMat);
  terrMesh.name = "Arctic_SnowTerrain";
  terrMesh.receiveShadow = true;
  group.add(terrMesh);

  // 3. Vereister / verschneiter Gletscher-Asphalt, Schneerand-Bankette & klare Markierungen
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
    rUv.push(0, p.s * 0.12, 1, p.s * 0.12);
    const a0 = i * 2, a1 = i * 2 + 1, b0 = j * 2, b1 = j * 2 + 1;
    rIdx.push(a0, b0, a1, a1, b0, b1);

    for (const side of [-1, 1]) {
      const b = (i * 2 + (side < 0 ? 0 : 1)) * 2;
      const nb = (j * 2 + (side < 0 ? 0 : 1)) * 2;
      curbPos.push(p.x + p.nx * side * (hw - 0.04), p.y + 0.02, p.z + p.nz * side * (hw - 0.04));
      curbPos.push(p.x + p.nx * side * (hw + 1.45), p.y + 0.58, p.z + p.nz * side * (hw + 1.45));
      curbUv.push(0, p.s * 0.14, 1, p.s * 0.14);
      if (side > 0) curbIdx.push(b, b + 1, nb, b + 1, nb + 1, nb);
      else curbIdx.push(b, nb, b + 1, b + 1, nb, nb + 1);

      const eIn = hw - 0.25, eOut = hw - 0.11;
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

  const roadMat = trackMat(pbrMaterial(assets.asphalt, {
    color: 0x8e9cac,
    roughness: 0.84,
    metalness: 0.04,
    envMapIntensity: 0.6,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  }));
  roadMat.normalScale.set(0.8, 0.8);
  applyPbrToMaterial(roadMat, biomeBase, "asphalt", 1, 1, loadedTextures);
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.name = "Arctic_IcyAsphalt";
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  const curbGeo = trackGeo(new THREE.BufferGeometry());
  curbGeo.setAttribute("position", new THREE.Float32BufferAttribute(curbPos, 3));
  curbGeo.setAttribute("uv", new THREE.Float32BufferAttribute(curbUv, 2));
  curbGeo.setIndex(curbIdx);
  curbGeo.computeVertexNormals();
  setUV2(curbGeo);
  const snowBermMat = trackMat(pbrMaterial(assets.plaster, { color: 0xc6d3e0, roughness: 0.86, metalness: 0.0 }));
  applyPbrToMaterial(snowBermMat, biomeBase, "snow", 2, 2, loadedTextures);
  const curbMesh = new THREE.Mesh(curbGeo, snowBermMat);
  curbMesh.name = "Arctic_SnowbankBerms";
  curbMesh.receiveShadow = true;
  group.add(curbMesh);

  const edgeGeo = trackGeo(new THREE.BufferGeometry());
  edgeGeo.setAttribute("position", new THREE.Float32BufferAttribute(edgePos, 3));
  edgeGeo.setIndex(edgeIdx);
  edgeGeo.computeVertexNormals();
  const edgeMesh = new THREE.Mesh(edgeGeo, trackMat(new THREE.MeshStandardMaterial({ color: 0xd2e4f5, roughness: 0.52 })));
  edgeMesh.name = "Arctic_EdgeLines";
  group.add(edgeMesh);

  const centerGeo = trackGeo(new THREE.BufferGeometry());
  centerGeo.setAttribute("position", new THREE.Float32BufferAttribute(centerPos, 3));
  centerGeo.setIndex(centerIdx);
  centerGeo.computeVertexNormals();
  const centerMesh = new THREE.Mesh(centerGeo, trackMat(new THREE.MeshStandardMaterial({ color: 0xf0be4a, roughness: 0.52 })));
  centerMesh.name = "Arctic_CenterLine";
  group.add(centerMesh);

  // 4. Kristalline blaue Gletscher-Eis-Seracs (Wobble-FX Eis-Shader, InstancedMesh)
  const iceMat = trackMat(makeCrystallineIceMaterial(assets.plaster));
  const seracGeo = trackGeo(makeGlacierRockGeometry());
  const seracMats: THREE.Matrix4[] = [];
  const mtx = new THREE.Matrix4();
  const posV = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const scl = new THREE.Vector3();

  for (let k = 0; k < 360 && seracMats.length < 78; k++) {
    const x = (hash2(k, 1, 901) * 2 - 1) * (WORLD_HALF - 24);
    const z = (hash2(k, 2, 901) * 2 - 1) * (WORLD_HALF - 24);
    const { d } = roadIndex.nearest(x, z);
    if (d < ROAD_HALF_W + 8.5) continue;
    const yMin = Math.min(heightAt(x, z), heightAt(x + 2.4, z), heightAt(x - 2.4, z), heightAt(x, z + 2.4), heightAt(x, z - 2.4));
    const y = yMin - 1.25;
    const sc = 1.25 + hash2(k, 3, 901) * 2.1;
    seracMats.push(mtx.compose(
      posV.set(x, y, z),
      quat.setFromEuler(eul.set((hash2(k, 5, 901) - 0.5) * 0.16, hash2(k, 4, 901) * Math.PI * 2, (hash2(k, 6, 901) - 0.5) * 0.16)),
      scl.set(sc, sc * (0.9 + hash2(k, 7, 901) * 0.65), sc),
    ).clone());
  }
  const seracInst = new THREE.InstancedMesh(seracGeo, iceMat, seracMats.length);
  seracInst.name = "Arctic_GlacierSeracs";
  seracInst.castShadow = false;
  seracInst.receiveShadow = true;
  seracMats.forEach((m, i) => seracInst.setMatrixAt(i, m));
  seracInst.instanceMatrix.needsUpdate = true;
  group.add(seracInst);

  // 5. Verschneite Gletscher-Felsbloecke (InstancedMesh)
  const cliffMat = trackMat(pbrMaterial(assets.cobble, { color: 0x6f7f92, roughness: 0.86, metalness: 0.04 }));
  cliffMat.normalScale.set(1.1, 1.1);
  applyPbrToMaterial(cliffMat, biomeBase, "rock", 2, 2, loadedTextures);

  const rockGeo = trackGeo(makeGlacierRockGeometry());
  const rockMats: THREE.Matrix4[] = [];
  for (let k = 0; k < 420 && rockMats.length < 115; k++) {
    const x = (hash2(k, 1, 933) * 2 - 1) * (WORLD_HALF - 24);
    const z = (hash2(k, 2, 933) * 2 - 1) * (WORLD_HALF - 24);
    const { d } = roadIndex.nearest(x, z);
    if (d < ROAD_HALF_W + 6.5) continue;
    const yMin = Math.min(heightAt(x, z), heightAt(x + 2.2, z), heightAt(x - 2.2, z), heightAt(x, z + 2.2), heightAt(x, z - 2.2));
    const y = yMin - 1.15;
    const sx = 1.0 + hash2(k, 3, 933) * 2.5;
    const sy = 0.7 + hash2(k, 4, 933) * 1.9;
    const sz = 1.0 + hash2(k, 5, 933) * 2.5;
    rockMats.push(mtx.compose(posV.set(x, y, z), quat.setFromEuler(eul.set(hash2(k, 6, 933) * 0.4, hash2(k, 7, 933) * Math.PI * 2, 0)), scl.set(sx, sy, sz)).clone());
  }
  const rockInst = new THREE.InstancedMesh(rockGeo, cliffMat, rockMats.length);
  rockInst.name = "Arctic_GlacierBoulders";
  rockInst.castShadow = false;
  rockInst.receiveShadow = true;
  rockMats.forEach((m, i) => rockInst.setMatrixAt(i, m));
  rockInst.instanceMatrix.needsUpdate = true;
  group.add(rockInst);

  // 6. Prozedurale verzweigte Winter-Birken (TreeGen-Muster, null Kegel-Baeume!)
  const birchGeo = trackGeo(makeFrostBirchGeometry());
  const birchMat = trackMat(pbrMaterial(assets.plaster, { color: 0xbfc8d2, roughness: 0.88, metalness: 0.02 }));
  const birchMats: THREE.Matrix4[] = [];
  for (let k = 0; k < 320 && birchMats.length < 48; k++) {
    const x = (hash2(k, 1, 967) * 2 - 1) * (WORLD_HALF - 20);
    const z = (hash2(k, 2, 967) * 2 - 1) * (WORLD_HALF - 20);
    const { d } = roadIndex.nearest(x, z);
    if (d < ROAD_HALF_W + 6.0 || d > 75) continue;
    const y = heightAt(x, z) - 0.15;
    const sc = 0.78 + hash2(k, 3, 967) * 0.52;
    birchMats.push(mtx.compose(posV.set(x, y, z), quat.setFromEuler(eul.set(0, hash2(k, 4, 967) * Math.PI * 2, 0)), scl.set(sc, sc, sc)).clone());
  }
  const birchInst = new THREE.InstancedMesh(birchGeo, birchMat, birchMats.length);
  birchInst.name = "Arctic_FrostBirches";
  birchInst.castShadow = false;
  birchMats.forEach((m, i) => birchInst.setMatrixAt(i, m));
  birchInst.instanceMatrix.needsUpdate = true;
  group.add(birchInst);

  // 7. Verzweigte, windanimierte Tundra-Bueschel mit Fahrzeug-Biegung (Grassworks-Muster, 1 DC)
  const tuftGeo = trackGeo(makeBranchedTundraTuft());
  const tuftMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x8ea4b2,
    roughness: 0.82,
    metalness: 0.02,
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
      float gust = sin(uTime * 2.6 + instW.x * 0.25 + instW.z * 0.18) * 0.22 * uWind;
      transformed.x += gust * stiff;
      vec2 away = instW.xz - uCar.xz;
      float dist = length(away);
      float push = smoothstep(3.6, 0.8, dist) * stiff * 0.65;
      transformed.xz += normalize(away + vec2(0.001)) * push;`,
    );
  };
  const tuftMats: THREE.Matrix4[] = [];
  for (let k = 0; k < 560 && tuftMats.length < 220; k++) {
    const x = (hash2(k, 1, 983) * 2 - 1) * (WORLD_HALF - 16);
    const z = (hash2(k, 2, 983) * 2 - 1) * (WORLD_HALF - 16);
    const { d } = roadIndex.nearest(x, z);
    if (d < ROAD_HALF_W + 2.4 || d > 28) continue;
    const y = heightAt(x, z) - 0.05;
    const sc = 0.75 + hash2(k, 3, 983) * 0.75;
    tuftMats.push(mtx.compose(posV.set(x, y, z), quat.setFromEuler(eul.set(0, hash2(k, 4, 983) * Math.PI * 2, 0)), scl.set(sc, sc, sc)).clone());
  }
  const tuftInst = new THREE.InstancedMesh(tuftGeo, tuftMat, tuftMats.length);
  tuftInst.name = "Arctic_BranchedTundraTufts";
  tuftMats.forEach((m, i) => tuftInst.setMatrixAt(i, m));
  tuftInst.instanceMatrix.needsUpdate = true;
  group.add(tuftInst);

  // 8. Schneeleitpfosten mit warmen Schneelaternen (emissiveIntensity <= 0.42)
  const lampPositions: THREE.Vector3[] = [];
  const lampCount = 48;
  const lampPoleGeo = trackGeo(new THREE.CylinderGeometry(0.045, 0.06, 3.4, 6));
  const lampHeadGeo = trackGeo(new THREE.BoxGeometry(0.26, 0.22, 0.26));
  const lampGlowGeo = trackGeo(new THREE.PlaneGeometry(1.25, 1.25));
  const lampPoleMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xd94b2b, roughness: 0.55, metalness: 0.25 }));
  const lampHeadMaterial = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffd796,
    emissive: 0xff9d3b,
    emissiveIntensity: 0.42,
    roughness: 0.32,
  }));
  const lanternTex = makeWarmLanternTex();
  loadedTextures.push(lanternTex);
  const lampGlowMat = trackMat(new THREE.MeshBasicMaterial({
    map: lanternTex,
    transparent: true,
    opacity: 0.62,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));

  const lampPoleInst = new THREE.InstancedMesh(lampPoleGeo, lampPoleMat, lampCount);
  const lampHeadInst = new THREE.InstancedMesh(lampHeadGeo, lampHeadMaterial, lampCount);
  const lampGlows = new THREE.InstancedMesh(lampGlowGeo, lampGlowMat, lampCount);
  lampPoleInst.name = "Arctic_SnowGuidePoles";
  lampHeadInst.name = "Arctic_SnowLanterns";
  lampGlows.name = "Arctic_LanternGlows";

  for (let k = 0; k < lampCount; k++) {
    const idx = Math.floor((k / lampCount) * nRoad) % nRoad;
    const p = road[idx];
    const side = k % 2 === 0 ? 1 : -1;
    const lx = p.x + p.nx * side * (hw + 1.15);
    const lz = p.z + p.nz * side * (hw + 1.15);
    const yaw = Math.atan2(p.tx, p.tz);
    lampPositions.push(new THREE.Vector3(lx, p.y + 3.4, lz));
    lampPoleInst.setMatrixAt(k, mtx.compose(posV.set(lx, p.y + 1.7, lz), quat.setFromEuler(eul.set(0, yaw, 0)), scl.set(1, 1, 1)));
    lampHeadInst.setMatrixAt(k, mtx.compose(posV.set(lx, p.y + 3.45, lz), quat.setFromEuler(eul.set(0, yaw, 0)), scl.set(1, 1, 1)));
    lampGlows.setMatrixAt(k, mtx.compose(posV.set(lx, p.y + 3.45, lz), quat.setFromEuler(eul.set(0, yaw, 0)), scl.set(1, 1, 1)));
  }
  lampPoleInst.instanceMatrix.needsUpdate = true;
  lampHeadInst.instanceMatrix.needsUpdate = true;
  lampGlows.instanceMatrix.needsUpdate = true;
  group.add(lampPoleInst, lampHeadInst, lampGlows);

  // 9. Sanft treibende Schneekristalle (1 DC)
  const snowCount = 420;
  const snowPos = new Float32Array(snowCount * 3);
  for (let i = 0; i < snowCount; i++) {
    snowPos[i * 3] = (hash2(i, 1, 1013) - 0.5) * 76;
    snowPos[i * 3 + 1] = 0.5 + hash2(i, 2, 1013) * 18;
    snowPos[i * 3 + 2] = (hash2(i, 3, 1013) - 0.5) * 76;
  }
  const snowGeo = trackGeo(new THREE.BufferGeometry());
  snowGeo.setAttribute("position", new THREE.BufferAttribute(snowPos, 3));
  const snowPartMat = trackMat(new THREE.PointsMaterial({
    color: 0xe6f4ff,
    size: 0.28,
    map: createSoftCircleSpriteTexture(),
    transparent: true,
    alphaTest: 0.01,
    opacity: 0.68,
    depthWrite: false,
  }));
  const snowPoints = new THREE.Points(snowGeo, snowPartMat);
  snowPoints.name = "Arctic_Snowfall";
  snowPoints.frustumCulled = false;
  group.add(snowPoints);

  // Spawns
  const pickSpawn = (frac: number) => {
    const p = road[Math.floor(frac * nRoad) % nRoad];
    return { pos: new THREE.Vector3(p.x, p.y, p.z), h: Math.atan2(p.tx, p.tz) };
  };
  const sp1 = pickSpawn(0.07);
  const sp2 = pickSpawn(0.39);
  let highIdx = 0;
  for (let i = 0; i < nRoad; i++) if (road[i].y > road[highIdx].y) highIdx = i;
  const sp3 = { pos: new THREE.Vector3(road[highIdx].x, road[highIdx].y, road[highIdx].z), h: Math.atan2(road[highIdx].tx, road[highIdx].tz) };

  const update = (dt: number, carPos: THREE.Vector3) => {
    grassUniforms.uTime.value += dt;
    grassUniforms.uCar.value.copy(carPos);
    sky.uniforms.uTime.value += dt;
    aurora.uniforms.uTime.value += dt;
    sky.mesh.position.copy(carPos);
    aurora.mesh.position.set(carPos.x, 0, carPos.z);
    snowPoints.position.set(carPos.x, carPos.y, carPos.z);
    for (let i = 0; i < snowCount; i++) {
      snowPos[i * 3 + 1] -= dt * (1.8 + (i % 5) * 0.35);
      snowPos[i * 3] += dt * 0.7;
      if (snowPos[i * 3 + 1] < 0.2) snowPos[i * 3 + 1] = 18.0;
      if (snowPos[i * 3] > 38) snowPos[i * 3] = -38;
    }
    (snowGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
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
      scene.fog = new THREE.FogExp2(0x3a4c64, 0.0021); // ADAS-232 kuehles Schieferblau-Grau statt fast schwarzem Dunst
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

  stats.seracs = seracMats.length;
  stats.boulders = rockMats.length;
  stats.frostBirches = birchMats.length;
  stats.tundraTufts = tuftMats.length;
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
    const startIdx = Math.floor(0.07 * nR) % nR;
    for (let k = 0; k < 2; k++) {
      const r = road[(startIdx + [3, 9, 16, 24, 33, 43, 54, 66][k]) % nR];
      const side = k % 2 === 0 ? 1 : -1;
      const lat = ROAD_HALF_W + 5.2 + (k % 3) * 1.7;
      const spot = { x: r.x + r.nx * side * lat, z: r.z + r.nz * side * lat, rot: Math.atan2(r.tx, r.tz) + k * 0.7, s: 1.0 + (k % 3) * 0.25 };
      if (k % 2 === 0) rockA.push(spot); else rockB.push(spot);
    }
    for (let k = 0; k < 2; k++) {
      const r = road[(startIdx + 2 + k * 3) % nR];
      const side = k % 2 === 0 ? 1 : -1;
      const lat = ROAD_HALF_W + 2.3;
      cones.push({ x: r.x + r.nx * side * lat, z: r.z + r.nz * side * lat, rot: Math.atan2(r.tx, r.tz), s: 1 });
      if (k === 0) barrels.push({ x: r.x - r.nx * side * (ROAD_HALF_W + 3.2), z: r.z - r.nz * side * (ROAD_HALF_W + 3.2), rot: Math.atan2(r.tx, r.tz) + 0.3, s: 1 });
    }
    if (false) {
      for (let k = 0; k < 2; k++) {
        const r = road[(startIdx + 1 + k * 2) % nR];
        const lat = ROAD_HALF_W + 4.6;
        crates.push({ x: r.x + r.nx * lat, z: r.z + r.nz * lat, rot: Math.atan2(r.tx, r.tz) + 0.2 + k * 0.5, s: 1 });
      }
    }
    placeFelixProp("ph_rock_07_cc0.glb", rockA, "Arctic" + "Rock07", 1.9, undefined);
    placeFelixProp("ph_rock_09_cc0.glb", rockB, "Arctic" + "Rock09", 2.3, undefined);
    placeFelixProp("simready_cone.glb", cones, "Arctic" + "Cone", 0.72);
    placeFelixProp("simready_barrel.glb", barrels, "Arctic" + "Barrel", 0.95);
    placeFelixProp("simready_crate.glb", crates, "Arctic" + "Crate", 0.8);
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
