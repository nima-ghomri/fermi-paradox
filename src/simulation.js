import * as THREE from 'three';
import { MILKY_WAY_REAL_STARS, findNearestStar } from './galaxy.js';

export const UNIVERSE_PRESENT_AGE_YEARS = 13_800_000_000; // 13.8 billion years (Present Day)
export const UNIVERSE_MAX_TIMELINE_YEARS = 15_000_000_000; // 15.0 billion years

const EVENT_ARRIVE = 0;
const EVENT_LAUNCH = 1;

// Reusable zero-allocation top-K scratch buffers for neighbor queries
const TOP_K_CAPACITY = 8;
const _topTarget = new Int32Array(TOP_K_CAPACITY);
const _topScore = new Float64Array(TOP_K_CAPACITY);
const _topArrival = new Float64Array(TOP_K_CAPACITY);

/**
 * Lightweight binary min-heap ordered by event.time.
 */
class EventMinHeap {
  constructor() {
    this.items = [];
  }

  get size() {
    return this.items.length;
  }

  clear() {
    this.items.length = 0;
  }

  peek() {
    return this.items[0];
  }

  push(item) {
    const items = this.items;
    items.push(item);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (items[parent].time <= item.time) break;
      items[i] = items[parent];
      i = parent;
    }
    items[i] = item;
  }

  pop() {
    const items = this.items;
    const len = items.length;
    if (len === 0) return undefined;
    const top = items[0];
    const last = items.pop();
    if (len > 1) {
      let i = 0;
      const half = (len - 1) >> 1;
      while (i < half) {
        let left = (i << 1) + 1;
        const right = left + 1;
        if (right < len - 1 && items[right].time < items[left].time) {
          left = right;
        }
        if (last.time <= items[left].time) break;
        items[i] = items[left];
        i = left;
      }
      items[i] = last;
    }
    return top;
  }
}

/**
 * High-Performance Fermi Paradox Star-to-Star Hub Colonization Engine.
 *
 * Every conquered star settles and becomes a new center of expansion.
 * Uses O(1) empty-cell skipping, expanding-shell spatial queries, zero-GC
 * top-K neighbor selection, and a per-frame CPU budget for steady 60 FPS.
 */
export class FermiSimulation {
  constructor(galaxy) {
    this.galaxy = galaxy;
    this.universeStartAgeYears = UNIVERSE_PRESENT_AGE_YEARS;
    this.simTimeYears = 0;
    this.isRunning = true;
    this.timeRateYearsPerSec = 90_000;

    this.civilizations = [];
    this.civById = new Map();
    this.nextCivId = 1;

    this.heap = new EventMinHeap();
    this.activeFlights = [];

    this._initTrackingBuffers();
  }

  _initTrackingBuffers() {
    const n = this.galaxy.starCount;
    this.starOwner = new Int32Array(n);
    this.starOwner.fill(-1);

    this.bestArrivalTime = new Float64Array(n);
    this.bestArrivalTime.fill(Infinity);

    // Track remaining unconquered stars per spatial grid cell for O(1) interior skipping
    this.cellUnconquered = new Int32Array(this.galaxy.spatialGrid.cellCounts);

    this.totalConquered = 0;
    this.heap.clear();
    this.activeFlights = [];

    // Completed colonization links (shared directly with renderer BufferAttributes)
    if (!this.linkPositions || this.linkPositions.length !== n * 6) {
      this.linkPositions = new Float32Array(n * 6);
      this.linkColors = new Float32Array(n * 6);
      this.linkTimes = new Float32Array(n * 2);
    }
    this.linkCount = 0;
    this.linksReset = true;
  }

  setUniverseStartAge(ageYears) {
    this.universeStartAgeYears = Math.max(0, Math.min(UNIVERSE_MAX_TIMELINE_YEARS, ageYears));
    this.resetTime();
  }

