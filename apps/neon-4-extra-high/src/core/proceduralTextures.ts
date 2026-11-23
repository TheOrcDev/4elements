import * as THREE from 'three';
import type { ProceduralTextures } from './types';

// ---------------------------------------------------------------------------
// Deterministic PRNG & Precomputed Lookup Tables
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 32 unit gradient directions for smooth isotropic 2D gradient noise
const GRAD_COUNT = 32;
const GRAD_X = new Float32Array(GRAD_COUNT);
const GRAD_Y = new Float32Array(GRAD_COUNT);
for (let i = 0; i < GRAD_COUNT; i++) {
  const angle = (i / GRAD_COUNT) * Math.PI * 2;
  GRAD_X[i] = Math.cos(angle);
  GRAD_Y[i] = Math.sin(angle);
}

function hash2Int(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function hash2Float(x: number, y: number, seed: number): number {
  return hash2Int(x, y, seed) / 4294967296;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function clamp(v: number, lo: number, hi: number): number {
  return v <= lo ? lo : v >= hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function quintic(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function wrapMod(n: number, m: number): number {
  const r = n % m;
  return r < 0 ? r + m : r;
}

// ---------------------------------------------------------------------------
// Non-Periodic & Strictly Periodic 2D Gradient Noise, FBM, Ridged, Voronoi
// ---------------------------------------------------------------------------

function gradientNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;

  const u = quintic(fx);
  const v = quintic(fy);

  const g00 = hash2Int(ix, iy, seed) & 31;
  const g10 = hash2Int(ix + 1, iy, seed) & 31;
  const g01 = hash2Int(ix, iy + 1, seed) & 31;
  const g11 = hash2Int(ix + 1, iy + 1, seed) & 31;

  const n00 = GRAD_X[g00] * fx + GRAD_Y[g00] * fy;
  const n10 = GRAD_X[g10] * (fx - 1) + GRAD_Y[g10] * fy;
  const n01 = GRAD_X[g01] * fx + GRAD_Y[g01] * (fy - 1);
  const n11 = GRAD_X[g11] * (fx - 1) + GRAD_Y[g11] * (fy - 1);

  const nx0 = n00 + (n10 - n00) * u;
  const nx1 = n01 + (n11 - n01) * u;
  return (nx0 + (nx1 - nx0) * v) * 1.41421356;
}

function fbm2D(x: number, y: number, octaves: number, seed: number, persistence = 0.5): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * gradientNoise2D(x * freq, y * freq, seed + o * 1013);
    norm += amp;
    amp *= persistence;
    freq *= 2.02;
  }
  return sum / norm;
}

function periodicNoise2D(
  u: number,
  v: number,
  periodX: number,
  periodY: number,
  seed: number,
): number {
  const gx = u * periodX;
  const gy = v * periodY;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;

  const x0 = wrapMod(ix, periodX);
  const x1 = x0 + 1 === periodX ? 0 : x0 + 1;
  const y0 = wrapMod(iy, periodY);
  const y1 = y0 + 1 === periodY ? 0 : y0 + 1;

  const sx = quintic(fx);
  const sy = quintic(fy);

  const g00 = hash2Int(x0, y0, seed) & 31;
  const g10 = hash2Int(x1, y0, seed) & 31;
  const g01 = hash2Int(x0, y1, seed) & 31;
  const g11 = hash2Int(x1, y1, seed) & 31;

  const n00 = GRAD_X[g00] * fx + GRAD_Y[g00] * fy;
  const n10 = GRAD_X[g10] * (fx - 1) + GRAD_Y[g10] * fy;
  const n01 = GRAD_X[g01] * fx + GRAD_Y[g01] * (fy - 1);
  const n11 = GRAD_X[g11] * (fx - 1) + GRAD_Y[g11] * (fy - 1);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return (nx0 + (nx1 - nx0) * sy) * 1.41421356;
}

function periodicFbm2D(
  u: number,
  v: number,
  basePeriodX: number,
  basePeriodY: number,
  octaves: number,
  seed: number,
  persistence = 0.5,
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = basePeriodX;
  let py = basePeriodY;
  for (let o = 0; o < octaves; o++) {
    sum += amp * periodicNoise2D(u, v, px, py, seed + o * 1619);
    norm += amp;
    amp *= persistence;
    px *= 2;
    py *= 2;
  }
  return sum / norm;
}

function periodicRidged2D(
  u: number,
  v: number,
  basePeriodX: number,
  basePeriodY: number,
  octaves: number,
  seed: number,
): number {
  let sum = 0;
  let amp = 0.55;
  let weight = 1.0;
  let norm = 0;
  let px = basePeriodX;
  let py = basePeriodY;
  for (let o = 0; o < octaves; o++) {
    let n = 1.0 - Math.abs(periodicNoise2D(u, v, px, py, seed + o * 2089));
    n = n * n * weight;
    weight = clamp01(n * 1.75);
    sum += n * amp;
    norm += amp;
    amp *= 0.5;
    px *= 2;
    py *= 2;
  }
  return sum / norm;
}

interface PeriodicVoronoiGrid {
  cellsX: number;
  cellsY: number;
  pts: Float32Array;
  ids: Float32Array;
}

interface VoronoiSample {
  f1: number;
  f2: number;
  f3: number;
  edge: number;
  cellId: number;
  dx: number;
  dy: number;
}

function createPeriodicVoronoiGrid(
  cellsX: number,
  cellsY: number,
  seed: number,
  jitter = 0.86,
): PeriodicVoronoiGrid {
  const count = cellsX * cellsY;
  const pts = new Float32Array(count * 2);
  const ids = new Float32Array(count);
  const rng = mulberry32(seed);
  const margin = (1 - jitter) * 0.5;
  for (let i = 0; i < count; i++) {
    pts[i * 2] = margin + rng() * jitter;
    pts[i * 2 + 1] = margin + rng() * jitter;
    ids[i] = rng();
  }
  return { cellsX, cellsY, pts, ids };
}

const _vorRx = new Float32Array(9);
const _vorRy = new Float32Array(9);

function samplePeriodicVoronoi(
  grid: PeriodicVoronoiGrid,
  u: number,
  v: number,
  out: VoronoiSample,
): void {
  const { cellsX, cellsY, pts, ids } = grid;
  const gx = u * cellsX;
  const gy = v * cellsY;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;

  let d1 = 1e9;
  let d2 = 1e9;
  let d3 = 1e9;
  let bestK = 0;
  let mrX = 0;
  let mrY = 0;
  let bestId = 0;

  let k = 0;
  for (let oy = -1; oy <= 1; oy++) {
    const cy = wrapMod(iy + oy, cellsY);
    const row = cy * cellsX;
    for (let ox = -1; ox <= 1; ox++) {
      const cx = wrapMod(ix + ox, cellsX);
      const cellIdx = row + cx;
      const rx = ox + pts[cellIdx * 2] - fx;
      const ry = oy + pts[cellIdx * 2 + 1] - fy;
      _vorRx[k] = rx;
      _vorRy[k] = ry;
      const distSq = rx * rx + ry * ry;

      if (distSq < d1) {
        d3 = d2;
        d2 = d1;
        d1 = distSq;
        bestK = k;
        mrX = rx;
        mrY = ry;
        bestId = ids[cellIdx];
      } else if (distSq < d2) {
        d3 = d2;
        d2 = distSq;
      } else if (distSq < d3) {
        d3 = distSq;
      }
      k++;
    }
  }

  // Exact perpendicular distance to nearest Voronoi cell border using cached 3x3 vectors
  let minEdge = 1e9;
  for (let j = 0; j < 9; j++) {
    if (j === bestK) continue;
    const rx = _vorRx[j];
    const ry = _vorRy[j];
    const diffX = rx - mrX;
    const diffY = ry - mrY;
    const lenSq = diffX * diffX + diffY * diffY;
    if (lenSq > 1e-10) {
      const edgeDist = (0.5 * ((mrX + rx) * diffX + (mrY + ry) * diffY)) / Math.sqrt(lenSq);
      if (edgeDist < minEdge) {
        minEdge = edgeDist;
      }
    }
  }

  out.f1 = Math.sqrt(d1);
  out.f2 = Math.sqrt(d2);
  out.f3 = Math.sqrt(d3);
  out.edge = Math.max(0, minEdge);
  out.cellId = bestId;
  out.dx = mrX;
  out.dy = mrY;
}

// ---------------------------------------------------------------------------
// Canvas & Three.js Texture Configuration Helpers
// ---------------------------------------------------------------------------

function createCanvas2D(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error(`Failed to create 2D canvas context (${width}x${height})`);
  }
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  options: {
    repeat: boolean;
    srgb: boolean;
    anisotropy?: number;
  },
): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = options.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  texture.wrapT = options.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  texture.colorSpace = options.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = options.anisotropy ?? (options.repeat ? 8 : 4);
  texture.needsUpdate = true;
  return texture;
}

