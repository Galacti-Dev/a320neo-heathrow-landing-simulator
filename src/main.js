import * as THREE from 'three';
import { AIRPORTS, SCENARIOS } from './physics/Scenarios.js';
import { FlightPhysics, FLAP_DETENTS, AUTOBRAKE_MODES } from './physics/FlightPhysics.js';
import { A320ModelController } from './aircraft/A320ModelController.js';
import { AirportWorld } from './world/AirportWorld.js';
import { CameraController, CAMERA_MODES } from './camera/CameraController.js';
import { AirbusPFD } from './ui/AirbusPFD.js';
import { CockpitDisplays } from './ui/CockpitDisplays.js';
import { TouchControls } from './ui/TouchControls.js';
import { SoundEngine } from './audio/SoundEngine.js';
import {
  GraphicsManager,
  GRAPHICS_PRESETS,
  SHADOW_CONFIGS,
} from './graphics/GraphicsManager.js';
import { ReplayManager } from './replay/ReplayManager.js';
import { LogbookManager, BADGE_DEFS } from './gameplay/LogbookManager.js';
import { renderLandingCharts } from './ui/LandingCharts.js';

/**
 * Airbus A320neo Wizz Air (HA-LJA) — Full 3D Browser Landing Simulator
 */

const canvas = document.getElementById('sim-canvas');

const initialMobileDetected = window.matchMedia('(pointer: coarse)').matches
  || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

const graphics = new GraphicsManager(initialMobileDetected);

function createResilientRenderer(canvasEl, preferLowOverhead) {
  const attempts = preferLowOverhead
    ? [
        { canvas: canvasEl, antialias: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false },
        { canvas: canvasEl, antialias: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: false },
      ]
    : [
        { canvas: canvasEl, antialias: true, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: false },
        { canvas: canvasEl, antialias: true, powerPreference: 'default', failIfMajorPerformanceCaveat: false },
        { canvas: canvasEl, antialias: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: false },
      ];
  let lastErr = null;
  for (const opts of attempts) {
    try {
      return new THREE.WebGLRenderer(opts);
    } catch (e) {
      lastErr = e;
    }
  }
  // Try explicit WebGL1/WebGL2 fallback context if Three.js default constructor threw
  const gl = canvasEl.getContext('webgl2', { antialias: false, failIfMajorPerformanceCaveat: false })
          || canvasEl.getContext('webgl', { antialias: false, failIfMajorPerformanceCaveat: false });
  if (gl) {
    return new THREE.WebGLRenderer({ canvas: canvasEl, context: gl, antialias: false });
  }
  const statusEl = document.getElementById('loading-status');
  if (statusEl) {
    statusEl.textContent = 'Twoja przeglądarka nie udostępnia kontekstu WebGL (włącz akcelerację sprzętową w ustawieniach przeglądarki).';
  }
  throw lastErr || new Error('WebGL unavailable');
}

const renderer = createResilientRenderer(canvas, initialMobileDetected && graphics.settings.preset === 'low');
renderer.setPixelRatio(graphics.getEffectivePixelRatio());
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
// Exterior near=1.2 dramatically improves mobile depth-buffer precision & eliminates runway Z-fighting!
const camera = new THREE.PerspectiveCamera(
  52,
  window.innerWidth / window.innerHeight,
  1.2,
  graphics.settings.drawDistance
);

// Core Subsystems
const physics = new FlightPhysics();
const world = new AirportWorld(scene, renderer);
const aircraft = new A320ModelController(scene);
const camCtrl = new CameraController(camera, canvas);
const pfdCanvas = document.getElementById('pfd-canvas');
const pfd = new AirbusPFD(pfdCanvas);
const cockpitDisplays = new CockpitDisplays(pfdCanvas);
const sound = new SoundEngine();
const replay = new ReplayManager();
const logbook = new LogbookManager();

// Hook touchdown event for volumetric tire smoke, chirp sound & replay marker!
physics.onTouchdownEvent = (_leg, worldPos, impactFpm) => {
  world.spawnTireSmoke(worldPos, impactFpm);
  sound.playTouchdownSound(impactFpm);
  replay.recordTouchdownEvent(physics.simTime, worldPos, impactFpm);
};

// Simulator UI State
const scenarioKeys = Object.keys(SCENARIOS);
let currentScenarioId = 'final_3nm';
let isPaused = false;
let inPreFlight = true;
let rotateDismissed = false;
let isMobileMode = initialMobileDetected;
let scoreShown = false;
let replayOpenedFromScorecard = false;
let savedCamModeBeforeReplay = 0;
let mediaRecorder = null;
let recordedChunks = [];
const keysDown = new Set();

// DOM references
const elScenario   = document.getElementById('scenario-select');
const elWeather    = document.getElementById('weather-select');
const elCamera     = document.getElementById('camera-select');
const elThrottle   = document.getElementById('throttle-slider');
const elAlert      = document.getElementById('alert-banner');
const elScoreMod   = document.getElementById('score-modal');
const elHelpMod    = document.getElementById('help-modal');
const elGfxMod     = document.getElementById('graphics-modal');
const elFailMod    = document.getElementById('failures-modal');
const elLogbookMod = document.getElementById('logbook-modal');
const elFpsBadge   = document.getElementById('fps-badge');
const elBtnGfx     = document.getElementById('btn-graphics');
const elBtnReplay  = document.getElementById('btn-replay');
const elBtnAp      = document.getElementById('btn-ap');
const elBtnGa      = document.getElementById('btn-ga');
const elBtnFail    = document.getElementById('btn-failures');
const elBtnLogbook = document.getElementById('btn-logbook');
const elReplayBar  = document.getElementById('replay-bar');
const elReplayTime = document.getElementById('replay-time');
const elReplayScrub= document.getElementById('replay-scrubber');
const elReplayTdMk = document.getElementById('replay-td-marker');
const elReplayHud  = document.getElementById('replay-hud-overlay');
const elRpPlay     = document.getElementById('rp-play');
const elRpTd       = document.getElementById('rp-td');
const elRpDirector = document.getElementById('rp-director');
const elRpHudTog   = document.getElementById('rp-hud-tog');
const elRpRecord   = document.getElementById('rp-record');
const elRpLoop     = document.getElementById('rp-loop');
const elRpCams     = document.getElementById('rp-cams');
const elPreflight  = document.getElementById('preflight-overlay');
const elPfScenario = document.getElementById('pf-scenario');
const elPfWeather  = document.getElementById('pf-weather');
const elPfGraphics = document.getElementById('pf-graphics');
const elPfDesktop  = document.getElementById('pf-mode-desktop');
const elPfMobile   = document.getElementById('pf-mode-mobile');
const elModeToggle = document.getElementById('btn-mode-toggle');

// Multi-Touch Flight Controls (Mobile Landscape Mode)
const touchCtrl = new TouchControls(physics, {
  onSyncUI: () => syncUIButtons(),
  onCycleCamera: () => camCtrl.cycleMode(),
  onUnlockAudio: () => sound.unlock(),
});

function updateOrientationGuard() {
  const isPortrait = window.innerHeight > window.innerWidth;
  const needRotate = isMobileMode && !inPreFlight && isPortrait && !rotateDismissed;
  document.body.classList.toggle('require-landscape', needRotate);
}

function applyControlMode(mobile) {
  isMobileMode = Boolean(mobile);
  document.body.classList.toggle('mobile-mode', isMobileMode);
  touchCtrl.setEnabled(isMobileMode && !inPreFlight);
  if (elPfDesktop) elPfDesktop.classList.toggle('active', !isMobileMode);
  if (elPfMobile)  elPfMobile.classList.toggle('active', isMobileMode);
  if (elModeToggle) {
    elModeToggle.textContent = isMobileMode ? '📱 MOB' : '🖥 PC';
    elModeToggle.classList.toggle('active', isMobileMode);
  }
  updateOrientationGuard();
}

