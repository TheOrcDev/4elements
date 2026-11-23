import * as THREE from 'three';
import { ELEMENT_ANCHORS } from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

const QUALITY_COUNTS: Record<
  QualityTier,
  { readonly pebbles: number; readonly spores: number; readonly sand: number }
> = {
  balanced: { pebbles: 180, spores: 1200, sand: 600 },
  high: { pebbles: 270, spores: 1900, sand: 1000 },
  ultra: { pebbles: 360, spores: 2600, sand: 1400 },
};

const MAX_PEBBLES = QUALITY_COUNTS.ultra.pebbles;
const MAX_SPORES = QUALITY_COUNTS.ultra.spores;
const MAX_SAND = QUALITY_COUNTS.ultra.sand;

const TWO_PI = Math.PI * 2.0;
const GOLDEN_ANGLE = 2.399963229728653;

// Pre-allocated module-level scratch math objects (zero per-frame allocations)
const _scratchMatrix = new THREE.Matrix4();
const _scratchPos = new THREE.Vector3();
const _scratchScale = new THREE.Vector3();
const _scratchQuat = new THREE.Quaternion();
const _scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _scratchLocalPointer = new THREE.Vector3();
const _scratchColor = new THREE.Color();

/** Deterministic Mulberry32 PRNG for reproducible geological placement. */
function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic spatial vertex hash so shared corners displace identically. */
function hashCorner(qx: number, qy: number, qz: number): number {
  const n = Math.imul(qx, 374761393) ^ Math.imul(qy, 668265263) ^ Math.imul(qz, 2147483647);
  const mixed = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((mixed ^ (mixed >>> 16)) >>> 0) / 4294967296;
}

/**
 * Sculpts a watertight, razor-faceted angular basalt chip geometry with crisp
 * cleavage planes, beveled shoulders, and flat per-face normals so tumbling
 * shards catch warm amber and emerald glints sharply.
 */
function createBasaltShardGeometry(): THREE.BufferGeometry {
  const geom = new THREE.IcosahedronGeometry(1.0, 0);
  const posAttr = geom.getAttribute('position') as THREE.BufferAttribute;
  const uvAttr = geom.getAttribute('uv') as THREE.BufferAttribute;

  for (let i = 0; i < posAttr.count; i++) {
    const ox = posAttr.getX(i);
    const oy = posAttr.getY(i);
    const oz = posAttr.getZ(i);

    const qx = Math.round(ox * 1000);
    const qy = Math.round(oy * 1000);
    const qz = Math.round(oz * 1000);

    const h1 = hashCorner(qx, qy, qz);
    const h2 = hashCorner(qx + 37, qy - 19, qz + 53);

    // Angular radius perturbation while strictly keeping positive outward volume
    const radialScale = 0.72 + h1 * 0.46;
    let x = ox * radialScale;
    let y = oy * radialScale;
    let z = oz * radialScale;

    // Subtle chisel asymmetry and natural flat basalt cleavage planes
    x *= 1.18 + (h2 - 0.5) * 0.22;
    y *= 0.66;
    z *= 0.94 + (h1 - 0.5) * 0.24;

    // Upper flat stratified shelf cut
    if (y > 0.42) {
      y = 0.42 + (y - 0.42) * 0.28;
    }
    // Lower sheared angular keel
    if (y < -0.34) {
      y = -0.34 + (y + 0.34) * 0.65;
      x *= 0.84;
      z *= 0.86;
    }
    // Diagonal shear face on one flank for fractured rock character
    const diag = x * 0.62 + y * 0.55 + z * 0.56;
    if (diag > 0.68) {
      const excess = (diag - 0.68) * 0.62;
      x -= excess * 0.62;
      y -= excess * 0.55;
      z -= excess * 0.56;
    }

    posAttr.setXYZ(i, x, y, z);

    // Compact UV mapping so shared rock textures show crisp grain without mutating texture repeats
    const u = 0.5 + (Math.atan2(z, x) / TWO_PI) * 0.55;
    const v = 0.5 + y * 0.48;
    uvAttr.setXY(i, u, v);
  }

  posAttr.needsUpdate = true;
  uvAttr.needsUpdate = true;
  geom.computeVertexNormals();
  geom.computeBoundingSphere();
  return geom;
}

interface PebbleBeltData {
  readonly radius: Float32Array;
  readonly baseAngle: Float32Array;
  readonly baseY: Float32Array;
  readonly tiltX: Float32Array;
  readonly tiltZ: Float32Array;
  readonly orbitSpeed: Float32Array;
  readonly bobAmp: Float32Array;
  readonly bobFreq: Float32Array;
  readonly phase: Float32Array;
  readonly scaleX: Float32Array;
  readonly scaleY: Float32Array;
  readonly scaleZ: Float32Array;
  readonly spinX: Float32Array;
  readonly spinY: Float32Array;
  readonly spinZ: Float32Array;
  readonly rotPhaseX: Float32Array;
  readonly rotPhaseY: Float32Array;
  readonly rotPhaseZ: Float32Array;
}

