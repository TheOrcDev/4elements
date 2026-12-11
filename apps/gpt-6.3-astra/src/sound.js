// One quiet, evolving chord above filtered surf. Each close-up brings
// forward a different layer, with short, pitched events drawn from its scale.
let ctx, bus, echo, beds, noise, lastNote=0, nextPop=0
let enabled=false, asleep=false, sleepTimer
const scales=[[110,164.81,220,329.63,493.88],[82.4,110,164.81,220],[440,659.26,739.99,987.77,1318.51],[146.83,220,293.66,369.99,440],[329.63,493.88,659.26,987.77]]
function gain(dest,level){
  const node=ctx.createGain()
  node.gain.value=level
  node.connect(dest)
  return node
}
function init(){
  ctx=new AudioContext()
  bus=gain(ctx.destination,0)
  echo=ctx.createDelay(1)
  echo.delayTime.value=.44
  const trail=ctx.createBiquadFilter()
  trail.frequency.value=2800
  echo.connect(trail)
  trail.connect(gain(echo,.42))
  trail.connect(gain(bus,.28))
  beds=scales.map(()=>gain(bus,0))
  noise=ctx.createBuffer(1,ctx.sampleRate*4,ctx.sampleRate)
  const data=noise.getChannelData(0)
  for(let i=0;i<data.length;i++)data[i]=Math.random()*2-1
  for(const [i,f,q,level] of [[0,330,.7,.21],[1,107,.9,.82],[1,2750,1,.04],[2,1630,.53,.27],[2,490,1.3,.27],[3,170,.82,.22],[4,610,3.8,.34],[4,2400,.6,.068]]){
    const src=ctx.createBufferSource(),filter=ctx.createBiquadFilter()
    src.buffer=noise
    src.loop=true
    filter.type='bandpass'
    filter.frequency.value=f
    filter.Q.value=q
    const lfo=ctx.createOscillator()
    lfo.frequency.value=.064+.027*i
    lfo.connect(gain(filter.frequency,f*.39))
    lfo.start()
    src.connect(filter)
    filter.connect(gain(beds[i],level))
    src.start(0,Math.random()*3.)
  }
  for(const [i,f] of [55,110,110.21,164.81,220,329.63].entries()){
    const src=ctx.createOscillator(),v=gain(beds[0],.09/(1.+i*.41))
    src.frequency.value=f
    const lfo=ctx.createOscillator()
    lfo.frequency.value=.042+i*.008
    lfo.connect(gain(v.gain,v.gain.value*.6))
    src.connect(v)
    src.start()
    lfo.start()
  }
}
function chime(freq,delay,length,volume){
  const start=ctx.currentTime+delay
  const v=gain(bus,0)
  v.connect(echo)
  v.gain.setValueAtTime(0,start)
  v.gain.linearRampToValueAtTime(volume,start+.07)
  v.gain.exponentialRampToValueAtTime(.0001,start+length)
  const osc=ctx.createOscillator()
  osc.frequency.value=freq
  osc.frequency.exponentialRampToValueAtTime(freq*.992,start+length)
  osc.connect(v)
  osc.start(start)
  osc.stop(start+length)
}
export function ring(id){
  if(!enabled||asleep)return
  scales[id].forEach((f,i)=>chime(f,.13*i,3.7,.074/(i*.32+1)))
}
export function mix(id,charge){
  if(!enabled||asleep)return
  const now=ctx.currentTime
  for(let i=0;i<beds.length;i++){
    const level=(i===0 ? .85 : i===id ? .94 : .084)*(1+charge*.77)
    beds[i].gain.setTargetAtTime(level,now,.44)
  }
  if(now>lastNote){
    const notes=scales[id]
    chime(notes[Math.floor(Math.random()*notes.length)],0,id===2?1.26:4,.038)
    lastNote=now+(1+Math.random()*3)*(id===2 ? .18 : 1)
  }
  if(id===1&&now>nextPop){
    const src=ctx.createBufferSource()
    src.buffer=noise
    const v=gain(bus,.06*Math.random())
    v.gain.exponentialRampToValueAtTime(.0001,now+.03)
    src.connect(v)
    src.start(now)
    src.stop(now+.04)
    nextPop=now+Math.random()*.24
  }
}
export function hush(value){
  asleep=value
  clearTimeout(sleepTimer)
  if(!ctx)return
  const audible=enabled&&!asleep
  bus.gain.setTargetAtTime(audible ? .51 : 0,ctx.currentTime,.12)
  if(audible)ctx.resume()
  else sleepTimer=setTimeout(()=>ctx.suspend(),1100)
}
export function toggleSound(id){
  if(!ctx)init()
  enabled=!enabled
  hush(asleep)
  ring(id)
  return enabled
}
export function disposeSound(){
  clearTimeout(sleepTimer)
  ctx?.close()
}