// Populate dropdowns (top bar + pre-flight card)
for (const key of scenarioKeys) {
  const opt = document.createElement('option');
  opt.value = key;
  opt.textContent = SCENARIOS[key].name;
  elScenario.appendChild(opt);
  if (elPfScenario) elPfScenario.appendChild(opt.cloneNode(true));
}
CAMERA_MODES.forEach((m, idx) => {
  const opt = document.createElement('option');
  opt.value = String(idx);
  opt.textContent = `${idx + 1}. ${m.label}`;
  elCamera.appendChild(opt);
});

// Pre-flight Mode Switcher & Start Flight Bindings
elPfDesktop?.addEventListener('click', () => applyControlMode(false));
elPfMobile?.addEventListener('click', () => applyControlMode(true));
elPfScenario?.addEventListener('change', (e) => {
  const sc = SCENARIOS[e.target.value];
  if (sc && elPfWeather) elPfWeather.value = sc.weather;
  loadScenario(e.target.value, true);
});
elPfWeather?.addEventListener('change', (e) => {
  elWeather.value = e.target.value;
  world.applyWeather(e.target.value);
});
elPfGraphics?.addEventListener('change', (e) => {
  graphics.applyPreset(e.target.value);
});
elModeToggle?.addEventListener('click', () => {
  rotateDismissed = false;
  applyControlMode(!isMobileMode);
});
document.getElementById('btn-dismiss-rotate')?.addEventListener('click', () => {
  rotateDismissed = true;
  updateOrientationGuard();
});
document.getElementById('btn-start-flight')?.addEventListener('click', async () => {
  sound.unlock();
  inPreFlight = false;
  rotateDismissed = false;
  elPreflight?.classList.add('hidden');
  applyControlMode(isMobileMode);
  if (elPfScenario) {
    loadScenario(elPfScenario.value, false);
  }
  if (elPfWeather) {
    elWeather.value = elPfWeather.value;
    world.applyWeather(elPfWeather.value);
  }
  if (isMobileMode) {
    // Best-effort landscape lock on supported mobile browsers (safe no-op on desktop/iOS Safari)
    try {
      if (document.documentElement.requestFullscreen && window.innerWidth < 1024) {
        await document.documentElement.requestFullscreen().catch(() => {});
      }
      if (screen.orientation && screen.orientation.lock) {
        await screen.orientation.lock('landscape').catch(() => {});
      }
    } catch (_) {}
  }
  isPaused = false;
  document.getElementById('btn-pause').textContent = '⏸ Pauza';
});
applyControlMode(isMobileMode);

// --- Graphics Settings Engine & Modal Synchronization ---
const elGfxCustomBadge = document.getElementById('gfx-custom-badge');
const elGfxPresetDesc  = document.getElementById('gfx-preset-desc');
const elGfxFpsLimit    = document.getElementById('gfx-fps-limit');
const elGfxFpsVal      = document.getElementById('gfx-fps-val');
const elGfxResScale    = document.getElementById('gfx-res-scale');
const elGfxResVal      = document.getElementById('gfx-res-val');
const elGfxShadows     = document.getElementById('gfx-shadows');
const elGfxClouds      = document.getElementById('gfx-clouds');
const elGfxScenery     = document.getElementById('gfx-scenery');
const elGfxAniso       = document.getElementById('gfx-aniso');
const elGfxDrawDist    = document.getElementById('gfx-draw-dist');
const elGfxDrawVal     = document.getElementById('gfx-draw-val');
const elGfxIbl         = document.getElementById('gfx-ibl');
const elGfxBlur        = document.getElementById('gfx-blur');
const elGfxShowFps     = document.getElementById('gfx-show-fps');

function syncGraphicsUI(s) {
  const presetObj = GRAPHICS_PRESETS[s.preset];
  document.querySelectorAll('#gfx-presets .gfx-preset-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.preset === s.preset);
  });
  if (elGfxCustomBadge) elGfxCustomBadge.classList.toggle('hidden', s.preset !== 'custom');
  if (elGfxPresetDesc) {
    elGfxPresetDesc.textContent = presetObj
      ? presetObj.desc
      : 'Konfiguracja niestandardowa — dostosowane parametry jakości i wydajności.';
  }
  if (elBtnGfx) {
    elBtnGfx.textContent = presetObj ? `⚙ ${presetObj.label}` : '⚙ Własne';
  }
  if (elPfGraphics && presetObj) {
    elPfGraphics.value = s.preset;
  }
  if (elGfxFpsLimit) elGfxFpsLimit.value = String(s.fpsLimit);
  if (elGfxFpsVal) elGfxFpsVal.textContent = s.fpsLimit > 0 ? `${s.fpsLimit} FPS` : 'Auto';
  if (elGfxResScale) elGfxResScale.value = String(Math.round(s.resolutionScale * 100));
  if (elGfxResVal) elGfxResVal.textContent = `${Math.round(s.resolutionScale * 100)}%`;
  if (elGfxShadows) elGfxShadows.value = s.shadows;
  if (elGfxClouds) elGfxClouds.value = s.clouds;
  if (elGfxScenery) elGfxScenery.value = s.scenery;
  if (elGfxAniso) elGfxAniso.value = String(s.anisotropy);
  if (elGfxDrawDist) elGfxDrawDist.value = String(s.drawDistance);
  if (elGfxDrawVal) elGfxDrawVal.textContent = `${Math.round(s.drawDistance / 1000)} km`;
  if (elGfxIbl) elGfxIbl.checked = Boolean(s.ibl);
  if (elGfxBlur) elGfxBlur.checked = Boolean(s.hudBlur);
  if (elGfxShowFps) elGfxShowFps.checked = Boolean(s.showFps);
}

function applyGraphicsToEngine(s) {
  renderer.setPixelRatio(graphics.getEffectivePixelRatio());
  renderer.setSize(window.innerWidth, window.innerHeight);

  camera.far = s.drawDistance;
  camera.updateProjectionMatrix();

  world.applyGraphicsSettings(s, SHADOW_CONFIGS[s.shadows] || SHADOW_CONFIGS.medium);
  document.body.classList.toggle('perf-no-blur', !s.hudBlur);
  if (elFpsBadge) elFpsBadge.classList.toggle('hidden', !s.showFps);

  syncGraphicsUI(s);
}

graphics.onChange(applyGraphicsToEngine);
applyGraphicsToEngine(graphics.settings);

// Graphics Modal & Control Listeners
elBtnGfx?.addEventListener('click', () => elGfxMod?.classList.toggle('hidden'));
document.getElementById('btn-close-graphics')?.addEventListener('click', () => elGfxMod?.classList.add('hidden'));
document.getElementById('btn-gfx-done')?.addEventListener('click', () => elGfxMod?.classList.add('hidden'));
document.getElementById('btn-gfx-recommended')?.addEventListener('click', () => {
  graphics.resetToRecommended(isMobileMode);
});
document.querySelectorAll('#gfx-presets .gfx-preset-btn').forEach((btn) => {
  btn.addEventListener('click', () => graphics.applyPreset(btn.dataset.preset));
});
elGfxFpsLimit?.addEventListener('change', (e) => graphics.updateSetting('fpsLimit', Number(e.target.value)));
elGfxResScale?.addEventListener('input', (e) => graphics.updateSetting('resolutionScale', Number(e.target.value) / 100));
elGfxShadows?.addEventListener('change', (e) => graphics.updateSetting('shadows', e.target.value));
elGfxClouds?.addEventListener('change', (e) => graphics.updateSetting('clouds', e.target.value));
elGfxScenery?.addEventListener('change', (e) => graphics.updateSetting('scenery', e.target.value));
elGfxAniso?.addEventListener('change', (e) => graphics.updateSetting('anisotropy', Number(e.target.value)));
elGfxDrawDist?.addEventListener('input', (e) => graphics.updateSetting('drawDistance', Number(e.target.value)));
elGfxIbl?.addEventListener('change', (e) => graphics.updateSetting('ibl', e.target.checked));
elGfxBlur?.addEventListener('change', (e) => graphics.updateSetting('hudBlur', e.target.checked));
elGfxShowFps?.addEventListener('change', (e) => graphics.updateSetting('showFps', e.target.checked));

