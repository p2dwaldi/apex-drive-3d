import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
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
  "  float elev = clamp(d.y, -0.25, 1.0);",
  "  // Deep crystal-clear space base (rich obsidian-cobalt, zero muddy washout)",
  "  vec3 col = mix(vec3(0.020, 0.036, 0.088), vec3(0.005, 0.009, 0.024), smoothstep(-0.04, 0.62, elev));",
  "  // Subtle layered volumetric cosmic nebulae + dark Milky Way dust lanes",
  "  vec3 nebCoord = d * 2.55 + vec3(0.12, -0.14, 0.08);",
  "  float n1 = fbm3(nebCoord);",
  "  float n2 = fbm3(nebCoord * 2.15 + vec3(n1 * 1.35, uTime * 0.005, -n1 * 0.9));",
  "  float dustLane = smoothstep(0.36, 0.66, fbm3(nebCoord * 3.8 + vec3(4.2, -1.7, 2.9)));",
  "  float band = exp(-pow((d.y - 0.25 - 0.17 * sin(d.x * 2.3 + d.z * 1.7)) * 3.2, 2.0));",
  "  float nebDensity = (1.0 - dustLane * 0.52) * band;",
  "  col += vec3(0.04, 0.28, 0.44) * smoothstep(0.30, 0.78, n2) * nebDensity * 0.88;",
  "  col += vec3(0.30, 0.12, 0.40) * smoothstep(0.46, 0.86, n1) * nebDensity * 0.56;",
  "  col += vec3(0.68, 0.38, 0.18) * smoothstep(0.56, 0.90, n1 * n2 * 1.5) * nebDensity * 0.64;",
  "  // Subtle cosmic aurora wisp near upper band",
  "  float aur = exp(-pow((d.y - 0.40 - 0.06 * sin(d.x * 5.5 + uTime * 0.20)) * 9.5, 2.0));",
  "  float aurWave = 0.5 + 0.5 * sin(d.x * 13.0 + d.z * 9.0 + n1 * 5.5 + uTime * 0.28);",
  "  col += vec3(0.08, 0.58, 0.72) * aur * aurWave * 0.16 * smoothstep(0.06, 0.32, d.y);",
  "  // Crystal-clear 3-magnitude pinpoint starfield",
  "  vec3 starCol = vec3(0.0);",
  "  for (int layer = 0; layer < 3; layer++) {",
  "    float scale = layer == 0 ? 155.0 : (layer == 1 ? 265.0 : 410.0);",
  "    float thresh = layer == 0 ? 0.992 : (layer == 1 ? 0.989 : 0.985);",
  "    vec3 cell = floor(d * scale); float h = hash31(cell + float(layer) * 19.7);",
  "    if (h > thresh) {",
  "      vec3 jitter = vec3(hash31(cell + 1.1), hash31(cell + 2.3), hash31(cell + 3.7)) - 0.5;",
  "      vec3 center = normalize((cell + 0.5 + jitter * 0.45) / scale);",
  "      float dist = length(d - center) * scale;",
  "      float core = smoothstep(0.24, 0.0, dist);",
  "      float halo = smoothstep(0.46, 0.0, dist) * 0.22;",
  "      float tw = 0.82 + 0.18 * sin(uTime * (1.8 + h * 4.5) + h * 110.0);",
  "      float temp = fract(h * 173.1);",
  "      vec3 tint = mix(vec3(0.72, 0.88, 1.0), mix(vec3(1.0, 0.98, 0.94), vec3(1.0, 0.80, 0.56), smoothstep(0.45, 1.0, temp)), smoothstep(0.0, 0.55, temp));",
  "      float mag = layer == 0 ? 1.45 : (layer == 1 ? 0.92 : 0.52);",
  "      starCol += tint * (core * core + halo) * tw * mag;",
  "    }",
  "  }",
  "  col += starCol * smoothstep(-0.08, 0.08, d.y);",
  "  // Felix-Yang warm-gold grazing horizon scatter (restrained, zero whiteout)",
  "  float horiz = exp(-pow(max(d.y, 0.0) * 8.0, 2.0));",
  "  col = mix(col, vec3(0.44, 0.30, 0.22), horiz * 0.46);",
  "  float horizGlow = exp(-pow(max(d.y, 0.0) * 2.8, 2.0));",
  "  col += vec3(0.16, 0.11, 0.08) * horizGlow * 0.36;",
  "  if (d.y < 0.0) col = mix(col, vec3(0.06, 0.08, 0.14), smoothstep(0.0, -0.18, d.y));",
  "  gl_FragColor = vec4(col, 1.0);",
  "}",
].join("\n");

