import './style.css'
import { Vector2, MathUtils } from 'three'
import { createStage } from './stage.js'
import { createFire } from './elements/fire.js'
import { createWater } from './elements/water.js'
import { createEarth } from './elements/earth.js'
import { createAir } from './elements/air.js'
import { createSound } from './sound.js'

const $ = s => document.querySelector(s)
const scene = $('#scene')
const gallery = $('#gallery')
const viewer = $('#viewer')
const motion = matchMedia('(prefers-reduced-motion: reduce)')
const sound = createSound()
const pointer = new Vector2()
const elements = [
  { name: 'Fire', color: '#ff9258', light: [1.32,.19,.021], size: 1.05, create: createFire },
  { name: 'Water', color: '#65caff', light: [.02,.48,1.18], size: .99, create: createWater },
  { name: 'Earth', color: '#ade687', light: [.29,.63,.096], size: 1.01, create: createEarth },
  { name: 'Air', color: '#dfd4ff', light: [.53,.47,.86], size: .98, create: createAir },
]

let stage, unit, selected = -1, hover = -1
let drag, started, previous, time = 2.8, dirty = true
let paused = motion.matches
let duration = 0

function label(i) {
  const {name, color} = elements[i]
  return `<span class="label" style="--color:${color}">
    <span class="glyph">
      <svg viewBox="0 0 30 28" aria-hidden="true">
        <path d="M15 2 28 25H2Z${i > 1 ? 'M2 14H28' : ''}"
          transform="rotate(${i === 1 || i === 2 ? 180 : 0} 15 14)"/>
      </svg>
    </span>
    <span class="name">${name}</span>
  </span>`
}

function setup() {
  elements.forEach((el,i) => {
    const button = document.createElement('button')
    button.className = 'choice'
    button.innerHTML = label(i)
    button.addEventListener('click', event => select(i, event.detail === 0))
    button.addEventListener('pointerenter', event => {
      if (event.pointerType === 'mouse') hover = i
    })
    button.addEventListener('pointerleave', () => { if (hover === i) hover = -1 })
    button.addEventListener('focus', () => { if (button.matches(':focus-visible')) hover = i })
    button.addEventListener('blur', () => { if (hover === i) hover = -1 })
    gallery.append(button)
    Object.assign(el, el.create(), {
      button, yaw: 0, pitch: 0, lift: 0, spin: 0,
    })
  })
  stage = createStage(scene, elements)
  layout()
  updatePause()
  requestAnimationFrame(frame)
}

function layout(transition = false, direction = 0, last = -1) {
  const w = scene.clientWidth
  const h = scene.clientHeight
  const grid = w/h <= 1.1
  unit = grid ? Math.min(w*.168, h*.084) : Math.min(w*.081, h*.153)
  const centerY = h * (grid ? .448 : .423)
  const large = Math.min(w*(grid ? .289 : .264), h*.231)
  const columns = grid ? 2 : 4
  const gap = Math.min(unit * 3.21, w*(grid ? .463 : .228))
  const rows = grid ? [h*.285, h*.668] : [centerY]
  document.documentElement.style.setProperty('--center-y', centerY + 'px')
  $('#caption').style.top = Math.min(centerY + large*1.61, h*.765) + 'px'
  const offscreen = side => ({
    x: side < 0 ? -unit*2 : w+unit*2, y: centerY, r: unit*.45, light: 0,
  })
  elements.forEach((el,i) => {
    const x = .5*w + ((i % columns) - (columns-1)/2)*gap
    const y = rows[Math.floor(i/columns)]
    const labelY = y + unit * (grid ? 1.62 : 1.86)
    const top = y - unit * 1.52
    Object.assign(el.button.style, {
      left: x+'px', top: top+'px', width: gap*.97+'px',
      paddingTop: labelY-top+'px',
    })
    if (selected === -1) {
      el.target = { x, y, r: unit, light: 1 }
    } else if (selected === i) {
      el.target = { x:w/2, y:centerY, r:large, light:1 }
    } else {
      el.target = offscreen(direction ? -direction : i-selected)
    }
    el.from = transition ? { ...el.base } : { ...el.target }
    // On wraparound, keep the two inactive orbs out of the camera's path.
    if (transition && el.from.light < .001) {
      if (selected === -1) el.from = { ...offscreen(i-last), y }
      else if (direction) el.from = i === selected ? offscreen(direction) : { ...el.target }
    }
    el.base = { ...el.from }
    el.pose = { ...el.from }
  })
  duration = transition && !motion.matches ? (direction ? 620 : 760) : 0
  started = performance.now()
  if (!transition) stage.resize(w,h,unit)
  dirty = true
}

function select(index, keyboard = false, direction = 0) {
  const last = selected
  if (last === index) return
  selected = index
  hover = -1
  drag = null
  const detail = index >= 0
  document.body.classList.toggle('inspect', detail)
  gallery.hidden = detail
  viewer.hidden = !detail
  if (detail) {
    $('#caption').innerHTML = label(index)
    if (keyboard && last === -1) $('#back').focus({ preventScroll: true })
  } else if (keyboard) {
    elements[last].button.focus({ preventScroll: true })
  }
  $('#hint span').textContent = detail ? 'Drag to rotate' : 'Select an element to explore'
  sound.focus(detail ? elements[index].name.toLowerCase() : null)
  const switching = last >= 0 && detail
  layout(true, switching ? direction || Math.sign(index - last) : 0, last)
}

