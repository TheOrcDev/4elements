import * as THREE from 'three';
import { ELEMENT_ANCHORS } from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

interface RisingRibbonSpec {
  readonly startAngle: number;
  readonly turns: number;
  readonly yStart: number;
  readonly yEnd: number;
  readonly yCurveExp: number;
  readonly rStart: number;
  readonly rMid: number;
  readonly rMidPos: number;
  readonly rEnd: number;
  readonly baseWidth: number;
  readonly tipWidth: number;
  readonly camber: number;
  readonly baseRoll: number;
  readonly rollTurns: number;
  readonly seed: number;
  readonly swirlSpeed: number;
  readonly whipAmp: number;
  readonly tempOffset: number;
  readonly scrollSpeed: number;
  readonly lengthSegs: number;
}

interface ProminenceLoopSpec {
  readonly rimAngle: number;
  readonly sweepAngle: number;
  readonly rRim: number;
  readonly yRim: number;
  readonly rCore: number;
  readonly yCore: number;
  readonly yPeak: number;
  readonly rBow: number;
  readonly rimWidth: number;
  readonly archWidth: number;
  readonly coreWidth: number;
  readonly camber: number;
  readonly baseRoll: number;
  readonly rollTurns: number;
  readonly seed: number;
  readonly whipAmp: number;
  readonly tempOffset: number;
  readonly scrollSpeed: number;
  readonly lengthSegs: number;
}

interface RibbonSample {
  readonly point: THREE.Vector3;
  readonly halfWidth: number;
  readonly camber: number;
  readonly roll: number;
}

interface RibbonStripInput {
  readonly samples: readonly RibbonSample[];
  readonly seed: number;
  readonly swirlSpeed: number;
  readonly whipAmp: number;
  readonly tempOffset: number;
  readonly isLoop: number;
  readonly scrollSpeed: number;
}

const WIDTH_SEGS = 4;
const TWO_PI = Math.PI * 2.0;

// 6 bold primary helical flame ribbons coiling around the core flame (y = 0.45..5.8, r = 0.72..2.02)
const PRIMARY_HELICAL_SPECS: readonly RisingRibbonSpec[] = [
  {
    startAngle: 0.05,
    turns: 1.55,
    yStart: 0.45,
    yEnd: 5.74,
    yCurveExp: 0.96,
    rStart: 0.86,
    rMid: 1.72,
    rMidPos: 0.42,
    rEnd: 0.84,
    baseWidth: 0.58,
    tipWidth: 0.028,
    camber: 0.095,
    baseRoll: 0.2,
    rollTurns: 1.25,
    seed: 1.37,
    swirlSpeed: 0.56,
    whipAmp: 0.34,
    tempOffset: 0.04,
    scrollSpeed: 1.05,
    lengthSegs: 60,
  },
  {
    startAngle: 2.12,
    turns: 1.46,
    yStart: 0.48,
    yEnd: 5.44,
    yCurveExp: 1.02,
    rStart: 0.92,
    rMid: 1.88,
    rMidPos: 0.46,
    rEnd: 0.98,
    baseWidth: 0.54,
    tipWidth: 0.03,
    camber: 0.09,
    baseRoll: 1.15,
    rollTurns: 1.1,
    seed: 7.91,
    swirlSpeed: 0.49,
    whipAmp: 0.36,
    tempOffset: 0.0,
    scrollSpeed: 0.98,
    lengthSegs: 58,
  },
  {
    startAngle: 4.18,
    turns: 1.38,
    yStart: 0.46,
    yEnd: 5.14,
    yCurveExp: 1.05,
    rStart: 1.04,
    rMid: 2.02,
    rMidPos: 0.44,
    rEnd: 1.14,
    baseWidth: 0.52,
    tipWidth: 0.032,
    camber: 0.085,
    baseRoll: 2.35,
    rollTurns: 1.0,
    seed: 14.63,
    swirlSpeed: 0.44,
    whipAmp: 0.38,
    tempOffset: -0.06,
    scrollSpeed: 0.92,
    lengthSegs: 56,
  },
  {
    startAngle: 1.08,
    turns: 1.82,
    yStart: 0.45,
    yEnd: 4.86,
    yCurveExp: 0.92,
    rStart: 0.72,
    rMid: 1.28,
    rMidPos: 0.38,
    rEnd: 0.74,
    baseWidth: 0.44,
    tipWidth: 0.024,
    camber: 0.075,
    baseRoll: 0.65,
    rollTurns: 1.55,
    seed: 22.18,
    swirlSpeed: 0.72,
    whipAmp: 0.28,
    tempOffset: 0.1,
    scrollSpeed: 1.22,
    lengthSegs: 56,
  },
  {
    startAngle: 3.16,
    turns: -1.08,
    yStart: 0.52,
    yEnd: 4.68,
    yCurveExp: 1.0,
    rStart: 0.9,
    rMid: 1.66,
    rMidPos: 0.48,
    rEnd: 0.96,
    baseWidth: 0.46,
    tipWidth: 0.028,
    camber: 0.08,
    baseRoll: 1.85,
    rollTurns: -0.95,
    seed: 31.42,
    swirlSpeed: -0.46,
    whipAmp: 0.35,
    tempOffset: -0.02,
    scrollSpeed: 1.08,
    lengthSegs: 54,
  },
  {
    startAngle: 5.26,
    turns: 1.66,
    yStart: 0.49,
    yEnd: 5.8,
    yCurveExp: 0.94,
    rStart: 0.78,
    rMid: 1.56,
    rMidPos: 0.4,
    rEnd: 0.76,
    baseWidth: 0.48,
    tipWidth: 0.024,
    camber: 0.082,
    baseRoll: 2.9,
    rollTurns: 1.38,
    seed: 43.85,
    swirlSpeed: 0.62,
    whipAmp: 0.4,
    tempOffset: 0.06,
    scrollSpeed: 1.15,
    lengthSegs: 60,
  },
];

