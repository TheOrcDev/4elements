import * as T from 'three'
import { whale, mesh, shader, grid, bend, add, TAU, sin, cos, vec, between, rand } from './core.js'

// Spine stations: length, elevation, vertical radius, half beam.
const spine = new T.CatmullRomCurve3([
  [-6.6,.04,0],[-6.47,.05,.41],[-6.1,.08,.82],[-5.25,.04,1.26],
  [-4.25,.0,1.52],[-3.1,-.03,1.65],[-1.85,-.06,1.64],[-.5,-.1,1.47],
  [.7,-.18,1.19],[2,-.33,.81],[3.25,-.58,.51],[4.12,-.57,.35],
  [4.85,-.19,.25],[5.29,.43,.22],[5.54,.99,.14],[5.7,1.08,0]
].map(p=>vec(...p)),false,'catmullrom')
function skin(u,a) {
  const {x,y,z:r} = spine.getPoint(u)
  return [x,y+r*sin(a),r*cos(a)*1.12]
}

// Draw the whale's gilded star chart in cylindrical coordinates. Store just
// the ink in the texture, so the specular response can change with the view.
function chart() {
  const canvas=document.createElement('canvas')
  canvas.width=4096
  canvas.height=1024
  const c=canvas.getContext('2d')
  c.scale(2,2)
  c.strokeStyle=c.fillStyle='#fff'
  function line(d,w=1){
    c.lineWidth=w
    c.stroke(new Path2D(d))
  }
  function dot(x,y,r){
    c.beginPath()
    c.arc(x,y,r,0,TAU)
    c.fill()
  }
  const lines=[
    'M0 275 Q150 293 286 259 T515 242 C715 240 665 138 890 151 S1130 313 1390 217 S1610 164 2030 215',
    'M0 280 Q148 302 290 266 T515 249 C715 248 675 147 890 157 S1130 327 1390 222 S1610 199 2030 215',
    'M376 265 C500 224 605 262 700 229 S900 98 1050 200 S1250 360 1525 200',
    'M90 184 Q224 214 405 167 T632 170 C677 199 614 233 594 203 Q578 173 619 187',
    'M14 171 Q220 218 402 162 T650 172 S770 225 964 156',
    'M290 212 Q443 181 580 222 C710 256 836 105 994 168',
    'M540 278 C655 224 822 348 1010 259 S1220 160 1470 249 S1730 284 2050 252',
    'M603 272 C778 277 833 345 1022 260 S1240 182 1470 254 S1690 300 2050 256',
    'M110 236 Q205 225 335 208',
  ]
  lines.forEach((s,i)=>line(s,[2.8,.85,1.35,1.4,.65,.85,1.8,.75,.75][i]))
  for(const [x,y,r] of [[455,246,52],[893,190,92],[1460,241,61],[610,196,21],[1280,233,27]]){
    c.save()
    c.translate(x,y)
    c.scale(1,.79)
    for(const k of [.76,.88,1,1.31]){
      c.beginPath()
      c.arc(0,0,r*k,-2.83,k>1?.75:3.98)
      c.lineWidth=k===.88?2.3:.85
      c.stroke()
    }
    for(let i=0;i<60;i++){
      c.rotate(TAU/60)
      c.fillRect(r*1.04,-.65,i%5===0?8:2,1.3)
    }
    c.restore()
  }
  for(let i=0;i<3300;i++){
    const x=rand()*2000, y=between(45,305)
    if((x-455)**2+(y-246)**2<1900)continue
    if(i%23===0){
      const r=between(2,9)
      c.fill(new Path2D(`M${x} ${y-r} l${.18*r} ${.81*r} l${.55*r} ${.19*r} l-${.55*r} ${.19*r} l-${.18*r} ${.81*r} l-${.18*r} -${.81*r} l-${.55*r} -${.19*r} l${.55*r} -${.19*r}Z`))
    }else dot(x,y,between(.35,1.38))
  }
  const map=new T.CanvasTexture(canvas)
  map.flipY=false
  map.anisotropy=4
  return map
}
const vary=`
varying vec3 world,norm,rest;
varying vec2 coord;
`
const vert=vary+bend+`
void main(){
  rest=position;
  coord=uv;
  vec3 p=swim(position);
  #ifdef FLIPPER
    float a=sin(t*1.23+.6-uv.x*1.1)*.23-.05*surge;
    p.yz=turn(sign(p.z)*a*uv.x)*p.yz;
  #endif
  world=(modelMatrix*vec4(p,1.)).xyz;
  norm=mat3(modelMatrix)*normal;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`
