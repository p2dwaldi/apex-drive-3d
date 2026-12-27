import { createFelixSkyDome } from "./felixSky";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { LoadedAssets, PBRSet, fbm, hash2 } from "./assets";
import { buildRoadsidePolish } from "./grovescapeRoadside";
import { buildVolumetricSpruceGeo, buildVolumetricBroadleafGeo, applyNeedleSprayMaterial } from "./volumetricFoliage";
import { buildRoadsideGrassField } from "./grassField";
import { enhanceMicroRelief } from "./microRelief";

export const WORLD_HALF = 210;
export const ROAD_HALF_W = 4.75;

export interface RoadSample { x: number; z: number; tx: number; tz: number; nx: number; nz: number; y: number; s: number; curv: number; }

export interface WorldRefs {
  group: THREE.Group;
  road: RoadSample[];
  roadLength: number;
  heightAt: (x: number, z: number) => number;
  roadDistance: (x: number, z: number) => { d: number; idx: number };
  surfaceAt: (x: number, z: number) => "asphalt" | "cobble" | "grass";
  spawn: { landstrasse: THREE.Vector3; doerfli: THREE.Vector3; aussicht: THREE.Vector3; heading: { landstrasse: number; doerfli: number; aussicht: number } };
  villageCenter: THREE.Vector3;
  lampPositions: THREE.Vector3[];
  wetUniforms: { uWetness: { value: number } };
  windowGlowMaterials: THREE.MeshStandardMaterial[];
  lampHeadMaterial: THREE.MeshStandardMaterial;
  lampGlows: THREE.InstancedMesh;
  grassUniforms: { uTime: { value: number }; uCar: { value: THREE.Vector3 }; uWind: { value: number } };
  update: (dt: number, carPos: THREE.Vector3) => void;
  stats: Record<string, number>;
}

const LOOP: [number, number][] = [
  [-20, 150], [60, 140], [125, 105], [150, 40], [128, -25], [150, -90], [110, -140],
  [40, -150], [-20, -128], [-85, -150], [-140, -110], [-150, -40], [-125, 25], [-150, 90], [-100, 140],
];

function buildRoad(): { samples: RoadSample[]; length: number } {
  const curve = new THREE.CatmullRomCurve3(LOOP.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, "centripetal", 0.5);
  const N = 1400;
  const pts = curve.getSpacedPoints(N);
  pts.pop();
  const samples: RoadSample[] = [];
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const a = pts[(i - 1 + pts.length) % pts.length];
    const b = pts[(i + 1) % pts.length];
    let tx = b.x - a.x, tz = b.z - a.z;
    const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    if (i > 0) s += Math.hypot(p.x - samples[i - 1].x, p.z - samples[i - 1].z);
    samples.push({ x: p.x, z: p.z, tx, tz, nx: -tz, nz: tx, y: 0, s, curv: 0 });
  }
  const m = samples.length;
  const length = s + Math.hypot(pts[0].x - samples[m - 1].x, pts[0].z - samples[m - 1].z);
  for (let i = 0; i < m; i++) {
    const a = samples[(i - 6 + m) % m], b = samples[(i + 6) % m];
    const cross = a.tx * b.tz - a.tz * b.tx;
    const dot = a.tx * b.tx + a.tz * b.tz;
    samples[i].curv = Math.atan2(cross, dot) / 12;
  }
  for (let i = 0; i < m; i++) {
    const t = samples[i].s / length;
    samples[i].y = 3.2 * Math.sin(t * Math.PI * 4 + 0.6) + 1.6 * Math.sin(t * Math.PI * 6 + 2.1) + 4.0;
  }
  for (let k = 0; k < 30; k++) {
    const ys = samples.map((q) => q.y);
    for (let i = 0; i < m; i++) samples[i].y = (ys[(i - 1 + m) % m] + 2 * ys[i] + ys[(i + 1) % m]) / 4;
  }
  return { samples, length };
}

class RoadIndex {
  cell = 12;
  map = new Map<number, number[]>();
  constructor(public samples: RoadSample[]) {
    samples.forEach((p, i) => {
      const k = this.key(Math.floor(p.x / this.cell), Math.floor(p.z / this.cell));
      let arr = this.map.get(k);
      if (!arr) { arr = []; this.map.set(k, arr); }
      arr.push(i);
    });
  }
  key(cx: number, cz: number) { return (cx + 4096) * 8192 + (cz + 4096); }
  nearest(x: number, z: number): { d: number; idx: number } {
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
    let best = Infinity, bi = 0;
    for (let r = 1; r <= 6; r++) {
      for (let ox = -r; ox <= r; ox++) for (let oz = -r; oz <= r; oz++) {
        if (r > 1 && Math.abs(ox) !== r && Math.abs(oz) !== r) continue;
        const arr = this.map.get(this.key(cx + ox, cz + oz));
        if (!arr) continue;
        for (const i of arr) {
          const p = this.samples[i];
          const d = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
          if (d < best) { best = d; bi = i; }
        }
      }
      if (best < Infinity && Math.sqrt(best) < (r - 1) * this.cell) break;
    }
    if (best === Infinity) return { d: 999, idx: 0 };
    const m = this.samples.length;
    let bd = Math.sqrt(best);
    for (const j of [(bi - 1 + m) % m, bi]) {
      const a = this.samples[j], b = this.samples[(j + 1) % m];
      const vx = b.x - a.x, vz = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((x - a.x) * vx + (z - a.z) * vz) / (vx * vx + vz * vz || 1)));
      const d = Math.hypot(x - (a.x + vx * t), z - (a.z + vz * t));
      if (d < bd) bd = d;
    }
    return { d: bd, idx: bi };
  }
}

function baseTerrain(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const hills = 5.5 * fbm(x * 0.006 + 10, z * 0.006 + 10, 64, 4, 3) + 3.0 * fbm(x * 0.017, z * 0.017, 64, 3, 9);
  const rise = Math.max(0, r - 150) * 0.09;
  return hills + rise;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function setUV2(g: THREE.BufferGeometry) {
  if (!g.getAttribute("uv2") && g.getAttribute("uv")) g.setAttribute("uv2", g.getAttribute("uv"));
  return g;
}

function paint(g: THREE.BufferGeometry, c: THREE.Color | null): THREE.BufferGeometry {
  const n = g.getAttribute("position").count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = c ? c.r : 1; col[i * 3 + 1] = c ? c.g : 1; col[i * 3 + 2] = c ? c.b : 1;
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  if (!g.getAttribute("uv")) g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  return g;
}

function xform(g: THREE.BufferGeometry, pos: [number, number, number], rotY = 0): THREE.BufferGeometry {
  if (rotY) g.rotateY(rotY);
  g.translate(pos[0], pos[1], pos[2]);
  return g;
}

function box(w: number, h: number, d: number, uvScale = 0.25): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  const dims: [number, number][] = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
    const i = f * 4 + k;
    uv.setXY(i, uv.getX(i) * dims[f][0] * uvScale, uv.getY(i) * dims[f][1] * uvScale);
  }
  return g;
}

function merge(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const cleaned = list.map((g) => {
    const c = g.index ? g.toNonIndexed() : g;
    for (const name of Object.keys(c.attributes)) if (!["position", "normal", "uv", "uv2", "color"].includes(name)) c.deleteAttribute(name);
    if (!c.getAttribute("normal")) c.computeVertexNormals();
    if (!c.getAttribute("uv")) c.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(c.getAttribute("position").count * 2), 2));
    if (!c.getAttribute("color")) paint(c, null);
    return setUV2(c);
  });
  return mergeGeometries(cleaned, false)!;
}

function pbrMaterial(set: PBRSet, opts: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    map: set.map, normalMap: set.normalMap, roughnessMap: set.roughnessMap, aoMap: set.aoMap,
    ...opts,
  });
}

export function buildSwissWorld(assets: LoadedAssets): WorldRefs {
  const group = new THREE.Group();
  group.name = "SwissWorld";
  const stats: Record<string, number> = {};
  const { samples: road, length: roadLength } = buildRoad();
  const ridx = new RoadIndex(road);
  const roadDistance = (x: number, z: number) => ridx.nearest(x, z);
  const m = road.length;

  let vi = 0, vd = Infinity;
  road.forEach((p, i) => { const d = Math.hypot(p.x - 40, p.z + 150); if (d < vd) { vd = d; vi = i; } });
  const vp = road[vi];
  const inward = Math.sign(-(vp.x * vp.nx + vp.z * vp.nz)) || 1;
  const villageCenter = new THREE.Vector3(vp.x + vp.nx * inward * 26, 0, vp.z + vp.nz * inward * 26);
  const squareR = 15;
  const villageY = vp.y;
  villageCenter.y = villageY;

  const heightAt = (x: number, z: number): number => {
    const { d, idx } = ridx.nearest(x, z);
    const ry = road[idx].y;
    let h = baseTerrain(x, z);
    const wRoad = 1 - smoothstep(ROAD_HALF_W + 1.2, ROAD_HALF_W + 16, d);
    h = h + (ry - h) * wRoad;
    const dv = Math.hypot(x - villageCenter.x, z - villageCenter.z);
    const wV = 1 - smoothstep(squareR + 10, squareR + 32, dv);
    h = h + (villageY - h) * wV;
    return h;
  };

  const surfaceAt = (x: number, z: number): "asphalt" | "cobble" | "grass" => {
    const { d } = ridx.nearest(x, z);
    if (d < ROAD_HALF_W + 0.3) return "asphalt";
    if (Math.hypot(x - villageCenter.x, z - villageCenter.z) < squareR + 1) return "cobble";
    return "grass";
  };

  // ---------------- Terrain
  {
    const seg = 64;
    const size = WORLD_HALF * 2 + 40;
    const g = new THREE.PlaneGeometry(size, size, seg, seg);
    g.rotateX(-Math.PI / 2);
    const pos = g.getAttribute("position") as THREE.BufferAttribute;
    const uv = g.getAttribute("uv") as THREE.BufferAttribute;
    const col = new Float32Array(pos.count * 3);
    const cGrass = new THREE.Color(0xb7d48a), cDark = new THREE.Color(0x8fb56a), cSun = new THREE.Color(0xd2e6a4), cVerge = new THREE.Color(0x8a8a68), cSq = new THREE.Color(0x9a9688);
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const { d } = ridx.nearest(x, z);
      // Terrain unter der Strasse leicht absenken, damit kein Terrain-Dreieck durch den Asphalt sticht
      const roadDip = (1 - smoothstep(ROAD_HALF_W + 1.4, ROAD_HALF_W + 7.5, d)) * 0.24;
      pos.setY(i, heightAt(x, z) - roadDip);
      uv.setXY(i, x / 4.2, z / 4.2);
      const patch = fbm(x * 0.018, z * 0.018, 64, 3, 5);
      tmp.copy(cGrass).lerp(cDark, Math.max(0, 0.48 - patch) * 1.4);
      tmp.lerp(cSun, Math.max(0, patch - 0.56) * 1.1);
      const verge = 1 - smoothstep(ROAD_HALF_W + 0.2, ROAD_HALF_W + 2.8, d);
      tmp.lerp(cVerge, verge * 0.65);
      const dv = Math.hypot(x - villageCenter.x, z - villageCenter.z);
      tmp.lerp(cSq, (1 - smoothstep(squareR - 1, squareR + 3, dv)) * 0.8);
      col[i * 3] = tmp.r; col[i * 3 + 1] = tmp.g; col[i * 3 + 2] = tmp.b;
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    setUV2(g);
    const mat = pbrMaterial(assets.grass, { vertexColors: true, roughness: 0.86, metalness: 0.0 });
    mat.normalScale.set(0.85, 0.85);
    // Poly Haven CC0 leafy_grass: echte satte Alpin-Grastextur statt prozeduralem Grau-Gruen.
    if (typeof window !== "undefined") {
      const grassTl = new THREE.TextureLoader();
      const grassBase = import.meta.env.BASE_URL ?? "/";
      const loadGrass = (file: string, srgb: boolean) => {
        const t = grassTl.load(grassBase + "textures/" + file);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = 4;
        if (srgb) t.colorSpace = THREE.SRGBColorSpace;
        return t;
      };
      mat.map = loadGrass("grass_diff.jpg", true);
      mat.normalMap = loadGrass("grass_nor.jpg", false);
      const grassArm = loadGrass("grass_arm.jpg", false);
      mat.roughnessMap = grassArm;
      mat.aoMap = grassArm;
      mat.roughness = 0.86;
      mat.color.setHex(0xd7efb0);
      mat.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <map_fragment>",
          "#include <map_fragment>\n{\n  float gL = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));\n  diffuseColor.rgb = mix(vec3(gL), diffuseColor.rgb, 1.38);\n  diffuseColor.rgb *= vec3(0.78, 1.18, 0.62);\n}",
        );
      };
      mat.customProgramCacheKey = () => "swiss-leafy-grass-alpine";
      mat.needsUpdate = true;
    }
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    mesh.name = "Terrain";
    group.add(mesh);
  }

  // ---------------- Strasse mit Welt-Space Shader-Pfuetzen (keine 2D-Platten!)
  const wetUniforms = { uWetness: { value: 0.15 } };
  const roadMat = pbrMaterial(assets.asphalt, { roughness: 0.80, metalness: 0.06, color: 0xb6b8bc, envMapIntensity: 2.05 });
  roadMat.normalScale.set(1.08, 1.08);
  enhanceMicroRelief(roadMat, "asphalt", 20, 20, 0.036);
  roadMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWetness = wetUniforms.uWetness;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vRoadWPos;\nvarying vec2 vRoadUv;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvRoadWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvRoadUv = uv;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
