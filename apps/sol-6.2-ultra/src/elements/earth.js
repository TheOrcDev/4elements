import * as THREE from 'three';

const TAU = Math.PI * 2;

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

const stoneColors = [
  '#333733', '#424640', '#4e5249', '#5c6150', '#626052',
  '#3a453f', '#515b52', '#6e6c55', '#777a62',
].map((color) => new THREE.Color(color));
const mossColors = ['#58613a', '#71834b', '#455632', '#8b8c52', '#4d713f']
  .map((color) => new THREE.Color(color));

function rockMaterial() {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.04,
  });

  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vStonePosition;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvStonePosition = transformed;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vStonePosition;

        float stoneHash(vec3 p) {
          p = fract(p * 0.3183099 + vec3(0.17, 0.31, 0.47));
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }

        float stoneNoise(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          vec3 u = f * f * (3.0 - 2.0 * f);
          float low = mix(
            mix(stoneHash(i), stoneHash(i + vec3(1, 0, 0)), u.x),
            mix(stoneHash(i + vec3(0, 1, 0)), stoneHash(i + vec3(1, 1, 0)), u.x), u.y
          );
          float high = mix(
            mix(stoneHash(i + vec3(0, 0, 1)), stoneHash(i + vec3(1, 0, 1)), u.x),
            mix(stoneHash(i + vec3(0, 1, 1)), stoneHash(i + vec3(1, 1, 1)), u.x), u.y
          );
          return mix(low, high, u.z);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 stoneP = vStonePosition;
        float stoneCoarse = stoneNoise(stoneP * 6.4);
        float stoneGrain = stoneNoise(stoneP * 52.0);
        float stoneBedding = stoneP.y + stoneP.x * 0.28 - stoneP.z * 0.13;
        stoneBedding += (stoneCoarse - 0.5) * 0.052;
        float stoneBand = sin(stoneBedding * 81.0 + sin(stoneBedding * 29.0) * 0.91);
        float stoneFineBand = sin(stoneBedding * 191.0 + stoneCoarse * 2.0);
        float stoneSeam = smoothstep(0.70, 0.97, stoneBand);
        float stoneMica = smoothstep(0.88, 0.98, stoneGrain) * (0.4 + 0.6 * stoneSeam);
        float stoneLichen = smoothstep(0.59, 0.82, stoneCoarse) * smoothstep(0.38, 0.76, stoneGrain);
        float stoneHeight = stoneCoarse * 0.005 + stoneGrain * 0.0013 - stoneSeam * 0.0025;
        diffuseColor.rgb *= 0.72 + stoneCoarse * 0.40 + stoneGrain * 0.26
                          + stoneFineBand * 0.06 - stoneSeam * 0.27;
        diffuseColor.rgb += stoneMica * vec3(0.13, 0.122, 0.086);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.27, 0.30, 0.14), stoneLichen * 0.34);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        #ifndef USE_INSTANCING
        vec3 stoneDx = dFdx(-vViewPosition);
        vec3 stoneDy = dFdy(-vViewPosition);
        vec3 stoneX = cross(stoneDy, normal);
        vec3 stoneY = cross(normal, stoneDx);
        float stoneDet = dot(stoneDx, stoneX) * faceDirection;
        vec3 stoneSlope = sign(stoneDet) * (dFdx(stoneHeight) * stoneX + dFdy(stoneHeight) * stoneY);
        normal = normalize(max(abs(stoneDet), 0.0000001) * normal - stoneSlope);
        #endif`);
  };
  material.customProgramCacheKey = () => 'procedural-strata';
  return material;
}