// Populate Replay Multi-Camera Switcher Pills (all 8 cameras!)
if (elRpCams) {
  CAMERA_MODES.forEach((m, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rp-cam-btn' + (idx === 0 ? ' active' : '');
    btn.dataset.cam = String(idx);
    btn.textContent = `${idx + 1}. ${m.short || m.label}`;
    btn.addEventListener('click', () => camCtrl.setMode(idx));
    elRpCams.appendChild(btn);
  });
}

function syncReplayCameraPills(idx) {
  if (!elRpCams) return;
  elRpCams.querySelectorAll('.rp-cam-btn').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.cam) === idx);
  });
}

function formatMMSS(sec) {
  const s = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function syncReplayBarUI() {
  if (!replay.active) return;
  const relCur = Math.max(0, replay.playTime - replay.startTime);
  const dur = Math.max(0.01, replay.duration);
  if (elReplayTime) elReplayTime.textContent = `${formatMMSS(relCur)} / ${formatMMSS(dur)}`;
  if (elReplayScrub && !elReplayScrub.matches(':active')) {
    elReplayScrub.value = String(Math.round((relCur / dur) * 1000));
  }
  if (elRpPlay) {
    elRpPlay.textContent = replay.playing ? '⏸ Pauza' : '▶ Odtwórz';
    elRpPlay.classList.toggle('active', replay.playing);
  }
  if (elRpLoop) {
    elRpLoop.classList.toggle('active', replay.loop);
  }
  if (elRpDirector) {
    elRpDirector.classList.toggle('active', replay.autoDirector);
  }
  if (elRpHudTog) {
    elRpHudTog.classList.toggle('active', replay.showMiniHud);
  }
  if (elReplayHud) {
    elReplayHud.classList.toggle('hidden', !replay.active || !replay.showMiniHud);
    if (replay.active && replay.showMiniHud) {
      const s = replay.state;
      const elAgl = document.getElementById('rh-agl');
      const elGs = document.getElementById('rh-gs');
      const elVsi = document.getElementById('rh-vsi');
      const elFlap = document.getElementById('rh-flap');
      const elTdWrap = document.getElementById('rh-td-wrap');
      const elTd = document.getElementById('rh-td');
      if (elAgl) elAgl.textContent = `${Math.round(s.aglM * 3.28084)} ft`;
      if (elGs) elGs.textContent = `${Math.round(s.groundSpeedKt)} kt`;
      if (elVsi) elVsi.textContent = `${s.vsiFpm >= 0 ? '+' : ''}${Math.round(s.vsiFpm)} fpm`;
      if (elFlap) elFlap.textContent = FLAP_DETENTS[s.flapsDetent]?.label || '3';
      const showTd = replay.peakTouchdownFpm !== null && replay.touchdownTime !== null && replay.playTime >= replay.touchdownTime - 0.1;
      if (elTdWrap) elTdWrap.classList.toggle('hidden', !showTd);
      if (elTd && showTd) elTd.textContent = `-${replay.peakTouchdownFpm} fpm`;
    }
  }
  document.querySelectorAll('#rp-speeds button').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.speed) === replay.speed);
  });
}

function stopWebmRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }
  if (elRpRecord) {
    elRpRecord.classList.remove('recording');
    elRpRecord.textContent = '⏺ WebM';
  }
}

function toggleWebmRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    stopWebmRecording();
    return;
  }
  if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
    elAlert.textContent = 'Ta przeglądarka nie obsługuje nagrywania klipu WebM.';
    elAlert.className = 'warn';
    setTimeout(() => { elAlert.className = 'hidden'; }, 2600);
    return;
  }
  try {
    const stream = canvas.captureStream(30);
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : 'video/webm';
    recordedChunks = [];
    mediaRecorder = new MediaRecorder(stream, { mimeType: mime });
    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) recordedChunks.push(e.data);
    };
    mediaRecorder.onstop = () => {
      if (recordedChunks.length === 0) return;
      const blob = new Blob(recordedChunks, { type: 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `a320neo-${physics.airportIcao.toLowerCase()}-replay.webm`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    };
    mediaRecorder.start();
    if (elRpRecord) {
      elRpRecord.classList.add('recording');
      elRpRecord.textContent = '⏹ STOP';
    }
  } catch (_) {
    stopWebmRecording();
  }
}

function enterReplay({ fromScorecard = false, preferTouchdownLead = false, initialCamera = null } = {}) {
  if (!replay.hasRecording) {
    elAlert.textContent = 'Brak nagrania — polataj chwilę, aby obejrzeć powtórkę!';
    elAlert.className = 'warn';
    setTimeout(() => { if (!replay.active) elAlert.className = 'hidden'; }, 2400);
    return;
  }
  sound.unlock();
  replayOpenedFromScorecard = fromScorecard;
  savedCamModeBeforeReplay = camCtrl.mode;
  camCtrl.setFlybyAnchor(replay.touchdownPos);

  replay.start(preferTouchdownLead);
  elScoreMod.classList.add('hidden');
  elReplayBar?.classList.remove('hidden');
  document.body.classList.add('replay-mode');
  touchCtrl.setEnabled(false);
  elBtnReplay?.classList.add('active');

  const hasTd = replay.touchdownTime !== null && replay.duration > 0.1;
  if (elReplayTdMk) {
    elReplayTdMk.classList.toggle('hidden', !hasTd);
    if (hasTd) {
      const pct = THREE.MathUtils.clamp(((replay.touchdownTime - replay.startTime) / replay.duration) * 100, 2, 98);
      elReplayTdMk.style.left = `${pct}%`;
    }
  }
  if (elRpTd) elRpTd.classList.toggle('hidden', !hasTd);

  if (initialCamera !== null) {
    camCtrl.setMode(initialCamera);
  }
  syncReplayCameraPills(camCtrl.mode);
  camCtrl.snap(replay.state);
  syncReplayBarUI();
}

function exitReplay({ reopenScorecard = true } = {}) {
  if (!replay.active) return;
  stopWebmRecording();
  replay.stop();
  elReplayBar?.classList.add('hidden');
  elReplayHud?.classList.add('hidden');
  document.body.classList.remove('replay-mode');
  elBtnReplay?.classList.remove('active');
  touchCtrl.setEnabled(isMobileMode && !inPreFlight);

  camCtrl.setMode(savedCamModeBeforeReplay);
  aircraft.update(physics, 0, world.nightFactor);
  world.update(0, physics.position);
  camCtrl.snap(physics);

  if (reopenScorecard && replayOpenedFromScorecard && scoreShown) {
    elScoreMod.classList.remove('hidden');
  } else if (!scoreShown) {
    isPaused = true;
    document.getElementById('btn-pause').textContent = '▶ Wznów';
  }
}

