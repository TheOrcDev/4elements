import * as THREE from 'three';

// A single turned profile carries the recessed shoulder, retaining ring and tray.
const profile = [
  [0.001, -0.224], [1.12, -0.224], [1.19, -0.209],
  [1.207, -0.196], [1.207, -0.174], [1.25, -0.174],
  [1.292, -0.146], [1.303, -0.133], [1.303, -0.112],
  [1.287, -0.109], [1.287, -0.089], [1.308, -0.087],
  [1.327, -0.071], [1.327, -0.049], [1.306, -0.028],
  [1.285, -0.016], [1.275, -0.015], [1.101, -0.015],
  [1.091, -0.019], [1.072, -0.019], [1.056, -0.006],
  [1.044, -0.002], [1.033, 0], [0.001, 0],
];
const bodyGeometry = new THREE.LatheGeometry(
  profile.map(([radius, y]) => new THREE.Vector2(radius, y)),
  192,
);
const floorQuad = new THREE.PlaneGeometry(1, 1);
floorQuad.rotateX(-Math.PI / 2);

const machiningFunctions = /* glsl */ `
  uniform vec3 uStageColor;
  varying vec3 vStagePoint;

  float engravedBand(float x, float center, float halfWidth) {
    float blur = max(fwidth(x) * 0.57, 0.0004);
    return smoothstep(center - halfWidth - blur, center - halfWidth + blur, x)
         - smoothstep(center + halfWidth - blur, center + halfWidth + blur, x);
  }

  float sectorLine(float angle, float count, float halfWidth) {
    float turns = angle * count / 6.2831853;
    float distanceToLine = abs(fract(turns + 0.5) - 0.5);
    float blur = clamp(fwidth(turns) * 0.55, 0.0001, 0.25);
    return 1.0 - smoothstep(halfWidth - blur, halfWidth + blur, distanceToLine);
  }
`;

function makeBodyMaterial(color) {
  const material = new THREE.MeshStandardMaterial({
    color: 0x454b50,
    metalness: 0.64,
    roughness: 0.38,
    envMapIntensity: 0.7,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uStageColor = { value: new THREE.Color(color) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vStagePoint;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvStagePoint = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + machiningFunctions)
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        float radius = length(vStagePoint.xz);
        float angle = atan(vStagePoint.z, vStagePoint.x);
        float isTop = smoothstep(-0.038, -0.016, vStagePoint.y);
        float inTray = 1.0 - smoothstep(1.025, 1.055, radius);
        float topPlate = isTop * inTray;

        // The spun finish and index marks are filtered in screen space.
        float latheWidth = fwidth(radius) * 510.0;
        float fineGrooves = cos(radius * 510.0) * exp(-latheWidth * latheWidth * 0.18);
        diffuseColor.rgb *= mix(1.0, 0.66 + 0.12 * fineGrooves, topPlate);
        float groove = engravedBand(radius, 0.954, 0.005)
                     + engravedBand(radius, 0.971, 0.004)
                     + engravedBand(radius, 1.118, 0.006)
                     + engravedBand(radius, 1.266, 0.006);
        diffuseColor.rgb *= 1.0 - min(groove, 1.0) * isTop * 0.65;

        float majorIndex = sectorLine(angle, 12.0, 0.014);
        float minorIndex = sectorLine(angle, 72.0, 0.086);
        float indexMarks = max(majorIndex * engravedBand(radius, 1.205, 0.036),
                               minorIndex * engravedBand(radius, 1.220, 0.017));
        diffuseColor.rgb += vec3(0.10, 0.115, 0.12) * indexMarks * isTop;

        // Countersunk screws with a recessed slot, folded into six sectors.
        float screwAngle = mod(angle + 0.5235988, 1.0471976) - 0.5235988;
        vec2 screwPos = vec2(radius * cos(screwAngle) - 1.157, radius * sin(screwAngle));
        float screwDistance = length(screwPos);
        float screwRing = engravedBand(screwDistance, 0.020, 0.005);
        float screwHead = 1.0 - smoothstep(0.013, 0.020, screwDistance);
        float slot = engravedBand(screwPos.y + screwPos.x * 0.4, 0.0, 0.003) * screwHead;
        diffuseColor.rgb *= 1.0 - isTop * (screwRing * 0.65 + slot * 0.80);
        diffuseColor.rgb += vec3(0.075) * screwHead * (1.0 - slot) * isTop;

        float barrel = 1.0 - isTop;
        float cut = engravedBand(vStagePoint.y, -0.098, 0.010);
        diffuseColor.rgb *= 1.0 - cut * barrel * 0.78;
        float edge = engravedBand(vStagePoint.y, -0.134, 0.004)
                   + engravedBand(vStagePoint.y, -0.057, 0.004);
        diffuseColor.rgb += vec3(0.048, 0.053, 0.060) * edge * barrel;

        float outerArc = smoothstep(-0.56, -0.37, cos(angle * 6.0 + 0.76));
        float outerInlay = engravedBand(radius, 1.245, 0.007) * outerArc;
        float innerInlay = engravedBand(radius, 1.074, 0.004) * 0.45;
        float barrelWindow = smoothstep(0.92, 0.96, cos(angle * 8.0 + 0.5));
        float lamp = (outerInlay + innerInlay) * isTop
                   + barrelWindow * engravedBand(vStagePoint.y, -0.098, 0.005);
        float bounce = (1.0 - smoothstep(0.28, 1.03, radius)) * topPlate;
      `)
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        #include <emissivemap_fragment>
        totalEmissiveRadiance += uStageColor * (lamp * 0.93 + bounce * 0.023);
      `);
  };
  return material;
}

