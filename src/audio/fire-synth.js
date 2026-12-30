import { createCrackleImpulsePool, createOutdoorCoastalIR } from './noise-buffers.js';

/**
 * Physical campfire synthesizer with outdoor beach early-reflection acoustics:
 * 1. Deep combustion rumble + turbulent flame-vortex air-licking whoosh (live-coupled to flicker & wind)
 * 2. Delicate sap-pocket / ember hiss + intermittent steam-whistle swells
 * 3. Lookahead clustered Poisson ticks, pitch-chirped crackles, wood-fiber pops & settling coal clinks
 * 4. Stereo outdoor sand/log early reflections + subtle camera-parallax head panning
 */
export class FireSynthesizer {
  constructor(ctx, brownBuffer, pinkBuffer, destination, woodDestination = destination) {
    this.ctx = ctx;
    this.destination = destination;
    this.woodDestination = woodDestination;
    this.impulses = createCrackleImpulsePool(ctx);

    this.fireLevel = 0.82;
    this.crackleLevel = 0.88;
    this.power = 1.0;
    this.running = false;
    this.timerId = null;
    this.nextEventTime = 0;
    this.nextCoalTime = 0;
    this.nextSizzleTime = 0;
    this.onPopCallback = null;
    this.lastFlicker = 1.0;

    // Master sub-buses
    this.fireBus = ctx.createGain();
    this.fireBus.gain.value = this.fireLevel;
    this.fireBus.connect(destination);

    this.crackleBus = ctx.createGain();
    this.crackleBus.gain.value = this.crackleLevel;
    this.crackleBus.connect(destination);

    // Subtle head-parallax stereo bias (cameraOffset.x)
    this.headPanner = ctx.createStereoPanner();
    this.headPanner.pan.value = 0;
    this.headPanner.connect(this.crackleBus);

    // Dry direct path + outdoor coastal beach ConvolverNode send (18% wet)
    this.crackleTone = ctx.createBiquadFilter();
    this.crackleTone.type = 'lowpass';
    this.crackleTone.frequency.value = 9200;
    this.crackleTone.Q.value = 0.5;
    this.crackleTone.connect(this.headPanner);

    this.outdoorConv = ctx.createConvolver();
    this.outdoorConv.buffer = createOutdoorCoastalIR(ctx);
    this.outdoorWet = ctx.createGain();
    this.outdoorWet.gain.value = 0.18;
    this.crackleTone.connect(this.outdoorConv);
    this.outdoorConv.connect(this.outdoorWet);
    this.outdoorWet.connect(this.headPanner);

    this.crackleBody = ctx.createBiquadFilter();
    this.crackleBody.type = 'highpass';
    this.crackleBody.frequency.value = 180;
    this.crackleBody.connect(this.crackleTone);

    this._buildContinuousLayers(brownBuffer, pinkBuffer);
  }

