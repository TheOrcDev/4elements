import * as THREE from 'three';
import { ELEMENT_ANCHORS, ELEMENT_RADIUS } from '../../core/constants';
import type {
  ElementContext,
  ElementModule,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { createFireCaldera } from './caldera';
import { createFireCoreFlame } from './coreFlame';
import { createFireEmbers } from './embers';
import { createFireRibbons } from './flameRibbons';
import { createFireLightingAndRunes } from './lightingAndRunes';
import { createFireMagmaPool } from './magmaPool';
import { createFireSmokeHaze } from './smokeHaze';

interface LayeredSubModule {
  readonly name: string;
  readonly module: ElementSubModule;
  readonly baseRenderOrder: number;
  readonly maxRenderOrderSpan: number;
}

const LOCAL_ORDER_KEY = '__fireOriginalRenderOrder';

/**
 * Normalises a sub-module's internal renderOrder ranks into a dedicated band
 * [baseOrder, baseOrder + maxSpan] so internal draw ordering is preserved
 * while enforcing cohesive Fire domain layering:
 * caldera -> magma -> smoke -> lighting/runes -> coreFlame -> ribbons -> embers.
 */
function applyRenderOrderBand(
  root: THREE.Object3D,
  baseOrder: number,
  maxSpan: number
): void {
  const renderables: THREE.Object3D[] = [];

  root.traverse((obj) => {
    const candidate = obj as THREE.Object3D & {
      isMesh?: boolean;
      isPoints?: boolean;
      isSprite?: boolean;
      isLine?: boolean;
    };
    if (
      candidate.isMesh === true ||
      candidate.isPoints === true ||
      candidate.isSprite === true ||
      candidate.isLine === true
    ) {
      if (typeof obj.userData[LOCAL_ORDER_KEY] !== 'number') {
        obj.userData[LOCAL_ORDER_KEY] = obj.renderOrder;
      }
      renderables.push(obj);
    }
  });

  if (renderables.length === 0) {
    return;
  }

  const distinctOrders = Array.from(
    new Set(renderables.map((obj) => obj.userData[LOCAL_ORDER_KEY] as number))
  ).sort((a, b) => a - b);

  for (let i = 0; i < renderables.length; i++) {
    const obj = renderables[i];
    const originalOrder = obj.userData[LOCAL_ORDER_KEY] as number;
    const rank = distinctOrders.indexOf(originalOrder);
    obj.renderOrder = baseOrder + Math.min(rank, maxSpan);
  }
}

export function createFireElement(ctx: ElementContext): ElementModule {
  const anchor = ELEMENT_ANCHORS.fire.clone();
  const group = new THREE.Group();
  group.name = 'element-fire';
  group.position.copy(anchor);

  const layers: readonly LayeredSubModule[] = [
    {
      name: 'fire-caldera',
      module: createFireCaldera(ctx),
      baseRenderOrder: 0,
      maxRenderOrderSpan: 8,
    },
    {
      name: 'fire-magma-pool',
      module: createFireMagmaPool(ctx),
      baseRenderOrder: 10,
      maxRenderOrderSpan: 8,
    },
    {
      name: 'fire-smoke-haze',
      module: createFireSmokeHaze(ctx),
      baseRenderOrder: 20,
      maxRenderOrderSpan: 5,
    },
    {
      name: 'fire-lighting-and-runes',
      module: createFireLightingAndRunes(ctx),
      baseRenderOrder: 26,
      maxRenderOrderSpan: 3,
    },
    {
      name: 'fire-core-flame',
      module: createFireCoreFlame(ctx),
      baseRenderOrder: 30,
      maxRenderOrderSpan: 8,
    },
    {
      name: 'fire-flame-ribbons',
      module: createFireRibbons(ctx),
      baseRenderOrder: 40,
      maxRenderOrderSpan: 8,
    },
    {
      name: 'fire-embers',
      module: createFireEmbers(ctx),
      baseRenderOrder: 50,
      maxRenderOrderSpan: 8,
    },
  ];

  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    if (!layer.module.group.name) {
      layer.module.group.name = layer.name;
    }
    applyRenderOrderBand(
      layer.module.group,
      layer.baseRenderOrder,
      layer.maxRenderOrderSpan
    );
    group.add(layer.module.group);
  }

  let currentQuality: QualityTier = ctx.quality;
  let disposed = false;

  function setQuality(quality: QualityTier): void {
    if (disposed || quality === currentQuality) {
      return;
    }
    currentQuality = quality;
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i];
      if (layer.module.setQuality) {
        layer.module.setQuality(quality);
        applyRenderOrderBand(
          layer.module.group,
          layer.baseRenderOrder,
          layer.maxRenderOrderSpan
        );
      }
    }
  }

  function update(state: ElementUpdateState): void {
    if (disposed) {
      return;
    }
    if (state.quality !== currentQuality) {
      setQuality(state.quality);
    }
    for (let i = 0; i < layers.length; i++) {
      layers[i].module.update(state);
    }
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    for (let i = layers.length - 1; i >= 0; i--) {
      layers[i].module.dispose();
    }
    group.clear();
  }

  return {
    id: 'fire',
    anchor,
    radius: ELEMENT_RADIUS,
    group,
    update,
    setQuality,
    dispose,
  };
}
