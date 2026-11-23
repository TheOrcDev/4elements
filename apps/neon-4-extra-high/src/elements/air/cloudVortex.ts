import * as THREE from 'three';
import type {
  ElementContext,
  ElementSubModule,
  ElementUpdateState,
  QualityTier,
} from '../../core/types';
import { GLSL_NOISE_COMMON } from '../../shaders/noise.glsl';

const MAX_CLOUD_PUFFS = 74;

const PUFF_COUNTS: Record<QualityTier, number> = {
  balanced: 48,
  high: 62,
  ultra: MAX_CLOUD_PUFFS,
};

const TWO_PI = Math.PI * 2;
const GOLDEN_ANGLE = 2.399963229728653;

// Module-level scratch vectors to guarantee zero per-frame allocations
const _scratchWorldPos = new THREE.Vector3();
const _scratchLocalPointer = new THREE.Vector3();

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

const CLOUD_PUFF_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uFlowPhase;
uniform float uIntensity;
uniform float uSurge;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

attribute vec4 aOrbit;   // x: baseAngle, y: angularSpeed, z: radius, w: baseY
attribute vec4 aScale;   // x: width, y: height, z: bobAmp, w: bobFreq
attribute vec4 aStyle;   // x: seed, y: spinSpeed, z: layerType (0 basal, 1 crown), w: cardMode (0 billboard, 1 multi-angle)
attribute vec4 aShading; // x: baseOpacity, y: crownHeightNorm, z: tiltPitch, w: baseSpin

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vMacroNormal;
varying vec3 vCardRight;
varying vec3 vCardUp;
varying vec3 vCardForward;
varying vec4 vStyle;
varying vec4 vShading;
varying float vEdgeFade;

void main() {
  vUv = uv;
  vStyle = aStyle;
  vShading = aShading;

  float seed = aStyle.x;
  float isCrown = aStyle.z;
  float angle = aOrbit.x + uFlowPhase * aOrbit.y;

  // Gentle vertical breathing and radial spiral undulation
  float breathe = sin(uTime * aScale.w + seed * 6.2831853);
  float secondaryWave = cos(uTime * (aScale.w * 0.63) + aOrbit.x * 2.0);
  float radialBreath = 1.0 + 0.042 * secondaryWave + 0.085 * uSurge;
  float r = aOrbit.z * radialBreath;

  float surgeLift = mix(0.04, 0.18, isCrown) * uSurge;
  float intensityLift = mix(0.02, 0.08, isCrown) * (clamp(uIntensity, 0.2, 2.0) - 1.0);
  float y = aOrbit.w + breathe * aScale.z + surgeLift + intensityLift;

  vec3 localCenter = vec3(cos(angle) * r, y, sin(angle) * r);

  // Subtle aerodynamic swirl deflection near pointer (columnar wake reaches both basal mist & crown)
  vec3 toPuff = localCenter - uLocalPointer;
  float wakeDistSq = dot(toPuff.xz, toPuff.xz) + toPuff.y * toPuff.y * 0.12;
  float ptrDist = length(toPuff);
  float ptrMask = uPointerStrength * exp(-wakeDistSq * 0.22);
  vec3 ptrDir = toPuff / max(ptrDist, 0.001);
  vec3 ptrSwirl = normalize(vec3(-ptrDir.z, 0.18, ptrDir.x) + vec3(0.0001, 0.0, 0.0));
  localCenter += (ptrDir * 0.32 + ptrSwirl * 0.54) * ptrMask;

  // Camera world basis extracted from column-major viewMatrix
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 camFwd = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);

  // Orbital flow basis in world space for multi-angle sculptural volumetric cards
  mat3 m3 = mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz);
  vec3 radialLocal = normalize(vec3(localCenter.x, 0.0, localCenter.z) + vec3(0.0001, 0.0, 0.0));
  vec3 worldRadial = normalize(m3 * radialLocal);
  vec3 worldUp = normalize(m3 * vec3(0.0, 1.0, 0.0));

  float cp = cos(aShading.z);
  float sp = sin(aShading.z);
  vec3 shelfUp = normalize(worldUp * cp + worldRadial * sp);
  vec3 shelfFwdCandidate = normalize(worldRadial * cp - worldUp * sp);
  if (dot(shelfFwdCandidate, camFwd) < 0.0) {
    shelfFwdCandidate = -shelfFwdCandidate;
  }

  // Blend camera-facing volumetric billboard vs multi-angle tilted shelf card
  float tiltWeight = mix(0.07, 0.56, aStyle.w);
  vec3 cardFwd = normalize(mix(camFwd, shelfFwdCandidate, tiltWeight));
  vec3 refUp = normalize(mix(camUp, shelfUp, tiltWeight));

  vec3 rightCross = cross(refUp, cardFwd);
  if (length(rightCross) < 0.001) {
    rightCross = cross(camRight, cardFwd);
  }
  vec3 cardRight = normalize(rightCross);
  vec3 cardUp = normalize(cross(cardFwd, cardRight));

  // Buoyant upright sway for cumulus crown domes; wider sweeping roll for basal mist
  float swayRate = abs(aStyle.y);
  float swayAmp = mix(0.32, 0.16, isCrown);
  float spin = aShading.w + sin(uFlowPhase * swayRate + seed * 6.2831853) * swayAmp;
  float cs = cos(spin);
  float sn = sin(spin);
  vec3 rotRight = cardRight * cs - cardUp * sn;
  vec3 rotUp = cardRight * sn + cardUp * cs;

  float scalePulse = (0.92 + 0.12 * clamp(uIntensity, 0.2, 2.0)) * (1.0 + 0.12 * uSurge);
  vec2 quadOffset = position.xy * aScale.xy * scalePulse;

  vec4 worldCenter = modelMatrix * vec4(localCenter, 1.0);
  vec3 worldOffset = rotRight * quadOffset.x + rotUp * quadOffset.y;
  vec3 worldPos = worldCenter.xyz + worldOffset;

  // Map offset cleanly back to local coordinates for eye-aperture & ground clearance
  vec3 localOffset = vec3(
    dot(worldOffset, m3[0]),
    dot(worldOffset, m3[1]),
    dot(worldOffset, m3[2])
  );
  vLocalPos = localCenter + localOffset;
  vWorldPos = worldPos;

  // Macro cloud-ring normal for sculptural upper/lower self-shadowing
  float midY = mix(0.92, 5.20, isCrown);
  vec3 macroLocal = vec3(
    localCenter.x * 0.72,
    (localCenter.y - midY) * 1.75,
    localCenter.z * 0.72
  );
  vMacroNormal = normalize(m3 * macroLocal + vec3(0.0, 0.18, 0.0));

  vCardRight = rotRight;
  vCardUp = rotUp;
  vCardForward = cardFwd;

  // Smooth edge-on dissolve for multi-angle cards so no flat polygon edge ever appears
  vec3 toCam = normalize(cameraPosition - worldPos);
  float facing = abs(dot(cardFwd, toCam));
  vEdgeFade = mix(1.0, smoothstep(0.26, 0.78, facing), aStyle.w);

  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const CLOUD_PUFF_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform sampler2D uCloudTex;
