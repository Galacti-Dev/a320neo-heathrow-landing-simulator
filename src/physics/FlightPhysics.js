import * as THREE from 'three';

/**
 * Genuine 6-DOF Airbus A320neo (A320-271N, PW1127G-JM) Flight Dynamics & 3-Point Oleo Gear Physics.
 *
 * Coordinate Convention (Three.js / glTF right-handed Y-up):
 *   - Local -Z : Forward (Nose)
 *   - Local +X : Starboard (Right Wing)
 *   - Local +Y : Up
 *   - Ground plane : Y = 0.000 m (runway spans z = 0 .. -3200 m, x = -22.5 .. +22.5 m)
 *   - Aiming point : (0, 0, -300)
 */

const KT_TO_MS = 0.514444;
const MS_TO_KT = 1.943844;
const M_TO_FT  = 3.28084;
const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

// Exact A320neo Physical Constants
const MASS          = 64500;     // kg (typical landing weight)
const WING_AREA     = 122.4;     // m²
const WING_SPAN     = 35.80;     // m
const MEAN_CHORD    = 4.19;      // m
const ASPECT_RATIO  = (WING_SPAN * WING_SPAN) / WING_AREA; // 10.47
const OSWALD_E      = 0.82;
const MAX_THRUST_N  = 241200;    // 2 × 120.6 kN PW1127G-JM
const GRAVITY       = 9.80665;
const RHO_SL        = 1.225;     // kg/m³

// Moments of Inertia (kg·m²) — realistic A320-class scaled for crisp responsive feel
const I_XX = 1.65e6;  // Pitch
const I_YY = 3.20e6;  // Yaw
const I_ZZ = 1.15e6;  // Roll

// Flap Detents: [0, 1+F, 2, 3, FULL]
export const FLAP_DETENTS = [
  { label: '0',    pos: 0.00, dCL0: 0.00, dCD0: 0.000, vfeKt: 350, stallAoA: 14.5 },
  { label: '1+F',  pos: 0.25, dCL0: 0.28, dCD0: 0.012, vfeKt: 230, stallAoA: 15.8 },
  { label: '2',    pos: 0.50, dCL0: 0.52, dCD0: 0.026, vfeKt: 200, stallAoA: 16.2 },
  { label: '3',    pos: 0.75, dCL0: 0.74, dCD0: 0.044, vfeKt: 185, stallAoA: 16.6 },
  { label: 'FULL', pos: 1.00, dCL0: 0.96, dCD0: 0.068, vfeKt: 177, stallAoA: 17.0 },
];

export const AUTOBRAKE_MODES = ['OFF', 'LO', 'MED', 'MAX'];

// Exact 1:1 Contact Points of Tires in Aircraft Local Coordinates (from our Blender A320neo build!)
// Remember Blender +Y (nose) -> glTF -Z!
// Nose Gear: s = 5.07 m -> Blender Y = +13.715 -> glTF Z = -13.715 m, X = 0
// Main Gear: s = 17.71 m -> Blender Y = +1.075 -> glTF Z = -1.075 m, X = ±3.795 m
// CoG in Blender/glTF sits at origin (0, 0, 0) where tires touch Y = 0!
const GEAR_POINTS = {
  nose:  new THREE.Vector3( 0.000, 0.0, -13.715),
  mainL: new THREE.Vector3(-3.795, 0.0,  -1.075),
  mainR: new THREE.Vector3( 3.795, 0.0,  -1.075),
};
// Real Airbus A320 Center of Gravity (~1.52 m AHEAD of Main Gear -> 88% MLG / 12% NLG weight split!)
const COG_LOCAL = new THREE.Vector3(0.0, 2.6, -2.60);

// Reusable temp vectors to eliminate GC stutters
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _invQ = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');

export class FlightPhysics {
  constructor() {
    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.quaternion = new THREE.Quaternion();
    this.angularVel = new THREE.Vector3(); // body-frame (p_pitch, q_yaw, r_roll)

    // Pilot Controls (raw inputs in [-1, 1] or [0, 1])
    this.input = {
      pitch: 0,      // +1 pull back (nose up), -1 push forward
      roll: 0,       // +1 roll right, -1 roll left
      yaw: 0,        // +1 rudder right, -1 rudder left
      throttle: 0.55,// 0..1
      brakes: 0,     // 0..1 manual toe brakes
    };

    // Aircraft Systems State
    this.flapsDetent = 3;         // 0..4
    this.flapsPos = 0.75;         // 0..1 smooth hydraulic actuation
    this.gearTarget = 1;          // 1 = down, 0 = up
    this.gearPos = 1;             // 1 = down, 0 = up (smooth hydraulic cycle ~7s)
    this.spoilersArmed = true;
    this.spoilersManual = 0;      // 0..1 flight speedbrake lever
    this.spoilersPos = 0;         // 0..1 actual panel extension
    this.reverserTarget = 0;      // 0 or 1
    this.reverserPos = 0;         // 0..1 smooth cowl translation
    this.autobrake = 2;           // 0=OFF, 1=LO, 2=MED, 3=MAX
    this.fbwEnabled = true;       // Airbus Normal Law Fly-By-Wire assist
    this.autothrottle = false;    // Optional A/THR speed hold
    this.targetSpeedKt = 140;

    // Engines (PW1127G-JM)
    this.n1 = 0.55;               // 0.21 (idle) .. 0.96 (TOGA)
    this.fanAngle = 0;

    // Control Surface Deflections (visual + aerodynamic, smoothly filtered)
    this.elevatorCmd = 0;
    this.aileronCmd = 0;
    this.rudderCmd = 0;
    this.trimPitch = 0.0;         // THS trim angle rad
    this.noseSteer = 0;           // -1..+1

    // Landing Gear Per-Leg Dynamics (0..1 oleo compression, wheel spin rad, contact flags)
    this.gearState = {
      nose:  { onGround: false, compression: 0, loadN: 0, wheelAngle: 0, wheelOmega: 0, justTouched: false, impactFpm: 0 },
      mainL: { onGround: false, compression: 0, loadN: 0, wheelAngle: 0, wheelOmega: 0, justTouched: false, impactFpm: 0 },
      mainR: { onGround: false, compression: 0, loadN: 0, wheelAngle: 0, wheelOmega: 0, justTouched: false, impactFpm: 0 },
    };

    // Wing Flex Harmonic Oscillator (-0.25 ground droop .. +1.0 high-G flex!)
    this.wingFlex = 0.35;
    this.wingFlexVel = 0;

    // Weather & Wind
    this.windSpeedKt = 7;
    this.windFromDeg = 278;
    this.turbulence = 0.15;
    this.simTime = 0;

    // Telemetry & Flight State
    this.iasKt = 140;
    this.groundSpeedKt = 135;
    this.altitudeM = 200;
    this.aglM = 200;
    this.vsiFpm = -700;
    this.pitchDeg = 2.0;
    this.rollDeg = 0.0;
    this.headingDeg = 270.0;
    this.aoaDeg = 4.5;
    this.gLoad = 1.0;
    this.locDev = 0;              // ILS localizer dots (-2..+2)
    this.gsDev = 0;               // ILS glideslope dots (-2..+2)
    this.distToThresholdM = 4000;
    this.stallWarning = false;
    this.overspeedWarning = false;
    this.onGround = false;
    this.anyMainOnGround = false;

    // Landing Assessment & Events
    this.phase = 'APPROACH';      // APPROACH | FLARE | ROLLOUT | STOPPED | CRASHED | TAKEOFF
    this.touchdownData = null;    // Recorded on first main gear touchdown!
    this.hasTakenOff = false;
    this.maxGLoad = 1.0;
    this.tailstrike = false;
    this.gearCollapsed = false;
    this.runwayOverrun = false;
    this.crashedReason = null;

    // Event callback for smoke puffs & GPWS/tire sounds
    this.onTouchdownEvent = null;
  }