// Sub-LSB triangular dithering prevents concentric 8-bit banding on smooth glows/clouds
function ditherByte(v01: number, x: number, y: number, seed: number): number {
  const r1 = hash2Float(x, y, seed);
  const r2 = hash2Float(x + 17, y - 31, seed + 7919);
  const tri = (r1 + r2 - 1.0) * 0.75;
  return clamp(Math.round(clamp01(v01) * 255 + tri), 0, 255);
}

// ---------------------------------------------------------------------------
// 1. softGlow (256x256): Silky Physically-Eased Inverse-Square Radial Glow
// ---------------------------------------------------------------------------

function generateSoftGlow(): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = createCanvas2D(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const ny = ((y + 0.5) / size) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const r2 = nx * nx + ny * ny;
      const idx = (y * size + x) * 4;

      if (r2 >= 1.0) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
        continue;
      }

      // Physically-eased inverse-square core + airy atmospheric aureole
      const invSqCore = 1.0 / (1.0 + 22.0 * r2);
      const airyHalo = 0.28 * Math.exp(-4.6 * r2);
      // C2-smooth zero-slope boundary taper guarantees zero ring or quad edge
      const t = 1.0 - r2;
      const edgeWindow = t * t * Math.sqrt(t);
      const glow = clamp01(((invSqCore + airyHalo) / 1.28) * edgeWindow);

      if (glow <= 0.0004) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
        continue;
      }

      // Split exponent so rgb * alpha === glow exactly under AdditiveBlending
      // while both .r and .a independently hold smooth zero-edge radial falloffs
      const rgb = ditherByte(Math.pow(glow, 0.26), x, y, 101);
      const alpha = ditherByte(Math.pow(glow, 0.74), x, y, 211);
      data[idx] = rgb;
      data[idx + 1] = rgb;
      data[idx + 2] = rgb;
      data[idx + 3] = alpha;
    }
  }

  ctx.putImageData(img, 0, 0);
  return finalizeTexture(canvas, { repeat: false, srgb: false, anisotropy: 4 });
}

// ---------------------------------------------------------------------------
// 2. spark (128x128): Tight Diamond-Hot Incandescent Core + Anisotropic Streak
// ---------------------------------------------------------------------------

function generateSpark(): THREE.CanvasTexture {
  const size = 128;
  const [canvas, ctx] = createCanvas2D(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const ny = ((y + 0.5) / size) * 2 - 1;
    const ay = Math.abs(ny);
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const ax = Math.abs(nx);
      const r2 = nx * nx + ny * ny;
      const idx = (y * size + x) * 4;

      if (r2 >= 1.0) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
        continue;
      }

      // Laser-tight incandescent diamond-hot core
      const core = Math.exp(-95.0 * r2) + 0.42 / (1.0 + 210.0 * r2);
      const diamondMetric = Math.pow(ax, 0.78) + Math.pow(ay, 0.78);
      const diamondCore = 0.55 * Math.exp(-36.0 * diamondMetric * diamondMetric);

      // Sleek, razor-delicate horizontal anamorphic lens streak
      const hStreak =
        0.78 *
        Math.exp(-ay * 52.0) *
        Math.exp(-nx * nx * 2.8) *
        (1.0 / (1.0 + 36.0 * ny * ny));

      // Fine vertical diffraction needle (anisotropic ratio ~2.6:1)
      const vStreak = 0.42 * Math.exp(-ax * 58.0) * Math.exp(-ny * ny * 13.5);

      // Whisper-delicate 45-degree diffraction glints
      const u45 = Math.abs(nx + ny) * 0.70710678;
      const v45 = Math.abs(nx - ny) * 0.70710678;
      const diagRays =
        0.16 *
        (Math.exp(-u45 * 58.0) * Math.exp(-v45 * v45 * 24.0) +
          Math.exp(-v45 * 58.0) * Math.exp(-u45 * u45 * 24.0));

      // Tight inverse-square inner glow aureole
      const aureole = 0.18 / (1.0 + 28.0 * r2);

      // Smooth zero-curvature edge mask so lens streaks taper invisibly before quad border
      const edgeT = 1.0 - r2;
      const edgeMask = edgeT * edgeT;

      const raw = (core + diamondCore + hStreak + vStreak + diagRays + aureole) * edgeMask;
      // Clean exponential tone-curve keeps core pinpoint white & streaks razor-fine
      const sparkVal = clamp01(1.0 - Math.exp(-raw * 1.45));

      if (sparkVal <= 0.0005) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
        continue;
      }

      const rgb = ditherByte(Math.pow(sparkVal, 0.28), x, y, 307);
      const alpha = ditherByte(Math.pow(sparkVal, 0.72), x, y, 409);
      data[idx] = rgb;
      data[idx + 1] = rgb;
      data[idx + 2] = rgb;
      data[idx + 3] = alpha;
    }
  }

  ctx.putImageData(img, 0, 0);
  return finalizeTexture(canvas, { repeat: false, srgb: false, anisotropy: 4 });
}

// ---------------------------------------------------------------------------
// 3. smokePuff (512x512): Multi-Octave Turbulent Wispy Smoke Alpha Puff
// ---------------------------------------------------------------------------

function generateSmokePuff(): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = createCanvas2D(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // Organic asymmetric swirling sub-puff cluster (breaks any geometric outline completely)
  const lobes: ReadonlyArray<readonly [number, number, number, number]> = [
    [-0.04, 0.04, 0.50, 0.92],
    [-0.30, -0.08, 0.36, 0.74],
    [0.29, -0.18, 0.35, 0.76],
    [-0.12, -0.32, 0.30, 0.66],
    [0.24, 0.22, 0.33, 0.68],
    [-0.24, 0.26, 0.28, 0.58],
  ];

  // Pass 1: synthesize curling wispy multi-octave turbulent alpha & density into float buffers
  const densityBuf = new Float32Array(size * size);
  const detailBuf = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const ny = ((y + 0.5) / size) * 2 - 1;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const r = Math.hypot(nx, ny);
      if (r >= 0.97) continue;

      // Two-stage curl-like domain warp for realistic swirling volcanic/steam tendrils
      const wx1 = fbm2D(nx * 1.9 + 3.17, ny * 1.9 - 1.93, 3, 1103, 0.54);
      const wy1 = fbm2D(nx * 1.9 - 4.41, ny * 1.9 + 2.71, 3, 1217, 0.54);

      const wx2 = fbm2D(
        nx * 3.6 + wx1 * 1.25 + 6.4,
        ny * 3.6 + wy1 * 1.25 - 5.2,
        3,
        1307,
        0.52,
      );
      const wy2 = fbm2D(
        nx * 3.6 - wy1 * 1.25 - 2.9,
        ny * 3.6 + wx1 * 1.25 + 7.8,
        3,
        1423,
        0.52,
      );

      // Evaluate warped asymmetric cluster lobes with soft organic falloff (no solid plateau!)
      const px = nx + wx1 * 0.28 + wx2 * 0.13;
      const py = ny + wy1 * 0.28 + wy2 * 0.13;
      let lobeField = 0;
      for (let i = 0; i < lobes.length; i++) {
        const [lx, ly, lr, lw] = lobes[i];
        const dx = (px - lx) / lr;
        const dy = (py - ly) / lr;
        const d2 = dx * dx + dy * dy;
        if (d2 < 1.25) {
          const v = lw * Math.pow(Math.max(0, 1 - d2 / 1.25), 2.1);
          lobeField = lobeField + v - lobeField * v * 0.72;
        }
      }

      // Multi-octave billowing turbulence + curling wispy smoke filaments piercing into core
      const turb =
        0.5 +
        0.5 *
          fbm2D(
            nx * 3.1 + wx1 * 1.15 + wx2 * 0.55,
            ny * 3.1 + wy1 * 1.15 + wy2 * 0.55,
            5,
            1559,
            0.56,
          );
      const wispRidge =
        1.0 -
        Math.abs(
          fbm2D(nx * 5.2 + wx2 * 1.05, ny * 5.2 + wy2 * 1.05, 4, 1667, 0.52),
        );
      const eddyCarve =
        0.5 + 0.5 * fbm2D(nx * 2.4 - wy1 * 1.4, ny * 2.4 + wx1 * 1.4, 4, 1783, 0.55);

      // Rich layered translucency: thick curling smoke ribbons separated by gossamer wisps
      const densityCore =
        lobeField * (0.28 + 0.88 * Math.pow(turb, 1.15) + 0.34 * wispRidge * wispRidge) *
        (0.58 + 0.62 * eddyCarve) -
        0.10 * (1.0 - lobeField);

      const borderFade = smoothstep(0.96, 0.55, r);
      const alpha = clamp01(Math.pow(clamp01(densityCore), 1.08) * borderFade * 0.88);

      densityBuf[row + x] = alpha;
      detailBuf[row + x] = turb * 0.50 + wispRidge * 0.32 + eddyCarve * 0.18;
    }
  }

  // Pass 2: directional volumetric self-shading in RGB (keeps bright neutral values for clean tinting)
  const sampleStep = 7;
  for (let y = 0; y < size; y++) {
    const ny = ((y + 0.5) / size) * 2 - 1;
    const row = y * size;
    const yUp = Math.max(0, y - sampleStep);
    const yDn = Math.min(size - 1, y + sampleStep);
    for (let x = 0; x < size; x++) {
      const idx = (row + x) * 4;
      const alpha = densityBuf[row + x];
      if (alpha <= 0.001) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
        continue;
      }

      const xLt = Math.max(0, x - sampleStep);
      const xRt = Math.min(size - 1, x + sampleStep);

      const gx = densityBuf[row + xRt] - densityBuf[row + xLt];
      const gy = densityBuf[yDn * size + x] - densityBuf[yUp * size + x];
      // Upper-left key lighting across rolling smoke folds
      const dirLight = clamp(-gx * 1.15 - gy * 1.45, -0.5, 0.5);
      const detail = detailBuf[row + x];

      // Sculpted luminous billow crests vs deeper swirling smoke pockets (stays >= 0.60 for clean tinting)
      const lum = clamp(
        0.78 + dirLight * 0.28 + (detail - 0.5) * 0.26 - ny * 0.08,
        0.60,
        1.0,
      );

      const rgb = ditherByte(lum, x, y, 1901);
      data[idx] = rgb;
      data[idx + 1] = rgb;
      data[idx + 2] = rgb;
      data[idx + 3] = ditherByte(alpha, x, y, 1997);
    }
  }

  ctx.putImageData(img, 0, 0);
  return finalizeTexture(canvas, { repeat: false, srgb: false, anisotropy: 4 });
}

