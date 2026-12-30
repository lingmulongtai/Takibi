import { COMMON_GLSL } from './common.js';
import { SKY_OCEAN_GLSL } from './sky-ocean.js';
import { SAND_GLSL } from './sand.js';
import { WOOD_GLSL } from './wood.js';
import { FIRE_GLSL } from './fire.js';

const CAMERA_SHARED_GLSL = /* glsl */ `
// Shared camera orthonormal basis (matches SparkSystem and both Bake & Live passes!)
uniform float uFocal;
void getCameraBasis(vec2 camOffset, out vec3 ro, out vec3 right, out vec3 up, out vec3 fwd, out float focal) {
  ro = vec3(
    camOffset.x * 0.14,
    0.72 + camOffset.y * 0.055,
    -2.06
  );
  vec3 target = vec3(
    camOffset.x * 0.035,
    0.345 + camOffset.y * 0.025,
    0.35
  );
  fwd = normalize(target - ro);
  right = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));
  up = cross(fwd, right);
  focal = uFocal;
}
`;

/**
 * PASS 0 (ON-DEMAND STATIC G-BUFFER BAKE — MRT):
 * Runs ONLY on startup, resize, mood switch, or when camera parallax moves!
 * Raymarches the static beach sand footprints, weathered driftwood planks & charred branches,
 * full Oren-Nayar shading, shell grain, contact AO, and soft raymarched shadows at ultra quality,
 * writing two RGBA16F textures:
 *   - outBase (location 0): RGB = twilight ambient radiance, A = exact linear scene depth (200.0 if sky/ocean)
 *   - outFire (location 1): RGB = unit-flicker direct/bounce/sparkle firelight response,
 *                           A   = +emberHeat (wood/charcoal) or -wetness (wet shoreline sand)
 */
export const BAKE_STATIC_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
layout(location = 0) out vec4 outBase;
layout(location = 1) out vec4 outFire;

uniform vec2 uResolution;
uniform vec2 uCameraOffset;
uniform int uSceneSteps;
uniform int uShadowSteps;

uniform sampler2D uNoiseTex;
uniform sampler2D uBlueNoiseTex;

${COMMON_GLSL}
${SKY_OCEAN_GLSL}
${SAND_GLSL}
${WOOD_GLSL}
${CAMERA_SHARED_GLSL}

uniform float uFireGain;

vec2 intersectSphere(vec3 ro, vec3 rd, vec3 center, float radius) {
  vec3 oc = ro - center;
  float b = dot(oc, rd);
  float c = dot(oc, oc) - radius * radius;
  float disc = b * b - c;
  if (disc < 0.0) return vec2(1e5, -1e5);
  float s = sqrt(disc);
  return vec2(-b - s, -b + s);
}

vec2 mapSolid(vec3 p) {
  float dSand = (p.y - sandHeight(p.xz)) * 0.56;
  vec2 res = vec2(dSand, MAT_SAND);

  float wb = woodBoundDist(p);
  if (wb < 0.20) {
    vec2 wood = mapWood(p);
    if (wood.x < res.x) res = wood;
  } else if (wb + 0.06 < res.x) {
    res = vec2(wb + 0.06, MAT_WOOD);
  }
  return res;
}

vec3 calcWoodNormal(vec3 p) {
  vec2 e = vec2(0.0022, -0.0022);
  return normalize(
    e.xyy * mapWood(p + e.xyy).x +
    e.yyx * mapWood(p + e.yyx).x +
    e.yxy * mapWood(p + e.yxy).x +
    e.xxx * mapWood(p + e.xxx).x
  );
}

float computeFireShadow(vec3 origin, vec3 lightPos, float softness, float worldDither) {
  vec3 toLight = lightPos - origin;
  float maxDist = length(toLight);
  vec3 dir = toLight / max(maxDist, 0.0001);

  float limit = max(0.06, maxDist - 0.14);
  vec2 woodSpan = intersectSphere(origin, dir, WOOD_BOUND_CENTER, WOOD_BOUND_RADIUS);
  bool checkWood = (woodSpan.y > 0.02 && woodSpan.x < limit);

  float res = 1.0;
  // Subtle world-space (camera-invariant!) start offset removes any discrete step banding with zero crawl
  float t = 0.024 + worldDither * 0.014;

  int steps = uShadowSteps;
  for (int i = 0; i < 32; i++) {
    if (i >= steps || t >= limit || res < 0.012) break;
    vec3 p = origin + dir * t;

    // Exact vertical height above sand -> (dSand / t) is the true elevation angle above the terrain
    // (completely invariant to step quantization -> ZERO concentric ripple rings around the fire!)
    float dSandRaw = p.y - sandHeight(p.xz);
    float dSandStep = dSandRaw * 0.68;

    bool inWoodZone = (checkWood && t >= woodSpan.x - 0.06 && t <= woodSpan.y + 0.06);
    float dPen = dSandRaw;
    float dStep = dSandStep;

    if (inWoodZone) {
      float dWood = mapWoodShadow(p);
      if (dWood < 0.0008) return 0.0;
      dPen = min(dPen, dWood);
      dStep = min(dStep, dWood);
    }

    // Smooth near-origin ramp avoids grazing step-0 self-intersection on curved sand berms
    float nearGuard = smoothstep(0.022, 0.085, t);
    if (dSandRaw < 0.0004 && nearGuard > 0.45) return 0.0;

    float effDist = mix(max(dPen, 0.012), max(dPen, 0.0), nearGuard);
    res = min(res, softness * effDist / max(t, 0.01));

    // Wood-aware distance-adaptive stepping:
    // Tight steps inside wood bounding sphere (never skips thin planks!),
    // smoothly growing steps over open sand without discrete contour pops
    float stepLen;
    if (inWoodZone) {
      stepLen = clamp(dStep * 0.78, 0.011, 0.075);
    } else {
      stepLen = clamp(dStep * 0.80, 0.016 + t * 0.016, 0.22 + t * 0.095);
      if (checkWood && t < woodSpan.x - 0.04) {
        stepLen = min(stepLen, max(0.02, (woodSpan.x - 0.03) - t));
      }
    }
    t += stepLen;
  }

  res = saturate(res);
  return res * res * (3.0 - 2.0 * res);
}

