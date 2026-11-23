import * as THREE from 'three';
import {
  CAMERA_PRESETS,
  DEFAULT_ELEMENT_INTENSITIES,
} from '../core/constants';
import { createSanctumEnvMap } from '../core/envMap';
import { createPostProcessing } from '../core/postProcessing';
import { createProceduralTextures } from '../core/proceduralTextures';
import { createRenderer } from '../core/renderer';
import type {
  CameraPresetId,
  ElementContext,
  ElementId,
  ElementIntensities,
  ElementModule,
  ElementSubModule,
  ElementUpdateState,
  PointerInteraction,
  ProceduralTextures,
  QualityTier,
} from '../core/types';
import { createAirElement } from '../elements/air';
import { createEarthElement } from '../elements/earth';
import { createFireElement } from '../elements/fire';
import { createWaterElement } from '../elements/water';
import { createAudioEngine, type AudioEngine } from '../systems/audioEngine';
import {
  createCameraDirector,
  type CameraDirector,
} from '../systems/cameraDirector';
import { createHud, type HudController } from '../ui/hud';
import { createConfluenceNexus } from '../world/confluence';
import { createSanctumWorld } from '../world/sanctum';

export interface FourElementsStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  activePreset: CameraPresetId;
}

type RendererHandle = ReturnType<typeof createRenderer>;
type EnvMapHandle = ReturnType<typeof createSanctumEnvMap>;
type PostProcessingHandle = ReturnType<typeof createPostProcessing>;

