import * as THREE from 'three';
import { ELEMENT_COLORS } from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

// ---------------------------------------------------------------------------
// Parametric Tectonic Architecture Constants
// Local coordinates (0, 0, 0):
//   - Lower Anchor Base : y = 0.86 .. ~2.68 (rooted into terrain summit y~1.25)
//   - Hovering Mid      : y = ~2.75 .. ~4.15 (rest offset +0.30)
//   - Floating Crown    : y = ~4.32 .. 5.65  (rest offset +0.58)
//   - Max outer radius  : <= 1.16m (cleanly inside r < 1.25 budget)
// ---------------------------------------------------------------------------

const BASE_BOTTOM_Y = 0.86;
const APEX_UNSHIFTED_Y = 5.07;
const MID_REST_Y = 0.30;
const CROWN_REST_Y = 0.58;
const CLEFT1_BASE_Y = 2.46;
const CLEFT2_BASE_Y = 3.78;
const CLEFT1_REST_CENTER_Y = CLEFT1_BASE_Y + MID_REST_Y * 0.5; // 2.61
const CLEFT2_REST_CENTER_Y = CLEFT2_BASE_Y + (MID_REST_Y + CROWN_REST_Y) * 0.5; // 4.22
const HEART_REST_CENTER_Y = (CLEFT1_REST_CENTER_Y + CLEFT2_REST_CENTER_Y) * 0.5; // 3.415
const HEART_REST_HALF_SPAN = (CLEFT2_REST_CENTER_Y - CLEFT1_REST_CENTER_Y) * 0.5; // 0.805
const YAW_OFFSET = 0.38; // ~22 deg hero three-quarter angle for Earth & Overview cameras

interface ProfileSlot {
  /** Normalized offset inside a 90-degree quadrant [0, 1). */
  quadFrac: number;
  /** Radius multiplier relative to continuous obelisk envelope. */
  radiusMult: number;
  /** Whether this vertex bounds a recessed ceremonial rune alcove. */
  isRunePanel: boolean;
  /** Horizontal UV inside the recessed rune panel [0, 1]. */
  runeU: number;
}

// 6 vertices per 90-degree quadrant => 24 perimeter vertices:
// crisp 45-deg chamfered corner spines + stepped pilasters + recessed rune alcoves.
const QUADRANT_SLOTS: readonly ProfileSlot[] = [
  { quadFrac: 0.06, radiusMult: 1.02, isRunePanel: false, runeU: 0.0 },
  { quadFrac: 0.23, radiusMult: 0.94, isRunePanel: false, runeU: 0.0 },
  { quadFrac: 0.30, radiusMult: 0.865, isRunePanel: true, runeU: 0.08 },
  { quadFrac: 0.50, radiusMult: 0.85, isRunePanel: true, runeU: 0.5 },
  { quadFrac: 0.70, radiusMult: 0.865, isRunePanel: true, runeU: 0.92 },
  { quadFrac: 0.77, radiusMult: 0.94, isRunePanel: false, runeU: 1.0 },
];

const SIDES_PER_QUAD = QUADRANT_SLOTS.length;
const TOTAL_SIDES = SIDES_PER_QUAD * 4;

interface PerimeterPoint {
  angle: number;
  cosA: number;
  sinA: number;
  radiusMult: number;
  isRunePanel: boolean;
  runeU: number;
  quadrant: number;
  slotInQuad: number;
}

const PERIMETER: PerimeterPoint[] = [];
for (let q = 0; q < 4; q++) {
  for (let s = 0; s < SIDES_PER_QUAD; s++) {
    const slot = QUADRANT_SLOTS[s];
    const angle = YAW_OFFSET + (q + slot.quadFrac) * (Math.PI * 0.5);
    PERIMETER.push({
      angle,
      cosA: Math.cos(angle),
      sinA: Math.sin(angle),
      radiusMult: slot.radiusMult,
      isRunePanel: slot.isRunePanel,
      runeU: slot.runeU,
      quadrant: q,
      slotInQuad: s,
    });
  }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Continuous pre-fractured radius envelope along height h in [BASE_BOTTOM_Y, APEX_UNSHIFTED_Y].
 * Shared across all 3 segments so interlocking cleaved edges align seamlessly.
 */
function obeliskEnvelopeRadius(h: number): number {
  const u = clamp01((h - BASE_BOTTOM_Y) / (APEX_UNSHIFTED_Y - BASE_BOTTOM_Y));

  // Strong grounded plinth foot flaring gently toward bedrock
  const footFlare = 0.13 * (1.0 - smoothstep(0.0, 0.16, u));

  // Main monumental obelisk body taper
  let r = 0.855 - 0.285 * Math.pow(u, 0.92) + footFlare;

  // Two subtle ancient carved architectural step-ins
  r -= 0.028 * smoothstep(1.76, 1.88, h);
  r -= 0.026 * smoothstep(3.18, 3.30, h);

  // Sharp faceted pyramidal crown transition above h = 4.30
  if (h > 4.24) {
    const crownT = clamp01((h - 4.24) / (APEX_UNSHIFTED_Y - 4.24));
    // Crisp cornice bevel ridge right before pyramidal spire narrows to tip
    const shoulder = 0.032 * Math.sin(clamp01(crownT * 5.0) * Math.PI);
    const pyramid = 1.0 - Math.pow(crownT, 1.18);
    r = (r + shoulder) * pyramid;
  }

  return Math.max(r, 0.0);
}

/**
 * Deterministic geological rock-chisel micro-displacement.
 * Continuous in (angle, h) so adjacent cleaved segments lock together like puzzle pieces.
 */
function rockChiselOffset(angle: number, h: number): number {
  // Keep pyramidal apex tip razor-crisp
  const fadeTop = 1.0 - smoothstep(4.22, 4.68, h);
  const c1 = Math.cos(angle * 3.0 + h * 1.9);
  const s1 = Math.sin(angle * 5.0 - h * 2.7 + 0.8);
  const c2 = Math.cos(angle * 7.0 + h * 4.1 - 1.3);
  // Quantized stepped rock-cleavage feel
  const raw = 0.52 * c1 + 0.31 * s1 + 0.17 * c2;
  const stepped = raw * 0.72 + Math.tanh(raw * 2.6) * 0.28;
  return stepped * 0.026 * fadeTop;
}

/**
 * Diagonal Tectonic Shear Plane 1 (Base top <-> Mid bottom).
 * Slopes boldly across both Earth close-up (-6.7, 4, 7.9) and Overview (+6.5, 12.6, 18.3).
 */
function shearPlane1(x: number, z: number): number {
  const ridge =
    0.038 * Math.sin(x * 4.6 + z * 3.2) +
    0.022 * Math.cos(x * 7.4 - z * 5.8 + 0.7);
  return CLEFT1_BASE_Y + 0.27 * x + 0.14 * z + ridge;
}

/**
 * Opposing Diagonal Tectonic Shear Plane 2 (Mid top <-> Crown bottom).
 * Creates an unmistakable counter-slanted floating wedge silhouette.
 */
function shearPlane2(x: number, z: number): number {
  const ridge =
    0.035 * Math.cos(x * 5.1 - z * 4.3 + 0.4) +
    0.020 * Math.sin(x * 8.2 + z * 5.4);
  return CLEFT2_BASE_Y - 0.26 * x - 0.11 * z + ridge;
}

function evalPerimeterPoint(
  sideIdx: number,
  h: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const p = PERIMETER[sideIdx];
  const env = obeliskEnvelopeRadius(h);
  // Blend rune recess smoothly away near the pyramidal crown so apex stays crisp octagonal
  const recessFade = 1.0 - smoothstep(4.18, 4.42, h);
  const mult = 1.0 + (p.radiusMult - 1.0) * recessFade;
  const chisel = rockChiselOffset(p.angle, h);
  const r = Math.max(0.0, env * mult + chisel);
  // Subtle organic axial lean at crown peak (2cm) for ancient tectonic character
  const leanT = smoothstep(4.2, APEX_UNSHIFTED_Y, h);
  const cx = 0.018 * leanT;
  const cz = -0.012 * leanT;
  return out.set(cx + p.cosA * r, h, cz + p.sinA * r);
}

/** Solve exact perimeter height along a diagonal shear plane by 3 fixed-point iterations. */
function solveShearHeight(
  sideIdx: number,
  planeFn: (x: number, z: number) => number,
  initialH: number,
  tmp: THREE.Vector3
): number {
  let h = initialH;
  for (let i = 0; i < 3; i++) {
    evalPerimeterPoint(sideIdx, h, tmp);
    h = planeFn(tmp.x, tmp.z);
  }
  return h;
}

// ---------------------------------------------------------------------------
// Outward-Wound Faceted Mesh Builder (Mathematically Guarantees Zero Inverted Faces)
// ---------------------------------------------------------------------------

class FacetMeshBuilder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = [];
  private readonly runeUvs: number[] = [];
  private readonly cleftGlows: number[] = [];
  private readonly runeMasks: number[] = [];
  private readonly segmentIds: number[] = [];

  private readonly _e1 = new THREE.Vector3();
  private readonly _e2 = new THREE.Vector3();
  private readonly _n = new THREE.Vector3();

  public pushTri(
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    uvA: [number, number],
    uvB: [number, number],
    uvC: [number, number],
    runeUvA: [number, number],
    runeUvB: [number, number],
    runeUvC: [number, number],
    cleftA: number,
    cleftB: number,
    cleftC: number,
    runeA: number,
    runeB: number,
    runeC: number,
    segId: number,
    expectedOutward: THREE.Vector3
  ): void {
    this._e1.subVectors(b, a);
    this._e2.subVectors(c, a);
    this._n.crossVectors(this._e1, this._e2);
    const lenSq = this._n.lengthSq();
    if (lenSq < 1e-11) return;
    this._n.multiplyScalar(1.0 / Math.sqrt(lenSq));

    let vB = b;
    let vC = c;
    let tB = uvB;
    let tC = uvC;
    let rUvB = runeUvB;
    let rUvC = runeUvC;
    let clB = cleftB;
    let clC = cleftC;
    let rmB = runeB;
    let rmC = runeC;

    if (this._n.dot(expectedOutward) < 0) {
      this._n.negate();
      vB = c;
      vC = b;
      tB = uvC;
      tC = uvB;
      rUvB = runeUvC;
      rUvC = runeUvB;
      clB = cleftC;
      clC = cleftB;
      rmB = runeC;
      rmC = runeB;
    }

    const nx = this._n.x;
    const ny = this._n.y;
    const nz = this._n.z;

    this.positions.push(a.x, a.y, a.z, vB.x, vB.y, vB.z, vC.x, vC.y, vC.z);
    this.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.uvs.push(uvA[0], uvA[1], tB[0], tB[1], tC[0], tC[1]);
    this.runeUvs.push(
      runeUvA[0],
      runeUvA[1],
      rUvB[0],
      rUvB[1],
      rUvC[0],
      rUvC[1]
    );
    this.cleftGlows.push(cleftA, clB, clC);
    this.runeMasks.push(runeA, rmB, rmC);
    this.segmentIds.push(segId, segId, segId);
  }

  public pushQuad(
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    d: THREE.Vector3,
    uvA: [number, number],
    uvB: [number, number],
    uvC: [number, number],
    uvD: [number, number],
    runeUvA: [number, number],
    runeUvB: [number, number],
    runeUvC: [number, number],
    runeUvD: [number, number],
    cleftA: number,
    cleftB: number,
    cleftC: number,
    cleftD: number,
    runeA: number,
    runeB: number,
    runeC: number,
    runeD: number,
    segId: number,
    expectedOutward: THREE.Vector3
  ): void {
    this.pushTri(
      a,
      b,
      c,
      uvA,
      uvB,
      uvC,
      runeUvA,
      runeUvB,
      runeUvC,
      cleftA,
      cleftB,
      cleftC,
      runeA,
      runeB,
      runeC,
      segId,
      expectedOutward
    );
    this.pushTri(
      a,
      c,
      d,
      uvA,
      uvC,
      uvD,
      runeUvA,
      runeUvC,
      runeUvD,
      cleftA,
      cleftC,
      cleftD,
      runeA,
      runeC,
      runeD,
      segId,
      expectedOutward
    );
  }

  public toGeometry(): THREE.BufferGeometry {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(this.positions, 3)
    );
    geom.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(this.normals, 3)
    );
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geom.setAttribute(
      'aRuneUv',
      new THREE.Float32BufferAttribute(this.runeUvs, 2)
    );
    geom.setAttribute(
      'aCleftGlow',
      new THREE.Float32BufferAttribute(this.cleftGlows, 1)
    );
    geom.setAttribute(
      'aRuneMask',
      new THREE.Float32BufferAttribute(this.runeMasks, 1)
    );
    geom.setAttribute(
      'aSegmentId',
      new THREE.Float32BufferAttribute(this.segmentIds, 1)
    );
    geom.computeBoundingSphere();
    return geom;
  }
}

