import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const TAU = Math.PI * 2;
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;

function randomStream(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function hash(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y);
  const u = x - i, v = y - j;
  const a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
  return lerp(lerp(hash(i, j), hash(i + 1, j), a), lerp(hash(i, j + 1), hash(i + 1, j + 1), a), b);
}

function outline(angle) {
  return 0.99 + 0.08 * Math.cos(3 * angle + 0.4) + 0.066 * Math.sin(5 * angle)
    + 0.038 * Math.cos(8 * angle - 1) + 0.022 * Math.sin(13 * angle);
}

function height(x, z) {
  const ridge = Math.max(0, 1 - Math.abs(x + 0.21 + z * 0.34) * 1.35 - Math.abs(z + 0.20) * 1.45);
  return 1.67 - 0.17 * z + 0.17 * x + 0.47 * ridge +
    0.22 * (noise(x * 3 + 4, z * 3 + 2) - 0.30) + 0.075 * noise(x * 11, z * 11);
}

function crown(angle, r = 1) {
  const radius = r * outline(angle);
  const x = Math.cos(angle) * radius, z = Math.sin(angle) * radius * 0.80;
  return [x, height(x, z), z];
}

function batch() {
  return { positions: [], colors: [] };
}

function face(store, a, b, c, color, colorB = color, colorC = color) {
  store.positions.push(...a, ...b, ...c);
  store.colors.push(color.r, color.g, color.b, colorB.r, colorB.g, colorB.b, colorC.r, colorC.g, colorC.b);
}

function meshFrom(store, material) {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(store.positions, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(store.colors, 3));
  geom.computeVertexNormals();
  return new THREE.Mesh(geom, material);
}

function needleTree(store, random, x, y, z, h) {
  const trunk = new THREE.Color(0x6d4d2d);
  const hues = [0x174b38, 0x285d40, 0x376c4e, 0x315e42, 0x56835a].map(c => new THREE.Color(c));
  const sway = (random() - 0.5) * h * 0.13;
  const axis = f => [x + sway * f * f, y + h * f, z - h * 0.035 * f];
  const apex = axis(1);
  for (let k = 0; k < 5; k++) {
    const a = TAU * k / 5, b = TAU * (k + 1) / 5;
    face(store, [x + h * 0.021 * Math.cos(a), y, z + h * 0.021 * Math.sin(a)], apex,
      [x + h * 0.021 * Math.cos(b), y, z + h * 0.021 * Math.sin(b)], trunk);
  }
  for (let layer = 0; layer < 10; layer++) {
    const f = 0.22 + layer * 0.076, rotation = random() * TAU;
    const count = Math.floor(8 - layer * 0.32);
    for (let branch = 0; branch < count; branch++) {
      const a = rotation + TAU * (branch + random() * 0.25) / count;
      const len = h * (1.12 - f) * (0.22 + 0.11 * random());
      const center = axis(f), ca = Math.cos(a), sa = Math.sin(a);
      const p = (along, side, up) => [
        center[0] + ca * len * along - sa * len * side,
        center[1] + h * up, center[2] + sa * len * along + ca * len * side,
      ];
      const tip = p(1, 0, -0.03 - random() * 0.055);
      const left = p(0.57, -0.30, -0.060), right = p(0.58, 0.26, -0.07);
      const crest = p(0.32, 0, 0.05), base = p(-0.03, 0, 0.10);
      const shade = hues[Math.floor(random() * (hues.length - 1))].clone().lerp(hues[4], 0.20 * f);
      face(store, base, crest, left, shade);
      face(store, crest, tip, left, shade.clone().multiplyScalar(0.80));
      face(store, crest, right, tip, shade.clone().multiplyScalar(1.19));
      face(store, base, right, crest, shade);
    }
  }
}

function branch(store, path, baseWidth, color, sides = 4) {
  let previous;
  for (let k = 0; k < path.length; k++) {
    const r = baseWidth * (1 - 0.95 * k / (path.length - 1));
    const ring = Array.from({ length: sides }, (_, j) => [
      path[k][0] + Math.cos(j * TAU / sides) * r, path[k][1], path[k][2] + Math.sin(j * TAU / sides) * r,
    ]);
    if (previous) for (let j = 0; j < sides; j++) {
      const next = (j + 1) % sides;
      face(store, previous[j], previous[next], ring[j], color);
      face(store, previous[next], ring[next], ring[j], color);
    }
    previous = ring;
  }
}

