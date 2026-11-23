import * as THREE from 'three';
import { ELEMENT_ANCHORS, WATER_SURFACE_Y } from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

interface TierCounts {
  readonly spray: number;
  readonly mist: number;
  readonly bubbles: number;
}

// Total GPU particles scale strictly with QualityTier:
// balanced = 2200, high = 4500, ultra = 6800
const QUALITY_COUNTS: Record<QualityTier, TierCounts> = {
  balanced: { spray: 1380, mist: 70, bubbles: 750 },
  high: { spray: 2860, mist: 140, bubbles: 1500 },
  ultra: { spray: 4350, mist: 200, bubbles: 2250 },
};

const MAX_SPRAY = QUALITY_COUNTS.ultra.spray;
const MAX_MIST = QUALITY_COUNTS.ultra.mist;
const MAX_BUBBLES = QUALITY_COUNTS.ultra.bubbles;

const RENDER_ORDER_BUBBLES = 8;
const RENDER_ORDER_SPRAY = 14;

const BUBBLE_SURFACE_POP_Y = Math.min(WATER_SURFACE_Y - 0.02, 0.43);

// Reusable scratch vector to keep per-frame updates strictly allocation-free.
const _localPointer = new THREE.Vector3();

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createUnitBillboardGeometry(): THREE.InstancedBufferGeometry {
  const geo = new THREE.InstancedBufferGeometry();
  const positions = new Float32Array([
    -0.5, -0.5, 0.0,
     0.5, -0.5, 0.0,
     0.5,  0.5, 0.0,
    -0.5,  0.5, 0.0,
  ]);
  const uvs = new Float32Array([
    0.0, 0.0,
    1.0, 0.0,
    1.0, 1.0,
    0.0, 1.0,
  ]);
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);

  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

// ============================================================================
// SYSTEM 1A: Shimmering Sea-Spray Micro-Droplets (GPU Points, renderOrder 14)
// ============================================================================

const SPRAY_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

attribute vec4 aSprayA; // angle0, heightNorm, radialNorm, phase
attribute vec4 aSprayB; // speed, size, mode (0=crest,1=sheath,2=rim), seed

uniform float uTime;
uniform float uFlowClock;
uniform float uSwirlClock;
uniform float uIntensity;
uniform float uSurge;
uniform float uPixelRatio;
uniform vec3 uLocalPointer;
uniform float uPointerActive;
uniform float uPointerStrength;

varying float vAlpha;
varying float vTwinkle;
varying float vPrism;
varying float vHeightNorm;

void main() {
  float angle0 = aSprayA.x;
  float hNorm = aSprayA.y;
  float rNorm = aSprayA.z;
  float phase = aSprayA.w;

  float speed = aSprayB.x;
  float baseSize = aSprayB.y;
  float mode = aSprayB.z;
  float seed = aSprayB.w;

  float life = fract(phase + uFlowClock * speed);
  float lifePow = pow(max(life, 0.0001), 0.78);

  vec3 pos = vec3(0.0);

  if (mode < 0.5) {
    // Mode 0: Hydro-vortex crest spray swirling outward in iridescent arcs
    float startY = mix(2.55, 4.75, hNorm);
    float startR = mix(0.52, 1.38, rNorm);
    float swirlRate = 2.4 + 1.5 * speed + 0.35 * uSurge;
    float theta = angle0 + life * swirlRate + uSwirlClock * 0.48;

    float flareR = startR + mix(0.85, 1.85, seed) * lifePow * (0.90 + 0.22 * uSurge);
    float arcY = startY + (0.62 + 0.55 * seed + 0.38 * uSurge) * sin(life * 2.45) - 0.52 * life * life;

    pos = vec3(cos(theta) * flareR, arcY, sin(theta) * flareR);
    vec3 curl = curlNoise3(pos * 0.48 + vec3(0.0, -uTime * 0.42, seed * 3.1));
    pos += curl * (0.12 + 0.24 * life);
  } else if (mode < 1.5) {
    // Mode 1: Ascending hydro-vortex sheath micro-droplet sparkles
    float startY = mix(0.68, 3.15, hNorm);
    float startR = mix(0.42, 1.02, rNorm);
    float theta = angle0 + life * (4.4 + 1.8 * speed) + uSwirlClock * 0.68;

    float riseY = startY + life * mix(1.45, 2.55, seed) * (0.92 + 0.20 * uSurge);
    float funnelR = startR + pow(max(life, 0.0001), 1.15) * mix(0.68, 1.55, rNorm);

    pos = vec3(cos(theta) * funnelR, riseY, sin(theta) * funnelR);
    vec3 curl = curlNoise3(pos * 0.56 + vec3(seed * 2.3, -uTime * 0.55, 0.0));
    pos += curl * (0.08 + 0.18 * life);
  } else {
    // Mode 2: Rim & cascade plunge-pool effervescent spray fizz
    float startY = mix(0.52, 0.88, hNorm);
    float startR = mix(1.40, 3.05, rNorm);
    float driftDir = seed > 0.5 ? 1.0 : -1.0;
    float theta = angle0 + driftDir * life * (0.65 + 0.45 * speed) + uSwirlClock * 0.14;

    float liftY = startY + sin(life * 3.14159265) * mix(0.38, 1.28, seed) * (0.85 + 0.35 * uSurge);
    float rimR = startR + sin(life * 3.14159265 + seed * 6.2831853) * 0.22;

    pos = vec3(cos(theta) * rimR, liftY, sin(theta) * rimR);
    vec3 curl = curlNoise3(pos * 0.62 + vec3(0.0, -uTime * 0.30, seed * 4.7));
    pos += curl * (0.07 + 0.14 * life);
  }

  // Interactive hydrodynamic swirl around pointer
  if (uPointerActive > 0.5 && uPointerStrength > 0.001) {
    vec3 toP = pos - uLocalPointer;
    float dist = length(toP);
    float influence = (1.0 - smoothstep(0.15, 2.75, dist)) * uPointerStrength;
    if (influence > 0.001) {
      vec2 horiz = pos.xz - uLocalPointer.xz;
      float hLen = length(horiz);
      vec2 tang = hLen > 0.001 ? vec2(-horiz.y, horiz.x) / hLen : vec2(1.0, 0.0);
      pos.xz += tang * influence * 0.48;
      pos.y += influence * 0.42;
    }
  }

  // Enforce exact Sea-Spray spatial envelope: y in [0.5, 5.8], r in [0.4, 3.3]
  pos.y = clamp(pos.y, 0.50, 5.80);
  float rCur = length(pos.xz);
  if (rCur > 0.0001) {
    float rClamped = clamp(rCur, 0.40, 3.30);
    pos.xz *= rClamped / rCur;
  } else {
    pos.xz = vec2(0.40, 0.0);
  }

  // Smooth birth and evaporation envelope
  float fadeIn = smoothstep(0.0, 0.14, life);
  float fadeOut = 1.0 - smoothstep(0.68, 1.0, life);
  float lifeMask = fadeIn * fadeOut;

  // Multi-frequency specular droplet twinkle
  float twWave = 0.5 + 0.5 * sin(uTime * (5.2 + seed * 7.8) + seed * 53.7 + life * 9.4);
  float twinkle = pow(max(twWave, 0.0001), 4.2);

  vTwinkle = twinkle;
  vPrism = fract(seed * 3.7 + life * 0.55 + uTime * 0.16);
  vHeightNorm = clamp((pos.y - 0.50) / 5.30, 0.0, 1.0);
  vAlpha = lifeMask * clamp(uIntensity, 0.0, 1.65) * (0.42 + 0.58 * twinkle + 0.24 * uSurge);

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float depthDist = max(-mvPosition.z, 1.2);
  float twinkleScale = 0.85 + 0.52 * twinkle + 0.18 * uSurge;
  float lifeScale = 0.45 + 0.55 * sin(life * 3.14159265);
  float ptSize = baseSize * twinkleScale * lifeScale * uPixelRatio * (310.0 / depthDist);
  gl_PointSize = clamp(ptSize, 1.4 * uPixelRatio, 24.0 * uPixelRatio);
}
`;

const SPRAY_FRAGMENT_SHADER = /* glsl */ `
uniform float uSurge;

