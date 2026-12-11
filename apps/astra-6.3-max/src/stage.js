import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'

// Projected positions are in CSS pixels, with the origin at bottom left.
// The third and fourth components are the apparent radius and light intensity.
const quad = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy,0.,1.);
  }
`
const atmosphere = /* glsl */ `
  uniform vec2 screenSize;
  uniform vec4 orbs[4];
  uniform vec3 glows[4];
  uniform float seconds;
  uniform sampler2D randomTile;
  varying vec2 vUv;

  float noise(vec2 p) {
    return texture(randomTile, (p+.5)/256.).r;
  }

  float cloud(vec2 q){
    mat2 shift = mat2(1.65,1.28,-1.28,1.65);
    float n = noise(q)*.49;
    q = shift*q+12.; n += noise(q)*.26;
    q = shift*q+22.; n += noise(q)*.145;
    q = shift*q+39.; n += noise(q)*.073;
    q = shift*q+4.; n += noise(q)*.032;
    return n;
  }
`

const sky = atmosphere + /* glsl */ `
  void main(){
    vec2 pixel = vUv*screenSize;
    vec2 q = pixel / min(screenSize.x,screenSize.y);
    float billow = cloud(q*5.7 + vec2(.035,.019)*seconds);
    float haze = cloud(q*vec2(11.,16.) + vec2(billow*5.,-seconds*.048));
    float textureMix = .3 + 2.8 * haze*haze;
    vec3 col = vec3(.006,.007,.010) * (.44 + .65*billow);
    for (int i=0; i<4; i++) {
      if (orbs[i].w < .001) continue;
      vec2 p = (pixel-orbs[i].xy) / orbs[i].z;
      float d = dot(p,p);
      float halo = .115*exp2(-2.01*d) + .015*exp2(-.49*d);
      float fog = exp2(-1.04*p.x*p.x-4.*pow(abs(p.y+.58),2.));
      col += glows[i] * orbs[i].w * (halo + .022*fog) * textureMix;
    }
    col *= 1. - .82*dot(vUv-.5,vUv-.5);
    gl_FragColor = vec4(col,1.);
  }
`

// A rough, wet plane catches the light from the rendered objects. Sampling
// their actual colour buffer keeps the reflections in step with the animation.
const reflections = atmosphere + /* glsl */ `
  uniform sampler2D tDiffuse;
  void main() {
    vec2 pixel = vUv*screenSize;
    vec3 col = texture(tDiffuse,vUv).rgb;
    for (int i=0; i<4; i++) {
      if (orbs[i].w < .001) continue;
      vec2 p = (pixel-orbs[i].xy) / orbs[i].z;
      float z = -p.y-1.29;
      if (z < -.38 || z > 1.7 || abs(p.x) > 2.25) continue;
      vec2 q = vec2(p.x*18., z*107.);
      float l = noise(q*0.49 + seconds*.04);
      float m = noise(q*1.35 + l);
      float r = noise(q*3.35);
      float s = noise(q*8.);
      float ridges = l*.22 + m*.27 + r*.29 + s*.22;
      float grain = pow(max(.0, ridges*2.-.27), 3.);
      float depth = z + .08*(l-.5);
      float pool = exp2(-2.*p.x*p.x-27.*depth*depth);
      float fog = exp2(-.96*p.x*p.x-10.*depth*depth);
      float fade = smoothstep(-.26,.04,z) * exp2(-5.4*max(.0,z)) * exp2(-1.12*p.x*p.x);
      float drift = (r*.48+.52*l-.5)*(.46+.58*z);
      vec2 uv = orbs[i].xy + orbs[i].z * vec2(p.x + drift, -.96 + z*2.9 + (m + s - 1.)*.39);
      vec3 mirror = min(texture(tDiffuse, clamp(uv/screenSize,.001,.999)).rgb, vec3(2.8));
      vec3 irradiance = glows[i] * (.012*fog + .103*pool*grain);
      float edge = 1. - smoothstep(.24, .69, z);
      col += orbs[i].w * edge * (irradiance + .24*mirror*fade*(.22+grain));
    }
    gl_FragColor = vec4(col,1.);
  }
