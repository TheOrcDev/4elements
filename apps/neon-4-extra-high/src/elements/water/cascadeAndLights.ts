import * as THREE from 'three';
import { ELEMENT_ANCHORS, WATER_SURFACE_Y } from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

// Four symmetric spillway angles framing both the overview and Aqua hero camera
// without obstructing the central hydro-vortex silhouette.
const SPOUT_ANGLES: readonly number[] = [
  0.0,
  Math.PI * 0.5,
  Math.PI,
  Math.PI * 1.5,
];

// Tunable architectural constants aligned with water-basin rim & surface:
// basin.ts flat marble terrace spans r = 3.34..3.57 at y = 0.62 with pearl rings at r = 3.356 & 3.555.
const RIM_RUNE_RADIUS = 3.455;
const RIM_RUNE_Y = 0.630;
const RIM_RUNE_HALF_WIDTH = 0.082;
const PLUNGE_RADIUS = 2.15;

// ---------------------------------------------------------------------------
// GLSL ES 1.00 Shaders (strict float literals, NaN-safe pow/atan/normalize)
// ---------------------------------------------------------------------------

const CASCADE_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uPhase;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vUv = uv;

  float fallMask = smoothstep(0.18, 0.38, uv.y);
  float plungeDamp = 1.0 - 0.55 * smoothstep(0.84, 1.0, uv.y);
  float energy = 0.75 + 0.35 * uIntensity + 0.48 * uSurge;

  float w1 = sin(uv.y * 24.0 - uFlowTime * 11.2 + uPhase) * 0.011;
  float w2 = snoise2(vec2(uv.x * 2.8 + uPhase * 1.7, uv.y * 3.1 - uFlowTime * 3.5)) * 0.022;
  float w3 = sin(uv.x * 10.0 + uv.y * 15.0 - uFlowTime * 7.8 + uPhase * 2.3) * 0.006;

  float disp = (w1 + w2 + w3) * fallMask * plungeDamp * energy;

  // Higher-pressure arched mid-fall swell during Surge while staying locked at plunge collar
  float surgePush = -0.045 * uSurge * fallMask * (1.0 - smoothstep(0.74, 1.0, uv.y));
  vec3 pos = position + normal * disp + vec3(surgePush, 0.0, 0.0);

  vec4 worldPosition = modelMatrix * vec4(pos, 1.0);
  vWorldPos = worldPosition.xyz;

  // Strict GLSL ES 1.00 normal transform (avoids GLSL ES 3.00 mat3(mat4) constructor)
  vec3 rawWorldN = (modelMatrix * vec4(normal, 0.0)).xyz;
  float nLen = length(rawWorldN);
  vWorldNormal = (nLen > 0.0001) ? (rawWorldN / nLen) : vec3(0.0, 1.0, 0.0);

  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const CASCADE_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uPhase;
uniform float uDetail;
uniform float uIsVeil;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

vec3 wcSafeNormalize(vec3 v, vec3 fb) {
  float len = length(v);
  return (len > 0.0001) ? (v / len) : fb;
}

