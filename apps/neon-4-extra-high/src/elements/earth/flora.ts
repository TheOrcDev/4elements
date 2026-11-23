import * as THREE from 'three';
import { ELEMENT_ANCHORS } from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

// ---------------------------------------------------------------------------
// Deterministic Seeded PRNG (Mulberry32)
// ---------------------------------------------------------------------------
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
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

function mixNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function angularDelta(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function hash2Terrain(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2DTerrain(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2Terrain(ix, iz);
  const b = hash2Terrain(ix + 1, iz);
  const c = hash2Terrain(ix, iz + 1);
  const d = hash2Terrain(ix + 1, iz + 1);

  return mixNum(mixNum(a, b, ux), mixNum(c, d, ux), uz);
}

function fbm2DTerrain(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2DTerrain(x * freq, z * freq);
    norm += amp;
    const nx = x * 0.8 - z * 0.6;
    const nz = x * 0.6 + z * 0.8;
    x = nx + 13.7;
    z = nz - 7.3;
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum / norm;
}

function signedFbm2DTerrain(x: number, z: number, octaves = 4): number {
  return fbm2DTerrain(x, z, octaves) * 2.0 - 1.0;
}

const TERRAIN_FISSURE_ANGLES = [-2.42, -0.84, 0.76, 2.04] as const;

function quantizeGeologicalTerrace(
  h: number,
  stepHeight: number,
  sharpness: number
): number {
  const scaled = h / stepHeight;
  const idx = Math.floor(scaled);
  const f = scaled - idx;
  const t = clamp((f - 0.54) / 0.46, 0, 1);
  const smoothRiser = t * t * (3 - 2 * t);
  const crispRiser = Math.pow(smoothRiser, sharpness);
  return (idx + crispRiser) * stepHeight;
}

// ---------------------------------------------------------------------------
// Earth Terraced Bedrock Surface Sampler (Local Space)
// Mirrors the exact stratified canyon bedrock height field in terrain.ts so
// every root, moss pillow, bonsai buttress, grass tuft, and fern frond roots
// with millimetre precision onto the rock ledges, fissures, and rim bluffs.
// ---------------------------------------------------------------------------
function sampleTerraceHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const theta = Math.atan2(z, x);

  const warpScale = smoothstep(0.45, 1.55, r) * (1.0 - smoothstep(2.95, 3.32, r));
  const wx = x + signedFbm2DTerrain(x * 0.58 + 3.1, z * 0.58 - 4.7, 3) * 0.28 * warpScale;
  const wz = z + signedFbm2DTerrain(x * 0.58 - 9.2, z * 0.58 + 6.4, 3) * 0.28 * warpScale;
  const wr = Math.hypot(wx, wz);

  const radialNorm = clamp((wr - 1.15) / 2.08, 0, 1);
  const smoothSlope = 1.0 - smoothstep(0.0, 1.0, radialNorm);
  let rawH = 0.34 + 0.92 * Math.pow(smoothSlope, 0.88);

  const backBluff1 = Math.exp(-Math.pow(angularDelta(theta, -1.78) / 0.58, 2));
  const backBluff2 = Math.exp(-Math.pow(angularDelta(theta, -0.78) / 0.48, 2));
  const leftFlankBluff = Math.exp(-Math.pow(angularDelta(theta, -2.68) / 0.44, 2));
  const rimRingMask =
    smoothstep(1.2, 1.5, r) * (1.0 - smoothstep(1.95, 2.55, r));
  const bluffBoost =
    (backBluff1 * 0.42 + backBluff2 * 0.35 + leftFlankBluff * 0.28) * rimRingMask;

  const frontGorge = Math.exp(-Math.pow(angularDelta(theta, 1.82) / 0.52, 2));
  const gorgeMask =
    smoothstep(1.26, 1.55, r) * (1.0 - smoothstep(2.85, 3.22, r));
  const gorgeCarve = frontGorge * 0.14 * gorgeMask;

  const ridgeRelief =
    signedFbm2DTerrain(wx * 0.85, wz * 0.85, 4) *
    0.14 *
    smoothstep(1.18, 1.65, r) *
    (1.0 - smoothstep(2.9, 3.28, r));

  rawH += bluffBoost - gorgeCarve + ridgeRelief;

  const terraced = quantizeGeologicalTerrace(rawH - 0.3, 0.275, 1.38) + 0.3;
  const terraceBlend =
    smoothstep(1.18, 1.48, r) * (1.0 - smoothstep(2.96, 3.26, r));
  let height = mixNum(rawH, terraced, 0.82 * terraceBlend);

  const microStone =
    signedFbm2DTerrain(x * 2.6 + 11.4, z * 2.6 - 5.2, 3) *
    0.028 *
    (1.0 - smoothstep(2.95, 3.28, r));
  height += microStone;

  const summitMask = 1.0 - smoothstep(1.08, 1.38, r);
  const summitMicro = signedFbm2DTerrain(x * 2.2, z * 2.2, 2) * 0.018;
  const socketCollar =
    Math.exp(-Math.pow((r - 1.22) / 0.12, 2)) *
    0.032 *
    (0.65 + 0.35 * Math.cos(theta * 5.0 + 0.6));
  const summitTarget = 1.245 + summitMicro + socketCollar;
  height = mixNum(height, summitTarget, summitMask);

  const fissureRadial =
    smoothstep(0.88, 1.15, r) * (1.0 - smoothstep(2.15, 2.68, r));
  if (fissureRadial > 0.001) {
    let fissure = 0;
    const thetaBend = signedFbm2DTerrain(x * 1.35 + 4.1, z * 1.35 - 2.3, 3) * 0.16;
    for (let i = 0; i < TERRAIN_FISSURE_ANGLES.length; i++) {
      const distAng = Math.abs(angularDelta(theta + thetaBend, TERRAIN_FISSURE_ANGLES[i]));
      const arcDist = distAng * Math.max(r, 0.5);
      const cleft = Math.exp(-Math.pow(arcDist / 0.085, 2));
      if (cleft > fissure) fissure = cleft;
    }
    height -= fissure * fissureRadial * 0.085;
  }

  const plinthEdgeBlend = smoothstep(2.95, 3.28, r);
  height = mixNum(height, 0.34, plinthEdgeBlend);

  return clamp(height, 0.34, 1.64);
}

// Crystal cluster footprint exclusions (matching earth/crystals.ts) so grass,
// ferns, and moss frame the gleaming crystal geodes cleanly without clipping.
const CRYSTAL_KEEP_OUT: readonly (readonly [number, number, number])[] = [
  [Math.cos(1.52) * 1.30, Math.sin(1.52) * 1.30, 0.38],
  [Math.cos(0.34) * 2.20, Math.sin(0.34) * 2.20, 0.38],
  [Math.cos(2.08) * 2.28, Math.sin(2.08) * 2.28, 0.38],
  [Math.cos(2.96) * 1.28, Math.sin(2.96) * 1.28, 0.38],
  [Math.cos(3.84) * 2.48, Math.sin(3.84) * 2.48, 0.36],
  [Math.cos(4.50) * 1.38, Math.sin(4.50) * 1.38, 0.38],
  [Math.cos(5.44) * 2.38, Math.sin(5.44) * 2.38, 0.36],
  [Math.cos(5.96) * 1.36, Math.sin(5.96) * 1.36, 0.38],
];

function isInsideCrystalFootprint(x: number, z: number, pad = 0): boolean {
  for (let i = 0; i < CRYSTAL_KEEP_OUT.length; i++) {
    const [cx, cz, cr] = CRYSTAL_KEEP_OUT[i];
    const d = Math.hypot(x - cx, z - cz);
    if (d < cr + pad) {
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Indexed BufferGeometry Merger (merges static geometry lists into 1 draw call)
// ---------------------------------------------------------------------------
interface SimpleGeoAttributes {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors?: number[];
  extraA?: number[]; // e.g., ao / moss seed
  extraB?: number[];
  indices: number[];
}

function createGeoBuilder(hasColors: boolean, hasExtra = false): SimpleGeoAttributes {
  return {
    positions: [],
    normals: [],
    uvs: [],
    colors: hasColors ? [] : undefined,
    extraA: hasExtra ? [] : undefined,
    extraB: hasExtra ? [] : undefined,
    indices: [],
  };
}

function finalizeGeoBuilder(
  b: SimpleGeoAttributes,
  recomputeNormals = false
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(b.positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uvs, 2));
  if (b.colors) {
    geo.setAttribute('color', new THREE.Float32BufferAttribute(b.colors, 3));
  }
  if (b.extraA) {
    geo.setAttribute('aMossAO', new THREE.Float32BufferAttribute(b.extraA, 1));
  }
  if (b.extraB) {
    geo.setAttribute('aMossSeed', new THREE.Float32BufferAttribute(b.extraB, 1));
  }
  geo.setIndex(b.indices);
  if (recomputeNormals) {
    geo.computeVertexNormals();
  }
  geo.computeBoundingSphere();
  return geo;
}

// ---------------------------------------------------------------------------
// 1. Gnarled Tapered Bark Tube Builder (Parallel-Transport / Bishop Frames)
// Zero Frenet twist flips, organic bark fluting, mossy top patina & dark AO.
// ---------------------------------------------------------------------------
interface BarkTubeOptions {
  curve: THREE.CatmullRomCurve3;
  tubularSegments: number;
  radialSegments: number;
  radiusFn: (t: number) => number;
  ridgeCount: number;
  ridgeDepth: number;
  twistTurns: number;
  mossStrength: number;
  seed: number;
  capEnd?: boolean;
}

function appendTaperedBarkTube(
  builder: SimpleGeoAttributes,
  opts: BarkTubeOptions
): void {
  const {
    curve,
    tubularSegments,
    radialSegments,
    radiusFn,
    ridgeCount,
    ridgeDepth,
    twistTurns,
    mossStrength,
    seed,
    capEnd = true,
  } = opts;

  const arcLen = curve.getLength();
  const baseVertex = builder.positions.length / 3;

  const pts = curve.getSpacedPoints(tubularSegments);
  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i <= tubularSegments; i++) {
    tangents.push(curve.getTangentAt(i / tubularSegments).normalize());
  }

  // Initialize stable Bishop frame
  const normal = new THREE.Vector3();
  const refUp = Math.abs(tangents[0].y) < 0.92
    ? new THREE.Vector3(0, 1, 0)
    : new THREE.Vector3(1, 0, 0);
  normal.crossVectors(tangents[0], refUp).normalize();
  const binormal = new THREE.Vector3().crossVectors(tangents[0], normal).normalize();

  const rotAxis = new THREE.Vector3();
  const radialDir = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const col = new THREE.Color();

  const barkCrevice = new THREE.Color(0x1b130d);
  const barkRidge = new THREE.Color(0x523e2e);
  const barkSilver = new THREE.Color(0x6f5c4c);
  const mossTint = new THREE.Color(0x2d6631);

  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;

    if (i > 0) {
      rotAxis.crossVectors(tangents[i - 1], tangents[i]);
      const sinA = rotAxis.length();
      if (sinA > 1e-5) {
        rotAxis.divideScalar(sinA);
        const cosA = clamp(tangents[i - 1].dot(tangents[i]), -1, 1);
        const angle = Math.acos(cosA);
        normal.applyAxisAngle(rotAxis, angle).normalize();
      }
      binormal.crossVectors(tangents[i], normal).normalize();
      normal.crossVectors(binormal, tangents[i]).normalize();
    }

    const center = pts[i];
    const baseRadius = Math.max(0.004, radiusFn(t));
    // Subtle organic gnarled burl swells along the bough/root
    const burl =
      1.0 +
      Math.sin(t * 11.0 + seed * 3.1) * 0.085 +
      Math.cos(t * 23.0 - seed * 1.9) * 0.04;

    const vCoord = t * arcLen * 1.45;

    for (let j = 0; j <= radialSegments; j++) {
      const frac = j / radialSegments;
      const theta = frac * Math.PI * 2.0;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      radialDir
        .set(0, 0, 0)
        .addScaledVector(normal, cosT)
        .addScaledVector(binormal, sinT)
        .normalize();

      // Twisted longitudinal bark ridges + secondary grain roughness
      const primaryFlute = Math.sin(
        theta * ridgeCount + t * twistTurns * Math.PI * 2.0 + seed * 5.3
      );
      const secondaryFlute = Math.sin(
        theta * (ridgeCount * 2 + 1) - t * (twistTurns * 4.5 + 3.0) + seed * 2.1
      );
      const ridgeWave = primaryFlute * 0.72 + secondaryFlute * 0.28;
      const r = baseRadius * burl * (1.0 + ridgeWave * ridgeDepth);

      pos.copy(center).addScaledVector(radialDir, r);

      builder.positions.push(pos.x, pos.y, pos.z);
      builder.normals.push(radialDir.x, radialDir.y, radialDir.z);
      builder.uvs.push(frac * 2.2, vCoord);

      if (builder.colors) {
        const ridgeMix = clamp(ridgeWave * 0.5 + 0.5, 0, 1);
        col.copy(barkCrevice).lerp(barkRidge, ridgeMix);

        // Weathered silvery sunlit upper bark highlights on exposed higher boughs
        const heightWeather = smoothstep(1.3, 2.5, pos.y) * smoothstep(0.1, 0.85, radialDir.y);
        col.lerp(barkSilver, heightWeather * 0.42);

        // Velvety mossy lichen patina on upward-facing bark surfaces
        const topMask = smoothstep(0.32, 0.86, radialDir.y);
        const mossPatch =
          0.5 + 0.5 * Math.sin(pos.x * 4.7 + pos.z * 5.3 + seed * 7.0);
        col.lerp(mossTint, topMask * mossPatch * mossStrength);

        // Ground contact ambient occlusion darkening where roots grip stone
        const groundDist = pos.y - sampleTerraceHeight(pos.x, pos.z);
        const ao = 0.64 + 0.36 * smoothstep(-0.04, 0.28, groundDist);
        col.multiplyScalar(ao);

        builder.colors.push(col.r, col.g, col.b);
      }
    }
  }

  const ringStride = radialSegments + 1;
  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = baseVertex + i * ringStride + j;
      const b = baseVertex + (i + 1) * ringStride + j;
      const c = baseVertex + (i + 1) * ringStride + (j + 1);
      const d = baseVertex + i * ringStride + (j + 1);
      // Outward CCW winding
      builder.indices.push(a, d, b);
      builder.indices.push(b, d, c);
    }
  }

  // Clean pointed end cap so no open tube ends ever appear
  if (capEnd) {
    const tipIdx = builder.positions.length / 3;
    const endCenter = pts[tubularSegments];
    const endTan = tangents[tubularSegments];
    const endR = Math.max(0.004, radiusFn(1.0));
    pos.copy(endCenter).addScaledVector(endTan, endR * 1.15);

    builder.positions.push(pos.x, pos.y, pos.z);
    builder.normals.push(endTan.x, endTan.y, endTan.z);
    builder.uvs.push(0.5, arcLen * 1.48);
    if (builder.colors) {
      builder.colors.push(barkCrevice.r, barkCrevice.g, barkCrevice.b);
    }

    const lastRing = baseVertex + tubularSegments * ringStride;
    for (let j = 0; j < radialSegments; j++) {
      builder.indices.push(lastRing + j, lastRing + j + 1, tipIdx);
    }
  }
}

