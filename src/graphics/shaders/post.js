import { COMMON_GLSL, CAMERA_SHARED_GLSL } from './common.js';
import { FIRE_GLSL } from './fire.js';

/**
 * HDR Photographic Post-Processing Shaders:
 * 1. Bilateral Depth-of-Field (DoF) Vogel-disk optical pass merging scene + sparks HDR buffers
 * 2. Soft-knee bright pass with Karis firefly suppression
 * 3. 13-tap energy-conserving Jimenez downsample bloom pyramid
 * 4. 9-tap progressive tent upsample with warm photographic halation
 * 5. Final composite with Troy Sobotka's AgX Tone Mapping, ciliary lens glare, dispersion,
 *    natural optical vignette, and luminance-masked 35mm film grain.
 */

export const DOF_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSceneTex;
uniform sampler2D uSparksTex;
uniform vec2 uResolution;
uniform vec2 uTexelSize;
uniform int uDofTaps;
uniform sampler2D uNoiseTex;
uniform sampler2D uBlueNoiseTex;
uniform vec2 uCameraOffset;
uniform float uTime;
uniform float uFrameIndex;
uniform float uFireFlicker;
uniform float uSkyExposure;
uniform float uSunsetStrength;
uniform float uAmbientBoost;

${COMMON_GLSL}
${CAMERA_SHARED_GLSL}
${FIRE_GLSL}

const float GOLDEN_ANGLE = 2.39996323;

float computeCoC(float d) {
  // Thin-lens blur scales with the difference in reciprocal depth.
  return 4.8 * smoothstep(0.12, 0.96, abs(1.0 - 2.08 / max(d, 0.1)));
}

vec3 focusScene(vec3 centerCol, float centerDepth) {
  if (uDofTaps <= 0) return centerCol;
  float resScale = clamp(uResolution.y / 1080.0, 0.65, 1.6);
  float centerCoC = computeCoC(centerDepth) * resScale;

  // Skip the gather inside the focal plane.
  if (centerCoC < 0.55) return centerCol;

  vec3 accum = centerCol;
  float weightSum = 1.0;

  for (int i = 0; i < 12; i++) {
    if (i >= uDofTaps) break;
    float fi = float(i) + 0.5;
    float rNorm = sqrt(fi / float(uDofTaps));
    float theta = fi * GOLDEN_ANGLE;
    vec2 offset = vec2(cos(theta), sin(theta)) * (rNorm * centerCoC) * uTexelSize;
    vec2 uv = clamp(vUv + offset, vec2(0.001), vec2(0.999));

    vec4 neighbor = textureLod(uSceneTex, uv, 0.0);
    float sDepth = neighbor.a;
    float sCoC = computeCoC(sDepth) * resScale;

    // Bilateral depth & CoC weighting prevents sharp focal objects (fire/charred wood) from bleeding onto far sky!
    float isBackground = step(centerDepth - 0.15, sDepth);
    float cocOverlap = smoothstep(0.25, 1.20, sCoC);
    float depthProximity = exp(-abs(sDepth - centerDepth) * 0.25);
    float w = mix(max(cocOverlap, depthProximity * 0.45), max(cocOverlap, 0.72), isBackground);

    accum += neighbor.rgb * w;
    weightSum += w;
  }

  return accum / weightSum;
}

