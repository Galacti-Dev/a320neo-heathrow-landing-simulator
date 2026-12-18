import * as THREE from 'three';

/**
 * Flight Approach & Landing Replay Recorder + 60fps Interpolated Playback Engine.
 * - Captures compact 20 Hz flight snapshots (up to 4 minutes) + touchdown smoke/sound events.
 * - Interpolates position (lerp), attitude (quaternion slerp), gear oleo/wheels, surfaces,
 *   flaps/spoilers/reversers, cockpit controls & PFD telemetry for silky smooth 0.25x–4x playback!
 */

const SAMPLE_INTERVAL_S = 0.05; // 20 Hz recording
const MAX_FRAMES = 4800;        // 4 minutes max (~240s)

const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _vSmoke = new THREE.Vector3();

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpAngleDeg(a, b, t) {
  let diff = ((b - a + 540) % 360) - 180;
  return (a + diff * t + 360) % 360;
}

export class ReplayManager {
  constructor() {
    this.frames = [];
    this.events = [];           // { t, x, y, z, impactFpm }
    this.touchdownTime = null;  // First touchdown timestamp for quick jump & timeline pin
    this.touchdownPos = null;   // { x, y, z } for dynamic flyby camera placement
    this._accum = 0;

    // Playback state
    this.active = false;
    this.playing = true;
    this.speed = 1.0;           // 0.25, 0.5, 1, 2, 4
    this.loop = true;
    this.autoDirector = false;
    this.showMiniHud = true;
    this.peakTouchdownFpm = null;
    this.playTime = 0;
    this._prevPlayTime = 0;

    // Reusable interpolated physics-like state object consumed by A320ModelController, CameraController, PFD & HUD!
    this.state = this._createEmptyState();
  }

  getRecommendedDirectorCamera() {
    if (!this.hasRecording) return null;
    const refT = this.touchdownTime !== null ? (this.playTime - this.touchdownTime) : null;
    if (refT !== null) {
      if (refT < -11) return 4;      // 5. Wieża (establishing approach)
      if (refT < -4.2) return 3;     // 4. Skrzydło (flaps & flare)
      if (refT < 1.6) return 5;      // 6. Podwozie (touchdown & tire smoke!)
      if (refT < 7.0) return 6;      // 7. Przelot (spotter side pass + reversers)
      return 7;                      // 8. Ogon (rollout overview)
    }
    const norm = this.duration > 0.1 ? (this.playTime - this.startTime) / this.duration : 0;
    if (norm < 0.33) return 4;
    if (norm < 0.66) return 3;
    return 7;
  }

  _createEmptyState() {
    return {
      position: new THREE.Vector3(),
      quaternion: new THREE.Quaternion(),
      velocity: new THREE.Vector3(),
      input: { pitch: 0, roll: 0, yaw: 0, throttle: 0.5, brakes: 0 },
      flapsDetent: 3,
      flapsPos: 0.75,
      gearTarget: 1,
      gearPos: 1,
      spoilersArmed: true,
      spoilersManual: 0,
      spoilersPos: 0,
      reverserTarget: 0,
      reverserPos: 0,
      autobrake: 2,
      n1: 0.5,
      fanAngle: 0,
      elevatorCmd: 0,
      aileronCmd: 0,
      rudderCmd: 0,
      trimPitch: 0,
      noseSteer: 0,
      gearState: {
        nose:  { onGround: false, compression: 0, wheelAngle: 0 },
        mainL: { onGround: false, compression: 0, wheelAngle: 0 },
        mainR: { onGround: false, compression: 0, wheelAngle: 0 },
      },
      wingFlex: 0.3,
      windSpeedKt: 0,
      windFromDeg: 270,
      simTime: 0,
      iasKt: 140,
      groundSpeedKt: 135,
      altitudeM: 200,
      aglM: 200,
      vsiFpm: -700,
      pitchDeg: 0,
      rollDeg: 0,
      headingDeg: 270,
      aoaDeg: 4,
      gLoad: 1.0,
      locDev: 0,
      gsDev: 0,
      distToThresholdM: 3000,
      stallWarning: false,
      overspeedWarning: false,
      onGround: false,
      anyMainOnGround: false,
      phase: 'APPROACH',
      touchdownData: null,
      bounceCount: 0,
      gearCollapsed: false,
    };
  }

