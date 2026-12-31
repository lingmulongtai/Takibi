import { QUALITY_PRESETS, MOOD_PRESETS, DEFAULT_STATE } from './config.js';
import { TakibiPipeline } from './graphics/pipeline.js';
import { SoundscapeController } from './audio/soundscape.js';
import { InteractionController } from './ui/interaction.js';
import { ControlsController } from './ui/controls.js';

function hideLoadingScreen() {
  const el = document.getElementById('loading-screen');
  if (!el || el.hidden) return;
  el.classList.add('is-hidden');
  window.setTimeout(() => {
    el.hidden = true;
  }, 450);
}

function showFallbackError(message) {
  const loading = document.getElementById('loading-screen');
  if (loading) loading.hidden = true;
  const fallback = document.getElementById('webgl-fallback');
  const msgEl = document.getElementById('fallback-message');
  if (msgEl && message) msgEl.textContent = message;
  if (fallback) fallback.hidden = false;
}

/**
 * Multi-harmonic organic flame flicker envelope driving both
 * sand/wood lighting and low-frequency combustion roar.
 */
function evaluateFireFlicker(time) {
  const slow = Math.sin(time * 1.35) * 0.065 + Math.sin(time * 2.41 + 0.8) * 0.055;
  const mid = Math.sin(time * 5.73 + 1.9) * 0.05 + Math.sin(time * 9.17 + 0.3) * 0.038;
  const fast = Math.sin(time * 16.4 + 2.7) * 0.024 + Math.sin(time * 24.9) * 0.015;
  return 1.0 + slow + mid + fast;
}

/**
 * Shared coastal wind gust envelope coupling fluid flame sway,
 * wind-fanned charcoal embers, and coastal breeze acoustics.
 */
function evaluateWindGust(time) {
  const g1 = Math.sin(time * 0.27) * 0.38;
  const g2 = Math.sin(time * 0.61 + 1.4) * 0.28;
  const g3 = Math.sin(time * 1.31 + 2.9) * 0.14;
  return Math.max(0.0, Math.min(1.0, 0.42 + g1 + g2 + g3));
}