varying float vAlpha;
varying float vTwinkle;
varying float vPrism;
varying float vHeightNorm;

void main() {
  if (vAlpha <= 0.003) discard;

  vec2 p = gl_PointCoord - vec2(0.5);
  float r = length(p) * 2.0;
  if (r > 1.0) discard;

  // Crisp glossy micro-droplet core + soft halo
  float core = exp(-r * r * 7.2);
  float halo = (1.0 - smoothstep(0.12, 1.0, r)) * 0.28;

  // Delicate 4-ray diamond water glint during specular twinkle peak
  float glintH = exp(-abs(p.y) * 26.0) * exp(-abs(p.x) * 5.2);
  float glintV = exp(-abs(p.x) * 26.0) * exp(-abs(p.y) * 5.2);
  float starGlint = (glintH + glintV) * (1.0 - smoothstep(0.15, 1.0, r)) * vTwinkle * 0.58;

  // Cyan-silver sea spray palette warming gently toward crisp silver at crest
  vec3 aquaTint = vec3(0.32, 0.88, 1.0);
  vec3 silverTint = vec3(0.91, 0.98, 1.0);
  vec3 baseCol = mix(aquaTint, silverTint, 0.28 + 0.58 * vHeightNorm);

  // Subtle prismatic rainbow dispersion on bright sunlit twinkles
  vec3 prism = vec3(
    0.58 + 0.42 * cos(6.2831853 * (vPrism + 0.00)),
    0.62 + 0.38 * cos(6.2831853 * (vPrism + 0.28)),
    0.66 + 0.34 * cos(6.2831853 * (vPrism + 0.56))
  );
  vec3 sprayCol = mix(baseCol, mix(baseCol, prism, 0.42), vTwinkle);

  // Calibrated HDR boost: quiet spray stays clean, diamond glints catch delicate bloom
  float hdr = 0.78 + 0.92 * vTwinkle + 0.32 * uSurge;
  vec3 finalCol = sprayCol * hdr;

  float shape = core * 0.82 + halo + starGlint;
  float alpha = clamp(shape * vAlpha, 0.0, 0.96);
  if (alpha <= 0.002) discard;

  gl_FragColor = vec4(finalCol, alpha);
}
`;

// ============================================================================
// SYSTEM 1B: Backlit Iridescent Sea-Mist Wisps (GPU Instanced Quads, order 14)
// ============================================================================

const MIST_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

attribute vec4 aMistA; // angle0, baseRadius, baseY, phase
attribute vec4 aMistB; // speed, baseSize, rotSpeed, seed

uniform float uTime;
uniform float uFlowClock;
uniform float uOrbitClock;
uniform float uIntensity;
uniform float uSurge;
uniform vec3 uLocalPointer;
uniform float uPointerActive;
uniform float uPointerStrength;

varying vec2 vUv;
varying float vAlpha;
varying float vBacklight;
varying float vPrism;
varying float vApproxLocalY;
varying float vSeed;

void main() {
  vUv = uv;

  float angle0 = aMistA.x;
  float baseR = aMistA.y;
  float baseY = aMistA.z;
  float phase = aMistA.w;

  float speed = aMistB.x;
  float baseSize = aMistB.y;
  float rotSpeed = aMistB.z;
  float seed = aMistB.w;
  vSeed = seed;

  float life = fract(phase + uFlowClock * speed);
  float isUpperCrest = step(2.2, baseY);

  // Gentle orbital sea-breeze drift + buoyant rise (monotonic orbit clock)
  float orbitVel = mix(0.22, 0.58, isUpperCrest);
  float theta = angle0 + uOrbitClock * orbitVel * (seed > 0.35 ? 1.0 : -0.7) + life * mix(0.45, 1.35, isUpperCrest);
  float radialPulse = baseR + sin(life * 3.14159265) * mix(0.28, 0.62, isUpperCrest);
  float riseY = baseY + life * mix(0.55, 0.95, isUpperCrest) + sin(uTime * 0.65 + seed * 12.0) * 0.12;

  vec3 localCenter = vec3(cos(theta) * radialPulse, riseY, sin(theta) * radialPulse);
  vec3 drift = vec3(
    snoise3(localCenter * 0.42 + vec3(uTime * 0.14, 0.0, seed * 5.0)),
    snoise3(localCenter * 0.42 + vec3(3.7, uTime * 0.12, seed * 5.0)) * 0.45,
    snoise3(localCenter * 0.42 + vec3(7.1, 0.0, uTime * 0.14 + seed * 5.0))
  );
  localCenter += drift * (0.18 + 0.14 * life);

  // Pointer breeze dispersion
  if (uPointerActive > 0.5 && uPointerStrength > 0.001) {
    vec3 toP = localCenter - uLocalPointer;
    float dist = length(toP);
    float inf = (1.0 - smoothstep(0.25, 3.1, dist)) * uPointerStrength;
    if (inf > 0.001) {
      vec2 horiz = localCenter.xz - uLocalPointer.xz;
      float hLen = length(horiz);
      vec2 push = hLen > 0.001 ? horiz / hLen : vec2(1.0, 0.0);
      localCenter.xz += push * inf * 0.42;
      localCenter.y += inf * 0.25;
    }
  }

  // Keep mist center within [0.55, 5.55] vertically and [0.50, 3.25] radially
  localCenter.y = clamp(localCenter.y, 0.58, 5.55);
  float rCur = length(localCenter.xz);
  if (rCur > 0.0001) {
    localCenter.xz *= clamp(rCur, 0.50, 3.25) / rCur;
  }

  // Soft growth over lifetime + smooth quad rotation in view space
  float size = baseSize * (0.72 + 0.52 * life) * (0.94 + 0.16 * uSurge);
  float rot = seed * 6.2831853 + uTime * rotSpeed;
  float cs = cos(rot);
  float sn = sin(rot);
  vec2 quadOffset = vec2(
    position.x * cs - position.y * sn,
    position.x * sn + position.y * cs
  ) * size;

  vec4 mvCenter = modelViewMatrix * vec4(localCenter, 1.0);
  mvCenter.xy += quadOffset;
  gl_Position = projectionMatrix * mvCenter;

  // Approximate local Y at this quad vertex so mist fades cleanly above water surface
  vApproxLocalY = localCenter.y + quadOffset.y;

  // Backlighting proxy: stronger cyan-silver rim catch near central vortex & crown light
  float distToCore = length(localCenter - vec3(0.0, 2.4, 0.0));
  vBacklight = 1.0 - smoothstep(0.4, 3.8, distToCore);
  vPrism = fract(seed * 2.17 + uTime * 0.08 + life * 0.35);

  // Delicate gossamer lifecycle envelope
  float fadeIn = smoothstep(0.0, 0.28, life);
  float fadeOut = 1.0 - smoothstep(0.58, 1.0, life);
  float baseOpacity = mix(0.078, 0.055, isUpperCrest);
  vAlpha = fadeIn * fadeOut * baseOpacity * clamp(uIntensity, 0.0, 1.5) * (1.0 + 0.36 * uSurge);
}
`;

