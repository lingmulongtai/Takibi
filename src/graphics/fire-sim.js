import { FIREWOOD_UNIFORMS, bindFirewood } from './shaders/firewood.js';
import { createProgram, createRenderTarget } from './gl-utils.js';
import { FULLSCREEN_VERTEX_SHADER } from './shaders/common.js';

/**
 * Real-time GPU 2D Navier-Stokes Buoyant Fire & Smoke Simulation (240x208 RGBA16F ping-pong FBOs).
 * Implements incompressible fluid dynamics with:
 * - Central hearth coal-bed, teepee V-gap, and root branch combustion emitters (no detached outer branch fire!)
 * - Thermal buoyancy + wind-gust coupled coastal breeze + stick vortex shedding
 * - Vorticity confinement for rolling Kelvin-Helmholtz flame curls & pinched-off detached flamelets
 * - 12-iteration warm-started Jacobi pressure projection
 * - Clamped 2nd-order MacCormack (BFECC) advection for razor-sharp diffusion-flame sheets
 * - Radiative cooling + realistic buoyant wood-smoke generation
 *
 * World mapping:
 *   X in [-0.62, +0.72] (span 1.34m)
 *   Y in [-0.04, +1.08] (span 1.12m)
 */

export const FIRE_SIM_BOUNDS = {
  minX: -0.62,
  maxX: 0.72,
  minY: -0.04,
  maxY: 1.08,
};

const SIM_COMMON = /* glsl */ `
uniform sampler2D uNoiseTex;
uniform vec2 uTexel;
uniform float uTime;

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return textureLod(uNoiseTex, (i + f + 0.5) / 256.0, 0.0).r;
}

float fbm(vec2 p) {
  float v = 0.54 * vnoise(p);
  p = mat2(0.8, -0.6, 0.6, 0.8) * p * 2.04 + vec2(13.1, 7.7);
  v += 0.30 * vnoise(p);
  p = mat2(0.8, -0.6, 0.6, 0.8) * p * 2.04 + vec2(13.1, 7.7);
  v += 0.16 * vnoise(p);
  return v;
}

vec2 uvToWorld(vec2 uv) {
  return vec2(mix(-0.62, 0.72, uv.x), mix(-0.04, 1.08, uv.y));
}

float segDist2(vec2 p, vec2 a, vec2 b, out float t) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  t = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * t);
}
`;

// Pass 1: Inject fuel & heat inside hearth core + inner branch root only,
// and drive flamelet pinch-off & buoyant smoke generation.
const FORCES_EMIT_STATE_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uStateTex;
uniform float uDt;
uniform float uStoke;
${FIREWOOD_UNIFORMS}
${SIM_COMMON}

