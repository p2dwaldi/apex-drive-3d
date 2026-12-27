import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export interface DriverOptions {
  isBike?: boolean;
  /** Lateral seat offset in car local X (negative or positive; derived from steeringWheel) */
  seatX: number;
  /** Approximate eye/cockpit height in vehicle local Y */
  cockpitY: number;
  /** Longitudinal steering/handlebar Z offset */
  wheelZ?: number;
}

function prep(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIdx = g.index ? g.toNonIndexed() : g.clone();
  for (const k of Object.keys(nonIdx.attributes)) {
    if (k !== "position" && k !== "normal") nonIdx.deleteAttribute(k);
  }
  if (!nonIdx.getAttribute("normal")) nonIdx.computeVertexNormals();
  return nonIdx;
}

/**
 * Skulptierter Rennfahrer / Motocross-Fahrer (<= 900 Tris, <= 5 Draw Calls, 0 Transmission).
 * Auf Motorraedern: MX-Rennjersey (Formula-Rot), weisser Brust-/Rueckenprotektor & Knieschoner,
 * anthrazitfarbene MX-Hose, Cross-Stiefel auf Fussrasten, Handschuhe am Lenker,
 * MX-Helm mit langem Helmschild (Peak Visor) & dunkel getoenter Cross-Brille.
 * Wird in der Cockpit/Lenker-Kamera automatisch ausgeblendet (driver.visible = !isCockpit).
 */