  replaceGalaxy(newGalaxy) {
    this.galaxy = newGalaxy;
    for (const civ of this.civilizations) {
      const idx = findNearestStar(
        newGalaxy.positions,
        newGalaxy.starCount,
        civ.origin.x,
        civ.origin.y,
        civ.origin.z
      );
      civ.originStarIdx = idx;
      const i3 = idx * 3;
      civ.origin.set(
        newGalaxy.positions[i3],
        newGalaxy.positions[i3 + 1],
        newGalaxy.positions[i3 + 2]
      );
    }
    this._recomputeAllConquests();
  }

  addCivilization({ name, colorHex, speedC, origin, spawnTime = this.simTimeYears }) {
    const color = new THREE.Color(colorHex);
    const originStarIdx = findNearestStar(
      this.galaxy.positions,
      this.galaxy.starCount,
      origin.x,
      origin.y,
      origin.z
    );
    const i3 = originStarIdx * 3;
    const snappedOrigin = new THREE.Vector3(
      this.galaxy.positions[i3],
      this.galaxy.positions[i3 + 1],
      this.galaxy.positions[i3 + 2]
    );

    const settleTimeYears = Math.max(4_000, Math.min(45_000, 150 / speedC));

    const civ = {
      id: this.nextCivId++,
      name: name.trim() || `Civilization ${this.nextCivId - 1}`,
      colorHex,
      r: color.r,
      g: color.g,
      b: color.b,
      speedC,
      settleTimeYears,
      origin: snappedOrigin,
      originStarIdx,
      spawnTime,
      conqueredCount: 0,
    };

    this.civilizations.push(civ);
    this.civById.set(civ.id, civ);

    this._seedCivilization(civ);
    this.step(0, true);
    return civ;
  }

  _seedCivilization(civ) {
    let startStar = civ.originStarIdx;
    if (this.starOwner[startStar] !== -1) {
      const alt = this._findNearestUnconquered(civ.origin.x, civ.origin.y, civ.origin.z, 12.0);
      if (alt !== -1) startStar = alt;
    }

    if (civ.spawnTime < this.bestArrivalTime[startStar]) {
      this.bestArrivalTime[startStar] = civ.spawnTime;
      this.heap.push({
        time: civ.spawnTime,
        type: EVENT_ARRIVE,
        civId: civ.id,
        fromStar: -1,
        toStar: startStar,
        launchTime: civ.spawnTime,
      });
    }
  }

  removeCivilization(civId) {
    const idx = this.civilizations.findIndex((c) => c.id === civId);
    if (idx === -1) return false;
    this.civilizations.splice(idx, 1);
    this.civById.delete(civId);
    this._recomputeAllConquests();
    return true;
  }

  clearCivilizations() {
    this.civilizations = [];
    this.civById.clear();
    this.resetTime();
  }

  resetTime() {
    this.simTimeYears = 0;
    let minSpawn = Infinity;
    for (const civ of this.civilizations) {
      if (civ.spawnTime < minSpawn) minSpawn = civ.spawnTime;
    }
    if (!Number.isFinite(minSpawn)) minSpawn = 0;

    for (const civ of this.civilizations) {
      civ.spawnTime = Math.max(0, civ.spawnTime - minSpawn);
    }

    this._recomputeAllConquests();
  }

  _resetGalaxyBuffers() {
    const { conquered, conquerTime, civColors, geometry } = this.galaxy;
    conquered.fill(0);
    conquerTime.fill(0);
    civColors.fill(0);
    geometry.attributes.aConquered.clearUpdateRanges();
    geometry.attributes.aConquerTime.clearUpdateRanges();
    geometry.attributes.aCivColor.clearUpdateRanges();
    geometry.attributes.aConquered.needsUpdate = true;
    geometry.attributes.aConquerTime.needsUpdate = true;
    geometry.attributes.aCivColor.needsUpdate = true;
  }

