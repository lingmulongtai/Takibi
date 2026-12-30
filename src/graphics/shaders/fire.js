/**
 * True 3D Volumetric Raymarched Campfire & Backlit Smoke Shader coupled to the 240x208 Navier-Stokes Fluid Sim!
 *
 * Features:
 * 1. Dual-orthogonal Navier-Stokes slice reconstruction + 3D rising turbulence & reaction-sheet shaping:
 *    emission peaks along crisp folded diffusion-flame reaction sheets & detached flamelets rather than
 *    a solid white blob, preserving 3D internal stick silhouettes and deep fiery transparency.
 * 2. Subtle pyrolysis blue-violet hydrocarbon ignition fringe at the wood-gas base.
 * 3. Tightly localized right-branch root flame (eliminates unnatural detached orange triangle along outer branch).
 * 4. Volumetric dual-scattered wood smoke plume rising cleanly above y = 0.44..1.34 with warm fire
 *    under-lighting (Henyey-Greenstein phase) + cool twilight sky & warm sunset horizon scattering.
 */

export const FIRE_GLSL = /* glsl */ `
uniform sampler2D uFireSimTex;
uniform float uFireGain;
uniform float uStoke;
uniform int uFireSteps;

const vec2 FIRE_SIM_MIN = vec2(-0.62, -0.04);
const vec2 FIRE_SIM_MAX = vec2(0.72, 1.08);
const vec2 FIRE_SIM_INV = 1.0 / (FIRE_SIM_MAX - FIRE_SIM_MIN);

const vec3 FIRE_BOX_MIN = vec3(-0.50, -0.02, -0.25);
const vec3 FIRE_BOX_MAX = vec3(0.54, 1.28, 0.25);

vec2 intersectBox(vec3 ro, vec3 rd, vec3 bMin, vec3 bMax) {
  vec3 invD = 1.0 / (rd + vec3(1e-7));
  vec3 t0 = (bMin - ro) * invD;
  vec3 t1 = (bMax - ro) * invD;
  vec3 tMin = min(t0, t1);
  vec3 tMax = max(t0, t1);
  float tNear = max(max(tMin.x, tMin.y), tMin.z);
  float tFar = min(min(tMax.x, tMax.y), tMax.z);
  return vec2(tNear, tFar);
}

// Returns vec4(temp01, flameDensity, smokeDensity, pyrolysisBlue01)
// plus outCoreDepth in [0, 1]
vec4 sampleFireField(vec3 p, float time, float stoke, out float outCoreDepth) {
  outCoreDepth = 0.0;
  float hNorm = saturate((p.y - 0.02) / 0.86);

  // --- 1. 3D TEEPEE FIRE & RISING SMOKE PLUME VOLUME ---
  vec2 spineXZ = vec2(
    0.006 + sin(p.y * 3.8 - time * 1.8) * 0.016 * hNorm + max(p.y - 0.55, 0.0) * 0.14,
    mix(0.010, 0.028, hNorm) + cos(p.y * 3.3 - time * 1.5) * 0.012 * hNorm
  );
  vec2 dXZ = p.xz - spineXZ;
  // Full lively campfire cone in mid-height, expanding softly into billowing smoke above
  float flameRadius = mix(0.252, 0.142, smoothstep(0.10, 0.90, hNorm));
  float smokeExpand = smoothstep(0.66, 1.26, p.y) * 0.22;
  float cylRadius = flameRadius + smokeExpand;
  vec2 ellipXZ = vec2(dXZ.x, dXZ.y * 1.32);
  float rNorm = length(ellipXZ) / max(cylRadius, 0.01);

  // --- 2. TIGHTLY LOCALIZED RIGHT-BRANCH ROOT LICKING FLAME (x = 0.12 .. 0.28 only!) ---
  float brT = saturate((p.x - 0.125) / 0.44);
  vec3 brBase = mix(vec2(0.115, 0.320).xyy, vec3(0.575, -0.052, -0.144), brT);
  brBase.z = mix(-0.055, -0.144, brT);
  vec3 brBend = vec3(
    sin(brT * PI * 1.45 + 2.9 * 3.1) * 0.018,
    sin(brT * PI * 2.1 + 2.9 * 5.7) * 0.018 * 0.45,
    cos(brT * PI * 1.3 + 2.9 * 2.3) * 0.018 * 0.65
  ) * sin(brT * PI);
  vec3 brSpine = brBase + brBend;
  float brDy = p.y - (brSpine.y + 0.022);
  float brDz = p.z - (brSpine.z + 0.006);
  // Strictly confined to inner root where branch touches the central fire (no far-right floating orange triangle!)
  float brSpanMask = smoothstep(0.12, 0.17, p.x) * smoothFalloff(0.285, 0.195, p.x);
  float brYMask = smoothstep(-0.032, 0.012, brDy) * smoothFalloff(0.18, 0.02, brDy);
  float brZDist = abs(brDz) / mix(0.044, 0.028, brT);
  float inBranch = brSpanMask * brYMask * smoothFalloff(1.30, 0.0, brZDist);

  if (rNorm > 1.42 && inBranch < 0.01) {
    return vec4(0.0);
  }

  // A rising, sheared coordinate field bends the simulated fronts. Keep
  // adjacent depth slices correlated so folds survive line-of-sight integration.
  float lift = smoothstep(0.12, 0.68, p.y);
  vec3 flow = p * vec3(9.8, 4.8, 1.6) - vec3(0.0, time * 4.5, 0.0);
  float roll = noise3D(flow) - 0.5;
  float eddy = noise3D(flow * 2.23 + vec3(roll * 1.55, 0.0, 7.3)) - 0.5;
  float shred = noise3D(flow * 4.6 + vec3(eddy * 1.8, roll, 3.2)) - 0.5;
  float curl = roll * 0.115 + eddy * 0.059 + shred * 0.018;
  float simY = min(p.y - (eddy * 0.082 + roll * 0.046) * lift, FIRE_SIM_MAX.y - 0.018);
  float aboveSim = smoothstep(FIRE_SIM_MAX.y - 0.08, FIRE_BOX_MAX.y, p.y);
  float x = p.x + curl * (0.40 + lift) + dXZ.y * 0.095;
  vec4 simA = textureLod(uFireSimTex, (vec2(x, simY) - FIRE_SIM_MIN) * FIRE_SIM_INV, 0.0);
  vec2 crossSection = vec2(dXZ.y * 0.95 - x * 0.31, simY - 0.025 + dXZ.y * 0.20);
  vec4 simB = textureLod(uFireSimTex, (crossSection - FIRE_SIM_MIN) * FIRE_SIM_INV, 0.0);
  float fusedSmoke = mix(simA.b, simB.b, 0.34);
  float nMacro = roll + 0.5;

  // A thin reaction zone wraps a less luminous fuel-rich interior. The
  // transverse slice shapes depth without igniting cold pockets in the front.
  float height = smoothstep(0.34, 0.96, p.y);
  float foldedRadius = length(vec2(x - spineXZ.x, dXZ.y * 1.38)) / flameRadius;
  float envelope = smoothFalloff(1.29, 0.48, foldedRadius + eddy * 0.3);
  float flank = max(envelope, inBranch);
  float depthMask = smoothstep(-0.120, -0.020, p.z + 0.055 * inBranch);
  float mixture = simA.g * (0.74 + 0.26 * saturate(simB.g)) + simA.a * 0.10;
  // Fold and stretch the fuel jets as they rise. A shared vertical noise
  // field keeps the smaller strands moving with their parent tongue.
  vec2 jet = vec2((p.x + curl * 0.61) * 30.0, p.y * 7.2 - time * 6.5);
  float strand = noise2D(jet + vec2(eddy * 1.8, roll)) - 0.5;
  float filament = noise2D(jet * 2.45 + vec2(strand * 1.4, eddy)) - 0.5;
  float folds = 0.83 * strand + 0.37 * eddy + 0.29 * filament;
  float front = (mixture + folds * (0.84 + lift) + 0.09 * stoke) * flank * depthMask
    - (0.40 + 0.14 * height);
  float sheet = smoothFalloff(0.18, 0.0, abs(front - 0.105));
  float shoulder = smoothstep(-0.038, 0.10, front);
  float body = smoothstep(0.08, 0.65, front);
  float streak = smoothstep(-0.35, 0.21, strand + 0.6 * filament);
  float flameDensity = shoulder * (0.04 + 0.70 * sheet + body * (0.06 + 0.38 * streak))
    * smoothFalloff(1.05, 0.91, p.y) * smoothstep(-0.01, 0.06, p.y);
  float coreDepth = smoothFalloff(0.21, 0.045, length(vec3(p.x, (p.y - 0.32) * 0.74, p.z * 1.35)));
  outCoreDepth = coreDepth;
  float temp01 = saturate(0.075 + 0.48 * smoothstep(-0.03, 0.53, front)
    + 0.20 * coreDepth + 0.15 * sheet + 0.19 * streak + 0.12 * eddy);
  float blueFringe = smoothFalloff(0.19, 0.06, p.y) * smoothstep(0.14, 0.56, simA.r) * sheet;

  // Volumetric twilight wood smoke
  float smokeNoise = noise3D(p * vec3(5.8, 3.4, 5.8) - vec3(time * 0.26, time * 1.55, 0.0));
  float smokeCurl = noise3D(p * vec3(11.5, 6.2, 11.5) - vec3(-time * 0.35, time * 2.1, time * 0.2));
  float smokeWisp = smoothstep(0.22, 0.80, smokeNoise * 0.58 + smokeCurl * 0.28 + nMacro * 0.14);
  // Large 3D billowing drift breaks up any conical boundary in the upper smoke plume
  vec2 smokeDrift = vec2(
    (smokeNoise - 0.5) * 0.18 + sin(p.y * 5.0 - time * 1.9) * 0.045,
    (smokeCurl - 0.5) * 0.14
  ) * smoothstep(0.38, 0.95, p.y);
  float rSmoke = length(vec2(dXZ.x + smokeDrift.x, (dXZ.y + smokeDrift.y) * 1.25)) / max(cylRadius, 0.01);
  float smokeEnv = smoothFalloff(1.24, 0.05, rSmoke)
    * smoothstep(0.40, 0.64, p.y)
    * smoothFalloff(FIRE_BOX_MAX.y - 0.03, 0.78, p.y);
  float smokeDensity = saturate((fusedSmoke * 1.15 + 0.18 * aboveSim) * smokeEnv * smokeWisp * (1.0 - flameDensity * 0.80));

  return vec4(temp01, flameDensity, smokeDensity, blueFringe);
}

void integrateVolumetricFire(
  vec3 ro,
  vec3 rd,
  float tMax,
  float time,
  float jitter,
  float stoke,
  float fireFlicker,
  vec3 skyAmb,
  float sunsetStrength,
  float skyExposure,
  inout vec3 accumColor
) {
  vec2 hit = intersectBox(ro, rd, FIRE_BOX_MIN, FIRE_BOX_MAX);
  if (hit.y < 0.0 || hit.x > hit.y || hit.x > tMax) return;

  float tStart = max(0.05, hit.x);
  float tEnd = min(tMax, hit.y);
  float span = tEnd - tStart;
  if (span <= 0.005) return;

  int steps = uFireSteps;
  float dt = span / float(steps);
  float t = tStart + dt * jitter;

  vec3 fireLight = vec3(0.0);
  float transmittance = 1.0;

  vec3 fireCorePos = vec3(0.0, 0.38, 0.0);
  vec3 sunDir = normalize(vec3(0.84, 0.04, 0.54));
  float cosSun = dot(rd, sunDir);
  float sunPhase = phaseHG(cosSun, 0.46) * 2.8;

  for (int i = 0; i < 64; i++) {
    if (i >= steps || transmittance < 0.015) break;

    vec3 p = ro + rd * t;
    float coreDepth = 0.0;
    vec4 field = sampleFireField(p, time, stoke, coreDepth);
    float temp01 = field.x;
    float density = field.y;
    float smoke = field.z;
    float blueFringe = field.w;

    if (density > 0.004) {
      vec3 deepVermilion = vec3(1.0, 0.024, 0.001);
      vec3 richTangerine = vec3(1.0, 0.105, 0.001);
      vec3 moltenGold = vec3(1.0, 0.34, 0.009);
      vec3 incandescentCore = vec3(1.0, 0.78, 0.28);

      vec3 emitCol = mix(deepVermilion, richTangerine, smoothstep(0.02, 0.34, temp01));
      emitCol = mix(emitCol, moltenGold, smoothstep(0.34, 0.68, temp01));
      emitCol = mix(emitCol, incandescentCore, smoothstep(0.72, 0.96, temp01));

      // Subtle authentic hydrocarbon blue-violet radical ignition at base wood surface
      vec3 blueFlameCol = vec3(0.16, 0.38, 1.0);
      emitCol = mix(emitCol, blueFlameCol, blueFringe * 0.42);

      float radiance = mix(1.85, 6.2, smoothstep(0.0, 0.58, temp01))
                     + pow(smoothstep(0.54, 1.0, temp01), 2.35) * (5.4 + 3.6 * coreDepth);
      radiance *= uFireGain * (1.0 + stoke * 0.32);

      float opticalWeight = mix(0.64, 0.94, smoothstep(0.05, 0.55, temp01));
      float sigmaT = density * mix(10.0, 13.0, coreDepth);
      float stepAlpha = 1.0 - exp(-sigmaT * dt);

      fireLight += transmittance * emitCol * radiance * stepAlpha * (0.64 + 0.36 * opticalWeight);
      transmittance *= (1.0 - stepAlpha * opticalWeight * 0.90);
    }

    if (smoke > 0.003) {
      // Physical dual-scattered twilight wood smoke:
      // 1) Warm firelight scattering from below (Henyey-Greenstein + 1/r^2 attenuation)
      vec3 toPlume = p - fireCorePos;
      float dPlume = length(toPlume);
      vec3 lFire = toPlume / max(dPlume, 0.001);
      float firePhase = phaseHG(dot(rd, lFire), 0.35) * 2.2;
      float fireUnderLit = (0.35 + 0.65 * firePhase) / (0.14 + dPlume * dPlume * 4.2);
      vec3 warmSmokeScatter = vec3(1.0, 0.38, 0.08) * fireUnderLit * fireFlicker * (0.85 + 0.55 * stoke) * uFireGain;

      // 2) Cool ambient twilight sky + warm sunset horizon forward scattering
      vec3 coolSkyScatter = skyAmb * (0.62 + 0.50 * saturate(p.y * 0.85));
      vec3 sunsetScatter = vec3(1.22, 0.62, 0.50) * sunPhase * sunsetStrength * skyExposure * 0.34;

      vec3 smokeAlbedo = vec3(0.44, 0.47, 0.54);
      vec3 smokeCol = smokeAlbedo * (coolSkyScatter + sunsetScatter) + warmSmokeScatter;

      float sigmaSmoke = smoke * (1.7 + stoke * 1.4);
      float smokeAlpha = 1.0 - exp(-sigmaSmoke * dt);
      fireLight += transmittance * smokeCol * smokeAlpha;
      transmittance *= (1.0 - smokeAlpha * 0.78);
    }

    t += dt;
  }

  accumColor = accumColor * transmittance + fireLight;
}
`;
