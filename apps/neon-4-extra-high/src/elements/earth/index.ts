import * as THREE from 'three';
import { ELEMENT_ANCHORS, ELEMENT_RADIUS } from '../../core/constants';
import type {
  ElementContext,
  ElementModule,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { createEarthCrystals } from './crystals';
import { createEarthFloatingRocks } from './floatingRocks';
import { createEarthFlora } from './flora';
import { createEarthLighting } from './lighting';
import { createEarthMonolith } from './monolith';
import { createEarthParticles } from './particles';
import { createEarthTerrain } from './terrain';

interface RenderableObject extends THREE.Object3D {
  material?: THREE.Material | THREE.Material[];
}

function isTransparentMaterial(
  material: THREE.Material | THREE.Material[]
): boolean {
  if (Array.isArray(material)) {
    return material.some((mat) => mat.transparent);
  }
  return material.transparent;
}

function isNormalBlended(material: THREE.Material | THREE.Material[]): boolean {
  if (Array.isArray(material)) {
    return material.some((mat) => mat.blending === THREE.NormalBlending);
  }
  return material.blending === THREE.NormalBlending;
}

function disableDepthWrite(material: THREE.Material | THREE.Material[]): void {
  if (Array.isArray(material)) {
    for (let i = 0; i < material.length; i++) {
      if (material[i].transparent) {
        material[i].depthWrite = false;
      }
    }
    return;
  }
  if (material.transparent) {
    material.depthWrite = false;
  }
}

/**
 * Guarantees Earth strictly obeys the Sanctum shadow-light budget:
 * zero shadow-casting lights inside the Earth domain.
 */
function enforceEarthShadowBudget(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if ((obj as THREE.Light).isLight) {
      obj.castShadow = false;
    }
  });
}

/**
 * Harmonizes Earth's opaque -> translucent visual layering across all 7 sub-modules:
 * - 0..2  : Opaque geology, monolith, crystals, flora, pebble belt & carved plinth trim
 * - 1     : Floating boulder glowing underside veins (Additive, polygonOffset)
 * - 3..4  : Monolith tectonic cleft energy bridges (3) & volumetric cleft halos (4)
 * - 6..9  : Crystal geode heart glows (6), plinth ley-line sigils/aura (6..8), crystal tip sparkles (9)
 * - 13    : Cascading mineral sand trickles (NormalBlending, depthWrite: false)
 * - 14    : Bioluminescent forest spores & golden pollen (AdditiveBlending, depthWrite: false)
 * - 15    : Angled volumetric sunbeams / forest light shafts (AdditiveBlending, depthWrite: false)
 */
