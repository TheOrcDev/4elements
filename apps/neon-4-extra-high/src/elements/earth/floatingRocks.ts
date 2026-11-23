import * as THREE from 'three';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

type RockKind = 'slab' | 'shard' | 'satellite';

interface RockBlueprint {
  readonly id: string;
  readonly kind: RockKind;
  readonly seed: number;
  readonly baseRadius: number;
  readonly baseY: number;
  readonly initialAngle: number;
  readonly orbitSpeed: number;
  readonly librationAmp: number;
  readonly librationFreq: number;
  readonly inclinationAmp: number;
  readonly precessionSpeed: number;
  readonly scale: readonly [number, number, number];
  readonly bobAmp: number;
  readonly bobFreq: number;
  readonly bobPhase: number;
  readonly yawSpeed: number;
  readonly rockTiltAmp: number;
  readonly rockTiltFreq: number;
  readonly tumbleSpeed: readonly [number, number, number];
  readonly baseTilt: readonly [number, number];
  readonly veinStrength: number;
  readonly emeraldBias: number;
  readonly mossAmount: number;
  readonly liftWeight: number;
  readonly expandWeight: number;
}

interface CleavagePlane {
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly dist: number;
}

interface FangSpur {
  readonly dx: number;
  readonly dz: number;
  readonly depth: number;
  readonly sharpness: number;
}

interface FloatingRockRuntime {
  readonly spec: RockBlueprint;
  readonly pivot: THREE.Group;
  readonly rockMesh: THREE.Mesh;
  readonly crystalCluster: THREE.Group | null;
  orbitAngle: number;
  precessionAngle: number;
  yawAngle: number;
  tumbleX: number;
  tumbleY: number;
  tumbleZ: number;
  smoothProx: number;
}

/**
 * Three collision-free harmonic orbital shells around the split monolith (r < 1.25)
 * and bonsai canopy (r <= 2.28):
 * - Mid-Low Hero Slab Belt (6 rocks, r = 2.74..2.96, y = 2.56..2.82, w = 0.112)
 * - Outer Mid-High Ring    (5 rocks, r = 3.10..3.14, y = 4.04..4.48, w = 0.082)
 * - Inner High Crown       (5 rocks, r = 1.90..2.00, y = 4.18..4.94, w = 0.162)
 * Total: 16 distinct heroically faceted basalt slabs, megalith shards & satellites.
 * Azimuths at t = 0 leave a wide unobstructed hero frame on the monolith heart from
 * CAMERA_PRESETS.earth (local azimuth ~2.27 rad).
 */