uniform float uTime;
uniform float uBillowPhase;
uniform float uIntensity;
uniform float uSurge;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vMacroNormal;
varying vec3 vCardRight;
varying vec3 vCardUp;
varying vec3 vCardForward;
varying vec4 vStyle;
varying vec4 vShading;
varying float vEdgeFade;

float cloudHgPhase(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(0.001, 1.0 + g2 - 2.0 * g * cosTheta);
  return (1.0 - g2) / (12.5663706 * pow(denom, 1.5));
}

void main() {
  float seed = vStyle.x;
  float isCrown = vStyle.z;

  // Centered coordinates for radial softness & 3D pseudo-sphere normal
  vec2 centered = (vUv - vec2(0.5, 0.5)) * 2.0;
  float radialDistSq = dot(centered, centered);
  if (radialDistSq > 0.96) discard;
  float radialDist = sqrt(max(radialDistSq, 0.0001));

  // Organic internal billowing FBM UV distortion (fbm2 is in [-1.0, 1.0])
  // Sign of vStyle.y mirrors horizontal UV on half of puffs for natural cumulus variety
  vec2 baseUv = vec2((vStyle.y < 0.0) ? (1.0 - vUv.x) : vUv.x, vUv.y);
  vec2 driftA = vec2(uBillowPhase * 0.15, -uBillowPhase * 0.11);
  vec2 driftB = vec2(-uBillowPhase * 0.12, uBillowPhase * 0.14);
  vec2 seedOffset = vec2(seed * 17.31, seed * 29.17);
  vec2 warpCoord = baseUv * 2.35 + seedOffset + driftA;
  float warpX = fbm2(warpCoord);
  float warpY = fbm2(warpCoord + vec2(4.7, 8.3) + driftB);

  // Damp UV warp near perimeter so interior cloud alpha never stretches onto the quad border
  float warpAtten = 1.0 - smoothstep(0.46, 0.86, radialDist);
  float warpAmp = mix(0.064, 0.044, isCrown) * warpAtten;
  vec2 warpedUv = clamp(baseUv + vec2(warpX, warpY) * warpAmp, vec2(0.02), vec2(0.98));

  vec4 texSample = texture2D(uCloudTex, warpedUv);
  float texLum = dot(texSample.rgb, vec3(0.3333, 0.3333, 0.3333));
  // cloudPuff bakes sculpted cauliflower dome lighting in RGB (0.68..1.0) and density in alpha
  float texSculpt = clamp((texLum - 0.68) / 0.32, 0.0, 1.0);
  float texMask = texSample.a;

  // Volumetric 3D billowing turbulence carving crisp cumulus tufts & wisps
  vec3 flowPos3 = vLocalPos * 0.72 + vec3(
    uBillowPhase * 0.22,
    -uBillowPhase * 0.18,
    uBillowPhase * 0.14
  );
  float billowFbm = fbm2(warpedUv * 3.2 + seedOffset * 0.5 + driftB) * 0.5 + 0.5;
  float detail3D = snoise3(flowPos3 + vec3(seed * 7.1, 0.0, seed * 11.3)) * 0.5 + 0.5;
  float wispNoise = mix(billowFbm, detail3D, 0.42);

  // Ultra-soft feathered outer radial & quad-border falloff (eliminates hard polygon edges)
  float radialSoft = 1.0 - smoothstep(0.20, 0.86, radialDist);
  float radialEnvelope = radialSoft * radialSoft;
  float minBorder = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  float boxFeather = smoothstep(0.02, 0.18, minBorder);
  float density = texMask * radialEnvelope * boxFeather * (0.68 + 0.50 * wispNoise);
  density = smoothstep(0.02, 0.82, density);

  if (density < 0.004) discard;

  // Clean open eye of the storm (r < 1.2 clear in crown, r < 1.1 clear near basal compass)
  float horizR = length(vLocalPos.xz);
  float eyeAperture = mix(
    smoothstep(0.96, 1.48, horizR),
    smoothstep(0.76, 1.34, horizR),
    isCrown
  );

  // Smooth clearance above alabaster dais (y = 0.36) so basal mist never hard-clips stone
  float groundClear = mix(smoothstep(0.38, 0.74, vLocalPos.y), 1.0, isCrown);

  // 3D sculpted pseudo-spherical volumetric normal with billowing FBM micro-relief
  float zCap = sqrt(max(0.04, 1.0 - min(radialDistSq, 0.96)));
  float bumpX = snoise2(warpedUv * 4.6 + seedOffset + driftA * 1.4) * 0.30;
  float bumpY = snoise2(warpedUv * 4.6 + seedOffset + vec2(5.2, 2.9) + driftB * 1.4) * 0.30;
  vec3 puffNormal = normalize(
    vCardRight * (centered.x + bumpX) +
    vCardUp * (centered.y + bumpY) +
    vCardForward * zCap
  );
  vec3 cloudNormal = normalize(mix(puffNormal, vMacroNormal, 0.44));

  // Dual celestial lighting: primary Sanctum directional light + high twilight sky rim
  vec3 sunDir = normalize(vec3(0.40, 0.82, 0.41));
  vec3 rimSkyDir = normalize(vec3(-0.34, 0.85, -0.40));
  vec3 viewRay = normalize(vWorldPos - cameraPosition);

  float cosThetaSun = dot(viewRay, sunDir);
  float cosThetaRim = dot(viewRay, rimSkyDir);

  // Dual-lobe Henyey-Greenstein scattering approximation (backlit silver lining + wrap scatter)
  float hgSunFwd = cloudHgPhase(cosThetaSun, 0.66);
  float hgRimFwd = cloudHgPhase(cosThetaRim, 0.62);
  float hgBack = cloudHgPhase(cosThetaSun, -0.18);
  float phaseScatter = clamp(
    hgSunFwd * 1.35 + hgRimFwd * 0.95 + hgBack * 1.55,
    0.0,
    2.2
  );

  // Directional solar lift + macro cloud crown height + baked cumulus dome relief
  float ndotl = dot(cloudNormal, sunDir) * 0.5 + 0.5;
  float ndotRim = dot(cloudNormal, rimSkyDir) * 0.5 + 0.5;
  float verticalGrad = clamp(vShading.y * 0.54 + (centered.y * 0.5 + 0.5) * 0.46, 0.0, 1.0);
  float sunLit = clamp(
    ndotl * 0.38 + ndotRim * 0.14 + verticalGrad * 0.28 + texSculpt * 0.20,
    0.0,
    1.0
  );

  // Beer-Powder optical depth approximation: dense bellies shade cool blue, thin rims gleam
  float opticalDepth = density * mix(0.88, 1.48, isCrown);
  float beerTransmit = exp(-opticalDepth * 1.35);
  float powderTerm = 1.0 - exp(-opticalDepth * 2.5);
  float lightEnergy = clamp(
    sunLit * (0.44 + 0.86 * beerTransmit * (0.56 + 0.64 * powderTerm)),
    0.0,
    1.0
  );

  // Linear-space twilight cloud palette calibrated for ACESFilmic + OutputPass (zero whiteout):
  // deep twilight shadow -> periwinkle underside -> powder-blue midbody -> moonlit sunlit crown
  vec3 deepShadowCol = vec3(0.04, 0.08, 0.19);
  vec3 undersideCol  = vec3(0.09, 0.17, 0.34);
  vec3 midCloudCol   = vec3(0.20, 0.34, 0.56);
  vec3 sunlitCol     = vec3(0.46, 0.58, 0.78);
  vec3 silverRimCol  = vec3(0.76, 0.80, 0.88); // crisp ivory-pearl silver lining without bloom washout

  vec3 baseColor = mix(deepShadowCol, undersideCol, smoothstep(0.0, 0.36, lightEnergy));
  baseColor = mix(baseColor, midCloudCol, smoothstep(0.24, 0.66, lightEnergy));
  baseColor = mix(baseColor, sunlitCol, smoothstep(0.54, 0.95, lightEnergy));
  // Subtle cauliflower turret shading relief from cloudPuff linear RGB
  baseColor *= mix(vec3(0.84, 0.88, 0.95), vec3(1.06, 1.05, 1.03), texSculpt);

  // Luminous ivory-pearl silver lining on sunward & upper wispy rims
  float rimBand = smoothstep(0.04, 0.36, density) * (1.0 - smoothstep(0.38, 0.92, density));
  float upperSunBias = smoothstep(0.26, 0.92, max(ndotl, ndotRim * 0.9) * 0.58 + verticalGrad * 0.42);
  float silverLining = rimBand * upperSunBias * (0.40 + 0.48 * clamp(phaseScatter, 0.0, 1.40));
  silverLining += pow(max(sunLit, 0.0001), 3.0) * 0.22 * (0.42 + 0.58 * beerTransmit);
  baseColor += silverRimCol * silverLining * mix(0.24, 0.44, isCrown);

  // Subtle internal opal-cyan scattering from Air's cyclone zenith & core point lights
  vec3 eyeLightPos = vec3(0.0, mix(1.35, 4.95, isCrown), 0.0);
  vec3 toEyeLight = eyeLightPos - vLocalPos;
  float eyeDist = length(toEyeLight);
  vec3 eyeDir = toEyeLight / max(eyeDist, 0.001);
  float eyeWrap = clamp(dot(cloudNormal, eyeDir) * 0.5 + 0.5, 0.0, 1.0);
  float eyeGlow = exp(-eyeDist * 0.46) * eyeWrap * (0.45 + 0.55 * beerTransmit);
  vec3 opalCyan = vec3(0.18, 0.52, 0.78);
  baseColor += opalCyan * eyeGlow * (0.14 + 0.09 * uIntensity);

  // High-altitude ionized lavender-cyan back-scatter inside crown during Surge
  if (isCrown > 0.5 && uSurge > 0.01) {
    float ionNoise = snoise3(vLocalPos * 1.15 + vec3(0.0, uTime * 2.4, seed * 9.0)) * 0.5 + 0.5;
    float crackle = smoothstep(0.56, 0.94, ionNoise) * (0.55 + 0.45 * sin(uTime * 11.0 + seed * 31.4));
    vec3 ionTint = mix(vec3(0.34, 0.24, 0.74), vec3(0.16, 0.62, 0.82), billowFbm);
    baseColor += ionTint * crackle * uSurge * (0.45 + 0.55 * rimBand) * 0.48;
  }

  // Strictly capped below bloom whiteout so sculpted twilight shadows & silver rims stay crisp
  baseColor = min(baseColor, vec3(0.84, 0.90, 0.98));

  // Airy nuanced opacity (<= 0.34) so ribbons, feathers, and streamlines weave visibly through
  float intensityOpacity = mix(0.76, 1.08, clamp(uIntensity * 0.5, 0.0, 1.0));
  float alpha = density * vShading.x * vEdgeFade * eyeAperture * groundClear * intensityOpacity;
  alpha = clamp(alpha, 0.0, 0.34);

  if (alpha < 0.004) discard;
  gl_FragColor = vec4(baseColor, alpha);
}
`;

const CIRRUS_VEIL_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uFlowPhase;
uniform float uIntensity;
uniform float uSurge;
uniform float uWaveFreq;
uniform float uWaveAmp;
uniform vec3 uLocalPointer;
uniform float uPointerStrength;

attribute float aAngle;
attribute float aRadial;

varying float vAngle;
varying float vRadial;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;

void main() {
  vAngle = aAngle;
  vRadial = aRadial;

  vec3 pos = position;

  // Aerodynamic billowing wave rippling along the spiralling cirrus veil
  float radialEdge = sin(aRadial * 3.14159265);
  float waveA = sin(aAngle * uWaveFreq - uFlowPhase * 1.15 + aRadial * 3.5);
  float waveB = cos(aAngle * (uWaveFreq + 2.0) + uFlowPhase * 0.72 - aRadial * 2.2);
  float lift = (waveA * 0.65 + waveB * 0.35) * uWaveAmp * (0.35 + 0.65 * radialEdge);

  // Subtle expansion and lift with intensity & surge
  float expand = 1.0 + 0.04 * (clamp(uIntensity, 0.2, 2.0) - 1.0) + 0.095 * uSurge;
  pos.xz *= expand;
  pos.y += lift + 0.16 * uSurge * aRadial;

  // Gentle aerodynamic wake around pointer (columnar reach up to crown veils)
  vec3 toVert = pos - uLocalPointer;
  float wakeDistSq = dot(toVert.xz, toVert.xz) + toVert.y * toVert.y * 0.10;
  float ptrDist = length(toVert);
  float ptrMask = uPointerStrength * exp(-wakeDistSq * 0.18) * radialEdge;
  vec3 ptrDir = toVert / max(ptrDist, 0.001);
  pos += (ptrDir * 0.22 + vec3(0.0, 0.16, 0.0)) * ptrMask;

  // Perturbed normal for grazing-angle softening
  vec3 localN = normalize(normal + vec3(
    cos(aAngle) * waveA * 0.14,
    0.0,
    sin(aAngle) * waveA * 0.14
  ));

  vec4 worldPos4 = modelMatrix * vec4(pos, 1.0);
  vWorldPos = worldPos4.xyz;
  vLocalPos = pos;
  mat3 veilM3 = mat3(modelMatrix[0].xyz, modelMatrix[1].xyz, modelMatrix[2].xyz);
  vWorldNormal = normalize(veilM3 * localN);

  gl_Position = projectionMatrix * viewMatrix * worldPos4;
}
`;

