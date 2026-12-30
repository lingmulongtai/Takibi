import { FUELS } from '../graphics/hearth.js';
import { Firewood } from '../graphics/firewood.js';

const byId = id => document.getElementById(id);
const clamp = value => Math.max(-0.22, Math.min(0.22, value));

export class HearthControls {
  constructor(pipeline, controls, resetFire) {
    this.pipeline = pipeline;
    this.controls = controls;
    this.resetFire = resetFire;
    this.kind = 'pine';
    this.panel = byId('fuel-panel');
    this.map = byId('layout-map');
    this.angle = byId('angle');
    this.pitchInput = byId('pitch');
    this.previous = null;
    this.customPose = false;
    this.history = [];
    this._lastMapSig = '';
    for (const [id, fuel] of Object.entries(FUELS)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pill';
      button.setAttribute('role', 'radio');
      button.dataset.fuel = id;
      button.textContent = fuel.label;
      button.addEventListener('click', () => this.select(id));
      byId('fuel-options').append(button);
    }
    this.select(this.kind);
    byId('btn-fuel').onclick = () => this.open(this.panel.hidden);
    byId('build').onclick = byId('start-build').onclick = () => this.begin();
    byId('fuel-back').onclick = () => this.close();
    byId('place').onclick = () => this.stoke();
    byId('undo').onclick = () => {
      if (!this.pipeline.firewood.logs.length) return;
      this.pipeline.firewood.logs.pop();
      const last = this.history.pop();
      if (last && !this.customPose) {
        this.x = last.x;
        this.z = last.z;
        this.angle.value = last.angle;
        this.pitchInput.value = last.pitch;
        this.customPose = true;
        this._syncBuildMeta();
        this.draw(true);
      } else if (this.customPose) {
        this._syncBuildMeta();
        this.draw(true);
      } else {
        this.suggest();
      }
    };
    byId('ignite').onclick = () => {
      if (!this.pipeline.firewood.ignite()) return;
      this.previous = null;
      this.pipeline.triggerSparkBurst(8, false, [0, 0.09, 0]);
      this.close();
    };
    this.angle.oninput = this.pitchInput.oninput = () => {
      this.customPose = true;
      this.draw(true);
    };
    byId('btn-settings').addEventListener('click', () => {
      if (!this.previous && !this.panel.hidden) this.open(false);
    }, true);
    this.map.onpointerdown = event => {
      this.map.setPointerCapture(event.pointerId);
      this.position(event);
    };
    this.map.onpointermove = event => {
      if (this.map.hasPointerCapture(event.pointerId)) this.position(event);
    };
    this.map.onkeydown = event => {
      const offsets = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
      const delta = offsets[event.key];
      if (!delta) return;
      event.preventDefault();
      this.customPose = true;
      this.x = clamp(this.x + delta[0] * 0.01);
      this.z = clamp(this.z + delta[1] * 0.01);
      this.draw(true);
    };
    document.addEventListener('keydown', event => {
      if (!this.panel.hidden && event.key === 'Escape' && !this.controls.drawerOpen) this.close();
    });
    document.addEventListener('pointerdown', event => {
      if (!this.previous && !this.panel.hidden && !this.panel.contains(event.target)
          && !byId('btn-fuel').contains(event.target)) {
        this.controls.markPanelDismissed?.();
        this.open(false);
      }
    });
  }

  select(kind) {
    this.kind = kind;
    const { label, hint } = FUELS[kind];
    byId('selected-fuel').textContent = label;
    byId('btn-fuel').setAttribute('aria-label', '薪を選ぶ　' + label);
    byId('fuel-hint').textContent = hint;
    for (const button of byId('fuel-options').children) {
      const active = button.dataset.fuel === kind;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-checked', String(active));
    }
    if (this.previous) this.draw(true);
  }

  open(show) {
    this.controls.fuelOpen = show;
    if (show) this.controls.setDrawerOpen(false);
    else this.controls.notifyActivity();
    this.panel.hidden = !show;
    byId('btn-fuel').setAttribute('aria-expanded', String(show));
    byId('build').hidden = !!this.previous;
    byId('placement').hidden = !this.previous;
    byId('fuel-back').textContent = this.previous ? '元の焚き火に戻る' : '閉じる';
    byId('fuel-title').textContent = '薪を選ぶ';
    document.body.classList.toggle('building', !!this.previous);
  }

  begin() {
    // Park the live fire unchanged, so leaving the editor costs no fuel.
    this.previous = { firewood: this.pipeline.firewood, kind: this.kind };
    this.customPose = false;
    this.history = [];
    this._lastMapSig = '';
    this.pipeline.setFirewood(new Firewood(this.previous.firewood.heightAt, false));
    this.resetFire(0);
    this.open(true);
    this.suggest();
    this.select('twig');
    this.map.focus();
  }

  close() {
    if (this.previous) {
      const { firewood, kind } = this.previous;
      this.previous = null;
      this.pipeline.setFirewood(firewood);
      this.resetFire(firewood.power);
      this.select(kind);
    }
    this.open(false);
    if (document.body.classList.contains('sound-locked')) byId('sound-prompt').focus();
    else byId('btn-stoke').focus();
  }