// ---------------------------------------------------------------------------
// 4. cloudPuff (512x512): Billowy Cumulus Multi-Lobe Volumetric Puff
// ---------------------------------------------------------------------------

function generateCloudPuff(): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = createCanvas2D(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // Classic cumulus silhouette: plump buoyant upper domes, broader gently flattened base
  // Note: canvas y=0 maps to UV v=1 (top of billboard sprite) because flipY=true
  const cumulusLobes: ReadonlyArray<readonly [number, number, number, number, number]> = [
    // [cx, cy, rx, ry, weight]
    [0.0, -0.15, 0.36, 0.34, 1.0],    // central towering dome
    [0.09, -0.34, 0.24, 0.23, 0.82],  // sunlit high turret
    [-0.27, -0.07, 0.31, 0.29, 0.92], // upper-left billow
    [0.29, -0.05, 0.30, 0.28, 0.90],  // upper-right billow
    [-0.44, 0.13, 0.27, 0.21, 0.82],  // left cumulus shoulder
    [0.44, 0.14, 0.26, 0.20, 0.80],   // right cumulus shoulder
    [0.0, 0.16, 0.46, 0.24, 0.90],    // broad buoyant lower belly
    [-0.18, 0.20, 0.32, 0.19, 0.78],  // soft left base pillow
    [0.21, 0.20, 0.31, 0.18, 0.76],   // soft right base pillow
  ];

  const heightBuf = new Float32Array(size * size);
  const alphaBuf = new Float32Array(size * size);
  const billowBuf = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const ny = ((y + 0.5) / size) * 2 - 1;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const boxMax = Math.max(Math.abs(nx), Math.abs(ny));
      if (boxMax >= 0.99) continue;

      // Subtle organic contour warp so lobes blend into natural cauliflower domes
      const warpX = fbm2D(nx * 2.2 + 1.4, ny * 2.2 - 3.7, 3, 2111, 0.5) * 0.085;
      const warpY = fbm2D(nx * 2.2 - 5.1, ny * 2.2 + 2.3, 3, 2207, 0.5) * 0.075;
      const px = nx + warpX;
      const py = ny + warpY;

      // Sculpted spherical-cap dome heights merged smoothly
      let domeHeight = 0;
      for (let i = 0; i < cumulusLobes.length; i++) {
        const [cx, cy, rx, ry, w] = cumulusLobes[i];
        const dx = (px - cx) / rx;
        const dy = (py - cy) / ry;
        const d2 = dx * dx + dy * dy;
        if (d2 < 1.0) {
          // True hemisphere-like height profile for realistic 3D volumetric shading
          const h = w * Math.pow(1.0 - d2, 0.78);
          if (h > domeHeight) {
            domeHeight = domeHeight * 0.18 + h * 0.92;
          } else {
            domeHeight = Math.min(1.15, domeHeight + h * 0.16);
          }
        }
      }

      // Billowy cauliflower micro-tufts along outer cloud lobes
      const fbmMain = 0.5 + 0.5 * fbm2D(nx * 3.4 + warpX * 2.0, ny * 3.4 + warpY * 2.0, 5, 2333, 0.52);
      const billow = 1.0 - Math.abs(fbm2D(nx * 5.6 - 2.2, ny * 5.6 + 4.1, 4, 2447, 0.5));
      const tufts = fbmMain * 0.55 + billow * billow * 0.45;

      // Gently flatten the atmospheric condensation level at cloud base (ny > 0.28)
      const baseFlatten = 1.0 - smoothstep(0.24, 0.56, ny) * 0.78;
      const combinedHeight = clamp01(
        (domeHeight * (0.76 + 0.36 * tufts) - 0.12 * (1.0 - tufts)) * baseFlatten,
      );

      // Soft airy border fade so zero quad edges ever show
      const rFade = smoothstep(0.97, 0.68, Math.hypot(nx * 0.94, ny * 1.04));
      const boxFade = smoothstep(0.98, 0.80, boxMax);
      const density = clamp01(smoothstep(0.04, 0.58, combinedHeight) * rFade * boxFade);

      heightBuf[row + x] = combinedHeight * rFade * boxFade;
      alphaBuf[row + x] = Math.pow(density, 1.08) * 0.94;
      billowBuf[row + x] = tufts;
    }
  }

  // Pass 2: 3D normal-estimated top-lit volumetric cloud shading + silver lining
  const step = 5;
  for (let y = 0; y < size; y++) {
    const ny = ((y + 0.5) / size) * 2 - 1;
    const row = y * size;
    const yUp = Math.max(0, y - step);
    const yDn = Math.min(size - 1, y + step);
    for (let x = 0; x < size; x++) {
      const idx = (row + x) * 4;
      const alpha = alphaBuf[row + x];
      if (alpha <= 0.001) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
        continue;
      }

      const xLt = Math.max(0, x - step);
      const xRt = Math.min(size - 1, x + step);

      const h = heightBuf[row + x];
      const dhx = (heightBuf[row + xRt] - heightBuf[row + xLt]) * 2.4;
      const dhy = (heightBuf[yDn * size + x] - heightBuf[yUp * size + x]) * 2.4;

      // Approximate 3D cumulus dome normal (light from upper sky slightly right-front)
      const invLen = 1.0 / Math.hypot(-dhx, -dhy, 1.0);
      const nrmX = -dhx * invLen;
      const nrmY = -dhy * invLen;
      const nrmZ = invLen;

      // Key light from top-front-right: (0.24, -0.78, 0.58)
      const nDotL = clamp01((nrmX * 0.24 + nrmY * -0.78 + nrmZ * 0.58) * 0.5 + 0.5);

      // Subtle forward-scattering silver lining near wispy cloud edges
      const rimScatter = (1.0 - smoothstep(0.15, 0.78, h)) * 0.14;
      // Soft atmospheric ambient occlusion along the underside base
      const baseShadow = smoothstep(-0.25, 0.45, ny) * 0.16;
      const tuftBounce = (billowBuf[row + x] - 0.5) * 0.09;

      const shade = clamp(0.73 + nDotL * 0.25 + rimScatter - baseShadow + tuftBounce, 0.68, 1.0);
      // Whisper-cool skylight scatter in shadow hollows, pure crisp white on sunlit crests
      const coolLift = (1.0 - shade) * 0.07;

      data[idx] = ditherByte(shade, x, y, 2609);
      data[idx + 1] = ditherByte(Math.min(1.0, shade + coolLift * 0.45), x, y, 2657);
      data[idx + 2] = ditherByte(Math.min(1.0, shade + coolLift), x, y, 2711);
      data[idx + 3] = ditherByte(alpha, x, y, 2777);
    }
  }

  ctx.putImageData(img, 0, 0);
  return finalizeTexture(canvas, { repeat: false, srgb: false, anisotropy: 4 });
}

