import * as THREE from 'three';

function randomGenerator(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// A tileable turbulence volume keeps fine cloud detail stable as the camera orbits.
function makeCloudNoise(random) {
  const size = 64;
  const field = new Float32Array(size ** 3);
  for (const [period, amplitude] of [[4, 0.5], [8, 0.27], [16, 0.145], [32, 0.085]]) {
    const lattice = Float32Array.from({ length: period ** 3 }, random);
    const indices = new Uint8Array(size);
    const blends = new Float32Array(size);
    const mask = period - 1;
    for (let i = 0; i < size; i++) {
      const p = i * period / size;
      indices[i] = Math.floor(p);
      const t = p % 1;
      blends[i] = t * t * (3 - 2 * t);
    }
    for (let z = 0; z < size; z++) {
      const lo = indices[z] * period ** 2;
      const hi = ((indices[z] + 1) & mask) * period ** 2;
      for (let y = 0; y < size; y++) {
        const ya = indices[y] * period;
        const yb = ((indices[y] + 1) & mask) * period;
        for (let x = 0; x < size; x++) {
          const xa = indices[x], xb = (xa + 1) & mask, f = blends[x];
          const a = lattice[lo + ya + xa] * (1 - f) + lattice[lo + ya + xb] * f;
          const b = lattice[lo + yb + xa] * (1 - f) + lattice[lo + yb + xb] * f;
          const c = lattice[hi + ya + xa] * (1 - f) + lattice[hi + ya + xb] * f;
          const d = lattice[hi + yb + xa] * (1 - f) + lattice[hi + yb + xb] * f;
          field[x + size * (y + size * z)] += amplitude *
            ((a + (b - a) * blends[y]) * (1 - blends[z]) + (c + (d - c) * blends[y]) * blends[z]);
        }
      }
    }
  }
  const bytes = Uint8Array.from(field, value => Math.round(value * 255));
  const texture = new THREE.Data3DTexture(bytes, size, size, size);
  texture.format = THREE.RedFormat;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

const flow = /* glsl */ `
  uniform float uTime;
  vec2 axisAt(float h) {
    return vec2(-0.12 + 0.18*sin(6.3*h-1.35) + 0.095*h,
                0.10*sin(4.7*h+0.3)) +
           0.04*vec2(sin(h*7.0+0.67*uTime), cos(h*4.0+0.49*uTime));
  }
  float radiusAt(float h) {
    h = clamp(h,0.,1.);
    return 0.027 + 0.45*pow(h,0.81) + 0.45*pow(h,2.75);
  }
`;

function makeVolume(uniforms) {
  const volume = new THREE.Mesh(
    new THREE.BoxGeometry(2.72, 3.18, 2.72).translate(0, 1.57, 0),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec3 vEntry;
        varying vec3 vDirection;
        void main() {
          vEntry = position;
          vec4 mv = modelViewMatrix * vec4(position, 1.);
          vec3 direction = projectionMatrix[3][3] > 0.5 ? vec3(0.,0.,-1.) : mv.xyz;
          vDirection = (inverse(modelViewMatrix) * vec4(direction, 0.)).xyz;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp sampler3D;
        uniform sampler3D uNoise;
        varying vec3 vEntry;
        varying vec3 vDirection;
        ${flow}

        float density(vec3 p) {
          float h = (p.y-0.07)/2.79;
          if (h < -0.02 || h > 1.105) return 0.;
          vec2 d = p.xz-axisAt(h);
          float rad = length(d);
          float r = radiusAt(h);
          float allowance = 0.12+0.27*r;
          if (rad > r + allowance) return 0.;
          float spin = 0.57*uTime - 6.3*h + 0.55*sin(5.9*h-0.28*uTime);
          float ca=cos(spin), sa=sin(spin);
          vec2 sw = mat2(ca,sa,-sa,ca)*d;
          vec3 coord = vec3(sw.x*0.62, h*1.38-0.033*uTime, sw.y*0.62);
          float n = texture(uNoise, coord).r - 0.5;
          float fine = texture(uNoise, coord*2.71 + vec3(.22,.46,.30)).r - 0.5;
          float a=atan(sw.y,sw.x+0.00001);
          float folds = 0.52 + 0.48*sin(h*36.0 + a*2. + 7.*n + 0.7*sin(a*3.-h*11.));
          float coast = r * (0.94 + 0.1*sin(a*3.+h*6.0) + 0.115*folds)
                       + (0.17+0.66*r)*n + (0.065+0.125*r)*fine;
          float shell = (coast-rad)/(0.04+0.255*r);
          float outer = smoothstep(-0.88,0.9,shell);
          float core = 1. - smoothstep(0.45, 2.8, shell)*smoothstep(0.06,0.54,h)*0.83;
          float top = 0.957 + n*0.145 + fine*0.071 + d.x*0.062 + d.y*0.025;
          float cap = 1.-smoothstep(top-0.062, top+0.075, h);
          float bottom = smoothstep(-0.015,0.048,h);
          float striation = smoothstep(0.03,0.95,folds+1.9*fine);
          return outer*core*cap*bottom * (0.34 + 0.84*striation)
               * clamp(0.83+2.8*n+1.55*fine,0.06,1.55);
        }

        void main(){
          vec3 rd = normalize(vDirection);
          vec3 bounds = mix(vec3(-1.36,-.02,-1.36), vec3(1.36,3.16,1.36), step(vec3(0.),rd));
          vec3 crossing = (bounds-vEntry) / (rd+mix(vec3(-.000001),vec3(.000001),step(vec3(0.),rd)));
          float distanceInBox = min(crossing.x, min(crossing.y, crossing.z));
          if (distanceInBox <= 0.) discard;
          float dt = distanceInBox/44.;
          float jitter = fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
          vec3 p = vEntry+rd*dt*jitter;
          vec3 sum = vec3(0.);
          float transmit = 1.;
          const vec3 light = vec3(-0.61,0.72,0.33);
          for(int i=0; i<44; i++) {
            float den = density(p);
            if(den > 0.006){
              float shade = 0.65*density(p+light*0.13) + 0.35*density(p+light*0.39);
              float lit = exp(-shade*2.6);
              float h = clamp(p.y/2.86,0.,1.);
              vec2 d = p.xz-axisAt(h);
              float key = clamp(0.55 - d.x/(radiusAt(h)+0.13)*0.23 + d.y*0.14,0.,1.);
              vec3 ink = mix(vec3(.155,.129,.248),vec3(.36,.328,.492),key);
              vec3 silver = mix(vec3(.68,.68,.83),vec3(1.25,1.20,1.43),key);
              vec3 tint = mix(ink,silver,lit);
              float opacity = 1.-exp(-den*dt*(4.7+1.08*(1.-h)));
              sum += transmit*opacity*tint;
              transmit *= 1.-opacity;
              if(transmit < 0.025) break;
            }
            p += rd*dt;
          }
          float alpha = 1.-transmit;
          if(alpha < 0.002) discard;
          gl_FragColor=vec4(sum/max(alpha,0.0001),alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    }),
  );
  return volume;
}

function makeFilaments(random, uniforms) {
  const segments = 52;
  const positions = [], params = [], shape = [], uv = [], indices = [];
  for (let bundle = 0; bundle < 48; bundle++) {
    const h = random() * 0.85;
    const run = 0.06 + random()*0.17;
    const phase = random()*Math.PI*2;
    const radial = 1.05 + random()*0.32;
    const speed = 0.38 + random()*0.49;
    const sweep = 0.95 + random()*2.75;
    const count = 1 + Math.floor(random()*3);
    for (let strand = 0; strand < count; strand++) {
      const start = positions.length/3;
      const offset = (random()-0.5)*0.015;
      const spread = (random()-0.5)*0.035;
      const thickness = 0.0018 + random()*0.0043;
      const alpha = 0.13 + random()*0.26;
      for (let i = 0; i <= segments; i++) {
        for (const edge of [-1, 1]) {
          positions.push(0,0,0);
          params.push(h+offset, run, phase+spread, radial+spread);
          shape.push(speed,sweep,thickness,alpha);
          uv.push(i/segments,edge);
        }
        const a = start + i*2;
        if(i<segments) indices.push(a,a+1,a+2,a+1,a+3,a+2);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geometry.setAttribute('aPath',new THREE.Float32BufferAttribute(params,4));
  geometry.setAttribute('aShape',new THREE.Float32BufferAttribute(shape,4));
  geometry.setIndex(indices);
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms, side: THREE.DoubleSide, transparent: true, depthWrite:false,
    vertexShader: /* glsl */ `
      attribute vec4 aPath;
      attribute vec4 aShape;
      varying float vOpacity;
      ${flow}
      void main(){
        float u = uv.x;
        float h = aPath.x + aPath.y*u;
        float a = aPath.z + aShape.x*uTime + aShape.y*u + 3.8*h;
        h += 0.024*sin(a*1.8 + 10.*h) + 0.01*sin(a*3.+13.*h);
        vec2 ring = vec2(cos(a),sin(a));
        float r = radiusAt(h)*aPath.w + 0.032*sin(a*3.+h*12.);
        vec2 xz = axisAt(h) + ring*r;
        float taper = pow(max(0.,sin(3.14159*u)),0.65);
        vec3 p = vec3(xz.x,0.07+2.79*h+uv.y*taper*aShape.z,xz.y);
        vec3 facing = normalize((inverse(modelViewMatrix)*vec4(0.,0.,1.,0.)).xyz);
        vOpacity = aShape.w*taper*(0.32+0.68*smoothstep(-0.55,0.67,dot(ring,facing.xz)))*
          (0.68+0.32*sin(7.3*u+aPath.z+uTime*0.28));
        gl_Position = projectionMatrix*modelViewMatrix*vec4(p,1.);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vOpacity;
      void main() {
        gl_FragColor = vec4(.72,.73,.92,vOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return mesh;
}

function makeAerosol(random, uniforms) {
  const count = 270;
  const data = Float32Array.from({length:count*4}, random);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(new Float32Array(count*3),3));
  geometry.setAttribute('aDust',new THREE.Float32BufferAttribute(data,4));
  const points = new THREE.Points(geometry,new THREE.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,
    vertexShader: /* glsl */ `
      uniform float uPixelRatio;
      attribute vec4 aDust;
      varying float vOpacity;
      ${flow}
      void main() {
        float h = fract(aDust.x+uTime*(0.027+0.031*aDust.z));
        float a = aDust.y*6.283+uTime*(0.72+aDust.w*0.56)+3.4*h;
        float r = radiusAt(h)*(1.1+0.26*aDust.w)+0.025+0.16*aDust.z;
        vec2 p = axisAt(h)+vec2(cos(a),sin(a))*r;
        gl_Position = projectionMatrix*modelViewMatrix*vec4(p.x,0.07+h*2.85,p.y,1.);
        gl_PointSize =(0.85+2.35*pow(aDust.w,5.0))*uPixelRatio;
        vOpacity = (0.13+0.52*aDust.w)*smoothstep(0.,0.07,h)*(1.-smoothstep(.91,1.,h));
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vOpacity;
      void main() {
        float r = length(gl_PointCoord*2.-1.);
        gl_FragColor = vec4(0.79,0.80,0.99,(1.-smoothstep(.16,1.,r))*vOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  }));
  points.frustumCulled = false;
  points.renderOrder = 1;
  return points;
}

export function createAir() {
  const group = new THREE.Group();
  group.name = 'Condensation vortex';
  const random = randomGenerator(70411);
  const uniforms = {
    uTime: { value:0 },
    uNoise: { value:makeCloudNoise(random) },
    uPixelRatio: { value:Math.min(globalThis.devicePixelRatio || 1, 2) },
  };
  group.add(makeVolume(uniforms),makeFilaments(random, uniforms),makeAerosol(random, uniforms));
  return { group, update(time) { uniforms.uTime.value = time; } };
}
