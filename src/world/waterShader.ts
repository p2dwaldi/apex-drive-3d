import * as THREE from "three";

export interface LiquidWaterOptions {
  deepColor: number;
  shallowColor: number;
  sunSpecColor?: number;
  horizonColor?: number;
  skyZenithColor?: number;
  repeat?: number;
  waveSpeed?: number;
  roughness?: number;
  metalness?: number;
  bumpScale?: number;
}

export interface LiquidWaterHandle {
  material: THREE.MeshStandardMaterial;
  uniforms: { uWaterTime: { value: number } };
  textures: THREE.Texture[];
  update: (dt: number) => void;
  dispose: () => void;
}

function makeSeamlessWaveTexture(size = 256): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const cBump = document.createElement("canvas");
  cBump.width = size;
  cBump.height = size;
  const gb = cBump.getContext("2d")!;
  const imgB = gb.createImageData(size, size);

  const cMap = document.createElement("canvas");
  cMap.width = size;
  cMap.height = size;
  const gm = cMap.getContext("2d")!;
  const imgM = gm.createImageData(size, size);

  const tau = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const w1 = Math.sin((u * 3 + v * 2) * tau) * 0.35;
      const w2 = Math.sin((u * 5 - v * 4) * tau + 1.1) * 0.25;
      const w3 = Math.sin((u * 9 + v * 7) * tau + 2.4) * 0.20;
      const w4 = Math.cos((u * 13 - v * 11) * tau + 0.7) * 0.14;
      const h = 0.5 + (w1 + w2 + w3 + w4) * 0.5;
      const bVal = Math.max(0, Math.min(255, Math.round(h * 255)));

      const idx = (y * size + x) * 4;
      imgB.data[idx] = bVal;
      imgB.data[idx + 1] = bVal;
      imgB.data[idx + 2] = bVal;
      imgB.data[idx + 3] = 255;

      const crest = Math.max(0, (h - 0.66) * 2.8);
      const r = Math.min(255, Math.round(188 + crest * 64));
      const g = Math.min(255, Math.round(218 + crest * 36));
      const b = Math.min(255, Math.round(234 + crest * 20));
      imgM.data[idx] = r;
      imgM.data[idx + 1] = g;
      imgM.data[idx + 2] = b;
      imgM.data[idx + 3] = 255;
    }
  }
  gb.putImageData(imgB, 0, 0);
  gm.putImageData(imgM, 0, 0);

  const bump = new THREE.CanvasTexture(cBump);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.anisotropy = 4;

  const map = new THREE.CanvasTexture(cMap);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  return { map, bump };
}

/**
 * Felix-Yang Reflective Caustic Water (MeshStandardMaterial + onBeforeCompile, 0 transmission!):
 * - Dual-wave animated surface + golden-horizon & cobalt-zenith Fresnel sky reflection
 * - Subtle animated turquoise underwater caustic lattice shimmer
 */
