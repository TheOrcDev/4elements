import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const noiseGLSL = /* glsl */ `
float hash31(vec3 p) {
  p = fract(p * .1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1, 0, 0)), f.x),
        mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), f.x),
        mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}

float fbm3(vec3 p) {
  float value = .56 * noise3(p);
  p = p * 2.04 + vec3(13.4, 7.2, 3.5);
  value += .28 * noise3(p);
  p = p * 2.07 + vec3(8.7, 6.8, 17.5);
  return value + .16 * noise3(p);
}
`;

const volumeVertex = /* glsl */ `
varying vec3 vLocal;

void main() {
  vLocal = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const volumeFragment = /* glsl */ `
uniform float uTime;
uniform vec3 uEye;
varying vec3 vLocal;

${noiseGLSL}

vec4 sampleFlame(vec3 p) {
  float h = clamp((p.y - .17) / 2.91, 0.0, 1.0);
  float rise = uTime * 1.84;
  vec2 wind = vec2(.30, -.10) * h * h;
  wind += h * vec2(sin(8.2 * h - uTime * 2.18), cos(6.7 * h - uTime * 1.77)) * .15;

  vec2 xz = p.xz - wind;
  float radius = length(xz * vec2(1.0, 1.08));
  float width = .69 * pow(1.0 - h, 1.37) + .23 * sin(3.14 * h);
  float edgeRoom = (.33 + .16 * h) * (1.0 - smoothstep(.90, 1.0, h));
  if (radius > width + edgeRoom + .27) return vec4(0.0);

  vec3 f = vec3(xz.x * 3.34, p.y * 2.15 - rise, xz.y * 3.34);
  vec2 warp = vec2(noise3(f * .53 + 14.1), noise3(f * .62 - 6.7)) - .5;
  f.xz += warp * (.98 + h * 1.14);
  float broad = fbm3(f);
  float wisps = noise3(f * vec3(2.82, 1.64, 2.82) + warp.x * 5.0);
  float turbulence = mix(broad, wisps, .24);
  float margin = width - radius + (turbulence - .56) * (1.19 + .37 * h);

  vec2 offshoot = vec2(-.57, -.09) + vec2(.38, .10) * h;
  offshoot.x += .12 * sin(p.y * 3.4 - uTime * 2.8);
  float outWidth = .19 * (1.0 - h) + turbulence * .21;
  float outMargin = outWidth - distance(xz, offshoot);
  outMargin += (wisps - .48) * .34 - smoothstep(.46, .68, h) * .53;
  margin = max(margin, outMargin);

  float holes = smoothstep(.31, .66, broad + .12 * (1.0 - h));
  float extinction = smoothstep(.17, .40, p.y) * (1.0 - smoothstep(.78, 1.0, h));
  float flameDensity = smoothstep(-.050, .22, margin) * holes * extinction * 3.25;
  float heat = .25 + .34 * smoothstep(-.08, .31, margin) + .29 * broad;
  heat += .17 * (1.0 - h) - h * .26 + (wisps - .5) * .15;
  vec3 hot = mix(vec3(.34, .012, .001), vec3(1.57, .16, .011), smoothstep(.22, .64, heat));
  hot = mix(hot, vec3(2.18, .74, .085), smoothstep(.63, .98, heat));
  float core = smoothstep(.82, 1.04, heat) * smoothstep(.53, .76, wisps);
  hot = mix(hot, vec3(3.1, 1.62, .46), core);

  float smokeBand = 1.0 - smoothstep(width + .02, width + .34 + .24 * h, radius);
  float smokeNoise = noise3(vec3(warp * 3.0 + xz * 4.0, p.y * 2.8 - rise * .74));
  float smoke = smoothstep(.25, .59, h) * (1.0 - smoothstep(.66, 1.0, h));
  smoke *= smokeBand * smoothstep(.41, .72, smokeNoise) * (1.0 - smoothstep(-.07, .15, margin)) * .45;
  vec3 litSmoke = mix(vec3(.08, .041, .032), vec3(.16, .072, .052), smokeNoise * (1.0 - h));

  float density = flameDensity + smoke;
  vec3 color = (hot * flameDensity + litSmoke * smoke) / max(density, .0001);
  return vec4(color, density);
}

