import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SOL_POSITION, GALAXY_RADIUS_KLY, findNearestStar } from './galaxy.js';
import { UNIVERSE_PRESENT_AGE_YEARS } from './simulation.js';

const MAX_ACTIVE_FLIGHTS_RENDERED = 6000;

// Real Voyager 1 & 2 interstellar parameters
// Voyager 1: ~17.0 km/s (~0.0000567c), heading toward Ophiuchus (l ≈ 31°, b ≈ +23°, above disk)
// Voyager 2: ~15.4 km/s (~0.0000513c), heading toward Pavo/Telescopium (l ≈ 339°, b ≈ -32°, below disk)
export const VOYAGER1_SPEED_C = 17.0 / 299792.458;
export const VOYAGER1_INITIAL_LY = 0.00265; // ~168 AU (2026)
export const VOYAGER1_DIR = new THREE.Vector3(0.474, 0.391, -0.789).normalize();

export const VOYAGER2_SPEED_C = 15.4 / 299792.458;
export const VOYAGER2_INITIAL_LY = 0.00223; // ~141 AU (2026)
export const VOYAGER2_DIR = new THREE.Vector3(-0.304, -0.530, -0.792).normalize();

/**
 * Manages the Three.js WebGL scene, camera, OrbitControls, Milky Way starfield,
 * galactic reference rings, Sol (Earth) marker, live star-to-star colony ship
 * transits, branching colonization web, and 3D click-to-place raycasting.
 */