const ROCK_BLUEPRINTS: readonly RockBlueprint[] = [
  // --- Mid-Low Hero Slab Belt (6 rocks, w = 0.112 rad/s) ---
  {
    id: 'slab-0',
    kind: 'slab',
    seed: 101,
    baseRadius: 2.86,
    baseY: 2.66,
    initialAngle: 0.72,
    orbitSpeed: 0.112,
    librationAmp: 0.032,
    librationFreq: 0.34,
    inclinationAmp: 0.055,
    precessionSpeed: 0.031,
    scale: [0.52, 0.37, 0.46],
    bobAmp: 0.072,
    bobFreq: 0.82,
    bobPhase: 0.2,
    yawSpeed: 0.11,
    rockTiltAmp: 0.11,
    rockTiltFreq: 0.56,
    tumbleSpeed: [0.0, 0.0, 0.0],
    baseTilt: [0.06, -0.05],
    veinStrength: 1.12,
    emeraldBias: 0.46,
    mossAmount: 0.96,
    liftWeight: 0.9,
    expandWeight: 0.92,
  },
  {
    id: 'shard-5',
    kind: 'shard',
    seed: 206,
    baseRadius: 2.96,
    baseY: 2.56,
    initialAngle: 1.72,
    orbitSpeed: 0.112,
    librationAmp: 0.038,
    librationFreq: 0.41,
    inclinationAmp: -0.055,
    precessionSpeed: 0.028,
    scale: [0.29, 0.37, 0.26],
    bobAmp: 0.07,
    bobFreq: 0.95,
    bobPhase: 1.35,
    yawSpeed: 0.17,
    rockTiltAmp: 0.14,
    rockTiltFreq: 0.64,
    tumbleSpeed: [0.0, 0.0, 0.0],
    baseTilt: [0.22, -0.16],
    veinStrength: 0.9,
    emeraldBias: 0.58,
    mossAmount: 0.58,
    liftWeight: 0.88,
    expandWeight: 0.88,
  },
  {
    id: 'slab-1',
    kind: 'slab',
    seed: 102,
    baseRadius: 2.94,
    baseY: 2.74,
    initialAngle: 2.86,
    orbitSpeed: 0.112,
    librationAmp: 0.028,
    librationFreq: 0.29,
    inclinationAmp: 0.06,
    precessionSpeed: 0.026,
    scale: [0.54, 0.38, 0.48],
    bobAmp: 0.074,
    bobFreq: 0.76,
    bobPhase: 2.4,
    yawSpeed: -0.095,
    rockTiltAmp: 0.1,
    rockTiltFreq: 0.51,
    tumbleSpeed: [0.0, 0.0, 0.0],
    baseTilt: [-0.05, 0.08],
    veinStrength: 1.16,
    emeraldBias: 0.52,
    mossAmount: 0.92,
    liftWeight: 0.92,
    expandWeight: 0.9,
  },
  {
    id: 'slab-2',
    kind: 'slab',
    seed: 103,
    baseRadius: 2.88,
    baseY: 2.82,
    initialAngle: 3.88,
    orbitSpeed: 0.112,
    librationAmp: 0.03,
    librationFreq: 0.37,
    inclinationAmp: -0.058,
    precessionSpeed: 0.034,
    scale: [0.51, 0.36, 0.46],
    bobAmp: 0.072,
    bobFreq: 0.86,
    bobPhase: 3.6,
    yawSpeed: 0.125,
    rockTiltAmp: 0.12,
    rockTiltFreq: 0.59,
    tumbleSpeed: [0.0, 0.0, 0.0],
    baseTilt: [0.08, 0.05],
    veinStrength: 1.1,
    emeraldBias: 0.4,
    mossAmount: 0.88,
    liftWeight: 0.9,
    expandWeight: 0.92,
  },
  {
    id: 'sat-4',
    kind: 'satellite',
    seed: 305,
    baseRadius: 2.74,
    baseY: 2.78,
    initialAngle: 4.9,
    orbitSpeed: 0.112,
    librationAmp: 0.045,
    librationFreq: 0.54,
    inclinationAmp: 0.068,
    precessionSpeed: 0.042,
    scale: [0.21, 0.18, 0.2],
    bobAmp: 0.08,
    bobFreq: 1.18,
    bobPhase: 4.85,
    yawSpeed: 0.24,
    rockTiltAmp: 0.0,
    rockTiltFreq: 0.0,
    tumbleSpeed: [0.24, 0.31, -0.19],
    baseTilt: [0.3, -0.2],
    veinStrength: 0.0,
    emeraldBias: 0.5,
    mossAmount: 0.32,
    liftWeight: 1.0,
    expandWeight: 0.96,
  },
  {
    id: 'slab-4',
    kind: 'slab',
    seed: 105,
    baseRadius: 2.96,
    baseY: 2.68,
    initialAngle: 5.76,
    orbitSpeed: 0.112,
    librationAmp: 0.031,
    librationFreq: 0.32,
    inclinationAmp: -0.055,
    precessionSpeed: 0.029,
    scale: [0.53, 0.38, 0.45],
    bobAmp: 0.074,
    bobFreq: 0.79,
    bobPhase: 5.7,
    yawSpeed: -0.105,
    rockTiltAmp: 0.11,
    rockTiltFreq: 0.53,
    tumbleSpeed: [0.0, 0.0, 0.0],
    baseTilt: [-0.07, -0.06],
    veinStrength: 1.1,
    emeraldBias: 0.55,
    mossAmount: 1.0,
    liftWeight: 0.92,
    expandWeight: 0.88,
  },

  // --- Outer Mid-High Ring (5 rocks, w = 0.082 rad/s) ---
  {
    id: 'slab-3',
    kind: 'slab',
    seed: 104,
    baseRadius: 3.12,
    baseY: 4.24,
    initialAngle: 0.56,
    orbitSpeed: 0.082,
    librationAmp: 0.026,
    librationFreq: 0.27,
    inclinationAmp: 0.068,
    precessionSpeed: 0.024,
    scale: [0.49, 0.35, 0.44],
    bobAmp: 0.08,
    bobFreq: 0.72,
    bobPhase: 0.9,
    yawSpeed: 0.088,
    rockTiltAmp: 0.12,
    rockTiltFreq: 0.48,
    tumbleSpeed: [0.0, 0.0, 0.0],
    baseTilt: [0.11, -0.07],
    veinStrength: 1.18,
    emeraldBias: 0.48,
    mossAmount: 0.86,
    liftWeight: 1.08,
    expandWeight: 0.72,
  },
  {
    id: 'sat-1',
    kind: 'satellite',
    seed: 302,
    baseRadius: 3.14,
    baseY: 4.48,
    initialAngle: 1.66,
    orbitSpeed: 0.082,
    librationAmp: 0.042,
    librationFreq: 0.48,
    inclinationAmp: -0.072,
    precessionSpeed: 0.036,
    scale: [0.23, 0.19, 0.21],
    bobAmp: 0.084,
    bobFreq: 1.12,
    bobPhase: 2.05,
    yawSpeed: -0.22,
    rockTiltAmp: 0.0,
    rockTiltFreq: 0.0,
    tumbleSpeed: [-0.21, 0.28, 0.17],
    baseTilt: [-0.25, 0.35],
    veinStrength: 0.0,
    emeraldBias: 0.5,
    mossAmount: 0.34,
    liftWeight: 1.12,
    expandWeight: 0.68,
  },
  {
    id: 'shard-2',
    kind: 'shard',
    seed: 203,
    baseRadius: 3.1,
    baseY: 4.12,
    initialAngle: 3.12,
    orbitSpeed: 0.082,
    librationAmp: 0.034,
    librationFreq: 0.35,
    inclinationAmp: 0.072,
    precessionSpeed: 0.027,
    scale: [0.29, 0.37, 0.26],
    bobAmp: 0.082,
    bobFreq: 0.88,
    bobPhase: 3.18,
    yawSpeed: -0.145,
    rockTiltAmp: 0.15,
    rockTiltFreq: 0.58,
    tumbleSpeed: [0.0, 0.0, 0.0],
    baseTilt: [-0.26, 0.19],
    veinStrength: 0.98,
    emeraldBias: 0.62,
    mossAmount: 0.46,
    liftWeight: 1.06,
    expandWeight: 0.76,
  },
  {
    id: 'shard-3',
    kind: 'shard',
    seed: 204,
    baseRadius: 3.12,
    baseY: 4.44,
    initialAngle: 4.38,
    orbitSpeed: 0.082,
    librationAmp: 0.032,
    librationFreq: 0.33,
    inclinationAmp: -0.068,
    precessionSpeed: 0.025,
    scale: [0.28, 0.36, 0.25],
    bobAmp: 0.082,
    bobFreq: 0.91,
    bobPhase: 4.42,
    yawSpeed: 0.155,
    rockTiltAmp: 0.14,
    rockTiltFreq: 0.61,
    tumbleSpeed: [0.0, 0.0, 0.0],
    baseTilt: [0.24, 0.18],
    veinStrength: 0.94,
    emeraldBias: 0.42,
    mossAmount: 0.5,
    liftWeight: 1.08,
    expandWeight: 0.72,
  },
  {
    id: 'sat-3',
    kind: 'satellite',
    seed: 304,
    baseRadius: 3.12,
    baseY: 4.04,
    initialAngle: 5.56,
    orbitSpeed: 0.082,
    librationAmp: 0.044,
    librationFreq: 0.52,
    inclinationAmp: 0.065,
    precessionSpeed: 0.039,
    scale: [0.22, 0.18, 0.2],
    bobAmp: 0.082,
    bobFreq: 1.15,
    bobPhase: 5.3,
    yawSpeed: 0.26,
    rockTiltAmp: 0.0,
    rockTiltFreq: 0.0,
    tumbleSpeed: [0.26, -0.22, 0.24],
    baseTilt: [0.4, 0.15],
    veinStrength: 0.0,
    emeraldBias: 0.5,
    mossAmount: 0.38,
    liftWeight: 1.1,
    expandWeight: 0.72,
  },

  // --- Inner High Crown (5 rocks, w = 0.162 rad/s) ---
  {
    id: 'shard-0',
    kind: 'shard',
    seed: 201,
    baseRadius: 1.96,
    baseY: 4.58,
    initialAngle: 0.92,
    orbitSpeed: 0.162,
    librationAmp: 0.036,
    librationFreq: 0.44,
    inclinationAmp: 0.07,
    precessionSpeed: 0.046,
    scale: [0.24, 0.34, 0.22],
    bobAmp: 0.08,
    bobFreq: 1.02,
    bobPhase: 0.65,
    yawSpeed: 0.2,
    rockTiltAmp: 0.15,
    rockTiltFreq: 0.7,
    tumbleSpeed: [0.0, 0.0, 0.0],
    baseTilt: [0.28, -0.14],
    veinStrength: 1.0,
    emeraldBias: 0.54,
    mossAmount: 0.36,
    liftWeight: 1.14,
    expandWeight: 0.85,
  },
  {
    id: 'sat-0',
    kind: 'satellite',
    seed: 301,
    baseRadius: 1.9,
    baseY: 4.94,
    initialAngle: 2.18,
    orbitSpeed: 0.162,
    librationAmp: 0.048,
    librationFreq: 0.58,
    inclinationAmp: -0.068,
    precessionSpeed: 0.052,
    scale: [0.19, 0.17, 0.18],
    bobAmp: 0.078,
    bobFreq: 1.24,
    bobPhase: 1.85,
    yawSpeed: -0.29,
    rockTiltAmp: 0.0,
    rockTiltFreq: 0.0,
    tumbleSpeed: [0.3, 0.24, -0.26],
    baseTilt: [-0.3, -0.2],
    veinStrength: 0.0,
    emeraldBias: 0.5,
    mossAmount: 0.22,
    liftWeight: 0.94,
    expandWeight: 0.92,
  },
  {
    id: 'shard-1',
    kind: 'shard',
    seed: 202,
    baseRadius: 1.98,
    baseY: 4.44,
    initialAngle: 3.44,
    orbitSpeed: 0.162,
    librationAmp: 0.038,
    librationFreq: 0.42,
    inclinationAmp: 0.072,
    precessionSpeed: 0.044,
    scale: [0.24, 0.34, 0.22],
    bobAmp: 0.082,
    bobFreq: 0.98,
    bobPhase: 2.95,
    yawSpeed: -0.185,
    rockTiltAmp: 0.16,
    rockTiltFreq: 0.67,
    tumbleSpeed: [0.0, 0.0, 0.0],
    baseTilt: [-0.24, -0.21],
    veinStrength: 1.02,
    emeraldBias: 0.44,
    mossAmount: 0.42,
    liftWeight: 1.12,
    expandWeight: 0.85,
  },
  {
    id: 'sat-2',
    kind: 'satellite',
    seed: 303,
    baseRadius: 2.0,
    baseY: 4.86,
    initialAngle: 4.68,
    orbitSpeed: 0.162,
    librationAmp: 0.046,
    librationFreq: 0.55,
    inclinationAmp: -0.07,
    precessionSpeed: 0.05,
    scale: [0.2, 0.17, 0.19],
    bobAmp: 0.078,
    bobFreq: 1.2,
    bobPhase: 4.1,
    yawSpeed: 0.27,
    rockTiltAmp: 0.0,
    rockTiltFreq: 0.0,
    tumbleSpeed: [-0.25, -0.31, 0.22],
    baseTilt: [0.22, 0.34],
    veinStrength: 0.0,
    emeraldBias: 0.5,
    mossAmount: 0.24,
    liftWeight: 0.98,
    expandWeight: 0.9,
  },
  {
    id: 'shard-4',
    kind: 'shard',
    seed: 205,
    baseRadius: 1.92,
    baseY: 4.18,
    initialAngle: 5.84,
    orbitSpeed: 0.162,
    librationAmp: 0.035,
    librationFreq: 0.46,
    inclinationAmp: 0.068,
    precessionSpeed: 0.048,
    scale: [0.23, 0.33, 0.21],
    bobAmp: 0.08,
    bobFreq: 1.05,
    bobPhase: 5.2,
    yawSpeed: 0.19,
    rockTiltAmp: 0.14,
    rockTiltFreq: 0.72,
    tumbleSpeed: [0.0, 0.0, 0.0],
    baseTilt: [0.2, 0.25],
    veinStrength: 0.96,
    emeraldBias: 0.58,
    mossAmount: 0.38,
    liftWeight: 1.15,
    expandWeight: 0.82,
  },
];

