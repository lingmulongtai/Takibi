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

  // Exact conical teepee front-wall containment
  float teepeeFrontPlaneZ = mix(-0.140, -0.052, saturate((p.y + 0.05) / 0.365));
  float behindFrontPlanks = smoothstep(teepeeFrontPlaneZ - 0.012, teepeeFrontPlaneZ + 0.022, p.z);
  float aboveFrontPlanks = smoothstep(0.295, 0.355, p.y);
  float plankShield = saturate(max(behindFrontPlanks, aboveFrontPlanks) + inBranch * smoothstep(0.13, 0.19, p.x));
  if (plankShield <= 0.004) return vec4(0.0);

  // --- 3. DUAL-ORTHOGONAL NAVIER-STOKES FLUID RECONSTRUCTION (with smooth plume continuation > 1.08m) ---
  float simY = min(p.y, FIRE_SIM_MAX.y - 0.018);
  float aboveSim = smoothstep(FIRE_SIM_MAX.y - 0.08, FIRE_BOX_MAX.y, p.y);

  vec2 simUvA = (vec2(p.x + dXZ.y * 0.14 - aboveSim * 0.04, simY) - FIRE_SIM_MIN) * FIRE_SIM_INV;
  bool validA = (simUvA.x > 0.004 && simUvA.x < 0.996 && simUvA.y > 0.004 && simUvA.y < 0.996);
  vec4 simA = validA ? textureLod(uFireSimTex, simUvA, 0.0) : vec4(0.0);

  if (inBranch < 0.02 && simA.g < 0.03 && simA.b < 0.015 && rNorm > 1.12) {
    return vec4(0.0);
  }

  float xOrtho = clamp((dXZ.x * 0.30 - dXZ.y * 0.95) * 0.80, -0.155, 0.155);
  float yOrtho = min(p.y - 0.020 + dXZ.y * 0.07, FIRE_SIM_MAX.y - 0.018);
  vec2 simUvB = (vec2(xOrtho, yOrtho) - FIRE_SIM_MIN) * FIRE_SIM_INV;
  bool validB = (simUvB.x > 0.004 && simUvB.x < 0.996 && simUvB.y > 0.004 && simUvB.y < 0.996);
  vec4 simB = validB ? textureLod(uFireSimTex, simUvB, 0.0) : vec4(0.0);

  float maxSimTemp = max(simA.g, simB.g);
  float maxSimSmoke = max(simA.b, simB.b);
  if (maxSimTemp < 0.035 && maxSimSmoke < 0.018) {
    return vec4(0.0);
  }

  // --- 4. 3D RISING BILLOWING FOLDS, REACTION SHEETS & SELF-SHADING ---
  float rise = time * 4.1;
  vec3 flowScale = vec3(10.5, 4.4, 10.5);
  vec3 flowShift = vec3(0.0, rise, 0.0);
  vec3 flowP1 = p * flowScale - flowShift;
  float nMacro = noise3D(flowP1);

  vec3 heartPos = vec3(0.0, 0.32, 0.006);
  vec3 toHeart = normalize(heartPos - p + vec3(1e-5));
  float nTowardHeart = noise3D((p + toHeart * 0.040) * flowScale - flowShift);
  float billowLight = saturate(0.52 + (nMacro - nTowardHeart) * 2.60);

  vec3 flowP2 = p * vec3(22.0, 9.4, 22.0) - vec3(sin(time * 1.35) * 0.45, rise * 1.65, cos(time * 1.15) * 0.45);
  float nDetail = noise3D(flowP2 + vec3(nMacro * 1.6));

  // Ridge-sheet filaments carve thin folded reaction-sheet curtains instead of solid blobs!
  float ridge3D = 1.0 - abs(nMacro * 2.0 - 1.0);
  float fineRidge = 1.0 - abs(nDetail * 2.0 - 1.0);
  float reactionSheet = pow(ridge3D, 1.35) * 0.56 + pow(fineRidge, 1.45) * 0.44;
  float curlRelief = 0.48 + 0.38 * ridge3D + 0.30 * fineRidge;

  float lobeWarp = (nMacro - 0.46) * mix(0.28, 0.68, hNorm) + (nDetail - 0.5) * 0.22;
  float warpedR = max(0.0, rNorm + lobeWarp);
  float mainEnv = smoothFalloff(1.18, 0.14, warpedR) * smoothstep(-0.01, 0.035, p.y);

  float geoTemp = sqrt(max(simA.g * simB.g, 0.0));
  float peakBlend = max(simA.g * 0.88, simB.g * 0.78);
  float fusedTemp = mix(geoTemp, peakBlend, 0.44 + 0.24 * ridge3D);
  float fusedFuel = mix(sqrt(max(simA.r * simB.r, 0.0)), max(simA.r, simB.r), 0.42);
  float fusedReact = 0.55 * simA.a + 0.45 * simB.a;
  float fusedSmoke = 0.55 * simA.b + 0.45 * simB.b;

  float mainLocalTemp = fusedTemp * (0.34 + 0.86 * mainEnv) * curlRelief + fusedReact * 0.18 * mainEnv;
  // Above y = 1.02, flame temperature fades cleanly out so ONLY wispy smoke continues upward!
  mainLocalTemp *= smoothFalloff(1.06, 0.76, p.y);

  float brWave = (nMacro - 0.45) * 0.55 + (nDetail - 0.5) * 0.25;
  float brEnv = inBranch * smoothFalloff(1.16, 0.08, brZDist + brWave);
  float brLocalTemp = simA.g * (0.42 + 0.78 * brEnv) * (0.58 + 0.48 * fineRidge);

  float localTemp = max(mainLocalTemp, brLocalTemp) * plankShield;
  float activeEnv = max(mainEnv, brEnv) * plankShield;

  // Crisp reaction-sheet flame density: thin bright folded tongues with deep translucent valleys
  float crispFlame = smoothstep(0.23, 0.40, localTemp);
  float sheetAccent = smoothstep(0.15, 0.28, localTemp) * smoothstep(0.36, 0.86, reactionSheet) * 0.62;
  // Thin folded sheets let charred branches & interior depth layer clearly instead of blowing out to white
  float shellFactor = mix(0.54, 1.18, smoothstep(0.22, 0.84, reactionSheet + abs(rNorm - 0.50) * 0.42));
  float flameDensity = saturate((crispFlame * 0.72 + sheetAccent) * shellFactor) * pow(saturate(activeEnv), 0.54);

  // --- 5. 3D CORE DEPTH, REACTION-SHEET TEMPERATURE & PYROLYSIS BLUE FRINGE ---
  float heartDist = length((p - heartPos) * vec3(1.02, 0.82, 1.45));
  float interiorHeart = smoothFalloff(0.24, 0.04, heartDist);
  float frontShellCool = smoothstep(-0.015, -0.095, p.z - spineXZ.y);
  float coreDepth = saturate(
    interiorHeart * (1.0 - frontShellCool * 0.65)
    + brEnv * smoothFalloff(0.75, 0.15, brZDist) * smoothFalloff(0.10, 0.015, brDy) * 0.28
  );
  outCoreDepth = coreDepth;

  float baseTemp = saturate((localTemp - 0.17) / 0.96);
  float sculptedTemp = baseTemp * mix(0.50, 1.04, billowLight * 0.46 + reactionSheet * 0.28 + coreDepth * 0.34);
  sculptedTemp += fusedFuel * 0.20 * coreDepth * smoothFalloff(0.58, 0.10, hNorm);
  float shellCap = mix(0.56, 0.98, smoothstep(0.10, 0.82, coreDepth + billowLight * 0.20));
  float temp01 = saturate(min(sculptedTemp, shellCap));

  // Subtle CH*/C2* blue-violet pyrolysis radical ignition strictly at low fuel-rich wood base (y < 0.14)
  float baseHeightMask = smoothFalloff(0.15, 0.01, p.y) * smoothstep(-0.015, 0.025, p.y);
  float outerFuelFringe = smoothstep(0.15, 0.48, fusedFuel) * smoothstep(0.08, 0.36, temp01) * smoothFalloff(0.58, 0.24, temp01);
  float blueFringe = saturate(baseHeightMask * outerFuelFringe * (1.0 - frontShellCool * 0.35) * plankShield);

  // --- 6. VOLUMETRIC TWILIGHT WOOD SMOKE PLUME ---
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
      vec3 deepVermilion = vec3(0.74, 0.038, 0.001);
      vec3 richTangerine = vec3(1.0, 0.19, 0.0025);
      vec3 moltenGold = vec3(1.0, 0.55, 0.026);
      vec3 incandescentCore = vec3(1.0, 0.94, 0.72);

      vec3 emitCol = mix(deepVermilion, richTangerine, smoothstep(0.02, 0.34, temp01));
      emitCol = mix(emitCol, moltenGold, smoothstep(0.34, 0.68, temp01));
      emitCol = mix(emitCol, incandescentCore, smoothstep(0.72, 0.96, temp01));

      // Subtle authentic hydrocarbon blue-violet radical ignition at base wood surface
      vec3 blueFlameCol = vec3(0.16, 0.38, 1.0);
      emitCol = mix(emitCol, blueFlameCol, blueFringe * 0.42);

      float radiance = mix(1.15, 4.0, smoothstep(0.0, 0.58, temp01))
                     + pow(smoothstep(0.54, 1.0, temp01), 2.35) * (7.2 + 7.8 * coreDepth);
      radiance *= uFireGain * (1.0 + stoke * 0.32);

      float opticalWeight = mix(0.64, 0.94, smoothstep(0.05, 0.55, temp01));
      float sigmaT = density * mix(18.5, 26.5, coreDepth);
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

      float sigmaSmoke = smoke * (3.8 + stoke * 1.4);
      float smokeAlpha = 1.0 - exp(-sigmaSmoke * dt);
      fireLight += transmittance * smokeCol * smokeAlpha;
      transmittance *= (1.0 - smokeAlpha * 0.78);
    }

    t += dt;
  }

  accumColor = accumColor * transmittance + fireLight;
}
`;