// 3 bold arching solar-prominence plasma arcs flaring outward to r = 2.15..2.28 before whipping skyward
const SOLAR_ARC_SPECS: readonly RisingRibbonSpec[] = [
  {
    startAngle: 0.58,
    turns: 0.88,
    yStart: 0.62,
    yEnd: 5.32,
    yCurveExp: 0.9,
    rStart: 0.84,
    rMid: 2.22,
    rMidPos: 0.46,
    rEnd: 1.24,
    baseWidth: 0.42,
    tipWidth: 0.022,
    camber: 0.075,
    baseRoll: 0.45,
    rollTurns: 0.85,
    seed: 55.12,
    swirlSpeed: 0.41,
    whipAmp: 0.42,
    tempOffset: 0.05,
    scrollSpeed: 1.18,
    lengthSegs: 54,
  },
  {
    startAngle: 2.66,
    turns: 0.96,
    yStart: 0.58,
    yEnd: 5.56,
    yCurveExp: 0.88,
    rStart: 0.78,
    rMid: 2.28,
    rMidPos: 0.44,
    rEnd: 1.16,
    baseWidth: 0.44,
    tipWidth: 0.022,
    camber: 0.078,
    baseRoll: 1.6,
    rollTurns: 0.92,
    seed: 64.77,
    swirlSpeed: 0.45,
    whipAmp: 0.44,
    tempOffset: 0.08,
    scrollSpeed: 1.26,
    lengthSegs: 54,
  },
  {
    startAngle: 4.74,
    turns: -0.82,
    yStart: 0.68,
    yEnd: 4.98,
    yCurveExp: 0.96,
    rStart: 0.86,
    rMid: 2.16,
    rMidPos: 0.48,
    rEnd: 1.32,
    baseWidth: 0.38,
    tipWidth: 0.024,
    camber: 0.07,
    baseRoll: 2.7,
    rollTurns: -0.8,
    seed: 73.29,
    swirlSpeed: -0.38,
    whipAmp: 0.4,
    tempOffset: -0.04,
    scrollSpeed: 1.12,
    lengthSegs: 52,
  },
];

// 2 sleek high-velocity outer solar whips (active on high & ultra tiers; keeps 12 total on balanced, 14 on high/ultra)
const FILIGREE_WHIP_SPECS: readonly RisingRibbonSpec[] = [
  {
    startAngle: 1.58,
    turns: 1.36,
    yStart: 0.82,
    yEnd: 5.78,
    yCurveExp: 0.92,
    rStart: 1.12,
    rMid: 2.24,
    rMidPos: 0.52,
    rEnd: 1.06,
    baseWidth: 0.28,
    tipWidth: 0.018,
    camber: 0.052,
    baseRoll: 0.9,
    rollTurns: 1.25,
    seed: 82.64,
    swirlSpeed: 0.66,
    whipAmp: 0.48,
    tempOffset: 0.12,
    scrollSpeed: 1.42,
    lengthSegs: 52,
  },
  {
    startAngle: 3.78,
    turns: -1.18,
    yStart: 0.76,
    yEnd: 5.4,
    yCurveExp: 0.98,
    rStart: 1.18,
    rMid: 2.26,
    rMidPos: 0.45,
    rEnd: 1.42,
    baseWidth: 0.26,
    tipWidth: 0.018,
    camber: 0.05,
    baseRoll: 2.15,
    rollTurns: -1.15,
    seed: 91.15,
    swirlSpeed: -0.58,
    whipAmp: 0.46,
    tempOffset: -0.02,
    scrollSpeed: 1.36,
    lengthSegs: 52,
  },
];