// ---------------------------------------------------------------------------
// Bonsai Cloud Pad Definitions (positioned artistically on East-South-East
// terrace r ~ 1.70, framing the right side of the monolith cleanly from BOTH
// the Earth close-up camera and the Sanctum overview camera!)
// ---------------------------------------------------------------------------
interface BonsaiPadSpec {
  center: THREE.Vector3;
  rx: number;
  ry: number;
  rz: number;
  densityWeight: number;
}

function buildRootsAndBonsai(
  rng: () => number
): {
  barkGeometry: THREE.BufferGeometry;
  bonsaiCoreGeometry: THREE.BufferGeometry;
  pads: BonsaiPadSpec[];
  rootAnchors: THREE.Vector3[];
} {
  const barkBuilder = createGeoBuilder(true, false);
  const rootAnchors: THREE.Vector3[] = [];

  // -------------------------------------------------------------------------
  // A. 9 Hero Monolith-Hugging Ancient Strangler Roots + Forked Tendrils
  // -------------------------------------------------------------------------
  // Deliberately organic azimuths — extra dramatic hero roots framing the
  // South-West camera-facing terrace (-x, +z) and weaving around the monolith.
  const rootAngles = [
    2.45, // Hero SW front-left cascading right toward Earth camera
    1.88, // Hero South cascading ledges
    1.28, // South-East curving near bonsai terrace
    0.42, // East under bonsai approach
    -0.38, // East-North-East
    -1.15, // North-East
    -1.92, // North-West
    -2.58, // West-North-West
    3.02, // West flank
  ];

  for (let i = 0; i < rootAngles.length; i++) {
    const baseAngle = rootAngles[i] + (rng() - 0.5) * 0.14;
    const isCameraHero = i === 0 || i === 1 || i === 8;
    const startR = 0.88 + rng() * 0.14;
    const startY = (isCameraHero ? 1.62 : 1.42) + rng() * 0.34;
    const endR = (isCameraHero ? 2.75 : 2.38) + rng() * 0.36;
    const baseThickness = (isCameraHero ? 0.115 : 0.088) + rng() * 0.025;
    const sweepSign = i % 2 === 0 ? 1 : -1;
    const spiralSweep = (0.28 + rng() * 0.34) * sweepSign;

    const controlPts: THREE.Vector3[] = [];
    const steps = 6;
    for (let s = 0; s <= steps; s++) {
      const f = s / steps;
      // Ease outward slowly while gripping the monolith base, then cascade across terraces
      const r = THREE.MathUtils.lerp(startR, endR, Math.pow(f, 0.88));
      const ang =
        baseAngle +
        spiralSweep * Math.sin(f * Math.PI * 0.85) +
        Math.sin(f * Math.PI * 2.2 + i) * 0.09;
      const x = Math.cos(ang) * r;
      const z = Math.sin(ang) * r;
      const terrY = sampleTerraceHeight(x, z);

      let y: number;
      if (s === 0) {
        // Hug tightly against lower monolith stone collar
        y = Math.max(terrY + 0.15, startY);
      } else if (s === 1) {
        // Arch gripping down off monolith base onto summit shoulder
        y = Math.max(terrY + baseThickness * 0.45, THREE.MathUtils.lerp(startY, terrY + 0.09, 0.62));
      } else if (s === steps) {
        // Burrow firmly into terrace rock seam so tips never float
        y = terrY - 0.07;
      } else {
        // Follow rock terrace tightly with slight organic arch over stone lips
        const lift = Math.sin(f * Math.PI) * 0.065 + baseThickness * (1.0 - f * 0.65) * 0.42;
        y = terrY + lift;
      }

      controlPts.push(new THREE.Vector3(x, y, z));
      if (s === 2 || s === 4) {
        rootAnchors.push(new THREE.Vector3(x, terrY, z));
      }
    }

    const rootCurve = new THREE.CatmullRomCurve3(controlPts);
    appendTaperedBarkTube(barkBuilder, {
      curve: rootCurve,
      tubularSegments: 24,
      radialSegments: 9,
      radiusFn: (t) => {
        const flare = 1.0 + Math.exp(-t * 6.0) * 0.32;
        return baseThickness * flare * Math.pow(1.0 - t * 0.86, 1.05);
      },
      ridgeCount: 5,
      ridgeDepth: 0.18,
      twistTurns: 0.75 * sweepSign,
      mossStrength: 0.58,
      seed: i * 1.37 + 0.5,
    });

    // 2 forked secondary gripping claw tendrils branching from each main root
    for (let fIdx = 0; fIdx < 2; fIdx++) {
      const branchT = 0.28 + fIdx * 0.27 + rng() * 0.08;
      const origin = rootCurve.getPointAt(branchT);
      const originAng = Math.atan2(origin.z, origin.x);
      const forkDir = fIdx === 0 ? 1 : -1;
      const forkSpan = 0.52 + rng() * 0.46;
      const forkPts: THREE.Vector3[] = [origin.clone()];

      for (let k = 1; k <= 4; k++) {
        const kf = k / 4;
        const fr = Math.min(3.12, Math.hypot(origin.x, origin.z) + forkSpan * kf);
        const fang = originAng + forkDir * (0.22 + 0.34 * kf) + Math.sin(kf * 4.0) * 0.06;
        const fx = Math.cos(fang) * fr;
        const fz = Math.sin(fang) * fr;
        const fyBase = sampleTerraceHeight(fx, fz);
        const fy = k === 4 ? fyBase - 0.05 : fyBase + (1.0 - kf) * 0.045;
        forkPts.push(new THREE.Vector3(fx, fy, fz));
      }

      const forkRadius = baseThickness * (0.58 - fIdx * 0.12);
      appendTaperedBarkTube(barkBuilder, {
        curve: new THREE.CatmullRomCurve3(forkPts),
        tubularSegments: 14,
        radialSegments: 7,
        radiusFn: (t) => forkRadius * Math.pow(1.0 - t * 0.88, 1.1),
        ridgeCount: 4,
        ridgeDepth: 0.15,
        twistTurns: 0.5 * forkDir,
        mossStrength: 0.52,
        seed: i * 5.1 + fIdx * 2.9,
      });
    }
  }

  // -------------------------------------------------------------------------
  // B. Sculptural Weathered Ancient Sanctuary Bonsai (Ishitsuki root-over-rock)
  // Rooted atop the flat mossy tabular rock crag at (1.48, y, 0.66) (r = 1.62),
  // framing the right flank of the monolith cleanly from BOTH Terra close-up
  // and Sanctum Overview, strictly clear of crystal geodes & floating slabs!
  // -------------------------------------------------------------------------
  const bonsaiBaseX = 1.48;
  const bonsaiBaseZ = 0.66;
  const cragGroundY = sampleTerraceHeight(bonsaiBaseX, bonsaiBaseZ);
  // Top surface of the tabular rock crag in terrain.ts sits cleanly at y ~ 1.248
  const bonsaiBaseY = cragGroundY + 0.12;
  rootAnchors.push(new THREE.Vector3(bonsaiBaseX, cragGroundY, bonsaiBaseZ));

  // 5 exposed nebari buttress roots draping over the tabular rock crag shoulders
  // and gripping tightly into the terraced canyon bedrock below!
  const nebariSpecs = [
    { ang: 2.75, len: 0.92, rad: 0.095 }, // sweeps back to clasp the monolith collar!
    { ang: 1.72, len: 0.88, rad: 0.09 },  // cascades south toward Terra camera
    { ang: 0.68, len: 0.98, rad: 0.088 }, // drapes outward over East-South ledge
    { ang: -0.32, len: 0.9, rad: 0.082 }, // grips East rock shelf
    { ang: -1.48, len: 0.78, rad: 0.076 }, // anchors rear crag seam
  ];

  for (let n = 0; n < nebariSpecs.length; n++) {
    const spec = nebariSpecs[n];
    const pts: THREE.Vector3[] = [];
    for (let s = 0; s <= 4; s++) {
      const f = s / 4;
      const dist = 0.06 + spec.len * f;
      const ang = spec.ang + Math.sin(f * Math.PI) * 0.16 * (n % 2 === 0 ? 1 : -1);
      const rx = bonsaiBaseX + Math.cos(ang) * dist;
      const rz = bonsaiBaseZ + Math.sin(ang) * dist;
      const terrY = sampleTerraceHeight(rx, rz);
      let ry: number;
      if (s === 0) {
        // Seated high on trunk collar atop the rock crag
        ry = bonsaiBaseY + 0.12;
      } else if (s === 1) {
        // Drapes gracefully over the tabular rock crag shoulder
        ry = Math.max(terrY + 0.08, bonsaiBaseY - 0.03);
      } else if (s === 4) {
        // Burrows firmly into canyon bedrock seam
        ry = terrY - 0.06;
      } else {
        ry = terrY + (1.0 - f) * 0.085 + 0.025;
      }
      pts.push(new THREE.Vector3(rx, ry, rz));
    }
    appendTaperedBarkTube(barkBuilder, {
      curve: new THREE.CatmullRomCurve3(pts),
      tubularSegments: 16,
      radialSegments: 8,
      radiusFn: (t) => spec.rad * (1.0 + Math.exp(-t * 5.0) * 0.35) * (1.0 - t * 0.82),
      ridgeCount: 5,
      ridgeDepth: 0.2,
      twistTurns: 0.45,
      mossStrength: 0.62,
      seed: 20.0 + n * 3.1,
    });
  }

  // Sinuous windswept master trunk (classic ancient moyogi sanctuary curve, y ~ 1.2..2.52)
  const trunkPts = [
    new THREE.Vector3(bonsaiBaseX, bonsaiBaseY - 0.14, bonsaiBaseZ),
    new THREE.Vector3(bonsaiBaseX + 0.05, bonsaiBaseY + 0.18, bonsaiBaseZ + 0.04),
    new THREE.Vector3(bonsaiBaseX + 0.20, bonsaiBaseY + 0.48, bonsaiBaseZ + 0.10),
    new THREE.Vector3(bonsaiBaseX + 0.25, bonsaiBaseY + 0.78, bonsaiBaseZ + 0.02),
    new THREE.Vector3(bonsaiBaseX + 0.08, bonsaiBaseY + 1.02, bonsaiBaseZ - 0.07),
    new THREE.Vector3(bonsaiBaseX + 0.02, bonsaiBaseY + 1.18, bonsaiBaseZ - 0.04),
  ];
  const trunkCurve = new THREE.CatmullRomCurve3(trunkPts);

  appendTaperedBarkTube(barkBuilder, {
    curve: trunkCurve,
    tubularSegments: 28,
    radialSegments: 11,
    radiusFn: (t) => {
      // Dramatic buttressed flare at root collar, sculpted taper to crown
      const flare = 1.0 + Math.exp(-t * 7.5) * 0.56;
      return 0.15 * flare * Math.pow(1.0 - t * 0.68, 0.92);
    },
    ridgeCount: 6,
    ridgeDepth: 0.19,
    twistTurns: 1.15,
    mossStrength: 0.48,
    seed: 42.0,
  });

  // 5 Sculptural Boughs + Sub-Branches -> 7 Lush Tiered Cloud Pads
  // Strictly framed within r ~ 1.05..2.22, y ~ 1.72..2.72:
  // zero overlap with monolith (r <= 1.02 at y > 1.8) & zero overlap with floating slabs (r >= 2.42, y >= 2.26)
  const pads: BonsaiPadSpec[] = [];

  interface BoughDef {
    trunkT: number;
    waypoints: THREE.Vector3[];
    baseRadius: number;
    pad: { rx: number; ry: number; rz: number; weight: number };
    subBranch?: {
      fromT: number;
      offset: THREE.Vector3;
      pad: { rx: number; ry: number; rz: number; weight: number };
    };
  }

  const boughDefs: BoughDef[] = [
    // 1. Low sweeping outward-right dramatic shelf pad (cleanly inside r <= 2.28, clear of orbiting slabs)
    {
      trunkT: 0.42,
      waypoints: [
        new THREE.Vector3(bonsaiBaseX + 0.18, bonsaiBaseY + 0.52, bonsaiBaseZ + 0.10),
        new THREE.Vector3(bonsaiBaseX + 0.22, bonsaiBaseY + 0.56, bonsaiBaseZ + 0.12),
      ],
      baseRadius: 0.064,
      pad: { rx: 0.30, ry: 0.16, rz: 0.28, weight: 1.15 },
      subBranch: {
        fromT: 0.50,
        offset: new THREE.Vector3(0.04, 0.12, 0.20),
        pad: { rx: 0.28, ry: 0.14, rz: 0.26, weight: 0.85 },
      },
    },
    // 2. Forward-facing sunlit mid pad
    {
      trunkT: 0.62,
      waypoints: [
        new THREE.Vector3(bonsaiBaseX + 0.18, bonsaiBaseY + 0.80, bonsaiBaseZ + 0.18),
        new THREE.Vector3(bonsaiBaseX + 0.08, bonsaiBaseY + 0.86, bonsaiBaseZ + 0.30),
      ],
      baseRadius: 0.058,
      pad: { rx: 0.35, ry: 0.16, rz: 0.32, weight: 1.05 },
    },
    // 3. Inner sanctuary bough reaching poetically toward the glowing monolith
    {
      trunkT: 0.74,
      waypoints: [
        new THREE.Vector3(bonsaiBaseX - 0.04, bonsaiBaseY + 0.94, bonsaiBaseZ - 0.10),
        new THREE.Vector3(bonsaiBaseX - 0.14, bonsaiBaseY + 1.00, bonsaiBaseZ - 0.16),
      ],
      baseRadius: 0.052,
      pad: { rx: 0.31, ry: 0.15, rz: 0.29, weight: 1.0 },
    },
    // 4. Majestic crowning apex bough + twin high back-east sub-crown
    {
      trunkT: 0.96,
      waypoints: [
        new THREE.Vector3(bonsaiBaseX + 0.04, bonsaiBaseY + 1.20, bonsaiBaseZ - 0.05),
        new THREE.Vector3(bonsaiBaseX + 0.06, bonsaiBaseY + 1.24, bonsaiBaseZ - 0.03),
      ],
      baseRadius: 0.056,
      pad: { rx: 0.40, ry: 0.18, rz: 0.36, weight: 1.4 },
      subBranch: {
        fromT: 0.45,
        offset: new THREE.Vector3(0.20, -0.10, -0.26),
        pad: { rx: 0.32, ry: 0.15, rz: 0.29, weight: 0.9 },
      },
    },
    // 5. Compact rear-east balance bough for rich 360-degree silhouette
    {
      trunkT: 0.56,
      waypoints: [
        new THREE.Vector3(bonsaiBaseX + 0.24, bonsaiBaseY + 0.74, bonsaiBaseZ - 0.18),
        new THREE.Vector3(bonsaiBaseX + 0.28, bonsaiBaseY + 0.80, bonsaiBaseZ - 0.36),
      ],
      baseRadius: 0.05,
      pad: { rx: 0.32, ry: 0.15, rz: 0.30, weight: 0.9 },
    },
  ];

  for (let b = 0; b < boughDefs.length; b++) {
    const def = boughDefs[b];
    const origin = trunkCurve.getPointAt(def.trunkT);
    const pts = [origin, ...def.waypoints];
    const boughCurve = new THREE.CatmullRomCurve3(pts);

    appendTaperedBarkTube(barkBuilder, {
      curve: boughCurve,
      tubularSegments: 16,
      radialSegments: 8,
      radiusFn: (t) => def.baseRadius * (1.0 - t * 0.72),
      ridgeCount: 4,
      ridgeDepth: 0.14,
      twistTurns: 0.6,
      mossStrength: 0.36,
      seed: 60.0 + b * 4.3,
    });

    const tip = boughCurve.getPointAt(1.0);
    pads.push({
      center: tip.clone().add(new THREE.Vector3(0, 0.07, 0)),
      rx: def.pad.rx,
      ry: def.pad.ry,
      rz: def.pad.rz,
      densityWeight: def.pad.weight,
    });

    // Small fine twigs fanning underneath each foliage pad so upward views show
    // authentic Japanese bonsai ramification!
    for (let tw = 0; tw < 2; tw++) {
      const twStart = boughCurve.getPointAt(0.58 + tw * 0.22);
      const twAng = b * 1.9 + tw * 2.4;
      const twMid = twStart
        .clone()
        .add(new THREE.Vector3(Math.cos(twAng) * 0.14, 0.05, Math.sin(twAng) * 0.14));
      const twEnd = twStart
        .clone()
        .add(new THREE.Vector3(Math.cos(twAng) * 0.26, 0.11, Math.sin(twAng) * 0.26));
      appendTaperedBarkTube(barkBuilder, {
        curve: new THREE.CatmullRomCurve3([twStart, twMid, twEnd]),
        tubularSegments: 8,
        radialSegments: 5,
        radiusFn: (t) => def.baseRadius * 0.34 * (1.0 - t * 0.76),
        ridgeCount: 3,
        ridgeDepth: 0.1,
        twistTurns: 0.2,
        mossStrength: 0.2,
        seed: 90.0 + b * 7.0 + tw,
      });
    }

    if (def.subBranch) {
      const subStart = boughCurve.getPointAt(def.subBranch.fromT);
      const subEnd = subStart.clone().add(def.subBranch.offset);
      const subMid = subStart
        .clone()
        .lerp(subEnd, 0.52)
        .add(new THREE.Vector3(0, 0.06, 0));
      const subCurve = new THREE.CatmullRomCurve3([subStart, subMid, subEnd]);
      appendTaperedBarkTube(barkBuilder, {
        curve: subCurve,
        tubularSegments: 12,
        radialSegments: 6,
        radiusFn: (t) => def.baseRadius * 0.56 * (1.0 - t * 0.72),
        ridgeCount: 4,
        ridgeDepth: 0.12,
        twistTurns: 0.4,
        mossStrength: 0.3,
        seed: 120.0 + b * 5.7,
      });
      pads.push({
        center: subEnd.clone().add(new THREE.Vector3(0, 0.06, 0)),
        rx: def.subBranch.pad.rx,
        ry: def.subBranch.pad.ry,
        rz: def.subBranch.pad.rz,
        densityWeight: def.subBranch.pad.weight,
      });
    }
  }

  // Build shaded inner botanical shadow cores inside each bonsai cloud pad
  // so foliage pads have lush deep self-shadowed volume & cast natural dappled shadows
  const coreBuilder = createGeoBuilder(false, false);
  const baseSphere = new THREE.IcosahedronGeometry(1, 2);
  const sPos = baseSphere.getAttribute('position');
  const sIdx = baseSphere.getIndex();

  for (let p = 0; p < pads.length; p++) {
    const pad = pads[p];
    const vOffset = coreBuilder.positions.length / 3;
    const v = new THREE.Vector3();
    for (let i = 0; i < sPos.count; i++) {
      v.fromBufferAttribute(sPos, i);
      const lump =
        1.0 +
        Math.sin(v.x * 4.2 + p * 1.7) * 0.11 +
        Math.cos(v.z * 4.5 - p * 2.3) * 0.11 +
        Math.sin(v.y * 5.1 + p) * 0.08;
      // Slightly flatter underside like an authentic pruned bonsai pad
      const yScale = v.y < 0 ? pad.ry * 0.48 : pad.ry * 0.68;
      const px = pad.center.x + v.x * pad.rx * 0.66 * lump;
      const py = pad.center.y + v.y * yScale * lump;
      const pz = pad.center.z + v.z * pad.rz * 0.66 * lump;
      coreBuilder.positions.push(px, py, pz);
      coreBuilder.normals.push(v.x, v.y, v.z);
      coreBuilder.uvs.push(v.x * 0.5 + 0.5, v.z * 0.5 + 0.5);
    }
    if (sIdx) {
      for (let i = 0; i < sIdx.count; i++) {
        coreBuilder.indices.push(vOffset + sIdx.getX(i));
      }
    } else {
      for (let i = 0; i < sPos.count; i++) {
        coreBuilder.indices.push(vOffset + i);
      }
    }
  }
  baseSphere.dispose();

  return {
    barkGeometry: finalizeGeoBuilder(barkBuilder, true),
    bonsaiCoreGeometry: finalizeGeoBuilder(coreBuilder, true),
    pads,
    rootAnchors,
  };
}

