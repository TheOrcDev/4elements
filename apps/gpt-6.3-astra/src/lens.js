import * as T from 'three'
import { scene,camera,renderer,globals,shader } from './core.js'

// Colours are authored directly in display space. Keep the four scattered-light
// buffers small and use a separable tent at each octave.
const plane = new T.PlaneGeometry(2,2)
const quad = new T.Mesh(plane)
quad.frustumCulled=false
const ortho = new T.OrthographicCamera(-1,1,1,-1,0,1)
const vertex = 'varying vec2 v; void main(){v=uv; gl_Position=vec4(position.xy,0.,1.);}'
const target = (depthBuffer=false) => new T.WebGLRenderTarget(1,1,{depthBuffer})
const main = target(true)

const levels = Array.from({length:4},()=>[target(),target()])
function pass(material,dest) {
  renderer.setRenderTarget(dest)
  quad.material=material
  renderer.render(quad,ortho)
}
export function bake(w,h,fragment) {
  const rt=target()
  rt.setSize(w,h)
  const mat = shader(vertex, 'varying vec2 v;\n'+fragment)
  pass(mat,rt)
  renderer.setRenderTarget(null)
  mat.dispose()
  return rt
}
const blur=shader(vertex,`
  varying vec2 v;
  uniform sampler2D map;
  uniform vec2 dir;
  uniform bool bright;
  void main(){
    vec3 c = texture2D(map,v).rgb*.228;
    c+=.316*(texture2D(map,v+dir*1.385).rgb+texture2D(map,v-dir*1.385).rgb);
    c+=.07*(texture2D(map,v+dir*3.23).rgb+texture2D(map,v-dir*3.23).rgb);
    if(bright)c *= smoothstep(.72,1.,max(c.r,max(c.b,c.g)))*c;
    gl_FragColor=vec4(c,1.);
  }`,{}, {map:{value:null},dir:{value:new T.Vector2()},bright:{value:false}})
const finish=shader(vertex,`
  varying vec2 v;
  uniform sampler2D base,l0,l1,l2,l3;
  void main(){
    vec3 c=texture2D(base,v).rgb;
    vec3 b=texture2D(l0,v).rgb*.14+texture2D(l1,v).rgb*.22+texture2D(l2,v).rgb*.31+texture2D(l3,v).rgb*.48;
    c+=b*(1.-c)*(.8+surge*.6);
    c=smoothstep(vec3(-.055),vec3(1.07),c)*.46+c*.54;
    float vign=dot(v-.5,v-.5);
    c*=1.-vign*(.68+focus.x*.38);
    c+=vec3(.008,.015,.035)*vign;
    c+=(hash(gl_FragCoord.xy)-.5)*.032;
    gl_FragColor=vec4(c,1.);
  }`,{}, {base:{value:main.texture},...Object.fromEntries(levels.map((pair,i)=>['l'+i,{value:pair[1].texture}]))})
export function size(w,h,quality) {
  main.samples=quality<1 ? 0 : 4
  renderer.setSize(w,h,false)
  globals.px.value=h
  main.setSize(w,h)
  levels.forEach(([a,b],i)=>{
    const d=2<<i
    a.setSize(Math.ceil(w/d),Math.ceil(h/d))
    b.setSize(a.width,a.height)
  })
}
export function draw(){
  renderer.setRenderTarget(main)
  renderer.render(scene,camera)
  let src=main
  for(const [a,b] of levels){
    blur.uniforms.bright.value=src===main
    blur.uniforms.map.value=src.texture
    blur.uniforms.dir.value.set(.82/a.width,0)
    pass(blur,a)
    blur.uniforms.bright.value=false
    blur.uniforms.map.value=a.texture
    blur.uniforms.dir.value.set(0,.82/b.height)
    pass(blur,b)
    src=b
  }
  pass(finish,null)
}
export function disposeLens(){
  for(const resource of [main,...levels.flat(),plane,blur,finish])resource.dispose()
}