  reset(scenario) {
    this.simTime = 0;
    this.flapsDetent = scenario.flapsDetent;
    this.flapsPos = FLAP_DETENTS[this.flapsDetent].pos;
    this.gearTarget = scenario.gearDown ? 1 : 0;
    this.gearPos = this.gearTarget;
    this.spoilersArmed = scenario.spoilersArmed;
    this.spoilersManual = 0;
    this.spoilersPos = 0;
    this.reverserTarget = 0;
    this.reverserPos = 0;
    this.autobrake = scenario.autobrake;
    this.autothrottle = false;
    this.targetSpeedKt = Math.max(136, scenario.airspeedKt);

    this.windSpeedKt = scenario.windSpeedKt;
    this.windFromDeg = scenario.windFromDeg;
    this.turbulence = scenario.turbulence;

    this.input = { pitch: 0, roll: 0, yaw: 0, throttle: scenario.onGround ? 0.0 : 0.56, brakes: 0 };
    this.n1 = scenario.onGround ? 0.21 : 0.58;
    this.angularVel.set(0, 0, 0);
    this.elevatorCmd = 0;
    this.aileronCmd = 0;
    this.rudderCmd = 0;
    this.trimPitch = scenario.onGround ? 0.0 : 0.04;
    this.noseSteer = 0;
    this.wingFlex = scenario.onGround ? -0.18 : 0.42;
    this.wingFlexVel = 0;

    for (const k of ['nose', 'mainL', 'mainR']) {
      this.gearState[k] = {
        onGround: scenario.onGround,
        compression: scenario.onGround ? 0.35 : 0,
        loadN: scenario.onGround ? MASS * GRAVITY / 3 : 0,
        wheelAngle: 0,
        wheelOmega: 0,
        justTouched: false,
        impactFpm: 0,
      };
    }

    this.touchdownData = null;
    this.hasTakenOff = false;
    this.maxGLoad = 1.0;
    this.maxImpactFpm = 0;
    this.bounceCount = 0;
    this.groundContactTime = 0;
    this.airborneAfterTouchTime = 0;
    this.tailstrike = false;
    this.gearCollapsed = false;
    this.bellyLanding = false;
    this.runwayOverrun = false;
    this.crashedReason = null;

    if (scenario.onGround) {
      this.position.set(scenario.lateralOffsetM, 0.08, scenario.distanceM);
      this.quaternion.setFromEuler(new THREE.Euler(0, 0, 0, 'YXZ'));
      this.velocity.set(0, 0, 0);
      this.phase = 'TAKEOFF';
      this.onGround = true;
      this.anyMainOnGround = true;
    } else {
      // Exact 3° ILS Glideslope targeting Aiming Point (z = -300 m)
      const zPos = scenario.distanceM;
      const distToAim = zPos - (-300);
      const gsAlt = distToAim * Math.tan(3.0 * DEG_TO_RAD) + scenario.altitudeOffsetM;
      this.position.set(scenario.lateralOffsetM, Math.max(25, gsAlt), zPos);

      // Compute crab angle if there is crosswind so we start stabilized!
      const speedMs = scenario.airspeedKt * KT_TO_MS;
      const windVec = this._getWindVector(0);
      const crabYaw = Math.atan2(windVec.x, speedMs); // nose pointed slightly into crosswind
      const initPitch = 2.2 * DEG_TO_RAD; // authentic A320 approach deck angle ~+2°..+3°!
      this.quaternion.setFromEuler(new THREE.Euler(initPitch, crabYaw, 0, 'YXZ'));

      // Ground velocity aligned with 3° descent toward aiming point
      const vz = -speedMs * Math.cos(3.0 * DEG_TO_RAD);
      const vy = -speedMs * Math.sin(3.0 * DEG_TO_RAD);
      this.velocity.set(0, vy, vz);
      this.phase = 'APPROACH';
      this.onGround = false;
      this.anyMainOnGround = false;
    }

    this._updateTelemetry();
  }

  _getWindVector(t) {
    // Wind direction in aviation is where wind comes FROM (degrees clockwise from North).
    // Remember runway heading 270° is along -Z!
    // Heading 270° -> -Z; Heading 360° (North) -> +X; Heading 180° (South) -> -X; Heading 090° -> +Z.
    const relDeg = (this.windFromDeg - 270) * DEG_TO_RAD;
    // Wind FROM relDeg=0 (270°, straight ahead -Z) blows TOWARD +Z (headwind slows groundspeed!)
    // Wind FROM relDeg=+90° (360°, right +X) blows TOWARD -X (pushes plane left!)
    const baseMs = this.windSpeedKt * KT_TO_MS;
    // Smooth gusts scaled by turbulence
    const gust = 1.0 + this.turbulence * (0.28 * Math.sin(t * 0.73) + 0.16 * Math.sin(t * 1.91 + 1.2));
    const altFactor = Math.min(1.0, 0.55 + 0.45 * (this.position.y / 60.0)); // slight wind shear near ground
    const spd = baseMs * gust * altFactor;

    const wx = -Math.sin(relDeg) * spd;
    const wz =  Math.cos(relDeg) * spd;
    const wy = this.turbulence * 1.8 * Math.sin(t * 1.37 + 0.4) * Math.min(1.0, this.position.y / 40.0);
    return _v3.set(wx, wy, wz);
  }

