import * as THREE from 'three';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
} from '../../core/types';

// ---------------------------------------------------------------------------
// Deterministic Seeded PRNG & 3D Value / Ridged Procedural Noise (CPU sculpt)
// ---------------------------------------------------------------------------

function hash3(ix: number, iy: number, iz: number): number {
  let n =
    Math.imul(ix, 374761393) +
    Math.imul(iy, 668265263) +
    Math.imul(iz, 2147483647);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967295;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);

  const fx = fade(x - ix);
  const fy = fade(y - iy);
  const fz = fade(z - iz);

  const n000 = hash3(ix, iy, iz);
  const n100 = hash3(ix + 1, iy, iz);
  const n010 = hash3(ix, iy + 1, iz);
  const n110 = hash3(ix + 1, iy + 1, iz);
  const n001 = hash3(ix, iy, iz + 1);
  const n101 = hash3(ix + 1, iy, iz + 1);
  const n011 = hash3(ix, iy + 1, iz + 1);
  const n111 = hash3(ix + 1, iy + 1, iz + 1);

  const nx00 = lerp(n000, n100, fx);
  const nx10 = lerp(n010, n110, fx);
  const nx01 = lerp(n001, n101, fx);
  const nx11 = lerp(n011, n111, fx);

  const nxy0 = lerp(nx00, nx10, fy);
  const nxy1 = lerp(nx01, nx11, fy);

  return lerp(nxy0, nxy1, fz) * 2 - 1;
}

function fbm3(x: number, y: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3(x * freq, y * freq, z * freq);
    norm += amp;
    freq *= 2.04;
    amp *= 0.5;
  }
  return sum / norm;
}

function ridged3(x: number, y: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let weight = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    let signal = 1 - Math.abs(noise3(x * freq, y * freq, z * freq));
    signal = signal * signal * weight;
    weight = clamp(signal * 1.8, 0.25, 1);
    sum += signal * amp;
    norm += amp;
    freq *= 2.12;
    amp *= 0.48;
  }
  return sum / norm;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Geometry Builder Accumulator (with position, normal, uv, color, aHeat)
// ---------------------------------------------------------------------------

interface SculptBuffers {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
  heats: number[];
  indices: number[];
}

function createSculptBuffers(): SculptBuffers {
  return {
    positions: [],
    normals: [],
    uvs: [],
    colors: [],
    heats: [],
    indices: [],
  };
}

function finalizeBuffers(
  buf: SculptBuffers,
  recomputeNormals: boolean
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(buf.positions, 3)
  );
  if (!recomputeNormals && buf.normals.length === buf.positions.length) {
    geo.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(buf.normals, 3)
    );
  }
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(buf.colors, 3));
  geo.setAttribute('aHeat', new THREE.Float32BufferAttribute(buf.heats, 2));
  if (buf.indices.length > 0) {
    geo.setIndex(buf.indices);
  }
  if (recomputeNormals) {
    geo.computeVertexNormals();
  }
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return geo;
}

// Push one flat/creased triangle directly into non-indexed buffers
function pushFacetTriangle(
  buf: SculptBuffers,
  p0: readonly [number, number, number],
  p1: readonly [number, number, number],
  p2: readonly [number, number, number],
  uv0: readonly [number, number],
  uv1: readonly [number, number],
  uv2: readonly [number, number],
  c0: readonly [number, number, number],
  c1: readonly [number, number, number],
  c2: readonly [number, number, number],
  h0: readonly [number, number],
  h1: readonly [number, number],
  h2: readonly [number, number],
  n0?: readonly [number, number, number],
  n1?: readonly [number, number, number],
  n2?: readonly [number, number, number]
): void {
  const ux = p1[0] - p0[0];
  const uy = p1[1] - p0[1];
  const uz = p1[2] - p0[2];
  const vx = p2[0] - p0[0];
  const vy = p2[1] - p0[1];
  const vz = p2[2] - p0[2];

  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz);
  if (len > 1e-6) {
    nx /= len;
    ny /= len;
    nz /= len;
  } else {
    nx = 0;
    ny = 1;
    nz = 0;
  }

  buf.positions.push(
    p0[0],
    p0[1],
    p0[2],
    p1[0],
    p1[1],
    p1[2],
    p2[0],
    p2[1],
    p2[2]
  );

  if (n0 && n1 && n2) {
    // Blend 78% crisp cleavage facet normal + 22% smooth guide normal
    const blend = (g: readonly [number, number, number]): [number, number, number] => {
      const bx = nx * 0.78 + g[0] * 0.22;
      const by = ny * 0.78 + g[1] * 0.22;
      const bz = nz * 0.78 + g[2] * 0.22;
      const bl = Math.hypot(bx, by, bz) || 1;
      return [bx / bl, by / bl, bz / bl];
    };
    const bn0 = blend(n0);
    const bn1 = blend(n1);
    const bn2 = blend(n2);
    buf.normals.push(
      bn0[0],
      bn0[1],
      bn0[2],
      bn1[0],
      bn1[1],
      bn1[2],
      bn2[0],
      bn2[1],
      bn2[2]
    );
  } else {
    buf.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  }

  buf.uvs.push(uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1]);
  buf.colors.push(
    c0[0],
    c0[1],
    c0[2],
    c1[0],
    c1[1],
    c1[2],
    c2[0],
    c2[1],
    c2[2]
  );
  buf.heats.push(h0[0], h0[1], h1[0], h1[1], h2[0], h2[1]);
}

// ---------------------------------------------------------------------------
// Shared Angular Crown / Fissure Layout (aligns crater wall + 12 spires)
// ---------------------------------------------------------------------------

const TWO_PI = Math.PI * 2;

// Hero close-up camera sits at azimuth ~145.5 deg (-X, +Z) relative to Fire anchor.
// Offset crown by +10 deg so spires #4 (~130 deg) & #5 (~160 deg) frame a clean
// low volcanic breach at ~145 deg revealing the boiling magma pool & flame base.
const SPIRE_COUNT = 12;
const HERO_BREACH_ANGLE = 2.54; // ~145.5 deg in radians

function angularDiff(a: number, b: number): number {
  let d = (a - b) % TWO_PI;
  if (d > Math.PI) d -= TWO_PI;
  if (d < -Math.PI) d += TWO_PI;
  return Math.abs(d);
}

interface SpireSpec {
  readonly angle: number;
  readonly isPrimary: boolean;
  readonly baseRadius: number;
  readonly height: number;
  readonly tiltOut: number;
  readonly baseWidth: number;
  readonly sides: number;
  readonly twist: number;
  readonly seed: number;
}

function buildSpireSpecs(): SpireSpec[] {
  const rand = seededRand(404917);
  const specs: SpireSpec[] = [];

  for (let i = 0; i < SPIRE_COUNT; i++) {
    const baseAngle = ((i + 0.34) / SPIRE_COUNT) * TWO_PI;
    const jitter = (rand() - 0.5) * 0.09;
    const angle = (baseAngle + jitter + TWO_PI) % TWO_PI;
    const isPrimary = i % 2 === 0;

    // Slight framing moderation right next to the hero camera sightline
    const breachDist = angularDiff(angle, HERO_BREACH_ANGLE);
    const nearFront = smoothstep(0.55, 0.15, breachDist);

    const baseHeight = isPrimary
      ? 1.34 + rand() * 0.24 - nearFront * 0.14
      : 0.96 + rand() * 0.20 - nearFront * 0.08;

    // Keep spire tips strictly inside r <= 3.12 so they never clip the
    // r = 3.35 Ignis runic ring or 4 corner braziers on the outer dais.
    const baseRadius = isPrimary ? 2.47 + rand() * 0.09 : 2.42 + rand() * 0.11;
    const tiltOut = isPrimary ? 0.23 + rand() * 0.1 : 0.27 + rand() * 0.11;
    const baseWidth = isPrimary ? 0.37 + rand() * 0.08 : 0.26 + rand() * 0.06;

    specs.push({
      angle,
      isPrimary,
      baseRadius,
      height: baseHeight,
      tiltOut,
      baseWidth,
      sides: isPrimary ? 6 + (i % 2) : 5 + (i % 2),
      twist: (rand() - 0.5) * 0.32,
      seed: 1000 + i * 197,
    });
  }

  return specs;
}