`

function makeStars(uniforms) {
  const geo = new THREE.BufferGeometry()
  const data = Float32Array.from({ length: 1700 * 3 }, () => Math.random())
  geo.setAttribute('position', new THREE.BufferAttribute(data, 3))
  const material = new THREE.ShaderMaterial({
    uniforms,
    depthWrite: false,
    depthTest: false,
    transparent: true,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float seconds;
      uniform float density;
      uniform vec2 cursor;
      varying float strength;
      void main(){
        float d = position.z;
        float id = 853.*position.x;
        vec2 st = position.xy + vec2(.009*sin(seconds*.085+id), .0025*seconds) * (.25+d);
        st = fract(st + cursor*.006*d);
        strength = pow(d,4.)*(.46+.33*sin(seconds*.74+id)) * (1.-smoothstep(.59,.91,abs(st.y-.5)*2.));
        gl_Position = vec4(st*2.-1.,.999,1.);
        gl_PointSize = density * (1.3+2.25*d*d);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float strength;
      void main() {
        vec2 p = gl_PointCoord-.5;
        gl_FragColor = vec4(vec3(.46,.51,.63)*strength*exp2(-38.*dot(p,p)),1.);
      }
    `,
  })
  const stars = new THREE.Points(geo, material)
  stars.renderOrder = -2
  stars.frustumCulled = false
  return stars
}

export function createStage(canvas, elements) {
  const renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' })
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.02
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(26, 1, .1, 100)
  camera.position.z = 28
  const tile = new THREE.DataTexture(
    Uint8Array.from({ length: 256*256 }, () => Math.random()*256), 256, 256, THREE.RedFormat,
  )
  tile.wrapS = tile.wrapT = THREE.RepeatWrapping
  tile.magFilter = tile.minFilter = THREE.LinearFilter
  tile.needsUpdate = true
  const uniforms = {
    seconds: { value: 0 },
    density: { value: 1 },
    randomTile: { value: tile },
    screenSize: { value: new THREE.Vector2() },
    cursor: { value: new THREE.Vector2() },
    orbs: { value: elements.map(() => new THREE.Vector4()) },
    glows: { value: elements.map(el => new THREE.Vector3(...el.light)) },
  }
  const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    vertexShader: quad, fragmentShader: sky, uniforms, depthWrite: false, depthTest: false,
  }))
  backdrop.frustumCulled = false
  backdrop.renderOrder = -5
  scene.add(backdrop, makeStars(uniforms))
  elements.forEach(el => scene.add(el.group))

  const composer = new EffectComposer(renderer)
  composer.addPass(new RenderPass(scene, camera))
  composer.addPass(new ShaderPass(new THREE.ShaderMaterial({
    uniforms: { ...uniforms, tDiffuse: { value: null } },
    vertexShader: quad, fragmentShader: reflections, depthTest: false, depthWrite: false,
  })))
  const bloom = new UnrealBloomPass(new THREE.Vector2(1,1), .106, .28, .92)
  composer.addPass(bloom)
  const output = new OutputPass()
  // Very dark gradients benefit from a little grain after tone mapping.
  output.material.fragmentShader = output.material.fragmentShader.replace(/}\s*$/, `
    float n = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711, .005837))));
    gl_FragColor.rgb += (n-.5) / 170.;
  }`)
  composer.addPass(output)

  let unit
  function resize(w,h,radius) {
    unit = radius
    uniforms.screenSize.value.set(w,h)
    const density = Math.min(devicePixelRatio, 2, Math.sqrt(3200000/(w*h)))
    uniforms.density.value = density
    camera.aspect = w/h
    camera.fov = 2 * Math.atan(.5*h/(radius*camera.position.z)) * 180/Math.PI
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(density)
    renderer.setSize(w,h,false)
    composer.setSize(Math.floor(w*density), Math.floor(h*density))
    bloom.setSize(w*density*.56,h*density*.56)
  }
  const cursor = uniforms.cursor.value
  function draw(time,dt,pointer) {
    const {x:w, y:h} = uniforms.screenSize.value
    uniforms.seconds.value = time
    cursor.lerp(pointer, 1 - Math.exp(-5*dt))
    elements.forEach((el,i) => {
      const {x,y,r,light} = el.pose
      const group = el.group
      const orb = uniforms.orbs.value[i]
      group.visible = r > 1 && x > -r*2 && x < w+r*2 && y > -r*2 && y < h+r*2
      orb.set(x,h-y,r,group.visible ? light : 0)
      if (!group.visible) return
      el.update(time,dt)
      const bob = Math.sin(time*1.1 + i*2.71)*.031
      group.position.set((x-.5*w)/unit,(.5*h-y+r*bob)/unit,0)
      group.scale.setScalar(r*el.size/unit)
      group.rotation.set(el.pitch + .035*cursor.y,el.yaw + .063*cursor.x,0,'YXZ')
    })
    composer.render(dt)
  }
  return { resize, draw }
}
