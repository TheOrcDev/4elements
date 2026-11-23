import * as THREE from 'three';
import { ELEMENT_ANCHORS } from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

interface EmberQualityCounts {
  readonly embers: number;
  readonly sparks: number;
}

const QUALITY_COUNTS: Record<QualityTier, EmberQualityCounts> = {
  balanced: { embers: 2100, sparks: 400 }, // 2,500 total
  high: { embers: 4400, sparks: 600 }, // 5,000 total
  ultra: { embers: 6700, sparks: 800 }, // 7,500 total
};

const MAX_EMBERS = QUALITY_COUNTS.ultra.embers;
const MAX_SPARKS = QUALITY_COUNTS.ultra.sparks;

const GOLDEN_RATIO = 0.6180339887498949;
const GOLDEN_ANGLE = 2.399963229728653;
const TWO_PI = Math.PI * 2.0;

/**
 * Deterministic PRNG so stratified particle prefixes [0..N] maintain
 * consistent spatial density and archetype mix across all QualityTiers.
 */
function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const EMBER_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uSimTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uPointScale;
uniform float uPixelRatio;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

attribute vec4 aSeed;
attribute float aPhase;
attribute float aSpeed;
attribute vec2 aRadius;
attribute float aSize;

varying float vAge;
varying float vTemp;
varying float vTwinkle;
varying float vArchetype;
varying float vRot;
varying float vAlpha;

