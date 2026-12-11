import * as THREE from 'three'

// A tileable spectrum of capillary waves. Store height and its three derivatives
// together so that the surface, splash and rear interface use the same flow.
function waveVolume() {
  const size = 64
  const samples = new Float32Array(size ** 3)
  const sine = Float32Array.from({ length: size }, (_, i) => Math.sin((i * Math.PI * 2) / size))
  const waves = [
    [2, 4, 1], [1, -3, 5], [-2, 1, 4], [4, 2, -3], [-3, 4, 2], [4, 0, 3],
    [5, -2, 1], [3, 1, 4], [5, 2, 2], [0, -4, 2], [2, -5, -2], [1, 5, 2],
    [-4, 1, 2], [-2, -2, 5], [2, 2, 4], [3, -4, 1],
  ]
  waves.forEach(([a, b, c], k) => {
    let i = 0
    for (let z = 0; z < size; z++) {
      for (let y = 0; y < size; y++) {
        const offset = b * y + c * z + k * k * 7
        for (let x = 0; x < size; x++) samples[i++] += sine[(a * x + offset) & 63] * 0.1
      }
    }
  })
  const data = new Uint8Array(samples.length * 4)
  const value = (x, y, z) => samples[(x & 63) + ((y & 63) << 6) + ((z & 63) << 12)]
  const pack = (v) => Math.round(127.5 + 127.5 * THREE.MathUtils.clamp(v, -1, 1))
  let i = 0
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        data[i++] = pack((value(x + 1, y, z) - value(x - 1, y, z)) * 1.6)
        data[i++] = pack((value(x, y + 1, z) - value(x, y - 1, z)) * 1.6)
        data[i++] = pack((value(x, y, z + 1) - value(x, y, z - 1)) * 1.6)
        data[i++] = pack(value(x, y, z))
      }
    }
  }
  const map = new THREE.Data3DTexture(data, size, size, size)
  map.wrapS = map.wrapT = map.wrapR = THREE.RepeatWrapping
  map.magFilter = map.minFilter = THREE.LinearFilter
  map.format = THREE.RGBAFormat
  map.needsUpdate = true
  return map
}

const common = /* glsl */ `
  uniform highp sampler3D waves;
  uniform float t;
  varying vec3 vEye;
  varying vec3 vPosition;
  varying vec3 vNormal;

  vec4 sampleWave(vec3 p) {
    return texture(waves, p) * 2.0 - 1.0;
  }
  mat3 flow(vec3 p) {
    float a = 0.59 * p.y + 0.23 * t;
    float c = cos(a), s = sin(a);
    return mat3(c, -0.24, s, 0., 1.07, 0., -s, 0., c);
  }
  vec3 gradient(vec3 p, mat3 basis, vec3 g) {
    vec3 n = g * basis;
    n.y += 0.59 * dot(n.xz, vec2(-p.z,p.x));
    return n;
  }
`

const vertexShader = common + /* glsl */ `
  #ifdef SPRAY
    attribute vec4 flight;
  #endif

  void main() {
    vec3 p = position;
    vec3 n = normal;
    #ifdef SPRAY
      float age = fract(t * flight.w + 137.0 * flight.w);
      float u = age * 2.0 - 1.0;
      float radius = 1.0 - u * u;
      vec3 anchor = instanceMatrix[3].xyz;
      vec3 axis = normalize(anchor);
      vec3 path = anchor + flight.xyz * u + axis * (0.25 * radius - 0.17);
      path.y += 0.14 * radius;
      p = path + mat3(instanceMatrix) * position * radius;
      mat3 m = mat3(instanceMatrix);
      vec3 scaleSquared = vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2]));
      n = normalize(m * (normal / scaleSquared));
      vPosition = n;
    #else
      vec3 axis = normalize(p);
      mat3 basis = flow(p);
      vec3 q = basis * p;
      vec4 a = sampleWave(q * 0.143 + vec3(0., 0.035*t, 0.009*t));
      vec4 b = sampleWave(q * 0.286 + vec3(0.13, -0.05*t, 0.25));
      vec4 c = sampleWave(q * 0.558 + vec3(0.62, 0.02, -0.094*t));
      vec4 d = sampleWave(q * 1.124 + vec3(-0.15*t, -0.04*t, 0.6));
      vec4 heights = vec4(0.149,0.085,0.036,0.014);
      float h = dot(heights, vec4(a.w,b.w,c.w,d.w));
      vec3 g = 20.0 * (a.xyz*0.143*heights.x + b.xyz*0.286*heights.y
                     + c.xyz*0.558*heights.z + d.xyz*1.124*heights.w);
      g = gradient(p, basis, g);
      #ifdef SHEET
        p += axis*h + .074*a.xyz + .047*b.xyz;
      #else
        p += axis*h;
      #endif
      n = normalize(n - dot(n,axis) * (g - n * dot(n,g)));
      vPosition = position;
    #endif
    vNormal = n;
    vec4 mv = modelViewMatrix * vec4(p,1.);
    vEye = mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`

