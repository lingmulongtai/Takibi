export const TIMBER_GLSL = /* glsl */ `
vec3 hash33Char(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}

// Domain-warped 3D cellular fissure pattern for irregular alligator-char (ワニ皮炭化) scales
vec2 charCellPattern(vec3 p) {
  vec3 warp = vec3(
    noise3D(p * 26.0),
    noise3D(p * 26.0 + vec3(17.3, 9.1, 4.7)),
    noise3D(p * 26.0 + vec3(31.7, 21.4, 13.9))
  ) - 0.5;
  vec3 wp = p + warp * 0.028;
  vec3 sp = vec3(wp.x * 62.0, wp.y * 34.0, wp.z * 62.0);
  vec3 n = floor(sp);
  vec3 f = fract(sp);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int k = -1; k <= 1; k++) {
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        if (abs(i) + abs(j) + abs(k) > 2) continue;
        vec3 g = vec3(float(i), float(j), float(k));
        vec3 rnd = hash33Char(n + g + vec3(1.7, 3.1, 5.9));
        vec3 r = g + 0.06 + 0.88 * rnd - f;
        float d = dot(r, r);
        if (d < d1) {
          d2 = d1;
          d1 = d;
        } else if (d < d2) {
          d2 = d;
        }
      }
    }
  }
  float edge = sqrt(d2) - sqrt(d1);
  return vec2(edge, sqrt(d1));
}

// The fibres curve around a knot in the local frame. A radial growth
// pattern exposes rings on the end grain and streaks along split faces.
vec3 timber(vec3 q, float seed, float bark, out float split, out float fine) {
  vec2 knot = vec2(0.014 * sin(seed * 12.0), 0.11 * cos(seed * 3.3));
  vec2 delta = (q.xy - knot) * vec2(1.0, 0.57);
  float distanceToKnot = length(delta);
  float weight = exp(-distanceToKnot * 63.0);
  q.x += delta.x * weight * 3.4;
  q.z += weight * 0.008;
  float warp = noise3D(q * vec3(33.0, 5.0, 33.0) + seed);
  q.xz += (warp - 0.5) * vec2(0.007, 0.004);
  vec3 fibre = q * vec3(135.0, 10.0, 135.0) + seed;
  float ridges = fbm3DFast(fibre);
  float rings = length(q.xz + vec2(0.019, 0.052)) * 940.0 + ridges * 2.8;
  float latewood = smoothstep(0.2, 0.96, sin(rings));
  fine = noise3D(fibre * vec3(2.7, 4.9, 2.7));
  float flake = fbm3DFast(q * vec3(76.0, 39.0, 76.0) + seed);
  float furrow = smoothFalloff(0.41, 0.24, 0.72 * ridges + 0.28 * flake);
  split = saturate(furrow + smoothFalloff(0.010, 0.004, distanceToKnot));
  float fibreTint = saturate(0.53 + 1.12 * (ridges - 0.5) + 0.5 * (fine - 0.5) - latewood * 0.24);
  vec3 heart = mix(vec3(0.048, 0.022, 0.009), vec3(0.35, 0.222, 0.112), fibreTint);
  vec3 crust = mix(vec3(0.018, 0.012, 0.010), vec3(0.175, 0.123, 0.088),
                   smoothstep(0.25, 0.76, flake * 0.68 + fibreTint * 0.32));
  return mix(heart, crust, bark) * (1.0 - 0.91 * split);
}
`;