function step(direction) {
  select((selected + direction + elements.length) % elements.length, false, direction)
}
$('#prev').onclick = () => step(-1)
$('#next').onclick = () => step(1)
$('#back').onclick = event => select(-1,event.detail === 0)

const mute = $('#sound')
mute.onclick = async () => {
  const next = mute.getAttribute('aria-pressed') === 'false'
  mute.disabled = true
  try {
    await sound.setEnabled(next)
    mute.setAttribute('aria-pressed',String(next))
    mute.querySelector('span').textContent = next ? 'Sound on' : 'Sound off'
  } catch (error) {
    console.error(error)
    mute.title = 'Audio unavailable'
  } finally { mute.disabled = false }
}

function updateButton(button, on, text, key) {
  button.classList.toggle('activated',on)
  button.setAttribute('aria-label', text)
  button.title = text + ' (' + key + ')'
}

function updatePause() {
  updateButton($('#pause'), paused, paused ? 'Resume motion' : 'Pause motion','Space')
  dirty = true
}
$('#pause').onclick = () => {
  paused = !paused
  elements.forEach(el => { el.spin = 0 })
  updatePause()
}

const expand = $('#expand')
if (!document.fullscreenEnabled) expand.hidden = true
expand.onclick = async () => {
  if (document.fullscreenElement) await document.exitFullscreen()
  else await document.documentElement.requestFullscreen()
}
document.addEventListener('fullscreenchange', () => {
  const on = !!document.fullscreenElement
  updateButton(expand,on,on ? 'Exit fullscreen' : 'Enter fullscreen','F')
})
window.addEventListener('keydown', event => {
  if (event.ctrlKey || event.altKey || event.metaKey || event.repeat) return
  if (event.key === 'Escape' && selected !== -1) select(-1, true)
  if (selected !== -1 && event.key === 'ArrowLeft') step(-1)
  if (selected !== -1 && event.key === 'ArrowRight') step(1)
  if (event.code === 'Space' && !event.target.matches('button:focus-visible')) {
    event.preventDefault()
    $('#pause').click()
  }
  if (event.code === 'KeyM') mute.click()
  if (event.code === 'KeyF' && !expand.hidden) expand.click()
  if (/^[1-4]$/.test(event.key)) select(+event.key-1,true)
})

scene.addEventListener('pointerdown', event => {
  if (selected < 0 || !event.isPrimary || event.button !== 0) return
  scene.setPointerCapture(event.pointerId)
  drag = {x:event.clientX,y:event.clientY,id:event.pointerId,at:event.timeStamp}
  elements[selected].spin = 0
})
window.addEventListener('pointermove', event => {
  if (!paused && !motion.matches && event.pointerType === 'mouse') {
    pointer.set(event.clientX / innerWidth * 2-1, event.clientY / innerHeight * 2-1)
  }
  if (drag?.id !== event.pointerId) return
  const el = elements[selected]
  const angle = 1.46/Math.max(1, el.pose.r)
  const dx = (event.clientX - drag.x)*angle
  el.yaw += dx
  el.pitch = MathUtils.clamp(el.pitch + (event.clientY - drag.y)*angle,-1.45,1.45)
  el.spin = MathUtils.clamp(dx*1000 / Math.max(12,event.timeStamp - drag.at), -3.2,3.2)
  drag = {x:event.clientX,y:event.clientY,id:event.pointerId,at:event.timeStamp}
  dirty = true
})
scene.addEventListener('lostpointercapture', event => {
  if (drag?.id !== event.pointerId) return
  if (event.timeStamp-drag.at > 80 || motion.matches || paused) elements[selected].spin = 0
  drag = null
})
window.addEventListener('resize', () => layout())

function frame(now) {
  const dt = Math.min(.05, (now-(previous ?? now))/1000)
  previous = now
  if (!paused) time += dt
  if (!paused || dirty || duration) {
    const t = duration ? MathUtils.smootherstep(now-started, 0, duration) : 1
    if (t === 1) duration = 0
    elements.forEach((el,i) => {
      for (const key of ['x','y','r','light']) {
        el.base[key] = MathUtils.lerp(el.from[key],el.target[key],t)
      }
      if (selected !== i) {
        el.pitch = t === 1 ? 0 : MathUtils.damp(el.pitch,0,8,dt)
        el.yaw = t === 1 ? 0 : MathUtils.damp(Math.atan2(Math.sin(el.yaw),Math.cos(el.yaw)),0,8,dt)
        el.spin = 0
      } else if (!drag && !paused) {
        el.yaw += el.spin*dt
        el.spin *= Math.exp(-4.3*dt)
      }
      el.lift = MathUtils.damp(el.lift, hover === i && !paused && !motion.matches ? 1 : 0,7,dt)
      el.pose.x = el.base.x
      el.pose.y = el.base.y - el.lift * unit*.06
      el.pose.r = el.base.r * (1 + el.lift*.063)
      el.pose.light = el.base.light * (1 + el.lift*.39)
    })
    stage.draw(time,dt,pointer)
    dirty = false
    if (!document.body.classList.contains('ready')) document.body.classList.add('ready')
  }
  requestAnimationFrame(frame)
}

try { setup() } catch (error) {
  $('.notice').textContent = 'This scene needs WebGL 2. Enable hardware acceleration and reload.'
  console.error(error)
}
