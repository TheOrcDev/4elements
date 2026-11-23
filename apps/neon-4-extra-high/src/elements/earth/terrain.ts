import * as THREE from 'three';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';

// ---------------------------------------------------------------------------
// Module-level scratch objects (strictly zero per-frame allocations)
// ---------------------------------------------------------------------------
const _scratchPointerLocal = new THREE.Vector3();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _faceNormal = new THREE.Vector3();

// ---------------------------------------------------------------------------
// Deterministic Seeded PRNG & Procedural 2D Noise Helpers
// ---------------------------------------------------------------------------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function hash2(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);

  return mix(mix(a, b, ux), mix(c, d, ux), uz);
}

function fbm2D(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(x * freq, z * freq);
    norm += amp;
    // Slight domain rotation between octaves avoids axis-aligned ridges
    const nx = x * 0.8 - z * 0.6;
    const nz = x * 0.6 + z * 0.8;
    x = nx + 13.7;
    z = nz - 7.3;
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum / norm;
}

function signedFbm2D(x: number, z: number, octaves = 4): number {
  return fbm2D(x, z, octaves) * 2.0 - 1.0;
}

function angularDelta(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// ---------------------------------------------------------------------------
// Geological Stratified Canyon Height & Fissure Field
// ---------------------------------------------------------------------------
interface TerrainSample {
  height: number;
  fissure: number;
  creviceBias: number;
}

const FISSURE_ANGLES = [-2.42, -0.84, 0.76, 2.04] as const;

function quantizeGeologicalTerrace(
  h: number,
  stepHeight: number,
  sharpness: number,
): number {
  const scaled = h / stepHeight;
  const idx = Math.floor(scaled);
  const f = scaled - idx;
  // Wide flat horizontal bedding shelf across [0..0.54], crisp steep cliff riser across [0.54..1.0]
  const t = clamp((f - 0.54) / 0.46, 0, 1);
  const smoothRiser = t * t * (3 - 2 * t);
  const crispRiser = Math.pow(smoothRiser, sharpness);
  return (idx + crispRiser) * stepHeight;
}

function evaluateCanyonTerrain(x: number, z: number): TerrainSample {
  const r = Math.hypot(x, z);
  const theta = Math.atan2(z, x);

  // Subtle organic horizontal warp so terrace contours curve like real eroded rock
  const warpScale = smoothstep(0.45, 1.55, r) * (1.0 - smoothstep(2.95, 3.32, r));
  const wx = x + signedFbm2D(x * 0.58 + 3.1, z * 0.58 - 4.7, 3) * 0.28 * warpScale;
  const wz = z + signedFbm2D(x * 0.58 - 9.2, z * 0.58 + 6.4, 3) * 0.28 * warpScale;
  const wr = Math.hypot(wx, wz);

  // Radial descent profile from elevated central mesa down to plinth anchor
  const radialNorm = clamp((wr - 1.15) / 2.08, 0, 1);
  const smoothSlope = 1.0 - smoothstep(0.0, 1.0, radialNorm);
  // Slight sculpted multi-tier curve: higher inner terrace, broader mid-canyon benches
  let rawH = 0.34 + 0.92 * Math.pow(smoothSlope, 0.88);

  // Asymmetric canyon amphitheatre:
  // Back rim bluffs (-Z arc, framing the monolith from both Overview & Earth close-up)
  const backBluff1 = Math.exp(-Math.pow(angularDelta(theta, -1.78) / 0.58, 2));
  const backBluff2 = Math.exp(-Math.pow(angularDelta(theta, -0.78) / 0.48, 2));
  const leftFlankBluff = Math.exp(-Math.pow(angularDelta(theta, -2.68) / 0.44, 2));
  const rimRingMask =
    smoothstep(1.20, 1.50, r) * (1.0 - smoothstep(1.95, 2.55, r));
  const bluffBoost =
    (backBluff1 * 0.42 + backBluff2 * 0.35 + leftFlankBluff * 0.28) * rimRingMask;

  // Front terraced gorge opening (+Z arc spanning Overview +70° and Earth Close-up +130°)
  const frontGorge = Math.exp(-Math.pow(angularDelta(theta, 1.82) / 0.52, 2));
  const gorgeMask =
    smoothstep(1.26, 1.55, r) * (1.0 - smoothstep(2.85, 3.22, r));
  const gorgeCarve = frontGorge * 0.14 * gorgeMask;

  // Medium-scale natural canyon ridge & gully relief
  const ridgeRelief =
    signedFbm2D(wx * 0.85, wz * 0.85, 4) *
    0.14 *
    smoothstep(1.18, 1.65, r) *
    (1.0 - smoothstep(2.90, 3.28, r));

  rawH += bluffBoost - gorgeCarve + ridgeRelief;

  // Apply crisp horizontal geological terrace quantization across the canyon slopes
  const terraced = quantizeGeologicalTerrace(rawH - 0.30, 0.275, 1.38) + 0.30;
  const terraceBlend =
    smoothstep(1.18, 1.48, r) * (1.0 - smoothstep(2.96, 3.26, r));
  let height = mix(rawH, terraced, 0.82 * terraceBlend);

  // Fine weathered rock bedding undulation
  const microStone =
    signedFbm2D(x * 2.6 + 11.4, z * 2.6 - 5.2, 3) *
    0.028 *
    (1.0 - smoothstep(2.95, 3.28, r));
  height += microStone;

  // Clear elevated central summit platform (r <= 1.25, y ~ 1.25) for Hero Monolith
  const summitMask = 1.0 - smoothstep(1.08, 1.38, r);
  const summitMicro = signedFbm2D(x * 2.2, z * 2.2, 2) * 0.018;
  // Subtle raised bedrock collar ring right at r ~ 1.18..1.32 framing the monolith base
  const socketCollar =
    Math.exp(-Math.pow((r - 1.22) / 0.12, 2)) *
    0.032 *
    (0.65 + 0.35 * Math.cos(theta * 5.0 + 0.6));
  const summitTarget = 1.245 + summitMicro + socketCollar;
  height = mix(height, summitTarget, summitMask);

  // 4 narrow geological tectonic fissure clefts radiating down from the monolith base
  let fissure = 0;
  const fissureRadial =
    smoothstep(0.88, 1.15, r) * (1.0 - smoothstep(2.15, 2.68, r));
  if (fissureRadial > 0.001) {
    const thetaBend = signedFbm2D(x * 1.35 + 4.1, z * 1.35 - 2.3, 3) * 0.16;
    for (let i = 0; i < FISSURE_ANGLES.length; i++) {
      const distAng = Math.abs(angularDelta(theta + thetaBend, FISSURE_ANGLES[i]));
      const arcDist = distAng * Math.max(r, 0.5);
      const cleft = Math.exp(-Math.pow(arcDist / 0.085, 2));
      if (cleft > fissure) fissure = cleft;
    }
    fissure *= fissureRadial;
    height -= fissure * 0.085;
  }

  // Smooth transition into carved octagonal plinth top deck (y = 0.34) around r = 3.05..3.28
  const plinthEdgeBlend = smoothstep(2.95, 3.28, r);
  height = mix(height, 0.315, plinthEdgeBlend);

  // Keep maximum canyon elevation cleanly inside target [0.2..1.65]
  height = clamp(height, 0.20, 1.64);

  // Crevice bias increases in fissures, cliff foot concavities, and outer plinth seam
  const plinthSeamAo = Math.exp(-Math.pow((r - 3.16) / 0.18, 2)) * 0.22;
  const creviceBias = clamp(fissure * 0.58 + plinthSeamAo, 0, 0.72);

  return { height, fissure, creviceBias };
}

// ---------------------------------------------------------------------------
// Dynamic Geometry Accumulation Buffer (for Clean Single-Draw-Call Batches)
// ---------------------------------------------------------------------------
interface GeoAccumulator {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
  geoData: number[]; // vec4(ao, strataPhase, mossBias, fissureMask)
}

function createAccumulator(): GeoAccumulator {
  return {
    positions: [],
    normals: [],
    uvs: [],
    colors: [],
    geoData: [],
  };
}

function pushVertex(
  acc: GeoAccumulator,
  px: number,
  py: number,
  pz: number,
  nx: number,
  ny: number,
  nz: number,
  u: number,
  v: number,
  cr: number,
  cg: number,
  cb: number,
  ao: number,
  strataPhase: number,
  mossBias: number,
  fissureMask: number,
): void {
  acc.positions.push(px, py, pz);
  acc.normals.push(nx, ny, nz);
  acc.uvs.push(u, v);
  acc.colors.push(cr, cg, cb);
  acc.geoData.push(ao, strataPhase, mossBias, fissureMask);
}

function computeTriplanarUV(
  px: number,
  py: number,
  pz: number,
  nx: number,
  ny: number,
  nz: number,
  scale = 0.58,
): [number, number] {
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  if (ay >= ax && ay >= az) {
    return [px * scale, pz * scale];
  }
  if (ax >= az) {
    return [pz * scale, py * scale];
  }
  return [px * scale, py * scale];
}

function pushFlatQuad(
  acc: GeoAccumulator,
  p0: readonly [number, number, number],
  p1: readonly [number, number, number],
  p2: readonly [number, number, number],
  p3: readonly [number, number, number],
  outwardHint: readonly [number, number, number],
  color: readonly [number, number, number],
  ao01: number,
  ao23: number,
  strataPhase: number,
  mossBias: number,
  uvScale = 0.65,
): void {
  _vA.set(p0[0], p0[1], p0[2]);
  _vB.set(p1[0], p1[1], p1[2]);
  _vC.set(p2[0], p2[1], p2[2]);
  _e1.subVectors(_vB, _vA);
  _e2.subVectors(_vC, _vA);
  _faceNormal.crossVectors(_e1, _e2);

  if (_faceNormal.lengthSq() < 1e-10) {
    return;
  }
  _faceNormal.normalize();

  const dotOut =
    _faceNormal.x * outwardHint[0] +
    _faceNormal.y * outwardHint[1] +
    _faceNormal.z * outwardHint[2];

  const flip = dotOut < 0;
  if (flip) {
    _faceNormal.negate();
  }

  const nx = _faceNormal.x;
  const ny = _faceNormal.y;
  const nz = _faceNormal.z;

  const verts: readonly [readonly [number, number, number], number][] = flip
    ? [
        [p0, ao01],
        [p3, ao23],
        [p2, ao23],
        [p0, ao01],
        [p2, ao23],
        [p1, ao01],
      ]
    : [
        [p0, ao01],
        [p1, ao01],
        [p2, ao23],
        [p0, ao01],
        [p2, ao23],
        [p3, ao23],
      ];

  for (let i = 0; i < verts.length; i++) {
    const [p, ao] = verts[i];
    const [u, v] = computeTriplanarUV(p[0], p[1], p[2], nx, ny, nz, uvScale);
    pushVertex(
      acc,
      p[0],
      p[1],
      p[2],
      nx,
      ny,
      nz,
      u,
      v,
      color[0],
      color[1],
      color[2],
      ao,
      strataPhase,
      mossBias,
      0.0,
    );
  }
}

function finalizeGeometry(acc: GeoAccumulator): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(acc.positions, 3),
  );
  geom.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute(acc.normals, 3),
  );
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uvs, 2));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(acc.colors, 3));
  geom.setAttribute(
    'aGeoData',
    new THREE.Float32BufferAttribute(acc.geoData, 4),
  );
  geom.computeBoundingSphere();
  geom.computeBoundingBox();
  return geom;
}

