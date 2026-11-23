import * as THREE from 'three';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';

// ---------------------------------------------------------------------------
// Deterministic pseudo-noise helpers for procedural marble & brushed textures
// ---------------------------------------------------------------------------

function fract(x: number): number {
  return x - Math.floor(x);
}

function hash2D(ix: number, iy: number, period: number): number {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  return fract(Math.sin(px * 127.1 + py * 311.7) * 43758.5453123);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function periodicValueNoise(u: number, v: number, period: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const n00 = hash2D(ix, iy, period);
  const n10 = hash2D(ix + 1, iy, period);
  const n01 = hash2D(ix, iy + 1, period);
  const n11 = hash2D(ix + 1, iy + 1, period);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function periodicFbm(u: number, v: number, basePeriod: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += periodicValueNoise(u, v, period) * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

// ---------------------------------------------------------------------------
// Procedural Texture Generators (all cleanly disposed in module.dispose())
// ---------------------------------------------------------------------------

interface AlabasterTextures {
  albedo: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
}

function createAlabasterTextures(anisotropy: number): AlabasterTextures {
  const size = 512;

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const albedoCtx = albedoCanvas.getContext('2d')!;
  const albedoImg = albedoCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d')!;
  const roughImg = roughCtx.createImageData(size, size);

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d')!;
  const bumpImg = bumpCtx.createImageData(size, size);

  const aData = albedoImg.data;
  const rData = roughImg.data;
  const bData = bumpImg.data;

  const twoPi = Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const warpX = periodicFbm(u + 0.17, v + 0.43, 4, 4);
      const warpY = periodicFbm(u + 0.61, v + 0.19, 4, 4);
      const cloud = periodicFbm(u + warpX * 0.18, v + warpY * 0.18, 6, 4);
      const fine = periodicValueNoise(u, v, 32);

      // Periodic diagonal marble veins (seamless across U and V)
      const phase1 = twoPi * (u * 2.0 + v * 1.0) + warpX * 5.2 + cloud * 2.8;
      const vein1 = Math.pow(1.0 - Math.abs(Math.sin(phase1)), 7.0);

      const phase2 = twoPi * (u * 1.0 - v * 3.0) + warpY * 4.6 - cloud * 2.4;
      const vein2 = Math.pow(1.0 - Math.abs(Math.sin(phase2)), 10.0);

      // Moonlit silver-slate alabaster marble base with crisp mineral veining
      let r = 204 + (cloud - 0.5) * 20 + (fine - 0.5) * 7;
      let g = 214 + (cloud - 0.5) * 19 + (fine - 0.5) * 7;
      let b = 226 + (cloud - 0.5) * 16 + (fine - 0.5) * 6;

      // Distinct cool slate-silver primary veins
      r -= vein1 * 58;
      g -= vein1 * 48;
      b -= vein1 * 34;

      // Subtle antique pearl-bronze secondary veins
      r -= vein2 * 22;
      g -= vein2 * 26;
      b -= vein2 * 36;

      aData[idx] = Math.max(0, Math.min(255, Math.round(r)));
      aData[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      aData[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      aData[idx + 3] = 255;

      // Roughness multiplier around 0.88..1.0 (paired with material.roughness = 0.38 -> ~0.34..0.38)
      const roughVal = Math.round(
        Math.max(185, Math.min(255, 242 - vein1 * 28 - vein2 * 16 + (fine - 0.5) * 16))
      );
      rData[idx] = roughVal;
      rData[idx + 1] = roughVal;
      rData[idx + 2] = roughVal;
      rData[idx + 3] = 255;

      // Subtle mineral relief bump
      const bumpVal = Math.round(
        Math.max(0, Math.min(255, 134 - vein1 * 42 - vein2 * 24 + (cloud - 0.5) * 26 + (fine - 0.5) * 18))
      );
      bData[idx] = bumpVal;
      bData[idx + 1] = bumpVal;
      bData[idx + 2] = bumpVal;
      bData[idx + 3] = 255;
    }
  }

  albedoCtx.putImageData(albedoImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);

  const configure = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 3);
    tex.anisotropy = anisotropy;
    if (isColor) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    tex.needsUpdate = true;
    return tex;
  };

  return {
    albedo: configure(albedoCanvas, true),
    roughness: configure(roughCanvas, false),
    bump: configure(bumpCanvas, false),
  };
}

interface BrushedMetalTextures {
  roughness: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
}

function createBrushedMetalTextures(anisotropy: number): BrushedMetalTextures {
  const w = 1024;
  const h = 256;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = w;
  roughCanvas.height = h;
  const roughCtx = roughCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bumpCtx = bumpCanvas.getContext('2d')!;

  // Base smooth satin-brushed foundation
  roughCtx.fillStyle = '#e8e8e8';
  roughCtx.fillRect(0, 0, w, h);

  bumpCtx.fillStyle = '#808080';
  bumpCtx.fillRect(0, 0, w, h);

  // Circumferential brushed titanium micro-grain lines (seamless horizontally)
  for (let row = 0; row < h; row++) {
    const streakSeed = fract(Math.sin(row * 91.73 + 13.1) * 43758.5453);
    const streak2 = fract(Math.sin(row * 27.41 + 3.7) * 19283.1234);
    const delta = (streakSeed - 0.5) * 28 + (streak2 - 0.5) * 14;

    const rGray = Math.max(195, Math.min(255, Math.round(234 + delta)));
    roughCtx.fillStyle = `rgb(${rGray},${rGray},${rGray})`;
    roughCtx.fillRect(0, row, w, 1);

    const bGray = Math.max(108, Math.min(148, Math.round(128 + delta * 0.55)));
    bumpCtx.fillStyle = `rgb(${bGray},${bGray},${bGray})`;
    bumpCtx.fillRect(0, row, w, 1);
  }

  // Twin precision-machined equatorial hairline channels & astrolabe vernier degree ticks
  const drawEngravedLine = (yPos: number, thickness: number, depth: number): void => {
    const bVal = Math.max(16, Math.round(128 - depth));
    bumpCtx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
    bumpCtx.fillRect(0, yPos - thickness * 0.5, w, thickness);

    const rVal = Math.min(255, Math.round(236 + depth * 0.2));
    roughCtx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
    roughCtx.fillRect(0, yPos - thickness * 0.5, w, thickness);
  };

  drawEngravedLine(h * 0.22, 2.0, 56);
  drawEngravedLine(h * 0.78, 2.0, 56);
  drawEngravedLine(h * 0.5, 1.5, 42);

  // 72 circumferential vernier graduation ticks around the ring
  const tickCount = 72;
  for (let i = 0; i < tickCount; i++) {
    const xPos = (i / tickCount) * w;
    const isCardinal = i % 18 === 0;
    const isMajor = i % 9 === 0;
    const isMedium = i % 3 === 0;

    const tickH = isCardinal ? h * 0.44 : isMajor ? h * 0.34 : isMedium ? h * 0.22 : h * 0.13;
    const tickW = isCardinal ? 3.2 : isMajor ? 2.2 : 1.4;
    const yStart = (h - tickH) * 0.5;

    bumpCtx.fillStyle = isCardinal ? '#242424' : '#404040';
    bumpCtx.fillRect(xPos - tickW * 0.5, yStart, tickW, tickH);

    roughCtx.fillStyle = '#ffffff';
    roughCtx.fillRect(xPos - tickW * 0.5, yStart, tickW, tickH);

    // Delicate engraved diamond glyph at the 8 compass octants
    if (isMajor) {
      bumpCtx.save();
      bumpCtx.translate(xPos, h * 0.5);
      bumpCtx.rotate(Math.PI * 0.25);
      bumpCtx.strokeStyle = '#202020';
      bumpCtx.lineWidth = 1.6;
      const dSize = isCardinal ? 11 : 7;
      bumpCtx.strokeRect(-dSize * 0.5, -dSize * 0.5, dSize, dSize);
      bumpCtx.restore();
    }
  }

  const configure = (canvas: HTMLCanvasElement): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = anisotropy;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    roughness: configure(roughCanvas),
    bump: configure(bumpCanvas),
  };
}

interface CompassTextures {
  albedo: THREE.CanvasTexture;
  emissive: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
}