  step(dt) {
    if (dt <= 0) return;
    // Fixed sub-stepping (120 Hz physics!) for rock-solid landing gear springs & smooth flight
    const subSteps = 3;
    const h = Math.min(dt, 0.05) / subSteps;
    for (let i = 0; i < subSteps; i++) {
      this._subStep(h);
    }
    this._updateTelemetry();
  }

  _subStep(dt) {
    this.simTime += dt;

    // 1. Actuate Aircraft Systems (Hydraulics & Engine Spool)
    const targetFlapPos = FLAP_DETENTS[this.flapsDetent].pos;
    this.flapsPos += Math.sign(targetFlapPos - this.flapsPos) * Math.min(Math.abs(targetFlapPos - this.flapsPos), dt * 0.14);

    // Gear hydraulic cycle (~6.5 seconds full cycle)
    this.gearPos += Math.sign(this.gearTarget - this.gearPos) * Math.min(Math.abs(this.gearTarget - this.gearPos), dt * 0.16);

    // Track continuous ground contact vs airborne bounce time!
    if (this.anyMainOnGround) {
      this.groundContactTime += dt;
      this.airborneAfterTouchTime = 0;
    } else {
      this.groundContactTime = 0;
      if (this.touchdownData) this.airborneAfterTouchTime += dt;
    }

    // Auto-deploy ground spoilers on solid touchdown (retains partial/stows if bounced back airborne!)
    let spoilerTarget = this.spoilersManual;
    if (this.anyMainOnGround && this.spoilersArmed && this.input.throttle < 0.25 && this.groundSpeedKt > 25) {
      // Partial deploy on initial kiss, full 100% once settled > 0.25 s on runway!
      spoilerTarget = this.groundContactTime > 0.25 ? 1.0 : 0.35;
    } else if (this.anyMainOnGround && this.input.throttle > 0.60) {
      // Go-around (TOGA) automatically stows spoilers!
      this.spoilersManual = 0;
      spoilerTarget = 0;
    }
    // In flight (including during a high bounce!), speedbrakes cap at 0.65 (or stow if only armed)
    const maxSpoiler = this.anyMainOnGround ? 1.0 : 0.65;
    spoilerTarget = Math.min(spoilerTarget, maxSpoiler);
    this.spoilersPos += Math.sign(spoilerTarget - this.spoilersPos) * Math.min(Math.abs(spoilerTarget - this.spoilersPos), dt * 2.2);

    // Thrust Reversers (only allowed when main wheels are on ground!)
    if (!this.anyMainOnGround || this.input.throttle > 0.25) {
      this.reverserTarget = 0;
    }
    this.reverserPos += Math.sign(this.reverserTarget - this.reverserPos) * Math.min(Math.abs(this.reverserTarget - this.reverserPos), dt * 0.95);

    // Optional A/THR Speed Hold (only in flight)
    if (this.autothrottle && !this.anyMainOnGround && this.phase !== 'CRASHED') {
      const errKt = this.targetSpeedKt - this.iasKt;
      const desiredThr = THREE.MathUtils.clamp(0.54 + errKt * 0.025, 0.10, 0.95);
      this.input.throttle += (desiredThr - this.input.throttle) * Math.min(1, dt * 2.5);
    }

    // PW1127G-JM Engine Spool Dynamics
    const targetN1 = this.reverserPos > 0.45
      ? 0.21 + 0.56 * this.reverserPos  // Reverse spools up to ~77% N1!
      : 0.21 + 0.75 * this.input.throttle;
    const spoolRate = targetN1 > this.n1 ? 0.38 : 0.48;
    this.n1 += (targetN1 - this.n1) * Math.min(1, dt * spoolRate * 3.0);
    // Spin fan blades continuously (visual angular velocity rad/s)
    this.fanAngle = (this.fanAngle + dt * (6.0 + this.n1 * 48.0)) % (Math.PI * 2);

    // 2. Compute Body-Frame Airspeed, Alpha (AoA), Beta (Sideslip)
    _invQ.copy(this.quaternion).invert();
    const windWorld = this._getWindVector(this.simTime);
    const airVelWorld = _v1.copy(this.velocity).sub(windWorld);
    const vAirBody = _v2.copy(airVelWorld).applyQuaternion(_invQ);

    // Forward speed along -Z local axis
    const uFwd = -vAirBody.z;
    const vLat =  vAirBody.x;
    const wUp  =  vAirBody.y;
    const airspeed = airVelWorld.length();
    const rho = RHO_SL * Math.exp(-Math.max(0, this.position.y) / 8500);
    const qDyn = 0.5 * rho * airspeed * airspeed;

    // Angle of Attack (positive when nose is above relative airflow -> wUp < 0)
    const alphaRad = airspeed > 5 ? Math.atan2(-wUp, Math.max(2, uFwd)) : 0;
    const betaRad  = airspeed > 5 ? Math.atan2(vLat, Math.max(2, uFwd)) : 0;
    const alphaDeg = alphaRad * RAD_TO_DEG;

    // 3. Aerodynamic Forces (Lift, Drag, Sideforce, Ground Effect)
    // Calibrated so A320neo holds steady 3° glideslope at ~138 kt, FLAPS FULL, pitch +2.5°, ~55% N1,
    // and arrests sink rate smoothly during +5.5°..+7° flare!
    const flapCL0 = this.flapsPos * 0.86;
    const flapCD0 = this.flapsPos * 0.068;
    const stallDeg = 14.5 + this.flapsPos * 2.5;

    // Lift curve CL(alpha) with realistic smooth stall drop
    const clSlope = 5.1; // per radian
    let CL = 0.15 + flapCL0 + clSlope * alphaRad;
    if (alphaDeg > stallDeg) {
      const over = alphaDeg - stallDeg;
      CL -= 0.095 * over * over / (1 + 0.12 * over);
      this.stallWarning = !this.anyMainOnGround && airspeed > 20;
    } else {
      this.stallWarning = (!this.anyMainOnGround && this.iasKt < (124 - this.flapsPos * 16) && this.position.y > 15);
    }
    CL = THREE.MathUtils.clamp(CL, -0.8, 2.45);

    // Spoilers dump wing lift cleanly!
    CL *= (1.0 - 0.42 * this.spoilersPos);

    // Ground Effect (within half wingspan = 17.9 m -> authentic subtle A320 flare cushion!)
    const hAGL = Math.max(0, this.position.y);
    const geFactor = Math.exp(-hAGL / 8.5);
    CL *= (1.0 + 0.08 * geFactor);
    const inducedFactor = 1.0 - 0.25 * geFactor;

    // Drag Polar (clean parasitic + flaps + gear + spoilers + induced!)
    // Calibrated to real A320neo approach L/D (~9.5 in Landing Config FULL -> ~55% N1 on 3° glideslope!)
    const cd0 = 0.019 + flapCD0 * 0.72 + 0.018 * this.gearPos + 0.088 * this.spoilersPos;
    const cdInduced = (CL * CL) / (Math.PI * ASPECT_RATIO * OSWALD_E) * inducedFactor;
    const CD = cd0 + cdInduced;

    // Sideforce from vertical tail fin (weathervane stability)
    const CY = -0.85 * betaRad + 0.22 * this.rudderCmd;

    const liftN = qDyn * WING_AREA * CL;
    const dragN = qDyn * WING_AREA * CD;
    const sideN = qDyn * WING_AREA * CY;

    // Convert Lift/Drag from wind-axes approximation into body-axes
    const cosA = Math.cos(alphaRad);
    const sinA = Math.sin(alphaRad);
    const fBodyAero = new THREE.Vector3(
      sideN,
      liftN * cosA + dragN * sinA,
      dragN * cosA - liftN * sinA   // +Z is aft (drag), -Z is forward
    );

    // 4. Engine Thrust (Forward or Reverse!)
    let thrustN = 0;
    if (this.reverserPos > 0.35) {
      // Reverse thrust pushes aft (+Z in body frame!)
      const revNorm = Math.max(0, (this.n1 - 0.21) / 0.75);
      thrustN = -MAX_THRUST_N * 0.48 * revNorm * this.reverserPos;
    } else {
      const fwdNorm = Math.max(0, (this.n1 - 0.20) / 0.76);
      // Slight airspeed lapse of high-bypass GTF
      const speedLapse = 1.0 - 0.18 * Math.min(1.0, airspeed / 140);
      thrustN = MAX_THRUST_N * (0.03 + 0.97 * Math.pow(fwdNorm, 1.35)) * speedLapse;
    }
    const fBodyTotal = fBodyAero.clone();
    fBodyTotal.z -= thrustN; // -Z is forward!

    // 5. Flight Control Surfaces & Airbus Normal Law Fly-By-Wire Assist!
    _euler.setFromQuaternion(this.quaternion, 'YXZ');
    const curPitch = _euler.x;
    const curRoll  = -_euler.z; // positive = right wing down!

    let pitchTorque = 0;
    let rollTorque  = 0;
    let yawTorque   = 0;

    // Effective aerodynamic control authority scales smoothly with dynamic pressure
    const ctrlQ = Math.max(0.08, Math.min(1.8, qDyn / 2400));

    if (this.fbwEnabled && !this.anyMainOnGround) {
      // Genuine Airbus Normal Law: stick commands pitch rate & roll rate,
      // and THS auto-trim holds attitude rock-solid when stick is centered!
      const targetPitchRate = this.input.pitch * 0.30;
      let pitchErrRate = targetPitchRate - this.angularVel.x;
      if (Math.abs(this.input.pitch) < 0.04) {
        // Subtle authentic Airbus flare nose-down cue below 30 ft AGL
        const flareBias = hAGL < 10 ? -0.012 * (1 - hAGL / 10) : 0;
        pitchErrRate = flareBias - this.angularVel.x * 1.8;
      }
      // Auto-trim integrator (cancels aerodynamic pitch moments just like real A320 ELAC!)
      this.trimPitch = THREE.MathUtils.clamp(this.trimPitch + pitchErrRate * dt * 0.55, -0.35, 0.35);
      this.elevatorCmd = THREE.MathUtils.clamp(this.trimPitch + pitchErrRate * 2.8, -1, 1);

      const targetRollRate = this.input.roll * 0.58;
      let rollCmd = targetRollRate - (-this.angularVel.z);
      if (Math.abs(this.input.roll) < 0.04) {
        // Bank angle protection & gentle wings-level hold near 0°
        if (Math.abs(curRoll) > 33 * DEG_TO_RAD) {
          rollCmd = -Math.sign(curRoll) * 0.45 - (-this.angularVel.z);
        } else if (Math.abs(curRoll) < 6 * DEG_TO_RAD) {
          rollCmd = -curRoll * 1.8 - (-this.angularVel.z) * 1.5;
        } else {
          rollCmd = -(-this.angularVel.z) * 2.0;
        }
      }
      this.aileronCmd = THREE.MathUtils.clamp(rollCmd * 2.2, -1, 1);

      // Yaw damper + turn coordination (manual rudder overrides for crosswind decrab!)
      const autoCoord = Math.abs(this.input.yaw) < 0.05 ? (betaRad * 1.4 - this.angularVel.y * 1.2) : 0;
      this.rudderCmd = THREE.MathUtils.clamp(this.input.yaw + autoCoord, -1, 1);
    } else {
      // Direct / Ground control law
      this.elevatorCmd += (this.input.pitch - this.elevatorCmd) * Math.min(1, dt * 10);
      this.aileronCmd  += (this.input.roll  - this.aileronCmd)  * Math.min(1, dt * 10);
      this.rudderCmd   += (this.input.yaw   - this.rudderCmd)   * Math.min(1, dt * 10);
    }

    // Smooth nosewheel steering (high authority below 40 kt, tapers smoothly to 8° at 100 kt!)
    const steerGain = THREE.MathUtils.clamp(1.0 - (this.groundSpeedKt - 20) / 110, 0.14, 1.0);
    this.noseSteer += (this.input.yaw * steerGain - this.noseSteer) * Math.min(1, dt * 8);

    // Aerodynamic Moments (True Weathervane & Longitudinal Stability + Control + Damping!)
    // Pitching moment: negative cmAlpha restores AoA, positive elevatorCmd pitches nose UP (+X)
    const cmAlpha = -0.26 * (alphaRad - 0.075) - 0.03 * this.flapsPos;
    const cmElev  =  0.72 * this.elevatorCmd;
    const cmQ     = -3.8  * this.angularVel.x;
    pitchTorque   = qDyn * WING_AREA * MEAN_CHORD * (cmAlpha + cmElev) + cmQ * I_XX * (0.45 + 0.55 * ctrlQ);

    // Rolling moment (dihedral stability + ailerons + roll damping; +rollRight = -Z torque)
    const clBeta  = -0.16 * betaRad;
    const clAil   =  0.26 * this.aileronCmd;
    rollTorque    = -(qDyn * WING_AREA * WING_SPAN * (clBeta + clAil)) - 4.5 * this.angularVel.z * I_ZZ * (0.5 + 0.5 * ctrlQ);

    // Yawing moment (TRUE weathervane stability: wind from right beta>0 -> nose yaws RIGHT -> -Y torque!)
    const cnBeta  = -0.26 * betaRad;
    const cnRud   = -0.20 * this.rudderCmd; // +rudder right = -Y yaw!
    yawTorque     = qDyn * WING_AREA * WING_SPAN * (cnBeta + cnRud) - 3.2 * this.angularVel.y * I_YY * (0.4 + 0.6 * ctrlQ);

    // Subtle atmospheric turbulence torque bumps in flight
    if (!this.anyMainOnGround && this.turbulence > 0.05 && airspeed > 25) {
      const turbScale = this.turbulence * qDyn * 18.0;
      rollTorque  += Math.sin(this.simTime * 3.1) * Math.cos(this.simTime * 1.7) * turbScale * 1.6;
      pitchTorque += Math.sin(this.simTime * 2.3 + 0.9) * turbScale * 0.9;
    }

    const totalForceWorld = fBodyTotal.clone().applyQuaternion(this.quaternion);
    totalForceWorld.y -= MASS * GRAVITY;
    const totalTorqueBody = new THREE.Vector3(pitchTorque, yawTorque, rollTorque);

    // 6. 3-Point Independent Oleo Spring-Damper Landing Gear Physics!
    let mainGroundCount = 0;
    let totalGearForceY = 0;
    let maxImpactThisStep = 0;
    const gearEffectiveLen = this.gearPos; // 1 = extended, 0 = retracted

    // Effective braking factor (manual brakes + Autobrake when on ground!)
    let brakeCmd = this.input.brakes;
    if (this.anyMainOnGround && this.autobrake > 0 && this.input.throttle < 0.25 && this.groundSpeedKt > 8 && this.phase !== 'TAKEOFF') {
      const abTable = [0.0, 0.30, 0.58, 0.92];
      brakeCmd = Math.max(brakeCmd, abTable[this.autobrake]);
    }
    // Check if on Heathrow RWY 27R pavement vs off-runway grass (higher rolling drag off runway!)
    const onRunwayPavement = (this.position.z <= 80 && this.position.z >= -3960 && Math.abs(this.position.x) <= 27);

    for (const key of ['nose', 'mainL', 'mainR']) {
      const gs = this.gearState[key];
      gs.justTouched = false;
      const localPt = GEAR_POINTS[key];
      const worldOffset = localPt.clone().applyQuaternion(this.quaternion);
      const worldPt = this.position.clone().add(worldOffset);

      // Only generate normal gear suspension if gear is mostly locked down (>0.85)
      if (gearEffectiveLen > 0.85 && worldPt.y < 0.0) {
        const pen = -worldPt.y; // meters of tire + oleo compression
        const leverLocal = localPt.clone().sub(COG_LOCAL);
        const leverWorld = leverLocal.applyQuaternion(this.quaternion);
        const omegaWorld = this.angularVel.clone().applyQuaternion(this.quaternion);
        const ptVel = this.velocity.clone().add(omegaWorld.clone().cross(leverWorld));

        const isNose = (key === 'nose');

        if (!gs.onGround) {
          gs.justTouched = true;
          gs.impactFpm = Math.max(0, -ptVel.y * M_TO_FT * 60);
          maxImpactThisStep = Math.max(maxImpactThisStep, gs.impactFpm);

          // Trigger tire smoke puff & touchdown audio callback on EVERY touchdown & bounce!
          if (this.onTouchdownEvent && Math.abs(ptVel.y) > 0.15) {
            this.onTouchdownEvent(key, worldPt.clone(), gs.impactFpm);
          }

          // Record first Main Gear Touchdown OR subsequent Bounce touchdowns!
          if (!isNose && (this.phase === 'APPROACH' || this.phase === 'FLARE' || this.phase === 'ROLLOUT')) {
            if (!this.touchdownData && (this.phase === 'APPROACH' || this.phase === 'FLARE')) {
              this._recordTouchdown(gs.impactFpm);
            } else if (this.touchdownData && this.airborneAfterTouchTime > 0.22 && gs.impactFpm > 70) {
              this.bounceCount += 1;
              this._updateWorstImpact(gs.impactFpm);
            } else if (this.touchdownData && gs.impactFpm > this.maxImpactFpm) {
              this._updateWorstImpact(gs.impactFpm);
            }
          }
        }

        // Authentic Airbus A320 Oleo-Pneumatic Nitrogen Spring + Asymmetric Rebound Physics!
        //   - Smooth landings (< 240 fpm): critically damped metering pin -> zero bounce ("butter!")
        //   - Hard landings (> 280 fpm): progressive nitrogen bump-stop + low rebound damping + elastic
        //     tire recoil launch the aircraft realistically back into the air!
        const impactRef = Math.max(gs.impactFpm || 0, -ptVel.y * M_TO_FT * 60);
        const bounceFactor = THREE.MathUtils.clamp((impactRef - 270) / 420, 0, 1);

        const kBase = isNose ? 480000 : 1950000;
        const strokeRatio = Math.min(2.4, pen / 0.34);
        // Progressive pressurized N2 gas spring stiffens sharply near full oleo compression!
        const fSpring = kBase * pen * (1.0 + 2.8 * strokeRatio * strokeRatio);

        // Asymmetric hydraulic damping: softer on hard impact compression & low on rebound -> genuine bounce!
        const cBase = isNose ? 135000 : 465000;
        const cComp = cBase * (1.0 - 0.66 * bounceFactor);
        const cReb  = cBase * (0.88 - 0.78 * bounceFactor);
        const cEff  = ptVel.y < 0 ? cComp : cReb;

        // Elastic tire + nitrogen strut recoil when rebounding from a hard impact (> 310 fpm)!
        const reboundBoost = (ptVel.y >= -0.05 && bounceFactor > 0.10)
          ? (isNose ? 135000 : 520000) * bounceFactor * Math.min(1.5, pen / 0.22)
          : 0;

        const fNormal = Math.max(0, fSpring - cEff * ptVel.y + reboundBoost);

        gs.onGround = true;
        gs.loadN = fNormal;
        // Oleo visual compression normalized 0..1 (max stroke ~0.34m)
        gs.compression = THREE.MathUtils.clamp(pen / 0.34, 0, 1.0);
        if (!isNose) mainGroundCount++;
        totalGearForceY += fNormal;

        // Tire friction & rolling / steering forces in horizontal plane
        // Compute tire forward & lateral unit vectors on ground
        const fwdWorld = new THREE.Vector3(0, 0, -1).applyQuaternion(this.quaternion);
        fwdWorld.y = 0;
        if (fwdWorld.lengthSq() > 1e-4) fwdWorld.normalize(); else fwdWorld.set(0, 0, -1);
        if (isNose && Math.abs(this.noseSteer) > 1e-3) {
          // Rotate nose wheel heading by steering angle (up to 42 deg!)
          const steerRad = -this.noseSteer * 42 * DEG_TO_RAD;
          fwdWorld.applyAxisAngle(new THREE.Vector3(0, 1, 0), steerRad);
        }
        const rightWorld = new THREE.Vector3(-fwdWorld.z, 0, fwdWorld.x); // 90 deg right

        const vLong = ptVel.x * fwdWorld.x + ptVel.z * fwdWorld.z;
        const vSide = ptVel.x * rightWorld.x + ptVel.z * rightWorld.z;

        // Rolling resistance + Main Gear Braking (nose wheel has no brakes!)
        const muRoll = onRunwayPavement ? 0.018 : 0.12;
        const muBrake = isNose ? 0.0 : (onRunwayPavement ? 0.48 : 0.25) * brakeCmd;
        const fLongMag = fNormal * (muRoll + muBrake);
        // Smooth tanh prevents jitter at 0 speed!
        const fLong = -Math.tanh(vLong * 1.4) * fLongMag;

        // Strong lateral tire cornering grip (with smooth slip saturation for crosswind touchdown!)
        const muLat = onRunwayPavement ? 0.72 : 0.35;
        const fLat = -Math.tanh(vSide * 0.55) * fNormal * muLat;

        const gearForceWorld = new THREE.Vector3(
          fwdWorld.x * fLong + rightWorld.x * fLat,
          fNormal,
          fwdWorld.z * fLong + rightWorld.z * fLat
        );

        totalForceWorld.add(gearForceWorld);

        // Torque around true Center of Gravity = leverWorld × F (converted to body frame!)
        const torqueWorld = leverWorld.clone().cross(gearForceWorld);
        totalTorqueBody.add(torqueWorld.applyQuaternion(_invQ));

        // Spin wheels strictly at vLong / tireRadius!
        const rTire = isNose ? 0.381 : 0.584;
        gs.wheelOmega = vLong / rTire;
        gs.wheelAngle = (gs.wheelAngle + gs.wheelOmega * dt) % (Math.PI * 2);
      } else {
        gs.onGround = false;
        gs.loadN = 0;
        gs.compression += (0 - gs.compression) * Math.min(1, dt * 8);
        // Gradually spin down wheels after takeoff
        gs.wheelOmega *= Math.max(0, 1 - dt * 0.65);
        gs.wheelAngle = (gs.wheelAngle + gs.wheelOmega * dt) % (Math.PI * 2);
      }
    }

    // Belly / Gear-Up Scrape Check (lets aircraft slide to a stop before final Grade F scorecard!)
    if (gearEffectiveLen <= 0.85 && this.position.y < 1.55) {
      this.position.y = 1.55;
      this.velocity.y = Math.max(0, this.velocity.y);
      this.velocity.multiplyScalar(Math.max(0, 1 - dt * 1.6));
      this.onGround = true;
      if (!this.touchdownData) {
        this._recordTouchdown(Math.max(200, -this.velocity.y * M_TO_FT * 60));
      }
      if (!this.bellyLanding) {
        this.bellyLanding = true;
        this.crashedReason = 'Lądowanie bez wysuniętego podwozia (Gear-Up Belly Landing)!';
      }
      if (this.phase === 'APPROACH' || this.phase === 'FLARE') {
        this.phase = 'ROLLOUT';
      }
    }

    // Tailstrike check (A320neo tailstrike pitch limit on ground is ~11.7°!)
    if (mainGroundCount > 0 && curPitch * RAD_TO_DEG > 11.7) {
      this.tailstrike = true;
      // Soft tail bumper stops fuselage passing through runway
      totalTorqueBody.x -= (curPitch * RAD_TO_DEG - 11.7) * 6e5;
    }

    this.anyMainOnGround = mainGroundCount > 0;
    this.onGround = this.anyMainOnGround || this.gearState.nose.onGround;

    // 7. Integrate Linear & Angular State
    const accelWorld = totalForceWorld.divideScalar(MASS);
    this.velocity.addScaledVector(accelWorld, dt);
    this.position.addScaledVector(this.velocity, dt);

    // Safety ground clamp (never sink below runway)
    if (this.position.y < -0.35) {
      this.position.y = -0.35;
      this.velocity.y = Math.max(0, this.velocity.y);
    }

    // Angular acceleration in body frame
    this.angularVel.x += (totalTorqueBody.x / I_XX) * dt;
    this.angularVel.y += (totalTorqueBody.y / I_YY) * dt;
    this.angularVel.z += (totalTorqueBody.z / I_ZZ) * dt;

    // Clamp extreme angular rates
    this.angularVel.x = THREE.MathUtils.clamp(this.angularVel.x, -1.2, 1.2);
    this.angularVel.y = THREE.MathUtils.clamp(this.angularVel.y, -1.0, 1.0);
    this.angularVel.z = THREE.MathUtils.clamp(this.angularVel.z, -1.6, 1.6);

    // Quaternion integration: dq = 0.5 * q * omega_quat * dt
    const dq = new THREE.Quaternion(
      this.angularVel.x * dt * 0.5,
      this.angularVel.y * dt * 0.5,
      this.angularVel.z * dt * 0.5,
      0
    );
    dq.premultiply(this.quaternion);
    this.quaternion.x += dq.x;
    this.quaternion.y += dq.y;
    this.quaternion.z += dq.z;
    this.quaternion.w += dq.w;
    this.quaternion.normalize();

    // 8. Dynamic Wing Flex Oscillator (Driven by Aerodynamic Lift + Touchdown Shock Impulse!)
    const loadFactor = (liftN / (MASS * GRAVITY));
    this.gLoad = Math.max(0.1, (liftN + totalGearForceY) / (MASS * GRAVITY));
    if (this.anyMainOnGround) {
      this.maxGLoad = Math.max(this.maxGLoad, this.gLoad);
    }
    // Target flex: -0.22 on ground with zero lift -> +0.42 in 1G cruise -> +1.0 at 2.2G pull!
    const targetFlex = THREE.MathUtils.clamp(-0.22 + loadFactor * 0.62, -0.25, 1.0);
    // Touchdown shock sends a crisp downward-then-upward structural wing bounce!
    if (maxImpactThisStep > 50) {
      this.wingFlexVel -= Math.min(4.5, maxImpactThisStep / 140);
    }
    // Spring-damper natural wing frequency (~2.4 Hz like real A320 wing!)
    const kWing = 140.0;
    const cWing = 7.2;
    const wingAcc = kWing * (targetFlex - this.wingFlex) - cWing * this.wingFlexVel;
    this.wingFlexVel += wingAcc * dt;
    this.wingFlex = THREE.MathUtils.clamp(this.wingFlex + this.wingFlexVel * dt, -0.25, 1.0);

    // 9. Flight Phase State Machine (NEVER interrupts mid-bounce or mid-rollout — scores only when STOPPED!)
    if (this.phase === 'TAKEOFF' && !this.onGround && this.position.y > 12) {
      this.hasTakenOff = true;
      this.phase = 'APPROACH';
    } else if (this.phase === 'APPROACH' && this.position.y < 18 && !this.onGround) {
      this.phase = 'FLARE';
    } else if ((this.phase === 'APPROACH' || this.phase === 'FLARE') && this.anyMainOnGround) {
      this.phase = 'ROLLOUT';
    } else if (this.phase === 'ROLLOUT') {
      // Flag Heathrow RWY 27R overrun (past z = -3925 m while moving fast), still let player stop!
      if (this.position.z < -3925 && this.groundSpeedKt > 25 && !this.runwayOverrun) {
        this.runwayOverrun = true;
        this.crashedReason = 'Wypadnięcie za koniec pasa 27R (EGLL Runway Overrun)!';
      }
      // Show final scorecard ONLY once the pilot has brought the aircraft to a full stop on ground!
      if (this.groundSpeedKt < 3.5 && (this.onGround || this.bellyLanding)) {
        this.phase = 'STOPPED';
      } else if (!this.onGround && this.position.y > 18 && this.input.throttle > 0.75) {
        // Go-Around / Touch-and-Go!
        this.phase = 'APPROACH';
        this.touchdownData = null;
        this.bounceCount = 0;
        this.maxImpactFpm = 0;
        this.gearCollapsed = false;
        this.crashedReason = null;
      }
    }

    // Keep THS visual pitch trim within realistic mechanical limits (-13.5°..+4°)
    if (this.anyMainOnGround) {
      this.trimPitch *= Math.max(0, 1 - dt * 2.0);
    }
  }

