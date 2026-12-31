import { MAX_LOGS } from '../firewood.js';
import { COMMON_GLSL, CAMERA_SHARED_GLSL } from './common.js';
import { TIMBER_GLSL } from './wood.js';

export function bindFirewood(gl, program, firewood) {
  gl.uniform1i(program.uniform('uLogCount'), firewood?.logs.length ?? 0);
  if (!firewood?.logs.length) return;
  gl.uniform4fv(program.uniform('uLogA[0]'), firewood.endsA);
  gl.uniform4fv(program.uniform('uLogB[0]'), firewood.endsB);
  gl.uniform4fv(program.uniform('uLogPose[0]'), firewood.poses);
}

export const FIREWOOD_UNIFORMS = /* glsl */ `
uniform int uLogCount;
uniform vec4 uLogA[${MAX_LOGS}]; // endpoint and radius
uniform vec4 uLogB[${MAX_LOGS}]; // endpoint and burn fraction
uniform vec4 uLogPose[${MAX_LOGS}]; // roll, grain seed, material, ignition
`;

export const FIREWOOD_GLSL = /* glsl */ `
${TIMBER_GLSL}
${FIREWOOD_UNIFORMS}
uniform int uHoverLog;
uniform int uGrabLog;

mat3 logBasis(vec3 axis, float roll) {
  vec3 x = normalize(cross(axis, abs(axis.y) > 0.98 ? vec3(1,0,0) : vec3(0,1,0)));
  vec3 z = cross(x, axis);
  return mat3(x * cos(roll) + z * sin(roll), axis, z * cos(roll) - x * sin(roll));
}

float logSurface(vec3 q, float halfLen, float radius, vec4 pose) {
  float seed = pose.y;
  bool twig = pose.z < 0.5;
  bool roundLog = pose.z > 2.5;
  float along = clamp(q.y / halfLen, -1.0, 1.0);
  q.xz += vec2(sin(3.7 * along + seed), cos(2.9 * along + seed)) * radius * ((twig ? 0.30 : 0.13) * (1.0 - along * along));
  float ridge = noise3D(q * vec3(91.0, 13.0, 91.0) + seed) - 0.5;
  float flake = noise3D(q * vec3(146.0, 54.0, 146.0) + seed) - 0.5;
  float taper = 1.06 - (twig ? 0.19 : 0.056) * along + 0.044 * sin(along * 6.5 + seed);
  float side = length(q.xz) - radius * taper;
  if (!twig && !roundLog) {
    side = max(side, -q.z - radius * 0.85);
    side = max(side, dot(q.xz, vec2(0.92, -0.392)) - radius * 0.88);
  }
  side += (0.17 * ridge + 0.064 * flake) * radius;
  float cap = abs(q.y) - halfLen - radius * (0.68 + ridge * 0.46);
  return max(side, cap);
}

// Trace all dynamic logs and shade hit surface (isolated from background lighting registers).
int traceFirewood(
  vec3 ro,
  vec3 rd,
  vec3 light,
  float flk,
  inout float depth,
  out vec3 logAmb,
  out vec3 logFire,
  out vec3 logEmissive
) {
  logAmb = vec3(0.0);
  logFire = vec3(0.0);
  logEmissive = vec3(0.0);
  vec3 boundCenter = vec3(0.0, 0.35, -0.24);
  vec3 closest = ro + rd * max(0.0, dot(boundCenter - ro, rd));
  if (distance(closest, boundCenter) > 1.88) return -1;

  int hit = -1;
  vec3 q = vec3(0.0);
  mat3 frame = mat3(1.0);
  vec4 hitA = vec4(0.0);
  vec4 hitB = vec4(0.0);
  vec4 hitPose = vec4(0.0);
  int marchSteps = 52 + min(uLogCount, 0);
  for (int i = 0; i < uLogCount; i++) {
    vec4 logA = uLogA[i];
    vec4 logB = uLogB[i];
    vec4 poseI = uLogPose[i];
    vec3 a = logA.xyz, b = logB.xyz;
    vec3 center = (a + b) * 0.5;
    vec3 diff = b - a;
    float len = max(length(diff), 1e-5);
    float halfLen = len * 0.5;
    float radius = logA.w;
    bool isTwig = poseI.z < 0.5;
    float radPad = isTwig ? 1.78 : 1.54;
    vec3 off = ro - center;
    vec3 perpendicular = off - rd * dot(off, rd);
    if (length(perpendicular) > halfLen + radPad * radius) continue;
    mat3 basis = logBasis(diff / len, poseI.x);
    vec3 origin = off * basis, dir = rd * basis;
    vec3 box = vec3(radius * radPad, halfLen + radius * 0.96, radius * radPad);
    vec3 safeDir = mix(dir, vec3(1e-6), lessThan(abs(dir), vec3(1e-6)));
    vec3 inv = 1.0 / safeDir;
    vec3 left = -origin * inv - abs(box * inv);
    vec3 right = -origin * inv + abs(box * inv);
    float start = max(0.03, max(left.x, max(left.y, left.z)));
    float end = min(depth, min(right.x, min(right.y, right.z)));
    // End-on beams can occupy most of the depth interval. A short fixed
    // march clips away their far side and leaves isolated flecks above a stack.
    if (start >= end) continue;
    float stride = mix(0.83, 1.32, smoothstep(0.78, 0.99, abs(dir.y)));
    for (int j = 0; j < marchSteps; j++) {
      if (start >= end) break;
      vec3 local = origin + dir * start;
      float d = logSurface(local, halfLen, radius, poseI);
      if (d < 0.00055) {
        depth = start;
        hit = i;
        q = local;
        frame = basis;
        hitA = logA;
        hitB = logB;
        hitPose = poseI;
        break;
      }
      // Approach the cut face conservatively even for nearly axial rays.
      start += d * (abs(local.y) > halfLen ? 0.83 : stride);
    }
  }

  if (hit < 0) return -1;

  vec3 p = ro + rd * depth;
  vec4 pose = hitPose;
  float seed = pose.y;
  float radius = hitA.w;
  float halfLen = length(hitB.xyz - hitA.xyz) * 0.5;
  vec2 e = vec2(0.0011, -0.0011);
  vec3 localN = normalize(
    e.xyy * logSurface(q + e.xyy, halfLen, radius, pose) +
    e.yyx * logSurface(q + e.yyx, halfLen, radius, pose) +
    e.yxy * logSurface(q + e.yxy, halfLen, radius, pose) +
    e.xxx * logSurface(q + e.xxx, halfLen, radius, pose));
  vec3 n = frame * localN;
  float split, fine;
  bool roundFace = pose.z < 0.5 || pose.z > 2.5;
  float bark = (roundFace ? 1.0 : smoothstep(-0.45, 0.5, localN.z)) * (1.0 - abs(localN.y));
  vec3 wood = timber(q, seed, bark, split, fine);
  wood *= abs(pose.z - 1.0) < 0.5 ? vec3(1.46, 1.28, 1.06) : vec3(0.95, 0.94, 0.97);
  float exposure = smoothFalloff(0.54, 0.12, length(p.xz));
  float burn = hitB.w;
  float heatMask = burn * (0.22 + exposure * exposure);
  float charred = smoothstep(0.025, 0.46, heatMask * (0.50 + noise3D(q * 23.0 + seed)) + 0.035 * (fine - 0.5));
  float cracks = 0.0;
  if (charred > 0.001) {
    vec2 cell = charCellPattern(q + seed);
    cracks = smoothFalloff(0.12, 0.01, cell.x);
    float flakes = smoothstep(0.53, 0.85, fine) * smoothstep(0.16, 0.78, burn);
    vec3 ash = vec3(0.006 + 0.13 * flakes * (1.0 - cracks));
    wood = mix(wood, ash, charred);
  }
  vec3 toLight = light - p;
  vec3 lightDir = normalize(toLight);
  float ndl = dot(lightDir, n);
  float diffuse = max(0.0, ndl);
  // Keep camera-facing backlit surfaces deep in shadow while grazing edges catch vivid firelight.
  float viewRim = pow(1.0 - saturate(dot(n, -rd)), 3.0);
  float rimCatch = viewRim * smoothstep(-0.55, 0.35, ndl);
  float underBounce = saturate(-n.y * 0.72 + 0.28)
    * smoothFalloff(0.46, 0.05, p.y)
    * smoothFalloff(0.54, 0.14, length(p.xz));
  // Match ambient lighting to the scene's sky exposure & ambient boost so cold
  // logs in night mode blend naturally into the beach instead of glowing like a spotlight.
  float skyLevel = uSkyExposure * uAmbientBoost;
  float skyHem = saturate(n.y * 0.5 + 0.5);
  vec3 skyCool = vec3(0.13, 0.20, 0.38) * skyLevel;
  vec3 skyWarm = mix(vec3(0.20, 0.26, 0.42), vec3(0.38, 0.29, 0.32), uSunsetStrength * 0.55) * skyLevel;
  vec3 ambient = mix(skyCool * 0.36, mix(skyCool, skyWarm, saturate(n.x * 0.5 + 0.5)), skyHem);
  float coldLift = (1.0 - uPower) * mix(0.036, 0.115, skyLevel);
  float coldRim = (1.0 - uPower) * pow(1.0 - saturate(dot(n, -rd)), 2.6) * mix(0.028, 0.048, skyLevel);
  vec3 coldTint = mix(vec3(0.52, 0.65, 0.90), vec3(0.92, 0.82, 0.75), uSunsetStrength);
  ambient += coldTint * (coldLift * (0.55 + 0.65 * skyHem) + coldRim);
  vec3 fire = vec3(1.0, 0.31, 0.046) * flk * uFireGain;
  float fireAtten = 1.0 / (0.16 + 2.4 * dot(toLight, toLight));
  logAmb = wood * ambient;
  logFire = wood * fire * ((0.03 + 2.35 * diffuse + rimCatch * 0.92) * fireAtten
    + vec3(1.0, 0.58, 0.28) * underBounce * 0.55);
  if (charred > 0.001 && pose.w > 0.001) {
    float heat = pose.w * charred * exposure * (0.68 * cracks + 0.28 * split) * (0.21 + fine) * smoothstep(0.16, 0.68, noise3D(q * 22.0 + seed));
    logEmissive = vec3(1.0, 0.087, 0.002) * heat * heat * (6.0 + flk);
  }
  // Subtle diegetic tactile rim when hovering or holding a log in 3D space (no UI chrome)
  if (hit == uGrabLog || hit == uHoverLog) {
    float touchRim = pow(1.0 - saturate(dot(n, -rd)), 2.4);
    float liftGlow = (hit == uGrabLog) ? 0.30 : 0.17;
    vec3 rimTint = (hit == uGrabLog) ? vec3(0.95, 0.64, 0.34) : vec3(0.66, 0.52, 0.38);
    logEmissive += rimTint * (0.045 + touchRim * liftGlow);
  }
  return hit;
}

// Compute cast firelight shadow (x) and local contact AO (y) from moving logs.
vec2 firewoodShadowAO(vec3 p, vec3 light, int skipIdx) {
  float shade = 1.0;
  float contactAO = 1.0;
  vec3 shadowTarget = mix(vec3(0.0, 0.9, 0.0), light - p, smoothstep(0.0, 0.18, uPower));
  float targetLen2 = max(0.001, dot(shadowTarget, shadowTarget));
  for (int i = 0; i < uLogCount; i++) {
    if (i == skipIdx) continue;
    vec3 a = uLogA[i].xyz, axis = uLogB[i].xyz - a;
    vec3 v = a + axis * saturate(dot(p - a, axis) / max(1e-6, dot(axis, axis))) - p;
    float r = uLogA[i].w;
    float t = saturate(dot(v, shadowTarget) / targetLen2);
    float gap = length(v - t * shadowTarget) - r;
    float penumbra = smoothFalloff(0.035 + 0.22 * t, -0.03, gap);
    shade = min(shade, 1.0 - penumbra * mix(0.86, 0.29, smoothstep(0.0, 0.42, t)));
    float nearGap = length(v) - r;
    contactAO = min(contactAO, smoothstep(-0.015, 0.075, nearGap));
  }
  return vec2(shade, contactAO);
}
`;

