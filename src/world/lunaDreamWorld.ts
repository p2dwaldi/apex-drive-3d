import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { createSoftCircleSpriteTexture } from "../render/softSprite";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { LoadedAssets, fbm, hash2 } from "./assets";
import { RoadSample, WorldRefs, ROAD_HALF_W, WORLD_HALF } from "./swissWorld";

/**
 * ASTRALIS: Prismen-Symphonie der Unendlichkeit
 * Lunas grenzeloses, animiertes HDR-Geheim-Meisterwerk.
 *
 * 100 % WorldRefs-kompatibles Drop-in-Modul:
 * - ~1'350 m technische High-Speed-Traumstrecke (S-Kurven, Hoehenpaesse, Schikanen, Apex-Geraden)
 * - Liquid-Prism Mirror-Obsidian Asphalt mit hochfrequenter Normal-Mikrostruktur & animiertem GLSL-Shader
 * - Full-Spectrum animierter HDR-Kosmos-Himmel (Twin-Core Spiralgalaxie, Supernova-Finsternis, 3D-Aurora, Ringmond)
 * - 14 gigantische gegenlaeufig rotierende Himmels-Astrolabium- & Prismen-Ringportale ueber der Strecke
 * - Schwebende facettierte Kristall-Kathedralen & invertierte Megalithen (opake Kristall-Shader)
 * - Animierte Liquid-Light-Wasserfall-Kaskaden ueber den Schluchten
 * - 600 reaktive Sternenstaub- & Prismenfunken-Partikel + biolumineszente Glas-Orchideen
 */

export interface LunaDreamWorldRefs extends WorldRefs {
  hdriUrl: string;
  skyDome: THREE.Mesh;
  applyBiomeEnvironment: (renderer: THREE.WebGLRenderer, scene: THREE.Scene) => Promise<THREE.Texture | null>;
  dispose: () => void;
}

const ASTRALIS_LOOP: [number, number][] = [
  [-20, 178],
  [58, 174],
  [132, 146],
  [176, 92],
  [158, 34],
  [112, 12],
  [156, -34],
  [178, -98],
  [134, -158],
  [64, -176],
  [6, -138],
  [-48, -174],
  [-124, -162],
  [-174, -108],
  [-164, -44],
  [-116, -12],
  [-168, 38],
  [-174, 106],
  [-128, 160],
  [-74, 176],
];

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function setUV2(g: THREE.BufferGeometry): void {
  const uv = g.getAttribute("uv");
  if (uv) g.setAttribute("uv2", new THREE.BufferAttribute(new Float32Array(uv.array), 2));
}

function buildAstralisRoad(): { samples: RoadSample[]; length: number } {
  const curve = new THREE.CatmullRomCurve3(
    ASTRALIS_LOOP.map(([x, z]) => new THREE.Vector3(x, 0, z)),
    true,
    "centripetal",
    0.5,
  );
  const N = 1100;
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
    samples[i].y =
      6.4 * Math.sin(t * Math.PI * 2 + 0.35) +
      3.1 * Math.sin(t * Math.PI * 6 + 1.5) +
      1.35 * Math.cos(t * Math.PI * 10 + 0.7) +
      8.5;
  }
  for (let k = 0; k < 26; k++) {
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
      const key = (cx + 4096) * 8192 + (cz + 4096);
      let arr = this.map.get(key);
      if (!arr) {
        arr = [];
        this.map.set(key, arr);
      }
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
        const arr = this.map.get((cx + dx + 4096) * 8192 + (cz + dz + 4096));
        if (!arr) continue;
        for (let k = 0; k < arr.length; k++) {
          const i = arr[k];
          const p = this.road[i];
          const d2 = (x - p.x) * (x - p.x) + (z - p.z) * (z - p.z);
          if (d2 < bestD2) {
            bestD2 = d2;
            bestIdx = i;
          }
        }
      }
    }
    if (bestD2 === Infinity) {
      for (let i = 0; i < this.road.length; i += 4) {
        const p = this.road[i];
        const d2 = (x - p.x) * (x - p.x) + (z - p.z) * (z - p.z);
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = i;
        }
      }
    }
    const m = this.road.length;
    let bd = Math.sqrt(bestD2);
    for (const j of [(bestIdx - 1 + m) % m, bestIdx]) {
      const a = this.road[j];
      const b = this.road[(j + 1) % m];
      const vx = b.x - a.x;
      const vz = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((x - a.x) * vx + (z - a.z) * vz) / (vx * vx + vz * vz || 1)));
      const d = Math.hypot(x - (a.x + vx * t), z - (a.z + vz * t));
      if (d < bd) bd = d;
    }
    return { d: bd, idx: bestIdx };
  }
}

function createMicroReliefNormalTex(size: number, strength: number, seed: number): THREE.DataTexture {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const coarse = fbm(u * 6, v * 6, 6, 4, seed);
      const mid = fbm(u * 14, v * 14, 14, 3, seed + 31);
      const fine = fbm(u * 28, v * 28, 28, 2, seed + 97);
      h[y * size + x] = coarse * 0.52 + mid * 0.34 + fine * 0.14;
    }
  }
  const data = new Uint8Array(size * size * 4);
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const inv = 1.0 / Math.hypot(nx, ny, nz);
      const i = (y * size + x) * 4;
      data[i] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createRadialGlowTex(size = 64): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const r = Math.hypot(dx, dy);
      const core = Math.exp(-r * r * 5.2);
      const halo = Math.pow(Math.max(0, 1.0 - r), 2.2) * 0.55;
      const v = Math.min(1, core + halo);
      const i = (y * size + x) * 4;
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = Math.round(v * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}


function makeMarbleColumnGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const push = (g: THREE.BufferGeometry) => { parts.push(g.index ? g.toNonIndexed() : g); };
  const base1 = new THREE.CylinderGeometry(1.42, 1.58, 0.36, 16, 1, false);
  base1.translate(0, 0.18, 0);
  push(base1);
  const base2 = new THREE.CylinderGeometry(1.16, 1.34, 0.30, 16, 1, false);
  base2.translate(0, 0.51, 0);
  push(base2);
  const shaft = new THREE.CylinderGeometry(0.70, 0.84, 7.2, 32, 3, false);
  shaft.translate(0, 0.66 + 3.6, 0);
  const pos = shaft.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ang = Math.atan2(z, x);
    const flute = 1 + 0.065 * Math.cos(ang * 16);
    pos.setXYZ(i, x * flute, y, z * flute);
  }
  shaft.computeVertexNormals();
  push(shaft);
  const neck = new THREE.CylinderGeometry(0.86, 0.72, 0.26, 16, 1, false);
  neck.translate(0, 8.0, 0);
  push(neck);
  const merged = mergeGeometries(parts, false)!;
  parts.forEach((g) => g.dispose());
  const uv = merged.getAttribute("uv");
  if (uv && !merged.getAttribute("uv2")) merged.setAttribute("uv2", new THREE.BufferAttribute(new Float32Array(uv.array as ArrayLike<number>), 2));
  return merged;
}

function makeMarbleCapitalGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const push = (g: THREE.BufferGeometry) => { parts.push(g.index ? g.toNonIndexed() : g); };
  const cap = new THREE.CylinderGeometry(1.22, 0.92, 0.38, 16, 1, false);
  cap.translate(0, 8.32, 0);
  push(cap);
  const abacus = new THREE.CylinderGeometry(1.28, 1.22, 0.16, 8, 1, false);
  abacus.translate(0, 8.58, 0);
  push(abacus);
  const merged = mergeGeometries(parts, false)!;
  parts.forEach((g) => g.dispose());
  return merged;
}

function makeCrystalFinialGeometry(): THREE.BufferGeometry {
  const gem = new THREE.OctahedronGeometry(0.62, 0);
  gem.scale(0.72, 1.55, 0.72);
  gem.translate(0, 9.55, 0);
  const flat = gem.index ? gem.toNonIndexed() : gem;
  flat.computeVertexNormals();
  return flat;
}