// ---------------------------------------------------------------------------
// 1. Heavy Carved Dark Granite/Basalt Octagonal Outer Plinth (r <= 3.68, h = 0.34)
// ---------------------------------------------------------------------------
function buildOctagonalPlinthGeometry(): THREE.BufferGeometry {
  const acc = createAccumulator();

  // A. Precision-beveled 64-segment circular stone plinth deck & recessed ley-line socket
  // Supports earth-lighting's glowing ley-line ring at (r = 3.45, y = 0.35) continuously 360°!
  interface ProfilePoint {
    r: number;
    y: number;
    ao: number;
    bright: number;
    moss: number;
  }

  const profile: readonly ProfilePoint[] = [
    { r: 3.60, y: 0.0, ao: 0.48, bright: 0.86, moss: 0.0 },
    { r: 3.60, y: 0.11, ao: 0.72, bright: 0.92, moss: 0.0 },
    { r: 3.55, y: 0.15, ao: 0.88, bright: 1.06, moss: 0.02 },
    { r: 3.55, y: 0.305, ao: 0.92, bright: 0.96, moss: 0.03 },
    { r: 3.515, y: 0.34, ao: 1.0, bright: 1.12, moss: 0.05 }, // crisp upper rim bevel
    { r: 3.485, y: 0.34, ao: 0.98, bright: 1.02, moss: 0.05 },
    { r: 3.478, y: 0.326, ao: 0.68, bright: 0.84, moss: 0.0 }, // carved ley-line rune channel
    { r: 3.422, y: 0.326, ao: 0.68, bright: 0.84, moss: 0.0 },
    { r: 3.415, y: 0.34, ao: 0.96, bright: 1.04, moss: 0.08 },
    { r: 3.16, y: 0.34, ao: 0.72, bright: 0.92, moss: 0.42 }, // mossy inner apron beneath canyon
    { r: 3.04, y: 0.24, ao: 0.55, bright: 0.82, moss: 0.25 },
  ];

  const radialSegs = 64;
  for (let s = 0; s < radialSegs; s++) {
    const a0 = (s / radialSegs) * Math.PI * 2;
    const a1 = ((s + 1) / radialSegs) * Math.PI * 2;
    const aMid = (a0 + a1) * 0.5;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    const cMid = Math.cos(aMid);
    const sMid = Math.sin(aMid);

    // Subtle ashlar stone block tonal variation every 4 segments
    const blockIdx = Math.floor(s / 4);
    const blockTint = 0.94 + hash2(blockIdx, 19.3) * 0.12;

    for (let k = 0; k < profile.length - 1; k++) {
      const pA = profile[k];
      const pB = profile[k + 1];

      const v0: [number, number, number] = [pA.r * c0, pA.y, pA.r * s0];
      const v1: [number, number, number] = [pA.r * c1, pA.y, pA.r * s1];
      const v2: [number, number, number] = [pB.r * c1, pB.y, pB.r * s1];
      const v3: [number, number, number] = [pB.r * c0, pB.y, pB.r * s0];

      // Outward tangent cross check: (dr, dy) rotated 90° outward
      const dr = pB.r - pA.r;
      const dy = pB.y - pA.y;
      const outR = dy;
      const outY = -dr;
      const hint: [number, number, number] = [
        cMid * outR,
        outY,
        sMid * outR,
      ];

      const br = ((pA.bright + pB.bright) * 0.5) * blockTint;
      const moss = (pA.moss + pB.moss) * 0.5;

      pushFlatQuad(
        acc,
        v0,
        v1,
        v2,
        v3,
        hint,
        [br * 0.96, br * 0.98, br * 1.02],
        pA.ao,
        pB.ao,
        blockIdx * 0.23,
        moss,
        0.72,
      );
    }
  }

  // B. 8 Heavy Carved Octagonal Basalt Corner Buttress Piers & Perimeter Facia Beams
  // Gives unmistakable monumental octagonal silhouette reaching r = 3.68 (<= 3.7)
  // while leaving r = 3.45, y = 0.35 completely unobstructed for the ley-line rune ring!
  const octCount = 8;
  for (let i = 0; i < octCount; i++) {
    const cornerAng = (i / octCount) * Math.PI * 2 + Math.PI / 8;
    const nextAng = ((i + 1) / octCount) * Math.PI * 2 + Math.PI / 8;
    const shade = 0.93 + hash2(i * 3.1, 7.7) * 0.13;
    const col: [number, number, number] = [
      shade * 0.94,
      shade * 0.97,
      shade * 1.03,
    ];
    const bevelCol: [number, number, number] = [
      shade * 1.06,
      shade * 1.08,
      shade * 1.12,
    ];

    // 1. Massive beveled corner buttress pier at cornerAng (r = 3.495..3.66, y = 0.0..0.34)
    const halfWBase = 0.46;
    const halfWTop = 0.38;
    const rInner = 3.495;
    const rOuterBase = 3.63;
    const rOuterMid = 3.595;
    const rOuterTop = 3.56;
    const yBase = 0.0;
    const yMid = 0.255;
    const yTop = 0.34;

    const dirX = Math.cos(cornerAng);
    const dirZ = Math.sin(cornerAng);
    const tanX = -dirZ;
    const tanZ = dirX;

    const pt = (
      rad: number,
      lat: number,
      y: number,
    ): [number, number, number] => [
      dirX * rad + tanX * lat,
      y,
      dirZ * rad + tanZ * lat,
    ];

    // Lower battered outer face
    const bBL = pt(rOuterBase, -halfWBase, yBase);
    const bBR = pt(rOuterBase, halfWBase, yBase);
    const bMR = pt(rOuterMid, halfWBase * 0.92, yMid);
    const bML = pt(rOuterMid, -halfWBase * 0.92, yMid);
    pushFlatQuad(
      acc,
      bBL,
      bBR,
      bMR,
      bML,
      [dirX, 0.2, dirZ],
      col,
      0.52,
      0.92,
      i * 0.37,
      0.02,
      0.75,
    );

    // Upper chamfered cornice face of pier
    const bTR = pt(rOuterTop, halfWTop, yTop);
    const bTL = pt(rOuterTop, -halfWTop, yTop);
    pushFlatQuad(
      acc,
      bML,
      bMR,
      bTR,
      bTL,
      [dirX * 0.7, 0.7, dirZ * 0.7],
      bevelCol,
      0.92,
      1.0,
      i * 0.37,
      0.06,
      0.75,
    );

    // Flat chiseled top cap of pier (stays outside r = 3.495 so ley-line ring at 3.45 is clear)
    const bIR = pt(rInner, halfWTop * 1.06, yTop);
    const bIL = pt(rInner, -halfWTop * 1.06, yTop);
    pushFlatQuad(
      acc,
      bTL,
      bTR,
      bIR,
      bIL,
      [0, 1, 0],
      bevelCol,
      0.98,
      0.96,
      i * 0.37,
      0.14,
      0.75,
    );

    // Left & Right side cheek walls of pier
    const bIBL = pt(rInner, -halfWBase * 1.02, yBase);
    const bIML = pt(rInner, -halfWBase * 0.98, yMid);
    pushFlatQuad(
      acc,
      bIBL,
      bBL,
      bML,
      bIML,
      [-tanX, 0.08, -tanZ],
      col,
      0.55,
      0.86,
      i * 0.37,
      0.02,
      0.75,
    );
    pushFlatQuad(
      acc,
      bIML,
      bML,
      bTL,
      bIL,
      [-tanX, 0.25, -tanZ],
      col,
      0.86,
      0.96,
      i * 0.37,
      0.04,
      0.75,
    );

    const bIBR = pt(rInner, halfWBase * 1.02, yBase);
    const bIMR = pt(rInner, halfWBase * 0.98, yMid);
    pushFlatQuad(
      acc,
      bBR,
      bIBR,
      bIMR,
      bMR,
      [tanX, 0.08, tanZ],
      col,
      0.55,
      0.86,
      i * 0.37,
      0.02,
      0.75,
    );
    pushFlatQuad(
      acc,
      bMR,
      bIMR,
      bIR,
      bTR,
      [tanX, 0.25, tanZ],
      col,
      0.86,
      0.96,
      i * 0.37,
      0.04,
      0.75,
    );

    // Subtle sculpted corner capstone boss sitting cleanly outside ley-line ring (r = 3.51..3.59, y = 0.336..0.354)
    const cW0 = 0.24;
    const cW1 = 0.17;
    const cY0 = 0.336;
    const cY1 = 0.354;
    const cB0 = pt(3.585, -cW0, cY0);
    const cB1 = pt(3.585, cW0, cY0);
    const cB2 = pt(3.51, cW0, cY0);
    const cB3 = pt(3.51, -cW0, cY0);
    const cT0 = pt(3.57, -cW1, cY1);
    const cT1 = pt(3.57, cW1, cY1);
    const cT2 = pt(3.522, cW1, cY1);
    const cT3 = pt(3.522, -cW1, cY1);
    pushFlatQuad(acc, cB0, cB1, cT1, cT0, [dirX, 0.3, dirZ], bevelCol, 0.85, 1.0, i * 0.5, 0.04, 0.8);
    pushFlatQuad(acc, cB1, cB2, cT2, cT1, [tanX, 0.3, tanZ], col, 0.85, 1.0, i * 0.5, 0.04, 0.8);
    pushFlatQuad(acc, cB2, cB3, cT3, cT2, [-dirX, 0.3, -dirZ], col, 0.85, 1.0, i * 0.5, 0.04, 0.8);
    pushFlatQuad(acc, cB3, cB0, cT0, cT3, [-tanX, 0.3, -tanZ], col, 0.85, 1.0, i * 0.5, 0.04, 0.8);
    pushFlatQuad(acc, cT0, cT1, cT2, cT3, [0, 1, 0], bevelCol, 1.0, 1.0, i * 0.5, 0.12, 0.8);

    // 2. Straight octagonal perimeter stone plinth beam connecting corner i to corner i+1
    // Forms crisp flat architectural octagonal walls around the lower base (y = 0.0..0.24)
    const spanA = cornerAng + 0.12;
    const spanB = nextAng - 0.12;
    const midChordAng = (cornerAng + nextAng) * 0.5;
    const outNX = Math.cos(midChordAng);
    const outNZ = Math.sin(midChordAng);

    const beamOutBaseR = 3.605;
    const beamOutTopR = 3.555;
    const beamInR = 3.45;
    const beamH = 0.235;
    const beamBevelY = 0.185;

    const p0B: [number, number, number] = [
      Math.cos(spanA) * beamOutBaseR,
      0.0,
      Math.sin(spanA) * beamOutBaseR,
    ];
    const p1B: [number, number, number] = [
      Math.cos(spanB) * beamOutBaseR,
      0.0,
      Math.sin(spanB) * beamOutBaseR,
    ];
    const p1M: [number, number, number] = [
      Math.cos(spanB) * beamOutBaseR * 0.992,
      beamBevelY,
      Math.sin(spanB) * beamOutBaseR * 0.992,
    ];
    const p0M: [number, number, number] = [
      Math.cos(spanA) * beamOutBaseR * 0.992,
      beamBevelY,
      Math.sin(spanA) * beamOutBaseR * 0.992,
    ];
    const p1T: [number, number, number] = [
      Math.cos(spanB) * beamOutTopR,
      beamH,
      Math.sin(spanB) * beamOutTopR,
    ];
    const p0T: [number, number, number] = [
      Math.cos(spanA) * beamOutTopR,
      beamH,
      Math.sin(spanA) * beamOutTopR,
    ];
    const p1I: [number, number, number] = [
      Math.cos(spanB) * beamInR,
      beamH,
      Math.sin(spanB) * beamInR,
    ];
    const p0I: [number, number, number] = [
      Math.cos(spanA) * beamInR,
      beamH,
      Math.sin(spanA) * beamInR,
    ];

    pushFlatQuad(
      acc,
      p0B,
      p1B,
      p1M,
      p0M,
      [outNX, 0.05, outNZ],
      col,
      0.48,
      0.86,
      i * 0.41 + 1.2,
      0.0,
      0.7,
    );
    pushFlatQuad(
      acc,
      p0M,
      p1M,
      p1T,
      p0T,
      [outNX * 0.7, 0.7, outNZ * 0.7],
      bevelCol,
      0.88,
      0.98,
      i * 0.41 + 1.2,
      0.05,
      0.7,
    );
    pushFlatQuad(
      acc,
      p0T,
      p1T,
      p1I,
      p0I,
      [0, 1, 0],
      bevelCol,
      0.95,
      0.80,
      i * 0.41 + 1.2,
      0.10,
      0.7,
    );
  }

  return finalizeGeometry(acc);
}