// ---------------------------------------------------------------------------
// 5, 6, 7. Unified Tileable Rock PBR Suite: rockAlbedo, rockBump, rockRoughness
// ---------------------------------------------------------------------------

interface RockTextureSet {
  rockAlbedo: THREE.CanvasTexture;
  rockBump: THREE.CanvasTexture;
  rockRoughness: THREE.CanvasTexture;
}

function generateRockSuite(): RockTextureSet {
  const size = 512;
  const [albedoCanvas, albedoCtx] = createCanvas2D(size, size);
  const [bumpCanvas, bumpCtx] = createCanvas2D(size, size);
  const [roughCanvas, roughCtx] = createCanvas2D(size, size);

  const albedoImg = albedoCtx.createImageData(size, size);
  const bumpImg = bumpCtx.createImageData(size, size);
  const roughImg = roughCtx.createImageData(size, size);

  const albedoData = albedoImg.data;
  const bumpData = bumpImg.data;
  const roughData = roughImg.data;

  // Anisotropic periodic Voronoi grids for fractured basalt/slate rock slabs & chipped spalls
  const vorMacro = createPeriodicVoronoiGrid(4, 7, 3109, 0.86);
  const vorMeso = createPeriodicVoronoiGrid(9, 14, 3253, 0.88);
  const vorSampleMacro: VoronoiSample = { f1: 0, f2: 0, f3: 0, edge: 0, cellId: 0, dx: 0, dy: 0 };
  const vorSampleMeso: VoronoiSample = { f1: 0, f2: 0, f3: 0, edge: 0, cellId: 0, dx: 0, dy: 0 };

  const heightRaw = new Float32Array(size * size);
  let hMin = 1e9;
  let hMax = -1e9;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (row + x) * 4;

      // Low-frequency periodic geological domain warp (100% seamless)
      const warpX = periodicFbm2D(u, v, 3, 3, 3, 3301, 0.52) * 0.065;
      const warpY = periodicFbm2D(u, v, 3, 3, 3, 3413, 0.52) * 0.055;
      const wu = u + warpX;
      const wv = v + warpY;

      // 1. Rich stratified basalt / slate sedimentary bedding planes with natural terraced steps
      const strataDrift = periodicFbm2D(u, v, 2, 2, 4, 3517, 0.54) * 0.15;
      const strataV = v + strataDrift;
      const broadStrata = 0.5 + 0.5 * periodicFbm2D(u, strataV, 2, 10, 4, 3607, 0.55);
      // Terraced geological ledges along slate strata
      const terracedStrata =
        broadStrata * 0.68 +
        (Math.floor(broadStrata * 5.0) + smoothstep(0.15, 0.85, (broadStrata * 5.0) % 1)) *
          (0.32 / 5.0);
      const fineStrata = 0.5 + 0.5 * periodicNoise2D(u, strataV, 4, 28, 3701);
      const beddingSeam = Math.pow(
        1.0 - Math.abs(periodicNoise2D(u, strataV, 2, 14, 3769)),
        7.5,
      );

      // 2. Chipped angular basalt/slate cleavage planes (subtle local fault steps, NOT uniform dark cobble rings!)
      samplePeriodicVoronoi(vorMacro, wu, wv, vorSampleMacro);
      samplePeriodicVoronoi(vorMeso, wu + warpX * 0.6, wv + warpY * 0.6, vorSampleMeso);

      const macroTilt =
        (vorSampleMacro.cellId - 0.5) * 0.65 +
        vorSampleMacro.dx * Math.cos(vorSampleMacro.cellId * 6.283) * 0.24 +
        vorSampleMacro.dy * Math.sin(vorSampleMacro.cellId * 6.283) * 0.24;
      const macroBevel = smoothstep(0.0, 0.10, vorSampleMacro.edge);
      const macroFacet = clamp01(0.5 + macroTilt * 0.60) * (0.72 + 0.28 * macroBevel);

      // Only deep-crack SOME Voronoi joints (modulated by low-freq fault mask so stone reads naturally fractured!)
      const faultMask = smoothstep(0.28, 0.68, 0.5 + 0.5 * periodicNoise2D(u, v, 3, 3, 3797));
      const macroCrack = (1.0 - smoothstep(0.004, 0.026, vorSampleMacro.edge)) * faultMask;

      const mesoBevel = smoothstep(0.0, 0.08, vorSampleMeso.edge);
      const mesoFacet = (0.35 + 0.65 * vorSampleMeso.cellId) * (0.78 + 0.22 * mesoBevel);
      const mesoCrack = (1.0 - smoothstep(0.003, 0.018, vorSampleMeso.edge)) * faultMask * 0.55;

      // 3. Organic jagged geological fractures cutting across strata (ridged multifractal)
      const ridgedA = periodicRidged2D(wu, wv, 3, 3, 4, 3851);
      const ridgedB = periodicRidged2D(wu + 0.41, wv + 0.17, 6, 4, 3, 3889);
      const fissure =
        Math.pow(clamp01((ridgedA - 0.72) / 0.28), 2.3) * 0.85 +
        Math.pow(clamp01((ridgedB - 0.76) / 0.24), 2.4) * 0.45;

      // 4. Fine mineral stone grain, crystalline relief & volcanic vesicular micro-pitting
      const grainMed = 0.5 + 0.5 * periodicFbm2D(u, v, 14, 18, 3, 3931, 0.58);
      const grainFine = 0.5 + 0.5 * periodicNoise2D(u, v, 64, 64, 4007);
      const pitRaw =
        periodicNoise2D(u, v, 42, 42, 4111) * 0.62 +
        periodicNoise2D(u, v, 84, 84, 4177) * 0.38;
      const microPit = Math.pow(clamp01((-pitRaw - 0.36) / 0.46), 1.9);

      // 5. Mineral speckle (pale quartz/feldspar, dark biotite, warm iron-mica flecks)
      const speckA = hash2Float(x, y, 4253);
      const speckB = periodicNoise2D(u, v, 96, 96, 4337);
      const quartzFlecks =
        speckA > 0.962 && speckB > 0.08 ? (speckA - 0.962) / 0.038 : 0.0;
      const biotiteFlecks =
        speckA < 0.052 && speckB < -0.06 ? (0.052 - speckA) / 0.052 : 0.0;
      const warmMica =
        speckA > 0.482 && speckA < 0.506 && broadStrata > 0.48 ? 1.0 : 0.0;

      // Coherent height value for rockBump
      const creviceMask = clamp01(
        fissure * 0.82 +
          macroCrack * 0.55 +
          mesoCrack * 0.30 +
          beddingSeam * 0.48 +
          microPit * 0.62,
      );
      const h =
        0.34 * terracedStrata +
        0.10 * fineStrata +
        0.24 * macroFacet +
        0.16 * mesoFacet +
        0.13 * grainMed +
        0.07 * grainFine -
        0.34 * fissure -
        0.18 * macroCrack -
        0.09 * mesoCrack -
        0.16 * beddingSeam -
        0.18 * microPit;

      heightRaw[row + x] = h;
      if (h < hMin) hMin = h;
      if (h > hMax) hMax = h;

      // --- rockAlbedo (sRGB): stratified basalt & slate with rich warm/cool mineral variation ---
      const warmCoolMix = clamp01(
        0.5 +
          0.44 * periodicFbm2D(u, strataV, 2, 5, 3, 4421, 0.52) +
          0.26 * (terracedStrata - 0.5) +
          0.12 * (vorSampleMacro.cellId - 0.5),
      );
      // Cool slate-basalt (#5a6473) <-> warm iron-ochre mineral strata (#837666)
      let r = lerp(0.36, 0.56, warmCoolMix);
      let g = lerp(0.40, 0.50, warmCoolMix);
      let b = lerp(0.46, 0.44, warmCoolMix);

      // Stratified bedding contrast + subtle chipped cleavage facet shift + fine stone tooth
      const tonalShift =
        (terracedStrata - 0.5) * 0.19 +
        (fineStrata - 0.5) * 0.075 +
        (vorSampleMacro.cellId - 0.5) * 0.08 +
        (vorSampleMeso.cellId - 0.5) * 0.06 +
        (grainMed - 0.5) * 0.11 +
        (grainFine - 0.5) * 0.065;

      r += tonalShift;
      g += tonalShift * 0.98;
      b += tonalShift * 1.03;

      // Pale weathered mineral highlight along chipped strata edges
      const chipEdgeCatch =
        smoothstep(0.02, 0.08, vorSampleMacro.edge) *
        (1.0 - smoothstep(0.08, 0.16, vorSampleMacro.edge)) *
        faultMask *
        0.065;
      r += chipEdgeCatch * 1.05;
      g += chipEdgeCatch * 1.02;
      b += chipEdgeCatch * 0.96;

      // Crisp mineral speckles (quartz, dark biotite, bronze-mica)
      r += quartzFlecks * 0.27 - biotiteFlecks * 0.18 + warmMica * 0.14;
      g += quartzFlecks * 0.26 - biotiteFlecks * 0.18 + warmMica * 0.10;
      b += quartzFlecks * 0.24 - biotiteFlecks * 0.17 + warmMica * 0.03;

      // Subtle cavity occlusion inside fissures, bedding seams & pits
      const ao = 1.0 - creviceMask * 0.54;
      r = clamp01(r * ao);
      g = clamp01(g * ao);
      b = clamp01(b * ao);

      albedoData[idx] = Math.round(r * 255);
      albedoData[idx + 1] = Math.round(g * 255);
      albedoData[idx + 2] = Math.round(b * 255);
      albedoData[idx + 3] = 255;

      // --- rockRoughness (linear): matte crevices (0.93+), satin cleaved slate/mineral facets (0.44..0.64) ---
      const freshFacetSheen =
        macroBevel *
        mesoBevel *
        smoothstep(0.32, 0.82, vorSampleMeso.cellId * 0.6 + terracedStrata * 0.4) *
        0.26;
      let roughness =
        0.80 -
        freshFacetSheen +
        (grainMed - 0.5) * 0.13 +
        (grainFine - 0.5) * 0.08 +
        creviceMask * 0.24 -
        quartzFlecks * 0.35 -
        warmMica * 0.28;
      roughness = clamp(roughness, 0.28, 0.98);

      const rByte = Math.round(roughness * 255);
      roughData[idx] = rByte;
      roughData[idx + 1] = rByte;
      roughData[idx + 2] = rByte;
      roughData[idx + 3] = 255;
    }
  }

  // Normalize rockBump heightmap cleanly across full dynamic range [0.02..0.98]
  const hSpan = Math.max(1e-5, hMax - hMin);
  for (let i = 0; i < size * size; i++) {
    const normH = clamp01(((heightRaw[i] - hMin) / hSpan) * 0.96 + 0.02);
    const bByte = Math.round(normH * 255);
    const idx = i * 4;
    bumpData[idx] = bByte;
    bumpData[idx + 1] = bByte;
    bumpData[idx + 2] = bByte;
    bumpData[idx + 3] = 255;
  }

  albedoCtx.putImageData(albedoImg, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  return {
    rockAlbedo: finalizeTexture(albedoCanvas, { repeat: true, srgb: true, anisotropy: 8 }),
    rockBump: finalizeTexture(bumpCanvas, { repeat: true, srgb: false, anisotropy: 8 }),
    rockRoughness: finalizeTexture(roughCanvas, { repeat: true, srgb: false, anisotropy: 8 }),
  };
}

