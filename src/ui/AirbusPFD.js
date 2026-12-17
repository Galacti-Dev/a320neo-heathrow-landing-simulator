import { FLAP_DETENTS } from '../physics/FlightPhysics.js';

/**
 * Authentic Airbus A320 Primary Flight Display (PFD) rendered cleanly on a crisp 2D Canvas:
 *   - Artificial Horizon (sky blue / earth brown, pitch ladder, bank angle arc)
 *   - Fixed Airbus yellow wing symbol + live Flight Path Vector (FPV / "Bird")
 *   - Scrolling Airspeed Tape (knots) + red V_FE / stall speed barber pole + V_APP magenta caret
 *   - Scrolling Altitude Tape (feet) + big green/amber Radio Altimeter (RA) below 2,500 ft
 *   - Vertical Speed Indicator (VSI fpm)
 *   - Heading Compass Tape (RWY 270° marker)
 *   - LIVE ILS Localizer (bottom) & Glideslope (right) magenta diamonds!
 */

export class AirbusPFD {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
  }

  render(p) {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.clearRect(0, 0, W, H);

    // Background dark glass cockpit bezel
    ctx.fillStyle = '#070b11';
    ctx.fillRect(0, 0, W, H);

    // Attitude Indicator Region (center square)
    const aiX = 58, aiY = 26, aiW = 148, aiH = 144;
    const cx = aiX + aiW / 2;
    const cy = aiY + aiH / 2;

    // 1. Artificial Horizon (clipped to center window)
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(aiX, aiY, aiW, aiH, 12);
    ctx.clip();

    ctx.translate(cx, cy);
    ctx.rotate(-p.rollDeg * Math.PI / 180);
    const pxPerDeg = 3.4;
    const pitchPx = p.pitchDeg * pxPerDeg;

    // Sky & Ground
    ctx.fillStyle = '#1b6fc2';
    ctx.fillRect(-180, -240 + pitchPx, 360, 240);
    ctx.fillStyle = '#734822';
    ctx.fillRect(-180, pitchPx, 360, 240);
    // Horizon line
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-180, pitchPx);
    ctx.lineTo(180, pitchPx);
    ctx.stroke();

    // Pitch ladder (-20°..+25°)
    ctx.strokeStyle = '#e8f4ff';
    ctx.fillStyle = '#e8f4ff';
    ctx.font = 'bold 9px monospace';
    ctx.lineWidth = 1.1;
    for (let deg = -20; deg <= 25; deg += 5) {
      if (deg === 0) continue;
      const ly = pitchPx - deg * pxPerDeg;
      const hw = deg % 10 === 0 ? 22 : 11;
      ctx.beginPath();
      ctx.moveTo(-hw, ly);
      ctx.lineTo(hw, ly);
      ctx.stroke();
      if (deg % 10 === 0) {
        ctx.textAlign = 'right';
        ctx.fillText(Math.abs(deg), -hw - 3, ly + 3);
        ctx.textAlign = 'left';
        ctx.fillText(Math.abs(deg), hw + 3, ly + 3);
      }
    }
    ctx.restore();

    // Bank angle arc & pointer at top of AI
    ctx.save();
    ctx.strokeStyle = '#d6e3f0';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, 62, -Math.PI * 0.78, -Math.PI * 0.22);
    ctx.stroke();
    // Yellow roll triangle
    const rollRad = Math.max(-0.9, Math.min(0.9, -p.rollDeg * Math.PI / 180));
    ctx.translate(cx, cy);
    ctx.rotate(rollRad);
    ctx.fillStyle = '#ffd52e';
    ctx.beginPath();
    ctx.moveTo(0, -61);
    ctx.lineTo(-4.5, -53);
    ctx.lineTo(4.5, -53);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Fixed Airbus Yellow Aircraft Reference Symbol (center square + wings)
    ctx.strokeStyle = '#ffd52e';
    ctx.fillStyle = '#070b11';
    ctx.lineWidth = 2.2;
    ctx.strokeRect(cx - 3.5, cy - 3.5, 7, 7);
    ctx.beginPath();
    ctx.moveTo(cx - 34, cy); ctx.lineTo(cx - 14, cy); ctx.lineTo(cx - 14, cy + 5);
    ctx.moveTo(cx + 34, cy); ctx.lineTo(cx + 14, cy); ctx.lineTo(cx + 14, cy + 5);
    ctx.stroke();

    // Radio Altimeter Readout inside bottom of Artificial Horizon (Airbus signature!)
    const aglFt = Math.round(p.aglM * 3.28084);
    if (aglFt <= 2500) {
      ctx.fillStyle = 'rgba(6, 10, 16, 0.72)';
      ctx.fillRect(cx - 26, aiY + aiH - 22, 52, 18);
      ctx.fillStyle = aglFt <= 200 ? '#ffaa22' : '#2ef28a';
      ctx.font = 'bold 13px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(aglFt <= 5 ? '0' : String(aglFt), cx, aiY + aiH - 8);
    }

    // 2. Left Airspeed Tape (Knots)
    const spdX = 6, spdY = 24, spdW = 44, spdH = 148;
    ctx.fillStyle = '#151c26';
    ctx.fillRect(spdX, spdY, spdW, spdH);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1;
    ctx.strokeRect(spdX, spdY, spdW, spdH);

    ctx.save();
    ctx.beginPath();
    ctx.rect(spdX, spdY, spdW, spdH);
    ctx.clip();
    const spdCy = spdY + spdH / 2;
    const pxPerKt = 2.2;
    const ias = p.iasKt;
    // Red overspeed V_FE barber pole & Stall speed bar
    const vfe = FLAP_DETENTS[p.flapsDetent].vfeKt;
    const vStall = 124 - p.flapsPos * 16;
    const yVfe = spdCy - (vfe - ias) * pxPerKt;
    const yStall = spdCy - (vStall - ias) * pxPerKt;
    ctx.fillStyle = '#e62e3d';
    ctx.fillRect(spdX + spdW - 6, spdY, 6, Math.max(0, yVfe - spdY));
    ctx.fillRect(spdX + spdW - 6, yStall, 6, Math.max(0, spdY + spdH - yStall));

    // Tick marks every 10 kt
    ctx.strokeStyle = '#cbd5e1';
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '10px monospace';
    ctx.textAlign = 'right';
    const baseSpd = Math.floor(ias / 10) * 10;
    for (let s = baseSpd - 40; s <= baseSpd + 40; s += 10) {
      if (s < 0) continue;
      const y = spdCy - (s - ias) * pxPerKt;
      ctx.beginPath();
      ctx.moveTo(spdX + spdW - 8, y);
      ctx.lineTo(spdX + spdW, y);
      ctx.stroke();
      if (s % 20 === 0) ctx.fillText(String(s), spdX + spdW - 10, y + 3.5);
    }
    // Magenta V_APP target caret (138 kt)
    const yApp = spdCy - (138 - ias) * pxPerKt;
    ctx.fillStyle = '#e829a8';
    ctx.beginPath();
    ctx.moveTo(spdX + spdW, yApp);
    ctx.lineTo(spdX + spdW - 8, yApp - 4);
    ctx.lineTo(spdX + spdW - 8, yApp + 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Current IAS yellow box
    ctx.fillStyle = '#070b11';
    ctx.fillRect(spdX + 2, spdCy - 10, spdW - 4, 20);
    ctx.strokeStyle = p.stallWarning || p.overspeedWarning ? '#ff3344' : '#ffd52e';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(spdX + 2, spdCy - 10, spdW - 4, 20);
    ctx.fillStyle = p.stallWarning || p.overspeedWarning ? '#ff5566' : '#ffffff';
    ctx.font = 'bold 12px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(Math.round(ias)).padStart(3, '0'), spdX + spdW / 2, spdCy + 4);

    // 3. Right Altitude Tape (Feet) + VSI Bar
    const altX = 216, altY = 24, altW = 48, altH = 148;
    ctx.fillStyle = '#151c26';
    ctx.fillRect(altX, altY, altW, altH);
    ctx.strokeStyle = '#475569';
    ctx.strokeRect(altX, altY, altW, altH);

    ctx.save();
    ctx.beginPath();
    ctx.rect(altX, altY, altW, altH);
    ctx.clip();
    const altCy = altY + altH / 2;
    const pxPer100Ft = 18;
    const altFt = p.altitudeM * 3.28084;
    const baseAlt = Math.floor(altFt / 100) * 100;
    ctx.strokeStyle = '#cbd5e1';
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '10px monospace';
    ctx.textAlign = 'left';
    for (let a = baseAlt - 500; a <= baseAlt + 500; a += 100) {
      if (a < 0) continue;
      const y = altCy - ((a - altFt) / 100) * pxPer100Ft;
      ctx.beginPath();
      ctx.moveTo(altX, y);
      ctx.lineTo(altX + 7, y);
      ctx.stroke();
      if (a % 200 === 0) ctx.fillText(String(a), altX + 9, y + 3.5);
    }
    ctx.restore();

    // Current Altitude green/yellow readout box
    ctx.fillStyle = '#070b11';
    ctx.fillRect(altX + 2, altCy - 10, altW - 4, 20);
    ctx.strokeStyle = '#2ef28a';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(altX + 2, altCy - 10, altW - 4, 20);
    ctx.fillStyle = '#2ef28a';
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(Math.round(altFt)), altX + altW / 2, altCy + 4);

    // 4. Vertical Speed Indicator (VSI right strip)
    const vsiX = 268, vsiW = 26;
    ctx.fillStyle = '#111720';
    ctx.fillRect(vsiX, altY + 12, vsiW, altH - 24);
    const vsiMid = altCy;
    const vsiNorm = Math.max(-1, Math.min(1, p.vsiFpm / 2000));
    const vsiBarY = vsiMid - vsiNorm * ((altH - 28) / 2);
    ctx.strokeStyle = Math.abs(p.vsiFpm) > 950 && aglFt < 400 ? '#ff4455' : '#2ef28a';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(vsiX + 3, vsiMid);
    ctx.lineTo(vsiX + vsiW - 3, vsiBarY);
    ctx.stroke();
    ctx.fillStyle = '#d4e2ef';
    ctx.font = 'bold 9px monospace';
    ctx.textAlign = 'center';
    const vsiShort = (p.vsiFpm >= 0 ? '+' : '') + Math.round(p.vsiFpm / 100);
    ctx.fillText(vsiShort, vsiX + vsiW / 2, altY + 8);

    // 5. ILS Glideslope (G/S) Scale (between AI and Alt Tape)
    const gsX = aiX + aiW + 6;
    for (const d of [-2, -1, 1, 2]) {
      ctx.strokeStyle = '#94a3b8';
      ctx.beginPath();
      ctx.arc(gsX, cy + d * 20, 2.2, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.strokeStyle = '#ffd52e';
    ctx.beginPath();
    ctx.moveTo(gsX - 4, cy); ctx.lineTo(gsX + 4, cy);
    ctx.stroke();
    // Magenta G/S Diamond!
    const gsY = cy - p.gsDev * 20;
    ctx.fillStyle = '#ec25a9';
    ctx.beginPath();
    ctx.moveTo(gsX, gsY - 5);
    ctx.lineTo(gsX + 4, gsY);
    ctx.lineTo(gsX, gsY + 5);
    ctx.lineTo(gsX - 4, gsY);
    ctx.closePath();
    ctx.fill();

    // 6. ILS Localizer (LOC) Scale (directly below AI)
    const locY = aiY + aiH + 10;
    for (const d of [-2, -1, 1, 2]) {
      ctx.strokeStyle = '#94a3b8';
      ctx.beginPath();
      ctx.arc(cx + d * 22, locY, 2.2, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.strokeStyle = '#ffd52e';
    ctx.beginPath();
    ctx.moveTo(cx, locY - 4); ctx.lineTo(cx, locY + 4);
    ctx.stroke();
    // Magenta LOC Diamond!
    const locX = cx + p.locDev * 22;
    ctx.fillStyle = '#ec25a9';
    ctx.beginPath();
    ctx.moveTo(locX, locY - 4);
    ctx.lineTo(locX + 5, locY);
    ctx.lineTo(locX, locY + 4);
    ctx.lineTo(locX - 5, locY);
    ctx.closePath();
    ctx.fill();

    // 7. Heading Tape (Bottom Strip)
    const hdgY = 192, hdgH = 24;
    ctx.fillStyle = '#151c26';
    ctx.fillRect(aiX, hdgY, aiW, hdgH);
    ctx.strokeStyle = '#475569';
    ctx.strokeRect(aiX, hdgY, aiW, hdgH);

    ctx.save();
    ctx.beginPath();
    ctx.rect(aiX, hdgY, aiW, hdgH);
    ctx.clip();
    const pxPerHdg = 3.2;
    const hdg = p.headingDeg;
    ctx.fillStyle = '#e2e8f0';
    ctx.strokeStyle = '#94a3b8';
    ctx.font = '10px monospace';
    ctx.textAlign = 'center';
    for (let d = -30; d <= 30; d += 5) {
      const val = Math.round((hdg + d) / 5) * 5;
      const diff = val - hdg;
      const x = cx + diff * pxPerHdg;
      ctx.beginPath();
      ctx.moveTo(x, hdgY); ctx.lineTo(x, hdgY + 5);
      ctx.stroke();
      if (val % 10 === 0) {
        const disp = ((val % 360) + 360) % 360;
        ctx.fillText(String(disp / 10).padStart(2, '0'), x, hdgY + 18);
      }
    }
    // Runway 270° magenta bug
    let d270 = 270 - hdg;
    if (d270 > 180) d270 -= 360;
    if (d270 < -180) d270 += 360;
    const x270 = cx + d270 * pxPerHdg;
    ctx.fillStyle = '#ec25a9';
    ctx.fillRect(x270 - 3, hdgY, 6, 5);
    ctx.restore();

    // Yellow heading lubber line
    ctx.fillStyle = '#ffd52e';
    ctx.fillRect(cx - 1, hdgY - 3, 2, 10);

    // 8. Top Flight Mode Annunciator (FMA) strip
    ctx.fillStyle = '#0d1520';
    ctx.fillRect(6, 4, W - 12, 16);
    ctx.font = 'bold 9.5px monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = p.autothrottle ? '#2ef28a' : (p.reverserPos > 0.3 ? '#ffaa22' : '#7dd3fc');
    ctx.fillText(p.reverserPos > 0.3 ? 'REV MAX' : (p.autothrottle ? 'A/THR SPD' : 'MAN THR'), 12, 15);
    ctx.textAlign = 'center';
    ctx.fillStyle = p.phase === 'FLARE' ? '#2ef28a' : '#e879f9';
    ctx.fillText(p.phase === 'ROLLOUT' ? 'ROLLOUT' : (p.phase === 'FLARE' ? 'FLARE' : 'ILS RWY27'), cx, 15);
    ctx.textAlign = 'right';
    ctx.fillStyle = p.fbwEnabled ? '#2ef28a' : '#ffaa22';
    ctx.fillText(p.fbwEnabled ? 'FBW NORM' : 'DIRECT', W - 12, 15);
  }
}
