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
import { buildStageFoldlineRidge, FoldlineWorldRefs } from "./world/stageFoldlineRidge";
import { createStageAlpineGrandTour } from "./world/stageAlpineGrandTour";
import { StageRaceManager } from "./world/stageRaceManager";
import { loadNsx, loadBike, NsxRig, PAINTS } from "./vehicle/nsxModel";
import { buildDriverFigure } from "./vehicle/driverFigure";
import { loadRallyKitAssets, applyRallyMode, RallyMode } from "./vehicle/rallyKit";
import { NsxPhysics } from "./vehicle/nsxPhysics";
import { NsxVfx } from "./vehicle/nsxVfx";
import { VehicleVfxAndAnim, ensureRoadsideSnowCover, type VfxSurface } from "./vehicle/vehicleVfxAndAnim";
import { VtecAudio, EngineAudioMode, AmbienceKind } from "./audio/vtecAudio";
import { SpringArmCamera, CamMode, getCamLabel } from "./camera/springArmCamera";
import { PostPipeline, Mood, MOODS, WorldKind } from "./render/postPipeline";
import { Controls } from "./input/controls";
import { Hud, TrackMode, StartMenuEntry } from "./ui/hud";
import { ProfiStartMenu, StartMenuTab } from "./ui/startMenu";
import { ApexLang } from "./ui/apexI18n";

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
  "stage_foldline_ridge",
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
  "GT-Stunt & Destruction Arena",
  "Endlos · Sky-Loop Canyon",
  "Endlos · Volcano Magma",
  "Endlos · Amalfi Kueste",
  "Endlos · Redwood Wald",
  "Vertical Sky-Stunt Arena",
  "Etappe · Nordkapp Fjord-Pass · 8.0 km",
  "Etappe · Gotthard-Klausen · 8.5 km",
  "Foldline Ridge (Nur 2-Rad)",
];