function createPebbleBeltData(rand: () => number): PebbleBeltData {
  const data: PebbleBeltData = {
    radius: new Float32Array(MAX_PEBBLES),
    baseAngle: new Float32Array(MAX_PEBBLES),
    baseY: new Float32Array(MAX_PEBBLES),
    tiltX: new Float32Array(MAX_PEBBLES),
    tiltZ: new Float32Array(MAX_PEBBLES),
    orbitSpeed: new Float32Array(MAX_PEBBLES),
    bobAmp: new Float32Array(MAX_PEBBLES),
    bobFreq: new Float32Array(MAX_PEBBLES),
    phase: new Float32Array(MAX_PEBBLES),
    scaleX: new Float32Array(MAX_PEBBLES),
    scaleY: new Float32Array(MAX_PEBBLES),
    scaleZ: new Float32Array(MAX_PEBBLES),
    spinX: new Float32Array(MAX_PEBBLES),
    spinY: new Float32Array(MAX_PEBBLES),
    spinZ: new Float32Array(MAX_PEBBLES),
    rotPhaseX: new Float32Array(MAX_PEBBLES),
    rotPhaseY: new Float32Array(MAX_PEBBLES),
    rotPhaseZ: new Float32Array(MAX_PEBBLES),
  };

  for (let i = 0; i < MAX_PEBBLES; i++) {
    // Golden-angle azimuthal stratification ensures every QualityTier prefix fills 360 deg evenly
    const bandRoll = rand();
    let rad: number;
    let baseY: number;
    let tiltX: number;
    let tiltZ: number;
    let dir = 1.0;

    if (bandRoll < 0.62) {
      // Primary inclined accretion ring around the hovering monolith & floating boulders
      rad = 1.68 + Math.pow(rand(), 0.85) * 1.56; // 1.68..3.24
      baseY = 2.65 + (rand() - 0.5) * 1.12; // 2.09..3.21 center before tilt
      tiltX = 0.25 + (rand() - 0.5) * 0.08;
      tiltZ = -0.15 + (rand() - 0.5) * 0.08;
    } else if (bandRoll < 0.88) {
      // Secondary counter-inclined delicate gravel stream
      rad = 1.85 + rand() * 1.38; // 1.85..3.23
      baseY = 3.15 + (rand() - 0.5) * 1.25; // 2.52..3.78 center before tilt
      tiltX = -0.19 + (rand() - 0.5) * 0.08;
      tiltZ = 0.21 + (rand() - 0.5) * 0.08;
      dir = rand() < 0.35 ? -0.82 : 0.92;
    } else {
      // Inner tectonic cleft micro-shards hovering closely around the split basalt seams
      rad = 1.52 + rand() * 0.42; // 1.52..1.94 (strictly outside monolith r < 1.25)
      baseY = 2.45 + rand() * 1.95; // 2.45..4.40
      tiltX = 0.12 + (rand() - 0.5) * 0.14;
      tiltZ = -0.08 + (rand() - 0.5) * 0.14;
    }

    // Keplerian differential shear: inner chips orbit gracefully faster than outer chips
    const keplerSpeed = (0.44 / Math.pow(rad * 0.62, 0.85)) * (0.84 + rand() * 0.32) * dir;

    data.radius[i] = rad;
    data.baseAngle[i] = (i * GOLDEN_ANGLE + (rand() - 0.5) * 0.35) % TWO_PI;
    data.baseY[i] = baseY;
    data.tiltX[i] = tiltX;
    data.tiltZ[i] = tiltZ;
    data.orbitSpeed[i] = keplerSpeed;
    data.bobAmp[i] = 0.05 + rand() * 0.11;
    data.bobFreq[i] = 0.55 + rand() * 0.95;
    data.phase[i] = rand() * TWO_PI;

    // Three distinct rock shard scale archetypes (slate flakes, basalt wedges, angular chips)
    const sizeTier = Math.pow(rand(), 1.45);
    const baseSize = 0.026 + sizeTier * 0.068; // 2.6cm..9.4cm sharp shards
    const shapeRoll = rand();
    if (shapeRoll < 0.38) {
      // Flat angular slate flake
      data.scaleX[i] = baseSize * (1.25 + rand() * 0.55);
      data.scaleY[i] = baseSize * (0.42 + rand() * 0.28);
      data.scaleZ[i] = baseSize * (0.95 + rand() * 0.45);
    } else if (shapeRoll < 0.72) {
      // Sharp jagged basalt wedge
      data.scaleX[i] = baseSize * (1.35 + rand() * 0.65);
      data.scaleY[i] = baseSize * (0.72 + rand() * 0.38);
      data.scaleZ[i] = baseSize * (0.58 + rand() * 0.34);
    } else {
      // Compact faceted gravel chip
      data.scaleX[i] = baseSize * (0.88 + rand() * 0.35);
      data.scaleY[i] = baseSize * (0.78 + rand() * 0.36);
      data.scaleZ[i] = baseSize * (0.82 + rand() * 0.36);
    }

    data.spinX[i] = (rand() - 0.5) * 1.15;
    data.spinY[i] = (rand() - 0.5) * 1.35;
    data.spinZ[i] = (rand() - 0.5) * 1.05;
    data.rotPhaseX[i] = rand() * TWO_PI;
    data.rotPhaseY[i] = rand() * TWO_PI;
    data.rotPhaseZ[i] = rand() * TWO_PI;
  }

  return data;
}

const SPORE_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uRawTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uPixelRatio;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

attribute vec4 aSeed;   // x: lifePhase, y: riseSpan, z: twinklePhase, w: colorType
attribute vec3 aMotion; // x: riseRate, y: curlAmp, z: baseSize

varying float vAlpha;
varying float vTwinkle;
varying float vColorType;
varying float vHotBoost;

