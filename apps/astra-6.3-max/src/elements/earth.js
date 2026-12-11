import * as THREE from 'three'

const V = THREE.Vector3
const tau = Math.PI * 2
const { smoothstep, lerp } = THREE.MathUtils

// A small tileable 3D field for both the stone carving and the surface shader.
function makeField(random) {
  const size = 64
  const data = Uint8Array.from({ length: size ** 3 }, () => random() * 256)
  const texture = new THREE.Data3DTexture(data, size, size, size)
  texture.format = THREE.RedFormat
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping
  texture.magFilter = texture.minFilter = THREE.LinearFilter
  texture.needsUpdate = true

  function noise(x, y, z) {
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z)
    const a = i & 63, b = (i + 1) & 63
    const c = (j & 63) << 6, d = ((j + 1) & 63) << 6
    const e = (k & 63) << 12, f = ((k + 1) & 63) << 12
    const t = smoothstep(x - i, 0, 1)
    const u = smoothstep(y - j, 0, 1)
    return lerp(
      lerp(lerp(data[e+c+a], data[e+c+b], t), lerp(data[e+d+a], data[e+d+b], t), u),
      lerp(lerp(data[f+c+a], data[f+c+b], t), lerp(data[f+d+a], data[f+d+b], t), u),
      smoothstep(z - k, 0, 1),
    ) / 128 - 1
  }
  return { texture, noise }
}

// The dual of the convex hull of these seeds gives a tiling of the sphere.
// Each polygon becomes a separate solid, leaving deep fissures in between.
function cells(random) {
  const count = 33
  const sites = Array.from({ length: count }, (_, i) => {
    const y = 1 - 2 * (i + 0.5) / count
    const r = Math.sqrt(1 - y * y)
    const a = i * 2.39996323
    const jitter = () => (random() - 0.5) * 0.29
    const center = new V(r * Math.cos(a) + jitter(), y + jitter(), r * Math.sin(a) + jitter()).normalize()
    return { center, corners: [] }
  })
  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      for (let k = j + 1; k < count; k++) {
        const a = sites[i], b = sites[j], c = sites[k]
        const n = new V().subVectors(b.center, a.center).cross(new V().subVectors(c.center, a.center)).normalize()
        if (n.dot(a.center) < 0) n.negate()
        const h = n.dot(a.center) + 1e-6
        if (sites.some(site => n.dot(site.center) > h)) continue
        a.corners.push(n)
        b.corners.push(n)
        c.corners.push(n)
      }
    }
  }
  for (const { center, corners } of sites) {
    const x = new V().crossVectors(center, new V(0, 1, 0)).normalize()
    const y = new V().crossVectors(center, x)
    const angle = p => Math.atan2(p.dot(y), p.dot(x))
    corners.sort((a, b) => angle(a) - angle(b))
  }
  return sites
}

function geometry(positions, details, indices) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setAttribute('detail', new THREE.Float32BufferAttribute(details, 3))
  g.setIndex(indices)
  return g
}

function carve(random, noise) {
  const pos = [], details = [], index = []
  const steps = 15
  const p = new V()
  for (const { center, corners } of cells(random)) {
    const level = 0.925 + 0.079 * random()
    const growth = (random() - 0.52) * 0.65
    const gap = 0.013 + random() * 0.039
    const mineral = random()

    for (let s = 0; s < corners.length; s++) {
      const a = corners[s], b = corners[(s + 1) % corners.length]
      let previous
      for (let row = 0; row <= steps + 2; row++) {
        const m = Math.min(row, steps)
        const side = row - m
        const base = pos.length / 3
        const t = m / steps * (1 - gap) - side * 0.021
        const bevel = smoothstep(t, 0.78, 1)
        for (let j = 0; j <= m; j++) {
          const u = j / steps * (1 - gap - side * 0.021)
          p.copy(center).multiplyScalar(1 - t).addScaledVector(a, t - u).addScaledVector(b, u).normalize()
          const { x, y, z } = p
          // Warp the shared boundary before displacing each stone radially.
          p.x += 0.055 * noise(5*x, 5*y, 5*z) + 0.016 * noise(14*x, 14*y, 14*z)
          p.y += 0.052 * noise(5*x, 5*y, 5*z+14) + 0.017 * noise(14*x, 14*y, 14*z+24)
          p.z += 0.051 * noise(5*x+25, 5*y, 5*z) + 0.017 * noise(14*x+24, 14*y, 14*z)
          p.normalize()

          const ridge = Math.abs(noise(x*6, y*8, z*6+19))
          const grain = noise(x*12, y*23+x*6, z*13)
          const moss = 0.13 + y * 0.68 + growth - bevel * 0.38 - side * 0.42
            + noise(x*3, y*3, z*3+13) * 0.87 + noise(x*8, y*8, z*8+9) * 0.49 + grain * 0.18
          const depth = 0.072 * noise(x*3+8, y*3, z*3) - 0.083 * ridge + 0.038 * grain
            + 0.026 * noise(x*27, y*30, z*27) - 0.041 * bevel
          const radius = level + depth + 0.035 * smoothstep(moss, -0.02, 0.24) - side * 0.135
          const occlusion = smoothstep(radius, 0.64, 1.01) * (1 - bevel * 0.39)
          pos.push(p.x * radius, p.y * radius, p.z * radius)
          details.push(moss, occlusion, mineral)
          if (j === 0) continue
          index.push(previous + j - 1, base + j - 1, base + j)
          if (j < m || side) index.push(previous + j - 1, base + j, previous + j)
        }
        previous = base
      }
    }
  }
  const geo = geometry(pos, details, index)
  geo.computeVertexNormals()
  return geo
}