const ENDLESS_ENTRIES: StartMenuEntry[] = [
  { worldIdx: 9, label: "GT-Stunt & Destruction Arena" },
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
  { worldIdx: 9, label: "GT-Stunt & Destruction Arena" },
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
  { worldIdx: 17, label: "Foldline Ridge (Nur 2-Rad) · 7.0 km" },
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
  "R34 Twin-Turbo Coupe",
  "Track-Flat6 Coupe",
  "Iron-Fang V8 Demolition",
  "Sky-Rammer V8 Derby",
  "Nordic Hyper-V8 Megacar",
  "Nordic Mega-GT Quattro",
];
const CAR_BADGES = [
  "APEX-T",
  "APEX-R",
  "APEX-S",
  "WARP",
  "ENDURO",
  "V-TWIN",
  "V10 GT",
  "TURBO",
  "LMH",
  "V8",
  "4X4",
  "TT-6",
  "FLAT6",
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
    loadNsx(`${BASE}models/apex_na2_coupe.glb`),
    loadNsx(`${BASE}models/apex_ek9_hatch.glb`),
    loadNsx(`${BASE}models/apex_sport_22_coupe.glb`),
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
    loadBike(`${BASE}models/apex_vtwin_cruiser.glb`, {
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
    loadNsx(`${BASE}models/apex_r34_coupe.glb`),
    loadNsx(`${BASE}models/apex_track_flat6.glb`),
    loadNsx(`${BASE}models/car_derby_iron_fang_aaa.glb`),
    loadNsx(`${BASE}models/car_derby_sky_rammer_aaa.glb`),
    loadNsx(`${BASE}models/apex_hyper_v8.glb`),
    loadNsx(`${BASE}models/apex_mega_gt_quattro.glb`),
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
  const foldlineStageWorld: FoldlineWorldRefs = buildStageFoldlineRidge(assets);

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
    foldlineStageWorld,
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
    const isCircuitWorld = trackMode === "circuit" && !wid.startsWith("endless_") && wid !== "gt7_arena" && wid !== "vertical_stunt_arena" && wid !== "stage_nordkapp_fjord" && wid !== "stage_alpine_grand_tour" && wid !== "stage_foldline_ridge";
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
    {
      const k = WORLD_IDS[worldIdx];
      vehicleVfx.setSnowBiome(k === "arctic" || k === "stage_alpine_grand_tour");
    }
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
      kind === "stage_foldline_ridge" ? "swiss" :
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
    spring.reset();
  };

  const TWO_WHEEL_INDICES = [4, 5]; // MX 450 Enduro & V-Twin 1800 Cruiser (existing Motorcycles only!)
  const getAllowedCarIndices = (wIdx: number): number[] =>
    WORLD_IDS[wIdx] === "stage_foldline_ridge" ? TWO_WHEEL_INDICES : cars.map((_, i) => i);

  const switchCar = (idx: number, announce = true) => {
    let next = (idx + cars.length) % cars.length;
    const allowed = getAllowedCarIndices(worldIdx);
    if (!allowed.includes(next)) next = allowed[0];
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
    hud.setPowerBadge(CAR_BADGES[carIdx] ?? "APEX");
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
    {
      const k = WORLD_IDS[worldIdx];
      vehicleVfx.setSnowBiome(k === "arctic" || k === "stage_alpine_grand_tour");
      ensureRoadsideSnowCover(activeWorld, k);
    }
    const allowedForWorld = getAllowedCarIndices(worldIdx);
    if (!allowedForWorld.includes(carIdx)) {
      switchCar(allowedForWorld[0], false);
    }
    syncRallyKit();
    teleport("landstrasse");
    if (isStageWorld(WORLD_IDS[worldIdx])) {
      trackMode = "stage";
      positionStartGate();
      if (!startMenu.open) startActiveStage(!announce);
      else stageRace.stop();
    } else {
      positionStartGate();
      stageRace.stop();
    }
    if (announce) hud.banner(WORLD_LABELS[worldIdx].toUpperCase());
    await post.setWorld(activeWorld, WORLD_IDS[worldIdx]);
    syncAmbience();
  };

  const stageRace = new StageRaceManager();
  const isStageWorld = (k: WorldKind) => k === "stage_nordkapp_fjord" || k === "stage_alpine_grand_tour" || k === "stage_foldline_ridge";
  const startActiveStage = (skipCd = false) => {
    const k = WORLD_IDS[worldIdx];
    if (k === "stage_nordkapp_fjord") {
      stageRace.start(nordkappStageWorld.stageTitle, nordkappStageWorld.stageLengthMeters, skipCd);
    } else if (k === "stage_alpine_grand_tour") {
      stageRace.start("Gotthard-Klausen Grand Tour · 8.5 km", alpineStageWorld.stageLengthM, skipCd);
    } else if (k === "stage_foldline_ridge") {
      stageRace.start(foldlineStageWorld.stageTitle, foldlineStageWorld.stageLengthMeters, skipCd);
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

  let showcaseUserYaw = -0.62;
  const startMenu = new ProfiStartMenu({
    endlessEntries: ENDLESS_ENTRIES,
    circuitEntries: CIRCUIT_ENTRIES,
    stageEntries: STAGE_ENTRIES,
    cars: CAR_LABELS,
    paints: paintNames,
    getWorld: () => worldIdx,
    setWorld: (i) => { void switchWorld(i, false); },
    getTrackMode: () => trackMode,
    setTrackMode: (m) => { trackMode = m; positionStartGate(); },
    getCar: () => carIdx,
    setCar: (i) => { switchCar(i, false); },
    getPaint: () => paintIdx,
    setPaint: (i) => { applyPaint(i); },
    onStartDrive: (sel) => {
      trackMode = sel.trackMode;
      spring.showcaseLateralOffset = 0;
      if (spring.mode === "Showcase") spring.setMode("Verfolger Nah");
      camera.aspect = Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight);
      camera.updateProjectionMatrix();
      post.resize();
      const finishStart = () => {
        positionStartGate();
        if (isStageWorld(WORLD_IDS[worldIdx])) {
          teleport("landstrasse");
          startActiveStage(false);
        } else {
          stageRace.stop();
          hud.banner(trackMode === "endless" ? "ENDLOS-MODUS · GUTE FAHRT" : "RUNDSTRECKE · AUF DIE PLAETZE");
        }
      };
      if (sel.worldIdx !== worldIdx) {
        void switchWorld(sel.worldIdx, false).then(finishStart);
      } else {
        finishStart();
      }
    },
    onVolumeChange: (vol01) => { audio.setMasterVolume(vol01); },
    onGraphicsChange: (preset) => {
      const dprCap = post.isAndroidWebView
        ? (preset === "high" ? 1.5 : preset === "balanced" ? 1.25 : 1.0)
        : (preset === "high" ? 2.0 : preset === "balanced" ? 1.5 : 1.0);
      post.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
      post.resize();
    },
    onRotateShowcase: (deltaRad) => { showcaseUserYaw += deltaRad; },
    getAllowedCarIndices,
    getWorldLockBadge: (wIdx, lang) =>
      WORLD_IDS[wIdx] === "stage_foldline_ridge"
        ? (lang === "en" ? "Motorbikes Only" : "Nur Toeff")
        : null,
    getWorldLabel: (wIdx, lang, fallback) =>
      WORLD_IDS[wIdx] === "stage_foldline_ridge"
        ? (lang === "en" ? "Foldline Ridge (Motorbikes Only) · 7.0 km" : "Foldline Ridge (Nur Toeff) · 7.0 km")
        : fallback,
    onOpenStateChange: (isOpen) => {
      hud.root.classList.toggle("menu-open", isOpen);
      if (!isOpen) spring.showcaseLateralOffset = 0;
    },
  });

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
    startMenu.openMenu("play");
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
    const nowT = performance.now(); const dt = Math.max(0.0001, Math.min((nowT - lastT) / 1000, 0.1)); lastT = nowT;
    time += dt;
    const anyMenuOpen = startMenu.open || hud.anyMenuOpen;
    const inp = controls.poll(anyMenuOpen);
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
    if (inp.startMenuPressed) startMenu.toggleMenu();
    if (inp.gmPressed) hud.toggleGm();
    if (startMenu.open) {
      startMenu.navigate(controls.menuUp, controls.menuDown, controls.menuLeft, controls.menuRight, controls.menuConfirm, controls.menuBack, controls.menuTabPrev, controls.menuTabNext);
      if (Math.abs(controls.menuRotateX) > 0.01) showcaseUserYaw += controls.menuRotateX * dt * 2.1;
    } else if (hud.gmOpen) {
      hud.gmNav(controls.menuUp, controls.menuDown, controls.menuLeft, controls.menuRight, controls.menuConfirm, controls.menuBack);
    }

    if (!anyMenuOpen) {
      if (inp.cameraPressed) { spring.cycle(); hud.banner(getCamLabel(spring.mode, activeRig.isBike).toUpperCase()); }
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
        startMenu.openMenu("play");
      }
    } else if (stageRace.isFrozenByCountdown && controls.menuConfirm) {
      stageRace.skipCountdown();
    }

    if (!frozen && !startMenu.open && !hud.stageFinishOpen && !stageRace.isFrozenByCountdown) {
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
      kind === "arctic" || kind === "stage_alpine_grand_tour" ? "snow" :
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
      nitrousPressed: Boolean(inp.nitrous) && !startMenu.open && !hud.stageFinishOpen,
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
    hud.setNitrous(vehicleVfx.nitrous.tank, vehicleVfx.nitrous.active, startMenu.open);
    audio.setNitrous(vehicleVfx.nitrous.active);
    vfx.update(phys, night, wetness, headScale);
    if (startMenu.open) {
      spring.setMode("Showcase");
      spring.showcaseAngle = showcaseUserYaw + Math.sin(time * 0.22) * 0.08;
      spring.showcaseDist = activeRig.isBike ? 3.6 : 5.4;
      spring.showcaseHeight = activeRig.isBike ? 1.18 : 1.42;
      spring.showcaseFov = 38;
      // Shift lookAt left so the 3D Hero Vehicle sits cleanly on the open right half (~68-73% X)!
      spring.showcaseLateralOffset = activeRig.isBike ? -0.95 : -1.42;
    }
    post.updateShadow(phys.pos);
    const isBikeFpp = spring.isCockpit && Boolean(activeRig.isBike) && !startMenu.open;
    if (activeRig.fppHandlebar) activeRig.fppHandlebar.visible = isBikeFpp;
    if (activeRig.isBike && drivers[carIdx]) drivers[carIdx].visible = !isBikeFpp;
    const dirtVib = activeWorld.surfaceAt(phys.pos.x, phys.pos.z) === "asphalt" ? 0.25 : 0.85;
    spring.update(
      dt, phys.pos, phys.heading, phys.kmh, phys.driftAngle, activeWorld.heightAt, time,
      phys.bodyPitch, phys.bodyRoll, activeRig.cockpitX, activeRig.cockpitY,
      activeRig.cockpitZ ?? -0.30, activeRig.cockpitLookY ?? 0.62,
      activeRig.hoodY ?? 1.10, activeRig.hoodZ ?? 0.88, activeRig.chaseDistScale ?? 1.0,
      { isBike: Boolean(activeRig.isBike), slopePitch: phys.slopePitch, suspDip: phys.suspDip, dirtVib },
    );
    if (vehicleVfx.nitrous.fovKickDeg > 0.01) {
      camera.fov += vehicleVfx.nitrous.fovKickDeg;
      camera.updateProjectionMatrix();
    }
    post.updateRain(dt, camera.position);
    post.setMotionBlur(phys.kmh, vehicleVfx.nitrous.active, startMenu.open);

    if (phys.backfire > 0 && time - lastBackfire > 0.2) { audio.pop(); lastBackfire = time; }
    const driftAmt = phys.drifting ? Math.min(1, Math.abs(phys.driftAngle) / 25) : 0;
    audio.update(dt, phys.rpm, inp.throttle, phys.kmh, driftAmt, !frozen && !startMenu.open, wetness);

    post.render();
    lastCalls = post.renderer.info.render.calls;
    lastTris = post.renderer.info.render.triangles;

    fpsAcc += dt; fpsFrames++;
    if (fpsAcc >= 0.5) { fps = fpsFrames / fpsAcc; fpsAcc = 0; fpsFrames = 0; }
    hud.updateLap(startFinishGate.visible && !startMenu.open, lapNum, lapTime, bestLap);
    if (kind === "gt7_arena" && !startMenu.open) {
      const st = gt7ArenaWorld.getArenaHudState();
      hud.updateArena(true, st.knockouts, st.smashedProps, st.totalProps);
    } else {
      hud.updateArena(false, 0, 0, 48);
    }
    if (isStageWorld(kind)) {
      const progM =
        kind === "stage_nordkapp_fjord"
          ? nordkappStageWorld.progressAt(phys.pos.x, phys.pos.z)
          : kind === "stage_foldline_ridge"
            ? foldlineStageWorld.progressAt(phys.pos.x, phys.pos.z)
            : alpineStageWorld.getStageState(phys.pos).distanceM;
      const stStage = stageRace.update(dt, progM, phys.kmh);
      if (kind === "stage_nordkapp_fjord") nordkappStageWorld.setStartLightState(stStage.lightState);
      if (kind === "stage_foldline_ridge") foldlineStageWorld.setStartLightState(stStage.lightState);
      hud.updateStage(stStage, startMenu.open);
    } else {
      hud.updateStage(stageRace.update(0, 0, 0), true);
    }
    hud.update(dt, phys.rpm, phys.kmh, phys.gear, phys.reversing, phys.vtec, phys.driftAngle, getCamLabel(spring.mode, activeRig.isBike), telemetry, lastCalls, lastTris, fps);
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
      getRenderStats: () => ({ calls: lastCalls, triangles: lastTris }),
      setStartMenu: (open: boolean, tab?: StartMenuTab) => { if (open) startMenu.openMenu(tab); else startMenu.closeMenu(); },
      setMenuTab: (tab: StartMenuTab) => { startMenu.setTab(tab); },
      setMenuLang: (lang: ApexLang) => { startMenu.setLang(lang); },
      rotateShowcase: (deltaRad: number) => { showcaseUserYaw += deltaRad; },
      getShowcaseAngle: () => showcaseUserYaw,
      getFoldlineMeta: () => foldlineStageWorld.foldlineMeta,
      getAllowedCars: () => getAllowedCarIndices(worldIdx).map((i) => CAR_IDS[i]),
      selectMenuWorld: (w: WorldKind) => { startMenu.selectMode("stage"); startMenu.selectWorld(WORLD_IDS.indexOf(w)); },
      getMenuState: () => ({
        open: startMenu.open,
        activeTab: startMenu.activeTab,
        lang: startMenu.lang,
        volume: startMenu.volume,
        gfx: startMenu.gfx,
        carIdx,
        worldIdx,
        showcaseAngle: showcaseUserYaw,
      }),
      menuNav: (action: "up" | "down" | "left" | "right" | "confirm" | "back" | "tabPrev" | "tabNext") => {
        startMenu.navigate(
          action === "up",
          action === "down",
          action === "left",
          action === "right",
          action === "confirm",
          action === "back",
          action === "tabPrev",
          action === "tabNext",
        );
      },
      setTrackMode: (m: TrackMode) => { trackMode = m; positionStartGate(); startMenu.refresh(); },
      setWorld: (w: WorldKind) => { startMenu.closeMenu(); return switchWorld(WORLD_IDS.indexOf(w), false); },
      setCar: (c: CarId) => { startMenu.closeMenu(); switchCar(CAR_IDS.indexOf(c), false); },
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
    (window as unknown as { __DBG__: unknown }).__DBG__ = { scene, get rig() { return activeRig; }, camera, get world() { return activeWorld; }, phys, post, get vehicleVfx() { return vehicleVfx; } };
  }

  loading.remove();
  frame();
}

boot().catch((e) => {
  console.error(e);
  const l = document.getElementById("loading");
  if (l) l.textContent = "LADEN FEHLGESCHLAGEN";
});
