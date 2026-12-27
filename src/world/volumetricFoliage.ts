import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

function toNonIndexedColored(
  src: THREE.BufferGeometry,
  r: number,
  g: number,
  b: number,
  aoBottom = 0.62,
  aoTop = 1.08,
): THREE.BufferGeometry {
  const geo = src.index ? src.toNonIndexed() : src;
  if (geo !== src) src.dispose();
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const span = Math.max(1e-4, maxY - minY);
  const cols = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) - minY) / span;
    const ao = aoBottom + (aoTop - aoBottom) * t;
    cols[i * 3 + 0] = Math.min(1, r * ao);
    cols[i * 3 + 1] = Math.min(1, g * ao);
    cols[i * 3 + 2] = Math.min(1, b * ao);
  }
  geo.setAttribute("color", new THREE.BufferAttribute(cols, 3));
  if (!geo.getAttribute("uv")) {
    geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  }
  geo.computeVertexNormals();
  return geo;
}

let needleSprayTexture: THREE.CanvasTexture | null = null;

/**
 * Procedural 512x512 RGBA pine-needle bough spray: dark spruce core + sunlit emerald needle twigs,
 * irregular ragged silhouette, transparent background (alpha-tested at 0.42).
 * Texel (0.75, 0.5) is kept fully opaque so merged solid props that pin their UVs there stay solid.
 */
export function getPineNeedleSprayTexture(): THREE.CanvasTexture {
  if (needleSprayTexture) return needleSprayTexture;
  const S = 512;
  const c = document.createElement("canvas");
  c.width = S;
  c.height = S;
  const g = c.getContext("2d")!;
  g.clearRect(0, 0, S, S);
  let seed = 1337;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  // Bough axis runs from base (left, v centre) to tip (right). Canvas y down.
  const baseX = 18;
  const tipX = 500;
  const midY = 256;
  // Woody twig
  g.strokeStyle = "rgba(74,52,34,1)";
  g.lineWidth = 7;
  g.beginPath();
  g.moveTo(baseX, midY);
  g.quadraticCurveTo(260, midY + 10, tipX - 10, midY - 4);
  g.stroke();

  const needle = (x: number, y: number, ang: number, len: number, light: number) => {
    const r = Math.round(18 + light * 46);
    const gg = Math.round(52 + light * 92);
    const b = Math.round(22 + light * 40);
    g.strokeStyle = `rgba(${r},${gg},${b},1)`;
    g.lineWidth = 1.6 + rnd() * 1.4;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    g.stroke();
  };

  // Dense needle mass: fill the bough interior so the crown reads full, leaving ragged edges
  const mass = 5200;
  for (let i = 0; i < mass; i++) {
    const t = rnd();
    const bx = baseX + (tipX - baseX) * t;
    const by = midY + 6 * Math.sin(t * Math.PI) - 4 * t;
    const spread = (1 - t * 0.72) * 165 + 16;
    const side = rnd() < 0.5 ? -1 : 1;
    const off = Math.pow(rnd(), 0.8) * spread;
    const x = bx + (rnd() - 0.5) * 14;
    const y = by + side * off;
    const a = side * (0.35 + rnd() * 0.9) + (rnd() - 0.5) * 0.5;
    const len = 12 + rnd() * 20;
    const edge = off / spread;
    const light = Math.min(1, 0.12 + t * 0.35 + (side < 0 ? 0.28 : 0.05) + rnd() * 0.3 - edge * 0.1);
    needle(x, y, a, len, light);
  }
  // Ragged outer twig tips
  for (let i = 0; i < 70; i++) {
    const t = rnd() * 0.9;
    const bx = baseX + (tipX - baseX) * t;
    const spread = (1 - t * 0.72) * 175 + 20;
    const side = rnd() < 0.5 ? -1 : 1;
    needle(bx, midY + side * spread * 0.92, side * (1.2 + rnd() * 0.4) + (rnd() - 0.5) * 0.6, 14 + rnd() * 22, 0.35 + rnd() * 0.45);
  }
  // Tip tuft
  for (let k = 0; k < 40; k++) {
    const a = -0.8 + rnd() * 1.6;
    needle(tipX - 36, midY - 3, a, 18 + rnd() * 26, 0.55 + rnd() * 0.4);
  }

  // Opaque reserve patch for solid-UV props (u=0.75, v=0.5 -> canvas x=384, y=256 is NOT safe;
  // three.js v is flipped: v=0.5 -> y=256). Use a small patch and make sure it is opaque.
  g.fillStyle = "rgba(40,78,36,1)";
  g.fillRect(Math.round(0.75 * S) - 3, Math.round(0.5 * S) - 3, 6, 6);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  // Keep alpha coverage at distance (mipmap averaging would erode needles below alphaTest)
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  needleSprayTexture = tex;
  return tex;
}