// 9 deep volcanic radial fissures carved into the rim & inner wall
const FISSURE_ANGLES: readonly number[] = [
  0.22, 0.91, 1.58, 2.54, 3.24, 3.92, 4.65, 5.34, 5.95,
];

function evaluateFissureMask(theta: number): number {
  let maxMask = 0;
  for (let i = 0; i < FISSURE_ANGLES.length; i++) {
    const d = angularDiff(theta, FISSURE_ANGLES[i]);
    const w = i === 3 ? 0.11 : 0.075;
    if (d < w) {
      const m = 1 - d / w;
      const sharp = m * m * m;
      if (sharp > maxMask) maxMask = sharp;
    }
  }
  return maxMask;
}

// ---------------------------------------------------------------------------
// 1. Stepped Hexagonal/Circular Dark Obsidian Outer Dais (r <= 3.65, y = 0..0.38)
// ---------------------------------------------------------------------------

interface DaisRingDef {
  readonly r: number;
  readonly y: number;
  readonly hexStrength: number; // subtle hexagonal/duodecagonal architectural contour
  readonly shade: number; // vertex AO / bevel highlight multiplier
  readonly seamHeat: number; // ember groove heat
  readonly vCoord: number;
}

function buildObsidianDaisGeometry(): THREE.BufferGeometry {
  // Architectural profile:
  // - Bottom cleanly anchored at y = 0.00 (no clipping beneath sanctum floor)
  // - Lower 12-faceted stepped obsidian plinth: r ~ 3.64 -> 3.58, y = 0.00 -> 0.19
  // - Recessed hairline ember reveal step: y = 0.19 -> 0.22, r = 3.54
  // - Chamfered upper dais rim: r = 3.56 -> 3.50 over y = 0.31 -> 0.38
  // - Dead-flat dressed obsidian terrace at y = 0.38 across r = 3.50..3.06
  //   so Ignis Runic Ring (r = 3.35, y = 0.39) & 4 Corner Braziers (r = 3.35)
  //   rest squarely with zero clipping or z-fighting!
  // - Inner recessed lava-seam collar at r = 3.06..2.86 tucking cleanly under crater
  const profile: readonly DaisRingDef[] = [
    { r: 2.86, y: 0.32, hexStrength: 0.0, shade: 0.62, seamHeat: 0.35, vCoord: 0.0 },
    { r: 3.02, y: 0.35, hexStrength: 0.0, shade: 0.72, seamHeat: 0.55, vCoord: 0.12 },
    { r: 3.08, y: 0.38, hexStrength: 0.0, shade: 1.04, seamHeat: 0.14, vCoord: 0.18 },
    { r: 3.35, y: 0.38, hexStrength: 0.0, shade: 0.96, seamHeat: 0.0, vCoord: 0.42 },
    { r: 3.49, y: 0.38, hexStrength: 0.0, shade: 1.08, seamHeat: 0.0, vCoord: 0.56 },
    { r: 3.56, y: 0.32, hexStrength: 0.45, shade: 1.12, seamHeat: 0.0, vCoord: 0.65 },
    { r: 3.57, y: 0.22, hexStrength: 0.65, shade: 0.84, seamHeat: 0.04, vCoord: 0.78 },
    { r: 3.52, y: 0.21, hexStrength: 0.65, shade: 0.54, seamHeat: 0.42, vCoord: 0.82 },
    { r: 3.59, y: 0.19, hexStrength: 0.95, shade: 1.06, seamHeat: 0.12, vCoord: 0.88 },
    { r: 3.63, y: 0.14, hexStrength: 1.0, shade: 0.94, seamHeat: 0.0, vCoord: 0.94 },
    { r: 3.64, y: 0.0, hexStrength: 1.0, shade: 0.64, seamHeat: 0.0, vCoord: 1.08 },
    { r: 3.1, y: 0.0, hexStrength: 0.0, shade: 0.4, seamHeat: 0.0, vCoord: 1.35 },
  ];

  // 72 radial segments (exact multiple of 12 & 6 for crisp hexagonal bevel symmetry)
  const radialSegs = 72;
  const buf = createSculptBuffers();

  // Compute radial contour for a given ring & angle
  const evalDaisPoint = (
    def: DaisRingDef,
    segIdx: number
  ): [number, number, number] => {
    const theta = (segIdx / radialSegs) * TWO_PI;
    // Crisp 6-fold hexagonal stepping blended with 12-fold chamfered facets
    const hexAngle = ((theta % (Math.PI / 3)) + Math.PI / 3) % (Math.PI / 3);
    const hexDist = Math.abs(hexAngle - Math.PI / 6) / (Math.PI / 6); // 0 at flat face, 1 at vertex
    // Keep max radius strictly <= 3.655
    const hexDelta = (hexDist - 0.5) * 0.042 * def.hexStrength;
    const fluteDelta =
      Math.cos(theta * 12) * 0.012 * def.hexStrength;

    const r = Math.min(3.655, def.r + hexDelta + fluteDelta);
    return [Math.cos(theta) * r, def.y, Math.sin(theta) * r];
  };

  // Build non-indexed chamfered strip pairs so hard architectural bevels keep razor-sharp
  // facet normals while circumferential curves stay smooth!
  for (let p = 0; p < profile.length - 1; p++) {
    const d0 = profile[p];
    const d1 = profile[p + 1];

    // Hard architectural creases between flat deck, chamfers, and recessed ember step
    const dy = d1.y - d0.y;
    const dr = d1.r - d0.r;
    const segLen = Math.hypot(dr, dy) || 1;
    // Outward/upward analytic band normal in (r, y) plane:
    // Moving outward (+dr) -> normal +Y; moving down (-dy) -> normal +R
    const nrBase = -dy / segLen;
    const nyBase = dr / segLen;

    for (let s = 0; s < radialSegs; s++) {
      const sNext = (s + 1) % radialSegs;
      const t0 = (s / radialSegs) * TWO_PI;
      const t1 = ((s + 1) / radialSegs) * TWO_PI;

      const p00 = evalDaisPoint(d0, s);
      const p01 = evalDaisPoint(d0, sNext);
      const p10 = evalDaisPoint(d1, s);
      const p11 = evalDaisPoint(d1, sNext);

      // Subtle dark obsidian mineral mottling in vertex color
      const nA = fbm3(p00[0] * 1.1, p00[1] * 1.6, p00[2] * 1.1, 2) * 0.08;
      const nB = fbm3(p01[0] * 1.1, p01[1] * 1.6, p01[2] * 1.1, 2) * 0.08;

      const shade0A = clamp(d0.shade + nA, 0.35, 1.2);
      const shade0B = clamp(d0.shade + nB, 0.35, 1.2);
      const shade1A = clamp(d1.shade + nA, 0.35, 1.2);
      const shade1B = clamp(d1.shade + nB, 0.35, 1.2);

      const c00: [number, number, number] = [
        shade0A * 0.96,
        shade0A * 0.94,
        shade0A * 1.0,
      ];
      const c01: [number, number, number] = [
        shade0B * 0.96,
        shade0B * 0.94,
        shade0B * 1.0,
      ];
      const c10: [number, number, number] = [
        shade1A * 0.96,
        shade1A * 0.94,
        shade1A * 1.0,
      ];
      const c11: [number, number, number] = [
        shade1B * 0.96,
        shade1B * 0.94,
        shade1B * 1.0,
      ];

      const u0 = (s / radialSegs) * 10;
      const u1 = ((s + 1) / radialSegs) * 10;
      const uv00: [number, number] = [u0, d0.vCoord * 2.0];
      const uv01: [number, number] = [u1, d0.vCoord * 2.0];
      const uv10: [number, number] = [u0, d1.vCoord * 2.0];
      const uv11: [number, number] = [u1, d1.vCoord * 2.0];

      const h0: [number, number] = [0.0, d0.seamHeat];
      const h1: [number, number] = [0.0, d1.seamHeat];

      // Smooth circumferential guide normals per band (keeps architectural edges sharp between bands)
      const g0: [number, number, number] = [
        Math.cos(t0) * nrBase,
        nyBase,
        Math.sin(t0) * nrBase,
      ];
      const g1: [number, number, number] = [
        Math.cos(t1) * nrBase,
        nyBase,
        Math.sin(t1) * nrBase,
      ];

      // Winding verified: (p01 - p00) x (p10 - p00) = (+theta) x (+profile) = outward/upward!
      pushFacetTriangle(
        buf,
        p00,
        p01,
        p10,
        uv00,
        uv01,
        uv10,
        c00,
        c01,
        c10,
        h0,
        h0,
        h1,
        g0,
        g1,
        g0
      );
      pushFacetTriangle(
        buf,
        p01,
        p11,
        p10,
        uv01,
        uv11,
        uv10,
        c01,
        c11,
        c10,
        h0,
        h1,
        h1,
        g1,
        g1,
        g0
      );
    }
  }

  // Add 6 sculpted low hexagonal obsidian plinth clasps around the LOWER step
  // (y = 0.00..0.28, r = 3.47..3.66) — strictly below the y = 0.38 top terrace so
  // they accentuate the hexagonal silhouette without ever interfering with r = 3.35 braziers.
  for (let k = 0; k < 6; k++) {
    const centerAngle = (k / 6) * TWO_PI + Math.PI / 6;
    appendObsidianButtress(buf, centerAngle);
  }

  return finalizeBuffers(buf, false);
}