// Replay Bar Event Bindings
elBtnReplay?.addEventListener('click', () => {
  if (replay.active) exitReplay({ reopenScorecard: false });
  else enterReplay({ fromScorecard: false, preferTouchdownLead: false });
});
document.getElementById('rp-start')?.addEventListener('click', () => {
  replay.seek(replay.startTime);
  syncReplayBarUI();
});
document.getElementById('rp-back')?.addEventListener('click', () => {
  replay.seek(replay.playTime - 5);
  syncReplayBarUI();
});
document.getElementById('rp-fwd')?.addEventListener('click', () => {
  replay.seek(replay.playTime + 5);
  syncReplayBarUI();
});
elRpPlay?.addEventListener('click', () => {
  if (!replay.playing && replay.playTime >= replay.endTime - 0.05) {
    replay.seek(replay.startTime);
  }
  replay.playing = !replay.playing;
  syncReplayBarUI();
});
elRpTd?.addEventListener('click', () => {
  replay.jumpToTouchdown(6);
  replay.playing = true;
  syncReplayBarUI();
});
elRpDirector?.addEventListener('click', () => {
  replay.autoDirector = !replay.autoDirector;
  syncReplayBarUI();
});
elRpHudTog?.addEventListener('click', () => {
  replay.showMiniHud = !replay.showMiniHud;
  syncReplayBarUI();
});
elRpRecord?.addEventListener('click', toggleWebmRecording);
elRpLoop?.addEventListener('click', () => {
  replay.loop = !replay.loop;
  syncReplayBarUI();
});
document.getElementById('rp-exit')?.addEventListener('click', () => exitReplay({ reopenScorecard: true }));
document.querySelectorAll('#rp-speeds button').forEach((btn) => {
  btn.addEventListener('click', () => {
    replay.speed = Number(btn.dataset.speed);
    syncReplayBarUI();
  });
});
elReplayScrub?.addEventListener('input', (e) => {
  replay.seekNormalized(Number(e.target.value) / 1000);
  syncReplayBarUI();
});

// --- Failures & Runway Surface Modal Logic ---
const elFailSurface = document.getElementById('fail-surface');
const elFailEng1    = document.getElementById('fail-eng1');
const elFailNoRev   = document.getElementById('fail-norev');
const elFailFlaps   = document.getElementById('fail-flaps');
const elFailShear   = document.getElementById('fail-shear');

function syncFailuresUI() {
  if (elFailSurface) elFailSurface.value = physics.surfaceCondition;
  if (elFailEng1) elFailEng1.checked = physics.eng1Fail;
  if (elFailNoRev) elFailNoRev.checked = physics.noReversers;
  if (elFailFlaps) elFailFlaps.checked = physics.flapsLocked;
  if (elFailShear) elFailShear.checked = physics.windshear;
  const anyActive = physics.eng1Fail || physics.noReversers || physics.flapsLocked || physics.windshear || physics.surfaceCondition !== 'dry';
  elBtnFail?.classList.toggle('active', anyActive);
}

elBtnFail?.addEventListener('click', () => {
  syncFailuresUI();
  elFailMod?.classList.toggle('hidden');
});
document.getElementById('btn-close-failures')?.addEventListener('click', () => elFailMod?.classList.add('hidden'));
document.getElementById('btn-fail-done')?.addEventListener('click', () => elFailMod?.classList.add('hidden'));
elFailSurface?.addEventListener('change', (e) => {
  physics.surfaceCondition = e.target.value;
  world.setSurfaceCondition(e.target.value);
  syncFailuresUI();
});
elFailEng1?.addEventListener('change', (e) => { physics.eng1Fail = e.target.checked; syncFailuresUI(); });
elFailNoRev?.addEventListener('change', (e) => { physics.noReversers = e.target.checked; syncFailuresUI(); });
elFailFlaps?.addEventListener('change', (e) => { physics.flapsLocked = e.target.checked; syncFailuresUI(); });
elFailShear?.addEventListener('change', (e) => { physics.windshear = e.target.checked; syncFailuresUI(); });
document.getElementById('btn-fail-clear')?.addEventListener('click', () => {
  physics.surfaceCondition = 'dry';
  physics.eng1Fail = false;
  physics.noReversers = false;
  physics.flapsLocked = false;
  physics.windshear = false;
  world.setSurfaceCondition('dry');
  syncFailuresUI();
});

// --- Pilot Logbook Modal Logic ---
function renderLogbookModal() {
  const d = logbook.data;
  const elSum = document.getElementById('logbook-summary');
  if (elSum) {
    elSum.innerHTML = `
      <div class="lb-stat"><span>Lądowania</span><b>${d.successfulLandings} / ${d.totalLandings}</b></div>
      <div class="lb-stat"><span>Najlepsza ocena</span><b>${d.bestScore} pkt</b></div>
      <div class="lb-stat"><span>Najmiększe TD</span><b>${d.bestFpm !== null ? `-${d.bestFpm} fpm` : '—'}</b></div>
      <div class="lb-stat"><span>Go-Around</span><b>${d.goArounds}</b></div>
    `;
  }
  const elBadges = document.getElementById('logbook-badges');
  if (elBadges) {
    elBadges.innerHTML = BADGE_DEFS.map((b) => {
      const ok = Boolean(d.badges[b.id]);
      return `<div class="lb-badge-item ${ok ? 'unlocked' : ''}">
        <span class="ico">${b.icon}</span>
        <div><div class="t">${b.title}</div><div class="d">${b.desc}</div></div>
      </div>`;
    }).join('');
  }
  const elTable = document.getElementById('logbook-table');
  if (elTable) {
    const header = `<div class="lb-row head"><div>Scenariusz</div><div class="mono">Ocena</div><div class="mono">Min FPM</div><div class="mono">Próby</div></div>`;
    const rows = scenarioKeys.map((sid) => {
      const sc = SCENARIOS[sid];
      const rec = d.scenarios[sid];
      const gradeTxt = rec ? `${rec.bestGrade} (${rec.bestScore})` : '—';
      const fpmTxt = rec && rec.bestFpm !== null ? `-${rec.bestFpm}` : '—';
      const attTxt = rec ? String(rec.attempts) : '0';
      return `<div class="lb-row"><div>${sc.shortName}</div><div class="mono">${gradeTxt}</div><div class="mono">${fpmTxt}</div><div class="mono">${attTxt}</div></div>`;
    }).join('');
    elTable.innerHTML = header + rows;
  }
}
elBtnLogbook?.addEventListener('click', () => {
  renderLogbookModal();
  elLogbookMod?.classList.toggle('hidden');
});
document.getElementById('btn-close-logbook')?.addEventListener('click', () => elLogbookMod?.classList.add('hidden'));
document.getElementById('btn-logbook-done')?.addEventListener('click', () => elLogbookMod?.classList.add('hidden'));
document.getElementById('btn-logbook-reset')?.addEventListener('click', () => {
  logbook.clear();
  renderLogbookModal();
});

// --- Autopilot (ILS Autoland) & Go-Around (TO/GA) Buttons ---
elBtnAp?.addEventListener('click', () => {
  sound.unlock();
  physics.autopilot = !physics.autopilot;
  if (physics.autopilot) {
    physics.autothrottle = true;
    physics.targetSpeedKt = Math.max(138, Math.round(physics.iasKt));
  }
  syncUIButtons();
});
elBtnGa?.addEventListener('click', () => {
  sound.unlock();
  physics.triggerGoAround();
  logbook.recordGoAround();
  syncUIButtons();
  elAlert.textContent = '🔄 GO-AROUND! TOGA USTAWIONE — WZNOSZENIE +10° I SCHOWAJ PODWOZIE [G]!';
  elAlert.className = 'warn';
});

