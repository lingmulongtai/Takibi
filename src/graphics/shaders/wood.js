import { LOGS, BRANCHES } from '../hearth.js';

const vector = values => `vec${values.length}(${values.map(v => v.toFixed(4)).join(', ')})`;
const branchArgs = BRANCHES.map(({base, tip, radii, bend, seed}) =>
  [vector(base), vector(tip), ...radii, bend, seed].join(', '));

/**
 * Split logs, charred branches, ember bed and coastal stones.
 * The shadow pass shares the log layout but skips surface displacement.
 */

export const TIMBER_GLSL = /* glsl */ `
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
        vec3 rnd = vec3(
          hash13(n + g + vec3(1.7, 3.1, 5.9)),
          hash13(n + g + vec3(11.3, 7.7, 2.3)),
          hash13(n + g + vec3(23.1, 13.7, 17.9))
        );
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

struct LogPiece {
  vec3 base;
  vec3 tip;
  vec3 face;
  vec2 radius;
  float seed;
};

// Uneven lengths and cross sections leave sight lines into the coal bed.
const LogPiece LOGS[${LOGS.length}] = LogPiece[${LOGS.length}](
  ${LOGS.map(({base, tip, face, radius, seed}) =>
    `LogPiece(${vector(base)}, ${vector(tip)}, ${vector(face)}, ${vector(radius)}, ${seed})`).join(',\n  ')}
);

vec3 evalPlankLocal(
  vec3 p,
  vec3 base,
  vec3 tip,
  vec3 faceHint,
  float seed,
  out float halfLen,
  out float tAlong
) {
  vec3 up = normalize(tip - base);
  vec3 right = normalize(cross(faceHint, up));
  vec3 fwd = cross(up, right);
  vec3 center = 0.5 * (base + tip);
  halfLen = 0.5 * length(tip - base);

  vec3 q = p - center;
  vec3 loc = vec3(dot(q, right), dot(q, up), dot(q, fwd));
  tAlong = clamp((loc.y + halfLen) / max(2.0 * halfLen, 0.001), 0.0, 1.0);

  // Natural organic driftwood camber/bow & gentle lateral S-twist along plank length
  float arch = sin(tAlong * PI);
  loc.x -= sin(tAlong * PI * 1.35 + seed * 2.1) * 0.0085 * arch;
  loc.z -= cos(tAlong * PI * 1.1 + seed * 3.7) * 0.0065 * arch;
  return loc;
}

float mapLogs(vec3 p, bool detailed, out vec4 grainPos) {
  float nearest = 1e5;
  for (int i = 0; i < ${LOGS.length}; i++) {
    LogPiece logPiece = LOGS[i];
    float halfLen, t;
    float seed = logPiece.seed;
    vec3 q = evalPlankLocal(p, logPiece.base, logPiece.tip, logPiece.face, seed, halfLen, t);
    vec2 r = logPiece.radius * (1.08 - 0.23 * t + 0.085 * sin(8.0 * t + seed));
    // A split face on the inside, an irregular rounded bark side facing out.
    float crown = length(q.xz / r) - 1.0;
    float side = max(crown * min(r.x, r.y), -q.z - r.y * 0.62);
    float cap = abs(q.y) - halfLen;
    float d = max(side, cap);
    if (detailed && d < 0.045) {
      vec2 fibre = vec2(q.x + 0.47 * q.z, q.y);
      float split = noise2D(fibre * vec2(117.0, 5.5) + seed);
      float flake = noise3D(q * vec3(69.0, 12.0, 69.0) + seed);
      float bark = smoothstep(-0.01, 0.02, q.z);
      float scale = noise3D(q * vec3(113.0, 42.0, 113.0) + seed);
      side += (split - 0.5) * 0.006 + (flake - 0.5) * 0.010;
      side += bark * ((scale - 0.5) * 0.004 + smoothFalloff(0.40, 0.22, flake) * 0.004);
      cap += (split - 0.5) * 0.027 + q.x * sin(seed * 4.0) * 0.31;
      d = max(side, cap);
    }
    if (d < nearest) {
      nearest = d;
      grainPos = vec4(q, seed);
    }
  }
  return nearest;
}

// Measure bend in the plane perpendicular to the branch. An axial
// displacement can exceed the tapered radius and leave a visible gap.
float sdBranchSimple(vec3 p, vec3 a, vec3 b, float ra, float rb, float crookAmp, float seed) {
  vec3 ba = b - a;
  float invLen2 = 1.0 / dot(ba, ba);
  float h = clamp(dot(p - a, ba) * invLen2, 0.0, 1.0);
  vec3 bend = vec3(
    sin(h * PI * 1.45 + seed * 3.1),
    sin(h * PI * 2.1 + seed * 5.7) * 0.45,
    cos(h * PI * 1.3 + seed * 2.3) * 0.65
  ) * (crookAmp * sin(h * PI));
  bend -= ba * (dot(bend, ba) * invLen2);
  return length(p - (a + ba * h + bend)) - mix(ra, rb, h);
}

float sdGnarledBranch(vec3 p, vec3 a, vec3 b, float ra, float rb, float crookAmp, float seed) {
  float r = 0.5 * (ra + rb);
  float bark = (noise3D(p * 24.0 + vec3(seed * 7.0)) - 0.5) * mix(0.0050, 0.0106, smoothstep(0.012, 0.036, r));
  return sdBranchSimple(p, a, b, ra, rb, crookAmp, seed) - bark;
}

// Align bark grooves with the closest curved branch, even on the
// low, almost horizontal pieces lying on the sand.
vec4 branchGrain(vec3 p) {
  float best = 1e5;
  vec4 grain = vec4(0.0);
  ${BRANCHES.map(({base, tip, seed}, i) => `{
    float dist = abs(sdGnarledBranch(p, ${branchArgs[i]}));
    if (dist < best) {
      best = dist;
      float halfLen, t;
      vec3 local = evalPlankLocal(p, ${vector(base)}, ${vector(tip)}, vec3(0,0,1), ${seed}, halfLen, t);
      grain = vec4(local, ${seed});
    }
  }`).join('\n  ')}
  return grain;
}

// Asymmetric faceted coastal stones deeply nestled in the perimeter sand
float sdHearthStone(vec3 p, vec3 center, vec3 radii, float yaw, float seed) {
  vec3 q = p - center;
  q.xz = rot2(yaw) * q.xz;
  // Subtle tilt so stones sit organically half-buried in sand
  q.xy = rot2((seed - 3.0) * 0.08) * q.xy;
  // Slightly angular rocky bevel (L2.6 norm instead of smooth sphere) + 2-scale rock fracture bump
  vec3 u = abs(q / radii);
  float rockNorm = pow(pow(u.x, 2.6) + pow(u.y, 2.4) + pow(u.z, 2.6), 1.0 / 2.6);
  float d = (rockNorm - 1.0) * min(radii.x, min(radii.y, radii.z));
  float macroRock = (fbm3DFast(q * 24.0 + vec3(seed * 9.3)) - 0.5) * 0.018;
  float microRock = (noise3D(q * 72.0 + vec3(seed * 17.1)) - 0.5) * 0.004;
  return d + macroRock + microRock;
}

float mapHearthStones(vec3 p) {
  float d = 1e5;
  d = min(d, sdHearthStone(p, vec3(-0.34, -0.032, -0.26), vec3(0.064, 0.026, 0.048), 0.58, 1.2));
  d = min(d, sdHearthStone(p, vec3(0.28, -0.033, -0.24), vec3(0.058, 0.024, 0.042), -0.74, 2.7));
  d = min(d, sdHearthStone(p, vec3(-0.43, -0.034, 0.08), vec3(0.048, 0.022, 0.038), 1.35, 4.1));
  d = min(d, sdHearthStone(p, vec3(0.42, -0.035, 0.14), vec3(0.056, 0.023, 0.045), -0.32, 5.8));
  return d;
}

const vec3 WOOD_BOUND_CENTER = vec3(0.0, 0.35, -0.02);
const float WOOD_BOUND_RADIUS = 1.08;

float woodBoundDist(vec3 p) {
  return length(p - WOOD_BOUND_CENTER) - WOOD_BOUND_RADIUS;
}

// The larger pieces cast shadows. Ignore small twigs inside the light source.
float mapWoodShadow(vec3 p) {
  vec4 grainPos;
  float d = mapLogs(p, false, grainPos);
  ${branchArgs.slice(0, 2).map(args => `d = min(d, sdBranchSimple(p, ${args}));`).join('\n  ')}
  vec3 coalCenter = p - vec3(0.0, 0.001, -0.038);
  float dCoalApprox = (length(coalCenter * vec3(0.95, 2.8, 0.95)) - 0.23) * 0.52;
  d = min(d, dCoalApprox);
  if (p.y < 0.06) {
    d = min(d, mapHearthStones(p));
  }
  return d;
}

vec2 mapWood(vec3 p) {
  float bound = woodBoundDist(p);
  if (bound > 0.25) {
    return vec2(bound + 0.08, MAT_WOOD);
  }

  vec4 grainPos;
  float dWood = mapLogs(p, true, grainPos);

  ${branchArgs.map(args => `dWood = min(dWood, sdGnarledBranch(p, ${args}));`).join('\n  ')}

  // Mounded charcoal and fallen embers.
  vec3 coalCenter = p - vec3(0.0, 0.001, -0.038);
  float coalR = length(coalCenter * vec3(0.95, 2.8, 0.95));
  float coalLumps = (fbm3DFast(p * 21.0 + vec3(2.1, 0.5, 4.7)) - 0.5) * 0.042;
  float dCoal = (coalR - 0.235) * 0.52 + coalLumps;

  // Small fallen glowing charcoal chunks nestled in the ash near the V-gap mouth
  float dFallen1 = length((p - vec3(-0.102, -0.010, -0.341)) * vec3(1.0, 1.45, 1.2)) - 0.024;
  float dFallen2 = length((p - vec3(0.078, -0.009, -0.304)) * vec3(1.2, 1.5, 1.0)) - 0.020;
  float dFallen3 = length((p - vec3(-0.14, -0.010, -0.322)) * vec3(1.1, 1.4, 1.1)) - 0.018;
  dCoal = min(dCoal, min(dFallen1, min(dFallen2, dFallen3)) + coalLumps * 0.35);

  // Coastal stones.
  float dStone = (p.y < 0.06) ? mapHearthStones(p) : 1e5;

  if (dStone < dWood && dStone < dCoal) {
    return vec2(dStone, MAT_STONE);
  }
  if (dCoal < dWood) {
    return vec2(dCoal, MAT_CHARCOAL);
  }
  return vec2(dWood, MAT_WOOD);
}
`;