// ---------------------------------------------------------------------------
// 2. Sculpted Multi-Leaf Botanical Bonsai Sprig Geometry + GPU Canopy Shader
// 3 arched cupped leaves splayed in a natural botanical rosette cluster.
// ---------------------------------------------------------------------------
function createBotanicalSprigGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const leafTipAttr: number[] = [];
  const indices: number[] = [];

  // 3 splayed leaves per sprig so every cluster reads richly 3D from any angle
  const leafAngles = [0.0, 2.094, 4.188];
  const leafTilts = [0.32, 0.44, 0.36];
  const leafLengths = [0.22, 0.19, 0.2];
  const leafWidths = [0.135, 0.12, 0.125];

  const v = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let l = 0; l < 3; l++) {
    const yaw = leafAngles[l];
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const len = leafLengths[l];
    const wid = leafWidths[l];
    const tilt = leafTilts[l];
    const baseIdx = positions.length / 3;

    // 3 lengthwise rows (base, mid, tip) x 3 crosswise columns (left, midrib, right)
    const tVals = [0.0, 0.48, 1.0];
    const uVals = [0.0, 0.5, 1.0];

    for (let r = 0; r < 3; r++) {
      const t = tVals[r];
      const profileWidth = r === 0 ? 0.42 : r === 1 ? 1.0 : 0.32;
      const archY = Math.sin(t * Math.PI * 0.78) * len * tilt - t * t * len * 0.18;
      const forwardZ = t * len;

      for (let c = 0; c < 3; c++) {
        const s = (uVals[c] - 0.5) * 2.0; // -1, 0, +1
        const localX = s * wid * 0.5 * profileWidth;
        // Subtle V-cup along leaf midrib for lush 3D specular highlights
        const cupY = Math.abs(s) * 0.018 * (1.0 - t * 0.4);
        const localY = archY + cupY;
        const localZ = forwardZ;

        // Rotate by leaf yaw around Y
        v.set(
          localX * cosY - localZ * sinY,
          localY,
          localX * sinY + localZ * cosY
        );
        n.set(-s * 0.25 * cosY, 0.94, -s * 0.25 * sinY).normalize();

        positions.push(v.x, v.y, v.z);
        normals.push(n.x, n.y, n.z);
        uvs.push(uVals[c], t);
        leafTipAttr.push(t);
      }
    }

    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 2; c++) {
        const a = baseIdx + r * 3 + c;
        const b = baseIdx + (r + 1) * 3 + c;
        const cIdx = baseIdx + (r + 1) * 3 + (c + 1);
        const d = baseIdx + r * 3 + (c + 1);
        indices.push(a, d, b);
        indices.push(b, d, cIdx);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aLeafTip', new THREE.Float32BufferAttribute(leafTipAttr, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const BONSAI_CANOPY_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

attribute float aLeafTip;
attribute vec3 aSprigPos;
attribute vec4 aSprigRotScale; // x: yaw, y: pitch, z: scale, w: seed
attribute vec4 aSprigPadInfo;  // xyz: padCenter, w: canopyAO (0..1)

uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vLocalPos;
varying float vCanopyAO;
varying float vLeafTip;
varying float vSeed;

void main() {
  vUv = uv;
  vCanopyAO = aSprigPadInfo.w;
  vLeafTip = aLeafTip;
  vSeed = aSprigRotScale.w;

  float yaw = aSprigRotScale.x;
  float pitch = aSprigRotScale.y;
  float scale = aSprigRotScale.z;

  // Pitch around X, then yaw around Y
  float cp = cos(pitch);
  float sp = sin(pitch);
  vec3 p = position * scale;
  vec3 pPitch = vec3(p.x, p.y * cp - p.z * sp, p.y * sp + p.z * cp);
  vec3 nPitch = vec3(normal.x, normal.y * cp - normal.z * sp, normal.y * sp + normal.z * cp);

  float cy = cos(yaw);
  float sy = sin(yaw);
  vec3 pRot = vec3(pPitch.x * cy - pPitch.z * sy, pPitch.y, pPitch.x * sy + pPitch.z * cy);
  vec3 nRot = vec3(nPitch.x * cy - nPitch.z * sy, nPitch.y, nPitch.x * sy + nPitch.z * cy);

  vec3 localPos = aSprigPos + pRot;

  // Coherent bough pad sway + delicate high-frequency leaf flutter (100% GPU)
  float windPower = 0.65 + uIntensity * 0.55 + uSurge * 0.95;
  vec3 padC = aSprigPadInfo.xyz;
  float macroWindX = snoise2(vec2(padC.x * 0.8 + uTime * 0.55, padC.z * 0.8 - uTime * 0.35));
  float macroWindZ = snoise2(vec2(padC.z * 0.8 + uTime * 0.45 + 7.1, padC.x * 0.8 + uTime * 0.3));
  vec3 padSway = vec3(macroWindX * 0.042, macroWindZ * 0.014, macroWindZ * 0.038) * windPower;

  float flutter = snoise2(vec2(aSprigPos.x * 3.8 + uTime * 2.4 + vSeed * 11.0, aSprigPos.z * 3.8 - uTime * 1.9));
  vec3 leafFlutter = vec3(flutter * 0.022, abs(flutter) * 0.015, -flutter * 0.018) * aLeafTip * windPower;

  // Gentle breeze push when pointer glides near the bonsai canopy
  vec3 toSprig = localPos - uLocalPointer;
  float pDist = length(toSprig);
  float pMask = (1.0 - smoothstep(0.25, 1.55, pDist)) * uPointerStrength;
  vec3 pushDir = pDist > 0.001 ? (toSprig / pDist) : vec3(0.0, 1.0, 0.0);
  float ripple = 1.0 + 0.25 * sin(pDist * 8.0 - uTime * 6.0);
  vec3 pointerPush = pushDir * (0.14 * pMask * ripple * (0.4 + 0.6 * aLeafTip));

  localPos += padSway + leafFlutter + pointerPush;

  vLocalPos = localPos;
  vNormal = normalize(nRot);

  gl_Position = projectionMatrix * modelViewMatrix * vec4(localPos, 1.0);
}
`;

const BONSAI_CANOPY_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uLeafTex;
uniform float uTime;
uniform float uIntensity;
uniform float uSurge;

varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vLocalPos;
varying float vCanopyAO;
varying float vLeafTip;
varying float vSeed;

void main() {
  vec4 texel = texture2D(uLeafTex, vUv);
  // leafAlpha stores exact serrated botanical leaf silhouette in .a and vein/midrib luminance (0.80..1.0) in .rgb
  if (texel.a < 0.34) {
    discard;
  }

  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) {
    N = -N;
  }

  // Painterly bonsai emerald-to-sunlit-chartreuse palette
  vec3 deepPine = vec3(0.022, 0.095, 0.052);
  vec3 richEmerald = vec3(0.055, 0.28, 0.125);
  vec3 warmChartreuse = vec3(0.27, 0.56, 0.14);
  vec3 sunTip = vec3(0.56, 0.78, 0.24);

  // Subtle botanical hue variation per sprig
  float hueShift = (vSeed - 0.5) * 0.18;
  float shadeGrad = clamp(vCanopyAO * 0.75 + vLeafTip * 0.38 + hueShift, 0.0, 1.0);

  vec3 albedo = mix(deepPine, richEmerald, smoothstep(0.0, 0.55, shadeGrad));
  albedo = mix(albedo, warmChartreuse, smoothstep(0.45, 0.92, shadeGrad));
  albedo = mix(albedo, sunTip, smoothstep(0.76, 1.0, shadeGrad) * 0.55);

  // Remap delicate hand-crafted central midrib & arched pinnate veins (0.80..1.0 in leafAlpha.g)
  float veinMask = smoothstep(0.79, 0.99, texel.g);
  albedo *= mix(0.88, 1.22, veinMask);

  // Lighting aligned with Sanctum sun + Earth warm amber light (1.8, 4.4, 1.5) + emerald heart (0, 2.5, 0)
  vec3 sunDir = normalize(vec3(0.42, 0.84, 0.34));
  float sunWrap = clamp(dot(N, sunDir) * 0.55 + 0.45, 0.0, 1.0);
  float hemi = 0.34 + 0.66 * (N.y * 0.5 + 0.5);

  vec3 toAmber = vec3(1.8, 4.4, 1.5) - vLocalPos;
  float amberDist = max(length(toAmber), 0.35);
  vec3 amberDir = toAmber / amberDist;
  float amberAtten = 1.0 / (1.0 + 0.14 * amberDist * amberDist);
  float amberLit = (clamp(dot(N, amberDir) * 0.6 + 0.4, 0.0, 1.0) + 0.35 * vLeafTip) * amberAtten;

  vec3 toHeart = vec3(0.0, 2.5, 0.0) - vLocalPos;
  float heartDist = max(length(toHeart), 0.45);
  vec3 heartDir = toHeart / heartDist;
  float heartAtten = 1.0 / (1.0 + 0.22 * heartDist * heartDist);
  float heartLit = (clamp(dot(N, heartDir) * 0.5 + 0.5, 0.0, 1.0)) * heartAtten;

  vec3 lit = albedo * (vec3(0.11, 0.17, 0.16) * hemi + vec3(0.82, 0.78, 0.66) * sunWrap);
  // Warm golden translucent subsurface sunlight through outer bonsai crown
  lit += albedo * vec3(1.18, 0.88, 0.46) * amberLit * (0.45 + 0.45 * vCanopyAO);
  // Soft emerald crystal bounce on monolith-facing side of canopy
  lit += vec3(0.06, 0.42, 0.24) * heartLit * (0.38 + 0.32 * uIntensity);

  // Subtle living surge shimmer along sunlit leaf tips (tasteful HDR peak <= 1.25)
  float surgePulse = 0.65 + 0.35 * sin(uTime * 3.1 + vLocalPos.y * 4.0 + vSeed * 6.28318);
  vec3 surgeGlow = vec3(0.24, 0.78, 0.38) * uSurge * surgePulse * vCanopyAO * vLeafTip * 0.65;

  gl_FragColor = vec4(lit + surgeGlow, 1.0);
}
`;

// ---------------------------------------------------------------------------
// 3. Velvety Moss Cushions (Merged Static Geometry + Fuzzy Velvet Rim Shader)
// ---------------------------------------------------------------------------
interface MossPatch {
  x: number;
  z: number;
  rx: number;
  rz: number;
  height: number;
  yaw: number;
  seed: number;
}

function buildMossCushions(
  rng: () => number,
  rootAnchors: THREE.Vector3[]
): { geometry: THREE.BufferGeometry; patches: MossPatch[] } {
  const patches: MossPatch[] = [];

  // A. Monolith collar moss cushions (tucked snugly around r = 0.92..1.32)
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2.0 + (rng() - 0.5) * 0.35;
    const r = 0.96 + rng() * 0.34;
    patches.push({
      x: Math.cos(ang) * r,
      z: Math.sin(ang) * r,
      rx: 0.26 + rng() * 0.22,
      rz: 0.22 + rng() * 0.18,
      height: 0.08 + rng() * 0.055,
      yaw: ang + rng() * 1.2,
      seed: rng() * 100.0,
    });
  }

  // B. Root-seam & bonsai-collar moss cushions (hugging ancient root pockets)
  for (let i = 0; i < rootAnchors.length && patches.length < 22; i++) {
    const a = rootAnchors[i];
    const jitterAng = rng() * Math.PI * 2.0;
    const jitterR = 0.08 + rng() * 0.22;
    const x = a.x + Math.cos(jitterAng) * jitterR;
    const z = a.z + Math.sin(jitterAng) * jitterR;
    const r = Math.hypot(x, z);
    if (r < 0.85 || r > 3.05) continue;
    patches.push({
      x,
      z,
      rx: 0.28 + rng() * 0.28,
      rz: 0.22 + rng() * 0.22,
      height: 0.075 + rng() * 0.06,
      yaw: rng() * Math.PI * 2.0,
      seed: rng() * 100.0,
    });
  }

  // C. Terrace shelf & outer stone-seam moss mounds (strictly inside ley-line ring r <= 3.14)
  for (let i = 0; i < 14; i++) {
    const ang = (i / 14) * Math.PI * 2.0 + (rng() - 0.5) * 0.28;
    const r = 1.65 + rng() * 1.04;
    const mx = Math.cos(ang) * r;
    const mz = Math.sin(ang) * r;
    if (isInsideCrystalFootprint(mx, mz, 0.04)) continue;
    patches.push({
      x: mx,
      z: mz,
      rx: 0.26 + rng() * 0.24,
      rz: 0.20 + rng() * 0.20,
      height: 0.065 + rng() * 0.055,
      yaw: ang + (rng() - 0.5) * 0.8,
      seed: rng() * 100.0,
    });
  }

  const builder = createGeoBuilder(false, true);
  const segU = 14;
  const segV = 6;

  for (let p = 0; p < patches.length; p++) {
    const mp = patches[p];
    const cosY = Math.cos(mp.yaw);
    const sinY = Math.sin(mp.yaw);
    const centerIdx = builder.positions.length / 3;

    // 1 shared center apex vertex per moss cushion (zero duplicate apex vertices,
    // zero degenerate center triangles, strictly non-zero upward normals!)
    {
      const cx = mp.x;
      const cz = mp.z;
      const centerGroundY = sampleTerraceHeight(cx, cz);
      const centerLump =
        Math.sin(cx * 11.5 + mp.seed) * Math.cos(cz * 10.7 - mp.seed) * 0.022 +
        Math.sin((cx + cz) * 19.0 + mp.seed * 0.7) * 0.01;
      builder.positions.push(cx, centerGroundY + mp.height + centerLump, cz);
      builder.normals.push(0, 1, 0);
      builder.uvs.push(0.5, 0.5);
      builder.extraA!.push(1.0);
      builder.extraB!.push(mp.seed * 0.01);
    }

    const firstRingBase = builder.positions.length / 3;

    // Concentric rings v = 1..segV with segU unique perimeter vertices (seamless wrap)
    for (let v = 1; v <= segV; v++) {
      const radialFrac = v / segV; // > 0 up to 1.0 = tucked skirt rim
      for (let u = 0; u < segU; u++) {
        const theta = (u / segU) * Math.PI * 2.0;

        // Organic scalloped pillow outline (never a perfect oval)
        const outlineWobble =
          1.0 +
          Math.sin(theta * 3.0 + mp.seed) * 0.16 +
          Math.cos(theta * 5.0 - mp.seed * 1.4) * 0.09;

        const lx = Math.cos(theta) * mp.rx * radialFrac * outlineWobble;
        const lz = Math.sin(theta) * mp.rz * radialFrac * outlineWobble;

        let wx = mp.x + lx * cosY - lz * sinY;
        let wz = mp.z + lx * sinY + lz * cosY;
        const wr = Math.hypot(wx, wz);
        if (wr > 3.12) {
          const clampScale = 3.12 / wr;
          wx *= clampScale;
          wz *= clampScale;
        }
        const groundY = sampleTerraceHeight(wx, wz);

        // Plush pillow profile: domed center, softly bumpy surface, tucked perimeter
        const dome = Math.cos(radialFrac * Math.PI * 0.5);
        const pillowH = Math.pow(Math.max(0, dome), 0.72) * mp.height;
        const microLump =
          (Math.sin(wx * 11.5 + mp.seed) * Math.cos(wz * 10.7 - mp.seed) * 0.022 +
            Math.sin((wx + wz) * 19.0 + mp.seed * 0.7) * 0.01) *
          (1.0 - radialFrac * 0.65);

        // Tuck rim slightly below stone surface so edges blend organically
        const skirtSink = smoothstep(0.76, 1.0, radialFrac) * 0.055;
        const wy = groundY + pillowH + microLump - skirtSink;

        builder.positions.push(wx, wy, wz);
        builder.normals.push(0, 1, 0);
        builder.uvs.push(lx * 2.0 + 0.5, lz * 2.0 + 0.5);
        // AO brighter on plush crest, darker in tucked crevice seam
        builder.extraA!.push(clamp(1.0 - radialFrac * 0.62, 0.25, 1.0));
        builder.extraB!.push(mp.seed * 0.01);
      }
    }

    // Inner triangle fan from shared center apex to ring 1 (+Y upward CCW winding)
    for (let u = 0; u < segU; u++) {
      const uNext = (u + 1) % segU;
      builder.indices.push(centerIdx, firstRingBase + uNext, firstRingBase + u);
    }

    // Outer concentric quad rings for v = 1..segV - 1 (+Y upward CCW winding)
    for (let v = 0; v < segV - 1; v++) {
      const ring0 = firstRingBase + v * segU;
      const ring1 = firstRingBase + (v + 1) * segU;
      for (let u = 0; u < segU; u++) {
        const uNext = (u + 1) % segU;
        const a = ring0 + u;
        const b = ring1 + u;
        const c = ring1 + uNext;
        const d = ring0 + uNext;
        builder.indices.push(a, d, b);
        builder.indices.push(b, d, c);
      }
    }
  }

  return {
    geometry: finalizeGeoBuilder(builder, true),
    patches,
  };
}

