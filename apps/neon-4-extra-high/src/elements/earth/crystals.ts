import * as THREE from 'three';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

type CrystalPalette = 0 | 1; // 0 = Emerald / Malachite, 1 = Warm Citrine / Golden Quartz
type DetailTier = 0 | 1 | 2; // 0 = balanced+, 1 = high+, 2 = ultra

interface ClusterSpec {
  readonly angle: number;
  readonly radius: number;
  readonly baseY: number;
  readonly palette: CrystalPalette;
  readonly heroHeight: number;
  readonly heroTilt: number;
  readonly heroRadiusRatio: number;
  readonly flankCount: number;
  readonly drusyCount: number;
  readonly ultraNeedleCount: number;
  readonly phase: number;
  readonly seed: number;
}

interface CleftOutcropSpec {
  readonly angle: number;
  readonly radius: number;
  readonly baseY: number;
  readonly palette: CrystalPalette;
  readonly tilt: number;
  readonly maxHeight: number;
  readonly spireCount: number;
  readonly cleftAmp: number;
  readonly cleftFreq: number;
  readonly phase: number;
  readonly seed: number;
}

interface CrystalSpireInstance {
  readonly tier: DetailTier;
  readonly position: THREE.Vector3;
  readonly quaternion: THREE.Quaternion;
  readonly height: number;
  readonly radius: number;
  readonly rootEmbed: number;
  readonly tipRatio: number;
  readonly shaftTaper: number;
  readonly palette: CrystalPalette;
  readonly clusterCenter: THREE.Vector3;
  readonly clusterPhase: number;
  readonly radialWavePhase: number;
  readonly cleftAmp: number;
  readonly importance: number;
  readonly seed: number;
  readonly tipWorldLocal: THREE.Vector3;
  readonly isCleft: boolean;
}

interface HeartGlowSpec {
  readonly position: THREE.Vector3;
  readonly palette: CrystalPalette;
  readonly size: number;
  readonly phase: number;
  readonly cleftAmp: number;
  readonly intensity: number;
}

interface SparkleSpec {
  readonly tier: DetailTier;
  readonly position: THREE.Vector3;
  readonly axis: THREE.Vector3;
  readonly palette: CrystalPalette;
  readonly size: number;
  readonly phase: number;
  readonly cleftAmp: number;
}

const TWO_PI = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);

function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 8 choreographed multi-spire crystal clusters around the terraced Earth crevices
 * (r = 1.0..2.9, y = 0.5..2.8), strictly alternating Emerald/Malachite & Citrine/Golden Quartz.
 * Inner hero clusters stay within r_tip <= 1.76 (clear of floating boulders at r >= 1.85),
 * while outer terrace clusters stay within y_tip <= 1.65 (clear of boulders at y >= 1.80).
 */
const TERRACE_CLUSTERS: readonly ClusterSpec[] = [
  // 0: Grand Emerald Cathedral Geode — hero focal accent for both Overview & Terra close-up
  {
    angle: 1.52,
    radius: 1.30,
    baseY: 1.20,
    palette: 0,
    heroHeight: 1.54,
    heroTilt: 0.28,
    heroRadiusRatio: 0.145,
    flankCount: 5,
    drusyCount: 6,
    ultraNeedleCount: 5,
    phase: 0.04,
    seed: 1011,
  },
  // 1: Sunlit Citrine Overview Crown — warm golden accent framing right flank of Bonsai (clear of trunk at 0.73 rad)
  {
    angle: 0.34,
    radius: 2.20,
    baseY: 0.85,
    palette: 1,
    heroHeight: 1.04,
    heroTilt: 0.48,
    heroRadiusRatio: 0.165,
    flankCount: 4,
    drusyCount: 5,
    ultraNeedleCount: 4,
    phase: 0.16,
    seed: 2027,
  },
  // 2: Vibrant Emerald Foreground Geode — erupting from front tectonic fissure (2.04 rad) in Terra close-up
  {
    angle: 2.08,
    radius: 2.28,
    baseY: 0.66,
    palette: 0,
    heroHeight: 0.98,
    heroTilt: 0.52,
    heroRadiusRatio: 0.162,
    flankCount: 4,
    drusyCount: 6,
    ultraNeedleCount: 5,
    phase: 0.29,
    seed: 3041,
  },
  // 3: Sovereign Citrine Cathedral Spire — left-hand monolith framing in Terra close-up
  {
    angle: 2.96,
    radius: 1.28,
    baseY: 1.22,
    palette: 1,
    heroHeight: 1.44,
    heroTilt: 0.27,
    heroRadiusRatio: 0.155,
    flankCount: 5,
    drusyCount: 6,
    ultraNeedleCount: 4,
    phase: 0.42,
    seed: 4057,
  },
  // 4: Deep Malachite Western Shelf Fan — erupting from western tectonic fissure (3.86 rad)
  {
    angle: 3.84,
    radius: 2.48,
    baseY: 0.55,
    palette: 0,
    heroHeight: 0.88,
    heroTilt: 0.54,
    heroRadiusRatio: 0.168,
    flankCount: 4,
    drusyCount: 5,
    ultraNeedleCount: 4,
    phase: 0.55,
    seed: 5077,
  },
  // 5: Warm Citrine Rear-Left Buttress Cluster — crowning elevated back rim bluff (-1.78 rad)
  {
    angle: 4.50,
    radius: 1.38,
    baseY: 1.56,
    palette: 1,
    heroHeight: 1.26,
    heroTilt: 0.25,
    heroRadiusRatio: 0.155,
    flankCount: 5,
    drusyCount: 6,
    ultraNeedleCount: 5,
    phase: 0.68,
    seed: 6089,
  },
  // 6: Emerald Crevice Spray — erupting from north-east tectonic fissure (-0.84 rad)
  {
    angle: 5.44,
    radius: 2.38,
    baseY: 0.68,
    palette: 0,
    heroHeight: 0.92,
    heroTilt: 0.50,
    heroRadiusRatio: 0.164,
    flankCount: 4,
    drusyCount: 5,
    ultraNeedleCount: 4,
    phase: 0.81,
    seed: 7103,
  },
  // 7: Radiant Citrine Monolith-Root Geode — eastern inner cliff counterweight
  {
    angle: 5.96,
    radius: 1.36,
    baseY: 1.26,
    palette: 1,
    heroHeight: 1.34,
    heroTilt: 0.27,
    heroRadiusRatio: 0.158,
    flankCount: 4,
    drusyCount: 6,
    ultraNeedleCount: 4,
    phase: 0.93,
    seed: 8117,
  },
];

/**
 * Small jewel-like crystalline outcrops sprouting from the monolith's lower fissures
 * and hovering diagonal tectonic clefts (y ~ 2.55..2.75 and y ~ 4.15..4.34).
 */