const MIST_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform sampler2D uSmokeMap;
uniform float uTime;
uniform float uSurge;

varying vec2 vUv;
varying float vAlpha;
varying float vBacklight;
varying float vPrism;
varying float vApproxLocalY;
varying float vSeed;

void main() {
  if (vAlpha <= 0.001) discard;

  // Prevent hard clipping lines where mist meets the water surface or basin rim
  float surfaceSoft = smoothstep(0.46, 0.78, vApproxLocalY);
  if (surfaceSoft <= 0.001) discard;

  vec2 centered = vUv - vec2(0.5);
  float radial = length(centered) * 2.0;
  if (radial >= 1.0) discard;

  // Organic curling mist distortion on smokePuff UVs
  vec2 flow = vec2(
    snoise2(vUv * 2.6 + vec2(uTime * 0.14, vSeed * 7.3)),
    snoise2(vUv * 2.6 + vec2(vSeed * 4.1, -uTime * 0.12))
  ) * 0.048;
  vec2 sampleUv = clamp(vUv + flow, vec2(0.01), vec2(0.99));

  vec4 tex = texture2D(uSmokeMap, sampleUv);
  float puffDensity = tex.a * dot(tex.rgb, vec3(0.333333));

  // Extra wispy FBM modulation + silky circular vignette
  float wispDetail = 0.65 + 0.35 * fbm2(vUv * 3.4 + vec2(uTime * 0.11, -uTime * 0.09) + vSeed * 5.0);
  float vignette = 1.0 - smoothstep(0.28, 1.0, radial);
  float mask = puffDensity * wispDetail * vignette * vignette;

  // Backlit silver-cyan sea mist with a whisper of prismatic opal sheen
  vec3 outerMist = vec3(0.18, 0.66, 0.88);
  vec3 backlitSilver = vec3(0.84, 0.97, 1.0);
  float topSheen = smoothstep(0.18, 0.88, vUv.y);
  vec3 mistCol = mix(outerMist, backlitSilver, clamp(vBacklight * 0.62 + topSheen * 0.42, 0.0, 1.0));

  vec3 opal = vec3(
    0.76 + 0.24 * cos(6.2831853 * (vPrism + 0.0)),
    0.84 + 0.16 * cos(6.2831853 * (vPrism + 0.30)),
    0.92 + 0.08 * cos(6.2831853 * (vPrism + 0.62))
  );
  mistCol = mix(mistCol, mistCol * opal * 1.12, 0.22);
  mistCol *= (0.88 + 0.22 * uSurge);

  float alpha = clamp(mask * vAlpha * surfaceSoft, 0.0, 0.24);
  if (alpha <= 0.001) discard;

  gl_FragColor = vec4(mistCol, alpha);
}
`;

// ============================================================================
// SYSTEM 2: Effervescent Underwater Bubble Columns (Instanced Quads, order 8)
// ============================================================================

const BUBBLE_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

attribute vec3 aOrigin; // baseX, baseY (0.08..0.32), baseZ
attribute vec4 aParams; // phase, speed, radiusSize, wobbleAmp
attribute vec3 aStyle;  // wobbleFreq, swirlBias, seed

uniform float uTime;
uniform float uFlowClock;
uniform float uIntensity;
uniform float uSurge;
uniform float uSurfaceY;
uniform vec3 uLocalPointer;
uniform float uPointerActive;
uniform float uPointerStrength;

varying vec2 vUv;
varying float vPopT;
varying float vDepthNorm;
varying float vSeed;
varying float vAlpha;

void main() {
  vUv = uv;

  float phase = aParams.x;
  float speed = aParams.y;
  float baseRadius = aParams.z;
  float wobbleAmp = aParams.w;

  float wobbleFreq = aStyle.x;
  float swirlBias = aStyle.y;
  float seed = aStyle.z;
  vSeed = seed;

  float life = fract(phase + uFlowClock * speed);

  // Buoyant ascent from contoured basin floor (0.08..0.33) cleanly up to surface pop line (0.43)
  float startY = clamp(aOrigin.y, 0.08, 0.33);
  float riseY = mix(startY, uSurfaceY, pow(max(life, 0.0001), 0.86));

  // Sinusoidal helical wobble as bubbles zig-zag upward through water
  float wobPhase = uTime * wobbleFreq + seed * 6.2831853 + life * 11.2;
  float wobEnvelope = wobbleAmp * (0.28 + 0.72 * life);
  vec2 wobble = vec2(
    sin(wobPhase),
    cos(wobPhase * 0.87 + 1.45)
  ) * wobEnvelope;

  vec3 localCenter = vec3(aOrigin.x + wobble.x, riseY, aOrigin.z + wobble.y);

  // Subtle underwater vortex current & gentle turbulent sway
  float rFromCenter = length(localCenter.xz);
  float vortexPull = (1.0 - smoothstep(0.15, 1.35, rFromCenter)) * swirlBias;
  if (vortexPull > 0.001) {
    float ang = life * (0.75 + 0.55 * uSurge) * vortexPull;
    float csV = cos(ang);
    float snV = sin(ang);
    localCenter.xz = vec2(
      localCenter.x * csV - localCenter.z * snV,
      localCenter.x * snV + localCenter.z * csV
    );
  }

  // Subtle 3D simplex underwater eddy
  vec2 eddy = vec2(
    snoise3(vec3(localCenter.xz * 1.4, uTime * 0.42 + seed * 3.0)),
    snoise3(vec3(localCenter.xz * 1.4 + vec2(4.7, 2.1), uTime * 0.42))
  ) * 0.032 * life;
  localCenter.xz += eddy;

  // Interactive basin agitation near pointer
  if (uPointerActive > 0.5 && uPointerStrength > 0.001) {
    vec2 dP = localCenter.xz - uLocalPointer.xz;
    float dist = length(dP);
    float inf = (1.0 - smoothstep(0.1, 2.2, dist)) * uPointerStrength;
    if (inf > 0.001) {
      vec2 tang = dist > 0.001 ? vec2(-dP.y, dP.x) / dist : vec2(1.0, 0.0);
      localCenter.xz += tang * inf * 0.16;
    }
  }

  // Strictly enforce underwater bubble spatial bounds: y in [0.08, 0.44], r in [0.15, 2.60]
  localCenter.y = clamp(localCenter.y, 0.08, uSurfaceY);
  float rFinal = length(localCenter.xz);
  if (rFinal > 0.0001) {
    localCenter.xz *= clamp(rFinal, 0.15, 2.60) / rFinal;
  } else {
    localCenter.xz = vec2(0.15, 0.0);
  }

  // Smooth emergence at floor & clean pop expansion right as bubble hits y = 0.44
  float birthScale = smoothstep(0.0, 0.09, life);
  float popT = smoothstep(0.87, 1.0, life);
  float popExpand = 1.0 + 0.52 * popT;

  // Subtle oblate spheroid oscillation characteristic of rising water bubbles
  float squash = sin(wobPhase * 1.35) * 0.10 * (1.0 - popT);
  float sizeX = baseRadius * 2.0 * birthScale * popExpand * (1.0 + squash);
  float sizeY = baseRadius * 2.0 * birthScale * popExpand * (1.0 - squash * 0.85);

  vec4 mvCenter = modelViewMatrix * vec4(localCenter, 1.0);
  mvCenter.xy += vec2(position.x * sizeX, position.y * sizeY);
  gl_Position = projectionMatrix * mvCenter;

  vPopT = popT;
  vDepthNorm = clamp((localCenter.y - 0.08) / max(uSurfaceY - 0.08, 0.01), 0.0, 1.0);
  vAlpha = birthScale * clamp(uIntensity, 0.0, 1.55) * (0.82 + 0.24 * uSurge);
}
`;

