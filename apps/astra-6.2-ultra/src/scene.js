import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createFire } from './effects/fire.js';
import { createWater } from './effects/water.js';
import { createEarth } from './effects/earth.js';
import { createAir } from './effects/air.js';
import { createPlinth, createFloor } from './stage.js';
import { elements } from './data.js';

function softLightTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [p, a] of [[0, .94], [.24, .57], [.52, .21], [.78, .045], [1, 0]]) {
    gradient.addColorStop(p, 'rgba(255,255,255,' + a + ')');
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

export function createExhibition(host, onSelect, onTime) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x101411, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.07;
  host.append(renderer.domElement);
  renderer.domElement.setAttribute('aria-label', 'Animated fire, water, earth and air sculptures');
  renderer.domElement.setAttribute('role', 'img');
  const scene = new THREE.Scene();
  const room = new RoomEnvironment();
  const generator = new THREE.PMREMGenerator(renderer);
  const environment = generator.fromScene(room, .045);
  scene.environment = environment.texture;
  scene.environmentIntensity = .54;
  room.dispose();
  generator.dispose();

  scene.add(new THREE.HemisphereLight(0xe7f2ff, 0x796b48, 1.13));
  const key = new THREE.DirectionalLight(0xffe4be, 2.9);
  key.position.set(-5, 9, 6);
  const rim = new THREE.DirectionalLight(0xd5ecff, 2.75);
  rim.position.set(4, 6, -3);
  scene.add(key, rim, createFloor());

  const glow = softLightTexture();
  const sculptures = [createFire, createWater, createEarth, createAir].map((make, i) => {
    const root = new THREE.Group();
    const turntable = new THREE.Group();
    const effect = make();
    turntable.add(effect.group, createPlinth(elements[i].color));
    root.add(turntable);
    const atmosphere = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glow, color: elements[i].color, blending: THREE.AdditiveBlending,
      opacity: [.17, .085, .07, .095][i], transparent: true, depthWrite: false,
    }));
    atmosphere.position.set(0, 1.16, -.75);
    atmosphere.scale.set(3.4, 3.85, 1);
    atmosphere.renderOrder = -4;
    root.add(atmosphere);
    scene.add(root);
    return { root, turntable, effect };
  });
  const camera = new THREE.OrthographicCamera(-8, 8, 3, -3, .1, 90);
  const aim = new THREE.Vector3();
  const target = new THREE.Vector3();
  const projected = new THREE.Vector3();
  let active = -1, compact = false, aspect = 1, viewHeight = 5, desiredHeight = 5;
  let elapsed = 2.1, runTime = 0, speed = 1, paused = false;
  let yaw = 0, desiredYaw = 0, tilt = .215, desiredTilt = .215;
  let lastFrame = 0, lastSecond = -1;
  const rootOrigins = sculptures.map(() => new THREE.Vector3());

  function setFraming(snap) {
    const width = host.clientWidth, height = host.clientHeight;
    aspect = width / Math.max(height, 1);
    compact = matchMedia('(max-width:600px)').matches;
    const viewWidth = 14.35;
    sculptures.forEach(({root}, i) => {
      const x = compact ? (i % 2 - .5) * 3.45 : (i - 1.5) * viewWidth / 4;
      rootOrigins[i].set(x, compact && i < 2 ? 3.32 : 0, compact && i < 2 ? -2.3 : 0);
      root.position.copy(rootOrigins[i]);
      root.visible = active < 0 || i === active;
    });
    if (active < 0) {
      target.set(0, compact ? 3.32 : 1.30, compact ? -.6 : 0);
      desiredHeight = compact ? Math.max(8.5, 6.85 / aspect) : Math.max(4.45, viewWidth / aspect);
    } else {
      desiredHeight = compact ? Math.max(4.5, 5.45 / aspect) : Math.max(3.94, 5.85 / aspect);
      target.copy(rootOrigins[active]);
      target.y += 1.28;
      target.x += desiredHeight * aspect * (compact ? .21 : .18);
    }
    if (snap) { aim.copy(target); viewHeight = desiredHeight; }
    camera.left = -viewHeight * aspect / 2; camera.right = -camera.left;
    camera.top = viewHeight / 2; camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
  }

  const observer = new ResizeObserver(() => {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(host.clientWidth, host.clientHeight, false);
    setFraming(true);
  });
  observer.observe(host);
  setFraming(true);

  function select(index) {
    const wasActive = active;
    active = index;
    desiredYaw = 0;
    desiredTilt = .215;
    setFraming(false);
    if (wasActive >= 0 && index >= 0) { aim.copy(target); }
  }
  function reset() {
    desiredYaw = 0; desiredTilt = .215;
    if (active !== -1) onSelect(-1);
    else setFraming(false);
  }

  let pointer = null;
  host.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointer) return;
    pointer = { id: event.pointerId, startX: event.clientX, startY: event.clientY, yaw: desiredYaw, tilt: desiredTilt, moved: false };
    host.setPointerCapture(event.pointerId);
  });
  host.addEventListener('pointermove', event => {
    if (!pointer || pointer.id !== event.pointerId) return;
    const dx = event.clientX - pointer.startX, dy = event.clientY - pointer.startY;
    if (Math.hypot(dx, dy) > 5) pointer.moved = true;
    if (!pointer.moved) return;
    host.classList.add('dragging');
    desiredYaw = pointer.yaw + dx * .008;
    desiredTilt = THREE.MathUtils.clamp(pointer.tilt + dy * .002, .06, .45);
  });
  function endPointer(event) {
    if (pointer?.id !== event.pointerId) return;
    if (event.type === 'pointerup' && !pointer.moved && active < 0) {
      const box = host.getBoundingClientRect();
      const x = event.clientX - box.left, y = event.clientY - box.top;
      for (let i = 0; i < sculptures.length; i++) {
        projected.copy(rootOrigins[i]); projected.y += 1.28; projected.project(camera);
        const px = (projected.x * .5 + .5) * box.width;
        const py = (.5 - projected.y * .5) * box.height;
        const unit = box.height / viewHeight;
        if (Math.abs(x - px) < 1.42 * unit && Math.abs(y - py) < 1.75 * unit) { onSelect(i); break; }
      }
    }
    pointer = null;
    host.classList.remove('dragging');
  }
  host.addEventListener('pointerup', endPointer);
  host.addEventListener('pointercancel', endPointer);

  function render(stamp) {
    const delta = lastFrame ? Math.min((stamp - lastFrame) / 1000, .08) : 0;
    lastFrame = stamp;
    if (!paused) { elapsed += delta * speed; runTime += delta * speed; }
    const follow = 1 - Math.exp(-11 * delta);
    aim.lerp(target, follow);
    viewHeight = THREE.MathUtils.lerp(viewHeight, desiredHeight, follow);
    yaw = THREE.MathUtils.lerp(yaw, desiredYaw, follow);
    tilt = THREE.MathUtils.lerp(tilt, desiredTilt, follow);
    camera.position.set(aim.x, aim.y + Math.sin(tilt) * 18, aim.z + Math.cos(tilt) * 18);
    camera.lookAt(aim);
    camera.left = -viewHeight * aspect / 2; camera.right = -camera.left;
    camera.top = viewHeight / 2; camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    sculptures.forEach(({root, turntable, effect}) => {
      if (!root.visible) return;
      turntable.rotation.y = yaw;
      effect.update(elapsed, paused ? 0 : delta * speed);
    });
    renderer.render(scene, camera);
    const second = Math.floor(runTime);
    if (second !== lastSecond) { lastSecond = second; onTime(second); }
  }
  renderer.setAnimationLoop(render);
  document.addEventListener('visibilitychange', () => {
    lastFrame = 0;
    renderer.setAnimationLoop(document.hidden ? null : render);
  });
  return { select, reset, setPaused: value => { paused = value; }, setSpeed: value => { speed = value; } };
}
