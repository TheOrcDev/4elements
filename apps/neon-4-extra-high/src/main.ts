import './ui/hud.css';
import type { CameraPresetId, QualityTier } from './core/types';
import { SceneManager, type FourElementsStats } from './scene/SceneManager';

export interface FourElementsBridge {
  snapTo(preset: CameraPresetId): void;
  flyTo(preset: CameraPresetId): void;
  setSurge(on: boolean): void;
  setQuality(q: QualityTier): void;
  setHudVisible(v: boolean): void;
  setTime(t: number): void;
  getStats(): FourElementsStats;
}

declare global {
  interface Window {
    __FOUR_ELEMENTS__?: FourElementsBridge;
  }
}

function bootstrap(): void {
  const appRoot = document.getElementById('app');
  const hudRoot = document.getElementById('hud-root');

  if (!appRoot || !hudRoot) {
    throw new Error('Missing #app or #hud-root mount containers in index.html.');
  }

  const manager = new SceneManager(appRoot, hudRoot, 'high');

  window.__FOUR_ELEMENTS__ = {
    snapTo: (preset: CameraPresetId) => manager.snapTo(preset),
    flyTo: (preset: CameraPresetId) => manager.flyTo(preset),
    setSurge: (on: boolean) => manager.setSurge(on, true),
    setQuality: (q: QualityTier) => manager.setQuality(q),
    setHudVisible: (v: boolean) => manager.setHudVisible(v),
    setTime: (t: number) => manager.setTime(t),
    getStats: () => manager.getStats(),
  };

  window.addEventListener(
    'beforeunload',
    () => {
      manager.dispose();
      delete window.__FOUR_ELEMENTS__;
    },
    { once: true },
  );
}

bootstrap();