// ---------------------------------------------------------------------------
// Monolith Segment Builders (Base, Hovering Mid, Floating Crown, Buttresses, Splinters)
// ---------------------------------------------------------------------------

interface SegmentBuildOptions {
  segmentId: number;
  rings: number;
  bottomMode: 'flat' | 'shear1' | 'shear2';
  topMode: 'shear1' | 'shear2' | 'apex';
}

function buildMonolithSegment(opts: SegmentBuildOptions): THREE.BufferGeometry {
  const { segmentId, rings, bottomMode, topMode } = opts;
  const builder = new FacetMeshBuilder();
  const tmp = new THREE.Vector3();
  const outward = new THREE.Vector3();

  // Precompute bottom and top boundary heights for each perimeter column
  const botHeights: number[] = new Array(TOTAL_SIDES);
  const topHeights: number[] = new Array(TOTAL_SIDES);

  for (let s = 0; s < TOTAL_SIDES; s++) {
    if (bottomMode === 'flat') {
      botHeights[s] = BASE_BOTTOM_Y;
    } else if (bottomMode === 'shear1') {
      botHeights[s] = solveShearHeight(s, shearPlane1, CLEFT1_BASE_Y, tmp);
    } else {
      botHeights[s] = solveShearHeight(s, shearPlane2, CLEFT2_BASE_Y, tmp);
    }

    if (topMode === 'shear1') {
      topHeights[s] = solveShearHeight(s, shearPlane1, CLEFT1_BASE_Y, tmp);
    } else if (topMode === 'shear2') {
      topHeights[s] = solveShearHeight(s, shearPlane2, CLEFT2_BASE_Y, tmp);
    } else {
      topHeights[s] = APEX_UNSHIFTED_Y;
    }
  }

  // Evaluate ring vertex grid [ring][side]
  const grid: THREE.Vector3[][] = [];
  const cleftGrid: number[][] = [];
  const isCleavedBottom = bottomMode !== 'flat';
  const isCleavedTop = topMode !== 'apex';

  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    // Slight bunching near cleaved lips for sharp fracture relief
    const row: THREE.Vector3[] = [];
    const cleftRow: number[] = [];

    for (let s = 0; s < TOTAL_SIDES; s++) {
      let h = botHeights[s] + (topHeights[s] - botHeights[s]) * t;
      // On crown apex, ensure ring near h=4.26 captures crisp obelisk shoulder bevel
      if (topMode === 'apex' && r === rings) {
        h = APEX_UNSHIFTED_Y;
      }
      const pt = new THREE.Vector3();
      evalPerimeterPoint(s, h, pt);
      row.push(pt);

      // Compute proximity glow to active cleaved cuts + subtle basal seam glow
      let glow = 0.0;
      if (isCleavedBottom) {
        const dBot = Math.abs(h - botHeights[s]);
        glow = Math.max(glow, (1.0 - smoothstep(0.0, 0.36, dBot)) * 0.94);
      } else {
        // Subtle emerald-gold ley-line roots climbing out of terrain summit socket (y ~ 1.24)
        const dSocket = Math.abs(h - 1.28);
        glow = Math.max(glow, (1.0 - smoothstep(0.0, 0.46, dSocket)) * 0.44);
      }
      if (isCleavedTop) {
        const dTop = Math.abs(topHeights[s] - h);
        glow = Math.max(glow, (1.0 - smoothstep(0.0, 0.36, dTop)) * 0.94);
      }
      cleftRow.push(glow);
    }
    grid.push(row);
    cleftGrid.push(cleftRow);
  }

  // Build outer sculpted stone walls
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < TOTAL_SIDES; s++) {
      const sNext = (s + 1) % TOTAL_SIDES;
      const p00 = grid[r][s];
      const p10 = grid[r][sNext];
      const p11 = grid[r + 1][sNext];
      const p01 = grid[r + 1][s];

      const perA = PERIMETER[s];
      const perB = PERIMETER[sNext];

      // Determine whether this vertical strip is one of the 4 recessed rune alcoves
      const isRuneQuad =
        perA.isRunePanel &&
        perB.isRunePanel &&
        perA.quadrant === perB.quadrant;

      const midH = 0.25 * (p00.y + p10.y + p11.y + p01.y);
      const runeHeightMask =
        smoothstep(1.18, 1.38, midH) * (1.0 - smoothstep(4.10, 4.30, midH));
      const runeVal = isRuneQuad ? runeHeightMask : 0.0;

      // Crisp world-scale rock UVs (never stretches across segments)
      const uA = (s / TOTAL_SIDES) * 2.5;
      const uB = ((s + 1) / TOTAL_SIDES) * 2.5;
      const uv00: [number, number] = [uA, (p00.y - BASE_BOTTOM_Y) * 0.62];
      const uv10: [number, number] = [uB, (p10.y - BASE_BOTTOM_Y) * 0.62];
      const uv11: [number, number] = [uB, (p11.y - BASE_BOTTOM_Y) * 0.62];
      const uv01: [number, number] = [uA, (p01.y - BASE_BOTTOM_Y) * 0.62];

      const rUv00: [number, number] = [
        perA.runeU,
        (p00.y - BASE_BOTTOM_Y) * 0.68,
      ];
      const rUv10: [number, number] = [
        perB.runeU,
        (p10.y - BASE_BOTTOM_Y) * 0.68,
      ];
      const rUv11: [number, number] = [
        perB.runeU,
        (p11.y - BASE_BOTTOM_Y) * 0.68,
      ];
      const rUv01: [number, number] = [
        perA.runeU,
        (p01.y - BASE_BOTTOM_Y) * 0.68,
      ];

      // Outward radial normal hint (with slight +Y bias on tapered pyramidal apex)
      const cx = 0.25 * (p00.x + p10.x + p11.x + p01.x);
      const cz = 0.25 * (p00.z + p10.z + p11.z + p01.z);
      outward.set(cx, topMode === 'apex' && midH > 4.28 ? 0.35 : 0.05, cz);
      if (outward.lengthSq() < 1e-6) outward.set(perA.cosA, 0.25, perA.sinA);
      outward.normalize();

      if (topMode === 'apex' && r === rings - 1) {
        // Converge cleanly to single sharp pyramidal apex vertex
        builder.pushTri(
          p00,
          p10,
          p01,
          uv00,
          uv10,
          uv01,
          rUv00,
          rUv10,
          rUv01,
          cleftGrid[r][s],
          cleftGrid[r][sNext],
          cleftGrid[r + 1][s],
          0.0,
          0.0,
          0.0,
          segmentId,
          outward
        );
      } else {
        builder.pushQuad(
          p00,
          p10,
          p11,
          p01,
          uv00,
          uv10,
          uv11,
          uv01,
          rUv00,
          rUv10,
          rUv11,
          rUv01,
          cleftGrid[r][s],
          cleftGrid[r][sNext],
          cleftGrid[r + 1][sNext],
          cleftGrid[r + 1][s],
          runeVal,
          runeVal,
          runeVal,
          runeVal,
          segmentId,
          outward
        );
      }
    }
  }

  // Helper to build stepped crystalline fracture caps (cleaved top / cleaved bottom / flat base)
  const buildCap = (
    rimPts: THREE.Vector3[],
    planeFn: ((x: number, z: number) => number) | null,
    isTop: boolean,
    isCleaved: boolean
  ): void => {
    const dirY = isTop ? 1.0 : -1.0;
    const expectedDir = new THREE.Vector3(0, dirY, 0);

    if (!isCleaved || !planeFn) {
      // Clean flat bedrock bottom closure
      const center = new THREE.Vector3(0, BASE_BOTTOM_Y, 0);
      for (let s = 0; s < TOTAL_SIDES; s++) {
        const sNext = (s + 1) % TOTAL_SIDES;
        const a = rimPts[s];
        const b = rimPts[sNext];
        builder.pushTri(
          center,
          a,
          b,
          [0.5, 0.5],
          [a.x * 0.5 + 0.5, a.z * 0.5 + 0.5],
          [b.x * 0.5 + 0.5, b.z * 0.5 + 0.5],
          [0.0, 0.0],
          [0.0, 0.0],
          [0.0, 0.0],
          0.0,
          0.0,
          0.0,
          0.0,
          0.0,
          0.0,
          segmentId,
          expectedDir
        );
      }
      return;
    }

    // Multi-ring stepped crystalline tectonic fracture interior cradling the mineral heart
    const ringScales = [1.0, 0.72, 0.42, 0.16];
    const capRings: THREE.Vector3[][] = [rimPts];

    for (let k = 1; k < ringScales.length; k++) {
      const sc = ringScales[k];
      const ring: THREE.Vector3[] = [];
      for (let s = 0; s < TOTAL_SIDES; s++) {
        const rim = rimPts[s];
        const x = rim.x * sc;
        const z = rim.z * sc;
        // Subtle inward concavity + stepped fracture facets cradling the central mineral heart
        const fractureStep =
          0.028 * Math.sin(s * 1.7 + k * 2.1) +
          0.018 * Math.cos(x * 8.5 - z * 7.2);
        const cradleDepth = -dirY * (1.0 - sc) * 0.085;
        const y = planeFn(x, z) + cradleDepth + fractureStep * (1.0 - sc * 0.5);
        ring.push(new THREE.Vector3(x, y, z));
      }
      capRings.push(ring);
    }

    const centerY = planeFn(0, 0) - dirY * 0.095;
    const centerPt = new THREE.Vector3(0, centerY, 0);

    // Emit concentric fracture quads
    for (let k = 0; k < capRings.length - 1; k++) {
      const outer = capRings[k];
      const inner = capRings[k + 1];
      const glowOuter = k === 0 ? 0.96 : 1.0;
      const glowInner = 1.0;

      for (let s = 0; s < TOTAL_SIDES; s++) {
        const sNext = (s + 1) % TOTAL_SIDES;
        const o0 = outer[s];
        const o1 = outer[sNext];
        const i1 = inner[sNext];
        const i0 = inner[s];

        builder.pushQuad(
          o0,
          o1,
          i1,
          i0,
          [o0.x * 0.65 + 0.5, o0.z * 0.65 + 0.5],
          [o1.x * 0.65 + 0.5, o1.z * 0.65 + 0.5],
          [i1.x * 0.65 + 0.5, i1.z * 0.65 + 0.5],
          [i0.x * 0.65 + 0.5, i0.z * 0.65 + 0.5],
          [0.0, 0.0],
          [0.0, 0.0],
          [0.0, 0.0],
          [0.0, 0.0],
          glowOuter,
          glowOuter,
          glowInner,
          glowInner,
          0.0,
          0.0,
          0.0,
          0.0,
          segmentId,
          expectedDir
        );
      }
    }

    // Center cap fan
    const innerMost = capRings[capRings.length - 1];
    for (let s = 0; s < TOTAL_SIDES; s++) {
      const sNext = (s + 1) % TOTAL_SIDES;
      const a = innerMost[s];
      const b = innerMost[sNext];
      builder.pushTri(
        centerPt,
        a,
        b,
        [0.5, 0.5],
        [a.x * 0.65 + 0.5, a.z * 0.65 + 0.5],
        [b.x * 0.65 + 0.5, b.z * 0.65 + 0.5],
        [0.0, 0.0],
        [0.0, 0.0],
        [0.0, 0.0],
        1.0,
        1.0,
        1.0,
        0.0,
        0.0,
        0.0,
        segmentId,
        expectedDir
      );
    }
  };

  // Bottom cap
  buildCap(
    grid[0],
    bottomMode === 'shear1'
      ? shearPlane1
      : bottomMode === 'shear2'
        ? shearPlane2
        : null,
    false,
    isCleavedBottom
  );

  // Top cap (skip for pointed apex)
  if (topMode !== 'apex') {
    buildCap(
      grid[rings],
      topMode === 'shear1' ? shearPlane1 : shearPlane2,
      true,
      true
    );
  }

  return builder.toGeometry();
}