const MOSS_VERTEX_SHADER = /* glsl */ `
attribute float aMossAO;
attribute float aMossSeed;

varying vec3 vNormal;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying float vMossAO;
varying float vMossSeed;

void main() {
  vNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz + vec3(0.0, 0.0001, 0.0));
  vLocalPos = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vMossAO = aMossAO;
  vMossSeed = aMossSeed;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const MOSS_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uIntensity;
uniform float uSurge;

varying vec3 vNormal;
varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying float vMossAO;
varying float vMossSeed;

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);

  // Multi-scale organic mossy tuft noise for velvety botanical depth
  float macroPatch = fbm3(vLocalPos * 2.4 + vec3(vMossSeed * 3.1, 0.0, vMossSeed * 1.9)) * 0.5 + 0.5;
  float microTuft = fbm3(vLocalPos * 14.5 + vec3(1.7, vMossSeed * 5.0, 2.3)) * 0.5 + 0.5;

  // Perturb shading normal subtly for plush bumpy moss grain
  vec3 grainN = normalize(N + vec3(
    (microTuft - 0.5) * 0.34,
    0.0,
    (macroPatch - 0.5) * 0.34
  ));

  vec3 deepShade = vec3(0.032, 0.11, 0.048);
  vec3 velvetEmerald = vec3(0.085, 0.28, 0.095);
  vec3 sunlitOlive = vec3(0.24, 0.44, 0.115);
  vec3 warmLichen = vec3(0.42, 0.52, 0.16);

  float upMask = smoothstep(0.25, 0.92, grainN.y);
  vec3 baseCol = mix(deepShade, velvetEmerald, smoothstep(0.15, 0.72, macroPatch * 0.65 + microTuft * 0.35));
  baseCol = mix(baseCol, sunlitOlive, upMask * smoothstep(0.35, 0.85, microTuft) * 0.78);
  baseCol = mix(baseCol, warmLichen, upMask * smoothstep(0.68, 0.96, macroPatch) * 0.35);

  // Directional Sanctum sun + warm amber accent + emerald monolith heart
  vec3 sunDir = normalize(vec3(0.42, 0.84, 0.34));
  float ndl = clamp(dot(grainN, sunDir) * 0.65 + 0.35, 0.0, 1.0);
  float hemi = 0.35 + 0.65 * clamp(grainN.y * 0.5 + 0.5, 0.0, 1.0);

  vec3 toAmber = vec3(1.8, 4.4, 1.5) - vLocalPos;
  float amberDist = max(length(toAmber), 0.4);
  float amberAtten = 1.0 / (1.0 + 0.14 * amberDist * amberDist);
  float amberLit = clamp(dot(grainN, toAmber / amberDist) * 0.7 + 0.3, 0.0, 1.0) * amberAtten;

  vec3 toHeart = vec3(0.0, 2.5, 0.0) - vLocalPos;
  float heartDist = max(length(toHeart), 0.45);
  float heartAtten = 1.0 / (1.0 + 0.24 * heartDist * heartDist);
  float heartLit = clamp(dot(grainN, toHeart / heartDist) * 0.55 + 0.45, 0.0, 1.0) * heartAtten;

  vec3 lit = baseCol * (vec3(0.10, 0.16, 0.13) * hemi + vec3(0.84, 0.80, 0.68) * ndl);
  lit += baseCol * vec3(1.1, 0.84, 0.42) * amberLit * 0.42;
  lit += vec3(0.05, 0.36, 0.21) * heartLit * (0.34 + 0.28 * uIntensity);

  // Signature velvety retro-reflective moss fuzz sheen at grazing angles
  float ndv = clamp(dot(grainN, V), 0.0, 1.0);
  float velvetRim = pow(max(1.0 - ndv, 0.0001), 2.35) * (0.45 + 0.55 * upMask);
  lit += vec3(0.24, 0.52, 0.17) * velvetRim * (0.42 + 0.35 * microTuft);

  // Subtle emerald-gold micro-luminescence awakening in moss tufts during surge
  float dewSpark = smoothstep(0.78, 0.96, microTuft) * (0.5 + 0.5 * sin(uTime * 2.6 + vLocalPos.x * 5.0 - vLocalPos.z * 4.5));
  lit += vec3(0.16, 0.72, 0.38) * uSurge * dewSpark * 0.48;

  lit *= vMossAO;
  gl_FragColor = vec4(lit, 1.0);
}
`;