const markVertex = /* glsl */ `
  varying vec2 vUv;
  varying vec2 vGround;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vGround = world.xz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const contactMaterial = new THREE.ShaderMaterial({
  vertexShader: markVertex,
  fragmentShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      float r = length(vUv - 0.5) * 2.0;
      float contact = 1.0 - smoothstep(0.52, 0.78, r);
      float penumbra = 1.0 - smoothstep(0.32, 1.0, r);
      gl_FragColor = vec4(0.003, 0.004, 0.005, 0.57 * contact + 0.19 * penumbra);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
  transparent: true,
  depthWrite: false,
});

export function createPlinth(color) {
  const group = new THREE.Group();
  const body = new THREE.Mesh(bodyGeometry, makeBodyMaterial(color));
  body.name = 'Machined graphite specimen plinth';
  body.receiveShadow = true;
  group.add(body);

  const contact = new THREE.Mesh(floorQuad, contactMaterial);
  contact.position.y = -0.228;
  contact.scale.set(3.8, 1, 3.8);
  contact.renderOrder = -2;
  group.add(contact);
  return group;
}

export function createFloor() {
  const group = new THREE.Group();
  const surfaceMaterial = new THREE.ShaderMaterial({
    vertexShader: markVertex,
    fragmentShader: /* glsl */ `
      varying vec2 vGround;
      float gridDistance(vec2 p) {
        vec2 line = abs(fract(p + 0.5) - 0.5) / max(fwidth(p), vec2(0.0002));
        return min(line.x, line.y);
      }
      void main() {
        float strength = exp(-dot(vGround * vec2(0.066, 0.16), vGround * vec2(0.066, 0.16)));
        float grid = (1.0 - smoothstep(0.0, 1.0, gridDistance(vGround / 0.78)));
        float coverage = clamp(1.0 - 1.9 * max(fwidth(vGround.x), fwidth(vGround.y)), 0.0, 1.0);
        vec3 graphite = vec3(0.0045, 0.0062, 0.0075);
        vec3 ruled = vec3(0.009, 0.012, 0.014) * grid * coverage * strength;
        gl_FragColor = vec4(graphite + ruled, 0.70 * strength);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
  });
  const surface = new THREE.Mesh(floorQuad, surfaceMaterial);
  surface.position.y = -0.23;
  surface.scale.set(70, 1, 62);
  surface.renderOrder = -3;
  group.add(surface);
  return group;
}
