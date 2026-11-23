import * as THREE from 'three';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';

interface DebrisQualityCounts {
  readonly feathers: number;
  readonly leaves: number;
  readonly seeds: number;
}

const QUALITY_COUNTS: Record<QualityTier, DebrisQualityCounts> = {
  balanced: { feathers: 60, leaves: 80, seeds: 50 },
  high: { feathers: 100, leaves: 130, seeds: 80 },
  ultra: { feathers: 140, leaves: 180, seeds: 110 },
};

const MAX_FEATHERS = QUALITY_COUNTS.ultra.feathers;
const MAX_LEAVES = QUALITY_COUNTS.ultra.leaves;
const MAX_SEEDS = QUALITY_COUNTS.ultra.seeds;

const Y_MIN = 0.6;
const Y_MAX = 6.4;
const Y_SPAN = Y_MAX - Y_MIN;
const R_MIN = 0.6;
const R_MAX = 3.4;

const TWO_PI = Math.PI * 2.0;
const GOLDEN_RATIO_CONJ = 0.6180339887498949;
const GOLDEN_ANGLE = 2.399963229728653;
const PLASTIC_STEP = 0.7548776662466927;
const DEBRIS_RENDER_ORDER = 11;

interface FeatherSimData {
  readonly h0: Float32Array;
  readonly theta0: Float32Array;
  readonly radialNorm: Float32Array;
  readonly ascentSpeed: Float32Array;
  readonly orbitSpeed: Float32Array;
  readonly scale: Float32Array;
  readonly rollSpeed: Float32Array;
  readonly bankAmp: Float32Array;
  readonly pitchAmp: Float32Array;
  readonly phase: Float32Array;
  readonly radialSway: Float32Array;
  readonly verticalSway: Float32Array;
}

interface LeafSimData {
  readonly h0: Float32Array;
  readonly theta0: Float32Array;
  readonly radialNorm: Float32Array;
  readonly ascentSpeed: Float32Array;
  readonly orbitSpeed: Float32Array;
  readonly scale: Float32Array;
  readonly pitchFreq: Float32Array;
  readonly bankFreq: Float32Array;
  readonly spinSpeed: Float32Array;
  readonly tumbleMode: Float32Array;
  readonly phase: Float32Array;
  readonly gustPhase: Float32Array;
  readonly radialBreath: Float32Array;
}

interface SeedSimData {
  readonly h0: Float32Array;
  readonly theta0: Float32Array;
  readonly radialNorm: Float32Array;
  readonly ascentSpeed: Float32Array;
  readonly orbitSpeed: Float32Array;
  readonly scale: Float32Array;
  readonly bobFreq: Float32Array;
  readonly swayAmp: Float32Array;
  readonly phase: Float32Array;
  readonly meanderAmp: Float32Array;
}

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fract(x: number): number {
  return x - Math.floor(x);
}

function clamp(x: number, minVal: number, maxVal: number): number {
  return x < minVal ? minVal : x > maxVal ? maxVal : x;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

function evalCycloneRadius(hNorm: number, radialNorm: number, surge: number): number {
  const h = clamp(hNorm, 0.0, 1.0);
  const rInner = 0.62 + 0.16 * Math.exp(-h * 14.0) + 1.15 * Math.pow(h, 1.45);
  const rOuter = 1.72 + 0.52 * Math.exp(-h * 10.0) + 1.52 * Math.pow(h, 1.15);
  const baseRadius = rInner + (rOuter - rInner) * clamp(radialNorm, 0.0, 1.0);
  return clamp(baseRadius + surge * 0.12, R_MIN, R_MAX);
}

function evalCycloneRadiusSlope(hNorm: number, radialNorm: number): number {
  const h = clamp(hNorm, 0.01, 0.99);
  const dInner = -2.24 * Math.exp(-h * 14.0) + 1.6675 * Math.pow(h, 0.45);
  const dOuter = -5.2 * Math.exp(-h * 10.0) + 1.748 * Math.pow(h, 0.15);
  return dInner + (dOuter - dInner) * clamp(radialNorm, 0.0, 1.0);
}

/**
 * Curved sculpted feather-card geometry with dorsal rachis arch, subtle vane dihedral,
 * slight natural lateral curve, and graceful helical tip twist.
 */
function createFeatherGeometry(): THREE.BufferGeometry {
  const segX = 6;
  const segY = 14;
  // featherAlpha occupies ~0.45 of UV width and ~0.89 of UV height -> 0.26 x 0.52 yields ~0.12 x 0.46 plumage proportions
  const width = 0.26;
  const length = 0.52;

  const vertCount = (segX + 1) * (segY + 1);
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  let pIdx = 0;
  let uvIdx = 0;

  for (let iy = 0; iy <= segY; iy += 1) {
    const v = iy / segY;
    const yBase = (v - 0.5) * length;
    const archFactor = Math.sin(v * Math.PI);
    const zArch = archFactor * 0.044 - Math.pow(v, 2.6) * 0.030;
    const xSickle = archFactor * 0.024 * (v - 0.18);
    const twistAngle = (v - 0.5) * 0.24;
    const cosT = Math.cos(twistAngle);
    const sinT = Math.sin(twistAngle);

    for (let ix = 0; ix <= segX; ix += 1) {
      const u = ix / segX;
      const uCentered = u * 2.0 - 1.0;

      const xRaw = uCentered * 0.5 * width;
      // Gently curved vanes dipping slightly away from the central rachis ridge
      const zCup = -0.017 * Math.pow(Math.abs(uCentered), 1.45) * archFactor;

      const xTwisted = xRaw * cosT - zCup * sinT;
      const zTwisted = xRaw * sinT + zCup * cosT;

      positions[pIdx] = xTwisted + xSickle;
      positions[pIdx + 1] = yBase;
      positions[pIdx + 2] = zTwisted + zArch;
      pIdx += 3;

      uvs[uvIdx] = u;
      uvs[uvIdx + 1] = v;
      uvIdx += 2;
    }
  }

  for (let iy = 0; iy < segY; iy += 1) {
    for (let ix = 0; ix < segX; ix += 1) {
      const a = iy * (segX + 1) + ix;
      const b = a + 1;
      const c = a + (segX + 1);
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.5, 0), 5.2);
  return geo;
}

/**
 * Gently cupped botanical birch leaf geometry with natural V-fold along the midrib,
 * longitudinal camber, and delicate tip curl.
 */
function createLeafGeometry(): THREE.BufferGeometry {
  const segX = 6;
  const segY = 10;
  // leafAlpha occupies ~0.65 of UV width and ~0.89 of UV height -> 0.22 x 0.29 yields crisp ovate-lanceolate birch proportions
  const width = 0.22;
  const length = 0.29;

  const vertCount = (segX + 1) * (segY + 1);
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  let pIdx = 0;
  let uvIdx = 0;

  for (let iy = 0; iy <= segY; iy += 1) {
    const v = iy / segY;
    const yBase = (v - 0.5) * length;
    const archFactor = Math.sin(v * Math.PI);
    const tipCurl = Math.max(0.0, v - 0.55);
    const zArch = archFactor * 0.022 - tipCurl * tipCurl * 0.068;

    for (let ix = 0; ix <= segX; ix += 1) {
      const u = ix / segX;
      const uCentered = u * 2.0 - 1.0;

      const xRaw = uCentered * 0.5 * width;
      const zCup =
        0.030 * Math.pow(Math.abs(uCentered), 1.35) * (0.35 + 0.65 * archFactor);
      const zOrganicWave = Math.sin(v * Math.PI * 1.5) * uCentered * 0.008;

      positions[pIdx] = xRaw;
      positions[pIdx + 1] = yBase;
      positions[pIdx + 2] = zArch + zCup + zOrganicWave;
      pIdx += 3;

      uvs[uvIdx] = u;
      uvs[uvIdx + 1] = v;
      uvIdx += 2;
    }
  }

  for (let iy = 0; iy < segY; iy += 1) {
    for (let ix = 0; ix < segX; ix += 1) {
      const a = iy * (segX + 1) + ix;
      const b = a + 1;
      const c = a + (segX + 1);
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.5, 0), 5.2);
  return geo;
}

/**
 * Delicate billboard card geometry for luminous dandelion seed-pappus tufts.
 */
function createSeedTuftGeometry(): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(0.24, 0.29, 1, 1);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.5, 0), 5.2);
  return geo;
}

