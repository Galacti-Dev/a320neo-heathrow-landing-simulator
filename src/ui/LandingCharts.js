/**
 * Renders crisp Post-Landing Telemetry Charts onto 2D Canvases:
 *   1. Glideslope Profile Chart (Ideal 3° ILS path vs. pilot's actual altitude trace + touchdown marker)
 *   2. Top-Down Runway Touchdown Map (runway outline, centerline, 300 m aiming point, touchdown dot & rollout track)
 */

export function renderLandingCharts(gsCanvas, mapCanvas, trace, scoreRes) {
  if (gsCanvas) _drawGlideslopeChart(gsCanvas, trace, scoreRes);
  if (mapCanvas) _drawTouchdownMap(mapCanvas, trace, scoreRes);
}

function _drawGlideslopeChart(canvas, trace, res) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  // Dark instrument background
  ctx.fillStyle = '#070b12';
  ctx.fillRect(0, 0, W, H);

  const padL = 32, padR = 10, padT = 18, padB = 20;
  const pw = W - padL - padR;
  const ph = H - padT - padB;

  // Approach points (z >= -600, airborne & touchdown)
  const pts = (trace || []).filter((p) => p.z >= -800 && p.z <= 4600);
  const maxZ = Math.max(2000, ...pts.map((p) => p.z), 2600);
  const minZ = -600;
  const maxY = Math.max(160, ...pts.map((p) => p.y), (maxZ + 300) * Math.tan((3 * Math.PI) / 180) * 1.15);

  const xOf = (z) => padL + ((maxZ - z) / (maxZ - minZ)) * pw; // far left -> runway right
  const yOf = (y) => padT + ph - (Math.max(0, y) / maxY) * ph;

  // Grid lines
  ctx.strokeStyle = 'rgba(148,163,184,0.14)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 3; i++) {
    const gy = padT + (ph * i) / 3;
    ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(W - padR, gy); ctx.stroke();
    const ft = Math.round(((1 - i / 3) * maxY) * 3.28084);
    ctx.fillStyle = '#64748b';
    ctx.font = '9px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${ft}`, padL - 4, gy + 3);
  }

  // Runway surface highlight on right (z = 0..-600)
  ctx.fillStyle = 'rgba(46,242,138,0.16)';
  ctx.fillRect(xOf(0), yOf(0) - 3, xOf(minZ) - xOf(0), 5);
  // Threshold tick
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.setLineDash([2, 2]);
  ctx.beginPath(); ctx.moveTo(xOf(0), padT); ctx.lineTo(xOf(0), padT + ph); ctx.stroke();
  ctx.setLineDash([]);

  // Ideal 3° Glideslope targeting z = -300 m
  ctx.strokeStyle = 'rgba(236,37,169,0.75)';
  ctx.lineWidth = 1.6;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(xOf(maxZ), yOf((maxZ + 300) * Math.tan((3 * Math.PI) / 180)));
  ctx.lineTo(xOf(-300), yOf(0));
  ctx.stroke();
  ctx.setLineDash([]);

  // Actual pilot flight path
  if (pts.length > 1) {
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const px = xOf(p.z);
      const py = yOf(p.y);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  }

  // Touchdown marker dot
  if (res && Number.isFinite(res.distPastThresholdM)) {
    const tdZ = -res.distPastThresholdM;
    const tx = Math.max(padL, Math.min(W - padR, xOf(tdZ)));
    ctx.fillStyle = res.grade === 'F' ? '#ff3b4e' : '#2ef28a';
    ctx.beginPath(); ctx.arc(tx, yOf(0), 4.5, 0, Math.PI * 2); ctx.fill();
  }

  // Header & legend
  ctx.fillStyle = '#cbd5e1';
  ctx.font = 'bold 9.5px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('PROFIL PODEJŚCIA (ft)', 8, 12);
  ctx.fillStyle = '#ec25a9';
  ctx.textAlign = 'right';
  ctx.fillText('--- 3° ILS   — Lot', W - 8, 12);
  ctx.fillStyle = '#64748b';
  ctx.font = '8.5px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('PRÓG', xOf(0), H - 5);
}

function _drawTouchdownMap(canvas, trace, res) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  ctx.fillStyle = '#0c1810';
  ctx.fillRect(0, 0, W, H);

  const rwyLen = (res && res.runwayLenM) || 3902;
  const rwyW = (res && res.runwayWidthM) || 50;
  const padX = 18;
  const rwPxLen = W - padX * 2;
  const rwPxW = 46;
  const cy = H / 2 + 4;

  const xOfDist = (distPastThresh) => padX + Math.max(-0.08, Math.min(1.06, distPastThresh / rwyLen)) * rwPxLen;
  const yOfLat = (offsetM) => cy + (offsetM / (rwyW * 0.5)) * (rwPxW * 0.5);

  // Runway asphalt rectangle
  ctx.fillStyle = '#252a32';
  ctx.fillRect(padX, cy - rwPxW / 2, rwPxLen, rwPxW);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(padX, cy - rwPxW / 2, rwPxLen, rwPxW);

  // Centerline dashed
  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.setLineDash([6, 5]);
  ctx.beginPath(); ctx.moveTo(padX + 6, cy); ctx.lineTo(padX + rwPxLen - 6, cy); ctx.stroke();
  ctx.setLineDash([]);

  // Aiming point 300 m target bars
  const ax = xOfDist(300);
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillRect(ax - 3, cy - 13, 6, 7);
  ctx.fillRect(ax - 3, cy + 6, 6, 7);

  // Rollout ground track from trace
  const gndPts = (trace || []).filter((p) => p.z <= 40 && p.z >= -(rwyLen + 100));
  if (gndPts.length > 1) {
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    gndPts.forEach((p, idx) => {
      const px = xOfDist(-p.z);
      const py = Math.max(8, Math.min(H - 8, yOfLat(p.x)));
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  }

  // Touchdown marker dot
  if (res && Number.isFinite(res.distPastThresholdM)) {
    const lat = Number.isFinite(res.signedOffsetM) ? res.signedOffsetM : (res.centerlineOffsetM || 0);
    const tx = xOfDist(res.distPastThresholdM);
    const ty = Math.max(10, Math.min(H - 10, yOfLat(lat)));
    ctx.fillStyle = res.grade === 'F' ? '#ff3b4e' : '#2ef28a';
    ctx.beginPath(); ctx.arc(tx, ty, 5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#070b12';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  // Labels
  ctx.fillStyle = '#cbd5e1';
  ctx.font = 'bold 9.5px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`MAPA PASA ${(res && res.airportIcao) || 'EGLL'} ${(res && res.runwayLabel) || '27R'} (${rwyLen} m)`, 8, 12);
  ctx.fillStyle = '#2ef28a';
  ctx.font = '8.5px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('TDZ 300m', ax, H - 5);
}
