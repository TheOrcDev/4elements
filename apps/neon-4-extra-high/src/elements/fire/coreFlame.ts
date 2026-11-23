import * as THREE from 'three';
import { ELEMENT_ANCHORS } from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

const FLAME_BASE_Y = 0.35;
const TWO_PI = Math.PI * 2.0;

interface ShellProfileOptions {
  readonly baseRadius: number;
  readonly height: number;
  readonly radialSegments: number;
  readonly heightSegments: number;
  readonly baseFootRatio: number;
  readonly bellyHeight: number;
  readonly tipRatio: number;
  readonly taperPower: number;
  readonly fluteLobes: number;
  readonly fluteAmp: number;
  readonly secondaryLobes: number;
  readonly secondaryAmp: number;
  readonly fluteTwist: number;
  readonly phase: number;
}

interface SideTongueSpec {
  readonly baseAngle: number;
  readonly baseOffset: number;
  readonly flare: number;
  readonly inwardPull: number;
  readonly swirlArc: number;
  readonly radius: number;
  readonly height: number;
  readonly phase: number;
  readonly tempBias: number;
}

interface FlameShellUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: THREE.IUniform<number>;
  uFlowTime: THREE.IUniform<number>;
  uIntensity: THREE.IUniform<number>;
  uSurge: THREE.IUniform<number>;
  uHeightScale: THREE.IUniform<number>;
  uRadiusScale: THREE.IUniform<number>;
  uQualityLevel: THREE.IUniform<number>;
  uLocalPointer: THREE.IUniform<THREE.Vector3>;
  uPointerStrength: THREE.IUniform<number>;
  uLeanStrength: THREE.IUniform<number>;
  uTwistRate: THREE.IUniform<number>;
  uTwistSpeed: THREE.IUniform<number>;
  uNoiseFreq: THREE.IUniform<number>;
  uFlowSpeed: THREE.IUniform<number>;
  uDispAmp: THREE.IUniform<number>;
  uCurlAmp: THREE.IUniform<number>;
  uTipStretch: THREE.IUniform<number>;
  uFragFreq: THREE.IUniform<number>;
  uFragFlowSpeed: THREE.IUniform<number>;
  uFragTwist: THREE.IUniform<number>;
  uFragTwistSpeed: THREE.IUniform<number>;
  uErodeBottom: THREE.IUniform<number>;
  uErodeTop: THREE.IUniform<number>;
  uErodePower: THREE.IUniform<number>;
  uEdgePower: THREE.IUniform<number>;
  uTempBase: THREE.IUniform<number>;
  uCoolRate: THREE.IUniform<number>;
  uEdgeCool: THREE.IUniform<number>;
  uEmissionGain: THREE.IUniform<number>;
  uMaxHdr: THREE.IUniform<THREE.Vector3>;
  uCoreBlueMix: THREE.IUniform<number>;
}

interface CoreGlowUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: THREE.IUniform<number>;
  uFlowTime: THREE.IUniform<number>;
  uIntensity: THREE.IUniform<number>;
  uSurge: THREE.IUniform<number>;
  uHeightScale: THREE.IUniform<number>;
  uRadiusScale: THREE.IUniform<number>;
  uRaySteps: THREE.IUniform<number>;
  uLocalCameraPos: THREE.IUniform<THREE.Vector3>;
  uLocalPointer: THREE.IUniform<THREE.Vector3>;
  uPointerStrength: THREE.IUniform<number>;
  uSoftGlowMap: THREE.IUniform<THREE.Texture>;
}

const SIDE_TONGUE_SPECS: readonly SideTongueSpec[] = [
  {
    baseAngle: 0.24,
    baseOffset: 0.94,
    flare: 0.36,
    inwardPull: 0.56,
    swirlArc: 0.78,
    radius: 0.46,
    height: 3.9,
    phase: 0.0,
    tempBias: 0.05,
  },
  {
    baseAngle: 1.56,
    baseOffset: 1.12,
    flare: 0.32,
    inwardPull: 0.48,
    swirlArc: 0.92,
    radius: 0.42,
    height: 3.25,
    phase: 1.37,
    tempBias: -0.03,
  },
  {
    baseAngle: 2.74,
    baseOffset: 0.88,
    flare: 0.42,
    inwardPull: 0.62,
    swirlArc: 0.7,
    radius: 0.5,
    height: 4.3,
    phase: 2.61,
    tempBias: 0.07,
  },
  {
    baseAngle: 4.02,
    baseOffset: 1.16,
    flare: 0.28,
    inwardPull: 0.5,
    swirlArc: 0.86,
    radius: 0.4,
    height: 2.95,
    phase: 3.89,
    tempBias: -0.05,
  },
  {
    baseAngle: 5.26,
    baseOffset: 1.0,
    flare: 0.38,
    inwardPull: 0.58,
    swirlArc: 0.74,
    radius: 0.44,
    height: 3.58,
    phase: 5.14,
    tempBias: 0.02,
  },
];

function evalTeardropRadius(v: number, opts: ShellProfileOptions): number {
  const clampedV = Math.max(0.0, Math.min(1.0, v));
  const bellyT = Math.min(1.0, clampedV / Math.max(opts.bellyHeight, 0.05));
  const swell =
    opts.baseFootRatio +
    (1.0 - opts.baseFootRatio) * Math.sin(bellyT * Math.PI * 0.5);
  const taperT = Math.max(
    0.0,
    (clampedV - opts.bellyHeight) / Math.max(1.0 - opts.bellyHeight, 0.05)
  );
  const taper =
    clampedV <= opts.bellyHeight
      ? 1.0
      : Math.pow(Math.max(1.0 - taperT, 0.0), opts.taperPower);
  // Subtle S-waist inflection near mid-upper flame for organic sculptural flow
  const waist = 1.0 - 0.1 * Math.sin(clampedV * Math.PI) * clampedV;
  const r = opts.baseRadius * (opts.tipRatio + (1.0 - opts.tipRatio) * swell * taper * waist);
  return Math.max(r, opts.baseRadius * opts.tipRatio);
}

/**
 * Builds an organic fluted teardrop/spindle volumetric flame shell with
 * continuous analytical outward normals (zero seam discontinuity, zero pole NaN).
 */
