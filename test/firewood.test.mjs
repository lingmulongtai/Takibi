import test from 'node:test';
import assert from 'node:assert/strict';
import { FUELS, PILE, STONES } from '../src/graphics/hearth.js';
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

const center = { x: 0, z: 0, yaw: 0 };

test('the initial structure breaks under load, settles and burns down without input', () => {
  const sim = new Firewood(() => -0.018);
  const peak = () => Math.max(0, ...sim.logs.flatMap(l => [l.a[1], l.b[1]]));
  const height = peak();
  assert.equal(sim.logs.length, PILE.length);
  assert.ok(height > 0.3);
  const breaks = [];
  run(sim, 60 * 25, 60, (p, event) => {
    assert.equal(event, 'break');
    assert.ok(p.every(Number.isFinite));
    breaks.push(p);
  });
  assert.ok(breaks.length > 0);
  assert.ok(sim.logs.some(l => l.fragment));
  assert.ok(peak() < height * 0.85);
  run(sim, 60 * 160);
  assert.ok(peak() < 0.08);
  assert.ok(sim.power < 0.2);
  assert.ok(sim.add('pine', center));
  run(sim, 60 * 6);
  assert.ok(sim.power > 0.45);
});

test('a cold layout keeps its fuel until ignition and honours placement angles', () => {
  const sim = new Firewood(() => -0.018, false);
  assert.equal(sim.ignite(), false);
  sim.add('oak', { x: 0.08, z: -0.04, yaw: Math.PI / 2, pitch: Math.PI / 6 });
  const beam = sim.logs[0];
  assert.ok(Math.abs(beam.b[1] - beam.a[1] - FUELS.oak.length / 2) < 1e-7);
  assert.ok(Math.abs(beam.a[0] - 0.08) < 1e-7);
  assert.ok(beam.a[2] < beam.b[2]);
  run(sim, 600, 60, () => assert.fail('no fire effects during placement'));
  assert.equal(beam.heat, 0);
  assert.equal(beam.burn, 0);
  assert.equal(sim.power, 0);
  assert.ok(sim.ignite());
  assert.equal(sim.ignite(), false);
  run(sim, 480);
  assert.ok(beam.burn > 0);
  assert.ok(sim.power > 0.4);
});

test('fuel selection changes mass, ignition delay and consumption rate', () => {
  const times = [];
  const masses = [];
  const burned = [];
  for (const kind of ['twig', 'pine', 'oak', 'round']) {
    const sim = new Firewood(() => -0.018, false);
    sim.add(kind, center);
    run(sim, 30);
    sim.ignite();
    const log = sim.logs[0];
    masses.push(1 / log.invMass);
    let first = Infinity;
    for (let frame = 0; frame < 600; frame++) {
      sim.advance(1 / 60);
      if (log.burn > 0) first = Math.min(first, frame);
    }
    assert.ok(Number.isFinite(first));
    times.push(first);
    burned.push(log.burn);
  }
  for (let i = 1; i < times.length; i++) {
    assert.ok(masses[i] > masses[i - 1]);
    assert.ok(times[i] > times[i - 1]);
    assert.ok(burned[i] < burned[i - 1]);
  }
});

test('the pile accepts more than six additions and never evicts a live piece', () => {
  const sim = new Firewood(() => -0.018);
  const original = [...sim.logs];
  let accepted = 0;
  while (!sim.full && accepted < MAX_LOGS) {
    assert.ok(sim.add('pine'));
    accepted++;
    run(sim, 15);
  }
  assert.ok(accepted > 6);
  assert.ok(sim.full);
  assert.equal(sim.add('round'), false);
  assert.ok(original.every(l => sim.logs.includes(l)));
  assert.ok(sim.logs.length < MAX_LOGS);
  run(sim, 60 * 28);
  assert.ok(sim.logs.length <= MAX_LOGS);
  sim.pack();
  assert.ok([...sim.endsA, ...sim.endsB, ...sim.poses].every(Number.isFinite));
});