// ---------------------------------------------------------------------------
// 4. Sculpted Grass Blade & Pinnate Woodland Fern Geometry + 100% GPU Wind Shader
// ---------------------------------------------------------------------------
function createSculptedGrassBladeGeometry(): THREE.BufferGeometry {
  // 5 vertical segments, V-folded tapered curved silhouette coming to a crisp tip
  const segments = 5;
  const baseHalfWidth = 0.019;
  const positions: number[] = [];
  const normals: number[] = [];
  const bladeT: number[] = [];
  const bladeSide: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < segments; i++) {
    const t = i / segments;
    const widthFactor = Math.pow(1.0 - t, 0.78);
    const hw = baseHalfWidth * widthFactor;
    const y = t;
    // Slight natural V-ridge depth along midrib for specular glint
    const midribZ = 0.0045 * (1.0 - t * 0.7);

    // Left edge, center midrib, right edge
    positions.push(-hw, y, 0.0);
    normals.push(-0.28, 0.14, 0.95);
    bladeT.push(t);
    bladeSide.push(-1.0);

    positions.push(0.0, y, midribZ);
    normals.push(0.0, 0.18, 0.98);
    bladeT.push(t);
    bladeSide.push(0.0);

    positions.push(hw, y, 0.0);
    normals.push(0.28, 0.14, 0.95);
    bladeT.push(t);
    bladeSide.push(1.0);
  }

  // Sharp single apex tip vertex at t = 1.0
  const tipIdx = positions.length / 3;
  positions.push(0.0, 1.0, 0.0);
  normals.push(0.0, 0.25, 0.97);
  bladeT.push(1.0);
  bladeSide.push(0.0);

  for (let i = 0; i < segments - 1; i++) {
    const r0 = i * 3;
    const r1 = (i + 1) * 3;
    // Left half of blade
    indices.push(r0, r0 + 1, r1);
    indices.push(r1, r0 + 1, r1 + 1);
    // Right half of blade
    indices.push(r0 + 1, r0 + 2, r1 + 1);
    indices.push(r1 + 1, r0 + 2, r1 + 2);
  }

  // Connect final row to apex tip
  const lastRow = (segments - 1) * 3;
  indices.push(lastRow, lastRow + 1, tipIdx);
  indices.push(lastRow + 1, lastRow + 2, tipIdx);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('aBladeT', new THREE.Float32BufferAttribute(bladeT, 1));
  geo.setAttribute('aBladeSide', new THREE.Float32BufferAttribute(bladeSide, 1));
  geo.setIndex(indices);
  return geo;
}