// ---------------------------------------------------------------------------
// 8. runeNormal (512x512, tileable): Carved Geometric Alchemical & Runic Stone
//    Engraving Converted via Periodic Sobel Filter -> Tangent-Space Normal Map
// ---------------------------------------------------------------------------

function sdSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const denom = bax * bax + bay * bay;
  const h = denom > 1e-9 ? clamp01((pax * bax + pay * bay) / denom) : 0;
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function sdBoxEdge(px: number, py: number, hx: number, hy: number): number {
  const dx = Math.abs(px) - hx;
  const dy = Math.abs(py) - hy;
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return Math.abs(outside + inside);
}

function carveGroove(height: number, dist: number, halfWidth: number, depth: number): number {
  if (dist >= halfWidth) return height;
  // Crisp V-chisel stone engraving profile with subtle shoulder bevel
  const t = 1.0 - dist / halfWidth;
  const groove = depth * Math.pow(t, 1.3);
  return Math.min(height, 1.0 - groove);
}

type Segment2D = readonly [number, number, number, number];

// Crisp geometric alchemical / runic glyph strokes in local [-1, 1] glyph coordinates
const RUNE_GLYPHS: ReadonlyArray<ReadonlyArray<Segment2D>> = [
  // Glyph 0: Spire / Algiz-inspired elemental trident
  [
    [0, -0.85, 0, 0.85],
    [0, -0.1, -0.62, -0.78],
    [0, -0.1, 0.62, -0.78],
    [-0.35, 0.45, 0.35, 0.45],
  ],
  // Glyph 1: Diamond / Othala-inspired earth seal
  [
    [0, -0.82, 0.56, -0.15],
    [0.56, -0.15, 0, 0.36],
    [0, 0.36, -0.56, -0.15],
    [-0.56, -0.15, 0, -0.82],
    [-0.22, 0.16, -0.58, 0.82],
    [0.22, 0.16, 0.58, 0.82],
  ],
  // Glyph 2: Hourglass / Dagaz-inspired confluence rune
  [
    [-0.56, -0.78, -0.56, 0.78],
    [0.56, -0.78, 0.56, 0.78],
    [-0.56, -0.78, 0.56, 0.78],
    [0.56, -0.78, -0.56, 0.78],
  ],
  // Glyph 3: Spear / Tiwaz + crescent bar
  [
    [0, -0.85, 0, 0.85],
    [0, -0.85, -0.56, -0.22],
    [0, -0.85, 0.56, -0.22],
    [-0.42, 0.25, 0.42, 0.25],
    [-0.26, 0.58, 0.26, 0.58],
  ],
  // Glyph 4: Ansuz-inspired wind breath rune
  [
    [-0.38, -0.84, -0.38, 0.84],
    [-0.38, -0.78, 0.52, -0.24],
    [-0.38, -0.18, 0.52, 0.34],
    [0.12, -0.48, 0.12, 0.76],
  ],
  // Glyph 5: Solar bolt / Sowilo-inspired flame rune
  [
    [0.48, -0.82, -0.44, -0.12],
    [-0.44, -0.12, 0.44, 0.14],
    [0.44, 0.14, -0.48, 0.82],
    [-0.38, -0.68, 0.12, -0.68],
    [-0.12, 0.68, 0.38, 0.68],
  ],
  // Glyph 6: Wave / Laguz-inspired water cascade rune
  [
    [-0.36, -0.82, -0.36, 0.82],
    [-0.36, -0.82, 0.48, -0.24],
    [0.48, -0.24, -0.36, 0.32],
    [0.06, 0.04, 0.50, 0.76],
  ],
  // Glyph 7: Sacred cross-diamond / Gebo-Ingwaz rune
  [
    [-0.56, -0.76, 0.56, 0.76],
    [0.56, -0.76, -0.56, 0.76],
    [0, -0.55, 0.40, 0],
    [0.40, 0, 0, 0.55],
    [0, 0.55, -0.40, 0],
    [-0.40, 0, 0, -0.55],
  ],
];

// Four classical alchemical elemental triangle glyphs in local [-1, 1] coords
const ELEMENT_TRIANGLES: ReadonlyArray<ReadonlyArray<Segment2D>> = [
  // 0: Fire (upward triangle)
  [
    [0, -0.85, 0.78, 0.65],
    [0.78, 0.65, -0.78, 0.65],
    [-0.78, 0.65, 0, -0.85],
  ],
  // 1: Water (downward triangle)
  [
    [-0.78, -0.65, 0.78, -0.65],
    [0.78, -0.65, 0, 0.85],
    [0, 0.85, -0.78, -0.65],
  ],
  // 2: Earth (downward triangle + horizontal bar)
  [
    [-0.78, -0.65, 0.78, -0.65],
    [0.78, -0.65, 0, 0.85],
    [0, 0.85, -0.78, -0.65],
    [-0.64, 0.25, 0.64, 0.25],
  ],
  // 3: Air (upward triangle + horizontal bar)
  [
    [0, -0.85, 0.78, 0.65],
    [0.78, 0.65, -0.78, 0.65],
    [-0.78, 0.65, 0, -0.85],
    [-0.64, -0.25, 0.64, -0.25],
  ],
];

function evalGlyphDist(
  px: number,
  py: number,
  cx: number,
  cy: number,
  scale: number,
  glyph: ReadonlyArray<Segment2D>,
): number {
  const lx = (px - cx) / scale;
  const ly = (py - cy) / scale;
  // Fast bounding-box rejection
  if (Math.abs(lx) > 1.35 || Math.abs(ly) > 1.35) return 1.0;
  let minDist = 1e9;
  for (let i = 0; i < glyph.length; i++) {
    const [ax, ay, bx, by] = glyph[i];
    const d = sdSegment(lx, ly, ax, ay, bx, by);
    if (d < minDist) minDist = d;
  }
  return minDist * scale;
}