function appendObsidianButtress(buf: SculptBuffers, angle: number): void {
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  // Tangent vector perpendicular to radial direction
  const tx = -sinA;
  const tz = cosA;

  const toWorld = (
    r: number,
    t: number,
    y: number
  ): [number, number, number] => [
    cosA * r + tx * t,
    y,
    sinA * r + tz * t,
  ];

  // Beveled trapezoidal basalt anchor clasp resting cleanly on y = 0, max r = 3.66
  const hwBot = 0.24;
  const hwTop = 0.16;
  const rIn = 3.44;
  const rOutBot = 3.66;
  const rOutTop = 3.59;
  const yTop = 0.27;
  const yMid = 0.17;

  const bIL = toWorld(rIn, -hwBot, 0.0);
  const bIR = toWorld(rIn, hwBot, 0.0);
  const bOL = toWorld(rOutBot, -hwBot * 0.85, 0.0);
  const bOR = toWorld(rOutBot, hwBot * 0.85, 0.0);

  const mOL = toWorld(rOutBot - 0.02, -hwBot * 0.78, yMid);
  const mOR = toWorld(rOutBot - 0.02, hwBot * 0.78, yMid);

  const tIL = toWorld(rIn, -hwTop, yTop);
  const tIR = toWorld(rIn, hwTop, yTop);
  const tOL = toWorld(rOutTop, -hwTop * 0.82, yTop);
  const tOR = toWorld(rOutTop, hwTop * 0.82, yTop);

  const dark: [number, number, number] = [0.74, 0.71, 0.76];
  const edge: [number, number, number] = [1.05, 1.0, 1.06];
  const zeroH: [number, number] = [0.0, 0.0];
  const uv0: [number, number] = [0, 0];
  const uv1: [number, number] = [0.6, 0];
  const uv2: [number, number] = [0.6, 0.6];
  const uv3: [number, number] = [0, 0.6];

  const quad = (
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    d: readonly [number, number, number],
    ca: readonly [number, number, number],
    cb: readonly [number, number, number],
    cc: readonly [number, number, number],
    cd: readonly [number, number, number]
  ): void => {
    pushFacetTriangle(buf, a, b, c, uv0, uv1, uv2, ca, cb, cc, zeroH, zeroH, zeroH);
    pushFacetTriangle(buf, a, c, d, uv0, uv2, uv3, ca, cc, cd, zeroH, zeroH, zeroH);
  };

  // Top bevelled face (+Y)
  quad(tIL, tIR, tOR, tOL, edge, edge, edge, edge);
  // Sloped upper front (+radial, +Y)
  quad(tOR, mOR, mOL, tOL, edge, dark, dark, edge);
  // Lower vertical front (+radial)
  quad(mOR, bOR, bOL, mOL, dark, dark, dark, dark);
  // Left flank (-tangent)
  quad(bIL, tIL, mOL, bOL, dark, edge, dark, dark);
  pushFacetTriangle(buf, tIL, tOL, mOL, uv0, uv1, uv2, edge, edge, dark, zeroH, zeroH, zeroH);
  // Right flank (+tangent)
  quad(bIR, bOR, mOR, tIR, dark, dark, dark, edge);
  pushFacetTriangle(buf, tIR, mOR, tOR, uv0, uv1, uv2, edge, dark, edge, zeroH, zeroH, zeroH);
}

// ---------------------------------------------------------------------------
// 2. Jagged Volcanic Rock Crater Walls & Inner Magma Bowl (r = 0..3.10)
// ---------------------------------------------------------------------------

interface CraterRingBase {
  readonly r: number;
  readonly y: number;
  readonly radialNoiseAmp: number;
  readonly heightNoiseAmp: number;
  readonly rimFactor: number; // 1 at rim crest
  readonly innerFactor: number; // 1 along inner magma wall
  readonly outerFactor: number; // 1 along outer fractured slope
  readonly vCoord: number;
}