void main() {
  vec4 st = texture(uStateTex, vUv);
  float fuel = st.r;
  float temp = st.g;
  float smoke = st.b;
  float react = st.a;

  vec2 w = uvToWorld(vUv);

  float n1 = fbm(w * 9.0 - vec2(0.0, uTime * 2.9));
  float n2 = fbm(w * 18.5 + vec2(uTime * 1.9, -uTime * 4.6));
  float n3 = vnoise(w * 30.0 - vec2(uTime * 2.4, uTime * 6.5));
  float pulse = 0.55 + 0.65 * n1 + 0.35 * (n2 - 0.45) + 0.24 * (n3 - 0.5);

  // --- Emitter 1: Blazing teepee heart tucked inside the center V-gap & coal bed ---
  vec2 coreP = (w - vec2(-0.004, 0.160)) * vec2(1.0 / 0.148, 1.0 / 0.170);
  float coreMask = exp(-dot(coreP, coreP) * 2.25) * smoothstep(-0.015, 0.035, w.y);

  // Upper-center combustion continuation climbing behind & between the vertical charred sticks
  vec2 midCoreP = (w - vec2(0.002, 0.370)) * vec2(1.0 / 0.108, 1.0 / 0.130);
  float midCoreMask = exp(-dot(midCoreP, midCoreP) * 2.45) * (0.70 + 0.54 * n1);

  // --- Emitter 2: Asymmetric side vents feeding independent foreground/background tongues ---
  vec2 leftVent = (w - vec2(-0.135, 0.286)) * vec2(1.0 / 0.068, 1.0 / 0.072);
  vec2 rightVent = (w - vec2(0.118, 0.282)) * vec2(1.0 / 0.070, 1.0 / 0.074);
  float ventL = exp(-dot(leftVent, leftVent) * 2.6) * smoothstep(0.30, 0.74, n1);
  float ventR = exp(-dot(rightVent, rightVent) * 2.5) * smoothstep(0.26, 0.72, n2);

  // --- Emitter 3: Tightly localized ignition ONLY at the inner root of the right driftwood branch! ---
  float bt = 0.0;
  float dBr = segDist2(w, vec2(0.135, 0.290), vec2(0.265, 0.195), bt);
  float brTap = smoothstep(0.05, 0.25, bt) * (1.0 - smoothstep(0.45, 0.95, bt));
  float brLine = exp(-pow(dBr / 0.018, 2.0)) * brTap * (0.45 + 0.70 * smoothstep(0.28, 0.76, n2));
  vec2 brKnotP = (w - vec2(0.215, 0.240)) * vec2(1.0 / 0.036, 1.0 / 0.038);
  float brKnot = exp(-dot(brKnotP, brKnotP) * 2.4) * (0.55 + 0.65 * smoothstep(0.26, 0.74, n1));

  float stokeBoost = 1.0 + uStoke * 0.68;
  float emitFuel = (coreMask * 1.58 + midCoreMask * 1.12 + ventL * 1.15 + ventR * 1.22 + brLine * 0.72 + brKnot * 0.78) * pulse * stokeBoost;
  float emitTemp = (coreMask * 1.72 + midCoreMask * 1.22 + ventL * 1.24 + ventR * 1.31 + brLine * 0.82 + brKnot * 0.88) * pulse * stokeBoost;

  // Project the hot section of each log into the combustion grid. Cold
  // wood in flight or outside the hearth should not emit its own flame.
  for (int i = 0; i < uLogCount; i++) {
    vec3 a = uLogA[i].xyz, b = uLogB[i].xyz;
    vec2 axis = b.xy - a.xy;
    float t = clamp(dot(w - a.xy, axis) / max(1e-5, dot(axis, axis)), 0.0, 1.0);
    vec3 point = mix(a, b, t);
    float ignition = smoothstep(0.0, 0.026, uLogB[i].w) * (1.0 - smoothstep(0.6, 1.0, uLogB[i].w));
    float hot = 1.0 - smoothstep(0.14, 0.34, length(point.xz));
    float source = 1.0 - smoothstep(uLogA[i].w * 0.6, uLogA[i].w * 1.65, length(w - point.xy));
    emitFuel += source * hot * ignition * pulse * 0.80;
    emitTemp += source * hot * ignition * pulse * 0.72;
  }

  fuel = min(1.42, fuel + emitFuel * uDt * 5.6);
  temp = min(1.64, max(temp, emitTemp * 0.92) + emitTemp * uDt * 3.1);

  // --- Combustion & T^4 Radiative Cooling Kinetics (with crisp detached flamelet pockets!) ---
  float burn = min(fuel, (0.46 + 0.92 * temp) * fuel * uDt * 3.6);
  fuel = max(0.0, fuel - burn - fuel * uDt * 2.15);
  temp = min(1.68, temp + burn * 1.32);

  // Stratified cooling above y=0.48 & lateral edges pinches tongues into crisp detached rising flamelets
  float heightCool = 1.0 + smoothstep(0.48, 0.92, w.y) * 1.85 + smoothstep(0.20, 0.42, abs(w.x)) * smoothstep(0.25, 0.42, w.y) * 1.85;
  float coolRate = (1.14 * temp + 2.15 * pow(max(temp, 0.0), 2.75)) * heightCool * uDt;
  temp = max(0.0, temp - coolRate);

  // Rich buoyant wood smoke forms as combustion products cool & rise above y > 0.36
  float coolingBand = (1.0 - smoothstep(0.12, 0.52, temp)) * smoothstep(0.03, 0.28, temp);
  float smokeGen = burn * 0.58 + coolingBand * uDt * (1.85 + uStoke * 0.95);
  smoke = clamp(smoke + smokeGen - smoke * uDt * 0.52, 0.0, 1.0);

  // Reaction-sheet indicator peaks where active fuel/temperature combustion interface burns rapidly
  float reactionInterface = burn * 17.0 + sqrt(max(fuel * temp, 0.0)) * 0.45;
  react = clamp(mix(react * exp(-uDt * 6.8), reactionInterface, 0.68), 0.0, 1.5);

  // Clean open-boundary dissipation (smoke fades gently only near top UV edge)
  float edgeFadeX = smoothstep(0.0, 0.04, vUv.x) * (1.0 - smoothstep(0.96, 1.0, vUv.x));
  float edgeFadeTop = 1.0 - smoothstep(0.91, 1.0, vUv.y);
  fuel *= edgeFadeX * edgeFadeTop;
  temp *= edgeFadeX * edgeFadeTop;
  smoke *= edgeFadeX * (1.0 - smoothstep(0.94, 1.0, vUv.y));

  fragColor = vec4(fuel, temp, smoke, react);
}
`;

const FORCES_VEL_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uVelTex;
uniform sampler2D uStateTex;
uniform float uDt;
uniform float uStoke;
uniform float uWindGust;
${SIM_COMMON}

void main() {
  vec2 vel = texture(uVelTex, vUv).xy;
  vec4 st = texture(uStateTex, vUv);
  float fuel = st.r;
  float temp = st.g;
  float smoke = st.b;

  vec2 w = uvToWorld(vUv);

  // Thermal buoyancy (smoke continues gently rising even after flame cools)
  float buoyancy = (temp * 2.95 + fuel * 1.05 + smoke * 0.38) * (1.0 + uStoke * 0.45);

  // Shared coastal breeze coupled live to uWindGust + turbulent shear flutter
  float gust = (uWindGust - 0.35) * 0.48 + sin(uTime * 1.63 + 0.9) * 0.12 + 0.06;
  float hNorm = clamp((w.y - 0.05) / 0.95, 0.0, 1.0);
  float shearX = (fbm(w * 6.8 + vec2(uTime * 1.05, -uTime * 2.5)) - 0.5) * 1.90;
  float windX = (gust * (0.14 + 0.85 * hNorm) + shearX * (0.40 + 0.65 * hNorm));

  // Cool-air inward entrainment pulls flame tongues cleanly inward into a sleek natural taper
  float entrainment = -sign(w.x) * (1.0 - smoothstep(0.06, 0.58, w.y)) * smoothstep(0.05, 0.34, abs(w.x)) * 1.18;

  vel.x += (windX + entrainment) * uDt;
  vel.y += buoyancy * uDt;

  vel *= exp(-uDt * 0.64);

  // Vortex shedding around vertical & crossing charred sticks
  float t1 = 0.0, t2 = 0.0, t3 = 0.0;
  float dStick1 = segDist2(w, vec2(-0.090, 0.28), vec2(0.038, 0.514), t1);
  float dStick2 = segDist2(w, vec2(0.015, 0.31), vec2(0.145, 0.488), t2);
  float dCross = segDist2(w, vec2(-0.251, 0.142), vec2(0.14, 0.348), t3);
  float stickMask = max(
    1.0 - smoothstep(0.010, 0.028, dStick1),
    max(1.0 - smoothstep(0.009, 0.024, dStick2), 1.0 - smoothstep(0.010, 0.026, dCross))
  );
  vel.y *= mix(1.0, 0.78, stickMask);
  vel.x += (w.x > 0.0 ? 1.0 : -1.0) * stickMask * 0.09 * uDt;

  float spd = length(vel);
  if (spd > 3.8) vel *= (3.8 / spd);

  fragColor = vec4(vel, 0.0, 1.0);
}
`;

