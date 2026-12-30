/**
 * Split logs, charred branches, ember bed and coastal stones.
 * The shadow pass shares the log layout but skips surface displacement.
 */

export const WOOD_GLSL = /* glsl */ `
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

struct LogPiece {
  vec3 base;
  vec3 tip;
  vec3 face;
  vec2 radius;
  float seed;
};

// Uneven lengths and cross sections leave sight lines into the coal bed.
const LogPiece LOGS[7] = LogPiece[7](
  LogPiece(vec3(-0.234,-0.052,-0.222), vec3(-0.061,0.373,-0.062), vec3(-0.46,0.08,-0.88), vec2(0.070,0.046), 1.1),
  LogPiece(vec3( 0.208,-0.048,-0.245), vec3( 0.045,0.282,-0.097), vec3( 0.61,0.08,-0.80), vec2(0.083,0.051), 2.4),
  LogPiece(vec3(-0.380,-0.053,-0.072), vec3(-0.122,0.231,-0.023), vec3(-0.78,0.10,-0.62), vec2(0.059,0.044), 3.7),
  LogPiece(vec3(-0.086,-0.050,-0.132), vec3( 0.070,0.365, 0.004), vec3( 0.10,0.00,-0.99), vec2(0.039,0.035), 4.5),
  LogPiece(vec3(-0.220,-0.060, 0.160), vec3(-0.050,0.320, 0.040), vec3(-0.52,0.10, 0.85), vec2(0.074,0.039), 5.2),
  LogPiece(vec3( 0.318,-0.060, 0.145), vec3( 0.109,0.267, 0.012), vec3( 0.56,0.10, 0.82), vec2(0.066,0.044), 6.8),
  LogPiece(vec3(-0.314,-0.009,-0.296), vec3( 0.116,0.078,-0.237), vec3(-0.05,0.30,-0.95), vec2(0.034,0.033), 8.1)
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

float mapLogs(vec3 p, bool detailed, out vec3 grainPos) {
  float nearest = 1e5;
  for (int i = 0; i < 7; i++) {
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
      side += (split - 0.5) * 0.006 + (flake - 0.5) * 0.009;
      cap += (split - 0.5) * 0.027 + q.x * sin(seed * 4.0) * 0.31;
      d = max(side, cap);
    }
    if (d < nearest) {
      nearest = d;
      grainPos = q + vec3(seed, 0.0, seed * 0.37);
    }
  }
  return nearest;
}

float sdGnarledBranch(vec3 p, vec3 a, vec3 b, float ra, float rb, float crookAmp, float seed) {
  vec3 pa = p - a;
  vec3 ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);

  vec3 bendOffset = vec3(
    sin(h * PI * 1.45 + seed * 3.1) * crookAmp,
    sin(h * PI * 2.1 + seed * 5.7) * crookAmp * 0.45,
    cos(h * PI * 1.3 + seed * 2.3) * crookAmp * 0.65
  ) * sin(h * PI);

  vec3 spine = a + ba * h + bendOffset;
  float r = mix(ra, rb, h);

  float bark = (noise3D(p * 24.0 + vec3(seed * 7.0)) - 0.5) * mix(0.0050, 0.0106, smoothstep(0.012, 0.036, r));
  return length(p - spine) - (r + bark);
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

float sdBranchSimple(vec3 p, vec3 a, vec3 b, float ra, float rb, float crookAmp, float seed) {
  vec3 pa = p - a;
  vec3 ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  vec3 bendOffset = vec3(
    sin(h * PI * 1.45 + seed * 3.1) * crookAmp,
    sin(h * PI * 2.1 + seed * 5.7) * crookAmp * 0.45,
    cos(h * PI * 1.3 + seed * 2.3) * crookAmp * 0.65
  ) * sin(h * PI);
  vec3 spine = a + ba * h + bendOffset;
  return length(p - spine) - mix(ra, rb, h);
}

// The larger pieces cast shadows. Ignore small twigs inside the light source.
float mapWoodShadow(vec3 p) {
  vec3 grainPos;
  float d = mapLogs(p, false, grainPos);
  d = min(d, sdBranchSimple(p, vec3(-0.522, -0.018, -0.185), vec3(-0.21, 0.150, -0.068), 0.027, 0.037, 0.025, 1.7));
  d = min(d, sdBranchSimple(p, vec3(0.105, 0.325, -0.055), vec3(0.506, -0.044, -0.105), 0.040, 0.024, 0.018, 2.9));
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

  vec3 grainPos;
  float dWood = mapLogs(p, true, grainPos);

  // Outlying driftwood branches.
  float dExtLeft = sdGnarledBranch(
    p,
    vec3(-0.522, -0.018, -0.185),
    vec3(-0.21, 0.150, -0.068),
    0.027,
    0.037,
    0.025,
    1.7
  );
  dWood = min(dWood, dExtLeft);

  float dExtRight = sdGnarledBranch(
    p,
    vec3(0.105, 0.325, -0.055),
    vec3(0.506, -0.044, -0.105),
    0.040,
    0.024,
    0.018,
    2.9
  );
  dWood = min(dWood, dExtRight);

  // Crossed, charred tips inside the flame.
  float dVertMain = sdGnarledBranch(
    p,
    vec3(-0.090, 0.28, -0.100),
    vec3(0.038, 0.514, -0.098),
    0.026,
    0.011,
    0.036,
    4.1
  );
  float dVertRight = sdGnarledBranch(
    p,
    vec3(0.016, 0.30, -0.016),
    vec3(0.145, 0.488, 0.064),
    0.022,
    0.010,
    0.022,
    5.6
  );
  float dCrossLow = sdGnarledBranch(
    p,
    vec3(-0.251, 0.142, -0.116),
    vec3(0.140, 0.348, -0.045),
    0.025,
    0.022,
    0.014,
    7.3
  );
  float dCrossMid = sdGnarledBranch(
    p,
    vec3(-0.096, 0.435, -0.061),
    vec3(0.195, 0.206, -0.062),
    0.019,
    0.023,
    0.016,
    8.9
  );
  float dBackSpire = sdGnarledBranch(
    p,
    vec3(-0.048, 0.31, 0.058),
    vec3(-0.148, 0.455, 0.072),
    0.020,
    0.010,
    0.020,
    9.4
  );

  dWood = min(dWood, dVertMain);
  dWood = min(dWood, dVertRight);
  dWood = min(dWood, dCrossLow);
  dWood = min(dWood, dCrossMid);
  dWood = min(dWood, dBackSpire);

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