// ---------------------------------------------------------------------------
// 2. High-Detail Displaced Stratified Canyon Bedrock Mound
// ---------------------------------------------------------------------------
function buildStratifiedCanyonGeometry(): THREE.BufferGeometry {
  const radialSegs = 144;
  const ringCount = 56; // rings 1..ringCount (plus center vertex 0, plus closed skirt ring)
  const totalRings = ringCount + 1; // last ring is clean closed foundation skirt tucked inside plinth

  // Non-uniform radial distribution concentrating extra rings across the stepped cliff ledges
  const radii: number[] = [];
  for (let i = 1; i <= ringCount; i++) {
    const t = i / ringCount;
    // Slight S-density weighting putting crisp detail on r = 1.1..3.25
    const r = 3.28 * Math.pow(t, 0.92);
    radii.push(r);
  }
  radii.push(3.31); // tucked skirt ring inside plinth at y = 0.14

  const vertCount = 1 + totalRings * radialSegs;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);
  const geoData = new Float32Array(vertCount * 4);

  // Center vertex (index 0)
  const centerSample = evaluateCanyonTerrain(0, 0);
  positions[0] = 0;
  positions[1] = centerSample.height;
  positions[2] = 0;
  uvs[0] = 0;
  uvs[1] = 0;
  colors[0] = 0.95;
  colors[1] = 0.95;
  colors[2] = 0.94;
  geoData[0] = 0.92;
  geoData[1] = 0.0;
  geoData[2] = 0.45; // slight subtle moss on summit stone
  geoData[3] = 0.0;

  // Store grid heights for radial strata shelf undercut & neighbor-based crevice AO
  const ringHeights = new Float32Array(totalRings * radialSegs);
  const ringFissures = new Float32Array(totalRings * radialSegs);
  const ringCrevice = new Float32Array(totalRings * radialSegs);

  for (let rIdx = 0; rIdx < totalRings; rIdx++) {
    const baseR = radii[rIdx];
    const isSkirt = rIdx === totalRings - 1;

    for (let s = 0; s < radialSegs; s++) {
      const theta = (s / radialSegs) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const x = baseR * cosT;
      const z = baseR * sinT;

      const sample = evaluateCanyonTerrain(x, z);
      const y = isSkirt ? 0.14 : sample.height;
      const gridIdx = rIdx * radialSegs + s;
      ringHeights[gridIdx] = y;
      ringFissures[gridIdx] = isSkirt ? 0 : sample.fissure;
      ringCrevice[gridIdx] = isSkirt ? 0.6 : sample.creviceBias;

      // 3D horizontal geological strata shelf protrusion/undercut on sloped cliffs!
      // Gives real physical stepped rock bands that catch grazing shadows & highlights.
      let finalR = baseR;
      if (!isSkirt && baseR > 1.15 && baseR < 3.16) {
        const strataWave =
          Math.sin(y * 19.5 + signedFbm2D(x * 1.1, z * 1.1, 2) * 1.4) * 0.65 +
          Math.sin(y * 37.0 + theta * 2.0) * 0.35;
        const slopeFade =
          smoothstep(1.15, 1.45, baseR) * (1.0 - smoothstep(2.90, 3.16, baseR));
        finalR = clamp(baseR + strataWave * 0.032 * slopeFade, 0.2, 3.27);
      }

      const vIdx = 1 + gridIdx;
      const px = finalR * cosT;
      const pz = finalR * sinT;
      positions[vIdx * 3] = px;
      positions[vIdx * 3 + 1] = y;
      positions[vIdx * 3 + 2] = pz;

      // Smooth planar + radial-height UV mapping for crisp bumpMap derivatives
      uvs[vIdx * 2] = px * 0.62;
      uvs[vIdx * 2 + 1] = pz * 0.62 + y * 0.48;
    }
  }

  // Build properly CCW (+Y upward normal) triangle index buffer
  const indices: number[] = [];

  // Center fan: (0, next, curr) gives (a_{j+1} - c) x (a_j - c) = +Y
  for (let s = 0; s < radialSegs; s++) {
    const sNext = (s + 1) % radialSegs;
    indices.push(0, 1 + sNext, 1 + s);
  }

  // Ring strips: for a=(r,s), b=(r+1,s), c=(r+1,s+1), d=(r,s+1)
  // (a, d, b) and (b, d, c) produce strictly outward/upward normals!
  for (let rIdx = 0; rIdx < totalRings - 1; rIdx++) {
    const rowA = 1 + rIdx * radialSegs;
    const rowB = 1 + (rIdx + 1) * radialSegs;
    for (let s = 0; s < radialSegs; s++) {
      const sNext = (s + 1) % radialSegs;
      const a = rowA + s;
      const b = rowB + s;
      const c = rowB + sNext;
      const d = rowA + sNext;
      indices.push(a, d, b, b, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();

  const normAttr = geom.getAttribute('normal') as THREE.BufferAttribute;

  // Compute geological crevice Ambient Occlusion, vertex color nuance, and moss bias
  for (let rIdx = 0; rIdx < totalRings; rIdx++) {
    const baseR = radii[rIdx];
    const isSkirt = rIdx === totalRings - 1;
    const prevR = Math.max(0, rIdx - 1);
    const nextR = Math.min(totalRings - 2, rIdx + 1);

    for (let s = 0; s < radialSegs; s++) {
      const gridIdx = rIdx * radialSegs + s;
      const vIdx = 1 + gridIdx;
      const px = positions[vIdx * 3];
      const py = positions[vIdx * 3 + 1];
      const pz = positions[vIdx * 3 + 2];
      const ny = normAttr.getY(vIdx);

      // Local concavity check: if neighbors sit higher than this vertex, darken crevice AO
      const sPrev = (s + radialSegs - 1) % radialSegs;
      const sNext = (s + 1) % radialSegs;
      const hIn = ringHeights[prevR * radialSegs + s];
      const hOut = ringHeights[nextR * radialSegs + s];
      const hLeft = ringHeights[rIdx * radialSegs + sPrev];
      const hRight = ringHeights[rIdx * radialSegs + sNext];
      const neighborAvg = (hIn + hOut + hLeft + hRight) * 0.25;
      const concavity = clamp((neighborAvg - py) * 5.2, 0, 1);

      const crevice = ringCrevice[gridIdx];
      const fissure = ringFissures[gridIdx];

      // Darken cliff bases & recessed undercuts naturally; keep elevated ledges bright
      const elevationAo = mix(0.68, 1.0, smoothstep(0.28, 1.18, py));
      const ao = isSkirt
        ? 0.35
        : clamp(elevationAo * (1.0 - concavity * 0.42 - crevice * 0.45), 0.28, 1.0);

      // Warm/cool mineral tint variation in linear vertex color (around 0.86..1.12)
      const mineralNoise = fbm2D(px * 1.15 + 5.3, pz * 1.15 - 3.9, 3);
      const ridgeHighlight = clamp((py - neighborAvg) * 3.0, 0, 0.14);
      const cr = mix(0.92, 1.10, mineralNoise) + ridgeHighlight;
      const cg = mix(0.90, 1.03, mineralNoise) + ridgeHighlight * 0.85;
      const cb = mix(0.88, 0.99, 1.0 - mineralNoise) + ridgeHighlight * 0.6;

      colors[vIdx * 3] = cr;
      colors[vIdx * 3 + 1] = cg;
      colors[vIdx * 3 + 2] = cb;

      // Lush moss strongest on flat terraced shelves (r = 1.25..3.15), suppressed in glowing fissures
      const shelfZone =
        smoothstep(1.05, 1.50, baseR) * (1.0 - smoothstep(3.05, 3.27, baseR));
      const summitMoss = (1.0 - smoothstep(0.85, 1.25, baseR)) * 0.42;
      const mossBias = isSkirt
        ? 0.0
        : clamp((0.35 + 0.78 * shelfZone + summitMoss) * (1.0 - fissure * 0.95), 0, 1.15);

      // Slightly stronger strata phase offset on cliff faces for dramatic geology
      const strataPhase =
        signedFbm2D(px * 0.45 - 2.1, pz * 0.45 + 7.4, 2) * 0.35 +
        (1.0 - clamp(ny, 0, 1)) * 0.08;

      geoData[vIdx * 4] = ao;
      geoData[vIdx * 4 + 1] = strataPhase;
      geoData[vIdx * 4 + 2] = mossBias;
      geoData[vIdx * 4 + 3] = fissure;
    }
  }

  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.setAttribute('aGeoData', new THREE.BufferAttribute(geoData, 4));
  geom.computeBoundingSphere();
  geom.computeBoundingBox();

  return geom;
}

// ---------------------------------------------------------------------------
// 3. Plane-Clipped Angular Stratified Rock Outcrops & Talus Scree Generator
// ---------------------------------------------------------------------------
interface RockSpec {
  x: number;
  z: number;
  yOffset: number;
  sx: number;
  sy: number;
  sz: number;
  rotY: number;
  tiltX: number;
  tiltZ: number;
  seed: number;
  mossBias: number;
  strataPhase: number;
  warmth: number;
  tabularTop: boolean;
}

interface CleavagePlane {
  nx: number;
  ny: number;
  nz: number;
  dist: number;
}

// Reusable base icosahedron vertex buffer (created once inside build function & disposed immediately)
function appendAngularRock(
  acc: GeoAccumulator,
  basePositions: Float32Array,
  spec: RockSpec,
): void {
  const rand = mulberry32(spec.seed);

  // Build deterministic geological fracture cleavage planes (flat tabular top + steep angular sides)
  const planes: CleavagePlane[] = [];

  // Crisp flat or gently sloping top bedding plane
  const topTiltAng = rand() * Math.PI * 2;
  const topTiltMag = spec.tabularTop ? 0.04 + rand() * 0.14 : 0.12 + rand() * 0.25;
  {
    const nx = Math.cos(topTiltAng) * topTiltMag;
    const nz = Math.sin(topTiltAng) * topTiltMag;
    const ny = Math.sqrt(Math.max(0.01, 1 - nx * nx - nz * nz));
    planes.push({
      nx,
      ny,
      nz,
      dist: spec.tabularTop ? 0.52 + rand() * 0.16 : 0.62 + rand() * 0.18,
    });
  }

  // Flat underside anchor cleavage
  planes.push({ nx: 0, ny: -1, nz: 0, dist: 0.72 + rand() * 0.14 });

  // 7–10 steep angular vertical/diagonal cleavage planes carving razor-sharp facets
  const sidePlaneCount = 7 + Math.floor(rand() * 4);
  for (let p = 0; p < sidePlaneCount; p++) {
    const a = (p / sidePlaneCount) * Math.PI * 2 + (rand() - 0.5) * 0.42;
    const ny = -0.18 + rand() * 0.56;
    const horiz = Math.sqrt(Math.max(0.05, 1 - ny * ny));
    planes.push({
      nx: Math.cos(a) * horiz,
      ny,
      nz: Math.sin(a) * horiz,
      dist: 0.56 + rand() * 0.26,
    });
  }

  // Optional oblique shoulder shelf plane creating a stepped double-tier rock silhouette
  const shelfAng = rand() * Math.PI * 2;
  planes.push({
    nx: Math.cos(shelfAng) * 0.55,
    ny: 0.835,
    nz: Math.sin(shelfAng) * 0.55,
    dist: 0.54 + rand() * 0.14,
  });

  // Transform matrix from rock local space into Earth-local space
  const terrainAtPos = evaluateCanyonTerrain(spec.x, spec.z);
  const centerY = terrainAtPos.height + spec.yOffset;
  const rotMat = new THREE.Matrix4().makeRotationFromEuler(
    new THREE.Euler(spec.tiltX, spec.rotY, spec.tiltZ, 'YXZ'),
  );
  const e = rotMat.elements;

  const vertTotal = basePositions.length / 3;
  const worldVerts = new Float32Array(basePositions.length);
  const faceNormals = new Float32Array(basePositions.length);

  // Displace every vertex onto cleavage planes + subtle horizontal strata step
  for (let i = 0; i < vertTotal; i++) {
    let vx = basePositions[i * 3];
    let vy = basePositions[i * 3 + 1];
    let vz = basePositions[i * 3 + 2];

    // Iteratively project onto fracture planes for crisp flat mineral faces
    for (let pass = 0; pass < 2; pass++) {
      for (let p = 0; p < planes.length; p++) {
        const pl = planes[p];
        const d = vx * pl.nx + vy * pl.ny + vz * pl.nz;
        if (d > pl.dist) {
          const excess = (d - pl.dist) * 0.94;
          vx -= pl.nx * excess;
          vy -= pl.ny * excess;
          vz -= pl.nz * excess;
        }
      }
    }

    // Subtle stratified sedimentary horizontal step on side walls
    const strataStep = Math.sin(vy * 9.5 + spec.strataPhase * 3.0) * 0.045;
    vx *= 1.0 + strataStep;
    vz *= 1.0 + strataStep;

    // Tiny micro-chipped fracture roughness
    const chip =
      (hash2(
        Math.round(vx * 24) + spec.seed * 0.01,
        Math.round(vz * 24) + Math.round(vy * 24) * 3.7,
      ) -
        0.5) *
      0.045;
    vx += vx * chip;
    vy += vy * chip * 0.6;
    vz += vz * chip;

    // Scale into rock proportions
    const lx = vx * spec.sx;
    const ly = vy * spec.sy;
    const lz = vz * spec.sz;

    // Rotate & translate into Earth-local space
    let wx = e[0] * lx + e[4] * ly + e[8] * lz + spec.x;
    let wy = e[1] * lx + e[5] * ly + e[9] * lz + centerY;
    let wz = e[2] * lx + e[6] * ly + e[10] * lz + spec.z;

    // Safety clamps: never poke below y = 0.06, keep tops <= 1.65 (cleanly below orbiting boulders at y >= 1.8), radius <= 3.38
    if (wy < 0.06) wy = 0.06;
    if (wy > 1.65) wy = 1.65 - (wy - 1.65) * 0.12;
    const rad = Math.hypot(wx, wz);
    if (rad > 3.38) {
      const k = 3.38 / rad;
      wx *= k;
      wz *= k;
    }

    worldVerts[i * 3] = wx;
    worldVerts[i * 3 + 1] = wy;
    worldVerts[i * 3 + 2] = wz;
  }

  // Compute crisp per-face normals & crease-weighted split normals (hard crease >= 32°)
  const triCount = vertTotal / 3;
  const triAreaNormX = new Float32Array(triCount);
  const triAreaNormY = new Float32Array(triCount);
  const triAreaNormZ = new Float32Array(triCount);
  const triUnitNormX = new Float32Array(triCount);
  const triUnitNormY = new Float32Array(triCount);
  const triUnitNormZ = new Float32Array(triCount);
  const validTri = new Uint8Array(triCount);

  // Map quantized vertex position -> list of incident triangle indices for crease smoothing
  const vertBuckets = new Map<string, number[]>();

  for (let t = 0; t < triCount; t++) {
    const i0 = t * 9;
    const ax = worldVerts[i0];
    const ay = worldVerts[i0 + 1];
    const az = worldVerts[i0 + 2];
    const bx = worldVerts[i0 + 3];
    const by = worldVerts[i0 + 4];
    const bz = worldVerts[i0 + 5];
    const cx = worldVerts[i0 + 6];
    const cy = worldVerts[i0 + 7];
    const cz = worldVerts[i0 + 8];

    const e1x = bx - ax;
    const e1y = by - ay;
    const e1z = bz - az;
    const e2x = cx - ax;
    const e2y = cy - ay;
    const e2z = cz - az;

    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;

    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-7) {
      validTri[t] = 0;
      continue;
    }

    // Ensure outward orientation away from rock center (spec.x, centerY, spec.z)
    const midX = (ax + bx + cx) / 3 - spec.x;
    const midY = (ay + by + cy) / 3 - centerY;
    const midZ = (az + bz + cz) / 3 - spec.z;
    if (nx * midX + ny * midY + nz * midZ < 0) {
      // Swap vertices B and C in place so triangle winding is strictly outward CCW
      worldVerts[i0 + 3] = cx;
      worldVerts[i0 + 4] = cy;
      worldVerts[i0 + 5] = cz;
      worldVerts[i0 + 6] = bx;
      worldVerts[i0 + 7] = by;
      worldVerts[i0 + 8] = bz;
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }

    validTri[t] = 1;
    triAreaNormX[t] = nx;
    triAreaNormY[t] = ny;
    triAreaNormZ[t] = nz;
    triUnitNormX[t] = nx / len;
    triUnitNormY[t] = ny / len;
    triUnitNormZ[t] = nz / len;

    for (let k = 0; k < 3; k++) {
      const vi = i0 + k * 3;
      const key = `${Math.round(worldVerts[vi] * 500)},${Math.round(
        worldVerts[vi + 1] * 500,
      )},${Math.round(worldVerts[vi + 2] * 500)}`;
      let bucket = vertBuckets.get(key);
      if (!bucket) {
        bucket = [];
        vertBuckets.set(key, bucket);
      }
      bucket.push(t);
    }
  }

  const creaseCos = Math.cos((32 * Math.PI) / 180);

  for (let t = 0; t < triCount; t++) {
    if (!validTri[t]) continue;
    const i0 = t * 9;
    const fnx = triUnitNormX[t];
    const fny = triUnitNormY[t];
    const fnz = triUnitNormZ[t];

    for (let k = 0; k < 3; k++) {
      const vi = i0 + k * 3;
      const px = worldVerts[vi];
      const py = worldVerts[vi + 1];
      const pz = worldVerts[vi + 2];
      const key = `${Math.round(px * 500)},${Math.round(py * 500)},${Math.round(
        pz * 500,
      )}`;
      const bucket = vertBuckets.get(key);

      let sx = triAreaNormX[t];
      let sy = triAreaNormY[t];
      let sz = triAreaNormZ[t];

      if (bucket) {
        for (let m = 0; m < bucket.length; m++) {
          const ot = bucket[m];
          if (ot === t) continue;
          const dot =
            fnx * triUnitNormX[ot] +
            fny * triUnitNormY[ot] +
            fnz * triUnitNormZ[ot];
          if (dot >= creaseCos) {
            sx += triAreaNormX[ot];
            sy += triAreaNormY[ot];
            sz += triAreaNormZ[ot];
          }
        }
      }

      const slen = Math.hypot(sx, sy, sz);
      if (slen > 1e-6) {
        faceNormals[vi] = sx / slen;
        faceNormals[vi + 1] = sy / slen;
        faceNormals[vi + 2] = sz / slen;
      } else {
        faceNormals[vi] = fnx;
        faceNormals[vi + 1] = fny;
        faceNormals[vi + 2] = fnz;
      }
    }
  }

  // Emit triangles into the accumulator with grounded crevice AO & geological warmth
  const colR = mix(0.88, 1.12, spec.warmth);
  const colG = mix(0.89, 1.02, spec.warmth);
  const colB = mix(0.95, 0.88, spec.warmth);

  for (let t = 0; t < triCount; t++) {
    if (!validTri[t]) continue;
    const i0 = t * 9;
    const fnx = triUnitNormX[t];
    const fny = triUnitNormY[t];
    const fnz = triUnitNormZ[t];

    for (let k = 0; k < 3; k++) {
      const vi = i0 + k * 3;
      const px = worldVerts[vi];
      const py = worldVerts[vi + 1];
      const pz = worldVerts[vi + 2];
      const nx = faceNormals[vi];
      const ny = faceNormals[vi + 1];
      const nz = faceNormals[vi + 2];

      // Darken grounded rock base where it embeds into the canyon terrain
      const localTerrainY = evaluateCanyonTerrain(px, pz).height;
      const heightAboveGround = py - localTerrainY;
      const groundAo = mix(0.46, 1.0, smoothstep(-0.06, 0.24, heightAboveGround));
      const underAo = mix(0.62, 1.0, smoothstep(-0.55, 0.25, ny));
      const ao = clamp(groundAo * underAo, 0.34, 1.0);

      // Subtle edge-wear highlight on upper beveled corners
      const topHighlight = smoothstep(0.4, 0.9, ny) * 0.06;
      const [u, v] = computeTriplanarUV(px, py, pz, fnx, fny, fnz, 0.66);

      pushVertex(
        acc,
        px,
        py,
        pz,
        nx,
        ny,
        nz,
        u,
        v,
        colR + topHighlight,
        colG + topHighlight,
        colB + topHighlight * 0.8,
        ao,
        spec.strataPhase,
        spec.mossBias,
        0.0,
      );
    }
  }
}

function buildRockOutcropsAndScreeGeometries(): {
  outcropsGeom: THREE.BufferGeometry;
  screeGeom: THREE.BufferGeometry;
} {
  // Temporary non-indexed icosahedron templates (IcosahedronGeometry is already non-indexed in Three.js)
  const heroTemplate = new THREE.IcosahedronGeometry(1.0, 2);
  const heroBasePos = new Float32Array(
    (heroTemplate.getAttribute('position') as THREE.BufferAttribute).array,
  );
  heroTemplate.dispose();

  const screeTemplate = new THREE.IcosahedronGeometry(1.0, 1);
  const screeBasePos = new Float32Array(
    (screeTemplate.getAttribute('position') as THREE.BufferAttribute).array,
  );
  screeTemplate.dispose();

  const outcropsAcc = createAccumulator();
  const screeAcc = createAccumulator();

  // Hand-curated sculptural rock formations framing the monolith & canyon amphitheatre
  // Back/flank rim bluffs peak cleanly at y <= 1.65 (well below orbiting boulders at y >= 1.8m)
  const heroOutcrops: readonly RockSpec[] = [
    // --- 6 Tall Tabular Summit Rim Buttress Crags (framing the monolith from behind/flanks) ---
    {
      x: -0.58,
      z: -1.48,
      yOffset: -0.08,
      sx: 0.54,
      sy: 0.34,
      sz: 0.42,
      rotY: 0.32,
      tiltX: 0.05,
      tiltZ: -0.04,
      seed: 101,
      mossBias: 0.72,
      strataPhase: 0.12,
      warmth: 0.68,
      tabularTop: true,
    },
    {
      x: 0.72,
      z: -1.42,
      yOffset: -0.06,
      sx: 0.48,
      sy: 0.34,
      sz: 0.46,
      rotY: -0.48,
      tiltX: -0.04,
      tiltZ: 0.05,
      seed: 102,
      mossBias: 0.68,
      strataPhase: -0.18,
      warmth: 0.52,
      tabularTop: true,
    },
    {
      x: -1.46,
      z: -0.78,
      yOffset: -0.06,
      sx: 0.56,
      sy: 0.36,
      sz: 0.40,
      rotY: 0.94,
      tiltX: 0.05,
      tiltZ: 0.06,
      seed: 103,
      mossBias: 0.78,
      strataPhase: 0.24,
      warmth: 0.76,
      tabularTop: true,
    },
    {
      x: 1.54,
      z: -0.62,
      yOffset: -0.05,
      sx: 0.46,
      sy: 0.32,
      sz: 0.38,
      rotY: -1.12,
      tiltX: 0.04,
      tiltZ: -0.05,
      seed: 104,
      mossBias: 0.75,
      strataPhase: -0.25,
      warmth: 0.42,
      tabularTop: true,
    },
    {
      x: -1.58,
      z: 0.44,
      yOffset: -0.04,
      sx: 0.44,
      sy: 0.30,
      sz: 0.48,
      rotY: 1.68,
      tiltX: -0.05,
      tiltZ: 0.04,
      seed: 105,
      mossBias: 0.85,
      strataPhase: 0.31,
      warmth: 0.62,
      tabularTop: true,
    },
    {
      x: 1.48,
      z: 0.66,
      yOffset: -0.04,
      sx: 0.42,
      sy: 0.28,
      sz: 0.44,
      rotY: -1.84,
      tiltX: 0.06,
      tiltZ: -0.04,
      seed: 106,
      mossBias: 0.82,
      strataPhase: -0.14,
      warmth: 0.58,
      tabularTop: true,
    },

    // --- 10 Mid-Tier Stratified Ledge Outcrops & Canyon Spurs (r = 1.95..2.75) ---
    {
      x: -2.18,
      z: -1.16,
      yOffset: 0.02,
      sx: 0.56,
      sy: 0.38,
      sz: 0.44,
      rotY: 0.62,
      tiltX: 0.08,
      tiltZ: 0.06,
      seed: 201,
      mossBias: 0.88,
      strataPhase: 0.16,
      warmth: 0.72,
      tabularTop: true,
    },
    {
      x: -0.18,
      z: -2.38,
      yOffset: 0.04,
      sx: 0.62,
      sy: 0.40,
      sz: 0.46,
      rotY: 0.14,
      tiltX: -0.06,
      tiltZ: 0.04,
      seed: 202,
      mossBias: 0.76,
      strataPhase: -0.22,
      warmth: 0.64,
      tabularTop: true,
    },
    {
      x: 1.92,
      z: -1.52,
      yOffset: 0.02,
      sx: 0.52,
      sy: 0.36,
      sz: 0.42,
      rotY: -0.82,
      tiltX: 0.05,
      tiltZ: -0.07,
      seed: 203,
      mossBias: 0.80,
      strataPhase: 0.28,
      warmth: 0.48,
      tabularTop: true,
    },
    {
      x: 2.38,
      z: 0.12,
      yOffset: 0.0,
      sx: 0.48,
      sy: 0.34,
      sz: 0.54,
      rotY: -1.42,
      tiltX: -0.04,
      tiltZ: 0.08,
      seed: 204,
      mossBias: 0.90,
      strataPhase: -0.08,
      warmth: 0.56,
      tabularTop: true,
    },
    {
      x: 1.94,
      z: 1.62,
      yOffset: 0.01,
      sx: 0.50,
      sy: 0.30,
      sz: 0.42,
      rotY: -2.35,
      tiltX: 0.06,
      tiltZ: 0.05,
      seed: 205,
      mossBias: 0.94,
      strataPhase: 0.19,
      warmth: 0.70,
      tabularTop: true,
    },
    {
      x: 0.78,
      z: 2.18,
      yOffset: -0.01,
      sx: 0.46,
      sy: 0.27,
      sz: 0.38,
      rotY: 2.72,
      tiltX: -0.05,
      tiltZ: -0.04,
      seed: 206,
      mossBias: 0.92,
      strataPhase: -0.32,
      warmth: 0.66,
      tabularTop: true,
    },
    {
      x: -1.32,
      z: 1.96,
      yOffset: 0.0,
      sx: 0.52,
      sy: 0.30,
      sz: 0.42,
      rotY: 2.18,
      tiltX: 0.05,
      tiltZ: 0.06,
      seed: 207,
      mossBias: 0.92,
      strataPhase: 0.11,
      warmth: 0.78,
      tabularTop: true,
    },
    {
      x: -2.36,
      z: 0.86,
      yOffset: 0.02,
      sx: 0.48,
      sy: 0.34,
      sz: 0.52,
      rotY: 1.24,
      tiltX: -0.06,
      tiltZ: -0.05,
      seed: 208,
      mossBias: 0.88,
      strataPhase: -0.17,
      warmth: 0.50,
      tabularTop: true,
    },
    {
      x: -1.36,
      z: -2.14,
      yOffset: 0.02,
      sx: 0.50,
      sy: 0.34,
      sz: 0.42,
      rotY: 0.44,
      tiltX: 0.04,
      tiltZ: -0.06,
      seed: 209,
      mossBias: 0.74,
      strataPhase: 0.22,
      warmth: 0.60,
      tabularTop: false,
    },
    {
      x: 1.08,
      z: -2.28,
      yOffset: 0.02,
      sx: 0.48,
      sy: 0.32,
      sz: 0.44,
      rotY: -0.58,
      tiltX: -0.05,
      tiltZ: 0.05,
      seed: 210,
      mossBias: 0.78,
      strataPhase: -0.11,
      warmth: 0.68,
      tabularTop: true,
    },

    // --- 6 Heavy Plinth-Edge Anchor Boulders (bridging wild canyon into carved granite plinth) ---
    {
      x: -2.68,
      z: -1.52,
      yOffset: 0.04,
      sx: 0.48,
      sy: 0.30,
      sz: 0.40,
      rotY: 0.78,
      tiltX: 0.06,
      tiltZ: 0.04,
      seed: 301,
      mossBias: 0.84,
      strataPhase: 0.35,
      warmth: 0.45,
      tabularTop: true,
    },
    {
      x: 2.74,
      z: -1.28,
      yOffset: 0.04,
      sx: 0.46,
      sy: 0.28,
      sz: 0.42,
      rotY: -0.92,
      tiltX: -0.05,
      tiltZ: 0.07,
      seed: 302,
      mossBias: 0.80,
      strataPhase: -0.26,
      warmth: 0.58,
      tabularTop: false,
    },
    {
      x: 2.66,
      z: 1.48,
      yOffset: 0.03,
      sx: 0.44,
      sy: 0.26,
      sz: 0.38,
      rotY: -2.14,
      tiltX: 0.05,
      tiltZ: -0.05,
      seed: 303,
      mossBias: 0.90,
      strataPhase: 0.14,
      warmth: 0.65,
      tabularTop: true,
    },
    {
      x: 0.14,
      z: 3.02,
      yOffset: 0.02,
      sx: 0.42,
      sy: 0.22,
      sz: 0.36,
      rotY: 3.02,
      tiltX: -0.04,
      tiltZ: 0.04,
      seed: 304,
      mossBias: 0.86,
      strataPhase: -0.19,
      warmth: 0.72,
      tabularTop: true,
    },
    {
      x: -2.32,
      z: 2.02,
      yOffset: 0.03,
      sx: 0.48,
      sy: 0.27,
      sz: 0.40,
      rotY: 2.48,
      tiltX: 0.06,
      tiltZ: -0.06,
      seed: 305,
      mossBias: 0.88,
      strataPhase: 0.27,
      warmth: 0.52,
      tabularTop: true,
    },
    {
      x: -0.26,
      z: -3.02,
      yOffset: 0.05,
      sx: 0.52,
      sy: 0.32,
      sz: 0.42,
      rotY: 0.08,
      tiltX: -0.06,
      tiltZ: -0.03,
      seed: 306,
      mossBias: 0.76,
      strataPhase: -0.15,
      warmth: 0.40,
      tabularTop: false,
    },
  ];

  for (let i = 0; i < heroOutcrops.length; i++) {
    appendAngularRock(outcropsAcc, heroBasePos, heroOutcrops[i]);
  }

  // 34 Sharp Angular Basalt Scree / Talus Wedges nestled into cliff bases & terrace seams
  const screeRand = mulberry32(8421);
  for (let i = 0; i < 34; i++) {
    const angle = (i / 34) * Math.PI * 2 + (screeRand() - 0.5) * 0.24;
    const radius = 1.48 + screeRand() * 1.72;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const baseScale = 0.12 + screeRand() * 0.16;

    appendAngularRock(screeAcc, screeBasePos, {
      x,
      z,
      yOffset: -0.01 + screeRand() * 0.03,
      sx: baseScale * (0.85 + screeRand() * 0.55),
      sy: baseScale * (0.48 + screeRand() * 0.42),
      sz: baseScale * (0.8 + screeRand() * 0.55),
      rotY: screeRand() * Math.PI * 2,
      tiltX: (screeRand() - 0.5) * 0.32,
      tiltZ: (screeRand() - 0.5) * 0.32,
      seed: 900 + i * 17,
      mossBias: 0.35 + screeRand() * 0.55,
      strataPhase: (screeRand() - 0.5) * 0.8,
      warmth: 0.25 + screeRand() * 0.65,
      tabularTop: screeRand() > 0.45,
    });
  }

  return {
    outcropsGeom: finalizeGeometry(outcropsAcc),
    screeGeom: finalizeGeometry(screeAcc),
  };
}

// ---------------------------------------------------------------------------
// 4. Weathered Carved Sanctuary Flagstones & Stepped Stone Ledges
// ---------------------------------------------------------------------------
interface FlagstoneSpec {
  x: number;
  z: number;
  yOverride?: number;
  rx: number;
  rz: number;
  thickness: number;
  rotY: number;
  tiltX: number;
  tiltZ: number;
  sides: number;
  seed: number;
  mossBias: number;
}

function appendBeveledFlagstone(
  acc: GeoAccumulator,
  spec: FlagstoneSpec,
): void {
  const rand = mulberry32(spec.seed);
  const sides = spec.sides;
  const bevelInset = 0.86;
  const bevelDrop = spec.thickness * 0.28;

  const baseTerrainY =
    spec.yOverride !== undefined
      ? spec.yOverride
      : evaluateCanyonTerrain(spec.x, spec.z).height;
  const topY = baseTerrainY + spec.thickness * 0.58;
  const botY = Math.max(0.08, baseTerrainY - spec.thickness * 0.62);
  const bevelY = topY - bevelDrop;

  const rotMat = new THREE.Matrix4().makeRotationFromEuler(
    new THREE.Euler(spec.tiltX, spec.rotY, spec.tiltZ, 'YXZ'),
  );
  const e = rotMat.elements;

  const toEarth = (
    lx: number,
    ly: number,
    lz: number,
  ): [number, number, number] => {
    let wx = e[0] * lx + e[4] * ly + e[8] * lz + spec.x;
    let wy = e[1] * lx + e[5] * ly + e[9] * lz + topY;
    let wz = e[2] * lx + e[6] * ly + e[10] * lz + spec.z;
    if (wy < 0.08) wy = 0.08;
    const rad = Math.hypot(wx, wz);
    if (rad > 3.36) {
      const k = 3.36 / rad;
      wx *= k;
      wz *= k;
    }
    return [wx, wy, wz];
  };

  // Generate irregular weathered polygonal outline
  const ringPts: { x: number; z: number }[] = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2 + (rand() - 0.5) * 0.26;
    const rScale = 0.82 + rand() * 0.34;
    ringPts.push({
      x: Math.cos(a) * spec.rx * rScale,
      z: Math.sin(a) * spec.rz * rScale,
    });
  }

  const tone = 0.90 + rand() * 0.18;
  const topCol: [number, number, number] = [tone * 1.04, tone * 1.02, tone * 0.98];
  const bevelCol: [number, number, number] = [
    tone * 1.12,
    tone * 1.08,
    tone * 1.02,
  ];
  const sideCol: [number, number, number] = [tone * 0.88, tone * 0.87, tone * 0.86];
  const strataPhase = (rand() - 0.5) * 0.7;

  const topCenter = toEarth(0, 0.005, 0);
  const topUpHint: [number, number, number] = [e[4], e[5], e[6]];

  for (let i = 0; i < sides; i++) {
    const pA = ringPts[i];
    const pB = ringPts[(i + 1) % sides];

    const tA = toEarth(pA.x * bevelInset, 0, pA.z * bevelInset);
    const tB = toEarth(pB.x * bevelInset, 0, pB.z * bevelInset);
    const mA = toEarth(pA.x, bevelY - topY, pA.z);
    const mB = toEarth(pB.x, bevelY - topY, pB.z);
    const bA = toEarth(pA.x * 1.04, botY - topY, pA.z * 1.04);
    const bB = toEarth(pB.x * 1.04, botY - topY, pB.z * 1.04);

    // Outward side normal hint in local space -> rotated to Earth space
    const lOutX = (pA.x + pB.x) * 0.5;
    const lOutZ = (pA.z + pB.z) * 0.5;
    const outX = e[0] * lOutX + e[8] * lOutZ;
    const outY = e[1] * lOutX + e[9] * lOutZ;
    const outZ = e[2] * lOutX + e[10] * lOutZ;

    // Top flat polygon wedge (triangle emitted cleanly via normal check)
    _vA.set(topCenter[0], topCenter[1], topCenter[2]);
    _vB.set(tB[0], tB[1], tB[2]);
    _vC.set(tA[0], tA[1], tA[2]);
    _e1.subVectors(_vB, _vA);
    _e2.subVectors(_vC, _vA);
    _faceNormal.crossVectors(_e1, _e2);
    if (_faceNormal.lengthSq() > 1e-10) {
      _faceNormal.normalize();
      const flipTop =
        _faceNormal.x * topUpHint[0] +
          _faceNormal.y * topUpHint[1] +
          _faceNormal.z * topUpHint[2] <
        0;
      if (flipTop) _faceNormal.negate();
      const triPts = flipTop ? [topCenter, tA, tB] : [topCenter, tB, tA];
      for (let k = 0; k < 3; k++) {
        const pt = triPts[k];
        const [u, v] = computeTriplanarUV(
          pt[0],
          pt[1],
          pt[2],
          _faceNormal.x,
          _faceNormal.y,
          _faceNormal.z,
          0.78,
        );
        pushVertex(
          acc,
          pt[0],
          pt[1],
          pt[2],
          _faceNormal.x,
          _faceNormal.y,
          _faceNormal.z,
          u,
          v,
          topCol[0],
          topCol[1],
          topCol[2],
          k === 0 ? 0.98 : 0.92,
          strataPhase,
          spec.mossBias,
          0.0,
        );
      }
    }

    // Beveled chamfer shoulder catching rim light
    pushFlatQuad(
      acc,
      mA,
      mB,
      tB,
      tA,
      [outX + topUpHint[0] * 0.6, outY + topUpHint[1] * 0.6, outZ + topUpHint[2] * 0.6],
      bevelCol,
      0.88,
      0.98,
      strataPhase,
      spec.mossBias * 0.65,
      0.78,
    );

    // Chiseled vertical slab side embedding into bedrock
    pushFlatQuad(
      acc,
      bA,
      bB,
      mB,
      mA,
      [outX, outY, outZ],
      sideCol,
      0.48,
      0.84,
      strataPhase,
      spec.mossBias * 0.2,
      0.78,
    );
  }
}

