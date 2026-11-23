import {
  CAMERA_PRESETS,
  DEFAULT_ELEMENT_INTENSITIES,
} from '../core/constants';
import type {
  CameraPresetId,
  ElementId,
  QualityTier,
} from '../core/types';

export interface HudCallbacks {
  onSelectPreset(id: CameraPresetId): void;
  onToggleTour(active: boolean): void;
  onToggleSurge(active: boolean): void;
  onToggleAudio(): Promise<boolean>;
  onIntensityChange(id: ElementId, value: number): void;
  onQualityChange(q: QualityTier): void;
  onTogglePause(paused: boolean): void;
}

export interface HudController {
  setActivePreset(id: CameraPresetId): void;
  setTourActive(on: boolean): void;
  setSurgeActive(on: boolean): void;
  setAudioEnabled(on: boolean): void;
  setFps(fps: number): void;
  hideLoading(): void;
  showError(msg: string): void;
  setHudVisible(visible: boolean): void;
  dispose(): void;
}

interface PresetDockItem {
  readonly id: CameraPresetId;
  readonly label: string;
  readonly key: string;
  readonly group: 'overview' | 'elements' | 'nexus';
  readonly svg: string;
}

interface SliderConfig {
  readonly id: ElementId;
  readonly label: string;
  readonly latin: string;
}

interface QualityOption {
  readonly id: QualityTier;
  readonly label: string;
}

const POPOVER_ID = 'elements-controls-popover';
const INTENSITY_MIN = 0.2;
const INTENSITY_MAX = 2.0;
const INTENSITY_STEP = 0.05;

const PRESET_KEY_MAP: Readonly<Record<string, CameraPresetId>> = {
  '1': 'overview',
  '2': 'fire',
  '3': 'water',
  '4': 'earth',
  '5': 'air',
  '6': 'confluence',
};

const DOCK_ITEMS: readonly PresetDockItem[] = [
  {
    id: 'overview',
    label: 'Overview',
    key: '1',
    group: 'overview',
    svg: `<svg class="hud-emblem" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
      <circle cx="10" cy="10" r="6.75" stroke="currentColor" stroke-width="1.35" stroke-opacity="0.72" />
      <path d="M10 2.5L11.7 8.3L17.5 10L11.7 11.7L10 17.5L8.3 11.7L2.5 10L8.3 8.3L10 2.5Z" fill="currentColor" />
    </svg>`,
  },
  {
    id: 'fire',
    label: 'Fire',
    key: '2',
    group: 'elements',
    svg: `<svg class="hud-emblem" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
      <path d="M10.4 2.2C10.4 2.2 15.2 6.2 15.2 11.2C15.2 14.5 12.9 17.2 10 17.2C7.1 17.2 4.8 14.7 4.8 11.6C4.8 9.2 6.2 7.2 7.5 5.9C7.4 7.5 8.1 8.4 8.9 8.7C8.4 6.4 9.1 4.1 10.4 2.2Z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round" />
      <path d="M10 15.4C11.35 15.4 12.35 14.3 12.35 12.95C12.35 11.4 11.1 10.2 10.2 9.1C9.4 10.3 7.65 11.35 7.65 12.95C7.65 14.3 8.65 15.4 10 15.4Z" fill="currentColor" fill-opacity="0.88" />
    </svg>`,
  },
  {
    id: 'water',
    label: 'Water',
    key: '3',
    group: 'elements',
    svg: `<svg class="hud-emblem" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
      <path d="M10 2.4C10 2.4 15.2 8.2 15.2 12.1C15.2 15 12.9 17.3 10 17.3C7.1 17.3 4.8 15 4.8 12.1C4.8 8.2 10 2.4 10 2.4Z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round" />
      <path d="M7.1 12.4C7.9 11.5 9.1 11.5 10 12.4C10.9 13.3 12.1 13.3 12.9 12.4" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" />
    </svg>`,
  },
  {
    id: 'earth',
    label: 'Earth',
    key: '4',
    group: 'elements',
    svg: `<svg class="hud-emblem" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
      <path d="M10 2.6L15.4 7.3L13.8 16.8H6.2L4.6 7.3L10 2.6Z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round" />
      <path d="M10 2.6V16.8M4.6 7.3L10 10.2L15.4 7.3" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round" stroke-opacity="0.82" />
    </svg>`,
  },
  {
    id: 'air',
    label: 'Air',
    key: '5',
    group: 'elements',
    svg: `<svg class="hud-emblem" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
      <path d="M2.8 8.2H12.2C13.7 8.2 14.8 7.1 14.8 5.8C14.8 4.5 13.7 3.5 12.4 3.5C11.3 3.5 10.5 4.2 10.3 5.1" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" />
      <path d="M2.8 11.8H14.5C16.1 11.8 17.2 12.9 17.2 14.2C17.2 15.5 16.1 16.5 14.8 16.5C13.7 16.5 12.9 15.8 12.7 14.9" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" />
      <path d="M4.6 5.4H8.1" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-opacity="0.72" />
    </svg>`,
  },
  {
    id: 'confluence',
    label: 'Nexus',
    key: '6',
    group: 'nexus',
    svg: `<svg class="hud-emblem" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
      <ellipse cx="10" cy="10" rx="7.2" ry="3.4" transform="rotate(35 10 10)" stroke="currentColor" stroke-width="1.35" />
      <ellipse cx="10" cy="10" rx="7.2" ry="3.4" transform="rotate(-35 10 10)" stroke="currentColor" stroke-width="1.35" />
      <circle cx="10" cy="10" r="2.2" fill="currentColor" />
    </svg>`,
  },
];

const SLIDERS: readonly SliderConfig[] = [
  { id: 'fire', label: 'Fire', latin: 'Ignis' },
  { id: 'water', label: 'Water', latin: 'Aqua' },
  { id: 'earth', label: 'Earth', latin: 'Terra' },
  { id: 'air', label: 'Air', latin: 'Ventus' },
];