void main() {
  // Focus the opaque background before the transparent flame is added.
  // Use its original depth for occlusion even when DoF is disabled.
  vec4 scene = textureLod(uSceneTex, vUv, 0.0);
  vec3 color = focusScene(scene.rgb, scene.a);
  vec2 fragCoord = vUv * uResolution;
  vec2 ndc = (fragCoord * 2.0 - uResolution) / uResolution.y;
  vec3 ro, camRight, camUp, camFwd;
  float focal;
  getCameraBasis(uCameraOffset, ro, camRight, camUp, camFwd, focal);
  vec3 rd = normalize(camRight * ndc.x + camUp * ndc.y + camFwd * focal);
  float flk = uFireFlicker * (1.0 + uStoke * 0.35);

  // Spatiotemporal blue-noise jitter for silky-smooth volumetric fire
  vec2 bnUv = fract((fragCoord + vec2(37.0, 73.0) * mod(uFrameIndex, 64.0)) / 128.0);
  float jitter = fract(textureLod(uBlueNoiseTex, bnUv, 0.0).r + 0.61803398875 * mod(uFrameIndex, 64.0));

  vec3 skyAmbLeft = vec3(0.095, 0.155, 0.34) * uSkyExposure * uAmbientBoost;
  vec3 skyAmbRight = mix(vec3(0.18, 0.24, 0.40), vec3(0.34, 0.27, 0.34), uSunsetStrength * 0.45) * uSkyExposure * uAmbientBoost;
  vec3 skyAmbAvg = 0.5 * (skyAmbLeft + skyAmbRight);

  // Integrate live 3D Navier-Stokes volumetric fire & backlit wood smoke strictly inside tight AABB
  if (uFireGain > 0.0) integrateVolumetricFire(
    ro,
    rd,
    scene.a,
    uTime,
    jitter,
    uStoke,
    flk,
    skyAmbAvg,
    uSunsetStrength,
    uSkyExposure,
    color
  );

  // SparkSystem applies its own depth-dependent circle of confusion.
  vec3 sparks = textureLod(uSparksTex, vUv, 0.0).rgb;
  fragColor = vec4(color + sparks, 1.0);
}
`;

export const BRIGHT_PASS_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSceneTex;
uniform vec2 uTexelSize;

float luminance(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

void main() {
  // Karis-weighted 4-tap box filter suppresses sub-pixel bloom flickering
  vec2 o = uTexelSize * 0.5;
  vec3 c0 = texture(uSceneTex, vUv + vec2(-o.x, -o.y)).rgb;
  vec3 c1 = texture(uSceneTex, vUv + vec2( o.x, -o.y)).rgb;
  vec3 c2 = texture(uSceneTex, vUv + vec2(-o.x,  o.y)).rgb;
  vec3 c3 = texture(uSceneTex, vUv + vec2( o.x,  o.y)).rgb;

  float w0 = 1.0 / (1.0 + luminance(c0));
  float w1 = 1.0 / (1.0 + luminance(c1));
  float w2 = 1.0 / (1.0 + luminance(c2));
  float w3 = 1.0 / (1.0 + luminance(c3));

  vec3 col = (c0 * w0 + c1 * w1 + c2 * w2 + c3 * w3) / max(w0 + w1 + w2 + w3, 1e-4);

  // Soft-knee HDR threshold keeps 3D flame folds & dark charred wood razor-crisp while blooming white-hot cores
  float br = max(col.r, max(col.g, col.b));
  float threshold = 2.12;
  float knee = 0.80;
  float soft = clamp(br - threshold + knee, 0.0, 2.0 * knee);
  soft = (soft * soft) / (4.0 * knee + 1e-5);
  float contrib = max(soft, br - threshold) / max(br, 1e-5);

  fragColor = vec4(col * contrib, 1.0);
}
`;

export const BLOOM_DOWNSAMPLE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSourceTex;
uniform vec2 uTexelSize;