// 3 low-arching magma prominence loops jumping from the caldera rim into the core flame
const PROMINENCE_LOOP_SPECS: readonly ProminenceLoopSpec[] = [
  {
    rimAngle: 0.28,
    sweepAngle: 0.86,
    rRim: 2.14,
    yRim: 0.5,
    rCore: 0.44,
    yCore: 0.74,
    yPeak: 2.16,
    rBow: 0.26,
    rimWidth: 0.4,
    archWidth: 0.25,
    coreWidth: 0.17,
    camber: 0.068,
    baseRoll: 0.35,
    rollTurns: 0.65,
    seed: 103.4,
    whipAmp: 0.13,
    tempOffset: 0.07,
    scrollSpeed: 1.38,
    lengthSegs: 48,
  },
  {
    rimAngle: 2.38,
    sweepAngle: 0.92,
    rRim: 2.08,
    yRim: 0.48,
    rCore: 0.48,
    yCore: 0.84,
    yPeak: 1.86,
    rBow: 0.22,
    rimWidth: 0.38,
    archWidth: 0.24,
    coreWidth: 0.16,
    camber: 0.064,
    baseRoll: 1.45,
    rollTurns: 0.72,
    seed: 117.8,
    whipAmp: 0.12,
    tempOffset: 0.09,
    scrollSpeed: 1.46,
    lengthSegs: 48,
  },
  {
    rimAngle: 4.48,
    sweepAngle: -0.84,
    rRim: 2.18,
    yRim: 0.54,
    rCore: 0.42,
    yCore: 0.68,
    yPeak: 2.3,
    rBow: 0.28,
    rimWidth: 0.42,
    archWidth: 0.26,
    coreWidth: 0.18,
    camber: 0.072,
    baseRoll: 2.55,
    rollTurns: -0.68,
    seed: 129.2,
    whipAmp: 0.14,
    tempOffset: 0.05,
    scrollSpeed: 1.32,
    lengthSegs: 48,
  },
];

function smoothstepJS(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0.0, Math.min(1.0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3.0 - 2.0 * t);
}

function betaBell(t: number, peakPos: number, sharpness: number): number {
  if (t <= 0.0 || t >= 1.0) {
    return 0.0;
  }
  const a = peakPos * sharpness;
  const b = (1.0 - peakPos) * sharpness;
  const peak = Math.pow(peakPos, a) * Math.pow(1.0 - peakPos, b);
  return (Math.pow(t, a) * Math.pow(1.0 - t, b)) / Math.max(peak, 1e-5);
}

function sampleRisingRibbon(spec: RisingRibbonSpec): RibbonStripInput {
  const samples: RibbonSample[] = [];
  const count = spec.lengthSegs;

  for (let i = 0; i <= count; i++) {
    const t = i / count;

    // Height progression with subtle graceful acceleration
    const y = spec.yStart + (spec.yEnd - spec.yStart) * Math.pow(t, spec.yCurveExp);

    // Smooth parabolic/helical flare peaking at rMidPos
    const rLinear = spec.rStart + (spec.rEnd - spec.rStart) * t;
    const bell = betaBell(t, spec.rMidPos, 3.2);
    const organicWave = 0.055 * Math.sin(t * Math.PI * 3.0 + spec.seed) * bell;
    const rRaw = rLinear + (spec.rMid - (spec.rStart + (spec.rEnd - spec.rStart) * spec.rMidPos)) * bell + organicWave;
    const r = Math.max(0.7, Math.min(2.3, rRaw));

    // Progressive helical azimuth sweep with gentle whip curve near tip
    const angle =
      spec.startAngle +
      spec.turns * TWO_PI * (t * 0.88 + 0.12 * t * t) +
      0.14 * Math.sin(t * Math.PI * 2.5 + spec.seed) * t;

    // Wide lower flame belly tapering smoothly to a fine whipping tip
    const rootSwell = 0.54 + 0.46 * smoothstepJS(0.0, 0.14, t);
    const taper = Math.pow(1.0 - t, 1.32);
    const undulate = 1.0 + 0.12 * Math.sin(t * Math.PI * 5.0 + spec.seed);
    const width =
      (spec.tipWidth + (spec.baseWidth - spec.tipWidth) * taper) * rootSwell * undulate;

    const camber = spec.camber * (0.28 + 0.72 * taper) * rootSwell;
    const roll = spec.baseRoll + spec.rollTurns * TWO_PI * t;

    samples.push({
      point: new THREE.Vector3(Math.cos(angle) * r, y, Math.sin(angle) * r),
      halfWidth: width * 0.5,
      camber,
      roll,
    });
  }

  return {
    samples,
    seed: spec.seed,
    swirlSpeed: spec.swirlSpeed,
    whipAmp: spec.whipAmp,
    tempOffset: spec.tempOffset,
    isLoop: 0.0,
    scrollSpeed: spec.scrollSpeed,
  };
}

