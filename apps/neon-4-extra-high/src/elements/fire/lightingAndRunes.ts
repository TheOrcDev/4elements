import * as THREE from 'three';
import { ELEMENT_COLORS, QUALITY_MULTIPLIERS } from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

// ---------------------------------------------------------------------------
// Spatial & Architectural Constants (Fire local space, pedestal r = 2.9..3.75)
// ---------------------------------------------------------------------------

// Aligns cleanly on caldera's dead-flat obsidian terrace (r = 3.08..3.49, y = 0.38)
const RUNE_RING_RADIUS = 3.35;
const RUNE_RING_TOP_Y = 0.394;
const RUNE_RING_INNER_R = 3.198;
const RUNE_RING_OUTER_R = 3.478;

// 4 symmetrical corner braziers (90° apart) rotated to 25°/115°/205°/295° so each
// sits dead-center between caldera horn-spires and frames the 145.5° hero camera breach.
const BRAZIER_PHASE_OFFSET = (25.0 * Math.PI) / 180.0; // 0.43633231 rad
const BRAZIER_ANGLES: readonly number[] = [
  BRAZIER_PHASE_OFFSET,
  BRAZIER_PHASE_OFFSET + Math.PI * 0.5,
  BRAZIER_PHASE_OFFSET + Math.PI,
  BRAZIER_PHASE_OFFSET + Math.PI * 1.5,
];

// Dynamic Firelight Rig constants (strict 1 shadow-casting light budget)
const PRIMARY_LIGHT_BASE_Y = 2.4;
const PRIMARY_LIGHT_BASE_INTENSITY = 12.5;
const PRIMARY_LIGHT_DISTANCE = 18.0;
const PRIMARY_LIGHT_DECAY = 1.85;

const MAGMA_LIGHT_BASE_Y = 0.85;
const MAGMA_LIGHT_BASE_INTENSITY = 6.0;
const MAGMA_LIGHT_DISTANCE = 10.0;
const MAGMA_LIGHT_DECAY = 1.85;

const CROWN_LIGHT_BASE_Y = 4.5;
const CROWN_LIGHT_BASE_INTENSITY = 3.8;
const CROWN_LIGHT_DISTANCE = 12.0;
const CROWN_LIGHT_DECAY = 1.85;

// ---------------------------------------------------------------------------
// Allocation-Free Organic Multi-Frequency Noise (Perlin-style 1D gradient)
// ---------------------------------------------------------------------------

function hash1D(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function gradNoise1D(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  const g0 = hash1D(i) * 2.0 - 1.0;
  const g1 = hash1D(i + 1.0) * 2.0 - 1.0;
  return g0 * f * (1.0 - u) + g1 * (f - 1.0) * u;
}

function organicFbm1D(x: number): number {
  return (
    gradNoise1D(x * 0.72) * 0.48 +
    gradNoise1D(x * 2.13 + 13.7) * 0.28 +
    gradNoise1D(x * 5.31 + 29.4) * 0.16 +
    gradNoise1D(x * 11.47 + 47.1) * 0.08
  );
}

function seededRandom(seed: number): number {
  const s = Math.sin(seed * 91.3458 + 47.193) * 47453.5453;
  return s - Math.floor(s);
}

// ---------------------------------------------------------------------------
// Procedural Geometry Builders (Clean normals, UV tiling, zero leak)
// ---------------------------------------------------------------------------

function scaleGeometryUVs(
  geometry: THREE.BufferGeometry,
  scaleU: number,
  scaleV: number,
): void {
  const uv = geometry.getAttribute('uv');
  if (!uv) return;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * scaleU, uv.getY(i) * scaleV);
  }
  uv.needsUpdate = true;
}

/**
 * Converts an indexed BufferGeometry into a crisp flat-faceted non-indexed
 * geometry without warning or double-disposing already non-indexed inputs.
 */
function toFacetedGeometry(src: THREE.BufferGeometry): THREE.BufferGeometry {
  if (src.index) {
    const faceted = src.toNonIndexed();
    src.dispose();
    faceted.computeVertexNormals();
    return faceted;
  }
  src.computeVertexNormals();
  return src;
}

interface NonIndexedPart {
  geometry: THREE.BufferGeometry;
  extraAttrs?: Record<
    string,
    number | ((vIdx: number, pos: THREE.Vector3) => number)
  >;
}

/**
 * Merges multiple geometries into a single non-indexed BufferGeometry
 * preserving position, normal, uv, and optional per-vertex scalar attributes.
 * Disposes source geometries immediately.
 */
function mergeNonIndexedParts(
  parts: readonly NonIndexedPart[],
  extraAttrNames: readonly string[] = [],
): THREE.BufferGeometry {
  const prepared: {
    geom: THREE.BufferGeometry;
    extra?: NonIndexedPart['extraAttrs'];
  }[] = [];

  let totalVertices = 0;
  for (let i = 0; i < parts.length; i++) {
    const src = parts[i].geometry;
    const nonIdx = src.index ? src.toNonIndexed() : src;
    if (!nonIdx.getAttribute('normal')) {
      nonIdx.computeVertexNormals();
    }
    const pos = nonIdx.getAttribute('position');
    totalVertices += pos.count;
    prepared.push({ geom: nonIdx, extra: parts[i].extraAttrs });
    if (nonIdx !== src) {
      src.dispose();
    }
  }

  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);
  const uvs = new Float32Array(totalVertices * 2);
  const extras: Record<string, Float32Array> = {};
  for (let a = 0; a < extraAttrNames.length; a++) {
    extras[extraAttrNames[a]] = new Float32Array(totalVertices);
  }

  const tmpPos = new THREE.Vector3();
  let offset = 0;

  for (let p = 0; p < prepared.length; p++) {
    const { geom, extra } = prepared[p];
    const posAttr = geom.getAttribute('position');
    const normAttr = geom.getAttribute('normal');
    const uvAttr = geom.getAttribute('uv');
    const count = posAttr.count;

    for (let i = 0; i < count; i++) {
      const idx = offset + i;
      const px = posAttr.getX(i);
      const py = posAttr.getY(i);
      const pz = posAttr.getZ(i);

      positions[idx * 3] = px;
      positions[idx * 3 + 1] = py;
      positions[idx * 3 + 2] = pz;

      normals[idx * 3] = normAttr.getX(i);
      normals[idx * 3 + 1] = normAttr.getY(i);
      normals[idx * 3 + 2] = normAttr.getZ(i);

      if (uvAttr) {
        uvs[idx * 2] = uvAttr.getX(i);
        uvs[idx * 2 + 1] = uvAttr.getY(i);
      }

      if (extraAttrNames.length > 0) {
        tmpPos.set(px, py, pz);
        for (let a = 0; a < extraAttrNames.length; a++) {
          const attrName = extraAttrNames[a];
          const source = extra?.[attrName];
          if (typeof source === 'function') {
            extras[attrName][idx] = source(i, tmpPos);
          } else if (typeof source === 'number') {
            extras[attrName][idx] = source;
          } else {
            extras[attrName][idx] = 0.0;
          }
        }
      }
    }

    offset += count;
    geom.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  for (let a = 0; a < extraAttrNames.length; a++) {
    const attrName = extraAttrNames[a];
    merged.setAttribute(
      attrName,
      new THREE.BufferAttribute(extras[attrName], 1),
    );
  }
  return merged;
}

/**
 * Sculpted beveled annular ring at r = 3.198..3.478, top face y = 0.392..0.396.
 * Side bevel skirts embed cleanly down to y = 0.362 so the ring seats flush
 * on the caldera's y = 0.38 obsidian terrace with zero floating or z-fighting.
 */