const FEATHER_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uIntensity;
  uniform float uSurge;

  attribute vec3 aTintA;
  attribute vec3 aTintB;
  attribute vec4 aParams;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vTintA;
  varying vec3 vTintB;
  varying vec4 vParams;

  void main() {
    vUv = uv;
    vTintA = aTintA;
    vTintB = aTintB;
    vParams = aParams;

    // Gentle living aerodynamic flex along the feather vanes and tip
    float tipFlex = uv.y * uv.y;
    float flutterSpeed = 4.0 + aParams.w * 2.4 + uSurge * 3.6 + (uIntensity - 1.0) * 1.4;
    float wave = sin(uTime * flutterSpeed + aParams.x - uv.y * 4.2);
    float ripple = cos(uTime * (flutterSpeed * 0.62) + aParams.x * 1.7 + uv.x * 3.14159265);
    float flexGain = aParams.y * (0.85 + 0.55 * uSurge);

    vec3 localPos = position;
    localPos.z += (wave * 0.032 + ripple * 0.011) * tipFlex * flexGain;
    localPos.x += wave * 0.013 * tipFlex * flexGain;

    vec4 instPos = vec4(localPos, 1.0);
    vec3 instNormal = normal;

    #ifdef USE_INSTANCING
      instPos = instanceMatrix * instPos;
      mat3 im = mat3(instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz);
      instNormal /= vec3(
        max(dot(im[0], im[0]), 0.0001),
        max(dot(im[1], im[1]), 0.0001),
        max(dot(im[2], im[2]), 0.0001)
      );
      instNormal = im * instNormal;
    #endif

    vLocalPos = instPos.xyz;
    vec4 worldPos = modelMatrix * instPos;
    vWorldPos = worldPos.xyz;
    mat3 mm = mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz);
    vWorldNormal = normalize(mm * instNormal);

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const FEATHER_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uMaskMap;
  uniform float uTime;
  uniform float uIntensity;
  uniform float uSurge;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vTintA;
  varying vec3 vTintB;
  varying vec4 vParams;

  void main() {
    vec4 maskTex = texture2D(uMaskMap, vUv);
    // proceduralTextures.ts stores crisp anti-aliased barb silhouette in .a and rachis/barb sheen in .r
    float silhouette = maskTex.a;
    float alphaMask = smoothstep(0.03, 0.22, silhouette);
    if (alphaMask < 0.015) {
      discard;
    }

    // Seamless fade near bottom and top cyclone boundaries
    float heightFade = smoothstep(0.60, 1.08, vLocalPos.y)
      * (1.0 - smoothstep(5.82, 6.40, vLocalPos.y));
    if (heightFade < 0.01) {
      discard;
    }

    vec3 N = normalize(vWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
    vec3 V = normalize(cameraPosition - vWorldPos);

    // Virtual sky-silver zenith & opal-cyan vortex core lights (aligned with Air lighting)
    vec3 Lzenith = normalize(vec3(0.14, 0.94, 0.31));
    vec3 toCore = vec3(-vLocalPos.x, 2.7 - vLocalPos.y, -vLocalPos.z);
    float coreLen = max(length(toCore), 0.001);
    vec3 Lcore = toCore / coreLen;

    float ndlZenith = dot(N, Lzenith) * 0.5 + 0.5;
    float ndlCore = dot(N, Lcore) * 0.5 + 0.5;
    float oneMinusNV = max(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 0.0001);
    float fresnel = oneMinusNV * oneMinusNV;
    float backCore = max(clamp(dot(V, -Lcore), 0.0, 1.0), 0.0001);
    float backZenith = max(clamp(dot(V, -Lzenith), 0.0, 1.0), 0.0001);
    float backlit = pow(backCore, 2.2) * 0.55 + pow(backZenith, 2.4) * 0.35;

    // Extract barb-to-barb sheen and bright ivory rachis from maskTex.r
    float texDetail = clamp(maskTex.r / max(smoothstep(0.0, 0.28, silhouette), 0.22), 0.72, 1.0);
    float barbHighlight = smoothstep(0.86, 0.99, texDetail);
    float edgeTranslucency = (1.0 - smoothstep(0.22, 0.86, silhouette)) * alphaMask;

    // Silky silver-pearl to pale-gold iridescence across blade & viewing angle
    float iridMix = clamp(vUv.y * 0.58 + fresnel * 0.42, 0.0, 1.0);
    vec3 baseCol = mix(vTintA, vTintB, iridMix);
    float detailShade = 0.76 + 0.26 * texDetail;

    float shimmer = 0.92 + 0.08 * sin(uTime * (2.2 + vParams.w * 1.4) + vParams.x);
    float energyGain = (0.78 + 0.22 * clamp(uIntensity, 0.2, 2.0)) * (1.0 + uSurge * 0.32);

    vec3 litColor = baseCol * detailShade * (0.48 + 0.38 * ndlZenith + 0.26 * ndlCore);
    // Softly glowing translucent edges & backlit scatter catching delicate bloom
    vec3 rimCol = mix(vTintB, vec3(0.95, 0.98, 1.0), 0.42);
    vec3 glow = rimCol * (fresnel * 0.62 + edgeTranslucency * 0.46 + backlit * 0.34);
    glow += vec3(0.96, 0.98, 1.0) * barbHighlight * 0.32;

    vec3 finalRgb = (litColor + glow * vParams.z) * shimmer * energyGain;
    // Restrain HDR peak so edges shimmer delicately without washing into bloom soup
    finalRgb = min(finalRgb, vec3(1.65));

    float finalAlpha = clamp(alphaMask * (0.80 + 0.14 * fresnel) * heightFade, 0.0, 0.94);
    gl_FragColor = vec4(finalRgb, finalAlpha);
  }
`;

const LEAF_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uIntensity;
  uniform float uSurge;

  attribute vec3 aTintA;
  attribute vec3 aTintB;
  attribute vec4 aParams;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vTintA;
  varying vec3 vTintB;
  varying vec4 vParams;

  void main() {
    vUv = uv;
    vTintA = aTintA;
    vTintB = aTintB;
    vParams = aParams;

    // Aerodynamic micro-flutter along leaf margin and tip
    float edgeFactor = uv.y * 0.72 + abs(uv.x - 0.5) * 0.90;
    float freq = 6.5 + aParams.w * 4.2 + uSurge * 4.5 + (uIntensity - 1.0) * 1.8;
    float flutter = sin(uTime * freq + aParams.x + uv.y * 5.2);

    vec3 localPos = position;
    localPos.z += flutter * 0.017 * edgeFactor * aParams.y * (0.85 + 0.55 * uSurge);

    vec4 instPos = vec4(localPos, 1.0);
    vec3 instNormal = normal;

    #ifdef USE_INSTANCING
      instPos = instanceMatrix * instPos;
      mat3 im = mat3(instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz);
      instNormal /= vec3(
        max(dot(im[0], im[0]), 0.0001),
        max(dot(im[1], im[1]), 0.0001),
        max(dot(im[2], im[2]), 0.0001)
      );
      instNormal = im * instNormal;
    #endif

    vLocalPos = instPos.xyz;
    vec4 worldPos = modelMatrix * instPos;
    vWorldPos = worldPos.xyz;
    mat3 mm = mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz);
    vWorldNormal = normalize(mm * instNormal);

    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const LEAF_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uMaskMap;
  uniform float uIntensity;
  uniform float uSurge;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vTintA;
  varying vec3 vTintB;
  varying vec4 vParams;

  void main() {
    vec4 maskTex = texture2D(uMaskMap, vUv);
    // proceduralTextures.ts stores serrated leaf silhouette in .a and midrib/pinnate veins in .r
    float silhouette = maskTex.a;
    float alphaMask = smoothstep(0.04, 0.26, silhouette);
    if (alphaMask < 0.015) {
      discard;
    }

    float heightFade = smoothstep(0.60, 1.04, vLocalPos.y)
      * (1.0 - smoothstep(5.78, 6.38, vLocalPos.y));
    if (heightFade < 0.01) {
      discard;
    }

    float frontSign = gl_FrontFacing ? 1.0 : -1.0;
    vec3 N = normalize(vWorldNormal) * frontSign;
    vec3 V = normalize(cameraPosition - vWorldPos);

    vec3 Lzenith = normalize(vec3(0.16, 0.93, 0.33));
    vec3 toCore = vec3(-vLocalPos.x, 2.6 - vLocalPos.y, -vLocalPos.z);
    float coreLen = max(length(toCore), 0.001);
    vec3 Lcore = toCore / coreLen;

    float ndlZenith = max(dot(N, Lzenith), 0.0);
    float wrapZenith = dot(N, Lzenith) * 0.5 + 0.5;
    float wrapCore = dot(N, Lcore) * 0.5 + 0.5;

    vec3 Hzenith = normalize(Lzenith + V);
    float specBase = max(dot(N, Hzenith), 0.0001);
    float spec = pow(specBase, 26.0);
    float oneMinusNV = max(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 0.0001);
    float fresnel = pow(oneMinusNV, 2.3);
    float backCore = clamp(dot(V, -Lcore), 0.0, 1.0);
    float backZenith = max(clamp(dot(V, -Lzenith), 0.0, 1.0), 0.0001);
    float backlit = backCore * backCore * 0.6 + pow(backZenith, 2.2) * 0.4;

    // Preserve and accentuate botanical midrib + pinnate veins encoded in maskTex.r (0.80..1.0)
    float veinDetail = clamp(maskTex.r / max(smoothstep(0.0, 0.32, silhouette), 0.25), 0.78, 1.0);
    float veinHighlight = smoothstep(0.87, 0.99, veinDetail);
    float edgeGlow = (1.0 - smoothstep(0.28, 0.88, silhouette)) * alphaMask;

    vec3 surfaceCol = mix(vTintA, vTintB, clamp(vUv.y * 0.32 + veinHighlight * 0.42, 0.0, 1.0));
    surfaceCol *= (0.78 + 0.24 * veinDetail);

    // Front face has crisp satin sheen; underside transmits warm autumn or silver translucency
    float isBackFace = gl_FrontFacing ? 0.0 : 1.0;
    vec3 diffuseLit = surfaceCol * (0.34 + 0.44 * wrapZenith + 0.24 * wrapCore);
    vec3 subsurface = vTintB * (0.20 + 0.36 * backlit + 0.24 * isBackFace);
    vec3 specColor = mix(vec3(1.0, 0.92, 0.72), vec3(0.84, 0.96, 1.0), vParams.z);
    vec3 highlights = specColor * (spec * (0.48 - 0.22 * isBackFace) + fresnel * 0.36 + edgeGlow * 0.22);

    float energyGain = (0.84 + 0.18 * clamp(uIntensity, 0.2, 2.0)) * (1.0 + uSurge * 0.26);
    vec3 finalRgb = (diffuseLit + subsurface + highlights) * energyGain;
    finalRgb = min(finalRgb, vec3(1.38));

    float finalAlpha = clamp(alphaMask * (0.90 - 0.08 * isBackFace + 0.05 * ndlZenith) * heightFade, 0.0, 0.96);
    gl_FragColor = vec4(finalRgb, finalAlpha);
  }
`;

const SEED_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aTint;
  attribute vec4 aParams;

  varying vec2 vUv;
  varying vec3 vLocalPos;
  varying vec3 vTint;
  varying vec4 vParams;

  void main() {
    vUv = uv;
    vTint = aTint;
    vParams = aParams;

    vec4 instPos = vec4(position, 1.0);
    #ifdef USE_INSTANCING
      instPos = instanceMatrix * instPos;
    #endif

    vLocalPos = instPos.xyz;
    gl_Position = projectionMatrix * modelViewMatrix * instPos;
  }
`;

const SEED_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uGlowMap;
  uniform float uTime;
  uniform float uIntensity;
  uniform float uSurge;

  varying vec2 vUv;
  varying vec3 vLocalPos;
  varying vec3 vTint;
  varying vec4 vParams;

  void main() {
    float heightFade = smoothstep(0.60, 1.15, vLocalPos.y)
      * (1.0 - smoothstep(5.78, 6.40, vLocalPos.y));
    if (heightFade < 0.01) {
      discard;
    }

    vec2 p = vUv - vec2(0.5, 0.5);
    float edgeGuard = 1.0 - smoothstep(0.34, 0.50, length(p));
    if (edgeGuard < 0.005) {
      discard;
    }

    // 1. Gossamer radiating dandelion pappus umbrella crown
    vec2 crownCenter = vec2(0.0, 0.13);
    vec2 dCrown = p - crownCenter;
    vec2 uCrown = vec2(dCrown.x, dCrown.y * 1.18);
    float rCrown = length(uCrown);
    float ang = (rCrown > 0.0001) ? atan(uCrown.y, uCrown.x) : 0.0;

    float seedAngle = vParams.y * 6.2831853;
    float spokesMainBase = max(abs(cos(ang * 7.0 + seedAngle)), 0.0001);
    float spokesFineBase = max(abs(cos(ang * 11.0 - seedAngle * 0.7)), 0.0001);
    float spokesMain = pow(spokesMainBase, 16.0);
    float spokesFine = pow(spokesFineBase, 22.0) * 0.55;
    float spokes = clamp(spokesMain + spokesFine, 0.0, 1.0);

    float fanRadius = 0.23
      + 0.065 * smoothstep(-0.45, 0.55, sin(ang))
      + 0.020 * sin(ang * 5.0 + seedAngle);

    float radialFilaments = smoothstep(0.012, 0.048, rCrown)
      * (1.0 - smoothstep(fanRadius * 0.52, fanRadius, rCrown));
    float filamentMask = spokes * radialFilaments;

    float tipDelta = (rCrown - fanRadius * 0.76) / 0.048;
    float tipRing = exp(-tipDelta * tipDelta)
      * (0.28 + 0.72 * spokesMain);
    float crownKnot = exp(-rCrown * rCrown * 260.0);
    float downyPuff = exp(-rCrown * rCrown * 34.0) * 0.32;

    // 2. Hair-thin gently curved stalk connecting pappus to seed achene
    float stalkCurve = sin((p.y + 0.22) * 7.2 + seedAngle) * 0.009;
    float stalkX = p.x - stalkCurve;
    float stalkMask = exp(-stalkX * stalkX * 7200.0)
      * smoothstep(-0.23, -0.17, p.y)
      * (1.0 - smoothstep(0.10, 0.14, p.y));

    // 3. Tiny luminous ivory-gold seed teardrop (achene)
    vec2 dSeed = vec2((p.x - stalkCurve * 0.5) * 2.5, (p.y + 0.235) * 1.2);
    float rSeed = length(dSeed);
    float achene = exp(-rSeed * rSeed * 195.0);

    // 4. Delicate starry softGlow cradle
    vec4 glowTex = texture2D(uGlowMap, vUv);
    float glowSample = glowTex.a * max(glowTex.r, max(glowTex.g, glowTex.b));
    float softHalo = glowSample * 0.22 * edgeGuard;

    float twinkle = 0.78 + 0.22 * sin(uTime * (2.4 + vParams.z * 2.4) + vParams.x);
    float energyGain = (0.76 + 0.24 * clamp(uIntensity, 0.2, 2.0)) * (1.0 + uSurge * 0.45);

    vec3 pappusCol = vTint * (filamentMask * 0.92 + tipRing * 0.48 + downyPuff);
    vec3 coreCol = vec3(1.0, 0.96, 0.86) * (crownKnot * 1.15 + stalkMask * 0.52);
    vec3 seedCol = vec3(1.0, 0.88, 0.62) * achene * 1.05;
    vec3 haloCol = mix(vTint, vec3(0.86, 0.95, 1.0), 0.5) * softHalo;

    vec3 finalRgb = (pappusCol + coreCol + seedCol + haloCol)
      * twinkle * vParams.w * energyGain * heightFade;
    finalRgb = min(finalRgb, vec3(1.75));

    float alpha = clamp(
      (filamentMask * 0.85 + tipRing * 0.45 + crownKnot * 0.9 + stalkMask * 0.5 + achene * 0.9 + softHalo * 0.8)
        * heightFade * edgeGuard,
      0.0,
      1.0
    );

    if (alpha < 0.008) {
      discard;
    }

    gl_FragColor = vec4(finalRgb, alpha);
  }
`;

export function createAirFloatingDebris(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'air-floating-debris';

  const rng = createRng(0x41a7e519);
  const scratchColor = new THREE.Color();

  // Shared zero-allocation scratch math objects used exclusively inside update()
  const scratchMat = new THREE.Matrix4();
  const scratchBasisMat = new THREE.Matrix4();
  const scratchPos = new THREE.Vector3();
  const scratchVel = new THREE.Vector3();
  const scratchScale = new THREE.Vector3();
  const scratchQuat = new THREE.Quaternion();
  const scratchTumbleQuat = new THREE.Quaternion();
  const scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const scratchAxisX = new THREE.Vector3();
  const scratchAxisY = new THREE.Vector3();
  const scratchAxisZ = new THREE.Vector3();
  const scratchUp = new THREE.Vector3(0, 1, 0);
  const scratchLocalPointer = new THREE.Vector3();
  const scratchLocalCamera = new THREE.Vector3();
  const scratchToCam = new THREE.Vector3();
  const scratchGroupOrigin = new THREE.Vector3();

  // =========================================================================
  // LAYER 1: Graceful Translucent Silver-Pearl & Pale-Gold Feathers
  // =========================================================================
  const featherGeo = createFeatherGeometry();
  const featherTintA = new Float32Array(MAX_FEATHERS * 3);
  const featherTintB = new Float32Array(MAX_FEATHERS * 3);
  const featherParams = new Float32Array(MAX_FEATHERS * 4);

  const featherData: FeatherSimData = {
    h0: new Float32Array(MAX_FEATHERS),
    theta0: new Float32Array(MAX_FEATHERS),
    radialNorm: new Float32Array(MAX_FEATHERS),
    ascentSpeed: new Float32Array(MAX_FEATHERS),
    orbitSpeed: new Float32Array(MAX_FEATHERS),
    scale: new Float32Array(MAX_FEATHERS),
    rollSpeed: new Float32Array(MAX_FEATHERS),
    bankAmp: new Float32Array(MAX_FEATHERS),
    pitchAmp: new Float32Array(MAX_FEATHERS),
    phase: new Float32Array(MAX_FEATHERS),
    radialSway: new Float32Array(MAX_FEATHERS),
    verticalSway: new Float32Array(MAX_FEATHERS),
  };

  const featherPalettes: readonly (readonly [number, number])[] = [
    [0xeef8ff, 0xbfe8ff], // Pure luminous silver-pearl -> sky opal
    [0xe4f3ff, 0xd8c8ff], // Moonstone silver -> whisper lavender sheen
    [0xfff4d4, 0xf3cf82], // Celestial pale-gold -> warm champagne gold
    [0xf4faff, 0xfbe5b0], // Silver-pearl -> pale sunlit gold edge
    [0xdcf1ff, 0x9ce2ff], // Crisp frost-pearl -> aqua air sheen
  ];

  for (let i = 0; i < MAX_FEATHERS; i += 1) {
    // Low-discrepancy stratified seeding ensures balanced/high/ultra prefixes fill the full cyclone evenly
    featherData.h0[i] = fract((i + 0.5) * GOLDEN_RATIO_CONJ + rng() * 0.06);
    featherData.theta0[i] = fract((i * GOLDEN_ANGLE) / TWO_PI + rng() * 0.04) * TWO_PI;
    featherData.radialNorm[i] = 0.24 + 0.70 * fract(i * PLASTIC_STEP + 0.13);
    featherData.ascentSpeed[i] = 0.034 + rng() * 0.032;
    featherData.orbitSpeed[i] = 0.58 + rng() * 0.42;
    featherData.scale[i] = 0.76 + rng() * 0.56;
    featherData.rollSpeed[i] = (rng() < 0.5 ? -1.0 : 1.0) * (0.48 + rng() * 0.85);
    featherData.bankAmp[i] = 0.28 + rng() * 0.40;
    featherData.pitchAmp[i] = 0.16 + rng() * 0.24;
    featherData.phase[i] = rng() * TWO_PI;
    featherData.radialSway[i] = 0.10 + rng() * 0.16;
    featherData.verticalSway[i] = 0.08 + rng() * 0.14;

    const paletteIdx = i % featherPalettes.length;
    const [hexA, hexB] = featherPalettes[paletteIdx];
    scratchColor.setHex(hexA);
    featherTintA[i * 3] = scratchColor.r;
    featherTintA[i * 3 + 1] = scratchColor.g;
    featherTintA[i * 3 + 2] = scratchColor.b;

    scratchColor.setHex(hexB);
    featherTintB[i * 3] = scratchColor.r;
    featherTintB[i * 3 + 1] = scratchColor.g;
    featherTintB[i * 3 + 2] = scratchColor.b;

    featherParams[i * 4] = featherData.phase[i];
    featherParams[i * 4 + 1] = 0.75 + rng() * 0.60; // flex amplitude
    featherParams[i * 4 + 2] = 0.88 + rng() * 0.36; // edge glow boost
    featherParams[i * 4 + 3] = 0.55 + rng() * 0.90; // shimmer speed
  }

  featherGeo.setAttribute('aTintA', new THREE.InstancedBufferAttribute(featherTintA, 3));
  featherGeo.setAttribute('aTintB', new THREE.InstancedBufferAttribute(featherTintB, 3));
  featherGeo.setAttribute('aParams', new THREE.InstancedBufferAttribute(featherParams, 4));

  const featherUniforms = {
    uMaskMap: { value: ctx.textures.featherAlpha },
    uTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
  };

  const featherMaterial = new THREE.ShaderMaterial({
    uniforms: featherUniforms,
    vertexShader: FEATHER_VERTEX_SHADER,
    fragmentShader: FEATHER_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
  });

  const featherMesh = new THREE.InstancedMesh(featherGeo, featherMaterial, MAX_FEATHERS);
  featherMesh.name = 'air-feathers';
  featherMesh.castShadow = false;
  featherMesh.receiveShadow = false;
  featherMesh.renderOrder = DEBRIS_RENDER_ORDER;
  featherMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.5, 0), 5.2);
  featherMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  // =========================================================================
  // LAYER 2: Wind-Swept Autumn-Gold & Silver Birch Leaves
  // =========================================================================
  const leafGeo = createLeafGeometry();
  const leafTintA = new Float32Array(MAX_LEAVES * 3);
  const leafTintB = new Float32Array(MAX_LEAVES * 3);
  const leafParams = new Float32Array(MAX_LEAVES * 4);

  const leafData: LeafSimData = {
    h0: new Float32Array(MAX_LEAVES),
    theta0: new Float32Array(MAX_LEAVES),
    radialNorm: new Float32Array(MAX_LEAVES),
    ascentSpeed: new Float32Array(MAX_LEAVES),
    orbitSpeed: new Float32Array(MAX_LEAVES),
    scale: new Float32Array(MAX_LEAVES),
    pitchFreq: new Float32Array(MAX_LEAVES),
    bankFreq: new Float32Array(MAX_LEAVES),
    spinSpeed: new Float32Array(MAX_LEAVES),
    tumbleMode: new Float32Array(MAX_LEAVES),
    phase: new Float32Array(MAX_LEAVES),
    gustPhase: new Float32Array(MAX_LEAVES),
    radialBreath: new Float32Array(MAX_LEAVES),
  };

  // Weighted botanical palette: warm autumn gold, sunlit honey-amber, russet-copper & frosted silver birch
  const leafPalettes: readonly (readonly [number, number, number])[] = [
    [0xebb134, 0xffdc78, 0.0], // Burnished autumn gold
    [0xdbeff9, 0x9cd8f5, 1.0], // Frosted silver birch
    [0xf4c54c, 0xffe594, 0.0], // Sunlit honey birch gold
    [0xc9e3f2, 0xeef8ff, 1.0], // Pale silver-leaf birch
    [0xd9802b, 0xffbd59, 0.0], // Warm amber-copper autumn leaf
    [0xe2aa38, 0xffe08a, 0.0], // Golden birch
    [0xc46b34, 0xf2a452, 0.0], // Sparse russet accent
    [0xd2eaf7, 0xb5dff8, 1.0], // Moonlit silver birch
  ];

  for (let i = 0; i < MAX_LEAVES; i += 1) {
    leafData.h0[i] = fract((i + 0.37) * GOLDEN_RATIO_CONJ + rng() * 0.05);
    leafData.theta0[i] = fract((i * GOLDEN_ANGLE + 1.1) / TWO_PI + rng() * 0.05) * TWO_PI;
    leafData.radialNorm[i] = 0.04 + 0.78 * fract(i * PLASTIC_STEP + 0.41);
    leafData.ascentSpeed[i] = 0.052 + rng() * 0.058;
    leafData.orbitSpeed[i] = 0.92 + rng() * 0.74;
    leafData.scale[i] = 0.72 + rng() * 0.62;
    leafData.pitchFreq[i] = 2.4 + rng() * 2.8;
    leafData.bankFreq[i] = 1.9 + rng() * 2.4;
    leafData.spinSpeed[i] = (rng() < 0.5 ? -1.0 : 1.0) * (1.1 + rng() * 2.2);
    leafData.tumbleMode[i] = rng();
    leafData.phase[i] = rng() * TWO_PI;
    leafData.gustPhase[i] = rng() * TWO_PI;
    leafData.radialBreath[i] = 0.14 + rng() * 0.20;

    const [hexA, hexB, isSilver] = leafPalettes[i % leafPalettes.length];
    scratchColor.setHex(hexA);
    leafTintA[i * 3] = scratchColor.r;
    leafTintA[i * 3 + 1] = scratchColor.g;
    leafTintA[i * 3 + 2] = scratchColor.b;

    scratchColor.setHex(hexB);
    leafTintB[i * 3] = scratchColor.r;
    leafTintB[i * 3 + 1] = scratchColor.g;
    leafTintB[i * 3 + 2] = scratchColor.b;

    leafParams[i * 4] = leafData.phase[i];
    leafParams[i * 4 + 1] = 0.70 + rng() * 0.65; // blade flutter amplitude
    leafParams[i * 4 + 2] = isSilver; // 0 = warm autumn, 1 = silver birch
    leafParams[i * 4 + 3] = 0.40 + rng() * 0.95; // flutter frequency seed
  }

  leafGeo.setAttribute('aTintA', new THREE.InstancedBufferAttribute(leafTintA, 3));
  leafGeo.setAttribute('aTintB', new THREE.InstancedBufferAttribute(leafTintB, 3));
  leafGeo.setAttribute('aParams', new THREE.InstancedBufferAttribute(leafParams, 4));

  const leafUniforms = {
    uMaskMap: { value: ctx.textures.leafAlpha },
    uTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
  };

  const leafMaterial = new THREE.ShaderMaterial({
    uniforms: leafUniforms,
    vertexShader: LEAF_VERTEX_SHADER,
    fragmentShader: LEAF_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
  });

  const leafMesh = new THREE.InstancedMesh(leafGeo, leafMaterial, MAX_LEAVES);
  leafMesh.name = 'air-birch-leaves';
  leafMesh.castShadow = false;
  leafMesh.receiveShadow = false;
  leafMesh.renderOrder = DEBRIS_RENDER_ORDER;
  leafMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.5, 0), 5.2);
  leafMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  // =========================================================================
  // LAYER 3: Delicate Luminous Dandelion Seed Tufts
  // =========================================================================
  const seedGeo = createSeedTuftGeometry();
  const seedTint = new Float32Array(MAX_SEEDS * 3);
  const seedParams = new Float32Array(MAX_SEEDS * 4);

  const seedData: SeedSimData = {
    h0: new Float32Array(MAX_SEEDS),
    theta0: new Float32Array(MAX_SEEDS),
    radialNorm: new Float32Array(MAX_SEEDS),
    ascentSpeed: new Float32Array(MAX_SEEDS),
    orbitSpeed: new Float32Array(MAX_SEEDS),
    scale: new Float32Array(MAX_SEEDS),
    bobFreq: new Float32Array(MAX_SEEDS),
    swayAmp: new Float32Array(MAX_SEEDS),
    phase: new Float32Array(MAX_SEEDS),
    meanderAmp: new Float32Array(MAX_SEEDS),
  };

  const seedPaletteHex: readonly number[] = [
    0xf2fbff, // Luminous gossamer pearl
    0xfff6dc, // Warm starlight cream
    0xcbeeff, // Soft zephyr ice-blue
    0xe6dcff, // Faint celestial lavender mist
  ];

  for (let i = 0; i < MAX_SEEDS; i += 1) {
    seedData.h0[i] = fract((i + 0.71) * GOLDEN_RATIO_CONJ + rng() * 0.06);
    seedData.theta0[i] = fract((i * GOLDEN_ANGLE + 2.3) / TWO_PI + rng() * 0.05) * TWO_PI;
    // Outer zephyr currents so dandelion tufts float gracefully around the cyclone halo
    seedData.radialNorm[i] = 0.56 + 0.44 * fract(i * PLASTIC_STEP + 0.67);
    seedData.ascentSpeed[i] = 0.022 + rng() * 0.026;
    seedData.orbitSpeed[i] = 0.34 + rng() * 0.34;
    seedData.scale[i] = 0.74 + rng() * 0.56;
    seedData.bobFreq[i] = 1.0 + rng() * 1.1;
    seedData.swayAmp[i] = 0.14 + rng() * 0.22;
    seedData.phase[i] = rng() * TWO_PI;
    seedData.meanderAmp[i] = 0.12 + rng() * 0.20;

    scratchColor.setHex(seedPaletteHex[i % seedPaletteHex.length]);
    seedTint[i * 3] = scratchColor.r;
    seedTint[i * 3 + 1] = scratchColor.g;
    seedTint[i * 3 + 2] = scratchColor.b;

    seedParams[i * 4] = seedData.phase[i];
    seedParams[i * 4 + 1] = rng(); // angular filament orientation seed
    seedParams[i * 4 + 2] = rng(); // twinkle frequency variance
    seedParams[i * 4 + 3] = 0.85 + rng() * 0.35; // luminous brightness variance
  }

  seedGeo.setAttribute('aTint', new THREE.InstancedBufferAttribute(seedTint, 3));
  seedGeo.setAttribute('aParams', new THREE.InstancedBufferAttribute(seedParams, 4));

  const seedUniforms = {
    uGlowMap: { value: ctx.textures.softGlow },
    uTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
  };

  const seedMaterial = new THREE.ShaderMaterial({
    uniforms: seedUniforms,
    vertexShader: SEED_VERTEX_SHADER,
    fragmentShader: SEED_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });

  const seedMesh = new THREE.InstancedMesh(seedGeo, seedMaterial, MAX_SEEDS);
  seedMesh.name = 'air-dandelion-seeds';
  seedMesh.castShadow = false;
  seedMesh.receiveShadow = false;
  seedMesh.renderOrder = DEBRIS_RENDER_ORDER;
  seedMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.5, 0), 5.2);
  seedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  group.add(featherMesh, leafMesh, seedMesh);

  let activeCounts: DebrisQualityCounts = QUALITY_COUNTS[ctx.quality];
  let simTime = 0.0;
  let lastStateTime = -1.0;
  let disposed = false;

  const applyQuality = (quality: QualityTier): void => {
    activeCounts = QUALITY_COUNTS[quality];
    featherMesh.count = activeCounts.feathers;
    leafMesh.count = activeCounts.leaves;
    seedMesh.count = activeCounts.seeds;
  };
  applyQuality(ctx.quality);

  const updateTransforms = (
    t: number,
    intensity: number,
    surge: number,
    hasPointer: boolean,
    pointerStrength: number,
  ): void => {
    const speedFactor = (0.72 + 0.34 * clamp(intensity, 0.2, 2.0)) * (1.0 + surge * 0.65);

    // -----------------------------------------------------------------------
    // 1. Update Soaring Feathers (wide helical updrafts + graceful barrel rolls)
    // -----------------------------------------------------------------------
    const featherCount = activeCounts.feathers;
    for (let i = 0; i < featherCount; i += 1) {
      const hNorm = fract(featherData.h0[i] + t * featherData.ascentSpeed[i]);
      const phase = featherData.phase[i];

      const yRaw =
        Y_MIN +
        hNorm * Y_SPAN +
        Math.sin(t * 1.15 + phase) * featherData.verticalSway[i];
      const y = clamp(yRaw, Y_MIN, Y_MAX);

      const rBase = evalCycloneRadius(hNorm, featherData.radialNorm[i], surge);
      const rGust = Math.sin(t * 0.85 + phase * 1.3) * featherData.radialSway[i];
      let r = clamp(rBase + rGust, R_MIN, R_MAX);

      // Rankine-like swirl: faster angular speed in tighter inner waist, sweeping slower up high
      const omega = featherData.orbitSpeed[i] / Math.pow(Math.max(r, 0.65), 0.40);
      let theta =
        featherData.theta0[i] +
        t * omega +
        Math.sin(t * 0.65 + phase) * 0.16;

      let px = Math.cos(theta) * r;
      let pz = Math.sin(theta) * r;

      if (hasPointer) {
        const dx = px - scratchLocalPointer.x;
        const dy = y - scratchLocalPointer.y;
        const dz = pz - scratchLocalPointer.z;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq < 7.84 && distSq > 0.0001) {
          const dist = Math.sqrt(distSq);
          const falloff = (1.0 - dist / 2.8) * pointerStrength;
          const push = falloff * falloff * 0.45;
          px += (dx / dist) * push;
          pz += (dz / dist) * push;
          const newR = clamp(Math.sqrt(px * px + pz * pz), R_MIN, R_MAX);
          theta = Math.atan2(pz, px) + falloff * 0.18;
          r = newR;
          px = Math.cos(theta) * r;
          pz = Math.sin(theta) * r;
        }
      }

      scratchPos.set(px, y, pz);

      // Compute smooth helical velocity tangent for aerodynamic glide alignment
      const cosTh = Math.cos(theta);
      const sinTh = Math.sin(theta);
      const drDt =
        evalCycloneRadiusSlope(hNorm, featherData.radialNorm[i]) *
        featherData.ascentSpeed[i] *
        speedFactor;
      const tangentialV = r * omega * speedFactor;
      const vx = -sinTh * tangentialV + cosTh * drDt;
      const vz = cosTh * tangentialV + sinTh * drDt;
      const vy = featherData.ascentSpeed[i] * Y_SPAN * speedFactor + 0.18;

      scratchVel.set(vx, vy, vz);
      if (scratchVel.lengthSq() > 1e-6) {
        scratchAxisY.copy(scratchVel).normalize();
      } else {
        scratchAxisY.set(0, 1, 0);
      }

      // Align outward face roughly radially outward from cyclone eye, then apply graceful roll & bank
      scratchAxisZ.set(cosTh, 0.15, sinTh).normalize();
      scratchAxisX.crossVectors(scratchAxisY, scratchAxisZ);
      if (scratchAxisX.lengthSq() < 1e-5) {
        scratchAxisX.set(1, 0, 0);
      } else {
        scratchAxisX.normalize();
      }
      scratchAxisZ.crossVectors(scratchAxisX, scratchAxisY).normalize();

      scratchBasisMat.makeBasis(scratchAxisX, scratchAxisY, scratchAxisZ);
      scratchQuat.setFromRotationMatrix(scratchBasisMat);

      const roll =
        t * featherData.rollSpeed[i] +
        Math.sin(t * 1.45 + phase) * 0.48;
      const pitch = Math.sin(t * 1.75 + phase * 1.2) * featherData.pitchAmp[i];
      const bank = 0.28 + Math.cos(t * 1.2 + phase) * featherData.bankAmp[i];
      scratchEuler.set(pitch, roll, bank, 'YXZ');
      scratchTumbleQuat.setFromEuler(scratchEuler);
      scratchQuat.multiply(scratchTumbleQuat);

      // Imperceptible scale ease-in/out at cyclone wrap edges
      const edgeScale =
        0.45 +
        0.55 *
          smoothstep(0.0, 0.05, hNorm) *
          (1.0 - smoothstep(0.95, 1.0, hNorm));
      const s = featherData.scale[i] * edgeScale;
      scratchScale.set(s, s, s);

      scratchMat.compose(scratchPos, scratchQuat, scratchScale);
      featherMesh.setMatrixAt(i, scratchMat);
    }
    featherMesh.instanceMatrix.needsUpdate = true;

    // -----------------------------------------------------------------------
    // 2. Update Tumbling Autumn-Gold & Silver Birch Leaves
    // -----------------------------------------------------------------------
    const leafCount = activeCounts.leaves;
    for (let i = 0; i < leafCount; i += 1) {
      const hNorm = fract(leafData.h0[i] + t * leafData.ascentSpeed[i]);
      const phase = leafData.phase[i];
      const gustPhase = leafData.gustPhase[i];

      const yRaw =
        Y_MIN +
        hNorm * Y_SPAN +
        Math.sin(t * 2.1 + gustPhase) * 0.12;
      const y = clamp(yRaw, Y_MIN, Y_MAX);

      const rBase = evalCycloneRadius(hNorm, leafData.radialNorm[i], surge);
      const rBreath = Math.sin(t * 1.6 + gustPhase) * leafData.radialBreath[i];
      let r = clamp(rBase + rBreath, R_MIN, R_MAX);

      const omega = leafData.orbitSpeed[i] / Math.pow(Math.max(r, 0.62), 0.48);
      let theta =
        leafData.theta0[i] +
        t * omega +
        Math.cos(t * 1.25 + phase) * 0.22;

      let px = Math.cos(theta) * r;
      let pz = Math.sin(theta) * r;

      if (hasPointer) {
        const dx = px - scratchLocalPointer.x;
        const dy = y - scratchLocalPointer.y;
        const dz = pz - scratchLocalPointer.z;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq < 9.0 && distSq > 0.0001) {
          const dist = Math.sqrt(distSq);
          const falloff = (1.0 - dist / 3.0) * pointerStrength;
          const push = falloff * falloff * 0.65;
          px += (dx / dist) * push;
          pz += (dz / dist) * push;
          const newR = clamp(Math.sqrt(px * px + pz * pz), R_MIN, R_MAX);
          theta = Math.atan2(pz, px) + falloff * 0.30;
          r = newR;
          px = Math.cos(theta) * r;
          pz = Math.sin(theta) * r;
        }
      }

      scratchPos.set(px, y, pz);

      const cosTh = Math.cos(theta);
      const sinTh = Math.sin(theta);

      // Base aerodynamic wind heading frame
      scratchAxisY.set(-sinTh, 0.34, cosTh).normalize();
      scratchAxisZ.set(cosTh, 0.0, sinTh);
      scratchAxisX.crossVectors(scratchAxisY, scratchAxisZ).normalize();
      scratchAxisZ.crossVectors(scratchAxisX, scratchAxisY).normalize();

      scratchBasisMat.makeBasis(scratchAxisX, scratchAxisY, scratchAxisZ);
      scratchQuat.setFromRotationMatrix(scratchBasisMat);

      // Realistic aerodynamic pitch / bank / flutter tumble oscillations
      const tumbleMode = leafData.tumbleMode[i];
      const pitchOsc =
        Math.sin(t * leafData.pitchFreq[i] + phase) * (0.68 + 0.55 * tumbleMode) +
        t * tumbleMode * 1.25;
      const bankOsc =
        Math.cos(t * leafData.bankFreq[i] + phase * 1.37) * 0.92 +
        0.36;
      const spinOsc =
        t * leafData.spinSpeed[i] +
        Math.sin(t * (leafData.pitchFreq[i] * 0.65) + gustPhase) * 0.85;

      scratchEuler.set(pitchOsc, spinOsc, bankOsc, 'YXZ');
      scratchTumbleQuat.setFromEuler(scratchEuler);
      scratchQuat.multiply(scratchTumbleQuat);

      const edgeScale =
        0.45 +
        0.55 *
          smoothstep(0.0, 0.045, hNorm) *
          (1.0 - smoothstep(0.955, 1.0, hNorm));
      const s = leafData.scale[i] * edgeScale;
      scratchScale.set(s, s, s);

      scratchMat.compose(scratchPos, scratchQuat, scratchScale);
      leafMesh.setMatrixAt(i, scratchMat);
    }
    leafMesh.instanceMatrix.needsUpdate = true;

    // -----------------------------------------------------------------------
    // 3. Update Luminous Dandelion Seed Tufts (dreamy outer zephyr drift)
    // -----------------------------------------------------------------------
    const seedCount = activeCounts.seeds;
    for (let i = 0; i < seedCount; i += 1) {
      const hNorm = fract(seedData.h0[i] + t * seedData.ascentSpeed[i]);
      const phase = seedData.phase[i];

      const yRaw =
        Y_MIN +
        hNorm * Y_SPAN +
        Math.sin(t * seedData.bobFreq[i] + phase) * 0.22;
      const y = clamp(yRaw, Y_MIN, Y_MAX);

      const rBase = evalCycloneRadius(hNorm, seedData.radialNorm[i], surge);
      const rMeander = Math.cos(t * 0.62 + phase * 1.15) * seedData.meanderAmp[i];
      let r = clamp(rBase + rMeander, 1.15, R_MAX);

      const omega = seedData.orbitSpeed[i] / Math.pow(Math.max(r, 1.0), 0.28);
      let theta =
        seedData.theta0[i] +
        t * omega +
        Math.sin(t * 0.48 + phase) * 0.20;

      let px = Math.cos(theta) * r;
      let pz = Math.sin(theta) * r;

      if (hasPointer) {
        const dx = px - scratchLocalPointer.x;
        const dy = y - scratchLocalPointer.y;
        const dz = pz - scratchLocalPointer.z;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq < 10.24 && distSq > 0.0001) {
          const dist = Math.sqrt(distSq);
          const falloff = (1.0 - dist / 3.2) * pointerStrength;
          const push = falloff * falloff * 0.52;
          px += (dx / dist) * push;
          pz += (dz / dist) * push;
          const newR = clamp(Math.sqrt(px * px + pz * pz), R_MIN, R_MAX);
          theta = Math.atan2(pz, px) + falloff * 0.14;
          r = newR;
          px = Math.cos(theta) * r;
          pz = Math.sin(theta) * r;
        }
      }

      scratchPos.set(px, y, pz);

      // Camera-facing billboard with gentle zephyr sway tilt so the parachute leans naturally in the breeze
      scratchToCam.copy(scratchLocalCamera).sub(scratchPos);
      if (scratchToCam.lengthSq() > 1e-6) {
        scratchAxisZ.copy(scratchToCam).normalize();
      } else {
        scratchAxisZ.set(0, 0, 1);
      }

      scratchAxisX.crossVectors(scratchUp, scratchAxisZ);
      if (scratchAxisX.lengthSq() < 1e-5) {
        scratchAxisX.set(1, 0, 0);
      } else {
        scratchAxisX.normalize();
      }
      scratchAxisY.crossVectors(scratchAxisZ, scratchAxisX).normalize();

      // Project tangent breeze direction onto camera right axis to lean parachute into the current
      const tangX = -Math.sin(theta);
      const tangZ = Math.cos(theta);
      const screenFlow = tangX * scratchAxisX.x + tangZ * scratchAxisX.z;
      const swayAngle =
        -screenFlow * (0.20 + 0.14 * surge) +
        Math.sin(t * 1.75 + phase) * seedData.swayAmp[i];
      const cosS = Math.cos(swayAngle);
      const sinS = Math.sin(swayAngle);

      const rx = scratchAxisX.x;
      const ry = scratchAxisX.y;
      const rz = scratchAxisX.z;
      const ux = scratchAxisY.x;
      const uy = scratchAxisY.y;
      const uz = scratchAxisY.z;

      scratchAxisX.set(
        rx * cosS + ux * sinS,
        ry * cosS + uy * sinS,
        rz * cosS + uz * sinS,
      );
      scratchAxisY.set(
        -rx * sinS + ux * cosS,
        -ry * sinS + uy * cosS,
        -rz * sinS + uz * cosS,
      );

      scratchBasisMat.makeBasis(scratchAxisX, scratchAxisY, scratchAxisZ);
      scratchQuat.setFromRotationMatrix(scratchBasisMat);

      const edgeScale =
        0.50 +
        0.50 *
          smoothstep(0.0, 0.06, hNorm) *
          (1.0 - smoothstep(0.94, 1.0, hNorm));
      const s = seedData.scale[i] * edgeScale;
      scratchScale.set(s, s, s);

      scratchMat.compose(scratchPos, scratchQuat, scratchScale);
      seedMesh.setMatrixAt(i, scratchMat);
    }
    seedMesh.instanceMatrix.needsUpdate = true;
  };

  // Populate ALL max instance matrices first so switching quality tiers never reveals uninitialized origin matrices
  activeCounts = QUALITY_COUNTS.ultra;
  scratchLocalCamera.set(6.7, 4.0, 7.9);
  updateTransforms(0.0, 1.0, 0.0, false, 0.0);
  applyQuality(ctx.quality);

  const setQuality = (quality: QualityTier): void => {
    if (disposed) return;
    applyQuality(quality);
    updateTransforms(
      simTime,
      featherUniforms.uIntensity.value,
      featherUniforms.uSurge.value,
      false,
      0.0,
    );
  };

  const update = (state: ElementUpdateState): void => {
    if (disposed) return;

    const intensity = clamp(state.intensity, 0.2, 2.0);
    const surge = clamp(state.surge, 0.0, 1.0);
    const speedMult = (0.72 + 0.34 * intensity) * (1.0 + surge * 0.65);

    // Smooth integrated time during normal frames; deterministic snap when setTime() jumps
    if (lastStateTime < 0.0 || Math.abs(state.time - lastStateTime) > 0.5) {
      simTime = state.time * speedMult;
    } else if (state.dt > 0.0) {
      simTime += state.dt * speedMult;
    }
    lastStateTime = state.time;

    // Resolve group world offset without allocating (supports parent anchor translation cleanly)
    scratchGroupOrigin.copy(group.position);
    if (group.parent) {
      scratchGroupOrigin.add(group.parent.position);
    }

    scratchLocalCamera.copy(state.cameraPos).sub(scratchGroupOrigin);

    const hasPointer =
      state.pointer.active &&
      state.pointer.strength > 0.001 &&
      (state.pointer.nearestElement === 'air' ||
        state.pointer.nearestElement === null);
    if (hasPointer) {
      scratchLocalPointer.copy(state.pointer.worldPos).sub(scratchGroupOrigin);
    }

    featherUniforms.uTime.value = state.time;
    featherUniforms.uIntensity.value = intensity;
    featherUniforms.uSurge.value = surge;

    leafUniforms.uTime.value = state.time;
    leafUniforms.uIntensity.value = intensity;
    leafUniforms.uSurge.value = surge;

    seedUniforms.uTime.value = state.time;
    seedUniforms.uIntensity.value = intensity;
    seedUniforms.uSurge.value = surge;

    updateTransforms(
      simTime,
      intensity,
      surge,
      hasPointer,
      clamp(state.pointer.strength, 0.0, 1.5),
    );
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    featherGeo.dispose();
    featherMaterial.dispose();
    featherMesh.dispose();

    leafGeo.dispose();
    leafMaterial.dispose();
    leafMesh.dispose();

    seedGeo.dispose();
    seedMaterial.dispose();
    seedMesh.dispose();

    group.clear();
  };

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