function bootstrap() {
  const canvas = document.getElementById('takibi-canvas');
  if (!canvas) return;

  let quality = QUALITY_PRESETS[DEFAULT_STATE.quality];
  let mood = MOOD_PRESETS[DEFAULT_STATE.mood];

  let pipeline;
  try {
    pipeline = new TakibiPipeline(canvas, quality, mood);
  } catch (err) {
    console.error('[Takibi Init Error]', err);
    showFallbackError(err instanceof Error ? err.message : String(err));
    return;
  }

  const soundscape = new SoundscapeController(DEFAULT_STATE.volumes);
  soundscape.setMood(mood.id);

  let stokeEnergy = 0;
  let parkedFirewood = null;
  let autoUnlockAttempted = false;

  const syncHearthUI = () => {
    controls.syncHearthState({
      lit: pipeline.firewood.lit,
      hasFuel: pipeline.firewood.hasHearthFuel(),
      hasPrevious: Boolean(parkedFirewood),
    });
  };

  const onLogImpact = (point, event) => {
    const broken = event === 'break';
    stokeEnergy = Math.min(1.0, stokeEnergy + (broken ? 0.18 : 0.68));
    pipeline.triggerSparkBurst(broken ? 15 : 34, true, point);
    if (broken) soundscape.triggerBreak();
    else soundscape.triggerStoke();
  };

  const onWoodSound = (kind, strength, point) => {
    if (kind === 'place' || kind === 'settle') {
      soundscape.triggerWoodKnock(strength);
      if (kind === 'settle' && pipeline.firewood.lit && strength > 0.35 && point) {
        pipeline.triggerSparkBurst(Math.round(5 + strength * 10), false, point);
      }
    } else if (kind === 'poke' && point) {
      stokeEnergy = Math.min(1.0, stokeEnergy + 0.12 * strength);
      pipeline.triggerSparkBurst(Math.round(4 + strength * 8), false, point);
      soundscape.triggerWoodKnock(0.45 * strength);
    }
  };

  // Sync audible driftwood pops directly to rising 3D glowing spark showers
  soundscape.onCracklePop((popAmp) => {
    if (pipeline.firewood.power < 0.25) return;
    const count = 4 + Math.round(popAmp * 9);
    pipeline.triggerSparkBurst(count, popAmp > 0.78);
    stokeEnergy = Math.min(1.0, stokeEnergy + popAmp * 0.08);
  });

  const enableSound = async () => {
    try {
      await soundscape.unlock();
      controls.setSoundState({ unlocked: true, muted: soundscape.muted });
    } catch (err) {
      console.warn('[Takibi Audio Unlock Failed]', err);
    }
  };

  const unlockOnFirstGesture = () => {
    if (autoUnlockAttempted || soundscape.unlocked) return;
    autoUnlockAttempted = true;
    enableSound();
  };

  const toggleSound = async () => {
    if (!soundscape.unlocked) {
      await enableSound();
      return;
    }
    const muted = soundscape.toggleMute();
    controls.setSoundState({ unlocked: true, muted });
  };

  const startFreshPile = () => {
    if (pipeline.firewood.lit && !parkedFirewood) {
      parkedFirewood = pipeline.firewood;
    }
    pipeline.resetFirewood(false);
    stokeEnergy = 0;
    soundscape.setFirePower(0);
    syncHearthUI();
  };

  const restoreParkedPile = () => {
    if (!parkedFirewood) return;
    const prev = parkedFirewood;
    parkedFirewood = null;
    pipeline.setFirewood(prev);
    stokeEnergy = 0;
    soundscape.setFirePower(prev.power);
    syncHearthUI();
  };

  const ignitePile = () => {
    if (pipeline.firewood.lit) return false;
    if (!pipeline.firewood.ignite()) {
      // Flint strike spark feedback even when no wood has been placed yet
      pipeline.triggerSparkBurst(5, false, [0, 0.08, -0.02]);
      soundscape.triggerWoodKnock(0.35);
      return false;
    }
    parkedFirewood = null;
    pipeline.triggerSparkBurst(16, true, [0, 0.09, -0.02]);
    soundscape.triggerStoke();
    syncHearthUI();
    return true;
  };

  const controls = new ControlsController(DEFAULT_STATE, {
    onStartFresh: startFreshPile,
    onIgnite: ignitePile,
    onRestore: restoreParkedPile,
    onToggleSound: toggleSound,
    onVolumeChange: (channel, val) => soundscape.setVolume(channel, val),
    onMoodChange: (moodId) => {
      if (MOOD_PRESETS[moodId]) {
        mood = MOOD_PRESETS[moodId];
        pipeline.setMood(mood);
        soundscape.setMood(moodId);
      }
    },
    onQualityChange: (qualityId) => {
      if (QUALITY_PRESETS[qualityId]) {
        quality = QUALITY_PRESETS[qualityId];
        pipeline.setQuality(quality);
        controls.setResolutionReadout(quality.label, pipeline.renderWidth, pipeline.renderHeight);
      }
    },
  });

  controls.setResolutionReadout(quality.label, pipeline.renderWidth, pipeline.renderHeight);
  syncHearthUI();

  const interaction = new InteractionController(canvas, {
    onUserActivity: () => controls.notifyActivity(),
    onFirstGesture: unlockOnFirstGesture,
    wasPanelJustDismissed: () => controls.wasPanelJustDismissed(),
    screenToRay: (x, y, camOffset) => pipeline.screenToRay(x, y, camOffset),
    pickLog: (ro, rd) => pipeline.firewood.pick(ro, rd),
    pickHearth: (ro, rd) => pipeline.firewood.pickHearth(ro, rd),
    canIgniteAt: (ro, rd) =>
      !pipeline.firewood.lit && pipeline.firewood.hasHearthFuel() && pipeline.firewood.pickHearth(ro, rd),
    isGrabbing: () => Boolean(pipeline.firewood.grab),
    onStartGrab: (hit, ro, rd) => {
      const ok = pipeline.firewood.startGrab(hit, ro, rd);
      if (ok) {
        soundscape.triggerWoodKnock(0.42);
        syncHearthUI();
      }
      return ok;
    },
    onMoveGrab: (ro, rd) => pipeline.firewood.moveGrab(ro, rd),
    onRotateGrab: (delta) => pipeline.firewood.rotateGrab(delta),
    onTiltGrab: (delta) => pipeline.firewood.tiltGrab(delta),
    onReleaseGrab: () => {
      pipeline.firewood.releaseGrab();
      syncHearthUI();
    },
    onHearthTap: () => {
      if (!pipeline.firewood.lit) {
        ignitePile();
      } else {
        stokeEnergy = Math.min(1.0, stokeEnergy + 0.28);
        pipeline.triggerSparkBurst(10, false, [0, 0.14, -0.02]);
        soundscape.triggerBreak(0.45);
      }
    },
    onSpaceAction: () => {
      if (!pipeline.firewood.lit) {
        ignitePile();
      } else {
        const kinds = ['twig', 'pine', 'oak', 'round'];
        const pick = kinds[pipeline.firewood.sequence % kinds.length];
        pipeline.firewood.add(pick);
        syncHearthUI();
      }
    },
    onToggleRebuild: () => {
      if (!pipeline.firewood.lit && parkedFirewood) restoreParkedPile();
      else startFreshPile();
    },
    onToggleSound: toggleSound,
    onToggleFullscreen: () => controls.toggleFullscreen(),
    onToggleZen: () => controls.toggleZen(),
  });

  const handleResize = () => {
    const dims = pipeline.resize();
    controls.setResolutionReadout(quality.label, dims.renderW, dims.renderH);
  };

  window.addEventListener('resize', handleResize);
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(handleResize);
    ro.observe(canvas);
  }

  let startTime = performance.now();
  let lastTime = startTime;
  let audioSyncAcc = 0;
  let fpsFrameCount = 0;
  let fpsLastCheck = startTime;
  let rafId = null;
  let contextLost = false;
  let lastHearthSig = '';

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    contextLost = true;
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    showFallbackError('GPU コンテキストが中断されました。ページを再読み込みすると再開できます。');
  });

  canvas.addEventListener('webglcontextrestored', () => {
    window.location.reload();
  });

  function frame(now) {
    rafId = null;
    if (document.hidden || contextLost) return;

    // Frame pacing prevents 120Hz+ ProMotion displays from doubling GPU load unnecessarily
    const minFrameMs = quality.targetFps ? 1000 / quality.targetFps - 1.5 : 0;
    const rawDeltaMs = now - lastTime;
    if (fpsFrameCount > 0 && rawDeltaMs < minFrameMs) {
      rafId = window.requestAnimationFrame(frame);
      return;
    }

    const dt = Math.min(0.05, Math.max(0.001, rawDeltaMs * 0.001));
    lastTime = now;
    const elapsed = (now - startTime) * 0.001;

    pipeline.firewood.advance(dt, onLogImpact, onWoodSound);

    const hearthSig = `${pipeline.firewood.lit}:${pipeline.firewood.hasHearthFuel()}:${Boolean(parkedFirewood)}`;
    if (hearthSig !== lastHearthSig) {
      lastHearthSig = hearthSig;
      syncHearthUI();
    }

    // Smooth exponential decay of manual stoke boost
    stokeEnergy *= Math.exp(-dt * 0.72);
    if (stokeEnergy < 0.001) stokeEnergy = 0;

    const fireFlicker = evaluateFireFlicker(elapsed);
    const windGust = evaluateWindGust(elapsed);
    const cameraOffset = interaction.update(dt);

    pipeline.render({
      time: elapsed,
      dt,
      cameraOffset,
      stoke: stokeEnergy,
      fireFlicker,
      windGust,
      hoverLog: interaction.hoverLog,
      hearthHover: interaction.hearthHover,
    });
    hideLoadingScreen();

    // Update audio combustion, swash sync, wind gust, and head-parallax coupling at ~20Hz
    audioSyncAcc += dt;
    if (audioSyncAcc >= 0.05) {
      soundscape.setFirePower(pipeline.firewood.power);
      soundscape.updateVisualCoupling(fireFlicker, stokeEnergy, windGust, elapsed, cameraOffset.x);
      audioSyncAcc = 0;
    }

    // Update lightweight FPS readout once per second
    fpsFrameCount++;
    if (now - fpsLastCheck >= 1000) {
      const fps = Math.round((fpsFrameCount * 1000) / (now - fpsLastCheck));
      controls.setResolutionReadout(quality.label, pipeline.renderWidth, pipeline.renderHeight, fps);
      fpsFrameCount = 0;
      fpsLastCheck = now;
    }

    rafId = window.requestAnimationFrame(frame);
  }

  // Pause GPU rendering cleanly while tab is hidden (Web Audio continues smoothly in background!)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !contextLost && rafId === null) {
      lastTime = performance.now();
      fpsLastCheck = lastTime;
      fpsFrameCount = 0;
      rafId = window.requestAnimationFrame(frame);
    }
  });

  rafId = window.requestAnimationFrame(frame);
}

function startDeferred() {
  // Yield one frame so the loading overlay paints before synchronous GPU shader compilation
  window.requestAnimationFrame(() => window.setTimeout(bootstrap, 0));
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startDeferred, { once: true });
} else {
  startDeferred();
}
