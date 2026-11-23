import * as THREE from 'three';
import { ELEMENT_ANCHORS } from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

const MAX_SMOKE_PUFFS = 60;

const SMOKE_COUNTS: Record<QualityTier, number> = {
  balanced: 36,
  high: 48,
  ultra: 60,
};

/** Deterministic PRNG (Mulberry32) so puff layout is balanced and reproducible. */
function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Builds the instanced billboard quad geometry for the 36..60 backlit volcanic smoke billows.
 * Uses golden-ratio stratification so every quality prefix (36, 48, 60) covers the full
 * y = 1.6..7.8 plume evenly without vertical gaps or azimuthal clumping.
 */
function createSmokeBillowGeometry(): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();

  const quadPositions = new Float32Array([
    -0.5, -0.5, 0.0,
     0.5, -0.5, 0.0,
     0.5,  0.5, 0.0,
    -0.5,  0.5, 0.0,
  ]);
  const quadUvs = new Float32Array([
    0.0, 0.0,
    1.0, 0.0,
    1.0, 1.0,
    0.0, 1.0,
  ]);
  const quadIndices = new Uint16Array([0, 1, 2, 0, 2, 3]);

  geometry.setAttribute('position', new THREE.BufferAttribute(quadPositions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(quadUvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(quadIndices, 1));

  // aParams0: (phase, baseAngle, baseRadius, speed)
  // aParams1: (baseScale, rotSpeed, seed, layer)
  const params0 = new Float32Array(MAX_SMOKE_PUFFS * 4);
  const params1 = new Float32Array(MAX_SMOKE_PUFFS * 4);

  const rand = createSeededRandom(0x46495245); // 'FIRE'
  const goldenRatio = 0.61803398875;
  const goldenAngle = 2.399963229728653;

  for (let i = 0; i < MAX_SMOKE_PUFFS; i++) {
    const isShoulder = i % 3 === 0 ? 1.0 : 0.0;

    // Low-discrepancy phase & azimuth so 36, 48, and 60 subsets stay evenly distributed
    const phase = ((i + 0.5) * goldenRatio + (rand() - 0.5) * 0.045 + 1.0) % 1.0;
    const baseAngle = (i * goldenAngle + (rand() - 0.5) * 0.35) % (Math.PI * 2.0);

    // Shoulder puffs wrap around the flame flanks (r = 1.15..1.85);
    // Main plume puffs rise around & above the flame crown (r = 0.72..1.42) so the hero core stays unobstructed
    const baseRadius =
      isShoulder > 0.5
        ? 1.15 + rand() * 0.70
        : 0.72 + rand() * 0.70;

    // Gentle buoyant rise (~8.5..12.5 seconds per cycle)
    const speed =
      isShoulder > 0.5
        ? 0.092 + rand() * 0.036
        : 0.078 + rand() * 0.034;

    const baseScale =
      isShoulder > 0.5
        ? 1.15 + rand() * 0.65
        : 1.32 + rand() * 0.72;

    const rotSign = i % 2 === 0 ? 1.0 : -1.0;
    const rotSpeed = rotSign * (0.11 + rand() * 0.19);
    const seed = rand();

    const o = i * 4;
    params0[o] = phase;
    params0[o + 1] = baseAngle;
    params0[o + 2] = baseRadius;
    params0[o + 3] = speed;

    params1[o] = baseScale;
    params1[o + 1] = rotSpeed;
    params1[o + 2] = seed;
    params1[o + 3] = isShoulder;
  }

  geometry.setAttribute('aParams0', new THREE.InstancedBufferAttribute(params0, 4));
  geometry.setAttribute('aParams1', new THREE.InstancedBufferAttribute(params1, 4));

  // Generous bounding sphere enclosing the full rising smoke plume (y = 1.6..8.4, r <= 3.8)
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0.0, 4.7, 0.0), 6.2);

  return geometry;
}

/**
 * Builds an open-ended, organically contoured revolved column shell for the heat-haze
 * shimmer envelope (no top/bottom caps, keeping all radii strictly within r = 1.9..2.5).
 */