function makeCrystalCathedralGeometry(): THREE.BufferGeometry {
  const geos: THREE.BufferGeometry[] = [];
  const specs: [number, number, number, number, number, number, number][] = [
    [0.0, 0.0, 0.0, 1.55, 0.16, 13.5, 0.0],
    [1.35, -0.6, 0.65, 0.92, 0.12, 8.6, -0.14],
    [-1.25, -0.5, 0.72, 0.88, 0.10, 7.8, 0.16],
    [0.45, -0.8, -1.25, 0.98, 0.14, 9.4, 0.09],
    [-0.75, -1.2, -0.95, 0.72, 0.10, 5.8, -0.18],
  ];
  for (const [ox, oy, oz, rBot, rTop, h, tz] of specs) {
    const shaft = new THREE.CylinderGeometry(rTop, rBot, h, 6, 1, false);
    shaft.translate(0, h * 0.5, 0);
    const tip = new THREE.ConeGeometry(rTop * 1.15, h * 0.24, 6, 1);
    tip.translate(0, h + h * 0.12, 0);
    const merged = mergeGeometries([shaft, tip], false);
    shaft.dispose();
    tip.dispose();
    if (!merged) continue;
    merged.rotateZ(tz);
    merged.rotateY(ox * 0.9 + oz * 1.3);
    merged.translate(ox, oy, oz);
    const faceted = merged.toNonIndexed();
    merged.dispose();
    faceted.computeVertexNormals();
    geos.push(faceted);
  }
  const out = mergeGeometries(geos, false)!;
  geos.forEach((g) => g.dispose());
  return out;
}

function makeFloatingMegalithGeometry(): THREE.BufferGeometry {
  const top = new THREE.CylinderGeometry(2.6, 3.1, 2.2, 7, 1);
  top.translate(0, 1.1, 0);
  const tail = new THREE.ConeGeometry(3.1, 8.8, 7, 1);
  tail.rotateX(Math.PI);
  tail.translate(0, -4.4, 0);
  const crown = new THREE.ConeGeometry(1.15, 3.6, 6, 1);
  crown.translate(0.5, 3.9, -0.3);
  const crown2 = new THREE.ConeGeometry(0.78, 2.6, 6, 1);
  crown2.translate(-0.9, 3.3, 0.5);
  const merged = mergeGeometries([top, tail, crown, crown2], false)!;
  top.dispose();
  tail.dispose();
  crown.dispose();
  crown2.dispose();
  const faceted = merged.toNonIndexed();
  merged.dispose();
  faceted.computeVertexNormals();
  return faceted;
}

function makeCrystalOrchidGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const core = new THREE.OctahedronGeometry(0.22, 0);
  core.scale(0.75, 2.4, 0.75);
  core.translate(0, 0.72, 0);
  parts.push(core);
  for (let p = 0; p < 5; p++) {
    const a = (p / 5) * Math.PI * 2;
    const petal = new THREE.PlaneGeometry(0.36, 1.08, 1, 3);
    const pos = petal.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i) + 0.54;
      const t = y / 1.08;
      const taper = Math.sin(Math.pow(Math.max(0, t), 0.75) * Math.PI);
      pos.setX(i, x * (0.35 + 0.95 * taper));
      pos.setY(i, y);
      pos.setZ(i, Math.pow(Math.max(0, t), 1.7) * 0.48 - Math.abs(x) * 0.25);
    }
    petal.rotateX(0.22);
    petal.rotateY(a);
    petal.translate(0, 0.06, 0);
    petal.computeVertexNormals();
    const nonIdx = petal.toNonIndexed(); petal.dispose(); parts.push(nonIdx);
  }
  const merged = mergeGeometries(parts, false)!;
  parts.forEach((g) => g.dispose());
  return merged;
}

