import * as THREE from 'three';

/**
 * 5-Mode Aviation Camera Controller with TRUE First-Person 3D Cockpit Free-Look!
 *   0: Chase Cam (Dynamic trailing 3/4 view behind & above the A320neo tail)
 *   1: Orbit Cam (Free mouse-drag 360° camera around the flying aircraft + scroll zoom!)
 *   2: First-Person Captain Cockpit (Exact Captain's Eye Position inside our 3D A320neo cockpit!
 *      Drag mouse to look around 360° inside cockpit — PFD/ND/ECAM, sidestick, throttles, overhead,
 *      side window — double-click to recenter straight ahead through the windshield!)
 *   3: Wing / Passenger Cam (Window seat view over Port Wing — see PW1100G, flaps, spoilers & wing flex!)
 *   4: Runway Spotter / Tower Cam (Cinematic fixed spotter cam beside aiming point panning smoothly!)
 */

export const CAMERA_MODES = [
  { id: 'chase',   label: 'Pościg (Chase)',          short: 'Pościg' },
  { id: 'orbit',   label: 'Swobodna (Orbit)',        short: 'Orbit' },
  { id: 'cockpit', label: 'Kokpit 1PP (Pilot)',      short: 'Kokpit' },
  { id: 'wing',    label: 'Skrzydło (Wing View)',    short: 'Skrzydło' },
  { id: 'tower',   label: 'Wieża Heathrow (Spotter)',short: 'Wieża' },
  { id: 'gear',    label: 'Podwozie (Gear Cam)',     short: 'Podwozie' },
  { id: 'flyby',   label: 'Przelot (Pas / Flyby)',   short: 'Przelot' },
  { id: 'tail',    label: 'Ogon (Tail Cam)',         short: 'Ogon' },
];

export class CameraController {
  constructor(camera, domElement) {
    this.camera = camera;
    this.domElement = domElement;
    this.mode = 0;

    // Orbit camera spherical offsets
    this.orbitYaw = 0.42;
    this.orbitPitch = 0.22;
    this.orbitDist = 48;

    // First-Person Cockpit head free-look angles (radians: panoramic runway + PAPI + FCU + live 3D PFD/ND/ECAM!)
    this.cockpitYaw = 0.0;
    this.cockpitPitch = -0.175;
    this.headBobY = 0.0;

    // Landing Gear Camera interactive pan/orbit offsets (drag mouse to inspect MLG/NLG & oleo struts!)
    this.gearYaw = 0.0;
    this.gearPitch = 0.0;

    // Runway-side Flyby spotter anchor (defaults near 27R aiming point, snaps near actual touchdown in replay!)
    this.flybyAnchor = new THREE.Vector3(46, 4.2, -260);

    this.isDragging = false;
    this.activePointerId = null;
    this.lastX = 0;
    this.lastY = 0;

    this.smoothPos = new THREE.Vector3();
    this.smoothTarget = new THREE.Vector3();
    this.initialized = false;

    this._bindEvents();
  }

  setFlybyAnchor(pos) {
    if (pos) {
      this.flybyAnchor.set(46, 4.2, THREE.MathUtils.clamp(pos.z - 25, -3600, 120));
    } else {
      this.flybyAnchor.set(46, 4.2, -260);
    }
  }

  _bindEvents() {
    this.domElement.addEventListener('pointerdown', (e) => {
      // Only start camera drag directly on the 3D canvas (never hijack touch HUD buttons/stick!)
      if (e.target !== this.domElement) return;
      if (e.button === 0 || e.button === 2 || e.pointerType === 'touch') {
        if (this.activePointerId !== null) return;
        this.isDragging = true;
        this.activePointerId = e.pointerId;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
      }
    });
    const endDrag = (e) => {
      if (e.pointerId !== this.activePointerId) return;
      this.isDragging = false;
      this.activePointerId = null;
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    window.addEventListener('pointermove', (e) => {
      if (!this.isDragging || e.pointerId !== this.activePointerId) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;

      // In Chase Cam, dragging smoothly enters 360° Orbit Cam!
      if (this.mode === 0 && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) {
        this.mode = 1;
        if (this.onModeChange) this.onModeChange(this.mode);
      }
      if (this.mode === 1) {
        this.orbitYaw -= dx * 0.006;
        this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + dy * 0.005, -0.35, 1.35);
      } else if (this.mode === 2) {
        // TRUE 1st-Person Head Free-Look inside the 3D Airbus A320neo cockpit!
        this.cockpitYaw = THREE.MathUtils.clamp(this.cockpitYaw - dx * 0.0055, -1.95, 1.95);
        this.cockpitPitch = THREE.MathUtils.clamp(this.cockpitPitch - dy * 0.005, -1.05, 0.85);
      } else if (this.mode === 5) {
        // Interactive pan/orbit around Main & Nose Landing Gear in Gear Cam!
        this.gearYaw = THREE.MathUtils.clamp(this.gearYaw - dx * 0.006, -1.4, 1.4);
        this.gearPitch = THREE.MathUtils.clamp(this.gearPitch + dy * 0.005, -0.35, 0.55);
      }
    });
    // Double-click in 1st-person cockpit or gear cam immediately recenters view!
    this.domElement.addEventListener('dblclick', () => {
      if (this.mode === 2) {
        this.cockpitYaw = 0.0;
        this.cockpitPitch = -0.175;
      } else if (this.mode === 5) {
        this.gearYaw = 0.0;
        this.gearPitch = 0.0;
      }
    });
    this.domElement.addEventListener('wheel', (e) => {
      if (this.mode === 0 || this.mode === 1) {
        this.orbitDist = THREE.MathUtils.clamp(this.orbitDist + e.deltaY * 0.04, 16, 130);
      } else if (this.mode === 2 || this.mode === 5) {
        // Smooth FOV zoom in Cockpit (46°..78°) & Gear Cam (36°..76°)!
        this.camera.fov = THREE.MathUtils.clamp(this.camera.fov + e.deltaY * 0.03, this.mode === 5 ? 36 : 46, 78);
        this.camera.updateProjectionMatrix();
      }
    }, { passive: true });
  }

