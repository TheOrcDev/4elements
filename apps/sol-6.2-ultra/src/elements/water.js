import * as THREE from 'three';

const TAU = Math.PI * 2;

const waterVertex = /* glsl */ `
  uniform float uTime;
  uniform float uPool;
  attribute vec2 flow;
  varying vec2 vFlow;
  varying vec3 vLocal;
  varying vec3 vWorld;
  varying vec3 vNormal;
  
  void main() {
    vec3 p = position;
    if (uPool > 0.5) {
      float radius = length(p.xz);
      float ripple = sin(radius * 24.0 - uTime * 3.8 + sin(flow.y * 18.8496));
      float reflected = sin(dot(p.xz, vec2(4.0, -8.0)) + uTime * 2.5);
      p.y += (ripple * 0.018 + reflected * 0.010) * sin(flow.x * 3.1416);
    } else {
      float f = flow.x;
      float top = smoothstep(0.18, 1.0, f);
      float pulse = uTime * 2.2;
      p.x += top * (0.053 * sin(pulse - f * 7.0 + position.z * 2.0)
                  + 0.024 * sin(pulse * 1.8 + position.z * 7.5 + f * 9.0));
      p.y += top * (0.046 * cos(pulse - f * 8.0 + position.z * 2.8)
                  + 0.023 * sin(position.z * 13.0 - uTime * 3.6 + f * 15.0));
      p.z += top * 0.068 * sin(pulse - f * 8.0 + position.z * 3.0);
      p += normal * sin(f * 45.0 - uTime * 4.2 + position.z * 8.0) * (0.006 + top * 0.012);
    }
    vFlow = flow;
    vLocal = p;
    vWorld = (modelMatrix * vec4(p, 1.0)).xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }
`;

