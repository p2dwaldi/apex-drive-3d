import { createFelixSkyDome } from "./felixSky";
import * as THREE from "three";
import { buildVolumetricSpruceGeo, buildOrganicRockClusterGeo, applyNeedleSprayMaterial } from "./volumetricFoliage";
import { createLiquidWaterMaterial } from "./waterShader";
import { enhanceMicroRelief } from "./microRelief";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { LoadedAssets, hash2 } from "./assets";
import { RoadSample, WorldRefs } from "./swissWorld";
import { StartLightState } from "./stageRaceManager";

export interface StageWorldRefs extends WorldRefs {
  stageLengthMeters: number;
  stageTitle: string;
  progressAt: (x: number, z: number) => number;
  setStartLightState: (state: StartLightState) => void;
  dispose?: () => void;
}

const STAGE_LEN = 8000;
const ROAD_HALF_W = 5.4;
const SAMPLE_STEP = 10; // 801 samples along 8000 m
const CHUNK_LEN = 200; // 40 streamed chunks

function buildNordicSkyDome(): { mesh: THREE.Mesh; geo: THREE.BufferGeometry; mat: THREE.ShaderMaterial } {
  const geo = new THREE.SphereGeometry(520, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0.62, 0.34, 0.70).normalize() },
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
        vec3 zenith = vec3(0.11, 0.22, 0.42);
        vec3 midSky = vec3(0.38, 0.50, 0.66);
        vec3 horizon = vec3(0.92, 0.68, 0.46);
        vec3 col = mix(horizon, midSky, smoothstep(0.0, 0.26, h));
        col = mix(col, zenith, smoothstep(0.20, 0.86, h));
        float sunCos = max(dot(d, uSunDir), 0.0);
        col += vec3(0.98, 0.76, 0.48) * pow(sunCos, 9.0) * 0.34;
        col += vec3(1.0, 0.94, 0.82) * pow(sunCos, 180.0) * 0.85;
        col += (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, geo, mat };
}

function makeAsphaltTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 512;
  const g = c.getContext("2d")!;
  g.fillStyle = "#2b2f36";
  g.fillRect(0, 0, 256, 512);
  // Subtle aggregate grain + tire wear tracks
  for (let i = 0; i < 4200; i++) {
    const x = (i * 73) % 256;
    const y = (i * 197) % 512;
    const v = 36 + ((i * 29) % 26);
    g.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    g.fillRect(x, y, 2, 2);
  }
  g.fillStyle = "rgba(18,20,24,0.28)";
  g.fillRect(46, 0, 42, 512);
  g.fillRect(168, 0, 42, 512);
  // Crisp Nordic white edge lines
  g.fillStyle = "#dde4ee";
  g.fillRect(12, 0, 6, 512);
  g.fillRect(238, 0, 6, 512);
  // Amber Nordic center dashed line
  g.fillStyle = "#eab64d";
  for (let y = 16; y < 512; y += 96) {
    g.fillRect(125, y, 6, 48);
  }
  const map = new THREE.CanvasTexture(c);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const bc = document.createElement("canvas");
  bc.width = 256; bc.height = 256;
  const bg = bc.getContext("2d")!;
  bg.fillStyle = "#808080";
  bg.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 5000; i++) {
    const x = (i * 89) % 256;
    const y = (i * 151) % 256;
    const v = 96 + ((i * 37) % 64);
    bg.fillStyle = `rgb(${v},${v},${v})`;
    bg.fillRect(x, y, 2, 2);
  }
  const bump = new THREE.CanvasTexture(bc);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  return { map, bump };
}

function makeFinishBannerTexture(label: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 96;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#121822";
  ctx.fillRect(0, 0, 512, 96);
  const sq = 24;
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 5; col++) {
      ctx.fillStyle = (row + col) % 2 === 0 ? "#eef2f7" : "#161b24";
      ctx.fillRect(col * sq, row * sq, sq, sq);
      ctx.fillRect(512 - (col + 1) * sq, row * sq, sq, sq);
    }
  }
  ctx.fillStyle = "#ffd684";
  ctx.font = "700 34px Arial";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, 256, 48);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Build handcrafted 8.0 km open spline transitioning cleanly through 4 Nordic scenic acts */
