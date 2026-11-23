import * as THREE from 'three';
import type {
  CameraPreset,
  CameraPresetId,
  ElementId,
  ElementIntensities,
  QualityTier,
  RgbTuple,
} from './types';

export const SANCTUM_RADIUS = 16.0;
export const ELEMENT_RADIUS = 3.8;
export const WATER_SURFACE_Y = 0.45;

export const ELEMENT_IDS: readonly ElementId[] = [
  'fire',
  'water',
  'earth',
  'air',
] as const;

export const CAMERA_PRESET_IDS: readonly CameraPresetId[] = [
  'overview',
  'fire',
  'water',
  'earth',
  'air',
  'confluence',
] as const;

export const ELEMENT_ANCHORS: Record<ElementId, THREE.Vector3> = {
  fire: new THREE.Vector3(-6.5, 0, -3.5),
  water: new THREE.Vector3(6.5, 0, -3.5),
  earth: new THREE.Vector3(-6.5, 0, 4.5),
  air: new THREE.Vector3(6.5, 0, 4.5),
};

export const CONFLUENCE_ANCHOR = new THREE.Vector3(0, 0, 0.5);

export const DEFAULT_ELEMENT_INTENSITIES: ElementIntensities = {
  fire: 1.0,
  water: 1.0,
  earth: 1.0,
  air: 1.0,
};

export interface FirePalette {
  readonly hex: string;
  readonly primary: string;
  readonly core: string;
  readonly ember: string;
  readonly smoke: string;
  readonly int: number;
  readonly coreInt: number;
  readonly emberInt: number;
  readonly rgb: RgbTuple;
  readonly coreRgb: RgbTuple;
  readonly emberRgb: RgbTuple;
}

export interface WaterPalette {
  readonly hex: string;
  readonly primary: string;
  readonly deep: string;
  readonly foam: string;
  readonly caustic: string;
  readonly int: number;
  readonly deepInt: number;
  readonly foamInt: number;
  readonly rgb: RgbTuple;
  readonly deepRgb: RgbTuple;
  readonly foamRgb: RgbTuple;
}

export interface EarthPalette {
  readonly hex: string;
  readonly primary: string;
  readonly stone: string;
  readonly gold: string;
  readonly moss: string;
  readonly int: number;
  readonly stoneInt: number;
  readonly goldInt: number;
  readonly rgb: RgbTuple;
  readonly stoneRgb: RgbTuple;
  readonly goldRgb: RgbTuple;
}

export interface AirPalette {
  readonly hex: string;
  readonly primary: string;
  readonly pearl: string;
  readonly violet: string;
  readonly mist: string;
  readonly int: number;
  readonly pearlInt: number;
  readonly violetInt: number;
  readonly rgb: RgbTuple;
  readonly pearlRgb: RgbTuple;
  readonly violetRgb: RgbTuple;
}

export interface ConfluencePalette {
  readonly hex: string;
  readonly primary: string;
  readonly core: string;
  readonly aura: string;
  readonly int: number;
  readonly coreInt: number;
  readonly auraInt: number;
  readonly rgb: RgbTuple;
  readonly coreRgb: RgbTuple;
  readonly auraRgb: RgbTuple;
}

export interface ElementColorPalettes {
  readonly fire: FirePalette;
  readonly water: WaterPalette;
  readonly earth: EarthPalette;
  readonly air: AirPalette;
  readonly confluence: ConfluencePalette;
}

export const ELEMENT_COLORS: ElementColorPalettes = {
  fire: {
    hex: '#ff6a1a',
    primary: '#ff6a1a',
    core: '#fff3c4',
    ember: '#ff2a00',
    smoke: '#241918',
    int: 0xff6a1a,
    coreInt: 0xfff3c4,
    emberInt: 0xff2a00,
    rgb: [1.0, 0.4157, 0.102],
    coreRgb: [1.0, 0.9529, 0.7686],
    emberRgb: [1.0, 0.1647, 0.0],
  },
  water: {
    hex: '#00d4ff',
    primary: '#00d4ff',
    deep: '#042a4f',
    foam: '#e8fbff',
    caustic: '#6ef3ff',
    int: 0x00d4ff,
    deepInt: 0x042a4f,
    foamInt: 0xe8fbff,
    rgb: [0.0, 0.8314, 1.0],
    deepRgb: [0.0157, 0.1647, 0.3098],
    foamRgb: [0.9098, 0.9843, 1.0],
  },
  earth: {
    hex: '#34d399',
    primary: '#34d399',
    stone: '#786858',
    gold: '#f5b942',
    moss: '#1e6b4a',
    int: 0x34d399,
    stoneInt: 0x786858,
    goldInt: 0xf5b942,
    rgb: [0.2039, 0.8275, 0.6],
    stoneRgb: [0.4706, 0.4078, 0.3451],
    goldRgb: [0.9608, 0.7255, 0.2588],
  },
  air: {
    hex: '#a5e3ff',
    primary: '#a5e3ff',
    pearl: '#eef8ff',
    violet: '#a78bfa',
    mist: '#cbeeff',
    int: 0xa5e3ff,
    pearlInt: 0xeef8ff,
    violetInt: 0xa78bfa,
    rgb: [0.6471, 0.8902, 1.0],
    pearlRgb: [0.9333, 0.9725, 1.0],
    violetRgb: [0.6549, 0.5451, 0.9804],
  },
  confluence: {
    hex: '#d8b4fe',
    primary: '#d8b4fe',
    core: '#ffffff',
    aura: '#818cf8',
    int: 0xd8b4fe,
    coreInt: 0xffffff,
    auraInt: 0x818cf8,
    rgb: [0.8471, 0.7059, 0.9961],
    coreRgb: [1.0, 1.0, 1.0],
    auraRgb: [0.5059, 0.549, 0.9725],
  },
};

export const CAMERA_PRESETS: Record<CameraPresetId, CameraPreset> = {
  overview: {
    id: 'overview',
    label: 'Sanctum Overview',
    subtitle: 'Four Primordial Realms & Harmonic Nexus',
    position: [0, 15.8, 23.6],
    target: [0, 2.0, 0.4],
    fov: 46,
  },
  fire: {
    id: 'fire',
    label: 'Ignis',
    subtitle: 'Volcanic Caldera & Living Flame',
    position: [-14.8, 3.8, 2.2],
    target: [-6.5, 2.3, -3.5],
    fov: 50,
  },
  water: {
    id: 'water',
    label: 'Aqua',
    subtitle: 'Abyssal Tide Basin & Hydro-Vortex',
    position: [14.8, 3.8, 2.2],
    target: [6.5, 2.3, -3.5],
    fov: 50,
  },
  earth: {
    id: 'earth',
    label: 'Terra',
    subtitle: 'Ancient Monolith, Crystals & Wild Flora',
    position: [-13.2, 4.0, 12.4],
    target: [-6.5, 2.3, 4.5],
    fov: 50,
  },
  air: {
    id: 'air',
    label: 'Ventus',
    subtitle: 'Celestial Cyclone, Ribbons & Cloud Crown',
    position: [14.2, 4.5, 13.4],
    target: [6.5, 2.8, 4.5],
    fov: 52,
  },
  confluence: {
    id: 'confluence',
    label: 'Confluence Nexus',
    subtitle: 'Harmonic Armillary & Prismatic Aether Core',
    position: [0, 4.2, 7.8],
    target: [0, 2.4, 0.5],
    fov: 46,
  },
};

export const QUALITY_MULTIPLIERS: Record<QualityTier, number> = {
  balanced: 0.55,
  high: 1.0,
  ultra: 1.45,
};
