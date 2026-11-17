import * as THREE from 'three';

const VOLUME_RADIUS = 1.49;
const VOLUME_HEIGHT = 3.16;
const TAU = Math.PI * 2;

const vortexShape = /* glsl */ `
  vec2 axisAt(float h, float time) {
    return vec2(
      -.055 - .16 * sin(h * 4.8 + .26 * sin(time * .74)) + .22 * h * h,
      .095 * sin(h * 5.0 + time * .47) * h
    );
  }

  float funnelRadius(float h) {
    return .116 + .94 * pow(max(h, .001), 1.82) - .15 * smoothstep(.86, 1.04, h);
  }

  float windRotation(float h, float time) {
    return 1.78 * time + .77 * sin(time * .67 + h * 2.13) - .55 * h * sin(time * .91);
  }
`;

const volumeVertex = /* glsl */ `
  varying vec3 vVolumePosition;

  void main() {
    vVolumePosition = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const volumeFragment = /* glsl */ `
  precision highp sampler3D;

  uniform sampler3D uNoise;
  uniform float uTime;
  uniform vec3 uLocalCamera;
  uniform vec3 uBoundsMin;
  uniform vec3 uBoundsMax;
  varying vec3 vVolumePosition;
  out vec4 airColor;
  #define gl_FragColor airColor

  ${vortexShape}

  vec2 intersectVolume(vec3 rayOrigin, vec3 rayDirection) {
    vec3 inverseDirection = 1.0 / (sign(rayDirection) * max(abs(rayDirection), .00001) + .000001);
    vec3 startPlanes = (uBoundsMin - rayOrigin) * inverseDirection;
    vec3 endPlanes = (uBoundsMax - rayOrigin) * inverseDirection;
    vec3 nearPlanes = min(startPlanes, endPlanes);
    vec3 farPlanes = max(startPlanes, endPlanes);
    return vec2(max(max(nearPlanes.x, nearPlanes.y), nearPlanes.z), min(min(farPlanes.x, farPlanes.y), farPlanes.z));
  }

  vec2 cloudAt(vec3 point) {
    float h = clamp(point.y / 3.10, 0.0, 1.03);
    vec2 offset = point.xz - axisAt(h, uTime);
    float r = length(offset);
    float baseRadius = funnelRadius(h);
    float wall = .084 + h * .113;
    float skirt = 1.0 - smoothstep(.035, .19, h);

    if (abs(r - baseRadius) > wall * 2.34 && (skirt < .001 || r > 1.12)) {
      return vec2(0.0);
    }

    float spin = windRotation(h, uTime);
    float angular = atan(offset.y, offset.x) - spin;
    float shear = h * 9.0;
    float rib = sin(angular * 3.0 + shear);
    float thinnerRib = sin(angular * 6.0 + shear * 2.25 + .7);
    float contour = baseRadius + (.025 + .095 * h) * rib + .033 * thinnerRib;
    float s = sin(spin);
    float c = cos(spin);
    vec2 rotating = mat2(c, -s, s, c) * offset;

    vec3 cloudCoordinate = vec3(rotating.x, point.y * 1.38 - uTime * .26, rotating.y);
    float broad = texture(uNoise, cloudCoordinate * .145 + vec3(.17, .39, .19)).r;
    float medium = texture(uNoise, cloudCoordinate * .331 + vec3(.13, .54, .61)).r;
    float fine = texture(uNoise, cloudCoordinate * .718 + .35).r;

    float edge = abs(r - contour + (broad - .51) * (.16 + h * .20)) / wall;
    float shell = 1.0 - smoothstep(.24, 1.32, edge);
    float billows = smoothstep(.34, .73, .56 * broad + .29 * medium + .15 * fine);
    float wave = sin(angular * 2.0 + h * 27.0 + 4.1 * broad);
    float spiral = .28 + .72 * smoothstep(-.77, .89, wave);
    float crest = .966 + .056 * rib + .038 * thinnerRib + .045 * sin(angular + .67);
    float top = (1.0 - smoothstep(crest - .17, crest, h + (broad - .49) * .16))
      * (1.0 - smoothstep(.94, 1.02, h));
    float root = smoothstep(.006, .063, h);
    float dust = skirt * smoothstep(.34, .81, broad * .68 + medium * .32)
      * (.47 + .53 * rib) * (1.0 - smoothstep(.43, 1.08, r));
    float fringe = 1.0 - smoothstep(1.20, 1.49, length(point.xz));
    float density = root * top * fringe * (shell * (billows * 1.29 + .037) * spiral + dust * .27);

    vec2 lightDirection = vec2(-.69, .73);
    float lightAngle = dot(offset / max(r, .035), lightDirection) * .5 + .5;
    float ambient = .15 + .19 * h;
    float diffuse = .46 * pow(lightAngle, 1.85);
    float textureLight = smoothstep(.27, .79, medium * .61 + fine * .39) * .43;
    return vec2(density, clamp(ambient + diffuse + textureLight + .115 * spiral, 0.0, 1.0));
  }

  void main() {
    vec3 rayDirection = normalize(vVolumePosition - uLocalCamera);
    vec2 range = intersectVolume(uLocalCamera, rayDirection);
    float nearPoint = max(range.x, 0.0);
    if (range.y <= nearPoint) discard;

    float stepSize = (range.y - nearPoint) / float(MARCH_STEPS);
    float distanceTraveled = nearPoint + stepSize * .48;
    vec4 accumulated = vec4(0.0);

    for (int index = 0; index < MARCH_STEPS; index++) {
      vec3 samplePoint = uLocalCamera + rayDirection * distanceTraveled;
      vec2 cloud = cloudAt(samplePoint);
      float sampleOpacity = 1.0 - exp(-cloud.x * stepSize * 4.55);
      vec3 shade = mix(vec3(.045, .052, .105), vec3(.55, .64, .88), pow(cloud.y, 1.38));
      shade += vec3(.41, .42, .42) * pow(cloud.y, 9.0);
      float contribution = (1.0 - accumulated.a) * sampleOpacity;
      accumulated += vec4(shade * contribution, contribution);
      if (accumulated.a > .986) break;
      distanceTraveled += stepSize;
    }

    if (accumulated.a < .0035) discard;
    gl_FragColor = vec4(accumulated.rgb / accumulated.a, accumulated.a * .98);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const filamentVertex = /* glsl */ `
  uniform float uTime;
  attribute vec4 aWind;
  attribute vec2 aSection;
  attribute float aExtent;
  varying vec2 vSection;
  varying float vDensity;
  varying float vBrightness;

  ${vortexShape}

  void main() {
    float phase = aWind.x;
    float baseHeight = aWind.y;
    float span = aWind.z;
    float width = aWind.w;
    float progress = aSection.x;
    float edge = aSection.y;
    float angle = phase + windRotation(baseHeight, uTime) + progress * span;
    float radialRipple = sin(angle * 2.0 + 4.6 * baseHeight + phase) * .04
      + sin(angle * 5.0 - uTime * 1.44) * .013;
    float h = baseHeight + (progress - .5) * aExtent
      + .017 * sin(angle * 2.0 + phase) + .01 * sin(angle * 3.0 - uTime);
    h = clamp(h, .014, .99);
    vec2 direction = vec2(cos(angle), sin(angle));
    float margin = .07 + .15 * h;
    float extraGroundRadius = 1.0 - smoothstep(.03, .15, baseHeight);
    float radial = funnelRadius(h) + margin + radialRipple + extraGroundRadius * .68;
    float taper = pow(max(.0, sin(progress * 3.14159265)), .47);
    vec2 location = axisAt(h, uTime) + direction * (radial + edge * width * taper * .37);
    vec3 point = vec3(location.x, h * 3.1 + edge * width * taper, location.y);

    vSection = aSection;
    float fringe = 1.0 - smoothstep(1.24, 1.54, length(location));
    vDensity = fringe * (.56 + .44 * sin(4.0 * angle + baseHeight * 18.0))
      * (.59 + .41 * sin(uTime * 1.31 + phase));
    vBrightness = .56 + .44 * dot(direction, vec2(-.69, .73));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(point, 1.0);
  }
`;

const filamentFragment = /* glsl */ `
  varying vec2 vSection;
  varying float vDensity;
  varying float vBrightness;

  void main() {
    float ends = smoothstep(0.0, .38, vSection.x) * (1.0 - smoothstep(.69, 1.0, vSection.x));
    float feather = pow(max(0.0, 1.0 - abs(vSection.y)), 1.52);
    float filamentOpacity = feather * ends * vDensity * (.13 + .36 * vBrightness);
    vec3 shade = mix(vec3(.36, .43, .67), vec3(.91, 1.01, 1.29), vBrightness);
    gl_FragColor = vec4(shade, filamentOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const dustVertex = /* glsl */ `
  uniform float uTime;
  uniform float uPointScale;
  attribute vec4 aGrain;
  attribute vec3 aDrift;
  varying float vOpacity;
  varying float vWarmth;
  varying float vLarge;

  ${vortexShape}

  void main() {
    float phase = aGrain.x;
    float life = fract(aGrain.y + uTime * aDrift.x);
    float height = mix(.03, .99, life);
    float groundDust = aDrift.y;
    float h = mix(height, .03 + .095 * life, groundDust);
    float angle = phase + windRotation(h, uTime) + life * 3.6;
    float spread = mix(.13 + h * .17, .69, groundDust);
    float radial = funnelRadius(h) * aGrain.z + spread * aDrift.z;
    vec2 location = axisAt(h, uTime) + vec2(cos(angle), sin(angle)) * radial;
    float y = h * 3.10 + .049 * sin(angle * 3.0 + phase);
    vec4 viewPosition = modelViewMatrix * vec4(location.x, max(.017, y), location.y, 1.0);

    float fadeLife = smoothstep(.0, .14, life) * (1.0 - smoothstep(.76, 1.0, life));
    float fringe = 1.0 - smoothstep(1.36, 1.55, length(location));
    vOpacity = fadeLife * fringe * (.42 + .51 * aDrift.z) * (.62 + .38 * sin(angle - .88));
    vWarmth = groundDust * (.25 + .73 * aDrift.z);
    vLarge = smoothstep(.021, .041, aGrain.w);
    gl_PointSize = clamp(aGrain.w * projectionMatrix[1][1] * uPointScale / -viewPosition.z, 1.0, 8.0);
    gl_Position = projectionMatrix * viewPosition;
  }
`;

const dustFragment = /* glsl */ `
  varying float vOpacity;
  varying float vWarmth;
  varying float vLarge;

  void main() {
    vec2 point = gl_PointCoord - .5;
    float radius = length(point * vec2(1.21, .92));
    float haze = 1.0 - smoothstep(.07, .48, radius);
    float core = 1.0 - smoothstep(.05, .25, radius);
    float opacity = (haze * .56 + core * .44) * vOpacity;
    if (opacity < .008) discard;
    vec3 shade = mix(vec3(.61, .73, 1.02), vec3(.67, .55, .41), vWarmth);
    shade *= .72 + vLarge * .66;
    gl_FragColor = vec4(shade, opacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createRandom(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function createNoiseTexture() {
  const size = 32;
  const data = new Uint8Array(size ** 3);
  const random = createRandom(291287);
  for (let index = 0; index < data.length; index++) {
    data[index] = Math.floor(random() * 256);
  }

  const noise = new THREE.Data3DTexture(data, size, size, size);
  noise.format = THREE.RedFormat;
  noise.minFilter = THREE.LinearFilter;
  noise.magFilter = THREE.LinearFilter;
  noise.wrapS = THREE.RepeatWrapping;
  noise.wrapT = THREE.RepeatWrapping;
  noise.wrapR = THREE.RepeatWrapping;
  noise.needsUpdate = true;
  return noise;
}

function createVolume(time, quality) {
  const geometry = new THREE.BoxGeometry(VOLUME_RADIUS * 2, VOLUME_HEIGHT, VOLUME_RADIUS * 2);
  geometry.translate(0, VOLUME_HEIGHT / 2, 0);

  const localCamera = new THREE.Vector3();
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: volumeVertex,
    fragmentShader: volumeFragment,
    defines: { MARCH_STEPS: quality >= .8 ? 40 : 30 },
    uniforms: {
      uTime: time,
      uNoise: { value: createNoiseTexture() },
      uLocalCamera: { value: localCamera },
      uBoundsMin: { value: new THREE.Vector3(-VOLUME_RADIUS, 0, -VOLUME_RADIUS) },
      uBoundsMax: { value: new THREE.Vector3(VOLUME_RADIUS, VOLUME_HEIGHT, VOLUME_RADIUS) },
    },
    transparent: true,
    depthWrite: false,
  });

  const volume = new THREE.Mesh(geometry, material);
  volume.renderOrder = 3;
  volume.onBeforeRender = (_renderer, _scene, camera) => {
    camera.getWorldPosition(localCamera);
    volume.worldToLocal(localCamera);
  };
  return volume;
}

function createFilaments(time, quality) {
  const random = createRandom(505086);
  const rows = Math.round(25 * quality);
  const sections = 56;
  const vertices = rows * (sections + 1) * 2;
  const winds = new Float32Array(vertices * 4);
  const sectionSizes = new Float32Array(vertices * 2);
  const extents = new Float32Array(vertices);
  const indices = [];

  for (let row = 0; row < rows; row++) {
    const phase = random() * TAU;
    const height = row < 4 ? .032 + random() * .062 : .13 + Math.pow(random(), .73) * .78;
    const width = .011 + Math.pow(random(), 1.4) * .061;
    const span = 1.38 + random() * 2.62;
    const extent = .025 + random() * .145;
    const firstVertex = row * (sections + 1) * 2;

    for (let section = 0; section <= sections; section++) {
      const index = firstVertex + section * 2;
      for (let side = 0; side < 2; side++) {
        const vertex = index + side;
        winds.set([phase, height, span, width], vertex * 4);
        sectionSizes.set([section / sections, side * 2 - 1], vertex * 2);
        extents[vertex] = extent;
      }
      if (section < sections) indices.push(index, index + 1, index + 2, index + 2, index + 1, index + 3);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertices * 3), 3));
  geometry.setAttribute('aWind', new THREE.BufferAttribute(winds, 4));
  geometry.setAttribute('aSection', new THREE.BufferAttribute(sectionSizes, 2));
  geometry.setAttribute('aExtent', new THREE.BufferAttribute(extents, 1));
  geometry.setIndex(indices);
  const material = new THREE.ShaderMaterial({
    vertexShader: filamentVertex,
    fragmentShader: filamentFragment,
    uniforms: { uTime: time },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });

  const filaments = new THREE.Mesh(geometry, material);
  filaments.frustumCulled = false;
  filaments.renderOrder = 4;
  return filaments;
}

function createDust(time, quality) {
  const random = createRandom(373116);
  const count = Math.round(470 * quality);
  const grains = new Float32Array(count * 4);
  const drift = new Float32Array(count * 3);
  const pixelScale = { value: 400 };

  for (let index = 0; index < count; index++) {
    const speed = .11 + random() * .27;
    const nearGround = index < count * .30 ? 1 : 0;
    const angle = random() * TAU;
    const age = random();
    const radius = .58 + random() * .75;
    const size = .011 + Math.pow(random(), 2.3) * .031;
    grains.set([angle, age, radius, size], index * 4);
    drift.set([speed, nearGround, random()], index * 3);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('aGrain', new THREE.BufferAttribute(grains, 4));
  geometry.setAttribute('aDrift', new THREE.BufferAttribute(drift, 3));
  const material = new THREE.ShaderMaterial({
    vertexShader: dustVertex,
    fragmentShader: dustFragment,
    uniforms: { uTime: time, uPointScale: pixelScale },
    transparent: true,
    depthWrite: false,
  });

  const dust = new THREE.Points(geometry, material);
  const bufferSize = new THREE.Vector2();
  dust.frustumCulled = false;
  dust.renderOrder = 5;
  dust.onBeforeRender = (renderer) => {
    renderer.getDrawingBufferSize(bufferSize);
    pixelScale.value = bufferSize.y / 2;
  };
  return dust;
}

export function createAir({ quality = 1 } = {}) {
  const object = new THREE.Group();
  object.name = 'Air vortex';
  const time = { value: 0 };

  object.add(createVolume(time, quality), createFilaments(time, quality), createDust(time, quality));

  return {
    object,
    update(elapsed) {
      time.value = elapsed;
    },
  };
}
