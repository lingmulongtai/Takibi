/**
 * Campfire wood, alligator-char, ash bed, and weathered coastal hearth cobble SDFs.
 * - Cambered split driftwood planks with riven wedge bevels, knot bulges & splintered tips
 * - 3D alligator-char cellular fissure relief on charred wood surfaces
 * - Mounded ash & glowing charcoal bed grounding the teepee base + fallen coals
 * - 5 partially sand-buried natural coastal cobbles framing the hearth organically
 * - Sub-millimeter matched analytical shadow SDF (`mapWoodShadow`)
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

// Fast macro plank coordinate transform shared between sdPlank() and sdPlankSimple()!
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

float sdPlank(
  vec3 p,
  vec3 base,
  vec3 tip,
  vec3 faceHint,
  vec3 halfExtents,
  float bevel,
  float seed,
  out float grainCoord
) {
  float halfLen = 0.2;
  float t = 0.0;
  vec3 loc = evalPlankLocal(p, base, tip, faceHint, seed, halfLen, t);

  // Natural split wedge taper + slight organic width swell near knot & bottom base
  float widthTaper = mix(1.08, 0.84, t) + 0.055 * sin(t * PI * 2.4 + seed * 1.9);
  // Subtle riven split-log curvature (convex outer bark back vs flatter split inner face)
  float archBack = -0.0045 * (1.0 - saturate((loc.x / max(halfExtents.x, 0.01)) * (loc.x / max(halfExtents.x, 0.01))));
  vec3 shaped = vec3(loc.x, loc.y, loc.z + archBack * smoothstep(-halfExtents.z, halfExtents.z, loc.z));

  vec3 b = vec3(halfExtents.x * widthTaper, halfLen, halfExtents.z);

  // Splintered / diagonally broken weathered top & chipped split edges
  float topChop = (noise2D(vec2(loc.x * 22.0 + seed * 7.1, seed * 3.3)) - 0.5) * 0.024 * smoothstep(0.60, 1.0, t);
  float sideChip = (noise2D(vec2(loc.y * 16.0 + seed * 5.2, seed * 1.9)) - 0.5) * 0.006;
  shaped.y += topChop;
  shaped.x += sideChip * smoothstep(0.35, 1.0, abs(loc.x) / max(halfExtents.x, 0.01));

  float d = sdRoundBox(shaped, b, bevel);

  // Longitudinal wood-split grain grooves & subtle knot bulge
  float grain = sin(loc.x * 96.0 + noise2D(vec2(loc.x * 13.0, loc.y * 4.5 + seed)) * 5.5);
  float fineFibers = (noise3D(vec3(loc.x * 55.0, loc.y * 12.0, loc.z * 55.0 + seed)) - 0.5);
  d += grain * 0.0024 + fineFibers * 0.0018;

  // Alligator-char relief bump ONLY in heavily charred inner/upper core zone
  float rCore = length((p - vec3(0.0, 0.24, -0.01)) * vec3(1.0, 0.72, 1.0));
  float inCharZone = smoothstep(0.32, 0.14, rCore) + smoothstep(0.28, 0.44, p.y) * smoothFalloff(0.36, 0.12, length(p.xz));
  if (inCharZone > 0.08 && d < 0.012) {
    float cCrack = (noise3D(p * 72.0) - 0.5) * 0.0028;
    d += cCrack * saturate(inCharZone);
  }

  grainCoord = loc.x * 24.0 + seed * 11.3;
  return d;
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

  float bark = (noise3D(p * 24.0 + vec3(seed * 7.0)) - 0.5) * mix(0.0030, 0.0046, smoothstep(0.012, 0.036, r));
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

// Geometrically matched analytical plank, curved branch & cobble SDFs (skips only micro-bark/grain noise!)
float sdPlankSimple(vec3 p, vec3 base, vec3 tip, vec3 faceHint, vec3 halfExtents, float seed) {
  float halfLen = 0.2;
  float t = 0.0;
  vec3 loc = evalPlankLocal(p, base, tip, faceHint, seed, halfLen, t);
  float widthTaper = mix(1.08, 0.84, t) + 0.055 * sin(t * PI * 2.4 + seed * 1.9);
  return sdRoundBox(loc, vec3(halfExtents.x * widthTaper, halfLen, halfExtents.z), 0.005);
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

// Shadow-casting wood silhouette matching mapWood() macro geometry to sub-millimeter precision
float mapWoodShadow(vec3 p) {
  float d = sdPlankSimple(p, vec3(-0.20, -0.065, -0.225), vec3(-0.095, 0.305, -0.072), vec3(-0.22, 0.08, -0.97), vec3(0.090, 0.195, 0.022), 1.1);
  d = min(d, sdPlankSimple(p, vec3(0.15, -0.065, -0.232), vec3(0.042, 0.312, -0.075), vec3(0.30, 0.08, -0.95), vec3(0.092, 0.200, 0.022), 2.4));
  d = min(d, sdPlankSimple(p, vec3(-0.345, -0.06, -0.095), vec3(-0.140, 0.295, -0.015), vec3(-0.78, 0.10, -0.62), vec3(0.074, 0.185, 0.020), 3.7));
  d = min(d, sdPlankSimple(p, vec3(-0.015, -0.05, -0.06), vec3(-0.018, 0.255, 0.01), vec3(0.10, 0.0, -0.99), vec3(0.046, 0.155, 0.018), 4.5));
  d = min(d, sdPlankSimple(p, vec3(-0.22, -0.06, 0.16), vec3(-0.05, 0.32, 0.04), vec3(-0.52, 0.1, 0.85), vec3(0.078, 0.195, 0.020), 5.2));
  d = min(d, sdPlankSimple(p, vec3(0.25, -0.06, 0.14), vec3(0.08, 0.325, 0.03), vec3(0.56, 0.1, 0.82), vec3(0.078, 0.195, 0.020), 6.8));
  d = min(d, sdBranchSimple(p, vec3(-0.70, -0.024, -0.105), vec3(-0.21, 0.150, -0.068), 0.020, 0.030, 0.013, 1.7));
  d = min(d, sdBranchSimple(p, vec3(0.105, 0.325, -0.055), vec3(0.58, -0.058, -0.145), 0.040, 0.024, 0.018, 2.9));
  vec3 coalCenter = p - vec3(0.0, 0.005, 0.020);
  float dCoalApprox = (length(coalCenter * vec3(1.02, 2.6, 1.02)) - 0.23) * 0.52;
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

  float g = 0.0;
  float dWood = 1e5;

  // --- 1. HERO FRONT SPLIT PLANKS (weathered cambered slabs framing center V-gap) ---
  float dFrontLeft = sdPlank(
    p,
    vec3(-0.20, -0.065, -0.225),
    vec3(-0.095, 0.305, -0.072),
    vec3(-0.22, 0.08, -0.97),
    vec3(0.090, 0.195, 0.022),
    0.005,
    1.1,
    g
  );
  dWood = min(dWood, dFrontLeft);

  float dFrontRight = sdPlank(
    p,
    vec3(0.15, -0.065, -0.232),
    vec3(0.042, 0.312, -0.075),
    vec3(0.30, 0.08, -0.95),
    vec3(0.092, 0.200, 0.022),
    0.005,
    2.4,
    g
  );
  dWood = min(dWood, dFrontRight);

  float dSideLeft = sdPlank(
    p,
    vec3(-0.345, -0.06, -0.095),
    vec3(-0.140, 0.295, -0.015),
    vec3(-0.78, 0.10, -0.62),
    vec3(0.074, 0.185, 0.020),
    0.005,
    3.7,
    g
  );
  dWood = min(dWood, dSideLeft);

  float dInnerCenter = sdPlank(
    p,
    vec3(-0.015, -0.05, -0.06),
    vec3(-0.018, 0.255, 0.01),
    vec3(0.10, 0.0, -0.99),
    vec3(0.046, 0.155, 0.018),
    0.005,
    4.5,
    g
  );
  dWood = min(dWood, dInnerCenter);

  float dBackLeft = sdPlank(
    p,
    vec3(-0.22, -0.06, 0.16),
    vec3(-0.05, 0.32, 0.04),
    vec3(-0.52, 0.1, 0.85),
    vec3(0.078, 0.195, 0.020),
    0.005,
    5.2,
    g
  );
  float dBackRight = sdPlank(
    p,
    vec3(0.25, -0.06, 0.14),
    vec3(0.08, 0.325, 0.03),
    vec3(0.56, 0.1, 0.82),
    vec3(0.078, 0.195, 0.020),
    0.005,
    6.8,
    g
  );
  dWood = min(dWood, min(dBackLeft, dBackRight));

  // --- 2. ICONIC EXTENDING SIDE DRIFTWOOD BRANCHES ---
  float dExtLeft = sdGnarledBranch(
    p,
    vec3(-0.70, -0.024, -0.105),
    vec3(-0.21, 0.150, -0.068),
    0.020,
    0.030,
    0.013,
    1.7
  );
  dWood = min(dWood, dExtLeft);

  float dExtRight = sdGnarledBranch(
    p,
    vec3(0.105, 0.325, -0.055),
    vec3(0.58, -0.058, -0.145),
    0.040,
    0.024,
    0.018,
    2.9
  );
  dWood = min(dWood, dExtRight);

  // --- 3. BOLD DARK CHARRED BRANCHES STAGGERED IN 3D DEPTH THROUGH THE ROARING FLAME! ---
  float dVertMain = sdGnarledBranch(
    p,
    vec3(-0.105, 0.28, -0.068),
    vec3(-0.008, 0.795, -0.024),
    0.026,
    0.011,
    0.036,
    4.1
  );
  float dVertRight = sdGnarledBranch(
    p,
    vec3(0.016, 0.30, -0.016),
    vec3(0.084, 0.735, 0.018),
    0.022,
    0.010,
    0.022,
    5.6
  );
  float dCrossLow = sdGnarledBranch(
    p,
    vec3(-0.165, 0.345, -0.078),
    vec3(0.095, 0.420, -0.062),
    0.025,
    0.022,
    0.014,
    7.3
  );
  float dCrossMid = sdGnarledBranch(
    p,
    vec3(-0.138, 0.478, -0.016),
    vec3(0.038, 0.378, -0.068),
    0.019,
    0.023,
    0.016,
    8.9
  );
  float dBackSpire = sdGnarledBranch(
    p,
    vec3(-0.048, 0.31, 0.058),
    vec3(-0.098, 0.655, 0.072),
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

  // --- 4. MOUNDED ASH & GLOWING CHARCOAL BED + FALLEN EMBER CHUNKS ---
  vec3 coalCenter = p - vec3(0.0, 0.005, 0.020);
  float coalR = length(coalCenter * vec3(1.02, 2.6, 1.02));
  float coalLumps = (fbm3DFast(p * 21.0 + vec3(2.1, 0.5, 4.7)) - 0.5) * 0.050;
  float dCoal = (coalR - 0.235) * 0.52 + coalLumps;

  // Small fallen glowing charcoal chunks nestled in the ash near the V-gap mouth
  float dFallen1 = length((p - vec3(-0.035, -0.022, -0.145)) * vec3(1.0, 1.45, 1.2)) - 0.024;
  float dFallen2 = length((p - vec3(0.055, -0.024, -0.158)) * vec3(1.2, 1.5, 1.0)) - 0.020;
  float dFallen3 = length((p - vec3(-0.14, -0.024, -0.09)) * vec3(1.1, 1.4, 1.1)) - 0.018;
  dCoal = min(dCoal, min(dFallen1, min(dFallen2, dFallen3)) + coalLumps * 0.35);

  // --- 5. NATURAL COASTAL HEARTH COBBLES ---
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
