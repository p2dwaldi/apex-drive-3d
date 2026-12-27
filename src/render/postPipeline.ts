import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { createSoftCircleSpriteTexture } from "./softSprite";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { LoadedAssets, proceduralSky } from "../world/assets";
import { WorldRefs } from "../world/swissWorld";

export type Mood = "Alpentag" | "Goldener Abend" | "Abendregen";
export type WorldKind =
  | "swiss"
  | "desert"
  | "jungle"
  | "arctic"
  | "cosmic"
  | "endless_enduro"
  | "endless_street"
  | "endless_tokyo"
  | "astralis"
  | "gt7_arena"
  | "endless_hw_skyloop"
  | "endless_hw_volcano"
  | "endless_amalfi"
  | "endless_redwoods"
  | "vertical_stunt_arena"
  | "stage_nordkapp_fjord"
  | "stage_alpine_grand_tour"
  | "stage_foldline_ridge";
export const MOODS: Mood[] = ["Alpentag", "Goldener Abend", "Abendregen"];

interface MoodDef {
  sunDir: THREE.Vector3;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  fogColor: number;
  fogDensity: number;
  exposure: number;
  envIntensity: number;
  bgIntensity: number;
  lamps: number;
  windows: number;
  headlights: number;
  rain: number;
  wetness: number;
  bloom: number;
  grade: [number, number, number];
  saturation: number;
  contrast: number;
  hdri: "day" | "evening";
}

const DEFS: Record<Mood, MoodDef> = {
  "Alpentag": {
    sunDir: new THREE.Vector3(0.82, 0.38, -0.42), sunColor: 0xfff0d4, sunIntensity: 1.58,
    hemiSky: 0x8fb8e8, hemiGround: 0x354a28, hemiIntensity: 0.74,
    fogColor: 0x5c7894, fogDensity: 0.00085, exposure: 0.94, envIntensity: 0.86, bgIntensity: 0.90,
    lamps: 0, windows: 0, headlights: 0.12, rain: 0, wetness: 0.68, bloom: 0.07,
    grade: [1.02, 1.0, 0.98], saturation: 1.10, contrast: 1.09, hdri: "day",
  },
  "Goldener Abend": {
    sunDir: new THREE.Vector3(-0.75, 0.18, -0.62), sunColor: 0xffb066, sunIntensity: 1.85,
    hemiSky: 0x8a7a9a, hemiGround: 0x3a3028, hemiIntensity: 0.55,
    fogColor: 0xd49a72, fogDensity: 0.0022, exposure: 1.0, envIntensity: 1.08, bgIntensity: 1.0,
    lamps: 1.55, windows: 0.38, headlights: 1.35, rain: 0, wetness: 0.38, bloom: 0.15,
    grade: [1.06, 0.99, 0.92], saturation: 1.10, contrast: 1.08, hdri: "evening",
  },
  "Abendregen": {
    sunDir: new THREE.Vector3(-0.6, 0.22, -0.5), sunColor: 0x8fa2c4, sunIntensity: 0.7,
    hemiSky: 0x4c5a74, hemiGround: 0x1e2228, hemiIntensity: 0.6,
    fogColor: 0x4a5568, fogDensity: 0.0040, exposure: 1.02, envIntensity: 1.20, bgIntensity: 0.9,
    lamps: 1.75, windows: 0.44, headlights: 1.55, rain: 1, wetness: 1.0, bloom: 0.16,
    grade: [0.94, 0.98, 1.08], saturation: 0.99, contrast: 1.10, hdri: "evening",
  },
};