void main() {
  vec3 ray = normalize(vLocal - uEye);
  vec3 invRay = sign(ray + vec3(.000001)) / max(abs(ray), .00001);
  vec3 t0 = (vec3(-1.35, .19, -1.31) - uEye) * invRay;
  vec3 t1 = (vec3( 1.35, 3.13, 1.31) - uEye) * invRay;
  vec3 entry = min(t0, t1);
  vec3 exit = max(t0, t1);
  float from = max(max(entry.x, entry.y), max(entry.z, 0.0));
  float to = min(min(exit.x, exit.y), exit.z);
  if (to <= from) discard;
  float stepSize = (to - from) / float(STEPS);
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
  vec4 accum = vec4(0.0);
  for (int i = 0; i < STEPS; i++) {
    float travel = from + (float(i) + .28 + jitter * .44) * stepSize;
    vec4 cell = sampleFlame(uEye + ray * travel);
    float a = (1.0 - exp(-cell.a * stepSize)) * (1.0 - accum.a);
    accum += vec4(cell.rgb * a, a);
    if (accum.a > .99) break;
  }
  if (accum.a < .003) discard;
  gl_FragColor = vec4(accum.rgb / max(accum.a, .0001), accum.a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const sparkVertex = /* glsl */ `
uniform float uTime;
uniform float uPixelFactor;
attribute vec4 aFlight;
varying vec4 vHeat;

const float TAU = 6.2831853;

void main() {
  float age = fract(uTime * (.33 + aFlight.y * .25) + aFlight.x);
  float angle = aFlight.z * TAU + age * (.85 + 1.9 * aFlight.w);
  float height = mix(.74, 2.95, pow(aFlight.y, .68));
  float radius = .26 + .29 * aFlight.w + age * (.2 + .62 * aFlight.z);
  float flicker = .77 + .23 * sin(uTime * (8.4 + aFlight.y * 8.0) + aFlight.z * 57.0);
  vec3 p = vec3(cos(angle) * radius, .35 + age * height, sin(angle) * radius);
  p.x += .26 * age * age;
  p.z -= .10 * age;
  p.y += .08 * sin(age * 13.0 + aFlight.w * 31.0);
  float fade = smoothstep(0.0, .09, age) * (1.0 - smoothstep(.39, 1.0, age));
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp((.012 + .047 * pow(aFlight.w, 3.0)) * uPixelFactor / max(1.0, -mv.z), 1.0, 12.0);
  vHeat = vec4(age, fade * flicker, aFlight.y, angle);
}
`;

const sparkFragment = /* glsl */ `
varying vec4 vHeat;

void main() {
  vec2 p = gl_PointCoord - .5;
  p.x += p.y * sin(vHeat.w) * .61;
  float r = length(p * vec2(1.30, .88));
  float glow = (1.0 - smoothstep(.09, .50, r)) * .47;
  float core = 1.0 - smoothstep(.04, .23, r);
  vec3 amber = mix(vec3(2.7, 1.02, .16), vec3(1.14, .14, .008), smoothstep(.13, 1.0, vHeat.x));
  gl_FragColor = vec4(amber, (glow + core * .74) * vHeat.y);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function randomSource(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function makeCrust() {
  const random = randomSource(13148839);
  const shards = [];
  for (let i = 0; i < 38; i++) {
    const large = i < 13;
    const theta = large ? i / 13 * Math.PI * 2 + random() * .24 : random() * Math.PI * 2;
    const radius = large ? .68 + random() * .21 : .54 + Math.sqrt(random()) * .58;
    const width = large ? .22 + random() * .23 : .055 + random() * .16;
    const height = large ? .18 + random() * .26 : .045 + random() * .13;
    const depth = width * (.74 + random() * .50);
    const centerX = Math.cos(theta) * radius;
    const centerZ = Math.sin(theta) * radius;
    const geometry = new THREE.IcosahedronGeometry(1, large ? 1 : 0);
    const positions = geometry.attributes.position;
    const phase = random() * Math.PI * 2;
    for (let j = 0; j < positions.count; j++) {
      const x = positions.getX(j);
      const y = positions.getY(j);
      const z = positions.getZ(j);
      const jagged = 1.0 + .23 * Math.sin(x * 9.7 + y * 6.21 + z * 5.6 + phase);
      positions.setXYZ(j, x * jagged, y * jagged, z * jagged);
    }
    geometry.scale(width, height * .62, depth);
    geometry.rotateY(theta + 1.0);
    geometry.rotateZ((random() - .5) * .45);
    geometry.translate(centerX, height * .49 + .04, centerZ);
    geometry.computeVertexNormals();
    geometry.deleteAttribute('uv');
    shards.push(geometry);
  }
  const geometry = mergeGeometries(shards);
  for (const shard of shards) shard.dispose();

  const material = new THREE.MeshStandardMaterial({
    color: 0x43322a,
    roughness: .83,
    metalness: .13,
    flatShading: true,
    emissive: 0xffffff,
    emissiveIntensity: 1,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBasalt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBasalt = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vBasalt;
        ${noiseGLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float striation = fbm3(vBasalt * vec3(21.0, 44.0, 22.0));
        float sand = noise3(vBasalt * 150.0);
        diffuseColor.rgb *= .41 + striation * .75 + sand * .23;
        float crack = abs(noise3(vBasalt * 13.1 + striation * .65) - .49);
        float burnt = 1.0 - smoothstep(.018, .075, crack);
        diffuseColor.rgb *= 1.0 - .57 * burnt;
      `)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float canGlow = smoothstep(.44, .67, noise3(vBasalt * 5.7 + 18.0));
        float fissure = (1.0 - smoothstep(.005, .024, crack)) * canGlow;
        float inside = 1.0 - smoothstep(.57, 1.13, length(vBasalt.xz));
        totalEmissiveRadiance = vec3(1.9, .105, .0048) * fissure * (inside * .84 + .06);
      `);
  };
  return new THREE.Mesh(geometry, material);
}

function makeCoalBed(time) {
  const geometry = new THREE.CircleGeometry(.96, 72).rotateX(-Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    uniforms: { uTime: time },
    vertexShader: volumeVertex,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vLocal;
      ${noiseGLSL}
      void main() {
        vec2 p = vLocal.xz;
        float r = length(p);
        float grit = fbm3(vec3(p * 30.0, 4.0));
        float branches = abs(noise3(vec3(p * 11.7 + grit * .17, 9.3)) - .51);
        float vein = 1.0 - smoothstep(.009, .053, branches);
        float throttle = (.73 + .27 * sin(4.3 * uTime + r * 16.0 + grit * 6.0));
        float incandescence = vein * (.32 + throttle * .58) * (1.0 - smoothstep(.42, .91, r));
        incandescence += smoothstep(.52, .81, grit) * (1.0 - smoothstep(.15, .91, r));
        vec3 c = vec3(.036, .0082, .004) * (.65 + grit);
        c += mix(vec3(.55, .043, .004), vec3(1.85, .28, .019), incandescence) * incandescence;
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const bed = new THREE.Mesh(geometry, material);
  bed.position.y = .028;
  return bed;
}

function makeSparks(time, quality) {
  const count = Math.max(90, Math.round(345 * quality));
  const random = randomSource(936543);
  const flight = new Float32Array(count * 4);
  for (let i = 0; i < flight.length; i++) flight[i] = random();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('aFlight', new THREE.BufferAttribute(flight, 4));
  const material = new THREE.ShaderMaterial({
    uniforms: { uTime: time, uPixelFactor: { value: 450 } },
    vertexShader: sparkVertex,
    fragmentShader: sparkFragment,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const sparks = new THREE.Points(geometry, material);
  const resolution = new THREE.Vector2();
  sparks.frustumCulled = false;
  sparks.renderOrder = 3;
  sparks.onBeforeRender = (renderer, _scene, camera) => {
    renderer.getDrawingBufferSize(resolution);
    material.uniforms.uPixelFactor.value = resolution.y * camera.projectionMatrix.elements[5] * .5;
  };
  return sparks;
}

export function createFire({ quality = 1 } = {}) {
  const object = new THREE.Group();
  object.name = 'Fire';
  const time = { value: 0 };
  const eye = { value: new THREE.Vector3() };

  const volumeGeometry = new THREE.BoxGeometry(2.70, 2.94, 2.62).translate(0, 1.66, 0);
  const volumeMaterial = new THREE.ShaderMaterial({
    defines: { STEPS: quality > .8 ? 58 : 39 },
    uniforms: { uTime: time, uEye: eye },
    vertexShader: volumeVertex,
    fragmentShader: volumeFragment,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
  const flame = new THREE.Mesh(volumeGeometry, volumeMaterial);
  flame.renderOrder = 2;
  flame.onBeforeRender = (_renderer, _scene, camera) => {
    eye.value.setFromMatrixPosition(camera.matrixWorld);
    flame.worldToLocal(eye.value);
  };

  const light = new THREE.PointLight(0xff5a16, 3.8, 3.7, 2);
  light.position.set(0, .82, 0);
  object.add(makeCoalBed(time), makeCrust(), flame, makeSparks(time, quality), light);

  return {
    object,
    update(elapsed) {
      time.value = elapsed;
      light.intensity = 3.7 + .83 * Math.sin(elapsed * 7.1) + .38 * Math.sin(elapsed * 14.7) + .24 * Math.sin(elapsed * 23.1);
    },
  };
}