function stoneGeometry({ seed, height, width, depth, profile, leanX = 0, leanZ = 0,
  tilt = 0.1, sides = 11, bandCount = 12, moss = 0.4 }) {
  const random = seededRandom(seed);
  const angleOffset = random() * TAU;
  const corners = Array.from({ length: sides }, (_, index) => ({
    angle: angleOffset + (index + (random() - 0.5) * 0.43) * TAU / sides,
    broadness: 0.78 + random() * 0.36,
    irregularity: random() - 0.5,
  }));
  const rings = [];
  const positions = [];
  const colors = [];

  for (let ringIndex = 0; ringIndex <= bandCount; ringIndex++) {
    const fraction = ringIndex / bandCount;
    const profilePosition = fraction * (profile.length - 1);
    const profileIndex = Math.floor(profilePosition);
    const radius = THREE.MathUtils.lerp(
      profile[profileIndex],
      profile[Math.min(profileIndex + 1, profile.length - 1)],
      profilePosition % 1,
    ) * (ringIndex % 3 === 1 ? 1.045 : 0.965 + random() * 0.055);
    const ring = corners.map(({ angle, broadness, irregularity }) => {
      const crossSection = radius * (broadness + (random() - 0.5) * 0.13);
      const x = Math.cos(angle) * width * crossSection;
      const z = Math.sin(angle) * depth * crossSection;
      const elevation = Math.max(0.012, height * fraction + (x * 0.87 - z * 0.46) * tilt
        + irregularity * height * (ringIndex === bandCount ? 0.19 : 0.052)
        + (random() - 0.5) * height * 0.028);
      return new THREE.Vector3(
        x + fraction * leanX + Math.sin(fraction * 4.7) * width * 0.073,
        elevation,
        z + fraction * leanZ,
      );
    });
    rings.push(ring);
  }

  const edgeA = new THREE.Vector3();
  const edgeB = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const append = (a, b, c, strata, cap) => {
    normal.crossVectors(edgeA.subVectors(b, a), edgeB.subVectors(c, a)).normalize();
    const pigment = stoneColors[strata].clone().multiplyScalar(0.78 + random() * 0.4);
    const greenery = moss * (cap ? 0.63 + random() * 0.37 : Math.max(0, normal.y - 0.13) * 0.78);
    pigment.lerp(mossColors[Math.floor(random() * mossColors.length)], greenery);
    for (const point of [a, b, c]) {
      const shade = 0.86 + Math.min(point.y / height, 1) * 0.22;
      positions.push(point.x, point.y, point.z);
      colors.push(pigment.r * shade, pigment.g * shade, pigment.b * shade);
    }
  };

  for (let ring = 0; ring < bandCount; ring++) {
    const strata = Math.floor(random() * stoneColors.length);
    for (let corner = 0; corner < sides; corner++) {
      const following = (corner + 1) % sides;
      const low = rings[ring];
      const high = rings[ring + 1];
      if ((ring + corner) % 2 === 0) {
        append(low[corner], high[corner], low[following], strata, false);
        append(high[corner], high[following], low[following], strata, false);
      } else {
        append(low[corner], high[corner], high[following], strata, false);
        append(low[corner], high[following], low[following], strata, false);
      }
    }
  }

  const peak = new THREE.Vector3(leanX * 1.13, height * 1.025, leanZ * 0.84);
  const underside = new THREE.Vector3(0, 0, 0);
  for (let corner = 0; corner < sides; corner++) {
    const following = (corner + 1) % sides;
    append(rings[bandCount][corner], peak, rings[bandCount][following], 7, true);
    append(rings[0][corner], rings[0][following], underside, 0, false);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function rubble(object, material, random, quality, ground) {
  const profile = [0.61, 0.91, 0.81, 0.53];
  const transform = new THREE.Object3D();
  for (let kind = 0; kind < 4; kind++) {
    const count = Math.max(9, Math.round(24 * quality));
    const pebbles = new THREE.InstancedMesh(
      stoneGeometry({ seed: 172 + kind * 30, height: 1, width: 0.64, depth: 0.54,
        profile, sides: 6, bandCount: 4, tilt: 0.23, moss: 0.55 }),
      material, count,
    );
    for (let index = 0; index < count; index++) {
      const angle = random() * TAU;
      const distance = 0.67 + Math.pow(random(), 0.60) * 0.56;
      const size = 0.038 + Math.pow(random(), 2) * 0.115;
      const x = Math.cos(angle) * distance;
      const z = Math.sin(angle) * distance * 0.83;
      transform.position.set(x, ground(x, 0.4, z) - size * 0.12, z);
      transform.rotation.set((random() - 0.5) * 1.38, random() * TAU, (random() - 0.5) * 0.75);
      transform.scale.set(size * (1.1 + random()), size, size * (1 + random() * 0.7));
      transform.updateMatrix();
      pebbles.setMatrixAt(index, transform.matrix);
    }
    object.add(pebbles);
  }
}

function grass(object, random, quality, ground) {
  const blade = new THREE.BufferGeometry();
  blade.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.025, 0, 0, 0.023, 0, 0, -0.013, 0.55, 0.11,
    -0.013, 0.55, 0.11, 0.023, 0, 0, 0.021, 0.56, 0.11,
    -0.013, 0.55, 0.11, 0.021, 0.56, 0.11, 0.003, 1, 0.42,
  ], 3));
  blade.setAttribute('color', new THREE.Float32BufferAttribute([
    0.14, 0.24, 0.11, 0.14, 0.24, 0.11, 0.51, 0.67, 0.27,
    0.51, 0.67, 0.27, 0.14, 0.24, 0.11, 0.51, 0.67, 0.27,
    0.51, 0.67, 0.27, 0.51, 0.67, 0.27, 0.86, 0.91, 0.47,
  ], 3));
  blade.computeVertexNormals();

  const patches = [
    [-0.80, 0.20, 0.27, 0.14], [0.72, 0.24, 0.42, 0.15], [-0.21, 0.28, 0.71, 0.16],
    [0.61, 0.45, 0.39, 0.10], [-0.60, 0.99, 0.30, 0.08], [0.32, 0.45, 0.59, 0.09],
    [-0.89, 0.16, -0.28, 0.14], [0.79, 0.21, -0.30, 0.11], [0.13, 0.16, -0.82, 0.13],
  ];
  const perPatch = Math.max(18, Math.round(40 * quality));
  const blades = new THREE.InstancedMesh(
    blade,
    new THREE.MeshStandardMaterial({ color: '#c7d6a4', side: THREE.DoubleSide,
      roughness: 0.96, vertexColors: true }),
    perPatch * patches.length,
  );
  const transform = new THREE.Object3D();
  const pigment = new THREE.Color();

  for (const [patchIndex, [x, y, z, spread]] of patches.entries()) {
    for (let index = 0; index < perPatch; index++) {
      const angle = random() * TAU;
      const distance = Math.sqrt(random()) * spread;
      const size = 0.043 + Math.pow(random(), 2) * (patchIndex % 3 === 1 ? 0.20 : 0.13);
      const bladeX = x + Math.cos(angle) * distance;
      const bladeZ = z + Math.sin(angle) * distance;
      transform.position.set(bladeX, ground(bladeX, y + 0.13, bladeZ) - 0.002, bladeZ);
      transform.rotation.set((random() - 0.5) * 0.81, random() * TAU, (random() - 0.5) * 0.66);
      transform.scale.set(size * (1 + random() * 2), size, size);
      transform.updateMatrix();
      const instance = patchIndex * perPatch + index;
      blades.setMatrixAt(instance, transform.matrix);
      pigment.copy(mossColors[Math.floor(random() * mossColors.length)]).multiplyScalar(3.0);
      blades.setColorAt(instance, pigment);
    }
  }
  object.add(blades);
}

