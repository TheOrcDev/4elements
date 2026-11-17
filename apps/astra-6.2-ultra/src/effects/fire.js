import * as THREE from 'three';

function randomSequence(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// A repeating, filtered three-dimensional noise field keeps the flame continuous
// when the camera passes from one side of the sculpture to the other.
function noiseVolume(random) {
  const size = 64;
  const values = new Uint8Array(size ** 3);
  for (let i = 0; i < values.length; i++) values[i] = random() * 256;
  const texture = new THREE.Data3DTexture(values, size, size, size);
  texture.format = THREE.RedFormat;
  texture.type = THREE.UnsignedByteType;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

const noiseFunctions = /* glsl */`
  uniform highp sampler3D uNoise;
  float noise3d(vec3 p) {
    vec3 f = fract(p);
    vec3 uv = (floor(p) + f * f * (3.0 - 2.0 * f) + 0.5) / 64.0;
    return texture(uNoise, uv).r * 2.0 - 1.0;
  }
`;

function flameVolume(noise, clock) {
  const box = new THREE.BoxGeometry(2.4, 3.24, 2.4);
  box.translate(0, 1.62, 0);

  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    uniforms: { uNoise: { value: noise }, uTime: clock },
    vertexShader: /* glsl */`
      varying vec3 vLocal;
      varying vec3 vEye;
      varying vec3 vDirection;
      varying float vOrthographic;
      void main() {
        vLocal = position;
        mat4 cameraToObject = inverse(modelViewMatrix);
        vEye = cameraToObject[3].xyz;
        vDirection = normalize((cameraToObject * vec4(0., 0., -1., 0.)).xyz);
        vOrthographic = projectionMatrix[3][3];
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: /* glsl */`
      uniform float uTime;
      varying vec3 vLocal;
      varying vec3 vEye;
      varying vec3 vDirection;
      varying float vOrthographic;
      ${noiseFunctions}

      float tongue(vec3 p, vec2 root, float height, float radius, float phase) {
        float h = clamp((p.y - 0.06) / height, 0.0, 1.0);
        vec2 center = root * (1.0 - 0.58 * h);
        center += vec2(sin(phase + 4.8*h - uTime*1.50),
                       cos(phase + 4.0*h - uTime*1.33)) * (0.045 + 0.285*h);
        center.x += 0.23*h*h;
        float r = radius * pow(max(0.0, 1.0 - h), 0.72);
        r *= 0.93 + 0.12*sin(phase + h*11.0 - uTime*2.5);
        return min(r - length(p.xz - center), (height - p.y) * 0.37);
      }

      void main() {
        vec3 rd = normalize(mix(normalize(vLocal-vEye), vDirection, vOrthographic));
        vec3 ro = mix(vEye, vLocal - rd*9.0, vOrthographic);
        vec3 safeRD = sign(rd + 1.e-7) * max(abs(rd), vec3(1.e-6));
        vec3 t0 = (vec3(-1.2, 0.0, -1.2)-ro) / safeRD;
        vec3 t1 = (vec3(1.2, 3.24, 1.2)-ro) / safeRD;
        vec3 lower = min(t0,t1), upper = max(t0,t1);
        float nearT = max(0.,max(lower.x,max(lower.y,lower.z)));
        float farT = min(upper.x,min(upper.y,upper.z));
        float stepLength = (farT - nearT) / 49.0;
        if (stepLength <= 0.) discard;
        float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
        vec3 p = ro + rd*(nearT + jitter*stepLength);
        vec3 color = vec3(0.);
        float alpha = 0.;

        for (int i=0; i<49; ++i) {
          float y = p.y;
          vec3 q = p * vec3(2.8,1.68,2.8);
          q.y -= uTime*1.85;
          float eddy = noise3d(q * 0.95 + vec3(27.2,18.7,9.3));
          float twist = noise3d(q * 0.85 + vec3(2.5,40.1,24.3));
          vec3 warped = p;
          warped.xz += vec2(eddy,twist) * (0.23 + y*0.052);
          float body = tongue(warped,vec2(-0.07,-0.03),2.91 + 0.13*sin(uTime*1.9),0.57,0.7);
          body = max(body,tongue(warped,vec2(-0.49,0.10),1.72,0.37,3.4));
          body = max(body,tongue(warped,vec2(0.41,0.23),2.11,0.37,1.6));
          body = max(body,tongue(warped,vec2(0.06,-0.51),1.51,0.35,5.0));
          body = max(body,tongue(warped,vec2(-0.12,0.49),1.19,0.33,4.0));

          vec3 folds = q + vec3(twist,eddy,twist) * 1.18;
          float n = noise3d(folds*1.56 + vec3(8.4,13.2,19.6));
          float detail = noise3d(folds*3.92 + vec3(19.5,23.2,0.7));
          float field = body + n*0.185 + detail*0.061;
          float heat = clamp(field*1.85 + 0.16 + 0.145*eddy + 0.10*detail - y*0.057, 0.,1.);
          float density = smoothstep(-0.055,0.095,field);
          density *= smoothstep(0.015,0.205,y);
          float opacity = 1.0 - exp(-density*stepLength*(3.6+4.0*heat));
          vec3 emission = mix(vec3(0.77,0.018,0.0015),vec3(2.25,0.245,0.006),
                              smoothstep(0.015,0.39,heat));
          emission = mix(emission,vec3(3.75,1.38,0.095),smoothstep(0.27,0.70,heat));
          emission = mix(emission,vec3(4.15,3.02,1.32),smoothstep(0.60,1.0,heat));
          color += (1.0-alpha) * emission * opacity;
          alpha += (1.0-alpha) * opacity;
          if (alpha>0.994) break;
          p += rd*stepLength;
        }
        if(alpha < 0.003) discard;
        gl_FragColor = vec4(color/max(alpha,0.001),alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  const mesh = new THREE.Mesh(box, material);
  mesh.renderOrder = 4;
  return mesh;
}

function coalBed(noise, clock, random) {
  const geometry = new THREE.IcosahedronGeometry(1, 1);
  const material = new THREE.ShaderMaterial({
    uniforms: {uNoise: {value: noise}, uTime: clock},
    vertexShader: /* glsl */`
      varying vec3 vRock;
      varying vec3 vNormal;
      varying float vSeed;
      void main() {
        vec4 p = instanceMatrix * vec4(position,1.);
        vRock = position;
        vNormal = normalize(mat3(instanceMatrix)*normal);
        vSeed = instanceMatrix[3].x*13.81 + instanceMatrix[3].z*6.3;
        gl_Position = projectionMatrix * modelViewMatrix * p;
      }
    `,
    fragmentShader: /* glsl */`
      uniform float uTime;
      varying vec3 vRock;
      varying vec3 vNormal;
      varying float vSeed;
      ${noiseFunctions}
      void main() {
        vec3 p = vRock + vSeed;
        float field = noise3d(p*2.5) + 0.26*noise3d(p*6.4) + 0.07*noise3d(p*16.0);
        float grain = noise3d(p*22.0)*0.5+0.5;
        float fissure = exp(-abs(field)*16.0);
        float heat = fissure * (0.75 + 0.16*sin(vSeed*7.0+uTime*2.2));
        vec3 rock = vec3(0.026,0.023,0.026) * (0.30 + 1.37*grain);
        rock += vec3(0.21,0.018,0.003)*max(0.,dot(normalize(vNormal),vec3(-0.4,0.85,0.32)));
        vec3 color = rock + vec3(1.65,0.15,0.002)*heat*heat;
        gl_FragColor=vec4(color,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  const coals = new THREE.InstancedMesh(geometry, material, 56);
  const instance = new THREE.Object3D();
  for (let i=0; i<coals.count; i++) {
    const angle = random()*Math.PI*2;
    const radius = Math.sqrt(random())*0.78;
    const size = 0.09 + random()*0.14;
    instance.position.set(Math.cos(angle)*radius, 0.06+random()*0.055, Math.sin(angle)*radius*0.91);
    instance.rotation.set(random()*1.15,random()*3.0,random()*0.42);
    instance.scale.set(size*(0.88+random()*0.65),size*0.54,size);
    instance.updateMatrix();
    coals.setMatrixAt(i,instance.matrix);
  }
  return coals;
}

function risingSparks(clock, random) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute([
    -1,-1,0, 1,-1,0, 1,1,0, -1,-1,0, 1,1,0, -1,1,0
  ],3));
  const count = 216;
  const values = new Float32Array(count*4);
  for (let i=0; i<values.length; i++) values[i]=random();
  geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(values,4));
  geometry.instanceCount=count;
  const material = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
    uniforms:{uTime:clock},
    vertexShader: /* glsl */`
      attribute vec4 seed;
      uniform float uTime;
      varying vec2 vUv;
      varying float vLight;
      varying float vHue;
      void main() {
        float t = fract(seed.y + uTime*(0.16 + 0.23*seed.z));
        float angle = seed.x*6.28318 + t*(0.60+seed.z*1.5);
        float r = 0.20 + 0.62*sqrt(seed.w) + t*(seed.w-0.53)*0.75;
        vec3 p = vec3(cos(angle)*r,t*(1.55+1.72*seed.x)+0.10,sin(angle)*r);
        p.x += t*t*0.26+0.12*sin(t*8.0+seed.x*24.0);
        p.z += 0.12*t*sin(t*6.0+seed.w*13.0);
        float size=0.0055 + 0.005*seed.x;
        vec4 view = modelViewMatrix*vec4(p,1.0);
        vec2 dims=vec2(size,size*(1.3+3.5*seed.w));
        vec2 off = position.xy*dims;
        off.x += off.y*(0.21*sin(angle*2.0+t*11.0));
        view.xy += off;
        vUv=position.xy;
        float glint=sin(21.0*t+17.0*seed.y);
        vLight=smoothstep(0.,0.10,t)*(1.-smoothstep(0.57,1.,t))*(0.53+0.47*glint*glint);
        vHue=seed.w;
        gl_Position=projectionMatrix*view;
      }
    `,
    fragmentShader: /* glsl */`
      varying vec2 vUv;
      varying float vLight;
      varying float vHue;
      void main() {
        float d=dot(vUv,vUv);
        if(d>1.0)discard;
        gl_FragColor=vec4(mix(vec3(2.45,0.16,0.007),vec3(3.35,1.16,0.12),vHue),
                           (1.0-smoothstep(0.1,1.,d))*vLight);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  const sparks = new THREE.Mesh(geometry,material);
  sparks.frustumCulled = false;
  sparks.renderOrder=5;
  return sparks;
}

export function createFire() {
  const group = new THREE.Group();
  group.name='Fire';
  const random = randomSequence(14921);
  const noise = noiseVolume(random);
  const clock = {value:0};
  group.add(coalBed(noise,clock,random),flameVolume(noise,clock),risingSparks(clock,random));
  return { group, update(time) { clock.value = time; } };
}
