/**
 * Shared GLSL ES 1.00 Noise & Physics Shader Library
 *
 * Compatible with Three.js ShaderMaterial (WebGL1 & WebGL2).
 * - Strictly GLSL ES 1.00 (no `#version`, no implicit int-to-float casts,
 *   no reserved identifiers, fixed-bound loops only).
 * - Every chunk carries unique internal helper names and preprocessor include
 *   guards so callers may prepend `GLSL_NOISE_COMMON` OR any combination of
 *   individual chunks without missing helpers or redefinition errors.
 */

const SIMPLEX_2D_SRC = /* glsl */ `
#ifndef FE_GLSL_SIMPLEX_2D
#define FE_GLSL_SIMPLEX_2D

vec3 sn2Mod289(vec3 x) {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}

vec2 sn2Mod289(vec2 x) {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}

vec3 sn2Permute(vec3 x) {
  return sn2Mod289(((x * 34.0) + 10.0) * x);
}

// Ashima 2D Simplex Noise, normalized to approximately [-1.0, 1.0].
float snoise2(vec2 v) {
  const vec4 C = vec4(
    0.211324865405187,
    0.366025403784439,
    -0.577350269189626,
    0.024390243902439
  );

  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);

  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;

  i = sn2Mod289(i);
  vec3 p = sn2Permute(
    sn2Permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0)
  );

  vec3 m = max(
    0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)),
    0.0
  );
  m = m * m;
  m = m * m;

  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;

  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);

  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

#endif
`;

const SIMPLEX_3D_SRC = /* glsl */ `
#ifndef FE_GLSL_SIMPLEX_3D
#define FE_GLSL_SIMPLEX_3D

vec3 sn3Mod289(vec3 x) {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}

vec4 sn3Mod289(vec4 x) {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}

vec4 sn3Permute(vec4 x) {
  return sn3Mod289(((x * 34.0) + 10.0) * x);
}

vec4 sn3TaylorInvSqrt(vec4 r) {
  return 1.79284291400159 - 0.85373472095314 * r;
}

// Ashima 3D Simplex Noise (C2-smooth 0.5 falloff), normalized to [-1.0, 1.0].
float snoise3(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);

  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);

  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;

  i = sn3Mod289(i);
  vec4 p = sn3Permute(
    sn3Permute(
      sn3Permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) +
      i.y + vec4(0.0, i1.y, i2.y, 1.0)
    ) +
    i.x + vec4(0.0, i1.x, i2.x, 1.0)
  );

  float nInv7 = 0.142857142857;
  vec3 ns = nInv7 * D.wyz - D.xzx;

  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);

  vec4 gx = floor(j * ns.z);
  vec4 gy = floor(j - 7.0 * gx);

  vec4 vx = gx * ns.x + ns.yyyy;
  vec4 vy = gy * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(vx) - abs(vy);

  vec4 b0 = vec4(vx.xy, vy.xy);
  vec4 b1 = vec4(vx.zw, vy.zw);

  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));

  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);

  vec4 norm = sn3TaylorInvSqrt(
    vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3))
  );
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;

  vec4 m = max(
    0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)),
    0.0
  );
  m = m * m;
  return 105.0 * dot(
    m * m,
    vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3))
  );
}

#endif
`;

