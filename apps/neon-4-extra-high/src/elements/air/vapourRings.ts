import * as THREE from 'three';
import { ELEMENT_ANCHORS, ELEMENT_COLORS } from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

// ---------------------------------------------------------------------------
// Geometry constants
// ---------------------------------------------------------------------------

const MAX_VAPOUR_RINGS = 7;
const RING_RADIAL_SEGMENTS = 64;
const RING_PROFILE_SEGMENTS = 14;
const RING_INDICES_PER_RING = RING_RADIAL_SEGMENTS * RING_PROFILE_SEGMENTS * 6;

const MAX_ZEPHYR_ARCS = 6;
const ARC_MAIN_SEGMENTS = 32;
const ARC_BRANCH_SEGMENTS = 12;
const ARC_INDICES_PER_COMPLEX = (ARC_MAIN_SEGMENTS + ARC_BRANCH_SEGMENTS) * 6;

const RING_SEEDS: readonly number[] = [1.37, 4.91, 8.23, 11.77, 15.41, 19.13, 23.67];
const RING_SCALE_BIASES: readonly number[] = [0.97, 1.04, 0.94, 1.06, 0.99, 1.03, 0.95];
const RING_SPIN_RATES: readonly number[] = [1.04, 0.91, 1.12, 0.88, 1.07, 0.95, 1.15];

// Incommensurate discharge frequencies (~4.3s..7.7s cycles) and staggered phases
const ARC_CYCLE_FREQS: readonly number[] = [0.22, 0.175, 0.145, 0.20, 0.13, 0.165];
const ARC_CYCLE_OFFSETS: readonly number[] = [0.58, 0.14, 0.79, 0.36, 0.91, 0.47];
const ARC_BRANCH_STARTS: readonly number[] = [0.42, 0.56, 0.38, 0.61, 0.48, 0.52];

function ringCountForQuality(quality: QualityTier): number {
  if (quality === 'balanced') return 5;
  if (quality === 'ultra') return 7;
  return 6;
}

function arcCountForQuality(quality: QualityTier): number {
  if (quality === 'balanced') return 4;
  if (quality === 'ultra') return 6;
  return 5;
}

// ---------------------------------------------------------------------------
// Aerodynamic Condensation / Pressure Rings Geometry (1 merged BufferGeometry)
// ---------------------------------------------------------------------------

function evalCondensationProfile(v: number): { r: number; y: number } {
  // Sculpted Prandtl-Glauert / vortex condensation cone cross-section:
  // v = 0.00 -> tucked lower intake lip
  // v ~ 0.24 -> crisp aerodynamic pressure crest
  // v = 1.00 -> flared, wispy trailing upper vapour skirt
  const lipPhase = Math.min(v / 0.34, 1.0);
  const lipBulge = Math.sin(lipPhase * Math.PI * 0.5);
  const skirtCurve = Math.pow(v, 1.35);

  const r = 0.85 + 0.145 * lipBulge + 0.295 * skirtCurve;
  const y = -0.14 + 0.57 * Math.pow(v, 1.18) - 0.028 * Math.sin(v * Math.PI);
  return { r, y };
}

