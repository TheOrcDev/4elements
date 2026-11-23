import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  CAMERA_PRESETS,
  ELEMENT_ANCHORS,
  ELEMENT_IDS,
} from '../core/constants';
import type {
  CameraPresetId,
  ElementId,
  PointerInteraction,
} from '../core/types';

export interface CameraDirector {
  readonly controls: OrbitControls;
  flyTo(presetId: CameraPresetId, durationSec?: number): void;
  snapTo(presetId: CameraPresetId): void;
  setTourActive(active: boolean): void;
  isTourActive(): boolean;
  getActivePreset(): CameraPresetId;
  getPointerInteraction(): PointerInteraction;
  update(dt: number): void;
  dispose(): void;
}

const TOUR_SEQUENCE: readonly CameraPresetId[] = [
  'overview',
  'fire',
  'water',
  'earth',
  'air',
  'confluence',
];

const DEFAULT_FLY_DURATION_SEC = 1.65;
const TOUR_STOP_DURATION_SEC = 11.0;
const TOUR_FLY_DURATION_SEC = 2.5;
const POINTER_PLANE_Y = 1.6;
const POINTER_MAX_HIT_RADIUS_SQ = 30.0 * 30.0;
const ELEMENT_RESONANCE_RADIUS_SQ = 4.8 * 4.8;
const DRAG_CANCEL_THRESHOLD_SQ = 9; // 3px pointer movement cancels auto flight/tour
const POINTER_HOVER_STRENGTH = 0.55;
const POINTER_PRESS_STRENGTH = 1.0;
const POINTER_ACTIVE_EPSILON = 0.004;

function easeInOutQuint(t: number): number {
  if (t < 0.5) {
    return 16 * t * t * t * t * t;
  }
  const f = -2 * t + 2;
  return 1 - (f * f * f * f * f) * 0.5;
}

interface TransitionState {
  active: boolean;
  fromTour: boolean;
  elapsed: number;
  duration: number;
  arcLift: number;
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  fromFov: number;
  toFov: number;
}