export function createLiquidWaterMaterial(opts: LiquidWaterOptions): LiquidWaterHandle {
  const { map, bump } = makeSeamlessWaveTexture(256);
  const rep = opts.repeat ?? 28;
  map.repeat.set(rep, rep);
  bump.repeat.set(rep, rep);

  const uniforms = {
    uWaterTime: { value: 0 },
    uDeepCol: { value: new THREE.Color(opts.deepColor) },
    uShallowCol: { value: new THREE.Color(opts.shallowColor) },
    uSunSpec: { value: new THREE.Color(opts.sunSpecColor ?? 0xffe4be) },
    uHorizonRefl: { value: new THREE.Color(opts.horizonColor ?? 0xe4b892) },
    uSkyZenith: { value: new THREE.Color(opts.skyZenithColor ?? 0x265492) },
  };
  const speed = opts.waveSpeed ?? 0.045;

  const material = new THREE.MeshStandardMaterial({
    color: opts.shallowColor,
    map,
    bumpMap: bump,
    bumpScale: opts.bumpScale ?? 0.26,
    roughness: opts.roughness ?? 0.14,
    metalness: opts.metalness ?? 0.20,
    envMapIntensity: 1.15,
    fog: true,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = uniforms.uWaterTime;
    shader.uniforms.uDeepCol = uniforms.uDeepCol;
    shader.uniforms.uShallowCol = uniforms.uShallowCol;
    shader.uniforms.uSunSpec = uniforms.uSunSpec;
    shader.uniforms.uHorizonRefl = uniforms.uHorizonRefl;
    shader.uniforms.uSkyZenith = uniforms.uSkyZenith;

    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
uniform float uWaterTime;
varying vec3 vWaterWPos;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
vec4 wPosTmp = modelMatrix * vec4(transformed, 1.0);
float swell = sin(wPosTmp.x * 0.045 + uWaterTime * 1.45) * 0.11 + cos(wPosTmp.z * 0.055 - uWaterTime * 1.15) * 0.09;
transformed.y += swell;
vWaterWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform float uWaterTime;
uniform vec3 uDeepCol;
uniform vec3 uShallowCol;
uniform vec3 uSunSpec;
uniform vec3 uHorizonRefl;
uniform vec3 uSkyZenith;
varying vec3 vWaterWPos;`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
vec2 wuv1 = vWaterWPos.xz * 0.032 + vec2(uWaterTime * 0.055, uWaterTime * 0.032);
vec2 wuv2 = vWaterWPos.xz * 0.058 + vec2(-uWaterTime * 0.042, uWaterTime * 0.061);
float r1 = sin(wuv1.x * 6.2831 + cos(wuv1.y * 5.0)) * 0.5 + 0.5;
float r2 = cos(wuv2.y * 6.2831 - sin(wuv2.x * 4.5)) * 0.5 + 0.5;
float ripple = r1 * 0.55 + r2 * 0.45;

// Subtle animated underwater caustic lattice (bright Voronoi-like interference web)
vec2 cuv1 = vWaterWPos.xz * 0.11 + vec2(uWaterTime * 0.14, -uWaterTime * 0.09);
vec2 cuv2 = vWaterWPos.xz * 0.16 + vec2(-uWaterTime * 0.11, uWaterTime * 0.13);
float ca1 = abs(sin(cuv1.x * 3.1 + sin(cuv1.y * 2.7)) * cos(cuv1.y * 3.3 + cos(cuv1.x * 2.4)));
float ca2 = abs(sin(cuv2.x * 2.9 - cos(cuv2.y * 3.2)) * cos(cuv2.y * 2.6 + sin(cuv2.x * 3.1)));
float caustic = pow(1.0 - min(ca1, ca2), 4.5) * 0.34;

vec3 viewDirW = normalize(cameraPosition - vWaterWPos);
float fresnel = pow(1.0 - max(0.0, viewDirW.y), 2.8);
vec3 skyRefl = mix(uSkyZenith, uHorizonRefl, clamp(fresnel * 1.15 + 0.15, 0.0, 1.0));
vec3 waterBody = mix(uDeepCol, uShallowCol, clamp(ripple * 0.58 + caustic * 0.85, 0.0, 1.0));
waterBody += vec3(0.28, 0.72, 0.78) * caustic * (1.0 - fresnel * 0.65);

float glint = smoothstep(0.82, 0.99, ripple) * (0.24 + fresnel * 0.52);
vec3 combined = mix(waterBody, skyRefl, clamp(fresnel * 0.56, 0.0, 0.62)) + uSunSpec * glint;
diffuseColor.rgb = mix(diffuseColor.rgb * waterBody * 1.25, combined, 0.72);`,
      );
  };
  material.customProgramCacheKey = () => "apex_felix_caustic_water_v2";

  return {
    material,
    uniforms: { uWaterTime: uniforms.uWaterTime },
    textures: [map, bump],
    update: (dt: number) => {
      uniforms.uWaterTime.value += dt;
      map.offset.x = (map.offset.x + dt * speed) % 1;
      map.offset.y = (map.offset.y + dt * speed * 0.62) % 1;
      bump.offset.x = (bump.offset.x - dt * speed * 0.78) % 1;
      bump.offset.y = (bump.offset.y + dt * speed * 0.92) % 1;
    },
    dispose: () => {
      material.dispose();
      map.dispose();
      bump.dispose();
    },
  };
}
