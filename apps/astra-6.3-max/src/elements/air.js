import * as THREE from 'three'

function randomSource() {
  let state = 1799
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

// Cubic easing before the hardware interpolation gives the vapour and
// the fine filaments the same smooth, 3D flow field.
function flowTexture(random) {
  const tile = new Uint8Array(32 ** 3 * 4)
  for (let i = 0; i < tile.length; i++) tile[i] = random() * 256
  const tex = new THREE.Data3DTexture(tile, 32, 32, 32)
  tex.format = THREE.RGBAFormat
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping
  tex.minFilter = tex.magFilter = THREE.LinearFilter
  tex.needsUpdate = true
  return tex
}

const field = /* glsl */ `
  uniform highp sampler3D flow;
  uniform float t;
  vec3 noise3D(vec3 p) {
    vec3 f = fract(p);
    vec3 q = floor(p) + f*f*(3.0 - 2.0*f);
    return texture(flow, (q + .5)/32.).rgb;
  }
`

// Integrate through a sphere in object space. Its boundary is outside the
// density falloff, so the cloud has no hard glass-like surface at the limb.
function mist(uniforms) {
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec3 vPoint, vEye;
      void main() {
        vPoint = position;
        vEye = (inverse(modelViewMatrix) * vec4(0.,0.,0.,1.)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }
    `,
    fragmentShader: /* glsl */ `
      ${field}
      varying vec3 vPoint, vEye;
      void main() {
        vec3 dir = normalize(vPoint - vEye);
        vec3 nearest = vPoint - dot(vPoint,dir)*dir;
        float halfLen = sqrt(max(1.21 - dot(nearest, nearest), 0.));
        float stepSize = halfLen * (2./20.);
        float jitter = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711, .005837))));
        vec3 p = nearest - (halfLen - stepSize*jitter)*dir;
        vec3 col = vec3(0.);
        float transmission = 1.;
        for(int i = 0; i < 20; i++) {
          float angle = 1.8*p.y - .51*t + .4*p.z;
          float cs = cos(angle), sn = sin(angle);
          vec3 q = vec3(mat2(cs,-sn,sn,cs)*p.xz, p.y);
          vec3 warp = noise3D(q*2.1 + vec3(0.,0.,.24*t)) - .5;
          q += .25*warp + .07*(noise3D(q*5.7 - .19*t) - .5);
          q *= vec3(3.,3.,9.);
          float cloud = .69*noise3D(q).r + .31*noise3D(q*2.3).g;
          float r = length(p) + warp.x*.11;
          float shell = smoothstep(.2,.8,r) * (1.-smoothstep(.88,1.055,r));
          float d = smoothstep(.35,.91,cloud);
          float mass = (.125 + shell*1.47)*d*d + .014*shell;
          mass *= 1.-smoothstep(.9,1.08,r);
          vec3 tint = mix(vec3(.29,.22,.59),vec3(.90,.84,1.21),d);
          float light = .81 + .26*p.y - .23*dot(p,dir);
          col += tint * mass * stepSize * transmission * light;
          transmission *= 1.-mass*stepSize;
          p += dir*stepSize;
        }
        gl_FragColor = vec4(col,1.);
      }
    `,
  })
  return new THREE.Mesh(new THREE.SphereGeometry(1.1, 48, 32), material)
}

// Each stream follows a different, undulating latitude. The free ends peel
// away from the core, carrying filaments out past its silhouette.
function streams(uniforms) {
  const bands = [
    // latitude, half-width, radius, brightness
    [-1.12, .29, .96, .88], [-.91, .21, 1, .77], [-.66, .32, .94, 1.15],
    [-.48, .17, 1.01, .85], [-.31, .23, .95, .63], [-.11, .30, 1, 1.13],
    [.09, .18, .99, .75], [.30, .28, .94, .94], [.54, .33, .98, 1.02],
    [.69, .14, 1.02, .81], [.91, .31, .97, .87], [1.13, .22, .95, 1.03],
    [-.72, .12, 1.09, .61], [-.39, .091, 1.16, .55], [.23, .14, 1.12, .64],
    [.55, .12, 1.07, .58], [.89, .07, 1.11, .52],
  ]
  const geometry = new THREE.InstancedBufferGeometry()
  const plane = new THREE.PlaneGeometry(1, 1, 164, 10)
  geometry.setIndex(plane.index)
  geometry.setAttribute('position', plane.attributes.position)
  geometry.setAttribute('band', new THREE.InstancedBufferAttribute(new Float32Array(bands.flat()), 4))
  geometry.instanceCount = bands.length
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    vertexShader: /* glsl */ `
      uniform float t;
      attribute vec4 band;
      varying vec3 vFlow;
      varying float vLight;
      void main() {
        float seed = float(gl_InstanceID) * 2.39996;
        float u = position.x + .5, v = position.y * 2.;
        float outer = step(1.05,band.z);
        float speed = .91 + .23*sin(seed) + .16*outer;
        float a = seed + t*speed + u*(7.6 - 2.6*outer + .6*sin(seed));
        float w = a - .49*t;
        float width = band.y*(1. + .29*sin(w*2. + seed)) * (.34+.66*smoothstep(0.,.26,u));
        float lat = band.x + width*v + .14*sin(w*2. + .5*seed)
                  + .07*sin(w*3. + .45*t + seed) + .19*sin(w + seed);
        float r = band.z + .043*cos(3.*w + seed + v) + .033*cos(w*5. + .3*t)
                + (.13 + .22*outer)*pow(1.-u, 3.) + .085*v;
        vec3 p = r*vec3(sin(a)*cos(lat),sin(lat),cos(a)*cos(lat));
        vec3 eye = (inverse(modelViewMatrix) * vec4(0.,0.,0.,1.)).xyz;
        float facing = dot(normalize(eye - p), normalize(p));
        float sideLight = .3 + .7*smoothstep(-.83,.29,facing);
        vLight = .84 * band.w * sideLight * (1. + .43*pow(1.-abs(facing),3.));
        vFlow = vec3(u, v, seed);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
      }
    `,
    fragmentShader: /* glsl */ `
      ${field}
      varying vec3 vFlow;
      varying float vLight;
      void main() {
        float u = vFlow.x, v = vFlow.y, seed = vFlow.z;
        vec3 base = noise3D(vec3(u*8. + .3*t, v*1.4, seed + .3*t));
        float y = v + .57*(base.r-.5);
        vec3 wave = noise3D(vec3(u*15., y*4., seed - .49*t));
        y += .18*(wave.x-.5);
        float curl = y + .06*sin(21.*u + .75*t + seed);
        vec3 strands = noise3D(vec3(u*13.+t, curl*22., seed + .25*t));
        float brush = smoothstep(.22,.85, .42*wave.y + .32*base.z + .26*strands.x);
        float body = exp2(-5.*y*y) * brush*brush;
        float aa = max(fwidth(curl),.002);
        float line = 1. - smoothstep(.0,.032 + aa,abs(curl));
        line *= .032/(.032 + aa);
        float fade = smoothstep(0.,.29,u)*(1.-smoothstep(.74,1.,u))
                   * (1.-smoothstep(.61,1.,abs(v)));
        float glints = smoothstep(.15,.83,base.g);
        vec3 silk = vec3(.53,.49,.82) * body * (1.1 + .68*strands.z);
        vec3 silver = vec3(1.15,1.13,1.38) * (2.3*line + .34*exp2(-62.*curl*curl))*glints;
        gl_FragColor = vec4((silk + silver) * fade * vLight,1.);
      }
    `,
  })
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.7)
  return new THREE.Mesh(geometry, material)
}

function spray(uniforms, random) {
  const geometry = new THREE.BufferGeometry()
  const seeds = new Float32Array(820 * 3)
  for (let i = 0; i < seeds.length; i++) seeds[i] = random()
  geometry.setAttribute('position', new THREE.BufferAttribute(seeds,3))
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform float t, viewportHeight;
      varying float vBrightness;
      void main() {
        float a = position.x*6.283 + t*(.87 + .29*position.y);
        float lat = (position.y-.5)*2.65 + .22*sin(2.*a-t);
        float r = .98 + .47*pow(position.z,3.);
        vec3 p = r*vec3(sin(a)*cos(lat),sin(lat),cos(a)*cos(lat));
        gl_Position = projectionMatrix*modelViewMatrix*vec4(p,1.);
        float rand = fract(147.*position.y);
        float pixels = .5*viewportHeight*projectionMatrix[1][1]*length(modelMatrix[0].xyz)/gl_Position.w;
        gl_PointSize = clamp(pixels*(.009+.029*pow(rand,5.)), 1.35, 9.);
        vBrightness = (.38 + 1.95*rand*rand)*(.58 + .42*cos(a*3.+position.z*57.));
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vBrightness;
      void main() {
        float d = length(gl_PointCoord - .5);
        gl_FragColor = vec4(vec3(.87,.84,1.15)*vBrightness*exp2(-29.*d*d),1.);
      }
    `,
  })
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.45)
  const dust = new THREE.Points(geometry, material)
  const viewport = new THREE.Vector4()
  dust.onBeforeRender = renderer => {
    uniforms.viewportHeight.value = renderer.getCurrentViewport(viewport).w
  }
  return dust
}

export function createAir() {
  const random = randomSource()
  const group = new THREE.Group()
  const wind = new THREE.Group()
  const uniforms = {
    t: { value: 0 },
    flow: { value: flowTexture(random) },
    viewportHeight: { value: 1000 },
  }
  wind.add(mist(uniforms), streams(uniforms), spray(uniforms, random))
  group.add(wind)
  return {
    group,
    update(time) {
      uniforms.t.value = time
      wind.rotation.set(.16 + Math.sin(.33*time)*.16, 0, .39 + .12*Math.sin(.51*time))
    },
  }
}
