import * as THREE from 'three';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';

const ZENITH_COLOR = 0xa8deff;
const VORTEX_CORE_COLOR = 0x78c8ff;
const ION_ACCENT_COLOR = 0x9a8cff;

const HALO_RENDER_ORDER = 7;

interface IonCrackleSample {
  value: number;
  angle: number;
  altitudeJitter: number;
}

const UPDRAFT_COLUMN_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uSurge;
uniform float uSwirlDir;

varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vLocalPos;

void main() {
  vUv = uv;

  float h = uv.y;
  float breath = 1.0
    + 0.032 * sin(uTime * 1.35 - h * 4.2)
    + uSurge * 0.052 * sin(uTime * 2.55 - h * 5.8);
  float swayAmt = smoothstep(0.15, 0.95, h) * (0.042 + uSurge * 0.038);

  vec3 pos = position;
  pos.x *= breath;
  pos.z *= breath;
  pos.x += sin(uTime * 0.92 * uSwirlDir + h * 2.8) * swayAmt;
  pos.z += cos(uTime * 0.80 * uSwirlDir + h * 2.4) * swayAmt;

  vLocalPos = pos;

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  vNormalView = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPosition.xyz);

  gl_Position = projectionMatrix * mvPosition;
}
`;

const UPDRAFT_COLUMN_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uIonFlash;
uniform float uOpacityScale;
uniform float uFresnelPower;
uniform float uSwirlDir;
uniform vec3 uColorBottom;
uniform vec3 uColorMid;
uniform vec3 uColorTop;

varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vLocalPos;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float smoothValueNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);

  float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));

  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);

  float nxy0 = mix(nx00, nx10, u.y);
  float nxy1 = mix(nx01, nx11, u.y);

  return mix(nxy0, nxy1, u.z);
}

void main() {
  vec3 N = normalize(vNormalView);
  vec3 V = normalize(vViewDir);
  float ndotv = max(dot(N, V), 0.0);

  // Ultra-soft inverse-Fresnel radial fade (zero hard cylinder edges, NaN-safe)
  float radialFade = pow(max(ndotv, 0.0001), uFresnelPower) * smoothstep(0.0, 0.05, ndotv);

  // Seamless vertical fade from compass dais into the upper cloud eye
  float bottomFade = smoothstep(0.0, 0.24, vUv.y);
  float topFade = 1.0 - smoothstep(0.56, 1.0, vUv.y);
  float verticalFade = bottomFade * topFade;

  // Seam-free helical vapour striations via periodic cylindrical coordinates
  float theta = atan(vLocalPos.z, vLocalPos.x);
  float swirlRate = (0.56 + uSurge * 0.72) * uSwirlDir;
  float riseRate = 0.44 + uSurge * 0.58;

  float spiralA = theta * 2.0 - vUv.y * 5.0 + uTime * swirlRate;
  float spiralB = theta * 3.0 + vUv.y * 6.8 - uTime * (swirlRate * 0.68);
  float harmonicA = 0.5 + 0.5 * sin(spiralA + sin(vUv.y * 5.5 - uTime * riseRate) * 0.6);
  float harmonicB = 0.5 + 0.5 * cos(spiralB - uTime * riseRate * 1.25);

  float twistAngle = theta - vUv.y * 2.2 * uSwirlDir + uTime * (0.28 * uSwirlDir);
  float wispA = smoothValueNoise3(vec3(
    cos(twistAngle) * 1.4,
    vUv.y * 4.0 - uTime * riseRate,
    sin(twistAngle) * 1.4
  ));
  float wispB = smoothValueNoise3(vec3(
    cos(twistAngle * 2.0) * 2.1,
    vUv.y * 7.2 - uTime * (riseRate * 1.45),
    sin(twistAngle * 2.0) * 2.1
  ));
  float vapourField = wispA * 0.64 + wispB * 0.36;
  float striation = mix(0.62, 1.22, harmonicA * 0.42 + harmonicB * 0.18 + vapourField * 0.40);

  // Vertical celestial palette: opal-cyan core -> sky-silver -> lavender zenith
  vec3 col = mix(uColorBottom, uColorMid, smoothstep(0.08, 0.55, vUv.y));
  float crownBand = smoothstep(0.46, 0.96, vUv.y);
  col = mix(col, uColorTop, crownBand * (0.22 + uIonFlash * 0.48));

  // Delicate cool-cyan lift along the very center of the updraft axis
  float axisLift = pow(max(ndotv, 0.0001), 5.0) * 0.09;
  col += vec3(0.70, 0.88, 1.0) * axisLift;

  float energy = (0.35 + 0.65 * uIntensity) * (1.0 + uSurge * 0.30);
  float ionPulse = 1.0 + crownBand * uIonFlash * 0.50;
  float alpha = radialFade * verticalFade * striation * uOpacityScale * energy * ionPulse;
  alpha = clamp(alpha, 0.0, 0.16);

  gl_FragColor = vec4(col, alpha);
}
`;

