import * as THREE from 'three';
import { ELEMENT_COLORS } from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

interface RibbonDescriptor {
  readonly baseAngle: number;
  readonly radiusScale: number;
  readonly ySpan: number;
  readonly speed: number;
  readonly baseWidth: number;
  readonly turns: number;
  readonly travelMode: 0 | 1;
  readonly seed: number;
  readonly hOffset: number;
  readonly bankAngle: number;
  readonly armSign: 1 | -1;
  readonly hueShift: number;
}

const LENGTH_SEGMENTS = 96;
const WIDTH_SEGMENTS = 4;
const VERTS_PER_RIBBON = (LENGTH_SEGMENTS + 1) * (WIDTH_SEGMENTS + 1);
const INDICES_PER_RIBBON = LENGTH_SEGMENTS * WIDTH_SEGMENTS * 6;

const Y_MIN = 0.5;
const Y_HEIGHT = 6.1; // Ascends gracefully from y = 0.5 up to y = 6.6

const PI = Math.PI;
const TWO_PI = Math.PI * 2.0;

// Outer silky silver-pearl & opal-mist streams (NormalBlending, 7 double-helix pairs = 14 ribbons)
const OUTER_RIBBONS: readonly RibbonDescriptor[] = [
  // Pair 1: Grand Primary Double-Helix Hero Ribbons
  {
    baseAngle: 0.0,
    radiusScale: 1.0,
    ySpan: 0.92,
    speed: 0.86,
    baseWidth: 0.27,
    turns: 1.55,
    travelMode: 0,
    seed: 11.3,
    hOffset: 0.02,
    bankAngle: 0.32,
    armSign: 1,
    hueShift: 0.08,
  },
  {
    baseAngle: PI,
    radiusScale: 1.02,
    ySpan: 0.9,
    speed: 0.84,
    baseWidth: 0.26,
    turns: 1.58,
    travelMode: 0,
    seed: 23.7,
    hOffset: 0.04,
    bankAngle: -0.3,
    armSign: -1,
    hueShift: 0.58,
  },

  // Pair 2: Counter-Phased Braided Sweeping Ribbons
  {
    baseAngle: PI * 0.48,
    radiusScale: 0.93,
    ySpan: 0.84,
    speed: 0.94,
    baseWidth: 0.23,
    turns: 1.7,
    travelMode: 0,
    seed: 37.1,
    hOffset: 0.08,
    bankAngle: -0.42,
    armSign: 1,
    hueShift: 0.26,
  },
  {
    baseAngle: PI * 1.48,
    radiusScale: 0.95,
    ySpan: 0.82,
    speed: 0.92,
    baseWidth: 0.22,
    turns: 1.66,
    travelMode: 0,
    seed: 49.5,
    hOffset: 0.1,
    bankAngle: 0.4,
    armSign: -1,
    hueShift: 0.76,
  },

  // Pair 3: Ascending Outer Zephyr Gusts (Phase Group 1)
  {
    baseAngle: 0.38,
    radiusScale: 0.98,
    ySpan: 0.52,
    speed: 1.02,
    baseWidth: 0.21,
    turns: 1.45,
    travelMode: 1,
    seed: 61.9,
    hOffset: 0.05,
    bankAngle: 0.25,
    armSign: 1,
    hueShift: 0.16,
  },
  {
    baseAngle: PI + 0.38,
    radiusScale: 1.01,
    ySpan: 0.52,
    speed: 1.0,
    baseWidth: 0.2,
    turns: 1.48,
    travelMode: 1,
    seed: 73.4,
    hOffset: 0.55,
    bankAngle: -0.25,
    armSign: -1,
    hueShift: 0.66,
  },

  // Pair 4: Ascending Outer Zephyr Gusts (Phase Group 2)
  {
    baseAngle: 1.42,
    radiusScale: 0.9,
    ySpan: 0.48,
    speed: 1.08,
    baseWidth: 0.19,
    turns: 1.6,
    travelMode: 1,
    seed: 85.2,
    hOffset: 0.22,
    bankAngle: -0.35,
    armSign: 1,
    hueShift: 0.34,
  },
  {
    baseAngle: PI + 1.42,
    radiusScale: 0.92,
    ySpan: 0.48,
    speed: 1.05,
    baseWidth: 0.19,
    turns: 1.56,
    travelMode: 1,
    seed: 97.6,
    hOffset: 0.72,
    bankAngle: 0.35,
    armSign: -1,
    hueShift: 0.84,
  },

  // Pair 5: Ascending Outer Zephyr Gusts (Phase Group 3, sweeping to r = 3.4 crown)
  {
    baseAngle: 2.35,
    radiusScale: 1.04,
    ySpan: 0.5,
    speed: 0.96,
    baseWidth: 0.22,
    turns: 1.38,
    travelMode: 1,
    seed: 109.8,
    hOffset: 0.38,
    bankAngle: 0.48,
    armSign: 1,
    hueShift: 0.44,
  },
  {
    baseAngle: PI + 2.35,
    radiusScale: 1.03,
    ySpan: 0.5,
    speed: 0.98,
    baseWidth: 0.21,
    turns: 1.42,
    travelMode: 1,
    seed: 121.1,
    hOffset: 0.88,
    bankAngle: -0.46,
    armSign: -1,
    hueShift: 0.94,
  },

  // Pair 6: Lower-Waist Intake Ribbons threading cleanly through gyroscopic rings
  {
    baseAngle: 0.95,
    radiusScale: 0.84,
    ySpan: 0.62,
    speed: 1.12,
    baseWidth: 0.18,
    turns: 1.82,
    travelMode: 0,
    seed: 133.7,
    hOffset: 0.01,
    bankAngle: 0.18,
    armSign: 1,
    hueShift: 0.2,
  },
  {
    baseAngle: PI + 0.95,
    radiusScale: 0.86,
    ySpan: 0.6,
    speed: 1.1,
    baseWidth: 0.17,
    turns: 1.86,
    travelMode: 0,
    seed: 145.3,
    hOffset: 0.02,
    bankAngle: -0.2,
    armSign: -1,
    hueShift: 0.7,
  },

  // Pair 7 (high & ultra): Broad High-Crown Cirrus Wing Ribbons weaving into the cloud halo
  {
    baseAngle: 1.95,
    radiusScale: 1.05,
    ySpan: 0.54,
    speed: 0.78,
    baseWidth: 0.29,
    turns: 1.22,
    travelMode: 0,
    seed: 157.9,
    hOffset: 0.44,
    bankAngle: 0.56,
    armSign: 1,
    hueShift: 0.5,
  },
  {
    baseAngle: PI + 1.95,
    radiusScale: 1.04,
    ySpan: 0.52,
    speed: 0.8,
    baseWidth: 0.28,
    turns: 1.25,
    travelMode: 0,
    seed: 169.2,
    hOffset: 0.46,
    bankAngle: -0.54,
    armSign: -1,
    hueShift: 0.02,
  },
];

