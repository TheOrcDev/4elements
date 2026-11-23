import * as THREE from 'three';
import { ELEMENT_COLORS } from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

interface TierProfile {
  readonly streaks: number;
  readonly motes: number;
  readonly streakDensityScale: number;
  readonly moteDensityScale: number;
}

const MAX_STREAKS = 1400;
const MAX_MOTES = 8600;
const STREAK_SEGMENTS = 8;

const TIER_PROFILES: Record<QualityTier, TierProfile> = {
  balanced: {
    streaks: 600,
    motes: 2900,
    streakDensityScale: 1.08,
    moteDensityScale: 1.08,
  },
  high: {
    streaks: 1000,
    motes: 6000,
    streakDensityScale: 0.96,
    moteDensityScale: 0.94,
  },
  ultra: {
    streaks: 1400,
    motes: 8600,
    streakDensityScale: 0.86,
    moteDensityScale: 0.82,
  },
};

const AIR_MIN_Y = 0.45;
const AIR_MAX_Y = 6.9;
const AIR_HEIGHT = AIR_MAX_Y - AIR_MIN_Y;
const AIR_MIN_R = 0.35;
const AIR_MAX_R = 3.6;
const TAU = Math.PI * 2;

// Shared GLSL ES 1.00 vortex-funnel geometry & pointer aerodynamics
const GLSL_AIR_VORTEX_HELPERS = /* glsl */ `
const float AIR_MIN_Y = 0.45;
const float AIR_MAX_Y = 6.90;
const float AIR_HEIGHT = 6.45;
const float AIR_MIN_R = 0.35;
const float AIR_MAX_R = 3.60;
const float AIR_TAU = 6.28318530718;

float airFunnelRadius(float h, float radialLayer) {
  float hc = clamp(h, 0.0, 1.0);
  // Basal in-draft flares softly near dais, cinches into a tight energetic waist around h=0.15,
  // then opens gracefully in an aerodynamic hyperboloid trumpet into the upper cloud crown.
  float basalCollar = 0.28 * exp(-hc * 11.0);
  float trumpet = 1.92 * pow(max(hc, 0.0001), 1.18);
  float crownFlare = 0.34 * smoothstep(0.66, 1.0, hc);
  float baseR = 0.56 + basalCollar + trumpet + crownFlare;

  // Stratify across inner high-speed eye-wall, primary cyclone wall, and outer zephyr mantle
  float shellScale = mix(0.54, 1.32, pow(max(radialLayer, 0.0001), 0.92));
  float baseSweep = (1.0 - smoothstep(0.0, 0.24, hc)) * radialLayer * 0.42;
  float midBelly = sin(hc * 3.14159265) * radialLayer * radialLayer * 0.46;
  return clamp(baseR * shellScale + baseSweep + midBelly, AIR_MIN_R, AIR_MAX_R);
}

vec3 airPointerDeflect(vec3 p, vec3 localPtr, float ptrStrength, out float excite) {
  excite = 0.0;
  if (ptrStrength <= 0.001) {
    return p;
  }
  vec3 diff = p - localPtr;
  float distSq = dot(diff, diff);
  float infl = ptrStrength * exp(-distSq * 0.38);
  excite = infl;
  if (infl <= 0.0005) {
    return p;
  }
  float invDist = inversesqrt(distSq + 0.08);
  vec3 radialPush = diff * invDist;
  // Counter-clockwise swirling vortex deflection + gentle updraft lift around pointer
  vec3 swirlRaw = vec3(-diff.z, 0.26, diff.x);
  vec3 swirlDir = swirlRaw * inversesqrt(dot(swirlRaw, swirlRaw) + 0.0004);
  vec3 displaced = p + radialPush * (0.78 * infl) + swirlDir * (0.86 * infl);
  displaced.y = clamp(displaced.y, AIR_MIN_Y, AIR_MAX_Y);
  float rad = length(displaced.xz);
  if (rad > AIR_MAX_R) {
    displaced.xz *= (AIR_MAX_R / rad);
  }
  return displaced;
}
`;

const STREAK_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}
${GLSL_AIR_VORTEX_HELPERS}

uniform float uFlowTime;
uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uStretch;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

attribute float aAlong;
attribute float aAcross;
attribute vec2 aCross;
attribute vec2 aFinNormalMix;
attribute vec4 aOrbit;
attribute vec4 aStyle;

varying float vAlong;
varying float vAcross;
varying float vLifeAlpha;
varying float vColorMix;
varying float vHeightNorm;
varying float vExcite;
varying float vPhase;
varying float vViewFacing;

