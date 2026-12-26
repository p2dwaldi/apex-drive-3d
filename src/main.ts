import * as THREE from "three";
import { loadAssets } from "./world/assets";
import { buildSwissWorld, WorldRefs } from "./world/swissWorld";
import { buildDesertWorld } from "./world/desertWorld";
import { buildJungleWorld } from "./world/jungleWorld";
import { buildArcticWorld } from "./world/arcticWorld";
import { buildCosmicWorld } from "./world/cosmicWorld";
import { buildEndlessEnduroTrack } from "./world/endlessEnduroTrack";
import { buildEndlessStreetCruise } from "./world/endlessStreetCruise";
import { buildEndlessTokyoExpressway } from "./world/endlessTokyoExpressway";
import { buildLunaDreamWorld } from "./world/lunaDreamWorld";
import { buildGt7ArenaWorld, Gt7ArenaWorldRefs } from "./world/gt7ArenaWorld";
import { buildEndlessHotWheelsSkyLoop } from "./world/endlessHotWheelsSkyLoop";
import { buildEndlessHotWheelsVolcanoRing } from "./world/endlessHotWheelsVolcanoRing";
import { buildEndlessAmalfiCoast } from "./world/endlessAmalfiCoast";
import { buildEndlessPacificRedwoods } from "./world/endlessPacificRedwoods";
import { buildVerticalStuntArena } from "./world/verticalStuntArena";
import { buildStageNordkappFjord, StageWorldRefs } from "./world/stageNordkappFjord";
import { createStageAlpineGrandTour } from "./world/stageAlpineGrandTour";
import { StageRaceManager } from "./world/stageRaceManager";
import { loadNsx, loadBike, NsxRig, PAINTS } from "./vehicle/nsxModel";
import { buildDriverFigure } from "./vehicle/driverFigure";
import { loadRallyKitAssets, applyRallyMode, RallyMode } from "./vehicle/rallyKit";
import { NsxPhysics } from "./vehicle/nsxPhysics";
import { NsxVfx } from "./vehicle/nsxVfx";
import { VehicleVfxAndAnim, type VfxSurface } from "./vehicle/vehicleVfxAndAnim";
import { VtecAudio, EngineAudioMode, AmbienceKind } from "./audio/vtecAudio";
import { SpringArmCamera, CamMode, CAM_LABEL } from "./camera/springArmCamera";
import { PostPipeline, Mood, MOODS, WorldKind } from "./render/postPipeline";
import { Controls } from "./input/controls";
import { Hud, TrackMode, StartMenuEntry } from "./ui/hud";

const BASE = import.meta.env.BASE_URL;

const WORLD_IDS: WorldKind[] = [
  "swiss",
  "desert",
  "jungle",
  "arctic",
  "cosmic",
  "endless_enduro",
  "endless_street",
  "astralis",
  "endless_tokyo",
  "gt7_arena",
  "endless_hw_skyloop",
  "endless_hw_volcano",
  "endless_amalfi",
  "endless_redwoods",
  "vertical_stunt_arena",
  "stage_nordkapp_fjord",
  "stage_alpine_grand_tour",
];
const WORLD_LABELS = [
  "Schweiz · Bergstrasse",
  "Wueste · Canyon-Pass",
  "Dschungel · Regenwald",
  "Arktis · Gletscherpass",
  "??? Kepler-9 · Outer Space",
  "Endlos · Wald-Enduro",
  "Endlos · Nacht-Highway",
  "??? ASTRALIS · Traum-Symphonie",
  "Endlos · Tokyo Neon-Rain",
  "GT7 Stunt & Destruction Arena",
  "Endlos · Sky-Loop Canyon",
  "Endlos · Volcano Magma",
  "Endlos · Amalfi Kueste",
  "Endlos · Redwood Wald",
  "Vertical Sky-Stunt Arena",
  "Etappe · Nordkapp Fjord-Pass · 8.0 km",
  "Etappe · Gotthard-Klausen · 8.5 km",
];

const ENDLESS_ENTRIES: StartMenuEntry[] = [
  { worldIdx: 9, label: "GT7 Stunt & Destruction Arena" },
  { worldIdx: 14, label: "Vertical Sky-Stunt Arena" },
  { worldIdx: 10, label: "Endlos · Sky-Loop Canyon" },
  { worldIdx: 11, label: "Endlos · Volcano Magma" },
  { worldIdx: 12, label: "Endlos · Amalfi Kueste" },
  { worldIdx: 13, label: "Endlos · Redwood Wald" },
  { worldIdx: 8, label: "Endlos · Tokyo Neon-Rain" },
  { worldIdx: 5, label: "Endlos · Wald-Enduro" },
  { worldIdx: 6, label: "Endlos · Nacht-Highway" },
  { worldIdx: 7, label: "??? ASTRALIS · Endlos-Traum" },
  { worldIdx: 0, label: "Schweiz · Endlos-Cruise" },
  { worldIdx: 1, label: "Wueste · Endlos-Cruise" },
  { worldIdx: 2, label: "Dschungel · Endlos-Cruise" },
  { worldIdx: 3, label: "Arktis · Endlos-Cruise" },
];

const CIRCUIT_ENTRIES: StartMenuEntry[] = [
  { worldIdx: 9, label: "GT7 Stunt & Destruction Arena" },
  { worldIdx: 14, label: "Vertical Sky-Stunt Arena" },
  { worldIdx: 0, label: "Schweiz · Bergstrasse" },
  { worldIdx: 1, label: "Wueste · Canyon-Pass" },
  { worldIdx: 2, label: "Dschungel · Regenwald" },
  { worldIdx: 3, label: "Arktis · Gletscherpass" },
  { worldIdx: 4, label: "??? Kepler-9 · Outer Space" },
  { worldIdx: 7, label: "??? ASTRALIS · Traum-Symphonie" },
];

const STAGE_ENTRIES: StartMenuEntry[] = [
  { worldIdx: 15, label: "Nordkapp Fjord-Pass · 8.0 km" },
  { worldIdx: 16, label: "Gotthard-Klausen Grand Tour · 8.5 km" },
];

type CarId =
  | "nsx"
  | "civic"
  | "prelude"
  | "aether"
  | "mx450"
  | "cruiser"
  | "apex_v10"
  | "rally_groupb"
  | "lemans_lmh"
  | "muscle_v8"
  | "baja_4x4"
  | "gtr34_tt"
  | "rs911_gt3"
  | "iron_fang_derby"
  | "sky_rammer_derby"
  | "nordic_regera"
  | "nordic_gemera";