function createCompassTextures(anisotropy: number): CompassTextures {
  const size = 1024;
  const cx = size * 0.5;
  const cy = size * 0.5;
  const R = size * 0.492;

  const makeCanvas = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    return [canvas, canvas.getContext('2d')!];
  };

  const [albedoCanvas, aCtx] = makeCanvas();
  const [emissiveCanvas, eCtx] = makeCanvas();
  const [bumpCanvas, bCtx] = makeCanvas();
  const [roughCanvas, rCtx] = makeCanvas();

  // 1. Base honed moonlit silver-slate alabaster radial deck (rich contrast under ACES)
  const baseGrad = aCtx.createRadialGradient(cx, cy, R * 0.08, cx, cy, R);
  baseGrad.addColorStop(0.0, '#9ab8d4');
  baseGrad.addColorStop(0.18, '#a6bcd2');
  baseGrad.addColorStop(0.45, '#afc3d8');
  baseGrad.addColorStop(0.76, '#9cb2ca');
  baseGrad.addColorStop(0.92, '#88a0bc');
  baseGrad.addColorStop(1.0, '#7890ad');
  aCtx.fillStyle = baseGrad;
  aCtx.fillRect(0, 0, size, size);

  // Subtle marble tonal rings & radial cloud veining on the alabaster deck
  for (let i = 0; i < 42; i++) {
    const ang = (i / 42) * Math.PI * 2;
    const wave = Math.sin(i * 3.7) * 0.5 + 0.5;
    aCtx.strokeStyle =
      i % 2 === 0 ? `rgba(88, 114, 146, ${0.14 + wave * 0.08})` : `rgba(154, 140, 116, ${0.09 + wave * 0.05})`;
    aCtx.lineWidth = 2 + wave * 5;
    aCtx.beginPath();
    aCtx.moveTo(cx + Math.cos(ang) * R * 0.19, cy + Math.sin(ang) * R * 0.19);
    aCtx.quadraticCurveTo(
      cx + Math.cos(ang + 0.25) * R * 0.56,
      cy + Math.sin(ang + 0.25) * R * 0.56,
      cx + Math.cos(ang + 0.08) * R * 0.96,
      cy + Math.sin(ang + 0.08) * R * 0.96
    );
    aCtx.stroke();
  }

  // Emissive starts pitch black (only engraved inlay grooves glow)
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);

  // Bump starts neutral mid-grey
  bCtx.fillStyle = '#888888';
  bCtx.fillRect(0, 0, size, size);

  // Roughness starts at satin alabaster (~0.95 multiplier -> 0.36 effective)
  rCtx.fillStyle = '#ececec';
  rCtx.fillRect(0, 0, size, size);

  // Subtle recessed cool silver astrolabe band rings in albedo & roughness
  const drawDeckBand = (rInner: number, rOuter: number, fillAlbedo: string, fillRough: string): void => {
    const mid = (rInner + rOuter) * 0.5;
    const width = rOuter - rInner;
    aCtx.strokeStyle = fillAlbedo;
    aCtx.lineWidth = width;
    aCtx.beginPath();
    aCtx.arc(cx, cy, mid, 0, Math.PI * 2);
    aCtx.stroke();

    rCtx.strokeStyle = fillRough;
    rCtx.lineWidth = width;
    rCtx.beginPath();
    rCtx.arc(cx, cy, mid, 0, Math.PI * 2);
    rCtx.stroke();
  };

  drawDeckBand(R * 0.84, R * 0.965, 'rgba(92, 116, 145, 0.45)', '#b6b6b6');
  drawDeckBand(R * 0.505, R * 0.545, 'rgba(98, 122, 150, 0.36)', '#bcbcbc');
  drawDeckBand(R * 0.205, R * 0.275, 'rgba(84, 122, 154, 0.40)', '#b0b0b0');

  // Helper to engrave synchronized glowing grooves across all 4 maps
  const strokeGroove = (
    drawPath: (ctx: CanvasRenderingContext2D) => void,
    lineWidth: number,
    albedoColor: string,
    emissiveColor: string,
    glowWidth: number,
    bumpDepth = '#262626'
  ): void => {
    aCtx.strokeStyle = albedoColor;
    aCtx.lineWidth = lineWidth;
    aCtx.beginPath();
    drawPath(aCtx);
    aCtx.stroke();

    bCtx.strokeStyle = bumpDepth;
    bCtx.lineWidth = lineWidth + 1.2;
    bCtx.beginPath();
    drawPath(bCtx);
    bCtx.stroke();

    rCtx.strokeStyle = '#606060';
    rCtx.lineWidth = lineWidth + 1.0;
    rCtx.beginPath();
    drawPath(rCtx);
    rCtx.stroke();

    // Soft outer halo in emissive + crisp bright core
    if (glowWidth > 0) {
      eCtx.save();
      eCtx.strokeStyle = emissiveColor;
      eCtx.globalAlpha = 0.34;
      eCtx.lineWidth = glowWidth;
      eCtx.beginPath();
      drawPath(eCtx);
      eCtx.stroke();

      eCtx.globalAlpha = 0.95;
      eCtx.lineWidth = Math.max(1.2, lineWidth * 0.85);
      eCtx.beginPath();
      drawPath(eCtx);
      eCtx.stroke();
      eCtx.restore();
    }
  };

  // 2. Concentric Celestial Astrolabe Rings
  const ringRadii: readonly [number, number, string, number][] = [
    [0.972, 3.0, '#8feaff', 9],
    [0.952, 1.6, '#bceeff', 5],
    [0.842, 2.8, '#8be8ff', 8],
    [0.818, 1.4, '#b8d8ff', 4],
    [0.735, 1.8, '#a4e8ff', 5],
    [0.545, 2.2, '#92eaff', 7],
    [0.505, 1.5, '#c2d8ff', 4],
    [0.278, 2.2, '#9ceeff', 7],
    [0.205, 2.6, '#d0f8ff', 10],
  ];

  for (let i = 0; i < ringRadii.length; i++) {
    const [radFrac, lw, glowCol, gw] = ringRadii[i];
    const rad = R * radFrac;
    strokeGroove(
      (ctx) => ctx.arc(cx, cy, rad, 0, Math.PI * 2),
      lw,
      '#84a6c4',
      glowCol,
      gw
    );
  }

  // 3. Swirling Aerodynamic Wind-Current Spiral Filigree in the middle astrolabe zone
  // (Sweeps counter-clockwise in world XZ to harmonize with the 3D fluted perimeter vanes)
  const spiralCount = 8;
  for (let i = 0; i < spiralCount; i++) {
    const baseAngle = (i / spiralCount) * Math.PI * 2 + Math.PI / 8;
    strokeGroove(
      (ctx) => {
        const steps = 28;
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const rCur = R * (0.31 + t * 0.49);
          const aCur = baseAngle - Math.pow(t, 1.25) * 0.56;
          const px = cx + Math.cos(aCur) * rCur;
          const py = cy + Math.sin(aCur) * rCur;
          if (s === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
      },
      1.6,
      '#92b4d0',
      i % 2 === 0 ? '#7fe6ff' : '#a8c2ff',
      4.5,
      '#404040'
    );
  }

  // 4. Precision Celestial Degree Graduations around the perimeter ring
  const totalTicks = 144; // every 2.5 degrees
  for (let i = 0; i < totalTicks; i++) {
    const ang = (i / totalTicks) * Math.PI * 2;
    const isCardinal = i % 36 === 0;
    const isIntercardinal = i % 18 === 0;
    const isMajor = i % 6 === 0; // every 15 deg
    const isMedium = i % 2 === 0; // every 5 deg

    const rOuter = R * 0.952;
    const rInner = isCardinal
      ? R * 0.842
      : isIntercardinal
      ? R * 0.858
      : isMajor
      ? R * 0.882
      : isMedium
      ? R * 0.908
      : R * 0.928;

    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);

    const lw = isCardinal ? 3.2 : isIntercardinal ? 2.4 : isMajor ? 1.8 : 1.1;
    const glow = isCardinal ? '#d8f9ff' : isIntercardinal ? '#9ceeff' : isMajor ? '#7adfff' : '#58a8c8';
    const gw = isCardinal ? 8 : isIntercardinal ? 6 : isMajor ? 3.5 : 0;

    strokeGroove(
      (ctx) => {
        ctx.moveTo(cx + cosA * rInner, cy + sinA * rInner);
        ctx.lineTo(cx + cosA * rOuter, cy + sinA * rOuter);
      },
      lw,
      isMajor ? '#6d92b4' : '#95b1ca',
      glow,
      gw,
      isMajor ? '#282828' : '#555555'
    );

    // Subtle inlaid compass diamond dots at 15-degree stations
    if (isMajor && !isIntercardinal) {
      const dr = R * 0.862;
      const dx = cx + cosA * dr;
      const dy = cy + sinA * dr;
      aCtx.fillStyle = '#7ea6c8';
      aCtx.beginPath();
      aCtx.arc(dx, dy, 2.6, 0, Math.PI * 2);
      aCtx.fill();

      eCtx.fillStyle = '#9ceeff';
      eCtx.beginPath();
      eCtx.arc(dx, dy, 3.0, 0, Math.PI * 2);
      eCtx.fill();
    }
  }

  // 5. Split-Facet 16-Point Celestial Wind-Rose Star
  const drawSplitStarPoints = (
    count: number,
    angleOffset: number,
    outerFrac: number,
    shoulderFrac: number,
    shoulderHalfAngle: number,
    lightHalfColor: string,
    darkHalfColor: string,
    glowColor: string,
    glowWidth: number
  ): void => {
    const rTip = R * outerFrac;
    const rShoulder = R * shoulderFrac;
    const rRoot = R * 0.19;

    for (let i = 0; i < count; i++) {
      const a = angleOffset + (i / count) * Math.PI * 2;
      const tipX = cx + Math.cos(a) * rTip;
      const tipY = cy + Math.sin(a) * rTip;
      const rootX = cx + Math.cos(a) * rRoot;
      const rootY = cy + Math.sin(a) * rRoot;
      const leftX = cx + Math.cos(a - shoulderHalfAngle) * rShoulder;
      const leftY = cy + Math.sin(a - shoulderHalfAngle) * rShoulder;
      const rightX = cx + Math.cos(a + shoulderHalfAngle) * rShoulder;
      const rightY = cy + Math.sin(a + shoulderHalfAngle) * rShoulder;

      // Left facet
      aCtx.fillStyle = lightHalfColor;
      aCtx.beginPath();
      aCtx.moveTo(rootX, rootY);
      aCtx.lineTo(leftX, leftY);
      aCtx.lineTo(tipX, tipY);
      aCtx.closePath();
      aCtx.fill();

      // Right facet
      aCtx.fillStyle = darkHalfColor;
      aCtx.beginPath();
      aCtx.moveTo(rootX, rootY);
      aCtx.lineTo(tipX, tipY);
      aCtx.lineTo(rightX, rightY);
      aCtx.closePath();
      aCtx.fill();

      // Bump bevel contrast between left/right facets
      bCtx.fillStyle = '#a8a8a8';
      bCtx.beginPath();
      bCtx.moveTo(rootX, rootY);
      bCtx.lineTo(leftX, leftY);
      bCtx.lineTo(tipX, tipY);
      bCtx.closePath();
      bCtx.fill();

      bCtx.fillStyle = '#686868';
      bCtx.beginPath();
      bCtx.moveTo(rootX, rootY);
      bCtx.lineTo(tipX, tipY);
      bCtx.lineTo(rightX, rightY);
      bCtx.closePath();
      bCtx.fill();

      // Smooth polished metal/crystal sheen on star inlays
      rCtx.fillStyle = '#707070';
      rCtx.beginPath();
      rCtx.moveTo(rootX, rootY);
      rCtx.lineTo(leftX, leftY);
      rCtx.lineTo(tipX, tipY);
      rCtx.lineTo(rightX, rightY);
      rCtx.closePath();
      rCtx.fill();

      // Luminous engraved perimeter & central spine
      strokeGroove(
        (ctx) => {
          ctx.moveTo(rootX, rootY);
          ctx.lineTo(leftX, leftY);
          ctx.lineTo(tipX, tipY);
          ctx.lineTo(rightX, rightY);
          ctx.closePath();
        },
        1.8,
        '#729bc0',
        glowColor,
        glowWidth,
        '#202020'
      );

      strokeGroove(
        (ctx) => {
          ctx.moveTo(rootX, rootY);
          ctx.lineTo(tipX, tipY);
        },
        1.4,
        '#b8d9f0',
        '#dffaff',
        glowWidth * 0.75,
        '#b8b8b8'
      );
    }
  };

  // Tertiary 8 wind-needles (between cardinal & intercardinal)
  drawSplitStarPoints(
    8,
    Math.PI / 8,
    0.58,
    0.29,
    0.095,
    '#b7cbe0',
    '#6e89a8',
    '#7fb8ff',
    3.6
  );

  // Secondary 4 intercardinal star points
  drawSplitStarPoints(
    4,
    Math.PI / 4,
    0.76,
    0.34,
    0.145,
    '#c6d8ea',
    '#6784a4',
    '#68dcff',
    5.2
  );

  // Primary 4 cardinal star points
  drawSplitStarPoints(
    4,
    0,
    0.905,
    0.37,
    0.165,
    '#d6cbb4',
    '#607d9e',
    '#80e4ff',
    7.0
  );

  // 6. Ornate Cardinal Wind-Rose Crest Rings at the 4 cardinal tips
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const rx = cx + Math.cos(a) * R * 0.905;
    const ry = cy + Math.sin(a) * R * 0.905;

    strokeGroove(
      (ctx) => ctx.arc(rx, ry, 14, 0, Math.PI * 2),
      2.2,
      '#7ba4c6',
      '#d8f9ff',
      7.0
    );

    eCtx.fillStyle = '#eefcff';
    eCtx.beginPath();
    eCtx.arc(rx, ry, 5.5, 0, Math.PI * 2);
    eCtx.fill();
  }

  // 7. Inner Updraft Rune Ring around the central aperture
  const runeTicks = 24;
  for (let i = 0; i < runeTicks; i++) {
    const a = (i / runeTicks) * Math.PI * 2;
    const aNext = a + (Math.PI * 2) / runeTicks * 0.55;
    strokeGroove(
      (ctx) => {
        ctx.moveTo(cx + Math.cos(a) * R * 0.215, cy + Math.sin(a) * R * 0.215);
        ctx.lineTo(cx + Math.cos(aNext) * R * 0.268, cy + Math.sin(aNext) * R * 0.268);
      },
      1.8,
      '#7ba7ca',
      '#9cf0ff',
      5.0
    );
  }

  // Restrained central aperture glow halo backing (prevents center whiteout)
  const coreGlow = eCtx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.21);
  coreGlow.addColorStop(0.0, 'rgba(130, 224, 255, 0.55)');
  coreGlow.addColorStop(0.65, 'rgba(72, 185, 235, 0.24)');
  coreGlow.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  eCtx.fillStyle = coreGlow;
  eCtx.beginPath();
  eCtx.arc(cx, cy, R * 0.22, 0, Math.PI * 2);
  eCtx.fill();

  const configure = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = anisotropy;
    if (isColor) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    tex.needsUpdate = true;
    return tex;
  };

  return {
    albedo: configure(albedoCanvas, true),
    emissive: configure(emissiveCanvas, true),
    bump: configure(bumpCanvas, false),
    roughness: configure(roughCanvas, false),
  };
}

