import * as THREE from 'three';
import {
  ELEMENT_ANCHORS,
  QUALITY_MULTIPLIERS,
  WATER_SURFACE_Y,
} from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

const TWO_PI = Math.PI * 2;
const VORTEX_RENDER_ORDER = 12;

interface StreamSpec {
  readonly name: string;
  readonly startAngle: number;
  readonly sweepAngle: number;
  readonly launchRadius: number;
  readonly midMinRadius: number;
  readonly crownClearRadius: number;
  readonly apexRadius: number;
  readonly plungeRadius: number;
  readonly peakHeight: number;
  readonly archSkew: number;
  readonly baseTubeRadius: number;
  readonly ribbonAspect: number;
  readonly helicalTwists: number;
  readonly swellFreq: number;
  readonly phase: number;
  readonly orbitSpeedScale: number;
  readonly flowSpeed: number;
  readonly baseY: number;
  readonly lengthSegments: number;
  readonly radialSegments: number;
  readonly isWhip: boolean;
}

const STREAM_SPECS: readonly StreamSpec[] = [
  // 3 Hero Orbiting Double-Helix Liquid Streams
  {
    name: 'water-vortex-stream-1',
    startAngle: 0.15,
    sweepAngle: Math.PI * 1.72,
    launchRadius: 2.28,
    midMinRadius: 1.38,
    crownClearRadius: 1.88,
    apexRadius: 1.46,
    plungeRadius: 2.04,
    peakHeight: 5.18,
    archSkew: 0.24,
    baseTubeRadius: 0.165,
    ribbonAspect: 1.28,
    helicalTwists: 2.5,
    swellFreq: 14.0,
    phase: 0.0,
    orbitSpeedScale: 1.0,
    flowSpeed: 2.35,
    baseY: 0.34,
    lengthSegments: 120,
    radialSegments: 22,
    isWhip: false,
  },
  {
    name: 'water-vortex-stream-2',
    startAngle: (TWO_PI / 3) + 0.15,
    sweepAngle: Math.PI * 1.86,
    launchRadius: 2.42,
    midMinRadius: 1.54,
    crownClearRadius: 2.02,
    apexRadius: 1.62,
    plungeRadius: 2.22,
    peakHeight: 4.82,
    archSkew: -0.18,
    baseTubeRadius: 0.152,
    ribbonAspect: 1.32,
    helicalTwists: 3.0,
    swellFreq: 16.0,
    phase: 2.094,
    orbitSpeedScale: 0.92,
    flowSpeed: 2.55,
    baseY: 0.34,
    lengthSegments: 120,
    radialSegments: 22,
    isWhip: false,
  },
  {
    name: 'water-vortex-stream-3',
    startAngle: (TWO_PI * 2) / 3 + 0.15,
    sweepAngle: Math.PI * 1.64,
    launchRadius: 2.14,
    midMinRadius: 1.34,
    crownClearRadius: 1.82,
    apexRadius: 1.34,
    plungeRadius: 2.36,
    peakHeight: 5.38,
    archSkew: 0.16,
    baseTubeRadius: 0.172,
    ribbonAspect: 1.24,
    helicalTwists: 2.25,
    swellFreq: 13.0,
    phase: 4.189,
    orbitSpeedScale: 1.08,
    flowSpeed: 2.25,
    baseY: 0.34,
    lengthSegments: 120,
    radialSegments: 22,
    isWhip: false,
  },
  // 2 Sleek Braided Inner Double-Helix Liquid Whips coiling tightly around the funnel waist
  {
    name: 'water-vortex-whip-1',
    startAngle: 0.95,
    sweepAngle: Math.PI * 2.55,
    launchRadius: 1.48,
    midMinRadius: 0.68,
    crownClearRadius: 1.42,
    apexRadius: 1.18,
    plungeRadius: 1.65,
    peakHeight: 4.58,
    archSkew: 0.14,
    baseTubeRadius: 0.068,
    ribbonAspect: 1.45,
    helicalTwists: 3.5,
    swellFreq: 20.0,
    phase: 1.15,
    orbitSpeedScale: 1.42,
    flowSpeed: 3.1,
    baseY: 0.37,
    lengthSegments: 96,
    radialSegments: 16,
    isWhip: true,
  },
  {
    name: 'water-vortex-whip-2',
    startAngle: 0.95 + Math.PI,
    sweepAngle: Math.PI * 2.55,
    launchRadius: 1.54,
    midMinRadius: 0.72,
    crownClearRadius: 1.48,
    apexRadius: 1.24,
    plungeRadius: 1.58,
    peakHeight: 4.44,
    archSkew: -0.12,
    baseTubeRadius: 0.064,
    ribbonAspect: 1.45,
    helicalTwists: 3.5,
    swellFreq: 18.0,
    phase: 4.29,
    orbitSpeedScale: 1.42,
    flowSpeed: 3.2,
    baseY: 0.37,
    lengthSegments: 96,
    radialSegments: 16,
    isWhip: true,
  },
];