// 13-tap Jimenez energy-preserving downsample filter
void main() {
  vec2 x = uTexelSize;

  vec3 a = texture(uSourceTex, vUv + vec2(-2.0 * x.x,  2.0 * x.y)).rgb;
  vec3 b = texture(uSourceTex, vUv + vec2( 0.0,        2.0 * x.y)).rgb;
  vec3 c = texture(uSourceTex, vUv + vec2( 2.0 * x.x,  2.0 * x.y)).rgb;

  vec3 d = texture(uSourceTex, vUv + vec2(-2.0 * x.x,  0.0)).rgb;
  vec3 e = texture(uSourceTex, vUv).rgb;
  vec3 f = texture(uSourceTex, vUv + vec2( 2.0 * x.x,  0.0)).rgb;

  vec3 g = texture(uSourceTex, vUv + vec2(-2.0 * x.x, -2.0 * x.y)).rgb;
  vec3 h = texture(uSourceTex, vUv + vec2( 0.0,       -2.0 * x.y)).rgb;
  vec3 i = texture(uSourceTex, vUv + vec2( 2.0 * x.x, -2.0 * x.y)).rgb;

  vec3 j = texture(uSourceTex, vUv + vec2(-x.x,  x.y)).rgb;
  vec3 k = texture(uSourceTex, vUv + vec2( x.x,  x.y)).rgb;
  vec3 l = texture(uSourceTex, vUv + vec2(-x.x, -x.y)).rgb;
  vec3 m = texture(uSourceTex, vUv + vec2( x.x, -x.y)).rgb;

  vec3 outCol = e * 0.125;
  outCol += (a + c + g + i) * 0.03125;
  outCol += (b + d + f + h) * 0.0625;
  outCol += (j + k + l + m) * 0.125;

  fragColor = vec4(max(outCol, vec3(0.0)), 1.0);
}
`;

export const BLOOM_UPSAMPLE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSourceTex;
uniform sampler2D uBaseTex;
uniform vec2 uTexelSize;
uniform float uRadius;
uniform float uWeight;

// 9-tap tent filter progressive upsample
void main() {
  vec2 o = uTexelSize * uRadius;

  vec3 s = vec3(0.0);
  s += texture(uSourceTex, vUv + vec2(-o.x,  o.y)).rgb * 1.0;
  s += texture(uSourceTex, vUv + vec2( 0.0,  o.y)).rgb * 2.0;
  s += texture(uSourceTex, vUv + vec2( o.x,  o.y)).rgb * 1.0;

  s += texture(uSourceTex, vUv + vec2(-o.x,  0.0)).rgb * 2.0;
  s += texture(uSourceTex, vUv).rgb                    * 4.0;
  s += texture(uSourceTex, vUv + vec2( o.x,  0.0)).rgb * 2.0;

  s += texture(uSourceTex, vUv + vec2(-o.x, -o.y)).rgb * 1.0;
  s += texture(uSourceTex, vUv + vec2( 0.0, -o.y)).rgb * 2.0;
  s += texture(uSourceTex, vUv + vec2( o.x, -o.y)).rgb * 1.0;
  s *= (1.0 / 16.0);

  vec3 base = texture(uBaseTex, vUv).rgb;
  fragColor = vec4(base + s * uWeight, 1.0);
}
`;

export const COMPOSITE_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSceneTex;
uniform sampler2D uBloomTex;
uniform sampler2D uHalationTex;
uniform vec2 uResolution;
uniform vec2 uSceneTexel;
uniform float uSharpen;
uniform float uTime;

// Troy Sobotka's AgX Tone Mapping (Blender 4.0+ standard) — ideal for high-intensity fire!
vec3 agxDefaultContrastApprox(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return + 15.5     * x4 * x2
         - 40.14    * x4 * x
         + 31.96    * x4
         - 6.868    * x2 * x
         + 0.4298   * x2
         + 0.1191   * x
         - 0.00232;
}

vec3 agxTonemap(vec3 val) {
  const mat3 agxInset = mat3(
    0.842479062253094,  0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772,  0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104
  );
  const mat3 agxOutset = mat3(
     1.19687900512017,  -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368, 1.15190312990417,   -0.0980434501171241,
    -0.0990297440797205,-0.0989611768448433,  1.15107367264116
  );

  const float minEv = -12.47393;
  const float maxEv = 4.026069;

  val = max(val, vec3(1e-6));
  val = agxInset * val;
  val = clamp(log2(val), minEv, maxEv);
  val = (val - minEv) / (maxEv - minEv);
  val = agxDefaultContrastApprox(val);
  val = agxOutset * val;

  vec3 lumaWeights = vec3(0.2126, 0.7152, 0.0722);
  float luma = dot(val, lumaWeights);
  val = pow(max(val, vec3(0.0)), vec3(1.14));
  val = mix(vec3(luma), val, 1.21);
  return clamp(val, 0.0, 1.0);
}

