export const elements = [
  { name: 'Fire', latin: 'Ignis', color: '#ff9360', process: 'Combustion', detail: 'Hot gases rise from a bed of glowing coals. Eddies split the flame into tongues and carry embers into the air.' },
  { name: 'Water', latin: 'Aqua', color: '#57c9ec', process: 'Breaking wave', detail: 'A curling sheet of water folds over its own trough. Foam gathers along the crest as fine droplets break away.' },
  { name: 'Earth', latin: 'Terra', color: '#a5cd79', process: 'Alpine terrain', detail: 'A stand of conifers grows on a suspended outcrop. Exposed roots, bands of stone and loose fragments reveal the layers beneath the moss.' },
  { name: 'Air', latin: 'Aer', color: '#c0acf5', process: 'Vortex flow', detail: 'Silver filaments trace the path of a rotating updraft. A narrow funnel opens into a broad crown of mist.' },
];

export function glyph(i) {
  const paths = ['M12 4 22 21H2Z', 'M2 4h20L12 21Z', 'M2 4h20L12 21ZM4.5 11.4h15', 'M12 4 22 21H2ZM5 15.1h14'];
  return '<svg viewBox="0 0 24 25" fill="none" aria-hidden="true"><path d="' + paths[i] + '" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round" stroke-linecap="round"/></svg>';
}

const paths = {
  soundOff: '<path d="M3 9h3l4-3v12l-4-3H3zM15 10l5 5m0-5-5 5"/>',
  soundOn: '<path d="M3 9h3l4-3v12l-4-3H3zM14 8.5a5 5 0 0 1 0 7M17 6a9 9 0 0 1 0 12"/>',
  fullscreen: '<path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/>',
  minimize: '<path d="M4 8h4V4m12 4h-4V4M8 20v-4H4m12 4v-4h4"/>',
  pause: '<path d="M7 5h3v14H7zM14 5h3v14h-3z" fill="currentColor" stroke="none"/>',
  play: '<path d="m8 5 11 7-11 7Z" fill="currentColor" stroke="none"/>',
  reset: '<path d="M4 4v5h5"/><path d="M4.6 8.6a8 8 0 1 1-.2 6.2"/>',
  orbit: '<ellipse cx="12" cy="12" rx="10" ry="4.5" transform="rotate(-30 12 12)"/><path d="M11.9 11.9h.2" stroke-width="3"/><path d="M16 5.8 18 4"/>',
  arrow: '<path d="M6 18 18 6M7 6h11v11"/>',
  back: '<path d="m11 6-6 6 6 6M5 12h14"/>',
  cross: '<path d="m6 6 12 12M18 6 6 18"/>',
};
export function icon(name) {
  return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + paths[name] + '</svg>';
}