const frag=vary+`
uniform sampler2D ink;
void main(){
  vec3 V=normalize(cameraPosition-world), N=normalize(norm);
  if(dot(N,V)<0.)N=-N;
  float rim=pow(1.-sat(dot(N,V)),3.);
  vec3 L=normalize(vec3(-.6,.8,-.4));
  float sun=dot(N,L);
  float q=fb(rest*3.);
  float grain=noise3(rest*94.);
  float rough=q*.75+.19*grain;
  float a=asin(sin(TAU*coord.y));
  vec2 uv=vec2((rest.x+6.6)/12.3,.5-a/PI);
  float mouth=.22*exp(-sq((rest.x+6.3)*.74))-.18+.08*sin(rest.x*1.3);
  float d=a-mouth;
  float belly=smoothstep(.0,.04,-d-.03-.32*smoothstep(-4.2,-2.7,rest.x)-.2*smoothstep(-3.,3.,rest.x)+(q-.5)*.11);
  float gold=texture2D(ink,uv).r*(1.-belly);
  float flare=0.;
  float tips=0.;
  #ifdef FIN
    float h=abs(sin(coord.y*TAU));
    belly=smoothstep(.57,.72,-sin(coord.y*TAU)+q*.32);
    gold=edge(h-.225,.022)+edge(h-.35,.014);
    float line=abs(fract(h*6.+1.4*coord.x+q*.17)-.5);
    gold+=smoothstep(.15,.55,coord.x)*edge(line,.036);
    tips=smoothstep(.4,1.,coord.x);
    gold+=(1.-smoothstep(.12,.5,h))*.8;
    #ifdef FLUKE
      flare=.38+coord.x*.72;
      gold=mix(gold,.46,.32);
    #endif
  #else
    gold+=edge(d+.02,.011)*(1.-smoothstep(-4.4,-3.65,rest.x));
    flare=smoothstep(2.4,5.9,rest.x);
  #endif
  float flecks=smoothstep(.68,.89,noise3(rest*vec3(16.,27.,20.)))*smoothstep(.4,.69,rough);
  vec3 c=mix(vec3(.026,.06,.122),vec3(.04,.31,.405),sat(rough*1.12+sun*.4-.2+tips*.7));
  c+=vec3(.05,.074,.11)*(N.y+1.)*.39 + vec3(.08,.44,.55)*flecks;
  c+=vec3(.08,.39,.39)*smoothstep(.56,.85,rough)*.47;
  // Pleated ivory throat
  float folds=cos((a-.08*sin(rest.x*.9)-rest.x*.083+q*.023)*39.);
  vec3 chin=mix(vec3(.16,.27,.39),vec3(.94,.77,.53),sat(.41+sun*.36+rough*.36+folds*.18));
  chin*=1.-pow(.5-.5*folds,3.)*.52;
  c=mix(c,chin,belly);
  #ifndef FIN
    c*=1.-.92*(1.-smoothstep(.009,.051,abs(d-.026)))*(1.-smoothstep(-4.6,-3.68,rest.x));
    c*=1.-.55*smoothstep(.17,1.1,rest.y)*smoothstep(-4.,-2.,rest.x)*(1.-smoothstep(1.,3.,rest.x));
  #endif
  float glint=pow(sat(dot(normalize(V+L),N)+.07*(rough-.45)),20.);
  c+=vec3(.42,.64,.7)*glint*.65;
  c+=vec3(.12,.48,.6)*rim*.8;
  c+=vec3(1.,.44,.15)*pow(sat(sun+.09),5.)*.9;
  c+=vec3(.84,.34,.06)*flare*(.32+rim+rough*.35+N.y*.26);
  vec3 metal=mix(vec3(.37,.14,.035),vec3(1.38,.95,.46),sat(rough*1.45+sun*.45+.17*sin(rest.x*5.-t)));
  c=mix(c,metal,sat(gold));
  c+=vec3(.1,.74,.85)*smoothstep(.83,.96,noise3(rest*39.))*(.5+.5*rim);
  #ifdef FLUKE
    float flow=fb(rest*vec3(3.,4.,4.)-vec3(t*1.7,t*2.,0.));
    float glow=clamp(flow*1.93-.29+rim*.27+.15*sin(TAU*coord.y*7.+coord.x*12.-t*3.),0.,1.);
    vec3 coal=mix(vec3(.37,.012,.01),vec3(1.,.23,.006),glow);
    coal=mix(coal,vec3(1.,.84,.11),smoothstep(.68,.93,glow));
    c=mix(c,coal,.91);
    c+=vec3(.76,.44,.066)*edge(abs(sin(TAU*coord.y))-.33,.042);
  #endif
  c+=vec3(.08,.28,.36)*pow(sat(-N.y),4.)*.52;
  c+=vec3(1.,.7,.3)*surge*gold;
  c+=vec3(.04,.44,.84)*surge*(.32+rim+flecks)*(.65+.35*sin(rest.x*3.-t*4.));
  #ifndef FIN
    float caustic=exp(-abs(rest.x-.64)*1.6)*smoothstep(-2.,1.,rest.y);
    c+=vec3(.03,.46,.54)*caustic*(.27+.53*noise3(rest*6.+t*.69));
    c+=vec3(1.,.23,.024)*smoothstep(3.,5.42,rest.x)*(.32+.45*sin(t*4.5+rest.x)*.22);
  #endif
  gl_FragColor=vec4(c,1.);
}`
export function createWhale(){
  const ink=chart()
  const body=grid(200,100,(u,v)=>skin(u,v*TAU))
  mesh(whale,body,shader(vert,frag,{side:T.DoubleSide},{ink:{value:ink}}))
  const fin=shader(vert,frag,{defines:{FIN:1,FLIPPER:1},side:T.DoubleSide})
  const tail=shader(vert,frag,{defines:{FIN:1,FLUKE:1},side:T.DoubleSide})
  for(const side of [-1,1]){
    mesh(whale,grid(74,38,(u,v)=>{
      const s=sin(u*Math.PI)**.72, w=(.23+.42*s+.037*sin(u*37)*s)*(1-u**6)
      const a=v*TAU, r=w*cos(a)
      return [-2.82+2.85*u-.55*s+r,-.61-2.1*u-.38*s-r*.46+w*.29*sin(a),side*(1.33+2.23*u+.42*s-r*.12+w*.25*sin(a))]
    }),fin)
    mesh(whale,grid(76,40,(u,v)=>{
      const a=v*TAU,s=sin(u*Math.PI)**.75
      const w=(.21+.53*s)*(1-u**5), r=w*cos(a)
      return [5.36+.98*u+side*1.06*u-.56*s+r*.89,.55+1.97*u-side*.76*u+.18*s-r*.4+w*.14*sin(a),side*(.04+u*1.66+w*.22*sin(a)-r*.39)]
    }),tail)
    const x=-3.87
    let u=0
    while(spine.getPoint(u).x<x)u+=.0001
    const [ex,ey,ez]=skin(u,.06)
    const eye=mesh(whale,new T.SphereGeometry(1,48,20),shader(`
      varying vec3 p;
      void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
    `,`varying vec3 p; void main(){
      float r=length(p.xy);
      vec3 c=vec3(.025,.038,.057);
      c+=vec3(1.,.68,.22)*(edge(r-.84,.04)+edge(r-.98,.008));
      c+=vec3(1.5,.75,.12)*smoothstep(.18,.31,r)*(1.-smoothstep(.54,.65,r))*(.88+.12*sin(atan(p.y,p.x)*46.));
      c+=vec3(1.3,1.1,.76)*(1.-smoothstep(.0,.14,length(p.xy-vec2(-.21,.26))));
      gl_FragColor=vec4(c,1.);}`))
    eye.position.set(ex,ey,side*ez)
    eye.scale.set(.225,.179,.104)
    eye.rotation.y=-side*.15
    const halo=mesh(whale,new T.PlaneGeometry(1.2,1.2),shader(`
      varying vec2 v;void main(){v=uv-.5;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
    `,`varying vec2 v;void main(){gl_FragColor=vec4(1.,.47,.04,.47*exp(-10.*length(v)));}`,add),5)
    halo.position.copy(eye.position)
    halo.position.z+=side*.115
  }
  return ink
}
