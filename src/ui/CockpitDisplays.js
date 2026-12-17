import * as THREE from 'three';
import { FLAP_DETENTS, AUTOBRAKE_MODES } from '../physics/FlightPhysics.js';

/**
 * Renders 4 LIVE 60fps CanvasTextures directly onto the 3D Airbus A320neo Cockpit LCD Screens:
 *   1. PFD  (reuses live AirbusPFD canvas!)
 *   2. ND   (Airbus ARC Navigation Display: compass rose, live RWY 27 map & extended ILS centerline, wind)
 *   3. ECAM (Upper E/WD: twin green circular N1% dial gauges, REV amber/green, Flaps/Slats detent bar, Memos)
 *   4. SD   (Lower System Display: live 3-leg landing gear + oleo compression, 10 spoilers, aileron/elevator/rudder)
 */

export class CockpitDisplays {
  constructor(pfdCanvas) {
    // 1. PFD reuses the crisp AirbusPFD canvas directly!
    // CRITICAL: glTF UV V=0 is bottom-left, so CanvasTexture MUST have flipY = false to render RIGHT-SIDE-UP!
    this.texPFD = new THREE.CanvasTexture(pfdCanvas);
    this.texPFD.flipY = false;
    this.texPFD.colorSpace = THREE.SRGBColorSpace;
    this.texPFD.anisotropy = 4;

    // 2. ND (Navigation Display — HD 512x512!)
    this.cvND = document.createElement('canvas');
    this.cvND.width = 512; this.cvND.height = 512;
    this.ctxND = this.cvND.getContext('2d');
    this.ctxND.scale(2, 2);
    this.texND = new THREE.CanvasTexture(this.cvND);
    this.texND.flipY = false;
    this.texND.colorSpace = THREE.SRGBColorSpace;
    this.texND.anisotropy = 4;

    // 3. Upper ECAM (E/WD — HD 512x512!)
    this.cvECAM = document.createElement('canvas');
    this.cvECAM.width = 512; this.cvECAM.height = 512;
    this.ctxECAM = this.cvECAM.getContext('2d');
    this.ctxECAM.scale(2, 2);
    this.texECAM = new THREE.CanvasTexture(this.cvECAM);
    this.texECAM.flipY = false;
    this.texECAM.colorSpace = THREE.SRGBColorSpace;
    this.texECAM.anisotropy = 4;

    // 4. Lower ECAM (SD — Wheel / Flight Controls — HD 512x512!)
    this.cvSD = document.createElement('canvas');
    this.cvSD.width = 512; this.cvSD.height = 512;
    this.ctxSD = this.cvSD.getContext('2d');
    this.ctxSD.scale(2, 2);
    this.texSD = new THREE.CanvasTexture(this.cvSD);
    this.texSD.flipY = false;
    this.texSD.colorSpace = THREE.SRGBColorSpace;
    this.texSD.anisotropy = 4;

    this.frameCounter = 0;
    this.lastUpdateMs = 0;
  }

