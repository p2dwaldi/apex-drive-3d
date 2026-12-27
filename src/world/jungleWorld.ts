import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { LoadedAssets, PBRSet, fbm, hash2 } from "./assets";
import { RoadSample, WorldRefs, ROAD_HALF_W, WORLD_HALF } from "./swissWorld";

export interface JungleWorldRefs extends WorldRefs {
  hdriUrl: string;
  skyDome: THREE.Mesh;
  applyBiomeEnvironment: (renderer: THREE.WebGLRenderer, scene: THREE.Scene) => Promise<THREE.Texture | null>;
  dispose: () => void;
}

/** Tropischer Regenwald-Kuestenpass & Nebel-Schlucht */
const JUNGLE_LOOP: [number, number][] = [
  [-18, 148], [58, 138], [118, 96], [142, 30], [134, -36], [118, -98], [72, -142],
  [8, -148], [-58, -132], [-116, -138], [-148, -92], [-152, -24], [-126, 36], [-144, 98], [-92, 142],
];

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function setUV2(g: THREE.BufferGeometry): void {
  const uv = g.getAttribute("uv");
  if (uv) g.setAttribute("uv2", new THREE.BufferAttribute(new Float32Array(uv.array), 2));
}

function buildJungleRoad(): { samples: RoadSample[]; length: number } {
  const curve = new THREE.CatmullRomCurve3(
    JUNGLE_LOOP.map(([x, z]) => new THREE.Vector3(x, 0, z)),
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
    // Kuestenklippe hoch ueber dem Ozean, dann Abstieg in die Nebel-Schlucht
    samples[i].y =
      5.0 * Math.sin(t * Math.PI * 2 - 0.3) +
      2.2 * Math.cos(t * Math.PI * 4 + 1.1) +
      1.0 * Math.sin(t * Math.PI * 6 + 0.4) +
      10.5;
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
    aoMapIntensity: 0.78,
    roughnessMap: set.roughnessMap,
    metalnessMap: set.metalnessMap,
    roughness: 0.88,
    metalness: 0.0,
    ...extra,
  });
}

/** Geschwungener tropischer Palmen-Stamm (organische S-Kurve, null Kegel-Baeume) */
function makePalmTrunkGeometry(): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.42, 2.4, 0.12),
    new THREE.Vector3(0.95, 5.2, 0.28),
    new THREE.Vector3(1.18, 8.0, 0.32),
  ]);
  const g = new THREE.TubeGeometry(curve, 9, 0.24, 6, false);
  const pos = g.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = Math.max(0, Math.min(1, y / 8.0));
    const taper = 1.25 - 0.58 * t;
    const ring = 1.0 + 0.05 * Math.sin(y * 7.5);
    const cPt = curve.getPoint(t);
    pos.setXYZ(
      i,
      cPt.x + (pos.getX(i) - cPt.x) * taper * ring,
      y,
      cPt.z + (pos.getZ(i) - cPt.z) * taper * ring,
    );
  }
  g.computeVertexNormals();
  setUV2(g);
  return g;
}

/** Gekruemmte Faecherwedel-Krone (7 bogenfoermige Palmwedel, null Kegel-Baeume!) */
function makePalmCrownGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const frondCount = 7;
  const segs = 4;
  for (let f = 0; f < frondCount; f++) {
    const ang = (f / frondCount) * Math.PI * 2 + (f % 2) * 0.18;
    const droop = 0.65 + (f % 3) * 0.22;
    const len = 3.1 + (f % 2) * 0.45;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const r = t * len;
      const y = Math.sin(t * Math.PI * 0.72) * 0.85 - t * t * droop * 1.45;
      const halfW = Math.sin(Math.pow(t, 0.7) * Math.PI) * 0.62 + 0.04;
      const cx = Math.cos(ang) * r;
      const cz = Math.sin(ang) * r;
      const px = -Math.sin(ang);
      const pz = Math.cos(ang);
      // V-foermige Faecher-Woelbung (links, Mittelrippe, rechts)
      positions.push(
        cx - px * halfW, y - halfW * 0.22, cz - pz * halfW,
        cx, y + 0.08, cz,
        cx + px * halfW, y - halfW * 0.22, cz + pz * halfW,
      );
      uvs.push(0, t, 0.5, t, 1, t);
      if (s < segs) {
        const b = s * 3;
        const n = (s + 1) * 3;
        indices.push(b, b + 1, n, b + 1, n + 1, n);
        indices.push(b + 1, b + 2, n + 1, b + 2, n + 2, n + 1);
      }
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    fg.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    fg.setIndex(indices);
    fg.translate(1.18, 8.0, 0.32);
    fg.computeVertexNormals();
    parts.push(fg);
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  setUV2(merged);
  return merged;
}

