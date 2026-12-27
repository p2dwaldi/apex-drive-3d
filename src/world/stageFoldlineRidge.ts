import * as THREE from "three";
import { createFelixSkyDome } from "./felixSky";
import { buildVolumetricSpruceGeo, applyNeedleSprayMaterial, buildOrganicRockClusterGeo } from "./volumetricFoliage";
import { createBranchedGrassTuftGeo, createWindGrassMaterial } from "./grassField";
import { createLiquidWaterMaterial } from "./waterShader";
import { LoadedAssets, hash2 } from "./assets";
import { RoadSample } from "./swissWorld";
import { StageWorldRefs } from "./stageNordkappFjord";
import { StartLightState } from "./stageRaceManager";

const STAGE_LEN = 7000;
const SAMPLE_STEP = 10; // 701 samples (0..7000 m)
const CHUNK_LEN = 200; // 35 chunks
const CHUNK_COUNT = STAGE_LEN / CHUNK_LEN;
const TRAIL_HALF_W = 4.6;

export type FoldlineSection =
  | "ridge_start"
  | "sky_bridge"
  | "bell_tower"
  | "inverted_city"
  | "final_descent";

interface FoldlineSample extends RoadSample {
  rx: number;
  rz: number;
}

export interface FoldlineKicker {
  s: number;
  width: number;
  height: number;
  impulseVy: number;
}

export interface FoldlineWorldRefs extends StageWorldRefs {
  isTwoWheelOnly: true;
  foldlineMeta: {
    lengthMeters: number;
    continuousDownhill: boolean;
    maxDyDs: number;
    minDyDs: number;
    startElevation: number;
    finishElevation: number;
    kickerCount: number;
  };
  sectionAtS: (s: number) => FoldlineSection;
  kickerImpulseAt: (x: number, z: number) => number;
  bankAngleAtS: (s: number) => number;
  updateStream: (pos: THREE.Vector3) => void;
}

const KICKER_POSITIONS = [340, 1180, 1620, 2460, 3160, 4420, 5120, 6120, 6580];
const SHARP_TURN_SIGNS = [470, 760, 1940, 2660, 3480, 5460, 5820, 6420];

export function sectionForS(s: number): FoldlineSection {
  if (s >= 800 && s < 1800) return "sky_bridge";
  if (s >= 2200 && s < 3400) return "bell_tower";
  if (s >= 3800 && s < 5400) return "inverted_city";
  if (s >= 5600) return "final_descent";
  return "ridge_start";
}

function bankForS(s: number): number {
  // Massive banked wooden curved berm in Final Descent (s = 5780..6820)
  if (s >= 5780 && s <= 6820) {
    const t = (s - 5780) / (6820 - 5780);
    const env = Math.sin(t * Math.PI);
    return env * 0.34; // ~19.5 deg thrilling wooden berm bank
  }
  return 0;
}

const FOLD_BASE = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "./";
const foldTexLoader = new THREE.TextureLoader();

function loadPhPbrSet(prefix: string, rx: number, ry: number): {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  armMap: THREE.Texture;
} {
  const prepTex = (url: string, isColor: boolean) => {
    const t = foldTexLoader.load(url);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.anisotropy = 8;
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return {
    map: prepTex(`${FOLD_BASE}textures/${prefix}_diff.jpg`, true),
    normalMap: prepTex(`${FOLD_BASE}textures/${prefix}_nor.jpg`, false),
    armMap: prepTex(`${FOLD_BASE}textures/${prefix}_arm.jpg`, false),
  };
}

function makeWoodPlankTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#8a623c";
  ctx.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 16; row++) {
    const y = row * 16;
    const tone = 115 + Math.floor(hash2(row, 4.2) * 34);
    ctx.fillStyle = `rgb(${tone + 20}, ${tone - 6}, ${tone - 36})`;
    ctx.fillRect(0, y + 1, 256, 14);
    ctx.fillStyle = "rgba(32,20,10,0.58)";
    ctx.fillRect(0, y, 256, 1.5);
    // Plank wood grain streaks
    for (let g = 0; g < 8; g++) {
      ctx.fillStyle = "rgba(55,34,18,0.16)";
      ctx.fillRect(0, y + 2 + g * 1.5, 256, 1);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.repeat.set(1, 26);
  return tex;
}

function makeAsphaltBridgeTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#484d55";
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1400; i++) {
    const x = Math.floor(hash2(i * 1.7, 2.3) * 256);
    const y = Math.floor(hash2(i * 3.1, 8.9) * 256);
    const b = 60 + Math.floor(hash2(i, 11.4) * 34);
    ctx.fillStyle = `rgb(${b},${b + 2},${b + 6})`;
    ctx.fillRect(x, y, 2, 2);
  }
  // Crisp white edge lines + center dashed line
  ctx.fillStyle = "rgba(235,238,242,0.82)";
  ctx.fillRect(14, 0, 6, 256);
  ctx.fillRect(236, 0, 6, 256);
  ctx.fillStyle = "rgba(244,205,82,0.86)";
  ctx.fillRect(125, 24, 6, 110);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.repeat.set(1, 24);
  return tex;
}

function makeYellowDiamondSignTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#f7c818";
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = "#181a1f";
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, 112, 112);
  // Bold chevron arrow
  ctx.fillStyle = "#181a1f";
  ctx.beginPath();
  ctx.moveTo(32, 88);
  ctx.lineTo(64, 34);
  ctx.lineTo(96, 88);
  ctx.lineTo(78, 88);
  ctx.lineTo(64, 62);
  ctx.lineTo(50, 88);
  ctx.closePath();
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeFoldlineBannerTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  // Checkered black-and-white border strips
  const sq = 16;
  for (let y = 0; y < 128; y += sq) {
    for (let x = 0; x < 512; x += sq) {
      const dark = ((x / sq + y / sq) & 1) === 0;
      ctx.fillStyle = dark ? "#14161b" : "#f4f6f8";
      ctx.fillRect(x, y, sq, sq);
    }
  }
  ctx.fillStyle = "#111318";
  ctx.fillRect(48, 22, 416, 84);
  ctx.strokeStyle = "#f4f6f8";
  ctx.lineWidth = 4;
  ctx.strokeRect(52, 26, 408, 76);
  ctx.fillStyle = "#ffffff";
  ctx.font = "900 56px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("FOLDLINE", 256, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCityFacadeTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d")!;

  // Warm European limestone / Haussmann plaster base
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, "#d2cabd");
  grad.addColorStop(0.5, "#c4bbb0");
  grad.addColorStop(1, "#b5aca0");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle horizontal stone ashlar courses
  ctx.strokeStyle = "rgba(85, 78, 70, 0.20)";
  ctx.lineWidth = 1.5;
  for (let y = 0; y < 512; y += 16) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  // Classical stone cornice bands & recessed dark slate-blue architectural windows
  const rows = 8;
  const cols = 10;
  const cellH = 512 / rows;
  const cellW = 512 / cols;
  for (let r = 0; r < rows; r++) {
    const ry = r * cellH;
    // Projecting stone cornice ledge per floor
    ctx.fillStyle = "#dfd8cc";
    ctx.fillRect(0, ry + 1, 512, 6);
    ctx.fillStyle = "rgba(42, 46, 54, 0.34)";
    ctx.fillRect(0, ry + 7, 512, 4);

    for (let col = 0; col < cols; col++) {
      const wx = col * cellW + 9;
      const wy = ry + 14;
      const ww = cellW - 18;
      const wh = cellH - 22;

      // Recessed stone window surround
      ctx.fillStyle = "#9d958a";
      ctx.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);

      // Deep reflective slate-blue European glass pane
      const wGrad = ctx.createLinearGradient(wx, wy, wx, wy + wh);
      const lit = hash2(r * 13.7, col * 9.3) > 0.78;
      if (lit) {
        wGrad.addColorStop(0, "#7c7260");
        wGrad.addColorStop(1, "#c8a974");
      } else {
        wGrad.addColorStop(0, "#1c2838");
        wGrad.addColorStop(0.55, "#2b3e54");
        wGrad.addColorStop(1, "#182230");
      }
      ctx.fillStyle = wGrad;
      ctx.fillRect(wx, wy, ww, wh);

      // Crisp mullion bars + wrought-iron balcony rail
      ctx.fillStyle = "#b8b0a4";
      ctx.fillRect(wx + ww * 0.5 - 1, wy, 2, wh);
      ctx.fillRect(wx, wy + wh * 0.48, ww, 2);
      ctx.fillStyle = "#2b3038";
      ctx.fillRect(wx - 2, wy + wh - 7, ww + 4, 2);
    }
  }

  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 1);
  t.anisotropy = 8;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function generateFoldlineSpline(): {
  samples: FoldlineSample[];
  minDyDs: number;
  maxDyDs: number;
  startY: number;
  finishY: number;
} {
  const count = Math.floor(STAGE_LEN / SAMPLE_STEP) + 1;
  const raw: { x: number; y: number; z: number; s: number }[] = [];
  let x = 0;
  let z = 0;
  let heading = 0;
  let y = 665;
  let minDyDs = 0;
  let maxDyDs = -999;

  for (let i = 0; i < count; i++) {
    const s = i * SAMPLE_STEP;
    raw.push({ x, y, z, s });

    // Curvature profile: sweeping ridge, straight steep Sky Bridge, dramatic Bell Tower curves,
    // straightish Inverted City viaduct, massive sweeping wooden berm on Final Descent
    let kappa = 0;
    if (s < 120) {
      kappa = 0.0004; // Straight shoot out of cavernous Start-Torbogen
    } else if (s < 800) {
      // Ridge S-bends + tight hairpin around s=520
      const hairpin = Math.exp(-Math.pow((s - 520) / 55, 2)) * 0.0115;
      kappa = Math.sin(s * 0.009) * 0.0032 + hairpin;
    } else if (s < 1800) {
      // Sky Bridge: ultra-steep straight wooden plank downhill ramp!
      kappa = Math.sin((s - 800) * 0.003) * 0.00045;
    } else if (s < 3800) {
      // Bell Tower sweep + hairpins (straight through arch around s=2750)
      const hp1 = Math.exp(-Math.pow((s - 2020) / 55, 2)) * -0.011;
      const hp2 = Math.exp(-Math.pow((s - 3520) / 58, 2)) * 0.0105;
      const archStraight = 1 - Math.exp(-Math.pow((s - 2750) / 110, 2));
      kappa = (Math.sin(s * 0.0055) * 0.0034 * archStraight) + hp1 + hp2;
    } else if (s < 5400) {
      // Inverted City: fast sweeping asphalt bridge under overhead city grid
      kappa = Math.sin((s - 3800) * 0.0032) * 0.0021;
    } else if (s < 5780) {
      // Entry hairpin into Final Descent
      kappa = -0.0055 * Math.sin(((s - 5400) / 380) * Math.PI);
    } else if (s < 6840) {
      // Final Descent: massive sweeping right-hand banked wooden curved berm!
      const t = (s - 5780) / (6840 - 5780);
      kappa = 0.0034 * Math.sin(t * Math.PI) + 0.0011;
    } else {
      // Final straight sprint into FOLDLINE finish banner
      kappa = 0;
    }

    // 100% Continuous downhill slope (dy/ds strictly negative everywhere!)
    let slope = -0.088;
    if (s < 800) slope = -0.095 - 0.018 * Math.sin(s * 0.008);
    else if (s < 1800) slope = -0.155; // Sky Bridge ultra-steep wooden ramp!
    else if (s < 3800) slope = -0.086 - 0.014 * Math.cos(s * 0.006);
    else if (s < 5400) slope = -0.068; // Inverted City smooth fast downhill viaduct
    else slope = -0.104; // Final Descent banked wooden berm rush!

    if (slope < minDyDs) minDyDs = slope;
    if (slope > maxDyDs) maxDyDs = slope;

    heading += kappa * SAMPLE_STEP;
    x += Math.sin(heading) * SAMPLE_STEP;
    z += Math.cos(heading) * SAMPLE_STEP;
    y += slope * SAMPLE_STEP;
  }

  // Shift so finish sits cleanly at y = 0
  const finishRawY = raw[raw.length - 1].y;
  for (const p of raw) p.y -= finishRawY;

  const samples: FoldlineSample[] = [];
  for (let i = 0; i < raw.length; i++) {
    const prev = raw[Math.max(0, i - 1)];
    const next = raw[Math.min(raw.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    const tx = dx / len;
    const tz = dz / len;
    // Right vector (+u) is perpendicular to tangent
    const rx = -tz;
    const rz = tx;
    samples.push({ x: raw[i].x, y: raw[i].y, z: raw[i].z, tx, tz, nx: rx, nz: rz, rx, rz, s: raw[i].s, curv: 0 });
  }

  return {
    samples,
    minDyDs,
    maxDyDs,
    startY: samples[0].y,
    finishY: samples[samples.length - 1].y,
  };
}

/**
 * Builds a single compact 3D Pace-Rider (2-wheeler + rider silhouette) that rides ahead on the ideal line.
 */
function buildPaceRiderMesh(): THREE.Group {
  const g = new THREE.Group();
  const bikeMat = new THREE.MeshStandardMaterial({ color: 0xe63b22, roughness: 0.34, metalness: 0.42 });
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x181a1e, roughness: 0.85, metalness: 0.1 });
  const jerseyMat = new THREE.MeshStandardMaterial({ color: 0xc82420, roughness: 0.72, metalness: 0.04 });
  const armorMat = new THREE.MeshStandardMaterial({ color: 0xeaf0f5, roughness: 0.42, metalness: 0.08 });
  const helmetMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.18, metalness: 0.20 });

  const wGeo = new THREE.TorusGeometry(0.32, 0.09, 8, 16);
  wGeo.rotateY(Math.PI / 2);
  const fw = new THREE.Mesh(wGeo, wheelMat);
  fw.position.set(0, 0.35, 0.72);
  const rw = new THREE.Mesh(wGeo, wheelMat);
  rw.position.set(0, 0.35, -0.72);

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.42, 1.38), bikeMat);
  body.position.set(0, 0.72, 0);

  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.74, 8), armorMat);
  bar.rotation.z = Math.PI / 2;
  bar.position.set(0, 1.06, 0.56);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.34, 4, 8), jerseyMat);
  torso.position.set(0, 1.24, -0.08);
  torso.rotation.x = 0.42;

  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.08), armorMat);
  chest.position.set(0, 1.26, -0.18);
  chest.rotation.x = 0.42;

  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.155, 12, 10), helmetMat);
  helmet.position.set(0, 1.56, 0.09);

  const peak = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.022, 0.16), jerseyMat);
  peak.position.set(0, 1.65, 0.22);
  peak.rotation.x = -0.18;

  const tailBeacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.08, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xff8822 }),
  );
  tailBeacon.position.set(0, 0.92, -0.78);

  g.add(fw, rw, body, bar, torso, chest, helmet, peak, tailBeacon);
  return g;
}

