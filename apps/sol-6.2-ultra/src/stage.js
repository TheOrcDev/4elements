import * as THREE from 'three';

const floorHeight = -0.61;
const radius = 1.42;
const tau = Math.PI * 2;

const surfaceNoise = `
  float stageHash(vec2 p) {
    vec3 salt = fract(vec3(p.xyx) * 0.1031);
    salt += dot(salt, salt.yzx + 33.33);
    return fract((salt.x + salt.y) * salt.z);
  }

  float stageNoise(vec2 p) {
    vec2 cell = floor(p);
    vec2 u = fract(p);
    u = u * u * (3.0 - 2.0 * u);
    return mix(
      mix(stageHash(cell), stageHash(cell + vec2(1.0, 0.0)), u.x),
      mix(stageHash(cell + vec2(0.0, 1.0)), stageHash(cell + 1.0), u.x),
      u.y
    );
  }
`;

function createStoneMaterial(floor) {
  const material = new THREE.MeshStandardMaterial({
    color: floor ? '#171b22' : '#34323a',
    emissive: floor ? '#101019' : '#151219',
    emissiveIntensity: floor ? 0.28 : 0.25,
    roughness: floor ? 0.83 : 0.64,
    metalness: floor ? 0.16 : 0.28,
  });

  material.customProgramCacheKey = () => floor ? 'stage-floor' : 'stage-basalt';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vStagePoint;')
      .replace('#include <begin_vertex>', `
        #include <begin_vertex>
        vStagePoint = (modelMatrix * vec4(transformed, 1.0)).xyz;
      `);

    const panels = floor ? `
      vec2 plate = vStagePoint.xz / vec2(3.64, 2.72) + vec2(0.5, 0.77);
      vec2 edge = min(fract(plate), 1.0 - fract(plate));
      vec2 width = fwidth(plate);
      float seam = min(
        smoothstep(0.004, 0.006 + width.x, edge.x),
        smoothstep(0.003, 0.005 + width.y, edge.y)
      );
      diffuseColor.rgb *= mix(0.57, 1.0, seam);
      diffuseColor.rgb *= 0.89 + 0.13 * stageHash(floor(plate));
    ` : '';

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vStagePoint;\n${surfaceNoise}`)
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        vec2 grainPoint = vStagePoint.xz + vec2(0.7, 1.1) * vStagePoint.y;
        float mottling = stageNoise(grainPoint * 13.0) * 0.17
          + stageNoise(grainPoint * 53.0) * 0.13
          + stageHash(floor(grainPoint * 175.0)) * 0.095;
        diffuseColor.rgb *= 0.76 + mottling;
        ${panels}
      `);
  };
  return material;
}

function ringGeometry(majorRadius, thickness) {
  return new THREE.TorusGeometry(majorRadius, thickness, 6, 128).rotateX(-Math.PI / 2);
}

