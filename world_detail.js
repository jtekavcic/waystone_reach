(() => {
  "use strict";
  const W = (window.WorldApp = window.WorldApp || {});
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  const WATER_LEVEL = 0.0;
  const CHUNK_SIZE = 32;
  const VILLAGE_CELL = 300;
  const WAYSTONE_CELL = 230;
  const LIGHTHOUSE_CELL = 360;
  const DOCK_CELL = 260;
  const PROP_TYPES = [
    "conifers",
    "decids",
    "snags",
    "boulders",
    "driftwood",
    "ferns",
    "grasses",
    "wildflowers",
    "cottages",
    "lamps",
    "campfires",
    "waystones",
    "lighthouses",
    "docks",
    "boats",
  ];

  W.seed = 4217;
  const discoveredWaystones = new Map();
  const villageCache = new Map(),
    waystoneCache = new Map(),
    lighthouseCache = new Map(),
    dockCache = new Map();
  W.clearCaches = () => {
    villageCache.clear();
    waystoneCache.clear();
    lighthouseCache.clear();
    dockCache.clear();
  };

  // ─── Noise & Terrain Geology ────────────────────────────────────────────────
  function hash2D(ix, iz, salt = 0) {
    let n =
      Math.imul(ix, 374761393) +
      Math.imul(iz, 668265263) +
      Math.imul(W.seed + salt, 1442695041);
    n = (n ^ (n >>> 13)) >>> 0;
    n = Math.imul(n, 1274126177) >>> 0;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  }

  // 2D Gradient Noise (eliminates axis-aligned grid artifacts, normalized to [0, 1])
  function gradDot(ix, iz, fx, fz, salt) {
    const a = hash2D(ix, iz, salt) * Math.PI * 2;
    return Math.cos(a) * fx + Math.sin(a) * fz;
  }
  function vnoise2D(x, z, salt = 0) {
    const ix = Math.floor(x),
      iz = Math.floor(z);
    const fx = x - ix,
      fz = z - iz;
    const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
    const a = gradDot(ix, iz, fx, fz, salt);
    const b = gradDot(ix + 1, iz, fx - 1, fz, salt);
    const c = gradDot(ix, iz + 1, fx, fz - 1, salt);
    const d = gradDot(ix + 1, iz + 1, fx - 1, fz - 1, salt);
    return clamp(lerp(lerp(a, b, ux), lerp(c, d, ux), uz) * 0.72 + 0.5, 0, 1);
  }

  function fbm2D(x, z, oct = 4, salt = 0) {
    let v = 0,
      amp = 0.5,
      freq = 1,
      norm = 0;
    for (let i = 0; i < oct; i++) {
      v += vnoise2D(x * freq, z * freq, salt + i * 31) * amp;
      norm += amp;
      amp *= 0.5;
      freq *= 2.02;
    }
    return v / norm;
  }

  function getClimate(x, z) {
    const cont = fbm2D(x * 0.0024, z * 0.0024, 3, 17);
    const temp = fbm2D(x * 0.0031 + 19.2, z * 0.0031 - 11.4, 3, 53);
    const moisture = fbm2D(x * 0.0035 - 7.8, z * 0.0035 + 23.1, 3, 89);
    const region = fbm2D(x * 0.0009 + 31.4, z * 0.0009 - 17.8, 3, 419);

    let wCoast = 1.0 - smoothstep(0.32, 0.44, region);
    let wWoodland =
      smoothstep(0.32, 0.44, region) * (1.0 - smoothstep(0.47, 0.57, region));
    let wMoorland =
      smoothstep(0.47, 0.57, region) * (1.0 - smoothstep(0.58, 0.68, region));
    let wDolomites = smoothstep(0.58, 0.68, region);
    const wSum = wCoast + wWoodland + wMoorland + wDolomites || 1;
    wCoast /= wSum;
    wWoodland /= wSum;
    wMoorland /= wSum;
    wDolomites /= wSum;

    return {
      cont,
      temp,
      moisture,
      region,
      wCoast,
      wWoodland,
      wMoorland,
      wDolomites,
    };
  }

  function getRegionInfo(x, z) {
    const c = getClimate(x, z);
    const weights = [
      { id: "dolomites", name: "Dolomites Basin", w: c.wDolomites },
      { id: "coast", name: "Tidebound Coast", w: c.wCoast },
      { id: "woodland", name: "Whispering Woods", w: c.wWoodland },
      { id: "moorland", name: "Amber Moorland", w: c.wMoorland },
    ];
    weights.sort((a, b) => b.w - a.w);
    return { ...weights[0], ...c };
  }

  function getBiomeName(x, z, h) {
    if (h < WATER_LEVEL + 0.55) return "Coastal Bay";
    const reg = getRegionInfo(x, z);
    if (reg.id === "dolomites" && h > 26.0) return "Dolomites Spires";
    return reg.name;
  }

  function getRawHeight(x, z) {
    // Low-frequency domain warp for natural curving valleys and peninsulas
    const warpX =
      (fbm2D(x * 0.0038 + 4.1, z * 0.0038 - 2.7, 2, 131) - 0.5) * 46.0;
    const warpZ =
      (fbm2D(x * 0.0038 - 8.3, z * 0.0038 + 6.9, 2, 149) - 0.5) * 46.0;
    const wx = x + warpX,
      wz = z + warpZ;

    const c = getClimate(wx, wz);
    const { wCoast, wWoodland, wMoorland, wDolomites } = c;

    // 1. Dolomites Basin: sweeping meadows (2m..18m) + abrupt serrated limestone massifs (90m..140m)
    let hDolomites = 0;
    if (wDolomites > 0.001) {
      const meadowWave =
        Math.sin(wx * 0.0075) * Math.cos(wz * 0.0068) * 0.5 + 0.5;
      const meadowFbm = fbm2D(wx * 0.0045, wz * 0.0045, 3, 101);
      const dMeadows = 2.0 + meadowFbm * 10.5 + meadowWave * 5.5;
      const massifMask = fbm2D(wx * 0.0026 + 13.7, wz * 0.0026 - 9.2, 3, 211);
      const massifZone = smoothstep(0.62, 0.85, massifMask);
      const ridge =
        1.0 - Math.abs(fbm2D(wx * 0.0075, wz * 0.0075, 3, 227) * 2.0 - 1.0);
      const flute =
        1.0 - Math.abs(vnoise2D(wx * 0.048, wz * 0.048, 251) * 2.0 - 1.0);
      const spire =
        Math.pow(ridge, 1.35) * (0.76 + 0.24 * Math.pow(flute, 1.8));
      const massifAmp = 90.0 + 50.0 * smoothstep(0.68, 0.92, massifMask);
      hDolomites = dMeadows + massifZone * spire * massifAmp;
    }

    // 2. Coastal Archipelago & Fjords: lower continental baseline with coves & sea cliffs
    let hCoast = 0;
    if (wCoast > 0.001) {
      const coastCont = (c.cont - 0.52) * 24.0;
      const fjordRidge =
        1.0 - Math.abs(fbm2D(wx * 0.009, wz * 0.009, 3, 193) * 2.0 - 1.0);
      hCoast =
        coastCont +
        (fbm2D(wx * 0.012, wz * 0.012, 3, 179) - 0.45) * 9.0 +
        Math.pow(fjordRidge, 2.0) * 10.5;
    }

    // 3. Ancient Woodland & Rolling Hills: original Waystone Reach terrain
    let hWoodland = 0;
    if (wWoodland > 0.001) {
      const wCont = (c.cont - 0.41) * 24.0;
      const wHigh = smoothstep(0.36, 0.72, c.cont);
      const wHills =
        (fbm2D(wx * 0.011, wz * 0.011, 4, 101) - 0.45) *
        (10.5 + wHigh * 6.5);
      const wR1 =
        1.0 - Math.abs(fbm2D(wx * 0.0085, wz * 0.0085, 3, 211) * 2.0 - 1.0);
      const wR2 =
        1.0 - Math.abs(vnoise2D(wx * 0.022, wz * 0.022, 227) * 2.0 - 1.0);
      const wPeaks =
        (Math.pow(wR1, 2.2) * 0.8 + Math.pow(wR2, 2.6) * 0.2) *
        smoothstep(0.45, 0.78, c.cont) *
        21.5;
      hWoodland = wCont + wHills + wPeaks;
    }

    // 4. Autumn Highlands / Moorland: broad windswept ridges & granite tors
    let hMoorland = 0;
    if (wMoorland > 0.001) {
      const mBroad =
        (fbm2D(wx * 0.0042, wz * 0.0042, 3, 263) - 0.35) * 24.0 + 4.5;
      const mRidge =
        1.0 - Math.abs(fbm2D(wx * 0.0068, wz * 0.0068, 3, 277) * 2.0 - 1.0);
      hMoorland = mBroad + Math.pow(mRidge, 1.7) * 14.5;
    }

    const detail =
      (vnoise2D(x * 0.065, z * 0.065, 307) - 0.5) * (0.4 + wDolomites * 0.8);

    let h =
      hCoast * wCoast +
      hWoodland * wWoodland +
      hMoorland * wMoorland +
      hDolomites * wDolomites +
      detail;

    // Coastal shaping: gentle sandy beaches in sheltered areas, steeper headlands where cliffMask is high
    if (h > -2.5 && h < 2.2) {
      const cliffMask = smoothstep(
        0.48,
        0.72,
        vnoise2D(x * 0.009, z * 0.009, 353),
      );
      const hMask = smoothstep(-2.5, -0.3, h) * (1.0 - smoothstep(0.5, 2.2, h));
      const beachFactor = (1.0 - cliffMask) * hMask;
      h = lerp(h, h * 0.62, clamp(beachFactor, 0, 0.65));
    }
    return h;
  }

  // ─── Grid POIs & Caching ────────────────────────────────────────────────────
  function getVillageAtCell(cx, cz) {
    const key = `${cx},${cz}`;
    if (villageCache.has(key)) return villageCache.get(key);
    let res = null;
    if (hash2D(cx, cz, 503) >= 0.36) {
      const pad = 48;
      const vx =
        cx * VILLAGE_CELL +
        pad +
        hash2D(cx, cz, 509) * (VILLAGE_CELL - pad * 2);
      const vz =
        cz * VILLAGE_CELL +
        pad +
        hash2D(cx, cz, 521) * (VILLAGE_CELL - pad * 2);
      const h = getRawHeight(vx, vz);
      if (h >= 1.8 && h <= 11.5)
        res = {
          cx,
          cz,
          x: vx,
          z: vz,
          y: h,
          radius: 22 + hash2D(cx, cz, 541) * 8,
        };
    }
    villageCache.set(key, res);
    return res;
  }

  function findNearestInGrid(x, z, cellSize, range, getCell, filter) {
    const cx = Math.floor(x / cellSize),
      cz = Math.floor(z / cellSize);
    let best = null,
      bestD2 = 1e12;
    for (let dx = -range; dx <= range; dx++)
      for (let dz = -range; dz <= range; dz++) {
        const item = getCell(cx + dx, cz + dz);
        if (!item || (filter && !filter(item))) continue;
        const d2 = (x - item.x) ** 2 + (z - item.z) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = item;
        }
      }
    return best ? { ...best, dist: Math.sqrt(bestD2) } : null;
  }

  const getNearestVillage = (x, z) =>
    findNearestInGrid(x, z, VILLAGE_CELL, 1, getVillageAtCell);
  const getNearestWaystone = (x, z, onlyUndiscovered = false) =>
    findNearestInGrid(
      x,
      z,
      WAYSTONE_CELL,
      2,
      getWaystoneAtCell,
      (w) => !onlyUndiscovered || !discoveredWaystones.has(w.id),
    );
  const getNearestLighthouse = (x, z) =>
    findNearestInGrid(x, z, LIGHTHOUSE_CELL, 2, getLighthouseAtCell);

  function getWaystoneAtCell(cx, cz) {
    const key = `${cx},${cz}`;
    if (waystoneCache.has(key)) return waystoneCache.get(key);
    let res = null;
    if (hash2D(cx, cz, 701) >= 0.25) {
      const pad = 34;
      const wx =
        cx * WAYSTONE_CELL +
        pad +
        hash2D(cx, cz, 709) * (WAYSTONE_CELL - pad * 2);
      const wz =
        cz * WAYSTONE_CELL +
        pad +
        hash2D(cx, cz, 719) * (WAYSTONE_CELL - pad * 2);
      const h = getRawHeight(wx, wz);
      if (h >= 1.2 && h <= 19.0) {
        const v = getNearestVillage(wx, wz);
        if (!v || v.dist >= v.radius + 16)
          res = {
            id: key,
            cx,
            cz,
            x: wx,
            z: wz,
            y: h,
            rot: hash2D(cx, cz, 733) * Math.PI * 2,
          };
      }
    }
    waystoneCache.set(key, res);
    return res;
  }

  function getLighthouseAtCell(cx, cz) {
    const key = `${cx},${cz}`;
    if (lighthouseCache.has(key)) return lighthouseCache.get(key);
    let res = null;
    if (hash2D(cx, cz, 1103) >= 0.28) {
      const pad = 40;
      const bx =
        cx * LIGHTHOUSE_CELL +
        pad +
        hash2D(cx, cz, 1109) * (LIGHTHOUSE_CELL - pad * 2);
      const bz =
        cz * LIGHTHOUSE_CELL +
        pad +
        hash2D(cx, cz, 1117) * (LIGHTHOUSE_CELL - pad * 2);
      for (let i = 0; i < 12; i++) {
        const ang = (i / 12) * Math.PI * 2 + hash2D(cx, cz, 1123) * 6.28;
        const r = (i % 3) * 32;
        const lx = bx + Math.cos(ang) * r,
          lz = bz + Math.sin(ang) * r;
        const h = getRawHeight(lx, lz);
        if (h < 0.9 || h > 5.8) continue;
        const v = getNearestVillage(lx, lz);
        if (v && v.dist < v.radius + 24) continue;
        let oceanHits = 0;
        for (let d = 0; d < 6; d++) {
          const a = d * 1.0472;
          if (
            getRawHeight(lx + Math.cos(a) * 26, lz + Math.sin(a) * 26) <
            WATER_LEVEL - 0.55
          )
            oceanHits++;
        }
        if (oceanHits >= 2) {
          res = {
            cx,
            cz,
            x: lx,
            z: lz,
            y: h,
            rot: hash2D(cx, cz, 1129) * Math.PI * 2,
          };
          break;
        }
      }
    }
    lighthouseCache.set(key, res);
    return res;
  }

  function getDockAtCell(cx, cz) {
    const key = `${cx},${cz}`;
    if (dockCache.has(key)) return dockCache.get(key);
    let res = null;
    if (hash2D(cx, cz, 1409) >= 0.32) {
      const pad = 34;
      const bx =
        cx * DOCK_CELL + pad + hash2D(cx, cz, 1423) * (DOCK_CELL - pad * 2);
      const bz =
        cz * DOCK_CELL + pad + hash2D(cx, cz, 1433) * (DOCK_CELL - pad * 2);
      for (let i = 0; i < 14; i++) {
        const ang = (i / 14) * Math.PI * 2 + hash2D(cx, cz, 1447) * 6.28;
        const r = (i % 4) * 22;
        const dx = bx + Math.cos(ang) * r,
          dz = bz + Math.sin(ang) * r;
        const h = getRawHeight(dx, dz);
        if (h < 0.12 || h > 0.72) continue;
        let bestA = -1,
          deepest = 0;
        for (let d = 0; d < 8; d++) {
          const a = d * Math.PI * 0.25;
          const wh = getRawHeight(dx + Math.cos(a) * 14, dz + Math.sin(a) * 14);
          if (wh < deepest) {
            deepest = wh;
            bestA = a;
          }
        }
        if (bestA >= 0 && deepest < -0.75) {
          res = {
            cx,
            cz,
            x: dx,
            z: dz,
            rot: bestA - Math.PI * 0.5,
            seaAng: bestA,
          };
          break;
        }
      }
    }
    dockCache.set(key, res);
    return res;
  }

  const LORE_PREFIX = [
    "Whispering",
    "Ashen",
    "Verdant",
    "Tidebound",
    "Starlit",
    "Elder",
    "Mistborn",
    "Amber",
    "Frost",
    "Hollow",
  ];
  const LORE_NOUN = [
    "Spire",
    "Cairn",
    "Monolith",
    "Watch",
    "Sanctum",
    "Pillar",
    "Reach",
    "Vigil",
    "Altar",
    "Beacon",
  ];
  const LORE_LINES = [
    "Where the canopy parts, the old mariners counted their seasons.",
    "Carved when the shoreline lay a league further west.",
    "A quiet resonance hums beneath the moss, warm to the touch.",
    "The valley wind still carries the names of those who lit this stone.",
    "Set upon the ridge to guide wanderers home through the blue hour.",
    "Its runes remember storms that shaped these granite cliffs.",
  ];
  function getWaystoneLore(w) {
    const p = Math.floor(hash2D(w.cx, w.cz, 1201) * LORE_PREFIX.length);
    const n = Math.floor(hash2D(w.cx, w.cz, 1213) * LORE_NOUN.length);
    const l = Math.floor(hash2D(w.cx, w.cz, 1223) * LORE_LINES.length);
    return {
      title: `${LORE_PREFIX[p]} ${LORE_NOUN[n]}`,
      text: `"${LORE_LINES[l]}"`,
    };
  }

  function getTerrainHeight(x, z) {
    let h = getRawHeight(x, z);
    const v = getNearestVillage(x, z);
    if (v && v.dist < v.radius + 14) {
      const blend = 1.0 - smoothstep(v.radius * 0.58, v.radius + 14, v.dist);
      h = lerp(h, v.y, blend);
    }
    return h;
  }

  function getTerrainNormal(x, z) {
    const e = 0.45;
    const hL = getTerrainHeight(x - e, z),
      hR = getTerrainHeight(x + e, z);
    const hD = getTerrainHeight(x, z - e),
      hU = getTerrainHeight(x, z + e);
    const nx = hL - hR,
      ny = 2 * e,
      nz = hD - hU;
    const inv = 1 / Math.hypot(nx, ny, nz);
    return [nx * inv, ny * inv, nz * inv];
  }

  // ─── Procedural PBR Textures (512x512 + Cellular Noise) ─────────────────────
  const textures = {};
  function uploadTex(gl, data, size, srgb = false) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      srgb ? gl.SRGB8_ALPHA8 : gl.RGBA,
      size,
      size,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      data,
    );
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      gl.LINEAR_MIPMAP_LINEAR,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    return tex;
  }

  function tileNoise(u, v, freqX, freqY, salt) {
    if (salt === undefined) {
      salt = freqY;
      freqY = freqX;
    }
    const x = u * freqX,
      y = v * freqY;
    const ix = Math.floor(x),
      iy = Math.floor(y);
    const fx = x - ix,
      fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx),
      uy = fy * fy * (3 - 2 * fy);
    const m = (a, b) => ((a % b) + b) % b;
    const h = (px, py) => hash2D(m(px, freqX), m(py, freqY), salt);
    return lerp(
      lerp(h(ix, iy), h(ix + 1, iy), ux),
      lerp(h(ix, iy + 1), h(ix + 1, iy + 1), ux),
      uy,
    );
  }

  // Tileable 2D Worley/Cellular noise for rock fractures and bark plates
  function tileWorley(u, v, freqX, freqY, salt) {
    if (salt === undefined) {
      salt = freqY;
      freqY = freqX;
    }
    const x = u * freqX,
      y = v * freqY;
    const ix = Math.floor(x),
      iy = Math.floor(y);
    const m = (a, b) => ((a % b) + b) % b;
    let d1 = 9.0,
      d2 = 9.0;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const cx = m(ix + dx, freqX),
          cy = m(iy + dy, freqY);
        const px = ix + dx + hash2D(cx, cy, salt);
        const py = iy + dy + hash2D(cx, cy, salt + 19);
        const d = Math.hypot(px - x, py - y);
        if (d < d1) {
          d2 = d1;
          d1 = d;
        } else if (d < d2) {
          d2 = d;
        }
      }
    return { d1: clamp(d1, 0, 1), edge: clamp(d2 - d1, 0, 1) };
  }

  function genPBRTex(gl, size, normalStrength, fn) {
    const alb = new Uint8Array(size * size * 4),
      nr = new Uint8Array(size * size * 4);
    const H = new Float32Array(size * size);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const r = fn(x / size, y / size);
        const idx = (y * size + x) * 4;
        alb[idx] = clamp(r[0] * 255, 0, 255);
        alb[idx + 1] = clamp(r[1] * 255, 0, 255);
        alb[idx + 2] = clamp(r[2] * 255, 0, 255);
        alb[idx + 3] = 255;
        nr[idx + 3] = clamp(r[3] * 255, 0, 255);
        H[y * size + x] = r[4];
      }
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const l = H[y * size + ((x - 1 + size) % size)],
          r = H[y * size + ((x + 1) % size)];
        const d = H[((y - 1 + size) % size) * size + x],
          u = H[((y + 1) % size) * size + x];
        const nx = (l - r) * normalStrength,
          ny = (d - u) * normalStrength,
          nz = 1.0;
        const inv = 1 / Math.hypot(nx, ny, nz);
        const idx = (y * size + x) * 4;
        nr[idx] = (nx * inv * 0.5 + 0.5) * 255;
        nr[idx + 1] = (ny * inv * 0.5 + 0.5) * 255;
        nr[idx + 2] = (nz * inv * 0.5 + 0.5) * 255;
      }
    return {
      alb: uploadTex(gl, alb, size, true),
      nr: uploadTex(gl, nr, size, false),
    };
  }

  function genCanvasTex(gl, size, drawFn) {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    const ctx = c.getContext("2d");
    drawFn(ctx, size);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.SRGB8_ALPHA8,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      c,
    );
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      gl.LINEAR_MIPMAP_LINEAR,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  function generateTextures(gl) {
    // 512x512 PBR textures with per-material normal strengths
    textures.soil = genPBRTex(gl, 512, 2.6, (u, v) => {
      const n =
        tileNoise(u, v, 8, 11) * 0.45 +
        tileNoise(u, v, 24, 13) * 0.3 +
        tileNoise(u, v, 64, 17) * 0.25;
      const pebble = smoothstep(0.08, 0.24, tileWorley(u, v, 18, 19).edge);
      const h = n * 0.8 + pebble * 0.2;
      return [
        0.2 + h * 0.15,
        0.23 + h * 0.18,
        0.12 + h * 0.09,
        0.9 - h * 0.14,
        h,
      ];
    });

    textures.rock = genPBRTex(gl, 512, 5.2, (u, v) => {
      const strata =
        Math.sin(v * Math.PI * 10 + tileNoise(u, v, 6, 23) * 3.0) * 0.5 + 0.5;
      const du = (tileNoise(u, v, 8, 25) - 0.5) * 0.09;
      const dv = (tileNoise(u, v, 8, 26) - 0.5) * 0.09;
      const crack = smoothstep(0.02, 0.16, tileWorley(u + du, v + dv, 7, 27).edge);
      const micro =
        tileNoise(u, v, 16, 29) * 0.5 + tileNoise(u, v, 64, 31) * 0.5;
      const h = (micro * 0.45 + strata * 0.25 + 0.3) * (0.72 + 0.28 * crack);
      return [
        0.54 + h * 0.24,
        0.53 + h * 0.23,
        0.51 + h * 0.22,
        0.86 - h * 0.18,
        h,
      ];
    });

    textures.bark = genPBRTex(gl, 512, 5.8, (u, v) => {
      const plate = tileWorley(u, v, 24, 6, 37).edge;
      const furrow =
        tileNoise(u, v, 64, 12, 41) * 0.6 + tileNoise(u, v, 128, 32, 43) * 0.4;
      const h = furrow * 0.6 + smoothstep(0.04, 0.28, plate) * 0.4;
      return [
        0.15 + h * 0.16,
        0.11 + h * 0.12,
        0.08 + h * 0.08,
        0.92 - h * 0.12,
        h,
      ];
    });

    textures.cottage = genPBRTex(gl, 512, 3.0, (u, v) => {
      const warpU = (tileNoise(u, v, 8, 53) - 0.5) * 0.022;
      const warpV = (tileNoise(u, v, 6, 55) - 0.5) * 0.016;
      const dU = Math.abs((((u + warpU) * 3) % 1) - 0.5);
      const dV = Math.abs(((v + warpV) % 1) - 0.5);
      const beam = dU > 0.445 || dV > 0.474 ? 0 : 1;
      const weather =
        tileNoise(u, v, 4, 57) * 0.48 +
        tileNoise(u, v, 14, 59) * 0.34 +
        tileNoise(u, v, 42, 61) * 0.18;
      if (!beam) {
        const grain = tileNoise(u, v, 64, 67);
        return [
          0.16 + grain * 0.07,
          0.11 + grain * 0.05,
          0.07 + grain * 0.04,
          0.86,
          0.22 + grain * 0.18,
        ];
      }
      const grime = Math.max(0, 1 - (0.474 - dV) * 8.0) * 0.1;
      const patch = 0.54 + weather * 0.24 - grime;
      return [
        patch * 1.04,
        patch * 0.96,
        patch * 0.83,
        0.78 + weather * 0.14,
        0.6 + weather * 0.24,
      ];
    });

    textures.waterN = genPBRTex(gl, 512, 3.2, (u, v) => {
      const w =
        Math.sin(u * Math.PI * 12 + tileNoise(u, v, 6, 71) * 3) * 0.5 +
        Math.cos(v * Math.PI * 14 - tileNoise(u, v, 8, 73) * 3) * 0.5;
      const h =
        w * 0.35 +
        tileNoise(u, v, 24, 79) * 0.4 +
        tileNoise(u, v, 64, 83) * 0.25;
      return [0.5, 0.5, 0.5, 0.06, h];
    }).nr;

    // Depth-shaded canvas foliage cards (darker interior, brighter tips + soft backing for mipmaps)
    textures.pine = genCanvasTex(gl, 512, (ctx, s) => {
      const sc = s / 256;
      ctx.clearRect(0, 0, s, s);
      // Soft irregular dark-green foliage backing behind twigs so distant mipmaps keep volume
      for (let i = 0; i < 42; i++) {
        const t = i / 42;
        const y = s * (0.92 - t * 0.78);
        const side = i % 2 === 0 ? 1 : -1;
        const jitter = Math.sin(i * 12.7) * 0.16;
        const len =
          (1 - t * 0.68) * s * (0.34 + Math.abs(Math.sin(i * 5.3)) * 0.14);
        const ang = side * (0.55 + jitter);
        const ex = s * 0.5 + Math.sin(ang) * len;
        const ey = y - Math.cos(ang) * len * 0.42;
        const mx = lerp(s * 0.5, ex, 0.34);
        const my = lerp(y, ey, 0.34);
        const shade = 0.65 + t * 0.35;
        ctx.fillStyle = `rgba(${Math.round(18 * shade)},${Math.round(52 * shade)},${Math.round(22 * shade)},0.65)`;
        ctx.beginPath();
        ctx.ellipse(
          mx,
          my,
          len * 0.26,
          (4.5 + (1 - t) * 2.5) * sc,
          ang * 0.35,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
      // Central woody stem
      ctx.strokeStyle = "#2d1f14";
      ctx.lineWidth = 4.5 * sc;
      ctx.beginPath();
      ctx.moveTo(s * 0.5, s * 0.96);
      ctx.lineTo(s * 0.5, s * 0.14);
      ctx.stroke();

      // Secondary twigs with feathery needle clusters
      for (let i = 0; i < 42; i++) {
        const t = i / 42;
        const y = s * (0.92 - t * 0.78);
        const side = i % 2 === 0 ? 1 : -1;
        const jitter = Math.sin(i * 12.7) * 0.16;
        const len =
          (1 - t * 0.68) * s * (0.34 + Math.abs(Math.sin(i * 5.3)) * 0.14);
        const ang = side * (0.55 + jitter);
        const ex = s * 0.5 + Math.sin(ang) * len;
        const ey = y - Math.cos(ang) * len * 0.42;

        ctx.strokeStyle = "#332518";
        ctx.lineWidth = 2.0 * sc;
        ctx.beginPath();
        ctx.moveTo(s * 0.5, y);
        ctx.lineTo(ex, ey);
        ctx.stroke();

        // Fine needles fanning off each twig
        for (let n = 0; n < 14; n++) {
          const nt = n / 14;
          const nx = lerp(s * 0.5, ex, nt);
          const ny = lerp(y, ey, nt);
          const nSide = n % 2 === 0 ? 1 : -1;
          const nAng = ang + nSide * (0.45 + (n % 3) * 0.18);
          const nLen = (1 - nt * 0.45) * (10 + (n % 4) * 3.5) * sc;
          const shade = 0.58 + t * 0.32 + nt * 0.22;
          ctx.strokeStyle = `rgb(${Math.round((20 + (i % 14)) * shade)},${Math.round((60 + (i % 26)) * shade)},${Math.round((26 + (i % 12)) * shade)})`;
          ctx.lineWidth = 2.8 * sc;
          ctx.beginPath();
          ctx.moveTo(nx, ny);
          ctx.lineTo(nx + Math.sin(nAng) * nLen, ny - Math.cos(nAng) * nLen);
          ctx.stroke();
        }
      }
    });

    textures.leaf = genCanvasTex(gl, 512, (ctx, s) => {
      const sc = s / 256;
      ctx.clearRect(0, 0, s, s);
      for (let i = 0; i < 72; i++) {
        const a = i * 2.39996,
          radNorm = Math.sqrt(i / 72),
          r = radNorm * s * 0.42;
        const x = s * 0.5 + Math.cos(a) * r,
          y = s * 0.5 + Math.sin(a) * r;
        const shade = 0.62 + radNorm * 0.48;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(a);
        ctx.fillStyle = `rgb(${Math.round((52 + (i % 26)) * shade)},${Math.round((94 + (i % 32)) * shade)},${Math.round((38 + (i % 18)) * shade)})`;
        ctx.beginPath();
        ctx.ellipse(0, 0, 21 * sc, 12 * sc, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    });

    textures.fern = genCanvasTex(gl, 256, (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      ctx.strokeStyle = "#325926";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(s * 0.5, s * 0.96);
      ctx.lineTo(s * 0.5, s * 0.08);
      ctx.stroke();
      for (let i = 0; i < 18; i++) {
        const t = i / 18,
          y = s * (0.91 - t * 0.8),
          w = Math.sin(t * Math.PI) * s * 0.42 + 6;
        const shade = 0.65 + t * 0.42;
        ctx.fillStyle = `rgb(${Math.round((46 + (i % 16)) * shade)},${Math.round((98 + (i % 26)) * shade)},${Math.round((36 + (i % 14)) * shade)})`;
        ctx.beginPath();
        ctx.ellipse(s * 0.5 - w * 0.48, y, w * 0.46, 3.8, -0.26, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(s * 0.5 + w * 0.48, y, w * 0.46, 3.8, 0.26, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    textures.grass = genCanvasTex(gl, 256, (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      for (let i = 0; i < 30; i++) {
        const x = s * (0.1 + (i / 30) * 0.8),
          lean = (i % 2 ? 1 : -1) * (14 + (i % 5) * 9),
          h = s * (0.55 + (i % 4) * 0.11);
        const grad = ctx.createLinearGradient(x, s, x + lean, s - h);
        grad.addColorStop(
          0,
          `rgb(${68 + (i % 12)},${74 + (i % 14)},${42 + (i % 8)})`,
        );
        grad.addColorStop(
          0.35,
          `rgb(${62 + (i % 16)},${88 + (i % 18)},${38 + (i % 12)})`,
        );
        grad.addColorStop(
          1,
          `rgb(${88 + (i % 24)},${124 + (i % 26)},${52 + (i % 16)})`,
        );
        ctx.strokeStyle = grad;
        ctx.lineWidth = 5.5;
        ctx.beginPath();
        ctx.moveTo(x, s);
        ctx.quadraticCurveTo(x + lean * 0.4, s - h * 0.5, x + lean, s - h);
        ctx.stroke();
      }
    });

    textures.wildflower = genCanvasTex(gl, 256, (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      // Slender meadow stems
      for (let i = 0; i < 14; i++) {
        const x = s * (0.14 + (i / 14) * 0.72),
          lean = (i % 2 ? 1 : -1) * (10 + (i % 4) * 8),
          h = s * (0.58 + (i % 3) * 0.12);
        ctx.strokeStyle = `rgb(${48 + (i % 14)},${92 + (i % 22)},${34 + (i % 12)})`;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(x, s);
        ctx.quadraticCurveTo(x + lean * 0.45, s - h * 0.5, x + lean, s - h);
        ctx.stroke();
        // High-contrast wildflower blossoms at stem tips
        const bx = x + lean,
          by = s - h;
        const palette = [
          ["#ffd83d", "#b87408"], // Buttercup gold
          ["#f8f4e8", "#e5a922"], // Meadow daisy
          ["#b68cff", "#5c369c"], // Highland heather
          ["#78b4ff", "#2e5cb8"], // Cornflower blue
        ];
        const [petal, center] = palette[i % palette.length];
        ctx.fillStyle = petal;
        for (let p = 0; p < 5; p++) {
          const a = (p / 5) * Math.PI * 2 + i * 0.4;
          ctx.beginPath();
          ctx.ellipse(
            bx + Math.cos(a) * 6.2,
            by + Math.sin(a) * 6.2,
            5.2,
            3.4,
            a,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
        ctx.fillStyle = center;
        ctx.beginPath();
        ctx.arc(bx, by, 3.3, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    textures.coniferImp = genCanvasTex(gl, 128, (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      ctx.fillStyle = "#3b2618";
      ctx.fillRect(s * 0.47, s * 0.26, s * 0.06, s * 0.74);
      for (let tier = 0; tier < 6; tier++) {
        const y = s * (0.12 + tier * 0.125),
          w = s * (0.095 + tier * 0.042),
          h = s * 0.18;
        ctx.fillStyle = `rgb(${16 + tier * 2},${38 + tier * 4},${20 + tier * 2})`;
        ctx.beginPath();
        ctx.moveTo(s * 0.5, y - h * 0.78);
        ctx.lineTo(s * 0.5 + w, y + h * 0.45);
        ctx.lineTo(s * 0.5 - w, y + h * 0.45);
        ctx.closePath();
        ctx.fill();
      }
    });

    textures.decidImp = genCanvasTex(gl, 128, (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      ctx.fillStyle = "#442c1c";
      ctx.fillRect(s * 0.45, s * 0.44, s * 0.1, s * 0.56);
      const blobs = [
        [0.5, 0.34, 0.26, "#3b682c"],
        [0.32, 0.42, 0.2, "#325824"],
        [0.68, 0.42, 0.2, "#467634"],
        [0.42, 0.24, 0.19, "#4c7e38"],
        [0.58, 0.26, 0.18, "#3e6c2e"],
      ];
      for (const [bx, by, br, col] of blobs) {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(s * bx, s * by, s * br, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }

  // ─── Procedural Geometry Builders ───────────────────────────────────────────
  const meshes = {};
  function makeBuilder(gl) {
    const pos = [],
      norm = [],
      uv = [],
      ao = [],
      sway = [],
      idx = [];
    const addV = (x, y, z, nx, ny, nz, u, v, a, sw) => {
      const id = pos.length / 3;
      pos.push(x, y, z);
      norm.push(nx, ny, nz);
      uv.push(u, v);
      ao.push(a);
      sway.push(sw);
      return id;
    };
    return {
      tube(seg, rings, r0, r1, h, bendX, bendZ, yOff, swMul, flare = 1.0) {
        const base = pos.length / 3;
        for (let j = 0; j <= rings; j++) {
          const t = j / rings;
          const rootBoost = t < 0.2 ? lerp(flare, 1.0, t / 0.2) : 1.0;
          const r = lerp(r0, r1, t) * rootBoost;
          const cx = bendX * t * t,
            cz = bendZ * t * t,
            y = yOff + t * h;
          for (let i = 0; i <= seg; i++) {
            const a = (i / seg) * Math.PI * 2,
              ca = Math.cos(a),
              sa = Math.sin(a);
            addV(
              cx + ca * r,
              y,
              cz + sa * r,
              ca,
              0.12,
              sa,
              i / seg,
              t * 3.0,
              0.52 + 0.48 * t,
              swMul * t * t,
            );
          }
        }
        for (let j = 0; j < rings; j++)
          for (let i = 0; i < seg; i++) {
            const a = base + j * (seg + 1) + i,
              b = a + seg + 1;
            idx.push(a, b, a + 1, a + 1, b, b + 1);
          }
      },
      // 2x2 arched & cupped foliage card (eliminates flat-plane silhouette)
      curvedCard(cx, cy, cz, w, h, rotY, tilt, bend, cup, aoVal, swVal) {
        const c = Math.cos(rotY),
          s = Math.sin(rotY),
          ct = Math.cos(tilt),
          st = Math.sin(tilt);
        const base = pos.length / 3;
        for (let j = 0; j <= 2; j++) {
          const vt = j / 2; // 0 = base, 1 = tip
          for (let i = 0; i <= 2; i++) {
            const ut = i / 2; // 0..1 across width
            const lx = (ut - 0.5) * w;
            const ly = vt * h * ct - bend * vt * vt * h;
            const lz = vt * h * st - cup * Math.pow(ut - 0.5, 2) * w;
            const rx = lx * c - lz * s,
              rz = lx * s + lz * c;
            const nx = -s * 0.25 + (ut - 0.5) * 0.4 * c;
            const ny = 0.85 - vt * 0.25;
            const nz = c * 0.25 + (ut - 0.5) * 0.4 * s;
            const inv = 1 / Math.hypot(nx, ny, nz);
            addV(
              cx + rx,
              cy + ly,
              cz + rz,
              nx * inv,
              ny * inv,
              nz * inv,
              ut,
              1 - vt,
              aoVal * (0.78 + 0.22 * vt),
              swVal * vt,
            );
          }
        }
        for (let j = 0; j < 2; j++)
          for (let i = 0; i < 2; i++) {
            const a = base + j * 3 + i,
              b = a + 3;
            idx.push(a, a + 1, b, a + 1, b + 1, b);
          }
      },
      // Lightweight 1x1 quad card for small ground cover & distant impostors
      card(cx, cy, cz, w, h, rotY, tilt, aoVal, swVal) {
        const c = Math.cos(rotY),
          s = Math.sin(rotY),
          ct = Math.cos(tilt),
          st = Math.sin(tilt);
        const hw = w * 0.5,
          dy = h * ct,
          dz = h * st;
        const nx = -s * 0.25,
          ny = 0.88,
          nz = c * 0.25,
          inv = 1 / Math.hypot(nx, ny, nz);
        const base = pos.length / 3;
        const pts = [
          [-hw, 0, 0, 0, 1, aoVal * 0.78, 0],
          [hw, 0, 0, 1, 1, aoVal * 0.78, 0],
          [hw, dy, dz, 1, 0, aoVal, swVal],
          [-hw, dy, dz, 0, 0, aoVal, swVal],
        ];
        for (const [lx, ly, lz, u, v, a, sw] of pts) {
          addV(
            cx + lx * c - lz * s,
            cy + ly,
            cz + lx * s + lz * c,
            nx * inv,
            ny * inv,
            nz * inv,
            u,
            v,
            a,
            sw,
          );
        }
        idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      },
      box(cx, cy, cz, sx, sy, sz, ao0, ao1, partId = 0) {
        const hx = sx * 0.5,
          hy = sy * 0.5,
          hz = sz * 0.5;
        const faces = [
          [
            [0, 0, 1],
            [-hx, -hy, hz],
            [hx, -hy, hz],
            [hx, hy, hz],
            [-hx, hy, hz],
          ],
          [
            [0, 0, -1],
            [hx, -hy, -hz],
            [-hx, -hy, -hz],
            [-hx, hy, -hz],
            [hx, hy, -hz],
          ],
          [
            [1, 0, 0],
            [hx, -hy, hz],
            [hx, -hy, -hz],
            [hx, hy, -hz],
            [hx, hy, hz],
          ],
          [
            [-1, 0, 0],
            [-hx, -hy, -hz],
            [-hx, -hy, hz],
            [-hx, hy, hz],
            [-hx, hy, -hz],
          ],
          [
            [0, 1, 0],
            [-hx, hy, hz],
            [hx, hy, hz],
            [hx, hy, -hz],
            [-hx, hy, -hz],
          ],
        ];
        const uvs = [
          [0, 1],
          [1, 1],
          [1, 0],
          [0, 0],
        ];
        for (const f of faces) {
          const base = pos.length / 3,
            n = f[0];
          for (let i = 0; i < 4; i++) {
            const p = f[i + 1];
            addV(
              cx + p[0],
              cy + p[1],
              cz + p[2],
              n[0],
              n[1],
              n[2],
              uvs[i][0],
              uvs[i][1],
              i < 2 ? ao0 : ao1,
              partId,
            );
          }
          idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
      },
      taperedBox(cx, cy, cz, sx0, sz0, sx1, sz1, sy, ao0, ao1, partId = 0) {
        const hx0 = sx0 * 0.5,
          hz0 = sz0 * 0.5,
          hx1 = sx1 * 0.5,
          hz1 = sz1 * 0.5,
          hy = sy * 0.5;
        const faces = [
          [
            [-hx0, -hy, hz0],
            [hx0, -hy, hz0],
            [hx1, hy, hz1],
            [-hx1, hy, hz1],
          ],
          [
            [hx0, -hy, -hz0],
            [-hx0, -hy, -hz0],
            [-hx1, hy, -hz1],
            [hx1, hy, -hz1],
          ],
          [
            [hx0, -hy, hz0],
            [hx0, -hy, -hz0],
            [hx1, hy, -hz1],
            [hx1, hy, hz1],
          ],
          [
            [-hx0, -hy, -hz0],
            [-hx0, -hy, hz0],
            [-hx1, hy, hz1],
            [-hx1, hy, -hz1],
          ],
          [
            [-hx1, hy, hz1],
            [hx1, hy, hz1],
            [hx1, hy, -hz1],
            [-hx1, hy, -hz1],
          ],
        ];
        const uvs = [
          [0, 1],
          [1, 1],
          [1, 0],
          [0, 0],
        ];
        for (const f of faces) {
          const base = pos.length / 3;
          const p0 = f[0],
            p1 = f[1],
            p3 = f[3];
          const ux = p1[0] - p0[0],
            uy = p1[1] - p0[1],
            uz = p1[2] - p0[2];
          const vx = p3[0] - p0[0],
            vy = p3[1] - p0[1],
            vz = p3[2] - p0[2];
          const nx = uy * vz - uz * vy,
            ny = uz * vx - ux * vz,
            nz = ux * vy - uy * vx;
          const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
          for (let i = 0; i < 4; i++) {
            const p = f[i];
            addV(
              cx + p[0],
              cy + p[1],
              cz + p[2],
              nx * inv,
              ny * inv,
              nz * inv,
              uvs[i][0],
              uvs[i][1],
              i < 2 ? ao0 : ao1,
              partId,
            );
          }
          idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
      },
      roof(cx, cy, cz, w, h, d, partId = -1) {
        const hw = w * 0.5,
          hd = d * 0.5;
        const addTri = (a, b, c, nx, ny, nz) => {
          const base = pos.length / 3;
          addV(cx + a[0], cy + a[1], cz + a[2], nx, ny, nz, 0, 1, 0.8, partId);
          addV(cx + b[0], cy + b[1], cz + b[2], nx, ny, nz, 1, 1, 0.8, partId);
          addV(
            cx + c[0],
            cy + c[1],
            cz + c[2],
            nx,
            ny,
            nz,
            0.5,
            0,
            1.0,
            partId,
          );
          idx.push(base, base + 1, base + 2);
        };
        const addQ = (a, b, c, d2, nx, ny, nz) => {
          const base = pos.length / 3;
          addV(cx + a[0], cy + a[1], cz + a[2], nx, ny, nz, 0, 1, 0.82, partId);
          addV(cx + b[0], cy + b[1], cz + b[2], nx, ny, nz, 1, 1, 0.82, partId);
          addV(cx + c[0], cy + c[1], cz + c[2], nx, ny, nz, 1, 0, 1.0, partId);
          addV(
            cx + d2[0],
            cy + d2[1],
            cz + d2[2],
            nx,
            ny,
            nz,
            0,
            0,
            1.0,
            partId,
          );
          idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
        };
        addQ([-hw, 0, hd], [hw, 0, hd], [hw, h, 0], [-hw, h, 0], 0, 0.72, 0.69);
        addQ(
          [hw, 0, -hd],
          [-hw, 0, -hd],
          [-hw, h, 0],
          [hw, h, 0],
          0,
          0.72,
          -0.69,
        );
        addTri([-hw, 0, -hd], [-hw, 0, hd], [-hw, h, 0], -1, 0, 0);
        addTri([hw, 0, hd], [hw, 0, -hd], [hw, h, 0], 1, 0, 0);
      },
      // Smooth-normal granite boulder with ridged deformation
      facetedRock(r) {
        const seg = 14,
          rings = 10;
        const pts = [],
          norms = [],
          uvs = [],
          aos = [];
        for (let j = 0; j <= rings; j++) {
          const v = j / rings,
            phi = v * Math.PI;
          for (let i = 0; i <= seg; i++) {
            const u = i / seg,
              th = u * Math.PI * 2;
            const nx = Math.sin(phi) * Math.cos(th),
              ny = Math.cos(phi),
              nz = Math.sin(phi) * Math.sin(th);
            const ridge1 =
              1.0 -
              Math.abs(Math.sin(nx * 2.8 + nz * 2.4) * Math.cos(ny * 2.6));
            const ridge2 =
              1.0 - Math.abs(Math.cos(nx * 4.9 - ny * 3.7 + nz * 3.4));
            const rad = r * (0.74 + ridge1 * 0.22 + ridge2 * 0.1);
            pts.push([nx * rad, ny * rad * 0.68 + r * 0.28, nz * rad]);
            norms.push([0, 0, 0]);
            uvs.push([u * 2, v * 2]);
            aos.push(0.5 + 0.5 * Math.max(0, ny));
          }
        }
        const stride = seg + 1;
        const addTriN = (ia, ib, ic) => {
          const a = pts[ia],
            b = pts[ib],
            c = pts[ic];
          const ux = b[0] - a[0],
            uy = b[1] - a[1],
            uz = b[2] - a[2];
          const vx = c[0] - a[0],
            vy = c[1] - a[1],
            vz = c[2] - a[2];
          const nx = uy * vz - uz * vy,
            ny = uz * vx - ux * vz,
            nz = ux * vy - uy * vx;
          for (const k of [ia, ib, ic]) {
            norms[k][0] += nx;
            norms[k][1] += ny;
            norms[k][2] += nz;
          }
        };
        const base = pos.length / 3;
        for (let j = 0; j < rings; j++)
          for (let i = 0; i < seg; i++) {
            const a = j * stride + i,
              b = a + stride;
            if (j > 0) {
              addTriN(a, a + 1, b);
              idx.push(base + a, base + a + 1, base + b);
            }
            if (j < rings - 1) {
              addTriN(a + 1, b + 1, b);
              idx.push(base + a + 1, base + b + 1, base + b);
            }
          }
        for (let j = 0; j <= rings; j++) {
          const s = j * stride,
            e = s + seg;
          for (let c = 0; c < 3; c++) {
            const sum = norms[s][c] + norms[e][c];
            norms[s][c] = norms[e][c] = sum;
          }
        }
        for (let k = 0; k < pts.length; k++) {
          const n = norms[k],
            len = Math.hypot(n[0], n[1], n[2]);
          const inv = len > 1e-6 ? 1 / len : 1;
          addV(
            pts[k][0],
            pts[k][1],
            pts[k][2],
            len > 1e-6 ? n[0] * inv : 0,
            len > 1e-6 ? n[1] * inv : k < stride ? 1 : -1,
            len > 1e-6 ? n[2] * inv : 0,
            uvs[k][0],
            uvs[k][1],
            aos[k],
            0,
          );
        }
      },
      build() {
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        const bindAttr = (loc, arr, sz) => {
          const b = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, b);
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW);
          gl.enableVertexAttribArray(loc);
          gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, 0, 0);
        };
        bindAttr(0, pos, 3);
        bindAttr(1, norm, 3);
        bindAttr(2, uv, 2);
        bindAttr(3, ao, 1);
        bindAttr(4, sway, 1);
        const ibo = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
        gl.bufferData(
          gl.ELEMENT_ARRAY_BUFFER,
          new Uint16Array(idx),
          gl.STATIC_DRAW,
        );
        gl.bindVertexArray(null);
        return { vao, count: idx.length };
      },
    };
  }

  function buildMeshes(gl) {
    // Conifer Trunk (slimmer profile, subtle root flare) & Arched Foliage Boughs
    let b = makeBuilder(gl);
    b.tube(8, 7, 0.24, 0.04, 11.5, 0.18, -0.12, -0.35, 0.35, 1.28);
    meshes.coniferTrunk = b.build();

    b = makeBuilder(gl);
    for (let tier = 0; tier < 10; tier++) {
      const y = 2.4 + tier * 0.92,
        rad = 1.65 - tier * 0.135,
        n = 6 - Math.floor(tier * 0.32);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + tier * 0.92;
        b.curvedCard(
          Math.cos(a) * 0.12,
          y,
          Math.sin(a) * 0.12,
          rad * 1.25,
          rad * 1.32,
          a,
          1.52 + tier * 0.025,
          0.38,
          0.14,
          0.55 + tier * 0.05,
          0.38 + tier * 0.09,
        );
      }
    }
    // Pointed conifer crown cluster enveloping trunk tip
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.35;
      b.curvedCard(
        0.18 + Math.cos(a) * 0.03,
        10.75,
        -0.12 + Math.sin(a) * 0.03,
        0.42,
        1.52,
        a,
        -0.18,
        -0.06,
        0.08,
        0.92,
        1.15,
      );
    }
    meshes.coniferFoliage = b.build();

    // Deciduous Trunk (slimmer trunk + 4 primary branches) & Cupped Leaf Clusters
    b = makeBuilder(gl);
    b.tube(8, 6, 0.26, 0.1, 5.6, 0.2, 0.14, -0.35, 0.22, 1.32);
    b.tube(6, 3, 0.11, 0.04, 2.9, 1.35, 0.45, 3.8, 0.42, 1.12);
    b.tube(6, 3, 0.1, 0.04, 2.7, -1.15, -0.78, 4.1, 0.45, 1.12);
    b.tube(6, 3, 0.09, 0.03, 2.5, -0.62, 1.22, 4.3, 0.48, 1.1);
    b.tube(6, 3, 0.09, 0.03, 2.4, 0.72, -1.12, 4.5, 0.48, 1.1);
    meshes.decidTrunk = b.build();

    b = makeBuilder(gl);
    for (let i = 0; i < 16; i++) {
      const a = i * 2.39996,
        r = 0.55 + (i % 4) * 0.65,
        y = 4.6 + (i % 3) * 1.18;
      b.curvedCard(
        Math.cos(a) * r,
        y,
        Math.sin(a) * r,
        3.1,
        2.8,
        a,
        0.38,
        0.16,
        0.22,
        0.64 + (i % 3) * 0.12,
        0.65,
      );
    }
    meshes.decidFoliage = b.build();

    // Faceted Granite Boulder & Campfire Ring
    b = makeBuilder(gl);
    b.facetedRock(1.18);
    meshes.boulder = b.build();
    b = makeBuilder(gl);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      b.box(
        Math.cos(a) * 0.82,
        0.16,
        Math.sin(a) * 0.82,
        0.42,
        0.32,
        0.34,
        0.55,
        0.88,
      );
    }
    meshes.campfire = b.build();

    // Splayed Fern Fronds & Grass/Wildflower Cards
    b = makeBuilder(gl);
    for (let i = 0; i < 6; i++)
      b.curvedCard(
        0,
        0.04,
        0,
        0.62,
        1.02,
        (i * Math.PI) / 3,
        1.05,
        0.25,
        0.12,
        0.85,
        0.65,
      );
    meshes.fern = b.build();
    b = makeBuilder(gl);
    for (let i = 0; i < 3; i++)
      b.card(
        0,
        0,
        0,
        0.92,
        0.78,
        (i * Math.PI) / 3 + 0.25,
        0.14,
        0.82,
        0.78,
      );
    meshes.grass = b.build();

    b = makeBuilder(gl);
    for (let i = 0; i < 2; i++)
      b.card(0, 0, 0, 0.95, 0.92, (i * Math.PI) / 2 + 0.35, 0.16, 0.9, 0.82);
    meshes.wildflower = b.build();

    const buildImpostor = (w, h) => {
      const ib = makeBuilder(gl);
      for (let i = 0; i < 2; i++)
        ib.card(0, 0, 0, w, h, i * Math.PI * 0.5 + 0.3, 0.0, 0.95, 0.35);
      return ib.build();
    };
    meshes.coniferImpostor = buildImpostor(3.4, 12.6);
    meshes.decidImpostor = buildImpostor(6.4, 9.8);

    // Cottage Body (Stone Plinth, Walls, Corner Timbers, Overhanging Roof, Chimney Cap, Door Frame)
    b = makeBuilder(gl);
    b.box(0, 0.22, 0, 4.95, 0.56, 3.95, 0.5, 0.72, -2); // Stone plinth
    b.box(0, 1.75, 0, 4.6, 2.65, 3.6, 0.65, 0.95, 0); // Plaster walls
    // Corner timber posts
    for (const sx of [-2.28, 2.28])
      for (const sz of [-1.78, 1.78]) {
        b.box(sx, 1.75, sz, 0.22, 2.68, 0.22, 0.55, 0.82, -3);
      }
    b.roof(0, 3.02, 0, 5.55, 2.28, 4.55, -1); // Overhanging eaves
    b.box(1.35, 4.2, 0.65, 0.76, 2.1, 0.76, 0.48, 0.7, -2); // Chimney
    b.box(1.35, 5.28, 0.65, 0.92, 0.14, 0.92, 0.52, 0.76, -2); // Chimney cap
    b.box(0, 1.18, 1.83, 1.12, 1.88, 0.1, 0.52, 0.76, -3); // Door frame
    b.box(0, 1.14, 1.86, 0.9, 1.72, 0.1, 0.6, 0.82, -3); // Oak door
    // Window mullions & sills
    for (const wx of [-1.35, 1.35]) {
      for (const wz of [1.865, -1.865]) {
        b.box(wx, 1.85, wz, 0.06, 0.78, 0.05, 0.5, 0.75, -3);
        b.box(wx, 1.85, wz, 0.78, 0.06, 0.05, 0.5, 0.75, -3);
        b.box(wx, 1.44, wz, 0.88, 0.08, 0.12, 0.52, 0.76, -3);
      }
    }
    // Yard props: low stone bench/wall & stacked firewood pile near door
    b.box(-1.35, 0.16, 2.22, 1.15, 0.34, 0.56, 0.45, 0.68, -2);
    for (let k = 0; k < 3; k++)
      b.box(1.05 + k * 0.22, 0.12, 2.15, 0.18, 0.16, 0.64, 0.5, 0.74, -3);
    for (let k = 0; k < 2; k++)
      b.box(1.16 + k * 0.22, 0.27, 2.15, 0.18, 0.15, 0.62, 0.54, 0.78, -3);
    meshes.cottageBody = b.build();

    b = makeBuilder(gl);
    b.box(-1.35, 1.85, 1.83, 0.78, 0.78, 0.08, 1, 1);
    b.box(1.35, 1.85, 1.83, 0.78, 0.78, 0.08, 1, 1);
    b.box(-1.35, 1.85, -1.83, 0.78, 0.78, 0.08, 1, 1);
    b.box(1.35, 1.85, -1.83, 0.78, 0.78, 0.08, 1, 1);
    meshes.cottageWin = b.build();

    // Lamppost
    b = makeBuilder(gl);
    b.taperedBox(0, 0.22, 0, 0.56, 0.56, 0.34, 0.34, 0.48, 0.45, 0.72); // Flared base
    b.taperedBox(0, 0.56, 0, 0.32, 0.32, 0.2, 0.2, 0.22, 0.6, 0.8); // Base collar
    b.taperedBox(0, 1.82, 0, 0.2, 0.2, 0.15, 0.15, 2.35, 0.62, 0.9); // Tapered post
    b.taperedBox(0, 3.01, 0, 0.24, 0.24, 0.42, 0.42, 0.1, 0.72, 0.92); // Lantern cradle
    for (const sx of [-0.16, 0.16])
      for (const sz of [-0.16, 0.16])
        b.box(sx, 3.22, sz, 0.04, 0.38, 0.04, 0.75, 0.94); // Lantern corner struts
    b.taperedBox(0, 3.43, 0, 0.56, 0.56, 0.48, 0.48, 0.08, 0.78, 0.96); // Cap eave
    b.taperedBox(0, 3.61, 0, 0.46, 0.46, 0.06, 0.06, 0.28, 0.82, 1.0); // Pointed cap
    b.box(0, 3.79, 0, 0.08, 0.1, 0.08, 0.88, 1.0); // Finial
    meshes.lampPost = b.build();
    b = makeBuilder(gl);
    b.box(0, 3.22, 0, 0.32, 0.38, 0.32, 1, 1);
    meshes.lampGlow = b.build();

    // Waystone Stepped Base & Tapered Obelisk
    b = makeBuilder(gl);
    b.box(0, 0.18, 0, 2.05, 0.38, 1.85, 0.5, 0.76);
    b.box(0, 0.5, 0, 1.48, 0.32, 1.32, 0.58, 0.84);
    b.taperedBox(0, 2.55, 0, 1.05, 0.82, 0.62, 0.48, 3.85, 0.65, 0.98);
    meshes.waystoneBody = b.build();
    b = makeBuilder(gl);
    b.box(0, 2.35, 0, 0.92, 0.24, 0.72, 1, 1);
    b.box(0, 4.65, 0, 0.34, 0.56, 0.34, 1, 1);
    meshes.waystoneRune = b.build();

    // Coastal Lighthouse Tower & Beacon
    b = makeBuilder(gl);
    b.tube(12, 8, 2.45, 1.42, 16.5, 0, 0, -0.4, 0.0, 1.12);
    b.box(0, 16.3, 0, 3.65, 0.35, 3.65, 0.72, 0.95, -2);
    b.box(0, 19.35, 0, 2.55, 0.45, 2.55, 0.78, 1.0, -2);
    b.tube(10, 3, 1.45, 0.1, 2.1, 0, 0, 19.55, 0.0);
    meshes.lighthouseBody = b.build();
    b = makeBuilder(gl);
    b.tube(10, 2, 1.12, 1.12, 2.4, 0, 0, 16.6, 0.0);
    meshes.lighthouseLamp = b.build();

    // Coastal Wooden Pier (extends along +Z)
    b = makeBuilder(gl);
    b.box(0, 0.95, 5.5, 2.4, 0.22, 12.2, 0.75, 0.95, -3);
    for (let z = 0.5; z <= 11.2; z += 2.65) {
      b.box(-1.05, 0.15, z, 0.26, 2.6, 0.26, 0.5, 0.85, -3);
      b.box(1.05, 0.15, z, 0.26, 2.6, 0.26, 0.5, 0.85, -3);
    }
    meshes.dock = b.build();

    // Coastal Sailboat (Tapered Hull + Mast + Billowed Canvas Sail)
    b = makeBuilder(gl);
    b.taperedBox(0, 0.22, 0, 1.15, 3.1, 1.72, 3.9, 0.58, 0.62, 0.92, -3); // Main hull
    b.taperedBox(0, 0.42, 2.15, 0.35, 0.65, 1.05, 0.95, 0.42, 0.7, 0.95, -3); // Tapered bow
    b.tube(6, 2, 0.07, 0.05, 4.5, 0, 0, 0.45, 0.0); // Mast
    b.curvedCard(
      0.06,
      1.05,
      0.15,
      2.3,
      3.3,
      Math.PI * 0.5,
      0.04,
      0.05,
      -0.35,
      0.95,
      0.0,
    ); // Billowed sail
    meshes.boat = b.build();

    // Weathered Shoreline Driftwood Log
    b = makeBuilder(gl);
    b.taperedBox(0, 0.08, 0, 0.24, 2.5, 0.15, 0.15, 0.2, 0.55, 0.85);
    b.taperedBox(0.16, 0.1, 0.85, 0.14, 1.1, 0.07, 0.07, 0.13, 0.58, 0.86);
    meshes.driftwood = b.build();
  }

  // ─── Ecological Chunk Population ────────────────────────────────────────────
  function populateChunkProps(cx, cz, ox, oz, pushInst, colliders) {
    const inChunk = (x, z) =>
      x >= ox && x < ox + CHUNK_SIZE && z >= oz && z < oz + CHUNK_SIZE;
    const forEachInChunk = (cellSize, getCell, fn, checkBounds = true) => {
      const ccx = Math.floor((ox + CHUNK_SIZE * 0.5) / cellSize),
        ccz = Math.floor((oz + CHUNK_SIZE * 0.5) / cellSize);
      for (let dx = -1; dx <= 1; dx++)
        for (let dz = -1; dz <= 1; dz++) {
          const item = getCell(ccx + dx, ccz + dz);
          if (item && (!checkBounds || inChunk(item.x, item.z))) fn(item);
        }
    };

    // Villages (Organic Ring Layout with Jitter & Slope Check)
    forEachInChunk(
      VILLAGE_CELL,
      getVillageAtCell,
      (v) => {
        if (inChunk(v.x, v.z)) {
          pushInst(
            "campfires",
            v.x,
            getTerrainHeight(v.x, v.z),
            v.z,
            1.0,
            0,
            0,
            0.5,
          );
          colliders.push({ x: v.x, z: v.z, r: 1.05 });
        }
        for (let i = 0; i < 6; i++) {
          const a =
            (i / 6) * Math.PI * 2 + (hash2D(v.cx, v.cz, 601 + i) - 0.5) * 0.52;
          const rad = 10.8 + hash2D(v.cx, v.cz, 619 + i) * (v.radius - 11.5);
          const hx = v.x + Math.cos(a) * rad,
            hz = v.z + Math.sin(a) * rad;
          if (inChunk(hx, hz)) {
            const hy = getTerrainHeight(hx, hz),
              hn = getTerrainNormal(hx, hz);
            if (hy > WATER_LEVEL + 0.8 && hn[1] >= 0.82) {
              const sc = 0.88 + hash2D(v.cx, v.cz, 641 + i) * 0.3;
              const rotJitter = (hash2D(v.cx, v.cz, 647 + i) - 0.5) * 0.28;
              pushInst(
                "cottages",
                hx,
                hy,
                hz,
                sc,
                a + Math.PI * 0.5 + rotJitter,
                0,
                hash2D(v.cx, v.cz, 653 + i),
              );
              colliders.push({ x: hx, z: hz, r: 2.8 * sc });
            }
          }
          const lx = v.x + Math.cos(a + 0.32) * 7.8,
            lz = v.z + Math.sin(a + 0.32) * 7.8;
          if (inChunk(lx, lz)) {
            pushInst("lamps", lx, getTerrainHeight(lx, lz), lz, 1.0, a, 0, 0.5);
            colliders.push({ x: lx, z: lz, r: 0.35 });
          }
        }
      },
      false,
    );

    // Ancient Waystones, Coastal Lighthouses, Wooden Docks & Sailboats
    forEachInChunk(WAYSTONE_CELL, getWaystoneAtCell, (w) => {
      pushInst(
        "waystones",
        w.x,
        getTerrainHeight(w.x, w.z),
        w.z,
        1.0,
        w.rot,
        0,
        0.5,
        discoveredWaystones.has(w.id) ? 1.0 : 0.0,
      );
      colliders.push({ x: w.x, z: w.z, r: 1.25 });
    });
    forEachInChunk(LIGHTHOUSE_CELL, getLighthouseAtCell, (lh) => {
      pushInst(
        "lighthouses",
        lh.x,
        getTerrainHeight(lh.x, lh.z),
        lh.z,
        1.0,
        lh.rot,
        0,
        0.5,
      );
      colliders.push({ x: lh.x, z: lh.z, r: 2.55 });
    });
    forEachInChunk(DOCK_CELL, getDockAtCell, (dk) => {
      pushInst("docks", dk.x, WATER_LEVEL, dk.z, 1.0, dk.rot, 0, 0.5);
      const bx =
        dk.x + Math.cos(dk.seaAng) * 14.2 + Math.cos(dk.seaAng + 1.57) * 3.4;
      const bz =
        dk.z + Math.sin(dk.seaAng) * 14.2 + Math.sin(dk.seaAng + 1.57) * 3.4;
      pushInst("boats", bx, WATER_LEVEL, bz, 1.05, dk.rot + 0.45, 0, 0.7);
    });

    // Organic Flora: Grove Clustering + Tree-Base Micro-Clustering
    for (let i = 0; i < 28; i++) {
      const rx = hash2D(cx * 31 + i, cz * 17, 811),
        rz = hash2D(cx * 19, cz * 29 + i, 823);
      const x = ox + rx * CHUNK_SIZE,
        z = oz + rz * CHUNK_SIZE;
      const h = getTerrainHeight(x, z),
        n = getTerrainNormal(x, z);
      if (h < WATER_LEVEL + 0.85 || n[1] < 0.76) continue;
      const v = getNearestVillage(x, z);
      if (v && v.dist < v.radius + 3.5) continue;
      const w = getNearestWaystone(x, z);
      if (w && w.dist < 5.2) continue;
      const lh = getNearestLighthouse(x, z);
      if (lh && lh.dist < 7.5) continue;

      const c = getClimate(x, z);
      const rawForest = fbm2D(x * 0.018, z * 0.018, 2, 809);
      const sparseWeight = clamp(c.wDolomites + c.wMoorland, 0, 1);
      const forestMask = lerp(
        smoothstep(0.32, 0.68, rawForest),
        smoothstep(0.56, 0.72, rawForest),
        sparseWeight,
      );
      const woodDens = c.moisture * 0.75 + forestMask * 0.65;
      const sparseDens = forestMask * (0.65 + c.moisture * 0.55);
      const dens = lerp(woodDens, sparseDens, sparseWeight) - (h > 26.0 ? 0.75 : 0);
      if (hash2D(cx * 7 + i, cz * 13 + i, 839) > dens) continue;

      const sc = 0.72 + hash2D(cx + i, cz - i, 853) * 0.72;
      const rot = hash2D(cx - i, cz + i, 863) * Math.PI * 2;
      const seed = hash2D(cx + i * 3, cz + i * 5, 877);
      const isConifer =
        c.wMoorland > 0.45
          ? seed > 0.72
          : c.wDolomites > 0.45
            ? h > 5.5 || c.temp < 0.55 || seed > 0.25
            : h > 8.5 || c.temp < 0.45 || seed > 0.46;
      const tint =
        c.wMoorland > 0.45 && !isConifer
          ? 0.88
          : h > 24.0 || c.temp < 0.34
            ? 0.12
            : c.temp < 0.52 && c.moisture < 0.58
              ? 0.88
              : 0.45;
      const isDeadwood =
        (dens > 0.62 || h > 11.2) &&
        hash2D(cx + i * 7, cz - i * 3, 889) < (h > 11.2 ? 0.22 : 0.09);
      if (isDeadwood) {
        pushInst("snags", x, h, z, sc * 0.92, rot, -0.5, seed);
      } else {
        pushInst(isConifer ? "conifers" : "decids", x, h, z, sc, rot, tint, seed);
      }
      colliders.push({ x, z, r: 0.44 * sc });

      // Micro-cluster ferns around tree bases
      if (h < 12.5 && hash2D(cx + i, cz + i, 881) < 0.55) {
        const fa = hash2D(cx * 5 + i, cz, 883) * Math.PI * 2;
        const fr = 1.1 + hash2D(cx, cz * 5 + i, 887) * 1.4;
        const fx = x + Math.cos(fa) * fr,
          fz = z + Math.sin(fa) * fr;
        if (inChunk(fx, fz)) {
          pushInst(
            "ferns",
            fx,
            getTerrainHeight(fx, fz),
            fz,
            0.75 + seed * 0.45,
            fa,
            0.46,
            seed,
          );
        }
      }
    }

    // Clustered Rock Outcrops (1 primary boulder + 2-3 smaller satellites)
    for (let i = 0; i < 10; i++) {
      const x = ox + hash2D(cx * 11 + i, cz, 907) * CHUNK_SIZE,
        z = oz + hash2D(cx, cz * 13 + i, 919) * CHUNK_SIZE;
      const h = getTerrainHeight(x, z),
        n = getTerrainNormal(x, z);
      if (h < WATER_LEVEL + 0.12) continue;
      const v = getNearestVillage(x, z);
      if (v && v.dist < v.radius) continue;
      const isCoastal = h < WATER_LEVEL + 1.8;
      const isSteep = n[1] < 0.88;
      const rockChance = getClimate(x, z).wMoorland > 0.4 ? 0.62 : 0.35;
      if (!isCoastal && !isSteep && hash2D(cx * 3 + i, cz * 7, 923) > rockChance)
        continue;
      const sc = 0.68 + hash2D(cx + i, cz + i, 929) * 1.12;
      pushInst(
        "boulders",
        x,
        h - 0.18,
        z,
        sc,
        hash2D(cx - i, cz, 937) * 6.28,
        0.5,
        hash2D(cx, cz - i, 941),
      );
      colliders.push({ x, z, r: 0.88 * sc });
      const satCount = 2 + (hash2D(cx + i * 3, cz - i, 943) > 0.45 ? 1 : 0);
      for (let k = 0; k < satCount; k++) {
        const sa = hash2D(cx * 5 + i, cz + k * 11, 945) * Math.PI * 2;
        const sr = sc * (0.72 + hash2D(cx + k, cz * 7 + i, 947) * 0.58);
        const sx = x + Math.cos(sa) * sr,
          sz = z + Math.sin(sa) * sr;
        if (!inChunk(sx, sz)) continue;
        const sh = getTerrainHeight(sx, sz);
        if (sh < WATER_LEVEL - 0.1) continue;
        const ssc = sc * (0.28 + hash2D(cx - k, cz + i * 5, 949) * 0.28);
        pushInst(
          "boulders",
          sx,
          sh - 0.22 * ssc - 0.1,
          sz,
          ssc,
          sa + 1.1,
          0.5,
          hash2D(cx + k, cz - i, 951),
        );
      }
    }

    // Shoreline High-Tide Driftwood Logs (WATER_LEVEL + 0.35m to 0.65m)
    for (let i = 0; i < 10; i++) {
      const x = ox + hash2D(cx * 17 + i, cz + 3, 955) * CHUNK_SIZE,
        z = oz + hash2D(cx + 5, cz * 19 + i, 957) * CHUNK_SIZE;
      const h = getTerrainHeight(x, z),
        n = getTerrainNormal(x, z);
      if (h < WATER_LEVEL + 0.35 || h > WATER_LEVEL + 0.65 || n[1] < 0.88)
        continue;
      const v = getNearestVillage(x, z);
      if (v && v.dist < v.radius) continue;
      pushInst(
        "driftwood",
        x,
        h - 0.04,
        z,
        0.75 + hash2D(cx + i, cz, 959) * 0.6,
        hash2D(cx, cz + i, 961) * Math.PI * 2,
        -0.5,
        hash2D(cx - i, cz + i, 963),
      );
    }

    // Ground Cover (Dense Grass, Ferns & Open-Meadow Wildflowers)
    for (let i = 0; i < 80; i++) {
      const x = ox + hash2D(cx * 23 + i, cz, 953) * CHUNK_SIZE,
        z = oz + hash2D(cx, cz * 29 + i, 967) * CHUNK_SIZE;
      const h = getTerrainHeight(x, z),
        n = getTerrainNormal(x, z);
      if (h < WATER_LEVEL + 0.7 || h > 26.0 || n[1] < 0.82) continue;
      const v = getNearestVillage(x, z);
      if (v && v.dist < v.radius * 0.85) continue;
      const w = getNearestWaystone(x, z);
      if (w && w.dist < 3.5) continue;
      const c = getClimate(x, z);
      const rawForest = fbm2D(x * 0.018, z * 0.018, 2, 809);
      const sparseWeight = clamp(c.wDolomites + c.wMoorland, 0, 1);
      const forestMask = lerp(
        smoothstep(0.32, 0.68, rawForest),
        smoothstep(0.56, 0.72, rawForest),
        sparseWeight,
      );
      const isMeadowClearing =
        c.temp > 0.55 && c.moisture < 0.52 && forestMask < 0.38;
      const sc = 0.68 + hash2D(cx + i, cz, 977) * 0.75;
      const kind =
        i < 12
          ? "ferns"
          : isMeadowClearing && i < 32
            ? "wildflowers"
            : "grasses";
      pushInst(
        kind,
        x,
        h,
        z,
        sc,
        hash2D(cx, cz + i, 983) * 6.28,
        0.48,
        hash2D(cx + i, cz - i, 991),
      );
    }

    // Lone Alpine Barns / Cottages scattered across open meadows
    if (hash2D(cx, cz, 733) < 0.14) {
      const bx = ox + (0.2 + hash2D(cx * 3, cz * 7, 739) * 0.6) * CHUNK_SIZE;
      const bz = oz + (0.2 + hash2D(cx * 7, cz * 3, 743) * 0.6) * CHUNK_SIZE;
      const bh = getTerrainHeight(bx, bz);
      const bn = getTerrainNormal(bx, bz);
      const bv = getNearestVillage(bx, bz);
      const bw = getNearestWaystone(bx, bz);
      const blh = getNearestLighthouse(bx, bz);
      const bc = getClimate(bx, bz);
      const bForest = smoothstep(
        0.56,
        0.72,
        fbm2D(bx * 0.018, bz * 0.018, 2, 809),
      );
      if (
        (bc.wDolomites > 0.35 || bc.wMoorland > 0.35) &&
        bh >= WATER_LEVEL + 1.5 &&
        bh <= 24.0 &&
        bn[1] >= 0.88 &&
        bForest < 0.22 &&
        (!bv || bv.dist > bv.radius + 14.0) &&
        (!bw || bw.dist > 8.0) &&
        (!blh || blh.dist > 10.0)
      ) {
        const bsc = 0.68 + hash2D(cx, cz, 751) * 0.22;
        const brot = hash2D(cx + 5, cz - 5, 757) * Math.PI * 2;
        pushInst(
          "cottages",
          bx,
          bh,
          bz,
          bsc,
          brot,
          0,
          hash2D(cx, cz, 761),
        );
        colliders.push({ x: bx, z: bz, r: 2.8 * bsc });
      }
    }
  }

  Object.assign(W, {
    clamp,
    lerp,
    smoothstep,
    WATER_LEVEL,
    CHUNK_SIZE,
    VILLAGE_CELL,
    WAYSTONE_CELL,
    LIGHTHOUSE_CELL,
    DOCK_CELL,
    PROP_TYPES,
    discoveredWaystones,
    hash2D,
    vnoise2D,
    fbm2D,
    getClimate,
    getRegionInfo,
    getBiomeName,
    getRawHeight,
    getVillageAtCell,
    findNearestInGrid,
    getNearestVillage,
    getWaystoneAtCell,
    getNearestWaystone,
    getLighthouseAtCell,
    getNearestLighthouse,
    getDockAtCell,
    getWaystoneLore,
    getTerrainHeight,
    getTerrainNormal,
    textures,
    meshes,
    generateTextures,
    buildMeshes,
    populateChunkProps,
  });
})();
