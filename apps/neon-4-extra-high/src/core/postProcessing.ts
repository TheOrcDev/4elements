import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { QualityTier } from './types';

export interface PostProcessingPipeline {
  readonly composer: EffectComposer;
  setSize(w: number, h: number): void;
  setQuality(q: QualityTier): void;
  setSurge(surge: number): void;
  render(time: number): void;
  dispose(): void;
}

const BASE_BLOOM_THRESHOLD = 1.08;
const BASE_BLOOM_STRENGTH = 0.24;
const SURGE_BLOOM_STRENGTH = 0.38;
const BASE_BLOOM_RADIUS = 0.40;
const SURGE_BLOOM_RADIUS = 0.46;
const BLOOM_SMOOTH_WIDTH = 0.06;

const BASE_CHROMATIC_ABERRATION = 0.0008;
const BASE_VIGNETTE_STRENGTH = 0.34;
const BASE_GRAIN_INTENSITY = 0.012;
const BASE_CONTRAST = 0.11;
const BASE_SATURATION = 1.07;

interface CinematicFinishUniforms {
  tDiffuse: THREE.IUniform<THREE.Texture | null>;
  uTime: THREE.IUniform<number>;
  uSurge: THREE.IUniform<number>;
  uChromaticAberration: THREE.IUniform<number>;
  uVignetteStrength: THREE.IUniform<number>;
  uGrainIntensity: THREE.IUniform<number>;
  uContrast: THREE.IUniform<number>;
  uSaturation: THREE.IUniform<number>;
}