// Inner high-speed luminous slipstreams & core energy braids (AdditiveBlending, 7 pairs = 14 ribbons)
const INNER_RIBBONS: readonly RibbonDescriptor[] = [
  // Pair 1: Innermost High-Speed Vortex Core Double-Helix
  {
    baseAngle: 0.25,
    radiusScale: 0.38,
    ySpan: 0.86,
    speed: 1.68,
    baseWidth: 0.11,
    turns: 2.55,
    travelMode: 0,
    seed: 211.4,
    hOffset: 0.01,
    bankAngle: 0.22,
    armSign: 1,
    hueShift: 0.12,
  },
  {
    baseAngle: PI + 0.25,
    radiusScale: 0.41,
    ySpan: 0.84,
    speed: 1.64,
    baseWidth: 0.11,
    turns: 2.62,
    travelMode: 0,
    seed: 223.8,
    hOffset: 0.02,
    bankAngle: -0.22,
    armSign: -1,
    hueShift: 0.62,
  },

  // Pair 2: Secondary High-Speed Core Concentric Braids
  {
    baseAngle: 1.78,
    radiusScale: 0.54,
    ySpan: 0.82,
    speed: 1.48,
    baseWidth: 0.13,
    turns: 2.25,
    travelMode: 0,
    seed: 235.6,
    hOffset: 0.05,
    bankAngle: -0.3,
    armSign: 1,
    hueShift: 0.3,
  },
  {
    baseAngle: PI + 1.78,
    radiusScale: 0.57,
    ySpan: 0.8,
    speed: 1.44,
    baseWidth: 0.12,
    turns: 2.2,
    travelMode: 0,
    seed: 247.1,
    hOffset: 0.07,
    bankAngle: 0.3,
    armSign: -1,
    hueShift: 0.8,
  },

  // Pair 3: Ascending Core Updraft Bolts racing through the eye of the storm
  {
    baseAngle: 0.88,
    radiusScale: 0.46,
    ySpan: 0.46,
    speed: 1.78,
    baseWidth: 0.1,
    turns: 2.4,
    travelMode: 1,
    seed: 259.5,
    hOffset: 0.0,
    bankAngle: 0.18,
    armSign: 1,
    hueShift: 0.42,
  },
  {
    baseAngle: PI + 0.88,
    radiusScale: 0.49,
    ySpan: 0.46,
    speed: 1.74,
    baseWidth: 0.1,
    turns: 2.35,
    travelMode: 1,
    seed: 271.3,
    hOffset: 0.5,
    bankAngle: -0.18,
    armSign: -1,
    hueShift: 0.92,
  },

  // Pair 4: Mid-Funnel Luminous Slipstream Ribbons interlacing with Outer Hero Pair
  {
    baseAngle: 0.12,
    radiusScale: 0.78,
    ySpan: 0.86,
    speed: 1.22,
    baseWidth: 0.14,
    turns: 1.72,
    travelMode: 0,
    seed: 283.9,
    hOffset: 0.06,
    bankAngle: -0.36,
    armSign: 1,
    hueShift: 0.18,
  },
  {
    baseAngle: PI + 0.12,
    radiusScale: 0.8,
    ySpan: 0.84,
    speed: 1.2,
    baseWidth: 0.14,
    turns: 1.76,
    travelMode: 0,
    seed: 295.4,
    hOffset: 0.08,
    bankAngle: 0.36,
    armSign: -1,
    hueShift: 0.68,
  },

  // Pair 5: Ascending Mid-Funnel Energy Slipstreams
  {
    baseAngle: 1.22,
    radiusScale: 0.88,
    ySpan: 0.5,
    speed: 1.32,
    baseWidth: 0.13,
    turns: 1.65,
    travelMode: 1,
    seed: 307.7,
    hOffset: 0.18,
    bankAngle: 0.4,
    armSign: 1,
    hueShift: 0.52,
  },
  {
    baseAngle: PI + 1.22,
    radiusScale: 0.9,
    ySpan: 0.5,
    speed: 1.28,
    baseWidth: 0.12,
    turns: 1.62,
    travelMode: 1,
    seed: 319.2,
    hOffset: 0.68,
    bankAngle: -0.38,
    armSign: -1,
    hueShift: 0.04,
  },

  // Pair 6 (high & ultra): Ascending Outer-Rim Ionized Slipstreams
  {
    baseAngle: 2.18,
    radiusScale: 0.96,
    ySpan: 0.48,
    speed: 1.26,
    baseWidth: 0.12,
    turns: 1.52,
    travelMode: 1,
    seed: 331.8,
    hOffset: 0.34,
    bankAngle: -0.44,
    armSign: 1,
    hueShift: 0.38,
  },
  {
    baseAngle: PI + 2.18,
    radiusScale: 0.98,
    ySpan: 0.48,
    speed: 1.24,
    baseWidth: 0.12,
    turns: 1.55,
    travelMode: 1,
    seed: 343.5,
    hOffset: 0.84,
    bankAngle: 0.42,
    armSign: -1,
    hueShift: 0.88,
  },

  // Pair 7 (ultra): Razor-Fine Crown Shear Filaments
  {
    baseAngle: 2.82,
    radiusScale: 1.03,
    ySpan: 0.7,
    speed: 1.4,
    baseWidth: 0.085,
    turns: 1.88,
    travelMode: 0,
    seed: 355.1,
    hOffset: 0.26,
    bankAngle: 0.5,
    armSign: 1,
    hueShift: 0.64,
  },
  {
    baseAngle: PI + 2.82,
    radiusScale: 1.02,
    ySpan: 0.68,
    speed: 1.38,
    baseWidth: 0.085,
    turns: 1.84,
    travelMode: 0,
    seed: 367.6,
    hOffset: 0.28,
    bankAngle: -0.5,
    armSign: -1,
    hueShift: 0.14,
  },
];

