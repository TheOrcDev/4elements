import * as THREE from 'three';

const TAU = Math.PI * 2;
const curve = new THREE.CatmullRomCurve3([
  [0.84, 0.045], [0.29, 0.085], [-0.35, 0.16], [-0.69, 0.38],
  [-0.80, 0.77], [-0.77, 1.27], [-0.66, 1.77], [-0.40, 2.19],
  [0.02, 2.46], [0.40, 2.50], [0.68, 2.36], [0.78, 2.16],
  [0.76, 1.98], [0.68, 1.87],
].map(([x, y]) => new THREE.Vector3(x, y, 0)), false, 'catmullrom', 0.45);

const smooth = THREE.MathUtils.smoothstep;
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

function waterSurface(t, a) {
  const c = curve.getPoint(t);
  const d = curve.getTangent(t);
  const side = Math.sin(a);
  const face = Math.cos(a);
  const emergence = smooth(t, 0.02, 0.36);
  const foam = smooth(t, 0.46, 0.77);
  const shoulder = Math.sin(Math.PI * t) ** 0.75;
  const thickness = (0.025 + 0.37 * shoulder) * (1 - 0.80 * smooth(t, 0.58, 1));
  const width = (0.79 - 0.16 * t + 0.045 * Math.sin(5.2*t)) * (0.35+0.65*smooth(t,0,0.17));
  const lengthwise = t * 10.1;
  const undulation = Math.sin(5.8*side + 2.4*t) * Math.sin(8.0*t - 2.8*side);
  const chop = 0.082 * Math.sin(8.5 * side + lengthwise + undulation)
    + 0.061 * Math.sin(18.1 * side - 0.63 * lengthwise + 1.9 * undulation)
    + 0.023 * Math.cos(35.5 * side + 1.7 * lengthwise);
  const edge = Math.abs(side);
  const skew = 0.21 * side + 0.06 * Math.sin(side * 6.6 + 5.8 * t) + 0.08 * undulation;
  const rake = 1 - 0.145 * edge ** 2 - 0.07 * side + foam * chop * 0.36;
  const ridge = emergence * (0.032 * undulation + 0.022 * Math.sin(16.4*side+15.0*t+1.9*undulation)
    + 0.013 * Math.sin(39*side - 18*t + 1.6*Math.sin(8.3*t+3.1*side)));
  const rift = Math.sin(10.1*side+17.3*t) * Math.cos(15.6*side-14.9*t);
  return v3(
    c.x * (1-edge*0.09) + skew*emergence - d.y*(thickness+ridge)*face + 0.05*foam*rift,
    Math.max(0.012, c.y*rake + d.x*(thickness+ridge)*face + foam*chop),
    width*side + 0.12*Math.sin(t*4.3-0.6) + emergence*(0.057*undulation+0.032*rift),
  );
}

