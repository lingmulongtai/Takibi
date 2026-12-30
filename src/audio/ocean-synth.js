/**
 * Visually coupled 3-stage procedural coastal twilight surf synthesizer:
 * Synchronizes primary wave arrivals with the shader's coastal swash cycle (period ~8.05s)
 * and synthesizes each breaking wave across three distinct acoustic stages:
 *   1. Offshore plunging breaker body & sub-bass mass (55..195 Hz, peeling lateral pan)
 *   2. Turbulent whitewater crest roar (220..1350 Hz)
 *   3. Effervescent wet-sand foam & micro-bubble fizz (1600..7200 Hz) during backwash
 */
export class OceanSynthesizer {
  constructor(ctx, pinkBuffer, brownBuffer, destination) {
    this.ctx = ctx;
    this.pinkBuffer = pinkBuffer;
    this.brownBuffer = brownBuffer;
    this.destination = destination;
    this.level = 0.38;
    this.running = false;
    this.timerId = null;
    this.nextWaveTime = 0;
    this.visualTime = 0;
    this.lastSyncAt = 0;

    this.bus = ctx.createGain();
    this.bus.gain.value = this.level;
    this.bus.connect(destination);

    this.masterLP = ctx.createBiquadFilter();
    this.masterLP.type = 'lowpass';
    this.masterLP.frequency.value = 5400;
    this.masterLP.Q.value = 0.5;
    this.masterLP.connect(this.bus);

    this.masterHP = ctx.createBiquadFilter();
    this.masterHP.type = 'highpass';
    this.masterHP.frequency.value = 48;
    this.masterHP.connect(this.masterLP);

    // Distant deep ocean rumble horizon bed
    this.bedSrc = ctx.createBufferSource();
    this.bedSrc.buffer = brownBuffer;
    this.bedSrc.loop = true;

    this.bedFilter = ctx.createBiquadFilter();
    this.bedFilter.type = 'lowpass';
    this.bedFilter.frequency.value = 185;

    this.bedGain = ctx.createGain();
    this.bedGain.gain.value = 0.24;

    this.bedSrc.connect(this.bedFilter);
    this.bedFilter.connect(this.bedGain);
    this.bedGain.connect(this.masterHP);
  }

  start() {
    if (this.running) return;
    this.running = true;
    const now = this.ctx.currentTime;
    this.lastSyncAt = now;
    this.bedSrc.start(now, Math.random() * 6);

    // Trigger initial wave cleanly and anchor cadence to visual swash period (~8.05s)
    this._spawnWave(now + 0.35, 0.85);
    this.nextWaveTime = now + 5.8;
    this.timerId = window.setInterval(() => this._scheduleWaves(), 500);
  }

  setVolume(v) {
    this.level = Math.max(0, Math.min(1, v));
    this.bus.gain.setTargetAtTime(this.level, this.ctx.currentTime, 0.12);
  }

  updateVisualSync(elapsed) {
    this.visualTime = elapsed;
    this.lastSyncAt = this.ctx.currentTime;
  }