camCtrl.onModeChange = (idx) => {
  elCamera.value = String(idx);
  syncReplayCameraPills(idx);
  const isCockpit = (idx === 2);
  const pfdPanel = document.getElementById('pfd-panel');
  const ecamPanel = document.getElementById('ecam-panel');
  if (pfdPanel) pfdPanel.classList.toggle('hidden', isCockpit);
  if (ecamPanel) ecamPanel.classList.toggle('compact-cockpit', isCockpit);
  if (isCockpit) {
    lastPfdRenderMs = 0;
    cockpitDisplays.lastUpdateMs = 0;
  }
};

function loadScenario(id, keepPaused = false) {
  if (replay.active) exitReplay({ reopenScorecard: false });
  currentScenarioId = id;
  elScenario.value = id;
  if (elPfScenario) elPfScenario.value = id;
  const sc = SCENARIOS[id];
  const ap = AIRPORTS[sc.airport || 'egll'] || AIRPORTS.egll;
  elWeather.value = sc.weather;
  if (elPfWeather) elPfWeather.value = sc.weather;
  world.applyWeather(sc.weather);
  world.setAirport(ap, sc.rwySurface || 'dry');
  physics.reset(sc, ap);
  replay.reset();
  replay.record(physics, 0.1);
  camCtrl.setFlybyAnchor(null);
  touchCtrl.resetInputs();
  camCtrl.snap(physics);
  sound.resetCallouts(physics.aglM * 3.28084);
  scoreShown = false;
  elScoreMod.classList.add('hidden');
  isPaused = Boolean(keepPaused);
  document.getElementById('btn-pause').textContent = isPaused ? '▶ Wznów' : '⏸ Pauza';

  // Update active airport / runway / ILS labels in HUD
  const ribKey = document.querySelector('#nav-ribbon .ribbon-item .k');
  if (ribKey) ribKey.textContent = `${ap.icao} ${ap.runwayLabel}`;
  const pfdHdr = document.querySelector('#pfd-panel .panel-header span');
  if (pfdHdr) pfdHdr.textContent = `AIRBUS PFD · ${ap.icao} ILS ${ap.runwayLabel} (${ap.ilsFreq})`;

  syncFailuresUI();
  syncUIButtons();
}

function syncUIButtons() {
  document.getElementById('btn-fbw').textContent = `FBW: ${physics.fbwEnabled ? 'ON' : 'OFF'}`;
  document.getElementById('btn-fbw').classList.toggle('active', physics.fbwEnabled);
  document.getElementById('btn-athr').textContent = `A/THR: ${physics.autothrottle ? 'ON' : 'OFF'}`;
  document.getElementById('btn-athr').classList.toggle('active', physics.autothrottle);
  if (elBtnAp) {
    elBtnAp.textContent = `AP: ${physics.autopilot ? 'ON' : 'OFF'}`;
    elBtnAp.classList.toggle('active', physics.autopilot);
  }

  document.querySelectorAll('#flap-pills button').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.flap) === physics.flapsDetent);
  });

  document.getElementById('btn-sp-arm').classList.toggle('active', physics.spoilersArmed);
  document.getElementById('btn-sp-tog').classList.toggle('active', physics.spoilersManual > 0.1);
  document.getElementById('btn-gear').textContent = physics.gearTarget ? 'DOWN' : 'UP';
  document.getElementById('btn-gear').classList.toggle('active', physics.gearTarget === 1);
  document.getElementById('btn-abrk').textContent = `A/BRK: ${AUTOBRAKE_MODES[physics.autobrake]}`;
  document.getElementById('btn-abrk').classList.toggle('active', physics.autobrake > 0);
  document.getElementById('btn-rev').classList.toggle('active', physics.reverserTarget > 0.5);
}

// --- Bind UI Controls ---
elScenario.addEventListener('change', (e) => { sound.unlock(); loadScenario(e.target.value); });
elWeather.addEventListener('change', (e) => { world.applyWeather(e.target.value); });
elCamera.addEventListener('change', (e) => { camCtrl.setMode(Number(e.target.value)); });

document.getElementById('btn-fbw').addEventListener('click', () => {
  physics.fbwEnabled = !physics.fbwEnabled;
  syncUIButtons();
});
document.getElementById('btn-athr').addEventListener('click', () => {
  physics.autothrottle = !physics.autothrottle;
  if (physics.autothrottle) physics.targetSpeedKt = Math.max(136, Math.round(physics.iasKt));
  syncUIButtons();
});
document.getElementById('btn-sound').addEventListener('click', (e) => {
  sound.unlock();
  const nextMuted = sound.enabled;
  sound.setMuted(nextMuted);
  e.target.classList.toggle('active', sound.enabled);
  e.target.textContent = sound.enabled ? '🔊 Audio' : '🔇 Cisza';
});
document.getElementById('btn-pause').addEventListener('click', (e) => {
  isPaused = !isPaused;
  e.target.textContent = isPaused ? '▶ Wznów' : '⏸ Pauza';
});
document.getElementById('btn-reset').addEventListener('click', () => { sound.unlock(); loadScenario(currentScenarioId); });
document.getElementById('btn-help').addEventListener('click', () => elHelpMod.classList.toggle('hidden'));
document.getElementById('btn-close-help').addEventListener('click', () => elHelpMod.classList.add('hidden'));

// ECAM Interactive Controls
elThrottle.addEventListener('input', (e) => {
  sound.unlock();
  physics.autothrottle = false;
  physics.input.throttle = Number(e.target.value) / 100;
  if (physics.input.throttle > 0.2) physics.reverserTarget = 0;
  syncUIButtons();
});
document.getElementById('btn-idle').addEventListener('click', () => {
  sound.unlock();
  physics.autothrottle = false;
  physics.input.throttle = 0;
  syncUIButtons();
});
document.getElementById('btn-toga').addEventListener('click', () => {
  sound.unlock();
  physics.autothrottle = false;
  physics.reverserTarget = 0;
  physics.input.throttle = 1.0;
  syncUIButtons();
});
document.getElementById('btn-rev').addEventListener('click', () => {
  sound.unlock();
  if (physics.anyMainOnGround) {
    physics.input.throttle = 0;
    physics.reverserTarget = physics.reverserTarget ? 0 : 1;
    syncUIButtons();
  }
});

document.querySelectorAll('#flap-pills button').forEach((btn) => {
  btn.addEventListener('click', () => {
    sound.unlock();
    physics.flapsDetent = Number(btn.dataset.flap);
    syncUIButtons();
  });
});

document.getElementById('btn-sp-arm').addEventListener('click', () => {
  physics.spoilersArmed = !physics.spoilersArmed;
  syncUIButtons();
});
document.getElementById('btn-sp-tog').addEventListener('click', () => {
  physics.spoilersManual = physics.spoilersManual > 0.1 ? 0 : 1;
  syncUIButtons();
});
document.getElementById('btn-gear').addEventListener('click', () => {
  sound.unlock();
  physics.gearTarget = physics.gearTarget ? 0 : 1;
  syncUIButtons();
});
document.getElementById('btn-abrk').addEventListener('click', () => {
  physics.autobrake = (physics.autobrake + 1) % AUTOBRAKE_MODES.length;
  syncUIButtons();
});

const btnBrakeHold = document.getElementById('btn-brake-hold');
btnBrakeHold.addEventListener('pointerdown', () => { physics.input.brakes = 1; btnBrakeHold.classList.add('active'); });
window.addEventListener('pointerup', () => {
  if (!keysDown.has('KeyB')) { physics.input.brakes = 0; btnBrakeHold.classList.remove('active'); }
});