float hashGrain(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 centered = vUv - 0.5;
  float r2 = dot(centered, centered);

  // Subtle corner optical dispersion (DSLR prime glass edge character)
  vec2 caOffset = centered * r2 * 0.0012;
  vec3 sceneCol;
  if (uSharpen > 0.001) {
    vec3 c = texture(uSceneTex, vUv).rgb;
    vec3 n = texture(uSceneTex, vUv + vec2(0.0, uSceneTexel.y)).rgb;
    vec3 s = texture(uSceneTex, vUv - vec2(0.0, uSceneTexel.y)).rgb;
    vec3 e = texture(uSceneTex, vUv + vec2(uSceneTexel.x, 0.0)).rgb;
    vec3 w = texture(uSceneTex, vUv - vec2(uSceneTexel.x, 0.0)).rgb;

    sceneCol.r = texture(uSceneTex, vUv + caOffset).r;
    sceneCol.g = c.g;
    sceneCol.b = texture(uSceneTex, vUv - caOffset).b;

    vec3 mn = min(c, min(min(n, s), min(e, w)));
    vec3 mx = max(c, max(max(n, s), max(e, w)));
    vec3 avg = (n + s + e + w) * 0.25;
    vec3 detail = (c - avg) * uSharpen;
    sceneCol = clamp(sceneCol + detail, mn * 0.92, mx * 1.08);
  } else {
    sceneCol.r = texture(uSceneTex, vUv + caOffset).r;
    sceneCol.g = texture(uSceneTex, vUv).g;
    sceneCol.b = texture(uSceneTex, vUv - caOffset).b;
  }

  vec3 bloomCol = texture(uBloomTex, vUv).rgb;
  vec3 halationCol = texture(uHalationTex, vUv).rgb;
  // Subtle horizontal ciliary lens flare streak from incandescent fire core
  vec3 streakL = texture(uHalationTex, clamp(vUv - vec2(0.018, 0.0), vec2(0.0), vec2(1.0))).rgb;
  vec3 streakR = texture(uHalationTex, clamp(vUv + vec2(0.018, 0.0), vec2(0.0), vec2(1.0))).rgb;
  vec3 lensGlare = (streakL + streakR) * vec3(1.0, 0.62, 0.30) * 0.005;

  vec3 hdr = sceneCol;
  hdr += bloomCol * 0.038;
  hdr += halationCol * vec3(1.0, 0.25, 0.03) * 0.042;
  hdr += lensGlare;

  hdr *= 0.91;
  vec3 col = agxTonemap(hdr);

  // Preserve deep cool twilight shadows & warm orange fire contrast
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float shadowMask = 1.0 - smoothstep(0.02, 0.42, luma);
  col += vec3(-0.006, 0.000, 0.016) * shadowMask;

  // Natural physical cos^4-inspired wide-angle lens vignette
  float cosAngle = 1.0 / sqrt(1.0 + r2 * 0.72);
  float vig = mix(1.0, pow(cosAngle, 3.6), 0.78);
  col *= vig;

  // Luminance-masked fine 35mm sensor grain (clean highlights, organic shadows/sky)
  vec2 px = vUv * uResolution;
  float g1 = hashGrain(px + fract(uTime * 17.3) * 100.0);
  float g2 = hashGrain(px * 1.01 + fract(uTime * 29.1) * 100.0);
  float grainWeight = mix(0.014, 0.003, smoothstep(0.18, 0.78, luma));
  float grain = (g1 + g2 - 1.0) * grainWeight;
  col = clamp(col + grain, 0.0, 1.0);

  fragColor = vec4(col, 1.0);
}
`;
