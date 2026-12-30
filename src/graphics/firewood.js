import { LOGS, BRANCHES } from './hearth.js';

export const MAX_LOGS = 6;
const STEP = 1 / 120;
const clamp = t => Math.max(0, Math.min(t, 1));
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp = (a, b, t) => a.map((x, k) => x + (b[k] - x) * t);

const supports = [...LOGS, ...BRANCHES].map(({base, tip, radius, radii}) => ({
  a: base, b: tip, radius: radius ? Math.sqrt(radius[0] * radius[1]) : (radii[0] + radii[1]) / 2,
}));

// A rigid rod is represented by two equal masses and a length constraint.
// Distribute corrections by the contact's lever arm, so off-centre hits rotate it.
function contact(a, t, b, u, normal, depth) {
  const mobile = b?.prevA;
  const weight = t*t + (1-t)*(1-t) + (mobile ? u*u + (1-u)*(1-u) : 0);
  const point = lerp(a.a, a.b, t);
  const motion = sub(point, lerp(a.prevA, a.prevB, t));
  if (mobile) {
    const other = sub(lerp(b.a, b.b, u), lerp(b.prevA, b.prevB, u));
    for (let k = 0; k < 3; k++) motion[k] -= other[k];
  }
  const approach = dot(motion, normal);
  const tangent = motion.map((v, k) => v - normal[k] * approach);
  const grip = Math.min(1, 0.68 * depth / (Math.hypot(...tangent) + 1e-8));
  const bounce = approach < -0.45 * STEP ? -approach * 0.13 : 0;
  for (let k = 0; k < 3; k++) {
    const delta = ((depth + bounce) * normal[k] - grip * tangent[k]) / weight;
    a.a[k] += delta * (1 - t);
    a.b[k] += delta * t;
    if (mobile) {
      b.a[k] -= delta * (1 - u);
      b.b[k] -= delta * u;
    }
  }
  if (!a.landed) {
    a.landed = true;
    a.impact = point.map((v, k) => v - normal[k] * a.radius);
  }
}

// Closest pair on two finite capsule axes, including parallel and end-on hits.
function collide(a, b) {
  const x = sub(a.b, a.a), y = sub(b.b, b.a), d = sub(a.a, b.a);
  const xx = dot(x, x), yy = dot(y, y), xy = dot(x, y);
  const dx = dot(d, x), dy = dot(d, y);
  const det = xx * yy - xy * xy;
  let t = det > 1e-10 ? clamp((xy * dy - yy * dx) / det) : 0;
  const u = clamp((xy * t + dy) / yy);
  t = clamp((xy * u - dx) / xx);
  const nx = d[0] + t*x[0] - u*y[0];
  const ny = d[1] + t*x[1] - u*y[1];
  const nz = d[2] + t*x[2] - u*y[2];
  const r = a.radius + b.radius;
  const d2 = nx*nx + ny*ny + nz*nz;
  if (d2 >= r*r) return;
  const dist = Math.sqrt(d2);
  const n = dist > 1e-7 ? [nx/dist, ny/dist, nz/dist] : [0, 1, 0];
  contact(a, t, b, u, n, r - dist);
}

function integrate(p, prev) {
  for (let k = 0; k < 3; k++) {
    const x = p[k];
    p[k] += (x - prev[k]) * 0.997;
    prev[k] = x;
  }
  p[1] -= 9.81 * STEP * STEP;
}

export class Firewood {
  constructor(heightAt) {
    this.heightAt = heightAt;
    this.logs = [];
    this.accumulator = 0;
    this.sequence = 0;
    this.endsA = new Float32Array(MAX_LOGS * 4);
    this.endsB = new Float32Array(MAX_LOGS * 4);
    this.poses = new Float32Array(MAX_LOGS * 2);
  }