function createCondensationRingsGeometry(): THREE.BufferGeometry {
  const vertsPerRing = (RING_RADIAL_SEGMENTS + 1) * (RING_PROFILE_SEGMENTS + 1);
  const totalVerts = MAX_VAPOUR_RINGS * vertsPerRing;
  const totalIndices = MAX_VAPOUR_RINGS * RING_INDICES_PER_RING;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const ringData = new Float32Array(totalVerts * 4);
  const indices = new Uint16Array(totalIndices);

  // Precompute analytic radial/vertical profile & outward normals once
  const profileR = new Float32Array(RING_PROFILE_SEGMENTS + 1);
  const profileY = new Float32Array(RING_PROFILE_SEGMENTS + 1);
  const profileNR = new Float32Array(RING_PROFILE_SEGMENTS + 1);
  const profileNY = new Float32Array(RING_PROFILE_SEGMENTS + 1);

  const eps = 0.0025;
  for (let j = 0; j <= RING_PROFILE_SEGMENTS; j++) {
    const v = j / RING_PROFILE_SEGMENTS;
    const p = evalCondensationProfile(v);
    const pPrev = evalCondensationProfile(Math.max(0, v - eps));
    const pNext = evalCondensationProfile(Math.min(1, v + eps));
    const dr = pNext.r - pPrev.r;
    const dy = pNext.y - pPrev.y;
    const len = Math.hypot(dr, dy) || 1.0;

    profileR[j] = p.r;
    profileY[j] = p.y;
    // Outward normal in (r, y) plane perpendicular to upward tangent (dr, dy)
    profileNR[j] = dy / len;
    profileNY[j] = -dr / len;
  }

  let vOffset = 0;
  let iOffset = 0;
  const goldenRatio = 0.618033988749895;

  for (let ringIdx = 0; ringIdx < MAX_VAPOUR_RINGS; ringIdx++) {
    const baseVertex = vOffset;
    const phaseOffset = (ringIdx * goldenRatio) % 1.0;
    const seed = RING_SEEDS[ringIdx];
    const scaleBias = RING_SCALE_BIASES[ringIdx];
    const spinRate = RING_SPIN_RATES[ringIdx];

    for (let j = 0; j <= RING_PROFILE_SEGMENTS; j++) {
      const v = j / RING_PROFILE_SEGMENTS;
      const r = profileR[j];
      const y = profileY[j];
      const nr = profileNR[j];
      const ny = profileNY[j];

      for (let i = 0; i <= RING_RADIAL_SEGMENTS; i++) {
        const u = i / RING_RADIAL_SEGMENTS;
        const theta = u * Math.PI * 2.0;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);

        const p3 = vOffset * 3;
        positions[p3] = cosT * r;
        positions[p3 + 1] = y;
        positions[p3 + 2] = sinT * r;

        normals[p3] = cosT * nr;
        normals[p3 + 1] = ny;
        normals[p3 + 2] = sinT * nr;

        const p2 = vOffset * 2;
        uvs[p2] = u;
        uvs[p2 + 1] = v;

        const p4 = vOffset * 4;
        ringData[p4] = phaseOffset;
        ringData[p4 + 1] = seed;
        ringData[p4 + 2] = scaleBias;
        ringData[p4 + 3] = spinRate;

        vOffset++;
      }
    }

    const rowStride = RING_RADIAL_SEGMENTS + 1;
    for (let j = 0; j < RING_PROFILE_SEGMENTS; j++) {
      for (let i = 0; i < RING_RADIAL_SEGMENTS; i++) {
        const a = baseVertex + j * rowStride + i;
        const b = a + 1;
        const c = a + rowStride;
        const d = c + 1;

        indices[iOffset++] = a;
        indices[iOffset++] = c;
        indices[iOffset++] = b;

        indices[iOffset++] = b;
        indices[iOffset++] = c;
        indices[iOffset++] = d;
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aRingData', new THREE.BufferAttribute(ringData, 4));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.75, 0), 5.4);

  return geometry;
}

// ---------------------------------------------------------------------------
// High-Altitude Static / Ionized Zephyr Arcs Geometry (1 merged BufferGeometry)
// ---------------------------------------------------------------------------

function createZephyrArcsGeometry(): THREE.BufferGeometry {
  const vertsPerComplex = (ARC_MAIN_SEGMENTS + 1) * 2 + (ARC_BRANCH_SEGMENTS + 1) * 2;
  const totalVerts = MAX_ZEPHYR_ARCS * vertsPerComplex;
  const totalIndices = MAX_ZEPHYR_ARCS * ARC_INDICES_PER_COMPLEX;

  const positions = new Float32Array(totalVerts * 3);
  const arcCoords = new Float32Array(totalVerts * 4);
  const arcSpecs = new Float32Array(totalVerts * 4);
  const indices = new Uint16Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;
  const goldenAngle = 2.399963229728653;

  const appendStrip = (
    segments: number,
    isBranch: number,
    branchStart: number,
    arcIndex: number,
    baseAzimuth: number,
    cycleFreq: number,
    cycleOffset: number
  ): void => {
    const baseVertex = vOffset;
    const approxR = 2.1;
    const approxY = 5.4;

    for (let s = 0; s <= segments; s++) {
      const t = s / segments;
      const theta = baseAzimuth + t * 0.9;
      const px = Math.cos(theta) * approxR;
      const pz = Math.sin(theta) * approxR;

      for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
        const side = sideIdx === 0 ? -1.0 : 1.0;

        const p3 = vOffset * 3;
        positions[p3] = px;
        positions[p3 + 1] = approxY;
        positions[p3 + 2] = pz;

        const p4 = vOffset * 4;
        arcCoords[p4] = t;
        arcCoords[p4 + 1] = side;
        arcCoords[p4 + 2] = isBranch;
        arcCoords[p4 + 3] = branchStart;

        arcSpecs[p4] = arcIndex;
        arcSpecs[p4 + 1] = baseAzimuth;
        arcSpecs[p4 + 2] = cycleFreq;
        arcSpecs[p4 + 3] = cycleOffset;

        vOffset++;
      }
    }

    for (let s = 0; s < segments; s++) {
      const a = baseVertex + s * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;

      indices[iOffset++] = a;
      indices[iOffset++] = c;
      indices[iOffset++] = b;

      indices[iOffset++] = b;
      indices[iOffset++] = c;
      indices[iOffset++] = d;
    }
  };

  for (let k = 0; k < MAX_ZEPHYR_ARCS; k++) {
    const baseAzimuth = (k * goldenAngle) % (Math.PI * 2.0);
    const cycleFreq = ARC_CYCLE_FREQS[k];
    const cycleOffset = ARC_CYCLE_OFFSETS[k];
    const branchStart = ARC_BRANCH_STARTS[k];

    appendStrip(ARC_MAIN_SEGMENTS, 0.0, branchStart, k, baseAzimuth, cycleFreq, cycleOffset);
    appendStrip(ARC_BRANCH_SEGMENTS, 1.0, branchStart, k, baseAzimuth, cycleFreq, cycleOffset);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aArcCoord', new THREE.BufferAttribute(arcCoords, 4));
  geometry.setAttribute('aArcSpec', new THREE.BufferAttribute(arcSpecs, 4));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 5.4, 0), 4.9);

  return geometry;
}