// Scatter on the actual triangle surfaces so the roots follow every ledge.
function grow(surface, random) {
  const pos = [], details = [], index = []
  const up = new V(0, 1, 0), base = new V(), direction = new V(), lateral = new V()
  const a = new V(), b = new V(), c = new V(), cross = new V()
  const { position, detail } = surface.attributes
  const indices = surface.index.array

  function put(p, hue, height, light) {
    pos.push(p.x, p.y, p.z)
    details.push(hue, height, light)
  }

  function blade(start, length, width, lean, tone, light) {
    const n = pos.length / 3
    const middle = start.clone().addScaledVector(direction, length * 0.58).addScaledVector(lean, length * 0.25)
    const end = start.clone().addScaledVector(direction, length).addScaledVector(lean, length)
    put(start, tone, 0, light)
    put(middle.clone().addScaledVector(lateral, -width), tone, 0.52, light)
    put(middle.addScaledVector(lateral, width), tone, 0.52, light)
    put(end, tone, 1, light)
    index.push(n, n+1, n+2, n+2, n+1, n+3)
  }

  function frond(p, lean, size, light) {
    const start = pos.length / 3
    for (let i = 0; i <= 8; i++) {
      const f = i / 8
      const stem = p.clone().addScaledVector(direction, size * (1.45*f - 0.65*f*f)).addScaledVector(lean, f*size)
      put(stem.clone().addScaledVector(lateral, -0.0016), 0.8, f, light)
      put(stem.clone().addScaledVector(lateral, 0.0016), 0.8, f, light)
      if (i === 0) continue
      const id = start + i * 2
      index.push(id-2, id-1, id, id, id-1, id+1)
    }
    for (let i = 2; i < 16; i++) {
      const f = i / 16
      const length = size * (0.12 + 0.2 * Math.sin(f * Math.PI)) * (1 - 0.54*f)
      const root = p.clone().addScaledVector(direction, size * (1.45*f - 0.65*f*f)).addScaledVector(lean, f*size)
      const axis = lateral.clone().multiplyScalar(i % 2 ? 1 : -1).addScaledVector(lean, 0.64)
      const id = pos.length / 3
      const tone = 0.34 + 0.38 * random()
      put(root, tone, f*0.7, light)
      put(root.clone().addScaledVector(axis, length*0.56).addScaledVector(lean, -0.005), tone, f, light)
      put(root.clone().addScaledVector(axis, length*0.54).addScaledVector(lean, 0.006).addScaledVector(direction, 0.005), tone, f, light)
      put(root.clone().addScaledVector(axis, length), tone, f+0.12, light)
      index.push(id, id+1, id+2, id+2, id+1, id+3)
    }
  }

  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i], ib = indices[i+1], ic = indices[i+2]
    const cover = (detail.getX(ia) + detail.getX(ib) + detail.getX(ic)) / 3
    if (cover < 0.1) continue
    a.fromBufferAttribute(position, ia)
    b.fromBufferAttribute(position, ib).sub(a)
    c.fromBufferAttribute(position, ic).sub(a)
    const area = 0.5 * cross.crossVectors(b, c).length()
    if (cross.normalize().dot(a) < 0.18) continue
    const count = Math.floor(random() + area * 1950 * smoothstep(cover, 0.1, 0.42))
    for (let j = 0; j < count; j++) {
      const u = Math.sqrt(random())
      base.copy(a).addScaledVector(b, u * random()).addScaledVector(c, 1 - u)
      direction.copy(base).normalize().addScaledVector(up, 0.53).normalize()
      const angle = random() * tau
      const lean = new V(Math.cos(angle), random() - 0.5, Math.sin(angle))
      lateral.crossVectors(lean, direction).normalize()
      lean.crossVectors(direction, lateral).normalize().multiplyScalar(0.28 + 0.67 * random())
      const light = (0.45 + random() * 0.81) * detail.getY(ia)
      if (random() < 0.007 && base.y > -0.34) {
        frond(base, lean, 0.112 + random() * 0.125, light * 1.13)
      } else {
        const length = (0.018 + 0.064 * random() ** 2) * (0.98 + base.y * 0.34)
        blade(base, length, 0.002 + 0.005 * random(), lean, random(), light)
      }
    }
  }
  return geometry(pos, details, index)
}

