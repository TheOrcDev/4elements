import * as THREE from 'three';
import type { QualityTier } from './types';

export interface RendererContextHandlers {
  onLost?: () => void;
  onRestored?: () => void;
}

export interface SanctumRenderer {
  renderer: THREE.WebGLRenderer;
  resize: (width: number, height: number) => void;
  setQuality: (quality: QualityTier) => void;
  isContextLost: () => boolean;
  onContextChange: (handlers: RendererContextHandlers) => () => void;
  dispose: () => void;
}

const PIXEL_RATIO_CAPS: Record<QualityTier, number> = {
  balanced: 1.25,
  high: 1.75,
  ultra: 2.0,
};

const CLEAR_COLOR_HEX = 0x05070d;
const DEFAULT_EXPOSURE = 1.08;

function getClampedPixelRatio(quality: QualityTier): number {
  const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  return Math.min(Math.max(rawDpr, 1), PIXEL_RATIO_CAPS[quality]);
}

function configureRendererState(renderer: THREE.WebGLRenderer): void {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = DEFAULT_EXPOSURE;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  // Three.js r186+ unified PCFSoftShadowMap into Vogel-disk soft PCFShadowMap
  // and emits a runtime deprecation warning if PCFSoftShadowMap is assigned.
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = true;
  renderer.setClearColor(CLEAR_COLOR_HEX, 1);
}

function createContextLostOverlay(): HTMLDivElement {
  const overlay = document.createElement('div');
  overlay.setAttribute('role', 'status');
  overlay.setAttribute('aria-live', 'polite');
  overlay.style.position = 'absolute';
  overlay.style.inset = '0';
  overlay.style.display = 'flex';
  overlay.style.alignItems = 'center';
  overlay.style.justifyContent = 'center';
  overlay.style.background = 'rgba(5, 7, 13, 0.88)';
  overlay.style.color = '#e2e8f0';
  overlay.style.fontFamily =
    "var(--font-sans, -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif)";
  overlay.style.fontSize = '14px';
  overlay.style.letterSpacing = '0.04em';
  overlay.style.zIndex = '5';
  overlay.style.pointerEvents = 'none';
  overlay.textContent = 'WebGL graphics context interrupted — restoring Elemental Sanctum…';
  return overlay;
}

export function createRenderer(
  container: HTMLElement,
  initialQuality: QualityTier = 'high',
): SanctumRenderer {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
    stencil: false,
  });

  configureRendererState(renderer);

  const canvas = renderer.domElement;
  canvas.style.display = 'block';
  canvas.style.position = 'absolute';
  canvas.style.inset = '0';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.outline = 'none';
  canvas.style.touchAction = 'none';

  container.appendChild(canvas);

  let currentQuality: QualityTier = initialQuality;
  let lastWidth = Math.max(
    1,
    Math.floor(container.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1) || 1),
  );
  let lastHeight = Math.max(
    1,
    Math.floor(container.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 1) || 1),
  );
  let contextLost = false;
  let disposed = false;
  let contextNoticeEl: HTMLDivElement | null = null;

  const contextListeners = new Set<RendererContextHandlers>();

  const applyViewportAndDpr = (): void => {
    renderer.setPixelRatio(getClampedPixelRatio(currentQuality));
    renderer.setSize(lastWidth, lastHeight, false);
  };

  applyViewportAndDpr();

  const removeContextNotice = (): void => {
    if (contextNoticeEl && contextNoticeEl.parentNode) {
      contextNoticeEl.parentNode.removeChild(contextNoticeEl);
    }
    contextNoticeEl = null;
  };

  const handleContextLost = (event: Event): void => {
    event.preventDefault();
    if (disposed) return;

    contextLost = true;
    console.warn('[core/renderer] WebGL context lost — awaiting browser restoration.');

    if (!contextNoticeEl && typeof document !== 'undefined') {
      contextNoticeEl = createContextLostOverlay();
      container.appendChild(contextNoticeEl);
    }

    for (const listener of contextListeners) {
      listener.onLost?.();
    }
  };

  const handleContextRestored = (): void => {
    if (disposed) return;

    contextLost = false;
    removeContextNotice();

    configureRendererState(renderer);
    applyViewportAndDpr();
    renderer.shadowMap.needsUpdate = true;

    console.info('[core/renderer] WebGL context restored.');

    for (const listener of contextListeners) {
      listener.onRestored?.();
    }
  };

  canvas.addEventListener('webglcontextlost', handleContextLost, false);
  canvas.addEventListener('webglcontextrestored', handleContextRestored, false);

  const resize = (width: number, height: number): void => {
    if (disposed) return;
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;

    lastWidth = Math.max(1, Math.floor(width));
    lastHeight = Math.max(1, Math.floor(height));
    applyViewportAndDpr();
  };

  const setQuality = (quality: QualityTier): void => {
    if (disposed) return;
    currentQuality = quality;
    applyViewportAndDpr();
  };

  const isContextLost = (): boolean => contextLost;

  const onContextChange = (handlers: RendererContextHandlers): (() => void) => {
    contextListeners.add(handlers);
    return () => {
      contextListeners.delete(handlers);
    };
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    canvas.removeEventListener('webglcontextlost', handleContextLost, false);
    canvas.removeEventListener('webglcontextrestored', handleContextRestored, false);
    contextListeners.clear();
    removeContextNotice();

    renderer.renderLists.dispose();
    renderer.dispose();

    if (canvas.parentElement === container) {
      container.removeChild(canvas);
    } else if (canvas.parentNode) {
      canvas.parentNode.removeChild(canvas);
    }
  };

  return {
    renderer,
    resize,
    setQuality,
    isContextLost,
    onContextChange,
    dispose,
  };
}