  _buildContinuousLayers(brownBuffer, pinkBuffer) {
    const ctx = this.ctx;

    // --- Layer 1A: Deep low-end combustion roar (42Hz .. 210Hz) ---
    this.rumbleSrc = ctx.createBufferSource();
    this.rumbleSrc.buffer = brownBuffer;
    this.rumbleSrc.loop = true;

    this.rumbleHP = ctx.createBiquadFilter();
    this.rumbleHP.type = 'highpass';
    this.rumbleHP.frequency.value = 42;

    this.rumbleLP = ctx.createBiquadFilter();
    this.rumbleLP.type = 'lowpass';
    this.rumbleLP.frequency.value = 190;
    this.rumbleLP.Q.value = 0.85;

    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.value = 0.48;

    this.rumbleSrc.connect(this.rumbleHP);
    this.rumbleHP.connect(this.rumbleLP);
    this.rumbleLP.connect(this.rumbleGain);
    this.rumbleGain.connect(this.fireBus);

    // --- Layer 1B: Turbulent flame-tongue vortex whoosh ("ボワッ / フワッ" airflow flutter) ---
    this.vortexSrc = ctx.createBufferSource();
    this.vortexSrc.buffer = pinkBuffer;
    this.vortexSrc.loop = true;

    this.vortexBP = ctx.createBiquadFilter();
    this.vortexBP.type = 'bandpass';
    this.vortexBP.frequency.value = 285;
    this.vortexBP.Q.value = 0.85;

    this.vortexGain = ctx.createGain();
    this.vortexGain.gain.value = 0.14;

    this.vortexSrc.connect(this.vortexBP);
    this.vortexBP.connect(this.vortexGain);
    this.vortexGain.connect(this.fireBus);

    // --- Layer 2: Delicate ember & sap hiss + automated sizzle swells ("チリチリ… ジュワッ…") ---
    this.hissSrc = ctx.createBufferSource();
    this.hissSrc.buffer = pinkBuffer;
    this.hissSrc.loop = true;
    this.hissSrc.playbackRate.value = 1.08;

    this.hissHP = ctx.createBiquadFilter();
    this.hissHP.type = 'highpass';
    this.hissHP.frequency.value = 2600;

    this.hissLP = ctx.createBiquadFilter();
    this.hissLP.type = 'lowpass';
    this.hissLP.frequency.value = 7800;

    this.hissGain = ctx.createGain();
    this.hissGain.gain.value = 0.028;

    this.hissSrc.connect(this.hissHP);
    this.hissHP.connect(this.hissLP);
    this.hissLP.connect(this.hissGain);
    this.hissGain.connect(this.headPanner);

    // Localized wood-sap whistle/sizzle jet (swells intermittently before bursting!)
    this.sapSrc = ctx.createBufferSource();
    this.sapSrc.buffer = pinkBuffer;
    this.sapSrc.loop = true;
    this.sapSrc.playbackRate.value = 1.15;

    this.sapBP = ctx.createBiquadFilter();
    this.sapBP.type = 'bandpass';
    this.sapBP.frequency.value = 3800;
    this.sapBP.Q.value = 4.2;

    this.sapGain = ctx.createGain();
    this.sapGain.gain.value = 0.0001;

    this.sapPan = ctx.createStereoPanner();
    this.sapPan.pan.value = 0.0;

    this.sapSrc.connect(this.sapBP);
    this.sapBP.connect(this.sapGain);
    this.sapGain.connect(this.sapPan);
    this.sapPan.connect(this.crackleBody);

    // Organic slow LFOs breathing life into flame rumble & hiss
    this.lfo1 = ctx.createOscillator();
    this.lfo1.type = 'sine';
    this.lfo1.frequency.value = 0.29;
    this.lfo1Gain = ctx.createGain();
    this.lfo1Gain.gain.value = 44;
    this.lfo1.connect(this.lfo1Gain);
    this.lfo1Gain.connect(this.rumbleLP.frequency);

    this.lfo2 = ctx.createOscillator();
    this.lfo2.type = 'sine';
    this.lfo2.frequency.value = 0.17;
    this.lfo2Gain = ctx.createGain();
    this.lfo2Gain.gain.value = 0.010;
    this.lfo2.connect(this.lfo2Gain);
    this.lfo2Gain.connect(this.hissGain.gain);
  }

  start() {
    if (this.running) return;
    this.running = true;
    const now = this.ctx.currentTime;

    this.rumbleSrc.start(now, Math.random() * 5);
    this.vortexSrc.start(now, Math.random() * 6);
    this.hissSrc.start(now, Math.random() * 7);
    this.sapSrc.start(now, Math.random() * 4);
    this.lfo1.start(now);
    this.lfo2.start(now);

    this.nextEventTime = now + 0.08;
    this.nextCoalTime = now + 7.5 + Math.random() * 8.0;
    this.nextSizzleTime = now + 2.5 + Math.random() * 3.5;
    this.timerId = window.setInterval(() => this._scheduleEvents(), 80);
  }

  onPop(callback) {
    this.onPopCallback = callback;
  }

  setFireVolume(v) {
    this.fireLevel = Math.max(0, Math.min(1, v));
    this.fireBus.gain.setTargetAtTime(this.fireLevel, this.ctx.currentTime, 0.08);
  }

  setCrackleVolume(v) {
    this.crackleLevel = Math.max(0, Math.min(1, v));
    this.crackleBus.gain.setTargetAtTime(this.crackleLevel, this.ctx.currentTime, 0.08);
  }

  updateCoupling(fireFlicker, stoke, windGust = 0.35, cameraOffsetX = 0) {
    if (!this.running) return;
    const now = this.ctx.currentTime;
    const flare = Math.max(0.65, Math.min(1.65, fireFlicker + stoke * 0.48));
    const flickerSurge = Math.max(0, fireFlicker - this.lastFlicker) * 4.5;
    this.lastFlicker = fireFlicker;

    this.rumbleGain.gain.setTargetAtTime(0.44 * flare + windGust * 0.08, now, 0.09);
    // Vortex whoosh breathes warmly with flame flare surges & coastal wind gusts!
    const vortexTarget = 0.10 * flare + stoke * 0.11 + flickerSurge * 0.08 + windGust * 0.06;
    this.vortexGain.gain.setTargetAtTime(Math.min(0.32, vortexTarget), now, 0.08);
    this.vortexBP.frequency.setTargetAtTime(240 + flare * 115 + stoke * 165 + windGust * 95, now, 0.10);

    // Subtle binaural shift when user moves head slightly left/right
    this.headPanner.pan.setTargetAtTime(Math.max(-0.18, Math.min(0.18, -cameraOffsetX * 0.14)), now, 0.14);
  }