// Pass 2: Scalar vorticity omega = dv/dx - du/dy
const CURL_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uVelTex;
uniform vec2 uTexel;

void main() {
  float L = texture(uVelTex, vUv - vec2(uTexel.x, 0.0)).y;
  float R = texture(uVelTex, vUv + vec2(uTexel.x, 0.0)).y;
  float B = texture(uVelTex, vUv - vec2(0.0, uTexel.y)).x;
  float T = texture(uVelTex, vUv + vec2(0.0, uTexel.y)).x;
  float omega = 0.5 * ((R - L) - (T - B));
  fragColor = vec4(omega, 0.0, 0.0, 1.0);
}
`;

// Pass 3: Vorticity Confinement — injects crisp curling fire eddies & pinched-off flamelets
const VORTICITY_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uVelTex;
uniform sampler2D uCurlTex;
uniform sampler2D uStateTex;
uniform vec2 uTexel;
uniform float uDt;
uniform float uVorticity;

void main() {
  float L = abs(texture(uCurlTex, vUv - vec2(uTexel.x, 0.0)).x);
  float R = abs(texture(uCurlTex, vUv + vec2(uTexel.x, 0.0)).x);
  float B = abs(texture(uCurlTex, vUv - vec2(0.0, uTexel.y)).x);
  float T = abs(texture(uCurlTex, vUv + vec2(0.0, uTexel.y)).x);
  float C = texture(uCurlTex, vUv).x;

  vec2 grad = 0.5 * vec2(R - L, T - B);
  float len = length(grad) + 1e-5;
  vec2 n = grad / len;

  vec4 st = texture(uStateTex, vUv);
  float activePlume = smoothstep(0.02, 0.35, st.g + st.b * 0.45);
  vec2 force = vec2(n.y, -n.x) * C * uVorticity * (0.45 + 0.90 * activePlume);

  vec2 vel = texture(uVelTex, vUv).xy + force * uDt;
  float spd = length(vel);
  if (spd > 3.9) vel *= (3.9 / spd);
  fragColor = vec4(vel, 0.0, 1.0);
}
`;