function buildVolcanicCraterGeometry(
  spireSpecs: readonly SpireSpec[]
): THREE.BufferGeometry {
  // Cross-section from solid central bowl floor -> incandescent inner cliff ->
  // jagged volcanic rim crest -> terraced fractured outer basalt slope -> basal scree skirt.
  //
  // Magma pool spec: disc r = 2.28 at y = 0.42 (convective heave +-0.16 => y = 0.26..0.58).
  // - Central bowl floor sits safely at y = 0.14..0.22 (< 0.26) so zero z-fighting!
  // - Inner shoreline climbs from r = 1.98 (y = 0.25) -> r = 2.14 (y = 0.42) -> r = 2.24 (y = 0.58),
  //   so magma disc r = 2.28 interlocks tightly INTO the jagged rock wall with ZERO gaps!
  // - Rim crest reaches r = 2.34..2.56, height 0.72..1.34!
  // - Outer foot seats cleanly into dais top (y = 0.38) at r = 3.04..3.10!
  const rings: readonly CraterRingBase[] = [
    // Recessed magma bowl floor
    { r: 0.04, y: 0.14, radialNoiseAmp: 0.0, heightNoiseAmp: 0.01, rimFactor: 0.0, innerFactor: 1.0, outerFactor: 0.0, vCoord: 0.0 },
    { r: 0.95, y: 0.16, radialNoiseAmp: 0.04, heightNoiseAmp: 0.02, rimFactor: 0.0, innerFactor: 1.0, outerFactor: 0.0, vCoord: 0.22 },
    { r: 1.62, y: 0.19, radialNoiseAmp: 0.06, heightNoiseAmp: 0.03, rimFactor: 0.0, innerFactor: 1.0, outerFactor: 0.0, vCoord: 0.42 },
    { r: 1.92, y: 0.24, radialNoiseAmp: 0.07, heightNoiseAmp: 0.04, rimFactor: 0.0, innerFactor: 1.0, outerFactor: 0.0, vCoord: 0.55 },
    // Magma shoreline & inner incandescent wall (cradles magma pool r = 2.28 at y = 0.42)
    { r: 2.06, y: 0.34, radialNoiseAmp: 0.08, heightNoiseAmp: 0.05, rimFactor: 0.1, innerFactor: 1.0, outerFactor: 0.0, vCoord: 0.68 },
    { r: 2.14, y: 0.46, radialNoiseAmp: 0.09, heightNoiseAmp: 0.06, rimFactor: 0.25, innerFactor: 0.96, outerFactor: 0.0, vCoord: 0.8 },
    { r: 2.21, y: 0.60, radialNoiseAmp: 0.10, heightNoiseAmp: 0.08, rimFactor: 0.48, innerFactor: 0.82, outerFactor: 0.0, vCoord: 0.94 },
    { r: 2.28, y: 0.76, radialNoiseAmp: 0.12, heightNoiseAmp: 0.12, rimFactor: 0.74, innerFactor: 0.62, outerFactor: 0.05, vCoord: 1.08 },
    // Inner rim lip -> jagged crown crest
    { r: 2.36, y: 0.93, radialNoiseAmp: 0.13, heightNoiseAmp: 0.18, rimFactor: 0.92, innerFactor: 0.36, outerFactor: 0.14, vCoord: 1.24 },
    { r: 2.46, y: 1.04, radialNoiseAmp: 0.14, heightNoiseAmp: 0.22, rimFactor: 1.0, innerFactor: 0.16, outerFactor: 0.3, vCoord: 1.4 },
    { r: 2.57, y: 0.98, radialNoiseAmp: 0.15, heightNoiseAmp: 0.20, rimFactor: 0.88, innerFactor: 0.04, outerFactor: 0.54, vCoord: 1.56 },
    // Terraced fractured basalt outer slope
    { r: 2.68, y: 0.84, radialNoiseAmp: 0.15, heightNoiseAmp: 0.16, rimFactor: 0.62, innerFactor: 0.0, outerFactor: 0.78, vCoord: 1.74 },
    { r: 2.79, y: 0.70, radialNoiseAmp: 0.14, heightNoiseAmp: 0.13, rimFactor: 0.38, innerFactor: 0.0, outerFactor: 0.94, vCoord: 1.92 },
    { r: 2.90, y: 0.56, radialNoiseAmp: 0.12, heightNoiseAmp: 0.10, rimFactor: 0.18, innerFactor: 0.0, outerFactor: 1.0, vCoord: 2.12 },
    { r: 2.99, y: 0.44, radialNoiseAmp: 0.09, heightNoiseAmp: 0.06, rimFactor: 0.06, innerFactor: 0.0, outerFactor: 0.85, vCoord: 2.28 },
    // Embedded cleanly beneath dais deck (y = 0.38) inside r <= 3.10
    { r: 3.06, y: 0.33, radialNoiseAmp: 0.04, heightNoiseAmp: 0.02, rimFactor: 0.0, innerFactor: 0.0, outerFactor: 0.3, vCoord: 2.44 },
  ];

  const radialSegs = 128;
  const ringCount = rings.length;
  const cols = radialSegs + 1; // column radialSegs wraps seam UV cleanly

  const vertCount = ringCount * cols;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);
  const heats = new Float32Array(vertCount * 2);

  // Precompute angular ridge swells aligned beneath each of the 12 horn-spires
  const evaluateSpireRidge = (theta: number): number => {
    let ridge = 0;
    for (let i = 0; i < spireSpecs.length; i++) {
      const sp = spireSpecs[i];
      const d = angularDiff(theta, sp.angle);
      const span = sp.isPrimary ? 0.28 : 0.22;
      if (d < span) {
        const t = 1 - d / span;
        const h = t * t * (sp.isPrimary ? 1.0 : 0.65);
        if (h > ridge) ridge = h;
      }
    }
    return ridge;
  };

  for (let rIdx = 0; rIdx < ringCount; rIdx++) {
    const ring = rings[rIdx];

    for (let s = 0; s < cols; s++) {
      // Exact periodic angle so column 0 and column radialSegs have identical 3D coords
      const sWrapped = s === radialSegs ? 0 : s;
      const theta = (sWrapped / radialSegs) * TWO_PI;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      // Periodic 3D sample coordinates (seam-free across theta = 0 / 2*PI!)
      const sx = cosT * ring.r;
      const sz = sinT * ring.r;
      const sy = ring.y;

      const macroFbm = fbm3(sx * 0.85 + 3.1, sy * 1.15, sz * 0.85 - 2.4, 4);
      const cragRidge = ridged3(sx * 1.45 - 5.2, sy * 1.8, sz * 1.45 + 1.7, 4);
      const microChisel = ridged3(sx * 3.1 + 1.4, sy * 2.9, sz * 3.1 - 3.3, 3);

      // Sculpted volcanic spire foundations & hero camera viewing breach
      const spireSwell = evaluateSpireRidge(theta);
      const breachDist = angularDiff(theta, HERO_BREACH_ANGLE);
      const heroBreach = smoothstep(0.32, 0.0, breachDist);
      const fissure = evaluateFissureMask(theta);

      // Angular columnar basalt striation (sharp vertical rock ridges)
      const basaltFacet =
        Math.pow(Math.abs(Math.sin(theta * 18 + macroFbm * 1.4)), 0.65) - 0.5;

      // Radial displacement: jagged rock headlands & fractured ledges
      let dr =
        (macroFbm * 0.65 + (cragRidge - 0.5) * 0.72 + basaltFacet * 0.25) *
        ring.radialNoiseAmp;
      // Pull rock inward slightly inside deep fissures & push outward beneath spire roots
      dr += spireSwell * 0.1 * ring.outerFactor;
      dr -= fissure * 0.09 * (ring.rimFactor + ring.outerFactor * 0.6);

      // Height displacement: jagged crest (0.72..1.35m) with basalt strata steps
      let dy =
        (macroFbm * 0.55 + (cragRidge - 0.45) * 0.95 + (microChisel - 0.5) * 0.35) *
        ring.heightNoiseAmp;
      dy += spireSwell * 0.24 * ring.rimFactor;
      dy -= heroBreach * 0.22 * ring.rimFactor;
      dy -= fissure * 0.16 * ring.rimFactor;

      // Subtle layered basalt terrace stepping along outer slope
      let finalY = ring.y + dy;
      if (ring.outerFactor > 0.2) {
        const terraceStep = 0.14;
        const q = Math.floor(finalY / terraceStep) * terraceStep;
        const frac = (finalY - q) / terraceStep;
        const steppedY = q + smoothstep(0.18, 0.82, frac) * terraceStep;
        finalY = lerp(finalY, steppedY, ring.outerFactor * 0.42);
      }

      let finalR = ring.r + dr;

      // Hard geometric safety invariants:
      // 1. Keep bowl floor strictly below lowest lava heave (y <= 0.24 for rIdx <= 3)
      if (rIdx <= 2) {
        finalY = clamp(finalY, 0.12, 0.22);
      }
      // 2. Keep shoreline hugging r ~ 2.02..2.22 so magma disc r = 2.28 seals seamlessly
      if (rIdx === 4 || rIdx === 5) {
        finalR = clamp(finalR, 1.98, 2.22);
      }
      // 3. Keep outer crater rim & foot strictly within crater radius budget <= 3.10
      if (rIdx >= ringCount - 2) {
        finalR = clamp(finalR, 2.86, 3.10);
      }
      if (rIdx === ringCount - 1) {
        finalY = clamp(finalY, 0.30, 0.35);
      }
      // 4. Rim height budget (0.35..1.35)
      finalY = clamp(finalY, 0.12, 1.35);

      const px = cosT * finalR;
      const pz = sinT * finalR;

      const idx = rIdx * cols + s;
      positions[idx * 3] = px;
      positions[idx * 3 + 1] = finalY;
      positions[idx * 3 + 2] = pz;

      // Tileable UV coordinates (never mutating shared ctx.textures repeat)
      uvs[idx * 2] = (s / radialSegs) * 8.0;
      uvs[idx * 2 + 1] = ring.vCoord * 1.85;

      // Ambient occlusion + scorched iron-oxide / obsidian edge vertex tint
      const creviceAO = clamp(0.62 + cragRidge * 0.48 + microChisel * 0.18, 0.48, 1.24);
      const innerScorch = clamp(
        (1 - smoothstep(1.95, 2.52, finalR)) * (1 - smoothstep(0.35, 1.05, finalY)),
        0,
        1
      );
      const fissureDark = 1 - fissure * 0.25;

      const rTint = clamp(creviceAO * (1 + innerScorch * 0.28) * fissureDark, 0.38, 1.32);
      const gTint = clamp(creviceAO * (1 - innerScorch * 0.16) * fissureDark, 0.35, 1.2);
      const bTint = clamp(creviceAO * (1 - innerScorch * 0.28) * fissureDark, 0.34, 1.18);

      colors[idx * 3] = rTint;
      colors[idx * 3 + 1] = gTint;
      colors[idx * 3 + 2] = bTint;

      // Thermal heat attribute:
      // aHeat.x = inner crater rim proximity under-glow (r < 2.25, y < 0.85)
      // aHeat.y = scorched magma crack / radial fissure veins
      const innerProximity =
        (1 - smoothstep(1.92, 2.38, finalR)) * (1 - smoothstep(0.38, 0.92, finalY));
      const rimEdgeGlow =
        ring.innerFactor * (1 - smoothstep(0.32, 0.88, finalY)) * 0.95;
      const heatZone = clamp(Math.max(innerProximity, rimEdgeGlow), 0, 1);

      const crackVein = clamp(
        fissure * (0.45 + 0.55 * (1 - smoothstep(0.4, 1.25, finalY))) * (1 - smoothstep(2.1, 2.98, finalR) * 0.55) +
          (1 - cragRidge) * innerProximity * 0.72,
        0,
        1
      );

      heats[idx * 2] = heatZone;
      heats[idx * 2 + 1] = crackVein;
    }
  }

  // Indices with verified outward/upward winding: (a, b, c) & (b, d, c)
  const indices: number[] = [];
  for (let rIdx = 0; rIdx < ringCount - 1; rIdx++) {
    for (let s = 0; s < radialSegs; s++) {
      const a = rIdx * cols + s;
      const b = rIdx * cols + s + 1;
      const c = (rIdx + 1) * cols + s;
      const d = (rIdx + 1) * cols + s + 1;

      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aHeat', new THREE.BufferAttribute(heats, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Weld seam normals across s = 0 and s = radialSegs so there is ZERO vertical seam
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  for (let rIdx = 0; rIdx < ringCount; rIdx++) {
    const i0 = rIdx * cols;
    const i1 = rIdx * cols + radialSegs;
    const nx = normAttr.getX(i0) + normAttr.getX(i1);
    const ny = normAttr.getY(i0) + normAttr.getY(i1);
    const nz = normAttr.getZ(i0) + normAttr.getZ(i1);
    const len = Math.hypot(nx, ny, nz) || 1;
    normAttr.setXYZ(i0, nx / len, ny / len, nz / len);
    normAttr.setXYZ(i1, nx / len, ny / len, nz / len);
  }
  normAttr.needsUpdate = true;

  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return geo;
}

// ---------------------------------------------------------------------------
// 3. 12 Sculpted Jagged Basalt Horn-Spires + Flank Splinters + Rim Ledges
// ---------------------------------------------------------------------------

interface HornParams {
  readonly baseAngle: number;
  readonly baseRadius: number;
  readonly baseY: number;
  readonly height: number;
  readonly tiltOut: number;
  readonly tiltTangent: number;
  readonly baseWidth: number;
  readonly radialFlatten: number;
  readonly sides: number;
  readonly rings: number;
  readonly twist: number;
  readonly seed: number;
  readonly maxRadiusClamp: number;
}

function appendSculptedBasaltHorn(buf: SculptBuffers, p: HornParams): void {
  const rand = seededRand(p.seed);
  const cosA = Math.cos(p.baseAngle);
  const sinA = Math.sin(p.baseAngle);
  // Radial outward axis and tangential axis in XZ
  const rx = cosA;
  const rz = sinA;
  const tx = -sinA;
  const tz = cosA;

  // Irregular faceted basalt prism angles (fractured hexagonal/pentagonal cleavage)
  const sideAngles: number[] = [];
  const sideRadii: number[] = [];
  for (let j = 0; j < p.sides; j++) {
    const a = (j / p.sides) * TWO_PI + (rand() - 0.5) * (0.28 / p.sides) * TWO_PI;
    sideAngles.push(a);
    // Elongate slightly along outer/inner crest blade for fierce volcanic horn silhouette
    const ridgeBoost = 0.8 + rand() * 0.42;
    sideRadii.push(ridgeBoost);
  }

  // Oblique obsidian chisel bevel across the tip
  const tipShearAngle = rand() * TWO_PI;
  const tipShearAmp = 0.08 + rand() * 0.07;

  // Precompute ring vertices [ringIdx][sideIdx]
  const ringPos: [number, number, number][][] = [];
  const ringGuideNorm: [number, number, number][][] = [];
  const ringColor: [number, number, number][][] = [];
  const ringHeat: [number, number][][] = [];
  const ringU: number[] = [];

  for (let j = 0; j <= p.sides; j++) {
    ringU.push((j / p.sides) * 2.2);
  }

  for (let r = 0; r <= p.rings; r++) {
    const t = r / p.rings; // 0 = buried root, 1 = fractured tip base
    // Volcanic horn curved spine: rises steep near crater, flares slightly outward like a crown
    const ySpine = p.baseY + t * p.height;
    const flareCurve = Math.pow(t, 1.32) * p.height * Math.tan(p.tiltOut);
    const tangentSway = Math.sin(t * Math.PI * 0.9) * p.height * p.tiltTangent;

    // Stepped chipped basalt tapering profile (sharp obsidian notches along spire)
    let taper = Math.pow(1 - t * 0.92, 0.84);
    const notch =
      Math.sin(t * Math.PI * 4.5 + p.seed * 0.13) > 0.65 ? 0.91 : 1.0;
    taper *= notch;

    const spineR = p.baseRadius + flareCurve;
    const spineX = rx * spineR + tx * tangentSway;
    const spineZ = rz * spineR + tz * tangentSway;

    const rowPos: [number, number, number][] = [];
    const rowNorm: [number, number, number][] = [];
    const rowCol: [number, number, number][] = [];
    const rowHeat: [number, number][] = [];

    for (let j = 0; j < p.sides; j++) {
      const phi = sideAngles[j] + t * p.twist;
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);

      const chipNoise =
        1.0 +
        fbm3(cosP * 1.8 + p.seed * 0.01, t * 3.8, sinP * 1.8, 3) * 0.24;
      const radLocal = p.baseWidth * sideRadii[j] * taper * chipNoise;

      // Local radial vs tangent offset
      const offR = cosP * radLocal * p.radialFlatten;
      const offT = sinP * radLocal;

      let vx = spineX + rx * offR + tx * offT;
      let vz = spineZ + rz * offR + tz * offT;
      let vy =
        ySpine +
        Math.cos(phi - tipShearAngle) * tipShearAmp * t * p.height * 0.28;

      // Enforce radius ceiling so no spire ever intrudes on r = 3.35 runic ring / braziers
      const distXZ = Math.hypot(vx, vz);
      if (distXZ > p.maxRadiusClamp) {
        const scale = p.maxRadiusClamp / distXZ;
        vx *= scale;
        vz *= scale;
      }
      vy = Math.max(0.24, vy);

      rowPos.push([vx, vy, vz]);

      // Outward guide normal in caldera space
      const gx = rx * cosP + tx * sinP;
      const gz = rz * cosP + tz * sinP;
      const gy = 0.22;
      const gl = Math.hypot(gx, gy, gz) || 1;
      rowNorm.push([gx / gl, gy / gl, gz / gl]);

      // Vertex color: charred soot near base, gleaming dark obsidian facets toward chipped peak
      const edgeSheen = 0.72 + t * 0.42 + (sideRadii[j] - 1) * 0.2;
      const inwardFacing = clamp(-cosP * 0.5 + 0.5, 0, 1);
      const scorchMix = inwardFacing * (1 - smoothstep(0.32, 1.18, vy));
      rowCol.push([
        clamp(edgeSheen * (1 + scorchMix * 0.34), 0.45, 1.3),
        clamp(edgeSheen * (1 - scorchMix * 0.14), 0.42, 1.18),
        clamp(edgeSheen * (1 - scorchMix * 0.24), 0.42, 1.16),
      ]);

      // Inner-facing lower surfaces of the basalt horns catch glowing magma heat & scorched fissures
      const localR = Math.hypot(vx, vz);
      const underGlow =
        inwardFacing *
        (1 - smoothstep(0.32, 1.12, vy)) *
        (1 - smoothstep(2.05, 2.75, localR));
      const verticalCrack =
        inwardFacing *
        (1 - smoothstep(0.35, 1.32, vy)) *
        smoothstep(0.45, 0.92, ridged3(vx * 2.2, vy * 2.4, vz * 2.2, 3));

      rowHeat.push([clamp(underGlow * 0.95, 0, 1), clamp(verticalCrack * 0.75, 0, 1)]);
    }

    ringPos.push(rowPos);
    ringGuideNorm.push(rowNorm);
    ringColor.push(rowCol);
    ringHeat.push(rowHeat);
  }

  // Build faceted prism side faces (verified outward winding: (+s) x (+phi))
  for (let r = 0; r < p.rings; r++) {
    const v0 = (r / p.rings) * 2.4;
    const v1 = ((r + 1) / p.rings) * 2.4;

    for (let j = 0; j < p.sides; j++) {
      const jNext = (j + 1) % p.sides;

      const a = ringPos[r][j];
      const b = ringPos[r][jNext];
      const c = ringPos[r + 1][j];
      const d = ringPos[r + 1][jNext];

      const na = ringGuideNorm[r][j];
      const nb = ringGuideNorm[r][jNext];
      const nc = ringGuideNorm[r + 1][j];
      const nd = ringGuideNorm[r + 1][jNext];

      const ca = ringColor[r][j];
      const cb = ringColor[r][jNext];
      const cc = ringColor[r + 1][j];
      const cd = ringColor[r + 1][jNext];

      const ha = ringHeat[r][j];
      const hb = ringHeat[r][jNext];
      const hc = ringHeat[r + 1][j];
      const hd = ringHeat[r + 1][jNext];

      const uvA: [number, number] = [ringU[j], v0];
      const uvB: [number, number] = [ringU[j + 1], v0];
      const uvC: [number, number] = [ringU[j], v1];
      const uvD: [number, number] = [ringU[j + 1], v1];

      pushFacetTriangle(buf, a, c, b, uvA, uvC, uvB, ca, cc, cb, ha, hc, hb, na, nc, nb);
      pushFacetTriangle(buf, b, c, d, uvB, uvC, uvD, cb, cc, cd, hb, hc, hd, nb, nc, nd);
    }
  }

  // Razor-sharp oblique volcanic fang apex
  const topRow = ringPos[p.rings];
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let j = 0; j < p.sides; j++) {
    cx += topRow[j][0];
    cy += topRow[j][1];
    cz += topRow[j][2];
  }
  cx /= p.sides;
  cy /= p.sides;
  cz /= p.sides;

  // Slightly flare tip outward along horn curve
  const tipExtend = Math.max(0.08, p.baseWidth * 0.55);
  let tipX = cx + rx * tipExtend * Math.sin(p.tiltOut);
  let tipZ = cz + rz * tipExtend * Math.sin(p.tiltOut);
  const tipY = cy + tipExtend * Math.cos(p.tiltOut);
  const tipDist = Math.hypot(tipX, tipZ);
  if (tipDist > p.maxRadiusClamp) {
    const s = p.maxRadiusClamp / tipDist;
    tipX *= s;
    tipZ *= s;
  }

  const tipPos: [number, number, number] = [tipX, tipY, tipZ];
  const tipNorm: [number, number, number] = [rx * 0.25, 0.96, rz * 0.25];
  const tipCol: [number, number, number] = [1.16, 1.12, 1.16];
  const tipHeat: [number, number] = [0.0, 0.0];
  const tipUv: [number, number] = [1.1, 2.75];

  for (let j = 0; j < p.sides; j++) {
    const jNext = (j + 1) % p.sides;
    pushFacetTriangle(
      buf,
      topRow[j],
      tipPos,
      topRow[jNext],
      [ringU[j], 2.4],
      tipUv,
      [ringU[j + 1], 2.4],
      ringColor[p.rings][j],
      tipCol,
      ringColor[p.rings][jNext],
      ringHeat[p.rings][j],
      tipHeat,
      ringHeat[p.rings][jNext],
      ringGuideNorm[p.rings][j],
      tipNorm,
      ringGuideNorm[p.rings][jNext]
    );
  }
}

