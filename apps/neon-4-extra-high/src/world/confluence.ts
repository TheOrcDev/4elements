import * as THREE from 'three';
import {
  CONFLUENCE_ANCHOR,
  ELEMENT_ANCHORS,
  ELEMENT_IDS,
} from '../core/constants';
import type {
  ElementContext,
  ElementId,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../core/types';
import { GLSL_NOISE_COMMON } from '../shaders/noise.glsl';

const CORE_LOCAL_Y = 2.6;
const DAIS_RADIUS = 2.3;
const DAIS_HEIGHT = 0.38;
const MEDALLION_RADIUS = 1.48;
const CORE_RADIUS = 0.58;
const HALO_RADIUS = 0.82;
const CONDUIT_LUT_SAMPLES = 128;

interface ConduitPalette {
  readonly id: ElementId;
  readonly primaryHex: string;
  readonly secondaryHex: string;
  readonly hotHex: string;
  readonly phaseOffset: number;
  readonly spiralHandedness: number;
}

const CONDUIT_PALETTES: readonly ConduitPalette[] = [
  {
    id: 'fire',
    primaryHex: '#ff6a1a',
    secondaryHex: '#ffd46b',
    hotHex: '#fff4d6',
    phaseOffset: 0.0,
    spiralHandedness: 1.0,
  },
  {
    id: 'water',
    primaryHex: '#00d4ff',
    secondaryHex: '#9af5ff',
    hotHex: '#e8fdff',
    phaseOffset: 0.25,
    spiralHandedness: -1.0,
  },
  {
    id: 'earth',
    primaryHex: '#34d399',
    secondaryHex: '#f5c74c',
    hotHex: '#e8ffef',
    phaseOffset: 0.5,
    spiralHandedness: -1.0,
  },
  {
    id: 'air',
    primaryHex: '#b8e8ff',
    secondaryHex: '#cbb4ff',
    hotHex: '#f5f9ff',
    phaseOffset: 0.75,
    spiralHandedness: 1.0,
  },
];

// ---------------------------------------------------------------------------
// GLSL ES 1.00 Shaders
// ---------------------------------------------------------------------------

const MEDALLION_VERTEX_SHADER = /* glsl */ `
  varying vec2 vLocalXZ;
  varying vec3 vWorldPos;

  void main() {
    vLocalXZ = position.xz;
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const MEDALLION_FRAGMENT_SHADER = /* glsl */ `
  ${GLSL_NOISE_COMMON}

  uniform float uTime;
  uniform float uSurge;
  uniform float uIntensity;
  uniform float uPointerBoost;

  varying vec2 vLocalXZ;
  varying vec3 vWorldPos;

  float sdEquilateralTri(vec2 p, float r) {
    const float k = 1.7320508;
    vec2 q = p;
    q.x = abs(q.x) - r;
    q.y = q.y + r / k;
    if (q.x + k * q.y > 0.0) {
      q = vec2(q.x - k * q.y, -k * q.x - q.y) * 0.5;
    }
    q.x -= clamp(q.x, -2.0 * r, 0.0);
    return -length(q) * sign(q.y);
  }

  float sdSegment2(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a;
    vec2 ba = b - a;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 0.0001), 0.0, 1.0);
    return length(pa - ba * h);
  }

  float strokeMask(float dist, float width, float feather) {
    return 1.0 - smoothstep(width - feather, width + feather, abs(dist));
  }

  void main() {
    vec2 q = vLocalXZ / 1.48;
    float r = length(q);
    if (r > 1.0) {
      discard;
    }

    float angle = r > 0.0001 ? atan(q.y, q.x) : 0.0;
    float grain = snoise2(q * 16.0) * 0.5 + 0.5;
    float micro = snoise2(q * 42.0 + vec2(4.2, -7.1)) * 0.5 + 0.5;

    // Carved dark obsidian base with subtle mineral sheen
    vec3 obsidian = mix(vec3(0.032, 0.038, 0.058), vec3(0.068, 0.078, 0.112), grain * 0.65 + micro * 0.35);
    vec3 goldCol = vec3(0.86, 0.67, 0.34);

    // Exact normalized directions to the 4 element anchors relative to CONFLUENCE_ANCHOR
    vec2 dFire = normalize(vec2(-6.5, -4.0));
    vec2 dWater = normalize(vec2(6.5, -4.0));
    vec2 dEarth = normalize(vec2(-6.5, 4.0));
    vec2 dAir = normalize(vec2(6.5, 4.0));

    vec3 cFire = vec3(1.0, 0.42, 0.10);
    vec3 cWater = vec3(0.0, 0.83, 1.0);
    vec3 cEarth = vec3(0.20, 0.83, 0.60);
    vec3 cAir = vec3(0.72, 0.91, 1.0);
    vec3 cPearl = vec3(0.88, 0.82, 1.0);

    // Engraved concentric astrolabe rings
    float ring1 = strokeMask(r - 0.23, 0.010, 0.006);
    float ring2 = strokeMask(r - 0.38, 0.012, 0.006);
    float ring3 = strokeMask(r - 0.77, 0.010, 0.006);
    float ring4 = strokeMask(r - 0.90, 0.013, 0.006);
    float ring5 = strokeMask(r - 0.97, 0.009, 0.005);
    float rings = clamp(ring1 + ring2 + ring3 + ring4 + ring5, 0.0, 1.0);

    // 36 engraved degree ticks between r = 0.78 and r = 0.89
    float tickBand = smoothstep(0.775, 0.79, r) * (1.0 - smoothstep(0.885, 0.90, r));
    float tickAngle = fract((angle + 3.14159265) / 6.2831853 * 36.0) - 0.5;
    float tickLine = (1.0 - smoothstep(0.035, 0.075, abs(tickAngle))) * tickBand;

    // 4-quadrant orthogonal brass divider inlay grooves
    float axisX = strokeMask(q.y, 0.011, 0.006) * smoothstep(0.23, 0.26, r);
    float axisZ = strokeMask(q.x, 0.011, 0.006) * smoothstep(0.23, 0.26, r);
    float axes = clamp(axisX + axisZ, 0.0, 1.0);

    // Central 8-point harmonic star mandala
    float starTheta = abs(mod(angle + 0.392699, 0.785398) - 0.392699);
    float starEdge = r - (0.19 + 0.14 * cos(starTheta * 4.0) * 0.5 + 0.07);
    float starStroke = strokeMask(starEdge, 0.011, 0.007) * (1.0 - smoothstep(0.36, 0.40, r));
    float centerGlow = exp(-r * r * 11.0);

    // 4 diagonal ley-line intake channels pulsing inward into the center
    float pulseWave = 0.5 + 0.5 * sin(r * 14.0 + uTime * (2.6 + uSurge * 4.2));
    float energyGain = (0.50 + 0.22 * uIntensity) * (1.0 + uSurge * 0.62 + uPointerBoost * 0.35);

    float chFire = strokeMask(sdSegment2(q, dFire * 0.24, dFire * 0.99), 0.016, 0.010);
    float chWater = strokeMask(sdSegment2(q, dWater * 0.24, dWater * 0.99), 0.016, 0.010);
    float chEarth = strokeMask(sdSegment2(q, dEarth * 0.24, dEarth * 0.99), 0.016, 0.010);
    float chAir = strokeMask(sdSegment2(q, dAir * 0.24, dAir * 0.99), 0.016, 0.010);

    // Quadrant elemental alchemical SDF glyphs positioned cleanly at 0.57 * dElem
    // Fire: upward triangle + inner ember core
    vec2 pFire = (q - dFire * 0.57) * vec2(1.0, -1.0);
    float gFire = strokeMask(sdEquilateralTri(pFire, 0.105), 0.011, 0.006)
                + (1.0 - smoothstep(0.020, 0.032, length(pFire - vec2(0.0, -0.01))));

    // Water: downward triangle + inner ripple arc
    vec2 pWater = (q - dWater * 0.57) * vec2(1.0, 1.0);
    float gWater = strokeMask(sdEquilateralTri(pWater, 0.105), 0.011, 0.006)
                 + strokeMask(length(pWater - vec2(0.0, 0.01)) - 0.036, 0.008, 0.005);

    // Earth: barred downward triangle
    vec2 pEarth = (q - dEarth * 0.57) * vec2(1.0, 1.0);
    float gEarthBar = strokeMask(sdSegment2(pEarth, vec2(-0.082, 0.022), vec2(0.082, 0.022)), 0.009, 0.005);
    float gEarth = strokeMask(sdEquilateralTri(pEarth, 0.105), 0.011, 0.006) + gEarthBar;

    // Air: barred upward triangle
    vec2 pAir = (q - dAir * 0.57) * vec2(1.0, -1.0);
    float gAirBar = strokeMask(sdSegment2(pAir, vec2(-0.082, 0.022), vec2(0.082, 0.022)), 0.009, 0.005);
    float gAir = strokeMask(sdEquilateralTri(pAir, 0.105), 0.011, 0.006) + gAirBar;

    // Subtle quadrant ambient wash
    float qFireMask = smoothstep(-0.08, 0.18, -q.x) * smoothstep(-0.08, 0.18, -q.y);
    float qWaterMask = smoothstep(-0.08, 0.18, q.x) * smoothstep(-0.08, 0.18, -q.y);
    float qEarthMask = smoothstep(-0.08, 0.18, -q.x) * smoothstep(-0.08, 0.18, q.y);
    float qAirMask = smoothstep(-0.08, 0.18, q.x) * smoothstep(-0.08, 0.18, q.y);
    vec3 quadTint = (cFire * qFireMask + cWater * qWaterMask + cEarth * qEarthMask + cAir * qAirMask) * 0.065 * smoothstep(0.22, 0.72, r) * (1.0 - smoothstep(0.75, 0.95, r));

    vec3 col = obsidian + quadTint;

    // Gold etched metalwork
    float goldMask = clamp(rings + tickLine * 0.85 + axes + starStroke, 0.0, 1.0);
    float shimmer = 0.85 + 0.15 * sin(angle * 4.0 - uTime * 0.9);
    col = mix(col, goldCol * shimmer * (0.95 + 0.35 * uSurge), goldMask * 0.82);

    // Glowing elemental conduits & glyphs
    float breath = 0.75 + 0.25 * sin(uTime * 1.9 + r * 3.0);
    vec3 elemGlow = vec3(0.0);
    elemGlow += cFire * (chFire * (0.65 + 0.55 * pulseWave) + clamp(gFire, 0.0, 1.0) * 1.15);
    elemGlow += cWater * (chWater * (0.65 + 0.55 * pulseWave) + clamp(gWater, 0.0, 1.0) * 1.15);
    elemGlow += cEarth * (chEarth * (0.65 + 0.55 * pulseWave) + clamp(gEarth, 0.0, 1.0) * 1.15);
    elemGlow += cAir * (chAir * (0.65 + 0.55 * pulseWave) + clamp(gAir, 0.0, 1.0) * 1.15);

    col += elemGlow * energyGain * (0.62 + 0.28 * breath);

    // Central harmonic levitation pool beneath the floating orb
    vec3 harmonicShift = mix(cPearl, goldCol * 1.15, 0.4 + 0.4 * sin(uTime * 0.8));
    col += harmonicShift * (centerGlow * (0.28 + 0.30 * uSurge) + starStroke * (0.24 + 0.36 * uSurge));

    // Gentle rim bevel darkening near outer bezel
    col *= 1.0 - 0.32 * smoothstep(0.92, 1.0, r);
    col = min(col, vec3(1.42));

    gl_FragColor = vec4(col, 1.0);
  }
