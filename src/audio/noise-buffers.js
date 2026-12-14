/**
 * Procedural Web Audio buffer generators for seamless infinite noise beds,
 * physically modeled wood-fracture / steam-cavity / settling-coal impulses,
 * and a true-stereo outdoor coastal beach early-reflection impulse response.
 */

function crossfadeLoop(data, fadeSamples) {
  const len = data.length;
  for (let i = 0; i < fadeSamples; i++) {
    const t = i / fadeSamples;
    const wOut = Math.cos(t * Math.PI * 0.5);
    const wIn = Math.sin(t * Math.PI * 0.5);
    data[i] = data[i] * wIn + data[len - fadeSamples + i] * wOut;
  }
}

export function createBrownNoiseBuffer(ctx, durationSec = 10) {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * durationSec);
  const buffer = ctx.createBuffer(2, length, sampleRate);
  const fadeSamples = Math.floor(sampleRate * 0.35);

  for (let ch = 0; ch < 2; ch++) {
    const out = buffer.getChannelData(ch);
    let last = 0;
    let maxAbs = 0;

    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.022 * white) / 1.022;
      out[i] = last;
      const a = Math.abs(last);
      if (a > maxAbs) maxAbs = a;
    }

    const norm = maxAbs > 0 ? 0.85 / maxAbs : 1;
    for (let i = 0; i < length; i++) out[i] *= norm;
    crossfadeLoop(out, fadeSamples);
  }

  return buffer;
}

export function createPinkNoiseBuffer(ctx, durationSec = 12) {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * durationSec);
  const buffer = ctx.createBuffer(2, length, sampleRate);
  const fadeSamples = Math.floor(sampleRate * 0.4);

  for (let ch = 0; ch < 2; ch++) {
    const out = buffer.getChannelData(ch);
    let b0 = 0,
      b1 = 0,
      b2 = 0,
      b3 = 0,
      b4 = 0,
      b5 = 0,
      b6 = 0;
    let maxAbs = 0;

    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
      b6 = white * 0.115926;
      out[i] = pink;
      const a = Math.abs(pink);
      if (a > maxAbs) maxAbs = a;
    }

    const norm = maxAbs > 0 ? 0.82 / maxAbs : 1;
    for (let i = 0; i < length; i++) out[i] *= norm;
    crossfadeLoop(out, fadeSamples);
  }

  return buffer;
}

/**
 * Physically modeled wood-combustion micro-impulses (zero pure-sine pings!):
 * - `ticks` (14): sub-ms bipolar N-wave acoustic shockwave + high porous char snap
 * - `crackles` (14): fast pitch-chirped cavity rupture + micro-splinter cascade + steam hiss tail
 * - `pops` (10): orthotropic driftwood fiber fracture with soft tanh saturation + escaping flame flare
 * - `coals` (8): delicate hollow settling charcoal clinks ("カラッ / コトッ")
 */