export function buildStageFoldlineRidge(_assets: LoadedAssets): FoldlineWorldRefs {
  const group = new THREE.Group();
  group.name = "StageFoldlineRidge";

  const { samples, minDyDs, maxDyDs, startY, finishY } = generateFoldlineSpline();
  const continuousDownhill = samples.every((pt, idx) => idx === 0 || pt.y < samples[idx - 1].y);

  // 1. Felix-Yang Physical Sky Dome (Cobalt zenith -> Golden-Peach horizon + volumetric cumulus)
  const sky = createFelixSkyDome({
    radius: 1780,
    sunDir: new THREE.Vector3(0.72, 0.27, 0.64).normalize(),
    zenithColor: 0x113068,
    midSkyColor: 0x3f73b4,
    horizonColor: 0xe6bc94,
    cloudWarmColor: 0xffebd2,
    cloudShadowColor: 0x5c6e88,
    cloudCoverage: 0.44,
  });
  group.add(sky.mesh);

  // 2. Double Horizon: Distant Normal Green Valley Floor + Shimmering Blue River far below
  const valleyGroup = new THREE.Group();
  const valleyGeo = new THREE.PlaneGeometry(3400, 3400, 18, 18);
  valleyGeo.rotateX(-Math.PI / 2);
  const vPos = valleyGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < vPos.count; i++) {
    const vx = vPos.getX(i);
    const vz = vPos.getZ(i);
    const hill = Math.sin(vx * 0.0022) * Math.cos(vz * 0.0019) * 32 + Math.sin(vx * 0.006 + vz * 0.004) * 12;
    vPos.setY(i, hill);
  }
  valleyGeo.computeVertexNormals();
  // Poly Haven CC0 1K PBR Texture Sets (zero pixelated procedural dirt or flat plastic hills!)
  const gravelPbr = loadPhPbrSet("foldline/gravel", 2.4, 52);
  const grassPbr = loadPhPbrSet("grass", 1, 1);
  const cliffPbr = loadPhPbrSet("biomes/arctic/rock", 1, 1);
  const plasterPbr = loadPhPbrSet("plaster", 3, 3);
  const valleyGrassTex = loadPhPbrSet("grass", 42, 42);

  const valleyMat = new THREE.MeshStandardMaterial({
    color: 0x88b468,
    map: valleyGrassTex.map,
    normalMap: valleyGrassTex.normalMap,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughness: 0.92,
    metalness: 0.0,
  });
  const valleyMesh = new THREE.Mesh(valleyGeo, valleyMat);
  valleyGroup.add(valleyMesh);

  const riverWater = createLiquidWaterMaterial({
    deepColor: 0x154a72,
    shallowColor: 0x348ab2,
  });
  const riverGeo = new THREE.PlaneGeometry(180, 3200, 2, 16);
  riverGeo.rotateX(-Math.PI / 2);
  const riverMesh = new THREE.Mesh(riverGeo, riverWater.material);
  riverMesh.position.set(-220, 8, 0);
  valleyGroup.add(riverMesh);
  group.add(valleyGroup);

  // Shared PBR Materials
  const woodTex = makeWoodPlankTexture();
  const asphaltTex = makeAsphaltBridgeTexture();
  const cityFacadeTex = makeCityFacadeTexture();
  const diamondTex = makeYellowDiamondSignTexture();
  const bannerTex = makeFoldlineBannerTexture();

  // 1) Dirt/Gravel Trail — Poly Haven CC0 gravel_road (Albedo + Normal + ARM, crisp UV tiling!)
  const dirtMat = new THREE.MeshStandardMaterial({
    color: 0xe6dcd0,
    map: gravelPbr.map,
    normalMap: gravelPbr.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    aoMap: gravelPbr.armMap,
    aoMapIntensity: 0.72,
    // LKR-104: gravel_arm Gruen-Kanal ~0 -> roughnessMap machte den Schotter spiegelglatt (weisse Glitzer-/Bokeh-Punkte). Weglassen, matt halten.
    roughness: 0.92,
    metalness: 0.0,
  });

  // 2) Sheer Left White Limestone Cliff — Poly Haven CC0 cliff_side tinted pale chalk limestone!
  const cliffMat = new THREE.MeshStandardMaterial({
    color: 0xe4e8ec,
    map: cliffPbr.map,
    normalMap: cliffPbr.normalMap,
    normalScale: new THREE.Vector2(1.35, 1.35),
    aoMap: cliffPbr.armMap,
    aoMapIntensity: 0.75,
    roughnessMap: cliffPbr.armMap,
    roughness: 0.88,
    metalness: 0.0,
  });

  // 3) Steep Right Alpine Meadow Grass — Poly Haven CC0 leafy_grass (natural sunlit meadow, zero mint plastic!)
  const meadowGrassMat = new THREE.MeshStandardMaterial({
    color: 0xb6db88,
    map: grassPbr.map,
    normalMap: grassPbr.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    aoMap: grassPbr.armMap,
    aoMapIntensity: 0.65,
    roughnessMap: grassPbr.armMap,
    roughness: 0.86,
    metalness: 0.0,
  });

  const woodDeckMat = new THREE.MeshStandardMaterial({
    map: woodTex,
    normalMap: plasterPbr.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.78,
    metalness: 0.04,
  });

  const asphaltDeckMat = new THREE.MeshStandardMaterial({
    map: asphaltTex,
    normalMap: gravelPbr.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.66,
    metalness: 0.06,
  });

  // Grand European Stone Start-Torbogen & Bell Tower Archway (Poly Haven CC0 plaster + rock micro-relief!)
  const stoneArchMat = new THREE.MeshStandardMaterial({
    color: 0xd6cfc2,
    map: plasterPbr.map,
    normalMap: plasterPbr.normalMap,
    normalScale: new THREE.Vector2(1.05, 1.05),
    aoMap: plasterPbr.armMap,
    aoMapIntensity: 0.68,
    roughnessMap: plasterPbr.armMap,
    roughness: 0.86,
    metalness: 0.02,
  });

  const steelRailMat = new THREE.MeshStandardMaterial({
    color: 0x6b7480,
    roughness: 0.42,
    metalness: 0.68,
  });

  const timberBeamMat = new THREE.MeshStandardMaterial({
    color: 0x5c3e24,
    roughness: 0.84,
    metalness: 0.04,
  });

  const kickerLogMat = new THREE.MeshStandardMaterial({
    color: 0x6e4a2b,
    roughness: 0.88,
    metalness: 0.02,
  });

  // 3. Build 35 Streamed Chunks (each 200 m) — ONLY ~2–4 draw calls per chunk!
  const chunkGroups: THREE.Group[] = [];
  const sampleAtS = (s: number): FoldlineSample => {
    const idx = Math.max(0, Math.min(samples.length - 1, Math.round(s / SAMPLE_STEP)));
    return samples[idx];
  };

  for (let c = 0; c < CHUNK_COUNT; c++) {
    const cg = new THREE.Group();
    const sStart = c * CHUNK_LEN;
    const sEnd = Math.min(STAGE_LEN, (c + 1) * CHUNK_LEN);
    const iStart = Math.floor(sStart / SAMPLE_STEP);
    const iEnd = Math.min(samples.length - 1, Math.ceil(sEnd / SAMPLE_STEP));
    const sec = sectionForS((sStart + sEnd) * 0.5);

    // A) Road / Trail Surface Ribbon
    const rPos: number[] = [];
    const rUv: number[] = [];
    const rIdx: number[] = [];
    const halfW = sec === "final_descent" ? 6.4 : sec === "inverted_city" ? 5.2 : sec === "sky_bridge" ? 4.8 : TRAIL_HALF_W;

    let vBase = 0;
    for (let i = iStart; i <= iEnd; i++) {
      const p = samples[i];
      const bank = bankForS(p.s);
      const cosB = Math.cos(bank);
      const sinB = Math.sin(bank);
      // Left edge (-u) & right edge (+u)
      const lx = p.x - p.rx * halfW * cosB;
      const ly = p.y - halfW * sinB;
      const lz = p.z - p.rz * halfW * cosB;
      const rxp = p.x + p.rx * halfW * cosB;
      const ryp = p.y + halfW * sinB;
      const rzp = p.z + p.rz * halfW * cosB;
      rPos.push(lx, ly, lz, rxp, ryp, rzp);
      const vCoord = (p.s - sStart) / CHUNK_LEN;
      rUv.push(0, vCoord, 1, vCoord);
      if (i < iEnd) {
        rIdx.push(vBase, vBase + 1, vBase + 2, vBase + 1, vBase + 3, vBase + 2);
      }
      vBase += 2;
    }
    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute("position", new THREE.Float32BufferAttribute(rPos, 3));
    roadGeo.setAttribute("uv", new THREE.Float32BufferAttribute(rUv, 2));
    roadGeo.setIndex(rIdx);
    roadGeo.computeVertexNormals();
    const roadMat =
      sec === "sky_bridge" || sec === "final_descent"
        ? woodDeckMat
        : sec === "inverted_city"
          ? asphaltDeckMat
          : dirtMat;
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.receiveShadow = true;
    cg.add(roadMesh);

    // B) Knife-Edge Alpine Meadow Grass (Right) + Sheer Jagged White Limestone Cliff (Left) — real Poly Haven CC0 PBR!
    if (sec !== "sky_bridge" && sec !== "inverted_city") {
      // B1) Left Sheer White Limestone Cliff (-48..-halfW)
      const cliffU = [-52, -28, -13, -5.8, -halfW];
      const cliffY = [-94, -48, -14.5, -1.9, -0.10];
      const cPos: number[] = [];
      const cUv: number[] = [];
      const cIdx: number[] = [];
      const cCols = cliffU.length;

      for (let i = iStart; i <= iEnd; i++) {
        const p = samples[i];
        const bank = bankForS(p.s);
        let arcU = 0;
        for (let k = 0; k < cCols; k++) {
          const u = cliffU[k];
          const jag = k < cCols - 1 ? (hash2(i * 1.9, k * 3.1) - 0.5) * 4.2 : 0;
          const px = p.x + p.rx * (u + jag * 0.45);
          const pz = p.z + p.rz * (u + jag * 0.45);
          const py = p.y + cliffY[k] + (k === cCols - 1 ? u * Math.sin(bank) : jag);
          cPos.push(px, py, pz);
          if (k > 0) {
            const du = cliffU[k] - cliffU[k - 1];
            const dy = cliffY[k] - cliffY[k - 1];
            arcU += Math.hypot(du, dy);
          }
          cUv.push(arcU / 11, p.s / 11);
        }
        if (i < iEnd) {
          const row0 = (i - iStart) * cCols;
          const row1 = row0 + cCols;
          for (let k = 0; k < cCols - 1; k++) {
            cIdx.push(row0 + k, row0 + k + 1, row1 + k, row0 + k + 1, row1 + k + 1, row1 + k);
          }
        }
      }
      const cliffGeo = new THREE.BufferGeometry();
      cliffGeo.setAttribute("position", new THREE.Float32BufferAttribute(cPos, 3));
      cliffGeo.setAttribute("uv", new THREE.Float32BufferAttribute(cUv, 2));
      cliffGeo.setIndex(cIdx);
      cliffGeo.computeVertexNormals();
      const cliffMesh = new THREE.Mesh(cliffGeo, cliffMat);
      cliffMesh.receiveShadow = true;
      cg.add(cliffMesh);

      // B2) Right Steep Alpine Meadow Grass Slope (+halfW..+64)
      const grassU = [halfW, 8.2, 20, 38, 64];
      const grassY = [-0.10, 2.8, 8.8, -7.5, -42];
      const gPos: number[] = [];
      const gUv: number[] = [];
      const gIdx: number[] = [];
      const gCols = grassU.length;

      for (let i = iStart; i <= iEnd; i++) {
        const p = samples[i];
        const bank = bankForS(p.s);
        let arcU = 0;
        for (let k = 0; k < gCols; k++) {
          const u = grassU[k];
          const jag = k > 0 ? (hash2(i * 1.3, (k + 5) * 2.7) - 0.5) * 1.8 : 0;
          const px = p.x + p.rx * u;
          const pz = p.z + p.rz * u;
          const py = p.y + grassY[k] + (k === 0 ? u * Math.sin(bank) : jag);
          gPos.push(px, py, pz);
          if (k > 0) {
            const du = grassU[k] - grassU[k - 1];
            const dy = grassY[k] - grassY[k - 1];
            arcU += Math.hypot(du, dy);
          }
          gUv.push(arcU / 6.5, p.s / 6.5);
        }
        if (i < iEnd) {
          const row0 = (i - iStart) * gCols;
          const row1 = row0 + gCols;
          for (let k = 0; k < gCols - 1; k++) {
            gIdx.push(row0 + k, row0 + k + 1, row1 + k, row0 + k + 1, row1 + k + 1, row1 + k);
          }
        }
      }
      const grassGeo = new THREE.BufferGeometry();
      grassGeo.setAttribute("position", new THREE.Float32BufferAttribute(gPos, 3));
      grassGeo.setAttribute("uv", new THREE.Float32BufferAttribute(gUv, 2));
      grassGeo.setIndex(gIdx);
      grassGeo.computeVertexNormals();
      const grassMesh = new THREE.Mesh(grassGeo, meadowGrassMat);
      grassMesh.receiveShadow = true;
      cg.add(grassMesh);
    }

    // C) Safety Railings / Wooden Truss Guards for Sky Bridge, Inverted City & Final Descent Berm
    if (sec === "sky_bridge" || sec === "inverted_city" || sec === "final_descent") {
      const railPos: number[] = [];
      const railIdx: number[] = [];
      let rv = 0;
      const railH = sec === "inverted_city" ? 1.05 : 0.85;
      for (const side of [-1, 1]) {
        const uEdge = side * (halfW + 0.12);
        for (let i = iStart; i <= iEnd; i++) {
          const p = samples[i];
          const bank = bankForS(p.s);
          const bx = p.x + p.rx * uEdge * Math.cos(bank);
          const by = p.y + uEdge * Math.sin(bank);
          const bz = p.z + p.rz * uEdge * Math.cos(bank);
          railPos.push(bx, by, bz, bx, by + railH, bz);
          if (i < iEnd) {
            railIdx.push(rv, rv + 1, rv + 2, rv + 1, rv + 3, rv + 2);
          }
          rv += 2;
        }
      }
      const railGeo = new THREE.BufferGeometry();
      railGeo.setAttribute("position", new THREE.Float32BufferAttribute(railPos, 3));
      railGeo.setIndex(railIdx);
      railGeo.computeVertexNormals();
      const railMesh = new THREE.Mesh(railGeo, sec === "inverted_city" ? steelRailMat : timberBeamMat);
      railMesh.material = (sec === "inverted_city" ? steelRailMat : timberBeamMat).clone();
      (railMesh.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
      cg.add(railMesh);
    }

    cg.visible = c <= 4;
    chunkGroups.push(cg);
    group.add(cg);
  }

  // 4. Landmark 1: START-TORBOGEN (Giant Cavernous European Stone City Archway at s = 0..46 m!)
  const startArchGroup = new THREE.Group();
  const s0 = sampleAtS(0);
  const startHeading = Math.atan2(s0.tx, s0.tz);
  startArchGroup.position.set(s0.x, s0.y, s0.z);
  startArchGroup.rotation.y = startHeading;

  // Massive stone city gateway piers + vaulted tunnel ceiling + parapet wall
  const pierGeo = new THREE.BoxGeometry(7.5, 22, 28);
  const leftPier = new THREE.Mesh(pierGeo, stoneArchMat);
  leftPier.position.set(-9.6, 8, 8);
  const rightPier = new THREE.Mesh(pierGeo, stoneArchMat);
  rightPier.position.set(9.6, 8, 8);
  const vaultTop = new THREE.Mesh(new THREE.BoxGeometry(28, 7.5, 28), stoneArchMat);
  vaultTop.position.set(0, 17.5, 8);
  const archRingGeo = new THREE.TorusGeometry(6.8, 1.5, 8, 16, Math.PI);
  const archFront = new THREE.Mesh(archRingGeo, stoneArchMat);
  archFront.position.set(0, 8.2, 21.8);
  const archBack = new THREE.Mesh(archRingGeo, stoneArchMat);
  archBack.position.set(0, 8.2, -5.8);
  // Start lights on inner arch (3 LED pods)
  const startLightMats: THREE.MeshStandardMaterial[] = [];
  for (let i = 0; i < 3; i++) {
    const lm = new THREE.MeshStandardMaterial({ color: 0x22262e, emissive: 0xff2818, emissiveIntensity: 0 });
    startLightMats.push(lm);
    const pod = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 8), lm);
    pod.position.set((i - 1) * 1.4, 9.8, 22.4);
    startArchGroup.add(pod);
  }
  startArchGroup.add(leftPier, rightPier, vaultTop, archFront, archBack);
  group.add(startArchGroup);

  // 5. Landmark 2: FLOATING BELL TOWER ARCHWAY at s = 2750 m (Ride straight through the open arch!)
  const bellTowerGroup = new THREE.Group();
  const sBell = sampleAtS(2750);
  bellTowerGroup.position.set(sBell.x, sBell.y, sBell.z);
  bellTowerGroup.rotation.y = Math.atan2(sBell.tx, sBell.tz);

  const btPierGeo = new THREE.BoxGeometry(4.4, 24, 9.5);
  const btLeft = new THREE.Mesh(btPierGeo, stoneArchMat);
  btLeft.position.set(-7.6, 8, 0);
  const btRight = new THREE.Mesh(btPierGeo, stoneArchMat);
  btRight.position.set(7.6, 8, 0);
  const btBridge = new THREE.Mesh(new THREE.BoxGeometry(20, 5.5, 9.8), stoneArchMat);
  btBridge.position.set(0, 15.5, 0);
  const btBelfry = new THREE.Mesh(new THREE.BoxGeometry(11.5, 16, 10.5), stoneArchMat);
  btBelfry.position.set(0, 26, 0);
  const btSpire = new THREE.Mesh(
    new THREE.ConeGeometry(8.2, 14, 4),
    new THREE.MeshStandardMaterial({ color: 0x4b5c6e, roughness: 0.56, metalness: 0.25 }),
  );
  btSpire.rotation.y = Math.PI / 4;
  btSpire.position.set(0, 41, 0);
  // Golden hanging bell visible inside archway!
  const btBell = new THREE.Mesh(
    new THREE.ConeGeometry(1.5, 2.4, 12),
    new THREE.MeshStandardMaterial({ color: 0xd8a842, roughness: 0.34, metalness: 0.82 }),
  );
  btBell.position.set(0, 11.4, 0);
  bellTowerGroup.add(btLeft, btRight, btBridge, btBelfry, btSpire, btBell);
  group.add(bellTowerGroup);

  // 6. Landmark 3: FOLDLINE CHECKERED FINISH BANNER at s = 7000 m (and visible approach at s = 6960 m)
  const finishGroup = new THREE.Group();
  const sFin = sampleAtS(6910);
  finishGroup.position.set(sFin.x, sFin.y, sFin.z);
  finishGroup.rotation.y = Math.atan2(sFin.tx, sFin.tz);

  const finPoleGeo = new THREE.CylinderGeometry(0.32, 0.38, 10.5, 10);
  const fpL = new THREE.Mesh(finPoleGeo, steelRailMat);
  fpL.position.set(-7.2, 5.2, 0);
  const fpR = new THREE.Mesh(finPoleGeo, steelRailMat);
  fpR.position.set(7.2, 5.2, 0);
  const bannerBoard = new THREE.Mesh(
    new THREE.BoxGeometry(15.2, 3.6, 0.45),
    new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.45, metalness: 0.08 }),
  );
  bannerBoard.position.set(0, 8.6, 0);
  finishGroup.add(fpL, fpR, bannerBoard);
  group.add(finishGroup);

  // 7. Overhead INCEPTION COHERENT EUROPEAN CITY RIBBONS & CONCRETE ARCH GRID (3 Draw Calls, ZERO toy pyramid houses!)
  const BEAM_COUNT = 24;
  const BLOCK_COUNT = 54;
  const BUTTRESS_COUNT = 48;

  const concreteGridMat = new THREE.MeshStandardMaterial({
    fog: true,
    color: 0xbcc2cb,
    map: plasterPbr.map,
    normalMap: plasterPbr.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: plasterPbr.armMap,
    roughness: 0.84,
    metalness: 0.08,
  });

  const cityFacadeMat = new THREE.MeshStandardMaterial({
    fog: true,
    color: 0xd6d6d4,
    map: cityFacadeTex,
    normalMap: plasterPbr.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: plasterPbr.armMap,
    roughness: 0.78,
    metalness: 0.06,
  });

  const buttressMat = new THREE.MeshStandardMaterial({
    fog: true,
    color: 0xa3aab4,
    map: plasterPbr.map,
    normalMap: plasterPbr.normalMap,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughness: 0.86,
    metalness: 0.10,
  });

  const beamMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), concreteGridMat, BEAM_COUNT);
  const cityBlockMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), cityFacadeMat, BLOCK_COUNT);
  const buttressMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), buttressMat, BUTTRESS_COUNT);
  beamMesh.frustumCulled = false;
  cityBlockMesh.frustumCulled = false;
  buttressMesh.frustumCulled = false;
  group.add(beamMesh, cityBlockMesh, buttressMesh);

  const dummy = new THREE.Object3D();
  const colTmp = new THREE.Color();
  const facadePalette = [0xdfd8cc, 0xd4cbc0, 0xc9cdd4, 0xdad0c2, 0xc8c2b8];
  for (let i = 0; i < BLOCK_COUNT; i++) {
    colTmp.setHex(facadePalette[i % facadePalette.length]);
    cityBlockMesh.setColorAt(i, colTmp);
  }
  if (cityBlockMesh.instanceColor) cityBlockMesh.instanceColor.needsUpdate = true;

  let lastGridAnchorChunk = -999;
  const updateInceptionGrid = (curS: number) => {
    const anchorChunk = Math.floor(curS / 240);
    if (anchorChunk === lastGridAnchorChunk) return;
    lastGridAnchorChunk = anchorChunk;

    const baseS = Math.max(0, Math.min(STAGE_LEN - 400, anchorChunk * 240));
    let bIdx = 0;
    let blkIdx = 0;
    let btIdx = 0;

    // Monumental crisscrossing European viaduct street-decks with continuous inverted Haussmann facade ribbons flush underneath!
    for (let ring = 0; ring < 8 && bIdx < BEAM_COUNT - 2; ring++) {
      const sRing = Math.min(STAGE_LEN, baseS + ring * 105);
      const pt = sampleAtS(sRing);
      const hdg = Math.atan2(pt.tx, pt.tz);
      const sec = sectionForS(sRing);
      const ceilingH = sec === "inverted_city" ? 44 : 66;

      // Transverse overhead concrete city-avenue deck
      dummy.position.set(pt.x, pt.y + ceilingH, pt.z);
      dummy.rotation.set(0, hdg, 0);
      dummy.scale.set(210, 4.8, 18.0);
      dummy.updateMatrix();
      beamMesh.setMatrixAt(bIdx++, dummy.matrix);

      // Two longitudinal side viaduct avenues forming huge open sky-windows showing the Felix-Yang sky
      if (ring % 2 === 0 && bIdx < BEAM_COUNT - 1) {
        for (const side of [-1, 1]) {
          dummy.position.set(pt.x + pt.rx * side * 62, pt.y + ceilingH - 1.2, pt.z + pt.rz * side * 62);
          dummy.rotation.set(0, hdg, 0);
          dummy.scale.set(16.0, 4.6, 215);
          dummy.updateMatrix();
          beamMesh.setMatrixAt(bIdx++, dummy.matrix);
        }
      }

      // Coherent, continuous inverted European facade ribbons flush against the viaduct underside (LEFT + RIGHT + stepped center span)
      const ribbonSpecs =
        ring % 2 === 0 || sec === "inverted_city"
          ? [
              { lat: -62, bw: 56, bh: 15, bd: 15.5 },
              { lat: 0, bw: 44, bh: 11, bd: 14.5 },
              { lat: 62, bw: 56, bh: 16, bd: 15.5 },
            ]
          : [
              { lat: -64, bw: 58, bh: 17, bd: 16.0 },
              { lat: 64, bw: 58, bh: 17, bd: 16.0 },
            ];

      for (const spec of ribbonSpecs) {
        if (blkIdx >= BLOCK_COUNT) break;
        const bx = pt.x + pt.rx * spec.lat;
        const bz = pt.z + pt.rz * spec.lat;
        const by = pt.y + ceilingH - 2.2 - spec.bh * 0.5;
        dummy.position.set(bx, by, bz);
        dummy.rotation.set(0, hdg, Math.PI); // Inverted classical facade!
        dummy.scale.set(spec.bw, spec.bh, spec.bd);
        dummy.updateMatrix();
        cityBlockMesh.setMatrixAt(blkIdx++, dummy.matrix);

        // Structural concrete cornice/arch-rib buttresses anchoring each ribbon into the viaduct deck
        if (btIdx + 1 < BUTTRESS_COUNT) {
          for (const endSide of [-1, 1]) {
            const ex = bx + pt.rx * endSide * (spec.bw * 0.44);
            const ez = bz + pt.rz * endSide * (spec.bw * 0.44);
            dummy.position.set(ex, pt.y + ceilingH - 3.6, ez);
            dummy.rotation.set(0, hdg, 0);
            dummy.scale.set(4.2, 6.2, spec.bd + 2.8);
            dummy.updateMatrix();
            buttressMesh.setMatrixAt(btIdx++, dummy.matrix);
          }
        }
      }

      // Longitudinal side-avenue facade ribbons connecting consecutive rings into one unbroken folded city!
      if (ring % 2 === 0 && blkIdx + 1 < BLOCK_COUNT) {
        for (const side of [-1, 1]) {
          const sx = pt.x + pt.rx * side * 62;
          const sz = pt.z + pt.rz * side * 62;
          const sh = 13 + (ring % 3) * 2.5;
          dummy.position.set(sx, pt.y + ceilingH - 2.8 - sh * 0.5, sz);
          dummy.rotation.set(0, hdg, Math.PI);
          dummy.scale.set(13.5, sh, 84);
          dummy.updateMatrix();
          cityBlockMesh.setMatrixAt(blkIdx++, dummy.matrix);
        }
      }
    }

    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();
    while (bIdx < BEAM_COUNT) beamMesh.setMatrixAt(bIdx++, dummy.matrix);
    while (blkIdx < BLOCK_COUNT) cityBlockMesh.setMatrixAt(blkIdx++, dummy.matrix);
    while (btIdx < BUTTRESS_COUNT) buttressMesh.setMatrixAt(btIdx++, dummy.matrix);

    beamMesh.instanceMatrix.needsUpdate = true;
    cityBlockMesh.instanceMatrix.needsUpdate = true;
    buttressMesh.instanceMatrix.needsUpdate = true;
  };

  // 8. Obstacles & Diegetic Track Signals (InstancedMesh -> ultra-low DC!)
  // A) Log Kickers across the trail
  const kickers: FoldlineKicker[] = KICKER_POSITIONS.map((s) => ({
    s,
    width: 6.2,
    height: 0.72,
    impulseVy: 9.8,
  }));
  const logKickerMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.36, 0.40, 6.8, 10),
    kickerLogMat,
    kickers.length,
  );
  kickers.forEach((k, i) => {
    const pt = sampleAtS(k.s);
    dummy.position.set(pt.x, pt.y + 0.24, pt.z);
    dummy.rotation.set(0, Math.atan2(pt.tx, pt.tz), Math.PI / 2);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    logKickerMesh.setMatrixAt(i, dummy.matrix);
  });
  logKickerMesh.instanceMatrix.needsUpdate = true;
  group.add(logKickerMesh);

  // B) Trail Boulders to dodge left/right
  const BOULDER_COUNT = 26;
  const boulderMesh = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(0.85, 1),
    new THREE.MeshStandardMaterial({ color: 0x8e9296, roughness: 0.88, metalness: 0.04 }),
    BOULDER_COUNT,
  );
  for (let i = 0; i < BOULDER_COUNT; i++) {
    const sB = 220 + i * 245;
    const pt = sampleAtS(sB);
    const side = i % 2 === 0 ? -1 : 1;
    const lat = side * (1.8 + hash2(i, 4.1) * 1.4);
    dummy.position.set(pt.x + pt.rx * lat, pt.y + 0.42, pt.z + pt.rz * lat);
    dummy.rotation.set(i * 0.7, i * 1.1, i * 0.4);
    const sc = 0.75 + hash2(i, 8.8) * 0.55;
    dummy.scale.set(sc * 1.2, sc * 0.85, sc);
    dummy.updateMatrix();
    boulderMesh.setMatrixAt(i, dummy.matrix);
  }
  boulderMesh.instanceMatrix.needsUpdate = true;
  group.add(boulderMesh);

  // C) Glowing Orange Cliff-Edge Flags (lining the sheer left limestone cliff!)
  const FLAG_COUNT = 95;
  const flagPoleMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.035, 0.04, 1.9, 6),
    steelRailMat,
    FLAG_COUNT,
  );
  const flagClothMesh = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.82, 0.52),
    new THREE.MeshStandardMaterial({
      color: 0xff6210,
      emissive: 0xff4c08,
      emissiveIntensity: 0.42,
      roughness: 0.48,
      side: THREE.DoubleSide,
    }),
    FLAG_COUNT,
  );
  for (let i = 0; i < FLAG_COUNT; i++) {
    const sF = 55 + i * 72;
    const pt = sampleAtS(sF);
    const hdg = Math.atan2(pt.tx, pt.tz);
    const uEdge = -(TRAIL_HALF_W + 0.45);
    const fx = pt.x + pt.rx * uEdge;
    const fz = pt.z + pt.rz * uEdge;
    dummy.position.set(fx, pt.y + 0.9, fz);
    dummy.rotation.set(0, hdg, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    flagPoleMesh.setMatrixAt(i, dummy.matrix);

    dummy.position.set(fx - pt.rx * 0.38, pt.y + 1.56, fz - pt.rz * 0.38);
    dummy.rotation.set(0, hdg + Math.PI / 2, 0);
    dummy.updateMatrix();
    flagClothMesh.setMatrixAt(i, dummy.matrix);
  }
  flagPoleMesh.instanceMatrix.needsUpdate = true;
  flagClothMesh.instanceMatrix.needsUpdate = true;
  group.add(flagPoleMesh, flagClothMesh);

  // D) Yellow Diamond Arrow Signs before sharp turns!
  const signPostMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.06, 0.07, 2.5, 6),
    steelRailMat,
    SHARP_TURN_SIGNS.length,
  );
  const signFaceMesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1.15, 1.15, 0.08),
    new THREE.MeshStandardMaterial({ map: diamondTex, roughness: 0.42, metalness: 0.08 }),
    SHARP_TURN_SIGNS.length,
  );
  SHARP_TURN_SIGNS.forEach((sSign, i) => {
    const pt = sampleAtS(sSign);
    const hdg = Math.atan2(pt.tx, pt.tz);
    const side = i % 2 === 0 ? 1 : -1;
    const sx = pt.x + pt.rx * side * (TRAIL_HALF_W + 1.25);
    const sz = pt.z + pt.rz * side * (TRAIL_HALF_W + 1.25);
    dummy.position.set(sx, pt.y + 1.2, sz);
    dummy.rotation.set(0, hdg, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    signPostMesh.setMatrixAt(i, dummy.matrix);

    dummy.position.set(sx, pt.y + 2.4, sz);
    dummy.rotation.set(0, hdg + Math.PI, Math.PI / 4); // Rotated 45 deg = diamond!
    dummy.updateMatrix();
    signFaceMesh.setMatrixAt(i, dummy.matrix);
  });
  signPostMesh.instanceMatrix.needsUpdate = true;
  signFaceMesh.instanceMatrix.needsUpdate = true;
  group.add(signPostMesh, signFaceMesh);

  // 9. Real 3D Volumetric Alpine Spruces, Limestone Boulders, Wind-Swaying Grass Tufts, Sheep & Raptors!
  const grassUniforms = { uTime: { value: 0 }, uCar: { value: new THREE.Vector3() }, uWind: { value: 0.55 } };

  // A) Towering 3D Volumetric Alpine Spruce Trees (7.5-13.5 m tall, trunks + needle boughs, 2 Draw Calls!)
  const PINE_COUNT = 260;
  const pineGeo = buildVolumetricSpruceGeo(1.0, 0.52, [0.16, 0.34, 0.17], 6);
  const pineMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.0,
  });
  applyNeedleSprayMaterial(pineMat);
  const pineMesh = new THREE.InstancedMesh(pineGeo, pineMat, PINE_COUNT);
  pineMesh.frustumCulled = false;
  pineMesh.receiveShadow = true;

  const trunkGeo = new THREE.CylinderGeometry(0.032, 0.068, 0.42, 6);
  trunkGeo.translate(0, 0.21, 0);
  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0x4b3624,
    roughness: 0.92,
    metalness: 0.0,
  });
  const pineTrunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, PINE_COUNT);
  pineTrunkMesh.frustumCulled = false;

  for (let i = 0; i < PINE_COUNT; i++) {
    const sP = 52 + i * 26.5;
    const sec = sectionForS(sP);
    if (sec === "sky_bridge" || sec === "inverted_city") {
      dummy.scale.set(0, 0, 0);
      dummy.updateMatrix();
      pineMesh.setMatrixAt(i, dummy.matrix);
      pineTrunkMesh.setMatrixAt(i, dummy.matrix);
      continue;
    }
    const pt = sampleAtS(sP);
    const halfW = sec === "final_descent" ? 6.4 : TRAIL_HALF_W;
    // Place lush spruces prominently along the right alpine ridge crest & mid-slope (u = halfW + 3.2 .. +22 m)
    const u = halfW + 3.2 + hash2(i * 1.7, 5.1) * 16.5;
    const slopeY = u <= 8.2
      ? -0.1 + ((u - halfW) / Math.max(0.5, 8.2 - halfW)) * 2.9
      : u <= 20
        ? 2.8 + ((u - 8.2) / 11.8) * 6.0
        : 8.8 - ((u - 20) / 18) * 16.3;
    const h = 7.5 + hash2(i, 9.2) * 6.0;
    const w = h * (0.88 + hash2(i * 2.1, 4.3) * 0.24);
    dummy.position.set(pt.x + pt.rx * u, pt.y + slopeY - 0.6, pt.z + pt.rz * u);
    dummy.rotation.set(0, hash2(i, 2.3) * Math.PI * 2, 0);
    dummy.scale.set(w, h, w);
    dummy.updateMatrix();
    pineMesh.setMatrixAt(i, dummy.matrix);
    pineTrunkMesh.setMatrixAt(i, dummy.matrix);
    const tint = 0.82 + hash2(i * 3.1, 1.4) * 0.30;
    colTmp.setRGB(tint * 0.90, tint, tint * 0.88);
    pineMesh.setColorAt(i, colTmp);
  }
  pineMesh.instanceMatrix.needsUpdate = true;
  pineTrunkMesh.instanceMatrix.needsUpdate = true;
  if (pineMesh.instanceColor) pineMesh.instanceColor.needsUpdate = true;
  group.add(pineTrunkMesh, pineMesh);

  // B) Limestone Rock Outcrops along the left cliff lip & right grass bank (1 Draw Call)
  const ROCK_COUNT = 160;
  const rockGeo = buildOrganicRockClusterGeo(1.0);
  const rockMesh = new THREE.InstancedMesh(rockGeo, cliffMat, ROCK_COUNT);
  rockMesh.frustumCulled = false;
  for (let i = 0; i < ROCK_COUNT; i++) {
    const sR = 55 + i * 42;
    const sec = sectionForS(sR);
    if (sec === "sky_bridge" || sec === "inverted_city") {
      dummy.scale.set(0, 0, 0);
      dummy.updateMatrix();
      rockMesh.setMatrixAt(i, dummy.matrix);
      continue;
    }
    const pt = sampleAtS(sR);
    const leftSide = i % 2 === 0;
    const u = leftSide ? -(5.3 + hash2(i, 2.1) * 2.2) : (5.5 + hash2(i, 4.7) * 8.5);
    const ry = leftSide ? -1.4 : (u <= 8.2 ? ((u - 4.6) / 3.6) * 2.6 : 2.8 + ((u - 8.2) / 11.8) * 5.2);
    const sc = 0.75 + hash2(i * 2.9, 6.1) * 1.25;
    dummy.position.set(pt.x + pt.rx * u, pt.y + ry, pt.z + pt.rz * u);
    dummy.rotation.set(hash2(i, 1.1) * 0.5, hash2(i, 8.3) * Math.PI * 2, hash2(i, 3.7) * 0.4);
    dummy.scale.set(sc * 1.3, sc * 0.85, sc * 1.15);
    dummy.updateMatrix();
    rockMesh.setMatrixAt(i, dummy.matrix);
  }
  rockMesh.instanceMatrix.needsUpdate = true;
  group.add(rockMesh);

  // C) Instanced Wind-Swaying Alpine Grass Tufts lining both trail shoulders & right ridge (1 Draw Call, pooled around curS!)
  const GRASS_TUFTS = 640;
  const tuftGeo = createBranchedGrassTuftGeo();
  const tuftMat = createWindGrassMaterial(grassUniforms, 0xc8e498);
  const grassTuftMesh = new THREE.InstancedMesh(tuftGeo, tuftMat, GRASS_TUFTS);
  grassTuftMesh.frustumCulled = false;
  group.add(grassTuftMesh);

  let lastGrassAnchor = -999;
  const updateGrassTufts = (curS: number) => {
    const anchor = Math.floor(curS / 80);
    if (anchor === lastGrassAnchor) return;
    lastGrassAnchor = anchor;
    const baseS = Math.max(0, anchor * 80 - 60);
    let idx = 0;
    for (let i = 0; i < GRASS_TUFTS; i++) {
      const sG = baseS + (i / GRASS_TUFTS) * 320;
      if (sG > STAGE_LEN) {
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        grassTuftMesh.setMatrixAt(idx++, dummy.matrix);
        continue;
      }
      const sec = sectionForS(sG);
      if (sec === "sky_bridge" || sec === "inverted_city") {
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        grassTuftMesh.setMatrixAt(idx++, dummy.matrix);
        continue;
      }
      const pt = sampleAtS(sG);
      const isLeft = i % 5 === 0;
      const halfW = sec === "final_descent" ? 6.4 : TRAIL_HALF_W;
      const u = isLeft
        ? -(halfW + 0.15 + hash2(i, 1.9) * 1.1)
        : (halfW + 0.15 + hash2(i, 3.7) * 13.5);
      const gy = isLeft
        ? -0.25 - (Math.abs(u) - halfW) * 0.85
        : u <= 8.2
          ? -0.1 + ((u - halfW) / Math.max(0.5, 8.2 - halfW)) * 2.9
          : 2.8 + ((u - 8.2) / 11.8) * 6.0;
      const sc = 0.85 + hash2(i * 2.3, 7.1) * 0.95;
      dummy.position.set(pt.x + pt.rx * u, pt.y + gy, pt.z + pt.rz * u);
      dummy.rotation.set(0, hash2(i, 5.5) * Math.PI * 2, isLeft ? 0.12 : -0.22);
      dummy.scale.set(sc * 1.25, sc * 1.15, sc * 1.25);
      dummy.updateMatrix();
      grassTuftMesh.setMatrixAt(idx++, dummy.matrix);
    }
    grassTuftMesh.instanceMatrix.needsUpdate = true;
  };

  // D) Grazing White Sheep perched on the grassy right slope beside the trail (frustumCulled = false!)
  const SHEEP_COUNT = 52;
  const sheepBodyMesh = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.55, 8, 7),
    new THREE.MeshStandardMaterial({ color: 0xf4f2ea, roughness: 0.92, metalness: 0.0 }),
    SHEEP_COUNT,
  );
  const sheepHeadMesh = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.24, 7, 6),
    new THREE.MeshStandardMaterial({ color: 0x262422, roughness: 0.85 }),
    SHEEP_COUNT,
  );
  sheepBodyMesh.frustumCulled = false;
  sheepHeadMesh.frustumCulled = false;
  for (let i = 0; i < SHEEP_COUNT; i++) {
    const sSh = 75 + i * 125;
    const sec = sectionForS(sSh);
    if (sec === "sky_bridge" || sec === "inverted_city") {
      dummy.scale.set(0, 0, 0);
      dummy.updateMatrix();
      sheepBodyMesh.setMatrixAt(i, dummy.matrix);
      sheepHeadMesh.setMatrixAt(i, dummy.matrix);
      continue;
    }
    const pt = sampleAtS(sSh);
    const u = 5.8 + hash2(i * 2.1, 3.3) * 7.5;
    const dropY = u <= 8.2 ? ((u - 4.6) / 3.6) * 2.8 : 2.8 + ((u - 8.2) / 11.8) * 5.8;
    const yaw = hash2(i, 7.1) * Math.PI * 2;
    const sx = pt.x + pt.rx * u;
    const sy = pt.y + dropY + 0.45;
    const sz = pt.z + pt.rz * u;
    dummy.position.set(sx, sy, sz);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(1.15, 0.85, 1.45);
    dummy.updateMatrix();
    sheepBodyMesh.setMatrixAt(i, dummy.matrix);

    dummy.position.set(sx + Math.sin(yaw) * 0.72, sy + 0.16, sz + Math.cos(yaw) * 0.72);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    sheepHeadMesh.setMatrixAt(i, dummy.matrix);
  }
  sheepBodyMesh.instanceMatrix.needsUpdate = true;
  sheepHeadMesh.instanceMatrix.needsUpdate = true;
  group.add(sheepBodyMesh, sheepHeadMesh);

  // E) Circling Raptors overhead
  const RAPTOR_COUNT = 12;
  const raptorGeo = new THREE.ConeGeometry(0.95, 2.2, 3);
  raptorGeo.rotateX(Math.PI / 2);
  raptorGeo.scale(2.4, 0.12, 0.75);
  const raptorMesh = new THREE.InstancedMesh(
    raptorGeo,
    new THREE.MeshStandardMaterial({ color: 0x26221e, roughness: 0.7 }),
    RAPTOR_COUNT,
  );
  raptorMesh.frustumCulled = false;
  group.add(raptorMesh);

  // 10. Pace-Rider riding ahead of the player on the ideal racing line!
  const paceRider = buildPaceRiderMesh();
  group.add(paceRider);

  // Fast spatial lookup with moving hint index
  let lastHintIdx = 0;
  const nearestSample = (x: number, z: number): { d: number; idx: number } => {
    let bestIdx = lastHintIdx;
    let bestD2 = Infinity;
    const lo = Math.max(0, lastHintIdx - 40);
    const hi = Math.min(samples.length - 1, lastHintIdx + 40);
    for (let i = lo; i <= hi; i++) {
      const dx = x - samples[i].x;
      const dz = z - samples[i].z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; bestIdx = i; }
    }
    if (bestD2 > 1400) {
      for (let i = 0; i < samples.length; i += 2) {
        const dx = x - samples[i].x;
        const dz = z - samples[i].z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) { bestD2 = d2; bestIdx = i; }
      }
      const rLo = Math.max(0, bestIdx - 3);
      const rHi = Math.min(samples.length - 1, bestIdx + 3);
      for (let i = rLo; i <= rHi; i++) {
        const dx = x - samples[i].x;
        const dz = z - samples[i].z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) { bestD2 = d2; bestIdx = i; }
      }
    }
    lastHintIdx = bestIdx;
    return { d: Math.sqrt(bestD2), idx: bestIdx };
  };

  const heightAt = (x: number, z: number): number => {
    const { idx } = nearestSample(x, z);
    const p = samples[idx];
    const bank = bankForS(p.s);
    const lat = (x - p.x) * p.rx + (z - p.z) * p.rz;
    const halfW = sectionForS(p.s) === "final_descent" ? 6.4 : TRAIL_HALF_W;
    const clampedLat = THREE.MathUtils.clamp(lat, -halfW, halfW);
    return p.y + clampedLat * Math.sin(bank);
  };

  const surfaceAt = (x: number, z: number): "asphalt" | "cobble" | "grass" => {
    const { d, idx } = nearestSample(x, z);
    const sec = sectionForS(samples[idx].s);
    if (sec === "inverted_city" || sec === "sky_bridge" || sec === "final_descent") return "asphalt";
    if (d <= TRAIL_HALF_W + 0.5) return "cobble"; // dusty dirt/gravel feedback
    return "grass";
  };

  const progressAt = (x: number, z: number): number => {
    const { idx } = nearestSample(x, z);
    return samples[idx].s;
  };

  const kickerImpulseAt = (x: number, z: number): number => {
    const { d, idx } = nearestSample(x, z);
    if (d > TRAIL_HALF_W + 0.5) return 0;
    const curS = samples[idx].s;
    for (const k of kickers) {
      if (Math.abs(curS - k.s) < 6.5) return k.impulseVy;
    }
    return 0;
  };

  const setStartLightState = (state: StartLightState) => {
    for (let i = 0; i < startLightMats.length; i++) {
      const lm = startLightMats[i];
      if (state === "go") { lm.emissive.setHex(0x28ff66); lm.emissiveIntensity = 0.85; }
      else if (state === "red3" && i === 0) { lm.emissive.setHex(0xff2818); lm.emissiveIntensity = 0.85; }
      else if (state === "red2" && i <= 1) { lm.emissive.setHex(0xff2818); lm.emissiveIntensity = 0.85; }
      else if (state === "red1") { lm.emissive.setHex(0xff2818); lm.emissiveIntensity = 0.85; }
      else { lm.emissiveIntensity = 0.0; }
    }
  };

  let animTime = 0;
  const updateChunksForPos = (carPos: THREE.Vector3) => {
    const { idx } = nearestSample(carPos.x, carPos.z);
    const curS = samples[idx].s;
    const curChunk = Math.floor(curS / CHUNK_LEN);
    for (let c = 0; c < chunkGroups.length; c++) {
      chunkGroups[c].visible = Math.abs(c - curChunk) <= 3;
    }
    startArchGroup.visible = curS < 700;
    bellTowerGroup.visible = Math.abs(curS - 2750) < 950;
    finishGroup.visible = curS > 5900;
    updateInceptionGrid(curS);
    updateGrassTufts(curS);

    // Position Pace-Rider ~22 m ahead on the ideal downhill racing line, catching air over kickers!
    const paceS = Math.min(STAGE_LEN - 15, curS + 22 + Math.sin(animTime * 0.9) * 3.5);
    const pPt = sampleAtS(paceS);
    const pNext = sampleAtS(Math.min(STAGE_LEN, paceS + 15));
    const pHdg = Math.atan2(pPt.tx, pPt.tz);
    const nextHdg = Math.atan2(pNext.tx, pNext.tz);
    let dHdg = nextHdg - pHdg;
    dHdg = Math.atan2(Math.sin(dHdg), Math.cos(dHdg));
    // Air hop when Pace-Rider crosses a log kicker
    let hopY = 0;
    for (const k of kickers) {
      const distK = paceS - k.s;
      if (distK > 0 && distK < 22) {
        hopY = Math.sin((distK / 22) * Math.PI) * 2.4;
      }
    }
    const idealLat = Math.sin(paceS * 0.012) * 1.1;
    paceRider.position.set(pPt.x + pPt.rx * idealLat, pPt.y + hopY, pPt.z + pPt.rz * idealLat);
    paceRider.rotation.set(0.11, pHdg, THREE.MathUtils.clamp(-dHdg * 2.6, -0.45, 0.45));
  };

  const wetUniforms = { uWetness: { value: 0.14 } };
  // grassUniforms already initialized in Section 9 for wind-swaying roadside tufts
  const lampHeadMaterial = new THREE.MeshStandardMaterial({ color: 0xffe8b8, emissive: 0xffd27a, emissiveIntensity: 0.35 });
  const lampGlows = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.1, 0.1), new THREE.MeshBasicMaterial({ visible: false }), 1);
  lampGlows.visible = false;

  const sMid = sampleAtS(2700);
  const sFinApproach = sampleAtS(6600);
  updateChunksForPos(new THREE.Vector3(s0.x, s0.y, s0.z));

  return {
    group,
    road: samples,
    roadLength: STAGE_LEN,
    stageLengthMeters: STAGE_LEN,
    stageTitle: "Foldline Ridge · 7.0 km (Nur 2-Rad)",
    isTwoWheelOnly: true,
    foldlineMeta: {
      lengthMeters: STAGE_LEN,
      continuousDownhill,
      maxDyDs,
      minDyDs,
      startElevation: startY,
      finishElevation: finishY,
      kickerCount: kickers.length,
    },
    sectionAtS: sectionForS,
    kickerImpulseAt,
    bankAngleAtS: bankForS,
    updateStream: updateChunksForPos,
    heightAt,
    roadDistance: nearestSample,
    surfaceAt,
    progressAt,
    setStartLightState,
    spawn: {
      landstrasse: new THREE.Vector3(s0.x, s0.y, s0.z),
      doerfli: new THREE.Vector3(sMid.x, sMid.y, sMid.z),
      aussicht: new THREE.Vector3(sFinApproach.x, sFinApproach.y, sFinApproach.z),
      heading: {
        landstrasse: Math.atan2(s0.tx, s0.tz),
        doerfli: Math.atan2(sMid.tx, sMid.tz),
        aussicht: Math.atan2(sFinApproach.tx, sFinApproach.tz),
      },
    },
    villageCenter: new THREE.Vector3(sMid.x, sMid.y, sMid.z),
    lampPositions: [],
    wetUniforms,
    windowGlowMaterials: [],
    lampHeadMaterial,
    lampGlows,
    grassUniforms,
    update: (dt: number, carPos: THREE.Vector3) => {
      animTime += dt;
      sky.update(dt, carPos);
      grassUniforms.uTime.value = animTime;
      grassUniforms.uCar.value.copy(carPos);
      riverWater.update(dt);
      // Keep distant valley & river far below the rider for the dramatic double-horizon look
      valleyGroup.position.set(carPos.x, carPos.y - 260, carPos.z);

      // Animate circling raptors overhead
      for (let i = 0; i < RAPTOR_COUNT; i++) {
        const ang = animTime * (0.32 + (i % 3) * 0.08) + i * 1.4;
        const rad = 28 + (i % 4) * 14;
        dummy.position.set(
          carPos.x + Math.cos(ang) * rad,
          carPos.y + 24 + (i % 3) * 7 + Math.sin(animTime * 1.2 + i) * 1.5,
          carPos.z + Math.sin(ang) * rad,
        );
        dummy.rotation.set(0, -ang, 0.18);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        raptorMesh.setMatrixAt(i, dummy.matrix);
      }
      raptorMesh.instanceMatrix.needsUpdate = true;

      updateChunksForPos(carPos);
      // LKR-104: weisse Glitzer-/Bokeh-Atmosphaeren-Motes auf dem Schotter nur auf Foldline Ridge ausblenden
      const moteScene = group.parent;
      if (moteScene) {
        const motes = moteScene.getObjectByName("AtmosphereMotes");
        if (motes && motes.visible) motes.visible = false;
      }
    },
    stats: { chunks: CHUNK_COUNT, lengthMeters: STAGE_LEN },
  };
}
