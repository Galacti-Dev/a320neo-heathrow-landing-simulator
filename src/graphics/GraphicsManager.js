/**
 * Graphics Settings & Quality Preset Manager for Airbus A320neo Landing Simulator.
 * Provides 5 curated presets (Low, Medium, High, Very High, Ultra), FPS limiting,
 * resolution scaling, shadow/cloud/scenery/anisotropy/IBL/HUD-blur controls,
 * and automatic mobile-friendly defaults persisted to localStorage.
 */

const STORAGE_KEY = 'a320_heathrow_gfx_v1';

export const GRAPHICS_PRESETS = {
  low: {
    id: 'low',
    label: 'Low',
    plLabel: 'Low (Niska)',
    desc: 'Maksymalna płynność na telefonach — brak cieni i chmur, niższa rozdzielczość, bez rozmycia HUD.',
    pixelRatioCap: 1.0,
    resolutionScale: 0.72,
    shadows: 'off',       // 'off' | 'low' | 'medium' | 'high' | 'ultra'
    clouds: 'off',        // 'off' | 'low' | 'medium' | 'high'
    scenery: 'low',       // 'low' | 'medium' | 'high'
    anisotropy: 2,
    drawDistance: 9000,
    ibl: false,
    hudBlur: false,
    pfdHz: 20,
    cockpitHudHz: 15,
    smokeMax: 12,
  },
  medium: {
    id: 'medium',
    label: 'Medium',
    plLabel: 'Medium (Średnia)',
    desc: 'Zbalansowana grafika na smartfony i słabsze laptopy — lekkie cienie, chmury i pełna ostrość pasa.',
    pixelRatioCap: 1.25,
    resolutionScale: 0.85,
    shadows: 'low',
    clouds: 'low',
    scenery: 'medium',
    anisotropy: 4,
    drawDistance: 13000,
    ibl: true,
    hudBlur: false,
    pfdHz: 30,
    cockpitHudHz: 20,
    smokeMax: 24,
  },
  high: {
    id: 'high',
    label: 'High',
    plLabel: 'High (Wysoka)',
    desc: 'Wysoka jakość dla komputerów i flagowych telefonów — pełna sceneria Heathrow i miękkie cienie.',
    pixelRatioCap: 1.5,
    resolutionScale: 1.0,
    shadows: 'medium',
    clouds: 'medium',
    scenery: 'high',
    anisotropy: 8,
    drawDistance: 18000,
    ibl: true,
    hudBlur: true,
    pfdHz: 45,
    cockpitHudHz: 30,
    smokeMax: 35,
  },
  very_high: {
    id: 'very_high',
    label: 'Very High',
    plLabel: 'Very High (B. Wysoka)',
    desc: 'Bardzo wysoka szczegółowość — cienie 2048px, pełne chmury, wysoka anizotropia i daleki horyzont.',
    pixelRatioCap: 2.0,
    resolutionScale: 1.0,
    shadows: 'high',
    clouds: 'high',
    scenery: 'high',
    anisotropy: 12,
    drawDistance: 24000,
    ibl: true,
    hudBlur: true,
    pfdHz: 60,
    cockpitHudHz: 30,
    smokeMax: 45,
  },
  ultra: {
    id: 'ultra',
    label: 'Ultra',
    plLabel: 'Ultra (Maksimum)',
    desc: 'Bezkompromisowa jakość 4K cieni, pełny DPR, maksymalna anizotropia 16× i 60 Hz kokpit 3D.',
    pixelRatioCap: 2.5,
    resolutionScale: 1.0,
    shadows: 'ultra',
    clouds: 'high',
    scenery: 'high',
    anisotropy: 16,
    drawDistance: 28000,
    ibl: true,
    hudBlur: true,
    pfdHz: 60,
    cockpitHudHz: 60,
    smokeMax: 45,
  },
};

export const PRESET_ORDER = ['low', 'medium', 'high', 'very_high', 'ultra'];

export const FPS_LIMIT_OPTIONS = [
  { value: 0, label: 'Bez limitu (Auto)' },
  { value: 30, label: '30 FPS (Oszczędzanie)' },
  { value: 45, label: '45 FPS' },
  { value: 60, label: '60 FPS (Zalecane)' },
  { value: 90, label: '90 FPS' },
  { value: 120, label: '120 FPS' },
];

export const SHADOW_CONFIGS = {
  off:    { enabled: false, size: 0,    soft: false },
  low:    { enabled: true,  size: 512,  soft: false },
  medium: { enabled: true,  size: 1024, soft: true  },
  high:   { enabled: true,  size: 2048, soft: true  },
  ultra:  { enabled: true,  size: 4096, soft: true  },
};