const CLEFT_OUTCROPS: readonly CleftOutcropSpec[] = [
  // Basal monolith fissure teeth (grounded on lower anchor base)
  {
    angle: 1.92,
    radius: 0.86,
    baseY: 1.72,
    palette: 0,
    tilt: 0.92,
    maxHeight: 0.42,
    spireCount: 4,
    cleftAmp: 0.0,
    cleftFreq: 1.0,
    phase: 0.11,
    seed: 9101,
  },
  {
    angle: 4.92,
    radius: 0.84,
    baseY: 1.88,
    palette: 1,
    tilt: 0.88,
    maxHeight: 0.40,
    spireCount: 4,
    cleftAmp: 0.0,
    cleftFreq: 1.0,
    phase: 0.57,
    seed: 9133,
  },
  // Lower tectonic cleft outcrops (aligned to diagonal shear1 ≈ 2.46 + 0.27x + 0.14z)
  {
    angle: 1.32,
    radius: 0.68,
    baseY: 2.75,
    palette: 0,
    tilt: 1.02,
    maxHeight: 0.44,
    spireCount: 4,
    cleftAmp: 0.030,
    cleftFreq: 1.0,
    phase: 0.22,
    seed: 9203,
  },
  {
    angle: 2.48,
    radius: 0.66,
    baseY: 2.51,
    palette: 1,
    tilt: 1.06,
    maxHeight: 0.41,
    spireCount: 4,
    cleftAmp: 0.032,
    cleftFreq: 1.0,
    phase: 0.39,
    seed: 9241,
  },
  {
    angle: 3.96,
    radius: 0.64,
    baseY: 2.46,
    palette: 0,
    tilt: 1.04,
    maxHeight: 0.39,
    spireCount: 3,
    cleftAmp: 0.030,
    cleftFreq: 1.0,
    phase: 0.63,
    seed: 9281,
  },
  {
    angle: 5.58,
    radius: 0.67,
    baseY: 2.73,
    palette: 1,
    tilt: 0.98,
    maxHeight: 0.42,
    spireCount: 4,
    cleftAmp: 0.032,
    cleftFreq: 1.0,
    phase: 0.86,
    seed: 9319,
  },
  // Upper tectonic cleft jewel teeth (aligned to diagonal shear2 ≈ 3.78 - 0.26x - 0.11z)
  {
    angle: 1.86,
    radius: 0.50,
    baseY: 4.20,
    palette: 0,
    tilt: 0.96,
    maxHeight: 0.34,
    spireCount: 4,
    cleftAmp: 0.044,
    cleftFreq: 1.0,
    phase: 0.28,
    seed: 9403,
  },
  {
    angle: 3.62,
    radius: 0.48,
    baseY: 4.40,
    palette: 1,
    tilt: 1.00,
    maxHeight: 0.31,
    spireCount: 3,
    cleftAmp: 0.044,
    cleftFreq: 1.0,
    phase: 0.59,
    seed: 9437,
  },
  {
    angle: 5.72,
    radius: 0.50,
    baseY: 4.13,
    palette: 0,
    tilt: 0.94,
    maxHeight: 0.33,
    spireCount: 3,
    cleftAmp: 0.044,
    cleftFreq: 1.0,
    phase: 0.89,
    seed: 9479,
  },
];

function computeSpireQuaternion(
  azimuth: number,
  tilt: number,
  spin: number
): THREE.Quaternion {
  const dir = new THREE.Vector3(
    Math.cos(azimuth) * Math.sin(tilt),
    Math.cos(tilt),
    Math.sin(azimuth) * Math.sin(tilt)
  ).normalize();

  const alignQuat = new THREE.Quaternion().setFromUnitVectors(UP, dir);
  const spinQuat = new THREE.Quaternion().setFromAxisAngle(dir, spin);
  return spinQuat.multiply(alignQuat);
}

function generateCrystalLayout(): {
  spires: CrystalSpireInstance[];
  hearts: HeartGlowSpec[];
  sparkles: SparkleSpec[];
} {
  const spires: CrystalSpireInstance[] = [];
  const hearts: HeartGlowSpec[] = [];
  const sparkles: SparkleSpec[] = [];

  const tmpAxis = new THREE.Vector3();

  // 1. Build the 8 terraced multi-spire crystal clusters
  for (let c = 0; c < TERRACE_CLUSTERS.length; c++) {
    const spec = TERRACE_CLUSTERS[c];
    const rand = createPrng(spec.seed);

    const cx = Math.cos(spec.angle) * spec.radius;
    const cz = Math.sin(spec.angle) * spec.radius;
    const clusterCenter = new THREE.Vector3(cx, spec.baseY, cz);
    const radialWavePhase = spec.radius / 3.0;

    // Geode core glow nested deep inside cluster base
    hearts.push({
      position: new THREE.Vector3(cx, spec.baseY + 0.14, cz),
      palette: spec.palette,
      size: 1.15 + spec.heroHeight * 0.42,
      phase: spec.phase,
      cleftAmp: 0.0,
      intensity: 0.88 + spec.heroHeight * 0.14,
    });

    // Helper to add a spire inside this cluster
    const pushClusterSpire = (
      tier: DetailTier,
      height: number,
      radiusRatio: number,
      azimuth: number,
      tilt: number,
      offsetRadius: number,
      offsetAngle: number,
      yOffset: number,
      importance: number,
      spireSeed: number
    ) => {
      const quat = computeSpireQuaternion(azimuth, tilt, rand() * TWO_PI);
      const pos = new THREE.Vector3(
        cx + Math.cos(offsetAngle) * offsetRadius,
        spec.baseY + yOffset,
        cz + Math.sin(offsetAngle) * offsetRadius
      );
      tmpAxis.copy(UP).applyQuaternion(quat).normalize();
      const tipWorldLocal = pos.clone().addScaledVector(tmpAxis, height);

      spires.push({
        tier,
        position: pos,
        quaternion: quat,
        height,
        radius: height * radiusRatio,
        rootEmbed: 0.22 + Math.min(height * 0.12, 0.16),
        tipRatio: 0.20 + rand() * 0.11,
        shaftTaper: 0.88 + rand() * 0.14,
        palette: spec.palette,
        clusterCenter,
        clusterPhase: spec.phase,
        radialWavePhase,
        cleftAmp: 0.0,
        importance,
        seed: spireSeed,
        tipWorldLocal,
        isCleft: false,
      });

      // Add prismatic resonance sparkles near prominent spire tips
      if (importance >= 0.45) {
        const sparkCount = importance >= 0.9 ? 4 : importance >= 0.65 ? 2 : 1;
        for (let s = 0; s < sparkCount; s++) {
          const sTier: DetailTier = s === 0 ? 0 : s <= 2 ? 1 : 2;
          const along = 0.68 + rand() * 0.40;
          const radialJit = 0.05 + rand() * 0.18;
          const ang = rand() * TWO_PI;
          const sPos = pos
            .clone()
            .addScaledVector(tmpAxis, height * along)
            .add(
              new THREE.Vector3(
                Math.cos(ang) * radialJit,
                (rand() - 0.35) * 0.16,
                Math.sin(ang) * radialJit
              )
            );
          sparkles.push({
            tier: sTier,
            position: sPos,
            axis: tmpAxis.clone(),
            palette: spec.palette,
            size: 0.20 + rand() * 0.24 + (importance >= 0.9 ? 0.10 : 0.0),
            phase: (spec.phase + rand() * 0.85) % 1.0,
            cleftAmp: 0.0,
          });
        }
      }
    };

    // (a) Dominant Hero King Spire (Tier 0)
    pushClusterSpire(
      0,
      spec.heroHeight,
      spec.heroRadiusRatio,
      spec.angle + (rand() - 0.5) * 0.22,
      spec.heroTilt,
      0.03,
      spec.angle,
      0.02,
      1.0,
      spec.seed + 11
    );

    // (b) Secondary Flank Spires fanning organically around the hero (Tier 0)
    for (let f = 0; f < spec.flankCount; f++) {
      const frac = (f + 0.5) / spec.flankCount;
      const fanOffset = (frac - 0.5) * Math.PI * 1.55 + (rand() - 0.5) * 0.32;
      const flankAzimuth = spec.angle + fanOffset;
      const flankHeight = spec.heroHeight * (0.48 + rand() * 0.31);
      // Keep outer-leaning flanks at crisp organic fan angles
      const flankTilt =
        spec.heroTilt + 0.16 + rand() * 0.34 + (Math.abs(fanOffset) > 1.2 ? 0.08 : 0.0);
      const offR = 0.10 + rand() * 0.18;
      const offAng = flankAzimuth + (rand() - 0.5) * 0.45;
      pushClusterSpire(
        0,
        flankHeight,
        spec.heroRadiusRatio * (0.94 + rand() * 0.28),
        flankAzimuth,
        Math.min(flankTilt, 0.98),
        offR,
        offAng,
        -0.02 - rand() * 0.06,
        0.72,
        spec.seed + 100 + f * 17
      );
    }

    // (c) Mid-tier splayed collar crystals (first 2 in Tier 0, remaining in Tier 1)
    for (let d = 0; d < spec.drusyCount; d++) {
      const tier: DetailTier = d < 2 ? 0 : 1;
      const fanAngle = (d / spec.drusyCount) * TWO_PI + spec.angle + (rand() - 0.5) * 0.42;
      const drusyHeight = Math.max(0.32, spec.heroHeight * (0.24 + rand() * 0.22));
      const drusyTilt = 0.52 + rand() * 0.54;
      const offR = 0.16 + rand() * 0.24;
      pushClusterSpire(
        tier,
        drusyHeight,
        spec.heroRadiusRatio * (1.05 + rand() * 0.35),
        fanAngle,
        Math.min(drusyTilt, 1.16),
        offR,
        fanAngle,
        -0.05 - rand() * 0.08,
        0.48,
        spec.seed + 300 + d * 23
      );
    }

    // (d) Fine basal crystalline needles & mineral spurs (Tier 2 - Ultra)
    for (let u = 0; u < spec.ultraNeedleCount; u++) {
      const fanAngle = (u / spec.ultraNeedleCount) * TWO_PI + spec.angle * 1.3 + rand() * 0.5;
      const needleHeight = 0.22 + rand() * 0.24;
      const needleTilt = 0.68 + rand() * 0.52;
      const offR = 0.20 + rand() * 0.26;
      pushClusterSpire(
        2,
        needleHeight,
        0.13 + rand() * 0.06,
        fanAngle,
        Math.min(needleTilt, 1.24),
        offR,
        fanAngle,
        -0.07 - rand() * 0.07,
        0.30,
        spec.seed + 600 + u * 29
      );
    }
  }

  // 2. Build small jewel-like crystalline outcrops inside the monolith clefts & fissures
  for (let o = 0; o < CLEFT_OUTCROPS.length; o++) {
    const spec = CLEFT_OUTCROPS[o];
    const rand = createPrng(spec.seed);

    const cx = Math.cos(spec.angle) * spec.radius;
    const cz = Math.sin(spec.angle) * spec.radius;
    const clusterCenter = new THREE.Vector3(cx, spec.baseY, cz);

    hearts.push({
      position: new THREE.Vector3(cx * 1.04, spec.baseY, cz * 1.04),
      palette: spec.palette,
      size: 0.72 + spec.maxHeight * 0.55,
      phase: spec.phase,
      cleftAmp: spec.cleftAmp,
      intensity: 0.92,
    });

    for (let s = 0; s < spec.spireCount; s++) {
      const tier: DetailTier = s < 2 ? 0 : s === 2 ? 1 : 2;
      const spread = (s - (spec.spireCount - 1) * 0.5) * 0.36 + (rand() - 0.5) * 0.16;
      const az = spec.angle + spread;
      const tilt = spec.tilt + (rand() - 0.5) * 0.28;
      const h = spec.maxHeight * (s === 0 ? 1.0 : 0.54 + rand() * 0.36);
      const quat = computeSpireQuaternion(az, tilt, rand() * TWO_PI);

      // Anchor root slightly inward so crystals visually burst right out of the tectonic crack
      const rootInward = 0.12 + rand() * 0.08;
      const pos = new THREE.Vector3(
        cx - Math.cos(spec.angle) * rootInward + Math.cos(az + 1.57) * spread * 0.14,
        spec.baseY + (rand() - 0.5) * 0.08,
        cz - Math.sin(spec.angle) * rootInward + Math.sin(az + 1.57) * spread * 0.14
      );
      tmpAxis.copy(UP).applyQuaternion(quat).normalize();
      const tipWorldLocal = pos.clone().addScaledVector(tmpAxis, h);

      spires.push({
        tier,
        position: pos,
        quaternion: quat,
        height: h,
        radius: h * (0.17 + rand() * 0.05),
        rootEmbed: 0.14,
        tipRatio: 0.24 + rand() * 0.10,
        shaftTaper: 0.85 + rand() * 0.14,
        palette: spec.palette,
        clusterCenter,
        clusterPhase: spec.phase,
        radialWavePhase: spec.radius / 3.0 + spec.baseY * 0.18,
        cleftAmp: spec.cleftAmp,
        importance: s === 0 ? 0.88 : 0.55,
        seed: spec.seed + s * 31,
        tipWorldLocal,
        isCleft: true,
      });

      if (s < 2) {
        sparkles.push({
          tier: s === 0 ? 0 : 1,
          position: tipWorldLocal.clone().addScaledVector(tmpAxis, 0.04 + rand() * 0.08),
          axis: tmpAxis.clone(),
          palette: spec.palette,
          size: 0.22 + rand() * 0.18,
          phase: (spec.phase + s * 0.37) % 1.0,
          cleftAmp: spec.cleftAmp,
        });
      }
    }
  }

  // Sort spires and sparkles strictly by DetailTier so setDrawRange() scales cleanly!
  spires.sort((a, b) => a.tier - b.tier);
  sparkles.sort((a, b) => a.tier - b.tier);

  return { spires, hearts, sparkles };
}