function generateRuneNormal(): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = createCanvas2D(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // Step 1: Synthesize seamless floating-point stone engraving heightfield
  const height = new Float32Array(size * size);

  // Diagonal spandrel & border-side rune placements (symmetric, balanced sacred geometry)
  const spandrelRunes: ReadonlyArray<readonly [number, number, number, number]> = [
    // [cx, cy, scale, glyphIndex]
    [0.195, 0.195, 0.044, 0],
    [0.805, 0.195, 0.044, 1],
    [0.195, 0.805, 0.044, 2],
    [0.805, 0.805, 0.044, 3],
    // Subtle secondary cardinal flanking runes outside the grand seal
    [0.34, 0.145, 0.028, 4],
    [0.66, 0.145, 0.028, 5],
    [0.34, 0.855, 0.028, 6],
    [0.66, 0.855, 0.028, 7],
    [0.145, 0.34, 0.028, 5],
    [0.145, 0.66, 0.028, 4],
    [0.855, 0.34, 0.028, 7],
    [0.855, 0.66, 0.028, 6],
  ];

  // Four classical alchemical elemental triangles inside the central sacred seal
  const cardinalElements: ReadonlyArray<readonly [number, number, number, number]> = [
    [0.5, 0.278, 0.036, 0], // North: Fire
    [0.5, 0.722, 0.036, 1], // South: Water
    [0.278, 0.5, 0.036, 2], // West: Earth
    [0.722, 0.5, 0.036, 3], // East: Air
  ];

  const invSqrt2 = 0.70710678118;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Subtle periodic dressed-stone surface grain so flat faces catch authentic micro-lighting
      const stoneGrain =
        periodicFbm2D(u, v, 12, 12, 3, 5101, 0.55) * 0.022 +
        periodicNoise2D(u, v, 48, 48, 5209) * 0.011;
      let h = 1.0 + stoneGrain;

      // Toroidal coordinates centered on the tile corner (0, 0) for seamless corner rosettes & seams
      const cu = u > 0.5 ? u - 1.0 : u;
      const cv = v > 0.5 ? v - 1.0 : v;
      const cornerR = Math.hypot(cu, cv);
      const edgeU = Math.abs(cu);
      const edgeV = Math.abs(cv);

      // 1. Seamless stone tile joint seam right along u=0/1 and v=0/1
      h = carveGroove(h, Math.min(edgeU, edgeV), 0.011, 0.78);

      // 2. Interlocking architectural double border channels (masked cleanly outside corner rosettes)
      if (cornerR > 0.094) {
        const dFrameOuter = Math.min(Math.abs(edgeU - 0.048), Math.abs(edgeV - 0.048));
        const dFrameInner = Math.min(Math.abs(edgeU - 0.088), Math.abs(edgeV - 0.088));
        h = carveGroove(h, dFrameOuter, 0.0085, 0.62);
        h = carveGroove(h, dFrameInner, 0.0085, 0.62);

        // Geometric alchemical chevron/diamond frieze notches inside the 0.048..0.088 border band
        if (edgeU > 0.050 && edgeU < 0.086 && edgeV > 0.105) {
          const cellT = ((v * 16) % 1) - 0.5;
          const cellMid = (edgeU - 0.068) * 16;
          const dDiamond = (Math.abs(Math.abs(cellT) + Math.abs(cellMid) - 0.22) * invSqrt2) / 16;
          h = carveGroove(h, dDiamond, 0.0046, 0.44);
        }
        if (edgeV > 0.050 && edgeV < 0.086 && edgeU > 0.105) {
          const cellT = ((u * 16) % 1) - 0.5;
          const cellMid = (edgeV - 0.068) * 16;
          const dDiamond = (Math.abs(Math.abs(cellT) + Math.abs(cellMid) - 0.22) * invSqrt2) / 16;
          h = carveGroove(h, dDiamond, 0.0046, 0.44);
        }
      }

      // 3. Seamless Corner Medallion Rosette (fuses across all 4 tile corners!)
      if (cornerR < 0.115) {
        h = carveGroove(h, Math.abs(cornerR - 0.092), 0.009, 0.66);
        h = carveGroove(h, Math.abs(cornerR - 0.066), 0.0065, 0.48);
        // Rotated diamond boss inside corner medallion
        const cDiam = Math.abs(Math.abs(cu) + Math.abs(cv) - 0.064) * invSqrt2;
        h = carveGroove(h, cDiam, 0.0065, 0.52);
        // Center corner pin dimple
        h = carveGroove(h, cornerR, 0.016, 0.55);
      }

      // 4. Central Sacred Alchemical Seal & Elemental Octagram
      const du = u - 0.5;
      const dv = v - 0.5;
      const r = Math.hypot(du, dv);

      // Outer astrolabe double circle
      h = carveGroove(h, Math.abs(r - 0.345), 0.0095, 0.72);
      h = carveGroove(h, Math.abs(r - 0.300), 0.0085, 0.64);

      // 32 radial astrolabe compass graduations between r=0.300 and r=0.345
      if (r > 0.302 && r < 0.343) {
        const theta = Math.atan2(dv, du);
        const stepAngle = (Math.PI * 2) / 32;
        const nearestTick = Math.round(theta / stepAngle) * stepAngle;
        const arcDist = Math.abs(theta - nearestTick) * r;
        const tickIndex = wrapMod(Math.round(theta / stepAngle), 32);
        const isMajor = tickIndex % 4 === 0;
        if (isMajor || (r > 0.312 && r < 0.335)) {
          h = carveGroove(h, arcDist, isMajor ? 0.0065 : 0.0042, isMajor ? 0.56 : 0.36);
        }
      }

      // Inscribed 8-pointed Hermetic Octagram (two interlocking rotated squares)
      if (r < 0.306) {
        const dSq0 = sdBoxEdge(du, dv, 0.207, 0.207);
        const ru = (du + dv) * invSqrt2;
        const rv = (dv - du) * invSqrt2;
        const dSq45 = sdBoxEdge(ru, rv, 0.207, 0.207);
        h = carveGroove(h, dSq0, 0.0075, 0.58);
        h = carveGroove(h, dSq45, 0.0075, 0.58);
      }

      // Inner sanctuary rings
      h = carveGroove(h, Math.abs(r - 0.165), 0.0082, 0.65);
      h = carveGroove(h, Math.abs(r - 0.138), 0.0055, 0.44);

      // Central 4-point compass nexus diamond + jewel heart
      if (r < 0.135) {
        const dInnerDiam = Math.abs(Math.abs(du) + Math.abs(dv) - 0.105) * invSqrt2;
        const dInnerSq = sdBoxEdge(du, dv, 0.072, 0.072);
        h = carveGroove(h, dInnerDiam, 0.0068, 0.56);
        h = carveGroove(h, dInnerSq, 0.0052, 0.42);
        // Cardinal spokes into the nexus core
        const spokeX = Math.abs(dv);
        const spokeY = Math.abs(du);
        if (r > 0.026 && r < 0.134) {
          h = carveGroove(h, Math.min(spokeX, spokeY), 0.0048, 0.42);
        }
        h = carveGroove(h, Math.abs(r - 0.028), 0.0065, 0.54);
      }

      // 5. Four Cardinal Alchemical Element Triangles (Fire, Water, Earth, Air)
      for (let i = 0; i < cardinalElements.length; i++) {
        const [cx, cy, sc, idxGlyph] = cardinalElements[i];
        const d = evalGlyphDist(u, v, cx, cy, sc, ELEMENT_TRIANGLES[idxGlyph]);
        if (d < 0.0072) {
          h = carveGroove(h, d, 0.0072, 0.64);
        }
      }

      // 6. Carved Geometric Runes in diagonal spandrels & border flanks
      for (let i = 0; i < spandrelRunes.length; i++) {
        const [cx, cy, sc, idxGlyph] = spandrelRunes[i];
        const d = evalGlyphDist(u, v, cx, cy, sc, RUNE_GLYPHS[idxGlyph]);
        const gw = sc > 0.035 ? 0.0072 : 0.0055;
        const gd = sc > 0.035 ? 0.64 : 0.52;
        if (d < gw) {
          h = carveGroove(h, d, gw, gd);
        }
      }

      // Fine chiseled concentric corner accent arcs in the spandrels
      if (r > 0.365 && r < 0.405) {
        h = carveGroove(h, Math.abs(r - 0.382), 0.005, 0.38);
      }

      height[row + x] = h;
    }
  }

  // Step 2: Periodic 3x3 Sobel Filter -> OpenGL Tangent-Space Normal Map
  // Convention verification (Three.js CanvasTexture flipY = true):
  //   +x in canvas = +u in UV => dH/du = +gx
  //   +y in canvas = -v in UV => dH/dv = -gy
  //   Outward normal N = normalize(-dH/du, -dH/dv, 1) = normalize(-gx * s, +gy * s, 1)
  const normalStrength = 2.65;

  for (let y = 0; y < size; y++) {
    const ym = y === 0 ? size - 1 : y - 1;
    const yp = y === size - 1 ? 0 : y + 1;
    const rowM = ym * size;
    const row0 = y * size;
    const rowP = yp * size;

    for (let x = 0; x < size; x++) {
      const xm = x === 0 ? size - 1 : x - 1;
      const xp = x === size - 1 ? 0 : x + 1;

      const tl = height[rowM + xm];
      const tc = height[rowM + x];
      const tr = height[rowM + xp];
      const ml = height[row0 + xm];
      const mr = height[row0 + xp];
      const bl = height[rowP + xm];
      const bc = height[rowP + x];
      const br = height[rowP + xp];

      const gx = tr + 2 * mr + br - (tl + 2 * ml + bl);
      const gy = bl + 2 * bc + br - (tl + 2 * tc + tr);

      let nx = -gx * normalStrength;
      let ny = gy * normalStrength;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (row0 + x) * 4;
      data[idx] = clamp(Math.round((nx * 0.5 + 0.5) * 255), 0, 255);
      data[idx + 1] = clamp(Math.round((ny * 0.5 + 0.5) * 255), 0, 255);
      data[idx + 2] = clamp(Math.round((nz * 0.5 + 0.5) * 255), 0, 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return finalizeTexture(canvas, { repeat: true, srgb: false, anisotropy: 8 });
}

// ---------------------------------------------------------------------------
// 9. leafAlpha (256x256): Graceful Pointed Botanical Leaf with Midrib, Veins & Serrations
// ---------------------------------------------------------------------------

function generateLeafAlpha(): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = createCanvas2D(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // Vertical botanical leaf: graceful petiole at bottom (y=0.95..0.84), acuminate tip at top (y=0.06)
  const yBase = 0.855;
  const yTip = 0.065;
  const bladeSpan = yBase - yTip;

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    // t = 0 at leaf base, t = 1 at pointed tip
    const t = (yBase - v) / bladeSpan;

    // Gentle organic S-grace curvature along central midrib
    const tClamped = clamp01(t);
    const spineX =
      0.5 +
      0.032 * Math.sin(tClamped * Math.PI * 1.15 - 0.25) * Math.sin(tClamped * Math.PI) +
      (t < 0 ? 0.018 * Math.pow(-t * 8, 1.35) : 0);

    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const idx = (y * size + x) * 4;
      const dx = u - spineX;
      const absDx = Math.abs(dx);

      let mask = 0;
      let veinGlow = 0;

      // Slender curved botanical petiole (stem) at the base
      if (v >= yBase - 0.025 && v <= 0.955) {
        const stemT = clamp01((v - (yBase - 0.025)) / (0.955 - (yBase - 0.025)));
        const stemHalfW = lerp(0.017, 0.0085, stemT);
        const stemMask =
          smoothstep(stemHalfW + 0.008, stemHalfW - 0.004, absDx) *
          smoothstep(0.96, 0.94, v);
        if (stemMask > mask) {
          mask = stemMask;
          veinGlow = 0.88;
        }
      }

      // Pointed graceful lanceolate leaf blade with fine botanical margin serrations
      if (t >= -0.015 && t <= 1.015) {
        const tc = clamp01(t);
        // Graceful slender botanical silhouette tapering into a crisp acuminate point
        const arch = Math.sin(Math.pow(tc, 0.68) * Math.PI);
        const tipPinch = 1.0 - 0.38 * Math.pow(tc, 2.2);
        const baseHalfW = 0.245 * Math.pow(Math.max(0, arch), 0.95) * tipPinch;

        // Asymmetric forward-pointing fine botanical sawtooth serrations along margin
        const toothCount = 14;
        const toothPhase = (tc * toothCount) % 1;
        // Sharp forward-tilted serrated tooth pointing toward the leaf tip
        const toothShape =
          Math.pow(toothPhase, 0.36) * (1.0 - Math.pow(toothPhase, 5.0));
        const serrationEnv =
          smoothstep(0.08, 0.22, tc) * smoothstep(0.92, 0.72, tc);
        const halfW = baseHalfW + 0.024 * serrationEnv * toothShape;

        const distEdge = absDx - halfW;
        const tipFade = smoothstep(-0.01, 0.018, t) * smoothstep(1.01, 0.988, t);
        const bladeMask = smoothstep(0.0085, -0.0055, distEdge) * tipFade;

        if (bladeMask > mask) {
          mask = bladeMask;

          // Delicate central midrib tapering toward the pointed tip
          const midribW = lerp(0.015, 0.0028, Math.pow(tc, 0.7));
          const midrib = smoothstep(midribW * 1.4, midribW * 0.25, absDx);

          // Gracefully arched pinnate secondary veins curving from midrib toward serrated teeth
          const uFrac = halfW > 0.005 ? clamp01(absDx / halfW) : 0;
          const veinCurve = tc - 0.24 * Math.pow(uFrac, 1.35) * (0.45 + 0.65 * (1.0 - tc));
          const veinOsc = Math.abs(((veinCurve * 8.5) % 1 + 1) % 1 - 0.5);
          const secVeinWidth = lerp(0.085, 0.032, uFrac);
          const secVein =
            smoothstep(secVeinWidth, 0.0, veinOsc) *
            smoothstep(0.04, 0.14, tc) *
            smoothstep(0.95, 0.78, tc) *
            (1.0 - uFrac * 0.72) *
            smoothstep(0.01, 0.09, uFrac);

          // Subtle organic lamina light variation (slight dome across blade halves)
          const laminaShade = 0.84 + 0.05 * Math.sin(uFrac * Math.PI);
          veinGlow = clamp(laminaShade + midrib * 0.16 + secVein * 0.11, 0.80, 1.0);
        }
      }

      if (mask <= 0.002) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
      } else {
        // High RGB luminance (0.80..1.0) inside blade ensures razor-crisp alphaMap (.g) AND rich tinted map
        const rgb = Math.round(clamp01(veinGlow * smoothstep(0.0, 0.32, mask)) * 255);
        data[idx] = rgb;
        data[idx + 1] = rgb;
        data[idx + 2] = rgb;
        data[idx + 3] = Math.round(clamp01(mask) * 255);
      }
    }
  }

  ctx.putImageData(img, 0, 0);
  return finalizeTexture(canvas, { repeat: false, srgb: false, anisotropy: 4 });
}