  setMode(idx) {
    this.mode = ((idx % CAMERA_MODES.length) + CAMERA_MODES.length) % CAMERA_MODES.length;
    this.initialized = false;
    // Set optimal FOV & near plane per camera mode:
    // Larger near planes in exterior cams drastically improve mobile depth precision & prevent runway Z-fighting!
    if (this.mode === 2) {
      this.camera.fov = 72;
      this.camera.near = 0.14;
    } else if (this.mode === 5) {
      this.camera.fov = 66;
      this.camera.near = 0.14;
    } else if (this.mode === 3) {
      this.camera.fov = 52;
      this.camera.near = 0.5;
    } else if (this.mode === 6) {
      this.camera.fov = 40; // Telephoto Heathrow spotter lens!
      this.camera.near = 1.2;
    } else if (this.mode === 7) {
      this.camera.fov = 62; // Classic wide Airbus Tail Fin camera!
      this.camera.near = 0.5;
    } else {
      this.camera.fov = 52;
      this.camera.near = 1.2;
    }
    this.camera.updateProjectionMatrix();
    if (this.mode === 2) {
      this.cockpitYaw = 0.0;
      this.cockpitPitch = -0.175;
    } else if (this.mode === 5) {
      this.gearYaw = 0.0;
      this.gearPitch = 0.0;
    }
    if (this.onModeChange) this.onModeChange(this.mode);
  }

  cycleMode() {
    this.setMode(this.mode + 1);
  }

  snap(physics) {
    this.initialized = false;
    this.update(physics, 0.016);
  }