function createSculptedFernFrondGeometry(): THREE.BufferGeometry {
  // Sculpted arching woodland fern frond with serrated paired pinna lobes
  // tapering gracefully from petiole stem to delicate curled tip!
  const rows = 13; // alternating pinna lobe peaks and notches along the rachis
  const positions: number[] = [];
  const normals: number[] = [];
  const bladeT: number[] = [];
  const bladeSide: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < rows; i++) {
    const t = i / rows;
    // Enveloping lanceolate woodland fern silhouette
    const envelope = Math.sin(Math.pow(t, 0.72) * Math.PI * 0.94);
    // Serrated pinna teeth on odd rows, pinched sinus on even rows (past stem base)
    const isStem = i === 0;
    const isLobe = i % 2 === 1;
    const serration = isStem ? 0.14 : isLobe ? 1.0 : 0.42;
    const hw = (0.012 + 0.088 * envelope) * serration;

    // Gentle upward-then-outward botanical frond sweep
    const y = t;
    const cupZ = isLobe ? -0.012 * envelope : 0.004;

    // Left pinna tip, central rachis stem, right pinna tip
    positions.push(-hw, y, cupZ);
    normals.push(-0.32, 0.35, 0.88);
    bladeT.push(t);
    bladeSide.push(-1.0);

    positions.push(0.0, y, 0.008 * (1.0 - t * 0.5));
    normals.push(0.0, 0.42, 0.91);
    bladeT.push(t);
    bladeSide.push(0.0);

    positions.push(hw, y, cupZ);
    normals.push(0.32, 0.35, 0.88);
    bladeT.push(t);
    bladeSide.push(1.0);
  }

  const tipIdx = positions.length / 3;
  positions.push(0.0, 1.0, 0.0);
  normals.push(0.0, 0.45, 0.89);
  bladeT.push(1.0);
  bladeSide.push(0.0);

  for (let i = 0; i < rows - 1; i++) {
    const r0 = i * 3;
    const r1 = (i + 1) * 3;
    indices.push(r0, r0 + 1, r1);
    indices.push(r1, r0 + 1, r1 + 1);
    indices.push(r0 + 1, r0 + 2, r1 + 1);
    indices.push(r1 + 1, r0 + 2, r1 + 2);
  }

  const lastRow = (rows - 1) * 3;
  indices.push(lastRow, lastRow + 1, tipIdx);
  indices.push(lastRow + 1, lastRow + 2, tipIdx);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('aBladeT', new THREE.Float32BufferAttribute(bladeT, 1));
  geo.setAttribute('aBladeSide', new THREE.Float32BufferAttribute(bladeSide, 1));
  geo.setIndex(indices);
  return geo;
}

const FOLIAGE_BLADE_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

attribute float aBladeT;
attribute float aBladeSide;
attribute vec3 aInstancePos;
attribute vec4 aInstanceData; // x: yaw, y: height, z: archBend, w: seed

uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uIsFern;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

varying float vT;
varying float vSide;
varying float vSeed;
varying vec3 vNormal;
varying vec3 vLocalPos;
varying float vPointerHighlight;

void main() {
  float yaw = aInstanceData.x;
  float bladeHeight = aInstanceData.y;
  float archBend = aInstanceData.z;
  float seed = aInstanceData.w;

  float t = aBladeT;
  float t2 = t * t;

  // Width scaling gently tracks blade height while keeping slender botanical grace
  float widthScale = mix(0.75, 1.32, clamp((bladeHeight - 0.14) / 0.34, 0.0, 1.0));
  vec3 localBlade = vec3(position.x * widthScale, position.y * bladeHeight, position.z);

  // Natural botanical arch (stronger graceful overhang for woodland ferns)
  float forwardArch = archBend * bladeHeight * (uIsFern > 0.5 ? (t * 0.45 + t2 * 1.15) : t2);
  float verticalDrop = forwardArch * forwardArch / max(bladeHeight * 2.1, 0.12);
  localBlade.z += forwardArch;
  localBlade.y -= verticalDrop * 0.48;

  // Rotate blade around its root by per-instance yaw
  float cy = cos(yaw);
  float sy = sin(yaw);
  vec3 worldOffset = vec3(
    localBlade.x * cy - localBlade.z * sy,
    localBlade.y,
    localBlade.x * sy + localBlade.z * cy
  );

  // Rotate approximate blade normal + tilt downward with arch
  vec3 bentN = normalize(vec3(normal.x, normal.y + archBend * t * 0.9, normal.z));
  vec3 rotN = vec3(
    bentN.x * cy - bentN.z * sy,
    bentN.y,
    bentN.x * sy + bentN.z * cy
  );

  // -------------------------------------------------------------------------
  // 100% GPU Wind Field Sway (GLSL_NOISE_COMMON) — strictly pinned at root (t = 0)
  // -------------------------------------------------------------------------
  float windSpeed = (uIsFern > 0.5 ? 0.62 : 0.95) * (0.8 + uIntensity * 0.45 + uSurge * 0.65);
  vec2 gustUv = aInstancePos.xz * 0.46 - vec2(0.76, 0.65) * uTime * windSpeed;
  float macroGust = snoise2(gustUv);
  float crossGust = snoise2(aInstancePos.xz * 0.55 + vec2(-0.55, 0.82) * uTime * (windSpeed * 0.78) + vec2(9.3, 4.1));
  float flutter = snoise2(aInstancePos.xz * 2.3 + vec2(uTime * 2.4 + seed * 17.0, -uTime * 1.7 + seed * 9.0));

  float flexibility = (uIsFern > 0.5 ? 0.58 : 1.0) * (0.65 + uIntensity * 0.45 + uSurge * 0.95);
  float swayAmt = bladeHeight * 0.34 * flexibility * t2;

  vec2 windDisp = vec2(
    (macroGust * 0.72 + 0.28 + flutter * 0.26) * swayAmt,
    (crossGust * 0.64 + flutter * 0.22) * swayAmt
  );

  // Subtle swirling tectonic resonance wave radiating outward from monolith during surge
  float radialDist = length(aInstancePos.xz);
  vec2 radialDir = radialDist > 0.001 ? (aInstancePos.xz / radialDist) : vec2(1.0, 0.0);
  float surgeWave = sin(radialDist * 3.8 - uTime * 4.4) * uSurge * bladeHeight * 0.16 * t2;
  windDisp += radialDir * surgeWave;

  // -------------------------------------------------------------------------
  // Subtle Pointer Parting Ripple (parts radially away from hovering pointer)
  // -------------------------------------------------------------------------
  vec2 fromPointer = aInstancePos.xz - uLocalPointer.xz;
  float pDistXZ = length(fromPointer);
  float pDistY = abs(aInstancePos.y - uLocalPointer.y);
  float pProx = (1.0 - smoothstep(0.12, 1.38, pDistXZ)) * (1.0 - smoothstep(0.6, 2.2, pDistY)) * uPointerStrength;
  vec2 partDir = pDistXZ > 0.001 ? (fromPointer / pDistXZ) : vec2(cos(yaw), sin(yaw));
  float rippleRing = 0.78 + 0.22 * sin(pDistXZ * 8.5 - uTime * 6.5);
  vec2 pointerDisp = partDir * (pProx * rippleRing * bladeHeight * (uIsFern > 0.5 ? 0.48 : 0.76) * t2);

  vec2 totalHoriz = windDisp + pointerDisp;
  float dispLen = length(totalHoriz);
  // Preserve realistic arc length as blades bend down under wind or pointer parting
  float arcDrop = min(dispLen * dispLen / max(bladeHeight * 1.85, 0.12), bladeHeight * 0.42);

  vec3 finalLocalPos = aInstancePos + worldOffset + vec3(totalHoriz.x, -arcDrop, totalHoriz.y);

  vT = t;
  vSide = aBladeSide;
  vSeed = seed;
  vLocalPos = finalLocalPos;
  vNormal = normalize(rotN + vec3(totalHoriz.x * 1.4, 0.35, totalHoriz.y * 1.4));
  vPointerHighlight = pProx * t;

  gl_Position = projectionMatrix * modelViewMatrix * vec4(finalLocalPos, 1.0);
}
`;

const FOLIAGE_BLADE_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uIsFern;

varying float vT;
varying float vSide;
varying float vSeed;
varying vec3 vNormal;
varying vec3 vLocalPos;
varying float vPointerHighlight;

void main() {
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) {
    N = -N;
  }

  // Root-to-tip botanical colour gradient:
  // deep forest shadow base -> lush emerald mid-blade -> warm sunlit chartreuse-emerald tip
  vec3 rootShadow = uIsFern > 0.5
    ? vec3(0.015, 0.075, 0.038)
    : vec3(0.022, 0.088, 0.040);

  vec3 midEmerald = uIsFern > 0.5
    ? vec3(0.048, 0.255, 0.112)
    : vec3(0.068, 0.285, 0.105);

  vec3 tipChartreuse = uIsFern > 0.5
    ? vec3(0.24, 0.58, 0.18)
    : vec3(0.42, 0.68, 0.16);

  vec3 warmSunTip = vec3(0.62, 0.78, 0.22);

  // Organic species/age tint variation per blade/frond
  float warmth = smoothstep(0.2, 0.85, vSeed);
  vec3 tipTarget = mix(tipChartreuse, warmSunTip, warmth * 0.55);

  vec3 albedo = mix(rootShadow, midEmerald, smoothstep(0.02, 0.56, vT));
  albedo = mix(albedo, tipTarget, smoothstep(0.46, 0.98, vT));

  // Delicate lighter midrib vein on grass blades & fern rachis
  float midrib = 1.0 - smoothstep(0.0, 0.55, abs(vSide));
  albedo *= mix(0.92, 1.14, midrib * (0.4 + 0.6 * vT));

  // Sanctum sun + warm golden amber light (1.8, 4.4, 1.5) + emerald monolith heart (0, 2.5, 0)
  vec3 sunDir = normalize(vec3(0.42, 0.84, 0.34));
  float sunDiff = clamp(abs(dot(N, sunDir)) * 0.6 + 0.4, 0.0, 1.0);
  // Translucent backlit glow strongest near thin upper blade tips
  float translucency = smoothstep(0.35, 1.0, vT) * 0.38;

  vec3 toAmber = vec3(1.8, 4.4, 1.5) - vLocalPos;
  float amberDist = max(length(toAmber), 0.35);
  float amberAtten = 1.0 / (1.0 + 0.14 * amberDist * amberDist);

  vec3 toHeart = vec3(0.0, 2.5, 0.0) - vLocalPos;
  float heartDist = max(length(toHeart), 0.45);
  float heartAtten = 1.0 / (1.0 + 0.24 * heartDist * heartDist);

  // Strong root ambient occlusion grounding blades seamlessly into moss & stone
  float rootAO = mix(0.32, 1.0, smoothstep(0.0, 0.42, vT));

  vec3 lit = albedo * (vec3(0.11, 0.18, 0.14) + vec3(0.84, 0.80, 0.68) * sunDiff);
  lit += albedo * vec3(1.15, 0.86, 0.42) * amberAtten * (0.35 + translucency);
  lit += vec3(0.05, 0.42, 0.24) * heartAtten * (0.30 + 0.32 * uIntensity) * (0.4 + 0.6 * vT);
  lit *= rootAO;

  // Delicate luminous emerald-gold sheen when pointer parts the grass or during surge
  float surgePulse = 0.65 + 0.35 * sin(uTime * 3.4 - length(vLocalPos.xz) * 2.5 + vSeed * 6.28318);
  lit += vec3(0.22, 0.78, 0.38) * uSurge * surgePulse * smoothstep(0.55, 1.0, vT) * 0.52;
  lit += vec3(0.28, 0.68, 0.32) * vPointerHighlight * 0.22;

  gl_FragColor = vec4(lit, 1.0);
}
`;