// ---------------------------------------------------------------------------
// 10. featherAlpha (256x256): Exquisite Bird Feather with Rachis & Separated Barbs
// ---------------------------------------------------------------------------

function generateFeatherAlpha(): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = createCanvas2D(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // Natural bird-feather vane splits (organic V-notches cutting cleanly along barb grain)
  // [side (-1 left / +1 right), barbPos t, notchWidth, notchStartU (0..1 from rachis)]
  const splits: ReadonlyArray<readonly [number, number, number, number]> = [
    [1, 0.24, 0.030, 0.34],
    [1, 0.49, 0.025, 0.44],
    [1, 0.73, 0.022, 0.50],
    [-1, 0.31, 0.028, 0.38],
    [-1, 0.59, 0.024, 0.46],
    [-1, 0.79, 0.019, 0.54],
  ];

  const yQuillEnd = 0.945;
  const yVaneBase = 0.815;
  const yTip = 0.055;
  const vaneSpan = yVaneBase - yTip;

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    // s = 0 at quill bottom, 1 at feather apex
    const s = clamp01((yQuillEnd - v) / (yQuillEnd - yTip));
    // Graceful aerodynamic arc of the central rachis (shaft)
    const rachisX = 0.5 + 0.058 * Math.sin(s * Math.PI * 0.94 - 0.12) - 0.028 * s;

    // t = 0 at vane base, 1 at plume tip
    const t = (yVaneBase - v) / vaneSpan;

    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const idx = (y * size + x) * 4;
      const dx = u - rachisX;
      const absDx = Math.abs(dx);
      const side = dx >= 0 ? 1 : -1;

      let alpha = 0;
      let lum = 0.90;

      // 1. Central tapered rachis (quill + hollow shaft running full length)
      if (v >= yTip + 0.01 && v <= yQuillEnd) {
        const rachisHalfW = lerp(0.0145, 0.0024, Math.pow(s, 0.72));
        const shaftMask =
          smoothstep(rachisHalfW + 0.0055, rachisHalfW - 0.002, absDx) *
          smoothstep(yQuillEnd + 0.008, yQuillEnd - 0.01, v) *
          smoothstep(yTip, yTip + 0.025, v);
        if (shaftMask > alpha) {
          alpha = shaftMask;
          // Subtle cylindrical sheen highlight down the ivory rachis
          lum = 1.0 - 0.08 * clamp01(absDx / Math.max(0.001, rachisHalfW));
        }
      }

      // 2. Asymmetric aerodynamic vane with swept fine barbs, splits & downy base fluff
      if (t >= -0.08 && t <= 1.02) {
        const tc = clamp01(t);

        // Narrower leading-edge left vane, fuller gracefully arched trailing-edge right vane
        const envLeft = 0.165 * Math.pow(Math.sin(Math.pow(tc, 0.74) * Math.PI), 0.82);
        const envRight = 0.242 * Math.pow(Math.sin(Math.pow(tc, 0.68) * Math.PI), 0.74);
        const vaneMaxW = side > 0 ? envRight : envLeft;

        // Barbs sweep diagonally upward & outward from the rachis
        const sweepSlope = side > 0 ? 0.46 : 0.52;
        const barbRootT = t - sweepSlope * Math.pow(absDx, 0.90) * (1.06 - 0.32 * tc);

        // Well-resolved anti-aliased barb frequency (54 barbs — zero aliasing/moiré at 256px)
        const barbFreq = 54;
        const barbIndex = Math.floor(barbRootT * barbFreq);
        const barbJitter =
          (hash2Float(barbIndex, side > 0 ? 17 : 53, 6101) - 0.5) * 0.022;
        const effectiveW = Math.max(0, vaneMaxW + barbJitter * smoothstep(0.06, 0.24, tc));

        if (effectiveW > 0.004 && absDx <= effectiveW + 0.020 && barbRootT > -0.03 && barbRootT < 1.03) {
          const uVane = absDx / Math.max(0.001, effectiveW);

          // Crisp individual separated barb filaments
          const barbPhase = barbRootT * barbFreq;
          const barbWave = 0.5 + 0.5 * Math.sin(barbPhase * Math.PI * 2);

          // Silky interlocked vane near rachis, gracefully fanning into separated barbs toward rim & downy base
          const tipSep = smoothstep(0.58, 0.95, uVane);
          const fluffZone = (1.0 - smoothstep(0.03, 0.17, tc)) * smoothstep(0.06, 0.42, uVane);
          const separation = clamp01(tipSep * 0.88 + fluffZone * 0.78);

          // Smooth filament separation threshold
          const filamentThreshold = lerp(0.06, 0.54, separation);
          const filamentMask = smoothstep(
            filamentThreshold - 0.18,
            filamentThreshold + 0.22,
            barbWave,
          );

          // Crisp vane outer edge envelope
          const outerEdge = smoothstep(1.03, 0.84, uVane);
          const apexSoft = smoothstep(1.01, 0.94, tc) * smoothstep(-0.02, 0.06, t);
          let vaneMask = outerEdge * apexSoft * lerp(1.0, filamentMask, clamp01(separation * 1.1));

          // Carve crisp natural V-notches (vane splits) aligned with barb sweep direction
          for (let i = 0; i < splits.length; i++) {
            const [sSide, sPos, sWidth, sStartU] = splits[i];
            if (sSide !== side) continue;
            if (uVane > sStartU) {
              const splitDepth = clamp01((uVane - sStartU) / (1.0 - sStartU));
              const halfGap = sWidth * (0.18 + 0.82 * splitDepth);
              const distFromSplit = Math.abs(barbRootT - sPos);
              const notchKeep = smoothstep(halfGap * 0.55, halfGap * 1.35, distFromSplit);
              vaneMask *= notchKeep;
            }
          }

          if (vaneMask > alpha) {
            alpha = vaneMask;
            // Silky subtle barb-to-barb iridescence / shading (0.80..0.96)
            const barbSheen = 0.84 + 0.11 * barbWave - 0.06 * uVane;
            lum = clamp(barbSheen, 0.78, 0.97);
          }
        }
      }

      if (alpha <= 0.003) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
      } else {
        const rgb = Math.round(clamp01(lum * smoothstep(0.0, 0.28, alpha)) * 255);
        data[idx] = rgb;
        data[idx + 1] = rgb;
        data[idx + 2] = rgb;
        data[idx + 3] = Math.round(clamp01(alpha) * 255);
      }
    }
  }

  ctx.putImageData(img, 0, 0);
  return finalizeTexture(canvas, { repeat: false, srgb: false, anisotropy: 4 });
}