// --- Deterministic Seeded PRNG & 3D Value Noise (Init-time only) ---

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(ix: number, iy: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7 + iz * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise3D(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);

  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;

  const ux = fx * fx * (3.0 - 2.0 * fx);
  const uy = fy * fy * (3.0 - 2.0 * fy);
  const uz = fz * fz * (3.0 - 2.0 * fz);

  const c000 = hash3(ix, iy, iz);
  const c100 = hash3(ix + 1, iy, iz);
  const c010 = hash3(ix, iy + 1, iz);
  const c110 = hash3(ix + 1, iy + 1, iz);
  const c001 = hash3(ix, iy, iz + 1);
  const c101 = hash3(ix + 1, iy, iz + 1);
  const c011 = hash3(ix, iy + 1, iz + 1);
  const c111 = hash3(ix + 1, iy + 1, iz + 1);

  const x00 = c000 + (c100 - c000) * ux;
  const x10 = c010 + (c110 - c010) * ux;
  const x01 = c001 + (c101 - c001) * ux;
  const x11 = c011 + (c111 - c011) * ux;

  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;

  return y0 + (y1 - y0) * uz;
}

function fbm3D(x: number, y: number, z: number): number {
  let sum = 0.0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0.0;
  for (let i = 0; i < 3; i++) {
    sum += valueNoise3D(x * freq, y * freq, z * freq) * amp;
    norm += amp;
    freq *= 2.07;
    amp *= 0.5;
  }
  return sum / norm;
}