export const WOOD_GLSL = /* glsl */ `
${TIMBER_GLSL}

// Asymmetric faceted coastal stones deeply nestled in the perimeter sand.
// Evaluates base rock SDF across the 4 separated cobbles first, then adds
// multi-scale fracture noise once on the nearest stone to keep shader compile fast.
float sdHearthStoneBase(vec3 p, vec3 center, vec3 radii, float yaw, float seed, out vec3 outQ) {
  vec3 q = p - center;
  q.xz = rot2(yaw) * q.xz;
  // Subtle tilt so stones sit organically half-buried in sand
  q.xy = rot2((seed - 3.0) * 0.08) * q.xy;
  outQ = q;
  // Slightly angular rocky bevel (L2.6 norm instead of smooth sphere)
  vec3 u = abs(q / radii);
  float rockNorm = pow(pow(u.x, 2.6) + pow(u.y, 2.4) + pow(u.z, 2.6), 1.0 / 2.6);
  return (rockNorm - 1.0) * min(radii.x, min(radii.y, radii.z));
}

float mapHearthStones(vec3 p) {
  vec3 q0, q1, q2, q3;
  float d = sdHearthStoneBase(p, vec3(-0.34, -0.032, -0.26), vec3(0.064, 0.026, 0.048), 0.58, 1.2, q0);
  vec3 bestQ = q0;
  float bestSeed = 1.2;

  float d1 = sdHearthStoneBase(p, vec3(0.28, -0.033, -0.24), vec3(0.058, 0.024, 0.042), -0.74, 2.7, q1);
  if (d1 < d) { d = d1; bestQ = q1; bestSeed = 2.7; }

  float d2 = sdHearthStoneBase(p, vec3(-0.43, -0.034, 0.08), vec3(0.048, 0.022, 0.038), 1.35, 4.1, q2);
  if (d2 < d) { d = d2; bestQ = q2; bestSeed = 4.1; }

  float d3 = sdHearthStoneBase(p, vec3(0.42, -0.035, 0.14), vec3(0.056, 0.023, 0.045), -0.32, 5.8, q3);
  if (d3 < d) { d = d3; bestQ = q3; bestSeed = 5.8; }

  if (d > 0.045) return d - 0.012;
  float macroRock = (fbm3DFast(bestQ * 24.0 + vec3(bestSeed * 9.3)) - 0.5) * 0.018;
  float microRock = (noise3D(bestQ * 72.0 + vec3(bestSeed * 17.1)) - 0.5) * 0.004;
  return d + macroRock + microRock;
}

const vec3 WOOD_BOUND_CENTER = vec3(0.0, 0.35, -0.02);
const float WOOD_BOUND_RADIUS = 1.08;

float woodBoundDist(vec3 p) {
  return length(p - WOOD_BOUND_CENTER) - WOOD_BOUND_RADIUS;
}

float sdHearthStoneFast(vec3 p, vec3 center, vec3 radii) {
  vec3 q = p - center;
  return (length(q / radii) - 1.0) * min(radii.x, min(radii.y, radii.z));
}

float mapHearthStonesShadow(vec3 p) {
  float d = sdHearthStoneFast(p, vec3(-0.34, -0.032, -0.26), vec3(0.064, 0.026, 0.048));
  d = min(d, sdHearthStoneFast(p, vec3(0.28, -0.033, -0.24), vec3(0.058, 0.024, 0.042)));
  d = min(d, sdHearthStoneFast(p, vec3(-0.43, -0.034, 0.08), vec3(0.048, 0.022, 0.038)));
  d = min(d, sdHearthStoneFast(p, vec3(0.42, -0.035, 0.14), vec3(0.056, 0.023, 0.045)));
  return d;
}

// Only the fixed coal bed and coastal stones belong in the static cache.
float mapWoodShadow(vec3 p) {
  vec3 coalCenter = p - vec3(0.0, 0.001, -0.038);
  float dCoalApprox = (length(coalCenter * vec3(0.95, 4.8, 0.95)) - 0.23) * 0.24;
  float d = dCoalApprox;
  if (p.y < 0.06) {
    d = min(d, mapHearthStonesShadow(p));
  }
  return d;
}

vec2 mapWood(vec3 p) {
  float bound = woodBoundDist(p);
  if (bound > 0.25) {
    return vec2(bound + 0.08, MAT_WOOD);
  }

  // Mounded charcoal and fallen embers.
  vec3 coalCenter = p - vec3(0.0, 0.001, -0.038);
  float coalR = length(coalCenter * vec3(0.95, 4.8, 0.95));
  float coalLumps = (fbm3DFast(p * 21.0 + vec3(2.1, 0.5, 4.7)) - 0.5) * 0.024;
  float dCoal = (coalR - 0.235) * 0.24 + coalLumps;

  // Small fallen glowing charcoal chunks nestled in the ash near the V-gap mouth
  float dFallen1 = length((p - vec3(-0.102, -0.010, -0.341)) * vec3(1.0, 1.45, 1.2)) - 0.024;
  float dFallen2 = length((p - vec3(0.078, -0.009, -0.304)) * vec3(1.2, 1.5, 1.0)) - 0.020;
  float dFallen3 = length((p - vec3(-0.14, -0.010, -0.322)) * vec3(1.1, 1.4, 1.1)) - 0.018;
  dCoal = min(dCoal, min(dFallen1, min(dFallen2, dFallen3)) + coalLumps * 0.35);

  // Coastal stones.
  float dStone = (p.y < 0.06) ? mapHearthStones(p) : 1e5;

  return dStone < dCoal ? vec2(dStone, MAT_STONE) : vec2(dCoal, MAT_CHARCOAL);
}
`;
