import type * as THREE from 'three';
import type { ElementId, ElementIntensities } from '../core/types';
import {
  CONFLUENCE_ANCHOR,
  DEFAULT_ELEMENT_INTENSITIES,
  ELEMENT_ANCHORS,
  ELEMENT_IDS,
} from '../core/constants';

export interface AudioEngine {
  toggle(): Promise<boolean>;
  setEnabled(on: boolean): Promise<boolean>;
  isEnabled(): boolean;
  update(
    cameraPos: THREE.Vector3,
    surge: number,
    intensities: ElementIntensities,
  ): void;
  dispose(): void;
}

type AudioContextCtor = typeof AudioContext;

interface GlobalWithAudio {
  AudioContext?: AudioContextCtor;
  webkitAudioContext?: AudioContextCtor;
}

interface FireLayer {
  outputGain: GainNode;
  panner: StereoPannerNode | null;
  rumbleFilter: BiquadFilterNode;
  rumbleGain: GainNode;
  flameFilter: BiquadFilterNode;
  flameGain: GainNode;
  crackleGain: GainNode;
  crackleFilterA: BiquadFilterNode;
  crackleFilterB: BiquadFilterNode;
  burstInput: GainNode;
}

interface WaterLayer {
  outputGain: GainNode;
  panner: StereoPannerNode | null;
  surfFilter: BiquadFilterNode;
  surfGain: GainNode;
  brookFilter: BiquadFilterNode;
  shimmerFilter: BiquadFilterNode;
  shimmerGain: GainNode;
  dropletGain: GainNode;
}

interface EarthLayer {
  outputGain: GainNode;
  panner: StereoPannerNode | null;
  droneFilter: BiquadFilterNode;
  droneGain: GainNode;
  subRumbleGain: GainNode;
  bellBusGain: GainNode;
}

interface AirLayer {
  outputGain: GainNode;
  panner: StereoPannerNode | null;
  breezeFilter: BiquadFilterNode;
  breezeGain: GainNode;
  whistlePrimary: BiquadFilterNode;
  whistleTwin: BiquadFilterNode;
  whistleGain: GainNode;
  gustPrimaryDepthA: GainNode;
  gustPrimaryDepthB: GainNode;
  gustTwinDepthA: GainNode;
  gustTwinDepthB: GainNode;
}

interface AudioGraph {
  ctx: AudioContext;
  masterBus: GainNode;
  masterGain: GainNode;
  sources: AudioScheduledSourceNode[];
  nodes: AudioNode[];
  crackleBurstBuffer: AudioBuffer;
  fire: FireLayer;
  water: WaterLayer;
  earth: EarthLayer;
  air: AirLayer;
}

const MASTER_TARGET_GAIN = 0.72;
const FADE_IN_TIME_CONSTANT = 0.09;
const FADE_OUT_TIME_CONSTANT = 0.055;
const SUSPEND_DELAY_MS = 280;
const PARAM_SMOOTH_TC = 0.085;
const FILTER_SMOOTH_TC = 0.14;
const MIN_UPDATE_INTERVAL_SEC = 0.032;
const ACOUSTIC_ANCHOR_Y = 2.0;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothParam(
  param: AudioParam,
  target: number,
  now: number,
  timeConstant: number,
): void {
  if (!Number.isFinite(target) || !Number.isFinite(now)) return;
  try {
    param.setTargetAtTime(target, now, Math.max(0.004, timeConstant));
  } catch {
    // Ignore parameter scheduling errors if context is closing
  }
}

function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getAudioContextCtor(): AudioContextCtor | null {
  const g = globalThis as unknown as GlobalWithAudio;
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

/**
 * Equal-power loop crossfade so looped noise buffers never click at boundaries.
 */
function crossfadeLoopChannel(
  extended: Float32Array,
  length: number,
  fadeSamples: number,
): Float32Array {
  const out = new Float32Array(length);
  out.set(extended.subarray(0, length));
  for (let i = 0; i < fadeSamples; i++) {
    const t = i / fadeSamples;
    const fadeIn = Math.sin(t * Math.PI * 0.5);
    const fadeOut = Math.cos(t * Math.PI * 0.5);
    out[i] = out[i] * fadeIn + extended[length + i] * fadeOut;
  }
  return out;
}

/**
 * Stereo warm Brownian/red noise buffer for volcanic fire rumble and tectonic lows.
 */
function createBrownNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const length = Math.max(1024, Math.floor(sr * seconds));
  const fade = Math.min(Math.floor(sr * 0.18), Math.floor(length * 0.15));
  const total = length + fade;
  const buffer = ctx.createBuffer(2, length, sr);
  const rand = createPrng(0x4f495245);

  for (let ch = 0; ch < 2; ch++) {
    const raw = new Float32Array(total);
    let last = 0;
    let peak = 0.0001;
    for (let i = 0; i < total; i++) {
      const white = rand() * 2 - 1;
      last = (last + 0.025 * white) / 1.025;
      // Gentle DC leak prevention
      last *= 0.9992;
      raw[i] = last;
      const abs = Math.abs(last);
      if (abs > peak) peak = abs;
    }
    const norm = 0.85 / peak;
    for (let i = 0; i < total; i++) raw[i] *= norm;
    buffer.getChannelData(ch).set(crossfadeLoopChannel(raw, length, fade));
  }
  return buffer;
}

/**
 * Stereo Paul Kellet pink noise buffer (1/f organic spectrum) for surf, babble, wind, and flame body.
 */
function createPinkNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const length = Math.max(1024, Math.floor(sr * seconds));
  const fade = Math.min(Math.floor(sr * 0.2), Math.floor(length * 0.15));
  const total = length + fade;
  const buffer = ctx.createBuffer(2, length, sr);
  const rand = createPrng(0x57415452);

  for (let ch = 0; ch < 2; ch++) {
    const raw = new Float32Array(total);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    let peak = 0.0001;

    for (let i = 0; i < total; i++) {
      const white = rand() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      const sample = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
      b6 = white * 0.115926;
      raw[i] = sample;
      const abs = Math.abs(sample);
      if (abs > peak) peak = abs;
    }
    const norm = 0.82 / peak;
    for (let i = 0; i < total; i++) raw[i] *= norm;
    buffer.getChannelData(ch).set(crossfadeLoopChannel(raw, length, fade));
  }
  return buffer;
}