  reset() {
    this.frames.length = 0;
    this.events.length = 0;
    this.touchdownTime = null;
    this.touchdownPos = null;
    this.peakTouchdownFpm = null;
    this._accum = 0;
    this.active = false;
    this.playing = true;
    this.playTime = 0;
    this._prevPlayTime = 0;
  }

  get duration() {
    if (this.frames.length < 2) return 0;
    return this.frames[this.frames.length - 1].t - this.frames[0].t;
  }

  get startTime() {
    return this.frames.length > 0 ? this.frames[0].t : 0;
  }

  get endTime() {
    return this.frames.length > 0 ? this.frames[this.frames.length - 1].t : 0;
  }

  get hasRecording() {
    return this.frames.length >= 10 && this.duration >= 0.5;
  }

  record(physics, dt) {
    if (this.active) return;
    this._accum += dt;
    if (this.frames.length > 0 && this._accum < SAMPLE_INTERVAL_S) return;
    this._accum = 0;

    // Avoid duplicate timestamps
    if (this.frames.length > 0 && physics.simTime <= this.frames[this.frames.length - 1].t) {
      return;
    }

    const f = {
      t: physics.simTime,
      px: physics.position.x,
      py: physics.position.y,
      pz: physics.position.z,
      qx: physics.quaternion.x,
      qy: physics.quaternion.y,
      qz: physics.quaternion.z,
      qw: physics.quaternion.w,
      flapsDetent: physics.flapsDetent,
      flapsPos: physics.flapsPos,
      gearTarget: physics.gearTarget,
      gearPos: physics.gearPos,
      spoilersArmed: physics.spoilersArmed,
      spoilersPos: physics.spoilersPos,
      reverserPos: physics.reverserPos,
      autobrake: physics.autobrake,
      n1: physics.n1,
      fanAngle: physics.fanAngle,
      elevatorCmd: physics.elevatorCmd,
      aileronCmd: physics.aileronCmd,
      rudderCmd: physics.rudderCmd,
      trimPitch: physics.trimPitch,
      noseSteer: physics.noseSteer,
      inPitch: physics.input.pitch,
      inRoll: physics.input.roll,
      inThrottle: physics.input.throttle,
      oleoN: physics.gearState.nose.compression,
      oleoL: physics.gearState.mainL.compression,
      oleoR: physics.gearState.mainR.compression,
      wheelN: physics.gearState.nose.wheelAngle,
      wheelL: physics.gearState.mainL.wheelAngle,
      wheelR: physics.gearState.mainR.wheelAngle,
      onGndN: physics.gearState.nose.onGround,
      onGndL: physics.gearState.mainL.onGround,
      onGndR: physics.gearState.mainR.onGround,
      wingFlex: physics.wingFlex,
      windSpeedKt: physics.windSpeedKt,
      windFromDeg: physics.windFromDeg,
      iasKt: physics.iasKt,
      groundSpeedKt: physics.groundSpeedKt,
      altitudeM: physics.altitudeM,
      aglM: physics.aglM,
      vsiFpm: physics.vsiFpm,
      pitchDeg: physics.pitchDeg,
      rollDeg: physics.rollDeg,
      headingDeg: physics.headingDeg,
      aoaDeg: physics.aoaDeg,
      gLoad: physics.gLoad,
      locDev: physics.locDev,
      gsDev: physics.gsDev,
      distToThresholdM: physics.distToThresholdM,
      onGround: physics.onGround,
      anyMainOnGround: physics.anyMainOnGround,
      phase: physics.phase,
    };

    this.frames.push(f);
    if (this.frames.length > MAX_FRAMES) {
      this.frames.shift();
      const minT = this.frames[0].t;
      while (this.events.length > 0 && this.events[0].t < minT) {
        this.events.shift();
      }
      if (this.touchdownTime !== null && this.touchdownTime < minT) {
        this.touchdownTime = this.events.length > 0 ? this.events[0].t : null;
      }
    }
  }

