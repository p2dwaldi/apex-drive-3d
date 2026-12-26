import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

/** Kleine deterministische Rausch-Helfer (Zero-Alloc im Render-Loop). */
export function hash2(x: number, y: number, seed = 0): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function smooth(t: number): number { return t * t * (3 - 2 * t); }

/** Kachelbares Value-Noise mit Periode `period`. */
export function vnoise(x: number, y: number, period: number, seed = 0): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const w = (v: number) => ((v % period) + period) % period;
  const a = hash2(w(xi), w(yi), seed), b = hash2(w(xi + 1), w(yi), seed);
  const c = hash2(w(xi), w(yi + 1), seed), d = hash2(w(xi + 1), w(yi + 1), seed);
  const u = smooth(xf), v = smooth(yf);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

export function fbm(x: number, y: number, period: number, octaves = 4, seed = 0): number {
  let amp = 0.5, sum = 0, norm = 0, p = period, fx = x, fy = y;
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(fx, fy, p, seed + o * 17);
    norm += amp;
    amp *= 0.5; fx *= 2; fy *= 2; p *= 2;
  }
  return sum / norm;
}

export interface PBRSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  aoMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  metalnessMap: THREE.Texture;
  source: "polyhaven" | "prozedural";
}

type RGB = [number, number, number];

function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = size; c.height = size;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  return [c, g];
}