/**
 * Sculpt 4 heavy angular volcanic-basalt buttress spurs gripping the Lower Anchor Base
 * onto the central summit terrace (strictly r <= 1.14m).
 */
function buildBasalButtresses(): THREE.BufferGeometry {
  const builder = new FacetMeshBuilder();
  const outward = new THREE.Vector3();

  // Place along the 4 chamfered diagonal ridges of the monolith
  for (let q = 0; q < 4; q++) {
    const angle = YAW_OFFSET + q * (Math.PI * 0.5) - 0.08;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const tanX = -sinA;
    const tanZ = cosA;

    // Asymmetric heights so buttresses feel ancient and organic
    const topY = 1.88 + (q % 2 === 0 ? 0.14 : -0.06);
    const midY = 1.38 + (q % 2 === 0 ? 0.06 : -0.03);
    const botY = BASE_BOTTOM_Y - 0.02;

    const rInnerBot = 0.72;
    const rOuterBot = 1.13;
    const rOuterMid = 1.04;
    const rInnerTop = 0.68;
    const rOuterTop = 0.80;

    const halfWBot = 0.21;
    const halfWMid = 0.16;
    const halfWTop = 0.085;

    // 3 stacked horizontal cross-sections of 4 vertices each (innerL, outerL, outerR, innerR)
    const levels: {
      y: number;
      rIn: number;
      rOut: number;
      hw: number;
      glow: number;
    }[] = [
      { y: botY, rIn: rInnerBot, rOut: rOuterBot, hw: halfWBot, glow: 0.42 },
      { y: midY, rIn: 0.71, rOut: rOuterMid, hw: halfWMid, glow: 0.16 },
      { y: topY, rIn: rInnerTop, rOut: rOuterTop, hw: halfWTop, glow: 0.06 },
    ];

    const rings: THREE.Vector3[][] = levels.map((lv) => [
      new THREE.Vector3(
        cosA * lv.rIn - tanX * lv.hw * 1.15,
        lv.y,
        sinA * lv.rIn - tanZ * lv.hw * 1.15
      ),
      new THREE.Vector3(
        cosA * lv.rOut - tanX * lv.hw * 0.72,
        lv.y,
        sinA * lv.rOut - tanZ * lv.hw * 0.72
      ),
      new THREE.Vector3(
        cosA * lv.rOut + tanX * lv.hw * 0.72,
        lv.y,
        sinA * lv.rOut + tanZ * lv.hw * 0.72
      ),
      new THREE.Vector3(
        cosA * lv.rIn + tanX * lv.hw * 1.15,
        lv.y,
        sinA * lv.rIn + tanZ * lv.hw * 1.15
      ),
    ]);

    const sideDirs: THREE.Vector3[] = [
      new THREE.Vector3(-tanX, 0.12, -tanZ).normalize(),
      new THREE.Vector3(cosA, 0.22, sinA).normalize(),
      new THREE.Vector3(tanX, 0.12, tanZ).normalize(),
    ];

    for (let r = 0; r < rings.length - 1; r++) {
      const r0 = rings[r];
      const r1 = rings[r + 1];
      const g0 = levels[r].glow;
      const g1 = levels[r + 1].glow;

      for (let f = 0; f < 3; f++) {
        const a = r0[f];
        const b = r0[f + 1];
        const c = r1[f + 1];
        const d = r1[f];
        builder.pushQuad(
          a,
          b,
          c,
          d,
          [f * 0.35, a.y * 0.65],
          [(f + 1) * 0.35, b.y * 0.65],
          [(f + 1) * 0.35, c.y * 0.65],
          [f * 0.35, d.y * 0.65],
          [0, 0],
          [0, 0],
          [0, 0],
          [0, 0],
          g0,
          g0,
          g1,
          g1,
          0,
          0,
          0,
          0,
          0.0,
          sideDirs[f]
        );
      }
    }

    // Sloped chiseled top bevel cap on buttress
    const topRing = rings[rings.length - 1];
    outward.set(cosA * 0.55, 0.85, sinA * 0.55).normalize();
    builder.pushQuad(
      topRing[0],
      topRing[1],
      topRing[2],
      topRing[3],
      [0.1, 0.1],
      [0.9, 0.1],
      [0.9, 0.9],
      [0.1, 0.9],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      0.08,
      0.12,
      0.12,
      0.08,
      0,
      0,
      0,
      0,
      0.0,
      outward
    );
  }

  return builder.toGeometry();
}

/**
 * Build a sharp angular cleaved basalt splinter shard for magnetic cleft orbits.
 */