const CinematicFinishShader = {
  name: 'CinematicFinishShader',
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0.0 },
    uSurge: { value: 0.0 },
    uChromaticAberration: { value: BASE_CHROMATIC_ABERRATION },
    uVignetteStrength: { value: BASE_VIGNETTE_STRENGTH },
    uGrainIntensity: { value: BASE_GRAIN_INTENSITY },
    uContrast: { value: BASE_CONTRAST },
    uSaturation: { value: BASE_SATURATION },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;

    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uSurge;
    uniform float uChromaticAberration;
    uniform float uVignetteStrength;
    uniform float uGrainIntensity;
    uniform float uContrast;
    uniform float uSaturation;

    varying vec2 vUv;

    float interleavedGradientNoise(vec2 pixelCoord, float frameSeed) {
      vec2 p = pixelCoord + vec2(frameSeed * 5.588238, frameSeed * 7.123456);
      return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float distSq = dot(centered, centered);

      // 1. Ultra-subtle radial chromatic aberration concentrated near screen edges.
      // Remains zero at center so hero elements stay razor-sharp.
      float caStrength = uChromaticAberration * (1.0 + uSurge * 0.95);
      vec2 caShift = centered * (distSq * 2.8) * caStrength;

      vec4 centerTexel = texture2D(tDiffuse, vUv);
      float r = texture2D(tDiffuse, clamp(vUv + caShift, 0.0, 1.0)).r;
      float g = centerTexel.g;
      float b = texture2D(tDiffuse, clamp(vUv - caShift, 0.0, 1.0)).b;
      vec3 color = max(vec3(0.0), vec3(r, g, b));

      // 2. HDR-preserving S-curve contrast pivoted at 18% middle grey in linear space.
      // Compresses luminance rationally, applies gentle smoothstep contrast, and maps
      // back to linear HDR without clipping emissive highlights above 1.0.
      float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
      if (luma > 0.00001) {
        float pivot = 0.18;
        float p = luma / (luma + pivot);
        float pCurve = p * p * (3.0 - 2.0 * p);
        float contrastAmt = uContrast + uSurge * 0.03;
        float pOut = mix(p, pCurve, contrastAmt);
        float lumaOut = pivot * pOut / max(1.0 - pOut, 0.0002);
        float lumaGain = clamp(lumaOut / luma, 0.78, 1.18);
        color *= lumaGain;
        luma *= lumaGain;
      }

      // 3. Subtle saturation polish with smooth highlight rolloff so blinding HDR
      // flame and plasma cores retain natural incandescent purity through ACES.
      float highlightGuard = 1.0 - smoothstep(1.1, 3.2, luma);
      float sat = 1.0 + ((uSaturation - 1.0) + uSurge * 0.04) * (0.35 + 0.65 * highlightGuard);
      color = max(vec3(0.0), mix(vec3(luma), color, sat));

      // 4. Gentle photographic lens vignette framing the sanctum without crushing corners.
      float vigMask = smoothstep(0.16, 0.72, distSq * 1.38);
      float vignette = 1.0 - vigMask * (uVignetteStrength * (1.0 - uSurge * 0.12));
      color *= vignette;

      // 5. Subtle animated micro film-grain (24fps triangular IGN dithering) scaled
      // perceptually for linear HDR input so twilight sky gradients have zero banding.
      float frameSeed = floor(mod(uTime * 24.0, 256.0));
      float n1 = interleavedGradientNoise(gl_FragCoord.xy, frameSeed);
      float n2 = interleavedGradientNoise(gl_FragCoord.xy + vec2(37.0, 17.0), frameSeed + 19.37);
      float triGrain = n1 - n2;

      float postLuma = dot(color, vec3(0.2126, 0.7152, 0.0722));
      float perceptualScale = (0.075 + 1.35 * sqrt(clamp(postLuma, 0.0, 1.0)))
        * (1.0 - smoothstep(1.0, 2.4, postLuma));
      color = max(vec3(0.0), color + vec3(triGrain * uGrainIntensity * perceptualScale));

      gl_FragColor = vec4(color, centerTexel.a);
    }
  `,
};

function resolveMsaaSamples(renderer: THREE.WebGLRenderer, quality: QualityTier): number {
  if (quality === 'balanced' || !renderer.capabilities.isWebGL2) {
    return 0;
  }
  const maxSamples = renderer.capabilities.maxSamples ?? 4;
  return Math.min(4, Math.max(0, maxSamples));
}

function createHdrRenderTarget(
  width: number,
  height: number,
  samples: number,
): THREE.WebGLRenderTarget {
  const target = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
    samples,
  });
  target.texture.name = 'SanctumHDR.rt';
  return target;
}

export function createPostProcessing(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  quality: QualityTier = 'high',
): PostProcessingPipeline {
  const initialSize = new THREE.Vector2();
  renderer.getSize(initialSize);

  let logicalWidth = Math.max(
    2,
    Math.floor(initialSize.x > 0 ? initialSize.x : window.innerWidth || 1280),
  );
  let logicalHeight = Math.max(
    2,
    Math.floor(initialSize.y > 0 ? initialSize.y : window.innerHeight || 720),
  );
  let currentPixelRatio = renderer.getPixelRatio();
  let currentSamples = resolveMsaaSamples(renderer, quality);
  let disposed = false;

  const effectiveWidth = Math.max(2, Math.floor(logicalWidth * currentPixelRatio));
  const effectiveHeight = Math.max(2, Math.floor(logicalHeight * currentPixelRatio));

  // 1. Half-float MSAA HDR render target so values > 1.0 survive cleanly into bloom
  const renderTarget = createHdrRenderTarget(effectiveWidth, effectiveHeight, currentSamples);
  const composer = new EffectComposer(renderer, renderTarget);
  composer.setPixelRatio(currentPixelRatio);
  composer.setSize(logicalWidth, logicalHeight);

  // 2. Scene beauty render pass
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  // 3. Calibrated HDR UnrealBloomPass
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(effectiveWidth, effectiveHeight),
    BASE_BLOOM_STRENGTH,
    BASE_BLOOM_RADIUS,
    BASE_BLOOM_THRESHOLD,
  );
  const highPassUniforms = bloomPass.highPassUniforms as Record<string, THREE.IUniform | undefined>;
  if (highPassUniforms.smoothWidth) {
    highPassUniforms.smoothWidth.value = BLOOM_SMOOTH_WIDTH;
  }
  composer.addPass(bloomPass);

  // 4. Custom Cinematic Finish ShaderPass
  const cinematicPass = new ShaderPass(CinematicFinishShader);
  const cinematicUniforms = cinematicPass.uniforms as unknown as CinematicFinishUniforms;
  composer.addPass(cinematicPass);

  // 5. OutputPass for ACESFilmic tone mapping + linear-to-sRGB conversion
  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  const applyComposerSize = (): void => {
    const nextPixelRatio = renderer.getPixelRatio();
    const effW = Math.max(2, Math.floor(logicalWidth * nextPixelRatio));
    const effH = Math.max(2, Math.floor(logicalHeight * nextPixelRatio));

    if (nextPixelRatio !== currentPixelRatio) {
      currentPixelRatio = nextPixelRatio;
      composer.setPixelRatio(currentPixelRatio);
    }

    composer.setSize(logicalWidth, logicalHeight);
    bloomPass.resolution.set(effW, effH);
  };

  // Ensure all passes match exact single-DPR effective dimensions
  applyComposerSize();

  const setSize = (w: number, h: number): void => {
    if (disposed) return;
    logicalWidth = Math.max(2, Math.floor(w));
    logicalHeight = Math.max(2, Math.floor(h));
    applyComposerSize();
  };

  const setQuality = (q: QualityTier): void => {
    if (disposed) return;
    const nextSamples = resolveMsaaSamples(renderer, q);
    const nextPixelRatio = renderer.getPixelRatio();
    const effW = Math.max(2, Math.floor(logicalWidth * nextPixelRatio));
    const effH = Math.max(2, Math.floor(logicalHeight * nextPixelRatio));

    if (nextSamples !== currentSamples) {
      currentSamples = nextSamples;
      const nextTarget = createHdrRenderTarget(effW, effH, currentSamples);
      composer.reset(nextTarget);
    }

    applyComposerSize();
  };

  const setSurge = (surge: number): void => {
    if (disposed) return;
    const clamped = Number.isFinite(surge) ? THREE.MathUtils.clamp(surge, 0, 1) : 0;
    bloomPass.strength = THREE.MathUtils.lerp(
      BASE_BLOOM_STRENGTH,
      SURGE_BLOOM_STRENGTH,
      clamped,
    );
    bloomPass.radius = THREE.MathUtils.lerp(
      BASE_BLOOM_RADIUS,
      SURGE_BLOOM_RADIUS,
      clamped,
    );
    bloomPass.threshold = BASE_BLOOM_THRESHOLD;
    cinematicUniforms.uSurge.value = clamped;
  };

  const render = (time: number): void => {
    if (disposed) return;

    const dpr = renderer.getPixelRatio();
    if (dpr !== currentPixelRatio) {
      applyComposerSize();
    }

    cinematicUniforms.uTime.value = Number.isFinite(time) ? time % 1000.0 : 0.0;
    composer.render();
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    renderPass.dispose();
    bloomPass.materialHighPassFilter.dispose();
    bloomPass.dispose();
    cinematicPass.dispose();
    outputPass.dispose();
    composer.dispose();
  };

  return {
    composer,
    setSize,
    setQuality,
    setSurge,
    render,
    dispose,
  };
}
