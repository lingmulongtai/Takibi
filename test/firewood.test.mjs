import test from 'node:test';
import assert from 'node:assert/strict';
import { Firewood, MAX_LOGS } from '../src/graphics/firewood.js';

function run(sim, frames, fps = 60, impact) {
  for (let i = 0; i < frames; i++) sim.advance(1 / fps, impact);
}

test('gravity precedes a single off-centre impact with the hearth', () => {
  const sim = new Firewood(() => -0.04);
  const hits = [];
  const impact = p => hits.push(p);
  sim.add();
  const log = sim.logs.at(-1);
  const start = log.a[1];
  run(sim, 10, 60, impact);
  assert.ok(log.a[1] < start);
  assert.equal(log.burn, 0);
  assert.equal(hits.length, 0);
  run(sim, 120, 60, impact);
  assert.equal(hits.length, 1);
  assert.ok(hits[0][1] > 0.25);
  assert.ok(Math.abs(log.b[1] - log.a[1]) > 0.005);
  assert.ok(log.burn > 0 && log.radius < log.initialRadius);
});

test('fixed physics step gives the same trajectory across render rates', () => {
  function simulate(fps) {
    const sim = new Firewood(() => -0.03);
    sim.add();
    run(sim, fps, fps);
    sim.add();
    run(sim, fps, fps);
    return sim.logs;
  }
  assert.deepEqual(simulate(30), simulate(60));
  assert.deepEqual(simulate(120), simulate(60));
});

test('a rod comes to rest at the sampled beach height outside the hearth', () => {
  const sim = new Firewood(() => 0.035);
  sim.add();
  const log = sim.logs.at(-1);
  log.a = [1.0, 0.5, 0];
  log.b = [1.0 + log.length, 0.5, 0];
  log.prevA = [...log.a];
  log.prevB = [...log.b];
  run(sim, 120);
  for (const end of [log.a, log.b]) {
    assert.ok(Math.abs(end[1] - (0.035 + log.radius * 0.87)) < 0.001);
  }
});

test('added logs support each other and stay constrained under repeated inputs', () => {
  const sim = new Firewood(() => 0, false);
  for (let i = 0; i < 2; i++) {
    assert.ok(sim.add());
    assert.equal(sim.add(), false);
    const l = sim.logs[i];
    l.a = [1, 0.35, 0];
    l.b = [1 + l.length, 0.35, 0];
    l.prevA = [...l.a];
    l.prevB = [...l.b];
    run(sim, 60);
  }
  const [bottom, top] = sim.logs;
  assert.ok((top.a[1] + top.b[1]) / 2 > bottom.radius * 2);
  for (let i = 0; i < MAX_LOGS * 3; i++) {
    const full = sim.full;
    assert.equal(sim.add(), !full);
    run(sim, 15);
    assert.ok(sim.logs.length <= MAX_LOGS);
  }
  run(sim, 240);
  sim.pack();
  assert.ok([...sim.endsA, ...sim.endsB, ...sim.poses].every(Number.isFinite));
  for (const log of sim.logs) {
    const length = Math.hypot(...log.a.map((x, k) => x - log.b[k]));
    assert.ok(Math.abs(length - log.length) < 0.002);
  }
});

test('burnout releases the slot and lets another log enter', () => {
  const sim = new Firewood(() => -0.03);
  sim.add();
  run(sim, 120);
  const log = sim.logs.at(-1);
  log.burn = 0.99999;
  log.heat = 1;
  run(sim, 2);
  assert.ok(!sim.logs.includes(log));
  assert.ok(sim.add());
});