// ---------------------------------------------------------------------------
// Custom Sculptural Geometry Builders (Verified Outward Normals, Zero Seams)
// ---------------------------------------------------------------------------

/**
 * Builds a precision CNC-bevelled closed ring geometry with crisp facet edges
 * and exact outward normals so HDRI reflections catch gleaming specular bands.
 * Profile points must be ordered counter-clockwise in (dr, dy) around the ring
 * cross-section so (T_phi x T_profile) points strictly outward.
 */
function createMachinedRingGeometry(
  radius: number,
  profile: readonly (readonly [number, number])[],
  radialSegments: number,
  uRepeats = 4
): THREE.BufferGeometry {
  const segCount = profile.length;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Compute cumulative profile perimeter for clean V coordinates
  const vCum: number[] = [0];
  let totalPerim = 0;
  for (let p = 0; p < segCount; p++) {
    const [r0, y0] = profile[p];
    const [r1, y1] = profile[(p + 1) % segCount];
    totalPerim += Math.hypot(r1 - r0, y1 - y0);
    vCum.push(totalPerim);
  }
  const invPerim = totalPerim > 0 ? 1 / totalPerim : 1;

  let vertCursor = 0;

  for (let p = 0; p < segCount; p++) {
    const [dr0, dy0] = profile[p];
    const [dr1, dy1] = profile[(p + 1) % segCount];

    const ddr = dr1 - dr0;
    const ddy = dy1 - dy0;
    const edgeLen = Math.hypot(ddr, ddy) || 1;
    // Outward 2D normal in (radial, vertical) plane for CCW profile: (ddy, -ddr)
    const nr = ddy / edgeLen;
    const ny = -ddr / edgeLen;

    const v0 = vCum[p] * invPerim;
    const v1 = vCum[p + 1] * invPerim;

    const ringStride = radialSegments + 1;

    for (let i = 0; i <= radialSegments; i++) {
      const uFrac = i / radialSegments;
      const phi = uFrac * Math.PI * 2;
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);

      const nx = nr * cosP;
      const nz = -nr * sinP;
      const uCoord = uFrac * uRepeats;

      const rad0 = radius + dr0;
      positions.push(rad0 * cosP, dy0, -rad0 * sinP);
      normals.push(nx, ny, nz);
      uvs.push(uCoord, v0);

      const rad1 = radius + dr1;
      positions.push(rad1 * cosP, dy1, -rad1 * sinP);
      normals.push(nx, ny, nz);
      uvs.push(uCoord, v1);
    }

    for (let i = 0; i < radialSegments; i++) {
      const a = vertCursor + i * 2;
      const b = vertCursor + (i + 1) * 2;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, b, d, b, c, d);
    }

    vertCursor += ringStride * 2;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

/**
 * Generates a standard bevelled aerodynamic cross-section profile (CCW in (dr, dy))
 * with chamfered shoulders and a subtle machined recessed equatorial channel.
 */
function makeAerodynamicRingProfile(
  halfRadialWidth: number,
  halfHeight: number,
  bevel: number,
  channelDepth: number
): readonly (readonly [number, number])[] {
  const w = halfRadialWidth;
  const h = halfHeight;
  const b = Math.min(bevel, w * 0.42, h * 0.42);
  const c = Math.min(channelDepth, w * 0.3);

  // Clean 8-facet chamfered octagon for slim wire / vernier trim rings
  if (c <= 0.0001) {
    return [
      [-w + b, -h],
      [w - b, -h],
      [w, -h + b],
      [w, h - b],
      [w - b, h],
      [-w + b, h],
      [-w, h - b],
      [-w, -h + b],
    ];
  }

  const chH = h * 0.34;

  // Counter-clockwise starting at bottom-inner -> bottom-outer -> outer channel -> top -> inner lip
  return [
    [-w + b, -h],
    [w - b, -h],
    [w, -h + b],
    [w, -chH - b * 0.35],
    [w - c, -chH],
    [w - c, chH],
    [w, chH + b * 0.35],
    [w, h - b],
    [w - b, h],
    [-w + b, h],
    [-w, h - b],
    [-w * 1.06, 0], // subtle aerodynamic tapered inner knife edge
    [-w, -h + b],
  ];
}

/**
 * Builds a gracefully curved, wind-swept fluted sculptural vane lofted along
 * a clockwise aerodynamic spiral from the dais upper rim (r = 2.74) down to
 * the perimeter prow resting cleanly on y = 0 at r = 3.63 (strictly <= 3.7).
 */
