import * as THREE from 'three'

// Tile four octaves in one volume. The offset channels allow each trilinear
// fetch to return an independent vector field as well as a scalar density.
function noiseVolume() {
  const size = 96
  const count = size ** 3
  const data = new Uint8Array(count * 4)
  const field = new Float32Array(count)
  let seed = 41
  for (let cells = 6, amp = 0.62; cells <= 48; cells *= 2, amp *= 0.48) {
    const grid = new Float32Array(cells ** 3)
    for (let i = 0; i < grid.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      grid[i] = seed / 4294967296 - 0.5
    }
    const base = new Int32Array(size)
    const next = new Int32Array(size)
    const blend = new Float32Array(size)
    for (let i = 0; i < size; i++) {
      const t = i * cells / size
      base[i] = Math.floor(t)
      next[i] = (base[i] + 1) % cells
      const f = t - base[i]
      blend[i] = f * f * (3 - 2 * f)
    }
    let i = 0
    for (let z = 0; z < size; z++) {
      for (let y = 0; y < size; y++) {
        const a = (base[z] * cells + base[y]) * cells
        const b = (base[z] * cells + next[y]) * cells
        const c = (next[z] * cells + base[y]) * cells
        const d = (next[z] * cells + next[y]) * cells
        for (let x = 0; x < size; x++) {
          const u = base[x], v = next[x], f = blend[x]
          const p = grid[a + u] * (1 - f) + grid[a + v] * f
          const q = grid[b + u] * (1 - f) + grid[b + v] * f
          const r = grid[c + u] * (1 - f) + grid[c + v] * f
          const s = grid[d + u] * (1 - f) + grid[d + v] * f
          const lo = p * (1 - blend[y]) + q * blend[y]
          const hi = r * (1 - blend[y]) + s * blend[y]
          field[i++] += amp * (lo + (hi - lo) * blend[z])
        }
      }
    }
  }
  const at = (x, y, z) => (((z % size) * size + y % size) * size + x % size) * 4
  let i = 0
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const value = Math.max(0, Math.min(255, 128 + field[i] * 285))
        data[i++ * 4] = value
        data[at(x + 17, y + 85, z + 19) + 1] = value
        data[at(x + 19, y + 71, z + 56) + 2] = value
        data[at(x + 18, y + 64, z + 79) + 3] = value
      }
    }
  }
  const texture = new THREE.Data3DTexture(data, size, size, size)
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping
  texture.minFilter = texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}

const fireVertex = /* glsl */ `
  varying vec3 vPosition;
  varying vec3 vEye;

  void main() {
    vPosition = position;
    vEye = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const fireFragment = /* glsl */ `
  varying vec3 vPosition;
  varying vec3 vEye;
  uniform highp sampler3D uNoise;
  uniform float uTime;

  void main() {
    vec3 ray = normalize(vPosition - vEye);
    vec3 bounds = vec3(1.34, 1.65, 1.34);
    vec3 o = (vEye - vec3(0.0, 0.36, 0.0)) / bounds;
    vec3 d = ray / bounds;
    float a = dot(d, d);
    float b = dot(o, d);
    float h = b * b - a * (dot(o, o) - 1.0);
    if (h <= 0.0) discard;

    float jitter = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584))));
    float stepSize = 2.0 * sqrt(h) / (48.0 * a);
    vec3 p = vEye + ray * ((-b - sqrt(h)) / a + (0.46 + jitter * 0.08) * stepSize);
    float t = uTime;
    vec3 light = vec3(0.0);
    float visibility = 1.0;
    float previous = 0.0;
    float previousValue = 0.0;
    for (int i = 0; i < 48; i++) {
      float rise = smoothstep(-0.25, 1.70, p.y);
      // Successive eddies advect at different speeds, stretching in the plume.
      vec3 flow = p * vec3(0.225, 0.154, 0.225) + vec3(0.024, -0.128, -0.015) * t;
      vec4 eddy = texture(uNoise, flow) - 0.5;
      vec3 q = p + eddy.xyz * vec3(0.61, 0.74, 0.61);
      vec4 curl = texture(uNoise, q * vec3(0.44, 0.22, 0.44) + vec3(0.0, -0.274, 0.032) * t) - 0.5;
      q += curl.xyz * 0.22;
      vec4 wisps = texture(uNoise, q * vec3(1.54, 0.86, 1.54) + vec3(-0.024, -0.913, 0.0) * t) - 0.5;
      float radius = length(p);
      float body = 0.88 - radius;
      float plume = 0.90 - length(p * vec3(1.0, 0.78, 1.0)) - rise * 0.22;
      float fuel = mix(body, plume, smoothstep(0.08, 0.98, p.y));
      fuel += (eddy.w * 0.91 + curl.w * 0.72 + wisps.w * 0.28) * (0.36 + rise * 1.40);
      fuel -= smoothstep(1.35, 1.90, p.y) * 0.55;
      float density = smoothstep(-0.02, 0.13, fuel);
      // Integrate a thin luminous sheet across the interval between samples.
      // A point sample here would flicker whenever a flame crossed a step.
      float flame = curl.x + eddy.x * 0.63 + wisps.z * 0.22;
      float width = 0.028;
      float value = flame * inversesqrt(flame * flame + width * width);
      float sheet = abs(value - previousValue) * width / max(0.00001, abs(flame - previous));
      previousValue = value;
      previous = flame;
      float heat = clamp(fuel * 2.45 + 0.04 + sheet * 0.70 + wisps.x * 0.51, 0.0, 1.0);
      vec3 color = vec3(1.95 * heat + 0.26, 0.37 * heat * heat, 0.011 * heat * heat * heat);
      float alpha = min(1.0, density * stepSize * 5.2);
      float center = 1.0 - smoothstep(0.2, 0.88, radius);
      float contour = abs(radius - 0.814 + eddy.y * 0.31 + curl.z * 0.21 + wisps.w * 0.085);
      float rim = 1.0 - smoothstep(0.0, 0.065, contour);
      color += vec3(0.9, 0.6, 0.056) * center;
      light += visibility * alpha * color * (0.05 + sheet * 5.3 + center * 1.3 + rim * 1.56);
      visibility *= 1.0 - alpha;
      if (visibility < 0.008) break;
      p += ray * stepSize;
    }
    gl_FragColor = vec4(light, 1.0 - visibility);
  }