// ---------------------------------------------------------------------------
// QualityTier Budgets (2,020 -> 2,940 -> 4,000 swaying grass + fern instances)
// ---------------------------------------------------------------------------
const GRASS_TIER_COUNTS: Record<QualityTier, number> = {
  balanced: 1800,
  high: 2600,
  ultra: 3550,
};

const FERN_TIER_COUNTS: Record<QualityTier, number> = {
  balanced: 220,
  high: 340,
  ultra: 450,
};

const BONSAI_SPRIG_TIER_COUNTS: Record<QualityTier, number> = {
  balanced: 300,
  high: 400,
  ultra: 480,
};

// ---------------------------------------------------------------------------
// Placement Helpers: Interleaved Natural Botanical Tuft Distribution
// Ensures even balanced tier stays lush across 360° of the Earth sanctuary.
// ---------------------------------------------------------------------------
interface BladePlacement {
  x: number;
  y: number;
  z: number;
  yaw: number;
  height: number;
  bend: number;
  seed: number;
}

function generateGrassPlacements(
  maxCount: number,
  rng: () => number,
  mossPatches: MossPatch[],
  rootAnchors: THREE.Vector3[]
): BladePlacement[] {
  // Build ~72 natural tuft focal points anchored near moss margins, roots & ledges
  const tufts: Array<{ x: number; z: number; spread: number; heightBias: number }> = [];

  for (let i = 0; i < mossPatches.length; i++) {
    const mp = mossPatches[i];
    const r = Math.hypot(mp.x, mp.z);
    if (r < 0.88 || r > 3.06) continue;
    tufts.push({
      x: mp.x,
      z: mp.z,
      spread: Math.max(mp.rx, mp.rz) * 1.08 + 0.14,
      heightBias: 1.06,
    });
  }

  for (let i = 0; i < rootAnchors.length; i++) {
    const a = rootAnchors[i];
    const r = Math.hypot(a.x, a.z);
    if (r < 0.9 || r > 3.02) continue;
    tufts.push({
      x: a.x,
      z: a.z,
      spread: 0.34,
      heightBias: 1.15,
    });
  }

  // Additional wild terrace meadow tufts filling crevices across r = 0.95..3.08
  while (tufts.length < 76) {
    const ang = rng() * Math.PI * 2.0;
    const r = 0.96 + Math.pow(rng(), 0.78) * 2.12;
    tufts.push({
      x: Math.cos(ang) * r,
      z: Math.sin(ang) * r,
      spread: 0.24 + rng() * 0.26,
      heightBias: 0.85 + rng() * 0.35,
    });
  }

  const raw: BladePlacement[] = [];
  let attempt = 0;
  while (raw.length < maxCount && attempt < maxCount * 4) {
    // Round-robin through tufts so prefix slices [0..tierCount] cover the entire mound evenly!
    const tuft = tufts[attempt % tufts.length];
    attempt++;
    const jitterAng = rng() * Math.PI * 2.0;
    const jitterDist = Math.pow(rng(), 0.62) * tuft.spread;
    let x = tuft.x + Math.cos(jitterAng) * jitterDist;
    let z = tuft.z + Math.sin(jitterAng) * jitterDist;

    const r = Math.hypot(x, z);
    if (r < 0.92) {
      const scale = 0.94 / Math.max(r, 0.001);
      x *= scale;
      z *= scale;
    } else if (r > 3.12) {
      const scale = 3.1 / r;
      x *= scale;
      z *= scale;
    }

    // Keep grass framing around crystal geode bases and the bonsai trunk collar cleanly
    if (isInsideCrystalFootprint(x, z, 0.0) || Math.hypot(x - 1.48, z - 0.66) < 0.28) {
      continue;
    }

    const finalR = Math.hypot(x, z);
    const y = sampleTerraceHeight(x, z) - 0.015;
    // Taller sheltered blades near monolith collar & bonsai; crisp shorter blades near outer plinth rim
    const rimTaper = 1.0 - smoothstep(2.6, 3.14, finalR) * 0.36;
    const height = (0.14 + Math.pow(rng(), 1.15) * 0.3) * tuft.heightBias * rimTaper;
    const bend = 0.22 + rng() * 0.34;
    const yaw = rng() * Math.PI * 2.0;
    const seed = rng();

    raw.push({ x, y, z, yaw, height, bend, seed });
  }

  return raw;
}

function generateFernPlacements(
  maxFronds: number,
  rng: () => number,
  rootAnchors: THREE.Vector3[]
): BladePlacement[] {
  // ~60 sculptural woodland fern rosettes tucked in sheltered crevices,
  // around the bonsai base, monolith collar, and front camera-facing ledges
  const rosettes: Array<{ x: number; z: number; size: number; fronds: number }> = [];

  // Hero fern rosettes framing the monolith base, crystal geodes & bonsai crag
  const heroRosettes: Array<[number, number, number]> = [
    [-1.12, 0.95, 1.18],
    [-1.72, 1.32, 1.12],
    [-0.78, 1.48, 1.15],
    [0.88, 1.24, 1.2],
    [1.18, 1.12, 1.14],
    [1.92, 0.92, 1.08],
    [-2.05, 0.55, 1.02],
    [-1.45, -0.92, 1.08],
    [0.55, -1.28, 1.1],
    [1.48, -0.95, 1.0],
    [-0.35, 2.15, 0.98],
    [0.95, 2.28, 0.96],
  ];

  for (let i = 0; i < heroRosettes.length; i++) {
    const [x, z, size] = heroRosettes[i];
    if (!isInsideCrystalFootprint(x, z, 0.06)) {
      rosettes.push({ x, z, size, fronds: 8 });
    }
  }

  for (let i = 0; i < rootAnchors.length && rosettes.length < 34; i++) {
    const a = rootAnchors[i];
    const r = Math.hypot(a.x, a.z);
    if (r < 0.94 || r > 2.88) continue;
    const rx = a.x + (rng() - 0.5) * 0.24;
    const rz = a.z + (rng() - 0.5) * 0.24;
    if (isInsideCrystalFootprint(rx, rz, 0.08) || Math.hypot(rx - 1.48, rz - 0.66) < 0.34) {
      continue;
    }
    rosettes.push({
      x: rx,
      z: rz,
      size: 0.88 + rng() * 0.3,
      fronds: 7,
    });
  }

  let tries = 0;
  while (rosettes.length < 68 && tries < 360) {
    tries++;
    const ang = rng() * Math.PI * 2.0;
    const r = 1.02 + rng() * 1.92;
    const rx = Math.cos(ang) * r;
    const rz = Math.sin(ang) * r;
    if (isInsideCrystalFootprint(rx, rz, 0.08) || Math.hypot(rx - 1.48, rz - 0.66) < 0.34) {
      continue;
    }
    rosettes.push({
      x: rx,
      z: rz,
      size: 0.76 + rng() * 0.38,
      fronds: 6 + Math.floor(rng() * 3),
    });
  }

  // Interleave fronds by rosette layer (ring 0 of all rosettes, then ring 1, etc.)
  // so every QualityTier displays all rosettes cleanly!
  const result: BladePlacement[] = [];
  let layer = 0;
  while (result.length < maxFronds) {
    let addedAny = false;
    for (let rIdx = 0; rIdx < rosettes.length && result.length < maxFronds; rIdx++) {
      const ros = rosettes[rIdx];
      if (layer >= ros.fronds) continue;
      addedAny = true;

      const baseYaw = (layer / ros.fronds) * Math.PI * 2.0 + rIdx * 0.73 + (rng() - 0.5) * 0.28;
      const offsetR = 0.015 + rng() * 0.03;
      const x = ros.x + Math.cos(baseYaw) * offsetR;
      const z = ros.z + Math.sin(baseYaw) * offsetR;
      const y = sampleTerraceHeight(x, z) - 0.01;
      const height = (0.28 + rng() * 0.2) * ros.size;
      const bend = 0.42 + rng() * 0.28;

      result.push({
        x,
        y,
        z,
        yaw: baseYaw,
        height,
        bend,
        seed: rng(),
      });
    }
    if (!addedAny) break;
    layer++;
  }

  return result;
}

function buildInstancedFoliageMesh(
  baseGeo: THREE.BufferGeometry,
  placements: BladePlacement[],
  material: THREE.ShaderMaterial,
  initialCount: number,
  name: string
): THREE.InstancedMesh {
  const maxCount = placements.length;
  const posArr = new Float32Array(maxCount * 3);
  const dataArr = new Float32Array(maxCount * 4);

  const dummy = new THREE.Object3D();
  const mesh = new THREE.InstancedMesh(baseGeo, material, maxCount);
  mesh.name = name;
  mesh.count = Math.min(initialCount, maxCount);
  mesh.castShadow = false;
  mesh.receiveShadow = false;

  for (let i = 0; i < maxCount; i++) {
    const p = placements[i];
    posArr[i * 3] = p.x;
    posArr[i * 3 + 1] = p.y;
    posArr[i * 3 + 2] = p.z;

    dataArr[i * 4] = p.yaw;
    dataArr[i * 4 + 1] = p.height;
    dataArr[i * 4 + 2] = p.bend;
    dataArr[i * 4 + 3] = p.seed;

    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, p.yaw, 0);
    dummy.scale.set(1, p.height, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;

  baseGeo.setAttribute('aInstancePos', new THREE.InstancedBufferAttribute(posArr, 3));
  baseGeo.setAttribute('aInstanceData', new THREE.InstancedBufferAttribute(dataArr, 4));
  // Generous local bounding sphere covering entire terraced mound + wind sway
  baseGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.25, 0), 3.75);
  mesh.boundingSphere = baseGeo.boundingSphere.clone();

  return mesh;
}