  stoke() {
    const wood = this.pipeline.firewood;
    if (!this.previous) {
      if (!this.panel.hidden) this.open(false);
      return wood.add(this.kind);
    }
    const snapshot = { x: this.x, z: this.z, angle: this.angle.value, pitch: this.pitchInput.value };
    if (wood.add(this.kind, { x: this.x, z: this.z, yaw: this.yaw, pitch: this.pitch })) {
      this.history.push(snapshot);
      this.customPose = false;
      this.suggest();
    }
  }

  _syncBuildMeta() {
    const n = this.pipeline.firewood.logs.length;
    byId('fuel-title').textContent = '薪を組む　' + n + '本';
    byId('ignite').disabled = byId('undo').disabled = n === 0;
    byId('place').disabled = this.pipeline.firewood.full;
  }

  suggest() {
    const n = this.pipeline.firewood.logs.length;
    const offset = n % 2 ? 0.085 : -0.085;
    const across = n % 4 < 2;
    this.x = across ? 0 : offset;
    this.z = across ? offset : 0;
    this.angle.value = across ? 0 : 90;
    this.pitchInput.value = 0;
    this._syncBuildMeta();
    this.draw(true);
  }

  get isBuilding() { return Boolean(this.previous); }
  get pitch() { return Number(this.pitchInput.value) * Math.PI / 180; }
  get yaw() { return Number(this.angle.value) * Math.PI / 180; }

  closeIfNotBuilding() {
    if (!this.previous && !this.panel.hidden) this.open(false);
  }

  position(event) {
    const rect = this.map.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    this.customPose = true;
    this.x = clamp(((event.clientX - rect.left) / w - 0.5) * 0.96);
    this.z = clamp((0.5 - (event.clientY - rect.top) / h) * 0.96);
    this.draw(true);
  }

  update() {
    const wood = this.pipeline.firewood;
    const full = wood.full;
    const cooling = wood.cooling;
    const stoke = byId('btn-stoke');
    if (stoke.disabled !== full) {
      stoke.disabled = full;
      stoke.title = full ? '薪が燃えて隙間ができるまでお待ちください' : '薪をくべる (Space)';
      stoke.querySelector('span').textContent = full ? '満杯' : '薪をくべる';
    }
    stoke.classList.toggle('is-cooling', cooling);
    if (this.previous) {
      byId('place').classList.toggle('is-cooling', cooling);
      this.draw(false);
    }
  }

  _mapSignature() {
    const logs = this.pipeline.firewood.logs;
    let sig = `${this.kind}|${this.x.toFixed(3)}|${this.z.toFixed(3)}|${this.angle.value}|${this.pitchInput.value}|${logs.length}`;
    for (let i = 0; i < logs.length; i++) {
      const { a, b } = logs[i];
      sig += `|${Math.round(a[0] * 1000)},${Math.round(a[2] * 1000)},${Math.round(b[0] * 1000)},${Math.round(b[2] * 1000)}`;
    }
    return sig;
  }

  draw(force = false) {
    const sig = this._mapSignature();
    if (!force && sig === this._lastMapSig) return;
    this._lastMapSig = sig;

    const ctx = this.map.getContext('2d');
    // Top view matches the main camera: positive z points towards the sea.
    ctx.setTransform(300, 0, 0, -300, 144, 144);
    ctx.fillStyle = '#101421';
    ctx.fillRect(-0.48, -0.48, 0.96, 0.96);
    ctx.fillStyle = '#302c32';
    ctx.beginPath();
    ctx.arc(0, -0.038, 0.245, 0, 2 * Math.PI);
    ctx.fill();
    // Placement drag boundary (±0.22 m)
    ctx.save();
    ctx.lineWidth = 0.008;
    ctx.strokeStyle = 'rgba(255, 224, 190, 0.26)';
    ctx.setLineDash([0.024, 0.018]);
    ctx.strokeRect(-0.22, -0.22, 0.44, 0.44);
    ctx.restore();
    ctx.lineCap = 'round';
    function beam(x, z, u, v, radius, color) {
      ctx.lineWidth = radius * 2;
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(x, z);
      ctx.lineTo(u, v);
      ctx.stroke();
    }
    for (const { a, b, radius } of this.pipeline.firewood.logs) {
      beam(a[0], a[2], b[0], b[2], radius, '#a78a72');
      beam(a[0], a[2], b[0], b[2], radius * 0.78, '#60483d');
    }
    const fuel = FUELS[this.kind];
    const half = Math.cos(this.pitch) * fuel.length / 2;
    const dx = Math.cos(this.yaw) * half;
    const dz = Math.sin(this.yaw) * half;
    beam(this.x - dx, this.z - dz, this.x + dx, this.z + dz, fuel.radius, '#ffb26b');
    if (this.pitch) {
      const x = this.x + dx * Math.sign(this.pitch);
      const z = this.z + dz * Math.sign(this.pitch);
      beam(x, z, x, z, fuel.radius, '#fff2d9');
    }
    for (const [output, slider] of [['degrees', this.angle], ['slope', this.pitchInput]]) {
      if (byId(output).value !== slider.value + '°') byId(output).value = slider.value + '°';
    }
  }
}