// Scorecard modal buttons
document.getElementById('btn-score-replay')?.addEventListener('click', () => {
  // Start cinematic replay in Runway Flyby camera 10s before touchdown (user can tap any of the 8 cameras!)
  enterReplay({ fromScorecard: true, preferTouchdownLead: true, initialCamera: 6 });
});
document.getElementById('btn-score-retry').addEventListener('click', () => loadScenario(currentScenarioId));
document.getElementById('btn-score-next').addEventListener('click', () => {
  const idx = (scenarioKeys.indexOf(currentScenarioId) + 1) % scenarioKeys.length;
  loadScenario(scenarioKeys[idx]);
});
document.getElementById('btn-score-close').addEventListener('click', () => elScoreMod.classList.add('hidden'));

// --- Keyboard Flight Controls ---
window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT')) return;
  sound.unlock();
  keysDown.add(e.code);

  // Camera shortcuts (1-8 & C) and Replay toggle (L) work in both live flight and replay!
  if (e.code === 'KeyC') {
    camCtrl.cycleMode();
    return;
  } else if (e.code >= 'Digit1' && e.code <= 'Digit8') {
    camCtrl.setMode(Number(e.code.replace('Digit', '')) - 1);
    return;
  } else if (e.code === 'KeyL') {
    if (replay.active) exitReplay({ reopenScorecard: true });
    else enterReplay({ fromScorecard: false, preferTouchdownLead: false });
    return;
  } else if (e.code === 'KeyR') {
    loadScenario(currentScenarioId);
    return;
  } else if (e.code === 'KeyH') {
    elHelpMod.classList.toggle('hidden');
    return;
  }

  // Dedicated Replay Mode shortcuts
  if (replay.active) {
    if (e.code === 'Space' || e.code === 'KeyP') {
      e.preventDefault();
      if (!replay.playing && replay.playTime >= replay.endTime - 0.05) replay.seek(replay.startTime);
      replay.playing = !replay.playing;
      syncReplayBarUI();
    } else if (e.code === 'ArrowLeft') {
      e.preventDefault();
      replay.seek(replay.playTime - 5);
      syncReplayBarUI();
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      replay.seek(replay.playTime + 5);
      syncReplayBarUI();
    } else if (e.code === 'Escape') {
      exitReplay({ reopenScorecard: true });
    }
    return;
  }

  if (e.code === 'KeyG') {
    physics.gearTarget = physics.gearTarget ? 0 : 1;
    syncUIButtons();
  } else if (e.code === 'KeyF') {
    physics.flapsDetent = Math.min(4, physics.flapsDetent + 1);
    syncUIButtons();
  } else if (e.code === 'KeyV') {
    physics.flapsDetent = Math.max(0, physics.flapsDetent - 1);
    syncUIButtons();
  } else if (e.code === 'Space' || e.code === 'Slash') {
    e.preventDefault();
    physics.spoilersManual = physics.spoilersManual > 0.1 ? 0 : 1;
    syncUIButtons();
  } else if (e.code === 'KeyX') {
    if (physics.anyMainOnGround) {
      physics.input.throttle = 0;
      physics.reverserTarget = physics.reverserTarget ? 0 : 1;
      syncUIButtons();
    }
  } else if (e.code === 'Digit0') {
    physics.autothrottle = false;
    physics.input.throttle = 0;
    syncUIButtons();
  } else if (e.code === 'Digit9') {
    physics.autothrottle = false;
    physics.reverserTarget = 0;
    physics.input.throttle = 1.0;
    syncUIButtons();
  } else if (e.code === 'KeyP') {
    isPaused = !isPaused;
    document.getElementById('btn-pause').textContent = isPaused ? '▶ Wznów' : '⏸ Pauza';
  }
});

window.addEventListener('keyup', (e) => {
  keysDown.delete(e.code);
});

function pollFlightInputs(dt) {
  // Smooth stick deflection (merges Keyboard + Mobile Virtual Sidestick + Gyroscope seamlessly!)
  let tgtPitch = touchCtrl.enabled ? (touchCtrl.pitch + (touchCtrl.gyroEnabled ? touchCtrl.gyroPitch : 0)) : 0;
  let tgtRoll  = touchCtrl.enabled ? (touchCtrl.roll  + (touchCtrl.gyroEnabled ? touchCtrl.gyroRoll  : 0)) : 0;
  let tgtYaw   = touchCtrl.enabled ? touchCtrl.yaw : 0;
  // W / ArrowUp = push stick forward (nose DOWN), S / ArrowDown = pull stick back (nose UP / FLARE!)
  if (keysDown.has('KeyS') || keysDown.has('ArrowDown')) tgtPitch += 1;
  if (keysDown.has('KeyW') || keysDown.has('ArrowUp'))   tgtPitch -= 1;
  if (keysDown.has('KeyD') || keysDown.has('ArrowRight')) tgtRoll += 1;
  if (keysDown.has('KeyA') || keysDown.has('ArrowLeft'))  tgtRoll -= 1;
  if (keysDown.has('KeyE')) tgtYaw += 1;
  if (keysDown.has('KeyQ')) tgtYaw -= 1;

  tgtPitch = THREE.MathUtils.clamp(tgtPitch, -1, 1);
  tgtRoll  = THREE.MathUtils.clamp(tgtRoll, -1, 1);
  tgtYaw   = THREE.MathUtils.clamp(tgtYaw, -1, 1);

  // If Autopilot is ON, strong manual stick input cleanly disconnects AP just like a real A320!
  if (physics.autopilot) {
    if (Math.abs(tgtPitch) > 0.35 || Math.abs(tgtRoll) > 0.35) {
      physics.autopilot = false;
      syncUIButtons();
    } else {
      // Let Autopilot drive pitch/roll/yaw/throttle directly without overwriting!
      return;
    }
  }

  const rate = touchCtrl.enabled ? 11.0 : 6.5;
  physics.input.pitch += (tgtPitch - physics.input.pitch) * Math.min(1, dt * rate);
  physics.input.roll  += (tgtRoll  - physics.input.roll)  * Math.min(1, dt * rate);
  physics.input.yaw   += (tgtYaw   - physics.input.yaw)   * Math.min(1, dt * rate);

  // Throttle increment/decrement
  if (keysDown.has('ShiftLeft') || keysDown.has('ShiftRight') || keysDown.has('Equal')) {
    physics.autothrottle = false;
    physics.reverserTarget = 0;
    physics.input.throttle = Math.min(1, physics.input.throttle + dt * 0.45);
  }
  if (keysDown.has('ControlLeft') || keysDown.has('ControlRight') || keysDown.has('Minus')) {
    physics.autothrottle = false;
    physics.input.throttle = Math.max(0, physics.input.throttle - dt * 0.45);
  }

  // Manual Wheel Brakes (Keyboard B or Mobile Touch BRAKE button)
  if (keysDown.has('KeyB') || (touchCtrl.enabled && touchCtrl.braking)) {
    physics.input.brakes = 1;
    btnBrakeHold.classList.add('active');
  } else if (!btnBrakeHold.matches(':active')) {
    physics.input.brakes = 0;
    btnBrakeHold.classList.remove('active');
  }
}

