import * as THREE from 'three';
import { ELEMENT_ANCHORS } from '../../core/constants';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

const TWO_PI = Math.PI * 2;
const UP_AXIS = new THREE.Vector3(0, 1, 0);

interface SunbeamSpec {
  readonly top: readonly [number, number, number];
  readonly bottom: readonly [number, number, number];
  readonly topRadius: number;
  readonly bottomRadius: number;
  readonly baseOpacity: number;
  readonly seed: number;
  readonly highTierOnly: boolean;
}

const SUNBEAM_SPECS: readonly SunbeamSpec[] = [
  // Primary hero shaft sweeping diagonally across the monolith clefts & crystal heart
  {
    top: [1.32, 6.2, 0.44],
    bottom: [-0.72, 0.95, -0.23],
    topRadius: 0.46,
    bottomRadius: 1.04,
    baseOpacity: 0.114,
    seed: 0.37,
    highTierOnly: false,
  },
  // Dappled forest shaft illuminating the exact bonsai canopy (+1.43, 2.35, +1.11) & terrace
  {
    top: [2.85, 6.0, 1.58],
    bottom: [0.85, 0.85, 0.92],
    topRadius: 0.38,
    bottomRadius: 0.88,
    baseOpacity: 0.104,
    seed: 1.73,
    highTierOnly: false,
  },
  // Warm golden accent grazing the front-left crystal clusters & mossy root ledges
  {
    top: [0.6, 6.1, 2.0],
    bottom: [-1.42, 0.88, 1.33],
    topRadius: 0.34,
    bottomRadius: 0.78,
    baseOpacity: 0.094,
    seed: 3.19,
    highTierOnly: false,
  },
  // Subtle high canopy graze catching the floating crown apex & rear canyon bluff
  {
    top: [1.06, 6.2, -0.95],
    bottom: [-0.88, 1.2, -1.59],
    topRadius: 0.3,
    bottomRadius: 0.72,
    baseOpacity: 0.084,
    seed: 5.41,
    highTierOnly: true,
  },
];

// ---------------------------------------------------------------------------
// Procedural Geometry Builders
// ---------------------------------------------------------------------------

/**
 * Builds slim chamfered dark-granite stone curb lips & recessed trench floor
 * nesting cleanly inside terrain.ts's flat circular plinth deck (r = 3.16..3.515,
 * y = 0.34), leaving terrain's 8 octagonal corner capstones (r >= 3.525 at
 * k*PI/4 + PI/8) completely unobstructed.
 */