function ridged3D(x: number, y: number, z: number): number {
  let sum = 0.0;
  let amp = 0.55;
  let freq = 1.0;
  let norm = 0.0;
  for (let i = 0; i < 3; i++) {
    const n = valueNoise3D(x * freq, y * freq, z * freq) * 2.0 - 1.0;
    const r = 1.0 - Math.abs(n);
    sum += r * r * amp;
    norm += amp;
    freq *= 2.13;
    amp *= 0.48;
  }
  return sum / norm;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

// --- Heroic Faceted Basalt Geometry Sculptor ---

interface SculptedRockResult {
  readonly rockGeometry: THREE.BufferGeometry;
  readonly veinGeometry: THREE.BufferGeometry | null;
  readonly mossGeometry: THREE.BufferGeometry | null;
  readonly fangTips: readonly THREE.Vector3[];
}

function generateCleavagePlanes(
  kind: RockKind,
  rng: () => number
): CleavagePlane[] {
  const planes: CleavagePlane[] = [];

  if (kind === 'slab') {
    // Stratified flat/slightly canted top plateau plane
    const topTiltX = (rng() - 0.5) * 0.14;
    const topTiltZ = (rng() - 0.5) * 0.14;
    const topLen = Math.hypot(topTiltX, 1.0, topTiltZ);
    planes.push({
      nx: topTiltX / topLen,
      ny: 1.0 / topLen,
      nz: topTiltZ / topLen,
      dist: 0.48 + rng() * 0.08,
    });

    // 6-7 angular volcanic basalt cliff flank cleavage planes
    const sides = 6 + (rng() > 0.5 ? 1 : 0);
    const angleOffset = rng() * Math.PI * 2.0;
    for (let i = 0; i < sides; i++) {
      const a = angleOffset + (i / sides) * Math.PI * 2.0 + (rng() - 0.5) * 0.24;
      const ny = (rng() - 0.52) * 0.34;
      const horiz = Math.sqrt(Math.max(0.05, 1.0 - ny * ny));
      planes.push({
        nx: Math.cos(a) * horiz,
        ny,
        nz: Math.sin(a) * horiz,
        dist: 0.78 + rng() * 0.18,
      });
    }

    // 3 steep sheared underside fracture planes creating angular tapering facets
    const underBase = rng() * Math.PI * 2.0;
    for (let i = 0; i < 3; i++) {
      const a = underBase + (i / 3) * Math.PI * 2.0 + (rng() - 0.5) * 0.35;
      const ny = -(0.54 + rng() * 0.24);
      const horiz = Math.sqrt(Math.max(0.05, 1.0 - ny * ny));
      planes.push({
        nx: Math.cos(a) * horiz,
        ny,
        nz: Math.sin(a) * horiz,
        dist: 0.64 + rng() * 0.16,
      });
    }
  } else if (kind === 'shard') {
    // Obliquely cleaved monolith top cap
    const topA = rng() * Math.PI * 2.0;
    const topTilt = 0.25 + rng() * 0.28;
    const topLen = Math.hypot(Math.cos(topA) * topTilt, 1.0, Math.sin(topA) * topTilt);
    planes.push({
      nx: (Math.cos(topA) * topTilt) / topLen,
      ny: 1.0 / topLen,
      nz: (Math.sin(topA) * topTilt) / topLen,
      dist: 0.88 + rng() * 0.12,
    });

    // 5-6 sharp basalt prism flanks
    const sides = 5 + (rng() > 0.45 ? 1 : 0);
    const angleOffset = rng() * Math.PI * 2.0;
    for (let i = 0; i < sides; i++) {
      const a = angleOffset + (i / sides) * Math.PI * 2.0 + (rng() - 0.5) * 0.2;
      const ny = (rng() - 0.5) * 0.22;
      const horiz = Math.sqrt(Math.max(0.05, 1.0 - ny * ny));
      planes.push({
        nx: Math.cos(a) * horiz,
        ny,
        nz: Math.sin(a) * horiz,
        dist: 0.58 + rng() * 0.16,
      });
    }

    // 3 jagged sheared bottom chisel planes
    const botBase = rng() * Math.PI * 2.0;
    for (let i = 0; i < 3; i++) {
      const a = botBase + (i / 3) * Math.PI * 2.0 + (rng() - 0.5) * 0.32;
      const ny = -(0.46 + rng() * 0.28);
      const horiz = Math.sqrt(Math.max(0.05, 1.0 - ny * ny));
      planes.push({
        nx: Math.cos(a) * horiz,
        ny,
        nz: Math.sin(a) * horiz,
        dist: 0.66 + rng() * 0.18,
      });
    }
  } else {
    // Satellite stone: 6-7 crisp asymmetric angular fracture planes
    const count = 6 + (rng() > 0.5 ? 1 : 0);
    for (let i = 0; i < count; i++) {
      const theta = (i / count) * Math.PI * 2.0 + rng() * 0.4;
      const yComp = i === 0 ? 0.88 : i === 1 ? -0.78 : (rng() - 0.5) * 0.85;
      const horiz = Math.sqrt(Math.max(0.04, 1.0 - yComp * yComp));
      planes.push({
        nx: Math.cos(theta) * horiz,
        ny: yComp,
        nz: Math.sin(theta) * horiz,
        dist: 0.62 + rng() * 0.22,
      });
    }
  }

  return planes;
}

function generateFangSpurs(kind: RockKind, rng: () => number): FangSpur[] {
  if (kind === 'satellite') {
    return [];
  }
  const count = kind === 'slab' ? 4 : 3;
  const baseA = rng() * Math.PI * 2.0;
  const spurs: FangSpur[] = [];
  for (let i = 0; i < count; i++) {
    const a = baseA + (i / count) * Math.PI * 2.0 + (rng() - 0.5) * 0.55;
    spurs.push({
      dx: Math.cos(a),
      dz: Math.sin(a),
      depth: kind === 'slab' ? 0.24 + rng() * 0.24 : 0.2 + rng() * 0.22,
      sharpness: 2.2 + rng() * 1.4,
    });
  }
  return spurs;
}

/**
 * Sculpts a watertight, razor-faceted rock geometry using deterministic pure-position
 * deformation, planar cleavage trims, stepped horizontal geological strata, jagged sheared
 * undersides, dominant-axis triplanar UVs, and calibrated PBR vertex colors (basalt strata,
 * crevice AO, and mossy top caps).
 *
 * Also extracts a conforming underside mineral-vein shell geometry (offset subtly along face
 * normals) and subtle sculpted mossy top ledge cushions for the hero slabs.
 */
function buildSculptedRock(spec: RockBlueprint): SculptedRockResult {
  const rng = mulberry32(spec.seed * 7919 + 17);
  const planes = generateCleavagePlanes(spec.kind, rng);
  const spurs = generateFangSpurs(spec.kind, rng);

  // Stepped terrace cut parameters for flat stratified slab tops
  const terraceAngle = rng() * Math.PI * 2.0;
  const terraceDirX = Math.cos(terraceAngle);
  const terraceDirZ = Math.sin(terraceAngle);
  const terraceOffset = (rng() - 0.5) * 0.28;
  const terraceDrop = spec.kind === 'slab' ? 0.14 + rng() * 0.08 : 0.09;

  // Aspect & basalt column modulation
  const aspectX = spec.kind === 'slab' ? 1.12 + rng() * 0.18 : 0.88 + rng() * 0.2;
  const aspectZ = spec.kind === 'slab' ? 0.96 + rng() * 0.2 : 0.86 + rng() * 0.2;
  const colSides = spec.kind === 'shard' ? (rng() > 0.5 ? 5 : 6) : 6 + (rng() > 0.5 ? 1 : 0);
  const colPhase = rng() * Math.PI * 2.0;
  const shearX = (rng() - 0.5) * (spec.kind === 'shard' ? 0.28 : 0.12);
  const shearZ = (rng() - 0.5) * (spec.kind === 'shard' ? 0.28 : 0.12);

  const noiseOffsetX = rng() * 37.0;
  const noiseOffsetY = rng() * 37.0;
  const noiseOffsetZ = rng() * 37.0;

  // Base non-indexed polyhedron so shared corners move identically while faces stay crisp
  const baseGeo: THREE.BufferGeometry =
    spec.kind === 'satellite'
      ? new THREE.DodecahedronGeometry(1.0, 1)
      : new THREE.IcosahedronGeometry(1.0, 2);

  const posAttr = baseGeo.getAttribute('position') as THREE.BufferAttribute;
  const vertCount = posAttr.count;

  // Store normalized sculpted coordinates (before final rock scale) for vein shader & moss masking
  const normPositions = new Float32Array(vertCount * 3);
  const sculptedPositions = new Float32Array(vertCount * 3);

  const sx = spec.scale[0];
  const sy = spec.scale[1];
  const sz = spec.scale[2];

  // Pure deterministic sculpt function of initial vertex direction -> 100% watertight
  for (let i = 0; i < vertCount; i++) {
    const rawX = posAttr.getX(i);
    const rawY = posAttr.getY(i);
    const rawZ = posAttr.getZ(i);
    const len = Math.hypot(rawX, rawY, rawZ) || 1.0;

    // Quantize tiny floating-point jitter so shared polyhedron corners match bit-for-bit
    const dx = Math.round((rawX / len) * 1e5) / 1e5;
    const dy = Math.round((rawY / len) * 1e5) / 1e5;
    const dz = Math.round((rawZ / len) * 1e5) / 1e5;

    let px = dx * aspectX;
    let py = dy;
    let pz = dz * aspectZ;

    // Columnar angular basalt faceting around azimuth
    const theta = Math.atan2(dz, dx);
    const horizLen = Math.hypot(dx, dz);
    const colMod = 1.0 + 0.11 * Math.cos(colSides * theta + colPhase);
    px *= colMod;
    pz *= colMod;

    // Geological ridged rock crag relief (sharper than smooth fbm)
    const ridge = ridged3D(
      dx * 2.1 + noiseOffsetX,
      dy * 2.4 + noiseOffsetY,
      dz * 2.1 + noiseOffsetZ
    );
    const strata = Math.sin(dy * 16.0 + noiseOffsetY * 0.4);
    const strataStep = Math.sign(strata) * Math.pow(Math.abs(strata), 0.55) * 0.045;

    if (spec.kind === 'slab') {
      // Stratified flat & two-tier stepped top plateau
      if (py > 0.06) {
        const topBlend = smoothstep(0.06, 0.45, py);
        const targetPlateau = 0.52;
        const proj = px * terraceDirX + pz * terraceDirZ;
        const stepShelf = smoothstep(terraceOffset - 0.05, terraceOffset + 0.05, proj);
        const steppedTop = targetPlateau - stepShelf * terraceDrop;
        py = THREE.MathUtils.lerp(py, steppedTop + (py - 0.45) * 0.08, topBlend * 0.9);
      }

      // Crisp horizontal strata ledges along flanks
      const flankWeight = 1.0 - smoothstep(0.35, 0.72, Math.abs(dy));
      const flankOut = 1.0 + strataStep * flankWeight + (ridge - 0.48) * 0.24;
      px *= flankOut;
      pz *= flankOut;

      // Jagged, tapering, sheared craggy root underside
      if (dy < 0.08) {
        const underT = 1.0 - smoothstep(-0.95, 0.08, dy);
        const taper = THREE.MathUtils.lerp(1.0, 0.34, Math.pow(underT, 0.88));
        px *= taper;
        pz *= taper;

        let fangPull = 0.0;
        const dirH = horizLen > 1e-4 ? 1.0 / horizLen : 0.0;
        const ux = dx * dirH;
        const uz = dz * dirH;
        for (let k = 0; k < spurs.length; k++) {
          const sp = spurs[k];
          const align = Math.max(0.0, ux * sp.dx + uz * sp.dz);
          fangPull += Math.pow(align, sp.sharpness) * sp.depth;
        }
        // Central sheared root tooth + asymmetric outer fangs
        const centerRoot = Math.pow(Math.max(0.0, -dy), 2.1) * (0.28 + ridge * 0.34);
        py -= (fangPull * underT * 0.85 + centerRoot);
      }
    } else if (spec.kind === 'shard') {
      // Tall angular monolith splinter with oblique cant & jagged torn base
      py *= 1.18;
      px *= 0.82;
      pz *= 0.82;
      px += py * shearX;
      pz += py * shearZ;

      // Stepped bevel notch on upper side
      const proj = px * terraceDirX + pz * terraceDirZ;
      if (py > 0.15 && proj > terraceOffset) {
        py -= terraceDrop * smoothstep(terraceOffset, terraceOffset + 0.12, proj);
      }

      const crag = 1.0 + (ridge - 0.48) * 0.26 + strataStep * 0.7;
      px *= crag;
      pz *= crag;

      if (dy < 0.0) {
        const underT = 1.0 - smoothstep(-0.98, 0.0, dy);
        const taper = THREE.MathUtils.lerp(1.0, 0.22, Math.pow(underT, 0.92));
        px *= taper;
        pz *= taper;
        py -= Math.pow(underT, 1.5) * (0.18 + ridge * 0.26);
      }
    } else {
      // Crisp angular satellite basalt chip
      px += py * shearX;
      pz += py * shearZ;
      const chip = 1.0 + (ridge - 0.5) * 0.26;
      px *= chip;
      py *= 0.88 + (ridge - 0.5) * 0.16;
      pz *= chip;
    }

    // Apply radial ray-plane geological cleavage clamping: strictly preserves
    // star-shaped outward orientation (zero folded or inverted triangles!)
    for (let c = 0; c < planes.length; c++) {
      const pl = planes[c];
      const d = px * pl.nx + py * pl.ny + pz * pl.nz;
      if (d > pl.dist) {
        const k = 1.0 - (1.0 - pl.dist / d) * 0.93;
        px *= k;
        py *= k;
        pz *= k;
      }
    }

    normPositions[i * 3] = px;
    normPositions[i * 3 + 1] = py;
    normPositions[i * 3 + 2] = pz;

    sculptedPositions[i * 3] = px * sx;
    sculptedPositions[i * 3 + 1] = py * sy;
    sculptedPositions[i * 3 + 2] = pz * sz;
  }

  // Per-triangle normals, triplanar face UVs, rich geological vertex colors,
  // plus underside vein shell extraction and top mossy ledge sampling.
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);

  const veinPosList: number[] = [];
  const veinNormList: number[] = [];
  const veinNormPosList: number[] = [];
  const veinParamList: number[] = [];

  const mossPosList: number[] = [];
  const mossNormList: number[] = [];
  const mossUvList: number[] = [];

  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const faceNormal = new THREE.Vector3();
  const triCentroid = new THREE.Vector3();
  const m0 = new THREE.Vector3();
  const m1 = new THREE.Vector3();
  const m2 = new THREE.Vector3();
  const mNormal = new THREE.Vector3();
  const tempColor = new THREE.Color();

  // Continuous per-vertex velvety moss cushion thickness (strictly pure function of
  // normalized rock position so adjacent triangles weld seamlessly with zero floating edges)
  const computeMossLift = (nx: number, ny: number, nz: number): number => {
    const heightMask = smoothstep(0.18, 0.36, ny);
    if (heightMask <= 0.0) {
      return 0.0;
    }
    const horizDist = Math.hypot(nx, nz);
    const rimMask = 1.0 - smoothstep(0.46, 0.82, horizDist);
    if (rimMask <= 0.0) {
      return 0.0;
    }
    const patchNoise = fbm3D(nx * 2.2 + noiseOffsetX, 1.3, nz * 2.2 + noiseOffsetZ);
    const patchMask = smoothstep(0.28, 0.56, patchNoise);
    return heightMask * rimMask * patchMask * 0.036;
  };

  // Calibrated tonal multipliers (applied over mid-tone rockAlbedo ~0.40..0.72 sRGB)
  const colBasaltDark = new THREE.Color(0x7c8088);
  const colSlateMid = new THREE.Color(0xa89e92);
  const colOchreStrata = new THREE.Color(0xcab08e);
  const colMossDeep = new THREE.Color(0x66b45f);
  const colMossSunlit = new THREE.Color(0x98d672);
  const colUnderWarm = new THREE.Color(0xb08656);

  const uvScale = spec.kind === 'slab' ? 1.15 : spec.kind === 'shard' ? 1.35 : 1.85;
  const uvOffU = rng() * 4.0;
  const uvOffV = rng() * 4.0;
  const veinPhase = rng() * Math.PI * 2.0;

  // Track lowest jagged points for protruding underside mineral crystal slivers on slabs
  const lowestCandidates: Array<{ pos: THREE.Vector3; y: number }> = [];

  for (let i = 0; i < vertCount; i += 3) {
    const i0 = i * 3;
    const i1 = (i + 1) * 3;
    const i2 = (i + 2) * 3;

    v0.set(sculptedPositions[i0], sculptedPositions[i0 + 1], sculptedPositions[i0 + 2]);
    v1.set(sculptedPositions[i1], sculptedPositions[i1 + 1], sculptedPositions[i1 + 2]);
    v2.set(sculptedPositions[i2], sculptedPositions[i2 + 1], sculptedPositions[i2 + 2]);

    e1.subVectors(v1, v0);
    e2.subVectors(v2, v0);
    faceNormal.crossVectors(e1, e2);
    const nLen = faceNormal.length();
    if (nLen > 1e-7) {
      faceNormal.divideScalar(nLen);
    } else {
      faceNormal.set(0, 1, 0);
    }

    // Strict outward-winding guard: if any face flipped inward, swap v1/v2 & negate normal
    triCentroid.copy(v0).add(v1).add(v2).multiplyScalar(1.0 / 3.0);
    if (faceNormal.dot(triCentroid) < 0.0) {
      const tx = sculptedPositions[i1];
      const ty = sculptedPositions[i1 + 1];
      const tz = sculptedPositions[i1 + 2];
      sculptedPositions[i1] = sculptedPositions[i2];
      sculptedPositions[i1 + 1] = sculptedPositions[i2 + 1];
      sculptedPositions[i1 + 2] = sculptedPositions[i2 + 2];
      sculptedPositions[i2] = tx;
      sculptedPositions[i2 + 1] = ty;
      sculptedPositions[i2 + 2] = tz;

      const nxTmp = normPositions[i1];
      const nyTmp = normPositions[i1 + 1];
      const nzTmp = normPositions[i1 + 2];
      normPositions[i1] = normPositions[i2];
      normPositions[i1 + 1] = normPositions[i2 + 1];
      normPositions[i1 + 2] = normPositions[i2 + 2];
      normPositions[i2] = nxTmp;
      normPositions[i2 + 1] = nyTmp;
      normPositions[i2 + 2] = nzTmp;

      v1.set(sculptedPositions[i1], sculptedPositions[i1 + 1], sculptedPositions[i1 + 2]);
      v2.set(sculptedPositions[i2], sculptedPositions[i2 + 1], sculptedPositions[i2 + 2]);
      faceNormal.negate();
    }

    const fnx = faceNormal.x;
    const fny = faceNormal.y;
    const fnz = faceNormal.z;

    const absX = Math.abs(fnx);
    const absY = Math.abs(fny);
    const absZ = Math.abs(fnz);

    // Dominant-axis triplanar UV projection per facet (zero stretching, zero seams)
    const triVerts = [v0, v1, v2];
    let avgNormY = 0.0;

    for (let k = 0; k < 3; k++) {
      const vi = i + k;
      const vp = triVerts[k];
      const nIdx = vi * 3;

      normals[nIdx] = fnx;
      normals[nIdx + 1] = fny;
      normals[nIdx + 2] = fnz;

      let u: number;
      let v: number;
      if (absY >= absX && absY >= absZ) {
        u = vp.x * uvScale + uvOffU;
        v = vp.z * uvScale + uvOffV;
      } else if (absX >= absZ) {
        u = vp.z * uvScale + uvOffU;
        v = vp.y * uvScale + uvOffV;
      } else {
        u = vp.x * uvScale + uvOffU;
        v = vp.y * uvScale + uvOffV;
      }
      uvs[vi * 2] = u;
      uvs[vi * 2 + 1] = v;

      const nx = normPositions[nIdx];
      const ny = normPositions[nIdx + 1];
      const nz = normPositions[nIdx + 2];
      avgNormY += ny;

      // Stratified mineral colour + crevice AO + mossy upward-facing caps
      const radialLen = Math.hypot(nx, ny, nz);
      const ao = THREE.MathUtils.clamp(0.68 + (radialLen - 0.52) * 0.65, 0.56, 1.05);

      const bandWave = 0.5 + 0.5 * Math.sin(ny * 13.5 + noiseOffsetY * 0.7 + nx * 1.4);
      const strataMask = smoothstep(0.62, 0.92, bandWave);
      const stoneBlend = fbm3D(nx * 2.4 + noiseOffsetX, ny * 3.1, nz * 2.4 + noiseOffsetZ);

      tempColor.copy(colBasaltDark).lerp(colSlateMid, smoothstep(0.25, 0.78, stoneBlend));
      tempColor.lerp(colOchreStrata, strataMask * 0.34);

      // Subtle warm tectonic under-bounce on sheared underside faces of veined rocks
      if (spec.veinStrength > 0.1 && ny < 0.05) {
        const underWarmth =
          (1.0 - smoothstep(-0.75, 0.05, ny)) * (1.0 - smoothstep(-0.45, 0.35, fny));
        tempColor.lerp(colUnderWarm, underWarmth * 0.24 * spec.veinStrength);
      }

      // Lush subtle mossy caps on upward-facing stratified tops
      if (spec.mossAmount > 0.05 && fny > 0.5) {
        const slopeMask = smoothstep(0.52, 0.84, fny);
        const heightMask = smoothstep(-0.04, 0.22, ny);
        const patchNoise = fbm3D(
          nx * 3.2 + noiseOffsetZ,
          ny * 2.0 + 4.1,
          nz * 3.2 + noiseOffsetX
        );
        const mossFactor = THREE.MathUtils.clamp(
          slopeMask * heightMask * (0.48 + 0.62 * patchNoise) * spec.mossAmount,
          0.0,
          0.86
        );
        const mossTone = smoothstep(0.35, 0.78, patchNoise);
        const mr = THREE.MathUtils.lerp(colMossDeep.r, colMossSunlit.r, mossTone);
        const mg = THREE.MathUtils.lerp(colMossDeep.g, colMossSunlit.g, mossTone);
        const mb = THREE.MathUtils.lerp(colMossDeep.b, colMossSunlit.b, mossTone);
        tempColor.r = THREE.MathUtils.lerp(tempColor.r, mr, mossFactor);
        tempColor.g = THREE.MathUtils.lerp(tempColor.g, mg, mossFactor);
        tempColor.b = THREE.MathUtils.lerp(tempColor.b, mb, mossFactor);
      }

      tempColor.multiplyScalar(ao);
      colors[nIdx] = tempColor.r;
      colors[nIdx + 1] = tempColor.g;
      colors[nIdx + 2] = tempColor.b;
    }

    avgNormY /= 3.0;

    // Extract conforming underside & lower-sheared-flank triangles for glowing mineral veins
    if (spec.veinStrength > 0.1 && avgNormY < 0.22 && fny < 0.48) {
      const shellOffset = 0.0055;
      for (let k = 0; k < 3; k++) {
        const vi = i + k;
        const nIdx = vi * 3;
        const vp = triVerts[k];
        veinPosList.push(
          vp.x + fnx * shellOffset,
          vp.y + fny * shellOffset,
          vp.z + fnz * shellOffset
        );
        veinNormList.push(fnx, fny, fnz);
        veinNormPosList.push(
          normPositions[nIdx],
          normPositions[nIdx + 1],
          normPositions[nIdx + 2]
        );
        veinParamList.push(
          spec.seed * 0.017,
          spec.veinStrength,
          veinPhase,
          spec.emeraldBias
        );
      }
    }

    // Extract continuous welded velvety moss-cap relief cushion on flat top plateaus of hero slabs
    if (spec.kind === 'slab' && fny > 0.65) {
      const lift0 = computeMossLift(
        normPositions[i0],
        normPositions[i0 + 1],
        normPositions[i0 + 2]
      );
      const lift1 = computeMossLift(
        normPositions[i1],
        normPositions[i1 + 1],
        normPositions[i1 + 2]
      );
      const lift2 = computeMossLift(
        normPositions[i2],
        normPositions[i2 + 1],
        normPositions[i2 + 2]
      );
      if (lift0 > 0.0005 || lift1 > 0.0005 || lift2 > 0.0005) {
        m0.set(v0.x, v0.y + lift0, v0.z);
        m1.set(v1.x, v1.y + lift1, v1.z);
        m2.set(v2.x, v2.y + lift2, v2.z);

        e1.subVectors(m1, m0);
        e2.subVectors(m2, m0);
        mNormal.crossVectors(e1, e2);
        const mLen = mNormal.length();
        if (mLen > 1e-7) {
          mNormal.divideScalar(mLen);
        } else {
          mNormal.copy(faceNormal);
        }
        if (mNormal.y < 0.0) {
          mNormal.negate();
        }

        mossPosList.push(m0.x, m0.y, m0.z, m1.x, m1.y, m1.z, m2.x, m2.y, m2.z);
        mossNormList.push(
          mNormal.x,
          mNormal.y,
          mNormal.z,
          mNormal.x,
          mNormal.y,
          mNormal.z,
          mNormal.x,
          mNormal.y,
          mNormal.z
        );
        mossUvList.push(
          m0.x * 2.6 + uvOffU,
          m0.z * 2.6 + uvOffV,
          m1.x * 2.6 + uvOffU,
          m1.z * 2.6 + uvOffV,
          m2.x * 2.6 + uvOffU,
          m2.z * 2.6 + uvOffV
        );
      }
    }

    // Track lowest craggy underside points for embedded crystal ore slivers on hero slabs
    if (spec.kind === 'slab' && avgNormY < -0.45 && fny < -0.15) {
      const cx = (v0.x + v1.x + v2.x) / 3.0;
      const cy = (v0.y + v1.y + v2.y) / 3.0;
      const cz = (v0.z + v1.z + v2.z) / 3.0;
      lowestCandidates.push({ pos: new THREE.Vector3(cx, cy, cz), y: cy });
    }
  }

  // Assemble main sculpted rock BufferGeometry
  const rockGeometry = new THREE.BufferGeometry();
  rockGeometry.setAttribute('position', new THREE.BufferAttribute(sculptedPositions, 3));
  rockGeometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  rockGeometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  rockGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  rockGeometry.computeBoundingSphere();

  baseGeo.dispose();

  // Assemble conforming underside glowing mineral vein BufferGeometry
  let veinGeometry: THREE.BufferGeometry | null = null;
  if (veinPosList.length > 0) {
    veinGeometry = new THREE.BufferGeometry();
    veinGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(veinPosList), 3)
    );
    veinGeometry.setAttribute(
      'normal',
      new THREE.BufferAttribute(new Float32Array(veinNormList), 3)
    );
    veinGeometry.setAttribute(
      'aNormPos',
      new THREE.BufferAttribute(new Float32Array(veinNormPosList), 3)
    );
    veinGeometry.setAttribute(
      'aVeinParams',
      new THREE.BufferAttribute(new Float32Array(veinParamList), 4)
    );
    veinGeometry.computeBoundingSphere();
  }

  // Assemble subtle sculpted mossy cap cushion BufferGeometry for hero slabs
  let mossGeometry: THREE.BufferGeometry | null = null;
  if (mossPosList.length > 0) {
    mossGeometry = new THREE.BufferGeometry();
    mossGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(mossPosList), 3)
    );
    mossGeometry.setAttribute(
      'normal',
      new THREE.BufferAttribute(new Float32Array(mossNormList), 3)
    );
    mossGeometry.setAttribute(
      'uv',
      new THREE.BufferAttribute(new Float32Array(mossUvList), 2)
    );
    mossGeometry.computeBoundingSphere();
  }

  // Select up to 3 well-spaced lowest underside points on hero slabs for glowing mineral slivers
  const fangTips: THREE.Vector3[] = [];
  if (lowestCandidates.length > 0) {
    lowestCandidates.sort((a, b) => a.y - b.y);
    for (let i = 0; i < lowestCandidates.length && fangTips.length < 3; i++) {
      const cand = lowestCandidates[i].pos;
      let wellSpaced = true;
      for (let j = 0; j < fangTips.length; j++) {
        if (cand.distanceTo(fangTips[j]) < 0.17) {
          wellSpaced = false;
          break;
        }
      }
      if (wellSpaced) {
        fangTips.push(cand);
      }
    }
  }

  return { rockGeometry, veinGeometry, mossGeometry, fangTips };
}

