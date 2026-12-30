/**
 * Sculpted coastal beach sand heightfield, bicubic B-spline surface evaluation,
 * micro-grain / quartz glint / shell detail, wet shoreline transition, and
 * Oren-Nayar + asperity dust grazing BRDF.
 */

export const SAND_GLSL = /* glsl */ `
uniform sampler2D uSandMap;
uniform float uAmbientBoost;

const vec2 SAND_MIN = vec2(-5.5, -3.5);
const vec2 SAND_MAX = vec2(5.5, 7.5);
const vec2 SAND_INV_SPAN = 1.0 / (SAND_MAX - SAND_MIN);
const float SAND_TEX_SIZE = 1024.0;
const float SAND_TEXEL = 1.0 / SAND_TEX_SIZE;

const float SEA_LEVEL = -0.24;
const float SAND_MAX_HEIGHT = 0.22;

// 4-tap hardware-bilinear-accelerated Bicubic B-Spline filter on 1024x1024 RGBA16F uSandMap:
// Completely eliminates piecewise linear texel faceting inside close foreground footprints!
vec4 sampleSandBicubic(vec2 uv) {
  vec2 tc = uv * SAND_TEX_SIZE - 0.5;
  vec2 i = floor(tc);
  vec2 f = tc - i;

  vec2 f2 = f * f;
  vec2 f3 = f2 * f;

  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0;

  vec2 g0 = w0 + w1;
  vec2 g1 = w2 + w3;
  vec2 h0 = (i - 0.5 + w1 / max(g0, vec2(1e-5))) * SAND_TEXEL;
  vec2 h1 = (i + 1.5 + w3 / max(g1, vec2(1e-5))) * SAND_TEXEL;

  h0 = clamp(h0, vec2(0.001), vec2(0.999));
  h1 = clamp(h1, vec2(0.001), vec2(0.999));

  vec4 t00 = textureLod(uSandMap, vec2(h0.x, h0.y), 0.0);
  vec4 t10 = textureLod(uSandMap, vec2(h1.x, h0.y), 0.0);
  vec4 t01 = textureLod(uSandMap, vec2(h0.x, h1.y), 0.0);
  vec4 t11 = textureLod(uSandMap, vec2(h1.x, h1.y), 0.0);

  return mix(mix(t00, t10, g1.x), mix(t01, t11, g1.x), g1.y);
}

// High-precision sculpted beach field for shading & normals (bicubic near camera, bilinear far).
vec4 sampleSandField(vec2 xz, float distToCam) {
  vec2 uv = (xz - SAND_MIN) * SAND_INV_SPAN;
  vec2 clampedUv = clamp(uv, vec2(0.002), vec2(0.998));
  vec4 tex = (distToCam < 8.5) ? sampleSandBicubic(clampedUv) : textureLod(uSandMap, clampedUv, 0.0);

  if (uv.x > 0.02 && uv.x < 0.98 && uv.y > 0.02 && uv.y < 0.98) {
    return tex;
  }

  vec2 edgeDist = max(vec2(0.0), max(SAND_MIN - xz, xz - SAND_MAX));
  float outFactor = saturate(length(edgeDist) * 0.65);
  float baseSlope = -0.028 * max(0.0, xz.y + 1.0);
  float shoreT = smoothstep(4.2, 6.5, xz.y);
  float fallbackH = mix(baseSlope, SEA_LEVEL - 0.14, shoreT);

  return vec4(
    mix(tex.r, fallbackH, outFactor),
    mix(tex.gb, vec2(0.0, mix(-0.028, -0.065, shoreT)), outFactor),
    mix(tex.a, 0.80, outFactor)
  );
}

float sandHeight(vec2 xz) {
  vec2 uv = (xz - SAND_MIN) * SAND_INV_SPAN;
  float h = textureLod(uSandMap, clamp(uv, vec2(0.002), vec2(0.998)), 0.0).r;
  if (uv.x > 0.02 && uv.x < 0.98 && uv.y > 0.02 && uv.y < 0.98) {
    return h;
  }
  vec2 edgeDist = max(vec2(0.0), max(SAND_MIN - xz, xz - SAND_MAX));
  float outFactor = saturate(length(edgeDist) * 0.65);
  float baseSlope = -0.028 * max(0.0, xz.y + 1.0);
  float shoreT = smoothstep(4.2, 6.5, xz.y);
  return mix(h, mix(baseSlope, SEA_LEVEL - 0.14, shoreT), outFactor);
}

float sandHeightExact(vec2 xz) {
  vec2 uv = (xz - SAND_MIN) * SAND_INV_SPAN;
  if (uv.x > 0.02 && uv.x < 0.98 && uv.y > 0.02 && uv.y < 0.98) {
    return sampleSandBicubic(clamp(uv, vec2(0.002), vec2(0.998))).r;
  }
  return sandHeight(xz);
}

// High-resolution sand normal combining bicubic float16 footprint gradients + chunky clods + quartz micro-facets
vec3 computeSandNormal(vec2 xz, float distToCam, out float ao, out float grainSparkle) {
  vec4 field = sampleSandField(xz, distToCam);
  ao = field.a;

  float mesoFade = smoothFalloff(9.5, 1.0, distToCam);
  float microFade = smoothFalloff(5.6, 0.4, distToCam);

  // Medium disturbed sand ripples & natural irregular sand clods
  float epsM = 0.026;
  float hmX = fbm2D((xz + vec2(epsM, 0.0)) * 5.0) - fbm2D((xz - vec2(epsM, 0.0)) * 5.0);
  float hmZ = fbm2D((xz + vec2(0.0, epsM)) * 5.0) - fbm2D((xz - vec2(0.0, epsM)) * 5.0);

  // Fine granular sand texture
  float epsF = 0.007;
  float hfX = noise2D((xz + vec2(epsF, 0.0)) * 32.0) - noise2D((xz - vec2(epsF, 0.0)) * 32.0);
  float hfZ = noise2D((xz + vec2(0.0, epsF)) * 32.0) - noise2D((xz - vec2(0.0, epsF)) * 32.0);

  // Crisp discrete quartz sand grains & angled micro-facets (sparkle under firelight)
  vec2 grainCell = floor(rot2(0.63) * xz * 392.0);
  vec2 grainRnd = hash22(grainCell) - 0.5;
  float nGritX = (noise2D((xz + vec2(0.0025, 0.0)) * 148.0) - 0.5) + grainRnd.x * 0.22;
  float nGritZ = (noise2D((xz + vec2(0.0, 0.0025)) * 148.0) - 0.5) + grainRnd.y * 0.22;

  // Dampen micro-roughness smoothly on wet wave-smoothed shoreline sand
  float dryMask = smoothFalloff(5.4, 3.8, xz.y);

  vec2 grad = field.gb * 1.15;
  grad += vec2(hmX, hmZ) * 0.31 * mesoFade * dryMask;
  grad += vec2(hfX, hfZ) * 0.26 * mesoFade * dryMask;
  grad += vec2(nGritX, nGritZ) * 0.53 * microFade * dryMask;

  // Rare tiny crystalline quartz facets tilted toward camera/fire
  float crystalMask = step(0.90, hash12(grainCell + 41.3));
  float nSpark = noise2D(xz * 96.0 + vec2(11.3, 7.9)) * 0.4 + noise2D(xz * 195.0 + vec2(3.7, 23.1)) * 0.6;
  grainSparkle = saturate(smoothstep(0.68, 0.96, nSpark) * 0.72 + crystalMask * 0.55) * microFade;

  return normalize(vec3(-grad.x, 1.0, -grad.y));
}

// Oren-Nayar rough diffuse BRDF for granular beach sand
float orenNayarDiffuse(vec3 n, vec3 l, vec3 v, float roughness) {
  float ndl = max(dot(n, l), 0.0);
  if (ndl <= 0.0) return 0.0;
  float ndv = max(dot(n, v), 0.001);
  float r2 = roughness * roughness;
  float A = 1.0 - 0.5 * (r2 / (r2 + 0.33));
  float B = 0.45 * (r2 / (r2 + 0.09));

  vec3 lPerp = l - n * ndl;
  vec3 vPerp = v - n * ndv;
  float lLen = length(lPerp);
  float vLen = length(vPerp);
  float cosPhi = (lLen > 1e-4 && vLen > 1e-4) ? max(0.0, dot(lPerp, vPerp) / (lLen * vLen)) : 0.0;

  float sinAlpha = sqrt(1.0 - min(ndl, ndv) * min(ndl, ndv));
  float tanBeta = sqrt(1.0 - max(ndl, ndv) * max(ndl, ndv)) / max(max(ndl, ndv), 0.001);
  return ndl * (A + B * cosPhi * sinAlpha * tanBeta);
}

// Small stones caught in the furrows. Shape, normal, recessed rim and
// shadow all use the same local ellipse, locked to the beach as the eye moves.
void beachGravel(vec2 xz, float dist, inout vec3 albedo, inout vec3 normal, inout float ao) {
  if (dist > 4.8) return;
  vec2 uv = rot2(0.55) * xz * 13.5;
  vec2 cell = floor(uv);
  vec2 seed = hash22(cell);
  float drift = noise2D(xz * 3.9);
  float coverage = smoothstep(0.36, 0.81, drift) * 0.40 + 0.045;
  if (seed.x > coverage) return;
  vec2 offset = fract(uv) - (0.29 + 0.42 * hash22(cell + 19.2));
  mat2 spin = rot2(seed.y * TAU);
  vec2 size = vec2(0.065 + 0.14 * hash12(cell + 0.3), 0.05 + 0.13 * hash12(cell + 4.3));
  vec2 q = spin * offset / size;
  float r = length(q) + (noise2D(xz * 240.0) - 0.5) * 0.26;
  float fade = smoothFalloff(4.8, 2.0, dist);
  vec2 fall = spin * (rot2(0.55) * normalize(xz + vec2(1e-5)));
  float shadow = smoothFalloff(1.55, 0.50, length(q - fall * 0.72));
  float cover = smoothFalloff(1.10, 0.75, r) * fade;
  vec2 slope = transpose(spin * rot2(0.55)) * q;
  vec3 chip = normalize(vec3(slope.x, 0.68, slope.y));
  normal = normalize(mix(normal, chip, cover * 0.88));
  vec3 rock = mix(vec3(0.036, 0.034, 0.034), vec3(0.18, 0.145, 0.112), seed.y);
  if (seed.y > 0.87) rock = vec3(0.46, 0.41, 0.34);
  float rim = smoothFalloff(1.36, 0.86, r);
  float shade = (1.0 - cover) * fade * max(0.38 * shadow, 0.28 * rim);
  albedo = mix(albedo * (1.0 - shade), rock, cover);
  ao *= 1.0 - shade * 0.72;
}

// Authentic quartz sand albedo with tiny shell flecks, pebbles, dark wrack line, and wet shore
void evaluateSandAlbedo(vec2 xz, float distToCam, float wetness, out vec3 albedo, out float specMask) {
  float macroVar = fbm2D(xz * 0.85 + vec2(4.2, 1.9));
  float mesoVar = noise2D(xz * 7.5);
  float grainVar = noise2D(xz * 48.0);

  // Neutral-warm coastal quartz sand (reads deep twilight slate-blue in shadow & rich amber under fire)
  vec3 drySand = mix(
    vec3(0.165, 0.162, 0.172),
    vec3(0.258, 0.244, 0.232),
    macroVar * 0.55 + mesoVar * 0.30 + grainVar * 0.15
  );

  // Dark soot, carbon dust & ash halo around the campfire hearth
  float fireDist = length(xz);
  float sootMask = exp(-fireDist * fireDist * 4.4);
  float ashOffset = (fireDist - 0.32 + (mesoVar - 0.5) * 0.18) / 0.12;
  float ashRing = exp(-ashOffset * ashOffset);
  float charcoal = smoothstep(0.46, 0.68, grainVar + (mesoVar - 0.5) * 0.45);
  drySand = mix(drySand, vec3(0.016, 0.014, 0.015), sootMask * 0.90);
  drySand = mix(drySand, vec3(0.21, 0.20, 0.19), ashRing * (0.09 + 0.31 * grainVar));
  drySand *= 1.0 - ashRing * charcoal * 0.78;

  // Tiny natural broken shell fragments & dark mineral grains
  float microVis = smoothFalloff(4.5, 0.6, distToCam);
  vec2 cellA = floor(xz * 76.0);
  vec2 fuvA = fract(xz * 76.0);
  vec2 rndA = hash22(cellA);
  float dShell = length((fuvA - (0.2 + 0.6 * rndA)) * vec2(1.0, 1.45));
  float shellDot = smoothFalloff(0.16, 0.03, dShell) * step(0.935, hash12(cellA + 17.3));

  vec2 cellB = floor(xz * 56.0 + vec2(9.2, 4.7));
  vec2 fuvB = fract(xz * 56.0 + vec2(9.2, 4.7));
  vec2 rndB = hash22(cellB);
  float dPebble = length((fuvB - (0.2 + 0.6 * rndB)) * vec2(1.25, 1.0));
  float pebbleDot = smoothFalloff(0.18, 0.04, dPebble) * step(0.88, hash12(cellB + 91.7));

  // Larger subtle scattered beach pebbles & shell bits near high-tide wrack zone
  vec2 wrackCell = floor(xz * 18.0 + vec2(3.1, 7.4));
  vec2 wrackFuv = fract(xz * 18.0 + vec2(3.1, 7.4));
  vec2 wrackRnd = hash22(wrackCell);
  float dWrackStone = length((wrackFuv - (0.25 + 0.5 * wrackRnd)) * vec2(1.3, 1.0));
  float wrackBand = smoothstep(2.9, 4.1, xz.y) * smoothFalloff(5.3, 4.5, xz.y);
  float wrackStone = smoothFalloff(0.18, 0.06, dWrackStone) * step(0.84, hash12(wrackCell + 5.1)) * wrackBand;

  // Organic scalloped dark coastal damp sand & wrack zone (breaks up straight-band edge!)
  float shoreWave = sin(xz.x * 0.30 + 0.5) * 0.34
    + sin(xz.x * 0.78 - 1.1) * 0.18
    + (noise2D(vec2(xz.x * 0.55, 1.3)) - 0.5) * 0.46;
  float highTideDark = smoothstep(3.15 + shoreWave, 4.95 + shoreWave, xz.y);
  float wrackNoise = smoothstep(0.28, 0.78, fbm2D(xz * 3.6 + vec2(9.1, 2.4)));
  drySand = mix(drySand, vec3(0.022, 0.028, 0.044), highTideDark * (0.54 + 0.38 * wrackNoise));

  drySand = mix(drySand, vec3(0.56, 0.55, 0.53), shellDot * 0.52 * microVis);
  drySand = mix(drySand, vec3(0.036, 0.038, 0.046), pebbleDot * 0.48 * microVis);
  drySand = mix(drySand, vec3(0.055, 0.052, 0.056), wrackStone * 0.65);

  // Dark minerals, translucent quartz and lighter crushed shell collect
  // separately in fine, oblique streaks. Fade out subpixel grain offshore.
  vec2 uv = rot2(0.63) * xz;
  float mineral = noise2D(uv * 315.0);
  float quartz = noise2D(uv * 493.0 + 11.3);
  float seam = noise2D(vec2(xz.x * 4.3, xz.y * 34.0 + mesoVar * 1.7));
  float grit = 0.64 * (mineral - 0.5) + 0.55 * (quartz - 0.5) + 0.26 * (seam - 0.5);
  drySand *= 1.0 + grit * microVis;
  drySand *= 1.0 - 0.52 * smoothFalloff(0.16, 0.025, mineral) * microVis;

  // Wet sand near shoreline turns dramatically darker & specular
  albedo = mix(drySand, drySand * 0.28, wetness);
  specMask = wetness;
}
`;