function buildLeyChannelBezelGeometry(radialSegments = 96): THREE.BufferGeometry {
  // Profile points (r, y) ordered so (dP/ds x dP/dtheta) points strictly outward/upward.
  const profile: readonly (readonly [number, number])[] = [
    [3.506, 0.334], // outer lip seated into plinth deck (strictly inside r = 3.51 capstones)
    [3.506, 0.352], // outer vertical face
    [3.502, 0.36], // outer top chamfer
    [3.498, 0.36], // outer rim ridge
    [3.494, 0.344], // recessed trench outer wall
    [3.35, 0.344], // recessed trench bed (width 0.144m spanning r = 3.350..3.494)
    [3.347, 0.36], // recessed trench inner wall
    [3.336, 0.36], // inner rim ridge
    [3.328, 0.352], // inner top chamfer
    [3.328, 0.334], // inner lip seated cleanly into plinth deck
  ];

  const bandCount = profile.length - 1;
  const ringStride = radialSegments + 1;
  const vertexCount = bandCount * 2 * ringStride;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices: number[] = [];

  let vOffset = 0;
  let arcAccum = 0;

  for (let b = 0; b < bandCount; b++) {
    const [r0, y0] = profile[b];
    const [r1, y1] = profile[b + 1];
    const dr = r1 - r0;
    const dy = y1 - y0;
    const segLen = Math.hypot(dr, dy);

    // Outward 2D normal in (r, y) plane for (dP/ds x dP/dtheta): (+dy, -dr)
    const invLen = segLen > 1e-6 ? 1 / segLen : 1;
    const nr = dy * invLen;
    const ny = -dr * invLen;

    const vStart = arcAccum * 1.6;
    const vEnd = (arcAccum + segLen) * 1.6;
    arcAccum += segLen;

    const baseVertex = vOffset;

    for (let s = 0; s <= radialSegments; s++) {
      const frac = s / radialSegments;
      const theta = frac * TWO_PI;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const uCoord = frac * 14.0;

      // Row 0 (p0)
      const i0 = vOffset * 3;
      positions[i0] = r0 * cosT;
      positions[i0 + 1] = y0;
      positions[i0 + 2] = r0 * sinT;
      normals[i0] = nr * cosT;
      normals[i0 + 1] = ny;
      normals[i0 + 2] = nr * sinT;
      uvs[vOffset * 2] = uCoord;
      uvs[vOffset * 2 + 1] = vStart;
      vOffset++;

      // Row 1 (p1)
      const i1 = vOffset * 3;
      positions[i1] = r1 * cosT;
      positions[i1 + 1] = y1;
      positions[i1 + 2] = r1 * sinT;
      normals[i1] = nr * cosT;
      normals[i1 + 1] = ny;
      normals[i1 + 2] = nr * sinT;
      uvs[vOffset * 2] = uCoord;
      uvs[vOffset * 2 + 1] = vEnd;
      vOffset++;
    }

    for (let s = 0; s < radialSegments; s++) {
      const a = baseVertex + s * 2;
      const bIdx = a + 1;
      const c = a + 2;
      const d = a + 3;
      // Winding verified: (b - a) x (d - a) aligns with outward/upward normal.
      indices.push(a, bIdx, d);
      indices.push(a, d, c);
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
 * Builds a flat annular ring in the XZ plane at y = 0.352 for the glowing
 * recessed ancient Earth-sigil inlay. Exact +Y normals and seamless polar UVs.
 */
function buildSigilAnnulusGeometry(
  innerRadius: number,
  outerRadius: number,
  y: number,
  angularSegments = 160,
  radialSegments = 4
): THREE.BufferGeometry {
  const cols = angularSegments + 1;
  const rows = radialSegments + 1;
  const vertexCount = cols * rows;

  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices: number[] = [];

  let ptr = 0;
  for (let ri = 0; ri < rows; ri++) {
    const v = ri / radialSegments;
    const r = innerRadius + (outerRadius - innerRadius) * v;
    for (let ai = 0; ai < cols; ai++) {
      const u = ai / angularSegments;
      const theta = u * TWO_PI;
      const p3 = ptr * 3;
      positions[p3] = r * Math.cos(theta);
      positions[p3 + 1] = y;
      positions[p3 + 2] = r * Math.sin(theta);

      normals[p3] = 0;
      normals[p3 + 1] = 1;
      normals[p3 + 2] = 0;

      const p2 = ptr * 2;
      uvs[p2] = u;
      uvs[p2 + 1] = v;
      ptr++;
    }
  }

  for (let ri = 0; ri < radialSegments; ri++) {
    for (let ai = 0; ai < angularSegments; ai++) {
      const a = ri * cols + ai; // (r0, t0)
      const b = (ri + 1) * cols + ai; // (r1, t0)
      const c = ri * cols + (ai + 1); // (r0, t1)
      const d = (ri + 1) * cols + (ai + 1); // (r1, t1)
      // Winding verified: (c - a) x (d - a) = dP/dtheta x dP/dr = +Y
      indices.push(a, c, d);
      indices.push(a, d, b);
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
 * Builds a low sculpted chamfered trapezoidal basalt keystone bridging across
 * the pedestal ley-line channel at the 8 compass points.
 */
function buildKeystoneGeometry(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.092, 0.122, 0.046, 4, 1);
  geo.rotateY(Math.PI * 0.25);
  geo.scale(1.04, 1.0, 0.88);
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// GLSL ES 1.00 Shaders
// ---------------------------------------------------------------------------

const LEY_SIGIL_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
varying vec3 vLocalPos;

void main() {
  vUv = uv;
  vLocalPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const LEY_SIGIL_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

varying vec2 vUv;
varying vec3 vLocalPos;

const float el_TWO_PI = 6.28318530718;

float el_sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float denom = max(dot(ba, ba), 0.00001);
  float h = clamp(dot(pa, ba) / denom, 0.0, 1.0);
  return length(pa - ba * h);
}

float el_sdDiamond(vec2 p, vec2 s) {
  vec2 q = abs(p) / max(s, vec2(0.0001));
  return (q.x + q.y - 1.0) * min(s.x, s.y) * 0.70710678;
}

// Returns vec2(distSigilGlyph, distConduitCircuit)
vec2 el_earthSigilField(vec2 p, float cellId) {
  // Concentric ley-line rail channels
  float railMain = abs(abs(p.y) - 0.74);
  float railOuter = abs(abs(p.y) - 0.90);
  float dCircuit = min(railMain, railOuter + 0.014);

  // Subtle carved measurement ticks along outer rails
  vec2 ma = vec2(abs(p.x), abs(p.y));
  float tickA = el_sdSegment(ma, vec2(1.85, 0.56), vec2(1.85, 0.74));
  float tickB = el_sdSegment(ma, vec2(2.85, 0.56), vec2(2.85, 0.74));
  dCircuit = min(dCircuit, min(tickA, tickB));

  // Stepped tectonic meander fretwork linking adjacent cells
  vec2 m = vec2(abs(p.x), p.y);
  float spine = el_sdSegment(m, vec2(1.22, 0.0), vec2(3.80, 0.0));
  float step1 = el_sdSegment(m, vec2(1.62, 0.0), vec2(1.62, 0.42));
  float step2 = el_sdSegment(m, vec2(1.62, 0.42), vec2(2.38, 0.42));
  float step3 = el_sdSegment(m, vec2(2.38, 0.42), vec2(2.38, -0.42));
  float step4 = el_sdSegment(m, vec2(2.38, -0.42), vec2(3.16, -0.42));
  float step5 = el_sdSegment(m, vec2(3.16, -0.42), vec2(3.16, 0.0));
  float meander = min(min(step1, step2), min(min(step3, step4), step5));
  dCircuit = min(dCircuit, min(spine, meander));

  // Junction diamond node at cell seams (|p.x| == 3.80)
  float seamDiamond = abs(el_sdDiamond(vec2(abs(p.x) - 3.80, p.y), vec2(0.28, 0.30)));
  float seamCore = el_sdDiamond(vec2(abs(p.x) - 3.80, p.y), vec2(0.11, 0.12));

  // Alternating primary sacred Earth sigils at cell center
  float isOdd = mod(cellId, 2.0);
  float dSigil = 10.0;

  if (isOdd < 0.5) {
    // Classic alchemical Earth triangle (pointing inward toward monolith) + bar
    vec2 tApex = vec2(0.0, -0.52);
    vec2 tLeft = vec2(-0.56, 0.44);
    vec2 tRight = vec2(0.56, 0.44);
    float e1 = el_sdSegment(p, tApex, tLeft);
    float e2 = el_sdSegment(p, tLeft, tRight);
    float e3 = el_sdSegment(p, tRight, tApex);
    float earthBar = el_sdSegment(p, vec2(-0.68, -0.14), vec2(0.68, -0.14));
    float heartDot = length(p - vec2(0.0, 0.11)) - 0.065;
    dSigil = min(min(min(e1, e2), e3), min(earthBar, heartDot));

    // Mirrored carved tectonic brackets flanking the triangle
    vec2 q = vec2(abs(p.x), abs(p.y));
    float bVert = el_sdSegment(q, vec2(0.96, 0.0), vec2(0.96, 0.46));
    float bHook = el_sdSegment(q, vec2(0.74, 0.46), vec2(0.96, 0.46));
    dCircuit = min(dCircuit, min(bVert, bHook));
  } else {
    // Faceted crystal geode lozenge + mineral heart + twin chevrons
    float outerLozenge = abs(el_sdDiamond(p, vec2(0.62, 0.54)));
    float innerHeart = el_sdDiamond(p, vec2(0.23, 0.21));
    float crystalAxis = el_sdSegment(p, vec2(-0.98, 0.0), vec2(0.98, 0.0));
    dSigil = min(min(outerLozenge, innerHeart), crystalAxis);

    vec2 q = vec2(abs(p.x), abs(p.y));
    float chev = el_sdSegment(q, vec2(0.84, 0.44), vec2(1.16, 0.0));
    dCircuit = min(dCircuit, chev);
  }

  dSigil = min(dSigil, min(seamDiamond, seamCore));
  return vec2(dSigil, dCircuit);
}

void main() {
  float angle = vUv.x * el_TWO_PI;
  vec2 ringDir = vec2(cos(angle), sin(angle));

  // 32 sacred Earth-sigil cells tiled seamlessly around r = 3.43 (4 per 45-deg keystone sector)
  float cellCount = 32.0;
  float cellPos = vUv.x * cellCount;
  float cellId = floor(cellPos);
  float localX = (fract(cellPos) * 2.0 - 1.0) * 3.8;
  float localY = vUv.y * 2.0 - 1.0;

  // Seamless 3D micro-chiseled granite grain perturbation
  float rockGrain = snoise3(vec3(ringDir * 24.0, vUv.y * 7.5));
  vec2 p = vec2(localX, localY) + vec2(rockGrain * 0.011, rockGrain * 0.008);

  vec2 field = el_earthSigilField(p, cellId);
  float dSigil = field.x;
  float dCircuit = field.y;
  float dAll = min(dSigil, dCircuit);

  // Crisp glowing inlay strokes + soft recessed halo bleed
  float sigilStroke = 1.0 - smoothstep(0.032, 0.072, dSigil);
  float circuitStroke = 1.0 - smoothstep(0.024, 0.058, dCircuit);
  float grooveHalo = (1.0 - smoothstep(0.03, 0.22, dAll)) * 0.42;

  // Deep recessed shadow trough flanking the glowing inlays for carved depth
  float carvedRecess = 1.0 - smoothstep(0.05, 0.28, dAll);

  // Slow rhythmic geological resonance & counter-travelling ley waves
  float geoBreath = 0.68 + 0.32 * sin(uTime * 0.68);
  float goldWave = 0.5 + 0.5 * cos(angle * 2.0 - uTime * 0.52);
  float emeraldWave = 0.5 + 0.5 * cos(angle * 4.0 + uTime * 0.34 + sin(uTime * 0.25));
  float surgeWave = 0.5 + 0.5 * cos(angle * 3.0 - uTime * 2.35);

  // Localized pointer proximity awakening along the pedestal perimeter
  float ptrDist = length(vLocalPos.xz - uLocalPointer.xz);
  float ptrWake = (1.0 - smoothstep(0.35, 2.35, ptrDist)) * uPointerStrength;

  float harmonic = geoBreath * (0.72 + 0.28 * emeraldWave)
                 + uSurge * (0.55 + 0.45 * surgeWave)
                 + ptrWake * 0.65;

  // Rich emerald-jade to molten antique-gold mineral palette
  vec3 darkBasalt = vec3(0.035, 0.042, 0.038);
  vec3 deepEmerald = vec3(0.08, 0.78, 0.46);
  vec3 brightEmerald = vec3(0.24, 1.38, 0.82);
  vec3 moltenGold = vec3(1.62, 1.12, 0.32);
  vec3 whiteGoldCore = vec3(2.05, 1.72, 0.92);

  float goldMix = clamp(
    0.22 + 0.48 * goldWave + 0.26 * sigilStroke + uSurge * 0.32 + ptrWake * 0.28,
    0.0,
    1.0
  );

  vec3 circuitColor = mix(deepEmerald, moltenGold, goldMix * 0.65);
  vec3 sigilColor = mix(brightEmerald, moltenGold, goldMix);
  sigilColor = mix(sigilColor, whiteGoldCore, smoothstep(0.65, 1.0, sigilStroke) * (0.28 + 0.42 * uSurge));

  float energyScale = clamp(0.42 + 0.58 * uIntensity, 0.25, 1.45) * harmonic;
  vec3 emissive = (circuitColor * circuitStroke * 0.92 + sigilColor * sigilStroke * 1.25 + mix(deepEmerald, moltenGold, goldWave * 0.5) * grooveHalo) * energyScale;

  // Blend recessed dark stone bed with crisp glowing inlays
  vec3 finalColor = mix(darkBasalt * (0.65 + 0.35 * (1.0 - carvedRecess)), emissive, clamp(sigilStroke + circuitStroke + grooveHalo * 0.7, 0.0, 1.0));

  // Smooth edge tuck under the 3D chamfered basalt walls
  float radialMask = smoothstep(0.0, 0.07, vUv.y) * (1.0 - smoothstep(0.93, 1.0, vUv.y));
  float alpha = clamp((0.68 * carvedRecess + 0.96 * max(sigilStroke, circuitStroke) + 0.35 * grooveHalo) * radialMask, 0.0, 1.0);

  gl_FragColor = vec4(finalColor, alpha);
}
`;

const LEY_AURA_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const LEY_AURA_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uIntensity;
uniform float uSurge;

varying vec2 vUv;

const float el_AURA_TWO_PI = 6.28318530718;

void main() {
  float angle = vUv.x * el_AURA_TWO_PI;
  vec2 ringDir = vec2(cos(angle), sin(angle));

  // Seamless rising emerald-gold mineral vapor wisps above the carved groove
  float wispA = 0.5 + 0.5 * snoise3(vec3(ringDir * 4.5, vUv.y * 2.2 - uTime * 0.32));
  float wispB = 0.5 + 0.5 * snoise3(vec3(ringDir * 9.0 + vec2(3.1, 1.7), vUv.y * 3.4 - uTime * 0.48));
  float wisps = mix(wispA, wispB, 0.42);

  float bottomFade = smoothstep(0.0, 0.16, vUv.y);
  float topFade = 1.0 - smoothstep(0.22, 1.0, vUv.y);
  float verticalMask = bottomFade * topFade;

  float geoBreath = 0.65 + 0.35 * sin(uTime * 0.68);
  float wave = 0.5 + 0.5 * cos(angle * 2.0 - uTime * 0.52);

  vec3 emerald = vec3(0.18, 0.92, 0.58);
  vec3 gold = vec3(1.0, 0.76, 0.28);
  vec3 col = mix(emerald, gold, wave * 0.55 + uSurge * 0.25);

  float scale = clamp(0.45 + 0.55 * uIntensity, 0.25, 1.35) * geoBreath * (1.0 + uSurge * 0.55);
  float alpha = clamp(0.11 * verticalMask * (0.45 + 0.55 * wisps) * scale, 0.0, 0.18);

  gl_FragColor = vec4(col, alpha);
}
`;

const SUNBEAM_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uSeed;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormalWorld;
varying vec3 vAxisWorld;

void main() {
  vUv = uv;

  // Delicate canopy breeze sway near the lower half of the light shaft
  float swayAmt = (1.0 - uv.y) * 0.065;
  vec3 pos = position;
  pos.x += sin(uTime * 0.26 + uSeed * 6.28318 + uv.y * 1.4) * swayAmt;
  pos.z += cos(uTime * 0.21 + uSeed * 4.71238 + uv.y * 1.1) * swayAmt * 0.7;

  vec4 worldPosition = modelMatrix * vec4(pos, 1.0);
  vWorldPos = worldPosition.xyz;
  vNormalWorld = normalize((modelMatrix * vec4(normal, 0.0)).xyz);
  vAxisWorld = normalize((modelMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);

  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const SUNBEAM_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uBaseOpacity;
uniform float uSeed;
uniform vec3 uPointerWorld;
uniform float uPointerStrength;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormalWorld;
varying vec3 vAxisWorld;

const float el_BEAM_TWO_PI = 6.28318530718;

void main() {
  vec3 N = normalize(vNormalWorld);
  vec3 toCam = cameraPosition - vWorldPos;
  vec3 V = toCam / max(length(toCam), 0.0001);

  // Inverse-Fresnel volumetric edge softening: silky center, zero silhouette rim
  float ndv = max(dot(N, V), 0.0);
  float edgeSoft = smoothstep(0.05, 0.94, ndv);
  float coreFalloff = pow(max(edgeSoft, 0.0001), 2.15);

  // Axial fade prevents a hollow-tube look if the user orbits straight down the beam
  float axisDot = abs(dot(V, normalize(vAxisWorld)));
  float axialFade = 1.0 - smoothstep(0.80, 0.96, axisDot);

  // Smooth longitudinal fade at both canopy entry and rock-terrace dissipation
  float bottomFade = smoothstep(0.0, 0.30, vUv.y);
  float topFade = 1.0 - smoothstep(0.68, 1.0, vUv.y);
  float heightFade = bottomFade * topFade * (0.78 + 0.32 * vUv.y);

  // Seamless 360-degree dappled forest-canopy sub-rays
  float theta = vUv.x * el_BEAM_TWO_PI;
  vec2 cylDir = vec2(cos(theta), sin(theta));
  float streakA = 0.5 + 0.5 * snoise3(vec3(cylDir * 1.45 + vec2(uSeed * 3.7, uSeed * 1.9), vUv.y * 0.45 - uTime * 0.028));
  float streakB = 0.5 + 0.5 * snoise3(vec3(cylDir * 2.95 - vec2(uSeed * 2.3, uSeed * 4.1), vUv.y * 0.78 - uTime * 0.046));
  float canopyDapple = 0.56 + 0.44 * mix(streakA, streakB, 0.45);

  // Slow drifting suspended forest dust-mote shimmer in world space
  vec3 driftA = vec3(uTime * 0.026, -uTime * 0.068, uTime * 0.021);
  vec3 driftB = vec3(-uTime * 0.019, -uTime * 0.042, -uTime * 0.027);
  float dustCloud = 0.84 + 0.28 * snoise3(vWorldPos * 1.25 + driftA);

  float moteA = clamp(snoise3(vWorldPos * 5.1 + driftA * 1.65 + vec3(uSeed * 9.7)) * 0.5 + 0.5, 0.0, 1.0);
  float moteB = clamp(snoise3(vWorldPos * 9.4 + driftB * 2.25 - vec3(uSeed * 6.3)) * 0.5 + 0.5, 0.0, 1.0);
  float dustShimmer = pow(max(moteA, 0.0001), 7.0) * 0.55 + pow(max(moteB, 0.0001), 11.0) * 0.80;

  // Subtle interactive golden dust wake when pointer passes through the sunbeam
  float ptrDist = length(vWorldPos - uPointerWorld);
  float ptrShimmer = (1.0 - smoothstep(0.4, 2.2, ptrDist)) * uPointerStrength * 0.22;

  // Warm sunlit amber-gold transitioning to soft emerald forest bounce near moss
  vec3 warmAmber = vec3(1.0, 0.83, 0.50);
  vec3 ivoryCrown = vec3(1.0, 0.94, 0.76);
  vec3 emeraldBounce = vec3(0.42, 0.94, 0.66);

  vec3 beamColor = mix(warmAmber, ivoryCrown, smoothstep(0.45, 0.95, vUv.y) * 0.52);
  float lowerFactor = 1.0 - smoothstep(0.06, 0.56, vUv.y);
  beamColor = mix(beamColor, emeraldBounce, lowerFactor * (0.20 + 0.14 * uSurge));
  beamColor += vec3(1.0, 0.93, 0.72) * (dustShimmer * 0.48 + ptrShimmer);

  // Strict tasteful atmospheric opacity budget (0.07..0.14 peak range)
  float intensityScale = clamp(0.45 + 0.55 * uIntensity, 0.28, 1.25);
  float surgeScale = 1.0 + uSurge * 0.24;
  float rawAlpha = uBaseOpacity * coreFalloff * axialFade * heightFade * canopyDapple * dustCloud * intensityScale * surgeScale;
  float alpha = clamp(rawAlpha * (1.0 + dustShimmer * 0.32 + ptrShimmer), 0.0, 0.14);

  gl_FragColor = vec4(beamColor, alpha);
}
`;

// ---------------------------------------------------------------------------
// Sub-Module Factory
// ---------------------------------------------------------------------------

export function createEarthLighting(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'earth-lighting';

  const geometriesToDispose: THREE.BufferGeometry[] = [];
  const materialsToDispose: THREE.Material[] = [];

  // -------------------------------------------------------------------------
  // 1. Carved Stone Ley-Line Pedestal Ring (r = 3.45, y = 0.35)
  // -------------------------------------------------------------------------
  const bezelGeo = buildLeyChannelBezelGeometry(96);
  geometriesToDispose.push(bezelGeo);

  const bezelMat = new THREE.MeshStandardMaterial({
    color: 0x35312d,
    map: ctx.textures.rockAlbedo,
    bumpMap: ctx.textures.rockBump,
    bumpScale: 0.025,
    roughnessMap: ctx.textures.rockRoughness,
    normalMap: ctx.textures.runeNormal,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughness: 0.82,
    metalness: 0.12,
  });
  materialsToDispose.push(bezelMat);

  const bezelMesh = new THREE.Mesh(bezelGeo, bezelMat);
  bezelMesh.name = 'earth-ley-channel-bezel';
  bezelMesh.castShadow = false;
  bezelMesh.receiveShadow = true;
  bezelMesh.renderOrder = 0;
  group.add(bezelMesh);

  // 8 Sculpted basalt cornerstones + glowing inset emerald-gold diamond nodes
  const KEYSTONE_COUNT = 8;
  const keystoneGeo = buildKeystoneGeometry();
  geometriesToDispose.push(keystoneGeo);

  const keystoneInstanced = new THREE.InstancedMesh(
    keystoneGeo,
    bezelMat,
    KEYSTONE_COUNT
  );
  keystoneInstanced.name = 'earth-ley-keystones';
  keystoneInstanced.castShadow = false;
  keystoneInstanced.receiveShadow = true;
  keystoneInstanced.renderOrder = 0;

  const nodeGeo = new THREE.OctahedronGeometry(0.044, 0);
  nodeGeo.scale(1.35, 0.38, 0.9);
  geometriesToDispose.push(nodeGeo);

  const nodeMat = new THREE.MeshStandardMaterial({
    color: 0x164a36,
    emissive: new THREE.Color(0x30eb94),
    emissiveIntensity: 1.45,
    roughness: 0.22,
    metalness: 0.32,
  });
  materialsToDispose.push(nodeMat);

  const nodeInstanced = new THREE.InstancedMesh(
    nodeGeo,
    nodeMat,
    KEYSTONE_COUNT
  );
  nodeInstanced.name = 'earth-ley-nodes';
  nodeInstanced.castShadow = false;
  nodeInstanced.receiveShadow = false;
  nodeInstanced.renderOrder = 2;

  const setupObj = new THREE.Object3D();
  for (let i = 0; i < KEYSTONE_COUNT; i++) {
    const angle = (i / KEYSTONE_COUNT) * TWO_PI;
    const x = Math.cos(angle) * 3.422;
    const z = Math.sin(angle) * 3.422;

    setupObj.position.set(x, 0.363, z);
    setupObj.rotation.set(0, -angle, 0);
    setupObj.scale.set(1, 1, 1);
    setupObj.updateMatrix();
    keystoneInstanced.setMatrixAt(i, setupObj.matrix);

    setupObj.position.set(x, 0.388, z);
    setupObj.updateMatrix();
    nodeInstanced.setMatrixAt(i, setupObj.matrix);
  }
  keystoneInstanced.instanceMatrix.needsUpdate = true;
  nodeInstanced.instanceMatrix.needsUpdate = true;
  group.add(keystoneInstanced);
  group.add(nodeInstanced);

  // Recessed glowing ancient geometric earth-sigil inlay ring (r ~ 3.422, y = 0.351)
  const sigilGeo = buildSigilAnnulusGeometry(3.35, 3.494, 0.351, 192, 4);
  geometriesToDispose.push(sigilGeo);

  const sigilUniforms = {
    uTime: { value: 0 },
    uIntensity: { value: 1 },
    uSurge: { value: 0 },
    uLocalPointer: { value: new THREE.Vector3(0, -10, 0) },
    uPointerStrength: { value: 0 },
  };

  const sigilMat = new THREE.ShaderMaterial({
    vertexShader: LEY_SIGIL_VERTEX_SHADER,
    fragmentShader: LEY_SIGIL_FRAGMENT_SHADER,
    uniforms: sigilUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.FrontSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  materialsToDispose.push(sigilMat);

  const sigilMesh = new THREE.Mesh(sigilGeo, sigilMat);
  sigilMesh.name = 'earth-ley-sigil-inlay';
  sigilMesh.castShadow = false;
  sigilMesh.receiveShadow = false;
  sigilMesh.renderOrder = 6;
  group.add(sigilMesh);

  // Whisper-soft rising emerald-gold mineral aura hovering above the carved groove
  const auraGeo = new THREE.CylinderGeometry(3.445, 3.422, 0.21, 96, 1, true);
  geometriesToDispose.push(auraGeo);

  const auraUniforms = {
    uTime: { value: 0 },
    uIntensity: { value: 1 },
    uSurge: { value: 0 },
  };

  const auraMat = new THREE.ShaderMaterial({
    vertexShader: LEY_AURA_VERTEX_SHADER,
    fragmentShader: LEY_AURA_FRAGMENT_SHADER,
    uniforms: auraUniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  materialsToDispose.push(auraMat);

  const auraMesh = new THREE.Mesh(auraGeo, auraMat);
  auraMesh.name = 'earth-ley-resonance-aura';
  auraMesh.position.y = 0.456;
  auraMesh.castShadow = false;
  auraMesh.receiveShadow = false;
  auraMesh.renderOrder = 8;
  group.add(auraMesh);

  // -------------------------------------------------------------------------
  // 2. Angled Warm Sunbeam / Forest Light Shafts (y = 0.8..6.2)
  // -------------------------------------------------------------------------
  interface SunbeamEntry {
    readonly mesh: THREE.Mesh;
    readonly highTierOnly: boolean;
    readonly uniforms: {
      uTime: { value: number };
      uIntensity: { value: number };
      uSurge: { value: number };
      uBaseOpacity: { value: number };
      uSeed: { value: number };
      uPointerWorld: { value: THREE.Vector3 };
      uPointerStrength: { value: number };
    };
  }

  const sunbeams: SunbeamEntry[] = [];
  const topVec = new THREE.Vector3();
  const botVec = new THREE.Vector3();
  const dirVec = new THREE.Vector3();
  const midVec = new THREE.Vector3();

  for (let i = 0; i < SUNBEAM_SPECS.length; i++) {
    const spec = SUNBEAM_SPECS[i];
    topVec.set(spec.top[0], spec.top[1], spec.top[2]);
    botVec.set(spec.bottom[0], spec.bottom[1], spec.bottom[2]);
    dirVec.subVectors(topVec, botVec);
    const length = dirVec.length();
    dirVec.normalize();
    midVec.addVectors(topVec, botVec).multiplyScalar(0.5);

    const shaftGeo = new THREE.CylinderGeometry(
      spec.topRadius,
      spec.bottomRadius,
      length,
      32,
      16,
      true
    );
    geometriesToDispose.push(shaftGeo);

    const uniforms = {
      uTime: { value: 0 },
      uIntensity: { value: 1 },
      uSurge: { value: 0 },
      uBaseOpacity: { value: spec.baseOpacity },
      uSeed: { value: spec.seed },
      uPointerWorld: { value: new THREE.Vector3(0, -10, 0) },
      uPointerStrength: { value: 0 },
    };

    const shaftMat = new THREE.ShaderMaterial({
      vertexShader: SUNBEAM_VERTEX_SHADER,
      fragmentShader: SUNBEAM_FRAGMENT_SHADER,
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
    });
    materialsToDispose.push(shaftMat);

    const shaftMesh = new THREE.Mesh(shaftGeo, shaftMat);
    shaftMesh.name = `earth-sunbeam-${i}`;
    shaftMesh.position.copy(midVec);
    shaftMesh.quaternion.setFromUnitVectors(UP_AXIS, dirVec);
    shaftMesh.castShadow = false;
    shaftMesh.receiveShadow = false;
    shaftMesh.renderOrder = 15;
    group.add(shaftMesh);

    sunbeams.push({
      mesh: shaftMesh,
      highTierOnly: spec.highTierOnly,
      uniforms,
    });
  }

  // -------------------------------------------------------------------------
  // 3. Tectonic & Crystal Lighting Rig (STRICT: ALL castShadow = false)
  // -------------------------------------------------------------------------
  const emeraldHeartLight = new THREE.PointLight(0x24e58a, 7.5, 14, 1.9);
  emeraldHeartLight.name = 'earth-emerald-heart-light';
  emeraldHeartLight.position.set(0, 2.5, 0);
  emeraldHeartLight.castShadow = false;
  group.add(emeraldHeartLight);

  const sunlitAmberLight = new THREE.PointLight(0xffd07b, 6.5, 15, 1.9);
  sunlitAmberLight.name = 'earth-sunlit-amber-light';
  sunlitAmberLight.position.set(1.8, 4.4, 1.5);
  sunlitAmberLight.castShadow = false;
  group.add(sunlitAmberLight);

  const tectonicCleftLight = new THREE.PointLight(0xffaa33, 4.5, 9, 1.9);
  tectonicCleftLight.name = 'earth-tectonic-cleft-light';
  tectonicCleftLight.position.set(0, 3.6, 0);
  tectonicCleftLight.castShadow = false;
  group.add(tectonicCleftLight);

  // -------------------------------------------------------------------------
  // Pre-allocated Scratch State (Zero Per-Frame Allocations)
  // -------------------------------------------------------------------------
  const localPointer = new THREE.Vector3();
  const emeraldBaseColor = new THREE.Color(0x24e58a);
  const emeraldSurgeColor = new THREE.Color(0x4bf5a8);
  const cleftBaseColor = new THREE.Color(0xffaa33);
  const cleftSurgeColor = new THREE.Color(0xffd466);
  const nodeBaseEmissive = new THREE.Color(0x2be890);
  const nodeSurgeEmissive = new THREE.Color(0xffc952);

  let currentQuality: QualityTier = ctx.quality;
  let disposed = false;

  function applyQuality(quality: QualityTier): void {
    currentQuality = quality;
    const showSecondary = quality !== 'balanced';
    for (let i = 0; i < sunbeams.length; i++) {
      if (sunbeams[i].highTierOnly) {
        sunbeams[i].mesh.visible = showSecondary;
      }
    }
    auraMesh.visible = quality !== 'balanced';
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

    const t = state.time;
    const intensity = state.intensity;
    const surge = state.surge;

    // Local pointer coordinates without per-frame allocations
    const pointerActive =
      state.pointer.active && state.pointer.strength > 0.001;
    const pointerStrength = pointerActive ? state.pointer.strength : 0;
    if (pointerActive) {
      localPointer.copy(state.pointer.worldPos).sub(ELEMENT_ANCHORS.earth);
    } else {
      localPointer.set(0, -10, 0);
    }

    // Update ley-line sigil inlay uniforms
    sigilUniforms.uTime.value = t;
    sigilUniforms.uIntensity.value = intensity;
    sigilUniforms.uSurge.value = surge;
    sigilUniforms.uLocalPointer.value.copy(localPointer);
    sigilUniforms.uPointerStrength.value = pointerStrength;

    // Update rising ley-line aura uniforms
    auraUniforms.uTime.value = t;
    auraUniforms.uIntensity.value = intensity;
    auraUniforms.uSurge.value = surge;

    // Breathing keystone diamond nodes synchronized with geological pulse
    const geoBreath = 0.72 + 0.28 * Math.sin(t * 0.68);
    nodeMat.emissive.copy(nodeBaseEmissive).lerp(nodeSurgeEmissive, surge * 0.65);
    nodeMat.emissiveIntensity =
      (1.25 + 0.55 * geoBreath + surge * 1.15) * (0.45 + 0.55 * intensity);

    // Update volumetric sunbeam shafts
    for (let i = 0; i < sunbeams.length; i++) {
      const entry = sunbeams[i];
      if (!entry.mesh.visible) {
        continue;
      }
      entry.uniforms.uTime.value = t;
      entry.uniforms.uIntensity.value = intensity;
      entry.uniforms.uSurge.value = surge;
      entry.uniforms.uPointerWorld.value.copy(state.pointer.worldPos);
      entry.uniforms.uPointerStrength.value = pointerStrength;
    }

    // Pointer proximity boost for core crystal resonance
    let pointerProx = 0;
    if (pointerActive) {
      const distSq =
        localPointer.x * localPointer.x + localPointer.z * localPointer.z;
      if (distSq < 16.0) {
        pointerProx = (1.0 - Math.sqrt(distSq) * 0.25) * pointerStrength;
      }
    }

    // 1. Emerald crystal heart PointLight at (0, 2.5, 0)
    const emeraldPulse =
      1.0 + 0.13 * Math.sin(t * 1.12) + 0.05 * Math.sin(t * 2.55 + 0.7);
    const intensityScale = 0.35 + 0.65 * intensity;
    emeraldHeartLight.intensity =
      7.5 *
      emeraldPulse *
      intensityScale *
      (1.0 + surge * 0.52 + pointerProx * 0.25);
    emeraldHeartLight.position.set(
      Math.sin(t * 0.55) * 0.04,
      2.5 + Math.sin(t * 0.88) * 0.07,
      Math.cos(t * 0.48) * 0.04
    );
    emeraldHeartLight.color
      .copy(emeraldBaseColor)
      .lerp(emeraldSurgeColor, surge * 0.45);

    // 2. Warm golden sunlit amber accent PointLight at (1.8, 4.4, 1.5)
    const canopyDapple =
      1.0 + 0.07 * Math.sin(t * 0.52) + 0.04 * Math.cos(t * 1.28 + 0.9);
    sunlitAmberLight.intensity =
      6.5 * canopyDapple * (0.45 + 0.55 * intensity) * (1.0 + surge * 0.28);
    sunlitAmberLight.position.set(
      1.8 + Math.sin(t * 0.34) * 0.1,
      4.4 + Math.cos(t * 0.41) * 0.06,
      1.5 + Math.cos(t * 0.29) * 0.08
    );

    // 3. Deep tectonic gold cleft glow PointLight at (0, 3.6, 0) pulsing smoothly with surge
    const cleftHeartbeat =
      1.0 + 0.16 * Math.sin(t * 0.85 + 1.1) + 0.07 * Math.sin(t * 2.15);
    const surgePulse = surge * (0.95 + 0.32 * Math.sin(t * 4.1));
    tectonicCleftLight.intensity =
      4.5 * cleftHeartbeat * intensityScale * (1.0 + surgePulse + pointerProx * 0.28);
    tectonicCleftLight.position.set(
      Math.cos(t * 0.72) * 0.03,
      3.6 + Math.sin(t * 0.92 + 0.4) * 0.08 + surge * 0.12,
      Math.sin(t * 0.64) * 0.03
    );
    tectonicCleftLight.color
      .copy(cleftBaseColor)
      .lerp(cleftSurgeColor, Math.min(1, surge * 0.75));
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;

    keystoneInstanced.dispose();
    nodeInstanced.dispose();
    for (let i = 0; i < geometriesToDispose.length; i++) {
      geometriesToDispose[i].dispose();
    }
    for (let i = 0; i < materialsToDispose.length; i++) {
      materialsToDispose[i].dispose();
    }
    group.clear();
  }

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