function buildCleavedSplinterGeometry(
  seed: number,
  rx: number,
  ry: number,
  rz: number,
  segId: number
): THREE.BufferGeometry {
  const builder = new FacetMeshBuilder();
  const sides = 6;
  const ringMid: THREE.Vector3[] = [];
  const topPt = new THREE.Vector3(
    Math.sin(seed * 3.1) * rx * 0.25,
    ry,
    Math.cos(seed * 2.7) * rz * 0.25
  );
  const botPt = new THREE.Vector3(
    -Math.cos(seed * 4.3) * rx * 0.22,
    -ry * 0.88,
    Math.sin(seed * 1.9) * rz * 0.22
  );

  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + seed * 0.7;
    const jitter = 0.76 + 0.34 * Math.abs(Math.sin(seed * 11.3 + i * 2.4));
    const yJitter = Math.sin(seed * 5.7 + i * 1.9) * ry * 0.28;
    ringMid.push(
      new THREE.Vector3(
        Math.cos(a) * rx * jitter,
        yJitter,
        Math.sin(a) * rz * jitter
      )
    );
  }

  const outward = new THREE.Vector3();
  for (let i = 0; i < sides; i++) {
    const iNext = (i + 1) % sides;
    const p0 = ringMid[i];
    const p1 = ringMid[iNext];

    // Inner-facing side glows as if freshly sheared from the monolith cleft
    const glow0 = p0.x < 0 ? 0.88 : 0.32;
    const glow1 = p1.x < 0 ? 0.88 : 0.32;

    outward.copy(p0).add(p1).add(topPt).normalize();
    builder.pushTri(
      p0,
      p1,
      topPt,
      [i / sides, 0.5],
      [(i + 1) / sides, 0.5],
      [0.5, 1.0],
      [0, 0],
      [0, 0],
      [0, 0],
      glow0,
      glow1,
      0.55,
      0,
      0,
      0,
      segId,
      outward
    );

    outward.copy(p0).add(p1).add(botPt).normalize();
    builder.pushTri(
      p0,
      botPt,
      p1,
      [i / sides, 0.5],
      [0.5, 0.0],
      [(i + 1) / sides, 0.5],
      [0, 0],
      [0, 0],
      [0, 0],
      glow0,
      0.72,
      glow1,
      0,
      0,
      0,
      segId,
      outward
    );
  }

  return builder.toGeometry();
}

// ---------------------------------------------------------------------------
// Blazing Twin-Chambered Emerald-Gold Mineral Heart Core Geometry
// ---------------------------------------------------------------------------

function buildMineralHeartGeometry(): THREE.BufferGeometry {
  const builder = new FacetMeshBuilder();
  const sides = 10;

  // Profile stations built relative to HEART_REST_CENTER_Y (3.415):
  //   - Lower chamber at CLEFT1_REST_CENTER_Y - HEART_REST_CENTER_Y = -0.805
  //   - Upper chamber at CLEFT2_REST_CENTER_Y - HEART_REST_CENTER_Y = +0.805
  // Allows exact closed-form vertical cleft-locking via heartMesh.position.y & scale.y!
  const stations: readonly { y: number; r: number; twist: number }[] = [
    { y: 2.18 - HEART_REST_CENTER_Y, r: 0.06, twist: 0.0 },
    { y: 2.40 - HEART_REST_CENTER_Y, r: 0.28, twist: 0.14 },
    { y: CLEFT1_REST_CENTER_Y - HEART_REST_CENTER_Y, r: 0.45, twist: 0.30 },
    { y: 2.82 - HEART_REST_CENTER_Y, r: 0.31, twist: 0.44 },
    { y: 3.12 - HEART_REST_CENTER_Y, r: 0.19, twist: 0.62 },
    { y: 3.68 - HEART_REST_CENTER_Y, r: 0.18, twist: 0.90 },
    { y: 4.00 - HEART_REST_CENTER_Y, r: 0.26, twist: 1.08 },
    { y: CLEFT2_REST_CENTER_Y - HEART_REST_CENTER_Y, r: 0.35, twist: 1.24 },
    { y: 4.42 - HEART_REST_CENTER_Y, r: 0.21, twist: 1.38 },
    { y: 4.62 - HEART_REST_CENTER_Y, r: 0.04, twist: 1.50 },
  ];

  const rings: THREE.Vector3[][] = [];
  for (let k = 0; k < stations.length; k++) {
    const st = stations[k];
    const row: THREE.Vector3[] = [];
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2 + st.twist;
      // Alternating crystalline prism ridges
      const facetMult = s % 2 === 0 ? 1.08 : 0.86;
      const r = st.r * facetMult;
      row.push(new THREE.Vector3(Math.cos(a) * r, st.y, Math.sin(a) * r));
    }
    rings.push(row);
  }

  const outward = new THREE.Vector3();
  const botTip = new THREE.Vector3(0, 2.08 - HEART_REST_CENTER_Y, 0);
  const topTip = new THREE.Vector3(0, 4.70 - HEART_REST_CENTER_Y, 0);

  for (let k = 0; k < rings.length - 1; k++) {
    const r0 = rings[k];
    const r1 = rings[k + 1];
    const v0 = k / (rings.length - 1);
    const v1 = (k + 1) / (rings.length - 1);

    for (let s = 0; s < sides; s++) {
      const sNext = (s + 1) % sides;
      const a = r0[s];
      const b = r0[sNext];
      const c = r1[sNext];
      const d = r1[s];
      outward
        .set(
          0.25 * (a.x + b.x + c.x + d.x),
          0.0,
          0.25 * (a.z + b.z + c.z + d.z)
        )
        .normalize();

      builder.pushQuad(
        a,
        b,
        c,
        d,
        [s / sides, v0],
        [(s + 1) / sides, v0],
        [(s + 1) / sides, v1],
        [s / sides, v1],
        [0, 0],
        [0, 0],
        [0, 0],
        [0, 0],
        1.0,
        1.0,
        1.0,
        1.0,
        0,
        0,
        0,
        0,
        1.0,
        outward
      );
    }
  }

  // Close sharp bottom & top crystal terminations
  const botOut = new THREE.Vector3(0, -1, 0);
  const topOut = new THREE.Vector3(0, 1, 0);
  for (let s = 0; s < sides; s++) {
    const sNext = (s + 1) % sides;
    builder.pushTri(
      botTip,
      rings[0][sNext],
      rings[0][s],
      [0.5, 0],
      [1, 0.1],
      [0, 0.1],
      [0, 0],
      [0, 0],
      [0, 0],
      1,
      1,
      1,
      0,
      0,
      0,
      0,
      botOut
    );
    const topRing = rings[rings.length - 1];
    builder.pushTri(
      topTip,
      topRing[s],
      topRing[sNext],
      [0.5, 1],
      [0, 0.9],
      [1, 0.9],
      [0, 0],
      [0, 0],
      [0, 0],
      1,
      1,
      1,
      0,
      0,
      0,
      2,
      topOut
    );
  }

  return builder.toGeometry();
}

// ---------------------------------------------------------------------------
// Living Tectonic Energy Bridge Conduits spanning Cleft 1 and Cleft 2
// ---------------------------------------------------------------------------

function buildCleftBridgeGeometry(
  cleftIndex: 1 | 2,
  bridgeIdx: number,
  totalInCleft: number
): THREE.BufferGeometry {
  const baseAngle =
    YAW_OFFSET +
    (bridgeIdx / totalInCleft) * Math.PI * 2 +
    (cleftIndex === 1 ? 0.35 : 0.95);
  const rAnchor = cleftIndex === 1 ? 0.56 : 0.44;
  const rMidBow = cleftIndex === 1 ? 0.64 : 0.50;
  const twistDelta = (bridgeIdx % 2 === 0 ? 1 : -1) * 0.24;

  const x0 = Math.cos(baseAngle) * rAnchor;
  const z0 = Math.sin(baseAngle) * rAnchor;
  const x1 = Math.cos(baseAngle + twistDelta) * rAnchor;
  const z1 = Math.sin(baseAngle + twistDelta) * rAnchor;
  const xm = Math.cos(baseAngle + twistDelta * 0.52) * rMidBow;
  const zm = Math.sin(baseAngle + twistDelta * 0.52) * rMidBow;

  const centerY =
    cleftIndex === 1 ? CLEFT1_REST_CENTER_Y : CLEFT2_REST_CENTER_Y;
  const yBot =
    (cleftIndex === 1
      ? shearPlane1(x0, z0) - 0.045
      : shearPlane2(x0, z0) + MID_REST_Y - 0.045) - centerY;
  const yTop =
    (cleftIndex === 1
      ? shearPlane1(x1, z1) + MID_REST_Y + 0.045
      : shearPlane2(x1, z1) + CROWN_REST_Y + 0.045) - centerY;
  const yMid = 0.5 * (yBot + yTop);

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(x0, yBot, z0),
    new THREE.Vector3(
      THREE.MathUtils.lerp(x0, xm, 0.65),
      THREE.MathUtils.lerp(yBot, yMid, 0.55),
      THREE.MathUtils.lerp(z0, zm, 0.65)
    ),
    new THREE.Vector3(xm, yMid, zm),
    new THREE.Vector3(
      THREE.MathUtils.lerp(xm, x1, 0.65),
      THREE.MathUtils.lerp(yMid, yTop, 0.55),
      THREE.MathUtils.lerp(zm, z1, 0.65)
    ),
    new THREE.Vector3(x1, yTop, z1),
  ]);

  return new THREE.TubeGeometry(curve, 18, 0.022, 6, false);
}

// ---------------------------------------------------------------------------
// Custom Shaders (Strict GLSL ES 1.00 Hygiene + GLSL_NOISE_COMMON)
// ---------------------------------------------------------------------------

interface StoneUniforms {
  uTime: { value: number };
  uEnergy: { value: number };
  uSurge: { value: number };
  uPointerWorld: { value: THREE.Vector3 };
  uPointerStrength: { value: number };
  uRuneNormal: { value: THREE.Texture };
  uEmeraldColor: { value: THREE.Color };
  uGoldColor: { value: THREE.Color };
  uMossColor: { value: THREE.Color };
}