const CIRRUS_VEIL_FRAGMENT_SHADER = /* glsl */ `
${GLSL_NOISE_COMMON}

uniform float uTime;
uniform float uFlowPhase;
uniform float uBillowPhase;
uniform float uIntensity;
uniform float uSurge;
uniform float uSpiralTwist;
uniform float uDriftSpeed;
uniform float uArmCount;
uniform float uOpacity;
uniform float uSeed;

varying float vAngle;
varying float vRadial;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalPos;

void main() {
  // 100% seamless periodic polar-spiral coordinates (zero seam at theta = 0)
  // Matches windRibbons +angle cyclone spin with authentic trailing aerodynamic lag at outer radii
  float spiralAngle = vAngle + vRadial * uSpiralTwist - uFlowPhase * uDriftSpeed;
  float ca = cos(spiralAngle);
  float sa = sin(spiralAngle);

  // Domain-warped cirrus mare's-tail filaments stretched along spiral flow (fbm3 is in [-1.0, 1.0])
  vec3 macroCoord = vec3(ca * 1.45, sa * 1.45, vRadial * 2.8 - uBillowPhase * 0.24 + uSeed);
  float macroWarp = fbm3(macroCoord);

  float warpedAngle = spiralAngle + macroWarp * 0.85;
  float armWave = sin(warpedAngle * uArmCount + vRadial * 4.2) * 0.5 + 0.5;
  armWave = smoothstep(0.20, 0.88, armWave);

  vec3 streakCoord = vec3(
    cos(warpedAngle * 2.0) * 2.1,
    sin(warpedAngle * 2.0) * 2.1,
    vRadial * 6.5 - uBillowPhase * 0.36 + uSeed * 2.1
  );
  float fineStreaks = fbm3(streakCoord) * 0.5 + 0.5;
  float microWisp = snoise3(streakCoord * 2.2 + vec3(0.0, uBillowPhase * 0.22, 0.0)) * 0.5 + 0.5;

  float wispDensity = mix(fineStreaks, fineStreaks * armWave, 0.55) * (0.62 + 0.52 * microWisp);
  wispDensity = smoothstep(0.20, 0.76, wispDensity);

  // Silky squared feathering at inner eye boundary & outer trailing halo edge (zero crisp ring border)
  float innerFade = smoothstep(0.04, 0.30, vRadial);
  float outerSoft = 1.0 - smoothstep(0.44, 0.94, vRadial);
  float radialFade = innerFade * outerSoft * outerSoft;

  // Soft edge-on attenuation so veil sheets never look like harsh razor planes
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  vec3 nW = normalize(vWorldNormal);
  float ndotv = abs(dot(nW, viewDir));
  float grazingFade = smoothstep(0.14, 0.54, ndotv);

  // Sunlit silver-lining & twilight periwinkle iridescence around the spiral
  vec3 sunDir = normalize(vec3(0.40, 0.82, 0.41));
  vec3 rimSkyDir = normalize(vec3(-0.34, 0.85, -0.40));
  vec3 radialOut = normalize(vec3(vLocalPos.x, 0.25, vLocalPos.z) + vec3(0.0001, 0.0, 0.0));
  float sunArc = dot(radialOut, sunDir) * 0.5 + 0.5;

  vec3 viewRay = -viewDir;
  float scatterSun = pow(max(clamp(dot(viewRay, sunDir) * 0.5 + 0.5, 0.0, 1.0), 0.0001), 2.4);
  float scatterRim = pow(max(clamp(dot(viewRay, rimSkyDir) * 0.5 + 0.5, 0.0, 1.0), 0.0001), 2.2);
  float forwardScatter = clamp(scatterSun * 0.75 + scatterRim * 0.55, 0.0, 1.2);

  // Linear-space twilight cirrus palette matched to sculpted cumulus crown
  vec3 coolCirrus  = vec3(0.06, 0.12, 0.26);
  vec3 skyCirrus   = vec3(0.22, 0.37, 0.60);
  vec3 pearlCirrus = vec3(0.52, 0.64, 0.82);
  vec3 violetSheen = vec3(0.28, 0.20, 0.68);

  vec3 color = mix(coolCirrus, skyCirrus, smoothstep(0.12, 0.68, sunArc));
  color = mix(color, pearlCirrus, smoothstep(0.52, 0.96, sunArc) * (0.55 + 0.45 * wispDensity));
  color += vec3(0.15, 0.16, 0.18) * forwardScatter * (0.4 + 0.6 * wispDensity);

  // Faint iridescent lavender-cyan shimmer boosted gently during Surge
  float iridescence = (1.0 - ndotv) * (0.16 + 0.40 * uSurge);
  color = mix(color, violetSheen, clamp(iridescence * 0.45, 0.0, 0.36));
  color += vec3(0.16, 0.24, 0.38) * uSurge * wispDensity * 0.22;

  color = min(color, vec3(0.84, 0.90, 0.98));

  float intensityBoost = mix(0.74, 1.08, clamp(uIntensity * 0.5, 0.0, 1.0));
  float alpha = wispDensity * radialFade * grazingFade * uOpacity * intensityBoost;
  alpha = clamp(alpha, 0.0, 0.28);

  if (alpha < 0.004) discard;
  gl_FragColor = vec4(color, alpha);
}
`;