const BUBBLE_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uSurge;

varying vec2 vUv;
varying float vPopT;
varying float vDepthNorm;
varying float vSeed;
varying float vAlpha;

void main() {
  if (vAlpha <= 0.003) discard;

  vec2 p = vUv * 2.0 - vec2(1.0);
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;

  float r = sqrt(r2);
  float z = sqrt(max(0.0, 1.0 - r2));
  vec3 N = vec3(p.x, p.y, z);

  // Glassy thin-shell Fresnel reflection
  float fres = fresnelSchlick(z, 0.06);

  // Primary curved zenith skylight glint + lower opposite caustic bounce glint
  vec3 L1 = normalize(vec3(0.38, 0.74, 0.55));
  vec3 H1 = normalize(L1 + vec3(0.0, 0.0, 1.0));
  float spec1 = pow(max(dot(N, H1), 0.0001), 40.0);

  vec3 L2 = normalize(vec3(-0.46, -0.58, 0.67));
  vec3 H2 = normalize(L2 + vec3(0.0, 0.0, 1.0));
  float spec2 = pow(max(dot(N, H2), 0.0001), 14.0);

  // Subtle thin-film bubble iridescence shimmering along grazing rim
  float filmPhase = fract(vSeed * 1.9 + z * 0.75 + uTime * 0.22);
  vec3 filmIridescence = vec3(
    0.58 + 0.42 * cos(6.2831853 * (filmPhase + 0.00)),
    0.84 + 0.16 * cos(6.2831853 * (filmPhase + 0.26)),
    0.92 + 0.08 * cos(6.2831853 * (filmPhase + 0.54))
  );

  // Underwater depth shading: richer pelagic sapphire deep down, brighter crystal aqua near surface
  vec3 deepTint = vec3(0.08, 0.46, 0.76);
  vec3 shallowTint = vec3(0.36, 0.92, 1.0);
  vec3 bodyCol = mix(deepTint, shallowTint, vDepthNorm);
  vec3 rimCol = mix(vec3(0.55, 0.96, 1.0), filmIridescence, 0.35);

  vec3 col = mix(bodyCol * 0.72, rimCol * (1.12 + 0.25 * uSurge), fres);
  // Crisp luminous highlights so bubbles gleam clearly through the water surface
  col += vec3(1.35, 1.65, 1.85) * spec1;
  col += vec3(0.32, 0.98, 1.15) * spec2 * 0.65;

  // Translucent center with crisp glassy silhouette rim + soft anti-aliased edge
  float edgeAA = 1.0 - smoothstep(0.86, 1.0, r);
  float shellAlpha = (0.14 + 0.68 * fres + spec1 * 0.95 + spec2 * 0.35) * edgeAA;

  // Clean surface-tension pop ring as bubble breaks at y = 0.44
  if (vPopT > 0.001) {
    float ringInner = mix(0.28, 0.78, vPopT);
    float ringMask = smoothstep(ringInner, min(ringInner + 0.18, 0.96), r) * edgeAA;
    float popFade = 1.0 - smoothstep(0.08, 1.0, vPopT);
    shellAlpha = mix(shellAlpha, ringMask * 0.92, vPopT) * popFade;
    col = mix(col, vec3(0.95, 1.25, 1.40), vPopT * 0.55);
  }

  float finalAlpha = clamp(shellAlpha * vAlpha, 0.0, 0.94);
  if (finalAlpha <= 0.003) discard;

  gl_FragColor = vec4(col, finalAlpha);
}
`;

// ============================================================================
// Geometry Builders
// ============================================================================

function buildSprayPoints(
  ctx: ElementContext,
  rng: () => number,
): {
  points: THREE.Points;
  geometry: THREE.BufferGeometry;
  material: THREE.ShaderMaterial;
} {
  const positions = new Float32Array(MAX_SPRAY * 3);
  const sprayA = new Float32Array(MAX_SPRAY * 4);
  const sprayB = new Float32Array(MAX_SPRAY * 4);

  for (let i = 0; i < MAX_SPRAY; i++) {
    const i3 = i * 3;
    const i4 = i * 4;

    // Interleaved mode assignment so any quality prefix has balanced composition:
    // ~46% crest spray (0), ~34% vortex sheath (1), ~20% rim & plunge spray (2)
    const mod100 = i % 100;
    const mode = mod100 < 46 ? 0.0 : mod100 < 80 ? 1.0 : 2.0;

    const angle0 = rng() * Math.PI * 2.0;
    const hNorm = rng();
    const rNorm = Math.pow(rng(), 0.85);
    const phase = rng();
    const seed = rng();

    let speed: number;
    let size: number;
    let initR: number;
    let initY: number;

    if (mode < 0.5) {
      speed = 0.22 + rng() * 0.24;
      size = 0.095 + Math.pow(rng(), 1.8) * 0.185;
      initR = 0.8 + rNorm * 1.9;
      initY = 2.6 + hNorm * 2.8;
    } else if (mode < 1.5) {
      speed = 0.28 + rng() * 0.28;
      size = 0.085 + Math.pow(rng(), 1.9) * 0.165;
      initR = 0.45 + rNorm * 1.3;
      initY = 0.7 + hNorm * 3.6;
    } else {
      speed = 0.24 + rng() * 0.26;
      size = 0.09 + Math.pow(rng(), 1.6) * 0.17;
      initR = 1.45 + rNorm * 1.75;
      initY = 0.55 + hNorm * 1.1;
    }

    positions[i3] = Math.cos(angle0) * initR;
    positions[i3 + 1] = initY;
    positions[i3 + 2] = Math.sin(angle0) * initR;

    sprayA[i4] = angle0;
    sprayA[i4 + 1] = hNorm;
    sprayA[i4 + 2] = rNorm;
    sprayA[i4 + 3] = phase;

    sprayB[i4] = speed;
    sprayB[i4 + 1] = size;
    sprayB[i4 + 2] = mode;
    sprayB[i4 + 3] = seed;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSprayA', new THREE.BufferAttribute(sprayA, 4));
  geometry.setAttribute('aSprayB', new THREE.BufferAttribute(sprayB, 4));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.15, 0), 4.9);

  const material = new THREE.ShaderMaterial({
    vertexShader: SPRAY_VERTEX_SHADER,
    fragmentShader: SPRAY_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uFlowClock: { value: 0 },
      uSwirlClock: { value: 0 },
      uIntensity: { value: 1 },
      uSurge: { value: 0 },
      uPixelRatio: { value: ctx.renderer.getPixelRatio() },
      uLocalPointer: { value: new THREE.Vector3(0, -100, 0) },
      uPointerActive: { value: 0 },
      uPointerStrength: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.name = 'water-sea-spray';
  points.renderOrder = RENDER_ORDER_SPRAY;
  points.castShadow = false;
  points.receiveShadow = false;

  return { points, geometry, material };
}

function buildMistMesh(
  ctx: ElementContext,
  rng: () => number,
): {
  mesh: THREE.Mesh;
  geometry: THREE.InstancedBufferGeometry;
  material: THREE.ShaderMaterial;
} {
  const geometry = createUnitBillboardGeometry();
  const mistA = new Float32Array(MAX_MIST * 4);
  const mistB = new Float32Array(MAX_MIST * 4);

  for (let i = 0; i < MAX_MIST; i++) {
    const i4 = i * 4;

    // Interleave 74% rim backlit mist wisps + 26% high hydro-vortex crest mist veils
    const isCrest = i % 4 === 3;
    const angle0 = rng() * Math.PI * 2.0;
    const baseR = isCrest ? 0.65 + rng() * 1.85 : 1.38 + rng() * 1.72;
    const baseY = isCrest ? 2.75 + rng() * 2.15 : 0.64 + rng() * 0.92;
    const phase = rng();

    const speed = isCrest ? 0.10 + rng() * 0.09 : 0.075 + rng() * 0.075;
    const baseSize = isCrest ? 0.85 + rng() * 0.95 : 0.72 + rng() * 0.86;
    const rotSpeed = (rng() > 0.5 ? 1.0 : -1.0) * (0.09 + rng() * 0.16);
    const seed = rng();

    mistA[i4] = angle0;
    mistA[i4 + 1] = baseR;
    mistA[i4 + 2] = baseY;
    mistA[i4 + 3] = phase;

    mistB[i4] = speed;
    mistB[i4 + 1] = baseSize;
    mistB[i4 + 2] = rotSpeed;
    mistB[i4 + 3] = seed;
  }

  geometry.setAttribute('aMistA', new THREE.InstancedBufferAttribute(mistA, 4));
  geometry.setAttribute('aMistB', new THREE.InstancedBufferAttribute(mistB, 4));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.0, 0), 5.3);

  const material = new THREE.ShaderMaterial({
    vertexShader: MIST_VERTEX_SHADER,
    fragmentShader: MIST_FRAGMENT_SHADER,
    uniforms: {
      uSmokeMap: { value: ctx.textures.smokePuff },
      uTime: { value: 0 },
      uFlowClock: { value: 0 },
      uOrbitClock: { value: 0 },
      uIntensity: { value: 1 },
      uSurge: { value: 0 },
      uLocalPointer: { value: new THREE.Vector3(0, -100, 0) },
      uPointerActive: { value: 0 },
      uPointerStrength: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'water-sea-mist';
  mesh.renderOrder = RENDER_ORDER_SPRAY;
  mesh.castShadow = false;
  mesh.receiveShadow = false;

  return { mesh, geometry, material };
}

interface BubbleVent {
  readonly x: number;
  readonly z: number;
  readonly spread: number;
  readonly baseY: number;
  readonly swirlBias: number;
}

function estimateBasinFloorY(r: number): number {
  const u = Math.min(Math.max(r / 3.03, 0.0), 1.0);
  return 0.095 + 0.235 * Math.pow(u, 1.62);
}

function createBubbleVents(): readonly BubbleVent[] {
  const vents: BubbleVent[] = [];

  // 4 inner vortex-ring vents inside the central abyssal well (clear of tide-altar r = 0.85..1.31)
  for (let k = 0; k < 4; k++) {
    const a = k * (Math.PI * 0.5) + 0.35;
    const r = 0.40 + (k % 2) * 0.22;
    vents.push({
      x: Math.cos(a) * r,
      z: Math.sin(a) * r,
      spread: 0.15,
      baseY: estimateBasinFloorY(r) + 0.012,
      swirlBias: 1.0,
    });
  }

  // 6 mid-basin rock-fissure bubble columns positioned clear of the submerged tide-altar
  const midAngles = [0.22, 1.18, 2.24, 3.35, 4.42, 5.48];
  const midRadii = [1.42, 1.52, 1.46, 1.72, 1.54, 1.64];
  for (let k = 0; k < midAngles.length; k++) {
    const a = midAngles[k];
    const r = midRadii[k];
    vents.push({
      x: Math.cos(a) * r,
      z: Math.sin(a) * r,
      spread: 0.20,
      baseY: estimateBasinFloorY(r) + 0.014,
      swirlBias: 0.45,
    });
  }

  // 4 outer spillway plunge-zone aerated bubble curtains aligned with cascade inflows (r = 2.15)
  for (let k = 0; k < 4; k++) {
    const a = k * (Math.PI * 0.5);
    const r = 2.15;
    vents.push({
      x: Math.cos(a) * r,
      z: Math.sin(a) * r,
      spread: 0.28,
      baseY: estimateBasinFloorY(r) + 0.016,
      swirlBias: 0.18,
    });
  }

  return vents;
}

function buildBubblesMesh(
  rng: () => number,
): {
  mesh: THREE.Mesh;
  geometry: THREE.InstancedBufferGeometry;
  material: THREE.ShaderMaterial;
} {
  const geometry = createUnitBillboardGeometry();
  const origins = new Float32Array(MAX_BUBBLES * 3);
  const params = new Float32Array(MAX_BUBBLES * 4);
  const styles = new Float32Array(MAX_BUBBLES * 3);

  const vents = createBubbleVents();
  const ventCount = vents.length;

  for (let i = 0; i < MAX_BUBBLES; i++) {
    const i3 = i * 3;
    const i4 = i * 4;

    // 78% coherent rising bubble columns (round-robin across all 14 vents),
    // 22% ambient underwater micro-bubbles distributed across r = 0.15..2.60.
    const isColumn = i % 9 !== 8 && i % 9 !== 4;
    let ox: number;
    let oy: number;
    let oz: number;
    let swirlBias: number;

    if (isColumn) {
      const vent = vents[i % ventCount];
      const jitterAng = rng() * Math.PI * 2.0;
      const jitterRad = Math.pow(rng(), 0.65) * vent.spread;
      ox = vent.x + Math.cos(jitterAng) * jitterRad;
      oz = vent.z + Math.sin(jitterAng) * jitterRad;
      oy = vent.baseY + rng() * 0.035;
      swirlBias = vent.swirlBias;
    } else {
      const a = rng() * Math.PI * 2.0;
      const r = 0.18 + Math.sqrt(rng()) * 2.38;
      ox = Math.cos(a) * r;
      oz = Math.sin(a) * r;
      oy = estimateBasinFloorY(r) + 0.012 + rng() * 0.025;
      swirlBias = r < 1.1 ? 0.75 : 0.2;
    }

    // Clamp initial horizontal origin safely inside r in [0.15, 2.58]
    const rInit = Math.hypot(ox, oz);
    if (rInit > 2.58) {
      const s = 2.58 / rInit;
      ox *= s;
      oz *= s;
    } else if (rInit < 0.15) {
      const s = rInit > 0.0001 ? 0.15 / rInit : 1.0;
      ox = rInit > 0.0001 ? ox * s : 0.15;
      oz = rInit > 0.0001 ? oz * s : 0.0;
    }

    // Keep every bubble origin strictly above the submerged tide-altar ring (r = 0.85..1.31, y = 0.224)
    const rClamped = Math.hypot(ox, oz);
    if (rClamped >= 0.82 && rClamped <= 1.35) {
      oy = Math.max(oy, 0.240 + rng() * 0.018);
    }

    // Power-law bubble radii: lots of fine effervescent fizz + glossy medium-hero pearls
    const sizeU = rng();
    const radiusSize = 0.014 + Math.pow(sizeU, 2.15) * 0.044;
    // Larger bubbles are slightly more buoyant and rise faster
    const speed = 0.28 + sizeU * 0.34 + rng() * 0.16;
    const wobbleAmp = 0.016 + (0.4 + 0.6 * sizeU) * 0.038;
    const wobbleFreq = 2.4 + rng() * 3.8;
    const phase = rng();
    const seed = rng();

    origins[i3] = ox;
    origins[i3 + 1] = Math.min(Math.max(oy, 0.08), 0.32);
    origins[i3 + 2] = oz;

    params[i4] = phase;
    params[i4 + 1] = speed;
    params[i4 + 2] = radiusSize;
    params[i4 + 3] = wobbleAmp;

    styles[i3] = wobbleFreq;
    styles[i3 + 1] = swirlBias;
    styles[i3 + 2] = seed;
  }

  geometry.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(origins, 3));
  geometry.setAttribute('aParams', new THREE.InstancedBufferAttribute(params, 4));
  geometry.setAttribute('aStyle', new THREE.InstancedBufferAttribute(styles, 3));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.26, 0), 2.9);

  const material = new THREE.ShaderMaterial({
    vertexShader: BUBBLE_VERTEX_SHADER,
    fragmentShader: BUBBLE_FRAGMENT_SHADER,
    uniforms: {
      uTime: { value: 0 },
      uFlowClock: { value: 0 },
      uIntensity: { value: 1 },
      uSurge: { value: 0 },
      uSurfaceY: { value: BUBBLE_SURFACE_POP_Y },
      uLocalPointer: { value: new THREE.Vector3(0, -100, 0) },
      uPointerActive: { value: 0 },
      uPointerStrength: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'water-underwater-bubbles';
  mesh.renderOrder = RENDER_ORDER_BUBBLES;
  mesh.castShadow = false;
  mesh.receiveShadow = false;

  return { mesh, geometry, material };
}

// ============================================================================
// Public Factory
// ============================================================================

export function createWaterSprayAndBubbles(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'water-spray-and-bubbles';

  const rng = createSeededRng(0x57415452);

  const bubbles = buildBubblesMesh(rng);
  const mist = buildMistMesh(ctx, rng);
  const spray = buildSprayPoints(ctx, rng);

  // Add in back-to-front logical order: underwater bubbles (8), mist (14), spray (14)
  group.add(bubbles.mesh);
  group.add(mist.mesh);
  group.add(spray.points);

  let currentQuality: QualityTier = ctx.quality;
  let disposed = false;

  // Monotonic CPU-integrated flow clocks prevent reverse/strobe jumps when Surge decays or intensity changes.
  let clockInitialized = false;
  let lastTime = 0;
  let sprayClock = 0;
  let spraySwirlClock = 0;
  let mistClock = 0;
  let mistOrbitClock = 0;
  let bubbleClock = 0;

  const applyQuality = (quality: QualityTier): void => {
    currentQuality = quality;
    const counts = QUALITY_COUNTS[quality];
    spray.geometry.setDrawRange(0, counts.spray);
    mist.geometry.instanceCount = counts.mist;
    bubbles.geometry.instanceCount = counts.bubbles;
    spray.material.uniforms.uPixelRatio.value = ctx.renderer.getPixelRatio();
  };

  applyQuality(ctx.quality);

  const update = (state: ElementUpdateState): void => {
    if (disposed) return;

    if (state.quality !== currentQuality) {
      applyQuality(state.quality);
    }

    const t = state.time;
    const intensity = Math.max(0, state.intensity);
    const surge = Math.max(0, state.surge);
    const pointerActive = state.pointer.active ? 1.0 : 0.0;
    const pointerStrength = state.pointer.active ? Math.max(0, state.pointer.strength) : 0.0;

    const sprayRate = 0.72 + 0.34 * intensity + 0.58 * surge;
    const spraySwirlRate = 1.0 + 0.55 * surge;
    const mistRate = 0.80 + 0.25 * intensity + 0.40 * surge;
    const mistOrbitRate = 0.85 + 0.30 * surge;
    const bubbleRate = 0.82 + 0.26 * intensity + 0.62 * surge;

    let stepDt = state.dt;
    if (!clockInitialized) {
      clockInitialized = true;
      lastTime = t;
      if (stepDt <= 0 && t > 0) {
        sprayClock = t * sprayRate;
        spraySwirlClock = t * spraySwirlRate;
        mistClock = t * mistRate;
        mistOrbitClock = t * mistOrbitRate;
        bubbleClock = t * bubbleRate;
      }
    } else if (stepDt <= 0 && t > lastTime) {
      stepDt = t - lastTime;
    }
    lastTime = t;

    const safeDt = Math.min(Math.max(stepDt, 0), 0.1);
    sprayClock += safeDt * sprayRate;
    spraySwirlClock += safeDt * spraySwirlRate;
    mistClock += safeDt * mistRate;
    mistOrbitClock += safeDt * mistOrbitRate;
    bubbleClock += safeDt * bubbleRate;

    const anchor = group.parent ? group.parent.position : ELEMENT_ANCHORS.water;
    _localPointer.copy(state.pointer.worldPos).sub(anchor);

    // Update Sea-Spray Micro-Droplets uniforms
    const su = spray.material.uniforms;
    su.uTime.value = t;
    su.uFlowClock.value = sprayClock;
    su.uSwirlClock.value = spraySwirlClock;
    su.uIntensity.value = intensity;
    su.uSurge.value = surge;
    su.uPixelRatio.value = ctx.renderer.getPixelRatio();
    (su.uLocalPointer.value as THREE.Vector3).copy(_localPointer);
    su.uPointerActive.value = pointerActive;
    su.uPointerStrength.value = pointerStrength;

    // Update Backlit Sea-Mist Wisps uniforms
    const mu = mist.material.uniforms;
    mu.uTime.value = t;
    mu.uFlowClock.value = mistClock;
    mu.uOrbitClock.value = mistOrbitClock;
    mu.uIntensity.value = intensity;
    mu.uSurge.value = surge;
    (mu.uLocalPointer.value as THREE.Vector3).copy(_localPointer);
    mu.uPointerActive.value = pointerActive;
    mu.uPointerStrength.value = pointerStrength;

    // Update Underwater Bubble Columns uniforms
    const bu = bubbles.material.uniforms;
    bu.uTime.value = t;
    bu.uFlowClock.value = bubbleClock;
    bu.uIntensity.value = intensity;
    bu.uSurge.value = surge;
    (bu.uLocalPointer.value as THREE.Vector3).copy(_localPointer);
    bu.uPointerActive.value = pointerActive;
    bu.uPointerStrength.value = pointerStrength;
  };

  const setQuality = (quality: QualityTier): void => {
    if (disposed) return;
    applyQuality(quality);
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    spray.geometry.dispose();
    spray.material.dispose();

    mist.geometry.dispose();
    mist.material.dispose();

    bubbles.geometry.dispose();
    bubbles.material.dispose();

    group.clear();
  };

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