const DAIS_GLOW_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const DAIS_GLOW_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uIonFlash;
uniform vec3 uInnerColor;
uniform vec3 uOuterColor;

varying vec2 vUv;

void main() {
  vec2 centered = (vUv - vec2(0.5, 0.5)) * 2.0;
  float r2 = dot(centered, centered);
  float r = sqrt(r2);

  // Smooth Gaussian radial falloff reaching 0.0 well inside the plane bounds
  float radial = exp(-r2 * 4.8) * (1.0 - smoothstep(0.18, 1.0, r));

  float angle = (r > 0.001) ? atan(centered.y, centered.x) : 0.0;
  float swirlWave = sin(angle * 4.0 - uTime * (1.2 + uSurge * 1.4) + r * 3.5);
  float swirl = 1.0 + 0.10 * swirlWave * smoothstep(0.0, 0.15, r);
  float breath = 0.94 + 0.06 * sin(uTime * 1.65);

  vec3 col = mix(uInnerColor, uOuterColor, smoothstep(0.0, 0.72, r));
  col += vec3(0.60, 0.55, 1.0) * (uIonFlash * 0.15 * (1.0 - min(r, 1.0)));

  float energy = (0.35 + 0.65 * uIntensity) * (1.0 + uSurge * 0.30);
  float alpha = radial * swirl * breath * 0.078 * energy;
  alpha = clamp(alpha, 0.0, 0.13);

  gl_FragColor = vec4(col, alpha);
}
`;

function hash1(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

/**
 * Evaluates a deterministic, double-peak high-altitude static storm crackle
 * envelope into `out` without any allocations.
 */
function sampleIonCrackle(t: number, out: IonCrackleSample): void {
  let peak = 0.0;
  let angle = 0.0;
  let altJitter = 0.0;

  // Two asynchronous storm discharge windows for organic, non-periodic crackles
  for (let w = 0; w < 2; w++) {
    const period = w === 0 ? 1.62 : 2.38;
    const seedOffset = w === 0 ? 11.3 : 97.7;
    const u = t / period;
    const cell = Math.floor(u);
    const localFrac = u - cell;

    const activeChance = w === 0 ? 0.68 : 0.56;
    if (hash1(cell * 17.3 + seedOffset) > activeChance) {
      continue;
    }

    const triggerFrac = 0.14 + hash1(cell * 31.7 + seedOffset) * 0.56;
    const tauSec = (localFrac - triggerFrac) * period;
    if (tauSec <= 0.0 || tauSec >= 0.44) {
      continue;
    }

    // Sharp electrostatic discharge with secondary & tertiary micro-arc re-strikes
    const mainStrike = Math.exp(-tauSec * 21.0) * Math.min(1.0, tauSec * 95.0);
    const secondStrike = 0.74 * Math.exp(-Math.abs(tauSec - 0.072) * 36.0);
    const thirdStrike = 0.42 * Math.exp(-Math.abs(tauSec - 0.155) * 28.0);
    const strength = 0.74 + 0.26 * hash1(cell * 53.9 + seedOffset);
    const env = Math.min(1.0, (mainStrike + secondStrike + thirdStrike) * strength);

    if (env > peak) {
      peak = env;
      angle = hash1(cell * 73.1 + seedOffset) * Math.PI * 2.0;
      altJitter = (hash1(cell * 89.3 + seedOffset) - 0.5) * 0.42;
    }
  }

  out.value = peak;
  out.angle = angle;
  out.altitudeJitter = altJitter;
}

/**
 * Smoothly contoured cyclone-eye radius profile (narrow waist near y = 1.3,
 * expanding gracefully into the open eye of the cumulus crown).
 */
function coreColumnRadius(v: number): number {
  const waistPinch = Math.exp(-Math.pow((v - 0.17) / 0.18, 2.0)) * 0.26;
  const crownFlare = Math.sin(Math.min(v, 0.88) * Math.PI * 0.55) * 0.56;
  const apexTaper = v > 0.84 ? Math.pow((v - 0.84) / 0.16, 2.0) * 0.18 : 0.0;
  return 0.76 - waistPinch + crownFlare - apexTaper;
}

function outerVeilRadius(v: number): number {
  return coreColumnRadius(v) * 1.68;
}

/**
 * Builds an open, smoothly contoured volumetric column with analytic outward
 * normals and outward CCW winding (for single-pass FrontSide volumetric fade).
 */
function buildTaperedColumnGeometry(
  yMin: number,
  yMax: number,
  radialSegments: number,
  heightSegments: number,
  radiusAt: (v: number) => number
): THREE.BufferGeometry {
  const height = yMax - yMin;
  const ringVerts = radialSegments + 1;
  const vertCount = ringVerts * (heightSegments + 1);

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  const dv = 0.002;
  let pIdx = 0;
  let uvIdx = 0;

  for (let iy = 0; iy <= heightSegments; iy++) {
    const v = iy / heightSegments;
    const y = yMin + height * v;
    const r = radiusAt(v);

    const v0 = Math.max(0.0, v - dv);
    const v1 = Math.min(1.0, v + dv);
    const drdv = (radiusAt(v1) - radiusAt(v0)) / (v1 - v0);
    const invNormLen = 1.0 / Math.hypot(height, drdv);
    const nRadial = height * invNormLen;
    const nY = -drdv * invNormLen;

    for (let ix = 0; ix <= radialSegments; ix++) {
      const u = ix / radialSegments;
      const theta = u * Math.PI * 2.0;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      positions[pIdx] = r * cosT;
      positions[pIdx + 1] = y;
      positions[pIdx + 2] = r * sinT;

      normals[pIdx] = nRadial * cosT;
      normals[pIdx + 1] = nY;
      normals[pIdx + 2] = nRadial * sinT;
      pIdx += 3;

      uvs[uvIdx] = u;
      uvs[uvIdx + 1] = v;
      uvIdx += 2;
    }
  }

  for (let iy = 0; iy < heightSegments; iy++) {
    const rowA = iy * ringVerts;
    const rowB = (iy + 1) * ringVerts;
    for (let ix = 0; ix < radialSegments; ix++) {
      const v00 = rowA + ix;
      const v10 = rowA + ix + 1;
      const v01 = rowB + ix;
      const v11 = rowB + ix + 1;

      // Outward-facing CCW winding
      indices.push(v00, v01, v10);
      indices.push(v01, v11, v10);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

export function createAirLighting(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'air-lighting';

  // ---------------------------------------------------------------------------
  // 1. Celestial Air Lighting Rig (STRICT SHADOW BUDGET: ALL castShadow = false)
  // ---------------------------------------------------------------------------

  // Crisp sky-cyan zenith PointLight illuminating the upper cloud crown & rings
  const zenithLight = new THREE.PointLight(ZENITH_COLOR, 7.0, 16, 1.9);
  zenithLight.name = 'air-zenith-light';
  zenithLight.position.set(0, 5.4, 0);
  zenithLight.castShadow = false;
  group.add(zenithLight);

  // Cool sky-cyan vortex core PointLight sweeping across translucent wind ribbons
  const vortexCoreLight = new THREE.PointLight(VORTEX_CORE_COLOR, 5.5, 14, 1.9);
  vortexCoreLight.name = 'air-vortex-core-light';
  vortexCoreLight.position.set(0, 2.6, 0);
  vortexCoreLight.castShadow = false;
  group.add(vortexCoreLight);

  // Astral violet high-altitude ion accent PointLight flashing on static crackles
  const ionAccentLight = new THREE.PointLight(ION_ACCENT_COLOR, 2.5, 15, 1.9);
  ionAccentLight.name = 'air-ion-accent-light';
  ionAccentLight.position.set(0, 5.0, 0);
  ionAccentLight.castShadow = false;
  group.add(ionAccentLight);

  // ---------------------------------------------------------------------------
  // 2. Soft Ethereal Updraft Halo (Volumetric Sky-Glow Core Column)
  // ---------------------------------------------------------------------------

  const haloGroup = new THREE.Group();
  haloGroup.name = 'air-updraft-halo';
  group.add(haloGroup);

  const colorBottom = new THREE.Color(0x58c4ff);
  const colorMid = new THREE.Color(0x90d6ff);
  const colorTop = new THREE.Color(0x9a8cff);

  // Primary vertical volumetric sky-glow core column inside the eye of the cyclone
  const coreColumnGeo = buildTaperedColumnGeometry(0.38, 6.0, 36, 28, coreColumnRadius);
  const coreColumnMat = new THREE.ShaderMaterial({
    vertexShader: UPDRAFT_COLUMN_VERTEX_SHADER,
    fragmentShader: UPDRAFT_COLUMN_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0.0 },
      uIntensity: { value: 1.0 },
      uSurge: { value: 0.0 },
      uIonFlash: { value: 0.0 },
      uOpacityScale: { value: 0.072 },
      uFresnelPower: { value: 2.25 },
      uSwirlDir: { value: 1.0 },
      uColorBottom: { value: colorBottom.clone() },
      uColorMid: { value: colorMid.clone() },
      uColorTop: { value: colorTop.clone() },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });

  const coreColumnMesh = new THREE.Mesh(coreColumnGeo, coreColumnMat);
  coreColumnMesh.name = 'air-updraft-core-column';
  coreColumnMesh.castShadow = false;
  coreColumnMesh.receiveShadow = false;
  coreColumnMesh.renderOrder = HALO_RENDER_ORDER;
  haloGroup.add(coreColumnMesh);

  // Ultra-subtle outer atmospheric aura veil (shares compiled shader program)
  const outerVeilGeo = buildTaperedColumnGeometry(0.55, 5.85, 28, 20, outerVeilRadius);
  const outerVeilMat = new THREE.ShaderMaterial({
    vertexShader: UPDRAFT_COLUMN_VERTEX_SHADER,
    fragmentShader: UPDRAFT_COLUMN_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0.0 },
      uIntensity: { value: 1.0 },
      uSurge: { value: 0.0 },
      uIonFlash: { value: 0.0 },
      uOpacityScale: { value: 0.028 },
      uFresnelPower: { value: 3.15 },
      uSwirlDir: { value: -0.75 },
      uColorBottom: { value: colorBottom.clone() },
      uColorMid: { value: colorMid.clone() },
      uColorTop: { value: colorTop.clone() },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });

  const outerVeilMesh = new THREE.Mesh(outerVeilGeo, outerVeilMat);
  outerVeilMesh.name = 'air-updraft-outer-veil';
  outerVeilMesh.castShadow = false;
  outerVeilMesh.receiveShadow = false;
  outerVeilMesh.renderOrder = HALO_RENDER_ORDER;
  haloGroup.add(outerVeilMesh);

  // Whisper-soft radial updraft pool anchoring the eye above the compass dais
  const daisGlowGeo = new THREE.PlaneGeometry(3.8, 3.8);
  daisGlowGeo.rotateX(-Math.PI * 0.5);
  const daisGlowMat = new THREE.ShaderMaterial({
    vertexShader: DAIS_GLOW_VERTEX_SHADER,
    fragmentShader: DAIS_GLOW_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0.0 },
      uIntensity: { value: 1.0 },
      uSurge: { value: 0.0 },
      uIonFlash: { value: 0.0 },
      uInnerColor: { value: new THREE.Color(0x88d4ff) },
      uOuterColor: { value: new THREE.Color(0x4eb8f2) },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });

  const daisGlowMesh = new THREE.Mesh(daisGlowGeo, daisGlowMat);
  daisGlowMesh.name = 'air-dais-updraft-glow';
  daisGlowMesh.position.set(0, 0.405, 0);
  daisGlowMesh.castShadow = false;
  daisGlowMesh.receiveShadow = false;
  daisGlowMesh.renderOrder = HALO_RENDER_ORDER;
  haloGroup.add(daisGlowMesh);

  // Soft celestial zenith eye glow inside the upper cloud crown (visible from all angles)
  const crownBaseColor = new THREE.Color(0x78c8ff);
  const crownIonColor = new THREE.Color(0x9a8cff);
  const crownGlowMat = new THREE.SpriteMaterial({
    map: ctx.textures.softGlow,
    color: crownBaseColor.clone(),
    transparent: true,
    opacity: 0.068,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
  });

  const crownGlowSprite = new THREE.Sprite(crownGlowMat);
  crownGlowSprite.name = 'air-crown-eye-glow';
  crownGlowSprite.position.set(0, 4.95, 0);
  crownGlowSprite.scale.set(3.0, 2.4, 1.0);
  crownGlowSprite.castShadow = false;
  crownGlowSprite.receiveShadow = false;
  crownGlowSprite.renderOrder = HALO_RENDER_ORDER;
  haloGroup.add(crownGlowSprite);

  // ---------------------------------------------------------------------------
  // State & Pre-allocated Scratch Data (Zero Per-Frame Allocations)
  // ---------------------------------------------------------------------------
  const crackleSample: IonCrackleSample = {
    value: 0.0,
    angle: 0.0,
    altitudeJitter: 0.0,
  };

  let currentQuality: QualityTier = ctx.quality;
  let surgeOrbitPhase = 0.0;
  let lastTime = 0.0;
  let hasInitializedTime = false;
  let pointerBoost = 0.0;
  let disposed = false;

  function applyQuality(quality: QualityTier): void {
    currentQuality = quality;
    if (quality === 'balanced') {
      outerVeilMesh.visible = false;
      coreColumnMat.uniforms.uOpacityScale.value = 0.082;
    } else if (quality === 'high') {
      outerVeilMesh.visible = true;
      coreColumnMat.uniforms.uOpacityScale.value = 0.072;
      outerVeilMat.uniforms.uOpacityScale.value = 0.028;
    } else {
      outerVeilMesh.visible = true;
      coreColumnMat.uniforms.uOpacityScale.value = 0.075;
      outerVeilMat.uniforms.uOpacityScale.value = 0.032;
    }
  }

  applyQuality(ctx.quality);

  function setQuality(quality: QualityTier): void {
    if (disposed || quality === currentQuality) {
      return;
    }
    applyQuality(quality);
  }

  function update(state: ElementUpdateState): void {
    if (disposed) {
      return;
    }
    if (state.quality !== currentQuality) {
      applyQuality(state.quality);
    }

    const t = state.time;
    const dt = Math.min(Math.max(state.dt, 0.0), 0.1);
    const clampedIntensity = THREE.MathUtils.clamp(state.intensity, 0.0, 2.2);
    const surge = THREE.MathUtils.clamp(state.surge, 0.0, 1.0);

    // Handle deterministic QA time jumps cleanly without discontinuous phase drift
    if (!hasInitializedTime || Math.abs(t - lastTime) > 0.25) {
      surgeOrbitPhase = 0.0;
      hasInitializedTime = true;
    } else {
      surgeOrbitPhase += dt * surge * 1.85;
    }
    lastTime = t;

    // Subtle tactile boost when pointer interacts directly with the Air realm
    const targetPointerBoost =
      state.pointer.active && state.pointer.nearestElement === 'air'
        ? THREE.MathUtils.clamp(state.pointer.strength, 0.0, 1.0) * 0.12
        : 0.0;
    const pointerLerp = dt > 0.0 ? Math.min(1.0, dt * 6.0) : 1.0;
    pointerBoost += (targetPointerBoost - pointerBoost) * pointerLerp;

    const intensityScale = (0.25 + clampedIntensity * 0.75) * (1.0 + pointerBoost);

    // Sample intermittent high-altitude static storm crackles
    sampleIonCrackle(t, crackleSample);
    const rawCrackle = crackleSample.value;

    // Quiet state: rare whisper shimmer; Surge state: dramatic intermittent storm flashes
    const quietSpark = Math.max(0.0, rawCrackle - 0.58) * 1.4;
    const ionFlashVisual = Math.min(1.0, quietSpark * 0.28 + surge * rawCrackle);

    // 1. Sky-cyan zenith PointLight at (0, 5.4, 0)
    const zenithBreath =
      1.0 + Math.sin(t * 1.12) * 0.06 + Math.sin(t * 2.41 + 1.1) * 0.03;
    zenithLight.intensity =
      7.0 * intensityScale * zenithBreath * (1.0 + surge * 0.32 + ionFlashVisual * 0.12);
    zenithLight.position.set(
      Math.sin(t * 0.52) * 0.14,
      5.4 + Math.sin(t * 0.87 + 0.6) * 0.09 + surge * 0.14,
      Math.cos(t * 0.47) * 0.14
    );

    // 2. Cool sky-cyan vortex core PointLight gently swirling around (0, 2.6, 0)
    const coreOrbitAngle = t * 1.48 + surgeOrbitPhase;
    const coreOrbitRadius = 0.46 + surge * 0.18 + Math.sin(t * 0.92) * 0.05;
    const coreBreath =
      1.0 + Math.sin(t * 1.85 + 0.8) * 0.08 + Math.sin(t * 3.3) * 0.04;
    vortexCoreLight.intensity =
      5.5 * intensityScale * coreBreath * (1.0 + surge * 0.34);
    vortexCoreLight.position.set(
      Math.cos(coreOrbitAngle) * coreOrbitRadius,
      2.6 + Math.sin(t * 1.75 + 0.4) * 0.22,
      Math.sin(coreOrbitAngle) * coreOrbitRadius
    );

    // 3. Astral violet high-altitude ion accent PointLight at (0, 5.0, 0)
    //    Intensity 2.5 normally, flashing cleanly up to ~10.5 during surge static crackles
    const ionCalmShimmer = 1.0 + Math.sin(t * 1.42 + 2.1) * 0.08;
    const ionBase = (2.5 * ionCalmShimmer + surge * 1.5) * (0.4 + 0.6 * clampedIntensity);
    const ionCrackleBoost =
      (quietSpark * (1.0 - surge) * 0.8 + surge * rawCrackle * 6.5) *
      (0.5 + 0.5 * clampedIntensity);
    ionAccentLight.intensity = Math.min(11.5, ionBase + ionCrackleBoost);

    const flashShift = Math.min(1.0, rawCrackle * (0.2 + 0.8 * surge));
    const boltRadius = 0.78 * flashShift;
    const calmIonX = Math.cos(t * 0.72 + 1.3) * 0.18;
    const calmIonZ = Math.sin(t * 0.66 + 1.3) * 0.18;
    ionAccentLight.position.set(
      calmIonX + Math.cos(crackleSample.angle) * boltRadius,
      5.0 + Math.sin(t * 1.1) * 0.08 + crackleSample.altitudeJitter * flashShift,
      calmIonZ + Math.sin(crackleSample.angle) * boltRadius
    );

    // 4. Update Volumetric Updraft Halo Shader Uniforms
    const haloEnergyIntensity = clampedIntensity * (1.0 + pointerBoost);

    coreColumnMat.uniforms.uTime.value = t;
    coreColumnMat.uniforms.uIntensity.value = haloEnergyIntensity;
    coreColumnMat.uniforms.uSurge.value = surge;
    coreColumnMat.uniforms.uIonFlash.value = ionFlashVisual;

    if (outerVeilMesh.visible) {
      outerVeilMat.uniforms.uTime.value = t;
      outerVeilMat.uniforms.uIntensity.value = haloEnergyIntensity;
      outerVeilMat.uniforms.uSurge.value = surge;
      outerVeilMat.uniforms.uIonFlash.value = ionFlashVisual;
    }

    daisGlowMat.uniforms.uTime.value = t;
    daisGlowMat.uniforms.uIntensity.value = haloEnergyIntensity;
    daisGlowMat.uniforms.uSurge.value = surge;
    daisGlowMat.uniforms.uIonFlash.value = ionFlashVisual;

    // Crown eye glow sprite subtly breathes and catches high-altitude violet ion flashes
    const crownBreath = 1.0 + Math.sin(t * 1.25 + 0.5) * 0.07;
    const crownScaleX = (2.95 + surge * 0.45 + ionFlashVisual * 0.35) * crownBreath;
    const crownScaleY = (2.35 + surge * 0.35 + ionFlashVisual * 0.28) * crownBreath;
    crownGlowSprite.scale.set(crownScaleX, crownScaleY, 1.0);
    crownGlowSprite.position.y = 4.95 + Math.sin(t * 0.9) * 0.09 + surge * 0.1;
    crownGlowMat.color
      .copy(crownBaseColor)
      .lerp(crownIonColor, Math.min(1.0, 0.22 + surge * 0.25 + ionFlashVisual * 0.58));
    crownGlowMat.opacity = Math.min(
      0.15,
      (0.065 + surge * 0.032 + ionFlashVisual * 0.052) * (0.35 + 0.65 * haloEnergyIntensity)
    );
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;

    coreColumnGeo.dispose();
    coreColumnMat.dispose();
    outerVeilGeo.dispose();
    outerVeilMat.dispose();
    daisGlowGeo.dispose();
    daisGlowMat.dispose();
    // Do NOT dispose ctx.textures.softGlow (shared ProceduralTextures resource)
    crownGlowMat.dispose();

    zenithLight.dispose();
    vortexCoreLight.dispose();
    ionAccentLight.dispose();

    haloGroup.clear();
    group.clear();
  }

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
