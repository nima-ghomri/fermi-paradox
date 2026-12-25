import * as THREE from 'three';
import { MILKY_WAY_REAL_STARS } from './galaxy.js';

export const UNIVERSE_BASE_AGE_YEARS = 13_800_000_000; // 13.8 billion years

/**
 * Fermi Paradox Galactic Colonization Engine.
 * Tracks civilizations expanding outward in 3D space at fractions of light speed (c).
 * Uses swap-remove over unconquered star indices + exact earliest-arrival tie-breaking
 * for frame-rate-independent competitive territory boundaries.
 */
export class FermiSimulation {
  constructor(galaxy) {
    this.galaxy = galaxy;
    this.simTimeYears = 0;
    this.isRunning = true;
    this.timeRateYearsPerSec = 250_000; // 250 kyr/sec default

    this.civilizations = [];
    this.nextCivId = 1;

    this._initStarTracking();
  }

  _initStarTracking() {
    const n = this.galaxy.starCount;
    this.starOwner = new Int16Array(n);
    this.starOwner.fill(-1);

    this.unconquered = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      this.unconquered[i] = i;
    }
    this.unconqueredCount = n;
    this.totalConquered = 0;
  }

  /**
   * Attaches a freshly generated galaxy (e.g. when user changes star count)
   * and replays current civilizations cleanly onto it.
   */
  replaceGalaxy(newGalaxy) {
    this.galaxy = newGalaxy;
    this._initStarTracking();

    // Reset counts and re-evaluate all existing civilizations at current simTimeYears
    for (const civ of this.civilizations) {
      civ.conqueredCount = 0;
    }
    this._recomputeAllConquests();
  }

  /**
   * Adds a new civilization at a 3D world position (in kly).
   */
  addCivilization({ name, colorHex, speedC, origin, spawnTime = this.simTimeYears }) {
    const color = new THREE.Color(colorHex);
    const civ = {
      id: this.nextCivId++,
      name: name.trim() || `Civilization ${this.nextCivId - 1}`,
      colorHex,
      r: color.r,
      g: color.g,
      b: color.b,
      speedC, // fraction of c (1c = 1 ly/yr = 0.001 kly/yr)
      origin: origin.clone(), // THREE.Vector3 in kly
      spawnTime,
      conqueredCount: 0,
      radiusKly: Math.max(0, ((this.simTimeYears - spawnTime) * speedC) / 1000),
    };

    this.civilizations.push(civ);
    // Immediately check if origin star or any stars are conquered
    this.step(0, true);
    return civ;
  }

  removeCivilization(civId) {
    const idx = this.civilizations.findIndex((c) => c.id === civId);
    if (idx === -1) return false;
    this.civilizations.splice(idx, 1);
    this._recomputeAllConquests();
    return true;
  }

  clearCivilizations() {
    this.civilizations = [];
    this.resetTime();
  }

  /**
   * Resets simulation clock to 0 and keeps existing civilizations
   * (shifted so earliest spawn starts at t = 0).
   */
  resetTime() {
    this.simTimeYears = 0;
    let minSpawn = Infinity;
    for (const civ of this.civilizations) {
      if (civ.spawnTime < minSpawn) minSpawn = civ.spawnTime;
    }
    if (!Number.isFinite(minSpawn)) minSpawn = 0;

    for (const civ of this.civilizations) {
      civ.spawnTime = Math.max(0, civ.spawnTime - minSpawn);
      civ.conqueredCount = 0;
      civ.radiusKly = 0;
    }

    this._resetGalaxyBuffers();
    this._initStarTracking();
    this.galaxy.material.uniforms.uSimTime.value = 0;
    this.step(0, true);
  }

  _resetGalaxyBuffers() {
    const { conquered, conquerTime, civColors, geometry } = this.galaxy;
    conquered.fill(0);
    conquerTime.fill(0);
    civColors.fill(0);
    geometry.attributes.aConquered.needsUpdate = true;
    geometry.attributes.aConquerTime.needsUpdate = true;
    geometry.attributes.aCivColor.needsUpdate = true;
  }

  _recomputeAllConquests() {
    this._resetGalaxyBuffers();
    this._initStarTracking();
    for (const civ of this.civilizations) {
      civ.conqueredCount = 0;
    }
    this.step(0, true);
  }

  /**
   * Advances simulation by dtSeconds (real time).
   * Returns true if any stars were newly conquered this frame.
   */
  step(dtSeconds, forceCheck = false) {
    if (this.isRunning && dtSeconds > 0) {
      this.simTimeYears += dtSeconds * this.timeRateYearsPerSec;
    }

    // Update shader uniforms
    this.galaxy.material.uniforms.uSimTime.value = this.simTimeYears;
    // Scale frontier glow duration smoothly with current time rate so the wave always looks crisp
    const adaptiveFade = Math.max(40_000, Math.min(2_500_000, this.timeRateYearsPerSec * 1.15));
    this.galaxy.material.uniforms.uFrontierFade.value = adaptiveFade;

    const civCount = this.civilizations.length;
    if (civCount === 0) return false;

    // Update each civilization's current wavefront radius in kly
    // 1 c = 1 ly / yr = 0.001 kly / yr
    let anyActive = false;
    for (let c = 0; c < civCount; c++) {
      const civ = this.civilizations[c];
      const age = this.simTimeYears - civ.spawnTime;
      if (age >= 0) {
        civ.radiusKly = Math.max(0.15, (age * civ.speedC) / 1000.0);
        anyActive = true;
      } else {
        civ.radiusKly = 0;
      }
    }

    if (!anyActive || this.unconqueredCount === 0) return false;
    if (!this.isRunning && !forceCheck) return false;

    const { positions, civColors, conquered, conquerTime, geometry } = this.galaxy;
    const unconquered = this.unconquered;
    const starOwner = this.starOwner;

    // Pre-extract civ arrays for tight inner loop
    const cx = new Float32Array(civCount);
    const cy = new Float32Array(civCount);
    const cz = new Float32Array(civCount);
    const rSq = new Float32Array(civCount);
    const invSpeedKly = new Float32Array(civCount); // yr per kly = 1000 / speedC
    const spawnTimes = new Float64Array(civCount);

    for (let c = 0; c < civCount; c++) {
      const civ = this.civilizations[c];
      cx[c] = civ.origin.x;
      cy[c] = civ.origin.y;
      cz[c] = civ.origin.z;
      rSq[c] = civ.radiusKly * civ.radiusKly;
      invSpeedKly[c] = 1000.0 / civ.speedC;
      spawnTimes[c] = civ.spawnTime;
    }

    let dirty = false;
    let k = 0;
    while (k < this.unconqueredCount) {
      const starIdx = unconquered[k];
      const i3 = starIdx * 3;
      const sx = positions[i3];
      const sy = positions[i3 + 1];
      const sz = positions[i3 + 2];

      let winner = -1;
      let earliestArrival = Infinity;

      for (let c = 0; c < civCount; c++) {
        const radSq = rSq[c];
        if (radSq <= 0) continue;

        const dx = sx - cx[c];
        const dy = sy - cy[c];
        const dz = sz - cz[c];
        const dSq = dx * dx + dy * dy + dz * dz;

        if (dSq <= radSq) {
          const arrival = spawnTimes[c] + Math.sqrt(dSq) * invSpeedKly[c];
          if (arrival < earliestArrival) {
            earliestArrival = arrival;
            winner = c;
          }
        }
      }

      if (winner !== -1) {
        const civ = this.civilizations[winner];
        starOwner[starIdx] = winner;
        civ.conqueredCount++;
        this.totalConquered++;

        conquered[starIdx] = 1.0;
        conquerTime[starIdx] = Math.min(this.simTimeYears, earliestArrival);
        civColors[i3] = civ.r;
        civColors[i3 + 1] = civ.g;
        civColors[i3 + 2] = civ.b;

        // Swap-remove from unconquered array
        this.unconqueredCount--;
        unconquered[k] = unconquered[this.unconqueredCount];
        dirty = true;
      } else {
        k++;
      }
    }

    if (dirty) {
      geometry.attributes.aConquered.needsUpdate = true;
      geometry.attributes.aConquerTime.needsUpdate = true;
      geometry.attributes.aCivColor.needsUpdate = true;
    }

    return dirty;
  }

  getUniverseAgeYears() {
    return UNIVERSE_BASE_AGE_YEARS + this.simTimeYears;
  }

  getGalaxyConqueredFraction() {
    return this.totalConquered / this.galaxy.starCount;
  }

  getExtrapolatedMilkyWayStars(simulatedCount) {
    return (simulatedCount / this.galaxy.starCount) * MILKY_WAY_REAL_STARS;
  }
}
