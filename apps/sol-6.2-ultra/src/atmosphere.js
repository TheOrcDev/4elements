import * as THREE from 'three';

const backgroundVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const backgroundFragment = /* glsl */ `
  varying vec2 vUv;

  float random(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(random(i), random(i + vec2(1, 0)), u.x),
               mix(random(i + vec2(0, 1)), random(i + vec2(1, 1)), u.x), u.y);
  }

  void main() {
    vec2 p = (vUv - 0.5) * vec2(2.2, 1.0);
    float aboveFloor = smoothstep(-.046, .082, p.y);
    vec3 color = mix(vec3(.0085, .011, .017), vec3(.0032, .0038, .0055), aboveFloor);
    float halo = exp(-dot(p * vec2(1.8, 4.2), p * vec2(1.8, 4.2)));
    color += halo * aboveFloor * vec3(.040, .034, .030);
    float horizon = exp(-pow((p.y - .035) * 15.0, 2.0)) * aboveFloor;
    float clouds = noise(p * vec2(17, 30)) * .53 + noise(p * vec2(37, 54)) * .22;
    color += horizon * clouds * vec3(.024, .031, .043);
    float cloud = smoothstep(.35, .78, noise(p * vec2(12, 21)) * .75 + noise(p * 42.0) * .25);
    color += halo * cloud * aboveFloor * vec3(.017, .014, .013);
    color += (random(gl_FragCoord.xy) - .5) * .0014;
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function appendCircle(vertices, radius, start = 0, length = Math.PI * 2) {
  const count = Math.ceil(length * radius * 9);
  for (let i = 0; i < count; i++) {
    const a = start + length * i / count;
    const b = start + length * (i + 1) / count;
    vertices.push(radius * Math.cos(a), radius * Math.sin(a), 0);
    vertices.push(radius * Math.cos(b), radius * Math.sin(b), 0);
  }
}

function lineArt(vertices, color, opacity) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
    color, opacity, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    fog: false,
  }));
}

export function createAtmosphere() {
  const object = new THREE.Group();
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(160, 75), new THREE.ShaderMaterial({
    vertexShader: backgroundVertex,
    fragmentShader: backgroundFragment,
  }));
  wall.position.set(0, 3, -27);
  object.add(wall);

  const engraving = new THREE.Group();
  engraving.position.set(0, 1.8, -12.6);
  object.add(engraving);

  const rings = [];
  for (const radius of [4.2, 5.85, 6.05, 6.48, 7.88, 9.15]) {
    appendCircle(rings, radius);
  }
  for (let i = 0; i < 4; i++) {
    appendCircle(rings, 8.6, i * Math.PI / 2 + .09, .53);
    appendCircle(rings, 8.6, i * Math.PI / 2 + .95, .53);
  }
  engraving.add(lineArt(rings, '#bc9877', .135));

  const markings = [];
  for (let i = 0; i < 144; i++) {
    const angle = i * Math.PI * 2 / 144;
    const interior = i % 12 === 0 ? 6.13 : i % 3 === 0 ? 6.29 : 6.38;
    markings.push(Math.cos(angle) * interior, Math.sin(angle) * interior, 0);
    markings.push(Math.cos(angle) * 6.46, Math.sin(angle) * 6.46, 0);
    if (i % 12 === 0) {
      markings.push(Math.cos(angle) * 7.92, Math.sin(angle) * 7.92, 0);
      markings.push(Math.cos(angle) * 8.16, Math.sin(angle) * 8.16, 0);
    }
  }
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2;
    const b = a + Math.PI / 2;
    markings.push(Math.cos(a) * 7.86, Math.sin(a) * 7.86, 0);
    markings.push(Math.cos(b) * 7.86, Math.sin(b) * 7.86, 0);
  }
  markings.push(-15, 0, 0, 15, 0, 0, 0, 9.8, 0, 0, -9.8, 0);
  engraving.add(lineArt(markings, '#dec1a0', .14));

  const size = 160;
  const positions = new Float32Array(size * 3);
  const seeds = new Float32Array(size);
  let seed = 593;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < size; i++) {
    positions.set([(random() - .5) * 39, random() * 10 - .5, -2 - random() * 21], i * 3);
    seeds[i] = random();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uScale: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime;
      uniform float uScale;
      varying float vLight;
      void main() {
        vec3 pt = position;
        pt.x += sin(uTime * .08 + aSeed * 38.0) * .31;
        pt.y += cos(uTime * .12 + aSeed * 90.0) * .24;
        vec4 view = modelViewMatrix * vec4(pt, 1.0);
        gl_Position = projectionMatrix * view;
        gl_PointSize = uScale * (1.1 + aSeed * 1.5);
        vLight = .28 + .33 * sin(uTime * .56 + aSeed * 75.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vLight;
      void main() {
        float r = length(gl_PointCoord - .5) * 2.0;
        gl_FragColor = vec4(.61, .50, .42, (1.0 - smoothstep(.09, 1.0, r)) * max(vLight, .05) * .38);
      }
    `,
  });
  object.add(new THREE.Points(geometry, material));
  return {
    object,
    update(time, pixelRatio) {
      material.uniforms.uTime.value = time;
      material.uniforms.uScale.value = pixelRatio;
    },
  };
}
