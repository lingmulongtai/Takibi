/**
 * Ultra-minimal corner menu controller for sound balance, twilight mood,
 * quality selection, hearth reset/ignite, fullscreen, and zen visibility toggle.
 */
export class ControlsController {
  constructor(initialState, handlers) {
    this.state = { ...initialState };
    this.handlers = handlers;
    this.drawerOpen = false;
    this.zenHidden = false;
    this.idleTimer = null;
    this._panelDismissedAt = 0;

    this.els = {
      nav: document.getElementById('corner-nav'),
      btnMenu: document.getElementById('btn-menu'),
      drawer: document.getElementById('menu-drawer'),
      btnRebuild: document.getElementById('btn-rebuild'),
      btnIgnite: document.getElementById('btn-ignite'),
      btnRestore: document.getElementById('btn-restore'),
      hearthStatus: document.getElementById('hearth-status'),
      btnSound: document.getElementById('btn-sound'),
      btnSoundLabel: document.getElementById('btn-sound-label'),
      btnFullscreen: document.getElementById('btn-fullscreen'),
      resolutionReadout: document.getElementById('resolution-readout'),
      sliderFire: document.getElementById('slider-fire'),
      sliderCrackle: document.getElementById('slider-crackle'),
      sliderOcean: document.getElementById('slider-ocean'),
      sliderWind: document.getElementById('slider-wind'),
      valFire: document.getElementById('val-fire'),
      valCrackle: document.getElementById('val-crackle'),
      valOcean: document.getElementById('val-ocean'),
      valWind: document.getElementById('val-wind'),
      moodButtons: Array.from(document.querySelectorAll('[data-mood]')),
      qualityButtons: Array.from(document.querySelectorAll('[data-quality]')),
    };

    this._bindEvents();
    this._syncVolumeUI();
    this.notifyActivity();
  }