  add() {
    const last = this.logs.at(-1);
    if (last && last.age < 0.18) return false;
    // Clear the oldest spent fuel first when the hearth is full.
    if (this.logs.length === MAX_LOGS) this.logs.shift();
    const i = this.sequence++;
    const sign = i % 2 ? -1 : 1;
    const yaw = [0.28, -0.65, 0.88, -0.25, 0.52, -0.98][i % 6];
    const speed = [1.43, 1.07, 1.36, 1.42, 1.12, 1.48][i % 6];
    const half = 0.185 + 0.022 * Math.sin(i * 3.7);
    const end = s => [sign * 0.155 + s * half * Math.cos(yaw),
      0.98 + s * sign * 0.072, -0.42 + s * half * Math.sin(yaw)];
    const a = end(-1), b = end(1);
    const previous = (p, s) => [p[0] + sign * 0.48 * STEP,
      p[1] + (0.42 + s * sign * 0.29) * STEP, p[2] - speed * STEP];
    const radius = 0.039 + 0.004 * Math.cos(i * 2.3);
    this.logs.push({
      a, b, prevA: previous(a, -1), prevB: previous(b, 1),
      length: Math.hypot(...sub(a, b)), radius, initialRadius: radius,
      age: 0, burn: 0, roll: i * 2.4, spin: sign * 3.2, seed: i % 97 + 1,
    });
    return true;
  }

  advance(dt, onImpact) {
    this.accumulator += Math.min(dt, 0.1);
    while (this.accumulator >= STEP) {
      this.accumulator -= STEP;
      if (this.logs.length) this.step(onImpact);
    }
  }

  pack() {
    this.logs.forEach((log, i) => {
      this.endsA.set(log.a, i * 4);
      this.endsA[i * 4 + 3] = log.radius;
      this.endsB.set(log.b, i * 4);
      this.endsB[i * 4 + 3] = log.burn;
      this.poses[i * 2] = log.roll;
      this.poses[i * 2 + 1] = log.seed;
    });
  }

  step(onImpact) {
    for (const log of this.logs) {
      log.age += STEP;
      integrate(log.a, log.prevA);
      integrate(log.b, log.prevB);
      log.roll += log.spin * STEP;
      if (log.landed) {
        log.spin *= 0.91;
        const x = (log.a[0] + log.b[0]) * 0.5, z = (log.a[2] + log.b[2]) * 0.5;
        const heat = clamp(1.25 - Math.hypot(x, z) * 2.5);
        log.burn += STEP * (0.3 + 0.7 * heat) / 95;
        log.radius = log.initialRadius * Math.sqrt(Math.max(0, 1 - log.burn));
      }
    }
    for (let pass = 0; pass < 5; pass++) {
      for (let i = 0; i < this.logs.length; i++) {
        const log = this.logs[i];
        for (const support of supports) collide(log, support);
        for (let j = 0; j < i; j++) collide(log, this.logs[j]);
        for (let k = 0; k <= 4; k++) {
          const t = k * 0.25;
          const [x, y, z] = lerp(log.a, log.b, t);
          if (y > 0.16) continue;
          const coals = 0.085 * Math.sqrt(Math.max(0, 1 - (x*x + (z+0.038)**2) / 0.061));
          const floor = Math.max(this.heightAt(x, z), coals > 0 ? coals : -Infinity);
          const depth = floor + log.radius * 0.87 - y;
          if (depth > 0) contact(log, t, null, 0, [0, 1, 0], depth);
        }
        const axis = sub(log.b, log.a);
        const scale = 0.5 * (1 - log.length / Math.hypot(...axis));
        for (let k = 0; k < 3; k++) {
          log.a[k] += axis[k] * scale;
          log.b[k] -= axis[k] * scale;
        }
      }
    }
    for (const log of this.logs) {
      if (log.impact) {
        onImpact?.(log.impact);
        log.impact = null;
      }
    }
    for (let i = this.logs.length - 1; i >= 0; i--) {
      if (this.logs[i].burn >= 1) this.logs.splice(i, 1);
    }
  }
}