  recordTouchdownEvent(simTime, worldPos, impactFpm) {
    if (this.active) return;
    this.events.push({
      t: simTime,
      x: worldPos.x,
      y: worldPos.y,
      z: worldPos.z,
      impactFpm,
    });
    if (this.touchdownTime === null) {
      this.touchdownTime = simTime;
      this.touchdownPos = { x: worldPos.x, y: worldPos.y, z: worldPos.z };
    }
    this.peakTouchdownFpm = Math.max(this.peakTouchdownFpm || 0, Math.round(impactFpm));
  }

  start(startFromTouchdownLead = false) {
    if (!this.hasRecording) return false;
    this.active = true;
    this.playing = true;
    if (startFromTouchdownLead && this.touchdownTime !== null) {
      // Start 10 seconds before touchdown if available, else from start of recording
      this.playTime = Math.max(this.startTime, this.touchdownTime - 10);
    } else {
      this.playTime = this.startTime;
    }
    this._prevPlayTime = this.playTime;
    this.sampleAt(this.playTime);
    return true;
  }

  stop() {
    this.active = false;
  }

  seek(timeSec) {
    if (!this.hasRecording) return;
    this.playTime = THREE.MathUtils.clamp(timeSec, this.startTime, this.endTime);
    this._prevPlayTime = this.playTime;
    this.sampleAt(this.playTime);
  }

  seekNormalized(norm01) {
    if (!this.hasRecording) return;
    const t = this.startTime + THREE.MathUtils.clamp(norm01, 0, 1) * this.duration;
    this.seek(t);
  }

  jumpToTouchdown(leadSec = 6) {
    if (!this.hasRecording) return;
    if (this.touchdownTime !== null) {
      this.seek(Math.max(this.startTime, this.touchdownTime - leadSec));
    } else {
      this.seek(this.startTime);
    }
  }

  step(realDt, onEventCallback = null) {
    if (!this.active || !this.hasRecording) return this.state;

    this._prevPlayTime = this.playTime;
    if (this.playing) {
      this.playTime += realDt * this.speed;
      if (this.playTime >= this.endTime) {
        if (this.loop) {
          this.playTime = this.startTime;
          this._prevPlayTime = this.startTime;
        } else {
          this.playTime = this.endTime;
          this.playing = false;
        }
      }
    }

    // Fire recorded touchdown smoke/sound events when playback crosses them forward
    if (onEventCallback && this.playing && this.playTime > this._prevPlayTime) {
      for (const ev of this.events) {
        if (ev.t > this._prevPlayTime && ev.t <= this.playTime) {
          _vSmoke.set(ev.x, ev.y, ev.z);
          onEventCallback(_vSmoke, ev.impactFpm);
        }
      }
    }

    return this.sampleAt(this.playTime);
  }

  sampleAt(timeSec) {
    const frames = this.frames;
    const n = frames.length;
    if (n === 0) return this.state;

    const t = THREE.MathUtils.clamp(timeSec, frames[0].t, frames[n - 1].t);

    // Binary search for largest index lo where frames[lo].t <= t
    let lo = 0;
    let hi = n - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (frames[mid].t <= t) lo = mid;
      else hi = mid;
    }

    const a = frames[lo];
    const b = frames[hi];
    const span = b.t - a.t;
    const alpha = span > 1e-6 ? THREE.MathUtils.clamp((t - a.t) / span, 0, 1) : 0;

    const s = this.state;
    s.simTime = t;
    s.position.set(
      lerp(a.px, b.px, alpha),
      lerp(a.py, b.py, alpha),
      lerp(a.pz, b.pz, alpha)
    );
    _qA.set(a.qx, a.qy, a.qz, a.qw);
    _qB.set(b.qx, b.qy, b.qz, b.qw);
    s.quaternion.slerpQuaternions(_qA, _qB, alpha);