  triggerStoke() {
    if (!this.running) return;
    const now = this.ctx.currentTime;

    this.rumbleLP.frequency.cancelScheduledValues(now);
    this.rumbleLP.frequency.setValueAtTime(this.rumbleLP.frequency.value, now);
    this.rumbleLP.frequency.setTargetAtTime(360, now, 0.08);
    this.rumbleLP.frequency.setTargetAtTime(190, now + 0.60, 0.48);

    const flurryCount = 8 + Math.floor(Math.random() * 5);
    let t = now + 0.03;
    for (let i = 0; i < flurryCount; i++) {
      const kind = i === 0 || Math.random() < 0.35 ? 'pop' : 'crackle';
      this._playImpulse(kind, t, 0.72 + Math.random() * 0.42);
      t += 0.032 + Math.random() * 0.095;
    }

    // Fresh logs also cause 1-2 delicate charcoal shifts right after stoke
    this._playImpulse('coal', now + 0.28 + Math.random() * 0.25, 0.45 + Math.random() * 0.30);
    if (Math.random() < 0.65) {
      this._playImpulse('coal', now + 0.75 + Math.random() * 0.45, 0.35 + Math.random() * 0.25);
    }
  }

  triggerBreak(strength = 0.8) {
    if (!this.running || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const s = Math.max(0.25, Math.min(1.1, strength));
    this._playImpulse('pop', now + 0.01, 0.76 * s);
    this._playImpulse('crackle', now + 0.045, 0.55 * s);
    this._playImpulse('coal', now + 0.14 + Math.random() * 0.12, 0.52 * s);
  }

  triggerWoodKnock(strength = 0.8) {
    if (!this.running || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const s = Math.max(0.2, Math.min(1.0, strength));
    const bank = this.impulses.pops;
    const buffer = bank[Math.floor(Math.random() * bank.length)];

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = 0.56 + Math.random() * 0.22;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 460 + Math.random() * 240;
    filter.Q.value = 1.4;

    const gain = ctx.createGain();
    gain.gain.value = 0.42 * s * Math.max(0.35, this.crackleLevel);

    const panner = ctx.createStereoPanner();
    panner.pan.value = (Math.random() * 2 - 1) * 0.24;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(panner);
    panner.connect(this.woodDestination);
    src.onended = () => {
      src.disconnect();
      filter.disconnect();
      gain.disconnect();
      panner.disconnect();
    };
    src.start(now + 0.005);
  }

  setPower(power) {
    this.power = Math.max(0, Math.min(1, Number(power) || 0));
  }

  _scheduleEvents() {
    if (!this.running || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (this.power < 0.02) {
      this.nextEventTime = now + 0.12;
      if (this.nextSizzleTime < now + 1.5) this.nextSizzleTime = now + 2.5 + Math.random() * 3.0;
      if (this.nextCoalTime < now + 3.0) this.nextCoalTime = now + 6.0 + Math.random() * 6.0;
      return;
    }
    if (this.nextEventTime < now - 0.18) {
      this.nextEventTime = now + 0.05;
    }
    const horizon = now + 0.24;
    // Scale crackle cadence and violent pop probability down gently on low embers
    const cadenceGap = 1.0 / (0.28 + 0.72 * this.power);
    const popCutoff = 0.89 + (1.0 - this.power) * 0.095;

    while (this.nextEventTime < horizon) {
      const roll = Math.random();

      if (roll < 0.56) {
        this._playImpulse('tick', this.nextEventTime, (0.26 + Math.random() * 0.48) * (0.55 + 0.45 * this.power));
        this.nextEventTime += (0.045 + Math.random() * 0.17) * cadenceGap;
      } else if (roll < popCutoff) {
        const cluster = Math.random() < 0.50 * this.power ? 2 + Math.floor(Math.random() * 3) : 1;
        let t = this.nextEventTime;
        for (let c = 0; c < cluster; c++) {
          const amp = (0.38 + Math.random() * 0.55) * (c === 0 ? 1.0 : 0.78) * (0.5 + 0.5 * this.power);
          this._playImpulse(c > 0 && Math.random() < 0.4 ? 'tick' : 'crackle', t, amp);
          t += 0.022 + Math.random() * 0.072;
        }
        this.nextEventTime = t + (0.08 + Math.random() * 0.34) * cadenceGap;
      } else {
        const popAmp = 0.58 + Math.random() * 0.42;
        this._playImpulse('pop', this.nextEventTime, popAmp);

        if (this.onPopCallback) {
          const delayMs = Math.max(0, (this.nextEventTime - now) * 1000);
          window.setTimeout(() => {
            if (this.running && this.onPopCallback) {
              this.onPopCallback(popAmp);
            }
          }, delayMs);
        }

        if (Math.random() < 0.65) {
          this._playImpulse('crackle', this.nextEventTime + 0.038 + Math.random() * 0.05, 0.45);
        }
        this.nextEventTime += (0.22 + Math.random() * 0.68) * cadenceGap;
      }
    }

    // Schedule intermittent localized wood-sap/steam sizzle swells ("ジュワワ… ピシッ") only on active flame
    if (now >= this.nextSizzleTime) {
      if (this.power > 0.28) {
        const swellStart = now + 0.05;
        const swellDur = 1.4 + Math.random() * 1.8;
        const fBase = 2400 + Math.random() * 3200;
        const peakGain = 0.014 + Math.random() * 0.016;
        this.sapPan.pan.setValueAtTime((Math.random() * 2 - 1) * 0.38, swellStart);
        this.sapBP.frequency.setValueAtTime(fBase, swellStart);
        this.sapBP.frequency.linearRampToValueAtTime(fBase * (1.15 + Math.random() * 0.25), swellStart + swellDur * 0.75);
        this.sapGain.gain.cancelScheduledValues(swellStart);
        this.sapGain.gain.setValueAtTime(0.0001, swellStart);
        this.sapGain.gain.linearRampToValueAtTime(peakGain, swellStart + swellDur * 0.65);
        this.sapGain.gain.exponentialRampToValueAtTime(0.0001, swellStart + swellDur);
        if (Math.random() < 0.7) {
          this._playImpulse('crackle', swellStart + swellDur * 0.68, 0.46 + Math.random() * 0.32);
        }
        this.nextSizzleTime = swellStart + swellDur + 2.8 + Math.random() * 5.2;
      } else {
        this.nextSizzleTime = now + 2.2 + Math.random() * 3.0;
      }
    }

    // Schedule occasional delicate settling charcoal clinks
    if (now >= this.nextCoalTime) {
      this._playImpulse('coal', now + 0.08, 0.35 + Math.random() * 0.32);
      this.nextCoalTime = now + 9.0 + Math.random() * 14.0;
    }
  }

  _playImpulse(kind, when, gainAmount) {
    const ctx = this.ctx;
    const bank =
      kind === 'pop'
        ? this.impulses.pops
        : kind === 'crackle'
          ? this.impulses.crackles
          : kind === 'coal'
            ? this.impulses.coals
            : this.impulses.ticks;
    const buffer = bank[Math.floor(Math.random() * bank.length)];

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = 0.80 + Math.random() * 0.48;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    if (kind === 'pop') {
      filter.frequency.value = 740 + Math.random() * 1350;
      filter.Q.value = 0.75 + Math.random() * 0.95;
    } else if (kind === 'crackle') {
      filter.frequency.value = 1850 + Math.random() * 3400;
      filter.Q.value = 0.65 + Math.random() * 1.1;
    } else if (kind === 'coal') {
      filter.frequency.value = 1200 + Math.random() * 1800;
      filter.Q.value = 1.2 + Math.random() * 1.0;
    } else {
      filter.frequency.value = 3400 + Math.random() * 4400;
      filter.Q.value = 0.8 + Math.random() * 1.2;
    }

    const gain = ctx.createGain();
    const scale = kind === 'pop' ? 0.84 : kind === 'crackle' ? 0.68 : kind === 'coal' ? 0.56 : 0.44;
    gain.gain.value = gainAmount * scale;

    const panner = ctx.createStereoPanner();
    const spread = kind === 'pop' ? 0.48 : kind === 'coal' ? 0.36 : 0.34;
    panner.pan.value = (Math.random() * 2 - 1) * spread;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(panner);
    panner.connect(this.crackleBody);
    src.onended = () => {
      src.disconnect();
      filter.disconnect();
      gain.disconnect();
      panner.disconnect();
    };

    src.start(when);
  }

  destroy() {
    this.running = false;
    if (this.timerId) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    try {
      this.rumbleSrc.stop();
      this.vortexSrc.stop();
      this.hissSrc.stop();
      this.sapSrc.stop();
      this.lfo1.stop();
      this.lfo2.stop();
    } catch {
      // Ignore already stopped sources
    }
  }
}
