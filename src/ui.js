import * as THREE from 'three';
import { SOL_POSITION, MILKY_WAY_REAL_STARS } from './galaxy.js';
import { UNIVERSE_PRESENT_AGE_YEARS, UNIVERSE_MAX_TIMELINE_YEARS } from './simulation.js';
import {
  VOYAGER1_SPEED_C,
  VOYAGER1_INITIAL_LY,
  VOYAGER2_SPEED_C,
  VOYAGER2_INITIAL_LY,
} from './renderer.js';

const COSMIC_MILESTONES = [
  { gyr: 0.8, label: 'Milky Way Forms (0.8 Gyr)' },
  { gyr: 4.0, label: 'Milky Way Disk Stabilizes (4.0 Gyr)' },
  { gyr: 9.2, label: 'Sun & Earth Form (9.2 Gyr)' },
  { gyr: 10.0, label: 'Early Life on Earth (10.0 Gyr)' },
  { gyr: 13.8, label: 'Present Day — Now (13.8 Gyr)' },
];

export const CIV_PALETTE = [
  '#2dd4bf', // Teal
  '#f43f5e', // Rose
  '#a855f7', // Violet
  '#f59e0b', // Amber
  '#38bdf8', // Sky
  '#84cc16', // Lime
  '#fb7185', // Coral
  '#e879f9', // Fuchsia
];

const RANDOM_CIV_NAMES = [
  'Terran Union',
  'Cygnus Collective',
  'Perseus Hegemony',
  'Vela Ascendancy',
  'Carina Swarm',
  'Centauri Republic',
  'Orion Continuum',
  'Lyra Syndicate',
  'Sagittarius Core',
  'Kepler Diaspora',
  'Aldebaran Accord',
  'Andromeda Vanguard',
  'Nova Imperium',
  'Helios Archive',
];

export function formatDurationYears(years) {
  if (years < 1_000) {
    return `${Math.round(years).toLocaleString()} yr`;
  }
  if (years < 1_000_000) {
    return `${(years / 1_000).toFixed(years < 10_000 ? 2 : 1)} kyr`;
  }
  if (years < 1_000_000_000) {
    return `${(years / 1_000_000).toFixed(2)} Myr`;
  }
  return `${(years / 1_000_000_000).toFixed(3)} Gyr`;
}

export function formatUniverseAge(years) {
  // Show 13.800000 Gyr with enough decimal places to visibly tick in Myr/kyr
  const gyr = years / 1_000_000_000;
  return `${gyr.toFixed(6)} Gyr`;
}

export function formatStarCountCompact(count) {
  if (count >= 1_000_000_000) return `${(count / 1_000_000_000).toFixed(2)}B`;
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return `${Math.round(count)}`;
}

// Logarithmic mapping for spread speed slider [0..100] -> [0.00005c (Voyager 2) .. 0.5c]
const MIN_SPEED_C = 0.00005;
const MAX_SPEED_C = 0.5;

function sliderToSpeedC(val) {
  const minLog = Math.log10(MIN_SPEED_C);
  const maxLog = Math.log10(MAX_SPEED_C);
  return Math.pow(10, minLog + (val / 100) * (maxLog - minLog));
}

function speedCToSlider(speedC) {
  const minLog = Math.log10(MIN_SPEED_C);
  const maxLog = Math.log10(MAX_SPEED_C);
  const clamped = Math.max(MIN_SPEED_C, Math.min(MAX_SPEED_C, speedC));
  return ((Math.log10(clamped) - minLog) / (maxLog - minLog)) * 100;
}

// Logarithmic mapping for time rate slider [0..100] -> [1,000 yr/s .. 50,000,000 yr/s]
function sliderToTimeRate(val) {
  const minLog = Math.log10(1_000);
  const maxLog = Math.log10(50_000_000);
  return Math.pow(10, minLog + (val / 100) * (maxLog - minLog));
}

