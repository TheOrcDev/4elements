import * as T from 'three'
import {renderer,whale,mesh,shader,attribute,points,between as R,rand,vec,TAU,sin,cos,sqrt,rgb,glass} from './core.js'

// A local orthographic depth bake lets the canopy shade the meadow and
// the mountain terraces. No shadow pass is needed during the animation.
const lightMatrix=new T.Matrix4()
const shadeMap=new T.WebGLRenderTarget(1024,1024)
function bakeShade(geometry){
  const sun=new T.OrthographicCamera(-4,4,4,-4,.1,17)
  sun.position.set(-4.3,9.3,2.9)
  sun.lookAt(0,1.9,0)
  sun.updateMatrixWorld()
  lightMatrix.multiplyMatrices(sun.projectionMatrix,sun.matrixWorldInverse)
  const mat=new T.ShaderMaterial({
    vertexShader:'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'void main(){gl_FragColor=vec4(vec3(gl_FragCoord.z),1.);}',
    side:T.DoubleSide
  })
  renderer.setRenderTarget(shadeMap)
  renderer.setClearColor(0xffffff)
  renderer.render(new T.Mesh(geometry,mat),sun)
  renderer.setClearColor(0x000000)
  renderer.setRenderTarget(null)
  mat.dispose()
}

// Build the entire forest and its geology in one static batch. The last
// attribute is wind exposure for foliage or an orbit index on loose boulders.
const stone = shader(`
  attribute vec3 pigment;
  attribute float wind;
  varying vec3 base,local;
  varying float kind;
  void main(){
    base=pigment;
    local=position;
    kind=wind;
    vec3 p=position;
    float breeze=sin(t*1.65+p.x*4.+p.y*2.)+.5*sin(p.z*7.-t*3.);
    if(wind>0.){
      p.x+=wind*(.034*breeze+.06*surge);
      p.y+=wind*.02*sin(t*3.+position.x*5.);
    }
    if(wind< -1.){
      p.y+=.12*sin(t+wind)+focus.z*(.25+.27*cos(t+wind));
      p.x+=.12*sin(t*.4-wind);
    }
    gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
  }`,`
  varying vec3 base,local;
  varying float kind;
  uniform mat4 lightMatrix;
  uniform sampler2D shadeMap;
  float canopy(){
    vec3 uv=(lightMatrix*vec4(local,1.)).xyz*.5+.5;
    float sum=0.;
    for(int i=0;i<8;i++){
      float a=float(i)*2.4;
      vec2 offset=vec2(cos(a),sin(a))*float(i)*.00072;
      sum+=smoothstep(.003,.011,uv.z-texture2D(shadeMap,uv.xy+offset).r);
    }
    return sum*.125;
  }
  void main(){
    vec3 N=normalize(cross(dFdx(local),dFdy(local)));
    vec3 L=normalize(vec3(-.72,.89,.23));
    float l=dot(N,L)*.48+.52;
    float grain=noise3(local*120.);
    float n=fb(local*8.);
    vec3 c=base;
    float oc=smoothstep(.57,2.52,local.y);
    if(kind<-.1){
      float layer=local.y*9.+local.x*2.7+sin(local.x*3.)*.45+n*1.4;
      float cracks=abs(fract(layer)-.5);
      float vein=1.-smoothstep(.0,.075,cracks);
      float moss=smoothstep(.52,.61,N.y*.46+n*.67+local.y*.029);
      c=mix(c,vec3(.105,.32,.115)+vec3(.29,.26,.014)*n,moss);
      c*=.64+.43*n+floor(fract(layer)*3.)*.086-vein*.36;
      c+=vec3(.9,.48,.14)*vein*smoothstep(.53,.71,n)*(.39+focus.z+surge);
    }
    float shade=canopy();
    float dim=1.-shade*(kind>.5?.46:.68);
    vec3 sun=vec3(1.24,1.09,.75)*l*dim;
    c*=(vec3(.28,.39,.61)+sun)*(.5+.5*oc)*(.75+.4*n+.26*(grain-.5));
    c+=vec3(.025,.056,.095)*(1.-l);
    c+=vec3(.31,.18,.04)*pow(l,6.)*oc*dim;
    c+=vec3(.04,.31,.32)*exp(-abs(local.x-.48)*4.)*max(0.,local.z-.74);
    if(kind==.0){
      float bark=noise3(local*vec3(68.,7.,68.));
      c*=.81+.42*bark;
      c+=vec3(1.,.4,.04)*surge*smoothstep(.64,.8,bark);
    }
    gl_FragColor=vec4(c,1.);
  }`,{side:T.DoubleSide},{shadeMap:{value:shadeMap.texture},lightMatrix:{value:lightMatrix}})

