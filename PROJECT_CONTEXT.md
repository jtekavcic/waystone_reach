# Project Context: Waystone Reach

## Overview
**Waystone Reach** is a zero-dependency, browser-based procedural open-world exploration engine built in **vanilla JavaScript** and **raw WebGL2 (GLSL ES 3.00)**. Every asset—terrain, biomes, PBR textures, 3D meshes, shaders, particles, and Web Audio soundscapes—is generated procedurally at runtime from a numeric world seed (default `4217`). It is deployed as static assets on Cloudflare Workers (`wrangler.jsonc`).

## Core Architecture & Constraints
- **No frameworks, no Three.js, no bundler, no build step.** Everything runs directly in the browser via three plain `<script>` tags loaded in order:
  1. `world_detail.js`
  2. `shaders.js`
  3. `engine.js`
- **Shared Namespace:** All modules are wrapped in IIFEs and communicate through a single global object: `window.WorldApp` (aliased locally as `W`). Do not introduce ES module `import`/`export` syntax unless explicitly asked to refactor the loading model.
- **Target API:** WebGL2 (`#version 300 es`) with optional `EXT_color_buffer_float` / `OES_texture_float_linear` for HDR render targets.

## Repository Structure (~6,826 lines total)
- **`index.html` (~317 lines)** — Full-viewport `<canvas id="gl">` and glassmorphic HUD:
  - Collapsible control panel: Atmosphere presets (*Golden Mist*, *Crisp Morning*, *High Noon*, *NW Overcast*, *Blue Hour*, Day Cycle), Weather (*Auto*, *Clear*, *Rain*, *Storm*, *Snow*, procedural Audio toggle), Exploration & Camera controls (*Flight*, *Lantern*, *Landmark Swoop*, *Region Swoop*, *Auto Tour*, *Discovery Journal*, *Time Freeze*, *Photo Snapshot*, *FPS Pointer Lock*), sliders (Sun Angle, Mist Density, Wind Strength, Bokeh DoF + Focus Distance), Quality presets (*Balanced*, *High*, *Ultra*), and World Seed input.
  - Telemetry pill (biome, altitude, attuned waystones, FPS), top compass bar, clickable minimap, lore banner, Discovery Journal modal, and mobile touch controls.
- **`world_detail.js` (~2,028 lines)** — Procedural world, assets, and prop placement:
  - **Geology & Macro-Provinces:** Seeded 2D gradient noise & FBM with domain warping blending 4 distinct geological regions: *Dolomites Basin* (sweeping meadows + serrated limestone massifs/spires), *Tidebound Coast*, *Whispering Woods*, and *Amber Moorland*.
  - **Deterministic Grid Landmarks:** Cached cell-based placement (`VILLAGE_CELL = 300`, `WAYSTONE_CELL = 230`, `LIGHTHOUSE_CELL = 360`, `DOCK_CELL = 260`) for villages, attunable ancient waystones (with procedural lore), lighthouses, and coastal docks/boats.
  - **Procedural Textures (`generateTextures`):** 512×512 PBR texture sets (albedo + normal + roughness via `genPBRTex`) for soil, rock, bark, cottage, and water normals, plus canvas-painted alpha foliage/impostor sheets (`pine`, `leaf`, `fern`, `grass`, `wildflower`, `coniferImp`, `decidImp`).
  - **Procedural Meshes (`buildMeshes`):** Geometry builder (`makeBuilder`) generating 22 meshes including conifer/deciduous trunks & foliage, tree impostors for distant LOD, boulders, driftwood, ferns, grass, wildflowers, cottages + glowing windows, lampposts, campfires, waystones + runes, lighthouses, docks, and boats.
  - **Chunk Population (`populateChunkProps`):** Populates 32m chunks (`CHUNK_SIZE = 32`) with 15 instanced prop types (`PROP_TYPES`) and circle colliders.