export function createCrackleImpulsePool(ctx) {
  const sr = ctx.sampleRate;
  const ticks = [];
  const crackles = [];
  const pops = [];
  const coals = [];

  // 14 delicate porous char ticks (bipolar N-wave shock + crisp broadband micro-burst)
  for (let k = 0; k < 14; k++) {
    const dur = 0.004 + Math.random() * 0.005;
    const len = Math.max(48, Math.floor(sr * dur));
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    const polarity = Math.random() < 0.5 ? 1 : -1;
    const nWidth = 2 + Math.floor(Math.random() * 3);
    const fModal = 3200 + Math.random() * 4800;
    const decay = 580 + Math.random() * 680;
    let lp = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      // Asymmetric bipolar N-wave pressure shock
      let shock = 0;
      if (i < nWidth) {
        shock = polarity * (1.0 - i / nWidth);
      } else if (i < nWidth * 2) {
        shock = -polarity * 0.72 * (1.0 - (i - nWidth) / nWidth);
      }
      const white = Math.random() * 2 - 1;
      lp = lp * 0.42 + white * 0.58;
      const chirp = Math.sin(2 * Math.PI * (fModal * (1.0 - t * 28.0)) * t) * 0.35;
      const burst = (lp * 0.78 + chirp) * Math.exp(-t * decay);
      d[i] = Math.tanh((shock * 0.85 + burst * 0.72) * 1.1) * 0.82;
    }
    ticks.push(buf);
  }

  // 14 pitch-chirped steam/resin cavity ruptures + stochastic micro-splinters + hiss tail
  for (let k = 0; k < 14; k++) {
    const dur = 0.018 + Math.random() * 0.026;
    const len = Math.floor(sr * dur);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    const fStart = 2100 + Math.random() * 2800;
    const fEnd = fStart * (0.58 + Math.random() * 0.14);
    const decay = 190 + Math.random() * 190;
    const polarity = Math.random() < 0.5 ? 1 : -1;

    // 3-5 staggered sub-fractures inside splintering wood cell wall
    const subCount = 3 + Math.floor(Math.random() * 3);
    const subOffsets = [];
    for (let s = 0; s < subCount; s++) {
      subOffsets.push({
        idx: Math.floor(sr * (0.0004 + s * (0.0012 + Math.random() * 0.0022))),
        amp: (0.42 + Math.random() * 0.58) * Math.pow(0.76, s),
      });
    }

    let phase = 0;
    let prevNoise = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const chirpT = Math.min(1, t / 0.006);
      const instFreq = fStart + (fEnd - fStart) * (1.0 - Math.exp(-chirpT * 3.5));
      phase += (2 * Math.PI * instFreq) / sr;

      let shock = 0;
      for (let s = 0; s < subOffsets.length; s++) {
        const dtS = i - subOffsets[s].idx;
        if (dtS >= 0 && dtS < 18) {
          shock += polarity * (dtS < 4 ? 1.0 : -0.45) * Math.exp(-dtS * 0.35) * subOffsets[s].amp;
        }
      }

      const white = Math.random() * 2 - 1;
      const hpNoise = white - prevNoise * 0.72;
      prevNoise = white;

      const cavity = Math.sin(phase) * 0.42 + Math.sin(phase * 1.67 + 0.5) * 0.22;
      const bodyEnv = Math.exp(-t * decay);
      const steamTail = hpNoise * Math.exp(-t * (65 + Math.random() * 55)) * 0.34;
      d[i] = Math.tanh((shock * 0.78 + (cavity + hpNoise * 0.52) * bodyEnv + steamTail) * 1.15) * 0.78;
    }
    crackles.push(buf);
  }

  // 10 deep orthotropic driftwood fiber fractures ("バキッ / ポキッ") + escaping gas flare
  for (let k = 0; k < 10; k++) {
    const dur = 0.036 + Math.random() * 0.042;
    const len = Math.floor(sr * dur);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    const fLow = 185 + Math.random() * 240;
    const fMid = 720 + Math.random() * 820;
    const fHigh = 2400 + Math.random() * 1700;
    const decay = 78 + Math.random() * 68;
    const echo1 = Math.floor(sr * (0.0018 + Math.random() * 0.0038));
    const echo2 = Math.floor(sr * (0.0055 + Math.random() * 0.0065));

    let phLow = 0;
    let phMid = 0;
    let lpFlare = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const chirpDrop = 1.0 - 0.24 * (1.0 - Math.exp(-t * 140));
      phLow += (2 * Math.PI * fLow * chirpDrop) / sr;
      phMid += (2 * Math.PI * fMid * chirpDrop) / sr;

      const snap0 = Math.exp(-t * 920) * (Math.random() * 0.55 + 0.65);
      const snap1 = i >= echo1 ? Math.exp(-((i - echo1) / sr) * 860) * 0.58 : 0;
      const snap2 = i >= echo2 ? Math.exp(-((i - echo2) / sr) * 940) * 0.34 : 0;

      const bodyEnv = Math.exp(-t * decay);
      const beamModes =
        Math.sin(phLow) * 0.56 +
        Math.sin(phMid + 0.7) * 0.36 +
        Math.sin(2 * Math.PI * fHigh * t + 1.4) * 0.16 * Math.exp(-t * 210);

      const white = Math.random() * 2 - 1;
      lpFlare = lpFlare * 0.65 + white * 0.35;
      const gasFlare = lpFlare * Math.exp(-Math.max(0, t - 0.004) * 34) * 0.32;

      const raw = (snap0 * 0.72 + snap1 * 0.50 + snap2 * 0.35) * (Math.random() < 0.12 ? -1 : 1)
        + (beamModes + white * Math.exp(-t * 180) * 0.40) * bodyEnv
        + gasFlare;
      d[i] = Math.tanh(raw * 1.15) * 0.74;
    }
    pops.push(buf);
  }

  // 8 delicate porous carbon settling clinks ("炭が崩れる音: カラッ / コトッ")
  for (let k = 0; k < 8; k++) {
    const dur = 0.032 + Math.random() * 0.035;
    const len = Math.floor(sr * dur);
    const buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    const clinkCount = 2 + Math.floor(Math.random() * 3);
    const clinks = [];
    let cursor = 0;
    for (let c = 0; c < clinkCount; c++) {
      clinks.push({
        start: Math.floor(cursor * sr),
        f1: 1150 + Math.random() * 1650,
        f2: 2400 + Math.random() * 2200,
        decay: 170 + Math.random() * 140,
        amp: (0.45 + Math.random() * 0.45) * Math.pow(0.75, c),
      });
      cursor += 0.005 + Math.random() * 0.011;
    }

    for (let i = 0; i < len; i++) {
      let sum = 0;
      for (let c = 0; c < clinks.length; c++) {
        const cl = clinks[c];
        if (i < cl.start) continue;
        const t = (i - cl.start) / sr;
        const env = Math.exp(-t * cl.decay);
        const strike = (i - cl.start < 4) ? (Math.random() * 2 - 1) * 0.6 : 0;
        const tone =
          Math.sin(2 * Math.PI * cl.f1 * t) * 0.55 +
          Math.sin(2 * Math.PI * cl.f2 * t + 0.9) * 0.32 +
          (Math.random() * 2 - 1) * 0.22;
        sum += (strike + tone * env) * cl.amp;
      }
      d[i] = Math.tanh(sum * 0.9) * 0.58;
    }
    coals.push(buf);
  }

  return { ticks, crackles, pops, coals };
}