/**
 * PASS 1.5 (DYNAMIC FIREWOOD + SHADOW COMPOSITE):
 * Separated from sky/ocean raymarching to halve shader register pressure and
 * drastically reduce cold D3D11/ANGLE shader compilation time.
 * Reads background sky/ocean/wet-shore from uBgTex and static hearth G-Buffer
 * (uGBaseTex / uGFireTex), traces up to 32 dynamic logs, and applies cast
 * shadows strictly to direct firelight while preserving sky ambient & embers.
 */
export const FIREWOOD_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform vec2 uResolution;
uniform float uTime;
uniform vec2 uCameraOffset;
uniform float uFireFlicker;
uniform float uStoke;
uniform float uWindGust;
uniform float uPower;
uniform float uSkyExposure;
uniform float uSunsetStrength;
uniform float uAmbientBoost;
uniform float uFireGain;
uniform float uHearthHover;

uniform sampler2D uNoiseTex;
uniform sampler2D uBgTex;
uniform sampler2D uGBaseTex;
uniform sampler2D uGFireTex;

${COMMON_GLSL}
${CAMERA_SHARED_GLSL}
${FIREWOOD_GLSL}

void main() {
  vec2 fragCoord = vUv * uResolution;
  vec2 ndc = (fragCoord * 2.0 - uResolution) / uResolution.y;

  vec3 ro, camRight, camUp, camFwd;
  float focal;
  getCameraBasis(uCameraOffset, ro, camRight, camUp, camFwd, focal);
  vec3 rd = normalize(camRight * ndc.x + camUp * ndc.y + camFwd * focal);

  vec4 gBase = textureLod(uGBaseTex, vUv, 0.0);
  vec4 gFire = textureLod(uGFireTex, vUv, 0.0);
  float flk = uPower * uFireFlicker * (1.0 + uStoke * 0.35);
  vec3 fireMainPos = vec3(
    0.01 + sin(uTime * 6.3) * 0.022,
    0.36 + sin(uTime * 8.1 + 1.3) * 0.024 + uStoke * 0.04,
    -0.02 + cos(uTime * 5.7) * 0.018
  );

  float sceneDepth;
  vec3 ambColor = vec3(0.0);
  vec3 fireDirect = vec3(0.0);
  vec3 emissive = vec3(0.0);

  if (gBase.a < 50.0 && gFire.a >= -0.008) {
    // Dry sand, hearth stones, and charcoal bed from static G-Buffer
    sceneDepth = gBase.a;
    float spatialWave = 1.0
      + 0.045 * sin(uTime * 7.4 + ndc.x * 5.2 - ndc.y * 3.8)
      + 0.030 * cos(uTime * 11.8 - ndc.x * 8.1 + ndc.y * 4.5);
    ambColor = gBase.rgb;
    fireDirect = gFire.rgb * (flk * spatialWave);

    float meta = gFire.a;
    if (meta > 0.002) {
      float windWave = 0.82 + 0.36 * saturate(uWindGust) * (0.5 + 0.5 * sin(uTime * 3.1 - ndc.x * 11.0 + ndc.y * 5.0));
      float pulse = 0.74 + 0.26 * sin(uTime * 2.4 + ndc.x * 32.0 + ndc.y * 24.0);
      float heat = saturate(uPower * meta * (1.0 + uStoke * 0.55) * pulse * windWave);
      float tempK = mix(900.0, 2320.0, heat);
      emissive = blackbodyColor(tempK) * pow(heat, 1.40) * (6.4 + uStoke * 3.8);
      if (uHearthHover > 0.01 && uPower < 0.05) {
        float sparkPulse = 0.65 + 0.35 * sin(uTime * 4.5 + ndc.x * 18.0);
        emissive += vec3(1.0, 0.24, 0.03) * meta * uHearthHover * sparkPulse * 1.15;
      }
    }
  } else {
    // Sky, 3D ocean, and wet shoreline swash from Pass 1
    vec4 bg = textureLod(uBgTex, vUv, 0.0);
    ambColor = bg.rgb;
    sceneDepth = bg.a;
  }

  if (uLogCount > 0) {
    vec3 logAmb, logFire, logEmissive;
    int hitLog = traceFirewood(ro, rd, fireMainPos, flk, sceneDepth, logAmb, logFire, logEmissive);
    if (hitLog >= 0) {
      ambColor = logAmb;
      fireDirect = logFire;
      emissive = logEmissive;
    }
    if (sceneDepth <= 4.2) {
      float shadowFade = smoothFalloff(4.2, 3.2, sceneDepth);
      vec2 shAo = firewoodShadowAO(ro + rd * sceneDepth, fireMainPos, hitLog);
      fireDirect *= mix(1.0, shAo.x, shadowFade);
      ambColor *= mix(1.0, mix(0.56 + 0.44 * shAo.y, 0.66 + 0.34 * shAo.y, uPower), shadowFade);
    }
  }

  vec3 color = ambColor + fireDirect + emissive;
  fragColor = vec4(max(color, vec3(0.0)), sceneDepth);
}
`;