function engravingGeometry() {
  const positions = [];
  for (let i = 0; i < 96; i++) {
    const major = i % 8 === 0;
    const halfWidth = major ? 0.007 : 0.0032;
    const angle = i * tau / 96;
    const start = major ? 1.227 : 1.285;
    const end = 1.331;
    const vertex = (r, offset) => {
      positions.push(
        r * Math.cos(angle) - offset * Math.sin(angle),
        -0.014,
        r * Math.sin(angle) + offset * Math.cos(angle),
      );
    };
    vertex(start, -halfWidth);
    vertex(start, halfWidth);
    vertex(end, halfWidth);
    vertex(start, -halfWidth);
    vertex(end, halfWidth);
    vertex(end, -halfWidth);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function glowMaterial(color, strength, contact = false) {
  return new THREE.ShaderMaterial({
    uniforms: {
      tint: { value: new THREE.Color(color) },
      strength: { value: strength },
    },
    vertexShader: `
      varying vec2 vStageUv;
      void main() {
        vStageUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vStageUv;
      uniform vec3 tint;
      uniform float strength;
      void main() {
        float d = length(vStageUv - 0.5) * 2.0;
        float fade = ${contact
          ? '1.0 - smoothstep(0.49, 0.98, d)'
          : 'smoothstep(0.49, 0.61, d) * (1.0 - smoothstep(0.62, 1.0, d))'};
        gl_FragColor = vec4(tint, strength * fade * fade);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: contact ? THREE.NormalBlending : THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}

export function createStage(entries) {
  const object = new THREE.Group();
  object.name = 'Basalt exhibition floor and instrument plinths';

  const floorGeometry = new THREE.PlaneGeometry(110, 100).rotateX(-Math.PI / 2);
  const floor = new THREE.Mesh(floorGeometry, createStoneMaterial(true));
  floor.position.set(0, floorHeight, -28);
  floor.receiveShadow = true;
  object.add(floor);

  const inlay = new THREE.MeshBasicMaterial({ color: '#9a856f', opacity: 0.16, transparent: true, depthWrite: false });
  const guide = new THREE.PlaneGeometry(18.8, 0.012).rotateX(-Math.PI / 2);
  for (const z of [-2.56, -2.43, 2.24, 2.37]) {
    const rail = new THREE.Mesh(guide, inlay);
    rail.position.set(0, floorHeight + 0.006, z);
    object.add(rail);
  }

  const body = new THREE.LatheGeometry([
    [0, -0.596], [1.32, -0.596], [1.39, -0.576], [1.435, -0.528],
    [1.445, -0.48], [1.445, -0.438], [1.374, -0.405], [1.342, -0.367],
    [1.342, -0.242], [1.398, -0.216], [1.425, -0.178], [1.425, -0.085],
    [1.403, -0.039], [1.378, -0.018], [1.345, -0.014], [1.20, -0.014],
    [1.178, 0], [0, 0],
  ].map(([r, y]) => new THREE.Vector2(r, y)), 128);
  const basalt = createStoneMaterial(false);
  const brass = new THREE.MeshStandardMaterial({
    color: '#b49a73',
    emissive: '#493422',
    emissiveIntensity: 0.42,
    metalness: 0.64,
    roughness: 0.38,
  });
  const oldBrass = new THREE.MeshStandardMaterial({
    color: '#75634e',
    emissive: '#352c20',
    emissiveIntensity: 0.27,
    metalness: 0.55,
    roughness: 0.49,
    side: THREE.DoubleSide,
  });

  const rims = [
    { geometry: ringGeometry(1.440, 0.011), y: -0.493, material: oldBrass },
    { geometry: ringGeometry(1.422, 0.013), y: -0.168, material: brass },
    { geometry: ringGeometry(1.422, 0.008), y: -0.113, material: oldBrass },
    { geometry: ringGeometry(1.381, 0.009), y: -0.018, material: brass },
    { geometry: ringGeometry(1.208, 0.005), y: -0.010, material: oldBrass },
    { geometry: ringGeometry(1.347, 0.004), y: -0.012, material: oldBrass },
  ];
  const accentGeometry = ringGeometry(radius + 0.004, 0.010);
  const footCircle = ringGeometry(1.725, 0.0045);
  const engraving = engravingGeometry();
  const contactGeometry = new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2);
  const poolGeometry = new THREE.PlaneGeometry(5.6, 5.6).rotateX(-Math.PI / 2);
  const shadowMaterial = glowMaterial('#050609', 0.82, true);
  const plinths = [];
  const accents = entries.map(({ x, z, color }, index) => {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    plinths.push(group);
    object.add(group);

    const stone = new THREE.Mesh(body, basalt);
    stone.castShadow = true;
    stone.receiveShadow = true;
    group.add(stone);

    for (const rim of rims) {
      const trim = new THREE.Mesh(rim.geometry, rim.material);
      trim.position.y = rim.y;
      group.add(trim);
    }
    const ticks = new THREE.Mesh(engraving, oldBrass);
    ticks.position.y = 0.002;
    group.add(ticks);

    const accent = new THREE.MeshStandardMaterial({
      color: new THREE.Color(color).multiplyScalar(0.3),
      emissive: color,
      emissiveIntensity: 0.36,
      roughness: 0.51,
      metalness: 0.32,
    });
    const narrowLight = new THREE.Mesh(accentGeometry, accent);
    narrowLight.position.y = -0.139;
    group.add(narrowLight);

    const contact = new THREE.Mesh(contactGeometry, shadowMaterial);
    contact.position.y = floorHeight + 0.012;
    contact.renderOrder = 1;
    group.add(contact);

    const pool = glowMaterial(color, 0.065);
    const spill = new THREE.Mesh(poolGeometry, pool);
    spill.position.y = floorHeight + 0.009;
    spill.renderOrder = 2;
    group.add(spill);

    const etchedCircle = new THREE.Mesh(footCircle, inlay);
    etchedCircle.position.y = floorHeight + 0.014;
    etchedCircle.renderOrder = 3;
    group.add(etchedCircle);
    return { accent, pool, phase: index * 1.82 };
  });

  function update(time, focusIndex) {
    for (let i = 0; i < accents.length; i++) {
      const { accent, pool, phase } = accents[i];
      const pulse = Math.sin(time * 1.2 + phase) * 0.04;
      const selected = i === focusIndex;
      accent.emissiveIntensity = selected ? 0.78 + pulse : 0.38 + pulse;
      pool.uniforms.strength.value = selected ? 0.11 + pulse * 0.22 : 0.063 + pulse * 0.22;
    }
  }

  return { object, plinths, update };
}