const MAX_DT = 0.05;
const FPS_REPORT_INTERVAL = 0.4;
const INTENSITY_MIN = 0.2;
const INTENSITY_MAX = 2.0;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export class SceneManager {
  private readonly canvasContainer: HTMLElement;
  private readonly hud: HudController;

  private rendererHandle: RendererHandle | null = null;
  private envMapHandle: EnvMapHandle | null = null;
  private textures: ProceduralTextures | null = null;
  private postProcessing: PostProcessingHandle | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private cameraDirector: CameraDirector | null = null;
  private audioEngine: AudioEngine | null = null;

  private sanctum: ElementSubModule | null = null;
  private confluence: ElementSubModule | null = null;
  private elements: ElementModule[] = [];

  private quality: QualityTier;
  private paused = false;
  private surgeTarget = 0;
  private surgeValue = 0;
  private elapsedTime = 0;

  private readonly intensities: ElementIntensities = {
    ...DEFAULT_ELEMENT_INTENSITIES,
  };

  private readonly fallbackPointer: PointerInteraction = {
    worldPos: new THREE.Vector3(),
    active: false,
    strength: 0,
    nearestElement: null,
  };

  private readonly updateState: ElementUpdateState = {
    time: 0,
    dt: 0,
    intensity: 1.0,
    surge: 0,
    quality: 'high',
    cameraPos: new THREE.Vector3(),
    pointer: this.fallbackPointer,
  };

  private rafId: number | null = null;
  private lastFrameMs = 0;
  private fpsFrameCount = 0;
  private fpsAccumSec = 0;
  private currentFps = 60;
  private hasRenderedFirstFrame = false;
  private lastSyncedPreset: CameraPresetId = 'overview';
  private lastSyncedTour = false;
  private disposed = false;

  private resizeObserver: ResizeObserver | null = null;
  private unsubscribeContextChange: (() => void) | null = null;
  private readonly boundHandleResize = (): void => {
    this.handleResize();
  };
  private readonly boundTick = (nowMs: number): void => {
    this.tick(nowMs);
  };

  constructor(
    canvasContainer: HTMLElement,
    hudContainer: HTMLElement,
    initialQuality: QualityTier = 'high',
  ) {
    this.canvasContainer = canvasContainer;
    this.quality = initialQuality;
    this.updateState.quality = initialQuality;

    this.hud = createHud(hudContainer, {
      onSelectPreset: (id) => this.flyTo(id),
      onToggleTour: (active) => this.setTourActive(active),
      onToggleSurge: (active) => this.setSurge(active, false),
      onToggleAudio: () => this.toggleAudio(),
      onIntensityChange: (id, value) => this.setElementIntensity(id, value),
      onQualityChange: (q) => this.setQuality(q),
      onTogglePause: (paused) => this.setPaused(paused),
    });

    this.hud.setActivePreset('overview');
    this.hud.setSurgeActive(false);
    this.hud.setTourActive(false);
    this.hud.setAudioEnabled(false);

    try {
      this.initializeWebGLScene();
    } catch (error) {
      this.disposeSceneResources();
      const detail =
        error instanceof Error && error.message
          ? error.message
          : 'WebGL2 could not be initialized on this device.';
      this.hud.showError(
        `Unable to initialize the 3D Elemental Sanctum. ${detail}`,
      );
      return;
    }

    this.bindResizeListeners();
    this.handleResize();

    // Render an immediate hero frame so the canvas is populated on load
    this.updateModules(1 / 60);
    this.renderFrame();
    this.markFirstFrameReady();

    this.lastFrameMs = performance.now();
    this.rafId = window.requestAnimationFrame(this.boundTick);
  }

  private initializeWebGLScene(): void {
    const width = Math.max(
      1,
      this.canvasContainer.clientWidth || window.innerWidth,
    );
    const height = Math.max(
      1,
      this.canvasContainer.clientHeight || window.innerHeight,
    );

    const rendererHandle = createRenderer(this.canvasContainer, this.quality);
    rendererHandle.resize(width, height);
    this.rendererHandle = rendererHandle;
    this.unsubscribeContextChange = rendererHandle.onContextChange({
      onRestored: () => {
        if (!this.disposed) {
          this.handleResize();
          this.renderFrame();
        }
      },
    });

    const renderer = rendererHandle.renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#05070d');
    this.scene = scene;

    const envMapHandle = createSanctumEnvMap(renderer);
    this.envMapHandle = envMapHandle;
    scene.environment = envMapHandle.envMap;
    scene.environmentIntensity = 0.85;

    const textures = createProceduralTextures();
    this.textures = textures;

    const overview = CAMERA_PRESETS.overview;
    const camera = new THREE.PerspectiveCamera(
      overview.fov,
      width / height,
      0.15,
      350,
    );
    camera.position.set(...overview.position);
    camera.lookAt(...overview.target);
    this.camera = camera;

    const postProcessing = createPostProcessing(
      renderer,
      scene,
      camera,
      this.quality,
    );
    postProcessing.setSize(width, height);
    postProcessing.setSurge(0);
    this.postProcessing = postProcessing;

    const ctx: ElementContext = {
      renderer,
      scene,
      textures,
      quality: this.quality,
    };

    const sanctum = createSanctumWorld(ctx);
    scene.add(sanctum.group);
    this.sanctum = sanctum;

    const confluence = createConfluenceNexus(ctx);
    scene.add(confluence.group);
    this.confluence = confluence;

    const fire = createFireElement(ctx);
    const water = createWaterElement(ctx);
    const earth = createEarthElement(ctx);
    const air = createAirElement(ctx);
    this.elements = [fire, water, earth, air];

    for (const element of this.elements) {
      scene.add(element.group);
    }

    const cameraDirector = createCameraDirector(camera, renderer.domElement);
    cameraDirector.snapTo('overview');
    this.cameraDirector = cameraDirector;
    this.lastSyncedPreset = cameraDirector.getActivePreset();
    this.lastSyncedTour = cameraDirector.isTourActive();

    this.audioEngine = createAudioEngine();

    // Disable per-pass autoReset so EffectComposer multi-pass stats accumulate cleanly per frame
    renderer.info.autoReset = false;
  }

  private bindResizeListeners(): void {
    window.addEventListener('resize', this.boundHandleResize, {
      passive: true,
    });

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(this.boundHandleResize);
      this.resizeObserver.observe(this.canvasContainer);
    }
  }

  private handleResize(): void {
    if (
      this.disposed ||
      !this.rendererHandle ||
      !this.camera ||
      !this.postProcessing
    ) {
      return;
    }

    const width = Math.max(
      1,
      Math.floor(this.canvasContainer.clientWidth || window.innerWidth),
    );
    const height = Math.max(
      1,
      Math.floor(this.canvasContainer.clientHeight || window.innerHeight),
    );

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    this.rendererHandle.resize(width, height);
    this.postProcessing.setSize(width, height);

    if (this.paused) {
      this.renderFrame();
    }
  }

  private tick(nowMs: number): void {
    if (this.disposed) {
      return;
    }

    const rawDt = Math.max(0, (nowMs - this.lastFrameMs) * 0.001);
    this.lastFrameMs = nowMs;
    const dt = Math.min(rawDt, MAX_DT);

    // Rolling FPS meter updated every 0.4s
    this.fpsFrameCount += 1;
    this.fpsAccumSec += rawDt;
    if (this.fpsAccumSec >= FPS_REPORT_INTERVAL) {
      const measured = Math.round(this.fpsFrameCount / this.fpsAccumSec);
      this.currentFps = Math.max(1, measured);
      this.hud.setFps(this.currentFps);
      this.fpsFrameCount = 0;
      this.fpsAccumSec = 0;
    }

    // Smoothly ramp surge 0..1 even if toggled while exploring
    const surgeChanged = this.surgeValue !== this.surgeTarget;
    if (surgeChanged) {
      const rate = this.surgeTarget > this.surgeValue ? 2.4 : 1.9;
      const alpha = 1 - Math.exp(-rate * dt);
      this.surgeValue += (this.surgeTarget - this.surgeValue) * alpha;
      if (Math.abs(this.surgeTarget - this.surgeValue) < 0.001) {
        this.surgeValue = this.surgeTarget;
      }
      this.postProcessing?.setSurge(this.surgeValue);
    }

    if (this.cameraDirector) {
      this.cameraDirector.update(dt);

      const activePreset = this.cameraDirector.getActivePreset();
      if (activePreset !== this.lastSyncedPreset) {
        this.lastSyncedPreset = activePreset;
        this.hud.setActivePreset(activePreset);
      }

      const tourActive = this.cameraDirector.isTourActive();
      if (tourActive !== this.lastSyncedTour) {
        this.lastSyncedTour = tourActive;
        this.hud.setTourActive(tourActive);
      }
    }

    if (!this.paused) {
      this.elapsedTime += dt;
      this.updateModules(dt);
    } else if (surgeChanged) {
      this.updateModules(0);
    }

    if (this.audioEngine && this.camera) {
      this.audioEngine.update(
        this.camera.position,
        this.surgeValue,
        this.intensities,
      );
    }

    this.renderFrame();
    this.markFirstFrameReady();

    this.rafId = window.requestAnimationFrame(this.boundTick);
  }

  private updateModules(dt: number): void {
    if (!this.camera) {
      return;
    }

    const pointer = this.cameraDirector
      ? this.cameraDirector.getPointerInteraction()
      : this.fallbackPointer;

    const avgIntensity =
      (this.intensities.fire +
        this.intensities.water +
        this.intensities.earth +
        this.intensities.air) *
      0.25;

    const state = this.updateState;
    state.time = this.elapsedTime;
    state.dt = dt;
    state.surge = this.surgeValue;
    state.quality = this.quality;
    state.cameraPos.copy(this.camera.position);
    state.pointer = pointer;

    state.intensity = avgIntensity;
    this.sanctum?.update(state);
    this.confluence?.update(state);

    for (let i = 0; i < this.elements.length; i += 1) {
      const element = this.elements[i];
      state.intensity = this.intensities[element.id];
      element.update(state);
    }
  }

  private renderFrame(): void {
    if (
      !this.rendererHandle ||
      !this.postProcessing ||
      this.rendererHandle.isContextLost()
    ) {
      return;
    }

    this.rendererHandle.renderer.info.reset();
    this.postProcessing.render(this.elapsedTime);
  }

  private markFirstFrameReady(): void {
    if (!this.hasRenderedFirstFrame) {
      this.hasRenderedFirstFrame = true;
      this.hud.hideLoading();
    }
  }

  public snapTo(preset: CameraPresetId): void {
    if (this.disposed || !this.cameraDirector) {
      return;
    }

    if (this.cameraDirector.isTourActive()) {
      this.cameraDirector.setTourActive(false);
      this.lastSyncedTour = false;
      this.hud.setTourActive(false);
    }

    this.cameraDirector.snapTo(preset);
    this.lastSyncedPreset = preset;
    this.hud.setActivePreset(preset);

    this.updateModules(0);
    this.renderFrame();
  }

  public flyTo(preset: CameraPresetId, durationSec?: number): void {
    if (this.disposed || !this.cameraDirector) {
      return;
    }

    if (this.cameraDirector.isTourActive()) {
      this.cameraDirector.setTourActive(false);
      this.lastSyncedTour = false;
      this.hud.setTourActive(false);
    }

    this.cameraDirector.flyTo(preset, durationSec);
    this.lastSyncedPreset = preset;
    this.hud.setActivePreset(preset);
  }

  public setTourActive(active: boolean): void {
    if (this.disposed || !this.cameraDirector) {
      return;
    }

    this.cameraDirector.setTourActive(active);
    this.lastSyncedTour = active;
    this.hud.setTourActive(active);
  }

  public setSurge(on: boolean, instant = false): void {
    if (this.disposed) {
      return;
    }

    this.surgeTarget = on ? 1 : 0;
    this.hud.setSurgeActive(on);

    if (instant) {
      this.surgeValue = this.surgeTarget;
      this.postProcessing?.setSurge(this.surgeValue);
      this.updateModules(1 / 60);
      this.renderFrame();
    }
  }

  public setElementIntensity(id: ElementId, value: number): void {
    if (this.disposed) {
      return;
    }

    this.intensities[id] = clamp(value, INTENSITY_MIN, INTENSITY_MAX);
    if (this.paused) {
      this.updateModules(0);
      this.renderFrame();
    }
  }

  public setQuality(quality: QualityTier): void {
    if (this.disposed) {
      return;
    }

    this.quality = quality;
    this.updateState.quality = quality;

    this.rendererHandle?.setQuality(quality);
    this.postProcessing?.setQuality(quality);
    this.sanctum?.setQuality?.(quality);
    this.confluence?.setQuality?.(quality);

    for (let i = 0; i < this.elements.length; i += 1) {
      this.elements[i].setQuality?.(quality);
    }

    this.handleResize();
    if (this.paused) {
      this.updateModules(0);
      this.renderFrame();
    }
  }

  public setPaused(paused: boolean): void {
    if (this.disposed) {
      return;
    }
    this.paused = paused;
  }

  public setHudVisible(visible: boolean): void {
    if (this.disposed) {
      return;
    }
    this.hud.setHudVisible(visible);
  }

  public setTime(t: number): void {
    if (this.disposed) {
      return;
    }

    this.elapsedTime = Math.max(0, t);
    this.updateModules(1 / 60);
    this.renderFrame();
  }

  public async toggleAudio(): Promise<boolean> {
    if (this.disposed || !this.audioEngine) {
      return false;
    }

    const enabled = await this.audioEngine.toggle();
    this.hud.setAudioEnabled(enabled);
    return enabled;
  }

  public getStats(): FourElementsStats {
    const info = this.rendererHandle?.renderer.info;
    const activePreset =
      this.cameraDirector?.getActivePreset() ?? this.lastSyncedPreset;

    return {
      fps: this.currentFps,
      drawCalls: info ? info.render.calls : 0,
      triangles: info ? info.render.triangles : 0,
      geometries: info ? info.memory.geometries : 0,
      textures: info ? info.memory.textures : 0,
      activePreset,
    };
  }

  private disposeSceneResources(): void {
    this.audioEngine?.dispose();
    this.audioEngine = null;

    this.cameraDirector?.dispose();
    this.cameraDirector = null;

    for (const element of this.elements) {
      this.scene?.remove(element.group);
      element.dispose();
    }
    this.elements = [];

    if (this.confluence) {
      this.scene?.remove(this.confluence.group);
      this.confluence.dispose();
      this.confluence = null;
    }

    if (this.sanctum) {
      this.scene?.remove(this.sanctum.group);
      this.sanctum.dispose();
      this.sanctum = null;
    }

    this.postProcessing?.dispose();
    this.postProcessing = null;

    this.textures?.dispose();
    this.textures = null;

    if (this.scene) {
      this.scene.environment = null;
    }
    this.envMapHandle?.dispose();
    this.envMapHandle = null;

    this.unsubscribeContextChange?.();
    this.unsubscribeContextChange = null;

    this.rendererHandle?.dispose();
    this.rendererHandle = null;

    this.scene = null;
    this.camera = null;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    window.removeEventListener('resize', this.boundHandleResize);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    this.disposeSceneResources();
    this.hud.dispose();
  }
}
