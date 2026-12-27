import * as THREE from "three";

export interface GrassUniforms {
  uTime: { value: number };
  uCar: { value: THREE.Vector3 };
  uWind: { value: number };
}

export interface RoadSampleLike {
  x: number;
  z: number;
  y: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  s: number;
}

/**
 * Compact 3-blade branched grass tuft geometry (6 triangles per tuft, sunlit olive->meadow vertex gradient).
 */
export function createBranchedGrassTuftGeo(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const baseColor = new THREE.Color(0x283e1c);
  const midColor = new THREE.Color(0x4b742c);
  const tipColor = new THREE.Color(0x88b84c);

  const blades = [
    { angle: 0.0, lean: 0.14, h: 0.52, w: 0.13, ox: 0.0, oz: 0.0, tint: 1.0 },
    { angle: 2.09, lean: 0.18, h: 0.44, w: 0.12, ox: 0.07, oz: -0.04, tint: 0.92 },
    { angle: 4.19, lean: 0.16, h: 0.48, w: 0.12, ox: -0.06, oz: 0.06, tint: 1.06 },
  ];

  const cTmp = new THREE.Color();
  let vBase = 0;

  for (const b of blades) {
    const ca = Math.cos(b.angle);
    const sa = Math.sin(b.angle);
    const hw = b.w * 0.5;
    // Left-base, right-base, mid-left, mid-right, tip (3 tris? Keep 2 tris per blade = 6 tris total!)
    // Use 4 verts (base-L, base-R, mid-C, tip) -> 2 triangles per blade = 6 triangles per tuft!
    const lx = b.ox - ca * hw;
    const lz = b.oz - sa * hw;
    const rx = b.ox + ca * hw;
    const rz = b.oz + sa * hw;
    const mx = b.ox + sa * b.lean * 0.45;
    const mz = b.oz - ca * b.lean * 0.45;
    const tx = b.ox + sa * b.lean;
    const tz = b.oz - ca * b.lean;

    positions.push(
      lx, 0, lz,
      rx, 0, rz,
      mx, b.h * 0.55, mz,
      tx, b.h, tz,
    );

    // Upward-biased normals so sunlit meadows never look flat or harsh
    for (let k = 0; k < 4; k++) {
      normals.push(sa * 0.28, 0.92, -ca * 0.28);
    }

    cTmp.copy(baseColor).multiplyScalar(b.tint);
    colors.push(cTmp.r, cTmp.g, cTmp.b, cTmp.r, cTmp.g, cTmp.b);
    cTmp.copy(midColor).multiplyScalar(b.tint);
    colors.push(cTmp.r, cTmp.g, cTmp.b);
    cTmp.copy(tipColor).multiplyScalar(b.tint);
    colors.push(cTmp.r, cTmp.g, cTmp.b);

    // 2 triangles per blade: (0,1,2) and (1,3,2) -> wait: (0,1,2) + (0,2,3)? Let's form a tapered diamond-blade:
    // base-L (0), base-R (1), tip (3) with mid-center (2)
    indices.push(vBase, vBase + 1, vBase + 2);
    indices.push(vBase + 1, vBase + 3, vBase + 2);
    vBase += 4;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

/**
 * Wind-swaying PBR grass material using onBeforeCompile (0 transmission, 1 DC for all instances).
 */
export function createWindGrassMaterial(
  grassUniforms: GrassUniforms,
  tintHex = 0xd8e8c8,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: tintHex,
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGrassTime = grassUniforms.uTime;
    shader.uniforms.uGrassCar = grassUniforms.uCar;
    shader.uniforms.uGrassWind = grassUniforms.uWind;

    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
uniform float uGrassTime;
uniform vec3 uGrassCar;
uniform float uGrassWind;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
float bladeTip = clamp(position.y * 1.9, 0.0, 1.0);
#ifdef USE_INSTANCING
  vec3 instPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
#else
  vec3 instPos = vec3(0.0);
#endif
float phase = instPos.x * 0.27 + instPos.z * 0.21;
float windWave = sin(uGrassTime * 2.1 + phase) * 0.14 + sin(uGrassTime * 3.8 + phase * 1.7) * 0.05;
float windAmt = max(0.35, uGrassWind) * bladeTip * bladeTip;
transformed.x += windWave * windAmt;
transformed.z += windWave * 0.65 * windAmt;
vec2 toCar = instPos.xz - uGrassCar.xz;
float carDist = length(toCar);
if (carDist < 2.6 && carDist > 0.01) {
  float push = (1.0 - carDist / 2.6) * 0.35 * bladeTip;
  vec2 dir = toCar / carDist;
  transformed.x += dir.x * push;
  transformed.z += dir.y * push;
  transformed.y *= (1.0 - push * 0.45);
}`,
      );
  };
  mat.customProgramCacheKey = () => "apex_wind_grass_v1";
  return mat;
}

function hash1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export interface RoadsideGrassOptions {
  road: RoadSampleLike[];
  heightAt: (x: number, z: number) => number;
  minLat: number;
  maxLat: number;
  maxInstances: number;
  step?: number;
  seed?: number;
  tintHex?: number;
  grassUniforms: GrassUniforms;
  exclude?: (x: number, z: number, sample: RoadSampleLike) => boolean;
}

/**
 * Static InstancedMesh roadside grass field (1 Draw Call, <= maxInstances * 6 triangles).
 */
export function buildRoadsideGrassField(opts: RoadsideGrassOptions): {
  mesh: THREE.InstancedMesh;
  count: number;
  dispose: () => void;
} {
  const geo = createBranchedGrassTuftGeo();
  const mat = createWindGrassMaterial(opts.grassUniforms, opts.tintHex ?? 0xd8e8c8);
  const matrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  const step = Math.max(1, opts.step ?? 1);
  const seed = opts.seed ?? 19;

  for (let i = 0; i < opts.road.length && matrices.length < opts.maxInstances; i += step) {
    const r = opts.road[i];
    for (const side of [-1, 1] as const) {
      if (matrices.length >= opts.maxInstances) break;
      const h1 = hash1(i * 13.7 + side * 7.3 + seed);
      const h2 = hash1(i * 29.1 + side * 11.9 + seed);
      const h3 = hash1(i * 43.3 + side * 5.1 + seed);
      const lat = opts.minLat + h1 * (opts.maxLat - opts.minLat);
      const along = (h2 - 0.5) * 2.4;
      const gx = r.x + r.nx * (side * lat) + r.tx * along;
      const gz = r.z + r.nz * (side * lat) + r.tz * along;
      if (opts.exclude && opts.exclude(gx, gz, r)) continue;
      const gy = opts.heightAt(gx, gz) - 0.04;
      if (Math.abs(gy - r.y) > 4.5) continue;

      const scaleXZ = 0.85 + h3 * 0.85;
      const scaleY = 0.78 + h2 * 0.72;
      dummy.position.set(gx, gy, gz);
      dummy.rotation.set(0, h1 * Math.PI * 2, 0);
      dummy.scale.set(scaleXZ, scaleY, scaleXZ);
      dummy.updateMatrix();
      matrices.push(dummy.matrix.clone());
    }
  }

  const count = Math.max(1, matrices.length);
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.name = "RoadsideGrassField";
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  for (let i = 0; i < matrices.length; i++) {
    mesh.setMatrixAt(i, matrices[i]);
  }
  mesh.count = matrices.length;
  mesh.instanceMatrix.needsUpdate = true;

  return {
    mesh,
    count: matrices.length,
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}

/**
 * Pooled roadside grass field for long stages (e.g. 8.5 km Alpine) — 1 DC, strictly capped visible tris!
 */
export function buildPooledStageGrassField(
  opts: RoadsideGrassOptions & { windowM?: number; poolSize: number },
): {
  mesh: THREE.InstancedMesh;
  totalPlaced: number;
  updatePool: (playerS: number) => void;
  dispose: () => void;
} {
  const geo = createBranchedGrassTuftGeo();
  const mat = createWindGrassMaterial(opts.grassUniforms, opts.tintHex ?? 0xd8e8c8);
  const entries: { s: number; m: THREE.Matrix4 }[] = [];
  const dummy = new THREE.Object3D();
  const step = Math.max(1, opts.step ?? 2);
  const seed = opts.seed ?? 31;
  const windowM = opts.windowM ?? 240;

  for (let i = 0; i < opts.road.length && entries.length < opts.maxInstances; i += step) {
    const r = opts.road[i];
    for (const side of [-1, 1] as const) {
      if (entries.length >= opts.maxInstances) break;
      const h1 = hash1(i * 17.3 + side * 9.1 + seed);
      const h2 = hash1(i * 31.7 + side * 3.7 + seed);
      const h3 = hash1(i * 53.1 + side * 13.3 + seed);
      const lat = opts.minLat + h1 * (opts.maxLat - opts.minLat);
      const gx = r.x + r.nx * (side * lat);
      const gz = r.z + r.nz * (side * lat);
      if (opts.exclude && opts.exclude(gx, gz, r)) continue;
      const gy = opts.heightAt(gx, gz) - 0.04;
      if (Math.abs(gy - r.y) > 4.2) continue;

      const scaleXZ = 0.85 + h3 * 0.8;
      const scaleY = 0.78 + h2 * 0.68;
      dummy.position.set(gx, gy, gz);
      dummy.rotation.set(0, h1 * Math.PI * 2, 0);
      dummy.scale.set(scaleXZ, scaleY, scaleXZ);
      dummy.updateMatrix();
      entries.push({ s: r.s, m: dummy.matrix.clone() });
    }
  }

  const poolCap = Math.min(opts.poolSize, Math.max(1, entries.length));
  const mesh = new THREE.InstancedMesh(geo, mat, poolCap);
  mesh.name = "StageRoadsideGrassPool";
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.count = 0;

  const updatePool = (playerS: number) => {
    let n = 0;
    for (let i = 0; i < entries.length && n < poolCap; i++) {
      if (Math.abs(entries[i].s - playerS) <= windowM) {
        mesh.setMatrixAt(n++, entries[i].m);
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
  };

  return {
    mesh,
    totalPlaced: entries.length,
    updatePool,
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}

/**
 * Endless-roadside grass pool following the car along streaming road samples (1 DC).
 */
export function buildEndlessGrassPool(opts: {
  heightAt: (x: number, z: number) => number;
  minLat: number;
  maxLat: number;
  poolSize: number;
  tintHex?: number;
  seed?: number;
  grassUniforms: GrassUniforms;
}): {
  mesh: THREE.InstancedMesh;
  follow: (carPos: THREE.Vector3, road: RoadSampleLike[]) => void;
  dispose: () => void;
} {
  const geo = createBranchedGrassTuftGeo();
  const mat = createWindGrassMaterial(opts.grassUniforms, opts.tintHex ?? 0xb8d4a0);
  const mesh = new THREE.InstancedMesh(geo, mat, opts.poolSize);
  mesh.name = "EndlessRoadsideGrassPool";
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.count = 0;

  const dummy = new THREE.Object3D();
  const seed = opts.seed ?? 61;
  let lastBucket = -999999;

  const follow = (carPos: THREE.Vector3, road: RoadSampleLike[]) => {
    const bucket = Math.floor(carPos.z / 24);
    if (bucket === lastBucket || road.length === 0) return;
    lastBucket = bucket;

    let n = 0;
    for (let i = 0; i < road.length && n < opts.poolSize; i++) {
      const r = road[i];
      if (Math.abs(r.z - carPos.z) > 150) continue;
      for (const side of [-1, 1] as const) {
        if (n >= opts.poolSize) break;
        const key = Math.round(r.z * 0.5) * 19 + side * 7 + seed;
        const h1 = hash1(key);
        const h2 = hash1(key + 17.3);
        const h3 = hash1(key + 41.9);
        const lat = opts.minLat + h1 * (opts.maxLat - opts.minLat);
        const gx = r.x + r.nx * (side * lat);
        const gz = r.z + r.nz * (side * lat);
        const gy = opts.heightAt(gx, gz) - 0.04;
        if (Math.abs(gy - r.y) > 4.0) continue;
        const sXZ = 0.9 + h3 * 0.85;
        const sY = 0.85 + h2 * 0.7;
        dummy.position.set(gx, gy, gz);
        dummy.rotation.set(0, h1 * Math.PI * 2, 0);
        dummy.scale.set(sXZ, sY, sXZ);
        dummy.updateMatrix();
        mesh.setMatrixAt(n++, dummy.matrix);
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
  };

  return {
    mesh,
    follow,
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}