// Sculpted angular obsidian boulder/shard for crater-foot scree & inner rim shelves
function appendObsidianShard(
  buf: SculptBuffers,
  cx: number,
  cy: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number,
  yaw: number,
  pitch: number,
  heatInner: number,
  seed: number
): void {
  const rand = seededRand(seed);
  // 8-vertex sheared rocky crystal / angular basalt block
  const baseVerts: [number, number, number][] = [
    [-0.95, -0.55, -0.82],
    [0.92, -0.52, -0.78],
    [0.88, -0.58, 0.86],
    [-0.86, -0.54, 0.90],
    [-0.68, 0.62, -0.58],
    [0.72, 0.74, -0.52],
    [0.64, 0.56, 0.68],
    [-0.58, 0.82, 0.54],
  ];

  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);

  const verts: [number, number, number][] = [];
  const cols: [number, number, number][] = [];
  const heats: [number, number][] = [];

  for (let i = 0; i < baseVerts.length; i++) {
    const bv = baseVerts[i];
    const jx = (bv[0] + (rand() - 0.5) * 0.26) * sx;
    const jy = (bv[1] + (rand() - 0.5) * 0.22) * sy;
    const jz = (bv[2] + (rand() - 0.5) * 0.26) * sz;

    // Pitch around X then yaw around Y
    const py = jy * cosP - jz * sinP;
    const pz = jy * sinP + jz * cosP;
    const rx = jx * cosY + pz * sinY;
    const rz = -jx * sinY + pz * cosY;

    const wx = cx + rx;
    const wy = Math.max(0.32, cy + py);
    const wz = cz + rz;

    verts.push([wx, wy, wz]);

    const topShade = bv[1] > 0 ? 1.06 : 0.72;
    cols.push([
      topShade * (1 + heatInner * 0.22),
      topShade * (1 - heatInner * 0.1),
      topShade * (1 - heatInner * 0.18),
    ]);

    const lowerMask = bv[1] < 0 ? 1.0 : 0.25;
    heats.push([heatInner * lowerMask, heatInner * 0.55 * lowerMask]);
  }

  // Outward CCW faces of the cube topology
  const faces: readonly [number, number, number, number][] = [
    [4, 7, 6, 5], // top (+Y)
    [0, 1, 2, 3], // bottom (-Y)
    [3, 2, 6, 7], // front (+Z)
    [1, 0, 4, 5], // back (-Z)
    [0, 3, 7, 4], // left (-X)
    [2, 1, 5, 6], // right (+X)
  ];

  const uv0: [number, number] = [0, 0];
  const uv1: [number, number] = [0.7, 0];
  const uv2: [number, number] = [0.7, 0.7];
  const uv3: [number, number] = [0, 0.7];

  for (let f = 0; f < faces.length; f++) {
    const [i0, i1, i2, i3] = faces[f];
    pushFacetTriangle(
      buf,
      verts[i0],
      verts[i1],
      verts[i2],
      uv0,
      uv1,
      uv2,
      cols[i0],
      cols[i1],
      cols[i2],
      heats[i0],
      heats[i1],
      heats[i2]
    );
    pushFacetTriangle(
      buf,
      verts[i0],
      verts[i2],
      verts[i3],
      uv0,
      uv2,
      uv3,
      cols[i0],
      cols[i2],
      cols[i3],
      heats[i0],
      heats[i2],
      heats[i3]
    );
  }
}