const COSMIC_SUN_DIR = new THREE.Vector3(0.62, 0.42, 0.66).normalize();

function buildCosmicSkyDome(includePlanets = true): {
  mesh: THREE.Mesh;
  uniforms: { uTime: { value: number } };
  planetMesh?: THREE.Mesh;
  moonMesh?: THREE.Mesh;
} {
  const uniforms = { uTime: { value: 0 } };
  const mat = new THREE.ShaderMaterial({
    uniforms, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1600, 40, 28), mat);
  mesh.name = "Cosmic_SkyDome";
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;

  if (!includePlanets) return { mesh, uniforms };

  const base = import.meta.env.BASE_URL ?? "/";
  const texLoader = new THREE.TextureLoader();

  // 1. Real Solar System Scope CC-BY-4.0 Gas Giant Equirectangular Texture
  const gasTex = texLoader.load(`${base}textures/space/kepler9_gas_giant_1k.jpg`);
  gasTex.colorSpace = THREE.SRGBColorSpace;
  gasTex.wrapS = THREE.RepeatWrapping;
  gasTex.wrapT = THREE.ClampToEdgeWrapping;
  gasTex.anisotropy = 8;

  const planetGroup = new THREE.Group();
  planetGroup.name = "Cosmic_HeroPlanetGroup";
  const heroDir = new THREE.Vector3(0.70, 0.28, -0.65).normalize();
  planetGroup.position.copy(heroDir).multiplyScalar(920);
  // Subtle axial tilt for dramatic ring & band perspective
  planetGroup.rotation.set(0.24, -0.35, -0.30);
  mesh.add(planetGroup);

  const pRadius = 205;
  const planetMat = new THREE.ShaderMaterial({
    fog: false,
    depthWrite: true,
    uniforms: {
      uMap: { value: gasTex },
      uSunDir: { value: COSMIC_SUN_DIR.clone() },
    },
    vertexShader: [
      "varying vec2 vUv;",
      "varying vec3 vWorldNormal;",
      "varying vec3 vViewDir;",
      "void main() {",
      "  vUv = uv;",
      "  vec4 wp = modelMatrix * vec4(position, 1.0);",
      "  vWorldNormal = normalize(mat3(modelMatrix) * normal);",
      "  vViewDir = normalize(cameraPosition - wp.xyz);",
      "  gl_Position = projectionMatrix * viewMatrix * wp;",
      "}",
    ].join("\n"),
    fragmentShader: [
      "precision highp float;",
      "uniform sampler2D uMap;",
      "uniform vec3 uSunDir;",
      "varying vec2 vUv;",
      "varying vec3 vWorldNormal;",
      "varying vec3 vViewDir;",
      "void main() {",
      "  vec3 N = normalize(vWorldNormal);",
      "  vec3 V = normalize(vViewDir);",
      "  vec3 texCol = texture2D(uMap, vUv).rgb;",
      "  // Subtle atmospheric band contrast & Kepler-9 warm-gold/azure tint",
      "  vec3 albedo = mix(texCol, texCol * vec3(1.06, 1.02, 0.96), 0.55);",
      "  float ndl = dot(N, uSunDir);",
      "  float diff = smoothstep(-0.14, 0.88, ndl);",
      "  float ndv = max(dot(N, V), 0.0);",
      "  float limbDark = pow(ndv, 0.24);",
      "  // Subtle ring-band shadow across the southern equatorial zone",
      "  float eqBand = exp(-pow((vUv.y - 0.44) * 26.0, 2.0)) * smoothstep(0.0, 0.5, ndl);",
      "  float ringShadow = 1.0 - eqBand * 0.26;",
      "  vec3 nightAmbient = vec3(0.012, 0.022, 0.048) * albedo;",
      "  vec3 lit = albedo * (1.28 * diff * limbDark * ringShadow) + nightAmbient;",
      "  // Crisp physical atmospheric limb scatter on sunlit crescent",
      "  float fres = pow(1.0 - ndv, 3.2);",
      "  float sunSide = smoothstep(-0.22, 0.72, ndl);",
      "  vec3 limbCol = mix(vec3(0.28, 0.72, 1.0), vec3(1.0, 0.82, 0.54), pow(sunSide, 1.6));",
      "  lit += limbCol * fres * (0.14 + 0.92 * sunSide);",
      "  gl_FragColor = vec4(lit, 1.0);",
      "}",
    ].join("\n"),
  });
  const planetMesh = new THREE.Mesh(new THREE.SphereGeometry(pRadius, 48, 36), planetMat);
  planetMesh.name = "Cosmic_HeroGasGiant";
  planetMesh.frustumCulled = false;
  planetMesh.renderOrder = -8;
  planetGroup.add(planetMesh);

  // 2. Physical Fresnel Atmospheric Limb Glow Shell (Additive)
  const atmoMat = new THREE.ShaderMaterial({
    fog: false,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    uniforms: {
      uSunDir: { value: COSMIC_SUN_DIR.clone() },
    },
    vertexShader: [
      "varying vec3 vWorldNormal;",
      "varying vec3 vViewDir;",
      "void main() {",
      "  vec4 wp = modelMatrix * vec4(position, 1.0);",
      "  vWorldNormal = normalize(mat3(modelMatrix) * normal);",
      "  vViewDir = normalize(cameraPosition - wp.xyz);",
      "  gl_Position = projectionMatrix * viewMatrix * wp;",
      "}",
    ].join("\n"),
    fragmentShader: [
      "precision highp float;",
      "uniform vec3 uSunDir;",
      "varying vec3 vWorldNormal;",
      "varying vec3 vViewDir;",
      "void main() {",
      "  vec3 N = normalize(vWorldNormal);",
      "  vec3 V = normalize(vViewDir);",
      "  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.2);",
      "  float sunSide = smoothstep(-0.26, 0.75, dot(N, uSunDir));",
      "  vec3 glowCol = mix(vec3(0.20, 0.68, 1.0), vec3(1.0, 0.84, 0.56), pow(sunSide, 1.8));",
      "  float alpha = fres * (0.08 + 0.88 * sunSide);",
      "  gl_FragColor = vec4(glowCol * alpha * 0.92, alpha);",
      "}",
    ].join("\n"),
  });
  const atmoMesh = new THREE.Mesh(new THREE.SphereGeometry(pRadius * 1.055, 48, 36), atmoMat);
  atmoMesh.name = "Cosmic_HeroPlanetAtmosphere";
  atmoMesh.frustumCulled = false;
  atmoMesh.renderOrder = -7;
  planetGroup.add(atmoMesh);

  // 3. Semi-Transparent Planetary Rings with Analytical Ray-Sphere Planet Shadow!
  const ringInner = pRadius * 1.28;
  const ringOuter = pRadius * 2.48;
  const ringGeo = new THREE.RingGeometry(ringInner, ringOuter, 108, 1);
  ringGeo.rotateX(Math.PI / 2);
  const ringMat = new THREE.ShaderMaterial({
    fog: false,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uSunDir: { value: COSMIC_SUN_DIR.clone() },
      uInner: { value: ringInner },
      uOuter: { value: ringOuter },
      uPlanetRadius: { value: pRadius },
    },
    vertexShader: [
      "varying vec3 vLocalPos;",
      "varying vec3 vWorldOffset;",
      "void main() {",
      "  vLocalPos = position;",
      "  vec4 wp = modelMatrix * vec4(position, 1.0);",
      "  vec4 wc = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);",
      "  vWorldOffset = wp.xyz - wc.xyz;",
      "  gl_Position = projectionMatrix * viewMatrix * wp;",
      "}",
    ].join("\n"),
    fragmentShader: [
      "precision highp float;",
      "uniform vec3 uSunDir;",
      "uniform float uInner;",
      "uniform float uOuter;",
      "uniform float uPlanetRadius;",
      "varying vec3 vLocalPos;",
      "varying vec3 vWorldOffset;",
      "void main() {",
      "  float r = length(vLocalPos.xz);",
      "  float rn = clamp((r - uInner) / (uOuter - uInner), 0.0, 1.0);",
      "  // Multi-frequency icy dust bands + Cassini & Encke divisions",
      "  float b1 = 0.55 + 0.45 * sin(rn * 54.0);",
      "  float b2 = 0.62 + 0.38 * cos(rn * 138.0 + 0.9);",
      "  float b3 = 0.72 + 0.28 * sin(rn * 290.0 - 0.4);",
      "  float cassini = 1.0 - 0.94 * exp(-pow((rn - 0.60) * 30.0, 2.0));",
      "  float encke = 1.0 - 0.72 * exp(-pow((rn - 0.84) * 58.0, 2.0));",
      "  float innerC = smoothstep(0.0, 0.14, rn) * (0.35 + 0.65 * smoothstep(0.14, 0.26, rn));",
      "  float outerFade = smoothstep(1.0, 0.90, rn);",
      "  float alpha = clamp((0.22 + 0.66 * b1 * b2 * b3) * cassini * encke * innerC * outerFade, 0.0, 0.86);",
      "  // Photoreal champagne-ivory / dusty-gold / icy-cyan ring particles",
      "  vec3 colA = vec3(0.86, 0.78, 0.64);",
      "  vec3 colB = vec3(0.56, 0.74, 0.86);",
      "  vec3 colC = vec3(0.95, 0.86, 0.72);",
      "  vec3 rCol = mix(colA, colB, 0.45 + 0.45 * sin(rn * 16.0 + 0.6));",
      "  rCol = mix(rCol, colC, smoothstep(0.28, 0.55, rn) * 0.5);",
      "  // Analytical ray-sphere shadow cast by the planet onto the back arc of the rings",
      "  float proj = dot(vWorldOffset, uSunDir);",
      "  float perpSq = dot(vWorldOffset, vWorldOffset) - proj * proj;",
      "  float perpDist = sqrt(max(perpSq, 0.0));",
      "  float penumbra = smoothstep(uPlanetRadius * 0.96, uPlanetRadius * 1.05, perpDist);",
      "  float shadow = proj < 0.0 ? mix(0.08, 1.0, penumbra) : 1.0;",
      "  gl_FragColor = vec4(rCol * shadow * 1.15, alpha);",
      "}",
    ].join("\n"),
  });
  const ringMesh = new THREE.Mesh(ringGeo, ringMat);
  ringMesh.name = "Cosmic_HeroPlanetRings";
  ringMesh.frustumCulled = false;
  ringMesh.renderOrder = -6;
  planetGroup.add(ringMesh);

  // 4. Real Solar System Scope CC-BY-4.0 Secondary Rocky Moon
  const moonTex = texLoader.load(`${base}textures/space/kepler9_rocky_moon_1k.jpg`);
  moonTex.colorSpace = THREE.SRGBColorSpace;
  moonTex.anisotropy = 8;
  const moonMat = new THREE.ShaderMaterial({
    fog: false,
    uniforms: {
      uMap: { value: moonTex },
      uSunDir: { value: COSMIC_SUN_DIR.clone() },
    },
    vertexShader: [
      "varying vec2 vUv;",
      "varying vec3 vWorldNormal;",
      "varying vec3 vViewDir;",
      "void main() {",
      "  vUv = uv;",
      "  vec4 wp = modelMatrix * vec4(position, 1.0);",
      "  vWorldNormal = normalize(mat3(modelMatrix) * normal);",
      "  vViewDir = normalize(cameraPosition - wp.xyz);",
      "  gl_Position = projectionMatrix * viewMatrix * wp;",
      "}",
    ].join("\n"),
    fragmentShader: [
      "precision highp float;",
      "uniform sampler2D uMap;",
      "uniform vec3 uSunDir;",
      "varying vec2 vUv;",
      "varying vec3 vWorldNormal;",
      "varying vec3 vViewDir;",
      "void main() {",
      "  vec3 N = normalize(vWorldNormal);",
      "  vec3 V = normalize(vViewDir);",
      "  vec3 albedo = texture2D(uMap, vUv).rgb;",
      "  float ndl = dot(N, uSunDir);",
      "  float diff = smoothstep(-0.08, 0.85, ndl);",
      "  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.4) * smoothstep(-0.2, 0.6, ndl);",
      "  vec3 col = albedo * (0.03 + 1.18 * diff) + vec3(0.45, 0.72, 0.96) * rim * 0.25;",
      "  gl_FragColor = vec4(col, 1.0);",
      "}",
    ].join("\n"),
  });
  const moonMesh = new THREE.Mesh(new THREE.SphereGeometry(54, 32, 24), moonMat);
  moonMesh.name = "Cosmic_RockyMoon";
  moonMesh.position.copy(new THREE.Vector3(0.22, 0.44, -0.87).normalize().multiplyScalar(1020));
  moonMesh.frustumCulled = false;
  moonMesh.renderOrder = -8;
  mesh.add(moonMesh);

  return { mesh, uniforms, planetMesh, moonMesh };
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