function buildNordkappSpline(): RoadSample[] {
  const N = Math.floor(STAGE_LEN / SAMPLE_STEP);
  const samples: RoadSample[] = [];
  let x = 0;
  let z = 0;
  let heading = 0; // +Z initially so player drives forward along the coastal fjord toward the first steel arch bridge!

  for (let i = 0; i <= N; i++) {
    const s = i * SAMPLE_STEP;
    const t = s / STAGE_LEN; // 0..1

    // Smooth steering curvature profile across the 4 scenic acts:
    // Act 1 (0..2km): Straight harbor launch -> Bridge 1 at 120m -> gentle coastal sweepers -> Bridge 2 at 1250m
    // Act 2 (2..4km): Scenic cliffside switchbacks (pine & birch slopes)
    // Act 3 (4..6km): High alpine granite pass & broad mountain bends
    // Act 4 (6..8km): Fast panoramic downhill sweepers to the Nordic Lighthouse & Finish
    let kappa = 0;
    if (s < 220) {
      kappa = 0.0; // Dead-straight launch over the iconic first Fjord Bridge!
    } else if (s < 2000) {
      kappa = 0.0022 * Math.sin((s - 220) * 0.0042) * Math.min(1, (s - 220) / 140);
      if (Math.abs(s - 1250) < 90) kappa *= 0.15; // Straighten across 2nd bridge
    } else if (s < 4000) {
      kappa = 0.0052 * Math.sin((s - 2000) * 0.0072) + 0.0018 * Math.cos((s - 2000) * 0.0031);
    } else if (s < 6000) {
      kappa = 0.0034 * Math.sin((s - 4000) * 0.0048) - 0.0014 * Math.sin((s - 4000) * 0.0021);
    } else {
      kappa = 0.0026 * Math.sin((s - 6000) * 0.0036) * Math.max(0.05, 1 - Math.max(0, s - 7750) / 250);
    }

    // Smooth elevation profile with DEAD-FLAT bridge decks at s in [55..185] and [1185..1315]
    let y = 6.0;
    if (s <= 210) {
      y = 6.0;
    } else if (t < 0.25) {
      const u = (s - 210) / (2000 - 210);
      y = 6.0 + 7.6 * u * u;
      if (Math.abs(s - 1250) < 65) y = 8.6;
    } else if (t < 0.50) {
      const u = (t - 0.25) / 0.25;
      y = 13.6 + 34.0 * (0.5 - 0.5 * Math.cos(Math.PI * u)) + 2.5 * Math.sin(u * Math.PI * 3);
    } else if (t < 0.75) {
      const u = (t - 0.50) / 0.25;
      y = 47.6 + 24.0 * Math.sin(Math.PI * u) + 3.5 * Math.sin(u * Math.PI * 4);
    } else {
      const u = (t - 0.75) / 0.25;
      y = 47.6 * (1 - (0.5 - 0.5 * Math.cos(Math.PI * u))) + 8.0 * (0.5 - 0.5 * Math.cos(Math.PI * u));
    }

    const tx = Math.sin(heading);
    const tz = Math.cos(heading);
    samples.push({
      x,
      z,
      tx,
      tz,
      nx: -tz,
      nz: tx,
      y,
      s,
      curv: kappa,
    });

    heading += kappa * SAMPLE_STEP;
    x += Math.sin(heading) * SAMPLE_STEP;
    z += Math.cos(heading) * SAMPLE_STEP;
  }

  // Smooth elevation slightly so crests & dips feel buttery at 240+ km/h
  for (let pass = 0; pass < 6; pass++) {
    const ys = samples.map((q) => q.y);
    for (let i = 1; i < samples.length - 1; i++) {
      samples[i].y = (ys[i - 1] + 2 * ys[i] + ys[i + 1]) * 0.25;
    }
  }
  return samples;
}

