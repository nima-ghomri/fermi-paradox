import * as THREE from 'three';

/**
 * Real Milky Way reference constants.
 * World units: 1 unit = 1,000 light-years (1 kly).
 */
export const MILKY_WAY_REAL_STARS = 100_000_000_000; // 100 billion stars
export const GALAXY_RADIUS_KLY = 52; // ~104,000 ly diameter
export const SOL_POSITION = new THREE.Vector3(0, 0.05, 26.0); // ~26,000 ly from galactic center

// Deterministic PRNG (Mulberry32) so the Milky Way looks consistently great
function createRng(seed = 421337) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussianRandom(rng) {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

// Realistic stellar spectral palette (O/B, A, F, G, K, M + rare H-II knot)
function pickStarColor(rng, population) {
  const r = rng();
  if (population === 'bulge' || population === 'bar') {
    // Older warm population (G, K, M giants & dwarfs)
    if (r < 0.35) return [1.0, 0.91, 0.75]; // Warm white-gold
    if (r < 0.72) return [1.0, 0.80, 0.56]; // Golden amber
    if (r < 0.92) return [0.98, 0.67, 0.44]; // Soft orange K-type
    return [1.0, 0.96, 0.88]; // Bright yellow-white core star
  }
  if (population === 'arm') {
    // Young hot spiral arm stars (O/B/A blue-white + occasional H-II pink/violet knot)
    if (r < 0.025) return [0.98, 0.52, 0.78]; // H-II star-forming nebula knot
    if (r < 0.34) return [0.62, 0.80, 1.0]; // O/B blue-white
    if (r < 0.66) return [0.82, 0.90, 1.0]; // A blue-white
    if (r < 0.86) return [0.98, 0.96, 0.90]; // F/G white-yellow
    return [1.0, 0.84, 0.64]; // K warm
  }
  if (population === 'halo') {
    // Metal-poor older halo & globular cluster stars
    if (r < 0.55) return [0.95, 0.89, 0.78];
    if (r < 0.85) return [0.85, 0.88, 0.98];
    return [1.0, 0.78, 0.58];
  }
  // Disk field stars
  if (r < 0.18) return [0.74, 0.86, 1.0];
  if (r < 0.52) return [0.94, 0.95, 0.98];
  if (r < 0.80) return [1.0, 0.90, 0.74];
  return [0.98, 0.74, 0.52];
}

/**
 * Generates a procedural 3D Milky Way starfield made purely of individual 3D stars.
 * Returns typed arrays + Three.js BufferGeometry & ShaderMaterial.
 */
export function createMilkyWayGalaxy(starCount = 100_000, seed = 421337) {
  const rng = createRng(seed);

  const positions = new Float32Array(starCount * 3);
  const baseColors = new Float32Array(starCount * 3);
  const civColors = new Float32Array(starCount * 3);
  const sizes = new Float32Array(starCount);
  const brightness = new Float32Array(starCount);
  const conquered = new Float32Array(starCount); // 0.0 = unconquered, 1.0 = conquered
  const conquerTime = new Float32Array(starCount); // sim year when conquered

  // Index 0 is always Sol (Earth)
  positions[0] = SOL_POSITION.x;
  positions[1] = SOL_POSITION.y;
  positions[2] = SOL_POSITION.z;
  baseColors[0] = 1.0;
  baseColors[1] = 0.96;
  baseColors[2] = 0.82;
  sizes[0] = 2.6;
  brightness[0] = 1.3;

  // Milky Way structural parameters
  const barAngle = (27 * Math.PI) / 180; // Central bar tilted ~27 deg from Sun-Core line
  const cosBar = Math.cos(barAngle);
  const sinBar = Math.sin(barAngle);

  // Population counts
  const bulgeCount = Math.floor(starCount * 0.16);
  const barCount = Math.floor(starCount * 0.12);
  const armCount = Math.floor(starCount * 0.44);
  const orionCount = Math.floor(starCount * 0.04);
  const diskCount = Math.floor(starCount * 0.19);
  const haloCount = starCount - 1 - bulgeCount - barCount - armCount - orionCount - diskCount;

  let idx = 1;

  const setStar = (i, x, y, z, color, size, lum) => {
    const i3 = i * 3;
    positions[i3] = x;
    positions[i3 + 1] = y;
    positions[i3 + 2] = z;
    baseColors[i3] = color[0];
    baseColors[i3 + 1] = color[1];
    baseColors[i3 + 2] = color[2];
    sizes[i] = size;
    brightness[i] = lum;
  };

  // 1. Galactic Nuclear Bulge (dense oblate triaxial core)
  for (let n = 0; n < bulgeCount; n++, idx++) {
    const u = Math.pow(rng(), 1.65);
    const radius = u * 7.8;
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);

    const lx = radius * Math.sin(phi) * Math.cos(theta) * 1.25;
    const ly = radius * Math.cos(phi) * 0.52;
    const lz = radius * Math.sin(phi) * Math.sin(theta) * 0.85;

    const x = lx * cosBar - lz * sinBar;
    const z = lx * sinBar + lz * cosBar;

    const color = pickStarColor(rng, 'bulge');
    const coreBoost = 1.0 - Math.min(1.0, radius / 8.0);
    const size = 0.85 + Math.pow(rng(), 2.2) * 2.1 + coreBoost * 0.55;
    const lum = 0.45 + rng() * 0.5 + coreBoost * 0.35;
    setStar(idx, x, ly, z, color, size, lum);
  }

  // 2. Central Galactic Bar (~27,000 ly end-to-end)
  for (let n = 0; n < barCount; n++, idx++) {
    const t = (rng() * 2 - 1);
    const along = Math.sign(t) * Math.pow(Math.abs(t), 0.75) * 13.5;
    const taper = 1.0 - 0.55 * (Math.abs(along) / 13.5);
    const across = gaussianRandom(rng) * 2.1 * taper;
    const ly = gaussianRandom(rng) * (0.95 * taper + 0.35);

    const x = along * cosBar - across * sinBar;
    const z = along * sinBar + across * cosBar;

    const color = pickStarColor(rng, 'bar');
    const size = 0.8 + Math.pow(rng(), 2.5) * 1.9;
    const lum = 0.42 + rng() * 0.48;
    setStar(idx, x, ly, z, color, size, lum);
  }

  // 3. Four Major Logarithmic Spiral Arms
  // Primary arms: Scutum-Centaurus & Perseus (more stars, tighter ridges)
  // Secondary arms: Sagittarius-Carina & Norma-Outer
  const arms = [
    { offset: barAngle + 0.05, weight: 0.30, width: 2.3, pitch: 4.15 }, // Scutum-Centaurus
    { offset: barAngle + Math.PI + 0.05, weight: 0.30, width: 2.4, pitch: 4.15 }, // Perseus
    { offset: barAngle + Math.PI * 0.52, weight: 0.20, width: 2.8, pitch: 4.25 }, // Sagittarius-Carina
    { offset: barAngle + Math.PI * 1.52, weight: 0.20, width: 2.9, pitch: 4.25 }, // Norma-Outer
  ];

  const rMin = 6.5;
  const rMax = 51.0;

  for (let n = 0; n < armCount; n++, idx++) {
    // Pick arm by weight
    let pick = rng();
    let arm = arms[0];
    for (let a = 0; a < arms.length; a++) {
      if (pick <= arms[a].weight) {
        arm = arms[a];
        break;
      }
      pick -= arms[a].weight;
    }

    // Exponential-ish radial distribution peaking in mid-disk
    const u = rng();
    const r = rMin + Math.pow(u, 0.88) * (rMax - rMin);

    // Logarithmic spiral angle
    const spiralAngle = arm.offset + arm.pitch * Math.log(r / rMin);

    // Slight organic clumpiness along the arm
    const angularSpread = (gaussianRandom(rng) * (arm.width + r * 0.065)) / Math.max(r, 8.0);
    const radialJitter = gaussianRandom(rng) * (1.2 + r * 0.032);
    const rr = Math.max(4.0, r + radialJitter);
    const theta = spiralAngle + angularSpread;

    const x = rr * Math.cos(theta);
    const z = rr * Math.sin(theta);
    // Thin disk with slight outer warp & flare
    const diskScaleHeight = 0.42 + rr * 0.014;
    const warp = Math.sin(theta * 1.0 - 0.6) * Math.max(0, rr - 34) * 0.045;
    const y = gaussianRandom(rng) * diskScaleHeight + warp;

    const color = pickStarColor(rng, 'arm');
    const isBrightGiant = rng() < 0.06;
    const size = isBrightGiant
      ? 2.2 + rng() * 2.2
      : 0.7 + Math.pow(rng(), 2.4) * 1.85;
    const radialFade = 1.0 - 0.35 * (rr / rMax);
    const lum = (isBrightGiant ? 0.85 : 0.38 + rng() * 0.48) * radialFade;

    setStar(idx, x, y, z, color, size, lum);
  }

  // 4. Orion-Cygnus Spur (passes directly through Sol at (0, 0.05, 26))
  // Sol is at theta = PI/2, r = 26
  const solTheta = Math.PI / 2;
  for (let n = 0; n < orionCount; n++, idx++) {
    const s = (rng() * 2 - 1); // -1 to +1 along the spur
    const r = 26.0 + s * 6.5;
    const theta = solTheta + 3.9 * Math.log(r / 26.0) + gaussianRandom(rng) * 0.065;
    const rr = r + gaussianRandom(rng) * 1.35;

    const x = rr * Math.cos(theta);
    const z = rr * Math.sin(theta);
    const y = gaussianRandom(rng) * 0.55;

    const color = pickStarColor(rng, 'arm');
    const size = 0.75 + Math.pow(rng(), 2.3) * 1.9;
    const lum = 0.4 + rng() * 0.5;
    setStar(idx, x, y, z, color, size, lum);
  }

  // 5. Smooth Thin/Thick Galactic Disk (inter-arm stellar body)
  for (let n = 0; n < diskCount; n++, idx++) {
    // Exponential radial profile
    const r = Math.min(54.0, -Math.log(1.0 - rng() * 0.96) * 15.5 + 3.0);
    const theta = rng() * Math.PI * 2;
    const x = r * Math.cos(theta);
    const z = r * Math.sin(theta);
    const y = gaussianRandom(rng) * (0.95 + r * 0.018);

    const color = pickStarColor(rng, 'disk');
    const size = 0.65 + Math.pow(rng(), 2.8) * 1.5;
    const lum = (0.28 + rng() * 0.38) * (1.0 - 0.3 * (r / 54.0));
    setStar(idx, x, y, z, color, size, lum);
  }

  // 6. Galactic Halo & Globular Clusters
  const clusterCount = 16;
  const starsPerCluster = Math.min(80, Math.floor((haloCount * 0.35) / clusterCount));
  const clusterTotal = clusterCount * starsPerCluster;
  const diffuseHalo = haloCount - clusterTotal;

  // Globular clusters orbiting outside the disk
  for (let c = 0; c < clusterCount; c++) {
    const cr = 10 + rng() * 32;
    const cTheta = rng() * Math.PI * 2;
    const cPhi = Math.acos(2 * rng() - 1);
    const cx = cr * Math.sin(cPhi) * Math.cos(cTheta);
    const cy = cr * Math.cos(cPhi) * 0.75;
    const cz = cr * Math.sin(cPhi) * Math.sin(cTheta);

    for (let s = 0; s < starsPerCluster && idx < starCount; s++, idx++) {
      const sr = Math.pow(rng(), 1.8) * 0.85;
      const st = rng() * Math.PI * 2;
      const sp = Math.acos(2 * rng() - 1);
      const x = cx + sr * Math.sin(sp) * Math.cos(st);
      const y = cy + sr * Math.cos(sp);
      const z = cz + sr * Math.sin(sp) * Math.sin(st);

      const color = pickStarColor(rng, 'halo');
      setStar(idx, x, y, z, color, 0.75 + rng() * 1.0, 0.42 + rng() * 0.38);
    }
  }

  // Diffuse spherical halo
  for (let n = 0; n < diffuseHalo && idx < starCount; n++, idx++) {
    const r = Math.pow(rng(), 0.7) * 58.0;
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(2 * rng() - 1);
    const x = r * Math.sin(phi) * Math.cos(theta);
    const y = r * Math.cos(phi) * 0.65;
    const z = r * Math.sin(phi) * Math.sin(theta);

    const color = pickStarColor(rng, 'halo');
    setStar(idx, x, y, z, color, 0.6 + rng() * 0.9, 0.22 + rng() * 0.28);
  }

  // Build BufferGeometry
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aBaseColor', new THREE.BufferAttribute(baseColors, 3));
  geometry.setAttribute('aCivColor', new THREE.BufferAttribute(civColors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aBrightness', new THREE.BufferAttribute(brightness, 1));
  geometry.setAttribute('aConquered', new THREE.BufferAttribute(conquered, 1));
  geometry.setAttribute('aConquerTime', new THREE.BufferAttribute(conquerTime, 1));

  // Custom GLSL Shader for realistic glowing 3D stars + luminous colonization wavefront
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uSimTime: { value: 0.0 },
      uFrontierFade: { value: 250_000.0 }, // years over which frontier pulse fades
    },
    vertexShader: /* glsl */ `
      attribute vec3 aBaseColor;
      attribute vec3 aCivColor;
      attribute float aSize;
      attribute float aBrightness;
      attribute float aConquered;
      attribute float aConquerTime;

      uniform float uPixelRatio;
      uniform float uSimTime;
      uniform float uFrontierFade;

      varying vec3 vColor;
      varying float vAlpha;
      varying float vFrontier;

      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1.0, -mvPosition.z);

        float frontier = 0.0;
        vec3 finalColor = aBaseColor;
        float sizeMult = 1.0;
        float alpha = aBrightness;

        if (aConquered > 0.5) {
          float ageSinceConquest = max(0.0, uSimTime - aConquerTime);
          frontier = exp(-ageSinceConquest / max(1000.0, uFrontierFade));
          // Keep conquered stars crisp and vividly colored with a subtle bright frontier edge
          finalColor = mix(aCivColor, vec3(1.0, 1.0, 1.0), frontier * 0.25);
          sizeMult = 1.18 + frontier * 0.42;
          alpha = min(1.05, max(0.62, aBrightness * 1.12) + frontier * 0.22);
        }

        vColor = finalColor;
        vAlpha = alpha;
        vFrontier = frontier;

        float pointSize = aSize * sizeMult * (135.0 / dist) * uPixelRatio;
        gl_PointSize = clamp(pointSize, 1.15 * uPixelRatio, 26.0 * uPixelRatio);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vAlpha;
      varying float vFrontier;

      void main() {
        vec2 uv = gl_PointCoord - vec2(0.5);
        float r2 = dot(uv, uv);
        if (r2 > 0.25) discard;

        // Sharp star core + soft atmospheric/optical halo
        float core = exp(-r2 * 42.0);
        float halo = exp(-r2 * 10.5) * 0.45;
        float intensity = (core + halo) * vAlpha;

        // Slight hot white center on bright/conquered stars
        vec3 col = mix(vColor, vec3(1.0), core * (0.45 + vFrontier * 0.35));
        gl_FragColor = vec4(col * intensity, clamp(intensity, 0.0, 1.0));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;

  // Build a fast 3D Spatial Hash Grid (CSR layout) for star-to-star neighbor queries
  const spatialGrid = buildSpatialGrid(positions, starCount);

  return {
    starCount,
    points,
    geometry,
    material,
    positions,
    civColors,
    conquered,
    conquerTime,
    spatialGrid,
  };
}

/**
 * Builds a flat Compressed Sparse Row (CSR) 3D spatial grid over all stars
 * for fast O(1) cell neighbor lookups during star-to-star colonization.
 */
function buildSpatialGrid(positions, starCount) {
  const cellSize = 1.75; // Tighter 1,750 ly cells for fast expanding-shell neighbor queries
  const minX = -63, maxX = 63;
  const minY = -39, maxY = 39;
  const minZ = -63, maxZ = 63;

  const dimX = Math.ceil((maxX - minX) / cellSize);
  const dimY = Math.ceil((maxY - minY) / cellSize);
  const dimZ = Math.ceil((maxZ - minZ) / cellSize);
  const totalCells = dimX * dimY * dimZ;

  const cellCounts = new Int32Array(totalCells);
  const starCell = new Int32Array(starCount);

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  for (let i = 0; i < starCount; i++) {
    const i3 = i * 3;
    const cx = clamp(Math.floor((positions[i3] - minX) / cellSize), 0, dimX - 1);
    const cy = clamp(Math.floor((positions[i3 + 1] - minY) / cellSize), 0, dimY - 1);
    const cz = clamp(Math.floor((positions[i3 + 2] - minZ) / cellSize), 0, dimZ - 1);
    const cellIdx = (cy * dimZ + cz) * dimX + cx;
    starCell[i] = cellIdx;
    cellCounts[cellIdx]++;
  }

  const cellStart = new Int32Array(totalCells + 1);
  for (let c = 0; c < totalCells; c++) {
    cellStart[c + 1] = cellStart[c] + cellCounts[c];
  }

  const cellStars = new Int32Array(starCount);
  const writeCursor = new Int32Array(cellStart.subarray(0, totalCells));
  for (let i = 0; i < starCount; i++) {
    const c = starCell[i];
    cellStars[writeCursor[c]++] = i;
  }

  return {
    cellSize,
    minX,
    minY,
    minZ,
    dimX,
    dimY,
    dimZ,
    totalCells,
    cellCounts,
    starCell,
    cellStart,
    cellStars,
  };
}

/**
 * Finds the nearest star index to a 3D world point (in kly).
 */
export function findNearestStar(positions, starCount, x, y, z) {
  let bestIdx = 0;
  let bestDistSq = Infinity;
  for (let i = 0; i < starCount; i++) {
    const i3 = i * 3;
    const dx = positions[i3] - x;
    const dy = positions[i3 + 1] - y;
    const dz = positions[i3 + 2] - z;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }
  return bestIdx;
}