const DIVERGENCE_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uVelTex;
uniform vec2 uTexel;

void main() {
  float L = texture(uVelTex, vUv - vec2(uTexel.x, 0.0)).x;
  float R = texture(uVelTex, vUv + vec2(uTexel.x, 0.0)).x;
  float B = texture(uVelTex, vUv - vec2(0.0, uTexel.y)).y;
  float T = texture(uVelTex, vUv + vec2(0.0, uTexel.y)).y;
  float div = 0.5 * ((R - L) + (T - B));
  fragColor = vec4(div, 0.0, 0.0, 1.0);
}
`;

const PRESSURE_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uPressureTex;
uniform sampler2D uDivTex;
uniform vec2 uTexel;

void main() {
  float L = texture(uPressureTex, vUv - vec2(uTexel.x, 0.0)).x;
  float R = texture(uPressureTex, vUv + vec2(uTexel.x, 0.0)).x;
  float B = texture(uPressureTex, vUv - vec2(0.0, uTexel.y)).x;
  float T = texture(uPressureTex, vUv + vec2(0.0, uTexel.y)).x;
  float div = texture(uDivTex, vUv).x;
  float p = (L + R + B + T - div) * 0.25;
  if (vUv.x < uTexel.x * 1.5 || vUv.x > 1.0 - uTexel.x * 1.5 || vUv.y > 1.0 - uTexel.y * 1.5) {
    p = 0.0;
  }
  fragColor = vec4(p, 0.0, 0.0, 1.0);
}
`;

const GRAD_SUBTRACT_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uVelTex;
uniform sampler2D uPressureTex;
uniform vec2 uTexel;

