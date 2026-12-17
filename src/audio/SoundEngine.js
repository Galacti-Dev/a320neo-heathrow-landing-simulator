/**
 * Procedural Web Audio Engine for Airbus A320neo (PW1127G-JM Geared Turbofan)
 * Zero external audio assets needed — pure synthesized aviation acoustics:
 *   - Deep jet exhaust roar + iconic PW1100G GTF harmonic fan whine (scales with N1%)
 *   - Thrust reverser turbulent roar
 *   - Aerodynamic slipstream & speedbrake rumble
 *   - Tire touchdown screech/thump
 *   - Airbus GPWS Radio Altimeter Callouts ("500, 100, 50, 40, 30, 20, 10, RETARD!")
 *   - Stall warning master cricket
 */

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.initialized = false;

    this.masterGain = null;
    this.jetNoiseGain = null;
    this.jetFilter = null;
    this.gtfOsc1 = null;
    this.gtfOsc2 = null;
    this.gtfGain = null;
    this.windGain = null;
    this.windFilter = null;

    this.lastCalloutFt = 9999;
    this.retardSpoken = false;
    this.stallBeepTimer = 0;
  }

  unlock() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.enabled ? 0.35 : 0.0;
    this.masterGain.connect(this.ctx.destination);

    // Create reusable looping white noise buffer (2s)
    const bufSize = this.ctx.sampleRate * 2;
    const noiseBuf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;

    // 1. Jet Core Exhaust & Reverser Roar
    const jetSrc = this.ctx.createBufferSource();
    jetSrc.buffer = noiseBuf;
    jetSrc.loop = true;
    this.jetFilter = this.ctx.createBiquadFilter();
    this.jetFilter.type = 'lowpass';
    this.jetFilter.frequency.value = 320;
    this.jetNoiseGain = this.ctx.createGain();
    this.jetNoiseGain.gain.value = 0.0;
    jetSrc.connect(this.jetFilter);
    this.jetFilter.connect(this.jetNoiseGain);
    this.jetNoiseGain.connect(this.masterGain);
    jetSrc.start();

    // 2. Signature PW1100G-JM Geared Turbofan Harmonic Fan Whine!
    this.gtfOsc1 = this.ctx.createOscillator();
    this.gtfOsc1.type = 'triangle';
    this.gtfOsc1.frequency.value = 180;
    this.gtfOsc2 = this.ctx.createOscillator();
    this.gtfOsc2.type = 'sine';
    this.gtfOsc2.frequency.value = 360;
    const gtfFilter = this.ctx.createBiquadFilter();
    gtfFilter.type = 'bandpass';
    gtfFilter.frequency.value = 420;
    gtfFilter.Q.value = 1.8;
    this.gtfGain = this.ctx.createGain();
    this.gtfGain.gain.value = 0.0;
    this.gtfOsc1.connect(gtfFilter);
    this.gtfOsc2.connect(gtfFilter);
    gtfFilter.connect(this.gtfGain);
    this.gtfGain.connect(this.masterGain);
    this.gtfOsc1.start();
    this.gtfOsc2.start();

    // 3. Aerodynamic Wind & Speedbrake Rumble
    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = noiseBuf;
    windSrc.loop = true;
    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 260;
    this.windFilter.Q.value = 0.9;
    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.0;
    windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.masterGain);
    windSrc.start();

    this.initialized = true;
  }

  setMuted(muted) {
    this.enabled = !muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.enabled ? 0.35 : 0.0, this.ctx.currentTime, 0.05);
    }
  }

  resetCallouts(aglFt) {
    this.lastCalloutFt = aglFt + 50;
    this.retardSpoken = false;
  }

  playTouchdownSound(impactFpm) {
    if (!this.initialized || !this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const intensity = Math.min(1.0, Math.max(0.2, impactFpm / 380));

    // Low structural thump
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.18);
    gain.gain.setValueAtTime(0.65 * intensity, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.24);

    // High rubber tire chirp!
    const chirp = this.ctx.createOscillator();
    const cGain = this.ctx.createGain();
    chirp.type = 'sawtooth';
    chirp.frequency.setValueAtTime(1450, now);
    chirp.frequency.exponentialRampToValueAtTime(860, now + 0.16);
    cGain.gain.setValueAtTime(0.14 * intensity, now);
    cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    chirp.connect(cGain);
    cGain.connect(this.masterGain);
    chirp.start(now);
    chirp.stop(now + 0.20);
  }

  _speakGPWS(text) {
    if (!this.enabled) return;
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'en-US';
        u.rate = 1.18;
        u.pitch = 0.88;
        u.volume = 0.72;
        window.speechSynthesis.speak(u);
      } catch (_) {}
    }
  }

  _playBeep(freq, dur, vol = 0.22) {
    if (!this.initialized || !this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.value = freq;
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  update(physics, dt) {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;

    // 1. Engine N1 & Reverser Acoustics
    const n1Norm = Math.max(0, (physics.n1 - 0.18) / 0.78);
    const revBoost = physics.reverserPos * 0.55;
    this.jetFilter.frequency.setTargetAtTime(220 + n1Norm * 680 + revBoost * 520, now, 0.08);
    this.jetNoiseGain.gain.setTargetAtTime(0.10 + n1Norm * 0.36 + revBoost * 0.35, now, 0.08);

    // Iconic PW1100G harmonic whine
    const baseFreq = 135 + n1Norm * 290;
    this.gtfOsc1.frequency.setTargetAtTime(baseFreq, now, 0.06);
    this.gtfOsc2.frequency.setTargetAtTime(baseFreq * 2.02, now, 0.06);
    this.gtfGain.gain.setTargetAtTime(0.04 + n1Norm * 0.14, now, 0.08);

    // 2. Aerodynamic Wind + Spoiler Drag Rumble + Runway Roll Rumble
    const spdNorm = Math.min(1.5, physics.iasKt / 160);
    const spBoost = physics.spoilersPos * 0.28;
    const rollRumble = physics.onGround ? Math.min(0.30, physics.groundSpeedKt / 180) : 0;
    this.windFilter.frequency.setTargetAtTime(140 + spdNorm * 420 - rollRumble * 90, now, 0.08);
    this.windGain.gain.setTargetAtTime(0.03 + spdNorm * 0.14 + spBoost + rollRumble, now, 0.08);

    // 3. Airbus GPWS Altitude Callouts on Approach!
    const aglFt = physics.aglM * 3.28084;
    if (!physics.anyMainOnGround && physics.vsiFpm < -80 && physics.phase !== 'TAKEOFF') {
      const marks = [
        [500, 'five hundred'],
        [200, 'two hundred'],
        [100, 'one hundred'],
        [50,  'fifty'],
        [40,  'forty'],
        [30,  'thirty'],
        [20,  'twenty'],
        [10,  'ten'],
      ];
      for (const [ft, phrase] of marks) {
        if (this.lastCalloutFt > ft && aglFt <= ft) {
          this.lastCalloutFt = ft;
          if (ft === 20 && physics.input.throttle > 0.12 && !this.retardSpoken) {
            this.retardSpoken = true;
            this._speakGPWS('twenty. retard, retard!');
          } else {
            this._speakGPWS(phrase);
          }
          break;
        }
      }
    } else if (aglFt > 550) {
      this.lastCalloutFt = 9999;
      this.retardSpoken = false;
    }

    // 4. Stall Warning Cricket
    if (physics.stallWarning) {
      this.stallBeepTimer -= dt;
      if (this.stallBeepTimer <= 0) {
        this._playBeep(1180, 0.12, 0.18);
        this.stallBeepTimer = 0.28;
      }
    }
  }
}
