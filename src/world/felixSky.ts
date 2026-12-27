import * as THREE from "three";

export interface FelixSkyOptions {
  radius?: number;
  sunDir?: THREE.Vector3;
  zenithColor?: number;
  midSkyColor?: number;
  horizonColor?: number;
  cloudWarmColor?: number;
  cloudShadowColor?: number;
  cloudCoverage?: number;
}

export interface FelixSkyHandle {
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  material: THREE.ShaderMaterial;
  uniforms: {
    uSunDir: { value: THREE.Vector3 };
    uTime: { value: number };
    uZenith: { value: THREE.Color };
    uMidSky: { value: THREE.Color };
    uHorizon: { value: THREE.Color };
    uCloudWarm: { value: THREE.Color };
    uCloudShadow: { value: THREE.Color };
    uCloudCoverage: { value: number };
  };
  update: (dt: number, pos?: THREE.Vector3, yScale?: number) => void;
  dispose: () => void;
}

/**
 * Felix-Yang Physical Atmospheric Sky Dome (1 Draw Call):
 * - Deep Cobalt Zenith -> Soft Golden-Peach Horizon Haze (Rayleigh + Mie scattering)
 * - Multi-layered procedural volumetric cumulus banks with warm golden-silver tops & cool slate-blue-grey undersides
 * - Wispy upper-altitude cirrus streaks & anti-banding dither
 */
