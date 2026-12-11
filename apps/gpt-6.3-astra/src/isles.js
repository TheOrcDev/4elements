import * as T from 'three'
import {scene,mesh,shader,attribute,between as R,rand,TAU,sin,cos} from './core.js'

// Basalt stacks beyond the whale. Their crowns are scattered with pines
// and very small, illuminated way stations.
export function isles(){
  const coords=[],kind=[]
  function face(a,b,c,shade){
    coords.push(...a,...b,...c)
    kind.push(shade,shade,shade)
  }
  function stack(x,y,z,r,h,shade){
    const n=7,skew=R(-.2,.2)
    let prev
    for(const [dy,w] of [[-h,1.2],[-h*.59,.87],[-h*.29,1.04],[-h*.074,.89],[0,.79],[.01,.01]]){
      const tier=[]
      for(let i=0;i<n;i++){
        const a=i*TAU/n+skew,d=r*w*R(.86,1.14)
        tier.push([x+d*cos(a)+dy*skew,y+dy+d*R(-.09,.09),z+d*sin(a)])
      }
      if(prev)for(let i=0;i<n;i++){
        const j=(i+1)%n
        face(prev[i],prev[j],tier[i],shade)
        face(tier[i],tier[j],prev[j],shade)
      }
      prev=tier
    }
  }
  function pine(x,y,z,h){
    const r=h*.18
    for(let i=0;i<4;i++){
      const a=i*2.39
      face([x-r*cos(a),y,z-r*sin(a)],[x+r*cos(a),y,z+r*sin(a)],[x,y+h,z],.05)
    }
  }
  function gate(x,y,z,h){
    const base=y+h*.43
    for(let i=0;i<3;i++){
      const w=h*(.25-i*.048),b=base+i*h*.23
      stack(x,b,z,w*.5,h*.48,.18)
      for(let j=0;j<4;j++){
        const a=j*TAU/4+.2
        const corner=theta=>[x+cos(theta)*w,b+h*.046,z+sin(theta)*w]
        const mid=[x+cos(a+TAU/8)*w*.49,b-h*.026,z+sin(a+TAU/8)*w*.49]
        const apex=[x,b+h*.22,z]
        face(apex,corner(a),mid,.02)
        face(apex,mid,corner(a+TAU/4),.02)
        const light=theta=>[x+w*cos(theta)*.54,b-.086*h,z+w*sin(theta)*.54]
        face(light(a+.43),light(a+1.08),[x+cos(a+.75)*w*.61,b-h*.148,z+sin(a+.75)*w*.61],2)
      }
    }
    pine(x,base+.52*h,z,h*.39)
  }
  function island(x,y,z,scale,temple){
    for(let j=0;j<22;j++){
      const k=j/22,a=j*2.39
      const u=x+cos(a)*scale*k*1.72,v=z+sin(a)*scale*k
      const height=y-scale*k*R(1.6,4.1),r=R(.28,.65)*scale
      stack(u,height,v,r,scale*7.,R(.22,.62))
      for(let i=0;i<11;i++)pine(u+r*R(-.6,.6),height-.074,v+r*R(-.6,.6),R(.19,.62)*scale)
    }
    if(temple)gate(x,y,z,scale*1.22)
  }
  island(-13.1,-5.7,-23,2.14,true)
  island(20,-5.4,-12,1.69,true)
  island(7.3,-10.7,-14.5,1.86,true)
  island(15.4,-12.,-5.8,1.63,true)
  for(let i=0;i<14;i++){
    const a=TAU*i/14,d=R(31,43)
    island(sin(a)*d,R(-6.,-2.5),-cos(a)*d,R(1.48,2.96),i%4===0)
  }
  const geo=new T.BufferGeometry()
  attribute(geo,'position',coords)
  attribute(geo,'kind',kind,1)
  // Draw clouds first, then blend only the nearest face of each cliff into
  // the mist. This avoids square cutouts where cloud cards intersect rocks.
  const vertex=`
    invariant gl_Position;
    attribute float kind;
    varying float shade; varying vec3 p;
    void main(){
      p=position;
      shade=kind;
      gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
    }`
  mesh(scene,geo,shader(vertex,'void main(){gl_FragColor=vec4(0.);}',{
    transparent:true, side:T.DoubleSide, colorWrite:false,forceSinglePass:true
  }),-7)
  mesh(scene,geo,shader(vertex,`
    varying float shade; varying vec3 p;
    void main(){
      vec3 n=normalize(cross(dFdx(p),dFdy(p)));
      float l=dot(n,normalize(vec3(-.84,.77,.1)))*.5+.5;
      float faraway=smoothstep(18.,74.,length(cameraPosition-p));
      float vapor=smoothstep(4.,14.,-p.y+noise3(p*.7)*1.3);
      vec3 c=vec3(.039,.08,.16)+vec3(.09,.16,.19)*shade+vec3(.42,.27,.15)*l*l*shade;
      if(shade>1.)c=vec3(1.,.72,.24);
      c=mix(c,mix(vec3(.32,.33,.42),vec3(.85,.62,.51),faraway),min(.91,.18+faraway*.53+.33*vapor));
      c*=1.-vec3(.1,.45,.36)*focus.x;
      float fog=fb(p*vec3(.46,1.1,.46)+vec3(-t*.07,0.,0.));
      float a=1.-smoothstep(4.,12.,-p.y+4.*(fog-.48)-3.*sat(1.-aspect));
      gl_FragColor=vec4(c,a*(1.-faraway*.48));
    }`,{side:T.DoubleSide,transparent:true,depthWrite:false,forceSinglePass:true}),-6)
}