/** 4K-HDR Filmic Grade + S-Curve Contrast + Dezentes Micro-Sharpen */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uTint: { value: new THREE.Vector3(1, 1, 1) },
    uSat: { value: 1 },
    uContrast: { value: 1 },
    uVignette: { value: 0.24 },
    uSharpen: { value: 0.14 },
    // v1.0.6 Astrocade-Layer 1: Speed-Radial-Motion-Blur (0 = gestochen scharf)
    uMotionBlur: { value: 0 },
    // v1.0.6 Astrocade-Layer 2: Split-Tone (warme Highlights / kuehle Schatten)
    uWarmHi: { value: new THREE.Vector3(1.045, 1.012, 0.955) },
    uCoolSh: { value: new THREE.Vector3(0.945, 0.975, 1.055) },
    uSplit: { value: 0.62 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform vec3 uTint;
    uniform float uSat;
    uniform float uContrast;
    uniform float uVignette;
    uniform float uSharpen;
    uniform float uMotionBlur;
    uniform vec3 uWarmHi;
    uniform vec3 uCoolSh;
    uniform float uSplit;
    varying vec2 vUv;
    void main(){
      vec2 px = 1.0 / max(uResolution, vec2(1.0));
      vec4 c = texture2D(tDiffuse, vUv);
      // 5-Tap Radial Motion Blur, zu den Bildraendern hin gewichtet (Zentrum/Auto bleibt scharf)
      if (uMotionBlur > 0.0005) {
        vec2 fromC = vUv - 0.5;
        float distC = length(fromC * vec2(1.0, 0.82));
        float edgeW = smoothstep(0.14, 0.66, distC);
        vec2 rad = fromC * (uMotionBlur * edgeW);
        vec3 acc = c.rgb * 1.6;
        acc += texture2D(tDiffuse, clamp(vUv - rad * 0.30, vec2(0.0), vec2(1.0))).rgb * 1.3;
        acc += texture2D(tDiffuse, clamp(vUv - rad * 0.58, vec2(0.0), vec2(1.0))).rgb;
        acc += texture2D(tDiffuse, clamp(vUv - rad * 0.82, vec2(0.0), vec2(1.0))).rgb * 0.8;
        acc += texture2D(tDiffuse, clamp(vUv - rad * 1.00, vec2(0.0), vec2(1.0))).rgb * 0.6;
        c.rgb = acc / 5.3;
      }
      vec3 blur = (
        texture2D(tDiffuse, vUv + vec2(px.x, 0.0)).rgb +
        texture2D(tDiffuse, vUv - vec2(px.x, 0.0)).rgb +
        texture2D(tDiffuse, vUv + vec2(0.0, px.y)).rgb +
        texture2D(tDiffuse, vUv - vec2(0.0, px.y)).rgb
      ) * 0.25;
      vec3 col = c.rgb + (c.rgb - blur) * uSharpen;
      col *= uTint;
      // Filmic S-curve contrast (preserves deep shadows & crisp highlights without clipping)
      vec3 scurve = col * col * (3.0 - 2.0 * clamp(col, 0.0, 1.0));
      col = mix(col, scurve, 0.14);
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, uSat);
      col = (col - 0.5) * uContrast + 0.5;
      vec2 d = vUv - 0.5;
      col *= 1.0 - uVignette * dot(d, d) * 1.5;
      // Kinematisches Split-Tone Color Grading (multiplikativ, erhaelt Luminanz-Struktur)
      float lg = dot(clamp(col, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722));
      float hiW = smoothstep(0.55, 0.90, lg);
      float shW = 1.0 - smoothstep(0.05, 0.40, lg);
      col *= mix(vec3(1.0), uWarmHi, hiW * uSplit);
      col *= mix(vec3(1.0), uCoolSh, shW * uSplit);
      // Highlight-Shoulder gegen Whiteout + sanfter Schatten-Boden gegen abgesoffenes Schwarz
      vec3 over = max(col - vec3(0.93), vec3(0.0));
      col -= over * over * 1.6;
      col = max(col, vec3(0.006)) + max(vec3(0.022) - col, vec3(0.0)) * 0.35;
      gl_FragColor = vec4(min(col, vec3(0.985)), c.a);
    }`,
};

/** 1-Draw-Call Volumetrische Sonnenstrahlen / God-Rays (weiche additive Lichtschaefte) */
function buildVolumetricSunbeams(): { mesh: THREE.Mesh; uniforms: { uColor: { value: THREE.Color }; uIntensity: { value: number }; uTime: { value: number } } } {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const shafts = 6;
  for (let i = 0; i < shafts; i++) {
    const f = i / (shafts - 1);
    const xOff = (f - 0.5) * 190 + Math.sin(i * 2.1) * 18;
    const zOff = -120 - (i % 3) * 55;
    const wBot = 36 + (i % 2) * 16;
    const wTop = 14 + (i % 3) * 6;
    const h = 155 + (i % 2) * 35;
    const tilt = 42 + (i % 3) * 12;
    const base = pos.length / 3;
    pos.push(
      xOff - wBot * 0.5, -8, zOff,
      xOff + wBot * 0.5, -8, zOff,
      xOff + tilt - wTop * 0.5, h, zOff - 25,
      xOff + tilt + wTop * 0.5, h, zOff - 25,
    );
    uv.push(0, 0, 1, 0, 0, 1, 1, 1);
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const uniforms = {
    uColor: { value: new THREE.Color(0xffe6b8) },
    uIntensity: { value: 0.16 },
    uTime: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uIntensity;
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float across = sin(vUv.x * 3.14159265);
        across = across * across;
        float vertical = smoothstep(0.0, 0.35, vUv.y) * (1.0 - smoothstep(0.65, 1.0, vUv.y));
        float shimmer = 0.85 + 0.15 * sin(uTime * 0.65 + vUv.x * 5.0);
        float a = across * vertical * shimmer * uIntensity;
        gl_FragColor = vec4(uColor * a, a);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "VolumetricSunbeams";
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return { mesh, uniforms };
}

export class PostPipeline {
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer | null = null;
  directRender = false;
  isAndroidWebView = false;
  bloom: UnrealBloomPass;
  grade: ShaderPass;
  /** Aktuelle Motion-Blur-Staerke (0 im Stand, <= 120 km/h und im Startmenue). */
  motionBlur = 0;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  mood: Mood = "Alpentag";
  worldKind: WorldKind = "swiss";
  private worldSunDir: THREE.Vector3 | null = null;
  get isCosmic() { return this.worldKind === "cosmic"; }
  envMaps: Partial<Record<"day" | "evening" | "night", THREE.Texture>> = {};
  biomeEnvCache: Partial<Record<WorldKind, THREE.Texture>> = {};
  backgrounds: Partial<Record<"day" | "evening", THREE.Texture>> = {};
  rain: THREE.LineSegments;
  private rainPos: Float32Array;
  private rainVel: Float32Array;
  rainCount = 2600;
  sunbeams: THREE.Mesh;
  private sunbeamUniforms: { uColor: { value: THREE.Color }; uIntensity: { value: number }; uTime: { value: number } };
  motes: THREE.Points;
  private motePos: Float32Array;
  private moteMat: THREE.PointsMaterial;
  private moteCount = 360;
  private moteDriftY = -0.35;
  shadowHalf = 32;
  envSource = { day: "prozedural", evening: "prozedural" };

  constructor(public canvas: HTMLCanvasElement, public scene: THREE.Scene, public camera: THREE.PerspectiveCamera, private world: WorldRefs, assets: LoadedAssets) {
    const ua = navigator.userAgent || "";
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    const isAndroidWebView = /Android|Capacitor/i.test(ua) || !!cap?.isNativePlatform?.();
    this.isAndroidWebView = isAndroidWebView;
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "high-performance",
      stencil: false,
      alpha: false,
    });
    const isMobile = /Mobi|Android|iPhone|iPad/i.test(ua);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isAndroidWebView ? 1.5 : isMobile ? 1.75 : 2.0));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setClearColor(0x1a2230, 1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.info.autoReset = false;
    this.renderer = renderer;

    const gl = renderer.getContext();
    const halfFloatOk = !!(gl.getExtension("EXT_color_buffer_half_float") || gl.getExtension("EXT_color_buffer_float"));
    let fboOk = true;
    try {
      fboOk = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    } catch {
      fboOk = false;
    }
    // Adreno / Android WebView: HalfFloat + MSAA composer targets can complete as black.
    this.directRender = isAndroidWebView || !halfFloatOk || !fboOk;

    canvas.addEventListener("webglcontextlost", (ev) => {
      ev.preventDefault();
    });
    canvas.addEventListener("webglcontextrestored", () => {
      renderer.setClearColor(0x1a2230, 1);
      this.resize();
      void this.setWorld(this.world, this.worldKind);
    });

    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    if (this.directRender) {
      // Android WebView / Adreno: skip EffectComposer & UnrealBloomPass FBO allocations completely (saves VRAM & prevents blackscreen!)
      this.composer = null;
      this.bloom = { threshold: 1.28, strength: 0.16, radius: 0.32 } as unknown as UnrealBloomPass;
      this.grade = { uniforms: THREE.UniformsUtils.clone(GradeShader.uniforms) } as unknown as ShaderPass;
      this.grade.uniforms.uResolution.value.set(Math.max(1, size.x), Math.max(1, size.y));
    } else {
      const rt = new THREE.WebGLRenderTarget(Math.max(1, size.x), Math.max(1, size.y), {
        samples: 4,
        type: THREE.HalfFloatType,
      });
      this.composer = new EffectComposer(renderer, rt);
      this.composer.setPixelRatio(renderer.getPixelRatio());
      this.composer.setSize(Math.max(1, window.innerWidth), Math.max(1, window.innerHeight));
      this.composer.addPass(new RenderPass(scene, camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(Math.max(1, window.innerWidth), Math.max(1, window.innerHeight)), 0.16, 0.32, 1.28);
      this.composer.addPass(this.bloom);
      this.composer.addPass(new OutputPass());
      this.grade = new ShaderPass(GradeShader);
      this.grade.uniforms.uResolution.value.set(Math.max(1, size.x), Math.max(1, size.y));
      this.composer.addPass(this.grade);
    }

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -this.shadowHalf; sc.right = this.shadowHalf; sc.top = this.shadowHalf; sc.bottom = -this.shadowHalf;
    sc.near = 1; sc.far = 220;
    this.sun.shadow.bias = -0.00035;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 2.5;
    scene.add(this.sun);
    scene.add(this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.7);
    scene.add(this.hemi);

    // PMREM Poly-Haven HDRIs
    const pmrem = new THREE.PMREMGenerator(renderer);
    const mk = (key: "day" | "evening") => {
      const hdr = key === "day" ? assets.hdrDay : assets.hdrEvening;
      let src: THREE.Texture;
      if (hdr) { src = hdr; this.envSource[key] = "polyhaven"; }
      else if (key === "day") src = proceduralSky([0.22, 0.42, 0.85], [0.75, 0.84, 0.92], [0.25, 0.27, 0.2], DEFS["Alpentag"].sunDir, [1, 0.95, 0.85], 0.03);
      else src = proceduralSky([0.12, 0.14, 0.32], [0.95, 0.55, 0.32], [0.18, 0.14, 0.12], DEFS["Goldener Abend"].sunDir, [1, 0.6, 0.3], 0.04);
      const env = pmrem.fromEquirectangular(src).texture;
      this.envMaps[key] = env;
      this.backgrounds[key] = src;
    };
    mk("day"); mk("evening");
    // Dedizierte Tokyo-Midnight-Neon PMREM-EnvMap (0 blendende Sonnenscheibe auf nassem Asphalt!)
    const nightSky = proceduralSky(
      [0.03, 0.06, 0.18],
      [0.14, 0.24, 0.42],
      [0.02, 0.03, 0.06],
      new THREE.Vector3(0.15, 0.92, -0.35),
      [0.28, 0.46, 0.78],
      0.008,
    );
    this.envMaps.night = pmrem.fromEquirectangular(nightSky).texture;
    nightSky.dispose();
    pmrem.dispose();

    scene.fog = new THREE.FogExp2(0xc3d6e6, 0.0014);

    // Volumetrische Sonnenstrahlen (1 Draw Call)
    const sb = buildVolumetricSunbeams();
    this.sunbeams = sb.mesh;
    this.sunbeamUniforms = sb.uniforms;
    scene.add(this.sunbeams);

    // Gegenlicht-Atmosphaeren-Partikel (Pollen/Staub/Dunst/Schnee, 1 Draw Call)
    this.motePos = new Float32Array(this.moteCount * 3);
    for (let i = 0; i < this.moteCount; i++) {
      this.motePos[i * 3] = (Math.random() - 0.5) * 56;
      this.motePos[i * 3 + 1] = Math.random() * 18;
      this.motePos[i * 3 + 2] = (Math.random() - 0.5) * 56;
    }
    const mg = new THREE.BufferGeometry();
    mg.setAttribute("position", new THREE.BufferAttribute(this.motePos, 3));
    this.moteMat = new THREE.PointsMaterial({
      color: 0xfff0d0,
      size: 0.24,
      map: createSoftCircleSpriteTexture(),
      transparent: true,
      alphaTest: 0.01,
      opacity: 0.40,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.motes = new THREE.Points(mg, this.moteMat);
    this.motes.name = "AtmosphereMotes";
    this.motes.frustumCulled = false;
    scene.add(this.motes);

    // Regen
    this.rainPos = new Float32Array(this.rainCount * 6);
    this.rainVel = new Float32Array(this.rainCount);
    for (let i = 0; i < this.rainCount; i++) {
      const x = (Math.random() - 0.5) * 60, y = Math.random() * 24, z = (Math.random() - 0.5) * 60;
      this.rainPos.set([x, y, z, x + 0.05, y - 0.55, z], i * 6);
      this.rainVel[i] = 16 + Math.random() * 8;
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute("position", new THREE.BufferAttribute(this.rainPos, 3));
    this.rain = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: 0xb8c6dc, transparent: true, opacity: 0.32, depthWrite: false }));
    this.rain.frustumCulled = false;
    this.rain.visible = false;
    this.rain.name = "Rain";
    scene.add(this.rain);
  }

  resize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.renderer.setSize(w, h);
    if (this.composer) this.composer.setSize(w, h);
    const sz = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.grade.uniforms.uResolution.value.set(Math.max(1, sz.x), Math.max(1, sz.y));
  }

  private configureAtmosphere(kind: WorldKind) {
    if (kind === "swiss") {
      this.sunbeams.visible = this.mood !== "Abendregen";
      this.sunbeamUniforms.uColor.value.setHex(this.mood === "Goldener Abend" ? 0xffbe72 : 0xfff0cc);
      this.sunbeamUniforms.uIntensity.value = this.mood === "Goldener Abend" ? 0.16 : 0.12;
      this.motes.visible = this.mood !== "Abendregen";
      this.moteMat.color.setHex(0xfff4d6);
      this.moteMat.size = 0.13;
      this.moteMat.opacity = 0.36;
      this.moteDriftY = -0.22;
    } else if (kind === "jungle") {
      this.sunbeams.visible = true;
      this.sunbeamUniforms.uColor.value.setHex(0xffe8a8);
      this.sunbeamUniforms.uIntensity.value = 0.18;
      this.motes.visible = true;
      this.moteMat.color.setHex(0xd8ffd0);
      this.moteMat.size = 0.15;
      this.moteMat.opacity = 0.44;
      this.moteDriftY = 0.18;
    } else if (kind === "desert") {
      this.sunbeams.visible = true;
      this.sunbeamUniforms.uColor.value.setHex(0xffc980);
      this.sunbeamUniforms.uIntensity.value = 0.15;
      this.motes.visible = true;
      this.moteMat.color.setHex(0xffd89c);
      this.moteMat.size = 0.16;
      this.moteMat.opacity = 0.38;
      this.moteDriftY = -0.15;
    } else if (kind === "arctic") {
      this.sunbeams.visible = false;
      this.motes.visible = true;
      this.moteMat.color.setHex(0xe8f4ff);
      this.moteMat.size = 0.20;
      this.moteMat.opacity = 0.58;
      this.moteDriftY = -1.6;
    } else if (kind === "endless_enduro") {
      this.sunbeams.visible = true;
      this.sunbeamUniforms.uColor.value.setHex(0xffe4b4);
      this.sunbeamUniforms.uIntensity.value = 0.12;
      this.motes.visible = true;
      this.moteMat.color.setHex(0xdce8dc);
      this.moteMat.size = 0.14;
      this.moteMat.opacity = 0.34;
      this.moteDriftY = -0.3;
    } else if (kind === "gt7_arena" || kind === "vertical_stunt_arena") {
      this.sunbeams.visible = true;
      this.sunbeamUniforms.uColor.value.setHex(0xffd8a4);
      this.sunbeamUniforms.uIntensity.value = 0.10;
      this.motes.visible = true;
      this.moteMat.color.setHex(0xffe6c4);
      this.moteMat.size = 0.12;
      this.moteMat.opacity = 0.26;
      this.moteDriftY = -0.14;
    } else if (kind === "endless_hw_skyloop") {
      this.sunbeams.visible = true;
      this.sunbeamUniforms.uColor.value.setHex(0xffd49a);
      this.sunbeamUniforms.uIntensity.value = 0.14;
      this.motes.visible = true;
      this.moteMat.color.setHex(0xffe0b8);
      this.moteMat.size = 0.14;
      this.moteMat.opacity = 0.30;
      this.moteDriftY = -0.18;
    } else if (kind === "endless_hw_volcano") {
      this.sunbeams.visible = false;
      this.motes.visible = true;
      this.moteMat.color.setHex(0xff8a3a);
      this.moteMat.size = 0.16;
      this.moteMat.opacity = 0.46;
      this.moteDriftY = 0.42;
    } else if (kind === "endless_amalfi") {
      this.sunbeams.visible = false;
      this.motes.visible = true;
      this.moteMat.color.setHex(0xfff0d6);
      this.moteMat.size = 0.13;
      this.moteMat.opacity = 0.30;
      this.moteDriftY = -0.12;
    } else if (kind === "stage_foldline_ridge") {
      // LKR-104: keine weissen Glitzer-/Bokeh-Motes auf dem Foldline-Schotter
      this.sunbeams.visible = true;
      this.sunbeamUniforms.uColor.value.setHex(0xffe4be);
      this.sunbeamUniforms.uIntensity.value = 0.11;
      this.motes.visible = false;
      this.moteDriftY = -0.14;
    } else if (kind === "stage_nordkapp_fjord" || kind === "stage_alpine_grand_tour") {
      this.sunbeams.visible = true;
      this.sunbeamUniforms.uColor.value.setHex(0xffe4be);
      this.sunbeamUniforms.uIntensity.value = 0.11;
      this.motes.visible = true;
      this.moteMat.color.setHex(0xeaf2ff);
      this.moteMat.size = 0.12;
      this.moteMat.opacity = 0.26;
      this.moteDriftY = -0.14;
    } else if (kind === "endless_redwoods") {
      this.sunbeams.visible = true;
      this.sunbeamUniforms.uColor.value.setHex(0xffeac2);
      this.sunbeamUniforms.uIntensity.value = 0.18;
      this.motes.visible = true;
      this.moteMat.color.setHex(0xe0f0e4);
      this.moteMat.size = 0.14;
      this.moteMat.opacity = 0.34;
      this.moteDriftY = -0.16;
    } else {
      // cosmic, endless_street, astralis, endless_tokyo
      this.sunbeams.visible = false;
      this.motes.visible = false;
    }
  }

  async setWorld(world: WorldRefs, kind: WorldKind) {
    this.world = world;
    this.worldKind = kind;
    this.applySplitTone(kind);
    this.worldSunDir = null;
    const biomeWorld = world as WorldRefs & {
      applyBiomeEnvironment?: (renderer: THREE.WebGLRenderer, scene: THREE.Scene) => Promise<THREE.Texture | null>;
    };
    const gu = this.grade.uniforms;
    this.configureAtmosphere(kind);

    if (kind === "astralis") {
      this.sun.color.setHex(0xffe8d0);
      this.sun.intensity = 1.35;
      this.hemi.color.setHex(0x7ab8ff);
      this.hemi.groundColor.setHex(0x3a3458);
      this.hemi.intensity = 0.96;
      this.scene.fog = new THREE.FogExp2(0x0b0e26, 0.00145);
      this.renderer.toneMappingExposure = 0.92;
      this.scene.background = null;
      this.scene.environmentIntensity = 0.90;
      this.bloom.threshold = 1.95;
      this.bloom.strength = 0.07;
      this.bloom.radius = 0.32;
      this.rain.visible = false;
      this.world.wetUniforms.uWetness.value = 0.85;
      gu.uTint.value.set(1.01, 1.0, 1.04);
      gu.uSat.value = 1.14;
      gu.uContrast.value = 1.09;
      const cached = this.biomeEnvCache[kind];
      if (cached) {
        this.scene.environment = cached;
      } else if (biomeWorld.applyBiomeEnvironment) {
        const env = await biomeWorld.applyBiomeEnvironment(this.renderer, this.scene);
        if (env) {
          this.biomeEnvCache[kind] = env;
          if (this.worldKind === kind) this.scene.environment = env;
        }
      } else {
        this.scene.environment = this.envMaps.evening ?? null;
      }
      return;
    }

    if (kind === "cosmic") {
      this.worldSunDir = new THREE.Vector3(0.62, 0.42, 0.66).normalize();
      this.sun.color.setHex(0xffe8ce);
      this.sun.intensity = 2.05;
      this.hemi.color.setHex(0x6b92d6);
      this.hemi.groundColor.setHex(0x485878);
      this.hemi.intensity = 1.15;
      this.scene.fog = new THREE.FogExp2(0x0a1124, 0.0020);
      this.renderer.toneMappingExposure = 0.92;
      this.scene.background = null;
      this.scene.environmentIntensity = 1.62;
      this.bloom.threshold = 1.72;
      this.bloom.strength = 0.07;
      this.bloom.radius = 0.30;
      this.rain.visible = false;
      this.world.wetUniforms.uWetness.value = 0.82;
      gu.uTint.value.set(0.99, 1.01, 1.05);
      gu.uSat.value = 1.10;
      gu.uContrast.value = 1.07;
      const cached = this.biomeEnvCache[kind];
      if (cached) {
        this.scene.environment = cached;
      } else if (biomeWorld.applyBiomeEnvironment) {
        const env = await biomeWorld.applyBiomeEnvironment(this.renderer, this.scene);
        if (env) {
          this.biomeEnvCache[kind] = env;
          if (this.worldKind === kind) this.scene.environment = env;
        }
      } else {
        this.scene.environment = this.envMaps.evening ?? null;
      }
      return;
    }

    if (kind === "endless_enduro") {
      this.sun.color.setHex(0xffe6c2);
      this.sun.intensity = 2.15;
      this.hemi.color.setHex(0x88b4a8);
      this.hemi.groundColor.setHex(0x3e5236);
      this.hemi.intensity = 0.98;
      this.scene.fog = new THREE.FogExp2(0x6c8882, 0.0024);
      this.renderer.toneMappingExposure = 0.92;
      this.scene.background = null;
      this.scene.environment = this.envMaps.day ?? null;
      this.scene.environmentIntensity = 1.02;
      this.bloom.threshold = 1.72;
      this.bloom.strength = 0.07;
      this.bloom.radius = 0.32;
      this.rain.visible = true;
      this.world.wetUniforms.uWetness.value = 0.78;
      gu.uTint.value.set(0.98, 1.02, 0.99);
      gu.uSat.value = 1.09;
      gu.uContrast.value = 1.08;
      return;
    }

    if (kind === "endless_tokyo") {
      this.sun.color.setHex(0x6488c8);
      this.sun.intensity = 0.34;
      this.hemi.color.setHex(0x4a6aaa);
      this.hemi.groundColor.setHex(0x2c3c5c);
      this.hemi.intensity = 0.92;
      this.scene.fog = new THREE.FogExp2(0x091020, 0.0020);
      this.renderer.toneMappingExposure = 0.92;
      this.scene.background = null;
      this.scene.environment = this.envMaps.night ?? null;
      this.scene.environmentIntensity = 1.05;
      this.bloom.threshold = 1.72;
      this.bloom.strength = 0.07;
      this.bloom.radius = 0.32;
      this.rain.visible = false;
      this.world.wetUniforms.uWetness.value = 0.88;
      gu.uTint.value.set(0.94, 0.99, 1.08);
      gu.uSat.value = 1.14;
      gu.uContrast.value = 1.09;
      return;
    }

    if (kind === "gt7_arena") {
      // 45-60 deg lateral 3/4 Golden-Hour Keylight illuminating grandstands & Pit-Lane Gantry from front-right
      this.worldSunDir = new THREE.Vector3(0.66, 0.54, 0.52).normalize();
      this.sun.color.setHex(0xffe4c4);
      this.sun.intensity = 2.45;
      this.hemi.color.setHex(0xb8d4f4);
      this.hemi.groundColor.setHex(0x483c32);
      this.hemi.intensity = 1.18;
      this.scene.fog = new THREE.FogExp2(0x8fa0b6, 0.00085);
      this.renderer.toneMappingExposure = 0.92;
      this.scene.background = null;
      this.scene.environmentIntensity = 1.35;
      this.bloom.threshold = 1.72;
      this.bloom.strength = 0.07;
      this.bloom.radius = 0.28;
      this.rain.visible = false;
      this.world.wetUniforms.uWetness.value = 0.18;
      gu.uTint.value.set(1.02, 1.0, 0.98);
      gu.uSat.value = 1.08;
      gu.uContrast.value = 1.06;
      const cached = this.biomeEnvCache[kind];
      if (cached) {
        this.scene.environment = cached;
      } else if (biomeWorld.applyBiomeEnvironment) {
        const env = await biomeWorld.applyBiomeEnvironment(this.renderer, this.scene);
        if (env) {
          this.biomeEnvCache[kind] = env;
          if (this.worldKind === kind) this.scene.environment = env;
        }
      } else {
        this.scene.environment = this.envMaps.day ?? null;
      }
      return;
    }

    if (kind === "stage_foldline_ridge") {
      this.worldSunDir = new THREE.Vector3(0.72, 0.27, 0.64).normalize();
      this.sun.color.setHex(0xffe9cc);
      this.sun.intensity = 1.62;
      this.hemi.color.setHex(0x8fb8e6);
      this.hemi.groundColor.setHex(0x5e6672);
      this.hemi.intensity = 1.16;
      this.scene.fog = new THREE.FogExp2(0xd8b89a, 0.00072);
      this.renderer.toneMappingExposure = 0.90;
      this.scene.background = null;
      this.scene.environment = this.envMaps.day ?? null;
      this.scene.environmentIntensity = 0.98;
      this.bloom.threshold = 1.74;
      this.bloom.strength = 0.06;
      this.bloom.radius = 0.28;
      this.rain.visible = false;
      this.world.wetUniforms.uWetness.value = 0.14;
      gu.uTint.value.set(1.02, 1.0, 0.98);
      gu.uSat.value = 1.10;
      gu.uContrast.value = 1.07;
      return;
    }

    if (kind === "stage_alpine_grand_tour") {
      this.worldSunDir = new THREE.Vector3(0.68, 0.44, 0.58).normalize();
      this.sun.color.setHex(0xffebd0);
      this.sun.intensity = 2.25;
      this.hemi.color.setHex(0xa0c8f0);
      this.hemi.groundColor.setHex(0x323a2c);
      this.hemi.intensity = 0.96;
      this.scene.fog = new THREE.FogExp2(0x88a8c6, 0.00092);
      this.renderer.toneMappingExposure = 0.98;
      this.scene.background = null;
      this.scene.environment = this.envMaps.day ?? null;
      this.scene.environmentIntensity = 1.10;
      this.bloom.threshold = 1.36;
      this.bloom.strength = 0.11;
      this.bloom.radius = 0.28;
      this.rain.visible = false;
      this.world.wetUniforms.uWetness.value = 0.24;
      gu.uTint.value.set(1.02, 1.0, 0.98);
      gu.uSat.value = 1.09;
      gu.uContrast.value = 1.07;
      return;
    }

    if (kind === "stage_nordkapp_fjord") {
      this.worldSunDir = new THREE.Vector3(0.62, 0.38, 0.68).normalize();
      this.sun.color.setHex(0xffe8c8);
      this.sun.intensity = 2.18;
      this.hemi.color.setHex(0x9ac4ec);
      this.hemi.groundColor.setHex(0x2a3642);
      this.hemi.intensity = 0.92;
      this.scene.fog = new THREE.FogExp2(0x7c96b2, 0.00105);
      this.renderer.toneMappingExposure = 0.98;
      this.scene.background = null;
      this.scene.environment = this.envMaps.day ?? null;
      this.scene.environmentIntensity = 1.08;
      this.bloom.threshold = 1.36;
      this.bloom.strength = 0.11;
      this.bloom.radius = 0.28;
      this.rain.visible = false;
      this.world.wetUniforms.uWetness.value = 0.34;
      gu.uTint.value.set(1.01, 1.0, 0.99);
      gu.uSat.value = 1.08;
      gu.uContrast.value = 1.07;
      return;
    }

    if (kind === "vertical_stunt_arena") {
      this.sun.color.setHex(0xffe6c4);
      this.sun.intensity = 2.10;
      this.hemi.color.setHex(0x92c4f0);
      this.hemi.groundColor.setHex(0x3c4658);
      this.hemi.intensity = 0.98;
      this.scene.fog = new THREE.FogExp2(0x88b4dc, 0.00095);
      this.renderer.toneMappingExposure = 0.92;
      this.scene.background = null;
      this.scene.environment = this.envMaps.day ?? null;
      this.scene.environmentIntensity = 1.04;
      this.bloom.threshold = 1.72;
      this.bloom.strength = 0.07;
      this.bloom.radius = 0.30;
      this.rain.visible = false;
      this.world.wetUniforms.uWetness.value = 0.24;
      gu.uTint.value.set(1.01, 1.0, 1.0);
      gu.uSat.value = 1.11;
      gu.uContrast.value = 1.09;
      return;
    }

    if (kind === "endless_hw_skyloop") {
      this.sun.color.setHex(0xffd6a2);
      this.sun.intensity = 2.12;
      this.hemi.color.setHex(0x98c4ec);
      this.hemi.groundColor.setHex(0x6a4a38);
      this.hemi.intensity = 0.94;
      this.scene.fog = new THREE.FogExp2(0xd8a882, 0.00115);
      this.renderer.toneMappingExposure = 0.92;
      this.scene.background = null;
      this.scene.environment = this.envMaps.day ?? null;
      this.scene.environmentIntensity = 1.02;
      this.bloom.threshold = 1.72;
      this.bloom.strength = 0.07;
      this.bloom.radius = 0.30;
      this.rain.visible = false;
      this.world.wetUniforms.uWetness.value = 0.18;
      gu.uTint.value.set(1.03, 1.0, 0.96);
      gu.uSat.value = 1.12;
      gu.uContrast.value = 1.08;
      return;
    }

    if (kind === "endless_hw_volcano") {
      this.sun.color.setHex(0xff9b5a);
      this.sun.intensity = 1.45;
      this.hemi.color.setHex(0x8a5640);
      this.hemi.groundColor.setHex(0x5a3a2c);
      this.hemi.intensity = 0.92;
      this.scene.fog = new THREE.FogExp2(0x26120e, 0.00185);
      this.renderer.toneMappingExposure = 0.92;
      this.scene.background = null;
      this.scene.environment = this.envMaps.evening ?? null;
      this.scene.environmentIntensity = 0.88;
      this.bloom.threshold = 1.72;
      this.bloom.strength = 0.07;
      this.bloom.radius = 0.32;
      this.rain.visible = false;
      this.world.wetUniforms.uWetness.value = 0.32;
      gu.uTint.value.set(1.06, 0.97, 0.92);
      gu.uSat.value = 1.12;
      gu.uContrast.value = 1.10;
      return;
    }

    if (kind === "endless_amalfi") {
      this.sun.color.setHex(0xffc892);
      this.sun.intensity = 1.35;
      this.hemi.color.setHex(0x98b8dc);
      this.hemi.groundColor.setHex(0x3c5068);
      this.hemi.intensity = 0.88;
      this.scene.fog = new THREE.FogExp2(0xb8968a, 0.00105);
      this.renderer.toneMappingExposure = 0.84;
      this.scene.background = null;
      this.scene.environment = this.envMaps.evening ?? this.envMaps.day ?? null;
      this.scene.environmentIntensity = 0.82;
      this.bloom.threshold = 1.75;
      this.bloom.strength = 0.07;
      this.bloom.radius = 0.30;
      this.rain.visible = false;
      this.world.wetUniforms.uWetness.value = 0.22;
      gu.uTint.value.set(1.04, 1.0, 0.96);
      gu.uSat.value = 1.10;
      gu.uContrast.value = 1.08;
      return;
    }

    if (kind === "endless_redwoods") {
      this.sun.color.setHex(0xffe9c6);
      this.sun.intensity = 2.05;
      this.hemi.color.setHex(0x8cb8a8);
      this.hemi.groundColor.setHex(0x223222);
      this.hemi.intensity = 0.84;
      this.scene.fog = new THREE.FogExp2(0x708c84, 0.00195);
      this.renderer.toneMappingExposure = 0.96;
      this.scene.background = null;
      this.scene.environment = this.envMaps.day ?? null;
      this.scene.environmentIntensity = 1.00;
      this.bloom.threshold = 1.32;
      this.bloom.strength = 0.13;
      this.bloom.radius = 0.30;
      this.rain.visible = false;
      this.world.wetUniforms.uWetness.value = 0.56;
      gu.uTint.value.set(0.98, 1.02, 0.98);
      gu.uSat.value = 1.09;
      gu.uContrast.value = 1.08;
      return;
    }

    if (kind === "endless_street") {
      this.sun.color.setHex(0x88a8dc);
      this.sun.intensity = 0.52;
      this.hemi.color.setHex(0x4c68a0);
      this.hemi.groundColor.setHex(0x2e3e5c);
      this.hemi.intensity = 0.88;
      this.scene.fog = new THREE.FogExp2(0x0d1424, 0.0024);
      this.renderer.toneMappingExposure = 0.92;
      this.scene.background = null;
      this.scene.environment = this.envMaps.evening ?? null;
      this.scene.environmentIntensity = 0.55;
      this.bloom.threshold = 1.72;
      this.bloom.strength = 0.07;
      this.rain.visible = false;
      this.world.wetUniforms.uWetness.value = 0.78;
      gu.uTint.value.set(0.98, 0.99, 1.05);
      gu.uSat.value = 1.08;
      gu.uContrast.value = 1.07;
      return;
    }

    if (kind === "desert" || kind === "jungle" || kind === "arctic") {
      this.rain.visible = false;
      this.scene.background = null;
      this.bloom.threshold = 1.72;
      this.bloom.radius = 0.32;
      if (kind === "desert") {
        this.sun.color.setHex(0xffd8a0);
        this.sun.intensity = 2.18;
        this.hemi.color.setHex(0xffcda0);
        this.hemi.groundColor.setHex(0x7a5438);
        this.hemi.intensity = 0.86;
        this.scene.fog = new THREE.FogExp2(0xdba476, 0.00155);
        this.renderer.toneMappingExposure = 0.92;
        this.scene.environmentIntensity = 1.02;
        this.bloom.threshold = 1.72;
        this.bloom.strength = 0.07;
        this.world.wetUniforms.uWetness.value = 0.12;
        gu.uTint.value.set(1.05, 1.0, 0.94);
        gu.uSat.value = 1.10;
        gu.uContrast.value = 1.09;
      } else if (kind === "jungle") {
        this.sun.color.setHex(0xfff0d0);
        this.sun.intensity = 2.25;
        this.hemi.color.setHex(0x9bd6c8);
        this.hemi.groundColor.setHex(0x345834);
        this.hemi.intensity = 0.98;
        this.scene.fog = new THREE.FogExp2(0x6e988c, 0.00195);
        this.renderer.toneMappingExposure = 0.92;
        this.scene.environmentIntensity = 1.06;
        this.bloom.threshold = 1.72;
        this.bloom.strength = 0.07;
        this.world.wetUniforms.uWetness.value = 0.72;
        gu.uTint.value.set(0.98, 1.03, 0.98);
        gu.uSat.value = 1.12;
        gu.uContrast.value = 1.09;
      } else {
        this.sun.color.setHex(0xcbe2ff);
        this.sun.intensity = 2.10;
        this.hemi.color.setHex(0x78a8dc);
        this.hemi.groundColor.setHex(0x2a3c54);
        this.hemi.intensity = 0.88;
        this.scene.fog = new THREE.FogExp2(0x2c4260, 0.00175);
        this.renderer.toneMappingExposure = 0.92;
        this.scene.environmentIntensity = 1.08;
        this.bloom.threshold = 1.72;
        this.bloom.strength = 0.07;
        this.world.wetUniforms.uWetness.value = 0.62;
        gu.uTint.value.set(0.95, 1.0, 1.07);
        gu.uSat.value = 1.08;
        gu.uContrast.value = 1.09;
      }

      const cached = this.biomeEnvCache[kind];
      if (cached) {
        this.scene.environment = cached;
      } else if (biomeWorld.applyBiomeEnvironment) {
        const env = await biomeWorld.applyBiomeEnvironment(this.renderer, this.scene);
        if (env) {
          this.biomeEnvCache[kind] = env;
          if (this.worldKind === kind) this.scene.environment = env;
        }
      } else {
        this.scene.environment = this.envMaps.day ?? null;
      }
      return;
    }

    this.bloom.threshold = 1.90;
    this.bloom.radius = 0.30;
    this.setMood(this.mood);
  }

  setMood(m: Mood) {
    this.mood = m;
    if (this.worldKind !== "swiss") return;
    const d = DEFS[m];
    this.sun.color.setHex(d.sunColor);
    this.sun.intensity = d.sunIntensity;
    this.hemi.color.setHex(d.hemiSky);
    this.hemi.groundColor.setHex(d.hemiGround);
    this.hemi.intensity = d.hemiIntensity;
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.setHex(d.fogColor);
    fog.density = d.fogDensity;
    this.renderer.toneMappingExposure = d.exposure;
    this.scene.environment = this.envMaps[d.hdri] ?? null;
    this.scene.environmentIntensity = d.envIntensity;
    this.scene.background = null;
    this.scene.backgroundIntensity = d.bgIntensity;
    this.scene.backgroundBlurriness = 0.0;
    this.bloom.strength = d.bloom;
    this.configureAtmosphere("swiss");

    this.world.lampHeadMaterial.emissiveIntensity = d.lamps;
    (this.world.lampGlows.material as THREE.MeshBasicMaterial).opacity = Math.min(0.38, d.lamps * 0.18);
    this.world.lampGlows.visible = d.lamps > 0;
    for (const w of this.world.windowGlowMaterials) w.emissiveIntensity = d.windows;
    this.rain.visible = m === "Abendregen";
    this.world.wetUniforms.uWetness.value = d.wetness;
    const gu = this.grade.uniforms;
    gu.uTint.value.set(d.grade[0], d.grade[1], d.grade[2]);
    gu.uSat.value = d.saturation;
    gu.uContrast.value = d.contrast;
  }

  get def() {
    return DEFS[this.mood];
  }

  updateShadow(target: THREE.Vector3) {
    const dir = this.worldSunDir ?? DEFS[this.mood].sunDir;
    this.sun.target.position.copy(target);
    this.sun.position.set(target.x + dir.x * 75, target.y + dir.y * 75, target.z + dir.z * 75);
    this.sun.target.updateMatrixWorld();
  }

  updateRain(dt: number, camPos: THREE.Vector3) {
    if (this.sunbeams.visible) {
      this.sunbeamUniforms.uTime.value += dt;
      this.sunbeams.position.set(camPos.x, camPos.y - 6, camPos.z);
    }
    if (this.motes.visible) {
      for (let i = 0; i < this.moteCount; i++) {
        let x = this.motePos[i * 3];
        let y = this.motePos[i * 3 + 1] + this.moteDriftY * dt;
        let z = this.motePos[i * 3 + 2];
        if (y < camPos.y - 4 || y > camPos.y + 18) y = camPos.y + (this.moteDriftY < 0 ? 16 : -2) + Math.random() * 2;
        if (Math.abs(x - camPos.x) > 30) x = camPos.x + (Math.random() - 0.5) * 56;
        if (Math.abs(z - camPos.z) > 30) z = camPos.z + (Math.random() - 0.5) * 56;
        this.motePos[i * 3] = x;
        this.motePos[i * 3 + 1] = y;
        this.motePos[i * 3 + 2] = z;
      }
      (this.motes.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
    if (!this.rain.visible) return;
    for (let i = 0; i < this.rainCount; i++) {
      let x = this.rainPos[i * 6];
      let y = this.rainPos[i * 6 + 1] - this.rainVel[i] * dt;
      let z = this.rainPos[i * 6 + 2];
      if (y < camPos.y - 4 || Math.abs(x - camPos.x) > 32 || Math.abs(z - camPos.z) > 32) {
        x = camPos.x + (Math.random() - 0.5) * 60;
        y = camPos.y + 14 + Math.random() * 12;
        z = camPos.z + (Math.random() - 0.5) * 60;
      }
      this.rainPos.set([x, y, z, x + 0.05, y - 0.55, z], i * 6);
    }
    (this.rain.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  /** v1.0.6: Speed-abhaengiger Radial-Blur. 0 bei <= 120 km/h oder offenem Startmenue. */
  setMotionBlur(speedKmh: number, nitroActive: boolean, menuOpen: boolean) {
    const spd = Math.abs(Number.isFinite(speedKmh) ? speedKmh : 0);
    let mb = 0;
    if (!menuOpen && spd > 120) {
      const t = Math.min(1, (spd - 120) / 180);
      const sm = t * t * (3 - 2 * t);
      mb = 0.07 + sm * 0.15;
      if (nitroActive) mb = Math.min(0.30, mb * 1.3 + 0.03);
    }
    this.motionBlur = mb;
    this.grade.uniforms.uMotionBlur.value = mb;
  }

  /** v1.0.6: Split-Tone pro Biom dezent kalibriert. */
  applySplitTone(kind: WorldKind) {
    const gu = this.grade.uniforms;
    let warm: [number, number, number] = [1.045, 1.012, 0.955];
    let cool: [number, number, number] = [0.945, 0.975, 1.055];
    let split = 0.62;
    if (kind === "arctic" || kind === "stage_alpine_grand_tour" || kind === "stage_nordkapp_fjord") {
      warm = [1.03, 1.008, 0.975]; cool = [0.93, 0.968, 1.07]; split = 0.66;
    } else if (kind === "cosmic" || kind === "astralis" || kind === "endless_tokyo" || kind === "endless_street") {
      warm = [1.05, 1.008, 0.95]; cool = [0.935, 0.965, 1.075]; split = 0.68;
    } else if (kind === "desert" || kind === "endless_hw_volcano") {
      warm = [1.055, 1.015, 0.945]; cool = [0.955, 0.978, 1.045]; split = 0.58;
    } else if (kind === "swiss") {
      warm = [1.05, 1.014, 0.95]; cool = [0.945, 0.978, 1.05]; split = 0.62;
    }
    gu.uWarmHi.value.set(warm[0], warm[1], warm[2]);
    gu.uCoolSh.value.set(cool[0], cool[1], cool[2]);
    gu.uSplit.value = split;
  }

  render() {
    this.renderer.info.reset();
    if (this.directRender || !this.composer) {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      this.renderer.setRenderTarget(null);
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, w, h);
      this.renderer.autoClear = true;
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.composer.render();
  }
}