function sampleProminenceLoop(spec: ProminenceLoopSpec): RibbonStripInput {
  const samples: RibbonSample[] = [];
  const count = spec.lengthSegs;

  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const archSin = Math.sin(t * Math.PI);

    // Magnetic flux arch jumping from caldera rim into core flame
    const angle = spec.rimAngle + spec.sweepAngle * (t + 0.1 * archSin);
    const r =
      spec.rRim +
      (spec.rCore - spec.rRim) * t +
      spec.rBow * archSin * (1.0 - 0.35 * t);

    const yLinear = spec.yRim + (spec.yCore - spec.yRim) * t;
    const yMidBase = (spec.yRim + spec.yCore) * 0.5;
    const y = yLinear + (spec.yPeak - yMidBase) * Math.pow(Math.max(archSin, 0.0), 0.92);

    // Broad glowing magma foot at rim, taut plasma bridge at apex, feeding smoothly into core
    const oneMinusT = 1.0 - t;
    const width =
      oneMinusT * oneMinusT * spec.rimWidth +
      2.0 * oneMinusT * t * spec.archWidth +
      t * t * spec.coreWidth;

    const camber = spec.camber * (0.55 + 0.45 * archSin);
    const roll = spec.baseRoll + spec.rollTurns * TWO_PI * t;

    samples.push({
      point: new THREE.Vector3(Math.cos(angle) * r, y, Math.sin(angle) * r),
      halfWidth: width * 0.5,
      camber,
      roll,
    });
  }

  return {
    samples,
    seed: spec.seed,
    swirlSpeed: 0.0,
    whipAmp: spec.whipAmp,
    tempOffset: spec.tempOffset,
    isLoop: 1.0,
    scrollSpeed: spec.scrollSpeed,
  };
}

/**
 * Builds a single batched curved 3D ribbon BufferGeometry from multiple ribbon strips
 * using parallel-transport frames (twist-free, zero inflection kinks) with C-camber
 * cross-sections so ribbons hold sculptural 3D volume from every camera angle.
 */