function createMonolithStoneMaterial(
  ctx: ElementContext,
  uniforms: StoneUniforms
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#b8afa4'),
    map: ctx.textures.rockAlbedo,
    bumpMap: ctx.textures.rockBump,
    bumpScale: 0.085,
    roughnessMap: ctx.textures.rockRoughness,
    roughness: 0.78,
    metalness: 0.16,
    emissive: new THREE.Color('#000000'),
    emissiveIntensity: 1.0,
  });

  mat.customProgramCacheKey = () => 'earth-monolith-tectonic-basalt-v1';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uEnergy = uniforms.uEnergy;
    shader.uniforms.uSurge = uniforms.uSurge;
    shader.uniforms.uPointerWorld = uniforms.uPointerWorld;
    shader.uniforms.uPointerStrength = uniforms.uPointerStrength;
    shader.uniforms.uRuneNormal = uniforms.uRuneNormal;
    shader.uniforms.uEmeraldColor = uniforms.uEmeraldColor;
    shader.uniforms.uGoldColor = uniforms.uGoldColor;
    shader.uniforms.uMossColor = uniforms.uMossColor;

    // Vertex injection: pass local rock coords, local normal, world position, cleft/rune attributes
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec2 aRuneUv;
attribute float aCleftGlow;
attribute float aRuneMask;
attribute float aSegmentId;
varying vec3 vMonoLocalPos;
varying vec3 vMonoLocalNormal;
varying vec3 vMonoWorldPos;
varying vec2 vRuneUv;
varying float vCleftGlow;
varying float vRuneMask;
varying float vSegmentId;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
vMonoLocalPos = position;
vMonoLocalNormal = normal;
vMonoWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vRuneUv = aRuneUv;
vCleftGlow = aCleftGlow;
vRuneMask = aRuneMask;
vSegmentId = aSegmentId;`
      );

    // Fragment injection: GLSL_NOISE_COMMON + carved rune normal relief + emerald-gold mineral veins
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
${GLSL_NOISE_COMMON}
uniform float uTime;
uniform float uEnergy;
uniform float uSurge;
uniform vec3 uPointerWorld;
uniform float uPointerStrength;
uniform sampler2D uRuneNormal;
uniform vec3 uEmeraldColor;
uniform vec3 uGoldColor;
uniform vec3 uMossColor;
varying vec3 vMonoLocalPos;
varying vec3 vMonoLocalNormal;
varying vec3 vMonoWorldPos;
varying vec2 vRuneUv;
varying float vCleftGlow;
varying float vRuneMask;
varying float vSegmentId;

mat3 monolithRuneTbn(vec3 eyePos, vec3 surfNorm, vec2 uvCoord) {
  vec3 q0 = dFdx(eyePos);
  vec3 q1 = dFdy(eyePos);
  vec2 st0 = dFdx(uvCoord);
  vec2 st1 = dFdy(uvCoord);
  vec3 N = surfNorm;
  vec3 q1perp = cross(q1, N);
  vec3 q0perp = cross(N, q0);
  vec3 T = q1perp * st0.x + q0perp * st1.x;
  vec3 B = q1perp * st0.y + q0perp * st1.y;
  float det = max(dot(T, T), dot(B, B));
  float invMax = (det > 1e-8) ? inversesqrt(det) : 0.0;
  return mat3(T * invMax, B * invMax, N);
}

// Procedural ancient geometric earth-sigil filigree complementing runeNormal texture
float earthSigilMask(vec2 ruv) {
  float cx = abs(ruv.x - 0.5);
  // Twin vertical border channel rails
  float borderRail = 1.0 - smoothstep(0.012, 0.036, abs(cx - 0.34));
  // Central ley spine
  float centerSpine = 1.0 - smoothstep(0.008, 0.028, cx);
  // Repeating diamond & chevron ancient glyph bands along height
  float bandY = fract(ruv.y * 1.45);
  float dy = abs(bandY - 0.5);
  float diamond = 1.0 - smoothstep(0.012, 0.042, abs(cx * 1.25 + dy - 0.30));
  float bar = (1.0 - smoothstep(0.008, 0.028, abs(bandY - 0.08))) * step(cx, 0.34);
  return clamp(max(max(borderRail * 0.72, centerSpine * 0.62), max(diamond, bar * 0.85)), 0.0, 1.0);
}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
// Rich volcanic basalt depth + warm granite mineral strata (calibrated in linear space)
float monoStrata = fbm3(vMonoLocalPos * vec3(1.1, 3.6, 1.1));
vec3 deepBasalt = vec3(0.46, 0.45, 0.44);
vec3 warmGranite = vec3(0.92, 0.80, 0.66);
vec3 strataTint = mix(deepBasalt, warmGranite, smoothstep(-0.35, 0.55, monoStrata));
diffuseColor.rgb *= mix(vec3(0.76), strataTint, 0.72);

// Darken cleaved interior rock into scorched obsidian contrast so emerald-gold veins blaze
float innerCleft = smoothstep(0.55, 0.96, vCleftGlow);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.065, 0.062), innerCleft * 0.78);

// Subtle velvety dark sanctuary moss clinging to upward-facing exterior stone shoulders
float upFacing = smoothstep(0.58, 0.90, normalize(vMonoLocalNormal).y);
float mossNoise = smoothstep(-0.15, 0.45, fbm3(vMonoLocalPos * 2.6 + vec3(4.1, 0.0, 2.7)));
float mossBlend = upFacing * mossNoise * (1.0 - smoothstep(0.20, 0.60, vCleftGlow)) * (1.0 - smoothstep(3.8, 4.9, vMonoLocalPos.y));
diffuseColor.rgb = mix(diffuseColor.rgb, uMossColor * 0.82, mossBlend * 0.60);

// Precompute 3D domain-warped tectonic mineral vein fields for both PBR metal/roughness and HDR glow
vec3 veinWarp = vec3(
  fbm3(vMonoLocalPos * 1.45 + vec3(0.0, 1.7, 0.0)),
  fbm3(vMonoLocalPos * 1.45 + vec3(3.1, 0.0, 2.4)),
  fbm3(vMonoLocalPos * 1.45 + vec3(1.2, 4.3, 0.0))
);
float veinRidgeA = ridgedFbm3(vMonoLocalPos * 2.05 + veinWarp * 0.52);
float veinRidgeB = ridgedFbm3(vMonoLocalPos * 3.85 - veinWarp * 0.34 + vec3(2.3, 0.7, 1.9));
float primaryVein = smoothstep(0.65, 0.86, veinRidgeA);
float fineVein = smoothstep(0.72, 0.90, veinRidgeB);
float exteriorVeinReach = clamp(vCleftGlow * 1.25 + 0.32 * smoothstep(0.76, 0.92, veinRidgeA), 0.0, 1.0);
float goldPyriteMask = clamp((primaryVein * 0.85 + fineVein * 0.55) * exteriorVeinReach, 0.0, 1.0);
// Subtly tint gold ore veins in albedo
diffuseColor.rgb = mix(diffuseColor.rgb, uGoldColor * 0.78, goldPyriteMask * 0.38);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
// Polished metallic glint along inlaid golden mineral veins & mossy matte shoulders
roughnessFactor = mix(roughnessFactor, 0.22, goldPyriteMask * 0.72);
roughnessFactor = mix(roughnessFactor, 0.94, mossBlend * 0.5);`
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
metalnessFactor = mix(metalnessFactor, 0.78, goldPyriteMask * 0.72);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
// Evaluate screen-space derivatives uniformly across 2x2 pixel quads (no non-uniform branch)
vec2 rUvTiled = vec2(vRuneUv.x, vRuneUv.y * 1.15);
vec3 runeN = texture2D(uRuneNormal, rUvTiled).xyz * 2.0 - 1.0;
mat3 rTbn = monolithRuneTbn(-vViewPosition, normal, rUvTiled);
vec3 perturbedRune = normalize(rTbn * normalize(vec3(runeN.xy * 1.15, max(runeN.z, 0.25))));
normal = normalize(mix(normal, perturbedRune, vRuneMask * 0.76));
float monoRuneCarve = smoothstep(0.08, 0.34, length(runeN.xy)) * vRuneMask;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
// Ascending harmonic tectonic pulse travelling Base -> Mid -> Crown
float pulseSpeed = 1.65 + uSurge * 3.1;
float leyWave = 0.55 + 0.45 * sin(vMonoLocalPos.y * 2.5 - uTime * pulseSpeed - vSegmentId * 0.55);
float microShimmer = 0.72 + 0.28 * sin(vMonoLocalPos.y * 6.4 + vMonoLocalPos.x * 5.2 - uTime * 2.8);

// World-space pointer proximity resonance flare
float ptrDist = length(vMonoWorldPos - uPointerWorld);
float ptrFlare = uPointerStrength * (1.0 - smoothstep(0.45, 3.8, ptrDist));

float energyDrive = clamp(uEnergy, 0.25, 2.2) * (1.0 + uSurge * 1.15 + ptrFlare * 0.95);

// 1. Carved Ancient Earth-Runes glow (combining runeNormal grooves + geometric sigil channels)
float sigilGeo = earthSigilMask(vRuneUv) * vRuneMask;
float runeSignal = clamp(monoRuneCarve * 0.95 + sigilGeo * 0.85, 0.0, 1.0);
float runePulse = 0.60 + 0.40 * sin(vMonoLocalPos.y * 3.2 - uTime * (2.1 + uSurge * 2.6));
vec3 runeColor = mix(uEmeraldColor, uGoldColor, 0.36 + 0.32 * sin(vMonoLocalPos.y * 2.1 - uTime * 1.3));
vec3 runeEmit = runeColor * runeSignal * runePulse * (0.78 + 0.65 * ptrFlare) * energyDrive;

// 2. Branching Bioluminescent Emerald & Golden-Amber Mineral Veins along split cracks
float veinMix = clamp((primaryVein * 0.95 + fineVein * 0.65) * (0.28 + 0.95 * vCleftGlow), 0.0, 1.0);
float goldVsEmerald = smoothstep(0.28, 0.78, fbm3(vMonoLocalPos * 2.2 + vec3(0.0, -uTime * 0.22, 1.7)) * 0.5 + 0.5);
vec3 veinCol = mix(uEmeraldColor * 1.12, uGoldColor * 1.25, goldVsEmerald);
vec3 veinEmit = veinCol * veinMix * leyWave * microShimmer * 1.15 * energyDrive;

// 3. Blazing Cleaved Interior Fracture Strata (visible inside both tectonic chasms!)
float cleftCoreNoise = ridgedFbm3(vMonoLocalPos * 3.1 + vec3(0.0, uTime * 0.18, 0.0));
float cleftVein = smoothstep(0.32, 0.82, cleftCoreNoise);
vec3 hotJadeGold = vec3(1.42, 1.24, 0.68);
vec3 cleftCol = mix(uEmeraldColor * 1.05, uGoldColor * 1.30, smoothstep(0.25, 0.75, cleftVein));
cleftCol = mix(cleftCol, hotJadeGold, smoothstep(0.72, 0.95, cleftVein) * (0.55 + 0.45 * uSurge));
float cleftLipBoost = smoothstep(0.42, 0.98, vCleftGlow);
vec3 cleftEmit = cleftCol * cleftLipBoost * (0.42 + 0.92 * cleftVein) * (0.75 + 0.25 * leyWave) * energyDrive;