/** Apply the alpha-tested needle spray to a foliage material (DoubleSide, alphaTest 0.42). */
export function applyNeedleSprayMaterial(mat: THREE.MeshStandardMaterial): void {
  mat.map = getPineNeedleSprayTexture();
  mat.alphaTest = 0.42;
  mat.transparent = false;
  mat.side = THREE.DoubleSide;
  mat.roughness = 0.9;
  mat.metalness = 0.0;
  mat.needsUpdate = true;
}

function pushTri(
  P: number[], U: number[], C: number[],
  a: number[], b: number[], c: number[],
  ua: number[], ub: number[], uc: number[],
  ca: number[], cb: number[], cc: number[],
) {
  P.push(...a, ...b, ...c);
  U.push(...ua, ...ub, ...uc);
  C.push(...ca, ...cb, ...cc);
}

/**
 * One drooping, curved conifer bough frond: a bent strip (3 segments) carrying the needle spray.
 * Local frame: outward direction `ang`, from trunk radius r0 to tip radius r1.
 */
function addBoughFrond(
  P: number[], U: number[], C: number[],
  ang: number, r0: number, r1: number, yRoot: number,
  halfW0: number, halfW1: number, droop: number, tilt: number, roll: number,
  col: [number, number, number],
) {
  const SEG = 1;
  const dx = Math.cos(ang);
  const dz = Math.sin(ang);
  // perpendicular in XZ
  const px = -dz;
  const pz = dx;
  const rows: { l: number[]; r: number[]; shade: number }[] = [];
  for (let i = 0; i <= SEG; i++) {
    const t = i / SEG;
    const rad = r0 + (r1 - r0) * t;
    const y = yRoot + tilt * t * (r1 - r0) - droop * t * t;
    const hw = halfW0 + (halfW1 - halfW0) * t;
    const cx = dx * rad;
    const cz = dz * rad;
    // roll the frond around its own axis so neighbouring boughs are not coplanar
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    const ox = px * hw * cr;
    const oz = pz * hw * cr;
    const oy = hw * sr;
    rows.push({
      l: [cx - ox, y - oy, cz - oz],
      r: [cx + ox, y + oy, cz + oz],
      shade: 0.62 + 0.5 * t,
    });
  }
  for (let i = 0; i < SEG; i++) {
    const A = rows[i];
    const B = rows[i + 1];
    const t0 = i / SEG;
    const t1 = (i + 1) / SEG;
    const cA = [col[0] * A.shade, col[1] * A.shade, col[2] * A.shade];
    const cB = [col[0] * B.shade, col[1] * B.shade, col[2] * B.shade];
    // UV: texture u along bough (base->tip), v across
    pushTri(P, U, C, A.l, B.l, A.r, [t0, 0.04], [t1, 0.04], [t0, 0.96], cA, cB, cA);
    pushTri(P, U, C, A.r, B.l, B.r, [t0, 0.96], [t1, 0.04], [t1, 0.96], cA, cB, cB);
  }
}

/**
 * Volumetric 3D conifer / redwood crown built from layered, drooping, asymmetrically fanned
 * needle-bough fronds (alpha-tested spray texture) — NO smooth cones, NO stacked whorl shells.
 * 5 tiers x 6 fronds x 6 tris = 180 tris, plus a slim leader.
 */