// Break a cylindrical surface into angled fault blocks. The angular field wraps at the seam.
function fracture(a, d) {
  const n = 20;
  const u = a / TAU * n + 0.9 * d + 0.14 * Math.sin(3 * a + d * 4);
  const v = d * 4.4 + 0.56 * Math.sin(3 * a) + 0.24 * Math.cos(7 * a + d);
  const i = Math.floor(u), j = Math.floor(v);
  let nearest = 10, second = 10, value = 0.5;
  for (let x = i - 1; x <= i + 1; x++) for (let y = j - 1; y <= j + 1; y++) {
    const ix = (x % n + n) % n;
    const px = x + 0.12 + 0.76 * hash(ix, y);
    const py = y + 0.12 + 0.76 * hash(ix + 13, y + 43);
    const dist = (px - u) ** 2 + (py - v) ** 2;
    if (dist < nearest) {
      second = nearest;
      nearest = dist;
      value = hash(ix + 61, y + 23);
    } else if (dist < second) second = dist;
  }
  return { seam: Math.exp(-17 * (second - nearest)), face: value };
}

function detailMaterial() {
  const mat = new THREE.MeshStandardMaterial({vertexColors:true, roughness:0.93, side:THREE.DoubleSide});
  mat.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 vStone;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvStone = position;\n#ifdef USE_INSTANCING\nvStone *= 0.21;\n#endif');
    shader.fragmentShader = `
      varying vec3 vStone;
      float earthHash(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.zyx + 33.37);
        return fract((p.x + p.y) * p.z);
      }
      float earthNoise(vec3 p) {
        vec3 i = floor(p), f = fract(p);
        f = f * f * (3. - 2. * f);
        return mix(mix(mix(earthHash(i), earthHash(i+vec3(1,0,0)),f.x),
          mix(earthHash(i+vec3(0,1,0)),earthHash(i+vec3(1,1,0)),f.x),f.y),
          mix(mix(earthHash(i+vec3(0,0,1)),earthHash(i+vec3(1,0,1)),f.x),
          mix(earthHash(i+vec3(0,1,1)),earthHash(i+vec3(1,1,1)),f.x),f.y),f.z);
      }
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      float grain = earthNoise(vStone * 76.);
      float rough = earthNoise(vStone * 25. + grain * 0.22);
      float lithology = earthNoise(vStone * 6.9 + rough * 0.62);
      float fault = vStone.y * 54. + vStone.x * 17. + 7.7 * earthNoise(vStone * 3.6);
      float layer = abs(sin(fault + 1.65 * rough));
      float stone = 1. - smoothstep(0.012, 0.13, vColor.g - vColor.r);
      float mineral = smoothstep(0.57, 0.88, lithology) * (1.-smoothstep(0.02,0.24,layer));
      diffuseColor.rgb *= (0.65 + 0.36 * grain + 0.27 * rough) * mix(0.78,1.17,lithology);
      diffuseColor.rgb += stone * (vec3(.035,.033,.026) * mineral + vec3(.035,.034,.029) * smoothstep(.89,.99,grain));
    `).replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      float relief = rough * 0.008 + grain * 0.0018;
      vec3 dpX = dFdx(-vViewPosition), dpY = dFdy(-vViewPosition);
      vec3 bx = cross(dpY,normal), by = cross(normal,dpX);
      float det = dot(dpX,bx);
      normal = normalize(abs(det) * normal - sign(det) * (dFdx(relief)*bx + dFdy(relief)*by));
    `);
  };
  return mat;
}

export function createEarth() {
  const random = randomStream(40217);
  const group = new THREE.Group(), island = new THREE.Group();
  group.add(island);
  const terrain = batch(), plants = batch();
  const rockLow = new THREE.Color(0x454a45), rockHigh = new THREE.Color(0x8d8c7f);
  const soil = new THREE.Color(0x574637);
  const mossDark = new THREE.Color(0x214a35), mossBright = new THREE.Color(0x688749);
  const angles = Array.from({length: 128}, (_, i) => TAU * (i + (random() - 0.5) * 0.38) / 128);
  function greens(x, z) {
    return mossDark.clone().lerp(mossBright, clamp(noise(x * 5, z * 5) * 0.83 + noise(x * 20, z * 20) * 0.28, 0, 1));
  }
  function topColor(p) {
    const [x,y,z] = p;
    const exposed = clamp((y - 2.06) * 5 + noise(x * 9, z * 9) * 0.40 - 0.23, 0, 0.95);
    return greens(x, z).lerp(rockHigh, exposed);
  }
  function join(a, b, paint, store) {
    for (let j = 0; j < a.length; j++) {
      const j2 = (j + 1) % a.length;
      const ca = paint(a[j]), cb = paint(a[j2]), cc = paint(b[j]), cd = paint(b[j2]);
      face(store, a[j], a[j2], b[j], ca, cb, cc);
      face(store, a[j2], b[j2], b[j], cb, cd, cc);
    }
  }
  let last = null;
  for (let row = 0; row <= 16; row++) {
    const ring = angles.map(a => crown(a, Math.max(0.002, row / 16)));
    if (last) join(last, ring, topColor, terrain);
    last = ring;
  }

  const sideColors = new WeakMap();
  const stoneColor = point => sideColors.get(point) || topColor(point);
  function wall(a, d) {
    const [x,y,z] = crown(a);
    const joint = fracture(a,d);
    const rough = noise(7 * Math.cos(a) + d * 8, 11 * Math.sin(a) + d * 7);
    const wear = Math.min(1,d * 10) * (1 - d * 0.75);
    const scale = 0.07 + 0.93 * (1 - d ** 1.55) ** 0.61;
    const pillar = 0.072 * Math.sin(a*6+0.3) + 0.065 * Math.cos(a*11+d*0.8);
    const ledge = (joint.face - 0.48) * 0.136 - joint.seam * 0.077 + (rough-0.5)*0.075;
    const rad = scale + wear * (pillar + ledge);
    const thickness = 1.34 + 0.14*Math.cos(3*a) + 0.10*Math.sin(5*a+1.5);
    const tipBlend = clamp((d-0.58)/0.42,0,1);
    const tipY = 0.32 + 0.055*Math.cos(4*a) + (1-d)*1.23;
    const ry = lerp(y-d*thickness+wear*0.064*Math.sin(a*7-d*1.3), tipY, tipBlend);
    const p = [x*rad-d*0.12, ry, z*rad+d*0.06];
    return {p, joint, rough};
  }
  for (let row = 1; row <= 52; row++) {
    const depth = row / 52;
    const ring = angles.map(a => {
      const {p,joint,rough} = wall(a,depth);
      const [x,y,z] = p;
      const tundra = noise(x*4+7,z*5);
      const lightness = 0.23 + 0.43 * joint.face + 0.24 * rough + 0.17 * noise(y*14+x*3,z*9);
      const c = rockLow.clone().lerp(rockHigh,lightness).lerp(soil, 0.26 * noise(x*4+y,z*5));
      c.multiplyScalar((0.89 + 0.13*rough) * (1-0.42*joint.seam) * (1-0.18*depth));
      let moss = clamp(1.75 - depth*6.9 - (1-tundra)*2 + 0.27*rough,0,1);
      moss *= clamp(1.2-0.25*joint.seam,0,1);
      sideColors.set(p,c.lerp(greens(x,z),moss));
      return p;
    });
    join(last,ring,stoneColor,terrain);
    last = ring;
  }
  for (let j = 0; j < last.length; j++) {
    face(terrain, last[j], last[(j + 1) % last.length], [-0.12, 0.24, 0.06], rockLow);
  }
  const mainRock = meshFrom(terrain, detailMaterial());
  island.add(mainRock);

  // Loose fragments and outcrops use irregular, split planes of slate.
  const mineral = detailMaterial();
  const chunkCube = new THREE.BoxGeometry(2,2,2,7,7,7);
  chunkCube.deleteAttribute('normal');
  chunkCube.deleteAttribute('uv');
  const chunkShape = mergeVertices(chunkCube);
  chunkCube.dispose();
  const chunkPoints = chunkShape.getAttribute('position');
  const chipColors = [];
  const planes = [[0.71,0.63,0.31,0.91],[-0.42,-0.74,0.53,0.88],[0.52,-0.17,-0.82,0.90],[-0.59,0.46,-0.66,0.90]];
  for (let i = 0; i < chunkPoints.count; i++) {
    let x=chunkPoints.getX(i), y=chunkPoints.getY(i), z=chunkPoints.getZ(i);
    const radius = Math.hypot(x,y,z);
    const bevel = 0.49 + 0.51/radius;
    x*=bevel; y*=bevel; z*=bevel;
    for (const [nx,ny,nz,d] of planes) {
      const cut=Math.max(0,x*nx+y*ny+z*nz-d);
      x-=cut*nx; y-=cut*ny; z-=cut*nz;
    }
    const n = noise(x*2.7+z*0.7,y*2.4+z*1.3);
    const drift=0.85+0.22*n;
    chunkPoints.setXYZ(i,(x+0.24*y)*drift, y*drift + 0.09*Math.sin(x*2.4-z), (z-0.14*x)*drift);
    const chroma=0.75+0.24*n;
    chipColors.push(chroma*0.97,chroma,chroma*0.99);
  }
  chunkShape.setAttribute('color',new THREE.Float32BufferAttribute(chipColors,3));
  chunkShape.computeVertexNormals();
  const placements = [];
  for (let i = 0; i < 70; i++) {
    const p=crown(random()*TAU,Math.sqrt(random())*0.98);
    const s=0.014+random()**3*0.076;
    placements.push({p:[p[0],p[1]+s*0.08,p[2]],scale:[s*(1.1+random()),s*0.45,s*(0.62+0.8*random())],
      rotation:[(random()-0.5)*0.8,random()*TAU,random()*0.65],color:rockHigh.clone().lerp(mossDark,random()*0.64)});
  }
  // Jointed slabs protrude from the cliff in overlapping families of rough, tilted planes.
  for (let i=0;i<94;i++) {
    const a=random()*TAU, d=0.13+random()*0.80, {p,joint}=wall(a,d);
    const s=0.031+random()**2*0.113;
    p[0]+=Math.cos(a)*s*0.15; p[2]+=Math.sin(a)*s*0.15;
    placements.push({p,scale:[s*(0.62+random()*0.69),s*(1.04+random()*1.22),s*0.52],
      rotation:[0.06+(random()-0.5)*0.32,Math.PI*0.5-a+(random()-0.5)*0.32,-0.17+(random()-0.5)*0.46],
      color:rockLow.clone().lerp(rockHigh,0.40+joint.face*0.49)});
  }
  const floating = [];
  for (let i=0;i<29;i++) {
    const a=random()*TAU, y=0.25+random()*1.18;
    const r=lerp(0.53,1.10,y/1.55)*(0.85+0.20*random());
    const s=i<3?0.071+random()*0.044:0.013+random()**2*0.068;
    floating.push({index:placements.length,phase:random()*TAU,speed:0.32+random()*0.40});
    placements.push({p:[Math.cos(a)*r,y,Math.sin(a)*r*0.85],scale:[s*(0.53+random()*0.78),s*(0.75+random()),s*(0.48+random()*0.5)],
      color:rockHigh.clone().lerp(soil,random()*0.5)});
  }
  const shards = new THREE.InstancedMesh(chunkShape,mineral,placements.length);
  shards.frustumCulled = false;
  const temp = new THREE.Object3D();
  placements.forEach((item,i) => {
    item.rotation ??= [random()*TAU,random()*TAU,random()*TAU];
    temp.position.fromArray(item.p); temp.rotation.set(...item.rotation); temp.scale.fromArray(item.scale); temp.updateMatrix();
    shards.setMatrixAt(i,temp.matrix); shards.setColorAt(i,item.color);
  });
  island.add(shards);

  // Root fans follow individual cracks and break apart at the exposed ends.
  const rootHue = new THREE.Color(0x76613b);
  for (let i = 0; i < 41; i++) {
    const a = random() * TAU;
    const start = crown(a, 1.008), len = 0.14 + random() ** 2 * 0.56;
    const path = [];
    for (let k = 0; k < 7; k++) {
      const f = k / 6;
      path.push([start[0] * (1 - f * 0.10) + Math.sin(a * 19 + f * 6) * 0.019,
        start[1] - f * len, start[2] * (1 - f * 0.10) + Math.cos(f * 8 + a) * 0.018]);
    }
    branch(plants,path,0.006+len*0.014,rootHue);
    const p = path[3], dx = (random()-0.5)*0.14;
    branch(plants,[p,[p[0]+dx*0.55,p[1]-len*0.15,p[2]+0.02],[p[0]+dx,p[1]-len*0.43,p[2]+0.018]],0.009,rootHue);
  }
  const trees = [[-0.48,-0.23,0.72],[-0.64,-0.07,0.45],[-0.29,-0.39,0.46],[0.40,-0.29,0.61],
    [0.56,-0.24,0.44],[0.29,-0.42,0.43],[0.57,0.09,0.33],[-0.76,0.16,0.29],[-0.40,0.12,0.31],
    [-0.74,-0.19,0.32],[0.73,-0.08,0.25],[0.25,0.26,0.23],[-0.16,-0.54,0.36],[0.07,-0.43,0.29]];
  trees.forEach(([x,z,h]) => needleTree(plants,random,x,height(x,z)-0.015,z,h));
  const grassColors = [0x386442,0x608450,0x386a38,0x718752].map(c=>new THREE.Color(c));
  for (let i = 0; i < 1800; i++) {
    const p = crown(random()*TAU,Math.sqrt(random()) * 0.997);
    const h = 0.025 + random() ** 2 * 0.066, w = 0.004 + 0.006 * random(), a = random()*TAU;
    const c = grassColors[Math.floor(random()*4)];
    const [x,y,z] = p;
    face(plants,[x-Math.cos(a)*w,y-0.008,z-Math.sin(a)*w],[x+Math.sin(a)*h*0.43,y+h,z+Math.cos(a)*h*0.43],
      [x+Math.cos(a)*w,y-0.008,z+Math.sin(a)*w],c.clone().multiplyScalar(0.72),c,c);
  }
  const vegetation = meshFrom(plants,new THREE.MeshStandardMaterial({vertexColors:true,roughness:1,side:THREE.DoubleSide}));
  island.add(vegetation);

  const moteCount = 76, motePositions = new Float32Array(moteCount * 3), moteSizes = new Float32Array(moteCount);
  const moteSeeds = Array.from({length:moteCount},(_,i) => {
    moteSizes[i] = 0.62 + random() * 0.96;
    return [random()*TAU, 0.68 + random()*0.49, random(), 0.22+random()*0.62];
  });
  const dustGeom = new THREE.BufferGeometry();
  dustGeom.setAttribute('position',new THREE.BufferAttribute(motePositions,3));
  dustGeom.setAttribute('size',new THREE.BufferAttribute(moteSizes,1));
  const dust = new THREE.Points(dustGeom,new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,
    vertexShader:`attribute float size; void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      gl_PointSize=size*clamp(16./max(1.,gl_Position.w),0.8,2.4);}`,
    fragmentShader:`void main(){float a=1.-smoothstep(.08,.50,length(gl_PointCoord-.5)); if(a<.03) discard; gl_FragColor=vec4(.68,.67,.40,a*.54);}`,
  }));
  dust.frustumCulled = false;
  group.add(dust);

  function update(time) {
    island.position.y = 0.045 * Math.sin(time * 0.60);
    island.rotation.y = 0.12 + 0.14 * Math.sin(time * 0.18);
    island.rotation.z = 0.011 * Math.sin(time * 0.34);
    floating.forEach(({index,phase,speed}) => {
      const item = placements[index], wave = Math.sin(time*speed+phase);
      temp.position.fromArray(item.p);
      temp.position.y += wave*0.09; temp.position.x += Math.sin(time*speed*0.7+phase)*0.029;
      temp.rotation.set(item.rotation[0]+time*speed*0.19,item.rotation[1]+time*speed*0.22,item.rotation[2]+wave*0.09);
      temp.scale.fromArray(item.scale); temp.updateMatrix(); shards.setMatrixAt(index,temp.matrix);
    });
    shards.instanceMatrix.needsUpdate = true;
    moteSeeds.forEach(([phase,r,v,speed],i) => {
      const a = phase+time*0.10*speed, f = (v + time*0.052*speed)%1;
      motePositions[3*i] = Math.cos(a)*r + 0.025*Math.sin(phase+f*15);
      motePositions[3*i+1] = 0.17+f*2.21;
      motePositions[3*i+2] = Math.sin(a)*r*0.83;
    });
    dustGeom.attributes.position.needsUpdate = true;
  }
  update(0);
  return {group,update};
}