function createSculptedFlameShellGeometry(
  opts: ShellProfileOptions
): THREE.BufferGeometry {
  const { radialSegments, heightSegments, height } = opts;
  const cols = radialSegments + 1;
  const rows = heightSegments + 1;
  const vertCount = cols * rows;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const phases = new Float32Array(vertCount);
  const tempBiases = new Float32Array(vertCount);

  const p0 = new THREE.Vector3();
  const pTPlus = new THREE.Vector3();
  const pTMinus = new THREE.Vector3();
  const pVPlus = new THREE.Vector3();
  const pVMinus = new THREE.Vector3();
  const dTheta = new THREE.Vector3();
  const dV = new THREE.Vector3();
  const nrm = new THREE.Vector3();

  const evalPoint = (theta: number, v: number, target: THREE.Vector3): void => {
    const baseR = evalTeardropRadius(v, opts);
    const fluteEnv = Math.sin(Math.min(1.0, Math.max(0.0, v)) * Math.PI);
    const primaryFlute =
      opts.fluteAmp *
      Math.sin(opts.fluteLobes * theta + v * opts.fluteTwist + opts.phase);
    const secondaryFlute =
      opts.secondaryAmp *
      Math.cos(
        opts.secondaryLobes * theta - v * opts.fluteTwist * 0.65 + opts.phase * 1.7
      );
    const r = baseR * (1.0 + (primaryFlute + secondaryFlute) * fluteEnv);
    target.set(Math.cos(theta) * r, v * height, Math.sin(theta) * r);
  };

  const epsT = 0.004;
  const epsV = 0.003;

  let idx = 0;
  for (let iv = 0; iv <= heightSegments; iv++) {
    const v = iv / heightSegments;
    const vMinus = Math.max(0.0, v - epsV);
    const vPlus = Math.min(1.0, v + epsV);

    for (let iu = 0; iu <= radialSegments; iu++) {
      const u = iu / radialSegments;
      const theta = u * TWO_PI;

      evalPoint(theta, v, p0);
      evalPoint(theta + epsT, v, pTPlus);
      evalPoint(theta - epsT, v, pTMinus);
      evalPoint(theta, vPlus, pVPlus);
      evalPoint(theta, vMinus, pVMinus);

      dTheta.subVectors(pTPlus, pTMinus);
      dV.subVectors(pVPlus, pVMinus);
      // (dP/dv) x (dP/dTheta) points strictly outward on (cos(theta), y, sin(theta))
      nrm.crossVectors(dV, dTheta);
      if (nrm.lengthSq() > 1e-10) {
        nrm.normalize();
      } else {
        nrm.set(Math.cos(theta), 0.15, Math.sin(theta)).normalize();
      }

      const i3 = idx * 3;
      positions[i3] = p0.x;
      positions[i3 + 1] = p0.y;
      positions[i3 + 2] = p0.z;

      normals[i3] = nrm.x;
      normals[i3 + 1] = nrm.y;
      normals[i3 + 2] = nrm.z;

      const i2 = idx * 2;
      uvs[i2] = u;
      uvs[i2 + 1] = v;

      phases[idx] = opts.phase;
      tempBiases[idx] = 0.0;
      idx++;
    }
  }

  const indices: number[] = [];
  for (let iv = 0; iv < heightSegments; iv++) {
    for (let iu = 0; iu < radialSegments; iu++) {
      const i00 = iv * cols + iu;
      const i10 = i00 + 1;
      const i01 = (iv + 1) * cols + iu;
      const i11 = i01 + 1;
      indices.push(i00, i01, i10);
      indices.push(i10, i01, i11);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute('aTempBias', new THREE.BufferAttribute(tempBiases, 1));
  geometry.setIndex(indices);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.0, 0), 7.5);
  return geometry;
}

/**
 * Builds all 5 asymmetric 3D curved side-tongue flame plumes merged into a single
 * BufferGeometry with per-tongue phase and temperature attributes (1 draw call).
 */
function createSideTonguesGeometry(
  specs: readonly SideTongueSpec[],
  radialSegments: number,
  heightSegments: number
): THREE.BufferGeometry {
  const cols = radialSegments + 1;
  const rows = heightSegments + 1;
  const vertsPerTongue = cols * rows;
  const totalVerts = vertsPerTongue * specs.length;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const phases = new Float32Array(totalVerts);
  const tempBiases = new Float32Array(totalVerts);
  const indices: number[] = [];

  const spine0 = new THREE.Vector3();
  const spineMinus = new THREE.Vector3();
  const spinePlus = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const refOut = new THREE.Vector3();
  const binormal = new THREE.Vector3();
  const frameNormal = new THREE.Vector3();

  const p0 = new THREE.Vector3();
  const pPhiPlus = new THREE.Vector3();
  const pPhiMinus = new THREE.Vector3();
  const pVPlus = new THREE.Vector3();
  const pVMinus = new THREE.Vector3();
  const dPhi = new THREE.Vector3();
  const dV = new THREE.Vector3();
  const nrm = new THREE.Vector3();

  const evalSpine = (
    spec: SideTongueSpec,
    v: number,
    target: THREE.Vector3
  ): number => {
    const cv = Math.max(0.0, Math.min(1.0, v));
    const angle = spec.baseAngle + spec.swirlArc * Math.pow(cv, 1.15);
    const radialDist =
      spec.baseOffset +
      spec.flare * Math.sin(cv * Math.PI * 0.85) -
      spec.inwardPull * Math.pow(cv, 1.3);
    target.set(
      Math.cos(angle) * radialDist,
      cv * spec.height,
      Math.sin(angle) * radialDist
    );
    return angle;
  };

  const evalTonguePoint = (
    spec: SideTongueSpec,
    phi: number,
    v: number,
    target: THREE.Vector3
  ): void => {
    const cv = Math.max(0.0, Math.min(1.0, v));
    const epsSpine = 0.004;
    const angle = evalSpine(spec, cv, spine0);
    evalSpine(spec, Math.max(0.0, cv - epsSpine), spineMinus);
    evalSpine(spec, Math.min(1.0, cv + epsSpine), spinePlus);

    tangent.subVectors(spinePlus, spineMinus);
    if (tangent.lengthSq() > 1e-10) {
      tangent.normalize();
    } else {
      tangent.set(0, 1, 0);
    }

    refOut.set(Math.cos(angle), 0.0, Math.sin(angle));
    binormal.crossVectors(tangent, refOut);
    if (binormal.lengthSq() > 1e-10) {
      binormal.normalize();
    } else {
      binormal.set(-Math.sin(angle), 0.0, Math.cos(angle));
    }
    frameNormal.crossVectors(binormal, tangent).normalize();

    // Sculpted side-tongue cross-section: thick glowing root, billowing lower belly, tapering whip tip
    const swell = 0.62 + 0.38 * Math.sin(Math.min(1.0, cv / 0.24) * Math.PI * 0.5);
    const taper =
      cv <= 0.22
        ? 1.0
        : Math.pow(Math.max(1.0 - (cv - 0.22) / 0.78, 0.0), 1.25);
    const flute =
      1.0 + 0.14 * Math.sin(3.0 * phi + cv * 3.1 + spec.phase) * Math.sin(cv * Math.PI);
    const rTube = spec.radius * (0.04 + 0.96 * swell * taper) * flute;

    const radialComp = rTube * 0.84 * Math.cos(phi);
    const tangentComp = rTube * 1.18 * Math.sin(phi);

    target
      .copy(spine0)
      .addScaledVector(frameNormal, radialComp)
      .addScaledVector(binormal, tangentComp);
  };

  const epsPhi = 0.005;
  const epsV = 0.004;

  let baseVertOffset = 0;
  for (let s = 0; s < specs.length; s++) {
    const spec = specs[s];
    let localIdx = 0;

    for (let iv = 0; iv <= heightSegments; iv++) {
      const v = iv / heightSegments;
      const vMinus = Math.max(0.0, v - epsV);
      const vPlus = Math.min(1.0, v + epsV);

      for (let iu = 0; iu <= radialSegments; iu++) {
        const u = iu / radialSegments;
        const phi = u * TWO_PI;

        evalTonguePoint(spec, phi, v, p0);
        evalTonguePoint(spec, phi + epsPhi, v, pPhiPlus);
        evalTonguePoint(spec, phi - epsPhi, v, pPhiMinus);
        evalTonguePoint(spec, phi, vPlus, pVPlus);
        evalTonguePoint(spec, phi, vMinus, pVMinus);

        dPhi.subVectors(pPhiPlus, pPhiMinus);
        dV.subVectors(pVPlus, pVMinus);
        // (dP/dPhi) x (dP/dv) points strictly outward in (frameNormal, binormal, tangent)
        nrm.crossVectors(dPhi, dV);
        if (nrm.lengthSq() > 1e-10) {
          nrm.normalize();
        } else {
          nrm.set(0, 1, 0);
        }

        const globalIdx = baseVertOffset + localIdx;
        const i3 = globalIdx * 3;
        positions[i3] = p0.x;
        positions[i3 + 1] = p0.y;
        positions[i3 + 2] = p0.z;

        normals[i3] = nrm.x;
        normals[i3 + 1] = nrm.y;
        normals[i3 + 2] = nrm.z;

        const i2 = globalIdx * 2;
        uvs[i2] = u;
        uvs[i2 + 1] = v;

        phases[globalIdx] = spec.phase;
        tempBiases[globalIdx] = spec.tempBias;
        localIdx++;
      }
    }

    for (let iv = 0; iv < heightSegments; iv++) {
      for (let iu = 0; iu < radialSegments; iu++) {
        const i00 = baseVertOffset + iv * cols + iu;
        const i10 = i00 + 1;
        const i01 = baseVertOffset + (iv + 1) * cols + iu;
        const i11 = i01 + 1;
        indices.push(i00, i10, i01);
        indices.push(i10, i11, i01);
      }
    }

    baseVertOffset += vertsPerTongue;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute('aTempBias', new THREE.BufferAttribute(tempBiases, 1));
  geometry.setIndex(indices);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2.8, 0), 7.5);
  return geometry;
}