export function createEarth(){
  const coords=[],colors=[],winds=[]
  function tri(a,b,c,hex,w=0){
    coords.push(...a,...b,...c)
    const col=rgb(hex)
    colors.push(...col,...col,...col)
    winds.push(w,w,w)
  }
  function ring(a,b,color,wind){
    for(let i=0;i<a.length;i++){
      const j=(i+1)%a.length
      tri(a[i],a[j],b[i],color,wind)
      tri(b[i],a[j],b[j],color,wind)
    }
  }
  function rock(x,y,z,rx,ry,rz,float=-.5){
    const n=8
    const color=[0x3d4149,0x443d40,0x60585a,0x485156,0x715850][Math.floor(rand()*5)]
    let last
    const drift=R(-.26,.26)
    const profile=Array.from({length:n},()=>R(.78,1.21))
    for(const [h,r] of [[-.08,.05],[.02,.74],[.45,1],[.81,.91],[.98,.65],[1,.02]]){
      const tier=profile.map((o,i)=>{
        const a=i*TAU/n+drift
        return [x+rx*(cos(a)*r*o+h*drift),y+(h+R(-.038,.038)*r)*ry,z+rz*(sin(a)*r*o+.13*h)]
      })
      if(last)ring(last,tier,h===1&&float> -1?0x609032:color,float)
      last=tier
    }
  }
  function pine(x,y,z,h){
    const color=[0x133731,0x235039,0x276045,0x315e38,0x3f712e][Math.floor(rand()*5)]
    tri([x-h*.023,y,z],[x+h*.023,y,z],[x,y+h,z],0x3b2420)
    for(let j=0;j<5;j++){
      const radius=h*(1-j*.15)*R(.14,.28)
      const tip=[x,y+h*(.56+.115*j),z]
      for(let i=0;i<9;i++){
        const a=i*TAU/9+j
        function pt(angle){
          return [x+cos(angle)*radius,y+h*(.12+j*.146+R(-.07,.05)),z+sin(angle)*radius]
        }
        tri(tip,pt(a),pt(a+.78),color,.04+j*.046)
      }
    }
  }
  function grass(x,y,z,h){
    const col=rand()>.5?0x80952e:0xc2b847
    tri([x-.012,y,z],[x+.013,y,z],[x+h*.32,y+h,z+.024],col,.25)
  }
  function mesa(x,y,z,w,h,d,count){
    rock(x,y-h,z,w,h,d)
    for(let i=0;i<count;i++){
      const a=i*2.4,r=sqrt(rand())*.66
      const u=x+w*cos(a)*r,v=z+d*sin(a)*r
      if(i<count*.09)pine(u,y-.065,v,R(.17,.56))
      else grass(u,y-.04,v,R(.048,.15))
    }
  }
  // The main watershed, the two crags and scattered foothills.
  mesa(-.45,2.02,-.16,1.57,1.1,1.28,360)
  mesa(-1.39,1.86,.34,.97,.72,.84,168)
  mesa(.73,1.56,.04,1.12,1.15,1.46,186)
  mesa(1.32,1.52,.62,.65,1.13,.86,137)
  mesa(-.51,1.84,.93,.58,1.06,.59,97)
  mesa(2.03,1.02,-.26,.87,1.23,.87,138)
  mesa(-.62,2.26,-.1,.93,1.,.82,122)
  mesa(1.17,2.26,-.77,.58,1.78,.65,52)
  for(let i=0;i<84;i++){
    const x=R(-2.39,2.52),z=R(-1.02,1.07)
    if(z>.06&&x>-.17&&x<1.17)continue
    const y=1.69-.12*x-.099*x*x-.27*z+R(-.13,.23)+.97*Math.max(0,-z)
    const h=R(.35,1.2)+Math.max(0,-z)*.82
    const w=R(.14,.42)
    rock(x,y-h,z,w,h,w*.85)
    if(rand()<.74)pine(x,y-.04,z,R(.18,.68))
  }
  for(let i=0;i<64;i++){
    const x=R(-2.1,2.42),z=R(-1.05,1)
    if(z>.0&&x>-.18&&x<1.02)continue
    const y=1.45-x*.18-z*.29
    rock(x,y-.46,z,.23,.53,.27)
  }
  for(let i=0;i<22;i++){
    const x=rand()<.52?R(2.,3.7):R(-2.85,-1.62)
    const r=R(.027,.14),h=R(.16,.88)
    rock(x,1.31-x*.22+h,R(-1.8,-.4),r,r*1.66,r,-2-i)
  }

  // Twisted copperwood. Tapered cross sections follow each branch tangent.
  function limb(path,radius,w=0){
    const curve=new T.CatmullRomCurve3(path.map(p=>vec(...p)))
    let last
    for(let i=0;i<=12;i++){
      const u=i/12
      const p=curve.getPoint(u), dir=curve.getTangent(u)
      const side=dir.clone().cross(vec(0,0,1)).normalize()
      const up=dir.clone().cross(side)
      const r=radius*(1-u*.97)*(1+.12*sin(u*15.))
      const next=Array.from({length:7},(_,k)=>{
        const a=k*TAU/7+u*1.5
        return p.clone().addScaledVector(side,r*cos(a)).addScaledVector(up,r*sin(a)).toArray()
      })
      if(last)ring(last,next,0x472022,w)
      last=next
    }
  }
  const base=[-.49,1.83,.1]
  limb([base,[-.73,2.67,.12],[-.43,3.04,.02],[-.36,3.48,.06],[.01,3.72,.12],[.78,4.19,.06]],.225)
  for(let i=0;i<12;i++){
    const x=cos(i*2.4),z=sin(i*2.4)
    limb([[-.68,2.64,.12],[-.57+x*.28,2.36,.1+z*.22],[-.5+x*.54,2.07,z*.51],[-.5+x*.78,1.72,z*.74]],.101)
  }
  const crowns=[[-1.78,3.26,.12,.63],[-1.15,3.68,-.12,.85],[-.53,3.48,.46,.54],[.39,4.04,.07,1.04],[1.23,3.81,-.15,.88],[.74,3.42,.51,.76],[1.69,3.6,.12,.55],[-.46,4.03,-.12,.56],[.19,3.32,-.43,.67]]
  for(const [x,y,z,r] of crowns){
    const sx=x<-.7?-.65:-.42,sy=x<-.7?2.77:3.06
    limb([[sx,sy,.06],[sx+(x-sx)*.31,sy+.17,z*.25],[x-.25*(x-sx),y-.33,z*.72],[x,y,z]],.09)
    for(let i=0;i<21;i++){
      const a=i*2.4,s=sqrt(rand())
      const tx=x+cos(a)*s*r,ty=y+.28*r*(1-s*s)+R(-.08,.08),tz=z+sin(a)*s*r*.61
      limb([[x-.25*(x-sx),y-.33,z*.72],[(x+tx)*.5,y-.23,(z+tz)*.5],[tx,ty,tz]],.025,.23)
      // Leaf sprays, warmer at the crown.
      for(let j=0;j<124;j++){
        const dx=R(-1,1),dy=R(-1,1),dz=R(-1,1)
        if(dx*dx+dy*dy+dz*dz>1)continue
        const u=tx+dx*r*.38,v=ty+dy*.19,b=tz+dz*.21
        const h=R(.024,.068)
        const col=[0x7d1124,0xab0b21,0xd9131c,0xf43112,0xff5414,0xff9023][Math.min(5,Math.floor((dy+1)*1.74+rand()*2.46))]
        tri([u-h,v,b],[u,v+h*R(-1,1),b+h],[u+h,v+.028,b-.023],col,.7)
      }
    }
  }
  const g=new T.BufferGeometry()
  attribute(g,'position',coords)
  attribute(g,'pigment',colors)
  attribute(g,'wind',winds,1)
  bakeShade(g)
  mesh(whale,g,stone)
  points(whale,520,()=>[R(-1.6,1.5),R(3.2,4.28),R(-.49,.78),rand(),rand(),rand()],shader(`
    attribute vec3 data; varying float k;
    void main(){
      vec3 p=position;
      float age=fract(data.x+t*(.07+.1*data.y));
      p.x+=age*(3.+data.z*3.+surge);
      p.z+=age*3.*sin(data.z*70.)+.3*sin(t+data.x*23.);
      p.y+=.22*cos(age*21.+data.y*471.)-age*age*3.;
      vec4 mv=modelViewMatrix*vec4(p,1.);
      gl_Position=projectionMatrix*mv;
      gl_PointSize=clamp(px*.014*(2.+sin(t*3.+data.z*55.))/-mv.z,1.,16.);
      k=sin(age*PI);
    }`,`varying float k;void main(){
      vec2 p=gl_PointCoord-.5;
      if(abs(p.x)+abs(p.y)>.5)discard;
      gl_FragColor=vec4(1.,.36,.035,k);
    }`,glass),3)
  return shadeMap
}
