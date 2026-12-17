import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * Loads `a320neo_wizzair.glb` and connects ALL 58 bones to live 6-DOF FlightPhysics:
 *   - 5 disjoint filtered glTF AnimationClips:
 *       * Gear_Deploy_Retract, Flaps_Slats_Full, Spoilers_Deploy, Thrust_Reversers, Wing_Flex_Flight
 *   - Real-time direct procedural bone drivers:
 *       * Independent 3-leg oleo compression (NLG_Oleo, MLG_Oleo_L, MLG_Oleo_R)
 *       * Independent wheel rotation (NLG_Wheels, MLG_Wheels_L, MLG_Wheels_R)
 *       * Nosewheel steering (NLG_Steer)
 *       * Continuous PW1127G-JM fan & spiral spinner rotation (Engine_Fan_L, Engine_Fan_R)
 *       * Primary flight control surfaces (Aileron_L/R, Elevator_L/R, HStab_Trim, Rudder)
 *       * LIVE 3D Cockpit Controls:
 *           - Cockpit_Sidestick_L / R (pitches & rolls live with pilot sidestick!)
 *           - Cockpit_Throttle (slides IDLE -> TOGA and flips into REV!)
 *           - Cockpit_Speedbrake, Cockpit_Flaps, Cockpit_GearLever!
 *   - Upgraded PBR shading:
 *       * Zero shadow-acne striping on wings/surfaces
 *       * Crystal-clear double-sided transparent cockpit windshield glass
 *       * Realistic soft landing lights (no blown-out white radome blob!)
 *       * Warm interior cockpit dome illumination + live 3D LCD screen textures!
 */

const _qTmp = new THREE.Quaternion();
const _qTmp2 = new THREE.Quaternion();
const _xAxis = new THREE.Vector3(1, 0, 0);
const _yAxis = new THREE.Vector3(0, 1, 0);
const _zAxis = new THREE.Vector3(0, 0, 1);

function filterClipByRegex(clip, regex) {
  const tracks = clip.tracks.filter((tr) => regex.test(tr.name));
  return new THREE.AnimationClip(clip.name + '_filtered', clip.duration, tracks);
}

export class A320ModelController {
  constructor(scene) {
    this.root = new THREE.Group();
    this.root.name = 'A320neo_AircraftRoot';
    scene.add(this.root);

    this.model = null;
    this.mixer = null;
    this.actions = {};
    this.bones = {};
    this.restPose = {};

    this.beaconMats = [];
    this.strobeMats = [];
    this.landingSpotL = null;
    this.landingSpotR = null;
    this.cockpitDomeLight = null;
    this.lightTime = 0;
  }

  async load(url = '/models/a320neo_wizzair.glb', onProgress = null, cockpitDisplays = null) {
    const loader = new GLTFLoader();
    const gltf = await new Promise((resolve, reject) => {
      loader.load(url, resolve, onProgress, reject);
    });

    this.model = gltf.scene;
    this.root.add(this.model);

    // Traverse meshes: fix shadow acne on thin/skinned wing surfaces, polish PBR glass & IBL!
    this.model.traverse((obj) => {
      if (obj.isMesh) {
        const isGlass = obj.name.includes('Cockpit_Glass');
        const isCockpitInterior = obj.name.includes('Cockpit_') && !obj.name.includes('RaccoonMask');
        const isThinWingSurface = /(Wingbox|WingRoot|WingPylon|WingTip|WingCove|Spoiler|Flap|Slat|Aileron|Sharklet|HStab|Elevator|Rudder|Vertical_Stabilizer)/.test(obj.name);

        // Entire airframe casts crisp clean shadow onto the runway!
        obj.castShadow = !isGlass && !isCockpitInterior;
        // Disable self-shadowing on thin/skinned wing & tail airfoils to eliminate striped shadow acne 100%!
        obj.receiveShadow = !isGlass && !isThinWingSurface && !isCockpitInterior;
        obj.frustumCulled = false;

        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m.name && m.name.includes('Light_Red')) this.beaconMats.push(m);
            if (m.name && m.name.includes('Light_White')) this.strobeMats.push(m);

            // Exterior white fuselage MUST be FrontSide only so it can NEVER block the view from inside the 3D cockpit!
            if (m.name === 'Mat_Fuselage_WizzAir') {
              m.side = THREE.FrontSide;
              m.envMapIntensity = 1.05;
              m.needsUpdate = true;
            } else if (m.name === 'Mat_Cockpit_Glass') {
              // Ultra-clear glass with gentle sky sheen outside & zero white Fresnel glare from inside!
              m.transparent = true;
              m.opacity = 0.14;
              m.roughness = 0.08;
              m.metalness = 0.05;
              if ('clearcoat' in m) m.clearcoat = 0.20;
              m.depthWrite = false;
              m.side = THREE.FrontSide; // Outside-only sheen so 1st-person inside view is 100% crystal clear!
              m.envMapIntensity = 0.85;
              m.needsUpdate = true;
            } else if (m.envMapIntensity !== undefined) {
              // Rich sky/horizon IBL reflections on glossy Wizz Air paint, aluminum intake lip & chrome!
              m.envMapIntensity = m.metalness > 0.5 ? 1.45 : 1.05;
            }
          }
        }
      }