void main() {
  float L = texture(uPressureTex, vUv - vec2(uTexel.x, 0.0)).x;
  float R = texture(uPressureTex, vUv + vec2(uTexel.x, 0.0)).x;
  float B = texture(uPressureTex, vUv - vec2(0.0, uTexel.y)).x;
  float T = texture(uPressureTex, vUv + vec2(0.0, uTexel.y)).x;
  vec2 vel = texture(uVelTex, vUv).xy - 0.5 * vec2(R - L, T - B);
  fragColor = vec4(vel, 0.0, 1.0);
}
`;

const ADVECT_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uVelTex;
uniform sampler2D uSourceTex;
uniform vec2 uTexel;
uniform vec2 uDomainInvSize;
uniform float uDt;
uniform float uDissipation;
uniform int uUseMacCormack;

void main() {
  vec2 vel = texture(uVelTex, vUv).xy;
  vec2 disp = vel * uDomainInvSize * uDt;

  vec2 uvBack = clamp(vUv - disp, uTexel, 1.0 - uTexel);
  vec4 phiHat = texture(uSourceTex, uvBack);

  if (uUseMacCormack == 0) {
    fragColor = phiHat * uDissipation;
    return;
  }

  vec2 velBack = texture(uVelTex, uvBack).xy;
  vec2 uvFwd = clamp(uvBack + velBack * uDomainInvSize * uDt, uTexel, 1.0 - uTexel);
  vec4 phiCheck = texture(uSourceTex, uvFwd);
  vec4 phiOrig = texture(uSourceTex, vUv);

  vec4 corrected = phiHat + 0.5 * (phiOrig - phiCheck);

  vec2 st = uvBack / uTexel - 0.5;
  vec2 iuv = (floor(st) + 0.5) * uTexel;
  vec4 s00 = texture(uSourceTex, iuv);
  vec4 s10 = texture(uSourceTex, iuv + vec2(uTexel.x, 0.0));
  vec4 s01 = texture(uSourceTex, iuv + vec2(0.0, uTexel.y));
  vec4 s11 = texture(uSourceTex, iuv + uTexel);

  vec4 minVal = min(min(s00, s10), min(s01, s11));
  vec4 maxVal = max(max(s00, s10), max(s01, s11));

  vec4 res = clamp(corrected, minVal, maxVal) * uDissipation;
  fragColor = res;
}
`;

export class FireFluidSim {
  constructor(gl, noiseTex, width = 240, height = 208) {
    this.gl = gl;
    this.noiseTex = noiseTex;
    this.width = width;
    this.height = height;
    this.simTime = 0;
    this.jacobiIters = 12;

    this.vao = gl.createVertexArray();

    this.programs = {
      emitState: createProgram(gl, FULLSCREEN_VERTEX_SHADER, FORCES_EMIT_STATE_FRAG, 'sim-emit'),
      forcesVel: createProgram(gl, FULLSCREEN_VERTEX_SHADER, FORCES_VEL_FRAG, 'sim-forces'),
      curl: createProgram(gl, FULLSCREEN_VERTEX_SHADER, CURL_FRAG, 'sim-curl'),
      vorticity: createProgram(gl, FULLSCREEN_VERTEX_SHADER, VORTICITY_FRAG, 'sim-vort'),
      divergence: createProgram(gl, FULLSCREEN_VERTEX_SHADER, DIVERGENCE_FRAG, 'sim-div'),
      pressure: createProgram(gl, FULLSCREEN_VERTEX_SHADER, PRESSURE_FRAG, 'sim-press'),
      gradSub: createProgram(gl, FULLSCREEN_VERTEX_SHADER, GRAD_SUBTRACT_FRAG, 'sim-grad'),
      advect: createProgram(gl, FULLSCREEN_VERTEX_SHADER, ADVECT_FRAG, 'sim-advect'),
    };

    const opts = { hdr: true, filter: gl.LINEAR };
    this.vel = [
      createRenderTarget(gl, width, height, opts),
      createRenderTarget(gl, width, height, opts),
    ];
    this.state = [
      createRenderTarget(gl, width, height, opts),
      createRenderTarget(gl, width, height, opts),
    ];
    this.pressure = [
      createRenderTarget(gl, width, height, opts),
      createRenderTarget(gl, width, height, opts),
    ];
    this.curl = createRenderTarget(gl, width, height, opts);
    this.divergence = createRenderTarget(gl, width, height, opts);

    this._clearAll();
  }