function showScorecard(res) {
  if (!res) return;
  const ring = document.getElementById('score-grade');
  ring.textContent = res.grade;
  ring.style.borderColor = res.color;
  ring.style.color = res.color;

  document.getElementById('score-rating').textContent = res.rating;
  document.getElementById('score-rating').style.color = res.color;
  document.getElementById('score-num').textContent = String(res.score);

  const elReason = document.getElementById('score-reason');
  if (res.reason) {
    elReason.textContent = res.reason;
    elReason.classList.remove('hidden');
  } else {
    elReason.classList.add('hidden');
  }

  // Record in persistent Logbook & show any newly unlocked achievement badges!
  const newBadges = logbook.recordLanding(currentScenarioId, res);
  const elBadges = document.getElementById('score-badges');
  if (elBadges) {
    if (newBadges.length > 0) {
      elBadges.innerHTML = newBadges.map((b) => `<span class="badge-toast">${b.icon} Odblokowano: ${b.title}!</span>`).join('');
      elBadges.classList.remove('hidden');
    } else {
      elBadges.classList.add('hidden');
    }
  }

  // Render Glideslope Profile Chart & Top-Down Runway Touchdown Map!
  renderLandingCharts(
    document.getElementById('gs-chart-canvas'),
    document.getElementById('td-map-canvas'),
    physics.flightTrace,
    res
  );

  document.getElementById('st-fpm').textContent  = `-${res.fpm} fpm`;
  document.getElementById('st-g').textContent    = `${res.gImpact} G`;
  document.getElementById('st-dist').textContent = `${res.distPastThresholdM} m (cel: 300 m)`;
  document.getElementById('st-cl').textContent   = `${res.centerlineOffsetM} m`;
  document.getElementById('st-att').textContent  = `+${res.pitchDeg}° / ${res.rollDeg}°`;
  document.getElementById('st-stop').textContent = `${res.stopDistM} m / ${res.runwayLenM || 3902} m`;

  elScoreMod.classList.remove('hidden');
}

let lastPfdRenderMs = 0;
let lastHudDomMs = 0;

function updateHUD(now = performance.now(), p = physics) {
  const s = graphics.settings;
  const hudIntervalMs = (s.preset === 'low' || isMobileMode) ? 50 : 33; // ~20-30 Hz DOM writes
  const shouldUpdateDom = (now - lastHudDomMs) >= hudIntervalMs;

  if (shouldUpdateDom) {
    lastHudDomMs = now;

    // Top telemetry ribbon
    const distKm = p.distToThresholdM / 1000;
    document.getElementById('val-dist').textContent = distKm >= 0
      ? `${distKm.toFixed(2)} km`
      : `PAS ${Math.round(-p.distToThresholdM)} m`;
    document.getElementById('val-agl').textContent = `${Math.round(p.aglM * 3.28084)} ft`;
    document.getElementById('val-vsi').textContent = `${p.vsiFpm >= 0 ? '+' : ''}${Math.round(p.vsiFpm)} fpm`;
    document.getElementById('val-wind').textContent = `${String(p.windFromDeg).padStart(3, '0')}° / ${p.windSpeedKt} kt`;
    document.getElementById('val-gload').textContent = `${p.gLoad.toFixed(2)} G`;
    document.getElementById('val-phase').textContent = replay.active ? `REPLAY · ${p.phase}` : p.phase;

    // PFD Footer & Glide status
    document.getElementById('val-gs').textContent  = String(Math.round(p.groundSpeedKt));
    document.getElementById('val-aoa').textContent = `${p.aoaDeg.toFixed(1)}°`;
    document.getElementById('val-hdg').textContent = `${String(Math.round(p.headingDeg)).padStart(3, '0')}°`;

    const gsEl = document.getElementById('pfd-gs-status');
    if (p.onGround) {
      gsEl.textContent = 'ON GROUND'; gsEl.style.color = '#38bdf8';
    } else if (Math.abs(p.gsDev) < 0.45 && Math.abs(p.locDev) < 0.45) {
      gsEl.textContent = 'ON GLIDE (2W/2R)'; gsEl.style.color = '#2ef28a';
    } else if (p.gsDev < -0.45) {
      gsEl.textContent = 'TOO HIGH'; gsEl.style.color = '#ffaa22';
    } else if (p.gsDev > 0.45) {
      gsEl.textContent = 'TOO LOW'; gsEl.style.color = '#ff3b4e';
    } else {
      gsEl.textContent = 'ALIGN LOC'; gsEl.style.color = '#ffaa22';
    }

    // Desktop ECAM Engine & Systems (skip DOM writes when hidden in Mobile Mode or Replay Mode!)
    if (!isMobileMode && !replay.active) {
      const n1LPct = Math.round((p.n1L ?? p.n1) * 100);
      const n1RPct = Math.round((p.n1R ?? p.n1) * 100);
      document.getElementById('val-n1-l').textContent = p.eng1Fail ? 'FAIL' : `${n1LPct}%`;
      document.getElementById('val-n1-r').textContent = `${n1RPct}%`;
      document.getElementById('bar-n1-l').style.width = `${n1LPct}%`;
      document.getElementById('bar-n1-r').style.width = `${n1RPct}%`;
      elThrottle.value = String(Math.round(p.input.throttle * 100));

      const revBadge = document.getElementById('rev-badge');
      revBadge.className = p.reverserPos > 0.25 ? 'badge-rev' : 'badge-off';
      revBadge.textContent = p.noReversers ? 'REV FAIL' : (p.reverserPos > 0.25 ? 'REV OPEN' : 'REV');

      document.getElementById('bar-spoiler').style.width = `${Math.round(p.spoilersPos * 100)}%`;
      document.getElementById('ecam-flex').textContent = `WING FLEX: ${p.wingFlex >= 0 ? '+' : ''}${p.wingFlex.toFixed(2)}`;

      // 3-Green Landing Gear Lights
      const gearCls = p.gearPos > 0.96 ? 'down' : (p.gearPos < 0.04 ? 'up' : 'moving');
      for (const id of ['gl-l', 'gl-n', 'gl-r']) {
        document.getElementById(id).className = `g-tri ${gearCls}`;
      }

      // Live 3-Leg Oleo Compression Bars
      document.getElementById('oleo-l').style.width = `${Math.round(p.gearState.mainL.compression * 100)}%`;
      document.getElementById('oleo-n').style.width = `${Math.round(p.gearState.nose.compression * 100)}%`;
      document.getElementById('oleo-r').style.width = `${Math.round(p.gearState.mainR.compression * 100)}%`;
    }

    // Dynamic Cockpit Warnings / Alerts (suppress live flight alerts while watching replay)
    if (replay.active) {
      elAlert.className = 'hidden';
      syncReplayBarUI();
    } else {
      const aglFt = p.aglM * 3.28084;
      if (p.windshearActive) {
        elAlert.textContent = '⚠ WINDSHEAR! TOGA [9] LUB ODEJDŹ [G/A]!';
        elAlert.className = 'danger';
      } else if (p.stallWarning) {
        elAlert.textContent = '⚠ STALL — ZWIĘKSZ CIĄG I OPUŚĆ NOS!';
        elAlert.className = 'danger';
      } else if (p.overspeedWarning) {
        elAlert.textContent = '⚠ OVERSPEED / VFE — ZMNIEJSZ PRĘDKOŚĆ!';
        elAlert.className = 'danger';
      } else if (p.gearPos < 0.9 && aglFt < 500 && !p.onGround && p.vsiFpm < -100) {
        elAlert.textContent = '⚠ TOO LOW GEAR — WYPUŚĆ PODWOZIE [G]!';
        elAlert.className = 'danger';
      } else if (p.unstableApproach) {
        elAlert.textContent = '⚠ NIESTABILNE PODEJŚCIE — ROZWAŻ GO-AROUND [G/A]!';
        elAlert.className = 'warn';
      } else if (p.phase === 'GO_AROUND') {
        elAlert.textContent = '🔄 GO-AROUND (TO/GA) — UTRZYMAJ +10° I SCHOWAJ PODWOZIE [G]!';
        elAlert.className = 'ok';
      } else if (p.eng1Fail && !p.onGround && aglFt > 60) {
        elAlert.textContent = '🔥 ENG 1 FAIL (OEI) — KONTROLUJ KIERUNEK PRAWYM STEREM [E]!';
        elAlert.className = 'warn';
      } else if (!p.anyMainOnGround && aglFt < 35 && aglFt > 3 && p.input.throttle > 0.15 && p.phase !== 'TAKEOFF') {
        elAlert.textContent = 'RETARD! ŚCIĄGNIJ CIĄG NA IDLE [0] I WYRÓWNAJ (FLARE)';
        elAlert.className = 'warn';
      } else if (p.phase === 'ROLLOUT' && !p.anyMainOnGround && p.aglM > 0.35 && p.touchdownData) {
        elAlert.textContent = `⚠ ODBICIE (BOUNCE #${p.bounceCount + 1}) · -${p.touchdownData.fpm} FPM! UTRZYMAJ NOS I POSADŹ PONOWNIE!`;
        elAlert.className = 'warn';
      } else if (p.phase === 'ROLLOUT' && p.gearCollapsed && p.groundSpeedKt > 20) {
        elAlert.textContent = `⚠ BARDZO TWARDE PRZYZIEMIENIE (-${p.touchdownData?.fpm || 0} FPM)! WYHAMUJ SAMOLOT DO ZERA [X] / [B]!`;
        elAlert.className = 'danger';
      } else if (p.phase === 'ROLLOUT' && p.touchdownData && p.groundSpeedKt > 50) {
        const bTxt = p.bounceCount > 0 ? ` (BOUNCE ×${p.bounceCount})` : '';
        elAlert.textContent = `PRZYZIEMIENIE: -${p.touchdownData.fpm} FPM${bTxt} · WŁĄCZ ODWRACACZE [X] I HAMUJ [B]!`;
        elAlert.className = 'ok';
      } else {
        elAlert.className = 'hidden';
      }
      touchCtrl.syncVisuals(FLAP_DETENTS[p.flapsDetent].label);
    }
  }

  // Render 2D Airbus PFD at configured Hz; ONLY upload 3D Cockpit LCD textures when in 1PP Cockpit View!
  const isCockpitView = (camCtrl.mode === 2);
  const pfdHz = isCockpitView ? (s.cockpitHudHz || 30) : (s.pfdHz || 30);
  if (now - lastPfdRenderMs >= 1000 / Math.max(10, pfdHz)) {
    lastPfdRenderMs = now;
    pfd.render(p);
  }
  if (isCockpitView) {
    cockpitDisplays.update(p, now, s.cockpitHudHz || 30);
  }

  // Trigger Post-Landing Scorecard ONLY once pilot brings the aircraft to a complete STOP (or crash)!
  if (!replay.active && !scoreShown && (physics.phase === 'STOPPED' || physics.phase === 'CRASHED')) {
    scoreShown = true;
    showScorecard(physics.computeLandingScore());
  }
}