/**
 * Synthesizes a 0.46s true-stereo outdoor coastal beach impulse response:
 * - Immediate dry sand-ground early reflections (1.7ms, 3.3ms, 5.8ms)
 * - Campfire log-stack micro-scatter (9ms .. 24ms)
 * - Soft air-absorbed open-beach diffuse tail (zero indoor room ringing!)
 */
export function createOutdoorCoastalIR(ctx) {
  const sr = ctx.sampleRate;
  const dur = 0.46;
  const len = Math.floor(sr * dur);
  const buf = ctx.createBuffer(2, len, sr);

  const earlyTaps = [
    { ms: 1.7, l: 0.46, r: 0.42 },
    { ms: 3.3, l: -0.30, r: 0.34 },
    { ms: 5.8, l: 0.22, r: -0.25 },
    { ms: 9.4, l: 0.16, r: 0.14 },
    { ms: 14.2, l: -0.11, r: 0.12 },
    { ms: 21.5, l: 0.08, r: -0.07 },
  ];

  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const white = Math.random() * 2 - 1;
      // Progressive high-frequency air/sand absorption
      lp = lp * 0.72 + white * 0.28;
      const env = Math.exp(-t * 11.5) * Math.min(1, t / 0.008);
      out[i] = lp * env * 0.075;
    }
    for (const tap of earlyTaps) {
      const idx = Math.floor((tap.ms * 0.001) * sr);
      if (idx < len) {
        out[idx] += (ch === 0 ? tap.l : tap.r) * 0.55;
      }
    }
  }

  return buf;
}