  _bindEvents() {
    this.els.btnMenu?.addEventListener('click', (event) => {
      event.stopPropagation();
      this.notifyActivity();
      this.setDrawerOpen(!this.drawerOpen);
    });

    this.els.btnRebuild?.addEventListener('click', () => {
      this.notifyActivity();
      this.setDrawerOpen(false);
      this.handlers.onStartFresh?.();
    });

    this.els.btnIgnite?.addEventListener('click', () => {
      this.notifyActivity();
      this.setDrawerOpen(false);
      this.handlers.onIgnite?.();
    });

    this.els.btnRestore?.addEventListener('click', () => {
      this.notifyActivity();
      this.setDrawerOpen(false);
      this.handlers.onRestore?.();
    });

    this.els.btnSound?.addEventListener('click', () => {
      this.notifyActivity();
      this.handlers.onToggleSound?.();
    });

    this.els.btnFullscreen?.addEventListener('click', () => {
      this.notifyActivity();
      this.toggleFullscreen();
    });

    const bindSlider = (input, valueEl, channel) => {
      input?.addEventListener('input', () => {
        this.notifyActivity();
        const val = parseFloat(input.value);
        if (valueEl) valueEl.textContent = `${Math.round(val * 100)}%`;
        this.handlers.onVolumeChange?.(channel, val);
      });
    };

    bindSlider(this.els.sliderFire, this.els.valFire, 'fire');
    bindSlider(this.els.sliderCrackle, this.els.valCrackle, 'crackle');
    bindSlider(this.els.sliderOcean, this.els.valOcean, 'ocean');
    bindSlider(this.els.sliderWind, this.els.valWind, 'wind');

    for (const btn of this.els.moodButtons) {
      btn.addEventListener('click', () => {
        this.notifyActivity();
        const mood = btn.dataset.mood;
        this.setActiveMood(mood);
        this.handlers.onMoodChange?.(mood);
      });
    }

    for (const btn of this.els.qualityButtons) {
      btn.addEventListener('click', () => {
        this.notifyActivity();
        const quality = btn.dataset.quality;
        this.setActiveQuality(quality);
        this.handlers.onQualityChange?.(quality);
      });
    }

    // Dismiss drawer on outside pointerdown without passing clicks through to 3D wood
    document.addEventListener('pointerdown', (event) => {
      if (this.drawerOpen && this.els.nav && !this.els.nav.contains(event.target)) {
        this.markPanelDismissed();
        this.setDrawerOpen(false);
      }
    }, true);

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.drawerOpen) {
        event.stopImmediatePropagation();
        this.setDrawerOpen(false);
      }
    });
  }

  _syncVolumeUI() {
    const v = this.state.volumes;
    if (this.els.sliderFire) this.els.sliderFire.value = String(v.fire);
    if (this.els.sliderCrackle) this.els.sliderCrackle.value = String(v.crackle);
    if (this.els.sliderOcean) this.els.sliderOcean.value = String(v.ocean);
    if (this.els.sliderWind) this.els.sliderWind.value = String(v.wind ?? 0.42);
    if (this.els.valFire) this.els.valFire.textContent = `${Math.round(v.fire * 100)}%`;
    if (this.els.valCrackle) this.els.valCrackle.textContent = `${Math.round(v.crackle * 100)}%`;
    if (this.els.valOcean) this.els.valOcean.textContent = `${Math.round(v.ocean * 100)}%`;
    if (this.els.valWind) this.els.valWind.textContent = `${Math.round((v.wind ?? 0.42) * 100)}%`;
  }

  setSoundState({ unlocked, muted }) {
    document.body.classList.toggle('sound-locked', !unlocked);
    if (this.els.btnSoundLabel) {
      this.els.btnSoundLabel.textContent = !unlocked || muted ? '音をつける' : '消音にする';
    }
  }

  syncHearthState({ lit, hasFuel, hasPrevious }) {
    if (this.els.hearthStatus) {
      this.els.hearthStatus.textContent = lit
        ? (hasFuel ? '燃焼中' : '熾火')
        : (hasFuel ? '着火待ち' : '薪を組む');
    }
    if (this.els.btnIgnite) {
      this.els.btnIgnite.hidden = lit;
      this.els.btnIgnite.disabled = !hasFuel;
    }
    if (this.els.btnRestore) {
      this.els.btnRestore.hidden = !hasPrevious;
    }
    if (this.els.btnRebuild) {
      this.els.btnRebuild.textContent = lit ? '最初から組む' : '組み直す';
    }
  }

  setActiveMood(moodId) {
    for (const btn of this.els.moodButtons) {
      const active = btn.dataset.mood === moodId;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', String(active));
    }
  }

  setActiveQuality(qualityId) {
    for (const btn of this.els.qualityButtons) {
      const active = btn.dataset.quality === qualityId;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', String(active));
    }
  }

  setResolutionReadout(label, width, height, fps = null) {
    if (this.els.resolutionReadout) {
      const fpsPart = fps ? ` · ${fps}fps` : '';
      this.els.resolutionReadout.textContent = `${label} · ${width}×${height}${fpsPart}`;
    }
  }

  setDrawerOpen(open) {
    this.drawerOpen = Boolean(open);
    if (this.els.drawer) {
      this.els.drawer.hidden = !this.drawerOpen;
    }
    if (this.els.btnMenu) {
      this.els.btnMenu.classList.toggle('is-active', this.drawerOpen);
      this.els.btnMenu.setAttribute('aria-expanded', String(this.drawerOpen));
    }
    if (this.drawerOpen) {
      document.body.classList.remove('ui-idle');
      if (this.idleTimer) window.clearTimeout(this.idleTimer);
    } else {
      this.notifyActivity();
    }
  }

  markPanelDismissed() {
    this._panelDismissedAt = performance.now();
  }

  wasPanelJustDismissed() {
    return performance.now() - this._panelDismissedAt < 320;
  }

  toggleZen() {
    this.zenHidden = !this.zenHidden;
    document.body.classList.toggle('ui-hidden', this.zenHidden);
    if (this.zenHidden) {
      this.setDrawerOpen(false);
    } else {
      this.notifyActivity();
    }
  }

  toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  notifyActivity() {
    if (this.zenHidden) return;
    document.body.classList.remove('ui-idle');
    if (this.idleTimer) window.clearTimeout(this.idleTimer);

    if (this.drawerOpen) return;

    this.idleTimer = window.setTimeout(() => {
      if (!this.drawerOpen && !document.body.classList.contains('is-grabbing')) {
        document.body.classList.add('ui-idle');
      }
    }, this.state.idleHideMs);
  }
}