// Handle Window Resize & Mobile Orientation Changes
const elTopBar = document.getElementById('top-bar');
const syncTopBarOffset = () => {
  if (!elTopBar) return;
  const rect = elTopBar.getBoundingClientRect();
  if (rect.height > 0) {
    document.documentElement.style.setProperty('--hud-top', `${Math.ceil(rect.bottom + 8)}px`);
  }
};
if (typeof ResizeObserver !== 'undefined' && elTopBar) {
  new ResizeObserver(syncTopBarOffset).observe(elTopBar);
}
syncTopBarOffset();

const onViewportChange = () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(graphics.getEffectivePixelRatio());
  renderer.setSize(window.innerWidth, window.innerHeight);
  updateOrientationGuard();
  syncTopBarOffset();
};
window.addEventListener('resize', onViewportChange);
window.addEventListener('orientationchange', onViewportChange);

// --- Bootstrap & Main Render Loop ---
async function init() {
  const fill = document.getElementById('loading-fill');
  const status = document.getElementById('loading-status');
  try {
    await aircraft.load('/models/a320neo_wizzair.glb?v=5', (xhr) => {
      if (xhr.total > 0) {
        const pct = Math.min(98, Math.round((xhr.loaded / xhr.total) * 100));
        fill.style.width = `${pct}%`;
        status.textContent = `Wczytywanie modelu A320neo Wizz Air... ${pct}%`;
      }
    }, cockpitDisplays);
    fill.style.width = '100%';
    status.textContent = 'Gotowy do lotu! Wybierz tryb sterowania (Desktop / Mobilny)...';
    // Load initial Heathrow 27R view PAUSED behind Pre-Flight Mode Switcher!
    loadScenario('final_3nm', true);
    aircraft.update(physics, 0.016, world.nightFactor);
    world.update(0.016, physics.position);

    setTimeout(() => {
      document.getElementById('loading-overlay').classList.add('fade-out');
      elPreflight?.classList.remove('hidden');
    }, 300);

    let lastTime = performance.now();
    let lastRenderMs = lastTime;
    let fpsFrames = 0;
    let fpsSampleStart = lastTime;

    function animate(now) {
      requestAnimationFrame(animate);

      // Configurable FPS Limiter (saves battery & prevents thermal throttling on phones!)
      const fpsLimit = graphics.settings.fpsLimit;
      if (fpsLimit > 0) {
        const minFrameMs = 1000 / fpsLimit;
        if (now - lastRenderMs < minFrameMs - 0.8) {
          return;
        }
        lastRenderMs = now;
      }

      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const blockedByRotate = document.body.classList.contains('require-landscape');
      let activeState = physics;

      if (replay.active) {
        const rState = replay.step(dt, (tdPos, impactFpm) => {
          world.spawnTireSmoke(tdPos, impactFpm);
          sound.playTouchdownSound(impactFpm);
        });
        if (replay.autoDirector && replay.playing) {
          const recCam = replay.getRecommendedDirectorCamera();
          if (recCam !== null && recCam !== camCtrl.mode) {
            camCtrl.setMode(recCam);
          }
        }
        activeState = rState;
        const visDt = replay.playing ? dt * replay.speed : 0;
        aircraft.update(rState, visDt, world.nightFactor);
        world.update(visDt, rState.position);
      } else if (!isPaused && !inPreFlight && !blockedByRotate) {
        pollFlightInputs(dt);
        physics.step(dt);
        replay.record(physics, dt);
        aircraft.update(physics, dt, world.nightFactor);
        world.update(dt, physics.position);
        sound.update(physics, dt);
      }

      camCtrl.update(activeState, dt);
      updateHUD(now, activeState);
      renderer.render(scene, camera);

      // Live FPS counter update (~2.2 Hz)
      if (graphics.settings.showFps && elFpsBadge) {
        fpsFrames++;
        const elapsed = now - fpsSampleStart;
        if (elapsed >= 450) {
          const fps = Math.round((fpsFrames * 1000) / elapsed);
          const capTxt = fpsLimit > 0 ? ` / ${fpsLimit}` : '';
          elFpsBadge.textContent = `${fps} FPS${capTxt}`;
          elFpsBadge.classList.toggle('fps-low', fps < 25);
          elFpsBadge.classList.toggle('fps-mid', fps >= 25 && fps < 45);
          fpsFrames = 0;
          fpsSampleStart = now;
        }
      }
    }
    requestAnimationFrame(animate);
  } catch (err) {
    console.error('Failed to load A320neo model:', err);
    status.textContent = `Błąd ładowania modelu: ${err.message}`;
  }
}

init();
