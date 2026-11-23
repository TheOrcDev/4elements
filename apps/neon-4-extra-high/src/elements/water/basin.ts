import * as THREE from 'three';
import { WATER_SURFACE_Y } from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';

const BASIN_OUTER_RADIUS = 3.68;
const COPING_TOP_Y = 0.78;
const MARBLE_TERRACE_Y = 0.62;
const ABYSS_WELL_RADIUS = 0.92;
const ABYSS_WELL_Y = 0.052;
const INNER_WALL_RADIUS = 3.04;

const MAX_RIVER_STONES = 92;

const QUALITY_STONE_COUNTS: Record<QualityTier, number> = {
  balanced: 56,
  high: 76,
  ultra: MAX_RIVER_STONES,
};

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function createSeededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Signed angular distance wrapped cleanly to [-PI, PI].
 */
function angleDiff(a: number, b: number): number {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Computes the smooth carved overflow sluice dip on the upper coping parapet.
 * Placed at the 4 diagonal angles (PI/4, 3PI/4, 5PI/4, 7PI/4) right between the
 * 4 cardinal elevated waterfall spout piers so cardinal piers rest on solid
 * full-height coping (y = 0.78) while diagonal channels dip gracefully to y = 0.635.
 */
function sampleOverflowNotch(theta: number): { dip: number; wetness: number } {
  let dip = 0;
  let wetness = 0;

  // 4 sculpted wide architectural overflow weir channels at diagonal angles
  for (let i = 0; i < 4; i++) {
    const center = Math.PI * 0.25 + i * (Math.PI * 0.5);
    const dist = Math.abs(angleDiff(theta, center));
    const halfWidth = 0.175;
    if (dist < halfWidth) {
      const u = 1.0 - dist / halfWidth;
      const profile = u * u * (3.0 - 2.0 * u);
      const localDip = 0.145 * profile;
      if (localDip > dip) dip = localDip;
      if (profile > wetness) wetness = profile;
    }
  }

  return { dip, wetness };
}

/**
 * Continuous height function for the sculpted submerged basin floor (r <= 3.06).
 * Strictly >= 0.048 everywhere so zero geometry ever clips below y = 0, and
 * smoothly contours beneath caustics.ts (y = 0.098..0.408) with zero z-fighting.
 */
function sampleBasinFloorY(x: number, z: number): number {
  const r = Math.hypot(x, z);
  if (r <= ABYSS_WELL_RADIUS * 0.94) {
    return ABYSS_WELL_Y;
  }

  const theta = Math.atan2(z, x);
  const t = clamp((r - 0.86) / (INNER_WALL_RADIUS - 0.86), 0, 1);

  // Graceful concave bowl profile rising from 0.055 near the abyss well to 0.345 at the inner toe
  const baseBowl = 0.055 + 0.29 * Math.pow(t, 1.52);

  // Subtle concentric tidal terracing ripple
  const terraceWave =
    Math.sin(t * Math.PI * 3.0) *
    0.009 *
    smoothstep(0.1, 0.35, t) *
    (1.0 - smoothstep(0.8, 1.0, t));

  // Smooth water-worn stone undulations
  const undulationMask = smoothstep(0.96, 1.38, r) * (1.0 - smoothstep(2.65, 2.98, r));
  const relief =
    (Math.sin(x * 1.85 + z * 1.25) * 0.015 +
      Math.cos(x * 3.05 - z * 2.35) * 0.009 +
      Math.sin(theta * 5.0 + r * 2.5) * 0.01) *
    undulationMask;

  return Math.max(0.048, baseBowl + terraceWave + relief);
}

interface ProfilePoint {
  r: number;
  y: number;
  v: number;
  applyOverflow?: number; // 0..1 weight of coping overflow channel dip
  wetFactor?: number; // 0..1 darkening for wet stone near waterline
  ao?: number; // 0.55..1.0 ambient occlusion multiplier
}

/**
 * Builds an indexed revolution ring geometry with crisp normals at duplicated profile vertices
 * and optional angular overflow channel carving.
 *
 * Winding convention: profile walks counter-clockwise around the cross-section
 * (outer bottom -> outer wall up -> top inward -> inner wall down), so
 * (dProfile x dTheta) always points outward/upward/into-bowl.
 */
function buildArchitecturalRing(
  profile: readonly ProfilePoint[],
  radialSegments: number,
  uRepeat: number,
  baseColor: THREE.Color,
  wetTintColor: THREE.Color,
  withOverflowChannels: boolean,
): THREE.BufferGeometry {
  const pCount = profile.length;
  const cols = radialSegments + 1;
  const vertexCount = cols * pCount;

  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const colors = new Float32Array(vertexCount * 3);
  const tmpColor = new THREE.Color();

  let ptr3 = 0;
  let ptr2 = 0;

  for (let i = 0; i <= radialSegments; i++) {
    const frac = i / radialSegments;
    const theta = frac * Math.PI * 2;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    const notch = withOverflowChannels
      ? sampleOverflowNotch(theta)
      : { dip: 0, wetness: 0 };

    // Subtle natural stone tonal variation around the circumference
    const stoneVar =
      0.95 +
      0.035 * Math.sin(theta * 7.0 + 0.6) +
      0.025 * Math.cos(theta * 13.0 - 1.1);

    for (let j = 0; j < pCount; j++) {
      const pt = profile[j];
      const overflowWeight = pt.applyOverflow ?? 0;
      const y = Math.max(0.0, pt.y - notch.dip * overflowWeight);
      const r = pt.r;

      positions[ptr3] = r * cosT;
      positions[ptr3 + 1] = y;
      positions[ptr3 + 2] = r * sinT;

      uvs[ptr2] = frac * uRepeat;
      uvs[ptr2 + 1] = pt.v;

      const wetAmt = clamp(
        (pt.wetFactor ?? 0) + notch.wetness * overflowWeight * 0.65,
        0,
        1,
      );
      const ao = pt.ao ?? 1.0;

      tmpColor.copy(baseColor).lerp(wetTintColor, wetAmt);
      const shade = ao * stoneVar;
      colors[ptr3] = tmpColor.r * shade;
      colors[ptr3 + 1] = tmpColor.g * shade;
      colors[ptr3 + 2] = tmpColor.b * shade;

      ptr3 += 3;
      ptr2 += 2;
    }
  }

  const indices: number[] = [];
  for (let i = 0; i < radialSegments; i++) {
    const rowA = i * pCount;
    const rowB = (i + 1) * pCount;
    for (let j = 0; j < pCount - 1; j++) {
      const a = rowA + j;
      const b = rowA + j + 1;
      const c = rowB + j + 1;
      const d = rowB + j;

      // Skip zero-length duplicate corner seams (used purely to split normals)
      const dx = positions[b * 3] - positions[a * 3];
      const dy = positions[b * 3 + 1] - positions[a * 3 + 1];
      const dz = positions[b * 3 + 2] - positions[a * 3 + 2];
      if (dx * dx + dy * dy + dz * dz < 1e-10) {
        continue;
      }

      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the recessed sculpted underwater basin bed from r = 0.88 to r = 3.07.
 * Starts cleanly tucked under the solid tide-altar foot (r = 0.85..0.89) so
 * zero triangles overlap coplanarly with the exposed abyssal well (r <= 0.85).
 * Winding: (dTheta x dRadial) -> upward +Y normals.
 */
function buildSubmergedBasinBed(): THREE.BufferGeometry {
  const angularSegments = 96;
  const radialSteps = 34;
  const rInner = 0.88;
  const rOuter = INNER_WALL_RADIUS + 0.03;

  const cols = angularSegments + 1;
  const rows = radialSteps + 1;
  const vertexCount = cols * rows;

  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const colors = new Float32Array(vertexCount * 3);

  const abyssEdgeCol = new THREE.Color(0x030c18);
  const deepBedCol = new THREE.Color(0x0a2538);
  const midSlateCol = new THREE.Color(0x1f4558);
  const shallowWetCol = new THREE.Color(0x3a6173);
  const mineralSandCol = new THREE.Color(0x527580);
  const tmpColor = new THREE.Color();

  let ptr3 = 0;
  let ptr2 = 0;

  for (let i = 0; i <= angularSegments; i++) {
    const uFrac = i / angularSegments;
    const theta = uFrac * Math.PI * 2;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    for (let j = 0; j <= radialSteps; j++) {
      const vFrac = j / radialSteps;
      const r = rInner + (rOuter - rInner) * vFrac;
      const x = r * cosT;
      const z = r * sinT;

      let y = sampleBasinFloorY(x, z);
      // Smoothly fillet up into the inner coping wall strictly at r >= 3.01 (behind caustics wall band)
      if (vFrac > 0.965) {
        const wallBlend = smoothstep(0.965, 1.0, vFrac);
        y = y + (0.43 - y) * wallBlend;
      }

      positions[ptr3] = x;
      positions[ptr3 + 1] = Math.max(0.046, y);
      positions[ptr3 + 2] = z;

      // Planar world-scaled UVs avoid polar pinch on rock textures
      uvs[ptr2] = x * 0.52 + 0.5;
      uvs[ptr2 + 1] = z * 0.52 + 0.5;

      // Beer-Lambert depth shading + subtle mineral pocket variation
      const depthNorm = clamp((y - 0.05) / (WATER_SURFACE_Y - 0.05), 0, 1);
      if (depthNorm < 0.25) {
        tmpColor.copy(abyssEdgeCol).lerp(deepBedCol, depthNorm / 0.25);
      } else if (depthNorm < 0.65) {
        tmpColor.copy(deepBedCol).lerp(midSlateCol, (depthNorm - 0.25) / 0.4);
      } else {
        tmpColor.copy(midSlateCol).lerp(shallowWetCol, (depthNorm - 0.65) / 0.35);
      }

      // Subtle mineral silt/travertine pockets in mid-shallow hollows
      const mineralPocket =
        smoothstep(0.35, 0.78, depthNorm) *
        clamp(0.5 + 0.5 * Math.sin(x * 2.1 - z * 1.7), 0, 1) *
        0.22;
      tmpColor.lerp(mineralSandCol, mineralPocket);

      // Gentle ambient occlusion around the submerged tide-altar ring (r ~ 1.08) and outer wall toe (r ~ 3.0)
      const altarDist = Math.abs(r - 1.07);
      const altarAo = 1.0 - 0.28 * Math.exp(-altarDist * altarDist * 18.0);
      const wallAo = 1.0 - 0.24 * smoothstep(2.75, 3.05, r);
      const ao = altarAo * wallAo;

      colors[ptr3] = tmpColor.r * ao;
      colors[ptr3 + 1] = tmpColor.g * ao;
      colors[ptr3 + 2] = tmpColor.b * ao;

      ptr3 += 3;
      ptr2 += 2;
    }
  }

  const indices: number[] = [];
  for (let i = 0; i < angularSegments; i++) {
    const rowA = i * rows;
    const rowB = (i + 1) * rows;
    for (let j = 0; j < radialSteps; j++) {
      const a = rowA + j;
      const b = rowA + j + 1;
      const c = rowB + j + 1;
      const d = rowB + j;

      indices.push(a, d, b);
      indices.push(d, c, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the central carved submerged tide-altar monolith ring (r = 0.84..1.30, y = 0.045..0.225)
 * with 12 carved radial tidal spill-notches framing the abyssal well beneath the hydro-vortex.
 */
function buildSubmergedTideAltar(): THREE.BufferGeometry {
  const angularSegments = 96;
  const profile: ProfilePoint[] = [
    // Outer toe resting firmly in the basin bed (strictly >= 0.045)
    { r: 1.31, y: 0.045, v: 0.0, ao: 0.65 },
    { r: 1.26, y: 0.145, v: 0.22, ao: 0.82 },
    { r: 1.26, y: 0.145, v: 0.22, ao: 0.88 },
    // Stepped outer ledge
    { r: 1.19, y: 0.165, v: 0.36, ao: 0.92 },
    { r: 1.19, y: 0.165, v: 0.36, ao: 0.94 },
    // Crown rise
    { r: 1.15, y: 0.222, v: 0.52, ao: 1.0 },
    { r: 1.15, y: 0.222, v: 0.52, ao: 1.0 },
    // Flat carved altar crest
    { r: 0.96, y: 0.224, v: 0.72, ao: 1.0 },
    { r: 0.96, y: 0.224, v: 0.72, ao: 0.92 },
    // Inner bevel descending into the abyssal well
    { r: 0.89, y: 0.16, v: 0.86, ao: 0.72 },
    { r: 0.85, y: 0.046, v: 1.0, ao: 0.45 },
  ];

  const baseCol = new THREE.Color(0x22465a);
  const deepCol = new THREE.Color(0x061626);
  const geo = buildArchitecturalRing(
    profile,
    angularSegments,
    6.0,
    baseCol,
    deepCol,
    false,
  );

  // Sculpt 12 radial carved tidal flow notches cleanly into the altar crest
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const colAttr = geo.getAttribute('color') as THREE.BufferAttribute;
  for (let idx = 0; idx < posAttr.count; idx++) {
    const x = posAttr.getX(idx);
    const y = posAttr.getY(idx);
    const z = posAttr.getZ(idx);
    const r = Math.hypot(x, z);
    const theta = Math.atan2(z, x);

    if (y > 0.17) {
      // 12 radial tide channels
      const wave12 = Math.cos(theta * 12.0);
      const notch = smoothstep(0.68, 0.98, wave12);
      const newY = Math.max(0.046, y - notch * 0.044);
      posAttr.setY(idx, newY);

      // Darken carved recesses slightly for crisp underwater sculptural readability
      const dark = 1.0 - notch * 0.28;
      colAttr.setXYZ(
        idx,
        colAttr.getX(idx) * dark,
        colAttr.getY(idx) * dark,
        colAttr.getZ(idx) * dark,
      );
    } else if (r < 0.92 && y < 0.11) {
      // Darken inner abyss lip smoothly into the abyssal well
      colAttr.setXYZ(
        idx,
        colAttr.getX(idx) * 0.45,
        colAttr.getY(idx) * 0.45,
        colAttr.getZ(idx) * 0.45,
      );
    }
  }

  posAttr.needsUpdate = true;
  colAttr.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

interface LedgeSpec {
  thetaStart: number;
  thetaEnd: number;
  rInner: number;
  rOuter: number;
  topY: number;
  seed: number;
}

/**
 * Builds an organic curved terraced tidal rock shelf with stratified flat water-worn top,
 * beveled stepped cliffs, and grounded underside resting safely at y >= 0.04.
 */
function buildTerracedLedgeGeometry(spec: LedgeSpec): THREE.BufferGeometry {
  const segArc = 26;
  const segRad = 6;
  const span = spec.thetaEnd - spec.thetaStart;

  // Build closed top surface + side skirt + beveled rim using a 2-layer extruded curved grid
  // Layer 0 = bottom perimeter anchored in floor; Layer 1 = lower cliff shoulder; Layer 2 = top plateau
  const ringProfile = [
    { hFrac: 0.0, inset: 0.0 },
    { hFrac: 0.62, inset: 0.04 },
    { hFrac: 0.92, inset: 0.11 },
    { hFrac: 1.0, inset: 0.17 },
  ];

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const deepRockCol = new THREE.Color(0x0c2433);
  const wetSlateCol = new THREE.Color(0x214456);
  const topPatinaCol = new THREE.Color(0x366070);
  const tmpCol = new THREE.Color();

  // Helper to evaluate natural organic curved radius boundaries along arc parameter u in [0, 1]
  const evalBounds = (u: number): { theta: number; rIn: number; rOut: number; heightScale: number } => {
    const theta = spec.thetaStart + u * span;
    // Taper gracefully at both arc ends so shelf merges naturally into the basin floor
    const endTaper = Math.sin(u * Math.PI);
    const smoothEnd = Math.pow(clamp(endTaper, 0, 1), 0.55);

    const organicIn =
      Math.sin(u * Math.PI * 3.0 + spec.seed) * 0.09 +
      Math.cos(u * Math.PI * 5.0 + spec.seed * 1.7) * 0.045;
    const width = Math.max(0.18, (spec.rOuter - spec.rInner) * (0.28 + 0.72 * smoothEnd));
    const rOut = Math.min(INNER_WALL_RADIUS - 0.05, spec.rOuter);
    const rIn = Math.min(rOut - 0.14, Math.max(1.42, rOut - width + organicIn * smoothEnd));
    const heightScale = 0.35 + 0.65 * smoothEnd;

    return { theta, rIn, rOut, heightScale };
  };

  // 1. Sculpted stratified top surface grid (arc x radial)
  const topStartIdx = 0;
  for (let i = 0; i <= segArc; i++) {
    const u = i / segArc;
    const { theta, rIn, rOut, heightScale } = evalBounds(u);
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    for (let j = 0; j <= segRad; j++) {
      const v = j / segRad;
      const r = rIn + (rOut - rIn) * v;
      const x = r * cosT;
      const z = r * sinT;
      const floorY = sampleBasinFloorY(x, z);

      // Gentle upward slant toward the outer rim + natural eroded edge bevel
      const edgeBevel = smoothstep(0.0, 0.22, v) * (1.0 - 0.12 * smoothstep(0.82, 1.0, v));
      const strataRipple =
        Math.sin(x * 4.2 + spec.seed) * 0.008 +
        Math.cos(z * 4.6 - spec.seed) * 0.007;
      const targetTopY =
        floorY + (spec.topY - floorY) * heightScale * (0.35 + 0.65 * edgeBevel) + strataRipple;
      const y = Math.max(0.05, Math.min(spec.topY + 0.004, targetTopY));

      positions.push(x, y, z);
      uvs.push(x * 0.65, z * 0.65);

      const depthT = clamp((y - 0.08) / 0.32, 0, 1);
      tmpCol.copy(deepRockCol).lerp(wetSlateCol, depthT * 0.75).lerp(topPatinaCol, edgeBevel * depthT * 0.55);
      colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
    }
  }

  const radStride = segRad + 1;
  for (let i = 0; i < segArc; i++) {
    for (let j = 0; j < segRad; j++) {
      const a = topStartIdx + i * radStride + j;
      const b = topStartIdx + i * radStride + j + 1;
      const c = topStartIdx + (i + 1) * radStride + j + 1;
      const d = topStartIdx + (i + 1) * radStride + j;
      // Same upward winding as basin floor (dTheta x dRadial = +Y)
      indices.push(a, d, b);
      indices.push(d, c, b);
    }
  }

  // 2. Sculpted inner vertical/stepped cliff face facing the center of the basin
  const innerWallStart = positions.length / 3;
  const levels = ringProfile.length;
  for (let i = 0; i <= segArc; i++) {
    const u = i / segArc;
    const { theta, rIn, rOut, heightScale } = evalBounds(u);
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    const topEdgeIdx = topStartIdx + i * radStride;
    const topY = positions[topEdgeIdx * 3 + 1];
    const baseR = Math.max(1.38, rIn - 0.07);
    const rawInnerFloorY = sampleBasinFloorY(baseR * cosT, baseR * sinT) - 0.012;
    const floorY = Math.max(0.038, Math.min(topY - 0.01, rawInnerFloorY));

    for (let k = 0; k < levels; k++) {
      const lp = ringProfile[k];
      const r = baseR + (rIn - baseR) * lp.hFrac + lp.inset * 0.06 * (rOut - rIn);
      const y = Math.max(0.038, floorY + (topY - floorY) * lp.hFrac);
      const x = r * cosT;
      const z = r * sinT;

      positions.push(x, y, z);
      uvs.push(u * 2.4, lp.hFrac * 0.8);

      const shade = 0.55 + 0.45 * lp.hFrac * heightScale;
      tmpCol.copy(deepRockCol).lerp(wetSlateCol, lp.hFrac * 0.85);
      colors.push(tmpCol.r * shade, tmpCol.g * shade, tmpCol.b * shade);
    }
  }

  for (let i = 0; i < segArc; i++) {
    for (let k = 0; k < levels - 1; k++) {
      const a = innerWallStart + i * levels + k;
      const b = innerWallStart + i * levels + k + 1;
      const c = innerWallStart + (i + 1) * levels + k + 1;
      const d = innerWallStart + (i + 1) * levels + k;
      // Inner cliff faces inward (-radial): dTheta x dUp = (-radial)
      indices.push(a, d, b);
      indices.push(d, c, b);
    }
  }

  // 3. Outer backing skirt (tucked against inner basin wall so zero hollow underside)
  const outerWallStart = positions.length / 3;
  for (let i = 0; i <= segArc; i++) {
    const u = i / segArc;
    const { theta, rOut } = evalBounds(u);
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    const topEdgeIdx = topStartIdx + i * radStride + segRad;
    const topY = positions[topEdgeIdx * 3 + 1];
    const rawFloorY = sampleBasinFloorY(rOut * cosT, rOut * sinT) - 0.01;
    const floorY = Math.max(0.04, Math.min(topY - 0.01, rawFloorY));

    for (let k = 0; k < 2; k++) {
      const y = k === 0 ? floorY : topY;
      positions.push(rOut * cosT, y, rOut * sinT);
      uvs.push(u * 2.4, k * 0.8);
      tmpCol.copy(deepRockCol);
      colors.push(tmpCol.r * 0.65, tmpCol.g * 0.65, tmpCol.b * 0.65);
    }
  }

  for (let i = 0; i < segArc; i++) {
    const a = outerWallStart + i * 2;
    const b = outerWallStart + i * 2 + 1;
    const c = outerWallStart + (i + 1) * 2 + 1;
    const d = outerWallStart + (i + 1) * 2;
    // Outward normal: dUp x dTheta = +radial
    indices.push(a, b, d);
    indices.push(b, c, d);
  }

  // 4. Close both arc end-caps cleanly so ledges read as solid carved stone slabs
  const addEndCap = (arcIndex: number, flip: boolean): void => {
    const capStart = positions.length / 3;
    for (let j = 0; j <= segRad; j++) {
      const topIdx = topStartIdx + arcIndex * radStride + j;
      const x = positions[topIdx * 3];
      const topY = positions[topIdx * 3 + 1];
      const z = positions[topIdx * 3 + 2];
      const rawBotY = sampleBasinFloorY(x, z) - 0.01;
      const botY = Math.max(0.04, Math.min(topY - 0.01, rawBotY));

      positions.push(x, botY, z);
      uvs.push(j / segRad, 0);
      colors.push(deepRockCol.r * 0.7, deepRockCol.g * 0.7, deepRockCol.b * 0.7);

      positions.push(x, topY, z);
      uvs.push(j / segRad, 1);
      colors.push(wetSlateCol.r * 0.9, wetSlateCol.g * 0.9, wetSlateCol.b * 0.9);
    }

    for (let j = 0; j < segRad; j++) {
      const a = capStart + j * 2;
      const b = capStart + j * 2 + 1;
      const c = capStart + (j + 1) * 2 + 1;
      const d = capStart + (j + 1) * 2;
      if (flip) {
        indices.push(a, d, b);
        indices.push(d, c, b);
      } else {
        indices.push(a, b, d);
        indices.push(b, c, d);
      }
    }
  };

  addEndCap(0, false);
  addEndCap(segArc, true);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a single smooth water-worn organic river cobble geometry for instancing.
 */
function buildRiverStoneGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1.0, 2);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Smooth triaxial stream-worn pebble sculpting
    const waveA = 1.0 + 0.11 * Math.sin(x * 2.4 + z * 1.9) + 0.07 * Math.cos(y * 3.1 - x * 1.5);
    const waveB = 1.0 + 0.06 * Math.sin(z * 3.6 - y * 2.2);
    x *= waveA * 1.08;
    z *= waveB * 0.92;
    // Gently flatter bottom so stones nestle naturally onto the stone bed
    y *= y < 0 ? 0.84 : 0.96;

    pos.setXYZ(i, x, y, z);
  }

  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a fluted, calcified coral-like limestone tidal pinnacle with organic terraced bands
 * and vertical wet-to-travertine vertex color gradient.
 */
function buildLimestonePinnacleGeometry(
  baseRadius: number,
  height: number,
  baseY: number,
  seed: number,
): THREE.BufferGeometry {
  const radialSegs = 16;
  const heightSegs = 18;
  const cols = radialSegs + 1;
  const rows = heightSegs + 1;
  const apexIndex = cols * rows;
  const vertexCount = apexIndex + 1;

  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const colors = new Float32Array(vertexCount * 3);

  const wetBaseCol = new THREE.Color(0x133344);
  const midKarstCol = new THREE.Color(0x365b6b);
  const dampLimeCol = new THREE.Color(0x7c9aa6);
  const dryTipCol = new THREE.Color(0xaec2ca);
  const tmpCol = new THREE.Color();

  // Gentle natural lean toward the center or tangent like sea-carved karst
  const leanX = Math.cos(seed * 3.7) * height * 0.12;
  const leanZ = Math.sin(seed * 3.7) * height * 0.12;

  let ptr3 = 0;
  let ptr2 = 0;

  for (let j = 0; j <= heightSegs; j++) {
    const v = j / heightSegs;
    // Leave top 2.5% of height for the smooth rounded apex cap
    const yLocal = v * height * 0.975;
    const worldY = baseY + yLocal;

    // Organic coral-karst terraced taper: flared foot, fluted mid-shaft, calcified shelf rings, rounded tip ring
    const taper = Math.pow(1.0 - v * 0.93, 0.72) * (1.0 - 0.52 * Math.pow(v, 3.0));
    const calcifiedBands = 1.0 + 0.14 * Math.sin(v * Math.PI * 6.5 + seed);

    const bend = v * v;
    const cx = leanX * bend;
    const cz = leanZ * bend;

    for (let i = 0; i <= radialSegs; i++) {
      const u = i / radialSegs;
      const theta = u * Math.PI * 2;
      const flutes =
        1.0 +
        0.16 * Math.sin(theta * 5.0 + v * 2.2 + seed) +
        0.09 * Math.cos(theta * 3.0 - v * 3.5 + seed * 1.9);

      const r = Math.max(0.008, baseRadius * taper * calcifiedBands * flutes);
      const x = cx + r * Math.cos(theta);
      const z = cz + r * Math.sin(theta);

      positions[ptr3] = x;
      positions[ptr3 + 1] = yLocal;
      positions[ptr3 + 2] = z;

      uvs[ptr2] = u * 2.0;
      uvs[ptr2 + 1] = v * 2.4;

      // Vertical waterline transition: wet dark marine slate below y = 0.43, bleached travertine crest above y = 0.46
      const waterlineT = smoothstep(0.32, 0.49, worldY);
      const subDepthT = clamp((worldY - 0.08) / 0.34, 0, 1);
      tmpCol.copy(wetBaseCol).lerp(midKarstCol, subDepthT);
      tmpCol.lerp(dampLimeCol, waterlineT * 0.85);
      if (worldY > WATER_SURFACE_Y + 0.02) {
        tmpCol.lerp(dryTipCol, smoothstep(WATER_SURFACE_Y + 0.02, WATER_SURFACE_Y + 0.12, worldY) * 0.65);
      }

      // Slight darkening inside flute valleys for tactile relief
      const fluteAo = 0.82 + 0.18 * clamp((flutes - 0.75) / 0.5, 0, 1);
      colors[ptr3] = tmpCol.r * fluteAo;
      colors[ptr3 + 1] = tmpCol.g * fluteAo;
      colors[ptr3 + 2] = tmpCol.b * fluteAo;

      ptr3 += 3;
      ptr2 += 2;
    }
  }

  // Single rounded apex vertex closing the limestone spire cleanly with non-degenerate normals
  const apexWorldY = baseY + height;
  positions[apexIndex * 3] = leanX;
  positions[apexIndex * 3 + 1] = height;
  positions[apexIndex * 3 + 2] = leanZ;
  uvs[apexIndex * 2] = 0.5;
  uvs[apexIndex * 2 + 1] = 2.5;
  const apexWaterlineT = smoothstep(0.32, 0.49, apexWorldY);
  const apexSubT = clamp((apexWorldY - 0.08) / 0.34, 0, 1);
  tmpCol.copy(wetBaseCol).lerp(midKarstCol, apexSubT).lerp(dampLimeCol, apexWaterlineT * 0.85);
  if (apexWorldY > WATER_SURFACE_Y + 0.02) {
    tmpCol.lerp(dryTipCol, smoothstep(WATER_SURFACE_Y + 0.02, WATER_SURFACE_Y + 0.12, apexWorldY) * 0.65);
  }
  colors[apexIndex * 3] = tmpCol.r;
  colors[apexIndex * 3 + 1] = tmpCol.g;
  colors[apexIndex * 3 + 2] = tmpCol.b;

  const indices: number[] = [];
  for (let j = 0; j < heightSegs; j++) {
    const rowA = j * cols;
    const rowB = (j + 1) * cols;
    for (let i = 0; i < radialSegs; i++) {
      const a = rowA + i;
      const b = rowB + i;
      const c = rowB + i + 1;
      const d = rowA + i + 1;
      // Outward radial normals: (dUp x dTheta) = +radial
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }
  // Close apex cap fan (outward/upward winding matching side rows: curr -> apex -> next)
  const topRow = heightSegs * cols;
  for (let i = 0; i < radialSegs; i++) {
    indices.push(topRow + i, apexIndex, topRow + i + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the 3m-deep optical parallax Abyssal Well shader seated cleanly at y = 0.052
 * (zero clipping below y = 0!). Strictly GLSL ES 1.00 compliant.
 */
function createAbyssalWellMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: {
    uTime: { value: number };
    uIntensity: { value: number };
    uSurge: { value: number };
  };
} {
  const uniforms = {
    uTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
  };

  const vertexShader = /* glsl */ `
    varying vec3 vLocalPos;
    varying vec3 vWorldPos;
    varying vec3 vBasisX;
    varying vec3 vBasisY;
    varying vec3 vBasisZ;

    void main() {
      vLocalPos = position;
      vec4 worldPosition = modelMatrix * vec4(position, 1.0);
      vWorldPos = worldPosition.xyz;
      vBasisX = normalize((modelMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
      vBasisY = normalize((modelMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
      vBasisZ = normalize((modelMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
      gl_Position = projectionMatrix * viewMatrix * worldPosition;
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform float uTime;
    uniform float uIntensity;
    uniform float uSurge;

    varying vec3 vLocalPos;
    varying vec3 vWorldPos;
    varying vec3 vBasisX;
    varying vec3 vBasisY;
    varying vec3 vBasisZ;

    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    float smoothNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
    }

    float fbmLight(vec2 p) {
      float v = 0.0;
      float amp = 0.5;
      for (int i = 0; i < 3; i++) {
        v += amp * smoothNoise(p);
        p = p * 2.04 + vec2(13.7, -7.9);
        amp *= 0.5;
      }
      return v;
    }

    vec3 sampleAbyssLayer(vec2 baseXZ, vec2 parallaxStep, float depthMeters, float ringRadius, float swirlDir) {
      vec2 p = baseXZ + parallaxStep * depthMeters;
      float r = length(p);
      float angle = (r > 0.0001) ? atan(p.y, p.x) : 0.0;

      // Sunken stepped circular stone shaft ring at virtual depth
      float wallMask = smoothstep(ringRadius - 0.14, ringRadius + 0.06, r);
      float dRim = (r - ringRadius) * 14.0;
      float rimEdge = exp(-dRim * dRim);

      // Carved stone flutes & radial compass channels down inside the abyssal shaft
      float flutes = 0.5 + 0.5 * sin(angle * 16.0 + depthMeters * 1.4);
      float stoneGrain = fbmLight(p * 3.8 + vec2(depthMeters * 1.3, -depthMeters * 0.9));

      // Slow pelagic current wisps drifting inside the virtual 3m well
      float swirlAngle = angle + swirlDir * uTime * (0.28 + 0.18 * uSurge) - r * 2.6;
      float mist = fbmLight(vec2(cos(swirlAngle), sin(swirlAngle)) * (1.8 + r * 2.0) + vec2(0.0, uTime * 0.16));

      vec3 sunkenStone = mix(vec3(0.014, 0.055, 0.095), vec3(0.045, 0.155, 0.225), flutes * 0.55 + stoneGrain * 0.45);
      vec3 rimHighlight = vec3(0.05, 0.28, 0.40) * rimEdge * (0.55 + 0.45 * flutes);
      vec3 currentTint = vec3(0.02, 0.20, 0.32) * mist * (1.0 - wallMask * 0.7);

      // Beer-Lambert exponential absorption across virtual depth (0.5m -> 3.0m)
      float absorption = exp(-depthMeters * 0.78);
      return (sunkenStone * wallMask + rimHighlight + currentTint * 0.65) * absorption;
    }

    void main() {
      vec3 viewDelta = vWorldPos - cameraPosition;
      vec3 worldView = viewDelta / max(length(viewDelta), 0.0001);
      vec3 localView = vec3(
        dot(worldView, vBasisX),
        dot(worldView, vBasisY),
        dot(worldView, vBasisZ)
      );

      // Clamp downward ray cosine so grazing angles stay crisp and bounded
      float downDenom = max(-localView.y, 0.28);
      vec2 parallaxStep = localView.xz / downDenom;

      vec2 baseXZ = vLocalPos.xz;
      float r = length(baseXZ);

      // Deep pelagic void base (looks bottomless)
      vec3 col = vec3(0.003, 0.012, 0.028);

      // 4 parallax-shifted virtual architectural depths (0.45m -> 2.85m deep)
      col += sampleAbyssLayer(baseXZ, parallaxStep, 0.45, 0.80, 1.0);
      col += sampleAbyssLayer(baseXZ, parallaxStep, 1.10, 0.68, -0.85);
      col += sampleAbyssLayer(baseXZ, parallaxStep, 1.90, 0.55, 0.70);
      col += sampleAbyssLayer(baseXZ, parallaxStep, 2.85, 0.40, -0.55);

      // Subtle deep-sea pelagic bioluminescent breath right at the vortex nadir
      vec2 deepP = baseXZ + parallaxStep * 2.1;
      float deepR = length(deepP);
      float pulse = 0.78 + 0.22 * sin(uTime * 1.45 - deepR * 4.5);
      float coreGlow = exp(-deepR * deepR * 5.2) * pulse * (0.55 + 0.45 * uIntensity + 0.65 * uSurge);
      col += vec3(0.015, 0.19, 0.30) * coreGlow;

      // Seamless blend at outer rim (r = 0.78..0.92) into the dark submerged basin floor edge
      float outerFade = smoothstep(0.76, 0.92, r);
      vec3 rimFloorColor = vec3(0.012, 0.042, 0.072);
      col = mix(col, rimFloorColor, outerFade);

      gl_FragColor = vec4(col, 1.0);
    }
  `;

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: false,
    depthWrite: true,
    side: THREE.FrontSide,
  });

  return { material, uniforms };
}

export function createWaterBasin(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'water-basin';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(geo: T): T => {
    geometries.push(geo);
    return geo;
  };
  const trackMat = <T extends THREE.Material>(mat: T): T => {
    materials.push(mat);
    return mat;
  };

  const { rockAlbedo, rockBump, rockRoughness } = ctx.textures;

  // --- Shared Curated Architectural & Wet-Stone PBR Materials ---
  // Note: geometry UVs are pre-scaled so shared ctx.textures are NEVER mutated or disposed.
  const slateRimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: rockAlbedo,
      bumpMap: rockBump,
      bumpScale: 0.032,
      roughnessMap: rockRoughness,
      roughness: 0.31,
      metalness: 0.13,
      envMapIntensity: 1.45,
    }),
  );

  const marbleRimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: rockAlbedo,
      bumpMap: rockBump,
      bumpScale: 0.013,
      roughnessMap: rockRoughness,
      roughness: 0.25,
      metalness: 0.06,
      envMapIntensity: 1.35,
    }),
  );

  const pearlInlayMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xdeeff8,
      metalness: 0.78,
      roughness: 0.16,
      iridescence: 0.9,
      iridescenceIOR: 1.38,
      iridescenceThicknessMinimum: 180,
      iridescenceThicknessMaximum: 460,
      clearcoat: 0.75,
      clearcoatRoughness: 0.12,
      envMapIntensity: 1.75,
    }),
  );

  const wetBedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: rockAlbedo,
      bumpMap: rockBump,
      bumpScale: 0.046,
      roughnessMap: rockRoughness,
      roughness: 0.26,
      metalness: 0.11,
      envMapIntensity: 1.45,
    }),
  );

  const terracedLedgeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: rockAlbedo,
      bumpMap: rockBump,
      bumpScale: 0.042,
      roughnessMap: rockRoughness,
      roughness: 0.24,
      metalness: 0.11,
      envMapIntensity: 1.5,
    }),
  );

  const riverStoneMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: rockAlbedo,
      bumpMap: rockBump,
      bumpScale: 0.026,
      roughnessMap: rockRoughness,
      roughness: 0.22,
      metalness: 0.1,
      envMapIntensity: 1.55,
    }),
  );

  const limestoneSpireMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: rockAlbedo,
      bumpMap: rockBump,
      bumpScale: 0.038,
      roughnessMap: rockRoughness,
      roughness: 0.34,
      metalness: 0.08,
      envMapIntensity: 1.3,
    }),
  );

  // =========================================================================
  // 1. STEPPED OUTER ARCHITECTURAL RIM (Plinth + Honed Marble Terrace + Coping)
  // =========================================================================

  // 1A. Outer Dark Blue-Slate Foundation Plinth (r = 3.50..3.68, y = 0.00..0.19)
  const plinthProfile: ProfilePoint[] = [
    { r: BASIN_OUTER_RADIUS, y: 0.0, v: 0.0, ao: 0.68 },
    { r: BASIN_OUTER_RADIUS, y: 0.135, v: 0.35, ao: 0.9 },
    { r: BASIN_OUTER_RADIUS, y: 0.135, v: 0.35, ao: 0.96 },
    { r: 3.635, y: 0.185, v: 0.55, ao: 1.0 },
    { r: 3.635, y: 0.185, v: 0.55, ao: 0.95 },
    { r: 3.51, y: 0.188, v: 1.0, ao: 0.78 },
  ];
  const plinthGeo = trackGeo(
    buildArchitecturalRing(
      plinthProfile,
      96,
      10.0,
      new THREE.Color(0x233443),
      new THREE.Color(0x11202c),
      false,
    ),
  );
  const plinthMesh = new THREE.Mesh(plinthGeo, slateRimMat);
  plinthMesh.name = 'water-basin-plinth';
  plinthMesh.castShadow = true;
  plinthMesh.receiveShadow = true;
  group.add(plinthMesh);

  // 1B. Pale Honed-Marble Middle Terrace (r = 3.31..3.60, y = 0.16..0.62)
  // Flat deck at r = 3.34..3.57, y = 0.62 cradles cascadeAndLights' tide-runes at (r=3.45, y=0.63).
  const marbleProfile: ProfilePoint[] = [
    { r: 3.60, y: 0.16, v: 0.0, ao: 0.72 },
    { r: 3.595, y: 0.575, v: 0.62, ao: 0.96 },
    { r: 3.595, y: 0.575, v: 0.62, ao: 1.0 },
    // Crisp honed outer bullnose chamfer
    { r: 3.565, y: 0.618, v: 0.74, ao: 1.0 },
    { r: 3.565, y: 0.618, v: 0.74, ao: 1.0 },
    // Broad flat honed-marble rune deck (y = 0.62)
    { r: 3.35, y: MARBLE_TERRACE_Y, v: 0.96, ao: 0.94, wetFactor: 0.08 },
    { r: 3.31, y: MARBLE_TERRACE_Y, v: 1.0, ao: 0.82, wetFactor: 0.16 },
  ];
  const marbleGeo = trackGeo(
    buildArchitecturalRing(
      marbleProfile,
      96,
      9.0,
      new THREE.Color(0xb4c8d4),
      new THREE.Color(0x7c9eb0),
      false,
    ),
  );
  const marbleMesh = new THREE.Mesh(marbleGeo, marbleRimMat);
  marbleMesh.name = 'water-basin-marble-terrace';
  marbleMesh.castShadow = true;
  marbleMesh.receiveShadow = true;
  group.add(marbleMesh);

  // 1C. 16 Sculpted Marble Architectural Pilaster Ribs around the outer drum (r <= 3.66)
  const pilasterGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.41, 0.15));
  // Add subtle vertex shading onto the pilaster geometry for Marble PBR material
  {
    const pPos = pilasterGeo.getAttribute('position') as THREE.BufferAttribute;
    const pCol = new Float32Array(pPos.count * 3);
    const cBot = new THREE.Color(0x7d929f);
    const cTop = new THREE.Color(0xbcd0dc);
    const cTmp = new THREE.Color();
    for (let i = 0; i < pPos.count; i++) {
      const t = clamp((pPos.getY(i) + 0.205) / 0.41, 0, 1);
      cTmp.copy(cBot).lerp(cTop, t);
      pCol[i * 3] = cTmp.r;
      pCol[i * 3 + 1] = cTmp.g;
      pCol[i * 3 + 2] = cTmp.b;
    }
    pilasterGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  }
  const pilasterCount = 16;
  const pilasterInst = new THREE.InstancedMesh(pilasterGeo, marbleRimMat, pilasterCount);
  pilasterInst.name = 'water-basin-pilasters';
  pilasterInst.castShadow = true;
  pilasterInst.receiveShadow = true;
  {
    const dummy = new THREE.Object3D();
    for (let i = 0; i < pilasterCount; i++) {
      const angle = (i / pilasterCount) * Math.PI * 2 + Math.PI / pilasterCount;
      const r = 3.595;
      dummy.position.set(Math.cos(angle) * r, 0.375, Math.sin(angle) * r);
      dummy.rotation.set(0, -angle, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pilasterInst.setMatrixAt(i, dummy.matrix);
    }
    pilasterInst.instanceMatrix.needsUpdate = true;
  }
  group.add(pilasterInst);

  // 1D. Inner Crowned Dark Blue-Slate Coping Parapet with Carved Overflow Channels
  // Spans r = 3.03..3.35, rising cleanly from y = 0.62 to y = 0.78, descending seamlessly
  // through WATER_SURFACE_Y (0.45) at r = 3.04 down into the submerged basin bed at y = 0.34.
  const copingProfile: ProfilePoint[] = [
    // Outer riser seated on the marble terrace
    { r: 3.35, y: 0.605, v: 0.0, applyOverflow: 0.0, ao: 0.76, wetFactor: 0.18 },
    { r: 3.33, y: 0.745, v: 0.22, applyOverflow: 0.85, ao: 0.94, wetFactor: 0.14 },
    { r: 3.33, y: 0.745, v: 0.22, applyOverflow: 0.85, ao: 0.98, wetFactor: 0.16 },
    // Chamfered coping top crest (y = 0.78)
    { r: 3.29, y: COPING_TOP_Y, v: 0.34, applyOverflow: 1.0, ao: 1.0, wetFactor: 0.18 },
    { r: 3.11, y: COPING_TOP_Y, v: 0.52, applyOverflow: 1.0, ao: 1.0, wetFactor: 0.24 },
    { r: 3.11, y: COPING_TOP_Y, v: 0.52, applyOverflow: 1.0, ao: 0.96, wetFactor: 0.32 },
    // Inner lip chamfer dipping toward the pool
    { r: 3.065, y: 0.735, v: 0.64, applyOverflow: 0.9, ao: 0.9, wetFactor: 0.45 },
    { r: 3.05, y: 0.55, v: 0.8, applyOverflow: 0.22, ao: 0.82, wetFactor: 0.76 },
    // Waterline contact (r = 3.04 at y = 0.45 -> hugs r = 3.12 water mesh with zero gap)
    { r: INNER_WALL_RADIUS, y: WATER_SURFACE_Y, v: 0.89, applyOverflow: 0.0, ao: 0.72, wetFactor: 0.95 },
    // Submerged inner basin wall toe overlapping cleanly with the basin bed
    { r: 3.015, y: 0.33, v: 1.0, applyOverflow: 0.0, ao: 0.58, wetFactor: 1.0 },
  ];
  const copingGeo = trackGeo(
    buildArchitecturalRing(
      copingProfile,
      128,
      12.0,
      new THREE.Color(0x314a5e),
      new THREE.Color(0x132b3c),
      true,
    ),
  );
  const copingMesh = new THREE.Mesh(copingGeo, slateRimMat);
  copingMesh.name = 'water-basin-coping';
  copingMesh.castShadow = true;
  copingMesh.receiveShadow = true;
  group.add(copingMesh);

  // =========================================================================
  // 2. SILVER & MOTHER-OF-PEARL INLAID TRIM RINGS & ACCENTS
  // =========================================================================

  // 2A. Inner Marble Mother-of-Pearl Trim Ring (r = 3.342, frames inner border of r=3.355..3.545 rune band)
  const outerInlayGeo = trackGeo(new THREE.TorusGeometry(3.342, 0.011, 10, 128));
  outerInlayGeo.rotateX(Math.PI * 0.5);
  const outerInlayMesh = new THREE.Mesh(outerInlayGeo, pearlInlayMat);
  outerInlayMesh.name = 'water-basin-pearl-inlay-outer';
  outerInlayMesh.position.y = MARBLE_TERRACE_Y + 0.005;
  outerInlayMesh.receiveShadow = true;
  group.add(outerInlayMesh);

  // 2B. Outer Marble Lip Hairline Silver Fillet (r = 3.564, frames outer border of rune band cleanly)
  const outerFilletGeo = trackGeo(new THREE.TorusGeometry(3.564, 0.01, 8, 128));
  outerFilletGeo.rotateX(Math.PI * 0.5);
  const outerFilletMesh = new THREE.Mesh(outerFilletGeo, pearlInlayMat);
  outerFilletMesh.name = 'water-basin-pearl-inlay-edge';
  outerFilletMesh.position.y = MARBLE_TERRACE_Y + 0.004;
  outerFilletMesh.receiveShadow = true;
  group.add(outerFilletMesh);

  // 2C. Coping Crest Mother-of-Pearl Hairline Band (undulates smoothly into the carved overflow channels!)
  const crestInlayGeo = trackGeo(new THREE.TorusGeometry(3.20, 0.011, 8, 128));
  crestInlayGeo.rotateX(Math.PI * 0.5);
  {
    const cPos = crestInlayGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < cPos.count; i++) {
      const x = cPos.getX(i);
      const y = cPos.getY(i);
      const z = cPos.getZ(i);
      const theta = Math.atan2(z, x);
      const { dip } = sampleOverflowNotch(theta);
      cPos.setY(i, y + COPING_TOP_Y + 0.003 - dip);
    }
    cPos.needsUpdate = true;
    crestInlayGeo.computeVertexNormals();
  }
  const crestInlayMesh = new THREE.Mesh(crestInlayGeo, pearlInlayMat);
  crestInlayMesh.name = 'water-basin-pearl-inlay-crest';
  crestInlayMesh.receiveShadow = true;
  group.add(crestInlayMesh);

  // 2D. 4 Recessed Silver-Pearl Overflow Weir Sills nestled inside the 4 diagonal overflow channels
  const weirSillGeo = trackGeo(new THREE.BoxGeometry(0.24, 0.016, 0.34));
  const weirSillInst = new THREE.InstancedMesh(weirSillGeo, pearlInlayMat, 4);
  weirSillInst.name = 'water-basin-weir-accents';
  weirSillInst.receiveShadow = true;
  {
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 4; i++) {
      const angle = Math.PI * 0.25 + i * (Math.PI * 0.5);
      const r = 3.205;
      dummy.position.set(Math.cos(angle) * r, COPING_TOP_Y - 0.142, Math.sin(angle) * r);
      dummy.rotation.set(0, -angle, 0);
      dummy.scale.set(1.0, 1.0, 1.0);
      dummy.updateMatrix();
      weirSillInst.setMatrixAt(i, dummy.matrix);
    }
    weirSillInst.instanceMatrix.needsUpdate = true;
  }
  group.add(weirSillInst);

  // =========================================================================
  // 3. SUBMERGED SCULPTED BASIN FLOOR + 3M-DEPTH OPTICAL PARALLAX ABYSSAL WELL
  // =========================================================================

  // 3A. Recessed Sculpted Underwater Floor (r = 0.84..3.07, y = 0.048..0.43)
  const bedGeo = trackGeo(buildSubmergedBasinBed());
  const bedMesh = new THREE.Mesh(bedGeo, wetBedMat);
  bedMesh.name = 'water-basin-floor';
  bedMesh.receiveShadow = true;
  group.add(bedMesh);

  // 3B. Central Optical-Parallax Abyssal Void Well (r = 0..0.92, y = 0.052)
  const abyssGeo = trackGeo(new THREE.CircleGeometry(ABYSS_WELL_RADIUS, 64));
  abyssGeo.rotateX(-Math.PI * 0.5);
  const { material: abyssMat, uniforms: abyssUniforms } = createAbyssalWellMaterial();
  trackMat(abyssMat);
  const abyssMesh = new THREE.Mesh(abyssGeo, abyssMat);
  abyssMesh.name = 'water-basin-abyss-well';
  abyssMesh.position.y = ABYSS_WELL_Y;
  group.add(abyssMesh);

  // =========================================================================
  // 4. CENTRAL CARVED SUBMERGED TIDE-ALTAR RING (r = 0.85..1.31, y = 0.045..0.224)
  // =========================================================================

  const tideAltarGeo = trackGeo(buildSubmergedTideAltar());
  const tideAltarMesh = new THREE.Mesh(tideAltarGeo, wetBedMat);
  tideAltarMesh.name = 'water-basin-tide-altar';
  tideAltarMesh.castShadow = true;
  tideAltarMesh.receiveShadow = true;
  group.add(tideAltarMesh);

  // Delicate submerged inlaid silver-pearl ring seated atop the carved tide-altar
  const altarInlayGeo = trackGeo(new THREE.TorusGeometry(1.055, 0.011, 8, 96));
  altarInlayGeo.rotateX(Math.PI * 0.5);
  {
    const aPos = altarInlayGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < aPos.count; i++) {
      const x = aPos.getX(i);
      const y = aPos.getY(i);
      const z = aPos.getZ(i);
      const theta = Math.atan2(z, x);
      const notch = smoothstep(0.68, 0.98, Math.cos(theta * 12.0));
      aPos.setY(i, y + 0.224 - notch * 0.042);
    }
    aPos.needsUpdate = true;
    altarInlayGeo.computeVertexNormals();
  }
  const altarInlayMesh = new THREE.Mesh(altarInlayGeo, pearlInlayMat);
  altarInlayMesh.name = 'water-basin-tide-altar-inlay';
  altarInlayMesh.receiveShadow = true;
  group.add(altarInlayMesh);

  // =========================================================================
  // 5. TERRACED SUBMERGED TIDAL ROCK LEDGES (7 Organic Crescent Shelves)
  // =========================================================================

  const ledgeSpecs: readonly LedgeSpec[] = [
    // Grand back-left double-terraced crescent (cleanly submerged below calm wave troughs)
    { thetaStart: 2.02, thetaEnd: 3.24, rInner: 2.02, rOuter: 2.98, topY: 0.315, seed: 1.1 },
    { thetaStart: 2.26, thetaEnd: 3.04, rInner: 2.42, rOuter: 2.99, topY: 0.355, seed: 2.3 },
    // Back-right terraced tidal shelf
    { thetaStart: -1.64, thetaEnd: -0.44, rInner: 1.94, rOuter: 2.98, topY: 0.305, seed: 3.7 },
    { thetaStart: -1.42, thetaEnd: -0.68, rInner: 2.38, rOuter: 2.99, topY: 0.350, seed: 4.9 },
    // Far-back deep reef shelf
    { thetaStart: -2.86, thetaEnd: -1.86, rInner: 1.82, rOuter: 2.94, topY: 0.275, seed: 6.2 },
    // Front-left sculpted step (framed cleanly in Overview & Water Hero shots)
    { thetaStart: 0.88, thetaEnd: 1.66, rInner: 2.12, rOuter: 2.96, topY: 0.285, seed: 7.4 },
    // Front-right low viewing apron (stays submerged so sightline into abyss stays wide open)
    { thetaStart: -0.14, thetaEnd: 0.44, rInner: 2.24, rOuter: 2.97, topY: 0.255, seed: 8.8 },
  ];

  for (let i = 0; i < ledgeSpecs.length; i++) {
    const ledgeGeo = trackGeo(buildTerracedLedgeGeometry(ledgeSpecs[i]));
    const ledgeMesh = new THREE.Mesh(ledgeGeo, terracedLedgeMat);
    ledgeMesh.name = `water-basin-tidal-ledge-${i}`;
    ledgeMesh.castShadow = true;
    ledgeMesh.receiveShadow = true;
    group.add(ledgeMesh);
  }

  // =========================================================================
  // 6. SCULPTED CORAL-LIKE LIMESTONE SPIRES / TIDAL KARST CLUSTERS
  // =========================================================================

  interface SpireClusterSpec {
    angle: number;
    radius: number;
    pinnacles: readonly { dr: number; da: number; baseR: number; topY: number; seed: number }[];
  }

  // Positioned cleanly between cardinal & diagonal spillway zones so cascades pour unobstructed
  const spireClusters: readonly SpireClusterSpec[] = [
    {
      angle: 2.58,
      radius: 2.66,
      pinnacles: [
        { dr: 0.0, da: 0.0, baseR: 0.145, topY: 0.545, seed: 11.2 },
        { dr: -0.14, da: 0.08, baseR: 0.11, topY: 0.435, seed: 12.6 },
        { dr: 0.08, da: -0.07, baseR: 0.095, topY: 0.475, seed: 13.8 },
      ],
    },
    {
      angle: -1.18,
      radius: 2.64,
      pinnacles: [
        { dr: 0.0, da: 0.0, baseR: 0.155, topY: 0.56, seed: 21.4 },
        { dr: -0.15, da: -0.07, baseR: 0.115, topY: 0.485, seed: 22.9 },
        { dr: 0.07, da: 0.09, baseR: 0.09, topY: 0.41, seed: 24.1 },
      ],
    },
    {
      angle: -2.14,
      radius: 2.58,
      pinnacles: [
        { dr: 0.0, da: 0.0, baseR: 0.135, topY: 0.505, seed: 31.5 },
        { dr: -0.12, da: 0.07, baseR: 0.095, topY: 0.39, seed: 32.7 },
      ],
    },
    {
      angle: 1.18,
      radius: 2.66,
      pinnacles: [
        { dr: 0.0, da: 0.0, baseR: 0.13, topY: 0.495, seed: 41.3 },
        { dr: -0.13, da: -0.06, baseR: 0.095, topY: 0.385, seed: 42.4 },
      ],
    },
    {
      angle: -0.5,
      radius: 2.62,
      pinnacles: [
        { dr: 0.0, da: 0.0, baseR: 0.125, topY: 0.425, seed: 51.8 },
        { dr: -0.11, da: 0.06, baseR: 0.085, topY: 0.365, seed: 53.1 },
      ],
    },
    {
      angle: 1.92,
      radius: 2.58,
      pinnacles: [
        { dr: 0.0, da: 0.0, baseR: 0.12, topY: 0.42, seed: 61.6 },
        { dr: 0.08, da: -0.06, baseR: 0.085, topY: 0.37, seed: 62.9 },
      ],
    },
    {
      angle: 2.82,
      radius: 2.58,
      pinnacles: [
        { dr: 0.0, da: 0.0, baseR: 0.115, topY: 0.415, seed: 71.2 },
        { dr: -0.1, da: 0.05, baseR: 0.08, topY: 0.355, seed: 72.5 },
      ],
    },
  ];

  for (let c = 0; c < spireClusters.length; c++) {
    const cluster = spireClusters[c];
    for (let p = 0; p < cluster.pinnacles.length; p++) {
      const pin = cluster.pinnacles[p];
      const r = clamp(cluster.radius + pin.dr, 1.85, 2.86);
      const ang = cluster.angle + pin.da;
      const x = Math.cos(ang) * r;
      const z = Math.sin(ang) * r;
      const floorY = sampleBasinFloorY(x, z);
      // Anchor securely into floor while strictly staying above y = 0.045
      const baseY = Math.max(0.045, floorY - 0.025);
      const height = Math.max(0.12, pin.topY - baseY);

      const spireGeo = trackGeo(
        buildLimestonePinnacleGeometry(pin.baseR, height, baseY, pin.seed),
      );
      const spireMesh = new THREE.Mesh(spireGeo, limestoneSpireMat);
      spireMesh.name = `water-basin-limestone-spire-${c}-${p}`;
      spireMesh.position.set(x, baseY, z);
      spireMesh.castShadow = true;
      spireMesh.receiveShadow = true;
      group.add(spireMesh);
    }
  }

  // =========================================================================
  // 7. SCULPTED SMOOTH WET RIVER STONES (InstancedMesh, Quality-Scaled)
  // =========================================================================

  const stoneGeo = trackGeo(buildRiverStoneGeometry());
  const riverStones = new THREE.InstancedMesh(
    stoneGeo,
    riverStoneMat,
    MAX_RIVER_STONES,
  );
  riverStones.name = 'water-basin-river-stones';
  riverStones.castShadow = false;
  riverStones.receiveShadow = true;

  {
    const rand = createSeededRandom(404923);
    const dummy = new THREE.Object3D();
    const stoneCol = new THREE.Color();

    // Curated museum river-cobble palette: wet basalt, blue-slate, sea-serpentine, damp quartz
    const palette: readonly number[] = [
      0x182b38,
      0x223b4a,
      0x1c3a44,
      0x2d4b59,
      0x12222d,
      0x3a5a68,
      0x587682, // subtle wet pale quartz/limestone contrast stone
    ];

    // Golden-angle quasi-random distribution + shoal clustering for organic natural scatter
    const goldenAngle = 2.399963229728653;
    for (let i = 0; i < MAX_RIVER_STONES; i++) {
      const frac = (i + 0.5) / MAX_RIVER_STONES;
      // Keep central abyss well (r < 1.32) clear; hug altar foot, mid bed, and ledge toes
      let r: number;
      if (i < 16) {
        // Collar of smooth cobbles nestled around the outer base of the tide-altar ring
        r = 1.34 + rand() * 0.24;
      } else if (i < 58) {
        // Main submerged river-bed shoals
        r = 1.52 + Math.sqrt(frac) * 1.18;
      } else {
        // Shallow shoreline pebbles tucked near tidal ledges & inner wall toe
        r = 2.42 + rand() * 0.44;
      }
      r = clamp(r, 1.33, 2.88);

      const theta = i * goldenAngle + (rand() - 0.5) * 0.42;
      const x = Math.cos(theta) * r;
      const z = Math.sin(theta) * r;
      const floorY = sampleBasinFloorY(x, z);

      // Size scales organically: larger river boulders near ledges, fine smooth cobbles deeper
      const sizeBase = i % 7 === 0 ? 0.145 + rand() * 0.085 : 0.068 + rand() * 0.078;
      const sx = sizeBase * (0.85 + rand() * 0.42);
      const sz = sizeBase * (0.82 + rand() * 0.38);
      // Natural flat water-worn height profile; bounded on deep floor so zero stone ever touches y = 0
      const maxSy = r < 1.75 ? 0.072 : 0.105;
      const sy = Math.min(maxSy, sizeBase * (0.42 + rand() * 0.22));

      // Ground cleanly into the floor, strictly preventing bottom vertices from dropping below y = 0.015
      const minSafeY = sy * 0.98 + 0.015;
      const maxSubmergedCenterY = WATER_SURFACE_Y - 0.045 - sy * 0.8;
      const rawY = Math.max(floorY + sy * 0.16, minSafeY);
      const y = Math.min(rawY, Math.max(minSafeY, maxSubmergedCenterY));

      dummy.position.set(x, y, z);
      dummy.rotation.set(
        (rand() - 0.5) * 0.26,
        rand() * Math.PI * 2,
        (rand() - 0.5) * 0.26,
      );
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      riverStones.setMatrixAt(i, dummy.matrix);

      // Pick palette tone and apply subtle Beer-Lambert depth darkening
      const hex = palette[Math.floor(rand() * palette.length)];
      stoneCol.setHex(hex);
      const depthFactor = 0.58 + 0.48 * clamp((y - 0.05) / 0.32, 0, 1);
      stoneCol.multiplyScalar(depthFactor * (0.88 + rand() * 0.22));
      riverStones.setColorAt(i, stoneCol);
    }

    riverStones.instanceMatrix.needsUpdate = true;
    if (riverStones.instanceColor) {
      riverStones.instanceColor.needsUpdate = true;
    }
  }
  riverStones.count = QUALITY_STONE_COUNTS[ctx.quality];
  group.add(riverStones);

  // =========================================================================
  // 8. LIFECYCLE: update(), setQuality(), dispose() — ZERO per-frame allocations
  // =========================================================================

  let disposed = false;

  const setQuality = (quality: QualityTier): void => {
    if (disposed) return;
    riverStones.count = QUALITY_STONE_COUNTS[quality];
    const castDetailShadows = quality !== 'balanced';
    pilasterInst.castShadow = castDetailShadows;
    tideAltarMesh.castShadow = castDetailShadows;
  };

  setQuality(ctx.quality);

  const update = (state: ElementUpdateState): void => {
    if (disposed) return;

    abyssUniforms.uTime.value = state.time;
    abyssUniforms.uIntensity.value = state.intensity;
    abyssUniforms.uSurge.value = state.surge;

    // Subtle tidal specular wet-sheen breathing on the mother-of-pearl inlay & wet bed
    const shimmer = 0.5 + 0.5 * Math.sin(state.time * 1.15);
    pearlInlayMat.envMapIntensity = 1.65 + 0.25 * shimmer + 0.35 * state.surge;
    wetBedMat.envMapIntensity = 1.38 + 0.16 * shimmer + 0.22 * state.surge;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    pilasterInst.dispose();
    weirSillInst.dispose();
    riverStones.dispose();

    for (let i = 0; i < geometries.length; i++) {
      geometries[i].dispose();
    }
    geometries.length = 0;

    for (let i = 0; i < materials.length; i++) {
      materials[i].dispose();
    }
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