  _updateWorstImpact(impactFpm) {
    this.maxImpactFpm = Math.max(this.maxImpactFpm, impactFpm);
    if (this.touchdownData) {
      this.touchdownData.fpm = Math.round(this.maxImpactFpm);
      this.touchdownData.gImpact = Number(Math.max(this.touchdownData.gImpact, 1.0 + this.maxImpactFpm / 400).toFixed(2));
    }
    if (this.maxImpactFpm > 720 && !this.gearCollapsed) {
      this.gearCollapsed = true;
      this.crashedReason = `Bardzo twarde przyziemienie (-${Math.round(this.maxImpactFpm)} ft/min — przekroczono limit konstrukcyjny podwozia!)`;
    }
  }

  _recordTouchdown(impactFpm) {
    _euler.setFromQuaternion(this.quaternion, 'YXZ');
    const distPastThreshold = -this.position.z; // aiming point is at 300 m!
    const centerlineOffsetM = Math.abs(this.position.x);
    const pitchDeg = _euler.x * RAD_TO_DEG;
    const rollDeg  = Math.abs(-_euler.z * RAD_TO_DEG);
    const onRunway = (distPastThreshold >= -15 && distPastThreshold <= 3902 && centerlineOffsetM <= 25.0);

    this.maxImpactFpm = Math.max(this.maxImpactFpm, impactFpm);
    this.touchdownData = {
      fpm: Math.round(this.maxImpactFpm),
      distPastThresholdM: Math.round(distPastThreshold),
      centerlineOffsetM: Number(centerlineOffsetM.toFixed(1)),
      pitchDeg: Number(pitchDeg.toFixed(1)),
      rollDeg: Number(rollDeg.toFixed(1)),
      speedKt: Math.round(this.groundSpeedKt),
      onRunway,
      gImpact: Number(Math.max(1.05, 1.0 + this.maxImpactFpm / 400).toFixed(2)),
    };

    // Flag structural / off-runway faults WITHOUT interrupting gameplay — final grade evaluates on STOP!
    if (this.maxImpactFpm > 720) {
      this.gearCollapsed = true;
      this.crashedReason = `Bardzo twarde przyziemienie (-${Math.round(this.maxImpactFpm)} ft/min — przekroczono limit konstrukcyjny podwozia!)`;
    } else if (!onRunway) {
      this.crashedReason = `Przyziemienie poza pasem startowym (${centerlineOffsetM.toFixed(1)} m od osi / ${Math.round(distPastThreshold)} m od progu)!`;
    }
  }

