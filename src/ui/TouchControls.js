/**
 * Multi-Touch Landscape Flight Controls for Airbus A320neo Mobile Mode.
 * Uses Pointer Events with per-pointerId tracking so the pilot can simultaneously:
 *   - Fly the virtual Airbus Sidestick (pitch & roll) with left thumb
 *   - Hold Rudder / Nosewheel Steering (◀ / ▶)
 *   - Slide the vertical Airbus Thrust Lever (IDLE..TOGA + REV detent) with right thumb
 *   - Tap/hold Flaps, Landing Gear, Speedbrakes, Reverse, Wheel Brakes & Camera!
 */

export class TouchControls {
  constructor(physics, callbacks) {
    this.physics = physics;
    this.cb = callbacks; // { onSyncUI, onCycleCamera, onUnlockAudio }

    this.enabled = false;
    this.pitch = 0;
    this.roll = 0;
    this.yaw = 0;
    this.braking = false;

    this.stickPointerId = null;
    this.throttlePointerId = null;
    this.rudLeftPointers = new Set();
    this.rudRightPointers = new Set();
    this.brakePointers = new Set();

    this.elOverlay    = document.getElementById('mobile-controls');
    this.elStickBase  = document.getElementById('touch-stick-base');
    this.elStickKnob  = document.getElementById('touch-stick-knob');
    this.elThrTrack   = document.getElementById('touch-throttle-track');
    this.elThrFill    = document.getElementById('touch-throttle-fill');
    this.elThrHandle  = document.getElementById('touch-throttle-handle');
    this.elThrVal     = document.getElementById('touch-throttle-val');

    this.elRudL       = document.getElementById('tc-rud-l');
    this.elRudR       = document.getElementById('tc-rud-r');
    this.elFlapDn     = document.getElementById('tc-flap-dn');
    this.elFlapUp     = document.getElementById('tc-flap-up');
    this.elFlapLbl    = document.getElementById('tc-flap-lbl');
    this.elGear       = document.getElementById('tc-gear');
    this.elSpoiler    = document.getElementById('tc-spoiler');
    this.elRev        = document.getElementById('tc-rev');
    this.elBrake      = document.getElementById('tc-brake');
    this.elCam        = document.getElementById('tc-cam');
    this.elGyro       = document.getElementById('tc-gyro');

    // Optional Gyroscope / Accelerometer tilt steering (Mobile Mode)
    this.gyroEnabled = false;
    this.gyroCalibrated = false;
    this.gyroBaseBeta = 0;
    this.gyroBaseGamma = 0;
    this.gyroPitch = 0;
    this.gyroRoll = 0;
    this._onDeviceOrientation = (e) => this._handleOrientation(e);

    this._bindEvents();
  }

  _handleOrientation(e) {
    if (!this.gyroEnabled || !this.enabled) return;
    // Detect landscape screen orientation so tilt feels natural!
    const angle = (screen.orientation && typeof screen.orientation.angle === 'number')
      ? screen.orientation.angle
      : (typeof window.orientation === 'number' ? window.orientation : 90);
    const beta = typeof e.beta === 'number' ? e.beta : 0;   // front/back tilt
    const gamma = typeof e.gamma === 'number' ? e.gamma : 0; // left/right tilt

    // Map device axes cleanly for landscape left/right hold
    const rollAxis = angle === -90 || angle === 270 ? -beta : beta;
    const pitchAxis = angle === -90 || angle === 270 ? gamma : -gamma;

    if (!this.gyroCalibrated) {
      this.gyroBaseBeta = rollAxis;
      this.gyroBaseGamma = pitchAxis;
      this.gyroCalibrated = true;
    }

    const deadzone = (v, dz = 2.0) => (Math.abs(v) < dz ? 0 : (v - Math.sign(v) * dz));
    const clamp = (v) => Math.max(-1, Math.min(1, v));
    this.gyroRoll = clamp(deadzone(rollAxis - this.gyroBaseBeta, 2.2) / 22.0);
    this.gyroPitch = clamp(deadzone(pitchAxis - this.gyroBaseGamma, 2.2) / 18.0);
  }

