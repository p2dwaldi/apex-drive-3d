import * as THREE from "three";
import { createSoftCircleSpriteTexture } from "../render/softSprite";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { LoadedAssets, fbm, hash2 } from "./assets";
import { RoadSample, WorldRefs, ROAD_HALF_W, WORLD_HALF } from "./swissWorld";

const COSMIC_LOOP: [number, number][] = [
  [-15, 152], [68, 142], [134, 98], [154, 30], [122, -32], [148, -96], [102, -144],
  [32, -152], [-28, -124], [-94, -148], [-146, -104], [-152, -32], [-120, 32], [-148, 96], [-94, 144],
];

function buildCosmicRoad(): { samples: RoadSample[]; length: number } {
  const curve = new THREE.CatmullRomCurve3(COSMIC_LOOP.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, "centripetal", 0.5);
  const N = 1100;
  const pts = curve.getSpacedPoints(N);
  pts.pop();
  const samples: RoadSample[] = [];
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const a = pts[(i - 1 + pts.length) % pts.length];
    const b = pts[(i + 1) % pts.length];
    let tx = b.x - a.x, tz = b.z - a.z;
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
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
    const t = samples[i].s / length;
    samples[i].y = 4.2 * Math.sin(t * Math.PI * 4 + 0.3) + 2.1 * Math.sin(t * Math.PI * 6 + 1.8) + 6.5;
  }
  for (let k = 0; k < 28; k++) {
    const ys = samples.map((q) => q.y);
    for (let i = 0; i < m; i++) samples[i].y = (ys[(i - 1 + m) % m] + 2 * ys[i] + ys[(i + 1) % m]) / 4;
  }
  return { samples, length };
}

class CosmicRoadIndex {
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
          const d = (p.x - x) ** 2 + (p.z - z) ** 2;
          if (d < best) { best = d; bi = i; }
        }
      }
      if (best < Infinity && r >= 2) break;
    }
    if (best === Infinity) {
      for (let i = 0; i < this.samples.length; i += 4) {
        const p = this.samples[i];
        const d = (p.x - x) ** 2 + (p.z - z) ** 2;
        if (d < best) { best = d; bi = i; }
      }
    }
    return { d: Math.sqrt(best), idx: bi };
  }
}

const SKY_VERT = [
  "varying vec3 vDir;",
  "void main() {",
  "  vDir = normalize(position);",
  "  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);",
  "}",
].join("\n");