/**
 * Builds a single merged non-indexed BufferGeometry containing all custom procedural
 * hexagonal terminated crystal prisms.
 *
 * Every crystal has:
 * - Natural asymmetric 6-sided hexagonal prism shaft (strictly coplanar flat quads)
 * - Asymmetric 6-faceted pyramidal termination meeting at an off-center chiseled apex
 * - Closed bottom cap (no open leaks)
 * - Explicitly verified outward flat normals per face (zero inverted faces)
 * - Per-face UV coordinates (`aFacetUv` + `aFaceKind`) enabling razor-sharp bevel
 *   edge highlights with zero diagonal quad seams.
 */
function buildMergedCrystalGeometry(spires: readonly CrystalSpireInstance[]): {
  geometry: THREE.BufferGeometry;
  drawCounts: Record<QualityTier, number>;
} {
  // Each crystal: 6 shaft quads (12 tris) + 6 tip tris + 6 base cap tris = 24 tris = 72 verts
  const VERTS_PER_CRYSTAL = 72;
  const totalVerts = spires.length * VERTS_PER_CRYSTAL;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const aHeight = new Float32Array(totalVerts);
  const aFacetUv = new Float32Array(totalVerts * 2);
  const aFaceKind = new Float32Array(totalVerts);
  const aFacetSeed = new Float32Array(totalVerts);
  const aPalette = new Float32Array(totalVerts);
  const aClusterInfo = new Float32Array(totalVerts * 4);
  const aCrystalAxis = new Float32Array(totalVerts * 3);
  const aClusterCenter = new Float32Array(totalVerts * 3);

  const drawCounts: Record<QualityTier, number> = {
    balanced: 0,
    high: 0,
    ultra: totalVerts,
  };

  let vCursor = 0;

  // Scratch vectors/matrices reused across build loop
  const mat = new THREE.Matrix4();
  const normalMat = new THREE.Matrix3();
  const scaleOne = new THREE.Vector3(1, 1, 1);
  const crystalAxis = new THREE.Vector3();

  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const fNorm = new THREE.Vector3();
  const centroid = new THREE.Vector3();
  const refVec = new THREE.Vector3();
  const worldA = new THREE.Vector3();
  const worldB = new THREE.Vector3();
  const worldC = new THREE.Vector3();
  const worldN = new THREE.Vector3();

  const rootRing: THREE.Vector3[] = Array.from({ length: 6 }, () => new THREE.Vector3());
  const shoulderRing: THREE.Vector3[] = Array.from({ length: 6 }, () => new THREE.Vector3());
  const apex = new THREE.Vector3();
  const baseCenter = new THREE.Vector3();

  const writeTri = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    uvA: [number, number],
    uvB: [number, number],
    uvC: [number, number],
    hA: number,
    hB: number,
    hC: number,
    fUvA: [number, number],
    fUvB: [number, number],
    fUvC: [number, number],
    faceKind: number,
    facetSeed: number,
    interiorRef: THREE.Vector3,
    forceDownwardNormal: boolean,
    spire: CrystalSpireInstance
  ) => {
    e1.subVectors(b, a);
    e2.subVectors(c, a);
    fNorm.crossVectors(e1, e2);

    let swap = false;
    if (forceDownwardNormal) {
      if (fNorm.y > 0) swap = true;
    } else {
      centroid
        .copy(a)
        .add(b)
        .add(c)
        .multiplyScalar(1 / 3);
      refVec.subVectors(centroid, interiorRef);
      if (fNorm.dot(refVec) < 0) swap = true;
    }

    if (swap) {
      fNorm.negate();
    }
    fNorm.normalize();

    const vA = a;
    const vB = swap ? c : b;
    const vC = swap ? b : c;
    const tUvA = uvA;
    const tUvB = swap ? uvC : uvB;
    const tUvC = swap ? uvB : uvC;
    const tHA = hA;
    const tHB = swap ? hC : hB;
    const tHC = swap ? hB : hC;
    const tFUvA = fUvA;
    const tFUvB = swap ? fUvC : fUvB;
    const tFUvC = swap ? fUvB : fUvC;

    worldA.copy(vA).applyMatrix4(mat);
    worldB.copy(vB).applyMatrix4(mat);
    worldC.copy(vC).applyMatrix4(mat);
    worldN.copy(fNorm).applyMatrix3(normalMat).normalize();

    const verts: [THREE.Vector3, [number, number], number, [number, number]][] = [
      [worldA, tUvA, tHA, tFUvA],
      [worldB, tUvB, tHB, tFUvB],
      [worldC, tUvC, tHC, tFUvC],
    ];

    for (let k = 0; k < 3; k++) {
      const [wp, wuv, wh, wfuv] = verts[k];
      const i3 = vCursor * 3;
      const i2 = vCursor * 2;
      const i4 = vCursor * 4;

      positions[i3] = wp.x;
      positions[i3 + 1] = wp.y;
      positions[i3 + 2] = wp.z;

      normals[i3] = worldN.x;
      normals[i3 + 1] = worldN.y;
      normals[i3 + 2] = worldN.z;

      uvs[i2] = wuv[0];
      uvs[i2 + 1] = wuv[1];

      aHeight[vCursor] = wh;

      aFacetUv[i2] = wfuv[0];
      aFacetUv[i2 + 1] = wfuv[1];

      aFaceKind[vCursor] = faceKind;
      aFacetSeed[vCursor] = facetSeed;
      aPalette[vCursor] = spire.palette;

      aClusterInfo[i4] = spire.clusterPhase;
      aClusterInfo[i4 + 1] = spire.radialWavePhase;
      aClusterInfo[i4 + 2] = spire.cleftAmp;
      aClusterInfo[i4 + 3] = spire.importance;

      aCrystalAxis[i3] = crystalAxis.x;
      aCrystalAxis[i3 + 1] = crystalAxis.y;
      aCrystalAxis[i3 + 2] = crystalAxis.z;

      aClusterCenter[i3] = spire.clusterCenter.x;
      aClusterCenter[i3 + 1] = spire.clusterCenter.y;
      aClusterCenter[i3 + 2] = spire.clusterCenter.z;

      vCursor++;
    }
  };

  const interiorMid = new THREE.Vector3();

  for (let s = 0; s < spires.length; s++) {
    const spire = spires[s];
    const rand = createPrng(spire.seed);

    mat.compose(spire.position, spire.quaternion, scaleOne);
    normalMat.getNormalMatrix(mat);
    crystalAxis.copy(UP).applyQuaternion(spire.quaternion).normalize();

    const yRoot = -spire.rootEmbed;
    const yShoulder = spire.height * (1.0 - spire.tipRatio);
    const rootPinch = 0.80 + rand() * 0.10;
    const shoulderScale = spire.shaftTaper;

    // Asymmetric hexagonal habit (natural alternating major/minor trigonal-hex crystal faces)
    const phaseTwist = rand() * (TWO_PI / 6);
    for (let i = 0; i < 6; i++) {
      const baseAngle = phaseTwist + (i / 6) * TWO_PI + (rand() - 0.5) * 0.095;
      const habitScale = (i % 2 === 0 ? 1.10 : 0.88) * (0.93 + rand() * 0.14);
      const r = spire.radius * habitScale;
      const cosA = Math.cos(baseAngle);
      const sinA = Math.sin(baseAngle);

      rootRing[i].set(cosA * r * rootPinch, yRoot, sinA * r * rootPinch);
      shoulderRing[i].set(cosA * r * shoulderScale, yShoulder, sinA * r * shoulderScale);
    }

    // Asymmetric chiseled pyramidal apex offset
    const apexAngle = rand() * TWO_PI;
    const apexOff = spire.radius * (0.11 + rand() * 0.16);
    apex.set(
      Math.cos(apexAngle) * apexOff,
      spire.height,
      Math.sin(apexAngle) * apexOff
    );
    baseCenter.set(0, yRoot, 0);

    const hShoulder = 1.0 - spire.tipRatio;
    // Normalized height 0.0 at crevice emergence (y=0), softly clamped for buried root
    const hRoot = 0.0;

    // 6 strictly coplanar shaft trapezoid faces (2 triangles each)
    for (let i = 0; i < 6; i++) {
      const next = (i + 1) % 6;
      const facetSeed = rand();
      const u0 = i / 6;
      const u1 = (i + 1) / 6;

      p0.copy(rootRing[i]);
      p1.copy(rootRing[next]);
      p2.copy(shoulderRing[next]);
      const p3 = shoulderRing[i];

      interiorMid.set(0, (yRoot + yShoulder) * 0.5, 0);

      writeTri(
        p0,
        p1,
        p2,
        [u0, 0.0],
        [u1, 0.0],
        [u1, hShoulder],
        hRoot,
        hRoot,
        hShoulder,
        [0.0, 0.0],
        [1.0, 0.0],
        [1.0, 1.0],
        0.0,
        facetSeed,
        interiorMid,
        false,
        spire
      );

      writeTri(
        p0,
        p2,
        p3,
        [u0, 0.0],
        [u1, hShoulder],
        [u0, hShoulder],
        hRoot,
        hShoulder,
        hShoulder,
        [0.0, 0.0],
        [1.0, 1.0],
        [0.0, 1.0],
        0.0,
        facetSeed,
        interiorMid,
        false,
        spire
      );
    }

    // 6 asymmetric pyramidal termination facets meeting cleanly at apex
    interiorMid.set(0, yShoulder * 0.82, 0);
    for (let i = 0; i < 6; i++) {
      const next = (i + 1) % 6;
      const facetSeed = rand();
      const u0 = i / 6;
      const u1 = (i + 1) / 6;
      const uMid = (u0 + u1) * 0.5;

      writeTri(
        shoulderRing[i],
        shoulderRing[next],
        apex,
        [u0, hShoulder],
        [u1, hShoulder],
        [uMid, 1.0],
        hShoulder,
        hShoulder,
        1.0,
        [0.0, 0.0],
        [1.0, 0.0],
        [0.5, 1.0],
        1.0,
        facetSeed,
        interiorMid,
        false,
        spire
      );
    }

    // 6 closed bottom cap triangles (verified outward normal pointing downward)
    interiorMid.set(0, yRoot + 0.1, 0);
    for (let i = 0; i < 6; i++) {
      const next = (i + 1) % 6;
      writeTri(
        baseCenter,
        rootRing[next],
        rootRing[i],
        [0.5, 0.0],
        [(next) / 6, 0.0],
        [i / 6, 0.0],
        0.0,
        0.0,
        0.0,
        [0.5, 0.5],
        [1.0, 0.0],
        [0.0, 0.0],
        2.0,
        0.5,
        interiorMid,
        true,
        spire
      );
    }

    if (spire.tier === 0) {
      drawCounts.balanced = vCursor;
    }
    if (spire.tier <= 1) {
      drawCounts.high = vCursor;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aHeight', new THREE.BufferAttribute(aHeight, 1));
  geometry.setAttribute('aFacetUv', new THREE.BufferAttribute(aFacetUv, 2));
  geometry.setAttribute('aFaceKind', new THREE.BufferAttribute(aFaceKind, 1));
  geometry.setAttribute('aFacetSeed', new THREE.BufferAttribute(aFacetSeed, 1));
  geometry.setAttribute('aPalette', new THREE.BufferAttribute(aPalette, 1));
  geometry.setAttribute('aClusterInfo', new THREE.BufferAttribute(aClusterInfo, 4));
  geometry.setAttribute('aCrystalAxis', new THREE.BufferAttribute(aCrystalAxis, 3));
  geometry.setAttribute('aClusterCenter', new THREE.BufferAttribute(aClusterCenter, 3));
  geometry.computeBoundingSphere();

  return { geometry, drawCounts };
}

function buildHeartGlowGeometry(hearts: readonly HeartGlowSpec[]): THREE.BufferGeometry {
  const n = hearts.length;
  const positions = new Float32Array(n * 3);
  const aPalette = new Float32Array(n);
  const aSize = new Float32Array(n);
  const aPhase = new Float32Array(n);
  const aCleftAmp = new Float32Array(n);
  const aIntensity = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const h = hearts[i];
    positions[i * 3] = h.position.x;
    positions[i * 3 + 1] = h.position.y;
    positions[i * 3 + 2] = h.position.z;
    aPalette[i] = h.palette;
    aSize[i] = h.size;
    aPhase[i] = h.phase;
    aCleftAmp[i] = h.cleftAmp;
    aIntensity[i] = h.intensity;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aPalette', new THREE.BufferAttribute(aPalette, 1));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(aSize, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(aPhase, 1));
  geometry.setAttribute('aCleftAmp', new THREE.BufferAttribute(aCleftAmp, 1));
  geometry.setAttribute('aIntensity', new THREE.BufferAttribute(aIntensity, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

function buildSparkleGeometry(sparkles: readonly SparkleSpec[]): {
  geometry: THREE.BufferGeometry;
  drawCounts: Record<QualityTier, number>;
} {
  const n = sparkles.length;
  const positions = new Float32Array(n * 3);
  const aAxis = new Float32Array(n * 3);
  const aPalette = new Float32Array(n);
  const aSize = new Float32Array(n);
  const aPhase = new Float32Array(n);
  const aCleftAmp = new Float32Array(n);

  const drawCounts: Record<QualityTier, number> = {
    balanced: 0,
    high: 0,
    ultra: n,
  };

  for (let i = 0; i < n; i++) {
    const sp = sparkles[i];
    positions[i * 3] = sp.position.x;
    positions[i * 3 + 1] = sp.position.y;
    positions[i * 3 + 2] = sp.position.z;
    aAxis[i * 3] = sp.axis.x;
    aAxis[i * 3 + 1] = sp.axis.y;
    aAxis[i * 3 + 2] = sp.axis.z;
    aPalette[i] = sp.palette;
    aSize[i] = sp.size;
    aPhase[i] = sp.phase;
    aCleftAmp[i] = sp.cleftAmp;

    if (sp.tier === 0) drawCounts.balanced = i + 1;
    if (sp.tier <= 1) drawCounts.high = i + 1;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aAxis', new THREE.BufferAttribute(aAxis, 3));
  geometry.setAttribute('aPalette', new THREE.BufferAttribute(aPalette, 1));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(aSize, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(aPhase, 1));
  geometry.setAttribute('aCleftAmp', new THREE.BufferAttribute(aCleftAmp, 1));
  geometry.computeBoundingSphere();

  return { geometry, drawCounts };
}

const CRYSTAL_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uSurge;

attribute float aHeight;
attribute vec2 aFacetUv;
attribute float aFaceKind;
attribute float aFacetSeed;
attribute float aPalette;
attribute vec4 aClusterInfo;
attribute vec3 aCrystalAxis;
attribute vec3 aClusterCenter;

varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vWorldNormal;
varying vec3 vWorldAxis;
varying vec3 vClusterCenterWorld;
varying float vHeight;
varying vec2 vFacetUv;
varying float vFaceKind;
varying float vFacetSeed;
varying float vPalette;
varying vec4 vClusterInfo;

void main() {
  vec3 pos = position;

  // Monolith cleft crystal outcrops gently breathe in sync with the floating stone segments
  float cleftAmp = aClusterInfo.z;
  if (cleftAmp > 0.0001) {
    float cleftLift = sin(uTime * 0.85 + aClusterInfo.x * 6.2831853) * cleftAmp;
    float surgeLift = uSurge * cleftAmp * 1.45;
    pos.y += cleftLift + surgeLift;
  }

  // Subtle piezoelectric harmonic micro-tremor along crystal axis during high surge
  float surgeTremor = smoothstep(0.25, 1.0, uSurge) * (0.0028 * aHeight);
  float tremorWave = sin(uTime * 19.0 + aClusterInfo.x * 24.0 + aHeight * 9.0);
  pos += aCrystalAxis * (tremorWave * surgeTremor);

  mat3 m3 = mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz);
  vec4 worldPos4 = modelMatrix * vec4(pos, 1.0);

  vWorldPos = worldPos4.xyz;
  vLocalPos = pos;
  vWorldNormal = normalize(m3 * normal);
  vWorldAxis = normalize(m3 * aCrystalAxis);
  vClusterCenterWorld = (modelMatrix * vec4(aClusterCenter, 1.0)).xyz;
  vHeight = aHeight;
  vFacetUv = aFacetUv;
  vFaceKind = aFaceKind;
  vFacetSeed = aFacetSeed;
  vPalette = aPalette;
  vClusterInfo = aClusterInfo;

  gl_Position = projectionMatrix * viewMatrix * worldPos4;
}
`;

const CRYSTAL_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform vec3 uPointerWorldPos;
uniform float uPointerStrength;

varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vWorldNormal;
varying vec3 vWorldAxis;
varying vec3 vClusterCenterWorld;
varying float vHeight;
varying vec2 vFacetUv;
varying float vFaceKind;
varying float vFacetSeed;
varying float vPalette;
varying vec4 vClusterInfo;

// Procedural Sanctum HDRI environment reflection calibrated to match src/core/envMap.ts
// so flat crystal facets flash with crisp solar-amber, cyan-rim, and pearl-sky glints.
vec3 crys_sampleEnv(vec3 R) {
  float y = R.y;

  vec3 zenithIndigo = vec3(0.015, 0.025, 0.095);
  vec3 horizonViolet = vec3(0.145, 0.112, 0.270);
  vec3 obsidianNadir = vec3(0.010, 0.014, 0.024);

  vec3 sky = mix(horizonViolet, zenithIndigo, smoothstep(0.0, 0.78, y));
  sky = mix(obsidianNadir, sky, smoothstep(-0.35, 0.08, y));

  // Warm solar-amber HDR key panel lobe (aligned with Sanctum HDRI, disciplined for jewel contrast)
  vec3 warmKeyDir = normalize(vec3(-0.67, 0.58, -0.46));
  float warmDot = max(dot(R, warmKeyDir), 0.0001);
  vec3 warmLobe = vec3(1.00, 0.70, 0.32) * pow(warmDot, 20.0) * 0.78
                + vec3(1.00, 0.90, 0.68) * pow(warmDot, 110.0) * 1.95;

  // Cool celestial cyan rim panel lobe
  vec3 cyanRimDir = normalize(vec3(0.68, 0.46, -0.56));
  float cyanDot = max(dot(R, cyanRimDir), 0.0001);
  vec3 cyanLobe = vec3(0.20, 0.78, 1.00) * pow(cyanDot, 22.0) * 0.62
                + vec3(0.72, 0.94, 1.00) * pow(cyanDot, 104.0) * 1.35;

  // Sunlit overhead pearl-white sky specular strip (creates razor mineral flashes while orbiting)
  vec3 pearlDir = normalize(vec3(0.28, 0.82, 0.50));
  float pearlDot = max(dot(R, pearlDir), 0.0001);
  vec3 pearlStrip = vec3(0.88, 0.94, 1.00) * pow(pearlDot, 76.0) * 1.45;

  // Crisp secondary zenith light strip along diagonal (avoid pow() on signed values!)
  float sy = (R.y - 0.54) * 5.6;
  float sd = (R.x * 0.65 - R.z * 0.76) * 2.8;
  float stripBand = exp(-(sy * sy)) * exp(-(sd * sd));
  vec3 zenithStrip = vec3(0.80, 0.90, 1.00) * stripBand * 0.68;

  // Soft emerald earth-bounce lobe from below
  float earthBounce = 1.0 - smoothstep(-0.65, 0.10, y);
  vec3 bounceCol = vec3(0.015, 0.24, 0.11) * earthBounce * 0.45;

  return sky + warmLobe + cyanLobe + pearlStrip + zenithStrip + bounceCol;
}

// Analytic distance from crystal facet ridge/edge without diagonal quad artifacts
float crys_edgeDistance(vec2 fuv, float faceKind) {
  if (faceKind < 0.5) {
    // Hexagonal shaft quad: vertical crystal ridges at u=0, u=1 and shoulder bevel at v=1
    float dSide = min(fuv.x, 1.0 - fuv.x) * 2.0;
    float dShoulder = (1.0 - fuv.y) * 2.4;
    return min(dSide, dShoulder);
  }
  if (faceKind < 1.5) {
    // Pyramidal termination triangle: (0,0)-(1,0)-(0.5,1)
    float dBase = fuv.y * 2.2;
    float dLeft = (fuv.x - 0.5 * fuv.y) * 2.0;
    float dRight = (1.0 - fuv.x - 0.5 * fuv.y) * 2.0;
    return max(0.0, min(dBase, min(dLeft, dRight)));
  }
  return 1.0;
}

void main() {
  vec3 Nflat = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 axisW = normalize(vWorldAxis);

  // Subtle horizontal natural quartz/emerald growth striations on prism shafts only
  // (termination pyramid faces stay glassy-mirror smooth!)
  vec3 N = Nflat;
  if (vFaceKind < 0.5) {
    float shaftMask = 1.0 - smoothstep(0.68, 0.96, vFacetUv.y);
    float striaPhase = vHeight * 58.0 + vFacetSeed * 19.3;
    float striaNoise = snoise2(vec2(vFacetUv.x * 2.4 + vFacetSeed * 7.0, vHeight * 14.0));
    float striaDeriv = cos(striaPhase + striaNoise * 1.4) * 0.032 * shaftMask;
    // Perturb strictly along the crystal growth axis projected onto the flat face tangent
    vec3 axisTang = axisW - Nflat * dot(axisW, Nflat);
    float tangLen = length(axisTang);
    if (tangLen > 0.001) {
      N = normalize(Nflat + (axisTang / tangLen) * striaDeriv);
    }
  }

  float NdotV = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = fresnelSchlick(NdotV, 0.062);

  // --- Linear-Space Mineral Palette: Royal Emerald vs Warm Honey-Citrine ---
  // Royal Emerald (#08864e -> #18c47a converted cleanly to linear RGB for ACES saturation)
  vec3 emDeep  = vec3(0.001, 0.036, 0.015);
  vec3 emMid   = vec3(0.003, 0.238, 0.076);
  vec3 emGlow  = vec3(0.009, 0.552, 0.195);
  vec3 emHot   = vec3(0.110, 0.880, 0.380);
  vec3 emEdge  = vec3(0.040, 0.720, 0.300);

  // Warm Honey-Citrine (#c47010 -> #eea424 converted cleanly to linear RGB for ACES saturation)
  vec3 ciDeep  = vec3(0.105, 0.024, 0.001);
  vec3 ciMid   = vec3(0.552, 0.162, 0.005);
  vec3 ciGlow  = vec3(0.855, 0.371, 0.019);
  vec3 ciHot   = vec3(1.000, 0.640, 0.095);
  vec3 ciEdge  = vec3(0.950, 0.520, 0.055);

  float pal = clamp(vPalette, 0.0, 1.0);
  vec3 colDeep = mix(emDeep, ciDeep, pal);
  vec3 colMid  = mix(emMid,  ciMid,  pal);
  vec3 colGlow = mix(emGlow, ciGlow, pal);
  vec3 colHot  = mix(emHot,  ciHot,  pal);
  vec3 colEdge = mix(emEdge, ciEdge, pal);

  // Per-facet mineral cleavage & birefringence contrast so adjacent hex planes read crisply
  float facetShift = (vFacetSeed - 0.5) * 0.24;
  colMid = max(colMid * (1.0 + facetShift), vec3(0.002));

  // --- Simulated Internal Refraction & Volumetric Gemstone Depth ---
  // Beryl/Emerald IOR ~1.58, Quartz IOR ~1.55 -> eta = 1.0 / 1.57 = 0.637
  vec3 R_in = refract(-V, N, 0.637);
  vec3 sampleP1 = vLocalPos * 2.55 + R_in * 0.32 + vec3(0.0, vFacetSeed * 1.7, 0.0);
  vec3 sampleP2 = vLocalPos * 5.10 + R_in * 0.68 - vec3(0.0, uTime * 0.08, 0.0);

  float internalVeil = fbm3(sampleP1) * 0.5 + 0.5;
  float cleavagePlanes = ridgedFbm3(sampleP2);
  float depthCrystal = mix(internalVeil, cleavagePlanes, 0.58);

  // Optical thickness: looking straight into crystal reveals rich saturated jewel depth;
  // steep facets darken cleanly for cut-gemstone contrast before Fresnel catches the rim.
  float opticalCore = pow(clamp(NdotV, 0.0001, 1.0), 0.80);
  vec3 bodyBase = mix(colDeep, colMid, clamp(0.22 + depthCrystal * 0.64 + vHeight * 0.18, 0.0, 1.0));
  bodyBase = mix(bodyBase, colGlow * 0.58, opticalCore * cleavagePlanes * 0.44);

  // --- Three-Point Sanctum + Earth Tectonic Lighting & Translucent SSS ---
  // L1: Sanctum Celestial Moonlight key
  vec3 L1 = normalize(vec3(0.42, 0.82, 0.39));
  vec3 L1Col = vec3(0.84, 0.91, 1.00);
  // L2: Warm Sunlit Amber Earth accent
  vec3 L2 = normalize(vec3(0.55, 0.70, 0.45));
  vec3 L2Col = vec3(1.00, 0.78, 0.42);
  // L3: Local Emerald Tectonic Heart Light at Earth local (0.0, 2.5, 0.0)
  vec3 heartVec = vec3(0.0, 2.5, 0.0) - vLocalPos;
  float heartDist = max(length(heartVec), 0.25);
  vec3 L3 = heartVec / heartDist;
  float heartAtten = 1.0 / (1.0 + 0.28 * heartDist * heartDist);
  vec3 L3Col = mix(vec3(0.06, 0.82, 0.38), vec3(0.95, 0.58, 0.14), 0.30) * heartAtten * 1.05;

  // Crisp flat-facet diffuse shading + controlled ambient floor for deep shadow facets
  float diff1 = max(dot(N, L1), 0.0);
  float diff2 = max(dot(N, L2), 0.0);
  float diff3 = max(dot(N, L3), 0.0);
  vec3 diffuseLight = L1Col * (diff1 * 0.58 + 0.10)
                    + L2Col * (diff2 * 0.46 + 0.06)
                    + L3Col * (diff3 * 0.55);

  // Simulated forward-scattering subsurface translucency (view-dependent backlighting!)
  vec3 sssDir1 = normalize(L1 + N * 0.38);
  vec3 sssDir2 = normalize(L2 + N * 0.38);
  vec3 sssDir3 = normalize(L3 + N * 0.42);
  float sss1 = pow(clamp(dot(V, -sssDir1), 0.0001, 1.0), 3.2);
  float sss2 = pow(clamp(dot(V, -sssDir2), 0.0001, 1.0), 3.0);
  float sss3 = pow(clamp(dot(V, -sssDir3), 0.0001, 1.0), 2.6);

  // Thinner near pyramidal tip -> stronger light transmission through upper crystal!
  float thinness = mix(0.38, 1.0, smoothstep(0.18, 0.98, vHeight));
  vec3 sssContrib = colGlow * (
      sss1 * 0.34 * L1Col
    + sss2 * 0.40 * L2Col
    + sss3 * 0.58 * L3Col
  ) * thinness;

  // --- Harmonic Resonance Shimmer Ripple (Idle Breath + Surge + Pointer Proximity) ---
  float intensityScale = clamp(uIntensity, 0.25, 1.6);

  // Gentle organic geological resonance hum travelling through clusters
  float idleWave = 0.5 + 0.5 * sin(
    uTime * 1.35 - vClusterInfo.y * 3.4 + vHeight * 3.6 + vClusterInfo.x * 6.2831853
  );

  // Pointer proximity harmonic awakening
  float ptrDist = length(vWorldPos - uPointerWorldPos);
  float ptrProx = (1.0 - smoothstep(0.35, 3.6, ptrDist)) * clamp(uPointerStrength, 0.0, 1.0);
  float ptrClusterProx = (1.0 - smoothstep(0.6, 4.2, length(vClusterCenterWorld - uPointerWorldPos)))
                       * clamp(uPointerStrength, 0.0, 1.0);
  float ptrWavePhase = sin(ptrDist * 5.6 - uTime * 5.8 + vHeight * 2.4);
  float ptrRipple = pow(clamp(ptrWavePhase * 0.5 + 0.5, 0.0001, 1.0), 5.0) * ptrProx;

  // Surge harmonic cascade sweeping upward from crystal hearts to tips
  float surgeBandPhase = sin(vHeight * 5.8 - uTime * 4.6 + vClusterInfo.x * 6.2831853 + vClusterInfo.y * 2.2);
  float surgeRipple = pow(clamp(surgeBandPhase * 0.5 + 0.5, 0.0001, 1.0), 6.0) * uSurge;

  // Micro crystalline scintillation sparkle awakened by surge or pointer hover
  float scintNoise = snoise3(vLocalPos * 12.5 + vec3(0.0, -uTime * 2.1, uTime * 0.7));
  float scintillation = pow(clamp(scintNoise * 0.5 + 0.5, 0.0001, 1.0), 7.0)
                      * (0.14 + uSurge * 0.90 + ptrProx * 1.00);

  float resonanceBoost = 1.0
                       + idleWave * 0.14
                       + uSurge * 0.34
                       + surgeRipple * 0.48
                       + ptrClusterProx * 0.24
                       + ptrRipple * 0.56;

  // --- Internal Subsurface Heart Glow & Fiber-Optic Tip Piping (saturated jewel HDR) ---
  // Reduced ~45% from initial pass so crystal facets gleam like cut gemstones instead of chalky white.
  float coreHeart = exp(-vHeight * 2.45) * (0.70 + 0.30 * opticalCore);
  float tipPipe = pow(clamp(smoothstep(0.58, 1.0, vHeight), 0.0001, 1.0), 2.1) * 0.46;
  float internalVeins = pow(clamp(cleavagePlanes, 0.0001, 1.0), 2.5) * (0.24 + 0.36 * coreHeart);

  // Subtle boost for monolith cleft crystals so the tectonic seam glows like embedded jewels
  float cleftHeartBoost = (vClusterInfo.z > 0.0001) ? 1.18 : 1.0;

  vec3 internalGlow = (
      colGlow * (coreHeart * 0.52 + tipPipe * 0.38 + internalVeins * 0.34)
    + colHot  * (pow(clamp(coreHeart, 0.0001, 1.0), 2.4) * 0.24 + tipPipe * 0.14)
  ) * resonanceBoost * cleftHeartBoost * (0.48 + 0.32 * intensityScale);

  // Travelling resonance shimmer band colour
  vec3 rippleGlow = mix(colGlow, colHot, 0.45) * (
      surgeRipple * 0.52
    + ptrRipple * 0.58
    + scintillation * 0.46
  ) * (0.65 + 0.30 * intensityScale);

  // --- Sharp Specular HDRI Reflections & Flat-Facet Mineral Glints ---
  vec3 R = reflect(-V, N);
  vec3 envRefl = crys_sampleEnv(R);

  vec3 H1 = normalize(L1 + V);
  vec3 H2 = normalize(L2 + V);
  vec3 H3 = normalize(L3 + V);

  float specSharp1 = pow(clamp(dot(N, H1), 0.0001, 1.0), 190.0);
  float specBroad1 = pow(clamp(dot(N, H1), 0.0001, 1.0), 40.0);
  float specSharp2 = pow(clamp(dot(N, H2), 0.0001, 1.0), 160.0);
  float specBroad2 = pow(clamp(dot(N, H2), 0.0001, 1.0), 34.0);
  float specSharp3 = pow(clamp(dot(N, H3), 0.0001, 1.0), 110.0);

  vec3 specTint = mix(vec3(0.55, 1.00, 0.76), vec3(1.00, 0.86, 0.46), pal);
  vec3 specular = specTint * (
      L1Col * (specSharp1 * 1.45 + specBroad1 * 0.16)
    + L2Col * (specSharp2 * 1.25 + specBroad2 * 0.14)
    + L3Col * (specSharp3 * 0.78)
  );

  // --- Razor-Sharp Facet Ridge / Edge Dispersion Catchlight ---
  float edgeDist = crys_edgeDistance(vFacetUv, vFaceKind);
  float edgeMask = pow(clamp(1.0 - edgeDist, 0.0001, 1.0), 6.2);
  float edgeLight = 0.28 + 0.72 * fresnel + 0.38 * max(diff1, diff2);
  vec3 edgeHighlight = mix(colEdge, colHot, 0.30) * edgeMask * edgeLight
                     * (0.34 + 0.24 * uSurge + 0.26 * ptrProx);

  // --- Final Physically-Balanced Cut-Gemstone Radiance Composition ---
  vec3 surfaceCol = bodyBase * diffuseLight * (1.0 - fresnel * 0.48)
                  + envRefl * (0.06 + fresnel * 0.62) * mix(vec3(0.86), colEdge, 0.42)
                  + sssContrib * (0.72 + 0.28 * intensityScale)
                  + internalGlow
                  + rippleGlow
                  + specular
                  + edgeHighlight;

  // Hue-preserving HDR ceiling at 1.25 so cut-gemstone facets stay deeply saturated under ACES + Bloom
  float maxChan = max(surfaceCol.r, max(surfaceCol.g, surfaceCol.b));
  if (maxChan > 1.25) {
    surfaceCol *= (1.25 / maxChan);
  }

  // Match Sanctum atmospheric FogExp2('#070b16', 0.0115) in linear working space
  float camDist = length(cameraPosition - vWorldPos);
  float fogD = camDist * 0.0115;
  float fogFactor = 1.0 - exp(-(fogD * fogD));
  vec3 fogColor = vec3(0.0021, 0.0033, 0.0080);
  vec3 finalCol = mix(surfaceCol, fogColor, clamp(fogFactor, 0.0, 1.0));

  gl_FragColor = vec4(finalCol, 1.0);
}
`;

const HEART_GLOW_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uSurge;
uniform float uIntensity;
uniform float uPixelRatio;

attribute float aPalette;
attribute float aSize;
attribute float aPhase;
attribute float aCleftAmp;
attribute float aIntensity;

varying float vPalette;
varying float vAlpha;
varying vec3 vWorldPos;

void main() {
  vec3 pos = position;
  if (aCleftAmp > 0.0001) {
    pos.y += sin(uTime * 0.85 + aPhase * 6.2831853) * aCleftAmp + uSurge * aCleftAmp * 1.45;
  }

  vec4 worldPos4 = modelMatrix * vec4(pos, 1.0);
  vec4 mvPos = viewMatrix * worldPos4;
  float dist = max(-mvPos.z, 0.5);

  float breath = 0.84 + 0.16 * sin(uTime * 1.45 + aPhase * 6.2831853);
  float pulseSize = aSize * (0.95 + 0.18 * uSurge) * breath;

  gl_PointSize = clamp((pulseSize * 210.0 * uPixelRatio) / dist, 4.0, 165.0);
  gl_Position = projectionMatrix * mvPos;

  vPalette = aPalette;
  vAlpha = aIntensity * breath * (0.11 + 0.09 * clamp(uIntensity, 0.25, 1.6) + 0.11 * uSurge);
  vWorldPos = worldPos4.xyz;
}
`;

const HEART_GLOW_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uGlowTex;
uniform vec3 uPointerWorldPos;
uniform float uPointerStrength;

varying float vPalette;
varying float vAlpha;
varying vec3 vWorldPos;

void main() {
  vec4 tex = texture2D(uGlowTex, gl_PointCoord);
  float glow = tex.r * tex.a;
  if (glow < 0.004) discard;

  float ptrProx = (1.0 - smoothstep(0.4, 3.5, length(vWorldPos - uPointerWorldPos)))
                * clamp(uPointerStrength, 0.0, 1.0);

  vec3 emHeart = vec3(0.015, 0.72, 0.25);
  vec3 ciHeart = vec3(0.92, 0.39, 0.025);
  vec3 col = mix(emHeart, ciHeart, clamp(vPalette, 0.0, 1.0));

  // AdditiveBlending uses SRC_ALPHA * ONE, so keep col un-premultiplied to avoid squaring alpha
  float alpha = clamp(glow * vAlpha * (1.0 + ptrProx * 0.55), 0.0, 1.0);
  gl_FragColor = vec4(col, alpha);
}
`;

const SPARKLE_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uSurge;
uniform float uIntensity;
uniform float uPixelRatio;
uniform vec3 uPointerWorldPos;
uniform float uPointerStrength;

attribute vec3 aAxis;
attribute float aPalette;
attribute float aSize;
attribute float aPhase;
attribute float aCleftAmp;

varying float vPalette;
varying float vTwinkle;

void main() {
  vec3 pos = position;

  // Gentle crystal-tip harmonic drift & cleft levitation synchronization
  float phaseRad = aPhase * 6.2831853;
  float drift = sin(uTime * 1.15 + phaseRad) * 0.045;
  pos += aAxis * drift;
  if (aCleftAmp > 0.0001) {
    pos.y += sin(uTime * 0.85 + phaseRad) * aCleftAmp + uSurge * aCleftAmp * 1.45;
  }

  vec4 worldPos4 = modelMatrix * vec4(pos, 1.0);
  vec4 mvPos = viewMatrix * worldPos4;
  float dist = max(-mvPos.z, 0.5);

  float ptrProx = (1.0 - smoothstep(0.35, 3.2, length(worldPos4.xyz - uPointerWorldPos)))
                * clamp(uPointerStrength, 0.0, 1.0);

  // Staggered jewel twinkle wave — mostly subtle in rest, chorus of diamond flashes on surge/hover
  float rawWave = 0.5 + 0.5 * sin(uTime * (2.6 + uSurge * 3.0) + phaseRad * 3.0);
  float twinkle = pow(clamp(rawWave, 0.0001, 1.0), 4.0);
  float activeBoost = 0.38 + 0.42 * clamp(uIntensity, 0.25, 1.6) + 0.95 * uSurge + 1.15 * ptrProx;

  vTwinkle = twinkle * activeBoost;
  vPalette = aPalette;

  float pointScale = aSize * (0.72 + 0.68 * twinkle) * (1.0 + 0.35 * uSurge + 0.45 * ptrProx);
  gl_PointSize = clamp((pointScale * 175.0 * uPixelRatio) / dist, 2.0, 68.0);
  gl_Position = projectionMatrix * mvPos;
}
`;

const SPARKLE_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uSparkTex;

varying float vPalette;
varying float vTwinkle;

void main() {
  vec4 tex = texture2D(uSparkTex, gl_PointCoord);
  float core = tex.r * tex.a;
  if (core < 0.01) discard;

  vec3 emSpark = vec3(0.10, 1.12, 0.46);
  vec3 ciSpark = vec3(1.18, 0.68, 0.10);
  vec3 col = mix(emSpark, ciSpark, clamp(vPalette, 0.0, 1.0));
  // Crisp gemstone specular glint core right at center
  col = mix(col, vec3(1.22, 1.24, 1.12), smoothstep(0.58, 0.98, core));

  // AdditiveBlending uses SRC_ALPHA * ONE, so pass un-premultiplied col with smooth alpha
  float alpha = clamp(core * vTwinkle * 0.56, 0.0, 1.0);
  gl_FragColor = vec4(col, alpha);
}
`;

export function createEarthCrystals(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'EarthCrystals';

  const { spires, hearts, sparkles } = generateCrystalLayout();

  // 1. Main Faceted Translucent Crystal Clusters Mesh
  const { geometry: crystalGeo, drawCounts: crystalDrawCounts } =
    buildMergedCrystalGeometry(spires);

  const crystalUniforms = {
    uTime: { value: 0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uPointerWorldPos: { value: new THREE.Vector3(0, -100, 0) },
    uPointerStrength: { value: 0.0 },
  };

  const crystalMat = new THREE.ShaderMaterial({
    uniforms: crystalUniforms,
    vertexShader: CRYSTAL_VERTEX_SHADER,
    fragmentShader: CRYSTAL_FRAGMENT_SHADER,
    transparent: false,
    depthWrite: true,
    side: THREE.FrontSide,
  });

  const crystalMesh = new THREE.Mesh(crystalGeo, crystalMat);
  crystalMesh.name = 'EarthCrystalClustersMesh';
  crystalMesh.castShadow = true;
  crystalMesh.receiveShadow = true;
  group.add(crystalMesh);

  // 2. Luminous Geode Heart Glow Beds (Cluster Roots & Monolith Cleft Hearts)
  const heartGeo = buildHeartGlowGeometry(hearts);
  const heartUniforms = {
    uTime: { value: 0 },
    uSurge: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uPixelRatio: { value: ctx.renderer.getPixelRatio() },
    uGlowTex: { value: ctx.textures.softGlow },
    uPointerWorldPos: { value: new THREE.Vector3(0, -100, 0) },
    uPointerStrength: { value: 0.0 },
  };

  const heartMat = new THREE.ShaderMaterial({
    uniforms: heartUniforms,
    vertexShader: HEART_GLOW_VERTEX_SHADER,
    fragmentShader: HEART_GLOW_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const heartPoints = new THREE.Points(heartGeo, heartMat);
  heartPoints.name = 'EarthCrystalHeartGlows';
  heartPoints.renderOrder = 6;
  heartPoints.frustumCulled = false;
  group.add(heartPoints);

  // 3. Prismatic Crystal Tip Resonance Glints / Diamond Sparkles
  const { geometry: sparkleGeo, drawCounts: sparkleDrawCounts } =
    buildSparkleGeometry(sparkles);

  const sparkleUniforms = {
    uTime: { value: 0 },
    uSurge: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uPixelRatio: { value: ctx.renderer.getPixelRatio() },
    uSparkTex: { value: ctx.textures.spark },
    uPointerWorldPos: { value: new THREE.Vector3(0, -100, 0) },
    uPointerStrength: { value: 0.0 },
  };

  const sparkleMat = new THREE.ShaderMaterial({
    uniforms: sparkleUniforms,
    vertexShader: SPARKLE_VERTEX_SHADER,
    fragmentShader: SPARKLE_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const sparklePoints = new THREE.Points(sparkleGeo, sparkleMat);
  sparklePoints.name = 'EarthCrystalResonanceSparkles';
  sparklePoints.renderOrder = 9;
  sparklePoints.frustumCulled = false;
  group.add(sparklePoints);

  const setQuality = (quality: QualityTier): void => {
    crystalGeo.setDrawRange(0, crystalDrawCounts[quality]);
    sparkleGeo.setDrawRange(0, sparkleDrawCounts[quality]);
  };

  setQuality(ctx.quality);

  const update = (state: ElementUpdateState): void => {
    const t = state.time;
    const intensity = state.intensity;
    const surge = state.surge;
    const ptrActive = state.pointer.active ? state.pointer.strength : 0.0;
    const dpr = ctx.renderer.getPixelRatio();

    crystalUniforms.uTime.value = t;
    crystalUniforms.uIntensity.value = intensity;
    crystalUniforms.uSurge.value = surge;
    crystalUniforms.uPointerWorldPos.value.copy(state.pointer.worldPos);
    crystalUniforms.uPointerStrength.value = ptrActive;

    heartUniforms.uTime.value = t;
    heartUniforms.uIntensity.value = intensity;
    heartUniforms.uSurge.value = surge;
    heartUniforms.uPixelRatio.value = dpr;
    heartUniforms.uPointerWorldPos.value.copy(state.pointer.worldPos);
    heartUniforms.uPointerStrength.value = ptrActive;

    sparkleUniforms.uTime.value = t;
    sparkleUniforms.uIntensity.value = intensity;
    sparkleUniforms.uSurge.value = surge;
    sparkleUniforms.uPixelRatio.value = dpr;
    sparkleUniforms.uPointerWorldPos.value.copy(state.pointer.worldPos);
    sparkleUniforms.uPointerStrength.value = ptrActive;
  };

  const dispose = (): void => {
    crystalGeo.dispose();
    crystalMat.dispose();
    heartGeo.dispose();
    heartMat.dispose();
    sparkleGeo.dispose();
    sparkleMat.dispose();
  };

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