export function createFelixSkyDome(opts: FelixSkyOptions = {}): FelixSkyHandle {
  const radius = opts.radius ?? 1750;
  const sunDir = (opts.sunDir ?? new THREE.Vector3(0.76, 0.24, -0.58)).clone().normalize();

  const uniforms = {
    uSunDir: { value: sunDir },
    uTime: { value: 0 },
    uZenith: { value: new THREE.Color(opts.zenithColor ?? 0x102a5c) },
    uMidSky: { value: new THREE.Color(opts.midSkyColor ?? 0x3b6ca8) },
    uHorizon: { value: new THREE.Color(opts.horizonColor ?? 0xe4b892) },
    uCloudWarm: { value: new THREE.Color(opts.cloudWarmColor ?? 0xffe8cc) },
    uCloudShadow: { value: new THREE.Color(opts.cloudShadowColor ?? 0x5c6e8a) },
    uCloudCoverage: { value: opts.cloudCoverage ?? 0.52 },
  };

  const geometry = new THREE.SphereGeometry(radius, 32, 20);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform float uTime;
      uniform vec3 uZenith;
      uniform vec3 uMidSky;
      uniform vec3 uHorizon;
      uniform vec3 uCloudWarm;
      uniform vec3 uCloudShadow;
      uniform float uCloudCoverage;
      varying vec3 vDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float amp = 0.52;
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        for (int i = 0; i < 4; i++) {
          v += amp * vnoise(p);
          p = rot * p * 2.04 + vec2(13.7, 7.3);
          amp *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 rd = normalize(vDir);
        vec3 sd = normalize(uSunDir);
        float h = clamp(rd.y, 0.0, 1.0);
        float sunCos = max(0.0, dot(rd, sd));

        // 1. Physically-inspired Cobalt Zenith -> Soft Golden-Peach Horizon Gradient
        vec3 groundFade = mix(uCloudShadow * 0.48, uHorizon * 0.82, smoothstep(-0.18, 0.01, rd.y));
        vec3 sky = mix(groundFade, uHorizon, smoothstep(-0.02, 0.04, rd.y));
        sky = mix(sky, uMidSky, smoothstep(0.03, 0.28, h));
        sky = mix(sky, uZenith, smoothstep(0.22, 0.82, h));

        // Horizon golden-peach Mie scattering band (stronger towards sun azimuth)
        float horizonBand = pow(1.0 - h, 4.8);
        float sunAzimuth = pow(max(0.0, dot(normalize(vec3(rd.x, 0.0, rd.z)), normalize(vec3(sd.x, 0.0, sd.z)))), 2.0);
        sky = mix(sky, uHorizon * (1.02 + 0.14 * sunAzimuth), horizonBand * 0.58);

        // Soft warm solar glow (controlled, zero harsh #ffffff blowout)
        sky += vec3(1.0, 0.84, 0.64) * pow(sunCos, 10.0) * 0.22;
        sky += vec3(1.0, 0.94, 0.82) * pow(sunCos, 96.0) * 0.34;
        sky += vec3(1.0, 0.97, 0.90) * smoothstep(0.9985, 0.9998, sunCos) * 0.65;

        // 2. Soft Volumetric Cumulus Cloud Banks + Upper Cirrus Streaks
        if (rd.y > 0.012) {
          float invY = 1.0 / (rd.y + 0.14);
          vec2 drift = vec2(uTime * 0.008, uTime * 0.004);

          // High wispy cirrus streaks (Felix Yang signature upper sky texture)
          vec2 cirrusUv = rd.xz * invY * 0.85 * vec2(1.0, 2.4) + drift * 0.5;
          float cirrusN = fbm(cirrusUv * 1.8) * 0.65 + vnoise(cirrusUv * 4.5) * 0.35;
          float cirrusMask = smoothstep(0.56, 0.84, cirrusN)
            * smoothstep(0.10, 0.34, rd.y)
            * (1.0 - smoothstep(0.68, 0.96, rd.y));
          vec3 cirrusCol = mix(vec3(0.82, 0.88, 0.96), uCloudWarm, 0.38 + 0.35 * sunCos);
          sky = mix(sky, cirrusCol, cirrusMask * 0.34);

          // Multi-layered volumetric cumulus banks (warm sunlit tops + cool slate-blue-grey undersides)
          vec2 cloudUv = rd.xz * invY * 0.58 + drift;
          float baseN = fbm(cloudUv * 1.65);
          float puffN = fbm(cloudUv * 3.4 + vec2(4.2, -2.1));
          float density = baseN * 0.68 + puffN * 0.32;

          // Directional lighting sample towards sun for pseudo-volumetric self-shadowing
          vec2 sunStep = normalize(sd.xz + vec2(0.0001)) * 0.14;
          float sunSample = fbm((cloudUv + sunStep) * 1.65) * 0.68 + fbm((cloudUv + sunStep) * 3.4 + vec2(4.2, -2.1)) * 0.32;

          float thresh = 1.0 - uCloudCoverage;
          float cloudAlpha = smoothstep(thresh, thresh + 0.24, density);
          // Softly fade clouds near the horizon into golden haze
          float elevFade = smoothstep(0.015, 0.11, rd.y) * (1.0 - smoothstep(0.58, 0.92, rd.y));
          cloudAlpha *= elevFade;

          // Warm golden-silver sunlit crest vs cool slate-blue-grey underside
          float selfLit = clamp((density - sunSample) * 2.4 + 0.52, 0.0, 1.0);
          float silverLining = pow(sunCos, 5.0) * (1.0 - cloudAlpha * 0.45) * 0.42;
          vec3 cloudCol = mix(uCloudShadow, uCloudWarm, clamp(selfLit * 0.78 + silverLining, 0.0, 1.0));
          // Atmospheric aerial perspective blend near horizon
          cloudCol = mix(uHorizon * 0.96, cloudCol, smoothstep(0.02, 0.18, rd.y));

          sky = mix(sky, cloudCol, cloudAlpha * 0.86);
        }

        // Anti-banding dither
        sky += (hash21(gl_FragCoord.xy) - 0.5) / 255.0;
        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "FelixAtmosphericSkyDome";
  mesh.frustumCulled = false;

  return {
    mesh,
    geometry,
    material,
    uniforms,
    update: (dt: number, pos?: THREE.Vector3, yScale = 0.15) => {
      uniforms.uTime.value += dt;
      if (pos) mesh.position.set(pos.x, pos.y * yScale, pos.z);
    },
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}
