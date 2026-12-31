/**
 * Direct 3D tactile firewood manipulation, diegetic hearth ignition,
 * gentle camera parallax, and keyboard shortcuts.
 */
export class InteractionController {
  constructor(canvas, callbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;

    this.targetOffset = { x: 0, y: 0 };
    this.currentOffset = { x: 0, y: 0 };
    this.hoverLog = null;
    this.hearthHover = false;

    this.activePointerId = null;
    this.secondPointerId = null;
    this.pointers = new Map();
    this.prevPinchAngle = null;
    this.prevPinchDist = null;
    this.rotatingByButton = false;
    this.lastClientX = 0;
    this.lastClientY = 0;

    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);
    this._onPointerLeave = this._onPointerLeave.bind(this);
    this._onWheel = this._onWheel.bind(this);
    this._onDblClick = this._onDblClick.bind(this);
    this._onContextMenu = this._onContextMenu.bind(this);
    this._onKeyDown = this._onKeyDown.bind(this);

    canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove, { passive: true });
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
    window.addEventListener('pointerleave', this._onPointerLeave, { passive: true });
    canvas.addEventListener('wheel', this._onWheel, { passive: false });
    canvas.addEventListener('dblclick', this._onDblClick);
    canvas.addEventListener('contextmenu', this._onContextMenu);
    window.addEventListener('keydown', this._onKeyDown);
  }

  _rayAt(clientX, clientY) {
    return this.callbacks.screenToRay?.(clientX, clientY, this.currentOffset) ?? null;
  }

  _syncCursorClasses() {
    const grabbing = Boolean(this.callbacks.isGrabbing?.());
    document.body.classList.toggle('is-grabbing', grabbing);
    document.body.classList.toggle('is-hover-log', !grabbing && Boolean(this.hoverLog));
    document.body.classList.toggle('is-hover-hearth', !grabbing && !this.hoverLog && this.hearthHover);
  }

  _updateHover(clientX, clientY) {
    const ray = this._rayAt(clientX, clientY);
    if (!ray) return;
    const hit = this.callbacks.pickLog?.(ray.ro, ray.rd) ?? null;
    this.hoverLog = hit ? hit.log : null;
    this.hearthHover = !hit && Boolean(this.callbacks.canIgniteAt?.(ray.ro, ray.rd));
    this._syncCursorClasses();
  }

  _onPointerDown(event) {
    this.callbacks.onUserActivity?.();
    if (this.callbacks.wasPanelJustDismissed?.()) return;

    this.callbacks.onFirstGesture?.();
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    // Second touch finger while holding a log enables two-finger twist (yaw) and pinch/spread (tilt)
    if (this.activePointerId !== null && event.pointerId !== this.activePointerId) {
      if (this.secondPointerId === null && this.callbacks.isGrabbing?.()) {
        this.secondPointerId = event.pointerId;
        const p1 = this.pointers.get(this.activePointerId);
        const p2 = this.pointers.get(this.secondPointerId);
        if (p1 && p2) {
          this.prevPinchAngle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
          this.prevPinchDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        }
      }
      return;
    }

    // Right-button drag while already holding rotates/tilts the held log
    if (event.button === 2) {
      if (this.callbacks.isGrabbing?.()) {
        this.rotatingByButton = true;
        this.lastClientX = event.clientX;
        this.lastClientY = event.clientY;
      }
      return;
    }
    if (event.button !== 0) return;

    const ray = this._rayAt(event.clientX, event.clientY);
    if (!ray) return;

    const hit = this.callbacks.pickLog?.(ray.ro, ray.rd);
    if (hit) {
      const started = this.callbacks.onStartGrab?.(hit, ray.ro, ray.rd);
      if (started) {
        this.activePointerId = event.pointerId;
        this.hoverLog = hit.log;
        this.hearthHover = false;
        this.lastClientX = event.clientX;
        this.lastClientY = event.clientY;
        try {
          this.canvas.setPointerCapture(event.pointerId);
        } catch {
          // Synthetic mouse events in tests may not have an active pointer id
        }
        this._syncCursorClasses();
        return;
      }
    }

    // Clicking the coal bed directly either lights an unlit pile or stirs a lit fire
    if (this.callbacks.pickHearth?.(ray.ro, ray.rd)) {
      this.callbacks.onHearthTap?.();
    }
  }

  _onPointerMove(event) {
    if (this.pointers.has(event.pointerId)) {
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    }

    // Two-finger twist/tilt while holding a log on touch screens
    if (this.secondPointerId !== null && this.callbacks.isGrabbing?.()) {
      const p1 = this.pointers.get(this.activePointerId);
      const p2 = this.pointers.get(this.secondPointerId);
      if (p1 && p2) {
        const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
        const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        if (this.prevPinchAngle !== null) {
          let dAngle = angle - this.prevPinchAngle;
          if (dAngle > Math.PI) dAngle -= Math.PI * 2;
          if (dAngle < -Math.PI) dAngle += Math.PI * 2;
          this.callbacks.onRotateGrab?.(-dAngle * 1.15);
        }
        if (this.prevPinchDist !== null) {
          this.callbacks.onTiltGrab?.((dist - this.prevPinchDist) * 0.006);
        }
        this.prevPinchAngle = angle;
        this.prevPinchDist = dist;
      }
      return;
    }

    // Active grab movement (or right-drag / Alt-drag rotation)
    if (this.activePointerId === event.pointerId && this.callbacks.isGrabbing?.()) {
      this.callbacks.onUserActivity?.();
      const dx = event.clientX - this.lastClientX;
      const dy = event.clientY - this.lastClientY;
      this.lastClientX = event.clientX;
      this.lastClientY = event.clientY;
      if (this.rotatingByButton || event.altKey || (event.buttons & 2)) {
        this.callbacks.onRotateGrab?.(dx * 0.012);
        this.callbacks.onTiltGrab?.(-dy * 0.010);
        return;
      }
      const ray = this._rayAt(event.clientX, event.clientY);
      if (ray) this.callbacks.onMoveGrab?.(ray.ro, ray.rd);
      return;
    }

    const w = window.innerWidth || 1;
    const h = window.innerHeight || 1;
    const nx = (event.clientX / w) * 2 - 1;
    const ny = -((event.clientY / h) * 2 - 1);
    this.targetOffset.x = Math.max(-1, Math.min(1, nx));
    this.targetOffset.y = Math.max(-1, Math.min(1, ny));
    this.callbacks.onUserActivity?.();

    if (event.target === this.canvas) {
      this._updateHover(event.clientX, event.clientY);
    } else if (this.hoverLog || this.hearthHover) {
      this.hoverLog = null;
      this.hearthHover = false;
      this._syncCursorClasses();
    }
  }

  _onPointerUp(event) {
    this.pointers.delete(event.pointerId);
    if (event.button === 2) {
      this.rotatingByButton = false;
    }
    if (event.pointerId === this.secondPointerId) {
      this.secondPointerId = null;
      this.prevPinchAngle = null;
      this.prevPinchDist = null;
      return;
    }
    if (event.pointerId !== this.activePointerId) return;

    this.activePointerId = null;
    this.secondPointerId = null;
    this.prevPinchAngle = null;
    this.prevPinchDist = null;
    this.rotatingByButton = false;
    if (this.canvas.hasPointerCapture?.(event.pointerId)) {
      this.canvas.releasePointerCapture(event.pointerId);
    }
    this.callbacks.onReleaseGrab?.();
    this._updateHover(event.clientX, event.clientY);
  }

  _onPointerLeave() {
    if (!this.callbacks.isGrabbing?.()) {
      this.targetOffset.x = 0;
      this.targetOffset.y = 0;
      this.hoverLog = null;
      this.hearthHover = false;
      this._syncCursorClasses();
    }
  }

  _onWheel(event) {
    if (!this.callbacks.isGrabbing?.()) return;
    event.preventDefault();
    const step = Math.sign(event.deltaY) * Math.min(1.5, Math.max(0.35, Math.abs(event.deltaY) / 100));
    if (event.shiftKey) {
      this.callbacks.onTiltGrab?.(-step * 0.14);
    } else {
      this.callbacks.onRotateGrab?.(step * 0.18);
    }
  }

  _onDblClick(event) {
    if (this.callbacks.wasPanelJustDismissed?.()) return;
    const ray = this._rayAt(event.clientX, event.clientY);
    if (!ray) return;
    // Double-clicking the hearth (even through stacked logs) strikes sparks to ignite
    const hit = this.callbacks.pickLog?.(ray.ro, ray.rd);
    const onHearthLog = hit && !hit.log.stock && Math.hypot(hit.point[0], hit.point[2]) < 0.48;
    if (onHearthLog || this.callbacks.pickHearth?.(ray.ro, ray.rd)) {
      this.callbacks.onFirstGesture?.();
      this.callbacks.onHearthTap?.();
    }
  }

  _onContextMenu(event) {
    if (this.callbacks.isGrabbing?.() || this.hoverLog) {
      event.preventDefault();
    }
  }

  _onKeyDown(event) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) return;

    const key = event.key.toLowerCase();

    if (this.callbacks.isGrabbing?.()) {
      if (key === 'q' || event.key === 'ArrowLeft') {
        event.preventDefault();
        this.callbacks.onRotateGrab?.(-0.16);
        return;
      }
      if (key === 'e' || event.key === 'ArrowRight') {
        event.preventDefault();
        this.callbacks.onRotateGrab?.(0.16);
        return;
      }
      if (key === 'w' || event.key === 'ArrowUp') {
        event.preventDefault();
        this.callbacks.onTiltGrab?.(0.12);
        return;
      }
      if (key === 's' || event.key === 'ArrowDown') {
        event.preventDefault();
        this.callbacks.onTiltGrab?.(-0.12);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        this.activePointerId = null;
        this.callbacks.onReleaseGrab?.();
        this._syncCursorClasses();
        return;
      }
    }

    if (key === ' ') {
      if (event.target.closest?.('button, [role="button"], a')) return;
      event.preventDefault();
      if (!event.repeat) {
        this.callbacks.onFirstGesture?.();
        this.callbacks.onSpaceAction?.();
      }
    } else if (key === 'r') {
      event.preventDefault();
      this.callbacks.onToggleRebuild?.();
    } else if (key === 'm') {
      event.preventDefault();
      this.callbacks.onToggleSound?.();
    } else if (key === 'f') {
      event.preventDefault();
      this.callbacks.onToggleFullscreen?.();
    } else if (key === 'h') {
      event.preventDefault();
      this.callbacks.onToggleZen?.();
    }
  }

  update(dt) {
    // Hold camera steady while carrying/placing a log so placement stays exact
    if (this.callbacks.isGrabbing?.()) {
      return this.currentOffset;
    }
    const smooth = 1 - Math.exp(-Math.min(dt, 0.05) * 3.2);
    this.currentOffset.x += (this.targetOffset.x - this.currentOffset.x) * smooth;
    this.currentOffset.y += (this.targetOffset.y - this.currentOffset.y) * smooth;
    return this.currentOffset;
  }

  destroy() {
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);
    window.removeEventListener('pointerleave', this._onPointerLeave);
    this.canvas.removeEventListener('wheel', this._onWheel);
    this.canvas.removeEventListener('dblclick', this._onDblClick);
    this.canvas.removeEventListener('contextmenu', this._onContextMenu);
    window.removeEventListener('keydown', this._onKeyDown);
  }
}