void main() {
  float arch = aSeed.y;
  float isPinpoint = step(0.62, arch) * (1.0 - step(0.82, arch));
  float isAshCinder = step(0.82, arch);

  float age = fract(uSimTime * aSpeed + aPhase);
  float safeAge = max(age, 0.0001);

  float power = clamp(uIntensity + uSurge * 0.85, 0.0, 2.0);
  float visScale = smoothstep(0.0, 0.25, power) * mix(0.42, 1.06, clamp(power * 0.58, 0.0, 1.0));

  // Vertical thermal ascent from y = 0.4 up to y = 7.2 (slight lift during surge)
  float yStart = 0.4 + aSeed.z * 0.42;
  float maxRise = mix(5.85, 6.42, aSeed.w) * mix(0.86, 1.03, clamp(uIntensity, 0.2, 1.4)) + uSurge * 0.35;
  float heightFrac = pow(safeAge, 0.86);
  float y = clamp(yStart + heightFrac * maxRise, 0.4, 7.2 + uSurge * 0.35);

  // Coherent rising thermal helix with minor counter-eddy variation
  float spinDir = (aSeed.w > 0.14) ? 1.0 : -0.62;
  float turns = (1.65 + aSpeed * 4.4 + uSurge * 1.05) * pow(safeAge, 0.78);
  float theta = aSeed.x + turns * spinDir;

  // Radial chalice expansion from inner core (0.3) outward to spiral rim (3.4)
  // with subtle thermal pinch near the flame waist
  float flare = smoothstep(0.0, 0.92, age);
  float dPinch = (age - 0.16) / 0.14;
  float pinch = 1.0 - 0.15 * exp(-(dPinch * dPinch));
  float radius = clamp(mix(aRadius.x, aRadius.y, flare) * pinch * (1.0 + uSurge * 0.12), 0.28, 3.4);

  vec3 pos = vec3(cos(theta) * radius, y, sin(theta) * radius);

  // Divergence-free 3D curl-noise eddies growing organically with altitude
  vec3 curlCoord = pos * 0.44 + vec3(aSeed.z * 3.17, -uSimTime * 0.56, aSeed.w * 2.73);
  vec3 curl = curlNoise3(curlCoord);
  float turbAmp = smoothstep(0.02, 0.65, age) * mix(0.28, 0.64, aSeed.z) * (1.0 + uSurge * 0.42);
  pos += curl * vec3(turbAmp, turbAmp * 0.4, turbAmp);

  // Soft containment within the fire column envelope
  float horizR = length(pos.xz);
  if (horizR > 3.4) {
    pos.xz *= (3.4 / horizR);
  }
  pos.y = clamp(pos.y, 0.4, 7.2 + uSurge * 0.35);

  // Pointer thermal draft swirl & localized heat re-ignition
  float pointerHeat = 0.0;
  if (uPointerStrength > 0.001) {
    vec3 toEmber = pos - uLocalPointer;
    float pDist = length(toEmber);
    float pInf = (1.0 - smoothstep(0.15, 3.4, pDist)) * uPointerStrength;
    vec3 pDir = toEmber / max(pDist, 0.001);
    vec3 pSwirl = vec3(-pDir.z, 0.48, pDir.x);
    pos += (pSwirl * 0.72 + pDir * 0.36) * pInf * smoothstep(0.0, 0.18, age);
    pointerHeat = pInf * 0.34;
  }

  // Multi-frequency incandescent twinkle + crisp pinpoint glitter
  float tFreq1 = 5.2 + aSeed.w * 8.6;
  float tFreq2 = 10.8 + aSeed.z * 12.4;
  float twWave = 0.58
    + 0.27 * sin(uTime * tFreq1 + aSeed.x * 5.0)
    + 0.15 * cos(uTime * tFreq2 + aPhase * 19.0);
  float twinkle = clamp(twWave, 0.24, 1.0);
  float glitterWave = max(0.5 + 0.5 * sin(uTime * (11.5 + aSeed.w * 13.0) + aSeed.x * 11.0), 0.0001);
  float glitter = pow(glitterWave, 4.0);
  twinkle = mix(twinkle, clamp(twinkle + glitter * 0.58, 0.28, 1.38), isPinpoint);

  // Blackbody cooling: rich molten gold at birth (~0.76) -> fiery orange -> deep ruby cinder
  float baseCool = mix(0.76, 0.14, pow(safeAge, 0.68));
  baseCool = mix(baseCool, baseCool * 0.56, isAshCinder);
  baseCool = mix(baseCool, min(0.81, baseCool + 0.10), isPinpoint);
  float temp = clamp(baseCool + (twinkle - 0.62) * 0.15 + uSurge * 0.07 + pointerHeat * 0.65, 0.08, 0.82);

  // Smooth birth and burnout fade (gentler emergence so core flame stays crisp)
  float fadeIn = smoothstep(0.0, 0.14, age);
  float fadeOut = 1.0 - smoothstep(0.66, 1.0, age);
  float alpha = fadeIn * fadeOut * visScale;

  // Perspective-scaled point sprite size synced to drawing buffer height (~40% tighter for crisp pinpoints)
  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  float depth = max(-mvPosition.z, 0.5);
  float lifeSize = mix(0.80, 1.08, smoothstep(0.0, 0.24, age)) * mix(1.0, 0.54, smoothstep(0.64, 1.0, age));
  float surgeSize = 1.0 + uSurge * 0.15 + pointerHeat * 0.22;
  float pxSize = (aSize * lifeSize * surgeSize * uPointScale * 2.0) / depth;

  gl_PointSize = (alpha > 0.002)
    ? clamp(pxSize, 1.4 * uPixelRatio, 24.0 * uPixelRatio)
    : 0.0;
  gl_Position = projectionMatrix * mvPosition;

  vAge = age;
  vTemp = temp;
  vTwinkle = twinkle;
  vArchetype = arch;
  vRot = aSeed.x + uSimTime * (1.7 + aSeed.w * 4.2) * spinDir;
  vAlpha = alpha;
}
`;

const EMBER_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

varying float vAge;
varying float vTemp;
varying float vTwinkle;
varying float vArchetype;
varying float vRot;
varying float vAlpha;

void main() {
  if (vAlpha <= 0.002) {
    discard;
  }

  vec2 uv = gl_PointCoord - vec2(0.5, 0.5);
  float r = length(uv);
  if (r > 0.5) {
    discard;
  }

  float cs = cos(vRot);
  float sn = sin(vRot);
  vec2 ruv = vec2(uv.x * cs - uv.y * sn, uv.x * sn + uv.y * cs);

  float isPinpoint = step(0.62, vArchetype) * (1.0 - step(0.82, vArchetype));
  float isAshCinder = step(0.82, vArchetype);
  float isHotEmber = 1.0 - isPinpoint - isAshCinder;

  // Tight incandescent pinpoint core with restrained halo so embers twinkle crisply without hazing
  float r2 = r * r;
  float softHalo = exp(-r2 * 26.0);
  float hotCore = exp(-r2 * 72.0);

  // Crisp 4-point diamond spark star flare
  float dManhattan = abs(ruv.x) + abs(ruv.y);
  float starAxes =
    exp(-(abs(ruv.x) * 20.0 + abs(ruv.y) * 4.8)) +
    exp(-(abs(ruv.y) * 20.0 + abs(ruv.x) * 4.8));
  float diamondGlow = exp(-dManhattan * 7.2) * 0.64 + starAxes * 0.32;

  // Elongated tumbling charred cinder flake with hotter glowing edge
  vec2 cinderUv = vec2(ruv.x * 1.65, ruv.y * 0.86);
  float cr = length(cinderUv);
  float flakeBody = 1.0 - smoothstep(0.16, 0.42, cr);
  float flakeRim = smoothstep(0.06, 0.24, cr) * (1.0 - smoothstep(0.22, 0.44, cr));
  float cinderShape = flakeBody * 0.36 + flakeRim * 0.84;

  // Smooth circular sprite mask eliminating any quad edge artifact
  float edgeMask = 1.0 - smoothstep(0.30, 0.5, r);

  float emberShape = softHalo * 0.22 + hotCore * 0.78 + diamondGlow * 0.24;
  float pinpointShape = hotCore * 0.92 + diamondGlow * 0.72 + softHalo * 0.14;
  float ashShape = cinderShape * 0.72 + softHalo * 0.10;

  float shape =
    emberShape * isHotEmber +
    pinpointShape * isPinpoint +
    ashShape * isAshCinder;

  // Rich ruby-orange halo warming to saturated molten gold core (low blue prevents ACES whiteout)
  vec3 haloColor = blackbodyColor(clamp(vTemp * 0.74, 0.08, 0.66));
  vec3 coreColor = blackbodyColor(clamp(vTemp + 0.08, 0.12, 0.81));
  float coreMix = clamp(hotCore * 1.1 + diamondGlow * 0.32 * isPinpoint, 0.0, 1.0);
  vec3 baseColor = mix(haloColor, coreColor, coreMix) * vec3(1.06, 0.86, 0.36);

  // Restrained additive brightness (~42% cut) so overlapping embers stay jewel-sharp
  float archBoost = mix(0.58, 0.74, isPinpoint);
  archBoost = mix(archBoost, 0.44, isAshCinder);

  float energy = shape * edgeMask * vTwinkle * vAlpha * archBoost;
  vec3 finalColor = baseColor * energy;

  // Saturated ruby-orange/gold HDR cap tuned cleanly against bloom threshold (1.08)
  // AdditiveBlending uses (SRC_ALPHA, ONE), so output alpha = 1.0 to avoid squaring energy.
  finalColor = min(finalColor, vec3(1.48, 0.88, 0.28));

  gl_FragColor = vec4(finalColor, 1.0);
}
`;