  _scheduleWaves() {
    if (!this.running || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (this.nextWaveTime < now - 0.5) {
      this.nextWaveTime = now + 0.25;
    }
    const horizon = now + 1.8;

    while (this.nextWaveTime < horizon) {
      // Visual swash peaks around sin(visualTime * 0.78) ~ 1 (period ~ 8.055s)
      const estVisualAtWave = this.visualTime + (this.nextWaveTime - this.lastSyncAt);
      const setMod = 0.72 + 0.28 * Math.sin(estVisualAtWave * 0.19);
      this._spawnWave(this.nextWaveTime, setMod);

      // Keep phase gently anchored near visual 8.055s swash cycle with natural set-wave jitter
      const period = 8.055;
      const targetPhase = Math.PI * 0.35;
      const curPhase = ((estVisualAtWave * 0.78) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
      const phaseDiff = ((targetPhase - curPhase + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      const nextStep = period + (phaseDiff / 0.78) * 0.25 + (Math.random() - 0.5) * 1.3;
      this.nextWaveTime += Math.max(5.2, Math.min(10.5, nextStep));
    }
  }

  _spawnWave(startTime, setIntensity = 0.85) {
    const ctx = this.ctx;
    const swellDur = 2.2 + Math.random() * 1.1;
    const crestDur = 0.80 + Math.random() * 0.55;
    const washDur = 4.2 + Math.random() * 2.2;
    const totalDur = swellDur + crestDur + washDur;

    // Lateral peeling pan along beach shoreline
    const startPan = (Math.random() - 0.5) * 0.74;
    const endPan = Math.max(-0.62, Math.min(0.62, startPan + (Math.random() < 0.5 ? -1 : 1) * (0.28 + Math.random() * 0.34)));

    // --- Stage 1: Offshore plunging low-end breaker body (55..195Hz) ---
    const subSrc = ctx.createBufferSource();
    subSrc.buffer = this.brownBuffer;
    subSrc.loop = true;
    subSrc.playbackRate.value = 0.88 + Math.random() * 0.22;

    const subLP = ctx.createBiquadFilter();
    subLP.type = 'lowpass';
    subLP.frequency.setValueAtTime(75, startTime);
    subLP.frequency.exponentialRampToValueAtTime(190, startTime + swellDur * 0.92);
    subLP.frequency.exponentialRampToValueAtTime(65, startTime + swellDur + crestDur + 1.8);

    const subEnv = ctx.createGain();
    const subPeak = (0.26 + Math.random() * 0.14) * setIntensity;
    subEnv.gain.setValueAtTime(0.0001, startTime);
    subEnv.gain.linearRampToValueAtTime(subPeak, startTime + swellDur * 0.95);
    subEnv.gain.exponentialRampToValueAtTime(0.0006, startTime + swellDur + crestDur + 2.1);

    const subPan = ctx.createStereoPanner();
    subPan.pan.setValueAtTime(startPan, startTime);
    subPan.pan.linearRampToValueAtTime(endPan * 0.7, startTime + swellDur + crestDur + 1.2);

    subSrc.connect(subLP);
    subLP.connect(subEnv);
    subEnv.connect(subPan);
    subPan.connect(this.masterHP);
    subSrc.start(startTime, Math.random() * 7);
    subSrc.stop(startTime + swellDur + crestDur + 2.3);

    // --- Stage 2: Turbulent crest whitewater roar (220..1350Hz) ---
    const crestSrc = ctx.createBufferSource();
    crestSrc.buffer = this.pinkBuffer;
    crestSrc.loop = true;
    crestSrc.playbackRate.value = 0.85 + Math.random() * 0.26;

    const crestLP = ctx.createBiquadFilter();
    crestLP.type = 'lowpass';
    crestLP.Q.value = 0.65;
    crestLP.frequency.setValueAtTime(180, startTime);
    crestLP.frequency.exponentialRampToValueAtTime(420, startTime + swellDur);
    crestLP.frequency.exponentialRampToValueAtTime(980 + Math.random() * 480, startTime + swellDur + crestDur);
    crestLP.frequency.exponentialRampToValueAtTime(175, startTime + totalDur);

    const crestEnv = ctx.createGain();
    const crestPeak = (0.20 + Math.random() * 0.14) * setIntensity;
    crestEnv.gain.setValueAtTime(0.0001, startTime);
    crestEnv.gain.linearRampToValueAtTime(crestPeak * 0.50, startTime + swellDur);
    crestEnv.gain.linearRampToValueAtTime(crestPeak, startTime + swellDur + crestDur * 0.65);
    crestEnv.gain.exponentialRampToValueAtTime(0.0008, startTime + totalDur);

    const crestPan = ctx.createStereoPanner();
    crestPan.pan.setValueAtTime(startPan, startTime);
    crestPan.pan.linearRampToValueAtTime(endPan, startTime + totalDur);

    crestSrc.connect(crestLP);
    crestLP.connect(crestEnv);
    crestEnv.connect(crestPan);
    crestPan.connect(this.masterHP);
    crestSrc.start(startTime, Math.random() * 8);
    crestSrc.stop(startTime + totalDur + 0.15);

    // --- Stage 3: Effervescent wet-sand foam & receding bubble fizz (1600..7200Hz) ---
    const fizzStart = startTime + swellDur + crestDur * 0.45;
    const fizzDur = washDur + 0.8;
    const fizzSrc = ctx.createBufferSource();
    fizzSrc.buffer = this.pinkBuffer;
    fizzSrc.loop = true;
    fizzSrc.playbackRate.value = 1.05 + Math.random() * 0.25;

    const fizzHP = ctx.createBiquadFilter();
    fizzHP.type = 'highpass';
    fizzHP.frequency.value = 1650;

    const fizzLP = ctx.createBiquadFilter();
    fizzLP.type = 'lowpass';
    fizzLP.frequency.setValueAtTime(4800, fizzStart);
    fizzLP.frequency.exponentialRampToValueAtTime(1950, fizzStart + fizzDur);

    const fizzEnv = ctx.createGain();
    const fizzPeak = (0.042 + Math.random() * 0.028) * setIntensity;
    fizzEnv.gain.setValueAtTime(0.0001, fizzStart);
    fizzEnv.gain.linearRampToValueAtTime(fizzPeak, fizzStart + 0.55);
    fizzEnv.gain.exponentialRampToValueAtTime(0.0004, fizzStart + fizzDur);

    const fizzPan = ctx.createStereoPanner();
    fizzPan.pan.setValueAtTime(endPan * 0.8, fizzStart);

    fizzSrc.connect(fizzHP);
    fizzHP.connect(fizzLP);
    fizzLP.connect(fizzEnv);
    fizzEnv.connect(fizzPan);
    fizzPan.connect(this.masterHP);
    fizzSrc.start(fizzStart, Math.random() * 9);
    fizzSrc.stop(fizzStart + fizzDur + 0.15);
  }

  destroy() {
    this.running = false;
    if (this.timerId) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    try {
      this.bedSrc.stop();
    } catch {
      // Ignore already stopped source
    }
  }
}