function buildSpiresAndShardsGeometry(
  spireSpecs: readonly SpireSpec[]
): THREE.BufferGeometry {
  const buf = createSculptBuffers();
  const rand = seededRand(819273);

  // 1. 12 Hero Sculpted Jagged Basalt Horn-Spires (Volcanic Crown)
  for (let i = 0; i < spireSpecs.length; i++) {
    const sp = spireSpecs[i];

    appendSculptedBasaltHorn(buf, {
      baseAngle: sp.angle,
      baseRadius: sp.baseRadius,
      baseY: 0.28,
      height: sp.height,
      tiltOut: sp.tiltOut,
      tiltTangent: (rand() - 0.5) * 0.08,
      baseWidth: sp.baseWidth,
      radialFlatten: 0.78,
      sides: sp.sides,
      rings: 8,
      twist: sp.twist,
      seed: sp.seed,
      maxRadiusClamp: 3.12,
    });

    // Companion fractured basalt shoulder splinters wedged at the foot of each horn
    const flankCount = sp.isPrimary ? 2 : 1;
    for (let f = 0; f < flankCount; f++) {
      const sideSign = f === 0 ? 1 : -1;
      const flankAngle = sp.angle + sideSign * (0.11 + rand() * 0.05);
      appendSculptedBasaltHorn(buf, {
        baseAngle: flankAngle,
        baseRadius: sp.baseRadius + 0.14 + rand() * 0.08,
        baseY: 0.28,
        height: sp.height * (0.44 + rand() * 0.16),
        tiltOut: sp.tiltOut + 0.1 + rand() * 0.08,
        tiltTangent: sideSign * (0.08 + rand() * 0.06),
        baseWidth: sp.baseWidth * (0.56 + rand() * 0.12),
        radialFlatten: 0.84,
        sides: 5,
        rings: 5,
        twist: (rand() - 0.5) * 0.25,
        seed: sp.seed + 53 * (f + 1),
        maxRadiusClamp: 3.12,
      });
    }
  }

  // 2. 10 Inner Crater Overhang Basalt Ledges cradling the boiling magma shoreline
  //    (r ~ 2.14..2.25, y ~ 0.56..0.72) catching intense molten orange under-glow
  for (let i = 0; i < 10; i++) {
    const a = ((i + 0.45) / 10) * TWO_PI + (rand() - 0.5) * 0.14;
    // Keep hero breach clean and legible
    if (angularDiff(a, HERO_BREACH_ANGLE) < 0.24) {
      continue;
    }
    const r = 2.17 + rand() * 0.08;
    appendObsidianShard(
      buf,
      Math.cos(a) * r,
      0.57 + rand() * 0.11,
      Math.sin(a) * r,
      0.11 + rand() * 0.05,
      0.09 + rand() * 0.05,
      0.15 + rand() * 0.07,
      a + Math.PI * 0.5,
      -0.16 - rand() * 0.12,
      0.92,
      9000 + i * 71
    );
  }

  // 3. 16 Fractured Volcanic Scree Shards seated around the outer crater skirt
  //    (strictly inside r <= 3.12 so r = 3.35 runic ring & braziers stay spotless!)
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TWO_PI + (rand() - 0.5) * 0.18;
    const r = 2.86 + rand() * 0.11;
    appendObsidianShard(
      buf,
      Math.cos(a) * r,
      0.41 + rand() * 0.06,
      Math.sin(a) * r,
      0.09 + rand() * 0.05,
      0.07 + rand() * 0.06,
      0.09 + rand() * 0.05,
      rand() * TWO_PI,
      (rand() - 0.5) * 0.35,
      0.0,
      14000 + i * 97
    );
  }

  return finalizeBuffers(buf, false);
}