const SPARK_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uSimTime;
uniform float uIntensity;
uniform float uSurge;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

attribute vec4 aSeed;
attribute float aPhase;
attribute float aSpeed;
attribute vec2 aRadius;
attribute vec2 aSize;

varying vec2 vUv;
varying float vAge;
varying float vTemp;
varying float vAlpha;
varying float vStrobe;

vec3 evalSparkPos(
  float age,
  vec4 seed,
  float speedAttr,
  vec2 radAttr,
  float surge,
  float simTime,
  vec3 localPtr,
  float ptrStrength
) {
  float safeAge = max(age, 0.0001);

  // Launch inside the blazing flame core & magma rim
  float y0 = 0.42 + seed.z * 0.92;

  // Energetic diagonal upward burst with aerodynamic drag & graceful late gravity arc
  float riseSpeed = mix(4.65, 6.75, seed.w) * (1.0 + surge * 0.32);
  float dragAge = 1.0 - exp(-safeAge * 2.15);
  float gravity = (1.1 + seed.z * 1.05) * safeAge * safeAge;
  float y = y0 + riseSpeed * dragAge - gravity;

  // Diagonal outward ejection from flame core (0.25..0.95) toward 1.3..3.4
  float radialT = pow(safeAge, 0.68);
  float r = mix(radAttr.x, radAttr.y * (1.0 + surge * 0.14), radialT);
  r = clamp(r, 0.24, 3.45);

  // Rapid swirling burst whip
  float spinDir = (seed.w > 0.22) ? 1.0 : -0.75;
  float theta = seed.x + (1.2 + speedAttr * 0.85 + surge * 0.65) * pow(safeAge, 0.84) * spinDir;

  vec3 pos = vec3(cos(theta) * r, y, sin(theta) * r);

  // High-frequency curl-noise crackling deflection along trajectory
  vec3 curlCoord = pos * 0.72 + vec3(seed.z * 4.31, -simTime * 1.25, seed.w * 3.71);
  vec3 crackle = curlNoise3(curlCoord);
  float crackleAmp = smoothstep(0.0, 0.35, age) * (0.22 + seed.z * 0.25) * (1.0 + surge * 0.42);
  pos += crackle * vec3(crackleAmp, crackleAmp * 0.36, crackleAmp);

  // Pointer interaction: explosive thermal scatter & whipping updraft
  if (ptrStrength > 0.001) {
    vec3 toSpark = pos - localPtr;
    float pDist = length(toSpark);
    float pInf = (1.0 - smoothstep(0.15, 3.6, pDist)) * ptrStrength;
    vec3 pDir = toSpark / max(pDist, 0.001);
    vec3 pSwirl = vec3(-pDir.z, 0.62, pDir.x);
    pos += (pDir * 0.82 + pSwirl * 0.6) * pInf * smoothstep(0.0, 0.16, age);
  }

  return pos;
}