const waterFragment = /* glsl */ `
  uniform float uTime;
  uniform float uPool;
  uniform float uFoam;
  varying vec2 vFlow;
  varying vec3 vLocal;
  varying vec3 vWorld;
  varying vec3 vNormal;

  float hash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.11, 0.27, 0.43));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  float noise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i), hash(i + vec3(1.0, 0.0, 0.0)), u.x),
          mix(hash(i + vec3(0.0, 1.0, 0.0)), hash(i + vec3(1.0, 1.0, 0.0)), u.x), u.y),
      mix(mix(hash(i + vec3(0.0, 0.0, 1.0)), hash(i + vec3(1.0, 0.0, 1.0)), u.x),
          mix(hash(i + vec3(0.0, 1.0, 1.0)), hash(i + vec3(1.0, 1.0, 1.0)), u.x), u.y), u.z);
  }

  float layers(vec3 p) {
    return noise(p) * 0.56 + noise(p * 2.1 + 12.6) * 0.29 + noise(p * 4.35) * 0.15;
  }

  vec2 cellHash(vec2 p) {
    return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453);
  }

  float cellEdge(vec2 p) {
    vec2 base = floor(p);
    vec2 f = fract(p);
    float first = 8.0;
    float second = 8.0;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 offset = vec2(float(x), float(y));
        vec2 r = offset + cellHash(base + offset) - f;
        float d = dot(r, r);
        second = min(second, max(first, d));
        first = min(first, d);
      }
    }
    return second - first;
  }

  void main() {
    float path = vFlow.x;
    vec3 flowSpace = vec3(vLocal.z * 7.0, path * 19.0 - uTime * 1.25,
                          (vLocal.x + vLocal.y * 0.46) * 5.2);
    if (uPool > 0.5) flowSpace = vec3(vLocal.xz * 7.5, path * 6.0 - uTime * 0.75);

    float broad = layers(flowSpace * vec3(0.7, 0.45, 0.8));
    float jet = layers(flowSpace + vec3(0.0, broad * 2.7, 0.0));
    float filament = 1.0 - abs(jet * 2.0 - 1.0);
    filament = pow(filament, 7.0);

    vec3 N = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
    vec3 geometric = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
    N = normalize(mix(N, geometric, 0.46));
    vec3 textureNormal = vec3(
      noise(flowSpace * 1.4 + vec3(0.0, 4.5, 0.0)) - 0.5,
      noise(flowSpace * 1.4 + vec3(8.1, 0.0, 0.0)) - 0.5,
      noise(flowSpace * 1.4 + vec3(0.0, 0.0, 5.3)) - 0.5
    );
    N = normalize(N + textureNormal * 0.30);

    vec3 V = normalize(cameraPosition - vWorld);
    vec3 sky = normalize(vec3(-0.46, 0.82, 0.48));
    vec3 rim = normalize(vec3(0.24, 0.69, -0.75));
    vec3 bounce = normalize(vec3(0.9, -0.22, 0.46));
    float diffuse = 0.5 + 0.5 * dot(N, sky);
    float rimLight = max(dot(N, rim), 0.0);
    float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.3);
    float specular = pow(max(dot(N, normalize(V + sky)), 0.0), 92.0);
    float softSpecular = pow(max(dot(N, normalize(V + sky)), 0.0), 17.0);
    float backSpecular = pow(max(dot(N, normalize(V + rim)), 0.0), 44.0);
    float bounceSpecular = pow(max(dot(N, normalize(V + bounce)), 0.0), 31.0);

    float lightThrough = uPool > 0.5 ? 0.24 : smoothstep(0.12, 0.92, path);
    float caustic = smoothstep(0.57, 0.98, filament) * (0.38 + lightThrough * 0.62);
    float depth = clamp(diffuse * 0.60 + lightThrough * 0.30 + broad * 0.16, 0.0, 1.0);
    vec3 color = mix(vec3(0.0018, 0.025, 0.056), vec3(0.011, 0.31, 0.37), depth * depth);
    color += vec3(0.008, 0.23, 0.27) * pow(rimLight, 3.0) * (0.30 + lightThrough * 0.75);
    color += vec3(0.065, 0.43, 0.60) * fresnel * (0.26 + diffuse * 0.74);
    color += vec3(0.019, 0.21, 0.23) * caustic;
    color += vec3(0.79, 1.23, 1.35) * specular * 0.74;
    color += vec3(0.045, 0.22, 0.32) * softSpecular;
    color += vec3(0.19, 0.63, 0.91) * backSpecular * 0.62;
    color += vec3(0.11, 0.31, 0.49) * bounceSpecular * 0.50;

    vec2 foamCoords = vec2(vLocal.z * 15.0, path * 26.0 - uTime * 1.55);
    foamCoords += vec2(broad * 2.2, jet * 2.0);
    float whitewater;
    if (uPool > 0.5) {
      foamCoords = vLocal.xz * 14.0 + vec2(broad * 1.8, jet * 1.7);
      float lines = pow(0.5 + 0.5 * sin(path * 46.0 - uTime * 3.0 + broad * 4.5), 10.0);
      float edge = smoothstep(0.77, 0.98, path) * 0.81;
      float underCrest = exp(-dot(vLocal.xz - vec2(-0.51, 0.25), vLocal.xz - vec2(-0.51, 0.25)) * 5.8);
      whitewater = clamp(edge * broad + lines * 0.23 + underCrest * 0.54, 0.0, 1.0) * 0.77;
    } else {
      float brokenLip = sin(vLocal.z * 19.0 + sin(vLocal.z * 8.0) * 2.4) * 0.052;
      float crest = smoothstep(0.59, 0.98, path + brokenLip + (broad - 0.5) * 0.21);
      float baseFoam = (1.0 - smoothstep(0.0, 0.23, path)) * 0.52;
      whitewater = clamp((crest * (0.38 + broad * 0.86) + baseFoam) * uFoam, 0.0, 1.0);
    }
    float web = 1.0 - smoothstep(0.026, 0.16, cellEdge(foamCoords));
    float froth = smoothstep(0.55, 0.78, broad + web * 0.26);
    float film = whitewater * (0.15 + web * 0.32 + froth * 0.52);
    film = max(film, smoothstep(0.69, 0.97, whitewater + jet * 0.22) * 0.89);
    vec3 foam = mix(vec3(0.16, 0.49, 0.57), vec3(0.91, 1.36, 1.47), diffuse * 0.65 + web * 0.30);
    color = mix(color, foam, min(0.94, film));

    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const sprayVertex = /* glsl */ `
  attribute float aSize;
  attribute float aOpacity;
  varying float vOpacity;

  void main() {
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * view;
    gl_PointSize = clamp(aSize * 9.5 / -view.z, 1.0, 8.0);
    vOpacity = aOpacity;
  }
