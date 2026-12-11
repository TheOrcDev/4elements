import * as T from 'three'
import {scene,whale,between as R,mesh,shader,points,rand,add} from './core.js'

// The whale's song is drawn as standing waves of stardust. Phase offset
// between the strands makes a braided wake as the player holds a note.
export function wake(){
  const g=new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(1,1,160,1))
  const threads=[]
  for(let i=0;i<80;i++)threads.push(i*2.39,rand(),rand(),rand())
  g.setAttribute('seed',new T.InstancedBufferAttribute(new Float32Array(threads),4))
  g.instanceCount=threads.length/4
  const waves=mesh(whale,g,shader(`
    attribute vec4 seed;
    varying vec4 color;
    void main(){
      float a=seed.x;
      float u=uv.x;
      float r=(1.03+.38*seed.y)*surge;
      vec3 p;
      if(seed.z>.33){
        float theta=a+u*5.+t*.88;
        float belt=sin(u*6.+a+t*1.03)*.74;
        p=vec3(-6.48+u*17.,.4+sin(theta)*r+belt,cos(theta)*r);
        p.yz*=.2+3.1*pow(sin(u*PI),.76);
        p.y+=u*u*1.37;
      }else{
        float theta=u*TAU+t*.44+a;
        p=vec3(cos(theta)*7.4,sin(theta)*4.49+.42,r*(cos(theta*3.+t)+sin(a)));
      }
      vec4 mv=modelViewMatrix*vec4(p,1.);
      mv.y+=(uv.y-.5)*(.012+.048*pow(seed.w,4.));
      mv.x+=(uv.y-.5)*.021*sin(a);
      gl_Position=projectionMatrix*mv;
      float pulse=pow(.5+.5*cos(u*18.-t*3.+a),4.);
      color=vec4(mix(vec3(.1,.76,1.),vec3(1.,.61,.12),step(.51,seed.w)),surge*surge*sin(u*PI)*(.064+.78*pulse));
    }`,`varying vec4 color;void main(){gl_FragColor=color;}`,add),6)
  points(scene,2800,()=>[R(-14,14),R(-8,8),R(-9,9),rand(),rand(),rand()],shader(`
    attribute vec3 data;
    varying vec4 tint;
    void main(){
      vec3 p=position;
      p.x=mod(p.x+t*(.21+data.x*.56)+14.,28.)-14.;
      p.y+=.36*sin(t+p.x+data.y*TAU);
      p.z+=.61*sin(t*.71+p.y);
      vec4 mv=modelViewMatrix*vec4(p,1.);
      float spark=pow(.5+.5*sin(t*(1.+data.y*2.)+data.x*77.),5.);
      gl_Position=projectionMatrix*mv;
      gl_PointSize=clamp(px*(.047+spark*.18+surge*.28)/-mv.z,1.,64.);
      float fade=smoothstep(.04,3.,-mv.z)*(1.-smoothstep(10.,14.,abs(p.x)));
      tint=vec4(mix(vec3(.44,.9,1.),vec3(1.,.72,.32),step(.29,data.z)),fade*(.04+spark)*(.63+surge*.44));
    }
  `,`varying vec4 tint;
    void main(){
      vec2 p=gl_PointCoord-.5;
      float d=length(p);
      float crossLight=exp(-abs(p.x*p.y)*180.)*max(0.,1.-d*2.);
      gl_FragColor=vec4(tint.rgb,tint.a*(exp(-d*11.)+.57*crossLight));
    }`,add),7)
  return waves
}