float computeAmbientOcclusion(vec3 p, vec3 n) {
  float occ = 0.0;
  float weight = 1.0;
  for (int i = 1; i <= 3; i++) {
    float h = 0.025 + 0.055 * float(i);
    vec3 q = p + n * h;
    float d = mapWoodShadow(q);
    occ += max(0.0, h - d) * weight;
    weight *= 0.62;
  }
  return saturate(1.0 - occ * 2.4);
}

void main() {
  vec2 fragCoord = vUv * uResolution;
  vec2 ndc = (fragCoord * 2.0 - uResolution) / uResolution.y;

  vec3 ro, camRight, camUp, camFwd;
  float focal;
  getCameraBasis(uCameraOffset, ro, camRight, camUp, camFwd, focal);
  vec3 rd = normalize(camRight * ndc.x + camUp * ndc.y + camFwd * focal);

  vec2 woodSpan = intersectSphere(ro, rd, WOOD_BOUND_CENTER, WOOD_BOUND_RADIUS);
  bool rayHitsWoodBound = (woodSpan.y > 0.08);
  bool rayCanHitSand = (rd.y < -0.0005);

  float hitMat = MAT_NONE;
  float tHit = 1e5;

  if (rayHitsWoodBound || rayCanHitSand) {
    float tMaxSolid = 14.5;
    float tSandEnter = rayCanHitSand ? max(0.08, (SAND_MAX_HEIGHT - ro.y) / rd.y) : 1e5;
    float t = rayHitsWoodBound ? min(max(0.08, woodSpan.x), tSandEnter) : tSandEnter;
    float tPrev = t;

    int maxSteps = uSceneSteps;
    for (int i = 0; i < 120; i++) {
      if (i >= maxSteps || t > tMaxSolid) break;
      vec3 p = ro + rd * t;

      if (rayHitsWoodBound && t >= woodSpan.x - 0.06 && t <= woodSpan.y + 0.06) {
        vec2 h = mapSolid(p);
        if (h.x < 0.0014 * max(1.0, t * 0.45)) {
          hitMat = h.y;
          tHit = t;
          break;
        }
        tPrev = t;
        t += max(h.x, 0.006 * max(1.0, t * 0.3));
      } else {
        if (!rayCanHitSand) break;
        if (t < tSandEnter) {
          tPrev = t;
          t = tSandEnter;
          continue;
        }
        // True ray-aligned vertical heightfield step: eliminates grazing terraced contour shells!
        float hDiff = p.y - sandHeight(p.xz);
        if (hDiff <= 0.0005) {
          hitMat = MAT_SAND;
          tHit = t;
          break;
        }
        tPrev = t;
        // Scale vertical clearance by inverse ray slope with tight near-field cap so footprint bowls never skip
        float slopeStep = hDiff / max(-rd.y + 0.42, 0.11);
        float maxNearStep = (t < 4.5) ? 0.036 : 0.14;
        t += clamp(slopeStep, 0.005 * max(1.0, t * 0.25), maxNearStep);
      }
    }

    // Exact heightfield continuation if a very grazing sand ray exhausted steps before crossing zero
    if (hitMat == MAT_NONE && rayCanHitSand) {
      float tEndSand = min(tMaxSolid, (SEA_LEVEL - 0.16 - ro.y) / rd.y);
      if (t < tEndSand) {
        float tWalk = t;
        for (int k = 0; k < 18; k++) {
          vec3 pw = ro + rd * tWalk;
          float dw = pw.y - sandHeight(pw.xz);
          if (dw <= 0.0005) {
            hitMat = MAT_SAND;
            tHit = tWalk;
            break;
          }
          tPrev = tWalk;
          tWalk += max(dw / max(-rd.y + 0.25, 0.07), (tEndSand - t) * 0.075);
          if (tWalk > tEndSand) break;
        }
      }
    }

    if (hitMat != MAT_NONE) {
      if (hitMat == MAT_SAND) {
        // Guarantee a genuine sign-change bracket [tLo, tHi] using bicubic sandHeightExact()
        float tLo = max(0.05, tPrev);
        float tHi = tHit;
        for (int ext = 0; ext < 4; ext++) {
          vec3 pe = ro + rd * tHi;
          float de = pe.y - sandHeightExact(pe.xz);
          if (de <= 0.0) break;
          tLo = tHi;
          tHi += max(0.025, de / max(-rd.y, 0.035) * 1.25);
        }
        float dmLo = (ro + rd * tLo).y - sandHeightExact((ro + rd * tLo).xz);
        float dmHi = (ro + rd * tHi).y - sandHeightExact((ro + rd * tHi).xz);
        for (int r = 0; r < 6; r++) {
          float tMid = 0.5 * (tLo + tHi);
          vec3 pm = ro + rd * tMid;
          float dm = pm.y - sandHeightExact(pm.xz);
          if (dm <= 0.0) {
            tHi = tMid;
            dmHi = dm;
          } else {
            tLo = tMid;
            dmLo = dm;
          }
        }
        // Final sub-texel linear secant interpolation removes all residual step quantization!
        float denom = dmLo - dmHi;
        float frac = (abs(denom) > 1e-6) ? clamp(dmLo / denom, 0.0, 1.0) : 0.5;
        tHit = mix(tLo, tHi, frac);
      } else {
        float tLo = max(0.05, min(tPrev, tHit - 0.022));
        float tHi = tHit + 0.024;
        for (int r = 0; r < 5; r++) {
          float tMid = 0.5 * (tLo + tHi);
          vec3 pm = ro + rd * tMid;
          vec2 hm = mapWood(pm);
          if (hm.x < 0.0) {
            tHi = tMid;
            hitMat = hm.y;
          } else {
            tLo = tMid;
          }
        }
        tHit = 0.5 * (tLo + tHi);
      }
    }
  }

  // Sky or pure open ocean pixel (no solid sand/wood closer than shoreline)
  if (hitMat == MAT_NONE) {
    outBase = vec4(0.0, 0.0, 0.0, 200.0);
    outFire = vec4(0.0);
    return;
  }

  vec3 p = ro + rd * tHit;
  // Hand off smoothly to live 3D ocean once the gently sloping sand submerges below SEA_LEVEL!
  if (hitMat == MAT_SAND && p.y < SEA_LEVEL - 0.004 && p.z > 5.05) {
    outBase = vec4(0.0, 0.0, 0.0, 200.0);
    outFire = vec4(0.0);
    return;
  }

  vec3 v = -rd;
  vec3 fireMainPos = vec3(0.01, 0.41, -0.02);
  vec3 fireUpperPos = vec3(0.0, 0.64, -0.01);
  vec3 fireGapPos = vec3(-0.02, 0.14, -0.10);
  vec3 fireBranchPos = vec3(0.28, 0.20, -0.08);

  vec3 fireMainCol = vec3(1.0, 0.30, 0.038) * (7.2 * uFireGain);
  vec3 fireUpperCol = vec3(1.0, 0.34, 0.045) * (2.6 * uFireGain);
  vec3 fireGapCol = vec3(1.0, 0.24, 0.028) * (3.2 * uFireGain);
  vec3 fireBranchCol = vec3(1.0, 0.32, 0.045) * (1.2 * uFireGain);

  vec3 skyAmbLeft = vec3(0.095, 0.155, 0.34) * uSkyExposure * uAmbientBoost;
  vec3 skyAmbRight = mix(vec3(0.18, 0.24, 0.40), vec3(0.34, 0.27, 0.34), uSunsetStrength * 0.45) * uSkyExposure * uAmbientBoost;
  vec3 skyAmbAvg = 0.5 * (skyAmbLeft + skyAmbRight);

  if (hitMat == MAT_SAND) {
    // Guarantee p sits strictly on the bicubic geometric heightfield so shadow rays never launch underground!
    float exactSandY = sandHeightExact(p.xz);
    p.y = max(p.y, exactSandY);

    vec4 macroField = sampleSandField(p.xz, tHit);
    vec3 macroN = normalize(vec3(-macroField.g * 1.15, 1.0, -macroField.b * 1.15));

    float sandAO = 0.75;
    float sparkle = 0.0;
    vec3 n = computeSandNormal(p.xz, tHit, sandAO, sparkle);

    float shoreCurve = 5.32 + sin(p.x * 0.30 + 0.5) * 0.32 + (noise2D(vec2(p.x * 0.45, 1.3)) - 0.5) * 0.40;
    float wetness = smoothstep(shoreCurve - 1.45, shoreCurve + 0.05, p.z);

    vec3 albedo;
    float specMask;
    evaluateSandAlbedo(p.xz, tHit, wetness, albedo, specMask);

    float woodAO = 1.0;
    float rSand = length(p.xz);
    if (rSand < 1.35) {
      float rawWoodAO = computeAmbientOcclusion(p, macroN);
      woodAO = mix(rawWoodAO, 1.0, smoothstep(0.65, 1.35, rSand));
    }
    float combinedAO = saturate(sandAO * (0.48 + 0.52 * woodAO));

    // 1. Static Twilight Sky Hemisphere Lighting + Grazing Asperity Sand Scatter
    float skyHem = saturate(n.y * 0.5 + 0.5);
    float rightNormalBias = saturate(n.x * 0.5 + 0.5);
    vec3 skyLight = mix(skyAmbLeft, skyAmbRight, rightNormalBias * 0.65 + smoothstep(-2.0, 2.5, p.x) * 0.35);
    vec3 deepTwilightFill = vec3(0.022, 0.042, 0.115) * uSkyExposure * uAmbientBoost;
    vec3 ambTerm = albedo * mix(deepTwilightFill, skyLight * 1.12, skyHem * combinedAO);

    vec3 skyKeyDir = normalize(vec3(0.55, 0.42, 0.72));
    float skyKeyDiff = orenNayarDiffuse(n, skyKeyDir, v, 0.92);
    ambTerm += albedo * skyAmbRight * skyKeyDiff * 0.45 * combinedAO;

    // Fine dust/asperity grazing scatter on dry sand grains
    float ndvSand = max(dot(n, v), 0.0);
    float asperity = pow(1.0 - ndvSand, 3.0) * (1.0 - wetness);
    ambTerm += albedo * skyLight * asperity * 0.24 * combinedAO;

    // Wet shoreline sky sheen baked smoothly into base
    if (wetness > 0.01) {
      vec3 refl = reflect(rd, mix(n, vec3(0.0, 1.0, 0.0), 0.78));
      refl.y = max(refl.y, 0.01);
      float wetFres = (0.04 + 0.96 * pow(1.0 - ndvSand, 4.2)) * wetness;
      ambTerm = mix(ambTerm, evaluateSky(normalize(refl), 0.0) * 0.55, wetFres * 0.48);
    }

    // 2. Static Unit-Flicker Firelight Response (multiplied by dynamic live flicker every frame!)
    vec3 fireAccum = vec3(0.0);

    vec3 toMain = fireMainPos - p;
    float dMain = length(toMain);
    vec3 lMain = toMain / max(dMain, 0.001);
    float diffMain = orenNayarDiffuse(n, lMain, v, 0.94);
    float attenMain = 1.0 / (0.24 + dMain * dMain * 1.15 + dMain * dMain * dMain * 0.18);

    // Smooth geometric normal shadow origin prevents micro-grain self-shadowing AND eliminates
    // grazing step-0 glitches on sand berms
    vec3 shadowOrigin = p + macroN * 0.016 + vec3(0.0, 0.008, 0.0);
    float worldDither = textureLod(uBlueNoiseTex, fract(p.xz * 3.1), 0.0).r;
    float macroFacing = dot(macroN, lMain);
    float shMain = 1.0;
    if (dMain < 7.2) {
      float tracedSh = (macroFacing > -0.24)
        ? computeFireShadow(shadowOrigin + lMain * 0.014, fireMainPos, 4.2, worldDither)
        : 0.0;
      float farFade = smoothstep(5.6, 7.2, dMain);
      shMain = mix(tracedSh, 1.0, farFade);
    }
    fireAccum += albedo * fireMainCol * diffMain * attenMain * shMain;

    // Upper volumetric flame tongue light (prevents harsh teepee roof shadow ring at r ~ 1.2m!)
    vec3 toUpper = fireUpperPos - p;
    float dUpper = length(toUpper);
    vec3 lUpper = toUpper / max(dUpper, 0.001);
    float diffUpper = orenNayarDiffuse(n, lUpper, v, 0.94);
    float attenUpper = 1.0 / (0.28 + dUpper * dUpper * 1.05 + dUpper * dUpper * dUpper * 0.16);
    float shUpper = (dUpper < 6.8 && dot(macroN, lUpper) > -0.22)
      ? computeFireShadow(shadowOrigin + lUpper * 0.014, fireUpperPos, 3.2, fract(worldDither + 0.37))
      : 1.0;
    fireAccum += albedo * fireUpperCol * diffUpper * attenUpper * mix(shUpper, 1.0, 0.25);

    float wrapMain = saturate((dot(n, lMain) + 0.22) / 1.22);
    fireAccum += albedo * vec3(1.0, 0.22, 0.025) * wrapMain * attenMain * (0.08 + 0.26 * max(shMain, shUpper * 0.7)) * uFireGain;
    // Grazing quartz grain asperity catch from warm campfire light
    fireAccum += albedo * fireMainCol * asperity * attenMain * (0.14 + 0.35 * max(shMain, shUpper * 0.7));

    vec3 hMain = normalize(lMain + v);
    float grainSpec = pow(max(dot(n, hMain), 0.0), 26.0) * sparkle * max(shMain, shUpper * 0.7) * attenMain;
    fireAccum += fireMainCol * grainSpec * 0.42;

    vec3 toGap = fireGapPos - p;
    float dGap = length(toGap);
    if (dGap < 3.2) {
      vec3 lGap = toGap / max(dGap, 0.001);
      float diffGap = orenNayarDiffuse(n, lGap, v, 0.95);
      float attenGap = 1.0 / (0.14 + dGap * dGap * 2.2);
      float shGap = (p.z < 0.12 && dGap < 2.2 && dot(macroN, lGap) > -0.18)
        ? computeFireShadow(shadowOrigin + lGap * 0.012, fireGapPos, 6.2, fract(worldDither + 0.5))
        : shMain * 0.55;
      fireAccum += albedo * fireGapCol * diffGap * attenGap * shGap;
    }

    vec3 toBr = fireBranchPos - p;
    float dBr = length(toBr);
    vec3 lBr = toBr / max(dBr, 0.001);
    float diffBr = orenNayarDiffuse(n, lBr, v, 0.94);
    float attenBr = 1.0 / (0.16 + dBr * dBr * 2.6);
    fireAccum += albedo * fireBranchCol * diffBr * attenBr * (0.42 + 0.58 * shMain);

    float distFog = saturate((1.0 - exp(-max(tHit - 3.6, 0.0) * 0.022)) * 0.24);
    ambTerm = mix(ambTerm, skyAmbAvg * 0.72, distFog);
    fireAccum *= (1.0 - distFog);

    float contact = 1.0;
    if (rSand < 0.85) {
      float clearance = mapWoodShadow(p);
      contact = mix(0.10, 1.0, smoothstep(0.0, 0.050, clearance));
      // Raking light from embers reaches the sand below the logs' shadows.
      vec3 toCoals = vec3(0.0, 0.048, -0.26) - p;
      float dist2 = dot(toCoals, toCoals);
      float spill = max(0.0, dot(n, normalize(toCoals))) / (0.024 + dist2 * 2.5);
      fireAccum += albedo * vec3(1.0, 0.18, 0.013) * spill * smoothFalloff(0.84, 0.31, rSand);
    }
    ambTerm *= contact;
    fireAccum *= contact * (0.41 + 0.08 * shMain);
    outBase = vec4(max(ambTerm, vec3(0.0)), tHit);
    // Negative alpha encodes wetness so live pass animates frothy shoreline surf cleanly!
    outFire = vec4(max(fireAccum, vec3(0.0)), -wetness);
    return;
  }

  // --- WOOD PLANKS, GNARLED BRANCHES, ASH/CHARCOAL BED & HEARTH COBBLES ---
  vec3 n = calcWoodNormal(p);
  float radialFromCore = length((p - vec3(0.0, 0.24, -0.01)) * vec3(1.0, 0.72, 1.0));

  if (hitMat == MAT_STONE) {
    float stoneNoise = fbm3DFast(p * 42.0);
    float fineSpeck = noise3D(p * 145.0);
    // Dark weathered coastal basalt/andesite stone tone (grounding hearth without white-pebble pop)
    vec3 stoneAlbedo = mix(
      vec3(0.016, 0.017, 0.020),
      vec3(0.044, 0.043, 0.044),
      stoneNoise * 0.65 + fineSpeck * 0.35
    );
    vec3 toCoreS = normalize(fireMainPos - p);
    float faceFireS = saturate(dot(n, toCoreS));
    float sootSide = smoothFalloff(0.46, 0.22, length(p.xz)) * smoothstep(0.05, 0.65, faceFireS);
    stoneAlbedo = mix(stoneAlbedo, vec3(0.008, 0.007, 0.008), sootSide * 0.78);

    float skyHemS = saturate(n.y * 0.5 + 0.5);
    vec3 stoneAmb = stoneAlbedo * skyAmbAvg * (0.28 + 0.62 * skyHemS);
    float dFireS = length(fireMainPos - p);
    float attenS = 1.0 / (0.18 + dFireS * dFireS * 2.2);
    float ndlS = max(dot(n, toCoreS), 0.0);
    vec3 stoneFire = stoneAlbedo * (fireMainCol * 0.30) * ndlS * attenS * 2.4;
    vec3 hStone = normalize(toCoreS + v);
    float stoneSpec = pow(max(dot(n, hStone), 0.0), 32.0) * (0.25 + 0.35 * fineSpeck);
    stoneFire += fireMainCol * stoneSpec * attenS * 0.08;

    outBase = vec4(max(stoneAmb, vec3(0.0)), tHit);
    outFire = vec4(max(stoneFire, vec3(0.0)), 0.0);
    return;
  }

  if (hitMat == MAT_CHARCOAL) {
    float crack = fbm3DFast(p * 26.0 + vec3(0.0, 0.0, 1.3));
    vec2 cellC = charCellPattern(p * 0.95);
    float fissure = smoothFalloff(0.14, 0.015, cellC.x) * smoothstep(0.32, 0.72, crack);
    float emberHeat = saturate(
      (smoothstep(0.44, 0.75, crack) * 0.64 + fissure * 0.72)
      * smoothFalloff(0.44, 0.14, length(p.xz))
    );
    // Chalky pale warm-grey wood ash crust on upper settled coals & outer perimeter
    float ashDust = smoothstep(0.36, 0.72, fbm3DFast(p * 19.0 + vec3(5.2, 1.1, 3.4))) * (0.45 + 0.55 * saturate(n.y));
    vec3 coalBase = mix(vec3(0.008, 0.007, 0.008), vec3(0.098, 0.09, 0.083), ashDust * (1.0 - emberHeat * 0.68) * 0.85);
    vec3 ashAmb = coalBase * skyAmbAvg * (0.35 + 0.65 * saturate(n.y));
    vec3 ashFire = coalBase * fireMainCol * 0.22 * max(dot(n, normalize(fireMainPos - p)), 0.0);
    outBase = vec4(max(ashAmb, vec3(0.0)), tHit);
    // Positive alpha encodes live wind-fanned coal & fissure heat!
    outFire = vec4(max(ashFire, vec3(0.0)), emberHeat);
    return;
  }

  // Sample in the closest log's bowed local frame. Branches outside
  // those surfaces use an isotropic bark pattern instead.
  vec3 q;
  float logDist = mapLogs(p, true, q);
  bool bark = logDist > 0.005;
  vec3 fibre = bark ? p * 58.0 : q * vec3(115.0, 7.5, 115.0);
  float grooves = fbm3DFast(fibre);
  float fine = noise3D(fibre * 2.45);
  float split = smoothFalloff(0.37, 0.19, grooves);
  float roughness = saturate(0.54 + 1.25 * (grooves - 0.5) + 0.42 * (fine - 0.5));
  vec3 driftwoodAlbedo = mix(vec3(0.019, 0.012, 0.009), vec3(0.22, 0.145, 0.084), roughness);
  driftwoodAlbedo *= (1.0 - split * 0.82) * (bark ? 0.58 : 1.0);

  vec3 toCore = normalize(fireMainPos - p);
  float facingFire = saturate(dot(n, toCore));
  float upperZone = smoothstep(0.28, 0.52, p.y) * smoothFalloff(0.38, 0.06, length(p.xz));
  float toastHeat = saturate(
    smoothFalloff(0.54, 0.20, radialFromCore) * (0.30 + 0.70 * facingFire) + upperZone * 0.75
  );
  float charMask = saturate(
    smoothFalloff(0.39, 0.12, radialFromCore) * (0.28 + 0.82 * facingFire) + upperZone * 0.96
  );

  float scorch = smoothFalloff(0.34, 0.115, length(p.xz)) * smoothstep(-0.06, 0.215, p.y);
  float coalScorch = smoothFalloff(0.33, 0.15, length(p.xz)) * smoothFalloff(0.15, 0.04, p.y);
  scorch = max(scorch, coalScorch * 0.84);
  float charPatch = fbm3DFast(p * 17.0 + vec3(0.7, 2.2, 4.2));
  charMask = saturate(max(charMask, scorch * 1.2 + (charPatch - 0.5) * 0.85));
  // Alligator-char cellular scale relief + powdery pale wood-ash crust near lower & burned zones
  vec2 charCell = (charMask > 0.12) ? charCellPattern(p) : vec2(1.0, 0.0);
  float charScaleFace = smoothstep(0.04, 0.22, charCell.x);
  float charFissure = smoothFalloff(0.095, 0.009, charCell.x);
  float ashCrust = charMask * smoothstep(0.36, 0.76, charPatch) * charScaleFace * (0.12 + 0.45 * fine);

  // 4-phase wood combustion palette: Driftwood -> Heat-toasted Umber -> Velvet Black Char -> Pale Ash Crust
  vec3 toastedWood = mix(driftwoodAlbedo, vec3(0.024, 0.014, 0.010), toastHeat * 0.78);
  vec3 charBase = mix(vec3(0.004, 0.0038, 0.0042), vec3(0.011, 0.010, 0.011), charScaleFace * 0.65);
  vec3 albedo = mix(toastedWood, charBase, charMask * 0.96);
  albedo = mix(albedo, vec3(0.21, 0.195, 0.185), ashCrust);

  // Static dusk ambient on outer driftwood faces + crisp wood-fiber sheen
  float skyFacing = saturate(n.y * 0.5 + 0.5);
  float rightSkyCatch = saturate(dot(n, normalize(vec3(0.48, 0.52, -0.70))));
  vec3 woodAmb = albedo * skyAmbAvg * (0.26 + 0.58 * skyFacing);
  woodAmb += albedo * skyAmbAvg * rightSkyCatch * 0.74 * (1.0 - charMask * 0.85);

  // Dynamic fire illumination + ground bounce + sculpted 3D flame-wrap rim (scales with live flicker!)
  vec3 woodFireColor = fireMainCol * 0.12;
  vec3 lFire = fireMainPos - p;
  float dFire = length(lFire);
  vec3 lDir = lFire / max(dFire, 0.001);
  float ndl = max(dot(n, lDir), 0.0);
  float fireAtten = 1.0 / (0.10 + dFire * dFire * 1.9);
  vec3 woodFire = albedo * woodFireColor * ndl * fireAtten * 4.4;

  // Subtle anisotropic glossy catch on charred scale crests & split wood fibers facing fire
  float ndv = max(dot(n, v), 0.0);
  vec3 hWood = normalize(lDir + v);
  float charGlint = pow(max(dot(n, hWood), 0.0), 36.0) * (charScaleFace * charMask * 0.16 + (1.0 - charMask) * 0.08);
  woodFire += fireMainCol * charGlint * fireAtten * 0.085;

  // Inner V-gap plank bevels & throat faces glow warm blazing amber from the recessed 3D heart
  float innerThroat = smoothFalloff(0.24, 0.06, length(p.xz)) * smoothFalloff(0.38, 0.02, p.y) * saturate(facingFire * 1.2 + 0.15);
  woodFire += mix(driftwoodAlbedo, vec3(0.18, 0.08, 0.03), 0.55) * vec3(1.0, 0.34, 0.04) * innerThroat * (1.4 * uFireGain);

  float groundBounce = saturate(-n.y * 0.65 + 0.40) * smoothFalloff(0.36, -0.03, p.y) * smoothFalloff(0.68, 0.14, length(p.xz));
  woodFire += driftwoodAlbedo * vec3(1.0, 0.36, 0.07) * groundBounce * 0.62;

  // Scattered light from the exposed coals grazes the outer split faces.
  vec3 emberDir = vec3(0.015, 0.055, -0.28) - p;
  float falloff = 1.0 / (0.024 + dot(emberDir, emberDir) * 4.0);
  float grazing = max(dot(n, normalize(emberDir)), 0.0);
  woodFire += vec3(1.0, 0.19, 0.026) * albedo * (0.075 + 0.52 * grazing) * falloff * uFireGain;

  // Crisp 3D cylindrical molten-gold Fresnel wrap around charred sticks immersed INSIDE the 3D fire!
  float fres = pow(1.0 - ndv, 3.8);
  float tightRim = pow(1.0 - ndv, 4.6);
  float stickInFire = smoothstep(0.28, 0.44, p.y) * smoothFalloff(0.80, 0.40, p.y) * smoothFalloff(0.24, 0.05, length(p.xz));
  float rimProximity = smoothFalloff(0.46, 0.12, radialFromCore) * smoothstep(0.12, 0.56, facingFire + upperZone * 0.55);
  woodFire += vec3(1.0, 0.38, 0.04) * fres * saturate(rimProximity) * (0.38 * uFireGain);
  woodFire += vec3(1.0, 0.56, 0.09) * tightRim * stickInFire * (0.65 * uFireGain);
  float undersideGlow = pow(saturate(-n.y), 1.7) * smoothstep(0.27, 0.46, p.y) * smoothFalloff(0.24, 0.05, length(p.xz));
  woodFire += vec3(1.0, 0.42, 0.05) * undersideGlow * (0.42 * uFireGain);

  // Inner alligator-char ember fissures (live wind-fanned glowing cracks!)
  float crackPattern = fbm3DFast(p * 34.0);
  float fineCrack = saturate(charFissure * 0.72 + smoothstep(0.62, 0.86, crackPattern) * 0.45);
  float rightBranchT = saturate((p.x - 0.12) / 0.24);
  vec3 rightBranchPt = mix(vec3(0.12, 0.32, -0.055), vec3(0.30, 0.17, -0.09), rightBranchT);
  float rightBranchBurn = smoothFalloff(0.065, 0.020, length(p - rightBranchPt))
    * smoothstep(0.15, 0.72, n.y)
    * smoothFalloff(0.27, 0.14, p.x);
  float innerFireExposure = smoothstep(0.42, 0.82, facingFire) * smoothFalloff(0.30, 0.08, radialFromCore);
  float upperStickEdge = stickInFire * fres * 0.72;
  float burnHeat = saturate(innerFireExposure + upperStickEdge + rightBranchBurn * 0.48);
  float exposedChar = scorch * smoothstep(0.39, 0.70, crackPattern) * (1.0 - ashCrust);
  float woodEmber = max(fineCrack * burnHeat, (charFissure + 0.25 * split) * exposedChar);
  woodEmber *= 0.28 + 0.52 * fine;
  float contact = smoothstep(0.0, 0.06, p.y - sandHeight(p.xz));
  woodAmb *= mix(0.22, 1.0, contact);
  woodFire *= mix(0.28, 1.0, contact);

  outBase = vec4(max(woodAmb, vec3(0.0)), tHit);
  outFire = vec4(max(woodFire, vec3(0.0)), woodEmber);
}
`;

/**
 * PASS 1 (ULTRA-FAST LIVE PER-FRAME SCENE SHADER):
 * Reads the cached static G-Buffer (gBase + gFire -> 0 solid raymarch & 0 shadow steps per frame!)
 * and computes ONLY live animated elements every frame:
 * - Spatialized flickering campfire illumination dancing across all sand footprints & planks
 * - Live pulsing charcoal bed & glowing ember cracks
 * - Live frothy shoreline surf swash & true 3D raymarched breaking twilight ocean waves (~13% of screen)
 * - Live twilight sky clouds, stars & subtle convective heat haze
 * - Live 3D depth-occluded Navier-Stokes volumetric fire (~8% of screen via tight AABB!)
 */
export const SCENE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
layout(location = 0) out vec4 fragColor;

uniform vec2 uResolution;
uniform float uTime;
uniform float uFrameIndex;
uniform vec2 uCameraOffset;
uniform float uFireFlicker;

uniform sampler2D uNoiseTex;
uniform sampler2D uBlueNoiseTex;
uniform sampler2D uGBaseTex;
uniform sampler2D uGFireTex;

${COMMON_GLSL}
${SKY_OCEAN_GLSL}
${FIRE_GLSL}
${CAMERA_SHARED_GLSL}

uniform float uAmbientBoost;
uniform float uWindGust;

void main() {
  vec2 fragCoord = vUv * uResolution;
  vec2 ndc = (fragCoord * 2.0 - uResolution) / uResolution.y;

  vec3 ro, camRight, camUp, camFwd;
  float focal;
  getCameraBasis(uCameraOffset, ro, camRight, camUp, camFwd, focal);
  vec3 rd = normalize(camRight * ndc.x + camUp * ndc.y + camFwd * focal);

  vec4 gBase = textureLod(uGBaseTex, vUv, 0.0);
  vec4 gFire = textureLod(uGFireTex, vUv, 0.0);
  float sceneDepth = gBase.a;

  // Spatiotemporal blue-noise jitter for silky-smooth volumetric fire
  vec2 bnUv = fract((fragCoord + vec2(37.0, 73.0) * mod(uFrameIndex, 64.0)) / 128.0);
  float jitter = fract(textureLod(uBlueNoiseTex, bnUv, 0.0).r + 0.61803398875 * mod(uFrameIndex, 64.0));

  float flk = uFireFlicker * (1.0 + uStoke * 0.35);
  vec3 fireMainPos = vec3(
    0.01 + sin(uTime * 6.3) * 0.022,
    0.36 + sin(uTime * 8.1 + 1.3) * 0.024 + uStoke * 0.04,
    -0.02 + cos(uTime * 5.7) * 0.018
  );
  vec3 fireMainCol = vec3(1.0, 0.30, 0.038) * (8.2 * flk * uFireGain);

  vec3 skyAmbLeft = vec3(0.095, 0.155, 0.34) * uSkyExposure * uAmbientBoost;
  vec3 skyAmbRight = mix(vec3(0.18, 0.24, 0.40), vec3(0.34, 0.27, 0.34), uSunsetStrength * 0.45) * uSkyExposure * uAmbientBoost;
  vec3 skyAmbAvg = 0.5 * (skyAmbLeft + skyAmbRight);

  vec3 color = vec3(0.0);

  if (sceneDepth < 50.0) {
    // --- SOLID SAND / WOOD / CHARCOAL PIXEL (0 raymarch steps, 0 shadow steps!) ---
    // Spatial wave modulation makes the flickering firelight visibly dance across sand ridges!
    float spatialWave = 1.0
      + 0.045 * sin(uTime * 7.4 + ndc.x * 5.2 - ndc.y * 3.8)
      + 0.030 * cos(uTime * 11.8 - ndc.x * 8.1 + ndc.y * 4.5);
    color = gBase.rgb + gFire.rgb * (flk * spatialWave);

    float meta = gFire.a;
    if (meta > 0.002) {
      // Live wind-fanned glowing charcoal bed & alligator-char ember fissures!
      float windWave = 0.82 + 0.36 * saturate(uWindGust) * (0.5 + 0.5 * sin(uTime * 3.1 - ndc.x * 11.0 + ndc.y * 5.0));
      float pulse = 0.74 + 0.26 * sin(uTime * 2.4 + ndc.x * 32.0 + ndc.y * 24.0);
      float heat = saturate(meta * (1.0 + uStoke * 0.55) * pulse * windWave);
      float tempK = mix(900.0, 2320.0, heat);
      color += blackbodyColor(tempK) * pow(heat, 1.40) * (6.4 + uStoke * 3.8);
    } else if (meta < -0.008) {
      // Live scalloped shoreline swash + mirror-wet draining water film reflecting sky & campfire!
      vec3 p = ro + rd * sceneDepth;
      float swashPhase = uTime * 0.78 + sin(p.x * 0.26) * 1.3;
      float swashRunup = sin(swashPhase);
      // Asymmetric memory envelope: slow draining film stays mirror-wet long after wave retreats!
      float drainFilm = saturate(0.55 + 0.45 * sin(swashPhase - 0.85));
      float shoreCurve = 5.36
        + sin(p.x * 0.30 + 0.5) * 0.34
        + sin(p.x * 0.78 - 1.1) * 0.16
        + (noise2D(vec2(p.x * 0.45, 1.3)) - 0.5) * 0.44
        + swashRunup * 0.24;

      // Mirror-wet swash film clearcoat (IOR 1.33 Fresnel) reflecting twilight sky + flickering firelight!
      float filmBand = smoothstep(shoreCurve - 1.35 - drainFilm * 0.45, shoreCurve - 0.05, p.z);
      float filmWetness = saturate(-meta * filmBand * (0.55 + 0.45 * drainFilm));
      if (filmWetness > 0.01) {
        vec2 rippleSlope = vec2(
          noise2D(p.xz * 7.5 + vec2(0.0, uTime * 0.35)) - 0.5,
          noise2D(p.xz * 11.0 + vec2(4.2, -uTime * 0.28)) - 0.5
        ) * 0.042;
        vec3 wetN = normalize(vec3(rippleSlope.x, 1.0, rippleSlope.y));
        vec3 reflDir = reflect(rd, wetN);
        reflDir.y = max(reflDir.y, 0.01);
        float wetFres = (0.025 + 0.975 * pow(1.0 - max(dot(wetN, -rd), 0.0), 4.6)) * filmWetness;
        vec3 wetSkyRefl = evaluateSky(normalize(reflDir), uTime);
        color = mix(color, wetSkyRefl * 0.72, wetFres * 0.56);

        // Anisotropic vertically-stretched live campfire reflection shimmering across wet beach sand
        vec3 toFireW = fireMainPos - p;
        float dFireW = length(toFireW);
        vec3 lFireW = toFireW / max(dFireW, 0.001);
        vec3 hFireW = normalize(lFireW - rd);
        vec3 wetAnisoN = normalize(vec3(wetN.x * 2.6, wetN.y, wetN.z * 0.42));
        float wetFireSpec = pow(max(dot(wetAnisoN, hFireW), 0.0), 42.0) * 0.65
          + pow(max(dot(wetAnisoN, hFireW), 0.0), 14.0) * 0.42;
        float wetFireAtten = 1.0 / (1.0 + dFireW * dFireW * 0.042);
        color += fireMainCol * wetFireSpec * wetFireAtten * filmWetness * 0.56;
      }

      float webFoam = foamWebNoise(vec2(p.x * 2.4, p.z * 2.8 + uTime * 0.25));
      float swashLace = fbm2D(vec2(p.x * 1.35, p.z * 1.9 + uTime * 0.24));
      float foamEdge = shoreCurve + (swashLace - 0.5) * 0.78;
      float lipFoam = exp(-pow((p.z - foamEdge) / 0.46, 2.0))
        * smoothstep(0.24, 0.78, swashLace * 0.60 + webFoam * 0.55);
      vec3 foamTint = mix(vec3(0.24, 0.34, 0.54), vec3(0.60, 0.66, 0.78), smoothstep(-2.4, 3.0, p.x)) * uSkyExposure;
      color = mix(color, foamTint, saturate(lipFoam * 0.90));

      // Smoothly feather wet shoreline contact into live 3D raymarched ocean waves!
      if (p.z > shoreCurve - 0.22 && rd.y < -0.0002) {
        float tOcean = 1e5;
        if (marchOcean3D(ro, rd, 5.45, sceneDepth + 0.35, uTime, tOcean)) {
          float oceanBlend = smoothstep(shoreCurve - 0.18, shoreCurve + 0.50, p.z);
          vec3 oceanEdgeCol = shadeOcean(ro, rd, tOcean, uTime, fireMainPos, fireMainCol);
          color = mix(color, oceanEdgeCol, oceanBlend);
        }
      }
    }
  } else {
    // --- LIVE SKY & 3D RAYMARCHED OCEAN PIXEL ---
    // Subtle smooth horizontal convective heat shimmer strictly above the flame
    vec3 bgRd = rd;
    float plumeDist = length(vec2(ndc.x - 0.01, (ndc.y - 0.16) * 0.62));
    float hazeZone = exp(-plumeDist * plumeDist * 26.0) * smoothstep(-0.04, 0.10, ndc.y);
    if (hazeZone > 0.005) {
      float hz1 = noise2D(vec2(ndc.x * 11.0, ndc.y * 8.5 - uTime * 3.8)) - 0.5;
      float hz2 = noise2D(vec2(ndc.x * 21.0 + 7.1, ndc.y * 15.0 - uTime * 5.6)) - 0.5;
      bgRd = normalize(rd + vec3((hz1 * 0.0038 + hz2 * 0.0016), hz1 * 0.00055, 0.0) * hazeZone * (1.0 + uStoke * 0.35));
    }

    float tOcean = 1e5;
    if (bgRd.y < -0.0002 && marchOcean3D(ro, bgRd, 5.10, 240.0, uTime, tOcean)) {
      sceneDepth = tOcean;
      color = shadeOcean(ro, bgRd, tOcean, uTime, fireMainPos, fireMainCol);
    } else {
      sceneDepth = 200.0;
      color = evaluateSky(bgRd, uTime);
    }
  }

  // Integrate live 3D Navier-Stokes volumetric fire & backlit wood smoke strictly inside tight AABB
  integrateVolumetricFire(
    ro,
    rd,
    sceneDepth,
    uTime,
    jitter,
    uStoke,
    flk,
    skyAmbAvg,
    uSunsetStrength,
    uSkyExposure,
    color
  );

  fragColor = vec4(max(color, vec3(0.0)), sceneDepth);
}
`;