function createThermalShellGeometry(
  yBottom: number,
  yTop: number,
  baseRadius: number,
  midSwell: number,
  topTaper: number,
  radialSegments: number,
  heightSegments: number
): THREE.BufferGeometry {
  const vertexCount = (radialSegments + 1) * (heightSegments + 1);
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);

  const height = yTop - yBottom;
  let ptr3 = 0;
  let ptr2 = 0;

  for (let iy = 0; iy <= heightSegments; iy++) {
    const v = iy / heightSegments;
    const y = yBottom + v * height;

    // Smooth organic thermal waist swell + gradual upward taper
    const radius = baseRadius + midSwell * Math.sin(v * Math.PI) - topTaper * v * v;
    const drdv = midSwell * Math.PI * Math.cos(v * Math.PI) - 2.0 * topTaper * v;
    const slopeY = -drdv / Math.max(height, 0.001);

    for (let ix = 0; ix <= radialSegments; ix++) {
      const u = ix / radialSegments;
      const theta = u * Math.PI * 2.0;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      positions[ptr3] = radius * cosT;
      positions[ptr3 + 1] = y;
      positions[ptr3 + 2] = radius * sinT;

      const invLen = 1.0 / Math.hypot(1.0, slopeY);
      normals[ptr3] = cosT * invLen;
      normals[ptr3 + 1] = slopeY * invLen;
      normals[ptr3 + 2] = sinT * invLen;
      ptr3 += 3;

      uvs[ptr2] = u;
      uvs[ptr2 + 1] = v;
      ptr2 += 2;
    }
  }

  const indexCount = radialSegments * heightSegments * 6;
  const indices = new Uint16Array(indexCount);
  const stride = radialSegments + 1;
  let idx = 0;

  for (let iy = 0; iy < heightSegments; iy++) {
    for (let ix = 0; ix < radialSegments; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = (iy + 1) * stride + ix;
      const d = c + 1;

      // Outward-facing CCW winding so FrontSide renders only the camera-facing shell
      indices[idx++] = a;
      indices[idx++] = c;
      indices[idx++] = d;
      indices[idx++] = a;
      indices[idx++] = d;
      indices[idx++] = b;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  if (geometry.boundingSphere) {
    geometry.boundingSphere.radius += 0.65;
  }

  return geometry;
}

const SMOKE_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

attribute vec4 aParams0;
attribute vec4 aParams1;

uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

varying vec2 vUv;
varying vec2 vBillCoord;
varying vec2 vRotCS;
varying float vLife;
varying vec3 vLocalPos;
varying vec2 vSeedLayer;
varying vec3 vFireDirView;
varying vec3 vUpDirView;
varying float vFireDist;

void main() {
  float phase = aParams0.x;
  float baseAngle = aParams0.y;
  float baseRadius = aParams0.z;
  float speed = aParams0.w;

  float baseScale = aParams1.x;
  float rotSpeed = aParams1.y;
  float seed = aParams1.z;
  float layer = aParams1.w;

  float life = fract(uFlowTime * speed + phase);

  // Vertical climb from y = 1.6 to y = 7.8 (extending slightly during Elemental Surge)
  float yStartMain = 1.95 + seed * 0.45;
  float yEndMain = 7.25 + seed * 0.55 + uSurge * 0.42;
  float yStartShoulder = 1.60 + seed * 0.35;
  float yEndShoulder = 4.95 + seed * 0.85 + uSurge * 0.30;

  float yStart = mix(yStartMain, yStartShoulder, layer);
  float yEnd = mix(yEndMain, yEndShoulder, layer);
  float riseCurve = pow(max(life, 0.0001), mix(0.90, 0.96, layer));
  float y = mix(yStart, yEnd, riseCurve);

  // Slow thermal helix with smooth Gaussian entrainment pinch near the flame crown, then billowing expansion
  float helixTurns = mix(2.35, 1.65, layer) + seed * 0.55;
  float theta = baseAngle + life * helixTurns + uFlowTime * (0.14 + 0.06 * seed);

  float pinchDist = (life - 0.26) / 0.20;
  float pinch = 1.0 - 0.14 * exp(-(pinchDist * pinchDist));
  float spread = mix(1.0, mix(2.05, 1.58, layer), pow(max(life, 0.0001), 1.35));
  float r = baseRadius * pinch * spread;

  // Low-frequency organic buoyant drift so the plume sways naturally
  vec2 driftSample = vec2(seed * 9.3 + uFlowTime * 0.11, life * 1.8 - uFlowTime * 0.08);
  float driftX = snoise2(driftSample) * (0.28 + 0.55 * life);
  float driftZ = snoise2(driftSample + vec2(4.7, 8.3)) * (0.28 + 0.55 * life);

  vec3 localCenter = vec3(
    cos(theta) * r + driftX,
    y,
    sin(theta) * r + driftZ
  );

  // Smooth interactive thermal draft deflection when pointer nears the fire
  vec3 fromPtr = localCenter - uLocalPointer;
  float ptrDistSq = dot(fromPtr, fromPtr);
  float ptrFactor = uPointerStrength * exp(-ptrDistSq * 0.14) * smoothstep(0.0, 0.25, life);
  vec2 pushXZ = fromPtr.xz / max(length(fromPtr.xz), 0.001);
  vec2 swirlXZ = vec2(-pushXZ.y, pushXZ.x);
  localCenter.xz += (pushXZ * 0.62 + swirlXZ * 0.44) * ptrFactor * (0.45 + 0.75 * life);
  localCenter.y += ptrFactor * 0.26;

  // Gentle expansion as each puff cools and rises above the flame tips
  float scaleGrowth = mix(0.68, 2.08, pow(max(life, 0.0001), 0.74));
  float energyScale = 0.88 + 0.18 * clamp(uIntensity, 0.0, 1.5) + 0.12 * uSurge;
  float puffSize = baseScale * scaleGrowth * energyScale;

  // Camera-facing spherical billboard in view space (keep quad axes aligned with camera up/right
  // so lighting directions remain true while UVs rotate cleanly in the fragment shader)
  vec4 mvCenter = modelViewMatrix * vec4(localCenter, 1.0);
  vec4 mvPos = mvCenter;
  mvPos.xy += position.xy * puffSize;

  // Fire-heart and twilight-zenith directions in view space for true directional backlighting
  vec3 fireHeartView = (modelViewMatrix * vec4(0.0, 1.75, 0.0, 1.0)).xyz;
  vec3 toFireView = fireHeartView - mvCenter.xyz;
  vFireDirView = toFireView / max(length(toFireView), 0.001);

  vec3 upView = (modelViewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
  vUpDirView = upView / max(length(upView), 0.001);

  vFireDist = length(localCenter - vec3(0.0, 1.75, 0.0));

  float rotAngle = seed * 6.2831853 + uFlowTime * rotSpeed + life * rotSpeed * 2.2;
  vRotCS = vec2(cos(rotAngle), sin(rotAngle));

  vUv = uv;
  vBillCoord = position.xy * 2.0;
  vLife = life;
  vLocalPos = localCenter;
  vSeedLayer = vec2(seed, layer);

  gl_Position = projectionMatrix * mvPos;
}
`;

const SMOKE_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform sampler2D uSmokeTex;
uniform float uTime;
uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;

varying vec2 vUv;
varying vec2 vBillCoord;
varying vec2 vRotCS;
varying float vLife;
varying vec3 vLocalPos;
varying vec2 vSeedLayer;
varying vec3 vFireDirView;
varying vec3 vUpDirView;
varying float vFireDist;

void main() {
  float radial = length(vBillCoord);
  if (radial > 0.99) {
    discard;
  }

  float seed = vSeedLayer.x;
  float layer = vSeedLayer.y;

  // Rotate smoke texture UVs around puff center (inscribed circle stays strictly inside [0, 1])
  vec2 centered = vUv - 0.5;
  vec2 rotUv1 = vec2(
    centered.x * vRotCS.x - centered.y * vRotCS.y,
    centered.x * vRotCS.y + centered.y * vRotCS.x
  ) + 0.5;

  // Counter-drifting secondary billow sample (bounded circular drift) for rich internal churn
  vec2 drift2 = vec2(
    sin(seed * 6.2831853 + vLife * 1.9),
    cos(seed * 6.2831853 - vLife * 1.5)
  ) * 0.055;
  vec2 rotUv2 = vec2(
    centered.x * vRotCS.x + centered.y * vRotCS.y,
    -centered.x * vRotCS.y + centered.y * vRotCS.x
  ) * 0.84 + 0.5 + drift2;

  vec2 churnCoord = vBillCoord * 1.45 + vec2(seed * 7.3, -uFlowTime * 0.34 - vLife * 1.35);
  float n1 = snoise2(churnCoord);
  float n2 = snoise2(churnCoord * 1.95 + vec2(3.4, 6.7));
  vec2 uvWarp = vec2(n1, n2) * (0.042 + 0.032 * vLife);

  vec4 puffTex1 = texture2D(uSmokeTex, clamp(rotUv1 + uvWarp, 0.01, 0.99));
  vec4 puffTex2 = texture2D(uSmokeTex, clamp(rotUv2 - uvWarp * 0.65, 0.01, 0.99));

  // Robustly extract density from alpha-masked or luminance smoke textures
  float lum1 = max(puffTex1.r, max(puffTex1.g, puffTex1.b));
  float lum2 = max(puffTex2.r, max(puffTex2.g, puffTex2.b));
  float d1 = min(puffTex1.a, lum1);
  float d2 = min(puffTex2.a, lum2);
  float rawDensity = mix(d1, d1 * 0.58 + d2 * 0.62, 0.48);

  // Soft circular feather so square corners can never appear
  float radialMask = 1.0 - smoothstep(0.24, 0.99, radial);
  float shapedDensity = rawDensity * radialMask;

  // Graceful wispy erosion dissolve near end of lifetime
  float dissolveCutoff = smoothstep(0.54, 1.0, vLife) * 0.52;
  float density = smoothstep(dissolveCutoff, dissolveCutoff + 0.42, shapedDensity);
  if (density < 0.005) {
    discard;
  }

  // Pseudo-3D spherical billow normal perturbed by internal cloud lobes
  float nz = sqrt(max(0.0, 1.0 - min(radial * radial, 1.0)));
  vec3 lobePerturb = vec3(n1 * 0.42 + (d1 - d2) * 0.25, n2 * 0.42, 0.0);
  vec3 puffNormal = normalize(vec3(vBillCoord * 0.80, nz + 0.22) + lobePerturb);

  // 1. Inferno underlighting on the lower hemisphere facing the fire core
  float fireDot = dot(puffNormal, vFireDirView);
  float fireWrap = clamp((fireDot + 0.55) / 1.55, 0.0, 1.0);
  float underLit = pow(max(fireWrap, 0.0001), 1.32);

  // 2. Twilight sky illumination on the upper crest
  float skyDot = dot(puffNormal, vUpDirView);
  float skyWrap = clamp((skyDot + 0.35) / 1.35, 0.0, 1.0);

  // Height & distance attenuation of radiant fire bounce
  float heightNorm = clamp((vLocalPos.y - 1.6) / 6.2, 0.0, 1.0);
  float distAtten = 1.0 / (1.0 + vFireDist * vFireDist * 0.075);

  // Organic multi-frequency firelight flicker synced to the inferno below
  float flicker = 0.88 + 0.12 * sin(uTime * 5.4 + seed * 17.0) * cos(uTime * 2.9 + vLocalPos.y * 1.15);
  float heatStrength = (0.35 + 0.78 * clamp(uIntensity, 0.0, 1.5) + 0.55 * uSurge) * flicker;

  // Thin wispy cloud rims catch glowing backlit subsurface fire-lining
  float thinRim = smoothstep(0.04, 0.34, density) * (1.0 - smoothstep(0.34, 0.88, density));
  float fireScatter = (underLit * 0.84 + thinRim * fireWrap * 0.68) * distAtten * (1.28 - 0.58 * heightNorm) * heatStrength;

  // Painterly volcanic smoke palette: cool twilight charcoal-indigo above, fiery orange-amber below
  vec3 sootCore = vec3(0.055, 0.055, 0.088);
  vec3 twilightIndigo = vec3(0.165, 0.205, 0.345);
  vec3 twilightCrest = vec3(0.28, 0.335, 0.52);

  vec3 deepEmberGlow = vec3(0.92, 0.28, 0.045);
  vec3 fieryAmber = vec3(1.16, 0.56, 0.14);

  vec3 coolSmoke = mix(sootCore, twilightIndigo, pow(max(skyWrap, 0.0001), 1.25));
  coolSmoke += twilightCrest * pow(max(skyDot, 0.0001), 2.6) * (0.20 + 0.28 * heightNorm);

  vec3 warmBounce = mix(deepEmberGlow, fieryAmber, clamp(fireScatter * 0.85, 0.0, 1.0));
  vec3 color = mix(coolSmoke, warmBounce, clamp(fireScatter * 0.82, 0.0, 0.88));

  // Luminous translucent fiery under-rim on lower wisps
  color += fieryAmber * thinRim * pow(max(fireWrap, 0.0001), 1.75) * distAtten * (0.42 - 0.22 * heightNorm) * heatStrength;

  // Smooth birth/dissolve envelope + subtle opacity strictly calibrated to 0.14..0.28
  float fadeIn = smoothstep(0.0, 0.17, vLife);
  float fadeOut = 1.0 - smoothstep(0.56, 1.0, vLife);

  // Gently soften any puff passing directly near the hottest core axis so hero flames stay crisp
  float axisDist = length(vLocalPos.xz);
  float coreClear = clamp(
    0.72 + 0.28 * smoothstep(0.50, 1.40, axisDist) + 0.28 * smoothstep(3.2, 4.8, vLocalPos.y),
    0.72,
    1.0
  );

  float basePeakOpacity = mix(0.15, 0.265, seed) * mix(1.0, 0.88, layer);
  float intensityAlpha = 0.35 + 0.65 * clamp(uIntensity, 0.0, 1.4);
  float alpha = clamp(density * fadeIn * fadeOut * basePeakOpacity * intensityAlpha * coreClear, 0.0, 0.28);

  if (alpha < 0.002) {
    discard;
  }

  gl_FragColor = vec4(color, alpha);
}
`;

const HEAT_HAZE_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uWaveSpeed;
uniform float uDirSign;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

varying vec2 vUv;
varying vec3 vLocalPos;
varying vec3 vViewNormal;
varying vec3 vViewPos;

void main() {
  float h = uv.y;
  float verticalEnv = sin(h * 3.14159265);

  // Upward-rippling convection wave displacement across the translucent thermal aura shell
  float azimuth = atan(position.z, position.x);
  vec3 noiseSample = vec3(
    position.x * 0.62,
    position.y * 0.78 - uFlowTime * 2.15 * uWaveSpeed,
    position.z * 0.62
  );
  float convNoise = snoise3(noiseSample);
  float ripple = sin(position.y * 4.6 - uFlowTime * 5.2 * uWaveSpeed + azimuth * 2.0 * uDirSign);

  float amp = (0.72 + 0.34 * clamp(uIntensity, 0.0, 1.5) + 0.42 * uSurge) * verticalEnv;
  float radialDisp = (convNoise * 0.068 + ripple * 0.022) * amp;

  vec3 displaced = position + normal * radialDisp;
  displaced.y += h * uSurge * 0.32;

  // Subtle thermal draft bend away from nearby pointer
  vec3 fromPtr = displaced - uLocalPointer;
  float ptrDistSq = dot(fromPtr, fromPtr);
  float ptrWave = uPointerStrength * exp(-ptrDistSq * 0.16) * verticalEnv;
  vec2 pushXZ = fromPtr.xz / max(length(fromPtr.xz), 0.001);
  displaced.xz += pushXZ * ptrWave * 0.32;

  vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);

  vUv = uv;
  vLocalPos = displaced;
  vViewPos = -mvPos.xyz;
  vViewNormal = normalize(normalMatrix * normal + vec3(0.0, 0.0001, 0.0));

  gl_Position = projectionMatrix * mvPos;
}
`;

const HEAT_HAZE_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uWaveSpeed;
uniform float uDirSign;
uniform float uOpacityScale;

varying vec2 vUv;
varying vec3 vLocalPos;
varying vec3 vViewNormal;
varying vec3 vViewPos;

void main() {
  float h = vUv.y;

  // Smooth vertical envelope so top (y = 5.5) and bottom (y = 0.8) dissolve invisibly
  float vertEnv = smoothstep(0.0, 0.22, h) * (1.0 - smoothstep(0.58, 1.0, h));
  if (vertEnv < 0.002) {
    discard;
  }

  vec3 N = normalize(vViewNormal + vec3(0.0, 0.0001, 0.0));
  vec3 V = normalize(vViewPos + vec3(0.0, 0.0, 0.0001));
  float ndv = clamp(dot(N, V), 0.0, 1.0);

  // Center-softened view falloff: outer silhouette dissolves to strict 0.0 (zero barrel/bell-jar outline)
  float centerSoft = smoothstep(0.32, 0.85, ndv);
  if (centerSoft < 0.002) {
    discard;
  }

  // Domain-warped upward-scrolling refractive mirage wavelets
  float azimuth = atan(vLocalPos.z, vLocalPos.x);
  vec3 pLow = vec3(
    vLocalPos.x * 0.92,
    vLocalPos.y * 1.75 - uFlowTime * 2.55 * uWaveSpeed,
    vLocalPos.z * 0.92
  );
  float nLow = snoise3(pLow);

  vec3 pHigh = vec3(
    vLocalPos.x * 1.85 + nLow * 0.52,
    vLocalPos.y * 3.85 - uFlowTime * 4.55 * uWaveSpeed,
    vLocalPos.z * 1.85 - nLow * 0.52
  );
  float nHigh = snoise3(pHigh);

  // Horizontal undulating heat-mirage crests rising rapidly through the air column
  float mirageSine = sin(
    vLocalPos.y * 9.2 - uFlowTime * 7.1 * uWaveSpeed + nLow * 4.1 + azimuth * 2.0 * uDirSign
  );
  float mirageWave = smoothstep(0.12, 0.92, mirageSine * 0.5 + 0.5);
  float fineShimmer = smoothstep(0.08, 0.86, nHigh * 0.5 + 0.5);

  float waveField = mirageWave * 0.62 + fineShimmer * 0.38;

  // Strongly modulate by broken turbulent noise wisps so shimmer never forms a continuous sheet
  float brokenWisp = smoothstep(0.45, 0.90, waveField * fineShimmer);
  if (brokenWisp < 0.002) {
    discard;
  }

  float mirageGlint = pow(max(mirageSine * 0.5 + 0.5, 0.0001), 3.4) * brokenWisp;

  // Subtle thermal pulsation responsive to Fire intensity and Surge
  float heatGrad = mix(1.0, 0.48, h);
  float thermalPulse = 0.89 + 0.11 * sin(uTime * 6.2 + h * 4.5 + nLow * 2.0);
  float energy = (0.25 + 0.75 * clamp(uIntensity, 0.0, 1.5) + 0.65 * uSurge) * thermalPulse;

  // Rich golden-amber mirage tint (restrained blue channel to avoid pale haze under ACES)
  vec3 copperHeat = vec3(0.90, 0.32, 0.05);
  vec3 goldenAmber = vec3(1.02, 0.58, 0.14);
  vec3 warmGoldCrest = vec3(1.12, 0.78, 0.28);

  vec3 shimmerColor = mix(copperHeat, goldenAmber, clamp(h * 0.72 + waveField * 0.35, 0.0, 1.0));
  shimmerColor = mix(shimmerColor, warmGoldCrest, mirageGlint * 0.55);

  float shimmerAlpha =
    centerSoft
    * (brokenWisp * 0.78 + mirageGlint * 0.45)
    * vertEnv
    * heatGrad
    * energy
    * uOpacityScale;

  shimmerAlpha = clamp(shimmerAlpha, 0.0, 0.055);
  if (shimmerAlpha < 0.0015) {
    discard;
  }

  gl_FragColor = vec4(shimmerColor, shimmerAlpha);
}
`;

export function createFireSmokeHaze(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'fire-smoke-haze';

  // Reusable scratch vectors for zero per-frame allocations inside update()
  const fireAnchor = ELEMENT_ANCHORS.fire;
  const localPointerTarget = new THREE.Vector3();
  const smoothedLocalPointer = new THREE.Vector3(0.0, 2.5, 0.0);
  let smoothedPointerStrength = 0.0;
  let flowTime = 0.0;
  let currentQuality: QualityTier = ctx.quality;
  let disposed = false;

  // ---------------------------------------------------------------------------
  // 1. Backlit Volumetric Smoke Billows (36..60 GPU-instanced billboards)
  // ---------------------------------------------------------------------------
  const smokeGeometry = createSmokeBillowGeometry();
  smokeGeometry.instanceCount = SMOKE_COUNTS[currentQuality];

  const smokeUniforms = {
    uSmokeTex: { value: ctx.textures.smokePuff },
    uTime: { value: 0.0 },
    uFlowTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uLocalPointer: { value: smoothedLocalPointer },
    uPointerStrength: { value: 0.0 },
  };

  const smokeMaterial = new THREE.ShaderMaterial({
    vertexShader: SMOKE_VERTEX_SHADER,
    fragmentShader: SMOKE_FRAGMENT_SHADER,
    uniforms: smokeUniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    side: THREE.FrontSide,
  });

  const smokeMesh = new THREE.Mesh(smokeGeometry, smokeMaterial);
  smokeMesh.name = 'fire-smoke-billows';
  smokeMesh.frustumCulled = false;
  smokeMesh.renderOrder = 20;
  group.add(smokeMesh);

  // ---------------------------------------------------------------------------
  // 2. Heat-Haze Shimmer Envelope (y = 0.8..5.5, r = 1.9..2.5)
  //    Outer hero mirage shell + whisper-delicate inner counter-rippling veil
  // ---------------------------------------------------------------------------
  const outerHazeGeometry = createThermalShellGeometry(
    0.8,   // yBottom
    5.5,   // yTop
    2.24,  // baseRadius (at y = 0.8)
    0.24,  // midSwell (peaks ~2.42 around flame waist)
    0.30,  // topTaper (tapers cleanly to ~1.94 at y = 5.5)
    48,
    32
  );

  const outerHazeUniforms = {
    uTime: { value: 0.0 },
    uFlowTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uWaveSpeed: { value: 1.0 },
    uDirSign: { value: 1.0 },
    uOpacityScale: { value: 0.052 },
    uLocalPointer: { value: smoothedLocalPointer },
    uPointerStrength: { value: 0.0 },
  };

  const outerHazeMaterial = new THREE.ShaderMaterial({
    vertexShader: HEAT_HAZE_VERTEX_SHADER,
    fragmentShader: HEAT_HAZE_FRAGMENT_SHADER,
    uniforms: outerHazeUniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });

  const outerHazeMesh = new THREE.Mesh(outerHazeGeometry, outerHazeMaterial);
  outerHazeMesh.name = 'fire-heat-haze-outer';
  outerHazeMesh.renderOrder = 21;
  group.add(outerHazeMesh);

  const innerHazeGeometry = createThermalShellGeometry(
    1.05,  // yBottom
    5.15,  // yTop
    1.98,  // baseRadius (strictly inside 1.9..2.5)
    0.16,  // midSwell (peaks ~2.12)
    0.08,  // topTaper (tapers to ~1.90)
    36,
    24
  );

  const innerHazeUniforms = {
    uTime: { value: 0.0 },
    uFlowTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uWaveSpeed: { value: 1.32 },
    uDirSign: { value: -1.0 },
    uOpacityScale: { value: 0.032 },
    uLocalPointer: { value: smoothedLocalPointer },
    uPointerStrength: { value: 0.0 },
  };

  const innerHazeMaterial = new THREE.ShaderMaterial({
    vertexShader: HEAT_HAZE_VERTEX_SHADER,
    fragmentShader: HEAT_HAZE_FRAGMENT_SHADER,
    uniforms: innerHazeUniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });

  const innerHazeMesh = new THREE.Mesh(innerHazeGeometry, innerHazeMaterial);
  innerHazeMesh.name = 'fire-heat-haze-inner';
  innerHazeMesh.renderOrder = 22;
  innerHazeMesh.visible = currentQuality !== 'balanced';
  group.add(innerHazeMesh);

  function setQuality(quality: QualityTier): void {
    if (disposed || quality === currentQuality) {
      return;
    }
    currentQuality = quality;
    smokeGeometry.instanceCount = SMOKE_COUNTS[quality];
    innerHazeMesh.visible = quality !== 'balanced';
  }

  function update(state: ElementUpdateState): void {
    if (disposed) {
      return;
    }
    if (state.quality !== currentQuality) {
      setQuality(state.quality);
    }

    const clampedDt = Math.min(Math.max(state.dt, 0.0), 0.1);
    const intensity = Math.max(state.intensity, 0.0);
    const surge = Math.max(state.surge, 0.0);

    // Accumulated flow time prevents phase jumps when intensity or surge changes dynamically
    flowTime += clampedDt * (0.72 + intensity * 0.36 + surge * 0.58);

    // Smooth local pointer interaction (zero allocations)
    const pointerActive = state.pointer.active && state.pointer.strength > 0.001;
    const targetStrength = pointerActive ? Math.min(state.pointer.strength, 1.5) : 0.0;
    const lerpRate = 1.0 - Math.exp(-clampedDt * 7.5);
    smoothedPointerStrength += (targetStrength - smoothedPointerStrength) * lerpRate;

    if (pointerActive) {
      localPointerTarget.copy(state.pointer.worldPos).sub(fireAnchor);
      smoothedLocalPointer.lerp(localPointerTarget, lerpRate);
    }

    smokeUniforms.uTime.value = state.time;
    smokeUniforms.uFlowTime.value = flowTime;
    smokeUniforms.uIntensity.value = intensity;
    smokeUniforms.uSurge.value = surge;
    smokeUniforms.uPointerStrength.value = smoothedPointerStrength;

    outerHazeUniforms.uTime.value = state.time;
    outerHazeUniforms.uFlowTime.value = flowTime;
    outerHazeUniforms.uIntensity.value = intensity;
    outerHazeUniforms.uSurge.value = surge;
    outerHazeUniforms.uPointerStrength.value = smoothedPointerStrength;

    if (innerHazeMesh.visible) {
      innerHazeUniforms.uTime.value = state.time;
      innerHazeUniforms.uFlowTime.value = flowTime;
      innerHazeUniforms.uIntensity.value = intensity;
      innerHazeUniforms.uSurge.value = surge;
      innerHazeUniforms.uPointerStrength.value = smoothedPointerStrength;
    }
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    smokeGeometry.dispose();
    smokeMaterial.dispose();
    outerHazeGeometry.dispose();
    outerHazeMaterial.dispose();
    innerHazeGeometry.dispose();
    innerHazeMaterial.dispose();
    group.clear();
  }

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