function harmonizeEarthLayering(
  terrain: ElementSubModule,
  monolith: ElementSubModule,
  floatingRocks: ElementSubModule,
  crystals: ElementSubModule,
  flora: ElementSubModule,
  particles: ElementSubModule,
  lighting: ElementSubModule
): void {
  // Opaque foundational terrain & flora stay at base renderOrder 0
  const opaqueFoundations = [terrain.group, flora.group];
  for (let i = 0; i < opaqueFoundations.length; i++) {
    opaqueFoundations[i].traverse((obj) => {
      const renderable = obj as RenderableObject;
      if (!renderable.material) return;
      if (!isTransparentMaterial(renderable.material)) {
        obj.renderOrder = 0;
      }
    });
  }

  // Floating boulders: solid rocks/moss at 0, ore slivers & underside veins at 1
  floatingRocks.group.traverse((obj) => {
    const renderable = obj as RenderableObject;
    if (!renderable.material) return;
    if (isTransparentMaterial(renderable.material)) {
      disableDepthWrite(renderable.material);
      obj.renderOrder = 1;
    }
  });

  // Monolith: opaque stone/heart at 0, cleft bridges at 3, volumetric cleft halos at 4
  monolith.group.traverse((obj) => {
    const renderable = obj as RenderableObject;
    if (!renderable.material) return;
    if (isTransparentMaterial(renderable.material)) {
      disableDepthWrite(renderable.material);
      if (obj.renderOrder < 3 || obj.renderOrder > 5) {
        obj.renderOrder = 4;
      }
    }
  });

  // Crystals: faceted prisms opaque at 0, geode hearts at 6, tip resonance sparkles at 9
  crystals.group.traverse((obj) => {
    const renderable = obj as RenderableObject;
    if (!renderable.material) return;
    if (isTransparentMaterial(renderable.material)) {
      disableDepthWrite(renderable.material);
      if (obj.name === 'EarthCrystalHeartGlows') {
        obj.renderOrder = 6;
      } else if (obj.name === 'EarthCrystalResonanceSparkles') {
        obj.renderOrder = 9;
      } else if (obj.renderOrder < 6 || obj.renderOrder > 9) {
        obj.renderOrder = 7;
      }
    }
  });

  // Particles: opaque pebble ring at 2, NormalBlending falling sand at 13, Additive spores at 14
  particles.group.traverse((obj) => {
    const renderable = obj as RenderableObject;
    if (!renderable.material) return;
    if (isTransparentMaterial(renderable.material)) {
      disableDepthWrite(renderable.material);
      if (obj.name === 'earth-falling-sand' || isNormalBlended(renderable.material)) {
        obj.renderOrder = 13;
      } else {
        obj.renderOrder = 14;
      }
    } else if (obj.name === 'earth-pebble-ring') {
      obj.renderOrder = 2;
    }
  });

  // Lighting: carved plinth ley-line inlays/aura at 6..8, translucent volumetric sunbeams last at 15
  lighting.group.traverse((obj) => {
    const renderable = obj as RenderableObject;
    if (!renderable.material) return;
    if (isTransparentMaterial(renderable.material)) {
      disableDepthWrite(renderable.material);
      if (obj.name.startsWith('earth-sunbeam-')) {
        obj.renderOrder = 15;
      } else if (obj.renderOrder < 6 || obj.renderOrder > 8) {
        obj.renderOrder = 7;
      }
    }
  });
}

export function createEarthElement(ctx: ElementContext): ElementModule {
  const anchor = ELEMENT_ANCHORS.earth.clone();
  const group = new THREE.Group();
  group.name = 'element-earth';
  group.position.copy(anchor);

  const terrain = createEarthTerrain(ctx);
  const monolith = createEarthMonolith(ctx);
  const floatingRocks = createEarthFloatingRocks(ctx);
  const crystals = createEarthCrystals(ctx);
  const flora = createEarthFlora(ctx);
  const particles = createEarthParticles(ctx);
  const lighting = createEarthLighting(ctx);

  harmonizeEarthLayering(
    terrain,
    monolith,
    floatingRocks,
    crystals,
    flora,
    particles,
    lighting
  );

  const subModules: readonly ElementSubModule[] = [
    terrain,
    monolith,
    floatingRocks,
    crystals,
    flora,
    particles,
    lighting,
  ];

  for (let i = 0; i < subModules.length; i++) {
    group.add(subModules[i].group);
  }

  enforceEarthShadowBudget(group);

  // Sync world matrices immediately so frame-0 worldToLocal pointer queries resolve accurately
  group.updateMatrixWorld(true);

  let currentQuality: QualityTier = ctx.quality;
  let disposed = false;

  const setQuality = (quality: QualityTier): void => {
    if (disposed || quality === currentQuality) {
      return;
    }
    currentQuality = quality;
    for (let i = 0; i < subModules.length; i++) {
      subModules[i].setQuality?.(quality);
    }
  };

  const update = (state: ElementUpdateState): void => {
    if (disposed) {
      return;
    }
    if (state.quality !== currentQuality) {
      setQuality(state.quality);
    }
    for (let i = 0; i < subModules.length; i++) {
      subModules[i].update(state);
    }
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    for (let i = subModules.length - 1; i >= 0; i--) {
      subModules[i].dispose();
    }
    group.clear();
  };

  return {
    id: 'earth',
    anchor,
    radius: ELEMENT_RADIUS,
    group,
    update,
    setQuality,
    dispose,
  };
}