function buildFlagstonesGeometry(): THREE.BufferGeometry {
  const acc = createAccumulator();
  const rand = mulberry32(4177);

  // A. 10 Ceremonial Stepped Flagstones ascending the front canyon gorge toward the summit
  // Faces both Overview (+70°) and Earth Close-up (+130°) for rich storytelling foreground!
  const stepPath: readonly [number, number, number, number][] = [
    // [radius, angle, rx, rz]
    [3.12, 1.88, 0.34, 0.26],
    [2.88, 1.72, 0.30, 0.24],
    [2.64, 1.94, 0.32, 0.25],
    [2.38, 1.76, 0.31, 0.24],
    [2.12, 1.89, 0.29, 0.23],
    [1.86, 1.70, 0.30, 0.22],
    [1.62, 1.84, 0.28, 0.22],
    [1.42, 1.66, 0.26, 0.21],
    [2.98, 1.38, 0.32, 0.24],
    [2.56, 1.24, 0.29, 0.23],
  ];

  for (let i = 0; i < stepPath.length; i++) {
    const [r, ang, rx, rz] = stepPath[i];
    appendBeveledFlagstone(acc, {
      x: Math.cos(ang) * r,
      z: Math.sin(ang) * r,
      rx,
      rz,
      thickness: 0.11 + rand() * 0.04,
      rotY: ang + Math.PI * 0.5 + (rand() - 0.5) * 0.35,
      tiltX: (rand() - 0.5) * 0.08,
      tiltZ: (rand() - 0.5) * 0.08,
      sides: 5 + (i % 3),
      seed: 500 + i * 29,
      mossBias: 0.62 + rand() * 0.32,
    });
  }

  // B. 12 Weathered Lower-Terrace & Plinth-Apron Flagstone Slabs around the perimeter
  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 2 + 0.22 + (rand() - 0.5) * 0.18;
    // Skip duplicate crowding right over the main front stairs
    if (Math.abs(angularDelta(ang, 1.82)) < 0.26) continue;
    const r = 2.66 + rand() * 0.52;
    appendBeveledFlagstone(acc, {
      x: Math.cos(ang) * r,
      z: Math.sin(ang) * r,
      rx: 0.26 + rand() * 0.14,
      rz: 0.20 + rand() * 0.12,
      thickness: 0.09 + rand() * 0.04,
      rotY: ang + (rand() - 0.5) * 0.8,
      tiltX: (rand() - 0.5) * 0.07,
      tiltZ: (rand() - 0.5) * 0.07,
      sides: 5 + Math.floor(rand() * 3),
      seed: 650 + i * 31,
      mossBias: 0.55 + rand() * 0.42,
    });
  }

  // C. 8 Ancient Worn Summit-Rim Capstone Slabs ringing the central monolith socket (r ~ 1.05..1.26)
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2 + 0.18 + (rand() - 0.5) * 0.12;
    const r = 1.06 + (i % 2) * 0.14;
    appendBeveledFlagstone(acc, {
      x: Math.cos(ang) * r,
      z: Math.sin(ang) * r,
      yOverride: 1.235,
      rx: 0.25 + rand() * 0.08,
      rz: 0.19 + rand() * 0.06,
      thickness: 0.075,
      rotY: ang + Math.PI * 0.5 + (rand() - 0.5) * 0.2,
      tiltX: (rand() - 0.5) * 0.035,
      tiltZ: (rand() - 0.5) * 0.035,
      sides: 6,
      seed: 780 + i * 23,
      mossBias: 0.32 + rand() * 0.25,
    });
  }

  return finalizeGeometry(acc);
}