uniform float uWetness;
varying vec3 vRoadWPos;
varying vec2 vRoadUv;
float rHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float rNoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(rHash(i), rHash(i + vec2(1.0, 0.0)), f.x), mix(rHash(i + vec2(0.0, 1.0)), rHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float rFbm(vec2 p){
  return rNoise(p) * 0.55 + rNoise(p * 2.07 + 3.1) * 0.30 + rNoise(p * 4.3 + 7.7) * 0.15;
}
float roadPuddleMask(vec2 xz, float wet){
  float n = rFbm(xz * 0.095);
  float thr = mix(0.68, 0.43, wet);
  return smoothstep(thr, thr + 0.18, n);
}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
{
  // 3-Stufen-Naesse: (1) trockene grobe Koernung, (2) feuchte Zone, (3) duenner Spiegel-Wasserfilm in Reifenspuren!
  float laneU = fract(vRoadUv.x * 0.625);
  float trackL = exp(-pow((laneU - 0.26) / 0.11, 2.0));
  float trackR = exp(-pow((laneU - 0.74) / 0.11, 2.0));
  float wheelTrack = clamp(trackL + trackR, 0.0, 1.0);
  float pMask = roadPuddleMask(vRoadWPos.xz, uWetness);
  float dampZone = clamp(uWetness * 0.55 + pMask * 0.35, 0.0, 1.0);
  float mirrorFilm = clamp(pMask * (0.45 + wheelTrack * 0.55) * smoothstep(0.18, 0.75, uWetness), 0.0, 1.0);
  float grain = rNoise(vRoadWPos.xz * 2.4);
  diffuseColor.rgb *= mix(1.0, 0.72, dampZone) * mix(1.0, 0.54, mirrorFilm);
  diffuseColor.rgb *= 0.92 + grain * 0.16;
}`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
{
  float laneU = fract(vRoadUv.x * 0.625);
  float trackL = exp(-pow((laneU - 0.26) / 0.11, 2.0));
  float trackR = exp(-pow((laneU - 0.74) / 0.11, 2.0));
  float wheelTrack = clamp(trackL + trackR, 0.0, 1.0);
  float pMask = roadPuddleMask(vRoadWPos.xz, uWetness);
  // 1) Trocken: 0.86 | 2) Feuchte Zone: 0.42..0.55 | 3) Spiegel-Wasserfilm in Reifenspur: 0.06
  float dryRough = 0.86;
  float dampRough = mix(dryRough, 0.44, clamp(uWetness * 0.85, 0.0, 1.0));
  float filmMask = clamp(pMask * (0.35 + wheelTrack * 0.65) * smoothstep(0.15, 0.70, uWetness), 0.0, 1.0);
  float finalRough = mix(dampRough, 0.06, filmMask);
  roughnessFactor = clamp(mix(roughnessFactor, finalRough, 0.92), 0.06, 0.94);
}`);
  };
  {
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    const lanes = [-ROAD_HALF_W, 0, ROAD_HALF_W];
    for (let i = 0; i <= m; i++) {
      const p = road[i % m];
      const s = i === m ? roadLength : p.s;
      for (const o of lanes) {
        pos.push(p.x + p.nx * o, p.y + 0.045, p.z + p.nz * o);
        uv.push((o + ROAD_HALF_W) / 5, s / 5);
      }
    }
    const L = lanes.length;
    for (let i = 0; i < m; i++) for (let k = 0; k < L - 1; k++) {
      const a = i * L + k, b = a + 1, c = a + L, d = c + 1;
      idx.push(a, b, c, b, d, c); // nach oben gewickelt
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    setUV2(g);
    const mesh = new THREE.Mesh(g, roadMat);
    mesh.receiveShadow = true;
    mesh.name = "Road";
    group.add(mesh);
  }

  const markingMat = new THREE.MeshStandardMaterial({ color: 0xc2c4be, roughness: 0.88, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  {
    const geos: THREE.BufferGeometry[] = [];
    const strip = (o0: number, o1: number, i0: number, i1: number) => {
      const pos: number[] = [], uv: number[] = [], idx: number[] = [];
      let n = 0;
      for (let i = i0; i <= i1; i++) {
        const p = road[i % m];
        for (const o of [o0, o1]) { pos.push(p.x + p.nx * o, p.y + 0.056, p.z + p.nz * o); uv.push(o, p.s); }
        if (i > i0) { const a = n - 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
        n += 2;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      geos.push(g);
    };
    strip(-ROAD_HALF_W + 0.35, -ROAD_HALF_W + 0.5, 0, m);
    strip(ROAD_HALF_W - 0.5, ROAD_HALF_W - 0.35, 0, m);
    let i = 0;
    while (i < m) {
      const s0 = road[i].s;
      let j = i;
      while (j < m && road[j].s - s0 < 4) j++;
      strip(-0.075, 0.075, i, Math.min(j, m));
      while (j < m && road[j].s - s0 < 10) j++;
      i = Math.max(j, i + 1);
    }
    const mesh = new THREE.Mesh(merge(geos), markingMat);
    mesh.receiveShadow = true;
    mesh.name = "Markings";
    group.add(mesh);
  }

  // Randsteine
  {
    const geos: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      const pos: number[] = [], uv: number[] = [], idx: number[] = [];
      const o0 = side * ROAD_HALF_W, o1 = side * (ROAD_HALF_W + 0.32);
      let n = 0;
      for (let i = 0; i <= m; i += 3) {
        const p = road[i % m];
        pos.push(p.x + p.nx * o0, p.y + 0.13, p.z + p.nz * o0, p.x + p.nx * o1, p.y + 0.13, p.z + p.nz * o1, p.x + p.nx * o1, p.y - 0.05, p.z + p.nz * o1);
        uv.push(0, p.s * 0.5, 0.3, p.s * 0.5, 0.5, p.s * 0.5);
        if (i > 0) {
          const a = n - 3;
          idx.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
          idx.push(a + 1, a + 4, a + 2, a + 2, a + 4, a + 5);
        }
        n += 3;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      geos.push(g);
    }
    const mat = new THREE.MeshStandardMaterial({ color: 0x9a968c, roughness: 0.85, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(merge(geos), mat);
    mesh.receiveShadow = true;
    mesh.name = "Curbs";
    group.add(mesh);
  }

  // Leitplanken an Aussenkurven
  {
    const parts: THREE.BufferGeometry[] = [];
    const step = 4;
    let run: { side: number; pts: THREE.Vector3[] } | null = null;
    const flush = () => {
      if (!run || run.pts.length < 3) { run = null; return; }
      const pts = run.pts;
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k], b = pts[k + 1];
        const len = a.distanceTo(b);
        const mid = a.clone().add(b).multiplyScalar(0.5);
        const ang = Math.atan2(b.x - a.x, b.z - a.z);
        parts.push(xform(paint(box(0.07, 0.31, len + 0.05, 1), new THREE.Color(0xc3c8ce)), [mid.x, mid.y + 0.64, mid.z], ang));
        parts.push(xform(paint(box(0.05, 0.06, len + 0.05, 1), new THREE.Color(0x8a9096)), [mid.x, mid.y + 0.44, mid.z], ang));
        parts.push(xform(paint(box(0.12, 0.78, 0.1, 1), new THREE.Color(0x7d8389)), [a.x, a.y + 0.37, a.z], ang));
      }
      run = null;
    };
    for (let i = 0; i < m; i += step) {
      const p = road[i];
      const c = p.curv;
      if (Math.abs(c) > 0.0055) {
        const outside = c > 0 ? -1 : 1;
        const off = outside * (ROAD_HALF_W + 1.1);
        const pt = new THREE.Vector3(p.x + p.nx * off, p.y, p.z + p.nz * off);
        if (run && run.side === outside) run.pts.push(pt);
        else { flush(); run = { side: outside, pts: [pt] }; }
      } else flush();
    }
    flush();
    if (parts.length) {
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.85, roughness: 0.24, envMapIntensity: 1.3, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(merge(parts), mat);
      mesh.castShadow = false;
      mesh.name = "Guardrails";
      group.add(mesh);
    }
    stats.guardrailParts = parts.length;
  }

  // Strassenlaternen + Leitpfosten
  const lampPositions: THREE.Vector3[] = [];
  const lampHeadMaterial = new THREE.MeshStandardMaterial({ color: 0xfff1d0, emissive: 0xffc27a, emissiveIntensity: 0.0, roughness: 0.4 });
  let lampGlows!: THREE.InstancedMesh;
  {
    const poles: THREE.BufferGeometry[] = [];
    const heads: THREE.BufferGeometry[] = [];
    let nextS = 0;
    let side = 1;
    for (let i = 0; i < m; i++) {
      const p = road[i];
      if (p.s < nextS) continue;
      nextS = p.s + 34;
      const off = side * (ROAD_HALF_W + 1.3);
      side = -side;
      const x = p.x + p.nx * off, z = p.z + p.nz * off;
      const y = heightAt(x, z);
      poles.push(xform(paint(new THREE.CylinderGeometry(0.06, 0.09, 6.2, 8).translate(0, 3.1, 0), null), [x, y, z]));
      const dirx = -p.nx * Math.sign(off), dirz = -p.nz * Math.sign(off);
      const ang = Math.atan2(dirx, dirz);
      poles.push(xform(paint(box(0.07, 0.07, 1.6, 1), null), [x + dirx * 0.75, y + 6.1, z + dirz * 0.75], ang));
      heads.push(xform(box(0.36, 0.12, 0.8, 1), [x + dirx * 1.5, y + 6.02, z + dirz * 1.5], ang));
      lampPositions.push(new THREE.Vector3(x + dirx * 1.5, y, z + dirz * 1.5));
    }
    const pm = new THREE.Mesh(merge(poles), new THREE.MeshStandardMaterial({ color: 0x3c4248, metalness: 0.7, roughness: 0.45 }));
    pm.castShadow = true;
    pm.name = "LampPoles";
    group.add(pm);
    const hm = new THREE.Mesh(merge(heads), lampHeadMaterial);
    hm.name = "LampHeads";
    group.add(hm);

    const glowGeo = new THREE.PlaneGeometry(10, 10).rotateX(-Math.PI / 2);
    const gc = document.createElement("canvas"); gc.width = gc.height = 128;
    const gg = gc.getContext("2d")!;
    const grad = gg.createRadialGradient(64, 64, 2, 64, 64, 62);
    grad.addColorStop(0, "rgba(255,205,140,0.9)");
    grad.addColorStop(0.35, "rgba(255,180,110,0.34)");
    grad.addColorStop(1, "rgba(255,160,90,0)");
    gg.fillStyle = grad; gg.fillRect(0, 0, 128, 128);
    const glowMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(gc), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 });
    lampGlows = new THREE.InstancedMesh(glowGeo, glowMat, lampPositions.length);
    const mtx = new THREE.Matrix4();
    lampPositions.forEach((lp, i) => {
      mtx.makeTranslation(lp.x, heightAt(lp.x, lp.z) + 0.07, lp.z);
      lampGlows.setMatrixAt(i, mtx);
    });
    lampGlows.name = "LampGlows";
    lampGlows.renderOrder = 3;
    group.add(lampGlows);

    const wood: THREE.BufferGeometry[] = [];
    nextS = 12;
    for (let i = 0; i < m; i++) {
      const p = road[i];
      if (p.s < nextS) continue;
      nextS = p.s + 24;
      for (const sd of [-1, 1]) {
        const off = sd * (ROAD_HALF_W + 0.85);
        const x = p.x + p.nx * off, z = p.z + p.nz * off;
        const y = heightAt(x, z);
        wood.push(xform(paint(box(0.12, 1.0, 0.12, 1), new THREE.Color(0xb4b2aa)), [x, y + 0.5, z]));
        wood.push(xform(paint(box(0.125, 0.2, 0.125, 1), new THREE.Color(0x151515)), [x, y + 0.88, z]));
      }
    }
    const wm = new THREE.Mesh(merge(wood), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.0 }));
    wm.name = "RoadPosts";
    group.add(wm);
    stats.lamps = lampPositions.length;
  }

  // Doerfli
  const windowGlowMaterials: THREE.MeshStandardMaterial[] = [];
  {
    const g = new THREE.CircleGeometry(squareR, 48).rotateX(-Math.PI / 2);
    const uv = g.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * squareR * 0.7, uv.getY(i) * squareR * 0.7);
    setUV2(g);
    const mesh = new THREE.Mesh(g, pbrMaterial(assets.cobble, { roughness: 0.85, metalness: 0 }));
    mesh.position.set(villageCenter.x, villageY + 0.03, villageCenter.z);
    mesh.receiveShadow = true;
    mesh.name = "VillageSquare";
    group.add(mesh);

    {
      // Pflasterstein-Zufahrt startet exakt am inneren Strassenrand und fuehrt nahtlos zum Dorfplatz
      const dx = villageCenter.x - vp.x, dz = villageCenter.z - vp.z;
      const fullDist = Math.hypot(dx, dz) || 1;
      const ux = dx / fullDist, uz = dz / fullDist;
      const startDist = ROAD_HALF_W + 0.15;
      const endDist = Math.max(startDist + 2, fullDist - squareR + 2.5);
      const len = endDist - startDist;
      const midDist = (startDist + endDist) * 0.5;
      const rg = new THREE.PlaneGeometry(5.2, len).rotateX(-Math.PI / 2);
      const u2 = rg.getAttribute("uv") as THREE.BufferAttribute;
      for (let i = 0; i < u2.count; i++) u2.setXY(i, u2.getX(i) * 1.6, u2.getY(i) * len / 3.5);
      setUV2(rg);
      const cobbleLaneMat = pbrMaterial(assets.cobble, { roughness: 0.88, metalness: 0 });
      const rm = new THREE.Mesh(rg, cobbleLaneMat);
      rm.position.set(vp.x + ux * midDist, vp.y + 0.025, vp.z + uz * midDist);
      rm.rotation.y = Math.atan2(dx, dz);
      rm.receiveShadow = true;
      rm.name = "VillageLane";
      group.add(rm);
    }

    const plasterMat = pbrMaterial(assets.plaster, { roughness: 0.94, metalness: 0, emissiveIntensity: 0, envMapIntensity: 0.65, vertexColors: true });
    const roofMat = pbrMaterial(assets.roof, { roughness: 0.84, metalness: 0, side: THREE.DoubleSide });
    const woodMat = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0, vertexColors: true });
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x4a4844, roughness: 0.94, metalness: 0, vertexColors: true });
    const frameMat = new THREE.MeshStandardMaterial({ color: 0xd8d2c4, roughness: 0.78, metalness: 0 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x141c24, roughness: 0.08, metalness: 0.35, envMapIntensity: 1.5 });
    const glowMat = new THREE.MeshStandardMaterial({ color: 0x2a1e10, emissive: 0xffb95c, emissiveIntensity: 0.0, roughness: 0.35, side: THREE.DoubleSide });
    windowGlowMaterials.push(glowMat);
    const shutterPalette = [0x334d30, 0x612a25, 0x324058, 0x4e3c2a].map((c) => new THREE.Color(c));
    const wallTints = [0xbdb7a9, 0xb5a995, 0xb0a397, 0xbab4a6, 0xa8ad9c, 0xb2a384].map((c) => new THREE.Color(c));

    const walls: THREE.BufferGeometry[] = [], roofs: THREE.BufferGeometry[] = [], wood: THREE.BufferGeometry[] = [];
    const stone: THREE.BufferGeometry[] = [], frames: THREE.BufferGeometry[] = [], glass: THREE.BufferGeometry[] = [], glow: THREE.BufferGeometry[] = [];

    interface HouseSpec { x: number; z: number; rot: number; w: number; d: number; floors: number; wall: number; shutter: number; balcony: boolean; timber: boolean; }
    const houses: HouseSpec[] = [];
    const count = 12;
    for (let k = 0; k < count; k++) {
      const a = (k / count) * Math.PI * 2 + 0.25;
      const rr = squareR + 7.5 + (k % 3) * 1.2;
      const x = villageCenter.x + Math.cos(a) * rr;
      const z = villageCenter.z + Math.sin(a) * rr;
      if (ridx.nearest(x, z).d < ROAD_HALF_W + 7) continue;
      // Zufahrtsgasse freihalten
      const lx = vp.x - villageCenter.x, lz = vp.z - villageCenter.z;
      const angLane = Math.atan2(lx, lz);
      let da = Math.abs(Math.atan2(Math.sin(Math.atan2(x - villageCenter.x, z - villageCenter.z) - angLane), Math.cos(Math.atan2(x - villageCenter.x, z - villageCenter.z) - angLane)));
      if (da < 0.42) continue;
      const rot = Math.atan2(villageCenter.x - x, villageCenter.z - z);
      houses.push({
        x, z, rot, w: 8 + hash2(k, 1, 2) * 4, d: 7 + hash2(k, 2, 2) * 3,
        floors: hash2(k, 3, 2) > 0.45 ? 3 : 2, wall: k % wallTints.length, shutter: k % shutterPalette.length,
        balcony: k % 2 === 0, timber: k % 3 === 1,
      });
    }
    for (let k = 0; k < 4; k++) {
      const p = road[(vi + (k * 2 - 3) * 40 + m) % m];
      const out = -inward;
      const off = out * (ROAD_HALF_W + 12);
      const x = p.x + p.nx * off, z = p.z + p.nz * off;
      if (Math.hypot(x - villageCenter.x, z - villageCenter.z) < squareR + 12) continue;
      const rot = Math.atan2(p.x - x, p.z - z);
      houses.push({ x, z, rot, w: 9 + k, d: 8, floors: 2 + (k % 2), wall: (k + 2) % wallTints.length, shutter: (k + 1) % shutterPalette.length, balcony: true, timber: k % 2 === 0 });
    }

    const place = (gg: THREE.BufferGeometry, h: HouseSpec, lx: number, ly: number, lz: number) => {
      const c = Math.cos(h.rot), s = Math.sin(h.rot);
      return xform(gg, [h.x + lx * c + lz * s, ly, h.z - lx * s + lz * c], h.rot);
    };

    for (const h of houses) {
      const gy = heightAt(h.x, h.z) - 0.2;
      const floorH = 2.9;
      const wallH = h.floors * floorH;
      const plinth = 0.75;
      stone.push(place(paint(box(h.w + 0.3, plinth + 0.5, h.d + 0.3, 0.5), new THREE.Color(0.85, 0.83, 0.78)), h, 0, gy + (plinth + 0.5) / 2 - 0.25, 0));
      walls.push(place(paint(box(h.w, wallH, h.d, 0.22), wallTints[h.wall]), h, 0, gy + plinth + wallH / 2, 0));
      const top = gy + plinth + wallH;
      const over = 1.0;
      const rw = h.w / 2 + over, rd = h.d / 2 + over * 0.8;
      const rh = h.d * 0.46;
      const roofGeo = new THREE.BufferGeometry();
      const v: number[] = [];
      const uvs: number[] = [];
      const tri = (a: number[], b: number[], c: number[]) => {
        v.push(...a, ...b, ...c);
        uvs.push(a[0] * 0.45, a[2] * 0.45 + a[1] * 0.3, b[0] * 0.45, b[2] * 0.45 + b[1] * 0.3, c[0] * 0.45, c[2] * 0.45 + c[1] * 0.3);
      };
      // Dachflaechen (Vorder- und Rueckseite), plus Ueberstand an Giebeln
      tri([-rw, 0, rd], [rw, 0, rd], [rw, rh, 0]);
      tri([-rw, 0, rd], [rw, rh, 0], [-rw, rh, 0]);
      tri([rw, 0, -rd], [-rw, 0, -rd], [-rw, rh, 0]);
      tri([rw, 0, -rd], [-rw, rh, 0], [rw, rh, 0]);
      // Unterseite der Traufe (dunkles Holzbrett) als duenne Flaeche
      roofGeo.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
      roofGeo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      roofGeo.computeVertexNormals();
      roofs.push(place(roofGeo, h, 0, top, 0));
      for (const sx of [-1, 1]) {
        const gg = new THREE.BufferGeometry();
        const xx = sx * (h.w / 2 + 0.005);
        const vv = sx > 0
          ? [xx, -0.05, -h.d / 2, xx, -0.05, h.d / 2, xx, rh - 0.08, 0]
          : [xx, -0.05, h.d / 2, xx, -0.05, -h.d / 2, xx, rh - 0.08, 0];
        gg.setAttribute("position", new THREE.Float32BufferAttribute(vv, 3));
        gg.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, h.d * 0.22, 0, h.d * 0.11, rh * 0.22], 2));
        gg.computeVertexNormals();
        walls.push(place(paint(gg, wallTints[h.wall]), h, 0, top, 0));
        // Ortgang-Brett
        for (const sz of [-1, 1]) {
          const len = Math.hypot(rd, rh);
          const b = box(0.1, 0.26, len, 1);
          b.rotateX(sz * Math.atan2(rh, rd));
          wood.push(place(paint(b, new THREE.Color(0x3e2a1b)), h, sx * rw, top + rh / 2 - 0.05, sz * rd / 2));
        }
      }
      for (const sz of [-1, 1]) {
        wood.push(place(paint(box(rw * 2, 0.24, 0.08, 1), new THREE.Color(0x4a3220)), h, 0, top - 0.1, sz * rd));
      }
      stone.push(place(paint(box(0.8, 2.0, 0.8, 0.8), new THREE.Color(1.05, 1.02, 0.98)), h, h.w * 0.25, top + rh * 0.62, -0.3));

      const winW = 1.05, winH = 1.45;
      for (let f = 0; f < h.floors; f++) {
        const wy = gy + plinth + f * floorH + 1.7;
        for (const side of [1, -1]) {
          const nWin = Math.max(2, Math.floor(h.w / 2.7));
          for (let k = 0; k < nWin; k++) {
            const lx = -h.w / 2 + (k + 0.5) * (h.w / nWin);
            if (f === 0 && side === 1 && Math.abs(lx) < 0.9) continue;
            const lz = side * (h.d / 2);
            const o = side;
            frames.push(place(box(winW + 0.22, winH + 0.22, 0.1, 1), h, lx, wy, lz + o * 0.04));
            glass.push(place(box(winW, winH, 0.06, 1), h, lx, wy, lz - o * 0.05));
            if (hash2(Math.round(lx * 10) + f * 7, Math.round(h.x), side + 3) > 0.28) {
              const pg = new THREE.PlaneGeometry(winW - 0.1, winH - 0.1);
              if (side < 0) pg.rotateY(Math.PI);
              glow.push(place(pg, h, lx, wy, lz + o * 0.012));
            }
            frames.push(place(box(0.05, winH, 0.08, 1), h, lx, wy, lz + o * 0.03));
            frames.push(place(box(winW, 0.05, 0.08, 1), h, lx, wy + 0.15, lz + o * 0.03));
            stone.push(place(paint(box(winW + 0.36, 0.1, 0.22, 1), null), h, lx, wy - winH / 2 - 0.14, lz + o * 0.1));
            const sc = shutterPalette[h.shutter];
            for (const sh of [-1, 1]) wood.push(place(paint(box(0.48, winH + 0.1, 0.06, 1), sc), h, lx + sh * (winW / 2 + 0.36), wy, lz + o * 0.05));
          }
        }
        for (const sx of [-1, 1]) {
          for (const lz of [-h.d / 4, h.d / 4]) {
            const lx = sx * h.w / 2;
            frames.push(place(box(0.1, winH + 0.22, winW + 0.22, 1), h, lx + sx * 0.04, wy, lz));
            glass.push(place(box(0.06, winH, winW, 1), h, lx - sx * 0.05, wy, lz));
            if (hash2(f, Math.round(lz * 3) + 9, Math.round(h.z)) > 0.35) {
              const pg = new THREE.PlaneGeometry(winW - 0.1, winH - 0.1).rotateY(sx > 0 ? Math.PI / 2 : -Math.PI / 2);
              glow.push(place(pg, h, lx + sx * 0.012, wy, lz));
            }
          }
        }
      }
      wood.push(place(paint(box(1.25, 2.3, 0.12, 1), new THREE.Color(0x4b2f1c)), h, 0, gy + plinth + 1.15, h.d / 2 + 0.03));
      frames.push(place(box(1.55, 2.5, 0.08, 1), h, 0, gy + plinth + 1.25, h.d / 2 + 0.005));
      stone.push(place(paint(box(1.9, 0.2, 0.7, 1), null), h, 0, gy + plinth - 0.08, h.d / 2 + 0.35));

      if (h.balcony && h.floors >= 2) {
        const by = gy + plinth + floorH + 0.55;
        const bw = h.w * 0.72;
        wood.push(place(paint(box(bw, 0.14, 1.3, 1), new THREE.Color(0x6b4a2e)), h, 0, by, h.d / 2 + 0.65));
        wood.push(place(paint(box(bw, 0.1, 0.08, 1), new THREE.Color(0x5a3b24)), h, 0, by + 1.0, h.d / 2 + 1.26));
        const n = Math.floor(bw / 0.26);
        for (let k = 0; k <= n; k++) wood.push(place(paint(box(0.05, 0.95, 0.05, 1), new THREE.Color(0x6b4a2e)), h, -bw / 2 + k * (bw / n), by + 0.52, h.d / 2 + 1.26));
        for (const sx of [-1, 1]) {
          wood.push(place(paint(box(0.08, 0.1, 1.3, 1), new THREE.Color(0x5a3b24)), h, sx * bw / 2, by + 1.0, h.d / 2 + 0.65));
          for (let k = 1; k < 5; k++) wood.push(place(paint(box(0.05, 0.95, 0.05, 1), new THREE.Color(0x6b4a2e)), h, sx * bw / 2, by + 0.52, h.d / 2 + k * 0.26));
          wood.push(place(paint(box(0.14, top + rh * 0.55 - by, 0.14, 1), new THREE.Color(0x5a3b24)), h, sx * (bw / 2 - 0.1), (by + top + rh * 0.55) / 2, h.d / 2 + 1.2));
        }
      }
      if (h.timber) {
        for (let f = 1; f <= h.floors; f++) {
          const yy = gy + plinth + f * floorH - 0.1;
          if (f < h.floors) {
            wood.push(place(paint(box(h.w + 0.06, 0.2, 0.08, 1), new THREE.Color(0x3e2a1b)), h, 0, yy, h.d / 2 + 0.02));
            wood.push(place(paint(box(h.w + 0.06, 0.2, 0.08, 1), new THREE.Color(0x3e2a1b)), h, 0, yy, -h.d / 2 - 0.02));
          }
        }
        for (const sx of [-1, 1]) {
          wood.push(place(paint(box(0.22, wallH, 0.1, 1), new THREE.Color(0x3e2a1b)), h, sx * (h.w / 2 - 0.1), gy + plinth + wallH / 2, h.d / 2 + 0.02));
          wood.push(place(paint(box(0.1, wallH, 0.22, 1), new THREE.Color(0x3e2a1b)), h, sx * (h.w / 2 + 0.02), gy + plinth + wallH / 2, h.d / 2 - 0.1));
        }
      }
    }

    // Kirche
    {
      let placed = false;
      for (let t = 0; t < 12 && !placed; t++) {
        const a = 2.4 + t * 0.5;
        const kx = villageCenter.x + Math.cos(a) * (squareR + 10);
        const kz = villageCenter.z + Math.sin(a) * (squareR + 10);
        if (ridx.nearest(kx, kz).d < ROAD_HALF_W + 9) continue;
        if (houses.some((h) => Math.hypot(h.x - kx, h.z - kz) < 11)) continue;
        placed = true;
        const ky = heightAt(kx, kz) - 0.2;
        const rot = Math.atan2(villageCenter.x - kx, villageCenter.z - kz);
        const hk: HouseSpec = { x: kx, z: kz, rot, w: 9, d: 15, floors: 2, wall: 3, shutter: 0, balcony: false, timber: false };
        walls.push(place(paint(box(9, 8.5, 15, 0.22), new THREE.Color(0xf4f0e6)), hk, 0, ky + 4.25, 0));
        stone.push(place(paint(box(9.4, 1.0, 15.4, 0.5), null), hk, 0, ky + 0.4, 0));
        const rg = new THREE.BufferGeometry();
        const rw = 5.6, rd = 8.6, rh = 4.4;
        const v = [-rw, 0, rd, rw, 0, rd, rw, rh, 0, -rw, 0, rd, rw, rh, 0, -rw, rh, 0, rw, 0, -rd, -rw, 0, -rd, -rw, rh, 0, rw, 0, -rd, -rw, rh, 0, rw, rh, 0,
          -4.5, 0, 7.5, -4.5, 0, -7.5, -4.5, rh * 0.95, 0, 4.5, 0, -7.5, 4.5, 0, 7.5, 4.5, rh * 0.95, 0];
        rg.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
        rg.setAttribute("uv", new THREE.Float32BufferAttribute(Array.from({ length: v.length / 3 * 2 }, (_, i) => (i % 2 ? v[Math.floor(i / 2) * 3 + 2] : v[Math.floor(i / 2) * 3]) * 0.45), 2));
        rg.computeVertexNormals();
        roofs.push(place(rg, hk, 0, ky + 8.5, 0));
        for (const sz of [-1, 1]) for (let k = -2; k <= 2; k++) {
          glass.push(place(box(0.9, 3.2, 0.08, 1), hk, k * 1.6 + (k === 0 ? 99 : 0), ky + 4.2, sz * 7.52));
          frames.push(place(box(1.15, 3.45, 0.06, 1), hk, k * 1.6 + (k === 0 ? 99 : 0), ky + 4.2, sz * 7.5));
        }
        const tz = 15 / 2 + 2.3;
        walls.push(place(paint(box(4.6, 18, 4.6, 0.22), new THREE.Color(0xf2eee4)), hk, 0, ky + 9, tz));
        stone.push(place(paint(box(5.0, 1.2, 5.0, 0.5), null), hk, 0, ky + 0.5, tz));
        const clock = new THREE.CircleGeometry(0.95, 24);
        frames.push(place(clock, hk, 0, ky + 14.6, tz + 2.32));
        const spire = new THREE.Mesh(new THREE.ConeGeometry(3.5, 9.5, 8), new THREE.MeshStandardMaterial({ color: 0x3a4742, roughness: 0.5, metalness: 0.4, envMapIntensity: 1.2 }));
        const c = Math.cos(rot), s = Math.sin(rot);
        spire.position.set(kx + tz * s, ky + 18 + 4.75, kz + tz * c);
        spire.castShadow = true;
        spire.name = "ChurchSpire";
        group.add(spire);
        const crossV = new THREE.Mesh(box(0.12, 1.6, 0.12, 1), new THREE.MeshStandardMaterial({ color: 0xc9a24a, metalness: 0.9, roughness: 0.3 }));
        crossV.position.copy(spire.position).y += 5.4;
        group.add(crossV);
        for (const yy of [6.5, 10.5]) {
          glass.push(place(box(0.8, 2.2, 0.08, 1), hk, 0, ky + yy, tz + 2.31));
          frames.push(place(box(1.05, 2.45, 0.05, 1), hk, 0, ky + yy, tz + 2.3));
        }
        wood.push(place(paint(box(1.8, 3.0, 0.12, 1), new THREE.Color(0x3e2a1b)), hk, 0, ky + 1.6, tz + 2.32));
        stats.church = 1;
      }
    }

    // Dorfbrunnen
    {
      const fx = villageCenter.x, fz = villageCenter.z, fy = villageY;
      const basin = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.45, 0.95, 8), new THREE.MeshStandardMaterial({ color: 0x8d8a80, roughness: 0.85 }));
      basin.position.set(fx, fy + 0.47, fz);
      basin.castShadow = basin.receiveShadow = true;
      group.add(basin);
      const water = new THREE.Mesh(new THREE.CircleGeometry(2.12, 24).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x2d4a55, roughness: 0.04, metalness: 0.2, envMapIntensity: 1.8 }));
      water.position.set(fx, fy + 0.8, fz);
      group.add(water);
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.36, 2.8, 8), new THREE.MeshStandardMaterial({ color: 0x8d8a80, roughness: 0.85 }));
      col.position.set(fx, fy + 1.4, fz);
      col.castShadow = true;
      group.add(col);
      stats.fountain = 1;
    }

    const addMerged = (list: THREE.BufferGeometry[], mat: THREE.Material, name: string, shadow = true) => {
      if (!list.length) return;
      const mesh = new THREE.Mesh(merge(list), mat);
      mesh.castShadow = shadow; mesh.receiveShadow = true;
      mesh.name = name;
      group.add(mesh);
    };
    addMerged(walls, plasterMat, "HouseWalls");
    addMerged(roofs, roofMat, "HouseRoofs");
    addMerged(wood, woodMat, "HouseWood", false);
    addMerged(stone, stoneMat, "HouseStone");
    addMerged(frames, frameMat, "WindowFrames", false);
    addMerged(glass, glassMat, "WindowGlass", false);
    addMerged(glow, glowMat, "WindowGlow", false);
    stats.houses = houses.length;
  }

  // Baeume: Alpha-Branch-Karten fuer Fichten & Laubbaeume (realistische Nadelzweige statt Geometrie-Kegel!)
  {
    const makePineCardTex = (): THREE.CanvasTexture => {
      const c = document.createElement("canvas"); c.width = c.height = 256;
      const g = c.getContext("2d")!;
      g.clearRect(0, 0, 256, 256);
      // Zentralstamm-Schatten
      g.strokeStyle = "#221810"; g.lineWidth = 5;
      g.beginPath(); g.moveTo(128, 252); g.lineTo(128, 24); g.stroke();
      // Organische, zackige Tannenzweige in mehreren Lagen (dunkelgruen -> sonnenbeschienene Spitzen)
      const layers = 11;
      for (let l = 0; l < layers; l++) {
        const t = l / (layers - 1);
        const y = 240 - t * 210;
        const span = (1 - t * 0.84) * 108 + 14;
        for (const side of [-1, 1]) {
          const tipX = 128 + side * (span * (0.86 + hash2(l, side + 2, 11) * 0.24));
          const tipY = y + (1 - t) * 18 - 4 + (hash2(l, side + 5, 11) - 0.5) * 10;
          // Zweig-Silhouette aus Nadelbuescheln
          const steps = 10;
          for (let k = 0; k <= steps; k++) {
            const u = k / steps;
            const bx = 128 + (tipX - 128) * u;
            const by = y + (tipY - y) * u;
            const r = (1 - u * 0.65) * (15 + (1 - t) * 8);
            const bright = u * 0.55 + t * 0.35;
            const cr = Math.round(24 + bright * 28);
            const cg = Math.round(46 + bright * 34);
            const cb = Math.round(30 + bright * 18);
            g.fillStyle = `rgb(${cr},${cg},${cb})`;
            // Zackige Nadel-Bueschel
            for (let n = 0; n < 5; n++) {
              const ang = (n / 5) * Math.PI * 2 + hash2(l * 13 + k, n, 17);
              const nr = r * (0.65 + hash2(k, n + l, 19) * 0.55);
              g.beginPath();
              g.moveTo(bx, by);
              g.lineTo(bx + Math.cos(ang - 0.28) * nr * 0.55, by + Math.sin(ang - 0.28) * nr * 0.55);
              g.lineTo(bx + Math.cos(ang) * nr, by + Math.sin(ang) * nr);
              g.lineTo(bx + Math.cos(ang + 0.28) * nr * 0.55, by + Math.sin(ang + 0.28) * nr * 0.55);
              g.closePath();
              g.fill();
            }
          }
        }
      }
      // Baumspitze
      g.fillStyle = "#2e4a2d";
      g.beginPath(); g.moveTo(128, 8); g.lineTo(116, 42); g.lineTo(140, 42); g.closePath(); g.fill();
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    };

    const makeLeafCardTex = (): THREE.CanvasTexture => {
      const c = document.createElement("canvas"); c.width = c.height = 256;
      const g = c.getContext("2d")!;
      g.clearRect(0, 0, 256, 256);
      // Organische, asymmetrische Ast-Cluster (bricht runde Kugel-Silhouetten auf)
      const lobes: [number, number, number][] = [[128, 72, 56], [84, 132, 50], [174, 126, 48], [122, 162, 46]];
      for (let k = 0; k < 155; k++) {
        const lobe = lobes[k % lobes.length];
        const a = hash2(k, 1, 29) * Math.PI * 2;
        const rr = Math.pow(hash2(k, 2, 29), 0.62) * lobe[2];
        const x = lobe[0] + Math.cos(a) * rr * 1.15;
        const y = lobe[1] + Math.sin(a) * rr * 0.88;
        const rad = 9 + hash2(k, 3, 29) * 16;
        const shade = 0.30 + (1 - y / 256) * 0.60 + hash2(k, 4, 29) * 0.16;
        const cr = Math.round(28 + shade * 46);
        const cg = Math.round(48 + shade * 60);
        const cb = Math.round(20 + shade * 24);
        g.fillStyle = `rgb(${cr},${cg},${cb})`;
        g.beginPath();
        g.ellipse(x, y, rad, rad * 0.66, hash2(k, 5, 29) * 3.14, 0, Math.PI * 2);
        g.fill();
      }
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    };

    // Volumetric 3D multi-tier Alpine spruces & multi-lobe deciduous trees (ZERO flat crossed cards!)
    const spruceGeo = buildVolumetricSpruceGeo(9.2, 2.55, [0.16, 0.32, 0.16], 4);
    const spruceTrunkGeo = new THREE.CylinderGeometry(0.12, 0.26, 3.4, 5).translate(0, 1.7, 0);
    const leafGeo = buildVolumetricBroadleafGeo(7.6, 2.85, [0.24, 0.44, 0.17]);
    const leafTrunkGeo = new THREE.CylinderGeometry(0.17, 0.34, 4.4, 5).translate(0, 2.2, 0);

    const spots: { x: number; z: number; s: number; spruce: boolean; rot: number }[] = [];
    let tries = 0;
    while (spots.length < 175 && tries < 30000) {
      tries++;
      const x = (hash2(tries, 1, 71) - 0.5) * (WORLD_HALF * 2 - 10);
      const z = (hash2(tries, 2, 71) - 0.5) * (WORLD_HALF * 2 - 10);
      const { d } = ridx.nearest(x, z);
      if (d < ROAD_HALF_W + 4.8) continue;
      if (Math.hypot(x - villageCenter.x, z - villageCenter.z) < squareR + 22) continue;
      const dens = fbm(x * 0.012, z * 0.012, 64, 3, 19);
      const r = Math.hypot(x, z);
      const want = dens > 0.50 || r > 175;
      if (!want && hash2(tries, 3, 71) > 0.12) continue;
      spots.push({ x, z, s: 0.85 + hash2(tries, 4, 71) * 0.78, spruce: hash2(tries, 5, 71) > 0.28 || r > 168, rot: hash2(tries, 6, 71) * 6.28 });
    }
    // Strassennahe hohe Schweizer Fichten entlang der Kurven (rahmen die Fahrbahn ein)
    for (let k = 0; k < road.length; k += 36) {
      const p = road[k];
      for (const side of [-1, 1]) {
        if (hash2(k, side + 11, 77) > 0.56) continue;
        const off = ROAD_HALF_W + 5.6 + hash2(k, side + 13, 78) * 8.2;
        const x = p.x + p.nx * side * off;
        const z = p.z + p.nz * side * off;
        if (Math.abs(x) > WORLD_HALF - 8 || Math.abs(z) > WORLD_HALF - 8) continue;
        if (ridx.nearest(x, z).d < ROAD_HALF_W + 5.0) continue;
        if (Math.hypot(x - villageCenter.x, z - villageCenter.z) < squareR + 18) continue;
        spots.push({ x, z, s: 1.05 + hash2(k, side + 17, 79) * 0.72, spruce: true, rot: hash2(k, side + 19, 80) * 6.28 });
      }
    }
    const spruces = spots.filter((sp) => sp.spruce);
    const leafy = spots.filter((sp) => !sp.spruce);
    const foliageMat = new THREE.MeshStandardMaterial({ roughness: 0.88, metalness: 0.0, vertexColors: true });
    applyNeedleSprayMaterial(foliageMat);
    const barkMat = new THREE.MeshStandardMaterial({ color: 0x3b2a1d, roughness: 0.95, metalness: 0.0 });
    const leafMat = new THREE.MeshStandardMaterial({ roughness: 0.86, metalness: 0.0, vertexColors: true });
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pv = new THREE.Vector3(), col = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
    const makeInst = (geo: THREE.BufferGeometry, mat: THREE.Material, list: typeof spots, name: string, tint: boolean) => {
      const im = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
      list.forEach((sp, i) => {
        q.setFromAxisAngle(up, sp.rot);
        sc.set(sp.s, sp.s * (0.9 + (i % 5) * 0.06), sp.s);
        pv.set(sp.x, heightAt(sp.x, sp.z) - 0.15, sp.z);
        mtx.compose(pv, q, sc);
        im.setMatrixAt(i, mtx);
        if (tint) { col.setRGB(0.8 + hash2(i, 7, 3) * 0.35, 0.84 + hash2(i, 8, 3) * 0.32, 0.78 + hash2(i, 9, 3) * 0.28); im.setColorAt(i, col); }
      });
      im.count = list.length;
      im.castShadow = false; im.receiveShadow = true;
      im.name = name;
      group.add(im);
    };
    // Volumetrisches GLB tree_alpine_spruce_aaa (2242 Tris) ersetzt die Spruce-Instanzen, sobald es geladen ist.
    // Bis dahin bleiben die bisherigen volumetrischen Spruce-Meshes als Platzhalter sichtbar.
    const spruceFallback: THREE.InstancedMesh[] = [];
    const makeInstTracked = (geo: THREE.BufferGeometry, mat: THREE.Material, list: typeof spots, name: string, tint: boolean) => {
      const before = group.children.length;
      makeInst(geo, mat, list, name, tint);
      for (let i = before; i < group.children.length; i++) spruceFallback.push(group.children[i] as THREE.InstancedMesh);
    };
    makeInstTracked(spruceGeo, foliageMat, spruces, "SpruceFoliage", true);
    makeInstTracked(spruceTrunkGeo, barkMat, spruces, "SpruceTrunks", false);
    // Budget: GLB-Fichte = 2242 Tris. 36 Stueck ~ 80.7k Tris, damit die Szene sicher unter 135k Tris bleibt.
    // Mehr 3D-Fichten entlang der Sichtachse: die strassennahen zuerst, 16 statt 10 (Budget <= 135k Tris).
    const spruceGlbList = spruces
      .map((sp) => ({ sp, d: ridx.nearest(sp.x, sp.z).d }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 5)
      .map((e) => e.sp);
    // Sichtbare Fichten-Gruppen links und rechts vor dem Start (Landstrasse), damit die Wiese nicht leer wirkt.
    {
      const startIdx = Math.floor(road.length * 0.06);
      const ahead = [32, 58];
      for (const step of ahead) {
        const p = road[(startIdx + step) % road.length];
        for (const side of [-1, 1]) {
          const off = ROAD_HALF_W + 13.5 + (step % 3) * 2.4;
          const x = p.x + p.nx * side * off;
          const z = p.z + p.nz * side * off;
          if (Math.hypot(x - villageCenter.x, z - villageCenter.z) < squareR + 16) continue;
          spruceGlbList.push({ x, z, s: 0.78 + (step % 5) * 0.04, spruce: true, rot: step * 0.7 + side });
        }
      }
    }
    stats.spruceGlbTarget = spruceGlbList.length;
    if (typeof window !== "undefined" && spruceGlbList.length > 0) {
      const spruceBase = import.meta.env.BASE_URL ?? "/";
      new GLTFLoader().load(`${spruceBase}models/tree_alpine_spruce_aaa.glb`, (gltf) => {
        gltf.scene.updateMatrixWorld(true);
        const parts: { geo: THREE.BufferGeometry; mat: THREE.Material; needle: boolean }[] = [];
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const srcMat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
          const mat = srcMat.clone();
          const needle = /needle|leaf|foliage/i.test(srcMat.name) || srcMat.transparent || srcMat.alphaTest > 0;
          if (needle) {
            mat.alphaTest = 0.45;
            mat.transparent = false;
            mat.depthWrite = true;
            mat.side = THREE.DoubleSide;
          }
          mat.roughness = Math.max(mat.roughness, needle ? 0.86 : 0.9);
          mat.metalness = 0;
          const phys = mat as THREE.MeshPhysicalMaterial;
          if (phys.transmission) phys.transmission = 0;
          const geo = mesh.geometry.clone();
          geo.applyMatrix4(mesh.matrixWorld);
          parts.push({ geo, mat, needle });
        });
        if (!parts.length) return;
        const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pv = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
        parts.forEach((part, pi) => {
          const im = new THREE.InstancedMesh(part.geo, part.mat, spruceGlbList.length);
          spruceGlbList.forEach((sp, i) => {
            q.setFromAxisAngle(up, sp.rot);
            // GLB ist 12 m hoch; Skala so, dass die Fichten etwa 9-15 m hoch werden.
            const s = sp.s * 0.92;
            sc.set(s, s * (0.92 + (i % 5) * 0.05), s);
            pv.set(sp.x, heightAt(sp.x, sp.z) - 0.12, sp.z);
            mtx.compose(pv, q, sc);
            im.setMatrixAt(i, mtx);
          });
          im.castShadow = false;
          im.receiveShadow = true;
          im.name = part.needle ? "SpruceGlbNeedles" : `SpruceGlbBark${pi}`;
          group.add(im);
        });
        for (const fb of spruceFallback) fb.visible = false;
        stats.spruceGlb = spruceGlbList.length;
      }, undefined, () => {
        stats.spruceGlb = 0;
      });
    }
    makeInst(leafGeo, leafMat, leafy, "LeafFoliage", true);
    makeInst(leafTrunkGeo, barkMat, leafy, "LeafTrunks", false);
    // Facettierte Low-Poly-Laubkronen nicht zeigen; die Strasse wird von den 3D-Fichten gerahmt.
    for (const child of group.children) {
      if (child.name === "LeafFoliage" || child.name === "LeafTrunks") child.visible = false;
    }
    stats.trees = spots.length;
  }

  // Weiches, mehrhalmiges Alpha-Alpengras (ZERO Origami-Dreiecke!), GPU-Wind & Fahrzeug-Biegung
  const grassUniforms = { uTime: { value: 0 }, uCar: { value: new THREE.Vector3() }, uWind: { value: 1 } };
  {
    const makeMeadowGrassTex = (): THREE.CanvasTexture => {
      const c = document.createElement("canvas");
      c.width = 256; c.height = 256;
      const ctx = c.getContext("2d")!;
      ctx.clearRect(0, 0, 256, 256);
      // 38 soft curved overlapping meadow grass blades with natural taper & wispy tips
      let sd = 4219;
      const rn = () => { sd = (sd * 16807) % 2147483647; return (sd - 1) / 2147483646; };
      for (let b = 0; b < 38; b++) {
        const bx = 26 + (b / 37) * 204 + (rn() - 0.5) * 14;
        const h = 115 + rn() * 125;
        const lean = (rn() - 0.5) * 78;
        const w = 4.5 + rn() * 5.0;
        const grad = ctx.createLinearGradient(bx, 256, bx + lean, 256 - h);
        const shade = Math.round(rn() * 28);
        grad.addColorStop(0.0, `rgb(${24 + shade}, ${52 + shade}, ${18 + Math.round(shade * 0.4)})`);
        grad.addColorStop(0.55, `rgb(${54 + shade}, ${108 + shade}, ${34 + Math.round(shade * 0.5)})`);
        grad.addColorStop(1.0, `rgb(${98 + shade}, ${152 + shade}, ${54 + Math.round(shade * 0.6)})`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(bx - w * 0.5, 256);
        ctx.quadraticCurveTo(bx + lean * 0.35 - w * 0.25, 256 - h * 0.55, bx + lean, 256 - h);
        ctx.quadraticCurveTo(bx + lean * 0.35 + w * 0.35, 256 - h * 0.52, bx + w * 0.5, 256);
        ctx.closePath();
        ctx.fill();
      }
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      return tex;
    };
    const grassTex = makeMeadowGrassTex();

    // 2 crossed gently arched meadow grass cards (4 Tris per tuft, soft upward normals)
    const pos: number[] = [], uvs: number[] = [], idx: number[] = [];
    const addCard = (yaw: number, w: number, h: number) => {
      const base = pos.length / 3;
      const cs = Math.cos(yaw), sn = Math.sin(yaw);
      const hw = w * 0.5;
      pos.push(
        -hw * cs, 0, -hw * sn,
         hw * cs, 0,  hw * sn,
        -hw * cs * 1.12, h, -hw * sn * 1.12,
         hw * cs * 1.12, h,  hw * sn * 1.12,
      );
      uvs.push(0, 0, 1, 0, 0, 1, 1, 1);
      idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    };
    addCard(0.0, 0.58, 0.40);
    addCard(Math.PI * 0.5, 0.58, 0.38);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    // Tilt normals softly upward so grass blends seamlessly with the meadow
    const gn = g.getAttribute("normal");
    for (let k = 0; k < gn.count; k++) gn.setXYZ(k, 0, 1, 0);
    stats.grassTuftTris = idx.length / 3;

    const spots: number[] = [];
    let tries = 0;
    const target = 300;
    while (spots.length / 4 < target && tries < 40000) {
      tries++;
      const x = (hash2(tries, 11, 5) - 0.5) * (WORLD_HALF * 2 - 6);
      const z = (hash2(tries, 12, 5) - 0.5) * (WORLD_HALF * 2 - 6);
      const { d } = ridx.nearest(x, z);
      if (d < ROAD_HALF_W + 0.55) continue;
      if (Math.hypot(x - villageCenter.x, z - villageCenter.z) < squareR + 0.8) continue;
      const verge = d < ROAD_HALF_W + 9;
      if (!verge && hash2(tries, 13, 5) > 0.24) continue;
      if (Math.hypot(x, z) > 198) continue;
      spots.push(x, z, 0.95 + hash2(tries, 14, 5) * 0.85, hash2(tries, 15, 5) * 6.283);
    }
    // Dichte saftige Gras-Bueschel direkt am Strassenrand (0.65-4.5 m neben dem Asphalt)
    for (let k = 0; k < road.length; k += 18) {
      const p = road[k];
      for (const side of [-1, 1]) {
        const off = ROAD_HALF_W + 0.65 + hash2(k, side + 3, 21) * 3.8;
        const along = (hash2(k, side + 5, 22) - 0.5) * 2.0;
        const x = p.x + p.nx * side * off + p.tx * along;
        const z = p.z + p.nz * side * off + p.tz * along;
        if (ridx.nearest(x, z).d < ROAD_HALF_W + 0.55) continue;
        if (Math.hypot(x - villageCenter.x, z - villageCenter.z) < squareR + 0.8) continue;
        spots.push(x, z, 0.85 + hash2(k, side + 7, 23) * 0.78, hash2(k, side + 9, 24) * 6.283);
      }
    }
    const count = spots.length / 4;
    const mat = new THREE.MeshStandardMaterial({ map: grassTex, alphaTest: 0.35, color: 0xffffff, roughness: 0.84, metalness: 0, side: THREE.DoubleSide });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = grassUniforms.uTime;
      shader.uniforms.uCar = grassUniforms.uCar;
      shader.uniforms.uWind = grassUniforms.uWind;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>
uniform float uTime; uniform vec3 uCar; uniform float uWind;
varying float vBladeH; varying float vVar;`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>
{
  vec3 ipos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  float hgt = uv.y;
  vBladeH = hgt;
  float ph = ipos.x * 0.35 + ipos.z * 0.27;
  float gust = sin(uTime * 1.6 + ph) * 0.6 + sin(uTime * 3.1 + ph * 1.7) * 0.25 + 0.35;
  float bend = hgt * hgt;
  transformed.x += gust * 0.14 * bend * uWind;
  transformed.z += cos(uTime * 1.2 + ph * 0.8) * 0.09 * bend * uWind;
  vec2 away = ipos.xz - uCar.xz;
  float dist = length(away);
  float push = smoothstep(2.8, 0.7, dist);
  vec2 dir = dist > 0.001 ? away / dist : vec2(1.0, 0.0);
  float cs = instanceMatrix[0][0]; float sn = instanceMatrix[0][2];
  float sca = max(length(vec2(cs, sn)), 0.001);
  vec2 loc = vec2(dir.x * cs - dir.y * sn, dir.x * sn + dir.y * cs) / sca;
  transformed.xz += loc * push * 0.55 * bend;
  transformed.y -= push * 0.25 * bend;
  vVar = fract(sin(dot(ipos.xz, vec2(12.9898, 78.233))) * 43758.5453);
}`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>
varying float vBladeH; varying float vVar;`)
        .replace("#include <color_fragment>", `#include <color_fragment>
{
  vec3 root = vec3(0.05, 0.12, 0.04);
  vec3 tip = mix(vec3(0.16, 0.36, 0.12), vec3(0.28, 0.50, 0.18), vVar);
  diffuseColor.rgb *= mix(root, tip, smoothstep(0.0, 1.0, vBladeH)) * (0.88 + vVar * 0.26);
}`);
    };
    mat.customProgramCacheKey = () => "branched-grass-v2-emerald";
    const im = new THREE.InstancedMesh(g, mat, count);
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pv = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < count; i++) {
      const x = spots[i * 4], z = spots[i * 4 + 1], s = spots[i * 4 + 2];
      q.setFromAxisAngle(up, spots[i * 4 + 3]);
      sc.set(s * 1.05, s * (0.78 + hash2(i, 3, 8) * 0.52), s * 1.05);
      pv.set(x, heightAt(x, z) - 0.03, z);
      mtx.compose(pv, q, sc);
      im.setMatrixAt(i, mtx);
    }
    im.receiveShadow = true;
    im.castShadow = false;
    im.name = "BranchedGrass";
    group.add(im);
    stats.grassTufts = count;
  }

  // Bemooste Alpen-Felsbrocken & Strassenrand-Boeschungen (1 Draw Call, bricht leere Wiesen auf)
  {
    const rawGeo = new THREE.IcosahedronGeometry(1.0, 0);
    const g = rawGeo.toNonIndexed();
    rawGeo.dispose();
    const pos = g.getAttribute("position") as THREE.BufferAttribute;
    const cols = new Float32Array(pos.count * 3);
    const cDarkGranite = new THREE.Color(0x1c2028);
    const cLightGranite = new THREE.Color(0x7c828b);
    const cMoss = new THREE.Color(0x27491e);
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const n = 0.72 + 0.44 * fbm(x * 2.3 + 3.1, z * 2.3 - 2.4, 32, 3, 61);
      const crack = fbm(x * 4.7 - 1.2, y * 4.7 + z * 3.1, 16, 2, 67);
      x *= n * 1.26;
      z *= n * 1.16;
      y = y > 0 ? y * n * 0.82 : y * 0.45;
      pos.setXYZ(i, x, y, z);
      tmp.copy(cDarkGranite).lerp(cLightGranite, THREE.MathUtils.clamp(crack * 1.25 - 0.15, 0, 1));
      const mossMix = smoothstep(0.26, 0.74, y / Math.max(0.25, n));
      tmp.lerp(cMoss, mossMix * 0.65);
      cols[i * 3] = tmp.r; cols[i * 3 + 1] = tmp.g; cols[i * 3 + 2] = tmp.b;
    }
    g.setAttribute("color", new THREE.BufferAttribute(cols, 3));
    g.computeVertexNormals();
    const bMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.90,
      metalness: 0.02,
      flatShading: true,
    });
    const bSpots: { x: number; z: number; sx: number; sy: number; sz: number; rot: number }[] = [];
    for (let k = 0; k < road.length; k += 14) {
      const p = road[k];
      for (const side of [-1, 1]) {
        if (hash2(k, side + 31, 91) > 0.46) continue;
        const off = ROAD_HALF_W + 2.4 + hash2(k, side + 33, 92) * 6.5;
        const x = p.x + p.nx * side * off;
        const z = p.z + p.nz * side * off;
        if (Math.abs(x) > WORLD_HALF - 8 || Math.abs(z) > WORLD_HALF - 8) continue;
        if (ridx.nearest(x, z).d < ROAD_HALF_W + 2.0) continue;
        if (Math.hypot(x - villageCenter.x, z - villageCenter.z) < squareR + 12) continue;
        const baseS = 0.75 + hash2(k, side + 35, 93) * 1.65;
        bSpots.push({
          x, z,
          sx: baseS * (0.9 + hash2(k, side + 37, 94) * 0.7),
          sy: baseS * (0.55 + hash2(k, side + 39, 95) * 0.55),
          sz: baseS * (0.85 + hash2(k, side + 41, 96) * 0.65),
          rot: hash2(k, side + 43, 97) * 6.283,
        });
      }
    }
    const bim = new THREE.InstancedMesh(g, bMat, bSpots.length);
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pv = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < bSpots.length; i++) {
      const b = bSpots[i];
      q.setFromAxisAngle(up, b.rot);
      sc.set(b.sx, b.sy, b.sz);
      pv.set(b.x, heightAt(b.x, b.z) - b.sy * 0.22, b.z);
      mtx.compose(pv, q, sc);
      bim.setMatrixAt(i, mtx);
    }
    bim.receiveShadow = true;
    bim.castShadow = false;
    bim.name = "RoadsideBoulders";
    group.add(bim);
    stats.boulders = bSpots.length;
  }

  // Echte fotorealistische 3D-Schweizer-Alpenkette (Ridged-Multifractal + Erosions-Shader, 1 Draw Call)
  // Warmes tiefstehendes Alpen-Sonnenlicht vs. tiefes Kobaltblau in den Schatten (@MrAndy-Optik)
  const alpsSunDir = new THREE.Vector3(0.82, 0.38, -0.42).normalize();
  {
    const radSegs = 144;
    const ringSegs = 18;
    const rMin = WORLD_HALF + 36;
    const rMax = 1280;
    const pos: number[] = [], idx: number[] = [];

    const vNoise2 = (x: number, z: number, seed: number): number => {
      const ix = Math.floor(x), iz = Math.floor(z);
      const fx = x - ix, fz = z - iz;
      const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
      const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed);
      const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
      return (a + (b - a) * ux) * (1 - uz) + (c + (d - c) * ux) * uz;
    };
    const ridgeOctave = (x: number, z: number, seed: number): number => {
      const n = vNoise2(x, z, seed) * 2.0 - 1.0;
      const r = 1.0 - Math.abs(n);
      return r * r;
    };
    const alpineHeight = (x: number, z: number, v: number): number => {
      // Domain-Warping fuer natuerliche Gletscher-Couloirs und scharfe Grate
      const wx = x * 0.0022 + (fbm(x * 0.0018 + 3.7, z * 0.0018 - 2.1, 128, 2, 31) - 0.5) * 0.95;
      const wz = z * 0.0022 + (fbm(x * 0.0018 - 5.3, z * 0.0018 + 4.9, 128, 2, 37) - 0.5) * 0.95;

      let h = 0;
      let amp = 1.0;
      let freq = 1.0;
      let weight = 1.0;
      for (let o = 0; o < 5; o++) {
        let s = ridgeOctave(wx * freq + o * 11.3, wz * freq - o * 7.1, 53 + o * 13);
        s *= weight;
        weight = Math.min(1.0, Math.max(0.0, s * 1.65));
        h += s * amp;
        freq *= 2.08;
        amp *= 0.49;
      }

      // Zweite markante Gipfel-Modulation rund ums Tal (Eiger/Matterhorn-Silhouetten)
      const ang = Math.atan2(z, x);
      const peakCluster = 0.72 + 0.34 * Math.sin(ang * 5.0 + 0.8) * Math.sin(ang * 5.0 + 0.8)
        + 0.22 * Math.cos(ang * 9.0 - 1.4);

      // Sanfter Uebergang vom Talboden (v=0) ueber bewaldete Flanken bis zu 240-460m Hochgipfeln
      const rise = smoothstep(0.0, 0.26, v) * (0.20 + 0.80 * Math.pow(v, 0.88));
      const outerDrop = 1.0 - smoothstep(0.86, 1.0, v) * 0.42;
      const baseH = baseTerrain(x, z) * (1.0 - smoothstep(0.0, 0.22, v));
      const mountainY = h * 305.0 * peakCluster * rise * outerDrop + smoothstep(0.05, 0.55, v) * 38.0 * outerDrop;
      return baseH + mountainY - 0.6;
    };

    for (let j = 0; j <= ringSegs; j++) {
      const v = j / ringSegs;
      // Nicht-lineare Ringverteilung: feinere Aufloesung nahe am Tal und auf den Hauptgraten
      const r = rMin + (rMax - rMin) * Math.pow(v, 1.38);
      for (let i = 0; i <= radSegs; i++) {
        const a = (i / radSegs) * Math.PI * 2;
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        pos.push(x, j === 0 ? -45.0 : alpineHeight(x, z, v), z);
      }
    }
    const stride = radSegs + 1;
    for (let j = 0; j < ringSegs; j++) {
      for (let i = 0; i < radSegs; i++) {
        const a = j * stride + i, b = a + 1, c = a + stride, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();

    const mat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: {
        uSunDir: { value: alpsSunDir.clone() },
        uHazeColor: { value: new THREE.Color(0x7eaad8) },
        uHorizonColor: { value: new THREE.Color(0x88b0d6) },
        uCliffDiff: { value: null as THREE.Texture | null },
        uCliffNor: { value: null as THREE.Texture | null },
        uCliffArm: { value: null as THREE.Texture | null },
        uCliffReady: { value: 0 },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform vec3 uHazeColor;
        uniform vec3 uHorizonColor;
        uniform sampler2D uCliffDiff;
        uniform sampler2D uCliffNor;
        uniform sampler2D uCliffArm;
        uniform float uCliffReady;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash21(i), b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        float rfbm(vec2 p) {
          float s = 0.0, a = 0.52;
          mat2 m = mat2(0.80, -0.60, 0.60, 0.80);
          for (int i = 0; i < 4; i++) {
            float n = 1.0 - abs(vnoise(p) * 2.0 - 1.0);
            s += a * n * n;
            p = m * p * 2.07 + vec2(13.7, 9.2);
            a *= 0.48;
          }
          return s;
        }
        float fbm3(vec2 p) {
          return vnoise(p) * 0.56 + vnoise(p * 2.13 + 7.4) * 0.29 + vnoise(p * 4.41 - 3.2) * 0.15;
        }

        void main() {
          vec3 wp = vWorldPos;
          vec3 nGeom = normalize(vWorldNormal);

          // Hochfrequente Fels- & Couloir-Mikronormalen im World-Space (scharfkantiger Alpengranit)
          float eps = 3.2;
          vec2 pRock = wp.xz * 0.026 + vec2(wp.y * 0.011, -wp.y * 0.009);
          float rC = rfbm(pRock);
          float rX = rfbm(pRock + vec2(eps * 0.026, 0.0));
          float rZ = rfbm(pRock + vec2(0.0, eps * 0.026));
          float strata = vnoise(vec2(wp.y * 0.14 + rC * 1.4, (wp.x + wp.z) * 0.018));

          // Fels-Detail staerker auf steilen Waenden, sanfter auf Schneefeldern
          float cliffFactor = 1.0 - smoothstep(0.45, 0.82, nGeom.y);
          float bumpStrength = mix(0.28, 0.85, cliffFactor);
          vec3 nDetail = normalize(nGeom + vec3((rC - rX) * bumpStrength * 3.4, 0.0, (rC - rZ) * bumpStrength * 3.4));

          // Hoehen- & Hangneigungs-Masken (Tal -> Fichtenwald -> Geroell -> Granit -> Firn/Schnee)
          float elev = wp.y;
          float gullyNoise = rfbm(wp.xz * 0.0085 + 2.3);
          float microNoise = fbm3(wp.xz * 0.075);

          // 1. Talflanken: tiefes Alpen-Fichtengruen (#1B2E1E) unterhalb 95m -> null weisser Bergfuss!
          vec3 meadowCol = mix(vec3(0.106, 0.180, 0.118), vec3(0.15, 0.25, 0.13), microNoise);
          vec3 spruceCol = mix(vec3(0.07, 0.13, 0.08), vec3(0.115, 0.195, 0.12), rC);
          vec3 footCol = vec3(0.106, 0.180, 0.118); // #1B2E1E tiefes Alpen-Fichtengruen
          vec3 lowerCol = mix(footCol, mix(meadowCol, spruceCol, smoothstep(20.0, 72.0, elev)), smoothstep(6.0, 44.0, elev));

          // 2. Steile Alpen-Granit- & Schieferwaende (scharfkantige Rippen & Couloirs)
          vec3 darkGranite = vec3(0.28, 0.30, 0.34);
          vec3 midSlate = vec3(0.40, 0.40, 0.41);
          vec3 warmOchreRock = vec3(0.46, 0.39, 0.32);
          vec3 rockCol = mix(darkGranite, midSlate, clamp(strata * 0.72 + rC * 0.38, 0.0, 1.0));
          rockCol = mix(rockCol, warmOchreRock, smoothstep(0.48, 0.85, microNoise) * 0.48);
          rockCol *= 0.72 + 0.42 * smoothstep(0.16, 0.76, rC);

          // Poly Haven CC0 rock_face_03: triplanares Fels-PBR auf den steilen Alpenwaenden
          if (uCliffReady > 0.5) {
            vec3 blendW = pow(abs(nGeom), vec3(4.0));
            blendW /= max(0.0001, blendW.x + blendW.y + blendW.z);
            float cliffScale = 0.038;
            vec3 cDiff = texture2D(uCliffDiff, wp.zy * cliffScale).rgb * blendW.x
              + texture2D(uCliffDiff, wp.xz * cliffScale).rgb * blendW.y
              + texture2D(uCliffDiff, wp.xy * cliffScale).rgb * blendW.z;
            vec3 cNor = texture2D(uCliffNor, wp.zy * cliffScale).rgb * blendW.x
              + texture2D(uCliffNor, wp.xz * cliffScale).rgb * blendW.y
              + texture2D(uCliffNor, wp.xy * cliffScale).rgb * blendW.z;
            vec3 cArm = texture2D(uCliffArm, wp.zy * cliffScale).rgb * blendW.x
              + texture2D(uCliffArm, wp.xz * cliffScale).rgb * blendW.y
              + texture2D(uCliffArm, wp.xy * cliffScale).rgb * blendW.z;
            float cliffLum = dot(cDiff, vec3(0.299, 0.587, 0.114));
            vec3 cliffTint = cDiff / max(0.08, cliffLum);
            rockCol = mix(rockCol, rockCol * cliffTint * (0.62 + 0.85 * cliffLum), 0.72 * cliffFactor);
            rockCol *= mix(1.0, 0.55 + 0.55 * cArm.r, 0.65 * cliffFactor);
            // Roughness-Kontrast: rauer Fels (ARM.g ~ 0.86-0.92) daempft Glanz, ohne die Wand schwarz zu machen
            float cliffRough = clamp(cArm.g, 0.86, 0.92);
            nDetail = normalize(nDetail + (cNor * 2.0 - 1.0) * 0.35 * cliffFactor);
            rockCol *= mix(1.0, 1.04 - 0.10 * cliffRough, cliffFactor);
          }

          // Wald/Wiese -> Geroell -> Granit ab ~48-95m
          float treeline = smoothstep(42.0, 96.0, elev + (microNoise - 0.5) * 32.0);
          float steepRock = smoothstep(0.80, 0.48, nDetail.y) * smoothstep(28.0, 72.0, elev);
          vec3 baseCol = mix(lowerCol, rockCol, clamp(max(treeline, steepRock * 0.90), 0.0, 1.0));

          // 3. Hochgebirgsschnee: strikt erst ab worldY > 105.0m (unter 95m 100% Fichtenwald & Schiefer!)
          float couloir = rfbm(wp.xz * 0.015 + vec2(wp.y * 0.006, -wp.y * 0.005));
          float snowLine = 118.0 + (gullyNoise - 0.5) * 32.0 - couloir * 16.0;
          float hardSnowFloor = smoothstep(105.0, 138.0, elev);
          float elevSnow = hardSnowFloor * smoothstep(snowLine - 10.0, snowLine + 40.0, elev);
          // Steile Felsrippen (nDetail.y < 0.38 & hoher rC-Grat) bleiben dunkler Granit, Rinnen & Gipfelkappen weiss!
          float rockRibs = smoothstep(0.46, 0.74, rC) * smoothstep(0.56, 0.28, nDetail.y);
          float slopeSnow = smoothstep(0.24, 0.58, nDetail.y + (couloir - 0.35) * 0.32) * (1.0 - rockRibs * 0.88);
          float highCap = smoothstep(195.0, 290.0, elev) * smoothstep(0.20, 0.48, nDetail.y + 0.12);
          float snowMask = clamp(elevSnow * max(slopeSnow, highCap * 0.92), 0.0, 1.0);

          vec3 snowAlbedo = mix(vec3(0.93, 0.96, 1.0), vec3(1.0, 0.995, 0.99), microNoise);
          vec3 albedo = mix(baseCol, snowAlbedo, snowMask);

          // 4. @MrAndy-Signatur: Warmes goldenes Seitenlicht vs. tiefes eiskaltes Kobaltblau im Schatten
          float ndl = dot(nDetail, uSunDir);
          float geomNdl = dot(nGeom, uSunDir);
          float ridgeOccl = smoothstep(-0.22, 0.28, geomNdl);
          float directSun = max(0.0, ndl) * (0.22 + 0.78 * ridgeOccl);

          // Kraeftiges warmes Alpensonnenlicht auf der Sonnenseite jeder Bergflanke
          vec3 sunTint = vec3(1.38, 1.20, 0.96);
          // Tiefes, sattes Kobalt-/Schieferblau in den Schattenseiten (exakt wie mrandy_f2/f3!)
          vec3 shadowSkyRock = vec3(0.34, 0.39, 0.46);
          vec3 shadowSkySnow = vec3(0.46, 0.52, 0.60);
          vec3 ambientSky = mix(shadowSkyRock, shadowSkySnow, snowMask) * (0.72 + 0.28 * clamp(nDetail.y, 0.0, 1.0));
          vec3 bounce = vec3(0.08, 0.13, 0.22) * (1.0 - abs(nDetail.y)) * snowMask;

          vec3 col = albedo * (ambientSky + sunTint * directSun * 1.25) + bounce * albedo;

          // Subtiler Sonnenglanz auf windgepresstem Schnee
          vec3 viewDir = normalize(cameraPosition - wp);
          vec3 halfVec = normalize(uSunDir + viewDir);
          float spec = pow(max(0.0, dot(nDetail, halfVec)), 36.0) * snowMask * directSun * 0.22;
          col += vec3(1.0, 0.96, 0.88) * spec;

          // 5. Kristallklare hochalpine Luftperspektive (blaeuliche Tiefenstaffelung ohne Milchschleier)
          float dist = length(cameraPosition - wp);
          float aerial = 1.0 - exp(-max(0.0, dist - 140.0) * 0.00115);
          float elevClear = 1.0 - smoothstep(80.0, 380.0, elev) * 0.28;
          // Sockel und ferne Flanken weich in den warmen Horizont-Dunst einblenden, nie als schwarze Wand.
          float footHaze = 1.0 - smoothstep(-20.0, 70.0, elev);
          vec3 hazeCol = mix(vec3(0.86, 0.72, 0.58), vec3(0.62, 0.66, 0.70), smoothstep(30.0, 220.0, elev));
          float hazeAmt = clamp(aerial * elevClear * 0.62 + footHaze * 0.42, 0.0, 0.78);
          col = mix(col, hazeCol, hazeAmt);
          col = max(col, vec3(0.16, 0.18, 0.22));

          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    if (typeof window !== "undefined") {
      const cliffBase = import.meta.env.BASE_URL ?? "/";
      const tl = new THREE.TextureLoader();
      const loadCliff = (file: string, srgb: boolean) => {
        const t = tl.load(`${cliffBase}textures/${file}`);
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = THREE.RepeatWrapping;
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.anisotropy = 4;
        return t;
      };
      mat.uniforms.uCliffDiff.value = loadCliff("swiss_cliff_diff.jpg", true);
      mat.uniforms.uCliffNor.value = loadCliff("swiss_cliff_nor.jpg", false);
      mat.uniforms.uCliffArm.value = loadCliff("swiss_cliff_arm.jpg", false);
      mat.uniforms.uCliffReady.value = 1;
    }

    const mesh = new THREE.Mesh(g, mat);
    mesh.name = "PhotorealSwissAlps";
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
    stats.puddles = 0;
    stats.distantAlpsDrawCalls = 1;
  }

  // Felix-Yang Physical Atmospheric Sky Dome (Cobalt Zenith -> Golden-Peach Horizon + Volumetric Clouds, 1 DC)
  {
    const felixSky = createFelixSkyDome({
      radius: 1750,
      sunDir: new THREE.Vector3(0.78, 0.26, -0.56).normalize(),
      zenithColor: 0x0f2a5e,
      midSkyColor: 0x386aa6,
      horizonColor: 0xe6bc96,
      cloudWarmColor: 0xffe8cc,
      cloudShadowColor: 0x5c708e,
      cloudCoverage: 0.54,
    });
    felixSky.mesh.name = "AlpineSkyDome";
    felixSky.mesh.renderOrder = -10;
    group.add(felixSky.mesh);
  }

  const headingOf = (i: number) => Math.atan2(road[i].tx, road[i].tz);
  const li = Math.floor(m * 0.06);
  let ai = 0;
  for (let i = 0; i < m; i++) if (road[i].y > road[ai].y) ai = i;
  const spawn = {
    landstrasse: new THREE.Vector3(road[li].x, road[li].y, road[li].z),
    doerfli: new THREE.Vector3(road[vi].x, road[vi].y, road[vi].z),
    aussicht: new THREE.Vector3(road[ai].x, road[ai].y, road[ai].z),
    heading: { landstrasse: headingOf(li), doerfli: headingOf(vi), aussicht: headingOf(ai) },
  };

  // GroveScape-Layer-Cluster + Kilometer-Pfosten + Ausweich-Barrieren (3 gepoolte InstancedMesh = +3 Draw Calls)
  const roadsidePolish = buildRoadsidePolish({
    road,
    heightAt,
    roadDistance: (x, z) => ridx.nearest(x, z).d,
    clusterMinLat: ROAD_HALF_W + 3.0,
    clusterMaxLat: ROAD_HALF_W + 9.5,
    clearLat: ROAD_HALF_W + 1.4,
    markerLat: ROAD_HALF_W + 1.35,
    clusterStepM: 8,
    kmStepM: 250,
    seed: 23,
    exclude: (x, z) => Math.hypot(x - villageCenter.x, z - villageCenter.z) < squareR + 10,
  });
  // Helle, facettierte GroveScape-Low-Poly-Baeumchen direkt am Strassenrand ausblenden.
  // Kilometerpfosten und Ausweich-Barrieren bleiben. Realistische 3D-Fichten, Poly-Haven-Felsen und SimReady-Props bleiben sichtbar.
  roadsidePolish.clusters.visible = false;
  roadsidePolish.clusters.count = 0;
  group.add(roadsidePolish.group);
  stats.roadsideClusters = 0;
  stats.roadsideKmPosts = roadsidePolish.counts.kmPosts;
  stats.roadsideBarriers = roadsidePolish.counts.barriers;
  stats.roadsideMinClearance = Math.round(roadsidePolish.minRoadDistance * 100) / 100;

  // Wind-swaying instanced roadside grass field (1 DC, <= 2,280 tris)
  const roadsideGrass = buildRoadsideGrassField({
    road,
    heightAt,
    minLat: ROAD_HALF_W + 1.05,
    maxLat: ROAD_HALF_W + 6.8,
    maxInstances: 520,
    step: 1,
    seed: 23,
    tintHex: 0xd8e8c0,
    grassUniforms,
    exclude: (x, z) => Math.hypot(x - villageCenter.x, z - villageCenter.z) < squareR + 8,
  });
  group.add(roadsideGrass.mesh);
  stats.grassTufts = roadsideGrass.count;


  // Photoreal-Props: NVIDIA SimReady CC-BY-4.0 am Paddock / Haarnadel-Sicherheitszonen,
  // Poly Haven CC0 Felsbloecke an Hang- und Klippenraendern. Alles auf heightAt, leicht eingesenkt.
  if (typeof window !== "undefined") {
    const propBase = import.meta.env.BASE_URL ?? "/";
    const propLoader = new GLTFLoader();
    type PropSpot = { x: number; z: number; rot: number; s: number; sink: number };
    const placeProp = (file: string, spots: PropSpot[], name: string, targetHeight: number) => {
      if (!spots.length) return;
      propLoader.load(`${propBase}models/${file}`, (gltf) => {
        gltf.scene.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(gltf.scene);
        const h = Math.max(0.001, box.max.y - box.min.y);
        const fit = targetHeight / h;
        const parts: { geo: THREE.BufferGeometry; mat: THREE.Material }[] = [];
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const srcMat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
          const mat = srcMat.clone();
          const phys = mat as THREE.MeshPhysicalMaterial;
          if (phys.transmission) phys.transmission = 0;
          if (phys.isMeshStandardMaterial) {
            phys.roughness = Math.min(0.94, Math.max(phys.roughness, 0.42));
            phys.envMapIntensity = 0.85;
          }
          const geo = mesh.geometry.clone();
          geo.applyMatrix4(mesh.matrixWorld);
          parts.push({ geo, mat });
        });
        if (!parts.length) return;
        const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pv = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
        parts.forEach((part, pi) => {
          const im = new THREE.InstancedMesh(part.geo, part.mat, spots.length);
          spots.forEach((sp, i) => {
            q.setFromAxisAngle(up, sp.rot);
            const s = fit * sp.s;
            sc.set(s, s, s);
            pv.set(sp.x, heightAt(sp.x, sp.z) - sp.sink, sp.z);
            mtx.compose(pv, q, sc);
            im.setMatrixAt(i, mtx);
          });
          im.castShadow = false;
          im.receiveShadow = true;
          im.name = `${name}_${pi}`;
          group.add(im);
        });
        stats[name] = spots.length;
      }, undefined, () => {
        stats[name] = 0;
      });
    };

    const hairpins: number[] = [];
    for (let k = 8; k < road.length - 8; k += 6) {
      if (Math.abs(road[k].curv) > 0.012) hairpins.push(k);
    }
    const paddockAnchor = Math.floor(m * 0.06);
    const coneSpots: PropSpot[] = [];
    const barrelSpots: PropSpot[] = [];
    const crateSpots: PropSpot[] = [];
    const benchSpots: PropSpot[] = [];
    const woodBarrelSpots: PropSpot[] = [];

    const sidePoint = (k: number, side: number, off: number) => {
      const p = road[(k + road.length) % road.length];
      return { x: p.x + p.nx * side * off, z: p.z + p.nz * side * off, rot: Math.atan2(p.tx, p.tz) };
    };
    const clearOfVillage = (x: number, z: number) => Math.hypot(x - villageCenter.x, z - villageCenter.z) > squareR + 6;

    // Paddock nahe dem Landstrasse-Spawn: Kegel, Faesser, Kisten, Holzbank
    for (let i = 0; i < 5; i++) {
      const pt = sidePoint(paddockAnchor + i * 3, 1, ROAD_HALF_W + 3.2 + (i % 2) * 0.8);
      if (!clearOfVillage(pt.x, pt.z)) continue;
      coneSpots.push({ ...pt, s: 1, sink: 0.01 });
    }
    for (let i = 0; i < 3; i++) {
      const pt = sidePoint(paddockAnchor + 2 + i * 2, 1, ROAD_HALF_W + 5.4);
      if (!clearOfVillage(pt.x, pt.z)) continue;
      barrelSpots.push({ ...pt, rot: pt.rot + i * 0.7, s: 1, sink: 0.02 });
    }
    for (let i = 0; i < 3; i++) {
      const pt = sidePoint(paddockAnchor + 4 + i * 2, -1, ROAD_HALF_W + 4.6);
      if (!clearOfVillage(pt.x, pt.z)) continue;
      crateSpots.push({ ...pt, rot: pt.rot + 0.3 * i, s: 1.15, sink: 0.01 });
    }
    {
      const pt = sidePoint(paddockAnchor + 8, 1, ROAD_HALF_W + 7.2);
      if (clearOfVillage(pt.x, pt.z)) benchSpots.push({ ...pt, rot: pt.rot + Math.PI, s: 1, sink: 0.02 });
      const wb = sidePoint(paddockAnchor + 10, 1, ROAD_HALF_W + 6.2);
      if (clearOfVillage(wb.x, wb.z)) woodBarrelSpots.push({ ...wb, s: 1, sink: 0.02 });
    }

    // Haarnadel-Sicherheitszonen: Kegel aussen, Fass daneben
    const usedHairpin: number[] = [];
    for (const k of hairpins) {
      if (usedHairpin.some((u) => Math.abs(u - k) < 28)) continue;
      usedHairpin.push(k);
      if (usedHairpin.length > 4) break;
      const outside = road[k].curv > 0 ? -1 : 1;
      for (let j = -1; j <= 1; j++) {
        const pt = sidePoint(k + j * 4, outside, ROAD_HALF_W + 2.3);
        if (ridx.nearest(pt.x, pt.z).d < ROAD_HALF_W + 1.6) continue;
        coneSpots.push({ ...pt, s: 1, sink: 0.01 });
      }
      const bp = sidePoint(k, outside, ROAD_HALF_W + 3.6);
      if (ridx.nearest(bp.x, bp.z).d >= ROAD_HALF_W + 2.2) barrelSpots.push({ ...bp, s: 1, sink: 0.02 });
    }

    // Felsbloecke an den Berghaengen, ausserhalb der Fahrbahn
    const rockA: PropSpot[] = [];
    const rockB: PropSpot[] = [];
    let rockN = 0;
    for (let k = 0; k < road.length && rockN < 16; k += 18) {
      for (const side of [-1, 1]) {
        if (hash2(k, side + 51, 121) > 0.62) continue;
        const off = ROAD_HALF_W + 9.5 + hash2(k, side + 53, 122) * 16.0;
        const x = road[k].x + road[k].nx * side * off;
        const z = road[k].z + road[k].nz * side * off;
        if (Math.abs(x) > WORLD_HALF - 6 || Math.abs(z) > WORLD_HALF - 6) continue;
        if (ridx.nearest(x, z).d < ROAD_HALF_W + 7.5) continue;
        if (Math.hypot(x - villageCenter.x, z - villageCenter.z) < squareR + 14) continue;
        const spot: PropSpot = {
          x, z,
          rot: hash2(k, side + 55, 123) * 6.283,
          s: 0.85 + hash2(k, side + 57, 124) * 0.7,
          sink: 0.18,
        };
        if (rockN % 2 === 0) rockA.push(spot); else rockB.push(spot);
        rockN++;
      }
    }

    coneSpots.splice(5);
    barrelSpots.splice(2);
    crateSpots.splice(2);
    rockA.splice(3);
    rockB.splice(3);
    placeProp("simready_cone.glb", coneSpots, "simreadyCones", 0.72);
    placeProp("simready_barrel.glb", barrelSpots, "simreadyBarrels", 0.9);
    placeProp("simready_crate.glb", crateSpots, "simreadyCrates", 0.55);
    placeProp("ph_barrel_03_cc0.glb", woodBarrelSpots, "phBarrels", 0.92);
    placeProp("ph_painted_wooden_bench_cc0.glb", benchSpots, "phBenches", 0.88);
    placeProp("ph_rock_07_cc0.glb", rockA, "phRock07", 1.7);
    placeProp("ph_rock_09_cc0.glb", rockB, "phRock09", 1.35);
  }

  const update = (dt: number, carPos: THREE.Vector3) => {
    grassUniforms.uTime.value += dt;
    grassUniforms.uCar.value.copy(carPos);
  };

  return {
    group, road, roadLength, heightAt, roadDistance, surfaceAt, spawn, villageCenter, lampPositions,
    wetUniforms, windowGlowMaterials, lampHeadMaterial, lampGlows, grassUniforms, update, stats,
  };
}