const SKY_FRAG = [
  "precision highp float;",
  "varying vec3 vDir;",
  "uniform float uTime;",
  "float hash31(vec3 p) {",
  "  p = fract(p * 0.1031);",
  "  p += dot(p, p.yzx + 33.33);",
  "  return fract((p.x + p.y) * p.z);",
  "}",
  "float noise3(vec3 p) {",
  "  vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);",
  "  return mix(",
  "    mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x), mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),",
  "    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x), mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y), f.z);",
  "}",
  "float fbm3(vec3 p) {",
  "  float v = 0.0, a = 0.5;",
  "  for (int i = 0; i < 4; i++) { v += a * noise3(p); p = p * 2.07 + vec3(13.1, 7.7, 5.3); a *= 0.5; }",
  "  return v;",
  "}",
  "void main() {",
  "  vec3 d = normalize(vDir);",
  "  float elev = clamp(d.y, -0.2, 1.0);",
  "  vec3 col = mix(vec3(0.032, 0.055, 0.125), vec3(0.012, 0.018, 0.048), smoothstep(-0.05, 0.65, elev));",
  "  vec3 nebCoord = d * 2.6 + vec3(0.0, -0.15, 0.0);",
  "  float n1 = fbm3(nebCoord);",
  "  float n2 = fbm3(nebCoord * 2.1 + vec3(n1 * 1.4, uTime * 0.008, -n1));",
  "  float band = exp(-pow((d.y - 0.24 - 0.18 * sin(d.x * 2.4 + d.z * 1.8)) * 3.4, 2.0));",
  "  col += vec3(0.05, 0.34, 0.42) * smoothstep(0.32, 0.78, n2) * band * 0.95;",
  "  col += vec3(0.36, 0.16, 0.42) * smoothstep(0.45, 0.85, n1) * band * 0.65;",
  "  col += vec3(0.72, 0.42, 0.20) * smoothstep(0.58, 0.92, n1 * n2 * 1.55) * band * 0.75;",
  "  float aur = exp(-pow((d.y - 0.38 - 0.07 * sin(d.x * 6.0 + uTime * 0.25)) * 9.0, 2.0));",
  "  float aurWave = 0.5 + 0.5 * sin(d.x * 14.0 + d.z * 10.0 + n1 * 6.0 + uTime * 0.35);",
  "  col += vec3(0.08, 0.62, 0.68) * aur * aurWave * 0.22 * smoothstep(0.05, 0.3, d.y);",
  "  float starMask = 1.0; vec3 starCol = vec3(0.0);",
  "  for (int layer = 0; layer < 2; layer++) {",
  "    float scale = layer == 0 ? 180.0 : 320.0;",
  "    vec3 cell = floor(d * scale); float h = hash31(cell);",
  "    if (h > 0.991) {",
  "      vec3 center = normalize((cell + 0.5) / scale);",
  "      float dist = length(d - center) * scale;",
  "      float b = smoothstep(0.36, 0.0, dist);",
  "      float tw = 0.78 + 0.22 * sin(uTime * (2.0 + h * 4.0) + h * 90.0);",
  "      vec3 tint = mix(vec3(0.72, 0.86, 1.0), vec3(1.0, 0.86, 0.66), fract(h * 173.1));",
  "      starCol += tint * b * b * tw * (layer == 0 ? 1.15 : 0.72);",
  "    }",
  "  }",
  "  vec3 sunDir = normalize(vec3(0.62, 0.42, 0.66));",
  "  vec3 pCenter = normalize(vec3(0.72, 0.29, -0.63)) * 4.0;",
  "  float pRad = 0.98;",
  "  vec3 oc = -pCenter; float bS = dot(oc, d); float cS = dot(oc, oc) - pRad * pRad; float disc = bS * bS - cS;",
  "  float tPlanet = 1e9; bool hitPlanet = false;",
  "  if (disc > 0.0) { float t0 = -bS - sqrt(disc); if (t0 > 0.0) { tPlanet = t0; hitPlanet = true; } }",
  "  vec3 ringN = normalize(vec3(-0.26, 0.87, 0.42));",
  "  float denom = dot(d, ringN); float tRing = 1e9; vec4 ringRGBA = vec4(0.0);",
  "  if (abs(denom) > 1e-4) {",
  "    float tr = dot(pCenter, ringN) / denom;",
  "    if (tr > 0.0) {",
  "      vec3 hitR = d * tr - pCenter; float rDist = length(hitR);",
  "      if (rDist > pRad * 1.24 && rDist < pRad * 2.40) {",
  "        tRing = tr; float rn = (rDist - pRad * 1.24) / (pRad * 1.16);",
  "        float bands = 0.55 + 0.45 * sin(rn * 48.0) * cos(rn * 17.0);",
  "        float cassini = 1.0 - 0.88 * exp(-pow((rn - 0.62) * 26.0, 2.0));",
  "        float edgeFade = smoothstep(0.0, 0.08, rn) * smoothstep(1.0, 0.88, rn);",
  "        float alpha = clamp((0.34 + 0.54 * bands) * cassini * edgeFade, 0.0, 0.90);",
  "        vec3 rCol = mix(vec3(0.45, 0.76, 0.86), vec3(0.94, 0.75, 0.52), 0.5 + 0.5 * sin(rn * 12.0 + 0.7));",
  "        vec3 ocR = d * tr - pCenter; float bR = dot(ocR, sunDir); float cR = dot(ocR, ocR) - pRad * pRad;",
  "        float inShadow = (bR < 0.0 && (bR * bR - cR) > 0.0) ? 0.14 : 1.0;",
  "        ringRGBA = vec4(rCol * inShadow * 1.08, alpha);",
  "      }",
  "    }",
  "  }",
  "  if (tRing < 1e8 && (!hitPlanet || tRing > tPlanet)) { col = mix(col, ringRGBA.rgb, ringRGBA.a); starMask *= (1.0 - ringRGBA.a); }",
  "  if (hitPlanet) {",
  "    vec3 nP = normalize(d * tPlanet - pCenter);",
  "    float lat = dot(nP, ringN);",
  "    float swirl = fbm3(nP * 4.5 + vec3(0.0, lat * 6.0, 0.0));",
  "    float bandVal = sin(lat * 20.0 + swirl * 3.8);",
  "    vec3 gasCol = mix(vec3(0.11, 0.24, 0.38), vec3(0.78, 0.54, 0.34), smoothstep(-0.6, 0.7, bandVal));",
  "    gasCol = mix(gasCol, vec3(0.18, 0.54, 0.64), smoothstep(0.45, 0.85, swirl) * 0.55);",
  "    float diff = smoothstep(-0.08, 0.85, max(dot(nP, sunDir), 0.0));",
  "    float rim = pow(1.0 - max(dot(nP, -d), 0.0), 3.2);",
  "    col = gasCol * (0.045 + 1.05 * diff) + vec3(0.24, 0.74, 0.94) * rim * (0.25 + 0.85 * diff);",
  "    starMask = 0.0;",
  "  }",
  "  if (tRing < 1e8 && hitPlanet && tRing < tPlanet) { col = mix(col, ringRGBA.rgb, ringRGBA.a); starMask = 0.0; }",
  "  vec3 mCenter = normalize(vec3(0.22, 0.46, -0.86)) * 7.2; float mRad = 0.34;",
  "  vec3 ocM = -mCenter; float bM = dot(ocM, d); float cM = dot(ocM, ocM) - mRad * mRad; float discM = bM * bM - cM;",
  "  if (discM > 0.0) { float tm = -bM - sqrt(discM); if (tm > 0.0) {",
  "    vec3 nM = normalize(d * tm - mCenter); float crater = fbm3(nM * 9.0);",
  "    col = mix(vec3(0.48, 0.52, 0.60), vec3(0.88, 0.83, 0.74), crater) * (0.04 + 1.05 * smoothstep(-0.05, 0.8, dot(nM, sunDir)));",
  "    starMask = 0.0;",
  "  } }",
  "  col += starCol * starMask;",
  "  float horiz = exp(-pow(max(d.y, 0.0) * 7.5, 2.0));",
  "  col = mix(col, vec3(0.055, 0.11, 0.21), horiz * 0.65);",
  "  if (d.y < 0.0) col = mix(col, vec3(0.035, 0.055, 0.11), smoothstep(0.0, -0.18, d.y));",
  "  gl_FragColor = vec4(col, 1.0);",
  "}",
].join("\n");