/** Tropischer Farn- & Grossblatt-Cluster (gekreuzte gekruemmte Blattkarten) */
function makeAlphaFernFrondTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 256, 256);

  // Central arched dark-olive fern rachis (stem)
  ctx.strokeStyle = "#1c3c16";
  ctx.lineWidth = 4.5;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(128, 252);
  ctx.quadraticCurveTo(126, 130, 128, 12);
  ctx.stroke();

  // 26 pairs of feathered serrated tropical pinnae (leaflets) tapering smoothly to apex
  const pairs = 26;
  for (let i = 0; i < pairs; i++) {
    const t = i / (pairs - 1);
    const y = 236 - t * 218;
    const span = (12 + Math.sin(Math.pow(t, 0.68) * Math.PI) * 98) * (1 - t * 0.22);
    const w = 4.2 + (1 - t * 0.65) * 5.8;
    const shade = Math.round(t * 26);
    for (const side of [-1, 1]) {
      const tipX = 128 + side * span;
      const tipY = y - 8 - (1 - t) * 10;
      const grad = ctx.createLinearGradient(128, y, tipX, tipY);
      grad.addColorStop(0.0, `rgb(${22 + shade}, ${62 + shade}, ${18 + Math.round(shade * 0.3)})`);
      grad.addColorStop(0.65, `rgb(${38 + shade}, ${98 + shade}, ${26 + Math.round(shade * 0.4)})`);
      grad.addColorStop(1.0, `rgb(${58 + shade}, ${124 + shade}, ${36 + Math.round(shade * 0.5)})`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(128, y + w * 0.35);
      ctx.quadraticCurveTo(128 + side * span * 0.52, y - w * 0.75, tipX, tipY);
      ctx.quadraticCurveTo(128 + side * span * 0.48, y + w * 0.55, 128, y - w * 0.35);
      ctx.closePath();
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeFernClusterGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const fronds = 5;
  const segs = 3;
  for (let f = 0; f < fronds; f++) {
    const yaw = (f / fronds) * Math.PI * 2 + (f % 2) * 0.25;
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const len = 1.15 + (f % 3) * 0.22;
    const w = 0.68 + (f % 2) * 0.14;
    const archH = 0.56 + (f % 3) * 0.12;
    const base = pos.length / 3;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const dist = 0.06 + t * len;
      const y = Math.sin(t * Math.PI * 0.78) * archH + 0.04;
      const cx = cs * dist, cz = sn * dist;
      const rx = -sn * (w * 0.5), rz = cs * (w * 0.5);
      pos.push(cx - rx, y, cz - rz, cx + rx, y, cz + rz);
      uvs.push(0, t, 1, t);
    }
    for (let s = 0; s < segs; s++) {
      const a = base + s * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  setUV2(g);
  return g;
}

/** Moosbewachsener Vulkanfels-Block */
function makeVolcanicBoulderGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1.0, 1);
  const pos = g.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = 0.76 + 0.36 * hash2(Math.round(x * 11), Math.round(z * 11), Math.round(y * 9) + 55);
    pos.setXYZ(i, x * n * 1.15, y * n * 0.88, z * n * 1.05);
  }
  g.computeVertexNormals();
  setUV2(g);
  return g;
}