function timeRateToSlider(rate) {
  const minLog = Math.log10(1_000);
  const maxLog = Math.log10(50_000_000);
  const clamped = Math.max(1_000, Math.min(50_000_000, rate));
  return ((Math.log10(clamped) - minLog) / (maxLog - minLog)) * 100;
}

export class SimulationUI {
  constructor({ sim, renderer, onStarCountChange, onLoadScenario }) {
    this.sim = sim;
    this.renderer = renderer;
    this.onStarCountChange = onStarCountChange;
    this.onLoadScenario = onLoadScenario;

    this.selectedColor = CIV_PALETTE[0];
    this.nameCursor = 0;

    this._cacheElements();
    this._initColorSwatches();
    this._initCosmicTimeline();
    this._bindControls();
    this._setFormSpeed(0.01);
    this._setTimeRate(this.sim.timeRateYearsPerSec);
    this._pickNextName();
    this.refreshCivList();
    this.updateTelemetry();
  }

  _cacheElements() {
    this.el = {
      universeAge: document.getElementById('universe-age-display'),
      simElapsed: document.getElementById('sim-elapsed-display'),
      galaxyConquered: document.getElementById('galaxy-conquered-display'),
      starScaleSubtitle: document.getElementById('star-scale-subtitle'),

      controlPanel: document.getElementById('control-panel'),
      hudBottomDock: document.getElementById('hud-bottom-dock'),
      togglePanelBtn: document.getElementById('toggle-panel-btn'),
      infoBtn: document.getElementById('info-btn'),
      infoModal: document.getElementById('info-modal'),
      closeModalBtn: document.getElementById('close-modal-btn'),

      placementBanner: document.getElementById('placement-banner'),
      placementCivName: document.getElementById('placement-civ-name'),
      cancelPlacementBtn: document.getElementById('cancel-placement-btn'),

      civNameInput: document.getElementById('civ-name-input'),
      randomNameBtn: document.getElementById('random-name-btn'),
      colorSwatches: document.getElementById('color-swatches'),
      civSpeedSlider: document.getElementById('civ-speed-slider'),
      civSpeedReadout: document.getElementById('civ-speed-readout'),
      speedCrossingHint: document.getElementById('speed-crossing-hint'),
      placeClickBtn: document.getElementById('place-click-btn'),
      spawnSolBtn: document.getElementById('spawn-sol-btn'),
      spawnRandomBtn: document.getElementById('spawn-random-btn'),

      civCountBadge: document.getElementById('civ-count-badge'),
      civList: document.getElementById('civ-list'),
      clearCivsBtn: document.getElementById('clear-civs-btn'),

      togglePaths: document.getElementById('toggle-paths'),
      toggleSol: document.getElementById('toggle-sol'),
      toggleVoyager: document.getElementById('toggle-voyager'),
      toggleGrid: document.getElementById('toggle-grid'),
      starCountSelect: document.getElementById('star-count-select'),

      voyagerCard: document.getElementById('voyager-hud-card'),
      focusVoyager1Btn: document.getElementById('focus-voyager1-btn'),
      focusVoyager2Btn: document.getElementById('focus-voyager2-btn'),
      voyager1Distance: document.getElementById('voyager1-distance-display'),
      voyager2Distance: document.getElementById('voyager2-distance-display'),
      voyagerStatus: document.getElementById('voyager-status-display'),

      playPauseBtn: document.getElementById('play-pause-btn'),
      playPauseIcon: document.getElementById('play-pause-icon'),
      playPauseLabel: document.getElementById('play-pause-label'),
      resetSimBtn: document.getElementById('reset-sim-btn'),
      timeRateSlider: document.getElementById('time-rate-slider'),
      timeRateReadout: document.getElementById('time-rate-readout'),

      timelineTrack: document.getElementById('cosmic-timeline-track'),
      timelineElapsedSpan: document.getElementById('timeline-elapsed-span'),
      timelineNowMarker: document.getElementById('timeline-now-marker'),
      timelineCurrentHead: document.getElementById('timeline-current-head'),
      timelineMilestones: document.getElementById('timeline-milestones'),
      timelineEpochLabel: document.getElementById('timeline-epoch-label'),
    };
  }

