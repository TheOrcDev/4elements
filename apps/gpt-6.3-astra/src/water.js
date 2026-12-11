import * as T from 'three'
import {whale,mesh,shader,attribute,points,between as R,rand,TAU,sin,cos,glass,add,grid} from './core.js'

// Trace a headrace over the lip and into free fall. The falling sheet
// shears into a ribbon in the airstream. Spray and foam use the same path.
const fall=`
vec3 cascade(float u,float f,vec4 lip){
  float w=lip.w;
  float h=max(0.,f);
  float shear=h*h;
  float x=lip.x+u*w*(1.-h*.56+shear*.87);
  float drift=sin(h*8.+lip.x*2.-t*.7)*.34+2.7*shear;
  x+=h*(.27+drift+surge*.56);
  float y=lip.y-h*h*6.6;
  float z=lip.z+f*2.15-h*h*.6+.13*sin(7.*u+h*8.+lip.x*6.)*h;
  z+=h*h*.74*sin(t*.71+h*7.+u);
  return vec3(x,y,z);
}`
const lipData=[
  [.47,1.81,1.28,.53],[-.21,1.76,1.47,.112],[1.13,1.63,1.36,.15],
  [1.73,1.56,1.08,.087],[2.12,1.16,.83,.058],[-1.28,1.9,1.19,.069]
]
export function createWater(){
  for(const [index,lip] of lipData.entries()){
    const source={lip:{value:new T.Vector4(...lip)}}
    const sheet=grid(index?12:52,92,()=>[0,0,0])
    mesh(whale,sheet,shader(fall+`
      uniform vec4 lip;
      varying vec2 v;
      varying vec3 p;
      void main(){
        float u=uv.x*2.-1., f=uv.y*1.52-.42;
        p=cascade(u,f,lip);
        float ripples=noise2(vec2(u*5.,f*8.-t*3.))-.5;
        p.z+=ripples*(.052+max(f,0.)*.29);
        p.y+=ripples*.044;
        p.x+=.028*sin(f*24.-t*5.+lip.x)*(1.+f);
        v=vec2(u,f);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,`
      varying vec2 v;
      varying vec3 p;
      uniform vec4 lip;
      void main(){
        float f=max(v.y,0.);
        float s=v.y*16.-t*6.;
        float u=v.x*lip.w+lip.x;
        float q=noise2(vec2(9.*u,s*.51));
        u+=(q-.5)*(.035+.14*f);
        float streams=noise2(vec2(u*37.,s*.52));
        float lace=noise2(vec2(u*118.,s*1.6));
        vec3 N=normalize(cross(dFdx(p),dFdy(p)));
        float glint=pow(sat(dot(N,normalize(vec3(-.25,.84,.49)))),7.);
        float rim=smoothstep(.71,.99,abs(v.x)+.26*q-.14);
        float white=smoothstep(.64,.89,streams*.49+lace*.25+q*.27+rim*.27+.15*exp(-abs(v.y)*14.));
        vec3 col=mix(vec3(.016,.26,.54),vec3(.07,.88,.93),q*.57+.44*streams);
        col+=vec3(.1,.14,.24)*lace;
        col=mix(col,vec3(.88,1.,1.),white);
        col+=glint*.44+vec3(.5,.8,.99)*rim*.55;
        col+=.13*surge;
        float fade=1.-smoothstep(.59,1.03,f+.19*(.6-streams));
        gl_FragColor=vec4(col,(.74+white*.24+.21*streams)*fade*(1.-.33*rim)*smoothstep(-.42,-.22,v.y));
      }`,glass,source),1)
    points(whale,index?184:1460,()=>[R(-1,1),rand(),rand(),rand(),rand(),rand()],shader(fall+`
      uniform vec4 lip;
      attribute vec3 data; varying float alpha;
      void main(){
        float f=fract(position.y+t*(.26+data.x*.24));
        vec3 p=cascade(position.x,f,lip);
        p.z+=(data.y-.28)*(.1+f*1.6);
        p.x+=(position.z-.5)*f*(.65+f*2.5);
        p.y+=data.z*.22*sin(f*PI);
        vec4 mv=modelViewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*mv;
        gl_PointSize=clamp(px*(.015+.054*pow(data.z,5.))/-mv.z,1.,16.);
        alpha=(1.-smoothstep(.65,1.,f))*data.x;
      }`,`varying float alpha;
        void main(){
          float r=length(gl_PointCoord-.5);
          gl_FragColor=vec4(.57,.97,1.,alpha*(1.-smoothstep(.25,.5,r)));
        }`,add,source),4)
  }
  points(whale,290,()=>[rand(),rand(),rand()],shader(fall+`
    varying float alpha;
    void main(){
      float f=fract(position.x+t*.27);
      vec3 p=cascade(position.y-.5,f,vec4(.47,1.81,1.2,.53));
      p.x+=f*(position.z-.5)*3.;
      p.z+=f*position.y;
      vec4 mv=modelViewMatrix*vec4(p,1.);
      gl_Position=projectionMatrix*mv;
      gl_PointSize=clamp(px*(.18+f*1.62)/-mv.z,1.,260.);
      alpha=f*f*.045*(1.-smoothstep(.72,1.,f));
    }`,`varying float alpha;
    void main(){gl_FragColor=vec4(.3,.89,1.,alpha*(1.-smoothstep(.04,.5,length(gl_PointCoord-.5))));}
    `,add),2)
  koi()
}

// A school of goldfish swims upstream through the air, weaving in and
// out of the largest ribbon. Use the derivative of the arc as a local frame.
function koi(){
  const fish=[]
  for(let i=0;i<17;i++){
    const a=R(0,TAU),scale=R(.38,.96),offset=rand()
    function addPart(g,type){
      const ps=g.attributes.position
      for(let j=0;j<g.index.count;j++){
        const k=g.index.getX(j)
        fish.push([ps.getX(k),ps.getY(k),ps.getZ(k),a,scale,offset,type])
      }
      g.dispose()
    }
    addPart(grid(15,10,(u,v)=>{
      const r=sin(Math.PI*u)**.66*(1-u*.58)
      return [u-.5,.19*cos(v*TAU)*r,.14*sin(v*TAU)*r]
    }),0)
    for(const s of [-1,1]){
      addPart(grid(5,2,(u,v)=>[.39+u*(.29+v*.17),s*(u*v*.24+u*.025),0]),1)
      addPart(grid(4,2,(u,v)=>[-.12+u*.32,-u*v*.14,s*(.064+.21*u-.08*u*v)]),1)
    }
  }
  const g=new T.BufferGeometry()
  attribute(g,'position',fish.flatMap(p=>p.slice(0,3)))
  attribute(g,'data',fish.flatMap(p=>p.slice(3)),4)
  mesh(whale,g,shader(`
    attribute vec4 data;
    varying vec4 pigment;
    vec3 stream(float a, float h){
      float r=.76+.54*sin(PI*h)+focus.y*.33;
      return vec3(.55+r*cos(a)+2.8*h*h*h,1.27-h*5.7,1.71+1.6*h+sin(a)*r*.62);
    }
    void main(){
      float h=fract(data.z-t*(.053+data.y*.027));
      float a=data.x+8.*h+t*.33;
      vec3 dir=normalize(stream(a+.012,h+.0015)-stream(a,h));
      vec3 side=normalize(cross(vec3(0.,1.,0.),dir));
      vec3 top=normalize(cross(dir,side));
      vec3 p=position;
      p.z+=sin(t*12.+p.x*5.+data.x)*.21*max(0.,p.x+.12);
      float sc=(.58+.33*focus.y)*data.y*pow(sin(h*PI),.64);
      vec3 pos=stream(a,h)+sc*mat3(dir,top,side)*p;
      pigment=vec4(position.xy,data.w,data.x);
      gl_Position=projectionMatrix*modelViewMatrix*vec4(pos,1.);
    }`,`
    varying vec4 pigment;
    void main(){
      vec2 p=pigment.xy;
      float spot=noise2(p*8.+pigment.w*12.);
      vec3 c=mix(vec3(1.,.28,.008),vec3(1.,.91,.68),smoothstep(.47,.59,spot)+.32*pigment.z);
      c*=.93+1.8*p.y;
      c*=smoothstep(.012,.036,length(p-vec2(-.34,.024)));
      gl_FragColor=vec4(c,1.);
    }`,{side:T.DoubleSide}))
}
