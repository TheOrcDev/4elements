import * as THREE from 'three';
import { ELEMENT_ANCHORS, WATER_SURFACE_Y } from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

const WATER_RADIUS = 3.12;
const RADIAL_SEGMENTS = 96;
const RING_SEGMENTS = 48;
const MAX_RIPPLES = 6;

function qualityToDetail(quality: QualityTier): number {
  switch (quality) {
    case 'balanced':
      return 0.65;
    case 'ultra':
      return 1.3;
    case 'high':
    default:
      return 1.0;
  }
}

/**
 * Builds a high-resolution circular polar disc mesh (96 radial x 48 rings)
 * centered at local (0, 0, 0) in the XZ plane with CCW (+Y) winding.
 * Slightly concentrates ring density near the central vortex (r < 1.1) and
 * outer shoreline (r > 2.7) while keeping uniform silky wave resolution across the basin.
 */
function createWaterDiscGeometry(): THREE.BufferGeometry {
  const ringVerts = RADIAL_SEGMENTS + 1;
  const vertexCount = 1 + RING_SEGMENTS * ringVerts;

  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);

  // Center vertex (index 0)
  positions[0] = 0;
  positions[1] = 0;
  positions[2] = 0;
  normals[0] = 0;
  normals[1] = 1;
  normals[2] = 0;
  uvs[0] = 0.5;
  uvs[1] = 0.5;

  let vIdx = 1;
  for (let ring = 1; ring <= RING_SEGMENTS; ring++) {
    const t = ring / RING_SEGMENTS;
    // Mild S-curve bias gives extra vertex resolution around both the vortex throat and outer rim
    const rNorm = t - 0.035 * Math.sin(t * Math.PI * 2.0);
    const radius = Math.min(1.0, Math.max(0.0, rNorm)) * WATER_RADIUS;

    for (let seg = 0; seg <= RADIAL_SEGMENTS; seg++) {
      const theta = (seg / RADIAL_SEGMENTS) * Math.PI * 2.0;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const x = radius * cosT;
      const z = radius * sinT;

      const p3 = vIdx * 3;
      positions[p3] = x;
      positions[p3 + 1] = 0;
      positions[p3 + 2] = z;

      normals[p3] = 0;
      normals[p3 + 1] = 1;
      normals[p3 + 2] = 0;

      const p2 = vIdx * 2;
      uvs[p2] = 0.5 + (x / (WATER_RADIUS * 2.0));
      uvs[p2 + 1] = 0.5 + (z / (WATER_RADIUS * 2.0));

      vIdx++;
    }
  }

  const indexCount = RADIAL_SEGMENTS * 3 + (RING_SEGMENTS - 1) * RADIAL_SEGMENTS * 6;
  const indices = new Uint32Array(indexCount);
  let iPtr = 0;

  // Center fan: CCW around +Y is (center, nextTheta, currTheta)
  const firstRingStart = 1;
  for (let seg = 0; seg < RADIAL_SEGMENTS; seg++) {
    const curr = firstRingStart + seg;
    const next = firstRingStart + seg + 1;
    indices[iPtr++] = 0;
    indices[iPtr++] = next;
    indices[iPtr++] = curr;
  }

  // Concentric quad rings: CCW around +Y is (v00, v01, v11) and (v00, v11, v10)
  for (let ring = 1; ring < RING_SEGMENTS; ring++) {
    const innerStart = 1 + (ring - 1) * ringVerts;
    const outerStart = 1 + ring * ringVerts;
    for (let seg = 0; seg < RADIAL_SEGMENTS; seg++) {
      const v00 = innerStart + seg;
      const v01 = innerStart + seg + 1;
      const v10 = outerStart + seg;
      const v11 = outerStart + seg + 1;

      indices[iPtr++] = v00;
      indices[iPtr++] = v01;
      indices[iPtr++] = v11;

      indices[iPtr++] = v00;
      indices[iPtr++] = v11;
      indices[iPtr++] = v10;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  if (geometry.boundingSphere) {
    geometry.boundingSphere.radius = WATER_RADIUS + 0.35;
  }
  return geometry;
}

const WATER_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uWaveTime;
uniform float uVortexTime;
uniform float uIntensity;
uniform float uSurge;
uniform vec4 uLocalPointer;
uniform vec4 uRipples[6];

varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vWorldNormal;
varying float vCrest;
varying float vVortexMask;
varying float vRadialDist;
varying float vPointerWave;

const float WS_RADIUS = 3.12;

void main() {
  vec3 basePos = position;
  float r = length(basePos.xz);
  float safeR = max(r, 0.0001);
  float angle = (r > 0.0001) ? atan(basePos.z, basePos.x) : 0.0;

  // Smooth rim damping: hugs carved stone basin cleanly past r > 2.85 with zero edge gaps
  // and keeps wave troughs safely above the submerged inner wall caustic lip (y = 0.432)
  float rimHorizMask = 1.0 - smoothstep(2.42, 3.04, r);
  float rimVertMask = 1.0 - smoothstep(2.62, 3.04, r);

  float energy = (0.68 + 0.32 * uIntensity) * (1.0 + 0.45 * uSurge);
  float t = uWaveTime;

  // 4 multi-directional non-harmonic Gerstner swells
  vec3 tangent = vec3(1.0, 0.0, 0.0);
  vec3 binormal = vec3(0.0, 0.0, 1.0);
  vec3 gerstnerDisp = vec3(0.0);

  // Physically-scaled steepness so swells stay crisp and graceful inside the 3.12m basin
  float gScale = rimVertMask * energy;
  vec4 w1 = vec4( 0.84,  0.54, 0.092 * gScale, 2.38);
  vec4 w2 = vec4(-0.46,  0.89, 0.082 * gScale, 1.56);
  vec4 w3 = vec4( 0.28, -0.96, 0.070 * gScale, 1.02);
  vec4 w4 = vec4(-0.91, -0.41, 0.058 * gScale, 0.64);

  gerstnerDisp += gerstnerWave(w1, basePos, t * 0.90, tangent, binormal);
  gerstnerDisp += gerstnerWave(w2, basePos, t * 1.06, tangent, binormal);
  gerstnerDisp += gerstnerWave(w3, basePos, t * 1.22, tangent, binormal);
  gerstnerDisp += gerstnerWave(w4, basePos, t * 1.38, tangent, binormal);

  // Extra horizontal taper near the stone wall so outer ring vertices never pull inward
  gerstnerDisp.xz *= (0.25 + 0.75 * rimHorizMask);

  vec3 gNormal = cross(binormal, tangent);
  float gLen = length(gNormal);
  gNormal = (gLen > 0.0001) ? (gNormal / gLen) : vec3(0.0, 1.0, 0.0);
  if (gNormal.y < 0.0) {
    gNormal = -gNormal;
  }

  // Fine capillary FBM ripples (fbm2 returns [-1.0, 1.0], zero-centered) + finite-difference slope
  vec2 capUv = basePos.xz * 1.95;
  vec2 driftA = vec2(uTime * 0.34, -uTime * 0.26);
  vec2 driftB = vec2(-uTime * 0.22, uTime * 0.39);
  float capAmp = 0.011 * energy * rimVertMask;
  float cap0 = fbm2(capUv + driftA) + fbm2(capUv * 1.45 + driftB) * 0.5;
  float epsCap = 0.08;
  float capX = fbm2((basePos.xz + vec2(epsCap, 0.0)) * 1.95 + driftA) + fbm2((basePos.xz + vec2(epsCap, 0.0)) * 2.8275 + driftB) * 0.5;
  float capZ = fbm2((basePos.xz + vec2(0.0, epsCap)) * 1.95 + driftA) + fbm2((basePos.xz + vec2(0.0, epsCap)) * 2.8275 + driftB) * 0.5;
  float capY = cap0 * capAmp;
  vec2 extraSlope = vec2((capX - cap0) / epsCap, (capZ - cap0) / epsCap) * capAmp;

  // Spiral hydro-vortex depression & intake swirl ridges near center (r < 1.1)
  float vortexCore = exp(-(r * r) / 0.48);
  float vortexPower = (0.72 + 0.28 * uIntensity + 0.42 * uSurge);
  float vortexDip = -0.082 * vortexPower * vortexCore;
  // Analytical radial derivative of vortexDip: d/dr (-A * exp(-r^2 / s)) = (2r / s) * A * exp(-r^2 / s)
  float dVortexDipDr = (2.0 * r / 0.48) * 0.082 * vortexPower * vortexCore;

  float spiralEnv = smoothstep(0.06, 0.34, r) * (1.0 - smoothstep(0.76, 1.38, r));
  float spiralSpeed = uVortexTime * 2.9;
  float logR = log(r + 0.24);
  float spiralPhaseA = angle * 3.0 + logR * 7.2 - spiralSpeed;
  float spiralPhaseB = angle * 6.0 + logR * 10.8 - spiralSpeed * 1.45;
  float spiralH = (sin(spiralPhaseA) * 0.022 + sin(spiralPhaseB) * 0.0085) * vortexPower * spiralEnv;
  float dSpiralDr = (cos(spiralPhaseA) * (7.2 / (r + 0.24)) * 0.022 + cos(spiralPhaseB) * (10.8 / (r + 0.24)) * 0.0085) * vortexPower * spiralEnv;
  float dSpiralDt = (cos(spiralPhaseA) * 3.0 * 0.022 + cos(spiralPhaseB) * 6.0 * 0.0085) * vortexPower * spiralEnv / max(r, 0.16);

  vec2 radialDir = (r > 0.0001) ? (basePos.xz / safeR) : vec2(1.0, 0.0);
  vec2 tangentDir = vec2(-radialDir.y, radialDir.x);
  extraSlope += radialDir * (dVortexDipDr + dSpiralDr) + tangentDir * dSpiralDt;

  // Subtle tangential swirl draw into the central vortex base (integer harmonic: zero atan seam)
  float swirlTwist = 0.048 * smoothstep(0.05, 0.45, r) * (1.0 - smoothstep(0.65, 1.25, r)) * vortexPower;
  vec2 swirlOffset = tangentDir * (swirlTwist * (0.65 + 0.35 * sin(spiralPhaseA)));

  // Expanding concentric ripple rings from uRipples[0..5]
  float rippleH = 0.0;
  float rippleEnergy = 0.0;
  for (int i = 0; i < 6; i++) {
    float age = uTime - uRipples[i].z;
    if (age > 0.0 && age < 4.2 && uRipples[i].w > 0.001) {
      vec2 toP = basePos.xz - uRipples[i].xy;
      float d = length(toP);
      float front = age * 1.92;
      float df = d - front;
      float packet = exp(-(df * df) * 5.8) * exp(-age * 0.88) * uRipples[i].w;
      float ph = df * 16.5;
      float wY = sin(ph) * 0.036 * packet * rimVertMask;
      float dW = (cos(ph) * 16.5 - sin(ph) * 11.6 * df) * 0.036 * packet * rimVertMask;
      rippleH += wY;
      rippleEnergy += abs(packet);
      vec2 rDir = toP / max(d, 0.001);
      extraSlope += rDir * dW;
    }
  }

  // Live continuous hover meniscus & harmonic wake under uLocalPointer
  if (uLocalPointer.w > 0.001) {
    vec2 pDiff = basePos.xz - uLocalPointer.xz;
    float pDist = length(pDiff);
    float pEnv = exp(-(pDist * pDist) * 3.8) * uLocalPointer.w * rimVertMask;
    float pRingEnv = exp(-pDist * 1.45) * uLocalPointer.w * rimVertMask;
    float pPhase = pDist * 14.5 - uTime * 7.2;
    float pH = -0.024 * pEnv + sin(pPhase) * 0.011 * pRingEnv;
    float dPH = (2.0 * pDist * 3.8 * 0.024 * pEnv) + (cos(pPhase) * 14.5 - sin(pPhase) * 1.45) * 0.011 * pRingEnv;
    rippleH += pH;
    rippleEnergy += pEnv + 0.35 * pRingEnv;
    extraSlope += (pDiff / max(pDist, 0.001)) * dPH;
  }

  // Combine total surface displacement
  vec3 displaced = basePos;
  displaced.xz += gerstnerDisp.xz + swirlOffset;
  displaced.y += gerstnerDisp.y + capY + vortexDip + spiralH + rippleH;

  // Combine Gerstner analytical normal with extra physical slopes
  vec3 localNormal = normalize(vec3(
    gNormal.x - extraSlope.x,
    gNormal.y,
    gNormal.z - extraSlope.y
  ));

  vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
  vWorldPos = worldPos.xyz;
  vLocalPos = displaced;
  vec3 worldN = (modelMatrix * vec4(localNormal, 0.0)).xyz;
  float worldNLen = length(worldN);
  vWorldNormal = (worldNLen > 0.0001) ? (worldN / worldNLen) : vec3(0.0, 1.0, 0.0);
  vCrest = gerstnerDisp.y + spiralH * 0.85 + max(rippleH, 0.0) * 1.15;
  vVortexMask = exp(-(r * r) / 0.72);
  vRadialDist = r;
  vPointerWave = clamp(rippleEnergy, 0.0, 1.5);

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uWaveTime;
uniform float uVortexTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uQuality;
uniform vec4 uLocalPointer;
uniform vec4 uRipples[6];

varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vWorldNormal;
varying float vCrest;
varying float vVortexMask;
varying float vRadialDist;
varying float vPointerWave;

const float WS_PI = 3.14159265359;
const float WS_RADIUS = 3.12;

// NaN-safe vector normalization helper for GLSL ES 1.00
vec3 ws_safeNormalize(vec3 v, vec3 fallback) {
  float len = length(v);
  return (len > 0.0001) ? (v / len) : fallback;
}

// Physically-based GGX microfacet specular (clamped cleanly for bloom discipline)
float ws_ggxSpecular(vec3 N, vec3 V, vec3 L, float roughness) {
  vec3 H = ws_safeNormalize(V + L, N);
  float NdotH = max(dot(N, H), 0.0);
  float NdotL = max(dot(N, L), 0.0);
  float NdotV = max(dot(N, V), 0.001);

  float a = max(roughness * roughness, 0.0008);
  float a2 = a * a;
  float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  float D = a2 / max(WS_PI * denom * denom, 0.00001);

  float k = (roughness + 1.0);
  k = (k * k) * 0.125;
  float gv = NdotV / (NdotV * (1.0 - k) + k);
  float gl = NdotL / (NdotL * (1.0 - k) + k);
  float G = gv * gl;

  return (D * G) / max(4.0 * NdotV * NdotL + 0.001, 0.001) * NdotL;
}

// High-frequency counter-drifting capillary ripple height field
float ws_capillaryField(vec2 p, float t, float detailScale) {
  vec2 p1 = p * 3.85 + vec2(t * 0.58, -t * 0.42);
  vec2 p2 = p * 6.40 + vec2(-t * 0.46, t * 0.64);
  float h = fbm2(p1) * 0.58 + snoise2(p2) * 0.28;
  if (detailScale > 0.8) {
    vec2 p3 = p * 12.2 + vec2(t * 0.85, t * 0.72);
    h += snoise2(p3) * 0.14 * min(detailScale, 1.3);
  }
  return h;
}

// Procedural Sanctum Twilight / Celestial Sky & Environment Reflection
// Harmonized with src/core/envMap.ts (twilight indigo zenith, slate-violet horizon,
// warm solar-amber key lobe, cool celestial cyan rim lobe, pearl sky specular strip,
// and luminous aqua reflection of the rising central hydro-vortex column).
vec3 ws_sampleSanctumReflection(vec3 R, vec3 localPos, float surge) {
  vec3 dir = normalize(R);
  float up = clamp(dir.y, 0.0, 1.0);

  // Linear-space sky gradient matching the Sanctum twilight dome (deep rich contrast so wet water never frosts white)
  vec3 nadirCol   = vec3(0.002, 0.007, 0.020);
  vec3 horizonCol = vec3(0.048, 0.086, 0.188);
  vec3 midSkyCol  = vec3(0.014, 0.036, 0.115);
  vec3 zenithCol  = vec3(0.004, 0.010, 0.042);

  vec3 sky = mix(horizonCol, midSkyCol, smoothstep(0.0, 0.34, up));
  sky = mix(sky, zenithCol, smoothstep(0.28, 0.92, up));
  sky = mix(nadirCol, sky, smoothstep(-0.10, 0.06, dir.y));

  // Crisp twilight sapphire-silver horizon sheen for grazing Fresnel reflections
  float hy = (dir.y - 0.035) * 9.0;
  float horizonGlow = exp(-(hy * hy));
  sky += vec3(0.06, 0.16, 0.30) * horizonGlow * 0.52;

  // Primary celestial moonlight / sky reflection lobe (opposite Water close-up camera)
  vec3 moonDir = normalize(vec3(-0.62, 0.52, -0.58));
  float moonAlign = max(dot(dir, moonDir), 0.0001);
  sky += vec3(0.22, 0.44, 0.68) * pow(moonAlign, 22.0) * 0.46;
  sky += vec3(0.55, 0.74, 0.90) * pow(moonAlign, 140.0) * 0.52;

  // Cool celestial cyan rim lobe (aligned with Sanctum HDRI [21, 14.5, -15])
  vec3 cyanLobeDir = normalize(vec3(21.0, 14.5, -15.0));
  float cyanAlign = max(dot(dir, cyanLobeDir), 0.0001);
  sky += vec3(0.08, 0.42, 0.68) * pow(cyanAlign, 18.0) * 0.42;

  // Pearl-blue overhead sky specular strip (aligned with Sanctum HDRI [0, 28, -6])
  vec3 stripDir = normalize(vec3(0.0, 28.0, -6.0));
  float stripAlign = max(dot(dir, stripDir), 0.0001);
  sky += vec3(0.36, 0.52, 0.68) * pow(stripAlign, 28.0) * 0.32;

  // Subtle warm solar-amber Sanctum / Ignis bounce lobe (aligned with Sanctum HDRI [-20, 17, -14])
  vec3 warmDir = normalize(vec3(-20.0, 17.0, -14.0));
  float warmAlign = max(dot(dir, warmDir), 0.0001);
  sky += vec3(0.32, 0.16, 0.06) * pow(warmAlign, 14.0) * 0.22;

  // Rich oceanic aqua reflection of the rising central hydro-vortex column
  float r = length(localPos.xz);
  vec2 toCenter = -localPos.xz / max(r, 0.001);
  vec2 dirXZ = dir.xz;
  float dirXZLen = length(dirXZ);
  vec2 dirXZNorm = (dirXZLen > 0.0001) ? (dirXZ / dirXZLen) : toCenter;
  float centerAlign = max(dot(dirXZNorm, toCenter), 0.0);
  float c2 = centerAlign * centerAlign;
  float centerDistMask = 1.0 - smoothstep(0.20, 2.85, r);
  float vortexColGlow = (c2 * c2) * centerDistMask * smoothstep(0.0, 0.75, up);
  sky += vec3(0.015, 0.30, 0.52) * vortexColGlow * (0.34 + 0.24 * surge);

  return sky;
}

void main() {
  float r = vRadialDist;
  float safeR = max(r, 0.0001);
  float angle = (r > 0.0001) ? atan(vLocalPos.z, vLocalPos.x) : 0.0;
  float rimVertMask = 1.0 - smoothstep(2.65, 3.06, r);

  // 1. Analytical + Micro-FBM + Swirling Vortex + Expanding Ripple Perturbed Normals
  vec3 N0 = normalize(vWorldNormal);
  float eps = 0.024;
  float capScale = (0.022 + 0.010 * uIntensity + 0.014 * uSurge) * (0.35 + 0.65 * rimVertMask);
  float h0 = ws_capillaryField(vLocalPos.xz, uTime, uQuality);
  float hx = ws_capillaryField(vLocalPos.xz + vec2(eps, 0.0), uTime, uQuality);
  float hz = ws_capillaryField(vLocalPos.xz + vec2(0.0, eps), uTime, uQuality);
  vec2 microGrad = vec2(hx - h0, hz - h0) * (capScale / eps);

  // Swirling fine spiral micro-ripples feeding into the central vortex base
  float spiralBand = smoothstep(0.08, 0.30, r) * (1.0 - smoothstep(0.85, 1.55, r));
  if (spiralBand > 0.001) {
    float logR = log(r + 0.22);
    float sPh = angle * 8.0 + logR * 18.0 - uVortexTime * 5.2;
    float sSlope = cos(sPh) * 0.14 * spiralBand * (0.7 + 0.45 * uSurge);
    vec2 radDir = vLocalPos.xz / safeR;
    vec2 tanDir = vec2(-radDir.y, radDir.x);
    microGrad += (radDir * 0.85 + tanDir * 0.45) * sSlope;
  }

  // Crisp high-frequency fragment-level ripple ring normals for expanding pointer ripples
  float fragRippleCrest = 0.0;
  for (int i = 0; i < 6; i++) {
    float age = uTime - uRipples[i].z;
    if (age > 0.0 && age < 4.2 && uRipples[i].w > 0.001) {
      vec2 toP = vLocalPos.xz - uRipples[i].xy;
      float d = length(toP);
      float front = age * 1.92;
      float df = d - front;
      float env = exp(-(df * df) * 7.5) * exp(-age * 0.90) * uRipples[i].w * rimVertMask;
      float ph = df * 24.0;
      vec2 rDir = toP / max(d, 0.001);
      microGrad += rDir * (cos(ph) * 0.34 * env);
      fragRippleCrest += max(sin(ph), 0.0) * env;
    }
  }

  // Live hover capillary shimmer directly beneath uLocalPointer
  if (uLocalPointer.w > 0.001) {
    vec2 pDiff = vLocalPos.xz - uLocalPointer.xz;
    float pDist = length(pDiff);
    float pRing = exp(-pDist * 1.85) * uLocalPointer.w * rimVertMask;
    float pPh = pDist * 22.0 - uTime * 8.4;
    microGrad += (pDiff / max(pDist, 0.001)) * (cos(pPh) * 0.18 * pRing);
    fragRippleCrest += max(sin(pPh), 0.0) * pRing * 0.45;
  }

  // Right-handed orthonormal frame aligned with (+X, +Z) around analytical wave normal N0
  vec3 T = ws_safeNormalize(cross(N0, vec3(0.0, 0.0, 1.0)), vec3(1.0, 0.0, 0.0));
  vec3 B = ws_safeNormalize(cross(T, N0), vec3(0.0, 0.0, 1.0));
  vec3 N = ws_safeNormalize(N0 - T * microGrad.x - B * microGrad.y, N0);

  vec3 V = ws_safeNormalize(cameraPosition - vWorldPos, vec3(0.0, 1.0, 0.0));
  float NdotV = clamp(dot(N, V), 0.001, 1.0);

  // 2. Beer-Lambert Depth Colour Gradient (linear-space optical palette)
  // Bathymetry matches water-basin ledges (shallow rim -> mid shelf -> deep central abyssal well)
  float stoneVar = snoise2(vLocalPos.xz * 1.15) * 0.16;
  float rNorm = clamp(r / WS_RADIUS, 0.0, 1.0);
  // Shallow near carved rim ledges (0.16..0.55m), deeper mid shelf, abyssal well (< 1.1m)
  float shallowFactor = smoothstep(0.62, 0.98, rNorm);
  float abyssFactor = 1.0 - smoothstep(0.10, 0.56, rNorm);
  float waterDepth = mix(1.35, 0.22, shallowFactor) + abyssFactor * 2.15 + stoneVar * (1.0 - shallowFactor * 0.6);
  waterDepth = max(waterDepth, 0.10);

  // Beer-Lambert absorption over viewing refracted path length
  float refractedCos = sqrt(max(1.0 - (1.0 - NdotV * NdotV) * 0.5625, 0.12));
  float opticalPath = waterDepth / refractedCos;
  vec3 absorptionSigma = vec3(1.52, 0.44, 0.17);
  vec3 transmittance = exp(-absorptionSigma * opticalPath);

  // Deep wet linear RGB palette: clear emerald-turquoise (#0076a8) -> rich oceanic sapphire -> abyssal sapphire (#021530)
  vec3 colShallow = vec3(0.001, 0.185, 0.395);
  vec3 colMid     = vec3(0.0012, 0.048, 0.178);
  vec3 colAbyss   = vec3(0.0005, 0.0075, 0.030);

  float depthT = clamp(1.0 - exp(-waterDepth * 0.92), 0.0, 1.0);
  vec3 waterBody = mix(colShallow, colMid, smoothstep(0.08, 0.54, depthT));
  waterBody = mix(waterBody, colAbyss, smoothstep(0.48, 0.94, depthT));
  // Modulate with physical Beer-Lambert chromatic attenuation & clear turquoise rim ledges
  waterBody = mix(waterBody, colShallow * (0.48 + 0.52 * transmittance), shallowFactor * 0.52);

  // Subtle internal volumetric caustic hint inside shallow/mid water (leaves bed caustics dominant & vivid)
  vec2 cUvA = vLocalPos.xz * 1.45 + vec2(uTime * 0.22, -uTime * 0.18) + N.xz * 0.35;
  vec2 cUvB = vLocalPos.xz * 1.90 + vec2(-uTime * 0.19, uTime * 0.24) - N.xz * 0.25;
  vec2 vorA = voronoi2(cUvA);
  vec2 vorB = voronoi2(cUvB);
  float ca = clamp(1.0 - abs(vorA.y - vorA.x), 0.0, 1.0);
  float cb = clamp(1.0 - abs(vorB.y - vorB.x), 0.0, 1.0);
  float ca2 = ca * ca;
  float cb2 = cb * cb;
  float causticEdgeA = ca2 * ca2 * ca;
  float causticEdgeB = cb2 * cb2 * cb;
  float causticVeil = (causticEdgeA * 0.6 + causticEdgeB * 0.4) * (0.30 + 0.70 * (1.0 - abyssFactor * 0.70));
  waterBody += vec3(0.004, 0.28, 0.42) * causticVeil * (0.11 + 0.12 * uSurge) * (0.7 + 0.3 * uIntensity);

  // Subsurface wave-crest emerald-turquoise translucency (SSS)
  vec3 keyLightDir = normalize(vec3(-0.62, 0.54, -0.57));
  float bs = clamp(dot(V, -keyLightDir + N * 0.55), 0.0, 1.0);
  float backScatter = bs * bs * bs;
  float crestGlow = smoothstep(0.008, 0.070, vCrest) * (0.42 + 0.58 * (1.0 - NdotV));
  vec3 sssColor = vec3(0.004, 0.34, 0.46) * (crestGlow * 0.24 + backScatter * 0.10 * (1.0 - abyssFactor * 0.45)) * (0.75 + 0.35 * uSurge);
  waterBody += sssColor;

  // 3. True Schlick Fresnel Reflection (F0 = 0.02 for water IOR 1.333)
  float fresnel = fresnelSchlick(NdotV, 0.02);
  vec3 R = reflect(-V, N);
  vec3 envReflect = ws_sampleSanctumReflection(R, vLocalPos, uSurge);

  // Blend deep translucent sapphire water body with crisp Schlick Fresnel mirror reflection
  vec3 color = mix(waterBody, envReflect, clamp(fresnel * 0.94, 0.02, 0.92));

  // 4. Multi-Lobe Sharp GGX Specular Sun/Moon Glints (strictly capped at 0.95 for crisp glossy sparkle without whiteout)
  vec3 L1 = keyLightDir;
  vec3 L2 = normalize(vec3(0.32, 0.66, -0.68));
  vec3 L3 = normalize(vec3(-0.88, 0.38, 0.28));

  float specSharp1 = ws_ggxSpecular(N, V, L1, 0.028);
  float specBroad1 = ws_ggxSpecular(N, V, L1, 0.155);
  float specSharp2 = ws_ggxSpecular(N, V, L2, 0.034);
  float specBroad2 = ws_ggxSpecular(N, V, L2, 0.175);
  float specWarm3  = ws_ggxSpecular(N, V, L3, 0.090);

  // Crisp pinpoint sparkle on wave crests & ripple fronts; deep glossy troughs stay dark sapphire
  float peakSparkleMask = 0.58 + 0.52 * smoothstep(0.0, 0.060, vCrest) + 0.42 * clamp(fragRippleCrest, 0.0, 1.0);
  vec3 specTotal =
    vec3(0.68, 0.88, 1.00) * min(specSharp1 * 0.17, 0.90) * peakSparkleMask +
    vec3(0.18, 0.46, 0.72) * min(specBroad1 * 0.09, 0.22) +
    vec3(0.58, 0.84, 0.98) * min(specSharp2 * 0.14, 0.78) * peakSparkleMask +
    vec3(0.14, 0.42, 0.68) * min(specBroad2 * 0.075, 0.18) +
    vec3(0.75, 0.48, 0.24) * min(specWarm3 * 0.055, 0.15);

  specTotal *= (0.82 + 0.22 * uIntensity + 0.18 * uSurge);
  specTotal = min(specTotal, vec3(0.95));
  color += specTotal;

  // 5. Lacy Shoreline Foam (r > 2.78) & Vortex-Eye Foam (r < 0.82) — trimmed ~35% in mid-pool to reveal dark translucent water & caustics
  // Note: fbm2 returns [-1.0, 1.0], remapped to [0.0, 1.0] for foam erosion masks.
  float foamNoiseA = clamp(fbm2(vLocalPos.xz * 3.8 + vec2(uTime * 0.18, -uTime * 0.14)) * 0.5 + 0.5, 0.0, 1.0);
  float foamNoiseB = clamp(fbm2(vLocalPos.xz * 7.6 + vec2(-uTime * 0.26, uTime * 0.21)) * 0.5 + 0.5, 0.0, 1.0);
  vec2 foamVor = voronoi2(vLocalPos.xz * 6.2 + vec2(foamNoiseA * 0.65, -uTime * 0.16));
  // Cellular frothy lace web (bright on bubble walls, translucent open holes inside cells)
  float laceWeb = smoothstep(0.14, 0.50, abs(foamVor.y - foamVor.x));
  float cellularFroth = clamp(1.0 - laceWeb * 0.78 + foamNoiseB * 0.24, 0.0, 1.0);

  // Crisp lacy shoreline foam hugging outer carved basin wall
  float waveLap = sin(angle * 8.0 - uTime * 1.45) * 0.045 + (foamNoiseA - 0.5) * 0.16;
  float shoreRamp = smoothstep(2.78, 3.06, r + waveLap);
  float shoreLace = smoothstep(0.42, 0.80, shoreRamp * (0.50 + 0.72 * cellularFroth));
  float rimMeniscus = smoothstep(2.99, 3.09, r) * (0.56 + 0.34 * foamNoiseB);
  float shorelineFoam = max(shoreLace * 0.74, rimMeniscus * 0.78);

  // Swirling vortex-eye foam tightly framing the hydro-vortex base (zero atan seam)
  float swirlRot = log(r + 0.22) * 3.6 - uVortexTime * 2.2;
  float csV = cos(swirlRot);
  float snV = sin(swirlRot);
  vec2 swirledXZ = mat2(csV, -snV, snV, csV) * vLocalPos.xz;
  vec2 vortexUv = swirledXZ * 3.4;
  float vFbm = clamp(fbm2(vortexUv * 1.15 + vec2(uWaveTime * 0.36, -uWaveTime * 0.26)) * 0.5 + 0.5, 0.0, 1.0);
  vec2 vVor = voronoi2(vortexUv * 1.85);
  float vLace = 1.0 - smoothstep(0.08, 0.40, abs(vVor.y - vVor.x));
  float vortexBand = (1.0 - smoothstep(0.36, 0.82, r)) * smoothstep(0.05, 0.20, r);
  float vortexCoreRing = (1.0 - smoothstep(0.10, 0.44, r)) * 0.44;
  float vortexStreaks = smoothstep(0.46, 0.84, vFbm * 0.72 + vLace * 0.42);
  float vortexFoam = clamp((vortexBand * vortexStreaks + vortexCoreRing * (0.45 + 0.48 * vFbm)) * (0.68 + 0.28 * uSurge), 0.0, 1.0);

  // Delicate mid-pool wave-crest & pointer ripple froth flecks (sparse so dark sapphire & caustics dominate)
  float crestFoam = smoothstep(0.058, 0.115, vCrest + fragRippleCrest * 0.045) * smoothstep(0.56, 0.88, foamNoiseB) * 0.26;
  float pointerRingFoam = smoothstep(0.42, 0.96, fragRippleCrest) * smoothstep(0.44, 0.80, foamNoiseB) * 0.28;

  float foamMask = clamp(max(max(shorelineFoam, vortexFoam), max(crestFoam, pointerRingFoam)), 0.0, 1.0);

  // Shaded wet pearlescent seafoam (stays cleanly below bloom threshold so foam reads crisp & lacy, never foggy white)
  float foamLight = 0.52 + 0.48 * max(dot(N, L1), 0.0) + 0.18 * max(dot(N, L2), 0.0);
  vec3 foamShadowCol = vec3(0.08, 0.32, 0.48);
  vec3 foamBrightCol = vec3(0.56, 0.76, 0.86);
  vec3 foamColor = mix(foamShadowCol, foamBrightCol, clamp(foamLight, 0.0, 1.0));
  color = mix(color, foamColor, foamMask * 0.78);

  // 6. Physically-Grounded Fresnel + Beer-Lambert Opacity
  // Looking straight down: crystal-clear dark translucent water over submerged stones & caustics (alpha ~0.28..0.46),
  // deepening smoothly in the central abyssal well (~0.74), and turning reflective at grazing angles (~0.92).
  float depthOpacity = mix(0.28, 0.74, smoothstep(0.08, 0.95, depthT));
  float waterAlpha = clamp(max(depthOpacity, fresnel * 0.88 + 0.10), 0.24, 0.92);
  float finalAlpha = mix(waterAlpha, 0.88, foamMask);

  // Feather tiny outer edge antialiasing ring right against carved basin stone (r = 3.085..3.12)
  float edgeFeather = 1.0 - smoothstep(WS_RADIUS - 0.035, WS_RADIUS, r);
  finalAlpha *= edgeFeather;

  // Subtle surge & interactive pointer ripple luminescence accent (disciplined to stay saturated oceanic aqua)
  color += vec3(0.004, 0.11, 0.18) * uSurge * (vVortexMask * 0.32 + foamMask * 0.16);
  color += vec3(0.01, 0.20, 0.32) * clamp(vPointerWave, 0.0, 1.0) * (0.10 + 0.18 * clamp(fragRippleCrest, 0.0, 1.0));

  gl_FragColor = vec4(color, finalAlpha);
}
`;

export function createWaterSurface(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'water-surface-group';

  const geometry = createWaterDiscGeometry();

  // Pre-allocated ripple ring buffer (zero per-frame allocations)
  const ripples: THREE.Vector4[] = [];
  for (let i = 0; i < MAX_RIPPLES; i++) {
    ripples.push(new THREE.Vector4(0, 0, -100, 0));
  }

  const uniforms = {
    uTime: { value: 0.0 },
    uWaveTime: { value: 0.0 },
    uVortexTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uQuality: { value: qualityToDetail(ctx.quality) },
    uLocalPointer: { value: new THREE.Vector4(0, 0, 0, 0) },
    uRipples: { value: ripples },
  };

  const material = new THREE.ShaderMaterial({
    vertexShader: WATER_VERTEX_SHADER,
    fragmentShader: WATER_FRAGMENT_SHADER,
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.FrontSide,
  });

  const surfaceMesh = new THREE.Mesh(geometry, material);
  surfaceMesh.name = 'water-surface-mesh';
  surfaceMesh.position.set(0, WATER_SURFACE_Y, 0);
  surfaceMesh.renderOrder = 10;
  surfaceMesh.castShadow = false;
  surfaceMesh.receiveShadow = false;

  group.add(surfaceMesh);

  // Module-local reusable scratch state (zero per-frame allocations)
  const localPointerScratch = new THREE.Vector3();
  const lastRippleOrigin = new THREE.Vector2(999, 999);
  let rippleCursor = 0;
  let lastPointerRippleTime = -10.0;
  let lastSurgeRippleTime = -10.0;
  let smoothPointerStrength = 0.0;
  let smoothIntensity = 1.0;
  let smoothSurge = 0.0;
  let waveTime = 0.0;
  let vortexTime = 0.0;
  let wasPointerInside = false;
  let disposed = false;

  const spawnRipple = (x: number, z: number, time: number, amplitude: number): void => {
    const dist = Math.hypot(x, z);
    const maxR = WATER_RADIUS - 0.18;
    let rx = x;
    let rz = z;
    if (dist > maxR && dist > 0.0001) {
      const s = maxR / dist;
      rx *= s;
      rz *= s;
    }
    ripples[rippleCursor].set(rx, rz, time, amplitude);
    rippleCursor = (rippleCursor + 1) % MAX_RIPPLES;
  };

  const update = (state: ElementUpdateState): void => {
    if (disposed) return;

    const dt = Math.min(Math.max(state.dt, 0.0), 0.1);
    const lerpRate = 1.0 - Math.exp(-dt * 8.0);

    smoothIntensity += (state.intensity - smoothIntensity) * lerpRate;
    smoothSurge += (state.surge - smoothSurge) * lerpRate;

    // Speed-integrated GPU clocks avoid any wave/vortex phase jumps when Surge toggles
    waveTime += dt * (0.62 + 0.34 * smoothSurge);
    vortexTime += dt * (1.0 + 0.72 * smoothSurge);

    uniforms.uTime.value = state.time;
    uniforms.uWaveTime.value = waveTime;
    uniforms.uVortexTime.value = vortexTime;
    uniforms.uIntensity.value = smoothIntensity;
    uniforms.uSurge.value = smoothSurge;

    // Convert world pointer into Water local coordinates without allocating
    const anchor = group.parent ? group.parent.position : ELEMENT_ANCHORS.water;
    localPointerScratch.copy(state.pointer.worldPos).sub(anchor);

    const px = localPointerScratch.x;
    const pz = localPointerScratch.z;
    const pRadius = Math.hypot(px, pz);
    const pointerInside =
      state.pointer.active &&
      state.pointer.strength > 0.01 &&
      pRadius < WATER_RADIUS + 0.35;

    const targetPtrStrength = pointerInside
      ? Math.min(1.0, Math.max(0.0, state.pointer.strength))
      : 0.0;
    smoothPointerStrength += (targetPtrStrength - smoothPointerStrength) * (1.0 - Math.exp(-dt * 12.0));

    if (pointerInside) {
      uniforms.uLocalPointer.value.set(px, localPointerScratch.y - WATER_SURFACE_Y, pz, smoothPointerStrength);

      const moveDist = Math.hypot(px - lastRippleOrigin.x, pz - lastRippleOrigin.y);
      const sinceLast = state.time - lastPointerRippleTime;

      if (!wasPointerInside || (moveDist > 0.26 && sinceLast > 0.085) || sinceLast > 0.36) {
        const amp = (0.65 + 0.35 * targetPtrStrength) * (0.85 + 0.3 * smoothSurge);
        spawnRipple(px, pz, state.time, amp);
        lastRippleOrigin.set(px, pz);
        lastPointerRippleTime = state.time;
      }
    } else {
      uniforms.uLocalPointer.value.w = smoothPointerStrength;
    }
    wasPointerInside = pointerInside;

    // Emit dramatic concentric harmonic waves from the vortex center during Elemental Surge
    if (smoothSurge > 0.25 && state.time - lastSurgeRippleTime > 1.05) {
      spawnRipple(0.0, 0.0, state.time, 0.55 + 0.45 * smoothSurge);
      lastSurgeRippleTime = state.time;
    }
  };

  const setQuality = (quality: QualityTier): void => {
    if (disposed) return;
    uniforms.uQuality.value = qualityToDetail(quality);
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    geometry.dispose();
    material.dispose();
    group.clear();
  };

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