  _clearAll() {
    const gl = this.gl;
    const all = [...this.vel, ...this.state, ...this.pressure, this.curl, this.divergence];
    gl.clearColor(0, 0, 0, 0);
    for (const rt of all) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, rt.framebuffer);
      gl.viewport(0, 0, rt.width, rt.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  _draw() {
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  _bindTex(unit, tex, prog, uniformName) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(prog.uniform(uniformName), unit);
  }

  get texture() {
    return this.state[0].texture;
  }

  get velocityTexture() {
    return this.vel[0].texture;
  }

  warmUp(steps = 105) {
    for (let i = 0; i < steps; i++) {
      this.step(1 / 60, 0.08, 0.35);
    }
  }

  step(dt, stoke = 0, windGust = 0.35, firewood) {
    const gl = this.gl;
    const stepDt = Math.min(0.024, Math.max(0.004, dt));
    this.simTime += stepDt;

    const tx = 1 / this.width;
    const ty = 1 / this.height;
    const invSpanX = 1 / (FIRE_SIM_BOUNDS.maxX - FIRE_SIM_BOUNDS.minX);
    const invSpanY = 1 / (FIRE_SIM_BOUNDS.maxY - FIRE_SIM_BOUNDS.minY);

    gl.viewport(0, 0, this.width, this.height);

    // 1. Emit fuel/heat & react/cool state
    {
      const p = this.programs.emitState;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.state[1].framebuffer);
      gl.useProgram(p.program);
      this._bindTex(0, this.state[0].texture, p, 'uStateTex');
      this._bindTex(1, this.noiseTex, p, 'uNoiseTex');
      gl.uniform2f(p.uniform('uTexel'), tx, ty);
      gl.uniform1f(p.uniform('uTime'), this.simTime);
      gl.uniform1f(p.uniform('uDt'), stepDt);
      bindFirewood(gl, p, firewood);
      gl.uniform1f(p.uniform('uStoke'), stoke);
      this._draw();
      [this.state[0], this.state[1]] = [this.state[1], this.state[0]];
    }

    // 2. Apply thermal buoyancy, wind gusts, entrainment, and stick flow deflection
    {
      const p = this.programs.forcesVel;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.vel[1].framebuffer);
      gl.useProgram(p.program);
      this._bindTex(0, this.vel[0].texture, p, 'uVelTex');
      this._bindTex(1, this.state[0].texture, p, 'uStateTex');
      this._bindTex(2, this.noiseTex, p, 'uNoiseTex');
      gl.uniform2f(p.uniform('uTexel'), tx, ty);
      gl.uniform1f(p.uniform('uTime'), this.simTime);
      gl.uniform1f(p.uniform('uDt'), stepDt);
      gl.uniform1f(p.uniform('uStoke'), stoke);
      gl.uniform1f(p.uniform('uWindGust'), windGust);
      this._draw();
      [this.vel[0], this.vel[1]] = [this.vel[1], this.vel[0]];
    }