vec3 airStreakPoint(
  float ageEval,
  float cycleIndex,
  vec4 orbit,
  vec4 style,
  out float excite
) {
  float riseRate = orbit.w;
  float radialLayer = orbit.z;
  // Unwrapped height along this streak's single lifecycle prevents wrap-tearing across segments
  float hRaw = -0.04 + 1.08 * (riseRate * ageEval);
  float hc = clamp(hRaw, 0.0, 1.0);
  float yBase = AIR_MIN_Y + hc * AIR_HEIGHT;
  float rBase = airFunnelRadius(hc, radialLayer);

  // Conservation of angular momentum: tighter inner jet spins faster than wide outer zephyrs
  float turns = mix(3.7, 1.95, radialLayer) * AIR_TAU;
  float orbitRate = mix(3.35, 1.55, radialLayer) * style.w;
  float baseCycleAngle = orbit.y + cycleIndex * 2.39996323;
  float theta = baseCycleAngle + turns * hRaw + orbitRate * ageEval;

  // Coherent multi-harmonic wind gusts + gentle 3D simplex turbulence
  float gustWaveA = sin(theta * 2.0 - uFlowTime * 1.55 + hc * 6.2);
  float gustWaveB = cos(theta * 3.0 + uFlowTime * 1.15 - hc * 8.4 + orbit.y);
  float gustAmp = (0.45 + 0.72 * hc) * (0.85 + 0.50 * uSurge);
  float rGust = (0.068 * gustWaveA + 0.044 * gustWaveB) * gustAmp;
  float yGust = 0.095 * sin(theta * 2.0 + hc * 5.2 - uFlowTime * 1.35) * (0.35 + 0.65 * hc);

  float r = clamp(rBase + rGust, AIR_MIN_R, AIR_MAX_R);
  float y = clamp(yBase + yGust, AIR_MIN_Y, AIR_MAX_Y);
  vec3 pos = vec3(cos(theta) * r, y, sin(theta) * r);

  // Subtle organic simplex wind drift, damped softly near the outer radial boundary
  float outerDamp = 1.0 - 0.65 * smoothstep(2.95, 3.55, r);
  float nField = snoise3(pos * 0.42 + vec3(0.0, -uFlowTime * 0.36, uTime * 0.08));
  vec3 radialOut = normalize(vec3(pos.x, 0.0, pos.z) + vec3(0.0001, 0.0, 0.0));
  pos += radialOut * (nField * 0.16 * outerDamp * (0.7 + 0.6 * uSurge));
  pos.y = clamp(pos.y + nField * 0.10 * (0.4 + 0.6 * hc), AIR_MIN_Y, AIR_MAX_Y);

  float radFinal = length(pos.xz);
  if (radFinal > AIR_MAX_R) {
    pos.xz *= (AIR_MAX_R / radFinal);
  } else if (radFinal < AIR_MIN_R && radFinal > 0.0001) {
    pos.xz *= (AIR_MIN_R / radFinal);
  }

  return airPointerDeflect(pos, uLocalPointer, uPointerStrength, excite);
}