- **`shaders.js` (~1,177 lines)** — Complete GLSL ES 3.00 shader suite (`W.progs`, 15 programs):
  - Shared shader chunks: `GLSL_NOISE`, `GLSL_ATMO_PBR` (Cook-Torrance PBR, 3-point hemisphere ambient + sky specular IBL, cloud shadows, up to 8 dynamic point lights, height/Mie atmospheric fog), `GLSL_SHADOW` (12-tap rotated Poisson PCF), and `GLSL_INST` (wind sway & instanced rotation/lean basis).
  - **Programs:**
    1. `sky`: Rayleigh/Mie scattering, self-shadowed FBM clouds, moon, starfield, aurora, shooting stars.
    2. `terrain`: Triplanar cliff rock & normals, anti-tiling, region-tied materials, wetness, underwater caustics.
    3. `prop`: Instanced props with wrap lighting, foliage subsurface scattering (SSS), wind sway, hemisphere IBL.
    4. `shadow`: Depth pass with synced wind sway and alpha-tested foliage.
    5. `water`: RGB Beer-Lambert absorption, Fresnel, dual scrolling normals, rain ripples, screen-space reflections (SSR), FBM shoreline foam.
    6. `birds`: Soaring animated flocking birds.
    7. `weather` & `mist`: Rain streaks, snowflakes, and drifting ground mist.
    8. `particles`: Chimney smoke, campfire embers, dusk fireflies, autumn leaves, alpine spindrift, sun motes.
    9. `beacon` & `lighthouseBeam`: Waystone sky beacons and volumetric lighthouse beams.
    10. Post-processing: `ssao` + `ssaoBlur`, `godrays`, `blur` (bloom), and `composite` (5-tap Contrast Adaptive Sharpening [CAS], bokeh DoF, sun-through-canopy flare, underwater tint, auto-exposure + ACES filmic tonemapping, vignette, dithering/grain).
- **`engine.js` (~3,304 lines)** — Runtime engine, streaming, rendering, audio, and UI:
  - Custom `M4` matrix math and 6-plane frustum culling (`extractFrustum`, `sphereInFrustum`).
  - **Streaming & LOD:** Time-budgeted infinite 32m chunk creation/eviction, distant terrain skirt beyond active chunks, and tree impostor switching.
  - **3-Stage Render Loop (`render`):**
    1. Shadow Pass (directional shadow map, 1024–2048px depending on quality preset).
    2. Main HDR MRT Pass (color + occlusion target for god rays: sky, terrain, distant skirt, instanced props, water, birds, weather, mist, biome particles, beacons/beams, plus up to 8 gathered dynamic point lights).
    3. Post-Processing Pass (SSAO + blur, volumetric god rays, bloom blur, final composite).
  - **Adaptive Performance:** Dynamic DPR scaling (`adaptiveDpr`) to maintain smooth framerate across Balanced/High/Ultra presets.
  - **Procedural Web Audio:** Synthesized wind, water, campfire crackle, thunder rumbles, footsteps, and waystone discovery chimes.
  - **Gameplay & Controls:** Walking + collision resolution, Flight (`F`), Lantern (`L`), Waystone Attunement (`E`), Discovery Journal (`J`), Auto Tour (`V`), Landmark/Region Discovery Swoop (`G`/`X`), Time Freeze (`T`), Photo Snapshot (`P`), HUD toggle (`H`), throttled 40×40 minimap, and compass.
- **`wrangler.jsonc` & `.assetsignore`** — Cloudflare Workers static hosting config (`name: "waystone-reach"`, serves `.`, ignores `.git/`, `*.md`, config files).

## Recent Development Focus
Recent commits have focused on visual realism and world storytelling: geological macro-provinces with region-tied terrain materials, Dolomites/Alpe di Siusi inspired terrain & lighting, biome-specific particles, auto-exposure, CAS sharpening, sun-through-canopy flare, SSAO + vertex ground AO, tree impostor LODs, and water refraction/AA.

## Guidance for Assisting
- Keep solutions in **vanilla JS + raw WebGL2 / GLSL ES 3.00** matching the `window.WorldApp` architecture.
- Pay attention to GPU performance (draw calls, instancing, fragment ALU cost, texture lookups, mobile/WebGL2 compatibility).
- Preserve deterministic seed-based generation and seamless chunk boundaries.
