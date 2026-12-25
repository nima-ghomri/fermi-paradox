import * as THREE from 'three';
import { createMilkyWayGalaxy, SOL_POSITION, findNearestStar } from './galaxy.js';
import { FermiSimulation } from './simulation.js';
import { GalaxyRenderer } from './renderer.js';
import { SimulationUI, CIV_PALETTE } from './ui.js';

const container = document.getElementById('canvas-container');

// 1. Generate the 3D Milky Way starfield (100,000 individual 3D stars)
let galaxy = createMilkyWayGalaxy(100_000);

// 2. Initialize simulation engine & 3D WebGL renderer
const sim = new FermiSimulation(galaxy);
const renderer = new GalaxyRenderer(container, galaxy);

// Helper to snap a rough galactic coordinate to an actual 3D star
function snapToStar(x, y, z) {
  const idx = findNearestStar(galaxy.positions, galaxy.starCount, x, y, z);
  const i3 = idx * 3;
  return new THREE.Vector3(
    galaxy.positions[i3],
    galaxy.positions[i3 + 1],
    galaxy.positions[i3 + 2]
  );
}

// Built-in Fermi Paradox scenarios
function loadScenario(scenarioId) {
  sim.clearCivilizations();
  sim.isRunning = true;

  if (scenarioId === 'classic') {
    sim.timeRateYearsPerSec = 250_000;
    sim.addCivilization({
      name: 'Humanity (Sol)',
      colorHex: CIV_PALETTE[0],
      speedC: 0.01, // 1% speed of light (~10 Myr to cross Milky Way)
      origin: SOL_POSITION.clone(),
    });
  } else if (scenarioId === 'race') {
    sim.timeRateYearsPerSec = 200_000;
    sim.addCivilization({
      name: 'Terran Union',
      colorHex: CIV_PALETTE[0],
      speedC: 0.015,
      origin: SOL_POSITION.clone(),
    });
    sim.addCivilization({
      name: 'Perseus Swarm',
      colorHex: CIV_PALETTE[1],
      speedC: 0.045,
      origin: snapToStar(-22, 0.2, -18),
    });
    sim.addCivilization({
      name: 'Scutum Elders',
      colorHex: CIV_PALETTE[3],
      speedC: 0.006,
      origin: snapToStar(20, -0.1, -10),
    });
  } else if (scenarioId === 'core-vs-rim') {
    sim.timeRateYearsPerSec = 300_000;
    sim.addCivilization({
      name: 'Galactic Core Empire',
      colorHex: CIV_PALETTE[3],
      speedC: 0.005,
      origin: snapToStar(1.5, 0.1, -1.2),
      spawnTime: 0,
    });
    sim.addCivilization({
      name: 'Outer Rim Nomads',
      colorHex: CIV_PALETTE[2],
      speedC: 0.03,
      origin: snapToStar(-32, 0.3, 18),
      spawnTime: 1_500_000, // Emerges 1.5 Myr later, but spreads 6x faster
    });
  } else if (scenarioId === 'von-neumann') {
    sim.timeRateYearsPerSec = 60_000;
    sim.addCivilization({
      name: 'Von Neumann Probes',
      colorHex: CIV_PALETTE[4],
      speedC: 0.1, // 10% light speed (~1 Myr to colonize entire galaxy)
      origin: SOL_POSITION.clone(),
    });
  }

  renderer.syncCivilizations(sim.civilizations);
  if (ui) {
    ui._setTimeRate(sim.timeRateYearsPerSec);
    ui.syncPlayPauseButton();
  }
}

// 3. Initialize interactive HUD
const ui = new SimulationUI({
  sim,
  renderer,
  onStarCountChange(newCount) {
    galaxy = createMilkyWayGalaxy(newCount);
    renderer.replaceGalaxy(galaxy);
    sim.replaceGalaxy(galaxy);
    renderer.syncCivilizations(sim.civilizations);
  },
  onLoadScenario: loadScenario,
});

// Load the default Classic Fermi Paradox scenario
loadScenario('classic');
ui.setActiveScenarioBadge('classic');
ui.refreshCivList();
ui.updateTelemetry();

// 4. Main animation loop
let lastFrameTime = performance.now();
let lastHudUpdate = 0;

function animate(now) {
  requestAnimationFrame(animate);

  const dtSeconds = Math.min(0.1, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  sim.step(dtSeconds);
  renderer.syncCivilizations(sim.civilizations);
  renderer.render();

  // Throttle DOM text updates to ~15 Hz for buttery 60 FPS WebGL rendering
  if (now - lastHudUpdate > 65) {
    ui.updateTelemetry();
    lastHudUpdate = now;
  }
}

requestAnimationFrame(animate);