  async toggleGyro() {
    if (this.gyroEnabled) {
      this.gyroEnabled = false;
      this.gyroPitch = 0;
      this.gyroRoll = 0;
      window.removeEventListener('deviceorientation', this._onDeviceOrientation);
      if (this.elGyro) this.elGyro.classList.remove('active');
      return false;
    }
    if (typeof window.DeviceOrientationEvent === 'undefined') {
      if (this.elGyro) this.elGyro.textContent = 'BRAK ŻYRO';
      return false;
    }
    // iOS 13+ requires explicit permission gesture!
    if (typeof window.DeviceOrientationEvent.requestPermission === 'function') {
      try {
        const res = await window.DeviceOrientationEvent.requestPermission();
        if (res !== 'granted') return false;
      } catch (_) {
        return false;
      }
    }
    this.gyroCalibrated = false;
    this.gyroEnabled = true;
    window.addEventListener('deviceorientation', this._onDeviceOrientation);
    if (this.elGyro) this.elGyro.classList.add('active');
    return true;
  }

  setEnabled(on) {
    this.enabled = Boolean(on);
    if (this.elOverlay) {
      this.elOverlay.classList.toggle('hidden', !this.enabled);
    }
    if (!this.enabled) {
      this.resetInputs();
    }
  }

  resetInputs() {
    this.pitch = 0;
    this.roll = 0;
    this.yaw = 0;
    this.gyroPitch = 0;
    this.gyroRoll = 0;
    this.gyroCalibrated = false;
    this.braking = false;
    this.stickPointerId = null;
    this.throttlePointerId = null;
    this.rudLeftPointers.clear();
    this.rudRightPointers.clear();
    this.brakePointers.clear();
    this._updateStickVisual(0, 0);
  }

  _bindEvents() {
    if (!this.elOverlay) return;

    // Prevent browser scroll/zoom/context menu on touch controls
    this.elOverlay.addEventListener('contextmenu', (e) => e.preventDefault());

    // --- 1. Virtual Airbus Sidestick (Left Thumb) ---
    const updateStickFromEvent = (e) => {
      const rect = this.elStickBase.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const maxR = rect.width * 0.38;
      let dx = e.clientX - cx;
      let dy = e.clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxR) {
        dx = (dx / dist) * maxR;
        dy = (dy / dist) * maxR;
      }
      const nx = dx / maxR; // +right roll
      const ny = dy / maxR; // +down = pull back = nose UP (+pitch)!
      // Subtle 6% center deadzone + smooth precision curve (expo 1.35)
      const curve = (v) => {
        const a = Math.abs(v);
        if (a < 0.06) return 0;
        const n = (a - 0.06) / 0.94;
        return Math.sign(v) * Math.pow(n, 1.35);
      };
      this.roll = curve(nx);
      this.pitch = curve(ny);
      this._updateStickVisual(dx, dy);
    };