function createBeveledRunicBandGeometry(
  radialSegments = 192,
): THREE.BufferGeometry {
  // Profile: [radius, y, uvV, normalR, normalY]
  const profile: readonly [number, number, number, number, number][] = [
    [RUNE_RING_INNER_R - 0.012, 0.362, -0.18, -0.92, 0.39],
    [RUNE_RING_INNER_R + 0.004, 0.390, -0.02, -0.45, 0.89],
    [RUNE_RING_INNER_R + 0.012, 0.392, 0.0, -0.04, 0.999],
    [RUNE_RING_RADIUS, RUNE_RING_TOP_Y + 0.002, 0.5, 0.0, 1.0],
    [RUNE_RING_OUTER_R - 0.012, 0.392, 1.0, 0.04, 0.999],
    [RUNE_RING_OUTER_R - 0.004, 0.390, 1.02, 0.45, 0.89],
    [RUNE_RING_OUTER_R + 0.012, 0.362, 1.18, 0.92, 0.39],
  ];

  const ringCount = radialSegments + 1;
  const profCount = profile.length;
  const vertCount = ringCount * profCount;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  for (let i = 0; i <= radialSegments; i++) {
    const u = i / radialSegments;
    const angle = u * Math.PI * 2.0;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    for (let j = 0; j < profCount; j++) {
      const [r, y, v, nr, ny] = profile[j];
      const idx = i * profCount + j;

      positions[idx * 3] = cosA * r;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = sinA * r;

      normals[idx * 3] = cosA * nr;
      normals[idx * 3 + 1] = ny;
      normals[idx * 3 + 2] = sinA * nr;

      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  const indices: number[] = [];
  for (let i = 0; i < radialSegments; i++) {
    const rowA = i * profCount;
    const rowB = (i + 1) * profCount;
    for (let j = 0; j < profCount - 1; j++) {
      const a = rowA + j;
      const b = rowB + j;
      const c = rowB + j + 1;
      const d = rowA + j + 1;
      // Right-handed XZ (+Z x +X = +Y): upward/outward front-facing winding
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

/**
 * Twin chamfered forged-bronze inlay trim borders framing the runic channel,
 * seated inside r = 3.168..3.508 directly atop caldera's obsidian terrace,
 * complete with hammered perimeter stud rivets merged into one draw call.
 */
function createRunicBronzeTrimGeometry(): THREE.BufferGeometry {
  const parts: NonIndexedPart[] = [];
  const trimRadii: readonly number[] = [
    RUNE_RING_INNER_R - 0.012,
    RUNE_RING_OUTER_R + 0.012,
  ];

  const radialSegments = 144;
  for (let t = 0; t < trimRadii.length; t++) {
    const centerR = trimRadii[t];
    const hw = 0.018;
    const prof: readonly [number, number][] = [
      [centerR - hw * 1.12, 0.360],
      [centerR - hw, 0.397],
      [centerR - hw * 0.45, 0.410],
      [centerR + hw * 0.45, 0.410],
      [centerR + hw, 0.397],
      [centerR + hw * 1.12, 0.360],
    ];

    const ringCount = radialSegments + 1;
    const profCount = prof.length;
    const positions = new Float32Array(ringCount * profCount * 3);
    const uvs = new Float32Array(ringCount * profCount * 2);

    for (let i = 0; i <= radialSegments; i++) {
      const u = i / radialSegments;
      const angle = u * Math.PI * 2.0;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      for (let j = 0; j < profCount; j++) {
        const idx = i * profCount + j;
        positions[idx * 3] = cosA * prof[j][0];
        positions[idx * 3 + 1] = prof[j][1];
        positions[idx * 3 + 2] = sinA * prof[j][0];
        uvs[idx * 2] = u * 18.0;
        uvs[idx * 2 + 1] = j / (profCount - 1);
      }
    }

    const indices: number[] = [];
    for (let i = 0; i < radialSegments; i++) {
      const rowA = i * profCount;
      const rowB = (i + 1) * profCount;
      for (let j = 0; j < profCount - 1; j++) {
        const a = rowA + j;
        const b = rowB + j;
        const c = rowB + j + 1;
        const d = rowA + j + 1;
        indices.push(a, b, d);
        indices.push(b, c, d);
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    g.setIndex(indices);
    parts.push({ geometry: toFacetedGeometry(g) });
  }

  // Hammered bronze stud rivets arrayed around outer trim ring (avoiding braziers)
  const rivetCount = 32;
  const rivetRadius = RUNE_RING_OUTER_R + 0.012;
  for (let i = 0; i < rivetCount; i++) {
    const angle = (i / rivetCount) * Math.PI * 2.0;
    let nearBrazier = false;
    for (let b = 0; b < BRAZIER_ANGLES.length; b++) {
      const diff = Math.abs(
        Math.atan2(
          Math.sin(angle - BRAZIER_ANGLES[b]),
          Math.cos(angle - BRAZIER_ANGLES[b]),
        ),
      );
      if (diff < 0.16) {
        nearBrazier = true;
        break;
      }
    }
    if (nearBrazier) continue;

    const stud = new THREE.CylinderGeometry(0.010, 0.020, 0.016, 6, 1);
    stud.translate(
      Math.cos(angle) * rivetRadius,
      0.415,
      Math.sin(angle) * rivetRadius,
    );
    parts.push({ geometry: toFacetedGeometry(stud) });
  }

  return mergeNonIndexedParts(parts);
}

/**
 * Delicate additive floating halo strip just above the carved runes.
 */
function createRunicHaloGeometry(radialSegments = 128): THREE.BufferGeometry {
  const innerR = RUNE_RING_INNER_R - 0.075;
  const outerR = RUNE_RING_OUTER_R + 0.075;
  const y = 0.405;

  const vertCount = (radialSegments + 1) * 2;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  for (let i = 0; i <= radialSegments; i++) {
    const u = i / radialSegments;
    const angle = u * Math.PI * 2.0;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    const i0 = i * 2;
    const i1 = i0 + 1;

    positions[i0 * 3] = cosA * innerR;
    positions[i0 * 3 + 1] = y;
    positions[i0 * 3 + 2] = sinA * innerR;
    normals[i0 * 3 + 1] = 1.0;
    uvs[i0 * 2] = u;
    uvs[i0 * 2 + 1] = 0.0;

    positions[i1 * 3] = cosA * outerR;
    positions[i1 * 3 + 1] = y;
    positions[i1 * 3 + 2] = sinA * outerR;
    normals[i1 * 3 + 1] = 1.0;
    uvs[i1 * 2] = u;
    uvs[i1 * 2 + 1] = 1.0;
  }

  const indices: number[] = [];
  for (let i = 0; i < radialSegments; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    // Right-handed XZ: upward +Y front-facing winding
    indices.push(a, c, b);
    indices.push(c, d, b);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

/**
 * Stepped octagonal chiseled obsidian plinth for each corner brazier.
 * Extends cleanly down to y = 0 so it anchors solidly into both the Sanctum
 * floor and the caldera obsidian terrace (staying strictly inside r <= 3.74).
 */
function createObsidianPlinthGeometry(): THREE.BufferGeometry {
  const points: THREE.Vector2[] = [
    new THREE.Vector2(0.001, 0.0),
    new THREE.Vector2(0.330, 0.0),
    new THREE.Vector2(0.330, 0.085),
    new THREE.Vector2(0.302, 0.135),
    new THREE.Vector2(0.285, 0.375),
    new THREE.Vector2(0.312, 0.405),
    new THREE.Vector2(0.298, 0.462),
    new THREE.Vector2(0.240, 0.512),
    new THREE.Vector2(0.215, 0.538),
    new THREE.Vector2(0.001, 0.538),
  ];

  const lathe = new THREE.LatheGeometry(points, 8);
  const faceted = toFacetedGeometry(lathe);
  scaleGeometryUVs(faceted, 2.2, 1.8);
  return faceted;
}

/**
 * Ornate octagonal hammered-bronze fire bowl & fluted waisted pedestal collar,
 * including a recessed crucible interior so steep viewing angles stay solid.
 */
function createBronzeBowlGeometry(): THREE.BufferGeometry {
  const points: THREE.Vector2[] = [
    new THREE.Vector2(0.236, 0.484),
    new THREE.Vector2(0.230, 0.532),
    new THREE.Vector2(0.194, 0.554),
    new THREE.Vector2(0.150, 0.584),
    new THREE.Vector2(0.195, 0.614),
    new THREE.Vector2(0.195, 0.638),
    new THREE.Vector2(0.150, 0.664),
    new THREE.Vector2(0.234, 0.724),
    new THREE.Vector2(0.326, 0.842),
    new THREE.Vector2(0.354, 0.942),
    new THREE.Vector2(0.374, 0.982),
    new THREE.Vector2(0.362, 1.016),
    new THREE.Vector2(0.304, 1.016),
    new THREE.Vector2(0.286, 0.985),
    new THREE.Vector2(0.244, 0.870),
    new THREE.Vector2(0.156, 0.788),
    new THREE.Vector2(0.001, 0.784),
  ];

  const lathe = new THREE.LatheGeometry(points, 8);
  const faceted = toFacetedGeometry(lathe);
  scaleGeometryUVs(faceted, 3.0, 2.5);
  return faceted;
}

/**
 * Angular forged-bronze claw buttress gripping the brazier bowl & rising
 * into a volcanic-gothic corner horn finial. Shared across 16 instances.
 */
function createBronzeTalonGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0.235, 0.390);
  shape.lineTo(0.312, 0.372);
  shape.lineTo(0.328, 0.415);
  shape.lineTo(0.205, 0.612);
  shape.lineTo(0.382, 0.876);
  shape.lineTo(0.390, 1.038);
  shape.lineTo(0.332, 1.142);
  shape.lineTo(0.312, 1.034);
  shape.lineTo(0.318, 0.862);
  shape.lineTo(0.158, 0.612);
  shape.closePath();

  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.009,
    bevelSize: 0.008,
    bevelSegments: 1,
    curveSegments: 2,
  });
  extrude.translate(0, 0, -0.016);
  const faceted = toFacetedGeometry(extrude);
  scaleGeometryUVs(faceted, 2.5, 2.5);
  return faceted;
}

/**
 * Sculpted mound of jagged volcanic glowing coals nestled inside the bronze bowl.
 * Encodes `aEmberDepth` (0 = deep molten crevice, 1 = charred upper coal ridge).
 */
function createCoalBedGeometry(): THREE.BufferGeometry {
  const parts: NonIndexedPart[] = [];

  // Base convex glowing ember mound fitted snugly inside bowl inner lip (r = 0.29)
  const mound = new THREE.SphereGeometry(
    0.292,
    18,
    10,
    0,
    Math.PI * 2.0,
    0,
    Math.PI * 0.52,
  );
  const moundPos = mound.getAttribute('position');
  for (let i = 0; i < moundPos.count; i++) {
    const x = moundPos.getX(i);
    const y = moundPos.getY(i);
    const z = moundPos.getZ(i);
    const r = Math.hypot(x, z);
    const bump =
      Math.sin(x * 21.0 + z * 15.0) * 0.012 +
      Math.cos(z * 25.0 - x * 19.0) * 0.010;
    moundPos.setXYZ(i, x, y * 0.34 + 0.868 + bump * (1.0 - r * 1.5), z);
  }
  moundPos.needsUpdate = true;
  mound.computeVertexNormals();

  parts.push({
    geometry: mound,
    extraAttrs: {
      aEmberDepth: (_idx, pos) => {
        const r = Math.hypot(pos.x, pos.z);
        return THREE.MathUtils.clamp((pos.y - 0.878) * 3.8 + r * 0.6, 0.0, 0.65);
      },
    },
  });

  // Clustered irregular faceted angular coal nuggets
  const chunkCount = 13;
  for (let c = 0; c < chunkCount; c++) {
    const isCenter = c < 3;
    const radiusDist = isCenter
      ? 0.025 + seededRandom(c * 11.3) * 0.072
      : 0.098 + seededRandom(c * 17.9 + 3.1) * 0.132;
    const angle =
      (c / chunkCount) * Math.PI * 2.0 + seededRandom(c * 29.1) * 0.45;

    const size = isCenter
      ? 0.062 + seededRandom(c * 7.7) * 0.020
      : 0.044 + seededRandom(c * 13.3) * 0.022;

    const coal = new THREE.IcosahedronGeometry(size, 0);
    const posAttr = coal.getAttribute('position');
    for (let v = 0; v < posAttr.count; v++) {
      const vx = posAttr.getX(v);
      const vy = posAttr.getY(v);
      const vz = posAttr.getZ(v);
      const j = 0.78 + seededRandom(c * 101.0 + v * 7.3) * 0.44;
      posAttr.setXYZ(v, vx * j * 1.15, vy * j * 0.72, vz * j * 1.05);
    }
    posAttr.needsUpdate = true;
    coal.rotateX(seededRandom(c * 31.7) * Math.PI);
    coal.rotateY(seededRandom(c * 43.1) * Math.PI);
    coal.rotateZ(seededRandom(c * 59.3) * Math.PI);

    const cx = Math.cos(angle) * radiusDist;
    const cz = Math.sin(angle) * radiusDist;
    const cy = 0.950 - radiusDist * 0.24 + seededRandom(c * 19.7) * 0.022;
    coal.translate(cx, cy, cz);
    coal.computeVertexNormals();

    parts.push({
      geometry: coal,
      extraAttrs: {
        aEmberDepth: (_idx, pos) => {
          const topness = THREE.MathUtils.clamp(
            (pos.y - (cy - size * 0.45)) / (size * 1.25),
            0.0,
            1.0,
          );
          return 0.25 + topness * 0.75;
        },
      },
    });
  }

  return mergeNonIndexedParts(parts, ['aEmberDepth']);
}

/**
 * Multi-tongue volumetric 3D brazier flame cluster (1 primary spire + 2 side licks).
 * Uses closed teardrop shells rather than flat planes so flames read naturally from 360°.
 */
function createBrazierFlameGeometry(): THREE.BufferGeometry {
  interface TongueSpec {
    id: number;
    maxRadius: number;
    height: number;
    offsetX: number;
    offsetY: number;
    offsetZ: number;
    tiltX: number;
    tiltZ: number;
    radialSegs: number;
    heightSegs: number;
  }

  const specs: readonly TongueSpec[] = [
    {
      id: 0.0,
      maxRadius: 0.148,
      height: 0.64,
      offsetX: 0.0,
      offsetY: 0.0,
      offsetZ: 0.0,
      tiltX: 0.0,
      tiltZ: 0.0,
      radialSegs: 18,
      heightSegs: 16,
    },
    {
      id: 1.0,
      maxRadius: 0.094,
      height: 0.44,
      offsetX: 0.078,
      offsetY: -0.02,
      offsetZ: 0.052,
      tiltX: 0.12,
      tiltZ: -0.14,
      radialSegs: 14,
      heightSegs: 13,
    },
    {
      id: 2.0,
      maxRadius: 0.088,
      height: 0.40,
      offsetX: -0.075,
      offsetY: -0.02,
      offsetZ: -0.058,
      tiltX: -0.13,
      tiltZ: 0.12,
      radialSegs: 14,
      heightSegs: 13,
    },
  ];

  const parts: NonIndexedPart[] = [];

  for (let s = 0; s < specs.length; s++) {
    const spec = specs[s];
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= spec.heightSegs; i++) {
      const t = i / spec.heightSegs;
      const bulge = Math.sin(Math.pow(t, 0.62) * Math.PI);
      const taper = Math.pow(Math.max(1.0 - t, 0.0), 0.42);
      const r = Math.max(0.004, spec.maxRadius * bulge * taper);
      pts.push(new THREE.Vector2(r, t * spec.height));
    }

    const lathe = new THREE.LatheGeometry(pts, spec.radialSegs);
    if (spec.tiltX !== 0.0) lathe.rotateX(spec.tiltX);
    if (spec.tiltZ !== 0.0) lathe.rotateZ(spec.tiltZ);
    lathe.translate(spec.offsetX, spec.offsetY, spec.offsetZ);
    lathe.computeVertexNormals();

    const hDenom = Math.max(spec.height, 0.001);
    const baseY = spec.offsetY;
    const tongueId = spec.id;

    parts.push({
      geometry: lathe,
      extraAttrs: {
        aHeight: (_idx, pos) =>
          THREE.MathUtils.clamp((pos.y - baseY) / hDenom, 0.0, 1.0),
        aTongueId: tongueId,
      },
    });
  }

  return mergeNonIndexedParts(parts, ['aHeight', 'aTongueId']);
}

// ---------------------------------------------------------------------------
// Custom GLSL ES 1.00 Shaders (All helper symbols prefixed with `ignis`)
// ---------------------------------------------------------------------------

const RUNIC_RING_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vUv = uv;
  vLocalPos = position;
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vWorldNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const RUNIC_RING_FRAG = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uFlicker;
uniform float uQuality;
uniform vec3 uPointerLocal;
uniform float uPointerStrength;
uniform sampler2D uRuneNormal;

varying vec2 vUv;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

const float IGNIS_PI = 3.14159265;
const float IGNIS_TAU = 6.28318530;
const float IGNIS_RING_R = 3.35;
const float IGNIS_BRAZIER_OFFSET = 0.43633231;

float ignisSdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float denom = max(dot(ba, ba), 0.00001);
  float h = clamp(dot(pa, ba) / denom, 0.0, 1.0);
  return length(pa - ba * h);
}

float ignisSdDiamond(vec2 p, vec2 rad) {
  vec2 q = abs(p);
  return ignisSdSegment(q, vec2(rad.x, 0.0), vec2(0.0, rad.y));
}

// Six carved ancient geometric Ignis / alchemical fire glyphs in [-0.5, 0.5]^2
float ignisGlyphDist(vec2 p, float glyphId) {
  float d = 10.0;
  float g = floor(mod(glyphId, 6.0));
  vec2 symX = vec2(abs(p.x), p.y);

  if (g < 0.5) {
    // 0: Alchemical Fire Triangle + Inner Rising Spear
    d = min(d, ignisSdSegment(symX, vec2(0.0, 0.30), vec2(0.28, -0.24)));
    d = min(d, ignisSdSegment(symX, vec2(0.0, -0.24), vec2(0.28, -0.24)));
    d = min(d, ignisSdSegment(p, vec2(0.0, -0.24), vec2(0.0, 0.14)));
    d = min(d, ignisSdSegment(symX, vec2(0.0, -0.05), vec2(0.11, -0.05)));
  } else if (g < 1.5) {
    // 1: Twin Rising Flame Chevrons + Base Hearth Bar
    d = min(d, ignisSdSegment(symX, vec2(0.0, 0.14), vec2(0.28, -0.10)));
    d = min(d, ignisSdSegment(symX, vec2(0.0, 0.32), vec2(0.22, 0.10)));
    d = min(d, ignisSdSegment(symX, vec2(0.0, -0.26), vec2(0.26, -0.26)));
    d = min(d, length(p - vec2(0.0, -0.11)) - 0.026);
  } else if (g < 2.5) {
    // 2: Solar Diamond & Meridian Flame Spear
    d = min(d, ignisSdDiamond(p, vec2(0.28, 0.30)));
    d = min(d, ignisSdDiamond(p, vec2(0.12, 0.13)));
    d = min(d, ignisSdSegment(p, vec2(0.0, -0.34), vec2(0.0, 0.34)));
  } else if (g < 3.5) {
    // 3: Forked Ignis Trident
    d = min(d, ignisSdSegment(p, vec2(0.0, -0.32), vec2(0.0, 0.32)));
    d = min(d, ignisSdSegment(symX, vec2(0.0, -0.14), vec2(0.24, 0.04)));
    d = min(d, ignisSdSegment(symX, vec2(0.24, 0.04), vec2(0.26, 0.28)));
    d = min(d, ignisSdSegment(symX, vec2(0.0, 0.32), vec2(0.09, 0.20)));
  } else if (g < 4.5) {
    // 4: Volcanic Crucible Hourglass
    vec2 symXY = abs(p);
    d = min(d, ignisSdSegment(symXY, vec2(0.0, 0.0), vec2(0.26, 0.28)));
    d = min(d, ignisSdSegment(symXY, vec2(0.0, 0.28), vec2(0.26, 0.28)));
    d = min(d, ignisSdSegment(symX, vec2(0.18, 0.0), vec2(0.30, 0.0)));
  } else {
    // 5: Crowned Solar-Gate Sigil
    d = min(d, ignisSdSegment(symX, vec2(0.24, -0.28), vec2(0.24, 0.11)));
    d = min(d, ignisSdSegment(symX, vec2(0.24, 0.11), vec2(0.0, 0.30)));
    d = min(d, ignisSdSegment(symX, vec2(0.0, 0.02), vec2(0.24, 0.02)));
    d = min(d, ignisSdSegment(p, vec2(0.0, -0.28), vec2(0.0, 0.18)));
  }

  return d;
}

void main() {
  float radialT = vUv.y;
  float topMask = smoothstep(-0.02, 0.03, radialT) * (1.0 - smoothstep(0.97, 1.02, radialT));

  // Angle wrapped cleanly into [0, 2*PI]
  float angle = atan(vLocalPos.z, vLocalPos.x);
  if (angle < 0.0) {
    angle += IGNIS_TAU;
  }

  // Fold into 4 symmetrical quadrants anchored directly on the 4 corner braziers
  float shifted = mod(angle - IGNIS_BRAZIER_OFFSET + IGNIS_TAU, IGNIS_TAU);
  float quadIndex = floor(shifted / (IGNIS_PI * 0.5));
  float inQuad = mod(shifted, IGNIS_PI * 0.5);
  float distFromBrazierAngle = min(inQuad, IGNIS_PI * 0.5 - inQuad);

  // Framing molten-gold filigree border tracks along inner & outer ring edges
  float borderDist = min(abs(radialT - 0.105), abs(radialT - 0.895));
  float outerSubLine = min(abs(radialT - 0.050), abs(radialT - 0.950));

  float runeDist = 1.0;

  // Medallion seal zone surrounding each corner brazier plinth (+/- 0.185 rad)
  float medallionHalfArc = 0.185;
  if (distFromBrazierAngle < medallionHalfArc) {
    float nearestIdx = floor((shifted + IGNIS_PI * 0.25) / (IGNIS_PI * 0.5));
    float nearestBrazierAngle = IGNIS_BRAZIER_OFFSET + nearestIdx * (IGNIS_PI * 0.5);
    vec2 brazierCenter = vec2(cos(nearestBrazierAngle), sin(nearestBrazierAngle)) * IGNIS_RING_R;
    vec2 rel = vLocalPos.xz - brazierCenter;
    float rMed = length(rel);
    float outerSeal = abs(rMed - 0.455);
    float innerSeal = abs(rMed - 0.375);
    float spokeAngle = atan(rel.y, rel.x);
    float spokeSector = IGNIS_TAU / 8.0;
    float spokeFold = abs(fract(spokeAngle / spokeSector + 0.5) - 0.5) * spokeSector * max(rMed, 0.05);
    float spokeMask = step(0.35, rMed) * step(rMed, 0.52);
    float spokes = mix(1.0, spokeFold, spokeMask);
    runeDist = min(outerSeal, min(innerSeal * 1.12, spokes));
  } else {
    // 7 crisp Ignis glyph cells per quadrant between braziers (28 glyphs total)
    float span = IGNIS_PI * 0.5 - medallionHalfArc * 2.0;
    float tArc = clamp((inQuad - medallionHalfArc) / max(span, 0.001), 0.0, 0.9999);
    float cellsPerQuad = 7.0;
    float cellF = tArc * cellsPerQuad;
    float cellLocal = fract(cellF) - 0.5;
    float cellIdx = floor(cellF) + quadIndex * cellsPerQuad;

    // Aspect-balanced coordinates inside each glyph cell
    vec2 glyphUv = vec2(cellLocal * 1.24, (radialT - 0.5) * 1.30);
    float gDist = ignisGlyphDist(glyphUv, cellIdx);

    // Delicate vertical cell divider tick + keystone diamond between glyphs
    float dividerX = abs(abs(cellLocal) - 0.5);
    float dividerBar = max(dividerX, abs(radialT - 0.5) - 0.24);
    vec2 dotP = vec2(abs(cellLocal) - 0.5, radialT - 0.5);
    float dividerDiamond = ignisSdDiamond(dotP, vec2(0.055, 0.075));

    runeDist = min(gDist, min(dividerBar + 0.014, dividerDiamond + 0.006));
  }

  float filigreeDist = min(borderDist * 0.92, outerSubLine * 1.35);
  float carvedDist = min(runeDist, filigreeDist);

  // Subtle carved stone relief from procedural runeNormal texture
  vec2 stoneUv = vec2(vUv.x * 26.0, clamp(radialT, 0.0, 1.0) * 1.25);
  vec3 texNormal = texture2D(uRuneNormal, stoneUv).xyz * 2.0 - 1.0;

  // Breathing harmonic energy waves synced with inferno flicker
  float waveA = 0.5 + 0.5 * sin(angle * 4.0 - uTime * 1.55);
  float waveB = 0.5 + 0.5 * sin(angle * 12.0 + uTime * 2.35);
  float moltenFlow = fbm2(vec2(angle * 9.0 - uTime * 0.32, radialT * 5.5 + uTime * 0.22));
  float surgePulse = uSurge * (0.65 + 0.35 * sin(angle * 8.0 - uTime * 6.5));

  // Pointer proximity resonance in local Fire space
  float pointerDist = length(vLocalPos.xz - uPointerLocal.xz);
  float pointerBoost = uPointerStrength * (1.0 - smoothstep(0.35, 2.75, pointerDist));

  float intensityScale = clamp(uIntensity, 0.0, 2.0);
  float breath = (0.72 + 0.20 * waveA + 0.08 * waveB) * uFlicker;

  // Carved glyph glow core & soft molten subsurface bleed onto nearby obsidian
  float strokeWidth = 0.038;
  float glyphCore = (1.0 - smoothstep(strokeWidth * 0.42, strokeWidth * 1.14, runeDist)) * topMask;
  float borderCore = (1.0 - smoothstep(0.012, 0.028, filigreeDist)) * topMask;
  float inlayMask = clamp(max(glyphCore, borderCore * 0.72), 0.0, 1.0);

  float grooveBleed = exp(-max(carvedDist, 0.0) * 16.5) * topMask * 0.42;

  // Dark carved volcanic obsidian & patinated bronze base material
  float grain = snoise2(vec2(angle * 28.0, radialT * 14.0)) * 0.5 + 0.5;
  vec3 obsidianBase = mix(vec3(0.024, 0.019, 0.021), vec3(0.048, 0.036, 0.032), grain);

  // Subtle specular bounce from the central firelight at (0, 2.4, 0)
  vec3 toFire = normalize(vec3(0.0, 2.4, 0.0) - vLocalPos);
  vec3 N = normalize(vWorldNormal + vec3(texNormal.x * 0.14, 0.0, texNormal.y * 0.14));
  vec3 V = normalize(cameraPosition - vWorldPos + vec3(0.0, 0.0001, 0.0));
  vec3 H = normalize(toFire + V + vec3(0.0, 0.0001, 0.0));

  float ndotl = max(dot(N, toFire), 0.0);
  float spec = pow(max(dot(N, H), 0.0001), 28.0) * 0.26;
  float fresnel = fresnelSchlick(max(dot(N, V), 0.0), 0.04);

  vec3 fireBounceColor = vec3(1.0, 0.46, 0.14);
  vec3 litStone =
    obsidianBase * (0.45 + ndotl * 1.35 * (0.65 + 0.35 * intensityScale) * uFlicker) +
    fireBounceColor * (spec + fresnel * 0.12) * (0.4 + 0.6 * intensityScale) * uFlicker;

  litStone *= mix(0.68, 1.0, topMask);

  // Molten gold / blackbody glow inside carved runes (blackbodyColor already returns HDR 1.3..2.15)
  float heat = clamp(
    0.50 +
    moltenFlow * 0.22 +
    waveA * 0.12 +
    surgePulse * 0.22 +
    pointerBoost * 0.24 +
    (uFlicker - 1.0) * 0.18,
    0.12,
    0.88
  );

  vec3 bbColor = blackbodyColor(heat);
  vec3 moltenGold = mix(bbColor, vec3(1.65, 1.08, 0.28), 0.24);

  float qualityShimmer = 1.0 + (uQuality - 1.0) * 0.06 * waveB;
  float gain =
    (0.76 + 0.28 * breath + surgePulse * 0.26 + pointerBoost * 0.24) *
    (0.18 + 0.82 * intensityScale) *
    qualityShimmer;

  vec3 runeEmission = min(moltenGold * inlayMask * min(gain, 1.15), vec3(1.65, 1.08, 0.36));
  vec3 bleedEmission = vec3(1.0, 0.36, 0.06) * grooveBleed * (0.25 + 0.75 * intensityScale) * breath * 0.42;

  // Chiseled groove edge darkening outside the glowing molten inlay
  float grooveEdgeAo = 1.0 - smoothstep(strokeWidth * 0.9, strokeWidth * 2.2, carvedDist) * 0.35 * (1.0 - inlayMask);
  vec3 finalColor = litStone * grooveEdgeAo + runeEmission + bleedEmission;

  gl_FragColor = vec4(finalColor, 1.0);
}
`;

const RUNIC_HALO_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vLocalPos;

void main() {
  vUv = uv;
  vLocalPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const RUNIC_HALO_FRAG = /* glsl */ `
uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uFlicker;
uniform vec3 uPointerLocal;
uniform float uPointerStrength;

varying vec2 vUv;
varying vec3 vLocalPos;

const float IGNIS_HALO_PI = 3.14159265;
const float IGNIS_HALO_TAU = 6.28318530;

void main() {
  float radialBell = sin(clamp(vUv.y, 0.0, 1.0) * IGNIS_HALO_PI);
  float softProfile = pow(max(radialBell, 0.0001), 2.4);

  float angle = atan(vLocalPos.z, vLocalPos.x);
  if (angle < 0.0) {
    angle += IGNIS_HALO_TAU;
  }

  float wave = 0.68 + 0.32 * sin(angle * 4.0 - uTime * 1.55);
  float shimmer = 0.86 + 0.14 * sin(angle * 16.0 + uTime * 3.2);

  float pDist = length(vLocalPos.xz - uPointerLocal.xz);
  float pBoost = uPointerStrength * (1.0 - smoothstep(0.3, 2.5, pDist));

  float intensityScale = clamp(uIntensity, 0.0, 2.0);
  float strength = softProfile * wave * shimmer * uFlicker * (0.14 + 0.13 * uSurge + 0.18 * pBoost) * intensityScale;

  vec3 col = mix(vec3(1.0, 0.38, 0.06), vec3(1.0, 0.78, 0.28), clamp(wave * 0.55 + uSurge * 0.4 + pBoost * 0.5, 0.0, 1.0));
  gl_FragColor = vec4(col * strength * 0.82, 1.0);
}
`;

const COAL_BED_VERT = /* glsl */ `
attribute float aEmberDepth;

varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vEmberDepth;
varying float vBrazierPhase;

void main() {
  vLocalPos = position;
  vEmberDepth = aEmberDepth;

  // Constant per-brazier phase from model origin prevents any spatial seam across coals
  vec3 brazierOrigin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vBrazierPhase = dot(brazierOrigin.xz, vec2(1.73, 2.91));

  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vWorldNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const COAL_BED_FRAG = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uFlicker;

varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vEmberDepth;
varying float vBrazierPhase;

void main() {
  float pulse = 0.80 + 0.20 * sin(uTime * 2.25 + vBrazierPhase) * uFlicker;

  vec2 vor = voronoi2(vLocalPos.xz * 11.0 + vec2(vBrazierPhase * 0.25));
  float crackEdge = 1.0 - smoothstep(0.02, 0.24, vor.y - vor.x);
  float coalNoise = fbm3(vLocalPos * 6.8 + vec3(0.0, uTime * 0.16, vBrazierPhase));

  // Deep crevices & Voronoi fractures burn incandescent; upper coal crests stay charred
  float creviceHeat = clamp(
    (1.0 - vEmberDepth) * 0.92 +
    crackEdge * 0.52 +
    coalNoise * 0.22,
    0.0,
    1.0
  );

  float intensityScale = clamp(uIntensity, 0.0, 2.0);
  float emberMask = smoothstep(0.28, 0.78, creviceHeat);

  vec3 N = normalize(vWorldNormal + vec3(0.0, 0.0001, 0.0));
  vec3 V = normalize(cameraPosition - vWorldPos + vec3(0.0, 0.0001, 0.0));
  float rim = fresnelSchlick(max(dot(N, V), 0.0), 0.05);

  vec3 charredCoal = mix(vec3(0.032, 0.020, 0.022), vec3(0.095, 0.045, 0.032), rim);
  float temp = clamp(0.36 + creviceHeat * 0.44 + uSurge * 0.18, 0.08, 0.88);
  vec3 emberGlow = blackbodyColor(temp);

  float gain = (0.78 + 0.26 * pulse + uSurge * 0.28) * (0.16 + 0.84 * intensityScale);
  vec3 color = mix(charredCoal, emberGlow * min(gain, 1.32), emberMask);

  // Subtle warm coal bounce across charred top facets
  color += vec3(0.85, 0.24, 0.04) * (1.0 - emberMask) * 0.18 * pulse * intensityScale;

  gl_FragColor = vec4(color, 1.0);
}
`;

const BRAZIER_FLAME_VERT = /* glsl */ `
${GLSL_NOISE_COMMON}

attribute float aHeight;
attribute float aTongueId;

uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uFlicker;
uniform vec3 uPointerWorld;
uniform float uPointerStrength;

varying float vHeight;
varying float vTongueId;
varying float vPhase;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vHeight = aHeight;
  vTongueId = aTongueId;

  // Per-brazier origin in world space gives independent organic motion with 1 shared material
  vec3 brazierWorldOrigin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float phase = dot(brazierWorldOrigin.xz, vec2(1.37, 2.19)) + aTongueId * 2.094;
  vPhase = phase;

  float intensityScale = clamp(uIntensity, 0.0, 2.0);
  float heightScale = (0.42 + 0.58 * intensityScale) * (1.0 + uSurge * 0.46) * (0.90 + 0.14 * uFlicker);

  vec3 pos = position;
  pos.y *= heightScale;

  // Upward-scrolling 3D simplex turbulence curling & licking upper flame tips
  float swayMask = pow(max(aHeight, 0.001), 1.32);
  vec3 noiseCoord = vec3(
    pos.x * 3.8 + phase,
    pos.y * 2.6 - uTime * 3.4,
    pos.z * 3.8 - phase * 0.5
  );
  float nx = snoise3(noiseCoord);
  float nz = snoise3(noiseCoord + vec3(19.3, 7.1, 13.7));
  float radialPulse = snoise3(noiseCoord * 1.4 + vec3(5.2, 11.4, 3.8));

  float flutterAmp = (0.105 + uSurge * 0.055) * swayMask;
  pos.x += nx * flutterAmp;
  pos.z += nz * flutterAmp;
  pos.xz *= 1.0 + radialPulse * 0.15 * (0.35 + 0.65 * aHeight);

  vLocalPos = pos;
  vec4 worldPosition = modelMatrix * vec4(pos, 1.0);

  // Coordinate-exact world-space thermal breeze lean away from approaching pointer
  vec2 toPointerWorld = uPointerWorld.xz - brazierWorldOrigin.xz;
  float pDist = length(toPointerWorld);
  if (uPointerStrength > 0.001 && pDist < 3.2) {
    vec2 awayDir = -toPointerWorld / max(pDist, 0.05);
    float lean = (1.0 - smoothstep(0.2, 3.2, pDist)) * uPointerStrength * 0.16 * swayMask;
    worldPosition.x += awayDir.x * lean;
    worldPosition.z += awayDir.y * lean;
  }

  vWorldPos = worldPosition.xyz;
  vWorldNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz);

  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const BRAZIER_FLAME_FRAG = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uFlicker;

varying float vHeight;
varying float vTongueId;
varying float vPhase;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  float intensityScale = clamp(uIntensity, 0.0, 2.0);
  if (intensityScale < 0.01) {
    discard;
  }

  // Upward-scrolling 3D FBM flame erosion
  vec3 p = vec3(
    vLocalPos.x * 5.2 + vPhase * 0.3,
    vLocalPos.y * 3.2 - uTime * 4.2,
    vLocalPos.z * 5.2 - vPhase * 0.2
  );
  float turb = fbm3(p);

  // Smooth volumetric Fresnel edge softening so shells read as translucent fire from 360°
  vec3 N = normalize(vWorldNormal + vec3(0.0, 0.0001, 0.0));
  vec3 V = normalize(cameraPosition - vWorldPos + vec3(0.0, 0.0001, 0.0));
  float ndotv = abs(dot(N, V));
  float softEdge = pow(max(ndotv, 0.0001), 0.78);

  // Base anchor fade-in & jagged turbulent tip erosion
  float baseFade = smoothstep(0.0, 0.14, vHeight);
  float tipThreshold = 1.0 - vHeight * 1.05 + turb * 0.44;
  float flameMask = smoothstep(0.06, 0.48, tipThreshold) * baseFade * softEdge;

  if (flameMask < 0.01) {
    discard;
  }

  // Blackbody thermal gradient tuned for rich molten orange-gold without ACES whiteout
  float faceWeight = gl_FrontFacing ? 1.0 : 0.35;
  float heat = clamp(
    (1.0 - vHeight * 0.78) * 0.72 +
    turb * 0.22 +
    (1.0 - vTongueId * 0.08) * 0.06 +
    uSurge * 0.10,
    0.12,
    0.80
  );

  vec3 flameCol = blackbodyColor(heat);
  float gain = (0.52 + 0.18 * uFlicker + uSurge * 0.22) * (0.25 + 0.75 * intensityScale);
  vec3 outColor = flameCol * flameMask * faceWeight * min(gain, 0.95);

  gl_FragColor = vec4(min(outColor, vec3(1.35)), 1.0);
}
`;

// ---------------------------------------------------------------------------
// Module Factory
// ---------------------------------------------------------------------------

export function createFireLightingAndRunes(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'fire-lighting-and-runes';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  let currentQuality: QualityTier = ctx.quality;
  let disposed = false;

  // -------------------------------------------------------------------------
  // 1. Shared PBR Materials for Obsidian Plinths & Hammered Bronze Forgings
  // -------------------------------------------------------------------------

  const obsidianMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1d191c,
      map: ctx.textures.rockAlbedo,
      bumpMap: ctx.textures.rockBump,
      bumpScale: 0.032,
      roughnessMap: ctx.textures.rockRoughness,
      roughness: 0.74,
      metalness: 0.20,
      emissive: new THREE.Color(0x220a02),
      emissiveIntensity: 0.12,
    }),
  );

  const hammeredBronzeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x6f4d2e,
      bumpMap: ctx.textures.rockBump,
      bumpScale: 0.015,
      roughnessMap: ctx.textures.rockRoughness,
      roughness: 0.34,
      metalness: 0.86,
      emissive: new THREE.Color(0x3d1504),
      emissiveIntensity: 0.22,
    }),
  );

  // -------------------------------------------------------------------------
  // 2. Carved Ignis Runic Ring Assembly (r = 3.35, y = 0.39)
  // -------------------------------------------------------------------------

  const pointerLocalUniform = new THREE.Vector3(0, -100, 0);
  const pointerWorldUniform = new THREE.Vector3(0, -100, 0);

  const runicBandGeom = trackGeom(createBeveledRunicBandGeometry(192));
  const runicBandMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: RUNIC_RING_VERT,
      fragmentShader: RUNIC_RING_FRAG,
      uniforms: {
        uTime: { value: 0.0 },
        uIntensity: { value: 1.0 },
        uSurge: { value: 0.0 },
        uFlicker: { value: 1.0 },
        uQuality: { value: QUALITY_MULTIPLIERS[ctx.quality] },
        uPointerLocal: { value: pointerLocalUniform },
        uPointerStrength: { value: 0.0 },
        uRuneNormal: { value: ctx.textures.runeNormal },
      },
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );

  const runicBandMesh = new THREE.Mesh(runicBandGeom, runicBandMat);
  runicBandMesh.name = 'fire-ignis-runic-band';
  runicBandMesh.receiveShadow = true;
  runicBandMesh.renderOrder = 1;
  group.add(runicBandMesh);

  const bronzeTrimGeom = trackGeom(createRunicBronzeTrimGeometry());
  const bronzeTrimMesh = new THREE.Mesh(bronzeTrimGeom, hammeredBronzeMat);
  bronzeTrimMesh.name = 'fire-ignis-runic-trim';
  bronzeTrimMesh.castShadow = false;
  bronzeTrimMesh.receiveShadow = true;
  bronzeTrimMesh.renderOrder = 0;
  group.add(bronzeTrimMesh);

  const runicHaloGeom = trackGeom(createRunicHaloGeometry(128));
  const runicHaloMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: RUNIC_HALO_VERT,
      fragmentShader: RUNIC_HALO_FRAG,
      uniforms: {
        uTime: { value: 0.0 },
        uIntensity: { value: 1.0 },
        uSurge: { value: 0.0 },
        uFlicker: { value: 1.0 },
        uPointerLocal: { value: pointerLocalUniform },
        uPointerStrength: { value: 0.0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }),
  );

  const runicHaloMesh = new THREE.Mesh(runicHaloGeom, runicHaloMat);
  runicHaloMesh.name = 'fire-ignis-runic-halo';
  runicHaloMesh.renderOrder = 2;
  group.add(runicHaloMesh);

  // -------------------------------------------------------------------------
  // 3. Four Sculpted Obsidian & Hammered-Bronze Corner Braziers (r = 3.35)
  // -------------------------------------------------------------------------

  const plinthGeom = trackGeom(createObsidianPlinthGeometry());
  const bowlGeom = trackGeom(createBronzeBowlGeometry());
  const talonGeom = trackGeom(createBronzeTalonGeometry());
  const coalBedGeom = trackGeom(createCoalBedGeometry());
  const brazierFlameGeom = trackGeom(createBrazierFlameGeometry());

  const coalBedMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: COAL_BED_VERT,
      fragmentShader: COAL_BED_FRAG,
      uniforms: {
        uTime: { value: 0.0 },
        uIntensity: { value: 1.0 },
        uSurge: { value: 0.0 },
        uFlicker: { value: 1.0 },
      },
    }),
  );

  const brazierFlameMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: BRAZIER_FLAME_VERT,
      fragmentShader: BRAZIER_FLAME_FRAG,
      uniforms: {
        uTime: { value: 0.0 },
        uIntensity: { value: 1.0 },
        uSurge: { value: 0.0 },
        uFlicker: { value: 1.0 },
        uPointerWorld: { value: pointerWorldUniform },
        uPointerStrength: { value: 0.0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }),
  );

  const brazierAuraSprites: THREE.Sprite[] = [];
  const brazierAuraMats: THREE.SpriteMaterial[] = [];

  // Single InstancedMesh for all 16 hammered-bronze talon buttresses (4 per brazier)
  const talonInstanced = new THREE.InstancedMesh(
    talonGeom,
    hammeredBronzeMat,
    BRAZIER_ANGLES.length * 4,
  );
  talonInstanced.name = 'fire-brazier-talons';
  talonInstanced.castShadow = true;
  talonInstanced.receiveShadow = true;
  talonInstanced.renderOrder = 0;

  const initMatrix = new THREE.Matrix4();
  const initQuat = new THREE.Quaternion();
  const initPos = new THREE.Vector3();
  const initScale = new THREE.Vector3(1, 1, 1);
  const yAxis = new THREE.Vector3(0, 1, 0);

  let talonIndex = 0;

  for (let b = 0; b < BRAZIER_ANGLES.length; b++) {
    const angle = BRAZIER_ANGLES[b];
    const bx = Math.cos(angle) * RUNE_RING_RADIUS;
    const bz = Math.sin(angle) * RUNE_RING_RADIUS;

    const brazierGroup = new THREE.Group();
    brazierGroup.name = `fire-corner-brazier-${b}`;
    brazierGroup.position.set(bx, 0.0, bz);
    brazierGroup.rotation.y = -angle;

    const plinthMesh = new THREE.Mesh(plinthGeom, obsidianMat);
    plinthMesh.castShadow = true;
    plinthMesh.receiveShadow = true;
    plinthMesh.renderOrder = 0;
    brazierGroup.add(plinthMesh);

    const bowlMesh = new THREE.Mesh(bowlGeom, hammeredBronzeMat);
    bowlMesh.castShadow = true;
    bowlMesh.receiveShadow = true;
    bowlMesh.renderOrder = 0;
    brazierGroup.add(bowlMesh);

    const coalMesh = new THREE.Mesh(coalBedGeom, coalBedMat);
    coalMesh.castShadow = false;
    coalMesh.receiveShadow = false;
    coalMesh.renderOrder = 0;
    brazierGroup.add(coalMesh);

    const flameMesh = new THREE.Mesh(brazierFlameGeom, brazierFlameMat);
    flameMesh.position.set(0.0, 0.925, 0.0);
    flameMesh.renderOrder = 3;
    brazierGroup.add(flameMesh);

    // Warm soft volumetric ember glow hovering cleanly inside the forged bowl
    const auraMat = trackMat(
      new THREE.SpriteMaterial({
        map: ctx.textures.softGlow,
        color: new THREE.Color(ELEMENT_COLORS.fire.primary),
        transparent: true,
        opacity: 0.40,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    brazierAuraMats.push(auraMat);

    const auraSprite = new THREE.Sprite(auraMat);
    auraSprite.position.set(0.0, 1.10, 0.0);
    auraSprite.scale.set(0.88, 0.95, 1.0);
    auraSprite.renderOrder = 2;
    brazierAuraSprites.push(auraSprite);
    brazierGroup.add(auraSprite);

    group.add(brazierGroup);

    // Populate the 4 forged corner talons squarely along the bowl's octagonal ridges
    for (let k = 0; k < 4; k++) {
      const talonRot = -angle + k * (Math.PI * 0.5);
      initPos.set(bx, 0.0, bz);
      initQuat.setFromAxisAngle(yAxis, talonRot);
      initMatrix.compose(initPos, initQuat, initScale);
      talonInstanced.setMatrixAt(talonIndex, initMatrix);
      talonIndex++;
    }
  }

  talonInstanced.instanceMatrix.needsUpdate = true;
  group.add(talonInstanced);

  // -------------------------------------------------------------------------
  // 4. Dynamic Organic Firelight Rig (STRICT SHADOW BUDGET: 1 shadow light)
  // -------------------------------------------------------------------------

  const primaryLight = new THREE.PointLight(
    0xff7b24,
    PRIMARY_LIGHT_BASE_INTENSITY,
    PRIMARY_LIGHT_DISTANCE,
    PRIMARY_LIGHT_DECAY,
  );
  primaryLight.name = 'fire-primary-shadow-light';
  primaryLight.position.set(0.0, PRIMARY_LIGHT_BASE_Y, 0.0);
  primaryLight.castShadow = true;
  primaryLight.shadow.mapSize.set(512, 512);
  primaryLight.shadow.bias = -0.002;
  primaryLight.shadow.normalBias = 0.025;
  primaryLight.shadow.camera.near = 0.35;
  primaryLight.shadow.camera.far = PRIMARY_LIGHT_DISTANCE;
  group.add(primaryLight);

  const magmaLight = new THREE.PointLight(
    0xff3b08,
    MAGMA_LIGHT_BASE_INTENSITY,
    MAGMA_LIGHT_DISTANCE,
    MAGMA_LIGHT_DECAY,
  );
  magmaLight.name = 'fire-magma-underglow-light';
  magmaLight.position.set(0.0, MAGMA_LIGHT_BASE_Y, 0.0);
  magmaLight.castShadow = false;
  group.add(magmaLight);

  const crownLight = new THREE.PointLight(
    0xffd27d,
    CROWN_LIGHT_BASE_INTENSITY,
    CROWN_LIGHT_DISTANCE,
    CROWN_LIGHT_DECAY,
  );
  crownLight.name = 'fire-golden-crown-light';
  crownLight.position.set(0.0, CROWN_LIGHT_BASE_Y, 0.0);
  crownLight.castShadow = false;
  group.add(crownLight);

  // -------------------------------------------------------------------------
  // Pre-Allocated Scratch Objects (Zero Per-Frame Allocations)
  // -------------------------------------------------------------------------

  const primaryColLow = new THREE.Color(0xff5a12);
  const primaryColBase = new THREE.Color(0xff7b24);
  const primaryColHot = new THREE.Color(0xffad52);

  const magmaColLow = new THREE.Color(0xeb2804);
  const magmaColHot = new THREE.Color(0xff5c18);

  const crownColLow = new THREE.Color(0xffbd5c);
  const crownColHot = new THREE.Color(0xfff0be);

  const auraColWarm = new THREE.Color(0xff6414);
  const auraColHot = new THREE.Color(0xffbd52);

  const localPointerScratch = new THREE.Vector3();

  // -------------------------------------------------------------------------
  // Lifecycle Methods
  // -------------------------------------------------------------------------

  function setQuality(quality: QualityTier): void {
    if (disposed) return;
    currentQuality = quality;
    runicBandMat.uniforms.uQuality.value = QUALITY_MULTIPLIERS[quality];
    // Strict shadow budget: single primary shadow map stays fixed at 512x512
    runicHaloMesh.visible = true;
  }

  function update(state: ElementUpdateState): void {
    if (disposed) return;

    if (state.quality !== currentQuality) {
      setQuality(state.quality);
    }

    const t = state.time;
    const intensity = Math.max(0.0, state.intensity);
    const surge = Math.max(0.0, state.surge);

    // Convert pointer coordinates without per-frame allocations
    let pointerStrength = 0.0;
    if (state.pointer.active && state.pointer.strength > 0.001) {
      pointerWorldUniform.copy(state.pointer.worldPos);
      localPointerScratch.copy(state.pointer.worldPos);
      group.worldToLocal(localPointerScratch);
      pointerLocalUniform.copy(localPointerScratch);
      pointerStrength = THREE.MathUtils.clamp(state.pointer.strength, 0.0, 1.5);
    } else {
      pointerWorldUniform.set(0.0, -100.0, 0.0);
      pointerLocalUniform.set(0.0, -100.0, 0.0);
    }

    // Multi-frequency Perlin-style organic firelight flicker
    const primaryNoise = organicFbm1D(t * 1.15);
    const flareRaw = Math.max(0.0, gradNoise1D(t * 1.65 + 71.3) * 2.0);
    const flarePeak = flareRaw * flareRaw * flareRaw * 0.24;
    const primaryFlicker = 0.96 + primaryNoise * 0.42 + flarePeak;

    const magmaNoise = organicFbm1D(t * 0.78 + 41.7);
    const magmaFlicker = 0.95 + magmaNoise * 0.30 + flarePeak * 0.35;

    const crownNoise = organicFbm1D(t * 1.48 + 93.2);
    const crownFlicker = 0.94 + crownNoise * 0.48 + flarePeak * 1.15;

    // 1. Primary shadow-casting firelight: intensity, living position jitter & color warmth
    const jitterScale =
      (0.85 + surge * 0.55) * Math.min(1.25, 0.35 + intensity * 0.65);
    let px = organicFbm1D(t * 1.32 + 11.1) * 0.18 * jitterScale;
    const py =
      PRIMARY_LIGHT_BASE_Y +
      Math.min(0.45, surge * 0.36) +
      organicFbm1D(t * 1.68 + 23.7) * 0.22 * jitterScale;
    let pz = organicFbm1D(t * 1.24 + 37.9) * 0.18 * jitterScale;

    if (pointerStrength > 0.001) {
      const pDist = Math.hypot(pointerLocalUniform.x, pointerLocalUniform.z);
      if (pDist < 5.0 && pDist > 0.05) {
        const pull = (1.0 - pDist / 5.0) * pointerStrength * 0.16;
        px += (pointerLocalUniform.x / pDist) * pull;
        pz += (pointerLocalUniform.z / pDist) * pull;
      }
    }

    primaryLight.position.set(px, py, pz);
    primaryLight.intensity =
      PRIMARY_LIGHT_BASE_INTENSITY *
      intensity *
      (1.0 + surge * 0.65) *
      primaryFlicker;

    const tempBlend = THREE.MathUtils.clamp(
      (primaryFlicker - 0.82) * 1.4 + surge * 0.45,
      0.0,
      1.0,
    );
    if (tempBlend < 0.5) {
      primaryLight.color.lerpColors(
        primaryColLow,
        primaryColBase,
        tempBlend * 2.0,
      );
    } else {
      primaryLight.color.lerpColors(
        primaryColBase,
        primaryColHot,
        (tempBlend - 0.5) * 2.0,
      );
    }

    // 2. Secondary magma under-glow light: slower convective pulse inside the caldera bowl
    magmaLight.position.set(
      organicFbm1D(t * 0.85 + 53.1) * 0.09,
      MAGMA_LIGHT_BASE_Y + organicFbm1D(t * 0.92 + 64.8) * 0.06,
      organicFbm1D(t * 0.81 + 79.4) * 0.09,
    );
    magmaLight.intensity =
      MAGMA_LIGHT_BASE_INTENSITY *
      intensity *
      (1.0 + surge * 0.55) *
      magmaFlicker;
    magmaLight.color.lerpColors(
      magmaColLow,
      magmaColHot,
      THREE.MathUtils.clamp((magmaFlicker - 0.82) * 1.6 + surge * 0.4, 0.0, 1.0),
    );

    // 3. High golden crown light: follows upper towering flame tips
    crownLight.position.set(
      organicFbm1D(t * 1.55 + 107.2) * 0.24 * jitterScale,
      CROWN_LIGHT_BASE_Y -
        0.25 +
        Math.min(intensity, 1.5) * 0.25 +
        surge * 0.78 +
        organicFbm1D(t * 1.82 + 119.5) * 0.25,
      organicFbm1D(t * 1.49 + 131.8) * 0.24 * jitterScale,
    );
    crownLight.intensity =
      CROWN_LIGHT_BASE_INTENSITY *
      intensity *
      (1.0 + surge * 0.80) *
      crownFlicker;
    crownLight.color.lerpColors(
      crownColLow,
      crownColHot,
      THREE.MathUtils.clamp((crownFlicker - 0.80) * 1.45 + surge * 0.5, 0.0, 1.0),
    );

    // 4. Sync Runic Ring, Halo, Coal Beds & Brazier Flame Wisps
    runicBandMat.uniforms.uTime.value = t;
    runicBandMat.uniforms.uIntensity.value = intensity;
    runicBandMat.uniforms.uSurge.value = surge;
    runicBandMat.uniforms.uFlicker.value = primaryFlicker;
    runicBandMat.uniforms.uPointerStrength.value = pointerStrength;

    runicHaloMat.uniforms.uTime.value = t;
    runicHaloMat.uniforms.uIntensity.value = intensity;
    runicHaloMat.uniforms.uSurge.value = surge;
    runicHaloMat.uniforms.uFlicker.value = primaryFlicker;
    runicHaloMat.uniforms.uPointerStrength.value = pointerStrength;

    coalBedMat.uniforms.uTime.value = t;
    coalBedMat.uniforms.uIntensity.value = intensity;
    coalBedMat.uniforms.uSurge.value = surge;
    coalBedMat.uniforms.uFlicker.value = magmaFlicker;

    brazierFlameMat.uniforms.uTime.value = t;
    brazierFlameMat.uniforms.uIntensity.value = intensity;
    brazierFlameMat.uniforms.uSurge.value = surge;
    brazierFlameMat.uniforms.uFlicker.value = primaryFlicker;
    brazierFlameMat.uniforms.uPointerStrength.value = pointerStrength;

    // Modulate forged bronze & obsidian subtle heat reflection + brazier aura sprites
    hammeredBronzeMat.emissiveIntensity =
      (0.14 + 0.14 * primaryFlicker + surge * 0.18) * Math.min(intensity, 1.6);
    obsidianMat.emissiveIntensity =
      (0.08 + 0.07 * magmaFlicker + surge * 0.12) * Math.min(intensity, 1.6);

    const qualityAuraMul =
      currentQuality === 'balanced'
        ? 0.76
        : currentQuality === 'ultra'
          ? 1.12
          : 1.0;

    for (let i = 0; i < brazierAuraSprites.length; i++) {
      const localFlicker = 0.88 + organicFbm1D(t * 2.3 + i * 19.7) * 0.32;
      const spriteScale =
        (0.74 + 0.22 * Math.min(intensity, 1.5) + surge * 0.26) * localFlicker;
      brazierAuraSprites[i].scale.set(spriteScale, spriteScale * 1.12, 1.0);
      brazierAuraMats[i].opacity = THREE.MathUtils.clamp(
        (0.16 + 0.10 * localFlicker + surge * 0.12) * intensity * qualityAuraMul,
        0.0,
        0.42,
      );
      brazierAuraMats[i].color.lerpColors(
        auraColWarm,
        auraColHot,
        THREE.MathUtils.clamp((localFlicker - 0.78) * 1.5 + surge * 0.45, 0.0, 1.0),
      );
    }
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;

    primaryLight.shadow.map?.dispose();
    talonInstanced.dispose();

    for (let i = 0; i < geometries.length; i++) {
      geometries[i].dispose();
    }
    geometries.length = 0;

    for (let i = 0; i < materials.length; i++) {
      materials[i].dispose();
    }
    materials.length = 0;

    brazierAuraSprites.length = 0;
    brazierAuraMats.length = 0;
    group.clear();
  }

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