interface PuffSpec {
  baseAngle: number;
  angularSpeed: number;
  radius: number;
  baseY: number;
  width: number;
  height: number;
  bobAmp: number;
  bobFreq: number;
  seed: number;
  spinSpeed: number;
  layerType: number; // 0 = basal mist collar, 1 = crowning cumulus halo
  cardMode: number;  // 0 = camera-facing, 1 = multi-angle volumetric shelf
  baseOpacity: number;
  crownHeightNorm: number;
  tiltPitch: number;
  baseSpin: number;
}

function buildPuffSpecs(): PuffSpec[] {
  const rng = createRng(742913);
  const basalSpecs: PuffSpec[] = [];
  const crownSpecs: PuffSpec[] = [];

  // 26 swirling basal mist collar puffs (y = 0.55..1.40, r = 1.40..3.20)
  // Two gentle spiral mist arms hugging outside the compass & gyroscopic ring core
  const basalCount = 26;
  for (let i = 0; i < basalCount; i++) {
    const t = i / basalCount;
    const armIndex = i % 2;
    const baseAngle =
      i * GOLDEN_ANGLE + armIndex * Math.PI + (rng() - 0.5) * 0.34;
    const radius = clamp(1.52 + (i % 5) * 0.34 + (rng() - 0.5) * 0.32, 1.42, 3.16);
    const radialNorm = (radius - 1.4) / 1.8;
    const baseY = clamp(0.62 + (1.0 - radialNorm * 0.42) * 0.46 + (rng() - 0.5) * 0.24, 0.55, 1.38);
    const heightNorm = clamp((baseY - 0.55) / 0.85, 0.0, 1.0);

    // Rankine-like vortex profile: faster near inner radius, sweeping slower outside
    const angularSpeed = (0.44 - radialNorm * 0.20) * (0.9 + rng() * 0.2);

    const width = 1.35 + rng() * 0.85 + radialNorm * 0.28;
    const height = 0.72 + rng() * 0.48;
    const isMultiAngle = i % 3 === 1 ? 1.0 : 0.0;
    const tiltPitch = isMultiAngle > 0.5 ? 0.58 + rng() * 0.52 : 0.15 + rng() * 0.25;

    basalSpecs.push({
      baseAngle,
      angularSpeed,
      radius,
      baseY,
      width,
      height,
      bobAmp: 0.05 + rng() * 0.08,
      bobFreq: 0.75 + rng() * 0.55,
      seed: rng() + t * 0.17,
      spinSpeed: (rng() < 0.5 ? -1 : 1) * (0.48 + rng() * 0.36),
      layerType: 0.0,
      cardMode: isMultiAngle,
      baseOpacity: 0.18 + rng() * 0.09, // airy translucent basal mist (0.18..0.27)
      crownHeightNorm: heightNorm * 0.82,
      tiltPitch,
      baseSpin: (rng() - 0.5) * 0.92, // gentle sweeping mist bank lean
    });
  }

  // 48 majestic crowning cumulus/cirrus cloud halo puffs (y = 4.38..6.36, r = 1.38..3.56)
  // Lowered ~0.35m for crisp unclipped framing; 5 sculpted cumulus lobes with an open storm eye
  const crownCount = MAX_CLOUD_PUFFS - basalCount; // 48
  const lobeAngles = [0.18, 1.44, 2.71, 3.96, 5.21];

  for (let i = 0; i < crownCount; i++) {
    const lobeIdx = i % lobeAngles.length;
    const tier = i % 3; // 0 = shaded anvil base, 1 = billowing cumulus turret, 2 = sunlit crown crest & trailing plume
    const lobeCenter = lobeAngles[lobeIdx];

    // Golden-angle jitter clustered around each cumulus tower for rich sculpted relief
    const angleSpread = tier === 2 ? 0.68 : 0.48;
    const clusterOffset = ((i * GOLDEN_ANGLE) % TWO_PI) / TWO_PI - 0.5;
    const baseAngle =
      lobeCenter + clusterOffset * angleSpread * 2.0 + (rng() - 0.5) * 0.28;

    let radius: number;
    let baseY: number;
    let width: number;
    let height: number;
    let baseOpacity: number;

    if (tier === 0) {
      // Lower shaded cumulus anvil base (y = 4.38..5.04, r = 1.48..3.05)
      radius = clamp(1.70 + rng() * 1.18, 1.48, 3.05);
      baseY = clamp(4.40 + rng() * 0.62, 4.38, 5.04);
      width = 1.65 + rng() * 0.80;
      height = 1.06 + rng() * 0.48;
      baseOpacity = 0.24 + rng() * 0.09;
    } else if (tier === 1) {
      // Mid billowing cumulus turret (y = 4.90..5.80, r = 1.38..2.95)
      radius = clamp(1.52 + rng() * 1.24, 1.38, 2.95);
      baseY = clamp(4.94 + rng() * 0.82, 4.88, 5.80);
      width = 1.50 + rng() * 0.74;
      height = 1.24 + rng() * 0.62;
      baseOpacity = 0.26 + rng() * 0.09;
    } else {
      // Upper sunlit cumulus peak & outer windswept cirrus-cumulus tail (y = 5.46..6.36, r = 1.62..3.54)
      radius = clamp(1.80 + rng() * 1.68, 1.62, 3.54);
      baseY = clamp(5.48 + rng() * 0.84, 5.44, 6.36);
      width = 1.52 + rng() * 0.84;
      height = 0.94 + rng() * 0.54;
      baseOpacity = 0.19 + rng() * 0.09;
    }

    const radialNorm = clamp((radius - 1.2) / 2.4, 0.0, 1.0);
    const heightNorm = clamp((baseY - 4.38) / 1.98, 0.0, 1.0);
    const angularSpeed = (0.31 - radialNorm * 0.17) * (0.9 + rng() * 0.2);

    const isMultiAngle = i % 3 === 2 ? 1.0 : 0.0;
    const tiltPitch = isMultiAngle > 0.5
      ? (tier === 0 ? 0.72 : 0.48) + rng() * 0.42
      : 0.12 + rng() * 0.22;

    crownSpecs.push({
      baseAngle,
      angularSpeed,
      radius,
      baseY,
      width,
      height,
      bobAmp: 0.08 + rng() * 0.12,
      bobFreq: 0.52 + rng() * 0.48,
      seed: rng() + 0.31 * tier,
      spinSpeed: (rng() < 0.5 ? -1 : 1) * (0.32 + rng() * 0.28),
      layerType: 1.0,
      cardMode: isMultiAngle,
      baseOpacity,
      crownHeightNorm: heightNorm,
      tiltPitch,
      baseSpin: (rng() - 0.5) * 0.66, // keeps cumulus domes upright with natural organic lean
    });
  }

  // Interleave basal and crown puffs cleanly so balanced (48), high (62), and ultra (74)
  // all preserve balanced 360-degree coverage of both basal collar and upper cloud crown
  const interleaved: PuffSpec[] = [];
  let bIdx = 0;
  let cIdx = 0;
  while (interleaved.length < MAX_CLOUD_PUFFS) {
    if (bIdx < basalSpecs.length) {
      interleaved.push(basalSpecs[bIdx++]);
    }
    if (cIdx < crownSpecs.length && interleaved.length < MAX_CLOUD_PUFFS) {
      interleaved.push(crownSpecs[cIdx++]);
    }
    if (cIdx < crownSpecs.length && interleaved.length < MAX_CLOUD_PUFFS) {
      interleaved.push(crownSpecs[cIdx++]);
    }
  }

  return interleaved;
}

