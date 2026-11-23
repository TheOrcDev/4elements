import * as THREE from 'three';

export interface SanctumEnvMap {
  envMap: THREE.Texture;
  dispose: () => void;
}

interface HdrPanelSpec {
  position: [number, number, number];
  width: number;
  height: number;
  /** sRGB hex color converted to linear working space before HDR scaling */
  color: string;
  /** Optional hot-core tint for photographic specular peaks */
  hotCoreColor?: string;
  /** Peak linear HDR multiplier for the central lobe */
  coreIntensity: number;
  /** Broad linear HDR multiplier for the feathered skirt */
  haloIntensity: number;
  /** Extra incandescent peak boost near center */
  hotCoreBoost?: number;
  /** Superellipse exponent: 2.0 = disc/ellipse, 3.2-4.0 = studio strip box */
  shape: number;
  /** Exponential falloff rate for the core */
  coreFalloff: number;
  /** Exponential falloff rate for the outer halo */
  haloFalloff: number;
  /** Optional local Z roll in radians after facing the origin */
  roll?: number;
}

const SKY_DOME_VERTEX = /* glsl */ `
varying vec3 vWorldDir;

void main() {
  vWorldDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_DOME_FRAGMENT = /* glsl */ `
varying vec3 vWorldDir;

void main() {
  vec3 dir = normalize(vWorldDir);
  float y = dir.y;

  // Core twilight vertical palette in linear HDR space
  vec3 zenithIndigo = vec3(0.010, 0.016, 0.072);
  vec3 midSkyIndigo = vec3(0.028, 0.038, 0.125);
  vec3 horizonViolet = vec3(0.118, 0.088, 0.228);
  vec3 obsidianNadir = vec3(0.005, 0.006, 0.013);
  vec3 mineralUnderBounce = vec3(0.014, 0.018, 0.032);

  // Upper hemisphere: rich slate-violet horizon -> mid indigo -> deep twilight zenith
  float upperLow = smoothstep(0.0, 0.28, y);
  float upperHigh = smoothstep(0.22, 0.92, y);
  vec3 upperSky = mix(horizonViolet, midSkyIndigo, upperLow);
  upperSky = mix(upperSky, zenithIndigo, upperHigh);

  // Lower hemisphere: slate-violet horizon -> dark obsidian nadir
  float lowerMask = 1.0 - smoothstep(-0.34, 0.02, y);
  float deepNadir = 1.0 - smoothstep(-0.95, -0.25, y);
  vec3 lowerSky = mix(horizonViolet * 0.72, mineralUnderBounce, lowerMask);
  lowerSky = mix(lowerSky, obsidianNadir, deepNadir);

  vec3 col = mix(lowerSky, upperSky, smoothstep(-0.04, 0.05, y));

  // Luminous twilight horizon rim band for crisp Fresnel reflections on water & obsidian
  float hy = (y - 0.035) * 7.5;
  float horizonBand = exp(-(hy * hy));
  vec2 horizDir = vec2(dir.x, dir.z);
  float horizLen = length(horizDir);
  vec2 horizNorm = horizLen > 0.0001 ? horizDir / horizLen : vec2(0.0, -1.0);
  float azimuthWarm = smoothstep(-0.2, 0.85, dot(horizNorm, normalize(vec2(-0.82, -0.57))));
  float azimuthCool = smoothstep(-0.2, 0.85, dot(horizNorm, normalize(vec2(0.84, -0.54))));
  vec3 duskTint = mix(vec3(0.15, 0.12, 0.26), vec3(0.32, 0.14, 0.16), azimuthWarm * 0.65);
  duskTint = mix(duskTint, vec3(0.08, 0.22, 0.36), azimuthCool * 0.65);
  col += duskTint * horizonBand * 0.55;

  // Subtle high-altitude celestial veil for organic glossy reflections across upper dome
  float veilWave = 0.5 + 0.5 * sin(dir.x * 5.0 + dir.z * 3.5 + y * 4.0) * cos(dir.z * 4.5 - dir.x * 2.5);
  float veilBand = smoothstep(0.18, 0.55, y) * (1.0 - smoothstep(0.62, 0.96, y));
  col += vec3(0.035, 0.048, 0.110) * veilWave * veilBand;

  gl_FragColor = vec4(col, 1.0);
}
`;

const HDR_SOFTBOX_VERTEX = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const HDR_SOFTBOX_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uHotCoreColor;
uniform float uCoreIntensity;
uniform float uHaloIntensity;
uniform float uHotCoreBoost;
uniform float uShape;
uniform float uCoreFalloff;
uniform float uHaloFalloff;

varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  vec2 ap = max(abs(p), vec2(0.0001));
  float sumP = pow(ap.x, uShape) + pow(ap.y, uShape);
  float d = pow(max(sumP, 0.0001), 1.0 / uShape);

  // Smooth zero-seam boundary fade so reflections have zero rectangular hard edges
  float edgeMask = 1.0 - smoothstep(0.12, 1.0, d);

  float d2 = d * d;
  float core = exp(-d2 * uCoreFalloff) * edgeMask;
  float halo = exp(-d2 * uHaloFalloff) * edgeMask;
  float hotCore = core * core * sqrt(max(core, 0.0));

  vec3 radiance = uColor * (halo * uHaloIntensity + core * uCoreIntensity);
  radiance += uHotCoreColor * hotCore * uHotCoreBoost;

  gl_FragColor = vec4(radiance, 1.0);
}
`;

