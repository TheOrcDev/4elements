import {wake} from './wake.js'
import {isles} from './isles.js'
import './style.css'
import {globals,camera,renderer,whale,vec,release,cos,sin,min,max,exp} from './core.js'
import {size,draw,disposeLens} from './lens.js'
import {createWhale} from './leviathan.js'
import {createSky} from './sky.js'
import {createEarth} from './earth.js'
import {createAir} from './air.js'
import {createWater} from './water.js'
import {createFire} from './fire.js'
import {mix,ring,hush,toggleSound,disposeSound} from './sound.js'

const resources=[createSky(),createWhale(),createEarth()]
createWater()
createFire()
createAir()
isles()
const waves=wake()

const canvas=renderer.domElement
const $=s=>document.querySelector(s)
const buttons=[...document.querySelectorAll('nav button')]
const abort=new AbortController()
function on(el,name,fn,opts={}){
  el.addEventListener(name,fn,{...opts,signal:abort.signal})
}
const clamp=(v,l,h)=>max(l,min(h,v))
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches
let settle=0
let selected=0, tour=false, elapsed=0, paused=false, charged=false
let yaw=0, pitch=0, zoom=1, azimuth=0, elevation=0, radius=18
const target=vec(),eye=vec()
const titles=['','The Burning Wake','The Skyfall','The Elder Tree','The Breath of Dawn']
// Focus, yaw, elevation, minimum height- and width-constrained distances.
const shots=[
  [vec(0,.27,0),-.292,.103,17.9,25.9],
  [vec(6.26,1.69,.06),-.36,.16,9.25,9.5],
  [vec(.86,-.25,2.1),.43,-.051,8.48,7.62],
  [vec(-.03,2.65,.06),-.32,.23,7.63,9.42],
  [vec(-4.84,2.78,.1),-.64,.046,7.3,7.67]
]
function flight(dt,instant=false){
  const [aim,angle,tilt,fromHeight,fromWidth]=shots[selected]
  const portrait=clamp((1.1-camera.aspect)*1.6,0,1)
  const a=instant||reduce?1:1-exp(-dt*3.48)
  const t=globals.t.value
  const sway=reduce?0:sin(t*.32)*.038
  const face=selected?0:portrait*.68
  const fit=max(fromHeight,fromWidth*(1.-face*.52)/camera.aspect)
  const pan=tour ? .24*sin((elapsed/8-.5)*Math.PI) : 0
  const wanted=angle-face+yaw+sway+pan
  azimuth+=Math.atan2(sin(wanted-azimuth),cos(wanted-azimuth))*a
  elevation+=(clamp(tilt+pitch+.19*face,-.68,1.04)-elevation)*a
  radius+=(fit*zoom*(1.+globals.surge.value*.115)-radius)*a
  target.lerp(aim,a)
  eye.copy(target)
  eye.y+=whale.position.y
  eye.y+=globals.focus.value.x*sin(1.23*t-3.68)*.47
  camera.position.set(sin(azimuth)*cos(elevation),sin(elevation),cos(azimuth)*cos(elevation)).multiplyScalar(radius).add(eye)
  camera.lookAt(eye)
  camera.rotateZ(-.23*portrait*(1-globals.focus.value.length()))
}
function select(id,automatic=false){
  if(!automatic)setTour(false)
  settle=2.5
  selected=id
  elapsed=0
  yaw=pitch=0
  zoom=1
  for(const b of buttons)b.setAttribute('aria-pressed',String(+b.dataset.id===id))
  $('.caption').textContent=titles[id]
  ring(id)
}
function setTour(v){
  settle=2.5
  tour=v
  elapsed=0
  $('#tour').setAttribute('aria-pressed',String(v))
  $('#tour').title=v?'End guided flight (T)':'Start guided flight (T)'
}
function startTour(){
  if(tour)return setTour(false)
  if(paused)pause()
  setTour(true)
  select((selected+1)%5,true)
}
function pause(){
  paused=!paused
  settle=2.5
  $('#pause').setAttribute('aria-pressed',String(paused))
  $('#pause').setAttribute('aria-label',paused?'Resume':'Pause')
  $('#pause').title=paused?'Resume (Space)':'Pause (Space)'
  hush(paused)
}
function sound(){
  $('#sound').setAttribute('aria-pressed',String(toggleSound(selected)))
}
if(reduce)pause()
buttons.forEach(b=>on(b,'click',()=>select(+b.dataset.id===selected?0:+b.dataset.id)))
on($('#sound'),'click',sound)
on($('#pause'),'click',pause)
on($('#tour'),'click',startTour)
on(window,'keydown',e=>{
  if(e.metaKey||e.ctrlKey||e.altKey||e.repeat)return
  const key=e.key.toLowerCase()
  if(/^[0-4]$/.test(key))select(+key)
  else if(key==='escape')select(0)
  else if(key==='arrowright')select(selected%4+1)
  else if(key==='arrowleft')select(selected<=1?4:selected-1)
  else if(key==='m')sound()
  else if(key==='t')startTour()
  else if(key===' '){e.preventDefault();pause()}
})
const touches=new Map()
let anchor,drag,timer,pinch
function gap(){
  const [a,b]=touches.values()
  return Math.hypot(a.x-b.x,a.y-b.y)
}
function releaseCharge(){
  clearTimeout(timer)
  charged=false
  $('#charge').classList.remove('active')
}
on(canvas,'contextmenu',e=>e.preventDefault())
on(canvas,'pointerdown',e=>{
  if(e.button!==0)return
  canvas.setPointerCapture(e.pointerId)
  touches.set(e.pointerId,{x:e.clientX,y:e.clientY})
  if(touches.size===1){
    anchor={x:e.clientX,y:e.clientY}
    drag=false
    timer=setTimeout(()=>{
      if(paused)return
      charged=true
      ring(selected)
      const marker=$('#charge')
      marker.style.left=anchor.x+'px'
      marker.style.top=anchor.y+'px'
      marker.classList.add('active')
    },340)
  }else{
    releaseCharge()
    drag=true
    pinch=gap()
  }
})
function wheel(factor){
  setTour(false)
  zoom=clamp(zoom*factor,.48,1.85)
}
on(canvas,'wheel',e=>{
  e.preventDefault()
  wheel(exp(e.deltaY*.0012))
},{passive:false})
on(canvas,'pointermove',e=>{
  const last=touches.get(e.pointerId)
  if(!last)return
  const x=e.clientX,y=e.clientY
  const dx=x-last.x,dy=y-last.y
  touches.set(e.pointerId,{x,y})
  if(touches.size>1){
    const d=max(2,gap())
    wheel(pinch/d)
    pinch=d
    return
  }
  if(!drag&&Math.hypot(x-anchor.x,y-anchor.y)<6)return
  if(!drag){drag=true;releaseCharge();setTour(false)}
  settle=2.5
  yaw-=dx*4/innerWidth
  pitch+=dy*2.7/innerHeight
  pitch=clamp(pitch,-.74,.85)
})
function pick(x,y){
  let hit=0,dist=Infinity
  const screen=p=>{
    const v=whale.localToWorld(p.clone()).project(camera)
    return [(v.x+1)*innerWidth/2,(1-v.y)*innerHeight/2]
  }
  for(let i=1;i<=4;i++){
    const [u,v]=screen(shots[i][0])
    const d=Math.hypot(x-u,y-v)
    if(d<dist&&d<min(innerHeight*.28,innerWidth*.21)){hit=i;dist=d}
  }
  select(hit===selected?0:hit)
}
function end(e){
  if(!touches.delete(e.pointerId))return
  if(!drag&&!charged&&e.type==='pointerup')pick(e.clientX,e.clientY)
  releaseCharge()
}
for(const ev of ['pointerup','pointercancel','lostpointercapture'])on(canvas,ev,end)
on(window,'blur',()=>{touches.clear();releaseCharge()})
let quality=1,elapsedSample=0,frames=0
function resize(){
  settle=2.5
  camera.aspect=max(1,innerWidth)/max(1,innerHeight)
  camera.updateProjectionMatrix()
  globals.aspect.value=camera.aspect
  const ratio=min(devicePixelRatio,2,Math.sqrt(2350000/(innerWidth*innerHeight)))*quality
  size(max(1,Math.round(innerWidth*ratio)),max(1,Math.round(innerHeight*ratio)),quality)
}
resize()
flight(0,true)
on(window,'resize',resize)
let last=0
function frame(now){
  const raw=(now-last)/1000
  last=now
  if(paused&&settle<=0)return
  const dt=clamp(raw,0,.1)
  settle-=dt
  if(!paused){
    elapsed+=dt
    if(tour&&elapsed>8)select((selected+1)%5,true)
    globals.surge.value+=((charged?1:0)-globals.surge.value)*(1-exp(-dt*4.5))
    globals.t.value+=dt*(1+.78*globals.surge.value)
    whale.position.y=sin(globals.t.value*.85)*.12
  }
  for(let i=0;i<4;i++){
    const f=globals.focus.value
    f.setComponent(i,f.getComponent(i)+((selected===i+1?1:0)-f.getComponent(i))*(1-exp(-dt*3.4)))
  }
  flight(dt)
  mix(selected,globals.surge.value)
  waves.visible=globals.surge.value>.004
  draw()
  if(!paused&&raw>0){
    frames++
    elapsedSample+=raw
    if(elapsedSample>=2){
      if(frames/elapsedSample<33&&quality>.7){
        quality-=.16
        resize()
      }
      elapsedSample=frames=0
    }
  }
}
function visible(){
  last=0
  settle=2.5
  renderer.setAnimationLoop(document.hidden?null:frame)
  hush(document.hidden||paused)
}
on(document,'visibilitychange',visible)
visible()
function dispose(){
  abort.abort()
  renderer.setAnimationLoop(null)
  releaseCharge()
  disposeSound()
  for(const r of resources)r.dispose()
  disposeLens()
  release()
}
on(window,'pagehide',e=>{if(!e.persisted)dispose()})
if(import.meta.hot)import.meta.hot.dispose(dispose)