function createWindSweptVaneGeometry(isTrimCrest: boolean): THREE.BufferGeometry {
  const lengthSegments = 18;
  const rStart = isTrimCrest ? 2.75 : 2.73;
  const rEnd = isTrimCrest ? 3.605 : 3.63;
  const sweepMax = 0.245; // clockwise aerodynamic swirl in radians

  // Cross-section profile in normalized (s, h) coordinates:
  // Ordered bottom-right -> up right concave cheek -> crest -> down left concave cheek -> bottom-left
  // Matches outward normals for (T_u x T_profile).
  const bodySection: readonly (readonly [number, number])[] = [
    [1.0, 0.0],
    [0.82, 0.22],
    [0.54, 0.56], // concave fluted cheek
    [0.34, 0.88],
    [0.14, 1.0],  // crisp chamfered crest
    [-0.14, 1.0],
    [-0.34, 0.88],
    [-0.54, 0.56], // concave fluted cheek
    [-0.82, 0.22],
    [-1.0, 0.0],
  ];

  const trimSection: readonly (readonly [number, number])[] = [
    [1.0, 0.0],
    [0.72, 0.65],
    [0.0, 1.0],
    [-0.72, 0.65],
    [-1.0, 0.0],
  ];

  const section = isTrimCrest ? trimSection : bodySection;
  const pCount = section.length;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const spinePoint = (u: number): [number, number] => {
    const rad = rStart + (rEnd - rStart) * u;
    const ang = sweepMax * Math.pow(u, 1.45);
    return [rad * Math.cos(ang), -rad * Math.sin(ang)];
  };

  for (let i = 0; i <= lengthSegments; i++) {
    const u = i / lengthSegments;
    const [cx, cz] = spinePoint(u);
    const [px0, pz0] = spinePoint(Math.max(0, u - 0.01));
    const [px1, pz1] = spinePoint(Math.min(1, u + 0.01));

    let tx = px1 - px0;
    let tz = pz1 - pz0;
    const tLen = Math.hypot(tx, tz) || 1;
    tx /= tLen;
    tz /= tLen;

    // Right lateral vector B = T x U = (-tz, 0, tx)
    const bx = -tz;
    const bz = tx;

    // Ogee wind-swept dorsal ridge height profile
    const archCrest = Math.sin(Math.min(1, u * 1.15) * Math.PI) * 0.055;
    const slope = 0.365 * Math.pow(1 - u, 0.88);
    const yTopBase = Math.max(0.016, slope + archCrest * (1 - u * 0.5));
    const yBotBase = 0.002;

    const yTop = isTrimCrest ? yTopBase + 0.014 : yTopBase;
    const yBot = isTrimCrest ? Math.max(0.01, yTopBase - 0.014) : yBotBase;

    // Smooth aerodynamic taper width profile tapering cleanly to a sleek prow at u = 1
    const widthEnvelope = Math.sin(Math.pow(Math.max(0, 1 - u), 0.68) * Math.PI * 0.5);
    const halfW = isTrimCrest
      ? 0.022 * (0.22 + 0.78 * widthEnvelope)
      : 0.148 * (0.12 + 0.88 * widthEnvelope);

    for (let j = 0; j < pCount; j++) {
      const [sNorm, hNorm] = section[j];
      const lat = sNorm * halfW;
      const y = yBot + (yTop - yBot) * hNorm;

      positions.push(cx + bx * lat, y, cz + bz * lat);
      uvs.push(u * 2.0, j / (pCount - 1));
    }
  }

  for (let i = 0; i < lengthSegments; i++) {
    const row0 = i * pCount;
    const row1 = (i + 1) * pCount;
    for (let j = 0; j < pCount; j++) {
      const jNext = (j + 1) % pCount;
      const a = row0 + j;
      const b = row1 + j;
      const c = row1 + jNext;
      const d = row0 + jNext;
      indices.push(a, b, d, b, c, d);
    }
  }

  // Cap outer prow tip (i = lengthSegments) with outward (+T) facing fan
  const tipRingStart = lengthSegments * pCount;
  const tipCenterIdx = positions.length / 3;
  const [tipX, tipZ] = spinePoint(1.0);
  positions.push(tipX, isTrimCrest ? 0.018 : 0.009, tipZ);
  uvs.push(2.0, 0.5);
  for (let j = 0; j < pCount; j++) {
    const jNext = (j + 1) % pCount;
    indices.push(tipCenterIdx, tipRingStart + jNext, tipRingStart + j);
  }

  // Cap inner root (i = 0) with outward (-T) facing fan
  const rootCenterIdx = positions.length / 3;
  const [rootX, rootZ] = spinePoint(0.0);
  positions.push(rootX, isTrimCrest ? 0.365 : 0.18, rootZ);
  uvs.push(0.0, 0.5);
  for (let j = 0; j < pCount; j++) {
    const jNext = (j + 1) % pCount;
    indices.push(rootCenterIdx, j, jNext);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Helper pushing a triangle into a non-indexed BufferGeometry array while
 * mathematically guaranteeing its geometric normal points upward (+Y).
 */
function pushUpwardTri(
  outPos: number[],
  outNorm: number[],
  outUv: number[],
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number]
): void {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];

  let nx = aby * acz - abz * acy;
  let ny = abz * acx - abx * acz;
  let nz = abx * acy - aby * acx;

  let v1 = b;
  let v2 = c;
  if (ny < 0) {
    v1 = c;
    v2 = b;
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }

  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len;
  ny /= len;
  nz /= len;

  const verts = [a, v1, v2];
  for (let i = 0; i < 3; i++) {
    const v = verts[i];
    outPos.push(v[0], v[1], v[2]);
    outNorm.push(nx, ny, nz);
    outUv.push(v[0] * 0.25 + 0.5, v[2] * 0.25 + 0.5);
  }
}

/**
 * Creates the two complementary halves (pearl-gold left facets & titanium-silver
 * right facets) of a museum-grade 3D bevelled 8-point mariner's wind-rose star
 * resting cleanly atop the compass inlay deck at y = 0.370..0.386.
 */
function createWindRoseStarGeometries(): {
  goldHalf: THREE.BufferGeometry;
  silverHalf: THREE.BufferGeometry;
} {
  const goldPos: number[] = [];
  const goldNorm: number[] = [];
  const goldUv: number[] = [];

  const silverPos: number[] = [];
  const silverNorm: number[] = [];
  const silverUv: number[] = [];

  const yBase = 0.369;

  const addStarSet = (
    count: number,
    angleOffset: number,
    rRoot: number,
    rShoulder: number,
    rTip: number,
    shoulderHalfAngle: number,
    yRidgePeak: number
  ): void => {
    for (let i = 0; i < count; i++) {
      const a = angleOffset + (i / count) * Math.PI * 2;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);

      const root: [number, number, number] = [cosA * rRoot, yBase + 0.005, -sinA * rRoot];
      const ridgeMid: [number, number, number] = [
        cosA * (rShoulder * 1.05),
        yRidgePeak,
        -sinA * (rShoulder * 1.05),
      ];
      const tip: [number, number, number] = [cosA * rTip, yBase + 0.002, -sinA * rTip];

      const leftShoulder: [number, number, number] = [
        Math.cos(a + shoulderHalfAngle) * rShoulder,
        yBase,
        -Math.sin(a + shoulderHalfAngle) * rShoulder,
      ];
      const rightShoulder: [number, number, number] = [
        Math.cos(a - shoulderHalfAngle) * rShoulder,
        yBase,
        -Math.sin(a - shoulderHalfAngle) * rShoulder,
      ];

      // Gold half (2 crisp bevelled triangular facets)
      pushUpwardTri(goldPos, goldNorm, goldUv, root, ridgeMid, leftShoulder);
      pushUpwardTri(goldPos, goldNorm, goldUv, ridgeMid, tip, leftShoulder);

      // Silver half (2 crisp bevelled triangular facets)
      pushUpwardTri(silverPos, silverNorm, silverUv, root, rightShoulder, ridgeMid);
      pushUpwardTri(silverPos, silverNorm, silverUv, ridgeMid, rightShoulder, tip);
    }
  };

  // 4 Primary Cardinal Points
  addStarSet(4, 0, 0.54, 0.96, 2.50, 0.14, 0.386);
  // 4 Secondary Intercardinal Points
  addStarSet(4, Math.PI / 4, 0.54, 0.88, 1.98, 0.115, 0.382);

  const build = (pos: number[], norm: number[], uv: number[]): THREE.BufferGeometry => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    return geo;
  };

  return {
    goldHalf: build(goldPos, goldNorm, goldUv),
    silverHalf: build(silverPos, silverNorm, silverUv),
  };
}

/**
 * Builds a sleek aerodynamic winglet/anemometer fin blade via ExtrudeGeometry
 * with bevelled edges for mounting onto the floating gyroscopic rings.
 */
function createAeroBladeGeometry(length: number, height: number, thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, -height * 0.32);
  shape.quadraticCurveTo(length * 0.45, -height * 0.55, length, 0);
  shape.quadraticCurveTo(length * 0.52, height * 0.48, 0, height * 0.42);
  shape.quadraticCurveTo(-length * 0.14, 0.05, 0, -height * 0.32);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.45,
    bevelSize: thickness * 0.4,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geo.translate(0, 0, -thickness * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a sleek sculpted cardinal wind-temple pier (buttress fin) positioned
 * radially at r = 3.04..3.66 (strictly <= 3.7 and clear of the r = 2.70 outer ring).
 */
function createCardinalPierGeometry(): THREE.BufferGeometry {
  // Side silhouette in (r, y) extruded laterally and bevelled cleanly.
  // Bottom edge starts at y = bevelSize (0.026) so the extruded lower bevel rests flush at y = 0.000!
  const bevelSize = 0.026;
  const shape = new THREE.Shape();
  shape.moveTo(3.05, bevelSize);
  shape.lineTo(3.62, bevelSize);
  shape.lineTo(3.59, 0.13);
  shape.quadraticCurveTo(3.51, 0.36, 3.31, 0.51);
  shape.lineTo(3.18, 0.525);
  shape.quadraticCurveTo(3.07, 0.45, 3.05, 0.35);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.18,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize,
    bevelSegments: 2,
    curveSegments: 12,
  });
  geo.translate(0, 0, -0.09);
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// Strict GLSL ES 1.00 Shaders for Compass Resonance Shimmer & Aperture Core
// ---------------------------------------------------------------------------

const COMPASS_PULSE_VERTEX = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const COMPASS_PULSE_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uIntensity;
uniform float uSurge;
uniform float uPointerBoost;

varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 0.99 || r < 0.16) {
    discard;
  }

  float angle = atan(p.y, p.x);

  // Smooth outward-travelling harmonic wind-pressure wave
  float wavePhase = fract(r * 1.15 - uTime * (0.18 + uIntensity * 0.14 + uSurge * 0.42));
  float dWave = (wavePhase - 0.5) * 9.5;
  float pulseRing = exp(-dWave * dWave);

  // Twin counter-sweeping aerodynamic spiral filaments echoing the compass rose
  float sA = max(0.0, sin(angle * 4.0 - r * 7.5 + uTime * (1.2 + uSurge * 2.6)));
  float sA2 = sA * sA;
  float sB = max(0.0, sin(angle * 8.0 + r * 5.0 - uTime * (0.85 + uSurge * 1.8)));
  float sB2 = sB * sB;
  float spiralGlow = (sA2 * sA2 * sA) * 0.55 + (sB2 * sB2 * sB2) * 0.30;

  // Delicate concentric astrolabe track highlights aligned with the physical rings
  float d1 = (r - 0.50) * 34.0;
  float d2 = (r - 0.735) * 38.0;
  float d3 = (r - 0.955) * 32.0;
  float track1 = exp(-d1 * d1);
  float track2 = exp(-d2 * d2);
  float track3 = exp(-d3 * d3);
  float tracks = (track1 + track2 + track3) * (0.45 + 0.55 * pulseRing);

  // Clean inner & outer radial feathering
  float radialFade = smoothstep(0.16, 0.24, r) * (1.0 - smoothstep(0.92, 0.99, r));

  float energy = 0.42 + uIntensity * 0.26 + uSurge * 0.48 + uPointerBoost * 0.22;
  float mask = (pulseRing * 0.34 + spiralGlow * 0.24 + tracks * 0.44) * radialFade;

  vec3 cyanSilver = vec3(0.32, 0.80, 1.0);
  vec3 opalViolet = vec3(0.58, 0.50, 1.0);
  vec3 pearlWhite = vec3(0.76, 0.92, 1.0);

  vec3 col = mix(cyanSilver, opalViolet, 0.28 + 0.25 * sin(angle * 2.0 - uTime * 0.9));
  col = mix(col, pearlWhite, clamp(tracks * 0.42 + uSurge * 0.18, 0.0, 1.0));

  float alpha = clamp(mask * energy * 0.16, 0.0, 0.28);
  vec3 finalCol = min(col * (0.58 + uSurge * 0.30), vec3(0.76));
  gl_FragColor = vec4(finalCol, alpha);
}
`;

const APERTURE_CORE_VERTEX = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const APERTURE_CORE_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uIntensity;
uniform float uSurge;

varying vec2 vUv;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) {
    discard;
  }

  float angle = (r > 0.0001) ? atan(p.y, p.x) : 0.0;
  float swirl = sin(angle * 3.0 - r * 11.0 + uTime * (2.2 + uSurge * 3.8)) * 0.5 + 0.5;
  float ripple = sin(r * 16.0 - uTime * (3.2 + uSurge * 4.5)) * 0.5 + 0.5;

  float coreGlow = exp(-r * r * 3.6);
  float dRing = (r - 0.64) * 9.0;
  float innerRing = exp(-dRing * dRing);
  float outerSoft = 1.0 - smoothstep(0.72, 1.0, r);

  vec3 pearl = vec3(0.74, 0.92, 1.0);
  vec3 cyan = vec3(0.26, 0.78, 1.0);
  vec3 violet = vec3(0.54, 0.46, 0.98);

  vec3 col = mix(cyan, violet, swirl * 0.38 * r);
  col = mix(col, pearl, clamp(coreGlow * 0.62 + ripple * 0.14, 0.0, 1.0));

  float intensityScale = 0.36 + uIntensity * 0.16 + uSurge * 0.36;
  float alpha = clamp((coreGlow * 0.52 + innerRing * (0.24 + swirl * 0.20)) * outerSoft, 0.0, 0.58);
  vec3 finalCol = min(col * intensityScale * 0.85, vec3(0.75));

  gl_FragColor = vec4(finalCol, alpha);
}
`;