void main() {
  vUv = uv;

  float cycleClock = uSimTime * aSpeed + aPhase;
  float cycleIdx = floor(cycleClock);
  float age = fract(cycleClock);
  float safeAge = max(age, 0.0001);

  // Per-cycle crackling burst volley gating:
  // ~62% of sparks fire steadily at baseline, while surge & pointer unleash the full reserve!
  float burstRand = fract(sin(cycleIdx * 127.1 + aSeed.x * 311.7) * 43758.5453);
  float power = clamp(uIntensity + uSurge * 0.9, 0.0, 2.0);
  float activityLevel =
    clamp(0.58 * clamp(uIntensity, 0.1, 1.3) + uSurge * 0.62 + uPointerStrength * 0.48, 0.0, 1.22);
  float activeMask = smoothstep(
    aSeed.y - 0.08,
    aSeed.y + 0.08,
    activityLevel + (burstRand - 0.42) * 0.26
  );
  float visScale = smoothstep(0.0, 0.25, power) * activeMask;

  if (visScale <= 0.005) {
    vAge = age;
    vTemp = 0.0;
    vAlpha = 0.0;
    vStrobe = 0.0;
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }

  // Evaluate instantaneous 3D position and exact finite-difference tangent velocity
  float dtStep = 0.014;
  vec3 p0 = evalSparkPos(age, aSeed, aSpeed, aRadius, uSurge, uSimTime, uLocalPointer, uPointerStrength);
  vec3 p1 = evalSparkPos(age + dtStep, aSeed, aSpeed, aRadius, uSurge, uSimTime, uLocalPointer, uPointerStrength);
  vec3 localVel = (p1 - p0) / dtStep;

  vec3 worldPos = (modelMatrix * vec4(p0, 1.0)).xyz;
  vec3 worldVel = (modelMatrix * vec4(localVel, 0.0)).xyz;
  float speedMag = length(worldVel);
  vec3 worldTangent = (speedMag > 0.0001) ? (worldVel / speedMag) : vec3(0.0, 1.0, 0.0);

  // View-aligned cylindrical streak basis around worldTangent
  vec3 toCamVec = cameraPosition - worldPos;
  float camDist = length(toCamVec);
  vec3 toCam = (camDist > 0.0001) ? (toCamVec / camDist) : vec3(0.0, 0.0, 1.0);

  vec3 sideRaw = cross(worldTangent, toCam);
  float sideLen = length(sideRaw);
  vec3 fallbackAxis = (abs(worldTangent.y) > 0.9) ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 fallbackSide = cross(worldTangent, fallbackAxis);
  float fbLen = length(fallbackSide);
  vec3 side = (sideLen > 0.001) ? (sideRaw / sideLen) : (fallbackSide / max(fbLen, 0.0001));

  // Velocity-driven streak length with smooth birth/burnout taper & surge boost
  float lifeStretch =
    mix(0.62, 1.0, smoothstep(0.0, 0.15, age)) *
    mix(1.0, 0.42, smoothstep(0.55, 1.0, age));
  float streakLen = clamp(
    speedMag * 0.044 * aSize.x * lifeStretch * (1.0 + uSurge * 0.45 + uPointerStrength * 0.25),
    0.10,
    0.68
  );

  // Razor-sleek width with subtle distance preservation & foreshortening compensation
  float viewAlign = abs(dot(worldTangent, toCam));
  float distBoost = 1.0 + camDist * 0.014;
  float streakWidth =
    0.0145 * aSize.y * distBoost * (1.0 + uSurge * 0.16 + uPointerStrength * 0.12) * (1.0 + viewAlign * 0.42);

  vec3 finalWorld =
    worldPos +
    side * (position.x * streakWidth) +
    worldTangent * (position.y * streakLen);

  gl_Position = projectionMatrix * viewMatrix * vec4(finalWorld, 1.0);

  // Rapid gold-to-ruby cooling along flight + crackling strobe
  float fadeIn = smoothstep(0.0, 0.06, age);
  float fadeOut = 1.0 - smoothstep(0.62, 1.0, age);
  float strobe = 0.70 + 0.30 * sin(uTime * (22.0 + aSeed.w * 20.0) + aSeed.x * 13.0 + cycleIdx * 5.0);

  vAge = age;
  vTemp = clamp(mix(0.82, 0.24, pow(safeAge, 0.75)) + uSurge * 0.05 + uPointerStrength * 0.04, 0.18, 0.84);
  vAlpha = fadeIn * fadeOut * visScale * mix(0.76, 1.05, clamp(uSurge + uPointerStrength * 0.5, 0.0, 1.0));
  vStrobe = strobe;
}
`;

const SPARK_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

varying vec2 vUv;
varying float vAge;
varying float vTemp;
varying float vAlpha;
varying float vStrobe;

void main() {
  if (vAlpha <= 0.002) {
    discard;
  }

  // vUv.x across width [0..1], vUv.y along velocity [0 = trailing tail .. 1 = blazing head]
  float dx = abs(vUv.x - 0.5) * 2.0;

  // Sleek diamond-needle profile: widest hot head near vUv.y = 0.78, slender tapering wake
  float headCap = 1.0 - smoothstep(0.76, 1.0, vUv.y);
  float tailTaper = pow(max(vUv.y, 0.0001), 0.65);
  float halfProfile = max(headCap * tailTaper, 0.008);
  float normX = dx / halfProfile;

  // Incandescent core filament along velocity spine
  float filament = exp(-(normX * normX) * 5.2);

  // Blazing diamond spark head at leading tip (0.5, 0.80)
  vec2 headVec = vec2((vUv.x - 0.5) * 2.6, (vUv.y - 0.80) * 5.6);
  float headHot = exp(-dot(headVec, headVec) * 2.8);

  // Soft quad boundary fade so edges never clip
  float uvMask =
    (1.0 - smoothstep(0.72, 1.0, dx)) *
    smoothstep(0.0, 0.08, vUv.y) *
    (1.0 - smoothstep(0.90, 1.0, vUv.y));

  // Leading head burns saturated molten gold; trailing wake cools into deep ruby-orange
  float localTemp = clamp(
    vTemp * mix(0.38, 1.02, pow(max(vUv.y, 0.0001), 0.72)) + headHot * 0.10,
    0.10,
    0.84
  );
  vec3 col = blackbodyColor(localTemp) * vec3(1.05, 0.86, 0.40);

  float energy = (filament * mix(0.28, 0.88, vUv.y) + headHot * 0.78) * uvMask * vAlpha * vStrobe;
  vec3 finalColor = min(col * energy * 0.68, vec3(1.55, 0.94, 0.32));

  // AdditiveBlending uses (SRC_ALPHA, ONE), so output alpha = 1.0 to preserve spark wakes linearly.
  gl_FragColor = vec4(finalColor, 1.0);
}
`;