void main() {
  float riseRate = aOrbit.w;
  float totalCycles = aOrbit.x + uFlowTime * riseRate;
  float cycleIndex = floor(totalCycles);
  float lifeCenter = fract(totalCycles);
  float ageCenter = lifeCenter / max(riseRate, 0.001);

  float lifeFade = smoothstep(0.0, 0.13, lifeCenter) * (1.0 - smoothstep(0.85, 1.0, lifeCenter));

  // Velocity-stretched trail duration along exact helical pathline
  float streakSpan = aStyle.x * uStretch;
  float tOff = (aAlong - 0.5) * streakSpan;
  float eps = max(streakSpan * 0.065, 0.008);

  float exciteCurr = 0.0;
  float exciteNext = 0.0;
  vec3 posCurr = airStreakPoint(ageCenter + tOff, cycleIndex, aOrbit, aStyle, exciteCurr);
  vec3 posNext = airStreakPoint(ageCenter + tOff + eps, cycleIndex, aOrbit, aStyle, exciteNext);

  vec3 tangentRaw = posNext - posCurr;
  vec3 tangent = tangentRaw * inversesqrt(dot(tangentRaw, tangentRaw) + 0.000001);

  vec3 upRef = (abs(tangent.y) < 0.92) ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 binormal = normalize(cross(tangent, upRef));
  vec3 normalDir = normalize(cross(binormal, tangent));

  // Aerodynamic tapered needle profile: razor tail -> sleek body -> crisp leading tip
  float uClamped = clamp(aAlong, 0.0, 1.0);
  float sinProfile = sin(uClamped * 3.14159265);
  float endCap = smoothstep(0.0, 0.04, uClamped) * (1.0 - smoothstep(0.96, 1.0, uClamped));
  float widthProfile = pow(max(sinProfile, 0.0001), 0.72) * endCap * (0.48 + 0.52 * smoothstep(0.0, 0.78, uClamped));
  float widthBoost = 1.0 + 0.24 * uSurge + 0.28 * exciteCurr + 0.08 * clamp(uIntensity - 1.0, -0.4, 0.8);
  float halfWidth = aStyle.y * widthProfile * widthBoost;

  vec3 localPos = posCurr + (normalDir * aCross.x + binormal * aCross.y) * halfWidth;

  vec4 mvPosition = modelViewMatrix * vec4(localPos, 1.0);
  vec3 finNormalLocal = normalDir * aFinNormalMix.x + binormal * aFinNormalMix.y;
  vec3 fnvRaw = normalMatrix * finNormalLocal;
  vec3 finNormalView = fnvRaw * inversesqrt(dot(fnvRaw, fnvRaw) + 0.000001);
  vec3 viewDir = normalize(-mvPosition.xyz + vec3(0.0, 0.0, 0.0001));

  float coreGuard = 0.72 + 0.28 * smoothstep(0.55, 1.55, length(posCurr.xz));

  vAlong = aAlong;
  vAcross = aAcross;
  vLifeAlpha = lifeFade * coreGuard;
  vColorMix = aStyle.z;
  vHeightNorm = clamp((posCurr.y - AIR_MIN_Y) / AIR_HEIGHT, 0.0, 1.0);
  vExcite = exciteCurr;
  vPhase = aOrbit.x * AIR_TAU + aOrbit.y;
  vViewFacing = abs(dot(finNormalView, viewDir));

  gl_Position = projectionMatrix * mvPosition;
}
`;

const STREAK_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uDensityScale;
uniform vec3 uColorPearl;
uniform vec3 uColorCyan;
uniform vec3 uColorViolet;

varying float vAlong;
varying float vAcross;
varying float vLifeAlpha;
varying float vColorMix;
varying float vHeightNorm;
varying float vExcite;
varying float vPhase;
varying float vViewFacing;

void main() {
  // Silky Gaussian cross-section keeps needles ultra-crisp without harsh edges
  float crossCore = exp(-vAcross * vAcross * 5.2);

  // Tapered slipstream tail accelerating into a bright leading wind-spear tip
  float uClamped = clamp(vAlong, 0.0, 1.0);
  float tailFade = pow(max(uClamped, 0.0001), 1.48) * smoothstep(0.0, 0.06, uClamped);
  float headFade = 1.0 - smoothstep(0.84, 1.0, uClamped);
  float headDiff = (uClamped - 0.82) * 5.4;
  float headSpark = exp(-(headDiff * headDiff));

  // Delicate laminar airflow grain flowing backward along the streak
  float grain = 0.84 + 0.16 * snoise2(vec2(vAlong * 5.5 - uTime * 3.8, vPhase * 3.7));

  // Pearl-silver -> rich ice-cyan -> pale ionized lavender palette
  vec3 col = mix(uColorPearl, uColorCyan, smoothstep(0.08, 0.54, vColorMix));
  float violetAmt = smoothstep(0.56, 0.94, vColorMix) * (0.48 + 0.40 * vHeightNorm + 0.32 * uSurge);
  col = mix(col, uColorViolet, clamp(violetAmt, 0.0, 0.88));
  col = mix(col, uColorPearl * 1.02, clamp(headSpark * 0.38 + vExcite * 0.35, 0.0, 0.65));

  // Squared view-facing across orthogonal fins sums to constant energy around the streak axis
  float finWeight = vViewFacing * vViewFacing + 0.08;
  float intenGain = smoothstep(0.0, 0.12, uIntensity) * (0.34 + 0.66 * clamp(uIntensity, 0.0, 1.8));

  float alpha = crossCore * tailFade * headFade * vLifeAlpha * grain * finWeight
    * uDensityScale * (0.25 + 0.16 * headSpark)
    * (1.0 + 0.24 * uSurge + 0.28 * vExcite) * intenGain;

  if (alpha < 0.002) discard;

  vec3 hdrCol = min(
    col * (0.78 + 0.34 * headSpark + 0.22 * uSurge + 0.22 * vExcite),
    vec3(0.92, 1.04, 1.15)
  );
  gl_FragColor = vec4(hdrCol, clamp(alpha, 0.0, 0.62));
}
`;

