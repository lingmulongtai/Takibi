import { PILE, FUELS, STONES, getStockLayout } from './hearth.js';

// Leave headroom for pieces to fracture even in a full fire.
export const MAX_LOGS = 32;
const LOAD_LIMIT = 26;
const STOCK_LOAD_LIMIT = 24;
const STEP = 1 / 120;
const clamp = t => Math.max(0, Math.min(t, 1));
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp = (a, b, t) => a.map((x, k) => x + (b[k] - x) * t);

function computeInvMass(kind, length, radius, initialRadius) {
  const safeR = Math.max(radius, initialRadius * 0.2, 0.003);
  const safeL = Math.max(length, 0.02);
  return 1 / (FUELS[kind].density * safeL * Math.PI * safeR * safeR);
}

function piece(kind, a, b, seed, radius = FUELS[kind].radius) {
  const length = Math.hypot(...sub(b, a));
  return {
    kind, a, b, prevA: [...a], prevB: [...b], length, seed,
    age: 0, roll: seed * 2.4, spin: 0, initialRadius: radius, radius,
    burn: 0, heat: 0, neighbourHeat: 0, load: 0, landed: false, fragment: false,
    stock: false, stockSlot: -1,
    settleImpact: 0, settlePoint: null,
    invMass: computeInvMass(kind, length, radius, radius),
  };
}

// A rigid rod is represented by two equal masses and a length constraint.
// Distribute corrections by the contact's lever arm, so off-centre hits rotate it.
function contact(a, t, b, u, normal, depth) {
  const ratio = b ? b.invMass / a.invMass : 0;
  const weight = t*t + (1-t)*(1-t) + ratio * (u*u + (1-u)*(1-u));
  const point = lerp(a.a, a.b, t);
  const motion = sub(point, lerp(a.prevA, a.prevB, t));
  if (b) {
    const other = sub(lerp(b.a, b.b, u), lerp(b.prevA, b.prevB, u));
    for (let k = 0; k < 3; k++) motion[k] -= other[k];
  }
  const approach = dot(motion, normal);
  const tangent = motion.map((v, k) => v - normal[k] * approach);
  const grip = Math.min(1, 0.84 * depth / (Math.hypot(...tangent) + 1e-8));
  const bounce = approach < -0.45 * STEP ? -approach * 0.13 : 0;
  for (let k = 0; k < 3; k++) {
    const delta = ((depth + bounce) * normal[k] - grip * tangent[k]) / weight;
    a.a[k] += delta * (1 - t);
    a.b[k] += delta * t;
    if (b) {
      b.a[k] -= delta * ratio * (1 - u);
      b.b[k] -= delta * ratio * u;
    }
  }
  if (b) {
    // A load near mid-span weakens a charred bridge more than one at its ends.
    a.neighbourHeat = Math.max(a.neighbourHeat, b.heat);
    b.neighbourHeat = Math.max(b.neighbourHeat, a.heat);
    const lower = normal[1] > 0 ? b : a;
    const arm = lower === b ? u : t;
    lower.load += Math.abs(normal[1]) * depth * 4 * arm * (1 - arm);
    if (!b.landed) {
      b.landed = true;
      b.impact = point.map((v, k) => v - normal[k] * a.radius);
    }
  }
  if (!a.landed) {
    a.landed = true;
    a.impact = point.map((v, k) => v - normal[k] * a.radius);
  } else if (approach < -0.58 * STEP && a.age > 0.25) {
    const strength = Math.min(1, -approach / (2.6 * STEP));
    if (strength > a.settleImpact) {
      a.settleImpact = strength;
      a.settlePoint = point.map((v, k) => v - normal[k] * a.radius);
    }
  }
}