export function createCameraDirector(
  camera: THREE.PerspectiveCamera,
  domElement: HTMLElement,
): CameraDirector {
  const controls = new OrbitControls(camera, domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.055;
  controls.minDistance = 4.2;
  controls.maxDistance = 38.0;
  controls.maxPolarAngle = Math.PI * 0.485;
  controls.minPolarAngle = 0.14;
  controls.enablePan = true;
  controls.screenSpacePanning = false;
  controls.panSpeed = 0.65;
  controls.rotateSpeed = 0.72;
  controls.zoomSpeed = 0.85;
  controls.cursor.set(0, 2.2, 0.5);
  controls.maxTargetRadius = 15.0;

  // Reusable scratch objects (zero per-frame allocations)
  const savedPos = new THREE.Vector3();
  const savedTarget = new THREE.Vector3();
  const orbitOffset = new THREE.Vector3();
  const orbitSpherical = new THREE.Spherical();
  const raycaster = new THREE.Raycaster();
  const primaryPlane = new THREE.Plane(
    new THREE.Vector3(0, 1, 0),
    -POINTER_PLANE_Y,
  );
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hitPoint = new THREE.Vector3();
  const pointerNdc = new THREE.Vector2();

  const transition: TransitionState = {
    active: false,
    fromTour: false,
    elapsed: 0,
    duration: DEFAULT_FLY_DURATION_SEC,
    arcLift: 0,
    fromPos: new THREE.Vector3(),
    toPos: new THREE.Vector3(),
    fromTarget: new THREE.Vector3(),
    toTarget: new THREE.Vector3(),
    fromFov: camera.fov,
    toFov: camera.fov,
  };

  const pointerInteraction: PointerInteraction = {
    worldPos: new THREE.Vector3(0, POINTER_PLANE_Y, 0),
    active: false,
    strength: 0,
    nearestElement: null,
  };

  let activePreset: CameraPresetId = 'overview';
  let tourActive = false;
  let tourIndex = 0;
  let tourStopElapsed = 0;
  let tourDriftTime = 0;

  let pointerOverCanvas = false;
  let pointerPressed = false;
  let pointerClickPulsePending = false;
  let hadValidHit = false;
  let pointerDownX = 0;
  let pointerDownY = 0;
  const activePointers = new Set<number>();

  let disposed = false;

  function flushControlsDamping(): void {
    savedPos.copy(camera.position);
    savedTarget.copy(controls.target);
    const prevDamping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    camera.position.copy(savedPos);
    controls.target.copy(savedTarget);
    controls.update();
    controls.enableDamping = prevDamping;
  }

  function cancelAutoMotion(): void {
    if (transition.active) {
      transition.active = false;
      transition.fromTour = false;
    }
    if (tourActive) {
      tourActive = false;
    }
  }

  function startTransition(
    presetId: CameraPresetId,
    durationSec: number,
    fromTour: boolean,
  ): void {
    const preset = CAMERA_PRESETS[presetId];
    if (!preset) {
      return;
    }

    activePreset = presetId;

    if (durationSec <= 0) {
      applyPresetInstant(presetId);
      return;
    }

    flushControlsDamping();

    transition.fromPos.copy(camera.position);
    transition.fromTarget.copy(controls.target);
    transition.fromFov = camera.fov;

    transition.toPos.set(
      preset.position[0],
      preset.position[1],
      preset.position[2],
    );
    transition.toTarget.set(
      preset.target[0],
      preset.target[1],
      preset.target[2],
    );
    transition.toFov = preset.fov;

    const travelDist = transition.fromPos.distanceTo(transition.toPos);
    const arcWeight = THREE.MathUtils.smoothstep(travelDist, 8.0, 22.0);
    transition.arcLift = arcWeight * 2.2;

    transition.elapsed = 0;
    transition.duration = durationSec;
    transition.fromTour = fromTour;
    transition.active = true;
  }

  function applyPresetInstant(presetId: CameraPresetId): void {
    const preset = CAMERA_PRESETS[presetId];
    if (!preset) {
      return;
    }

    transition.active = false;
    transition.fromTour = false;
    activePreset = presetId;

    const prevDamping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();

    camera.position.set(
      preset.position[0],
      preset.position[1],
      preset.position[2],
    );
    controls.target.set(preset.target[0], preset.target[1], preset.target[2]);

    if (Math.abs(camera.fov - preset.fov) > 1e-4) {
      camera.fov = preset.fov;
      camera.updateProjectionMatrix();
    }

    controls.update();
    controls.enableDamping = prevDamping;
    camera.updateMatrixWorld(true);
  }

  function updatePointerNdc(clientX: number, clientY: number): boolean {
    const rect = domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return false;
    }
    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    return true;
  }

  function onPointerMove(event: PointerEvent): void {
    if (disposed) {
      return;
    }

    if (updatePointerNdc(event.clientX, event.clientY)) {
      pointerOverCanvas = true;
    }

    if (activePointers.has(event.pointerId)) {
      const dx = event.clientX - pointerDownX;
      const dy = event.clientY - pointerDownY;
      if (dx * dx + dy * dy >= DRAG_CANCEL_THRESHOLD_SQ) {
        cancelAutoMotion();
      }
    }
  }

  function onPointerDown(event: PointerEvent): void {
    if (disposed) {
      return;
    }

    if (updatePointerNdc(event.clientX, event.clientY)) {
      pointerOverCanvas = true;
    }

    activePointers.add(event.pointerId);
    pointerPressed = activePointers.size > 0;

    if (activePointers.size === 1) {
      pointerDownX = event.clientX;
      pointerDownY = event.clientY;
    } else {
      // Multi-touch pinch/pan immediately cancels automatic transitions/tour
      cancelAutoMotion();
    }

    // Queue resonance boost; applied in updatePointerResonance only when ray hits Sanctum
    if (pointerOverCanvas) {
      pointerClickPulsePending = true;
    }
  }

  function onPointerUpOrCancel(event: PointerEvent): void {
    if (disposed) {
      return;
    }

    activePointers.delete(event.pointerId);
    pointerPressed = activePointers.size > 0;
    if (event.pointerType === 'touch' && !pointerPressed) {
      pointerOverCanvas = false;
    }
  }

  function onPointerLeave(): void {
    if (disposed) {
      return;
    }

    pointerOverCanvas = false;
  }

  function onWheel(): void {
    if (disposed) {
      return;
    }

    cancelAutoMotion();
  }

  function onWindowBlur(): void {
    if (disposed) {
      return;
    }

    activePointers.clear();
    pointerPressed = false;
    pointerClickPulsePending = false;
    pointerOverCanvas = false;
  }

  domElement.addEventListener('pointermove', onPointerMove, { passive: true });
  domElement.addEventListener('pointerdown', onPointerDown, { passive: true });
  domElement.addEventListener('pointerleave', onPointerLeave, {
    passive: true,
  });
  domElement.addEventListener('pointercancel', onPointerUpOrCancel, {
    passive: true,
  });
  domElement.addEventListener('wheel', onWheel, { passive: true });
  window.addEventListener('pointerup', onPointerUpOrCancel, { passive: true });
  window.addEventListener('pointercancel', onPointerUpOrCancel, {
    passive: true,
  });
  window.addEventListener('blur', onWindowBlur, { passive: true });

  function updatePointerResonance(dt: number): void {
    let validHit = false;

    if (pointerOverCanvas) {
      raycaster.setFromCamera(pointerNdc, camera);

      if (raycaster.ray.intersectPlane(primaryPlane, hitPoint) !== null) {
        const distSq = hitPoint.x * hitPoint.x + hitPoint.z * hitPoint.z;
        if (distSq <= POINTER_MAX_HIT_RADIUS_SQ) {
          validHit = true;
        }
      }

      if (
        !validHit &&
        raycaster.ray.intersectPlane(groundPlane, hitPoint) !== null
      ) {
        const distSq = hitPoint.x * hitPoint.x + hitPoint.z * hitPoint.z;
        if (distSq <= POINTER_MAX_HIT_RADIUS_SQ) {
          validHit = true;
        }
      }
    }

    if (validHit) {
      if (!hadValidHit || pointerInteraction.strength < 0.02) {
        pointerInteraction.worldPos.copy(hitPoint);
      } else if (dt > 0) {
        const posAlpha = 1 - Math.exp(-18.0 * dt);
        pointerInteraction.worldPos.lerp(hitPoint, posAlpha);
      } else {
        pointerInteraction.worldPos.copy(hitPoint);
      }
      hadValidHit = true;

      if (pointerClickPulsePending) {
        pointerInteraction.strength = Math.max(
          pointerInteraction.strength,
          0.75,
        );
      }
    }
    pointerClickPulsePending = false;

    const targetStrength = validHit
      ? pointerPressed
        ? POINTER_PRESS_STRENGTH
        : POINTER_HOVER_STRENGTH
      : 0;

    if (dt > 0) {
      const rate = targetStrength > pointerInteraction.strength ? 14.0 : 7.5;
      const strengthAlpha = 1 - Math.exp(-rate * dt);
      pointerInteraction.strength +=
        (targetStrength - pointerInteraction.strength) * strengthAlpha;
    } else if (!validHit) {
      pointerInteraction.strength = 0;
    }

    if (pointerInteraction.strength <= POINTER_ACTIVE_EPSILON && !validHit) {
      pointerInteraction.strength = 0;
      pointerInteraction.active = false;
      pointerInteraction.nearestElement = null;
      hadValidHit = false;
      return;
    }

    pointerInteraction.active = pointerInteraction.strength > POINTER_ACTIVE_EPSILON;

    if (!pointerInteraction.active) {
      pointerInteraction.nearestElement = null;
      return;
    }

    let closestElement: ElementId | null = null;
    let closestDistSq = ELEMENT_RESONANCE_RADIUS_SQ;
    const wx = pointerInteraction.worldPos.x;
    const wz = pointerInteraction.worldPos.z;

    for (let i = 0; i < ELEMENT_IDS.length; i += 1) {
      const id = ELEMENT_IDS[i];
      const anchor = ELEMENT_ANCHORS[id];
      const dx = wx - anchor.x;
      const dz = wz - anchor.z;
      const distSq = dx * dx + dz * dz;
      if (distSq <= closestDistSq) {
        closestDistSq = distSq;
        closestElement = id;
      }
    }

    pointerInteraction.nearestElement = closestElement;
  }

  function updateTransition(dt: number): void {
    transition.elapsed += dt;
    const rawT =
      transition.duration > 0
        ? Math.min(1, transition.elapsed / transition.duration)
        : 1;
    const eased = easeInOutQuint(rawT);

    camera.position.lerpVectors(transition.fromPos, transition.toPos, eased);
    if (transition.arcLift > 0) {
      camera.position.y += Math.sin(eased * Math.PI) * transition.arcLift;
    }

    controls.target.lerpVectors(
      transition.fromTarget,
      transition.toTarget,
      eased,
    );

    const nextFov = THREE.MathUtils.lerp(
      transition.fromFov,
      transition.toFov,
      eased,
    );
    if (Math.abs(camera.fov - nextFov) > 1e-4) {
      camera.fov = nextFov;
      camera.updateProjectionMatrix();
    }

    camera.lookAt(controls.target);
    camera.updateMatrixWorld();

    if (rawT >= 1) {
      transition.active = false;
      transition.fromTour = false;
      camera.position.copy(transition.toPos);
      controls.target.copy(transition.toTarget);
      if (Math.abs(camera.fov - transition.toFov) > 1e-4) {
        camera.fov = transition.toFov;
        camera.updateProjectionMatrix();
      }
      flushControlsDamping();
      camera.updateMatrixWorld();
    }
  }

  function updateTour(dt: number): void {
    tourStopElapsed += dt;

    if (!transition.active) {
      tourDriftTime += dt;

      orbitOffset.copy(camera.position).sub(controls.target);
      orbitSpherical.setFromVector3(orbitOffset);

      const angularSpeed = activePreset === 'overview' ? 0.09 : 0.13;
      orbitSpherical.theta += angularSpeed * dt;

      const polarBreath = Math.sin(tourDriftTime * 0.52) * 0.014 * dt;
      orbitSpherical.phi = THREE.MathUtils.clamp(
        orbitSpherical.phi + polarBreath,
        controls.minPolarAngle + 0.06,
        controls.maxPolarAngle - 0.06,
      );

      const radiusBreath = Math.sin(tourDriftTime * 0.37) * 0.05 * dt;
      orbitSpherical.radius = THREE.MathUtils.clamp(
        orbitSpherical.radius + radiusBreath,
        controls.minDistance + 0.4,
        controls.maxDistance - 1.0,
      );

      orbitOffset.setFromSpherical(orbitSpherical);
      camera.position.copy(controls.target).add(orbitOffset);

      if (tourStopElapsed >= TOUR_STOP_DURATION_SEC) {
        tourStopElapsed = 0;
        tourDriftTime = 0;
        tourIndex = (tourIndex + 1) % TOUR_SEQUENCE.length;
        startTransition(TOUR_SEQUENCE[tourIndex], TOUR_FLY_DURATION_SEC, true);
      }
    }
  }

  function flyTo(
    presetId: CameraPresetId,
    durationSec: number = DEFAULT_FLY_DURATION_SEC,
  ): void {
    if (disposed) {
      return;
    }

    tourActive = false;
    startTransition(presetId, durationSec, false);
  }

  function snapTo(presetId: CameraPresetId): void {
    if (disposed) {
      return;
    }

    tourActive = false;
    applyPresetInstant(presetId);
  }

  function setTourActive(active: boolean): void {
    if (disposed || tourActive === active) {
      return;
    }

    if (!active) {
      tourActive = false;
      if (transition.active && transition.fromTour) {
        transition.active = false;
        transition.fromTour = false;
        flushControlsDamping();
      }
      return;
    }

    tourActive = true;
    const foundIdx = TOUR_SEQUENCE.indexOf(activePreset);
    tourIndex = foundIdx >= 0 ? foundIdx : 0;
    tourDriftTime = 0;

    const currentPreset = CAMERA_PRESETS[TOUR_SEQUENCE[tourIndex]];
    savedPos.set(
      currentPreset.position[0],
      currentPreset.position[1],
      currentPreset.position[2],
    );

    if (camera.position.distanceToSquared(savedPos) > 4.0) {
      tourStopElapsed = 0;
      startTransition(TOUR_SEQUENCE[tourIndex], 2.0, true);
    } else {
      // Begin gliding immediately and advance to the next realm after ~6.5s
      tourStopElapsed = 4.5;
      flushControlsDamping();
    }
  }

  function isTourActive(): boolean {
    return tourActive;
  }

  function getActivePreset(): CameraPresetId {
    return activePreset;
  }

  function getPointerInteraction(): PointerInteraction {
    return pointerInteraction;
  }

  function update(dt: number): void {
    if (disposed) {
      return;
    }

    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;

    if (tourActive && safeDt > 0) {
      updateTour(safeDt);
    }

    if (transition.active) {
      updateTransition(safeDt);
    } else {
      controls.update();
      let targetClamped = false;
      if (controls.target.y < 0.55) {
        controls.target.y = 0.55;
        targetClamped = true;
      } else if (controls.target.y > 7.5) {
        controls.target.y = 7.5;
        targetClamped = true;
      }
      if (targetClamped) {
        camera.lookAt(controls.target);
      }
      camera.updateMatrixWorld();
    }

    updatePointerResonance(safeDt);
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;

    transition.active = false;
    transition.fromTour = false;
    tourActive = false;
    activePointers.clear();
    pointerPressed = false;
    pointerClickPulsePending = false;
    pointerOverCanvas = false;
    hadValidHit = false;
    pointerInteraction.active = false;
    pointerInteraction.strength = 0;
    pointerInteraction.nearestElement = null;

    domElement.removeEventListener('pointermove', onPointerMove);
    domElement.removeEventListener('pointerdown', onPointerDown);
    domElement.removeEventListener('pointerleave', onPointerLeave);
    domElement.removeEventListener('pointercancel', onPointerUpOrCancel);
    domElement.removeEventListener('wheel', onWheel);
    window.removeEventListener('pointerup', onPointerUpOrCancel);
    window.removeEventListener('pointercancel', onPointerUpOrCancel);
    window.removeEventListener('blur', onWindowBlur);

    controls.dispose();
  }

  // Initialize deterministically at the Overview preset
  applyPresetInstant('overview');

  return {
    controls,
    flyTo,
    snapTo,
    setTourActive,
    isTourActive,
    getActivePreset,
    getPointerInteraction,
    update,
    dispose,
  };
}