export interface CosmicWorldRefs extends WorldRefs {
  skyDome: THREE.Mesh;
  applyBiomeEnvironment?: (renderer: THREE.WebGLRenderer, scene: THREE.Scene) => Promise<THREE.Texture | null>;
}

export function buildCosmicWorld(assets: LoadedAssets): CosmicWorldRefs {
  const group = new THREE.Group();
  group.name = "CosmicWorld_Kepler9";
  // Kuehles Schieferblau-Fill, damit Vordergrund, Fahrbahn und Monolith-Tore lesbar bleiben (Ziel meanLum ~50-60).
  const keplerHemi = new THREE.HemisphereLight(0x8ab4e8, 0x3a485e, 1.25);
  keplerHemi.name = "Cosmic_SlateFillHemi";
  group.add(keplerHemi);
  const keplerFill = new THREE.DirectionalLight(0xb7cbe6, 1.15);
  keplerFill.name = "Cosmic_SlateFillDir";
  keplerFill.position.set(-40, 70, 30);
  keplerFill.castShadow = false;
  group.add(keplerFill);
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

  const { mesh: skyDome, uniforms: skyUniforms, planetMesh, moonMesh } = buildCosmicSkyDome(true);
  group.add(skyDome);

  const tSeg = 72;
  const tGeo = new THREE.PlaneGeometry(WORLD_HALF * 2.5, WORLD_HALF * 2.5, tSeg, tSeg);
  tGeo.rotateX(-Math.PI / 2);
  const tPos = tGeo.getAttribute("position");
  const tCol = new Float32Array(tPos.count * 3);
  const cDark = new THREE.Color(0x3c4a60), cMid = new THREE.Color(0x52627c), cMineral = new THREE.Color(0x3e5a70), cTmp = new THREE.Color();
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
    vertexColors: true, roughness: 0.84, metalness: 0.04,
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
    color: 0x3e4c64, roughness: 0.28, metalness: 0.32,
    normalMap: assets.asphalt.normalMap ?? null, normalScale: new THREE.Vector2(0.30, 0.30), envMapIntensity: 1.55,
  });
  roadMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWetness = wetUniforms.uWetness;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWorldPos;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uWetness;\nvarying vec3 vWorldPos;\nfloat cHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}\nfloat cNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(cHash(i),cHash(i+vec2(1,0)),f.x),mix(cHash(i+vec2(0,1)),cHash(i+vec2(1,1)),f.x),f.y);}")
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nfloat vn = cNoise(vWorldPos.xz * 0.085) * 0.65 + cNoise(vWorldPos.xz * 0.26) * 0.35;\nroughnessFactor = mix(0.24, 0.14, smoothstep(0.34, 0.74, vn) * clamp(uWetness, 0.45, 1.0));");
  };
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true; roadMesh.name = "Cosmic_ObsidianRoad"; group.add(roadMesh);

  const mkMesh = (pArr: number[], iArr: number[], mat: THREE.Material, name: string) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pArr, 3));
    g.setIndex(iArr); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.name = name; group.add(m); return m;
  };
  const curbMesh = mkMesh(curbPos, curbIdx, new THREE.MeshStandardMaterial({ color: 0x232a3a, roughness: 0.24, metalness: 0.88 }), "Cosmic_Curbs");
  curbMesh.receiveShadow = true;
  mkMesh(edgePos, edgeIdx, new THREE.MeshStandardMaterial({ color: 0x22d8f0, emissive: 0x1fd8f2, emissiveIntensity: 0.55, roughness: 0.22, metalness: 0.1 }), "Cosmic_EdgeStrips");
  mkMesh(centerPos, centerIdx, new THREE.MeshStandardMaterial({ color: 0xe6a040, emissive: 0xd88e2e, emissiveIntensity: 0.48, roughness: 0.26, metalness: 0.2 }), "Cosmic_CenterStrips");

  const basaltGeo = makeBasaltClusterGeometry();
  const cosmicTexBase = import.meta.env.BASE_URL ?? "/";
  const cosmicTexLoader = new THREE.TextureLoader();
  const loadCosmicPbr = (file: string, srgb: boolean): THREE.Texture => {
    const t = cosmicTexLoader.load(cosmicTexBase + "textures/" + file);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1.6, 1.6);
    t.anisotropy = 4;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const basaltDiff = typeof window !== "undefined" ? loadCosmicPbr("cosmic_basalt_diff.jpg", true) : null;
  const basaltNor = typeof window !== "undefined" ? loadCosmicPbr("cosmic_basalt_nor.jpg", false) : null;
  const basaltArm = typeof window !== "undefined" ? loadCosmicPbr("cosmic_basalt_arm.jpg", false) : null;
  const ensureUv2 = (g: THREE.BufferGeometry) => {
    const uv = g.getAttribute("uv");
    if (uv && !g.getAttribute("uv2")) g.setAttribute("uv2", new THREE.BufferAttribute(new Float32Array(uv.array as ArrayLike<number>), 2));
  };
  const basaltMat = new THREE.MeshStandardMaterial({ color: 0x8d9bb0, roughness: 0.82, metalness: 0.04, flatShading: false, map: basaltDiff, normalMap: basaltNor ?? assets.asphalt.normalMap, normalScale: new THREE.Vector2(0.9, 0.9), roughnessMap: basaltArm, aoMap: basaltArm, envMapIntensity: 1.15, emissive: 0x1a2838, emissiveIntensity: 0.12 });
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

  ensureUv2(basaltGeo);
  const basaltMesh = new THREE.InstancedMesh(basaltGeo, basaltMat, basaltList.length);
  basaltList.forEach((m, i) => basaltMesh.setMatrixAt(i, m));
  basaltMesh.castShadow = false; basaltMesh.receiveShadow = true; basaltMesh.name = "Cosmic_BasaltMonoliths"; group.add(basaltMesh);

  // Fruehere flache hellblaue Cyan-Kristallkloetzchen: ersetzt durch texturierte Basalt-/Mineralfelsen.
  const crystalGeo = makeCrystalClusterGeometry();
  const mineralGeo = makeBasaltClusterGeometry();
  ensureUv2(mineralGeo);
  const mineralMat = new THREE.MeshStandardMaterial({ color: 0x7f93ad, roughness: 0.82, metalness: 0.05, flatShading: false, map: basaltDiff, normalMap: basaltNor ?? assets.asphalt.normalMap, normalScale: new THREE.Vector2(1.05, 1.05), roughnessMap: basaltArm, aoMap: basaltArm, envMapIntensity: 1.1, emissive: 0x1c2c40, emissiveIntensity: 0.10 });
  const tealMesh = new THREE.InstancedMesh(mineralGeo, mineralMat, tealList.length);
  tealList.forEach((m, i) => tealMesh.setMatrixAt(i, m)); tealMesh.name = "Cosmic_MineralBasaltRocks"; tealMesh.receiveShadow = true; group.add(tealMesh);

  const amberGeo = makeBasaltClusterGeometry();
  ensureUv2(amberGeo);
  const amberMesh = new THREE.InstancedMesh(amberGeo, mineralMat, amberList.length);
  amberList.forEach((m, i) => amberMesh.setMatrixAt(i, m)); amberMesh.name = "Cosmic_AmberMineralRocks"; amberMesh.receiveShadow = true; group.add(amberMesh);

  const islandGeo = makeFloatingIslandGeometry();
  const islandMat = new THREE.MeshStandardMaterial({ color: 0x20283a, emissive: 0x092430, emissiveIntensity: 0.22, roughness: 0.58, metalness: 0.24, flatShading: false, normalMap: assets.asphalt.normalMap, normalScale: new THREE.Vector2(0.55, 0.55) });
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
  const archMat = new THREE.MeshStandardMaterial({ color: 0x242b3c, emissive: 0x165e70, emissiveIntensity: 0.30, roughness: 0.80, metalness: 0.06 });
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
    if (planetMesh) planetMesh.rotation.y = elapsed * 0.008;
    if (moonMesh) moonMesh.rotation.y = elapsed * 0.005;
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

  // Felix-Yang Hero-Landmarken: 4 x cosmic_kepler9_monolith_gate_aaa.glb (Blender Cycles-AO, 0 Transmission), quer ueber der Fahrbahn, min_y auf Strassenhoehe
  {
    const heroBase = import.meta.env.BASE_URL ?? "/";
    const heroLoader = new GLTFLoader();
    const heroMarks = [0.06, 0.31, 0.56, 0.81];
    heroLoader.load(`${heroBase}models/cosmic_kepler9_monolith_gate_aaa.glb`, (gltf) => {
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.castShadow = false;
        m.receiveShadow = true;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          const phys = mat as THREE.MeshPhysicalMaterial;
          if (phys.transmission) phys.transmission = 0;
          phys.envMapIntensity = 1.8;
          const gateName = (phys.name || "");
          if (/basalt/i.test(gateName)) {
            phys.color.setHex(0x8e9bb3);
            phys.emissive = new THREE.Color(0x16243a);
            phys.emissiveIntensity = 0.45;
          }
        }
      });
      for (const frac of heroMarks) {
        const p = road[Math.floor(frac * nRoad) % nRoad];
        const clone = gltf.scene.clone(true);
        clone.name = "Cosmic_Kepler9MonolithGate";
        clone.position.set(p.x, p.y, p.z);
        clone.rotation.y = Math.atan2(p.tx, p.tz);
        group.add(clone);
      }
    });
  }

  // Poly Haven CC0 Felsen ph_rock_07 / ph_rock_09, blaeulich-schiefrig getoent, im Boden verankert.
  if (typeof window !== "undefined") {
    const rockLoader = new GLTFLoader();
    const rockBase = import.meta.env.BASE_URL ?? "/";
    const placeRocks = (file: string, name: string, count: number, seed: number) => {
      rockLoader.load(rockBase + "models/" + file, (gltf) => {
        gltf.scene.updateMatrixWorld(true);
        const parts: { geo: THREE.BufferGeometry; mat: THREE.Material }[] = [];
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const src = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
          const mat = src.clone();
          mat.color = new THREE.Color(0x8ea4c0);
          mat.roughness = 0.82;
          mat.metalness = 0.04;
          mat.flatShading = false;
          const phys = mat as THREE.MeshPhysicalMaterial;
          if (phys.transmission) phys.transmission = 0;
          const geo = mesh.geometry.clone();
          geo.applyMatrix4(mesh.matrixWorld);
          ensureUv2(geo);
          parts.push({ geo, mat });
        });
        if (!parts.length) return;
        const box = new THREE.Box3();
        for (const part of parts) { part.geo.computeBoundingBox(); if (part.geo.boundingBox) box.union(part.geo.boundingBox); }
        const minY = box.min.y;
        const spots: THREE.Matrix4[] = [];
        const rm = new THREE.Matrix4(), rp = new THREE.Vector3(), rq = new THREE.Quaternion(), rs = new THREE.Vector3(), re = new THREE.Euler();
        for (let i = 0; i < 260 && spots.length < count; i++) {
          const idx = Math.floor(hash2(i, seed, 19) * nRoad);
          const p = road[idx];
          const side = i % 2 === 0 ? 1 : -1;
          const dist = ROAD_HALF_W + 7.5 + hash2(i, seed + 3, 23) * 16;
          const x = p.x + p.nx * side * dist, z = p.z + p.nz * side * dist;
          if (ridx.nearest(x, z).d < ROAD_HALF_W + 6.2) continue;
          const sc = 1.6 + hash2(i, seed + 5, 29) * 1.8;
          rp.set(x, heightAt(x, z) - minY * sc - 0.18 * sc, z);
          rq.setFromEuler(re.set(0, hash2(i, seed + 7, 31) * Math.PI * 2, 0));
          rs.set(sc * (0.9 + hash2(i, seed + 9, 37) * 0.4), sc * (0.7 + hash2(i, seed + 11, 41) * 0.35), sc);
          spots.push(rm.compose(rp, rq, rs).clone());
        }
        for (const part of parts) {
          const im = new THREE.InstancedMesh(part.geo, part.mat, Math.max(1, spots.length));
          spots.forEach((m, i) => im.setMatrixAt(i, m));
          im.count = spots.length;
          im.castShadow = false;
          im.receiveShadow = true;
          im.name = name;
          group.add(im);
        }
        stats[name] = spots.length;
      });
    };
    placeRocks("ph_rock_07_cc0.glb", "Cosmic_Rock07", 4, 41);
    placeRocks("ph_rock_09_cc0.glb", "Cosmic_Rock09", 4, 73);
  }

  const applyBiomeEnvironment = async (renderer: THREE.WebGLRenderer, scene: THREE.Scene): Promise<THREE.Texture | null> => {
    try {
      const envScene = new THREE.Scene();
      const envSky = buildCosmicSkyDome(false);
      envScene.add(envSky.mesh);
      // Add luminous planet + ring + nebula proxy emitters so PMREM vividly reflects cosmos on NSX Clearcoat & Space road!
      const pGlowGeo = new THREE.SphereGeometry(220, 24, 16);
      const pGlowMat = new THREE.MeshBasicMaterial({ color: 0xe6c08a });
      const pGlow = new THREE.Mesh(pGlowGeo, pGlowMat);
      pGlow.position.copy(new THREE.Vector3(0.70, 0.28, -0.65).normalize().multiplyScalar(900));
      envScene.add(pGlow);
      const rGlowGeo = new THREE.RingGeometry(270, 520, 48);
      rGlowGeo.rotateX(Math.PI / 2);
      const rGlowMat = new THREE.MeshBasicMaterial({ color: 0x8cd4ea, side: THREE.DoubleSide, transparent: true, opacity: 0.72 });
      const rGlow = new THREE.Mesh(rGlowGeo, rGlowMat);
      rGlow.position.copy(pGlow.position);
      rGlow.rotation.set(0.24, -0.35, -0.30);
      envScene.add(rGlow);
      const pmrem = new THREE.PMREMGenerator(renderer);
      const rt = pmrem.fromScene(envScene, 0.018);
      envSky.mesh.geometry.dispose();
      (envSky.mesh.material as THREE.Material).dispose();
      pGlowGeo.dispose(); pGlowMat.dispose();
      rGlowGeo.dispose(); rGlowMat.dispose();
      pmrem.dispose();
      scene.environment = rt.texture;
      return rt.texture;
    } catch {
      return null;
    }
  };

  return {
    group, skyDome, road, roadLength, heightAt, roadDistance, surfaceAt, applyBiomeEnvironment,
    spawn: { landstrasse: sp1.pos, doerfli: sp2.pos, aussicht: sp3.pos, heading: { landstrasse: sp1.h, doerfli: sp2.h, aussicht: sp3.h } },
    villageCenter: sp2.pos.clone(), lampPositions: [], wetUniforms, windowGlowMaterials: [],
    lampHeadMaterial: dummyLampMat, lampGlows: dummyLampGlows, grassUniforms, update, stats,
  };
}
