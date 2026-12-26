import * as THREE from "three";

let cachedSoftCircle: THREE.CanvasTexture | null = null;

/**
 * Shared 64x64 radial Gaussian soft-circle sprite texture for THREE.PointsMaterial.
 * Guarantees ZERO square pixel particles across all worlds (snow, dust, pollen, stardust, motes).
 */
export function createSoftCircleSpriteTexture(): THREE.CanvasTexture {
  if (cachedSoftCircle) return cachedSoftCircle;
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.0, "rgba(255, 255, 255, 1.0)");
    grad.addColorStop(0.28, "rgba(255, 255, 255, 0.88)");
    grad.addColorStop(0.58, "rgba(255, 255, 255, 0.34)");
    grad.addColorStop(0.84, "rgba(255, 255, 255, 0.06)");
    grad.addColorStop(1.0, "rgba(255, 255, 255, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cachedSoftCircle = tex;
  return tex;
}