`;

const LEVITATION_BEAM_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPosition.xyz;
    vWorldNormal = normalize(mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const LEVITATION_BEAM_FRAGMENT_SHADER = /* glsl */ `
  ${GLSL_NOISE_COMMON}

  uniform float uTime;
  uniform float uSurge;
  uniform float uIntensity;
  uniform vec3 uTintColor;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 N = normalize(vWorldNormal);
    float facing = abs(dot(N, V));
    float softEdge = pow(max(facing, 0.0001), 1.75);

    float verticalFade = smoothstep(0.0, 0.22, vUv.y) * (1.0 - smoothstep(0.76, 1.0, vUv.y));
    float n = fbm2(vec2(vUv.x * 5.0 + uTime * 0.14, vUv.y * 3.5 - uTime * (0.55 + uSurge * 0.9)));
    float ribbons = 0.55 + 0.45 * sin(vUv.x * 25.1327 + n * 3.2 + uTime * 0.9);
    float energy = softEdge * verticalFade * (0.45 + 0.55 * ribbons);

    float alpha = energy * (0.048 + 0.048 * uSurge) * (0.65 + 0.35 * uIntensity);
    vec3 col = mix(vec3(0.55, 0.72, 1.0), uTintColor, 0.55) * (0.88 + 0.38 * uSurge);

    gl_FragColor = vec4(col * alpha, 1.0);
  }
`;

const CORE_VERTEX_SHADER = /* glsl */ `
  ${GLSL_NOISE_COMMON}

  uniform float uTime;
  uniform float uSurge;

  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying float vDisp;

  void main() {
    vec3 dir = normalize(position);
    float wave = snoise3(dir * 2.5 + vec3(uTime * 0.35, -uTime * 0.52, uTime * 0.28));
    float detail = snoise3(dir * 5.2 - vec3(0.0, uTime * 0.95, 0.0));
    float disp = (wave * 0.65 + detail * 0.35) * (0.015 + 0.018 * uSurge);
    vec3 displaced = position + normal * disp;

    vLocalDir = dir;
    vDisp = disp;

    vec4 worldPosition = modelMatrix * vec4(displaced, 1.0);
    vWorldPos = worldPosition.xyz;
    vWorldNormal = normalize(mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz) * normal);

    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const CORE_FRAGMENT_SHADER = /* glsl */ `
  ${GLSL_NOISE_COMMON}

  uniform float uTime;
  uniform float uSurge;
  uniform float uIntensity;
  uniform float uPointerBoost;

  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying float vDisp;

  vec3 rotateY3(vec3 p, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
  }

  vec3 rotateX3(vec3 p, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z);
  }

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float NdotV = clamp(dot(N, V), 0.0, 1.0);

    float flowT = uTime * (0.55 + uSurge * 0.65);

    // Two counter-swirling 3D domain-warped fields for seamless spherical elemental alchemy
    vec3 p1 = rotateY3(vLocalDir, flowT * 0.45);
    vec3 p2 = rotateX3(rotateY3(vLocalDir, -flowT * 0.32), flowT * 0.24);

    vec3 warp = curlNoise3(p1 * 1.45 + vec3(0.0, flowT * 0.28, 0.0)) * (0.48 + 0.22 * uSurge);
    float swirlA = fbm3(p1 * 2.15 + warp) * 0.5 + 0.5;
    float swirlB = fbm3(p2 * 2.55 - warp * 0.85 + vec3(4.1, -flowT * 0.3, 2.3)) * 0.5 + 0.5;

    // Parallax deeper inner-galaxy layer + crisp cosmic star pinpricks
    vec3 pDeep = rotateY3(vLocalDir - V * 0.34, flowT * 0.25);
    float innerDepth = fbm3(pDeep * 3.1 + warp * 0.65) * 0.5 + 0.5;
    float starNoise = clamp(snoise3(pDeep * 11.5 + vec3(1.7, -2.3, 3.1)), 0.0, 1.0);
    float starSparkle = pow(max(starNoise, 0.0001), 10.0) * (0.75 + 0.25 * sin(uTime * 3.5 + pDeep.x * 18.0));

    // Subtle internal prismatic facet refraction glints
    vec3 facetAxis = abs(rotateY3(vLocalDir, -flowT * 0.22));
    float facetRidge = 1.0 - smoothstep(0.0, 0.14, abs(facetAxis.x - facetAxis.y));
    float facetRidge2 = 1.0 - smoothstep(0.0, 0.14, abs(facetAxis.y - facetAxis.z));
    float facetGlint = clamp((facetRidge + facetRidge2) * 0.5, 0.0, 1.0) * (0.28 + 0.52 * (1.0 - NdotV));

    // Sharp glowing ridged plasma veins
    float veins = ridgedFbm3(p2 * 3.45 + warp * 0.78 + vec3(0.0, -flowT * 0.42, 0.0));
    float veinLine = smoothstep(0.66, 0.92, veins);

    // Deep jewel-saturated primordial palettes anchored against midnight cosmic sapphire
    vec3 deepCosmos = vec3(0.025, 0.032, 0.115);
    vec3 royalSapphire = vec3(0.04, 0.24, 0.78);
    vec3 imperialViolet = vec3(0.46, 0.12, 0.94);
    vec3 oceanCyan = vec3(0.0, 0.76, 0.96);
    vec3 livingEmerald = vec3(0.05, 0.74, 0.44);
    vec3 moltenAmber = mix(vec3(0.95, 0.32, 0.03), vec3(1.0, 0.68, 0.14), smoothstep(0.38, 0.85, swirlA));

    // High-contrast swirling chromatic filaments through deep cosmic rifts
    float band1 = smoothstep(0.28, 0.74, swirlA);
    float band2 = smoothstep(0.28, 0.76, swirlB);
    float band3 = smoothstep(0.32, 0.72, 0.5 + 0.5 * sin(p1.y * 3.6 + swirlA * 4.8 - flowT * 0.75));
    float nebulaMask = smoothstep(0.22, 0.78, innerDepth * 0.62 + swirlA * 0.38);

    vec3 swirlWarmCool = mix(moltenAmber, oceanCyan, band1);
    vec3 swirlJewel = mix(imperialViolet, livingEmerald, band2);
    vec3 nebulaCol = mix(swirlWarmCool, swirlJewel, band3);

    // Anchor troughs in deep sapphire-violet cosmos so swirls read dimensional and never wash white
    vec3 baseAbyss = mix(deepCosmos, royalSapphire * 0.65, smoothstep(0.18, 0.75, swirlB));
    vec3 bodyCol = mix(baseAbyss, nebulaCol, nebulaMask * 0.88);

    // Subtle angle-dependent thin-film opal prism sheen (tinted saturated, not grey-white)
    float iridPhase = (1.0 - NdotV) * 4.2 + swirlA * 2.4 + flowT * 0.42;
    vec3 prismHue = 0.5 + 0.5 * cos(6.28318 * (vec3(0.05, 0.36, 0.68) + iridPhase * 0.22));
    bodyCol += prismHue * facetGlint * (0.24 + 0.14 * uSurge);

    // Crisp chromatic energy veins & deep cosmic star sparkles
    vec3 veinColor = mix(vec3(1.0, 0.72, 0.24), vec3(0.22, 0.92, 1.0), band2);
    veinColor = mix(veinColor, vec3(0.76, 0.48, 1.0), 0.35 * (1.0 - band1));
    float veinBoost = 0.42 + 0.38 * uSurge + 0.18 * uPointerBoost;

    vec3 col = bodyCol * (0.68 + 0.18 * uIntensity);
    col += veinColor * veinLine * veinBoost;
    col += vec3(0.85, 0.94, 1.0) * starSparkle * (0.95 + 0.45 * uSurge);

    // Tight razor-crisp prismatic Fresnel rim so interior swirls stay rich & vivid
    float fres = fresnelSchlick(NdotV, 0.04);
    float rimCurve = pow(max(1.0 - NdotV, 0.0001), 3.6);
    vec3 rimTint = mix(mix(oceanCyan, imperialViolet, 0.52), moltenAmber, 0.28 * (0.5 + 0.5 * sin(flowT + p1.x * 2.8)));
    float hdrRimScale = mix(1.05, 1.58, clamp(uSurge * 0.85 + uPointerBoost * 0.35, 0.0, 1.0));
    col += rimTint * (rimCurve * 0.78 + fres * 0.24) * hdrRimScale;

    // Keep core cleanly capped so interior facets & swirls survive ACES + bloom without turning white
    col = min(col, vec3(1.55 + 0.35 * uSurge));

    gl_FragColor = vec4(col, 1.0);
  }
`;