function buildBonsaiCanopyMesh(
  pads: BonsaiPadSpec[],
  maxSprigs: number,
  initialCount: number,
  leafTex: THREE.CanvasTexture,
  rng: () => number
): {
  mesh: THREE.InstancedMesh;
  geometry: THREE.BufferGeometry;
  material: THREE.ShaderMaterial;
} {
  const geo = createBotanicalSprigGeometry();
  const sprigPosArr = new Float32Array(maxSprigs * 3);
  const sprigRotScaleArr = new Float32Array(maxSprigs * 4);
  const sprigPadInfoArr = new Float32Array(maxSprigs * 4);

  const mat = new THREE.ShaderMaterial({
    vertexShader: BONSAI_CANOPY_VERTEX_SHADER,
    fragmentShader: BONSAI_CANOPY_FRAGMENT_SHADER,
    uniforms: {
      uLeafTex: { value: leafTex },
      uTime: { value: 0 },
      uIntensity: { value: 1.0 },
      uSurge: { value: 0 },
      uLocalPointer: { value: new THREE.Vector3(99, 0, 99) },
      uPointerStrength: { value: 0 },
    },
    side: THREE.DoubleSide,
    transparent: false,
    depthWrite: true,
  });

  const mesh = new THREE.InstancedMesh(geo, mat, maxSprigs);
  mesh.name = 'earth-bonsai-canopy';
  mesh.count = Math.min(initialCount, maxSprigs);
  mesh.castShadow = false;
  mesh.receiveShadow = false;

  // Build weighted pad selection table interleaved evenly so lower quality tiers
  // preserve every bonsai cloud pad cleanly!
  const totalWeight = pads.reduce((acc, p) => acc + p.densityWeight, 0);
  const padSequence: number[] = [];
  for (let i = 0; i < pads.length; i++) {
    const slots = Math.max(1, Math.round((pads[i].densityWeight / totalWeight) * 24));
    for (let s = 0; s < slots; s++) {
      padSequence.push(i);
    }
  }
  // Shuffle sequence deterministically
  for (let i = padSequence.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = padSequence[i];
    padSequence[i] = padSequence[j];
    padSequence[j] = tmp;
  }

  const dummy = new THREE.Object3D();
  const dir = new THREE.Vector3();

  for (let i = 0; i < maxSprigs; i++) {
    const pad = pads[padSequence[i % padSequence.length]];

    // Sample sculpted upper-biased domed cloud pad shell
    const phi = rng() * Math.PI * 2.0;
    const cosTheta = -0.32 + rng() * 1.32; // fuller domed upper canopy, tucked bottom
    const sinTheta = Math.sqrt(Math.max(0, 1.0 - cosTheta * cosTheta));
    const shellR = 0.56 + Math.pow(rng(), 0.65) * 0.48;

    dir.set(sinTheta * Math.cos(phi), cosTheta, sinTheta * Math.sin(phi));
    const px = pad.center.x + dir.x * pad.rx * shellR;
    const py = pad.center.y + dir.y * pad.ry * shellR;
    const pz = pad.center.z + dir.z * pad.rz * shellR;

    const yaw = Math.atan2(dir.x, dir.z) + (rng() - 0.5) * 1.1;
    const pitch = (0.28 - dir.y * 0.55) + (rng() - 0.5) * 0.25;
    const scale = 0.78 + rng() * 0.52;
    const seed = rng();

    // Canopy AO: darker on underside & interior of pad, bright sunlit emerald on upper exterior
    const canopyAO = clamp(
      (dir.y * 0.5 + 0.5) * 0.62 + (shellR - 0.48) * 0.65,
      0.08,
      1.0
    );

    sprigPosArr[i * 3] = px;
    sprigPosArr[i * 3 + 1] = py;
    sprigPosArr[i * 3 + 2] = pz;

    sprigRotScaleArr[i * 4] = yaw;
    sprigRotScaleArr[i * 4 + 1] = pitch;
    sprigRotScaleArr[i * 4 + 2] = scale;
    sprigRotScaleArr[i * 4 + 3] = seed;

    sprigPadInfoArr[i * 4] = pad.center.x;
    sprigPadInfoArr[i * 4 + 1] = pad.center.y;
    sprigPadInfoArr[i * 4 + 2] = pad.center.z;
    sprigPadInfoArr[i * 4 + 3] = canopyAO;

    dummy.position.set(px, py, pz);
    dummy.rotation.set(pitch, yaw, 0);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;

  geo.setAttribute('aSprigPos', new THREE.InstancedBufferAttribute(sprigPosArr, 3));
  geo.setAttribute('aSprigRotScale', new THREE.InstancedBufferAttribute(sprigRotScaleArr, 4));
  geo.setAttribute('aSprigPadInfo', new THREE.InstancedBufferAttribute(sprigPadInfoArr, 4));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(1.56, 2.28, 0.68), 1.65);
  mesh.boundingSphere = geo.boundingSphere.clone();

  return { mesh, geometry: geo, material: mat };
}

// ---------------------------------------------------------------------------
// Public Sub-Module Factory: createEarthFlora
// ---------------------------------------------------------------------------
export function createEarthFlora(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'earth-flora';

  const rng = createRng(0x3a7f51c9);

  // 1. Gnarled Ancient Monolith Roots + Sculptural Sanctuary Bonsai
  const { barkGeometry, bonsaiCoreGeometry, pads, rootAnchors } =
    buildRootsAndBonsai(rng);

  const barkMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.04,
    bumpMap: ctx.textures.rockBump,
    bumpScale: 0.055,
    roughnessMap: ctx.textures.rockRoughness,
  });

  const barkMesh = new THREE.Mesh(barkGeometry, barkMaterial);
  barkMesh.name = 'earth-gnarled-roots-bonsai';
  barkMesh.castShadow = true;
  barkMesh.receiveShadow = true;
  group.add(barkMesh);

  const bonsaiCoreMaterial = new THREE.MeshStandardMaterial({
    color: 0x0c321d,
    roughness: 0.94,
    metalness: 0.02,
    bumpMap: ctx.textures.rockBump,
    bumpScale: 0.03,
  });

  const bonsaiCoreMesh = new THREE.Mesh(bonsaiCoreGeometry, bonsaiCoreMaterial);
  bonsaiCoreMesh.name = 'earth-bonsai-canopy-core';
  bonsaiCoreMesh.castShadow = true;
  bonsaiCoreMesh.receiveShadow = true;
  group.add(bonsaiCoreMesh);

  const maxBonsaiSprigs = BONSAI_SPRIG_TIER_COUNTS.ultra;
  const bonsaiCanopy = buildBonsaiCanopyMesh(
    pads,
    maxBonsaiSprigs,
    BONSAI_SPRIG_TIER_COUNTS[ctx.quality],
    ctx.textures.leafAlpha,
    rng
  );
  group.add(bonsaiCanopy.mesh);

  // 2. Velvety Undulating Moss Cushions
  const { geometry: mossGeometry, patches: mossPatches } = buildMossCushions(
    rng,
    rootAnchors
  );

  const mossMaterial = new THREE.ShaderMaterial({
    vertexShader: MOSS_VERTEX_SHADER,
    fragmentShader: MOSS_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1.0 },
      uSurge: { value: 0 },
    },
    transparent: false,
    depthWrite: true,
  });

  const mossMesh = new THREE.Mesh(mossGeometry, mossMaterial);
  mossMesh.name = 'earth-moss-cushions';
  mossMesh.castShadow = false;
  mossMesh.receiveShadow = false;
  group.add(mossMesh);

  // 3. Instanced Swaying Grass Blades & Delicate Woodland Ferns (100% GPU Wind)
  const grassGeometry = createSculptedGrassBladeGeometry();
  const grassMaterial = new THREE.ShaderMaterial({
    vertexShader: FOLIAGE_BLADE_VERTEX_SHADER,
    fragmentShader: FOLIAGE_BLADE_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1.0 },
      uSurge: { value: 0 },
      uIsFern: { value: 0.0 },
      uLocalPointer: { value: new THREE.Vector3(99, 0, 99) },
      uPointerStrength: { value: 0 },
    },
    side: THREE.DoubleSide,
    transparent: false,
    depthWrite: true,
  });

  const grassPlacements = generateGrassPlacements(
    GRASS_TIER_COUNTS.ultra,
    rng,
    mossPatches,
    rootAnchors
  );
  const grassMesh = buildInstancedFoliageMesh(
    grassGeometry,
    grassPlacements,
    grassMaterial,
    GRASS_TIER_COUNTS[ctx.quality],
    'earth-swaying-grass'
  );
  group.add(grassMesh);

  const fernGeometry = createSculptedFernFrondGeometry();
  const fernMaterial = new THREE.ShaderMaterial({
    vertexShader: FOLIAGE_BLADE_VERTEX_SHADER,
    fragmentShader: FOLIAGE_BLADE_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1.0 },
      uSurge: { value: 0 },
      uIsFern: { value: 1.0 },
      uLocalPointer: { value: new THREE.Vector3(99, 0, 99) },
      uPointerStrength: { value: 0 },
    },
    side: THREE.DoubleSide,
    transparent: false,
    depthWrite: true,
  });

  const fernPlacements = generateFernPlacements(
    FERN_TIER_COUNTS.ultra,
    rng,
    rootAnchors
  );
  const fernMesh = buildInstancedFoliageMesh(
    fernGeometry,
    fernPlacements,
    fernMaterial,
    FERN_TIER_COUNTS[ctx.quality],
    'earth-woodland-ferns'
  );
  group.add(fernMesh);

  // Pre-allocated scratch vectors for zero-allocation update()
  const scratchLocalPointer = new THREE.Vector3();
  const smoothedPointer = new THREE.Vector3(99, 0, 99);
  let smoothedPointerStrength = 0;
  let currentQuality: QualityTier = ctx.quality;
  let disposed = false;

  function setQuality(quality: QualityTier): void {
    if (disposed || quality === currentQuality) {
      return;
    }
    currentQuality = quality;
    grassMesh.count = Math.min(GRASS_TIER_COUNTS[quality], grassPlacements.length);
    fernMesh.count = Math.min(FERN_TIER_COUNTS[quality], fernPlacements.length);
    bonsaiCanopy.mesh.count = Math.min(
      BONSAI_SPRIG_TIER_COUNTS[quality],
      maxBonsaiSprigs
    );
  }

  function update(state: ElementUpdateState): void {
    if (disposed) {
      return;
    }

    if (state.quality !== currentQuality) {
      setQuality(state.quality);
    }

    const dt = clamp(state.dt, 0.001, 0.1);
    const damp = 1.0 - Math.exp(-dt * 9.0);

    // Convert world pointer into Earth local coordinates without any allocation
    scratchLocalPointer.copy(state.pointer.worldPos).sub(ELEMENT_ANCHORS.earth);
    const localDist = scratchLocalPointer.length();
    const pointerInRange = state.pointer.active && localDist < 5.0;
    const targetStrength = pointerInRange
      ? clamp(state.pointer.strength, 0, 1) * (1.0 - smoothstep(3.6, 5.0, localDist))
      : 0;

    if (pointerInRange) {
      if (smoothedPointerStrength < 0.01) {
        smoothedPointer.copy(scratchLocalPointer);
      } else {
        smoothedPointer.lerp(scratchLocalPointer, damp);
      }
    }
    smoothedPointerStrength += (targetStrength - smoothedPointerStrength) * damp;

    // Update GPU shader uniforms (ZERO per-frame JS loops over blades!)
    const t = state.time;
    const intensity = state.intensity;
    const surge = state.surge;

    grassMaterial.uniforms.uTime.value = t;
    grassMaterial.uniforms.uIntensity.value = intensity;
    grassMaterial.uniforms.uSurge.value = surge;
    (grassMaterial.uniforms.uLocalPointer.value as THREE.Vector3).copy(smoothedPointer);
    grassMaterial.uniforms.uPointerStrength.value = smoothedPointerStrength;

    fernMaterial.uniforms.uTime.value = t;
    fernMaterial.uniforms.uIntensity.value = intensity;
    fernMaterial.uniforms.uSurge.value = surge;
    (fernMaterial.uniforms.uLocalPointer.value as THREE.Vector3).copy(smoothedPointer);
    fernMaterial.uniforms.uPointerStrength.value = smoothedPointerStrength;

    bonsaiCanopy.material.uniforms.uTime.value = t;
    bonsaiCanopy.material.uniforms.uIntensity.value = intensity;
    bonsaiCanopy.material.uniforms.uSurge.value = surge;
    (bonsaiCanopy.material.uniforms.uLocalPointer.value as THREE.Vector3).copy(
      smoothedPointer
    );
    bonsaiCanopy.material.uniforms.uPointerStrength.value = smoothedPointerStrength;

    mossMaterial.uniforms.uTime.value = t;
    mossMaterial.uniforms.uIntensity.value = intensity;
    mossMaterial.uniforms.uSurge.value = surge;
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;

    barkGeometry.dispose();
    barkMaterial.dispose();

    bonsaiCoreGeometry.dispose();
    bonsaiCoreMaterial.dispose();

    bonsaiCanopy.geometry.dispose();
    bonsaiCanopy.material.dispose();
    bonsaiCanopy.mesh.dispose();

    mossGeometry.dispose();
    mossMaterial.dispose();

    grassGeometry.dispose();
    grassMaterial.dispose();
    grassMesh.dispose();

    fernGeometry.dispose();
    fernMaterial.dispose();
    fernMesh.dispose();

    group.clear();
  }

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