function roots(object, random) {
  const bark = new THREE.MeshStandardMaterial({ color: '#4b3d2a', roughness: 0.91 });
  const rootPaths = [
    [[-0.34, 0.91, 0.39], [-0.43, 0.76, 0.47], [-0.41, 0.60, 0.53], [-0.57, 0.39, 0.62], [-0.62, 0.24, 0.72]],
    [[0.55, 0.55, 0.36], [0.51, 0.47, 0.47], [0.62, 0.39, 0.52], [0.70, 0.23, 0.61], [0.81, 0.14, 0.63]],
    [[0.00, 0.63, 0.58], [-0.03, 0.51, 0.64], [-0.14, 0.41, 0.69], [-0.01, 0.31, 0.74], [0.15, 0.23, 0.77]],
  ];
  for (const path of rootPaths) {
    const points = path.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    const root = new THREE.CatmullRomCurve3(points);
    object.add(new THREE.Mesh(new THREE.TubeGeometry(root, 17, 0.013, 5, false), bark));
    for (const start of [1, 2]) {
      const front = points[start];
      const middle = points[start + 1].clone().add(new THREE.Vector3(-0.035, 0.012, 0.022));
      const end = points[start + 2].clone().add(new THREE.Vector3((random() - 0.5) * 0.25, -0.04, 0.038));
      const branch = new THREE.CatmullRomCurve3([front, middle, end]);
      object.add(new THREE.Mesh(new THREE.TubeGeometry(branch, 9, 0.0058, 4, false), bark));
    }
  }
}