function smoothstepJS(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Evaluates (radius, y) of the hero central swirling water-spout funnel.
 * Rises seamlessly from y = 0.38 (just beneath WATER_SURFACE_Y = 0.45),
 * pinches through a sculptural hourglass waist, flares into a graceful chalice,
 * and rolls outward into a breaking liquid crest at y ~ 4.65.
 */
function sampleMainFunnelProfile(t: number, out: { r: number; y: number }): void {
  const baseY = 0.38;
  const crestPeakY = 4.66;

  // Height climbs smoothly to peak around t = 0.90, then curls slightly downward like a breaking wave lip.
  const mainRise = baseY + (crestPeakY - baseY) * Math.pow(t, 0.94);
  const lipCurl = smoothstepJS(0.84, 1.0, t);
  const y = mainRise - lipCurl * lipCurl * 0.24;

  // Hourglass funnel profile: broad whirlpool base -> sleek tornado waist -> flaring chalice -> curling lip.
  const baseSkirt = 0.92 * Math.exp(-t * 6.2);
  const waistCore = 0.33 + 0.04 * Math.sin(t * Math.PI);
  const upperChalice = 0.72 * Math.pow(smoothstepJS(0.24, 0.92, t), 1.65);
  const breakingLip = 0.38 * Math.pow(lipCurl, 1.35);

  out.r = waistCore + baseSkirt + upperChalice + breakingLip;
  out.y = y;
}

/**
 * Evaluates (radius, y) of the luminous condensed inner upwelling water column.
 */
function sampleInnerCoreProfile(t: number, out: { r: number; y: number }): void {
  const y = 0.38 + t * 3.96;
  const baseRoot = 0.36 * Math.exp(-t * 5.8);
  const waist = 0.165;
  const upperBloom = 0.26 * Math.pow(smoothstepJS(0.28, 0.84, t), 1.45);
  const tipTaper = 1.0 - 0.56 * smoothstepJS(0.84, 1.0, t);
  out.r = (waist + baseRoot + upperBloom) * tipTaper;
  out.y = y;
}

/**
 * Evaluates (radius, y) of the dynamic splash-collar skirting the vortex base
 * where the rising spout erupts from the Gerstner pool surface.
 */
function sampleBaseCollarProfile(t: number, out: { r: number; y: number }): void {
  // Scoops gracefully inward and upward from r = 1.62, y = 0.38 to r = 0.62, y = 1.18.
  const y = 0.38 + 0.80 * Math.pow(t, 1.12);
  const r = 1.62 - 1.02 * Math.pow(t, 0.68) + 0.08 * Math.sin(t * Math.PI);
  out.r = r;
  out.y = y;
}

/**
 * Builds a high-density parametric revolved surface with precomputed
 * azimuthal tangent (aFrameTangent) and meridional bitangent (aFrameBitangent)
 * so the vertex shader can analytically recompute exact perturbed normals
 * across carved spiral wave crests.
 */
function buildParametricFunnelGeometry(
  radialSegments: number,
  heightSegments: number,
  profileFn: (t: number, out: { r: number; y: number }) => void,
  boundingSphereCenterY: number,
  boundingSphereRadius: number,
): THREE.BufferGeometry {
  const cols = radialSegments + 1;
  const rows = heightSegments + 1;
  const vertCount = cols * rows;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const tangents = new Float32Array(vertCount * 3);
  const bitangents = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  const pCur = { r: 0, y: 0 };
  const pPrev = { r: 0, y: 0 };
  const pNext = { r: 0, y: 0 };
  const eps = 1.0 / (heightSegments * 2);

  let vIdx = 0;
  for (let iy = 0; iy < rows; iy++) {
    const v = iy / heightSegments;
    profileFn(v, pCur);
    profileFn(Math.max(0, v - eps), pPrev);
    profileFn(Math.min(1, v + eps), pNext);

    const dr = pNext.r - pPrev.r;
    const dy = pNext.y - pPrev.y;
    const merLen = Math.hypot(dr, dy) || 1.0;
    const merR = dr / merLen;
    const merY = dy / merLen;

    // Outward normal in (r, y) plane perpendicular to meridional tangent (merR, merY).
    const normR = merY;
    const normY = -merR;

    for (let ix = 0; ix < cols; ix++) {
      const u = ix / radialSegments;
      const theta = u * TWO_PI;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const p3 = vIdx * 3;
      const p2 = vIdx * 2;

      positions[p3] = pCur.r * cosT;
      positions[p3 + 1] = pCur.y;
      positions[p3 + 2] = pCur.r * sinT;

      // Azimuthal tangent (direction of increasing theta)
      tangents[p3] = -sinT;
      tangents[p3 + 1] = 0.0;
      tangents[p3 + 2] = cosT;

      // Meridional bitangent (direction of increasing v / upward profile)
      bitangents[p3] = merR * cosT;
      bitangents[p3 + 1] = merY;
      bitangents[p3 + 2] = merR * sinT;

      // Outward geometric normal
      normals[p3] = normR * cosT;
      normals[p3 + 1] = normY;
      normals[p3 + 2] = normR * sinT;

      uvs[p2] = u;
      uvs[p2 + 1] = v;

      vIdx++;
    }
  }

  const indices: number[] = [];
  for (let iy = 0; iy < heightSegments; iy++) {
    for (let ix = 0; ix < radialSegments; ix++) {
      const a = iy * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      // Outward CCW winding
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('aFrameTangent', new THREE.BufferAttribute(tangents, 3));
  geometry.setAttribute('aFrameBitangent', new THREE.BufferAttribute(bitangents, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(0, boundingSphereCenterY, 0),
    boundingSphereRadius,
  );

  return geometry;
}

/**
 * Evaluates a point along one of the orbiting double-helix liquid arc trajectories.
 * Guaranteed to launch & plunge below WATER_SURFACE_Y (y = 0.34..0.37, well above y = 0),
 * weave gracefully around the central funnel waist, clear the flaring crown lip,
 * and peak heroically up to y = 4.8..5.4.
 */
function sampleStreamCenterline(spec: StreamSpec, s: number, out: THREE.Vector3): void {
  const sinPi = Math.sin(Math.PI * s);
  const archBase = Math.pow(Math.max(sinPi, 0.0), 0.78);
  const skew = spec.archSkew * Math.sin(TWO_PI * s) * Math.pow(Math.max(sinPi, 0.0), 0.9);
  const y = spec.baseY + (spec.peakHeight - spec.baseY) * archBase + skew;

  // Smooth radial choreography:
  // launches inside basin -> hugs waist -> clears flaring crown -> arches gracefully at apex -> plunges into pool.
  const launchToPlunge =
    spec.launchRadius * (1.0 - s) + spec.plungeRadius * s;
  const waistPull = Math.exp(-Math.pow((s - 0.24) / 0.17, 2.0));
  const crownSwing = Math.exp(-Math.pow((s - 0.64) / 0.20, 2.0));
  const apexInward = Math.exp(-Math.pow((s - 0.48) / 0.16, 2.0));

  let r = launchToPlunge;
  r = THREE.MathUtils.lerp(r, spec.midMinRadius, waistPull * 0.78);
  r = THREE.MathUtils.lerp(r, spec.crownClearRadius, crownSwing * 0.62);
  r = THREE.MathUtils.lerp(r, spec.apexRadius, apexInward * 0.38);

  // Subtle organic helical S-wave ripple in radius
  r += 0.075 * Math.sin(s * Math.PI * 3.0 + spec.phase) * sinPi;

  const angle =
    spec.startAngle +
    spec.sweepAngle * (s + 0.045 * Math.sin(TWO_PI * s));

  out.set(r * Math.cos(angle), y, r * Math.sin(angle));
}

/**
 * Builds an organically tapering, elliptically twisted 3D liquid tube using
 * twist-free Parallel-Transport (Bishop) frames along the centerline curve.
 */
function buildSculptedLiquidStreamGeometry(spec: StreamSpec): THREE.BufferGeometry {
  const segL = spec.lengthSegments;
  const segR = spec.radialSegments;
  const rows = segL + 1;
  const cols = segR + 1;
  const vertCount = rows * cols;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const tangents = new Float32Array(vertCount * 3);
  const bitangents = new Float32Array(vertCount * 3);
  const spinePositions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  // Precompute centerline points & smooth tangents
  const centers: THREE.Vector3[] = new Array(rows);
  const spineTangents: THREE.Vector3[] = new Array(rows);
  const pPrev = new THREE.Vector3();
  const pNext = new THREE.Vector3();
  const ds = 1.0 / (segL * 2);

  for (let i = 0; i < rows; i++) {
    const s = i / segL;
    const p = new THREE.Vector3();
    sampleStreamCenterline(spec, s, p);
    centers[i] = p;

    sampleStreamCenterline(spec, Math.max(0, s - ds), pPrev);
    sampleStreamCenterline(spec, Math.min(1, s + ds), pNext);
    spineTangents[i] = new THREE.Vector3().subVectors(pNext, pPrev).normalize();
  }

  // Parallel-transport (Bishop) frame propagation for smooth, pinch-free normals
  const frameN: THREE.Vector3[] = new Array(rows);
  const frameB: THREE.Vector3[] = new Array(rows);

  const upHint = new THREE.Vector3(0, 1, 0);
  const initialN = new THREE.Vector3().crossVectors(spineTangents[0], upHint);
  if (initialN.lengthSq() < 1e-4) {
    initialN.set(1, 0, 0);
  }
  initialN.normalize();
  frameN[0] = initialN;
  frameB[0] = new THREE.Vector3().crossVectors(spineTangents[0], initialN).normalize();

  const rotAxis = new THREE.Vector3();
  const rotQuat = new THREE.Quaternion();

  for (let i = 1; i < rows; i++) {
    const tPrev = spineTangents[i - 1];
    const tCur = spineTangents[i];
    rotAxis.crossVectors(tPrev, tCur);
    const sinA = rotAxis.length();
    const cosA = THREE.MathUtils.clamp(tPrev.dot(tCur), -1, 1);

    const nextN = frameN[i - 1].clone();
    if (sinA > 1e-6) {
      rotAxis.divideScalar(sinA);
      rotQuat.setFromAxisAngle(rotAxis, Math.atan2(sinA, cosA));
      nextN.applyQuaternion(rotQuat);
    }
    // Re-orthogonalize against tCur
    nextN.addScaledVector(tCur, -nextN.dot(tCur)).normalize();
    frameN[i] = nextN;
    frameB[i] = new THREE.Vector3().crossVectors(tCur, nextN).normalize();
  }

  const radialDir = new THREE.Vector3();
  const surfaceNorm = new THREE.Vector3();
  const circTan = new THREE.Vector3();
  const vertexPos = new THREE.Vector3();

  let vIdx = 0;
  for (let i = 0; i < rows; i++) {
    const s = i / segL;
    const center = centers[i];
    const T = spineTangents[i];
    const N = frameN[i];
    const B = frameB[i];

    // Hydrodynamic thickness envelope:
    // Smoothly tapers at launch/plunge, full surging belly in lower-mid ascent,
    // gracefully slender across high apex, with organic Rayleigh-Plateau swells.
    const endTaper = Math.pow(Math.max(Math.sin(Math.PI * s), 0.0001), 0.44);
    const apexSlim = 1.0 - 0.30 * Math.exp(-Math.pow((s - 0.52) / 0.24, 2.0));
    const organicSwell =
      1.0 +
      0.16 * Math.sin(s * spec.swellFreq + spec.phase) +
      0.09 * Math.cos(s * (spec.swellFreq * 1.73) - spec.phase * 0.7);
    const radiusBase = Math.max(0.012, spec.baseTubeRadius * endTaper * apexSlim * organicSwell);

    // Sculpted rotating elliptical water-ribbon cross-section
    const rMajor = radiusBase * spec.ribbonAspect;
    const rMinor = radiusBase / Math.sqrt(spec.ribbonAspect);
    const twist = s * spec.helicalTwists * TWO_PI + spec.phase;
    const cosTw = Math.cos(twist);
    const sinTw = Math.sin(twist);

    for (let j = 0; j < cols; j++) {
      const vFrac = j / segR;
      const phi = vFrac * TWO_PI;
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);

      // Local ellipse point & outward normal in twisted cross-section plane
      const lx = rMajor * cosP;
      const ly = rMinor * sinP;
      const nx = cosP / rMajor;
      const ny = sinP / rMinor;
      // Circumferential tangent around ellipse
      const tx = -rMajor * sinP;
      const ty = rMinor * cosP;

      // Rotate by helical twist in (N, B) frame
      const rn = lx * cosTw - ly * sinTw;
      const rb = lx * sinTw + ly * cosTw;

      const nn = nx * cosTw - ny * sinTw;
      const nb = nx * sinTw + ny * cosTw;

      const tn = tx * cosTw - ty * sinTw;
      const tb = tx * sinTw + ty * cosTw;

      radialDir
        .set(0, 0, 0)
        .addScaledVector(N, rn)
        .addScaledVector(B, rb);
      vertexPos.copy(center).add(radialDir);

      surfaceNorm
        .set(0, 0, 0)
        .addScaledVector(N, nn)
        .addScaledVector(B, nb)
        .normalize();

      circTan
        .set(0, 0, 0)
        .addScaledVector(N, tn)
        .addScaledVector(B, tb)
        .normalize();

      const p3 = vIdx * 3;
      const p2 = vIdx * 2;

      positions[p3] = vertexPos.x;
      positions[p3 + 1] = vertexPos.y;
      positions[p3 + 2] = vertexPos.z;

      normals[p3] = surfaceNorm.x;
      normals[p3 + 1] = surfaceNorm.y;
      normals[p3 + 2] = surfaceNorm.z;

      tangents[p3] = circTan.x;
      tangents[p3 + 1] = circTan.y;
      tangents[p3 + 2] = circTan.z;

      bitangents[p3] = T.x;
      bitangents[p3 + 1] = T.y;
      bitangents[p3 + 2] = T.z;

      spinePositions[p3] = center.x;
      spinePositions[p3 + 1] = center.y;
      spinePositions[p3 + 2] = center.z;

      uvs[p2] = vFrac;
      uvs[p2 + 1] = s;

      vIdx++;
    }
  }

  const indices: number[] = [];
  for (let i = 0; i < segL; i++) {
    for (let j = 0; j < segR; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('aFrameTangent', new THREE.BufferAttribute(tangents, 3));
  geometry.setAttribute('aFrameBitangent', new THREE.BufferAttribute(bitangents, 3));
  geometry.setAttribute('aSpinePos', new THREE.BufferAttribute(spinePositions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(0, 3.2, 0),
    5.5,
  );

  return geometry;
}

// ============================================================================
// GLSL ES 1.00 SHADERS — Translucent Liquid-Glass Optics & Spiral Fluid Carving
// ============================================================================

const HV_LIQUID_FRAGMENT_SHARED = /* glsl */ `
${GLSL_NOISE_COMMON}

const float HV_FRAG_TWO_PI = 6.28318530718;

vec3 hvSafeNormalize(vec3 v, vec3 fb) {
  float len = length(v);
  return len > 0.0001 ? (v / len) : fb;
}

vec3 hvSoftCapHDR(vec3 col, vec3 ceiling) {
  vec3 safeCol = max(col, vec3(0.0));
  vec3 knee = ceiling * 0.62;
  vec3 excess = max(safeCol - knee, vec3(0.0));
  vec3 head = max(ceiling - knee, vec3(0.01));
  vec3 compressed = knee + head * (excess / (excess + head));
  return min(mix(safeCol, compressed, step(knee, safeCol)), ceiling);
}

vec3 hvSanctumEnvReflect(vec3 R) {
  float ry = clamp(R.y, -1.0, 1.0);
  // Deep wet midnight-sapphire & twilight-indigo environment reflection for glassy refractive contrast
  vec3 nadirCol = vec3(0.002, 0.032, 0.095);
  vec3 horizonCol = vec3(0.022, 0.068, 0.165);
  vec3 zenithCol = vec3(0.008, 0.022, 0.085);

  vec3 envCol = ry >= 0.0
    ? mix(horizonCol, zenithCol, pow(max(ry, 0.0001), 0.68))
    : mix(horizonCol, nadirCol, pow(max(-ry, 0.0001), 0.72));

  // Crisp narrow celestial cyan reflection ribbon (matching Sanctum HDRI panels without frosting)
  vec3 celestialDir = normalize(vec3(0.42, 0.78, 0.46));
  float celestialStrip = pow(max(dot(R, celestialDir), 0.0001), 22.0);
  envCol += vec3(0.14, 0.52, 0.76) * celestialStrip * 0.72;

  // High zenith cool-silver specular skylight band
  float zenithStrip = smoothstep(0.72, 0.97, ry) * (0.65 + 0.35 * sin(R.x * 4.5 + R.z * 3.2));
  envCol += vec3(0.26, 0.56, 0.78) * zenithStrip * 0.36;

  // Subtle warm distant Fire-Sanctum amber micro-glint for glossy dark-water contrast
  vec3 fireSideDir = normalize(vec3(-0.88, 0.28, 0.18));
  float warmGlint = pow(max(dot(R, fireSideDir), 0.0001), 24.0);
  envCol += vec3(0.55, 0.24, 0.08) * warmGlint * 0.22;

  // Upward saturated turquoise-sapphire caustic bounce from the illuminated basin below
  float poolBounce = smoothstep(0.12, 0.78, -ry);
  envCol += vec3(0.006, 0.26, 0.48) * poolBounce * 0.42;

  return envCol;
}

/**
 * Evaluates seamless 360-degree helical cylindrical 3D capillary wave height
 * so there is ZERO vertical seam where uv.x wraps from 1.0 to 0.0.
 */
float hvCapillaryHeight(
  float angle,
  float v,
  float time,
  float cylRadius,
  float vFreq,
  float spiralTwist,
  float flowSpeed,
  float qualityScale
) {
  float a1 = angle - v * spiralTwist;
  vec3 p1 = vec3(cos(a1) * cylRadius, v * vFreq - time * flowSpeed, sin(a1) * cylRadius);

  float a2 = angle * 2.0 + v * (spiralTwist * 0.55);
  float r2 = cylRadius * 1.65;
  vec3 p2 = vec3(cos(a2) * r2, v * (vFreq * 1.62) - time * (flowSpeed * 1.48), sin(a2) * r2);

  return snoise3(p1) * 0.68 + snoise3(p2) * 0.32 * qualityScale;
}

vec3 hvComputeCapillaryNormal(
  vec3 baseN,
  vec3 baseT,
  vec3 baseB,
  vec2 uvCoord,
  float time,
  float cylRadius,
  float vFreq,
  float spiralTwist,
  float flowSpeed,
  float rippleStrength,
  float qualityScale
) {
  // Orthonormal tangent frame aligned cleanly with the surface's true flow bitangent
  vec3 N = normalize(baseN + vec3(0.00001));
  vec3 T = baseT - N * dot(baseT, N);
  float tLen = length(T);
  T = tLen > 0.0001 ? T / tLen : normalize(cross(N, vec3(0.0, 1.0, 0.001)));
  vec3 B = cross(N, T);
  if (dot(B, baseB) < 0.0) {
    B = -B;
  }
  B = normalize(B + vec3(0.00001));

  float angle = uvCoord.x * HV_FRAG_TWO_PI;
  float v = uvCoord.y;
  float epsA = 0.045;
  float epsV = 0.012;

  float h0 = hvCapillaryHeight(angle, v, time, cylRadius, vFreq, spiralTwist, flowSpeed, qualityScale);
  float ha = hvCapillaryHeight(angle + epsA, v, time, cylRadius, vFreq, spiralTwist, flowSpeed, qualityScale);
  float hv = hvCapillaryHeight(angle, v + epsV, time, cylRadius, vFreq, spiralTwist, flowSpeed, qualityScale);

  float dHdu = (ha - h0) / (epsA * max(cylRadius, 0.5));
  float dHdv = (hv - h0) / (epsV * max(vFreq, 1.0));

  return normalize(N - T * (dHdu * rippleStrength) - B * (dHdv * rippleStrength * 0.88));
}
`;

const FUNNEL_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

attribute vec3 aFrameTangent;
attribute vec3 aFrameBitangent;

uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uLayerMode; // 0.0 = main funnel, 1.0 = inner core, 2.0 = base collar
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vWorldTangent;
varying vec3 vWorldBitangent;
varying vec2 vUv;
varying float vHeightNorm;
varying float vRidgeFactor;
varying float vPointerGlow;

const float HV_TWO_PI = 6.28318530718;

float hvFunnelWave(float theta, float v, float time, float energy, float mode) {
  // Base anchored smoothly inside the pool; crests amplify along body and breaking crown
  float baseEnvelope = smoothstep(0.0, 0.14, v);
  float bodyWeight = 0.55 + 0.65 * smoothstep(0.28, 0.92, v);

  if (mode < 0.5) {
    // Hero outer funnel: bold 3-start + 5-start sculpted spiral water ridges + fluid turbulence
    float spiralPrimary = sin(theta * 3.0 - v * 13.5 + time * 3.5);
    float spiralSecondary = sin(theta * 5.0 - v * 21.5 + time * 5.2) * 0.44;
    float spiralFine = sin(theta * 8.0 - v * 31.0 + time * 7.1) * 0.18;

    vec3 noiseP = vec3(cos(theta) * 1.35, v * 4.4 - time * 1.75, sin(theta) * 1.35);
    float fluidBillow = snoise3(noiseP) * 0.52;

    float wave = (spiralPrimary + spiralSecondary + spiralFine + fluidBillow) * 0.072;
    return wave * baseEnvelope * bodyWeight * energy;
  } else if (mode < 1.5) {
    // Inner condensed hydro-core: rapid tight helical corkscrew ribs
    float coreRibs = sin(theta * 4.0 - v * 18.0 + time * 5.6) * 0.65;
    float corePulse = sin(v * 14.0 - time * 6.2) * 0.35;
    vec3 noiseP = vec3(cos(theta) * 1.1, v * 5.2 - time * 2.4, sin(theta) * 1.1);
    float turb = snoise3(noiseP) * 0.35;
    return (coreRibs + corePulse + turb) * 0.036 * baseEnvelope * energy;
  } else {
    // Vortex base splash-collar: fluted rising wave petals emerging from the pool
    float petals = sin(theta * 5.0 - v * 7.5 + time * 3.2) * 0.68;
    float ripples = sin(theta * 9.0 - v * 12.0 + time * 4.9) * 0.32;
    float fadeTop = 1.0 - smoothstep(0.75, 1.0, v);
    return (petals + ripples) * 0.055 * baseEnvelope * (0.45 + 0.55 * fadeTop) * energy;
  }
}

void main() {
  vUv = uv;
  float v = uv.y;
  float theta = uv.x * HV_TWO_PI;
  vHeightNorm = v;

  float energy = (0.78 + 0.28 * uIntensity + 0.48 * uSurge);
  float heightScale = 0.86 + 0.14 * uIntensity + 0.17 * uSurge;
  float radialSurge = 1.0 + 0.07 * (uIntensity - 1.0) + 0.13 * uSurge;

  // Sculptural spiral displacement + exact finite-difference normal perturbation
  float h0 = hvFunnelWave(theta, v, uTime, energy, uLayerMode);
  float epsU = 0.06;
  float epsV = 0.015;
  float hu = hvFunnelWave(theta + epsU, v, uTime, energy, uLayerMode);
  float hv = hvFunnelWave(theta, v + epsV, uTime, energy, uLayerMode);

  float dHdu = (hu - h0) / epsU;
  float dHdv = (hv - h0) / epsV;

  // Scale base geometry height cleanly from pool entry y = 0.38 so water contact never lifts
  vec3 pos = position;
  float baseY = 0.38;
  pos.x *= radialSurge;
  pos.z *= radialSurge;
  pos.y = baseY + (pos.y - baseY) * heightScale;

  // Asymmetric breaking wave crest lobes along the top rim of the hero funnel
  float crestLobe = 0.0;
  if (uLayerMode < 0.5) {
    float crownMask = smoothstep(0.68, 1.0, v);
    float lobeWave =
      sin(theta * 3.0 - uTime * 2.35) * 0.58 +
      sin(theta * 5.0 - uTime * 3.45 + 1.1) * 0.28 +
      cos(theta * 2.0 - uTime * 1.6) * 0.22;
    crestLobe = lobeWave * crownMask;
    pos.y += crestLobe * 0.24 * energy;
    // Outward splash flare on breaking wave peaks
    vec2 radialOut = normalize(vec2(pos.x, pos.z) + vec2(0.00001));
    pos.xz += radialOut * (max(crestLobe, 0.0) * 0.16 * energy);
  } else if (uLayerMode > 1.5) {
    // Undulating fluted rim on the base splash-collar
    float collarCrest = smoothstep(0.55, 1.0, v);
    pos.y += (sin(theta * 5.0 - uTime * 2.9) * 0.11 + cos(theta * 8.0 - uTime * 4.1) * 0.05) * collarCrest * energy;
  }

  // Apply radial spiral wave carving along the geometric normal
  vec3 geomN = normalize(normal + vec3(0.00001));
  pos += geomN * h0;

  // Living helical centerline sway (zero at water entry, graceful fluid arc toward crest)
  float swayMask = pow(max(v, 0.0001), 1.35);
  float swayAmp = (uLayerMode > 1.5 ? 0.025 : 0.095) * (0.85 + 0.35 * uSurge);
  float swayAngle = uTime * 1.15 - v * 2.6;
  pos.x += cos(swayAngle) * swayAmp * swayMask;
  pos.z += sin(swayAngle * 0.92 + 0.5) * swayAmp * swayMask;

  // Subtle interactive pointer attraction & vortex swirl bend
  vPointerGlow = 0.0;
  if (uPointerStrength > 0.001) {
    vec2 toPtrXZ = uLocalPointer.xz - vec2(pos.x, pos.z);
    float ptrDist = length(toPtrXZ);
    float prox = (1.0 - smoothstep(0.4, 5.2, ptrDist)) * uPointerStrength;
    vec2 pullDir = toPtrXZ / max(ptrDist, 0.25);
    // Gentle attraction + tangential swirl pull
    vec2 swirlDir = vec2(-pullDir.y, pullDir.x);
    float bendWeight = swayMask * prox * (uLayerMode > 1.5 ? 0.12 : 0.42);
    pos.xz += (pullDir * 0.72 + swirlDir * 0.45) * bendWeight;
    pos.y += prox * 0.16 * smoothstep(0.25, 0.95, v);
    vPointerGlow = clamp(prox * (0.45 + 0.55 * smoothstep(0.15, 0.9, v)), 0.0, 1.0);
  }

  // Recompute physically accurate perturbed surface normal from spiral wave slopes
  float approxRadius = max(length(position.xz) * radialSurge, 0.22);
  float arcScaleU = approxRadius;
  float arcScaleV = (uLayerMode > 1.5 ? 1.15 : 4.35) * heightScale;

  vec3 T = normalize(aFrameTangent + vec3(0.00001));
  vec3 B = normalize(vec3(aFrameBitangent.x * radialSurge, aFrameBitangent.y * heightScale, aFrameBitangent.z * radialSurge) + vec3(0.00001));
  vec3 perturbedT = normalize(T + geomN * (dHdu / max(arcScaleU, 0.18)));
  vec3 perturbedB = normalize(B + geomN * (dHdv / max(arcScaleV, 0.5)));
  vec3 displacedN = normalize(cross(perturbedB, perturbedT));
  if (dot(displacedN, geomN) < 0.0) {
    displacedN = -displacedN;
  }

  // Ridge factor drives frothy aerated white foam streaks & caustic brilliance along spiral crests
  float normWave = clamp(h0 / max(0.075 * energy, 0.01) * 0.5 + 0.5, 0.0, 1.0);
  vRidgeFactor = clamp(smoothstep(0.32, 0.92, normWave) + max(crestLobe, 0.0) * 0.45, 0.0, 1.0);

  vec4 worldPos = modelMatrix * vec4(pos, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize((modelMatrix * vec4(displacedN, 0.0)).xyz);
  vWorldTangent = normalize((modelMatrix * vec4(perturbedT, 0.0)).xyz);
  vWorldBitangent = normalize((modelMatrix * vec4(perturbedB, 0.0)).xyz);

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const FUNNEL_FRAGMENT_SHADER = /* glsl */ `
${HV_LIQUID_FRAGMENT_SHARED}

uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uQuality;
uniform float uLayerMode; // 0.0 = main funnel, 1.0 = inner core, 2.0 = base collar

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vWorldTangent;
varying vec3 vWorldBitangent;
varying vec2 vUv;
varying float vHeightNorm;
varying float vRidgeFactor;
varying float vPointerGlow;

void main() {
  bool isFront = gl_FrontFacing;
  vec3 baseN = normalize(vWorldNormal + vec3(0.00001));
  if (!isFront) {
    baseN = -baseN;
  }

  // Layer-calibrated seamless 3D cylindrical capillary ripple frequencies
  // (uTime is already monotonically rate-integrated on CPU for surge-safe acceleration)
  float cylRadius = uLayerMode < 0.5 ? 2.2 : (uLayerMode < 1.5 ? 1.55 : 2.65);
  float vFreq = uLayerMode < 0.5 ? 10.5 : (uLayerMode < 1.5 ? 14.0 : 4.8);
  float spiralTwist = uLayerMode < 0.5 ? 12.5 : (uLayerMode < 1.5 ? 16.5 : 7.0);
  float flowSpeed = uLayerMode < 0.5 ? 2.55 : (uLayerMode < 1.5 ? 3.85 : 2.1);
  float rippleStrength = uLayerMode < 0.5 ? 0.16 : (uLayerMode < 1.5 ? 0.12 : 0.17);

  vec3 N = hvComputeCapillaryNormal(
    baseN,
    vWorldTangent,
    vWorldBitangent,
    vUv,
    uTime,
    cylRadius,
    vFreq,
    spiralTwist,
    flowSpeed,
    rippleStrength,
    clamp(uQuality, 0.5, 1.5)
  );

  vec3 V = normalize(cameraPosition - vWorldPos + vec3(0.00001));
  float NdotV = clamp(dot(N, V), 0.0, 1.0);

  // Schlick Fresnel + tight glossy liquid-glass rim curve (keeps center deep wet sapphire)
  float fresnel = fresnelSchlick(NdotV, 0.025);
  float sharpRim = pow(max(1.0 - NdotV, 0.0001), 4.0);
  float razorRim = pow(max(1.0 - NdotV, 0.0001), 6.8);

  // Linear-calibrated deep wet translucent sapphire-cyan palette (#021b3d -> #006db8 -> #00b4e6)
  vec3 abyssalSapphire = vec3(0.0022, 0.022, 0.085);
  vec3 deepSapphire = vec3(0.004, 0.155, 0.485);
  vec3 oceanCyan = vec3(0.008, 0.455, 0.795);
  vec3 aquaRimTint = vec3(0.18, 0.74, 0.98);
  vec3 silverEdgeTint = vec3(0.58, 0.88, 1.0);
  vec3 pearlFoam = vec3(0.68, 0.88, 0.98);

  // Strong refractive optical depth contrast: deep glassy sapphire troughs -> vivid cyan-aqua crests
  float thinness = clamp((1.0 - NdotV) * 0.56 + vHeightNorm * 0.26 + vRidgeFactor * 0.32, 0.0, 1.0);
  vec3 bodyColor = mix(abyssalSapphire, deepSapphire, smoothstep(0.06, 0.58, thinness));
  bodyColor = mix(bodyColor, oceanCyan, smoothstep(0.52, 0.98, thinness) * 0.74);

  // Seamless 360-degree internal backlit ridged caustic refraction webs (saturated aqua, low red)
  float theta = vUv.x * HV_FRAG_TWO_PI;
  float causticAngle = theta - vUv.y * 8.0;
  vec3 causticP = vec3(
    cos(causticAngle) * 1.45,
    vUv.y * 6.5 - uTime * (flowSpeed * 0.58),
    sin(causticAngle) * 1.45
  );
  float causticLine = pow(max(ridgedFbm3(causticP), 0.0001), 3.6);
  bodyColor += vec3(0.015, 0.46, 0.78) * causticLine * (0.28 + 0.46 * vRidgeFactor + 0.22 * uSurge);

  // Inner core supplies rich deep-sapphire-to-oceanic-cyan backlit volume without whitening the spout
  if (uLayerMode > 0.5 && uLayerMode < 1.5) {
    bodyColor = mix(abyssalSapphire * 1.4, deepSapphire, 0.48 + 0.32 * vRidgeFactor);
    bodyColor += oceanCyan * (0.24 + 0.28 * vRidgeFactor + 0.20 * uSurge) * causticLine;
  }

  // Environment reflection & tight glassy multi-lobe specular highlights
  vec3 R = reflect(-V, N);
  vec3 envRefl = hvSanctumEnvReflect(R);

  vec3 L1 = normalize(vec3(0.45, 0.86, 0.42));
  vec3 L2 = normalize(vec3(-0.52, 0.78, -0.35));
  vec3 L3 = normalize(vec3(0.12, -0.82, 0.38));

  vec3 H1 = hvSafeNormalize(L1 + V, N);
  vec3 H2 = hvSafeNormalize(L2 + V, N);
  vec3 H3 = hvSafeNormalize(L3 + V, N);

  float specSparkle = pow(max(dot(N, H1), 0.0001), 220.0) * 1.15;
  float specBroad = pow(max(dot(N, H1), 0.0001), 42.0) * 0.20;
  float specRimLight = pow(max(dot(N, H2), 0.0001), 120.0) * 0.62;
  float underBounce = pow(max(dot(N, H3), 0.0001), 16.0) * 0.24;

  vec3 specColor =
    vec3(0.68, 0.92, 1.0) * (specSparkle + specBroad) +
    vec3(0.32, 0.78, 0.98) * specRimLight +
    vec3(0.01, 0.44, 0.78) * underBounce;

  // Inside of the curling breaking wave crown catches direct sky specular cleanly while deep walls stay darker
  float crestInteriorBoost = uLayerMode < 0.5 ? smoothstep(0.72, 0.96, vHeightNorm) : 0.0;
  float backLightWeight = mix(0.36, 0.68, crestInteriorBoost);
  float backAlphaWeight = mix(0.50, 0.78, crestInteriorBoost);

  // Crisp cyan-silver Fresnel rim curve (tight silhouette highlight without frosting the interior)
  float rimMultiplier = 0.76 + 0.20 * uSurge + 0.08 * clamp(uIntensity, 0.0, 1.5) + 0.18 * vPointerGlow;
  vec3 rimGlow = (aquaRimTint * (fresnel * 0.32 + sharpRim * 0.62) + silverEdgeTint * (razorRim * 0.78)) * rimMultiplier;

  // Combine deep liquid-glass refraction + true Fresnel sky reflection + crisp rim & specular glints
  vec3 color = mix(bodyColor, envRefl, clamp(fresnel * 0.82, 0.0, 0.84));
  color += rimGlow * (isFront ? 1.0 : backLightWeight);
  color += specColor * (isFront ? 1.0 : mix(0.28, 0.65, crestInteriorBoost));

  // Seamless 360-degree lacy pearl foam streaks restricted strictly to sharp breaking ridges & crest (~40% less coverage)
  float foamTwist = uLayerMode > 1.5 ? 7.5 : 14.5;
  float foamAngle = theta - vUv.y * foamTwist;
  float foamRad = uLayerMode > 1.5 ? 2.1 : 1.75;
  vec3 foamP = vec3(
    cos(foamAngle) * foamRad,
    vUv.y * (uLayerMode > 1.5 ? 4.2 : 8.5) - uTime * (flowSpeed * 1.15),
    sin(foamAngle) * foamRad
  );
  float warp = snoise3(foamP * 0.45 + vec3(0.0, -uTime * 0.6, 0.0));
  float streakNoise = fbm3(foamP + vec3(warp * 0.42, -warp * 0.28, warp * 0.42));
  float microFroth = snoise3(foamP * 2.4 + vec3(3.1, -uTime * 1.85, -2.4));

  float ridgeFoam = smoothstep(0.54, 0.92, vRidgeFactor) * smoothstep(0.22, 0.68, streakNoise + microFroth * 0.24);
  float crestFoam = uLayerMode < 0.5
    ? smoothstep(0.80, 0.99, vHeightNorm) * smoothstep(0.06, 0.58, streakNoise + microFroth * 0.26)
    : 0.0;
  float collarFoam = uLayerMode > 1.5
    ? smoothstep(0.32, 0.92, vHeightNorm) * smoothstep(0.14, 0.64, streakNoise + microFroth * 0.28) * 0.68
    : (1.0 - smoothstep(0.0, 0.13, vHeightNorm)) * smoothstep(0.18, 0.66, streakNoise) * 0.46;

  float foamMask = clamp(
    (ridgeFoam * 0.68 + crestFoam * 0.85 + collarFoam + uSurge * 0.10 * smoothstep(0.36, 0.76, streakNoise)) * 0.78,
    0.0,
    1.0
  );
  // Subtle inner-core aerated bubble filaments
  if (uLayerMode > 0.5 && uLayerMode < 1.5) {
    foamMask *= 0.34;
  }

  vec3 litFoam = pearlFoam * (0.78 + 0.24 * sharpRim + 0.12 * uSurge + 0.12 * vPointerGlow);
  color = mix(color, litFoam, foamMask * (isFront ? 0.82 : mix(0.35, 0.72, crestInteriorBoost)));

  // Subtle pointer-proximity luminous aqua shimmer
  color += vec3(0.08, 0.58, 0.86) * vPointerGlow * (0.14 + 0.28 * sharpRim);

  // Smooth translucent liquid alpha + organic boundary feathering (strictly ordered smoothstep edges)
  float baseFade = smoothstep(0.0, 0.075, vHeightNorm);
  float topFade = 1.0;
  if (uLayerMode < 0.5) {
    // Organic torn breaking-wave crest edge on outer funnel lip
    float tornEdge = clamp(0.90 + 0.075 * streakNoise, 0.82, 0.96);
    topFade = 1.0 - smoothstep(tornEdge - 0.11, tornEdge + 0.035, vHeightNorm);
  } else if (uLayerMode < 1.5) {
    topFade = 1.0 - smoothstep(0.76, 1.0, vHeightNorm);
  } else {
    float tornCollar = clamp(0.84 + 0.095 * streakNoise, 0.74, 0.94);
    topFade = 1.0 - smoothstep(tornCollar - 0.18, tornCollar + 0.05, vHeightNorm);
  }

  float baseOpacity = uLayerMode < 0.5 ? 0.42 : (uLayerMode < 1.5 ? 0.36 : 0.34);
  float alpha = clamp(
    baseOpacity + fresnel * 0.46 + sharpRim * 0.24 + foamMask * 0.42 + specSparkle * 0.16,
    0.0,
    0.94
  );
  alpha *= baseFade * topFade;
  alpha *= isFront ? 1.0 : backAlphaWeight;
  alpha *= clamp(0.45 + 0.55 * uIntensity, 0.25, 1.0);

  if (alpha < 0.008) {
    discard;
  }

  color = hvSoftCapHDR(color, vec3(0.95, 1.18, 1.38));
  gl_FragColor = vec4(color, alpha);
}
`;

const STREAM_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

attribute vec3 aFrameTangent;
attribute vec3 aFrameBitangent;
attribute vec3 aSpinePos;

uniform float uTime;
uniform float uOrbitAngle;
uniform float uIntensity;
uniform float uSurge;
uniform float uStreamPhase;
uniform float uFlowSpeed;
uniform float uIsWhip;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vWorldTangent;
varying vec3 vWorldBitangent;
varying vec2 vUv;
varying float vHeightNorm;
varying float vRidgeFactor;
varying float vPointerGlow;

const float HV_TWO_PI = 6.28318530718;

mat2 hvRot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

float hvStreamPulse(float phi, float s, float time, float phase, float flowSpeed, float energy) {
  // Smooth tapering so launch and plunge tips stay needle-clean
  float tipMask = pow(max(sin(3.14159265 * clamp(s, 0.0005, 0.9995)), 0.0001), 0.55);

  // Travelling organic liquid globule swells racing along the arc
  float swell1 = sin(s * 16.0 - time * (flowSpeed * 2.1) + phase);
  float swell2 = sin(s * 29.0 - time * (flowSpeed * 3.3) - phase * 0.6) * 0.45;

  // Tight helical water-ribbon flutes spiralling around the tube circumference
  float helicalFlute = sin(phi * 3.0 - s * 34.0 + time * (flowSpeed * 3.8) + phase) * 0.42;

  float amp = (uIsWhip > 0.5 ? 0.016 : 0.036) * energy;
  return (swell1 + swell2 + helicalFlute) * amp * tipMask;
}

void main() {
  vUv = uv;
  float phi = uv.x * HV_TWO_PI;
  float s = uv.y;
  vHeightNorm = sin(3.14159265 * clamp(s, 0.0, 1.0));

  float energy = 0.82 + 0.25 * uIntensity + 0.48 * uSurge;
  float heightScale = 0.88 + 0.12 * uIntensity + 0.16 * uSurge;
  float radialSpread = 1.0 + 0.06 * (uIntensity - 1.0) + 0.12 * uSurge;
  float baseY = uIsWhip > 0.5 ? 0.37 : 0.34;

  // Travelling surface-tension thickness swells & helical flutes with central-difference slope normals
  float h0 = hvStreamPulse(phi, s, uTime, uStreamPhase, uFlowSpeed, energy);
  float epsPhi = 0.08;
  float epsS = 0.010;
  float hPhi = hvStreamPulse(phi + epsPhi, s, uTime, uStreamPhase, uFlowSpeed, energy);
  float sPrev = max(0.001, s - epsS);
  float sNext = min(0.999, s + epsS);
  float hPrev = hvStreamPulse(phi, sPrev, uTime, uStreamPhase, uFlowSpeed, energy);
  float hNext = hvStreamPulse(phi, sNext, uTime, uStreamPhase, uFlowSpeed, energy);

  float dHdPhi = (hPhi - h0) / epsPhi;
  float dHdS = (hNext - hPrev) / max(sNext - sPrev, 0.001);

  // Reconstruct tube offset from spine so surge scales arc height/radius cleanly without distorting cross-section
  vec3 spine = aSpinePos;
  vec3 offset = position - spine;
  vec3 geomN = normalize(normal + vec3(0.00001));

  // Swell tube thickness slightly during Surge
  float tubeThickScale = 0.92 + 0.10 * uIntensity + 0.16 * uSurge;
  offset = offset * tubeThickScale + geomN * h0;

  // Scale trajectory cleanly anchored at pool surface baseY
  spine.x *= radialSpread;
  spine.z *= radialSpread;
  spine.y = baseY + (spine.y - baseY) * heightScale;

  // Graceful living mid-flight fluid undulation (pinned at launch & plunge tips)
  float flightMask = pow(max(vHeightNorm, 0.0001), 1.25);
  float flutterAmp = (uIsWhip > 0.5 ? 0.06 : 0.11) * (0.85 + 0.4 * uSurge);
  spine.x += sin(s * 7.5 - uTime * 2.1 + uStreamPhase) * flutterAmp * flightMask;
  spine.z += cos(s * 6.8 - uTime * 1.9 + uStreamPhase) * flutterAmp * flightMask;
  spine.y += sin(s * 9.0 - uTime * 2.4 + uStreamPhase * 1.4) * (flutterAmp * 0.65) * flightMask;

  vec3 pos = spine + offset;

  // Rotate whole orbiting arc smoothly around the central waterspout
  mat2 orbitRot = hvRot2(uOrbitAngle);
  pos.xz = orbitRot * pos.xz;

  vec3 rotN = geomN;
  rotN.xz = orbitRot * rotN.xz;
  vec3 rotT = normalize(aFrameTangent + vec3(0.00001));
  rotT.xz = orbitRot * rotT.xz;
  vec3 rotB = normalize(vec3(aFrameBitangent.x * radialSpread, aFrameBitangent.y * heightScale, aFrameBitangent.z * radialSpread) + vec3(0.00001));
  rotB.xz = orbitRot * rotB.xz;

  // Subtle interactive pointer attraction & vortex lift
  vPointerGlow = 0.0;
  if (uPointerStrength > 0.001) {
    vec3 toPtr = uLocalPointer - pos;
    float ptrDist = length(toPtr);
    float prox = (1.0 - smoothstep(0.35, 4.8, ptrDist)) * uPointerStrength;
    vec3 pullDir = toPtr / max(ptrDist, 0.25);
    vec2 swirlXZ = vec2(-pullDir.z, pullDir.x);
    float pullAmt = flightMask * prox * 0.42;
    pos += pullDir * (pullAmt * 0.72);
    pos.xz += swirlXZ * (pullAmt * 0.36);
    vPointerGlow = clamp(prox * (0.4 + 0.6 * flightMask), 0.0, 1.0);
  }

  // Perturb normal from travelling liquid swells
  float approxTubeR = max(length(offset), 0.045);
  vec3 perturbedT = normalize(rotT + rotN * (dHdPhi / max(approxTubeR, 0.045)));
  vec3 perturbedB = normalize(rotB + rotN * (dHdS / 9.5));
  vec3 displacedN = normalize(cross(perturbedT, perturbedB));
  if (dot(displacedN, rotN) < 0.0) {
    displacedN = -displacedN;
  }

  float normPulse = clamp(h0 / max((uIsWhip > 0.5 ? 0.018 : 0.038) * energy, 0.005) * 0.5 + 0.5, 0.0, 1.0);
  vRidgeFactor = smoothstep(0.28, 0.90, normPulse);

  vec4 worldPos = modelMatrix * vec4(pos, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize((modelMatrix * vec4(displacedN, 0.0)).xyz);
  vWorldTangent = normalize((modelMatrix * vec4(perturbedT, 0.0)).xyz);
  vWorldBitangent = normalize((modelMatrix * vec4(perturbedB, 0.0)).xyz);

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const STREAM_FRAGMENT_SHADER = /* glsl */ `
${HV_LIQUID_FRAGMENT_SHARED}

uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uQuality;
uniform float uStreamPhase;
uniform float uFlowSpeed;
uniform float uIsWhip;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vWorldTangent;
varying vec3 vWorldBitangent;
varying vec2 vUv;
varying float vHeightNorm;
varying float vRidgeFactor;
varying float vPointerGlow;

void main() {
  bool isFront = gl_FrontFacing;
  vec3 baseN = normalize(vWorldNormal + vec3(0.00001));
  if (!isFront) {
    baseN = -baseN;
  }

  // uTime is monotonically rate-integrated on CPU for surge/intensity acceleration without phase jumps
  float speed = uFlowSpeed;
  float cylRadius = uIsWhip > 0.5 ? 1.05 : 1.35;
  float vFreq = uIsWhip > 0.5 ? 18.0 : 15.5;
  float spiralTwist = uIsWhip > 0.5 ? 16.0 : 11.5;

  vec3 N = hvComputeCapillaryNormal(
    baseN,
    vWorldTangent,
    vWorldBitangent,
    vUv,
    uTime,
    cylRadius,
    vFreq,
    spiralTwist,
    speed,
    uIsWhip > 0.5 ? 0.13 : 0.16,
    clamp(uQuality, 0.5, 1.5)
  );

  vec3 V = normalize(cameraPosition - vWorldPos + vec3(0.00001));
  float NdotV = clamp(dot(N, V), 0.0, 1.0);

  float fresnel = fresnelSchlick(NdotV, 0.025);
  float sharpRim = pow(max(1.0 - NdotV, 0.0001), 3.8);
  float razorRim = pow(max(1.0 - NdotV, 0.0001), 6.5);

  // Linear-calibrated rich translucent sapphire-cyan liquid-glass body (#021b3d -> #006db8 -> #00b4e6)
  vec3 abyssalSapphire = vec3(0.0022, 0.022, 0.085);
  vec3 deepSapphire = vec3(0.004, 0.155, 0.485);
  vec3 oceanCyan = vec3(0.008, 0.455, 0.795);
  vec3 aquaRimTint = vec3(0.20, 0.76, 0.98);
  vec3 silverEdgeTint = vec3(0.62, 0.90, 1.0);
  vec3 pearlFoam = vec3(0.70, 0.89, 0.98);

  float opticalThin = clamp((1.0 - NdotV) * 0.54 + vHeightNorm * 0.24 + vRidgeFactor * 0.30, 0.0, 1.0);
  vec3 bodyColor = mix(abyssalSapphire, deepSapphire, smoothstep(0.06, 0.56, opticalThin));
  bodyColor = mix(bodyColor, oceanCyan, smoothstep(0.50, 0.98, opticalThin) * 0.76);

  // Seamless 360-degree travelling internal liquid caustics (saturated sapphire-cyan, low red)
  float phi = vUv.x * HV_FRAG_TWO_PI + uStreamPhase;
  float causticAngle = phi - vUv.y * 10.0;
  vec3 causticP = vec3(
    cos(causticAngle) * 0.95,
    vUv.y * 11.5 - uTime * (speed * 0.72),
    sin(causticAngle) * 0.95
  );
  float causticSpark = pow(max(ridgedFbm3(causticP), 0.0001), 3.5);
  bodyColor += vec3(0.018, 0.48, 0.80) * causticSpark * (0.30 + 0.42 * vRidgeFactor + 0.22 * uSurge);

  // Environment reflection + crisp glossy diamond specular highlights
  vec3 R = reflect(-V, N);
  vec3 envRefl = hvSanctumEnvReflect(R);

  vec3 L1 = normalize(vec3(0.45, 0.86, 0.42));
  vec3 L2 = normalize(vec3(-0.52, 0.78, -0.35));
  vec3 L3 = normalize(vec3(0.10, -0.85, 0.35));

  vec3 H1 = hvSafeNormalize(L1 + V, N);
  vec3 H2 = hvSafeNormalize(L2 + V, N);
  vec3 H3 = hvSafeNormalize(L3 + V, N);

  float specDiamond = pow(max(dot(N, H1), 0.0001), 230.0) * 1.25;
  float specSheen = pow(max(dot(N, H1), 0.0001), 44.0) * 0.22;
  float specRim = pow(max(dot(N, H2), 0.0001), 125.0) * 0.68;
  float underAqua = pow(max(dot(N, H3), 0.0001), 14.0) * 0.26;

  vec3 specColor =
    vec3(0.72, 0.94, 1.0) * (specDiamond + specSheen) +
    vec3(0.36, 0.80, 0.98) * specRim +
    vec3(0.01, 0.46, 0.80) * underAqua;

  // Tight glossy cyan-silver Fresnel rim glow preserving deep translucent liquid-glass center
  float rimBoost = (uIsWhip > 0.5 ? 0.86 : 0.80) + 0.20 * uSurge + 0.08 * clamp(uIntensity, 0.0, 1.5) + 0.18 * vPointerGlow;
  vec3 rimGlow = (aquaRimTint * (fresnel * 0.34 + sharpRim * 0.64) + silverEdgeTint * (razorRim * 0.82)) * rimBoost;

  vec3 color = mix(bodyColor, envRefl, clamp(fresnel * 0.84, 0.0, 0.86));
  color += rimGlow * (isFront ? 1.0 : 0.36);
  color += specColor * (isFront ? 1.0 : 0.26);

  // Seamless 360-degree lacy pearl foam streaks focused strictly on sharp travelling swell crests (~40% less coverage)
  float foamAngle = phi - vUv.y * 14.0;
  vec3 foamP = vec3(
    cos(foamAngle) * 1.15,
    vUv.y * 13.5 - uTime * (speed * 1.25),
    sin(foamAngle) * 1.15
  );
  float warp = snoise3(foamP * 0.48 + vec3(0.0, -uTime * 0.72, 0.0));
  float foamStreak = fbm3(foamP + vec3(warp * 0.38, -warp * 0.28, warp * 0.38));
  float foamFroth = snoise3(foamP * 2.3 + vec3(2.3, -uTime * 2.1, -1.7));

  float splashEnds = 1.0 - smoothstep(0.0, 0.12, vUv.y) * smoothstep(0.0, 0.12, 1.0 - vUv.y);
  float ridgeStreaks = smoothstep(0.48, 0.90, vRidgeFactor) * smoothstep(0.24, 0.68, foamStreak + foamFroth * 0.24);
  float foamMask = clamp(
    (ridgeStreaks * 0.72 + splashEnds * smoothstep(0.14, 0.64, foamStreak) * 0.62 + uSurge * 0.10 * smoothstep(0.36, 0.76, foamStreak)) * 0.78,
    0.0,
    1.0
  );

  vec3 litFoam = pearlFoam * (0.80 + 0.24 * sharpRim + 0.12 * uSurge + 0.12 * vPointerGlow);
  color = mix(color, litFoam, foamMask * (isFront ? 0.80 : 0.34));

  // Localized pointer interaction luminescence
  color += vec3(0.08, 0.60, 0.88) * vPointerGlow * (0.14 + 0.28 * sharpRim);

  // Feather smoothly at pool launch & plunge tips so arcs enter water seamlessly
  float endFeather = smoothstep(0.0, 0.06, vUv.y) * smoothstep(0.0, 0.06, 1.0 - vUv.y);
  float baseOpacity = uIsWhip > 0.5 ? 0.38 : 0.46;
  float alpha = clamp(
    baseOpacity + fresnel * 0.46 + sharpRim * 0.26 + foamMask * 0.38 + specDiamond * 0.18,
    0.0,
    0.94
  );
  alpha *= endFeather;
  alpha *= isFront ? 1.0 : 0.46;
  alpha *= clamp(0.45 + 0.55 * uIntensity, 0.25, 1.0);

  if (alpha < 0.008) {
    discard;
  }

  color = hvSoftCapHDR(color, vec3(0.95, 1.18, 1.38));
  gl_FragColor = vec4(color, alpha);
}
`;

interface FunnelUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: THREE.IUniform<number>;
  uIntensity: THREE.IUniform<number>;
  uSurge: THREE.IUniform<number>;
  uQuality: THREE.IUniform<number>;
  uLayerMode: THREE.IUniform<number>;
  uLocalPointer: THREE.IUniform<THREE.Vector3>;
  uPointerStrength: THREE.IUniform<number>;
}

interface StreamUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: THREE.IUniform<number>;
  uOrbitAngle: THREE.IUniform<number>;
  uIntensity: THREE.IUniform<number>;
  uSurge: THREE.IUniform<number>;
  uQuality: THREE.IUniform<number>;
  uStreamPhase: THREE.IUniform<number>;
  uFlowSpeed: THREE.IUniform<number>;
  uIsWhip: THREE.IUniform<number>;
  uLocalPointer: THREE.IUniform<THREE.Vector3>;
  uPointerStrength: THREE.IUniform<number>;
}

interface StreamEntry {
  readonly spec: StreamSpec;
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.ShaderMaterial;
  readonly uniforms: StreamUniforms;
  readonly mesh: THREE.Mesh;
}

export function createWaterHydroVortex(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'water-hydro-vortex';

  const initialQuality = QUALITY_MULTIPLIERS[ctx.quality];

  // Zero-allocation scratch state for smooth per-frame animation & pointer conversion
  const invWorldMatrix = new THREE.Matrix4();
  const targetLocalPointer = new THREE.Vector3(0, WATER_SURFACE_Y + 1.5, 0);
  const smoothedLocalPointer = new THREE.Vector3(0, WATER_SURFACE_Y + 1.5, 0);
  let smoothedPointerStrength = 0.0;
  let smoothedIntensity = 1.0;
  let smoothedSurge = 0.0;
  let orbitPhase = 0.0;
  let flowTime = 0.0;
  let disposed = false;

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.ShaderMaterial[] = [];

  const createFunnelMaterial = (layerMode: number): {
    material: THREE.ShaderMaterial;
    uniforms: FunnelUniforms;
  } => {
    const uniforms: FunnelUniforms = {
      uTime: { value: 0.0 },
      uIntensity: { value: 1.0 },
      uSurge: { value: 0.0 },
      uQuality: { value: initialQuality },
      uLayerMode: { value: layerMode },
      uLocalPointer: { value: smoothedLocalPointer },
      uPointerStrength: { value: 0.0 },
    };

    const material = new THREE.ShaderMaterial({
      vertexShader: FUNNEL_VERTEX_SHADER,
      fragmentShader: FUNNEL_FRAGMENT_SHADER,
      uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    materials.push(material);
    return { material, uniforms };
  };

  // 1. Inner Condensed Hydro-Core (added first so it renders cleanly inside the translucent outer funnel)
  const innerCoreGeo = buildParametricFunnelGeometry(40, 52, sampleInnerCoreProfile, 2.85, 4.4);
  geometries.push(innerCoreGeo);
  const innerCoreMatPack = createFunnelMaterial(1.0);
  const innerCoreMesh = new THREE.Mesh(innerCoreGeo, innerCoreMatPack.material);
  innerCoreMesh.name = 'water-vortex-inner-core';
  innerCoreMesh.renderOrder = VORTEX_RENDER_ORDER;
  innerCoreMesh.castShadow = false;
  innerCoreMesh.receiveShadow = false;
  group.add(innerCoreMesh);

  // 2. Sculpted Vortex Base Splash-Collar (bridges Gerstner surface y = 0.45 seamlessly into the rising spout)
  const baseCollarGeo = buildParametricFunnelGeometry(64, 20, sampleBaseCollarProfile, 0.85, 3.0);
  geometries.push(baseCollarGeo);
  const baseCollarMatPack = createFunnelMaterial(2.0);
  const baseCollarMesh = new THREE.Mesh(baseCollarGeo, baseCollarMatPack.material);
  baseCollarMesh.name = 'water-vortex-base-collar';
  baseCollarMesh.renderOrder = VORTEX_RENDER_ORDER;
  baseCollarMesh.castShadow = false;
  baseCollarMesh.receiveShadow = false;
  group.add(baseCollarMesh);

  // 3. Hero Central Swirling Water-Spout Funnel (high segment density for real carved spiral crests)
  const mainFunnelGeo = buildParametricFunnelGeometry(92, 92, sampleMainFunnelProfile, 3.1, 5.0);
  geometries.push(mainFunnelGeo);
  const mainFunnelMatPack = createFunnelMaterial(0.0);
  const mainFunnelMesh = new THREE.Mesh(mainFunnelGeo, mainFunnelMatPack.material);
  mainFunnelMesh.name = 'water-vortex-main-funnel';
  mainFunnelMesh.renderOrder = VORTEX_RENDER_ORDER;
  mainFunnelMesh.castShadow = false;
  mainFunnelMesh.receiveShadow = false;
  group.add(mainFunnelMesh);

  const funnelUniformPacks: readonly FunnelUniforms[] = [
    innerCoreMatPack.uniforms,
    baseCollarMatPack.uniforms,
    mainFunnelMatPack.uniforms,
  ];

  // 4. 3 Hero Orbiting Double-Helix Liquid Streams + 2 Sleek Braided Inner Liquid Whips
  const streamEntries: StreamEntry[] = [];
  for (let i = 0; i < STREAM_SPECS.length; i++) {
    const spec = STREAM_SPECS[i];
    const geometry = buildSculptedLiquidStreamGeometry(spec);
    geometries.push(geometry);

    const uniforms: StreamUniforms = {
      uTime: { value: 0.0 },
      uOrbitAngle: { value: 0.0 },
      uIntensity: { value: 1.0 },
      uSurge: { value: 0.0 },
      uQuality: { value: initialQuality },
      uStreamPhase: { value: spec.phase },
      uFlowSpeed: { value: spec.flowSpeed },
      uIsWhip: { value: spec.isWhip ? 1.0 : 0.0 },
      uLocalPointer: { value: smoothedLocalPointer },
      uPointerStrength: { value: 0.0 },
    };

    const material = new THREE.ShaderMaterial({
      vertexShader: STREAM_VERTEX_SHADER,
      fragmentShader: STREAM_FRAGMENT_SHADER,
      uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    materials.push(material);

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = spec.name;
    mesh.renderOrder = VORTEX_RENDER_ORDER;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);

    streamEntries.push({ spec, geometry, material, uniforms, mesh });
  }

  const update = (state: ElementUpdateState): void => {
    if (disposed) return;

    const dt = Math.min(Math.max(state.dt, 0.0), 0.1);
    const damp = 1.0 - Math.exp(-dt * 7.5);
    const ptrDamp = 1.0 - Math.exp(-dt * 9.0);

    smoothedIntensity += (state.intensity - smoothedIntensity) * damp;
    smoothedSurge += (state.surge - smoothedSurge) * damp;

    // Convert world pointer into local hydro-vortex coordinates with zero allocations
    const ptrActive = state.pointer.active && state.pointer.strength > 0.001;
    let targetPtrStrength = 0.0;
    if (ptrActive) {
      if (group.parent) {
        group.updateWorldMatrix(true, false);
        invWorldMatrix.copy(group.matrixWorld).invert();
        targetLocalPointer.copy(state.pointer.worldPos).applyMatrix4(invWorldMatrix);
      } else {
        targetLocalPointer.copy(state.pointer.worldPos).sub(ELEMENT_ANCHORS.water);
      }
      const elemBoost = state.pointer.nearestElement === 'water' ? 1.0 : 0.45;
      targetPtrStrength = THREE.MathUtils.clamp(state.pointer.strength * elemBoost, 0.0, 1.0);
    }

    smoothedLocalPointer.lerp(targetLocalPointer, ptrDamp);
    smoothedPointerStrength += (targetPtrStrength - smoothedPointerStrength) * ptrDamp;

    // Smooth continuous orbit & monotonic flow-clock integration
    // (accelerates smoothly with intensity, surge, and pointer swirl with zero phase jump)
    const flowRate =
      0.85 + 0.25 * smoothedIntensity + 0.48 * smoothedSurge + 0.22 * smoothedPointerStrength;
    flowTime += dt * flowRate;
    const angularSpeed =
      0.34 * (0.72 + 0.32 * smoothedIntensity + 0.65 * smoothedSurge + 0.38 * smoothedPointerStrength);
    orbitPhase = (orbitPhase + dt * angularSpeed) % (TWO_PI * 100.0);

    // Update central funnel layers
    for (let i = 0; i < funnelUniformPacks.length; i++) {
      const u = funnelUniformPacks[i];
      u.uTime.value = flowTime;
      u.uIntensity.value = smoothedIntensity;
      u.uSurge.value = smoothedSurge;
      u.uPointerStrength.value = smoothedPointerStrength;
    }

    // Update orbiting double-helix liquid streams
    for (let i = 0; i < streamEntries.length; i++) {
      const entry = streamEntries[i];
      const u = entry.uniforms;
      u.uTime.value = flowTime;
      u.uOrbitAngle.value = orbitPhase * entry.spec.orbitSpeedScale;
      u.uIntensity.value = smoothedIntensity;
      u.uSurge.value = smoothedSurge;
      u.uPointerStrength.value = smoothedPointerStrength;
    }
  };

  const setQuality = (quality: QualityTier): void => {
    if (disposed) return;
    const mult = QUALITY_MULTIPLIERS[quality];
    for (let i = 0; i < funnelUniformPacks.length; i++) {
      funnelUniformPacks[i].uQuality.value = mult;
    }
    for (let i = 0; i < streamEntries.length; i++) {
      streamEntries[i].uniforms.uQuality.value = mult;
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    for (let i = 0; i < geometries.length; i++) {
      geometries[i].dispose();
    }
    for (let i = 0; i < materials.length; i++) {
      materials[i].dispose();
    }
    geometries.length = 0;
    materials.length = 0;
    group.clear();
  };

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
