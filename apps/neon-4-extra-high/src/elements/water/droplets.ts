import * as THREE from 'three';
import { ELEMENT_ANCHORS, ELEMENT_COLORS, WATER_SURFACE_Y } from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';

const TWO_PI = Math.PI * 2.0;

const ORBITAL_COUNTS: Record<QualityTier, number> = {
  balanced: 120,
  high: 190,
  ultra: 260,
};

const SPLASH_COUNTS: Record<QualityTier, number> = {
  balanced: 100,
  high: 160,
  ultra: 220,
};

const MAX_ORBITAL = ORBITAL_COUNTS.ultra;
const MAX_SPLASH = SPLASH_COUNTS.ultra;

const BASIN_MAX_RADIUS = 2.95;
const ORBITAL_MIN_RADIUS = 0.3;
const ORBITAL_MAX_RADIUS = 3.0;
const ORBITAL_MIN_Y = WATER_SURFACE_Y + 0.08;
const ORBITAL_MAX_Y = 5.6;

// Reusable module-level scratch math objects (zero per-frame allocations)
const _pos = new THREE.Vector3();
const _velDir = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _mat = new THREE.Matrix4();
const _localPointer = new THREE.Vector3();
const _toPointer = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);
const _tempColor = new THREE.Color();

// Palette stops for liquid droplets (modulated on top of pure crystal material base)
const DROPLET_PALETTE = [
  new THREE.Color('#ffffff'), // Pure specular diamond highlight
  new THREE.Color(ELEMENT_COLORS.water.foam), // #e8fbff crystal ice foam
  new THREE.Color('#bdf6ff'), // Luminous pale aqua
  new THREE.Color(ELEMENT_COLORS.water.caustic), // #6ef3ff sunlit cyan caustic
  new THREE.Color(ELEMENT_COLORS.water.primary), // #00d4ff vivid ocean cyan
  new THREE.Color('#38b6f5'), // Clear pelagic azure
] as const;

interface DropletShaderUniforms {
  uDropSurge: { value: number };
  uDropIntensity: { value: number };
  uDropRimBoost: { value: number };
}

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function fract(x: number): number {
  return x - Math.floor(x);
}

/**
 * Smooth organic liquid globule geometry built from a subdivided icosahedron
 * (zero polar pinch or UV seam artifacts) with subtle teardrop asymmetry along +Y.
 */
function createLiquidDropletGeometry(
  tailTaper: number,
  tailElongation: number,
  noseBulge: number,
): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1.0, 2);
  const posAttr = geo.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);

    // s = 0 at leading nose (+Y), s = 1 at trailing tail (-Y)
    const s = 0.5 * (1.0 - y);
    const s2 = s * s;
    const radialScale =
      1.0 - tailTaper * s2 * (1.0 - 0.22 * s) + noseBulge * (1.0 - s) * s;
    const yScaled = y * (1.0 + tailElongation * s2);

    posAttr.setXYZ(i, x * radialScale, yScaled, z * radialScale);
  }

  posAttr.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Crystal-clear glossy liquid MeshPhysicalMaterial that catches the Sanctum HDRI
 * envMap, Water point lights, clearcoat & thin-film iridescence, enhanced with a
 * physical Fresnel rim & specular-preserving alpha hook for crisp glassy droplets.
 */
function createLiquidDropletMaterial(
  uniforms: DropletShaderUniforms,
  baseOpacity: number,
  cacheKey: string,
): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#eefcff'),
    roughness: 0.03,
    metalness: 0.04,
    ior: 1.333,
    reflectivity: 1.0,
    specularIntensity: 1.0,
    specularColor: new THREE.Color('#f4feff'),
    clearcoat: 1.0,
    clearcoatRoughness: 0.015,
    iridescence: 0.52,
    iridescenceIOR: 1.333,
    iridescenceThicknessMinimum: 130,
    iridescenceThicknessMaximum: 410,
    envMapIntensity: 2.6,
    transparent: true,
    opacity: baseOpacity,
    depthWrite: false,
    side: THREE.FrontSide,
  });

  material.customProgramCacheKey = () => cacheKey;

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uDropSurge = uniforms.uDropSurge;
    shader.uniforms.uDropIntensity = uniforms.uDropIntensity;
    shader.uniforms.uDropRimBoost = uniforms.uDropRimBoost;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