`;

const sprayFragment = /* glsl */ `
  varying float vOpacity;
  void main() {
    float radius = length(gl_PointCoord - 0.5) * 2.0;
    float body = 1.0 - smoothstep(0.08, 1.0, radius);
    float highlight = 1.0 - smoothstep(0.0, 0.45, length(gl_PointCoord - vec2(0.36, 0.33)));
    gl_FragColor = vec4(vec3(0.36, 0.86, 1.16) * (0.56 + highlight * 0.55), vOpacity * body);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function randomGenerator(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function material(time, pool = 0, foam = 1) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: time, uPool: { value: pool }, uFoam: { value: foam } },
    vertexShader: waterVertex,
    fragmentShader: waterFragment,
    side: THREE.DoubleSide,
  });
}

function poolGeometry(detail) {
  const sides = Math.round(112 * detail);
  const rings = Math.round(39 * detail);
  const points = [];
  const flows = [];
  const triangles = [];

  for (let ring = 0; ring <= rings; ring++) {
    const r = ring / rings;
    for (let j = 0; j < sides; j++) {
      const t = j / sides;
      const theta = TAU * t;
      const coast = 1.24 + 0.055 * Math.sin(theta * 9 + 0.2)
                         + 0.036 * Math.sin(theta * 17 + 1.3);
      const x = r * coast * Math.cos(theta);
      const z = r * coast * Math.sin(theta);
      const surface = 0.079 + 0.081 * Math.exp(-5 * ((x - 0.39) ** 2 + z ** 2));
      const ripples = Math.sin(r * 27 + theta * 3) * Math.sin(Math.PI * r) * 0.025;
      const y = 0.015 + (surface + ripples) * (1 - Math.pow(r, 12));
      points.push(x, y, z);
      flows.push(r, t);
      if (ring === rings) continue;
      const a = ring * sides + j;
      const b = ring * sides + (j + 1) % sides;
      const c = a + sides;
      const d = b + sides;
      triangles.push(a, b, c, b, d, c);
    }
  }

  return surfaceGeometry(points, flows, triangles);
}

function surfaceGeometry(points, flows, triangles) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geo.setAttribute('flow', new THREE.Float32BufferAttribute(flows, 2));
  geo.setIndex(triangles);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  geo.boundingSphere.radius += 0.16;
  return geo;
}

function waveGeometry(profile, detail, phase, fringe = 1) {
  const steps = Math.round(97 * detail);
  const sides = Math.round(54 * detail);
  const spine = new THREE.CatmullRomCurve3(profile.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const body = new THREE.CatmullRomCurve3(profile.map(([, , , width, thickness], i) =>
    new THREE.Vector3(width, thickness, i * 0.2)), false, 'catmullrom', 0.47);
  const points = [];
  const flows = [];
  const triangles = [];

  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const { x: width, y: thickness } = body.getPoint(u);

    for (let j = 0; j < sides; j++) {
      const theta = j / sides * TAU;
      const side = Math.sin(theta);
      const broadening = (0.025 * Math.sin(side * 9 + u * 6 + phase)
                        + 0.017 * Math.sin(side * 19 + phase)) * fringe;
      const taper = u ** 4;
      const shifted = THREE.MathUtils.clamp(u + side * 0.058 * Math.sin(Math.PI * u), 0, 1);
      const center = spine.getPoint(shifted);
      const tangent = spine.getTangent(shifted);
      const n = Math.atan2(tangent.y, tangent.x) + Math.PI / 2;
      const arm = Math.cos(theta) * thickness;
      const ridges = Math.sin(side * 20 + u * 29 + phase) * 0.022 * Math.sin(Math.PI * u);
      const fin = taper * fringe * (Math.sin(side * 8 + phase) * 0.048
                + Math.sin(side * 17 - phase) * 0.047);
      const wing = side * side * (Math.sin(u * 8 + phase) * 0.09 + broadening);
      
      points.push(
        center.x + Math.cos(n) * (arm + ridges) + fin * Math.sin(n),
        center.y + Math.sin(n) * (arm + ridges) + fin + wing,
        center.z + side * (width + broadening) + 0.035 * Math.sin(u * 14 + side * 5 + phase),
      );
      flows.push(u, j / sides);

      if (i === steps) continue;
      const a = i * sides + j;
      const b = i * sides + (j + 1) % sides;
      const c = a + sides;
      const d = b + sides;
      triangles.push(a, b, c, b, d, c);
    }
  }

  const endCenter = points.length / 3;
  const tip = spine.getPoint(1);
  points.push(tip.x, tip.y, tip.z);
  flows.push(1, 0);
  for (let j = 0; j < sides; j++) {
    triangles.push(steps * sides + j, steps * sides + (j + 1) % sides, endCenter);
  }

  return surfaceGeometry(points, flows, triangles);
}