/**
 * Crisp 6-sided terminated mineral crystal sliver geometry embedded in torn slab undersides.
 */
function createMineralSliverGeometry(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.004, 0.032, 0.13, 6, 1, false);
  // Shift so origin sits near base, pointing downward along -Y
  geo.translate(0, -0.055, 0);
  const nonIndexed = geo.toNonIndexed();
  geo.dispose();
  nonIndexed.computeVertexNormals();
  return nonIndexed;
}

// --- Glowing Underside Tectonic Mineral Vein Shader (Strict GLSL ES 1.00) ---

const VEIN_VERTEX_SHADER = /* glsl */ `
attribute vec3 aNormPos;
attribute vec4 aVeinParams;

varying vec3 vNormPos;
varying vec3 vLocalNormal;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec4 vVeinParams;

void main() {
  vNormPos = aNormPos;
  vLocalNormal = normalize(normal);
  vWorldNormal = normalize((modelMatrix * vec4(normal, 0.0)).xyz);
  vVeinParams = aVeinParams;

  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const VEIN_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform vec3 uPointerWorld;
uniform float uPointerActive;

varying vec3 vNormPos;
varying vec3 vLocalNormal;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec4 vVeinParams;

void main() {
  float seed = vVeinParams.x;
  float strength = vVeinParams.y;
  float phase = vVeinParams.z;
  float emeraldBias = vVeinParams.w;

  // Domain-warped 3D fracture space in rock-normalized coordinates
  vec3 seedVec = vec3(seed * 11.37, seed * 7.19, seed * 17.83);
  vec3 p = vNormPos * 2.35 + seedVec;
  float warp = fbm3(p * 1.15) * 0.42;

  // Dual-projection Voronoi cell borders for razor-sharp torn tectonic fissure networks
  vec2 vorA = voronoi2(p.xz * 1.55 + vec2(warp, -warp * 0.75));
  float edgeA = vorA.y - vorA.x;

  vec2 vorB = voronoi2(
    vec2(p.x + p.z * 0.65, p.y * 1.35) * 1.45 + vec2(-warp * 0.6, warp)
  );
  float edgeB = vorB.y - vorB.x;

  float crackDist = min(edgeA, edgeB * 1.12);

  // Blazing hairline fissure core + soft fracture bloom halo
  float primaryVein = 1.0 - smoothstep(0.012, 0.088, crackDist);
  float veinHalo = (1.0 - smoothstep(0.04, 0.22, crackDist)) * 0.34;

  // Secondary branching ridged multifractal mineral capillaries
  float ridge = ridgedFbm3(p * 1.65 + vec3(0.0, uTime * 0.05, 0.0));
  float secondaryVein = smoothstep(0.62, 0.90, ridge) * 0.68;

  // Confine cleanly to jagged undersides & torn lower flanks (strictly 0 on mossy tops)
  float bottomMask = 1.0 - smoothstep(-0.32, 0.20, vNormPos.y);
  float flankMask = 1.0 - smoothstep(-0.42, 0.42, vLocalNormal.y);
  float zoneMask = clamp(bottomMask * (0.55 + 0.65 * flankMask), 0.0, 1.0);
  zoneMask *= 1.0 - smoothstep(0.32, 0.50, vLocalNormal.y);

  // Deep torn-root thermal mineral glow at the lowest sheared rock tips
  float tipDepth = clamp(-vNormPos.y - 0.18, 0.0, 1.0);
  float coreEmber = tipDepth * tipDepth * 0.34;

  float veinPattern = clamp(primaryVein + veinHalo + secondaryVein, 0.0, 1.35);
  float mask = (veinPattern * 0.92 + coreEmber) * zoneMask;
  if (mask < 0.004) {
    discard;
  }

  // Intertwined Amber-Gold core fissures & Bioluminescent Emerald mineral branches
  float mineralField = fbm3(p * 1.05 + vec3(3.1, -2.4, 5.7)) + (emeraldBias - 0.5) * 0.55;
  float mineralMix = smoothstep(-0.32, 0.45, mineralField);

  vec3 amberDeep = vec3(1.18, 0.52, 0.06);
  vec3 amberHot = vec3(2.25, 1.38, 0.32);
  vec3 emeraldDeep = vec3(0.06, 0.85, 0.48);
  vec3 emeraldHot = vec3(0.28, 1.98, 1.06);

  float hotCore = clamp(primaryVein * 0.85 + secondaryVein * 0.35, 0.0, 1.0);
  vec3 amberCol = mix(amberDeep, amberHot, hotCore);
  vec3 emeraldCol = mix(emeraldDeep, emeraldHot, hotCore);
  vec3 baseColor = mix(amberCol, emeraldCol, mineralMix * (1.0 - primaryVein * 0.42));

  // Subtle grazing Fresnel mineral luster
  vec3 toCam = cameraPosition - vWorldPos;
  vec3 viewDir = toCam / max(length(toCam), 0.0001);
  vec3 wNorm = vWorldNormal / max(length(vWorldNormal), 0.0001);
  float fres = fresnelSchlick(abs(dot(wNorm, viewDir)), 0.08);

  // Slow geological harmonic wave + surge & 3D pointer proximity flare
  float wave = 0.78 + 0.22 * sin(uTime * 1.55 + phase + vNormPos.x * 2.8 - vNormPos.y * 3.4);
  float ptrDist = length(vWorldPos - uPointerWorld);
  float ptrBoost = uPointerActive * (1.0 - smoothstep(0.9, 4.4, ptrDist));

  float energy = (0.58 + 0.42 * uIntensity) * (1.0 + uSurge * 1.05 + ptrBoost * 0.80) * wave * strength;
  vec3 finalColor = baseColor * mask * energy * (1.0 + fres * 0.35);

  gl_FragColor = vec4(min(finalColor, vec3(2.4)), 1.0);
}
`;