function buildBatchedRibbonsGeometry(strips: readonly RibbonStripInput[]): THREE.BufferGeometry {
  const cols = WIDTH_SEGS + 1;
  let totalVertices = 0;
  let totalIndices = 0;

  for (let s = 0; s < strips.length; s++) {
    const rows = strips[s].samples.length;
    totalVertices += rows * cols;
    totalIndices += (rows - 1) * WIDTH_SEGS * 6;
  }

  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);
  const uvs = new Float32Array(totalVertices * 2);
  const ribbonSides = new Float32Array(totalVertices * 3);
  const ribbonNormals = new Float32Array(totalVertices * 3);
  const ribbonParams = new Float32Array(totalVertices * 4);
  const ribbonMeta = new Float32Array(totalVertices * 2);
  const indices = new Uint32Array(totalIndices);

  const prevTangent = new THREE.Vector3();
  const currTangent = new THREE.Vector3();
  const baseSide = new THREE.Vector3();
  const baseNormal = new THREE.Vector3();
  const rolledSide = new THREE.Vector3();
  const rolledNormal = new THREE.Vector3();
  const refVec = new THREE.Vector3();
  const transportQuat = new THREE.Quaternion();
  const vertPos = new THREE.Vector3();
  const vertNormal = new THREE.Vector3();

  let vOffset = 0;
  let iOffset = 0;

  for (let s = 0; s < strips.length; s++) {
    const strip = strips[s];
    const samples = strip.samples;
    const rows = samples.length;
    const stripBaseVertex = vOffset;

    for (let i = 0; i < rows; i++) {
      const curr = samples[i];
      const prev = samples[Math.max(0, i - 1)].point;
      const next = samples[Math.min(rows - 1, i + 1)].point;

      currTangent.subVectors(next, prev);
      if (currTangent.lengthSq() < 1e-8) {
        currTangent.set(0.0, 1.0, 0.0);
      } else {
        currTangent.normalize();
      }

      if (i === 0) {
        // Initialize stable orthonormal frame facing outward radially
        refVec.set(curr.point.x, strip.isLoop > 0.5 ? 0.65 : 0.0, curr.point.z);
        if (refVec.lengthSq() < 1e-5) {
          refVec.set(1.0, 0.0, 0.0);
        } else {
          refVec.normalize();
        }
        baseSide.crossVectors(currTangent, refVec);
        if (baseSide.lengthSq() < 1e-5) {
          refVec.set(0.0, 0.0, 1.0);
          baseSide.crossVectors(currTangent, refVec);
        }
        baseSide.normalize();
        baseNormal.crossVectors(baseSide, currTangent).normalize();
        prevTangent.copy(currTangent);
      } else {
        // Parallel-transport frame along curve to avoid Frenet flips
        const dot = Math.max(-1.0, Math.min(1.0, prevTangent.dot(currTangent)));
        if (dot < 0.999999) {
          transportQuat.setFromUnitVectors(prevTangent, currTangent);
          baseSide.applyQuaternion(transportQuat);
        }
        // Re-orthonormalize
        baseSide.addScaledVector(currTangent, -baseSide.dot(currTangent));
        if (baseSide.lengthSq() < 1e-6) {
          baseSide.set(1.0, 0.0, 0.0);
          baseSide.addScaledVector(currTangent, -baseSide.dot(currTangent));
        }
        baseSide.normalize();
        baseNormal.crossVectors(baseSide, currTangent).normalize();
        prevTangent.copy(currTangent);
      }

      // Apply intentional helical axial roll
      const cosR = Math.cos(curr.roll);
      const sinR = Math.sin(curr.roll);
      rolledSide
        .copy(baseSide)
        .multiplyScalar(cosR)
        .addScaledVector(baseNormal, sinR)
        .normalize();
      rolledNormal
        .copy(baseNormal)
        .multiplyScalar(cosR)
        .addScaledVector(baseSide, -sinR)
        .normalize();

      const t = i / (rows - 1);

      for (let w = 0; w <= WIDTH_SEGS; w++) {
        const vFrac = w / WIDTH_SEGS; // 0..1 across ribbon width
        const signedW = vFrac * 2.0 - 1.0; // -1..+1

        // Curved C-camber profile for genuine 3D cross-sectional depth
        const camberHeight = curr.camber * (1.0 - signedW * signedW);
        vertPos
          .copy(curr.point)
          .addScaledVector(rolledSide, signedW * curr.halfWidth)
          .addScaledVector(rolledNormal, camberHeight);

        // Analytic curved normal across C-camber cross-section
        const slope =
          curr.halfWidth > 1e-4 ? (2.0 * curr.camber * signedW) / curr.halfWidth : 0.0;
        vertNormal
          .copy(rolledNormal)
          .addScaledVector(rolledSide, slope)
          .normalize();

        const p3 = vOffset * 3;
        const p2 = vOffset * 2;
        const p4 = vOffset * 4;

        positions[p3] = vertPos.x;
        positions[p3 + 1] = vertPos.y;
        positions[p3 + 2] = vertPos.z;

        normals[p3] = vertNormal.x;
        normals[p3 + 1] = vertNormal.y;
        normals[p3 + 2] = vertNormal.z;

        uvs[p2] = t; // vUv.x = normalized length (0 base -> 1 tip)
        uvs[p2 + 1] = vFrac; // vUv.y = normalized width (0 left -> 1 right)

        ribbonSides[p3] = rolledSide.x;
        ribbonSides[p3 + 1] = rolledSide.y;
        ribbonSides[p3 + 2] = rolledSide.z;

        ribbonNormals[p3] = rolledNormal.x;
        ribbonNormals[p3 + 1] = rolledNormal.y;
        ribbonNormals[p3 + 2] = rolledNormal.z;

        ribbonParams[p4] = strip.seed;
        ribbonParams[p4 + 1] = strip.swirlSpeed;
        ribbonParams[p4 + 2] = strip.whipAmp;
        ribbonParams[p4 + 3] = strip.tempOffset;

        ribbonMeta[p2] = strip.isLoop;
        ribbonMeta[p2 + 1] = strip.scrollSpeed;

        vOffset++;
      }
    }

    for (let i = 0; i < rows - 1; i++) {
      const rowA = stripBaseVertex + i * cols;
      const rowB = stripBaseVertex + (i + 1) * cols;
      for (let w = 0; w < WIDTH_SEGS; w++) {
        const a = rowA + w;
        const b = rowA + w + 1;
        const c = rowB + w;
        const d = rowB + w + 1;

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
  geometry.setAttribute('aRibbonSide', new THREE.BufferAttribute(ribbonSides, 3));
  geometry.setAttribute('aRibbonNormal', new THREE.BufferAttribute(ribbonNormals, 3));
  geometry.setAttribute('aRibbonParams', new THREE.BufferAttribute(ribbonParams, 4));
  geometry.setAttribute('aRibbonMeta', new THREE.BufferAttribute(ribbonMeta, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));

  // Expand bounding sphere so GPU surge/whip displacement never triggers premature culling
  geometry.computeBoundingSphere();
  if (geometry.boundingSphere) {
    geometry.boundingSphere.radius += 1.4;
  }

  return geometry;
}

const VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

attribute vec3 aRibbonSide;
attribute vec3 aRibbonNormal;
attribute vec4 aRibbonParams;
attribute vec2 aRibbonMeta;

uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec4 vParams;
varying float vScrollSpeed;
varying float vEnergy;

vec3 rotateYVec(vec3 v, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}

vec3 safeNormalize3(vec3 v, vec3 fallback) {
  float len = length(v);
  return (len > 0.0001) ? (v / len) : fallback;
}

void main() {
  vUv = uv;

  float t = clamp(uv.x, 0.0, 1.0);
  float wSigned = uv.y * 2.0 - 1.0;

  float seed = aRibbonParams.x;
  float swirlRate = aRibbonParams.y;
  float whipAmp = aRibbonParams.z;
  float tempOffset = aRibbonParams.w;

  float isLoop = aRibbonMeta.x;
  float scrollSpeed = aRibbonMeta.y;

  // Anchor envelopes: rising ribbons pinned at base, loops pinned at both rim & core
  float riseEnv = smoothstep(0.0, 0.16, t);
  float whipGrowth = pow(max(t, 0.0001), 1.5);
  float loopEnv = sin(t * 3.14159265);
  float env = mix(riseEnv, loopEnv, isLoop);
  float whipMask = mix(whipGrowth, loopEnv * 0.65, isLoop);

  vec3 pos = position;
  vec3 nrm = normal;
  vec3 rSide = aRibbonSide;
  vec3 rNorm = aRibbonNormal;

  // 1. Twisting helical orbital swirl around the core flame axis (driven by monotonic uFlowTime)
  float orbitalAngle = uFlowTime * 0.52 * swirlRate * (1.0 - isLoop);
  // Bounded traveling helical twist wave rising along ribbon length
  float twistWave =
    sin(t * 5.6 - uFlowTime * 3.25 * scrollSpeed + seed) *
    (0.24 + 0.18 * uSurge) *
    mix(t, loopEnv * 0.35, isLoop);
  float totalRotY = orbitalAngle + twistWave;

  pos = rotateYVec(pos, totalRotY);
  nrm = rotateYVec(nrm, totalRotY);
  rSide = rotateYVec(rSide, totalRotY);
  rNorm = rotateYVec(rNorm, totalRotY);

  // 2. Radial expansion and vertical reach scaling with uIntensity & uSurge
  float intensityDelta = uIntensity - 1.0;
  vec2 xz = vec2(pos.x, pos.z);
  float xzLen = length(xz);
  vec2 radialDir = (xzLen > 0.0001) ? (xz / xzLen) : vec2(1.0, 0.0);
  float risingFlare =
    (intensityDelta * 0.18 + uSurge * 0.34) *
    (0.32 + 0.68 * sin(t * 3.14159265)) *
    riseEnv;
  float loopLift = (intensityDelta * 0.16 + uSurge * 0.42) * loopEnv;

  pos.xz += radialDir * mix(risingFlare, loopLift * 0.35, isLoop);
  pos.y += mix(
    (pos.y - 0.45) * (intensityDelta * 0.14 + uSurge * 0.18) * riseEnv,
    loopLift * 0.72,
    isLoop
  );

  // 3. Organic whipping oscillation increasing with vUv.x (length) + 3D simplex turbulence
  float primaryWhip = sin(t * 7.8 - uFlowTime * 4.8 * scrollSpeed + seed);
  float secondaryWhip = cos(t * 13.4 - uFlowTime * 7.6 * scrollSpeed + seed * 1.93) * 0.42;

  vec3 noisePos =
    pos * 0.62 -
    vec3(0.0, uFlowTime * 1.95 * scrollSpeed, 0.0) +
    vec3(seed * 0.31, seed * 0.17, seed * 0.47);
  float turbN = snoise3(noisePos);
  float turbS = snoise3(noisePos + vec3(19.4, 7.2, 27.8));

  float whipScale = whipAmp * whipMask * (0.78 + 0.28 * uIntensity + 0.56 * uSurge);
  vec3 whipOffset =
    rNorm * ((primaryWhip * 0.65 + turbN * 0.55) * whipScale) +
    rSide * ((secondaryWhip * 0.55 + turbS * 0.45) * whipScale * 0.72);
  pos += whipOffset;

  // Dynamic axial ribbon flutter twist along width so ribbons undulate like tearing tongues
  float flutter =
    sin(t * 10.5 - uFlowTime * 6.0 * scrollSpeed + seed * 1.37) *
    (0.11 + 0.09 * uSurge) *
    whipMask;
  pos += rNorm * (wSigned * flutter);

  // 4. Interactive thermal draft when pointer approaches the fire
  if (uPointerStrength > 0.001) {
    vec3 fromPtr = pos - uLocalPointer;
    float ptrDistSq = dot(fromPtr, fromPtr);
    float ptrInfluence = exp(-ptrDistSq * 0.24) * uPointerStrength * env;
    vec3 pushDir = safeNormalize3(fromPtr + vec3(0.0, 0.25, 0.0), vec3(0.0, 1.0, 0.0));
    vec3 swirlVec = safeNormalize3(cross(vec3(0.0, 1.0, 0.0), fromPtr), vec3(1.0, 0.0, 0.0));
    pos += (pushDir * 0.42 + swirlVec * 0.36 + vec3(0.0, 0.28, 0.0)) * ptrInfluence;
  }

  vec4 worldPos4 = modelMatrix * vec4(pos, 1.0);
  vWorldPos = worldPos4.xyz;
  vWorldNormal = safeNormalize3((modelMatrix * vec4(nrm, 0.0)).xyz, vec3(0.0, 1.0, 0.0));

  vParams = vec4(seed, swirlRate, isLoop, tempOffset);
  vScrollSpeed = scrollSpeed;
  vEnergy = clamp(
    abs(primaryWhip) * 0.35 + uSurge * 0.65 + max(intensityDelta, 0.0) * 0.3,
    0.0,
    1.5
  );

  gl_Position = projectionMatrix * viewMatrix * worldPos4;
}
`;

const FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec4 vParams;
varying float vScrollSpeed;
varying float vEnergy;

vec3 safeNormalizeFrag3(vec3 v, vec3 fallback) {
  float len = length(v);
  return (len > 0.0001) ? (v / len) : fallback;
}

void main() {
  float t = clamp(vUv.x, 0.0, 1.0);
  float v = clamp(vUv.y, 0.0, 1.0);
  float distCenter = abs(v - 0.5) * 2.0;

  float seed = vParams.x;
  float isLoop = vParams.z;
  float tempOffset = vParams.w;

  // Fast upward-scrolling domain-warped FBM erosion driven by speed-integrated uFlowTime
  float flow = uFlowTime * 2.15 * vScrollSpeed;
  float stretchX = mix(3.8, 3.1, isLoop);
  vec2 baseUv = vec2(t * stretchX - flow, v * 2.35 + seed * 0.71);

  float warpA = snoise2(baseUv * 1.1 + vec2(0.0, seed * 0.37));
  float warpB = snoise2(baseUv * 2.25 - vec2(flow * 0.42, seed * 1.13));
  vec2 warpedUv = baseUv + vec2(warpA * 0.46, warpB * 0.34 * (0.45 + 0.55 * t));

  float fbmVal = fbm2(warpedUv);
  float fineVal = snoise2(warpedUv * 2.55 - vec2(flow * 0.7, 0.0));
  // Normalize fbm2/snoise2 ([-1, 1]) cleanly into [0, 1] with rich flame contrast
  float turb = clamp(fbmVal * 0.58 + fineVal * 0.22 + 0.52, 0.0, 1.0);

  // Longitudinal solar-plasma magnetic filaments (sharp bright tearing streaks)
  float ridgeRaw = 1.0 - abs(
    snoise2(vec2(t * 2.35 - flow * 1.28, v * 4.6 + warpA * 0.95 + seed * 0.53))
  );
  float filament = pow(clamp(ridgeRaw, 0.0001, 1.0), 2.35);

  // Smooth edge feathering across width with organic flame-lick boundary perturbation
  float edgePerturb = (turb - 0.5) * mix(0.46 + 0.32 * t, 0.34, isLoop);
  float featheredWidth = 1.0 - smoothstep(0.1, 0.94, distCenter + edgePerturb);
  float hardMarginGuard = 1.0 - smoothstep(0.76, 1.0, distCenter);
  float widthMask = featheredWidth * hardMarginGuard;

  // Rising ribbon tip erosion vs prominence loop dual-end smooth anchoring
  float baseFade = smoothstep(0.0, 0.13, t);
  float tipGuard = 1.0 - smoothstep(0.84, 1.0, t);
  float erodeThreshold = mix(0.14, 0.86, pow(max(t, 0.0001), 1.32));
  float risingErosion = smoothstep(
    erodeThreshold - 0.24,
    erodeThreshold + 0.22,
    turb * 0.74 + filament * 0.38
  );
  float risingLengthMask = baseFade * tipGuard * risingErosion;

  // Magma prominence loop: anchored smoothly into caldera rim (t=0) and core flame (t=1)
  float loopEndMask = smoothstep(0.0, 0.15, t) * (1.0 - smoothstep(0.84, 1.0, t));
  float loopSurgePulse =
    0.72 + 0.28 * sin(t * 7.5 - uFlowTime * 5.8 + seed * 2.7);
  float loopErosion = smoothstep(0.16, 0.74, turb * 0.62 + filament * 0.54);
  float loopLengthMask = loopEndMask * loopErosion * loopSurgePulse;

  float lengthMask = mix(risingLengthMask, loopLengthMask, isLoop);

  // Soft view-angle attenuation so overlapping additive ribbons stay silky from all angles
  vec3 viewDir = safeNormalizeFrag3(cameraPosition - vWorldPos, vec3(0.0, 0.0, 1.0));
  vec3 worldN = safeNormalizeFrag3(vWorldNormal, vec3(0.0, 1.0, 0.0));
  float facing = abs(dot(worldN, viewDir));
  float viewSoft = 0.48 + 0.52 * smoothstep(0.0, 0.65, facing);

  float intensityGain = clamp(uIntensity, 0.0, 2.0);
  float intensityPresence = smoothstep(0.0, 0.15, intensityGain);
  float alpha = clamp(widthMask * lengthMask * viewSoft * intensityPresence, 0.0, 1.0);
  if (alpha < 0.008) {
    discard;
  }

  // Physical blackbody temperature profile tuned into rich volcanic crimson -> molten orange -> solar gold
  // (0.14..0.76 so ribbons retain saturated fiery hues under ACESFilmic without washing out to white)
  float spineHeat = pow(max(1.0 - distCenter, 0.0001), 1.4);
  float heightCooling = mix(1.0 - t * 0.58, 0.72 + 0.2 * sin(t * 3.14159265), isLoop);
  float temperature =
    0.18 +
    spineHeat * 0.26 +
    heightCooling * 0.16 +
    filament * 0.18 +
    (turb - 0.5) * 0.14 +
    tempOffset * 0.8 +
    uSurge * 0.08 +
    vEnergy * 0.03;
  temperature = clamp(temperature, 0.14, 0.76);

  // Calibrated ~45% lower additive gain & tight molten orange-gold HDR cap for crisp bloom without whiteout
  vec3 plasmaColor = blackbodyColor(temperature);
  float faceWeight = gl_FrontFacing ? 1.0 : 0.72;
  float hdrScale =
    (0.32 + 0.22 * spineHeat + 0.24 * filament) *
    (0.54 + 0.34 * intensityGain + 0.26 * uSurge) *
    mix(1.0, 1.12, isLoop) *
    faceWeight;

  vec3 finalColor = min(plasmaColor * hdrScale, vec3(1.15, 0.65, 0.22));

  gl_FragColor = vec4(finalColor, alpha * 0.68);
}
`;

export function createFireRibbons(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'fire-flame-ribbons';

  const primaryGeometry = buildBatchedRibbonsGeometry(
    PRIMARY_HELICAL_SPECS.map(sampleRisingRibbon)
  );
  const solarArcsGeometry = buildBatchedRibbonsGeometry(
    SOLAR_ARC_SPECS.map(sampleRisingRibbon)
  );
  const filigreeGeometry = buildBatchedRibbonsGeometry(
    FILIGREE_WHIP_SPECS.map(sampleRisingRibbon)
  );
  const prominenceLoopsGeometry = buildBatchedRibbonsGeometry(
    PROMINENCE_LOOP_SPECS.map(sampleProminenceLoop)
  );

  const sharedMaterial = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms: {
      uFlowTime: { value: 0.0 },
      uIntensity: { value: 1.0 },
      uSurge: { value: 0.0 },
      uLocalPointer: { value: new THREE.Vector3(0.0, 2.0, 0.0) },
      uPointerStrength: { value: 0.0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const prominenceLoopsMesh = new THREE.Mesh(prominenceLoopsGeometry, sharedMaterial);
  prominenceLoopsMesh.name = 'fire-prominence-loops';
  prominenceLoopsMesh.renderOrder = 0;

  const primaryHelicalMesh = new THREE.Mesh(primaryGeometry, sharedMaterial);
  primaryHelicalMesh.name = 'fire-primary-helical-ribbons';
  primaryHelicalMesh.renderOrder = 1;

  const solarArcsMesh = new THREE.Mesh(solarArcsGeometry, sharedMaterial);
  solarArcsMesh.name = 'fire-solar-plasma-arcs';
  solarArcsMesh.renderOrder = 2;

  const filigreeMesh = new THREE.Mesh(filigreeGeometry, sharedMaterial);
  filigreeMesh.name = 'fire-filigree-plasma-whips';
  filigreeMesh.renderOrder = 3;

  group.add(prominenceLoopsMesh);
  group.add(primaryHelicalMesh);
  group.add(solarArcsMesh);
  group.add(filigreeMesh);

  // Pre-allocated scratch vector for zero per-frame allocations
  const localPointer = new THREE.Vector3();
  const fireAnchor = ELEMENT_ANCHORS.fire;

  let currentQuality: QualityTier = ctx.quality;
  let flowTime = 0.0;
  let lastStateTime = 0.0;
  let hasInitializedTime = false;
  let disposed = false;

  function applyQuality(quality: QualityTier): void {
    currentQuality = quality;
    // Balanced: 6 primary + 3 solar arcs + 3 prominence loops = 12 ribbons
    // High/Ultra: + 2 high-energy outer filigree whips = 14 ribbons
    filigreeMesh.visible = quality !== 'balanced';
  }

  applyQuality(ctx.quality);

  function update(state: ElementUpdateState): void {
    if (disposed) {
      return;
    }

    if (state.quality !== currentQuality) {
      applyQuality(state.quality);
    }

    // Speed-integrated monotonic flow time prevents phase jumps / backward spin on Surge or intensity changes
    const clampedIntensity = Math.max(0.0, Math.min(2.0, state.intensity));
    const clampedSurge = Math.max(0.0, state.surge);
    const flowRate = 0.76 + 0.24 * clampedIntensity + 0.58 * clampedSurge;

    if (!hasInitializedTime) {
      hasInitializedTime = true;
      flowTime = state.time;
    } else if (state.dt > 0.0) {
      flowTime += state.dt * flowRate;
    } else if (Math.abs(state.time - lastStateTime) > 1e-6) {
      // Deterministic time sync when scrubbed externally with dt === 0
      flowTime = state.time;
    }
    lastStateTime = state.time;

    sharedMaterial.uniforms.uFlowTime.value = flowTime;
    sharedMaterial.uniforms.uIntensity.value = state.intensity;
    sharedMaterial.uniforms.uSurge.value = state.surge;

    if (state.pointer.active && state.pointer.strength > 0.001) {
      localPointer.copy(state.pointer.worldPos).sub(fireAnchor);
      const distSq = localPointer.lengthSq();
      // Smooth local proximity falloff around the fire caldera
      const proximity = distSq < 49.0 ? Math.max(0.0, 1.0 - distSq / 49.0) : 0.0;
      (sharedMaterial.uniforms.uLocalPointer.value as THREE.Vector3).copy(localPointer);
      sharedMaterial.uniforms.uPointerStrength.value = state.pointer.strength * proximity;
    } else {
      sharedMaterial.uniforms.uPointerStrength.value = 0.0;
    }
  }

  function setQuality(quality: QualityTier): void {
    if (disposed) {
      return;
    }
    applyQuality(quality);
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    primaryGeometry.dispose();
    solarArcsGeometry.dispose();
    filigreeGeometry.dispose();
    prominenceLoopsGeometry.dispose();
    sharedMaterial.dispose();
    group.clear();
  }

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