// Quality tier ribbon counts (always symmetric double-helix pairs: 22 / 26 / 28 total)
const QUALITY_COUNTS: Record<QualityTier, { readonly outer: number; readonly inner: number }> = {
  balanced: { outer: 12, inner: 10 },
  high: { outer: 14, inner: 12 },
  ultra: { outer: 14, inner: 14 },
};

function evalFunnelBaseCpu(h: number): number {
  const hc = Math.min(Math.max(h, 0.0), 1.0);
  const intake = 0.22 * Math.exp(-hc * hc * 220.0);
  const hw = Math.max(hc - 0.09, 0.0) / 0.91;
  const smoothCrown =
    hc <= 0.42
      ? 0.0
      : hc >= 1.0
        ? 1.0
        : (() => {
            const t = (hc - 0.42) / 0.58;
            return t * t * (3.0 - 2.0 * t);
          })();
  const flare = Math.pow(Math.max(hw, 0.0001), 1.38) * 2.15 + smoothCrown * 0.28;
  return 0.88 + intake + flare;
}

function buildRibbonBatchGeometry(ribbons: readonly RibbonDescriptor[]): THREE.BufferGeometry {
  const ribbonCount = ribbons.length;
  const totalVerts = ribbonCount * VERTS_PER_RIBBON;
  const totalIndices = ribbonCount * INDICES_PER_RIBBON;

  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const params0 = new Float32Array(totalVerts * 4);
  const params1 = new Float32Array(totalVerts * 4);
  const params2 = new Float32Array(totalVerts * 4);
  const indices = new Uint16Array(totalIndices);

  for (let r = 0; r < ribbonCount; r++) {
    const desc = ribbons[r];
    const vertBase = r * VERTS_PER_RIBBON;
    const indexBase = r * INDICES_PER_RIBBON;

    for (let i = 0; i <= LENGTH_SEGMENTS; i++) {
      const s = i / LENGTH_SEGMENTS;
      const hRaw =
        desc.travelMode === 1
          ? -desc.ySpan + desc.hOffset * (1.0 + desc.ySpan) + s * desc.ySpan
          : desc.hOffset + s * desc.ySpan;
      const hClamped = Math.min(Math.max(hRaw, 0.0), 1.0);
      const y = Y_MIN + hClamped * Y_HEIGHT;
      const radius = evalFunnelBaseCpu(hClamped) * desc.radiusScale;
      const angle = desc.baseAngle + desc.turns * TWO_PI * hRaw;
      const cx = Math.cos(angle) * radius;
      const cz = Math.sin(angle) * radius;

      const tailTaper = Math.pow(Math.max(s, 0.0001), 0.75);
      const headTaper = Math.pow(Math.max(1.0 - s, 0.0001), 0.65);
      const halfW = desc.baseWidth * Math.min(tailTaper * headTaper * 2.628, 1.0);

      for (let j = 0; j <= WIDTH_SEGMENTS; j++) {
        const v = j / WIDTH_SEGMENTS;
        const across = v * 2.0 - 1.0;
        const vIdx = vertBase + i * (WIDTH_SEGMENTS + 1) + j;

        const p3 = vIdx * 3;
        positions[p3] = cx;
        positions[p3 + 1] = y + across * halfW;
        positions[p3 + 2] = cz;

        const p2 = vIdx * 2;
        uvs[p2] = s;
        uvs[p2 + 1] = v;

        const p4 = vIdx * 4;
        params0[p4] = desc.baseAngle;
        params0[p4 + 1] = desc.radiusScale;
        params0[p4 + 2] = desc.ySpan;
        params0[p4 + 3] = desc.speed;

        params1[p4] = desc.baseWidth;
        params1[p4 + 1] = desc.turns;
        params1[p4 + 2] = desc.travelMode;
        params1[p4 + 3] = desc.seed;

        params2[p4] = desc.hOffset;
        params2[p4 + 1] = desc.bankAngle;
        params2[p4 + 2] = desc.armSign;
        params2[p4 + 3] = desc.hueShift;
      }
    }

    let cursor = indexBase;
    const rowStride = WIDTH_SEGMENTS + 1;
    for (let i = 0; i < LENGTH_SEGMENTS; i++) {
      for (let j = 0; j < WIDTH_SEGMENTS; j++) {
        const a = vertBase + i * rowStride + j;
        const b = a + 1;
        const c = a + rowStride;
        const d = c + 1;

        indices[cursor++] = a;
        indices[cursor++] = c;
        indices[cursor++] = b;

        indices[cursor++] = b;
        indices[cursor++] = c;
        indices[cursor++] = d;
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aParams0', new THREE.BufferAttribute(params0, 4));
  geometry.setAttribute('aParams1', new THREE.BufferAttribute(params1, 4));
  geometry.setAttribute('aParams2', new THREE.BufferAttribute(params2, 4));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));

  // Generous static bounds covering full surge expansion and pointer deflection
  geometry.boundingBox = new THREE.Box3(
    new THREE.Vector3(-4.4, 0.25, -4.4),
    new THREE.Vector3(4.4, 7.35, 4.4)
  );
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0.0, 3.7, 0.0), 5.6);

  return geometry;
}

