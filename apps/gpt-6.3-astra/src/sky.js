import * as T from 'three'
import {scene,mesh,shader,glass,rand,between,TAU,sin,cos} from './core.js'
import {bake} from './lens.js'

const vault = /* glsl */`
varying vec3 dir;
float stars(vec2 p,float scale){
  vec2 id=floor(p*scale), g=fract(p*scale)-.5;
  float r=hash(id);
  g+=(vec2(hash(id+124.),hash(id-34.))-.5)*.8;
  float d=length(g);
  return step(.84,r)*(.5+.5*sin(t*1.6+r*320.))*(1.-smoothstep(.0,.06,d)+.12*exp(-d*11.));
}
void main(){
  vec3 ray=normalize(dir);
  vec2 p=vec2(atan(ray.x,-ray.z)-.285,asin(ray.y)+.096);
  float portrait=sat((1.1-aspect)*1.6);
  float h=p.y+.132*portrait;
  vec3 high=vec3(.027,.073,.19), low=vec3(.89,.64,.5);
  vec3 blue=mix(vec3(.085,.29,.45),high,smoothstep(.02,.31,h));
  vec3 c=mix(low,blue,smoothstep(-.105,.18,h));
  float mist=fb(vec3(ray*vec3(7.,20.,7.)+vec3(t*.009,0.,0.)));
  c+=vec3(.06,.22,.21)*smoothstep(.28,.76,mist)*smoothstep(.01,.24,h);
  c=mix(c,vec3(.073,.22,.34),smoothstep(.07,.39,-h+mist*.04));
  float light=exp(-length((p-vec2(-.09,.04))*vec2(2.4,4.6)));
  c+=vec3(.47,.22,.09)*light;
  c+=vec3(1.,.88,.63)*(stars(p,91.)*.84+stars(p,39.)*.72)*smoothstep(.01,.17,h);
  // A pearl planet, limb, orbital engraving and two tiny satellites
  vec2 m=p-vec2(.016+.68*portrait,.074-.074*portrait);
  m*=1.+portrait*.55+.33*smoothstep(.55,1.6,1.7-aspect)*(1.-portrait);
  float d=length(m);
  float rad=.178;
  float disc=1.-smoothstep(rad-.0006,rad+.0005,d);
  float aa=1./px*.78;
  float arc=atan(m.y,m.x);
  float gilding=0.;
  for(int i=0;i<3;i++){
    float r=rad+(.012+float(i*i)*.012);
    gilding+=1.-smoothstep(.00019,.00019+aa,abs(d-r));
  }
  gilding+=step(.92,cos(arc*176.))*smoothstep(.201,.203,d)*(1.-smoothstep(.207,.208,d));
  float orbit=length((turn(-.38)*m)*vec2(.42,1.));
  gilding+=1.-smoothstep(.00021,.00021+aa,abs(orbit-.135));
  gilding+=1.-smoothstep(.00012,.00012+aa,abs(orbit-.139));
  float moon=length(m-vec2(.173,.147));
  gilding+=1.-smoothstep(.006,.006+aa,moon);
  gilding+=1.-smoothstep(.00027,.00027+aa,abs(moon-.012));
  vec3 n=vec3(m/rad,sqrt(max(0.,1.-sq(d/rad))));
  float phase=sat(dot(n,normalize(vec3(-.84,.36,-.22))));
  vec3 planet=mix(vec3(.19,.43,.48),vec3(1.,.87,.64),pow(phase,.56));
  planet+=vec3(.34,.32,.2)*pow(1.-n.z,2.);
  planet+=(fb(n*8.)*.68+fb(n*27.)*.32-.5)*.19;
  c=mix(c,planet,disc*.87);
  c+=vec3(1.,.78,.44)*(.47*exp(-abs(d-rad)*119.)+.4*gilding*(1.-disc*.7));
  c+=vec3(1.,.8,.46)*(.54*exp(-length(m+vec2(.171,-.062))*37.));
  c+=vec3(.48,.19,.04)*exp(-length(m+vec2(.171,-.062))*12.);
  c*=1.-.33*smoothstep(.04,.31,-p.x)*(1.-portrait);
  c=mix(c,c*vec3(.26,.55,.88)+vec3(.05,.074,.11),focus.w*.89);
  c=mix(c,c*vec3(.48,.32,.43)+vec3(.24,.037,.045),focus.x*.87);
  c=mix(c,c*vec3(.65,.86,1.)+vec3(.08,.15,.25),focus.y*.6);
  if(surge>.001){
    float streamer=noise2(vec2(p.x*13.-t*.32,p.y*3.+mist*.9));
    float ray=pow(noise2(vec2(p.x*124.+t,streamer*3.)),2.);
    vec3 silk=mix(vec3(.14,1.,.65),vec3(.37,.13,1.),streamer);
    c=mix(c,c*vec3(.31,.43,.83)+silk*(streamer*.5+ray*.5)*smoothstep(.0,.16,h)*(.4+mist),surge);
    c+=vec3(.86,.74,.43)*surge*exp(-abs(d-rad)*65.);
  }
  gl_FragColor=vec4(c,1.);
}`
// Bake a small atlas of sunlit, self-shadowed cloud volumes. The slices
// move at different depths and billow independently during flight.
const cloudAtlas = /* glsl */`
float density(vec3 p,float seed){
  float base=1.-length(p*vec3(1.04,1.18,1.48));
  if(base<-.1)return 0.;
  vec3 q=p*2.7+seed;
  float f=fb(q)+.036*noise3(q*18.);
  return sat((base+f*1.15-.91)*7.);
}
void main(){
  vec2 tile=floor(v*2.);
  float seed=tile.x*28.+tile.y*17.;
  vec2 p=(fract(v*2.)-.5)*2.36;
  vec4 sum=vec4(0.);
  for(int i=0;i<32;i++){
    vec3 pos=vec3(p,.74-(float(i)+hash(v))*.046);
    float d=density(pos,seed);
    if(d>.001){
      float a=1.-exp(-d*.54);
      vec3 l=vec3(-.58,.81,-.19);
      float shade=density(pos+l*.12,seed)+density(pos+l*.32,seed)*.6+density(pos+l*.64,seed)*.4;
      float sun=exp(-shade*1.8);
      sum+=(1.-sum.a)*vec4(sun,.5+pos.y*.5,pos.z,1.)*a;
      if(sum.a>.994)break;
    }
  }
  gl_FragColor=sum;
}`
function clouds(atlas){
  const g = new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(1,1))
  const centers=[],params=[]
  for(let i=0;i<340;i++){
    const a=between(-Math.PI,Math.PI), d=between(26,84)
    centers.push(sin(a)*d,-5.-d*between(.015,.38),-cos(a)*d)
    params.push(between(.28,.86)*d,between(.12,.42)*d,i%4,rand())
  }
  for(let i=0;i<100;i++){
    const x=between(-34,34),z=between(-35,14)
    centers.push(x,between(-12,-7.2)-.08*z,z)
    params.push(between(5,20),between(3,8.5),i%4,rand())
  }
  g.setAttribute('center',new T.InstancedBufferAttribute(new Float32Array(centers),3))
  g.setAttribute('params',new T.InstancedBufferAttribute(new Float32Array(params),4))
  g.instanceCount=centers.length/3
  mesh(scene,g,shader(`
    attribute vec3 center;
    attribute vec4 params;
    varying vec2 v; varying vec4 style;
    void main(){
      vec3 p=center;
      p.x+=sin(t*.084+params.w*40.)*1.5;
      vec4 mv=viewMatrix*vec4(p,1.);
      mv.xy+=position.xy*params.xy;
      v=(uv+vec2(mod(params.z,2.),floor(params.z*.5)))*.5;
      style=vec4(params.w,smoothstep(12.,60.,-mv.z),p.y,p.x);
      gl_Position=projectionMatrix*mv;
    }`,`
    varying vec2 v; varying vec4 style;
    uniform sampler2D clouds;
    void main(){
      vec4 s=texture2D(clouds,v);
      if(s.a<.004)discard;
      vec3 data=s.rgb/s.a;
      float d=style.y;
      vec3 shadow=mix(vec3(.09,.19,.33),vec3(.44,.49,.59),d);
      shadow+=vec3(.17,.17,.19)*(data.g-.36)+style.x*.052;
      vec3 col=mix(shadow,vec3(1.,.77,.57),data.x*(.52+.4*d));
      col=mix(col,vec3(1.,.73,.54),d*.32);
      col=mix(col,col*vec3(.4,.55,.72),.52*focus.w+.24*sat(1.-aspect));
      col*=1.-surge*vec3(.67,.55,.24);
      col*=1.-focus.x*vec3(.14,.46,.39);
      gl_FragColor=vec4(col,s.a*.96);
    }`,glass,{clouds:{value:atlas.texture}}),-8)
}
export function createSky(){
  mesh(scene,new T.SphereGeometry(195,48,32),shader(`
    varying vec3 dir;
    void main(){dir=position;gl_Position=projectionMatrix*viewMatrix*vec4(position+cameraPosition,1.);}
  `,vault,{side:T.BackSide,depthWrite:false}),-20)
  const atlas=bake(768,768,cloudAtlas)
  clouds(atlas)
  return atlas
}