const CAR_IDS: CarId[] = [
  "nsx",
  "civic",
  "prelude",
  "aether",
  "mx450",
  "cruiser",
  "apex_v10",
  "rally_groupb",
  "lemans_lmh",
  "muscle_v8",
  "baja_4x4",
  "gtr34_tt",
  "rs911_gt3",
  "iron_fang_derby",
  "sky_rammer_derby",
  "nordic_regera",
  "nordic_gemera",
];
const CAR_LABELS = [
  "NA2 3.2L Coupe",
  "EK9 1.6L Hatch",
  "BB6 2.2L Coupe",
  "??? Aether-Vortex X1",
  "MX 450 Enduro",
  "V-Twin 1800 Cruiser",
  "??? V10 Apex-GT Concept",
  "Group-B Rally Turbo",
  "Le-Mans Carbon LMH",
  "V8 Fastback 69",
  "4x4 Baja Trophy",
  "GT-R34 Twin-Turbo",
  "RS-911 Track-GT3",
  "Iron-Fang V8 Demolition",
  "Sky-Rammer V8 Derby",
  "Nordic Regera Megacar",
  "Nordic Gemera Mega-GT",
];
const CAR_BADGES = [
  "VTEC",
  "VTEC",
  "VTEC",
  "WARP",
  "ENDURO",
  "V-TWIN",
  "V10 GT",
  "TURBO",
  "LMH",
  "V8",
  "4X4",
  "TT-6",
  "GT3",
  "DERBY V8",
  "DERBY V8",
  "MEGA V8",
  "MEGA GT",
];
const CAR_AUDIO: EngineAudioMode[] = [
  "vtec_v6",
  "vtec_b16",
  "vtec_h22",
  "plasma",
  "mx_450",
  "vtwin_1800",
  "v10_gt",
  "rally_turbo",
  "v10_gt",
  "muscle_v8",
  "baja_v8",
  "twin_turbo_i6",
  "flat6_gt3",
  "derby_v8",
  "derby_v8",
  "hyper_tt",
  "hyper_tt",
];

function rallyModeForWorld(kind: WorldKind, carIdx: number): { mode: RallyMode; roofPod: boolean; mudflaps: boolean } {
  // Rally-Kit nur fuer die 3 Strassen-Klassiker (NSX, EK9, BB6); Aether, Bikes & V10 Apex-GT ueberspringen!
  if (carIdx >= 3) return { mode: "street", roofPod: false, mudflaps: false };
  if (kind === "desert") return { mode: "offroad", roofPod: true, mudflaps: true };
  if (kind === "jungle") return { mode: "offroad", roofPod: false, mudflaps: true };
  if (kind === "arctic") return { mode: "arctic", roofPod: true, mudflaps: true };
  return { mode: "street", roofPod: false, mudflaps: false };
}

/** 3D Start/Ziel-Bogen (2 Draw Calls, 0 Transmission) fuer "Rundstrecken mit Ziel" */
function buildStartFinishGate(): THREE.Group {
  const gate = new THREE.Group();
  gate.name = "StartFinishGate";

  // 1) Karbon-Titan-Portalrahmen (2 Saeulen + Quertraeger)
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x1a1e28, roughness: 0.36, metalness: 0.78 });
  const pillarGeo = new THREE.BoxGeometry(0.45, 6.2, 0.55);
  const leftP = new THREE.Mesh(pillarGeo, frameMat); leftP.position.set(-5.8, 3.1, 0);
  const rightP = new THREE.Mesh(pillarGeo, frameMat); rightP.position.set(5.8, 3.1, 0);
  const beam = new THREE.Mesh(new THREE.BoxGeometry(12.2, 1.35, 0.65), frameMat); beam.position.set(0, 5.75, 0);
  gate.add(leftP, rightP, beam);

  // 2) Schachbrett-Zielbanner (CanvasTexture, kein Markenname, kein Bloom-Whiteout)
  const c = document.createElement("canvas");
  c.width = 512; c.height = 96;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#10141d";
  ctx.fillRect(0, 0, 512, 96);
  const sq = 24;
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 5; col++) {
      ctx.fillStyle = (row + col) % 2 === 0 ? "#e8edf5" : "#151922";
      ctx.fillRect(col * sq, row * sq, sq, sq);
      ctx.fillRect(512 - (col + 1) * sq, row * sq, sq, sq);
    }
  }
  ctx.fillStyle = "#ffd27a";
  ctx.font = "700 42px Arial";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("START / ZIEL", 256, 48);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const bannerMat = new THREE.MeshStandardMaterial({
    map: tex,
    emissive: 0xffd27a,
    emissiveMap: tex,
    emissiveIntensity: 0.35,
    roughness: 0.45,
    metalness: 0.1,
    side: THREE.DoubleSide,
  });
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(11.0, 1.1), bannerMat);
  banner.position.set(0, 5.75, 0.34);
  const bannerBack = banner.clone();
  bannerBack.position.set(0, 5.75, -0.34);
  bannerBack.rotation.y = Math.PI;
  gate.add(banner, bannerBack);
  return gate;
}