// ---------------------------------------------------------------------------
// Custom Thermal Scorched-Crack & Inner Rim Under-Glow PBR Material Hook
// (Strict GLSL ES 1.00 hygiene, zero symbol collisions, Three.js r187 chunks)
// ---------------------------------------------------------------------------

interface ThermalUniforms {
  uThermalPulse: { value: number };
  uThermalTime: { value: number };
  uThermalIntensity: { value: number };
  uThermalSurge: { value: number };
}

const CALDERA_VERT_PARS = /* glsl */ `
attribute vec2 aHeat;
varying vec2 vHeat;
varying vec3 vLocalPos;
varying vec3 vLocalNormal;
`;

const CALDERA_VERT_BODY = /* glsl */ `
vHeat = aHeat;
vLocalPos = position;
vLocalNormal = normal;
`;

const CALDERA_FRAG_PARS = /* glsl */ `
uniform float uThermalPulse;
uniform float uThermalTime;
uniform float uThermalIntensity;
uniform float uThermalSurge;
varying vec2 vHeat;
varying vec3 vLocalPos;
varying vec3 vLocalNormal;

float caldera_hash3(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.23));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float caldera_noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);

  float n000 = caldera_hash3(i + vec3(0.0, 0.0, 0.0));
  float n100 = caldera_hash3(i + vec3(1.0, 0.0, 0.0));
  float n010 = caldera_hash3(i + vec3(0.0, 1.0, 0.0));
  float n110 = caldera_hash3(i + vec3(1.0, 1.0, 0.0));
  float n001 = caldera_hash3(i + vec3(0.0, 0.0, 1.0));
  float n101 = caldera_hash3(i + vec3(1.0, 0.0, 1.0));
  float n011 = caldera_hash3(i + vec3(0.0, 1.0, 1.0));
  float n111 = caldera_hash3(i + vec3(1.0, 1.0, 1.0));

  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);

  float nxy0 = mix(nx00, nx10, f.y);
  float nxy1 = mix(nx01, nx11, f.y);

  return mix(nxy0, nxy1, f.z);
}

float caldera_crackWeb(vec3 p) {
  float n1 = caldera_noise3(p * 2.45);
  float n2 = caldera_noise3(p * 5.2 + vec3(3.7, -1.9, 2.3));
  float ridge1 = 1.0 - abs(n1 * 2.0 - 1.0);
  float ridge2 = 1.0 - abs(n2 * 2.0 - 1.0);
  float c1 = pow(max(ridge1, 0.0001), 6.0);
  float c2 = pow(max(ridge2, 0.0001), 7.0);
  return clamp(c1 * 0.85 + c2 * 0.55, 0.0, 1.0);
}

vec3 caldera_heatColor(float heat) {
  float h = clamp(heat, 0.0, 1.4);
  vec3 sootRed = vec3(0.42, 0.035, 0.004);
  vec3 moltenOrange = vec3(1.48, 0.34, 0.025);
  vec3 hotGold = vec3(2.55, 1.12, 0.20);
  vec3 col = mix(sootRed, moltenOrange, smoothstep(0.05, 0.58, h));
  col = mix(col, hotGold, smoothstep(0.55, 1.15, h));
  return col;
}
`;