// ---------------------------------------------------------------------------
// Gyroscopic Ring Rig Configuration
// ---------------------------------------------------------------------------

interface GyroRingRig {
  gimbalGroup: THREE.Group;
  spinGroup: THREE.Group;
  baseY: number;
  bobAmp: number;
  bobSpeed: number;
  bobPhase: number;
  baseTilt: number;
  maxTilt: number;
  surgeLift: number;
  baseSpinSpeed: number;
  basePrecessSpeed: number;
  spinPhase: number;
  precessPhase: number;
  pointerLeanScale: number;
}

// ---------------------------------------------------------------------------
// Main Export: createAirPedestal
// ---------------------------------------------------------------------------

export function createAirPedestal(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'air-pedestal';

  const disposableGeometries: THREE.BufferGeometry[] = [];
  const disposableMaterials: THREE.Material[] = [];
  const disposableTextures: THREE.Texture[] = [];
  const disposableInstancedMeshes: THREE.InstancedMesh[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(geo: T): T => {
    disposableGeometries.push(geo);
    return geo;
  };
  const trackMat = <T extends THREE.Material>(mat: T): T => {
    disposableMaterials.push(mat);
    return mat;
  };
  const trackTex = <T extends THREE.Texture>(tex: T): T => {
    disposableTextures.push(tex);
    return tex;
  };
  const trackInstanced = (mesh: THREE.InstancedMesh): THREE.InstancedMesh => {
    disposableInstancedMeshes.push(mesh);
    return mesh;
  };

  const maxAniso = ctx.renderer.capabilities.getMaxAnisotropy();
  const getAnisotropyForQuality = (q: QualityTier): number => {
    const desired = q === 'ultra' ? 8 : q === 'high' ? 4 : 2;
    return Math.min(maxAniso, desired);
  };
  const initialAniso = getAnisotropyForQuality(ctx.quality);

  // -------------------------------------------------------------------------
  // 1. Procedural Texture Suite
  // -------------------------------------------------------------------------
  const alabasterTex = createAlabasterTextures(initialAniso);
  trackTex(alabasterTex.albedo);
  trackTex(alabasterTex.roughness);
  trackTex(alabasterTex.bump);

  const brushedTex = createBrushedMetalTextures(initialAniso);
  trackTex(brushedTex.roughness);
  trackTex(brushedTex.bump);

  const compassTex = createCompassTextures(initialAniso);
  trackTex(compassTex.albedo);
  trackTex(compassTex.emissive);
  trackTex(compassTex.bump);
  trackTex(compassTex.roughness);

  // -------------------------------------------------------------------------
  // 2. High-Craft PBR Materials (catching Sanctum HDRI envMap)
  // -------------------------------------------------------------------------
  const alabasterMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x9db4cc,
      map: alabasterTex.albedo,
      roughnessMap: alabasterTex.roughness,
      bumpMap: alabasterTex.bump,
      bumpScale: 0.018,
      roughness: 0.4,
      metalness: 0.05,
      envMapIntensity: 0.65,
    })
  );

  const titaniumSilverMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xb6c9de,
      roughnessMap: brushedTex.roughness,
      bumpMap: brushedTex.bump,
      bumpScale: 0.01,
      roughness: 0.18,
      metalness: 0.88,
      envMapIntensity: 1.15,
    })
  );

  const platinumShroudMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xa4bad2,
      roughnessMap: brushedTex.roughness,
      bumpMap: brushedTex.bump,
      bumpScale: 0.01,
      roughness: 0.18,
      metalness: 0.88,
      envMapIntensity: 1.18,
    })
  );

  const pearlGoldMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd8be8a,
      roughnessMap: brushedTex.roughness,
      bumpMap: brushedTex.bump,
      bumpScale: 0.008,
      roughness: 0.18,
      metalness: 0.88,
      envMapIntensity: 1.2,
    })
  );

  const compassDeckMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x87a0bd,
      map: compassTex.albedo,
      roughnessMap: compassTex.roughness,
      bumpMap: compassTex.bump,
      bumpScale: 0.022,
      emissive: new THREE.Color(0x58d8ff),
      emissiveMap: compassTex.emissive,
      emissiveIntensity: 0.34,
      roughness: 0.4,
      metalness: 0.16,
      envMapIntensity: 0.72,
    })
  );

  const cyanFiligreeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x78c8e8,
      emissive: new THREE.Color(0x4ad4ff),
      emissiveIntensity: 0.4,
      roughness: 0.22,
      metalness: 0.35,
      envMapIntensity: 0.85,
    })
  );

  const cardinalCrystalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x90d8f2,
      emissive: new THREE.Color(0x52d8ff),
      emissiveIntensity: 0.46,
      roughness: 0.16,
      metalness: 0.18,
      envMapIntensity: 1.1,
    })
  );

  // -------------------------------------------------------------------------
  // 3. Sculpted Alabaster & Brushed Titanium Stepped Circular Dais (r=3.55, h=0.36)
  // -------------------------------------------------------------------------
  const daisGroup = new THREE.Group();
  daisGroup.name = 'air-dais';
  group.add(daisGroup);

  // 3a. Lower brushed titanium base plinth skirt resting cleanly on y = 0.0
  const basePlinthProfile = [
    new THREE.Vector2(3.55, 0.0),
    new THREE.Vector2(3.55, 0.025),
    new THREE.Vector2(3.52, 0.072),
    new THREE.Vector2(3.48, 0.095),
    new THREE.Vector2(3.42, 0.095),
  ];
  const basePlinthGeo = trackGeo(new THREE.LatheGeometry(basePlinthProfile, 96));
  const basePlinthMesh = new THREE.Mesh(basePlinthGeo, titaniumSilverMat);
  basePlinthMesh.name = 'air-dais-titanium-plinth';
  basePlinthMesh.castShadow = true;
  basePlinthMesh.receiveShadow = true;
  daisGroup.add(basePlinthMesh);

  // 3b. Main stepped sculpted alabaster-marble dais body (r = 3.47 -> 2.82, y = 0.08..0.36)
  // Crisp micro-bevel pairs give architectural marble ledges clean specular highlights
  const alabasterDaisProfile = [
    new THREE.Vector2(3.47, 0.08),
    new THREE.Vector2(3.462, 0.135),
    new THREE.Vector2(3.445, 0.155),
    new THREE.Vector2(3.41, 0.172),
    // Recessed channel for mid titanium collar
    new THREE.Vector2(3.32, 0.175),
    new THREE.Vector2(3.31, 0.182),
    new THREE.Vector2(3.29, 0.212),
    // Upper sculpted fluted alabaster tier
    new THREE.Vector2(3.265, 0.222),
    new THREE.Vector2(3.22, 0.268),
    new THREE.Vector2(3.12, 0.324),
    new THREE.Vector2(3.0, 0.354),
    new THREE.Vector2(2.96, 0.36),
    new THREE.Vector2(2.86, 0.36),
    // Slight stepped inner cradle for the inlaid compass deck (y = 0.352)
    new THREE.Vector2(2.835, 0.358),
    new THREE.Vector2(2.82, 0.352),
    new THREE.Vector2(0.0, 0.352),
  ];
  const alabasterDaisGeo = trackGeo(new THREE.LatheGeometry(alabasterDaisProfile, 96));
  const alabasterDaisMesh = new THREE.Mesh(alabasterDaisGeo, alabasterMat);
  alabasterDaisMesh.name = 'air-dais-alabaster-body';
  alabasterDaisMesh.castShadow = true;
  alabasterDaisMesh.receiveShadow = true;
  daisGroup.add(alabasterDaisMesh);

  // 3c. Mid-tier brushed titanium collar & pearl-gold pinstripe inlay rings
  const midCollarGeo = trackGeo(
    createMachinedRingGeometry(3.315, makeAerodynamicRingProfile(0.036, 0.022, 0.008, 0.008), 96, 8)
  );
  const midCollarMesh = new THREE.Mesh(midCollarGeo, titaniumSilverMat);
  midCollarMesh.position.y = 0.195;
  midCollarMesh.castShadow = true;
  midCollarMesh.receiveShadow = true;
  daisGroup.add(midCollarMesh);

  const midGoldStripeGeo = trackGeo(
    createMachinedRingGeometry(3.348, makeAerodynamicRingProfile(0.012, 0.008, 0.003, 0), 96, 6)
  );
  const midGoldStripeMesh = new THREE.Mesh(midGoldStripeGeo, pearlGoldMat);
  midGoldStripeMesh.position.y = 0.195;
  midGoldStripeMesh.castShadow = true;
  midGoldStripeMesh.receiveShadow = true;
  daisGroup.add(midGoldStripeMesh);

  // 3d. Upper machined titanium outer compass bezel ring (r = 2.845, framing r = 2.8 deck)
  const deckBezelGeo = trackGeo(
    createMachinedRingGeometry(2.845, makeAerodynamicRingProfile(0.058, 0.018, 0.007, 0.006), 96, 8)
  );
  const deckBezelMesh = new THREE.Mesh(deckBezelGeo, titaniumSilverMat);
  deckBezelMesh.position.y = 0.369;
  deckBezelMesh.castShadow = true;
  deckBezelMesh.receiveShadow = true;
  daisGroup.add(deckBezelMesh);

  // 32 precision pearl-gold astrolabe bevel studs around the upper compass bezel
  const studCount = 32;
  const studGeo = trackGeo(new THREE.CylinderGeometry(0.016, 0.022, 0.016, 8));
  const studInst = trackInstanced(new THREE.InstancedMesh(studGeo, pearlGoldMat, studCount));
  studInst.name = 'air-dais-bezel-studs';
  studInst.castShadow = true;
  studInst.receiveShadow = true;
  const setupMatrix = new THREE.Matrix4();
  const setupPos = new THREE.Vector3();
  const setupQuat = new THREE.Quaternion();
  const setupScale = new THREE.Vector3(1, 1, 1);
  const setupEuler = new THREE.Euler();

  for (let i = 0; i < studCount; i++) {
    const a = (i / studCount) * Math.PI * 2;
    const isCardinal = i % 8 === 0;
    const isInter = i % 4 === 0;
    setupPos.set(Math.cos(a) * 2.845, 0.388, -Math.sin(a) * 2.845);
    setupQuat.identity();
    const s = isCardinal ? 1.45 : isInter ? 1.18 : 0.85;
    setupScale.set(s, isCardinal ? 1.35 : 1.0, s);
    setupMatrix.compose(setupPos, setupQuat, setupScale);
    studInst.setMatrixAt(i, setupMatrix);
  }
  studInst.instanceMatrix.needsUpdate = true;
  daisGroup.add(studInst);

  // -------------------------------------------------------------------------
  // 4. 16 Curved Wind-Swept Fluted Vanes Radiating Around Perimeter (r <= 3.63)
  // -------------------------------------------------------------------------
  const vaneCount = 16;
  const vaneBodyGeo = trackGeo(createWindSweptVaneGeometry(false));
  const vaneTrimGeo = trackGeo(createWindSweptVaneGeometry(true));
  const vaneGlowGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.012, 0.024));

  const vaneBodyInst = trackInstanced(new THREE.InstancedMesh(vaneBodyGeo, alabasterMat, vaneCount));
  vaneBodyInst.name = 'air-pedestal-fluted-vanes';
  vaneBodyInst.castShadow = true;
  vaneBodyInst.receiveShadow = true;

  const vaneTrimInst = trackInstanced(new THREE.InstancedMesh(vaneTrimGeo, titaniumSilverMat, vaneCount));
  vaneTrimInst.name = 'air-pedestal-vane-crests';
  vaneTrimInst.castShadow = true;
  vaneTrimInst.receiveShadow = true;

  const vaneGlowInst = trackInstanced(new THREE.InstancedMesh(vaneGlowGeo, cyanFiligreeMat, vaneCount));
  vaneGlowInst.name = 'air-pedestal-vane-accents';
  vaneGlowInst.castShadow = false;
  vaneGlowInst.receiveShadow = false;

  for (let i = 0; i < vaneCount; i++) {
    const angle = (i / vaneCount) * Math.PI * 2 + Math.PI / vaneCount;
    setupPos.set(0, 0, 0);
    setupEuler.set(0, angle, 0);
    setupQuat.setFromEuler(setupEuler);
    setupScale.set(1, 1, 1);
    setupMatrix.compose(setupPos, setupQuat, setupScale);
    vaneBodyInst.setMatrixAt(i, setupMatrix);
    vaneTrimInst.setMatrixAt(i, setupMatrix);

    // Subtle glowing wind-slot fillet nestled near the root of each vane
    const rSlot = 2.94;
    const slotAngle = angle + 0.032;
    setupPos.set(Math.cos(slotAngle) * rSlot, 0.366, -Math.sin(slotAngle) * rSlot);
    setupEuler.set(0, slotAngle + 0.12, -0.24);
    setupQuat.setFromEuler(setupEuler);
    setupScale.set(1, 1, 1);
    setupMatrix.compose(setupPos, setupQuat, setupScale);
    vaneGlowInst.setMatrixAt(i, setupMatrix);
  }
  vaneBodyInst.instanceMatrix.needsUpdate = true;
  vaneTrimInst.instanceMatrix.needsUpdate = true;
  vaneGlowInst.instanceMatrix.needsUpdate = true;

  daisGroup.add(vaneBodyInst);
  daisGroup.add(vaneTrimInst);
  daisGroup.add(vaneGlowInst);

  // -------------------------------------------------------------------------
  // 5. 4 Cardinal Aerodynamic Wind-Temple Piers & Floating Crystal Beacons
  //    (r = 3.04..3.66 <= 3.70, safely outside outer floating ring r = 2.70)
  // -------------------------------------------------------------------------
  const pierGeo = trackGeo(createCardinalPierGeometry());
  const pierCowlGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.032, 0.14));
  const pierCradleGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.105, 0.048, 8));
  const cardinalCrystalGeo = trackGeo(new THREE.OctahedronGeometry(0.072, 0));
  cardinalCrystalGeo.scale(0.82, 1.48, 0.82);

  const cardinalCrystals: THREE.Mesh[] = [];

  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2;
    const pierPivot = new THREE.Group();
    pierPivot.name = `air-cardinal-pier-${i}`;
    pierPivot.rotation.y = angle;
    daisGroup.add(pierPivot);

    const pierMesh = new THREE.Mesh(pierGeo, alabasterMat);
    pierMesh.castShadow = true;
    pierMesh.receiveShadow = true;
    pierPivot.add(pierMesh);

    const cowlMesh = new THREE.Mesh(pierCowlGeo, titaniumSilverMat);
    cowlMesh.position.set(3.26, 0.545, 0);
    cowlMesh.rotation.z = -0.26;
    cowlMesh.castShadow = true;
    cowlMesh.receiveShadow = true;
    pierPivot.add(cowlMesh);

    const cradleMesh = new THREE.Mesh(pierCradleGeo, pearlGoldMat);
    cradleMesh.position.set(3.23, 0.565, 0);
    cradleMesh.castShadow = true;
    cradleMesh.receiveShadow = true;
    pierPivot.add(cradleMesh);

    const crystalMesh = new THREE.Mesh(cardinalCrystalGeo, cardinalCrystalMat);
    crystalMesh.position.set(3.23, 0.695, 0);
    crystalMesh.castShadow = true;
    crystalMesh.receiveShadow = false;
    pierPivot.add(crystalMesh);
    cardinalCrystals.push(crystalMesh);
  }

  // -------------------------------------------------------------------------
  // 6. Engraved Glowing Celestial Wind-Rose Compass Deck (r = 2.8, y = 0.37)
  // -------------------------------------------------------------------------
  const compassDeckGeo = trackGeo(new THREE.CircleGeometry(2.8, 96));
  compassDeckGeo.rotateX(-Math.PI * 0.5);
  const compassDeckMesh = new THREE.Mesh(compassDeckGeo, compassDeckMat);
  compassDeckMesh.name = 'air-compass-inlay-deck';
  compassDeckMesh.position.y = 0.368;
  compassDeckMesh.receiveShadow = true;
  compassDeckMesh.castShadow = false;
  daisGroup.add(compassDeckMesh);

  // Real 3D split-facet metallic wind-rose star medallion seated flush on the deck
  const starGeos = createWindRoseStarGeometries();
  trackGeo(starGeos.goldHalf);
  trackGeo(starGeos.silverHalf);

  const starGoldMesh = new THREE.Mesh(starGeos.goldHalf, pearlGoldMat);
  starGoldMesh.name = 'air-compass-star-gold';
  starGoldMesh.castShadow = true;
  starGoldMesh.receiveShadow = true;
  daisGroup.add(starGoldMesh);

  const starSilverMesh = new THREE.Mesh(starGeos.silverHalf, titaniumSilverMat);
  starSilverMesh.name = 'air-compass-star-silver';
  starSilverMesh.castShadow = true;
  starSilverMesh.receiveShadow = true;
  daisGroup.add(starSilverMesh);

  // Inlaid concentric pearl-gold vernier rings mirroring the floating rings overhead
  const deckVernierRadii = [1.4, 2.05];
  for (let i = 0; i < deckVernierRadii.length; i++) {
    const rV = deckVernierRadii[i];
    const vernierGeo = trackGeo(
      createMachinedRingGeometry(rV, makeAerodynamicRingProfile(0.022, 0.006, 0.002, 0), 96, 6)
    );
    const vernierMesh = new THREE.Mesh(vernierGeo, pearlGoldMat);
    vernierMesh.position.y = 0.374;
    vernierMesh.castShadow = true;
    vernierMesh.receiveShadow = true;
    daisGroup.add(vernierMesh);
  }

  // Central updraft aperture iris collar & animated opalescent levitation lens
  const irisOuterGeo = trackGeo(
    createMachinedRingGeometry(0.515, makeAerodynamicRingProfile(0.055, 0.016, 0.006, 0.005), 64, 4)
  );
  const irisOuterMesh = new THREE.Mesh(irisOuterGeo, titaniumSilverMat);
  irisOuterMesh.position.y = 0.376;
  irisOuterMesh.castShadow = true;
  irisOuterMesh.receiveShadow = true;
  daisGroup.add(irisOuterMesh);

  const irisInnerGoldGeo = trackGeo(
    createMachinedRingGeometry(0.452, makeAerodynamicRingProfile(0.022, 0.012, 0.004, 0), 64, 4)
  );
  const irisInnerGoldMesh = new THREE.Mesh(irisInnerGoldGeo, pearlGoldMat);
  irisInnerGoldMesh.position.y = 0.381;
  irisInnerGoldMesh.castShadow = true;
  irisInnerGoldMesh.receiveShadow = true;
  daisGroup.add(irisInnerGoldMesh);

  const apertureUniforms = {
    uTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
  };
  const apertureMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: APERTURE_CORE_VERTEX,
      fragmentShader: APERTURE_CORE_FRAGMENT,
      uniforms: apertureUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const apertureGeo = trackGeo(new THREE.CircleGeometry(0.445, 48));
  apertureGeo.rotateX(-Math.PI * 0.5);
  const apertureMesh = new THREE.Mesh(apertureGeo, apertureMat);
  apertureMesh.name = 'air-aperture-core-lens';
  apertureMesh.position.y = 0.373;
  apertureMesh.renderOrder = 2;
  daisGroup.add(apertureMesh);

  // Subtle animated wind-rose resonance shimmer plane hugging the compass deck
  const compassPulseUniforms = {
    uTime: { value: 0.0 },
    uIntensity: { value: 1.0 },
    uSurge: { value: 0.0 },
    uPointerBoost: { value: 0.0 },
  };
  const compassPulseMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: COMPASS_PULSE_VERTEX,
      fragmentShader: COMPASS_PULSE_FRAGMENT,
      uniforms: compassPulseUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const compassPulseGeo = trackGeo(new THREE.CircleGeometry(2.79, 80));
  compassPulseGeo.rotateX(-Math.PI * 0.5);
  const compassPulseMesh = new THREE.Mesh(compassPulseGeo, compassPulseMat);
  compassPulseMesh.name = 'air-compass-resonance-overlay';
  compassPulseMesh.position.y = 0.3705;
  compassPulseMesh.renderOrder = 2;
  daisGroup.add(compassPulseMesh);

  // -------------------------------------------------------------------------
  // 7. Three Concentric Floating Gyroscopic Anemometer Rings
  //    (r = 1.4, 2.05, 2.7; levitating gracefully within y = 0.85..1.75)
  // -------------------------------------------------------------------------
  const ringsRoot = new THREE.Group();
  ringsRoot.name = 'air-gyroscopic-rings';
  group.add(ringsRoot);

  const ringRigs: GyroRingRig[] = [];

  // Shared micro-detail geometries for gyroscopic ornaments
  const gimbalJewelGeo = trackGeo(new THREE.OctahedronGeometry(0.032, 0));
  gimbalJewelGeo.scale(0.85, 1.25, 0.85);

  const innerFinGeo = trackGeo(createAeroBladeGeometry(0.145, 0.052, 0.012));
  const middleClaspGeo = trackGeo(new THREE.BoxGeometry(0.125, 0.088, 0.056));
  const middleScoopGeo = trackGeo(createAeroBladeGeometry(0.145, 0.058, 0.014));
  const outerStrutGeo = trackGeo(new THREE.BoxGeometry(0.028, 0.086, 0.016));
  const outerPointerGeo = trackGeo(createAeroBladeGeometry(0.19, 0.052, 0.015));

  // --- Ring 1: Inner High-Speed Pearl-Gold Gimbal Ring (r = 1.40) ---
  {
    const gimbalGroup = new THREE.Group();
    gimbalGroup.name = 'air-gyro-inner-gimbal';
    const spinGroup = new THREE.Group();
    spinGroup.name = 'air-gyro-inner-spin';
    gimbalGroup.add(spinGroup);
    ringsRoot.add(gimbalGroup);

    const ringGeo = trackGeo(
      createMachinedRingGeometry(1.4, makeAerodynamicRingProfile(0.038, 0.029, 0.009, 0.008), 96, 6)
    );
    const ringMesh = new THREE.Mesh(ringGeo, pearlGoldMat);
    ringMesh.castShadow = true;
    ringMesh.receiveShadow = true;
    spinGroup.add(ringMesh);

    // Recessed luminous cyan-silver inner filigree track
    const innerTrackGeo = trackGeo(
      createMachinedRingGeometry(1.356, makeAerodynamicRingProfile(0.008, 0.008, 0.002, 0), 96, 4)
    );
    const innerTrackMesh = new THREE.Mesh(innerTrackGeo, cyanFiligreeMat);
    spinGroup.add(innerTrackMesh);

    // 4 canted brushed-silver aerodynamic anemometer fins + 4 glowing opal gimbal nodes
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const fin = new THREE.Mesh(innerFinGeo, titaniumSilverMat);
      fin.position.set(Math.cos(a) * 1.432, 0, -Math.sin(a) * 1.432);
      fin.rotation.set(0.46, a + 0.14, 0.12);
      fin.castShadow = true;
      fin.receiveShadow = true;
      spinGroup.add(fin);

      const ja = a + Math.PI * 0.25;
      const jewel = new THREE.Mesh(gimbalJewelGeo, cardinalCrystalMat);
      jewel.position.set(Math.cos(ja) * 1.442, 0, -Math.sin(ja) * 1.442);
      jewel.rotation.y = ja;
      spinGroup.add(jewel);
    }

    ringRigs.push({
      gimbalGroup,
      spinGroup,
      baseY: 1.34,
      bobAmp: 0.032,
      bobSpeed: 1.15,
      bobPhase: 0.2,
      baseTilt: 0.195,
      maxTilt: 0.235,
      surgeLift: 0.018,
      baseSpinSpeed: 0.94, // CCW fastest
      basePrecessSpeed: 0.34,
      spinPhase: 0.0,
      precessPhase: 0.4,
      pointerLeanScale: 0.032,
    });
  }

  // --- Ring 2: Middle Counter-Rotating Titanium-Silver Anemometer Ring (r = 2.05) ---
  {
    const gimbalGroup = new THREE.Group();
    gimbalGroup.name = 'air-gyro-middle-gimbal';
    const spinGroup = new THREE.Group();
    spinGroup.name = 'air-gyro-middle-spin';
    gimbalGroup.add(spinGroup);
    ringsRoot.add(gimbalGroup);

    const ringGeo = trackGeo(
      createMachinedRingGeometry(2.05, makeAerodynamicRingProfile(0.048, 0.034, 0.011, 0.011), 112, 8)
    );
    const ringMesh = new THREE.Mesh(ringGeo, titaniumSilverMat);
    ringMesh.castShadow = true;
    ringMesh.receiveShadow = true;
    spinGroup.add(ringMesh);

    // Twin delicate pearl-gold upper & lower trim shoulder rails
    const railGeo = trackGeo(
      createMachinedRingGeometry(2.05, makeAerodynamicRingProfile(0.016, 0.008, 0.003, 0), 112, 8)
    );
    const upperRail = new THREE.Mesh(railGeo, pearlGoldMat);
    upperRail.position.y = 0.038;
    upperRail.castShadow = true;
    upperRail.receiveShadow = true;
    spinGroup.add(upperRail);

    const lowerRail = new THREE.Mesh(railGeo, pearlGoldMat);
    lowerRail.position.y = -0.038;
    lowerRail.castShadow = true;
    lowerRail.receiveShadow = true;
    spinGroup.add(lowerRail);

    // Hairline glowing cyan-silver equatorial channel ribbon
    const midGlowGeo = trackGeo(
      createMachinedRingGeometry(2.094, makeAerodynamicRingProfile(0.007, 0.008, 0.002, 0), 112, 4)
    );
    const midGlowMesh = new THREE.Mesh(midGlowGeo, cyanFiligreeMat);
    spinGroup.add(midGlowMesh);

    // 6 sculpted pearl-gold gimbal clasp brackets carrying curved silver wind-scoops
    const scoopCount = 6;
    for (let i = 0; i < scoopCount; i++) {
      const a = (i / scoopCount) * Math.PI * 2;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);

      const clasp = new THREE.Mesh(middleClaspGeo, pearlGoldMat);
      clasp.position.set(cosA * 2.05, 0, -sinA * 2.05);
      clasp.rotation.y = a;
      clasp.castShadow = true;
      clasp.receiveShadow = true;
      spinGroup.add(clasp);

      const scoop = new THREE.Mesh(middleScoopGeo, titaniumSilverMat);
      scoop.position.set(cosA * 2.095, 0.006, -sinA * 2.095);
      scoop.rotation.set(-0.42, a - 0.18, -0.08);
      scoop.castShadow = true;
      scoop.receiveShadow = true;
      spinGroup.add(scoop);

      const node = new THREE.Mesh(gimbalJewelGeo, cardinalCrystalMat);
      node.position.set(cosA * 1.988, 0, -sinA * 1.988);
      node.scale.setScalar(0.78);
      spinGroup.add(node);
    }

    ringRigs.push({
      gimbalGroup,
      spinGroup,
      baseY: 1.31,
      bobAmp: 0.028,
      bobSpeed: 0.92,
      bobPhase: 2.35,
      baseTilt: 0.142,
      maxTilt: 0.175,
      surgeLift: 0.015,
      baseSpinSpeed: -0.62, // CW counter-rotating!
      basePrecessSpeed: -0.24,
      spinPhase: 0.7,
      precessPhase: 2.5,
      pointerLeanScale: -0.024,
    });
  }

  // --- Ring 3: Outer Stately Platinum-Silver & Pearl-Gold Shroud Ring (r = 2.70) ---
  {
    const gimbalGroup = new THREE.Group();
    gimbalGroup.name = 'air-gyro-outer-gimbal';
    const spinGroup = new THREE.Group();
    spinGroup.name = 'air-gyro-outer-spin';
    gimbalGroup.add(spinGroup);
    ringsRoot.add(gimbalGroup);

    const shroudGeo = trackGeo(
      createMachinedRingGeometry(2.7, makeAerodynamicRingProfile(0.056, 0.032, 0.011, 0.012), 128, 10)
    );
    const shroudMesh = new THREE.Mesh(shroudGeo, platinumShroudMat);
    shroudMesh.castShadow = true;
    shroudMesh.receiveShadow = true;
    spinGroup.add(shroudMesh);

    // Companion elevated pearl-gold vernier wire ring (+0.068 local Y)
    const vernierRingGeo = trackGeo(
      createMachinedRingGeometry(2.695, makeAerodynamicRingProfile(0.017, 0.011, 0.004, 0), 128, 10)
    );
    const vernierRingMesh = new THREE.Mesh(vernierRingGeo, pearlGoldMat);
    vernierRingMesh.position.y = 0.068;
    vernierRingMesh.castShadow = true;
    vernierRingMesh.receiveShadow = true;
    spinGroup.add(vernierRingMesh);

    // Subtle luminous inner edge track on the outer shroud
    const outerGlowGeo = trackGeo(
      createMachinedRingGeometry(2.638, makeAerodynamicRingProfile(0.007, 0.008, 0.002, 0), 128, 4)
    );
    const outerGlowMesh = new THREE.Mesh(outerGlowGeo, cyanFiligreeMat);
    spinGroup.add(outerGlowMesh);

    // 8 slanted aerodynamic airfoil struts linking main shroud & elevated vernier ring
    const strutCount = 8;
    for (let i = 0; i < strutCount; i++) {
      const a = (i / strutCount) * Math.PI * 2 + Math.PI / strutCount;
      const strut = new THREE.Mesh(outerStrutGeo, titaniumSilverMat);
      strut.position.set(Math.cos(a) * 2.698, 0.034, -Math.sin(a) * 2.698);
      strut.rotation.set(0.32, a, 0.08);
      strut.castShadow = true;
      strut.receiveShadow = true;
      spinGroup.add(strut);
    }

    // 4 cardinal swept wind-vane arrow pointers & glowing anemometer tip nodes
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);

      const pointer = new THREE.Mesh(outerPointerGeo, pearlGoldMat);
      pointer.position.set(cosA * 2.742, 0.005, -sinA * 2.742);
      pointer.rotation.set(0.16, a, 0);
      pointer.castShadow = true;
      pointer.receiveShadow = true;
      spinGroup.add(pointer);

      const tipNode = new THREE.Mesh(gimbalJewelGeo, cardinalCrystalMat);
      tipNode.position.set(cosA * 2.915, 0.006, -sinA * 2.915);
      tipNode.scale.setScalar(0.88);
      spinGroup.add(tipNode);
    }

    ringRigs.push({
      gimbalGroup,
      spinGroup,
      baseY: 1.27,
      bobAmp: 0.024,
      bobSpeed: 0.74,
      bobPhase: 4.5,
      baseTilt: 0.102,
      maxTilt: 0.135,
      surgeLift: 0.014,
      baseSpinSpeed: 0.36, // CCW stately rotation
      basePrecessSpeed: 0.16,
      spinPhase: 1.4,
      precessPhase: 4.2,
      pointerLeanScale: 0.018,
    });
  }

  // -------------------------------------------------------------------------
  // 8. Pre-allocated Scratch State (STRICT ZERO PER-FRAME ALLOCATIONS)
  // -------------------------------------------------------------------------
  const tmpWorldPos = new THREE.Vector3();
  let smoothedEnergy = 1.0;
  let smoothedSurge = 0.0;
  let smoothedPointerX = 0.0;
  let smoothedPointerZ = 0.0;
  let smoothedPointerBoost = 0.0;
  let disposed = false;

  // Position rings cleanly for frame 0 even before first update()
  for (let i = 0; i < ringRigs.length; i++) {
    const rig = ringRigs[i];
    rig.gimbalGroup.position.y = rig.baseY;
    rig.gimbalGroup.rotation.set(
      Math.cos(rig.precessPhase) * rig.baseTilt,
      0,
      Math.sin(rig.precessPhase) * rig.baseTilt
    );
    rig.spinGroup.rotation.y = rig.spinPhase;
  }

  // -------------------------------------------------------------------------
  // 9. Quality Tier Adaptation & Per-Frame Update
  // -------------------------------------------------------------------------
  const setQuality = (quality: QualityTier): void => {
    if (disposed) return;
    const aniso = getAnisotropyForQuality(quality);
    for (let i = 0; i < disposableTextures.length; i++) {
      const tex = disposableTextures[i];
      if (tex.anisotropy !== aniso) {
        tex.anisotropy = aniso;
        tex.needsUpdate = true;
      }
    }
    compassPulseMesh.visible = true;
    vaneGlowInst.visible = quality !== 'balanced';
  };

  setQuality(ctx.quality);

  const update = (state: ElementUpdateState): void => {
    if (disposed) return;

    const dt = Math.min(Math.max(state.dt, 0), 0.1);
    const t = state.time;
    const intensity = Math.max(0.05, state.intensity);
    const surge = Math.max(0, Math.min(2.0, state.surge));

    // Smooth inertial energy tracking so gyroscopic acceleration feels physical
    const damp = 1.0 - Math.exp(-dt * 4.5);
    const targetEnergy = intensity + surge * 2.35;
    smoothedEnergy += (targetEnergy - smoothedEnergy) * damp;
    smoothedSurge += (surge - smoothedSurge) * damp;

    // Subtle pointer aerodynamic lean when hovering near the Air pedestal
    let targetPtrX = 0.0;
    let targetPtrZ = 0.0;
    let targetPtrBoost = 0.0;

    if (state.pointer.active && state.pointer.strength > 0.01) {
      group.getWorldPosition(tmpWorldPos);
      const dx = state.pointer.worldPos.x - tmpWorldPos.x;
      const dz = state.pointer.worldPos.z - tmpWorldPos.z;
      const distSq = dx * dx + dz * dz;
      const maxInfluenceR = 6.2;
      if (distSq < maxInfluenceR * maxInfluenceR) {
        const dist = Math.sqrt(distSq);
        const falloff = (1.0 - smoothstep(0.6, maxInfluenceR, dist)) * state.pointer.strength;
        const invDist = dist > 0.001 ? 1.0 / dist : 0.0;
        targetPtrX = dx * invDist * falloff;
        targetPtrZ = dz * invDist * falloff;
        targetPtrBoost = falloff;
      }
    }

    const ptrDamp = 1.0 - Math.exp(-dt * 6.0);
    smoothedPointerX += (targetPtrX - smoothedPointerX) * ptrDamp;
    smoothedPointerZ += (targetPtrZ - smoothedPointerZ) * ptrDamp;
    smoothedPointerBoost += (targetPtrBoost - smoothedPointerBoost) * ptrDamp;

    // 1. Update 3 Concentric Floating Gyroscopic Anemometer Rings
    const speedMult = 0.25 + smoothedEnergy * 0.82;
    const precessMult = 0.35 + smoothedEnergy * 0.62;

    for (let i = 0; i < ringRigs.length; i++) {
      const rig = ringRigs[i];
      rig.spinPhase += dt * rig.baseSpinSpeed * speedMult;
      rig.precessPhase += dt * rig.basePrecessSpeed * precessMult;

      // Gentle levitation hover & slight aerodynamic surge buoyancy (strictly within y = 0.85..1.75)
      const hoverBob = Math.sin(t * rig.bobSpeed + rig.bobPhase) * rig.bobAmp;
      rig.gimbalGroup.position.y = rig.baseY + hoverBob + smoothedSurge * rig.surgeLift;

      // Smooth harmonic gimbal tilt + slight aerodynamic lean with pointer breeze
      const tiltBreath = Math.sin(t * (0.65 + i * 0.19) + rig.bobPhase) * 0.014;
      const tiltAmp = Math.min(
        rig.maxTilt,
        rig.baseTilt + tiltBreath + smoothedSurge * 0.022
      );

      let tiltX = Math.cos(rig.precessPhase) * tiltAmp + smoothedPointerZ * rig.pointerLeanScale;
      let tiltZ = Math.sin(rig.precessPhase) * tiltAmp - smoothedPointerX * rig.pointerLeanScale;

      // Clamp total combined gimbal tilt to guarantee y in [0.85, 1.75] and zero clearance issues
      const totalTilt = Math.hypot(tiltX, tiltZ);
      if (totalTilt > rig.maxTilt && totalTilt > 0.0001) {
        const clampScale = rig.maxTilt / totalTilt;
        tiltX *= clampScale;
        tiltZ *= clampScale;
      }

      rig.gimbalGroup.rotation.set(tiltX, 0, tiltZ);
      rig.spinGroup.rotation.y = rig.spinPhase;
    }

    // 2. Subtle breathing luminescence on compass inlay, ring filigree & cardinal crystals
    const breathe = 0.5 + 0.5 * Math.sin(t * 1.45);
    compassDeckMat.emissiveIntensity =
      0.24 + breathe * 0.08 + intensity * 0.12 + smoothedSurge * 0.34 + smoothedPointerBoost * 0.1;

    cyanFiligreeMat.emissiveIntensity =
      0.28 + breathe * 0.1 + intensity * 0.12 + smoothedSurge * 0.38;

    cardinalCrystalMat.emissiveIntensity =
      0.32 + (0.5 + 0.5 * Math.sin(t * 2.1 + 0.8)) * 0.1 + intensity * 0.12 + smoothedSurge * 0.42;

    // Gentle hover & slow facet spin on the 4 cardinal wind-crystals
    for (let i = 0; i < cardinalCrystals.length; i++) {
      const crystal = cardinalCrystals[i];
      const phase = i * (Math.PI * 0.5);
      crystal.position.y = 0.695 + Math.sin(t * 1.85 + phase) * 0.022 + smoothedSurge * 0.03;
      crystal.rotation.y = t * (0.75 + smoothedSurge * 1.4) + phase;
    }

    // 3. Update Compass Resonance & Updraft Aperture Shaders
    compassPulseUniforms.uTime.value = t;
    compassPulseUniforms.uIntensity.value = intensity;
    compassPulseUniforms.uSurge.value = smoothedSurge;
    compassPulseUniforms.uPointerBoost.value = smoothedPointerBoost;

    apertureUniforms.uTime.value = t;
    apertureUniforms.uIntensity.value = intensity;
    apertureUniforms.uSurge.value = smoothedSurge;
  };

  // -------------------------------------------------------------------------
  // 10. Clean Resource Disposal
  // -------------------------------------------------------------------------
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    for (let i = 0; i < disposableInstancedMeshes.length; i++) {
      disposableInstancedMeshes[i].dispose();
    }
    for (let i = 0; i < disposableGeometries.length; i++) {
      disposableGeometries[i].dispose();
    }
    for (let i = 0; i < disposableMaterials.length; i++) {
      disposableMaterials[i].dispose();
    }
    for (let i = 0; i < disposableTextures.length; i++) {
      disposableTextures[i].dispose();
    }

    disposableInstancedMeshes.length = 0;
    disposableGeometries.length = 0;
    disposableMaterials.length = 0;
    disposableTextures.length = 0;
    cardinalCrystals.length = 0;
    ringRigs.length = 0;

    group.clear();
  };

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