// Bespoke studio-grade HDR lobes aligned with the Four Elements Sanctum quadrants:
// Fire (-X,-Z), Water (+X,-Z), Earth (-X,+Z), Air (+X,+Z), Overview camera (+Z).
const HDR_PANELS: readonly HdrPanelSpec[] = [
  // 1. High-intensity warm solar-amber key reflection lobe (peak HDR > 5.0)
  {
    position: [-20, 17, -14],
    width: 15.5,
    height: 15.5,
    color: '#ffab40',
    hotCoreColor: '#fff2cf',
    coreIntensity: 5.2,
    haloIntensity: 1.45,
    hotCoreBoost: 2.6,
    shape: 2.0,
    coreFalloff: 5.2,
    haloFalloff: 1.65,
  },
  // Broad warm solar-amber atmospheric bloom behind key lobe for satin bronze & basalt
  {
    position: [-21, 15.5, -15],
    width: 30.0,
    height: 24.0,
    color: '#ff7d29',
    coreIntensity: 1.25,
    haloIntensity: 0.72,
    shape: 2.0,
    coreFalloff: 2.6,
    haloFalloff: 1.15,
  },
  // Low volcanic amber fire-horizon bounce catching caldera & lower rock bevels
  {
    position: [-24, 4.5, -10],
    width: 19.0,
    height: 10.5,
    color: '#ff5d1c',
    hotCoreColor: '#ffca78',
    coreIntensity: 2.15,
    haloIntensity: 0.65,
    hotCoreBoost: 0.8,
    shape: 2.2,
    coreFalloff: 4.0,
    haloFalloff: 1.5,
  },

  // 2. Cool celestial cyan rim reflection lobe (peak HDR > 4.2)
  {
    position: [21, 14.5, -15],
    width: 16.5,
    height: 14.5,
    color: '#34dcff',
    hotCoreColor: '#e0fbff',
    coreIntensity: 4.1,
    haloIntensity: 1.15,
    hotCoreBoost: 1.85,
    shape: 2.2,
    coreFalloff: 4.8,
    haloFalloff: 1.65,
  },
  // Sweeping cerulean side-rim specular ribbon for Water waves & Air ribbons
  {
    position: [25, 7.8, -3],
    width: 21.0,
    height: 8.0,
    color: '#22c1ff',
    hotCoreColor: '#c9f6ff',
    coreIntensity: 2.55,
    haloIntensity: 0.75,
    hotCoreBoost: 0.95,
    shape: 3.1,
    coreFalloff: 4.5,
    haloFalloff: 1.7,
    roll: -0.14,
  },
  // High celestial indigo-violet fill harmonizing with Confluence & twilight sky
  {
    position: [9, 23, -18],
    width: 24.0,
    height: 13.5,
    color: '#8f7eff',
    coreIntensity: 1.15,
    haloIntensity: 0.55,
    shape: 2.3,
    coreFalloff: 3.0,
    haloFalloff: 1.25,
  },

  // 3. Soft emerald earth-bounce lobes (enriching crystal facets, bronze & rock undersides)
  {
    position: [-19, -4.5, 13],
    width: 24.0,
    height: 14.0,
    color: '#2de39a',
    coreIntensity: 1.25,
    haloIntensity: 0.52,
    shape: 2.0,
    coreFalloff: 3.1,
    haloFalloff: 1.3,
  },
  {
    position: [-22, 3.2, 15],
    width: 17.5,
    height: 9.5,
    color: '#3eeaa6',
    coreIntensity: 0.92,
    haloIntensity: 0.42,
    shape: 2.2,
    coreFalloff: 3.5,
    haloFalloff: 1.45,
  },

  // 4. Pearl-white sky specular strips (razor-clean liquid & metallic reflection tracks)
  {
    position: [0, 28, -6],
    width: 34.0,
    height: 4.2,
    color: '#eef6ff',
    hotCoreColor: '#ffffff',
    coreIntensity: 3.35,
    haloIntensity: 0.85,
    hotCoreBoost: 1.35,
    shape: 3.6,
    coreFalloff: 5.5,
    haloFalloff: 1.9,
  },
  // Front-left warm-pearl diagonal specular strip
  {
    position: [-12, 23, 12],
    width: 22.0,
    height: 3.5,
    color: '#fff4e6',
    hotCoreColor: '#ffffff',
    coreIntensity: 2.35,
    haloIntensity: 0.62,
    hotCoreBoost: 0.9,
    shape: 3.6,
    coreFalloff: 5.2,
    haloFalloff: 1.85,
    roll: 0.34,
  },
  // Front-right cool pearl-ice diagonal specular strip
  {
    position: [13, 21.5, 11],
    width: 22.0,
    height: 3.5,
    color: '#e6f5ff',
    hotCoreColor: '#ffffff',
    coreIntensity: 2.55,
    haloIntensity: 0.66,
    hotCoreBoost: 0.95,
    shape: 3.6,
    coreFalloff: 5.2,
    haloFalloff: 1.85,
    roll: -0.32,
  },
  // Subtle zenith moon-pearl crown fill for upward-facing wet surfaces
  {
    position: [0, 33, 2.5],
    width: 15.0,
    height: 15.0,
    color: '#dae6ff',
    coreIntensity: 1.05,
    haloIntensity: 0.48,
    shape: 2.0,
    coreFalloff: 3.2,
    haloFalloff: 1.35,
  },

  // 5. Gentle twilight front-fill behind overview camera so dark obsidian keeps readable form
  {
    position: [0, 10, 27],
    width: 29.0,
    height: 13.5,
    color: '#7c88bd',
    coreIntensity: 0.56,
    haloIntensity: 0.28,
    shape: 2.2,
    coreFalloff: 2.8,
    haloFalloff: 1.25,
  },
];