const OCTAHEDRON_HALO_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;

  void main() {
    vLocalPos = position;
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPosition.xyz;
    vWorldNormal = normalize(mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const OCTAHEDRON_HALO_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uSurge;
  uniform float uIntensity;

  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalPos;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float absNdotV = abs(dot(N, V));

    // Prismatic Fresnel glass-facet sheen — ultra-clear face centers, crisp glinting edges
    float edgeFresnel = pow(max(1.0 - clamp(absNdotV, 0.0, 1.0), 0.0001), 2.1);

    // Distance to nearest octahedron edge (for an octahedron |x|+|y|+|z| = R, edges occur where one axis -> 0)
    vec3 ap = abs(vLocalPos) / 0.82;
    float minAxis = min(ap.x, min(ap.y, ap.z));
    float crystalEdge = 1.0 - smoothstep(0.0, 0.085, minAxis);

    // Directional facet specular catch from celestial moonlight
    vec3 L = normalize(vec3(12.0, 24.0, 14.0));
    vec3 halfSum = L + V;
    vec3 H = length(halfSum) > 0.001 ? normalize(halfSum) : L;
    float spec = pow(max(abs(dot(N, H)), 0.0001), 36.0);

    float phase = absNdotV * 3.0 + uTime * 0.35 + dot(N, vec3(0.4, 0.7, 0.5));
    vec3 prism = 0.58 + 0.42 * cos(6.28318 * (vec3(0.0, 0.33, 0.67) + phase * 0.25));
    vec3 tint = mix(vec3(0.76, 0.90, 1.0), prism, 0.62);

    float intensityScale = (0.72 + 0.20 * uIntensity) * (1.0 + uSurge * 0.45);
    float alpha = clamp((0.016 + edgeFresnel * 0.16 + crystalEdge * 0.28 + spec * 0.28) * (0.80 + 0.28 * uSurge), 0.0, 0.65);
    vec3 col = tint * (0.68 + crystalEdge * 0.48 + spec * 0.82) * intensityScale;

    gl_FragColor = vec4(col * alpha, 1.0);
  }
`;

const CONDUIT_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPosition.xyz;
    vWorldNormal = normalize(mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const CONDUIT_FRAGMENT_SHADER = /* glsl */ `
  ${GLSL_NOISE_COMMON}

  uniform float uFlowPhase;
  uniform float uSurge;
  uniform float uIntensity;
  uniform float uPulseOffset;
  uniform float uBaseAlpha;
  uniform float uIsFlatStrip;
  uniform vec3 uPrimaryColor;
  uniform vec3 uSecondaryColor;
  uniform vec3 uHotColor;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    // Smooth end tapering so conduits emerge cleanly from pedestals and dissolve into the core
    float startFade = smoothstep(0.0, 0.075, vUv.x);
    float endFade = 1.0 - smoothstep(0.89, 1.0, vUv.x);
    float pathMask = startFade * endFade;

    float radialProfile = 1.0;
    if (uIsFlatStrip > 0.5) {
      float across = abs(vUv.y - 0.5) * 2.0;
      radialProfile = pow(max(1.0 - across, 0.0001), 1.45);
    } else {
      vec3 N = normalize(vWorldNormal);
      vec3 V = normalize(cameraPosition - vWorldPos);
      float facing = clamp(abs(dot(N, V)), 0.0, 1.0);
      radialProfile = pow(max(facing, 0.0001), 1.32);
    }

    // Swirling plasma stream noise flowing from element (u=0) -> Nexus core (u=1)
    float flowU = vUv.x * 8.5 - uFlowPhase * 1.35 + uPulseOffset * 6.28318;
    float swirl = fbm2(vec2(flowU, vUv.y * 2.6 + sin(vUv.x * 9.4247 - uFlowPhase * 0.7) * 0.35)) * 0.5 + 0.5;
    float streak = 0.55 + 0.45 * sin(vUv.y * 12.5663 + swirl * 4.5 - uFlowPhase * 2.2);

    // 3 staggered travelling luminous comet pulses racing smoothly from element -> Nexus
    float pulseTotal = 0.0;
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      float headPos = fract(uFlowPhase * 0.34 + uPulseOffset + fi * 0.333333);
      // Signed trailing distance behind headPos (wrapped on [0, 1))
      float distBehind = fract(headPos - vUv.x + 1.0);
      float headGlow = exp(-min(distBehind, 1.0 - distBehind) * 28.0);
      float tailFade = 1.0 - smoothstep(0.90, 0.98, distBehind);
      float cometTail = exp(-distBehind * (7.2 - uSurge * 2.2)) * tailFade;
      pulseTotal += headGlow * 1.35 + cometTail * 0.78;
    }

    // Extra subtle energy surge pulse wave during Surge mode
    float surgeRipple = uSurge * (0.5 + 0.5 * sin(vUv.x * 26.0 - uFlowPhase * 5.2)) * 0.30;

    // Gentle root attenuation near element pedestals so stacked floor streams stay richly colored without whiteout
    float rootTame = mix(0.64, 1.0, smoothstep(0.16, 0.54, vUv.x));

    float coreMask = smoothstep(0.38, 0.95, radialProfile);
    vec3 streamCol = mix(uPrimaryColor, uSecondaryColor, swirl * 0.58);
    streamCol = mix(streamCol, uHotColor, clamp(pulseTotal * 0.24 * coreMask + uSurge * 0.10, 0.0, 0.62));

    float energyBoost = (0.62 + 0.26 * uIntensity) * (1.0 + uSurge * 0.58) * rootTame;
    float lum = (0.36 + 0.25 * streak + pulseTotal * (0.64 + 0.28 * uSurge) + surgeRipple) * energyBoost;

    float alpha = pathMask * radialProfile * uBaseAlpha * (0.42 + 0.30 * streak + min(pulseTotal, 1.35) * 0.38) * (0.78 + 0.24 * uSurge);
    alpha = clamp(alpha, 0.0, 0.92);

    vec3 outCol = min(streamCol * lum, vec3(1.38 + 0.30 * uSurge));
    gl_FragColor = vec4(outCol * alpha, 1.0);
  }
`;

const ORBIT_MOTES_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aOrbitParams;
  attribute vec3 aTiltAngles;
  attribute vec3 aColor;
  attribute float aSize;

  uniform float uPhase;
  uniform float uSurge;
  uniform float uPixelRatio;

  varying vec3 vColor;
  varying float vTwinkle;

  void main() {
    float radius = aOrbitParams.x;
    float speed = aOrbitParams.y;
    float startAngle = aOrbitParams.z;

    float theta = startAngle + uPhase * speed;
    float radialBreath = 1.0 + 0.07 * sin(theta * 2.0 + startAngle * 3.0) + uSurge * 0.06 * sin(theta * 3.0);
    vec3 p = vec3(
      cos(theta) * radius * radialBreath,
      sin(theta * 2.0 + aTiltAngles.z) * 0.24,
      sin(theta) * radius * radialBreath
    );

    // Tilt orbital plane cleanly around X and Z
    float cx = cos(aTiltAngles.x);
    float sx = sin(aTiltAngles.x);
    p = vec3(p.x, cx * p.y - sx * p.z, sx * p.y + cx * p.z);

    float cz = cos(aTiltAngles.y);
    float sz = sin(aTiltAngles.y);
    p = vec3(cz * p.x - sz * p.y, sz * p.x + cz * p.y, p.z);

    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    vTwinkle = 0.62 + 0.38 * sin(uPhase * 3.4 + startAngle * 11.0);
    vColor = aColor;

    float dist = max(-mvPosition.z, 0.5);
    float sizePx = aSize * (1.0 + uSurge * 0.35) * uPixelRatio * (180.0 / dist);
    gl_PointSize = clamp(sizePx, 2.0, 26.0);
  }
`;

const ORBIT_MOTES_FRAGMENT_SHADER = /* glsl */ `
  uniform float uSurge;
  uniform float uIntensity;

  varying vec3 vColor;
  varying float vTwinkle;

  void main() {
    vec2 c = gl_PointCoord - vec2(0.5);
    float d = length(c) * 2.0;
    if (d > 1.0) {
      discard;
    }

    float core = exp(-d * d * 7.5);
    float halo = pow(max(1.0 - d, 0.0001), 2.4);
    float shape = core * 0.9 + halo * 0.55;

    float gain = (0.68 + 0.20 * uIntensity) * (1.0 + uSurge * 0.48) * vTwinkle;
    vec3 col = mix(vColor, vec3(1.0, 0.96, 0.94), core * 0.42) * (0.82 * gain);
    float alpha = clamp(shape * (0.56 + 0.18 * uSurge), 0.0, 0.92);

    gl_FragColor = vec4(col * alpha, 1.0);
  }
`;

const CONDUIT_SPARKS_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aFade;

  uniform float uSurge;
  uniform float uPixelRatio;

  varying vec3 vColor;
  varying float vFade;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    vColor = aColor;
    vFade = aFade;

    float dist = max(-mvPosition.z, 0.5);
    float sizePx = aSize * (1.0 + uSurge * 0.42) * uPixelRatio * (205.0 / dist);
    gl_PointSize = clamp(sizePx, 2.0, 30.0);
  }
`;

const CONDUIT_SPARKS_FRAGMENT_SHADER = /* glsl */ `
  uniform float uSurge;
  uniform float uIntensity;

  varying vec3 vColor;
  varying float vFade;

  void main() {
    vec2 c = gl_PointCoord - vec2(0.5);
    float d = length(c) * 2.0;
    if (d > 1.0) {
      discard;
    }

    float core = exp(-d * d * 9.0);
    float glow = pow(max(1.0 - d, 0.0001), 2.2);
    float shape = core * 1.1 + glow * 0.5;

    float boost = (0.58 + 0.20 * uIntensity) * (0.76 + 0.46 * uSurge);
    vec3 col = mix(vColor, vec3(1.0), core * 0.46) * boost;
    float alpha = clamp(shape * vFade * 0.72, 0.0, 0.92);

    gl_FragColor = vec4(col * alpha, 1.0);
  }
