import * as THREE from 'three';
import { ELEMENT_ANCHORS, WATER_SURFACE_Y } from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

const CAUSTICS_RENDER_ORDER = 6;
const BED_MAX_RADIUS = 3.02;
const WALL_BOTTOM_Y = 0.25;
const WALL_TOP_Y = 0.436;
const WALL_BOTTOM_RADIUS = 2.968;
const WALL_TOP_RADIUS = 3.018;
const VORTEX_VEIL_RADIUS = 1.58;

// Mirror basin.ts bathymetric constants so caustics conform tightly with zero z-fighting
const BASIN_ABYSS_RADIUS = 0.92;
const BASIN_ABYSS_Y = 0.052;
const BASIN_INNER_WALL_RADIUS = 3.04;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstepJS(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

/**
 * Mirrors the sculpted submerged basin floor height in `basin.ts` so the caustic
 * bed mesh hugs every undulation and tidal shelf with a clean +0.022m vertical offset.
 */
function sampleMatchingBasinFloorY(x: number, z: number, r: number, theta: number): number {
  if (r <= BASIN_ABYSS_RADIUS * 0.94) {
    return BASIN_ABYSS_Y;
  }

  const t = clamp((r - 0.86) / (BASIN_INNER_WALL_RADIUS - 0.86), 0.0, 1.0);
  const baseBowl = 0.055 + 0.31 * Math.pow(t, 1.42);
  const terraceWave =
    Math.sin(t * Math.PI * 3.0) *
    0.01 *
    smoothstepJS(0.1, 0.35, t) *
    (1.0 - smoothstepJS(0.8, 1.0, t));
  const undulationMask =
    smoothstepJS(0.96, 1.38, r) * (1.0 - smoothstepJS(2.68, 3.02, r));
  const relief =
    (Math.sin(x * 1.85 + z * 1.25) * 0.017 +
      Math.cos(x * 3.05 - z * 2.35) * 0.01 +
      Math.sin(theta * 5.0 + r * 2.5) * 0.011) *
    undulationMask;

  let y = Math.max(0.048, baseBowl + terraceWave + relief);

  // Match outer fillet curve rising smoothly toward the inner wall toe
  const rInner = BASIN_ABYSS_RADIUS * 0.91;
  const rOuter = BASIN_INNER_WALL_RADIUS + 0.03;
  const vFrac = clamp((r - rInner) / (rOuter - rInner), 0.0, 1.0);
  if (vFrac > 0.92) {
    const wallBlend = smoothstepJS(0.92, 1.0, vFrac);
    y = y + (0.43 - y) * wallBlend;
  }

  return y;
}

interface TidalLedgeSpec {
  readonly thetaStart: number;
  readonly thetaEnd: number;
  readonly rInner: number;
  readonly rOuter: number;
  readonly topY: number;
  readonly seed: number;
}

// Mirrors the 7 sculpted crescent tidal rock ledges in basin.ts (updated submerged topY)
const TIDAL_LEDGE_SPECS: readonly TidalLedgeSpec[] = [
  { thetaStart: 2.02, thetaEnd: 3.24, rInner: 2.02, rOuter: 2.98, topY: 0.315, seed: 1.1 },
  { thetaStart: 2.26, thetaEnd: 3.04, rInner: 2.42, rOuter: 2.99, topY: 0.355, seed: 2.3 },
  { thetaStart: -1.64, thetaEnd: -0.44, rInner: 1.94, rOuter: 2.98, topY: 0.305, seed: 3.7 },
  { thetaStart: -1.42, thetaEnd: -0.68, rInner: 2.38, rOuter: 2.99, topY: 0.350, seed: 4.9 },
  { thetaStart: -2.86, thetaEnd: -1.86, rInner: 1.82, rOuter: 2.94, topY: 0.275, seed: 6.2 },
  { thetaStart: 0.88, thetaEnd: 1.66, rInner: 2.12, rOuter: 2.96, topY: 0.285, seed: 7.4 },
  { thetaStart: -0.14, thetaEnd: 0.44, rInner: 2.24, rOuter: 2.97, topY: 0.255, seed: 8.8 },
];

/**
 * Drapes cleanly over the carved submerged tide-altar ring (`r = 0.85..1.31`),
 * matching `basin.ts`'s exact stepped bevel profile:
 *   r=0.85..0.89 -> 0.046..0.160
 *   r=0.89..0.96 -> 0.160..0.224
 *   r=0.96..1.15 -> 0.224 (crown + 12 radial notches, plus 0.011 pearl inlay at r=1.055)
 *   r=1.15..1.19 -> 0.224..0.165
 *   r=1.19..1.26 -> 0.165..0.145
 *   r=1.26..1.31 -> 0.145..0.045
 */
function sampleTideAltarEnvelopeY(r: number, theta: number): number {
  if (r < 0.82 || r > 1.35) {
    return 0.0;
  }

  // Slight convex-shoulder margin (+0.012 radial padding on steps) ensures triangle
  // chords between concentric rings never clip beneath the stepped stone corners.
  let profileY = 0.0;
  if (r < 0.88) {
    const t = clamp((r - 0.83) / (0.88 - 0.83), 0.0, 1.0);
    profileY = 0.046 + (0.162 - 0.046) * t;
  } else if (r < 0.95) {
    const t = clamp((r - 0.88) / (0.95 - 0.88), 0.0, 1.0);
    profileY = 0.162 + (0.226 - 0.162) * t;
  } else if (r <= 1.16) {
    profileY = 0.226;
    // Clear the recessed 0.011m pearl inlay torus seated atop the altar crest at r = 1.055
    const inlayDist = Math.abs(r - 1.055);
    if (inlayDist < 0.032) {
      profileY += 0.011 * (1.0 - inlayDist / 0.032);
    }
  } else if (r < 1.20) {
    const t = clamp((r - 1.16) / (1.20 - 1.16), 0.0, 1.0);
    profileY = 0.226 + (0.168 - 0.226) * t;
  } else if (r < 1.275) {
    const t = clamp((r - 1.20) / (1.275 - 1.20), 0.0, 1.0);
    profileY = 0.168 + (0.148 - 0.168) * t;
  } else {
    const t = clamp((r - 1.275) / (1.34 - 1.275), 0.0, 1.0);
    profileY = 0.148 + (0.045 - 0.148) * t;
  }

  if (profileY > 0.175) {
    // Follow the 12 radial tide-altar notches softly while keeping clearance above notch walls
    const notch = smoothstepJS(0.68, 0.98, Math.cos(theta * 12.0));
    profileY = Math.max(0.165, profileY - notch * 0.034);
  }

  return profileY;
}

/**
 * Computes the draped envelope over `basin.ts`'s 7 crescent terraced tidal rock shelves
 * so caustics shimmer vividly across every submerged rock ledge without depth occlusion.
 */
function sampleTidalLedgesEnvelopeY(
  x: number,
  z: number,
  r: number,
  theta: number,
  baseFloorY: number,
): number {
  if (r < 1.34 || r > 3.03) {
    return 0.0;
  }

  let maxLedgeY = 0.0;
  const twoPi = Math.PI * 2.0;

  for (let i = 0; i < TIDAL_LEDGE_SPECS.length; i++) {
    const spec = TIDAL_LEDGE_SPECS[i];
    const span = spec.thetaEnd - spec.thetaStart;
    const mid = 0.5 * (spec.thetaStart + spec.thetaEnd);

    let dTheta = (theta - mid) % twoPi;
    if (dTheta > Math.PI) dTheta -= twoPi;
    if (dTheta < -Math.PI) dTheta += twoPi;

    const uRaw = (mid + dTheta - spec.thetaStart) / span;
    if (uRaw < -0.045 || uRaw > 1.045) {
      continue;
    }

    const u = clamp(uRaw, 0.0, 1.0);
    const endFade =
      uRaw < 0.0
        ? smoothstepJS(-0.045, 0.0, uRaw)
        : uRaw > 1.0
          ? 1.0 - smoothstepJS(1.0, 1.045, uRaw)
          : 1.0;

    const endTaper = Math.sin(u * Math.PI);
    const smoothEnd = Math.pow(clamp(endTaper, 0.0, 1.0), 0.55);

    const organicIn =
      Math.sin(u * Math.PI * 3.0 + spec.seed) * 0.09 +
      Math.cos(u * Math.PI * 5.0 + spec.seed * 1.7) * 0.045;
    const width = Math.max(
      0.18,
      (spec.rOuter - spec.rInner) * (0.28 + 0.72 * smoothEnd),
    );
    const rOut = Math.min(BASIN_INNER_WALL_RADIUS - 0.05, spec.rOuter);
    const rIn = Math.min(
      rOut - 0.14,
      Math.max(1.42, rOut - width + organicIn * smoothEnd),
    );
    const heightScale = 0.35 + 0.65 * smoothEnd;

    const cliffBaseR = Math.max(1.34, rIn - 0.095);
    if (r < cliffBaseR || r > rOut + 0.04) {
      continue;
    }

    const v = clamp((r - rIn) / Math.max(rOut - rIn, 0.001), 0.0, 1.0);
    const edgeBevel =
      smoothstepJS(0.0, 0.22, v) * (1.0 - 0.12 * smoothstepJS(0.82, 1.0, v));
    const strataRipple =
      Math.sin(x * 4.2 + spec.seed) * 0.008 +
      Math.cos(z * 4.6 - spec.seed) * 0.007;
    const topTargetY =
      baseFloorY +
      (spec.topY - baseFloorY) * heightScale * (0.35 + 0.65 * edgeBevel) +
      strataRipple;

    let shelfY = topTargetY;
    if (r < rIn) {
      // Smoothly ramp up over the stepped inner cliff face (concave-safe exponent clears hFrac=0.62..0.92 shoulders)
      const cliffT = clamp((r - cliffBaseR) / Math.max(rIn - cliffBaseR, 0.001), 0.0, 1.0);
      const innerTopY =
        baseFloorY + (spec.topY - baseFloorY) * heightScale * 0.35 + strataRipple;
      shelfY = baseFloorY + (innerTopY - baseFloorY) * Math.pow(cliffT, 0.55);
    }

    const blendedY = baseFloorY + (shelfY - baseFloorY) * endFade;
    if (blendedY > maxLedgeY) {
      maxLedgeY = blendedY;
    }
  }

  return maxLedgeY;
}

/**
 * Conforming submerged basin-bed contour (`y = 0.082..0.405`), cleanly offset
 * above the sculpted floor, carved stepped tide-altar ring, and all 7 crescent
 * tidal rock shelves to avoid depth occlusion and z-fighting while remaining
 * strictly beneath `WATER_SURFACE_Y` (0.45) and above `y = 0`.
 */
function sampleBedCausticY(x: number, z: number, r: number, theta: number): number {
  const baseFloorY = sampleMatchingBasinFloorY(x, z, r, theta);
  let y = baseFloorY + 0.022;

  const altarY = sampleTideAltarEnvelopeY(r, theta);
  if (altarY > 0.0) {
    y = Math.max(y, altarY + 0.018);
  }

  const ledgeY = sampleTidalLedgesEnvelopeY(x, z, r, theta, baseFloorY);
  if (ledgeY > 0.0) {
    y = Math.max(y, ledgeY + 0.014);
  }

  return clamp(y, 0.082, 0.405);
}

/**
 * Mid-water submerged caustic focus cup sitting cleanly above the tide-altar
 * (`y = 0.258..0.382`) directly beneath the swirling hydro-vortex, adding true
 * 3D optical parallax inside the water column while remaining strictly underwater.
 */
function sampleVortexVeilY(r: number): number {
  const u = clamp(r / VORTEX_VEIL_RADIUS, 0.0, 1.0);
  const cup = 0.258 + 0.122 * Math.pow(u, 1.35);
  return clamp(cup, 0.255, 0.385);
}

/**
 * Builds a high-density polar mesh conforming to the submerged basin bed.
 * Triangles are wound counter-clockwise when viewed from +Y so front normals point upward.
 */
function buildCausticBedGeometry(
  radialSegments: number,
  ringSegments: number,
): THREE.BufferGeometry {
  const ringStride = radialSegments + 1;
  const vertexCount = 1 + ringSegments * ringStride;

  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const depths = new Float32Array(vertexCount);

  // Center vertex (index 0)
  const centerY = sampleBedCausticY(0.0, 0.0, 0.0, 0.0);
  positions[0] = 0.0;
  positions[1] = centerY;
  positions[2] = 0.0;
  uvs[0] = 0.5;
  uvs[1] = 0.5;
  depths[0] = clamp((WATER_SURFACE_Y - centerY) / 0.37, 0.0, 1.0);

  let ptr = 1;
  for (let ring = 1; ring <= ringSegments; ring++) {
    const t = ring / ringSegments;
    const r = BED_MAX_RADIUS * Math.pow(t, 0.93);
    for (let seg = 0; seg <= radialSegments; seg++) {
      const frac = seg / radialSegments;
      const theta = frac * Math.PI * 2.0;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const x = cosT * r;
      const z = sinT * r;
      const y = sampleBedCausticY(x, z, r, theta);

      positions[ptr * 3] = x;
      positions[ptr * 3 + 1] = y;
      positions[ptr * 3 + 2] = z;

      uvs[ptr * 2] = 0.5 + x / (BED_MAX_RADIUS * 2.0);
      uvs[ptr * 2 + 1] = 0.5 + z / (BED_MAX_RADIUS * 2.0);

      depths[ptr] = clamp((WATER_SURFACE_Y - y) / 0.37, 0.0, 1.0);
      ptr++;
    }
  }

  const indexCount =
    radialSegments * 3 + (ringSegments - 1) * radialSegments * 6;
  const indices = new Uint32Array(indexCount);
  let idx = 0;

  // Inner fan around center vertex (CCW from +Y: 0 -> nextSeg -> currSeg)
  for (let seg = 0; seg < radialSegments; seg++) {
    const curr = 1 + seg;
    const next = 1 + seg + 1;
    indices[idx++] = 0;
    indices[idx++] = next;
    indices[idx++] = curr;
  }

  // Concentric quad rings (CCW from +Y: a -> b -> c, b -> d -> c)
  for (let ring = 1; ring < ringSegments; ring++) {
    const innerStart = 1 + (ring - 1) * ringStride;
    const outerStart = 1 + ring * ringStride;
    for (let seg = 0; seg < radialSegments; seg++) {
      const a = innerStart + seg;
      const b = innerStart + seg + 1;
      const c = outerStart + seg;
      const d = outerStart + seg + 1;

      indices[idx++] = a;
      indices[idx++] = b;
      indices[idx++] = c;

      indices[idx++] = b;
      indices[idx++] = d;
      indices[idx++] = c;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Builds an inward-facing curved submerged band hugging the inner basin wall
 * (`y = 0.14..0.432`, `r = 2.84..3.01`). Front faces point radially inward.
 */
function buildCausticWallGeometry(
  radialSegments: number,
  heightSegments: number,
): THREE.BufferGeometry {
  const rowStride = radialSegments + 1;
  const vertexCount = (heightSegments + 1) * rowStride;

  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const depths = new Float32Array(vertexCount);

  let ptr = 0;
  for (let row = 0; row <= heightSegments; row++) {
    const v = row / heightSegments;
    const y = WALL_BOTTOM_Y + (WALL_TOP_Y - WALL_BOTTOM_Y) * v;
    const r =
      WALL_BOTTOM_RADIUS +
      (WALL_TOP_RADIUS - WALL_BOTTOM_RADIUS) * Math.pow(v, 0.72);
    const depthVal = clamp((WATER_SURFACE_Y - y) / 0.37, 0.0, 1.0);

    for (let seg = 0; seg <= radialSegments; seg++) {
      const u = seg / radialSegments;
      const theta = u * Math.PI * 2.0;
      const x = Math.cos(theta) * r;
      const z = Math.sin(theta) * r;

      positions[ptr * 3] = x;
      positions[ptr * 3 + 1] = y;
      positions[ptr * 3 + 2] = z;

      uvs[ptr * 2] = u;
      uvs[ptr * 2 + 1] = v;

      depths[ptr] = depthVal;
      ptr++;
    }
  }

  const indices = new Uint32Array(heightSegments * radialSegments * 6);
  let idx = 0;
  for (let row = 0; row < heightSegments; row++) {
    const lowerStart = row * rowStride;
    const upperStart = (row + 1) * rowStride;
    for (let seg = 0; seg < radialSegments; seg++) {
      const a = lowerStart + seg;
      const b = lowerStart + seg + 1;
      const c = upperStart + seg;
      const d = upperStart + seg + 1;

      // Wound so front normals point inward toward (0, y, 0)
      indices[idx++] = a;
      indices[idx++] = b;
      indices[idx++] = c;

      indices[idx++] = b;
      indices[idx++] = d;
      indices[idx++] = c;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Builds a subtle mid-water focus cup directly under the central hydro-vortex
 * to project swirling spiral caustics with true submerged parallax depth.
 */
function buildVortexCausticVeilGeometry(
  radialSegments: number,
  ringSegments: number,
): THREE.BufferGeometry {
  const ringStride = radialSegments + 1;
  const vertexCount = 1 + ringSegments * ringStride;

  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const depths = new Float32Array(vertexCount);

  const y0 = sampleVortexVeilY(0.0);
  positions[0] = 0.0;
  positions[1] = y0;
  positions[2] = 0.0;
  uvs[0] = 0.5;
  uvs[1] = 0.5;
  depths[0] = clamp((WATER_SURFACE_Y - y0) / 0.37, 0.0, 1.0);

  let ptr = 1;
  for (let ring = 1; ring <= ringSegments; ring++) {
    const t = ring / ringSegments;
    const r = VORTEX_VEIL_RADIUS * t;
    const y = sampleVortexVeilY(r);
    const depthVal = clamp((WATER_SURFACE_Y - y) / 0.37, 0.0, 1.0);

    for (let seg = 0; seg <= radialSegments; seg++) {
      const theta = (seg / radialSegments) * Math.PI * 2.0;
      const x = Math.cos(theta) * r;
      const z = Math.sin(theta) * r;

      positions[ptr * 3] = x;
      positions[ptr * 3 + 1] = y;
      positions[ptr * 3 + 2] = z;

      uvs[ptr * 2] = 0.5 + x / (VORTEX_VEIL_RADIUS * 2.0);
      uvs[ptr * 2 + 1] = 0.5 + z / (VORTEX_VEIL_RADIUS * 2.0);

      depths[ptr] = depthVal;
      ptr++;
    }
  }

  const indices = new Uint32Array(
    radialSegments * 3 + (ringSegments - 1) * radialSegments * 6,
  );
  let idx = 0;
  for (let seg = 0; seg < radialSegments; seg++) {
    indices[idx++] = 0;
    indices[idx++] = 1 + seg + 1;
    indices[idx++] = 1 + seg;
  }
  for (let ring = 1; ring < ringSegments; ring++) {
    const innerStart = 1 + (ring - 1) * ringStride;
    const outerStart = 1 + ring * ringStride;
    for (let seg = 0; seg < radialSegments; seg++) {
      const a = innerStart + seg;
      const b = innerStart + seg + 1;
      const c = outerStart + seg;
      const d = outerStart + seg + 1;

      indices[idx++] = a;
      indices[idx++] = b;
      indices[idx++] = c;

      indices[idx++] = b;
      indices[idx++] = d;
      indices[idx++] = c;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  return geometry;
}

const CAUSTICS_VERTEX_SHADER = /* glsl */ `
attribute float aDepth;

varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vUv;
varying float vDepth;

void main() {
  vLocalPos = position;
  vUv = uv;
  vDepth = aDepth;

  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vec3 worldN = (modelMatrix * vec4(normal, 0.0)).xyz;
  float nLenSq = dot(worldN, worldN);
  vWorldNormal = nLenSq > 0.000001 ? worldN * inversesqrt(nLenSq) : vec3(0.0, 1.0, 0.0);

  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const CAUSTIC_CORE_GLSL = /* glsl */ `
vec2 causticRotate(vec2 p, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

float causticSafePow(float baseVal, float exponent) {
  return baseVal > 0.0005 ? pow(baseVal, exponent) : 0.0;
}

vec2 causticSafeNormalize2(vec2 v, vec2 fallback) {
  float lenSq = dot(v, v);
  return lenSq > 0.000001 ? v * inversesqrt(lenSq) : fallback;
}

vec3 causticSafeNormalize3(vec3 v, vec3 fallback) {
  float lenSq = dot(v, v);
  return lenSq > 0.000001 ? v * inversesqrt(lenSq) : fallback;
}

/**
 * Dual-layer counter-drifting Voronoi interference web:
 * Computes sharp inverse Voronoi ridge filaments (1.0 - abs(v.y - v.x))^6
 * across two non-orthogonal domain-warped wave layers so caustic webs
 * organically merge, split, and spark at constructive crossing nodes.
 */
float causticWebField(
  vec2 p,
  vec2 warpA,
  vec2 warpB,
  float t,
  float detailMix
) {
  // Primary sweeping wave-lens web
  vec2 uvA = causticRotate(p, 0.34) * 1.92 + vec2(t * 0.25, -t * 0.19) + warpA;
  vec2 vorA = voronoi2(uvA);
  float edgeA = clamp(1.0 - abs(vorA.y - vorA.x) * 1.42, 0.0, 1.0);
  float ridgeA = causticSafePow(edgeA, 5.8);

  // Counter-drifting crossing wave-lens web at distinct scale and angle
  vec2 uvB = causticRotate(p, -0.71) * 2.58 + vec2(-t * 0.22, -t * 0.27) + warpB;
  vec2 vorB = voronoi2(uvB);
  float edgeB = clamp(1.0 - abs(vorB.y - vorB.x) * 1.38, 0.0, 1.0);
  float ridgeB = causticSafePow(edgeB, 6.0);

  // Sharp ridge filaments + luminous constructive intersections + ultra-tight dark-valley halo
  float filaments = max(ridgeA, ridgeB) * 0.62 + (ridgeA + ridgeB) * 0.20;
  float crossNodes = causticSafePow(ridgeA * ridgeB, 0.70) * 1.40;
  float scatterHalo =
    (causticSafePow(edgeA, 3.1) + causticSafePow(edgeB, 3.1)) * 0.024;

  // Fine capillary micro-glint modulation on High / Ultra tiers
  float microGlint = 0.0;
  if (detailMix > 0.05) {
    float capNoise = snoise2(p * 5.8 + vec2(-t * 0.58, t * 0.44));
    microGlint = max(0.0, capNoise) * (ridgeA + ridgeB) * 0.20 * detailMix;
  }

  float rawEnergy = filaments + crossNodes + scatterHalo + microGlint;
  // Soft-knee HDR shoulder preserves dark wet stone contrast while letting focal nodes sparkle
  return rawEnergy / (1.0 + rawEnergy * 0.34);
}

/**
 * Chromatic RGB Snell dispersion:
 * Computes the undulating water-surface distortion once, then samples the dual-layer
 * Voronoi interference web at tiny R/G/B refracted UV offsets to produce faint
 * cyan-emerald-indigo prismatic fringes along bright caustic ridges.
 */
vec3 causticChromaticSample(
  vec2 p,
  vec2 dispDir,
  float dispAmt,
  float t,
  float detailMix
) {
  vec2 warpA = vec2(
    snoise2(p * 0.86 + vec2(t * 0.28, -t * 0.22)),
    snoise2(p * 0.86 + vec2(-t * 0.24, t * 0.31) + vec2(19.4, 7.3))
  ) * 0.33;

  vec2 warpB = vec2(
    snoise2(p * 1.18 + vec2(-t * 0.35, t * 0.26) + vec2(31.7, 5.4)),
    snoise2(p * 1.18 + vec2(t * 0.29, t * 0.33) + vec2(8.9, 24.6))
  ) * 0.27;

  float cR = causticWebField(p + dispDir * dispAmt, warpA, warpB, t, detailMix);
  float cG = causticWebField(p, warpA, warpB, t, detailMix);
  float cB = causticWebField(p - dispDir * dispAmt, warpA, warpB, t, detailMix);

  // Deeply saturated oceanic chromatic spectrum (strong Beer-Lambert red absorption:
  // low R, vivid G/B so ACES Filmic preserves luminous emerald-turquoise-sapphire ridges)
  vec3 tintEmerald = vec3(0.05, 1.08, 0.74);
  vec3 tintCyan    = vec3(0.03, 0.94, 1.28);
  vec3 tintIndigo  = vec3(0.11, 0.34, 1.48);

  vec3 color =
    tintEmerald * (cR * 0.42) +
    tintCyan * (cG * 0.48) +
    tintIndigo * (cB * 0.42);

  // Jewel-like aqua-cyan specular glint at constructive crossing intersections (never white)
  float overlap = min(cR, min(cG, cB));
  float nodeGlint = causticSafePow(overlap, 1.65);
  color += vec3(0.18, 0.98, 1.24) * (nodeGlint * 0.36);

  return color;
}
`;

const CAUSTICS_BED_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform float uPhaseTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uDetailMix;
uniform float uLayerMode;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vUv;
varying float vDepth;

${GLSL_NOISE_COMMON}
${CAUSTIC_CORE_GLSL}

void main() {
  vec2 xz = vLocalPos.xz;
  float r = length(xz);
  vec2 radDir = causticSafeNormalize2(xz, vec2(1.0, 0.0));

  // Swirling vortex advection strongest around the central hydro-vortex funnel
  float vortexInfluence = exp(-r * r * 0.88);
  float swirlAngle =
    vortexInfluence * (0.70 + 0.56 * uSurge) +
    uPhaseTime * (0.14 + 0.25 * vortexInfluence * (1.0 + uSurge * 0.72));
  vec2 swirled = causticRotate(xz, swirlAngle);

  // Mid-water vortex veil focuses tighter spiral filaments around the rising column
  float radialCompression = uLayerMode > 0.5 ? 1.28 : 1.0;
  vec2 projCoord = swirled * radialCompression;

  // Interactive pointer ripple lensing across the submerged bed
  float pointerBoost = 0.0;
  if (uPointerStrength > 0.005) {
    vec2 toPtr = xz - uLocalPointer.xz;
    float ptrDist = length(toPtr);
    vec2 ptrDir = causticSafeNormalize2(toPtr, vec2(1.0, 0.0));
    float ptrEnvelope = exp(-ptrDist * 1.05) * uPointerStrength;
    float rippleWave = sin(ptrDist * 10.5 - uTime * 5.6);
    projCoord += ptrDir * (rippleWave * 0.088 * ptrEnvelope);
    pointerBoost = ptrEnvelope * (0.52 + 0.30 * max(0.0, rippleWave));
  }

  // Chromatic dispersion direction blends overhead celestial sun angle & vortex radial
  vec2 sunRefractDir = vec2(0.74, 0.67);
  vec2 dispDir = causticSafeNormalize2(
    mix(sunRefractDir, radDir, 0.42 + 0.28 * vortexInfluence),
    sunRefractDir
  );
  float dispAmt =
    (0.028 + 0.018 * vDepth + 0.024 * uSurge + 0.016 * pointerBoost) *
    (uLayerMode > 0.5 ? 1.24 : 1.0);

  vec3 causticCol = causticChromaticSample(
    projCoord,
    dispDir,
    dispAmt,
    uPhaseTime,
    uDetailMix
  );

  // Travelling radial optical pulse waves radiating from the central hydro-vortex
  float vortexPulseWave =
    0.5 + 0.5 * sin(r * 4.4 - uPhaseTime * (2.6 + 1.4 * uSurge));
  // Controlled central focus so caustics gleam around the vortex without bleaching the core
  float vortexFocus =
    1.0 +
    vortexInfluence * (0.76 + 0.58 * uSurge) +
    vortexInfluence * vortexPulseWave * (0.20 + 0.26 * uSurge);

  // Saturated Beer-Lambert depth tint shift (low R, strong G/B):
  // shallow ledges lean rich turquoise-emerald, deep abyssal bowl leans electric sapphire-cyan
  vec3 depthTint = mix(
    vec3(0.55, 1.04, 1.02),
    vec3(0.38, 0.94, 1.20),
    clamp(vDepth, 0.0, 1.0)
  );
  causticCol *= depthTint;

  // Radial basin envelope (distinct masks for primary floor vs mid-water vortex veil)
  float radialFade = 1.0;
  if (uLayerMode < 0.5) {
    // Primary basin floor: crisp across submerged bed, smooth feather toward basin rim
    float rimFade = 1.0 - smoothstep(2.38, 3.02, r);
    float edgeBreak =
      0.88 +
      0.12 * snoise2(xz * 2.2 + vec2(uPhaseTime * 0.15, -uPhaseTime * 0.12));
    radialFade = clamp(rimFade * edgeBreak, 0.0, 1.0);
  } else {
    // Mid-water vortex focus veil: delicate luminous spiral ring beneath hydro-vortex
    float outerVeil = 1.0 - smoothstep(0.68, 1.56, r);
    float innerEye = smoothstep(0.05, 0.34, r) * 0.65 + 0.35;
    float theta = r > 0.0005 ? atan(xz.y, xz.x) : 0.0;
    float spiralArms =
      0.72 + 0.28 * sin(theta * 3.0 + r * 4.2 - uPhaseTime * 2.2);
    radialFade = outerVeil * innerEye * spiralArms * 0.34;
  }

  // Surge breathing amplification + global intensity scaling (~35% calmer additive gain)
  float surgeGain =
    1.0 + uSurge * (0.48 + 0.12 * sin(uPhaseTime * 3.6 - r * 2.4));
  float layerGain = uLayerMode < 0.5 ? 0.90 : 0.72;
  float energy =
    clamp(uIntensity, 0.0, 1.8) *
    vortexFocus *
    surgeGain *
    (1.0 + pointerBoost) *
    radialFade *
    layerGain;

  vec3 finalColor = causticCol * energy;
  // Asymmetric aquatic HDR cap keeps peak crossing nodes deeply turquoise-cyan under ACES
  finalColor = min(finalColor, vec3(0.42, 1.28, 1.56));

  float luminance = dot(finalColor, vec3(0.2126, 0.7152, 0.0722));
  if (luminance < 0.002) {
    discard;
  }

  // AdditiveBlending uses SRC_ALPHA * rgb + ONE * dst; finalColor is already
  // scaled by energy and fades, so alpha = 1.0 preserves true linear light & chromatic fringes.
  gl_FragColor = vec4(finalColor, 1.0);
}
`;

const CAUSTICS_WALL_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform float uPhaseTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uDetailMix;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec2 vUv;
varying float vDepth;

${GLSL_NOISE_COMMON}
${CAUSTIC_CORE_GLSL}

void main() {
  vec2 xz = vLocalPos.xz;
  vec2 radDir = causticSafeNormalize2(xz, vec2(1.0, 0.0));

  // Seamless 360-degree optical projection down the submerged inner wall:
  // refracted rays entering at WATER_SURFACE_Y stretch down the curved stone wall
  float submergeDepth = max(0.0, 0.45 - vLocalPos.y);
  vec2 wallProj = xz * 0.94 + radDir * (submergeDepth * 1.65);

  // Subtle dancing meniscus-wave shimmer along the curved stone rim
  vec2 tangDir = vec2(-radDir.y, radDir.x);
  float meniscusWave = sin(dot(xz, vec2(1.8, -1.4)) + uPhaseTime * 2.4) * 0.06;
  wallProj += tangDir * (uPhaseTime * 0.09 + meniscusWave);

  // Interactive pointer ripple boost on nearby inner wall
  float pointerBoost = 0.0;
  if (uPointerStrength > 0.005) {
    float ptrDist = length(xz - uLocalPointer.xz);
    float ptrWave = 0.65 + 0.35 * sin(ptrDist * 9.5 - uTime * 5.2);
    pointerBoost = exp(-ptrDist * 1.1) * uPointerStrength * 0.58 * ptrWave;
  }

  // Chromatic dispersion stretched softly along the vertical refraction axis
  vec2 dispDir = causticSafeNormalize2(mix(radDir, tangDir, 0.35), radDir);
  float dispAmt = 0.026 + 0.022 * uSurge + 0.012 * vDepth;

  vec3 causticCol = causticChromaticSample(
    wallProj,
    dispDir,
    dispAmt,
    uPhaseTime * 1.08,
    uDetailMix
  );

  // Vertical envelope: brightest just beneath the water meniscus (vUv.y ~ 0.65..0.85),
  // softly fading into the shadowed lower wall base and vanishing cleanly before y = 0.45
  float bottomFade = smoothstep(0.0, 0.26, vUv.y);
  float meniscusFade = 1.0 - smoothstep(0.82, 1.0, vUv.y);
  float topCrestBoost = 0.65 + 0.58 * smoothstep(0.28, 0.80, vUv.y);
  float verticalMask = bottomFade * meniscusFade * topCrestBoost;

  // Grazing view attenuation keeps the curved inner wall silhouette silky
  vec3 viewDir = causticSafeNormalize3(cameraPosition - vWorldPos, vec3(0.0, 1.0, 0.0));
  vec3 wallN = causticSafeNormalize3(vWorldNormal, vec3(0.0, 1.0, 0.0));
  float ndotv = max(dot(wallN, viewDir), 0.0);
  float viewSoft = causticSafePow(ndotv, 0.52);

  // Saturated shallow-water turquoise-cyan tint along the submerged inner coping wall
  causticCol *= vec3(0.48, 1.04, 1.16);

  float surgeGain = 1.0 + uSurge * 0.48;
  float energy =
    clamp(uIntensity, 0.0, 1.8) *
    verticalMask *
    viewSoft *
    surgeGain *
    (1.0 + pointerBoost) *
    0.72;

  vec3 finalColor = min(causticCol * energy, vec3(0.36, 1.12, 1.36));
  float luminance = dot(finalColor, vec3(0.2126, 0.7152, 0.0722));
  if (luminance < 0.002) {
    discard;
  }

  // AdditiveBlending uses SRC_ALPHA * rgb + ONE * dst; finalColor is already
  // scaled by energy and fades, so alpha = 1.0 preserves true linear light & chromatic fringes.
  gl_FragColor = vec4(finalColor, 1.0);
}
`;

function qualityToDetailMix(quality: QualityTier): number {
  if (quality === 'ultra') return 1.0;
  if (quality === 'high') return 0.65;
  return 0.0;
}

export function createWaterCaustics(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'water-caustics';

  // Reusable scratch state (zero per-frame allocations)
  const localPointer = new THREE.Vector3();
  let phaseTime = 0.0;
  let smoothedIntensity = 1.0;
  let smoothedSurge = 0.0;
  let smoothedPointerStrength = 0.0;
  let disposed = false;

  const initialDetailMix = qualityToDetailMix(ctx.quality);

  const bedUniforms = {
    uTime: { value: 0.0 },
    uPhaseTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uDetailMix: { value: initialDetailMix },
    uLayerMode: { value: 0.0 },
    uLocalPointer: { value: localPointer },
    uPointerStrength: { value: 0.0 },
  };

  const veilUniforms = {
    uTime: { value: 0.0 },
    uPhaseTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uDetailMix: { value: initialDetailMix },
    uLayerMode: { value: 1.0 },
    uLocalPointer: { value: localPointer },
    uPointerStrength: { value: 0.0 },
  };

  const wallUniforms = {
    uTime: { value: 0.0 },
    uPhaseTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uDetailMix: { value: initialDetailMix },
    uLocalPointer: { value: localPointer },
    uPointerStrength: { value: 0.0 },
  };

  const bedGeometry = buildCausticBedGeometry(128, 60);
  const bedMaterial = new THREE.ShaderMaterial({
    vertexShader: CAUSTICS_VERTEX_SHADER,
    fragmentShader: CAUSTICS_BED_FRAGMENT_SHADER,
    uniforms: bedUniforms,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: THREE.FrontSide,
  });

  const bedMesh = new THREE.Mesh(bedGeometry, bedMaterial);
  bedMesh.name = 'water-caustics-bed';
  bedMesh.renderOrder = CAUSTICS_RENDER_ORDER;
  bedMesh.frustumCulled = false;
  group.add(bedMesh);

  const wallGeometry = buildCausticWallGeometry(96, 12);
  const wallMaterial = new THREE.ShaderMaterial({
    vertexShader: CAUSTICS_VERTEX_SHADER,
    fragmentShader: CAUSTICS_WALL_FRAGMENT_SHADER,
    uniforms: wallUniforms,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: THREE.FrontSide,
  });

  const wallMesh = new THREE.Mesh(wallGeometry, wallMaterial);
  wallMesh.name = 'water-caustics-inner-wall';
  wallMesh.renderOrder = CAUSTICS_RENDER_ORDER;
  wallMesh.frustumCulled = false;
  group.add(wallMesh);

  const veilGeometry = buildVortexCausticVeilGeometry(64, 20);
  const veilMaterial = new THREE.ShaderMaterial({
    vertexShader: CAUSTICS_VERTEX_SHADER,
    fragmentShader: CAUSTICS_BED_FRAGMENT_SHADER,
    uniforms: veilUniforms,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    side: THREE.FrontSide,
  });

  const veilMesh = new THREE.Mesh(veilGeometry, veilMaterial);
  veilMesh.name = 'water-caustics-vortex-veil';
  veilMesh.renderOrder = CAUSTICS_RENDER_ORDER;
  veilMesh.frustumCulled = false;
  group.add(veilMesh);

  const update = (state: ElementUpdateState): void => {
    if (disposed) return;

    const clampedDt = clamp(state.dt, 0.0, 0.1);
    const paramLerp = 1.0 - Math.exp(-clampedDt * 8.0);
    const targetSurge = clamp(state.surge, 0.0, 1.0);
    const targetIntensity = clamp(state.intensity, 0.0, 1.8);

    smoothedSurge += (targetSurge - smoothedSurge) * paramLerp;
    smoothedIntensity += (targetIntensity - smoothedIntensity) * paramLerp;

    // Monotonic phase accumulator keeps caustic flow seamless as surge ramps up/down
    phaseTime += clampedDt * (1.0 + smoothedSurge * 0.95);

    // Transform pointer into Water local coordinates without per-frame allocation
    let targetPtrStrength = 0.0;
    if (state.pointer.active && state.pointer.strength > 0.001) {
      const anchor = group.parent ? group.parent.position : ELEMENT_ANCHORS.water;
      localPointer.copy(state.pointer.worldPos).sub(anchor);
      const radialSq =
        localPointer.x * localPointer.x + localPointer.z * localPointer.z;
      if (radialSq < 16.0) {
        const proximity = 1.0 - smoothstepJS(1.8, 4.0, Math.sqrt(radialSq));
        targetPtrStrength = clamp(state.pointer.strength * proximity, 0.0, 1.5);
      }
    }
    const ptrLerp = 1.0 - Math.exp(-clampedDt * 7.5);
    smoothedPointerStrength +=
      (targetPtrStrength - smoothedPointerStrength) * ptrLerp;

    bedUniforms.uTime.value = state.time;
    bedUniforms.uPhaseTime.value = phaseTime;
    bedUniforms.uIntensity.value = smoothedIntensity;
    bedUniforms.uSurge.value = smoothedSurge;
    bedUniforms.uPointerStrength.value = smoothedPointerStrength;

    veilUniforms.uTime.value = state.time;
    veilUniforms.uPhaseTime.value = phaseTime;
    veilUniforms.uIntensity.value = smoothedIntensity;
    veilUniforms.uSurge.value = smoothedSurge;
    veilUniforms.uPointerStrength.value = smoothedPointerStrength;

    wallUniforms.uTime.value = state.time;
    wallUniforms.uPhaseTime.value = phaseTime;
    wallUniforms.uIntensity.value = smoothedIntensity;
    wallUniforms.uSurge.value = smoothedSurge;
    wallUniforms.uPointerStrength.value = smoothedPointerStrength;
  };

  const setQuality = (quality: QualityTier): void => {
    if (disposed) return;
    const detailMix = qualityToDetailMix(quality);
    bedUniforms.uDetailMix.value = detailMix;
    veilUniforms.uDetailMix.value = detailMix;
    wallUniforms.uDetailMix.value = detailMix;
    // On balanced tier, disable secondary mid-water focus veil to trim overdraw
    veilMesh.visible = quality !== 'balanced';
  };

  setQuality(ctx.quality);

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    bedGeometry.dispose();
    bedMaterial.dispose();
    wallGeometry.dispose();
    wallMaterial.dispose();
    veilGeometry.dispose();
    veilMaterial.dispose();
    group.clear();
  };

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
