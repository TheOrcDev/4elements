import * as THREE from 'three';
import { ELEMENT_ANCHORS, ELEMENT_RADIUS } from '../../core/constants';
import type {
  ElementContext,
  ElementModule,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { createWaterBasin } from './basin';
import { createWaterCaustics } from './caustics';
import { createWaterSurface } from './surface';
import { createWaterHydroVortex } from './hydroVortex';
import { createWaterDroplets } from './droplets';
import { createWaterSprayAndBubbles } from './sprayAndBubbles';
import { createWaterCascadeAndLights } from './cascadeAndLights';

const RENDER_ORDER = {
  BASIN: 0,
  CAUSTICS: 6,
  BUBBLES: 8,
  SURFACE: 10,
  VORTEX_AND_CASCADES: 12,
  DROPLETS: 13,
  SPRAY: 14,
} as const;

type RenderableObject = THREE.Mesh | THREE.Points | THREE.Line | THREE.Sprite;

function isRenderable(obj: THREE.Object3D): obj is RenderableObject {
  return (
    obj instanceof THREE.Mesh ||
    obj instanceof THREE.Points ||
    obj instanceof THREE.Line ||
    obj instanceof THREE.Sprite
  );
}

function hasTransparentMaterial(
  material: THREE.Material | THREE.Material[] | undefined,
): boolean {
  if (!material) return false;
  if (Array.isArray(material)) {
    for (let i = 0; i < material.length; i++) {
      if (material[i].transparent) return true;
    }
    return false;
  }
  return material.transparent;
}

function applyRenderOrder(
  root: THREE.Object3D,
  order: number,
  transparentOnly = false,
): void {
  root.traverse((obj) => {
    if (!isRenderable(obj)) return;
    if (transparentOnly && !hasTransparentMaterial(obj.material)) return;
    obj.renderOrder = order;
  });
}

function applySprayAndBubblesRenderOrder(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!isRenderable(obj)) return;
    const lowerName = obj.name.toLowerCase();
    const isBubbleLayer =
      lowerName.includes('bubble') ||
      (obj.renderOrder > 0 && obj.renderOrder < RENDER_ORDER.SURFACE);
    obj.renderOrder = isBubbleLayer ? RENDER_ORDER.BUBBLES : RENDER_ORDER.SPRAY;
  });
}

export function createWaterElement(ctx: ElementContext): ElementModule {
  const group = new THREE.Group();
  group.name = 'water-element';
  group.position.copy(ELEMENT_ANCHORS.water);

  const basin = createWaterBasin(ctx);
  const caustics = createWaterCaustics(ctx);
  const surface = createWaterSurface(ctx);
  const hydroVortex = createWaterHydroVortex(ctx);
  const droplets = createWaterDroplets(ctx);
  const sprayAndBubbles = createWaterSprayAndBubbles(ctx);
  const cascadeAndLights = createWaterCascadeAndLights(ctx);

  // Enforce deterministic transparency sorting across all Water layers:
  // basin (opaque, 0) -> caustics (6) -> underwater bubbles (8) ->
  // physical water surface (10) -> hydroVortex & translucent cascades (12) ->
  // glossy droplets (13) -> sea-spray & mist (14).
  applyRenderOrder(basin.group, RENDER_ORDER.BASIN);
  applyRenderOrder(caustics.group, RENDER_ORDER.CAUSTICS);
  applySprayAndBubblesRenderOrder(sprayAndBubbles.group);
  applyRenderOrder(surface.group, RENDER_ORDER.SURFACE);
  applyRenderOrder(hydroVortex.group, RENDER_ORDER.VORTEX_AND_CASCADES);
  applyRenderOrder(cascadeAndLights.group, RENDER_ORDER.VORTEX_AND_CASCADES, true);
  applyRenderOrder(droplets.group, RENDER_ORDER.DROPLETS);

  const subModules: readonly ElementSubModule[] = [
    basin,
    caustics,
    sprayAndBubbles,
    surface,
    hydroVortex,
    cascadeAndLights,
    droplets,
  ];

  for (let i = 0; i < subModules.length; i++) {
    group.add(subModules[i].group);
  }

  let disposed = false;

  const update = (state: ElementUpdateState): void => {
    if (disposed) return;
    for (let i = 0; i < subModules.length; i++) {
      subModules[i].update(state);
    }
  };

  const setQuality = (quality: QualityTier): void => {
    if (disposed) return;
    for (let i = 0; i < subModules.length; i++) {
      subModules[i].setQuality?.(quality);
    }
    // Re-apply renderOrder in case any sub-module rebuilt meshes on quality change.
    applyRenderOrder(basin.group, RENDER_ORDER.BASIN);
    applyRenderOrder(caustics.group, RENDER_ORDER.CAUSTICS);
    applySprayAndBubblesRenderOrder(sprayAndBubbles.group);
    applyRenderOrder(surface.group, RENDER_ORDER.SURFACE);
    applyRenderOrder(hydroVortex.group, RENDER_ORDER.VORTEX_AND_CASCADES);
    applyRenderOrder(cascadeAndLights.group, RENDER_ORDER.VORTEX_AND_CASCADES, true);
    applyRenderOrder(droplets.group, RENDER_ORDER.DROPLETS);
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    for (let i = 0; i < subModules.length; i++) {
      subModules[i].dispose();
    }
    group.clear();
  };

  return {
    id: 'water',
    anchor: ELEMENT_ANCHORS.water.clone(),
    radius: ELEMENT_RADIUS,
    group,
    update,
    setQuality,
    dispose,
  };
}
