/**
 * Coastal night breeze & mood-adaptive distant shoreline ambience synthesizer:
 * 1. Stereo-decorrelated open-air coastal breeze coupled live to `windGust`
 *    (soft low-mid air pressure + airy dune-grass/driftwood whisper)
 * 2. Mood-adaptive distant coastal insect chorus (muted in twilight, subtle in bluehour,
 *    soft distant dune ambience in night)
 */
export class WindAmbienceSynthesizer {
  constructor(ctx, brownBuffer, pinkBuffer, destination) {
    this.ctx = ctx;
    this.destination = destination;
    this.level = 0.42;
    this.moodInsectWeight = 0.0; // twilight: 0, bluehour: 0.35, night: 1.0
    this.running = false;
    this.timerId = null;
    this.nextChirpTime = 0;

    this.bus = ctx.createGain();
    this.bus.gain.value = this.level;
    this.bus.connect(destination);

    this._buildWindLayers(brownBuffer, pinkBuffer);
  }

  _buildWindLayers(brownBuffer, pinkBuffer) {
    const ctx = this.ctx;

    // Left/Right decorrelated breeze channels (start at different buffer offsets & pans)
    this.breezeL = ctx.createBufferSource();
    this.breezeL.buffer = brownBuffer;
    this.breezeL.loop = true;

    this.breezeR = ctx.createBufferSource();
    this.breezeR.buffer = brownBuffer;
    this.breezeR.loop = true;

    this.breezeLFilter = ctx.createBiquadFilter();
    this.breezeLFilter.type = 'bandpass';
    this.breezeLFilter.frequency.value = 145;
    this.breezeLFilter.Q.value = 0.65;

    this.breezeRFilter = ctx.createBiquadFilter();
    this.breezeRFilter.type = 'bandpass';
    this.breezeRFilter.frequency.value = 165;
    this.breezeRFilter.Q.value = 0.65;

    this.breezeGain = ctx.createGain();
    this.breezeGain.gain.value = 0.14;

    const panL = ctx.createStereoPanner();
    panL.pan.value = -0.68;
    const panR = ctx.createStereoPanner();
    panR.pan.value = 0.68;

    this.breezeL.connect(this.breezeLFilter);
    this.breezeLFilter.connect(panL);
    panL.connect(this.breezeGain);

    this.breezeR.connect(this.breezeRFilter);
    this.breezeRFilter.connect(panR);
    panR.connect(this.breezeGain);

    this.breezeGain.connect(this.bus);

    // Delicate airy dune-grass & driftwood whisper (520..1550 Hz gentle formant drift)
    this.airSrc = ctx.createBufferSource();
    this.airSrc.buffer = pinkBuffer;
    this.airSrc.loop = true;

    this.airBP = ctx.createBiquadFilter();
    this.airBP.type = 'bandpass';
    this.airBP.frequency.value = 680;
    this.airBP.Q.value = 1.65;

    this.airGain = ctx.createGain();
    this.airGain.gain.value = 0.022;

    this.airSrc.connect(this.airBP);
    this.airBP.connect(this.airGain);
    this.airGain.connect(this.bus);

    // Mood-gated distant coastal night chorus bus (air-absorbed far distance LP)
    this.nightBus = ctx.createGain();
    this.nightBus.gain.value = this.moodInsectWeight;
    this.nightLP = ctx.createBiquadFilter();
    this.nightLP.type = 'lowpass';
    this.nightLP.frequency.value = 4600;
    this.nightLP.connect(this.nightBus);
    this.nightBus.connect(this.bus);
  }

  start() {
    if (this.running) return;
    this.running = true;
    const now = this.ctx.currentTime;
    this.breezeL.start(now, 0.5);
    this.breezeR.start(now, 4.8);
    this.airSrc.start(now, Math.random() * 6);

    this.nextChirpTime = now + 1.2 + Math.random() * 2.0;
    this.timerId = window.setInterval(() => this._scheduleNightLife(), 350);
  }

  setVolume(v) {
    this.level = Math.max(0, Math.min(1, v));
    this.bus.gain.setTargetAtTime(this.level, this.ctx.currentTime, 0.12);
  }

  setMood(moodId) {
    const weights = {
      twilight: 0.0,
      bluehour: 0.32,
      night: 0.95,
    };
    this.moodInsectWeight = weights[moodId] ?? 0.0;
    if (this.running) {
      this.nightBus.gain.setTargetAtTime(this.moodInsectWeight, this.ctx.currentTime, 0.65);
    }
  }

  updateCoupling(windGust = 0.35) {
    if (!this.running) return;
    const now = this.ctx.currentTime;
    const g = Math.max(0, Math.min(1, windGust));
    this.breezeGain.gain.setTargetAtTime(0.08 + g * 0.22, now, 0.22);
    this.breezeLFilter.frequency.setTargetAtTime(115 + g * 145, now, 0.25);
    this.breezeRFilter.frequency.setTargetAtTime(130 + g * 165, now, 0.25);

    this.airGain.gain.setTargetAtTime(0.008 + Math.pow(g, 1.4) * 0.042, now, 0.20);
    this.airBP.frequency.setTargetAtTime(520 + g * 880, now, 0.24);
  }

  _scheduleNightLife() {
    if (!this.running || this.ctx.state !== 'running' || this.moodInsectWeight < 0.05) {
      return;
    }
    const now = this.ctx.currentTime;
    if (this.nextChirpTime < now - 0.5) {
      this.nextChirpTime = now + 0.4;
    }
    if (now < this.nextChirpTime) return;

    // Gentle distant coastal dune cricket call (soft 3.6..4.3kHz pulsed FM harmonics)
    const start = now + 0.08;
    const pulses = 3 + Math.floor(Math.random() * 3);
    const baseFreq = 3550 + Math.random() * 650;
    const panVal = (Math.random() < 0.5 ? -1 : 1) * (0.45 + Math.random() * 0.42);
    const pan = this.ctx.createStereoPanner();
    pan.pan.value = panVal;
    pan.connect(this.nightLP);

    let t = start;
    for (let i = 0; i < pulses; i++) {
      const dur = 0.042 + Math.random() * 0.018;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq, t);
      osc.frequency.linearRampToValueAtTime(baseFreq * 0.96, t + dur);

      const env = this.ctx.createGain();
      const peak = 0.011 + Math.random() * 0.007;
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(peak, t + 0.009);
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      osc.connect(env);
      env.connect(pan);
      osc.onended = () => {
        osc.disconnect();
        env.disconnect();
        if (i === pulses - 1) pan.disconnect();
      };
      osc.start(t);
      osc.stop(t + dur + 0.02);

      t += dur + 0.032 + Math.random() * 0.014;
    }

    this.nextChirpTime = t + 1.8 + Math.random() * 3.8;
  }

  destroy() {
    this.running = false;
    if (this.timerId) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    try {
      this.breezeL.stop();
      this.breezeR.stop();
      this.airSrc.stop();
    } catch {
      // Ignore already stopped sources
    }
  }
}
