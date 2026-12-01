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
  const ISLAND = {
    radius: 420,
    spawn: { x: -64, z: 206 },
    regions: {
      terraces: { id: "terraces", name: "Wind-Step Terraces", x: -55, z: 185 },
      glade: { id: "glade", name: "Sun-Spring Glade", x: -10, z: -15 },
      bay: { id: "bay", name: "Mirror-Tide Bay", x: 215, z: 80 },
      spires: { id: "spires", name: "Cloud-Crowned Spires", x: -24, z: -215 },
    },
    gladeCenter: { x: -10, z: -15, r: 128 },
    bayCenter: { x: 228, z: 86, r: 148 },
    seaStack: { x: 326, z: 108, r: 22 },
    pools: [
      { x: -18, z: -22, r: 21 },
      { x: 26, z: 4, r: 16 },
      { x: -42, z: 16, r: 14 },
    ],
  };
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
  let poiCache = null;
  W.clearCaches = () => {
    poiCache = null;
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
    const warpX =
      (fbm2D(x * 0.0042 + 4.1, z * 0.0042 - 2.7, 2, 131) - 0.5) * 38.0;
    const warpZ =
      (fbm2D(x * 0.0042 - 8.3, z * 0.0042 + 6.9, 2, 149) - 0.5) * 38.0;
    const wx = x + warpX,
      wz = z + warpZ;

    const cont = fbm2D(x * 0.0024, z * 0.0024, 3, 17);
    const temp = clamp(
      0.52 + fbm2D(x * 0.0031 + 19.2, z * 0.0031 - 11.4, 3, 53) * 0.34,
      0,
      1,
    );
    const moisture = fbm2D(x * 0.0035 - 7.8, z * 0.0035 + 23.1, 3, 89);
    const region = fbm2D(x * 0.0009 + 31.4, z * 0.0009 - 17.8, 3, 419);

    const dGlade = Math.hypot(
      wx - ISLAND.gladeCenter.x,
      (wz - ISLAND.gladeCenter.z) * 1.05,
    );
    const wGladeRaw = 1.0 - smoothstep(72, 148, dGlade);

    const dBay = Math.hypot(
      (wx - ISLAND.bayCenter.x) * 0.92,
      (wz - ISLAND.bayCenter.z) * 1.05,
    );
    const wBayRaw =
      (1.0 - smoothstep(95, 195, dBay)) * smoothstep(55, 140, wx);

    const dCaldera = Math.hypot((wx + 12) * 0.88, (wz + 28) * 1.05);
    const northMask = smoothstep(-25, -115, wz);
    const wSpiresRaw =
      northMask *
      smoothstep(105, 178, dCaldera) *
      (1.0 - smoothstep(325, 420, dCaldera));

    const dTerr = Math.hypot((wx + 55) * 0.85, (wz - 175) * 0.95);
    const wTerracesRaw =
      (1.0 - smoothstep(125, 255, dTerr)) *
      smoothstep(15, 105, wz) *
      (1.0 - wBayRaw * 0.85);

    const baseGlade = 0.04 * (1.0 - smoothstep(0, 140, wz));
    const baseTerr = 0.04 * smoothstep(-40, 120, wz);
    let wTerraces = wTerracesRaw + baseTerr;
    let wGlade = wGladeRaw + baseGlade;
    let wBay = wBayRaw;
    let wSpires = wSpiresRaw;
    const wSum = wTerraces + wGlade + wBay + wSpires || 1;
    wTerraces /= wSum;
    wGlade /= wSum;
    wBay /= wSum;
    wSpires /= wSum;

    const islandDist =
      Math.hypot(wx * 0.96, wz * 1.02) +
      (fbm2D(wx * 0.0055, wz * 0.0055, 3, 419) - 0.5) * 65.0;
    const islandMask = 1.0 - smoothstep(295, 425, islandDist);

    let poolMask = 0;
    for (const p of ISLAND.pools) {
      const pm =
        1.0 -
        smoothstep(p.r * 0.52, p.r * 1.15, Math.hypot(x - p.x, z - p.z));
      if (pm > poolMask) poolMask = pm;
    }

    return {
      cont,
      temp,
      moisture,
      region,
      wTerraces,
      wGlade,
      wBay,
      wSpires,
      islandMask,
      poolMask,
    };
  }

  function getRegionInfo(x, z) {
    const c = getClimate(x, z);
    const weights = [
      { id: "terraces", name: "Wind-Step Terraces", w: c.wTerraces },
      { id: "glade", name: "Sun-Spring Glade", w: c.wGlade },
      { id: "bay", name: "Mirror-Tide Bay", w: c.wBay },
      { id: "spires", name: "Cloud-Crowned Spires", w: c.wSpires },
    ];
    weights.sort((a, b) => b.w - a.w);
    return { ...weights[0], ...c };
  }

  function getBiomeName(x, z, h) {
    const c = getClimate(x, z);
    if (h < WATER_LEVEL + 0.45) {
      if (c.poolMask > 0.25) return "Sun-Spring Pools";
      if (c.wBay > 0.35) return "Mirror-Tide Flats";
      return "Azure Sea";
    }
    const reg = getRegionInfo(x, z);
    if (reg.id === "spires" && h > 55.0) return "Caldera Overlook";
    return reg.name;
  }

  function getRawHeight(x, z) {
    const warpX =
      (fbm2D(x * 0.0038 + 4.1, z * 0.0038 - 2.7, 2, 131) - 0.5) * 34.0;
    const warpZ =
      (fbm2D(x * 0.0038 - 8.3, z * 0.0038 + 6.9, 2, 149) - 0.5) * 34.0;
    const wx = x + warpX,
      wz = z + warpZ;

    const c = getClimate(x, z);
    const { wTerraces, wGlade, wBay, wSpires, islandMask } = c;

    // 1. Wind-Step Terraces: sunlit amphitheater foothills with stepped dry-stone treads
    let hTerraces = 0;
    if (wTerraces > 0.001) {
      const radialRise = smoothstep(
        55,
        215,
        Math.hypot((wx + 45) * 0.85, wz - 35),
      );
      const rawSlopeH =
        4.2 +
        radialRise * 19.5 +
        fbm2D(wx * 0.006, wz * 0.006, 3, 101) * 7.8;
      const stepH = 2.6;
      const tVal = rawSlopeH / stepH;
      const ti = Math.floor(tVal);
      const tf = tVal - ti;
      const terraced = (ti + smoothstep(0.0, 0.26, tf)) * stepH;
      hTerraces = lerp(
        rawSlopeH,
        terraced,
        0.82 * smoothstep(4.0, 9.5, rawSlopeH),
      );
    }

    // 2. Sun-Spring Glade: sheltered warm valley cradling mineral springs
    let hGlade = 0;
    if (wGlade > 0.001) {
      hGlade = 3.6 + fbm2D(wx * 0.007, wz * 0.007, 3, 101) * 7.4;
    }

    // 3. Mirror-Tide Bay: basalt headland dropping onto shallow sky-mirror tidal flats
    let hBay = 0;
    if (wBay > 0.001) {
      const dBay = Math.hypot(
        (wx - ISLAND.bayCenter.x) * 0.92,
        (wz - ISLAND.bayCenter.z) * 1.05,
      );
      const cliffDrop = smoothstep(96, 134, dBay);
      const headlandH =
        8.5 + fbm2D(wx * 0.011, wz * 0.011, 3, 179) * 9.5;
      hBay = lerp(-0.34, headlandH, cliffDrop);
    }

    // 4. Cloud-Crowned Spires: northern volcanic caldera rim + pale serrated spires
    let hSpires = 0;
    if (wSpires > 0.001) {
      const dCaldera = Math.hypot((wx + 12) * 0.88, (wz + 28) * 1.05);
      const rimBand = Math.exp(-Math.pow((dCaldera - 225) / 68, 2.0));
      const plateau =
        11.0 +
        rimBand * 37.0 +
        fbm2D(wx * 0.005, wz * 0.005, 3, 101) * 8.0;
      const massifMask = fbm2D(
        wx * 0.0038 + 13.7,
        wz * 0.0038 - 9.2,
        3,
        211,
      );
      const massifZone =
        smoothstep(0.54, 0.78, massifMask) * smoothstep(0.45, 0.85, rimBand);
      const ridge =
        1.0 -
        Math.abs(fbm2D(wx * 0.0085, wz * 0.0085, 3, 227) * 2.0 - 1.0);
      const flute =
        1.0 - Math.abs(vnoise2D(wx * 0.052, wz * 0.052, 251) * 2.0 - 1.0);
      const spire =
        Math.pow(ridge, 1.32) * (0.76 + 0.24 * Math.pow(flute, 1.8));
      hSpires = plateau + massifZone * spire * 76.0;
    }

    const detail =
      (vnoise2D(x * 0.065, z * 0.065, 307) - 0.5) * (0.3 + wSpires * 0.75);

    let h =
      hTerraces * wTerraces +
      hGlade * wGlade +
      hBay * wBay +
      hSpires * wSpires +
      detail;

    // Island ocean seabed falloff
    h = lerp(-9.5, h, islandMask);

    // Mirror-Tide Bay shallow crystal tidal flat, sand spit & basalt sea-stack
    const dFlat = Math.hypot((x - 238) * 0.88, (z - 86) * 1.05);
    const flatMask =
      (1.0 - smoothstep(68, 118, dFlat)) * smoothstep(160, 198, x);
    if (flatMask > 0.001) {
      const ripple = (vnoise2D(x * 0.06, z * 0.06, 331) - 0.5) * 0.14;
      h = lerp(h, -0.34 + ripple, flatMask);
    }

    const dSpit = Math.hypot(x - 232, z - 86);
    if (dSpit < 19.0) {
      h = lerp(h, 0.95, 1.0 - smoothstep(7.5, 19.0, dSpit));
    }

    const dStack = Math.hypot(x - ISLAND.seaStack.x, z - ISLAND.seaStack.z);
    if (dStack < ISLAND.seaStack.r + 2.0) {
      const stackMask = 1.0 - smoothstep(10.0, ISLAND.seaStack.r, dStack);
      h = Math.max(h, lerp(-9.5, 5.4, stackMask));
    }

    // Geothermal turquoise mineral pools with gentle travertine rims
    for (const p of ISLAND.pools) {
      const dp = Math.hypot(x - p.x, z - p.z);
      if (dp < p.r * 1.35) {
        const rim =
          Math.exp(-Math.pow((dp - p.r * 0.96) / (p.r * 0.22), 2.0)) * 0.85;
        const basin = 1.0 - smoothstep(p.r * 0.52, p.r * 0.95, dp);
        h = lerp(h + rim, -1.42, basin);
      }
    }

    // Cloud-Crowned Waystone scenic alpine overlook shelf
    const dOv = Math.hypot(x + 24, z + 212);
    if (dOv < 24.0) {
      h = lerp(h, 44.0, 1.0 - smoothstep(9.0, 24.0, dOv));
    }

    return h;
  }

  // ─── Curated Sanctuary POIs & Caching ───────────────────────────────────────
  const WAYSTONE_LORE = {
    act1_terraces: {
      title: "Wind-Step Waystone",
      text: '"When the valley wind wakes, the terraced stones remember how to sing."',
    },
    act2_glade: {
      title: "Sun-Spring Waystone",
      text: '"Maren kept her pigments beside the warm springs, where light lingers longest."',
    },
    act3_bay: {
      title: "Mirror-Tide Waystone",
      text: '"At slack tide the bay forgets where the sea ends and the sky begins."',
    },
    act4_spires: {
      title: "Cloud-Crowned Waystone",
      text: '"Three hundred and twelve summers have turned the old watchtower into a garden."',
    },
  };

  function getPOICache() {
    if (poiCache) return poiCache;

    const villages = [
      {
        id: "terrace_hamlet",
        cx: 1,
        cz: 1,
        x: -86,
        z: 146,
        y: getRawHeight(-86, 146),
        radius: 24,
      },
      {
        id: "maren_workshop",
        cx: 2,
        cz: 2,
        x: 34,
        z: -44,
        y: getRawHeight(34, -44),
        radius: 16,
      },
    ];

    const waystones = [
      {
        id: "act1_terraces",
        cx: 1,
        cz: 0,
        x: -45,
        z: 176,
        y: getRawHeight(-45, 176),
        rot: 0.4,
      },
      {
        id: "act2_glade",
        cx: 2,
        cz: 0,
        x: 5,
        z: -18,
        y: getRawHeight(5, -18),
        rot: 1.2,
      },
      {
        id: "act3_bay",
        cx: 3,
        cz: 0,
        x: 232,
        z: 86,
        y: getRawHeight(232, 86),
        rot: 2.35,
      },
      {
        id: "act4_spires",
        cx: 4,
        cz: 0,
        x: -24,
        z: -212,
        y: getRawHeight(-24, -212),
        rot: 0.0,
      },
    ];

    const lighthouses = [
      {
        id: "mirror_lighthouse",
        cx: 1,
        cz: 0,
        x: ISLAND.seaStack.x,
        z: ISLAND.seaStack.z,
        y: getRawHeight(ISLAND.seaStack.x, ISLAND.seaStack.z),
        rot: -0.95,
      },
    ];

    // Place harbor dock cleanly along the inner Mirror-Tide shoreline facing east
    let dock = null;
    for (let t = 0; t <= 1; t += 0.015) {
      const dx = lerp(155, 225, t);
      const dz = lerp(74, 84, t);
      const h = getRawHeight(dx, dz);
      if (h >= 0.16 && h <= 0.65) {
        dock = {
          cx: 1,
          cz: 0,
          x: dx,
          z: dz,
          rot: 0.14,
          seaAng: 0.14 + Math.PI * 0.5,
        };
        // Ensure dock extends toward +Z in mesh local space rotated toward east (+X)
        dock.seaAng = Math.atan2(86 - dz, 232 - dx);
        dock.rot = dock.seaAng - Math.PI * 0.5;
        break;
      }
    }
    if (!dock) {
      dock = {
        cx: 1,
        cz: 0,
        x: 184,
        z: 78,
        rot: -Math.PI * 0.5,
        seaAng: 0.0,
      };
    }

    poiCache = {
      villages,
      waystones,
      lighthouses,
      docks: [dock],
    };
    return poiCache;
  }

  function findNearestFromList(x, z, list, filter) {
    let best = null,
      bestD2 = 1e12;
    for (const item of list) {
      if (filter && !filter(item)) continue;
      const d2 = (x - item.x) ** 2 + (z - item.z) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = item;
      }
    }
    return best ? { ...best, dist: Math.sqrt(bestD2) } : null;
  }

  const getIslandVillages = () => getPOICache().villages;
  const getIslandWaystones = () => getPOICache().waystones;
  const getIslandLighthouses = () => getPOICache().lighthouses;
  const getIslandDocks = () => getPOICache().docks;

  const getNearestVillage = (x, z) =>
    findNearestFromList(x, z, getIslandVillages());
  const getNearestWaystone = (x, z, onlyUndiscovered = false) =>
    findNearestFromList(
      x,
      z,
      getIslandWaystones(),
      (w) => !onlyUndiscovered || !discoveredWaystones.has(w.id),
    );
  const getNearestLighthouse = (x, z) =>
    findNearestFromList(x, z, getIslandLighthouses());

  function getWaystoneLore(w) {
    return (
      WAYSTONE_LORE[w.id] || {
        title: "Ancient Waystone",
        text: '"Warm limestone hums quietly beneath the sunlit moss."',
      }
    );
  }

  function getTerrainHeight(x, z) {
    let h = getRawHeight(x, z);
    const v = getNearestVillage(x, z);
    if (v && v.dist < v.radius + 14) {
      const blend = 1.0 - smoothstep(v.radius * 0.58, v.radius + 14, v.dist);
      h = lerp(h, v.y, blend);
    }
    const w = getNearestWaystone(x, z);
    if (w && w.dist < 6.5) {
      const wb = 1.0 - smoothstep(2.5, 6.5, w.dist);
      h = lerp(h, w.y, wb);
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
        0.3 + h * 0.18,
        0.34 + h * 0.2,
        0.18 + h * 0.11,
        0.88 - h * 0.14,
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
      const warpU = (tileNoise(u, v, 8, 53) - 0.5) * 0.018;
      const warpV = (tileNoise(u, v, 6, 55) - 0.5) * 0.014;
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
          0.34 + grain * 0.1,
          0.24 + grain * 0.08,
          0.14 + grain * 0.05,
          0.82,
          0.26 + grain * 0.18,
        ];
      }
      const patch = 0.74 + weather * 0.18;
      return [
        patch * 1.05,
        patch * 0.99,
        patch * 0.87,
        0.74 + weather * 0.14,
        0.64 + weather * 0.2,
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
      for (let i = 0; i < 76; i++) {
        const a = i * 2.39996,
          radNorm = Math.sqrt(i / 76),
          r = radNorm * s * 0.42;
        const x = s * 0.5 + Math.cos(a) * r,
          y = s * 0.5 + Math.sin(a) * r;
        const shade = 0.76 + radNorm * 0.44;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(a);
        ctx.fillStyle = `rgb(${Math.round((86 + (i % 34)) * shade)},${Math.round((136 + (i % 38)) * shade)},${Math.round((64 + (i % 24)) * shade)})`;
        ctx.beginPath();
        ctx.ellipse(0, 0, 21 * sc, 12 * sc, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    });

    textures.fern = genCanvasTex(gl, 256, (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      ctx.strokeStyle = "#3e6e2e";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(s * 0.5, s * 0.96);
      ctx.lineTo(s * 0.5, s * 0.08);
      ctx.stroke();
      for (let i = 0; i < 18; i++) {
        const t = i / 18,
          y = s * (0.91 - t * 0.8),
          w = Math.sin(t * Math.PI) * s * 0.42 + 6;
        const shade = 0.72 + t * 0.42;
        ctx.fillStyle = `rgb(${Math.round((58 + (i % 18)) * shade)},${Math.round((118 + (i % 28)) * shade)},${Math.round((46 + (i % 16)) * shade)})`;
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
      for (let i = 0; i < 32; i++) {
        const x = s * (0.08 + (i / 32) * 0.84),
          lean = (i % 2 ? 1 : -1) * (14 + (i % 5) * 9),
          h = s * (0.58 + (i % 4) * 0.1);
        const grad = ctx.createLinearGradient(x, s, x + lean, s - h);
        grad.addColorStop(
          0,
          `rgb(${92 + (i % 14)},${98 + (i % 16)},${50 + (i % 10)})`,
        );
        grad.addColorStop(
          0.35,
          `rgb(${108 + (i % 20)},${124 + (i % 20)},${54 + (i % 12)})`,
        );
        grad.addColorStop(
          1,
          `rgb(${156 + (i % 28)},${168 + (i % 26)},${74 + (i % 18)})`,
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
      for (let i = 0; i < 16; i++) {
        const x = s * (0.12 + (i / 16) * 0.76),
          lean = (i % 2 ? 1 : -1) * (10 + (i % 4) * 8),
          h = s * (0.58 + (i % 3) * 0.12);
        ctx.strokeStyle = `rgb(${70 + (i % 16)},${118 + (i % 22)},${52 + (i % 12)})`;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(x, s);
        ctx.quadraticCurveTo(x + lean * 0.45, s - h * 0.5, x + lean, s - h);
        ctx.stroke();
        const bx = x + lean,
          by = s - h;
        const palette = [
          ["#fdfcf7", "#f2b830"], // White wildflower (dominant)
          ["#fdfcf7", "#eab308"], // Crisp meadow daisy
          ["#ffe268", "#c88612"], // Sunlit buttercup
          ["#9fd3ff", "#3b76cc"], // Sky alpine bellflower
        ];
        const [petal, center] = palette[i % palette.length];
        ctx.fillStyle = petal;
        for (let p = 0; p < 5; p++) {
          const a = (p / 5) * Math.PI * 2 + i * 0.4;
          ctx.beginPath();
          ctx.ellipse(
            bx + Math.cos(a) * 6.4,
            by + Math.sin(a) * 6.4,
            5.4,
            3.5,
            a,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
        ctx.fillStyle = center;
        ctx.beginPath();
        ctx.arc(bx, by, 3.4, 0, Math.PI * 2);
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
      ctx.fillStyle = "#c8cec8";
      ctx.fillRect(s * 0.455, s * 0.36, s * 0.09, s * 0.64);
      const blobs = [
        [0.5, 0.28, 0.25, "#74aa62"],
        [0.32, 0.36, 0.19, "#609652"],
        [0.68, 0.36, 0.19, "#88bd6c"],
        [0.42, 0.18, 0.18, "#9ec96e"],
        [0.58, 0.2, 0.17, "#7eb464"],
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

    // Cathedral Silver-Birch Deciduous Trunk & Elevated Luminous Canopy Clusters
    b = makeBuilder(gl);
    b.tube(8, 7, 0.25, 0.085, 7.8, 0.16, 0.12, -0.35, 0.24, 1.32);
    b.tube(6, 3, 0.1, 0.035, 3.1, 1.4, 0.45, 5.4, 0.44, 1.12);
    b.tube(6, 3, 0.095, 0.035, 2.9, -1.2, -0.78, 5.7, 0.46, 1.12);
    b.tube(6, 3, 0.085, 0.03, 2.7, -0.62, 1.25, 5.9, 0.5, 1.1);
    b.tube(6, 3, 0.085, 0.03, 2.6, 0.72, -1.15, 6.2, 0.5, 1.1);
    meshes.decidTrunk = b.build();

    b = makeBuilder(gl);
    for (let i = 0; i < 16; i++) {
      const a = i * 2.39996,
        r = 0.6 + (i % 4) * 0.72,
        y = 6.3 + (i % 3) * 1.28;
      b.curvedCard(
        Math.cos(a) * r,
        y,
        Math.sin(a) * r,
        3.25,
        2.9,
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
        1.05,
        1.08,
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
    meshes.decidImpostor = buildImpostor(6.8, 11.4);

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
    const chunkMidX = ox + CHUNK_SIZE * 0.5;
    const chunkMidZ = oz + CHUNK_SIZE * 0.5;

    // Villages (Curated Sanctuary Settlements)
    for (const v of getIslandVillages()) {
      if (
        Math.abs(v.x - chunkMidX) > CHUNK_SIZE + v.radius + 8 ||
        Math.abs(v.z - chunkMidZ) > CHUNK_SIZE + v.radius + 8
      )
        continue;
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
      const count = v.radius < 20 ? 3 : 6;
      for (let i = 0; i < count; i++) {
        const a =
          (i / count) * Math.PI * 2 +
          (hash2D(v.cx, v.cz, 601 + i) - 0.5) * 0.45;
        const rad = 9.5 + hash2D(v.cx, v.cz, 619 + i) * (v.radius - 10.5);
        const hx = v.x + Math.cos(a) * rad,
          hz = v.z + Math.sin(a) * rad;
        if (inChunk(hx, hz)) {
          const hy = getTerrainHeight(hx, hz),
            hn = getTerrainNormal(hx, hz);
          if (hy > WATER_LEVEL + 0.8 && hn[1] >= 0.82) {
            const sc = 0.88 + hash2D(v.cx, v.cz, 641 + i) * 0.28;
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
        const lx = v.x + Math.cos(a + 0.32) * 7.4,
          lz = v.z + Math.sin(a + 0.32) * 7.4;
        if (inChunk(lx, lz)) {
          pushInst("lamps", lx, getTerrainHeight(lx, lz), lz, 1.0, a, 0, 0.5);
          colliders.push({ x: lx, z: lz, r: 0.35 });
        }
      }
    }

    // 4 Canonical Sanctuary Waystones, Sea-Stack Lighthouse, Harbor Dock & Sailboat
    for (const w of getIslandWaystones()) {
      if (!inChunk(w.x, w.z)) continue;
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
    }
    for (const lh of getIslandLighthouses()) {
      if (!inChunk(lh.x, lh.z)) continue;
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
    }
    for (const dk of getIslandDocks()) {
      if (inChunk(dk.x, dk.z)) {
        pushInst("docks", dk.x, WATER_LEVEL, dk.z, 1.0, dk.rot, 0, 0.5);
      }
      const bx =
        dk.x + Math.cos(dk.seaAng) * 14.2 + Math.cos(dk.seaAng + 1.57) * 3.4;
      const bz =
        dk.z + Math.sin(dk.seaAng) * 14.2 + Math.sin(dk.seaAng + 1.57) * 3.4;
      if (inChunk(bx, bz)) {
        pushInst("boats", bx, WATER_LEVEL, bz, 1.05, dk.rot + 0.45, 0, 0.7);
      }
    }

    const midClim = getClimate(chunkMidX, chunkMidZ);
    if (midClim.islandMask < 0.03) return;

    // Organic Flora: Cathedral Silver-White Glade Groves, Open Terraces & Alpine Pines
    for (let i = 0; i < 30; i++) {
      const rx = hash2D(cx * 31 + i, cz * 17, 811),
        rz = hash2D(cx * 19, cz * 29 + i, 823);
      const x = ox + rx * CHUNK_SIZE,
        z = oz + rz * CHUNK_SIZE;
      const c = getClimate(x, z);
      if (c.islandMask < 0.08 || c.poolMask > 0.45) continue;
      const h = getTerrainHeight(x, z),
        n = getTerrainNormal(x, z);
      if (h < WATER_LEVEL + 0.85 || n[1] < 0.76) continue;
      if (c.wSpires > 0.35 && h > 46.0) continue;
      const v = getNearestVillage(x, z);
      if (v && v.dist < v.radius + 3.5) continue;
      const w = getNearestWaystone(x, z);
      if (w && w.dist < 6.0) continue;
      const lh = getNearestLighthouse(x, z);
      if (lh && lh.dist < 8.0) continue;

      const rawForest = fbm2D(x * 0.018, z * 0.018, 2, 809);
      const isGlade = c.wGlade > 0.35;
      const isTerrace = c.wTerraces > 0.35;
      const isBay = c.wBay > 0.35;

      let dens;
      if (isGlade) {
        dens = 0.62 + smoothstep(0.28, 0.68, rawForest) * 0.32;
      } else if (isTerrace) {
        // Keep central terrace amphitheater vistas open; cluster light groves near flanks/hamlet
        const sightDist = Math.hypot(x + 54, z - 190);
        const sightClear = smoothstep(32, 78, sightDist);
        dens = smoothstep(0.56, 0.76, rawForest) * 0.42 * sightClear;
      } else if (isBay) {
        dens = h > 3.5 ? smoothstep(0.52, 0.74, rawForest) * 0.38 : 0.0;
      } else {
        dens =
          smoothstep(0.54, 0.76, rawForest) *
          0.45 *
          (1.0 - smoothstep(34, 46, h));
      }
      if (hash2D(cx * 7 + i, cz * 13 + i, 839) > dens) continue;

      const seed = hash2D(cx + i * 3, cz + i * 5, 877);
      const rot = hash2D(cx - i, cz + i, 863) * Math.PI * 2;
      const isConifer = isGlade
        ? seed > 0.84
        : isBay || c.wSpires > 0.35
          ? seed > 0.18
          : seed > 0.56;

      if (isGlade && !isConifer) {
        const sc = 1.05 + hash2D(cx + i, cz - i, 853) * 0.6;
        const tint = 0.55 + seed * 0.4; // sage to sunlit gold
        pushInst("decids", x, h, z, sc, rot, tint, seed, 1.0);
        colliders.push({ x, z, r: 0.46 * sc });
      } else {
        const sc = 0.72 + hash2D(cx + i, cz - i, 853) * 0.68;
        const tint = isConifer ? 0.35 + seed * 0.25 : 0.45 + seed * 0.42;
        pushInst(
          isConifer ? "conifers" : "decids",
          x,
          h,
          z,
          sc,
          rot,
          tint,
          seed,
          0.0,
        );
        colliders.push({ x, z, r: 0.44 * sc });
      }

      // Micro-cluster lush ferns around glade & woodland tree bases
      if ((isGlade || h < 14.0) && hash2D(cx + i, cz + i, 881) < (isGlade ? 0.72 : 0.48)) {
        const fa = hash2D(cx * 5 + i, cz, 883) * Math.PI * 2;
        const fr = 1.1 + hash2D(cx, cz * 5 + i, 887) * 1.4;
        const fx = x + Math.cos(fa) * fr,
          fz = z + Math.sin(fa) * fr;
        if (inChunk(fx, fz)) {
          const fc = getClimate(fx, fz);
          if (fc.poolMask <= 0.45) {
            pushInst(
              "ferns",
              fx,
              getTerrainHeight(fx, fz),
              fz,
              0.78 + seed * 0.48,
              fa,
              0.46,
              seed,
            );
          }
        }
      }
    }

    // Clustered Rock Outcrops (Basalt on Bay Cliffs, Pale Limestone on Spires & Terraces)
    for (let i = 0; i < 10; i++) {
      const x = ox + hash2D(cx * 11 + i, cz, 907) * CHUNK_SIZE,
        z = oz + hash2D(cx, cz * 13 + i, 919) * CHUNK_SIZE;
      const c = getClimate(x, z);
      if (c.islandMask < 0.08 || c.poolMask > 0.45) continue;
      const h = getTerrainHeight(x, z),
        n = getTerrainNormal(x, z);
      if (h < WATER_LEVEL + 0.12) continue;
      const v = getNearestVillage(x, z);
      if (v && v.dist < v.radius) continue;
      const isCoastal = h < WATER_LEVEL + 1.8;
      const isSteep = n[1] < 0.88;
      const rockChance = c.wBay > 0.4 || c.wSpires > 0.4 ? 0.52 : 0.28;
      if (!isCoastal && !isSteep && hash2D(cx * 3 + i, cz * 7, 923) > rockChance)
        continue;
      const sc = 0.68 + hash2D(cx + i, cz + i, 929) * 1.08;
      const rockTint = c.wBay > 0.45 ? 0.15 : c.wSpires > 0.4 ? 0.82 : 0.62;
      pushInst(
        "boulders",
        x,
        h - 0.18,
        z,
        sc,
        hash2D(cx - i, cz, 937) * 6.28,
        rockTint,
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
          rockTint,
          hash2D(cx + k, cz - i, 951),
        );
      }
    }

    // Shoreline Driftwood (outside mirror-tide sand flats)
    for (let i = 0; i < 6; i++) {
      const x = ox + hash2D(cx * 17 + i, cz + 3, 955) * CHUNK_SIZE,
        z = oz + hash2D(cx + 5, cz * 19 + i, 957) * CHUNK_SIZE;
      const c = getClimate(x, z);
      if (c.islandMask < 0.08 || c.wBay > 0.45 || c.poolMask > 0.35) continue;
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
        0.75 + hash2D(cx + i, cz, 959) * 0.55,
        hash2D(cx, cz + i, 961) * Math.PI * 2,
        -0.5,
        hash2D(cx - i, cz + i, 963),
      );
    }

    // Ground Cover: Waist-High Golden Terrace Grass, White Wildflowers, Glade Ferns & Alpine Plateaus
    const coverCount = midClim.wTerraces > 0.35 ? 110 : 80;
    for (let i = 0; i < coverCount; i++) {
      const x = ox + hash2D(cx * 23 + i, cz, 953) * CHUNK_SIZE,
        z = oz + hash2D(cx, cz * 29 + i, 967) * CHUNK_SIZE;
      const c = getClimate(x, z);
      if (c.islandMask < 0.08 || c.poolMask > 0.45) continue;
      const h = getTerrainHeight(x, z),
        n = getTerrainNormal(x, z);
      if (h < WATER_LEVEL + 0.55 || h > 56.0 || n[1] < 0.86) continue;
      const v = getNearestVillage(x, z);
      if (v && v.dist < v.radius * 0.85) continue;
      const w = getNearestWaystone(x, z);
      if (w && w.dist < 3.6) continue;

      const isTerrace = c.wTerraces > 0.35;
      const isGlade = c.wGlade > 0.35;
      const isSpires = c.wSpires > 0.35;
      const seed = hash2D(cx + i, cz - i, 991);

      let kind = "grasses";
      let sc = 0.75 + hash2D(cx + i, cz, 977) * 0.72;
      let tint = 0.48;

      if (isTerrace) {
        if (i % 5 === 0) {
          kind = "wildflowers";
          sc = 0.85 + hash2D(cx + i, cz, 977) * 0.55;
        } else {
          kind = "grasses";
          sc = 1.15 + hash2D(cx + i, cz, 977) * 0.6;
          tint = 0.85 + seed * 0.13;
        }
      } else if (isGlade) {
        if (i < 22 || c.poolMask > 0.15) {
          kind = i % 3 === 0 ? "wildflowers" : "ferns";
          sc = 0.85 + hash2D(cx + i, cz, 977) * 0.5;
        } else {
          kind = "grasses";
          tint = 0.42 + seed * 0.18;
        }
      } else if (isSpires) {
        kind = i % 2 === 0 ? "wildflowers" : "grasses";
        sc = 0.7 + hash2D(cx + i, cz, 977) * 0.55;
        tint = 0.6 + seed * 0.2;
      } else {
        if (i < 10) kind = "ferns";
        else if (i < 24) kind = "wildflowers";
      }

      pushInst(
        kind,
        x,
        h,
        z,
        sc,
        hash2D(cx, cz + i, 983) * 6.28,
        tint,
        seed,
      );
    }

    // Lone Ivy-Draped Terracotta Cottages on Scenic Terrace & Alpine Overlooks
    if (hash2D(cx, cz, 733) < 0.16) {
      const bx = ox + (0.2 + hash2D(cx * 3, cz * 7, 739) * 0.6) * CHUNK_SIZE;
      const bz = oz + (0.2 + hash2D(cx * 7, cz * 3, 743) * 0.6) * CHUNK_SIZE;
      const bc = getClimate(bx, bz);
      if (bc.islandMask >= 0.25 && bc.poolMask <= 0.2) {
        const bh = getTerrainHeight(bx, bz);
        const bn = getTerrainNormal(bx, bz);
        const bv = getNearestVillage(bx, bz);
        const bw = getNearestWaystone(bx, bz);
        const blh = getNearestLighthouse(bx, bz);
        if (
          (bc.wTerraces > 0.45 || bc.wSpires > 0.45) &&
          bh >= WATER_LEVEL + 2.0 &&
          bh <= 48.0 &&
          bn[1] >= 0.9 &&
          (!bv || bv.dist > bv.radius + 14.0) &&
          (!bw || bw.dist > 8.5) &&
          (!blh || blh.dist > 10.0)
        ) {
          const bsc = 0.72 + hash2D(cx, cz, 751) * 0.22;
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
  }

  Object.assign(W, {
    clamp,
    lerp,
    smoothstep,
    WATER_LEVEL,
    CHUNK_SIZE,
    ISLAND,
    PROP_TYPES,
    discoveredWaystones,
    hash2D,
    vnoise2D,
    fbm2D,
    getClimate,
    getRegionInfo,
    getBiomeName,
    getRawHeight,
    getIslandVillages,
    getIslandWaystones,
    getIslandLighthouses,
    getIslandDocks,
    getNearestVillage,
    getNearestWaystone,
    getNearestLighthouse,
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