    this.elStickBase.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      this.cb.onUnlockAudio?.();
      if (this.stickPointerId !== null) return;
      this.stickPointerId = e.pointerId;
      this.elStickBase.setPointerCapture(e.pointerId);
      this.elStickBase.classList.add('active');
      updateStickFromEvent(e);
    });
    this.elStickBase.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stickPointerId) return;
      e.stopPropagation();
      updateStickFromEvent(e);
    });
    const endStick = (e) => {
      if (e.pointerId !== this.stickPointerId) return;
      this.stickPointerId = null;
      this.roll = 0;
      this.pitch = 0;
      this.elStickBase.classList.remove('active');
      this._updateStickVisual(0, 0);
    };
    this.elStickBase.addEventListener('pointerup', endStick);
    this.elStickBase.addEventListener('pointercancel', endStick);

    // --- 2. Vertical Airbus Thrust Lever (Right Thumb, with bottom REV detent!) ---
    const updateThrottleFromEvent = (e) => {
      const rect = this.elThrTrack.getBoundingClientRect();
      // Top = 100% TOGA, 82% down = 0% IDLE, bottom 18% = REV detent on ground!
      const rawFrac = 1.0 - (e.clientY - rect.top) / rect.height; // 1 top .. 0 bottom
      const clamped = Math.max(0, Math.min(1, rawFrac));
      this.physics.autothrottle = false;

      if (clamped < 0.14 && this.physics.anyMainOnGround) {
        this.physics.input.throttle = 0;
        this.physics.reverserTarget = 1;
      } else {
        this.physics.reverserTarget = 0;
        const thr = Math.max(0, Math.min(1, (clamped - 0.14) / 0.86));
        this.physics.input.throttle = thr;
      }
      this.cb.onSyncUI?.();
    };

    this.elThrTrack.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      this.cb.onUnlockAudio?.();
      if (this.throttlePointerId !== null) return;
      this.throttlePointerId = e.pointerId;
      this.elThrTrack.setPointerCapture(e.pointerId);
      updateThrottleFromEvent(e);
    });
    this.elThrTrack.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.throttlePointerId) return;
      e.stopPropagation();
      updateThrottleFromEvent(e);
    });
    const endThr = (e) => {
      if (e.pointerId !== this.throttlePointerId) return;
      this.throttlePointerId = null;
    };
    this.elThrTrack.addEventListener('pointerup', endThr);
    this.elThrTrack.addEventListener('pointercancel', endThr);

    // --- 3. Multi-touch Hold Buttons (Rudder Left/Right & Wheel Brakes) ---
    const bindHold = (el, set, onChange) => {
      el.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        this.cb.onUnlockAudio?.();
        set.add(e.pointerId);
        el.setPointerCapture(e.pointerId);
        el.classList.add('pressed');
        onChange();
      });
      const release = (e) => {
        if (!set.has(e.pointerId)) return;
        set.delete(e.pointerId);
        if (set.size === 0) el.classList.remove('pressed');
        onChange();
      };
      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
    };

    const refreshYaw = () => {
      this.yaw = (this.rudRightPointers.size > 0 ? 1 : 0) - (this.rudLeftPointers.size > 0 ? 1 : 0);
    };
    bindHold(this.elRudL, this.rudLeftPointers, refreshYaw);
    bindHold(this.elRudR, this.rudRightPointers, refreshYaw);
    bindHold(this.elBrake, this.brakePointers, () => {
      this.braking = this.brakePointers.size > 0;
    });

    // --- 4. Quick Mechanical Action Tap Buttons ---
    const bindTap = (el, fn) => {
      el.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        this.cb.onUnlockAudio?.();
        fn();
        this.cb.onSyncUI?.();
      });
    };

    bindTap(this.elFlapUp, () => {
      this.physics.flapsDetent = Math.min(4, this.physics.flapsDetent + 1);
    });
    bindTap(this.elFlapDn, () => {
      this.physics.flapsDetent = Math.max(0, this.physics.flapsDetent - 1);
    });
    bindTap(this.elGear, () => {
      this.physics.gearTarget = this.physics.gearTarget ? 0 : 1;
    });
    bindTap(this.elSpoiler, () => {
      this.physics.spoilersManual = this.physics.spoilersManual > 0.1 ? 0 : 1;
    });
    bindTap(this.elRev, () => {
      if (this.physics.anyMainOnGround) {
        this.physics.input.throttle = 0;
        this.physics.reverserTarget = this.physics.reverserTarget ? 0 : 1;
      }
    });
    bindTap(this.elCam, () => {
      this.cb.onCycleCamera?.();
    });
    if (this.elGyro) {
      this.elGyro.addEventListener('click', (e) => {
        e.stopPropagation();
        this.cb.onUnlockAudio?.();
        this.toggleGyro();
      });
    }
  }

  _updateStickVisual(dx, dy) {
    if (!this.elStickKnob) return;
    this.elStickKnob.style.transform = `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px))`;
  }

  syncVisuals(flapLabel) {
    if (!this.enabled) return;
    const p = this.physics;
    const isRev = p.reverserTarget > 0.5 || p.reverserPos > 0.35;
    const visualFrac = isRev ? 0.06 : (0.14 + p.input.throttle * 0.86);
    const pctBottom = visualFrac * 100;

    if (this.elThrFill) {
      this.elThrFill.style.height = `${pctBottom}%`;
      this.elThrFill.classList.toggle('rev', isRev);
    }
    if (this.elThrHandle) {
      this.elThrHandle.style.bottom = `calc(${pctBottom}% - 12px)`;
      this.elThrHandle.classList.toggle('rev', isRev);
    }
    if (this.elThrVal) {
      this.elThrVal.textContent = isRev ? 'REV' : `${Math.round(p.n1 * 100)}%`;
      this.elThrVal.classList.toggle('rev', isRev);
    }
    if (this.elFlapLbl) this.elFlapLbl.textContent = `FLAP ${flapLabel}`;
    if (this.elGear) {
      this.elGear.textContent = p.gearTarget ? 'GEAR ▼' : 'GEAR ▲';
      this.elGear.classList.toggle('active', p.gearTarget === 1);
    }
    if (this.elSpoiler) {
      const spOn = p.spoilersPos > 0.15 || p.spoilersManual > 0.1;
      this.elSpoiler.classList.toggle('active', spOn);
    }
    if (this.elRev) {
      this.elRev.classList.toggle('active', isRev);
      this.elRev.classList.toggle('disabled', !p.anyMainOnGround);
    }
  }
}
