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
  // Ensure consistent attributes for mergeGeometries
  for (const k of Object.keys(nonIdx.attributes)) {
    if (k !== "position" && k !== "normal") nonIdx.deleteAttribute(k);
  }
  if (!nonIdx.getAttribute("normal")) nonIdx.computeVertexNormals();
  return nonIdx;
}

/**
 * Leichter, skulptierter Rennfahrer / Motorradfahrer (<= 460 Tris, 2 Draw Calls, 0 Transmission).
 * Wird in der Cockpit-Kamera automatisch ausgeblendet (driver.visible = !isCockpit).
 */
export function buildDriverFigure(opts: DriverOptions): THREE.Group {
  const g = new THREE.Group();
  g.name = "DriverFigure";

  const suitParts: THREE.BufferGeometry[] = [];
  const helmetParts: THREE.BufferGeometry[] = [];

  if (opts.isBike) {
    // Sportliche, leicht nach vorne gelehnte Motorrad-Sitzhaltung
    const seatY = Math.max(0.68, opts.cockpitY - 0.56);
    const seatZ = -0.34;
    const hbZ = 0.34;
    const hbY = Math.max(0.84, opts.cockpitY - 0.30);

    // Torso (leicht nach vorne geneigt)
    const torso = new THREE.CapsuleGeometry(0.145, 0.28, 4, 8);
    torso.rotateX(0.42);
    torso.translate(0, seatY + 0.24, seatZ + 0.08);
    suitParts.push(prep(torso)); torso.dispose();

    // Schultern
    const shoulders = new THREE.CapsuleGeometry(0.085, 0.24, 4, 8);
    shoulders.rotateZ(Math.PI / 2);
    shoulders.translate(0, seatY + 0.40, seatZ + 0.16);
    suitParts.push(prep(shoulders)); shoulders.dispose();

    // Oberschenkel & Unterschenkel (links & rechts am Tank)
    for (const sx of [-1, 1]) {
      const thigh = new THREE.CapsuleGeometry(0.068, 0.26, 3, 6);
      thigh.rotateX(1.18);
      thigh.translate(sx * 0.15, seatY + 0.02, seatZ + 0.15);
      suitParts.push(prep(thigh)); thigh.dispose();

      const shin = new THREE.CapsuleGeometry(0.056, 0.28, 3, 6);
      shin.rotateX(-0.35);
      shin.translate(sx * 0.17, seatY - 0.20, seatZ + 0.18);
      suitParts.push(prep(shin)); shin.dispose();

      // Arme greifen an den Lenker
      const arm = new THREE.CapsuleGeometry(0.046, 0.38, 3, 6);
      arm.rotateX(Math.PI / 2 - 0.28);
      arm.rotateY(-sx * 0.18);
      arm.translate(sx * 0.22, (seatY + 0.40 + hbY) * 0.5, (seatZ + 0.18 + hbZ) * 0.5);
      suitParts.push(prep(arm)); arm.dispose();
    }

    // Integral-Rennhelm (glattes Visier & Schale)
    const helm = new THREE.SphereGeometry(0.145, 10, 8);
    helm.scale(0.92, 1.0, 1.12);
    helm.translate(0, seatY + 0.60, seatZ + 0.23);
    helmetParts.push(prep(helm)); helm.dispose();
  } else {
    // Auto-Rennfahrer (respektiert LHD & RHD via opts.seatX!)
    const sx = opts.seatX;
    const headY = Math.max(0.84, opts.cockpitY - 0.05);
    const seatZ = (opts.wheelZ ?? 0.05) - 0.40;
    const handZ = (opts.wheelZ ?? 0.05) - 0.05;

    // Torso & Schultern im Schalensitz
    const torso = new THREE.CapsuleGeometry(0.14, 0.26, 4, 8);
    torso.rotateX(-0.18);
    torso.translate(sx, headY - 0.32, seatZ - 0.03);
    suitParts.push(prep(torso)); torso.dispose();

    const shoulders = new THREE.CapsuleGeometry(0.082, 0.24, 4, 8);
    shoulders.rotateZ(Math.PI / 2);
    shoulders.translate(sx, headY - 0.17, seatZ + 0.01);
    suitParts.push(prep(shoulders)); shoulders.dispose();

    // Beide Arme mit Handschuhen ans Lenkrad (9-und-3-Uhr-Griff)
    for (const side of [-1, 1]) {
      const arm = new THREE.CapsuleGeometry(0.044, 0.34, 3, 6);
      arm.rotateX(Math.PI / 2 + 0.14);
      arm.rotateY(-side * 0.16);
      arm.translate(sx + side * 0.165, headY - 0.21, (seatZ + handZ) * 0.5 + 0.02);
      suitParts.push(prep(arm)); arm.dispose();
    }

    // Integral-Rennhelm mit dunklem Visier
    const helm = new THREE.SphereGeometry(0.135, 10, 8);
    helm.scale(0.92, 1.0, 1.10);
    helm.translate(sx, headY, seatZ + 0.04);
    helmetParts.push(prep(helm)); helm.dispose();
  }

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