// ---------------------------------------------------------------------------
// 11. causticTile (512x512, tileable): Seamless Bright Refracted Caustic Web
// ---------------------------------------------------------------------------

function generateCausticTile(): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = createCanvas2D(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // Multi-layer periodic Voronoi cellular networks for authentic refracted water caustics
  const vorA = createPeriodicVoronoiGrid(7, 7, 7103, 0.90);
  const vorB = createPeriodicVoronoiGrid(11, 11, 7247, 0.88);
  const vorC = createPeriodicVoronoiGrid(17, 17, 7393, 0.86);

  const sA: VoronoiSample = { f1: 0, f2: 0, f3: 0, edge: 0, cellId: 0, dx: 0, dy: 0 };
  const sB: VoronoiSample = { f1: 0, f2: 0, f3: 0, edge: 0, cellId: 0, dx: 0, dy: 0 };
  const sC: VoronoiSample = { f1: 0, f2: 0, f3: 0, edge: 0, cellId: 0, dx: 0, dy: 0 };

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (row + x) * 4;

      // Smooth periodic optical wave-surface refraction distortion (100% seamless!)
      const du1 = periodicNoise2D(u, v, 4, 4, 7507) * 0.044 +
        periodicNoise2D(u, v, 8, 8, 7561) * 0.014;
      const dv1 = periodicNoise2D(u, v, 4, 4, 7603) * 0.044 +
        periodicNoise2D(u, v, 8, 8, 7673) * 0.014;

      const du2 = periodicNoise2D(u, v, 5, 5, 7727) * 0.036;
      const dv2 = periodicNoise2D(u, v, 5, 5, 7793) * 0.036;

      samplePeriodicVoronoi(vorA, u + du1, v + dv1, sA);
      samplePeriodicVoronoi(vorB, u - du2 + 0.37, v + dv2 + 0.61, sB);
      samplePeriodicVoronoi(vorC, u + du1 * 0.6 + 0.19, v - dv1 * 0.6 + 0.43, sC);

      // Sharp glowing refracted filaments + radiant soft caustic bloom skirt
      const filA =
        0.55 * Math.exp(-sA.edge * 11.0) +
        0.85 * Math.exp(-sA.edge * 28.0);
      const filB =
        0.48 * Math.exp(-sB.edge * 13.0) +
        0.72 * Math.exp(-sB.edge * 32.0);
      const filC = 0.55 * Math.exp(-sC.edge * 18.0);

      // Blazing triple-junction focal cusps where refracted water rays converge
      const cuspA = Math.exp(-(sA.f3 - sA.f1) * 11.5);
      const cuspB = Math.exp(-(sB.f3 - sB.f1) * 13.5);

      // Optical superposition + constructive interference at web intersections
      const energy =
        filA * 0.58 +
        filB * 0.34 +
        filC * 0.14 +
        cuspA * 0.44 +
        cuspB * 0.24 +
        filA * filB * 0.72;

      // High-contrast crisp optical curve: deep dark tranquil cells, brilliant luminous caustic web
      const caustic = clamp01(Math.pow(clamp01(energy * 0.78), 1.32));

      const rgb = ditherByte(caustic, x, y, 7907);
      // Alpha tracks bright web cleanly so additive, alpha-blended, and single-channel (.r) usage all shine
      const alpha = ditherByte(Math.pow(caustic, 0.42), x, y, 7993);

      data[idx] = rgb;
      data[idx + 1] = rgb;
      data[idx + 2] = rgb;
      data[idx + 3] = alpha;
    }
  }

  ctx.putImageData(img, 0, 0);
  return finalizeTexture(canvas, { repeat: true, srgb: false, anisotropy: 8 });
}

// ---------------------------------------------------------------------------
// Public Factory: createProceduralTextures
// ---------------------------------------------------------------------------

export function createProceduralTextures(): ProceduralTextures {
  const softGlow = generateSoftGlow();
  const spark = generateSpark();
  const smokePuff = generateSmokePuff();
  const cloudPuff = generateCloudPuff();
  const { rockAlbedo, rockBump, rockRoughness } = generateRockSuite();
  const runeNormal = generateRuneNormal();
  const leafAlpha = generateLeafAlpha();
  const featherAlpha = generateFeatherAlpha();
  const causticTile = generateCausticTile();

  const allTextures: THREE.CanvasTexture[] = [
    softGlow,
    spark,
    smokePuff,
    cloudPuff,
    rockAlbedo,
    rockBump,
    rockRoughness,
    runeNormal,
    leafAlpha,
    featherAlpha,
    causticTile,
  ];

  return {
    softGlow,
    spark,
    smokePuff,
    cloudPuff,
    rockAlbedo,
    rockBump,
    rockRoughness,
    runeNormal,
    leafAlpha,
    featherAlpha,
    causticTile,
    dispose(): void {
      for (const tex of allTextures) {
        tex.dispose();
      }
    },
  };
}