function parametricGrid(slices, sides, at) {
  const positions = [], uvs = [], indices = [];
  for (let i = 0; i <= slices; i++) {
    for (let j = 0; j <= sides; j++) {
      const u = i / slices, v = j / sides;
      positions.push(...at(u, v).toArray());
      uvs.push(u, v);
      if (i < slices && j < sides) {
        const a = i * (sides + 1) + j, b = a + sides + 1;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

const deform = `
vec3 swell(vec3 p, float t) {
  float high = smoothstep(0.06, 2.2, p.y);
  float sweep = sin(t * 1.32 + p.z * 3.1 - p.y * 1.22);
  p.x += high * (0.081 * sweep + 0.024 * sin(2.31 * t + p.z * 7.2 + p.y));
  p.y += high * (0.064 * sin(1.32 * t + p.z * 2.5 - p.x * 2.0)
                + 0.021 * sin(2.04 * t - p.z * 11.0 - p.x * 3.0));
  p.z += 0.012 * high * sin(t * 2.58 + p.y * 3.1 + p.z * 8.0);
  float breaker = smoothstep(1.30,2.35,p.y);
  vec3 turbulence = vec3(dot(p,vec3(6.7,8.2,5.3)),dot(p,vec3(-4.8,7.5,6.2)),dot(p,vec3(4.3,-5.7,6.4)));
  turbulence += 1.36*sin(p.zxy*3.5 + t*.59);
  vec3 eddy = sin(turbulence + vec3(.57,-.84,.65)*t);
  p += (.009+.034*breaker) * eddy * sin(1.28*turbulence.yzx + t*.37);
  return p;
}
`;

const liquidVertex = `
uniform float clock;
varying vec3 vWorld;
varying vec3 vLocal;
varying vec3 vNormal;
varying vec2 vFlow;
${deform}
void main() {
  vec3 p = swell(position, clock);
  vLocal = position;
  vWorld = (modelMatrix * vec4(p, 1.0)).xyz;
  vNormal = mat3(modelMatrix) * normal;
  vFlow = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
}
`;

const liquidFragment = `
uniform float clock;
uniform float isPool;
varying vec3 vWorld;
varying vec3 vLocal;
varying vec3 vNormal;
varying vec2 vFlow;
float hash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.11369));
  p += dot(p, p.yx + 19.19);
  return fract((p.x + p.y) * p.x);
}
float noise21(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0*f);
  return mix(mix(hash(i), hash(i + vec2(1,0)),f.x),
             mix(hash(i + vec2(0,1)), hash(i + 1.0),f.x),f.y);
}
void main() {
  vec3 V = normalize(cameraPosition - vWorld);
  float u = vFlow.x;
  vec2 flow = vec2(u * 18.0 - clock * 0.72, vFlow.y * 23.0);
  vec2 poolXY = vLocal.xz * 12.;
  vec2 q = mix(flow,poolXY,isPool);
  float warp = noise21(q*.29 + vec2(clock*.045,0.));
  float curl = noise21(q*.48 + vec2(3.3*warp,-1.3*warp) + 5.7);
  vec2 bent = q + vec2(2.65*curl + warp, 1.73*warp-2.32*curl);
  float broad = noise21(bent * vec2(.55,.73));
  float current = noise21(bent * vec2(1.12,1.65) + 1.82 * broad);
  float fine = noise21(bent * vec2(2.4,3.8) + vec2(3.*current,-1.76*current));
  float sheeting = broad * 0.55 + current * 0.35 + fine * 0.10;
  vec3 N = normalize(vNormal);
  if (dot(N, V) < 0.) N *= -1.;
  vec3 dpdx = dFdx(vWorld), dpdy = dFdy(vWorld);
  vec3 r1 = cross(dpdy,N), r2 = cross(N,dpdx);
  float det = dot(dpdx,r1);
  vec3 slope = dFdx(sheeting) * r1 + dFdy(sheeting) * r2;
  N = normalize(N - 0.022 * slope * sign(det) / max(0.0000001,abs(det)));
  vec3 R = reflect(-V,N);
  float fresnel = pow(1. - clamp(dot(V,N),0.,1.),2.8);
  float sky = smoothstep(0.1,1.,R.y * 0.70-R.x * 0.50+R.z * 0.18);
  float stripA = pow(max(0.,dot(R,normalize(vec3(-.51,.79,.36)))),24.);
  float stripB = pow(max(0.,dot(R,normalize(vec3(.81,.36,-.22)))),42.);
  float light = smoothstep(-.35,.99,N.y*.62-N.x*.46+.32*broad);
  float depth = smoothstep(.28,.79,.62*light+.38*sheeting);
  float crest = smoothstep(.55,.84,u) * (1.-isPool);
  vec3 color = mix(vec3(.001,.026,.041),vec3(.006,.243,.267),depth);
  color += vec3(.002,.085,.112) * (broad*.52 + crest*.42);
  color += vec3(.074,.24,.27)*fresnel*(.13+.68*sky);
  color += vec3(.19,.43,.45) * sky*sky*.65 + vec3(.65,.89,.93)*(stripA*.85+stripB*.57);
  float caustic = 1.-smoothstep(.014,.073,abs(current+.23*fine-.65));
  caustic *= smoothstep(.48,.80,warp*.55+fine*.45);
  color += vec3(.078,.23,.24)*caustic;
  float aeration = smoothstep(.47,.72,broad*.46 + current*.32 + fine*.22);
  float broken = smoothstep(.49,.85,curl*.39+warp*.29+fine*.32);
  float lace = 1.-smoothstep(.024,.14,abs(current+.22*fine-.655));
  float tubeFoam = smoothstep(.51,.79,u+.135*(warp-.5)+.06*(fine-.5));
  float seaFoam = mix(tubeFoam, .54+.37*smoothstep(.63,.95,length(vLocal.xz)),isPool);
  float foam = seaFoam * min(1.,.74*aeration + .69*lace*broken + .30*broken*broken);
  vec3 froth = mix(vec3(.44,.66,.68),vec3(.93,.98,.93),fine);
  float grain = noise21(bent*vec2(7.0,8.5)+fine*3.7);
  float whitecap = smoothstep(1.90,2.60,vLocal.y) * (.34+.66*smoothstep(-.1,.8,N.y));
  float spume = smoothstep(.39,.64,.36*broad+.33*current+.17*fine+.14*grain);
  foam = max(foam,whitecap * spume * (.48+.49*grain));
  color = mix(color, froth,foam);
  gl_FragColor = vec4(color,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function liquid(clock, isPool = 0) {
  return new THREE.ShaderMaterial({
    uniforms: { clock, isPool: { value: isPool } },
    vertexShader: liquidVertex, fragmentShader: liquidFragment, side: THREE.DoubleSide,
  });
}

function makeFoam(clock, random) {
  const ps = [], vs = [], data = [], tints = [];
  function point(p, velocity, size, moving, tone) {
    ps.push(...p.toArray());
    vs.push(...velocity.toArray());
    data.push(size, moving, random(), 0.7 + random() * 0.7);
    tints.push(tone);
  }
  // Patches of entrained air break up along the collapsing edge of the sheet.
  for (let patch = 0; patch < 195; patch++) {
    const q = random() * TAU;
    const t = 0.52 + random() ** 0.68 * 0.475;
    const count = 5 + Math.floor(random()*11);
    for (let j = 0; j < count; j++) {
      const at = Math.min(0.999, Math.max(0.48, t + (random() - 0.5) * 0.057));
      const a = q + (random() - 0.5) * 0.22;
      const p = waterSurface(at,a);
      p.y += 0.014 + random() ** 2 * 0.089;
      p.z += Math.sin(a) * (0.006 + random() * 0.039);
      point(p,v3(),0.009 + random() ** 1.6 * 0.038,0,0.58 + random()*0.42);
    }
  }
  // Tangent-plane clusters give the windward crest a rolled, aerated fringe.
  for (let i=0; i<120; i++) {
    const t=.61+.19*random(), a=(random()-.50)*2.9;
    const c=waterSurface(t,a), swellSize=.038+.08*random();
    const tangent=waterSurface(t+.004,a).sub(c).normalize();
    const span=waterSurface(t,a+.006).sub(c).normalize();
    const normal=tangent.clone().cross(span).normalize();
    if (normal.y<0) normal.negate();
    for (let j=0;j<15;j++) {
      const f=random(), r=(random()-.5)*2;
      const p=c.clone().addScaledVector(tangent,(f-.42)*swellSize*3.0)
        .addScaledVector(span,r*swellSize)
        .addScaledVector(normal,.019+swellSize*(1.-r*r)*Math.sin(f*Math.PI));
      point(p,v3(),.008+.029*random()**1.4,0,.65+.35*random());
    }
  }
  for (let i=0; i<420; i++) {
    const a = TAU*random(), radius = 0.45+0.53*random();
    const x = Math.cos(a)*radius, z = Math.sin(a)*radius*0.84;
    const froth = 0.5+0.5*Math.sin(3.5*a+7.5*radius+Math.sin(7.1*a));
    if (froth < .26) continue;
    point(v3(x,.052+.095*froth*random(),z),v3(),.009+random()*.034,0,.45+.55*random());
  }
  // Spindrift launches locally from the lip, with gravity and individual lifetimes.
  for (let i=0;i<720;i++) {
    const t = 0.58 + 0.416 * random(), a = TAU * random();
    const p = waterSurface(t,a);
    const far = random() ** 2;
    point(p,v3(0.04 + random()*(0.12+0.32*far), 0.13 + random()*(0.14+0.96*far),
      Math.sin(a)*(0.07 + random()*(0.14+0.23*far))), 0.007 + 0.037 * random() ** 2,1,random());
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(ps,3));
  geometry.setAttribute('velocity',new THREE.Float32BufferAttribute(vs,3));
  geometry.setAttribute('drop',new THREE.Float32BufferAttribute(data,4));
  geometry.setAttribute('tint',new THREE.Float32BufferAttribute(tints,1));
  const uniforms = { clock, height: { value: 900 } };
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false,
    vertexShader: `
      uniform float clock;
      uniform float height;
      attribute vec3 velocity;
      attribute vec4 drop;
      attribute float tint;
      varying float vTint;
      varying float alpha;
      ${deform}
      void main(){
        float age = fract(clock * 0.63 * drop.w + drop.z);
        vec3 p = swell(position,clock);
        p += (velocity * age - vec3(0.,0.94*age*age,0.)) * drop.y;
        vTint = tint;
        alpha = mix(0.86,sin(3.14159*age),drop.y);
        vec4 eye = modelViewMatrix * vec4(p,1.);
        gl_Position = projectionMatrix * eye;
        float size = height * projectionMatrix[1][1] * drop.x * .68;
        if (projectionMatrix[2][3]<0.) size /= max(0.1,-eye.z);
        alpha *= min(1.,size + .19);
        gl_PointSize = clamp(size,1.,13.);
      }`,
    fragmentShader: `
      varying float vTint;
      varying float alpha;
      void main(){
        vec2 p = gl_PointCoord*2.-1.;
        float r = dot(p,p);
        if (r>=1.) discard;
        float sheen = exp(-8.*dot(p+vec2(.23,.36),p+vec2(.23,.36)));
        vec3 col = mix(vec3(.04,.29,.35),vec3(.74,.95,.96),vTint*.68+sheen*.53);
        gl_FragColor = vec4(col,alpha*(1.-smoothstep(.25,1.,r)));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const points = new THREE.Points(geometry,material);
  const viewport = new THREE.Vector2();
  points.onBeforeRender = renderer => {
    renderer.getDrawingBufferSize(viewport);
    uniforms.height.value = viewport.y;
  };
  points.frustumCulled = false;
  return points;
}

function makeSpindrift(clock, random) {
  const ps = [], indices = [];
  for (let strand=0; strand<105; strand++) {
    const a = random()*TAU;
    const at = 0.60 + random()*0.39;
    const root = waterSurface(at,a);
    const length = 0.035 + 0.22*random() ** 1.6;
    const reach = 0.035 + random()*0.14;
    const rad = 0.004 + random()*0.009;
    const dir = Math.sin(a);
    const atTip = at>0.86;
    const curve = new THREE.QuadraticBezierCurve3(root,root.clone().add(v3(reach*.5,length,dir*reach*.62)),
      root.clone().add(v3(reach,atTip?-length*1.35:length*.62,dir*reach)));
    const tube = new THREE.TubeGeometry(curve,8,rad,4,false);
    const pos = tube.attributes.position;
    const offset = ps.length/3;
    for(let i=0;i<pos.count;i++){
      const u=Math.floor(i/5)/8, c=curve.getPointAt(u);
      const point=v3().fromBufferAttribute(pos,i);
      point.sub(c).multiplyScalar(1-u*.96).add(c);
      ps.push(...point.toArray());
    }
    for (const ix of tube.index.array) indices.push(offset+ix);
    tube.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(ps,3));
  g.setIndex(indices);
  const m = new THREE.ShaderMaterial({
    uniforms:{clock},
    vertexShader:`uniform float clock; ${deform}
    void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(swell(position,clock),1.);}`,
    fragmentShader:`void main(){gl_FragColor=vec4(.39,.75,.76,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    }`,
  });
  return new THREE.Mesh(g,m);
}

export function createWater() {
  const group = new THREE.Group();
  group.name = 'Curling tide';
  const clock = {value:0};
  let seed = 397349;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const body = new THREE.Mesh(parametricGrid(112,104,(u,v)=>waterSurface(u,v*TAU)),liquid(clock));
  const pool = new THREE.Mesh(parametricGrid(38,120,(r,v)=>{
    const a = v * TAU;
    const edge = 1 + .034*Math.sin(7*a+.4)+.024*Math.sin(12*a+2)+.013*Math.cos(21*a);
    const x = Math.cos(a)*r, z = Math.sin(a)*r;
    const interference = Math.sin(10.3*x+2.7*Math.cos(5.2*z))*Math.cos(9.1*z-2.9*x);
    const ridge = .050*(.5+.5*Math.cos(26*r + 2.9*interference+1.3*Math.cos(a*6)))**2
      + .045*(.5+.5*interference) + .014*Math.sin(27*x-13*z+2*interference);
    return v3(Math.cos(a)*r*1.055*edge,.019 + (1-r)*.034 + ridge*Math.sin(r*Math.PI),Math.sin(a)*r*.89*edge);
  }),liquid(clock,1));
  group.add(pool,body,makeSpindrift(clock,random),makeFoam(clock,random));
  return { group, update(time) { clock.value = time; } };
}