// Controlled HDR output so UnrealBloom creates crisp emerald-gold radiance without washing out facets
totalEmissiveRadiance += clamp(runeEmit + veinEmit + cleftEmit, vec3(0.0), vec3(2.45));`
      );
  };

  return mat;
}

function createMineralHeartMaterial(
  emeraldColor: THREE.Color,
  goldColor: THREE.Color
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uEnergy: { value: 1 },
      uSurge: { value: 0 },
      uPointerStrength: { value: 0 },
      uEmeraldColor: { value: emeraldColor.clone() },
      uGoldColor: { value: goldColor.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      void main() {
        vLocalPos = position;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_NOISE_COMMON}
      uniform float uTime;
      uniform float uEnergy;
      uniform float uSurge;
      uniform float uPointerStrength;
      uniform vec3 uEmeraldColor;
      uniform vec3 uGoldColor;

      varying vec3 vLocalPos;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      void main() {
        vec3 N = normalize(vViewNormal);
        vec3 V = normalize(vViewDir);
        float ndotv = clamp(dot(N, V), 0.0, 1.0);
        float rim = fresnelSchlick(ndotv, 0.06);

        // Swirling crystalline subterranean energy veins inside the mineral heart
        vec3 p = vLocalPos * 2.45;
        vec3 flow = vec3(0.0, -uTime * (0.38 + uSurge * 0.55), 0.0);
        float n1 = ridgedFbm3(p + flow);
        float n2 = fbm3(p * 1.55 - flow * 0.7 + vec3(2.7, 1.3, 4.1)) * 0.5 + 0.5;
        float heartAngle = (abs(vLocalPos.x) + abs(vLocalPos.z) > 0.0001) ? atan(vLocalPos.z, vLocalPos.x) : 0.0;
        vec2 voro = voronoi2(vec2(heartAngle * 2.2, vLocalPos.y * 2.6 - uTime * 0.35));
        float crystalCracks = 1.0 - smoothstep(0.02, 0.24, voro.y - voro.x);

        // Lower cleft leans deep luminous emerald; upper cleft leans warm solar gold
        float heightGold = smoothstep(-0.92, 0.92, vLocalPos.y);
        float goldMix = clamp(heightGold * 0.55 + n2 * 0.45 + crystalCracks * 0.35, 0.0, 1.0);

        vec3 deepMalachite = vec3(0.03, 0.32, 0.21);
        vec3 emeraldCore = uEmeraldColor * 1.25;
        vec3 goldCore = uGoldColor * 1.42;
        vec3 hotCenter = vec3(1.68, 1.54, 0.92);

        vec3 baseCol = mix(deepMalachite, emeraldCore, smoothstep(0.18, 0.72, n1));
        baseCol = mix(baseCol, goldCore, smoothstep(0.35, 0.85, goldMix));
        baseCol = mix(baseCol, hotCenter, smoothstep(0.68, 0.96, n1 * 0.65 + crystalCracks * 0.55));

        // Heartbeat tectonic pulse
        float beat = 0.82 + 0.18 * sin(uTime * (2.4 + uSurge * 3.5) - vLocalPos.y * 1.8);
        float drive = clamp(uEnergy, 0.3, 2.2) * (1.0 + uSurge * 0.78 + uPointerStrength * 0.48);

        // Sharp facet glints + blazing Fresnel mineral aura
        vec3 color = baseCol * (0.85 + 0.85 * rim) * beat * drive;
        color += mix(uEmeraldColor, uGoldColor, heightGold) * (rim * rim) * 0.65 * drive;

        // Keep HDR luminous for crisp selective bloom without blowing out facets
        color = clamp(color, vec3(0.0), vec3(2.35));
        gl_FragColor = vec4(color, 1.0);
      }
    `,
    side: THREE.FrontSide,
  });
}