function createCloudPuffGeometry(specs: readonly PuffSpec[]): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();

  // Owned unit quad vertices & UVs (avoids sharing buffers with any temporary geometry)
  const positions = new Float32Array([
    -0.5, -0.5, 0.0,
     0.5, -0.5, 0.0,
    -0.5,  0.5, 0.0,
     0.5,  0.5, 0.0,
  ]);
  const uvs = new Float32Array([
    0.0, 0.0,
    1.0, 0.0,
    0.0, 1.0,
    1.0, 1.0,
  ]);
  const indices = new Uint16Array([0, 1, 2, 2, 1, 3]);

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));

  const count = specs.length;
  const orbitArr = new Float32Array(count * 4);
  const scaleArr = new Float32Array(count * 4);
  const styleArr = new Float32Array(count * 4);
  const shadingArr = new Float32Array(count * 4);

  for (let i = 0; i < count; i++) {
    const s = specs[i];
    const i4 = i * 4;
    orbitArr[i4] = s.baseAngle;
    orbitArr[i4 + 1] = s.angularSpeed;
    orbitArr[i4 + 2] = s.radius;
    orbitArr[i4 + 3] = s.baseY;

    scaleArr[i4] = s.width;
    scaleArr[i4 + 1] = s.height;
    scaleArr[i4 + 2] = s.bobAmp;
    scaleArr[i4 + 3] = s.bobFreq;

    styleArr[i4] = s.seed;
    styleArr[i4 + 1] = s.spinSpeed;
    styleArr[i4 + 2] = s.layerType;
    styleArr[i4 + 3] = s.cardMode;

    shadingArr[i4] = s.baseOpacity;
    shadingArr[i4 + 1] = s.crownHeightNorm;
    shadingArr[i4 + 2] = s.tiltPitch;
    shadingArr[i4 + 3] = s.baseSpin;
  }

  geometry.setAttribute('aOrbit', new THREE.InstancedBufferAttribute(orbitArr, 4));
  geometry.setAttribute('aScale', new THREE.InstancedBufferAttribute(scaleArr, 4));
  geometry.setAttribute('aStyle', new THREE.InstancedBufferAttribute(styleArr, 4));
  geometry.setAttribute('aShading', new THREE.InstancedBufferAttribute(shadingArr, 4));

  // Generous bounding volume covering basal mist collar + upper cumulus crown
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.6, 0), 5.4);

  return geometry;
}

