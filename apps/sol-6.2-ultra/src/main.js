import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import '@fontsource-variable/cormorant-garamond/wght.css';
import '@fontsource-variable/cormorant-garamond/wght-italic.css';
import './style.css';
import { createAtmosphere } from './atmosphere.js';
import { createStage } from './stage.js';
import { createFire } from './elements/fire.js';
import { createWater } from './elements/water.js';
import { createEarth } from './elements/earth.js';
import { createAir } from './elements/air.js';

const entries = [
  {
    name: 'Fire',
    color: '#ed914e',
    description: 'Flames lift from a fractured bed of basalt. Heat twists the rising gases and pulls glowing embers into the air.',
    create: createFire,
  },
  {
    name: 'Water',
    color: '#67c4df',
    description: 'A crest folds into its own wake. The wave breaks into foam and throws a fine spray across the surface.',
    create: createWater,
  },
  {
    name: 'Earth',
    color: '#a5bc76',
    description: 'Layered rock breaks along its seams. Moss and roots hold to the ledges as fragments drift around the fault.',
    create: createEarth,
  },
  {
    name: 'Air',
    color: '#b2a4e2',
    description: 'A rotating column draws wisps and dust into its funnel. Eddies peel away as the air climbs.',
    create: createAir,
  },
].map((entry, index) => ({
  ...entry,
  x: (index - 1.5) * 3.63,
  z: index === 0 || index === 3 ? .06 : -.13,
  key: entry.name.toLowerCase(),
}));