function createEnergyBridgeMaterial(
  emeraldColor: THREE.Color,
  goldColor: THREE.Color
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uEnergy: { value: 1 },
      uSurge: { value: 0 },
      uPointerStrength: { value: 0 },
      uEmeraldColor: { value: emeraldColor.clone() },
      uGoldColor: { value: goldColor.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_NOISE_COMMON}
      uniform float uTime;
      uniform float uEnergy;
      uniform float uSurge;
      uniform float uPointerStrength;
      uniform vec3 uEmeraldColor;
      uniform vec3 uGoldColor;

      varying vec2 vUv;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      void main() {
        float endFade = smoothstep(0.0, 0.16, vUv.x) * (1.0 - smoothstep(0.84, 1.0, vUv.x));
        float edgeSoft = pow(max(abs(dot(normalize(vViewNormal), normalize(vViewDir))), 1e-4), 0.65);

        float flowSpeed = 1.9 + uSurge * 3.4;
        float stream = 0.5 + 0.5 * sin(vUv.x * 16.0 - uTime * flowSpeed + vUv.y * 6.28318);
        float turb = fbm2(vec2(vUv.x * 5.0 - uTime * 1.4, vUv.y * 3.0)) * 0.5 + 0.5;
        float corePulse = smoothstep(0.20, 0.88, stream * 0.65 + turb * 0.55);

        vec3 col = mix(uEmeraldColor * 1.15, uGoldColor * 1.38, smoothstep(0.25, 0.82, vUv.x * 0.5 + turb * 0.6));
        col += vec3(0.55, 0.50, 0.25) * smoothstep(0.75, 0.98, corePulse);

        float drive = clamp(uEnergy, 0.25, 2.2) * (0.72 + uSurge * 0.92 + uPointerStrength * 0.55);
        float alpha = endFade * edgeSoft * (0.28 + 0.72 * corePulse) * clamp(drive * 0.65, 0.0, 0.95);

        gl_FragColor = vec4(col * (0.95 + 0.65 * drive), alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

function createCleftAuraMaterial(
  primaryColor: THREE.Color,
  secondaryColor: THREE.Color
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uEnergy: { value: 1 },
      uSurge: { value: 0 },
      uPointerStrength: { value: 0 },
      uColorA: { value: primaryColor.clone() },
      uColorB: { value: secondaryColor.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalPos;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      void main() {
        vLocalPos = position;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_NOISE_COMMON}
      uniform float uTime;
      uniform float uEnergy;
      uniform float uSurge;
      uniform float uPointerStrength;
      uniform vec3 uColorA;
      uniform vec3 uColorB;

      varying vec3 vLocalPos;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      void main() {
        float ndotv = clamp(abs(dot(normalize(vViewNormal), normalize(vViewDir))), 0.0, 1.0);
        // Ultra-soft edge fade so the glow has zero visible geometric silhouette
        float softVol = pow(max(ndotv, 1e-4), 2.35);

        float swirl = fbm3(vLocalPos * 2.2 + vec3(uTime * 0.25, -uTime * 0.35, uTime * 0.18)) * 0.5 + 0.5;
        vec3 col = mix(uColorA, uColorB, smoothstep(0.25, 0.80, swirl));

        float pulse = 0.84 + 0.16 * sin(uTime * (2.0 + uSurge * 2.8));
        float drive = clamp(uEnergy, 0.25, 2.2) * (1.0 + uSurge * 0.85 + uPointerStrength * 0.45);
        float alpha = softVol * (0.16 + 0.22 * swirl) * pulse * clamp(drive * 0.55, 0.0, 0.52);

        gl_FragColor = vec4(col * (1.0 + 0.45 * drive), alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
}

// ---------------------------------------------------------------------------
// Public Sub-Module Factory
// ---------------------------------------------------------------------------

interface SplinterInstance {
  mesh: THREE.Mesh;
  cleft: 1 | 2;
  orbitAngle: number;
  orbitRadius: number;
  baseY: number;
  phase: number;
  speed: number;
  tiltX: number;
  tiltZ: number;
  tierMin: QualityTier;
}

export function createEarthMonolith(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'earth-monolith';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const emeraldColor = new THREE.Color(ELEMENT_COLORS.earth.primary); // #34d399
  const goldColor = new THREE.Color(ELEMENT_COLORS.earth.gold); // #f5b942
  const mossColor = new THREE.Color(ELEMENT_COLORS.earth.moss); // #1e6b4a

  // Shared uniforms for basalt monolith & splinters (single compiled PBR program)
  const stoneUniforms: StoneUniforms = {
    uTime: { value: 0 },
    uEnergy: { value: 1 },
    uSurge: { value: 0 },
    uPointerWorld: { value: new THREE.Vector3(0, -100, 0) },
    uPointerStrength: { value: 0 },
    uRuneNormal: { value: ctx.textures.runeNormal },
    uEmeraldColor: { value: emeraldColor },
    uGoldColor: { value: goldColor },
    uMossColor: { value: mossColor },
  };

  const stoneMat = createMonolithStoneMaterial(ctx, stoneUniforms);
  materials.push(stoneMat);

  // 1. Lower Anchor Base (y = 0.86 .. ~2.68, rooted firmly into summit bedrock)
  const basePivot = new THREE.Group();
  basePivot.name = 'monolith-base';

  const baseGeom = buildMonolithSegment({
    segmentId: 0.0,
    rings: 12,
    bottomMode: 'flat',
    topMode: 'shear1',
  });
  geometries.push(baseGeom);
  const baseMesh = new THREE.Mesh(baseGeom, stoneMat);
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  basePivot.add(baseMesh);

  const buttressGeom = buildBasalButtresses();
  geometries.push(buttressGeom);
  const buttressMesh = new THREE.Mesh(buttressGeom, stoneMat);
  buttressMesh.castShadow = true;
  buttressMesh.receiveShadow = true;
  basePivot.add(buttressMesh);

  group.add(basePivot);

  // 2. Hovering Fractured Mid-Section (y = ~2.75 .. ~4.15, gently levitating & breathing)
  const midPivot = new THREE.Group();
  midPivot.name = 'monolith-mid';
  midPivot.position.set(0, MID_REST_Y, 0);

  const midGeom = buildMonolithSegment({
    segmentId: 1.0,
    rings: 10,
    bottomMode: 'shear1',
    topMode: 'shear2',
  });
  geometries.push(midGeom);
  const midMesh = new THREE.Mesh(midGeom, stoneMat);
  midMesh.castShadow = true;
  midMesh.receiveShadow = true;
  midPivot.add(midMesh);

  group.add(midPivot);

  // 3. Floating Crown Apex (y = ~4.32 .. 5.65, gently counter-breathing)
  const crownPivot = new THREE.Group();
  crownPivot.name = 'monolith-crown';
  crownPivot.position.set(0, CROWN_REST_Y, 0);

  const crownGeom = buildMonolithSegment({
    segmentId: 2.0,
    rings: 10,
    bottomMode: 'shear2',
    topMode: 'apex',
  });
  geometries.push(crownGeom);
  const crownMesh = new THREE.Mesh(crownGeom, stoneMat);
  crownMesh.castShadow = true;
  crownMesh.receiveShadow = true;
  crownPivot.add(crownMesh);

  group.add(crownPivot);

  // 4. Blazing Emerald-Gold Mineral Heart Core glowing inside both diagonal clefts
  const heartGeom = buildMineralHeartGeometry();
  geometries.push(heartGeom);
  const heartMat = createMineralHeartMaterial(emeraldColor, goldColor);
  materials.push(heartMat);

  const heartMesh = new THREE.Mesh(heartGeom, heartMat);
  heartMesh.name = 'monolith-mineral-heart';
  heartMesh.position.set(0, HEART_REST_CENTER_Y, 0);
  heartMesh.castShadow = false;
  heartMesh.receiveShadow = false;
  group.add(heartMesh);

  // 4b. Inner orbiting glowing crystal-heart prisms suspended right inside both clefts
  interface HeartJewel {
    mesh: THREE.Mesh;
    cleft: 1 | 2;
    angle: number;
    radius: number;
    speed: number;
    phase: number;
  }
  const heartJewelGeom = buildCleavedSplinterGeometry(7.31, 0.045, 0.11, 0.045, 1.0);
  geometries.push(heartJewelGeom);
  const heartJewels: HeartJewel[] = [];
  const jewelSpecs: readonly { cleft: 1 | 2; angle: number; radius: number; speed: number; phase: number }[] = [
    { cleft: 1, angle: 0.45, radius: 0.50, speed: 0.42, phase: 0.0 },
    { cleft: 1, angle: 3.59, radius: 0.50, speed: 0.42, phase: 2.4 },
    { cleft: 2, angle: 1.92, radius: 0.38, speed: -0.52, phase: 1.1 },
    { cleft: 2, angle: 5.06, radius: 0.38, speed: -0.52, phase: 4.0 },
  ];
  for (let i = 0; i < jewelSpecs.length; i++) {
    const js = jewelSpecs[i];
    const m = new THREE.Mesh(heartJewelGeom, heartMat);
    m.castShadow = false;
    m.receiveShadow = false;
    const jx = Math.cos(js.angle) * js.radius;
    const jz = Math.sin(js.angle) * js.radius;
    const jy =
      js.cleft === 1
        ? shearPlane1(jx, jz) + MID_REST_Y * 0.5
        : shearPlane2(jx, jz) + (MID_REST_Y + CROWN_REST_Y) * 0.5;
    m.position.set(jx, jy, jz);
    group.add(m);
    heartJewels.push({
      mesh: m,
      cleft: js.cleft,
      angle: js.angle,
      radius: js.radius,
      speed: js.speed,
      phase: js.phase,
    });
  }

  // 5. Living Tectonic Energy Bridges arching across both diagonal clefts
  const bridgeMat = createEnergyBridgeMaterial(emeraldColor, goldColor);
  materials.push(bridgeMat);

  const cleft1BridgesGroup = new THREE.Group();
  cleft1BridgesGroup.position.set(0, CLEFT1_REST_CENTER_Y, 0);
  const cleft2BridgesGroup = new THREE.Group();
  cleft2BridgesGroup.position.set(0, CLEFT2_REST_CENTER_Y, 0);
  const secondaryBridges: THREE.Mesh[] = [];

  for (let i = 0; i < 4; i++) {
    const g1 = buildCleftBridgeGeometry(1, i, 4);
    geometries.push(g1);
    const m1 = new THREE.Mesh(g1, bridgeMat);
    m1.renderOrder = 3;
    cleft1BridgesGroup.add(m1);
    if (i % 2 === 1) secondaryBridges.push(m1);

    const g2 = buildCleftBridgeGeometry(2, i, 4);
    geometries.push(g2);
    const m2 = new THREE.Mesh(g2, bridgeMat);
    m2.renderOrder = 3;
    cleft2BridgesGroup.add(m2);
    if (i % 2 === 1) secondaryBridges.push(m2);
  }
  group.add(cleft1BridgesGroup);
  group.add(cleft2BridgesGroup);

  // 6. Soft Volumetric Cleft Radiance Halos tilted cleanly along both diagonal shear planes
  const auraGeom = new THREE.SphereGeometry(1.0, 20, 14);
  geometries.push(auraGeom);

  const auraLowerMat = createCleftAuraMaterial(emeraldColor, goldColor);
  const auraUpperMat = createCleftAuraMaterial(goldColor, emeraldColor);
  materials.push(auraLowerMat, auraUpperMat);

  const auraLower = new THREE.Mesh(auraGeom, auraLowerMat);
  auraLower.position.set(0, CLEFT1_REST_CENTER_Y, 0);
  auraLower.scale.set(0.92, 0.25, 0.92);
  // Align oblate aura plane with Shear Plane 1 (+0.27*x + 0.14*z)
  auraLower.rotation.set(-0.14, 0, 0.26);
  auraLower.renderOrder = 4;
  group.add(auraLower);

  const auraUpper = new THREE.Mesh(auraGeom, auraUpperMat);
  auraUpper.position.set(0, CLEFT2_REST_CENTER_Y, 0);
  auraUpper.scale.set(0.75, 0.22, 0.75);
  // Align oblate aura plane with Shear Plane 2 (-0.26*x - 0.11*z)
  auraUpper.rotation.set(0.11, 0, -0.25);
  auraUpper.renderOrder = 4;
  group.add(auraUpper);

  // 7. Magnetically Suspended Cleaved Tectonic Splinter Shards flanking the rifts (r <= 1.15m)
  const splinters: SplinterInstance[] = [];
  const splinterSpecs: readonly {
    cleft: 1 | 2;
    angle: number;
    radius: number;
    size: [number, number, number];
    phase: number;
    speed: number;
    tierMin: QualityTier;
  }[] = [
    { cleft: 1, angle: 0.75, radius: 0.98, size: [0.10, 0.14, 0.08], phase: 0.2, speed: 0.16, tierMin: 'balanced' },
    { cleft: 1, angle: 2.25, radius: 1.02, size: [0.11, 0.16, 0.09], phase: 1.8, speed: -0.14, tierMin: 'balanced' },
    { cleft: 1, angle: 3.85, radius: 0.96, size: [0.09, 0.12, 0.07], phase: 3.4, speed: 0.19, tierMin: 'high' },
    { cleft: 1, angle: 5.35, radius: 1.00, size: [0.08, 0.11, 0.08], phase: 5.0, speed: -0.17, tierMin: 'high' },
    { cleft: 2, angle: 1.35, radius: 0.84, size: [0.085, 0.13, 0.07], phase: 0.9, speed: -0.21, tierMin: 'balanced' },
    { cleft: 2, angle: 2.95, radius: 0.88, size: [0.09, 0.14, 0.075], phase: 2.6, speed: 0.18, tierMin: 'balanced' },
    { cleft: 2, angle: 4.55, radius: 0.82, size: [0.075, 0.11, 0.065], phase: 4.1, speed: -0.22, tierMin: 'high' },
    { cleft: 2, angle: 5.95, radius: 0.86, size: [0.08, 0.10, 0.065], phase: 5.6, speed: 0.20, tierMin: 'ultra' },
  ];

  for (let i = 0; i < splinterSpecs.length; i++) {
    const sp = splinterSpecs[i];
    const g = buildCleavedSplinterGeometry(
      i + 1.37,
      sp.size[0],
      sp.size[1],
      sp.size[2],
      sp.cleft === 1 ? 1.0 : 2.0
    );
    geometries.push(g);
    const mesh = new THREE.Mesh(g, stoneMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const sx = Math.cos(sp.angle) * sp.radius;
    const sz = Math.sin(sp.angle) * sp.radius;
    const baseY =
      sp.cleft === 1
        ? shearPlane1(sx, sz) + MID_REST_Y * 0.52
        : shearPlane2(sx, sz) + (MID_REST_Y + CROWN_REST_Y) * 0.52;

    mesh.position.set(sx, baseY, sz);
    group.add(mesh);

    splinters.push({
      mesh,
      cleft: sp.cleft,
      orbitAngle: sp.angle,
      orbitRadius: sp.radius,
      baseY,
      phase: sp.phase,
      speed: sp.speed,
      tiltX: 0.25 * Math.sin(i * 2.1),
      tiltZ: 0.25 * Math.cos(i * 1.7),
      tierMin: sp.tierMin,
    });
  }

  // Quality tier visibility management
  const applyQuality = (quality: QualityTier): void => {
    const rank = quality === 'balanced' ? 0 : quality === 'high' ? 1 : 2;
    for (let i = 0; i < splinters.length; i++) {
      const sp = splinters[i];
      const spRank =
        sp.tierMin === 'balanced' ? 0 : sp.tierMin === 'high' ? 1 : 2;
      sp.mesh.visible = rank >= spRank;
    }
    const showSecondaryBridges = rank >= 1;
    for (let i = 0; i < secondaryBridges.length; i++) {
      secondaryBridges[i].visible = showSecondaryBridges;
    }
  };
  applyQuality(ctx.quality);

  // Pre-allocated scratch state for zero per-frame heap allocations
  const _localPtr = new THREE.Vector3();
  let smoothPointerProx = 0.0;
  let currentQuality: QualityTier = ctx.quality;

  const update = (state: ElementUpdateState): void => {
    if (state.quality !== currentQuality) {
      currentQuality = state.quality;
      applyQuality(state.quality);
    }

    const t = state.time;
    const dt = Math.min(Math.max(state.dt, 0.0), 0.1);
    const intensity = Math.max(0.2, state.intensity);
    const surge = clamp01(state.surge);

    // Compute smooth local pointer proximity without allocations
    let targetPtrProx = 0.0;
    if (state.pointer.active) {
      _localPtr.copy(state.pointer.worldPos);
      group.worldToLocal(_localPtr);
      const horizDist = Math.hypot(_localPtr.x, _localPtr.z);
      const prox = 1.0 - smoothstep(0.6, 4.4, horizDist);
      targetPtrProx = prox * clamp01(state.pointer.strength);
      stoneUniforms.uPointerWorld.value.copy(state.pointer.worldPos);
    } else {
      stoneUniforms.uPointerWorld.value.set(0, -100, 0);
    }
    const ptrBlend = 1.0 - Math.exp(-dt * 6.0);
    smoothPointerProx += (targetPtrProx - smoothPointerProx) * ptrBlend;

    // Update shared stone shader uniforms
    stoneUniforms.uTime.value = t;
    stoneUniforms.uEnergy.value = intensity;
    stoneUniforms.uSurge.value = surge;
    stoneUniforms.uPointerStrength.value = smoothPointerProx;

    // Update mineral heart, energy bridges, and volumetric cleft aura uniforms
    heartMat.uniforms.uTime.value = t;
    heartMat.uniforms.uEnergy.value = intensity;
    heartMat.uniforms.uSurge.value = surge;
    heartMat.uniforms.uPointerStrength.value = smoothPointerProx;

    bridgeMat.uniforms.uTime.value = t;
    bridgeMat.uniforms.uEnergy.value = intensity;
    bridgeMat.uniforms.uSurge.value = surge;
    bridgeMat.uniforms.uPointerStrength.value = smoothPointerProx;

    auraLowerMat.uniforms.uTime.value = t;
    auraLowerMat.uniforms.uEnergy.value = intensity;
    auraLowerMat.uniforms.uSurge.value = surge;
    auraLowerMat.uniforms.uPointerStrength.value = smoothPointerProx;

    auraUpperMat.uniforms.uTime.value = t;
    auraUpperMat.uniforms.uEnergy.value = intensity;
    auraUpperMat.uniforms.uSurge.value = surge;
    auraUpperMat.uniforms.uPointerStrength.value = smoothPointerProx;

    // Deterministic seismic tectonic rumble when surge > 0.2
    const rumbleStrength =
      surge > 0.2 ? smoothstep(0.2, 1.0, surge) * 0.011 : 0.0;
    const rumbleX =
      rumbleStrength * (Math.sin(t * 37.0) * 0.65 + Math.cos(t * 53.0) * 0.35);
    const rumbleZ =
      rumbleStrength * (Math.cos(t * 41.0) * 0.65 + Math.sin(t * 59.0) * 0.35);
    const rumbleY = rumbleStrength * 0.45 * Math.sin(t * 47.0);

    // 1. Lower Anchor Base: rooted solidly, feels deep seismic tremor on surge
    basePivot.position.set(rumbleX * 0.55, rumbleY * 0.35, rumbleZ * 0.55);

    // 2. Hovering Mid-Section: majestic breathing levitation + gentle counter-precession
    const breathSpeed = 0.92 + surge * 0.45;
    const midBreath = Math.sin(t * breathSpeed) * (0.048 + 0.024 * intensity);
    const midLift =
      MID_REST_Y + midBreath + surge * 0.14 + smoothPointerProx * 0.055;
    midPivot.position.set(rumbleX * 0.95, midLift + rumbleY * 0.7, rumbleZ * 0.95);
    midPivot.rotation.set(
      Math.sin(t * 0.62 + 0.4) * (0.016 + surge * 0.012),
      Math.sin(t * 0.36) * (0.038 + surge * 0.032),
      Math.cos(t * 0.54 + 1.1) * (0.016 + surge * 0.012)
    );

    // 3. Floating Crown Apex: graceful counter-breathing phase + taller surge elevation
    const crownBreath =
      Math.sin(t * breathSpeed + Math.PI * 0.76) * (0.062 + 0.028 * intensity);
    const crownLift =
      CROWN_REST_Y + crownBreath + surge * 0.28 + smoothPointerProx * 0.10;
    crownPivot.position.set(
      -rumbleX * 1.1,
      crownLift - rumbleY * 0.85,
      -rumbleZ * 1.1
    );
    crownPivot.rotation.set(
      Math.cos(t * 0.71 + 0.8) * (0.020 + surge * 0.015),
      -Math.sin(t * 0.41 + 0.5) * (0.048 + surge * 0.042),
      Math.sin(t * 0.58 + 2.0) * (0.020 + surge * 0.015)
    );

    // 4. Inner Mineral Heart locks mathematically into exact centers of both moving clefts
    const cleft1CenterY = CLEFT1_BASE_Y + midLift * 0.5;
    const cleft2CenterY = CLEFT2_BASE_Y + (midLift + crownLift) * 0.5;
    const heartCenterY = 0.5 * (cleft1CenterY + cleft2CenterY);
    const heartHalfSpan = 0.5 * (cleft2CenterY - cleft1CenterY);
    const heartScaleY = heartHalfSpan / HEART_REST_HALF_SPAN;
    const heartPulseXZ =
      1.0 +
      Math.sin(t * 2.1) * 0.025 +
      surge * 0.075 +
      smoothPointerProx * 0.045;
    heartMesh.position.set(0, heartCenterY, 0);
    heartMesh.scale.set(heartPulseXZ, heartScaleY, heartPulseXZ);
    heartMesh.rotation.y = t * (0.28 + surge * 0.55);

    // 4b. Inner crystalline heart-jewel prisms orbiting inside the two blazing clefts
    for (let i = 0; i < heartJewels.length; i++) {
      const hj = heartJewels[i];
      const ang = hj.angle + t * hj.speed * (1.0 + surge * 0.9);
      const jx = Math.cos(ang) * hj.radius;
      const jz = Math.sin(ang) * hj.radius;
      const basePlane =
        hj.cleft === 1
          ? shearPlane1(jx, jz) + midLift * 0.5
          : shearPlane2(jx, jz) + (midLift + crownLift) * 0.5;
      hj.mesh.position.set(
        jx,
        basePlane + Math.sin(t * 2.4 + hj.phase) * 0.028,
        jz
      );
      hj.mesh.rotation.set(
        0.22 * Math.sin(t * 1.4 + hj.phase),
        -ang + t * 0.8,
        0.22 * Math.cos(t * 1.3 + hj.phase)
      );
    }

    // 5. Energy bridges & volumetric cleft halos track & stretch seamlessly across the gaps
    const cleft1MidDelta = cleft1CenterY - CLEFT1_REST_CENTER_Y;
    const cleft2MidDelta = cleft2CenterY - CLEFT2_REST_CENTER_Y;
    const cleft1Gap = Math.max(0.14, midLift);
    const cleft2Gap = Math.max(0.14, crownLift - midLift);

    cleft1BridgesGroup.position.y = cleft1CenterY;
    cleft1BridgesGroup.scale.y = (cleft1Gap + 0.09) / (MID_REST_Y + 0.09);

    cleft2BridgesGroup.position.y = cleft2CenterY;
    cleft2BridgesGroup.scale.y =
      (cleft2Gap + 0.09) / (CROWN_REST_Y - MID_REST_Y + 0.09);

    auraLower.position.y = cleft1CenterY;
    const auraLowerPulse = 1.0 + surge * 0.18 + Math.sin(t * 1.8) * 0.04;
    auraLower.scale.set(
      0.92 * auraLowerPulse,
      0.25 * (cleft1Gap / MID_REST_Y),
      0.92 * auraLowerPulse
    );

    auraUpper.position.y = cleft2CenterY;
    const auraUpperPulse = 1.0 + surge * 0.22 + Math.cos(t * 2.1) * 0.04;
    auraUpper.scale.set(
      0.75 * auraUpperPulse,
      0.22 * (cleft2Gap / (CROWN_REST_Y - MID_REST_Y)),
      0.75 * auraUpperPulse
    );

    // 6. Floating cleaved tectonic splinters orbiting magnetically around the rifts
    for (let i = 0; i < splinters.length; i++) {
      const sp = splinters[i];
      if (!sp.mesh.visible) continue;
      const ang = sp.orbitAngle + t * sp.speed * (1.0 + surge * 0.85);
      // Keep outer radius strictly within r < 1.15m even at peak surge!
      const rad = Math.min(
        1.06,
        sp.orbitRadius + surge * 0.045 + Math.sin(t * 1.3 + sp.phase) * 0.02
      );
      const sx = Math.cos(ang) * rad;
      const sz = Math.sin(ang) * rad;
      const cleftDelta = sp.cleft === 1 ? cleft1MidDelta : cleft2MidDelta;
      const planeY =
        sp.cleft === 1
          ? shearPlane1(sx, sz) + MID_REST_Y * 0.52
          : shearPlane2(sx, sz) + (MID_REST_Y + CROWN_REST_Y) * 0.52;
      const bob = Math.sin(t * 1.55 + sp.phase) * 0.055;

      sp.mesh.position.set(sx, planeY + cleftDelta + bob, sz);
      sp.mesh.rotation.set(
        sp.tiltX + Math.sin(t * 0.85 + sp.phase) * 0.22,
        -ang + Math.PI * 0.5,
        sp.tiltZ + Math.cos(t * 0.92 + sp.phase) * 0.22
      );
    }
  };

  const setQuality = (quality: QualityTier): void => {
    currentQuality = quality;
    applyQuality(quality);
  };

  const dispose = (): void => {
    for (let i = 0; i < geometries.length; i++) {
      geometries[i].dispose();
    }
    for (let i = 0; i < materials.length; i++) {
      materials[i].dispose();
    }
    geometries.length = 0;
    materials.length = 0;
  };

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
