import type * as THREE from 'three';

export type ElementId = 'fire' | 'water' | 'earth' | 'air';

export type CameraPresetId =
  | 'overview'
  | 'fire'
  | 'water'
  | 'earth'
  | 'air'
  | 'confluence';

export type QualityTier = 'balanced' | 'high' | 'ultra';

export interface PointerInteraction {
  worldPos: THREE.Vector3;
  active: boolean;
  strength: number;
  nearestElement: ElementId | null;
}

export interface ElementUpdateState {
  time: number;
  dt: number;
  intensity: number;
  surge: number;
  quality: QualityTier;
  cameraPos: THREE.Vector3;
  pointer: PointerInteraction;
}

export interface ElementSubModule {
  group: THREE.Group;
  update(state: ElementUpdateState): void;
  setQuality?(quality: QualityTier): void;
  dispose(): void;
}

export interface ElementModule extends ElementSubModule {
  id: ElementId;
  anchor: THREE.Vector3;
  radius: number;
}

export interface ProceduralTextures {
  softGlow: THREE.CanvasTexture;
  spark: THREE.CanvasTexture;
  smokePuff: THREE.CanvasTexture;
  cloudPuff: THREE.CanvasTexture;
  rockAlbedo: THREE.CanvasTexture;
  rockBump: THREE.CanvasTexture;
  rockRoughness: THREE.CanvasTexture;
  runeNormal: THREE.CanvasTexture;
  leafAlpha: THREE.CanvasTexture;
  featherAlpha: THREE.CanvasTexture;
  causticTile: THREE.CanvasTexture;
  dispose(): void;
}

export interface ElementContext {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  textures: ProceduralTextures;
  quality: QualityTier;
}

export interface CameraPreset {
  id: CameraPresetId;
  label: string;
  subtitle: string;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export type ElementIntensities = Record<ElementId, number>;

export type RgbTuple = readonly [number, number, number];
