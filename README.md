# Fermi Paradox — 3D Milky Way Colonization Simulation

An interactive, GitHub Pages–ready 3D simulation of the **Fermi Paradox**, built with Three.js and custom GLSL shaders.

Instead of a flat background image, the Milky Way is rendered from **100,000 individual 3D stars** (configurable from 50,000 to 150,000) representing the real 100-billion-star galaxy: a central nuclear bulge, angled galactic bar, four logarithmic spiral arms (Scutum–Centaurus, Perseus, Sagittarius–Carina, Norma–Outer), the Orion–Cygnus Spur containing Earth (Sol), thin/thick disks, and a spherical halo with globular clusters.

## Features

- **Procedural 3D Milky Way Starfield**: Real 3D star coordinates in light-years with spectral colors and glowing custom GLSL shaders.
- **Multi-Civilization Spread Simulation**: Add civilizations anywhere in the galaxy (click directly on the 3D Milky Way, spawn at Earth/Sol, or pick a random star) with custom names, colors, and interstellar spread speeds (`0.001c` – `0.50c`).
- **Star-to-Star Hub Colonization**: Every conquered star settles and becomes a new center of expansion, launching colony ships to nearby unconquered stars — producing organic, non-spherical branching paths along spiral arms and across inter-arm bridges rather than a simple sphere.
- **Cosmic Telemetry**: Live **Age of the Universe** (`13.8 Gyr` + elapsed simulation years), per-civilization **age**, **simulated stars conquered**, percentage of galaxy, and **extrapolated Milky Way equivalent** (out of 100 billion stars).
- **Built-in Scenarios**: *Classic Fermi (0.01c)*, *Galactic Race*, *Core vs. Rim*, and *Von Neumann Probes (0.10c)*.

## Deploy to GitHub Pages

This project uses pure static HTML, CSS, and ES modules with no build step required:

1. Push this repository to GitHub.
2. Go to **Settings → Pages**.
3. Under **Build and deployment**, select **Deploy from a branch**, choose your branch (e.g. `main`) and `/ (root)`.
4. Save — your live 3D simulation will be available at `https://<username>.github.io/<repo>/`.

## Run Locally

Serve the directory with any static HTTP server:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000` in your browser.