    s.flapsDetent = alpha < 0.5 ? a.flapsDetent : b.flapsDetent;
    s.flapsPos = lerp(a.flapsPos, b.flapsPos, alpha);
    s.gearTarget = alpha < 0.5 ? a.gearTarget : b.gearTarget;
    s.gearPos = lerp(a.gearPos, b.gearPos, alpha);
    s.spoilersArmed = alpha < 0.5 ? a.spoilersArmed : b.spoilersArmed;
    s.spoilersPos = lerp(a.spoilersPos, b.spoilersPos, alpha);
    s.reverserPos = lerp(a.reverserPos, b.reverserPos, alpha);
    s.autobrake = alpha < 0.5 ? a.autobrake : b.autobrake;

    s.n1 = lerp(a.n1, b.n1, alpha);
    s.fanAngle = lerp(a.fanAngle, b.fanAngle, alpha);
    s.elevatorCmd = lerp(a.elevatorCmd, b.elevatorCmd, alpha);
    s.aileronCmd = lerp(a.aileronCmd, b.aileronCmd, alpha);
    s.rudderCmd = lerp(a.rudderCmd, b.rudderCmd, alpha);
    s.trimPitch = lerp(a.trimPitch, b.trimPitch, alpha);
    s.noseSteer = lerp(a.noseSteer, b.noseSteer, alpha);

    s.input.pitch = lerp(a.inPitch, b.inPitch, alpha);
    s.input.roll = lerp(a.inRoll, b.inRoll, alpha);
    s.input.throttle = lerp(a.inThrottle, b.inThrottle, alpha);

    s.gearState.nose.compression = lerp(a.oleoN, b.oleoN, alpha);
    s.gearState.mainL.compression = lerp(a.oleoL, b.oleoL, alpha);
    s.gearState.mainR.compression = lerp(a.oleoR, b.oleoR, alpha);
    s.gearState.nose.wheelAngle = lerp(a.wheelN, b.wheelN, alpha);
    s.gearState.mainL.wheelAngle = lerp(a.wheelL, b.wheelL, alpha);
    s.gearState.mainR.wheelAngle = lerp(a.wheelR, b.wheelR, alpha);
    s.gearState.nose.onGround = alpha < 0.5 ? a.onGndN : b.onGndN;
    s.gearState.mainL.onGround = alpha < 0.5 ? a.onGndL : b.onGndL;
    s.gearState.mainR.onGround = alpha < 0.5 ? a.onGndR : b.onGndR;

    s.wingFlex = lerp(a.wingFlex, b.wingFlex, alpha);
    s.windSpeedKt = a.windSpeedKt;
    s.windFromDeg = a.windFromDeg;

    s.iasKt = lerp(a.iasKt, b.iasKt, alpha);
    s.groundSpeedKt = lerp(a.groundSpeedKt, b.groundSpeedKt, alpha);
    s.altitudeM = lerp(a.altitudeM, b.altitudeM, alpha);
    s.aglM = lerp(a.aglM, b.aglM, alpha);
    s.vsiFpm = lerp(a.vsiFpm, b.vsiFpm, alpha);
    s.pitchDeg = lerp(a.pitchDeg, b.pitchDeg, alpha);
    s.rollDeg = lerp(a.rollDeg, b.rollDeg, alpha);
    s.headingDeg = lerpAngleDeg(a.headingDeg, b.headingDeg, alpha);
    s.aoaDeg = lerp(a.aoaDeg, b.aoaDeg, alpha);
    s.gLoad = lerp(a.gLoad, b.gLoad, alpha);
    s.locDev = lerp(a.locDev, b.locDev, alpha);
    s.gsDev = lerp(a.gsDev, b.gsDev, alpha);
    s.distToThresholdM = lerp(a.distToThresholdM, b.distToThresholdM, alpha);
    s.onGround = alpha < 0.5 ? a.onGround : b.onGround;
    s.anyMainOnGround = alpha < 0.5 ? a.anyMainOnGround : b.anyMainOnGround;
    s.phase = alpha < 0.5 ? a.phase : b.phase;
    s.stallWarning = false;
    s.overspeedWarning = false;

    return s;
  }
}