function buildAstralisSkyDome(): { mesh: THREE.Mesh; uniforms: { uTime: { value: number } } } {
  const uniforms = { uTime: { value: 0 } };
  const geo = new THREE.SphereGeometry(760, 48, 32);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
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
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm2(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 4; i++) {
          v += a * noise2(p);
          p = rot * p * 2.03;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        float elev = d.y;

        vec3 zenithCol = vec3(0.012, 0.016, 0.055);
        vec3 midCol    = vec3(0.045, 0.028, 0.125);
        vec3 horizCol  = vec3(0.50, 0.27, 0.24);
        vec3 horizWarm = vec3(0.66, 0.42, 0.26);
        vec3 col = mix(horizCol, midCol, smoothstep(-0.04, 0.28, elev));
        col = mix(col, zenithCol, smoothstep(0.22, 0.82, elev));
        col = mix(col, horizWarm, exp(-pow(max(elev, 0.0) * 9.0, 2.0)) * 0.55);

        // Rotierende Twin-Core Spiralgalaxie
        vec3 gAxis = normalize(vec3(0.18, 0.86, -0.46));
        vec3 gRight = normalize(cross(gAxis, vec3(0.0, 0.0, 1.0)));
        vec3 gFwd = cross(gRight, gAxis);
        float gProj = dot(d, gAxis);
        if (gProj > 0.05) {
          vec2 gp = vec2(dot(d, gRight), dot(d, gFwd)) / (0.55 + gProj * 0.9);
          float gr = length(gp);
          float ga = atan(gp.y, gp.x) + uTime * 0.065;
          float spiral1 = sin(ga * 2.0 - log(gr + 0.06) * 5.8);
          float spiral2 = sin(ga * 3.0 - log(gr + 0.09) * 4.4 + 1.4);
          float dust = fbm2(gp * 5.5 + vec2(uTime * 0.02, -uTime * 0.015));
          float arms = smoothstep(-0.15, 0.88, spiral1 * 0.65 + spiral2 * 0.35 + (dust - 0.5) * 0.9);
          float discMask = exp(-gr * gr * 3.8) * smoothstep(0.05, 0.42, gProj);
          float coreA = exp(-length(gp - vec2(0.045 * cos(uTime * 0.2), 0.045 * sin(uTime * 0.2))) * 14.0);
          float coreB = exp(-length(gp + vec2(0.045 * cos(uTime * 0.2), 0.045 * sin(uTime * 0.2))) * 15.0);
          vec3 armCol = mix(vec3(0.25, 0.72, 1.15), vec3(1.15, 0.32, 0.88), dust);
          col += armCol * arms * discMask * 0.78;
          col += vec3(1.45, 1.05, 0.55) * coreA * 0.95;
          col += vec3(0.45, 1.25, 1.55) * coreB * 0.82;
        }

        // Mehrschichtige seidige 3D-Liquid-Aurora-Baender
        if (elev > -0.02) {
          float az = atan(d.z, d.x);
          vec2 auv1 = vec2(az * 2.4 + uTime * 0.05, elev * 3.2);
          float wave1 = fbm2(auv1 + vec2(0.0, sin(az * 3.0 + uTime * 0.22) * 0.35));
          float ribbon1 = exp(-pow((elev - 0.22 - (wave1 - 0.5) * 0.24) * 11.5, 2.0));
          float curtain1 = 0.55 + 0.45 * sin(az * 16.0 + wave1 * 9.0 - uTime * 0.45);
          vec3 aurCol1 = mix(vec3(0.08, 1.05, 0.78), vec3(0.32, 0.52, 1.35), smoothstep(0.12, 0.42, elev));
          col += aurCol1 * ribbon1 * curtain1 * 0.72 * smoothstep(-0.02, 0.09, elev);

          vec2 auv2 = vec2(az * 3.1 - uTime * 0.04, elev * 4.0 + 3.1);
          float wave2 = fbm2(auv2 + vec2(cos(az * 2.0 - uTime * 0.18) * 0.3, 0.0));
          float ribbon2 = exp(-pow((elev - 0.36 - (wave2 - 0.5) * 0.22) * 13.0, 2.0));
          vec3 aurCol2 = mix(vec3(1.18, 0.72, 0.18), vec3(0.95, 0.22, 1.10), wave2);
          col += aurCol2 * ribbon2 * (0.5 + 0.5 * wave2) * 0.58 * smoothstep(0.02, 0.16, elev);
        }

        // Eklipse-Supernova-Sonne mit gold-magentafarbener Corona
        vec3 sunDir = normalize(vec3(0.58, 0.26, -0.77));
        float sDot = max(0.0, dot(d, sunDir));
        float sAng = acos(clamp(dot(d, sunDir), -1.0, 1.0));
        float eclipseCore = smoothstep(0.052, 0.058, sAng);
        float coronaRing = exp(-pow((sAng - 0.064) * 46.0, 2.0)) * (1.1 + 0.35 * sin(atan(d.y - sunDir.y, d.x - sunDir.x) * 8.0 + uTime * 0.9));
        float superHalo = pow(sDot, 14.0) * 0.55 + pow(sDot, 64.0) * 0.85;
        vec3 coronaCol = mix(vec3(1.55, 0.88, 0.28), vec3(1.35, 0.25, 0.82), smoothstep(0.05, 0.22, sAng));
        col *= mix(0.05, 1.0, eclipseCore);
        col += coronaCol * coronaRing * 1.35 + vec3(1.1, 0.55, 0.85) * superHalo * 0.65;

        // Zerbrochener kristalliner Ringmond
        vec3 moonDir = normalize(vec3(-0.68, 0.24, 0.69));
        vec3 mRight = normalize(cross(moonDir, vec3(0.0, 1.0, 0.0)));
        vec3 mUp = cross(mRight, moonDir);
        float mDot = dot(d, moonDir);
        if (mDot > 0.85) {
          vec2 mp = vec2(dot(d, mRight), dot(d, mUp));
          float mr = length(mp);
          if (mr < 0.095) {
            float nz = sqrt(max(0.0, 0.095 * 0.095 - mr * mr)) / 0.095;
            vec3 mn = normalize(vec3(mp / 0.095, nz));
            float lit = smoothstep(-0.15, 0.65, dot(mn, normalize(vec3(0.75, 0.35, 0.55))));
            float crack = smoothstep(0.76, 0.88, fbm2(mp * 36.0 + 4.2));
            vec3 moonCol = mix(vec3(0.06, 0.08, 0.16), vec3(0.72, 0.88, 1.15), lit) + vec3(0.35, 0.95, 1.25) * crack * 0.85;
            col = mix(col, moonCol, smoothstep(0.095, 0.089, mr));
          }
          vec2 rp = vec2(mp.x * 0.92 + mp.y * 0.38, -mp.x * 0.38 + mp.y * 0.92);
          float ringR = length(vec2(rp.x, rp.y * 3.4));
          float ringBand = smoothstep(0.115, 0.135, ringR) * smoothstep(0.215, 0.185, ringR);
          float ringBehind = (mr < 0.092 && rp.y > 0.0) ? 0.0 : 1.0;
          float ringShimmer = 0.7 + 0.3 * sin(ringR * 120.0 - uTime * 1.2);
          col += vec3(0.65, 0.88, 1.20) * ringBand * ringBehind * ringShimmer * 0.55;
        }

        // Funkelndes Multi-Depth Sternenfeld
        vec2 suv = vec2(atan(d.z, d.x) * 42.0, asin(clamp(d.y, -1.0, 1.0)) * 42.0);
        vec2 sid = floor(suv);
        vec2 sf = fract(suv) - 0.5;
        float rnd = hash21(sid);
        if (rnd > 0.925 && elev > -0.02) {
          float dist = length(sf - (vec2(hash21(sid + 1.3), hash21(sid + 2.7)) - 0.5) * 0.55);
          float tw = 0.65 + 0.35 * sin(uTime * (2.5 + rnd * 6.0) + rnd * 80.0);
          float star = smoothstep(0.16, 0.015, dist) * tw * smoothstep(-0.02, 0.12, elev);
          vec3 sCol = mix(vec3(0.75, 0.88, 1.25), vec3(1.25, 0.92, 0.65), fract(rnd * 37.1));
          col += sCol * star * 1.35;
        }

        // Felix-Yang backlit volumetric horizon clouds (warm golden-peach rim + cool twilight indigo belly)
        if (elev > 0.01 && elev < 0.48) {
          vec2 cuv = d.xz / (elev + 0.18) * 0.48 + vec2(uTime * 0.006, -uTime * 0.003);
          float c1 = fbm2(cuv * 1.45);
          float c2 = fbm2(cuv * 3.1 + vec2(c1 * 1.2, -c1 * 0.7));
          float cloudDensity = smoothstep(0.46, 0.78, c1 * 0.65 + c2 * 0.45);
          float bandMask = smoothstep(0.01, 0.10, elev) * smoothstep(0.46, 0.18, elev);
          float cAlpha = cloudDensity * bandMask * 0.62;
          float sunAlign = pow(max(0.0, dot(d, sunDir)), 3.0);
          vec3 cloudShadow = vec3(0.14, 0.15, 0.28);
          vec3 cloudLit = mix(vec3(0.76, 0.48, 0.42), vec3(1.12, 0.80, 0.54), sunAlign);
          float rimLit = smoothstep(0.32, 0.76, c2) * (0.45 + 0.55 * sunAlign);
          vec3 cloudCol = mix(cloudShadow, cloudLit, rimLit);
          col = mix(col, cloudCol, cAlpha);
        }

        float fogBand = exp(-abs(elev) * 14.0);
        col += vec3(0.30, 0.16, 0.20) * fogBand * 0.45;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "Astralis_HDRSkyDome";
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

export function buildLunaDreamWorld(_assets: LoadedAssets): LunaDreamWorldRefs {
  const group = new THREE.Group();
  group.name = "LunaDreamWorld_Astralis";

  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];
  const disposableTexs: THREE.Texture[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => { disposableGeos.push(g); return g; };
  const trackMat = <T extends THREE.Material>(m: T): T => { disposableMats.push(m); return m; };
  const trackTex = <T extends THREE.Texture>(t: T): T => { disposableTexs.push(t); return t; };

  const stats: Record<string, number> = {};
  const { samples: road, length: roadLength } = buildAstralisRoad();
  const roadIndex = new RoadIndex(road);
  const nRoad = road.length;
  const hw = ROAD_HALF_W;

  const obsidianNormal = trackTex(createMicroReliefNormalTex(128, 2.8, 19));
  obsidianNormal.repeat.set(3, 96);
  const basaltNormal = trackTex(createMicroReliefNormalTex(128, 3.4, 73));
  basaltNormal.repeat.set(22, 22);
  const crystalNormal = trackTex(createMicroReliefNormalTex(64, 2.2, 137));
  crystalNormal.repeat.set(3, 5);
  const glowTex = trackTex(createRadialGlowTex(64));

  const wetUniforms = { uWetness: { value: 0.92 } };
  const grassUniforms = {
    uTime: { value: 0 },
    uCar: { value: new THREE.Vector3() },
    uWind: { value: 1.0 },
  };
  const dreamTime = { value: 0 };

  // 1. Full-Spectrum HDR Kosmos-Himmel (1 Draw Call)
  const sky = buildAstralisSkyDome();
  trackGeo(sky.mesh.geometry);
  trackMat(sky.mesh.material as THREE.Material);
  group.add(sky.mesh);

  const baseTerrain = (x: number, z: number): number => {
    const r = Math.hypot(x, z);
    const n1 = fbm(x * 0.0075 + 14, z * 0.0075 + 14, 64, 4, 11);
    const n2 = fbm(x * 0.022 + 5, z * 0.022 + 5, 64, 3, 29);
    const raw = (n1 - 0.35) * 18.0 + (n2 - 0.5) * 6.5;
    const terraced = Math.floor(raw * 0.65) / 0.65 + smoothstep(0.15, 0.85, (raw * 0.65) - Math.floor(raw * 0.65)) / 0.65;
    const rim = Math.max(0, r - 180) * 0.24;
    return terraced * 0.72 + rim + 1.5;
  };

  const heightAt = (x: number, z: number): number => {
    const { d, idx } = roadIndex.nearest(x, z);
    const ry = road[idx].y;
    if (d <= hw + 1.35) return ry;
    const blend = smoothstep(hw + 1.35, hw + 15.0, d);
    return ry * (1 - blend) + baseTerrain(x, z) * blend;
  };

  const roadDistance = (x: number, z: number) => roadIndex.nearest(x, z);
  const surfaceAt = (x: number, z: number): "asphalt" | "cobble" | "grass" => {
    const { d } = roadIndex.nearest(x, z);
    if (d <= hw + 0.35) return "asphalt";
    if (d <= hw + 2.2) return "cobble";
    return "grass";
  };

  // 2. Hochfrequentes terrassiertes Basalt-Obsidian-Kristall-Terrain (1 Draw Call)
  {
    const segs = 110;
    const size = WORLD_HALF * 2.2;
    const tGeo = trackGeo(new THREE.PlaneGeometry(size, size, segs, segs));
    tGeo.rotateX(-Math.PI / 2);
    const pos = tGeo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cObsidian = new THREE.Color(0x0c0a18);
    const cAmethyst = new THREE.Color(0x281344);
    const cCyanVein = new THREE.Color(0x1498b8);
    const cGoldRim = new THREE.Color(0x885c24);
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const { d } = roadIndex.nearest(x, z);
      const y = heightAt(x, z);
      pos.setY(i, d < hw + 1.8 ? y - 0.35 * (1 - smoothstep(hw + 0.4, hw + 1.8, d)) : y);
      const ridge = fbm(x * 0.032 + 7, z * 0.032 + 7, 64, 3, 41);
      const vein = smoothstep(0.66, 0.80, fbm(x * 0.048, z * 0.048, 64, 2, 83));
      tmp.copy(cObsidian).lerp(cAmethyst, smoothstep(0.25, 0.78, ridge));
      tmp.lerp(cCyanVein, vein * 0.55);
      if (y > 14.0) tmp.lerp(cGoldRim, smoothstep(14.0, 24.0, y) * 0.45);
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }
    tGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    tGeo.computeVertexNormals();
    setUV2(tGeo);
    const tMat = trackMat(new THREE.MeshStandardMaterial({
      vertexColors: true,
      normalMap: basaltNormal,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughness: 0.84,
      metalness: 0.04,
    }));
    const tMesh = new THREE.Mesh(tGeo, tMat);
    tMesh.name = "Astralis_ObsidianTerrain";
    tMesh.receiveShadow = true;
    group.add(tMesh);
  }

  // 3. 360-Grad zerbrochenes Kristall-Gebirgsmassiv am Fernhorizont (1 Draw Call)
  {
    const radSegs = 128;
    const ringSegs = 10;
    const rMin = WORLD_HALF * 1.04;
    const rMax = 640;
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const cBase = new THREE.Color(0x0c0820);
    const cMid = new THREE.Color(0x3a145e);
    const cPeak = new THREE.Color(0x46b8e8);
    const cGold = new THREE.Color(0xd89638);
    const tmpC = new THREE.Color();
    for (let j = 0; j <= ringSegs; j++) {
      const v = j / ringSegs;
      const r = rMin + (rMax - rMin) * Math.pow(v, 1.25);
      for (let i = 0; i <= radSegs; i++) {
        const ang = (i / radSegs) * Math.PI * 2;
        const x = Math.cos(ang) * r;
        const z = Math.sin(ang) * r;
        const n1 = fbm(Math.cos(ang) * 4.5 + 10, Math.sin(ang) * 4.5 + 10, 32, 4, 53);
        const spire = Math.pow(Math.abs(Math.sin(ang * 14.0 + n1 * 6.0)), 1.6);
        const y = j === 0 ? heightAt(x, z) - 2.0 : 8.0 + smoothstep(0.06, 0.80, v) * (42.0 + spire * 135.0 + n1 * 65.0) - Math.pow(v, 3.0) * 32.0;
        pos.push(x, y, z);
        tmpC.copy(cBase).lerp(cMid, smoothstep(0.08, 0.55, v));
        tmpC.lerp(spire > 0.55 ? cPeak : cGold, smoothstep(0.45, 0.92, v) * 0.65);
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
    hGeo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    hGeo.setIndex(idx);
    hGeo.computeVertexNormals();
    const hMat = trackMat(new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.80,
      metalness: 0.08,
      flatShading: true,
    }));
    const hMesh = new THREE.Mesh(hGeo, hMat);
    hMesh.name = "Astralis_CrystalHorizon";
    hMesh.visible = false; // jagged pitch-black distant crystal massif read as overhead sky shards; removed for clean pastel Felix-Yang sky
    group.add(hMesh);
  }

  // 3b. Reflective Caustic Dream Water Lagoon in low valleys (1 Draw Call, Felix-Yang water & caustics)
  {
    const waterGeo = trackGeo(new THREE.PlaneGeometry(WORLD_HALF * 2.1, WORLD_HALF * 2.1, 1, 1));
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = trackMat(new THREE.MeshPhysicalMaterial({
      color: 0x0b1f38,
      roughness: 0.08,
      metalness: 0.18,
      clearcoat: 0.9,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.68,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
    }));
    waterMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = dreamTime;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;")
        .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `
          #include <common>
          uniform float uTime;
          varying vec3 vWPos;
          float cWave(vec2 p, float t) {
            float w1 = sin(p.x * 0.42 + t * 1.15) * cos(p.y * 0.38 - t * 0.92);
            float w2 = sin((p.x * 0.71 - p.y * 0.64) * 0.55 + t * 1.55);
            float w3 = cos((p.x * 0.31 + p.y * 0.82) * 0.88 - t * 1.25);
            return pow(clamp(0.5 + 0.5 * (w1 * 0.45 + w2 * 0.35 + w3 * 0.20), 0.0, 1.0), 4.0);
          }
        `)
        .replace("#include <emissivemap_fragment>", `
          #include <emissivemap_fragment>
          float caust = cWave(vWPos.xz, uTime) + 0.55 * cWave(vWPos.xz * 1.65 + 7.3, -uTime * 0.8);
          vec3 vDir = normalize(cameraPosition - vWPos);
          float fres = pow(1.0 - max(dot(vDir, vec3(0.0, 1.0, 0.0)), 0.0), 3.0);
          vec3 caustCol = mix(vec3(0.14, 0.72, 0.94), vec3(0.98, 0.74, 0.44), clamp(fres * 0.9, 0.0, 1.0));
          totalEmissiveRadiance += caustCol * caust * 0.24 + vec3(0.28, 0.46, 0.72) * fres * 0.16;
        `);
    };
    const waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.name = "Astralis_CausticLagoon";
    waterMesh.position.y = 1.15;
    waterMesh.receiveShadow = true;
    group.add(waterMesh);
  }

  // 4. Liquid-Prism Mirror-Obsidian Track + Biolumineszente Randbaender + Goldene Speed-Chevrons (3 Draw Calls)
  {
    const rPos: number[] = [];
    const rUv: number[] = [];
    const rIdx: number[] = [];
    const edgePos: number[] = [];
    const edgeUv: number[] = [];
    const edgeIdx: number[] = [];
    const chevPos: number[] = [];
    const chevUv: number[] = [];
    const chevIdx: number[] = [];
    for (let i = 0; i < nRoad; i++) {
      const p = road[i];
      const j = (i + 1) % nRoad;
      rPos.push(p.x - p.nx * hw, p.y + 0.03, p.z - p.nz * hw, p.x + p.nx * hw, p.y + 0.03, p.z + p.nz * hw);
      rUv.push(0, p.s * 0.09, 1, p.s * 0.09);
      const a0 = i * 2, a1 = i * 2 + 1, b0 = j * 2, b1 = j * 2 + 1;
      rIdx.push(a0, b0, a1, a1, b0, b1);
      for (const side of [-1, 1]) {
        const b = (i * 2 + (side < 0 ? 0 : 1)) * 2;
        const nb = (j * 2 + (side < 0 ? 0 : 1)) * 2;
        const eIn = hw - 0.30;
        const eOut = hw - 0.06;
        edgePos.push(p.x + p.nx * side * eIn, p.y + 0.048, p.z + p.nz * side * eIn);
        edgePos.push(p.x + p.nx * side * eOut, p.y + 0.048, p.z + p.nz * side * eOut);
        edgeUv.push(side < 0 ? 0 : 1, p.s * 0.06, side < 0 ? 0 : 1, p.s * 0.06);
        if (side > 0) edgeIdx.push(b, b + 1, nb, b + 1, nb + 1, nb);
        else edgeIdx.push(b, nb, b + 1, b + 1, nb, nb + 1);
      }
      const cw = 0.72;
      chevPos.push(p.x - p.nx * cw, p.y + 0.045, p.z - p.nz * cw, p.x + p.nx * cw, p.y + 0.045, p.z + p.nz * cw);
      chevUv.push(0, p.s * 0.14, 1, p.s * 0.14);
      chevIdx.push(a0, b0, a1, a1, b0, b1);
    }
    const roadGeo = trackGeo(new THREE.BufferGeometry());
    roadGeo.setAttribute("position", new THREE.Float32BufferAttribute(rPos, 3));
    roadGeo.setAttribute("uv", new THREE.Float32BufferAttribute(rUv, 2));
    roadGeo.setIndex(rIdx);
    roadGeo.computeVertexNormals();
    setUV2(roadGeo);
    // Poly Haven CC0 Marble PBR (marble_01) for photoreal dark obsidian-marble dream roadway
    const texBase = import.meta.env.BASE_URL ?? "/";
    const phLoader = new THREE.TextureLoader();
    const mkMarbleTex = (file: string, srgb: boolean, rx: number, ry: number) => {
      const t = phLoader.load(`${texBase}textures/astralis/${file}`);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rx, ry);
      t.anisotropy = 8;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      disposableTexs.push(t);
      return t;
    };
    const marbleDiff = mkMarbleTex("marble_diff.jpg", true, 1.5, 1.5);
    const marbleNor = mkMarbleTex("marble_nor.jpg", false, 1.5, 1.5);
    const marbleArm = mkMarbleTex("marble_arm.jpg", false, 1.5, 1.5);

    const roadMat = trackMat(new THREE.MeshPhysicalMaterial({
      color: 0x3b425c,
      map: marbleDiff,
      normalMap: marbleNor,
      normalScale: new THREE.Vector2(0.38, 0.38),
      roughnessMap: marbleArm,
      aoMap: marbleArm,
      aoMapIntensity: 0.72,
      roughness: 0.36,
      metalness: 0.28,
      clearcoat: 0.58,
      clearcoatRoughness: 0.16,
      envMapIntensity: 1.48,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }));
    roadMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = dreamTime;
      shader.uniforms.uWetness = wetUniforms.uWetness;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vWorldPos;\nvarying vec2 vRoadUv;")
        .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvRoadUv = uv;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `
          #include <common>
          uniform float uTime;
          uniform float uWetness;
          varying vec3 vWorldPos;
          varying vec2 vRoadUv;
          vec3 prismHue(float t) {
            return 0.5 + 0.5 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67)));
          }
        `)
        .replace("#include <emissivemap_fragment>", `
          #include <emissivemap_fragment>
          vec3 viewDirW = normalize(cameraPosition - vWorldPos);
          float fres = pow(1.0 - max(dot(viewDirW, vec3(0.0, 1.0, 0.0)), 0.0), 2.8);
          float wave = sin(vWorldPos.x * 0.11 + vWorldPos.z * 0.09 + uTime * 1.4) * 0.5 + 0.5;
          float vein = pow(abs(sin(vRoadUv.x * 18.849 + sin(vRoadUv.y * 2.2 - uTime * 1.8) * 1.6)), 18.0);
          vec3 oilSlick = prismHue(fres * 1.3 + wave * 0.45 + uTime * 0.08);
          vec3 veinCol = mix(vec3(0.08, 0.88, 1.0), vec3(1.0, 0.78, 0.22), wave);
          totalEmissiveRadiance += oilSlick * fres * 0.22 * uWetness + veinCol * vein * 0.26;
        `);
    };
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.name = "Astralis_ObsidianRoad";
    roadMesh.receiveShadow = true;
    group.add(roadMesh);

    const edgeGeo = trackGeo(new THREE.BufferGeometry());
    edgeGeo.setAttribute("position", new THREE.Float32BufferAttribute(edgePos, 3));
    edgeGeo.setAttribute("uv", new THREE.Float32BufferAttribute(edgeUv, 2));
    edgeGeo.setIndex(edgeIdx);
    const edgeMat = trackMat(new THREE.ShaderMaterial({
      uniforms: { uTime: dreamTime },
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          float pulse = 0.5 + 0.5 * sin(vUv.y * 4.5 - uTime * 4.2 + vUv.x * 3.14159);
          vec3 col = mix(vec3(0.96, 0.14, 0.82), vec3(0.08, 0.94, 1.0), pulse);
          float shimmer = 0.82 + 0.28 * sin(vUv.y * 22.0 - uTime * 7.0);
          gl_FragColor = vec4(col * shimmer * 1.15, 1.0);
        }
      `,
    }));
    const edgeMesh = new THREE.Mesh(edgeGeo, edgeMat);
    edgeMesh.name = "Astralis_BiolumEdgeRibbons";
    group.add(edgeMesh);

    const chevGeo = trackGeo(new THREE.BufferGeometry());
    chevGeo.setAttribute("position", new THREE.Float32BufferAttribute(chevPos, 3));
    chevGeo.setAttribute("uv", new THREE.Float32BufferAttribute(chevUv, 2));
    chevGeo.setIndex(chevIdx);
    const chevMat = trackMat(new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: dreamTime },
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          float x = abs(vUv.x - 0.5) * 2.0;
          float phase = fract(vUv.y * 1.6 - uTime * 1.8 - x * 0.42);
          float arrow = smoothstep(0.06, 0.14, phase) * smoothstep(0.28, 0.19, phase);
          float edgeFade = smoothstep(1.0, 0.72, x);
          float alpha = arrow * edgeFade * 0.78;
          if (alpha < 0.02) discard;
          vec3 col = mix(vec3(1.15, 0.82, 0.24), vec3(0.45, 0.95, 1.25), x * 0.45);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    }));
    const chevMesh = new THREE.Mesh(chevGeo, chevMat);
    chevMesh.name = "Astralis_GoldSpeedChevrons";
    group.add(chevMesh);
  }

  // 5. 14 gigantische gegenlaeufig rotierende Himmels-Astrolabium- & Prismen-Ringportale (3 Draw Calls)
  const PORTAL_COUNT = 14;
  interface PortalData { pos: THREE.Vector3; yaw: number; phase: number; speed: number; scale: number; }
  const portals: PortalData[] = [];
  const outerRingGeo = trackGeo(new THREE.TorusGeometry(8.8, 0.28, 10, 44));
  const innerRingGeo = trackGeo(new THREE.TorusGeometry(7.2, 0.18, 8, 36));
  const beaconGeo = trackGeo(new THREE.OctahedronGeometry(0.42, 0));
  const goldRingMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xe6b852, roughness: 0.18, metalness: 0.92, emissive: 0x6b440a, emissiveIntensity: 0.45 }));
  const prismRingMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x38e4ff, roughness: 0.12, metalness: 0.80, emissive: 0x22a8ff, emissiveIntensity: 0.82 }));
  const beaconMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xff52d8, roughness: 0.14, metalness: 0.50, emissive: 0xff36c4, emissiveIntensity: 0.95 }));
  for (let k = 0; k < PORTAL_COUNT; k++) {
    const idx = Math.floor(((k + 0.35) / PORTAL_COUNT) * nRoad) % nRoad;
    const p = road[idx];
    portals.push({
      pos: new THREE.Vector3(p.x, p.y + 4.8, p.z),
      yaw: Math.atan2(p.tx, p.tz),
      phase: k * 0.72,
      speed: 0.48 + (k % 3) * 0.18,
      scale: 0.96 + (k % 4) * 0.08,
    });
  }
  const outerRingInst = new THREE.InstancedMesh(outerRingGeo, goldRingMat, PORTAL_COUNT);
  outerRingInst.name = "Astralis_AstrolabeOuterRings";
  outerRingInst.frustumCulled = false;
  const innerRingInst = new THREE.InstancedMesh(innerRingGeo, prismRingMat, PORTAL_COUNT);
  innerRingInst.name = "Astralis_AstrolabeInnerRings";
  innerRingInst.frustumCulled = false;
  const beaconInst = new THREE.InstancedMesh(beaconGeo, beaconMat, PORTAL_COUNT * 2);
  beaconInst.name = "Astralis_AstrolabeBeacons";
  beaconInst.frustumCulled = false;
  group.add(outerRingInst, innerRingInst, beaconInst);

  // 6. Schwebende facettierte Kristall-Kathedralen & invertierte Megalithen (2 Draw Calls, opake Kristall-Shader)
  interface FloatBody { x: number; y0: number; z: number; rotY0: number; rotSpeed: number; bobAmp: number; bobPhase: number; sx: number; sy: number; sz: number; }
  const spireGeo = trackGeo(makeMarbleColumnGeometry());
  const astralisTexBase = import.meta.env.BASE_URL ?? "/";
  const astralisTexLoader = new THREE.TextureLoader();
  const loadAstralisMarble = (file: string, srgb: boolean): THREE.Texture | null => {
    if (typeof window === "undefined") return null;
    const t = astralisTexLoader.load(astralisTexBase + "textures/" + file);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(2.0, 3.0);
    t.anisotropy = 4;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const marbleDiffA = loadAstralisMarble("astralis_marble_diff.jpg", true);
  const marbleNorA = loadAstralisMarble("astralis_marble_nor.jpg", false);
  const marbleArmA = loadAstralisMarble("astralis_marble_arm.jpg", false);
  const spireMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xf2ece2,
    roughness: 0.62,
    metalness: 0.04,
    map: marbleDiffA,
    normalMap: marbleNorA,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: marbleArmA,
    aoMap: marbleArmA,
    flatShading: false,
    envMapIntensity: 1.05,
  }));
  const spires: FloatBody[] = [];
  for (let k = 0; k < 240 && spires.length < 44; k++) {
    const x = (hash2(k, 1, 503) * 2 - 1) * (WORLD_HALF - 16);
    const z = (hash2(k, 2, 503) * 2 - 1) * (WORLD_HALF - 16);
    const { d } = roadIndex.nearest(x, z);
    if (d < hw + 10.5 || d > 95) continue;
    const sc = 0.85 + hash2(k, 3, 503) * 1.45;
    spires.push({ x, y0: heightAt(x, z) - 0.6, z, rotY0: hash2(k, 4, 503) * Math.PI * 2, rotSpeed: 0, bobAmp: 0, bobPhase: 0, sx: sc, sy: sc * (0.9 + hash2(k, 5, 503) * 0.7), sz: sc });
  }
  const spireInst = new THREE.InstancedMesh(spireGeo, spireMat, spires.length);
  spireInst.name = "Astralis_MarbleColumns";
  spireInst.castShadow = false;
  spireInst.receiveShadow = true;
  const tmpM = new THREE.Matrix4();
  const tmpP = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  const tmpE = new THREE.Euler();
  const tmpS = new THREE.Vector3();
  spires.forEach((b, i) => {
    tmpM.compose(tmpP.set(b.x, b.y0, b.z), tmpQ.setFromEuler(tmpE.set(0, b.rotY0, 0)), tmpS.set(b.sx, b.sy, b.sz));
    spireInst.setMatrixAt(i, tmpM);
  });
  spireInst.instanceMatrix.needsUpdate = true;
  group.add(spireInst);

  // Satin-Gold-Kapitelle + gedaempftes warm-goldenes Kristall-Top (statt Neon-Pink/Cyan-Kegel)
  const capitalGeo = trackGeo(makeMarbleCapitalGeometry());
  const capitalMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xc9a45a, roughness: 0.24, metalness: 0.88, flatShading: false, envMapIntensity: 1.35 }));
  const capitalInst = new THREE.InstancedMesh(capitalGeo, capitalMat, spires.length);
  capitalInst.name = "Astralis_GoldCapitals";
  const finialGeo = trackGeo(makeCrystalFinialGeometry());
  const finialMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xe6d3a4, roughness: 0.28, metalness: 0.22, emissive: 0x8a6a32, emissiveIntensity: 0.18, flatShading: false, envMapIntensity: 1.2 }));
  const finialInst = new THREE.InstancedMesh(finialGeo, finialMat, spires.length);
  finialInst.name = "Astralis_CrystalFinials";
  spires.forEach((b, i) => {
    tmpM.compose(tmpP.set(b.x, b.y0, b.z), tmpQ.setFromEuler(tmpE.set(0, b.rotY0, 0)), tmpS.set(b.sx, b.sy, b.sz));
    capitalInst.setMatrixAt(i, tmpM);
    finialInst.setMatrixAt(i, tmpM);
  });
  capitalInst.instanceMatrix.needsUpdate = true;
  finialInst.instanceMatrix.needsUpdate = true;
  capitalInst.castShadow = false; finialInst.castShadow = false;
  group.add(capitalInst, finialInst);

  const megaGeo = trackGeo(makeFloatingMegalithGeometry());
  const megaMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x262844, roughness: 0.26, metalness: 0.68, emissive: 0x2e1658, emissiveIntensity: 0.24, normalMap: basaltNormal, normalScale: new THREE.Vector2(0.45, 0.45), flatShading: false, envMapIntensity: 1.35 }));
  const megaliths: FloatBody[] = [];
  for (let k = 0; k < 180 && megaliths.length < 26; k++) {
    const x = (hash2(k, 1, 619) * 2 - 1) * (WORLD_HALF - 18);
    const z = (hash2(k, 2, 619) * 2 - 1) * (WORLD_HALF - 18);
    const { d } = roadIndex.nearest(x, z);
    if (d < hw + 18.0) continue;
    const sc = 1.0 + hash2(k, 3, 619) * 1.35;
    megaliths.push({
      x, y0: heightAt(x, z) + 18.0 + hash2(k, 4, 619) * 24.0, z,
      rotY0: hash2(k, 5, 619) * Math.PI * 2,
      rotSpeed: (hash2(k, 6, 619) > 0.5 ? 1 : -1) * (0.14 + hash2(k, 7, 619) * 0.16),
      bobAmp: 1.6 + hash2(k, 8, 619) * 1.8,
      bobPhase: hash2(k, 9, 619) * Math.PI * 2,
      sx: sc, sy: sc, sz: sc,
    });
  }
  const megaInst = new THREE.InstancedMesh(megaGeo, megaMat, megaliths.length);
  megaInst.name = "Astralis_FloatingMegaliths";
  megaInst.frustumCulled = false;
  megaInst.visible = false; // pitch-black sky shards removed for clean pastel Felix-Yang sky
  group.add(megaInst);

  // 7. Animierte Liquid-Light-Wasserfall-Kaskaden ueber den Schluchten (1 Draw Call)
  {
    const ribbonGeos: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 6; k++) {
      const idx = Math.floor(((k + 0.15) / 6) * nRoad) % nRoad;
      const p = road[idx];
      const span = 34 + (k % 3) * 10;
      const arcH = 22 + (k % 2) * 9;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(p.x - p.nx * span, p.y - 6, p.z - p.nz * span),
        new THREE.Vector3(p.x - p.nx * (span * 0.45), p.y + arcH, p.z - p.nz * (span * 0.45)),
        new THREE.Vector3(p.x + p.nx * (span * 0.45), p.y + arcH * 0.92, p.z + p.nz * (span * 0.45)),
        new THREE.Vector3(p.x + p.nx * span, p.y - 8, p.z + p.nz * span),
      ]);
      ribbonGeos.push(new THREE.TubeGeometry(curve, 36, 0.72, 6, false));
    }
    const cascadeGeo = trackGeo(mergeGeometries(ribbonGeos, false)!);
    ribbonGeos.forEach((g) => g.dispose());
    const cascadeMat = trackMat(new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { uTime: dreamTime },
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          float flow = fract(vUv.x * 4.5 - uTime * 0.85);
          float streak = sin(vUv.y * 18.84 + vUv.x * 16.0 - uTime * 3.6) * 0.5 + 0.5;
          float band = smoothstep(0.0, 0.25, flow) * smoothstep(1.0, 0.45, flow);
          vec3 col = mix(vec3(0.12, 0.88, 1.25), vec3(1.15, 0.32, 0.95), streak);
          col = mix(col, vec3(1.30, 0.98, 0.42), pow(band, 2.0) * 0.65);
          float ends = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x);
          gl_FragColor = vec4(col, (0.28 + 0.52 * band) * ends);
        }
      `,
    }));
    const cascadeMesh = new THREE.Mesh(cascadeGeo, cascadeMat);
    cascadeMesh.name = "Astralis_LiquidLightCascades";
    group.add(cascadeMesh);
  }

  // 8. Biolumineszente chromatische Glas-Orchideen (1 Draw Call, atmend & wind-reaktiv)
  const orchidGeo = trackGeo(makeCrystalOrchidGeometry());
  const orchidMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x36b8ff, roughness: 0.18, metalness: 0.45, emissive: 0x8a2be2, emissiveIntensity: 0.65, side: THREE.DoubleSide }));
  orchidMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = grassUniforms.uTime;
    shader.uniforms.uCar = grassUniforms.uCar;
    shader.uniforms.uWind = grassUniforms.uWind;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;\nuniform vec3 uCar;\nuniform float uWind;")
      .replace("#include <begin_vertex>", `
        #include <begin_vertex>
        vec4 iw = instanceMatrix * vec4(transformed, 1.0);
        float flex = clamp(transformed.y, 0.0, 1.5);
        float breathe = sin(uTime * 2.1 + iw.x * 0.35 + iw.z * 0.25) * 0.12 * uWind;
        transformed.x += breathe * flex;
        vec2 away = iw.xz - uCar.xz;
        float dist = length(away);
        float push = smoothstep(4.2, 0.9, dist) * flex * 0.55;
        transformed.xz += normalize(away + vec2(0.001)) * push;
      `);
  };
  const orchidMats: THREE.Matrix4[] = [];
  for (let k = 0; k < 720 && orchidMats.length < 240; k++) {
    const x = (hash2(k, 1, 773) * 2 - 1) * (WORLD_HALF - 14);
    const z = (hash2(k, 2, 773) * 2 - 1) * (WORLD_HALF - 14);
    const { d } = roadIndex.nearest(x, z);
    if (d < hw + 1.8 || d > 28.0) continue;
    const sc = 0.72 + hash2(k, 3, 773) * 0.95;
    orchidMats.push(tmpM.compose(tmpP.set(x, heightAt(x, z) - 0.04, z), tmpQ.setFromEuler(tmpE.set(0, hash2(k, 4, 773) * Math.PI * 2, 0)), tmpS.set(sc, sc, sc)).clone());
  }
  const orchidInst = new THREE.InstancedMesh(orchidGeo, orchidMat, orchidMats.length);
  orchidInst.name = "Astralis_CrystalOrchids";
  orchidMats.forEach((m, i) => orchidInst.setMatrixAt(i, m));
  orchidInst.instanceMatrix.needsUpdate = true;
  group.add(orchidInst);

  // 9. Prismen-Streckenpylonen & Lampen-Vertrag (3 Draw Calls)
  const lampPositions: THREE.Vector3[] = [];
  const pylonGeo = trackGeo(new THREE.CylinderGeometry(0.07, 0.14, 3.8, 6));
  const lampHeadGeo = trackGeo(new THREE.OctahedronGeometry(0.28, 0));
  const lampGlowGeo = trackGeo(new THREE.PlaneGeometry(1.4, 1.4));
  const pylonMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1a1c2e, roughness: 0.35, metalness: 0.82 }));
  const lampHeadMaterial = trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x45e0ff, emissiveIntensity: 1.1, roughness: 0.15 }));
  const lampGlowMat = trackMat(new THREE.MeshBasicMaterial({ map: glowTex, color: 0x55d8ff, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  const lampStep = Math.floor(nRoad / 42);
  const pylonMats: THREE.Matrix4[] = [];
  const headMats: THREE.Matrix4[] = [];
  const glowMats: THREE.Matrix4[] = [];
  for (let i = 0; i < nRoad; i += lampStep) {
    const p = road[i];
    const side = (Math.floor(i / lampStep) % 2 === 0) ? 1 : -1;
    const lx = p.x + p.nx * side * (hw + 1.35);
    const lz = p.z + p.nz * side * (hw + 1.35);
    const ly = p.y;
    lampPositions.push(new THREE.Vector3(lx, ly + 3.9, lz));
    pylonMats.push(tmpM.compose(tmpP.set(lx, ly + 1.9, lz), tmpQ.identity(), tmpS.set(1, 1, 1)).clone());
    headMats.push(tmpM.compose(tmpP.set(lx, ly + 3.95, lz), tmpQ.identity(), tmpS.set(1, 1, 1)).clone());
    glowMats.push(tmpM.compose(tmpP.set(lx, ly + 3.95, lz), tmpQ.identity(), tmpS.set(1, 1, 1)).clone());
  }
  const pylonInst = new THREE.InstancedMesh(pylonGeo, pylonMat, pylonMats.length);
  pylonInst.name = "Astralis_LampPylons";
  const headInst = new THREE.InstancedMesh(lampHeadGeo, lampHeadMaterial, headMats.length);
  headInst.name = "Astralis_LampHeads";
  const lampGlows = new THREE.InstancedMesh(lampGlowGeo, lampGlowMat, glowMats.length);
  lampGlows.name = "Astralis_LampGlows";
  pylonMats.forEach((m, i) => pylonInst.setMatrixAt(i, m));
  headMats.forEach((m, i) => headInst.setMatrixAt(i, m));
  glowMats.forEach((m, i) => lampGlows.setMatrixAt(i, m));
  pylonInst.instanceMatrix.needsUpdate = true;
  headInst.instanceMatrix.needsUpdate = true;
  lampGlows.instanceMatrix.needsUpdate = true;
  group.add(pylonInst, headInst, lampGlows);

  // Felix-Yang Hero-Landmarken: 4 x astralis_dream_arch_spire_aaa.glb (Blender Cycles-AO, 0 Transmission), quer ueber der Fahrbahn, min_y auf Strassenhoehe
  {
    const heroBase = import.meta.env.BASE_URL ?? "/";
    const heroLoader = new GLTFLoader();
    const heroMarks = [0.04, 0.29, 0.54, 0.79];
    heroLoader.load(`${heroBase}models/astralis_dream_arch_spire_aaa.glb`, (gltf) => {
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.castShadow = false;
        m.receiveShadow = true;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          const phys = mat as THREE.MeshPhysicalMaterial;
          if (phys.transmission) phys.transmission = 0;
          phys.envMapIntensity = 1.0;
        }
      });
      for (const frac of heroMarks) {
        const p = road[Math.floor(frac * nRoad) % nRoad];
        const clone = gltf.scene.clone(true);
        clone.name = "Astralis_DreamArchSpire";
        clone.position.set(p.x, p.y, p.z);
        clone.rotation.y = Math.atan2(p.tx, p.tz);
        group.add(clone);
      }
    });
  }

  // 10. 3D Reaktiver Sternenstaub- & Prismenfunken-Partikel-Vortex (600 Points, 1 Draw Call)
  const starCount = 600;
  const starPos = new Float32Array(starCount * 3);
  const starCol = new Float32Array(starCount * 3);
  const palette = [new THREE.Color(0x45e8ff), new THREE.Color(0xff4fd8), new THREE.Color(0xffd25a), new THREE.Color(0x9a6bff)];
  for (let i = 0; i < starCount; i++) {
    starPos[i * 3] = (hash2(i, 1, 911) - 0.5) * 96;
    starPos[i * 3 + 1] = 0.6 + hash2(i, 2, 911) * 22;
    starPos[i * 3 + 2] = (hash2(i, 3, 911) - 0.5) * 96;
    const c = palette[i % palette.length];
    starCol[i * 3] = c.r;
    starCol[i * 3 + 1] = c.g;
    starCol[i * 3 + 2] = c.b;
  }
  const starGeo = trackGeo(new THREE.BufferGeometry());
  starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
  starGeo.setAttribute("color", new THREE.BufferAttribute(starCol, 3));
  const starMat = trackMat(new THREE.PointsMaterial({ size: 0.52, map: createSoftCircleSpriteTexture(), vertexColors: true, transparent: true, alphaTest: 0.01, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
  const starPoints = new THREE.Points(starGeo, starMat);
  starPoints.name = "Astralis_StardustVortex";
  starPoints.frustumCulled = false;
  group.add(starPoints);

  // Spawns
  const pickSpawn = (frac: number) => {
    const p = road[Math.floor(frac * nRoad) % nRoad];
    return { pos: new THREE.Vector3(p.x, p.y, p.z), h: Math.atan2(p.tx, p.tz) };
  };
  const sp1 = pickSpawn(0.04);
  const sp2 = pickSpawn(0.42);
  let highIdx = 0;
  for (let i = 0; i < nRoad; i++) if (road[i].y > road[highIdx].y) highIdx = i;
  const sp3 = { pos: new THREE.Vector3(road[highIdx].x, road[highIdx].y, road[highIdx].z), h: Math.atan2(road[highIdx].tx, road[highIdx].tz) };

  // Pre-allozierte Zero-GC Hilfsobjekte
  const uMat = new THREE.Matrix4();
  const uPos = new THREE.Vector3();
  const uQuat = new THREE.Quaternion();
  const uQuatSpin = new THREE.Quaternion();
  const uEul = new THREE.Euler();
  const uScl = new THREE.Vector3();
  const zAxis = new THREE.Vector3(0, 0, 1);

  const update = (dt: number, carPos: THREE.Vector3) => {
    const safeDt = Math.min(dt, 0.1);
    dreamTime.value += safeDt;
    const t = dreamTime.value;
    grassUniforms.uTime.value = t;
    grassUniforms.uCar.value.copy(carPos);
    sky.uniforms.uTime.value = t;
    sky.mesh.position.copy(carPos);

    for (let i = 0; i < PORTAL_COUNT; i++) {
      const p = portals[i];
      const ang = t * p.speed + p.phase;
      uQuat.setFromEuler(uEul.set(0, p.yaw, 0));
      uQuatSpin.setFromAxisAngle(zAxis, ang);
      uQuat.multiply(uQuatSpin);
      uMat.compose(p.pos, uQuat, uScl.set(p.scale, p.scale, p.scale));
      outerRingInst.setMatrixAt(i, uMat);

      uQuat.setFromEuler(uEul.set(0, p.yaw, 0));
      uQuatSpin.setFromAxisAngle(zAxis, -ang * 1.45);
      uQuat.multiply(uQuatSpin);
      uMat.compose(p.pos, uQuat, uScl.set(p.scale, p.scale, p.scale));
      innerRingInst.setMatrixAt(i, uMat);

      for (let b = 0; b < 2; b++) {
        const ba = ang * 1.8 + b * Math.PI;
        const r = 8.0 * p.scale;
        const cosY = Math.cos(p.yaw);
        const sinY = Math.sin(p.yaw);
        const lx = Math.cos(ba) * r;
        const ly = Math.sin(ba) * r;
        uPos.set(p.pos.x + lx * cosY, p.pos.y + ly, p.pos.z - lx * sinY);
        uQuat.setFromEuler(uEul.set(t * 2.0, ba, t * 1.3));
        uMat.compose(uPos, uQuat, uScl.set(1, 1, 1));
        beaconInst.setMatrixAt(i * 2 + b, uMat);
      }
    }
    outerRingInst.instanceMatrix.needsUpdate = true;
    innerRingInst.instanceMatrix.needsUpdate = true;
    beaconInst.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < megaliths.length; i++) {
      const m = megaliths[i];
      const bobY = m.y0 + Math.sin(t * 0.85 + m.bobPhase) * m.bobAmp;
      uQuat.setFromEuler(uEul.set(0, m.rotY0 + t * m.rotSpeed, 0));
      uMat.compose(uPos.set(m.x, bobY, m.z), uQuat, uScl.set(m.sx, m.sy, m.sz));
      megaInst.setMatrixAt(i, uMat);
    }
    megaInst.instanceMatrix.needsUpdate = true;

    starPoints.position.set(carPos.x, carPos.y, carPos.z);
    for (let i = 0; i < starCount; i++) {
      const idx3 = i * 3;
      starPos[idx3 + 1] += safeDt * (0.45 + (i % 5) * 0.14);
      starPos[idx3] += Math.sin(t * 0.9 + i) * safeDt * 0.45;
      if (starPos[idx3 + 1] > 23) starPos[idx3 + 1] = 0.6;
    }
    (starGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
  };

  update(0.016, sp1.pos);

  let biomeEnvTex: THREE.Texture | null = null;
  const applyBiomeEnvironment = async (renderer: THREE.WebGLRenderer, scene: THREE.Scene): Promise<THREE.Texture | null> => {
    try {
      const envScene = new THREE.Scene();
      const envSky = buildAstralisSkyDome();
      envScene.add(envSky.mesh);
      const pmrem = new THREE.PMREMGenerator(renderer);
      const rt = pmrem.fromScene(envScene, 0.02);
      biomeEnvTex = rt.texture;
      envSky.mesh.geometry.dispose();
      (envSky.mesh.material as THREE.Material).dispose();
      pmrem.dispose();
      scene.environment = biomeEnvTex;
      scene.fog = new THREE.FogExp2(0x3a2636, 0.00135);
      return biomeEnvTex;
    } catch {
      scene.fog = new THREE.FogExp2(0x3a2636, 0.00135);
      return null;
    }
  };

  const dispose = () => {
    disposableGeos.forEach((g) => g.dispose());
    disposableMats.forEach((m) => m.dispose());
    disposableTexs.forEach((t) => t.dispose());
    if (biomeEnvTex) biomeEnvTex.dispose();
  };

  stats.portals = PORTAL_COUNT;
  stats.crystalCathedrals = spires.length;
  stats.floatingMegaliths = megaliths.length;
  stats.liquidCascades = 6;
  stats.crystalOrchids = orchidMats.length;
  stats.stardustParticles = starCount;
  stats.lamps = lampPositions.length;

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
    hdriUrl: "",
    skyDome: sky.mesh,
    applyBiomeEnvironment,
    dispose,
  };
}