const WIND_RIBBON_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

attribute vec4 aParams0; // x: baseAngle, y: radiusScale, z: ySpan, w: speed
attribute vec4 aParams1; // x: baseWidth, y: turns, z: travelMode, w: seed
attribute vec4 aParams2; // x: hOffset, y: bankAngle, z: armSign, w: hueShift

uniform float uTime;
uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vHeightNorm;
varying float vCycleFade;
varying float vSpeed;
varying float vSeed;
varying float vHueShift;
varying float vPointerWake;

vec3 safeNormalize(vec3 v, vec3 fallback) {
  float lenSq = dot(v, v);
  return (lenSq > 0.000001) ? (v * inversesqrt(lenSq)) : fallback;
}

// Aerodynamic double-helix cyclone funnel profile:
// Slight intake near y = 0.5, narrow energetic waist near y = 1.0,
// sweeping chalice expansion up to r = 2.8..3.4 at y = 5.5..6.5.
float evalFunnelBase(float h) {
  float hc = clamp(h, 0.0, 1.0);
  float intake = 0.22 * exp(-hc * hc * 220.0);
  float hw = max(hc - 0.09, 0.0) / 0.91;
  float flare = pow(max(hw, 0.0001), 1.38) * 2.15 + smoothstep(0.42, 1.0, hc) * 0.28;
  return 0.88 + intake + flare;
}

float evalRibbonHeightParam(float s, float hOffset, float ySpan, float speed, float travelMode, float seed) {
  if (travelMode > 0.5) {
    float cycle = fract(hOffset + uFlowTime * 0.145 * speed);
    float travelStart = -ySpan + cycle * (1.0 + ySpan);
    return travelStart + s * ySpan;
  }
  float breathe = sin(uFlowTime * 0.52 * speed + seed) * 0.028;
  float hStart = clamp(hOffset + breathe, 0.0, 0.62);
  return hStart + s * ySpan;
}