void main() {
  float life = fract(aSeed.x + uTime * aMotion.x);
  float fadeIn = smoothstep(0.0, 0.14, life);
  float fadeOut = 1.0 - smoothstep(0.74, 1.0, life);
  float lifeAlpha = fadeIn * fadeOut;

  vec3 pos = position;
  float riseSpan = aSeed.y * (1.0 + uSurge * 0.16);
  pos.y = min(5.96, position.y + life * riseSpan);

  // Slow thermal helical drift lifting out of moss and crystal terraces
  float swirlAngle = life * (0.62 + uSurge * 0.42) + uTime * 0.06;
  float cs = cos(swirlAngle);
  float sn = sin(swirlAngle);
  vec2 spunXZ = vec2(
    pos.x * cs - pos.z * sn,
    pos.x * sn + pos.z * cs
  );
  pos.x = spunXZ.x;
  pos.z = spunXZ.y;

  // Divergence-free 3D curl-noise forest currents
  vec3 curlSample = pos * 0.48 + vec3(0.0, -uTime * 0.14, uTime * 0.08);
  vec3 curlOffset = curlNoise3(curlSample);
  float driftRamp = smoothstep(0.0, 0.34, life) * aMotion.y * (0.8 + uSurge * 0.34);
  pos += curlOffset * driftRamp;

  // Interactive pointer buoyancy eddy & luminous wake
  float ptrGlow = 0.0;
  if (uPointerStrength > 0.01) {
    vec3 toSpore = pos - uLocalPointer;
    float pDist = length(toSpore);
    float influence = (1.0 - smoothstep(0.0, 2.2, pDist)) * uPointerStrength;
    vec3 pushDir = toSpore / max(pDist, 0.0001);
    vec3 tangentDir = vec3(-pushDir.z, 0.36, pushDir.x);
    pos += (pushDir * 0.30 + tangentDir * 0.42 + vec3(0.0, 0.36, 0.0)) * influence;
    ptrGlow = influence;
  }

  // Keep gracefully inside Earth envelope (r = 0.60..3.58, y = 0.40..5.98)
  float radialDist = length(pos.xz);
  if (radialDist > 3.56) {
    pos.xz *= (3.56 / max(radialDist, 0.0001));
  } else if (radialDist < 0.60) {
    vec2 outDir = (radialDist > 0.0001) ? (pos.xz / radialDist) : vec2(1.0, 0.0);
    pos.xz = outDir * 0.60;
  }
  pos.y = clamp(pos.y, 0.40, 5.98);

  // Organic dual-frequency forest firefly twinkle
  float tw1 = 0.5 + 0.5 * sin(uRawTime * (1.75 + aMotion.x * 15.0) + aSeed.z);
  float tw2 = 0.5 + 0.5 * sin(uRawTime * (3.65 + aSeed.w * 2.4) + aSeed.z * 2.17);
  float twinkle = 0.34 + 0.66 * (tw1 * 0.65 + tw2 * 0.35);

  vTwinkle = twinkle;
  vColorType = aSeed.w;
  vHotBoost = clamp(uSurge * 0.58 + ptrGlow * 0.72, 0.0, 1.3);

  float intensityScale = clamp(uIntensity, 0.0, 1.8);
  float intensityVis = smoothstep(0.0, 0.22, intensityScale) * (0.72 + 0.28 * min(intensityScale, 1.4));
  vAlpha = lifeAlpha * (0.22 + 0.62 * twinkle) * intensityVis;

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  float viewDepth = max(-mvPosition.z, 0.6);
  float sizeMod = 0.74 + 0.34 * twinkle + uSurge * 0.14 + ptrGlow * 0.24;
  float ptSize = aMotion.z * sizeMod * uPixelRatio * (255.0 / viewDepth);
  gl_PointSize = clamp(ptSize, 1.8, 36.0);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const SPORE_FRAGMENT_SHADER = /* glsl */ `
varying float vAlpha;
varying float vTwinkle;
varying float vColorType;
varying float vHotBoost;

void main() {
  vec2 centered = gl_PointCoord - vec2(0.5, 0.5);
  float distSq = dot(centered, centered) * 4.0;
  if (distSq > 1.0) {
    discard;
  }
  float dist = sqrt(max(distSq, 0.00001));

  // Crisp bioluminescent pinpoint core + tight luminous aura so monolith runes stay sharp
  float core = exp(-distSq * 13.0);
  float halo = pow(max(1.0 - dist, 0.0001), 2.8);
  float glowShape = core * 0.88 + halo * 0.38;

  // Linear-calibrated palettes tuned for ACES Filmic + 1.08 bloom threshold
  vec3 goldOuter = vec3(0.96, 0.46, 0.04);
  vec3 goldCore = vec3(1.00, 0.84, 0.38);

  vec3 emeraldOuter = vec3(0.02, 0.72, 0.24);
  vec3 emeraldCore = vec3(0.32, 0.96, 0.58);

  vec3 dewOuter = vec3(0.60, 0.78, 0.24);
  vec3 dewCore = vec3(0.96, 0.90, 0.64);

  vec3 baseOuter = goldOuter;
  vec3 baseCore = goldCore;
  if (vColorType > 0.88) {
    baseOuter = dewOuter;
    baseCore = dewCore;
  } else if (vColorType > 0.46) {
    float emBlend = smoothstep(0.46, 0.58, vColorType);
    baseOuter = mix(goldOuter, emeraldOuter, emBlend);
    baseCore = mix(goldCore, emeraldCore, emBlend);
  }

  vec3 col = mix(baseOuter, baseCore, clamp(core * 1.15, 0.0, 1.0));

  // Calibrated HDR micro-glow (~30% reduced so fireflies frame monolith without washout)
  float hdrGain = 0.68 + 0.54 * vTwinkle + vHotBoost * 0.30;
  col = min(col * hdrGain, vec3(1.45, 1.38, 1.10));

  float finalAlpha = clamp(glowShape * vAlpha, 0.0, 1.0);
  if (finalAlpha < 0.004) {
    discard;
  }
  gl_FragColor = vec4(col, finalAlpha);
}
`;

const SAND_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uRawTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uPixelRatio;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

// position holds each grain's local underside release offset around its emitter
attribute vec4 aEmitOrbit; // x: radius, y: baseY, z: startAngle, w: orbitSpeed
attribute vec4 aEmitBob;   // x: bobAmp, y: bobFreq, z: bobPhase, w: floorY (0.60..0.95)
attribute vec4 aTrickle;   // x: lifePhase, y: fallRate, z: spreadSeed, w: grainType (0..1)

varying float vAlpha;
varying float vGrainType;
varying float vGlint;
varying float vLife;

void main() {
  float fallRate = max(aTrickle.y, 0.14);
  float life = fract(aTrickle.x + uTime * fallRate);

  // Evaluate emitter orbital position at the exact moment this grain detached
  // from the boulder underside to form authentic curved trailing sand curtains.
  float elapsedSinceRelease = life / fallRate;
  float releaseTime = uTime - elapsedSinceRelease;
  float releaseRawTime = uRawTime - elapsedSinceRelease;

  float isOrbiter = step(0.005, abs(aEmitOrbit.w));
  float orbitAngle = aEmitOrbit.z + releaseTime * aEmitOrbit.w;
  float orbitRadius = min(3.35, aEmitOrbit.x + uSurge * 0.17 * isOrbiter);
  float emitY = aEmitOrbit.y
    + sin(releaseRawTime * aEmitBob.y + aEmitBob.z) * aEmitBob.x
    + uSurge * (0.27 * isOrbiter + 0.06 * (1.0 - isOrbiter));

  float cs = cos(orbitAngle);
  float sn = sin(orbitAngle);
  vec3 origin = vec3(
    cs * orbitRadius + position.x,
    clamp(emitY + position.y, 1.98, 4.72),
    sn * orbitRadius + position.z
  );

  // Gravity-accelerated descent from levitating boulder undersides down to y = 0.60..0.95
  float totalDrop = max(origin.y - aEmitBob.w, 0.90);
  float fallCurve = 0.16 * life + 0.84 * life * life;
  vec3 pos = origin;
  pos.y = max(0.60, origin.y - totalDrop * fallCurve);

  // Natural narrow stream at top widening softly into fine dust skirt below
  float spreadAngle = aTrickle.z * 6.2831853 + life * 1.35;
  float coneRadius = (0.012 + 0.16 * life * life) * (0.68 + 0.64 * fract(aTrickle.z * 7.13));
  pos.x += cos(spreadAngle) * coneRadius;
  pos.z += sin(spreadAngle) * coneRadius;

  // Organic curl-noise breeze dispersion & subtle tectonic shake during Surge
  vec3 windField = curlNoise3(pos * 0.88 + vec3(uTime * 0.14, 0.0, -uTime * 0.11));
  float windAmp = (0.024 + 0.22 * life * life) * (1.0 + uSurge * 0.55);
  pos.x += windField.x * windAmp;
  pos.z += windField.z * windAmp;
  pos.y += windField.y * windAmp * 0.18;

  // Interactive pointer draft deflection
  if (uPointerStrength > 0.01) {
    vec3 toGrain = pos - uLocalPointer;
    float pDist = length(toGrain);
    float influence = (1.0 - smoothstep(0.0, 1.9, pDist)) * uPointerStrength;
    vec3 dir = toGrain / max(pDist, 0.0001);
    pos += (dir * 0.34 + vec3(0.0, 0.14, 0.0)) * influence;
  }

  // Clamp cleanly inside Earth particle envelope (r = 0.62..3.58, y = 0.60..4.75)
  float rDist = length(pos.xz);
  if (rDist > 3.58) {
    pos.xz *= (3.58 / max(rDist, 0.0001));
  } else if (rDist < 0.62) {
    vec2 outDir = (rDist > 0.0001) ? (pos.xz / rDist) : vec2(1.0, 0.0);
    pos.xz = outDir * 0.62;
  }
  pos.y = clamp(pos.y, 0.60, 4.75);

  float fadeIn = smoothstep(0.0, 0.08, life);
  float fadeOut = 1.0 - smoothstep(0.75, 1.0, life);
  float floorFade = smoothstep(0.60, 0.74, pos.y);
  float intensityScale = clamp(uIntensity, 0.0, 1.8);

  // Mix ~78% crisp golden-ochre mineral grains with ~22% airy golden dust motes
  float isDust = step(0.78, aTrickle.w);
  float baseOpacity = mix(0.82, 0.34, isDust);
  vAlpha = fadeIn * fadeOut * (0.32 + 0.68 * floorFade) * baseOpacity
    * (0.35 + 0.65 * smoothstep(0.0, 0.45, intensityScale));

  // Occasional sunlit quartz/mica sparkle tumbling down the sand stream
  float shimmer = 0.5 + 0.5 * sin(uRawTime * 5.4 + aTrickle.z * 43.0 + life * 11.0);
  vGlint = pow(max(shimmer, 0.0001), 6.0) * (1.0 - isDust) * (0.72 + uSurge * 0.68);

  vGrainType = aTrickle.w;
  vLife = life;

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  float viewDepth = max(-mvPosition.z, 0.6);
  float grainSize = mix(
    0.11 + 0.11 * fract(aTrickle.z * 13.7),
    0.30 + 0.22 * fract(aTrickle.z * 9.3),
    isDust
  );
  grainSize *= mix(1.0 - 0.16 * life, 0.84 + 0.58 * life, isDust);

  float ptSize = grainSize * uPixelRatio * (275.0 / viewDepth);
  gl_PointSize = clamp(ptSize, 1.7, 26.0);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const SAND_FRAGMENT_SHADER = /* glsl */ `
varying float vAlpha;
varying float vGrainType;
varying float vGlint;
varying float vLife;

void main() {
  vec2 centered = gl_PointCoord - vec2(0.5, 0.5);
  float distSq = dot(centered, centered) * 4.0;
  if (distSq > 1.0) {
    discard;
  }
  float dist = sqrt(max(distSq, 0.00001));
  float isDust = step(0.78, vGrainType);

  float grainShape = 1.0 - smoothstep(0.30, 1.0, dist);
  float dustShape = pow(max(1.0 - dist, 0.0001), 2.15);
  float shape = mix(grainShape, dustShape, isDust);

  // Linear-calibrated warm sandstone, golden-ochre & quartz mineral palette
  vec3 sandstone = vec3(0.48, 0.18, 0.03);
  vec3 ochre = vec3(0.72, 0.38, 0.08);
  vec3 paleQuartz = vec3(0.86, 0.64, 0.26);
  vec3 dustHaze = vec3(0.60, 0.35, 0.10);

  vec3 col = mix(sandstone, ochre, smoothstep(0.0, 0.52, vGrainType));
  col = mix(col, paleQuartz, smoothstep(0.52, 0.78, vGrainType));
  col = mix(col, dustHaze, isDust);

  // Directional sunlit top shading on each grain + warm golden mica glint
  float topLight = clamp(0.84 - centered.y * 0.55, 0.56, 1.16);
  col *= topLight;
  col += vec3(1.15, 0.82, 0.28) * vGlint * 0.62;
  // Slightly warmer near upper boulder clefts, softly shaded near ground terrace
  col *= (1.08 - 0.22 * vLife);

  float finalAlpha = clamp(shape * vAlpha, 0.0, 1.0);
  if (finalAlpha < 0.005) {
    discard;
  }
  gl_FragColor = vec4(col, finalAlpha);
}
`;

function createSporeGeometry(rand: () => number): THREE.BufferGeometry {
  const positions = new Float32Array(MAX_SPORES * 3);
  const seeds = new Float32Array(MAX_SPORES * 4);
  const motions = new Float32Array(MAX_SPORES * 3);

  // 8 crystal-bed / bonsai anchor pockets for natural organic spore upwelling
  const clusterAngles = [0.22, 1.05, 1.84, 2.66, 3.42, 4.18, 5.02, 5.76];
  const clusterRadii = [1.45, 2.25, 1.72, 2.55, 1.58, 2.18, 2.68, 1.85];

  for (let i = 0; i < MAX_SPORES; i++) {
    const zoneRoll = rand();
    let rad: number;
    let angle: number;
    let baseY: number;
    let riseSpan: number;

    if (zoneRoll < 0.58) {
      // Moss cushions, grass blades & terraced forest floor
      rad = 0.85 + Math.sqrt(rand()) * 2.52; // 0.85..3.37
      angle = (i * GOLDEN_ANGLE + (rand() - 0.5) * 0.45) % TWO_PI;
      // Terraced mound slopes higher near monolith, lower near plinth rim
      const moundSlope = THREE.MathUtils.clamp((3.3 - rad) / 2.4, 0.0, 1.0);
      baseY = 0.46 + moundSlope * 0.85 + rand() * 0.42;
      riseSpan = 2.2 + rand() * 2.9;
    } else if (zoneRoll < 0.82) {
      // Crystal clusters & weathered bonsai canopy pockets
      const cIdx = i % clusterAngles.length;
      angle = clusterAngles[cIdx] + (rand() - 0.5) * 0.55;
      rad = THREE.MathUtils.clamp(clusterRadii[cIdx] + (rand() - 0.5) * 0.65, 0.95, 3.05);
      baseY = 0.85 + rand() * 1.45;
      riseSpan = 2.0 + rand() * 2.6;
    } else {
      // Monolith tectonic clefts breathing golden-emerald mineral pollen upward
      rad = 0.62 + rand() * 0.78; // 0.62..1.40
      angle = (i * GOLDEN_ANGLE + rand() * 0.6) % TWO_PI;
      baseY = rand() < 0.55 ? 2.35 + rand() * 0.75 : 3.85 + rand() * 0.65;
      riseSpan = 1.45 + rand() * 1.75;
    }

    const pIdx = i * 3;
    positions[pIdx] = Math.cos(angle) * rad;
    positions[pIdx + 1] = baseY;
    positions[pIdx + 2] = Math.sin(angle) * rad;

    const sIdx = i * 4;
    seeds[sIdx] = rand(); // initial lifecycle phase 0..1
    seeds[sIdx + 1] = riseSpan;
    seeds[sIdx + 2] = rand() * TWO_PI; // twinkle phase
    // Cleft spores bias slightly toward sunlit gold; moss/crystal spores balance emerald & gold
    const colorType =
      zoneRoll >= 0.82 ? rand() * 0.62 : rand();
    seeds[sIdx + 3] = colorType;

    const mIdx = i * 3;
    motions[mIdx] = 0.052 + rand() * 0.068; // gentle dreamy rise rate
    motions[mIdx + 1] = 0.26 + rand() * 0.36; // curl-noise wander amplitude
    // Mix fine golden pollen dust with slightly larger hero bioluminescent spores
    const isHeroSpore = rand() < 0.24;
    motions[mIdx + 2] = isHeroSpore ? 0.36 + rand() * 0.22 : 0.16 + rand() * 0.18;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  geometry.setAttribute('aMotion', new THREE.BufferAttribute(motions, 3));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.2, 0), 4.4);
  geometry.boundingBox = new THREE.Box3(
    new THREE.Vector3(-3.8, 0.3, -3.8),
    new THREE.Vector3(3.8, 6.2, 3.8),
  );
  return geometry;
}

interface SandEmitterDef {
  readonly radius: number;
  readonly baseY: number;
  readonly startAngle: number;
  readonly orbitSpeed: number;
  readonly bobAmp: number;
  readonly bobFreq: number;
  readonly bobPhase: number;
  readonly floorY: number;
  readonly spreadWidth: number;
}

function createSandGeometry(rand: () => number): THREE.BufferGeometry {
  // 16 coherent underside trickle emitters locked directly to real geometry:
  // - 12 floating-boulder underside emitters matching the 11 veined boulders in
  //   floatingRocks.ts (+ secondary drip on slab-0) with identical orbital radii,
  //   angles, angular speeds, and vertical bobbing phases
  // - 4 inner monolith diagonal-cleft weep streams (aligned to monolith shear gaps)
  const emitters: readonly SandEmitterDef[] = [
    // Mid-Low Hero Slab Belt (orbitSpeed = 0.112 rad/s)
    { radius: 2.86, baseY: 2.36, startAngle: 0.72, orbitSpeed: 0.112, bobAmp: 0.072, bobFreq: 0.82, bobPhase: 0.20, floorY: 0.66, spreadWidth: 0.09 }, // slab-0
    { radius: 2.86, baseY: 2.34, startAngle: 0.78, orbitSpeed: 0.112, bobAmp: 0.072, bobFreq: 0.82, bobPhase: 0.20, floorY: 0.66, spreadWidth: 0.06 }, // slab-0b
    { radius: 2.96, baseY: 2.24, startAngle: 1.72, orbitSpeed: 0.112, bobAmp: 0.070, bobFreq: 0.95, bobPhase: 1.35, floorY: 0.64, spreadWidth: 0.06 }, // shard-5
    { radius: 2.94, baseY: 2.44, startAngle: 2.86, orbitSpeed: 0.112, bobAmp: 0.074, bobFreq: 0.76, bobPhase: 2.40, floorY: 0.65, spreadWidth: 0.09 }, // slab-1
    { radius: 2.88, baseY: 2.52, startAngle: 3.88, orbitSpeed: 0.112, bobAmp: 0.072, bobFreq: 0.86, bobPhase: 3.60, floorY: 0.66, spreadWidth: 0.09 }, // slab-2
    { radius: 2.96, baseY: 2.38, startAngle: 5.76, orbitSpeed: 0.112, bobAmp: 0.074, bobFreq: 0.79, bobPhase: 5.70, floorY: 0.64, spreadWidth: 0.09 }, // slab-4

    // Outer Mid-High Ring (orbitSpeed = 0.082 rad/s)
    { radius: 3.12, baseY: 3.96, startAngle: 0.56, orbitSpeed: 0.082, bobAmp: 0.080, bobFreq: 0.72, bobPhase: 0.90, floorY: 0.62, spreadWidth: 0.08 }, // slab-3
    { radius: 3.10, baseY: 3.80, startAngle: 3.12, orbitSpeed: 0.082, bobAmp: 0.082, bobFreq: 0.88, bobPhase: 3.18, floorY: 0.62, spreadWidth: 0.06 }, // shard-2
    { radius: 3.12, baseY: 4.12, startAngle: 4.38, orbitSpeed: 0.082, bobAmp: 0.082, bobFreq: 0.91, bobPhase: 4.42, floorY: 0.62, spreadWidth: 0.06 }, // shard-3

    // Inner High Crown (orbitSpeed = 0.162 rad/s)
    { radius: 1.96, baseY: 4.28, startAngle: 0.92, orbitSpeed: 0.162, bobAmp: 0.080, bobFreq: 1.02, bobPhase: 0.65, floorY: 0.80, spreadWidth: 0.06 }, // shard-0
    { radius: 1.98, baseY: 4.14, startAngle: 3.44, orbitSpeed: 0.162, bobAmp: 0.082, bobFreq: 0.98, bobPhase: 2.95, floorY: 0.80, spreadWidth: 0.06 }, // shard-1
    { radius: 1.92, baseY: 3.88, startAngle: 5.84, orbitSpeed: 0.162, bobAmp: 0.080, bobFreq: 1.05, bobPhase: 5.20, floorY: 0.80, spreadWidth: 0.05 }, // shard-4

    // Monolith diagonal tectonic-cleft weep streams (stationary on cleft lips)
    { radius: 0.88, baseY: 2.64, startAngle: 1.32, orbitSpeed: 0.0, bobAmp: 0.035, bobFreq: 0.65, bobPhase: 0.40, floorY: 0.94, spreadWidth: 0.05 },
    { radius: 0.86, baseY: 2.56, startAngle: 5.58, orbitSpeed: 0.0, bobAmp: 0.035, bobFreq: 0.65, bobPhase: 2.10, floorY: 0.94, spreadWidth: 0.05 },
    { radius: 0.78, baseY: 4.08, startAngle: 1.86, orbitSpeed: 0.0, bobAmp: 0.042, bobFreq: 0.58, bobPhase: 3.80, floorY: 0.96, spreadWidth: 0.045 },
    { radius: 0.80, baseY: 4.24, startAngle: 3.62, orbitSpeed: 0.0, bobAmp: 0.042, bobFreq: 0.58, bobPhase: 5.10, floorY: 0.96, spreadWidth: 0.045 },
  ];

  const offsets = new Float32Array(MAX_SAND * 3);
  const emitOrbits = new Float32Array(MAX_SAND * 4);
  const emitBobs = new Float32Array(MAX_SAND * 4);
  const trickles = new Float32Array(MAX_SAND * 4);

  for (let i = 0; i < MAX_SAND; i++) {
    // Interleave across all 16 emitters so every QualityTier feeds every sand stream smoothly
    const em = emitters[i % emitters.length];

    const jitterAngle = rand() * TWO_PI;
    const jitterRad = Math.sqrt(rand()) * em.spreadWidth;
    const oIdx = i * 3;
    offsets[oIdx] = Math.cos(jitterAngle) * jitterRad;
    offsets[oIdx + 1] = (rand() - 0.5) * 0.08;
    offsets[oIdx + 2] = Math.sin(jitterAngle) * jitterRad;

    const qIdx = i * 4;
    emitOrbits[qIdx] = em.radius;
    emitOrbits[qIdx + 1] = em.baseY;
    emitOrbits[qIdx + 2] = em.startAngle;
    emitOrbits[qIdx + 3] = em.orbitSpeed;

    emitBobs[qIdx] = em.bobAmp;
    emitBobs[qIdx + 1] = em.bobFreq;
    emitBobs[qIdx + 2] = em.bobPhase;
    emitBobs[qIdx + 3] = em.floorY;

    // Slight variance in fall speed so fine dust drifts slower than heavier sand grains
    const grainType = rand();
    const isDust = grainType >= 0.78;
    const fallRate = isDust
      ? 0.22 + rand() * 0.14
      : 0.32 + rand() * 0.22;

    trickles[qIdx] = rand(); // lifecycle phase 0..1
    trickles[qIdx + 1] = fallRate;
    trickles[qIdx + 2] = rand(); // spread & glint seed
    trickles[qIdx + 3] = grainType;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(offsets, 3));
  geometry.setAttribute('aEmitOrbit', new THREE.BufferAttribute(emitOrbits, 4));
  geometry.setAttribute('aEmitBob', new THREE.BufferAttribute(emitBobs, 4));
  geometry.setAttribute('aTrickle', new THREE.BufferAttribute(trickles, 4));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2.7, 0), 4.3);
  geometry.boundingBox = new THREE.Box3(
    new THREE.Vector3(-3.8, 0.5, -3.8),
    new THREE.Vector3(3.8, 4.9, 3.8),
  );
  return geometry;
}