const root = document.querySelector('#exhibit');
const canvas = document.querySelector('#scene');
const notice = document.querySelector('#notice');
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function start() {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: false, antialias: true, powerPreference: 'high-performance' });
  } catch {
    notice.textContent = 'WebGL 2 is required to view this interactive exhibition.';
    return;
  }

  renderer.setClearColor('#0a0b0e');
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2('#0d1016', .028);
  const camera = new THREE.PerspectiveCamera(36, 1, .12, 130);
  const rendererSize = new THREE.Vector2();
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(rendererSize, .32, .38, 1.05));
  composer.addPass(new OutputPass());

  const stage = createStage(entries);
  const atmosphere = createAtmosphere();
  scene.add(atmosphere.object, stage.object);

  scene.add(new THREE.HemisphereLight('#cad9ef', '#5d4a38', 1.6));
  const key = new THREE.DirectionalLight('#ffe1bc', 2.75);
  key.position.set(-4, 8, 5);
  scene.add(key);
  const rim = new THREE.DirectionalLight('#9fc8ff', 2.1);
  rim.position.set(5, 5, -6);
  scene.add(rim);
  const fill = new THREE.DirectionalLight('#c7bfe7', .67);
  fill.position.set(7, 3, 3);
  scene.add(fill);

  const quality = window.innerWidth < 720 ? .72 : 1;
  const specimens = entries.map((entry) => {
    const specimen = entry.create({ quality });
    const glow = new THREE.PointLight(entry.color, 9, 4.4, 2);
    glow.position.set(0, 1.12, -.92);
    specimen.object.add(glow);
    const hit = new THREE.Mesh(new THREE.BoxGeometry(2.75, 3.32, 2.75));
    hit.visible = false;
    hit.position.y = 1.3;
    specimen.object.add(hit);
    scene.add(specimen.object);
    return { ...specimen, hit };
  });

  const buttons = Array.from(document.querySelectorAll('[data-element]'));
  const detail = document.querySelector('#detail');
  const title = document.querySelector('#detail-title');
  const description = document.querySelector('#detail-description');
  const intro = document.querySelector('.intro');
  const pause = document.querySelector('#pause');
  const fullscreen = document.querySelector('#fullscreen');
  const status = document.querySelector('#status-text');
  const overview = document.querySelector('#overview');
  const wordmark = document.querySelector('.wordmark');

  const state = { index: -1, yaw: 0, pitch: 0, zoom: 1, paused: prefersReducedMotion.matches };
  const look = new THREE.Vector3();
  const target = new THREE.Vector3();
  const position = new THREE.Vector3();
  const projected = new THREE.Vector3();
  const pointerRay = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let hovered = -1;
  let width = 1;
  let height = 1;
  let portrait = false;
  let pixelRatio = 1;
  let dirty = true;
  let instant = true;
  let time = 5.5;

  function resize() {
    width = root.clientWidth;
    height = root.clientHeight;
    if (width <= 0 || height <= 0) return;
    const pixelBudget = Math.sqrt(3_200_000 / (width * height));
    pixelRatio = Math.min(window.devicePixelRatio || 1, quality < 1 ? 1.25 : 1.65, pixelBudget);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    composer.setPixelRatio(pixelRatio);
    composer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    portrait = camera.aspect <= .8;

    entries.forEach((entry, index) => {
      const x = portrait ? (index % 2 ? 1.61 : -1.61) : entry.x;
      const z = portrait ? (index < 2 ? -3.75 : 2.85) : entry.z;
      specimens[index].object.position.set(x, 0, z);
      stage.plinths[index].position.set(x, 0, z);
    });
    instant = true;
    dirty = true;
  }

  function moveCamera(delta) {
    const isFocus = state.index >= 0;
    const specimenPosition = isFocus ? specimens[state.index].object.position : null;
    const centerX = specimenPosition?.x ?? 0;
    const centerZ = specimenPosition?.z ?? 0;
    const aspect = camera.aspect;
    const galleryDistance = portrait ? Math.max(18.8, 10.95 / aspect) : Math.max(14.1, 24.2 / aspect);
    const detailDistance = portrait ? Math.max(6.95, 4.9 / aspect) : Math.max(8.6, 9.5 / aspect);
    const distance = (isFocus ? detailDistance : galleryDistance) * state.zoom;
    const elevation = (isFocus ? (portrait ? .25 : .20) : (portrait ? .75 : .185)) + state.pitch;
    const flat = distance * Math.cos(elevation);
    const centerY = isFocus ? (portrait ? .57 : 1.06) : (portrait ? 1.71 : 1.77);
    const offset = isFocus && !portrait ? -distance * Math.min(.185, aspect * .15) : 0;
    target.set(
      centerX + offset * Math.cos(state.yaw),
      centerY,
      centerZ - offset * Math.sin(state.yaw),
    );
    position.set(
      target.x + Math.sin(state.yaw) * flat,
      target.y + Math.sin(elevation) * distance,
      target.z + Math.cos(state.yaw) * flat,
    );

    const moving = instant || position.distanceToSquared(camera.position) + target.distanceToSquared(look) > .0000005;
    if (moving) {
      const blend = instant || prefersReducedMotion.matches ? 1 : 1 - Math.exp(-delta * 8);
      camera.position.lerp(position, blend);
      look.lerp(target, blend);
      camera.lookAt(look);
      camera.updateMatrixWorld();
      instant = false;
    }
    return moving;
  }

  function positionLabels() {
    if (state.index >= 0) return;
    specimens.forEach(({ object }, index) => {
      const front = portrait ? 1.02 : 1.08;
      projected.set(object.position.x, -.79, object.position.z + front).project(camera);
      const x = THREE.MathUtils.clamp((projected.x * .5 + .5) * width, 61, width - 61);
      const y = THREE.MathUtils.clamp((-.5 * projected.y + .5) * height + 8, 46, height - 84);
      buttons[index].style.setProperty('--x', x + 'px');
      buttons[index].style.setProperty('--y', y + 'px');
    });
  }

  function setFocus(index) {
    const previous = state.index;
    if (index === previous) return;
    state.index = index;
    state.yaw = 0;
    state.pitch = 0;
    state.zoom = 1;
    dirty = true;
    hovered = -1;
    canvas.classList.remove('is-targeting');
    const entry = entries[index];
    const isFocus = index >= 0;
    root.classList.toggle('is-focused', isFocus);
    intro.setAttribute('aria-hidden', String(isFocus));
    detail.hidden = !isFocus;
    if (isFocus) {
      title.textContent = entry.name;
      description.textContent = entry.description;
      detail.style.setProperty('--accent', entry.color);
      detail.querySelector('.detail-symbol use').setAttribute('href', '#icon-' + entry.key);
    }
    buttons.forEach((button, buttonIndex) => {
      button.setAttribute('aria-pressed', String(buttonIndex === index));
      button.classList.remove('is-hovered');
    });
    specimens.forEach(({ object }, specimenIndex) => {
      const visible = !isFocus || specimenIndex === index;
      object.visible = visible;
      stage.plinths[specimenIndex].visible = visible;
    });
    if (previous >= 0 && !isFocus && document.activeElement === overview) {
      buttons[previous].focus({ preventScroll: true });
    }
  }

  function setPaused(paused) {
    state.paused = paused;
    dirty = true;
    root.classList.toggle('is-paused', paused);
    const label = paused ? 'Play animation' : 'Pause animation';
    pause.title = label;
    pause.setAttribute('aria-label', label);
    pause.querySelector('use').setAttribute('href', paused ? '#icon-play' : '#icon-pause');
    status.textContent = paused ? 'Simulation paused' : 'Live simulation';
  }

  function hitTest(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    pointer.set((clientX - rect.left) / width * 2 - 1, 1 - (clientY - rect.top) / height * 2);
    pointerRay.setFromCamera(pointer, camera);
    const hits = pointerRay.intersectObjects(specimens.map(({ hit }) => hit), false);
    return hits.length ? specimens.findIndex(({ hit }) => hit === hits[0].object) : -1;
  }

  function updateHover(event) {
    const index = state.index < 0 && event ? hitTest(event.clientX, event.clientY) : -1;
    if (index === hovered) return;
    hovered = index;
    canvas.classList.toggle('is-targeting', index >= 0);
    buttons.forEach((button, i) => button.classList.toggle('is-hovered', i === index));
  }

  function zoomBy(ratio) {
    state.zoom = THREE.MathUtils.clamp(state.zoom * ratio, state.index < 0 ? .91 : .71, 1.55);
    dirty = true;
  }

  const pointers = new Map();
  let moved = false;
  let pinchDistance = 0;
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    if (!pointers.size) moved = false;
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, {
      x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY,
    });
    if (pointers.size === 2) {
      const [a, b] = pointers.values();
      pinchDistance = Math.hypot(a.x - b.x, a.y - b.y);
      moved = true;
    }
  });
  canvas.addEventListener('pointermove', (event) => {
    const activePointer = pointers.get(event.pointerId);
    if (!activePointer) {
      if (event.pointerType === 'mouse' && !pointers.size) updateHover(event);
      return;
    }
    const dx = event.clientX - activePointer.x;
    const dy = event.clientY - activePointer.y;
    activePointer.x = event.clientX;
    activePointer.y = event.clientY;
    if (pointers.size === 2) {
      const [a, b] = pointers.values();
      const next = Math.hypot(a.x - b.x, a.y - b.y);
      if (next > 5 && pinchDistance > 5) zoomBy(pinchDistance / next);
      pinchDistance = next;
      return;
    }
    moved ||= Math.hypot(activePointer.x - activePointer.startX, activePointer.y - activePointer.startY) > 5;
    if (!moved) return;
    canvas.classList.add('is-dragging');
    const limited = state.index < 0;
    state.yaw -= dx * (limited ? .0026 : .007);
    const yawLimit = portrait ? .18 : .37;
    if (limited) state.yaw = THREE.MathUtils.clamp(state.yaw, -yawLimit, yawLimit);
    const minimum = limited ? (portrait ? -.09 : -.12) : -.13;
    const maximum = limited ? .16 : .47;
    state.pitch = THREE.MathUtils.clamp(state.pitch + dy * .005, minimum, maximum);
    dirty = true;
  });
  function finishPointer(event) {
    if (!pointers.delete(event.pointerId)) return;
    if (!pointers.size) {
      canvas.classList.remove('is-dragging');
      if (!moved && state.index < 0 && event.type === 'pointerup') {
        const index = hitTest(event.clientX, event.clientY);
        if (index >= 0) setFocus(index);
      }
    }
  }
  canvas.addEventListener('pointerup', finishPointer);
  canvas.addEventListener('pointercancel', finishPointer);
  canvas.addEventListener('lostpointercapture', finishPointer);
  canvas.addEventListener('pointerleave', () => updateHover(null));
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
    zoomBy(Math.exp(THREE.MathUtils.clamp(delta, -100, 100) * .0015));
  }, { passive: false });
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    root.classList.remove('is-ready');
    notice.hidden = false;
    notice.textContent = 'The rendering context was interrupted. Waiting for graphics to reconnect.';
  });
  canvas.addEventListener('webglcontextrestored', () => {
    resize();
    notice.hidden = true;
    root.classList.add('is-ready');
  });

  buttons.forEach((button, index) => {
    button.disabled = false;
    button.addEventListener('click', () => setFocus(index));
  });
  overview.addEventListener('click', () => setFocus(-1));
  wordmark.addEventListener('click', (event) => {
    event.preventDefault();
    if (state.index >= 0) setFocus(-1);
    state.yaw = 0;
    state.pitch = 0;
    state.zoom = 1;
    dirty = true;
  });
  pause.disabled = false;
  pause.addEventListener('click', () => setPaused(!state.paused));
  prefersReducedMotion.addEventListener('change', ({ matches }) => setPaused(matches));
  if (document.fullscreenEnabled) {
    fullscreen.hidden = false;
    fullscreen.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await root.requestFullscreen();
      } catch (error) {
        console.warn('Fullscreen is unavailable.', error);
      }
    });
    document.addEventListener('fullscreenchange', () => {
      const expanded = Boolean(document.fullscreenElement);
      const label = expanded ? 'Exit fullscreen' : 'Enter fullscreen';
      fullscreen.title = label;
      fullscreen.setAttribute('aria-label', label);
      fullscreen.querySelector('use').setAttribute('href', expanded ? '#icon-collapse' : '#icon-expand');
    });
  }

  document.addEventListener('keydown', (event) => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.repeat) return;
    if (/^[1-4]$/.test(event.key)) setFocus(Number(event.key) - 1);
    if (event.key === 'Escape' && !document.fullscreenElement) setFocus(-1);
    if (event.key === ' ' && !event.target.closest('button, a')) {
      event.preventDefault();
      setPaused(!state.paused);
    }
  });

  setPaused(state.paused);
  resize();
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(root);
  let lastFrame = performance.now();
  function draw(now) {
    requestAnimationFrame(draw);
    const delta = Math.min(Math.max((now - lastFrame) / 1000, .001), .05);
    lastFrame = now;
    const moving = moveCamera(delta);
    if (state.paused && !moving && !dirty) return;

    if (!state.paused) time += delta;
    for (const specimen of specimens) {
      if (specimen.object.visible) specimen.update(time, state.paused ? 0 : delta);
    }
    stage.update(time, state.index);
    atmosphere.update(time, pixelRatio);
    if (moving || dirty) positionLabels();
    composer.render();
    dirty = false;
  }

  draw(lastFrame);
  root.classList.add('is-ready');
  notice.hidden = true;
}

try {
  start();
} catch (error) {
  console.error(error);
  notice.hidden = false;
  notice.textContent = 'The exhibition could not load. Reload the page to try again.';
}