export function buildStageNordkappFjord(_assets: LoadedAssets): StageWorldRefs {
  const group = new THREE.Group();
  group.name = "Stage_Nordkapp_Fjord";

  const base = import.meta.env.BASE_URL || "/";
  const samples = buildNordkappSpline();

  // Felix-Yang Physical Atmospheric Sky Dome (Nordic Cobalt -> Golden-Peach Horizon + Volumetric Clouds, 1 DC)
  const sky = createFelixSkyDome({
    radius: 560,
    sunDir: new THREE.Vector3(0.68, 0.25, 0.68).normalize(),
    zenithColor: 0x102854,
    midSkyColor: 0x3c6496,
    horizonColor: 0xe8b68c,
    cloudWarmColor: 0xffe4c4,
    cloudShadowColor: 0x586b86,
    cloudCoverage: 0.55,
  });
  group.add(sky.mesh);

  // Shimmering Fjord Water Plane (follows car X/Z so fjord ocean stretches to horizon at 1 Draw Call!)
  const waterGeo = new THREE.PlaneGeometry(1400, 1400, 1, 1);
  waterGeo.rotateX(-Math.PI * 0.5);
  const waterBumpCanvas = document.createElement("canvas");
  waterBumpCanvas.width = 256;
  waterBumpCanvas.height = 256;
  const wbg = waterBumpCanvas.getContext("2d")!;
  wbg.fillStyle = "#808080";
  wbg.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1800; i++) {
    const x = (i * 47) % 256;
    const y = (i * 91) % 256;
    wbg.strokeStyle = i % 2 === 0 ? "rgba(210,220,230,0.35)" : "rgba(40,55,70,0.35)";
    wbg.beginPath();
    wbg.moveTo(x, y);
    wbg.lineTo(x + 18, y + 3);
    wbg.stroke();
  }
  const waterBump = new THREE.CanvasTexture(waterBumpCanvas);
  waterBump.wrapS = waterBump.wrapT = THREE.RepeatWrapping;
  waterBump.repeat.set(18, 18);
  const waterMapCanvas = document.createElement("canvas");
  waterMapCanvas.width = 256;
  waterMapCanvas.height = 256;
  const wmg = waterMapCanvas.getContext("2d")!;
  wmg.fillStyle = "#1d6d7c";
  wmg.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1400; i++) {
    const x = (i * 37) % 256;
    const y = (i * 83) % 256;
    wmg.strokeStyle = i % 3 === 0 ? "rgba(120,190,196,0.45)" : "rgba(10,52,64,0.40)";
    wmg.beginPath();
    wmg.moveTo(x, y);
    wmg.quadraticCurveTo(x + 10, y + 4, x + 26, y + 1);
    wmg.stroke();
  }
  const waterMap = new THREE.CanvasTexture(waterMapCanvas);
  waterMap.wrapS = waterMap.wrapT = THREE.RepeatWrapping;
  waterMap.repeat.set(22, 22);
  waterMap.colorSpace = THREE.SRGBColorSpace;
  const fjordWater = createLiquidWaterMaterial({
    deepColor: 0x072a38,
    shallowColor: 0x1d5d6c,
    sunSpecColor: 0x4a5c68,
    horizonColor: 0x4a6576,
    skyZenithColor: 0x24466c,
    repeat: 28,
    waveSpeed: 0.042,
    roughness: 0.72,
    metalness: 0.0,
    bumpScale: 0.28,
  });
  void waterMap;
  const waterMat = fjordWater.material;
  waterMat.envMapIntensity = 0.25;
  waterMat.color.setHex(0x6f8f9a); // dunklere Basis, damit die Fjord-Flaeche nicht Richtung Weiss kippt // ADAS-232: Wasser-Glare daempfen, kein #ffffff-Ausbrennen
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.y = -1.6;
  waterMesh.receiveShadow = true;
  group.add(waterMesh);

  // Road & Shoulder Materials
  const asphaltTex = makeAsphaltTextures();
  const roadMat = new THREE.MeshStandardMaterial({
    map: asphaltTex.map,
    bumpMap: asphaltTex.bump,
    bumpScale: 0.048,
    roughness: 0.86,
    metalness: 0.02,
    envMapIntensity: 0.32,
    side: THREE.DoubleSide,
  });
  enhanceMicroRelief(roadMat, "asphalt", 18, 18, 0.048);

  const rockCanvas = document.createElement("canvas");
  rockCanvas.width = 256;
  rockCanvas.height = 256;
  const rg = rockCanvas.getContext("2d")!;
  rg.fillStyle = "#3a4048";
  rg.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 7) {
    rg.fillStyle = y % 14 === 0 ? "rgba(22,26,32,0.45)" : "rgba(78,86,96,0.28)";
    rg.fillRect(0, y, 256, 3);
  }
  for (let i = 0; i < 900; i++) {
    const x = (i * 53) % 256;
    const y = (i * 97) % 256;
    rg.fillStyle = i % 5 === 0 ? "rgba(214,222,230,0.55)" : "rgba(28,32,38,0.35)";
    rg.fillRect(x, y, 3, 2);
  }
  const rockTex = new THREE.CanvasTexture(rockCanvas);
  rockTex.wrapS = rockTex.wrapT = THREE.RepeatWrapping;
  rockTex.colorSpace = THREE.SRGBColorSpace;
  rockTex.repeat.set(6, 6);
  const terrainMat = new THREE.MeshStandardMaterial({
    map: rockTex,
    bumpMap: rockTex,
    bumpScale: 0.18,
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  terrainMat.color.setHex(0x6a727c);
  enhanceMicroRelief(terrainMat, "rock", 14, 14, 0.28);

  // LKR-107: Poly Haven CC0 cliff_side PBR auf der rechten glatten Steilwand (Fels-Relief statt Plastik-Grau).
  // Terrain-UVs sind bereits welt-skaliert (u = Querversatz * 0.08, v = Strecke * 0.04); die Wand nutzt
  // Strecke + Welthoehe, damit die Textur an der steilen Flanke nicht senkrecht verschmiert.
  if (typeof window !== "undefined") {
    const wallLoader = new THREE.TextureLoader();
    const wallBase = (import.meta.env.BASE_URL || "/") + "textures/";
    const mkWallTex = (file: string, srgb: boolean) => {
      const t = wallLoader.load(wallBase + file);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.anisotropy = 8;
      return t;
    };
    const wallDiff = mkWallTex("swiss_cliff_diff.jpg", true);
    const wallNor = mkWallTex("swiss_cliff_nor.jpg", false);
    const wallArm = mkWallTex("swiss_cliff_arm.jpg", false);
    terrainMat.onBeforeCompile = (shader) => {
      shader.uniforms.uWallDiff = { value: wallDiff };
      shader.uniforms.uWallNor = { value: wallNor };
      shader.uniforms.uWallArm = { value: wallArm };
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vWallWorld;\nvarying vec2 vWallUv;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWallWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\nvWallUv = uv;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform sampler2D uWallDiff;\nuniform sampler2D uWallNor;\nuniform sampler2D uWallArm;\nvarying vec3 vWallWorld;\nvarying vec2 vWallUv;\nfloat gWallMask = 0.0;\nvec2 gWallUv = vec2( 0.0 );\nvec3 gWallCol = vec3( 0.0 );")
        .replace("#include <map_fragment>", "#include <map_fragment>\n" + [
          "        {",
          "          float wallOff = vWallUv.x / 0.08;",
          "          gWallMask = smoothstep( 0.4, 2.2, wallOff );",
          "          gWallUv = vec2( vWallUv.y * 2.2, vWallWorld.y * 0.085 );",
          "          if ( gWallMask > 0.001 ) {",
          "            vec3 wGeoN = normalize( cross( dFdx( vWallWorld ), dFdy( vWallWorld ) ) );",
          "            vec3 wBlend = pow( abs( wGeoN ), vec3( 3.0 ) );",
          "            wBlend /= max( dot( wBlend, vec3( 1.0 ) ), 1e-4 );",
          "            vec3 wallCol = texture2D( uWallDiff, vWallWorld.zy * 0.145 ).rgb * wBlend.x",
          "                        + texture2D( uWallDiff, vWallWorld.xz * 0.145 ).rgb * wBlend.y",
          "                        + texture2D( uWallDiff, vWallWorld.xy * 0.145 ).rgb * wBlend.z;",
          "            wallCol = pow( wallCol, vec3( 0.86 ) ) * 1.12;",
          "            gWallCol = wallCol;",
          "          }",
          "        }"].join("\n"))
        .replace("#include <color_fragment>", "#include <color_fragment>\n        diffuseColor.rgb = mix( diffuseColor.rgb, gWallCol, gWallMask );")
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n        roughnessFactor = mix( roughnessFactor, 0.90 * clamp( texture2D( uWallArm, gWallUv ).g * 1.15, 0.75, 1.0 ), gWallMask );")
        .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n" + [
          "        if ( gWallMask > 0.001 ) {",
          "          vec3 wallN = texture2D( uWallNor, gWallUv ).xyz * 2.0 - 1.0;",
          "          wallN.xy *= 1.2;",
          "          vec3 wDp1 = dFdx( - vViewPosition );",
          "          vec3 wDp2 = dFdy( - vViewPosition );",
          "          vec2 wDuv1 = dFdx( gWallUv );",
          "          vec2 wDuv2 = dFdy( gWallUv );",
          "          vec3 wDp2perp = cross( wDp2, normal );",
          "          vec3 wDp1perp = cross( normal, wDp1 );",
          "          vec3 wT = wDp2perp * wDuv1.x + wDp1perp * wDuv2.x;",
          "          vec3 wB = wDp2perp * wDuv1.y + wDp1perp * wDuv2.y;",
          "          float wInv = inversesqrt( max( max( dot( wT, wT ), dot( wB, wB ) ), 1e-8 ) );",
          "          normal = normalize( mix( normal, normalize( mat3( wT * wInv, wB * wInv, normal ) * wallN ), gWallMask ) );",
          "        }"].join("\n"));
    };
    terrainMat.customProgramCacheKey = () => "nordkapp_right_cliff_pbr_v107";
  }

  const guardMat = new THREE.MeshStandardMaterial({
    color: 0xcbd2da,
    roughness: 0.45,
    metalness: 0.72,
  });

  // Layered non-cone foliage materials (deep Nordic pine + golden autumn birch + granite rock)
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b3828, roughness: 0.92 });
  const pineMat = new THREE.MeshStandardMaterial({ color: 0xd8eadc, vertexColors: true, roughness: 0.86 });
  const birchMat = new THREE.MeshStandardMaterial({ color: 0xe8c45a, vertexColors: true, roughness: 0.82 });
  applyNeedleSprayMaterial(pineMat);
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0xb7c0c8,
    map: rockTex,
    bumpMap: rockTex,
    bumpScale: 0.26,
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.04,
    emissive: new THREE.Color(0x6d7c8c),
    emissiveIntensity: 0.18,
  });
  if (typeof window !== "undefined") {
    const cliffLoader = new THREE.TextureLoader();
    const cliffDiff = cliffLoader.load((import.meta.env.BASE_URL || "/") + "textures/swiss_cliff_diff.jpg");
    cliffDiff.colorSpace = THREE.SRGBColorSpace;
    cliffDiff.wrapS = cliffDiff.wrapT = THREE.RepeatWrapping;
    cliffDiff.repeat.set(2, 2);
    const cliffNor = cliffLoader.load((import.meta.env.BASE_URL || "/") + "textures/swiss_cliff_nor.jpg");
    cliffNor.wrapS = cliffNor.wrapT = THREE.RepeatWrapping;
    cliffNor.repeat.set(2, 2);
    rockMat.map = cliffDiff;
    rockMat.normalMap = cliffNor;
    rockMat.normalScale = new THREE.Vector2(0.65, 0.65);
    rockMat.needsUpdate = true;
  }

  // Volumetric 3D multi-tier Nordic conifers & fractured granite boulder clusters (ZERO raw icosahedron/dodecahedron!)
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.30, 3.6, 5);
  trunkGeo.translate(0, 1.8, 0);
  const foliageGeo = buildVolumetricSpruceGeo(6.4, 2.05, [0.22, 0.40, 0.26], 4);
  const rockGeo = buildOrganicRockClusterGeo(1.0, [0.58, 0.61, 0.66], false);

  // Build 40 streamed chunks (each 200 m = 20 samples)
  const CHUNK_COUNT = Math.ceil(STAGE_LEN / CHUNK_LEN);
  const chunkGroups: THREE.Group[] = [];
  const tmpM4 = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const tmpP = new THREE.Vector3();
  const tmpS = new THREE.Vector3();
  const tmpE = new THREE.Euler();

  for (let c = 0; c < CHUNK_COUNT; c++) {
    const cg = new THREE.Group();
    cg.name = `NordkappChunk_${c}`;
    const iStart = Math.max(0, c * Math.floor(CHUNK_LEN / SAMPLE_STEP));
    const iEnd = Math.min(samples.length - 1, (c + 1) * Math.floor(CHUNK_LEN / SAMPLE_STEP));
    const segs = iEnd - iStart;
    if (segs <= 0) {
      chunkGroups.push(cg);
      continue;
    }

    // 1. Road Ribbon Geometry
    const rPos = new Float32Array((segs + 1) * 2 * 3);
    const rNorm = new Float32Array((segs + 1) * 2 * 3);
    const rUv = new Float32Array((segs + 1) * 2 * 2);
    const rIdx: number[] = [];

    // 2. Sculpted Fjord Cliff & Snow-Ridge Terrain Strip (Left & Right shoulders extending +/-95m)
    const offsets = [-95, -55, -24, -ROAD_HALF_W - 1.2, -ROAD_HALF_W, ROAD_HALF_W, ROAD_HALF_W + 1.2, 24, 55, 95];
    const cols = offsets.length;
    const tPos = new Float32Array((segs + 1) * cols * 3);
    const tCol = new Float32Array((segs + 1) * cols * 3);
    const tUv = new Float32Array((segs + 1) * cols * 2);
    const tIdx: number[] = [];

    for (let k = 0; k <= segs; k++) {
      const sp = samples[iStart + k];
      const frac = sp.s / STAGE_LEN;
      const onBridge = Math.abs(sp.s - 120) < 48 || Math.abs(sp.s - 1250) < 48;

      // Road vertices
      const lx = sp.x - sp.nx * ROAD_HALF_W;
      const lz = sp.z - sp.nz * ROAD_HALF_W;
      const rx = sp.x + sp.nx * ROAD_HALF_W;
      const rz = sp.z + sp.nz * ROAD_HALF_W;
      rPos.set([lx, sp.y + 0.02, lz, rx, sp.y + 0.02, rz], k * 6);
      rNorm.set([0, 1, 0, 0, 1, 0], k * 6);
      rUv.set([0, sp.s / 18, 1, sp.s / 18], k * 4);

      if (k < segs) {
        const a = k * 2;
        // Front faces UP (previous order pointed down -> DoubleSide flipped normals -> black underside look)
        rIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }

      // Terrain cross-section vertices
      for (let j = 0; j < cols; j++) {
        const off = offsets[j];
        const px = sp.x + sp.nx * off;
        const pz = sp.z + sp.nz * off;
        let py = sp.y - 0.08;
        const absOff = Math.abs(off);
        const hNoise = (hash2(Math.floor(px * 0.06), Math.floor(pz * 0.06)) - 0.5) * 9.0;

        if (absOff <= ROAD_HALF_W) {
          py = sp.y - 0.14;
        } else if (onBridge) {
          // Deep fjord water channel under the bridge!
          py = -9.5;
        } else if (off < 0) {
          // Left side: dramatic Nordic fjord cliff dropping down to water in Acts 1 & 4, rising in Act 3
          if (frac < 0.28 || frac > 0.72) {
            py = Math.max(-7.5, sp.y - (absOff - ROAD_HALF_W) * 0.38 + hNoise * 0.35);
          } else {
            py = sp.y + (absOff - ROAD_HALF_W) * 0.34 + hNoise;
          }
        } else {
          // Right side: towering granite mountain wall & alpine ridges
          const steep = frac > 0.42 && frac < 0.78 ? 0.55 : 0.36;
          py = sp.y + (absOff - ROAD_HALF_W) * steep + Math.abs(hNoise) * 1.4;
        }

        const vi = (k * cols + j) * 3;
        tPos[vi] = px;
        tPos[vi + 1] = py;
        tPos[vi + 2] = pz;

        // Act-aware vertex color: coastal moss/granite -> birch/pine forest -> snow-dusted granite pass
        let cr = 0.24, cg2 = 0.30, cb = 0.20;
        if (absOff <= ROAD_HALF_W + 1.5) {
          cr = 0.34; cg2 = 0.35; cb = 0.36; // gravel shoulder
        } else if (py > 52 || (frac > 0.46 && frac < 0.74 && absOff > 20)) {
          cr = 0.76; cg2 = 0.80; cb = 0.86; // snow-dusted alpine granite
        } else if (absOff > 36) {
          cr = 0.36; cg2 = 0.38; cb = 0.41; // exposed Nordic granite cliff
        } else if (frac >= 0.25 && frac < 0.5) {
          cr = 0.22; cg2 = 0.33; cb = 0.19; // rich pine/moss slope
        }
        tCol[vi] = cr;
        tCol[vi + 1] = cg2;
        tCol[vi + 2] = cb;
        const ui = (k * cols + j) * 2;
        tUv[ui] = off * 0.08;
        tUv[ui + 1] = sp.s * 0.04;
      }

      if (k < segs) {
        for (let j = 0; j < cols - 1; j++) {
          // Skip bridge deck gap in terrain mesh
          if (j === 4) continue;
          const a = k * cols + j;
          const b = a + 1;
          const c0 = (k + 1) * cols + j;
          const d0 = c0 + 1;
          tIdx.push(a, c0, b, b, c0, d0);
        }
      }
    }

    const rGeo = new THREE.BufferGeometry();
    rGeo.setAttribute("position", new THREE.BufferAttribute(rPos, 3));
    rGeo.setAttribute("normal", new THREE.BufferAttribute(rNorm, 3));
    rGeo.setAttribute("uv", new THREE.BufferAttribute(rUv, 2));
    rGeo.setIndex(rIdx);
    const roadMesh = new THREE.Mesh(rGeo, roadMat);
    roadMesh.receiveShadow = true;
    cg.add(roadMesh);

    const tGeo = new THREE.BufferGeometry();
    tGeo.setAttribute("position", new THREE.BufferAttribute(tPos, 3));
    tGeo.setAttribute("color", new THREE.BufferAttribute(tCol, 3));
    tGeo.setAttribute("uv", new THREE.BufferAttribute(tUv, 2));
    tGeo.setIndex(tIdx);
    tGeo.computeVertexNormals();
    const terrainMesh = new THREE.Mesh(tGeo, terrainMat);
    terrainMesh.receiveShadow = true;
    cg.add(terrainMesh);

    // 3. Instanced Nordic Pines, Birches & Grounded Granite Boulders per chunk (3 Draw Calls max!)
    const pineMatrices: THREE.Matrix4[] = [];
    const birchMatrices: THREE.Matrix4[] = [];
    const rockMatrices: THREE.Matrix4[] = [];
    const postMatrices: THREE.Matrix4[] = [];

    for (let k = 0; k < segs; k++) {
      const sp = samples[iStart + k];
      const frac = sp.s / STAGE_LEN;
      const onBridge = Math.abs(sp.s - 120) < 52 || Math.abs(sp.s - 1250) < 52;
      if (onBridge) continue;

      // Reflective roadside guard posts every 20m
      if (k % 2 === 0) {
        for (const side of [-1, 1]) {
          tmpP.set(sp.x + sp.nx * side * (ROAD_HALF_W + 0.7), sp.y + 0.45, sp.z + sp.nz * side * (ROAD_HALF_W + 0.7));
          tmpQ.identity();
          tmpS.set(0.14, 0.9, 0.14);
          postMatrices.push(new THREE.Matrix4().compose(tmpP, tmpQ, tmpS));
        }
      }

      // Trees on uphill right slope (and left when not coastal drop)
      const h = hash2(iStart + k, 17);
      if (h > 0.28 && frac < 0.70) {
        const dist = 10.5 + hash2(iStart + k, 31) * 18.0;
        const px = sp.x + sp.nx * dist;
        const pz = sp.z + sp.nz * dist;
        const steep = frac > 0.42 ? 0.55 : 0.36;
        const py = sp.y + (dist - ROAD_HALF_W) * steep - 0.8; // sink trunk 0.8m into slope -> ZERO floating!
        const sc = 0.85 + hash2(iStart + k, 43) * 0.65;
        tmpP.set(px, py, pz);
        tmpQ.setFromEuler(tmpE.set(0, h * 6.28, 0));
        tmpS.set(sc, sc, sc);
        if (frac > 0.20 && frac < 0.48 && h > 0.68) birchMatrices.push(new THREE.Matrix4().compose(tmpP, tmpQ, tmpS));
        else pineMatrices.push(new THREE.Matrix4().compose(tmpP, tmpQ, tmpS));
      }

      // Grounded granite boulders embedded firmly in the cliffside (sunk 45% -> ZERO floating rocks!)
      if (k % 2 === 0) {
        const distR = 8.8 + hash2(iStart + k, 71) * 12.0;
        const px = sp.x + sp.nx * distR;
        const pz = sp.z + sp.nz * distR;
        const steep = frac > 0.42 && frac < 0.78 ? 0.55 : 0.36;
        const py = sp.y + (distR - ROAD_HALF_W) * steep - 0.6;
        const rx = 1.4 + hash2(iStart + k, 83) * 2.2;
        tmpP.set(px, py, pz);
        tmpQ.setFromEuler(tmpE.set(h * 2.0, h * 4.5, h * 1.2));
        tmpS.set(rx, rx * 0.72, rx * 0.9);
        rockMatrices.push(new THREE.Matrix4().compose(tmpP, tmpQ, tmpS));
      }
    }

    const addInst = (geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], cast = false) => {
      if (mats.length === 0) return;
      const im = new THREE.InstancedMesh(geo, mat, mats.length);
      im.castShadow = cast;
      im.receiveShadow = true;
      for (let i = 0; i < mats.length; i++) im.setMatrixAt(i, mats[i]);
      im.instanceMatrix.needsUpdate = true;
      cg.add(im);
    };

    const postGeo = new THREE.BoxGeometry(1, 1, 1);
    addInst(postGeo, guardMat, postMatrices, false);
    addInst(trunkGeo, trunkMat, pineMatrices.concat(birchMatrices), false);
    addInst(foliageGeo, pineMat, pineMatrices, false);
    addInst(foliageGeo, birchMat, birchMatrices, false);
    addInst(rockGeo, rockMat, rockMatrices, false);

    cg.visible = c <= 3;
    group.add(cg);
    chunkGroups.push(cg);
  }

  // Helper to place a landmark aligned cleanly with spline sample at distance s
  const sampleAtS = (s: number): RoadSample => {
    const idx = Math.max(0, Math.min(samples.length - 1, Math.round(s / SAMPLE_STEP)));
    return samples[idx];
  };

  // Start Light Emissive Materials (controlled by StageRaceManager 3-2-1-GO!)
  const startLightMats: THREE.MeshStandardMaterial[] = [];
  const startLightsGroup = new THREE.Group();
  const sStart = sampleAtS(16);
  startLightsGroup.position.set(sStart.x, sStart.y, sStart.z);
  startLightsGroup.rotation.y = Math.atan2(sStart.tx, sStart.tz);
  for (let i = 0; i < 3; i++) {
    const lm = new THREE.MeshStandardMaterial({
      color: 0x22262c,
      emissive: 0xff2218,
      emissiveIntensity: 0.0,
      roughness: 0.25,
    });
    startLightMats.push(lm);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), lm);
    bulb.position.set((i - 1) * 1.6, 6.65, -2.55);
    startLightsGroup.add(bulb);
  }
  // Checkered START banner & FINISH banner
  const startBanner = new THREE.Mesh(
    new THREE.PlaneGeometry(11.6, 1.3),
    new THREE.MeshStandardMaterial({
      map: makeFinishBannerTexture("START · NORDKAPP 8.0 KM"),
      roughness: 0.48,
      side: THREE.DoubleSide,
    }),
  );
  startBanner.position.set(0, 7.65, -2.35);
  // Face the chase camera behind the car so "START · NORDKAPP" reads left-to-right (not mirrored)
  startBanner.rotation.y = Math.PI;
  startLightsGroup.add(startBanner);
  group.add(startLightsGroup);

  const sFinish = sampleAtS(STAGE_LEN - 10);
  const finishBannerGroup = new THREE.Group();
  finishBannerGroup.position.set(sFinish.x, sFinish.y, sFinish.z);
  finishBannerGroup.rotation.y = Math.atan2(sFinish.tx, sFinish.tz);
  const finishBanner = new THREE.Mesh(
    new THREE.PlaneGeometry(11.6, 1.3),
    new THREE.MeshStandardMaterial({
      map: makeFinishBannerTexture("ZIEL · NORDKAPP FJORD"),
      roughness: 0.48,
      side: THREE.DoubleSide,
    }),
  );
  finishBanner.position.set(0, 7.65, -2.35);
  finishBannerGroup.add(finishBanner);
  // Iconic Nordic Red-White Lighthouse beside Finish Line!
  const lhTower = new THREE.Mesh(
    new THREE.CylinderGeometry(1.4, 2.3, 18, 12),
    new THREE.MeshStandardMaterial({ color: 0xeaeef4, roughness: 0.72 }),
  );
  lhTower.position.set(-14, 7.0, 12);
  const lhBand = new THREE.Mesh(
    new THREE.CylinderGeometry(1.65, 1.95, 5.0, 12),
    new THREE.MeshStandardMaterial({ color: 0xb8241c, roughness: 0.62 }),
  );
  lhBand.position.set(-14, 9.5, 12);
  const lhCap = new THREE.Mesh(
    new THREE.SphereGeometry(1.5, 12, 8),
    new THREE.MeshStandardMaterial({ color: 0xffd888, emissive: 0xffb844, emissiveIntensity: 0.42, roughness: 0.2 }),
  );
  lhCap.position.set(-14, 16.5, 12);
  finishBannerGroup.add(lhTower, lhBand, lhCap);
  group.add(finishBannerGroup);

  // Load our 2 Blender 5.3 Hero GLBs (100% Cycles-AO, 0 Transmission)
  const loader = new GLTFLoader();
  const bridgeMarks = [120, 1250];
  const gantryMarks = [16, 2000, 4000, 6000, STAGE_LEN - 10];
  const streamedLandmarks: { obj: THREE.Object3D; s: number }[] = [];

  loader.load(`${base}models/stage_fjord_bridge_aaa.glb`, (gltf) => {
    for (const ms of bridgeMarks) {
      const clone = gltf.scene.clone(true);
      const sp = sampleAtS(ms);
      clone.position.set(sp.x, sp.y - 0.25, sp.z);
      clone.rotation.y = Math.atan2(sp.tx, sp.tz);
      clone.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.castShadow = false;
          m.receiveShadow = true;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            const std = mat as THREE.MeshStandardMaterial;
            if (/Concrete|Granite/i.test(std.name || "")) {
              std.color.setHex(0x3c434c);
              std.roughness = 0.9;
              std.map = rockTex;
              std.bumpMap = rockTex;
              std.bumpScale = 0.12;
              std.needsUpdate = true;
            }
          }
        }
      });
      group.add(clone);
      streamedLandmarks.push({ obj: clone, s: ms });
    }
  });

  loader.load(`${base}models/stage_fjord_gantry_aaa.glb`, (gltf) => {
    for (const ms of gantryMarks) {
      const clone = gltf.scene.clone(true);
      const sp = sampleAtS(ms);
      clone.position.set(sp.x, sp.y, sp.z);
      clone.rotation.y = Math.atan2(sp.tx, sp.tz);
      clone.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.castShadow = false;
          m.receiveShadow = true;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            const std = mat as THREE.MeshStandardMaterial;
            if (/Concrete|Granite/i.test(std.name || "")) {
              std.color.setHex(0x3c434c);
              std.roughness = 0.9;
              std.map = rockTex;
              std.bumpMap = rockTex;
              std.bumpScale = 0.12;
              std.needsUpdate = true;
            }
          }
        }
      });
      // ADAS-232: dunkle Gantry-Teile (Stahl/Granit/Beton) auf gebuersteten Schiefer-Stahl aufhellen,
      // damit kein pechschwarzer Block mehr vor der Bruecke steht.
      clone.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        const lifted = mats.map((mat) => {
          const std = mat as THREE.MeshStandardMaterial;
          if (!/Steel|Granite|Concrete/i.test(std.name || "")) return mat;
          const slate = std.clone();
          slate.color.setHex(0x5c6878);
          slate.metalness = 0.65;
          slate.roughness = 0.36;
          slate.emissive = new THREE.Color(0x16202e);
          slate.emissiveIntensity = 0.6;
          slate.map = null;
          slate.bumpMap = null;
          slate.needsUpdate = true;
          return slate;
        });
        m.material = Array.isArray(m.material) ? lifted : lifted[0];
      });
      if (ms === gantryMarks[0]) {
        // Start gantry: the GLB splits primitives into meshes named StageFjordGantryMesh_N,
        // so the stray black blocks are identified by material name Mat_Gantry_Granite.
        const granite: THREE.Object3D[] = [];
        clone.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          const byMat = mats.some((mat) => /Granite/i.test((mat && mat.name) || ""));
          if (byMat || /Granite/i.test(o.name || "")) granite.push(o);
        });
        for (const g of granite) g.parent?.remove(g);
      }
      group.add(clone);
      streamedLandmarks.push({ obj: clone, s: ms });
    }
  });

  // Poly-Haven-Felsen und SimReady-Kegel/Faesser am Start- und Brueckenbereich.
  if (typeof window !== "undefined") {
    const placeNordProp = (file: string, spots: { x: number; y: number; z: number; rot: number; s: number }[], name: string, targetHeight: number) => {
      if (!spots.length) return;
      loader.load(base + "models/" + file, (gltf) => {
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
          if (phys.isMeshStandardMaterial) phys.roughness = Math.max(phys.roughness, 0.72);
          const geo = mesh.geometry.clone();
          geo.applyMatrix4(mesh.matrixWorld);
          parts.push({ geo, mat });
        });
        const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pv = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
        parts.forEach((part, pi) => {
          const im = new THREE.InstancedMesh(part.geo, part.mat, spots.length);
          spots.forEach((sp, i) => {
            q.setFromAxisAngle(up, sp.rot);
            const k = fit * sp.s;
            sc.set(k, k, k);
            pv.set(sp.x, sp.y - 0.05, sp.z);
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
    const rockA: { x: number; y: number; z: number; rot: number; s: number }[] = [];
    const rockB: { x: number; y: number; z: number; rot: number; s: number }[] = [];
    const cones: { x: number; y: number; z: number; rot: number; s: number }[] = [];
    const barrels: { x: number; y: number; z: number; rot: number; s: number }[] = [];
    const marks = [8, 28, 48, 78, 108, 132, 156, 188];
    marks.forEach((sm, i) => {
      const sp = sampleAtS(sm);
      const side = i % 2 === 0 ? 1 : -1;
      const lat = ROAD_HALF_W + 6.5 + (i % 3) * 1.8;
      const rock = { x: sp.x + sp.nx * side * lat, y: sp.y, z: sp.z + sp.nz * side * lat, rot: Math.atan2(sp.tx, sp.tz) + i * 0.5, s: 1.4 + (i % 3) * 0.3 };
      if (i % 2 === 0) rockA.push(rock); else rockB.push(rock);
      cones.push({ x: sp.x + sp.nx * side * (ROAD_HALF_W + 2.4), y: sp.y, z: sp.z + sp.nz * side * (ROAD_HALF_W + 2.4), rot: Math.atan2(sp.tx, sp.tz), s: 1 });
      if (i % 2 === 1) barrels.push({ x: sp.x - sp.nx * side * (ROAD_HALF_W + 3.3), y: sp.y, z: sp.z - sp.nz * side * (ROAD_HALF_W + 3.3), rot: Math.atan2(sp.tx, sp.tz), s: 1 });
    });
    placeNordProp("ph_rock_07_cc0.glb", rockA, "NordkappRock07", 2.2);
    placeNordProp("ph_rock_09_cc0.glb", rockB, "NordkappRock09", 2.6);
    placeNordProp("simready_cone.glb", cones.slice(0, 6), "NordkappCone", 0.72);
    placeNordProp("simready_barrel.glb", barrels.slice(0, 4), "NordkappBarrel", 0.95);
  }

  // Start apron: extend the asphalt 26 m BEHIND the start line (s = 0) so the chase camera
  // and the car's rear sit over solid road deck, never over open fjord water.
  {
    const s0 = samples[0];
    const apronLen = 26;
    const hw = ROAD_HALF_W;
    const bx = s0.x - s0.tx * apronLen;
    const bz = s0.z - s0.tz * apronLen;
    const y = s0.y + 0.02;
    const pos = new Float32Array([
      bx - s0.nx * hw, y, bz - s0.nz * hw,
      bx + s0.nx * hw, y, bz + s0.nz * hw,
      s0.x - s0.nx * hw, y, s0.z - s0.nz * hw,
      s0.x + s0.nx * hw, y, s0.z + s0.nz * hw,
    ]);
    const uv = new Float32Array([0, -apronLen / 18, 1, -apronLen / 18, 0, 0, 1, 0]);
    const nrm = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    // upward winding (same convention as the corrected road ribbon)
    g.setIndex([0, 1, 2, 1, 3, 2]);
    const apron = new THREE.Mesh(g, roadMat);
    apron.name = "NordkappStartApron";
    apron.receiveShadow = true;
    group.add(apron);
  }

  // Fast local-window nearest spline lookup (Zero-GC!)
  let lastHintIdx = 0;
  const nearestSample = (x: number, z: number): { d: number; idx: number } => {
    let bestD2 = Infinity;
    let bestIdx = lastHintIdx;
    const lo = Math.max(0, lastHintIdx - 40);
    const hi = Math.min(samples.length - 1, lastHintIdx + 40);
    for (let i = lo; i <= hi; i++) {
      const dx = x - samples[i].x;
      const dz = z - samples[i].z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; bestIdx = i; }
    }
    if (bestD2 > 1600) {
      for (let i = 0; i < samples.length; i += 2) {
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
    return samples[idx].y;
  };

  const surfaceAt = (x: number, z: number): "asphalt" | "cobble" | "grass" => {
    const { d } = nearestSample(x, z);
    if (d <= ROAD_HALF_W + 0.6) return "asphalt";
    if (d <= ROAD_HALF_W + 2.2) return "cobble";
    return "grass";
  };

  const progressAt = (x: number, z: number): number => {
    const { idx } = nearestSample(x, z);
    return samples[idx].s;
  };

  const setStartLightState = (state: StartLightState) => {
    for (let i = 0; i < startLightMats.length; i++) {
      const lm = startLightMats[i];
      if (state === "go") {
        lm.emissive.setHex(0x28ff66);
        lm.emissiveIntensity = 0.85;
      } else if (state === "red3" && i === 0) {
        lm.emissive.setHex(0xff2818);
        lm.emissiveIntensity = 0.85;
      } else if (state === "red2" && i <= 1) {
        lm.emissive.setHex(0xff2818);
        lm.emissiveIntensity = 0.85;
      } else if (state === "red1") {
        lm.emissive.setHex(0xff2818);
        lm.emissiveIntensity = 0.85;
      } else {
        lm.emissiveIntensity = 0.0;
      }
    }
  };

  const wetUniforms = { uWetness: { value: 0.34 } };
  const grassUniforms = { uTime: { value: 0 }, uCar: { value: new THREE.Vector3() }, uWind: { value: 0.4 } };
  const lampHeadMaterial = new THREE.MeshStandardMaterial({ color: 0xffe8b8, emissive: 0xffd27a, emissiveIntensity: 0.35 });
  const lampGlows = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.1, 0.1), new THREE.MeshBasicMaterial({ visible: false }), 1);
  lampGlows.visible = false;

  const s0 = sampleAtS(0);
  const sMid = sampleAtS(3200);
  const sPass = sampleAtS(5400);

  return {
    group,
    road: samples,
    roadLength: STAGE_LEN,
    stageLengthMeters: STAGE_LEN,
    stageTitle: "Nordkapp Fjord-Pass · 8.0 km",
    heightAt,
    roadDistance: nearestSample,
    surfaceAt,
    progressAt,
    setStartLightState,
    spawn: {
      landstrasse: new THREE.Vector3(s0.x, s0.y, s0.z),
      doerfli: new THREE.Vector3(sMid.x, sMid.y, sMid.z),
      aussicht: new THREE.Vector3(sPass.x, sPass.y, sPass.z),
      heading: {
        landstrasse: Math.atan2(s0.tx, s0.tz),
        doerfli: Math.atan2(sMid.tx, sMid.tz),
        aussicht: Math.atan2(sPass.tx, sPass.tz),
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
      fjordWater.update(dt);
      sky.mesh.position.set(carPos.x, 0, carPos.z);
      waterMesh.position.set(carPos.x, -1.6, carPos.z);
      const { idx } = nearestSample(carPos.x, carPos.z);
      const curS = samples[idx].s;
      const curChunk = Math.floor(curS / CHUNK_LEN);
      for (let c = 0; c < chunkGroups.length; c++) {
        chunkGroups[c].visible = Math.abs(c - curChunk) <= 3;
      }
      for (const lm of streamedLandmarks) {
        lm.obj.visible = Math.abs(lm.s - curS) <= 900;
      }
    },
    stats: { chunks: CHUNK_COUNT, lengthMeters: STAGE_LEN },
  };
}