// ---------------------------------------------------------------------------
// Shaders: Rising Atmospheric Condensation / Pressure Rings (GLSL ES 1.00)
// ---------------------------------------------------------------------------

const VAPOUR_RING_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

attribute vec4 aRingData;

uniform float uTime;
uniform float uFlowPhase;
uniform float uSwirlClock;
uniform float uIntensity;
uniform float uSurge;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

varying float vLife;
varying float vProfile;
varying float vAngle;
varying float vSeed;
varying vec3 vNormalW;
varying vec3 vViewDir;
varying float vShockWave;

mat3 vrBuildTiltMatrix(float axisAngle, float tiltRad) {
  float c = cos(tiltRad);
  float s = sin(tiltRad);
  float oc = 1.0 - c;
  float ax = cos(axisAngle);
  float az = sin(axisAngle);

  return mat3(
    c + ax * ax * oc,     -az * s,    ax * az * oc,
    az * s,                c,        -ax * s,
    ax * az * oc,          ax * s,    c + az * az * oc
  );
}

void main() {
  float phaseOffset = aRingData.x;
  float seed = aRingData.y;
  float scaleBias = aRingData.z;
  float spinRate = aRingData.w;

  float life = fract(uFlowPhase + phaseOffset);
  float ascent = mix(life, pow(max(life, 0.0001), 0.90), 0.40);

  // Ascend smoothly from narrow vortex waist (y ~ 1.14) up into cloud crown (y ~ 5.74)
  float ringY = mix(1.14, 5.74, ascent);

  // Expanding aerodynamic cyclone funnel radius from waist to crown
  float funnelRadius =
    (0.88 + 1.82 * pow(max(ascent, 0.0001), 1.26)) *
    scaleBias *
    (1.0 + uSurge * 0.07);
  float verticalScale = mix(0.66, 1.08, ascent) * (1.0 + uSurge * 0.06);

  // Conservation of angular momentum: faster spin at tight waist, wider glide higher up
  float spinAngle = uSwirlClock * spinRate + seed * 2.13 - life * 3.8;
  float cosS = cos(spinAngle);
  float sinS = sin(spinAngle);

  vec3 pos = position;
  vec3 nrm = normal;

  // Apply funnel radius & height scaling in ring-local coordinates
  pos.x *= funnelRadius;
  pos.z *= funnelRadius;
  pos.y *= verticalScale;

  // Seamless circumferential aerodynamic ripple (taut at shock crest, billowing on upper skirt)
  float baseAngle = uv.x * 6.28318530718;
  float skirtFlutter = smoothstep(0.18, 1.0, uv.y);
  vec3 waveSample = vec3(
    cos(baseAngle) * 1.45,
    sin(baseAngle) * 1.45,
    uv.y * 1.9 - uFlowPhase * 3.4 + seed
  );
  float radialWave = snoise3(waveSample);
  float surgePulse = sin(baseAngle * 3.0 - uSwirlClock * 2.8 + seed) * uSurge;

  float dispAmp = (0.04 + 0.14 * skirtFlutter) * (0.75 + 0.25 * uIntensity + 0.45 * uSurge);
  pos += nrm * (radialWave * dispAmp + surgePulse * 0.045 * skirtFlutter);
  pos.y += radialWave * 0.045 * skirtFlutter;

  // Swirl rotation around Y axis
  vec3 spunPos = vec3(
    pos.x * cosS - pos.z * sinS,
    pos.y,
    pos.x * sinS + pos.z * cosS
  );
  vec3 spunNrm = vec3(
    nrm.x * cosS - nrm.z * sinS,
    nrm.y,
    nrm.x * sinS + nrm.z * cosS
  );

  // Subtle gyroscopic aerodynamic precession tilt
  float tiltMag =
    (0.05 + 0.042 * sin(seed * 2.7 + life * 3.14159265)) *
    (1.0 + uSurge * 0.45);
  float tiltAxis = uSwirlClock * 0.42 + seed * 1.7 + life * 2.1;
  mat3 tiltMat = vrBuildTiltMatrix(tiltAxis, tiltMag);

  vec3 localPos = tiltMat * spunPos;
  vec3 localNrm = normalize(tiltMat * spunNrm + vec3(0.0, 0.0001, 0.0));

  localPos.y += ringY;

  // Aerodynamic wake bend around interactive 3D pointer when nearby
  if (uPointerStrength > 0.001) {
    vec3 toVert = localPos - uLocalPointer;
    float dist = length(toVert);
    float wake = (1.0 - smoothstep(0.15, 2.6, dist)) * uPointerStrength;
    vec3 pushDir = (dist > 0.001) ? (toVert / dist) : vec3(0.0, 1.0, 0.0);
    vec3 tangDir = vec3(-pushDir.z, 0.18, pushDir.x);
    localPos += (pushDir * 0.26 + tangDir * 0.22) * wake;
  }

  // Strictly enforce contracted vertical span y = 1.0..6.5
  localPos.y = clamp(localPos.y, 1.01, 6.49);

  vec4 worldPos = modelMatrix * vec4(localPos, 1.0);
  vNormalW = normalize((modelMatrix * vec4(localNrm, 0.0)).xyz + vec3(0.0, 0.0001, 0.0));
  vViewDir = normalize(cameraPosition - worldPos.xyz + vec3(0.0, 0.0001, 0.0));
  vLife = life;
  vProfile = uv.y;
  vAngle = baseAngle + spinAngle;
  vSeed = seed;
  vShockWave = 0.5 + 0.5 * surgePulse;

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const VAPOUR_RING_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uFlowPhase;
uniform float uSwirlClock;
uniform float uIntensity;
uniform float uSurge;
uniform vec3 uColorPrimary;
uniform vec3 uColorPearl;
uniform vec3 uColorViolet;

varying float vLife;
varying float vProfile;
varying float vAngle;
varying float vSeed;
varying vec3 vNormalW;
varying vec3 vViewDir;
varying float vShockWave;

void main() {
  // Seamless 360-degree swirling noise coordinates (zero UV seam)
  float shearTwist = vProfile * (2.2 + uSurge * 1.15);
  float swirlTheta = vAngle - shearTwist - uSwirlClock * 0.42;
  float c1 = cos(swirlTheta);
  float s1 = sin(swirlTheta);

  vec3 cloudCoord = vec3(
    c1 * 1.75,
    s1 * 1.75,
    vProfile * 2.45 - uFlowPhase * 3.1 + vSeed
  );
  vec3 streakCoord = vec3(
    cos(swirlTheta * 2.0 + 0.85) * 2.9,
    sin(swirlTheta * 2.0 + 0.85) * 2.9,
    vProfile * 4.6 - uFlowPhase * 5.6 + vSeed * 1.63
  );

  // fbm3 returns [-1, 1]; map cleanly into [0, 1]
  float fbmVal = fbm3(cloudCoord) * 0.5 + 0.5;
  float ridgeVal = ridgedFbm3(streakCoord);
  float vapourField = clamp(mix(fbmVal, ridgeVal, 0.42), 0.0, 1.0);

  // Aerodynamic pressure profile along ring cross-section:
  // soft lower feather -> razor-silky Mach/vortex shock lip -> FBM-eroded upper vapour veil
  float lowerFeather = smoothstep(0.0, 0.16, vProfile);
  float upperFeather = 1.0 - smoothstep(0.56, 1.0, vProfile);
  float shockDelta = (vProfile - 0.23) * 8.2;
  float primaryCrest = exp(-shockDelta * shockDelta);
  float secondaryDelta = (vProfile - 0.50) * 6.4;
  float harmonicBand = exp(-secondaryDelta * secondaryDelta) * 0.45;

  // Laminar shear modulation so shock crest reads like spinning compressed air
  float laminarShear = 0.62 + 0.38 * smoothstep(0.28, 0.82, ridgeVal);
  float crestDensity = (primaryCrest + harmonicBand * fbmVal) * laminarShear;

  // FBM erosion increases along trailing upper skirt AND as the ring dissolves into the crown
  float skirtErosion = smoothstep(0.18, 0.96, vProfile) * 0.52;
  float crownDissolve = smoothstep(0.56, 1.0, vLife) * 0.78;
  float erosionFloor = clamp(0.16 + skirtErosion + crownDissolve, 0.0, 0.96);
  float erodedWisps = smoothstep(erosionFloor, min(erosionFloor + 0.34, 1.0), vapourField);

  float trailingVeil = lowerFeather * upperFeather * erodedWisps;

  // Lifecycle condensation birth at waist -> clean complete evaporation at crown
  float fadeIn = smoothstep(0.0, 0.15, vLife);
  float fadeOut = 1.0 - smoothstep(0.80, 1.0, vLife);
  float lifeEnv = fadeIn * fadeOut;

  // View-dependent Fresnel silhouette sheen (airy center, luminous curved pressure rim)
  vec3 nW = normalize(vNormalW + vec3(0.0, 0.0001, 0.0));
  vec3 vW = normalize(vViewDir + vec3(0.0, 0.0001, 0.0));
  float ndotv = abs(dot(nW, vW));
  float fresnel = fresnelSchlick(ndotv, 0.06);
  float angleWeight = 0.36 + 0.82 * pow(max(1.0 - ndotv, 0.0001), 1.55) + 0.25 * fresnel;

  // Combine aerodynamic pressure lip and eroded mist veil (damp back-faces to avoid DoubleSide additive stacking)
  float faceWeight = gl_FrontFacing ? 1.0 : 0.42;
  float bodyDensity = trailingVeil * 0.48 + crestDensity * (0.56 + 0.44 * erodedWisps);
  float intensityScale = smoothstep(0.02, 0.22, uIntensity) * (0.45 + 0.55 * min(uIntensity, 1.6));
  float alpha = bodyDensity * lifeEnv * angleWeight * intensityScale * faceWeight;
  alpha *= (0.29 + 0.10 * uSurge);
  alpha = clamp(alpha, 0.0, 0.38);

  if (alpha < 0.003) {
    discard;
  }

  // Deep saturated celestial cyan -> astral lavender contrast with cool ice-pearl shock crest
  float altitudeIon = smoothstep(0.32, 0.92, vLife);
  float violetMix = clamp(0.18 + altitudeIon * (0.42 + 0.32 * uSurge), 0.0, 0.85);
  vec3 mistTint = mix(uColorPrimary, uColorViolet, violetMix);
  vec3 colour = mix(mistTint, uColorPearl, clamp(primaryCrest * 0.48 + fresnel * 0.22, 0.0, 0.68));

  // Bloom-safe linear HDR radiance calibrated against ACESFilmic (preserves cyan/lavender chroma)
  float shimmer = 0.92 + 0.12 * ridgeVal + 0.10 * vShockWave * uSurge;
  float hdrGain = mix(0.68, 1.02, clamp(primaryCrest * 0.65 + uSurge * 0.40, 0.0, 1.0));
  colour = min(colour * shimmer * hdrGain, vec3(0.72, 0.94, 1.15));

  gl_FragColor = vec4(colour, alpha);
}
`;

// ---------------------------------------------------------------------------
// Shaders: High-Altitude Static / Ionized Zephyr Arcs (GLSL ES 1.00)
// ---------------------------------------------------------------------------

const ZEPHYR_ARC_VERTEX_SHADER = /* glsl */ `
attribute vec4 aArcCoord;
attribute vec4 aArcSpec;

uniform float uTime;
uniform float uArcClock;
uniform float uStormAngle;
uniform float uIntensity;
uniform float uSurge;
uniform float uPointerStrength;

varying float vSide;
varying float vAlong;
varying float vFlash;
varying float vStrikeProgress;
varying float vIsBranch;
varying float vArcIndex;

float zaHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 zaHash32(vec2 p) {
  float h1 = zaHash12(p + vec2(1.13, 7.31));
  float h2 = zaHash12(p + vec2(19.47, 3.79));
  float h3 = zaHash12(p + vec2(11.91, 29.17));
  return vec3(h1, h2, h3) * 2.0 - 1.0;
}

// Piecewise-linear sharp jagged fractal displacement (crisp angular dielectric kinks)
vec3 zaJaggedOctave(float s, float segs, float seed) {
  float scaled = s * segs;
  float i0 = floor(scaled);
  float f = fract(scaled);
  vec3 p0 = zaHash32(vec2(i0, seed));
  vec3 p1 = zaHash32(vec2(i0 + 1.0, seed));
  return mix(p0, p1, f);
}

vec3 zaMainBoltPoint(float s, float arcIndex, float baseAzimuth, float strikeId, float jitterBucket) {
  vec2 key = vec2(arcIndex * 17.31 + 3.17, strikeId * 5.73 + 1.11);

  float r1 = zaHash12(key + vec2(0.1, 1.3));
  float r2 = zaHash12(key + vec2(2.7, 4.1));
  float r3 = zaHash12(key + vec2(5.9, 8.3));
  float r4 = zaHash12(key + vec2(9.2, 2.5));
  float r5 = zaHash12(key + vec2(13.4, 6.7));
  float r6 = zaHash12(key + vec2(17.8, 11.2));
  float r7 = zaHash12(key + vec2(21.5, 14.9));
  float r8 = zaHash12(key + vec2(26.1, 18.4));

  float theta0 = baseAzimuth + uStormAngle + (r1 - 0.5) * 1.15;
  float dirSign = (r3 > 0.5) ? 1.0 : -1.0;
  float dTheta = (0.68 + r2 * 0.78) * dirSign;

  float rad0 = mix(1.30, 2.80, r4);
  float rad1 = mix(1.42, 3.08, r5);
  float y0 = mix(4.74, 5.82, r6);
  float y1 = mix(4.76, 5.86, r7);
  float yArch = (r8 - 0.46) * 0.38;

  float env = sin(s * 3.14159265359);
  float theta = mix(theta0, theta0 + dTheta, s);
  float rad = mix(rad0, rad1, s) + env * 0.16;
  float y = mix(y0, y1, s) + env * yArch;

  vec3 basePos = vec3(cos(theta) * rad, y, sin(theta) * rad);

  float seedA = arcIndex * 31.7 + strikeId * 13.3 + 2.1;
  float seedB = seedA + 47.9 + jitterBucket * 1.7;

  vec3 kink1 = zaJaggedOctave(s, 5.0, seedA) * 0.25;
  vec3 kink2 = zaJaggedOctave(s, 11.0, seedA + 19.3) * 0.115;
  vec3 kink3 = zaJaggedOctave(s, 23.0, seedB) * 0.042;

  vec3 jagged = (kink1 + kink2 + kink3) * env * (1.0 + uSurge * 0.24);
  vec3 finalPos = basePos + jagged;
  finalPos.y = clamp(finalPos.y, 4.64, 5.98);
  return finalPos;
}

vec3 zaBranchBoltPoint(
  float s,
  float branchStart,
  float arcIndex,
  float baseAzimuth,
  float strikeId,
  float jitterBucket
) {
  vec3 root = zaMainBoltPoint(branchStart, arcIndex, baseAzimuth, strikeId, jitterBucket);
  vec2 key = vec2(arcIndex * 29.1 + 7.4, strikeId * 11.9 + 4.3);

  vec3 dirRand = zaHash32(key);
  vec3 radialOut = normalize(vec3(root.x, 0.0, root.z) + vec3(0.001, 0.0, 0.0));
  vec3 tangOut = vec3(-radialOut.z, 0.0, radialOut.x);

  float forkLen = 0.65 + 0.48 * zaHash12(key + vec2(3.3, 8.8));
  vec3 forkDir = normalize(
    radialOut * (0.45 + 0.55 * dirRand.x) +
    tangOut * (dirRand.z * 0.95) +
    vec3(0.0, dirRand.y * 0.52, 0.0) +
    vec3(0.001, 0.0, 0.0)
  );

  float seedF = arcIndex * 53.1 + strikeId * 19.7 + 9.2;
  vec3 k1 = zaJaggedOctave(s, 4.0, seedF) * 0.14;
  vec3 k2 = zaJaggedOctave(s, 9.0, seedF + 13.1 + jitterBucket * 1.3) * 0.055;

  float forkEnv = sin(s * 3.14159265359) * (0.55 + 0.45 * s);
  vec3 pos = root + forkDir * (s * forkLen) + (k1 + k2) * forkEnv;
  pos.y = clamp(pos.y, 4.64, 5.98);
  return pos;
}

vec3 zaEvalPoint(
  float s,
  float isBranch,
  float branchStart,
  float arcIndex,
  float baseAzimuth,
  float strikeId,
  float jitterBucket
) {
  if (isBranch > 0.5) {
    return zaBranchBoltPoint(s, branchStart, arcIndex, baseAzimuth, strikeId, jitterBucket);
  }
  return zaMainBoltPoint(s, arcIndex, baseAzimuth, strikeId, jitterBucket);
}

void main() {
  float t = aArcCoord.x;
  float side = aArcCoord.y;
  float isBranch = aArcCoord.z;
  float branchStart = aArcCoord.w;

  float arcIndex = aArcSpec.x;
  float baseAzimuth = aArcSpec.y;
  float cycleFreq = aArcSpec.z;
  float cycleOffset = aArcSpec.w;

  // Intermittent async strike clock: subtle & rare at rest, dramatic & electric on surge
  float cyc = uArcClock * cycleFreq + cycleOffset;
  float strikeId = floor(cyc);
  float localPhase = fract(cyc);

  float activeWindow = mix(0.095, 0.48, uSurge);
  float strikeProgress = clamp(localPhase / max(activeWindow, 0.001), 0.0, 1.0);
  float isWindowOpen = step(localPhase, activeWindow);

  // Realistic multi-pulse dielectric discharge envelope (primary flash + restrike + surge crackle)
  float d1 = (strikeProgress - 0.14) * 6.6;
  float d2 = (strikeProgress - 0.53) * 7.8;
  float d3 = (strikeProgress - 0.82) * 9.2;
  float p1 = exp(-d1 * d1);
  float p2 = 0.78 * exp(-d2 * d2);
  float p3 = 0.64 * uSurge * exp(-d3 * d3);
  float sputter = 0.78 + 0.22 * sin(strikeProgress * 42.0 + arcIndex * 6.3 + uTime * 12.0);
  float winEnv =
    smoothstep(0.0, 0.055, strikeProgress) *
    (1.0 - smoothstep(0.87, 1.0, strikeProgress));

  float intensityFactor =
    smoothstep(0.04, 0.30, uIntensity) * (0.58 + 0.42 * min(uIntensity, 1.5));
  float pointerBoost = 1.0 + uPointerStrength * 0.35;
  float restToSurgeScale = mix(0.62, 1.0, uSurge);
  float branchScale = (isBranch > 0.5) ? mix(0.45, 0.90, uSurge) : 1.0;

  float flash =
    isWindowOpen *
    clamp((p1 + p2 + p3) * sputter * winEnv, 0.0, 1.0) *
    intensityFactor *
    pointerBoost *
    restToSurgeScale *
    branchScale;

  // Quantized micro-jitter bucket so bolt crackles slightly between primary & restrike pulses
  float jitterBucket = floor(strikeProgress * 4.0);

  float eps = (isBranch > 0.5) ? 0.045 : 0.016;
  vec3 pPrev = zaEvalPoint(max(t - eps, 0.0), isBranch, branchStart, arcIndex, baseAzimuth, strikeId, jitterBucket);
  vec3 pCurr = zaEvalPoint(t, isBranch, branchStart, arcIndex, baseAzimuth, strikeId, jitterBucket);
  vec3 pNext = zaEvalPoint(min(t + eps, 1.0), isBranch, branchStart, arcIndex, baseAzimuth, strikeId, jitterBucket);

  vec3 worldCurr = (modelMatrix * vec4(pCurr, 1.0)).xyz;
  vec3 localTan = pNext - pPrev;
  vec3 worldTan = (modelMatrix * vec4(localTan, 0.0)).xyz;
  float tanLen = length(worldTan);
  worldTan = (tanLen > 0.0001) ? (worldTan / tanLen) : vec3(1.0, 0.0, 0.0);

  vec3 viewDir = normalize(cameraPosition - worldCurr + vec3(0.0, 0.0001, 0.0));
  vec3 sideVec = cross(worldTan, viewDir);
  float sideLen = length(sideVec);
  if (sideLen > 0.001) {
    sideVec /= sideLen;
  } else {
    sideVec = normalize(cross(worldTan, vec3(0.0, 1.0, 0.0)) + vec3(0.001, 0.0, 0.0));
  }

  // Slender ionized corona ribbon width (inner white-cyan filament core is razor thin inside)
  float taper = (isBranch > 0.5)
    ? (1.0 - t * 0.82)
    : pow(max(sin(t * 3.14159265359), 0.0001), 0.42);
  float baseHalfWidth = mix(0.036, 0.062, uSurge) * ((isBranch > 0.5) ? 0.64 : 1.0);
  float halfWidth = (flash > 0.004) ? (baseHalfWidth * taper * (0.72 + 0.38 * flash)) : 0.0;

  vec3 extrudedWorld = worldCurr + sideVec * (side * halfWidth);

  vSide = side;
  vAlong = t;
  vFlash = flash;
  vStrikeProgress = strikeProgress;
  vIsBranch = isBranch;
  vArcIndex = arcIndex;

  gl_Position = projectionMatrix * viewMatrix * vec4(extrudedWorld, 1.0);
}
`;

const ZEPHYR_ARC_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uSurge;
uniform vec3 uColorCyan;
uniform vec3 uColorPearl;
uniform vec3 uColorLavender;

varying float vSide;
varying float vAlong;
varying float vFlash;
varying float vStrikeProgress;
varying float vIsBranch;
varying float vArcIndex;

void main() {
  if (vFlash < 0.004) {
    discard;
  }

  // Progressive electric leader zip across bolt at ignition
  float zipReach = vStrikeProgress * 9.0;
  float leaderZip = smoothstep(vAlong - 0.14, vAlong + 0.04, zipReach);

  // Clean longitudinal tip taper (zero boxy ribbon ends)
  float endTaper = (vIsBranch > 0.5)
    ? (1.0 - smoothstep(0.62, 1.0, vAlong))
    : (smoothstep(0.0, 0.07, vAlong) * (1.0 - smoothstep(0.89, 1.0, vAlong)));

  // High-frequency plasma crackle along filament
  float plasmaNoise = snoise2(vec2(vAlong * 16.0 - uTime * 9.0, uTime * 19.0 + vArcIndex * 7.13));
  float crackle = 0.80 + 0.25 * plasmaNoise;

  // Multi-zone analytic electric filament profile:
  // razor incandescent core + ionized electric cyan sheath + lavender-violet corona
  float d = abs(vSide);
  float core = exp(-d * 10.5);
  float cyanSheath = exp(-d * 4.1);
  float violetCorona = exp(-d * 2.0) * (1.0 - smoothstep(0.68, 1.0, d));

  // Colour progression: rich ionized lavender outer glow -> electric cyan sheath -> crisp ice core
  vec3 arcColour =
    uColorLavender * (violetCorona * (0.68 + 0.34 * uSurge)) +
    uColorCyan * (cyanSheath * 0.92) +
    uColorPearl * (core * 1.05);

  // Subtle electric cyan-lavender longitudinal modulation
  float ionShift = 0.5 + 0.5 * sin(vAlong * 14.0 + uTime * 22.0 + vArcIndex * 3.7);
  arcColour = mix(arcColour, arcColour * vec3(0.78, 0.92, 1.18), ionShift * 0.40);

  // Bloom-calibrated HDR brightness: subtle whispering filament at rest, crisp electric arc in surge
  float hdrPower = mix(0.54, 1.12, uSurge) * (0.70 + 0.48 * vFlash);
  arcColour = min(arcColour * hdrPower * crackle, vec3(1.05, 1.35, 1.68));

  float alpha = clamp((core * 0.92 + cyanSheath * 0.48 + violetCorona * 0.30) * vFlash * leaderZip * endTaper, 0.0, 0.85);
  if (alpha < 0.004) {
    discard;
  }

  gl_FragColor = vec4(arcColour, alpha);
}
`;

// ---------------------------------------------------------------------------
// Public Factory: createAirVapourRings
// ---------------------------------------------------------------------------

export function createAirVapourRings(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'air-vapour-rings';

  const airPalette = ELEMENT_COLORS.air;
  // Deepen Air palette tones for ACESFilmic HDR additive contrast (avoid chalky whiteout)
  const colorPrimary = new THREE.Color(airPalette.primary).lerp(new THREE.Color('#38b8ff'), 0.68);
  const colorPearl = new THREE.Color(airPalette.pearl).lerp(new THREE.Color('#9cd8ff'), 0.55);
  const colorViolet = new THREE.Color(airPalette.violet).lerp(new THREE.Color('#7c58ff'), 0.60);
  const colorElectricCyan = new THREE.Color('#38c8ff');
  const colorArcCore = new THREE.Color('#d2f0ff');
  const colorArcLavender = new THREE.Color('#8b62ff');

  // 1. Rising Atmospheric Condensation / Pressure Rings
  const ringsGeometry = createCondensationRingsGeometry();
  const ringsUniforms = {
    uTime: { value: 0.0 },
    uFlowPhase: { value: 0.0 },
    uSwirlClock: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uLocalPointer: { value: new THREE.Vector3(0, 3.0, 0) },
    uPointerStrength: { value: 0.0 },
    uColorPrimary: { value: colorPrimary },
    uColorPearl: { value: colorPearl },
    uColorViolet: { value: colorViolet },
  };

  const ringsMaterial = new THREE.ShaderMaterial({
    vertexShader: VAPOUR_RING_VERTEX_SHADER,
    fragmentShader: VAPOUR_RING_FRAGMENT_SHADER,
    uniforms: ringsUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const ringsMesh = new THREE.Mesh(ringsGeometry, ringsMaterial);
  ringsMesh.name = 'air-condensation-rings';
  ringsMesh.renderOrder = 13;
  group.add(ringsMesh);

  // 2. Delicate High-Altitude Static / Ionized Zephyr Arcs (y = 4.6..6.2)
  const arcsGeometry = createZephyrArcsGeometry();
  const arcsUniforms = {
    uTime: { value: 0.0 },
    uArcClock: { value: 0.0 },
    uStormAngle: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uPointerStrength: { value: 0.0 },
    uColorCyan: { value: colorElectricCyan },
    uColorPearl: { value: colorArcCore },
    uColorLavender: { value: colorArcLavender },
  };

  const arcsMaterial = new THREE.ShaderMaterial({
    vertexShader: ZEPHYR_ARC_VERTEX_SHADER,
    fragmentShader: ZEPHYR_ARC_FRAGMENT_SHADER,
    uniforms: arcsUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const arcsMesh = new THREE.Mesh(arcsGeometry, arcsMaterial);
  arcsMesh.name = 'air-zephyr-arcs';
  arcsMesh.renderOrder = 13;
  group.add(arcsMesh);

  // Pre-allocated state & scratch vectors (zero per-frame allocations)
  const localPointerScratch = new THREE.Vector3();
  let flowPhase = 0.0;
  let swirlClock = 0.0;
  let arcClock = 0.0;
  let stormAngle = 0.0;
  let currentQuality: QualityTier = ctx.quality;
  let disposed = false;

  const applyQuality = (quality: QualityTier): void => {
    currentQuality = quality;
    ringsGeometry.setDrawRange(0, ringCountForQuality(quality) * RING_INDICES_PER_RING);
    arcsGeometry.setDrawRange(0, arcCountForQuality(quality) * ARC_INDICES_PER_COMPLEX);
  };

  applyQuality(ctx.quality);

  const setQuality = (quality: QualityTier): void => {
    if (disposed || quality === currentQuality) return;
    applyQuality(quality);
  };

  const update = (state: ElementUpdateState): void => {
    if (disposed) return;

    if (state.quality !== currentQuality) {
      applyQuality(state.quality);
    }

    const safeDt = Math.min(Math.max(state.dt, 0.0), 0.1);
    const intensity = Math.max(state.intensity, 0.0);
    const surge = Math.min(Math.max(state.surge, 0.0), 1.5);

    // Monotonic phase accumulators so intensity/surge shifts never cause phase jumps
    flowPhase += safeDt * (0.145 * (0.45 + 0.55 * intensity) + 0.16 * surge);
    swirlClock += safeDt * (1.25 * (0.40 + 0.60 * intensity) + 1.95 * surge);
    arcClock += safeDt * (0.95 + 0.35 * intensity + 1.85 * surge);
    stormAngle += safeDt * (0.18 + 0.14 * intensity + 0.38 * surge);

    // Local pointer conversion without heap allocation
    let pointerInfluence = 0.0;
    if (state.pointer.active && state.pointer.strength > 0.001) {
      const anchorOrigin = group.parent ? group.parent.position : ELEMENT_ANCHORS.air;
      localPointerScratch.copy(state.pointer.worldPos).sub(anchorOrigin);
      const distSqXZ =
        localPointerScratch.x * localPointerScratch.x +
        localPointerScratch.z * localPointerScratch.z;
      if (distSqXZ < 25.0) {
        const proximity = Math.max(0.0, 1.0 - Math.sqrt(distSqXZ) / 5.0);
        pointerInfluence = state.pointer.strength * proximity;
      }
    }

    ringsUniforms.uTime.value = state.time;
    ringsUniforms.uFlowPhase.value = flowPhase;
    ringsUniforms.uSwirlClock.value = swirlClock;
    ringsUniforms.uIntensity.value = intensity;
    ringsUniforms.uSurge.value = surge;
    ringsUniforms.uLocalPointer.value.copy(localPointerScratch);
    ringsUniforms.uPointerStrength.value = pointerInfluence;

    arcsUniforms.uTime.value = state.time;
    arcsUniforms.uArcClock.value = arcClock;
    arcsUniforms.uStormAngle.value = stormAngle;
    arcsUniforms.uIntensity.value = intensity;
    arcsUniforms.uSurge.value = surge;
    arcsUniforms.uPointerStrength.value = pointerInfluence;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    ringsGeometry.dispose();
    ringsMaterial.dispose();
    arcsGeometry.dispose();
    arcsMaterial.dispose();
    group.clear();
  };

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