function buildCosmicSkyDome(): { mesh: THREE.Mesh; uniforms: { uTime: { value: number } } } {
  const uniforms = { uTime: { value: 0 } };
  const mat = new THREE.ShaderMaterial({
    uniforms, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1600, 40, 28), mat);
  mesh.name = "Cosmic_SkyDome";
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return { mesh, uniforms };
}

function makeBasaltClusterGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const specs: [number, number, number, number, number][] = [
    [0.0, 0.0, 1.0, 1.0, 0.0], [0.62, 0.35, 0.68, 0.72, 0.08],
    [-0.58, 0.40, 0.62, 0.64, -0.07], [0.18, -0.64, 0.56, 0.52, 0.05],
  ];
  for (const [ox, oz, rad, h, tilt] of specs) {
    const g = new THREE.CylinderGeometry(rad * 0.62, rad, h, 6, 1, false);
    g.translate(0, h * 0.5, 0);
    const pos = g.getAttribute("position");
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const jitter = 1.0 + 0.12 * Math.sin(x * 3.1 + y * 2.4 + z * 2.7);
      pos.setXYZ(i, x * jitter + y * tilt, y, z * jitter);
    }
    g.translate(ox, -0.15, oz);
    g.computeVertexNormals();
    parts.push(g.toNonIndexed());
  }
  const merged = mergeGeometries(parts, false)!;
  parts.forEach((p) => p.dispose());
  return merged;
}

function makeCrystalClusterGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const shards: [number, number, number, number, number, number][] = [
    [0.0, 0.0, 0.34, 1.0, 0.05, 0.03], [0.36, 0.18, 0.24, 0.74, 0.24, 0.14],
    [-0.32, 0.22, 0.22, 0.66, -0.22, 0.18], [0.12, -0.34, 0.20, 0.58, 0.12, -0.25],
    [-0.24, -0.24, 0.18, 0.48, -0.28, -0.18],
  ];
  for (const [ox, oz, rad, h, tx, tz] of shards) {
    const bodyH = h * 0.72, tipH = h * 0.28;
    const body = new THREE.CylinderGeometry(rad * 0.88, rad, bodyH, 6, 1, false);
    body.translate(0, bodyH * 0.5, 0);
    const tip = new THREE.ConeGeometry(rad * 0.88, tipH, 6, 1, false);
    tip.translate(0, bodyH + tipH * 0.5, 0);
    const shard = mergeGeometries([body.toNonIndexed(), tip.toNonIndexed()], false)!;
    body.dispose(); tip.dispose();
    shard.rotateZ(tx); shard.rotateX(tz); shard.translate(ox, -0.08, oz);
    shard.computeVertexNormals();
    parts.push(shard);
  }
  const merged = mergeGeometries(parts, false)!;
  parts.forEach((p) => p.dispose());
  return merged;
}

function makeFloatingIslandGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1.0, 1);
  const pos = g.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n = 0.85 + 0.30 * Math.sin(x * 3.7 + z * 2.9) * Math.cos(y * 2.5);
    if (y > 0.2) { y = 0.2 + (y - 0.2) * 0.35; x *= 1.18 * n; z *= 1.18 * n; }
    else { const t = Math.max(0.25, 1.0 + y * 0.65); x *= t * n; z *= t * n; y *= 1.45; }
    pos.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}

function makeCanyonArchGeometry(): THREE.BufferGeometry {
  const segs = 16, radius = ROAD_HALF_W + 2.4;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, Math.sin(a) * (radius * 0.92) - 0.4, 0));
  }
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 18, 0.36, 6, false);
  g.computeVertexNormals();
  return g;
}

function makeStardustTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const gr = g.createRadialGradient(32, 32, 1, 32, 32, 30);
  gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.35, "rgba(110,235,255,0.7)"); gr.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export interface CosmicWorldRefs extends WorldRefs { skyDome: THREE.Mesh; }