export class GalaxyRenderer {
  constructor(container, galaxy) {
    this.container = container;
    this.galaxy = galaxy;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x03050a);

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 1500);
    this.camera.position.set(0, 58, 92);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.minDistance = 0.35;
    this.controls.maxDistance = 280;
    this.controls.target.set(0, 0, 0);

    this._camAnim = null;

    // Add Milky Way starfield
    this.scene.add(this.galaxy.points);

    // Distant deep-space background stars
    this._createBackgroundStars();

    // Galactic reference scale rings (15k, 26k Sol orbit, 50k ly)
    this.gridGroup = this._createGalacticGrid();
    this.scene.add(this.gridGroup);

    // Sol (Earth) beacon marker
    this.solMarker = this._createSolMarker();
    this.scene.add(this.solMarker);

    // Voyager 1 & 2 spacecraft markers & 3D trajectory trails from Sol
    this.showVoyager = true;
    this.voyager1Position = SOL_POSITION.clone();
    this.voyager2Position = SOL_POSITION.clone();
    this.voyagerGroup = new THREE.Group();
    this._voyager1 = this._createProbeVisual('✦ VOYAGER 1', 0xfbbf24, '#fde047', VOYAGER1_DIR);
    this._voyager2 = this._createProbeVisual('✦ VOYAGER 2', 0xfb923c, '#fdba74', VOYAGER2_DIR);
    this.voyagerGroup.add(this._voyager1.group);
    this.voyagerGroup.add(this._voyager2.group);
    this.scene.add(this.voyagerGroup);

    // Colonization web (completed star-to-star links) + live in-flight colony ships
    this.showPaths = true;
    this._uploadedLinkCount = 0;
    this._webBuffersBound = false;
    this._initColonizationWeb(galaxy.starCount);
    this._initActiveFlightsVisuals();

    // Group holding civilization homeworld origin beacons
    this.civVisualsGroup = new THREE.Group();
    this.scene.add(this.civVisualsGroup);
    this.civMeshes = new Map(); // civId -> { group, beacon, ring }
    this._originRingGeo = new THREE.RingGeometry(0.65, 0.9, 28);
    this._originRingGeo.rotateX(-Math.PI / 2);

    // Hover preview ring for click-to-place mode
    this.placementMode = false;
    this.placementCallback = null;
    this.raycaster = new THREE.Raycaster();
    this.galacticPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.hoverMarker = this._createHoverMarker();
    this.hoverMarker.visible = false;
    this.scene.add(this.hoverMarker);

    this._bindEvents();
  }

  _initColonizationWeb(starCount) {
    if (this.webLines) {
      this.scene.remove(this.webLines);
      this.webLines.geometry.dispose();
      this.webLines.material.dispose();
    }

    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(new Float32Array(starCount * 6), 3);
    const colAttr = new THREE.BufferAttribute(new Float32Array(starCount * 6), 3);
    const timeAttr = new THREE.BufferAttribute(new Float32Array(starCount * 2), 1);

    posAttr.setUsage(THREE.DynamicDrawUsage);
    colAttr.setUsage(THREE.DynamicDrawUsage);
    timeAttr.setUsage(THREE.DynamicDrawUsage);

    geo.setAttribute('position', posAttr);
    geo.setAttribute('aColor', colAttr);
    geo.setAttribute('aTime', timeAttr);
    geo.setDrawRange(0, 0);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uSimTime: { value: 0.0 },
        uFadeWindow: { value: 450_000.0 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aTime;
        uniform float uSimTime;
        uniform float uFadeWindow;
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          float age = max(0.0, uSimTime - aTime);
          float fresh = exp(-age / max(20000.0, uFadeWindow));
          // Delicate branching web: fresh hops stand out in civ color without blowing out to white
          vAlpha = 0.04 + fresh * 0.16;
          vColor = mix(aColor, vec3(1.0), fresh * 0.12);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          gl_FragColor = vec4(vColor, vAlpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.webLines = new THREE.LineSegments(geo, mat);
    this.webLines.frustumCulled = false;
    this.webLines.visible = this.showPaths;
    this._uploadedLinkCount = 0;
    this._webBuffersBound = false;
    this.scene.add(this.webLines);
  }

  _initActiveFlightsVisuals() {
    // 1. Active transit beams (from parent hub to current ship position)
    const beamPos = new Float32Array(MAX_ACTIVE_FLIGHTS_RENDERED * 6);
    const beamCol = new Float32Array(MAX_ACTIVE_FLIGHTS_RENDERED * 6);
    const beamGeo = new THREE.BufferGeometry();
    const beamPosAttr = new THREE.BufferAttribute(beamPos, 3);
    const beamColAttr = new THREE.BufferAttribute(beamCol, 3);
    beamPosAttr.setUsage(THREE.DynamicDrawUsage);
    beamColAttr.setUsage(THREE.DynamicDrawUsage);
    beamGeo.setAttribute('position', beamPosAttr);
    beamGeo.setAttribute('color', beamColAttr);
    beamGeo.setDrawRange(0, 0);

    const beamMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    this.flightBeams = new THREE.LineSegments(beamGeo, beamMat);
    this.flightBeams.frustumCulled = false;
    this.flightBeams.visible = this.showPaths;
    this.scene.add(this.flightBeams);

    // 2. Bright moving colony ship heads at the tip of each active transit beam
    const headPos = new Float32Array(MAX_ACTIVE_FLIGHTS_RENDERED * 3);
    const headCol = new Float32Array(MAX_ACTIVE_FLIGHTS_RENDERED * 3);
    const headGeo = new THREE.BufferGeometry();
    const headPosAttr = new THREE.BufferAttribute(headPos, 3);
    const headColAttr = new THREE.BufferAttribute(headCol, 3);
    headPosAttr.setUsage(THREE.DynamicDrawUsage);
    headColAttr.setUsage(THREE.DynamicDrawUsage);
    headGeo.setAttribute('position', headPosAttr);
    headGeo.setAttribute('color', headColAttr);
    headGeo.setDrawRange(0, 0);

    const headMat = new THREE.PointsMaterial({
      size: 2.2,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      sizeAttenuation: false,
      blending: THREE.NormalBlending,
    });

    this.flightHeads = new THREE.Points(headGeo, headMat);
    this.flightHeads.frustumCulled = false;
    this.flightHeads.visible = this.showPaths;
    this.scene.add(this.flightHeads);
  }

  _createBackgroundStars() {
    const count = 2200;
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r = 380 + Math.random() * 260;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      pos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      pos[i * 3 + 1] = r * Math.cos(phi);
      pos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      const tint = 0.55 + Math.random() * 0.45;
      col[i * 3] = tint * (0.85 + Math.random() * 0.15);
      col[i * 3 + 1] = tint * (0.88 + Math.random() * 0.12);
      col[i * 3 + 2] = tint;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({
      size: 1.15,
      vertexColors: true,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      sizeAttenuation: false,
    });
    const bgStars = new THREE.Points(geo, mat);
    this.scene.add(bgStars);
  }

  _createGalacticGrid() {
    const group = new THREE.Group();
    const radii = [
      { r: 15, opacity: 0.08, color: 0x60a5fa },
      { r: 26, opacity: 0.14, color: 0x38bdf8 },
      { r: 50, opacity: 0.12, color: 0x60a5fa },
    ];

    for (const item of radii) {
      const pts = [];
      const segments = 128;
      for (let i = 0; i <= segments; i++) {
        const a = (i / segments) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * item.r, -0.05, Math.sin(a) * item.r));
      }
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: item.color,
        transparent: true,
        opacity: item.opacity,
        depthWrite: false,
      });
      group.add(new THREE.Line(geo, mat));
    }

    const axisGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-52, -0.05, 0),
      new THREE.Vector3(52, -0.05, 0),
      new THREE.Vector3(0, -0.05, -52),
      new THREE.Vector3(0, -0.05, 52),
    ]);
    const axisMat = new THREE.LineBasicMaterial({
      color: 0x60a5fa,
      transparent: true,
      opacity: 0.07,
      depthWrite: false,
    });
    group.add(new THREE.LineSegments(axisGeo, axisMat));

    return group;
  }

  _createSolMarker() {
    const group = new THREE.Group();
    group.position.copy(SOL_POSITION);

    const ringGeo = new THREE.RingGeometry(0.9, 1.15, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    group.add(new THREE.Mesh(ringGeo, ringMat));

    const pinGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 3.2, 0),
    ]);
    const pinMat = new THREE.LineBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.75,
    });
    group.add(new THREE.Line(pinGeo, pinMat));

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.font = '600 22px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(56, 189, 248, 0.95)';
    ctx.fillText('SOL (EARTH)', 128, 32);

    const tex = new THREE.CanvasTexture(canvas);
    const spriteMat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.position.set(0, 4.6, 0);
    sprite.scale.set(9.5, 2.4, 1);
    group.add(sprite);

    return group;
  }

  _createProbeVisual(labelText, hexColor, cssColor, dirVec) {
    const group = new THREE.Group();

    const probe = new THREE.Group();
    probe.position.copy(SOL_POSITION);

    const bodyGeo = new THREE.OctahedronGeometry(0.18, 0);
    const bodyMat = new THREE.MeshBasicMaterial({ color: hexColor });
    probe.add(new THREE.Mesh(bodyGeo, bodyMat));

    const haloGeo = new THREE.RingGeometry(0.32, 0.45, 28);
    haloGeo.rotateX(-Math.PI / 2);
    const haloMat = new THREE.MeshBasicMaterial({
      color: hexColor,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    probe.add(new THREE.Mesh(haloGeo, haloMat));

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.font = '700 22px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = cssColor;
    ctx.fillText(labelText, 128, 32);

    const tex = new THREE.CanvasTexture(canvas);
    const spriteMat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.position.set(0, 1.45, 0);
    sprite.scale.set(6.4, 1.6, 1);
    probe.add(sprite);

    group.add(probe);

    // Trajectory trail from Sol to probe
    const trailPos = new Float32Array([
      SOL_POSITION.x, SOL_POSITION.y, SOL_POSITION.z,
      SOL_POSITION.x, SOL_POSITION.y, SOL_POSITION.z,
    ]);
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
    const trailMat = new THREE.LineBasicMaterial({
      color: hexColor,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const trail = new THREE.Line(trailGeo, trailMat);
    trail.frustumCulled = false;
    group.add(trail);

    // Subtle future heading vector (3.0 kly preview ray so diverging 3D paths are clear)
    const headingEnd = SOL_POSITION.clone().addScaledVector(dirVec, 3.0);
    const headingGeo = new THREE.BufferGeometry().setFromPoints([SOL_POSITION, headingEnd]);
    const headingMat = new THREE.LineBasicMaterial({
      color: hexColor,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    const heading = new THREE.Line(headingGeo, headingMat);
    group.add(heading);

    return { group, probe, trail };
  }

  _updateVoyager(sim) {
    const currentAge = sim.getUniverseAgeYears();
    const dt = currentAge - UNIVERSE_PRESENT_AGE_YEARS;
    const launched = dt >= 0;

    this.voyagerGroup.visible = this.showVoyager && launched;
    if (!launched) {
      this.voyager1Position.copy(SOL_POSITION);
      this.voyager2Position.copy(SOL_POSITION);
      return;
    }

    const updateOne = (visual, posOut, initialLy, speedC, dir) => {
      const distKly = (initialLy + dt * speedC) / 1000.0;
      posOut.copy(SOL_POSITION).addScaledVector(dir, distKly);
      visual.probe.position.copy(posOut);

      const camDist = this.camera.position.distanceTo(posOut);
      const scale = Math.max(0.32, Math.min(2.2, camDist / 28));
      visual.probe.scale.setScalar(scale);

      const arr = visual.trail.geometry.attributes.position.array;
      arr[3] = posOut.x;
      arr[4] = posOut.y;
      arr[5] = posOut.z;
      visual.trail.geometry.attributes.position.needsUpdate = true;
    };

    updateOne(this._voyager1, this.voyager1Position, VOYAGER1_INITIAL_LY, VOYAGER1_SPEED_C, VOYAGER1_DIR);
    updateOne(this._voyager2, this.voyager2Position, VOYAGER2_INITIAL_LY, VOYAGER2_SPEED_C, VOYAGER2_DIR);
  }
  _createHoverMarker() {
    const group = new THREE.Group();
    const ringGeo = new THREE.RingGeometry(1.1, 1.5, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x5eead4,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    group.add(new THREE.Mesh(ringGeo, ringMat));

    const dotGeo = new THREE.SphereGeometry(0.42, 16, 16);
    const dotMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    group.add(new THREE.Mesh(dotGeo, dotMat));
    return group;
  }

  replaceGalaxy(newGalaxy) {
    this.scene.remove(this.galaxy.points);
    this.galaxy.geometry.dispose();
    this.galaxy.material.dispose();
    this.galaxy = newGalaxy;
    this.scene.add(this.galaxy.points);
    this._initColonizationWeb(newGalaxy.starCount);
  }

  /**
   * Syncs origin beacons, completed star-to-star colonization web, and live in-flight ships.
   */
  syncSimulation(sim) {
    const civilizations = sim.civilizations;
    const activeIds = new Set(civilizations.map((c) => c.id));

    // Remove beacons for deleted civilizations
    for (const [id, entry] of this.civMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.civVisualsGroup.remove(entry.group);
        entry.beacon.material.dispose();
        entry.ring.material.dispose();
        this.civMeshes.delete(id);
      }
    }

    // Add homeworld origin beacons
    for (const civ of civilizations) {
      if (!this.civMeshes.has(civ.id)) {
        const group = new THREE.Group();
        group.position.copy(civ.origin);
        const col = new THREE.Color(civ.colorHex);

        const beaconGeo = new THREE.SphereGeometry(0.42, 14, 14);
        const beaconMat = new THREE.MeshBasicMaterial({ color: col });
        const beacon = new THREE.Mesh(beaconGeo, beaconMat);
        group.add(beacon);

        const ringMat = new THREE.MeshBasicMaterial({
          color: col,
          transparent: true,
          opacity: 0.8,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const ring = new THREE.Mesh(this._originRingGeo, ringMat);
        group.add(ring);

        this.civVisualsGroup.add(group);
        this.civMeshes.set(civ.id, { group, beacon, ring });
      }
    }

    // Update Voyager 1 spacecraft position & golden trail
    this._updateVoyager(sim);

    // Update colonization web uniforms
    this.webLines.material.uniforms.uSimTime.value = sim.simTimeYears;
    const adaptiveFade = Math.max(80_000, Math.min(2_200_000, sim.timeRateYearsPerSec * 2.2));
    this.webLines.material.uniforms.uFadeWindow.value = adaptiveFade;

    const geo = this.webLines.geometry;

    // Bind simulation's typed arrays directly (zero JS copy!)
    if (!this._webBuffersBound || geo.attributes.position.array !== sim.linkPositions) {
      const posAttr = new THREE.BufferAttribute(sim.linkPositions, 3);
      const colAttr = new THREE.BufferAttribute(sim.linkColors, 3);
      const timeAttr = new THREE.BufferAttribute(sim.linkTimes, 1);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      colAttr.setUsage(THREE.DynamicDrawUsage);
      timeAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', posAttr);
      geo.setAttribute('aColor', colAttr);
      geo.setAttribute('aTime', timeAttr);
      this._webBuffersBound = true;
      this._uploadedLinkCount = 0;
    }

    if (sim.linksReset) {
      this._uploadedLinkCount = 0;
      sim.linksReset = false;
      geo.setDrawRange(0, sim.linkCount * 2);
    }

    // Incremental GPU upload: only push newly added links via addUpdateRange (gl.bufferSubData)
    if (sim.linkCount > this._uploadedLinkCount) {
      const startLink = this._uploadedLinkCount;
      const addedLinks = sim.linkCount - startLink;

      const posAttr = geo.attributes.position;
      const colAttr = geo.attributes.aColor;
      const timeAttr = geo.attributes.aTime;

      posAttr.clearUpdateRanges();
      posAttr.addUpdateRange(startLink * 6, addedLinks * 6);
      posAttr.needsUpdate = true;

      colAttr.clearUpdateRanges();
      colAttr.addUpdateRange(startLink * 6, addedLinks * 6);
      colAttr.needsUpdate = true;

      timeAttr.clearUpdateRanges();
      timeAttr.addUpdateRange(startLink * 2, addedLinks * 2);
      timeAttr.needsUpdate = true;

      geo.setDrawRange(0, sim.linkCount * 2);
      this._uploadedLinkCount = sim.linkCount;
    }

    // Update live in-flight colony ships & transit beams
    if (!this.showPaths) return;

    const flights = sim.activeFlights;
    const now = sim.simTimeYears;
    const starPos = this.galaxy.positions;

    const beamPos = this.flightBeams.geometry.attributes.position.array;
    const beamCol = this.flightBeams.geometry.attributes.color.array;
    const headPos = this.flightHeads.geometry.attributes.position.array;
    const headCol = this.flightHeads.geometry.attributes.color.array;

    const renderCount = Math.min(flights.length, MAX_ACTIVE_FLIGHTS_RENDERED);
    let drawn = 0;

    for (let i = 0; i < renderCount; i++) {
      const f = flights[i];
      const duration = f.arrivalTime - f.launchTime;
      if (duration <= 0) continue;
      const p = (now - f.launchTime) / duration;
      if (p < 0 || p > 1) continue;

      const a3 = f.fromStar * 3;
      const b3 = f.toStar * 3;
      const ax = starPos[a3];
      const ay = starPos[a3 + 1];
      const az = starPos[a3 + 2];

      const curX = ax + (starPos[b3] - ax) * p;
      const curY = ay + (starPos[b3 + 1] - ay) * p;
      const curZ = az + (starPos[b3 + 2] - az) * p;

      const d6 = drawn * 6;
      beamPos[d6] = ax;
      beamPos[d6 + 1] = ay;
      beamPos[d6 + 2] = az;
      beamPos[d6 + 3] = curX;
      beamPos[d6 + 4] = curY;
      beamPos[d6 + 5] = curZ;

      // Tail is civilization color, tip is slightly brighter civ color
      beamCol[d6] = f.r * 0.65;
      beamCol[d6 + 1] = f.g * 0.65;
      beamCol[d6 + 2] = f.b * 0.65;
      beamCol[d6 + 3] = Math.min(1, f.r * 0.85 + 0.2);
      beamCol[d6 + 4] = Math.min(1, f.g * 0.85 + 0.2);
      beamCol[d6 + 5] = Math.min(1, f.b * 0.85 + 0.2);

      const d3 = drawn * 3;
      headPos[d3] = curX;
      headPos[d3 + 1] = curY;
      headPos[d3 + 2] = curZ;

      headCol[d3] = Math.min(1, f.r * 0.75 + 0.3);
      headCol[d3 + 1] = Math.min(1, f.g * 0.75 + 0.3);
      headCol[d3 + 2] = Math.min(1, f.b * 0.75 + 0.3);

      drawn++;
    }

    this.flightBeams.geometry.setDrawRange(0, drawn * 2);
    this.flightBeams.geometry.attributes.position.needsUpdate = true;
    this.flightBeams.geometry.attributes.color.needsUpdate = true;

    this.flightHeads.geometry.setDrawRange(0, drawn);
    this.flightHeads.geometry.attributes.position.needsUpdate = true;
    this.flightHeads.geometry.attributes.color.needsUpdate = true;
  }

  setShowPaths(enabled) {
    this.showPaths = enabled;
    this.webLines.visible = enabled;
    this.flightBeams.visible = enabled;
    this.flightHeads.visible = enabled;
  }

  setShowSol(enabled) {
    this.solMarker.visible = enabled;
  }

  setShowVoyager(enabled) {
    this.showVoyager = enabled;
  }

  setShowGrid(enabled) {
    this.gridGroup.visible = enabled;
  }

  setPlacementMode(active, colorHex, onPick) {
    this.placementMode = active;
    this.placementCallback = onPick || null;
    this.hoverMarker.visible = false;
    this.container.classList.toggle('placing', active);
    if (active && colorHex) {
      this.hoverMarker.children[0].material.color.set(colorHex);
    }
  }

  animateCameraTo(position, target, durationMs = 750) {
    this._camAnim = {
      startPos: this.camera.position.clone(),
      endPos: position.clone(),
      startTarget: this.controls.target.clone(),
      endTarget: target.clone(),
      startTime: performance.now(),
      durationMs,
    };
  }

  setCameraPreset(preset) {
    if (preset === 'top') {
      this.animateCameraTo(new THREE.Vector3(0, 128, 0.01), new THREE.Vector3(0, 0, 0));
    } else if (preset === 'edge') {
      this.animateCameraTo(new THREE.Vector3(0, 6, 118), new THREE.Vector3(0, 0, 0));
    } else if (preset === 'sol') {
      this.animateCameraTo(
        new THREE.Vector3(SOL_POSITION.x + 8, SOL_POSITION.y + 10, SOL_POSITION.z + 16),
        SOL_POSITION.clone()
      );
    } else if (preset === 'voyager' || preset === 'voyager1') {
      const target = this.voyager1Position.clone();
      this.animateCameraTo(
        target.clone().add(new THREE.Vector3(2.4, 1.6, 3.6)),
        target
      );
    } else if (preset === 'voyager2') {
      const target = this.voyager2Position.clone();
      this.animateCameraTo(
        target.clone().add(new THREE.Vector3(2.4, 1.2, 3.6)),
        target
      );
    } else if (preset === 'voyagers') {
      const mid = this.voyager1Position.clone().add(this.voyager2Position).multiplyScalar(0.5);
      const span = Math.max(2.5, this.voyager1Position.distanceTo(this.voyager2Position) * 1.45);
      this.animateCameraTo(
        mid.clone().add(new THREE.Vector3(span * 0.9, span * 0.55, span * 1.35)),
        mid
      );
    } else {
      this.animateCameraTo(new THREE.Vector3(0, 58, 92), new THREE.Vector3(0, 0, 0));
    }
  }

  focusOnPoint(point) {
    const offset = new THREE.Vector3(10, 14, 18);
    this.animateCameraTo(point.clone().add(offset), point.clone());
  }

  _getGalacticPlaneIntersection(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    const intersected = this.raycaster.ray.intersectPlane(this.galacticPlane, hit);
    if (!intersected) return null;
    if (hit.length() > GALAXY_RADIUS_KLY * 1.15) return null;
    return hit;
  }

  _bindEvents() {
    const dom = this.renderer.domElement;

    dom.addEventListener('pointermove', (e) => {
      if (!this.placementMode) return;
      const hit = this._getGalacticPlaneIntersection(e.clientX, e.clientY);
      if (hit) {
        this.hoverMarker.position.copy(hit);
        this.hoverMarker.visible = true;
      } else {
        this.hoverMarker.visible = false;
      }
    });

    let pointerDownPos = null;
    dom.addEventListener('pointerdown', (e) => {
      if (this._camAnim) this._camAnim = null;
      if (this.placementMode && e.button === 0) {
        pointerDownPos = { x: e.clientX, y: e.clientY };
      }
    });

    dom.addEventListener('pointerup', (e) => {
      if (!this.placementMode || !pointerDownPos || e.button !== 0) return;
      const dx = e.clientX - pointerDownPos.x;
      const dy = e.clientY - pointerDownPos.y;
      pointerDownPos = null;
      if (dx * dx + dy * dy > 36) return;

      const hit = this._getGalacticPlaneIntersection(e.clientX, e.clientY);
      if (!hit) return;

      const nearestIdx = findNearestStar(
        this.galaxy.positions,
        this.galaxy.starCount,
        hit.x,
        hit.y,
        hit.z
      );
      const i3 = nearestIdx * 3;
      const starPos = new THREE.Vector3(
        this.galaxy.positions[i3],
        this.galaxy.positions[i3 + 1],
        this.galaxy.positions[i3 + 2]
      );

      if (this.placementCallback) {
        this.placementCallback(starPos);
      }
    });

    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(pr);
    this.galaxy.material.uniforms.uPixelRatio.value = pr;
  }

  render() {
    if (this._camAnim) {
      const t = Math.min(1, (performance.now() - this._camAnim.startTime) / this._camAnim.durationMs);
      const ease = 1 - Math.pow(1 - t, 3);
      this.camera.position.lerpVectors(this._camAnim.startPos, this._camAnim.endPos, ease);
      this.controls.target.lerpVectors(this._camAnim.startTarget, this._camAnim.endTarget, ease);
      if (t >= 1) this._camAnim = null;
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