interface CirrusVeilConfig {
  baseY: number;
  innerRadius: number;
  outerRadius: number;
  camberRise: number;
  camberArch: number;
  tiltX: number;
  tiltZ: number;
  spiralTwist: number;
  driftSpeed: number;
  armCount: number;
  waveFreq: number;
  waveAmp: number;
  opacity: number;
  seed: number;
}

function createCirrusVeilGeometry(
  cfg: CirrusVeilConfig,
  radialSegments = 96,
  ringSegments = 14
): THREE.BufferGeometry {
  const cols = radialSegments + 1;
  const rows = ringSegments + 1;
  const vertexCount = cols * rows;

  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const angles = new Float32Array(vertexCount);
  const radials = new Float32Array(vertexCount);

  const cosX = Math.cos(cfg.tiltX);
  const sinX = Math.sin(cfg.tiltX);
  const cosZ = Math.cos(cfg.tiltZ);
  const sinZ = Math.sin(cfg.tiltZ);

  let idx = 0;
  for (let rIdx = 0; rIdx <= ringSegments; rIdx++) {
    const v = rIdx / ringSegments;
    const radius = cfg.innerRadius + (cfg.outerRadius - cfg.innerRadius) * v;
    const localY = cfg.camberRise * v + Math.sin(v * Math.PI) * cfg.camberArch;

    // Approximate radial slope for clean analytic surface normal
    const dr = cfg.outerRadius - cfg.innerRadius;
    const dy = cfg.camberRise + Math.cos(v * Math.PI) * Math.PI * cfg.camberArch;
    const slopeLen = Math.hypot(dr, dy) || 1;
    const nr = -dy / slopeLen;
    const ny = dr / slopeLen;

    for (let aIdx = 0; aIdx <= radialSegments; aIdx++) {
      const u = aIdx / radialSegments;
      const angle = u * TWO_PI;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);

      const rx = ca * radius;
      const ry = localY;
      const rz = sa * radius;

      // Apply subtle orbital plane tilt (X then Z) in local geometry space
      const y1 = ry * cosX - rz * sinX;
      const z1 = ry * sinX + rz * cosX;
      const x2 = rx * cosZ - y1 * sinZ;
      const y2 = rx * sinZ + y1 * cosZ;

      positions[idx * 3] = x2;
      positions[idx * 3 + 1] = cfg.baseY + y2;
      positions[idx * 3 + 2] = z1;

      const nrx = ca * nr;
      const nry = ny;
      const nrz = sa * nr;
      const ny1 = nry * cosX - nrz * sinX;
      const nz1 = nry * sinX + nrz * cosX;
      const nx2 = nrx * cosZ - ny1 * sinZ;
      const ny2 = nrx * sinZ + ny1 * cosZ;
      const nLen = Math.hypot(nx2, ny2, nz1) || 1;

      normals[idx * 3] = nx2 / nLen;
      normals[idx * 3 + 1] = ny2 / nLen;
      normals[idx * 3 + 2] = nz1 / nLen;

      angles[idx] = angle;
      radials[idx] = v;
      idx++;
    }
  }

  const indices: number[] = [];
  for (let rIdx = 0; rIdx < ringSegments; rIdx++) {
    for (let aIdx = 0; aIdx < radialSegments; aIdx++) {
      const a = rIdx * cols + aIdx;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1));
  geometry.setAttribute('aRadial', new THREE.BufferAttribute(radials, 1));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();

  return geometry;
}