uniform float uDropSurge;
uniform float uDropIntensity;
uniform float uDropRimBoost;`,
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `float dropNdotV = clamp( dot( normalize( geometryNormal ), normalize( geometryViewDir ) ), 0.0, 1.0 );
float dropFresnel = pow( max( 1.0 - dropNdotV, 0.0001 ), 3.0 );
float dropLens = pow( max( dropNdotV, 0.0001 ), 3.5 );
float dropEnergy = 0.65 + uDropIntensity * 0.35;
vec3 dropRimTint = mix( vec3( 0.22, 0.87, 1.0 ), vec3( 0.94, 0.99, 1.0 ), dropFresnel );
vec3 dropRimGlow = dropRimTint * dropFresnel * ( 0.72 + uDropSurge * 0.46 ) * uDropRimBoost * dropEnergy;
vec3 dropLensScatter = vec3( 0.07, 0.54, 0.82 ) * dropLens * ( 0.22 + uDropSurge * 0.24 ) * dropEnergy;
float dropSpecLuma = clamp( max( totalSpecular.r, max( totalSpecular.g, totalSpecular.b ) ), 0.0, 1.0 );
outgoingLight += dropRimGlow + dropLensScatter;
diffuseColor.a = clamp( diffuseColor.a + dropFresnel * 0.56 + dropSpecLuma * 0.52, 0.28, 0.98 );
#include <opaque_fragment>`,
    );
  };

  return material;
}