  _recomputeAllConquests() {
    this._resetGalaxyBuffers();
    this._initTrackingBuffers();

    for (const civ of this.civilizations) {
      civ.conqueredCount = 0;
      this._seedCivilization(civ);
    }

    this.galaxy.material.uniforms.uSimTime.value = this.simTimeYears;
    this.step(0, true);
  }

  /**
   * Fast expanding-shell neighbor query with O(1) conquered-cell skipping
   * and zero-allocation inline top-K insertion.
   * Returns number of candidates written into _topTarget / _topArrival.
   */
  _queryNearbyUnconquered(starIdx, maxRangeKly, maxResults, civId, launchTime, invSpeedKly) {
    const { positions, spatialGrid } = this.galaxy;
    const i3 = starIdx * 3;
    const sx = positions[i3];
    const sy = positions[i3 + 1];
    const sz = positions[i3 + 2];

    const { cellSize, minX, minY, minZ, dimX, dimY, dimZ, cellStart, cellStars } = spatialGrid;
    const cellUnconquered = this.cellUnconquered;
    const starOwner = this.starOwner;
    const bestArrival = this.bestArrivalTime;

    const baseCx = Math.max(0, Math.min(dimX - 1, Math.floor((sx - minX) / cellSize)));
    const baseCy = Math.max(0, Math.min(dimY - 1, Math.floor((sy - minY) / cellSize)));
    const baseCz = Math.max(0, Math.min(dimZ - 1, Math.floor((sz - minZ) / cellSize)));

    const maxRad = Math.ceil(maxRangeKly / cellSize);
    const maxRangeSq = maxRangeKly * maxRangeKly;
    const kLimit = Math.min(maxResults, TOP_K_CAPACITY);

    let foundCount = 0;
    let worstSlot = 0;
    let worstScore = -1;

    // Expand shell by shell (r = 0, then r = 1, then r = 2...)
    // In dense regions (core / spiral arms), r = 0 or r = 1 immediately satisfies kLimit!
    for (let rad = 0; rad <= maxRad; rad++) {
      const cx0 = Math.max(0, baseCx - rad);
      const cx1 = Math.min(dimX - 1, baseCx + rad);
      const cy0 = Math.max(0, baseCy - rad);
      const cy1 = Math.min(dimY - 1, baseCy + rad);
      const cz0 = Math.max(0, baseCz - rad);
      const cz1 = Math.min(dimZ - 1, baseCz + rad);

      for (let cy = cy0; cy <= cy1; cy++) {
        const onYBoundary = rad === 0 || cy === baseCy - rad || cy === baseCy + rad;
        const yOff = cy * dimZ;
        for (let cz = cz0; cz <= cz1; cz++) {
          const onZBoundary = onYBoundary || cz === baseCz - rad || cz === baseCz + rad;
          const yzOff = (yOff + cz) * dimX;

          if (onZBoundary) {
            for (let cx = cx0; cx <= cx1; cx++) {
              const cellIdx = yzOff + cx;
              if (cellUnconquered[cellIdx] <= 0) continue;

              const start = cellStart[cellIdx];
              const end = cellStart[cellIdx + 1];
              for (let p = start; p < end; p++) {
                const target = cellStars[p];
                if (target === starIdx || starOwner[target] !== -1) continue;

                const t3 = target * 3;
                const dx = positions[t3] - sx;
                const dy = positions[t3 + 1] - sy;
                const dz = positions[t3 + 2] - sz;
                const dSq = dx * dx + dy * dy + dz * dz;
                if (dSq > maxRangeSq) continue;

                const dist = Math.sqrt(dSq);
                const arrival = launchTime + dist * invSpeedKly;
                if (arrival >= bestArrival[target]) continue;

                const hash = ((target * 2654435761 + starIdx * 340573321 + civId * 97) >>> 0) * 2.3283064365386963e-10;
                const score = dist * (0.88 + hash * 0.24);

                if (foundCount < kLimit) {
                  _topTarget[foundCount] = target;
                  _topScore[foundCount] = score;
                  _topArrival[foundCount] = arrival;
                  if (score > worstScore) {
                    worstScore = score;
                    worstSlot = foundCount;
                  }
                  foundCount++;
                } else if (score < worstScore) {
                  _topTarget[worstSlot] = target;
                  _topScore[worstSlot] = score;
                  _topArrival[worstSlot] = arrival;
                  // Recompute worst slot among the tiny K=3 array
                  worstScore = _topScore[0];
                  worstSlot = 0;
                  for (let j = 1; j < kLimit; j++) {
                    if (_topScore[j] > worstScore) {
                      worstScore = _topScore[j];
                      worstSlot = j;
                    }
                  }
                }
              }
            }
          } else {
            // Only visit the left and right X shell faces
            for (let face = 0; face < 2; face++) {
              const cx = face === 0 ? baseCx - rad : baseCx + rad;
              if (cx < 0 || cx >= dimX) continue;
              const cellIdx = yzOff + cx;
              if (cellUnconquered[cellIdx] <= 0) continue;

              const start = cellStart[cellIdx];
              const end = cellStart[cellIdx + 1];
              for (let p = start; p < end; p++) {
                const target = cellStars[p];
                if (target === starIdx || starOwner[target] !== -1) continue;

                const t3 = target * 3;
                const dx = positions[t3] - sx;
                const dy = positions[t3 + 1] - sy;
                const dz = positions[t3 + 2] - sz;
                const dSq = dx * dx + dy * dy + dz * dz;
                if (dSq > maxRangeSq) continue;

                const dist = Math.sqrt(dSq);
                const arrival = launchTime + dist * invSpeedKly;
                if (arrival >= bestArrival[target]) continue;

                const hash = ((target * 2654435761 + starIdx * 340573321 + civId * 97) >>> 0) * 2.3283064365386963e-10;
                const score = dist * (0.88 + hash * 0.24);

                if (foundCount < kLimit) {
                  _topTarget[foundCount] = target;
                  _topScore[foundCount] = score;
                  _topArrival[foundCount] = arrival;
                  if (score > worstScore) {
                    worstScore = score;
                    worstSlot = foundCount;
                  }
                  foundCount++;
                } else if (score < worstScore) {
                  _topTarget[worstSlot] = target;
                  _topScore[worstSlot] = score;
                  _topArrival[worstSlot] = arrival;
                  worstScore = _topScore[0];
                  worstSlot = 0;
                  for (let j = 1; j < kLimit; j++) {
                    if (_topScore[j] > worstScore) {
                      worstScore = _topScore[j];
                      worstSlot = j;
                    }
                  }
                }
              }
            }
          }
        }
      }

      // Early exit: once we filled kLimit in shell rad, no need to scan further shells
      // (allow rad = 0 -> 1 check if worstScore exceeds cellSize for accuracy)
      if (foundCount >= kLimit && (rad >= 1 || worstScore < cellSize * 0.75)) {
        break;
      }
    }

    return foundCount;
  }