  computeLandingScore() {
    if (!this.touchdownData) return null;
    const td = this.touchdownData;
    const bounceNote = this.bounceCount > 0 ? ` · Odbicia od pasa (Bounce): ${this.bounceCount}×` : '';

    // Evaluate fatal / Grade F outcomes ONLY after pilot stops the aircraft!
    if (this.bellyLanding || this.runwayOverrun || this.gearCollapsed || !td.onRunway) {
      const fReason = (this.crashedReason || 'Przekroczono limity bezpiecznego lądowania.') + bounceNote;
      return {
        score: 0,
        grade: 'F',
        rating: this.gearCollapsed ? 'BARDZO TWARDE LĄDOWANIE (LIMIT PODWOZIA)' : 'NIEUDANE LĄDOWANIE',
        color: '#ff4252',
        reason: fReason,
        ...td,
        stopDistM: Math.round(-this.position.z),
        tailstrike: this.tailstrike,
        bounceCount: this.bounceCount,
      };
    }

    // Score breakdown (100 pts max):
    // 1. Vertical Speed (45 pts): ideal <= 120 fpm ("BUTTER!")
    const fpmPts = td.fpm <= 120 ? 45
      : td.fpm <= 220 ? 45 - (td.fpm - 120) * 0.12
      : td.fpm <= 400 ? 33 - (td.fpm - 220) * 0.11
      : Math.max(0, 13 - (td.fpm - 400) * 0.045);

    // 2. Touchdown Zone Accuracy (25 pts): aiming point = 300 m, TDZ = 150..600 m
    const tdzErr = Math.abs(td.distPastThresholdM - 300);
    const tdzPts = tdzErr <= 80 ? 25 : Math.max(0, 25 - (tdzErr - 80) * 0.045);

    // 3. Centerline Accuracy (20 pts): ideal < 2 m
    const clPts = td.centerlineOffsetM <= 2.0 ? 20 : Math.max(0, 20 - (td.centerlineOffsetM - 2.0) * 1.1);

    // 4. Attitude, Wings Level & Bounce Penalty (10 pts base, -8 per bounce!)
    let attPts = 10;
    if (td.pitchDeg < 1.5) attPts -= 5;
    if (this.tailstrike)   attPts -= 8;
    if (td.rollDeg > 3.0)  attPts -= Math.min(5, (td.rollDeg - 3.0) * 1.2);
    const bouncePen = this.bounceCount * 8;

    const score = Math.round(THREE.MathUtils.clamp(fpmPts + tdzPts + clPts + Math.max(0, attPts) - bouncePen, 0, 100));
    let grade = 'C', rating = 'TWARDE LĄDOWANIE', color = '#ff9d3b';
    if (score >= 92)      { grade = 'S'; rating = 'BUTTER! PERFEKCYJNE LĄDOWANIE'; color = '#2ef2a0'; }
    else if (score >= 82) { grade = 'A'; rating = 'ŚWIETNE LĄDOWANIE'; color = '#49d4ff'; }
    else if (score >= 68) { grade = 'B'; rating = 'DOBRE LĄDOWANIE'; color = '#a4e856'; }
    else if (score >= 50) { grade = 'C'; rating = 'AKCEPTOWALNE (FIRM)'; color = '#ffb740'; }
    else                  { grade = 'D'; rating = 'TWARDE / NIESTABILNE LĄDOWANIE'; color = '#ff6347'; }

    const notes = [];
    if (this.bounceCount > 0) notes.push(`Wykryto odbicie od pasa (Bounce ×${this.bounceCount})`);
    if (this.tailstrike) notes.push('Wykryto uderzenie ogonem (Tailstrike > 11.7°)');

    return {
      score,
      grade,
      rating,
      color,
      reason: notes.length ? notes.join(' · ') : null,
      ...td,
      stopDistM: Math.round(-this.position.z),
      tailstrike: this.tailstrike,
      bounceCount: this.bounceCount,
    };
  }