function sprayParticle(random, foam) {
  const crest = random() > (foam ? 0.37 : 0.24);
  const drift = random() - 0.5;
  return {
    phase: random(),
    life: 0.54 + random() * 0.65,
    x: crest ? -0.50 - random() * 0.35 : -0.44 - random() * 0.29,
    y: crest ? 2.24 + random() * 0.44 : 0.07 + random() * 0.16,
    z: drift * (crest ? 1.37 : 0.90),
    vx: crest ? -0.14 - random() * 0.62 : drift * 0.46 + (random() - 0.40) * 1.4,
    vy: crest ? 0.06 + random() * 1.04 : 1.04 + random() * 1.55,
    vz: drift * 0.55 + (random() - 0.49) * 0.53,
    size: foam ? 1.05 + random() * 4.25 : 0.010 + random() ** 1.8 * 0.024,
    strength: 0.27 + random() * 0.64,
  };
}

function createSpray(object, detail) {
  const random = randomGenerator(732791);
  const dropCount = Math.round(105 * detail);
  const mistCount = Math.round(565 * detail);
  const drops = Array.from({ length: dropCount }, () => sprayParticle(random, false));
  const mist = Array.from({ length: mistCount }, () => sprayParticle(random, true));
  const dropMaterial = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#7dd8ed'),
    metalness: 0.22,
    roughness: 0.17,
    clearcoat: 1,
    clearcoatRoughness: 0.13,
    emissive: new THREE.Color('#205968'),
    emissiveIntensity: 0.75,
  });
  const dropMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), dropMaterial, dropCount);
  dropMesh.name = 'Ballistic water droplets';
  dropMesh.frustumCulled = false;
  dropMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  object.add(dropMesh);

  const positions = new Float32Array(mistCount * 3);
  const opacities = new Float32Array(mistCount);
  const mistGeometry = new THREE.BufferGeometry();
  const positionAttribute = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  const opacityAttribute = new THREE.BufferAttribute(opacities, 1).setUsage(THREE.DynamicDrawUsage);
  mistGeometry.setAttribute('position', positionAttribute);
  mistGeometry.setAttribute('aOpacity', opacityAttribute);
  mistGeometry.setAttribute('aSize', new THREE.Float32BufferAttribute(mist.map(p => p.size), 1));
  const mistCloud = new THREE.Points(mistGeometry, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: sprayVertex,
    fragmentShader: sprayFragment,
  }));
  mistCloud.frustumCulled = false;
  mistCloud.name = 'Crest and impact spray';
  object.add(mistCloud);

  const dummy = new THREE.Object3D();
  const direction = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  return time => {
    for (let i = 0; i < dropCount; i++) {
      const p = drops[i];
      const progress = (time / p.life + p.phase) % 1;
      const age = progress * p.life;
      const verticalSpeed = p.vy - 4.9 * age;
      dummy.position.set(p.x + p.vx * age, p.y + p.vy * age - 2.45 * age * age, p.z + p.vz * age);
      const envelope = Math.min(progress * 10, (1 - progress) * 5, Math.max(0, dummy.position.y * 9), 1);
      const r = p.size * envelope;
      direction.set(p.vx, verticalSpeed, p.vz).normalize();
      dummy.quaternion.setFromUnitVectors(up, direction);
      dummy.scale.set(r, r * (1.19 + Math.abs(verticalSpeed) * 0.35), r);
      dummy.updateMatrix();
      dropMesh.setMatrixAt(i, dummy.matrix);
    }

    for (let i = 0; i < mistCount; i++) {
      const p = mist[i];
      const progress = (time / p.life + p.phase) % 1;
      const age = progress * p.life;
      const y = p.y + age * p.vy - age * age * 2.37;
      positions[i * 3] = p.x + p.vx * age;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = p.z + p.vz * age;
      const fade = Math.min(progress * 10, (1 - progress) * 3, y * 8);
      opacities[i] = Math.max(0, fade) * p.strength;
    }

    dropMesh.instanceMatrix.needsUpdate = true;
    positionAttribute.needsUpdate = true;
    opacityAttribute.needsUpdate = true;
  };
}

