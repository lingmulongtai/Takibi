import { MAX_LOGS } from '../firewood.js';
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

// Only march within the individual oriented boxes. Update the opaque
// depth before the existing spark and flame passes for correct occlusion.
void renderFirewood(vec3 ro, vec3 rd, vec3 light, float flk, inout float depth, inout vec3 color) {
  // Skip the per-log ray tests for the sky and distant beach.
  vec3 closest = ro + rd * max(0.0, dot(vec3(0.0, 0.52, 0.0) - ro, rd));
  if (distance(closest, vec3(0.0, 0.52, 0.0)) > 1.35 && depth > 3.8) return;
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
    vec3 off = ro - center;
    vec3 perpendicular = off - rd * dot(off, rd);
    if (length(perpendicular) > halfLen + 1.5 * radius) continue;
    mat3 basis = logBasis(diff / len, poseI.x);
    vec3 origin = off * basis, dir = rd * basis;
    vec3 box = vec3(radius * 1.41, halfLen + radius * 0.94, radius * 1.41);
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

  vec3 p = ro + rd * depth;
  if (hit >= 0) {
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
    float diffuse = max(0.0, dot(normalize(toLight), n));
    float wrap = pow(1.0 - saturate(dot(n, -rd)), 3.0);
    // Match ambient lighting to the scene's sky exposure & ambient boost so cold
    // logs in night mode blend naturally into the beach instead of glowing like a spotlight.
    float skyLevel = uSkyExposure * uAmbientBoost;
    float skyHem = saturate(n.y * 0.5 + 0.5);
    vec3 skyCool = vec3(0.13, 0.20, 0.38) * skyLevel;
    vec3 skyWarm = mix(vec3(0.20, 0.26, 0.42), vec3(0.38, 0.29, 0.32), uSunsetStrength * 0.55) * skyLevel;
    vec3 ambient = mix(skyCool * 0.36, mix(skyCool, skyWarm, saturate(n.x * 0.5 + 0.5)), skyHem);
    float coldLift = (1.0 - uPower) * mix(0.044, 0.135, skyLevel);
    float coldRim = (1.0 - uPower) * pow(1.0 - saturate(dot(n, -rd)), 2.6) * mix(0.032, 0.055, skyLevel);
    vec3 coldTint = mix(vec3(0.54, 0.66, 0.90), vec3(0.94, 0.84, 0.76), uSunsetStrength);
    ambient += coldTint * (coldLift * (0.55 + 0.65 * skyHem) + coldRim);
    vec3 fire = vec3(1.0, 0.31, 0.046) * flk * uFireGain;
    color = wood * (ambient + fire * (0.15 + 2.15 * diffuse + wrap * 0.6) / (0.16 + 2.4 * dot(toLight, toLight)));
    if (charred > 0.001 && pose.w > 0.001) {
      float heat = pose.w * charred * exposure * (0.68 * cracks + 0.28 * split) * (0.21 + fine) * smoothstep(0.16, 0.68, noise3D(q * 22.0 + seed));
      color += vec3(1.0, 0.087, 0.002) * heat * heat * (6.0 + flk);
    }
  }

  // Contact darkening and broad penumbra from the moving pieces (smooth distance fade avoids hard 3.8m cutoff).
  if (depth > 4.2) return;
  float shadowFade = smoothFalloff(4.2, 3.2, depth);
  float shade = 1.0;
  vec3 shadowTarget = mix(vec3(0.0, 0.9, 0.0), light - p, smoothstep(0.0, 0.18, uPower));
  float targetLen2 = max(0.001, dot(shadowTarget, shadowTarget));
  for (int i = 0; i < uLogCount; i++) {
    if (i == hit) continue;
    vec3 a = uLogA[i].xyz, axis = uLogB[i].xyz - a;
    vec3 v = a + axis * saturate(dot(p - a, axis) / max(1e-6, dot(axis, axis))) - p;
    float r = uLogA[i].w;
    float t = saturate(dot(v, shadowTarget) / targetLen2);
    float gap = length(v - t * shadowTarget) - r;
    float penumbra = smoothFalloff(0.035 + 0.22 * t, -0.03, gap);
    shade = min(shade, 1.0 - penumbra * mix(0.86, 0.29, smoothstep(0.0, 0.42, t)));
  }
  color *= mix(1.0, mix(0.68 + 0.32 * shade, shade, uPower), shadowFade);
}
`;