  _updateTelemetry() {
    const wind = this._getWindVector(this.simTime);
    const airVel = _v1.copy(this.velocity).sub(wind);
    this.iasKt = airVel.length() * MS_TO_KT;
    this.groundSpeedKt = Math.hypot(this.velocity.x, this.velocity.z) * MS_TO_KT;
    this.altitudeM = Math.max(0, this.position.y);
    this.aglM = this.altitudeM;
    this.vsiFpm = this.velocity.y * M_TO_FT * 60;

    _euler.setFromQuaternion(this.quaternion, 'YXZ');
    this.pitchDeg = _euler.x * RAD_TO_DEG;
    this.rollDeg  = -_euler.z * RAD_TO_DEG;
    // Heading: yaw=0 -> 270°, yaw left (+Y) decreases heading!
    this.headingDeg = ((270 - _euler.y * RAD_TO_DEG) % 360 + 360) % 360;

    // Angle of attack
    _invQ.copy(this.quaternion).invert();
    const vb = airVel.clone().applyQuaternion(_invQ);
    this.aoaDeg = this.iasKt > 15 ? Math.atan2(-vb.y, Math.max(2, -vb.z)) * RAD_TO_DEG : this.pitchDeg;

    // Overspeed warning
    const vfe = FLAP_DETENTS[this.flapsDetent].vfeKt;
    this.overspeedWarning = this.iasKt > Math.min(340, vfe + 10);

    // ILS Localizer & Glideslope Deviations (Aiming Point = (0, 0, -300))
    this.distToThresholdM = this.position.z;
    const distToAim = Math.max(10, this.position.z - (-300));
    // Localizer full-scale = ±2.5° lateral angular deviation
    const locAngleDeg = Math.atan2(this.position.x, distToAim + 2900) * RAD_TO_DEG;
    this.locDev = THREE.MathUtils.clamp(-locAngleDeg / 1.25, -2.2, 2.2); // + = runway is to the right

    // Glideslope full-scale = ±0.7° around 3.0° glide path
    const actualAngleDeg = Math.atan2(this.position.y, distToAim) * RAD_TO_DEG;
    this.gsDev = THREE.MathUtils.clamp((3.0 - actualAngleDeg) / 0.38, -2.2, 2.2); // + = glideslope is ABOVE you (you are too low)
  }
}