const vertexShader = /* glsl */ `
  attribute vec3 detail;
  uniform float seconds;
  varying vec3 localPos, worldPos, worldNormal, surface;

  void main() {
    mat4 transform = modelMatrix;
    #ifdef USE_INSTANCING
      transform = modelMatrix * instanceMatrix;
    #endif
    vec3 p = position;
    #ifdef FOLIAGE
      float breeze = sin(6.5 * p.x + 2.8 * p.z + seconds * 2.7)
                   + 0.45 * sin(13.0 * p.y - seconds * 4.7);
      p.x += 0.007 * breeze * detail.y * detail.y;
      worldNormal = normalize(mat3(transform) * p);
    #else
      worldNormal = normalize(mat3(transform) * normal);
    #endif
    localPos = p;
    surface = detail;
    worldPos = (transform * vec4(p, 1.)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.);
  }
`

const fragmentShader = /* glsl */ `
  uniform highp sampler3D field;
  varying vec3 localPos, worldPos, worldNormal, surface;
  float fieldAt(vec3 p) {
    return texture(field, (p + 0.5) / 64.0).r * 2.0 - 1.0;
  }

  void main() {
    vec3 n = normalize(worldNormal);
    vec3 eye = normalize(cameraPosition - worldPos);
    vec3 light = normalize(vec3(-0.74, 0.97, 0.56));
    vec3 edge = normalize(vec3(0.74, 0.58, -0.71));
    vec3 col;

    #ifdef FOLIAGE
      float sun = clamp(0.43 + 0.65 * dot(n, light), 0.0, 1.0);
      float rim = max(dot(n, edge), 0.0);
      vec3 leaf = mix(vec3(0.015,0.115,0.013), vec3(0.27,0.52,0.023), surface.x);
      float translucency = abs(dot(normalize(cross(dFdx(worldPos), dFdy(worldPos))), light));
      col = leaf * (0.28 + 1.7 * sun + 1.5 * rim) * (0.34 + 1.25 * surface.y)
          * surface.z * (0.68 + 0.51 * translucency);
      col += vec3(0.20,0.31,0.08) * pow(rim, 2.) * surface.y;
    #else
      // Anisotropic mineral bands, intersected by finer fractures and grit.
      vec3 p = localPos;
      p.y = 1.8 * p.y + 0.43 * p.x + 0.29 * p.z;
      float vein = fieldAt(p * 8.0) * 0.72 + fieldAt(p * 23.0) * 0.48;
      float speck = fieldAt(p * 55.0);
      float detailLevel = 1.0 - smoothstep(0.35, 1.8, length(fwidth(p)) * 65.0);
      float grit = mix(speck, fieldAt(p * 147.0), detailLevel * 0.87);
      float moss = smoothstep(-0.065, 0.12, surface.x + 0.37 * speck + 0.17 * grit);
      vec3 face = normalize(cross(dFdx(worldPos), dFdy(worldPos)));
      vec3 grain = vec3(speck, grit, vein);
      n = normalize(mix(face, n, 0.37 + 0.38 * moss) + grain * 0.42);

      float key = max(0., dot(light,n));
      float rim = max(0., dot(edge,n));
      float fresnel = pow(1.0 - clamp(dot(eye,n), 0., 1.), 3.0);
      float gloss = pow(max(dot(n, normalize(light + eye)), 0.), 16.);
      float occlusion = 0.05 + 0.95 * surface.y;
      float slope = 0.5 + 0.5 * n.y;
      float dust = 0.77 + 0.40 * vein + 0.39 * speck + 0.48 * grit;
      vec3 stone = mix(vec3(0.055,0.052,0.048), vec3(0.22,0.161,0.106), surface.z);
      stone *= mix(0.68, 1., smoothstep(0.0, 0.095, abs(vein + 0.22)));
      stone += vec3(0.12,0.115,0.10) * smoothstep(0.42, 0.61, vein);
      vec3 lichen = mix(vec3(0.013,0.084,0.011), vec3(0.17,0.38,0.017),
                         clamp(0.5 + 0.72 * vein + 0.32 * speck, 0., 1.));
      vec3 albedo = mix(stone, lichen, moss) * max(0.09, dust);
      vec3 ambient = mix(vec3(0.072,0.129,0.089), vec3(0.24,0.32,0.39), slope);
      vec3 sunlight = vec3(2.42,2.34,1.92) * key;
      vec3 backlight = vec3(1.38,2.11,1.69) * rim * (0.5 + 1.7 * fresnel);
      col = albedo * (ambient + sunlight + backlight);
      col += vec3(0.16,0.155,0.11) * gloss * (1.0 - 0.86 * moss);
      col += vec3(0.145,0.29,0.17) * rim * fresnel;
      col *= occlusion * occlusion;
    #endif
    gl_FragColor = vec4(col, 1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

function debris(random, noise, material) {
  const geo = new THREE.IcosahedronGeometry(1, 2)
  const p = geo.attributes.position
  const details = []
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
    const r = 0.9 + noise(x*2, y*2, z*2) * 0.37
    p.setXYZ(i, r*x, r*y, r*z)
    details.push(-1, 0.93, 0.27)
  }
  geo.setAttribute('detail', new THREE.Float32BufferAttribute(details, 3))
  geo.computeVertexNormals()

  const count = 72
  const mesh = new THREE.InstancedMesh(geo, material, count)
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const dummy = new THREE.Object3D()
  const orbit = Array.from({ length: count }, (_, i) => {
    const y = (random() - 0.5) * 1.74
    const radius = 1.16 + random() * 0.24
    const size = i < 13 ? 0.047 + random() * 0.071 : 0.007 + random() * 0.027
    const scale = new V(0.65 + random() * 0.76, 0.52 + random() * 0.63, 1).multiplyScalar(size)
    return { y: y * radius, r: radius * Math.sqrt(1 - y*y), scale,
      phase: tau * random(), speed: 0.085 + random() * 0.12 }
  })
  function update(time) {
    orbit.forEach(({ y, r, scale, phase, speed }, i) => {
      const a = phase + time * speed
      dummy.position.set(r * Math.cos(a), y + Math.sin(phase + time) * 0.034, r * Math.sin(a))
      dummy.rotation.set(phase + time*0.41, i + a*2.7, a*1.6)
      dummy.scale.copy(scale)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    })
    mesh.instanceMatrix.needsUpdate = true
  }
  update(0)
  mesh.boundingSphere = new THREE.Sphere(new V(), 1.64)
  return { mesh, update }
}

export function createEarth() {
  let seed = 1931
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const { texture, noise } = makeField(random)
  const uniforms = { field: { value: texture }, seconds: { value: 0 } }
  const rock = new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, side: THREE.DoubleSide })
  const leaves = new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms,
    side: THREE.DoubleSide, defines: { FOLIAGE: 1 } })
  const terrain = carve(random, noise)
  const rind = new THREE.Mesh(terrain, rock)
  const plants = new THREE.Mesh(grow(terrain, random), leaves)
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.735, 3),
    new THREE.MeshBasicMaterial({ color: 0x0b0906 }))
  const fragments = debris(random, noise, rock)
  const group = new THREE.Group()
  rind.add(plants, core)
  group.add(rind, fragments.mesh)

  return {
    group,
    update(time) {
      uniforms.seconds.value = time
      rind.rotation.set(0.09 * Math.sin(time * 0.19), time * 0.067, -0.1)
      fragments.update(time)
    },
  }
}