const QUALITY_OPTIONS: readonly QualityOption[] = [
  { id: 'balanced', label: 'Balanced' },
  { id: 'high', label: 'High' },
  { id: 'ultra', label: 'Ultra' },
];

const ICON_SURGE = `<svg class="hud-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
  <path d="M10 2.2L12.1 7.9L17.8 10L12.1 12.1L10 17.8L7.9 12.1L2.2 10L7.9 7.9L10 2.2Z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round" />
  <circle cx="10" cy="10" r="1.8" fill="currentColor" />
</svg>`;

const ICON_TOUR = `<svg class="hud-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
  <circle cx="10" cy="10" r="6.6" stroke="currentColor" stroke-width="1.4" stroke-dasharray="3 2.5" />
  <path d="M13.8 4.4L16.3 5.2L15.4 7.7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />
  <circle cx="10" cy="10" r="2" fill="currentColor" />
</svg>`;

const ICON_AUDIO = `<svg class="hud-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
  <path d="M3.2 7.8H6.4L10.3 4.4V15.6L6.4 12.2H3.2V7.8Z" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round" />
  <g class="hud-audio-on">
    <path d="M13.2 7.2C14.3 8.1 14.3 11.9 13.2 12.8" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" />
    <path d="M15.4 5.2C17.4 7.1 17.4 12.9 15.4 14.8" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" />
  </g>
  <g class="hud-audio-off">
    <path d="M13.2 7.6L17.2 12.4M17.2 7.6L13.2 12.4" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" />
  </g>
</svg>`;

const ICON_CONTROLS = `<svg class="hud-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
  <path d="M3.2 5.4H16.8M3.2 10H16.8M3.2 14.6H16.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
  <circle cx="7.4" cy="5.4" r="1.9" fill="#070a13" stroke="currentColor" stroke-width="1.4" />
  <circle cx="13" cy="10" r="1.9" fill="#070a13" stroke="currentColor" stroke-width="1.4" />
  <circle cx="8.6" cy="14.6" r="1.9" fill="#070a13" stroke="currentColor" stroke-width="1.4" />
</svg>`;

const ICON_CLOSE = `<svg class="hud-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
  <path d="M5.5 5.5L14.5 14.5M14.5 5.5L5.5 14.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
</svg>`;

const ICON_PAUSE_TOGGLE = `<svg class="hud-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
  <g class="hud-pause-icon-pause">
    <rect x="5.4" y="4.2" width="3.2" height="11.6" rx="1" fill="currentColor" />
    <rect x="11.4" y="4.2" width="3.2" height="11.6" rx="1" fill="currentColor" />
  </g>
  <g class="hud-pause-icon-play">
    <path d="M6.4 4.4L15.6 10L6.4 15.6V4.4Z" fill="currentColor" />
  </g>
</svg>`;

const ICON_SIGIL = `<svg class="hud-loading-sigil" viewBox="0 0 56 56" fill="none" aria-hidden="true" focusable="false">
  <circle cx="28" cy="28" r="23" stroke="rgba(226, 232, 240, 0.16)" stroke-width="1.2" />
  <circle cx="28" cy="28" r="15.5" stroke="rgba(216, 180, 254, 0.36)" stroke-width="1.2" stroke-dasharray="4 4" />
  <circle cx="28" cy="5" r="3" fill="#ff6a1a" />
  <circle cx="51" cy="28" r="3" fill="#00d4ff" />
  <circle cx="28" cy="51" r="3" fill="#34d399" />
  <circle cx="5" cy="28" r="3" fill="#a5e3ff" />
  <path d="M28 19L30.5 25.5L37 28L30.5 30.5L28 37L25.5 30.5L19 28L25.5 25.5L28 19Z" fill="#d8b4fe" />
</svg>`;

const ICON_ERROR = `<svg class="hud-error-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
  <path d="M10 2.8L17.8 16.4H2.2L10 2.8Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
  <path d="M10 7.6V11.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
  <circle cx="10" cy="14.2" r="0.9" fill="currentColor" />
</svg>`;

function hasNativePopover(): boolean {
  return Object.hasOwn(HTMLElement.prototype, 'popover');
}

function hasNativeInvokerCommands(): boolean {
  return 'commandForElement' in HTMLButtonElement.prototype;
}

function hasNativeFocusGroup(): boolean {
  return 'focusGroup' in HTMLElement.prototype;
}

function supportsAnchorPositioning(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('position-area', 'block-end') &&
    CSS.supports('anchor-name', '--hud-a')
  );
}

function supportsInterestInvokers(): boolean {
  return (
    'interestForElement' in HTMLButtonElement.prototype &&
    supportsAnchorPositioning()
  );
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.isContentEditable ||
    target.matches('input, textarea, select')
  );
}

function isInteractiveActivationTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    isEditableTarget(target) ||
    Boolean(target.closest('button, a[href], summary, [role="button"]'))
  );
}

function formatIntensityPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function installRovingTabindexFallback(
  toolbar: HTMLElement,
  signal: AbortSignal,
): void {
  // Follow toolbar guide: NEVER install roving tabindex if native focusgroup exists.
  if (hasNativeFocusGroup()) {
    return;
  }

  const items = Array.from(
    toolbar.querySelectorAll<HTMLButtonElement>('button'),
  );
  if (items.length === 0) {
    return;
  }

  items.forEach((btn, idx) => {
    btn.tabIndex = idx === 0 ? 0 : -1;
  });

  toolbar.addEventListener(
    'focusin',
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLButtonElement) || !items.includes(target)) {
        return;
      }
      for (const item of items) {
        item.tabIndex = item === target ? 0 : -1;
      }
    },
    { signal },
  );

  toolbar.addEventListener(
    'keydown',
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLButtonElement)) {
        return;
      }
      const currentIndex = items.indexOf(target);
      if (currentIndex === -1) {
        return;
      }

      const vertical = toolbar.getAttribute('aria-orientation') === 'vertical';
      const rtl = getComputedStyle(toolbar).direction === 'rtl';

      let nextIndex: number | null = null;
      if (event.key === 'Home') {
        nextIndex = 0;
      } else if (event.key === 'End') {
        nextIndex = items.length - 1;
      } else if (vertical) {
        if (event.key === 'ArrowDown') {
          nextIndex = (currentIndex + 1) % items.length;
        } else if (event.key === 'ArrowUp') {
          nextIndex = (currentIndex - 1 + items.length) % items.length;
        }
      } else {
        const rightDelta = rtl ? -1 : 1;
        if (event.key === 'ArrowRight') {
          nextIndex = (currentIndex + rightDelta + items.length) % items.length;
        } else if (event.key === 'ArrowLeft') {
          nextIndex = (currentIndex - rightDelta + items.length) % items.length;
        }
      }

      if (nextIndex === null) {
        return;
      }

      event.preventDefault();
      for (const item of items) {
        item.tabIndex = item === items[nextIndex] ? 0 : -1;
      }
      items[nextIndex].focus();
    },
    { signal },
  );
}