vec3 evalRibbonCenter(
  float s,
  float hRaw,
  float baseAngle,
  float radiusScale,
  float speed,
  float turns,
  float seed,
  float armSign,
  out float pointerWake
) {
  float hc = clamp(hRaw, 0.0, 1.0);
  float y = 0.50 + hc * (6.10 + 0.36 * uSurge);

  // Continuous helical swirling rotation coupled with smooth upward flow
  float swirlAngle = baseAngle + turns * 6.2831853 * hRaw + uFlowTime * (0.92 * speed);

  // Funnel radius with double-helix radial weave and subtle Surge widening
  float rBase = evalFunnelBase(hc) * radiusScale;
  float intensitySpread = 0.90 + 0.10 * clamp(uIntensity, 0.0, 1.5);
  float surgeSpread = 1.0 + 0.13 * uSurge * smoothstep(0.14, 0.88, hc);
  float helixWeave = sin(hc * 9.424778 - uFlowTime * 1.35 + armSign * 1.570796);
  float radius = rBase * intensitySpread * surgeSpread
    + 0.11 * radiusScale * helixWeave * smoothstep(0.05, 0.45, hc);

  float cAng = cos(swirlAngle);
  float sAng = sin(swirlAngle);
  vec3 pos = vec3(cAng * radius, y, sAng * radius);

  // Organic Bernoulli aerodynamic flutter wave travelling along ribbon length
  float flutterEnv = sin(clamp(s, 0.0, 1.0) * 3.14159265) * smoothstep(0.0, 0.12, hc);
  float bWave1 = sin(s * 12.56637 - uFlowTime * 4.1 * speed + seed);
  float bWave2 = sin(s * 21.99115 - uFlowTime * 6.2 * speed + seed * 1.73);
  float nWave = snoise3(pos * 0.48 + vec3(0.0, -uFlowTime * 0.88, seed * 0.13));
  float flutterAmp = (0.085 + 0.065 * uSurge) * (0.45 + 0.55 * radiusScale) * flutterEnv;

  float radialFlutter = (bWave1 * 0.48 + bWave2 * 0.24 + nWave * 0.52) * flutterAmp;
  float verticalFlutter = (cos(s * 10.6 - uFlowTime * 3.6 * speed + seed) * 0.45 + nWave * 0.35) * flutterAmp * 0.82;

  pos.x += cAng * radialFlutter;
  pos.z += sAng * radialFlutter;
  pos.y += verticalFlutter;

  // Responsive aerodynamic bend and vortex parting around uLocalPointer
  vec3 toVert = pos - uLocalPointer;
  vec3 scaledDiff = vec3(toVert.x, toVert.y * 0.72, toVert.z);
  float distSq = dot(scaledDiff, scaledDiff);
  float ptrMask = exp(-distSq * 0.34) * uPointerStrength;
  pointerWake = ptrMask;

  if (ptrMask > 0.001) {
    vec3 pushDir = safeNormalize(toVert, vec3(cAng, 0.25, sAng));
    vec3 swirlDir = safeNormalize(vec3(-pushDir.z, 0.22, pushDir.x), vec3(0.0, 1.0, 0.0));
    float bendProfile = 0.55 + 0.45 * sin(clamp(s, 0.0, 1.0) * 3.14159265);
    pos += (pushDir * 0.82 + swirlDir * 0.44) * ptrMask * bendProfile;
  }

  return pos;
}