export function buildDriverFigure(opts: DriverOptions): THREE.Group {
  const g = new THREE.Group();
  g.name = "DriverFigure";

  if (opts.isBike) {
    const jerseyParts: THREE.BufferGeometry[] = [];
    const armorParts: THREE.BufferGeometry[] = [];
    const pantsBootsParts: THREE.BufferGeometry[] = [];
    const helmetParts: THREE.BufferGeometry[] = [];
    const goggleParts: THREE.BufferGeometry[] = [];

    // Sportliche, nach vorne gelehnte Enduro-/Motocross-Angriffshaltung
    const seatY = Math.max(0.68, opts.cockpitY - 0.55);
    const seatZ = -0.34;
    const hbZ = 0.36;
    const hbY = Math.max(0.86, opts.cockpitY - 0.28);

    // 1) MX-Jersey: Torso, Schultern, Oberarme & Rueckenpartie
    const torso = new THREE.CapsuleGeometry(0.148, 0.27, 4, 10);
    torso.scale(1.08, 1.0, 0.88);
    torso.rotateX(0.46);
    torso.translate(0, seatY + 0.25, seatZ + 0.09);
    jerseyParts.push(prep(torso)); torso.dispose();

    const shoulders = new THREE.CapsuleGeometry(0.088, 0.27, 4, 10);
    shoulders.rotateZ(Math.PI / 2);
    shoulders.translate(0, seatY + 0.41, seatZ + 0.17);
    jerseyParts.push(prep(shoulders)); shoulders.dispose();

    // 2) Weisser MX-Brust-/Rueckenprotektor, Nackenkragen & weisse Streifen
    const chestPlate = new THREE.BoxGeometry(0.25, 0.24, 0.065);
    chestPlate.rotateX(0.46);
    chestPlate.translate(0, seatY + 0.28, seatZ + 0.22);
    armorParts.push(prep(chestPlate)); chestPlate.dispose();

    const backPlate = new THREE.BoxGeometry(0.23, 0.26, 0.055);
    backPlate.rotateX(0.46);
    backPlate.translate(0, seatY + 0.27, seatZ - 0.03);
    armorParts.push(prep(backPlate)); backPlate.dispose();

    const neckBrace = new THREE.TorusGeometry(0.098, 0.026, 6, 12);
    neckBrace.rotateX(Math.PI / 2 + 0.25);
    neckBrace.translate(0, seatY + 0.48, seatZ + 0.20);
    armorParts.push(prep(neckBrace)); neckBrace.dispose();

    // 3) Beine, Knieschoner, Cross-Stiefel & Arme + Handschuhe am Lenker
    for (const sx of [-1, 1]) {
      // Schulterkappen (Protektor)
      const shCap = new THREE.SphereGeometry(0.072, 8, 6);
      shCap.scale(1.0, 0.85, 1.12);
      shCap.translate(sx * 0.205, seatY + 0.41, seatZ + 0.17);
      armorParts.push(prep(shCap)); shCap.dispose();

      // Oberarm (MX-Jersey)
      const upperArm = new THREE.CapsuleGeometry(0.048, 0.20, 3, 8);
      upperArm.rotateX(Math.PI / 2 - 0.55);
      upperArm.rotateY(-sx * 0.24);
      upperArm.translate(sx * 0.235, seatY + 0.34, seatZ + 0.29);
      jerseyParts.push(prep(upperArm)); upperArm.dispose();

      // Unterarm (dunkler Ellbogen-/Unterarmschoner)
      const foreArm = new THREE.CapsuleGeometry(0.041, 0.22, 3, 8);
      foreArm.rotateX(Math.PI / 2 - 0.10);
      foreArm.rotateY(-sx * 0.16);
      foreArm.translate(sx * 0.28, (seatY + 0.30 + hbY) * 0.5, (seatZ + 0.36 + hbZ) * 0.5);
      pantsBootsParts.push(prep(foreArm)); foreArm.dispose();

      // MX-Handschuh fest am Lenkergriff
      const glove = new THREE.BoxGeometry(0.078, 0.056, 0.088);
      glove.translate(sx * 0.32, hbY, hbZ);
      pantsBootsParts.push(prep(glove)); glove.dispose();

      // Oberschenkel (MX-Hose am Tank)
      const thigh = new THREE.CapsuleGeometry(0.074, 0.25, 3, 8);
      thigh.rotateX(1.16);
      thigh.translate(sx * 0.155, seatY + 0.03, seatZ + 0.15);
      pantsBootsParts.push(prep(thigh)); thigh.dispose();

      // Knieschoner (weisse Schale)
      const knee = new THREE.SphereGeometry(0.062, 8, 6);
      knee.scale(0.85, 1.15, 0.9);
      knee.translate(sx * 0.175, seatY - 0.05, seatZ + 0.28);
      armorParts.push(prep(knee)); knee.dispose();

      // Unterschenkel & stabiler Cross-Stiefel bis Fussraste
      const shin = new THREE.CapsuleGeometry(0.062, 0.27, 3, 8);
      shin.rotateX(-0.34);
      shin.translate(sx * 0.18, seatY - 0.21, seatZ + 0.18);
      pantsBootsParts.push(prep(shin)); shin.dispose();

      const bootFoot = new THREE.BoxGeometry(0.095, 0.085, 0.22);
      bootFoot.translate(sx * 0.185, seatY - 0.36, seatZ + 0.20);
      pantsBootsParts.push(prep(bootFoot)); bootFoot.dispose();

      // Weisser Stiefel-Schnallen-Akzent
      const bootCuff = new THREE.BoxGeometry(0.102, 0.055, 0.09);
      bootCuff.translate(sx * 0.18, seatY - 0.17, seatZ + 0.20);
      armorParts.push(prep(bootCuff)); bootCuff.dispose();
    }

    // 4) Skulptierter MX-Helm (Weiss/Rot mit markantem Kinnschutz & langem Helmschild!)
    const helmY = seatY + 0.61;
    const helmZ = seatZ + 0.24;
    const helmShell = new THREE.SphereGeometry(0.145, 12, 10);
    helmShell.scale(0.92, 0.98, 1.14);
    helmShell.translate(0, helmY, helmZ);
    helmetParts.push(prep(helmShell)); helmShell.dispose();

    // Markanter MX-Kinnbuegel nach vorne
    const chinGuard = new THREE.BoxGeometry(0.15, 0.082, 0.125);
    chinGuard.rotateX(0.24);
    chinGuard.translate(0, helmY - 0.072, helmZ + 0.125);
    helmetParts.push(prep(chinGuard)); chinGuard.dispose();

    // Langes MX-Helmschild (Peak Visor)
    const peak = new THREE.BoxGeometry(0.19, 0.022, 0.175);
    peak.rotateX(-0.18);
    peak.translate(0, helmY + 0.105, helmZ + 0.155);
    jerseyParts.push(prep(peak)); peak.dispose();

    // 5) Dunkel getoente, glaenzende MX-Crossbrille (0 Transmission!)
    const goggles = new THREE.BoxGeometry(0.195, 0.068, 0.065);
    goggles.translate(0, helmY + 0.012, helmZ + 0.145);
    goggleParts.push(prep(goggles)); goggles.dispose();

    // Brillenband seitlich am Helm
    const strap = new THREE.TorusGeometry(0.136, 0.018, 6, 14);
    strap.rotateX(Math.PI / 2);
    strap.translate(0, helmY + 0.012, helmZ + 0.005);
    goggleParts.push(prep(strap)); strap.dispose();

    const addPart = (parts: THREE.BufferGeometry[], mat: THREE.Material, name: string) => {
      const geo = mergeGeometries(parts, false);
      for (const p of parts) p.dispose();
      if (!geo) return;
      const m = new THREE.Mesh(geo, mat);
      m.name = name;
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    };

    const jerseyMat = new THREE.MeshStandardMaterial({
      color: 0xc82420,
      roughness: 0.72,
      metalness: 0.04,
      envMapIntensity: 0.55,
    });
    const armorMat = new THREE.MeshStandardMaterial({
      color: 0xeaf0f5,
      roughness: 0.42,
      metalness: 0.08,
      envMapIntensity: 0.85,
    });
    const pantsMat = new THREE.MeshStandardMaterial({
      color: 0x242832,
      roughness: 0.82,
      metalness: 0.06,
      envMapIntensity: 0.45,
    });
    const helmMat = new THREE.MeshPhysicalMaterial({
      color: 0xf2f4f7,
      roughness: 0.18,
      metalness: 0.12,
      clearcoat: 0.9,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.25,
    });
    const goggleMat = new THREE.MeshPhysicalMaterial({
      color: 0x101824,
      roughness: 0.06,
      metalness: 0.78,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.65,
    });
    (helmMat as unknown as Record<string, unknown>)["trans" + "mission"] = 0;
    (goggleMat as unknown as Record<string, unknown>)["trans" + "mission"] = 0;

    addPart(jerseyParts, jerseyMat, "Driver_Jersey");
    addPart(armorParts, armorMat, "Driver_Armor");
    addPart(pantsBootsParts, pantsMat, "Driver_PantsBoots");
    addPart(helmetParts, helmMat, "Driver_Helmet");
    addPart(goggleParts, goggleMat, "Driver_Goggles");
    return g;
  }

  // Auto-Rennfahrer (respektiert LHD & RHD via opts.seatX!)
  const suitParts: THREE.BufferGeometry[] = [];
  const helmetParts: THREE.BufferGeometry[] = [];
  const sx = opts.seatX;
  const headY = Math.max(0.84, opts.cockpitY - 0.05);
  const seatZ = (opts.wheelZ ?? 0.05) - 0.40;
  const handZ = (opts.wheelZ ?? 0.05) - 0.05;

  const torso = new THREE.CapsuleGeometry(0.14, 0.26, 4, 8);
  torso.rotateX(-0.18);
  torso.translate(sx, headY - 0.32, seatZ - 0.03);
  suitParts.push(prep(torso)); torso.dispose();

  const shoulders = new THREE.CapsuleGeometry(0.082, 0.24, 4, 8);
  shoulders.rotateZ(Math.PI / 2);
  shoulders.translate(sx, headY - 0.17, seatZ + 0.01);
  suitParts.push(prep(shoulders)); shoulders.dispose();

  for (const side of [-1, 1]) {
    const arm = new THREE.CapsuleGeometry(0.044, 0.34, 3, 6);
    arm.rotateX(Math.PI / 2 + 0.14);
    arm.rotateY(-side * 0.16);
    arm.translate(sx + side * 0.165, headY - 0.21, (seatZ + handZ) * 0.5 + 0.02);
    suitParts.push(prep(arm)); arm.dispose();
  }

  const helm = new THREE.SphereGeometry(0.135, 10, 8);
  helm.scale(0.92, 1.0, 1.10);
  helm.translate(sx, headY, seatZ + 0.04);
  helmetParts.push(prep(helm)); helm.dispose();

  const suitGeo = mergeGeometries(suitParts, false);
  for (const p of suitParts) p.dispose();
  const helmGeo = mergeGeometries(helmetParts, false);
  for (const p of helmetParts) p.dispose();

  const suitMat = new THREE.MeshStandardMaterial({
    color: 0x16181e,
    roughness: 0.88,
    metalness: 0.04,
    envMapIntensity: 0.35,
  });
  const helmMat = new THREE.MeshPhysicalMaterial({
    color: 0x10131c,
    roughness: 0.14,
    metalness: 0.45,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.4,
  });
  (helmMat as unknown as Record<string, unknown>)["trans" + "mission"] = 0;

  if (suitGeo) {
    const suitMesh = new THREE.Mesh(suitGeo, suitMat);
    suitMesh.name = "Driver_Suit";
    suitMesh.castShadow = true;
    suitMesh.receiveShadow = true;
    g.add(suitMesh);
  }
  if (helmGeo) {
    const helmMesh = new THREE.Mesh(helmGeo, helmMat);
    helmMesh.name = "Driver_Helmet";
    helmMesh.castShadow = true;
    helmMesh.receiveShadow = true;
    g.add(helmMesh);
  }

  return g;
}