async function boot() {
  const loading = document.createElement("div");
  loading.id = "loading";
  loading.textContent = "WELTEN & GARAGE WERDEN GELADEN";
  document.body.appendChild(loading);

  const canvas = document.createElement("canvas");
  document.getElementById("app")!.appendChild(canvas);

  const [
    assets,
    nsxRig,
    civicRig,
    preludeRig,
    aetherRig,
    mx450Rig,
    cruiserRig,
    apexV10Rig,
    rallyGroupBRig,
    lemansLmhRig,
    muscleV8Rig,
    baja4x4Rig,
    gtr34Rig,
    rs911Gt3Rig,
    ironFangRig,
    skyRammerRig,
    regeraRig,
    gemeraRig,
    rallyAssets,
  ] = await Promise.all([
    loadAssets(BASE),
    loadNsx(`${BASE}models/honda_nsx_na2.glb`),
    loadNsx(`${BASE}models/honda_civic_ek9.glb`),
    loadNsx(`${BASE}models/honda_prelude_22.glb`),
    loadNsx(`${BASE}models/aether_vortex_x1.glb`),
    loadBike(`${BASE}models/bike_mx_450_aaa.glb`, {
      maxLeanDeg: 28,
      cockpitY: 1.30,
      cockpitZ: -0.16,
      cockpitLookY: 0.98,
      hoodY: 1.12,
      hoodZ: 0.48,
      chaseDistScale: 0.60,
    }),
    loadBike(`${BASE}models/bike_harley_cruiser_aaa.glb`, {
      maxLeanDeg: 20,
      cockpitY: 1.18,
      cockpitZ: -0.18,
      cockpitLookY: 0.90,
      hoodY: 1.04,
      hoodZ: 0.52,
      chaseDistScale: 0.58,
    }),
    loadNsx(`${BASE}models/hsc_hsv_v10.glb`),
    loadNsx(`${BASE}models/car_rally_groupb_aaa.glb`),
    loadNsx(`${BASE}models/car_cyber_hypercar_aaa.glb`),
    loadNsx(`${BASE}models/car_muscle_v8_69_aaa.glb`),
    loadNsx(`${BASE}models/car_offroad_4x4_buggy_aaa.glb`),
    loadNsx(`${BASE}models/car_gt7_skyline_gtr_aaa.glb`),
    loadNsx(`${BASE}models/car_gt7_porsche_911_gt3_aaa.glb`),
    loadNsx(`${BASE}models/car_derby_iron_fang_aaa.glb`),
    loadNsx(`${BASE}models/car_derby_sky_rammer_aaa.glb`),
    loadNsx(`${BASE}models/car_gt7_regera_hyper_aaa.glb`),
    loadNsx(`${BASE}models/car_gt7_gemera_mega_gt_aaa.glb`),
    loadRallyKitAssets(),
  ]);

  regeraRig.topSpeedMs = 415 / 3.6;
  regeraRig.accelScale = 1.55;
  gemeraRig.topSpeedMs = 400 / 3.6;
  gemeraRig.accelScale = 1.42;

  // V10 Apex-GT Concept Cockpit-Kamera sauber vor Sitz/Dach ueber Lenkrad & Digital-Tacho
  apexV10Rig.cockpitX = -0.32;
  apexV10Rig.cockpitY = 0.96;
  apexV10Rig.cockpitZ = -0.14;
  apexV10Rig.cockpitLookY = 0.84;

  // Preserve Aether-Vortex X1 liquid-obsidian iridescent clearcoat (#0E1428) & true dark PBR materials
  aetherRig.paint.color.setHex(0x0e1428);
  aetherRig.paint.metalness = 0.82;
  aetherRig.paint.roughness = 0.20;
  aetherRig.paint.clearcoat = 1.0;
  aetherRig.paint.clearcoatRoughness = 0.04;
  aetherRig.paint.envMapIntensity = 1.45;
  aetherRig.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const src = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
    const mname = src.name || "";
    if (mname === "Mat_NSX_Paint") { mesh.material = aetherRig.paint; return; }
    if (mesh.name === "Car_ContactShadow") return;
    const sm = src.clone();
    mesh.material = sm;
    if (/Mat_Titanium/i.test(mname)) { sm.color.setHex(0x283040); sm.metalness = 0.86; sm.roughness = 0.28; sm.emissiveIntensity = 0; }
    else if (/Mat_Carbon/i.test(mname)) { sm.color.setHex(0x10131a); sm.metalness = 0.18; sm.roughness = 0.56; sm.emissiveIntensity = 0; }
    else if (/Mat_Tire/i.test(mname)) { sm.color.setHex(0x15161a); sm.metalness = 0.0; sm.roughness = 0.84; sm.emissiveIntensity = 0; }
    else if (/Mat_Glass/i.test(mname)) { sm.color.setHex(0x0a182c); sm.metalness = 0.18; sm.roughness = 0.06; sm.emissiveIntensity = 0; }
    else if (/Mat_Plasma_Gold/i.test(mname)) { sm.color.setHex(0xd89430); sm.metalness = 0.86; sm.roughness = 0.22; sm.emissive.setHex(0xc07818); sm.emissiveIntensity = 0.20; }
    else if (/Mat_Plasma_Cyan/i.test(mname)) {
      sm.color.setHex(0x22e6ff); sm.emissive.setHex(0x18d8ff);
      if (/DashGauges|SteeringWheel_Glow/i.test(mesh.name)) sm.emissiveIntensity = 0.50;
      else if (/Caliper_/i.test(mesh.name)) sm.emissiveIntensity = 0.62;
      else if (/Headlights/i.test(mesh.name)) { sm.emissiveIntensity = 0.85; aetherRig.headMat = sm; }
      else sm.emissiveIntensity = 0.72;
    } else if (/Mat_Tail_Blade/i.test(mname)) {
      sm.color.setHex(0xff2214); sm.emissive.setHex(0xff1e10);
      if (/Taillights/i.test(mesh.name)) { sm.emissiveIntensity = 0.65; aetherRig.tailMat = sm; }
      else { sm.emissiveIntensity = 0.25; aetherRig.brakeMat = sm; }
    }
  });

  // Skulptierten Fahrer / Motorradfahrer an jedes Fahrzeug anbringen (wird im Cockpit ausgeblendet!)
  const cars: NsxRig[] = [
    nsxRig,
    civicRig,
    preludeRig,
    aetherRig,
    mx450Rig,
    cruiserRig,
    apexV10Rig,
    rallyGroupBRig,
    lemansLmhRig,
    muscleV8Rig,
    baja4x4Rig,
    gtr34Rig,
    rs911Gt3Rig,
    ironFangRig,
    skyRammerRig,
    regeraRig,
    gemeraRig,
  ];
  const drivers: THREE.Group[] = cars.map((rig) => {
    const swPos = new THREE.Vector3();
    rig.steeringWheel.getWorldPosition(swPos);
    const d = buildDriverFigure({
      isBike: !!rig.isBike,
      seatX: rig.cockpitX,
      cockpitY: rig.cockpitY,
      wheelZ: rig.isBike ? 0.34 : swPos.z,
    });
    rig.root.add(d);
    return d;
  });

  const swissWorld = buildSwissWorld(assets);
  const desertWorld = buildDesertWorld(assets);
  const jungleWorld = buildJungleWorld(assets);
  const arcticWorld = buildArcticWorld(assets);
  const cosmicWorld = buildCosmicWorld(assets);
  const endlessEnduroWorld = buildEndlessEnduroTrack(assets, { seed: 1337 }) as unknown as WorldRefs;
  const endlessStreetWorld = buildEndlessStreetCruise(assets, { seed: 2026, preset: "night" }) as unknown as WorldRefs;
  const astralisWorld = buildLunaDreamWorld(assets);
  const endlessTokyoWorld = buildEndlessTokyoExpressway(assets, { seed: 1995, enableRain: true }) as unknown as WorldRefs;
  const gt7ArenaWorld: Gt7ArenaWorldRefs = buildGt7ArenaWorld(assets);
  const endlessSkyLoopWorld = buildEndlessHotWheelsSkyLoop(assets, { seed: 4201 }) as unknown as WorldRefs;
  const endlessVolcanoWorld = buildEndlessHotWheelsVolcanoRing(assets, { seed: 4202 }) as unknown as WorldRefs;
  const endlessAmalfiWorld = buildEndlessAmalfiCoast(assets, { seed: 4203 }) as unknown as WorldRefs;
  const endlessRedwoodsWorld = buildEndlessPacificRedwoods(assets, { seed: 4204 }) as unknown as WorldRefs;
  const verticalStuntArenaWorld = buildVerticalStuntArena(assets, { seed: 4205 }) as unknown as WorldRefs;
  const nordkappStageWorld: StageWorldRefs = buildStageNordkappFjord(assets);
  const alpineStageWorld = createStageAlpineGrandTour(assets as unknown as Parameters<typeof createStageAlpineGrandTour>[0], { assetBaseUrl: `${BASE}models/` });

  const worlds: WorldRefs[] = [
    swissWorld,
    desertWorld,
    jungleWorld,
    arcticWorld,
    cosmicWorld,
    endlessEnduroWorld,
    endlessStreetWorld,
    astralisWorld,
    endlessTokyoWorld,
    gt7ArenaWorld,
    endlessSkyLoopWorld,
    endlessVolcanoWorld,
    endlessAmalfiWorld,
    endlessRedwoodsWorld,
    verticalStuntArenaWorld,
    nordkappStageWorld,
    alpineStageWorld as unknown as WorldRefs,
  ];

  const scene = new THREE.Scene();
  worlds.forEach((w, i) => { w.group.visible = i === 0; scene.add(w.group); });
  cars.forEach((c, i) => { c.root.visible = i === 0; scene.add(c.root); });

  const startFinishGate = buildStartFinishGate();
  scene.add(startFinishGate);

  let worldIdx = 0;
  let carIdx = 0;
  let trackMode: TrackMode = "circuit";
  let activeWorld: WorldRefs = worlds[0];
  let activeRig: NsxRig = cars[0];
  let currentRallyMode: RallyMode = "street";

  // Rundstrecken-Timer & Ziel-Logik
  let lapNum = 1;
  let lapTime = 0;
  let bestLap: number | null = null;
  let passedHalfway = false;
  let startGatePos = new THREE.Vector3();

  const positionStartGate = () => {
    const wid = WORLD_IDS[worldIdx];
    const isCircuitWorld = trackMode === "circuit" && !wid.startsWith("endless_") && wid !== "gt7_arena" && wid !== "vertical_stunt_arena";
    startFinishGate.visible = isCircuitWorld;
    lapNum = 1;
    lapTime = 0;
    bestLap = null;
    passedHalfway = false;
    if (!isCircuitWorld || !activeWorld.road.length) return;
    const sp = activeWorld.spawn.landstrasse;
    const h = activeWorld.spawn.heading.landstrasse;
    const fx = Math.sin(h), fz = Math.cos(h);
    // Gate 18m vor dem Startpunkt ueber die Fahrbahn stellen
    const gx = sp.x + fx * 18;
    const gz = sp.z + fz * 18;
    const gy = activeWorld.heightAt(gx, gz);
    startGatePos.set(gx, gy, gz);
    startFinishGate.position.set(gx, gy, gz);
    startFinishGate.rotation.set(0, h, 0);
  };

  const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.08, 2400);
  const post = new PostPipeline(canvas, scene, camera, activeWorld, assets);
  const spring = new SpringArmCamera(camera);
  const phys = new NsxPhysics(activeRig, activeWorld);
  const vfx = new NsxVfx(scene, activeRig, activeWorld.heightAt);
  const exhaustLocal = (rig: NsxRig): THREE.Vector3[] => {
    rig.root.updateMatrixWorld(true);
    const src = rig.exhausts && rig.exhausts.length ? rig.exhausts : [new THREE.Vector3(-0.42, 0.3, -2.1), new THREE.Vector3(0.42, 0.3, -2.1)];
    return src.slice(0, 4).map((v) => {
      const local = v.clone();
      // Exhaust anchors are stored in world space at load; convert into the vehicle root.
      rig.root.worldToLocal(local);
      if (!Number.isFinite(local.x) || local.length() > 8) local.set(v.x < 0 ? -0.42 : 0.42, 0.32, -2.05);
      return local;
    });
  };
  let vehicleVfx = new VehicleVfxAndAnim({ vehicleRoot: activeRig.root, exhaustOffsets: exhaustLocal(activeRig) });
  scene.add(vehicleVfx.group);
  const bodyBaseY = new Map<THREE.Object3D, number>();
  const rememberBodyY = (rig: NsxRig) => { if (!bodyBaseY.has(rig.body)) bodyBaseY.set(rig.body, rig.body.position.y); };
  rememberBodyY(activeRig);
  const bindVehicleVfx = (rig: NsxRig) => {
    vehicleVfx.dispose();
    vehicleVfx = new VehicleVfxAndAnim({ vehicleRoot: rig.root, exhaustOffsets: exhaustLocal(rig) });
    scene.add(vehicleVfx.group);
    rememberBodyY(rig);
  };
  const audio = new VtecAudio();
  const controls = new Controls();
  const unlockAudio = () => { try { audio.unlock(); } catch { /* Audio blockiert */ } };
  controls.onFirstInput = unlockAudio;
  unlockAudio();
  window.addEventListener("gamepadconnected", unlockAudio);
  window.addEventListener("keydown", unlockAudio);
  window.addEventListener("pointerdown", unlockAudio);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") unlockAudio();
  });

  const paintNames = Object.keys(PAINTS);
  let paintIdx = 0;
  let moodIdx = 0;
  const scales = [1, 1.25, 1.5];
  let scaleIdx = 0;
  let telemetry = false;
  const teleports = ["Landstrasse", "Doerfli", "Aussichtspunkt"];

  const STEER_AXIS = new THREE.Vector3(0, 0.375, 0.927).normalize();
  const steerQ = new THREE.Quaternion();
  let spinNode: THREE.Object3D = (activeRig.steeringWheel.getObjectByName("SteeringWheel_Spin") ?? activeRig.steeringWheel) as THREE.Object3D;
  let spinUsesLocalZ = !!activeRig.steeringWheel.getObjectByName("SteeringWheel_Spin");
  const refreshSpin = () => {
    const child = activeRig.steeringWheel.getObjectByName("SteeringWheel_Spin");
    spinNode = (child ?? activeRig.steeringWheel) as THREE.Object3D;
    spinUsesLocalZ = !!child;
  };
  const applySteerSpin = () => {
    if (activeRig.isBike) return;
    const a = -phys.steerAngle * 3.8;
    if (spinUsesLocalZ) spinNode.rotation.z = a;
    else spinNode.quaternion.copy(steerQ.setFromAxisAngle(STEER_AXIS, a));
  };

  // Dezentes Cockpit-Innenlicht (0 Draw Calls, 0 Schatten)
  const cockpitFill = new THREE.PointLight(0xdce8ff, 0.55, 2.2, 1.8);
  cockpitFill.visible = false;
  scene.add(cockpitFill);
  let lastGlassCockpit: boolean | null = null;

  const setGlassForCockpit = (cockpit: boolean) => {
    drivers[carIdx].visible = !cockpit;
    if (lastGlassCockpit === cockpit) return;
    lastGlassCockpit = cockpit;
    for (const m of activeRig.glassMeshes) {
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mm of mats) {
        const st = mm as THREE.MeshStandardMaterial;
        if (!/glass/i.test(st.name || "") && !st.transparent) continue;
        st.side = THREE.FrontSide;
        if (cockpit) { st.userData.baseOpacity ??= st.opacity || 0.64; st.opacity = 0.12; }
        else st.opacity = st.userData.baseOpacity ?? 0.64;
      }
    }
  };

  const syncAmbience = () => {
    const kind = WORLD_IDS[worldIdx];
    const amb: AmbienceKind =
      kind === "swiss" ? (post.mood === "Abendregen" ? "rain" : "swiss") :
      kind === "desert" ? "desert" :
      kind === "jungle" ? "jungle" :
      kind === "arctic" ? "arctic" :
      kind === "cosmic" ? "cosmic" :
      kind === "astralis" ? "astralis" :
      kind === "endless_enduro" ? "enduro" :
      kind === "endless_tokyo" ? "tokyo" :
      kind === "gt7_arena" || kind === "vertical_stunt_arena" ? "arena" :
      kind === "endless_hw_skyloop" ? "skyloop" :
      kind === "endless_hw_volcano" ? "volcano" :
      kind === "endless_amalfi" ? "amalfi" :
      kind === "endless_redwoods" ? "redwoods" :
      kind === "stage_nordkapp_fjord" ? "nordkapp" :
      kind === "stage_alpine_grand_tour" ? "swiss" :
      "street";
    audio.setAmbience(amb);
  };

  const syncRallyKit = () => {
    if (activeRig.isBike) {
      currentRallyMode = "street";
      return;
    }
    const cfg = rallyModeForWorld(WORLD_IDS[worldIdx], carIdx);
    const st = applyRallyMode(activeRig.root, cfg.mode, rallyAssets, {
      includeRoofLightPod: cfg.roofPod,
      includeMudflaps: cfg.mudflaps,
    });
    currentRallyMode = st.mode;
  };

  const applyMood = (i: number) => {
    moodIdx = (i + MOODS.length) % MOODS.length;
    post.setMood(MOODS[moodIdx]);
    syncAmbience();
  };
  const applyPaint = (i: number) => {
    paintIdx = (i + paintNames.length) % paintNames.length;
    if (carIdx < 3) activeRig.paint.color.setHex(PAINTS[paintNames[paintIdx]]);
  };
  const teleport = (name: "landstrasse" | "doerfli" | "aussicht") => {
    phys.place(activeWorld.spawn[name], activeWorld.spawn.heading[name]);
  };

  const switchCar = (idx: number, announce = true) => {
    const next = (idx + cars.length) % cars.length;
    if (next === carIdx) return;
    activeRig.root.visible = false;
    carIdx = next;
    activeRig = cars[carIdx];
    activeRig.root.visible = true;
    phys.rig = activeRig;
    vfx.setRig(activeRig, carIdx === 3);
    bindVehicleVfx(activeRig);
    audio.setMode(CAR_AUDIO[carIdx]);
    refreshSpin();
    syncRallyKit();
    lastGlassCockpit = null;
    setGlassForCockpit(spring.isCockpit);
    hud.setPowerBadge(CAR_BADGES[carIdx] ?? "VTEC");
    if (announce) hud.banner(CAR_LABELS[carIdx].toUpperCase());
  };

  const switchWorld = async (idx: number, announce = true) => {
    const next = (idx + worlds.length) % worlds.length;
    if (next === worldIdx) return;
    activeWorld.group.visible = false;
    worldIdx = next;
    activeWorld = worlds[worldIdx];
    activeWorld.group.visible = true;
    phys.world = activeWorld;
    vfx.setWorld(activeWorld.heightAt);
    syncRallyKit();
    teleport("landstrasse");
    positionStartGate();
    if (isStageWorld(WORLD_IDS[worldIdx])) {
      trackMode = "stage";
      if (!hud.startOpen) startActiveStage(!announce);
      else stageRace.stop();
    } else {
      stageRace.stop();
    }
    if (announce) hud.banner(WORLD_LABELS[worldIdx].toUpperCase());
    await post.setWorld(activeWorld, WORLD_IDS[worldIdx]);
    syncAmbience();
  };

  const stageRace = new StageRaceManager();
  const isStageWorld = (k: WorldKind) => k === "stage_nordkapp_fjord" || k === "stage_alpine_grand_tour";
  const startActiveStage = (skipCd = false) => {
    const k = WORLD_IDS[worldIdx];
    if (k === "stage_nordkapp_fjord") {
      stageRace.start(nordkappStageWorld.stageTitle, nordkappStageWorld.stageLengthMeters, skipCd);
    } else if (k === "stage_alpine_grand_tour") {
      stageRace.start("Gotthard-Klausen Grand Tour · 8.5 km", alpineStageWorld.stageLengthM, skipCd);
    } else {
      stageRace.stop();
    }
  };

  const hud = new Hud({
    worlds: WORLD_LABELS,
    cars: CAR_LABELS,
    moods: MOODS,
    paints: paintNames,
    teleports,
    scales,
    endlessEntries: ENDLESS_ENTRIES,
    circuitEntries: CIRCUIT_ENTRIES,
    stageEntries: STAGE_ENTRIES,
    getTrackMode: () => trackMode,
    setTrackMode: (m) => { trackMode = m; positionStartGate(); },
    getWorld: () => worldIdx,
    setWorld: (i) => { void switchWorld(i, true); },
    getCar: () => carIdx,
    setCar: (i) => switchCar(i, true),
    getMood: () => moodIdx,
    setMood: (i) => { applyMood(i); hud.banner(MOODS[moodIdx].toUpperCase()); },
    getPaint: () => paintIdx,
    setPaint: applyPaint,
    teleport: (i) => { teleport((["landstrasse", "doerfli", "aussicht"] as const)[i]); hud.banner(teleports[i].toUpperCase()); },
    getScale: () => scaleIdx,
    setScale: (i) => { scaleIdx = i; hud.setScale(scales[i]); },
    getTelemetry: () => telemetry,
    setTelemetry: (v) => { telemetry = v; },
    onStartDrive: () => {
      const sel = hud.getMenuLaunchSelection();
      trackMode = sel.trackMode;
      if (sel.worldIdx !== worldIdx) void switchWorld(sel.worldIdx, false);
      if (spring.mode === "Showcase") spring.setMode("Verfolger Nah");
      positionStartGate();
      if (isStageWorld(WORLD_IDS[worldIdx])) {
        teleport("landstrasse");
        startActiveStage(false);
      } else {
        stageRace.stop();
        hud.banner(trackMode === "endless" ? "ENDLOS-MODUS · GUTE FAHRT" : "RUNDSTRECKE · AUF DIE PLAETZE");
      }
    },
  });
  hud.setScale(1);

  teleport("landstrasse");
  positionStartGate();
  syncAmbience();

  const q = new URLSearchParams(location.search);
  const qa = q.get("qa");
  if (qa === "4") applyMood(2); else if (qa === "3") applyMood(1); else applyMood(0);
  const wParam = q.get("world") as WorldKind | null;
  if (wParam && WORLD_IDS.includes(wParam)) await switchWorld(WORLD_IDS.indexOf(wParam), false);
  const cParam = q.get("car") as CarId | null;
  if (cParam && CAR_IDS.includes(cParam)) switchCar(CAR_IDS.indexOf(cParam), false);

  // Startmenue beim normalen Start oeffnen (im QA-Lauf oder mit ?world= direkt ausgeblendet!)
  if (!qa && !wParam && !cParam && !q.get("nostart")) {
    hud.openStartMenu();
  }

  let frozen = false;
  let roadFollow = false;
  let time = 0;
  let fps = 60;
  let fpsAcc = 0, fpsFrames = 0;
  let lastBackfire = 0;

  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    post.resize();
  });

  let lastT = performance.now();
  let lastCalls = 0, lastTris = 0;

  function frame() {
    requestAnimationFrame(frame);
    const nowT = performance.now(); const dt = Math.min((nowT - lastT) / 1000, 0.5); lastT = nowT;
    time += dt;
    const inp = controls.poll(hud.anyMenuOpen);
    if (
      inp.gamepadInput ||
      inp.anyPressed ||
      controls.menuConfirm ||
      controls.menuUp ||
      controls.menuDown ||
      controls.menuLeft ||
      controls.menuRight ||
      controls.menuBack ||
      audio.isSuspended()
    ) {
      unlockAudio();
    }
    if (inp.startMenuPressed) hud.toggleStartMenu();
    if (inp.gmPressed) hud.toggleGm();
    if (hud.startOpen) hud.startNav(controls.menuUp, controls.menuDown, controls.menuLeft, controls.menuRight, controls.menuConfirm, controls.menuBack);
    else if (hud.gmOpen) hud.gmNav(controls.menuUp, controls.menuDown, controls.menuLeft, controls.menuRight, controls.menuConfirm, controls.menuBack);

    if (!hud.anyMenuOpen) {
      if (inp.cameraPressed) { spring.cycle(); hud.banner(CAM_LABEL[spring.mode].toUpperCase()); }
      if (inp.carPrevPressed) switchCar(carIdx - 1, true);
      if (inp.carNextPressed) switchCar(carIdx + 1, true);
      if (inp.carSelect >= 0 && inp.carSelect < cars.length) switchCar(inp.carSelect, true);
      if (inp.worldPrevPressed) void switchWorld(worldIdx - 1, true);
      if (inp.worldNextPressed) void switchWorld(worldIdx + 1, true);
    }

    if (hud.stageFinishOpen) {
      if (controls.menuConfirm) {
        teleport("landstrasse");
        startActiveStage(false);
      } else if (controls.menuBack) {
        stageRace.stop();
        hud.openStartMenu();
      }
    } else if (stageRace.isFrozenByCountdown && controls.menuConfirm) {
      stageRace.skipCountdown();
    }

    if (!frozen && !hud.startOpen && !hud.stageFinishOpen && !stageRace.isFrozenByCountdown) {
      phys.nitrousMul = vehicleVfx.nitrous.boostForceMultiplier;
      const steps = Math.max(1, Math.ceil(dt / (1 / 60)));
      for (let i = 0; i < steps; i++) phys.update(dt / steps, inp);
      if (roadFollow) {
        const near = activeWorld.roadDistance(phys.pos.x, phys.pos.z);
        const p = activeWorld.road[near.idx];
        const fx = Math.sin(phys.heading), fz = Math.cos(phys.heading);
        const along = fx * p.tx + fz * p.tz >= 0 ? 1 : -1;
        const spd = Math.hypot(phys.vx, phys.vz);
        phys.pos.x = p.x; phys.pos.z = p.z;
        phys.pos.y = activeWorld.heightAt(p.x, p.z);
        phys.heading = Math.atan2(p.tx * along, p.tz * along);
        phys.vx = Math.sin(phys.heading) * spd;
        phys.vz = Math.cos(phys.heading) * spd;
      }

      // Rundstrecken-Ziel- & Rundenzeit-Auswertung
      if (startFinishGate.visible) {
        lapTime += dt;
        const distToGate = Math.hypot(phys.pos.x - startGatePos.x, phys.pos.z - startGatePos.z);
        if (distToGate > 85) passedHalfway = true;
        if (passedHalfway && distToGate < 12 && lapTime > 8) {
          if (bestLap === null || lapTime < bestLap) bestLap = lapTime;
          const m = Math.floor(lapTime / 60), s = Math.floor(lapTime % 60), cs = Math.floor((lapTime - Math.floor(lapTime)) * 100);
          hud.banner(`ZIEL · RUNDE ${lapNum} — ${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`);
          lapNum++;
          lapTime = 0;
          passedHalfway = false;
        }
      }
    }
    phys.applyToRig();
    applySteerSpin();
    setGlassForCockpit(spring.isCockpit);
    cockpitFill.visible = spring.isCockpit;
    if (spring.isCockpit) {
      const fx = Math.sin(phys.heading), fz = Math.cos(phys.heading);
      const rx = Math.cos(phys.heading), rz = -Math.sin(phys.heading);
      cockpitFill.position.set(
        phys.pos.x + rx * activeRig.cockpitX + fx * 0.02,
        phys.pos.y + activeRig.cockpitY + 0.08,
        phys.pos.z + rz * activeRig.cockpitX + fz * 0.02,
      );
    }

    activeWorld.update(dt, phys.pos);
    const kind = WORLD_IDS[worldIdx];
    const night =
      kind === "endless_tokyo" ? 0.96 :
      kind === "endless_street" ? 0.94 :
      kind === "cosmic" ? 0.92 :
      kind === "astralis" ? 0.85 :
      kind === "arctic" ? 0.80 :
      kind === "endless_hw_volcano" ? 0.72 :
      kind === "endless_amalfi" ? 0.35 :
      kind === "gt7_arena" ? 0.25 :
      kind === "endless_enduro" || kind === "endless_redwoods" ? 0.22 :
      kind === "jungle" ? 0.15 :
      kind === "desert" || kind === "endless_hw_skyloop" || kind === "vertical_stunt_arena" ? 0.0 :
      (post.mood === "Alpentag" ? 0 : post.mood === "Goldener Abend" ? 0.7 : 1);
    const wetness =
      kind === "endless_tokyo" ? 0.95 :
      kind === "endless_street" ? 0.86 :
      kind === "astralis" ? 0.85 :
      kind === "cosmic" || kind === "endless_enduro" ? 0.78 :
      kind === "jungle" ? 0.72 :
      kind === "arctic" ? 0.66 :
      kind === "endless_redwoods" ? 0.56 :
      kind === "endless_hw_volcano" ? 0.32 :
      kind === "gt7_arena" ? 0.28 :
      kind === "vertical_stunt_arena" ? 0.24 :
      kind === "endless_amalfi" ? 0.22 :
      kind === "endless_hw_skyloop" ? 0.18 :
      kind === "desert" ? 0.12 :
      post.def.wetness;
    const headScale =
      kind === "endless_tokyo" ? 1.65 :
      kind === "endless_street" ? 1.60 :
      kind === "cosmic" ? 1.50 :
      kind === "arctic" ? 1.48 :
      kind === "astralis" ? 1.45 :
      kind === "endless_hw_volcano" ? 1.32 :
      kind === "endless_enduro" || kind === "endless_redwoods" ? 0.55 :
      kind === "gt7_arena" || kind === "endless_amalfi" ? 0.50 :
      kind === "jungle" ? 0.45 :
      kind === "desert" || kind === "endless_hw_skyloop" || kind === "vertical_stunt_arena" ? 0.22 :
      post.def.headlights;
    const vfxSurface: VfxSurface =
      kind === "endless_tokyo" || kind === "endless_street" ? "rain" :
      kind === "arctic" ? "snow" :
      kind === "desert" ? "dirt" :
      kind === "endless_enduro" ? "gravel" :
      wetness > 0.62 ? "wet" :
      phys.surface === "grass" ? "grass" :
      phys.surface === "cobble" ? "cobble" :
      "asphalt";
    vehicleVfx.update(dt, {
      position: phys.pos,
      heading: phys.heading,
      speedKmh: phys.kmh,
      throttle: inp.throttle,
      brake: inp.brake,
      steer: inp.steer,
      gear: phys.reversing ? -1 : phys.gear,
      rpm: phys.rpm,
      slipRatio: Math.max(phys.slipRear, phys.driftBlend, inp.handbrake ? 0.55 : 0),
      surface: vfxSurface,
      nitrousPressed: Boolean(inp.nitrous) && !hud.startOpen && !hud.stageFinishOpen,
      grounded: true,
      verticalVelocityMs: 0,
      backfireTrigger: phys.backfire > 0,
      darkOrTunnel: night > 0.4,
      cameraPosition: camera.position,
    });
    phys.nitrousMul = vehicleVfx.nitrous.boostForceMultiplier;
    rememberBodyY(activeRig);
    const baseBodyY = bodyBaseY.get(activeRig.body) ?? 0;
    activeRig.body.rotation.x += vehicleVfx.chassis.pitchRad;
    activeRig.body.rotation.z += vehicleVfx.chassis.rollRad;
    activeRig.body.position.y = baseBodyY + vehicleVfx.chassis.heaveM;
    hud.setNitrous(vehicleVfx.nitrous.tank, vehicleVfx.nitrous.active, hud.startOpen);
    audio.setNitrous(vehicleVfx.nitrous.active);
    vfx.update(phys, night, wetness, headScale);
    if (hud.startOpen) {
      spring.setMode("Showcase");
      spring.showcaseAngle = -0.62 + Math.sin(time * 0.28) * 0.28;
      spring.showcaseDist = activeRig.isBike ? 3.5 : 5.3;
      spring.showcaseHeight = activeRig.isBike ? 1.18 : 1.46;
      spring.showcaseFov = 38;
    }
    post.updateShadow(phys.pos);
    spring.update(
      dt, phys.pos, phys.heading, phys.kmh, phys.driftAngle, activeWorld.heightAt, time,
      phys.bodyPitch, phys.bodyRoll, activeRig.cockpitX, activeRig.cockpitY,
      activeRig.cockpitZ ?? -0.30, activeRig.cockpitLookY ?? 0.62,
      activeRig.hoodY ?? 1.10, activeRig.hoodZ ?? 0.88, activeRig.chaseDistScale ?? 1.0,
    );
    if (vehicleVfx.nitrous.fovKickDeg > 0.01) {
      camera.fov += vehicleVfx.nitrous.fovKickDeg;
      camera.updateProjectionMatrix();
    }
    post.updateRain(dt, camera.position);

    if (phys.backfire > 0 && time - lastBackfire > 0.2) { audio.pop(); lastBackfire = time; }
    const driftAmt = phys.drifting ? Math.min(1, Math.abs(phys.driftAngle) / 25) : 0;
    audio.update(dt, phys.rpm, inp.throttle, phys.kmh, driftAmt, !frozen && !hud.startOpen, wetness);

    post.render();
    lastCalls = post.renderer.info.render.calls;
    lastTris = post.renderer.info.render.triangles;

    fpsAcc += dt; fpsFrames++;
    if (fpsAcc >= 0.5) { fps = fpsFrames / fpsAcc; fpsAcc = 0; fpsFrames = 0; }
    hud.updateLap(startFinishGate.visible && !hud.startOpen, lapNum, lapTime, bestLap);
    if (kind === "gt7_arena" && !hud.startOpen) {
      const st = gt7ArenaWorld.getArenaHudState();
      hud.updateArena(true, st.knockouts, st.smashedProps, st.totalProps);
    } else {
      hud.updateArena(false, 0, 0, 48);
    }
    if (isStageWorld(kind)) {
      const progM =
        kind === "stage_nordkapp_fjord"
          ? nordkappStageWorld.progressAt(phys.pos.x, phys.pos.z)
          : alpineStageWorld.getStageState(phys.pos).distanceM;
      const stStage = stageRace.update(dt, progM, phys.kmh);
      if (kind === "stage_nordkapp_fjord") nordkappStageWorld.setStartLightState(stStage.lightState);
      hud.updateStage(stStage, hud.startOpen);
    } else {
      hud.updateStage(stageRace.update(0, 0, 0), true);
    }
    hud.update(dt, phys.rpm, phys.kmh, phys.gear, phys.reversing, phys.vtec, phys.driftAngle, CAM_LABEL[spring.mode], telemetry, lastCalls, lastTris, fps);
  }

  // QA-Schnittstelle nur im DEV-Build (Release-Hygiene: 0 QA-Globals in dist/)
  if (import.meta.env.DEV) {
    const qaApi = {
      ready: true,
      get carSource() { return activeRig.source; },
      get carTriangles() { return activeRig.triangles; },
      get steeringFallback() { return activeRig.steeringFallback; },
      assets: assets.report,
      envSource: post.envSource,
      get worldStats() { return activeWorld.stats; },
      setStartMenu: (open: boolean) => { if (open) hud.openStartMenu(); else hud.closeStartMenu(); },
      setTrackMode: (m: TrackMode) => { trackMode = m; positionStartGate(); hud.refreshStartMenu(); },
      setWorld: (w: WorldKind) => { hud.closeStartMenu(); return switchWorld(WORLD_IDS.indexOf(w), false); },
      setCar: (c: CarId) => { hud.closeStartMenu(); switchCar(CAR_IDS.indexOf(c), false); },
      setMood: (m: Mood) => { const i = MOODS.indexOf(m); if (i >= 0) applyMood(i); },
      setCamera: (m: CamMode) => spring.setMode(m),
      setShowcase: (angle: number, dist: number, height: number, fov = 38) => {
        spring.setMode("Showcase"); spring.showcaseAngle = angle; spring.showcaseDist = dist; spring.showcaseHeight = height; spring.showcaseFov = fov;
      },
      placeCar: (where: "landstrasse" | "doerfli" | "aussicht", offsetS = 0) => {
        teleport(where);
        if (offsetS) {
          const road = activeWorld.road;
          const near = activeWorld.roadDistance(phys.pos.x, phys.pos.z);
          let i = near.idx;
          let left = Math.abs(offsetS);
          const dir = offsetS >= 0 ? 1 : -1;
          while (left > 0) {
            const ni = (i + dir + road.length) % road.length;
            left -= Math.hypot(road[ni].x - road[i].x, road[ni].z - road[i].z);
            i = ni;
          }
          const p = road[i];
          const h = Math.atan2(p.tx, p.tz);
          phys.place(new THREE.Vector3(p.x, p.y, p.z), h);
        }
      },
      setPose: (x: number, z: number, heading: number) => phys.place(new THREE.Vector3(x, activeWorld.heightAt(x, z), z), heading),
      setFrozen: (f: boolean) => { frozen = f; },
      setRoadFollow: (f: boolean) => { roadFollow = f; },
      setSpeed: (kmh: number) => {
        const u = kmh / 3.6;
        phys.vx = Math.sin(phys.heading) * u;
        phys.vz = Math.cos(phys.heading) * u;
        phys.speed = u;
      },
      setSteer: (rad: number) => {
        phys.steerAngle = rad;
        if (activeRig.isBike) {
          const maxLean = activeRig.maxLeanRad ?? 0.489;
          const speedFactor = THREE.MathUtils.clamp(Math.abs(phys.speed) / 16, 0, 1);
          phys.bodyRoll = THREE.MathUtils.clamp((rad / 0.34) * maxLean * (0.28 + 0.72 * speedFactor), -maxLean, maxLean);
        }
      },
      setPaint: (name: string) => { const i = paintNames.indexOf(name); if (i >= 0) applyPaint(i); },
      setHudVisible: (v: boolean) => { hud.root.style.display = v ? "block" : "none"; },
      setTelemetry: (v: boolean) => { telemetry = v; },
      info: () => ({
        calls: lastCalls, triangles: lastTris, fps,
        world: WORLD_IDS[worldIdx],
        car: CAR_IDS[carIdx],
        trackMode,
        driverVisible: drivers[carIdx].visible,
        rallyMode: currentRallyMode,
        x: phys.pos.x, y: phys.pos.y, z: phys.pos.z, heading: phys.heading, kmh: phys.kmh, rpm: phys.rpm, gear: phys.gear,
        camera: spring.mode, mood: post.mood, steerAngle: phys.steerAngle,
      }),
      village: () => ({ x: activeWorld.villageCenter.x, z: activeWorld.villageCenter.z }),
      spawn: () => ({
        landstrasse: activeWorld.spawn.landstrasse.toArray(), doerfli: activeWorld.spawn.doerfli.toArray(), aussicht: activeWorld.spawn.aussicht.toArray(),
        heading: activeWorld.spawn.heading,
      }),
      roadPoint: (frac: number) => { const p = activeWorld.road[Math.floor(frac * activeWorld.road.length) % activeWorld.road.length]; return { x: p.x, z: p.z, h: Math.atan2(p.tx, p.tz) }; },
    };
    (window as unknown as { __NSX_QA__: typeof qaApi }).__NSX_QA__ = qaApi;
    (window as unknown as { __DBG__: unknown }).__DBG__ = { scene, get rig() { return activeRig; }, camera, get world() { return activeWorld; }, phys };
  }

  loading.remove();
  frame();
}

boot().catch((e) => {
  console.error(e);
  const l = document.getElementById("loading");
  if (l) l.textContent = "LADEN FEHLGESCHLAGEN";
});