export function createWater({ quality = 1 } = {}) {
  const object = new THREE.Group();
  object.name = 'Water';
  const detail = THREE.MathUtils.clamp(quality, 0.50, 1.25);
  const time = { value: 0 };

  const pool = new THREE.Mesh(poolGeometry(detail), material(time, 1));
  pool.name = 'Turbulent run-up';
  object.add(pool);

  const wave = new THREE.Mesh(waveGeometry([
    [ 0.37, -0.29, 0.00, 0.93, 0.61],
    [ 0.64, 0.44, -0.02, 0.82, 0.48],
    [ 0.89, 0.91, -0.08, 0.71, 0.39],
    [ 0.89, 1.48, -0.10, 0.71, 0.31],
    [ 0.68, 2.05, -0.10, 0.77, 0.23],
    [ 0.27, 2.54, -0.05, 0.80, 0.19],
    [-0.23, 2.79,  0.02, 0.77, 0.14],
    [-0.64, 2.67,  0.06, 0.70, 0.108],
    [-0.85, 2.40,  0.10, 0.60, 0.066],
    [-0.82, 2.14,  0.13, 0.46, 0.025],
    [-0.69, 1.98,  0.20, 0.27, 0.002],
  ], detail, 1.3), material(time, 0, 1.13));
  wave.name = 'Breaking wave';
  object.add(wave);

  const backWash = new THREE.Mesh(waveGeometry([
    [ 0.26, -0.24, -0.31, 0.60, 0.36],
    [ 0.55, 0.45, -0.46, 0.42, 0.28],
    [ 0.65, 1.05, -0.63, 0.32, 0.23],
    [ 0.44, 1.60, -0.69, 0.35, 0.15],
    [ 0.02, 2.01, -0.67, 0.33, 0.11],
    [-0.43, 2.17, -0.61, 0.32, 0.067],
    [-0.71, 2.03, -0.56, 0.24, 0.043],
    [-0.76, 1.84, -0.57, 0.10, 0.003],
  ], detail * 0.75, 2.6), material(time, 0, 1.19));
  backWash.name = 'Secondary breaker';
  object.add(backWash);

  const splash = new THREE.Mesh(waveGeometry([
    [-0.41, -0.23, 0.32, 0.57, 0.28],
    [-0.64, 0.26, 0.48, 0.44, 0.20],
    [-0.78, 0.62, 0.53, 0.31, 0.13],
    [-0.70, 0.96, 0.61, 0.23, 0.086],
    [-0.38, 1.12, 0.65, 0.19, 0.053],
    [-0.18, 1.05, 0.62, 0.095, 0.003],
  ], detail * 0.68, 3.8, 0.55), material(time, 0, 1.21));
  splash.name = 'Upward impact splash';
  object.add(splash);

  const animateSpray = createSpray(object, detail);
  function update(seconds) {
    time.value = seconds;
    animateSpray(seconds);
  }
  update(0);

  return { object, update };
}
