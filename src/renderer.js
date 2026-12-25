import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SOL_POSITION, GALAXY_RADIUS_KLY, findNearestStar } from './galaxy.js';

/**
 * Manages the Three.js WebGL scene, camera, OrbitControls, Milky Way starfield,
 * galactic reference rings, Sol (Earth) marker, civilization wavefront shells,
 * and 3D click-to-place raycasting.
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
    this.controls.minDistance = 6;
    this.controls.maxDistance = 280;
    this.controls.target.set(0, 0, 0);

    // Camera animation target
    this._camAnim = null;

    // Add Milky Way starfield
    this.scene.add(this.galaxy.points);

    // Distant deep-space background stars (subtle depth cues)
    this._createBackgroundStars();

    // Galactic reference scale rings (10k, 26k Sol orbit, 50k ly)
    this.gridGroup = this._createGalacticGrid();
    this.scene.add(this.gridGroup);

    // Sol (Earth) beacon marker
    this.solMarker = this._createSolMarker();
    this.scene.add(this.solMarker);

    // Group holding civilization wavefront shells and origin beacons
    this.civVisualsGroup = new THREE.Group();
    this.scene.add(this.civVisualsGroup);
    this.civMeshes = new Map(); // civId -> { group, shell, ring, beacon }
    this.showShells = true;

    // Hover preview ring for click-to-place mode
    this.placementMode = false;
    this.placementCallback = null;
    this.raycaster = new THREE.Raycaster();
    this.galacticPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.hoverMarker = this._createHoverMarker();
    this.hoverMarker.visible = false;
    this.scene.add(this.hoverMarker);

    // Shared sphere geometry for wavefront shells
    this._shellGeo = new THREE.SphereGeometry(1, 36, 24);
    this._ringGeo = new THREE.RingGeometry(0.985, 1.0, 64);
    this._ringGeo.rotateX(-Math.PI / 2);

    this._bindEvents();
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
      { r: 26, opacity: 0.14, color: 0x38bdf8 }, // Sol galactic orbit (~26,000 ly)
      { r: 50, opacity: 0.12, color: 0x60a5fa }, // ~50,000 ly radius (100,000 ly diameter)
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

    // Subtle cardinal axis ticks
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

    // Subtle pulsing reticle ring
    const ringGeo = new THREE.RingGeometry(0.9, 1.15, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    group.add(ring);

    // Vertical pin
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

    // Crisp canvas sprite label "SOL (EARTH)"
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
  }

  syncCivilizations(civilizations) {
    const activeIds = new Set(civilizations.map((c) => c.id));

    // Remove meshes for deleted civilizations
    for (const [id, entry] of this.civMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.civVisualsGroup.remove(entry.group);
        entry.shell.material.dispose();
        entry.ring.material.dispose();
        entry.beacon.material.dispose();
        this.civMeshes.delete(id);
      }
    }

    // Add or update meshes
    for (const civ of civilizations) {
      let entry = this.civMeshes.get(civ.id);
      if (!entry) {
        const group = new THREE.Group();
        group.position.copy(civ.origin);

        const col = new THREE.Color(civ.colorHex);

        // Translucent 3D wavefront sphere
        const shellMat = new THREE.MeshBasicMaterial({
          color: col,
          transparent: true,
          opacity: 0.065,
          depthWrite: false,
          side: THREE.FrontSide,
          blending: THREE.AdditiveBlending,
        });
        const shell = new THREE.Mesh(this._shellGeo, shellMat);
        group.add(shell);

        // Crisp equatorial frontier ring
        const ringMat = new THREE.MeshBasicMaterial({
          color: col,
          transparent: true,
          opacity: 0.55,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
        });
        const ring = new THREE.Mesh(this._ringGeo, ringMat);
        group.add(ring);

        // Origin beacon dot
        const beaconGeo = new THREE.SphereGeometry(0.45, 12, 12);
        const beaconMat = new THREE.MeshBasicMaterial({
          color: col,
        });
        const beacon = new THREE.Mesh(beaconGeo, beaconMat);
        group.add(beacon);

        this.civVisualsGroup.add(group);
        entry = { group, shell, ring, beacon };
        this.civMeshes.set(civ.id, entry);
      }

      const r = civ.radiusKly;
      const visible = this.showShells && r > 0.2 && r < GALAXY_RADIUS_KLY * 2.5;
      entry.shell.visible = visible;
      entry.ring.visible = visible;
      if (visible) {
        entry.shell.scale.setScalar(r);
        entry.ring.scale.setScalar(r);
        // Gently fade shell opacity once it becomes huge so the starfield stays clear
        const fade = Math.max(0.015, 0.075 * (1 - r / 140));
        entry.shell.material.opacity = fade;
        entry.ring.material.opacity = Math.max(0.12, 0.52 * (1 - r / 150));
      }
    }
  }

  setShowShells(enabled) {
    this.showShells = enabled;
  }

  setShowSol(enabled) {
    this.solMarker.visible = enabled;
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
        new THREE.Vector3(SOL_POSITION.x + 12, SOL_POSITION.y + 14, SOL_POSITION.z + 24),
        SOL_POSITION.clone()
      );
    } else {
      // oblique 3D
      this.animateCameraTo(new THREE.Vector3(0, 58, 92), new THREE.Vector3(0, 0, 0));
    }
  }

  focusOnPoint(point) {
    const offset = new THREE.Vector3(16, 20, 28);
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
      // Ignore drags (orbiting while in placement mode)
      if (dx * dx + dy * dy > 36) return;

      const hit = this._getGalacticPlaneIntersection(e.clientX, e.clientY);
      if (!hit) return;

      // Snap to nearest actual 3D star in the Milky Way!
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
      // Cubic ease-out
      const ease = 1 - Math.pow(1 - t, 3);
      this.camera.position.lerpVectors(this._camAnim.startPos, this._camAnim.endPos, ease);
      this.controls.target.lerpVectors(this._camAnim.startTarget, this._camAnim.endTarget, ease);
      if (t >= 1) this._camAnim = null;
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