`

function embers(clock) {
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0,
  ], 3))
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  geometry.instanceCount = 275
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.35, 0), 2.45)
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: clock },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 uvSpark;
      varying float glow;
      void main() {
        float id = float(gl_InstanceID);
        vec4 rand = fract(id * vec4(0.754878, 0.569840, 0.438126, 0.137586));
        float age = fract(rand.z + uTime * (0.32 + rand.w * 0.36));
        float angle = 6.283185 * rand.x + uTime * 0.19;
        float y = mix(-1.04 + rand.y * 1.4, 1.32 + 0.85 * rand.x, age);
        float wave = 6.0 * age + id;
        float r = 0.65 + 0.47 * rand.z + 0.34 * age + 0.14 * sin(wave);
        vec3 p = vec3(cos(angle) * r, y, sin(angle) * r);
        vec4 view = modelViewMatrix * vec4(p, 1.0);
        vec3 tangent = vec3(0.72 * cos(wave) * cos(angle), 1.6, 0.72 * cos(wave) * sin(angle));
        vec2 up = normalize((modelViewMatrix * vec4(tangent, 0.0)).xy);
        vec2 right = vec2(up.y, -up.x);
        float size = (0.014 + 0.029 * rand.y * rand.y) * length(modelMatrix[0].xyz);
        view.xy += size * (right * position.x + up * position.y * (0.95 + 2.3 * rand.w * rand.w));
        gl_Position = projectionMatrix * view;
        uvSpark = position.xy;
        glow = smoothstep(0.0, 0.17, age) * (1.0 - smoothstep(0.54, 1.0, age));
        glow *= (0.68 + 0.32 * sin(id + uTime * 9.0)) * (0.29 + rand.w * 1.65);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 uvSpark;
      varying float glow;
      void main() {
        float r2 = dot(uvSpark, uvSpark);
        vec3 halo = vec3(0.66, 0.054, 0.003) * exp2(-7.0 * r2);
        vec3 hot = vec3(4.5, 1.0, 0.08) * exp2(-56.0 * r2);
        gl_FragColor = vec4((halo + hot) * glow, 1.0);
      }
    `,
  })
  return new THREE.Mesh(geometry, material)
}

export function createFire() {
  const group = new THREE.Group()
  const clock = { value: 0 }
  const volume = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 24).scale(1.36, 1.67, 1.36).translate(0, 0.36, 0),
    new THREE.ShaderMaterial({
      uniforms: { uNoise: { value: noiseVolume() }, uTime: clock },
      vertexShader: fireVertex,
      fragmentShader: fireFragment,
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
    })
  )
  group.add(volume, embers(clock))
  return { group, update(time) { clock.value = time } }
}
