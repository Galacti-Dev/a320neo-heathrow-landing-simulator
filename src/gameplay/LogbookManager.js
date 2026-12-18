/**
 * Persistent Pilot Logbook & Achievement Badges (localStorage).
 * Tracks best score, softest touchdown (fpm), best aiming-point accuracy,
 * total landings, go-arounds, and unlockable badges per scenario.
 */

const STORAGE_KEY = 'a320_sim_logbook_v1';

export const BADGE_DEFS = [
  { id: 'first_land',    icon: '🛬', title: 'Pierwsze Lądowanie',  desc: 'Ukończ pierwsze bezpieczne lądowanie (ocena ≥ D)' },
  { id: 'butter_master', icon: '🧈', title: 'Butter Master',       desc: 'Przyziemienie poniżej −100 fpm bez odbicia' },
  { id: 'centerline',    icon: '🎯', title: 'Snajper Osi Pasa',    desc: 'Odchylenie od osi pasa ≤ 1.5 m i TDZ 200–400 m' },
  { id: 'grade_s',       icon: '🏆', title: 'Kapitan Klasy S',     desc: 'Zdobądź ocenę S (≥ 92 pkt)' },
  { id: 'crosswind_pro', icon: '💨', title: 'Mistrz Wiatru',       desc: 'Bezpieczne lądowanie na Crosswind / Burza / Madera' },
  { id: 'oei_hero',      icon: '🔥', title: 'Bohater OEI',         desc: 'Bezpieczne lądowanie z awarią silnika 1' },
  { id: 'wet_ace',       icon: '🌧', title: 'Król Mokrego Pasa',   desc: 'Bezpieczne lądowanie na mokrym lub oblodzonym pasie' },
  { id: 'alpine_capt',   icon: '🏔', title: 'Kapitan Alpejski',    desc: 'Wyląduj w Innsbrucku (LOWI 2000 m!)' },
  { id: 'go_around',     icon: '🔄', title: 'Bezpieczna Decyzja',  desc: 'Wykonaj odejście na drugi krąg (Go-Around)' },
];

export class LogbookManager {
  constructor() {
    this.data = this._load();
  }

  _defaultData() {
    return {
      totalLandings: 0,
      successfulLandings: 0,
      goArounds: 0,
      bestFpm: null,
      bestScore: 0,
      scenarios: {},   // scenarioId -> { attempts, bestScore, bestGrade, bestFpm, bestTdzErr, lastAt }
      badges: {},      // badgeId -> timestamp
    };
  }

  _load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return this._defaultData();
      const parsed = JSON.parse(raw);
      return { ...this._defaultData(), ...parsed };
    } catch (_) {
      return this._defaultData();
    }
  }

  _save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch (_) {
      // Ignore storage errors in private browsing
    }
  }

  _unlock(id, newlyUnlocked) {
    if (!this.data.badges[id]) {
      this.data.badges[id] = Date.now();
      newlyUnlocked.push(BADGE_DEFS.find((b) => b.id === id));
    }
  }

  recordGoAround() {
    this.data.goArounds += 1;
    const newlyUnlocked = [];
    this._unlock('go_around', newlyUnlocked);
    this._save();
    return newlyUnlocked.filter(Boolean);
  }

  recordLanding(scenarioId, res) {
    if (!res) return [];
    const newlyUnlocked = [];
    this.data.totalLandings += 1;

    if (!this.data.scenarios[scenarioId]) {
      this.data.scenarios[scenarioId] = {
        attempts: 0,
        bestScore: 0,
        bestGrade: 'F',
        bestFpm: null,
        bestTdzErr: null,
        lastAt: 0,
      };
    }
    const rec = this.data.scenarios[scenarioId];
    rec.attempts += 1;
    rec.lastAt = Date.now();

    const safe = res.grade !== 'F';
    if (safe) {
      this.data.successfulLandings += 1;
      if (this.data.bestFpm === null || res.fpm < this.data.bestFpm) {
        this.data.bestFpm = res.fpm;
      }
      if (res.score > this.data.bestScore) {
        this.data.bestScore = res.score;
      }
      if (res.score >= rec.bestScore) {
        rec.bestScore = res.score;
        rec.bestGrade = res.grade;
      }
      if (rec.bestFpm === null || res.fpm < rec.bestFpm) {
        rec.bestFpm = res.fpm;
      }
      const tdzErr = Math.abs(res.distPastThresholdM - 300);
      if (rec.bestTdzErr === null || tdzErr < rec.bestTdzErr) {
        rec.bestTdzErr = tdzErr;
      }

      // Check Badges!
      this._unlock('first_land', newlyUnlocked);
      if (res.fpm <= 100 && res.bounceCount === 0) this._unlock('butter_master', newlyUnlocked);
      if (res.centerlineOffsetM <= 1.5 && res.distPastThresholdM >= 200 && res.distPastThresholdM <= 400) {
        this._unlock('centerline', newlyUnlocked);
      }
      if (res.grade === 'S') this._unlock('grade_s', newlyUnlocked);
      if (['crosswind', 'storm_gusts', 'madeira_lpma'].includes(scenarioId)) {
        this._unlock('crosswind_pro', newlyUnlocked);
      }
      if (res.eng1Fail) this._unlock('oei_hero', newlyUnlocked);
      if (res.surfaceCondition === 'wet' || res.surfaceCondition === 'icy') {
        this._unlock('wet_ace', newlyUnlocked);
      }
      if (scenarioId === 'innsbruck_lowi') this._unlock('alpine_capt', newlyUnlocked);
    }

    this._save();
    return newlyUnlocked.filter(Boolean);
  }

  clear() {
    this.data = this._defaultData();
    this._save();
  }
}