const FBM_SRC = /* glsl */ `
#ifndef FE_GLSL_FBM
#define FE_GLSL_FBM

// 5-octave 2D Fractal Brownian Motion with inter-octave rotation, range [-1.0, 1.0].
float fbm2(vec2 p) {
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  vec2 q = p;
  float sum = 0.0;
  float amp = 0.5;
  float norm = 0.0;

  for (int i = 0; i < 5; i++) {
    sum += amp * snoise2(q);
    norm += amp;
    q = rot * q * 2.02 + vec2(17.13, 31.71);
    amp *= 0.5;
  }

  return sum / norm;
}

// 4-octave 3D Fractal Brownian Motion with orthonormal rotation, range [-1.0, 1.0].
float fbm3(vec3 p) {
  mat3 rot = mat3(
    0.8, 0.6, 0.0,
    -0.48, 0.64, 0.6,
    0.36, -0.48, 0.8
  );
  vec3 q = p;
  float sum = 0.0;
  float amp = 0.5;
  float norm = 0.0;

  for (int i = 0; i < 4; i++) {
    sum += amp * snoise3(q);
    norm += amp;
    q = rot * q * 2.03 + vec3(13.37, 29.53, 41.19);
    amp *= 0.5;
  }

  return sum / norm;
}

// 4-octave 3D Ridged Multifractal (Musgrave) for lightning, rock fissures & flame veins, range [0.0, 1.0].
float ridgedFbm3(vec3 p) {
  mat3 rot = mat3(
    0.8, 0.6, 0.0,
    -0.48, 0.64, 0.6,
    0.36, -0.48, 0.8
  );
  vec3 q = p;
  float sum = 0.0;
  float amp = 0.5;
  float norm = 0.0;
  float weight = 1.0;

  for (int i = 0; i < 4; i++) {
    float ridge = clamp(1.0 - abs(snoise3(q)), 0.0, 1.0);
    ridge = ridge * ridge;
    ridge *= weight;
    weight = clamp(ridge * 1.8, 0.0, 1.0);
    sum += ridge * amp;
    norm += amp;
    q = rot * q * 2.05 + vec3(23.17, 11.83, 37.41);
    amp *= 0.5;
  }

  return sum / norm;
}

#endif
`;

const CURL_3D_SRC = /* glsl */ `
#ifndef FE_GLSL_CURL_3D
#define FE_GLSL_CURL_3D

// Divergence-free 3D curl noise via central finite differences of 3D simplex vector potential.
// Scaled by a constant factor (0.35) to keep unit-order velocity magnitude while preserving div(curl) == 0.
vec3 curlNoise3(vec3 p) {
  const float eps = 0.02;
  const float scale = 8.75; // (1.0 / (2.0 * eps)) * 0.35

  vec3 dx = vec3(eps, 0.0, 0.0);
  vec3 dy = vec3(0.0, eps, 0.0);
  vec3 dz = vec3(0.0, 0.0, eps);

  vec3 pX = p;
  vec3 pY = p + vec3(31.416, -47.853, 12.793);
  vec3 pZ = p + vec3(-93.187, 19.421, -67.239);

  float dPsiZ_dy = snoise3(pZ + dy) - snoise3(pZ - dy);
  float dPsiY_dz = snoise3(pY + dz) - snoise3(pY - dz);

  float dPsiX_dz = snoise3(pX + dz) - snoise3(pX - dz);
  float dPsiZ_dx = snoise3(pZ + dx) - snoise3(pZ - dx);

  float dPsiY_dx = snoise3(pY + dx) - snoise3(pY - dx);
  float dPsiX_dy = snoise3(pX + dy) - snoise3(pX - dy);

  return vec3(
    dPsiZ_dy - dPsiY_dz,
    dPsiX_dz - dPsiZ_dx,
    dPsiY_dx - dPsiX_dy
  ) * scale;
}

#endif
`;

const VORONOI_2D_SRC = /* glsl */ `
#ifndef FE_GLSL_VORONOI_2D
#define FE_GLSL_VORONOI_2D

vec2 voroHash2(vec2 p) {
  vec2 q = p + vec2(17.13, 29.71);
  vec3 p3 = fract(vec3(q.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// 2D Euclidean Voronoi returning vec2(minDist, secondMinDist).
// Use v.x for caustics webs and (v.y - v.x) for crisp cell-edge magma cracks.
vec2 voronoi2(vec2 x) {
  vec2 n = floor(x);
  vec2 f = fract(x);

  float d1 = 8.0;
  float d2 = 8.0;

  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = voroHash2(n + g);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }

  return vec2(sqrt(d1), sqrt(d2));
}

#endif
`;

