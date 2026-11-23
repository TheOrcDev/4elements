import * as THREE from 'three';
import {
  CONFLUENCE_ANCHOR,
  ELEMENT_ANCHORS,
  ELEMENT_COLORS,
  SANCTUM_RADIUS,
} from '../core/constants';
import type {
  ElementContext,
  ElementId,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../core/types';
import { GLSL_NOISE_COMMON } from '../shaders/noise.glsl';

const SKY_RADIUS = 140.0;
const MOON_DIR = new THREE.Vector3(12, 24, 14).normalize();
const FOG_HEX = '#070b16';
const FOG_DENSITY = 0.0115;

const STAR_COUNTS: Record<QualityTier, number> = {
  balanced: 1500,
  high: 2600,
  ultra: 3800,
};

const MAX_STARS = STAR_COUNTS.ultra;

const BILLOW_COUNTS: Record<QualityTier, number> = {
  balanced: 24,
  high: 36,
  ultra: 48,
};

const MAX_BILLOWS = BILLOW_COUNTS.ultra;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Flat circular top deck strictly at y = 0.0 with uniform world-space planar UVs
 * (so shared repeating textures tile crisply without mutating ctx.textures.*.repeat)
 * and subtle architectural flagstone radial tonal modulation via vertex colors.
 */
function createObsidianDeckGeometry(
  radius: number,
  radialSegs: number,
  ringSegs: number,
): THREE.BufferGeometry {
  const uvScale = 0.18;
  const vertCount = (ringSegs + 1) * (radialSegs + 1);
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);
  const indices: number[] = [];

  let vi = 0;
  for (let ir = 0; ir <= ringSegs; ir++) {
    const tR = ir / ringSegs;
    const r = radius * tR;

    for (let ia = 0; ia <= radialSegs; ia++) {
      const theta = (ia / radialSegs) * Math.PI * 2.0;
      const x = Math.cos(theta) * r;
      const z = Math.sin(theta) * r;

      positions[vi * 3] = x;
      positions[vi * 3 + 1] = 0.0;
      positions[vi * 3 + 2] = z;

      normals[vi * 3] = 0.0;
      normals[vi * 3 + 1] = 1.0;
      normals[vi * 3 + 2] = 0.0;

      uvs[vi * 2] = x * uvScale;
      uvs[vi * 2 + 1] = z * uvScale;

      // Subtle concentric stone masonry tone variation + crisp outer framing vignette
      const band = Math.sin(r * 1.18) * 0.035 + Math.cos(theta * 16.0) * 0.02 * tR;
      const edgeDarken = 1.0 - THREE.MathUtils.smoothstep(r, radius * 0.86, radius) * 0.16;
      const centerLift = 1.0 + (1.0 - THREE.MathUtils.smoothstep(r, 0.0, 4.5)) * 0.08;
      const shade = THREE.MathUtils.clamp((0.92 + band) * edgeDarken * centerLift, 0.72, 1.06);

      colors[vi * 3] = shade * 0.96;
      colors[vi * 3 + 1] = shade * 0.99;
      colors[vi * 3 + 2] = shade * 1.04;
      vi++;
    }
  }

  const stride = radialSegs + 1;
  for (let ir = 0; ir < ringSegs; ir++) {
    for (let ia = 0; ia < radialSegs; ia++) {
      const a = ir * stride + ia;
      const b = (ir + 1) * stride + ia;
      const c = (ir + 1) * stride + (ia + 1);
      const d = ir * stride + (ia + 1);
      // Upward (+Y) front-face winding on XZ plane
      indices.push(a, d, b, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

/**
 * Stepped tapered monumental basalt underside descending from y = -0.01 down to y = -3.8.
 * Profile ordered from keel apex upward to rim so LatheGeometry normals face outward/downward.
 */
function createSanctumUndersideGeometry(radius: number): THREE.BufferGeometry {
  const s = radius / 16.0;
  const profile: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -3.8),
    new THREE.Vector2(1.15 * s, -3.76),
    new THREE.Vector2(3.4 * s, -3.52),
    new THREE.Vector2(5.9 * s, -3.16),
    new THREE.Vector2(6.5 * s, -3.02),
    new THREE.Vector2(8.6 * s, -2.58),
    new THREE.Vector2(10.6 * s, -2.28),
    new THREE.Vector2(11.75 * s, -1.96),
    new THREE.Vector2(12.2 * s, -1.62),
    new THREE.Vector2(13.85 * s, -1.44),
    new THREE.Vector2(14.55 * s, -1.24),
    new THREE.Vector2(14.72 * s, -0.82),
    new THREE.Vector2(15.22 * s, -0.68),
    new THREE.Vector2(15.32 * s, -0.44),
    new THREE.Vector2(15.86 * s, -0.42),
    new THREE.Vector2(16.02 * s, -0.32),
    new THREE.Vector2(16.02 * s, -0.04),
    new THREE.Vector2(15.98 * s, -0.008),
  ];

  const geo = new THREE.LatheGeometry(profile, 72);
  // Rescale UVs cleanly so tileable rock textures wrap naturally without stretching
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * 14.0, uv.getY(i) * 3.5);
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Low-profile beveled bronze ring resting cleanly above y = 0 with outward/upward normals.
 */
function createBeveledRingGeometry(
  innerR: number,
  outerR: number,
  baseY: number,
  topY: number,
  segments = 96,
): THREE.BufferGeometry {
  const bevel = Math.min((outerR - innerR) * 0.22, (topY - baseY) * 0.8);
  const profile: THREE.Vector2[] = [
    new THREE.Vector2(outerR, baseY),
    new THREE.Vector2(outerR, topY - bevel * 0.45),
    new THREE.Vector2(outerR - bevel, topY),
    new THREE.Vector2(innerR + bevel, topY),
    new THREE.Vector2(innerR, topY - bevel * 0.45),
    new THREE.Vector2(innerR, baseY),
  ];
  const geo = new THREE.LatheGeometry(profile, segments);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * 16.0, uv.getY(i) * 1.0);
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Solid watertight curved balustrade curb segment with chamfered top and closed end caps.
 */
function createClosedArcCurbGeometry(
  innerR: number,
  outerR: number,
  height: number,
  arcAngle: number,
  segments = 14,
): THREE.BufferGeometry {
  const bevel = Math.min(0.04, (outerR - innerR) * 0.2);
  // 2D cross section in (r, y) ordered counterclockwise when looking along +phi
  const cross: Array<[number, number]> = [
    [innerR, 0.0],
    [outerR, 0.0],
    [outerR, height - bevel],
    [outerR - bevel, height],
    [innerR + bevel, height],
    [innerR, height - bevel],
  ];
  const cn = cross.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pushQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    u0: number,
    u1: number,
    v0: number,
    v1: number,
  ) => {
    const base = positions.length / 3;
    positions.push(...p0, ...p1, ...p2, ...p3);
    uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  const toPos = (r: number, y: number, ang: number): [number, number, number] => [
    Math.cos(ang) * r,
    y,
    Math.sin(ang) * r,
  ];

  // Swept outer/top/inner/bottom faces
  for (let s = 0; s < segments; s++) {
    const a0 = -arcAngle * 0.5 + (s / segments) * arcAngle;
    const a1 = -arcAngle * 0.5 + ((s + 1) / segments) * arcAngle;
    const u0 = (s / segments) * 2.0;
    const u1 = ((s + 1) / segments) * 2.0;

    for (let c = 0; c < cn; c++) {
      const cNext = (c + 1) % cn;
      const [rA, yA] = cross[c];
      const [rB, yB] = cross[cNext];
      // Outward winding: verify at a=0 (+X, +Z along increasing ang):
      // Edge outer vertical: rA=outer,yA=0 -> rB=outer,yB=h.
      // p0=(outer,0,a0), p1=(outer,0,a1), p2=(outer,h,a1), p3=(outer,h,a0)
      // (p1-p0) = (0,0,+dz), (p2-p0) = (0,+h,+dz) -> cross = (-h*dz, 0, 0) inward!
      // So reverse to (p0, p3, p2, p1) -> (+h*dz, 0, 0) OUTWARD!
      const p0 = toPos(rA, yA, a0);
      const p1 = toPos(rA, yA, a1);
      const p2 = toPos(rB, yB, a1);
      const p3 = toPos(rB, yB, a0);
      pushQuad(p0, p3, p2, p1, u0, u1, c / cn, (c + 1) / cn);
    }
  }

  // Closed end caps at start (-arcAngle/2) and end (+arcAngle/2)
  const addCap = (ang: number, flip: boolean) => {
    const base = positions.length / 3;
    for (let c = 0; c < cn; c++) {
      const [r, y] = cross[c];
      positions.push(...toPos(r, y, ang));
      uvs.push((r - innerR) * 2.0, y * 2.0);
    }
    for (let c = 1; c < cn - 1; c++) {
      if (flip) {
        indices.push(base, base + c + 1, base + c);
      } else {
        indices.push(base, base + c, base + c + 1);
      }
    }
  };

  addCap(-arcAngle * 0.5, false);
  addCap(arcAngle * 0.5, true);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Tapered sculpted underside buttress corbel geometry (oriented radially along +X).
 */
function createButtressCorbelGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(7.0, -2.85);
  shape.lineTo(15.65, -0.34);
  shape.lineTo(15.65, -0.06);
  shape.lineTo(7.4, -2.05);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.42,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.04,
    bevelSegments: 1,
  });
  geo.translate(0, 0, -0.21);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Swirling annular cloud-sea ring geometry with polar/world UVs.
 */
function createAbyssalRingGeometry(
  innerR: number,
  outerR: number,
  radialSegs: number,
  ringSegs: number,
): THREE.BufferGeometry {
  const vertCount = (ringSegs + 1) * (radialSegs + 1);
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  let vi = 0;
  for (let ir = 0; ir <= ringSegs; ir++) {
    const tR = ir / ringSegs;
    const r = THREE.MathUtils.lerp(innerR, outerR, tR);
    for (let ia = 0; ia <= radialSegs; ia++) {
      const theta = (ia / radialSegs) * Math.PI * 2.0;
      positions[vi * 3] = Math.cos(theta) * r;
      positions[vi * 3 + 1] = 0.0;
      positions[vi * 3 + 2] = Math.sin(theta) * r;

      uvs[vi * 2] = tR;
      uvs[vi * 2 + 1] = ia / radialSegs;
      vi++;
    }
  }

  const stride = radialSegs + 1;
  for (let ir = 0; ir < ringSegs; ir++) {
    for (let ia = 0; ia < radialSegs; ia++) {
      const a = ir * stride + ia;
      const b = (ir + 1) * stride + ia;
      const c = (ir + 1) * stride + (ia + 1);
      const d = ir * stride + (ia + 1);
      indices.push(a, d, b, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Single merged GPU-billboarded cloud billow mesh around the floating Sanctum underside.
 * Zero CPU loop per frame; scales cleanly via setDrawRange().
 */
function createAbyssalBillowsGeometry(count: number): THREE.BufferGeometry {
  const rand = mulberry32(41729);
  const positions = new Float32Array(count * 4 * 3);
  const uvs = new Float32Array(count * 4 * 2);
  const corners = new Float32Array(count * 4 * 2);
  const orbitData = new Float32Array(count * 4 * 4); // radius, baseAngle, speed, baseY
  const puffData = new Float32Array(count * 4 * 4); // scaleX, scaleY, seed, opacity
  const indices = new Uint16Array(count * 6);

  const cornerOffsets: Array<[number, number]> = [
    [-0.5, -0.5],
    [0.5, -0.5],
    [0.5, 0.5],
    [-0.5, 0.5],
  ];

  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2.0 + (rand() - 0.5) * 0.35;
    const radius = 21.0 + rand() * 32.0;
    const speed = (0.008 + rand() * 0.014) * (i % 2 === 0 ? 1.0 : 0.72);
    const baseY = -3.35 + rand() * 1.65; // -3.35 .. -1.70
    const scaleX = 11.5 + rand() * 10.5;
    const scaleY = 3.8 + rand() * 3.4;
    const seed = rand() * 100.0;
    const opacity = 0.16 + rand() * 0.14;

    const vBase = i * 4;
    for (let k = 0; k < 4; k++) {
      const vi = vBase + k;
      const [cx, cy] = cornerOffsets[k];

      positions[vi * 3] = 0.0;
      positions[vi * 3 + 1] = 0.0;
      positions[vi * 3 + 2] = 0.0;

      uvs[vi * 2] = cx + 0.5;
      uvs[vi * 2 + 1] = cy + 0.5;

      corners[vi * 2] = cx;
      corners[vi * 2 + 1] = cy;

      orbitData[vi * 4] = radius;
      orbitData[vi * 4 + 1] = angle;
      orbitData[vi * 4 + 2] = speed;
      orbitData[vi * 4 + 3] = baseY;

      puffData[vi * 4] = scaleX;
      puffData[vi * 4 + 1] = scaleY;
      puffData[vi * 4 + 2] = seed;
      puffData[vi * 4 + 3] = opacity;
    }

    const idxBase = i * 6;
    indices[idxBase] = vBase;
    indices[idxBase + 1] = vBase + 1;
    indices[idxBase + 2] = vBase + 2;
    indices[idxBase + 3] = vBase;
    indices[idxBase + 4] = vBase + 2;
    indices[idxBase + 5] = vBase + 3;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aCorner', new THREE.BufferAttribute(corners, 2));
  geo.setAttribute('aOrbit', new THREE.BufferAttribute(orbitData, 4));
  geo.setAttribute('aPuff', new THREE.BufferAttribute(puffData, 4));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  // Large bounding sphere covering the full orbital ring so frustum culling never clips billows
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, -2.5, 0), 75.0);
  return geo;
}

/**
 * Merged GPU-billboarded halo sprites for the 16 perimeter lantern gems (1 draw call).
 */
function createLanternHaloGeometry(
  centers: Array<{ x: number; y: number; z: number; scale: number; phase: number }>,
): THREE.BufferGeometry {
  const count = centers.length;
  const positions = new Float32Array(count * 4 * 3);
  const uvs = new Float32Array(count * 4 * 2);
  const corners = new Float32Array(count * 4 * 2);
  const meta = new Float32Array(count * 4 * 2); // scale, phase
  const indices = new Uint16Array(count * 6);

  const offsets: Array<[number, number]> = [
    [-0.5, -0.5],
    [0.5, -0.5],
    [0.5, 0.5],
    [-0.5, 0.5],
  ];

  for (let i = 0; i < count; i++) {
    const c = centers[i];
    const vBase = i * 4;
    for (let k = 0; k < 4; k++) {
      const vi = vBase + k;
      const [ox, oy] = offsets[k];
      positions[vi * 3] = c.x;
      positions[vi * 3 + 1] = c.y;
      positions[vi * 3 + 2] = c.z;
      uvs[vi * 2] = ox + 0.5;
      uvs[vi * 2 + 1] = oy + 0.5;
      corners[vi * 2] = ox;
      corners[vi * 2 + 1] = oy;
      meta[vi * 2] = c.scale;
      meta[vi * 2 + 1] = c.phase;
    }
    const idx = i * 6;
    indices[idx] = vBase;
    indices[idx + 1] = vBase + 1;
    indices[idx + 2] = vBase + 2;
    indices[idx + 3] = vBase;
    indices[idx + 4] = vBase + 2;
    indices[idx + 5] = vBase + 3;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aCorner', new THREE.BufferAttribute(corners, 2));
  geo.setAttribute('aMeta', new THREE.BufferAttribute(meta, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.1, 0), 17.5);
  return geo;
}

/**
 * Crisp deterministic celestial starfield distributed across the sky sphere,
 * with realistic stellar spectral tints and a tilted Milky Way density band.
 */
function createStarfieldGeometry(maxCount: number): THREE.BufferGeometry {
  const rand = mulberry32(902107);
  const positions = new Float32Array(maxCount * 3);
  const sizes = new Float32Array(maxCount);
  const phases = new Float32Array(maxCount);
  const speeds = new Float32Array(maxCount);
  const colors = new Float32Array(maxCount * 3);

  const galacticNormal = new THREE.Vector3(-0.34, 0.72, 0.605).normalize();
  const dir = new THREE.Vector3();

  // Spectral palette in linear RGB
  const palette: Array<[number, number, number]> = [
    [0.64, 0.80, 1.0], // hot blue-white O/B
    [0.86, 0.92, 1.0], // crisp white-blue A
    [1.0, 0.96, 0.90], // pearl ivory F
    [1.0, 0.86, 0.68], // warm pale amber G/K
    [0.82, 0.76, 1.0], // faint celestial violet
  ];

  for (let i = 0; i < maxCount; i++) {
    let accepted = false;
    let attempts = 0;
    const isBandStar = i % 3 === 0;

    while (!accepted && attempts < 12) {
      attempts++;
      const u = rand() * 2.0 - 1.0;
      const phi = rand() * Math.PI * 2.0;
      const y = -0.14 + Math.pow(rand(), 0.78) * 1.14; // mostly above horizon, softly trailing just below
      const sinTheta = Math.sqrt(Math.max(0.0, 1.0 - y * y));
      dir.set(Math.cos(phi) * sinTheta, y, Math.sin(phi) * sinTheta);

      if (!isBandStar) {
        accepted = true;
      } else {
        const galDist = Math.abs(dir.dot(galacticNormal));
        if (galDist < 0.24 + Math.abs(u) * 0.14) {
          accepted = true;
        }
      }
    }

    const r = 126.0 + rand() * 10.0;
    positions[i * 3] = dir.x * r;
    positions[i * 3 + 1] = dir.y * r;
    positions[i * 3 + 2] = dir.z * r;

    // Power-law star magnitude distribution: mostly pinpoint dust, rare brilliant guide stars
    const mag = rand();
    let size = 1.3 + Math.pow(mag, 4.5) * 4.2;
    let lum = 0.28 + Math.pow(mag, 3.0) * 0.72;
    if (mag > 0.965) {
      size += 1.2;
      lum = 1.08 + rand() * 0.22; // gentle HDR sparkle for a few jewel guide stars
    }
    sizes[i] = size;
    phases[i] = rand() * Math.PI * 2.0;
    speeds[i] = 0.8 + rand() * 2.6;

    const tint = palette[Math.floor(rand() * palette.length)];
    colors[i * 3] = tint[0] * lum;
    colors[i * 3 + 1] = tint[1] * lum;
    colors[i * 3 + 2] = tint[2] * lum;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 140.0);
  return geo;
}

const SKY_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldDir;

void main() {
  vWorldDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uTime;
uniform float uSurge;
uniform vec3 uMoonDir;
uniform vec3 uFogColor;
uniform vec3 uZenithColor;
uniform vec3 uMidSkyColor;
uniform vec3 uHorizonColor;
uniform vec3 uDuskAccent;

varying vec3 vWorldDir;

${GLSL_NOISE_COMMON}

float sanctumHash31(vec3 p) {
  vec3 q = fract(p * vec3(443.8975, 397.2973, 491.1871));
  q += dot(q, q.yzx + 19.19);
  return fract((q.x + q.y) * q.z);
}

vec3 sanctumHash33(vec3 p) {
  vec3 q = fract(p * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yxx) * q.zyx);
}

mat2 sanctumRot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

void main() {
  vec3 dir = normalize(vWorldDir);
  float y = dir.y;

  // 1. Deep midnight-indigo zenith -> twilight sapphire -> luminous horizon glow
  float upperT = clamp(y, 0.0, 1.0);
  vec3 sky = mix(uHorizonColor, uMidSkyColor, smoothstep(0.0, 0.34, upperT));
  sky = mix(sky, uZenithColor, smoothstep(0.24, 0.92, upperT));

  // Subtle twilight dusk horizon band with warm-violet atmospheric scatter
  float horizonBand = exp(-abs(y - 0.035) * 10.5);
  float azimWave = 0.5 + 0.5 * sin(atan(dir.z, dir.x) * 2.0 - 0.65);
  sky += uDuskAccent * horizonBand * (0.38 + 0.36 * azimWave);

  // Soft atmospheric horizon mist transitioning seamlessly into FogExp2 below y = 0
  float belowT = 1.0 - smoothstep(-0.18, 0.06, y);
  vec3 abyssalVoid = uFogColor * vec3(0.45, 0.48, 0.62);
  vec3 lowerSky = mix(uFogColor, abyssalVoid, 1.0 - smoothstep(-0.58, -0.04, y));
  sky = mix(sky, lowerSky, belowT);

  // 2. Drifting cosmic nebula & tilted celestial Milky Way band
  vec3 galNormal = normalize(vec3(-0.34, 0.72, 0.605));
  float galPlane = 1.0 - smoothstep(0.0, 0.52, abs(dot(dir, galNormal)));
  float skyMask = smoothstep(-0.02, 0.22, y);

  vec3 drift = vec3(uTime * 0.0045, uTime * 0.0022, -uTime * 0.0038);
  vec3 nPos = dir * 2.4 + drift;
  float warp = fbm3(nPos * 1.15);
  float nebA = fbm3(nPos * 1.85 + vec3(warp * 1.2, -warp * 0.85, warp * 0.6));
  float nebB = ridgedFbm3(dir * 3.1 - drift * 1.3 + vec3(warp * 0.7));

  float nebMask = smoothstep(0.18, 0.78, nebA * 0.5 + 0.5) * galPlane * skyMask;
  float filament = pow(max(clamp(nebB, 0.0, 1.0), 0.0001), 2.4) * galPlane * skyMask;

  vec3 nebSapphire = vec3(0.018, 0.056, 0.165);
  vec3 nebAmethyst = vec3(0.072, 0.026, 0.145);
  vec3 nebCyan = vec3(0.016, 0.095, 0.142);

  vec3 nebColor = mix(nebSapphire, nebAmethyst, smoothstep(-0.25, 0.45, warp));
  nebColor = mix(nebColor, nebCyan, smoothstep(0.35, 0.85, filament));
  float surgeBoost = 1.0 + uSurge * 0.48;
  sky += nebColor * (nebMask * 0.72 + filament * 0.48) * surgeBoost;

  // 3. Distant atmospheric horizon cloud strata for epic floating-sanctuary scale
  vec2 hUv = dir.xz / (abs(y) + 0.24);
  hUv = sanctumRot2(uTime * 0.0035) * hUv;
  float mistFbm = fbm2(hUv * 0.55 + vec2(uTime * 0.008, -uTime * 0.004));
  float mistDy = (y - 0.015) * 9.0;
  float mistBand = exp(-(mistDy * mistDy));
  vec3 mistGlow = mix(uFogColor * 1.4, uHorizonColor * 0.85, smoothstep(-0.3, 0.6, mistFbm));
  sky = mix(sky, mistGlow, mistBand * (0.28 + 0.26 * clamp(mistFbm * 0.5 + 0.5, 0.0, 1.0)));

  // 4. Celestial Moon & Rayleigh/Mie twilight aureole aligned with primary DirectionalLight
  float moonDot = max(dot(dir, normalize(uMoonDir)), 0.0);
  float moonHaloWide = pow(max(moonDot, 0.0001), 12.0) * 0.12;
  float moonHaloMid = pow(max(moonDot, 0.0001), 96.0) * 0.34;
  float moonDisc = smoothstep(0.9989, 0.9995, moonDot);
  vec3 moonColor = vec3(0.68, 0.82, 1.0);
  sky += moonColor * (moonHaloWide + moonHaloMid) * (0.9 + 0.2 * uSurge);
  sky += vec3(1.12, 1.22, 1.38) * moonDisc;

  // 5. Fine procedural background star-dust micro-shimmer complementing the crisp Points starfield
  vec3 starGrid = dir * 165.0;
  vec3 cell = floor(starGrid);
  vec3 f = fract(starGrid);
  float starSeed = sanctumHash31(cell);
  if (starSeed > 0.955) {
    vec3 jitter = vec3(0.28) + 0.44 * sanctumHash33(cell);
    float dist = length(f - jitter);
    float pinpoint = 1.0 - smoothstep(0.0, 0.18, dist);
    pinpoint = pinpoint * pinpoint;
    float twinkle = 0.65 + 0.35 * sin(uTime * (1.8 + fract(starSeed * 71.3) * 3.0) + starSeed * 62.8);
    float microStar = smoothstep(0.955, 0.998, starSeed) * pinpoint * twinkle * skyMask;
    sky += vec3(0.58, 0.72, 0.96) * microStar * 0.55;
  }

  gl_FragColor = vec4(sky, 1.0);
}
`;

const STARFIELD_VERTEX_SHADER = /* glsl */ `
attribute float aSize;
attribute float aPhase;
attribute float aSpeed;
attribute vec3 aColor;

uniform float uTime;
uniform float uPixelRatio;
uniform float uSurge;

varying vec3 vColor;
varying float vTwinkle;

void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  float tw = 0.68 + 0.32 * sin(uTime * aSpeed + aPhase);
  vTwinkle = tw * (1.0 + uSurge * 0.25);
  vColor = aColor;

  float ptSize = aSize * uPixelRatio * (0.85 + 0.25 * tw);
  gl_PointSize = clamp(ptSize, 1.1, 7.0);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const STARFIELD_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

varying vec3 vColor;
varying float vTwinkle;

void main() {
  vec2 p = gl_PointCoord - vec2(0.5, 0.5);
  float d = length(p) * 2.0;
  if (d > 1.0) discard;

  // Tight luminous star core with soft airy halo
  float core = exp(-d * d * 7.5);
  float halo = pow(max(1.0 - d, 0.0001), 2.6) * 0.35;
  float alpha = clamp(core + halo, 0.0, 1.0);

  gl_FragColor = vec4(vColor * vTwinkle * (core * 1.25 + halo), alpha);
}
`;

const ABYSSAL_RING_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uLayerPhase;

varying vec3 vWorldPos;
varying float vRadius;

void main() {
  vec3 pos = position;
  float r = length(pos.xz);
  float ang = atan(pos.z, pos.x);
  // Gentle abyssal cloud swell staying safely inside y = -3.6..-1.6
  float wave = sin(r * 0.14 - uTime * 0.24 + uLayerPhase) * 0.18
             + cos(ang * 3.0 + uTime * 0.16 + uLayerPhase * 1.7) * 0.12;
  pos.y += wave;

  vec4 worldPos = modelMatrix * vec4(pos, 1.0);
  vWorldPos = worldPos.xyz;
  vRadius = r;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const ABYSSAL_RING_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uTime;
uniform float uSurge;
uniform float uLayerPhase;
uniform float uOpacity;
uniform vec3 uDeepColor;
uniform vec3 uLitColor;
uniform vec3 uMoonDir;

varying vec3 vWorldPos;
varying float vRadius;

${GLSL_NOISE_COMMON}

mat2 sanctumCloudRot(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

void main() {
  // Smooth annular fade across r = 13..60 (peak density in r = 20..52)
  float innerFade = smoothstep(13.5, 21.5, vRadius);
  float outerFade = 1.0 - smoothstep(42.0, 60.0, vRadius);
  float radialMask = innerFade * outerFade;
  if (radialMask <= 0.001) discard;

  // Slow orbital spiral swirl beneath the floating Sanctum
  float swirlAngle = uTime * (0.018 + uLayerPhase * 0.004) + (18.0 / max(vRadius, 10.0)) * 0.45;
  vec2 p = sanctumCloudRot(swirlAngle) * (vWorldPos.xz * 0.052);

  float warp = fbm2(p * 1.1 + vec2(uTime * 0.02, -uTime * 0.015) + vec2(uLayerPhase));
  float n1 = fbm2(p * 1.55 + vec2(warp * 1.15, -warp * 0.85));
  float n2 = fbm2(p * 3.1 - vec2(uTime * 0.025, uTime * 0.018) + vec2(uLayerPhase * 2.1));

  float density = clamp((n1 * 0.65 + n2 * 0.35) * 0.5 + 0.5, 0.0, 1.0);
  float clouds = smoothstep(0.28, 0.82, density);

  // Subtle moonlight highlight on cloud crests
  vec2 moonXZ = normalize(uMoonDir.xz);
  float moonBias = dot(normalize(vWorldPos.xz + vec2(0.0001)), moonXZ) * 0.5 + 0.5;
  vec3 col = mix(uDeepColor, uLitColor, clouds * (0.45 + 0.45 * moonBias));

  // Whisper-subtle ambient bounce from the 4 realms on the inner cloud rim
  float innerGlowMask = (1.0 - smoothstep(18.0, 34.0, vRadius)) * clouds;
  vec2 dirXZ = normalize(vWorldPos.xz + vec2(0.0001));
  float wFire = max(dot(dirXZ, normalize(vec2(-6.5, -3.5))), 0.0);
  float wWater = max(dot(dirXZ, normalize(vec2(6.5, -3.5))), 0.0);
  float wEarth = max(dot(dirXZ, normalize(vec2(-6.5, 4.5))), 0.0);
  float wAir = max(dot(dirXZ, normalize(vec2(6.5, 4.5))), 0.0);

  vec3 realmBounce = vec3(0.32, 0.11, 0.03) * (wFire * wFire * wFire)
                   + vec3(0.02, 0.22, 0.32) * (wWater * wWater * wWater)
                   + vec3(0.05, 0.22, 0.13) * (wEarth * wEarth * wEarth)
                   + vec3(0.16, 0.22, 0.30) * (wAir * wAir * wAir);
  col += realmBounce * innerGlowMask * (0.24 + 0.20 * uSurge);

  float alpha = clouds * radialMask * uOpacity;
  gl_FragColor = vec4(col, alpha);
}
`;

const ABYSSAL_BILLOW_VERTEX_SHADER = /* glsl */ `
attribute vec2 aCorner;
attribute vec4 aOrbit;
attribute vec4 aPuff;

uniform float uTime;

varying vec2 vUv;
varying float vSeed;
varying float vOpacity;
varying vec3 vWorldCenter;

void main() {
  float radius = aOrbit.x;
  float angle = aOrbit.y + uTime * aOrbit.z;
  float baseY = aOrbit.w + sin(uTime * 0.28 + aPuff.z) * 0.22;

  vec3 center = vec3(cos(angle) * radius, baseY, sin(angle) * radius);

  // Camera-aligned billboard basis from viewMatrix
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

  vec3 worldPos = center
                + camRight * (aCorner.x * aPuff.x)
                + camUp * (aCorner.y * aPuff.y);

  vUv = uv;
  vSeed = aPuff.z;
  vOpacity = aPuff.w;
  vWorldCenter = center;

  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const ABYSSAL_BILLOW_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform sampler2D uCloudMap;
uniform float uTime;
uniform float uSurge;
uniform vec3 uDeepColor;
uniform vec3 uLitColor;

varying vec2 vUv;
varying float vSeed;
varying float vOpacity;
varying vec3 vWorldCenter;

${GLSL_NOISE_COMMON}

void main() {
  vec4 tex = texture2D(uCloudMap, vUv);
  float mask = tex.a;

  // Organic FBM erosion so billows stay soft and never look like uniform cards
  float n = fbm2(vUv * 2.6 + vec2(vSeed, uTime * 0.035));
  float edgeFade = 1.0 - smoothstep(0.14, 0.52, length(vUv - vec2(0.5, 0.5)));
  float alpha = mask * edgeFade * smoothstep(-0.35, 0.55, n) * vOpacity;
  if (alpha < 0.004) discard;

  // Moonlit top crest -> deep abyssal twilight underside, modulated by cloud thickness RGB
  float topLight = smoothstep(0.18, 0.85, vUv.y) * (0.65 + 0.35 * tex.r);
  vec3 col = mix(uDeepColor, uLitColor, topLight * (0.65 + 0.2 * uSurge));

  // Subtle distance fog softening
  float rDist = length(vWorldCenter.xz);
  float rimFade = 1.0 - smoothstep(42.0, 56.0, rDist);

  gl_FragColor = vec4(col, alpha * rimFade);
}
`;

const GROOVE_GLOW_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const GROOVE_GLOW_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uTime;
uniform float uSurge;
uniform float uIntensity;
uniform vec3 uColor;
uniform float uPhase;

varying vec2 vUv;

${GLSL_NOISE_COMMON}

void main() {
  // vUv.y = 1.0 at element end -> 0.0 at Confluence end; vUv.x is across groove width
  float across = 1.0 - smoothstep(0.08, 0.48, abs(vUv.x - 0.5));
  float endFade = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.86, 1.0, vUv.y));

  // Subtle flowing rune pulse gliding FROM element INTO central Confluence Nexus
  float speed = 0.55 + uSurge * 0.95;
  float flow = fract(vUv.y * 2.2 + uTime * speed + uPhase);
  float dFlow = (flow - 0.5) * 4.5;
  float pulse = exp(-(dFlow * dFlow));
  float grain = 0.72 + 0.28 * fbm2(vec2(vUv.x * 6.0, vUv.y * 10.0 + uTime * 0.4));

  float energy = (0.28 + 0.55 * pulse) * grain * (0.7 + 0.3 * uIntensity) * (1.0 + uSurge * 0.9);
  vec3 col = uColor * energy;
  float alpha = across * endFade * clamp(0.32 + 0.58 * pulse + uSurge * 0.22, 0.0, 0.92);

  gl_FragColor = vec4(col, alpha);
}
`;

const LANTERN_HALO_VERTEX_SHADER = /* glsl */ `
attribute vec2 aCorner;
attribute vec2 aMeta;

uniform float uTime;
uniform float uSurge;

varying vec2 vUv;
varying float vPulse;

void main() {
  float scale = aMeta.x;
  float phase = aMeta.y;
  float pulse = 0.86 + 0.14 * sin(uTime * 2.1 + phase) + uSurge * 0.22;

  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 worldPos = position
                + camRight * (aCorner.x * scale * pulse)
                + camUp * (aCorner.y * scale * pulse);

  vUv = uv;
  vPulse = pulse;
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const LANTERN_HALO_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform sampler2D uGlowMap;
uniform vec3 uColor;

varying vec2 vUv;
varying float vPulse;

void main() {
  vec4 g = texture2D(uGlowMap, vUv);
  float mask = g.a * g.r;
  float radial = 1.0 - smoothstep(0.0, 0.5, length(vUv - vec2(0.5, 0.5)));
  float alpha = mask * radial * 0.72;
  if (alpha < 0.005) discard;

  gl_FragColor = vec4(uColor * vPulse * 1.15, alpha);
}
`;

export function createSanctumWorld(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'sanctum-world';

  const disposableGeometries: THREE.BufferGeometry[] = [];
  const disposableMaterials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(geo: T): T => {
    disposableGeometries.push(geo);
    return geo;
  };
  const trackMat = <T extends THREE.Material>(mat: T): T => {
    disposableMaterials.push(mat);
    return mat;
  };

  // =========================================================================
  // 1. MASTER GLOBAL LIGHTING RIG & ATMOSPHERIC FOG (STRICT SHADOW BUDGET)
  // =========================================================================
  const sanctumFog = new THREE.FogExp2(FOG_HEX, FOG_DENSITY);
  ctx.scene.fog = sanctumFog;

  const moonLight = new THREE.DirectionalLight('#c7dcff', 1.35);
  moonLight.name = 'sanctum-moon-directional';
  moonLight.position.set(12, 24, 14);
  moonLight.castShadow = true;
  moonLight.shadow.mapSize.set(2048, 2048);
  moonLight.shadow.camera.left = -18;
  moonLight.shadow.camera.right = 18;
  moonLight.shadow.camera.top = 18;
  moonLight.shadow.camera.bottom = -18;
  moonLight.shadow.camera.near = 2;
  moonLight.shadow.camera.far = 65;
  moonLight.shadow.bias = -0.0005;
  moonLight.shadow.normalBias = 0.02;
  moonLight.shadow.camera.updateProjectionMatrix();
  moonLight.target.position.set(0, 0, 0);
  group.add(moonLight);
  group.add(moonLight.target);

  const hemiLight = new THREE.HemisphereLight('#6f96d6', '#1c1522', 0.55);
  hemiLight.name = 'sanctum-hemisphere-fill';
  group.add(hemiLight);

  // =========================================================================
  // 2. SHARED ARCHITECTURAL MATERIALS (OBSIDIAN, BASALT, ANTIQUE BRONZE)
  // =========================================================================
  const obsidianDeckMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#3b455b'),
      map: ctx.textures.rockAlbedo,
      bumpMap: ctx.textures.rockBump,
      bumpScale: 0.032,
      normalMap: ctx.textures.runeNormal,
      normalScale: new THREE.Vector2(0.24, 0.24),
      roughness: 0.36,
      metalness: 0.22,
      vertexColors: true,
      envMapIntensity: 1.15,
    }),
  );

  const carvedBasaltMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#30394c'),
      map: ctx.textures.rockAlbedo,
      bumpMap: ctx.textures.rockBump,
      bumpScale: 0.055,
      roughnessMap: ctx.textures.rockRoughness,
      roughness: 0.56,
      metalness: 0.18,
      envMapIntensity: 0.95,
    }),
  );

  const pillarObsidianMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#384359'),
      map: ctx.textures.rockAlbedo,
      bumpMap: ctx.textures.rockBump,
      bumpScale: 0.04,
      normalMap: ctx.textures.runeNormal,
      normalScale: new THREE.Vector2(0.18, 0.18),
      roughness: 0.38,
      metalness: 0.24,
      envMapIntensity: 1.15,
    }),
  );

  const antiqueBronzeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#b58c52'),
      bumpMap: ctx.textures.rockBump,
      bumpScale: 0.012,
      roughness: 0.34,
      metalness: 0.86,
      envMapIntensity: 1.4,
    }),
  );

  const burnishedBronzeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#785b35'),
      bumpMap: ctx.textures.rockBump,
      bumpScale: 0.015,
      roughness: 0.42,
      metalness: 0.82,
      envMapIntensity: 1.15,
    }),
  );

  const troughStoneMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#090c14'),
      bumpMap: ctx.textures.rockBump,
      bumpScale: 0.025,
      roughness: 0.78,
      metalness: 0.12,
    }),
  );

  const lanternGemMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ffd380'),
      emissive: new THREE.Color('#ff8e2b'),
      emissiveIntensity: 1.55,
      roughness: 0.18,
      metalness: 0.1,
    }),
  );

  const keelGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#3b5f9e'),
      emissive: new THREE.Color('#4f7bd9'),
      emissiveIntensity: 0.75,
      roughness: 0.25,
      metalness: 0.4,
    }),
  );

  // =========================================================================
  // 3. MONUMENTAL FLOATING OBSIDIAN & ANTIQUE-BRONZE SANCTUM PLATFORM
  // =========================================================================
  const platformGroup = new THREE.Group();
  platformGroup.name = 'sanctum-platform';
  group.add(platformGroup);

  // 3a. Top obsidian deck strictly at y = 0.0 (r = 16.0)
  const deckGeo = trackGeo(createObsidianDeckGeometry(SANCTUM_RADIUS, 96, 20));
  const deckMesh = new THREE.Mesh(deckGeo, obsidianDeckMat);
  deckMesh.name = 'sanctum-obsidian-deck';
  deckMesh.receiveShadow = true;
  deckMesh.castShadow = false;
  platformGroup.add(deckMesh);

  // 3b. Stepped tapered monumental underside (y = -0.01 down to y = -3.8)
  const undersideGeo = trackGeo(createSanctumUndersideGeometry(SANCTUM_RADIUS));
  const undersideMesh = new THREE.Mesh(undersideGeo, carvedBasaltMat);
  undersideMesh.name = 'sanctum-stepped-underside';
  undersideMesh.receiveShadow = true;
  undersideMesh.castShadow = true;
  platformGroup.add(undersideMesh);

  // Outer frieze bronze band wrapping the rim + lower bronze soffit collar + keel glow ring
  const outerFriezeGeo = trackGeo(
    new THREE.CylinderGeometry(SANCTUM_RADIUS + 0.04, SANCTUM_RADIUS + 0.04, 0.15, 96, 1, true),
  );
  const outerFriezeMesh = new THREE.Mesh(outerFriezeGeo, burnishedBronzeMat);
  outerFriezeMesh.position.y = -0.18;
  platformGroup.add(outerFriezeMesh);

  const lowerSoffitRingGeo = trackGeo(
    new THREE.CylinderGeometry(14.66, 14.56, 0.14, 72, 1, true),
  );
  const lowerSoffitRingMesh = new THREE.Mesh(lowerSoffitRingGeo, burnishedBronzeMat);
  lowerSoffitRingMesh.position.y = -1.04;
  platformGroup.add(lowerSoffitRingMesh);

  const keelGlowGeo = trackGeo(new THREE.TorusGeometry(6.25, 0.075, 10, 64));
  keelGlowGeo.rotateX(Math.PI * 0.5);
  const keelGlowMesh = new THREE.Mesh(keelGlowGeo, keelGlowMat);
  keelGlowMesh.position.y = -3.14;
  platformGroup.add(keelGlowMesh);

  // 16 Structural basalt buttress corbels supporting the cantilevered rim
  const corbelGeo = trackGeo(createButtressCorbelGeometry());
  const corbelInst = new THREE.InstancedMesh(corbelGeo, carvedBasaltMat, 16);
  corbelInst.castShadow = true;
  corbelInst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 16; i++) {
    const angle = ((i + 0.5) * Math.PI * 2.0) / 16.0;
    dummy.position.set(0, 0, 0);
    dummy.rotation.set(0, -angle, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    corbelInst.setMatrixAt(i, dummy.matrix);
  }
  corbelInst.instanceMatrix.needsUpdate = true;
  platformGroup.add(corbelInst);

  // 3c. Concentric Inlaid Antique-Bronze Astronomical / Compass Rings
  // r = 2.8 (framing Confluence Dais cleanly at CONFLUENCE_ANCHOR), r = 9.8, r = 14.8, r = 15.8
  const ringSpecs: Array<{
    innerR: number;
    outerR: number;
    baseY: number;
    topY: number;
    cx: number;
    cz: number;
    mat: THREE.Material;
  }> = [
    // Inner Confluence astrolabe ring r = 2.8 + fine companion hairline
    {
      innerR: 2.71,
      outerR: 2.89,
      baseY: 0.001,
      topY: 0.015,
      cx: CONFLUENCE_ANCHOR.x,
      cz: CONFLUENCE_ANCHOR.z,
      mat: antiqueBronzeMat,
    },
    {
      innerR: 2.52,
      outerR: 2.57,
      baseY: 0.001,
      topY: 0.011,
      cx: CONFLUENCE_ANCHOR.x,
      cz: CONFLUENCE_ANCHOR.z,
      mat: burnishedBronzeMat,
    },
    // Mid-sanctum meridian ring r = 9.8 + flanking hairlines
    {
      innerR: 9.7,
      outerR: 9.9,
      baseY: 0.001,
      topY: 0.014,
      cx: 0,
      cz: 0,
      mat: antiqueBronzeMat,
    },
    {
      innerR: 9.52,
      outerR: 9.56,
      baseY: 0.001,
      topY: 0.01,
      cx: 0,
      cz: 0,
      mat: burnishedBronzeMat,
    },
    {
      innerR: 10.04,
      outerR: 10.08,
      baseY: 0.001,
      topY: 0.01,
      cx: 0,
      cz: 0,
      mat: burnishedBronzeMat,
    },
    // Inner perimeter observatory ring r = 14.8
    {
      innerR: 14.71,
      outerR: 14.89,
      baseY: 0.001,
      topY: 0.016,
      cx: 0,
      cz: 0,
      mat: antiqueBronzeMat,
    },
    // Outer chamfered bronze rim coping r = 15.8 (15.63 .. 16.01)
    {
      innerR: 15.63,
      outerR: 16.01,
      baseY: 0.001,
      topY: 0.044,
      cx: 0,
      cz: 0,
      mat: antiqueBronzeMat,
    },
  ];

  // Add subtle inlaid bronze threshold rings (r = 3.92) framing each of the 4 Element Pedestals (r <= 3.7)
  const elementIds: ElementId[] = ['fire', 'water', 'earth', 'air'];
  for (let i = 0; i < elementIds.length; i++) {
    const anchor = ELEMENT_ANCHORS[elementIds[i]];
    ringSpecs.push({
      innerR: 3.86,
      outerR: 3.98,
      baseY: 0.001,
      topY: 0.013,
      cx: anchor.x,
      cz: anchor.z,
      mat: burnishedBronzeMat,
    });
  }

  for (let i = 0; i < ringSpecs.length; i++) {
    const spec = ringSpecs[i];
    const rGeo = trackGeo(
      createBeveledRingGeometry(spec.innerR, spec.outerR, spec.baseY, spec.topY, 96),
    );
    const rMesh = new THREE.Mesh(rGeo, spec.mat);
    rMesh.position.set(spec.cx, 0, spec.cz);
    rMesh.receiveShadow = true;
    platformGroup.add(rMesh);
  }

  // Astronomical degree tick marks around r = 2.8, r = 9.8, and r = 14.8 + cardinal meridian pointers
  const tickBaseGeo = trackGeo(new THREE.BoxGeometry(1.0, 0.014, 1.0));
  const totalTicks = 24 + 48 + 64 + 8;
  const ticksInst = new THREE.InstancedMesh(tickBaseGeo, antiqueBronzeMat, totalTicks);
  ticksInst.receiveShadow = true;
  let ti = 0;

  // 24 ticks around Confluence ring r = 2.8
  for (let i = 0; i < 24; i++) {
    const ang = (i / 24) * Math.PI * 2.0;
    const major = i % 6 === 0;
    const len = major ? 0.34 : 0.18;
    const wid = major ? 0.055 : 0.032;
    const r = 2.8 + (major ? 0.12 : 0.08);
    dummy.position.set(
      CONFLUENCE_ANCHOR.x + Math.cos(ang) * r,
      0.008,
      CONFLUENCE_ANCHOR.z + Math.sin(ang) * r,
    );
    dummy.rotation.set(0, -ang, 0);
    dummy.scale.set(len, 1.0, wid);
    dummy.updateMatrix();
    ticksInst.setMatrixAt(ti++, dummy.matrix);
  }

  // 48 ticks around r = 9.8
  for (let i = 0; i < 48; i++) {
    const ang = (i / 48) * Math.PI * 2.0;
    const major = i % 4 === 0;
    const len = major ? 0.42 : 0.22;
    const wid = major ? 0.06 : 0.032;
    const r = 9.8;
    dummy.position.set(Math.cos(ang) * r, 0.007, Math.sin(ang) * r);
    dummy.rotation.set(0, -ang, 0);
    dummy.scale.set(len, 1.0, wid);
    dummy.updateMatrix();
    ticksInst.setMatrixAt(ti++, dummy.matrix);
  }

  // 64 ticks around r = 14.8
  for (let i = 0; i < 64; i++) {
    const ang = (i / 64) * Math.PI * 2.0;
    const major = i % 4 === 0;
    const len = major ? 0.52 : 0.25;
    const wid = major ? 0.068 : 0.036;
    const r = 14.8 - (major ? 0.16 : 0.08);
    dummy.position.set(Math.cos(ang) * r, 0.008, Math.sin(ang) * r);
    dummy.rotation.set(0, -ang, 0);
    dummy.scale.set(len, 1.0, wid);
    dummy.updateMatrix();
    ticksInst.setMatrixAt(ti++, dummy.matrix);
  }

  // 8 long cardinal & diagonal meridian inlay bars between r = 9.95 and r = 14.65 (avoiding anchors)
  const meridianAngles = [
    0.0,
    Math.PI * 0.5,
    Math.PI,
    Math.PI * 1.5,
    Math.PI * 0.25,
    Math.PI * 0.75,
    Math.PI * 1.25,
    Math.PI * 1.75,
  ];
  for (let i = 0; i < meridianAngles.length; i++) {
    const ang = meridianAngles[i];
    const isCardinal = i < 4;
    const rStart = isCardinal ? 9.95 : 11.95;
    const rEnd = 14.65;
    const rMid = (rStart + rEnd) * 0.5;
    dummy.position.set(Math.cos(ang) * rMid, 0.006, Math.sin(ang) * rMid);
    dummy.rotation.set(0, -ang, 0);
    dummy.scale.set(rEnd - rStart, 0.9, isCardinal ? 0.095 : 0.055);
    dummy.updateMatrix();
    ticksInst.setMatrixAt(ti++, dummy.matrix);
  }

  ticksInst.instanceMatrix.needsUpdate = true;
  platformGroup.add(ticksInst);

  // 3d. Subtle Recessed Stone Paving Grooves: ELEMENT_ANCHORS -> CONFLUENCE_ANCHOR (0, 0, 0.5)
  const grooveUniformsList: Array<{
    uTime: { value: number };
    uSurge: { value: number };
    uIntensity: { value: number };
  }> = [];

  const groovePalette: Record<ElementId, string> = {
    fire: ELEMENT_COLORS.fire.primary,
    water: ELEMENT_COLORS.water.primary,
    earth: ELEMENT_COLORS.earth.primary,
    air: ELEMENT_COLORS.air.primary,
  };

  const grooveTroughGeo = trackGeo(new THREE.PlaneGeometry(0.42, 1.0));
  grooveTroughGeo.rotateX(-Math.PI * 0.5);
  const grooveRailGeo = trackGeo(new THREE.BoxGeometry(0.055, 0.02, 1.0));
  const grooveGlowGeo = trackGeo(new THREE.PlaneGeometry(0.15, 1.0));
  grooveGlowGeo.rotateX(-Math.PI * 0.5);

  const dirVec = new THREE.Vector3();
  const startPt = new THREE.Vector3();
  const endPt = new THREE.Vector3();
  const midPt = new THREE.Vector3();

  for (let i = 0; i < elementIds.length; i++) {
    const id = elementIds[i];
    const anchor = ELEMENT_ANCHORS[id];
    dirVec.subVectors(CONFLUENCE_ANCHOR, anchor);
    const totalDist = dirVec.length();
    dirVec.normalize();

    // Span cleanly from beneath each element plinth rim into the Confluence dais rim
    const insetFromElement = 2.85;
    const insetFromConfluence = 2.15;
    const segLen = Math.max(0.5, totalDist - insetFromElement - insetFromConfluence);

    startPt.copy(anchor).addScaledVector(dirVec, insetFromElement);
    endPt.copy(CONFLUENCE_ANCHOR).addScaledVector(dirVec, -insetFromConfluence);
    midPt.addVectors(startPt, endPt).multiplyScalar(0.5);

    // Local +Z points toward Confluence Nexus when rotated by atan2(dx, dz)
    const yaw = Math.atan2(dirVec.x, dirVec.z);

    const channelGroup = new THREE.Group();
    channelGroup.position.set(midPt.x, 0, midPt.z);
    channelGroup.rotation.y = yaw;

    const trough = new THREE.Mesh(grooveTroughGeo, troughStoneMat);
    trough.position.y = 0.004;
    trough.scale.set(1, 1, segLen);
    trough.receiveShadow = true;
    channelGroup.add(trough);

    const leftRail = new THREE.Mesh(grooveRailGeo, burnishedBronzeMat);
    leftRail.position.set(-0.23, 0.01, 0);
    leftRail.scale.set(1, 1, segLen);
    leftRail.receiveShadow = true;
    channelGroup.add(leftRail);

    const rightRail = new THREE.Mesh(grooveRailGeo, burnishedBronzeMat);
    rightRail.position.set(0.23, 0.01, 0);
    rightRail.scale.set(1, 1, segLen);
    rightRail.receiveShadow = true;
    channelGroup.add(rightRail);

    const gUniforms = {
      uTime: { value: 0 },
      uSurge: { value: 0 },
      uIntensity: { value: 1 },
      uColor: { value: new THREE.Color(groovePalette[id]) },
      uPhase: { value: i * 0.25 },
    };
    grooveUniformsList.push(gUniforms);

    const glowMat = trackMat(
      new THREE.ShaderMaterial({
        vertexShader: GROOVE_GLOW_VERTEX_SHADER,
        fragmentShader: GROOVE_GLOW_FRAGMENT_SHADER,
        uniforms: gUniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );

    const glowStrip = new THREE.Mesh(grooveGlowGeo, glowMat);
    glowStrip.position.y = 0.008;
    glowStrip.scale.set(1, 1, segLen);
    glowStrip.renderOrder = 2;
    channelGroup.add(glowStrip);

    platformGroup.add(channelGroup);
  }

  // 3e. 16 Sculpted Perimeter Obsidian Monolith-Pillars / Balustrades (r = 15.3, h = 0.96..1.38m)
  // Staggered at (i + 0.5) * 2PI/16 so ALL camera presets pass between twin framing bollards!
  const PILLAR_COUNT = 16;
  const PILLAR_RADIUS = 15.3;

  const plinthGeo = trackGeo(new THREE.CylinderGeometry(0.28, 0.35, 0.16, 8));
  plinthGeo.translate(0, 0.08, 0);
  const shaftGeo = trackGeo(new THREE.CylinderGeometry(0.165, 0.235, 1.0, 8));
  shaftGeo.translate(0, 0.5, 0);
  const capitalGeo = trackGeo(new THREE.CylinderGeometry(0.245, 0.185, 0.12, 8));
  capitalGeo.translate(0, 0.06, 0);
  const prongGeo = trackGeo(new THREE.BoxGeometry(0.036, 0.22, 0.036));
  const gemGeo = trackGeo(new THREE.OctahedronGeometry(0.095, 0));

  const plinthInst = new THREE.InstancedMesh(plinthGeo, carvedBasaltMat, PILLAR_COUNT);
  const shaftInst = new THREE.InstancedMesh(shaftGeo, pillarObsidianMat, PILLAR_COUNT);
  const capitalInst = new THREE.InstancedMesh(capitalGeo, antiqueBronzeMat, PILLAR_COUNT);
  const prongInst = new THREE.InstancedMesh(prongGeo, antiqueBronzeMat, PILLAR_COUNT * 4);
  const gemInst = new THREE.InstancedMesh(gemGeo, lanternGemMat, PILLAR_COUNT);

  plinthInst.castShadow = true;
  plinthInst.receiveShadow = true;
  shaftInst.castShadow = true;
  shaftInst.receiveShadow = true;
  capitalInst.castShadow = true;
  capitalInst.receiveShadow = true;

  const lanternHalos: Array<{ x: number; y: number; z: number; scale: number; phase: number }> = [];
  let pi = 0;

  for (let i = 0; i < PILLAR_COUNT; i++) {
    const angle = ((i + 0.5) * Math.PI * 2.0) / PILLAR_COUNT;
    const x = Math.cos(angle) * PILLAR_RADIUS;
    const z = Math.sin(angle) * PILLAR_RADIUS;
    const isPrimary = i % 2 === 0;
    const shaftH = isPrimary ? 0.92 : 0.58; // total height ~1.36m (primary) / ~0.98m (secondary)
    const widthScale = isPrimary ? 1.0 : 0.86;

    // Stepped obsidian plinth
    dummy.position.set(x, 0, z);
    dummy.rotation.set(0, -angle + Math.PI / 8.0, 0);
    dummy.scale.set(widthScale, isPrimary ? 1.0 : 0.85, widthScale);
    dummy.updateMatrix();
    plinthInst.setMatrixAt(i, dummy.matrix);

    const plinthTop = isPrimary ? 0.16 : 0.136;

    // Tapered octagonal obsidian monolith shaft
    dummy.position.set(x, plinthTop, z);
    dummy.rotation.set(0, -angle + Math.PI / 8.0, 0);
    dummy.scale.set(widthScale, shaftH, widthScale);
    dummy.updateMatrix();
    shaftInst.setMatrixAt(i, dummy.matrix);

    const shaftTop = plinthTop + shaftH;

    // Flared antique-bronze capital collar
    dummy.position.set(x, shaftTop - 0.02, z);
    dummy.rotation.set(0, -angle + Math.PI / 8.0, 0);
    dummy.scale.set(widthScale, isPrimary ? 1.0 : 0.82, widthScale);
    dummy.updateMatrix();
    capitalInst.setMatrixAt(i, dummy.matrix);

    const capTop = shaftTop + (isPrimary ? 0.1 : 0.08);
    const gemY = capTop + (isPrimary ? 0.12 : 0.095);

    // Warm amber faceted lantern gem cradled atop each bollard
    dummy.position.set(x, gemY, z);
    dummy.rotation.set(0, angle, 0);
    const gScale = isPrimary ? 1.05 : 0.82;
    dummy.scale.set(gScale, gScale * 1.42, gScale);
    dummy.updateMatrix();
    gemInst.setMatrixAt(i, dummy.matrix);

    lanternHalos.push({
      x,
      y: gemY,
      z,
      scale: isPrimary ? 0.88 : 0.68,
      phase: i * 0.785,
    });

    // 4 slender bronze lantern cradle prongs around each gem
    const prongR = isPrimary ? 0.135 : 0.11;
    const prongH = isPrimary ? 1.0 : 0.78;
    for (let k = 0; k < 4; k++) {
      const pAng = angle + (k + 0.5) * (Math.PI * 0.5);
      const px = x + Math.cos(pAng) * prongR;
      const pz = z + Math.sin(pAng) * prongR;
      dummy.position.set(px, capTop + 0.1 * prongH, pz);
      dummy.rotation.set(0, -pAng, 0.18);
      dummy.scale.set(1, prongH, 1);
      dummy.updateMatrix();
      prongInst.setMatrixAt(pi++, dummy.matrix);
    }
  }

  plinthInst.instanceMatrix.needsUpdate = true;
  shaftInst.instanceMatrix.needsUpdate = true;
  capitalInst.instanceMatrix.needsUpdate = true;
  prongInst.instanceMatrix.needsUpdate = true;
  gemInst.instanceMatrix.needsUpdate = true;

  platformGroup.add(plinthInst, shaftInst, capitalInst, prongInst, gemInst);

  // Subtle GPU-billboarded amber halos around the 16 lantern gems (zero extra PointLights!)
  const lanternHaloUniforms = {
    uTime: { value: 0 },
    uSurge: { value: 0 },
    uGlowMap: { value: ctx.textures.softGlow },
    uColor: { value: new THREE.Color('#ffaa46') },
  };
  const lanternHaloGeo = trackGeo(createLanternHaloGeometry(lanternHalos));
  const lanternHaloMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: LANTERN_HALO_VERTEX_SHADER,
      fragmentShader: LANTERN_HALO_FRAGMENT_SHADER,
      uniforms: lanternHaloUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const lanternHaloMesh = new THREE.Mesh(lanternHaloGeo, lanternHaloMat);
  lanternHaloMesh.name = 'sanctum-lantern-halos';
  lanternHaloMesh.renderOrder = 14;
  platformGroup.add(lanternHaloMesh);

  // 12 Low carved obsidian balustrade curbs linking bollards (leaving 4 cardinal threshold vistas open)
  const curbArcSpan = (Math.PI * 2.0) / PILLAR_COUNT - 0.068;
  const curbGeo = trackGeo(createClosedArcCurbGeometry(15.16, 15.46, 0.24, curbArcSpan, 10));
  const curbRailGeo = trackGeo(
    createClosedArcCurbGeometry(15.22, 15.4, 0.032, curbArcSpan - 0.01, 10),
  );
  curbRailGeo.translate(0, 0.24, 0);

  const curbInst = new THREE.InstancedMesh(curbGeo, carvedBasaltMat, 12);
  const curbRailInst = new THREE.InstancedMesh(curbRailGeo, burnishedBronzeMat, 12);
  curbInst.castShadow = true;
  curbInst.receiveShadow = true;
  curbRailInst.receiveShadow = true;

  let ci = 0;
  for (let i = 0; i < PILLAR_COUNT; i++) {
    // Open grand cardinal gaps between bollards straddling 0, PI/2, PI, 3PI/2 (i = 3, 7, 11, 15)
    if (i % 4 === 3) continue;
    const midAngle = ((i + 1.0) * Math.PI * 2.0) / PILLAR_COUNT;
    dummy.position.set(0, 0, 0);
    dummy.rotation.set(0, -midAngle, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    curbInst.setMatrixAt(ci, dummy.matrix);
    curbRailInst.setMatrixAt(ci, dummy.matrix);
    ci++;
  }
  curbInst.instanceMatrix.needsUpdate = true;
  curbRailInst.instanceMatrix.needsUpdate = true;
  platformGroup.add(curbInst, curbRailInst);

  // =========================================================================
  // 4. DEEP TWILIGHT CELESTIAL SKY DOME & CRISP GPU STARFIELD (r = 140)
  // =========================================================================
  const skyUniforms = {
    uTime: { value: 0 },
    uSurge: { value: 0 },
    uMoonDir: { value: MOON_DIR.clone() },
    uFogColor: { value: new THREE.Color(FOG_HEX) },
    uZenithColor: { value: new THREE.Color('#04081a') },
    uMidSkyColor: { value: new THREE.Color('#0d1a3d') },
    uHorizonColor: { value: new THREE.Color('#253e73') },
    uDuskAccent: { value: new THREE.Color('#3b2c63') },
  };

  const skyGeo = trackGeo(new THREE.SphereGeometry(SKY_RADIUS, 64, 40));
  const skyMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      uniforms: skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    }),
  );
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.name = 'sanctum-celestial-sky-dome';
  skyDome.frustumCulled = false;
  skyDome.renderOrder = -10;
  group.add(skyDome);

  const starUniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: Math.min(ctx.renderer.getPixelRatio(), 2.0) },
    uSurge: { value: 0 },
  };
  const starGeo = trackGeo(createStarfieldGeometry(MAX_STARS));
  starGeo.setDrawRange(0, STAR_COUNTS[ctx.quality]);
  const starMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: STARFIELD_VERTEX_SHADER,
      fragmentShader: STARFIELD_FRAGMENT_SHADER,
      uniforms: starUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    }),
  );
  const starfield = new THREE.Points(starGeo, starMat);
  starfield.name = 'sanctum-starfield';
  starfield.frustumCulled = false;
  starfield.renderOrder = -9;
  group.add(starfield);

  // =========================================================================
  // 5. DRIFTING ABYSSAL MIST LAYER BELOW PLATFORM (y = -3.5..-1.5, r = 20..55)
  // =========================================================================
  const mistGroup = new THREE.Group();
  mistGroup.name = 'sanctum-abyssal-mist';
  group.add(mistGroup);

  const upperRingUniforms = {
    uTime: { value: 0 },
    uSurge: { value: 0 },
    uLayerPhase: { value: 0.0 },
    uOpacity: { value: 0.42 },
    uDeepColor: { value: new THREE.Color('#090f22') },
    uLitColor: { value: new THREE.Color('#273d6b') },
    uMoonDir: { value: MOON_DIR.clone() },
  };
  const lowerRingUniforms = {
    uTime: { value: 0 },
    uSurge: { value: 0 },
    uLayerPhase: { value: 3.14 },
    uOpacity: { value: 0.36 },
    uDeepColor: { value: new THREE.Color('#060a18') },
    uLitColor: { value: new THREE.Color('#1d2e54') },
    uMoonDir: { value: MOON_DIR.clone() },
  };

  const abyssalRingGeo = trackGeo(createAbyssalRingGeometry(12.5, 62.0, 96, 20));

  const upperRingMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: ABYSSAL_RING_VERTEX_SHADER,
      fragmentShader: ABYSSAL_RING_FRAGMENT_SHADER,
      uniforms: upperRingUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const upperMistRing = new THREE.Mesh(abyssalRingGeo, upperRingMat);
  upperMistRing.position.y = -2.15;
  upperMistRing.renderOrder = -4;
  mistGroup.add(upperMistRing);

  const lowerRingMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: ABYSSAL_RING_VERTEX_SHADER,
      fragmentShader: ABYSSAL_RING_FRAGMENT_SHADER,
      uniforms: lowerRingUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const lowerMistRing = new THREE.Mesh(abyssalRingGeo, lowerRingMat);
  lowerMistRing.position.y = -3.25;
  lowerMistRing.renderOrder = -5;
  mistGroup.add(lowerMistRing);

  // Volumetric drifting twilight cloud billows beneath & surrounding the floating temple
  const billowUniforms = {
    uCloudMap: { value: ctx.textures.cloudPuff },
    uTime: { value: 0 },
    uSurge: { value: 0 },
    uDeepColor: { value: new THREE.Color('#0c1329') },
    uLitColor: { value: new THREE.Color('#2b4273') },
  };
  const billowGeo = trackGeo(createAbyssalBillowsGeometry(MAX_BILLOWS));
  billowGeo.setDrawRange(0, BILLOW_COUNTS[ctx.quality] * 6);
  const billowMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: ABYSSAL_BILLOW_VERTEX_SHADER,
      fragmentShader: ABYSSAL_BILLOW_FRAGMENT_SHADER,
      uniforms: billowUniforms,
      transparent: true,
      depthWrite: false,
    }),
  );
  const billowMesh = new THREE.Mesh(billowGeo, billowMat);
  billowMesh.name = 'sanctum-abyssal-billows';
  billowMesh.renderOrder = -3;
  mistGroup.add(billowMesh);

  // =========================================================================
  // 6. LIFECYCLE: UPDATE (ZERO ALLOCATIONS), SET QUALITY, DISPOSE
  // =========================================================================
  let currentQuality: QualityTier = ctx.quality;

  const setQuality = (quality: QualityTier): void => {
    currentQuality = quality;
    starGeo.setDrawRange(0, STAR_COUNTS[quality]);
    billowGeo.setDrawRange(0, BILLOW_COUNTS[quality] * 6);
    starUniforms.uPixelRatio.value = Math.min(ctx.renderer.getPixelRatio(), 2.0);
  };

  const update = (state: ElementUpdateState): void => {
    const t = state.time;
    const surge = state.surge;
    const intensity = state.intensity;

    if (state.quality !== currentQuality) {
      setQuality(state.quality);
    }

    // Sky dome & crisp starfield
    skyUniforms.uTime.value = t;
    skyUniforms.uSurge.value = surge;

    starUniforms.uTime.value = t;
    starUniforms.uSurge.value = surge;
    starfield.rotation.y = t * 0.0022;

    // Abyssal cloud sea & billows
    upperRingUniforms.uTime.value = t;
    upperRingUniforms.uSurge.value = surge;
    lowerRingUniforms.uTime.value = t;
    lowerRingUniforms.uSurge.value = surge;
    billowUniforms.uTime.value = t;
    billowUniforms.uSurge.value = surge;

    // Subtle groove conduits glow toward Confluence
    for (let i = 0; i < grooveUniformsList.length; i++) {
      const gu = grooveUniformsList[i];
      gu.uTime.value = t;
      gu.uSurge.value = surge;
      gu.uIntensity.value = intensity;
    }

    // Perimeter amber lantern gems & halos subtle breathing
    const lanternBreath = 1.48 + 0.14 * Math.sin(t * 2.0) + surge * 0.45;
    lanternGemMat.emissiveIntensity = lanternBreath;
    lanternHaloUniforms.uTime.value = t;
    lanternHaloUniforms.uSurge.value = surge;

    // Under-keel ley-line crystal ring breath
    keelGlowMat.emissiveIntensity = 0.65 + 0.18 * Math.sin(t * 1.15) + surge * 0.55;

    // Subtle moonlight atmospheric lift during Elemental Surge
    moonLight.intensity = 1.35 * (1.0 + surge * 0.12);
    hemiLight.intensity = 0.55 * (1.0 + surge * 0.1);
  };

  const dispose = (): void => {
    if (ctx.scene.fog === sanctumFog) {
      ctx.scene.fog = null;
    }

    if (moonLight.shadow.map) {
      moonLight.shadow.map.dispose();
    }
    moonLight.dispose();
    hemiLight.dispose();

    for (let i = 0; i < disposableGeometries.length; i++) {
      disposableGeometries[i].dispose();
    }
    for (let i = 0; i < disposableMaterials.length; i++) {
      disposableMaterials[i].dispose();
    }

    disposableGeometries.length = 0;
    disposableMaterials.length = 0;
  };

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