export function createHud(
  container: HTMLElement,
  callbacks: HudCallbacks,
): HudController {
  const abortController = new AbortController();
  const { signal } = abortController;

  const nativePopover = hasNativePopover();
  const nativeInvokers = hasNativeInvokerCommands();
  const anchorSupported = supportsAnchorPositioning();

  // Internal UI state synced via controller methods
  let activePreset: CameraPresetId = 'overview';
  let tourActive = false;
  let surgeActive = false;
  let audioPending = false;
  let paused = false;
  let quality: QualityTier = 'high';
  let hudVisible = true;
  let loadingHidden = false;
  let lastFps = -1;
  let returnFocusOnPopoverClose = false;
  let disposed = false;

  let loadingTimer: number | null = null;
  let announceTimer: number | null = null;
  const createdHints: HTMLElement[] = [];

  // -------------------------------------------------------------------------
  // Root Shell
  // -------------------------------------------------------------------------
  const shell = document.createElement('div');
  shell.className = 'hud-shell';
  shell.dataset.activePreset = activePreset;
  shell.dataset.surge = 'false';

  // Centralized polite live region kept OUTSIDE inert HUD chrome
  const statusRegion = document.createElement('p');
  statusRegion.className = 'hud-visually-hidden';
  statusRegion.setAttribute('role', 'status');
  statusRegion.setAttribute('aria-live', 'polite');
  statusRegion.setAttribute('aria-atomic', 'true');
  shell.appendChild(statusRegion);

  function announce(message: string): void {
    if (disposed) {
      return;
    }
    if (announceTimer !== null) {
      window.clearTimeout(announceTimer);
    }
    statusRegion.textContent = '';
    announceTimer = window.setTimeout(() => {
      announceTimer = null;
      if (!disposed) {
        statusRegion.textContent = message;
      }
    }, 30);
  }

  // Interactive HUD chrome container (faded & marked inert when hidden)
  const chrome = document.createElement('div');
  chrome.className = 'hud-chrome';
  shell.appendChild(chrome);

  // -------------------------------------------------------------------------
  // Top Bar: Brand Badge (<header>) + Compact Action Toolbar + FPS Chip
  // -------------------------------------------------------------------------
  const topbar = document.createElement('header');
  topbar.className = 'hud-topbar';
  chrome.appendChild(topbar);

  // Top-Left Minimal Museum Title Badge
  const brand = document.createElement('div');
  brand.className = 'hud-brand';

  const brandHeading = document.createElement('div');
  brandHeading.className = 'hud-brand-heading';

  const titleEl = document.createElement('h1');
  titleEl.className = 'hud-title';
  titleEl.textContent = 'AETHERIUM';

  const taglineEl = document.createElement('p');
  taglineEl.className = 'hud-tagline';
  taglineEl.textContent = 'Four Primordial Elements';

  brandHeading.append(titleEl, taglineEl);

  const domainEl = document.createElement('p');
  domainEl.className = 'hud-domain';

  const domainDot = document.createElement('span');
  domainDot.className = 'hud-domain-dot';
  domainDot.setAttribute('aria-hidden', 'true');

  const domainText = document.createElement('span');
  domainText.className = 'hud-domain-text';

  const domainNameEl = document.createElement('span');
  domainNameEl.className = 'hud-domain-name';

  const domainSepEl = document.createElement('span');
  domainSepEl.className = 'hud-domain-sep';
  domainSepEl.setAttribute('aria-hidden', 'true');
  domainSepEl.textContent = '·';

  const domainSubEl = document.createElement('span');
  domainSubEl.className = 'hud-domain-sub';

  domainText.append(domainNameEl, domainSepEl, domainSubEl);
  domainEl.append(domainDot, domainText);
  brand.append(brandHeading, domainEl);
  topbar.appendChild(brand);

  // Top-Right Action Cluster
  const actionsCluster = document.createElement('div');
  actionsCluster.className = 'hud-actions-cluster';
  topbar.appendChild(actionsCluster);

  const actionToolbar = document.createElement('div');
  actionToolbar.className = 'hud-pill-surface';
  actionToolbar.setAttribute('role', 'toolbar');
  actionToolbar.setAttribute('focusgroup', 'toolbar wrap');
  actionToolbar.setAttribute('aria-label', 'Scene actions');
  actionToolbar.setAttribute('aria-controls', 'app');

  // Group 1: Experience Modes (Surge + Tour)
  const modesGroup = document.createElement('div');
  modesGroup.className = 'hud-toolbar-group';
  modesGroup.setAttribute('role', 'group');
  modesGroup.setAttribute('aria-label', 'Experience modes');

  const surgeBtn = document.createElement('button');
  surgeBtn.type = 'button';
  surgeBtn.className = 'hud-btn hud-btn--surge';
  surgeBtn.setAttribute('aria-pressed', 'false');
  surgeBtn.setAttribute('aria-keyshortcuts', 's');
  surgeBtn.innerHTML = `${ICON_SURGE}<span>Elemental Surge</span>`;

  const tourBtn = document.createElement('button');
  tourBtn.type = 'button';
  tourBtn.className = 'hud-btn hud-btn--tour';
  tourBtn.setAttribute('aria-pressed', 'false');
  tourBtn.setAttribute('aria-keyshortcuts', 't');
  tourBtn.innerHTML = `${ICON_TOUR}<span>Tour</span>`;

  modesGroup.append(surgeBtn, tourBtn);

  const actionSep = document.createElement('span');
  actionSep.className = 'hud-sep';
  actionSep.setAttribute('role', 'separator');
  actionSep.setAttribute('aria-orientation', 'vertical');

  // Group 2: Audio & Controls Popover Trigger
  const utilityGroup = document.createElement('div');
  utilityGroup.className = 'hud-toolbar-group';
  utilityGroup.setAttribute('role', 'group');
  utilityGroup.setAttribute('aria-label', 'Audio and settings');

  const audioBtn = document.createElement('button');
  audioBtn.type = 'button';
  audioBtn.className = 'hud-btn hud-btn--icon hud-btn--audio';
  audioBtn.setAttribute('aria-label', 'Ambient audio');
  audioBtn.setAttribute('title', 'Ambient audio');
  audioBtn.setAttribute('aria-pressed', 'false');
  audioBtn.innerHTML = ICON_AUDIO;

  // Controls trigger: strictly uses popovertarget (NEVER combined with commandfor)
  const controlsBtn = document.createElement('button');
  controlsBtn.type = 'button';
  controlsBtn.id = 'hud-controls-trigger';
  controlsBtn.className = 'hud-btn hud-btn--controls';
  controlsBtn.setAttribute('popovertarget', POPOVER_ID);
  controlsBtn.setAttribute('aria-expanded', 'false');
  controlsBtn.setAttribute('aria-controls', POPOVER_ID);
  controlsBtn.innerHTML = `${ICON_CONTROLS}<span>Controls</span>`;

  utilityGroup.append(audioBtn, controlsBtn);
  actionToolbar.append(modesGroup, actionSep, utilityGroup);

  // Compact FPS Chip (outside role="toolbar" so toolbar stays purely interactive)
  const fpsChip = document.createElement('div');
  fpsChip.className = 'hud-fps-chip';
  fpsChip.setAttribute('title', 'Frames per second');
  fpsChip.dataset.fpsTier = 'good';

  const fpsDot = document.createElement('span');
  fpsDot.className = 'hud-fps-dot';
  fpsDot.setAttribute('aria-hidden', 'true');

  const fpsNum = document.createElement('span');
  fpsNum.className = 'hud-fps-num';
  fpsNum.textContent = '60';

  const fpsUnit = document.createElement('span');
  fpsUnit.className = 'hud-fps-unit';
  fpsUnit.textContent = 'FPS';

  fpsChip.append(fpsDot, fpsNum, fpsUnit);
  actionsCluster.append(actionToolbar, fpsChip);

  // -------------------------------------------------------------------------
  // Native Floating Controls Popover (#elements-controls-popover)
  // -------------------------------------------------------------------------
  const controlsPopover = document.createElement('div');
  controlsPopover.id = POPOVER_ID;
  controlsPopover.className = 'hud-popover';
  // Mandatory caveat: use setAttribute('popover', ...) rather than IDL property
  controlsPopover.setAttribute('popover', 'auto');
  controlsPopover.setAttribute('role', 'dialog');
  controlsPopover.setAttribute('aria-labelledby', 'hud-controls-title');

  const popHeader = document.createElement('div');
  popHeader.className = 'hud-pop-header';

  const popTitle = document.createElement('h2');
  popTitle.id = 'hud-controls-title';
  popTitle.className = 'hud-pop-title';
  popTitle.textContent = 'Sanctum Controls';

  const popCloseBtn = document.createElement('button');
  popCloseBtn.type = 'button';
  popCloseBtn.className = 'hud-pop-close';
  popCloseBtn.setAttribute('aria-label', 'Close controls');
  popCloseBtn.setAttribute('title', 'Close controls');
  if (nativeInvokers) {
    // Declarative Invoker Command on internal close button (never combined with popovertarget)
    popCloseBtn.setAttribute('commandfor', POPOVER_ID);
    popCloseBtn.setAttribute('command', 'hide-popover');
  } else {
    popCloseBtn.setAttribute('popovertarget', POPOVER_ID);
    popCloseBtn.setAttribute('popovertargetaction', 'hide');
  }
  popCloseBtn.innerHTML = ICON_CLOSE;

  popHeader.append(popTitle, popCloseBtn);
  controlsPopover.appendChild(popHeader);

  // Section 1: 4 Individual Elemental Intensity Sliders
  const intensitySection = document.createElement('section');
  intensitySection.className = 'hud-pop-section';

  const intensityHeading = document.createElement('h3');
  intensityHeading.className = 'hud-pop-section-title';
  intensityHeading.textContent = 'Elemental Intensity';

  const slidersList = document.createElement('div');
  slidersList.className = 'hud-sliders-list';

  for (const cfg of SLIDERS) {
    const initialVal = DEFAULT_ELEMENT_INTENSITIES[cfg.id];
    const inputId = `hud-intensity-${cfg.id}`;

    const row = document.createElement('div');
    row.className = 'hud-slider-row';
    row.dataset.element = cfg.id;

    const label = document.createElement('label');
    label.className = 'hud-slider-label';
    label.setAttribute('for', inputId);

    const dot = document.createElement('span');
    dot.className = 'hud-slider-dot';
    dot.setAttribute('aria-hidden', 'true');

    const nameText = document.createTextNode(cfg.label);

    const latin = document.createElement('span');
    latin.className = 'hud-slider-latin';
    latin.setAttribute('aria-hidden', 'true');
    latin.textContent = cfg.latin;

    label.append(dot, nameText, latin);

    const output = document.createElement('output');
    output.className = 'hud-slider-value';
    output.setAttribute('for', inputId);
    output.textContent = formatIntensityPercent(initialVal);

    const slider = document.createElement('input');
    slider.id = inputId;
    slider.className = 'hud-slider';
    slider.type = 'range';
    slider.min = String(INTENSITY_MIN);
    slider.max = String(INTENSITY_MAX);
    slider.step = String(INTENSITY_STEP);
    slider.value = String(initialVal);
    slider.setAttribute('aria-valuetext', formatIntensityPercent(initialVal));

    slider.addEventListener(
      'input',
      () => {
        const parsed = Number.parseFloat(slider.value);
        if (!Number.isFinite(parsed)) {
          return;
        }
        const formatted = formatIntensityPercent(parsed);
        output.textContent = formatted;
        slider.setAttribute('aria-valuetext', formatted);
        callbacks.onIntensityChange(cfg.id, parsed);
      },
      { signal },
    );

    row.append(label, output, slider);
    slidersList.appendChild(row);
  }

  intensitySection.append(intensityHeading, slidersList);
  controlsPopover.appendChild(intensitySection);

  // Section 2: Render Quality Segmented Control
  const qualitySection = document.createElement('section');
  qualitySection.className = 'hud-pop-section';

  const qualityHeading = document.createElement('h3');
  qualityHeading.id = 'hud-quality-heading';
  qualityHeading.className = 'hud-pop-section-title';
  qualityHeading.textContent = 'Render Quality';

  const qualityGroup = document.createElement('div');
  qualityGroup.className = 'hud-segmented';
  qualityGroup.setAttribute('role', 'group');
  qualityGroup.setAttribute('aria-labelledby', 'hud-quality-heading');

  const qualityButtons = new Map<QualityTier, HTMLButtonElement>();
  for (const option of QUALITY_OPTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hud-seg-btn';
    btn.dataset.quality = option.id;
    btn.setAttribute('aria-pressed', String(option.id === quality));
    btn.textContent = option.label;
    btn.addEventListener(
      'click',
      () => {
        if (quality === option.id) {
          return;
        }
        quality = option.id;
        qualityButtons.forEach((buttonEl, tier) => {
          buttonEl.setAttribute('aria-pressed', String(tier === quality));
        });
        callbacks.onQualityChange(quality);
        announce(`Render quality set to ${option.label}`);
      },
      { signal },
    );
    qualityButtons.set(option.id, btn);
    qualityGroup.appendChild(btn);
  }

  qualitySection.append(qualityHeading, qualityGroup);
  controlsPopover.appendChild(qualitySection);

  // Section 3: Simulation Playback (Pause/Play Toggle)
  const playbackSection = document.createElement('section');
  playbackSection.className = 'hud-pop-section';

  const playbackHeading = document.createElement('h3');
  playbackHeading.className = 'hud-pop-section-title';
  playbackHeading.textContent = 'Simulation';

  const pauseBtn = document.createElement('button');
  pauseBtn.type = 'button';
  pauseBtn.className = 'hud-pause-btn';
  pauseBtn.setAttribute('aria-pressed', 'false');
  pauseBtn.setAttribute('aria-keyshortcuts', 'Space');

  const pauseLead = document.createElement('span');
  pauseLead.className = 'hud-pause-lead';
  pauseLead.innerHTML = `${ICON_PAUSE_TOGGLE}<span>Pause simulation</span>`;

  const pauseChip = document.createElement('span');
  pauseChip.className = 'hud-pause-state-chip';
  pauseChip.setAttribute('aria-hidden', 'true');
  pauseChip.textContent = 'Running';

  pauseBtn.append(pauseLead, pauseChip);
  playbackSection.append(playbackHeading, pauseBtn);
  controlsPopover.appendChild(playbackSection);

  // Section 4: Keyboard Shortcuts Reference
  const shortcutsSection = document.createElement('section');
  shortcutsSection.className = 'hud-pop-section';

  const shortcutsHeading = document.createElement('h3');
  shortcutsHeading.className = 'hud-pop-section-title';
  shortcutsHeading.textContent = 'Keyboard Shortcuts';

  const shortcutsList = document.createElement('dl');
  shortcutsList.className = 'hud-shortcuts';
  const shortcutsData: ReadonlyArray<readonly [string, string]> = [
    ['1–6', 'Views'],
    ['S', 'Surge'],
    ['T', 'Tour'],
    ['Space', 'Pause'],
    ['H', 'Hide UI'],
  ];

  for (const [keyText, descText] of shortcutsData) {
    const item = document.createElement('div');
    item.className = 'hud-shortcut-item';

    const dt = document.createElement('dt');
    const kbd = document.createElement('kbd');
    kbd.textContent = keyText;
    dt.appendChild(kbd);

    const dd = document.createElement('dd');
    dd.textContent = descText;

    item.append(dt, dd);
    shortcutsList.appendChild(item);
  }

  shortcutsSection.append(shortcutsHeading, shortcutsList);
  controlsPopover.appendChild(shortcutsSection);

  chrome.appendChild(controlsPopover);

  // -------------------------------------------------------------------------
  // Bottom-Center Floating Elemental Dock (role="toolbar")
  // -------------------------------------------------------------------------
  const dockWrap = document.createElement('div');
  dockWrap.className = 'hud-dock-wrap';

  const dockToolbar = document.createElement('div');
  dockToolbar.className = 'hud-pill-surface hud-dock';
  dockToolbar.setAttribute('role', 'toolbar');
  dockToolbar.setAttribute('focusgroup', 'toolbar wrap');
  dockToolbar.setAttribute('aria-label', 'Elemental viewpoints');
  dockToolbar.setAttribute('aria-controls', 'app');

  const overviewGroup = document.createElement('div');
  overviewGroup.className = 'hud-toolbar-group';
  overviewGroup.setAttribute('role', 'group');
  overviewGroup.setAttribute('aria-label', 'Overview');

  const elementsGroup = document.createElement('div');
  elementsGroup.className = 'hud-toolbar-group';
  elementsGroup.setAttribute('role', 'group');
  elementsGroup.setAttribute('aria-label', 'Four elements');

  const nexusGroup = document.createElement('div');
  nexusGroup.className = 'hud-toolbar-group';
  nexusGroup.setAttribute('role', 'group');
  nexusGroup.setAttribute('aria-label', 'Harmonic nexus');

  const dockButtons = new Map<CameraPresetId, HTMLButtonElement>();

  for (const item of DOCK_ITEMS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hud-btn hud-dock-btn';
    btn.dataset.preset = item.id;
    btn.setAttribute('aria-pressed', String(item.id === activePreset));
    btn.setAttribute('aria-keyshortcuts', item.key);
    btn.innerHTML = `${item.svg}<span class="hud-dock-label">${item.label}</span><kbd class="hud-kbd-chip" aria-hidden="true">${item.key}</kbd>`;

    btn.addEventListener(
      'click',
      () => {
        applyActivePreset(item.id);
        callbacks.onSelectPreset(item.id);
        announce(`${CAMERA_PRESETS[item.id].label} view`);
      },
      { signal },
    );

    dockButtons.set(item.id, btn);
    if (item.group === 'overview') {
      overviewGroup.appendChild(btn);
    } else if (item.group === 'elements') {
      elementsGroup.appendChild(btn);
    } else {
      nexusGroup.appendChild(btn);
    }
  }

  const dockSep1 = document.createElement('span');
  dockSep1.className = 'hud-sep';
  dockSep1.setAttribute('role', 'separator');
  dockSep1.setAttribute('aria-orientation', 'vertical');

  const dockSep2 = document.createElement('span');
  dockSep2.className = 'hud-sep';
  dockSep2.setAttribute('role', 'separator');
  dockSep2.setAttribute('aria-orientation', 'vertical');

  dockToolbar.append(
    overviewGroup,
    dockSep1,
    elementsGroup,
    dockSep2,
    nexusGroup,
  );
  dockWrap.appendChild(dockToolbar);
  chrome.appendChild(dockWrap);

  // -------------------------------------------------------------------------
  // Graceful Loading Curtain (role="progressbar", no noisy live region)
  // -------------------------------------------------------------------------
  const loadingEl = document.createElement('div');
  loadingEl.className = 'hud-loading';

  const loadingCard = document.createElement('div');
  loadingCard.className = 'hud-loading-card';
  loadingCard.innerHTML = ICON_SIGIL;

  const loadingTitle = document.createElement('p');
  loadingTitle.className = 'hud-loading-title';
  loadingTitle.textContent = 'AETHERIUM';

  const loadingSub = document.createElement('p');
  loadingSub.className = 'hud-loading-subtitle';
  loadingSub.textContent = 'Awakening the Elemental Sanctum';

  const loadingTrack = document.createElement('div');
  loadingTrack.className = 'hud-loading-track';
  loadingTrack.setAttribute('role', 'progressbar');
  loadingTrack.setAttribute('aria-label', 'Loading Elemental Sanctum');

  const loadingFill = document.createElement('div');
  loadingFill.className = 'hud-loading-fill';
  loadingTrack.appendChild(loadingFill);

  loadingCard.append(loadingTitle, loadingSub, loadingTrack);
  loadingEl.appendChild(loadingCard);
  shell.appendChild(loadingEl);

  // -------------------------------------------------------------------------
  // WebGL Error Banner (role="alert", hidden until showError() called)
  // -------------------------------------------------------------------------
  const errorEl = document.createElement('div');
  errorEl.className = 'hud-error';
  errorEl.setAttribute('role', 'alert');
  errorEl.hidden = true;

  const errorCard = document.createElement('div');
  errorCard.className = 'hud-error-card';

  const errorHead = document.createElement('div');
  errorHead.className = 'hud-error-head';
  errorHead.innerHTML = ICON_ERROR;

  const errorTitle = document.createElement('h2');
  errorTitle.className = 'hud-error-title';
  errorTitle.textContent = 'WebGL Rendering Unavailable';
  errorHead.appendChild(errorTitle);

  const errorMessage = document.createElement('p');
  errorMessage.className = 'hud-error-message';

  const errorHint = document.createElement('p');
  errorHint.className = 'hud-error-hint';
  errorHint.textContent =
    'Ensure hardware acceleration is enabled in your browser settings, or open Aetherium in a WebGL2-capable browser.';

  errorCard.append(errorHead, errorMessage, errorHint);
  errorEl.appendChild(errorCard);
  shell.appendChild(errorEl);

  // Mount into container
  container.appendChild(shell);

  // -------------------------------------------------------------------------
  // State Helpers
  // -------------------------------------------------------------------------
  function applyActivePreset(id: CameraPresetId): void {
    activePreset = id;
    shell.dataset.activePreset = id;

    dockButtons.forEach((btn, presetId) => {
      btn.setAttribute('aria-pressed', String(presetId === id));
    });

    const preset = CAMERA_PRESETS[id];
    domainNameEl.textContent = preset.label;
    domainSubEl.textContent = preset.subtitle;
  }

  function applyTourState(on: boolean): void {
    tourActive = on;
    tourBtn.setAttribute('aria-pressed', String(on));
  }

  function applySurgeState(on: boolean): void {
    surgeActive = on;
    surgeBtn.setAttribute('aria-pressed', String(on));
    shell.dataset.surge = String(on);
  }

  function applyAudioState(on: boolean): void {
    audioBtn.setAttribute('aria-pressed', String(on));
  }

  function applyPauseState(nextPaused: boolean): void {
    paused = nextPaused;
    pauseBtn.setAttribute('aria-pressed', String(paused));
    pauseChip.textContent = paused ? 'Paused' : 'Running';
  }

  function isPopoverOpen(): boolean {
    if (nativePopover) {
      return controlsPopover.matches(':popover-open');
    }
    return controlsPopover.classList.contains(':popover-open');
  }

  function positionPopoverFallback(): void {
    if (anchorSupported || !isPopoverOpen()) {
      return;
    }
    const triggerRect = controlsBtn.getBoundingClientRect();
    const popRect = controlsPopover.getBoundingClientRect();
    const margin = 12;
    const gap = 10;

    const fitsBelow = triggerRect.bottom + gap + popRect.height <= window.innerHeight - margin;
    const top = fitsBelow
      ? triggerRect.bottom + gap
      : Math.max(margin, triggerRect.top - gap - popRect.height);
    const left = Math.max(
      margin,
      Math.min(
        triggerRect.right - popRect.width,
        window.innerWidth - popRect.width - margin,
      ),
    );

    controlsPopover.style.top = `${Math.round(top)}px`;
    controlsPopover.style.left = `${Math.round(left)}px`;
  }

  function closeControlsPopover(restoreFocus = false): void {
    if (!isPopoverOpen()) {
      return;
    }
    returnFocusOnPopoverClose = restoreFocus;
    if (nativePopover) {
      const pop = controlsPopover as HTMLElement & { hidePopover?: () => void };
      pop.hidePopover?.();
    } else {
      controlsPopover.classList.remove(':popover-open');
      controlsBtn.setAttribute('aria-expanded', 'false');
      if (restoreFocus) {
        controlsBtn.focus();
      }
      returnFocusOnPopoverClose = false;
    }
  }

  // Initialize displayed preset metadata
  applyActivePreset(activePreset);

  // -------------------------------------------------------------------------
  // Wire Action Button Handlers
  // -------------------------------------------------------------------------
  surgeBtn.addEventListener(
    'click',
    () => {
      const next = !surgeActive;
      applySurgeState(next);
      callbacks.onToggleSurge(next);
      announce(next ? 'Elemental surge activated' : 'Elemental surge deactivated');
    },
    { signal },
  );

  tourBtn.addEventListener(
    'click',
    () => {
      const next = !tourActive;
      applyTourState(next);
      callbacks.onToggleTour(next);
      announce(next ? 'Guided tour started' : 'Guided tour stopped');
    },
    { signal },
  );

  audioBtn.addEventListener(
    'click',
    () => {
      if (audioPending) {
        return;
      }
      audioPending = true;
      void callbacks
        .onToggleAudio()
        .then((enabled) => {
          if (disposed) {
            return;
          }
          applyAudioState(enabled);
          announce(enabled ? 'Ambient audio enabled' : 'Ambient audio muted');
        })
        .catch(() => {
          if (!disposed) {
            applyAudioState(false);
            announce('Ambient audio unavailable');
          }
        })
        .finally(() => {
          audioPending = false;
        });
    },
    { signal },
  );

  pauseBtn.addEventListener(
    'click',
    () => {
      const next = !paused;
      applyPauseState(next);
      callbacks.onTogglePause(next);
      announce(next ? 'Simulation paused' : 'Simulation resumed');
    },
    { signal },
  );

  // -------------------------------------------------------------------------
  // Popover Synchronization, Focus Restoration & Fallbacks
  // -------------------------------------------------------------------------
  popCloseBtn.addEventListener(
    'click',
    () => {
      // Hiding a popover from an internal button drops focus; restore to trigger.
      returnFocusOnPopoverClose = true;
      if (!nativePopover) {
        closeControlsPopover(true);
      }
    },
    { signal },
  );

  if (nativePopover) {
    controlsPopover.addEventListener(
      'toggle',
      (event) => {
        const toggleEvent = event as Event & { newState?: string };
        const open =
          toggleEvent.newState !== undefined
            ? toggleEvent.newState === 'open'
            : controlsPopover.matches(':popover-open');
        controlsBtn.setAttribute('aria-expanded', String(open));
        if (open) {
          positionPopoverFallback();
        } else if (returnFocusOnPopoverClose) {
          returnFocusOnPopoverClose = false;
          if (hudVisible) {
            controlsBtn.focus();
          }
        }
      },
      { signal },
    );
  } else {
    // Graceful fallback when native Popover API is unavailable
    controlsBtn.addEventListener(
      'click',
      () => {
        const nextOpen = !controlsPopover.classList.contains(':popover-open');
        controlsPopover.classList.toggle(':popover-open', nextOpen);
        controlsBtn.setAttribute('aria-expanded', String(nextOpen));
        if (nextOpen) {
          positionPopoverFallback();
        }
      },
      { signal },
    );

    document.addEventListener(
      'pointerdown',
      (event) => {
        if (!isPopoverOpen()) {
          return;
        }
        const target = event.target as Node | null;
        if (
          target &&
          !controlsPopover.contains(target) &&
          !controlsBtn.contains(target)
        ) {
          closeControlsPopover(false);
        }
      },
      { signal },
    );

    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape' && isPopoverOpen()) {
          closeControlsPopover(true);
        }
      },
      { signal },
    );
  }

  window.addEventListener(
    'resize',
    () => {
      if (isPopoverOpen()) {
        positionPopoverFallback();
      }
    },
    { passive: true, signal },
  );

  // -------------------------------------------------------------------------
  // Toolbar Keyboard Navigation Fallback (only if native focusgroup missing)
  // -------------------------------------------------------------------------
  installRovingTabindexFallback(actionToolbar, signal);
  installRovingTabindexFallback(dockToolbar, signal);

  // -------------------------------------------------------------------------
  // Progressive Interest-Invoker Hint Upgrade for Icon-Only Toolbar Buttons
  // -------------------------------------------------------------------------
  if (supportsInterestInvokers()) {
    const iconBtns = shell.querySelectorAll<HTMLButtonElement>(
      '[role="toolbar"] button[title]',
    );
    iconBtns.forEach((btn, index) => {
      const text = btn.getAttribute('title');
      if (!text) {
        return;
      }
      const tip = document.createElement('div');
      tip.id = `hud-tip-${index}`;
      tip.className = 'hud-hint-popover';
      tip.textContent = text;
      tip.setAttribute('popover', 'hint');
      btn.setAttribute('interestfor', tip.id);
      btn.removeAttribute('title');
      // Hint text repeats aria-label, so no aria-describedby is added (toolbar guide)
      document.body.appendChild(tip);
      createdHints.push(tip);
    });
  }

  // -------------------------------------------------------------------------
  // Global Keyboard Shortcuts (1–6, S, T, H, Space)
  // -------------------------------------------------------------------------
  window.addEventListener(
    'keydown',
    (event) => {
      if (
        disposed ||
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        !errorEl.hidden
      ) {
        return;
      }

      if (isEditableTarget(event.target)) {
        return;
      }

      if (event.code === 'Space' || event.key === ' ') {
        if (isInteractiveActivationTarget(event.target)) {
          return;
        }
        event.preventDefault();
        const nextPaused = !paused;
        applyPauseState(nextPaused);
        callbacks.onTogglePause(nextPaused);
        announce(nextPaused ? 'Simulation paused' : 'Simulation resumed');
        return;
      }

      const presetFromKey = PRESET_KEY_MAP[event.key];
      if (presetFromKey) {
        applyActivePreset(presetFromKey);
        callbacks.onSelectPreset(presetFromKey);
        announce(`${CAMERA_PRESETS[presetFromKey].label} view`);
        return;
      }

      const lower = event.key.toLowerCase();
      if (lower === 's') {
        const nextSurge = !surgeActive;
        applySurgeState(nextSurge);
        callbacks.onToggleSurge(nextSurge);
        announce(
          nextSurge ? 'Elemental surge activated' : 'Elemental surge deactivated',
        );
      } else if (lower === 't') {
        const nextTour = !tourActive;
        applyTourState(nextTour);
        callbacks.onToggleTour(nextTour);
        announce(nextTour ? 'Guided tour started' : 'Guided tour stopped');
      } else if (lower === 'h') {
        setHudVisible(!hudVisible);
      }
    },
    { signal },
  );

  // -------------------------------------------------------------------------
  // Public HudController Methods
  // -------------------------------------------------------------------------
  function hideLoading(): void {
    if (disposed || loadingHidden) {
      return;
    }
    loadingHidden = true;
    loadingEl.classList.add('hud-loading--hidden');

    if (prefersReducedMotion()) {
      loadingEl.hidden = true;
      return;
    }

    const finalizeHide = (): void => {
      if (loadingTimer !== null) {
        window.clearTimeout(loadingTimer);
        loadingTimer = null;
      }
      loadingEl.hidden = true;
    };

    loadingEl.addEventListener('transitionend', finalizeHide, {
      once: true,
      signal,
    });
    loadingTimer = window.setTimeout(finalizeHide, 440);
  }

  function showError(msg: string): void {
    if (disposed) {
      return;
    }
    hideLoading();
    closeControlsPopover(false);
    errorMessage.textContent = msg;
    errorEl.hidden = false;
  }

  function setHudVisible(visible: boolean): void {
    if (disposed) {
      return;
    }
    hudVisible = visible;
    if (!visible) {
      closeControlsPopover(false);
      chrome.classList.add('hud-chrome--hidden');
      chrome.setAttribute('inert', '');
      announce('Interface hidden. Press H to show.');
    } else {
      chrome.removeAttribute('inert');
      chrome.classList.remove('hud-chrome--hidden');
      announce('Interface visible.');
    }
  }

  function setFps(fps: number): void {
    if (disposed || !Number.isFinite(fps)) {
      return;
    }
    const rounded = Math.max(0, Math.round(fps));
    if (rounded === lastFps) {
      return;
    }
    lastFps = rounded;
    fpsNum.textContent = String(rounded);
    fpsChip.dataset.fpsTier =
      rounded >= 50 ? 'good' : rounded >= 30 ? 'mid' : 'low';
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    abortController.abort();

    if (loadingTimer !== null) {
      window.clearTimeout(loadingTimer);
      loadingTimer = null;
    }
    if (announceTimer !== null) {
      window.clearTimeout(announceTimer);
      announceTimer = null;
    }

    for (const hint of createdHints) {
      hint.remove();
    }
    createdHints.length = 0;

    shell.remove();
  }

  return {
    setActivePreset: applyActivePreset,
    setTourActive: applyTourState,
    setSurgeActive: applySurgeState,
    setAudioEnabled: applyAudioState,
    setFps,
    hideLoading,
    showError,
    setHudVisible,
    dispose,
  };
}