const BLACKBODY_SRC = /* glsl */ `
#ifndef FE_GLSL_BLACKBODY
#define FE_GLSL_BLACKBODY

// Physically evocative HDR blackbody radiation ramp for t in [0.0, 1.0]:
// charred soot -> deep crimson -> molten orange -> solar gold -> blinding white-blue HDR (> 1.5).
vec3 blackbodyColor(float t) {
  float x = clamp(t, 0.0, 1.0);

  vec3 c0 = vec3(0.0, 0.0, 0.0);
  vec3 c1 = vec3(0.32, 0.018, 0.004);
  vec3 c2 = vec3(0.95, 0.16, 0.012);
  vec3 c3 = vec3(1.38, 0.56, 0.05);
  vec3 c4 = vec3(1.75, 1.24, 0.34);
  vec3 c5 = vec3(2.15, 1.98, 1.55);
  vec3 c6 = vec3(2.35, 2.48, 2.90);

  vec3 col = mix(c0, c1, smoothstep(0.0, 0.18, x));
  col = mix(col, c2, smoothstep(0.16, 0.38, x));
  col = mix(col, c3, smoothstep(0.36, 0.58, x));
  col = mix(col, c4, smoothstep(0.56, 0.78, x));
  col = mix(col, c5, smoothstep(0.76, 0.91, x));
  col = mix(col, c6, smoothstep(0.89, 1.0, x));
  return col;
}

#endif
`;

const FRESNEL_SRC = /* glsl */ `
#ifndef FE_GLSL_FRESNEL
#define FE_GLSL_FRESNEL

// NaN-safe Schlick Fresnel reflectance approximation.
float fresnelSchlick(float cosTheta, float F0) {
  float x = 1.0 - clamp(cosTheta, 0.0, 1.0);
  float x2 = x * x;
  return F0 + (1.0 - F0) * (x2 * x2 * x);
}

#endif
`;

const GERSTNER_SRC = /* glsl */ `
#ifndef FE_GLSL_GERSTNER
#define FE_GLSL_GERSTNER

// Trochoidal Gerstner wave displacement with analytic tangent & binormal accumulation.
// wave = vec4(dirX, dirZ, steepness, wavelength)
// Caller initializes tangent = vec3(1.0, 0.0, 0.0), binormal = vec3(0.0, 0.0, 1.0),
// accumulates displacements, then computes normal = normalize(cross(binormal, tangent)).
vec3 gerstnerWave(
  vec4 wave,
  vec3 p,
  float time,
  inout vec3 tangent,
  inout vec3 binormal
) {
  float steepness = wave.z;
  float wavelength = max(wave.w, 0.001);
  float k = 6.28318530718 / wavelength;
  float c = sqrt(9.81 / k);

  float dirLen = length(wave.xy);
  vec2 d = (dirLen > 0.0001) ? (wave.xy / dirLen) : vec2(1.0, 0.0);

  float f = k * (dot(d, p.xz) - c * time);
  float a = steepness / k;

  float sinF = sin(f);
  float cosF = cos(f);
  float sSinF = steepness * sinF;
  float sCosF = steepness * cosF;

  tangent += vec3(
    -d.x * d.x * sSinF,
    d.x * sCosF,
    -d.x * d.y * sSinF
  );
  binormal += vec3(
    -d.x * d.y * sSinF,
    d.y * sCosF,
    -d.y * d.y * sSinF
  );

  return vec3(
    d.x * (a * cosF),
    a * sinF,
    d.y * (a * cosF)
  );
}

#endif
`;

export const GLSL_SIMPLEX_2D: string = SIMPLEX_2D_SRC;
export const GLSL_SIMPLEX_3D: string = SIMPLEX_3D_SRC;
export const GLSL_FBM: string = `${SIMPLEX_2D_SRC}\n${SIMPLEX_3D_SRC}\n${FBM_SRC}`;
export const GLSL_CURL_3D: string = `${SIMPLEX_3D_SRC}\n${CURL_3D_SRC}`;
export const GLSL_VORONOI_2D: string = VORONOI_2D_SRC;
export const GLSL_BLACKBODY: string = BLACKBODY_SRC;
export const GLSL_FRESNEL: string = FRESNEL_SRC;
export const GLSL_GERSTNER: string = GERSTNER_SRC;

export const GLSL_NOISE_COMMON: string = [
  SIMPLEX_2D_SRC,
  SIMPLEX_3D_SRC,
  FBM_SRC,
  CURL_3D_SRC,
  VORONOI_2D_SRC,
  BLACKBODY_SRC,
  FRESNEL_SRC,
  GERSTNER_SRC,
].join('\n');
