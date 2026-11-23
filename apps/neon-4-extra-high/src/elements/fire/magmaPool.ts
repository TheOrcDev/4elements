import * as THREE from 'three';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

const MAGMA_RADIUS = 2.28;
const MAGMA_SURFACE_Y = 0.42;
const RADIAL_SEGMENTS = 64;
const RING_SEGMENTS = 32;

function getQualityDetailLevel(quality: QualityTier): number {
  switch (quality) {
    case 'balanced':
      return 0.0;
    case 'high':
      return 0.65;
    case 'ultra':
      return 1.0;
  }
}

/**
 * Builds a high-resolution polar radial disc mesh (64 radial x 32 ring segments)
 * in the XZ plane with strictly +Y CCW winding and seamless planar UVs.
 * Includes a subtle downward meniscus tuck on the outermost rings so the pool
 * seats snugly inside the volcanic caldera bowl (r ~ 2.15..2.35).
 */
function buildMagmaDiscGeometry(
  radius: number,
  radialSegments: number,
  ringSegments: number
): THREE.BufferGeometry {
  const vertexCount = 1 + radialSegments * ringSegments;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);

  // Center vertex (index 0)
  positions[0] = 0.0;
  positions[1] = 0.0;
  positions[2] = 0.0;
  normals[0] = 0.0;
  normals[1] = 1.0;
  normals[2] = 0.0;
  uvs[0] = 0.5;
  uvs[1] = 0.5;

  const invTwoRadius = 0.5 / radius;
  const twoPi = Math.PI * 2.0;

  let vOffset = 1;
  for (let ring = 1; ring <= ringSegments; ring++) {
    const t = ring / ringSegments;
    const r = radius * t;
    // Gentle rim bevel tuck for the final 8% of radius into the caldera wall
    const rimFrac = t > 0.92 ? (t - 0.92) / 0.08 : 0.0;
    const yTuck = -0.028 * rimFrac * rimFrac;

    for (let seg = 0; seg < radialSegments; seg++) {
      const theta = (seg / radialSegments) * twoPi;
      const x = r * Math.cos(theta);
      const z = r * Math.sin(theta);

      const p3 = vOffset * 3;
      positions[p3] = x;
      positions[p3 + 1] = yTuck;
      positions[p3 + 2] = z;

      normals[p3] = 0.0;
      normals[p3 + 1] = 1.0;
      normals[p3 + 2] = 0.0;

      const p2 = vOffset * 2;
      uvs[p2] = x * invTwoRadius + 0.5;
      uvs[p2 + 1] = z * invTwoRadius + 0.5;

      vOffset++;
    }
  }

  const triangleCount = radialSegments + (ringSegments - 1) * radialSegments * 2;
  const indices = new Uint16Array(triangleCount * 3);
  let idx = 0;

  // Inner fan connecting center vertex (0) to ring 1 (+Y CCW winding)
  const ring1Start = 1;
  for (let seg = 0; seg < radialSegments; seg++) {
    const segNext = (seg + 1) % radialSegments;
    indices[idx++] = 0;
    indices[idx++] = ring1Start + segNext;
    indices[idx++] = ring1Start + seg;
  }

  // Concentric quad rings from ring 1..ringSegments-1 (+Y CCW winding)
  for (let ring = 1; ring < ringSegments; ring++) {
    const innerStart = 1 + (ring - 1) * radialSegments;
    const outerStart = 1 + ring * radialSegments;

    for (let seg = 0; seg < radialSegments; seg++) {
      const segNext = (seg + 1) % radialSegments;
      const i0 = innerStart + seg;
      const i1 = innerStart + segNext;
      const o0 = outerStart + seg;
      const o1 = outerStart + segNext;

      indices[idx++] = i0;
      indices[idx++] = i1;
      indices[idx++] = o0;

      indices[idx++] = i1;
      indices[idx++] = o1;
      indices[idx++] = o0;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  if (geometry.boundingSphere) {
    // Pad bounding sphere to accommodate vertical convective heave & surge bulges
    geometry.boundingSphere.radius += 0.35;
  }

  return geometry;
}

const MAGMA_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uRadius;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vConvection;
varying float vRadialWave;
varying float vPointerHeat;

float computeConvectionHeight(vec2 xz, out float outRadialWave, out float outPointerMask) {
  float r = length(xz);
  float rNorm = clamp(r / uRadius, 0.0, 1.0);

  // Smoothly damp vertical heave toward the caldera bowl rim (r = 1.78..2.28)
  // so visible shoreline (r ~ 2.14) keeps gentle viscous slosh while outer lip stays anchored in rock
  float rimTaper = 1.0 - smoothstep(0.78, 1.0, rNorm);
  float edgeWeight = rimTaper * rimTaper * (3.0 - 2.0 * rimTaper);

  // Singularity-free outward radial unit vector
  float rSafe = sqrt(r * r + 0.09);
  vec2 rDir = xz / rSafe;

  float energy = clamp(uIntensity, 0.25, 2.2);
  float surgeBoost = uSurge;

  // 1. Slow boiling convective heave (0.08..0.16m vertical undulation)
  vec2 pMacro = xz * 0.92 - rDir * (uFlowTime * 0.16);
  float boilA = snoise2(pMacro + vec2(uFlowTime * 0.07, -uFlowTime * 0.05));
  float boilB = snoise2(xz * 1.85 - rDir * (uFlowTime * 0.28) + vec2(3.7, -2.4));
  float boilC = snoise2(xz * 3.15 + vec2(-uFlowTime * 0.19, uFlowTime * 0.23) + vec2(9.1, 4.3));
  float convectiveRaw = boilA * 0.56 + boilB * 0.30 + boilC * 0.14;

  // Buoyant central thermal dome beneath the blazing flame core (r < 1.0)
  float centerDome = exp(-r * r * 1.12) * (0.056 + 0.022 * sin(uFlowTime * 1.35) + 0.058 * surgeBoost);

  float heaveAmp = 0.074 + 0.048 * energy + 0.068 * surgeBoost;
  float heave = convectiveRaw * heaveAmp;

  // 2. Outward-propagating radial surging wave from center to crater rim
  float wavePhase = r * 4.35 - uFlowTime * 1.95;
  float waveSin = clamp(sin(wavePhase) * 0.5 + 0.5, 0.0001, 1.0);
  float shapedWave = pow(waveSin, 1.45);
  outRadialWave = shapedWave * (1.0 - 0.28 * rNorm);
  float radialWave = (shapedWave - 0.36) * (0.028 + 0.022 * energy + 0.054 * surgeBoost) * (1.0 - 0.24 * rNorm);

  // Secondary slower harmonic swell
  float swellPhase = r * 2.05 - uFlowTime * 0.92;
  float harmonicSwell = sin(swellPhase) * (0.018 + 0.012 * energy + 0.026 * surgeBoost);

  // 3. Localized upwelling bulge + thermal ripple when pointer is near the pool
  vec2 ptrDelta = xz - uLocalPointer.xz;
  float ptrDistSq = dot(ptrDelta, ptrDelta);
  float ptrVertWeight = exp(-uLocalPointer.y * uLocalPointer.y * 0.08);
  float ptrGauss = exp(-ptrDistSq * 1.35);
  float ptrDist = sqrt(ptrDistSq + 0.0001);
  float ptrRipple = sin(ptrDist * 8.5 - uTime * 5.0) * exp(-ptrDist * 1.55) * 0.028;
  outPointerMask = clamp(uPointerStrength * ptrVertWeight * ptrGauss, 0.0, 1.0);
  float pointerUpwell = uPointerStrength * ptrVertWeight * (0.19 * ptrGauss + ptrRipple);

  float combined = (centerDome + heave + radialWave + harmonicSwell + pointerUpwell) * edgeWeight;
  // Guarantee troughs never dip below caldera bowl floor (y = 0.14..0.22 vs surface y = 0.42)
  return max(combined, -0.145);
}

void main() {
  vec3 pos = position;
  float radialWaveVal = 0.0;
  float pointerMaskVal = 0.0;
  float hCenter = computeConvectionHeight(pos.xz, radialWaveVal, pointerMaskVal);

  // Analytic finite-difference convective macro normal
  float eps = 0.06;
  float dummyW = 0.0;
  float dummyP = 0.0;
  float hX = computeConvectionHeight(pos.xz + vec2(eps, 0.0), dummyW, dummyP);
  float hZ = computeConvectionHeight(pos.xz + vec2(0.0, eps), dummyW, dummyP);
  vec3 localNormal = normalize(vec3(-(hX - hCenter), eps, -(hZ - hCenter)));

  pos.y += hCenter;

  vec4 worldPosition = modelMatrix * vec4(pos, 1.0);
  vLocalPos = pos;
  vWorldPos = worldPosition.xyz;
  vWorldNormal = normalize((modelMatrix * vec4(localNormal, 0.0)).xyz);
  vConvection = clamp(hCenter * 6.5 + 0.25, 0.0, 1.4);
  vRadialWave = radialWaveVal;
  vPointerHeat = clamp(pointerMaskVal * 1.35, 0.0, 1.0);

  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const MAGMA_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uRadius;
uniform float uDetailLevel;

varying vec3 vLocalPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vConvection;
varying float vRadialWave;
varying float vPointerHeat;

// Lightweight high-frequency chipped basalt & lava-fold relief for crisp obsidian speculars
float sampleBasaltMicroRelief(vec2 p) {
  float n1 = snoise2(p * 6.5);
  float n2 = snoise2(p * 14.5 + vec2(4.7, -3.1));
  return n1 * 0.65 + n2 * 0.35;
}

void main() {
  vec2 xz = vLocalPos.xz;
  float r = length(xz);
  float rNorm = clamp(r / uRadius, 0.0, 1.0);
  float rSafe = sqrt(r * r + 0.14);
  vec2 rDir = xz / rSafe;
  vec2 tangentDir = vec2(-rDir.y, rDir.x);

  float energy = clamp(uIntensity, 0.25, 2.2);
  float surge = uSurge;

  // Outward convective drift velocity + gentle clockwise volcanic swirl
  vec2 flowVel = rDir * (0.34 + 0.20 * rNorm) + tangentDir * 0.085;

  // Dual-phase flow-map advection so cooled basalt crust plates continuously drift outward
  // and recycle/subduct organically without ever stretching over long sessions
  float flowCycle = uFlowTime * 0.036;
  float phaseA = fract(flowCycle);
  float phaseB = fract(flowCycle + 0.5);
  float triBlend = abs(2.0 * phaseA - 1.0);
  float smoothBlend = triBlend * triBlend * (3.0 - 2.0 * triBlend);

  vec2 driftA = xz - flowVel * (phaseA - 0.5) * 1.15;
  vec2 driftB = xz - flowVel * (phaseB - 0.5) * 1.15;

  // 1. Double domain-warped FBM for turbulent subterranean magma currents & eddies
  vec2 pMagmaA = driftA * 1.12;
  vec2 pMagmaB = driftB * 1.12;
  vec2 qA = vec2(
    fbm2(pMagmaA + vec2(0.0, uFlowTime * 0.11)),
    fbm2(pMagmaA + vec2(5.2, 1.3 - uFlowTime * 0.09))
  );
  vec2 qB = vec2(
    fbm2(pMagmaB + vec2(2.4, -uFlowTime * 0.10)),
    fbm2(pMagmaB + vec2(-3.8, 6.1 + uFlowTime * 0.08))
  );
  vec2 q = mix(qA, qB, smoothBlend);

  vec2 pWarpBase = mix(driftA, driftB, smoothBlend) * 1.48;
  vec2 w = vec2(
    fbm2(pWarpBase + 1.32 * q + vec2(1.7 + uFlowTime * 0.14, 9.2)),
    fbm2(pWarpBase + 1.32 * q + vec2(8.3, 2.8 - uFlowTime * 0.13))
  );
  float warpedFbm = fbm2(pWarpBase * 0.92 + 1.15 * w);
  float magmaCurrent = clamp(warpedFbm * 0.55 + 0.50, 0.0, 1.0);
  float eddyEnergy = clamp(length(w) * 0.55 + magmaCurrent * 0.45, 0.0, 1.0);

  // 2. Dual-scale Voronoi fractured cooled-basalt crust plates drifting outward
  vec2 warpOffsetPrimary = q * 0.34 + w * 0.12;
  vec2 vorA = voronoi2(driftA * 1.65 + warpOffsetPrimary);
  vec2 vorB = voronoi2(driftB * 1.65 + warpOffsetPrimary + vec2(7.3, -4.9));
  float edgeA = vorA.y - vorA.x;
  float edgeB = vorB.y - vorB.x;

  // Secondary branching magma fissures warped continuously by double-FBM eddies,
  // extending crisply all the way out to the caldera walls
  vec2 vorSub = voronoi2(xz * 3.35 + w * 0.42 - q * 0.20 + vec2(4.1, -2.7));
  float secondaryEdge = vorSub.y - vorSub.x;

  // 3. Radial thermal profile:
  //    - intense radial heat buildup toward center under the flame core (r < 1.0)
  //    - crisp fiery magma fractures extending cleanly to the crater walls (r ~ 2.14 shoreline)
  float centerHeat = 1.0 - smoothstep(0.0, 1.28, r);
  float coreHeart = exp(-r * r * 1.32);
  float wallContactHeat = smoothstep(1.82, 2.12, r) * (1.0 - smoothstep(2.14, 2.27, r));

  // Local crack opening driven by radial heat, boiling convection heave, radial surge wave, and pointer upwelling
  float crackWidth = 0.068
    + 0.102 * centerHeat
    + 0.052 * clamp(vConvection, 0.0, 1.0)
    + 0.038 * vRadialWave
    + 0.095 * surge
    + 0.155 * vPointerHeat
    + 0.032 * clamp(energy - 1.0, -0.5, 1.0)
    + 0.028 * wallContactHeat;

  // Non-vanishing volcanic subduction crossfade:
  // As one crust generation drifts outward & narrows/cools, the next opens cleanly from cherry-red to tangerine
  float wB = smoothBlend;
  float wA = 1.0 - wB;
  float covA = smoothstep(0.0, 0.62, wA);
  float covB = smoothstep(0.0, 0.62, wB);
  float widthA = crackWidth * (0.48 + 0.52 * wA);
  float widthB = crackWidth * (0.48 + 0.52 * wB);

  float mainCrackA = (1.0 - smoothstep(0.008, widthA + 0.068, edgeA)) * covA;
  float mainCrackB = (1.0 - smoothstep(0.008, widthB + 0.068, edgeB)) * covB;
  float mainCrack = max(mainCrackA, mainCrackB);

  float deepVeinA = (1.0 - smoothstep(0.0, widthA * 0.46 + 0.018, edgeA)) * covA;
  float deepVeinB = (1.0 - smoothstep(0.0, widthB * 0.46 + 0.018, edgeB)) * covB;
  float deepVein = max(deepVeinA, deepVeinB);

  float bleedA = (1.0 - smoothstep(widthA * 0.48, widthA + 0.145, edgeA)) * covA;
  float bleedB = (1.0 - smoothstep(widthB * 0.48, widthB + 0.145, edgeB)) * covB;
  float primaryBleed = max(bleedA, bleedB);

  float subCrack = (1.0 - smoothstep(0.006, crackWidth * 0.48 + 0.034, secondaryEdge))
    * (0.58 + 0.42 * magmaCurrent);
  float subDeep = (1.0 - smoothstep(0.0, crackWidth * 0.24 + 0.012, secondaryEdge)) * 0.85;

  // Fiery peripheral fissures & glowing magma meniscus where molten rock meets the inner caldera cliff
  float rimFissureBoost = smoothstep(1.30, 2.16, r) * (0.24 * mainCrack + 0.34 * subCrack)
    + wallContactHeat * (0.16 + 0.24 * magmaCurrent);

  // Total molten exposure mask (0 = solid obsidian crust plate, 1 = blazing open molten magma)
  // Keep central core broken by dark volcanic crust islands so it never washes out into a flat bright disc
  float moltenMask = clamp(
    max(mainCrack, subCrack * 0.86)
      + coreHeart * (0.26 + 0.32 * magmaCurrent)
      + vPointerHeat * (0.42 + 0.30 * magmaCurrent)
      + rimFissureBoost,
    0.0,
    1.0
  );

  // Crisp cherry-red transitional halo hugging the edges of each cooled obsidian plate
  float secondaryBleed = (1.0 - smoothstep(crackWidth * 0.28, crackWidth * 0.58 + 0.095, secondaryEdge)) * 0.62;
  float thermalBleed = clamp(
    max(primaryBleed, secondaryBleed) + coreHeart * 0.28 + vPointerHeat * 0.30 + wallContactHeat * 0.28,
    0.0,
    1.0
  );

  // 4. Physical blackbody temperature field & high-contrast volcanic HDR calibration
  float deepChannel = clamp(max(deepVein, subDeep) + coreHeart * 0.46 + vPointerHeat * 0.48, 0.0, 1.0);
  float pulse = 0.94 + 0.06 * sin(uFlowTime * 3.1 + magmaCurrent * 6.2831 - r * 2.4);

  float temp = clamp(
    moltenMask * (0.46 + 0.30 * magmaCurrent + 0.20 * deepChannel)
      + thermalBleed * 0.14
      + centerHeat * 0.12
      + vRadialWave * 0.08
      + surge * 0.14
      + vPointerHeat * 0.18
      + (energy - 1.0) * 0.09,
    0.0,
    1.0
  );

  // Map temperature through blackbodyColor() in the rich volcanic crimson -> molten tangerine band (<= 0.62)
  // so magma stays deeply saturated red-orange-gold under ACES without pale creamy-white clipping
  vec3 bb = blackbodyColor(clamp(temp * 0.62, 0.0, 0.62));

  // Calibrated deep volcanic tangerine HDR blaze (1.45, 0.44, 0.04) & cherry-red glowing crack lips
  vec3 deepBlaze = vec3(1.45, 0.44, 0.04);
  vec3 cherryEdge = vec3(0.56, 0.032, 0.005);

  float blazeWeight = smoothstep(0.46, 0.92, temp) * (0.50 + 0.50 * deepChannel);
  float hotOrangeWeight = smoothstep(0.24, 0.72, moltenMask);
  float cherryWeight = smoothstep(0.10, 0.68, thermalBleed) * (1.0 - smoothstep(0.42, 0.84, moltenMask));

  vec3 moltenRadiance = mix(bb * 0.92, deepBlaze, blazeWeight * 0.72);
  moltenRadiance = mix(cherryEdge * (0.82 + 0.50 * eddyEnergy), moltenRadiance, hotOrangeWeight);
  moltenRadiance += cherryEdge * cherryWeight * (0.76 + 0.42 * magmaCurrent);

  // Amplify HDR brightness smoothly with intensity, surge, boiling crests, and radial pulse,
  // asymmetrically capped at (1.55, 0.62, 0.12) so deep volcanic crust & tangerine fissures stay vivid under ACES
  float hdrScale = (0.68 + 0.20 * energy + 0.28 * surge + 0.10 * vRadialWave + 0.18 * vPointerHeat) * pulse;
  vec3 lavaEmission = moltenRadiance * hdrScale * smoothstep(0.08, 0.36, max(moltenMask, thermalBleed * 0.78));
  lavaEmission = min(lavaEmission, vec3(1.55, 0.62, 0.12));

  // 5. Sharp dark charcoal-obsidian crust (#141012) with fractured bevels & crisp specular/Fresnel sheen
  vec3 N = normalize(vWorldNormal);
  float crustMask = 1.0 - smoothstep(0.14, 0.54, moltenMask);

  // Perturb normal across solid basalt plates for chiseled volcanic facets & glossy obsidian glints
  if (uDetailLevel > 0.1) {
    vec2 plateCoord = mix(driftA, driftB, smoothBlend) + q * 0.15;
    float bumpEps = 0.025;
    float h0 = sampleBasaltMicroRelief(plateCoord);
    float hx = sampleBasaltMicroRelief(plateCoord + vec2(bumpEps, 0.0));
    float hz = sampleBasaltMicroRelief(plateCoord + vec2(0.0, bumpEps));

    float bumpAmp = (0.34 + 0.20 * uDetailLevel) * (0.20 + 0.80 * crustMask);
    vec3 microPerturb = vec3(-(hx - h0) / bumpEps, 0.0, -(hz - h0) / bumpEps) * (bumpAmp * 0.036);
    N = normalize(N + microPerturb);
  }

  vec3 V = normalize(cameraPosition - vWorldPos);
  float NdotV = clamp(dot(N, V), 0.0, 1.0);

  // High-contrast jet-charcoal obsidian base so molten veins pop vividly against dark basalt plates
  float crustGrain = snoise2(mix(driftA, driftB, smoothBlend) * 9.5 + q * 0.4) * 0.5 + 0.5;
  vec3 obsidianBase = mix(vec3(0.004, 0.003, 0.0038), vec3(0.015, 0.011, 0.0135), crustGrain);

  // Key fiery overhead light from the roaring hero flame core above (0, 2.2, 0) in local space
  vec3 fireLightDir = normalize(vec3(-vLocalPos.x, 2.15 - vLocalPos.y, -vLocalPos.z));
  float NdotLFire = max(dot(N, fireLightDir), 0.0);
  vec3 HFire = normalize(fireLightDir + V);
  float specFire = pow(max(dot(N, HFire), 0.0001), mix(32.0, 72.0, crustGrain));

  // Cool twilight sky bounce & rim specular from the Sanctum dome above
  vec3 skyLightDir = normalize(vec3(0.32, 0.88, 0.35));
  vec3 HSky = normalize(skyLightDir + V);
  float specSky = pow(max(dot(N, HSky), 0.0001), 52.0);

  // Crisp vitreous obsidian Schlick Fresnel sheen at grazing viewing angles
  float fresnel = fresnelSchlick(NdotV, 0.055);
  float crustSpecMask = smoothstep(0.16, 0.64, crustMask);

  vec3 crustDiffuse = obsidianBase * (0.40 + 0.60 * N.y)
    + obsidianBase * vec3(1.65, 0.58, 0.14) * NdotLFire * (0.55 + 0.35 * centerHeat + 0.25 * surge)
    + vec3(0.007, 0.009, 0.016) * (0.5 + 0.5 * N.y);

  vec3 crustSpecular = (
      vec3(1.05, 0.40, 0.09) * specFire * (0.30 + 0.18 * energy + 0.16 * surge)
      + vec3(0.20, 0.24, 0.38) * specSky * 0.22
      + mix(vec3(0.11, 0.10, 0.16), vec3(0.62, 0.20, 0.05), 0.40 + 0.40 * thermalBleed) * fresnel * 0.52
    ) * crustSpecMask;

  vec3 crustColor = crustDiffuse + crustSpecular * (0.45 + 0.55 * crustGrain);

  // Composite opaque jet-charcoal obsidian crust + molten HDR veins with crisp contrast
  vec3 finalColor = crustColor * (0.12 + 0.88 * crustMask) + lavaEmission;

  // Subtle shading only on the hidden outer tucked lip (r = 2.20..2.28) buried in the caldera rock
  float outerSeamShade = 1.0 - 0.30 * smoothstep(2.20, 2.28, r);
  finalColor *= outerSeamShade;

  gl_FragColor = vec4(finalColor, 1.0);
}
`;

export function createFireMagmaPool(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'fire-magma-pool';

  const geometry = buildMagmaDiscGeometry(
    MAGMA_RADIUS,
    RADIAL_SEGMENTS,
    RING_SEGMENTS
  );

  const localPointer = new THREE.Vector3(0, -100, 0);

  const uniforms = {
    uTime: { value: 0.0 },
    uFlowTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uRadius: { value: MAGMA_RADIUS },
    uLocalPointer: { value: localPointer },
    uPointerStrength: { value: 0.0 },
    uDetailLevel: { value: getQualityDetailLevel(ctx.quality) },
  };

  const material = new THREE.ShaderMaterial({
    vertexShader: MAGMA_VERTEX_SHADER,
    fragmentShader: MAGMA_FRAGMENT_SHADER,
    uniforms,
    transparent: false,
    depthWrite: true,
    depthTest: true,
    side: THREE.FrontSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'fire-magma-disc';
  mesh.position.set(0, MAGMA_SURFACE_Y, 0);
  mesh.renderOrder = 2;
  mesh.receiveShadow = false;
  mesh.castShadow = false;
  group.add(mesh);

  let flowTime = 0.0;
  let lastStateTime = -1.0;
  let dampedPointerStrength = 0.0;
  let currentQuality: QualityTier = ctx.quality;
  let disposed = false;

  function setQuality(quality: QualityTier): void {
    if (disposed || quality === currentQuality) {
      return;
    }
    currentQuality = quality;
    uniforms.uDetailLevel.value = getQualityDetailLevel(quality);
  }

  function update(state: ElementUpdateState): void {
    if (disposed) {
      return;
    }
    if (state.quality !== currentQuality) {
      setQuality(state.quality);
    }

    const dt = state.dt > 0.0 ? Math.min(state.dt, 0.05) : 0.0;
    const intensity = Math.max(0.2, state.intensity);
    const surge = Math.max(0.0, Math.min(1.0, state.surge));

    // Speed-integrated flow clock so intensity/surge boosts accelerate convection smoothly with zero phase jump,
    // while still tracking explicit deterministic setTime() jumps cleanly
    if (lastStateTime < 0.0 || (dt === 0.0 && Math.abs(state.time - lastStateTime) > 0.2)) {
      flowTime = state.time;
    } else {
      const flowRate = 1.0 + 0.85 * surge + 0.25 * (intensity - 1.0);
      flowTime += dt * Math.max(0.35, flowRate);
    }
    lastStateTime = state.time;

    uniforms.uTime.value = state.time;
    uniforms.uFlowTime.value = flowTime;
    uniforms.uIntensity.value = intensity;
    uniforms.uSurge.value = surge;

    // Transform pointer world coordinates into magma disc local space with zero per-frame allocations
    const pointerActive = state.pointer.active && state.pointer.strength > 0.001;
    if (pointerActive) {
      localPointer.copy(state.pointer.worldPos);
      mesh.worldToLocal(localPointer);
    }

    const targetStrength = pointerActive
      ? Math.max(0.0, Math.min(1.0, state.pointer.strength))
      : 0.0;
    const damp = dt > 0.0 ? 1.0 - Math.exp(-7.5 * dt) : 1.0;
    dampedPointerStrength += (targetStrength - dampedPointerStrength) * damp;
    uniforms.uPointerStrength.value = dampedPointerStrength;
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    group.remove(mesh);
    geometry.dispose();
    material.dispose();
  }

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