export function buildVolumetricSpruceGeo(
  height = 1.0,
  width = 0.48,
  baseColor: [number, number, number] = [0.14, 0.28, 0.15],
  tiers = 5,
): THREE.BufferGeometry {
  const P: number[] = [];
  const U: number[] = [];
  const C: number[] = [];
  const T = 7;
  const yBottom = height * 0.2;
  const yTop = height * 0.98;
  for (let t = 0; t < T; t++) {
    const f = t / (T - 1);
    const yTier = yBottom + (yTop - yBottom) * f * 0.86;
    const reach = width * (1.02 - f * 0.7);
    const nBough = f > 0.8 ? 6 : 7;
    const tierRot = t * 2.39996 + 0.35; // golden-angle stagger between tiers
    for (let k = 0; k < nBough; k++) {
      const jitter = Math.sin(t * 12.9 + k * 78.2) * 0.5;
      const ang = tierRot + (k / nBough) * Math.PI * 2 + jitter * 0.28;
      const lenMul = 0.82 + 0.3 * (0.5 + 0.5 * Math.sin(k * 3.7 + t * 1.9));
      const r1 = reach * lenMul;
      const droop = reach * (0.26 - f * 0.14) * (0.8 + 0.4 * (0.5 + 0.5 * Math.cos(k * 2.3 + t)));
      const tilt = -0.05 + f * 0.55; // upper boughs angle upward toward the leader
      const roll = (k % 2 === 0 ? 1 : -1) * (1.05 + 0.35 * (0.5 + 0.5 * Math.sin(k * 1.7 + t * 2.9)));
      const shade = 2.3 + f * 0.6;
      addBoughFrond(
        P, U, C,
        ang,
        width * 0.04,
        r1,
        yTier + Math.sin(k * 2.1 + t) * height * 0.015,
        reach * 0.62,
        reach * 0.28,
        droop,
        tilt,
        roll,
        [baseColor[0] * shade, baseColor[1] * shade, baseColor[2] * shade],
      );
    }
  }
  // Slim upright leader spray at the apex
  {
    const col: [number, number, number] = [baseColor[0] * 1.15, baseColor[1] * 1.15, baseColor[2] * 1.15];
    for (let k = 0; k < 3; k++) {
      addBoughFrond(P, U, C, k * 2.1, 0, width * 0.22, yTop - height * 0.16, width * 0.2, width * 0.06, -height * 0.2, 0.9, 1.2, col);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(C, 3));
  geo.computeVertexNormals();
  // Bias normals upward/outward for soft foliage lighting on both sides
  const nAttr = geo.getAttribute("normal") as THREE.BufferAttribute;
  const pAttr = geo.getAttribute("position") as THREE.BufferAttribute;
  const nv = new THREE.Vector3();
  for (let i = 0; i < nAttr.count; i++) {
    const ox = pAttr.getX(i);
    const oz = pAttr.getZ(i);
    const l = Math.hypot(ox, oz) || 1;
    nv.set(ox / l * 0.45, 0.85, oz / l * 0.45).normalize();
    nAttr.setXYZ(i, nv.x, nv.y, nv.z);
  }
  nAttr.needsUpdate = true;
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Volumetric 3D multi-lobe broadleaf / birch crown (~80 tris per tree, zero flat cards, zero raw spheres).
 */
export function buildVolumetricBroadleafGeo(
  height = 7.2,
  spread = 3.2,
  baseColor: [number, number, number] = [0.22, 0.40, 0.16],
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const lobes: [number, number, number, number, number, number][] = [
    [0.0, height * 0.72, 0.0, spread * 0.62, height * 0.28, 1.08],
    [spread * 0.36, height * 0.58, spread * 0.18, spread * 0.48, height * 0.24, 0.94],
    [-spread * 0.34, height * 0.60, spread * 0.22, spread * 0.46, height * 0.23, 0.92],
    [0.06, height * 0.56, -spread * 0.36, spread * 0.50, height * 0.24, 0.88],
  ];
  for (let i = 0; i < lobes.length; i++) {
    const [lx, ly, lz, rx, ry, shade] = lobes[i];
    const g = new THREE.IcosahedronGeometry(1.0, 0);
    const pos = g.getAttribute("position") as THREE.BufferAttribute;
    for (let v = 0; v < pos.count; v++) {
      let x = pos.getX(v);
      let y = pos.getY(v);
      let z = pos.getZ(v);
      const n = 0.82 + 0.32 * Math.sin(x * 3.7 + i * 2.1) * Math.cos(z * 3.3 - y * 2.4);
      x *= rx * n;
      y *= ry * (0.86 + 0.22 * n);
      z *= rx * 0.94 * n;
      pos.setXYZ(v, x + lx, y + ly, z + lz);
    }
    parts.push(toNonIndexedColored(g, baseColor[0] * shade, baseColor[1] * shade, baseColor[2] * shade, 0.62, 1.12));
  }
  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Organic multi-lobe PBR granite boulder cluster (replaces raw DodecahedronGeometry).
 * ~40 tris per cluster with fractured planar ridges and moss/weathering vertex tint.
 */
export function buildOrganicRockClusterGeo(
  radius = 1.0,
  baseColor: [number, number, number] = [0.46, 0.49, 0.53],
  mossTop = false,
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const subRocks: [number, number, number, number, number, number, number][] = [
    [0, 0.34, 0, 1.0, 0.68, 0.88, 0.2],
    [0.52, 0.20, 0.28, 0.56, 0.44, 0.52, 1.4],
  ];
  for (let s = 0; s < subRocks.length; s++) {
    const [ox, oy, oz, sx, sy, sz, rot] = subRocks[s];
    const g = new THREE.IcosahedronGeometry(radius, 0);
    const pos = g.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      const ridge = 0.76 + 0.38 * Math.abs(Math.sin(x * 2.9 + s * 1.7) * Math.cos(z * 2.5 + y * 1.9));
      x *= sx * ridge;
      y *= sy * (y < 0 ? 0.55 : ridge);
      z *= sz * ridge;
      pos.setXYZ(i, x, y, z);
    }
    g.rotateY(rot);
    g.translate(ox * radius, oy * radius, oz * radius);
    const colGeo = toNonIndexedColored(g, baseColor[0], baseColor[1], baseColor[2], 0.58, 1.10);
    if (mossTop) {
      const cp = colGeo.getAttribute("position") as THREE.BufferAttribute;
      const cc = colGeo.getAttribute("color") as THREE.BufferAttribute;
      for (let i = 0; i < cp.count; i++) {
        if (cp.getY(i) > radius * 0.42) {
          cc.setXYZ(i, 0.20, 0.34, 0.14);
        }
      }
    }
    parts.push(colGeo);
  }
  const merged = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Displaced multi-ridge Alpine mountain range peak (replaces raw ConeGeometry!).
 * Creates an asymmetrical craggy twin-ridge granite massif with realistic snow-line shading.
 */
export function buildAlpineRidgePeakGeo(): THREE.BufferGeometry {
  const segX = 7;
  const segZ = 6;
  const geo = new THREE.PlaneGeometry(2.0, 1.6, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const cols = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i); // [-1, 1]
    const z = pos.getZ(i); // [-0.8, 0.8]
    const edgeFalloff = Math.max(0, 1 - Math.pow(Math.hypot(x * 0.96, z * 1.18), 1.65));
    // Primary peak + offset secondary shoulder ridge
    const mainPeak = Math.exp(-((x + 0.16) * (x + 0.16) * 2.6 + (z - 0.05) * (z - 0.05) * 4.2));
    const shoulder = 0.68 * Math.exp(-((x - 0.38) * (x - 0.38) * 3.8 + (z + 0.12) * (z + 0.12) * 4.8));
    const crag = 0.14 * Math.sin(x * 9.5 + z * 5.2) * Math.cos(z * 8.1 - x * 3.4);
    const y = Math.max(0, (mainPeak + shoulder + crag * edgeFalloff) * edgeFalloff);
    pos.setXYZ(i, x, y, z);

    const snow = Math.max(0, Math.min(1, (y - 0.44 + crag * 0.45) / 0.30));
    const scree = Math.max(0, Math.min(1, y / 0.32));
    const rRock = 0.24 + 0.14 * scree;
    const gRock = 0.27 + 0.12 * scree;
    const bRock = 0.29 + 0.14 * scree;
    cols[i * 3 + 0] = rRock * (1 - snow) + 0.88 * snow;
    cols[i * 3 + 1] = gRock * (1 - snow) + 0.91 * snow;
    cols[i * 3 + 2] = bRock * (1 - snow) + 0.95 * snow;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(cols, 3));
  geo.computeVertexNormals();
  return geo;
}