function mineralGeometry() {
  const positions = [];
  const colors = [];
  const faces = ['#426050', '#80936a', '#b1bb83', '#536748', '#2c453e', '#627b59']
    .map((color) => new THREE.Color(color));
  const tip = [-0.14, 1.25, 0.14];
  for (let side = 0; side < faces.length; side++) {
    const a = side * TAU / faces.length;
    const b = (side + 1) * TAU / faces.length;
    const lowerA = [Math.cos(a) * 0.29, 0, Math.sin(a) * 0.24];
    const lowerB = [Math.cos(b) * 0.29, 0, Math.sin(b) * 0.24];
    const upperA = [Math.cos(a) * 0.26, 0.78 + Math.cos(a) * 0.12, Math.sin(a) * 0.23];
    const upperB = [Math.cos(b) * 0.26, 0.78 + Math.cos(b) * 0.12, Math.sin(b) * 0.23];
    const vertices = [lowerA, upperA, lowerB, upperA, upperB, lowerB, upperA, tip, upperB];
    for (const vertex of vertices) {
      positions.push(...vertex);
      const shade = vertex === tip ? 1.21 : 0.72 + vertex[1] * 0.32;
      colors.push(faces[side].r * shade, faces[side].g * shade, faces[side].b * shade);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function minerals(object, formations, random) {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.32, metalness: 0.24,
    emissive: '#526844', emissiveIntensity: 0.21,
  });
  const ray = new THREE.Raycaster();
  const forward = new THREE.Vector3(0, 0, -1);
  const sites = [[0.31, 0.89, 5], [-0.51, 0.97, 5], [0.47, 0.36, 6], [-0.06, 1.48, 4]];
  const deposit = new THREE.InstancedMesh(
    mineralGeometry(), material, sites.reduce((count, site) => count + site[2], 0),
  );
  const transform = new THREE.Object3D();
  let offset = 0;
  for (const [x, y, size] of sites) {
    ray.set(new THREE.Vector3(x, y, 2), forward);
    const surface = ray.intersectObjects(formations, false)[0]?.point;
    if (!surface) continue;
    for (let index = 0; index < size; index++) {
      const scale = 0.065 + Math.pow(random(), 2) * 0.14;
      transform.position.copy(surface);
      transform.position.x += (random() - 0.5) * 0.13;
      transform.position.y += (random() - 0.5) * 0.16;
      transform.position.z -= 0.03;
      transform.rotation.set(0.27 + random() * 0.95, random() * TAU, (random() - 0.5) * 1.65);
      transform.scale.setScalar(scale);
      transform.updateMatrix();
      deposit.setMatrixAt(offset++, transform.matrix);
    }
  }
  deposit.count = offset;
  object.add(deposit);
}

function makeDust(quality, random) {
  const count = Math.max(36, Math.round(112 * quality));
  const geometry = new THREE.BufferGeometry();
  const positions = [];
  const seeds = [];
  for (let index = 0; index < count; index++) {
    const angle = random() * TAU;
    const radius = 0.69 + random() * 0.76;
    positions.push(Math.cos(angle) * radius, 0.1 + Math.pow(random(), 1.57) * 2.58,
      Math.sin(angle) * radius);
    seeds.push(random(), random(), random());
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 3));
  const material = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: `
      uniform float uTime;
      attribute vec3 aSeed;
      varying float vAlpha;
      varying float vShade;

      void main() {
        vec3 p = position;
        float phase = uTime * (0.13 + aSeed.x * 0.25) + aSeed.y * 6.2831853;
        p.x += sin(phase * 1.2) * 0.082;
        p.z += cos(phase * 0.8) * 0.073;
        p.y += sin(phase * 0.64) * 0.16;
        vec4 viewPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * viewPosition;
        gl_PointSize = clamp((11.5 + 20.0 * aSeed.z * aSeed.z) / -viewPosition.z, 1.0, 3.9);
        vShade = aSeed.y;
        vAlpha = (0.22 + 0.55 * aSeed.x) * (0.60 + 0.40 * sin(phase * 1.67));
      }`,
    fragmentShader: `
      varying float vAlpha;
      varying float vShade;

      void main() {
        float radius = length(gl_PointCoord - 0.5) * 2.0;
        float opacity = (1.0 - smoothstep(0.0, 1.0, radius)) * vAlpha;
        gl_FragColor = vec4(mix(vec3(0.64, 0.71, 0.42), vec3(0.92, 0.77, 0.48), vShade), opacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
  });
  return new THREE.Points(geometry, material);
}

export function createEarth({ quality = 1 } = {}) {
  const object = new THREE.Group();
  object.name = 'Earth';
  const rock = rockMaterial();
  const random = seededRandom(73215);
  const formations = [
    { x: 0, y: -0.018, z: 0, seed: 72, height: 0.31, width: 1.26, depth: 1.12,
      profile: [0.76, 1, 0.98, 0.78, 0.69], sides: 17, bandCount: 6, tilt: 0.042, moss: 0.68 },
    { x: -0.06, y: 0.15, z: -0.04, seed: 191, height: 1.83, width: 0.76, depth: 0.67,
      profile: [1, 0.95, 0.86, 0.78, 0.69, 0.78, 0.67, 0.60, 0.53], leanX: -0.17,
      leanZ: -0.15, tilt: -0.36, sides: 13, bandCount: 17, moss: 0.43 },
    { x: -0.54, y: 0.18, z: 0.02, seed: 62, height: 1.19, width: 0.46, depth: 0.38,
      profile: [1, 0.93, 0.73, 0.74, 0.55, 0.26], leanX: -0.21, leanZ: -0.06, tilt: -0.52, moss: 0.56 },
    { x: 0.40, y: 0.23, z: -0.31, seed: 70, height: 1.42, width: 0.47, depth: 0.43,
      profile: [0.87, 1, 0.88, 0.89, 0.62, 0.39, 0.16], leanX: 0.31,
      leanZ: -0.13, tilt: -0.30, sides: 9, moss: 0.36 },
    { x: 0.44, y: 0.16, z: 0.34, seed: 118, height: 0.68, width: 0.56, depth: 0.40,
      profile: [1, 0.91, 0.94, 0.75, 0.67, 0.39], leanX: -0.17, leanZ: 0.01,
      tilt: -0.46, sides: 10, bandCount: 9, moss: 0.69 },
    { x: -0.12, y: 0.20, z: 0.43, seed: 263, height: 0.64, width: 0.5, depth: 0.32,
      profile: [0.9, 1, 0.85, 0.73, 0.60, 0.36], leanX: 0.1, tilt: -0.31, bandCount: 8, moss: 0.64 },
  ];
  for (const { x, y, z, ...definition } of formations) {
    const formation = new THREE.Mesh(stoneGeometry(definition), rock);
    formation.position.set(x, y, z);
    formation.castShadow = true;
    formation.receiveShadow = true;
    object.add(formation);
  }
  object.updateMatrixWorld(true);
  const terrain = object.children.slice();
  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const origin = new THREE.Vector3();
  const ground = (x, y, z) => {
    ray.set(origin.set(x, y, z), down);
    return ray.intersectObjects(terrain, false)[0]?.point.y ?? 0.004;
  };

  const summit = new THREE.Mesh(stoneGeometry({
    seed: 472, height: 0.66, width: 0.47, depth: 0.39,
    profile: [0.26, 0.61, 0.88, 0.9, 0.66, 0.38, 0.19], leanX: -0.14, leanZ: -0.02,
    tilt: -0.53, sides: 9, bandCount: 10, moss: 0.69,
  }), rock);
  summit.castShadow = true;
  summit.receiveShadow = true;
  object.add(summit);

  const fragments = [];
  for (let index = 0; index < 13; index++) {
    const elevation = 0.46 + Math.pow(random(), 0.78) * 2.03;
    const distance = 0.73 + random() * 0.48;
    const angle = index * 2.399963;
    const size = 0.073 + Math.pow(random(), 2.1) * 0.22;
    const geometry = stoneGeometry({
      seed: 282 + index * 15, height: size * 1.41, width: size * 0.77, depth: size * 0.61,
      profile: [0.35, 0.91, 1, 0.71, 0.23], sides: 7, bandCount: 6, tilt: -0.28, moss: 0.36,
    }).translate(0, -size * 0.64, 0);
    const stone = new THREE.Mesh(geometry, rock);
    fragments.push({ stone, elevation, distance, angle, speed: 0.32 + random() * 0.42 });
    object.add(stone);
  }

  rubble(object, rock, random, quality, ground);
  roots(object, random);
  grass(object, random, quality, ground);
  minerals(object, terrain, random);
  const dust = makeDust(quality, random);
  object.add(dust);

  const update = (time) => {
    summit.position.set(-0.23 + Math.sin(time * 0.39) * 0.06,
      2.12 + Math.sin(time * 0.64 + 0.6) * 0.085,
      -0.18 + Math.cos(time * 0.39) * 0.045);
    summit.rotation.set(Math.sin(time * 0.48) * 0.13,
      time * 0.18 + 0.3, -0.11 + Math.cos(time * 0.58) * 0.13);
    for (const { stone, elevation, distance, angle, speed } of fragments) {
      const phase = angle + time * speed * 0.19;
      stone.position.set(Math.cos(phase) * distance,
        elevation + Math.sin(time * speed + angle) * 0.12,
        Math.sin(phase) * distance);
      stone.rotation.set(time * speed + angle, time * speed * 0.71, angle + time * speed * 0.38);
    }
    dust.material.uniforms.uTime.value = time;
  };

  update(0);
  return { object, update };
}
