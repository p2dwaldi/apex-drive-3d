import * as THREE from "three";

const cache: Partial<Record<"asphalt" | "rock", THREE.CanvasTexture>> = {};

/**
 * High-frequency procedural micro-relief bump texture (+0 polygons!) for asphalt aggregate and granite rock strata.
 */
export function getMicroReliefBumpTexture(kind: "asphalt" | "rock", repeatX = 12, repeatY = 12): THREE.CanvasTexture {
  let base = cache[kind];
  if (!base) {
    const size = 256;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const g = c.getContext("2d")!;
    const img = g.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        // Fast deterministic hash for crisp micro-grain
        const h1 = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
        const n1 = h1 - Math.floor(h1);
        const h2 = Math.sin((x >> 1) * 39.346 + (y >> 1) * 11.135) * 24634.6345;
        const n2 = h2 - Math.floor(h2);

        let val: number;
        if (kind === "asphalt") {
          // Fine mineral aggregate speckles + subtle micro-cracks
          const speckle = n1 > 0.78 ? 0.85 : n1 < 0.16 ? 0.22 : 0.48 + n1 * 0.24;
          val = speckle * 0.72 + n2 * 0.28;
        } else {
          // Stratified granite rock ridges + sharp mineral fractures
          const strata = Math.sin((y / size) * Math.PI * 12 + n2 * 2.2) * 0.25 + 0.5;
          val = strata * 0.58 + n1 * 0.24 + n2 * 0.18;
        }

        const b = Math.max(0, Math.min(255, Math.round(val * 255)));
        const idx = (y * size + x) * 4;
        img.data[idx] = b;
        img.data[idx + 1] = b;
        img.data[idx + 2] = b;
        img.data[idx + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    base = new THREE.CanvasTexture(c);
    base.wrapS = base.wrapT = THREE.RepeatWrapping;
    base.anisotropy = 4;
    cache[kind] = base;
  }

  const tex = base.clone();
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Applies crisp micro-relief bump/normal enhancement to an existing PBR road or rock material (+0 triangles).
 */
export function enhanceMicroRelief(
  mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial,
  kind: "asphalt" | "rock",
  repeatX = 14,
  repeatY = 14,
  bumpScale?: number,
): THREE.CanvasTexture {
  const bump = getMicroReliefBumpTexture(kind, repeatX, repeatY);
  mat.bumpMap = bump;
  mat.bumpScale = bumpScale ?? (kind === "asphalt" ? 0.038 : 0.26);
  if (mat.normalMap) {
    mat.normalScale.set(
      Math.max(mat.normalScale.x, kind === "asphalt" ? 1.05 : 1.2),
      Math.max(mat.normalScale.y, kind === "asphalt" ? 1.05 : 1.2),
    );
  }
  mat.needsUpdate = true;
  return bump;
}