// Closest pair on two finite capsule axes, including parallel and end-on hits.
function collide(a, b) {
  // Reject disjoint bounds before doing any closest-point arithmetic.
  const r = a.radius + b.radius;
  for (let k = 0; k < 3; k++) {
    if (Math.min(a.a[k], a.b[k]) > Math.max(b.a[k], b.b[k]) + r ||
        Math.min(b.a[k], b.b[k]) > Math.max(a.a[k], a.b[k]) + r) return;
  }
  const x = sub(a.b, a.a), y = sub(b.b, b.a), d = sub(a.a, b.a);
  const xx = dot(x, x), yy = dot(y, y), xy = dot(x, y);
  const dx = dot(d, x), dy = dot(d, y);
  const det = xx * yy - xy * xy;
  let t = det > 1e-10 ? clamp((xy * dy - yy * dx) / det) : 0;
  const u = clamp((xy * t + dy) / Math.max(yy, 1e-12));
  t = clamp((xy * u - dx) / Math.max(xx, 1e-12));
  const nx = d[0] + t*x[0] - u*y[0];
  const ny = d[1] + t*x[1] - u*y[1];
  const nz = d[2] + t*x[2] - u*y[2];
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

// Cut a burnt beam without giving its fragments a spurious separation impulse.
// Both endpoints inherit the parent velocity field, including rotation.
function fracture(log, t) {
  const gap = Math.min(log.radius / Math.max(log.length, 1e-5), Math.min(t, 1 - t) * 0.45);
  return [[0, t - gap], [t + gap, 1]].map(([lo, hi]) => {
    const part = piece(log.kind, lerp(log.a, log.b, lo), lerp(log.a, log.b, hi),
      log.seed, log.initialRadius);
    part.prevA = lerp(log.prevA, log.prevB, lo);
    part.prevB = lerp(log.prevA, log.prevB, hi);
    Object.assign(part, { fragment: true, landed: true, burn: log.burn, heat: log.heat,
      radius: log.radius, roll: log.roll, age: log.age,
      invMass: computeInvMass(log.kind, part.length, log.radius, log.initialRadius) });
    return part;
  });
}

export class Firewood {
  constructor(heightAt, lit = true, options = {}) {
    this.heightAt = heightAt;
    this.logs = [];
    this.lit = lit;
    this.power = lit ? 1 : 0;
    this.accumulator = 0;
    this.sequence = 0;
    this.stockEnabled = Boolean(options.stock);
    this.stockAspect = options.aspect || 1.6;
    this.stockCooldowns = [0, 0, 0, 0];
    this.grab = null;
    this.endsA = new Float32Array(MAX_LOGS * 4);
    this.endsB = new Float32Array(MAX_LOGS * 4);
    this.poses = new Float32Array(MAX_LOGS * 4);
    if (lit) {
      this.logs = PILE.map(([kind, a, b, radius, burn], i) => {
        const log = piece(kind, [...a], [...b], 1.1 + i * 1.3, radius);
        const liveRadius = radius * Math.sqrt(1 - burn);
        return Object.assign(log, {
          landed: true, burn, heat: 1, radius: liveRadius,
          invMass: computeInvMass(kind, log.length, liveRadius, radius),
        });
      });
      // Let gravity find a load-bearing arrangement before showing the scene.
      for (let i = 0; i < 110; i++) {
        this.solve();
        // Initial overlaps are layout corrections, not launch velocities.
        if (i < 15) for (const log of this.logs) {
          log.prevA = [...log.a];
          log.prevB = [...log.b];
        }
      }
    }
    if (this.stockEnabled) this.syncStock(true);
  }

  get activeCount() {
    let n = 0;
    for (let i = 0; i < this.logs.length; i++) if (!this.logs[i].stock) n++;
    return n;
  }

  get full() {
    if (this.stockEnabled) {
      return this.activeCount >= STOCK_LOAD_LIMIT || this.logs.length >= MAX_LOGS - 1;
    }
    return this.logs.length >= LOAD_LIMIT;
  }

  get cooling() { return this.logs.some(l => !l.stock && !l.landed && l.age < 0.18); }

  enableStock(aspect = 1.6) {
    this.stockEnabled = true;
    this.stockAspect = aspect;
    this.syncStock(true);
  }

  updateStockLayout(aspect) {
    if (!this.stockEnabled || !Number.isFinite(aspect) || aspect <= 0) return;
    const prevPortrait = this.stockAspect < 0.85;
    const nextPortrait = aspect < 0.85;
    const changed = prevPortrait !== nextPortrait || Math.abs(aspect - this.stockAspect) > 0.18;
    this.stockAspect = aspect;
    if (!changed) return;
    const slots = getStockLayout(aspect);
    for (const log of this.logs) {
      if (!log.stock || log.stockSlot < 0) continue;
      const spec = slots[log.stockSlot];
      if (!spec) continue;
      const half = log.length * 0.5;
      const dx = Math.cos(spec.yaw) * half;
      const dz = Math.sin(spec.yaw) * half;
      const ya = this._floorAt(spec.x - dx, spec.z - dz) + log.radius * 0.87;
      const yb = this._floorAt(spec.x + dx, spec.z + dz) + log.radius * 0.87;
      log.a = [spec.x - dx, ya, spec.z - dz];
      log.b = [spec.x + dx, yb, spec.z + dz];
      log.prevA = [...log.a];
      log.prevB = [...log.b];
    }
  }

  syncStock(instant = false) {
    if (!this.stockEnabled) return;
    const slots = getStockLayout(this.stockAspect);
    for (const spec of slots) {
      const present = this.logs.some(l => l.stock && l.stockSlot === spec.slot);
      if (present || this.stockCooldowns[spec.slot] > 0) continue;
      if (this.logs.length >= MAX_LOGS) break;
      // Don't spawn inside another log currently resting on the slot
      const blocked = this.logs.some(l => {
        const mx = (l.a[0] + l.b[0]) * 0.5;
        const mz = (l.a[2] + l.b[2]) * 0.5;
        return Math.hypot(mx - spec.x, mz - spec.z) < 0.15;
      });
      if (blocked) continue;
      const fuel = FUELS[spec.kind];
      const half = fuel.length * 0.5;
      const dx = Math.cos(spec.yaw) * half;
      const dz = Math.sin(spec.yaw) * half;
      const lift = instant ? 0 : 0.025;
      const ya = this._floorAt(spec.x - dx, spec.z - dz) + fuel.radius * 0.87 + lift;
      const yb = this._floorAt(spec.x + dx, spec.z + dz) + fuel.radius * 0.87 + lift;
      const seed = (this.sequence++ % 97) + 1.3 + spec.slot * 7.1;
      const log = piece(spec.kind, [spec.x - dx, ya, spec.z - dz], [spec.x + dx, yb, spec.z + dz], seed);
      log.stock = true;
      log.stockSlot = spec.slot;
      log.landed = true;
      this.logs.push(log);
    }
  }

  hasHearthFuel() {
    for (const log of this.logs) {
      if (log.stock) continue;
      const [dx, , dz] = sub(log.b, log.a);
      const t = clamp(-(dx * log.a[0] + dz * log.a[2]) / (dx * dx + dz * dz + 1e-8));
      const mx = log.a[0] + dx * t;
      const mz = log.a[2] + dz * t;
      if (Math.hypot(mx, mz) < 0.52) return true;
    }
    return false;
  }

  ignite() {
    if (this.lit || !this.hasHearthFuel()) return false;
    this.lit = true;
    this.power = 0.07;
    return true;
  }

  pick(ro, rd) {
    let best = null;
    for (let i = 0; i < this.logs.length; i++) {
      const log = this.logs[i];
      const vx = log.b[0] - log.a[0];
      const vy = log.b[1] - log.a[1];
      const vz = log.b[2] - log.a[2];
      const wx = ro[0] - log.a[0];
      const wy = ro[1] - log.a[1];
      const wz = ro[2] - log.a[2];
      const b = rd[0] * vx + rd[1] * vy + rd[2] * vz;
      const c = vx * vx + vy * vy + vz * vz;
      const d = rd[0] * wx + rd[1] * wy + rd[2] * wz;
      const e = vx * wx + vy * wy + vz * wz;
      const denom = c - b * b;
      let t = denom > 1e-8 ? clamp((e - b * d) / denom) : 0.5;
      const s = Math.max(0.1, b * t - d);
      t = clamp((b * s + e) / Math.max(c, 1e-8));
      const px = ro[0] + rd[0] * s - (log.a[0] + vx * t);
      const py = ro[1] + rd[1] * s - (log.a[1] + vy * t);
      const pz = ro[2] + rd[2] * s - (log.a[2] + vz * t);
      const dist = Math.hypot(px, py, pz);
      const hitRadius = Math.max(log.radius * 1.55, 0.040);
      if (dist <= hitRadius) {
        const score = s + (dist / hitRadius) * 0.08;
        if (!best || score < best.score) {
          best = {
            log,
            index: i,
            segT: t,
            rayT: s,
            score,
            point: [log.a[0] + vx * t, log.a[1] + vy * t, log.a[2] + vz * t],
          };
        }
      }
    }
    return best;
  }

  pickHearth(ro, rd) {
    if (rd[1] >= -0.02) return false;
    const s = (0.025 - ro[1]) / rd[1];
    if (s <= 0.1 || s > 8.0) return false;
    const x = ro[0] + rd[0] * s;
    const z = ro[2] + rd[2] * s;
    return Math.hypot(x, z + 0.038) < 0.27;
  }

  indexOf(log) {
    return log ? this.logs.indexOf(log) : -1;
  }

  startGrab(hit, ro, rd) {
    if (!hit || !this.logs.includes(hit.log)) return false;
    const log = hit.log;
    // If taking a fresh log from beach stock while the fire is full, block new additions
    // while still allowing rearrangement of existing logs in the hearth.
    if (log.stock && this.full) return false;
    if (log.stock) {
      const slot = log.stockSlot;
      log.stock = false;
      log.stockSlot = -1;
      if (slot >= 0) this.stockCooldowns[slot] = 0.85;
    }
    const axis = sub(log.b, log.a);
    const len = Math.max(Math.hypot(...axis), 1e-5);
    const yaw = Math.atan2(axis[2], axis[0]);
    const pitch = Math.asin(Math.max(-0.96, Math.min(0.96, axis[1] / len)));
    const endHold = hit.segT < 0.28 || hit.segT > 0.72;
    const grabPoint = lerp(log.a, log.b, endHold ? (hit.segT < 0.5 ? 0 : 1) : 0.5);
    this.grab = {
      log,
      segT: hit.segT,
      endHold,
      pinA: hit.segT < 0.5,
      explicitPose: !endHold,
      yaw,
      pitch,
      lift: endHold ? 0.16 : 0.09,
      target: [...grabPoint],
      prevTarget: [...grabPoint],
      targetVel: [0, 0, 0],
      age: 0,
      sparkAcc: 0,
    };
    if (ro && rd) this.moveGrab(ro, rd);
    return true;
  }

  moveGrab(ro, rd) {
    const g = this.grab;
    if (!g || !this.logs.includes(g.log)) return;
    // Intersect camera ray with an ergonomic carry plane over the hearth & foreground sand
    const planeY = g.endHold ? 0.19 : 0.14;
    const dirY = rd[1] < -0.05 ? rd[1] : -0.05;
    const s = Math.max(0.45, Math.min(3.8, (planeY - ro[1]) / dirY));
    const gx = Math.max(-1.12, Math.min(1.12, ro[0] + rd[0] * s));
    const gz = Math.max(-1.02, Math.min(0.56, ro[2] + rd[2] * s));

    // Automatically track the height of sand/coals/other logs beneath the carried piece
    let support = this._supportAt(gx, gz, g.log.radius, g.log);
    if (g.explicitPose) {
      const half = g.log.length * 0.5 * Math.cos(g.pitch);
      const rise = g.log.length * 0.5 * Math.sin(g.pitch);
      const cosY = Math.cos(g.yaw);
      const sinY = Math.sin(g.yaw);
      let centerY = support + g.log.radius + g.lift;
      for (let k = -2; k <= 2; k++) {
        const u = k * 0.5;
        const sx = gx + u * half * cosY;
        const sz = gz + u * half * sinY;
        const h = this._supportAt(sx, sz, g.log.radius, g.log);
        centerY = Math.max(centerY, h + g.log.radius + g.lift - u * rise);
      }
      g.target = [gx, Math.min(0.92, centerY), gz];
    } else {
      g.target = [gx, Math.min(0.92, support + g.log.radius + g.lift), gz];
    }
  }

  rotateGrab(deltaYaw) {
    const g = this.grab;
    if (!g || !Number.isFinite(deltaYaw)) return;
    g.explicitPose = true;
    g.yaw += deltaYaw;
  }

  tiltGrab(deltaPitch) {
    const g = this.grab;
    if (!g || !Number.isFinite(deltaPitch)) return;
    g.explicitPose = true;
    g.pitch = Math.max(-1.15, Math.min(1.15, g.pitch + deltaPitch));
  }

  liftGrab(deltaLift) {
    const g = this.grab;
    if (!g || !Number.isFinite(deltaLift)) return;
    g.lift = Math.max(0.02, Math.min(0.45, g.lift + deltaLift));
  }

  releaseGrab() {
    const g = this.grab;
    if (!g) return null;
    this.grab = null;
    const log = g.log;
    if (!this.logs.includes(log)) return null;
    // Cap release velocity so flick-tossing feels lively without launching into orbit
    const vx = Math.max(-2.6, Math.min(2.6, g.targetVel[0] * 0.55));
    const vy = Math.max(-1.6, Math.min(2.0, g.targetVel[1] * 0.40));
    const vz = Math.max(-2.6, Math.min(2.6, g.targetVel[2] * 0.55));
    log.prevA = [log.a[0] - vx * STEP, log.a[1] - vy * STEP, log.a[2] - vz * STEP];
    log.prevB = [log.b[0] - vx * STEP, log.b[1] - vy * STEP, log.b[2] - vz * STEP];
    const minY = Math.min(log.a[1], log.b[1]);
    const floor = this._floorAt((log.a[0] + log.b[0]) * 0.5, (log.a[2] + log.b[2]) * 0.5);
    if (minY > floor + log.radius + 0.045) {
      log.landed = false;
    }
    return log;
  }

  _floorAt(x, z) {
    const coals = 0.050 * Math.sqrt(Math.max(0, 1 - (x * x + (z + 0.038) ** 2) / 0.061));
    let stoneTop = -Infinity;
    for (let s = 0; s < STONES.length; s++) {
      const { center, radii } = STONES[s];
      const sx = (x - center[0]) / radii[0];
      const sz = (z - center[2]) / radii[2];
      const sr2 = sx * sx + sz * sz;
      if (sr2 < 1) {
        stoneTop = Math.max(stoneTop, center[1] + radii[1] * Math.sqrt(1 - sr2));
      }
    }
    return Math.max(this.heightAt(x, z), coals > 0 ? coals : -Infinity, stoneTop);
  }

  _supportAt(x, z, padRadius, exclude = null) {
    let y = this._floorAt(x, z);
    for (let i = 0; i < this.logs.length; i++) {
      const l = this.logs[i];
      if (l === exclude) continue;
      const dx = l.b[0] - l.a[0];
      const dz = l.b[2] - l.a[2];
      const len2 = dx * dx + dz * dz;
      const t = len2 > 1e-8 ? clamp(((x - l.a[0]) * dx + (z - l.a[2]) * dz) / len2) : 0.5;
      const cx = l.a[0] + dx * t;
      const cz = l.a[2] + dz * t;
      const dist = Math.hypot(x - cx, z - cz);
      const reach = l.radius + padRadius;
      if (dist < reach) {
        const cy = l.a[1] + (l.b[1] - l.a[1]) * t;
        const arc = Math.sqrt(Math.max(0, reach * reach - dist * dist));
        y = Math.max(y, cy + arc - padRadius);
      }
    }
    return y;
  }

  add(kind = 'pine', placement) {
    if (this.full || this.cooling) return false;
    const species = Object.prototype.hasOwnProperty.call(FUELS, kind) ? kind : 'pine';
    const fuel = FUELS[species];
    const i = this.sequence++;
    const sign = i % 2 ? -1 : 1;
    const rawYaw = placement?.yaw;
    const yaw = Number.isFinite(rawYaw) ? rawYaw : [0.28, -0.65, 0.88, -0.25, 0.52, -0.98][i % 6];
    const speed = [1.43, 1.07, 1.36, 1.42, 1.12, 1.48][i % 6];
    const rawPitch = placement?.pitch;
    const pitch = Number.isFinite(rawPitch) ? Math.max(-1.3, Math.min(1.3, rawPitch)) : 0;
    const rise = fuel.length * 0.5 * Math.sin(pitch);
    const half = fuel.length * (placement ? 0.5 * Math.cos(pitch) : 0.47 + 0.04 * Math.sin(i * 3.7));
    let end;
    if (placement) {
      const px = Number.isFinite(placement.x) ? placement.x : 0;
      const pz = Number.isFinite(placement.z) ? placement.z : 0;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      // Sample support heights along the beam so inclined logs rest against
      // existing timber while their lower end sits just above the beach.
      let centerY = -Infinity;
      for (let k = -2; k <= 2; k++) {
        const s = k * 0.5;
        const sx = px + s * half * cosY;
        const sz = pz + s * half * sinY;
        const support = this._supportAt(sx, sz, fuel.radius);
        const clearance = Math.abs(pitch) > 0.02 ? 0.016 : 0.032;
        centerY = Math.max(centerY, support + fuel.radius + clearance - s * rise);
      }
      end = s => [px + s * half * cosY, centerY + s * rise, pz + s * half * sinY];
    } else {
      const top = this.logs.reduce((y, l) => Math.max(y, Math.max(l.a[1], l.b[1]) + l.radius), 0.09);
      end = s => [sign * 0.155 + s * half * Math.cos(yaw), Math.max(0.98, top + 0.18) + s * sign * 0.072,
        -0.42 + s * half * Math.sin(yaw)];
    }
    const log = piece(species, end(-1), end(1), i % 97 + 1);
    if (!placement) {
      const previous = (p, s) => [p[0] + sign * 0.48 * STEP,
        p[1] + (0.42 + s * sign * 0.29) * STEP, p[2] - speed * STEP];
      log.prevA = previous(log.a, -1);
      log.prevB = previous(log.b, 1);
      log.spin = sign * 3.2;
    }
    this.logs.push(log);
    return true;
  }

  advance(dt, onImpact, onWoodSound) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    this.accumulator += Math.min(dt, 0.1);
    while (this.accumulator >= STEP) {
      this.accumulator -= STEP;
      this.step(onImpact, onWoodSound);
    }
  }

  pack() {
    const count = Math.min(this.logs.length, MAX_LOGS);
    for (let i = 0; i < count; i++) {
      const log = this.logs[i];
      this.endsA.set(log.a, i * 4);
      this.endsA[i * 4 + 3] = log.radius;
      this.endsB.set(log.b, i * 4);
      this.endsB[i * 4 + 3] = log.burn;
      this.poses.set([log.roll, log.seed, FUELS[log.kind].material, log.heat], i * 4);
    }
  }

  solve() {
    const g = this.grab;
    if (g && !this.logs.includes(g.log)) this.grab = null;
    const grabbed = this.grab;
    if (grabbed) {
      grabbed.age += STEP;
      for (let k = 0; k < 3; k++) {
        const instVel = (grabbed.target[k] - grabbed.prevTarget[k]) / STEP;
        grabbed.targetVel[k] += (instVel - grabbed.targetVel[k]) * 0.22;
        grabbed.prevTarget[k] = grabbed.target[k];
      }
    }
    for (const log of this.logs) {
      log.load = 0;
      log.neighbourHeat = 0;
      integrate(log.a, log.prevA);
      integrate(log.b, log.prevB);
      if (grabbed && log === grabbed.log) {
        // Cancel gravity on held endpoints so carried timber hovers steadily in hand
        if (grabbed.explicitPose) {
          log.a[1] += 9.81 * STEP * STEP;
          log.b[1] += 9.81 * STEP * STEP;
        } else if (grabbed.pinA) {
          log.a[1] += 9.81 * STEP * STEP;
        } else {
          log.b[1] += 9.81 * STEP * STEP;
        }
      }
    }
    for (let pass = 0; pass < 5; pass++) {
      if (grabbed) {
        const log = grabbed.log;
        if (grabbed.explicitPose) {
          const half = log.length * 0.5 * Math.cos(grabbed.pitch);
          const rise = log.length * 0.5 * Math.sin(grabbed.pitch);
          const dx = half * Math.cos(grabbed.yaw);
          const dz = half * Math.sin(grabbed.yaw);
          const desA = [grabbed.target[0] - dx, grabbed.target[1] - rise, grabbed.target[2] - dz];
          const desB = [grabbed.target[0] + dx, grabbed.target[1] + rise, grabbed.target[2] + dz];
          for (let k = 0; k < 3; k++) {
            log.a[k] += (desA[k] - log.a[k]) * 0.34;
            log.b[k] += (desB[k] - log.b[k]) * 0.34;
            log.prevA[k] = log.a[k] - (log.a[k] - log.prevA[k]) * 0.72;
            log.prevB[k] = log.b[k] - (log.b[k] - log.prevB[k]) * 0.72;
          }
        } else {
          // End-hold: guide the pinched end while the far end hangs naturally by gravity
          const held = grabbed.pinA ? log.a : log.b;
          const heldPrev = grabbed.pinA ? log.prevA : log.prevB;
          for (let k = 0; k < 3; k++) {
            held[k] += (grabbed.target[k] - held[k]) * 0.38;
            heldPrev[k] = held[k] - (held[k] - heldPrev[k]) * 0.70;
          }
        }
      }
      for (let i = 0; i < this.logs.length; i++) {
        const log = this.logs[i];
        for (let j = 0; j < i; j++) collide(log, this.logs[j]);
        for (let k = 0; k <= 4; k++) {
          const t = k * 0.25;
          const y = log.a[1] + t * (log.b[1] - log.a[1]);
          const x = log.a[0] + t * (log.b[0] - log.a[0]);
          const z = log.a[2] + t * (log.b[2] - log.a[2]);
          const floor = this._floorAt(x, z);
          const depth = floor + log.radius * 0.87 - y;
          if (depth > 0) contact(log, t, null, 0, [0, 1, 0], depth);
        }
        const axis = sub(log.b, log.a);
        const axisLen = Math.hypot(...axis);
        if (axisLen > 1e-8) {
          const scale = 0.5 * (1 - log.length / axisLen);
          for (let k = 0; k < 3; k++) {
            log.a[k] += axis[k] * scale;
            log.b[k] -= axis[k] * scale;
          }
        }
      }
    }
  }

  step(onImpact, onWoodSound) {
    this.solve();
    if (this.stockEnabled) {
      for (let s = 0; s < this.stockCooldowns.length; s++) {
        if (this.stockCooldowns[s] > 0) this.stockCooldowns[s] = Math.max(0, this.stockCooldowns[s] - STEP);
      }
      this.syncStock(false);
    }
    if (this.grab && this.lit && this.grab.log.heat > 0.22) {
      const speed = Math.hypot(...this.grab.targetVel);
      if (speed > 0.22) {
        this.grab.sparkAcc += STEP * Math.min(10, speed * 5.0);
        if (this.grab.sparkAcc >= 1) {
          this.grab.sparkAcc -= 1;
          const mid = lerp(this.grab.log.a, this.grab.log.b, 0.5);
          onWoodSound?.('poke', Math.min(1, speed * 0.5), mid);
        }
      }
    }
    let output = 0;
    for (let i = this.logs.length - 1; i >= 0; i--) {
      const log = this.logs[i];
      if (log.stock) continue;
      log.age += STEP;
      log.roll += log.spin * STEP;
      if (log.landed) log.spin *= 0.91;
      if (log.impact) {
        if (this.lit) onImpact?.(log.impact, 'land');
        else onWoodSound?.('place', 0.85, log.impact);
        log.impact = null;
      }
      if (log.settleImpact > 0) {
        onWoodSound?.('settle', log.settleImpact, log.settlePoint);
        log.settleImpact = 0;
        log.settlePoint = null;
      }
      if (!this.lit || !log.landed) continue;

      const fuel = FUELS[log.kind];
      // Project the ember bed centre onto the beam to locate the hottest span.
      const [dx, , dz] = sub(log.b, log.a);
      const t = clamp(-(dx * log.a[0] + dz * log.a[2]) / (dx * dx + dz * dz + 1e-8));
      const hot = lerp(log.a, log.b, t);
      const exposure = clamp(1.36 - Math.hypot(hot[0], hot[2]) * 3.1 - Math.max(0, hot[1] - 0.34));
      const conducted = Math.max(0, log.neighbourHeat - log.heat) * 0.58;
      const radiation = exposure * (0.54 + 0.75 * this.power);
      log.heat = clamp(log.heat + STEP * ((radiation + conducted) / fuel.ignition -
        (1 - exposure) * 0.045));
      const flame = clamp((log.heat - 0.24) * 1.6);
      output += exposure * flame * Math.min(1, log.length / 0.32) * clamp((1 - log.burn) * 3);
      log.burn += STEP * flame * (0.34 + 0.66 * exposure) / fuel.duration;
      if (log.burn >= 1) {
        if (this.grab && this.grab.log === log) this.grab = null;
        this.logs.splice(i, 1);
        continue;
      }
      log.radius = log.initialRadius * Math.sqrt(1 - log.burn);
      log.invMass = computeInvMass(log.kind, log.length, log.radius, log.initialRadius);
      const weakness = log.burn + 0.16 * clamp(log.load / 0.0015);
      if (!log.fragment && (!this.grab || this.grab.log !== log) && log.length > 0.22 && weakness > 0.74 && this.logs.length < MAX_LOGS) {
        const cut = Math.max(0.32, Math.min(t, 0.68));
        this.logs.splice(i, 1, ...fracture(log, cut));
        onImpact?.(lerp(log.a, log.b, cut), 'break');
      }
    }
    // Keep a small bed of embers available to relight fresh wood.
    const target = this.lit ? 0.14 + 0.86 * (1 - Math.exp(-output * 0.68)) : 0;
    this.power += (target - this.power) * STEP * (target > this.power ? 1.8 : 0.54);
  }
}