export function createEarthParticles(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'earth-particles';

  const rand = createSeededRandom(0x45415254); // 'EART' deterministic seed

  // ---------------------------------------------------------------------------
  // Layer 1: Orbiting Micro-Pebble & Rock Shard Belt (InstancedMesh, 180..360)
  // ---------------------------------------------------------------------------
  const pebbleGeometry = createBasaltShardGeometry();
  const pebbleMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: ctx.textures.rockAlbedo,
    bumpMap: ctx.textures.rockBump,
    bumpScale: 0.045,
    roughnessMap: ctx.textures.rockRoughness,
    roughness: 0.62,
    metalness: 0.18,
    emissive: new THREE.Color(0x161b12),
    emissiveIntensity: 0.12,
    flatShading: true,
  });

  const pebbleMesh = new THREE.InstancedMesh(pebbleGeometry, pebbleMaterial, MAX_PEBBLES);
  pebbleMesh.name = 'earth-pebble-ring';
  pebbleMesh.castShadow = false;
  pebbleMesh.receiveShadow = true;
  pebbleMesh.renderOrder = 2;
  pebbleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  pebbleMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.2, 0), 4.2);

  const pebbleData = createPebbleBeltData(rand);

  // Assign varied mineral rock tints (calibrated to multiply cleanly with rockAlbedo)
  for (let i = 0; i < MAX_PEBBLES; i++) {
    const toneRoll = rand();
    if (toneRoll < 0.38) {
      // Dark volcanic basalt & weathered slate
      const v = 0.68 + rand() * 0.20;
      _scratchColor.setRGB(v * 1.02, v * 0.98, v * 0.95);
    } else if (toneRoll < 0.68) {
      // Warm umber sandstone granite
      const v = 0.88 + rand() * 0.22;
      _scratchColor.setRGB(v * 1.06, v * 0.90, v * 0.72);
    } else if (toneRoll < 0.86) {
      // Subtle moss-jade mineral basalt catching emerald light
      const v = 0.72 + rand() * 0.22;
      _scratchColor.setRGB(v * 0.76, v * 1.04, v * 0.88);
    } else {
      // Warm amber-ochre quartz-flecked rock shard
      const v = 0.96 + rand() * 0.22;
      _scratchColor.setRGB(v * 1.14, v * 0.92, v * 0.56);
    }
    pebbleMesh.setColorAt(i, _scratchColor);
  }
  if (pebbleMesh.instanceColor) {
    pebbleMesh.instanceColor.needsUpdate = true;
  }

  group.add(pebbleMesh);

  // ---------------------------------------------------------------------------
  // Layer 2: Bioluminescent Forest Spores & Golden Pollen (GPU Points, 1200..2600)
  // ---------------------------------------------------------------------------
  const initialPixelRatio = Math.min(ctx.renderer.getPixelRatio() || 1.0, 2.0);
  const sporeGeometry = createSporeGeometry(rand);
  const sporeUniforms = {
    uTime: { value: 0.0 },
    uRawTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uPixelRatio: { value: initialPixelRatio },
    uLocalPointer: { value: new THREE.Vector3(0, -100, 0) },
    uPointerStrength: { value: 0.0 },
  };

  const sporeMaterial = new THREE.ShaderMaterial({
    vertexShader: SPORE_VERTEX_SHADER,
    fragmentShader: SPORE_FRAGMENT_SHADER,
    uniforms: sporeUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const sporePoints = new THREE.Points(sporeGeometry, sporeMaterial);
  sporePoints.name = 'earth-forest-spores';
  sporePoints.renderOrder = 14;
  group.add(sporePoints);

  // ---------------------------------------------------------------------------
  // Layer 3: Cascading Mineral Sand Trickles (GPU Points, 600..1400)
  // ---------------------------------------------------------------------------
  const sandGeometry = createSandGeometry(rand);
  const sandUniforms = {
    uTime: { value: 0.0 },
    uRawTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uPixelRatio: { value: initialPixelRatio },
    uLocalPointer: { value: new THREE.Vector3(0, -100, 0) },
    uPointerStrength: { value: 0.0 },
  };

  const sandMaterial = new THREE.ShaderMaterial({
    vertexShader: SAND_VERTEX_SHADER,
    fragmentShader: SAND_FRAGMENT_SHADER,
    uniforms: sandUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });

  const sandPoints = new THREE.Points(sandGeometry, sandMaterial);
  sandPoints.name = 'earth-falling-sand';
  sandPoints.renderOrder = 13;
  group.add(sandPoints);

  // ---------------------------------------------------------------------------
  // State & Quality Scaling
  // ---------------------------------------------------------------------------
  let currentQuality: QualityTier = ctx.quality;
  let activePebbleCount = QUALITY_COUNTS[currentQuality].pebbles;
  let pebbleClock = 0.0;
  let sporeClock = 0.0;
  let sandClock = 0.0;
  let disposed = false;

  function applyQuality(quality: QualityTier): void {
    currentQuality = quality;
    const counts = QUALITY_COUNTS[quality];
    activePebbleCount = counts.pebbles;
    pebbleMesh.count = counts.pebbles;
    sporeGeometry.setDrawRange(0, counts.spores);
    sandGeometry.setDrawRange(0, counts.sand);
  }

  function updatePebbleInstances(
    count: number,
    clock: number,
    rawTime: number,
    surge: number,
    ptrActive: boolean,
    ptrStrength: number,
  ): void {
    const surgeLift = surge * 0.28;
    const surgeExpand = surge * 0.14;
    const tremorAmp = surge * 0.025;

    for (let i = 0; i < count; i++) {
      const theta = pebbleData.baseAngle[i] + clock * pebbleData.orbitSpeed[i];
      const rad = Math.min(3.3, pebbleData.radius[i] + surgeExpand);

      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      let x = cosT * rad;
      let z = sinT * rad;

      const yTilt = x * Math.sin(pebbleData.tiltZ[i]) + z * Math.sin(pebbleData.tiltX[i]);
      const bob = Math.sin(clock * pebbleData.bobFreq[i] + pebbleData.phase[i]) * pebbleData.bobAmp[i];
      const tremor =
        tremorAmp > 0.0001
          ? Math.sin(rawTime * 19.0 + pebbleData.phase[i] * 7.0) * tremorAmp
          : 0.0;

      let y = THREE.MathUtils.clamp(
        pebbleData.baseY[i] + yTilt + bob + surgeLift + tremor,
        1.6,
        4.8,
      );

      // Interactive pointer kinetic wake
      if (ptrActive && ptrStrength > 0.01) {
        const dx = x - _scratchLocalPointer.x;
        const dy = y - _scratchLocalPointer.y;
        const dz = z - _scratchLocalPointer.z;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq < 3.24) {
          const dist = Math.sqrt(Math.max(distSq, 0.0001));
          const influence = (1.0 - dist / 1.8) * ptrStrength;
          const invDist = 1.0 / dist;
          const nx = dx * invDist;
          const ny = dy * invDist;
          const nz = dz * invDist;
          x += (nx * 0.28 - nz * 0.22) * influence;
          y = THREE.MathUtils.clamp(y + (ny * 0.22 + 0.18) * influence, 1.6, 4.8);
          z += (nz * 0.28 + nx * 0.22) * influence;
          const postRSq = x * x + z * z;
          if (postRSq < 2.1904) {
            const postR = Math.sqrt(Math.max(postRSq, 0.0001));
            const clampScale = 1.48 / postR;
            x *= clampScale;
            z *= clampScale;
          } else if (postRSq > 11.9025) {
            const postR = Math.sqrt(postRSq);
            const clampScale = 3.45 / postR;
            x *= clampScale;
            z *= clampScale;
          }
        }
      }

      _scratchPos.set(x, y, z);
      _scratchEuler.set(
        pebbleData.rotPhaseX[i] + clock * pebbleData.spinX[i],
        pebbleData.rotPhaseY[i] + clock * pebbleData.spinY[i],
        pebbleData.rotPhaseZ[i] + clock * pebbleData.spinZ[i],
      );
      _scratchQuat.setFromEuler(_scratchEuler);
      _scratchScale.set(
        pebbleData.scaleX[i],
        pebbleData.scaleY[i],
        pebbleData.scaleZ[i],
      );

      _scratchMatrix.compose(_scratchPos, _scratchQuat, _scratchScale);
      pebbleMesh.setMatrixAt(i, _scratchMatrix);
    }

    pebbleMesh.instanceMatrix.needsUpdate = true;
  }

  // Populate all max pebble transforms once so switching tiers upward never reveals uninitialized instances
  updatePebbleInstances(MAX_PEBBLES, 0.0, 0.0, 0.0, false, 0.0);
  applyQuality(currentQuality);

  function setQuality(quality: QualityTier): void {
    if (disposed || quality === currentQuality) {
      return;
    }
    applyQuality(quality);
    // Ensure newly enabled instances match current orbital clock immediately
    updatePebbleInstances(activePebbleCount, pebbleClock, sporeUniforms.uRawTime.value, sporeUniforms.uSurge.value, false, 0.0);
  }

  function update(state: ElementUpdateState): void {
    if (disposed) {
      return;
    }

    if (state.quality !== currentQuality) {
      setQuality(state.quality);
    }

    const dt = THREE.MathUtils.clamp(Number.isFinite(state.dt) ? state.dt : 0.0, 0.0, 0.1);
    const intensity = THREE.MathUtils.clamp(
      Number.isFinite(state.intensity) ? state.intensity : 1.0,
      0.0,
      2.0,
    );
    const surge = THREE.MathUtils.clamp(
      Number.isFinite(state.surge) ? state.surge : 0.0,
      0.0,
      1.0,
    );
    const rawTime = Number.isFinite(state.time) ? state.time : 0.0;

    // Monotonically integrated clocks avoid rewind jumps whenever intensity or surge shifts.
    // sandClock matches floatingRocks.ts orbital multiplier so sand curtains stay anchored beneath moving slabs.
    const activeIntensity = Math.max(0.05, intensity);
    pebbleClock += dt * (0.62 + 0.38 * activeIntensity + surge * 0.92);
    sporeClock += dt * (0.65 + 0.35 * activeIntensity + surge * 0.55);
    sandClock += dt * (0.62 + 0.38 * activeIntensity) * (1.0 + surge * 0.58);

    // Transform world pointer into Earth local space (zero allocations)
    const ptrActive = state.pointer.active && state.pointer.strength > 0.01;
    const ptrStrength = ptrActive
      ? THREE.MathUtils.clamp(state.pointer.strength, 0.0, 1.5)
      : 0.0;
    if (ptrActive) {
      _scratchLocalPointer.copy(state.pointer.worldPos).sub(ELEMENT_ANCHORS.earth);
    }

    const dpr = Math.min(ctx.renderer.getPixelRatio() || 1.0, 2.0);

    // 1. Update Orbiting Micro-Pebble & Rock Shard Belt
    updatePebbleInstances(
      activePebbleCount,
      pebbleClock,
      rawTime,
      surge,
      ptrActive,
      ptrStrength,
    );
    pebbleMaterial.emissiveIntensity = 0.12 + surge * 0.18;

    // 2. Update Bioluminescent Forest Spores & Golden Pollen GPU uniforms
    sporeUniforms.uTime.value = sporeClock;
    sporeUniforms.uRawTime.value = rawTime;
    sporeUniforms.uIntensity.value = intensity;
    sporeUniforms.uSurge.value = surge;
    sporeUniforms.uPixelRatio.value = dpr;
    sporeUniforms.uPointerStrength.value = ptrStrength;
    if (ptrActive) {
      sporeUniforms.uLocalPointer.value.copy(_scratchLocalPointer);
    }

    // 3. Update Cascading Mineral Sand Trickles GPU uniforms
    sandUniforms.uTime.value = sandClock;
    sandUniforms.uRawTime.value = rawTime;
    sandUniforms.uIntensity.value = intensity;
    sandUniforms.uSurge.value = surge;
    sandUniforms.uPixelRatio.value = dpr;
    sandUniforms.uPointerStrength.value = ptrStrength;
    if (ptrActive) {
      sandUniforms.uLocalPointer.value.copy(_scratchLocalPointer);
    }
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;

    pebbleGeometry.dispose();
    pebbleMaterial.dispose();
    pebbleMesh.dispose();

    sporeGeometry.dispose();
    sporeMaterial.dispose();

    sandGeometry.dispose();
    sandMaterial.dispose();

    group.clear();
  }

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