export function detectRecommendedPreset(isMobile) {
  if (isMobile) {
    // Default to 'low' on phones so approach & landing run smoothly right out of the box
    return 'low';
  }
  const cores = navigator.hardwareConcurrency || 4;
  return cores >= 8 ? 'high' : 'medium';
}

export class GraphicsManager {
  constructor(isMobile = false) {
    this.isMobile = isMobile;
    this.listeners = [];
    this.settings = this._loadSettings();
  }

  _buildDefaults(presetId) {
    const preset = GRAPHICS_PRESETS[presetId] || GRAPHICS_PRESETS.high;
    return {
      preset: preset.id,
      fpsLimit: this.isMobile ? 60 : 0,
      showFps: this.isMobile,
      resolutionScale: preset.resolutionScale,
      pixelRatioCap: preset.pixelRatioCap,
      shadows: preset.shadows,
      clouds: preset.clouds,
      scenery: preset.scenery,
      anisotropy: preset.anisotropy,
      drawDistance: preset.drawDistance,
      ibl: preset.ibl,
      hudBlur: preset.hudBlur,
      pfdHz: preset.pfdHz,
      cockpitHudHz: preset.cockpitHudHz,
      smokeMax: preset.smokeMax,
    };
  }

  _loadSettings() {
    const recPreset = detectRecommendedPreset(this.isMobile);
    const defaults = this._buildDefaults(recPreset);
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      return {
        ...defaults,
        ...parsed,
        // Ensure numeric fields stay valid
        fpsLimit: Number.isFinite(Number(parsed.fpsLimit)) ? Number(parsed.fpsLimit) : defaults.fpsLimit,
        resolutionScale: Math.min(1.0, Math.max(0.5, Number(parsed.resolutionScale) || defaults.resolutionScale)),
        drawDistance: Math.min(28000, Math.max(8000, Number(parsed.drawDistance) || defaults.drawDistance)),
        anisotropy: Math.min(16, Math.max(1, Number(parsed.anisotropy) || defaults.anisotropy)),
      };
    } catch (_) {
      return defaults;
    }
  }

  save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch (_) {
      // Ignore storage quota / private mode errors
    }
  }

  onChange(fn) {
    this.listeners.push(fn);
  }

  _emit() {
    this.save();
    for (const fn of this.listeners) {
      fn(this.settings);
    }
  }

  applyPreset(presetId) {
    const preset = GRAPHICS_PRESETS[presetId];
    if (!preset) return;
    this.settings = {
      ...this.settings,
      preset: preset.id,
      pixelRatioCap: preset.pixelRatioCap,
      resolutionScale: preset.resolutionScale,
      shadows: preset.shadows,
      clouds: preset.clouds,
      scenery: preset.scenery,
      anisotropy: preset.anisotropy,
      drawDistance: preset.drawDistance,
      ibl: preset.ibl,
      hudBlur: preset.hudBlur,
      pfdHz: preset.pfdHz,
      cockpitHudHz: preset.cockpitHudHz,
      smokeMax: preset.smokeMax,
    };
    this._emit();
  }

  resetToRecommended(isMobile = this.isMobile) {
    this.isMobile = isMobile;
    const rec = detectRecommendedPreset(isMobile);
    this.settings = this._buildDefaults(rec);
    this._emit();
  }

  updateSetting(key, value) {
    if (!(key in this.settings)) return;
    this.settings[key] = value;

    // Non-preset quality keys keep the current preset intact
    const nonPresetKeys = new Set(['fpsLimit', 'showFps']);
    if (!nonPresetKeys.has(key)) {
      // Check if current settings still match a named preset; otherwise mark 'custom'
      let matched = 'custom';
      for (const pid of PRESET_ORDER) {
        const p = GRAPHICS_PRESETS[pid];
        if (
          Math.abs(this.settings.resolutionScale - p.resolutionScale) < 0.01 &&
          this.settings.shadows === p.shadows &&
          this.settings.clouds === p.clouds &&
          this.settings.scenery === p.scenery &&
          this.settings.anisotropy === p.anisotropy &&
          this.settings.drawDistance === p.drawDistance &&
          this.settings.ibl === p.ibl &&
          this.settings.hudBlur === p.hudBlur
        ) {
          matched = pid;
          break;
        }
      }
      this.settings.preset = matched;
    }
    this._emit();
  }

  getEffectivePixelRatio() {
    const dpr = window.devicePixelRatio || 1;
    const capped = Math.min(dpr, this.settings.pixelRatioCap || 2.0);
    return Math.max(0.5, capped * this.settings.resolutionScale);
  }
}