  _findNearestUnconquered(x, y, z, maxRangeKly) {
    const { positions, spatialGrid } = this.galaxy;
    const { cellSize, minX, minY, minZ, dimX, dimY, dimZ, cellStart, cellStars } = spatialGrid;
    const radCells = Math.ceil(maxRangeKly / cellSize);

    const cx0 = Math.max(0, Math.floor((x - minX) / cellSize) - radCells);
    const cx1 = Math.min(dimX - 1, Math.floor((x - minX) / cellSize) + radCells);
    const cy0 = Math.max(0, Math.floor((y - minY) / cellSize) - radCells);
    const cy1 = Math.min(dimY - 1, Math.floor((y - minY) / cellSize) + radCells);
    const cz0 = Math.max(0, Math.floor((z - minZ) / cellSize) - radCells);
    const cz1 = Math.min(dimZ - 1, Math.floor((z - minZ) / cellSize) + radCells);

    let bestIdx = -1;
    let bestDistSq = maxRangeKly * maxRangeKly;
    for (let cy = cy0; cy <= cy1; cy++) {
      const yOff = cy * dimZ;
      for (let cz = cz0; cz <= cz1; cz++) {
        const yzOff = (yOff + cz) * dimX;
        for (let cx = cx0; cx <= cx1; cx++) {
          const cellIdx = yzOff + cx;
          if (this.cellUnconquered[cellIdx] <= 0) continue;
          for (let p = cellStart[cellIdx], end = cellStart[cellIdx + 1]; p < end; p++) {
            const s = cellStars[p];
            if (this.starOwner[s] !== -1) continue;
            const s3 = s * 3;
            const dx = positions[s3] - x;
            const dy = positions[s3 + 1] - y;
            const dz = positions[s3 + 2] - z;
            const dSq = dx * dx + dy * dy + dz * dz;
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestIdx = s;
            }
          }
        }
      }
    }
    return bestIdx;
  }

  /**
   * Advances simulation with an 8ms CPU frame budget so FPS stays smooth
   * even during dense mid-galaxy / galactic-core colonization surges.
   */
  step(dtSeconds, forceProcess = false) {
    if (this.isRunning && dtSeconds > 0) {
      this.simTimeYears += dtSeconds * this.timeRateYearsPerSec;
    }

    this.galaxy.material.uniforms.uSimTime.value = this.simTimeYears;
    const adaptiveFade = Math.max(35_000, Math.min(1_800_000, this.timeRateYearsPerSec * 1.4));
    this.galaxy.material.uniforms.uFrontierFade.value = adaptiveFade;

    if (!this.isRunning && !forceProcess) return false;
    if (this.heap.size === 0) return false;

    const { positions, civColors, conquered, conquerTime, geometry, spatialGrid } = this.galaxy;
    const starOwner = this.starOwner;
    const bestArrival = this.bestArrivalTime;
    const starCell = spatialGrid.starCell;
    const cellUnconquered = this.cellUnconquered;
    const now = this.simTimeYears;

    let minDirtyStar = this.galaxy.starCount;
    let maxDirtyStar = -1;
    let processed = 0;

    // Give forceProcess (e.g. recompute after remove) a generous budget; normal frames get 8ms
    const timeBudgetMs = forceProcess ? 45.0 : 8.0;
    const tStart = performance.now();

    while (this.heap.size > 0 && this.heap.peek().time <= now) {
      if ((processed & 255) === 255 && performance.now() - tStart >= timeBudgetMs) {
        break;
      }

      const ev = this.heap.pop();
      processed++;

      const civ = this.civById.get(ev.civId);
      if (!civ) continue;

      if (ev.type === EVENT_ARRIVE) {
        const target = ev.toStar;
        if (starOwner[target] !== -1) continue;

        starOwner[target] = civ.id;
        cellUnconquered[starCell[target]]--;
        civ.conqueredCount++;
        this.totalConquered++;

        const t3 = target * 3;
        conquered[target] = 1.0;
        conquerTime[target] = ev.time;
        civColors[t3] = civ.r;
        civColors[t3 + 1] = civ.g;
        civColors[t3 + 2] = civ.b;

        if (target < minDirtyStar) minDirtyStar = target;
        if (target > maxDirtyStar) maxDirtyStar = target;

        if (ev.fromStar !== -1 && this.linkCount < this.galaxy.starCount) {
          const f3 = ev.fromStar * 3;
          const l6 = this.linkCount * 6;
          const l2 = this.linkCount * 2;

          this.linkPositions[l6] = positions[f3];
          this.linkPositions[l6 + 1] = positions[f3 + 1];
          this.linkPositions[l6 + 2] = positions[f3 + 2];
          this.linkPositions[l6 + 3] = positions[t3];
          this.linkPositions[l6 + 4] = positions[t3 + 1];
          this.linkPositions[l6 + 5] = positions[t3 + 2];

          this.linkColors[l6] = civ.r;
          this.linkColors[l6 + 1] = civ.g;
          this.linkColors[l6 + 2] = civ.b;
          this.linkColors[l6 + 3] = civ.r;
          this.linkColors[l6 + 4] = civ.g;
          this.linkColors[l6 + 5] = civ.b;

          this.linkTimes[l2] = ev.launchTime;
          this.linkTimes[l2 + 1] = ev.time;

          this.linkCount++;
        }

        // Newly conquered star becomes its own center of expansion after settling
        this.heap.push({
          time: ev.time + civ.settleTimeYears,
          type: EVENT_LAUNCH,
          civId: civ.id,
          fromStar: target,
          wave: 0,
        });
      } else if (ev.type === EVENT_LAUNCH) {
        const hub = ev.fromStar;
        const invSpeedKly = 1000.0 / civ.speedC;
        const maxBranches = 3;

        let count = this._queryNearbyUnconquered(
          hub,
          3.2,
          maxBranches,
          civ.id,
          ev.time,
          invSpeedKly
        );

        if (count === 0 && ev.wave === 0) {
          // Longer-range inter-arm / halo bridge jump
          count = this._queryNearbyUnconquered(
            hub,
            8.5,
            2,
            civ.id,
            ev.time,
            invSpeedKly
          );
        }

        for (let i = 0; i < count; i++) {
          const target = _topTarget[i];
          const arrival = _topArrival[i];
          if (arrival < bestArrival[target]) {
            bestArrival[target] = arrival;
            this.heap.push({
              time: arrival,
              type: EVENT_ARRIVE,
              civId: civ.id,
              fromStar: hub,
              toStar: target,
              launchTime: ev.time,
            });

            if (arrival > now && this.activeFlights.length < 4000) {
              this.activeFlights.push({
                fromStar: hub,
                toStar: target,
                launchTime: ev.time,
                arrivalTime: arrival,
                r: civ.r,
                g: civ.g,
                b: civ.b,
              });
            }
          }
        }

        if (count === maxBranches && ev.wave < 1) {
          this.heap.push({
            time: ev.time + civ.settleTimeYears * 2.5,
            type: EVENT_LAUNCH,
            civId: civ.id,
            fromStar: hub,
            wave: ev.wave + 1,
          });
        }
      }
    }

    // Prune completed or overtaken active flights
    if (this.activeFlights.length > 0) {
      let write = 0;
      for (let i = 0; i < this.activeFlights.length; i++) {
        const f = this.activeFlights[i];
        if (f.arrivalTime > now && starOwner[f.toStar] === -1) {
          this.activeFlights[write++] = f;
        }
      }
      this.activeFlights.length = write;
    }

    if (maxDirtyStar >= minDirtyStar) {
      const span = maxDirtyStar - minDirtyStar + 1;
      const aConq = geometry.attributes.aConquered;
      const aTime = geometry.attributes.aConquerTime;
      const aCol = geometry.attributes.aCivColor;

      aConq.clearUpdateRanges();
      aConq.addUpdateRange(minDirtyStar, span);
      aConq.needsUpdate = true;

      aTime.clearUpdateRanges();
      aTime.addUpdateRange(minDirtyStar, span);
      aTime.needsUpdate = true;

      aCol.clearUpdateRanges();
      aCol.addUpdateRange(minDirtyStar * 3, span * 3);
      aCol.needsUpdate = true;
      return true;
    }

    return false;
  }

  getUniverseAgeYears() {
    return this.universeStartAgeYears + this.simTimeYears;
  }

  getGalaxyConqueredFraction() {
    return this.totalConquered / this.galaxy.starCount;
  }

  getExtrapolatedMilkyWayStars(simulatedCount) {
    return (simulatedCount / this.galaxy.starCount) * MILKY_WAY_REAL_STARS;
  }
}