    // 3. Compute vorticity curl
    {
      const p = this.programs.curl;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.curl.framebuffer);
      gl.useProgram(p.program);
      this._bindTex(0, this.vel[0].texture, p, 'uVelTex');
      gl.uniform2f(p.uniform('uTexel'), tx, ty);
      this._draw();
    }

    // 4. Vorticity confinement
    {
      const p = this.programs.vorticity;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.vel[1].framebuffer);
      gl.useProgram(p.program);
      this._bindTex(0, this.vel[0].texture, p, 'uVelTex');
      this._bindTex(1, this.curl.texture, p, 'uCurlTex');
      this._bindTex(2, this.state[0].texture, p, 'uStateTex');
      gl.uniform2f(p.uniform('uTexel'), tx, ty);
      gl.uniform1f(p.uniform('uDt'), stepDt);
      gl.uniform1f(p.uniform('uVorticity'), 38.0 + stoke * 10.0);
      this._draw();
      [this.vel[0], this.vel[1]] = [this.vel[1], this.vel[0]];
    }

    // 5. Compute divergence
    {
      const p = this.programs.divergence;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.divergence.framebuffer);
      gl.useProgram(p.program);
      this._bindTex(0, this.vel[0].texture, p, 'uVelTex');
      gl.uniform2f(p.uniform('uTexel'), tx, ty);
      this._draw();
    }

    // 6. Warm-started Jacobi pressure projection (12 iterations)
    {
      const p = this.programs.pressure;
      gl.useProgram(p.program);
      gl.uniform2f(p.uniform('uTexel'), tx, ty);
      this._bindTex(1, this.divergence.texture, p, 'uDivTex');
      for (let i = 0; i < this.jacobiIters; i++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.pressure[1].framebuffer);
        this._bindTex(0, this.pressure[0].texture, p, 'uPressureTex');
        this._draw();
        [this.pressure[0], this.pressure[1]] = [this.pressure[1], this.pressure[0]];
      }
    }

    // 7. Subtract pressure gradient
    {
      const p = this.programs.gradSub;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.vel[1].framebuffer);
      gl.useProgram(p.program);
      this._bindTex(0, this.vel[0].texture, p, 'uVelTex');
      this._bindTex(1, this.pressure[0].texture, p, 'uPressureTex');
      gl.uniform2f(p.uniform('uTexel'), tx, ty);
      this._draw();
      [this.vel[0], this.vel[1]] = [this.vel[1], this.vel[0]];
    }

    // 8. Advect velocity (semi-Lagrangian)
    {
      const p = this.programs.advect;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.vel[1].framebuffer);
      gl.useProgram(p.program);
      this._bindTex(0, this.vel[0].texture, p, 'uVelTex');
      this._bindTex(1, this.vel[0].texture, p, 'uSourceTex');
      gl.uniform2f(p.uniform('uTexel'), tx, ty);
      gl.uniform2f(p.uniform('uDomainInvSize'), invSpanX, invSpanY);
      gl.uniform1f(p.uniform('uDt'), stepDt);
      gl.uniform1f(p.uniform('uDissipation'), 0.992);
      gl.uniform1i(p.uniform('uUseMacCormack'), 0);
      this._draw();
      [this.vel[0], this.vel[1]] = [this.vel[1], this.vel[0]];
    }

    // 9. Advect combustion & smoke state with 2nd-order Clamped MacCormack
    {
      const p = this.programs.advect;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.state[1].framebuffer);
      gl.useProgram(p.program);
      this._bindTex(0, this.vel[0].texture, p, 'uVelTex');
      this._bindTex(1, this.state[0].texture, p, 'uSourceTex');
      gl.uniform2f(p.uniform('uTexel'), tx, ty);
      gl.uniform2f(p.uniform('uDomainInvSize'), invSpanX, invSpanY);
      gl.uniform1f(p.uniform('uDt'), stepDt);
      gl.uniform1f(p.uniform('uDissipation'), 0.996);
      gl.uniform1i(p.uniform('uUseMacCormack'), 1);
      this._draw();
      [this.state[0], this.state[1]] = [this.state[1], this.state[0]];
    }
  }

  destroy() {
    const gl = this.gl;
    Object.values(this.programs).forEach((p) => p.destroy());
    [...this.vel, ...this.state, ...this.pressure, this.curl, this.divergence].forEach((rt) =>
      rt.destroy(),
    );
    gl.deleteVertexArray(this.vao);
  }
}