const FLAME_SHELL_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

attribute float aPhase;
attribute float aTempBias;

uniform float uTime;
uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uHeightScale;
uniform float uRadiusScale;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;
uniform float uLeanStrength;
uniform float uTwistRate;
uniform float uTwistSpeed;
uniform float uNoiseFreq;
uniform float uFlowSpeed;
uniform float uDispAmp;
uniform float uCurlAmp;
uniform float uTipStretch;

varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vWorldNormal;
varying float vHeight;
varying float vNoiseVal;
varying float vPhase;
varying float vTempBias;
varying float vPointerProx;

mat2 cfRot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

void main() {
  float h = clamp(uv.y, 0.0, 1.0);
  vHeight = h;
  vPhase = aPhase;
  vTempBias = aTempBias;

  vec3 pos = position;
  pos.x *= uRadiusScale;
  pos.z *= uRadiusScale;
  pos.y *= uHeightScale;

  vec3 nrm = normal;
  nrm.x /= max(uRadiusScale, 0.25);
  nrm.z /= max(uRadiusScale, 0.25);
  nrm.y /= max(uHeightScale, 0.25);
  float nLen = length(nrm);
  nrm = nLen > 0.0001 ? (nrm / nLen) : vec3(0.0, 1.0, 0.0);

  // Organic helical twist rising with height (phase-continuous accumulated clock)
  float twistAngle = h * uTwistRate - uFlowTime * uTwistSpeed + aPhase * 0.45;
  mat2 twistMat = cfRot2(twistAngle);
  pos.xz = twistMat * pos.xz;
  nrm.xz = twistMat * nrm.xz;

  // Interactive pointer thermal draft: bends gracefully away & swirls around pointer
  float ptrDist3D = length(uLocalPointer - vec3(0.0, 1.75 * uHeightScale, 0.0));
  float ptrProx = uPointerStrength * (1.0 - smoothstep(0.55, 5.8, ptrDist3D));
  vPointerProx = ptrProx;

  // Multi-octave upward-scrolling 3D simplex + curl-noise displacement (zero phase jumps on Surge)
  float intensityMotion = 0.72 + 0.28 * clamp(uIntensity, 0.0, 1.5);
  float surgeBoost = intensityMotion * (1.0 + uSurge * 0.32 + ptrProx * 0.25);
  float flowT = uFlowTime * uFlowSpeed;

  vec3 sampleP = pos * uNoiseFreq;
  sampleP.xz = cfRot2(h * 1.45 - uFlowTime * 0.48) * sampleP.xz;
  sampleP.y -= flowT;
  sampleP += vec3(aPhase * 3.7, aPhase * 1.9, aPhase * 2.3);

  vec3 curlVec = curlNoise3(sampleP * 0.55 + vec3(0.0, -flowT * 0.28, aPhase * 1.3));
  // Softly bound curl vector magnitude so turbulence stays sculptural and never spikes
  float curlMag = length(curlVec);
  vec3 boundedCurl = curlVec / (1.0 + curlMag * 0.55);

  float nLow = snoise3(sampleP + boundedCurl * 0.38);
  float nHigh = snoise3(sampleP * 2.15 + vec3(9.4, -flowT * 0.85, -4.7));
  float combinedNoise = nLow * 0.68 + nHigh * 0.32;
  vNoiseVal = combinedNoise;

  // Keep magma base firmly anchored, unleash billowing tongues & torn tips upward
  float anchorMask = smoothstep(0.0, 0.12, h);
  float bodyMask = anchorMask * pow(max(h, 0.0001), 0.65);
  float tipMask = smoothstep(0.24, 0.96, h);

  // Subtle azimuthal billowing waves for richer 3D tongue silhouettes (NaN-safe atan guard)
  float xzMag = length(pos.xz);
  float theta = xzMag > 0.0001 ? atan(pos.z, pos.x) : 0.0;
  float tongueWave = sin(theta * 3.0 - h * 4.5 + uFlowTime * 2.6 + aPhase * 2.1) * 0.5 + 0.5;

  pos += nrm * (combinedNoise * uDispAmp * bodyMask * surgeBoost);
  pos += boundedCurl * (uCurlAmp * bodyMask * surgeBoost);
  // Upward racing flame tips that lick & stretch dynamically
  pos.y += max(0.0, combinedNoise + 0.35 * tongueWave) * uTipStretch * tipMask * (1.0 + uSurge * 0.38);

  // Apply thermal pointer lean & tangential vortex swirl
  if (ptrProx > 0.001) {
    vec2 toPtr = uLocalPointer.xz;
    float xzLen = length(toPtr);
    vec2 awayDir = xzLen > 0.08 ? (-toPtr / xzLen) : vec2(1.0, 0.0);
    vec2 swirlDir = vec2(-awayDir.y, awayDir.x);
    float bendProfile = h * h * (0.45 + 0.55 * smoothstep(0.05, 0.85, h));
    vec2 leanXZ = (awayDir * 0.82 + swirlDir * 0.56) * ptrProx * uLeanStrength * bendProfile;
    pos.xz += leanXZ;
    // Slight subtle lift from thermal draft
    pos.y += ptrProx * 0.22 * h;
  }

  // Gently perturb normal with curl turbulence so Fresnel edge shading ripples organically
  vec3 pertNrm = nrm + boundedCurl * (0.28 * bodyMask);
  float pnLen = length(pertNrm);
  pertNrm = pnLen > 0.0001 ? (pertNrm / pnLen) : nrm;

  vLocalPos = pos;
  vec4 worldPosition = modelMatrix * vec4(pos, 1.0);
  vWorldPos = worldPosition.xyz;

  // Transform normal safely into world space (group has rigid transform)
  vec3 wNrm = (modelMatrix * vec4(pertNrm, 0.0)).xyz;
  float wnLen = length(wNrm);
  vWorldNormal = wnLen > 0.0001 ? (wNrm / wnLen) : vec3(0.0, 1.0, 0.0);

  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const FLAME_SHELL_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uQualityLevel;
uniform float uFragFreq;
uniform float uFragFlowSpeed;
uniform float uFragTwist;
uniform float uFragTwistSpeed;
uniform float uErodeBottom;
uniform float uErodeTop;
uniform float uErodePower;
uniform float uEdgePower;
uniform float uTempBase;
uniform float uCoolRate;
uniform float uEdgeCool;
uniform float uEmissionGain;
uniform vec3 uMaxHdr;
uniform float uCoreBlueMix;

varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vWorldNormal;
varying float vHeight;
varying float vNoiseVal;
varying float vPhase;
varying float vTempBias;
varying float vPointerProx;

mat2 cfRot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

void main() {
  float intensityVis = smoothstep(0.0, 0.12, uIntensity);
  if (intensityVis <= 0.001) {
    discard;
  }

  float h = clamp(vHeight, 0.0, 1.0);
  float flowScroll = uFlowTime * uFragFlowSpeed;

  // Continuous 3D spiral-twisted sampling coordinates (ZERO cylindrical UV seam, zero Surge phase jump!)
  vec3 p = vLocalPos;
  p.xz = cfRot2(h * uFragTwist - uFlowTime * uFragTwistSpeed + vPhase * 0.6) * p.xz;

  vec3 q = p * uFragFreq + vec3(vPhase * 5.3, -flowScroll, vPhase * 3.7);

  // Domain warp for turbulent billowing combustion eddies
  vec3 warp = vec3(
    snoise3(q * 0.72 + vec3(2.4, -uFlowTime * 0.75, 1.1)),
    snoise3(q * 0.72 + vec3(-3.8, -uFlowTime * 1.05, 5.2)),
    snoise3(q * 0.72 + vec3(1.9, -uFlowTime * 0.85, -4.6))
  );

  vec3 warpedQ = q + warp * (0.58 + uSurge * 0.12);
  float fbmRaw = fbm3(warpedQ);
  // Normalize standard signed FBM (~[-0.85, 0.85]) cleanly into [0, 1]
  float fbmNorm = clamp(fbmRaw * 0.58 + 0.5, 0.0, 1.0);

  float ridgeRaw = ridgedFbm3(warpedQ * 1.18 + vec3(0.0, -uFlowTime * 0.65, 0.0));
  float ridgeNorm = clamp(ridgeRaw, 0.0, 1.0);

  // Extra fine crackling filament detail on High & Ultra quality tiers
  float microFlame = 0.0;
  if (uQualityLevel > 0.5) {
    float nMicro = snoise3(warpedQ * 2.45 + vec3(0.0, -uFlowTime * 1.9, vPhase));
    microFlame = nMicro * (0.09 + 0.04 * clamp(uQualityLevel - 1.0, 0.0, 1.0));
  }

  // Silky volumetric Fresnel edge attenuation (erases solid cone silhouette!)
  vec3 viewVec = cameraPosition - vWorldPos;
  float vLen = length(viewVec);
  vec3 V = vLen > 0.0001 ? (viewVec / vLen) : vec3(0.0, 0.0, 1.0);
  float nLen = length(vWorldNormal);
  vec3 N = nLen > 0.0001 ? (vWorldNormal / nLen) : vec3(0.0, 1.0, 0.0);

  float ndotv = abs(dot(N, V));
  // Modulate grazing angle organically with billowing fire noise
  float ndotvOrganic = clamp(ndotv + (fbmNorm - 0.5) * 0.22, 0.0, 1.0);
  float volumetricEdge = pow(max(ndotvOrganic, 0.0001), uEdgePower);

  // Progressive vertical erosion: dense roaring combustion near magma, tearing into licking tongues at top
  float flameField = fbmNorm * 0.64 + ridgeNorm * 0.36 + vNoiseVal * 0.18 + microFlame;
  float erodeThreshold = mix(uErodeBottom, uErodeTop, pow(max(h, 0.0001), uErodePower));
  // Surge feeds richer fuel higher up the column
  erodeThreshold -= uSurge * 0.08 + vPointerProx * 0.04;

  float erosionMask = smoothstep(erodeThreshold - 0.16, erodeThreshold + 0.24, flameField);

  // Soft magma root feather + clean tip fadeout (strictly ascending smoothstep edges!)
  float rootFade = smoothstep(0.0, 0.038, h);
  float tipFade = 1.0 - smoothstep(0.76, 1.0, h);

  // Damp back-faces strongly so 4 DoubleSide additive shells stay sculpted without whiteout stacking
  float facingWeight = gl_FrontFacing ? 1.0 : 0.3;

  float alpha = erosionMask * volumetricEdge * rootFade * tipFade * facingWeight * intensityVis;
  if (alpha <= 0.002) {
    discard;
  }

  // Live multi-frequency thermal flicker
  float flicker =
    0.94 +
    0.04 * sin(uTime * 11.4 + vPhase * 13.7 + h * 4.2) +
    0.03 * cos(uTime * 17.8 - h * 7.5 + vPhase * 5.1);

  // Physical temperature profile: hottest at bottom-center ridges, cooling to molten orange & deep crimson tips
  float temp =
    uTempBase -
    h * uCoolRate +
    ridgeNorm * 0.24 +
    (fbmNorm - 0.5) * 0.22 +
    vNoiseVal * 0.1 +
    vTempBias -
    (1.0 - ndotv) * uEdgeCool +
    uSurge * 0.12 +
    vPointerProx * 0.08;

  // Boost hot filaments near bottom ignition zone
  float ignitionZone = (1.0 - smoothstep(0.04, 0.38, h)) * ridgeNorm;
  temp += ignitionZone * 0.15;

  float tClamped = clamp(temp, 0.03, 0.86);
  vec3 fireColor = blackbodyColor(tClamped);

  // Blue-channel whiteout intentionally suppressed (uCoreBlueMix = 0.0) for pure volcanic crimson/tangerine/gold
  if (uCoreBlueMix > 0.001) {
    float hotZone =
      (1.0 - smoothstep(0.03, 0.34, h)) *
      smoothstep(0.68, 0.86, tClamped) *
      smoothstep(0.32, 0.85, ndotv);
    vec3 liquidGold = vec3(1.65, 1.02, 0.22);
    fireColor = mix(fireColor, liquidGold, hotZone * uCoreBlueMix);
  }

  // Deepen translucent cooling tips toward glowing volcanic crimson so color richness survives ACES
  float crimsonTip = smoothstep(0.42, 0.9, h) * (1.0 - smoothstep(0.2, 0.65, tClamped));
  fireColor = mix(fireColor, fireColor * vec3(1.22, 0.48, 0.18), crimsonTip * 0.55);

  // Calibrated HDR radiance budget (asymmetric RGB cap keeps liquid gold/tangerine/crimson under ACES)
  float powerScale =
    uEmissionGain *
    flicker *
    (0.62 + 0.38 * clamp(uIntensity, 0.0, 1.45)) *
    (1.0 + uSurge * 0.22 + vPointerProx * 0.12);

  vec3 radiance = fireColor * alpha * powerScale;
  radiance = min(radiance, uMaxHdr);

  gl_FragColor = vec4(radiance, 1.0);
}
`;

const CORE_GLOW_VERTEX_SHADER = /* glsl */ `
uniform float uHeightScale;
uniform float uRadiusScale;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

varying vec3 vLocalPos;
varying vec3 vCenter;
varying vec3 vEllipRadii;

void main() {
  // Subtle pointer lean matching the inner plasma core
  float ptrDist3D = length(uLocalPointer - vec3(0.0, 1.75 * uHeightScale, 0.0));
  float ptrProx = uPointerStrength * (1.0 - smoothstep(0.55, 5.8, ptrDist3D));

  vec2 leanXZ = vec2(0.0, 0.0);
  if (ptrProx > 0.001) {
    vec2 toPtr = uLocalPointer.xz;
    float xzLen = length(toPtr);
    vec2 awayDir = xzLen > 0.08 ? (-toPtr / xzLen) : vec2(1.0, 0.0);
    vec2 swirlDir = vec2(-awayDir.y, awayDir.x);
    leanXZ = (awayDir * 0.82 + swirlDir * 0.56) * ptrProx * 0.26;
  }

  vec3 centerLocal = vec3(leanXZ.x, 1.68 * uHeightScale, leanXZ.y);
  vec3 ellipR = vec3(1.18 * uRadiusScale, 1.78 * uHeightScale, 1.18 * uRadiusScale);

  // Camera-facing spherical billboard axes derived cleanly in local space from modelViewMatrix rows
  vec3 camRight = vec3(modelViewMatrix[0][0], modelViewMatrix[1][0], modelViewMatrix[2][0]);
  vec3 camUp = vec3(modelViewMatrix[0][1], modelViewMatrix[1][1], modelViewMatrix[2][1]);
  float rLen = length(camRight);
  float uLen = length(camUp);
  camRight = rLen > 0.0001 ? (camRight / rLen) : vec3(1.0, 0.0, 0.0);
  camUp = uLen > 0.0001 ? (camUp / uLen) : vec3(0.0, 1.0, 0.0);

  // Generous bounding radius so the full 3D ellipsoid is always covered from every angle (including top-down)
  float bbRadius = max(ellipR.x, ellipR.y) * 1.28;
  vec3 localPos =
    centerLocal +
    camRight * (position.x * bbRadius * 2.0) +
    camUp * (position.y * bbRadius * 2.0);

  vLocalPos = localPos;
  vCenter = centerLocal;
  vEllipRadii = ellipR;

  gl_Position = projectionMatrix * modelViewMatrix * vec4(localPos, 1.0);
}
`;

const CORE_GLOW_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uHeightScale;
uniform float uRadiusScale;
uniform float uRaySteps;
uniform vec3 uLocalCameraPos;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;
uniform sampler2D uSoftGlowMap;

varying vec3 vLocalPos;
varying vec3 vCenter;
varying vec3 vEllipRadii;

mat2 cfRot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

float cfHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  float intensityVis = smoothstep(0.0, 0.12, uIntensity);
  if (intensityVis <= 0.001) {
    discard;
  }

  vec3 ro = uLocalCameraPos;
  vec3 rayVec = vLocalPos - ro;
  float rayLen = length(rayVec);
  if (rayLen <= 0.0001) {
    discard;
  }
  vec3 rd = rayVec / rayLen;

  // Analytic ray-ellipsoid intersection in local space
  vec3 safeR = max(vEllipRadii, vec3(0.05));
  vec3 o = (ro - vCenter) / safeR;
  vec3 d = rd / safeR;

  float a = dot(d, d);
  float b = dot(o, d);
  float c = dot(o, o) - 1.0;
  float disc = b * b - a * c;
  if (disc <= 0.0) {
    discard;
  }

  float sqrtDisc = sqrt(disc);
  float tNear = max((-b - sqrtDisc) / max(a, 0.0001), 0.0);
  float tFar = (-b + sqrtDisc) / max(a, 0.0001);
  if (tFar <= tNear) {
    discard;
  }

  float steps = clamp(uRaySteps, 4.0, 12.0);
  float dt = (tFar - tNear) / steps;
  float jitter = cfHash12(gl_FragCoord.xy + vec2(fract(uTime * 1.37) * 53.0, 17.0));

  float ptrDist3D = length(uLocalPointer - vec3(0.0, 1.75 * uHeightScale, 0.0));
  float ptrProx = uPointerStrength * (1.0 - smoothstep(0.55, 5.8, ptrDist3D));
  vec2 leanDir = vec2(0.0, 0.0);
  if (ptrProx > 0.001) {
    vec2 toPtr = uLocalPointer.xz;
    float xzLen = length(toPtr);
    vec2 awayDir = xzLen > 0.08 ? (-toPtr / xzLen) : vec2(1.0, 0.0);
    vec2 swirlDir = vec2(-awayDir.y, awayDir.x);
    leanDir = (awayDir * 0.82 + swirlDir * 0.56) * ptrProx * 0.65;
  }

  vec3 accumLight = vec3(0.0);
  float transmittance = 1.0;
  float colHeight = 3.25 * uHeightScale;
  float flowScroll = uFlowTime * 2.35;

  for (int i = 0; i < 12; i++) {
    if (float(i) >= steps) {
      break;
    }

    float t = tNear + (float(i) + jitter) * dt;
    vec3 p = ro + rd * t;

    // Normalized vertical coordinate inside the flame heart (strictly zero below magma y = 0)
    float hRaw = p.y / max(colHeight, 0.2);
    float h = clamp(hRaw, 0.0, 1.0);

    // Undo pointer lean so the volumetric plasma tracks inside the bending flame shells
    vec3 pAdj = p;
    pAdj.xz -= leanDir * (h * h);

    // Sculpted 3D teardrop core radius profile
    float belly = sin(clamp(h * 1.45, 0.0, 1.0) * 3.14159265);
    float targetR =
      (0.54 + 0.42 * belly) *
      pow(max(1.0 - h, 0.0001), 0.72) *
      uRadiusScale;
    float radialNorm = length(pAdj.xz) / max(targetR, 0.08);

    // Spiral-twisted upward 3D turbulence inside the volumetric heart
    vec3 np = pAdj * 1.45;
    np.xz = cfRot2(h * 2.2 - uFlowTime * 0.95) * np.xz;
    np.y -= flowScroll;

    float n1 = snoise3(np);
    float n2 = snoise3(np * 2.1 + vec3(4.3, -uFlowTime * 1.4, -2.7));
    float turb = (n1 * 0.68 + n2 * 0.32) * 0.5 + 0.5;

    float radialMask = 1.0 - smoothstep(0.12, 1.08, radialNorm - (turb - 0.5) * 0.35);
    float vertMask = smoothstep(0.0, 0.06, hRaw) * (1.0 - smoothstep(0.68, 1.0, hRaw));
    float density = radialMask * vertMask * (0.42 + 0.85 * turb);

    if (density > 0.005) {
      float temp = clamp(
        0.68 - h * 0.46 - radialNorm * 0.26 + (turb - 0.5) * 0.22 + uSurge * 0.08,
        0.08,
        0.82
      );
      vec3 sampleCol = blackbodyColor(temp);

      float stepAlpha = density * dt * 0.42;
      accumLight += sampleCol * stepAlpha * transmittance;
      transmittance *= exp(-density * dt * 0.72);
    }
  }

  // Smooth soft interior heart halo driven by ellipsoid optical depth (zero hard quad edges)
  float opticalChord = clamp((tFar - tNear) / max(safeR.x * 2.0, 0.2), 0.0, 1.0);
  vec2 glowUv = vec2(0.5 + (1.0 - opticalChord) * 0.45, 0.5);
  vec4 softSample = texture2D(uSoftGlowMap, glowUv);
  float softTex = softSample.r * softSample.a;
  float haloStrength = pow(max(opticalChord, 0.0001), 1.85) * (0.42 + 0.58 * softTex);
  vec3 heartHalo = blackbodyColor(clamp(0.52 + uSurge * 0.08, 0.0, 0.76)) * haloStrength * 0.24;

  float flicker = 0.95 + 0.05 * sin(uTime * 9.7 + 1.3) * cos(uTime * 6.3);
  float gain =
    flicker *
    intensityVis *
    (0.65 + 0.35 * clamp(uIntensity, 0.0, 1.45)) *
    (1.0 + uSurge * 0.22);

  vec3 finalRadiance = (accumLight * 0.66 + heartHalo) * gain * 0.4;
  finalRadiance = min(finalRadiance, vec3(0.52, 0.22, 0.04));

  gl_FragColor = vec4(finalRadiance, 1.0);
}
`;

function qualityToLevel(quality: QualityTier): number {
  if (quality === 'ultra') {
    return 2.0;
  }
  if (quality === 'high') {
    return 1.0;
  }
  return 0.0;
}

function qualityToRaySteps(quality: QualityTier): number {
  if (quality === 'ultra') {
    return 12.0;
  }
  if (quality === 'high') {
    return 9.0;
  }
  return 6.0;
}

function createFlameShellMaterial(
  config: {
    qualityLevel: number;
    leanStrength: number;
    twistRate: number;
    twistSpeed: number;
    noiseFreq: number;
    flowSpeed: number;
    dispAmp: number;
    curlAmp: number;
    tipStretch: number;
    fragFreq: number;
    fragFlowSpeed: number;
    fragTwist: number;
    fragTwistSpeed: number;
    erodeBottom: number;
    erodeTop: number;
    erodePower: number;
    edgePower: number;
    tempBase: number;
    coolRate: number;
    edgeCool: number;
    emissionGain: number;
    maxHdr: readonly [number, number, number];
    coreBlueMix: number;
  },
  sharedPointer: THREE.Vector3
): THREE.ShaderMaterial {
  const uniforms: FlameShellUniforms = {
    uTime: { value: 0.0 },
    uFlowTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uHeightScale: { value: 1.0 },
    uRadiusScale: { value: 1.0 },
    uQualityLevel: { value: config.qualityLevel },
    uLocalPointer: { value: sharedPointer },
    uPointerStrength: { value: 0.0 },
    uLeanStrength: { value: config.leanStrength },
    uTwistRate: { value: config.twistRate },
    uTwistSpeed: { value: config.twistSpeed },
    uNoiseFreq: { value: config.noiseFreq },
    uFlowSpeed: { value: config.flowSpeed },
    uDispAmp: { value: config.dispAmp },
    uCurlAmp: { value: config.curlAmp },
    uTipStretch: { value: config.tipStretch },
    uFragFreq: { value: config.fragFreq },
    uFragFlowSpeed: { value: config.fragFlowSpeed },
    uFragTwist: { value: config.fragTwist },
    uFragTwistSpeed: { value: config.fragTwistSpeed },
    uErodeBottom: { value: config.erodeBottom },
    uErodeTop: { value: config.erodeTop },
    uErodePower: { value: config.erodePower },
    uEdgePower: { value: config.edgePower },
    uTempBase: { value: config.tempBase },
    uCoolRate: { value: config.coolRate },
    uEdgeCool: { value: config.edgeCool },
    uEmissionGain: { value: config.emissionGain },
    uMaxHdr: {
      value: new THREE.Vector3(
        config.maxHdr[0],
        config.maxHdr[1],
        config.maxHdr[2]
      ),
    },
    uCoreBlueMix: { value: config.coreBlueMix },
  };

  return new THREE.ShaderMaterial({
    vertexShader: FLAME_SHELL_VERTEX_SHADER,
    fragmentShader: FLAME_SHELL_FRAGMENT_SHADER,
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}

export function createFireCoreFlame(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'fire-core-flame';

  const initialQualityLevel = qualityToLevel(ctx.quality);
  const initialRaySteps = qualityToRaySteps(ctx.quality);

  // Pre-allocated scratch math objects (strictly zero per-frame allocations)
  const invWorldMatrix = new THREE.Matrix4();
  const rawLocalPointer = new THREE.Vector3(0.0, 2.0, 0.0);
  const smoothedLocalPointer = new THREE.Vector3(0.0, 2.0, 0.0);
  const localCameraPos = new THREE.Vector3(0.0, 3.5, 9.0);
  let smoothedPointerStrength = 0.0;
  let flowTime = 0.0;

  // 1. Inner Blinding Plasma Core (r = 0.65, height = 3.0, blue-white -> blinding solar-gold HDR > 2.4)
  const innerCoreGeo = createSculptedFlameShellGeometry({
    baseRadius: 0.65,
    height: 3.0,
    radialSegments: 44,
    heightSegments: 38,
    baseFootRatio: 0.66,
    bellyHeight: 0.22,
    tipRatio: 0.045,
    taperPower: 1.38,
    fluteLobes: 4.0,
    fluteAmp: 0.09,
    secondaryLobes: 3.0,
    secondaryAmp: 0.04,
    fluteTwist: 2.3,
    phase: 0.4,
  });

  const innerCoreMat = createFlameShellMaterial(
    {
      qualityLevel: initialQualityLevel,
      leanStrength: 0.72,
      twistRate: 2.3,
      twistSpeed: 1.15,
      noiseFreq: 1.45,
      flowSpeed: 3.1,
      dispAmp: 0.16,
      curlAmp: 0.11,
      tipStretch: 0.44,
      fragFreq: 1.85,
      fragFlowSpeed: 3.4,
      fragTwist: 2.4,
      fragTwistSpeed: 1.25,
      erodeBottom: 0.06,
      erodeTop: 0.62,
      erodePower: 1.2,
      edgePower: 0.9,
      tempBase: 0.78,
      coolRate: 0.38,
      edgeCool: 0.18,
      emissionGain: 0.36,
      maxHdr: [1.45, 0.78, 0.18],
      coreBlueMix: 0.0,
    },
    smoothedLocalPointer
  );

  const innerCoreMesh = new THREE.Mesh(innerCoreGeo, innerCoreMat);
  innerCoreMesh.name = 'fire-inner-plasma-core';
  innerCoreMesh.position.y = FLAME_BASE_Y;
  innerCoreMesh.renderOrder = 4;
  group.add(innerCoreMesh);

  // 2. Primary Sculpted Flame Crown (r = 1.45, height = 4.6, billowing twisting sculpted tongues)
  const primaryCrownGeo = createSculptedFlameShellGeometry({
    baseRadius: 1.45,
    height: 4.6,
    radialSegments: 68,
    heightSegments: 56,
    baseFootRatio: 0.6,
    bellyHeight: 0.2,
    tipRatio: 0.036,
    taperPower: 1.28,
    fluteLobes: 5.0,
    fluteAmp: 0.14,
    secondaryLobes: 3.0,
    secondaryAmp: 0.06,
    fluteTwist: 2.9,
    phase: 1.65,
  });

  const primaryCrownMat = createFlameShellMaterial(
    {
      qualityLevel: initialQualityLevel,
      leanStrength: 1.05,
      twistRate: 2.05,
      twistSpeed: 0.85,
      noiseFreq: 0.98,
      flowSpeed: 2.45,
      dispAmp: 0.36,
      curlAmp: 0.23,
      tipStretch: 0.66,
      fragFreq: 1.28,
      fragFlowSpeed: 2.65,
      fragTwist: 1.95,
      fragTwistSpeed: 0.9,
      erodeBottom: 0.15,
      erodeTop: 0.72,
      erodePower: 1.02,
      edgePower: 1.24,
      tempBase: 0.6,
      coolRate: 0.56,
      edgeCool: 0.26,
      emissionGain: 0.26,
      maxHdr: [1.15, 0.48, 0.08],
      coreBlueMix: 0.0,
    },
    smoothedLocalPointer
  );

  const primaryCrownMesh = new THREE.Mesh(primaryCrownGeo, primaryCrownMat);
  primaryCrownMesh.name = 'fire-primary-flame-crown';
  primaryCrownMesh.position.y = FLAME_BASE_Y;
  primaryCrownMesh.renderOrder = 2;
  group.add(primaryCrownMesh);

  // 3. Outer Crimson-Gold Flame Mantle (r = 1.65, height = 5.05 -> y = 5.40 idle, 6.41 on Surge)
  const outerMantleGeo = createSculptedFlameShellGeometry({
    baseRadius: 1.65,
    height: 5.05,
    radialSegments: 56,
    heightSegments: 48,
    baseFootRatio: 0.68,
    bellyHeight: 0.17,
    tipRatio: 0.038,
    taperPower: 1.22,
    fluteLobes: 7.0,
    fluteAmp: 0.16,
    secondaryLobes: 4.0,
    secondaryAmp: 0.07,
    fluteTwist: 3.35,
    phase: 3.4,
  });

  const outerMantleMat = createFlameShellMaterial(
    {
      qualityLevel: initialQualityLevel,
      leanStrength: 1.24,
      twistRate: 1.85,
      twistSpeed: 0.68,
      noiseFreq: 0.84,
      flowSpeed: 2.05,
      dispAmp: 0.42,
      curlAmp: 0.28,
      tipStretch: 0.52,
      fragFreq: 1.08,
      fragFlowSpeed: 2.25,
      fragTwist: 1.65,
      fragTwistSpeed: 0.72,
      erodeBottom: 0.28,
      erodeTop: 0.79,
      erodePower: 0.92,
      edgePower: 1.48,
      tempBase: 0.46,
      coolRate: 0.52,
      edgeCool: 0.28,
      emissionGain: 0.18,
      maxHdr: [0.85, 0.24, 0.03],
      coreBlueMix: 0.0,
    },
    smoothedLocalPointer
  );

  const outerMantleMesh = new THREE.Mesh(outerMantleGeo, outerMantleMat);
  outerMantleMesh.name = 'fire-outer-crimson-mantle';
  outerMantleMesh.position.y = FLAME_BASE_Y;
  outerMantleMesh.renderOrder = 0;
  group.add(outerMantleMesh);

  // 4. Five Secondary Dancing Side-Tongues arrayed organically around r = 0.8..1.65
  const sideTonguesGeo = createSideTonguesGeometry(SIDE_TONGUE_SPECS, 24, 28);

  const sideTonguesMat = createFlameShellMaterial(
    {
      qualityLevel: initialQualityLevel,
      leanStrength: 1.12,
      twistRate: 1.15,
      twistSpeed: 0.52,
      noiseFreq: 1.22,
      flowSpeed: 2.8,
      dispAmp: 0.2,
      curlAmp: 0.22,
      tipStretch: 0.54,
      fragFreq: 1.5,
      fragFlowSpeed: 2.95,
      fragTwist: 1.4,
      fragTwistSpeed: 0.82,
      erodeBottom: 0.18,
      erodeTop: 0.76,
      erodePower: 0.98,
      edgePower: 0.98,
      tempBase: 0.56,
      coolRate: 0.54,
      edgeCool: 0.24,
      emissionGain: 0.22,
      maxHdr: [1.05, 0.4, 0.06],
      coreBlueMix: 0.0,
    },
    smoothedLocalPointer
  );

  const sideTonguesMesh = new THREE.Mesh(sideTonguesGeo, sideTonguesMat);
  sideTonguesMesh.name = 'fire-secondary-side-tongues';
  sideTonguesMesh.position.y = FLAME_BASE_Y;
  sideTonguesMesh.renderOrder = 1;
  group.add(sideTonguesMesh);

  // 5. Raymarched Volumetric Core Glow Billboard inside the heart for rich interior density
  const coreGlowGeo = new THREE.PlaneGeometry(1.0, 1.0, 1, 1);
  coreGlowGeo.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(0, 2.0, 0),
    7.5
  );

  const coreGlowUniforms: CoreGlowUniforms = {
    uTime: { value: 0.0 },
    uFlowTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uHeightScale: { value: 1.0 },
    uRadiusScale: { value: 1.0 },
    uRaySteps: { value: initialRaySteps },
    uLocalCameraPos: { value: localCameraPos },
    uLocalPointer: { value: smoothedLocalPointer },
    uPointerStrength: { value: 0.0 },
    uSoftGlowMap: { value: ctx.textures.softGlow },
  };

  const coreGlowMat = new THREE.ShaderMaterial({
    vertexShader: CORE_GLOW_VERTEX_SHADER,
    fragmentShader: CORE_GLOW_FRAGMENT_SHADER,
    uniforms: coreGlowUniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  const coreGlowMesh = new THREE.Mesh(coreGlowGeo, coreGlowMat);
  coreGlowMesh.name = 'fire-volumetric-core-glow';
  coreGlowMesh.position.y = FLAME_BASE_Y;
  coreGlowMesh.renderOrder = 3;
  group.add(coreGlowMesh);

  const shellMaterials: readonly THREE.ShaderMaterial[] = [
    innerCoreMat,
    primaryCrownMat,
    outerMantleMat,
    sideTonguesMat,
  ];

  const geometries: readonly THREE.BufferGeometry[] = [
    innerCoreGeo,
    primaryCrownGeo,
    outerMantleGeo,
    sideTonguesGeo,
    coreGlowGeo,
  ];

  let currentQuality: QualityTier = ctx.quality;
  let disposed = false;

  function setQuality(quality: QualityTier): void {
    if (disposed || quality === currentQuality) {
      return;
    }
    currentQuality = quality;
    const qLevel = qualityToLevel(quality);
    for (let i = 0; i < shellMaterials.length; i++) {
      (shellMaterials[i].uniforms as FlameShellUniforms).uQualityLevel.value =
        qLevel;
    }
    coreGlowUniforms.uRaySteps.value = qualityToRaySteps(quality);
  }

  function update(state: ElementUpdateState): void {
    if (disposed) {
      return;
    }

    if (state.quality !== currentQuality) {
      setQuality(state.quality);
    }

    // Transform camera & pointer cleanly into flame-mesh local space (origin at y = FLAME_BASE_Y)
    if (group.parent !== null) {
      group.updateWorldMatrix(true, false);
      invWorldMatrix.copy(group.matrixWorld).invert();
      localCameraPos.copy(state.cameraPos).applyMatrix4(invWorldMatrix);
      rawLocalPointer.copy(state.pointer.worldPos).applyMatrix4(invWorldMatrix);
    } else {
      localCameraPos.copy(state.cameraPos).sub(ELEMENT_ANCHORS.fire);
      rawLocalPointer.copy(state.pointer.worldPos).sub(ELEMENT_ANCHORS.fire);
    }
    localCameraPos.y -= FLAME_BASE_Y;
    rawLocalPointer.y -= FLAME_BASE_Y;

    // Fluid damped thermal pointer response (no jerky snaps when pointer moves)
    const dtClamped = Math.min(Math.max(state.dt, 0.0), 0.1);
    const damp = 1.0 - Math.exp(-dtClamped * 9.0);
    const targetPtrStrength = state.pointer.active
      ? THREE.MathUtils.clamp(state.pointer.strength, 0.0, 1.5)
      : 0.0;

    smoothedPointerStrength +=
      (targetPtrStrength - smoothedPointerStrength) * damp;
    smoothedLocalPointer.lerp(rawLocalPointer, damp);

    const intensityClamped = THREE.MathUtils.clamp(state.intensity, 0.0, 1.6);
    const surgeClamped = THREE.MathUtils.clamp(state.surge, 0.0, 1.5);

    // Phase-continuous speed-integrated GPU clock (zero phase jumps on intensity/surge changes)
    const speedFactor =
      (0.84 + 0.16 * intensityClamped) *
      (1.0 + surgeClamped * 0.28 + smoothedPointerStrength * 0.12);
    if (dtClamped > 0.0) {
      flowTime += dtClamped * speedFactor;
    } else if (flowTime === 0.0 && state.time > 0.0) {
      flowTime = state.time;
    }

    // At intensity=1.0, surge=0.0 -> heightScale=1.0 (outer apex y=5.40);
    // At intensity=1.0, surge=1.0 -> heightScale=1.20 (outer apex y=6.41!)
    const heightScale =
      (0.38 + 0.62 * intensityClamped) * (1.0 + surgeClamped * 0.2);
    const radiusScale =
      (0.74 + 0.26 * intensityClamped) * (1.0 + surgeClamped * 0.14);

    for (let i = 0; i < shellMaterials.length; i++) {
      const u = shellMaterials[i].uniforms as FlameShellUniforms;
      u.uTime.value = state.time;
      u.uFlowTime.value = flowTime;
      u.uIntensity.value = intensityClamped;
      u.uSurge.value = surgeClamped;
      u.uHeightScale.value = heightScale;
      u.uRadiusScale.value = radiusScale;
      u.uPointerStrength.value = smoothedPointerStrength;
    }

    coreGlowUniforms.uTime.value = state.time;
    coreGlowUniforms.uFlowTime.value = flowTime;
    coreGlowUniforms.uIntensity.value = intensityClamped;
    coreGlowUniforms.uSurge.value = surgeClamped;
    coreGlowUniforms.uHeightScale.value = heightScale;
    coreGlowUniforms.uRadiusScale.value = radiusScale;
    coreGlowUniforms.uPointerStrength.value = smoothedPointerStrength;
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;

    for (let i = 0; i < geometries.length; i++) {
      geometries[i].dispose();
    }
    for (let i = 0; i < shellMaterials.length; i++) {
      shellMaterials[i].dispose();
    }
    coreGlowMat.dispose();
    group.clear();
  }

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