  bindToModel(model) {
    const mapByMat = {
      Mat_Cockpit_Screen_PFD:  this.texPFD,
      Mat_Cockpit_Screen_ND:   this.texND,
      Mat_Cockpit_Screen_ECAM: this.texECAM,
      Mat_Cockpit_Screen_SD:   this.texSD,
    };
    model.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (mapByMat[m.name]) {
          const tex = mapByMat[m.name];
          m.map = tex;
          m.emissiveMap = tex;
          m.emissive.set(0xffffff);
          m.emissiveIntensity = 1.05;
          m.color.set(0xffffff);
          m.roughness = 0.14;
          m.metalness = 0.05;
          m.needsUpdate = true;
        }
      }
    });
  }

  update(p, nowMs = performance.now(), targetHz = 30) {
    const intervalMs = 1000 / Math.max(5, targetHz);
    if (nowMs - this.lastUpdateMs < intervalMs) return;
    this.lastUpdateMs = nowMs;

    // Refresh PFD + ND + ECAM + SD textures at configured Hz (only called when in 3D cockpit view!)
    this.texPFD.needsUpdate = true;
    this._drawND(p);
    this._drawECAM(p);
    this._drawSD(p);
    this.texND.needsUpdate = true;
    this.texECAM.needsUpdate = true;
    this.texSD.needsUpdate = true;
  }

  _drawND(p) {
    const ctx = this.ctxND;
    const W = 256, H = 256;
    ctx.fillStyle = '#05080d';
    ctx.fillRect(0, 0, W, H);

    const cx = W / 2, cy = 205, R = 148;

    // Top telemetry strip (GS / TAS / Wind / RWY27 Dist)
    ctx.font = 'bold 12px monospace';
    ctx.fillStyle = '#2ef28a';
    ctx.textAlign = 'left';
    ctx.fillText(`GS ${String(Math.round(p.groundSpeedKt)).padStart(3, '0')}  IAS ${Math.round(p.iasKt)}`, 8, 16);
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`WND ${String(p.windFromDeg).padStart(3, '0')}/${p.windSpeedKt}KT`, 8, 32);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ec25a9';
    const dNm = Math.max(0, p.distToThresholdM / 1852).toFixed(1);
    ctx.fillText(`EGLL 27R ${dNm}NM`, W - 8, 16);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(`HDG ${String(Math.round(p.headingDeg)).padStart(3, '0')}°`, W - 8, 32);

    // Compass ARC & Range Rings
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(cx, cy, R, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = '#334155';
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.5, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
    ctx.setLineDash([]);

    // Rotating Map: Runway 27 + Extended ILS Centerline relative to aircraft!
    ctx.save();
    ctx.translate(cx, cy);
    // Rotate map by aircraft heading relative to 270°
    const relYawRad = (270 - p.headingDeg) * Math.PI / 180;
    ctx.rotate(relYawRad);

    // Scale: 148 px = 5,500 m (3 NM range!)
    const scale = R / 5500;
    const dxPx = -p.position.x * scale;       // runway 27R x=0 relative to plane x
    const dzThreshPx = -p.position.z * scale; // threshold z=0 relative to plane z (forward = -Y on canvas)
    const rwy27RLenPx = 3902 * scale;
    const rwy27LLenPx = 3660 * scale;
    const rwy27LX = (-1415 - p.position.x) * scale;
    const rwy27LThreshY = (-240 - p.position.z) * scale;

    // Extended Magenta ILS Localizer beam (EGLL 27R IRR 110.30)
    ctx.strokeStyle = '#ec25a9';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(dxPx, dzThreshPx + 180);
    ctx.lineTo(dxPx, dzThreshPx);
    ctx.stroke();
    ctx.setLineDash([]);

    // Active Heathrow Runway 27R (Northern) white rectangle
    ctx.strokeStyle = '#ffffff';
    ctx.fillStyle = 'rgba(255,255,255,0.24)';
    ctx.lineWidth = 2;
    ctx.fillRect(dxPx - 5, dzThreshPx - rwy27RLenPx, 10, rwy27RLenPx);
    ctx.strokeRect(dxPx - 5, dzThreshPx - rwy27RLenPx, 10, rwy27RLenPx);

    // Parallel Heathrow Runway 27L (Southern, 1415 m left/south!)
    ctx.strokeStyle = '#94a3b8';
    ctx.fillStyle = 'rgba(148,163,184,0.18)';
    ctx.lineWidth = 1.4;
    ctx.fillRect(rwy27LX - 4, rwy27LThreshY - rwy27LLenPx, 8, rwy27LLenPx);
    ctx.strokeRect(rwy27LX - 4, rwy27LThreshY - rwy27LLenPx, 8, rwy27LLenPx);

    // Threshold aiming diamond (27R)
    ctx.fillStyle = '#2ef28a';
    ctx.fillRect(dxPx - 4, dzThreshPx - 2, 8, 4);
    ctx.restore();

    // Fixed Yellow Airbus Aircraft Symbol at bottom center
    ctx.strokeStyle = '#ffd52e';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 12); ctx.lineTo(cx, cy + 12);
    ctx.moveTo(cx - 12, cy - 1); ctx.lineTo(cx + 12, cy - 1);
    ctx.moveTo(cx - 5, cy + 9); ctx.lineTo(cx + 5, cy + 9);
    ctx.stroke();
  }

  _drawECAM(p) {
    const ctx = this.ctxECAM;
    const W = 256, H = 256;
    ctx.fillStyle = '#05080d';
    ctx.fillRect(0, 0, W, H);

    // Twin Circular Airbus N1% Dial Gauges (ENG 1 & ENG 2)
    const drawGauge = (gx, gy, n1, rev) => {
      const r = 34;
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(gx, gy, r, Math.PI * 0.75, Math.PI * 2.15);
      ctx.stroke();
      // Active green needle
      const ang = Math.PI * 0.75 + Math.min(1, n1) * (Math.PI * 1.40);
      ctx.strokeStyle = rev ? '#ffaa22' : '#2ef28a';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(gx, gy);
      ctx.lineTo(gx + Math.cos(ang) * (r - 2), gy + Math.sin(ang) * (r - 2));
      ctx.stroke();
      // Digital readout box
      ctx.fillStyle = '#0a1018';
      ctx.fillRect(gx - 22, gy + 8, 44, 18);
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1;
      ctx.strokeRect(gx - 22, gy + 8, 44, 18);
      ctx.fillStyle = rev ? '#ffaa22' : '#2ef28a';
      ctx.font = 'bold 13px monospace';
      ctx.textAlign = 'center';
      ctx.fillText((n1 * 100).toFixed(1), gx, gy + 21);
      if (rev) {
        ctx.fillStyle = '#ffaa22';
        ctx.font = 'bold 11px monospace';
        ctx.fillText('REV', gx, gy - 12);
      }
    };

    const isRev = p.reverserPos > 0.25;
    drawGauge(66, 54, p.n1, isRev);
    drawGauge(190, 54, p.n1, isRev);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 12px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('N1 %', 128, 52);

    // Flaps & Slats Airbus Visual Bar
    ctx.strokeStyle = '#334155';
    ctx.beginPath(); ctx.moveTo(10, 108); ctx.lineTo(246, 108); ctx.stroke();

    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'left';
    ctx.fillText('SLATS', 20, 130);
    ctx.textAlign = 'right';
    ctx.fillText('FLAPS', 236, 130);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#2ef28a';
    ctx.font = 'bold 14px monospace';
    ctx.fillText(FLAP_DETENTS[p.flapsDetent].label, 128, 136);

    // Slats/Flaps extension vector bars
    ctx.strokeStyle = '#2ef28a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(105, 130); ctx.lineTo(105 - p.flapsPos * 62, 130 + p.flapsPos * 12);
    ctx.moveTo(151, 130); ctx.lineTo(151 + p.flapsPos * 62, 130 + p.flapsPos * 16);
    ctx.stroke();

    // Divider + Airbus ECAM Landing Memo Block (Bottom half)
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(10, 158); ctx.lineTo(246, 158); ctx.stroke();

    ctx.font = 'bold 12px monospace';
    ctx.textAlign = 'left';
    const memos = [
      ['LDG GEAR',  p.gearPos > 0.95 ? 'DN' : (p.gearPos < 0.05 ? 'UP' : 'UNLK'), p.gearPos > 0.95 ? '#2ef28a' : '#ffaa22'],
      ['SPLRS',     p.spoilersPos > 0.5 ? 'DEPLOYED' : (p.spoilersArmed ? 'ARMED' : 'DISARM'), p.spoilersArmed || p.spoilersPos > 0.5 ? '#2ef28a' : '#38bdf8'],
      ['AUTO BRK',  AUTOBRAKE_MODES[p.autobrake], p.autobrake > 0 ? '#38bdf8' : '#64748b'],
      ['FLAPS',     `CONF ${FLAP_DETENTS[p.flapsDetent].label}`, '#2ef28a'],
      ['WING FLEX', `${p.gLoad.toFixed(2)} G`, '#e2e8f0'],
    ];
    memos.forEach(([k, v, col], idx) => {
      const y = 178 + idx * 16;
      ctx.fillStyle = '#38bdf8';
      ctx.fillText(k, 18, y);
      ctx.fillStyle = col;
      ctx.fillText(v, 136, y);
    });
  }

  _drawSD(p) {
    const ctx = this.ctxSD;
    const W = 256, H = 256;
    ctx.fillStyle = '#05080d';
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('F/CTL · WHEEL', 128, 20);

    // 10 Spoilers Row (5 Left, 5 Right)
    ctx.font = '10px monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('SPEEDBRAKES / SPOILERS', 128, 42);
    for (let i = 0; i < 5; i++) {
      const up = p.spoilersPos > 0.15;
      const col = up ? '#2ef28a' : '#475569';
      for (const sgn of [-1, 1]) {
        const sx = 128 + sgn * (18 + i * 20);
        ctx.fillStyle = col;
        ctx.fillRect(sx - 6, up ? 52 : 62, 12, up ? 14 : 4);
      }
    }

    // 3 Landing Gear Triangles + Live Oleo Compression Bars!
    const drawLeg = (lx, ly, label, gs) => {
      const down = p.gearPos > 0.95;
      const col = down ? '#2ef28a' : (p.gearPos < 0.05 ? '#475569' : '#ff3b4e');
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(lx - 14, ly); ctx.lineTo(lx + 14, ly); ctx.lineTo(lx, ly + 18); ctx.closePath();
      if (down) ctx.fill(); else ctx.stroke();
      ctx.fillStyle = '#cbd5e1';
      ctx.font = 'bold 10px monospace';
      ctx.fillText(label, lx, ly - 6);
      // Oleo compression bar below triangle
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(lx - 16, ly + 24, 32, 7);
      ctx.fillStyle = gs.onGround ? '#38bdf8' : '#475569';
      ctx.fillRect(lx - 16, ly + 24, Math.round(gs.compression * 32), 7);
    };

    drawLeg(128, 108, 'NOSE', p.gearState.nose);
    drawLeg(64,  156, 'MLG L', p.gearState.mainL);
    drawLeg(192, 156, 'MLG R', p.gearState.mainR);

    // Rudder & Elevator live trim bars at bottom
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px monospace';
    ctx.fillText(`AIL ${(p.aileronCmd * 25).toFixed(0)}°  ELV ${(p.elevatorCmd * 25).toFixed(0)}°  RUD ${(p.rudderCmd * 26).toFixed(0)}°`, 128, 238);
  }
}