void main() {
  float s = uv.x;
  float v = uv.y;
  float across = v * 2.0 - 1.0;

  float baseAngle = aParams0.x;
  float radiusScale = aParams0.y;
  float ySpan = aParams0.z;
  float speed = aParams0.w;

  float baseWidth = aParams1.x;
  float turns = aParams1.y;
  float travelMode = aParams1.z;
  float seed = aParams1.w;

  float hOffset = aParams2.x;
  float bankAngle = aParams2.y;
  float armSign = aParams2.z;
  float hueShift = aParams2.w;

  float hRaw = evalRibbonHeightParam(s, hOffset, ySpan, speed, travelMode, seed);
  float hClamped = clamp(hRaw, 0.0, 1.0);

  // Smooth birth/dissolution visibility envelope (strictly ordered smoothstep edges)
  float cycleFade = 1.0;
  if (travelMode > 0.5) {
    float fadeIn = smoothstep(0.0, 0.13, hRaw);
    float fadeOut = 1.0 - smoothstep(0.85, 1.0, hRaw);
    cycleFade = fadeIn * fadeOut;
  }

  float ptrWake = 0.0;
  float dummyWake = 0.0;
  vec3 pCenter = evalRibbonCenter(s, hRaw, baseAngle, radiusScale, speed, turns, seed, armSign, ptrWake);

  // Consistent analytical ribbon frame via central difference along exact deformed centerline
  float ds = 0.008;
  float sPrev = max(s - ds, 0.0);
  float sNext = min(s + ds, 1.0);
  float hPrev = evalRibbonHeightParam(sPrev, hOffset, ySpan, speed, travelMode, seed);
  float hNext = evalRibbonHeightParam(sNext, hOffset, ySpan, speed, travelMode, seed);

  vec3 pPrev = evalRibbonCenter(sPrev, hPrev, baseAngle, radiusScale, speed, turns, seed, armSign, dummyWake);
  vec3 pNext = evalRibbonCenter(sNext, hNext, baseAngle, radiusScale, speed, turns, seed, armSign, dummyWake);

  vec3 tangent = safeNormalize(pNext - pPrev, vec3(0.0, 1.0, 0.0));
  vec3 radialOut = safeNormalize(vec3(pCenter.x, 0.0, pCenter.z), vec3(1.0, 0.0, 0.0));
  vec3 baseSide = safeNormalize(cross(tangent, radialOut), vec3(0.0, 1.0, 0.0));
  vec3 baseNormal = safeNormalize(cross(baseSide, tangent), radialOut);

  // Helical sculptural bank + gentle Bernoulli roll oscillation
  float roll = bankAngle
    + sin(s * 6.2831853 - uFlowTime * 2.1 * speed + seed) * 0.24
    + (s - 0.5) * 0.44 * armSign;
  float cRoll = cos(roll);
  float sRoll = sin(roll);
  vec3 widthAxis = baseSide * cRoll + baseNormal * sRoll;
  vec3 normalAxis = -baseSide * sRoll + baseNormal * cRoll;

  // Razor-fine head and tail taper (exact 0.0 points at both s = 0.0 and s = 1.0)
  float sClamped = clamp(s, 0.0, 1.0);
  float tailTaper = pow(max(sClamped, 0.0001), 0.75) * smoothstep(0.0, 0.015, sClamped);
  float headTaper = pow(max(1.0 - sClamped, 0.0001), 0.65) * smoothstep(0.0, 0.015, 1.0 - sClamped);
  float widthProfile = clamp(tailTaper * headTaper * 2.628, 0.0, 1.0);

  // Subtle widening with uIntensity, uSurge, height expansion, and travelling gust breath
  float gustBreath = 1.0 + 0.14 * sin(s * 9.424778 - uFlowTime * 3.1 * speed + seed);
  float heightBroaden = mix(0.76, 1.24, smoothstep(0.05, 0.9, hClamped));
  float stateWiden = 0.88 + 0.14 * clamp(uIntensity, 0.0, 1.5) + 0.22 * uSurge;
  float offRangePinch = smoothstep(-0.02, 0.05, hRaw) * (1.0 - smoothstep(0.95, 1.02, hRaw));
  float halfWidth = baseWidth * widthProfile * gustBreath * heightBroaden * stateWiden
    * (travelMode > 0.5 ? offRangePinch : 1.0);

  // Subtle cambered 3D airfoil cross-section so Fresnel sheen gleams gracefully across ribbon width
  float camber = halfWidth * 0.22;
  vec3 localPos = pCenter
    + widthAxis * (across * halfWidth)
    + normalAxis * (camber * (1.0 - across * across));

  vec3 localNormal = safeNormalize(normalAxis + widthAxis * (across * 0.52), normalAxis);

  vec4 worldPos = modelMatrix * vec4(localPos, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = safeNormalize((modelMatrix * vec4(localNormal, 0.0)).xyz, vec3(0.0, 1.0, 0.0));
  vUv = uv;
  vHeightNorm = hClamped;
  vCycleFade = cycleFade;
  vSpeed = speed;
  vSeed = seed;
  vHueShift = hueShift;
  vPointerWake = ptrWake;

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const WIND_RIBBON_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uLayerMode; // 0.0 = silky silver-pearl outer (NormalBlending), 1.0 = luminous inner (AdditiveBlending)
uniform vec3 uColorPrimary;
uniform vec3 uColorPearl;
uniform vec3 uColorViolet;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vHeightNorm;
varying float vCycleFade;
varying float vSpeed;
varying float vSeed;
varying float vHueShift;
varying float vPointerWake;

void main() {
  if (vCycleFade <= 0.002 || uIntensity <= 0.002) {
    discard;
  }

  float normLenSq = dot(vWorldNormal, vWorldNormal);
  vec3 N = (normLenSq > 0.000001) ? (vWorldNormal * inversesqrt(normLenSq)) : vec3(0.0, 1.0, 0.0);
  if (!gl_FrontFacing) {
    N = -N;
  }

  vec3 viewVec = cameraPosition - vWorldPos;
  float viewLenSq = dot(viewVec, viewVec);
  vec3 V = (viewLenSq > 0.000001) ? (viewVec * inversesqrt(viewLenSq)) : vec3(0.0, 0.0, 1.0);

  float NdotV = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fresnel = fresnelSchlick(NdotV, 0.05);
  float grazing = pow(max(1.0 - NdotV, 0.0001), 2.1);

  float s = vUv.x;
  float v = vUv.y;
  float across = v * 2.0 - 1.0;
  float absAcross = abs(across);

  // Smooth feathered head, tail, and height bounds (never hard-cut plastic strips)
  float lengthFade = smoothstep(0.0, 0.17, s) * (1.0 - smoothstep(0.80, 1.0, s));
  float heightEnvelope = smoothstep(0.0, 0.08, vHeightNorm) * (1.0 - smoothstep(0.89, 1.0, vHeightNorm));

  // Flowing multi-scale laminar streaks gliding swiftly upward along ribbon length
  float flowS = s * 3.6 - uFlowTime * (1.38 * vSpeed);
  float flowWarp = snoise2(vec2(flowS * 0.82, v * 2.5 + vSeed * 0.21)) * 0.20;
  float edgeNoise = snoise2(vec2(flowS * 1.45, vSeed * 0.37)) * 0.11;

  // Feathered vaporous edges across ribbon width (strictly ordered smoothstep edges)
  float edgeStart = clamp(0.14 + edgeNoise, 0.02, 0.45);
  float widthFeather = 1.0 - smoothstep(edgeStart, 1.0, absAcross);

  float streakFbm = fbm2(vec2(flowS * 1.35, (v + flowWarp) * 7.2 + vSeed * 0.67));
  float streakDetail = snoise2(vec2(flowS * 2.75 + 4.3, (v - flowWarp * 0.55) * 13.5 + vSeed * 1.19));
  float laminar = smoothstep(-0.14, 0.76, streakFbm * 0.70 + streakDetail * 0.36);

  // Delicate silk-filament wind striations + aerodynamic twin boundary-layer highlights
  float silkPhase = (v + flowWarp * 0.42) * 26.0 + streakFbm * 3.8;
  float silkThreads = pow(max(0.5 + 0.5 * sin(silkPhase), 0.0001), 3.6);
  float dRidge = (absAcross - 0.44) * 3.8;
  float ridgeFilaments = exp(-(dRidge * dRidge)) * 0.65
    + exp(-absAcross * absAcross * 5.6) * 0.44;

  // Travelling luminous energy pulses racing swiftly upward along each slipstream
  float pulsePhase1 = fract(s * 1.25 - uFlowTime * (0.64 * vSpeed) + vSeed * 0.173);
  float dPulse1 = (pulsePhase1 - 0.5) * 7.2;
  float pulse1 = exp(-(dPulse1 * dPulse1));
  float pulsePhase2 = fract(s * 2.35 - uFlowTime * (1.02 * vSpeed) + vSeed * 0.419);
  float dPulse2 = (pulsePhase2 - 0.5) * 9.8;
  float pulse2 = exp(-(dPulse2 * dPulse2)) * 0.72;
  float pulseSpine = 0.40 + 0.60 * exp(-absAcross * absAcross * 3.4);
  float energyPulse = clamp(
    (pulse1 + pulse2) * pulseSpine * (0.62 + 0.52 * uSurge + 0.30 * vPointerWake),
    0.0,
    1.25
  );

  // Rich Celestial Cyan (#54d2ff) & Astral Violet (#9f86ff) Fresnel contrast (linear-space)
  float iridPhase = (1.0 - NdotV) * 3.14159265 + vHeightNorm * 1.75 + vHueShift * 6.2831853 + uTime * 0.24;
  float violetWave = 0.5 + 0.5 * sin(iridPhase);
  float pearlWave = 0.5 + 0.5 * cos(iridPhase * 0.85 + 0.55);

  vec3 vapourCore = mix(vec3(0.05, 0.20, 0.46), uColorPrimary, 0.40 + 0.32 * vHeightNorm);
  vec3 celestialCyan = mix(uColorPrimary, vec3(0.08, 0.70, 1.0), 0.48);
  vec3 astralViolet = mix(uColorViolet, vec3(0.42, 0.24, 1.0), 0.42);

  vec3 iridescentRim = mix(celestialCyan, astralViolet, violetWave * (0.58 + 0.22 * uSurge));
  iridescentRim = mix(iridescentRim, uColorPearl, (0.12 + 0.18 * pearlWave) * clamp(fresnel * 1.35, 0.0, 1.0));

  float sheenMix = clamp(fresnel * 1.25 + grazing * 0.55 + silkThreads * 0.34, 0.0, 1.0);
  vec3 color = mix(vapourCore, iridescentRim, sheenMix);

  // Saturated cyan-violet-pearl crest inside travelling energy pulses (resists ACES whiteout)
  vec3 pulseHue = mix(celestialCyan, astralViolet, 0.42 * violetWave);
  vec3 pulseColor = mix(pulseHue, uColorPearl, 0.32);
  color = mix(color, pulseColor, clamp(energyPulse * 0.72, 0.0, 1.0));

  // Subtle zenith skylight catch & front/back face depth separation so individual braids pop in 3D
  float zenithLight = 0.76 + 0.28 * clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
  float sideAtten = gl_FrontFacing ? 1.0 : 0.62;
  color *= zenithLight;

  float envelope = widthFeather * lengthFade * heightEnvelope * vCycleFade;
  float intensityGain = clamp(uIntensity, 0.0, 1.5);
  float intensityVis = smoothstep(0.0, 0.18, intensityGain) * (0.35 + 0.65 * intensityGain);

  if (uLayerMode < 0.5) {
    // Outer silky translucent cyan/violet streams (NormalBlending):
    // Reduced luminance (~30%) and airy opacity so individual wind braids read crisply
    float density = 0.08
      + 0.22 * laminar
      + 0.14 * silkThreads
      + 0.14 * ridgeFilaments
      + 0.20 * grazing
      + 0.22 * energyPulse;

    float alpha = clamp(envelope * density * intensityVis * sideAtten * (0.82 + 0.16 * uSurge), 0.0, 0.38);
    if (alpha <= 0.003) {
      discard;
    }

    float hdrGain = (0.54
      + 0.26 * grazing
      + 0.38 * energyPulse
      + 0.14 * silkThreads
      + 0.12 * uSurge) * (0.82 + 0.18 * sideAtten);

    gl_FragColor = vec4(min(color * hdrGain, vec3(1.02)), alpha);
  } else {
    // Inner high-speed luminous slipstreams (AdditiveBlending):
    // Calibrated alpha (~45% reduction) and strict 0.78 HDR cap so stacked core braids stay saturated
    float density = 0.09
      + 0.34 * laminar
      + 0.28 * silkThreads
      + 0.22 * ridgeFilaments
      + 0.30 * grazing
      + 0.52 * energyPulse;

    float alpha = clamp(envelope * density * intensityVis * sideAtten * (0.52 + 0.15 * uSurge), 0.0, 0.30);
    if (alpha <= 0.003) {
      discard;
    }

    float hdrGain = (0.58
      + 0.28 * grazing
      + 0.44 * energyPulse
      + 0.14 * uSurge
      + 0.12 * vPointerWake) * (0.80 + 0.20 * sideAtten);

    gl_FragColor = vec4(min(color * hdrGain, vec3(0.78)), alpha);
  }
}
`;

export function createAirWindRibbons(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'air-wind-ribbons';

  // Rich celestial cyan (#54d2ff) & astral violet (#9f86ff) in linear working color space
  // for crisp silky wind braid contrast without ACES desaturation into white
  const colorPrimary = new THREE.Color('#54d2ff');
  const colorPearl = new THREE.Color(ELEMENT_COLORS.air.pearl);
  const colorViolet = new THREE.Color('#9f86ff');

  const outerGeometry = buildRibbonBatchGeometry(OUTER_RIBBONS);
  const innerGeometry = buildRibbonBatchGeometry(INNER_RIBBONS);

  const createRibbonMaterial = (layerMode: 0 | 1): THREE.ShaderMaterial =>
    new THREE.ShaderMaterial({
      vertexShader: WIND_RIBBON_VERTEX_SHADER,
      fragmentShader: WIND_RIBBON_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0.0 },
        uFlowTime: { value: 0.0 },
        uIntensity: { value: 1.0 },
        uSurge: { value: 0.0 },
        uLocalPointer: { value: new THREE.Vector3(0.0, -20.0, 0.0) },
        uPointerStrength: { value: 0.0 },
        uLayerMode: { value: layerMode },
        uColorPrimary: { value: colorPrimary.clone() },
        uColorPearl: { value: colorPearl.clone() },
        uColorViolet: { value: colorViolet.clone() },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: layerMode === 1 ? THREE.AdditiveBlending : THREE.NormalBlending,
    });

  const outerMaterial = createRibbonMaterial(0);
  const innerMaterial = createRibbonMaterial(1);

  const outerMesh = new THREE.Mesh(outerGeometry, outerMaterial);
  outerMesh.name = 'air-wind-ribbons-outer';
  outerMesh.renderOrder = 10;
  outerMesh.frustumCulled = true;

  const innerMesh = new THREE.Mesh(innerGeometry, innerMaterial);
  innerMesh.name = 'air-wind-ribbons-inner';
  innerMesh.renderOrder = 10;
  innerMesh.frustumCulled = true;

  // Insert outer silky NormalBlending layer first, then luminous AdditiveBlending layer over it
  group.add(outerMesh);
  group.add(innerMesh);

  // Pre-allocated scratch math state for zero per-frame allocations
  const scratchInvWorld = new THREE.Matrix4();
  const scratchLocalPtr = new THREE.Vector3(0.0, -20.0, 0.0);
  const smoothLocalPtr = new THREE.Vector3(0.0, -20.0, 0.0);

  let flowTime = 0.0;
  let smoothIntensity = 1.0;
  let smoothSurge = 0.0;
  let smoothPointerStrength = 0.0;
  let pointerInitialized = false;
  let currentQuality: QualityTier = ctx.quality;
  let disposed = false;

  const applyQuality = (quality: QualityTier): void => {
    currentQuality = quality;
    const counts = QUALITY_COUNTS[quality];
    outerGeometry.setDrawRange(0, counts.outer * INDICES_PER_RIBBON);
    innerGeometry.setDrawRange(0, counts.inner * INDICES_PER_RIBBON);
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

    const dt = Math.min(Math.max(state.dt, 0.0), 0.1);
    const damp = dt > 0.0 ? 1.0 - Math.exp(-6.5 * dt) : 1.0;
    const ptrDamp = dt > 0.0 ? 1.0 - Math.exp(-10.0 * dt) : 1.0;

    smoothIntensity += (state.intensity - smoothIntensity) * damp;
    smoothSurge += (state.surge - smoothSurge) * damp;

    // Monotonic phase integration prevents backward spin when surge or intensity eases off
    const speedFactor = 0.62 + smoothIntensity * 0.42 + smoothSurge * 0.92;
    flowTime += dt * speedFactor;

    // Transform world pointer cleanly into Air local coordinates without allocating
    const targetPtrStrength = state.pointer.active
      ? Math.min(Math.max(state.pointer.strength, 0.0), 1.5)
      : 0.0;

    if (state.pointer.active) {
      group.updateWorldMatrix(true, false);
      scratchInvWorld.copy(group.matrixWorld).invert();
      scratchLocalPtr.copy(state.pointer.worldPos).applyMatrix4(scratchInvWorld);
      if (!pointerInitialized) {
        smoothLocalPtr.copy(scratchLocalPtr);
        pointerInitialized = true;
      } else {
        smoothLocalPtr.lerp(scratchLocalPtr, ptrDamp);
      }
    }

    smoothPointerStrength += (targetPtrStrength - smoothPointerStrength) * ptrDamp;
    if (!state.pointer.active && smoothPointerStrength < 0.005) {
      pointerInitialized = false;
    }

    const outerU = outerMaterial.uniforms;
    outerU.uTime.value = state.time;
    outerU.uFlowTime.value = flowTime;
    outerU.uIntensity.value = smoothIntensity;
    outerU.uSurge.value = smoothSurge;
    (outerU.uLocalPointer.value as THREE.Vector3).copy(smoothLocalPtr);
    outerU.uPointerStrength.value = smoothPointerStrength;

    const innerU = innerMaterial.uniforms;
    innerU.uTime.value = state.time;
    innerU.uFlowTime.value = flowTime;
    innerU.uIntensity.value = smoothIntensity;
    innerU.uSurge.value = smoothSurge;
    (innerU.uLocalPointer.value as THREE.Vector3).copy(smoothLocalPtr);
    innerU.uPointerStrength.value = smoothPointerStrength;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    outerGeometry.dispose();
    innerGeometry.dispose();
    outerMaterial.dispose();
    innerMaterial.dispose();
    group.clear();
  };

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