const MOTE_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}
${GLSL_AIR_VORTEX_HELPERS}

uniform float uFlowTime;
uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uPointScale;
uniform float uPixelRatio;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

attribute vec4 aOrbit;
attribute vec4 aStyle;

varying float vAlpha;
varying float vColorMix;
varying float vHeightNorm;
varying float vIonized;
varying float vTwinkle;
varying float vExcite;

void main() {
  float h = fract(aOrbit.x + uFlowTime * aOrbit.w);
  float lifeFade = smoothstep(0.0, 0.10, h) * (1.0 - smoothstep(0.86, 1.0, h));

  float radialLayer = aOrbit.z;
  float rBase = airFunnelRadius(h, radialLayer);

  // Coherent swirling cyclone streamline orbit
  float turns = mix(3.4, 1.85, radialLayer) * AIR_TAU;
  float orbitRate = mix(2.95, 1.35, radialLayer);
  float theta = aOrbit.y + turns * h + uFlowTime * orbitRate;

  vec3 pos = vec3(
    cos(theta) * rBase,
    AIR_MIN_Y + h * AIR_HEIGHT,
    sin(theta) * rBase
  );

  // Divergence-free 3D curl-noise wind gusts rising with the updraft
  vec3 curlCoord = pos * 0.48 + vec3(
    sin(uTime * 0.18) * 0.35,
    -uFlowTime * 0.44,
    cos(uTime * 0.15) * 0.35
  );
  vec3 curlVel = curlNoise3(curlCoord);
  float outerSoft = 1.0 - 0.58 * smoothstep(2.90, 3.55, rBase);
  float gustAmp = aStyle.z * (0.24 + 0.38 * h) * (0.78 + 0.32 * uIntensity + 0.64 * uSurge);
  pos.xz += curlVel.xz * (gustAmp * outerSoft);
  pos.y += curlVel.y * (gustAmp * 0.72);

  // Preserve open eye and clean vertical/radial cyclone envelope
  pos.y = clamp(pos.y, AIR_MIN_Y, AIR_MAX_Y);
  float radDist = length(pos.xz);
  if (radDist > AIR_MAX_R) {
    pos.xz *= (AIR_MAX_R / radDist);
  } else if (radDist < AIR_MIN_R && radDist > 0.0001) {
    pos.xz *= (AIR_MIN_R / radDist);
  }

  // Interactive pointer parting, vortex swirling, and ionization boost
  float excite = 0.0;
  pos = airPointerDeflect(pos, uLocalPointer, uPointerStrength, excite);

  // Crystalline sparkle & scintillation (top ~24% are radiant ionized star-motes)
  float ionized = smoothstep(0.70, 0.96, fract(aStyle.w * 7.13));
  float twFreq = mix(2.2, 6.4, ionized) + uSurge * 3.2;
  float twWave = 0.5 + 0.5 * sin(uTime * twFreq + aStyle.w * AIR_TAU);
  float twinkle = mix(0.62 + 0.38 * twWave, 0.32 + 0.68 * pow(max(twWave, 0.0001), 2.2), ionized);

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  float depth = max(-mvPosition.z, 0.5);
  float sizeBoost = 1.0 + 0.18 * uSurge + 0.28 * excite + 0.16 * ionized * twWave;
  float pxSize = aStyle.x * sizeBoost * uPointScale / depth;

  gl_PointSize = clamp(pxSize, 1.4 * uPixelRatio, 28.0 * uPixelRatio);
  gl_Position = projectionMatrix * mvPosition;

  float coreGuard = 0.70 + 0.30 * smoothstep(0.55, 1.55, radDist);
  vAlpha = lifeFade * coreGuard;
  vColorMix = aStyle.y;
  vHeightNorm = h;
  vIonized = ionized;
  vTwinkle = twinkle;
  vExcite = excite;
}
`;

const MOTE_FRAGMENT_SHADER = /* glsl */ `
uniform float uIntensity;
uniform float uSurge;
uniform float uDensityScale;
uniform vec3 uColorPearl;
uniform vec3 uColorCyan;
uniform vec3 uColorViolet;

varying float vAlpha;
varying float vColorMix;
varying float vHeightNorm;
varying float vIonized;
varying float vTwinkle;
varying float vExcite;