/**
 * Stereo sparse soft impulse grain buffer for continuous organic ember crackles.
 */
function createCrackleGrainBuffer(
  ctx: AudioContext,
  seconds: number,
): AudioBuffer {
  const sr = ctx.sampleRate;
  const length = Math.max(1024, Math.floor(sr * seconds));
  const fade = Math.min(Math.floor(sr * 0.12), Math.floor(length * 0.15));
  const total = length + fade;
  const buffer = ctx.createBuffer(2, length, sr);
  const rand = createPrng(0x454d4252);

  for (let ch = 0; ch < 2; ch++) {
    const raw = new Float32Array(total);
    // Scatter soft micro-grains (~26 grains/sec per channel with power-law amplitudes)
    const grainCount = Math.floor(seconds * 28);
    for (let g = 0; g < grainCount; g++) {
      const start = Math.floor(rand() * (total - 256));
      const grainLen = Math.floor((0.0012 + rand() * 0.0038) * sr);
      const amp = Math.pow(rand(), 2.6) * 0.92 + 0.08;
      const polarity = rand() > 0.5 ? 1 : -1;
      const decayRate = 4.5 + rand() * 5.0;

      for (let i = 0; i < grainLen && start + i < total; i++) {
        const u = i / grainLen;
        // Smooth soft attack + exponential decay so grains never sound like digital clicks
        const env = Math.sin(Math.min(1, u * 6) * Math.PI * 0.5) * Math.exp(-u * decayRate);
        const microNoise = (rand() * 2 - 1) * 0.65 + polarity * 0.35;
        raw[start + i] += microNoise * env * amp;
      }
    }

    // Soft-clip to keep crackle bursts warm and controlled
    for (let i = 0; i < total; i++) {
      raw[i] = Math.tanh(raw[i] * 1.4) * 0.85;
    }
    buffer.getChannelData(ch).set(crossfadeLoopChannel(raw, length, fade));
  }
  return buffer;
}

/**
 * Short 36ms impulse burst buffer used for live stochastic fire ember pops.
 */
function createSingleBurstBuffer(ctx: AudioContext): AudioBuffer {
  const sr = ctx.sampleRate;
  const length = Math.max(256, Math.floor(sr * 0.036));
  const buffer = ctx.createBuffer(1, length, sr);
  const data = buffer.getChannelData(0);
  const rand = createPrng(0x504f5053);

  for (let i = 0; i < length; i++) {
    const u = i / length;
    const attack = Math.min(1, u * 18);
    const decay = Math.exp(-u * 9.5);
    data[i] = (rand() * 2 - 1) * attack * decay;
  }
  return buffer;
}