void main() {
  vec3 viewDir = wcSafeNormalize(cameraPosition - vWorldPos, vec3(0.0, 1.0, 0.0));

  vec3 baseNormal = wcSafeNormalize(vWorldNormal, vec3(0.0, 1.0, 0.0));
  if (!gl_FrontFacing) {
    baseNormal = -baseNormal;
  }

  // Gravity-accelerated downward UV stretch driven by monotonic CPU uFlowTime
  float flowV = vUv.y * (1.0 + 0.68 * vUv.y);

  float warp = snoise2(vec2(vUv.x * 3.6 + uPhase, flowV * 2.4 - uFlowTime * 2.5)) * 0.17;

  // Multi-scale fast-falling anisotropic water & froth streaks
  float broadRaw = fbm2(vec2(vUv.x * 5.2 + warp, flowV * 2.1 - uFlowTime * 3.0));
  float streakRaw = fbm2(vec2(vUv.x * 13.5 - warp * 1.35 + uPhase * 0.7, flowV * 4.5 - uFlowTime * 5.6));
  float fineRaw = snoise2(vec2(vUv.x * 26.0 + uPhase * 2.3, flowV * 9.5 - uFlowTime * 8.6));

  float broad = clamp(broadRaw * 0.5 + 0.5, 0.0, 1.0);
  float streaks = clamp(streakRaw * 0.5 + 0.5, 0.0, 1.0);
  float fine = clamp(fineRaw * 0.5 + 0.5, 0.0, 1.0);

  // Subtle caustic refraction filaments travelling down the liquid sheet (NaN-safe quartic)
  vec2 vor = voronoi2(vec2(vUv.x * 4.5 + warp * 0.8, flowV * 3.4 - uFlowTime * 3.8));
  float causticBase = clamp(1.0 - abs(vor.y - vor.x) * 2.6, 0.0, 1.0);
  float causticSq = causticBase * causticBase;
  float causticLine = causticSq * causticSq;

  // Perturb normal for crisp dancing specular water glints
  vec3 refAxis = abs(baseNormal.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 tangentX = wcSafeNormalize(cross(refAxis, baseNormal), vec3(1.0, 0.0, 0.0));
  vec3 tangentY = wcSafeNormalize(cross(baseNormal, tangentX), vec3(0.0, 0.0, 1.0));
  float gradX = (streaks - 0.5) * 0.42 + (fine - 0.5) * 0.24 * uDetail;
  float gradY = (broad - 0.5) * 0.30;
  vec3 perturbedN = wcSafeNormalize(baseNormal + tangentX * gradX + tangentY * gradY, baseNormal);

  float ndotv = clamp(dot(perturbedN, viewDir), 0.0, 1.0);
  float fresnel = fresnelSchlick(ndotv, 0.04);

  // Edge feathering + shimmering liquid margin
  float edgeDist = min(vUv.x, 1.0 - vUv.x);
  float edgeSoft = smoothstep(0.0, 0.14, edgeDist);
  float edgeSheen = (1.0 - smoothstep(0.04, 0.24, edgeDist)) * edgeSoft;

  float entryFade = smoothstep(0.0, 0.08, vUv.y);
  float plungeFade = 1.0 - smoothstep(0.93, 1.0, vUv.y);
  float endMask = entryFade * plungeFade;

  // Turbulence rises sharply at the spillway lip crest and at plunge impact
  float lipDelta = (vUv.y - 0.22) * 8.2;
  float lipCrest = exp(-(lipDelta * lipDelta));
  float plungeZone = smoothstep(0.60, 0.94, vUv.y);

  // Frothy aerated streak mask (crisp lacy filaments over deep glossy sapphire water)
  float ridgeFoam = smoothstep(0.62, 0.88, streaks * 0.72 + fine * 0.28);
  float crestFoam = lipCrest * (0.28 + 0.42 * streaks);
  float plungeFoam = plungeZone * (0.36 + 0.48 * smoothstep(0.38, 0.78, streaks * 0.65 + broad * 0.35));
  float edgeFoam = edgeSheen * (0.28 + 0.36 * fine);
  float foamFactor = clamp(
    ridgeFoam * 0.62 + crestFoam * 0.46 + plungeFoam * 0.76 + edgeFoam * 0.34 + uSurge * 0.10,
    0.0,
    1.0
  );

  // Specular highlights from silver-ice zenith light and aqua refraction core (NaN-safe half-vectors)
  vec3 zenithDir = normalize(vec3(0.25, 0.92, 0.28));
  vec3 coreDir = normalize(vec3(-0.55, 0.62, -0.30));
  vec3 halfZenith = wcSafeNormalize(zenithDir + viewDir, perturbedN);
  vec3 halfCore = wcSafeNormalize(coreDir + viewDir, perturbedN);

  float specZenith = pow(max(dot(perturbedN, halfZenith), 0.0001), 76.0);
  float specCore = pow(max(dot(perturbedN, halfCore), 0.0001), 32.0);

  // Deep wet sapphire-to-aquamarine translucent liquid palette (avoids icy-white washout)
  vec3 deepAqua = vec3(0.008, 0.16, 0.42);
  vec3 brightAqua = vec3(0.03, 0.54, 0.80);
  vec3 foamColor = vec3(0.74, 0.93, 0.99);
  vec3 rimColor = vec3(0.46, 0.88, 1.0);

  float bodyGrad = clamp(0.28 + 0.48 * broad + 0.20 * plungeZone, 0.0, 1.0);
  vec3 waterCol = mix(deepAqua, brightAqua, bodyGrad);
  waterCol += vec3(0.04, 0.56, 0.84) * causticLine * (0.32 + 0.22 * uSurge);
  waterCol = mix(waterCol, foamColor, foamFactor * 0.78);

  // Crisp Schlick Fresnel specular rim & highlights (controlled HDR matching hydroVortex ceiling)
  vec3 specCol = rimColor * (specZenith * 0.88 + fresnel * 0.44 + edgeSheen * 0.30)
    + vec3(0.08, 0.68, 0.94) * (specCore * 0.38);

  float glowBoost = 0.78 + 0.22 * uIntensity + 0.26 * uSurge;
  vec3 finalColor = (waterCol + specCol) * glowBoost;

  // Discipline HDR ceiling so waterfalls stay wet sapphire-aqua with crisp specular glints
  finalColor = min(finalColor, vec3(0.95, 1.20, 1.38));

  float baseAlpha = mix(0.46, 0.88, clamp(foamFactor * 0.68 + fresnel * 0.45, 0.0, 1.0));
  float sheetAlpha = baseAlpha * edgeSoft * endMask * clamp(0.60 + 0.40 * uIntensity, 0.25, 1.0);

  // Inner aerated veil variant: subtle additive cyan-pearl depth curtain
  if (uIsVeil > 0.5) {
    float veilStreak = clamp(foamFactor * 0.80 + causticLine * 0.38, 0.0, 1.0);
    vec3 veilCol = mix(vec3(0.04, 0.54, 0.82), foamColor, veilStreak) * (0.44 + 0.20 * uSurge);
    float veilAlpha = veilStreak * edgeSoft * endMask * (0.18 + 0.09 * uSurge) * clamp(uIntensity, 0.2, 1.2);
    gl_FragColor = vec4(veilCol, veilAlpha);
    return;
  }

  gl_FragColor = vec4(finalColor, sheetAlpha);
}
`;

const PLUNGE_FOAM_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uPhase;

varying vec2 vUv;

void main() {
  vUv = uv;
  vec2 centered = uv * 2.0 - 1.0;
  float r = length(centered);

  // Gentle boiling surface heave strictly inside the plunge core
  float coreMask = 1.0 - smoothstep(0.08, 0.82, r);
  float boil = snoise2(centered * 3.8 - vec2(uFlowTime * 2.4, uPhase)) * 0.5 + 0.5;
  float lift = coreMask * (0.010 + 0.024 * boil) * (0.7 + 0.3 * uIntensity + 0.45 * uSurge);

  vec3 pos = position + vec3(0.0, lift, 0.0);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;

const PLUNGE_FOAM_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uPhase;

varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  // Slightly elongate the foam apron along the inward water inflow axis
  vec2 flowP = vec2(p.x * 0.88 + 0.08, p.y * 1.12);
  float r = length(flowP);
  if (r > 1.0) {
    discard;
  }

  float angle = (r > 0.0001) ? atan(flowP.y, flowP.x) : 0.0;

  // Outward-advecting frothy turbulence and cellular seafoam bubbles (monotonic uFlowTime)
  vec2 radialDir = (r > 0.0001) ? (flowP / r) : vec2(1.0, 0.0);
  vec2 advectUv = flowP * 3.6 - radialDir * (uFlowTime * 1.65) + vec2(uPhase, -uPhase * 0.6);

  float fbmVal = clamp(fbm2(advectUv) * 0.5 + 0.5, 0.0, 1.0);
  vec2 vor = voronoi2(advectUv * 1.45 + vec2(sin(angle * 3.0 + uFlowTime * 1.4) * 0.25, 0.0));
  float bubbleWeb = 1.0 - smoothstep(0.02, 0.18, abs(vor.y - vor.x));

  // Expanding concentric splash rings radiating away from stream impact
  float ringPhase = fract(r * 2.6 - uFlowTime * 1.15 + uPhase * 0.17);
  float rippleRing = smoothstep(0.0, 0.16, ringPhase) * (1.0 - smoothstep(0.16, 0.55, ringPhase));
  rippleRing *= (1.0 - smoothstep(0.25, 0.95, r)) * smoothstep(0.10, 0.30, r);

  // Dense turbulent impact collar around r = 0.08..0.44 (NaN-safe square, no negative pow)
  float dCollar = (r - 0.24) * 4.4;
  float collarRing = exp(-(dCollar * dCollar));
  float coreSplash = 1.0 - smoothstep(0.04, 0.42, r);
  float outerFade = 1.0 - smoothstep(0.38, 0.98, r);

  float foamDensity = coreSplash * (0.65 + 0.35 * fbmVal)
    + collarRing * (0.55 + 0.45 * fbmVal)
    + rippleRing * (0.42 * fbmVal + 0.35 * bubbleWeb)
    + outerFade * bubbleWeb * fbmVal * 0.38;

  // Lacy FBM edge erosion so outer seafoam dissolves organically into basin water
  float laceCutoff = mix(0.14, 0.62, smoothstep(0.28, 0.92, r));
  float foamMask = smoothstep(laceCutoff, laceCutoff + 0.34, foamDensity) * outerFade;

  vec3 aquaShadow = vec3(0.03, 0.44, 0.68);
  vec3 brightFoam = vec3(0.76, 0.93, 0.99);
  vec3 hdrCore = vec3(0.90, 1.08, 1.18);

  vec3 col = mix(aquaShadow, brightFoam, clamp(foamDensity * 0.82, 0.0, 1.0));
  col = mix(col, hdrCore, coreSplash * (0.28 + 0.22 * uSurge));
  col *= (0.80 + 0.18 * uIntensity + 0.22 * uSurge);
  col = min(col, vec3(0.96, 1.14, 1.24));

  float alpha = clamp(foamMask * (0.76 + 0.12 * uSurge) * clamp(0.55 + 0.45 * uIntensity, 0.25, 1.0), 0.0, 0.88);

  gl_FragColor = vec4(col, alpha);
}
`;

const SPLASH_CROWN_VERTEX_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uPhase;

varying vec2 vUv;

void main() {
  vUv = uv;
  float flutter = snoise2(vec2(uv.x * 7.0 + uPhase, uv.y * 2.5 - uFlowTime * 4.2));
  float heightScale = 0.75 + 0.32 * uIntensity + 0.50 * uSurge;

  vec3 pos = position;
  pos.y *= heightScale;
  pos += normal * (flutter * 0.032 * uv.y);

  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
`;

const SPLASH_CROWN_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uFlowTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uPhase;

varying vec2 vUv;

void main() {
  float upNoise = clamp(fbm2(vec2(vUv.x * 9.0 + uPhase, vUv.y * 3.0 - uFlowTime * 4.8)) * 0.5 + 0.5, 0.0, 1.0);
  float fineMist = clamp(snoise2(vec2(vUv.x * 18.0 - uPhase * 1.4, vUv.y * 5.2 - uFlowTime * 7.2)) * 0.5 + 0.5, 0.0, 1.0);

  float bottomFade = smoothstep(0.0, 0.18, vUv.y);
  float topFade = 1.0 - smoothstep(0.38, 1.0, vUv.y);
  float wisps = smoothstep(0.36, 0.82, upNoise * 0.68 + fineMist * 0.32);

  vec3 mistCol = mix(vec3(0.06, 0.58, 0.86), vec3(0.72, 0.94, 1.0), wisps);
  mistCol *= (0.64 + 0.18 * uIntensity + 0.28 * uSurge);

  float alpha = wisps * bottomFade * topFade * (0.28 + 0.14 * uSurge) * clamp(0.50 + 0.50 * uIntensity, 0.2, 1.0);
  gl_FragColor = vec4(mistCol, alpha);
}
`;

const TIDE_RUNES_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
varying vec3 vLocalPos;

void main() {
  vUv = uv;
  vLocalPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const TIDE_RUNES_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

varying vec2 vUv;
varying vec3 vLocalPos;

// Clean ocean-tide calligraphic rune & wave-scroll inlay pattern
float wcTideGlyphMask(float theta, float radial) {
  float twoPi = 6.28318530;
  float cellCount = 24.0;
  float u = fract(theta / twoPi * cellCount);
  float cellId = floor(theta / twoPi * cellCount);
  float v = radial;

  // Delicate double concentric inlaid hairline rings framing the rune band
  float innerHairline = 1.0 - smoothstep(0.012, 0.055, abs(v - 0.15));
  float outerHairline = 1.0 - smoothstep(0.012, 0.055, abs(v - 0.85));

  // Flowing sinusoidal tidal wave ribbon winding continuously around the rim
  float waveY = 0.50 + 0.17 * sin(theta * 24.0);
  float waveRibbon = 1.0 - smoothstep(0.015, 0.068, abs(v - waveY));

  // Secondary counter-phase delicate crest curve
  float crestY = 0.50 - 0.15 * sin(theta * 24.0 + 1.5707963);
  float crestLine = (1.0 - smoothstep(0.012, 0.045, abs(v - crestY))) * smoothstep(0.18, 0.35, abs(u - 0.5));

  // Carved tidal diamond droplet / crescent node at each glyph center
  vec2 c = vec2((u - 0.5) * 1.45, (v - 0.5) * 2.1);
  float diamondDist = abs(c.x) + abs(c.y);
  float diamondNode = (1.0 - smoothstep(0.24, 0.36, diamondDist)) - (1.0 - smoothstep(0.10, 0.18, diamondDist)) * 0.45;

  // Alternating arcane vertical tide-ticks flanking odd cells
  float isOdd = mod(cellId, 2.0);
  float tickA = (1.0 - smoothstep(0.015, 0.055, abs(u - 0.16))) * (1.0 - smoothstep(0.20, 0.30, abs(v - 0.5)));
  float tickB = (1.0 - smoothstep(0.015, 0.055, abs(u - 0.84))) * (1.0 - smoothstep(0.20, 0.30, abs(v - 0.5)));
  float ticks = (tickA + tickB) * (0.45 + 0.55 * isOdd);

  // Subtle carved crescent moon-tide arcs in even cells
  float arcDist = abs(length(c - vec2(0.0, 0.06)) - 0.32);
  float crescentArc = (1.0 - smoothstep(0.015, 0.055, arcDist)) * smoothstep(-0.08, 0.12, c.y) * (1.0 - isOdd);

  float pattern = max(
    max(innerHairline * 0.72, outerHairline * 0.72),
    max(waveRibbon * 0.88, max(crestLine * 0.55, max(diamondNode * 0.95, max(ticks * 0.75, crescentArc * 0.90))))
  );

  // Subtle cardinal accent behind the 4 carved spillway piers (restrained to avoid bloom hotspots)
  float cardinalAlign = pow(max(abs(cos(theta * 2.0)), 0.0001), 16.0);
  float cardinalNode = cardinalAlign * (1.0 - smoothstep(0.08, 0.32, abs(v - 0.5))) * 0.22;

  // Clean outer border fade of the ring geometry
  float edgeMask = smoothstep(0.0, 0.08, v) * (1.0 - smoothstep(0.92, 1.0, v));

  return clamp((pattern + cardinalNode) * edgeMask, 0.0, 1.0);
}

void main() {
  float theta = atan(vLocalPos.z, vLocalPos.x);
  if (theta < 0.0) {
    theta += 6.28318530;
  }

  float glyph = wcTideGlyphMask(theta, vUv.y);
  if (glyph < 0.01) {
    discard;
  }

  // Smooth ocean-tide bioluminescent swells travelling around the marble rim
  float tidePrimary = 0.5 + 0.5 * sin(theta * 2.0 - uTime * 1.05);
  float tideSecondary = 0.5 + 0.5 * sin(theta * 4.0 + uTime * 0.62);
  float lunarBreath = 0.84 + 0.16 * sin(uTime * 0.75);

  // Subtle shimmering caustic sparkle inside the carved aqua inlay (NaN-safe quartic)
  vec2 vor = voronoi2(vec2(theta * 3.2 - uTime * 0.35, vUv.y * 2.2 + uTime * 0.22));
  float causticBase = clamp(1.0 - abs(vor.y - vor.x) * 2.8, 0.0, 1.0);
  float causticSq = causticBase * causticBase;
  float causticGlint = causticSq * causticSq;

  // Interactive pointer luminescence along the nearest rim arc
  float ptrDist = length(vLocalPos.xz - uLocalPointer.xz);
  float ptrGlow = exp(-ptrDist * ptrDist * 0.38) * uPointerStrength;

  float pulse = lunarBreath * (0.50 + 0.34 * tidePrimary + 0.16 * tideSecondary)
    + causticGlint * 0.24
    + ptrGlow * 0.55
    + uSurge * 0.38;

  // Saturated cyan-teal bioluminescence (low red channel prevents white bloom orb on pale marble)
  vec3 deepTeal = vec3(0.00, 0.32, 0.52);
  vec3 aquaGlow = vec3(0.02, 0.66, 0.88);
  vec3 pearlPeak = vec3(0.28, 0.88, 1.00);

  vec3 col = mix(deepTeal, aquaGlow, clamp(0.42 + 0.58 * tidePrimary, 0.0, 1.0));
  col = mix(col, pearlPeak, clamp(causticGlint * 0.38 + ptrGlow * 0.42 + uSurge * 0.28, 0.0, 0.78));

  float energy = (0.44 + 0.24 * uIntensity) * pulse;
  vec3 finalColor = min(col * energy, vec3(0.55, 0.96, 1.15));

  float alpha = clamp(glyph * (0.48 + 0.32 * tidePrimary + 0.20 * uSurge + 0.28 * ptrGlow), 0.0, 0.88);
  gl_FragColor = vec4(finalColor, alpha);
}
`;

// ---------------------------------------------------------------------------
// Procedural Geometry Builders
// ---------------------------------------------------------------------------

/**
 * Evaluates the C1-continuous centerline of a spillway cascade pouring inward
 * along local +X -> -X from the carved elevated trough lip into the basin.
 */
function sampleCascadeCenterline(v: number, outPos: THREE.Vector2): void {
  const vLip = 0.22;
  if (v <= vLip) {
    const s = v / vLip;
    // Gentle downhill glide inside the carved marble trough (r = 3.14 -> 2.68)
    const x = 3.14 - 0.46 * s;
    const y = 1.065 - 0.045 * s * s;
    outPos.set(x, y);
  } else {
    const t = (v - vLip) / (1.0 - vLip);
    // Smooth parabolic free-fall crossing WATER_SURFACE_Y (0.45) at r ~ 2.15
    // and terminating cleanly at y = 0.41 so Gerstner dips never expose a gap.
    const x = 2.68 - 0.56 * t;
    const y = 1.02 - 0.11 * t - 0.50 * t * t;
    outPos.set(x, y);
  }
}

/**
 * Builds a sculpted 3D convex-curved parabolic water-sheet ribbon geometry
 * with exact analytical normals and smooth width contraction/fanning.
 */
function createCascadeSheetGeometry(
  widthSegs: number,
  lenSegs: number,
  normalOffset: number,
  widthScale: number,
): THREE.BufferGeometry {
  const cols = widthSegs + 1;
  const rows = lenSegs + 1;
  const vertCount = cols * rows;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  const pCurr = new THREE.Vector2();
  const pPrev = new THREE.Vector2();
  const pNext = new THREE.Vector2();

  let vIdx = 0;
  let uvIdx = 0;

  for (let j = 0; j < rows; j++) {
    const v = j / lenSegs;
    const vMinus = Math.max(0.0, v - 0.005);
    const vPlus = Math.min(1.0, v + 0.005);

    sampleCascadeCenterline(v, pCurr);
    sampleCascadeCenterline(vMinus, pPrev);
    sampleCascadeCenterline(vPlus, pNext);

    // Flow tangent in XY plane (pointing inward -X and downward -Y)
    let tx = pNext.x - pPrev.x;
    let ty = pNext.y - pPrev.y;
    const tLen = Math.hypot(tx, ty) || 1.0;
    tx /= tLen;
    ty /= tLen;

    // Upward/inward convex crest normal in XY plane (perpendicular to flow):
    // Since flow tangent moves (-X, -Y), rotating tangent 90 deg CW gives (ty, -tx) -> (-X, +Y),
    // pointing straight +Y up out of the trough and outward/skyward along the falling parabolic arch.
    const nxBase = ty;
    const nyBase = -tx;

    // Surface-tension waist mid-fall, then aerated plunge fanning
    const fallFactor = THREE.MathUtils.smoothstep(v, 0.18, 0.96);
    const waist = -0.025 * Math.sin(fallFactor * Math.PI);
    const fan = 0.048 * fallFactor * fallFactor;
    const halfWidth = (0.205 + waist + fan) * widthScale;

    // 3D curved cylindrical arch thickness along sheet normal
    const archAmp = 0.016 + 0.044 * THREE.MathUtils.smoothstep(v, 0.16, 0.52);

    for (let i = 0; i < cols; i++) {
      const uNorm = i / widthSegs;
      const u = uNorm * 2.0 - 1.0; // [-1, 1]

      // Smooth convex water-sheet cross-section curving gently back at edges
      const arch = (1.0 - u * u) * archAmp + normalOffset;
      const dArchDu = -2.0 * u * archAmp;

      const px = pCurr.x + nxBase * arch;
      const py = pCurr.y + nyBase * arch;
      const pz = u * halfWidth;

      positions[vIdx] = px;
      positions[vIdx + 1] = py;
      positions[vIdx + 2] = pz;

      // Exact analytical outward normal = dP/dv x dP/du
      // dP/dv = (tx, ty, 0), dP/du = (nxBase * dArchDu, nyBase * dArchDu, halfWidth)
      const dudx = nxBase * dArchDu;
      const dudy = nyBase * dArchDu;
      const dudz = halfWidth;

      let nx = ty * dudz;
      let ny = -tx * dudz;
      let nz = tx * dudy - ty * dudx;
      const nLen = Math.hypot(nx, ny, nz) || 1.0;
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;

      normals[vIdx] = nx;
      normals[vIdx + 1] = ny;
      normals[vIdx + 2] = nz;

      uvs[uvIdx] = uNorm;
      uvs[uvIdx + 1] = v;

      vIdx += 3;
      uvIdx += 2;
    }
  }

  for (let j = 0; j < lenSegs; j++) {
    for (let i = 0; i < widthSegs; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = (j + 1) * cols + i;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Builds an annular ring lying in XZ with polar UV mapping (u = angle, v = radial 0..1)
 * for seamless glowing tide-runes inlaid around the outer marble rim.
 */
function createTideRuneRingGeometry(
  innerRadius: number,
  outerRadius: number,
  radialSegments: number,
): THREE.BufferGeometry {
  const cols = radialSegments + 1;
  const vertCount = cols * 2;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  for (let i = 0; i <= radialSegments; i++) {
    const frac = i / radialSegments;
    const angle = frac * Math.PI * 2.0;
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);

    const innerIdx = i * 2;
    const outerIdx = innerIdx + 1;

    positions[innerIdx * 3] = ca * innerRadius;
    positions[innerIdx * 3 + 1] = 0.0;
    positions[innerIdx * 3 + 2] = sa * innerRadius;

    normals[innerIdx * 3] = 0.0;
    normals[innerIdx * 3 + 1] = 1.0;
    normals[innerIdx * 3 + 2] = 0.0;

    uvs[innerIdx * 2] = frac;
    uvs[innerIdx * 2 + 1] = 0.0;

    positions[outerIdx * 3] = ca * outerRadius;
    positions[outerIdx * 3 + 1] = 0.0;
    positions[outerIdx * 3 + 2] = sa * outerRadius;

    normals[outerIdx * 3] = 0.0;
    normals[outerIdx * 3 + 1] = 1.0;
    normals[outerIdx * 3 + 2] = 0.0;

    uvs[outerIdx * 2] = frac;
    uvs[outerIdx * 2 + 1] = 1.0;
  }

  for (let i = 0; i < radialSegments; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b);
    indices.push(b, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Builds an upturned flared open splash-mist crown around a cascade plunge point.
 */
function createSplashCrownGeometry(
  radialSegments: number,
  heightSegments: number,
): THREE.BufferGeometry {
  const cols = radialSegments + 1;
  const rows = heightSegments + 1;
  const vertCount = cols * rows;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  let pIdx = 0;
  let uvIdx = 0;

  for (let j = 0; j < rows; j++) {
    const v = j / heightSegments;
    // Curve gently outward as rebound droplets flare up from the basin surface
    const rX = 0.24 + 0.24 * Math.pow(v, 0.78);
    const rZ = 0.28 + 0.24 * Math.pow(v, 0.78);
    const y = v * 0.30;

    for (let i = 0; i < cols; i++) {
      const u = i / radialSegments;
      const angle = u * Math.PI * 2.0;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);

      positions[pIdx] = ca * rX;
      positions[pIdx + 1] = y;
      positions[pIdx + 2] = sa * rZ;

      const nx = ca * 0.85;
      const ny = 0.52;
      const nz = sa * 0.85;
      const len = Math.hypot(nx, ny, nz) || 1.0;

      normals[pIdx] = nx / len;
      normals[pIdx + 1] = ny / len;
      normals[pIdx + 2] = nz / len;

      uvs[uvIdx] = u;
      uvs[uvIdx + 1] = v;

      pIdx += 3;
      uvIdx += 2;
    }
  }

  for (let j = 0; j < heightSegments; j++) {
    for (let i = 0; i < radialSegments; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = (j + 1) * cols + i;
      const d = c + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Builds a single carved elevated stone spillway cheek-wall silhouette
 * cantilevered cleanly inward from the inner coping parapet (`x = 2.64..3.29`).
 */
function createSpoutCheekWallGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  // Profile in XY plane: x runs from 2.65 (nozzle lip) to 3.29 (outer crest inside r = 3.356 pearl inlay)
  shape.moveTo(2.66, 0.96);
  shape.lineTo(3.29, 0.94);
  shape.lineTo(3.29, 1.17);
  shape.quadraticCurveTo(3.14, 1.18, 2.97, 1.14);
  shape.lineTo(2.70, 1.09);
  shape.quadraticCurveTo(2.64, 1.07, 2.64, 1.01);
  shape.closePath();

  const extrudeSettings: THREE.ExtrudeGeometryOptions = {
    depth: 0.082,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.014,
    bevelThickness: 0.014,
  };

  const geo = new THREE.ExtrudeGeometry(shape, extrudeSettings);
  // Center extrusion around Z = 0
  geo.translate(0, 0, -0.041);
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// Sub-Module Factory
// ---------------------------------------------------------------------------

export function createWaterCascadeAndLights(
  ctx: ElementContext,
): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'water-cascade-and-lights';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // -------------------------------------------------------------------------
  // 1. Shared Architectural Materials for the 4 Carved Elevated Water-Spouts
  // -------------------------------------------------------------------------
  const honedMarbleMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x7c97aa,
      map: ctx.textures.rockAlbedo,
      bumpMap: ctx.textures.rockBump,
      bumpScale: 0.025,
      roughnessMap: ctx.textures.rockRoughness,
      roughness: 0.34,
      metalness: 0.14,
    }),
  );

  const wetSlateMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1d3549,
      map: ctx.textures.rockAlbedo,
      bumpMap: ctx.textures.rockBump,
      bumpScale: 0.032,
      roughnessMap: ctx.textures.rockRoughness,
      roughness: 0.20,
      metalness: 0.18,
    }),
  );

  const silverInlayMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xcbe8f5,
      roughness: 0.24,
      metalness: 0.82,
    }),
  );

  const spoutJewelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0ca0d4,
      emissive: 0x0088cc,
      emissiveIntensity: 0.65,
      roughness: 0.18,
      metalness: 0.14,
    }),
  );

  // -------------------------------------------------------------------------
  // 2. Shared Geometries for Spouts, Cascades, Plunge Collars & Splash Crowns
  // -------------------------------------------------------------------------
  // Pedestal pier seated strictly inside basin.ts's dark-slate coping parapet
  // (r = 3.04..3.33, y = 0.36..0.95) so the outer marble terrace & pearl rings stay clean.
  const pierBaseGeo = trackGeo(new THREE.CylinderGeometry(0.175, 0.205, 0.38, 8));
  const pierShaftGeo = trackGeo(new THREE.CylinderGeometry(0.155, 0.18, 0.28, 8));
  const pierCorbelGeo = trackGeo(new THREE.BoxGeometry(0.64, 0.10, 0.50));
  const troughBedGeo = trackGeo(new THREE.BoxGeometry(0.62, 0.072, 0.44));
  const troughLipGeo = trackGeo(new THREE.CylinderGeometry(0.036, 0.036, 0.44, 12));
  const rearHoodGeo = trackGeo(new THREE.BoxGeometry(0.12, 0.22, 0.54));
  const silverCollarGeo = trackGeo(new THREE.BoxGeometry(0.66, 0.024, 0.52));
  const keystoneJewelGeo = trackGeo(new THREE.OctahedronGeometry(0.064, 0));
  const cheekWallGeo = trackGeo(createSpoutCheekWallGeometry());

  // Translucent curved waterfall ribbon sheets (primary + inner aerated veil)
  const cascadePrimaryGeo = trackGeo(createCascadeSheetGeometry(22, 40, 0.0, 1.0));
  const cascadeVeilGeo = trackGeo(createCascadeSheetGeometry(14, 28, -0.04, 0.88));

  // Horizontal plunge-pool foam apron & upturned splash crown
  const plungeFoamGeo = trackGeo(new THREE.PlaneGeometry(1.62, 1.38, 22, 22));
  plungeFoamGeo.rotateX(-Math.PI * 0.5);

  const splashCrownGeo = trackGeo(createSplashCrownGeometry(28, 10));

  // Collect per-cascade shader materials & veil meshes for updates + quality scaling
  const cascadeMaterials: THREE.ShaderMaterial[] = [];
  const plungeFoamMaterials: THREE.ShaderMaterial[] = [];
  const splashCrownMaterials: THREE.ShaderMaterial[] = [];
  const veilMeshes: THREE.Mesh[] = [];

  for (let i = 0; i < SPOUT_ANGLES.length; i++) {
    const angle = SPOUT_ANGLES[i];
    const phase = i * 1.5707963 + 0.43;

    const spoutPivot = new THREE.Group();
    spoutPivot.name = `water-spillway-${i}`;
    spoutPivot.rotation.y = angle;

    // --- Architectural Carved Spout Pedestal & Trough (opaque, seated in coping niche) ---
    const pierBase = new THREE.Mesh(pierBaseGeo, wetSlateMat);
    pierBase.position.set(3.15, 0.55, 0.0);
    pierBase.rotation.y = Math.PI * 0.125;
    pierBase.castShadow = true;
    pierBase.receiveShadow = true;
    spoutPivot.add(pierBase);

    const pierShaft = new THREE.Mesh(pierShaftGeo, honedMarbleMat);
    pierShaft.position.set(3.14, 0.81, 0.0);
    pierShaft.rotation.y = Math.PI * 0.125;
    pierShaft.castShadow = true;
    pierShaft.receiveShadow = true;
    spoutPivot.add(pierShaft);

    const corbel = new THREE.Mesh(pierCorbelGeo, wetSlateMat);
    corbel.position.set(2.97, 0.94, 0.0);
    corbel.castShadow = true;
    corbel.receiveShadow = true;
    spoutPivot.add(corbel);

    const silverCollar = new THREE.Mesh(silverCollarGeo, silverInlayMat);
    silverCollar.position.set(2.97, 0.992, 0.0);
    silverCollar.receiveShadow = true;
    spoutPivot.add(silverCollar);

    const troughBed = new THREE.Mesh(troughBedGeo, wetSlateMat);
    troughBed.position.set(2.97, 1.005, 0.0);
    troughBed.rotation.z = 0.075; // Slopes gently inward toward the lip
    troughBed.receiveShadow = true;
    spoutPivot.add(troughBed);

    const troughLip = new THREE.Mesh(troughLipGeo, honedMarbleMat);
    troughLip.position.set(2.675, 0.995, 0.0);
    troughLip.rotation.x = Math.PI * 0.5;
    troughLip.receiveShadow = true;
    spoutPivot.add(troughLip);

    const rearHood = new THREE.Mesh(rearHoodGeo, honedMarbleMat);
    rearHood.position.set(3.24, 1.09, 0.0);
    rearHood.castShadow = true;
    rearHood.receiveShadow = true;
    spoutPivot.add(rearHood);

    const leftCheek = new THREE.Mesh(cheekWallGeo, honedMarbleMat);
    leftCheek.position.set(0.0, 0.0, 0.242);
    leftCheek.castShadow = true;
    leftCheek.receiveShadow = true;
    spoutPivot.add(leftCheek);

    const rightCheek = new THREE.Mesh(cheekWallGeo, honedMarbleMat);
    rightCheek.position.set(0.0, 0.0, -0.242);
    rightCheek.castShadow = true;
    rightCheek.receiveShadow = true;
    spoutPivot.add(rightCheek);

    // Bioluminescent aqua keystone gem inlaid on the outer crown of each spout
    const jewel = new THREE.Mesh(keystoneJewelGeo, spoutJewelMat);
    jewel.position.set(3.315, 1.10, 0.0);
    jewel.scale.set(0.7, 1.25, 0.95);
    spoutPivot.add(jewel);

    // --- Primary Sculpted Curved Water-Sheet Ribbon ---
    const primaryMat = trackMat(
      new THREE.ShaderMaterial({
        vertexShader: CASCADE_VERTEX_SHADER,
        fragmentShader: CASCADE_FRAGMENT_SHADER,
        uniforms: {
          uFlowTime: { value: 0.0 },
          uIntensity: { value: 1.0 },
          uSurge: { value: 0.0 },
          uPhase: { value: phase },
          uDetail: { value: ctx.quality === 'balanced' ? 0.72 : ctx.quality === 'ultra' ? 1.2 : 1.0 },
          uIsVeil: { value: 0.0 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.NormalBlending,
      }),
    );
    cascadeMaterials.push(primaryMat);

    const primarySheet = new THREE.Mesh(cascadePrimaryGeo, primaryMat);
    primarySheet.name = `water-cascade-sheet-${i}`;
    primarySheet.renderOrder = 12;
    primarySheet.frustumCulled = false;
    spoutPivot.add(primarySheet);

    // --- Inner Aerated Froth-Veil Curtain (gives real 3D liquid volume) ---
    const veilMat = trackMat(
      new THREE.ShaderMaterial({
        vertexShader: CASCADE_VERTEX_SHADER,
        fragmentShader: CASCADE_FRAGMENT_SHADER,
        uniforms: {
          uFlowTime: { value: 0.0 },
          uIntensity: { value: 1.0 },
          uSurge: { value: 0.0 },
          uPhase: { value: phase + 2.1 },
          uDetail: { value: ctx.quality === 'balanced' ? 0.72 : 1.0 },
          uIsVeil: { value: 1.0 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      }),
    );
    cascadeMaterials.push(veilMat);

    const veilSheet = new THREE.Mesh(cascadeVeilGeo, veilMat);
    veilSheet.name = `water-cascade-veil-${i}`;
    veilSheet.renderOrder = 12;
    veilSheet.visible = ctx.quality !== 'balanced';
    veilSheet.frustumCulled = false;
    veilMeshes.push(veilSheet);
    spoutPivot.add(veilSheet);

    // --- Foamy White Plunge-Pool Collar where stream hits WATER_SURFACE_Y ---
    const plungeFoamMat = trackMat(
      new THREE.ShaderMaterial({
        vertexShader: PLUNGE_FOAM_VERTEX_SHADER,
        fragmentShader: PLUNGE_FOAM_FRAGMENT_SHADER,
        uniforms: {
          uFlowTime: { value: 0.0 },
          uIntensity: { value: 1.0 },
          uSurge: { value: 0.0 },
          uPhase: { value: phase },
        },
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        side: THREE.DoubleSide,
        blending: THREE.NormalBlending,
      }),
    );
    plungeFoamMaterials.push(plungeFoamMat);

    const plungeFoam = new THREE.Mesh(plungeFoamGeo, plungeFoamMat);
    plungeFoam.name = `water-plunge-collar-${i}`;
    plungeFoam.position.set(PLUNGE_RADIUS, WATER_SURFACE_Y + 0.022, 0.0);
    plungeFoam.renderOrder = 12;
    spoutPivot.add(plungeFoam);

    // --- Upturned Plunge Splash-Mist Crown ---
    const splashCrownMat = trackMat(
      new THREE.ShaderMaterial({
        vertexShader: SPLASH_CROWN_VERTEX_SHADER,
        fragmentShader: SPLASH_CROWN_FRAGMENT_SHADER,
        uniforms: {
          uFlowTime: { value: 0.0 },
          uIntensity: { value: 1.0 },
          uSurge: { value: 0.0 },
          uPhase: { value: phase + 0.9 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      }),
    );
    splashCrownMaterials.push(splashCrownMat);

    const splashCrown = new THREE.Mesh(splashCrownGeo, splashCrownMat);
    splashCrown.name = `water-plunge-splash-${i}`;
    splashCrown.position.set(PLUNGE_RADIUS, WATER_SURFACE_Y - 0.005, 0.0);
    splashCrown.renderOrder = 12;
    spoutPivot.add(splashCrown);

    group.add(spoutPivot);
  }

  // -------------------------------------------------------------------------
  // 3. Glowing Aqua Tide-Runes around the Outer Marble Rim (r = 3.45, y = 0.63)
  // -------------------------------------------------------------------------
  const tideRuneGeo = trackGeo(
    createTideRuneRingGeometry(
      RIM_RUNE_RADIUS - RIM_RUNE_HALF_WIDTH,
      RIM_RUNE_RADIUS + RIM_RUNE_HALF_WIDTH,
      128,
    ),
  );

  const tideRuneMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: TIDE_RUNES_VERTEX_SHADER,
      fragmentShader: TIDE_RUNES_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0.0 },
        uIntensity: { value: 1.0 },
        uSurge: { value: 0.0 },
        uLocalPointer: { value: new THREE.Vector3(0, 0, 0) },
        uPointerStrength: { value: 0.0 },
      },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    }),
  );

  const tideRuneRing = new THREE.Mesh(tideRuneGeo, tideRuneMat);
  tideRuneRing.name = 'water-tide-runes';
  tideRuneRing.position.set(0.0, RIM_RUNE_Y, 0.0);
  tideRuneRing.renderOrder = 12;
  group.add(tideRuneRing);

  // -------------------------------------------------------------------------
  // 4. Dynamic Caustic Lighting Rig (STRICT SHADOW BUDGET: ALL castShadow=false)
  // -------------------------------------------------------------------------
  const coreLight = new THREE.PointLight(0x00c4ff, 8.5, 16.0, 1.9);
  coreLight.name = 'water-core-caustic-light';
  coreLight.position.set(0.0, 2.2, 0.0);
  coreLight.castShadow = false;
  group.add(coreLight);

  const pelagicLight = new THREE.PointLight(0x0055cc, 5.0, 10.0, 1.9);
  pelagicLight.name = 'water-pelagic-underglow-light';
  pelagicLight.position.set(0.0, 0.7, 0.0);
  pelagicLight.castShadow = false;
  group.add(pelagicLight);

  const rimLight = new THREE.PointLight(0xc8f4ff, 3.5, 12.0, 1.9);
  rimLight.name = 'water-silver-rim-light';
  rimLight.position.set(0.0, 4.6, 0.0);
  rimLight.castShadow = false;
  group.add(rimLight);

  // -------------------------------------------------------------------------
  // 5. Lifecycle: update, setQuality, dispose
  // -------------------------------------------------------------------------
  // Instance-scoped scratch & smoothed animation state (zero per-frame allocations)
  const targetLocalPointer = new THREE.Vector3();
  const smoothLocalPointer = new THREE.Vector3();
  let smoothIntensity = 1.0;
  let smoothSurge = 0.0;
  let smoothPointerStrength = 0.0;
  let flowTime = 0.0;
  let disposed = false;

  const setQuality = (quality: QualityTier): void => {
    if (disposed) return;
    const detail = quality === 'balanced' ? 0.72 : quality === 'ultra' ? 1.2 : 1.0;
    const showVeils = quality !== 'balanced';

    for (let i = 0; i < cascadeMaterials.length; i++) {
      cascadeMaterials[i].uniforms.uDetail.value = detail;
    }
    for (let i = 0; i < veilMeshes.length; i++) {
      veilMeshes[i].visible = showVeils;
    }
  };

  const update = (state: ElementUpdateState): void => {
    if (disposed) return;

    const t = state.time;
    const dt = Math.min(Math.max(state.dt, 0.0), 0.1);
    const paramLerp = 1.0 - Math.exp(-dt * 8.0);
    const ptrLerp = 1.0 - Math.exp(-dt * 10.0);

    const targetIntensity = Math.max(0.0, state.intensity);
    const targetSurge = Math.max(0.0, state.surge);
    smoothIntensity += (targetIntensity - smoothIntensity) * paramLerp;
    smoothSurge += (targetSurge - smoothSurge) * paramLerp;

    // Monotonically integrate flow clock so Surge decay / slider drops never reverse waterfalls
    const flowRate = Math.max(0.25, 0.74 + 0.36 * smoothIntensity + 0.50 * smoothSurge);
    flowTime += dt * flowRate;

    // Smoothly damp pointer handoff across the Water boundary (zero snap, zero allocations)
    const ptrActive =
      state.pointer.active && state.pointer.nearestElement === 'water';
    const targetPtrStrength = ptrActive
      ? Math.min(1.0, Math.max(0.0, state.pointer.strength))
      : 0.0;
    smoothPointerStrength += (targetPtrStrength - smoothPointerStrength) * ptrLerp;

    if (ptrActive) {
      const anchor = group.parent ? group.parent.position : ELEMENT_ANCHORS.water;
      targetLocalPointer.copy(state.pointer.worldPos).sub(anchor);
      if (smoothPointerStrength < 0.02) {
        smoothLocalPointer.copy(targetLocalPointer);
      } else {
        smoothLocalPointer.lerp(targetLocalPointer, ptrLerp);
      }
    }

    // Update spillway cascade shaders
    for (let i = 0; i < cascadeMaterials.length; i++) {
      const u = cascadeMaterials[i].uniforms;
      u.uFlowTime.value = flowTime;
      u.uIntensity.value = smoothIntensity;
      u.uSurge.value = smoothSurge;
    }

    // Update plunge-pool foam collars
    for (let i = 0; i < plungeFoamMaterials.length; i++) {
      const u = plungeFoamMaterials[i].uniforms;
      u.uFlowTime.value = flowTime;
      u.uIntensity.value = smoothIntensity;
      u.uSurge.value = smoothSurge;
    }

    // Update splash-mist crowns
    for (let i = 0; i < splashCrownMaterials.length; i++) {
      const u = splashCrownMaterials[i].uniforms;
      u.uFlowTime.value = flowTime;
      u.uIntensity.value = smoothIntensity;
      u.uSurge.value = smoothSurge;
    }

    // Update glowing tide-runes
    const runeUniforms = tideRuneMat.uniforms;
    runeUniforms.uTime.value = t;
    runeUniforms.uIntensity.value = smoothIntensity;
    runeUniforms.uSurge.value = smoothSurge;
    (runeUniforms.uLocalPointer.value as THREE.Vector3).copy(smoothLocalPointer);
    runeUniforms.uPointerStrength.value = smoothPointerStrength;

    // Gentle ocean-tide emissive pulse on the 4 spillway keystone jewels (restrained below bloom whiteout)
    spoutJewelMat.emissiveIntensity =
      (0.55 + 0.14 * Math.sin(t * 1.45)) * (0.65 + 0.35 * smoothIntensity) +
      smoothSurge * 0.32;

    // --- Dynamic Caustic Lighting Animation ---
    const lightScale = 0.35 + 0.65 * smoothIntensity;

    // Smooth wave-like caustic refraction shimmer on core aqua PointLight
    const causticWave =
      1.0 +
      0.11 * Math.sin(t * 2.15) +
      0.07 * Math.sin(t * 3.85 + 1.3) +
      0.045 * Math.cos(t * 6.1 - 0.7);

    const ptrPullX =
      THREE.MathUtils.clamp(smoothLocalPointer.x * 0.14, -0.45, 0.45) *
      smoothPointerStrength;
    const ptrPullZ =
      THREE.MathUtils.clamp(smoothLocalPointer.z * 0.14, -0.45, 0.45) *
      smoothPointerStrength;

    coreLight.intensity =
      8.5 * lightScale * (1.0 + smoothSurge * 0.48) * causticWave;
    coreLight.position.set(
      Math.sin(t * 1.18) * 0.24 + Math.cos(t * 2.42) * 0.08 + ptrPullX,
      2.2 + Math.sin(t * 1.62) * 0.12 + smoothSurge * 0.22,
      Math.cos(t * 1.34) * 0.24 + Math.sin(t * 2.14) * 0.08 + ptrPullZ,
    );

    // Deep pelagic under-glow tide-swell
    const pelagicWave =
      0.92 + 0.12 * Math.sin(t * 1.28 + 0.9) + 0.05 * Math.cos(t * 2.85);
    pelagicLight.intensity =
      5.0 * lightScale * (1.0 + smoothSurge * 0.45) * pelagicWave;
    pelagicLight.position.set(
      Math.cos(t * 0.84) * 0.22,
      0.7 + Math.sin(t * 1.08) * 0.06,
      Math.sin(t * 0.84) * 0.22,
    );

    // Crisp silver-ice rim highlight shimmer over hydro-vortex crest & cascades
    const rimWave =
      0.94 + 0.10 * Math.sin(t * 2.65 + 2.1) + 0.055 * Math.cos(t * 4.35);
    rimLight.intensity =
      3.5 * lightScale * (1.0 + smoothSurge * 0.55) * rimWave;
    rimLight.position.set(
      Math.sin(t * 0.72) * 0.34,
      4.6 + Math.cos(t * 1.04) * 0.14 + smoothSurge * 0.28,
      Math.cos(t * 0.72) * 0.34,
    );
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    for (let i = 0; i < geometries.length; i++) {
      geometries[i].dispose();
    }
    for (let i = 0; i < materials.length; i++) {
      materials[i].dispose();
    }

    geometries.length = 0;
    materials.length = 0;
    cascadeMaterials.length = 0;
    plungeFoamMaterials.length = 0;
    splashCrownMaterials.length = 0;
    veilMeshes.length = 0;
    group.clear();
  };

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