function createSoftboxMaterial(spec: HdrPanelSpec): THREE.ShaderMaterial {
  const baseColor = new THREE.Color(spec.color);
  const hotCoreColor = new THREE.Color(spec.hotCoreColor ?? spec.color);

  return new THREE.ShaderMaterial({
    vertexShader: HDR_SOFTBOX_VERTEX,
    fragmentShader: HDR_SOFTBOX_FRAGMENT,
    uniforms: {
      uColor: { value: baseColor },
      uHotCoreColor: { value: hotCoreColor },
      uCoreIntensity: { value: spec.coreIntensity },
      uHaloIntensity: { value: spec.haloIntensity },
      uHotCoreBoost: { value: spec.hotCoreBoost ?? 0.0 },
      uShape: { value: spec.shape },
      uCoreFalloff: { value: spec.coreFalloff },
      uHaloFalloff: { value: spec.haloFalloff },
    },
    side: THREE.DoubleSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
  });
}

export function createSanctumEnvMap(renderer: THREE.WebGLRenderer): SanctumEnvMap {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x05070d);

  const tempGeometries: THREE.BufferGeometry[] = [];
  const tempMaterials: THREE.Material[] = [];

  // 1. Enclosing procedural twilight sky dome
  const domeGeometry = new THREE.SphereGeometry(52, 64, 40);
  const domeMaterial = new THREE.ShaderMaterial({
    vertexShader: SKY_DOME_VERTEX,
    fragmentShader: SKY_DOME_FRAGMENT,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
  });
  tempGeometries.push(domeGeometry);
  tempMaterials.push(domeMaterial);

  const skyDome = new THREE.Mesh(domeGeometry, domeMaterial);
  skyDome.renderOrder = 0;
  envScene.add(skyDome);

  // 2. Glowing HDR light panels oriented toward the sanctum origin
  for (const spec of HDR_PANELS) {
    const panelGeometry = new THREE.PlaneGeometry(spec.width, spec.height);
    const panelMaterial = createSoftboxMaterial(spec);
    tempGeometries.push(panelGeometry);
    tempMaterials.push(panelMaterial);

    const panelMesh = new THREE.Mesh(panelGeometry, panelMaterial);
    panelMesh.renderOrder = 1;
    const [x, y, z] = spec.position;
    panelMesh.position.set(x, y, z);

    // Avoid gimbal degeneracy if a panel is ever placed directly on the Y axis
    if (Math.hypot(x, z) < 0.001) {
      panelMesh.up.set(0, 0, 1);
    }
    panelMesh.lookAt(0, 0, 0);

    if (spec.roll) {
      panelMesh.rotateZ(spec.roll);
    }

    envScene.add(panelMesh);
  }

  // 3. Bake prefiltered GGX HDR cubemap via PMREMGenerator
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const renderTarget = pmremGenerator.fromScene(envScene, 0.015, 0.1, 120);

  // 4. Immediately release all temporary baking resources
  envScene.clear();
  for (const geometry of tempGeometries) {
    geometry.dispose();
  }
  for (const material of tempMaterials) {
    material.dispose();
  }
  pmremGenerator.dispose();

  let disposed = false;

  return {
    envMap: renderTarget.texture,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      renderTarget.dispose();
    },
  };
}