const CALDERA_FRAG_EMISSIVE = /* glsl */ `
{
  float rXZ = length(vLocalPos.xz);
  vec3 nLocal = length(vLocalNormal) > 0.0001
    ? normalize(vLocalNormal)
    : vec3(0.0, 1.0, 0.0);

  // Spatial inner crater heat envelope: incandescent near r < 2.2, y < 0.8,
  // tapering cleanly to charred volcanic obsidian outside.
  float radialHeat = 1.0 - smoothstep(1.98, 2.46, rXZ);
  float heightHeat = 1.0 - smoothstep(0.36, 0.90, vLocalPos.y);
  float innerZone = clamp(radialHeat * heightHeat * 1.1 + vHeat.x * 0.88, 0.0, 1.0);

  // Inward-facing & downward-overhanging rock faces catch warm magma reflection
  vec2 inwardDir = -vLocalPos.xz / max(rXZ, 0.0001);
  float facingPit = clamp(dot(nLocal.xz, inwardDir) * 0.65 + 0.35, 0.0, 1.0);
  float facingDown = clamp(-nLocal.y * 0.55 + 0.45, 0.0, 1.0);
  float magmaCatch = mix(0.24, 1.0, facingPit * 0.72 + facingDown * 0.28);

  // Procedural fractured basalt micro-cracks blended with sculpted macro fissures
  float microCracks = caldera_crackWeb(vLocalPos);
  float fissureZone = clamp(vHeat.y, 0.0, 1.0);
  float crackField = clamp(
    microCracks * (innerZone * 0.95 + fissureZone * 0.75) +
    fissureZone * (0.28 + 0.72 * microCracks) * (0.65 + 0.35 * uThermalSurge),
    0.0,
    1.0
  );

  // Gentle organic convective shimmer along cracks & magma shoreline
  float wave = 0.86 + 0.14 * sin(
    uThermalTime * 2.25 + rXZ * 3.1 - vLocalPos.y * 4.2 + microCracks * 6.2831
  );
  float pulse = uThermalPulse * wave;

  // Soft scorched under-glow on inner rim + bright HDR molten seams in deep cracks
  float rimUnderGlow = innerZone * magmaCatch * (0.48 + 0.22 * uThermalSurge) * pulse;
  float crackEmber = pow(max(crackField, 0.0001), 1.35) * (1.08 + 0.55 * uThermalSurge) * pulse;

  // Extra blazing heat right along the lava contact shoreline (y ~ 0.34..0.54)
  float shorelineBand =
    (1.0 - smoothstep(1.98, 2.28, rXZ)) *
    (1.0 - smoothstep(0.42, 0.66, vLocalPos.y));
  float shoreGlow = shorelineBand * (0.65 + 0.35 * microCracks) * pulse;

  float totalHeat = clamp(
    (rimUnderGlow + crackEmber + shoreGlow * 0.65) * uThermalIntensity,
    0.0,
    1.38
  );

  float energyMask = smoothstep(0.03, 0.18, totalHeat);
  totalEmissiveRadiance += min(
    caldera_heatColor(totalHeat) * totalHeat * energyMask,
    vec3(2.75)
  );
}
`;

function createVolcanicMaterial(
  ctx: ElementContext,
  uniforms: ThermalUniforms,
  options: {
    readonly color: number;
    readonly roughness: number;
    readonly metalness: number;
    readonly bumpScale: number;
    readonly envMapIntensity: number;
    readonly cacheKey: string;
  }
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: options.color,
    map: ctx.textures.rockAlbedo,
    bumpMap: ctx.textures.rockBump,
    bumpScale: options.bumpScale,
    roughnessMap: ctx.textures.rockRoughness,
    roughness: options.roughness,
    metalness: options.metalness,
    vertexColors: true,
    envMapIntensity: options.envMapIntensity,
  });

  mat.customProgramCacheKey = () => options.cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uThermalPulse = uniforms.uThermalPulse;
    shader.uniforms.uThermalTime = uniforms.uThermalTime;
    shader.uniforms.uThermalIntensity = uniforms.uThermalIntensity;
    shader.uniforms.uThermalSurge = uniforms.uThermalSurge;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${CALDERA_VERT_PARS}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\n${CALDERA_VERT_BODY}`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${CALDERA_FRAG_PARS}`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\n${CALDERA_FRAG_EMISSIVE}`
      );
  };

  return mat;
}

// ---------------------------------------------------------------------------
// Public Sub-Module Factory
// ---------------------------------------------------------------------------

export function createFireCaldera(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'fire-caldera';

  const thermalUniforms: ThermalUniforms = {
    uThermalPulse: { value: 1.0 },
    uThermalTime: { value: 0.0 },
    uThermalIntensity: { value: 1.0 },
    uThermalSurge: { value: 0.0 },
  };

  const spireSpecs = buildSpireSpecs();

  // Build geometries
  const daisGeo = buildObsidianDaisGeometry();
  const craterGeo = buildVolcanicCraterGeometry(spireSpecs);
  const spiresGeo = buildSpiresAndShardsGeometry(spireSpecs);

  // Build PBR materials using shared procedural rock textures (never mutated!)
  const craterMat = createVolcanicMaterial(ctx, thermalUniforms, {
    color: 0x1c191b,
    roughness: 0.72,
    metalness: 0.18,
    bumpScale: 0.085,
    envMapIntensity: 1.15,
    cacheKey: 'fire-caldera-basalt-v1',
  });

  const daisMat = createVolcanicMaterial(ctx, thermalUniforms, {
    color: 0x19161a,
    roughness: 0.56,
    metalness: 0.24,
    bumpScale: 0.045,
    envMapIntensity: 1.28,
    cacheKey: 'fire-caldera-obsidian-dais-v1',
  });

  // Assemble meshes (3 draw calls total)
  const daisMesh = new THREE.Mesh(daisGeo, daisMat);
  daisMesh.name = 'fire-caldera-dais';
  daisMesh.castShadow = true;
  daisMesh.receiveShadow = true;

  const craterMesh = new THREE.Mesh(craterGeo, craterMat);
  craterMesh.name = 'fire-caldera-crater';
  craterMesh.castShadow = true;
  craterMesh.receiveShadow = true;

  const spiresMesh = new THREE.Mesh(spiresGeo, craterMat);
  spiresMesh.name = 'fire-caldera-spires';
  spiresMesh.castShadow = true;
  spiresMesh.receiveShadow = true;

  group.add(daisMesh, craterMesh, spiresMesh);

  let disposed = false;

  function update(state: ElementUpdateState): void {
    if (disposed) {
      return;
    }

    const t = state.time;
    const surge = clamp(state.surge, 0, 1.5);
    const intensity = clamp(state.intensity, 0, 2);

    // Gentle multi-harmonic volcanic thermal breathing (zero allocations)
    const breathe =
      0.92 +
      Math.sin(t * 1.65) * 0.065 +
      Math.sin(t * 3.1 + 1.2) * 0.035 +
      Math.sin(t * 5.7 + 0.4) * 0.018;

    thermalUniforms.uThermalTime.value = t;
    thermalUniforms.uThermalPulse.value = breathe * (1.0 + surge * 0.38);
    thermalUniforms.uThermalIntensity.value = 0.28 + intensity * 0.72;
    thermalUniforms.uThermalSurge.value = surge;
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;

    daisGeo.dispose();
    craterGeo.dispose();
    spiresGeo.dispose();

    // Dispose only locally created materials (never shared ctx.textures)
    craterMat.dispose();
    daisMat.dispose();

    group.clear();
  }

  return {
    group,
    update,
    dispose,
  };
}