export function buildCosmicWorld(assets: LoadedAssets): CosmicWorldRefs {
  const group = new THREE.Group();
  group.name = "CosmicWorld_Kepler9";
  const stats: Record<string, number> = {};

  const { samples: road, length: roadLength } = buildCosmicRoad();
  const ridx = new CosmicRoadIndex(road);
  const roadDistance = (x: number, z: number) => ridx.nearest(x, z);

  const heightAt = (x: number, z: number): number => {
    const { d, idx } = ridx.nearest(x, z);
    const ry = road[idx].y;
    const n1 = fbm(x * 0.011 + 12, z * 0.011 - 7, 64, 4, 11);
    const n2 = fbm(x * 0.032 - 5, z * 0.032 + 19, 64, 3, 23);
    const rim = Math.max(0, Math.hypot(x, z) - 165) * 0.24;
    const raw = ry - 0.8 + (n1 - 0.45) * 14.0 + (n2 - 0.5) * 4.5 + rim;
    const blend = THREE.MathUtils.smoothstep(d, ROAD_HALF_W + 1.2, ROAD_HALF_W + 16.0);
    return THREE.MathUtils.lerp(ry, raw, blend);
  };

  const surfaceAt = (x: number, z: number): "asphalt" | "cobble" | "grass" => {
    const { d } = ridx.nearest(x, z);
    return d <= ROAD_HALF_W + 0.5 ? "asphalt" : "grass";
  };

  const { mesh: skyDome, uniforms: skyUniforms } = buildCosmicSkyDome();
  group.add(skyDome);

  const tSeg = 72;
  const tGeo = new THREE.PlaneGeometry(WORLD_HALF * 2.5, WORLD_HALF * 2.5, tSeg, tSeg);
  tGeo.rotateX(-Math.PI / 2);
  const tPos = tGeo.getAttribute("position");
  const tCol = new Float32Array(tPos.count * 3);
  const cDark = new THREE.Color(0x101420), cMid = new THREE.Color(0x1a2236), cMineral = new THREE.Color(0x173242), cTmp = new THREE.Color();
  for (let i = 0; i < tPos.count; i++) {
    const x = tPos.getX(i), z = tPos.getZ(i);
    const { d, idx } = ridx.nearest(x, z);
    let y = heightAt(x, z);
    if (d < ROAD_HALF_W + 1.0) y = road[idx].y - 0.08;
    tPos.setY(i, y);
    const mn = fbm(x * 0.025 + 4, z * 0.025 - 9, 64, 3, 37);
    cTmp.copy(cDark).lerp(cMid, THREE.MathUtils.clamp((y - 2) / 14, 0, 1));
    if (mn > 0.56) cTmp.lerp(cMineral, (mn - 0.56) * 1.4);
    tCol[i * 3] = cTmp.r; tCol[i * 3 + 1] = cTmp.g; tCol[i * 3 + 2] = cTmp.b;
  }
  tGeo.setAttribute("color", new THREE.BufferAttribute(tCol, 3));
  tGeo.computeVertexNormals();
  const regolithMat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.78, metalness: 0.18,
    normalMap: assets.asphalt.normalMap ?? null, normalScale: new THREE.Vector2(0.55, 0.55), envMapIntensity: 0.85,
  });
  if (assets.asphalt.normalMap) {
    const nm = assets.asphalt.normalMap.clone();
    nm.repeat.set(60, 60);
    nm.needsUpdate = true;
    regolithMat.normalMap = nm;
  }
  const terrain = new THREE.Mesh(tGeo, regolithMat);
  terrain.receiveShadow = true;
  terrain.name = "Cosmic_Terrain";
  group.add(terrain);

  const wetUniforms = { uWetness: { value: 0.78 } };
  const nRoad = road.length;
  const rPos: number[] = [], rUv: number[] = [], rIdx: number[] = [];
  const curbPos: number[] = [], curbIdx: number[] = [];
  const edgePos: number[] = [], edgeIdx: number[] = [];
  const centerPos: number[] = [], centerIdx: number[] = [];

  for (let i = 0; i < nRoad; i++) {
    const p = road[i];
    const hw = ROAD_HALF_W;
    rPos.push(p.x - p.nx * hw, p.y + 0.02, p.z - p.nz * hw);
    rPos.push(p.x + p.nx * hw, p.y + 0.02, p.z + p.nz * hw);
    rUv.push(0, p.s * 0.12, 1, p.s * 0.12);
    const j = (i + 1) % nRoad;
    for (const side of [-1, 1]) {
      const b = (i * 2 + (side < 0 ? 0 : 1)) * 2;
      const nb = (j * 2 + (side < 0 ? 0 : 1)) * 2;
      curbPos.push(p.x + p.nx * side * (hw - 0.05), p.y + 0.02, p.z + p.nz * side * (hw - 0.05));
      curbPos.push(p.x + p.nx * side * (hw + 0.55), p.y + 0.16, p.z + p.nz * side * (hw + 0.55));
      if (side > 0) curbIdx.push(b, b + 1, nb, b + 1, nb + 1, nb);
      else curbIdx.push(b, nb, b + 1, b + 1, nb, nb + 1);
      const eIn = hw - 0.24, eOut = hw - 0.10;
      edgePos.push(p.x + p.nx * side * eIn, p.y + 0.038, p.z + p.nz * side * eIn);
      edgePos.push(p.x + p.nx * side * eOut, p.y + 0.038, p.z + p.nz * side * eOut);
      if (side > 0) edgeIdx.push(b, b + 1, nb, b + 1, nb + 1, nb);
      else edgeIdx.push(b, nb, b + 1, b + 1, nb, nb + 1);
    }
    if (i % 10 < 5) {
      const q = road[j]; const base = centerPos.length / 3; const cw = 0.09;
      centerPos.push(p.x - p.nx * cw, p.y + 0.036, p.z - p.nz * cw, p.x + p.nx * cw, p.y + 0.036, p.z + p.nz * cw,
        q.x - q.nx * cw, q.y + 0.036, q.z - q.nz * cw, q.x + q.nx * cw, q.y + 0.036, q.z + q.nz * cw);
      centerIdx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
    const a0 = i * 2, a1 = i * 2 + 1, b0 = j * 2, b1 = j * 2 + 1;
    rIdx.push(a0, b0, a1, a1, b0, b1);
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute("position", new THREE.Float32BufferAttribute(rPos, 3));
  roadGeo.setAttribute("uv", new THREE.Float32BufferAttribute(rUv, 2));
  roadGeo.setIndex(rIdx);
  roadGeo.computeVertexNormals();
  const roadMat = new THREE.MeshStandardMaterial({
    color: 0x121724, roughness: 0.34, metalness: 0.28,
    normalMap: assets.asphalt.normalMap ?? null, normalScale: new THREE.Vector2(0.42, 0.42), envMapIntensity: 1.55,
  });
  roadMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWetness = wetUniforms.uWetness;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWorldPos;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uWetness;\nvarying vec3 vWorldPos;\nfloat cHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}\nfloat cNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(cHash(i),cHash(i+vec2(1,0)),f.x),mix(cHash(i+vec2(0,1)),cHash(i+vec2(1,1)),f.x),f.y);}")
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nfloat vn = cNoise(vWorldPos.xz * 0.085) * 0.65 + cNoise(vWorldPos.xz * 0.26) * 0.35;\nroughnessFactor = mix(0.44, 0.08, smoothstep(0.38, 0.72, vn) * uWetness);");
  };
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true; roadMesh.name = "Cosmic_ObsidianRoad"; group.add(roadMesh);

  const mkMesh = (pArr: number[], iArr: number[], mat: THREE.Material, name: string) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pArr, 3));
    g.setIndex(iArr); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.name = name; group.add(m); return m;
  };
  const curbMesh = mkMesh(curbPos, curbIdx, new THREE.MeshStandardMaterial({ color: 0x1c2232, roughness: 0.58, metalness: 0.32 }), "Cosmic_Curbs");
  curbMesh.receiveShadow = true;
  mkMesh(edgePos, edgeIdx, new THREE.MeshStandardMaterial({ color: 0x22d8f0, emissive: 0x1fd8f2, emissiveIntensity: 0.55, roughness: 0.22, metalness: 0.1 }), "Cosmic_EdgeStrips");
  mkMesh(centerPos, centerIdx, new THREE.MeshStandardMaterial({ color: 0xe6a040, emissive: 0xd88e2e, emissiveIntensity: 0.48, roughness: 0.26, metalness: 0.2 }), "Cosmic_CenterStrips");

  const basaltGeo = makeBasaltClusterGeometry();
  const basaltMat = new THREE.MeshStandardMaterial({ color: 0x131824, roughness: 0.80, metalness: 0.16, flatShading: true, normalMap: assets.asphalt.normalMap, normalScale: new THREE.Vector2(0.7, 0.7), envMapIntensity: 0.65 });
  const basaltList: THREE.Matrix4[] = [], tealList: THREE.Matrix4[] = [], amberList: THREE.Matrix4[] = [];
  const mtx = new THREE.Matrix4(), pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3(), eul = new THREE.Euler();

  for (let i = 0; i < 420; i++) {
    const idx = Math.floor(hash2(i, 11, 3) * nRoad);
    const p = road[idx]; const side = i % 2 === 0 ? 1 : -1;
    const dist = ROAD_HALF_W + 6.0 + hash2(i, 23, 7) * 34.0; // +1.5 m Strassenrand-Abstand (Nora QA)
    const x = p.x + p.nx * side * dist, z = p.z + p.nz * side * dist;
    if (ridx.nearest(x, z).d < ROAD_HALF_W + 4.9) continue; // +1.5 m: kein Basaltpfeiler streift den Cyan-Randstreifen
    const y = heightAt(x, z);
    if (basaltList.length < 125) {
      const h = 4.5 + hash2(i, 31, 5) * 20.0, w = 1.6 + hash2(i, 37, 9) * 3.8;
      pos.set(x, y - 0.6, z);
      eul.set((hash2(i, 41, 1) - 0.5) * 0.22, hash2(i, 43, 2) * Math.PI * 2, (hash2(i, 47, 3) - 0.5) * 0.22);
      quat.setFromEuler(eul); scl.set(w, h, w * (0.8 + hash2(i, 53, 4) * 0.45));
      basaltList.push(mtx.compose(pos, quat, scl).clone());
    } else if (tealList.length < 76 && dist < ROAD_HALF_W + 22) {
      const h = 2.6 + hash2(i, 59, 6) * 8.5, w = 1.2 + hash2(i, 61, 8) * 2.2;
      pos.set(x, y - 0.2, z);
      eul.set((hash2(i, 67, 2) - 0.5) * 0.35, hash2(i, 71, 3) * Math.PI * 2, (hash2(i, 73, 4) - 0.5) * 0.35);
      quat.setFromEuler(eul); scl.set(w, h, w);
      tealList.push(mtx.compose(pos, quat, scl).clone());
    } else if (amberList.length < 48 && dist < ROAD_HALF_W + 24) {
      const h = 2.2 + hash2(i, 79, 5) * 6.8, w = 1.1 + hash2(i, 83, 7) * 1.9;
      pos.set(x, y - 0.2, z);
      eul.set((hash2(i, 89, 1) - 0.5) * 0.35, hash2(i, 97, 2) * Math.PI * 2, (hash2(i, 101, 3) - 0.5) * 0.35);
      quat.setFromEuler(eul); scl.set(w, h, w);
      amberList.push(mtx.compose(pos, quat, scl).clone());
    }
  }

  const basaltMesh = new THREE.InstancedMesh(basaltGeo, basaltMat, basaltList.length);
  basaltList.forEach((m, i) => basaltMesh.setMatrixAt(i, m));
  basaltMesh.castShadow = false; basaltMesh.receiveShadow = true; basaltMesh.name = "Cosmic_BasaltMonoliths"; group.add(basaltMesh);

  const crystalGeo = makeCrystalClusterGeometry();
  const tealMesh = new THREE.InstancedMesh(crystalGeo, new THREE.MeshStandardMaterial({ color: 0x1fc8db, emissive: 0x149cb0, emissiveIntensity: 0.295, roughness: 0.16, metalness: 0.25, flatShading: true }), tealList.length);
  tealList.forEach((m, i) => tealMesh.setMatrixAt(i, m)); tealMesh.name = "Cosmic_TealCrystals"; group.add(tealMesh);

  const amberMesh = new THREE.InstancedMesh(crystalGeo, new THREE.MeshStandardMaterial({ color: 0xe89b42, emissive: 0xc2741c, emissiveIntensity: 0.279, roughness: 0.18, metalness: 0.32, flatShading: true }), amberList.length);
  amberList.forEach((m, i) => amberMesh.setMatrixAt(i, m)); amberMesh.name = "Cosmic_AmberCrystals"; group.add(amberMesh);

  const islandGeo = makeFloatingIslandGeometry();
  const islandMat = new THREE.MeshStandardMaterial({ color: 0x22293a, emissive: 0x092430, emissiveIntensity: 0.25, roughness: 0.62, metalness: 0.26, flatShading: true });
  const islandCount = 34;
  const islandMesh = new THREE.InstancedMesh(islandGeo, islandMat, islandCount);
  islandMesh.name = "Cosmic_FloatingIslands";
  const islandBase: { x: number; y: number; z: number; sx: number; sy: number; sz: number; rotY: number; phase: number; amp: number }[] = [];
  for (let i = 0; i < islandCount; i++) {
    const p = road[Math.floor((i / islandCount) * nRoad)]; const side = i % 2 === 0 ? 1 : -1;
    const dist = ROAD_HALF_W + 14 + hash2(i, 131, 4) * 42;
    const x = p.x + p.nx * side * dist, z = p.z + p.nz * side * dist, y = p.y + 13 + hash2(i, 137, 9) * 28;
    const sx = 2.6 + hash2(i, 139, 2) * 5.4, sy = 1.8 + hash2(i, 149, 5) * 3.8, sz = sx * (0.75 + hash2(i, 151, 7) * 0.5);
    const rotY = hash2(i, 157, 1) * Math.PI * 2, phase = hash2(i, 163, 3) * Math.PI * 2, amp = 0.65 + hash2(i, 167, 6) * 1.1;
    islandBase.push({ x, y, z, sx, sy, sz, rotY, phase, amp });
    islandMesh.setMatrixAt(i, mtx.compose(pos.set(x, y, z), quat.setFromEuler(eul.set(0, rotY, 0)), scl.set(sx, sy, sz)));
  }
  group.add(islandMesh);

  const archGeo = makeCanyonArchGeometry();
  const archMat = new THREE.MeshStandardMaterial({ color: 0x202738, emissive: 0x165e70, emissiveIntensity: 0.35, roughness: 0.34, metalness: 0.72 });
  const archCount = 10;
  const archMesh = new THREE.InstancedMesh(archGeo, archMat, archCount);
  archMesh.name = "Cosmic_CanyonArches";
  for (let i = 0; i < archCount; i++) {
    const p = road[Math.floor(((i + 0.35) / archCount) * nRoad) % nRoad];
    archMesh.setMatrixAt(i, mtx.compose(pos.set(p.x, p.y, p.z), quat.setFromEuler(eul.set(0, Math.atan2(p.tx, p.tz), 0)), scl.set(1, 1, 1)));
  }
  group.add(archMesh);

  const dustCount = 220;
  const dustPos = new Float32Array(dustCount * 3), dustCol = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustPos[i * 3] = (Math.random() - 0.5) * 70; dustPos[i * 3 + 1] = 0.6 + Math.random() * 14; dustPos[i * 3 + 2] = (Math.random() - 0.5) * 70;
    const warm = i % 3 === 0;
    dustCol[i * 3] = warm ? 1.0 : 0.35; dustCol[i * 3 + 1] = warm ? 0.78 : 0.92; dustCol[i * 3 + 2] = warm ? 0.42 : 1.0;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3));
  dustGeo.setAttribute("color", new THREE.BufferAttribute(dustCol, 3));
  const dustPoints = new THREE.Points(dustGeo, new THREE.PointsMaterial({ size: 0.42, map: createSoftCircleSpriteTexture(), vertexColors: true, transparent: true, alphaTest: 0.01, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false }));
  dustPoints.frustumCulled = false; dustPoints.name = "Cosmic_Stardust"; group.add(dustPoints);

  const pickSpawn = (frac: number) => {
    const p = road[Math.floor(frac * nRoad) % nRoad];
    return { pos: new THREE.Vector3(p.x, p.y, p.z), h: Math.atan2(p.tx, p.tz) };
  };
  // frac 0.08 heads roughly +X/-Z directly toward the Giant Ringed Planet!
  const sp1 = pickSpawn(0.08);
  const sp2 = pickSpawn(0.36);
  const sp3 = pickSpawn(0.72);

  const dummyLampMat = new THREE.MeshStandardMaterial({ color: 0x22d8f0, emissive: 0x22d8f0, emissiveIntensity: 0.5 });
  const dummyLampGlows = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.1, 0.1), new THREE.MeshBasicMaterial({ visible: false }), 1);
  dummyLampGlows.visible = false;
  const grassUniforms = { uTime: { value: 0 }, uCar: { value: new THREE.Vector3() }, uWind: { value: 0 } };
  let elapsed = 0;

  const update = (dt: number, carPos: THREE.Vector3) => {
    elapsed += dt;
    skyUniforms.uTime.value = elapsed;
    skyDome.position.copy(carPos);
    for (let i = 0; i < islandCount; i++) {
      const b = islandBase[i];
      islandMesh.setMatrixAt(i, mtx.compose(pos.set(b.x, b.y + Math.sin(elapsed * 0.75 + b.phase) * b.amp, b.z), quat.setFromEuler(eul.set(0, b.rotY + elapsed * 0.04, 0)), scl.set(b.sx, b.sy, b.sz)));
    }
    islandMesh.instanceMatrix.needsUpdate = true;
    dustPoints.position.set(carPos.x, carPos.y, carPos.z);
    for (let i = 0; i < dustCount; i++) {
      dustPos[i * 3 + 1] += dt * (0.28 + (i % 5) * 0.06);
      if (dustPos[i * 3 + 1] > 15) dustPos[i * 3 + 1] = 0.5;
    }
    (dustGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
  };

  stats.basalt = basaltList.length;
  stats.tealCrystals = tealList.length;
  stats.amberCrystals = amberList.length;
  stats.floatingIslands = islandCount;
  stats.arches = archCount;

  return {
    group, skyDome, road, roadLength, heightAt, roadDistance, surfaceAt,
    spawn: { landstrasse: sp1.pos, doerfli: sp2.pos, aussicht: sp3.pos, heading: { landstrasse: sp1.h, doerfli: sp2.h, aussicht: sp3.h } },
    villageCenter: sp2.pos.clone(), lampPositions: [], wetUniforms, windowGlowMaterials: [],
    lampHeadMaterial: dummyLampMat, lampGlows: dummyLampGlows, grassUniforms, update, stats,
  };
}
