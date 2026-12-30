import { createProgram } from './gl-utils.js';

/**
 * GPU-rendered 3D rising campfire sparks & floating embers.
 * Simulates two physical particle classes:
 *   1. Buoyant rising micro-embers with helical thermal lift + stochastic outgassing micro-jerks
 *   2. Heavier ballistic popping wood splinters arcing outward onto the hearth sand
 * Renders camera-aligned velocity-stretched HDR streaks AND optical Circle-of-Confusion (CoC)
 * bokeh discs depth-occluded against the scene's alpha depth channel.
 */

const SPARK_VERTEX_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aCorner;      // [-1, 1] quad corners
layout(location = 1) in vec3 aPos;         // World-space spark position
layout(location = 2) in vec3 aVel;         // World-space spark velocity
layout(location = 3) in vec4 aParams;      // x: size, y: life01, z: temp01, w: flicker

uniform vec2 uResolution;
uniform vec3 uCamPos;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;
uniform float uFocal;
uniform float uFocusDist;
uniform float uCocScale;

out vec2 vLocal;
out float vLife;
out float vTemp;
out float vFlicker;
out float vRayDist;
out float vBokehMix;
out float vEnergyScale;

void main() {
  vec3 rel = aPos - uCamPos;
  float zCam = dot(rel, uCamFwd);
  if (zCam <= 0.15 || aParams.y <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float xCam = dot(rel, uCamRight);
  float yCam = dot(rel, uCamUp);

  float aspect = uResolution.x / uResolution.y;
  vec2 centerNdc = vec2(
    (xCam / zCam) * uFocal / aspect,
    (yCam / zCam) * uFocal
  );

  vec3 tipRel = (aPos + aVel * 0.025) - uCamPos;
  float tipZ = max(0.15, dot(tipRel, uCamFwd));
  vec2 tipNdc = vec2(
    (dot(tipRel, uCamRight) / tipZ) * uFocal / aspect,
    (dot(tipRel, uCamUp) / tipZ) * uFocal
  );

  vec2 deltaPx = (tipNdc - centerNdc) * 0.5 * uResolution;
  float streakLen = clamp(length(deltaPx), 1.4, 22.0);
  vec2 dirPx = length(deltaPx) > 0.001 ? normalize(deltaPx) : vec2(0.0, 1.0);
  vec2 perpPx = vec2(-dirPx.y, dirPx.x);

  // Perspective-scaled sharp ember radius + physical Circle-of-Confusion optical bokeh expansion
  float sharpPx = clamp((aParams.x / zCam) * uResolution.y * 0.43, 0.90, 3.2);
  float resScale = uResolution.y / 1080.0;
  float cocPx = (abs(zCam - uFocusDist) / max(zCam, 0.35)) * uCocScale * resScale;
  float pxRadius = sharpPx + cocPx;

  // Conserve optical energy as bokeh disc expands (bright pinpoint -> soft creamy translucent orb)
  float bokehRatio = sharpPx / max(pxRadius, 0.5);
  vBokehMix = smoothstep(0.6, 3.6, cocPx);
  vEnergyScale = mix(1.0, pow(bokehRatio, 1.35), vBokehMix);

  float halfMajor = mix(max(pxRadius, streakLen * 0.54), max(pxRadius, streakLen * 0.35), vBokehMix);
  vec2 offsetPx = dirPx * (aCorner.y * halfMajor) + perpPx * (aCorner.x * pxRadius);

  vec2 finalNdc = centerNdc + (offsetPx / uResolution) * 2.0;

  vLocal = aCorner;
  vLife = aParams.y;
  vTemp = aParams.z;
  vFlicker = aParams.w;
  vRayDist = length(rel);

  gl_Position = vec4(finalNdc, 0.0, 1.0);
}
`;

const SPARK_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vLocal;
in float vLife;
in float vTemp;
in float vFlicker;
in float vRayDist;
in float vBokehMix;
in float vEnergyScale;

uniform sampler2D uSceneTex;
uniform vec2 uResolution;
uniform float uFireGain;

out vec4 fragColor;

void main() {
  vec2 screenUv = gl_FragCoord.xy / uResolution;
  float sceneDepth = textureLod(uSceneTex, screenUv, 0.0).a;
  float occ = smoothstep(vRayDist - 0.04, vRayDist + 0.04, sceneDepth);
  if (occ <= 0.001) discard;

  float r2 = dot(vLocal, vLocal);
  if (r2 > 1.0) discard;

  // Sharp focus profile (gaussian hot core) blends smoothly into soft-ringed lens bokeh disc
  float sharpCore = exp(-r2 * 5.2);
  float sharpHalo = exp(-r2 * 2.1) * 0.35;
  float bokehDisc = (1.0 - smoothstep(0.62, 1.0, r2)) * (0.76 + 0.28 * smoothstep(0.25, 0.80, r2));

  vec3 hotCol = vec3(1.0, 0.52, 0.09);
  vec3 midCol = vec3(1.0, 0.16, 0.010);
  vec3 coolCol = vec3(0.95, 0.048, 0.002);
  vec3 col = mix(coolCol, midCol, smoothstep(0.0, 0.55, vTemp));
  col = mix(col, hotCol, smoothstep(0.55, 1.0, vTemp));

  float fade = smoothstep(0.0, 0.14, vLife) * (1.0 - smoothstep(0.55, 1.0, vLife));
  float sharpIntensity = sharpCore * 11.5 + sharpHalo * 3.0;
  float bokehIntensity = bokehDisc * 8.2;
  float shapeEnergy = mix(sharpIntensity, bokehIntensity, vBokehMix) * vEnergyScale;

  float energy = shapeEnergy * fade * vFlicker * occ * uFireGain;
  fragColor = vec4(col * energy, 0.0);
}
`;

export class SparkSystem {
  constructor(gl, maxSparks = 320) {
    this.gl = gl;
    this.maxSparks = maxSparks;
    this.activeLimit = maxSparks;
    this.program = createProgram(gl, SPARK_VERTEX_SHADER, SPARK_FRAGMENT_SHADER, 'sparks');

    this.sparks = Array.from({ length: maxSparks }, () => ({
      active: false,
      heavy: false,
      age: 0,
      maxAge: 1,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      size: 0.004,
      seed: Math.random() * 100,
      swirl: 1.0,
      jetTimer: 0.25,
    }));

    this.spawnAccumulator = 0;
    this.instanceData = new Float32Array(maxSparks * 10);

    this._initGeometry();

    for (let i = 0; i < 48; i++) {
      this._spawnOne(false, Math.random() * 0.85);
    }
  }

  _initGeometry() {
    const gl = this.gl;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);

    const quad = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    this.quadBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.instanceBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.instanceData.byteLength, gl.DYNAMIC_DRAW);

    const stride = 10 * 4;
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 0);
    gl.vertexAttribDivisor(1, 1);

    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 3 * 4);
    gl.vertexAttribDivisor(2, 1);

    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, stride, 6 * 4);
    gl.vertexAttribDivisor(3, 1);

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  setActiveLimit(count) {
    this.activeLimit = Math.min(this.maxSparks, Math.max(24, count));
  }

  burst(count = 20, boosted = false, origin) {
    let spawned = 0;
    for (let i = 0; i < this.activeLimit && spawned < count; i++) {
      if (!this.sparks[i].active) {
        this._spawnInto(this.sparks[i], boosted, 0, boosted || Math.random() < 0.35);
        if (origin) [this.sparks[i].x, this.sparks[i].y, this.sparks[i].z] = origin;
        spawned++;
      }
    }
  }

  _spawnOne(boosted = false, preAgeFrac = 0, logs = null) {
    for (let i = 0; i < this.activeLimit; i++) {
      if (!this.sparks[i].active) {
        this._spawnInto(this.sparks[i], boosted, preAgeFrac, false, logs);
        return;
      }
    }
  }

  _spawnInto(s, boosted, preAgeFrac, forceHeavy, logs = null) {
    let pickedLog = null;
    if (logs && logs.length > 0 && Math.random() < 0.72) {
      const start = Math.floor(Math.random() * logs.length);
      for (let i = 0; i < logs.length; i++) {
        const candidate = logs[(start + i) % logs.length];
        if (candidate.landed && candidate.heat > 0.25) {
          pickedLog = candidate;
          break;
        }
      }
    }

    if (pickedLog) {
      const t = 0.15 + Math.random() * 0.70;
      s.x = pickedLog.a[0] + (pickedLog.b[0] - pickedLog.a[0]) * t + (Math.random() - 0.5) * 0.04;
      s.y = pickedLog.a[1] + (pickedLog.b[1] - pickedLog.a[1]) * t + pickedLog.radius * 0.6;
      s.z = pickedLog.a[2] + (pickedLog.b[2] - pickedLog.a[2]) * t + (Math.random() - 0.5) * 0.04;
    } else {
      const angle = Math.random() * Math.PI * 2;
      const rad = Math.pow(Math.random(), 0.7) * 0.15;
      s.x = Math.cos(angle) * rad;
      s.y = 0.06 + Math.random() * 0.18;
      s.z = Math.sin(angle) * rad * 0.85 - 0.03;
    }

    s.heavy = forceHeavy || Math.random() < 0.16;
    const boostScale = boosted ? 1.48 : 1.0;

    if (s.heavy) {
      // Heavier popping wood splinter: ballistic outward arc with downward gravity
      const outAng = Math.random() * Math.PI * 2;
      const outSpd = (0.28 + Math.random() * 0.56) * boostScale;
      s.vx = Math.cos(outAng) * outSpd;
      s.vy = (0.32 + Math.random() * 0.62) * boostScale;
      s.vz = Math.sin(outAng) * outSpd * 0.85;
      s.maxAge = 0.85 + Math.random() * 1.15;
      s.size = 0.0028 + Math.pow(Math.random(), 1.8) * 0.0046;
    } else {
      // Lightweight buoyant rising micro-ember
      s.vx = (Math.random() - 0.44) * 0.32 * boostScale;
      s.vy = (0.50 + Math.random() * 0.80) * boostScale;
      s.vz = (Math.random() - 0.5) * 0.25 * boostScale;
      s.maxAge = 1.25 + Math.random() * 2.55;
      s.size = 0.0021 + Math.pow(Math.random(), 2.2) * 0.0042;
    }

    s.age = preAgeFrac * s.maxAge;
    s.seed = Math.random() * 200;
    s.swirl = (Math.random() < 0.5 ? -1 : 1) * (0.45 + Math.random() * 1.15);
    s.jetTimer = 0.14 + Math.random() * 0.42;
    s.active = true;

    if (preAgeFrac > 0) {
      s.x += s.vx * s.age + 0.09 * s.age;
      s.y += s.vy * s.age;
      s.z += s.vz * s.age;
    }
  }

  clear() {
    for (const spark of this.sparks) spark.active = false;
    this.spawnAccumulator = 0;
  }

  update(dt, time, stoke = 0, windGust = 0.35, power = 1, logs = null) {
    const clampedDt = Math.min(dt, 0.05);
    const hasFuel = !logs || logs.length > 0;
    const spawnRate = power * power * (hasFuel ? (28.0 + stoke * 62.0) : 2.5);
    this.spawnAccumulator += clampedDt * spawnRate;

    while (this.spawnAccumulator >= 1.0) {
      this._spawnOne(stoke > 0.25, 0, logs);
      this.spawnAccumulator -= 1.0;
    }

    const windX = 0.08 + (windGust - 0.35) * 0.38 + Math.sin(time * 1.43 + 1.1) * 0.05;
    const windZ = 0.02 + Math.cos(time * 0.52) * 0.03;

    let liveCount = 0;
    const buf = this.instanceData;

    for (let i = 0; i < this.activeLimit; i++) {
      const s = this.sparks[i];
      if (!s.active) continue;

      s.age += clampedDt;
      if (s.age >= s.maxAge) {
        s.active = false;
        continue;
      }

      const life01 = s.age / s.maxAge;

      if (s.heavy) {
        // Ballistic cooling splinter with air drag & gravity
        s.vx += (windX * 0.45 - s.vx * 1.2) * clampedDt;
        s.vy += (-0.98 - s.vy * 0.45) * clampedDt;
        s.vz += (windZ * 0.45 - s.vz * 1.2) * clampedDt;
        s.x += s.vx * clampedDt;
        s.y += s.vy * clampedDt;
        s.z += s.vz * clampedDt;
        // Settle softly onto hearth sand
        if (s.y < -0.028) {
          s.y = -0.028;
          s.vx *= 0.25;
          s.vy = 0;
          s.vz *= 0.25;
        }
      } else {
        // Stochastic outgassing jet micro-kicks (trapped gas escaping flying ember!)
        s.jetTimer -= clampedDt;
        if (s.jetTimer <= 0) {
          const kickAng = Math.random() * Math.PI * 2;
          const kickAmp = 0.14 + Math.random() * 0.24;
          s.vx += Math.cos(kickAng) * kickAmp;
          s.vz += Math.sin(kickAng) * kickAmp;
          s.vy += (Math.random() - 0.25) * 0.16;
          s.jetTimer = 0.16 + Math.random() * 0.48;
        }

        const phase = time * 3.5 + s.seed + s.y * 5.2;
        const turbX = Math.sin(phase) * 0.58 * s.swirl + Math.cos(phase * 1.7 + 1.1) * 0.30;
        const turbZ = Math.cos(phase * 1.13) * 0.48 * s.swirl;
        const buoyancy = (0.40 * (1.0 - life01 * 0.72)) - 0.16 * life01;

        s.vx += (windX + turbX - s.vx * 1.42) * clampedDt;
        s.vy += (buoyancy - s.vy * 0.54) * clampedDt;
        s.vz += (windZ + turbZ - s.vz * 1.42) * clampedDt;

        s.x += s.vx * clampedDt;
        s.y += s.vy * clampedDt;
        s.z += s.vz * clampedDt;
      }

      const temp01 = Math.max(0.0, 1.0 - Math.pow(life01, s.heavy ? 0.72 : 0.88));
      const flicker =
        0.60 +
        0.40 * Math.sin(time * 20.0 + s.seed * 3.7) * Math.sin(time * 11.7 + s.seed);

      const off = liveCount * 10;
      buf[off + 0] = s.x;
      buf[off + 1] = s.y;
      buf[off + 2] = s.z;
      buf[off + 3] = s.vx;
      buf[off + 4] = s.vy;
      buf[off + 5] = s.vz;
      buf[off + 6] = s.size;
      buf[off + 7] = life01;
      buf[off + 8] = temp01;
      buf[off + 9] = Math.max(0.15, flicker);

      liveCount++;
    }

    this.liveCount = liveCount;
    if (liveCount > 0) {
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, buf.subarray(0, liveCount * 10));
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
  }

  render(camera, sceneTex, width, height, fireGain) {
    if (!this.liveCount) return;

    const gl = this.gl;
    gl.useProgram(this.program.program);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sceneTex);
    gl.uniform1i(this.program.uniform('uSceneTex'), 0);

    gl.uniform2f(this.program.uniform('uResolution'), width, height);
    gl.uniform3fv(this.program.uniform('uCamPos'), camera.pos);
    gl.uniform3fv(this.program.uniform('uCamRight'), camera.right);
    gl.uniform3fv(this.program.uniform('uCamUp'), camera.up);
    gl.uniform3fv(this.program.uniform('uCamFwd'), camera.fwd);
    gl.uniform1f(this.program.uniform('uFocal'), camera.focal);
    gl.uniform1f(this.program.uniform('uFocusDist'), 2.08);
    gl.uniform1f(this.program.uniform('uCocScale'), 13.5);
    gl.uniform1f(this.program.uniform('uFireGain'), fireGain);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.liveCount);
    gl.disable(gl.BLEND);

    gl.bindVertexArray(null);
  }

  destroy() {
    const gl = this.gl;
    this.program.destroy();
    gl.deleteBuffer(this.quadBuffer);
    gl.deleteBuffer(this.instanceBuffer);
    gl.deleteVertexArray(this.vao);
  }
}