// ---------------------------------------------------------------------------
// 5. Custom Triplanar-Inspired Stratified Rock + Moss + Crevice AO PBR Material
// ---------------------------------------------------------------------------
interface RockShaderUniforms {
  uEarthTime: { value: number };
  uEarthIntensity: { value: number };
  uEarthSurge: { value: number };
  uEarthPointer: { value: THREE.Vector3 };
  uEarthPointerStrength: { value: number };
  uEarthPlinthMode: { value: number };
}

function createStratifiedRockMaterial(
  ctx: ElementContext,
  isPlinth: boolean,
  sharedUniforms: {
    time: { value: number };
    intensity: { value: number };
    surge: { value: number };
    pointer: { value: THREE.Vector3 };
    pointerStrength: { value: number };
  },
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: ctx.textures.rockAlbedo,
    bumpMap: ctx.textures.rockBump,
    bumpScale: isPlinth ? 0.032 : 0.058,
    roughnessMap: ctx.textures.rockRoughness,
    roughness: isPlinth ? 0.68 : 0.86,
    metalness: isPlinth ? 0.16 : 0.06,
    vertexColors: true,
    envMapIntensity: isPlinth ? 0.95 : 0.72,
  });

  const plinthModeUniform = { value: isPlinth ? 1.0 : 0.0 };

  mat.customProgramCacheKey = () =>
    isPlinth ? 'earth-terrain-plinth-pbr-v1' : 'earth-terrain-canyon-pbr-v1';

  mat.onBeforeCompile = (shader) => {
    const u = shader.uniforms as Record<string, { value: unknown }> &
      Partial<RockShaderUniforms>;
    u.uEarthTime = sharedUniforms.time;
    u.uEarthIntensity = sharedUniforms.intensity;
    u.uEarthSurge = sharedUniforms.surge;
    u.uEarthPointer = sharedUniforms.pointer;
    u.uEarthPointerStrength = sharedUniforms.pointerStrength;
    u.uEarthPlinthMode = plinthModeUniform;

    // --- Vertex Shader Injection (GLSL ES 1.00 strictly compliant) ---
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 aGeoData;
varying vec3 vEarthPos;
varying vec3 vEarthNormal;
varying vec4 vGeoData;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vEarthPos = position;
vEarthNormal = normalize( normal );
vGeoData = aGeoData;`,
      );

    // --- Fragment Shader Injection (GLSL ES 1.00 strictly compliant) ---
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uEarthTime;
uniform float uEarthIntensity;
uniform float uEarthSurge;
uniform vec3 uEarthPointer;
uniform float uEarthPointerStrength;
uniform float uEarthPlinthMode;

varying vec3 vEarthPos;
varying vec3 vEarthNormal;
varying vec4 vGeoData;

float earthRockHash3( vec3 p ) {
  p = fract( p * 0.3183099 + vec3( 0.11, 0.17, 0.23 ) );
  p *= 17.0;
  return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}

float earthRockNoise3( vec3 x ) {
  vec3 i = floor( x );
  vec3 f = fract( x );
  f = f * f * ( 3.0 - 2.0 * f );

  float n000 = earthRockHash3( i + vec3( 0.0, 0.0, 0.0 ) );
  float n100 = earthRockHash3( i + vec3( 1.0, 0.0, 0.0 ) );
  float n010 = earthRockHash3( i + vec3( 0.0, 1.0, 0.0 ) );
  float n110 = earthRockHash3( i + vec3( 1.0, 1.0, 0.0 ) );
  float n001 = earthRockHash3( i + vec3( 0.0, 0.0, 1.0 ) );
  float n101 = earthRockHash3( i + vec3( 1.0, 0.0, 1.0 ) );
  float n011 = earthRockHash3( i + vec3( 0.0, 1.0, 1.0 ) );
  float n111 = earthRockHash3( i + vec3( 1.0, 1.0, 1.0 ) );

  float nx00 = mix( n000, n100, f.x );
  float nx10 = mix( n010, n110, f.x );
  float nx01 = mix( n001, n101, f.x );
  float nx11 = mix( n011, n111, f.x );

  float nxy0 = mix( nx00, nx10, f.y );
  float nxy1 = mix( nx01, nx11, f.y );

  return mix( nxy0, nxy1, f.z );
}

float earthRockFbm3( vec3 p ) {
  float value = 0.0;
  float amp = 0.5;
  for ( int i = 0; i < 3; i++ ) {
    value += amp * earthRockNoise3( p );
    p = p * 2.04 + vec3( 7.3, -4.1, 3.7 );
    amp *= 0.5;
  }
  return value;
}`,
      )
      .replace(
        '#include <map_fragment>',
        `vec3 eNorm = normalize( vEarthNormal + vec3( 0.0, 0.0001, 0.0 ) );
vec3 triW = pow( max( abs( eNorm ), vec3( 0.001 ) ), vec3( 4.0 ) );
triW /= max( triW.x + triW.y + triW.z, 0.0001 );

vec3 triAlbedo = vec3( 0.5 );
#ifdef USE_MAP
  vec3 cX = texture2D( map, vEarthPos.zy * 0.56 ).rgb;
  vec3 cY = texture2D( map, vEarthPos.xz * 0.56 ).rgb;
  vec3 cZ = texture2D( map, vEarthPos.xy * 0.56 ).rgb;
  triAlbedo = cX * triW.x + cY * triW.y + cZ * triW.z;
  vec3 cFine = texture2D( map, vEarthPos.xz * 1.48 + vec2( vEarthPos.y * 0.65, -vEarthPos.y * 0.42 ) ).rgb;
  triAlbedo = mix( triAlbedo, triAlbedo * ( 0.62 + 0.76 * cFine ), 0.36 );
#endif

// Luminance-normalized micro-texture modulation preserves procedural rock grain at exact linear brightness
float triLum = dot( triAlbedo, vec3( 0.299, 0.587, 0.114 ) );
vec3 rockGrain = mix( vec3( 0.84 ), triAlbedo / max( triLum, 0.16 ) * 0.92, 0.58 ) * ( 0.78 + 0.44 * clamp( triLum * 1.4, 0.0, 1.25 ) );

// Multi-scale geological folding & horizontal mineral strata bands (in Linear RGB space)
float geoWarp = earthRockFbm3( vEarthPos * 0.88 + vec3( 0.0, vGeoData.y * 1.8, 0.0 ) );
float microVar = earthRockNoise3( vEarthPos * 3.6 + vec3( 2.4, 0.0, -5.1 ) );
float strataY = vEarthPos.y * 4.8 + geoWarp * 0.92 + vGeoData.y * 1.35;

float strataBroad = 0.5 + 0.5 * sin( strataY * 2.15 + sin( strataY * 0.85 ) * 1.15 );
float strataFine = 0.5 + 0.5 * sin( strataY * 6.4 + microVar * 1.8 );
float terracottaMask = smoothstep( 0.56, 0.88, 0.5 + 0.5 * sin( strataY * 1.55 + 1.1 + geoWarp * 0.7 ) );
float paleVeinMask = smoothstep( 0.82, 0.96, 0.5 + 0.5 * sin( strataY * 9.8 + geoWarp * 2.2 ) );

// Rich geological canyon palette (physically calibrated linear values)
vec3 colBasalt     = vec3( 0.032, 0.036, 0.043 );
vec3 colSlate      = vec3( 0.070, 0.078, 0.084 );
vec3 colUmber      = vec3( 0.132, 0.074, 0.042 );
vec3 colTerracotta = vec3( 0.228, 0.084, 0.036 );
vec3 colSandVein   = vec3( 0.265, 0.182, 0.102 );

vec3 canyonStone = mix( colBasalt, colSlate, strataBroad );
canyonStone = mix( canyonStone, colUmber, smoothstep( 0.25, 0.78, strataFine ) * 0.68 );
canyonStone = mix( canyonStone, colTerracotta, terracottaMask * 0.56 );
canyonStone = mix( canyonStone, colSandVein, paleVeinMask * 0.34 );

// Carved dark granite/basalt architectural plinth stone palette
vec3 plinthDark = vec3( 0.026, 0.030, 0.037 );
vec3 plinthMid  = vec3( 0.056, 0.062, 0.069 );
vec3 plinthWarm = vec3( 0.082, 0.072, 0.060 );
vec3 plinthStone = mix( plinthDark, plinthMid, 0.42 + 0.58 * microVar );
plinthStone = mix( plinthStone, plinthWarm, smoothstep( 0.65, 0.95, geoWarp ) * 0.35 );

vec3 rockBase = mix( canyonStone, plinthStone, uEarthPlinthMode );
rockBase *= rockGrain;

// Top-facing velvety forest-moss tint: smoothstep(0.55, 0.88, normal.y)
float slopeUp = smoothstep( 0.55, 0.88, eNorm.y );
float mossPatch = smoothstep( 0.26, 0.74, earthRockFbm3( vEarthPos * 1.72 + vec3( 4.3, 0.0, -2.9 ) ) );
float mossMask = clamp( slopeUp * ( 0.38 + 0.62 * mossPatch ) * vGeoData.z, 0.0, 1.0 );

vec3 mossDeep   = vec3( 0.018, 0.064, 0.022 );
vec3 mossLush   = vec3( 0.056, 0.152, 0.038 );
vec3 mossEmerald = vec3( 0.030, 0.138, 0.060 );
vec3 mossCol = mix( mossDeep, mossLush, clamp( mossPatch * 0.72 + microVar * 0.28, 0.0, 1.0 ) );
float innerLush = 1.0 - smoothstep( 1.25, 3.25, length( vEarthPos.xz ) );
mossCol = mix( mossCol, mossEmerald, innerLush * 0.32 );
mossCol *= ( 0.82 + 0.36 * microVar );

// Darkened crevice ambient occlusion + horizontal cliff bedding-seam shadows
float cliffFactor = 1.0 - smoothstep( 0.32, 0.72, abs( eNorm.y ) );
float seamShadow = mix( 1.0, 0.54 + 0.46 * smoothstep( 0.08, 0.34, strataFine ), cliffFactor * ( 1.0 - uEarthPlinthMode * 0.7 ) );
float creviceAo = clamp( vGeoData.x * seamShadow, 0.24, 1.0 );

vec3 finalRockAlbedo = mix( rockBase, mossCol, mossMask ) * creviceAo;
diffuseColor.rgb *= finalRockAlbedo;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  vec3 rX = texture2D( roughnessMap, vEarthPos.zy * 0.56 ).rgb;
  vec3 rY = texture2D( roughnessMap, vEarthPos.xz * 0.56 ).rgb;
  vec3 rZ = texture2D( roughnessMap, vEarthPos.xy * 0.56 ).rgb;
  float triRough = ( rX.g * triW.x + rY.g * triW.y + rZ.g * triW.z );
  roughnessFactor *= mix( 0.76, 1.12, triRough );
#endif
// Velvety matte moss, deeply matte crevices, slightly satin mineral facets & honed plinth edges
roughnessFactor = mix( roughnessFactor, 0.94, mossMask * 0.85 );
roughnessFactor = mix( 0.96, roughnessFactor, smoothstep( 0.28, 0.75, creviceAo ) );
roughnessFactor = clamp( roughnessFactor, 0.36, 0.98 );`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
// Subtle living emerald-gold tectonic mineral veins tucked deep in canyon fissures
float fissureMask = vGeoData.w;
if ( fissureMask > 0.02 ) {
  float veinPulse = 0.72 + 0.28 * sin( uEarthTime * 1.85 - length( vEarthPos.xz ) * 2.4 + geoWarp * 3.0 );
  float ptrDist = length( vEarthPos - uEarthPointer );
  float ptrWake = ( 1.0 - smoothstep( 0.35, 2.25, ptrDist ) ) * uEarthPointerStrength;
  float veinCore = smoothstep( 0.18, 0.88, fissureMask );
  float energy = ( 0.28 + 0.32 * uEarthIntensity + 0.85 * uEarthSurge + 0.55 * ptrWake ) * veinPulse;
  vec3 veinCol = mix( vec3( 0.08, 0.86, 0.48 ), vec3( 1.0, 0.68, 0.20 ), smoothstep( 0.35, 0.92, veinCore ) * ( 0.45 + 0.55 * uEarthSurge ) );
  totalEmissiveRadiance += veinCol * veinCore * energy;
}`,
      );
  };

  return mat;
}

// ---------------------------------------------------------------------------
// Public Module Factory
// ---------------------------------------------------------------------------
export function createEarthTerrain(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'earth-terrain';

  const sharedUniforms = {
    time: { value: 0 },
    intensity: { value: 1.0 },
    surge: { value: 0.0 },
    pointer: { value: new THREE.Vector3(0, -10, 0) },
    pointerStrength: { value: 0.0 },
  };

  // Materials
  const plinthMat = createStratifiedRockMaterial(ctx, true, sharedUniforms);
  const canyonMat = createStratifiedRockMaterial(ctx, false, sharedUniforms);

  // Geometries
  const plinthGeom = buildOctagonalPlinthGeometry();
  const canyonGeom = buildStratifiedCanyonGeometry();
  const { outcropsGeom, screeGeom } = buildRockOutcropsAndScreeGeometries();
  const flagstonesGeom = buildFlagstonesGeometry();

  // Meshes (all cast & receive shadows cleanly)
  const plinthMesh = new THREE.Mesh(plinthGeom, plinthMat);
  plinthMesh.name = 'earth-octagonal-plinth';
  plinthMesh.castShadow = true;
  plinthMesh.receiveShadow = true;

  const canyonMesh = new THREE.Mesh(canyonGeom, canyonMat);
  canyonMesh.name = 'earth-stratified-canyon';
  canyonMesh.castShadow = true;
  canyonMesh.receiveShadow = true;

  const outcropsMesh = new THREE.Mesh(outcropsGeom, canyonMat);
  outcropsMesh.name = 'earth-rock-outcrops';
  outcropsMesh.castShadow = true;
  outcropsMesh.receiveShadow = true;

  const flagstonesMesh = new THREE.Mesh(flagstonesGeom, canyonMat);
  flagstonesMesh.name = 'earth-sanctuary-flagstones';
  flagstonesMesh.castShadow = true;
  flagstonesMesh.receiveShadow = true;

  const screeMesh = new THREE.Mesh(screeGeom, canyonMat);
  screeMesh.name = 'earth-talus-scree';
  screeMesh.castShadow = false; // tiny pebbles receive shadows without cluttering shadow maps
  screeMesh.receiveShadow = true;

  group.add(plinthMesh, canyonMesh, outcropsMesh, flagstonesMesh, screeMesh);

  let smoothedPointerStrength = 0;

  function setQuality(quality: QualityTier): void {
    const isBalanced = quality === 'balanced';
    screeMesh.visible = !isBalanced;
    canyonMat.bumpScale = quality === 'ultra' ? 0.064 : isBalanced ? 0.044 : 0.058;
    plinthMat.bumpScale = quality === 'ultra' ? 0.036 : isBalanced ? 0.024 : 0.032;
  }

  setQuality(ctx.quality);

  function update(state: ElementUpdateState): void {
    sharedUniforms.time.value = state.time;
    sharedUniforms.intensity.value = state.intensity;
    sharedUniforms.surge.value = state.surge;

    const targetPtr =
      state.pointer.active && state.pointer.nearestElement === 'earth'
        ? state.pointer.strength
        : state.pointer.active
          ? state.pointer.strength * 0.35
          : 0;

    const blend = 1.0 - Math.exp(-Math.min(state.dt, 0.1) * 7.5);
    smoothedPointerStrength += (targetPtr - smoothedPointerStrength) * blend;
    sharedUniforms.pointerStrength.value = smoothedPointerStrength;

    if (state.pointer.active) {
      _scratchPointerLocal.copy(state.pointer.worldPos);
      group.worldToLocal(_scratchPointerLocal);
      sharedUniforms.pointer.value.copy(_scratchPointerLocal);
    }
  }

  function dispose(): void {
    plinthGeom.dispose();
    canyonGeom.dispose();
    outcropsGeom.dispose();
    flagstonesGeom.dispose();
    screeGeom.dispose();
    plinthMat.dispose();
    canyonMat.dispose();
  }

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