test('heavy logs settle on elevated terrain without tunneling and unknown fuel falls back safely', () => {
  const sim = new Firewood(() => 0.20, false);
  assert.ok(sim.add('unknown-fuel', { x: 0.9, z: 0, yaw: 0, pitch: 0 }));
  assert.equal(sim.logs[0].kind, 'pine');
  run(sim, 30);
  assert.ok(sim.add('round', { x: 1.7, z: 0, yaw: 0, pitch: 0 }));
  const heavy = sim.logs[1];
  run(sim, 150);
  const expected = 0.20 + heavy.radius * 0.87;
  for (const end of [heavy.a, heavy.b]) {
    assert.ok(Math.abs(end[1] - expected) < 0.002, `expected ${expected}, got ${end[1]}`);
  }
  sim.pack();
  assert.ok([...sim.endsA, ...sim.endsB, ...sim.poses].every(Number.isFinite));
});

test('invMass grows finitely during extreme burn, stones support logs and cold knocks stay separate from fire impacts', () => {
  const sim = new Firewood(() => -0.04, false);
  const woodEvents = [];
  const stone = STONES[0];
  assert.ok(sim.add('pine', { x: stone.center[0], z: stone.center[2], yaw: 0, pitch: 0 }));
  const resting = sim.logs[0];
  const initialInvMass = resting.invMass;
  for (let i = 0; i < 120; i++) {
    sim.advance(1 / 60, () => assert.fail('unlit placement must not trigger fire impact'), (kind, str) => {
      woodEvents.push({ kind, str });
    });
  }
  assert.ok(woodEvents.some(e => e.kind === 'place'));
  const stoneTop = stone.center[1] + stone.radii[1];
  const midY = (resting.a[1] + resting.b[1]) * 0.5;
  assert.ok(midY >= stoneTop + resting.radius * 0.80, `expected log on stone (${stoneTop}), got ${midY}`);

  // Extreme burn updates invMass finitely without divergence.
  assert.ok(sim.ignite());
  resting.heat = 1;
  resting.burn = 0.9999;
  run(sim, 1);
  if (sim.logs.includes(resting)) {
    assert.ok(Number.isFinite(resting.invMass));
    assert.ok(resting.invMass > initialInvMass);
    assert.ok(resting.invMass < initialInvMass * 30);
  }
});

test('inclined placement leans against existing logs, arbitrary terrain height settles cleanly and invalid inputs stay safe', () => {
  const leanSim = new Firewood(() => -0.018, false);
  assert.ok(leanSim.add('round', { x: 0, z: 0, yaw: Math.PI / 2, pitch: 0 }));
  run(leanSim, 60);
  assert.ok(leanSim.add('oak', { x: -0.18, z: 0, yaw: 0, pitch: Math.PI / 5 }));
  run(leanSim, 120);
  const leaned = leanSim.logs[1];
  const pitchDeg = Math.asin((leaned.b[1] - leaned.a[1]) / leaned.length) * 180 / Math.PI;
  assert.ok(pitchDeg > 18, `expected inclined log to keep leaning (>18 deg), got ${pitchDeg.toFixed(1)}`);

  // Arbitrary high elevation (well above 0.30 m) must settle without bouncing or tunneling.
  const highSim = new Firewood(() => 1.5, false);
  assert.ok(highSim.add('round', { x: NaN, z: Infinity, yaw: NaN, pitch: NaN }));
  run(highSim, 150);
  const log = highSim.logs[0];
  const expectedY = 1.5 + log.radius * 0.87;
  for (const end of [log.a, log.b]) {
    assert.ok(Math.abs(end[1] - expectedY) < 0.002, `expected ${expectedY}, got ${end[1]}`);
  }
  highSim.advance(NaN);
  highSim.advance(-1);
  highSim.advance(0);
  highSim.pack();
  assert.ok([...highSim.endsA, ...highSim.endsB, ...highSim.poses].every(Number.isFinite));

  // Collapse re-impacts report finite contact coordinates for sparks/sound.
  const collapseSim = new Firewood(() => -0.018, true);
  const settlePoints = [];
  for (let i = 0; i < 60 * 35; i++) {
    collapseSim.advance(1 / 60, null, (kind, str, pt) => {
      if (kind === 'settle' && pt) settlePoints.push({ str, pt });
    });
  }
  assert.ok(settlePoints.length > 0, 'expected collapse settle re-impacts with coordinates');
  assert.ok(settlePoints.every(({ str, pt }) => Number.isFinite(str) && pt.length === 3 && pt.every(Number.isFinite)));
});