const fragmentShader = common + /* glsl */ `
  uniform mat3 normalMatrix;

  // Long photographic strip lights in a dark studio. The narrow, bright edges
  // are intentionally HDR so the tiny ripples can catch sharp glints.
  vec3 studio(vec3 r) {
    float key = abs(dot(r,vec3(-0.30,0.93,0.21))-0.54);
    float edge = abs(dot(r,vec3(0.83,0.42,-0.36))+0.61);
    float floorLight = abs(r.y + 0.74 - 0.18*r.x);
    vec3 radiance = vec3(0.014,0.10,0.21) * (0.6 + 0.5*r.y);
    radiance += vec3(0.47,0.85,1.0) * (1.8*exp2(-13.*key)+27.*exp2(-91.*key));
    radiance += vec3(0.38,0.78,1.0) * (1.9*exp2(-12.*edge)+24.*exp2(-117.*edge));
    radiance += vec3(0.14,0.58,1.0) * 12.0 * exp2(-34.*floorLight);
    radiance += vec3(38.,48.,55.) * exp2(58.*(dot(r,vec3(.76,.60,.25))-1.0));
    return radiance;
  }

  void main() {
    vec3 i = normalize(vEye);
    vec3 n = normalize(vNormal);
    #ifdef SHEET
      vec3 face = normalize(cross(dFdx(vEye),dFdy(vEye)));
      n = normalize(mix(n, transpose(normalMatrix / length(normalMatrix[0])) * face, .62));
    #endif
    vec3 axis = normalize(vPosition);
    #ifndef SPRAY
      mat3 basis = flow(vPosition);
      vec3 q = basis * vPosition;
      vec3 ripple = sampleWave(q * 2.15 + vec3(0.,.16*t,.23)).xyz * .163;
      ripple += sampleWave(q * 4.65 + vec3(-.25*t,0.,.39)).xyz * .075;
      vec3 g = gradient(vPosition,basis,ripple);
      n = normalize(n - g + n * dot(n,g));
    #endif

    mat3 orientation = normalMatrix / length(normalMatrix[0]);
    vec3 N = normalize(orientation * n);
    N = faceforward(N, i, N);
    float facing = clamp(dot(-i,N),0.0,1.0);
    float fresnel = 0.022 + 0.978 * pow(1.0-facing,5.0);
    vec3 reflected = studio(reflect(i,N));
    vec3 ray = refract(i,N,0.75019);

    // Follow the transmitted ray to the opposite face, where the flowing
    // rear normal can refract it out or cause total internal reflection.
    vec3 radial = normalize(orientation * axis);
    float depth = max(-2.0*dot(radial,ray),0.0);
    vec3 rear = normalize(radial + depth * ray);
    #ifndef SPRAY
      vec3 local = rear * orientation;
      mat3 backBasis = flow(local);
      vec3 lookup = backBasis * local;
      vec3 slopes = sampleWave(lookup * 0.226 + vec3(0., .054*t, .09)).xyz * .8;
      slopes += sampleWave(lookup * 0.643 - vec3(.06*t,0.,.1)).xyz * .45;
      vec3 bend = orientation * gradient(local,backBasis,slopes);
      rear = normalize(rear - bend + dot(rear,bend)*rear);
    #endif
    float exitCos = max(0.,dot(ray,rear));
    float critical = exitCos * exitCos - 0.437;
    vec3 outRay = refract(ray,-rear,1.333);
    if (critical < 0.) outRay = reflect(ray,rear);
    float transmission = smoothstep(-0.03,0.08,critical);
    float light = dot(outRay,vec3(.44,-.43,-.787));
    float focus = exp2(9.0*(light-1.0));
    float caustic = exp2(-42.0*abs(critical));
    float band = abs(dot(outRay,vec3(.52,-.82,.22))-.17);
    vec3 backlight = vec3(.003,.014,.046) + vec3(.022,.49,1.28)*focus;
    backlight += vec3(.092,.73,1.37) * (exp2(-8.*band) + 3.2*exp2(-78.*band));
    backlight *= .2 + .8 * transmission;
    backlight += vec3(.15,1.08,1.85) * caustic;

    #ifdef SHEET
      depth *= 0.77;
      backlight += vec3(.003,.015,.083);
    #elif defined(SPRAY)
      depth *= 0.25;
      backlight += vec3(.008,.20,.55);
      reflected *= 1.65;
    #endif
    vec3 absorption = exp(-vec3(1.84,.625,.36)*depth);
    vec3 volume = backlight * absorption + vec3(.0005,.005,.021);
    float rim = pow(max(1.-abs(dot(i,radial)),0.),2.3);
    vec3 color = mix(volume, reflected, fresnel);
    color += rim * vec3(.015,.19,.50) + vec3(.003,.046,.09)*(1.-facing);
    gl_FragColor = vec4(color,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

// Sweep a curling lip along the ball. The narrowing tips of the splash
// separate from the surface, then break into airborne droplets.
function crest(start, end, bank, latitude, lift) {
  const sin = Math.sin, cos = Math.cos
  const length = 176, around = 22
  const positions = [], indices = []
  function point(u, v) {
    const a = start + (end - start) * u
    const lobe = Math.pow(sin(Math.PI * u), 1.4)
    const b = (1 + cos(v)) * 0.5
    const torn = Math.pow(Math.max(0, sin(19*a + 3*sin(7*a))), 5)
    const width = .91 + .095*sin(6*a) + .11*cos(11*a) + .23*torn
    const r = .827 + lobe*lift*(.126+.23*b)*width + .016*cos(2*v+17*a)
    const phi = latitude + .085*sin(3*a) + .018*sin(9*a)
              + .16*b*b*lobe + sin(v)*(.128-.08*b) + torn*.048*b
    const theta = a - b*lobe*.11
    const x = r*cos(phi)*cos(theta), y = r*sin(phi), z = r*cos(phi)*sin(theta)
    return new THREE.Vector3(x*cos(bank) - y*sin(bank), y*cos(bank) + x*sin(bank), z)
  }
  for (let j = 0; j <= length; j++) {
    for (let k = 0; k < around; k++) {
      positions.push(...point(j / length, 2*Math.PI*k / around).toArray())
      const a = j * around + k, b = j * around + (k + 1) % around
      if (j < length) indices.push(a,b,a+around, b,b+around,a+around)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return { geometry, lip: u => point(u, 0) }
}

function spray(sheets, material) {
  let seed = 9375
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
  const count = 505
  const geometry = new THREE.SphereGeometry(1,10,7)
  const drops = new THREE.InstancedMesh(geometry,material,count)
  const flight = []
  const transform = new THREE.Object3D()
  for (let j = 0; j < count; j++) {
    const u = random() * .72 + .14
    const sheet = sheets[j % sheets.length]
    const p = sheet.lip(u)
    const tangent = sheet.lip(u-.005).sub(sheet.lip(u+.005)).normalize()
    p.setLength(.998 + random() * .32)
    p.x += (random()-.5)*.33
    p.y += (random()-.5)*.55
    p.z += (random()-.5)*.33
    const speed = .15 + random()*.27
    tangent.multiplyScalar(speed)
    tangent.y -= .09
    const radius = .004 + .026 * Math.pow(random(), 3)
    transform.position.copy(p)
    transform.scale.set(radius,radius,radius*(1.1 + random()*.67))
    transform.lookAt(tangent.clone().add(p))
    transform.updateMatrix()
    drops.setMatrixAt(j,transform.matrix)
    flight.push(tangent.x,tangent.y,tangent.z,random()*.23+.31)
  }
  geometry.setAttribute('flight', new THREE.InstancedBufferAttribute(new Float32Array(flight),4))
  drops.boundingSphere = new THREE.Sphere(new THREE.Vector3(),1.85)
  return drops
}

export function createWater() {
  const group = new THREE.Group()
  const uniforms = { waves: { value: waveVolume() }, t: { value: 0 } }
  const material = defines => new THREE.ShaderMaterial({ uniforms, defines, vertexShader, fragmentShader })
  const core = new THREE.Mesh(new THREE.SphereGeometry(.953,224,144),material({}))
  const sheets = [
    crest(-1.00, 1.37, .92, -.20, 1.20),
    crest(1.38, 4.93, .36, -.23, 1.14),
    crest(-1.62, 1.50, -.36, -.20, .75),
    crest(1.88, 4.87, -.22, .45, .81),
  ]
  const sheetMaterial = material({ SHEET: 1 })
  const body = new THREE.Group()
  body.add(core)
  for (const { geometry } of sheets) body.add(new THREE.Mesh(geometry, sheetMaterial))
  body.add(spray(sheets, material({ SPRAY: 1 })))
  group.add(body)
  return {
    group,
    update(time) {
      uniforms.t.value = time
      body.rotation.y = Math.sin(time*.32)*.36
      body.rotation.x = Math.cos(time*.41)*.074
      body.rotation.z = Math.sin(time*.24)*.16
    },
  }
}