function texFromCanvas(c: HTMLCanvasElement, srgb: boolean, repeat: number): THREE.Texture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Heightfield -> Tangent-Space Normal-Map (Sobel). */
function normalFromHeight(h: Float32Array, size: number, strength: number): HTMLCanvasElement {
  const [c, g] = canvas(size);
  const img = g.createImageData(size, size);
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const nx = -dx, ny = -dy, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      const i = (y * size + x) * 4;
      img.data[i] = ((nx / l) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((ny / l) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((nz / l) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

interface ProcSpec {
  size: number;
  repeat: number;
  normalStrength: number;
  shade: (x: number, y: number, h: number) => { col: RGB; rough: number; ao: number; h: number };
  height: (x: number, y: number) => number;
}

function proceduralSet(spec: ProcSpec): PBRSet {
  const n = spec.size;
  const [cd, gd] = canvas(n);
  const [ca, ga] = canvas(n);
  const id = gd.createImageData(n, n);
  const ia = ga.createImageData(n, n);
  const hf = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) hf[y * n + x] = spec.height(x / n, y / n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const h = hf[y * n + x];
      const s = spec.shade(x, y, h);
      const i = (y * n + x) * 4;
      id.data[i] = s.col[0]; id.data[i + 1] = s.col[1]; id.data[i + 2] = s.col[2]; id.data[i + 3] = 255;
      ia.data[i] = s.ao * 255; ia.data[i + 1] = s.rough * 255; ia.data[i + 2] = 0; ia.data[i + 3] = 255;
    }
  }
  gd.putImageData(id, 0, 0);
  ga.putImageData(ia, 0, 0);
  const arm = texFromCanvas(ca, false, spec.repeat);
  return {
    map: texFromCanvas(cd, true, spec.repeat),
    normalMap: texFromCanvas(normalFromHeight(hf, n, spec.normalStrength), false, spec.repeat),
    aoMap: arm, roughnessMap: arm, metalnessMap: arm,
    source: "prozedural",
  };
}

const clamp255 = (v: number) => Math.max(0, Math.min(255, v));

export const procedural = {
  asphalt(): PBRSet {
    return proceduralSet({
      size: 512, repeat: 1, normalStrength: 2.2,
      height: (u, v) => {
        const grain = fbm(u * 64, v * 64, 64, 3, 3);
        const fine = hash2(Math.floor(u * 512), Math.floor(v * 512), 9);
        const chips = fine > 0.93 ? 0.35 : 0;
        return grain * 0.7 + fine * 0.12 + chips;
      },
      shade: (x, y, h) => {
        const u = x / 512, v = y / 512;
        const patch = fbm(u * 4, v * 4, 4, 3, 21);
        const base = 52 + h * 46 + (patch - 0.5) * 18;
        const crack = fbm(u * 9, v * 9, 9, 3, 44);
        const cr = crack > 0.66 && crack < 0.675 ? -16 : 0;
        return { col: [clamp255(base + cr), clamp255(base + 1 + cr), clamp255(base + 3 + cr)], rough: 0.78 + h * 0.18, ao: 0.86 + h * 0.14, h };
      },
    });
  },
  grass(): PBRSet {
    return proceduralSet({
      size: 512, repeat: 1, normalStrength: 1.6,
      height: (u, v) => fbm(u * 40, v * 40, 40, 4, 5) * 0.8 + fbm(u * 6, v * 6, 6, 2, 8) * 0.2,
      shade: (x, y, h) => {
        const u = x / 512, v = y / 512;
        const patch = fbm(u * 5, v * 5, 5, 3, 31);
        const dry = fbm(u * 11, v * 11, 11, 2, 77);
        const g = 78 + h * 50 + patch * 26;
        const r = 46 + h * 34 + patch * 18 + (dry > 0.62 ? 26 : 0);
        const b = 30 + h * 22 + patch * 8;
        return { col: [clamp255(r), clamp255(g), clamp255(b)], rough: 0.9, ao: 0.8 + h * 0.2, h };
      },
    });
  },
  plaster(): PBRSet {
    return proceduralSet({
      size: 512, repeat: 1, normalStrength: 1.2,
      height: (u, v) => fbm(u * 48, v * 48, 48, 3, 12) * 0.6 + fbm(u * 5, v * 5, 5, 3, 2) * 0.4,
      shade: (x, y, h) => {
        const u = x / 512, v = y / 512;
        const stain = fbm(u * 3, v * 3, 3, 3, 51);
        const base = 214 + (h - 0.5) * 22 - (stain > 0.6 ? (stain - 0.6) * 60 : 0);
        return { col: [clamp255(base), clamp255(base - 4), clamp255(base - 14)], rough: 0.86, ao: 0.9 + h * 0.1, h };
      },
    });
  },
  roof(): PBRSet {
    // Biberschwanz-Ziegel: Reihen mit versetzten, gerundeten Unterkanten.
    const rows = 14, cols = 10;
    const tile = (u: number, v: number) => {
      const r = Math.floor(v * rows);
      const off = (r % 2) * 0.5;
      const cu = (u * cols + off) % 1;
      const cv = (v * rows) % 1;
      const edge = Math.min(cu, 1 - cu);
      const round = cv > 0.82 ? Math.max(0, 1 - Math.abs(cu - 0.5) * 2.2) * 0 : 0;
      const lip = cv < 0.12 ? -0.5 : 0;
      const gap = edge < 0.05 ? -0.45 : 0;
      const dome = Math.sin(cu * Math.PI) * 0.25;
      return { h: 0.5 + dome + lip + gap + round + cv * 0.15, cu, cv, r, id: Math.floor(u * cols + off) + r * 31 };
    };
    return proceduralSet({
      size: 512, repeat: 1, normalStrength: 3.0,
      height: (u, v) => tile(u, v).h + fbm(u * 60, v * 60, 60, 2, 4) * 0.08,
      shade: (x, y) => {
        const t = tile(x / 512, y / 512);
        const tone = hash2(t.id, t.r, 5);
        const moss = fbm(x / 512 * 6, y / 512 * 6, 6, 3, 90) > 0.66 ? 0.35 : 0;
        let r = 128 + tone * 50, g = 62 + tone * 30, b = 42 + tone * 18;
        r = r * (1 - moss) + 70 * moss; g = g * (1 - moss) + 78 * moss; b = b * (1 - moss) + 48 * moss;
        const dark = t.h < 0.25 ? 0.55 : 1;
        return { col: [clamp255(r * dark), clamp255(g * dark), clamp255(b * dark)], rough: 0.72 + tone * 0.15, ao: dark < 1 ? 0.55 : 0.95, h: t.h };
      },
    });
  },
  cobble(): PBRSet {
    return proceduralSet({
      size: 512, repeat: 1, normalStrength: 3.2,
      height: (u, v) => {
        const gx = u * 12, gy = v * 12;
        const cx = Math.floor(gx), cy = Math.floor(gy);
        const fx = gx - cx - 0.5, fy = gy - cy - 0.5;
        const d = Math.max(Math.abs(fx), Math.abs(fy));
        return (d > 0.42 ? 0.1 : 0.55 + (0.42 - d) * 0.6) + fbm(u * 50, v * 50, 50, 2, 6) * 0.08;
      },
      shade: (x, y, h) => {
        const gx = Math.floor((x / 512) * 12), gy = Math.floor((y / 512) * 12);
        const tone = hash2(gx, gy, 13);
        const base = 92 + tone * 46;
        const k = h < 0.3 ? 0.55 : 1;
        return { col: [clamp255((base + 6) * k), clamp255(base * k), clamp255((base - 6) * k)], rough: 0.8, ao: k < 1 ? 0.5 : 0.95, h };
      },
    });
  },
};

async function exists(url: string): Promise<boolean> {
  try {
    const r = await fetch(url, { method: "HEAD" });
    if (!r.ok) return false;
    const ct = r.headers.get("content-type") || "";
    // Vite liefert fuer fehlende Dateien index.html mit 200 zurueck.
    return !ct.includes("text/html");
  } catch { return false; }
}

function prep(t: THREE.Texture, srgb: boolean, repeat: number): THREE.Texture {
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}

export interface LoadedAssets {
  asphalt: PBRSet;
  grass: PBRSet;
  plaster: PBRSet;
  roof: PBRSet;
  cobble: PBRSet;
  hdrDay: THREE.DataTexture | null;
  hdrEvening: THREE.DataTexture | null;
  report: string[];
}

export async function loadAssets(base: string): Promise<LoadedAssets> {
  const report: string[] = [];
  const tl = new THREE.TextureLoader();
  const loadSet = async (name: keyof typeof procedural, repeat: number): Promise<PBRSet> => {
    const urls = ["diff", "nor", "arm"].map((k) => `${base}textures/${name}_${k}.jpg`);
    const ok = (await Promise.all(urls.map(exists))).every(Boolean);
    if (ok) {
      try {
        const [d, n, a] = await Promise.all(urls.map((u) => tl.loadAsync(u)));
        report.push(`${name}: polyhaven`);
        const arm = prep(a, false, repeat);
        return { map: prep(d, true, repeat), normalMap: prep(n, false, repeat), aoMap: arm, roughnessMap: arm, metalnessMap: arm, source: "polyhaven" };
      } catch { /* Fallback unten */ }
    }
    report.push(`${name}: prozedural`);
    return procedural[name]();
  };
  const loadHdr = async (file: string): Promise<THREE.DataTexture | null> => {
    const url = `${base}textures/${file}`;
    if (!(await exists(url))) { report.push(`${file}: fehlt (prozeduraler Himmel)`); return null; }
    try {
      const t = await new HDRLoader().loadAsync(url);
      t.mapping = THREE.EquirectangularReflectionMapping;
      report.push(`${file}: polyhaven`);
      return t;
    } catch { report.push(`${file}: Ladefehler`); return null; }
  };
  const [asphalt, grass, plaster, roof, hdrDay, hdrEvening] = await Promise.all([
    loadSet("asphalt", 1), loadSet("grass", 1), loadSet("plaster", 1), loadSet("roof", 1),
    loadHdr("sky_day.hdr"), loadHdr("sky_evening.hdr"),
  ]);
  const cobble = procedural.cobble();
  return { asphalt, grass, plaster, roof, cobble, hdrDay, hdrEvening, report };
}

/** Prozeduraler Himmel als Equirect-Textur (Fallback, wenn kein HDRI auf der Platte liegt). */
export function proceduralSky(zenith: RGB, horizon: RGB, ground: RGB, sunDir: THREE.Vector3, sunColor: RGB, sunSize: number): THREE.DataTexture {
  const w = 512, h = 256;
  const data = new Float32Array(w * h * 4);
  const sd = sunDir.clone().normalize();
  for (let y = 0; y < h; y++) {
    const theta = (y / h) * Math.PI; // 0 oben
    const el = Math.PI / 2 - theta;
    for (let x = 0; x < w; x++) {
      const phi = (x / w) * Math.PI * 2 - Math.PI;
      const dx = Math.cos(el) * Math.sin(phi), dy = Math.sin(el), dz = Math.cos(el) * Math.cos(phi);
      let c: RGB;
      if (dy >= 0) {
        const t = Math.pow(1 - dy, 2.2);
        c = [zenith[0] + (horizon[0] - zenith[0]) * t, zenith[1] + (horizon[1] - zenith[1]) * t, zenith[2] + (horizon[2] - zenith[2]) * t];
      } else {
        const t = Math.min(1, -dy * 3);
        c = [horizon[0] + (ground[0] - horizon[0]) * t, horizon[1] + (ground[1] - horizon[1]) * t, horizon[2] + (ground[2] - horizon[2]) * t];
      }
      const cosA = dx * sd.x + dy * sd.y + dz * sd.z;
      const glow = Math.pow(Math.max(0, cosA), 24) * 0.6;
      const disc = cosA > Math.cos(sunSize) ? 18 : 0;
      const i = (y * w + x) * 4;
      data[i] = c[0] + sunColor[0] * (glow + disc);
      data[i + 1] = c[1] + sunColor[1] * (glow + disc);
      data[i + 2] = c[2] + sunColor[2] * (glow + disc);
      data[i + 3] = 1;
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