const CIRRUS_VEIL_CONFIGS: readonly CirrusVeilConfig[] = [
  {
    // Lower-inner spiralling cirrus sheet hugging beneath the main cumulus crown
    baseY: 4.70,
    innerRadius: 1.24,
    outerRadius: 2.74,
    camberRise: 0.28,
    camberArch: 0.11,
    tiltX: 0.08,
    tiltZ: -0.06,
    spiralTwist: 3.1,
    driftSpeed: 0.24,
    armCount: 3.0,
    waveFreq: 3.0,
    waveAmp: 0.10,
    opacity: 0.22,
    seed: 1.37,
  },
  {
    // Primary sweeping mid-crown cirrus canopy with graceful winged S-camber
    baseY: 5.32,
    innerRadius: 1.54,
    outerRadius: 3.56,
    camberRise: 0.22,
    camberArch: -0.14,
    tiltX: -0.10,
    tiltZ: 0.08,
    spiralTwist: 3.8,
    driftSpeed: 0.17,
    armCount: 4.0,
    waveFreq: 4.0,
    waveAmp: 0.12,
    opacity: 0.24,
    seed: 5.83,
  },
  {
    // High-altitude filigree halo veil crowning the storm eye
    baseY: 5.90,
    innerRadius: 1.38,
    outerRadius: 3.22,
    camberRise: 0.36,
    camberArch: 0.09,
    tiltX: 0.06,
    tiltZ: 0.10,
    spiralTwist: 2.6,
    driftSpeed: 0.12,
    armCount: 3.0,
    waveFreq: 2.0,
    waveAmp: 0.09,
    opacity: 0.19,
    seed: 9.41,
  },
];