export function createAudioEngine(): AudioEngine {
  let graph: AudioGraph | null = null;
  let enabled = false;
  let desiredEnabled = false;
  let disposed = false;
  let toggleEpoch = 0;
  let suspendTimer: ReturnType<typeof setTimeout> | null = null;

  // Cached latest scene state so audio enters immediately with the right spatial balance
  let lastCamX = 0;
  let lastCamY = 12.6;
  let lastCamZ = 22.8;
  let lastSurge = 0;
  const lastIntensities: ElementIntensities = {
    ...DEFAULT_ELEMENT_INTENSITIES,
  };
  let lastBurstTimeSec = 0;
  let nextBurstCooldownSec = 0.18;
  let lastMixUpdateSec = -1;

  const track = <T extends AudioNode>(nodes: AudioNode[], node: T): T => {
    nodes.push(node);
    return node;
  };

  const trackSource = <T extends AudioScheduledSourceNode>(
    nodes: AudioNode[],
    sources: AudioScheduledSourceNode[],
    source: T,
  ): T => {
    nodes.push(source);
    sources.push(source);
    return source;
  };

  function createLoopedNoise(
    ctx: AudioContext,
    nodes: AudioNode[],
    sources: AudioScheduledSourceNode[],
    buffer: AudioBuffer,
    playbackRate: number,
    offsetSec: number,
  ): AudioBufferSourceNode {
    const src = trackSource(nodes, sources, ctx.createBufferSource());
    src.buffer = buffer;
    src.loop = true;
    src.playbackRate.value = playbackRate;
    const safeOffset = offsetSec % Math.max(0.1, buffer.duration);
    src.start(0, safeOffset);
    return src;
  }

  function createLfo(
    ctx: AudioContext,
    nodes: AudioNode[],
    sources: AudioScheduledSourceNode[],
    frequencyHz: number,
    depth: number,
    target: AudioParam,
  ): GainNode {
    const osc = trackSource(nodes, sources, ctx.createOscillator());
    osc.type = 'sine';
    osc.frequency.value = frequencyHz;
    const depthGain = track(nodes, ctx.createGain());
    depthGain.gain.value = depth;
    osc.connect(depthGain);
    depthGain.connect(target);
    osc.start(0);
    return depthGain;
  }

  function createLayerOutput(
    ctx: AudioContext,
    nodes: AudioNode[],
    masterBus: GainNode,
  ): { outputGain: GainNode; panner: StereoPannerNode | null } {
    const outputGain = track(nodes, ctx.createGain());
    outputGain.gain.value = 0.0001;
    let panner: StereoPannerNode | null = null;
    if (typeof ctx.createStereoPanner === 'function') {
      panner = track(nodes, ctx.createStereoPanner());
      panner.pan.value = 0;
      outputGain.connect(panner);
      panner.connect(masterBus);
    } else {
      outputGain.connect(masterBus);
    }
    return { outputGain, panner };
  }

  function buildFireLayer(
    ctx: AudioContext,
    nodes: AudioNode[],
    sources: AudioScheduledSourceNode[],
    masterBus: GainNode,
    brownNoise: AudioBuffer,
    pinkNoise: AudioBuffer,
    crackleNoise: AudioBuffer,
  ): FireLayer {
    const { outputGain, panner } = createLayerOutput(ctx, nodes, masterBus);

    // 1A. Warm low volcanic furnace rumble
    const rumbleSrc = createLoopedNoise(ctx, nodes, sources, brownNoise, 0.88, 0.3);
    const rumbleFilter = track(nodes, ctx.createBiquadFilter());
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.value = 120;
    rumbleFilter.Q.value = 1.35;

    const rumbleGain = track(nodes, ctx.createGain());
    rumbleGain.gain.value = 0.58;

    rumbleSrc.connect(rumbleFilter);
    rumbleFilter.connect(rumbleGain);
    rumbleGain.connect(outputGain);

    // Organic flame-breath LFOs on rumble cutoff & amplitude
    createLfo(ctx, nodes, sources, 0.23, 22, rumbleFilter.frequency);
    createLfo(ctx, nodes, sources, 0.61, 11, rumbleFilter.frequency);
    createLfo(ctx, nodes, sources, 0.31, 0.085, rumbleGain.gain);

    // 1B. Convection flame body whoosh
    const flameSrc = createLoopedNoise(ctx, nodes, sources, pinkNoise, 0.92, 1.4);
    const flameFilter = track(nodes, ctx.createBiquadFilter());
    flameFilter.type = 'bandpass';
    flameFilter.frequency.value = 340;
    flameFilter.Q.value = 0.95;

    const flameGain = track(nodes, ctx.createGain());
    flameGain.gain.value = 0.16;

    flameSrc.connect(flameFilter);
    flameFilter.connect(flameGain);
    flameGain.connect(outputGain);

    createLfo(ctx, nodes, sources, 0.41, 52, flameFilter.frequency);
    createLfo(ctx, nodes, sources, 0.47, 0.035, flameGain.gain);

    // 1C. Polyrhythmic bandpass-filtered crackle grains (zero audible loop repetition)
    const crackleA = createLoopedNoise(ctx, nodes, sources, crackleNoise, 1.0, 0.0);
    const crackleB = createLoopedNoise(ctx, nodes, sources, crackleNoise, 0.77, 1.9);

    const crackleFilterA = track(nodes, ctx.createBiquadFilter());
    crackleFilterA.type = 'bandpass';
    crackleFilterA.frequency.value = 2150;
    crackleFilterA.Q.value = 2.1;

    const crackleFilterB = track(nodes, ctx.createBiquadFilter());
    crackleFilterB.type = 'bandpass';
    crackleFilterB.frequency.value = 3650;
    crackleFilterB.Q.value = 2.6;

    const crackleWarmth = track(nodes, ctx.createBiquadFilter());
    crackleWarmth.type = 'highshelf';
    crackleWarmth.frequency.value = 5600;
    crackleWarmth.gain.value = -5.0;

    const crackleGain = track(nodes, ctx.createGain());
    crackleGain.gain.value = 0.22;

    const burstInput = track(nodes, ctx.createGain());
    burstInput.gain.value = 0.55;

    crackleA.connect(crackleFilterA);
    crackleB.connect(crackleFilterB);
    crackleFilterA.connect(crackleWarmth);
    crackleFilterB.connect(crackleWarmth);
    burstInput.connect(crackleWarmth);
    crackleWarmth.connect(crackleGain);
    crackleGain.connect(outputGain);

    createLfo(ctx, nodes, sources, 0.29, 0.045, crackleGain.gain);

    return {
      outputGain,
      panner,
      rumbleFilter,
      rumbleGain,
      flameFilter,
      flameGain,
      crackleGain,
      crackleFilterA,
      crackleFilterB,
      burstInput,
    };
  }

  function buildWaterLayer(
    ctx: AudioContext,
    nodes: AudioNode[],
    sources: AudioScheduledSourceNode[],
    masterBus: GainNode,
    pinkNoise: AudioBuffer,
    brownNoise: AudioBuffer,
  ): WaterLayer {
    const { outputGain, panner } = createLayerOutput(ctx, nodes, masterBus);

    // 2A. Lush dual-LFO modulated ocean surf (incommensurate 9.1s + 5.8s tide waves)
    const surfPink = createLoopedNoise(ctx, nodes, sources, pinkNoise, 0.84, 0.8);
    const surfUnder = createLoopedNoise(ctx, nodes, sources, brownNoise, 0.72, 2.1);

    const surfUnderGain = track(nodes, ctx.createGain());
    surfUnderGain.gain.value = 0.26;

    const surfFilter = track(nodes, ctx.createBiquadFilter());
    surfFilter.type = 'lowpass';
    surfFilter.frequency.value = 420;
    surfFilter.Q.value = 0.85;

    const surfGain = track(nodes, ctx.createGain());
    surfGain.gain.value = 0.48;

    surfPink.connect(surfFilter);
    surfUnder.connect(surfUnderGain);
    surfUnderGain.connect(surfFilter);
    surfFilter.connect(surfGain);
    surfGain.connect(outputGain);

    // Dual incommensurate LFOs for rolling surf swells
    createLfo(ctx, nodes, sources, 0.11, 165, surfFilter.frequency);
    createLfo(ctx, nodes, sources, 0.173, 95, surfFilter.frequency);
    createLfo(ctx, nodes, sources, 0.11, 0.15, surfGain.gain);
    createLfo(ctx, nodes, sources, 0.173, 0.09, surfGain.gain);

    // 2B. Gentle crystalline babbling bandpass shimmer
    const babbleSrc = createLoopedNoise(ctx, nodes, sources, pinkNoise, 1.09, 3.2);

    const brookFilter = track(nodes, ctx.createBiquadFilter());
    brookFilter.type = 'bandpass';
    brookFilter.frequency.value = 1420;
    brookFilter.Q.value = 3.8;

    const shimmerFilter = track(nodes, ctx.createBiquadFilter());
    shimmerFilter.type = 'bandpass';
    shimmerFilter.frequency.value = 2950;
    shimmerFilter.Q.value = 5.4;

    const shimmerGain = track(nodes, ctx.createGain());
    shimmerGain.gain.value = 0.18;

    babbleSrc.connect(brookFilter);
    babbleSrc.connect(shimmerFilter);
    brookFilter.connect(shimmerGain);
    shimmerFilter.connect(shimmerGain);
    shimmerGain.connect(outputGain);

    createLfo(ctx, nodes, sources, 0.37, 320, brookFilter.frequency);
    createLfo(ctx, nodes, sources, 0.53, 500, shimmerFilter.frequency);
    createLfo(ctx, nodes, sources, 0.29, 0.06, shimmerGain.gain);

    // 2C. Delicate liquid harmonic resonance (crystalline spring shimmer)
    const dropletGain = track(nodes, ctx.createGain());
    dropletGain.gain.value = 0.014;
    dropletGain.connect(outputGain);

    const dropletFreqs = [528, 792];
    const dropletLfoRates = [0.19, 0.27];
    for (let i = 0; i < dropletFreqs.length; i++) {
      const osc = trackSource(nodes, sources, ctx.createOscillator());
      osc.type = 'sine';
      osc.frequency.value = dropletFreqs[i];

      const voiceGain = track(nodes, ctx.createGain());
      voiceGain.gain.value = 0.5;
      createLfo(ctx, nodes, sources, dropletLfoRates[i], 0.42, voiceGain.gain);

      osc.connect(voiceGain);
      voiceGain.connect(dropletGain);
      osc.start(0);
    }

    return {
      outputGain,
      panner,
      surfFilter,
      surfGain,
      brookFilter,
      shimmerFilter,
      shimmerGain,
      dropletGain,
    };
  }

  function buildEarthLayer(
    ctx: AudioContext,
    nodes: AudioNode[],
    sources: AudioScheduledSourceNode[],
    masterBus: GainNode,
    brownNoise: AudioBuffer,
  ): EarthLayer {
    const { outputGain, panner } = createLayerOutput(ctx, nodes, masterBus);

    // 3A. Deep warm resonant subterranean harmonic drone (tuned fifths 55Hz + 82.5Hz)
    const droneFilter = track(nodes, ctx.createBiquadFilter());
    droneFilter.type = 'lowpass';
    droneFilter.frequency.value = 195;
    droneFilter.Q.value = 1.65;

    const droneGain = track(nodes, ctx.createGain());
    droneGain.gain.value = 0.34;

    droneFilter.connect(droneGain);
    droneGain.connect(outputGain);

    createLfo(ctx, nodes, sources, 0.085, 40, droneFilter.frequency);
    createLfo(ctx, nodes, sources, 0.063, 0.035, droneGain.gain);

    // Fundamental A1 (55 Hz), Pythagorean 3:2 fifth E2 (82.5 Hz), subtle detuned warm triangles, gentle A2 (110 Hz)
    const droneVoices: ReadonlyArray<{
      freq: number;
      type: OscillatorType;
      level: number;
    }> = [
      { freq: 55.0, type: 'sine', level: 0.46 },
      { freq: 55.17, type: 'triangle', level: 0.14 },
      { freq: 82.5, type: 'sine', level: 0.34 },
      { freq: 82.66, type: 'triangle', level: 0.11 },
      { freq: 110.0, type: 'sine', level: 0.12 },
    ];

    for (const voice of droneVoices) {
      const osc = trackSource(nodes, sources, ctx.createOscillator());
      osc.type = voice.type;
      osc.frequency.value = voice.freq;

      const vGain = track(nodes, ctx.createGain());
      vGain.gain.value = voice.level;

      osc.connect(vGain);
      vGain.connect(droneFilter);
      osc.start(0);
    }

    // Subtle deep stone tectonic bed
    const subNoise = createLoopedNoise(ctx, nodes, sources, brownNoise, 0.55, 3.7);
    const subFilter = track(nodes, ctx.createBiquadFilter());
    subFilter.type = 'lowpass';
    subFilter.frequency.value = 74;
    subFilter.Q.value = 1.1;

    const subRumbleGain = track(nodes, ctx.createGain());
    subRumbleGain.gain.value = 0.22;

    subNoise.connect(subFilter);
    subFilter.connect(subRumbleGain);
    subRumbleGain.connect(outputGain);

    // 3B. Subtle crystalline high bell overtone shimmer (pure harmonic overtones of 55Hz)
    const bellBusGain = track(nodes, ctx.createGain());
    bellBusGain.gain.value = 0.042;
    bellBusGain.connect(outputGain);

    const bellPartials: ReadonlyArray<{
      freq: number;
      base: number;
      lfoHz: number;
    }> = [
      { freq: 660.0, base: 0.36, lfoHz: 0.071 },
      { freq: 880.0, base: 0.26, lfoHz: 0.113 },
      { freq: 1320.0, base: 0.18, lfoHz: 0.157 },
      { freq: 1980.0, base: 0.11, lfoHz: 0.211 },
    ];

    for (const partial of bellPartials) {
      const osc = trackSource(nodes, sources, ctx.createOscillator());
      osc.type = 'sine';
      osc.frequency.value = partial.freq;

      const shimmerVca = track(nodes, ctx.createGain());
      shimmerVca.gain.value = partial.base;
      createLfo(ctx, nodes, sources, partial.lfoHz, partial.base * 0.82, shimmerVca.gain);

      osc.connect(shimmerVca);
      shimmerVca.connect(bellBusGain);
      osc.start(0);
    }

    return {
      outputGain,
      panner,
      droneFilter,
      droneGain,
      subRumbleGain,
      bellBusGain,
    };
  }

  function buildAirLayer(
    ctx: AudioContext,
    nodes: AudioNode[],
    sources: AudioScheduledSourceNode[],
    masterBus: GainNode,
    pinkNoise: AudioBuffer,
  ): AirLayer {
    const { outputGain, panner } = createLayerOutput(ctx, nodes, masterBus);

    // 4A. Wide atmospheric breeze bed
    const breezeSrc = createLoopedNoise(ctx, nodes, sources, pinkNoise, 1.0, 2.5);
    const breezeFilter = track(nodes, ctx.createBiquadFilter());
    breezeFilter.type = 'bandpass';
    breezeFilter.frequency.value = 560;
    breezeFilter.Q.value = 1.15;

    const breezeGain = track(nodes, ctx.createGain());
    breezeGain.gain.value = 0.22;

    breezeSrc.connect(breezeFilter);
    breezeFilter.connect(breezeGain);
    breezeGain.connect(outputGain);

    createLfo(ctx, nodes, sources, 0.13, 110, breezeFilter.frequency);
    createLfo(ctx, nodes, sources, 0.15, 0.055, breezeGain.gain);

    // 4B. Sweeping resonant bandpass wind whistle (primary + fifth harmonic twin)
    const whistleSrcA = createLoopedNoise(ctx, nodes, sources, pinkNoise, 1.03, 0.4);
    const whistleSrcB = createLoopedNoise(ctx, nodes, sources, pinkNoise, 0.96, 4.1);

    const whistlePrimary = track(nodes, ctx.createBiquadFilter());
    whistlePrimary.type = 'bandpass';
    whistlePrimary.frequency.value = 700;
    whistlePrimary.Q.value = 7.2;

    const whistleTwin = track(nodes, ctx.createBiquadFilter());
    whistleTwin.type = 'bandpass';
    whistleTwin.frequency.value = 1050;
    whistleTwin.Q.value = 8.4;

    const twinBalance = track(nodes, ctx.createGain());
    twinBalance.gain.value = 0.56;

    const whistleGain = track(nodes, ctx.createGain());
    whistleGain.gain.value = 0.28;

    whistleSrcA.connect(whistlePrimary);
    whistleSrcB.connect(whistleTwin);
    whistlePrimary.connect(whistleGain);
    whistleTwin.connect(twinBalance);
    twinBalance.connect(whistleGain);
    whistleGain.connect(outputGain);

    // Shared slow gust LFOs gliding both resonant peaks gracefully
    const gustLfoA = trackSource(nodes, sources, ctx.createOscillator());
    gustLfoA.type = 'sine';
    gustLfoA.frequency.value = 0.095;
    gustLfoA.start(0);

    const gustLfoB = trackSource(nodes, sources, ctx.createOscillator());
    gustLfoB.type = 'sine';
    gustLfoB.frequency.value = 0.21;
    gustLfoB.start(0);

    const gustPrimaryDepthA = track(nodes, ctx.createGain());
    gustPrimaryDepthA.gain.value = 190;
    gustLfoA.connect(gustPrimaryDepthA);
    gustPrimaryDepthA.connect(whistlePrimary.frequency);

    const gustPrimaryDepthB = track(nodes, ctx.createGain());
    gustPrimaryDepthB.gain.value = 85;
    gustLfoB.connect(gustPrimaryDepthB);
    gustPrimaryDepthB.connect(whistlePrimary.frequency);

    const gustTwinDepthA = track(nodes, ctx.createGain());
    gustTwinDepthA.gain.value = 260;
    gustLfoA.connect(gustTwinDepthA);
    gustTwinDepthA.connect(whistleTwin.frequency);

    const gustTwinDepthB = track(nodes, ctx.createGain());
    gustTwinDepthB.gain.value = 115;
    gustLfoB.connect(gustTwinDepthB);
    gustTwinDepthB.connect(whistleTwin.frequency);

    // Gentle gust loudness swells tied to primary gust LFO
    const gustAmpDepthA = track(nodes, ctx.createGain());
    gustAmpDepthA.gain.value = 0.095;
    gustLfoA.connect(gustAmpDepthA);
    gustAmpDepthA.connect(whistleGain.gain);

    const gustAmpDepthB = track(nodes, ctx.createGain());
    gustAmpDepthB.gain.value = 0.045;
    gustLfoB.connect(gustAmpDepthB);
    gustAmpDepthB.connect(whistleGain.gain);

    return {
      outputGain,
      panner,
      breezeFilter,
      breezeGain,
      whistlePrimary,
      whistleTwin,
      whistleGain,
      gustPrimaryDepthA,
      gustPrimaryDepthB,
      gustTwinDepthA,
      gustTwinDepthB,
    };
  }

  function ensureGraph(): AudioGraph | null {
    if (disposed) return null;
    if (graph) return graph;

    const AudioCtx = getAudioContextCtor();
    if (!AudioCtx) return null;

    let ctx: AudioContext;
    try {
      ctx = new AudioCtx();
    } catch {
      return null;
    }

    const nodes: AudioNode[] = [];
    const sources: AudioScheduledSourceNode[] = [];

    try {
      // Master bus -> gentle silk warmth lowpass -> mastering compressor -> masterGain -> destination
      const masterBus = track(nodes, ctx.createGain());
      masterBus.gain.value = 1.0;

      const warmthFilter = track(nodes, ctx.createBiquadFilter());
      warmthFilter.type = 'lowpass';
      warmthFilter.frequency.value = 11500;
      warmthFilter.Q.value = 0.65;

      const compressor = track(nodes, ctx.createDynamicsCompressor());
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.015;
      compressor.release.value = 0.24;

      const masterGain = track(nodes, ctx.createGain());
      // Start muted so unmuting ramps up cleanly without any click
      masterGain.gain.value = 0;

      masterBus.connect(warmthFilter);
      warmthFilter.connect(compressor);
      compressor.connect(masterGain);
      masterGain.connect(ctx.destination);

      const brownNoise = createBrownNoiseBuffer(ctx, 5.2);
      const pinkNoise = createPinkNoiseBuffer(ctx, 6.1);
      const crackleNoise = createCrackleGrainBuffer(ctx, 4.3);
      const crackleBurstBuffer = createSingleBurstBuffer(ctx);

      const fire = buildFireLayer(
        ctx,
        nodes,
        sources,
        masterBus,
        brownNoise,
        pinkNoise,
        crackleNoise,
      );
      const water = buildWaterLayer(
        ctx,
        nodes,
        sources,
        masterBus,
        pinkNoise,
        brownNoise,
      );
      const earth = buildEarthLayer(ctx, nodes, sources, masterBus, brownNoise);
      const air = buildAirLayer(ctx, nodes, sources, masterBus, pinkNoise);

      graph = {
        ctx,
        masterBus,
        masterGain,
        sources,
        nodes,
        crackleBurstBuffer,
        fire,
        water,
        earth,
        air,
      };
      return graph;
    } catch {
      // Partial setup failure — clean up safely
      for (const s of sources) {
        try {
          s.stop();
        } catch {
          // ignore
        }
      }
      for (const n of nodes) {
        try {
          n.disconnect();
        } catch {
          // ignore
        }
      }
      void ctx.close().catch(() => {});
      return null;
    }
  }

  /**
   * Triggers a tiny self-cleaning stochastic ember crackle pop routed into the Fire crackle bus.
   */
  function maybeSpawnFireEmberPop(
    g: AudioGraph,
    now: number,
    fireLevel: number,
    fireIntensity: number,
    surge: number,
  ): void {
    if (fireLevel < 0.08 || fireIntensity < 0.08) return;
    if (now - lastBurstTimeSec < nextBurstCooldownSec) return;

    lastBurstTimeSec = now;
    const energy = clamp(fireIntensity * 0.6 + surge * 0.55, 0.15, 1.8);
    nextBurstCooldownSec = (0.09 + Math.random() * 0.34) / Math.sqrt(energy);

    try {
      const src = g.ctx.createBufferSource();
      src.buffer = g.crackleBurstBuffer;
      src.playbackRate.value = 0.72 + Math.random() * 0.85;

      const bp = g.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1350 + Math.random() * 2900;
      bp.Q.value = 2.2 + Math.random() * 3.0;

      const gain = g.ctx.createGain();
      const popAmp = (0.12 + Math.random() * 0.32) * Math.min(1.35, energy);
      gain.gain.setValueAtTime(popAmp, now);

      src.connect(bp);
      bp.connect(gain);
      gain.connect(g.fire.burstInput);

      src.onended = () => {
        try {
          src.disconnect();
          bp.disconnect();
          gain.disconnect();
        } catch {
          // ignore
        }
      };
      src.start(now);
    } catch {
      // Ignore transient scheduling errors
    }
  }

  function applyMixToGraph(g: AudioGraph): void {
    const now = g.ctx.currentTime;
    const nyquistSafe = Math.max(4000, g.ctx.sampleRate * 0.44);
    const surge = clamp(lastSurge, 0, 1);

    // 1. Compute horizontal right vector from camera toward Confluence for natural stereo panorama
    const toCenterX = CONFLUENCE_ANCHOR.x - lastCamX;
    const toCenterZ = CONFLUENCE_ANCHOR.z - lastCamZ;
    const horizLen = Math.hypot(toCenterX, toCenterZ);
    const fwdX = horizLen > 0.001 ? toCenterX / horizLen : 0;
    const fwdZ = horizLen > 0.001 ? toCenterZ / horizLen : -1;
    // right = forward x (0, 1, 0) = (-fwdZ, 0, fwdX)
    const rightX = -fwdZ;
    const rightZ = fwdX;

    // 2. Compute distance-based spatial crossfade weights across the 4 ELEMENT_ANCHORS
    const rawWeights: Record<ElementId, number> = {
      fire: 0,
      water: 0,
      earth: 0,
      air: 0,
    };
    const pans: Record<ElementId, number> = {
      fire: 0,
      water: 0,
      earth: 0,
      air: 0,
    };

    let maxRaw = 0;
    let minDist = Infinity;

    for (const id of ELEMENT_IDS) {
      const anchor = ELEMENT_ANCHORS[id];
      const dx = anchor.x - lastCamX;
      const dy = anchor.y + ACOUSTIC_ANCHOR_Y - lastCamY;
      const dz = anchor.z - lastCamZ;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < minDist) minDist = dist;

      const raw = 1 / Math.pow(dist + 4.5, 1.9);
      rawWeights[id] = raw;
      if (raw > maxRaw) maxRaw = raw;

      // Subtle stereo panning (-0.52..+0.52) so headphones feel spacious without harsh separation
      const lateral = dist > 0.25 ? (dx * rightX + dz * rightZ) / dist : 0;
      pans[id] = clamp(lateral * 0.52, -0.52, 0.52);
    }

    const safeMaxRaw = maxRaw > 0 ? maxRaw : 1;
    const spatialMix: Record<ElementId, number> = {
      fire: 0,
      water: 0,
      earth: 0,
      air: 0,
    };

    let sumSq = 0;
    for (const id of ELEMENT_IDS) {
      const rel = rawWeights[id] / safeMaxRaw;
      const mix = 0.12 + 0.88 * rel;
      spatialMix[id] = mix;
      sumSq += mix * mix;
    }

    // Constant-power normalization + gentle overall distance presence
    const gainNorm = clamp(1.15 / Math.sqrt(Math.max(0.5, sumSq)), 0.52, 1.05);
    const proximityLift = 0.74 + 0.26 / (1 + minDist / 16.0);
    const globalSpatialScale = gainNorm * proximityLift;

    const fireInt = clamp(lastIntensities.fire ?? 1, 0, 2.5);
    const waterInt = clamp(lastIntensities.water ?? 1, 0, 2.5);
    const earthInt = clamp(lastIntensities.earth ?? 1, 0, 2.5);
    const airInt = clamp(lastIntensities.air ?? 1, 0, 2.5);

    const shapeIntensity = (v: number): number =>
      v <= 0.001 ? 0 : Math.pow(v, 0.85);

    // 3. Apply spatial gains + subtle stereo pan per layer
    const fireGain =
      spatialMix.fire * globalSpatialScale * shapeIntensity(fireInt) * (1 + surge * 0.22);
    const waterGain =
      spatialMix.water * globalSpatialScale * shapeIntensity(waterInt) * (1 + surge * 0.16);
    const earthGain =
      spatialMix.earth * globalSpatialScale * shapeIntensity(earthInt) * (1 + surge * 0.20);
    const airGain =
      spatialMix.air * globalSpatialScale * shapeIntensity(airInt) * (1 + surge * 0.34);

    smoothParam(g.fire.outputGain.gain, fireGain, now, PARAM_SMOOTH_TC);
    smoothParam(g.water.outputGain.gain, waterGain, now, PARAM_SMOOTH_TC);
    smoothParam(g.earth.outputGain.gain, earthGain, now, PARAM_SMOOTH_TC);
    smoothParam(g.air.outputGain.gain, airGain, now, PARAM_SMOOTH_TC);

    if (g.fire.panner) smoothParam(g.fire.panner.pan, pans.fire, now, PARAM_SMOOTH_TC);
    if (g.water.panner) smoothParam(g.water.panner.pan, pans.water, now, PARAM_SMOOTH_TC);
    if (g.earth.panner) smoothParam(g.earth.panner.pan, pans.earth, now, PARAM_SMOOTH_TC);
    if (g.air.panner) smoothParam(g.air.panner.pan, pans.air, now, PARAM_SMOOTH_TC);

    // 4. Fire dynamic timbre (warms up with fire intensity & surge)
    const fireHeat = clamp((fireInt - 0.2) / 1.8, 0, 1);
    const fireDrive = clamp(fireHeat * 0.65 + surge * 0.55, 0, 1.2);
    smoothParam(
      g.fire.rumbleFilter.frequency,
      clamp(lerp(98, 240, clamp(fireDrive, 0, 1)), 60, nyquistSafe),
      now,
      FILTER_SMOOTH_TC,
    );
    smoothParam(
      g.fire.flameFilter.frequency,
      clamp(lerp(300, 510, clamp(fireDrive, 0, 1)), 120, nyquistSafe),
      now,
      FILTER_SMOOTH_TC,
    );
    smoothParam(
      g.fire.flameGain.gain,
      lerp(0.11, 0.27, clamp(fireDrive, 0, 1)),
      now,
      PARAM_SMOOTH_TC,
    );
    smoothParam(
      g.fire.crackleGain.gain,
      lerp(0.13, 0.36, clamp(fireHeat * 0.7 + surge * 0.45, 0, 1)),
      now,
      PARAM_SMOOTH_TC,
    );
    smoothParam(
      g.fire.crackleFilterA.frequency,
      clamp(lerp(1850, 2550, clamp(fireDrive, 0, 1)), 400, nyquistSafe),
      now,
      FILTER_SMOOTH_TC,
    );
    smoothParam(
      g.fire.crackleFilterB.frequency,
      clamp(lerp(3200, 4300, clamp(fireDrive, 0, 1)), 600, nyquistSafe),
      now,
      FILTER_SMOOTH_TC,
    );

    if (enabled && g.ctx.state === 'running') {
      maybeSpawnFireEmberPop(g, now, fireGain, fireInt, surge);
    }

    // 5. Water dynamic timbre (surf swells & crystalline babbling shimmer)
    const waterEnergy = clamp(((waterInt - 0.2) / 1.8) * 0.6 + surge * 0.55, 0, 1);
    smoothParam(
      g.water.surfFilter.frequency,
      clamp(lerp(390, 760, waterEnergy), 140, nyquistSafe),
      now,
      FILTER_SMOOTH_TC,
    );
    smoothParam(
      g.water.brookFilter.frequency,
      clamp(lerp(1320, 1920, waterEnergy), 450, nyquistSafe),
      now,
      FILTER_SMOOTH_TC,
    );
    smoothParam(
      g.water.shimmerFilter.frequency,
      clamp(lerp(2800, 3820, waterEnergy), 800, nyquistSafe),
      now,
      FILTER_SMOOTH_TC,
    );
    smoothParam(
      g.water.shimmerGain.gain,
      lerp(0.14, 0.29, waterEnergy),
      now,
      PARAM_SMOOTH_TC,
    );
    smoothParam(
      g.water.dropletGain.gain,
      lerp(0.011, 0.028, waterEnergy),
      now,
      PARAM_SMOOTH_TC,
    );

    // 6. Earth dynamic timbre (subterranean resonant fifths + crystalline bell overtones)
    const earthEnergy = clamp(((earthInt - 0.2) / 1.8) * 0.6 + surge * 0.55, 0, 1);
    smoothParam(
      g.earth.droneFilter.frequency,
      clamp(lerp(175, 360, earthEnergy), 90, nyquistSafe),
      now,
      FILTER_SMOOTH_TC,
    );
    smoothParam(
      g.earth.droneFilter.Q,
      lerp(1.4, 2.7, surge),
      now,
      FILTER_SMOOTH_TC,
    );
    smoothParam(
      g.earth.bellBusGain.gain,
      lerp(0.032, 0.088, clamp(earthEnergy * 0.65 + surge * 0.5, 0, 1)),
      now,
      FILTER_SMOOTH_TC,
    );

    // 7. Air dynamic timbre (graceful sweeping wind whistle that rises dramatically during surge)
    const airEnergy = clamp((airInt - 0.2) / 1.8, 0, 1);
    const whistleBase = lerp(660, 820, airEnergy) + surge * 790;
    const twinBase = whistleBase * 1.5; // Pure resonant fifth harmonic twin
    smoothParam(
      g.air.breezeFilter.frequency,
      clamp(lerp(520, 960, clamp(airEnergy * 0.45 + surge * 0.65, 0, 1)), 220, nyquistSafe),
      now,
      FILTER_SMOOTH_TC,
    );
    smoothParam(
      g.air.whistlePrimary.frequency,
      clamp(whistleBase, 340, nyquistSafe),
      now,
      FILTER_SMOOTH_TC,
    );
    smoothParam(
      g.air.whistleTwin.frequency,
      clamp(twinBase, 510, nyquistSafe),
      now,
      FILTER_SMOOTH_TC,
    );
    smoothParam(
      g.air.whistlePrimary.Q,
      lerp(7.0, 10.6, surge),
      now,
      FILTER_SMOOTH_TC,
    );
    smoothParam(
      g.air.whistleTwin.Q,
      lerp(8.2, 11.8, surge),
      now,
      FILTER_SMOOTH_TC,
    );
    smoothParam(
      g.air.whistleGain.gain,
      lerp(0.24, 0.48, clamp(airEnergy * 0.35 + surge * 0.75, 0, 1)),
      now,
      PARAM_SMOOTH_TC,
    );
    // Widen gust LFO sweep amplitude smoothly as surge builds
    smoothParam(g.air.gustPrimaryDepthA.gain, lerp(185, 330, surge), now, FILTER_SMOOTH_TC);
    smoothParam(g.air.gustPrimaryDepthB.gain, lerp(80, 140, surge), now, FILTER_SMOOTH_TC);
    smoothParam(g.air.gustTwinDepthA.gain, lerp(255, 450, surge), now, FILTER_SMOOTH_TC);
    smoothParam(g.air.gustTwinDepthB.gain, lerp(110, 185, surge), now, FILTER_SMOOTH_TC);

    // Subtle global surge lift guarded by mastering compressor
    smoothParam(g.masterBus.gain, 1.0 + surge * 0.16, now, PARAM_SMOOTH_TC);
  }

  function clearSuspendTimer(): void {
    if (suspendTimer !== null) {
      clearTimeout(suspendTimer);
      suspendTimer = null;
    }
  }

  async function setEnabled(on: boolean): Promise<boolean> {
    if (disposed) return false;

    const myEpoch = ++toggleEpoch;
    desiredEnabled = Boolean(on);
    clearSuspendTimer();

    if (desiredEnabled) {
      const g = ensureGraph();
      if (!g) {
        enabled = false;
        desiredEnabled = false;
        return false;
      }

      try {
        if (g.ctx.state === 'suspended') {
          await g.ctx.resume();
        }
      } catch {
        enabled = false;
        desiredEnabled = false;
        return false;
      }

      // Guard against interleaved disable or dispose while awaiting resume()
      if (disposed || myEpoch !== toggleEpoch || !desiredEnabled) {
        return enabled;
      }

      if (g.ctx.state !== 'running') {
        enabled = false;
        desiredEnabled = false;
        return false;
      }

      enabled = true;
      // Apply spatial levels immediately before fading master in so there is zero jump
      lastMixUpdateSec = g.ctx.currentTime;
      applyMixToGraph(g);

      const now = g.ctx.currentTime;
      try {
        g.masterGain.gain.cancelScheduledValues(now);
        g.masterGain.gain.setValueAtTime(g.masterGain.gain.value, now);
        g.masterGain.gain.setTargetAtTime(
          MASTER_TARGET_GAIN,
          now,
          FADE_IN_TIME_CONSTANT,
        );
      } catch {
        // ignore
      }

      return true;
    }

    // Turning audio OFF: smoothly ramp masterGain to 0, then suspend AudioContext
    enabled = false;
    if (!graph) {
      return false;
    }

    const g = graph;
    const now = g.ctx.currentTime;
    try {
      g.masterGain.gain.cancelScheduledValues(now);
      g.masterGain.gain.setValueAtTime(g.masterGain.gain.value, now);
      g.masterGain.gain.setTargetAtTime(0, now, FADE_OUT_TIME_CONSTANT);
    } catch {
      // ignore
    }

    suspendTimer = setTimeout(() => {
      suspendTimer = null;
      if (disposed || desiredEnabled || myEpoch !== toggleEpoch || !graph) {
        return;
      }
      if (graph.ctx.state === 'running') {
        void graph.ctx.suspend().catch(() => {});
      }
    }, SUSPEND_DELAY_MS);

    return false;
  }

  async function toggle(): Promise<boolean> {
    return setEnabled(!desiredEnabled);
  }

  function isEnabled(): boolean {
    return enabled && !disposed;
  }

  function update(
    cameraPos: THREE.Vector3,
    surge: number,
    intensities: ElementIntensities,
  ): void {
    if (disposed) return;

    if (cameraPos) {
      if (Number.isFinite(cameraPos.x)) lastCamX = cameraPos.x;
      if (Number.isFinite(cameraPos.y)) lastCamY = cameraPos.y;
      if (Number.isFinite(cameraPos.z)) lastCamZ = cameraPos.z;
    }
    if (Number.isFinite(surge)) {
      lastSurge = clamp(surge, 0, 1);
    }
    if (intensities) {
      for (const id of ELEMENT_IDS) {
        const val = intensities[id];
        if (Number.isFinite(val)) {
          lastIntensities[id] = clamp(val, 0, 2.5);
        }
      }
    }

    if (!graph || !enabled || graph.ctx.state !== 'running') {
      return;
    }

    const now = graph.ctx.currentTime;
    if (
      lastMixUpdateSec >= 0 &&
      now - lastMixUpdateSec < MIN_UPDATE_INTERVAL_SEC
    ) {
      return;
    }
    lastMixUpdateSec = now;
    applyMixToGraph(graph);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    enabled = false;
    desiredEnabled = false;
    toggleEpoch++;
    clearSuspendTimer();

    if (!graph) return;
    const g = graph;
    graph = null;

    try {
      const now = g.ctx.currentTime;
      g.masterGain.gain.cancelScheduledValues(now);
      g.masterGain.gain.setValueAtTime(0, now);
    } catch {
      // ignore
    }

    for (const src of g.sources) {
      try {
        src.stop();
      } catch {
        // ignore already-stopped sources
      }
    }

    for (const node of g.nodes) {
      try {
        node.disconnect();
      } catch {
        // ignore already-disconnected nodes
      }
    }

    void g.ctx.close().catch(() => {});
  }

  return {
    toggle,
    setEnabled,
    isEnabled,
    update,
    dispose,
  };
}