export function createWaterDroplets(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'water-droplets';

  const rng = createSeededRng(0x41515541); // 'AQUA'

  const orbitalUniforms: DropletShaderUniforms = {
    uDropSurge: { value: 0 },
    uDropIntensity: { value: 1 },
    uDropRimBoost: { value: 1.0 },
  };

  const splashUniforms: DropletShaderUniforms = {
    uDropSurge: { value: 0 },
    uDropIntensity: { value: 1 },
    uDropRimBoost: { value: 1.15 },
  };

  // System 1 geometry: plump liquid-crystal globule with delicate teardrop tail
  const orbitalGeometry = createLiquidDropletGeometry(0.22, 0.16, 0.06);
  // System 2 geometry: sleeker aerodynamic parabolic splash teardrop
  const splashGeometry = createLiquidDropletGeometry(0.42, 0.34, 0.09);

  const orbitalMaterial = createLiquidDropletMaterial(
    orbitalUniforms,
    0.4,
    'water-droplet-orbital-v1',
  );
  const splashMaterial = createLiquidDropletMaterial(
    splashUniforms,
    0.46,
    'water-droplet-splash-v1',
  );

  const orbitalMesh = new THREE.InstancedMesh(
    orbitalGeometry,
    orbitalMaterial,
    MAX_ORBITAL,
  );
  orbitalMesh.name = 'water-orbital-globules';
  orbitalMesh.renderOrder = 13;
  orbitalMesh.castShadow = false;
  orbitalMesh.receiveShadow = false;
  orbitalMesh.frustumCulled = true;
  orbitalMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.0, 0), 5.0);
  orbitalMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  const splashMesh = new THREE.InstancedMesh(
    splashGeometry,
    splashMaterial,
    MAX_SPLASH,
  );
  splashMesh.name = 'water-splash-arcs';
  splashMesh.renderOrder = 13;
  splashMesh.castShadow = false;
  splashMesh.receiveShadow = false;
  splashMesh.frustumCulled = true;
  splashMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2.6, 0), 4.8);
  splashMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  // ---------------------------------------------------------------------------
  // System 1: Orbital Suspended Water Globules (SoA TypedArrays, zero GC)
  // Roles:
  //   0 (~62%): 3 Helical Vortex Stream Satellites rising along the hydro-spout
  //   1 (~23%): Curling Crest Crown Jewels levitating around the upper halo
  //   2 (~15%): Outer Basin Rim Orbiters gliding above the tidal basin
  // ---------------------------------------------------------------------------
  const oRole = new Uint8Array(MAX_ORBITAL);
  const oArmAngle = new Float32Array(MAX_ORBITAL);
  const oPhase = new Float32Array(MAX_ORBITAL);
  const oClimbSpeed = new Float32Array(MAX_ORBITAL);
  const oOrbitSpeed = new Float32Array(MAX_ORBITAL);
  const oHelixTurns = new Float32Array(MAX_ORBITAL);
  const oBaseRadius = new Float32Array(MAX_ORBITAL);
  const oBaseY = new Float32Array(MAX_ORBITAL);
  const oRadialJitter = new Float32Array(MAX_ORBITAL);
  const oAzimuthJitter = new Float32Array(MAX_ORBITAL);
  const oBaseScale = new Float32Array(MAX_ORBITAL);
  const oWobbleFreq = new Float32Array(MAX_ORBITAL);
  const oWobblePhase = new Float32Array(MAX_ORBITAL);
  const oWobbleAmp = new Float32Array(MAX_ORBITAL);
  const oBobFreq = new Float32Array(MAX_ORBITAL);
  const oBobAmp = new Float32Array(MAX_ORBITAL);

  for (let i = 0; i < MAX_ORBITAL; i++) {
    const pick = rng();
    const role = pick < 0.62 ? 0 : pick < 0.85 ? 1 : 2;
    oRole[i] = role;

    // Power-law droplet size hierarchy (hero crystal beads + medium pearls + fine droplets)
    const sizeRoll = rng();
    let radius: number;
    if (role === 1) {
      // Slightly larger suspended crown orbs
      radius =
        sizeRoll < 0.3
          ? 0.072 + rng() * 0.044
          : sizeRoll < 0.72
            ? 0.044 + rng() * 0.028
            : 0.026 + rng() * 0.018;
    } else if (role === 0) {
      radius =
        sizeRoll < 0.16
          ? 0.068 + rng() * 0.042
          : sizeRoll < 0.56
            ? 0.038 + rng() * 0.03
            : 0.022 + rng() * 0.018;
    } else {
      radius =
        sizeRoll < 0.22
          ? 0.056 + rng() * 0.032
          : 0.025 + rng() * 0.03;
    }
    oBaseScale[i] = radius;

    // Smaller droplets oscillate faster under capillary surface tension (omega ~ R^(-3/2))
    const normInvR = clamp(0.055 / radius, 0.55, 2.1);
    oWobbleFreq[i] = (2.4 + rng() * 1.6) * Math.sqrt(normInvR);
    oWobblePhase[i] = rng() * TWO_PI;
    oWobbleAmp[i] = 0.09 + rng() * 0.12;
    oBobFreq[i] = 0.75 + rng() * 1.15;
    oBobAmp[i] = role === 1 ? 0.16 + rng() * 0.24 : 0.08 + rng() * 0.16;

    if (role === 0) {
      // Helical stream satellites matched to the 3 coiling double-helix liquid arms (+0.15 phase)
      const armIdx = i % 3;
      oArmAngle[i] = (armIdx * TWO_PI) / 3.0 + 0.15;
      oPhase[i] = rng();
      oClimbSpeed[i] = 0.11 + rng() * 0.095;
      oOrbitSpeed[i] = 0.82 + rng() * 0.46;
      oHelixTurns[i] = 1.75 + rng() * 0.55;
      oBaseRadius[i] = 0;
      oBaseY[i] = 0;
      oRadialJitter[i] = -0.22 + rng() * 0.72;
      oAzimuthJitter[i] = (rng() - 0.5) * 0.78;
    } else if (role === 1) {
      // Curling Crest Crown Jewels
      oArmAngle[i] = rng() * TWO_PI;
      oPhase[i] = rng() * TWO_PI;
      oClimbSpeed[i] = 0;
      oOrbitSpeed[i] = 0.44 + rng() * 0.48;
      oHelixTurns[i] = 0;
      oBaseRadius[i] = 0.45 + rng() * 2.1;
      oBaseY[i] = 3.25 + rng() * 1.95;
      oRadialJitter[i] = 0.08 + rng() * 0.18;
      oAzimuthJitter[i] = rng() * TWO_PI;
    } else {
      // Outer Basin Rim Orbiters
      oArmAngle[i] = rng() * TWO_PI;
      oPhase[i] = rng() * TWO_PI;
      oClimbSpeed[i] = 0;
      oOrbitSpeed[i] = (0.28 + rng() * 0.36) * (rng() < 0.25 ? -1.0 : 1.0);
      oHelixTurns[i] = 0;
      oBaseRadius[i] = 1.6 + rng() * 1.3;
      oBaseY[i] = 0.74 + rng() * 1.85;
      oRadialJitter[i] = 0.06 + rng() * 0.14;
      oAzimuthJitter[i] = rng() * TWO_PI;
    }

    // Jewel-like aqua-silver per-instance tint
    const cRoll = rng();
    const paletteIdx =
      cRoll < 0.22
        ? 0
        : cRoll < 0.46
          ? 1
          : cRoll < 0.68
            ? 2
            : cRoll < 0.84
              ? 3
              : cRoll < 0.94
                ? 4
                : 5;
    _tempColor.copy(DROPLET_PALETTE[paletteIdx]);
    // Subtle luminance sparkle variation per globule
    const tintMul = 0.9 + rng() * 0.16;
    _tempColor.multiplyScalar(tintMul);
    orbitalMesh.setColorAt(i, _tempColor);
  }
  if (orbitalMesh.instanceColor) {
    orbitalMesh.instanceColor.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // System 2: Dynamic Parabolic Splash Arcs (SoA TypedArrays, zero GC)
  // Sources:
  //   0 (~48%): Central hydro-vortex base eruption fountain
  //   1 (~32%): 4 Spillway plunge-pool inward splash crowns
  //   2 (~20%): Mid-basin wave-crest skipping arcs
  // ---------------------------------------------------------------------------
  const sSource = new Uint8Array(MAX_SPLASH);
  const sPosX = new Float32Array(MAX_SPLASH);
  const sPosY = new Float32Array(MAX_SPLASH);
  const sPosZ = new Float32Array(MAX_SPLASH);
  const sVelX = new Float32Array(MAX_SPLASH);
  const sVelY = new Float32Array(MAX_SPLASH);
  const sVelZ = new Float32Array(MAX_SPLASH);
  const sGravity = new Float32Array(MAX_SPLASH);
  const sAge = new Float32Array(MAX_SPLASH);
  const sRestTimer = new Float32Array(MAX_SPLASH);
  const sBaseScale = new Float32Array(MAX_SPLASH);
  const sStretchGain = new Float32Array(MAX_SPLASH);
  const sQuadrant = new Uint8Array(MAX_SPLASH);

  function respawnSplash(
    i: number,
    intensity: number,
    surge: number,
    pointerSplashBoost: number,
    ptrX: number,
    ptrZ: number,
    prewarmFraction: number,
  ): void {
    const energy = clamp(intensity, 0.15, 1.8);
    const gravity = 8.4 + rng() * 2.0;
    sGravity[i] = gravity;

    const usePointerOrigin =
      pointerSplashBoost > 0.12 && rng() < 0.48 * pointerSplashBoost;

    let x0 = 0;
    let z0 = 0;
    let vx = 0;
    let vy = 0;
    let vz = 0;

    if (usePointerOrigin) {
      // Interactive splash crown bursting right where the cursor sweeps over the water!
      const ptrR = Math.hypot(ptrX, ptrZ);
      const clampFactor = ptrR > 2.45 ? 2.45 / ptrR : 1.0;
      const cx = ptrX * clampFactor;
      const cz = ptrZ * clampFactor;

      const burstAngle = rng() * TWO_PI;
      const jitterR = 0.08 + rng() * 0.34;
      x0 = cx + Math.cos(burstAngle) * jitterR;
      z0 = cz + Math.sin(burstAngle) * jitterR;

      vy = (3.4 + rng() * 2.6) * (0.85 + surge * 0.32 + pointerSplashBoost * 0.25);
      const flightTime = (2.0 * vy) / gravity;
      const outSpeed = 0.55 + rng() * 1.55;
      vx = Math.cos(burstAngle) * outSpeed;
      vz = Math.sin(burstAngle) * outSpeed;

      // Ensure landing remains inside basin rim
      const endX = x0 + vx * flightTime;
      const endZ = z0 + vz * flightTime;
      const endR = Math.hypot(endX, endZ);
      if (endR > 2.75) {
        // Aim gently back toward basin interior
        const toCenterAngle = Math.atan2(-z0, -x0) + (rng() - 0.5) * 1.1;
        vx = Math.cos(toCenterAngle) * (0.8 + rng() * 1.1);
        vz = Math.sin(toCenterAngle) * (0.8 + rng() * 1.1);
      }
    } else {
      const src = sSource[i];
      if (src === 0) {
        // Vortex base eruption fountain leaping upward and outward along graceful parabolas
        const angle = rng() * TWO_PI;
        const r0 = 0.32 + rng() * 0.85;
        x0 = Math.cos(angle) * r0;
        z0 = Math.sin(angle) * r0;

        vy = (3.6 + rng() * 2.7) * (0.72 + energy * 0.28 + surge * 0.38);
        const flightTime = (2.0 * vy) / gravity;
        const maxOutVr = Math.max(0.32, (2.52 - r0) / Math.max(flightTime, 0.25));
        const vr = Math.min((0.72 + rng() * 1.28) * (1.0 + surge * 0.14), maxOutVr);
        const vTan = (0.42 + rng() * 0.85) * (1.0 + surge * 0.32);

        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);
        vx = cosA * vr - sinA * vTan;
        vz = sinA * vr + cosA * vTan;
      } else if (src === 1) {
        // 4 Spillway plunge-pool rebound splashes aligned with cascade plunge collars (r ~ 2.15)
        const quadAngle = (sQuadrant[i] * Math.PI) / 2.0 + (rng() - 0.5) * 0.42;
        const r0 = 1.92 + rng() * 0.46;
        const cosA = Math.cos(quadAngle);
        const sinA = Math.sin(quadAngle);
        x0 = cosA * r0;
        z0 = sinA * r0;

        vy = (2.7 + rng() * 2.15) * (0.76 + energy * 0.24 + surge * 0.34);
        // Rebound inward toward the pool center with graceful lateral splash fan
        const vInward = -(0.68 + rng() * 1.25);
        const vSide = (rng() - 0.5) * 1.25;
        vx = cosA * vInward - sinA * vSide;
        vz = sinA * vInward + cosA * vSide;
      } else {
        // Mid-basin wave-crest skipping arcs
        const angle = rng() * TWO_PI;
        const r0 = 0.85 + rng() * 1.65;
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);
        x0 = cosA * r0;
        z0 = sinA * r0;

        vy = (2.1 + rng() * 1.85) * (0.78 + energy * 0.22 + surge * 0.35);
        const flightTime = (2.0 * vy) / gravity;
        const targetR = 0.5 + rng() * 2.0;
        const targetAngle = angle + (0.35 + rng() * 0.85);
        const tx = Math.cos(targetAngle) * targetR;
        const tz = Math.sin(targetAngle) * targetR;
        vx = (tx - x0) / Math.max(flightTime, 0.35);
        vz = (tz - z0) / Math.max(flightTime, 0.35);
      }
    }

    sVelX[i] = vx;
    sVelY[i] = vy;
    sVelZ[i] = vz;

    if (prewarmFraction > 0) {
      const totalFlight = (2.0 * vy) / gravity;
      const t = prewarmFraction * totalFlight;
      sPosX[i] = x0 + vx * t;
      sPosY[i] = Math.max(WATER_SURFACE_Y, WATER_SURFACE_Y + vy * t - 0.5 * gravity * t * t);
      sPosZ[i] = z0 + vz * t;
      sVelY[i] = vy - gravity * t;
      sAge[i] = t;
      sRestTimer[i] = 0;
    } else {
      sPosX[i] = x0;
      sPosY[i] = WATER_SURFACE_Y;
      sPosZ[i] = z0;
      sAge[i] = 0;
      sRestTimer[i] = 0;
    }
  }

  for (let i = 0; i < MAX_SPLASH; i++) {
    const srcRoll = rng();
    sSource[i] = srcRoll < 0.48 ? 0 : srcRoll < 0.8 ? 1 : 2;
    sQuadrant[i] = i % 4;

    const sizeRoll = rng();
    sBaseScale[i] =
      sizeRoll < 0.2
        ? 0.044 + rng() * 0.024
        : sizeRoll < 0.6
          ? 0.028 + rng() * 0.018
          : 0.019 + rng() * 0.012;
    sStretchGain[i] = 0.16 + rng() * 0.1;

    // Pre-warm ~82% mid-flight so frame 0 is already rich with parabolic arcs
    const startResting = rng() < 0.18;
    respawnSplash(i, 1.0, 0.0, 0.0, 0, 0, startResting ? 0 : 0.06 + rng() * 0.86);
    if (startResting) {
      sRestTimer[i] = 0.05 + rng() * 0.55;
    }

    const cRoll = rng();
    const paletteIdx =
      cRoll < 0.34
        ? 0
        : cRoll < 0.62
          ? 1
          : cRoll < 0.82
            ? 2
            : cRoll < 0.94
              ? 3
              : 4;
    _tempColor.copy(DROPLET_PALETTE[paletteIdx]);
    _tempColor.multiplyScalar(0.94 + rng() * 0.14);
    splashMesh.setColorAt(i, _tempColor);
  }
  if (splashMesh.instanceColor) {
    splashMesh.instanceColor.needsUpdate = true;
  }

  let activeOrbitalCount = ORBITAL_COUNTS[ctx.quality];
  let activeSplashCount = SPLASH_COUNTS[ctx.quality];
  orbitalMesh.count = activeOrbitalCount;
  splashMesh.count = activeSplashCount;

  group.add(orbitalMesh, splashMesh);

  let disposed = false;
  // Monotonic orbital clock & smoothed intensity/surge prevent phase jumps when Surge toggles
  let orbitalClock = 0;
  let smoothedIntensity = 1.0;
  let smoothedSurge = 0.0;

  const updateOrbitalGlobules = (
    count: number,
    time: number,
    phaseClock: number,
    speedMul: number,
    intensity: number,
    surge: number,
    pointerActive: boolean,
    pointerStrength: number,
    ptrX: number,
    ptrY: number,
    ptrZ: number,
  ): void => {
    const heightBoost = clamp(0.86 + intensity * 0.14 + surge * 0.13, 0.72, 1.14);
    const scaleBoost = clamp(0.35 + intensity * 0.65 + surge * 0.18, 0.2, 1.48);
    const radiusBoost = 1.0 + surge * 0.09;
    const wobbleBoost = 1.0 + surge * 0.55;

    for (let i = 0; i < count; i++) {
      const role = oRole[i];
      let x = 0;
      let y = 0;
      let z = 0;
      let vx = 0;
      let vy = 0;
      let vz = 0;
      let envelope = 1.0;

      if (role === 0) {
        // Ascending helical vortex streams driven by monotonic phaseClock (zero surge-toggle snap)
        const climb = oClimbSpeed[i];
        const u = fract(oPhase[i] + phaseClock * climb);

        const spanY = 4.65 * heightBoost;
        const bobPhase = time * oBobFreq[i] + oWobblePhase[i];
        const bobOffset = Math.sin(bobPhase) * oBobAmp[i] * 0.6;
        y = WATER_SURFACE_Y + 0.1 + u * spanY + bobOffset;

        // Vase/spout funnel curve: wide swirling base -> tight waist -> flaring curling crown
        const baseFlare = 0.78 * (1.0 - smoothstep(0.0, 0.42, u));
        const crestT = smoothstep(0.32, 0.96, u);
        const crestFlare = 0.98 * crestT * Math.sqrt(crestT);
        const radialWave = Math.sin(time * 1.9 + oWobblePhase[i] + u * 6.0) * 0.08;
        const r = clamp(
          (0.68 + baseFlare + crestFlare + oRadialJitter[i] + radialWave) * radiusBoost,
          ORBITAL_MIN_RADIUS,
          ORBITAL_MAX_RADIUS,
        );

        const orbitRate = oOrbitSpeed[i];
        const theta =
          oArmAngle[i] +
          u * oHelixTurns[i] * TWO_PI +
          phaseClock * orbitRate +
          oAzimuthJitter[i];

        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        x = cosT * r;
        z = sinT * r;

        const totalAngVel = (orbitRate + climb * oHelixTurns[i] * TWO_PI) * speedMul;
        vx = -sinT * r * totalAngVel;
        vz = cosT * r * totalAngVel;
        vy = climb * speedMul * spanY + Math.cos(bobPhase) * oBobFreq[i] * oBobAmp[i] * 0.6;

        // Seamless birth at vortex base and dissolution at upper crest
        envelope = smoothstep(0.0, 0.08, u) * (1.0 - smoothstep(0.88, 1.0, u));
      } else if (role === 1) {
        // Curling Crest Crown Jewels levitating around the upper hydro-vortex
        const orbitRate = oOrbitSpeed[i] * 0.85;
        const theta = oArmAngle[i] + phaseClock * orbitRate;
        const rWave = Math.sin(time * 0.9 + oAzimuthJitter[i]) * oRadialJitter[i];
        const r = clamp(
          (oBaseRadius[i] + rWave) * radiusBoost,
          ORBITAL_MIN_RADIUS + 0.08,
          ORBITAL_MAX_RADIUS - 0.1,
        );

        const bob1 = time * oBobFreq[i] + oPhase[i];
        const bob2 = time * oBobFreq[i] * 0.63 + oWobblePhase[i];
        y =
          oBaseY[i] * heightBoost +
          Math.sin(bob1) * oBobAmp[i] +
          Math.cos(bob2) * oBobAmp[i] * 0.45;

        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        x = cosT * r;
        z = sinT * r;

        const angVel = orbitRate * speedMul;
        vx = -sinT * r * angVel;
        vz = cosT * r * angVel;
        vy =
          Math.cos(bob1) * oBobFreq[i] * oBobAmp[i] -
          Math.sin(bob2) * oBobFreq[i] * 0.63 * oBobAmp[i] * 0.45;
      } else {
        // Outer Basin Rim Orbiters
        const orbitRate = oOrbitSpeed[i];
        const theta = oArmAngle[i] + phaseClock * orbitRate;
        const rWave = Math.cos(time * 0.75 + oAzimuthJitter[i]) * oRadialJitter[i];
        const r = clamp(
          oBaseRadius[i] + rWave + surge * 0.08,
          1.2,
          ORBITAL_MAX_RADIUS,
        );

        const bobPhase = time * oBobFreq[i] + oPhase[i];
        y =
          WATER_SURFACE_Y +
          0.25 +
          (oBaseY[i] - WATER_SURFACE_Y) * heightBoost +
          Math.sin(bobPhase) * oBobAmp[i];

        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        x = cosT * r;
        z = sinT * r;

        const angVel = orbitRate * speedMul;
        vx = -sinT * r * angVel;
        vz = cosT * r * angVel;
        vy = Math.cos(bobPhase) * oBobFreq[i] * oBobAmp[i];
      }

      // Interactive pointer magnetic vortex attraction & tangential swirl
      let pointerExcite = 0;
      if (pointerActive && pointerStrength > 0.001) {
        _toPointer.set(ptrX - x, ptrY - y, ptrZ - z);
        const distSq = _toPointer.lengthSq();
        if (distSq < 6.25 && distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const pull = smoothstep(2.5, 0.25, dist) * pointerStrength;
          pointerExcite = pull;
          const invDist = 1.0 / dist;
          const dx = _toPointer.x * invDist;
          const dy = _toPointer.y * invDist;
          const dz = _toPointer.z * invDist;

          // Pull gently toward pointer + add orbital swirl around pointer
          x += dx * pull * 0.42 - dz * pull * 0.34;
          y += dy * pull * 0.28 + pull * 0.24;
          z += dz * pull * 0.42 + dx * pull * 0.34;

          vx += dx * pull * 1.4 - dz * pull * 2.1;
          vy += dy * pull * 0.9 + pull * 0.8;
          vz += dz * pull * 1.4 + dx * pull * 2.1;
        }
      }

      // Keep strictly inside the Water spatial envelope
      const finalR = Math.hypot(x, z);
      if (finalR > ORBITAL_MAX_RADIUS) {
        const invR = ORBITAL_MAX_RADIUS / finalR;
        x *= invR;
        z *= invR;
      }
      y = clamp(y, ORBITAL_MIN_Y, ORBITAL_MAX_Y);

      // Volume-conserving Rayleigh mode-2 capillary surface-tension wobble
      const wArg = time * oWobbleFreq[i] + oWobblePhase[i];
      const wobble =
        Math.sin(wArg) * oWobbleAmp[i] * wobbleBoost * (1.0 + pointerExcite * 0.65);
      const wobbleCross =
        Math.cos(wArg * 0.73 + oWobblePhase[i] * 1.4) * oWobbleAmp[i] * 0.5;

      const speedSq = vx * vx + vy * vy + vz * vz;
      const speed = speedSq > 1e-8 ? Math.sqrt(speedSq) : 0;
      if (speed > 1e-4) {
        _velDir.set(vx / speed, vy / speed, vz / speed);
      } else {
        _velDir.set(0, 1, 0);
      }
      _quat.setFromUnitVectors(_upAxis, _velDir);

      const velElong = 1.0 + clamp(speed * 0.055, 0, 0.36);
      const syFactor = (1.0 + wobble) * velElong;
      const invSqrtSy = 1.0 / Math.sqrt(Math.max(syFactor, 0.4));
      const baseR = oBaseScale[i] * scaleBoost * envelope * (1.0 + pointerExcite * 0.16);

      _pos.set(x, y, z);
      _scale.set(
        baseR * (1.0 + wobbleCross) * invSqrtSy,
        baseR * syFactor,
        baseR * (1.0 - wobbleCross) * invSqrtSy,
      );
      _mat.compose(_pos, _quat, _scale);
      orbitalMesh.setMatrixAt(i, _mat);
    }

    orbitalMesh.instanceMatrix.needsUpdate = true;
  };

  const updateSplashArcs = (
    count: number,
    dt: number,
    intensity: number,
    surge: number,
    pointerSplashBoost: number,
    ptrX: number,
    ptrZ: number,
  ): void => {
    const scaleBoost = clamp(0.35 + intensity * 0.65 + surge * 0.22, 0.18, 1.5);
    const restSpeedMul = 1.0 + surge * 2.6 + pointerSplashBoost * 2.2;

    for (let i = 0; i < count; i++) {
      if (sRestTimer[i] > 0) {
        sRestTimer[i] -= dt * restSpeedMul;
        if (sRestTimer[i] <= 0) {
          respawnSplash(
            i,
            intensity,
            surge,
            pointerSplashBoost,
            ptrX,
            ptrZ,
            0,
          );
        } else {
          _pos.set(0, WATER_SURFACE_Y, 0);
          _quat.identity();
          _scale.set(0, 0, 0);
          _mat.compose(_pos, _quat, _scale);
          splashMesh.setMatrixAt(i, _mat);
          continue;
        }
      }

      if (dt > 0) {
        sAge[i] += dt;

        // Subtle central hydro-vortex swirl pull while near the spout column
        const px = sPosX[i];
        const pz = sPosZ[i];
        const rSq = px * px + pz * pz;
        if (rSq > 0.04 && rSq < 2.25) {
          const swirlFactor = (1.0 - rSq / 2.25) * (0.45 + surge * 0.85) * dt;
          sVelX[i] -= pz * swirlFactor;
          sVelZ[i] += px * swirlFactor;
        }

        // Crisp parabolic gravity integration
        sVelY[i] -= sGravity[i] * dt;
        sPosX[i] += sVelX[i] * dt;
        sPosY[i] += sVelY[i] * dt;
        sPosZ[i] += sVelZ[i] * dt;

        const newRSq = sPosX[i] * sPosX[i] + sPosZ[i] * sPosZ[i];
        const splashedDown = sPosY[i] <= WATER_SURFACE_Y && sVelY[i] < 0;
        const outOfBasin = newRSq > BASIN_MAX_RADIUS * BASIN_MAX_RADIUS;

        if (splashedDown || outOfBasin) {
          // Brief organic rest pause before the next splash leaps out (vanishes during Surge!)
          const calmPause = (0.04 + rng() * 0.36) * (1.0 - 0.88 * surge);
          const effectivePause = calmPause * (1.0 - 0.65 * pointerSplashBoost);
          if (effectivePause <= 0.015) {
            respawnSplash(
              i,
              intensity,
              surge,
              pointerSplashBoost,
              ptrX,
              ptrZ,
              0,
            );
          } else {
            sRestTimer[i] = effectivePause;
            _pos.set(0, WATER_SURFACE_Y, 0);
            _quat.identity();
            _scale.set(0, 0, 0);
            _mat.compose(_pos, _quat, _scale);
            splashMesh.setMatrixAt(i, _mat);
            continue;
          }
        }
      }

      const x = sPosX[i];
      const y = clamp(sPosY[i], WATER_SURFACE_Y, ORBITAL_MAX_Y);
      const z = sPosZ[i];
      const vx = sVelX[i];
      const vy = sVelY[i];
      const vz = sVelZ[i];

      const speedSq = vx * vx + vy * vy + vz * vz;
      const speed = speedSq > 1e-8 ? Math.sqrt(speedSq) : 0;
      if (speed > 1e-4) {
        _velDir.set(vx / speed, vy / speed, vz / speed);
      } else {
        _velDir.set(0, 1, 0);
      }
      _quat.setFromUnitVectors(_upAxis, _velDir);

      // Smooth emergence & splash-reentry transition right at y = WATER_SURFACE_Y
      const emerge = smoothstep(0.0, 0.055, sAge[i]);
      const surfaceFade = smoothstep(0.0, 0.14, y - WATER_SURFACE_Y);
      const lifeEnvelope = Math.min(emerge, Math.max(surfaceFade, sVelY[i] > 0 ? emerge : 0));

      // Sleek velocity-aligned teardrop stretch (rounds back out at parabolic apex!)
      const elongation = 1.0 + clamp(speed * sStretchGain[i], 0, 1.38);
      const radialSqueeze = 1.0 / Math.sqrt(elongation);
      const rSize = sBaseScale[i] * scaleBoost * lifeEnvelope;

      _pos.set(x, y, z);
      _scale.set(rSize * radialSqueeze, rSize * elongation, rSize * radialSqueeze);
      _mat.compose(_pos, _quat, _scale);
      splashMesh.setMatrixAt(i, _mat);
    }

    splashMesh.instanceMatrix.needsUpdate = true;
  };

  // Populate ALL allocated instances cleanly on creation so quality upgrades never flash uninitialized matrices
  updateOrbitalGlobules(MAX_ORBITAL, 0, 0, 1.0, 1.0, 0.0, false, 0, 0, 1.5, 0);
  updateSplashArcs(MAX_SPLASH, 0, 1.0, 0.0, 0, 0, 0);

  const setQuality = (quality: QualityTier): void => {
    if (disposed) return;
    activeOrbitalCount = ORBITAL_COUNTS[quality];
    activeSplashCount = SPLASH_COUNTS[quality];
    orbitalMesh.count = activeOrbitalCount;
    splashMesh.count = activeSplashCount;
  };

  const update = (state: ElementUpdateState): void => {
    if (disposed) return;

    const dt = clamp(state.dt, 0, 0.05);
    const targetIntensity = clamp(state.intensity, 0, 2.0);
    const targetSurge = clamp(state.surge, 0, 1.0);
    const damp = dt > 0 ? 1.0 - Math.exp(-dt * 7.5) : 1.0;

    smoothedIntensity += (targetIntensity - smoothedIntensity) * damp;
    smoothedSurge += (targetSurge - smoothedSurge) * damp;

    const speedMul = 0.65 + smoothedIntensity * 0.35 + smoothedSurge * 0.85;
    orbitalClock += dt * speedMul;

    orbitalUniforms.uDropSurge.value = smoothedSurge;
    orbitalUniforms.uDropIntensity.value = smoothedIntensity;
    splashUniforms.uDropSurge.value = smoothedSurge;
    splashUniforms.uDropIntensity.value = smoothedIntensity;

    // Convert world pointer position into Water local space without allocation
    let pointerActive = false;
    let pointerStrength = 0;
    let pointerSplashBoost = 0;
    let ptrX = 0;
    let ptrY = 1.5;
    let ptrZ = 0;

    if (state.pointer.active && state.pointer.strength > 0.001) {
      const anchor = group.parent ? group.parent.position : ELEMENT_ANCHORS.water;
      _localPointer.copy(state.pointer.worldPos).sub(anchor);
      const ptrHorizDist = Math.hypot(_localPointer.x, _localPointer.z);

      if (ptrHorizDist < 4.5 && _localPointer.y > -0.5 && _localPointer.y < 7.0) {
        pointerActive = true;
        const prox = smoothstep(4.5, 1.2, ptrHorizDist);
        pointerStrength = clamp(state.pointer.strength * prox, 0, 1);
        pointerSplashBoost =
          state.pointer.nearestElement === 'water'
            ? pointerStrength
            : pointerStrength * 0.65;
        ptrX = _localPointer.x;
        ptrY = clamp(_localPointer.y, ORBITAL_MIN_Y + 0.2, ORBITAL_MAX_Y - 0.3);
        ptrZ = _localPointer.z;
      }
    }

    updateOrbitalGlobules(
      activeOrbitalCount,
      state.time,
      orbitalClock,
      speedMul,
      smoothedIntensity,
      smoothedSurge,
      pointerActive,
      pointerStrength,
      ptrX,
      ptrY,
      ptrZ,
    );

    updateSplashArcs(
      activeSplashCount,
      dt,
      smoothedIntensity,
      smoothedSurge,
      pointerSplashBoost,
      ptrX,
      ptrZ,
    );
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    orbitalMesh.dispose();
    splashMesh.dispose();
    orbitalGeometry.dispose();
    splashGeometry.dispose();
    orbitalMaterial.dispose();
    splashMaterial.dispose();
    group.clear();
  };

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