void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(uv, uv);
  if (r2 > 1.0) discard;

  float r = sqrt(max(r2, 0.0));
  float edgeFade = 1.0 - smoothstep(0.64, 1.0, r);
  float softHalo = exp(-r2 * 5.6) * edgeFade;
  float hotCore = exp(-r2 * 16.5);

  // Delicate 4-point crystalline glint for ionized motes and storm surge
  float ax = abs(uv.x);
  float ay = abs(uv.y);
  float starCross = (
    exp(-ax * 12.0) * exp(-ay * 3.0) +
    exp(-ay * 12.0) * exp(-ax * 3.0)
  ) * edgeFade;
  float shape = softHalo + hotCore * 0.62 + starCross * (0.26 * vIonized + 0.14 * uSurge);

  // Pearl-silver, rich ice-cyan, and pale lavender air dust palette
  vec3 col = mix(uColorPearl, uColorCyan, smoothstep(0.10, 0.54, vColorMix));
  float lavenderAmt = smoothstep(0.58, 0.94, vColorMix) * (0.55 + 0.34 * vHeightNorm + 0.28 * uSurge);
  col = mix(col, uColorViolet, clamp(lavenderAmt, 0.0, 0.90));
  col = mix(col, uColorPearl * 1.04, clamp(hotCore * 0.38 + vExcite * 0.32, 0.0, 0.65));

  float intenGain = smoothstep(0.0, 0.12, uIntensity) * (0.30 + 0.70 * clamp(uIntensity, 0.0, 1.8));
  float alpha = shape * vAlpha * vTwinkle * uDensityScale
    * mix(0.145, 0.28, vIonized)
    * (1.0 + 0.26 * uSurge + 0.30 * vExcite) * intenGain;

  if (alpha < 0.002) discard;

  vec3 hdrCol = min(
    col * (0.80 + 0.28 * hotCore + 0.30 * vIonized * vTwinkle + 0.22 * uSurge + 0.20 * vExcite),
    vec3(0.95, 1.08, 1.20)
  );
  gl_FragColor = vec4(hdrCol, clamp(alpha, 0.0, 0.62));
}
`;

/** Deterministic quasi-random fraction so any quality-tier prefix [0..N) covers the cyclone uniformly. */
function fract(x: number): number {
  return x - Math.floor(x);
}

function hash1(n: number): number {
  return fract(Math.sin(n * 127.1 + 311.7) * 43758.5453123);
}

function evalFunnelRadiusCpu(h: number, radialLayer: number): number {
  const hc = Math.min(Math.max(h, 0), 1);
  const basalCollar = 0.28 * Math.exp(-hc * 11.0);
  const trumpet = 1.92 * Math.pow(hc, 1.18);
  const crownFlare =
    hc <= 0.66
      ? 0
      : hc >= 1.0
        ? 0.34
        : 0.34 * (() => {
            const t = (hc - 0.66) / 0.34;
            return t * t * (3 - 2 * t);
          })();
  const baseR = 0.56 + basalCollar + trumpet + crownFlare;
  const shellScale = 0.54 + (1.32 - 0.54) * Math.pow(radialLayer, 0.92);
  const baseSweepT = Math.min(Math.max(hc / 0.24, 0), 1);
  const baseSweep = (1 - baseSweepT * baseSweepT * (3 - 2 * baseSweepT)) * radialLayer * 0.42;
  const midBelly = Math.sin(hc * Math.PI) * radialLayer * radialLayer * 0.46;
  return Math.min(Math.max(baseR * shellScale + baseSweep + midBelly, AIR_MIN_R), AIR_MAX_R);
}

function createCrossedStreakGeometry(): THREE.BufferGeometry {
  const rings = STREAK_SEGMENTS + 1;
  const vertsPerFin = rings * 2;
  const totalVerts = vertsPerFin * 2;
  const indicesPerFin = STREAK_SEGMENTS * 6;
  const totalIndices = indicesPerFin * 2;

  const positions = new Float32Array(totalVerts * 3);
  const along = new Float32Array(totalVerts);
  const across = new Float32Array(totalVerts);
  const cross = new Float32Array(totalVerts * 2);
  const finNormalMix = new Float32Array(totalVerts * 2);
  const indices = new Uint16Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;

  for (let fin = 0; fin < 2; fin++) {
    const finStartVertex = vOffset;
    const crossAxisX = fin === 0 ? 1 : 0;
    const crossAxisY = fin === 0 ? 0 : 1;
    // Fin 0 spans normalDir -> geometric normal is binormal (0, 1)
    // Fin 1 spans binormal -> geometric normal is normalDir (1, 0)
    const normalMixX = fin === 0 ? 0 : 1;
    const normalMixY = fin === 0 ? 1 : 0;

    for (let s = 0; s < rings; s++) {
      const u = s / STREAK_SEGMENTS;
      const zNominal = u - 0.5;

      for (let side = 0; side < 2; side++) {
        const sign = side === 0 ? -1 : 1;
        const pIdx = vOffset * 3;
        positions[pIdx] = crossAxisX * sign * 0.02;
        positions[pIdx + 1] = crossAxisY * sign * 0.02;
        positions[pIdx + 2] = zNominal;

        along[vOffset] = u;
        across[vOffset] = sign;

        const cIdx = vOffset * 2;
        cross[cIdx] = crossAxisX * sign;
        cross[cIdx + 1] = crossAxisY * sign;

        finNormalMix[cIdx] = normalMixX;
        finNormalMix[cIdx + 1] = normalMixY;

        vOffset++;
      }
    }

    for (let s = 0; s < STREAK_SEGMENTS; s++) {
      const row0 = finStartVertex + s * 2;
      const row1 = row0 + 2;
      indices[iOffset++] = row0;
      indices[iOffset++] = row1;
      indices[iOffset++] = row0 + 1;
      indices[iOffset++] = row0 + 1;
      indices[iOffset++] = row1;
      indices[iOffset++] = row1 + 1;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aAlong', new THREE.BufferAttribute(along, 1));
  geometry.setAttribute('aAcross', new THREE.BufferAttribute(across, 1));
  geometry.setAttribute('aCross', new THREE.BufferAttribute(cross, 2));
  geometry.setAttribute('aFinNormalMix', new THREE.BufferAttribute(finNormalMix, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));

  // Stratified quasi-random per-instance parameters across [0..MAX_STREAKS)
  const orbitData = new Float32Array(MAX_STREAKS * 4);
  const styleData = new Float32Array(MAX_STREAKS * 4);

  for (let i = 0; i < MAX_STREAKS; i++) {
    const idx = i + 1;
    const q0 = fract(idx * 0.7548776662466927);
    const q1 = fract(idx * 0.5698402909980532);
    const q2 = fract(idx * 0.4301597090019468);
    const rA = hash1(idx * 1.13);
    const rB = hash1(idx * 2.71);
    const rC = hash1(idx * 4.37);

    const oIdx = i * 4;
    // phase [0..1], baseAngle [0..TAU], radialLayer [0..1], riseRate [0.13..0.28]
    orbitData[oIdx] = q0;
    orbitData[oIdx + 1] = q1 * TAU;
    orbitData[oIdx + 2] = q2;
    orbitData[oIdx + 3] = 0.13 + rA * 0.15;

    const sIdx = i * 4;
    // streakDuration [0.16..0.34s], halfWidth [0.011..0.025m], colorMix [0..1], orbitBoost [0.85..1.42]
    styleData[sIdx] = 0.16 + rB * 0.18;
    styleData[sIdx + 1] = 0.011 + Math.pow(rC, 1.4) * 0.014;
    styleData[sIdx + 2] = fract(q2 * 1.37 + rA * 0.41);
    styleData[sIdx + 3] = 0.85 + hash1(idx * 6.19) * 0.57;
  }

  geometry.setAttribute('aOrbit', new THREE.InstancedBufferAttribute(orbitData, 4));
  geometry.setAttribute('aStyle', new THREE.InstancedBufferAttribute(styleData, 4));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.65, 0), 4.9);

  return geometry;
}

function createMoteGeometry(): THREE.BufferGeometry {
  const positions = new Float32Array(MAX_MOTES * 3);
  const orbitData = new Float32Array(MAX_MOTES * 4);
  const styleData = new Float32Array(MAX_MOTES * 4);

  for (let i = 0; i < MAX_MOTES; i++) {
    const idx = i + 1;
    const q0 = fract(idx * 0.7548776662466927 + 0.17);
    const q1 = fract(idx * 0.5698402909980532 + 0.31);
    const q2 = fract(idx * 0.4301597090019468 + 0.53);
    const rA = hash1(idx * 1.91 + 11.3);
    const rB = hash1(idx * 3.47 + 27.9);
    const rC = hash1(idx * 5.23 + 43.1);
    const rD = hash1(idx * 7.61 + 59.7);

    const baseH = q0;
    const baseAngle = q1 * TAU;
    const radialLayer = q2;
    const riseSpeed = 0.075 + rA * 0.145;

    const rInit = evalFunnelRadiusCpu(baseH, radialLayer);
    const pIdx = i * 3;
    positions[pIdx] = Math.cos(baseAngle) * rInit;
    positions[pIdx + 1] = AIR_MIN_Y + baseH * AIR_HEIGHT;
    positions[pIdx + 2] = Math.sin(baseAngle) * rInit;

    const oIdx = i * 4;
    orbitData[oIdx] = baseH;
    orbitData[oIdx + 1] = baseAngle;
    orbitData[oIdx + 2] = radialLayer;
    orbitData[oIdx + 3] = riseSpeed;

    // Mix of fine delicate wind-dust motes and rarer larger sparkling ionized star-motes
    const isBrightStar = fract(rD * 7.13) > 0.72;
    const sizeWorld = isBrightStar
      ? 0.088 + Math.pow(rB, 1.3) * 0.062
      : 0.042 + Math.pow(rB, 1.5) * 0.040;

    const sIdx = i * 4;
    styleData[sIdx] = sizeWorld;
    styleData[sIdx + 1] = fract(q2 * 1.19 + rC * 0.52);
    styleData[sIdx + 2] = 0.24 + rC * 0.52;
    styleData[sIdx + 3] = rD;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aOrbit', new THREE.BufferAttribute(orbitData, 4));
  geometry.setAttribute('aStyle', new THREE.BufferAttribute(styleData, 4));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.65, 0), 4.9);

  return geometry;
}

export function createAirStreamlines(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'air-streamlines';

  // Convert sRGB palette hex values cleanly into linear HDR working space,
  // slightly deepening sky-cyan & silver-pearl saturation so additive streaks resist ACES whiteout
  const colorPearl = new THREE.Color(ELEMENT_COLORS.air.pearl).lerp(
    new THREE.Color('#c2e4ff'),
    0.34
  );
  const colorCyan = new THREE.Color(ELEMENT_COLORS.air.primary).lerp(
    new THREE.Color('#42ccff'),
    0.48
  );
  const colorViolet = new THREE.Color(ELEMENT_COLORS.air.violet);

  const initialProfile = TIER_PROFILES[ctx.quality];

  // 1. High-Velocity Aero-Streaks (InstancedMesh of curved crossed-fin needles)
  const streakGeometry = createCrossedStreakGeometry();
  const streakUniforms = {
    uFlowTime: { value: 0 },
    uTime: { value: 0 },
    uIntensity: { value: 1 },
    uSurge: { value: 0 },
    uStretch: { value: 1 },
    uDensityScale: { value: initialProfile.streakDensityScale },
    uLocalPointer: { value: new THREE.Vector3(0, 3.2, 0) },
    uPointerStrength: { value: 0 },
    uColorPearl: { value: colorPearl.clone() },
    uColorCyan: { value: colorCyan.clone() },
    uColorViolet: { value: colorViolet.clone() },
  };

  const streakMaterial = new THREE.ShaderMaterial({
    vertexShader: STREAK_VERTEX_SHADER,
    fragmentShader: STREAK_FRAGMENT_SHADER,
    uniforms: streakUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const streakMesh = new THREE.InstancedMesh(streakGeometry, streakMaterial, MAX_STREAKS);
  streakMesh.name = 'air-aero-streaks';
  streakMesh.renderOrder = 12;
  streakMesh.castShadow = false;
  streakMesh.receiveShadow = false;

  const identityMatrix = new THREE.Matrix4();
  for (let i = 0; i < MAX_STREAKS; i++) {
    streakMesh.setMatrixAt(i, identityMatrix);
  }
  streakMesh.instanceMatrix.needsUpdate = true;
  streakMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.65, 0), 4.9);
  streakMesh.count = initialProfile.streaks;

  // 2. Luminous Curl-Noise Wind Dust & Ionized Motes (GPU Points)
  const moteGeometry = createMoteGeometry();
  moteGeometry.setDrawRange(0, initialProfile.motes);

  const drawingBufferSize = new THREE.Vector2();
  ctx.renderer.getDrawingBufferSize(drawingBufferSize);
  const initialHeight = drawingBufferSize.y > 0 ? drawingBufferSize.y : 900;
  const initialPixelRatio = ctx.renderer.getPixelRatio() || 1;

  const moteUniforms = {
    uFlowTime: { value: 0 },
    uTime: { value: 0 },
    uIntensity: { value: 1 },
    uSurge: { value: 0 },
    uPointScale: { value: (initialHeight * 0.5) / 0.4663 },
    uPixelRatio: { value: initialPixelRatio },
    uDensityScale: { value: initialProfile.moteDensityScale },
    uLocalPointer: { value: new THREE.Vector3(0, 3.2, 0) },
    uPointerStrength: { value: 0 },
    uColorPearl: { value: colorPearl.clone() },
    uColorCyan: { value: colorCyan.clone() },
    uColorViolet: { value: colorViolet.clone() },
  };

  const moteMaterial = new THREE.ShaderMaterial({
    vertexShader: MOTE_VERTEX_SHADER,
    fragmentShader: MOTE_FRAGMENT_SHADER,
    uniforms: moteUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const motePoints = new THREE.Points(moteGeometry, moteMaterial);
  motePoints.name = 'air-curl-motes';
  motePoints.renderOrder = 12;
  motePoints.castShadow = false;
  motePoints.receiveShadow = false;

  group.add(streakMesh);
  group.add(motePoints);

  // Scratch objects reused every frame (zero per-frame allocations)
  const invWorldMatrix = new THREE.Matrix4();
  const localPointerScratch = new THREE.Vector3();

  let activeQuality: QualityTier = ctx.quality;
  let flowTime = 0;
  let smoothedPointerStrength = 0;
  let disposed = false;

  const setQuality = (quality: QualityTier): void => {
    if (disposed) return;
    activeQuality = quality;
    const profile = TIER_PROFILES[quality];
    streakMesh.count = profile.streaks;
    moteGeometry.setDrawRange(0, profile.motes);
    streakUniforms.uDensityScale.value = profile.streakDensityScale;
    moteUniforms.uDensityScale.value = profile.moteDensityScale;
  };

  const update = (state: ElementUpdateState): void => {
    if (disposed) return;

    if (state.quality !== activeQuality) {
      setQuality(state.quality);
    }

    const dt = Math.min(Math.max(state.dt, 0), 0.05);
    const intensity = Math.max(0, state.intensity);
    const surge = Math.max(0, state.surge);

    // Monotonic phase integration prevents any backwards jump when intensity or surge ramps
    const speedMult = 0.58 + 0.52 * intensity + 1.55 * surge;
    flowTime += dt * speedMult;

    const stretchFactor = 0.88 + 0.16 * Math.min(intensity, 1.8) + 0.58 * surge;

    // Transform world pointer into Air's local cyclone space with smooth interaction falloff
    let targetPtrStrength = 0;
    if (state.pointer.active && state.pointer.strength > 0.001) {
      group.updateWorldMatrix(true, false);
      invWorldMatrix.copy(group.matrixWorld).invert();
      localPointerScratch.copy(state.pointer.worldPos).applyMatrix4(invWorldMatrix);

      const clampedY = Math.min(Math.max(localPointerScratch.y, 0.5), 6.5);
      const dx = localPointerScratch.x;
      const dy = localPointerScratch.y - clampedY;
      const dz = localPointerScratch.z;
      const distSq = dx * dx + dy * dy + dz * dz;

      if (distSq < 31.36) {
        const atten = Math.max(0, 1 - Math.sqrt(distSq) / 5.6);
        targetPtrStrength = Math.min(state.pointer.strength, 1.5) * atten * (2 - atten);
        streakUniforms.uLocalPointer.value.copy(localPointerScratch);
        moteUniforms.uLocalPointer.value.copy(localPointerScratch);
      }
    }

    const ptrLerp = Math.min(1, dt * 10.0);
    smoothedPointerStrength += (targetPtrStrength - smoothedPointerStrength) * ptrLerp;
    if (smoothedPointerStrength < 0.0005 && targetPtrStrength === 0) {
      smoothedPointerStrength = 0;
    }

    // Update drawing-buffer perspective scale for resolution-independent point sizing
    ctx.renderer.getDrawingBufferSize(drawingBufferSize);
    const bufHeight = drawingBufferSize.y > 0 ? drawingBufferSize.y : 900;
    const pixelRatio = ctx.renderer.getPixelRatio() || 1;

    streakUniforms.uFlowTime.value = flowTime;
    streakUniforms.uTime.value = state.time;
    streakUniforms.uIntensity.value = intensity;
    streakUniforms.uSurge.value = surge;
    streakUniforms.uStretch.value = stretchFactor;
    streakUniforms.uPointerStrength.value = smoothedPointerStrength;

    moteUniforms.uFlowTime.value = flowTime;
    moteUniforms.uTime.value = state.time;
    moteUniforms.uIntensity.value = intensity;
    moteUniforms.uSurge.value = surge;
    moteUniforms.uPointScale.value = (bufHeight * 0.5) / 0.4663;
    moteUniforms.uPixelRatio.value = pixelRatio;
    moteUniforms.uPointerStrength.value = smoothedPointerStrength;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    streakMesh.dispose();
    streakGeometry.dispose();
    streakMaterial.dispose();
    moteGeometry.dispose();
    moteMaterial.dispose();
    group.clear();
  };

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