test('foreground stock logs can be picked by 3D ray, carried, rotated, leaned by end-hold, replenished and lit', () => {
  const sim = new Firewood(() => -0.02, false, { stock: true, aspect: 1.6 });
  assert.equal(sim.logs.length, 4);
  assert.equal(sim.hasHearthFuel(), false);
  assert.equal(sim.ignite(), false);

  // Pick the first stock log using a downward ray from camera towards its center
  const targetLog = sim.logs[1]; // pine
  const mid = [
    (targetLog.a[0] + targetLog.b[0]) * 0.5,
    (targetLog.a[1] + targetLog.b[1]) * 0.5,
    (targetLog.a[2] + targetLog.b[2]) * 0.5,
  ];
  const ro = [0, 0.72, -2.06];
  const dirLen = Math.hypot(mid[0] - ro[0], mid[1] - ro[1], mid[2] - ro[2]);
  const rd = [(mid[0] - ro[0]) / dirLen, (mid[1] - ro[1]) / dirLen, (mid[2] - ro[2]) / dirLen];
  const hit = sim.pick(ro, rd);
  assert.ok(hit && hit.log === targetLog);
  assert.ok(sim.startGrab(hit, ro, rd));

  // Carry it into the hearth center and rotate it 90 degrees
  const toCenter = [0 - ro[0], 0.14 - ro[1], 0 - ro[2]];
  const cLen = Math.hypot(...toCenter);
  const rdCenter = toCenter.map(v => v / cLen);
  sim.moveGrab(ro, rdCenter);
  sim.rotateGrab(Math.PI / 2);
  run(sim, 30);
  sim.releaseGrab();
  run(sim, 90);

  // Carried log is now in the hearth and stock slot replenished back to 4 stock logs
  assert.ok(sim.hasHearthFuel());
  assert.equal(sim.logs.filter(l => l.stock).length, 4);
  assert.equal(sim.logs.length, 5);

  // Pick an oak stock log near its end (segT < 0.25) to verify end-hold hanging behavior
  const oakStock = sim.logs.find(l => l.stock && l.kind === 'oak');
  const endPt = [
    oakStock.a[0] * 0.9 + oakStock.b[0] * 0.1,
    oakStock.a[1] * 0.9 + oakStock.b[1] * 0.1,
    oakStock.a[2] * 0.9 + oakStock.b[2] * 0.1,
  ];
  const eLen = Math.hypot(endPt[0] - ro[0], endPt[1] - ro[1], endPt[2] - ro[2]);
  const rdEnd = [(endPt[0] - ro[0]) / eLen, (endPt[1] - ro[1]) / eLen, (endPt[2] - ro[2]) / eLen];
  const endHit = sim.pick(ro, rdEnd);
  assert.ok(endHit && endHit.log === oakStock);
  assert.ok(sim.startGrab(endHit, ro, rdEnd));
  assert.equal(sim.grab.endHold, true);
  sim.moveGrab(ro, rdCenter);
  run(sim, 40);
  // While holding one end lifted, the log should hang at an inclined angle
  const hangDiff = Math.abs(oakStock.b[1] - oakStock.a[1]);
  assert.ok(hangDiff > 0.04, `expected hanging end-hold inclination, got ${hangDiff}`);
  sim.releaseGrab();
  run(sim, 60);

  // Hearth pick & ignition works once wood is in the hearth
  const hDir = [0 - ro[0], 0.025 - ro[1], -0.038 - ro[2]];
  const hLen = Math.hypot(...hDir);
  assert.equal(sim.pickHearth(ro, hDir.map(v => v / hLen)), true);
  assert.equal(sim.ignite(), true);
});
