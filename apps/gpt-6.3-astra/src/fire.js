import * as T from 'three'
import {whale,mesh,shader,points,between as R,rand,glass,add,bend} from './core.js'

// The fire is rooted on the moving tail, along both leading edges. Vary
// strand orientation through the volume to keep a silhouette from all sides.
const origin=bend+`
vec3 fluke(float u,float side){
  float s=pow(sin(u*PI),.72);
  return vec3(5.36+.98*u+side*1.06*u-.56*s,.55+1.97*u-side*.76*u+.18*s,side*(.04+u*1.66));
}
vec3 path(vec3 anchor,float h,float seed){
  float a=seed*51.+h*6.-t*3.;
  float strength=1.+.26*focus.x+.45*surge;
  vec3 p=anchor;
  p.y+=h*(1.05+.54*cos(seed*23.))*strength+.16*sin(a)*h;
  p.x+=h*(1.02+.55*sin(seed*81.))*strength+.23*h*sin(a+1.4);
  p.z+=.46*h*sin(seed*34.+h*3.-t*1.4);
  return swim(anchor)+p-anchor;
}`
export function createFire(){
  const g=new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(1,1,6,26))
  const data=[]
  for(let i=0;i<64;i++){
    const u=i<42?(i%21+.3)/21:R(.04,.97)
    data.push(u,i%2?1:-1,rand(),i<42?.91:R(.39,1.3))
  }
  g.setAttribute('flame',new T.InstancedBufferAttribute(new Float32Array(data),4))
  g.instanceCount=data.length/4
  mesh(whale,g,shader(origin+`
    attribute vec4 flame;
    varying vec3 v;
    void main(){
      float seed=flame.z;
      float u=uv.x*2.-1., f=uv.y;
      float angle=seed*18.;
      vec3 anchor=fluke(flame.x,flame.y);
      anchor.x+=.22*cos(seed*TAU);
      anchor.z+=.21*sin(seed*TAU);
      float len=flame.w*(.97+.18*sin(seed*90.+t*4.));
      vec3 p=path(anchor,(f-.11)*len,seed);
      float radius=(.235+.35*flame.w)*(.73+.32*sin(PI*f)-.53*f);
      p+=u*vec3(.78*cos(angle),-.75*cos(angle),sin(angle))*radius;
      v=vec3(u,f,seed);
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
    }`,`
    varying vec3 v;
    void main(){
      float u=v.x,f=v.y;
      float time=t*1.62;
      vec3 p=vec3(u*1.78+v.z*15.,f*4.-time*2.,v.z*27.+time*.67);
      float warp=noise3(p*.84);
      p.x+=warp*2.41;
      float mottling=fb(p*1.31);
      float heat=1.34-.93*f-abs(u+.44*(warp-.5))*.66+1.12*(mottling-.53);
      heat-=.58*(1.-smoothstep(.0,.21,f));
      float a=smoothstep(.43,.62,heat)*smoothstep(.0,.22,f)*(1.-smoothstep(.64,1.,f))*(1.-smoothstep(.55,1.,abs(u)));
      vec3 col=mix(vec3(.74,.018,.002),vec3(1.,.21,.004),smoothstep(.45,.78,heat));
      col=mix(col,vec3(1.,.78,.045),smoothstep(.74,1.04,heat));
      col=mix(col,vec3(1.,1.,.82),smoothstep(1.,1.24,heat));
      gl_FragColor=vec4(col,a*.94);
    }`,glass),3)
  points(whale,40,i=>[(i+.5)/40,i%2?1:-1,rand()],shader(origin+`
    varying float alpha;
    void main(){
      vec4 mv=modelViewMatrix*vec4(swim(fluke(position.x,position.y))+vec3(.21,.21,.23),1.);
      gl_Position=projectionMatrix*mv;
      gl_PointSize=clamp(px*5./-mv.z,1.,512.);
      alpha=.12+.03*sin(position.z*TAU+t*6.);
    }`,`varying float alpha;
      void main(){
        float d=length(gl_PointCoord-.5);
        gl_FragColor=vec4(1.,.16,.007,alpha*pow(max(0.,1.-d*2.),3.));
      }`,add),4)
  points(whale,2400,i=>[rand(),i%2?1:-1,rand(),rand(),rand(),rand()],shader(origin+`
    attribute vec3 data; varying vec2 k;
    void main(){
      float h=fract(position.z+t*(.15+.34*data.z));
      vec3 p=path(fluke(position.x,position.y),h*2.35,data.x);
      p.y+=(data.y-.6)*h*2.5;
      p.z+=(data.z-.5)*h*2.4;
      vec4 mv=modelViewMatrix*vec4(p,1.);
      gl_Position=projectionMatrix*mv;
      gl_PointSize=clamp(px*(.018+.12*pow(data.y,4.))/-mv.z,1.,22.);
      k=vec2(h,data.x);
    }`,`varying vec2 k; void main(){
      vec2 p=turn(-.86)*(gl_PointCoord-.5);
      float d=length(p*vec2(2.4,1.));
      gl_FragColor=vec4(1.,.15+.7*k.y,.045,(1.-smoothstep(.12,.5,d))*(1.-k.x));
    }`,add),6)
}