      // Cache all 58 rig bones & their exact rest transforms!
      if (obj.isBone || (obj.name && /^(Root|Fuselage|Wing_|Flap_|Slat_|Spoiler_|Aileron_|Rudder|HStab_|Elevator_|Engine_Fan_|ThrustReverser_|NLG_|MLG_|Cockpit_)/.test(obj.name))) {
        this.bones[obj.name] = obj;
        this.restPose[obj.name] = {
          pos: obj.position.clone(),
          quat: obj.quaternion.clone(),
        };
      }
    });

    // Bind LIVE 60fps 3D Cockpit LCD Textures (PFD, ND, Upper ECAM, Lower SD)!
    if (cockpitDisplays) {
      cockpitDisplays.bindToModel(this.model);
    }

    // Build disjoint filtered AnimationClips (ZERO overlap between systems!)
    this.mixer = new THREE.AnimationMixer(this.model);
    const clipDefs = [
      { key: 'gear',      name: 'Gear_Deploy_Retract', regex: /^(NLG_Strut|NLG_Door_[LR]|MLG_Strut_[LR]|MLG_BayDoor_[LR])\./ },
      { key: 'flaps',     name: 'Flaps_Slats_Full',    regex: /^(Flap_|Slat_)/ },
      { key: 'spoilers',  name: 'Spoilers_Deploy',     regex: /^Spoiler_\d+_[LR]\./ },
      { key: 'reversers', name: 'Thrust_Reversers',    regex: /^ThrustReverser_[LR]\./ },
      { key: 'wingFlex',  name: 'Wing_Flex_Flight',    regex: /^Wing_[LR]_0[1-4]\./ },
    ];

    for (const def of clipDefs) {
      const src = gltf.animations.find((a) => a.name === def.name);
      if (src) {
        const filtered = filterClipByRegex(src, def.regex);
        const act = this.mixer.clipAction(filtered);
        act.play();
        act.paused = true;
        act.enabled = true;
        act.setEffectiveWeight(1.0);
        this.actions[def.key] = { action: act, duration: filtered.duration };
      }
    }

    this._setupLights();
    return this;
  }

  _setupLights() {
    // Realistic soft landing light beams placed cleanly AHEAD of the nose radome (z = -19.2 m)
    // with physically based decay = 2 so they illuminate the runway at dusk/night WITHOUT blowing out the nose!
    const makeSpot = (x, y, z, tx, ty, tz) => {
      const spot = new THREE.SpotLight(0xfff1d6, 0, 280, Math.PI / 6.5, 0.88, 1.8);
      spot.position.set(x, y, z);
      const target = new THREE.Object3D();
      target.position.set(tx, ty, tz);
      this.root.add(spot);
      this.root.add(target);
      spot.target = target;
      return spot;
    };
    this.landingSpotL = makeSpot(-2.6, 2.2, -19.5, -3.5, -14, -145);
    this.landingSpotR = makeSpot(+2.6, 2.2, -19.5, +3.5, -14, -145);

    // Subtle warm interior cockpit dome light + under-glareshield MIP flood light!
    this.cockpitDomeLight = new THREE.PointLight(0xffead2, 1.8, 5.0, 1.5);
    this.cockpitDomeLight.position.set(0.0, 4.46, -15.35);
    this.root.add(this.cockpitDomeLight);

    this.cockpitFloodLight = new THREE.PointLight(0xffd29e, 0.9, 3.0, 1.6);
    this.cockpitFloodLight.position.set(-0.20, 3.92, -15.65);
    this.root.add(this.cockpitFloodLight);
  }

  _scrub(key, norm01) {
    const entry = this.actions[key];
    if (!entry) return;
    const t = THREE.MathUtils.clamp(norm01, 0, 0.999) * entry.duration;
    entry.action.time = t;
  }

  _rotateBoneLocalY(name, angleRad) {
    const b = this.bones[name];
    const r = this.restPose[name];
    if (!b || !r) return;
    _qTmp.setFromAxisAngle(_yAxis, angleRad);
    b.quaternion.copy(r.quat).multiply(_qTmp);
  }

  _translateBoneLocalY(name, offsetM) {
    const b = this.bones[name];
    const r = this.restPose[name];
    if (!b || !r) return;
    b.position.copy(r.pos);
    b.position.y += offsetM;
  }

  update(physics, dt, nightFactor = 0.5) {
    if (!this.model) return;

    // 1. Sync world transform from 6-DOF physics
    this.root.position.copy(physics.position);
    this.root.quaternion.copy(physics.quaternion);

    // 2. Scrub 5 disjoint hydraulic/flex glTF clips
    this._scrub('gear', 1.0 - physics.gearPos);
    this._scrub('flaps', physics.flapsPos);
    this._scrub('spoilers', physics.spoilersPos);
    this._scrub('reversers', physics.reverserPos);
    const flexNorm = THREE.MathUtils.clamp((physics.wingFlex + 0.25) / 1.25, 0, 1);
    this._scrub('wingFlex', flexNorm);
    this.mixer.update(0);

    // 3. Real-time procedural bone drivers (oleo suspension, wheels, fans, control surfaces)
    this._translateBoneLocalY('NLG_Oleo',   -0.28 * physics.gearState.nose.compression);
    this._translateBoneLocalY('MLG_Oleo_L', -0.34 * physics.gearState.mainL.compression);
    this._translateBoneLocalY('MLG_Oleo_R', -0.34 * physics.gearState.mainR.compression);

    this._rotateBoneLocalY('NLG_Steer',    physics.noseSteer * 0.85);
    this._rotateBoneLocalY('NLG_Wheels',   -physics.gearState.nose.wheelAngle);
    this._rotateBoneLocalY('MLG_Wheels_L', -physics.gearState.mainL.wheelAngle);
    this._rotateBoneLocalY('MLG_Wheels_R', -physics.gearState.mainR.wheelAngle);

    this._rotateBoneLocalY('Engine_Fan_L', physics.fanAngle);
    this._rotateBoneLocalY('Engine_Fan_R', physics.fanAngle);

    const ailRad = physics.aileronCmd * 0.42;
    this._rotateBoneLocalY('Aileron_R', -ailRad);
    this._rotateBoneLocalY('Aileron_L', -ailRad);

    this._rotateBoneLocalY('HStab_Trim', -physics.trimPitch);
    const elevRad = physics.elevatorCmd * 0.40;
    this._rotateBoneLocalY('Elevator_R', -elevRad);
    this._rotateBoneLocalY('Elevator_L', +elevRad);
    this._rotateBoneLocalY('Rudder',     -physics.rudderCmd * 0.46);

    // 4. LIVE Animated 3D Cockpit Controls (Sidesticks, Throttle, Speedbrake, Flaps, Gear Lever!)
    // Sidestick bones point straight UP (+Y in bone space): pitch tilts around local X, roll tilts around local Z!
    for (const sName of ['Cockpit_Sidestick_L', 'Cockpit_Sidestick_R']) {
      const b = this.bones[sName];
      const r = this.restPose[sName];
      if (b && r) {
        _qTmp.setFromAxisAngle(_xAxis, physics.input.pitch * 0.30);
        _qTmp2.setFromAxisAngle(_zAxis, -physics.input.roll * 0.30);
        b.quaternion.copy(r.quat).multiply(_qTmp).multiply(_qTmp2);
      }
    }
    // Lever bones point along +X (local Y is rotation axis fore/aft!)
    // Throttle: IDLE = -0.30 rad (aft), TOGA = +0.55 rad (forward), REV = -0.58 rad (pulled aft!)
    const thrAng = physics.reverserPos > 0.1
      ? (-0.30 - 0.32 * physics.reverserPos)
      : (-0.30 + 0.85 * physics.input.throttle);
    this._rotateBoneLocalY('Cockpit_Throttle',   thrAng);
    this._rotateBoneLocalY('Cockpit_Speedbrake', -0.25 - 0.55 * physics.spoilersPos);
    this._rotateBoneLocalY('Cockpit_Flaps',      +0.30 - 0.72 * physics.flapsPos);
    this._rotateBoneLocalY('Cockpit_GearLever',  physics.gearTarget ? 0.0 : +0.52);

    // 5. Dynamic Aviation Strobe, Beacon & Realistic Runway Landing Lights!
    this.lightTime += dt;
    const beaconPulse = (Math.sin(this.lightTime * 5.2) > 0.82) ? 14.0 : 1.0;
    for (const m of this.beaconMats) {
      if (m.emissiveIntensity !== undefined) m.emissiveIntensity = beaconPulse;
    }
    const cycle = this.lightTime % 1.35;
    const strobeOn = (cycle < 0.06) || (cycle > 0.16 && cycle < 0.22);
    for (const m of this.strobeMats) {
      if (m.emissiveIntensity !== undefined) m.emissiveIntensity = strobeOn ? 18.0 : 1.5;
    }

    // Soft, non-blown-out landing light illumination (only strong at night/dusk!)
    const nightWeight = Math.max(0, (nightFactor - 0.35) / 0.65);
    const spotPower = physics.gearPos > 0.5 ? (nightWeight * 360) : 0;
    if (this.landingSpotL) this.landingSpotL.intensity = spotPower;
    if (this.landingSpotR) this.landingSpotR.intensity = spotPower;
    if (this.cockpitDomeLight) {
      this.cockpitDomeLight.intensity = 1.1 + nightFactor * 1.1;
    }
  }
}