function makeSoftMistTex(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0, "rgba(210,235,230,0.65)");
  grad.addColorStop(0.5, "rgba(180,215,210,0.22)");
  grad.addColorStop(1, "rgba(150,195,190,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeWarmGlowTex(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 1, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,230,170,0.95)");
  grad.addColorStop(0.4, "rgba(255,195,110,0.42)");
  grad.addColorStop(1, "rgba(255,150,60,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Hybrid Ray-Marched Tropen-Bergkaemme & Kuestennebel-Himmel (1 Draw Call!) */
function makeJungleSkyDome(): { mesh: THREE.Mesh; uniforms: { uTime: { value: number } } } {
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
        for (int i = 0; i < 4; i++) { s += a * vnoise(p); p *= 2.05; a *= 0.5; }
        return s;
      }
      // Ray-Marched vulkanische Regenwald-Bergkaemme (Ozean-Korridor im Osten bleibt offen)
      float jungleRidgeH(vec2 p) {
        float seaOpen = 1.0 - smoothstep(180.0, 620.0, p.x);
        float ridge = pow(fbm2(p * 0.0024), 1.35) * 165.0;
        return ridge * seaOpen - 14.0;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 mistHorizon = vec3(0.86, 0.82, 0.66); // ADAS-232 warmer Licht-Dunst am Horizont
        vec3 tropicMid = vec3(0.32, 0.58, 0.76);
        vec3 zenith = vec3(0.11, 0.30, 0.54);
        vec3 col = mix(mistHorizon, tropicMid, smoothstep(0.0, 0.35, h));
        col = mix(col, zenith, smoothstep(0.30, 0.90, h));
        vec3 sunDir = normalize(vec3(0.62, 0.42, 0.65));
        float sd = max(dot(d, sunDir), 0.0);
        col += vec3(1.0, 0.92, 0.74) * pow(sd, 14.0) * 0.32;
        col += vec3(1.0, 0.98, 0.90) * pow(sd, 140.0) * 0.70;

        // Hybrid Ray-Marched Regenwald-Fernhorizont
        if (d.y > -0.05 && d.y < 0.25) {
          float t = 300.0;
          bool hit = false;
          vec3 hp = vec3(0.0);
          for (int i = 0; i < 16; i++) {
            vec3 p = vec3(0.0, 12.0, 0.0) + d * t;
            if (p.y < jungleRidgeH(p.xz)) { hit = true; hp = p; break; }
            t += 52.0;
          }
          if (hit) {
            float e = 14.0;
            float hL = jungleRidgeH(hp.xz - vec2(e, 0.0));
            float hR = jungleRidgeH(hp.xz + vec2(e, 0.0));
            float hD = jungleRidgeH(hp.xz - vec2(0.0, e));
            float hU = jungleRidgeH(hp.xz + vec2(0.0, e));
            vec3 n = normalize(vec3(hL - hR, 2.0 * e, hD - hU));
            float diff = max(dot(n, sunDir), 0.0);
            vec3 lushC = mix(vec3(0.08, 0.22, 0.16), vec3(0.22, 0.44, 0.28), diff);
            float fogF = smoothstep(300.0, 1120.0, t);
            col = mix(lushC, mistHorizon, clamp(fogF * 0.88 + 0.12, 0.0, 1.0));
          }
        }
        float mistBand = exp(-abs(d.y) * 8.0) * (0.28 + 0.03 * sin(uTime * 0.35 + d.z * 5.0));
        col = mix(col, vec3(0.76, 0.88, 0.85), clamp(mistBand, 0.0, 0.5));
        if (d.y <= -0.05) col = mix(mistHorizon * 0.65, vec3(0.04, 0.16, 0.22), clamp((-d.y - 0.05) * 4.0, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "Jungle_HybridSkyDome";
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

export function buildJungleWorld(assets: LoadedAssets): JungleWorldRefs {
  const base = import.meta.env.BASE_URL ?? "/";
  const biomeBase = `${base}textures/biomes/jungle/`;
  const hdriUrl = `${biomeBase}sky_jungle.hdr`;

  const group = new THREE.Group();
  group.name = "JungleWorld";
  const stats: Record<string, number> = {};
  const loadedTextures: THREE.Texture[] = [];
  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => { disposableGeos.push(g); return g; };
  const trackMat = <T extends THREE.Material>(m: T): T => { disposableMats.push(m); return m; };

  const { samples: road, length: roadLength } = buildJungleRoad();
  const roadIndex = new RoadIndex(road);
  const roadDistance = (x: number, z: number) => roadIndex.nearest(x, z);

  // Stetiges 3D-Kuestenklippen- & Nebelschlucht-Terrain (Osten faellt steil zum Ozean ab)
  const rawJungleHeight = (x: number, z: number): number => {
    const u = (x + WORLD_HALF) / (WORLD_HALF * 2);
    const v = (z + WORLD_HALF) / (WORLD_HALF * 2);
    const hills = fbm(u * 5, v * 5, 5, 3, 41) * 26.0 + fbm(u * 11, v * 11, 11, 2, 77) * 5.5;
    // Ostseite (x > 138) faellt dramatisch zur tropischen Kueste und zum Ozean (y = -2.2) ab
    const oceanDrop = smoothstep(132, 182, x) * 24.0;
    // Westliche Vulkan-Bergruecken & zentrale Nebelschlucht
    const westRidge = smoothstep(-95, -195, x) * 34.0;
    const gorge = (1.0 - smoothstep(0, 68, Math.hypot(x + 15, z - 10))) * -10.5;
    return hills + westRidge + gorge - oceanDrop - 1.0;
  };

  const heightAt = (x: number, z: number): number => {
    const { d, idx } = roadIndex.nearest(x, z);
    const p = road[idx];
    if (d <= ROAD_HALF_W + 1.0) return p.y;
    const blend = smoothstep(ROAD_HALF_W + 1.0, ROAD_HALF_W + 12.5, d);
    return p.y * (1 - blend) + rawJungleHeight(x, z) * blend;
  };

  const surfaceAt = (x: number, z: number): "asphalt" | "cobble" | "grass" => {
    const { d } = roadIndex.nearest(x, z);
    if (d <= ROAD_HALF_W + 0.5) return "asphalt";
    if (d <= ROAD_HALF_W + 1.9) return "cobble";
    return "grass";
  };

  const wetUniforms = { uWetness: { value: 0.78 } };
  const grassUniforms = { uTime: { value: 0 }, uCar: { value: new THREE.Vector3() }, uWind: { value: 0.55 } };

  // 1. Himmel
  const sky = makeJungleSkyDome();
  trackGeo(sky.mesh.geometry);
  trackMat(sky.mesh.material as THREE.Material);
  group.add(sky.mesh);

  // 2. Stetiges 3D-Regenwald- & Klippen-Terrain (104x104 = 21,632 Tris)
  const seg = 80;
  const terrGeo = trackGeo(new THREE.PlaneGeometry(WORLD_HALF * 2, WORLD_HALF * 2, seg, seg));
  terrGeo.rotateX(-Math.PI / 2);
  const tPos = terrGeo.getAttribute("position");
  const tUv = terrGeo.getAttribute("uv");
  const tCol = new Float32Array(tPos.count * 3);
  const cFloor = new THREE.Color(0x284323);
  const cLush = new THREE.Color(0x3a642c);
  const cMossRock = new THREE.Color(0x414a3c);
  const cShore = new THREE.Color(0x7d7258);
  const tmpC = new THREE.Color();

  for (let i = 0; i < tPos.count; i++) {
    const x = tPos.getX(i);
    const z = tPos.getZ(i);
    const { d: rd } = roadIndex.nearest(x, z);
    const dep = rd < ROAD_HALF_W + 1.8 ? 0.40 * (1 - smoothstep(ROAD_HALF_W + 0.2, ROAD_HALF_W + 1.8, rd)) : 0;
    const y = heightAt(x, z) - dep;
    tPos.setY(i, y);
    tUv.setXY(i, (x + WORLD_HALF) / 18, (z + WORLD_HALF) / 18);
    tmpC.copy(cFloor).lerp(cLush, smoothstep(4.0, 16.0, y));
    tmpC.lerp(cMossRock, smoothstep(18.0, 34.0, y) * 0.75);
    if (y < 1.2) tmpC.lerp(cShore, smoothstep(1.2, -1.5, y) * 0.85);
    tCol[i * 3] = tmpC.r;
    tCol[i * 3 + 1] = tmpC.g;
    tCol[i * 3 + 2] = tmpC.b;
  }
  terrGeo.setAttribute("color", new THREE.BufferAttribute(tCol, 3));
  terrGeo.computeVertexNormals();
  setUV2(terrGeo);

  const groundMat = trackMat(pbrMaterial(assets.grass, { vertexColors: true, roughness: 0.85, metalness: 0.0 }));
  groundMat.normalScale.set(0.22, 0.22);
  applyPbrToMaterial(groundMat, biomeBase, "ground", 12, 12, loadedTextures);
  // Dual-scale rotated world-space fBM UV-breakup (kills carpet-grid tiling 100%!)
  groundMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vJWorld;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvJWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vJWorld;
        float jHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float jNoise(vec2 p){
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(jHash(i), jHash(i + vec2(1.0, 0.0)), f.x), mix(jHash(i + vec2(0.0, 1.0)), jHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }`,
      )
      .replace(
        "#include <map_fragment>",
        `#ifdef USE_MAP
          vec2 rotUv = mat2(0.7986, -0.6018, 0.6018, 0.7986) * (vMapUv * 0.43) + vec2(0.29, 0.71);
          float macro = jNoise(vJWorld.xz * 0.038) * 0.62 + jNoise(vJWorld.xz * 0.115) * 0.38;
          vec4 cA = texture2D(map, vMapUv);
          vec4 cB = texture2D(map, rotUv);
          vec4 sampledDiffuseColor = mix(cA, cB, smoothstep(0.24, 0.76, macro));
          // Organic mossy/earthy macro tinting
          sampledDiffuseColor.rgb *= mix(vec3(0.78, 0.86, 0.74), vec3(1.06, 1.02, 0.92), macro);
          diffuseColor *= sampledDiffuseColor;
        #endif`,
      );
  };
  groundMat.customProgramCacheKey = () => "jungle-ground-dualscale-v2";
  const terrMesh = new THREE.Mesh(terrGeo, groundMat);
  terrMesh.name = "Jungle_Terrain";
  terrMesh.receiveShadow = true;
  group.add(terrMesh);

  // 3. Stetiger 3D-Regenwald-Vulkan-Horizont (Landseite + Kuesteninseln, keine Papp-Berge!)
  {
    const radSegs = 68;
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
        const n1 = fbm(Math.cos(a) * 1.6 + 1.1, Math.sin(a) * 1.6 + 1.1, 4, 3, 52);
        const n2 = fbm(x * 0.003 + 2, z * 0.003 + 2, 6, 3, 88);
        // Ozean-Korridor im Osten offen lassen, Landseite dramatische Vulkangrate
        const seaMask = 1.0 - smoothstep(0.25, 0.72, Math.cos(a));
        const ridge = smoothstep(0.06, 0.82, v) * (24 + n1 * 95 + n2 * 45) * (0.18 + 0.82 * seaMask);
        const y = j === 0 ? heightAt(x, z) - 1.0 : -3.5 + ridge;
        pos.push(x, y, z);
        uv.push(x / 32, z / 32);
        tmpC.copy(cLush).lerp(cMossRock, smoothstep(0.2, 0.85, v));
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
    const hMat = trackMat(pbrMaterial(assets.grass, { vertexColors: true, roughness: 0.90, metalness: 0.0 }));
    applyPbrToMaterial(hMat, biomeBase, "rock", 1, 1, loadedTextures);
    const hMesh = new THREE.Mesh(hGeo, hMat);
    hMesh.name = "Jungle_VolcanicHorizon";
    group.add(hMesh);
  }

  // 4. Animierte tropische Ozean-Wasserflaeche mit Wellen-Normalen & Fresnel-Reflexion
  const oceanUniforms = { uTime: { value: 0 } };
  const oceanGeo = trackGeo(new THREE.PlaneGeometry(1100, 1400, 48, 48));
  oceanGeo.rotateX(-Math.PI / 2);
  const oceanMat = trackMat(new THREE.ShaderMaterial({
    uniforms: oceanUniforms,
    transparent: false,
    vertexShader: `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying float vWave;
      void main() {
        vec3 p = position;
        float w1 = sin(p.x * 0.08 + uTime * 1.15) * 0.32;
        float w2 = cos(p.z * 0.065 - uTime * 0.92 + p.x * 0.03) * 0.24;
        p.y += w1 + w2;
        vWave = w1 + w2;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying float vWave;
      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        // Analytische Wellen-Normale fuer glitzernde Kuestenreflexion
        float nx = cos(vWorldPos.x * 0.14 + uTime * 1.3) * 0.14 + sin(vWorldPos.z * 0.22 - uTime * 1.7) * 0.07;
        float nz = sin(vWorldPos.z * 0.13 - uTime * 1.1) * 0.14 + cos(vWorldPos.x * 0.19 + uTime * 1.4) * 0.07;
        vec3 n = normalize(vec3(nx, 1.0, nz));
        float fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 3.4);
        vec3 deepSea = vec3(0.02, 0.17, 0.25);
        vec3 turquoise = vec3(0.06, 0.38, 0.42);
        vec3 skyReflect = vec3(0.56, 0.78, 0.84);
        vec3 sunDir = normalize(vec3(0.62, 0.42, 0.65));
        vec3 halfV = normalize(sunDir + viewDir);
        float spec = pow(max(dot(n, halfV), 0.0), 96.0) * 1.15;
        // Wobble-FX Wasser-Shader: Tiefen-Absorption, Caustic-Netz & Kuesten-Gischt
        float c1 = sin(vWorldPos.x * 0.18 + uTime * 1.1) * cos(vWorldPos.z * 0.16 - uTime * 0.9);
        float c2 = sin((vWorldPos.x + vWorldPos.z) * 0.14 - uTime * 1.4);
        float caustics = smoothstep(0.55, 0.95, abs(c1 + c2) * 0.5);
        float shallowMask = smoothstep(380.0, 165.0, vWorldPos.x);
        vec3 col = mix(deepSea, turquoise, clamp(shallowMask * 0.65 + vWave * 0.35 + 0.25, 0.0, 1.0));
        col += vec3(0.18, 0.52, 0.48) * caustics * (0.28 + shallowMask * 0.42);
        col = mix(col, skyReflect, clamp(fresnel * 0.82, 0.0, 0.88));
        col += vec3(1.0, 0.94, 0.78) * spec;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  }));
  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.position.set(580, -1.6, 0);
  oceanMesh.name = "Jungle_CoastalOcean";
  group.add(oceanMesh);

  // 5. Regennasser, dunkler Kuesten-Asphalt (Glanz ueber RoughnessMap + Shader, KEINE 2D-Pfuetzen!)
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
    rPos.push(p.x - p.nx * hw, p.y + 0.14, p.z - p.nz * hw, p.x + p.nx * hw, p.y + 0.14, p.z + p.nz * hw);
    rUv.push(0, p.s * 0.12, 1, p.s * 0.12);
    const a0 = i * 2, a1 = i * 2 + 1, b0 = j * 2, b1 = j * 2 + 1;
    rIdx.push(a0, b0, a1, a1, b0, b1);

    for (const side of [-1, 1]) {
      const b = (i * 2 + (side < 0 ? 0 : 1)) * 2;
      const nb = (j * 2 + (side < 0 ? 0 : 1)) * 2;
      curbPos.push(p.x + p.nx * side * (hw - 0.04), p.y + 0.02, p.z + p.nz * side * (hw - 0.04));
      curbPos.push(p.x + p.nx * side * (hw + 0.85), p.y + 0.14, p.z + p.nz * side * (hw + 0.85));
      curbUv.push(0, p.s * 0.16, 1, p.s * 0.16);
      if (side > 0) curbIdx.push(b, b + 1, nb, b + 1, nb + 1, nb);
      else curbIdx.push(b, nb, b + 1, b + 1, nb, nb + 1);

      const eIn = hw - 0.25, eOut = hw - 0.12;
      edgePos.push(p.x + p.nx * side * eIn, p.y + 0.044, p.z + p.nz * side * eIn);
      edgePos.push(p.x + p.nx * side * eOut, p.y + 0.044, p.z + p.nz * side * eOut);
      if (side > 0) edgeIdx.push(b, b + 1, nb, b + 1, nb + 1, nb);
      else edgeIdx.push(b, nb, b + 1, b + 1, nb, nb + 1);
    }

    if (i % 10 < 5) {
      const q = road[j];
      const baseV = centerPos.length / 3;
      const cw = 0.09;
      centerPos.push(
        p.x - p.nx * cw, p.y + 0.160, p.z - p.nz * cw,
        p.x + p.nx * cw, p.y + 0.160, p.z + p.nz * cw,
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
    color: 0x262d30,
    roughness: 0.82,
    metalness: 0.04,
    envMapIntensity: 0.55,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  }));
  roadMat.normalScale.set(0.38, 0.38);
  roadMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWetness = wetUniforms.uWetness;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vJRWorld;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvJRWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uWetness;
        varying vec3 vJRWorld;
        float jrHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float jrNoise(vec2 p){
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(jrHash(i), jrHash(i + vec2(1.0, 0.0)), f.x), mix(jrHash(i + vec2(0.0, 1.0)), jrHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }`,
      )
      .replace(
        "#include <map_fragment>",
        `#ifdef USE_MAP
          vec2 rUv2 = mat2(0.7986, -0.6018, 0.6018, 0.7986) * (vMapUv * 0.47) + vec2(0.19, 0.53);
          float rMac = jrNoise(vJRWorld.xz * 0.06) * 0.65 + jrNoise(vJRWorld.xz * 0.19) * 0.35;
          vec4 sampledDiffuseColor = mix(texture2D(map, vMapUv), texture2D(map, rUv2), smoothstep(0.25, 0.75, rMac));
          diffuseColor *= sampledDiffuseColor;
        #endif`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        float wetVar = jrNoise(vJRWorld.xz * 0.075) * 0.65 + jrNoise(vJRWorld.xz * 0.24) * 0.35;
        roughnessFactor = mix(roughnessFactor, mix(0.16, 0.48, wetVar), uWetness * 0.85);`,
      );
  };
  roadMat.customProgramCacheKey = () => "jungle-road-dualscale-v2";
  applyPbrToMaterial(roadMat, biomeBase, "asphalt", 1, 1, loadedTextures);

  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.name = "Jungle_WetAsphalt";
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  const curbGeo = trackGeo(new THREE.BufferGeometry());
  curbGeo.setAttribute("position", new THREE.Float32BufferAttribute(curbPos, 3));
  curbGeo.setAttribute("uv", new THREE.Float32BufferAttribute(curbUv, 2));
  curbGeo.setIndex(curbIdx);
  curbGeo.computeVertexNormals();
  setUV2(curbGeo);
  const mossRockMat = trackMat(pbrMaterial(assets.cobble, { color: 0x677260, roughness: 0.84, metalness: 0.02 }));
  mossRockMat.normalScale.set(1.05, 1.05);
  applyPbrToMaterial(mossRockMat, biomeBase, "rock", 2, 2, loadedTextures);
  const curbMesh = new THREE.Mesh(curbGeo, mossRockMat);
  curbMesh.name = "Jungle_MossyCurb";
  curbMesh.receiveShadow = true;
  group.add(curbMesh);

  const edgeGeo = trackGeo(new THREE.BufferGeometry());
  edgeGeo.setAttribute("position", new THREE.Float32BufferAttribute(edgePos, 3));
  edgeGeo.setIndex(edgeIdx);
  edgeGeo.computeVertexNormals();
  const edgeMesh = new THREE.Mesh(edgeGeo, trackMat(new THREE.MeshStandardMaterial({ color: 0xd9e0d4, roughness: 0.8 })));
  edgeMesh.name = "Jungle_EdgeLines";
  group.add(edgeMesh);

  const centerGeo = trackGeo(new THREE.BufferGeometry());
  centerGeo.setAttribute("position", new THREE.Float32BufferAttribute(centerPos, 3));
  centerGeo.setIndex(centerIdx);
  centerGeo.computeVertexNormals();
  const centerMesh = new THREE.Mesh(centerGeo, trackMat(new THREE.MeshStandardMaterial({ color: 0xebc052, roughness: 0.55 })));
  centerMesh.name = "Jungle_CenterLine";
  group.add(centerMesh);

  // 6. Geschwungene tropische Palmen (Stamm + gekruemmte Faecherwedel als InstancedMesh, null Kegel-Baeume!)
  const palmTrunkGeo = trackGeo(makePalmTrunkGeometry());
  const palmCrownGeo = trackGeo(makePalmCrownGeometry());
  const palmTrunkMat = trackMat(pbrMaterial(assets.plaster, { color: 0x6c5844, roughness: 0.92, metalness: 0.0 }));
  const palmCrownMat = trackMat(pbrMaterial(assets.grass, {
    color: 0x2f6b29,
    roughness: 0.68,
    metalness: 0.02,
    side: THREE.DoubleSide,
  }));
  // TreeGen-Muster: sanftes Wind-Wiegen der Palmwedel bei ruhigem Stamm
  palmCrownMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = grassUniforms.uTime;
    shader.uniforms.uWind = grassUniforms.uWind;
    shader.vertexShader = "uniform float uTime;\nuniform float uWind;\n" + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      vec4 pw = instanceMatrix * vec4(transformed, 1.0);
      float frondTip = uv.y * uv.y;
      transformed.x += sin(uTime * 1.8 + pw.x * 0.14 + pw.z * 0.11) * 0.28 * uWind * frondTip;
      transformed.y += cos(uTime * 1.4 + pw.z * 0.16) * 0.12 * uWind * frondTip;`,
    );
  };

  const palmMats: THREE.Matrix4[] = [];
  const mtx = new THREE.Matrix4();
  const posV = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const scl = new THREE.Vector3();

  // Dichter tropischer Palmen-Korridor direkt links & rechts der Regenwald-Strasse (Forza-Horizon-5-Dichte!)
  for (let k = 0; k < road.length && palmMats.length < 112; k += 5) {
    const p = road[k];
    for (const side of [-1, 1]) {
      if (hash2(k, side + 11, 401) > 0.78) continue;
      const off = ROAD_HALF_W + 2.8 + hash2(k, side + 13, 402) * 14.5;
      const x = p.x + p.nx * side * off;
      const z = p.z + p.nz * side * off;
      if (Math.abs(x) > WORLD_HALF - 12 || Math.abs(z) > WORLD_HALF - 12) continue;
      if (roadIndex.nearest(x, z).d < ROAD_HALF_W + 2.4) continue;
      const y = heightAt(x, z) - 0.35;
      if (y < 0.4) continue;
      const sc = 0.92 + hash2(k, side + 15, 403) * 0.62;
      const lean = -side * (0.06 + hash2(k, side + 17, 404) * 0.12);
      palmMats.push(mtx.compose(
        posV.set(x, y, z),
        quat.setFromEuler(eul.set(lean, hash2(k, side + 19, 405) * Math.PI * 2, (hash2(k, side + 21, 406) - 0.5) * 0.12)),
        scl.set(sc, sc * (0.95 + hash2(k, side + 23, 407) * 0.38), sc),
      ).clone());
    }
  }

  const palmTrunkInst = new THREE.InstancedMesh(palmTrunkGeo, palmTrunkMat, palmMats.length);
  const palmCrownInst = new THREE.InstancedMesh(palmCrownGeo, palmCrownMat, palmMats.length);
  palmTrunkInst.name = "Jungle_PalmTrunks";
  palmCrownInst.name = "Jungle_PalmCrowns";
  palmTrunkInst.castShadow = false;
  palmCrownInst.castShadow = false;
  palmTrunkInst.receiveShadow = true;
  palmMats.forEach((m, i) => {
    palmTrunkInst.setMatrixAt(i, m);
    palmCrownInst.setMatrixAt(i, m);
  });
  palmTrunkInst.instanceMatrix.needsUpdate = true;
  palmCrownInst.instanceMatrix.needsUpdate = true;
  group.add(palmTrunkInst, palmCrownInst);

  // 7. Tropische Farn- & Unterholz-Cluster (InstancedMesh)
  const fernGeo = trackGeo(makeFernClusterGeometry());
  const fernTex = makeAlphaFernFrondTexture();
  loadedTextures.push(fernTex);
  const fernMat = trackMat(new THREE.MeshStandardMaterial({
    map: fernTex,
    alphaTest: 0.38,
    color: 0xd8f0cc,
    roughness: 0.68,
    metalness: 0.02,
    side: THREE.DoubleSide,
  }));
  // Grassworks-Muster: GPU-Wind + interaktive Fahrzeug-Biegung
  fernMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = grassUniforms.uTime;
    shader.uniforms.uCar = grassUniforms.uCar;
    shader.uniforms.uWind = grassUniforms.uWind;
    shader.vertexShader = "uniform float uTime;\nuniform vec3 uCar;\nuniform float uWind;\n" + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      vec4 fw = instanceMatrix * vec4(transformed, 1.0);
      float stiff = uv.y * uv.y;
      transformed.x += sin(uTime * 2.4 + fw.x * 0.22 + fw.z * 0.18) * 0.18 * uWind * stiff;
      vec2 away = fw.xz - uCar.xz;
      float dist = length(away);
      float push = smoothstep(3.8, 0.8, dist) * stiff * 0.72;
      transformed.xz += normalize(away + vec2(0.001)) * push;`,
    );
  };
  const fernMats: THREE.Matrix4[] = [];
  // Dichte Riesen-Farne direkt am Regenwald-Strassenrand!
  for (let k = 0; k < road.length && fernMats.length < 140; k += 3) {
    const p = road[k];
    for (const side of [-1, 1]) {
      if (hash2(k, side + 31, 509) > 0.76) continue;
      const off = ROAD_HALF_W + 1.8 + hash2(k, side + 33, 510) * 9.0;
      const x = p.x + p.nx * side * off;
      const z = p.z + p.nz * side * off;
      if (Math.abs(x) > WORLD_HALF - 10 || Math.abs(z) > WORLD_HALF - 10) continue;
      if (roadIndex.nearest(x, z).d < ROAD_HALF_W + 1.6) continue;
      const y = heightAt(x, z) - 0.12;
      if (y < 0.3) continue;
      const sc = 1.05 + hash2(k, side + 35, 511) * 1.15;
      fernMats.push(mtx.compose(posV.set(x, y, z), quat.setFromEuler(eul.set(0, hash2(k, side + 37, 512) * Math.PI * 2, 0)), scl.set(sc, sc, sc)).clone());
    }
  }
  const fernInst = new THREE.InstancedMesh(fernGeo, fernMat, fernMats.length);
  fernInst.name = "Jungle_FernClusters";
  fernMats.forEach((m, i) => fernInst.setMatrixAt(i, m));
  fernInst.instanceMatrix.needsUpdate = true;
  group.add(fernInst);

  // 8. Moosbewachsene Vulkanfels-Bloecke (InstancedMesh)
  const rockGeo = trackGeo(makeVolcanicBoulderGeometry());
  const rockMats: THREE.Matrix4[] = [];
  // Moosbewachsene Vulkanfels-Bloecke direkt entlang der Strassenboeschung
  for (let k = 0; k < road.length && rockMats.length < 70; k += 8) {
    const p = road[k];
    for (const side of [-1, 1]) {
      if (hash2(k, side + 41, 613) > 0.65) continue;
      const off = ROAD_HALF_W + 3.2 + hash2(k, side + 43, 614) * 11.0;
      const x = p.x + p.nx * side * off;
      const z = p.z + p.nz * side * off;
      if (Math.abs(x) > WORLD_HALF - 12 || Math.abs(z) > WORLD_HALF - 12) continue;
      if (roadIndex.nearest(x, z).d < ROAD_HALF_W + 2.6) continue;
      const y = heightAt(x, z) - 0.45;
      const sx = 1.1 + hash2(k, side + 45, 615) * 2.2;
      const sy = 0.8 + hash2(k, side + 47, 616) * 1.8;
      const sz = 1.1 + hash2(k, side + 49, 617) * 2.2;
      rockMats.push(mtx.compose(posV.set(x, y, z), quat.setFromEuler(eul.set(hash2(k, side + 51, 618) * 0.35, hash2(k, side + 53, 619) * Math.PI * 2, 0)), scl.set(sx, sy, sz)).clone());
    }
  }
  const rockInst = new THREE.InstancedMesh(rockGeo, mossRockMat, rockMats.length);
  rockInst.name = "Jungle_MossyBoulders";
  rockInst.castShadow = false;
  rockInst.receiveShadow = true;
  rockMats.forEach((m, i) => rockInst.setMatrixAt(i, m));
  rockInst.instanceMatrix.needsUpdate = true;
  group.add(rockInst);

  // 9. Kuesten-Leitplanken an steilen Kurven (InstancedMesh)
  const railPostGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.95, 0.14));
  const railBeamGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.24, 3.6));
  const railMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x5c6460, roughness: 0.48, metalness: 0.72 }));
  const postList: THREE.Matrix4[] = [];
  const beamList: THREE.Matrix4[] = [];
  for (let i = 0; i < nRoad; i += 4) {
    const p = road[i];
    if (Math.abs(p.curv) < 0.01 && p.x < 95) continue;
    const side = p.x >= 95 ? 1 : p.curv > 0 ? -1 : 1;
    const ox = p.x + p.nx * side * (hw + 0.68);
    const oz = p.z + p.nz * side * (hw + 0.68);
    const yaw = Math.atan2(p.tx, p.tz);
    postList.push(mtx.compose(posV.set(ox, p.y + 0.44, oz), quat.setFromEuler(eul.set(0, yaw, 0)), scl.set(1, 1, 1)).clone());
    beamList.push(mtx.compose(posV.set(ox, p.y + 0.68, oz), quat.setFromEuler(eul.set(0, yaw, 0)), scl.set(1, 1, 1)).clone());
  }
  if (postList.length > 0) {
    const postInst = new THREE.InstancedMesh(railPostGeo, railMat, postList.length);
    const beamInst = new THREE.InstancedMesh(railBeamGeo, railMat, beamList.length);
    postInst.name = "Jungle_GuardrailPosts";
    beamInst.name = "Jungle_GuardrailBeams";
    postList.forEach((m, i) => postInst.setMatrixAt(i, m));
    beamList.forEach((m, i) => beamInst.setMatrixAt(i, m));
    postInst.instanceMatrix.needsUpdate = true;
    beamInst.instanceMatrix.needsUpdate = true;
    group.add(postInst, beamInst);
  }

  // 10. Nebelschlucht-Schwaden (InstancedMesh) & Strassenlaternen
  const mistTex = makeSoftMistTex();
  const glowTex = makeWarmGlowTex();
  loadedTextures.push(mistTex, glowTex);

  const mistGeo = trackGeo(new THREE.PlaneGeometry(26, 9));
  const mistMat = trackMat(new THREE.MeshBasicMaterial({
    map: mistTex,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
  const mistCount = 24;
  const mistInst = new THREE.InstancedMesh(mistGeo, mistMat, mistCount);
  mistInst.name = "Jungle_GorgeMist";
  for (let i = 0; i < mistCount; i++) {
    const a = (i / mistCount) * Math.PI * 2;
    const rad = 14 + hash2(i, 1, 808) * 58;
    const mx = -15 + Math.cos(a) * rad;
    const mz = 10 + Math.sin(a) * rad;
    const my = heightAt(mx, mz) + 3.8 + hash2(i, 2, 808) * 4.2;
    mistInst.setMatrixAt(i, mtx.compose(posV.set(mx, my, mz), quat.setFromEuler(eul.set(0, a + 0.5, 0)), scl.set(1 + hash2(i, 3, 808) * 0.7, 1, 1)));
  }
  mistInst.instanceMatrix.needsUpdate = true;
  group.add(mistInst);

  const lampPositions: THREE.Vector3[] = [];
  const lampCount = 38;
  const lampPoleGeo = trackGeo(new THREE.CylinderGeometry(0.05, 0.07, 4.4, 6));
  const lampHeadGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.12, 0.22));
  const lampGlowGeo = trackGeo(new THREE.PlaneGeometry(1.15, 1.15));
  const lampPoleMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x38423c, roughness: 0.65, metalness: 0.5 }));
  const lampHeadMaterial = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffe2a8,
    emissive: 0xffb85c,
    emissiveIntensity: 0.40,
    roughness: 0.35,
  }));
  const lampGlowMat = trackMat(new THREE.MeshBasicMaterial({
    map: glowTex,
    transparent: true,
    opacity: 0.52,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));

  const lampPoleInst = new THREE.InstancedMesh(lampPoleGeo, lampPoleMat, lampCount);
  const lampHeadInst = new THREE.InstancedMesh(lampHeadGeo, lampHeadMaterial, lampCount);
  const lampGlows = new THREE.InstancedMesh(lampGlowGeo, lampGlowMat, lampCount);
  lampPoleInst.name = "Jungle_LampPoles";
  lampHeadInst.name = "Jungle_LampHeads";
  lampGlows.name = "Jungle_LampGlows";

  for (let k = 0; k < lampCount; k++) {
    const idx = Math.floor((k / lampCount) * nRoad) % nRoad;
    const p = road[idx];
    const side = k % 2 === 0 ? -1 : 1;
    const lx = p.x + p.nx * side * (hw + 1.15);
    const lz = p.z + p.nz * side * (hw + 1.15);
    const yaw = Math.atan2(p.tx, p.tz);
    lampPositions.push(new THREE.Vector3(lx, p.y + 4.3, lz));
    lampPoleInst.setMatrixAt(k, mtx.compose(posV.set(lx, p.y + 2.2, lz), quat.setFromEuler(eul.set(0, yaw, 0)), scl.set(1, 1, 1)));
    lampHeadInst.setMatrixAt(k, mtx.compose(posV.set(lx - p.nx * side * 0.25, p.y + 4.38, lz - p.nz * side * 0.25), quat.setFromEuler(eul.set(0, yaw, 0)), scl.set(1, 1, 1)));
    lampGlows.setMatrixAt(k, mtx.compose(posV.set(lx - p.nx * side * 0.25, p.y + 4.25, lz - p.nz * side * 0.25), quat.setFromEuler(eul.set(0, yaw, 0)), scl.set(1, 1, 1)));
  }
  lampPoleInst.instanceMatrix.needsUpdate = true;
  lampHeadInst.instanceMatrix.needsUpdate = true;
  lampGlows.instanceMatrix.needsUpdate = true;
  group.add(lampPoleInst, lampHeadInst, lampGlows);

  // Spawns
  const pickSpawn = (frac: number) => {
    const p = road[Math.floor(frac * nRoad) % nRoad];
    return { pos: new THREE.Vector3(p.x, p.y, p.z), h: Math.atan2(p.tx, p.tz) };
  };
  const sp1 = pickSpawn(0.08);
  const sp2 = pickSpawn(0.42);
  let highIdx = 0;
  for (let i = 0; i < nRoad; i++) if (road[i].y > road[highIdx].y) highIdx = i;
  const sp3 = { pos: new THREE.Vector3(road[highIdx].x, road[highIdx].y, road[highIdx].z), h: Math.atan2(road[highIdx].tx, road[highIdx].tz) };

  const update = (dt: number, carPos: THREE.Vector3) => {
    grassUniforms.uTime.value += dt;
    grassUniforms.uCar.value.copy(carPos);
    sky.uniforms.uTime.value += dt;
    oceanUniforms.uTime.value += dt;
    sky.mesh.position.copy(carPos);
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
      scene.fog = new THREE.FogExp2(0xbcc0a2, 0.0022); // ADAS-232 warmer tropischer Licht-Dunst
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

  stats.palms = palmMats.length;
  stats.ferns = fernMats.length;
  stats.boulders = rockMats.length;
  stats.guardrails = postList.length;
  stats.lamps = lampCount;
  stats.mistCards = mistCount;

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
    const startIdx = Math.floor(0.08 * nR) % nR;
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
    if (false) {
      for (let k = 0; k < 2; k++) {
        const r = road[(startIdx + 1 + k * 2) % nR];
        const lat = ROAD_HALF_W + 4.6;
        crates.push({ x: r.x + r.nx * lat, z: r.z + r.nz * lat, rot: Math.atan2(r.tx, r.tz) + 0.2 + k * 0.5, s: 1 });
      }
    }
    placeFelixProp("ph_rock_07_cc0.glb", rockA, "Jungle" + "Rock07", 1.9, undefined);
    placeFelixProp("ph_rock_09_cc0.glb", rockB, "Jungle" + "Rock09", 2.3, undefined);
    placeFelixProp("simready_cone.glb", cones, "Jungle" + "Cone", 0.72);
    placeFelixProp("simready_barrel.glb", barrels, "Jungle" + "Barrel", 0.95);
    placeFelixProp("simready_crate.glb", crates, "Jungle" + "Crate", 0.8);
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