export function createAirCloudVortex(ctx: ElementContext): ElementSubModule {
  const group = new THREE.Group();
  group.name = 'air-cloud-vortex';

  // 1. Sculpted Billowing Cumulus Puff Clusters (InstancedBufferGeometry, 48..74 puffs)
  const puffSpecs = buildPuffSpecs();
  const puffGeometry = createCloudPuffGeometry(puffSpecs);
  puffGeometry.instanceCount = PUFF_COUNTS[ctx.quality];

  const puffMaterial = new THREE.ShaderMaterial({
    vertexShader: CLOUD_PUFF_VERTEX_SHADER,
    fragmentShader: CLOUD_PUFF_FRAGMENT_SHADER,
    uniforms: {
      uCloudTex: { value: ctx.textures.cloudPuff },
      uTime: { value: 0.0 },
      uFlowPhase: { value: 0.0 },
      uBillowPhase: { value: 0.0 },
      uIntensity: { value: 1.0 },
      uSurge: { value: 0.0 },
      uLocalPointer: { value: new THREE.Vector3(0, -100, 0) },
      uPointerStrength: { value: 0.0 },
    },
    transparent: true,
    blending: THREE.NormalBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const puffMesh = new THREE.Mesh(puffGeometry, puffMaterial);
  puffMesh.name = 'air-cloud-puffs';
  puffMesh.renderOrder = 8;
  puffMesh.frustumCulled = false;
  group.add(puffMesh);

  // 2. Three Spiralling Cirrus Veil Rings orbiting the upper cloud crown
  const veilGeometries: THREE.BufferGeometry[] = [];
  const veilMaterials: THREE.ShaderMaterial[] = [];

  for (let i = 0; i < CIRRUS_VEIL_CONFIGS.length; i++) {
    const cfg = CIRRUS_VEIL_CONFIGS[i];
    const veilGeo = createCirrusVeilGeometry(cfg, 96, 14);
    const veilMat = new THREE.ShaderMaterial({
      vertexShader: CIRRUS_VEIL_VERTEX_SHADER,
      fragmentShader: CIRRUS_VEIL_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0.0 },
        uFlowPhase: { value: 0.0 },
        uBillowPhase: { value: 0.0 },
        uIntensity: { value: 1.0 },
        uSurge: { value: 0.0 },
        uWaveFreq: { value: cfg.waveFreq },
        uWaveAmp: { value: cfg.waveAmp },
        uSpiralTwist: { value: cfg.spiralTwist },
        uDriftSpeed: { value: cfg.driftSpeed },
        uArmCount: { value: cfg.armCount },
        uOpacity: { value: cfg.opacity },
        uSeed: { value: cfg.seed },
        uLocalPointer: { value: new THREE.Vector3(0, -100, 0) },
        uPointerStrength: { value: 0.0 },
      },
      transparent: true,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const veilMesh = new THREE.Mesh(veilGeo, veilMat);
    veilMesh.name = `air-cirrus-veil-${i + 1}`;
    veilMesh.renderOrder = 8;
    group.add(veilMesh);

    veilGeometries.push(veilGeo);
    veilMaterials.push(veilMat);
  }

  let flowPhase = 0.0;
  let billowPhase = 0.0;
  let smoothedPointerStrength = 0.0;
  let disposed = false;

  const setQuality = (quality: QualityTier): void => {
    if (disposed) return;
    puffGeometry.instanceCount = PUFF_COUNTS[quality];
  };

  const update = (state: ElementUpdateState): void => {
    if (disposed) return;

    const dt = clamp(state.dt, 0.0, 0.1);
    const intensity = clamp(state.intensity, 0.0, 2.5);
    const surge = clamp(state.surge, 0.0, 1.5);

    // Integrate phases smoothly so intensity / surge changes never cause orbital snapping
    const flowRate = (0.72 + 0.36 * intensity) * (1.0 + 0.90 * surge);
    const billowRate = (0.80 + 0.32 * intensity) * (1.0 + 0.70 * surge);
    flowPhase += dt * flowRate;
    billowPhase += dt * billowRate;

    // Convert world pointer into Air local space with zero allocations
    const targetPtrStrength = state.pointer.active
      ? clamp(state.pointer.strength, 0.0, 1.5)
      : 0.0;
    const damp = 1.0 - Math.exp(-dt * 8.0);
    smoothedPointerStrength += (targetPtrStrength - smoothedPointerStrength) * damp;

    if (smoothedPointerStrength > 0.001) {
      group.getWorldPosition(_scratchWorldPos);
      _scratchLocalPointer.copy(state.pointer.worldPos).sub(_scratchWorldPos);
    }

    const puffUniforms = puffMaterial.uniforms;
    puffUniforms.uTime.value = state.time;
    puffUniforms.uFlowPhase.value = flowPhase;
    puffUniforms.uBillowPhase.value = billowPhase;
    puffUniforms.uIntensity.value = intensity;
    puffUniforms.uSurge.value = surge;
    puffUniforms.uPointerStrength.value = smoothedPointerStrength;
    if (smoothedPointerStrength > 0.001) {
      (puffUniforms.uLocalPointer.value as THREE.Vector3).copy(_scratchLocalPointer);
    }

    for (let i = 0; i < veilMaterials.length; i++) {
      const u = veilMaterials[i].uniforms;
      u.uTime.value = state.time;
      u.uFlowPhase.value = flowPhase;
      u.uBillowPhase.value = billowPhase;
      u.uIntensity.value = intensity;
      u.uSurge.value = surge;
      u.uPointerStrength.value = smoothedPointerStrength;
      if (smoothedPointerStrength > 0.001) {
        (u.uLocalPointer.value as THREE.Vector3).copy(_scratchLocalPointer);
      }
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    puffGeometry.dispose();
    puffMaterial.dispose();
    for (let i = 0; i < veilGeometries.length; i++) {
      veilGeometries[i].dispose();
    }
    for (let i = 0; i < veilMaterials.length; i++) {
      veilMaterials[i].dispose();
    }
    group.clear();
  };

  return {
    group,
    update,
    setQuality,
    dispose,
  };
}
