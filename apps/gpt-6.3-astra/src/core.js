import * as T from 'three'

let seed = 24031
export const rand = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296
export const between = (lo, hi) => lo + (hi - lo) * rand()
export const vec = (x,y,z) => new T.Vector3(x,y,z)
export const TAU = Math.PI * 2
export const { sin, cos, pow, exp, sqrt, abs, max, min } = Math
export const rgb = hex => [(hex >> 16)/255, (hex >> 8 & 255)/255, (hex & 255)/255]
export const scene = new T.Scene()
export const whale = new T.Group()
scene.add(whale)
export const camera = new T.PerspectiveCamera(36,1,.04,380)
export const renderer = new T.WebGLRenderer({canvas: document.querySelector('canvas'), powerPreference:'high-performance'})
const noise = new Uint8Array(256*256*4)
for(let i=0;i<noise.length;i+=4) noise[i] = rand()*256
for(let i=0;i<65536;i++) {
  noise[i*4+1] = noise[(((i+37)&255)+((((i>>8)+17)&255)<<8))*4]
}
const tex = new T.DataTexture(noise,256,256)
tex.minFilter = tex.magFilter = T.LinearFilter
tex.wrapS = tex.wrapT = T.RepeatWrapping
tex.needsUpdate = true
export const globals = {
  t: {value:0}, field: {value:tex}, px: {value:1}, focus: {value:new T.Vector4()},
  surge: {value:0}, aspect: {value:1}
}
export const common = /* glsl */`
uniform float t, px, aspect, surge;
uniform vec4 focus;
uniform sampler2D field;
#define PI 3.14159265
#define TAU 6.28318531
float sat(float v){return clamp(v,0.,1.);}
float sq(float v){return v*v;}
float hash(vec2 p) {
  vec3 q = fract(p.xyx*vec3(.1031,.103,.0973));
  q += dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float noise2(vec2 p) {
  vec2 i=floor(p),f=fract(p);
  return texture2D(field,(i+f*f*(3.-2.*f)+.5)/256.).r;
}
float noise3(vec3 p) {
  vec3 i=floor(p),f=fract(p);
  f=f*f*(3.-2.*f);
  vec2 r=texture2D(field,(i.xy+vec2(37.,17.)*i.z+f.xy+.5)/256.).rg;
  return mix(r.x,r.y,f.z);
}
float fb(vec3 p) {
  return .54*noise3(p)+.27*noise3(p*2.08+13.)+.13*noise3(p*4.25)+.06*noise3(p*8.6);
}
mat2 turn(float a) {float c=cos(a), s=sin(a); return mat2(c,s,-s,c);}
#ifdef FRAGMENT_STAGE
float edge(float d,float w){return 1.-smoothstep(w,w+fwidth(d),abs(d));}
#endif
`
// A travelling bend runs through the caudal peduncle, flukes and their wake.
export const bend = /* glsl */`
vec3 swim(vec3 p) {
  float k=smoothstep(1.65,7.,p.x);
  float a=sin(1.23*t-p.x*.65);
  p.y+=k*(a*.72+.2*surge);
  p.z+=k*.52*cos(t-p.x*.6);
  p.yz=turn(.135*k*a)*p.yz;
  return p;
}
`
export function shader(vertex, fragment, options={}, uniforms={}) {
  return new T.ShaderMaterial({uniforms:{...globals,...uniforms},
    vertexShader:common+vertex,fragmentShader:'#define FRAGMENT_STAGE\n'+common+fragment,...options})
}
export function mesh(parent, geometry, material, order=0, type=T.Mesh){
  const m = new type(geometry,material)
  parent.add(m)
  m.renderOrder = order
  m.frustumCulled = false
  return m
}
export function attribute(g,name,values,n=3) {
  g.setAttribute(name,new T.Float32BufferAttribute(values,n))
}
export function grid(nx,ny,fn){
  const g=new T.PlaneGeometry(1,1,nx,ny)
  const {position,uv}=g.attributes
  for(let i=0; i<position.count; i++){
    const p=fn(uv.getX(i),uv.getY(i))
    position.setXYZ(i,...p)
  }
  g.computeVertexNormals()
  return g
}
export const glass={transparent:true,depthWrite:false,side:T.DoubleSide,forceSinglePass:true}
export const add={...glass,blending:T.AdditiveBlending}
export function points(parent,n,init,mat,order){
  const g=new T.BufferGeometry(), vertices=[], seeds=[]
  for(let i=0;i<n;i++){
    const [x,y,z,...data]=init(i)
    vertices.push(x,y,z)
    seeds.push(...data)
  }
  attribute(g,'position',vertices)
  if (seeds.length) attribute(g,'data',seeds,seeds.length/n)
  return mesh(parent,g,mat,order,T.Points)
}
export function release(){
  const resources = new Set([tex])
  scene.traverse(o=>{ if(o.geometry){resources.add(o.geometry); resources.add(o.material)} })
  for(const res of resources) res.dispose()
  renderer.dispose()
}