  update(physics, dt) {
    const pos = physics.position;
    const q = physics.quaternion;
    const desiredPos = new THREE.Vector3();
    const desiredTarget = new THREE.Vector3();
    let lerpRate = 7.5;

    if (this.mode === 0) {
      // Chase Cam
      const eul = new THREE.Euler().setFromQuaternion(q, 'YXZ');
      const yawQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), eul.y);
      const offset = new THREE.Vector3(0, 12.0, this.orbitDist * 0.88).applyQuaternion(yawQ);
      desiredPos.copy(pos).add(offset);
      desiredPos.y = Math.max(1.8, desiredPos.y);
      desiredTarget.copy(pos).add(new THREE.Vector3(0, 4.2, -10).applyQuaternion(yawQ));
      lerpRate = 6.5;
    } else if (this.mode === 1) {
      // Orbit Free Cam
      const r = this.orbitDist;
      const ox = r * Math.cos(this.orbitPitch) * Math.sin(this.orbitYaw);
      const oy = r * Math.sin(this.orbitPitch);
      const oz = r * Math.cos(this.orbitPitch) * Math.cos(this.orbitYaw);
      desiredPos.copy(pos).add(new THREE.Vector3(ox, oy + 4.0, oz));
      desiredPos.y = Math.max(1.2, desiredPos.y);
      desiredTarget.copy(pos).add(new THREE.Vector3(0, 3.8, 0));
      lerpRate = 14.0;
    } else if (this.mode === 2) {
      // TRUE 1st-Person Captain's Eye Position inside our 3D Airbus A320neo Cockpit!
      // Positioned cleanly behind Captain PFD/ND & FCU looking straight out the panoramic windshield!
      const targetBob = THREE.MathUtils.clamp((1.0 - physics.gLoad) * 0.045, -0.06, 0.04);
      this.headBobY += (targetBob - this.headBobY) * Math.min(1, dt * 12);

      // Real Airbus A320 Captain Design Eye Reference Point (DERP): ~14° clear downward runway view over nose!
      const eyeLocal = new THREE.Vector3(-0.46, 4.33 + this.headBobY, -15.365);
      // Apply pilot head free-look direction in aircraft local space!
      const lookDirLocal = new THREE.Vector3(0, 0, -1);
      const headEuler = new THREE.Euler(this.cockpitPitch, this.cockpitYaw, 0, 'YXZ');
      lookDirLocal.applyEuler(headEuler);

      const lookLocal = eyeLocal.clone().addScaledVector(lookDirLocal, 30.0);
      desiredPos.copy(eyeLocal).applyQuaternion(q).add(pos);
      desiredTarget.copy(lookLocal).applyQuaternion(q).add(pos);
      // Rigid attachment to cockpit frame (zero lag/clipping through seat headrest!)
      this.camera.position.copy(desiredPos);
      this.camera.up.set(0, 1, 0).applyQuaternion(q);
      this.camera.lookAt(desiredTarget);
      this.initialized = true;
      return;
    } else if (this.mode === 3) {
      // Wing / Passenger Window Cam — watch PW1100G engine, Fowler flaps, spoilers & wing flex live!
      const winLocal = new THREE.Vector3(-2.35, 4.38, -5.8);
      const lookLocal = new THREE.Vector3(-12.5, 2.75, 2.5);
      desiredPos.copy(winLocal).applyQuaternion(q).add(pos);
      desiredTarget.copy(lookLocal).applyQuaternion(q).add(pos);
      this.camera.position.copy(desiredPos);
      this.camera.up.set(0, 1, 0).applyQuaternion(q);
      this.camera.lookAt(desiredTarget);
      this.initialized = true;
      return;
    } else if (this.mode === 4) {
      // Heathrow Runway 27R Spotter / Tower Cam beside 300 m aiming point looking across T5 & 87 m ATC Tower!
      desiredPos.set(82, 11.5, -340);
      desiredTarget.copy(pos).add(new THREE.Vector3(0, 3.8, 0));
      lerpRate = 12.0;
    } else if (this.mode === 5) {
      // 6. LANDING GEAR CAMERA (Kamera Podwozia — centralnie pod kadłubem za podwoziem głównym!)
      const camLocal = new THREE.Vector3(0.0, 1.24, 5.40);
      const lookDirLocal = new THREE.Vector3(0, -0.025, -1).normalize();
      const headEuler = new THREE.Euler(this.gearPitch, this.gearYaw, 0, 'YXZ');
      lookDirLocal.applyEuler(headEuler);
      const lookLocal = camLocal.clone().addScaledVector(lookDirLocal, 24.0);

      desiredPos.copy(camLocal).applyQuaternion(q).add(pos);
      desiredPos.y = Math.max(0.35, desiredPos.y); // Never clip below runway asphalt during high-pitch flare!
      desiredTarget.copy(lookLocal).applyQuaternion(q).add(pos);
      this.camera.position.copy(desiredPos);
      this.camera.up.set(0, 1, 0).applyQuaternion(q);
      this.camera.lookAt(desiredTarget);
      this.initialized = true;
      return;
    } else if (this.mode === 6) {
      // 7. RUNWAY-SIDE FLYBY CAM (anchored right beside the touchdown zone / 27R threshold!)
      desiredPos.copy(this.flybyAnchor);
      desiredTarget.copy(pos).add(new THREE.Vector3(0, 3.6, 0));
      lerpRate = 14.0;
    } else {
      // 8. AIRBUS TAIL FIN CAMERA (mounted atop vertical stabilizer looking forward over fuselage & wings!)
      const tailLocal = new THREE.Vector3(0.0, 12.2, 16.5);
      const lookLocal = new THREE.Vector3(0.0, 3.0, -18.0);
      desiredPos.copy(tailLocal).applyQuaternion(q).add(pos);
      desiredTarget.copy(lookLocal).applyQuaternion(q).add(pos);
      this.camera.position.copy(desiredPos);
      this.camera.up.set(0, 1, 0).applyQuaternion(q);
      this.camera.lookAt(desiredTarget);
      this.initialized = true;
      return;
    }

    if (!this.initialized) {
      this.smoothPos.copy(desiredPos);
      this.smoothTarget.copy(desiredTarget);
      this.initialized = true;
    } else {
      const alpha = 1 - Math.exp(-lerpRate * dt);
      this.smoothPos.lerp(desiredPos, alpha);
      this.smoothTarget.lerp(desiredTarget, alpha);
    }

    this.camera.position.copy(this.smoothPos);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.smoothTarget);
  }
}
