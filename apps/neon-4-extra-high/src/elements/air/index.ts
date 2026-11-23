import * as THREE from 'three';
import { ELEMENT_ANCHORS, ELEMENT_RADIUS } from '../../core/constants';
import type {
  ElementContext,
  ElementModule,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { createAirCloudVortex } from './cloudVortex';
import { createAirFloatingDebris } from './floatingDebris';
import { createAirLighting } from './lighting';
import { createAirPedestal } from './pedestal';
import { createAirStreamlines } from './streamlines';
import { createAirVapourRings } from './vapourRings';
import { createAirWindRibbons } from './windRibbons';

interface RenderableObject extends THREE.Object3D {
  material?: THREE.Material | THREE.Material[];
}

function isTransparentMaterial(material: THREE.Material | THREE.Material[]): boolean {
  if (Array.isArray(material)) {
    return material.some((mat) => mat.transparent);
  }
  return material.transparent;
}

function applyRenderOrder(
  root: THREE.Object3D,
  renderOrder: number,
  transparentOnly = false
): void {
  root.traverse((obj) => {
    const renderable = obj as RenderableObject;
    if (!renderable.material) return;
    if (transparentOnly && !isTransparentMaterial(renderable.material)) return;
    obj.renderOrder = renderOrder;
  });
}

function enforceLightingShadowBudget(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if ((obj as THREE.Light).isLight) {
      obj.castShadow = false;
    }
  });
}

export function createAirElement(ctx: ElementContext): ElementModule {
  const anchor = ELEMENT_ANCHORS.air.clone();
  const group = new THREE.Group();
  group.name = 'element-air';
  group.position.copy(anchor);

  const pedestal = createAirPedestal(ctx);
  const lighting = createAirLighting(ctx);
  const cloudVortex = createAirCloudVortex(ctx);
  const windRibbons = createAirWindRibbons(ctx);
  const floatingDebris = createAirFloatingDebris(ctx);
  const streamlines = createAirStreamlines(ctx);
  const vapourRings = createAirVapourRings(ctx);

  // Enforce strict Air transparency & depth layering:
  // pedestal (opaque 0, any deck glow <= 2) -> lighting halo (7) ->
  // cloudVortex (8) -> windRibbons (10) -> floatingDebris (11) ->
  // streamlines (12) -> vapourRings (13)
  pedestal.group.traverse((obj) => {
    const renderable = obj as RenderableObject;
    if (!renderable.material) return;
    if (isTransparentMaterial(renderable.material)) {
      if (obj.renderOrder === 0 || obj.renderOrder >= 8) {
        obj.renderOrder = 2;
      }
    } else {
      obj.renderOrder = 0;
    }
  });

  enforceLightingShadowBudget(lighting.group);
  applyRenderOrder(lighting.group, 7, true);
  applyRenderOrder(cloudVortex.group, 8, true);
  applyRenderOrder(windRibbons.group, 10, true);
  applyRenderOrder(floatingDebris.group, 11, true);
  applyRenderOrder(streamlines.group, 12, true);
  applyRenderOrder(vapourRings.group, 13, true);

  const subModules: readonly ElementSubModule[] = [
    pedestal,
    lighting,
    cloudVortex,
    windRibbons,
    floatingDebris,
    streamlines,
    vapourRings,
  ];

  for (let i = 0; i < subModules.length; i++) {
    group.add(subModules[i].group);
  }

  let currentQuality: QualityTier = ctx.quality;
  let disposed = false;

  const setQuality = (quality: QualityTier): void => {
    if (disposed) return;
    currentQuality = quality;
    for (let i = 0; i < subModules.length; i++) {
      subModules[i].setQuality?.(quality);
    }
  };

  const update = (state: ElementUpdateState): void => {
    if (disposed) return;
    if (state.quality !== currentQuality) {
      setQuality(state.quality);
    }
    for (let i = 0; i < subModules.length; i++) {
      subModules[i].update(state);
    }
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
    id: 'air',
    anchor,
    radius: ELEMENT_RADIUS,
    group,
    update,
    setQuality,
    dispose,
  };
}
