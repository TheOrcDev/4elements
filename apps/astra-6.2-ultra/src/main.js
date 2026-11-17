import './style.css';
import { createExhibition } from './scene.js';
import { elements, glyph, icon } from './data.js';
import { createAmbience } from './audio.js';

const byId = id => document.getElementById(id);
const gallery = byId('specimens');
const notes = byId('notes');
const playback = byId('playback');
const panel = byId('inspect-panel');
const live = byId('live');
const audio = byId('audio');
const fullscreen = byId('fullscreen');
const ambience = createAmbience();
let paused = matchMedia('(prefers-reduced-motion: reduce)').matches;
let selected = -1;
let exhibition;

const number = i => String(i + 1).padStart(2, '0');
function glyphBox(i) { return '<span class="glyphbox">' + glyph(i) + '</span>'; }

elements.forEach((element, i) => {
  const button = document.createElement('button');
  button.className = 'specimen';
  button.style.setProperty('--accent', element.color);
  button.setAttribute('aria-label', 'Inspect ' + element.name);
  button.setAttribute('aria-pressed', 'false');
  button.innerHTML = glyphBox(i) + '<span class="spec-copy"><span class="spec-index">' + number(i) + ' / ' + element.latin + '</span><span class="spec-name">' + element.name + '</span></span><span class="inspect-arrow">' + icon('arrow') + '</span>';
  button.addEventListener('click', () => select(selected === i ? -1 : i));
  gallery.append(button);
  const article = document.createElement('article');
  article.className = 'note';
  article.style.setProperty('--accent', element.color);
  article.innerHTML = glyphBox(i) + '<div><h3>' + element.name + ' <span class="note-label">/ ' + element.latin + '</span></h3><p>' + element.detail + '</p></div>';
  byId('notes-list').append(article);
});

function select(i) {
  selected = i;
  exhibition?.select(i);
  ambience.select(i);
  Array.from(gallery.children).forEach((button, index) => {
    button.classList.toggle('selected', i === index);
    button.setAttribute('aria-pressed', String(i === index));
  });
  panel.hidden = i < 0;
  byId('view-name').textContent = i < 0 ? 'Gallery view' : 'Specimen view';
  document.querySelector('.collection-count b').textContent = i < 0 ? '04' : number(i);
  document.querySelector('.collection-count .small-label').textContent = i < 0 ? 'On display' : 'Specimen';
  if (i < 0) return;
  const e = elements[i];
  panel.style.setProperty('--accent', e.color);
  panel.innerHTML = '<div class="inspect-code">Specimen ' + number(i) + ' / ' + e.latin + '</div><h2>' + e.name + '</h2><h3>' + e.process + '</h3><p>' + e.detail + '</p><button class="back-button">' + icon('back') + 'Gallery view</button>';
  panel.querySelector('button').addEventListener('click', () => select(-1));
}

function syncPlayback() {
  exhibition?.setPaused(paused);
  ambience.pause(paused);
  playback.innerHTML = icon(paused ? 'play' : 'pause');
  playback.setAttribute('aria-label', (paused ? 'Play' : 'Pause') + ' simulation');
  playback.setAttribute('aria-pressed', String(paused));
  playback.title = (paused ? 'Play' : 'Pause') + ' simulation (Space)';
  live.classList.toggle('paused', paused);
  live.querySelector('b').textContent = paused ? 'Paused' : 'Live simulation';
}
function togglePlayback() {
  if (playback.disabled) return;
  paused = !paused;
  syncPlayback();
}
playback.addEventListener('click', togglePlayback);
byId('speed').addEventListener('change', event => exhibition?.setSpeed(Number(event.target.value)));
byId('drag-hint').innerHTML = icon('orbit') + 'Drag to rotate';
byId('reset').insertAdjacentHTML('afterbegin', icon('reset'));
byId('reset').addEventListener('click', () => exhibition?.reset());
byId('notes-button').addEventListener('click', () => notes.showModal());
document.querySelector('.close-notes').innerHTML = icon('cross');
document.querySelector('.close-notes').addEventListener('click', () => notes.close());
notes.addEventListener('click', event => {
  if (event.target !== notes) return;
  const b = notes.getBoundingClientRect();
  if (event.clientX < b.left || event.clientX > b.right || event.clientY < b.top || event.clientY > b.bottom) notes.close();
});
for (const link of document.querySelectorAll('a[href="#exhibition"]')) {
  link.addEventListener('click', event => {
    event.preventDefault();
    exhibition?.reset();
    window.scrollTo({top: 0, behavior: 'smooth'});
  });
}
function audioLabel(on) {
  audio.innerHTML = icon(on ? 'soundOn' : 'soundOff') + '<span>Sound ' + (on ? 'on' : 'off') + '</span>';
  audio.setAttribute('aria-pressed', String(on));
  audio.setAttribute('aria-label', (on ? 'Mute' : 'Enable') + ' ambient sound');
}
audioLabel(false);
audio.addEventListener('click', async () => {
  audio.disabled = true;
  try { audioLabel(await ambience.toggle()); }
  catch { audio.title = 'Audio is unavailable in this browser'; }
  finally { audio.disabled = false; }
});
fullscreen.innerHTML = icon('fullscreen');
fullscreen.hidden = !document.fullscreenEnabled;
fullscreen.addEventListener('click', async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
  else await document.documentElement.requestFullscreen();
});
document.addEventListener('fullscreenchange', () => {
  const on = Boolean(document.fullscreenElement);
  fullscreen.innerHTML = icon(on ? 'minimize' : 'fullscreen');
  fullscreen.setAttribute('aria-label', on ? 'Exit fullscreen' : 'Enter fullscreen');
  fullscreen.title = fullscreen.getAttribute('aria-label');
});
document.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.metaKey || event.ctrlKey || notes.open) return;
  if (event.target.matches('input,select,textarea,[contenteditable]')) return;
  if (/^[1-4]$/.test(event.key)) select(Number(event.key) - 1);
  else if (event.key === 'Escape') exhibition?.reset();
  else if (event.code === 'Space' && !event.target.closest('button,a')) {
    event.preventDefault();
    togglePlayback();
  }
});
try {
  exhibition = createExhibition(byId('scene-host'), select, second => {
    byId('clock').textContent = String(Math.floor(second / 60)).padStart(2, '0') + ':' + String(second % 60).padStart(2, '0');
  });
  syncPlayback();
} catch (error) {
  console.error(error);
  const message = byId('scene-fallback');
  message.textContent = 'This scene needs WebGL 2. Enable hardware acceleration in your browser, then reload the exhibition.';
  message.hidden = false;
  live.querySelector('b').textContent = 'Renderer offline';
  live.classList.add('paused');
  playback.disabled = true;
}
