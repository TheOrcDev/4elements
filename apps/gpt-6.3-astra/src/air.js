import * as T from 'three'
import {whale,mesh,shader,attribute,points,between as R,rand,TAU,glass,add} from './core.js'
const breeze=`
vec3 eye(float f){
  return vec3(-4.37-.82*f+.29*sin(f*6.+t*.75)*f,1.3+f*(2.88+.34*surge),.02+.31*f*sin(f*9.+t*.52));
}
vec3 helix(float f,float a,float k){
  float r=(.068+.85*f*f+.14*sin(f*7.)+.39*f)*(1.+surge*.28)*k;
  return eye(f)+vec3(r*cos(a),r*.082*sin(a*2.+t),r*sin(a));
}`
export function createAir(){
  const g=new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(1,1,1,168))
  const data=[]
  for(let i=0;i<83;i++){
    data.push(R(0,TAU),R(.46,1.42),i<22?R(.072,.29):R(.003,.023),rand())
  }
  g.setAttribute('swirl',new T.InstancedBufferAttribute(new Float32Array(data),4))
  g.instanceCount=data.length/4
  mesh(whale,g,shader(breeze+`
    varying vec4 v;
    attribute vec4 swirl;
    void main(){
      float f=uv.y, u=uv.x*2.-1.;
      float a=swirl.x+f*16.-5.*f*f-t*(1.9+swirl.w*1.6);
      float r=swirl.y*(1.+.13*sin(7.*f+t+swirl.x));
      vec3 p=helix(f,a,r);
      float w=swirl.z*(.33+f)*u;
      p.y+=w;
      p.xz+=w*.29*vec2(cos(a),sin(a));
      v=vec4(u,f,swirl.z,swirl.w);
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
    }`,`
    varying vec4 v;
    void main(){
      float q=noise2(vec2(v.x*1.46,v.y*11.-t*1.56+v.w*37.));
      float a=smoothstep(.0,.22,v.y)*(1.-smoothstep(.59+.24*v.w,1.,v.y));
      float k=.5+.5*cos(v.y*19.-t*3.+v.w*43.);
      vec3 c=mix(vec3(.23,.66,.82),vec3(.99,1.,1.),q+.27);
      float alpha=(1.-v.x*v.x)*(.092+.28*q)*(.28+.72*k);
      if(v.z<.04){
        alpha=.18+k*.72;
        c=v.w>.12?vec3(.88,1.,1.):vec3(.97,.73,.34);
      }
      gl_FragColor=vec4(c,a*alpha);
    }`,glass),3)
  points(whale,1800,()=>[rand(),rand(),rand()],shader(breeze+`
    varying float alpha;
    void main(){
      float h=fract(position.x+t*.116);
      float a=position.z*TAU+h*14.-t*(2.9+position.y);
      vec3 p=helix(h,a,.75+1.25*position.y);
      vec4 mv=modelViewMatrix*vec4(p,1.);
      gl_Position=projectionMatrix*mv;
      gl_PointSize=clamp(px*.062*position.z/-mv.z,1.,11.);
      alpha=sin(h*PI);
    }`,`varying float alpha; void main(){
      gl_FragColor=vec4(.8,.96,1.,alpha*(1.-smoothstep(.08,.51,length(gl_PointCoord-.5))));
    }`,add),5)
  gulls()
}

// Each pair of wings folds twice, at the shoulder and carpal joint.
function gulls(){
  const g=new T.InstancedBufferGeometry()
  const pos=[],tint=[]
  function tri(a,b,c,k){
    pos.push(...a,...b,...c)
    tint.push(k,k,k)
  }
  for(const s of [-1,1]){
    const tail=[-.34,.06,.12*s],nose=[.32,.08,0],body=[.0,-.08,.105*s]
    tri(tail,nose,body,.81)
    tri(tail,nose,[-.06,.08,0],.95)
    tri(tail,[-.51,.01,s*.17],[-.14,.04,0],.68)
    tri([.21,.04,.05*s],[.44,.056,0],[.22,.1,.06*s],.35)
    const b=[.19,.24,.46*s],c=[-.21,.19,.53*s]
    tri([.19,.04,0],b,[-.24,.02,0],1)
    tri([-.24,.02,0],c,b,.87)
    for(let i=0;i<6;i++){
      const p=[.19-.066*i,.24-i*.008,(.46+.011*i)*s]
      tri(p,[-.09-.045*i,.1,(1.04-.046*i)*s],[p[0]-.135,p[1]-.02,p[2]],i<2?.36:.75)
    }
  }
  attribute(g,'position',pos)
  attribute(g,'tint',tint,1)
  const data=[]
  for(let i=0;i<24;i++) data.push(i*2.39,R(.14,.94),R(1.05,2.1),R(.092,.245))
  g.setAttribute('bird',new T.InstancedBufferAttribute(new Float32Array(data),4))
  g.instanceCount=data.length/4
  mesh(whale,g,shader(breeze+`
    attribute float tint;
    attribute vec4 bird;
    varying vec3 color;
    void main(){
      float h=bird.y+.083*sin(t+bird.x);
      float a=bird.x-t*(.61+bird.w);
      float r=bird.z+.51*h;
      vec3 p=eye(h)+vec3(cos(a)*r,.16*sin(a*2.),sin(a)*r);
      vec3 q=position;
      float z=abs(q.z), phase=t*(5.+bird.z)+bird.x*55.;
      q.y+=z*(.41*sin(phase)+.17)+max(0.,z-.42)*.55*sin(phase-1.6);
      q.yz=turn(.46)*q.yz;
      q.xz=turn(a-PI*.5)*q.xz;
      color=mix(vec3(.034,.12,.19),vec3(1.,.945,.81),step(.5,bird.y+sin(bird.x)*.5))*tint;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p+q*bird.w,1.);
    }`,`varying vec3 color; void main(){gl_FragColor=vec4(color,1.);}`,{side:T.DoubleSide}))
}