export function createEarthFloatingRocks(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'earth-floating-rocks';

  const ownedGeometries: THREE.BufferGeometry[] = [];
  const ownedMaterials: THREE.Material[] = [];

  // Shared PBR volcanic basalt material with rockAlbedo/rockBump/rockRoughness + vertex colors
  const rockMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: ctx.textures.rockAlbedo,
    bumpMap: ctx.textures.rockBump,
    bumpScale: 0.045,
    roughnessMap: ctx.textures.rockRoughness,
    roughness: 0.88,
    metalness: 0.08,
    vertexColors: true,
    flatShading: true,
  });
  ownedMaterials.push(rockMaterial);

  // Shared subtle velvety moss cap material for top plateau relief cushions on hero slabs
  const mossCapMaterial = new THREE.MeshStandardMaterial({
    color: 0x35693a,
    bumpMap: ctx.textures.rockBump,
    bumpScale: 0.032,
    roughness: 0.94,
    metalness: 0.02,
    flatShading: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  ownedMaterials.push(mossCapMaterial);

  // Shared glowing tectonic mineral vein shader material (1 shader compile for all slabs/shards)
  const veinUniforms = {
    uTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uPointerWorld: { value: new THREE.Vector3(0, -100, 0) },
    uPointerActive: { value: 0.0 },
  };
  const veinMaterial = new THREE.ShaderMaterial({
    vertexShader: VEIN_VERTEX_SHADER,
    fragmentShader: VEIN_FRAGMENT_SHADER,
    uniforms: veinUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  ownedMaterials.push(veinMaterial);

  // Shared luminous crystal ore sliver materials embedded in torn hero slab undersides
  const amberCrystalMaterial = new THREE.MeshStandardMaterial({
    color: 0xd98a22,
    emissive: new THREE.Color(0xffb636),
    emissiveIntensity: 1.35,
    roughness: 0.24,
    metalness: 0.18,
    flatShading: true,
  });
  const emeraldCrystalMaterial = new THREE.MeshStandardMaterial({
    color: 0x168f5d,
    emissive: new THREE.Color(0x24e58a),
    emissiveIntensity: 1.3,
    roughness: 0.22,
    metalness: 0.16,
    flatShading: true,
  });
  ownedMaterials.push(amberCrystalMaterial, emeraldCrystalMaterial);

  const sliverGeo = createMineralSliverGeometry();
  ownedGeometries.push(sliverGeo);

  const rocks: FloatingRockRuntime[] = [];

  for (let i = 0; i < ROCK_BLUEPRINTS.length; i++) {
    const spec = ROCK_BLUEPRINTS[i];
    const sculpted = buildSculptedRock(spec);
    ownedGeometries.push(sculpted.rockGeometry);

    const pivot = new THREE.Group();
    pivot.name = `earth-rock-${spec.id}`;

    const rockMesh = new THREE.Mesh(sculpted.rockGeometry, rockMaterial);
    rockMesh.name = `earth-rock-body-${spec.id}`;
    rockMesh.castShadow = true;
    rockMesh.receiveShadow = true;
    rockMesh.renderOrder = 0;
    pivot.add(rockMesh);

    if (sculpted.veinGeometry) {
      ownedGeometries.push(sculpted.veinGeometry);
      const veinMesh = new THREE.Mesh(sculpted.veinGeometry, veinMaterial);
      veinMesh.name = `earth-rock-veins-${spec.id}`;
      veinMesh.castShadow = false;
      veinMesh.receiveShadow = false;
      veinMesh.renderOrder = 1;
      rockMesh.add(veinMesh);
    }

    if (sculpted.mossGeometry) {
      ownedGeometries.push(sculpted.mossGeometry);
      const mossMesh = new THREE.Mesh(sculpted.mossGeometry, mossCapMaterial);
      mossMesh.name = `earth-rock-moss-${spec.id}`;
      mossMesh.castShadow = true;
      mossMesh.receiveShadow = true;
      mossMesh.renderOrder = 0;
      rockMesh.add(mossMesh);
    }

    let crystalCluster: THREE.Group | null = null;
    if (sculpted.fangTips.length > 0) {
      crystalCluster = new THREE.Group();
      crystalCluster.name = `earth-rock-ore-${spec.id}`;
      const sliverRng = mulberry32(spec.seed * 3571 + 29);

      for (let j = 0; j < sculpted.fangTips.length; j++) {
        const tip = sculpted.fangTips[j];
        const useEmerald = (i + j) % 2 === 1;
        const sliver = new THREE.Mesh(
          sliverGeo,
          useEmerald ? emeraldCrystalMaterial : amberCrystalMaterial
        );
        sliver.position.copy(tip);
        sliver.position.y += 0.022;
        sliver.rotation.set(
          (sliverRng() - 0.5) * 0.65,
          sliverRng() * Math.PI * 2.0,
          (sliverRng() - 0.5) * 0.65
        );
        const sScale = 0.72 + sliverRng() * 0.58;
        sliver.scale.set(sScale * 0.9, sScale * 1.15, sScale * 0.9);
        sliver.castShadow = false;
        sliver.receiveShadow = false;
        sliver.renderOrder = 1;
        crystalCluster.add(sliver);
      }

      rockMesh.add(crystalCluster);
    }

    // Place at initial t = 0 coordinates immediately so frame 0 renders accurately
    const initX = Math.cos(spec.initialAngle) * spec.baseRadius;
    const initZ = Math.sin(spec.initialAngle) * spec.baseRadius;
    pivot.position.set(initX, spec.baseY, initZ);
    rockMesh.rotation.set(spec.baseTilt[0], spec.initialAngle * 0.5, spec.baseTilt[1]);

    group.add(pivot);

    rocks.push({
      spec,
      pivot,
      rockMesh,
      crystalCluster,
      orbitAngle: spec.initialAngle,
      precessionAngle: spec.bobPhase,
      yawAngle: spec.initialAngle * 0.5,
      tumbleX: spec.baseTilt[0],
      tumbleY: spec.initialAngle * 0.5,
      tumbleZ: spec.baseTilt[1],
      smoothProx: 0.0,
    });
  }

  // Pre-allocated scratch objects -> ZERO per-frame allocations
  const scratchInvMatrix = new THREE.Matrix4();
  const scratchPointerLocal = new THREE.Vector3();

  let currentQuality: QualityTier = ctx.quality;
  let smoothSurge = 0.0;
  let smoothIntensity = 1.0;
  let smoothGlobalPointer = 0.0;
  let disposed = false;

  function applyQuality(quality: QualityTier): void {
    currentQuality = quality;
    const showOreSlivers = quality !== 'balanced';
    for (let i = 0; i < rocks.length; i++) {
      const rock = rocks[i];
      if (rock.crystalCluster) {
        rock.crystalCluster.visible = showOreSlivers;
      }
    }
    rockMaterial.bumpScale = quality === 'ultra' ? 0.052 : quality === 'high' ? 0.045 : 0.036;
  }

  applyQuality(ctx.quality);

  function setQuality(quality: QualityTier): void {
    if (disposed || quality === currentQuality) {
      return;
    }
    applyQuality(quality);
  }

  function update(state: ElementUpdateState): void {
    if (disposed) {
      return;
    }
    if (state.quality !== currentQuality) {
      applyQuality(state.quality);
    }

    const dt = Math.min(Math.max(state.dt, 0.0), 0.1);
    const t = state.time;

    // Weighty geological exponential damping so stone moves with authentic inertia
    const damp = 1.0 - Math.exp(-dt * 3.4);
    const targetSurge = THREE.MathUtils.clamp(state.surge, 0.0, 1.5);
    const targetIntensity = THREE.MathUtils.clamp(state.intensity, 0.0, 2.0);
    smoothSurge += (targetSurge - smoothSurge) * damp;
    smoothIntensity += (targetIntensity - smoothIntensity) * damp;

    // Convert world pointer position into Earth-local space without allocations
    let pointerActiveStrength = 0.0;
    let earthPointerProx = 0.0;

    if (state.pointer.active && state.pointer.strength > 0.001) {
      group.updateWorldMatrix(true, false);
      scratchInvMatrix.copy(group.matrixWorld).invert();
      scratchPointerLocal.copy(state.pointer.worldPos).applyMatrix4(scratchInvMatrix);

      const dxCenter = scratchPointerLocal.x;
      const dyCenter = scratchPointerLocal.y - 3.2;
      const dzCenter = scratchPointerLocal.z;
      const distToEarth = Math.hypot(dxCenter, dyCenter, dzCenter);

      const radialFalloff = 1.0 - smoothstep(1.2, 6.2, distToEarth);
      const focusBonus = state.pointer.nearestElement === 'earth' ? 1.15 : 0.85;
      pointerActiveStrength = THREE.MathUtils.clamp(
        state.pointer.strength * focusBonus,
        0.0,
        1.25
      );
      earthPointerProx = THREE.MathUtils.clamp(
        radialFalloff * pointerActiveStrength,
        0.0,
        1.0
      );
    }

    smoothGlobalPointer += (earthPointerProx - smoothGlobalPointer) * damp;

    // Update shared underside mineral vein shader uniforms
    veinUniforms.uTime.value = t;
    veinUniforms.uIntensity.value = smoothIntensity;
    veinUniforms.uSurge.value = smoothSurge;
    veinUniforms.uPointerWorld.value.copy(state.pointer.worldPos);
    veinUniforms.uPointerActive.value = pointerActiveStrength;

    // Pulse embedded underside crystal ore sliver emissive radiance
    const crystalPulse = 0.85 + 0.15 * Math.sin(t * 2.1);
    const crystalBoost =
      (0.7 + 0.35 * smoothIntensity) *
      (1.0 + smoothSurge * 1.1 + smoothGlobalPointer * 0.65) *
      crystalPulse;
    amberCrystalMaterial.emissiveIntensity = 1.25 * crystalBoost;
    emeraldCrystalMaterial.emissiveIntensity = 1.2 * crystalBoost;

    // Orbital speed multiplier integrated via dt -> silky jump-free acceleration
    const speedMult =
      (0.62 + 0.38 * smoothIntensity) *
      (1.0 + smoothSurge * 0.58 + smoothGlobalPointer * 0.24);
    const rumbleStrength = Math.max(0.0, smoothSurge - 0.18) * 0.01;

    for (let i = 0; i < rocks.length; i++) {
      const rock = rocks[i];
      const spec = rock.spec;

      // Smooth orbital precession & inclined nodal advance
      rock.orbitAngle += spec.orbitSpeed * speedMult * dt;
      rock.precessionAngle += spec.precessionSpeed * (0.8 + 0.4 * smoothSurge) * dt;

      const libration =
        Math.sin(t * spec.librationFreq + spec.bobPhase) * spec.librationAmp;
      const theta = rock.orbitAngle + libration;

      // Per-rock pointer proximity excitation (zero allocations)
      let localTargetProx = smoothGlobalPointer * 0.72;
      if (pointerActiveStrength > 0.001) {
        const rx = rock.pivot.position.x - scratchPointerLocal.x;
        const ry = rock.pivot.position.y - scratchPointerLocal.y;
        const rz = rock.pivot.position.z - scratchPointerLocal.z;
        const distSq = rx * rx + ry * ry + rz * rz;
        if (distSq < 12.25) {
          const nearBoost =
            (1.0 - smoothstep(0.6, 3.5, Math.sqrt(distSq))) * pointerActiveStrength;
          localTargetProx = Math.min(1.0, Math.max(localTargetProx, nearBoost));
        }
      }
      rock.smoothProx += (localTargetProx - rock.smoothProx) * damp;

      // Outward orbital expansion during surge or pointer proximity (strictly r in 1.85..3.35)
      const radialExpand =
        (smoothSurge * 0.19 + rock.smoothProx * 0.13) * spec.expandWeight;
      const radius = THREE.MathUtils.clamp(
        spec.baseRadius + radialExpand,
        1.85,
        3.35
      );

      // Compound dual-harmonic vertical levitation + precessing orbital inclination + lift
      const bob =
        Math.sin(t * spec.bobFreq + spec.bobPhase) * spec.bobAmp +
        Math.sin(t * spec.bobFreq * 0.47 + spec.bobPhase * 1.73) * (spec.bobAmp * 0.3);
      const inclinationY =
        Math.sin(theta - rock.precessionAngle) * spec.inclinationAmp;
      const lift = (smoothSurge * 0.27 + rock.smoothProx * 0.19) * spec.liftWeight;
      const posY = THREE.MathUtils.clamp(
        spec.baseY + bob + inclinationY + lift,
        1.82,
        5.38
      );

      // Subtle tectonic resonance tremor during intense surge
      let tremX = 0.0;
      let tremY = 0.0;
      let tremZ = 0.0;
      if (rumbleStrength > 0.0001) {
        const f = t * 23.0 + spec.seed;
        tremX = Math.sin(f) * rumbleStrength;
        tremY = Math.cos(f * 1.37) * rumbleStrength * 0.7;
        tremZ = Math.sin(f * 0.83 + 1.4) * rumbleStrength;
      }

      rock.pivot.position.set(
        Math.cos(theta) * radius + tremX,
        posY + tremY,
        Math.sin(theta) * radius + tremZ
      );

      // Weighty rock attitude & majestic tumbling by archetype
      const rotMult = 0.8 + 0.25 * smoothIntensity + 0.55 * smoothSurge + 0.35 * rock.smoothProx;

      if (spec.kind === 'satellite') {
        // True slow majestic 3-axis tumbling for angular satellite stones
        rock.tumbleX += spec.tumbleSpeed[0] * rotMult * dt;
        rock.tumbleY += spec.tumbleSpeed[1] * rotMult * dt;
        rock.tumbleZ += spec.tumbleSpeed[2] * rotMult * dt;
        rock.rockMesh.rotation.set(rock.tumbleX, rock.tumbleY, rock.tumbleZ);
      } else if (spec.kind === 'slab') {
        // Keep stratified mossy tops gracefully upright & glowing veins underneath
        rock.yawAngle += spec.yawSpeed * rotMult * dt;
        const pitchRock =
          spec.baseTilt[0] +
          Math.sin(t * spec.rockTiltFreq + spec.bobPhase) * spec.rockTiltAmp;
        const rollRock =
          spec.baseTilt[1] +
          Math.cos(t * spec.rockTiltFreq * 0.79 + spec.bobPhase * 1.3) * spec.rockTiltAmp;
        rock.rockMesh.rotation.set(pitchRock, rock.yawAngle, rollRock);
      } else {
        // Canted monolith shards precessing with dignified axial spin & outward lean on surge
        rock.yawAngle += spec.yawSpeed * rotMult * dt;
        const surgeLean = smoothSurge * 0.1 + rock.smoothProx * 0.08;
        const pitchShard =
          spec.baseTilt[0] +
          Math.sin(t * spec.rockTiltFreq + spec.bobPhase) * spec.rockTiltAmp +
          surgeLean;
        const rollShard =
          spec.baseTilt[1] +
          Math.cos(t * spec.rockTiltFreq * 0.83 + spec.bobPhase) * spec.rockTiltAmp;
        rock.rockMesh.rotation.set(pitchShard, rock.yawAngle, rollShard);
      }
    }
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;

    for (let i = 0; i < ownedGeometries.length; i++) {
      ownedGeometries[i].dispose();
    }
    ownedGeometries.length = 0;

    for (let i = 0; i < ownedMaterials.length; i++) {
      ownedMaterials[i].dispose();
    }
    ownedMaterials.length = 0;

    rocks.length = 0;
    group.clear();
  }

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