  _initCosmicTimeline() {
    const maxGyr = UNIVERSE_MAX_TIMELINE_YEARS / 1e9;
    const nowPct = (UNIVERSE_PRESENT_AGE_YEARS / UNIVERSE_MAX_TIMELINE_YEARS) * 100;
    this.el.timelineNowMarker.style.left = `${nowPct}%`;

    this.el.timelineMilestones.innerHTML = '';
    for (const m of COSMIC_MILESTONES) {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'timeline-milestone';
      dot.style.left = `${(m.gyr / maxGyr) * 100}%`;
      dot.title = `Jump to ${m.label}`;
      dot.addEventListener('click', (e) => {
        e.stopPropagation();
        this._selectUniverseStartGyr(m.gyr);
      });
      this.el.timelineMilestones.appendChild(dot);
    }

    // Clicking the NOW marker jumps straight to Present Day (13.8 Gyr)
    this.el.timelineNowMarker.addEventListener('click', (e) => {
      e.stopPropagation();
      this._selectUniverseStartGyr(UNIVERSE_PRESENT_AGE_YEARS / 1e9);
    });

    const pickFromPointer = (clientX) => {
      const rect = this.el.timelineTrack.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const gyr = Math.round(frac * maxGyr * 10) / 10; // Snap neatly to 0.1 Gyr increments
      this._selectUniverseStartGyr(gyr);
    };

    let dragging = false;
    this.el.timelineTrack.addEventListener('pointerdown', (e) => {
      dragging = true;
      this.el.timelineTrack.setPointerCapture(e.pointerId);
      pickFromPointer(e.clientX);
    });
    this.el.timelineTrack.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      pickFromPointer(e.clientX);
    });
    this.el.timelineTrack.addEventListener('pointerup', () => {
      dragging = false;
    });
    this.el.timelineTrack.addEventListener('pointercancel', () => {
      dragging = false;
    });
  }

  _selectUniverseStartGyr(gyr) {
    this.sim.setUniverseStartAge(gyr * 1_000_000_000);
    this.renderer.syncSimulation(this.sim);
    this.updateTelemetry();
  }

  _describeCosmicEpoch(ageYears) {
    const gyr = ageYears / 1e9;
    const diffFromNow = (UNIVERSE_PRESENT_AGE_YEARS - ageYears) / 1e9;
    if (Math.abs(diffFromNow) < 0.02) {
      return `Present Day · ${gyr.toFixed(2)} Gyr`;
    }
    if (diffFromNow > 0) {
      let era = '';
      if (gyr < 1.2) era = 'Proto-Milky Way';
      else if (gyr < 4.5) era = 'Early Disk Era';
      else if (gyr < 9.0) era = 'Pre-Solar Milky Way';
      else if (gyr < 9.7) era = 'Sun & Earth Form';
      else era = 'Earth Life Era';
      return `${era} · ${diffFromNow.toFixed(2)} Gyr before Now`;
    }
    return `Future · +${Math.abs(diffFromNow).toFixed(2)} Gyr after Now`;
  }

  _initColorSwatches() {
    this.el.colorSwatches.innerHTML = '';
    CIV_PALETTE.forEach((hex, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch' + (idx === 0 ? ' selected' : '');
      btn.style.backgroundColor = hex;
      btn.title = hex;
      btn.addEventListener('click', () => this._selectColor(hex));
      this.el.colorSwatches.appendChild(btn);
    });
  }

  _selectColor(hex) {
    this.selectedColor = hex;
    const buttons = this.el.colorSwatches.querySelectorAll('.swatch');
    buttons.forEach((b) => {
      b.classList.toggle('selected', b.title.toLowerCase() === hex.toLowerCase());
    });
  }

  _advanceColorAndName() {
    const usedColors = new Set(this.sim.civilizations.map((c) => c.colorHex.toLowerCase()));
    const nextColor =
      CIV_PALETTE.find((hex) => !usedColors.has(hex.toLowerCase())) ||
      CIV_PALETTE[this.sim.civilizations.length % CIV_PALETTE.length];
    this._selectColor(nextColor);
    this._pickNextName();
  }

  _pickNextName() {
    const usedNames = new Set(this.sim.civilizations.map((c) => c.name));
    for (let i = 0; i < RANDOM_CIV_NAMES.length; i++) {
      const candidate = RANDOM_CIV_NAMES[(this.nameCursor + i) % RANDOM_CIV_NAMES.length];
      if (!usedNames.has(candidate)) {
        this.el.civNameInput.value = candidate;
        this.nameCursor = (this.nameCursor + i + 1) % RANDOM_CIV_NAMES.length;
        return;
      }
    }
    this.el.civNameInput.value = `Civilization ${this.sim.nextCivId}`;
  }

  _setFormSpeed(speedC) {
    this.el.civSpeedSlider.value = speedCToSlider(speedC);
    this._updateSpeedReadout(speedC);
  }

  _updateSpeedReadout(speedC) {
    let label;
    if (speedC < 0.001) {
      const kmPerSec = speedC * 299792.458;
      label = `${speedC.toFixed(6)} c (${kmPerSec.toFixed(1)} km/s)`;
    } else if (speedC < 0.01) {
      label = `${speedC.toFixed(4)} c`;
    } else if (speedC < 0.1) {
      label = `${speedC.toFixed(3)} c`;
    } else {
      label = `${speedC.toFixed(2)} c`;
    }
    this.el.civSpeedReadout.textContent = label;
    const crossingYears = 100_000 / speedC;
    this.el.speedCrossingHint.textContent = `Crosses 100,000 ly galaxy in ~${formatDurationYears(crossingYears)}`;
  }

  _setTimeRate(rateYearsPerSec) {
    this.sim.timeRateYearsPerSec = rateYearsPerSec;
    this.el.timeRateSlider.value = timeRateToSlider(rateYearsPerSec);
    this.el.timeRateReadout.textContent = `${formatDurationYears(rateYearsPerSec)} / sec`;
  }

  _getCurrentFormSpeed() {
    return sliderToSpeedC(parseFloat(this.el.civSpeedSlider.value));
  }

  _spawnCivilizationAt(originVec3) {
    const name = this.el.civNameInput.value.trim() || `Civilization ${this.sim.nextCivId}`;
    const speedC = this._getCurrentFormSpeed();
    this.sim.addCivilization({
      name,
      colorHex: this.selectedColor,
      speedC,
      origin: originVec3,
    });
    this.renderer.syncSimulation(this.sim);
    this._clearActiveScenarioBadge();
    this._advanceColorAndName();
    this.refreshCivList();
    this.updateTelemetry();
  }

  _enterPlacementMode() {
    const name = this.el.civNameInput.value.trim() || `Civilization ${this.sim.nextCivId}`;
    this.el.placementCivName.textContent = name;
    this.el.placementBanner.classList.remove('hidden');
    this.renderer.setPlacementMode(true, this.selectedColor, (starPos) => {
      this._exitPlacementMode();
      this._spawnCivilizationAt(starPos);
    });
  }

  _exitPlacementMode() {
    this.el.placementBanner.classList.add('hidden');
    this.renderer.setPlacementMode(false);
  }

  _clearActiveScenarioBadge() {
    document.querySelectorAll('.scenario-btn').forEach((b) => b.classList.remove('active'));
  }

  setActiveScenarioBadge(scenarioId) {
    document.querySelectorAll('.scenario-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.scenario === scenarioId);
    });
  }

  syncPlayPauseButton() {
    if (this.sim.isRunning) {
      this.el.playPauseIcon.textContent = '❚❚';
      this.el.playPauseLabel.textContent = 'Pause';
    } else {
      this.el.playPauseIcon.textContent = '▶';
      this.el.playPauseLabel.textContent = 'Run';
    }
  }

  updateStarScaleSubtitle(starCount) {
    this.el.starScaleSubtitle.textContent = `${starCount.toLocaleString()} simulated stars → ${formatStarCountCompact(MILKY_WAY_REAL_STARS)} Milky Way scale`;
  }

  _bindControls() {
    // Panel toggle
    this.el.togglePanelBtn.addEventListener('click', () => {
      const collapsed = this.el.controlPanel.classList.toggle('collapsed');
      this.el.hudBottomDock.classList.toggle('panel-collapsed', collapsed);
    });

    // Info modal
    this.el.infoBtn.addEventListener('click', () => {
      this.el.infoModal.classList.remove('hidden');
    });
    this.el.closeModalBtn.addEventListener('click', () => {
      this.el.infoModal.classList.add('hidden');
    });
    this.el.infoModal.addEventListener('click', (e) => {
      if (e.target === this.el.infoModal) this.el.infoModal.classList.add('hidden');
    });

    // Scenarios
    document.querySelectorAll('.scenario-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._exitPlacementMode();
        const scenarioId = btn.dataset.scenario;
        this.setActiveScenarioBadge(scenarioId);
        this.onLoadScenario(scenarioId);
        this._advanceColorAndName();
        this.refreshCivList();
        this.updateTelemetry();
      });
    });

    // Randomize name
    this.el.randomNameBtn.addEventListener('click', () => this._pickNextName());

    // Speed slider & chips
    this.el.civSpeedSlider.addEventListener('input', () => {
      this._updateSpeedReadout(this._getCurrentFormSpeed());
    });
    document.querySelectorAll('.speed-presets .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        this._setFormSpeed(parseFloat(chip.dataset.speed));
      });
    });

    // Placement & quick spawn buttons
    this.el.placeClickBtn.addEventListener('click', () => this._enterPlacementMode());
    this.el.cancelPlacementBtn.addEventListener('click', () => this._exitPlacementMode());

    this.el.spawnSolBtn.addEventListener('click', () => {
      this._exitPlacementMode();
      this._spawnCivilizationAt(SOL_POSITION.clone());
    });

    this.el.spawnRandomBtn.addEventListener('click', () => {
      this._exitPlacementMode();
      // Pick an actual random star from the galaxy
      const idx = Math.floor(Math.random() * this.sim.galaxy.starCount);
      const i3 = idx * 3;
      const pos = new THREE.Vector3(
        this.sim.galaxy.positions[i3],
        this.sim.galaxy.positions[i3 + 1],
        this.sim.galaxy.positions[i3 + 2]
      );
      this._spawnCivilizationAt(pos);
    });

    this.el.clearCivsBtn.addEventListener('click', () => {
      this._exitPlacementMode();
      this.sim.clearCivilizations();
      this.renderer.syncSimulation(this.sim);
      this._clearActiveScenarioBadge();
      this.refreshCivList();
      this.updateTelemetry();
    });

    // Display options
    this.el.togglePaths.addEventListener('change', (e) => {
      this.renderer.setShowPaths(e.target.checked);
    });
    this.el.toggleSol.addEventListener('change', (e) => {
      this.renderer.setShowSol(e.target.checked);
    });
    this.el.toggleVoyager.addEventListener('change', (e) => {
      this.renderer.setShowVoyager(e.target.checked);
      this.el.voyagerCard.classList.toggle('hidden', !e.target.checked);
    });
    const focusProbe = (preset) => {
      if (this.sim.getUniverseAgeYears() < UNIVERSE_PRESENT_AGE_YEARS) {
        this._selectUniverseStartGyr(UNIVERSE_PRESENT_AGE_YEARS / 1e9);
      }
      this.renderer.setCameraPreset(preset);
    };
    this.el.focusVoyager1Btn.addEventListener('click', () => focusProbe('voyager1'));
    this.el.focusVoyager2Btn.addEventListener('click', () => focusProbe('voyager2'));
    this.el.toggleGrid.addEventListener('change', (e) => {
      this.renderer.setShowGrid(e.target.checked);
    });
    this.el.starCountSelect.addEventListener('change', (e) => {
      const count = parseInt(e.target.value, 10);
      this.onStarCountChange(count);
      this.updateStarScaleSubtitle(count);
      this.refreshCivList();
      this.updateTelemetry();
    });

    // Transport controls
    this.el.playPauseBtn.addEventListener('click', () => {
      this.sim.isRunning = !this.sim.isRunning;
      this.syncPlayPauseButton();
    });

    this.el.resetSimBtn.addEventListener('click', () => {
      this.sim.resetTime();
      this.renderer.syncSimulation(this.sim);
      this.updateTelemetry();
    });

    this.el.timeRateSlider.addEventListener('input', () => {
      const rate = sliderToTimeRate(parseFloat(this.el.timeRateSlider.value));
      this._setTimeRate(rate);
    });

    // Camera presets
    document.querySelectorAll('.cam-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.cam === 'voyagers' && this.sim.getUniverseAgeYears() < UNIVERSE_PRESENT_AGE_YEARS) {
          this._selectUniverseStartGyr(UNIVERSE_PRESENT_AGE_YEARS / 1e9);
        }
        this.renderer.setCameraPreset(btn.dataset.cam);
      });
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        this.sim.isRunning = !this.sim.isRunning;
        this.syncPlayPauseButton();
      } else if (e.code === 'Escape') {
        this._exitPlacementMode();
        this.el.infoModal.classList.add('hidden');
      }
    });
  }

  /**
   * Rebuilds the civilization card list DOM (called when civs are added/removed).
   */
  refreshCivList() {
    const civs = this.sim.civilizations;
    this.el.civCountBadge.textContent = String(civs.length);

    if (civs.length === 0) {
      this.el.civList.innerHTML =
        '<div class="civ-empty">No civilizations yet. Add one above or pick a scenario.</div>';
      return;
    }

    this.el.civList.innerHTML = '';
    for (const civ of civs) {
      const card = document.createElement('div');
      card.className = 'civ-card';
      card.dataset.civId = String(civ.id);

      const speedStr =
        civ.speedC < 0.001
          ? `${(civ.speedC * 299792.458).toFixed(1)} km/s`
          : `${civ.speedC < 0.01 ? civ.speedC.toFixed(4) : civ.speedC.toFixed(3)}c`;
      card.innerHTML = `
        <div class="civ-card-header">
          <div class="civ-title">
            <span class="civ-dot" style="background:${civ.colorHex}; box-shadow:0 0 8px ${civ.colorHex}"></span>
            <span class="civ-name" title="${civ.name}">${civ.name}</span>
            <span class="civ-speed-tag">${speedStr}</span>
          </div>
          <div class="civ-card-actions">
            <button class="civ-mini-btn focus" type="button" title="Focus Camera">◎</button>
            <button class="civ-mini-btn delete" type="button" title="Remove Civilization">✕</button>
          </div>
        </div>
        <div class="civ-stats-grid">
          <div class="civ-stat">
            <span class="k">Civ Age</span>
            <span class="v" data-field="age">0 yr</span>
          </div>
          <div class="civ-stat">
            <span class="k">Stars Conquered</span>
            <span class="v" data-field="stars">0 (0.0%)</span>
            <span class="sub" data-field="equiv">~0 Milky Way</span>
          </div>
        </div>
        <div class="civ-progress-track">
          <div class="civ-progress-fill" data-field="bar" style="width:0%; background:${civ.colorHex}"></div>
        </div>
      `;

      card.querySelector('.focus').addEventListener('click', () => {
        this.renderer.focusOnPoint(civ.origin);
      });
      card.querySelector('.delete').addEventListener('click', () => {
        this.sim.removeCivilization(civ.id);
        this.renderer.syncSimulation(this.sim);
        this._clearActiveScenarioBadge();
        this.refreshCivList();
        this.updateTelemetry();
      });

      this.el.civList.appendChild(card);
    }

    this.updateTelemetry();
  }

  /**
   * Lightweight per-frame / throttled HUD telemetry update without rebuilding DOM.
   */
  updateTelemetry() {
    const currentAgeYears = this.sim.getUniverseAgeYears();
    this.el.universeAge.textContent = formatUniverseAge(currentAgeYears);
    this.el.simElapsed.textContent = `+${formatDurationYears(this.sim.simTimeYears)}`;

    const pct = this.sim.getGalaxyConqueredFraction() * 100;
    this.el.galaxyConquered.textContent = `${pct.toFixed(2)}%`;

    // Update Cosmic Timeline markers & live current-time playhead
    const startPct = Math.max(0, Math.min(100, (this.sim.universeStartAgeYears / UNIVERSE_MAX_TIMELINE_YEARS) * 100));
    const curPct = Math.max(0, Math.min(100, (currentAgeYears / UNIVERSE_MAX_TIMELINE_YEARS) * 100));
    this.el.timelineCurrentHead.style.left = `${curPct}%`;
    this.el.timelineElapsedSpan.style.left = `${startPct}%`;
    this.el.timelineElapsedSpan.style.width = `${Math.max(0, curPct - startPct)}%`;
    this.el.timelineEpochLabel.textContent = this._describeCosmicEpoch(currentAgeYears);
    this.el.timelineTrack.setAttribute('aria-valuenow', (currentAgeYears / 1e9).toFixed(2));

    // Update Voyager 1 & 2 telemetry
    const dtVoyager = currentAgeYears - UNIVERSE_PRESENT_AGE_YEARS;
    const formatProbeDist = (distLy) => {
      if (distLy < 0.05) {
        return `${Math.round(distLy * 63241.1).toLocaleString()} AU`;
      }
      if (distLy < 1000) {
        return `${distLy.toFixed(distLy < 10 ? 2 : 1)} ly`;
      }
      return `${(distLy / 1000).toFixed(2)} kly`;
    };

    if (dtVoyager < 0) {
      this.el.voyager1Distance.textContent = '—';
      this.el.voyager2Distance.textContent = '—';
      this.el.voyagerStatus.textContent = 'Pre-Launch';
    } else {
      const d1 = VOYAGER1_INITIAL_LY + dtVoyager * VOYAGER1_SPEED_C;
      const d2 = VOYAGER2_INITIAL_LY + dtVoyager * VOYAGER2_SPEED_C;
      this.el.voyager1Distance.textContent = formatProbeDist(d1);
      this.el.voyager2Distance.textContent = formatProbeDist(d2);
      const pct1 = (d1 / 100_000) * 100;
      this.el.voyagerStatus.textContent =
        pct1 < 0.01 ? 'Local Bubble' : `V1: ${pct1.toFixed(2)}% Galaxy`;
    }

    const totalStars = this.sim.galaxy.starCount;
    for (const civ of this.sim.civilizations) {
      const card = this.el.civList.querySelector(`.civ-card[data-civ-id="${civ.id}"]`);
      if (!card) continue;

      const age = Math.max(0, this.sim.simTimeYears - civ.spawnTime);
      const civPct = (civ.conqueredCount / totalStars) * 100;
      const milkyWayEquiv = this.sim.getExtrapolatedMilkyWayStars(civ.conqueredCount);

      card.querySelector('[data-field="age"]').textContent = formatDurationYears(age);
      card.querySelector('[data-field="stars"]').textContent =
        `${civ.conqueredCount.toLocaleString()} (${civPct.toFixed(1)}%)`;
      card.querySelector('[data-field="equiv"]').textContent =
        `~${formatStarCountCompact(milkyWayEquiv)} Milky Way`;
      card.querySelector('[data-field="bar"]').style.width = `${Math.min(100, civPct)}%`;
    }
  }
}