export function createFireEmbers(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'fire-embers';

  const rand = createSeededRandom(0x46495245); // 'FIRE'

  // ---------------------------------------------------------------------------
  // System 1: Swirling Glowing Embers, Pinpoint Sparks & Tumbling Ash Cinders
  // ---------------------------------------------------------------------------
  const emberGeometry = new THREE.BufferGeometry();
  const emberPositions = new Float32Array(MAX_EMBERS * 3);
  const emberSeeds = new Float32Array(MAX_EMBERS * 4);
  const emberPhases = new Float32Array(MAX_EMBERS);
  const emberSpeeds = new Float32Array(MAX_EMBERS);
  const emberRadii = new Float32Array(MAX_EMBERS * 2);
  const emberSizes = new Float32Array(MAX_EMBERS);

  for (let i = 0; i < MAX_EMBERS; i++) {
    // Stratified azimuth & phase so any prefix [0..N] stays lush and balanced
    const azimuth = ((i * GOLDEN_ANGLE) % TWO_PI) + (rand() - 0.5) * 0.45;
    const phase = (i * GOLDEN_RATIO + rand() * 0.08) % 1.0;

    // Stratified archetype selector:
    // [0.00..0.62) hot incandescent embers
    // [0.62..0.82) blazing diamond pinpoint sparks
    // [0.82..1.00) slow-tumbling glowing ash cinders
    const arch = ((i * 0.38196601125 + rand() * 0.12) % 1.0 + 1.0) % 1.0;
    const seedZ = rand();
    const seedW = rand();

    const isPinpoint = arch >= 0.62 && arch < 0.82;
    const isAshCinder = arch >= 0.82;

    // Varied lifetimes: fast pinpoint sparks, mid embers, slow drifting ash cinders
    let speed: number;
    let startR: number;
    let endR: number;
    let size: number;

    if (isPinpoint) {
      speed = 0.24 + rand() * 0.14;
      startR = 0.28 + Math.pow(rand(), 1.3) * 0.85;
      endR = 0.7 + rand() * 1.95;
      size = 0.058 + rand() * 0.050;
    } else if (isAshCinder) {
      speed = 0.12 + rand() * 0.09;
      startR = 0.55 + rand() * 1.0;
      endR = 1.45 + rand() * 1.95; // up to 3.4m outer drift
      size = 0.088 + rand() * 0.074;
    } else {
      speed = 0.16 + rand() * 0.15;
      startR = 0.30 + Math.pow(rand(), 1.25) * 1.12;
      endR = 0.82 + rand() * 2.55; // up to 3.37m
      size = 0.066 + rand() * 0.070;
    }

    const i3 = i * 3;
    emberPositions[i3] = Math.cos(azimuth) * startR;
    emberPositions[i3 + 1] = 0.4 + phase * 6.8;
    emberPositions[i3 + 2] = Math.sin(azimuth) * startR;

    const i4 = i * 4;
    emberSeeds[i4] = azimuth;
    emberSeeds[i4 + 1] = arch;
    emberSeeds[i4 + 2] = seedZ;
    emberSeeds[i4 + 3] = seedW;

    emberPhases[i] = phase;
    emberSpeeds[i] = speed;

    const i2 = i * 2;
    emberRadii[i2] = startR;
    emberRadii[i2 + 1] = endR;

    emberSizes[i] = size;
  }

  emberGeometry.setAttribute('position', new THREE.BufferAttribute(emberPositions, 3));
  emberGeometry.setAttribute('aSeed', new THREE.BufferAttribute(emberSeeds, 4));
  emberGeometry.setAttribute('aPhase', new THREE.BufferAttribute(emberPhases, 1));
  emberGeometry.setAttribute('aSpeed', new THREE.BufferAttribute(emberSpeeds, 1));
  emberGeometry.setAttribute('aRadius', new THREE.BufferAttribute(emberRadii, 2));
  emberGeometry.setAttribute('aSize', new THREE.BufferAttribute(emberSizes, 1));

  // Enclose the full rising ember column so frustum culling is accurate and never pops
  emberGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.9, 0), 5.8);

  const initDrawingSize = new THREE.Vector2();
  ctx.renderer.getDrawingBufferSize(initDrawingSize);
  const initPixelRatio = Math.max(ctx.renderer.getPixelRatio(), 1.0);
  const initPointScale = Math.max(initDrawingSize.y * 0.5, 360.0);

  const emberUniforms = {
    uTime: { value: 0.0 },
    uSimTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uPointScale: { value: initPointScale },
    uPixelRatio: { value: initPixelRatio },
    uLocalPointer: { value: new THREE.Vector3(0, 2.0, 0) },
    uPointerStrength: { value: 0.0 },
  };

  const emberMaterial = new THREE.ShaderMaterial({
    uniforms: emberUniforms,
    vertexShader: EMBER_VERTEX_SHADER,
    fragmentShader: EMBER_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
  });

  const emberPoints = new THREE.Points(emberGeometry, emberMaterial);
  emberPoints.name = 'fire-swirling-embers';
  emberPoints.renderOrder = 0;
  group.add(emberPoints);

  // ---------------------------------------------------------------------------
  // System 2: Velocity-Stretched High-Speed Crackling Fire Sparks (InstancedMesh)
  // ---------------------------------------------------------------------------
  const sparkGeometry = new THREE.PlaneGeometry(1, 1, 1, 1);

  const sparkSeeds = new Float32Array(MAX_SPARKS * 4);
  const sparkPhases = new Float32Array(MAX_SPARKS);
  const sparkSpeeds = new Float32Array(MAX_SPARKS);
  const sparkRadii = new Float32Array(MAX_SPARKS * 2);
  const sparkSizes = new Float32Array(MAX_SPARKS * 2);

  for (let i = 0; i < MAX_SPARKS; i++) {
    const azimuth = ((i * GOLDEN_ANGLE) % TWO_PI) + (rand() - 0.5) * 0.35;
    // Stratified burst activation threshold across [0..1) so surge/pointer reserve
    // sparks scale proportionally at every QualityTier
    const burstThreshold = ((i * GOLDEN_RATIO + rand() * 0.07) % 1.0 + 1.0) % 1.0;

    // Slight burst volley clustering mixed with uniform temporal spread
    const volleyBase = Math.floor((i % 16) / 2) / 8.0;
    const phase = (volleyBase + rand() * 0.22 + i * 0.137) % 1.0;
    const speed = 0.58 + rand() * 0.72;

    const startR = 0.22 + Math.pow(rand(), 1.3) * 0.72;
    const endR = 1.35 + rand() * 2.05; // diagonal burst out toward 3.4m

    const i4 = i * 4;
    sparkSeeds[i4] = azimuth;
    sparkSeeds[i4 + 1] = burstThreshold;
    sparkSeeds[i4 + 2] = rand();
    sparkSeeds[i4 + 3] = rand();

    sparkPhases[i] = phase;
    sparkSpeeds[i] = speed;

    const i2 = i * 2;
    sparkRadii[i2] = startR;
    sparkRadii[i2 + 1] = endR;

    sparkSizes[i2] = 0.78 + rand() * 0.72; // streak length scale
    sparkSizes[i2 + 1] = 0.78 + rand() * 0.52; // streak width scale
  }

  sparkGeometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(sparkSeeds, 4));
  sparkGeometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(sparkPhases, 1));
  sparkGeometry.setAttribute('aSpeed', new THREE.InstancedBufferAttribute(sparkSpeeds, 1));
  sparkGeometry.setAttribute('aRadius', new THREE.InstancedBufferAttribute(sparkRadii, 2));
  sparkGeometry.setAttribute('aSize', new THREE.InstancedBufferAttribute(sparkSizes, 2));
  sparkGeometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.9, 0), 5.8);

  const sparkUniforms = {
    uTime: { value: 0.0 },
    uSimTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uLocalPointer: { value: new THREE.Vector3(0, 2.0, 0) },
    uPointerStrength: { value: 0.0 },
  };

  const sparkMaterial = new THREE.ShaderMaterial({
    uniforms: sparkUniforms,
    vertexShader: SPARK_VERTEX_SHADER,
    fragmentShader: SPARK_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });

  const sparkMesh = new THREE.InstancedMesh(sparkGeometry, sparkMaterial, MAX_SPARKS);
  sparkMesh.name = 'fire-streaking-sparks';
  sparkMesh.renderOrder = 1;

  // Initialize instance matrices once to identity; all spark motion runs 100% on the GPU
  const identityMatrix = new THREE.Matrix4();
  for (let i = 0; i < MAX_SPARKS; i++) {
    sparkMesh.setMatrixAt(i, identityMatrix);
  }
  sparkMesh.instanceMatrix.needsUpdate = true;
  sparkMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.9, 0), 5.8);
  group.add(sparkMesh);

  // ---------------------------------------------------------------------------
  // Runtime State & Scratch Buffers (zero per-frame allocations)
  // ---------------------------------------------------------------------------
  const tmpLocalPointer = new THREE.Vector3();
  const tmpDrawingSize = new THREE.Vector2();

  let currentQuality: QualityTier = ctx.quality;
  let emberSimTime = 0.0;
  let sparkSimTime = 0.0;
  let smoothedPointerStrength = 0.0;
  let disposed = false;

  function applyQuality(quality: QualityTier): void {
    const counts = QUALITY_COUNTS[quality];
    emberGeometry.setDrawRange(0, counts.embers);
    sparkMesh.count = counts.sparks;
    currentQuality = quality;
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
    const intensity = Math.max(state.intensity, 0.0);
    const surge = Math.max(state.surge, 0.0);

    // Smoothly accumulated GPU clocks prevent phase jumps when intensity or surge changes
    emberSimTime += dt * (0.74 + 0.30 * intensity + 0.88 * surge);
    sparkSimTime += dt * (0.86 + 0.34 * intensity + 1.18 * surge);

    // Convert world pointer to local Fire coordinates with smooth physical damping
    tmpLocalPointer.copy(state.pointer.worldPos).sub(ELEMENT_ANCHORS.fire);
    let targetPointerStrength = 0.0;
    if (state.pointer.active && state.pointer.strength > 0.001) {
      const distSq = tmpLocalPointer.lengthSq();
      if (distSq < 36.0) {
        const proximity = Math.max(0.0, 1.0 - Math.sqrt(distSq) / 6.0);
        const elementBoost = state.pointer.nearestElement === 'fire' ? 1.0 : 0.6;
        targetPointerStrength = Math.min(
          1.35,
          state.pointer.strength * (0.35 + 0.65 * proximity) * elementBoost
        );
      }
    }
    const damp = 1.0 - Math.exp(-dt * 8.5);
    smoothedPointerStrength += (targetPointerStrength - smoothedPointerStrength) * damp;

    // Sync point-sprite scale cleanly with current drawing buffer & pixel ratio
    ctx.renderer.getDrawingBufferSize(tmpDrawingSize);
    const pixelRatio = Math.max(ctx.renderer.getPixelRatio(), 1.0);
    const pointScale = Math.max(tmpDrawingSize.y * 0.5, 360.0);

    // Update Ember uniforms
    emberUniforms.uTime.value = state.time;
    emberUniforms.uSimTime.value = emberSimTime;
    emberUniforms.uIntensity.value = intensity;
    emberUniforms.uSurge.value = surge;
    emberUniforms.uPointScale.value = pointScale;
    emberUniforms.uPixelRatio.value = pixelRatio;
    emberUniforms.uLocalPointer.value.copy(tmpLocalPointer);
    emberUniforms.uPointerStrength.value = smoothedPointerStrength;

    // Update Velocity-Stretched Spark uniforms
    sparkUniforms.uTime.value = state.time;
    sparkUniforms.uSimTime.value = sparkSimTime;
    sparkUniforms.uIntensity.value = intensity;
    sparkUniforms.uSurge.value = surge;
    sparkUniforms.uLocalPointer.value.copy(tmpLocalPointer);
    sparkUniforms.uPointerStrength.value = smoothedPointerStrength;
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    group.clear();
    emberGeometry.dispose();
    emberMaterial.dispose();
    sparkMesh.dispose();
    sparkGeometry.dispose();
    sparkMaterial.dispose();
  }

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