`;

// ---------------------------------------------------------------------------
// Geometry & Texture Builders
// ---------------------------------------------------------------------------

function createArmillaryEngravingTextures(): {
  bumpMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const width = 1024;
  const height = 128;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = width;
  bumpCanvas.height = height;
  const bCtx = bumpCanvas.getContext('2d');

  const emCanvas = document.createElement('canvas');
  emCanvas.width = width;
  emCanvas.height = height;
  const eCtx = emCanvas.getContext('2d');

  if (bCtx && eCtx) {
    // Neutral mid-high metallic base
    bCtx.fillStyle = '#b4b4b4';
    bCtx.fillRect(0, 0, width, height);

    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, width, height);

    // Fine turned-metal brushed horizontal micro-grain
    for (let y = 0; y < height; y += 2) {
      const v = 172 + ((y * 37) % 18);
      bCtx.fillStyle = `rgb(${v},${v},${v})`;
      bCtx.fillRect(0, y, width, 1);
    }

    // Recessed edge channel tracks (dark in bump, soft warm hairline in emissive)
    const trackYs = [20, 34, 94, 108];
    for (let i = 0; i < trackYs.length; i++) {
      const ty = trackYs[i];
      bCtx.fillStyle = '#363636';
      bCtx.fillRect(0, ty, width, 3);
    }

    eCtx.fillStyle = 'rgba(255, 212, 138, 0.24)';
    eCtx.fillRect(0, 34, width, 2);
    eCtx.fillRect(0, 94, width, 2);

    // Engraved astronomical degree graduation tick marks (18 ticks per repeat -> 72 around ring = every 5 deg)
    const ticksPerTile = 18;
    const step = width / ticksPerTile;
    for (let i = 0; i < ticksPerTile; i++) {
      const x = Math.round(i * step);
      const isCardinal = i % 9 === 0;
      const isMajor = i % 3 === 0;

      const tickW = isCardinal ? 5 : isMajor ? 3 : 2;
      const tickHalfH = isCardinal ? 30 : isMajor ? 21 : 13;

      // Recessed dark groove + subtle bright raised burr lip
      bCtx.fillStyle = '#1d1d1d';
      bCtx.fillRect(x - Math.floor(tickW / 2), 64 - tickHalfH, tickW, tickHalfH * 2);
      bCtx.fillStyle = '#dfdfdf';
      bCtx.fillRect(x + Math.ceil(tickW / 2), 64 - tickHalfH, 1, tickHalfH * 2);

      // Top & bottom rim micro-ticks so graduations catch light from overhead too
      bCtx.fillStyle = '#2b2b2b';
      bCtx.fillRect(x - 1, 6, 2, 11);
      bCtx.fillRect(x - 1, height - 17, 2, 11);

      // Faint glowing inlaid runes on major & cardinal graduations
      if (isCardinal) {
        eCtx.fillStyle = 'rgba(255, 224, 165, 0.92)';
        eCtx.fillRect(x - 1, 64 - 24, 3, 48);

        // Engraved cardinal diamond lozenge
        bCtx.fillStyle = '#181818';
        bCtx.beginPath();
        bCtx.moveTo(x, 44);
        bCtx.lineTo(x + 11, 64);
        bCtx.lineTo(x, 84);
        bCtx.lineTo(x - 11, 64);
        bCtx.closePath();
        bCtx.fill();

        eCtx.fillStyle = 'rgba(255, 232, 185, 0.78)';
        eCtx.beginPath();
        eCtx.moveTo(x, 51);
        eCtx.lineTo(x + 7, 64);
        eCtx.lineTo(x, 77);
        eCtx.lineTo(x - 7, 64);
        eCtx.closePath();
        eCtx.fill();
      } else if (isMajor) {
        eCtx.fillStyle = 'rgba(255, 210, 138, 0.55)';
        eCtx.fillRect(x - 1, 64 - 16, 2, 32);
      } else {
        eCtx.fillStyle = 'rgba(255, 198, 120, 0.22)';
        eCtx.fillRect(x, 64 - 9, 1, 18);
      }
    }
  }

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.ClampToEdgeWrapping;
  bumpMap.repeat.set(4, 1);
  bumpMap.anisotropy = 4;
  bumpMap.needsUpdate = true;

  const emissiveMap = new THREE.CanvasTexture(emCanvas);
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.ClampToEdgeWrapping;
  emissiveMap.repeat.set(4, 1);
  emissiveMap.anisotropy = 4;
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.needsUpdate = true;

  return { bumpMap, emissiveMap };
}

/**
 * Builds an intricately bevelled armillary ring band using a verified CCW LatheGeometry profile
 * so every outer, inner, top, and bottom chamfered surface has outward-pointing normals.
 */
function createBevelledArmillaryRingGeometry(
  radius: number,
  radialThickness: number,
  bandHeight: number,
  radialSegments = 96
): THREE.LatheGeometry {
  const halfT = radialThickness * 0.5;
  const halfH = bandHeight * 0.5;
  const bevel = Math.min(halfT, halfH) * 0.3;
  const ridgeOut = bevel * 0.68;

  const rIn = radius - halfT;
  const rOut = radius + halfT;

  const profile: THREE.Vector2[] = [
    new THREE.Vector2(rIn, -halfH + bevel),
    new THREE.Vector2(rIn + bevel, -halfH),
    new THREE.Vector2(rOut - bevel, -halfH),
    new THREE.Vector2(rOut, -halfH + bevel),
    new THREE.Vector2(rOut, -halfH * 0.36),
    new THREE.Vector2(rOut + ridgeOut, -halfH * 0.2),
    new THREE.Vector2(rOut + ridgeOut, halfH * 0.2),
    new THREE.Vector2(rOut, halfH * 0.36),
    new THREE.Vector2(rOut, halfH - bevel),
    new THREE.Vector2(rOut - bevel, halfH),
    new THREE.Vector2(rIn + bevel, halfH),
    new THREE.Vector2(rIn, halfH - bevel),
    new THREE.Vector2(rIn, -halfH + bevel),
  ];

  const geom = new THREE.LatheGeometry(profile, radialSegments);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a smooth tapered tube along a 3D curve using parallel-transport (Bishop) frames
 * so the cross-section never pinches or flips along graceful S-curves.
 */
function createTaperedTubeGeometry(
  curve: THREE.CatmullRomCurve3,
  tubularSegments: number,
  radialSegments: number,
  radiusAt: (u: number) => number
): THREE.BufferGeometry {
  const ringVerts = radialSegments + 1;
  const vertexCount = (tubularSegments + 1) * ringVerts;

  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices: number[] = [];

  const point = new THREE.Vector3();
  const prevTangent = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const binormal = new THREE.Vector3();
  const rotAxis = new THREE.Vector3();
  const rotQuat = new THREE.Quaternion();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const fallbackAxis = new THREE.Vector3(1, 0, 0);

  curve.getTangentAt(0, prevTangent).normalize();
  if (Math.abs(prevTangent.dot(worldUp)) > 0.95) {
    normal.crossVectors(prevTangent, fallbackAxis).normalize();
  } else {
    normal.crossVectors(prevTangent, worldUp).normalize();
  }
  binormal.crossVectors(prevTangent, normal).normalize();

  for (let i = 0; i <= tubularSegments; i++) {
    const u = i / tubularSegments;
    curve.getPointAt(u, point);
    curve.getTangentAt(u, tangent).normalize();

    if (i > 0) {
      rotAxis.crossVectors(prevTangent, tangent);
      const axisLen = rotAxis.length();
      if (axisLen > 1e-5) {
        rotAxis.divideScalar(axisLen);
        const angle = Math.acos(THREE.MathUtils.clamp(prevTangent.dot(tangent), -1, 1));
        rotQuat.setFromAxisAngle(rotAxis, angle);
        normal.applyQuaternion(rotQuat).normalize();
      }
      binormal.crossVectors(tangent, normal).normalize();
      normal.crossVectors(binormal, tangent).normalize();
    }

    prevTangent.copy(tangent);
    const radius = radiusAt(u);

    for (let j = 0; j <= radialSegments; j++) {
      const v = j / radialSegments;
      const phi = v * Math.PI * 2;
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);

      const nx = normal.x * cosP + binormal.x * sinP;
      const ny = normal.y * cosP + binormal.y * sinP;
      const nz = normal.z * cosP + binormal.z * sinP;

      const idx = i * ringVerts + j;
      positions[idx * 3] = point.x + nx * radius;
      positions[idx * 3 + 1] = point.y + ny * radius;
      positions[idx * 3 + 2] = point.z + nz * radius;

      normals[idx * 3] = nx;
      normals[idx * 3 + 1] = ny;
      normals[idx * 3 + 2] = nz;

      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * ringVerts + j;
      const b = (i + 1) * ringVerts + j;
      const c = (i + 1) * ringVerts + (j + 1);
      const d = i * ringVerts + (j + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

/**
 * Generates an intertwined helical curve coiling gently around a base conduit spline.
 */
function createHelicalConduitCurve(
  baseCurve: THREE.CatmullRomCurve3,
  turns: number,
  handedness: number,
  sampleCount = 44
): THREE.CatmullRomCurve3 {
  const pts: THREE.Vector3[] = [];
  const p = new THREE.Vector3();
  const prevT = new THREE.Vector3();
  const t = new THREE.Vector3();
  const n = new THREE.Vector3();
  const b = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);

  baseCurve.getTangentAt(0, prevT).normalize();
  n.crossVectors(prevT, up).normalize();
  b.crossVectors(prevT, n).normalize();

  for (let i = 0; i <= sampleCount; i++) {
    const u = i / sampleCount;
    baseCurve.getPointAt(u, p);
    baseCurve.getTangentAt(u, t).normalize();

    if (i > 0) {
      axis.crossVectors(prevT, t);
      const len = axis.length();
      if (len > 1e-5) {
        axis.divideScalar(len);
        const angle = Math.acos(THREE.MathUtils.clamp(prevT.dot(t), -1, 1));
        q.setFromAxisAngle(axis, angle);
        n.applyQuaternion(q).normalize();
      }
      b.crossVectors(t, n).normalize();
      n.crossVectors(b, t).normalize();
    }
    prevT.copy(t);

    // Keep helical coil tight on the floor groove, opening gracefully along the rising arch
    const archEnvelope = Math.sin(Math.PI * THREE.MathUtils.clamp((u - 0.14) / 0.82, 0, 1));
    const helixRadius = 0.022 + 0.088 * archEnvelope;
    const angle = u * Math.PI * 2 * turns * handedness;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    const out = new THREE.Vector3(
      p.x + (n.x * cosA + b.x * sinA) * helixRadius,
      Math.max(0.04, p.y + (n.y * cosA + b.y * sinA) * helixRadius),
      p.z + (n.z * cosA + b.z * sinA) * helixRadius
    );
    pts.push(out);
  }

  return new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.45);
}

interface ConduitSparkSeed {
  conduitIndex: number;
  offset: number;
  speedMul: number;
  radialOffset: number;
  spiralFreq: number;
  spiralPhase: number;
}

// ---------------------------------------------------------------------------
// Main Factory
// ---------------------------------------------------------------------------

export function createConfluenceNexus(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'ConfluenceNexusWorld';

  const nexusGroup = new THREE.Group();
  nexusGroup.name = 'ConfluenceNexusCenter';
  nexusGroup.position.copy(CONFLUENCE_ANCHOR);
  group.add(nexusGroup);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const ownedTextures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    ownedTextures.push(t);
    return t;
  };

  // Shared PBR Materials
  const obsidianMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#171c29',
      roughness: 0.3,
      metalness: 0.28,
      bumpMap: ctx.textures.rockBump,
      bumpScale: 0.015,
      roughnessMap: ctx.textures.rockRoughness,
    })
  );

  const obsidianDarkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#10141f',
      roughness: 0.24,
      metalness: 0.34,
      bumpMap: ctx.textures.rockBump,
      bumpScale: 0.01,
    })
  );

  const gildedBronzeTrimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#d8ae5c',
      metalness: 0.9,
      roughness: 0.24,
      emissive: '#3b2408',
      emissiveIntensity: 0.14,
    })
  );

  const engraving = createArmillaryEngravingTextures();
  trackTex(engraving.bumpMap);
  trackTex(engraving.emissiveMap);

  const armillaryInnerMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#e5bf70',
      metalness: 0.92,
      roughness: 0.21,
      bumpMap: engraving.bumpMap,
      bumpScale: 0.016,
      emissive: '#ffcf78',
      emissiveMap: engraving.emissiveMap,
      emissiveIntensity: 0.38,
    })
  );

  const armillaryMiddleMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#cf9d48',
      metalness: 0.9,
      roughness: 0.24,
      bumpMap: engraving.bumpMap,
      bumpScale: 0.018,
      emissive: '#f7c16a',
      emissiveMap: engraving.emissiveMap,
      emissiveIntensity: 0.34,
    })
  );

  const armillaryOuterMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#bd8d3f',
      metalness: 0.88,
      roughness: 0.27,
      bumpMap: engraving.bumpMap,
      bumpScale: 0.02,
      emissive: '#eab15c',
      emissiveMap: engraving.emissiveMap,
      emissiveIntensity: 0.3,
    })
  );

  const crystalFrameMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#d8d4f8',
      metalness: 0.9,
      roughness: 0.14,
      emissive: '#78b4f0',
      emissiveIntensity: 0.46,
    })
  );

  const elementGemMaterials: Record<ElementId, THREE.MeshStandardMaterial> = {
    fire: trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ff9654',
        metalness: 0.2,
        roughness: 0.12,
        emissive: '#ff6a1a',
        emissiveIntensity: 0.82,
      })
    ),
    water: trackMat(
      new THREE.MeshStandardMaterial({
        color: '#7ceeff',
        metalness: 0.2,
        roughness: 0.12,
        emissive: '#00d4ff',
        emissiveIntensity: 0.82,
      })
    ),
    earth: trackMat(
      new THREE.MeshStandardMaterial({
        color: '#7ef2c2',
        metalness: 0.2,
        roughness: 0.12,
        emissive: '#34d399',
        emissiveIntensity: 0.82,
      })
    ),
    air: trackMat(
      new THREE.MeshStandardMaterial({
        color: '#dff4ff',
        metalness: 0.2,
        roughness: 0.12,
        emissive: '#b8e8ff',
        emissiveIntensity: 0.82,
      })
    ),
  };

  // =========================================================================
  // 1. CARVED OBSIDIAN & GILDED-BRONZE CONFLUENCE DAIS (r = 2.3, y = 0..0.38)
  // =========================================================================
  const daisGroup = new THREE.Group();
  daisGroup.name = 'ConfluenceDais';
  nexusGroup.add(daisGroup);

  // Verified CCW stepped obsidian plinth profile (r = 2.30 -> recessed medallion well)
  const daisProfile: THREE.Vector2[] = [
    new THREE.Vector2(DAIS_RADIUS + 0.02, -0.02),
    new THREE.Vector2(DAIS_RADIUS, 0.0),
    new THREE.Vector2(DAIS_RADIUS, 0.11),
    new THREE.Vector2(2.22, 0.15),
    new THREE.Vector2(2.14, 0.155),
    new THREE.Vector2(2.11, 0.18),
    new THREE.Vector2(2.04, 0.28),
    new THREE.Vector2(1.94, 0.34),
    new THREE.Vector2(1.88, DAIS_HEIGHT),
    new THREE.Vector2(1.52, DAIS_HEIGHT),
    new THREE.Vector2(1.49, 0.356),
    new THREE.Vector2(0.02, 0.356),
  ];
  const daisGeo = trackGeo(new THREE.LatheGeometry(daisProfile, 72));
  daisGeo.computeVertexNormals();
  const daisMesh = new THREE.Mesh(daisGeo, obsidianMat);
  daisMesh.castShadow = true;
  daisMesh.receiveShadow = true;
  daisGroup.add(daisMesh);

  // Gilded-bronze architectural trim mouldings
  const trimSpecs: ReadonlyArray<{ r: number; tube: number; y: number }> = [
    { r: 2.255, tube: 0.028, y: 0.135 },
    { r: 1.915, tube: 0.024, y: 0.372 },
    { r: 1.505, tube: 0.022, y: 0.374 },
    { r: 0.375, tube: 0.016, y: 0.386 },
  ];
  for (let i = 0; i < trimSpecs.length; i++) {
    const spec = trimSpecs[i];
    const tGeo = trackGeo(new THREE.TorusGeometry(spec.r, spec.tube, 14, 84));
    tGeo.rotateX(Math.PI * 0.5);
    const tMesh = new THREE.Mesh(tGeo, gildedBronzeTrimMat);
    tMesh.position.y = spec.y;
    tMesh.castShadow = true;
    tMesh.receiveShadow = true;
    daisGroup.add(tMesh);
  }

  // 4 raised physical gilded quadrant divider ribs separating the 4 elemental sectors on the top deck
  const dividerRibGeo = trackGeo(new THREE.BoxGeometry(1.06, 0.016, 0.026));
  for (let i = 0; i < 4; i++) {
    const angle = i * (Math.PI * 0.5);
    const rib = new THREE.Mesh(dividerRibGeo, gildedBronzeTrimMat);
    rib.position.set(Math.cos(angle) * 0.94, 0.386, Math.sin(angle) * 0.94);
    rib.rotation.y = -angle;
    rib.receiveShadow = true;
    daisGroup.add(rib);
  }

  // 4 cardinal sculpted obsidian-and-bronze buttress clasps on X/Z axes
  const claspBaseGeo = trackGeo(new THREE.BoxGeometry(0.28, 0.28, 0.42));
  const claspCapGeo = trackGeo(new THREE.BoxGeometry(0.18, 0.05, 0.34));
  for (let i = 0; i < 4; i++) {
    const angle = i * (Math.PI * 0.5);
    const claspGroup = new THREE.Group();
    claspGroup.position.set(Math.cos(angle) * 2.04, 0.16, Math.sin(angle) * 2.04);
    claspGroup.rotation.y = Math.atan2(Math.cos(angle), Math.sin(angle));

    const cBase = new THREE.Mesh(claspBaseGeo, obsidianDarkMat);
    cBase.castShadow = true;
    cBase.receiveShadow = true;
    claspGroup.add(cBase);

    const cCap = new THREE.Mesh(claspCapGeo, gildedBronzeTrimMat);
    cCap.position.set(0, 0.155, -0.02);
    claspGroup.add(cCap);

    daisGroup.add(claspGroup);
  }

  // 4 major Elemental Intake Finials aligned precisely with each element conduit arrival vector
  const intakeShoulderGeo = trackGeo(new THREE.BoxGeometry(0.42, 0.34, 0.52));
  const intakeProngGeo = trackGeo(new THREE.ConeGeometry(0.052, 0.34, 6));
  const intakeGemGeo = trackGeo(new THREE.OctahedronGeometry(0.088, 0));

  for (let i = 0; i < ELEMENT_IDS.length; i++) {
    const id = ELEMENT_IDS[i];
    const dx = ELEMENT_ANCHORS[id].x - CONFLUENCE_ANCHOR.x;
    const dz = ELEMENT_ANCHORS[id].z - CONFLUENCE_ANCHOR.z;
    const len = Math.hypot(dx, dz);
    const ux = dx / len;
    const uz = dz / len;

    const finial = new THREE.Group();
    finial.position.set(ux * 2.0, 0.0, uz * 2.0);
    // Orient local +Z outward toward the element anchor
    finial.rotation.y = Math.atan2(ux, uz);

    const shoulder = new THREE.Mesh(intakeShoulderGeo, obsidianDarkMat);
    shoulder.position.set(0, 0.18, 0.04);
    shoulder.castShadow = true;
    shoulder.receiveShadow = true;
    finial.add(shoulder);

    // Twin gilded intake prongs cradling the rising energy conduit
    const leftProng = new THREE.Mesh(intakeProngGeo, gildedBronzeTrimMat);
    leftProng.position.set(-0.145, 0.42, -0.05);
    leftProng.rotation.set(-0.34, 0, 0.22);
    leftProng.castShadow = true;
    finial.add(leftProng);

    const rightProng = new THREE.Mesh(intakeProngGeo, gildedBronzeTrimMat);
    rightProng.position.set(0.145, 0.42, -0.05);
    rightProng.rotation.set(-0.34, 0, -0.22);
    rightProng.castShadow = true;
    finial.add(rightProng);

    // Elemental intake focus jewel
    const gem = new THREE.Mesh(intakeGemGeo, elementGemMaterials[id]);
    gem.position.set(0, 0.39, 0.14);
    gem.scale.set(0.85, 1.25, 0.85);
    finial.add(gem);

    daisGroup.add(finial);
  }

  // Engraved 4-Quadrant Elemental Medallion Disc (y = 0.380, r = 1.48)
  const medallionGeo = trackGeo(new THREE.CircleGeometry(MEDALLION_RADIUS, 72));
  medallionGeo.rotateX(-Math.PI * 0.5);
  const medallionUniforms = {
    uTime: { value: 0.0 },
    uSurge: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uPointerBoost: { value: 0.0 },
  };
  const medallionMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: medallionUniforms,
      vertexShader: MEDALLION_VERTEX_SHADER,
      fragmentShader: MEDALLION_FRAGMENT_SHADER,
    })
  );
  const medallionMesh = new THREE.Mesh(medallionGeo, medallionMat);
  medallionMesh.position.y = 0.376;
  medallionMesh.receiveShadow = true;
  daisGroup.add(medallionMesh);

  // Subtle upward harmonic levitation column visually suspending the Core above the Dais
  const beamGeo = trackGeo(new THREE.CylinderGeometry(0.44, 0.24, 1.98, 36, 1, true));
  const beamUniforms = {
    uTime: { value: 0.0 },
    uSurge: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uTintColor: { value: new THREE.Color('#d8e8ff') },
  };
  const beamMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: beamUniforms,
      vertexShader: LEVITATION_BEAM_VERTEX_SHADER,
      fragmentShader: LEVITATION_BEAM_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    })
  );
  const beamMesh = new THREE.Mesh(beamGeo, beamMat);
  beamMesh.position.y = 1.38;
  beamMesh.renderOrder = 11;
  nexusGroup.add(beamMesh);

  // =========================================================================
  // 2. ROTATING GILDED-BRONZE CELESTIAL ARMILLARY SPHERE (center y = 2.6)
  // =========================================================================
  const armillaryAnchor = new THREE.Group();
  armillaryAnchor.name = 'CelestialArmillarySphere';
  armillaryAnchor.position.set(0, CORE_LOCAL_Y, 0);
  nexusGroup.add(armillaryAnchor);

  // Outer Celestial Ring (r = 1.62)
  const outerRingPivot = new THREE.Group();
  const outerRingGeo = trackGeo(createBevelledArmillaryRingGeometry(1.62, 0.086, 0.148, 96));
  const outerRingMesh = new THREE.Mesh(outerRingGeo, armillaryOuterMat);
  outerRingMesh.castShadow = true;
  outerRingMesh.receiveShadow = true;
  outerRingPivot.add(outerRingMesh);

  // 8 inward astrolabe sighting pointers (r = 1.518..1.575, safely outside middle ring envelope)
  const pointerGeo = trackGeo(new THREE.ConeGeometry(0.022, 0.068, 4));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const needle = new THREE.Mesh(pointerGeo, gildedBronzeTrimMat);
    needle.position.set(Math.cos(a) * 1.545, 0, Math.sin(a) * 1.545);
    needle.rotation.z = Math.PI * 0.5;
    needle.rotation.y = -a;
    outerRingPivot.add(needle);
  }

  // 4 outer cardinal crest clasps with pearl pips
  const crestGeo = trackGeo(new THREE.OctahedronGeometry(0.056, 0));
  const crestPipMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#fff4de',
      metalness: 0.3,
      roughness: 0.15,
      emissive: '#ffdca0',
      emissiveIntensity: 0.95,
    })
  );
  const crestPipGeo = trackGeo(new THREE.OctahedronGeometry(0.032, 0));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const crest = new THREE.Mesh(crestGeo, gildedBronzeTrimMat);
    crest.position.set(Math.cos(a) * 1.685, 0, Math.sin(a) * 1.685);
    crest.scale.set(0.75, 1.45, 0.75);
    outerRingPivot.add(crest);

    const pip = new THREE.Mesh(crestPipGeo, crestPipMat);
    pip.position.set(Math.cos(a) * 1.72, 0, Math.sin(a) * 1.72);
    outerRingPivot.add(pip);
  }
  armillaryAnchor.add(outerRingPivot);

  // Middle Ecliptic Ring (r = 1.38)
  const middleRingPivot = new THREE.Group();
  const middleRingGeo = trackGeo(createBevelledArmillaryRingGeometry(1.38, 0.074, 0.126, 96));
  const middleRingMesh = new THREE.Mesh(middleRingGeo, armillaryMiddleMat);
  middleRingMesh.castShadow = true;
  middleRingMesh.receiveShadow = true;
  middleRingPivot.add(middleRingMesh);

  // 4 orbiting elemental gemstone clasps mounted around the middle ecliptic ring
  const bezelGeo = trackGeo(new THREE.CylinderGeometry(0.058, 0.068, 0.05, 6));
  const ringGemGeo = trackGeo(new THREE.OctahedronGeometry(0.048, 0));
  for (let i = 0; i < ELEMENT_IDS.length; i++) {
    const id = ELEMENT_IDS[i];
    const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    const clasp = new THREE.Group();
    clasp.position.set(Math.cos(a) * 1.432, 0, Math.sin(a) * 1.432);
    clasp.rotation.y = -a;

    const bezel = new THREE.Mesh(bezelGeo, gildedBronzeTrimMat);
    bezel.rotation.z = Math.PI * 0.5;
    clasp.add(bezel);

    const gem = new THREE.Mesh(ringGemGeo, elementGemMaterials[id]);
    gem.position.x = 0.025;
    clasp.add(gem);

    middleRingPivot.add(clasp);
  }
  armillaryAnchor.add(middleRingPivot);

  // Inner Meridian Ring (r = 1.15)
  const innerRingPivot = new THREE.Group();
  const innerRingGeo = trackGeo(createBevelledArmillaryRingGeometry(1.15, 0.064, 0.106, 96));
  const innerRingMesh = new THREE.Mesh(innerRingGeo, armillaryInnerMat);
  innerRingMesh.castShadow = true;
  innerRingMesh.receiveShadow = true;
  innerRingPivot.add(innerRingMesh);

  // 12 raised brass meridian bosses on outer rim + 4 inward calibration pins
  const bossGeo = trackGeo(new THREE.SphereGeometry(0.022, 8, 6));
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const boss = new THREE.Mesh(bossGeo, gildedBronzeTrimMat);
    boss.position.set(Math.cos(a) * 1.196, 0, Math.sin(a) * 1.196);
    innerRingPivot.add(boss);
  }
  const pinGeo = trackGeo(new THREE.CylinderGeometry(0.01, 0.016, 0.075, 6));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const pin = new THREE.Mesh(pinGeo, gildedBronzeTrimMat);
    pin.position.set(Math.cos(a) * 1.08, 0, Math.sin(a) * 1.08);
    pin.rotation.z = Math.PI * 0.5;
    pin.rotation.y = -a;
    innerRingPivot.add(pin);
  }
  armillaryAnchor.add(innerRingPivot);

  // Delicate inner hairline gimbal wire (r = 0.96) framing the crystalline octahedron halo
  const filigreeRingGeo = trackGeo(new THREE.TorusGeometry(0.96, 0.013, 12, 84));
  const filigreeRingMesh = new THREE.Mesh(filigreeRingGeo, gildedBronzeTrimMat);
  armillaryAnchor.add(filigreeRingMesh);

  // =========================================================================
  // 3. PRISMATIC AETHER CORE ORB (r = 0.58) & CRYSTALLINE OCTAHEDRON HALO
  // =========================================================================
  const coreAnchor = new THREE.Group();
  coreAnchor.name = 'PrismaticAetherCore';
  coreAnchor.position.set(0, CORE_LOCAL_Y, 0);
  nexusGroup.add(coreAnchor);

  const coreUniforms = {
    uTime: { value: 0.0 },
    uSurge: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uPointerBoost: { value: 0.0 },
  };
  const coreGeo = trackGeo(new THREE.SphereGeometry(CORE_RADIUS, 64, 48));
  const coreMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: coreUniforms,
      vertexShader: CORE_VERTEX_SHADER,
      fragmentShader: CORE_FRAGMENT_SHADER,
    })
  );
  const coreMesh = new THREE.Mesh(coreGeo, coreMat);
  coreAnchor.add(coreMesh);

  // Outer Crystalline Octahedron Halo (faceted crystal shell + physical 3D edge struts & vertex caps)
  const haloGroup = new THREE.Group();
  coreAnchor.add(haloGroup);

  const haloUniforms = {
    uTime: { value: 0.0 },
    uSurge: { value: 0.0 },
    uIntensity: { value: 1.0 },
  };
  const haloShellGeo = trackGeo(new THREE.OctahedronGeometry(HALO_RADIUS, 0));
  const haloShellMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: haloUniforms,
      vertexShader: OCTAHEDRON_HALO_VERTEX_SHADER,
      fragmentShader: OCTAHEDRON_HALO_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    })
  );
  const haloShellMesh = new THREE.Mesh(haloShellGeo, haloShellMat);
  haloShellMesh.renderOrder = 14;
  haloGroup.add(haloShellMesh);

  // 12 crisp physical crystal-gold edge struts + 6 vertex diamond caps
  const octaVerts = [
    new THREE.Vector3(HALO_RADIUS, 0, 0),
    new THREE.Vector3(-HALO_RADIUS, 0, 0),
    new THREE.Vector3(0, HALO_RADIUS, 0),
    new THREE.Vector3(0, -HALO_RADIUS, 0),
    new THREE.Vector3(0, 0, HALO_RADIUS),
    new THREE.Vector3(0, 0, -HALO_RADIUS),
  ];
  const octaEdges: ReadonlyArray<readonly [number, number]> = [
    [0, 2], [0, 3], [0, 4], [0, 5],
    [1, 2], [1, 3], [1, 4], [1, 5],
    [2, 4], [2, 5], [3, 4], [3, 5],
  ];
  const edgeLen = octaVerts[0].distanceTo(octaVerts[2]);
  const strutGeo = trackGeo(new THREE.CylinderGeometry(0.011, 0.011, edgeLen, 6));
  const upAxis = new THREE.Vector3(0, 1, 0);
  const edgeDir = new THREE.Vector3();
  const edgeMid = new THREE.Vector3();

  for (let i = 0; i < octaEdges.length; i++) {
    const [ia, ib] = octaEdges[i];
    const va = octaVerts[ia];
    const vb = octaVerts[ib];
    edgeMid.addVectors(va, vb).multiplyScalar(0.5);
    edgeDir.subVectors(vb, va).normalize();

    const strut = new THREE.Mesh(strutGeo, crystalFrameMat);
    strut.position.copy(edgeMid);
    strut.quaternion.setFromUnitVectors(upAxis, edgeDir);
    haloGroup.add(strut);
  }

  const vertexCapGeo = trackGeo(new THREE.OctahedronGeometry(0.044, 0));
  for (let i = 0; i < octaVerts.length; i++) {
    const cap = new THREE.Mesh(vertexCapGeo, crystalFrameMat);
    cap.position.copy(octaVerts[i]);
    haloGroup.add(cap);
  }

  // Soft radial prismatic corona glow around the Core
  const coronaMat = trackMat(
    new THREE.SpriteMaterial({
      map: ctx.textures.softGlow,
      color: '#9ebfff',
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const coronaSprite = new THREE.Sprite(coronaMat);
  coronaSprite.scale.set(1.95, 1.95, 1.0);
  coronaSprite.renderOrder = 13;
  coreAnchor.add(coronaSprite);

  // Orbiting Prismatic Micro-Motes (100% GPU animated, scaled cleanly via drawRange)
  const MAX_ORBIT_MOTES = 220;
  const orbitPositions = new Float32Array(MAX_ORBIT_MOTES * 3);
  const orbitParams = new Float32Array(MAX_ORBIT_MOTES * 3);
  const orbitTilts = new Float32Array(MAX_ORBIT_MOTES * 3);
  const orbitColors = new Float32Array(MAX_ORBIT_MOTES * 3);
  const orbitSizes = new Float32Array(MAX_ORBIT_MOTES);

  const paletteColors = [
    new THREE.Color('#ff8a3d'),
    new THREE.Color('#2ce0ff'),
    new THREE.Color('#42e3a4'),
    new THREE.Color('#c8e8ff'),
    new THREE.Color('#e2c8ff'),
  ];

  // Deterministic pseudo-random sequence for consistent museum composition
  let seed = 1337;
  const nextRand = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < MAX_ORBIT_MOTES; i++) {
    orbitParams[i * 3] = 0.98 + nextRand() * 1.18; // radius
    orbitParams[i * 3 + 1] = (nextRand() > 0.5 ? 1 : -1) * (0.28 + nextRand() * 0.58); // angular speed
    orbitParams[i * 3 + 2] = nextRand() * Math.PI * 2; // start angle

    orbitTilts[i * 3] = (nextRand() - 0.5) * Math.PI * 0.92; // tiltX
    orbitTilts[i * 3 + 1] = (nextRand() - 0.5) * Math.PI * 0.92; // tiltZ
    orbitTilts[i * 3 + 2] = nextRand() * Math.PI * 2; // bob phase

    const col = paletteColors[i % paletteColors.length];
    orbitColors[i * 3] = col.r;
    orbitColors[i * 3 + 1] = col.g;
    orbitColors[i * 3 + 2] = col.b;

    orbitSizes[i] = 0.11 + nextRand() * 0.14;
  }

  const orbitMotesGeo = trackGeo(new THREE.BufferGeometry());
  orbitMotesGeo.setAttribute('position', new THREE.BufferAttribute(orbitPositions, 3));
  orbitMotesGeo.setAttribute('aOrbitParams', new THREE.BufferAttribute(orbitParams, 3));
  orbitMotesGeo.setAttribute('aTiltAngles', new THREE.BufferAttribute(orbitTilts, 3));
  orbitMotesGeo.setAttribute('aColor', new THREE.BufferAttribute(orbitColors, 3));
  orbitMotesGeo.setAttribute('aSize', new THREE.BufferAttribute(orbitSizes, 1));

  const orbitMotesUniforms = {
    uPhase: { value: 0.0 },
    uSurge: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uPixelRatio: { value: Math.min(ctx.renderer.getPixelRatio(), 2) },
  };
  const orbitMotesMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: orbitMotesUniforms,
      vertexShader: ORBIT_MOTES_VERTEX_SHADER,
      fragmentShader: ORBIT_MOTES_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const orbitMotesPoints = new THREE.Points(orbitMotesGeo, orbitMotesMat);
  orbitMotesPoints.renderOrder = 16;
  orbitMotesPoints.frustumCulled = false;
  coreAnchor.add(orbitMotesPoints);

  // =========================================================================
  // 4. FOUR ELEMENTAL ENERGY CONDUITS (Floor Grooves -> Graceful Arch -> Core)
  // =========================================================================
  const conduitsGroup = new THREE.Group();
  conduitsGroup.name = 'ElementalEnergyConduits';
  group.add(conduitsGroup);

  const conduitUniformSets: Array<{
    uFlowPhase: THREE.IUniform<number>;
    uSurge: THREE.IUniform<number>;
    uIntensity: THREE.IUniform<number>;
  }> = [];

  // Precomputed spline LUTs (128 samples per conduit) for zero-allocation spark streaming
  const conduitLuts: Float32Array[] = [];
  const conduitSideNormals: Float32Array[] = [];

  const coreWorld = new THREE.Vector3(
    CONFLUENCE_ANCHOR.x,
    CONFLUENCE_ANCHOR.y + CORE_LOCAL_Y,
    CONFLUENCE_ANCHOR.z
  );

  for (let i = 0; i < CONDUIT_PALETTES.length; i++) {
    const spec = CONDUIT_PALETTES[i];
    const anchor = ELEMENT_ANCHORS[spec.id];

    const dx = CONFLUENCE_ANCHOR.x - anchor.x;
    const dz = CONFLUENCE_ANCHOR.z - anchor.z;
    const dist = Math.hypot(dx, dz);
    const dirX = dx / dist;
    const dirZ = dz / dist;
    const perpX = -dirZ * spec.spiralHandedness;
    const perpZ = dirX * spec.spiralHandedness;

    // 4a. Luminous floor energy runner nested cleanly inside Sanctum's carved bronze stone channels
    const grooveStartS = 3.05;
    const grooveEndS = dist - 2.24;
    const grooveLen = Math.max(0.4, grooveEndS - grooveStartS);
    const grooveMidS = (grooveStartS + grooveEndS) * 0.5;
    const grooveYaw = Math.atan2(dirX, dirZ);

    const grooveHolder = new THREE.Group();
    grooveHolder.position.set(anchor.x + dirX * grooveMidS, 0.0, anchor.z + dirZ * grooveMidS);
    grooveHolder.rotation.y = grooveYaw;
    conduitsGroup.add(grooveHolder);

    // Strip UV.x runs from element -> dais (along +Z in local holder space)
    const stripGeo = trackGeo(new THREE.PlaneGeometry(0.16, grooveLen, 1, 12));
    stripGeo.rotateX(-Math.PI * 0.5);
    // Remap PlaneGeometry UVs so vUv.x goes 0..1 along local +Z (from element -> dais) and vUv.y goes 0..1 across width
    const stripUv = stripGeo.attributes.uv;
    for (let vi = 0; vi < stripUv.count; vi++) {
      const oldU = stripUv.getX(vi);
      const oldV = stripUv.getY(vi);
      stripUv.setXY(vi, 1.0 - oldV, oldU);
    }
    stripUv.needsUpdate = true;

    const primaryColor = new THREE.Color(spec.primaryHex);
    const secondaryColor = new THREE.Color(spec.secondaryHex);
    const hotColor = new THREE.Color(spec.hotHex);

    const stripUniforms = {
      uFlowPhase: { value: 0.0 },
      uSurge: { value: 0.0 },
      uIntensity: { value: 1.0 },
      uPulseOffset: { value: spec.phaseOffset },
      uBaseAlpha: { value: 0.46 },
      uIsFlatStrip: { value: 1.0 },
      uPrimaryColor: { value: primaryColor.clone() },
      uSecondaryColor: { value: secondaryColor.clone() },
      uHotColor: { value: hotColor.clone() },
    };
    const stripMat = trackMat(
      new THREE.ShaderMaterial({
        uniforms: stripUniforms,
        vertexShader: CONDUIT_VERTEX_SHADER,
        fragmentShader: CONDUIT_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );
    const stripMesh = new THREE.Mesh(stripGeo, stripMat);
    stripMesh.position.y = 0.024;
    stripMesh.renderOrder = 9;
    grooveHolder.add(stripMesh);
    conduitUniformSets.push(stripUniforms);

    // 4b. Graceful 3D Energy Conduit Curve:
    // Glides along the Sanctum floor groove (y = 0.06), clears the Dais intake finial,
    // arches smoothly upward, and enters the levitating Prismatic Core at (0, 2.6, 0.5).
    const curvePts: THREE.Vector3[] = [
      new THREE.Vector3(anchor.x + dirX * 2.95, 0.06, anchor.z + dirZ * 2.95),
      new THREE.Vector3(anchor.x + dirX * 4.15, 0.06, anchor.z + dirZ * 4.15),
      new THREE.Vector3(anchor.x + dirX * 5.22, 0.075, anchor.z + dirZ * 5.22),
      new THREE.Vector3(
        CONFLUENCE_ANCHOR.x - dirX * 1.98,
        0.46,
        CONFLUENCE_ANCHOR.z - dirZ * 1.98
      ),
      new THREE.Vector3(
        CONFLUENCE_ANCHOR.x - dirX * 1.58 + perpX * 0.22,
        1.32,
        CONFLUENCE_ANCHOR.z - dirZ * 1.58 + perpZ * 0.22
      ),
      new THREE.Vector3(
        CONFLUENCE_ANCHOR.x - dirX * 1.06 + perpX * 0.28,
        2.16,
        CONFLUENCE_ANCHOR.z - dirZ * 1.06 + perpZ * 0.28
      ),
      new THREE.Vector3(
        CONFLUENCE_ANCHOR.x - dirX * 0.54 + perpX * 0.14,
        2.56,
        CONFLUENCE_ANCHOR.z - dirZ * 0.54 + perpZ * 0.14
      ),
      new THREE.Vector3(
        coreWorld.x - dirX * 0.14,
        coreWorld.y,
        coreWorld.z - dirZ * 0.14
      ),
    ];
    const mainCurve = new THREE.CatmullRomCurve3(curvePts, false, 'catmullrom', 0.45);

    // Bake LUT for zero-allocation spark streaming along the spline
    const lut = new Float32Array((CONDUIT_LUT_SAMPLES + 1) * 3);
    const sideLut = new Float32Array((CONDUIT_LUT_SAMPLES + 1) * 3);
    const samplePt = new THREE.Vector3();
    const sampleTan = new THREE.Vector3();
    const sampleSide = new THREE.Vector3();
    const yUp = new THREE.Vector3(0, 1, 0);
    for (let s = 0; s <= CONDUIT_LUT_SAMPLES; s++) {
      const u = s / CONDUIT_LUT_SAMPLES;
      mainCurve.getPointAt(u, samplePt);
      mainCurve.getTangentAt(u, sampleTan).normalize();
      sampleSide.crossVectors(sampleTan, yUp);
      if (sampleSide.lengthSq() < 1e-4) {
        sampleSide.set(1, 0, 0);
      } else {
        sampleSide.normalize();
      }
      lut[s * 3] = samplePt.x;
      lut[s * 3 + 1] = samplePt.y;
      lut[s * 3 + 2] = samplePt.z;
      sideLut[s * 3] = sampleSide.x;
      sideLut[s * 3 + 1] = sampleSide.y;
      sideLut[s * 3 + 2] = sampleSide.z;
    }
    conduitLuts.push(lut);
    conduitSideNormals.push(sideLut);

    // Primary tapered volumetric energy tube
    const mainTubeGeo = trackGeo(
      createTaperedTubeGeometry(mainCurve, 84, 14, (u: number) => {
        const floorToArch = 0.068 + 0.012 * Math.sin(u * Math.PI);
        const coreTaper = 1.0 - 0.52 * THREE.MathUtils.smoothstep(u, 0.55, 1.0);
        return floorToArch * coreTaper;
      })
    );
    const mainUniforms = {
      uFlowPhase: { value: 0.0 },
      uSurge: { value: 0.0 },
      uIntensity: { value: 1.0 },
      uPulseOffset: { value: spec.phaseOffset },
      uBaseAlpha: { value: 0.62 },
      uIsFlatStrip: { value: 0.0 },
      uPrimaryColor: { value: primaryColor.clone() },
      uSecondaryColor: { value: secondaryColor.clone() },
      uHotColor: { value: hotColor.clone() },
    };
    const mainTubeMat = trackMat(
      new THREE.ShaderMaterial({
        uniforms: mainUniforms,
        vertexShader: CONDUIT_VERTEX_SHADER,
        fragmentShader: CONDUIT_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.FrontSide,
      })
    );
    const mainTubeMesh = new THREE.Mesh(mainTubeGeo, mainTubeMat);
    mainTubeMesh.renderOrder = 15;
    conduitsGroup.add(mainTubeMesh);
    conduitUniformSets.push(mainUniforms);

    // 4c. Intertwined helical secondary luminous filament coiling around the primary conduit
    const helixCurve = createHelicalConduitCurve(mainCurve, 2.5, spec.spiralHandedness, 46);
    const helixTubeGeo = trackGeo(
      createTaperedTubeGeometry(helixCurve, 72, 10, (u: number) => {
        return 0.022 * (1.0 - 0.45 * THREE.MathUtils.smoothstep(u, 0.65, 1.0));
      })
    );
    const helixUniforms = {
      uFlowPhase: { value: 0.0 },
      uSurge: { value: 0.0 },
      uIntensity: { value: 1.0 },
      uPulseOffset: { value: spec.phaseOffset + 0.16 },
      uBaseAlpha: { value: 0.44 },
      uIsFlatStrip: { value: 0.0 },
      uPrimaryColor: { value: secondaryColor.clone() },
      uSecondaryColor: { value: primaryColor.clone() },
      uHotColor: { value: hotColor.clone() },
    };
    const helixTubeMat = trackMat(
      new THREE.ShaderMaterial({
        uniforms: helixUniforms,
        vertexShader: CONDUIT_VERTEX_SHADER,
        fragmentShader: CONDUIT_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.FrontSide,
      })
    );
    const helixTubeMesh = new THREE.Mesh(helixTubeGeo, helixTubeMat);
    helixTubeMesh.renderOrder = 15;
    conduitsGroup.add(helixTubeMesh);
    conduitUniformSets.push(helixUniforms);
  }

  // 4d. Streaming Conduit Energy Sparks gliding smoothly from all 4 elements into the Core
  const MAX_CONDUIT_SPARKS = 144; // 36 per conduit at ultra
  const sparkPositions = new Float32Array(MAX_CONDUIT_SPARKS * 3);
  const sparkColors = new Float32Array(MAX_CONDUIT_SPARKS * 3);
  const sparkSizes = new Float32Array(MAX_CONDUIT_SPARKS);
  const sparkFades = new Float32Array(MAX_CONDUIT_SPARKS);
  const sparkSeeds: ConduitSparkSeed[] = [];

  const conduitPrimaryObjs = CONDUIT_PALETTES.map((p) => new THREE.Color(p.primaryHex));
  const conduitSecondaryObjs = CONDUIT_PALETTES.map((p) => new THREE.Color(p.secondaryHex));
  const tmpSparkCol = new THREE.Color();

  for (let i = 0; i < MAX_CONDUIT_SPARKS; i++) {
    const cIdx = i % 4;
    sparkSeeds.push({
      conduitIndex: cIdx,
      offset: nextRand(),
      speedMul: 0.78 + nextRand() * 0.56,
      radialOffset: 0.04 + nextRand() * 0.12,
      spiralFreq: 5.5 + nextRand() * 6.5,
      spiralPhase: nextRand() * Math.PI * 2,
    });

    tmpSparkCol.copy(conduitPrimaryObjs[cIdx]).lerp(conduitSecondaryObjs[cIdx], nextRand() * 0.55);
    sparkColors[i * 3] = tmpSparkCol.r;
    sparkColors[i * 3 + 1] = tmpSparkCol.g;
    sparkColors[i * 3 + 2] = tmpSparkCol.b;
    sparkSizes[i] = 0.12 + nextRand() * 0.14;
    sparkFades[i] = 1.0;
  }

  const sparkPosAttr = new THREE.BufferAttribute(sparkPositions, 3);
  sparkPosAttr.setUsage(THREE.DynamicDrawUsage);
  const sparkFadeAttr = new THREE.BufferAttribute(sparkFades, 1);
  sparkFadeAttr.setUsage(THREE.DynamicDrawUsage);

  const conduitSparksGeo = trackGeo(new THREE.BufferGeometry());
  conduitSparksGeo.setAttribute('position', sparkPosAttr);
  conduitSparksGeo.setAttribute('aColor', new THREE.BufferAttribute(sparkColors, 3));
  conduitSparksGeo.setAttribute('aSize', new THREE.BufferAttribute(sparkSizes, 1));
  conduitSparksGeo.setAttribute('aFade', sparkFadeAttr);

  const conduitSparksUniforms = {
    uSurge: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uPixelRatio: { value: Math.min(ctx.renderer.getPixelRatio(), 2) },
  };
  const conduitSparksMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: conduitSparksUniforms,
      vertexShader: CONDUIT_SPARKS_VERTEX_SHADER,
      fragmentShader: CONDUIT_SPARKS_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const conduitSparksPoints = new THREE.Points(conduitSparksGeo, conduitSparksMat);
  conduitSparksPoints.renderOrder = 16;
  conduitSparksPoints.frustumCulled = false;
  conduitsGroup.add(conduitSparksPoints);

  // =========================================================================
  // 5. CORE CONFLUENCE POINTLIGHT (castShadow = false, #d8e8ff, 6.5, dist 14)
  // =========================================================================
  const coreLight = new THREE.PointLight('#d8e8ff', 6.5, 14, 1.9);
  coreLight.castShadow = false;
  coreLight.position.set(0, CORE_LOCAL_Y, 0);
  nexusGroup.add(coreLight);

  // =========================================================================
  // Runtime State & Scratch Buffers (Zero per-frame allocations)
  // =========================================================================
  const baseLightColor = new THREE.Color('#d8e8ff');
  const shiftLightColor = new THREE.Color();
  const elementLightTint: Record<ElementId, THREE.Color> = {
    fire: new THREE.Color('#ffaa66'),
    water: new THREE.Color('#66e4ff'),
    earth: new THREE.Color('#74f0be'),
    air: new THREE.Color('#d6d0ff'),
  };

  let activeOrbitMotes = MAX_ORBIT_MOTES;
  let activeConduitSparks = MAX_CONDUIT_SPARKS;

  const applyQuality = (quality: QualityTier): void => {
    if (quality === 'balanced') {
      activeOrbitMotes = 92;
      activeConduitSparks = 64;
    } else if (quality === 'high') {
      activeOrbitMotes = 152;
      activeConduitSparks = 100;
    } else {
      activeOrbitMotes = MAX_ORBIT_MOTES;
      activeConduitSparks = MAX_CONDUIT_SPARKS;
    }
    orbitMotesGeo.setDrawRange(0, activeOrbitMotes);
    conduitSparksGeo.setDrawRange(0, activeConduitSparks);

    const pr = Math.min(ctx.renderer.getPixelRatio(), 2);
    orbitMotesUniforms.uPixelRatio.value = pr;
    conduitSparksUniforms.uPixelRatio.value = pr;
  };
  applyQuality(ctx.quality);

  // Smooth accumulated animation phases so surge speed-ups never jump or reverse
  let armillaryPhase = 0.0;
  let conduitPhase = 0.0;
  let haloPhase = 0.0;
  let pointerBoostSmooth = 0.0;
  let lastTime = 0.0;

  const updateConduitSparks = (phase: number): void => {
    const maxSample = CONDUIT_LUT_SAMPLES;
    for (let i = 0; i < activeConduitSparks; i++) {
      const s = sparkSeeds[i];
      const u = (phase * 0.24 * s.speedMul + s.offset) % 1.0;
      const uClamped = u < 0 ? u + 1.0 : u;
      const fIdx = uClamped * maxSample;
      const i0 = Math.floor(fIdx);
      const i1 = i0 < maxSample ? i0 + 1 : maxSample;
      const frac = fIdx - i0;

      const lut = conduitLuts[s.conduitIndex];
      const side = conduitSideNormals[s.conduitIndex];
      const o0 = i0 * 3;
      const o1 = i1 * 3;

      const bx = lut[o0] + (lut[o1] - lut[o0]) * frac;
      const by = lut[o0 + 1] + (lut[o1 + 1] - lut[o0 + 1]) * frac;
      const bz = lut[o0 + 2] + (lut[o1 + 2] - lut[o0 + 2]) * frac;

      const sx = side[o0] + (side[o1] - side[o0]) * frac;
      const sz = side[o0 + 2] + (side[o1 + 2] - side[o0 + 2]) * frac;

      const archScale = 0.3 + 0.7 * Math.sin(uClamped * Math.PI);
      const swirlAngle = uClamped * s.spiralFreq + s.spiralPhase + phase * 1.4;
      const rad = s.radialOffset * archScale;
      const lateral = Math.cos(swirlAngle) * rad;
      const vertical = Math.sin(swirlAngle) * rad * 0.75;

      const pIdx = i * 3;
      sparkPositions[pIdx] = bx + sx * lateral;
      sparkPositions[pIdx + 1] = Math.max(0.05, by + vertical);
      sparkPositions[pIdx + 2] = bz + sz * lateral;

      const fadeIn = Math.min(1.0, uClamped / 0.09);
      const fadeOut = Math.min(1.0, (1.0 - uClamped) / 0.11);
      sparkFades[i] = fadeIn * fadeOut;
    }
    sparkPosAttr.needsUpdate = true;
    sparkFadeAttr.needsUpdate = true;
  };

  // Seed initial spark positions so frame 0 is immediately populated
  updateConduitSparks(0.0);

  const update = (state: ElementUpdateState): void => {
    const timeDelta = state.time - lastTime;
    const isTimeJump = Math.abs(timeDelta) > 0.25 || timeDelta < -0.001;
    const dt = state.dt > 0 ? state.dt : Math.max(0, timeDelta);
    lastTime = state.time;

    const surge = THREE.MathUtils.clamp(state.surge, 0, 1);
    const intensity = Math.max(0.1, state.intensity);

    // Smooth pointer proximity resonance around the Confluence Nexus
    let targetPointerBoost = 0.0;
    if (state.pointer.active) {
      const pdx = state.pointer.worldPos.x - CONFLUENCE_ANCHOR.x;
      const pdz = state.pointer.worldPos.z - CONFLUENCE_ANCHOR.z;
      const pDist = Math.hypot(pdx, pdz);
      if (pDist < 5.5) {
        targetPointerBoost = (1.0 - pDist / 5.5) * THREE.MathUtils.clamp(state.pointer.strength, 0.25, 1.5);
      }
    }
    const damp = 1.0 - Math.exp(-Math.max(dt, 0.001) * 5.0);
    pointerBoostSmooth += (targetPointerBoost - pointerBoostSmooth) * damp;

    // Accumulate continuous phases (and re-sync cleanly on deterministic setTime jumps)
    if (isTimeJump || (dt === 0 && state.time !== 0)) {
      armillaryPhase = state.time * (1.0 + surge * 2.45);
      conduitPhase = state.time * (1.0 + surge * 2.55);
      haloPhase = state.time * (1.0 + surge * 1.65);
    } else {
      armillaryPhase += dt * (1.0 + surge * 2.45 + pointerBoostSmooth * 0.65);
      conduitPhase += dt * (1.0 + surge * 2.55 + pointerBoostSmooth * 0.55);
      haloPhase += dt * (1.0 + surge * 1.65 + pointerBoostSmooth * 0.45);
    }

    // 1. Armillary Sphere orthogonal precession (zero collision clearances guaranteed)
    const bob = Math.sin(state.time * 1.15) * (0.045 + surge * 0.025);
    armillaryAnchor.position.y = CORE_LOCAL_Y + bob * 0.55;
    coreAnchor.position.y = CORE_LOCAL_Y + bob;

    outerRingPivot.rotation.set(
      0.34 + Math.sin(armillaryPhase * 0.29) * 0.42,
      armillaryPhase * 0.36,
      0.24 + Math.cos(armillaryPhase * 0.23) * 0.34
    );

    middleRingPivot.rotation.set(
      armillaryPhase * 0.52 + 0.92,
      -armillaryPhase * 0.41 + 0.4,
      0.68 + Math.sin(armillaryPhase * 0.37) * 0.48
    );

    innerRingPivot.rotation.set(
      -armillaryPhase * 0.68 + 0.55,
      armillaryPhase * 0.74,
      armillaryPhase * 0.49 + 1.1
    );

    filigreeRingMesh.rotation.set(
      Math.PI * 0.5 + Math.sin(armillaryPhase * 0.95) * 0.65,
      -armillaryPhase * 1.18,
      Math.cos(armillaryPhase * 0.82) * 0.55
    );

    // Subtle engraved rune glow surge on the 3 gilded-bronze rings
    const ringEmissive = (0.34 + surge * 0.95 + pointerBoostSmooth * 0.25) * (0.78 + 0.22 * intensity);
    armillaryInnerMat.emissiveIntensity = ringEmissive * 1.12;
    armillaryMiddleMat.emissiveIntensity = ringEmissive;
    armillaryOuterMat.emissiveIntensity = ringEmissive * 0.9;

    // 2. Prismatic Core & Crystalline Octahedron Halo animation
    coreMesh.rotation.y = haloPhase * 0.28;
    coreMesh.rotation.x = Math.sin(haloPhase * 0.21) * 0.22;

    haloGroup.rotation.set(
      Math.sin(haloPhase * 0.33) * 0.35 + 0.25,
      -haloPhase * 0.44,
      Math.cos(haloPhase * 0.27) * 0.35
    );
    const haloScale = 1.0 + surge * 0.08 + Math.sin(state.time * 2.1) * 0.015;
    haloGroup.scale.setScalar(haloScale);
    crystalFrameMat.emissiveIntensity = 0.46 + surge * 0.65 + pointerBoostSmooth * 0.25;

    // Update core & halo shaders
    coreUniforms.uTime.value = state.time;
    coreUniforms.uSurge.value = surge;
    coreUniforms.uIntensity.value = intensity;
    coreUniforms.uPointerBoost.value = pointerBoostSmooth;

    haloUniforms.uTime.value = state.time;
    haloUniforms.uSurge.value = surge;
    haloUniforms.uIntensity.value = intensity;

    // Update medallion & levitation beam shaders
    medallionUniforms.uTime.value = state.time;
    medallionUniforms.uSurge.value = surge;
    medallionUniforms.uIntensity.value = intensity;
    medallionUniforms.uPointerBoost.value = pointerBoostSmooth;

    beamUniforms.uTime.value = state.time;
    beamUniforms.uSurge.value = surge;
    beamUniforms.uIntensity.value = intensity;

    // Update orbiting prismatic motes
    orbitMotesUniforms.uPhase.value = armillaryPhase * 0.85;
    orbitMotesUniforms.uSurge.value = surge;
    orbitMotesUniforms.uIntensity.value = intensity;

    // 3. Update 4 Elemental Energy Conduits & Streaming Sparks
    for (let i = 0; i < conduitUniformSets.length; i++) {
      const uSet = conduitUniformSets[i];
      uSet.uFlowPhase.value = conduitPhase;
      uSet.uSurge.value = surge;
      uSet.uIntensity.value = intensity;
    }

    conduitSparksUniforms.uSurge.value = surge;
    conduitSparksUniforms.uIntensity.value = intensity;
    updateConduitSparks(conduitPhase);

    // Pulse elemental intake & ring gems subtly
    const gemPulse = 0.78 + surge * 0.55 + 0.14 * Math.sin(state.time * 2.8);
    elementGemMaterials.fire.emissiveIntensity = gemPulse;
    elementGemMaterials.water.emissiveIntensity = gemPulse;
    elementGemMaterials.earth.emissiveIntensity = gemPulse;
    elementGemMaterials.air.emissiveIntensity = gemPulse;

    // 4. Smoothly tint the Core Confluence PointLight & Corona as elemental energies cycle
    const cycle = state.time * 0.32;
    const wFire = 0.5 + 0.5 * Math.sin(cycle);
    const wWater = 0.5 + 0.5 * Math.sin(cycle + 1.5708);
    const wEarth = 0.5 + 0.5 * Math.sin(cycle + 3.1416);
    const wAir = 0.5 + 0.5 * Math.sin(cycle + 4.7124);
    const wSum = wFire + wWater + wEarth + wAir;

    shiftLightColor.setRGB(
      (elementLightTint.fire.r * wFire +
        elementLightTint.water.r * wWater +
        elementLightTint.earth.r * wEarth +
        elementLightTint.air.r * wAir) /
        wSum,
      (elementLightTint.fire.g * wFire +
        elementLightTint.water.g * wWater +
        elementLightTint.earth.g * wEarth +
        elementLightTint.air.g * wAir) /
        wSum,
      (elementLightTint.fire.b * wFire +
        elementLightTint.water.b * wWater +
        elementLightTint.earth.b * wEarth +
        elementLightTint.air.b * wAir) /
        wSum
    );

    // Blend cleanly with base #d8e8ff and bias softly toward hovered element when active
    coreLight.color.copy(baseLightColor).lerp(shiftLightColor, 0.38 + surge * 0.22);
    if (state.pointer.active && state.pointer.nearestElement) {
      coreLight.color.lerp(elementLightTint[state.pointer.nearestElement], 0.25);
    }

    const lightPulse = 1.0 + 0.07 * Math.sin(state.time * 2.4);
    coreLight.intensity = 6.5 * (0.75 + 0.25 * intensity) * (1.0 + surge * 0.45) * lightPulse;

    coronaMat.color.copy(coreLight.color).multiplyScalar(0.85);
    coronaMat.opacity = 0.18 + surge * 0.12 + 0.025 * Math.sin(state.time * 2.6);
    const coronaScale = 1.95 + surge * 0.42 + 0.06 * Math.sin(state.time * 2.0);
    coronaSprite.scale.set(coronaScale, coronaScale, 1.0);
    beamUniforms.uTintColor.value.copy(coreLight.color);
  };

  const setQuality = (quality: QualityTier): void => {
    applyQuality(quality);
  };

  const dispose = (): void => {
    for (let i = 0; i < geometries.length; i++) {
      geometries[i].dispose();
    }
    for (let i = 0; i < materials.length; i++) {
      materials[i].dispose();
    }
    for (let i = 0; i < ownedTextures.length; i++) {
      ownedTextures[i].dispose();
    }
    group.clear();
  };

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
