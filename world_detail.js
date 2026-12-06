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
  const PATH_MASK_SIZE = 1024;
  const PATH_MASK_BOUNDS = { minX: -700, minZ: -700, invSize: 1 / 1400 };
  const ISLAND = {
    radius: 640,
    spawn: { x: -215, z: 415 },
    regions: {
      terraces: { id: "terraces", name: "Wind-Step Terraces", x: -165, z: 290 },
      glade: { id: "glade", name: "Sun-Spring Glade", x: -15, z: -22 },
      bay: { id: "bay", name: "Mirror-Tide Bay", x: 342, z: 128 },
      spires: { id: "spires", name: "Cloud-Crowned Spires", x: -36, z: -365 },
    },
    gladeCenter: { x: -15, z: -22, r: 192 },
    bayCenter: { x: 342, z: 128, r: 222 },
    seaStack: { x: 518, z: 152, r: 28 },
    seaStacks: [
      { x: 518, z: 152, r: 28, h: 12.2, trees: 0 },
      { x: 392, z: 84, r: 15, h: 25.0, trees: 3 },
      { x: 460, z: 74, r: 17, h: 21.0, trees: 3 },
      { x: 446, z: 226, r: 23, h: 20.5, trees: 7 },
      { x: 326, z: 54, r: 13, h: 19.0, trees: 2 },
      { x: 356, z: 258, r: 18, h: 24.0, trees: 4 },
      { x: 540, z: 68, r: 14, h: 14.0, trees: 2 },
      { x: 556, z: 244, r: 15, h: 13.0, trees: 2 },
      { x: 462, z: -22, r: 16, h: 16.0, trees: 3 },
    ],
    pools: [
      { x: -28, z: -34, r: 28 },
      { x: 42, z: 8, r: 22 },
      { x: -66, z: 26, r: 20 },
    ],
  };
  // Walkable high-mountain ascent spine for Act 4 (climbs 8m -> 138m amid 190-245m peaks)
  const SPIRES_SPINE = [
    [126, -134, 9.9, 128, -195, 28.0],
    [128, -195, 28.0, 132, -268, 58.0],
    [132, -268, 58.0, 204, -294, 82.0],
    [132, -268, 58.0, 46, -306, 78.0],
    [46, -306, 78.0, -88, -304, 96.0],
    [-88, -304, 96.0, -154, -366, 116.0],
    [-154, -366, 116.0, -74, -396, 128.0],
    [-74, -396, 128.0, 12, -412, 138.0],
  ];
  const PROP_TYPES = [
    "conifers",
    "decids",
    "snags",
    "boulders",
    "driftwood",
    "ferns",
    "grasses",
    "wildflowers",
    "shrubs",
    "fallenLogs",
    "reeds",
    "stoneWalls",
    "pennants",
    "cottages",
    "lamps",
    "campfires",
    "waystones",
    "lighthouses",
    "docks",
    "boats",
    "arbors",
    "glasshouses",
    "chalkWalls",
    "aqueductArches",
    "relays",
    "conduits",
    "signposts",
    "cairns",
    "windVanes",
    "sunMirrors",
    "weatherStations",
    "forage_river_stone",
    "forage_white_aster",
    "forage_malachite_shard",
    "forage_sea_glass",
    "forage_alpine_thyme",
  ];

  W.seed = 4217;
  const discoveredWaystones = new Map();
  const attunedRelays = new Set();
  const discoveredJournal = new Map();
  let poiCache = null;
  W.worldGraph = null;
  W.clearCaches = () => {
    poiCache = null;
    W.worldGraph = null;
  };

  W.FORAGE_ITEMS = {
    river_stone: {
      id: "river_stone",
      name: "Flat River Stone",
      region: "Terraces & Shores",
      tint: 0.15,
      note: "Skip across water, crack rime ice off wind-vanes, or stack a Wayfinder Cairn ([R]) on your compass & map.",
    },
    white_aster: {
      id: "white_aster",
      name: "White Aster",
      region: "Wind-Step Terraces",
      tint: 0.35,
      note: "Kindles cold Terrace Hearths. Scatter petals ([R]) into the breeze to drift toward the next landmark.",
    },
    malachite_shard: {
      id: "malachite_shard",
      name: "Malachite Shard",
      region: "Sun-Spring Glade",
      tint: 0.55,
      note: "Polishes Glade Sun-Mirrors. Crush ([R]) for an emerald Resonance Pulse revealing nearby finds & stones.",
    },
    sea_glass: {
      id: "sea_glass",
      name: "Tidal Sea Glass",
      region: "Mirror-Tide Bay",
      tint: 0.75,
      note: "Focuses Bay Channel Lanterns. Raise as a Prism ([R]) for a 45s fog-piercing glow.",
    },
    alpine_thyme: {
      id: "alpine_thyme",
      name: "Alpine Thyme",
      region: "Cloud-Crowned Spires",
      tint: 0.92,
      note: "Thaws frozen Spires Wind-Vanes. Crush ([R]) for 30s Mountain Second-Wind (+25% speed & gust footing).",
    },
  };

  W.KEEPSAKE_ITEMS = {
    blue_marble: {
      id: "blue_marble",
      name: "Sera's Blue Marble",
      region: "Chalk Wall Cairn",
      note: "Deep cobalt glass marble left on the third flat stone. Pulses softly toward its twin.",
    },
    green_marble: {
      id: "green_marble",
      name: "Sera's Green Marble",
      region: "Lighthouse Lantern Gallery",
      note: "Emerald glass twin tucked beneath the copper eaves. Waiting to be reunited with the blue marble.",
    },
  };

  W.JOURNAL_TEMPLATES = {
    spawn_0: {
      act: 1, province: 0, author: 'Observation',
      title: 'The Arbor Shelter',
      summary: 'Pale mist drapes the terraces. A worn channel winds toward clay roofs.',
      body: 'The timber door was propped with a river stone, its brass latch green with salt rain. A stone water-channel curves away from the threshold toward clustered roofs.'
    },
    village_0: {
      act: 1, province: 0, author: 'Observation',
      title: 'Terrace Hamlet',
      stamp: 'CEDAR WEAR EST. ~312 YRS',
      summary: 'Shuttered cottages; gather White Aster to kindle the three terrace hearths.',
      body: 'Every shutter is latched neatly from outside, chairs tucked beneath dusty tables. Three cold hearths anchor the valley—gather dried White Aster nearby to kindle each one.'
    },
    glasshouse_0: {
      act: 1, province: 0, author: 'Maren Vance',
      title: 'The Seed Conservatory',
      summary: "Maren scattered white aster here—and Sera left a keepsake on the chalk wall.",
      body: 'Final harvest logged before the early frost. I scattered white aster along the walls so the hills remember how to bloom. Sera left something for you on the chalk-wall cairn.'
    },
    relay_0_1: {
      act: 1, province: 0, author: 'Sera',
      title: 'The Chalk Wall',
      summary: "Sera's tally wall hums awake; her blue marble glints on the cairn stone.",
      body: 'Lark, I left my blue marble on the third flat stone beside my chalk count. Touch the singing stones if the valley gets too quiet—Mom hid songs in all of them.'
    },
    relay_0_2: {
      act: 1, province: 0, author: 'Hollis Chen',
      title: 'The Water Arch',
      summary: 'Both terrace stones sing together; the tall spire waits in the bowl.',
      body: 'Shutdown Order #14: irrigation cut, cottages shuttered. The tall Waystone remains sleeping where the stone channels converge. We launch at slack water.'
    },
    ws_0: {
      act: 1, province: 0, author: 'Awakening',
      title: 'Waystone I: Stride & Song',
      diagnostic: 'SUBSYSTEM_01: STRIDE_LIMIT [RELEASED] // SCORE_SYNTH [ONLINE]',
      summary: 'Chimes wake and your stride lightens (Sprint unlocked). Mist parts down the birch trail.',
      body: 'A warm hum settles behind my ribs as silent wind-chimes stir across the valley. Beyond the northern rim, white mist parts over silver-white birches—revealing a worn dirt path winding down toward a lone timber workshop.'
    },
    maren_workshop: {
      act: 2, province: 1, author: 'Maren Vance',
      title: "Maren's Pigment Workshop",
      stamp: 'BENCH LEDGER · UNIT ARCA-07 "LARK" — WIPE ORDER REFUSED',
      summary: "Maren refused Hollis's order to wipe you—and left notes to align the two brass sun-mirrors.",
      body: 'Hollis ordered every caretaker unit wiped before the Halcyon sailed—I refused. Sera named you Lark, and I spent our last night rewriting your lenses into The Painter’s Eye so you’d wake to sunlit color instead of cold distances. Polish the two brass sun-mirrors with malachite from the warm springs to wake the Glade.'
    },
    relay_1_1: {
      act: 2, province: 1, author: 'Maren Vance',
      title: 'The Warm Springs',
      summary: "The spring stone wakes, warming Maren's Painter's Eye calibration.",
      body: 'I spent my last night rewriting how 07 gathers color—The Painter’s Eye—so if it ever wakes in the mist, it sees the gold in the grass instead of bare distances.'
    },
    relay_1_2: {
      act: 2, province: 1, author: 'Sera',
      title: 'The Leaning Pine',
      summary: 'Three pebbles in the mortar; the second glade stone answers the harbor.',
      body: 'Mom let me press three flat river pebbles into the wet lime mortar here. She hid songs inside the stones across the woods so Lark would never wake up lonely.'
    },
    act2_glade: {
      act: 2, province: 1, author: 'Awakening',
      title: "Waystone II: The Painter's Eye",
      diagnostic: 'SUBSYSTEM_02: OPTICAL_FILTER [PAINTERLY_04_OK] // WILDLIFE [ON]',
      anomaly: 'ATMOS_O2: 0.04% [MASKED_BY_PAINTERLY_04]',
      summary: "The Painter's Eye blooms into sunlit gold as sea-fog lifts off Mirror-Tide Bay.",
      body: 'For one heartbeat the woods flicker into stark blueprint lines before blooming into cream-and-gold light. White birds wheel upward as sea-fog clears from the bay.'
    },
    dock_2: {
      act: 3, province: 2, author: 'Hollis Chen',
      title: 'The Halcyon Slipway',
      stamp: 'HALCYON MANIFEST: 278 ABOARD · UNIT ARCA-07 "LARK" — STANDBY',
      summary: 'Focus both harbor lanterns with Sea Glass, then sail the day-boat across the bay.',
      body: 'Final Boarding List — The Halcyon, 278 aboard, 0 lost. Footnote: UNIT ARCA-07 ("LARK") — LEFT ON-SITE / STANDBY. Only the little day-boat remains moored beside the pilings—its canvas is still sound enough to carry you out to the sandbar and sea-stack.'
    },
    relay_2_1: {
      act: 3, province: 2, author: 'Observation',
      title: 'The Coiled Ropes',
      summary: 'Neat hemp lines wait on basalt pilings; the headland stone rings out.',
      body: 'Three spare mooring lines sit coiled for hands that never returned. The harbor ledger locks into place: I am ARCA-07, kept awake by Maren’s sight.'
    },
    relay_2_2: {
      act: 3, province: 2, author: 'Hollis Chen',
      title: "Hollis's Farewell",
      summary: 'Hollis left the stone lines whole—head out to the outer sea-stack.',
      body: 'If you’re reading this, 07, Maren won the argument. I greased the lighthouse stairs and left the stone lines intact so the whole island would still answer you.'
    },
    mirror_lighthouse: {
      act: 3, province: 2, author: 'Old Toma',
      title: 'The Cold Lantern Room',
      summary: 'Toma banked the oil lamp before the freeze; the Bay Waystone waits ashore.',
      body: 'Thirty winters I trimmed these wicks, and it hurts to leave the sea-stack dark, yet sky-glow still pools in the lens room. Wake the Waystone on the ivory sandbar.'
    },
    act3_bay: {
      act: 3, province: 2, author: 'Awakening',
      title: 'Waystone III: Harbor Bearings & Chart',
      diagnostic: 'SUBSYSTEM_03: COMPASS_MAP [ONLINE] // COASTAL_BEARINGS [ACTIVE]',
      summary: 'Compass & Island Chart unlocked! Clouds part over the high Spires.',
      body: 'A bell-clear note rolls across the mirror flats. True bearings and a coastal chart settle cleanly behind my sight as the alpine cloud-wall lifts over the Spires.'
    },
    weather_3: {
      act: 4, province: 3, author: 'Maren Vance',
      title: 'Weather Station Alpha',
      stamp: 'LICHEN GROWTH: 312 SUMMERS · WAKE TRIGGER 12.0°C',
      anomaly: 'SOIL_BIOMASS: NULL // CALIBRATION_REPLAY',
      summary: '312 years since the Halcyon sailed. Clear rime ice from both ridge wind-vanes.',
      body: 'I set the arbor wake trigger for 12°C—warm enough that the frost broke for good. Brushing lichen from the parapet gives the exact span: 312 summers have passed.'
    },
    relay_3_1: {
      act: 4, province: 3, author: 'Observation',
      title: 'The High Ridge',
      summary: 'Above the timberline, the last singing stone answers the gale.',
      body: 'Maren, Hollis, Old Toma, and Sera are three centuries gone. Up here the wind smells of snowmelt and wild thyme, and only I remember their names.'
    },
    act4_spires: {
      act: 4, province: 3, author: 'Awakening',
      title: 'Waystone IV: Skyward Wing',
      diagnostic: 'SUBSYSTEM_04: FLIGHT_CHASSIS [UNLOCKED] // ALL_WAYSTONES [SYNCED]',
      summary: 'All four Waystones sing in unison—Flight ([F]) unlocked! Two high perches pulse.',
      body: 'Four spires lock into one chord from peak to sea-stack. Weight falls away (press [F] to fly), revealing golden pulses on the Lighthouse Gallery and Terrace Rim Overlook.'
    },
    cache_lighthouse_roof: {
      act: 4, province: 3, author: 'Sera',
      title: 'The Green Marble',
      summary: "Sera's green glass marble rests under the copper eaves—twin to the blue.",
      body: 'Tucked in a waxed tin above the lens room sits a green glass marble and a child’s note: "If you can fly this high, Lark, bring it to the highest terrace ledge."'
    },
    cache_terrace_cliff: {
      act: 4, province: 3, author: 'Maren Vance',
      title: 'The Homecoming',
      summary: "Maren's final overlook—the Waystones kept the Reach warm so you'd never wake in the dark.",
      body: 'From the highest limestone ledge, the whole island unfolds below. We didn’t build the Waystones for an empty rock, Lark—we built them so you’d wake in warmth and light.'
    },
    marbles_reunited: {
      act: 4, province: 3, author: 'Sera',
      title: 'The Twin Marbles',
      diagnostic: 'KEEPSAKE_COMPLETE: BLUE_AND_GREEN [REUNITED]',
      summary: 'Blue and green glass rest side by side. Three centuries later, Lark kept the promise.',
      body: 'Side by side on the high stone cairn, Sera’s blue and green glass marbles catch the valley sun together—a small bright chime ringing out for everyone who sailed away.'
    },
    lighthouse_reveal: {
      act: 5, province: 2, author: 'Maren Vance',
      title: 'The Blueprint of Home',
      diagnostic: 'OPTICAL_FILTER: PAINTERLY_04 [SUSPENDED] // NEW_REACH_TELEMETRY [LIVE]',
      summary: "The Painter's Eye lifts—revealing the barren New Reach beneath Maren's memory of home.",
      body: "If you slotted Sera's glass into the lens, Lark, then your wings work and you're ready to see the rock we sent you to. The valley you walked was our Old Reach—its final quiet days before the Halcyon sailed into the dark. I wrote it into your lenses not to fool you, but so you'd carry a living blueprint of home. Make this dead stone breathe, light the tower, and bring us down."
    }
  };
  W.ACT1_TEMPLATES = W.JOURNAL_TEMPLATES;

  W.resolveSpatialTokens = function (templateStr, fromNode, toNode) {
    if (!toNode) return templateStr.replace(/\{bearing\}|\{elevation\}|\{terrainHint\}/g, 'ahead');
    const dy = (toNode.y || 0) - ((fromNode && fromNode.y) || 0);

    const bearing =
      toNode.landmarkHint ||
      (dy > 8
        ? 'uphill past the stone walls'
        : dy < -8
          ? 'down the worn path'
          : Math.abs(dy) > 3
            ? 'across the terrace slope'
            : 'along the narrow stone channel');

    const elevation =
      dy > 6
        ? 'higher up the slope'
        : dy < -6
          ? 'down in the lower bowl'
          : 'along the ridge';
    const terrainHint = toNode.terrainHint || 'past the stone walls';

    return templateStr
      .replace(/\{bearing\}/g, bearing)
      .replace(/\{elevation\}/g, elevation)
      .replace(/\{terrainHint\}/g, terrainHint);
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
      (fbm2D(x * 0.0028 + 4.1, z * 0.0028 - 2.7, 2, 131) - 0.5) * 52.0;
    const warpZ =
      (fbm2D(x * 0.0028 - 8.3, z * 0.0028 + 6.9, 2, 149) - 0.5) * 52.0;
    const wx = x + warpX,
      wz = z + warpZ;

    const cont = fbm2D(x * 0.0018, z * 0.0018, 3, 17);
    const temp = clamp(
      0.52 + fbm2D(x * 0.0024 + 19.2, z * 0.0024 - 11.4, 3, 53) * 0.34,
      0,
      1,
    );
    const moisture = fbm2D(x * 0.0028 - 7.8, z * 0.0028 + 23.1, 3, 89);
    const region = fbm2D(x * 0.0007 + 31.4, z * 0.0007 - 17.8, 3, 419);

    const dGlade = Math.hypot(
      wx - ISLAND.gladeCenter.x,
      (wz - ISLAND.gladeCenter.z) * 1.05,
    );
    const wGladeRaw = 1.0 - smoothstep(108, 222, dGlade);

    const dBay = Math.hypot(
      (wx - ISLAND.bayCenter.x) * 0.92,
      (wz - ISLAND.bayCenter.z) * 1.05,
    );
    const wBayRaw =
      (1.0 - smoothstep(142, 292, dBay)) * smoothstep(82, 210, wx);

    const dCaldera = Math.hypot((wx + 18) * 0.88, (wz + 42) * 1.05);
    const northMask = smoothstep(-38, -172, wz);
    const wSpiresRaw =
      northMask *
      smoothstep(158, 268, dCaldera) *
      (1.0 - smoothstep(488, 630, dCaldera));

    const dTerr = Math.hypot((wx + 82) * 0.85, (wz - 262) * 0.95);
    const wTerracesRaw =
      (1.0 - smoothstep(188, 382, dTerr)) *
      smoothstep(22, 158, wz) *
      (1.0 - wBayRaw * 0.85);

    const baseGlade = 0.04 * (1.0 - smoothstep(0, 210, wz));
    const baseTerr = 0.04 * smoothstep(-60, 180, wz);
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
      (fbm2D(wx * 0.0038, wz * 0.0038, 3, 419) - 0.5) * 95.0;
    const islandMask = 1.0 - smoothstep(455, 645, islandDist);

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
      if (c.wBay > 0.35) return "Mirror-Tide Coves";
      return "Azure Sea";
    }
    const reg = getRegionInfo(x, z);
    if (reg.id === "spires" && h > 95.0) return "High Alpine Ridge";
    return reg.name;
  }

  function getRawHeight(x, z, cachedClimate) {
    const warpX =
      (fbm2D(x * 0.0026 + 4.1, z * 0.0026 - 2.7, 2, 131) - 0.5) * 48.0;
    const warpZ =
      (fbm2D(x * 0.0026 - 8.3, z * 0.0026 + 6.9, 2, 149) - 0.5) * 48.0;
    const wx = x + warpX,
      wz = z + warpZ;

    const c = cachedClimate || getClimate(x, z);
    const { wTerraces, wGlade, wBay, wSpires, islandMask } = c;

    // 1. Wind-Step Terraces: sunlit amphitheater foothills with stepped dry-stone treads
    let hTerraces = 0;
    if (wTerraces > 0.001) {
      const radialRise = smoothstep(
        82,
        322,
        Math.hypot((wx + 68) * 0.85, wz - 52),
      );
      const rawSlopeH =
        4.2 +
        radialRise * 21.5 +
        fbm2D(wx * 0.0042, wz * 0.0042, 3, 101) * 8.2;
      const stepH = 2.7;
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
      hGlade = 3.6 + fbm2D(wx * 0.005, wz * 0.005, 3, 101) * 7.8;
    }

    // 3. Mirror-Tide Bay: PNW rugged spruce headlands framing a wide ocean-facing bay
    let hBay = 0;
    if (wBay > 0.001) {
      const dxInland = Math.min(wx - ISLAND.bayCenter.x, 0);
      const dBayOpen = Math.hypot(
        dxInland * 0.95,
        (wz - ISLAND.bayCenter.z) * 0.88,
      );
      const inlandRise = smoothstep(72, 235, 390 - wx);
      const crag = fbm2D(wx * 0.014, wz * 0.014, 3, 179);
      const headlandH = 21.0 + inlandRise * 18.0 + crag * 16.5;
      const bayOpening =
        (1.0 - smoothstep(105, 205, dBayOpen)) * smoothstep(275, 375, wx);
      const seaFloor = lerp(-1.35, -4.8, smoothstep(415, 565, wx));
      hBay = lerp(headlandH, seaFloor, bayOpening);
    }

    // 4. Cloud-Crowned Spires: towering 165-245m Dolomite peaks visible across the Reach + walkable ascent spine
    let hSpires = 0;
    if (wSpires > 0.001) {
      const dCaldera = Math.hypot((wx + 18) * 0.88, (wz + 42) * 1.05);
      const rimBand = Math.exp(-Math.pow((dCaldera - 415) / 145, 2.0));
      const plateau =
        24.0 +
        rimBand * 64.0 +
        fbm2D(wx * 0.0036, wz * 0.0036, 3, 101) * 14.0;
      const massifMask = fbm2D(
        wx * 0.0026 + 13.7,
        wz * 0.0026 - 9.2,
        3,
        211,
      );
      const massifZone =
        smoothstep(0.36, 0.72, massifMask) * smoothstep(0.28, 0.78, rimBand);
      const ridge =
        1.0 -
        Math.abs(fbm2D(wx * 0.0055, wz * 0.0055, 3, 227) * 2.0 - 1.0);
      const flute =
        1.0 - Math.abs(vnoise2D(wx * 0.038, wz * 0.038, 251) * 2.0 - 1.0);
      const spire =
        Math.pow(ridge, 1.28) * (0.74 + 0.26 * Math.pow(flute, 1.7));
      hSpires = plateau + massifZone * spire * 225.0;
    }

    const detail =
      (vnoise2D(x * 0.065, z * 0.065, 307) - 0.5) * (0.3 + wSpires * 0.85);

    let h =
      hTerraces * wTerraces +
      hGlade * wGlade +
      hBay * wBay +
      hSpires * wSpires +
      detail;

    // Island ocean seabed falloff (broaden north alpine mask so outer peaks stay grounded)
    const northExt = smoothstep(-220, -480, z) * 0.45;
    h = lerp(-9.5, h, clamp(islandMask + northExt * (1.0 - smoothstep(460, 680, Math.hypot(x * 0.85, z + 120))), 0, 1));

    // Carve & blend walkable Act 4 Mountain Ascent Spine (smoothly grades up to 138m amid 200m+ peaks)
    if (z < -105 && x > -240 && x < 280) {
      let bestW = 0,
        bestH = h;
      for (let i = 0; i < SPIRES_SPINE.length; i++) {
        const [ax, az, ah, bx, bz, bh] = SPIRES_SPINE[i];
        const vx = bx - ax,
          vz = bz - az;
        const lenSq = vx * vx + vz * vz || 1;
        const t = clamp(((x - ax) * vx + (z - az) * vz) / lenSq, 0, 1);
        const cx = ax + vx * t,
          cz = az + vz * t;
        const d = Math.hypot(x - cx, z - cz);
        if (d < 62.0) {
          const w = 1.0 - smoothstep(26.0, 62.0, d);
          if (w > bestW) {
            bestW = w;
            bestH = lerp(ah, bh, t);
          }
        }
      }
      if (bestW > 0.001) {
        h = lerp(h, bestH, bestW);
      }
    }

    // Outer archipelago & dramatic distant mountain horizon (beyond the main island, >720m)
    const outerDist = Math.hypot(x, z);
    if (outerDist > 720) {
      const outerZone =
        smoothstep(720, 980, outerDist) * (1.0 - smoothstep(1950, 2350, outerDist));
      if (outerZone > 0.001) {
        const archN = fbm2D(x * 0.0011 + 4.1, z * 0.0011 - 3.7, 3, 613);
        const ridge = 1.0 - Math.abs(fbm2D(x * 0.0022 - 9.2, z * 0.0022 + 5.4, 3, 619) * 2.0 - 1.0);
        const islandMass = smoothstep(0.46, 0.70, archN) * outerZone;
        if (islandMass > 0.001) {
          const northBoost = lerp(38.0, 175.0, smoothstep(180, -720, z));
          const outerH = lerp(-9.5, 4.0 + Math.pow(ridge, 1.35) * northBoost, islandMass);
          h = Math.max(h, outerH);
        }
      }
    }

    // Mirror-Tide Bay: Sheltered Pocket Coves, Sandy Crescent Beaches & Sandbar Spit
    // Central Pocket Cove (sheltering dock_2 & inner cove beach)
    const dCove1 = Math.hypot((x - 294) * 0.85, (z - 124) * 1.15);
    if (dCove1 < 86.0) {
      const coveM = 1.0 - smoothstep(32.0, 86.0, dCove1);
      const beachSlope = lerp(3.4, -1.35, smoothstep(236, 316, x));
      const rip = (vnoise2D(x * 0.06, z * 0.06, 331) - 0.5) * 0.14;
      h = lerp(h, beachSlope + rip, coveM);
    }
    // South Protected Pocket Cove
    const dCove2 = Math.hypot((x - 244) * 0.92, (z - 246) * 1.12);
    if (dCove2 < 68.0) {
      const coveM2 = 1.0 - smoothstep(24.0, 68.0, dCove2);
      const beachSlope2 = lerp(3.8, -1.45, smoothstep(205, 275, x));
      h = lerp(h, beachSlope2, coveM2);
    }
    // Navigable Harbor Channel (opens Central Pocket Cove straight out into Mirror-Tide Bay)
    if (x > 296 && x < 485 && z > 88 && z < 176) {
      const chZ = 1.0 - smoothstep(16.0, 38.0, Math.abs(z - 128.0));
      const chX = smoothstep(296.0, 326.0, x) * (1.0 - smoothstep(455.0, 485.0, x));
      const chMask = chZ * chX;
      if (chMask > 0.001) {
        h = lerp(h, Math.min(h, -2.1), chMask);
      }
    }
    // Deepen Mirror-Tide Bay shelf so sandbar & sea-stack require sailing rather than wading
    if (x > 362 && x < 510 && z > 20 && z < 260) {
      const shelfM =
        smoothstep(362.0, 384.0, x) *
        (1.0 - smoothstep(480.0, 510.0, x)) *
        smoothstep(20.0, 50.0, z) *
        (1.0 - smoothstep(230.0, 260.0, z));
      if (shelfM > 0.001) {
        h = lerp(h, Math.min(h, -1.85), shelfM);
      }
    }
    // Crescent Sandbar Spit for Act 3 Waystone (true offshore island surrounded by navigable bay)
    const dSpit = Math.hypot(x - 412, z - 134);
    if (dSpit < 26.0) {
      h = lerp(h, 1.05, 1.0 - smoothstep(12.0, 26.0, dSpit));
    }

    // Dramatic Offshore Sea Stacks (craggy spruce-crowned monoliths rising out of Mirror-Tide Bay)
    for (let i = 0; i < ISLAND.seaStacks.length; i++) {
      const st = ISLAND.seaStacks[i];
      const dSt = Math.hypot(x - st.x, z - st.z);
      if (dSt < st.r + 6.0) {
        const core = 1.0 - smoothstep(st.r * 0.28, st.r + 3.5, dSt);
        const cragN = 0.78 + 0.36 * fbm2D(x * 0.08 + i * 7.1, z * 0.08 - i * 3.3, 2, 347);
        const stH = lerp(-9.5, st.h * cragN, Math.pow(core, 0.72));
        h = Math.max(h, stH);
      }
    }
    // Ensure flat usable footing atop the Lighthouse Sea Stack + walkable west basalt ramp
    const dLh = Math.hypot(x - ISLAND.seaStack.x, z - ISLAND.seaStack.z);
    if (dLh < 16.0) {
      h = lerp(h, 11.8, 1.0 - smoothstep(7.0, 16.0, dLh));
    }
    if (x >= 468 && x <= 520 && z >= 138 && z <= 166) {
      const ax = 478, az = 152, ah = 0.2, bx = 510, bz = 152, bh = 11.8;
      const vx = bx - ax, vz = bz - az;
      const t = clamp(((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz), 0, 1);
      const dRamp = Math.hypot(x - (ax + vx * t), z - (az + vz * t));
      if (dRamp < 11.0) {
        const rw = 1.0 - smoothstep(4.5, 11.0, dRamp);
        const rampH = lerp(ah, bh, t);
        if (t > 0.1) h = lerp(h, Math.max(h, rampH), rw);
        else h = lerp(h, rampH, rw * 0.7);
      }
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

    // Cloud-Crowned Waystone scenic alpine summit promontory
    const dOv = Math.hypot(x - 12, z + 412);
    if (dOv < 24.0) {
      h = lerp(h, 138.0, 1.0 - smoothstep(9.0, 24.0, dOv));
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
        x: -165,
        z: 290,
        y: getRawHeight(-165, 290),
        radius: 26,
      },
      {
        id: "maren_workshop",
        cx: 2,
        cz: 2,
        x: -76,
        z: 56,
        y: getRawHeight(-76, 56),
        radius: 15,
      },
    ];

    const waystones = [
      {
        id: "act1_terraces",
        nodeId: "ws_0",
        cx: 1,
        cz: 0,
        x: -88,
        z: 192,
        y: getRawHeight(-88, 192),
        rot: 0.4,
        tint: 0.15,
      },
      {
        id: "act2_glade",
        nodeId: "act2_glade",
        cx: 2,
        cz: 0,
        x: 2,
        z: -162,
        y: getRawHeight(2, -162),
        rot: 1.2,
        tint: 0.45,
      },
      {
        id: "act3_bay",
        nodeId: "act3_bay",
        cx: 3,
        cz: 0,
        x: 412,
        z: 134,
        y: getRawHeight(412, 134),
        rot: 2.35,
        tint: 0.72,
      },
      {
        id: "act4_spires",
        nodeId: "act4_spires",
        cx: 4,
        cz: 0,
        x: 12,
        z: -412,
        y: getRawHeight(12, -412),
        rot: 0.0,
        tint: 0.95,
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

    // Place harbor dock cleanly inside the sheltered Central Pocket Cove beach facing east
    let dock = null;
    for (let t = 0; t <= 1; t += 0.015) {
      const dx = lerp(246, 315, t);
      const dz = lerp(116, 126, t);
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
        dock.seaAng = Math.atan2(134 - dz, 412 - dx);
        dock.rot = dock.seaAng - Math.PI * 0.5;
        break;
      }
    }
    if (!dock) {
      dock = {
        cx: 1,
        cz: 0,
        x: 274,
        z: 120,
        rot: -Math.PI * 0.5,
        seaAng: 0.0,
      };
    }
    dock.boatX =
      dock.x + Math.cos(dock.seaAng) * 14.2 + Math.cos(dock.seaAng + 1.57) * 3.4;
    dock.boatZ =
      dock.z + Math.sin(dock.seaAng) * 14.2 + Math.sin(dock.seaAng + 1.57) * 3.4;
    dock.boatRot = dock.rot;

    // Full 4-Act World Graph & Deterministic Navigation Breadcrumbs (1.5x Island Scale)
    const rawNodes = [
      // Act 1: Wind-Step Terraces (spread ~110-200m across x: -320..+60, z: 150..420)
      {
        id: "spawn_0",
        order: 1,
        act: 1,
        province: 0,
        role: "spawn",
        x: -215,
        z: 415,
        nextId: "village_0",
        landmarkHint: "along the narrow stone channel",
        terrainHint: "past the stone walls",
        padR: 6.5,
      },
      {
        id: "village_0",
        order: 2,
        act: 1,
        province: 0,
        role: "landmark",
        autoDiscover: true,
        x: -172,
        z: 298,
        nextId: "glasshouse_0",
        landmarkHint: "uphill past the stone walls",
        terrainHint: "around the flagstone courtyard",
        padR: 0,
      },
      {
        id: "glasshouse_0",
        order: 3,
        act: 1,
        province: 0,
        role: "landmark",
        x: -312,
        z: 248,
        nextId: "relay_0_1",
        landmarkHint: "down the terrace slope",
        terrainHint: "along the upper terrace wall",
        padR: 7.5,
      },
      {
        id: "relay_0_1",
        order: 4,
        act: 1,
        province: 0,
        role: "relay",
        x: -232,
        z: 158,
        nextId: "relay_0_2",
        landmarkHint: "across the terrace slope",
        terrainHint: "by the arched stone water bridge",
        padR: 5.5,
      },
      {
        id: "relay_0_2",
        order: 5,
        act: 1,
        province: 0,
        role: "relay",
        x: 54,
        z: 242,
        nextId: "ws_0",
        landmarkHint: "down into the terraced bowl",
        terrainHint: "where the stone channels converge",
        padR: 6.5,
      },
      {
        id: "ws_0",
        order: 6,
        act: 1,
        province: 0,
        role: "waystone",
        x: -88,
        z: 192,
        nextId: "maren_workshop",
        landmarkHint: "down the birch trail to Maren's workshop",
        terrainHint: "beyond the far terrace wall",
        padR: 0,
      },
      // Act 2: Sun-Spring Glade (spread ~125-295m across the birch valley)
      {
        id: "maren_workshop",
        order: 7,
        act: 2,
        province: 1,
        role: "landmark",
        autoDiscover: true,
        x: -76,
        z: 56,
        nextId: "task_prism_2",
        landmarkHint: "past the warm springs toward the timber hut",
        terrainHint: "beneath the silver-birch canopy",
        padR: 0,
      },
      {
        id: "relay_1_1",
        order: 8,
        act: 2,
        province: 1,
        role: "relay",
        x: -122,
        z: -148,
        nextId: "relay_1_2",
        landmarkHint: "across the steaming pools",
        terrainHint: "beside the broad warm spring",
        padR: 5.5,
      },
      {
        id: "relay_1_2",
        order: 9,
        act: 2,
        province: 1,
        role: "relay",
        x: 126,
        z: -134,
        nextId: "act2_glade",
        landmarkHint: "into the birch hollow",
        terrainHint: "by the leaning pine above the springs",
        padR: 5.5,
      },
      {
        id: "act2_glade",
        order: 10,
        act: 2,
        province: 1,
        role: "waystone",
        x: 2,
        z: -162,
        nextId: "dock_2",
        landmarkHint: "down toward the coastal cliffs",
        terrainHint: "beyond the silver-birch hollow",
        padR: 0,
      },
      // Act 3: Mirror-Tide Bay (spanning full coastal shelf & open bay)
      {
        id: "dock_2",
        order: 11,
        act: 3,
        province: 2,
        role: "landmark",
        autoDiscover: true,
        x: dock.x,
        z: dock.z,
        nextId: "task_lantern_1",
        landmarkHint: "along the outer headland",
        terrainHint: "down where the wooden pier meets the mirror flats",
        padR: 0,
      },
      {
        id: "relay_2_1",
        order: 12,
        act: 3,
        province: 2,
        role: "relay",
        x: 396,
        z: -54,
        nextId: "relay_2_2",
        landmarkHint: "across the bay flats",
        terrainHint: "along the spruce-crowned north promontory",
        padR: 6.5,
      },
      {
        id: "relay_2_2",
        order: 13,
        act: 3,
        province: 2,
        role: "relay",
        x: 382,
        z: 304,
        nextId: "mirror_lighthouse",
        landmarkHint: "across the mirror shoals",
        terrainHint: "above the south cove headland",
        padR: 6.5,
      },
      {
        id: "mirror_lighthouse",
        order: 14,
        act: 3,
        province: 2,
        role: "landmark",
        autoDiscover: true,
        x: ISLAND.seaStack.x,
        z: ISLAND.seaStack.z,
        nextId: "act3_bay",
        landmarkHint: "back toward the inner bay",
        terrainHint: "out on the outer basalt sea-stack",
        padR: 0,
      },
      {
        id: "act3_bay",
        order: 15,
        act: 3,
        province: 2,
        role: "waystone",
        x: 412,
        z: 134,
        nextId: "weather_3",
        landmarkHint: "up the mountain pass",
        terrainHint: "on the ivory sandbar in the heart of the bay",
        padR: 0,
      },
      // Act 4: Cloud-Crowned Spires (true high-mountain alpine traverse 58m -> 138m)
      {
        id: "weather_3",
        order: 16,
        act: 4,
        province: 3,
        role: "landmark",
        autoDiscover: true,
        x: 132,
        z: -268,
        nextId: "relay_3_1",
        landmarkHint: "along the wind-scoured ridge",
        terrainHint: "up the alpine limestone switchback",
        padR: 7.5,
      },
      {
        id: "relay_3_1",
        order: 17,
        act: 4,
        province: 3,
        role: "relay",
        x: -154,
        z: -366,
        nextId: "act4_spires",
        landmarkHint: "along the high cirque ridge toward the summit",
        terrainHint: "below the towering 230m serrated spires",
        padR: 6.5,
      },
      {
        id: "act4_spires",
        order: 18,
        act: 4,
        province: 3,
        role: "waystone",
        x: 12,
        z: -412,
        nextId: "cache_lighthouse_roof",
        landmarkHint: "out above the coastal sea-stack",
        terrainHint: "at the cloud-crowned mountain summit overlook",
        padR: 0,
      },
      {
        id: "cache_lighthouse_roof",
        order: 19,
        act: 4,
        province: 3,
        role: "cache",
        x: ISLAND.seaStack.x,
        z: ISLAND.seaStack.z,
        yOffset: 19.6,
        nextId: "cache_terrace_cliff",
        landmarkHint: "across the bay toward the high terrace rim",
        terrainHint: "high atop the sea-stack lantern gallery",
        padR: 0,
      },
      {
        id: "cache_terrace_cliff",
        order: 20,
        act: 4,
        province: 3,
        role: "cache",
        x: -310,
        z: 378,
        nextId: "spawn_0",
        landmarkHint: "down into the terraced valley",
        terrainHint: "atop the highest terrace rim",
        padR: 0,
      },
      // Local Territory Tasks (spaced 115–220m apart across each territory, requiring gathered reagents)
      {
        id: "task_hearth_1",
        act: 1,
        province: 0,
        role: "task",
        taskKey: "hearths",
        requiredItem: "white_aster",
        assignBy: null,
        lit: false,
        title: "Courtyard Hearth",
        actionVerb: "Kindle Hearth",
        unassignedHint: "Cold stone hearth",
        propType: "campfires",
        x: -165,
        z: 290,
        padR: 2.5,
      },
      {
        id: "task_hearth_2",
        act: 1,
        province: 0,
        role: "task",
        taskKey: "hearths",
        requiredItem: "white_aster",
        assignBy: null,
        lit: false,
        title: "Conservatory Overlook Hearth",
        actionVerb: "Kindle Hearth",
        unassignedHint: "Cold stone hearth",
        propType: "campfires",
        x: -296,
        z: 316,
        padR: 3.0,
      },
      {
        id: "task_hearth_3",
        act: 1,
        province: 0,
        role: "task",
        taskKey: "hearths",
        requiredItem: "white_aster",
        assignBy: null,
        lit: false,
        title: "Aqueduct Ridge Hearth",
        actionVerb: "Kindle Hearth",
        unassignedHint: "Cold stone hearth",
        propType: "campfires",
        x: 22,
        z: 282,
        padR: 3.0,
      },
      {
        id: "task_prism_1",
        act: 2,
        province: 1,
        role: "task",
        taskKey: "prisms",
        requiredItem: "malachite_shard",
        targetRelayId: "relay_1_2",
        alignSteps: 3,
        assignBy: "maren_workshop",
        title: "East Springs Sun-Mirror",
        actionVerb: "Polish & Align Mirror",
        unassignedHint: "Tarnished brass sun-mirror — check Maren's Hut on the birch trail first",
        propType: "sunMirrors",
        x: 112,
        z: -16,
        padR: 2.5,
      },
      {
        id: "task_prism_2",
        act: 2,
        province: 1,
        role: "task",
        taskKey: "prisms",
        requiredItem: "malachite_shard",
        targetRelayId: "relay_1_1",
        alignSteps: 3,
        assignBy: "maren_workshop",
        title: "West Springs Sun-Mirror",
        actionVerb: "Polish & Align Mirror",
        unassignedHint: "Tarnished brass sun-mirror — check Maren's Hut on the birch trail first",
        propType: "sunMirrors",
        x: -182,
        z: -38,
        padR: 2.5,
      },
      {
        id: "task_lantern_1",
        act: 3,
        province: 2,
        role: "task",
        taskKey: "lanterns",
        requiredItem: "sea_glass",
        assignBy: "dock_2",
        title: "North Headland Lantern",
        actionVerb: "Focus & Light Lantern",
        unassignedHint: "Unlit breakwater lantern — check the Halcyon Slipway dock first",
        propType: "lamps",
        x: 248,
        z: -28,
        padR: 4.0,
      },
      {
        id: "task_lantern_2",
        act: 3,
        province: 2,
        role: "task",
        taskKey: "lanterns",
        requiredItem: "sea_glass",
        assignBy: "dock_2",
        title: "South Cove Lantern",
        actionVerb: "Focus & Light Lantern",
        unassignedHint: "Unlit cove lantern — check the Halcyon Slipway dock first",
        propType: "lamps",
        x: 232,
        z: 268,
        padR: 4.0,
      },
      {
        id: "task_anemo_1",
        act: 4,
        province: 3,
        role: "task",
        taskKey: "anemometers",
        requiredItem: "alpine_thyme",
        assignBy: "weather_3",
        title: "East Ridge Wind-Vane",
        actionVerb: "Thaw Wind-Vane",
        unassignedHint: "Frozen wind-vane — read the log at Weather Station Alpha first",
        propType: "windVanes",
        x: 204,
        z: -294,
        padR: 4.0,
      },
      {
        id: "task_anemo_2",
        act: 4,
        province: 3,
        role: "task",
        taskKey: "anemometers",
        requiredItem: "alpine_thyme",
        assignBy: "weather_3",
        title: "West Ridge Wind-Vane",
        actionVerb: "Thaw Wind-Vane",
        unassignedHint: "Frozen wind-vane — read the log at Weather Station Alpha first",
        propType: "windVanes",
        x: -88,
        z: -304,
        padR: 4.0,
      },
    ];

    const nodes = rawNodes.map((n) => ({
      ...n,
      y: getRawHeight(n.x, n.z) + (n.yOffset || 0),
    }));
    const nodeById = Object.fromEntries(nodes.map((n) => [n.id, n]));

    for (const n of nodes) {
      const tpl = W.JOURNAL_TEMPLATES && W.JOURNAL_TEMPLATES[n.id];
      if (!tpl) continue;
      const toNode = n.nextId ? nodeById[n.nextId] : null;
      n.journal = {
        id: n.id,
        order: n.order,
        act: tpl.act,
        province: tpl.province,
        author: tpl.author,
        title: tpl.title,
        diagnostic: tpl.diagnostic || null,
        stamp: tpl.stamp || null,
        anomaly: tpl.anomaly || null,
        summary: tpl.summary
          ? W.resolveSpatialTokens(tpl.summary, n, toNode)
          : null,
        body: W.resolveSpatialTokens(tpl.body, n, toNode),
        x: n.x,
        y: n.y,
        z: n.z,
      };
    }

    // Terrain-aware natural meandering footpath generator (hugs contours, tapers at landmarks)
    const mkNaturalTrail = (
      aId,
      bId,
      bend,
      width,
      conduit,
      relayId = null,
      hearthId = null,
      midPts = null,
    ) => {
      const a = nodeById[aId],
        b = nodeById[bId];
      const ctrl = [{ x: a.x, z: a.z }];
      if (midPts && midPts.length) {
        for (const mp of midPts) ctrl.push(mp);
      } else if (Math.abs(bend) > 0.1) {
        const dx = b.x - a.x,
          dz = b.z - a.z;
        const len = Math.hypot(dx, dz) || 1;
        ctrl.push({
          x: (a.x + b.x) * 0.5 + (-dz / len) * bend,
          z: (a.z + b.z) * 0.5 + (dx / len) * bend,
        });
      }
      ctrl.push({ x: b.x, z: b.z });

      const rawPts = [];
      for (let k = 0; k < ctrl.length - 1; k++) {
        const p0 = ctrl[k],
          p1 = ctrl[k + 1];
        const segLen = Math.hypot(p1.x - p0.x, p1.z - p0.z) || 1;
        const steps = Math.max(4, Math.ceil(segLen / 6.5));
        for (let i = k === 0 ? 0 : 1; i <= steps; i++) {
          const t = i / steps;
          let x = lerp(p0.x, p1.x, t);
          let z = lerp(p0.z, p1.z, t);
          if (ctrl.length === 3 && !midPts) {
            const it = 1 - t;
            const c0 = ctrl[0], c1 = ctrl[1], c2 = ctrl[2];
            const gt = (k + t) / 2;
            const igt = 1 - gt;
            x = igt * igt * c0.x + 2 * igt * gt * c1.x + gt * gt * c2.x;
            z = igt * igt * c0.z + 2 * igt * gt * c1.z + gt * gt * c2.z;
          }
          rawPts.push({ x, z });
        }
      }

      const pts = [];
      const nPts = rawPts.length;
      const seedOff = hash2D(Math.round(a.x), Math.round(b.z), 521) * 40.0;
      for (let i = 0; i < nPts; i++) {
        const u = i / Math.max(1, nPts - 1);
        const endTaper = smoothstep(0.0, 0.14, u) * smoothstep(1.0, 0.86, u);
        let px = rawPts[i].x,
          pz = rawPts[i].z;
        const prev = rawPts[Math.max(0, i - 1)];
        const next = rawPts[Math.min(nPts - 1, i + 1)];
        const tx = next.x - prev.x,
          tz = next.z - prev.z;
        const tLen = Math.hypot(tx, tz) || 1;
        const nx = -tz / tLen,
          nz = tx / tLen;
        // Two-octave organic lateral wander so paths look foot-worn, never ruler-drawn
        const meander =
          ((fbm2D(px * 0.018 + seedOff, pz * 0.018 - seedOff, 2, 709) - 0.5) * 9.5 +
            (vnoise2D(px * 0.055 - seedOff, pz * 0.055, 719) - 0.5) * 3.2) *
          endTaper;
        px += nx * meander;
        pz += nz * meander;
        // Contour hug: gently step toward lower slope if terrain gets steep (>0.34), avoiding water
        if (endTaper > 0.2) {
          for (let step = 0; step < 2; step++) {
            const hC = getRawHeight(px, pz);
            if (hC < WATER_LEVEL + 0.35) break;
            const hR = getRawHeight(px + 2.5, pz),
              hL = getRawHeight(px - 2.5, pz);
            const hU = getRawHeight(px, pz + 2.5),
              hD = getRawHeight(px, pz - 2.5);
            const gx = (hR - hL) / 5.0,
              gz = (hU - hD) / 5.0;
            const gMag = Math.hypot(gx, gz);
            if (gMag > 0.34) {
              // Nudge along lateral normal away from steep uphill gradient
              const side = gx * nx + gz * nz > 0 ? -1 : 1;
              const candX = px + nx * side * 1.4;
              const candZ = pz + nz * side * 1.4;
              if (getRawHeight(candX, candZ) > WATER_LEVEL + 0.35) {
                px = candX;
                pz = candZ;
              }
            }
          }
        }
        pts.push({ x: px, z: pz });
      }
      return { from: aId, to: bId, width, conduit, relayId, hearthId, pts };
    };

    // Curated Footpath Spine + Short Organic Spurs (unpaved desire trails outside Act 1 channels)
    const paths = [
      // Act 1: Wind-Step Terraces
      mkNaturalTrail("spawn_0", "village_0", -16.0, 1.9, false, null, null),
      mkNaturalTrail("village_0", "glasshouse_0", 18.0, 1.7, false, null, null),
      mkNaturalTrail("glasshouse_0", "task_hearth_2", -8.0, 1.5, false, null, null),
      mkNaturalTrail("glasshouse_0", "relay_0_1", -14.0, 1.6, false, null, null),
      mkNaturalTrail("task_hearth_1", "ws_0", -14.0, 1.6, true, null, "task_hearth_1"),
      mkNaturalTrail("task_hearth_2", "ws_0", 22.0, 1.6, true, null, "task_hearth_2"),
      mkNaturalTrail("task_hearth_3", "ws_0", -16.0, 1.6, true, null, "task_hearth_3"),
      mkNaturalTrail("task_hearth_3", "relay_0_2", 9.0, 1.6, false, null, null),
      mkNaturalTrail("relay_0_1", "ws_0", -12.0, 1.6, true, "relay_0_1", null),
      mkNaturalTrail("relay_0_2", "ws_0", 14.0, 1.6, true, "relay_0_2", null),
      // Act 1 -> Act 2 & Sun-Spring Glade (via Maren's Workshop)
      mkNaturalTrail("ws_0", "maren_workshop", -14.0, 1.8, false, null, null),
      mkNaturalTrail("maren_workshop", "task_prism_2", 14.0, 1.6, false, null, null),
      mkNaturalTrail("task_prism_2", "relay_1_1", -12.0, 1.6, false, null, null),
      mkNaturalTrail("relay_1_1", "act2_glade", 14.0, 1.6, false, "relay_1_1", null),
      mkNaturalTrail("maren_workshop", "task_prism_1", 16.0, 1.6, false, null, null),
      mkNaturalTrail("task_prism_1", "relay_1_2", -12.0, 1.6, false, null, null),
      mkNaturalTrail("relay_1_2", "act2_glade", -14.0, 1.6, false, "relay_1_2", null),
      // Act 2 -> Act 3 & Mirror-Tide Bay Headlands & Coves
      mkNaturalTrail("task_prism_1", "dock_2", 18.0, 1.7, false, null, null),
      mkNaturalTrail("dock_2", "task_lantern_1", -12.0, 1.6, false, null, null),
      mkNaturalTrail("task_lantern_1", "relay_2_1", 14.0, 1.6, false, null, null),
      mkNaturalTrail("dock_2", "task_lantern_2", 14.0, 1.6, false, null, null),
      mkNaturalTrail("task_lantern_2", "relay_2_2", -12.0, 1.6, false, null, null),
      // Act 2 -> Act 4 & Cloud-Crowned Spires (walking SPIRES_SPINE 9.9m -> 138m)
      mkNaturalTrail("relay_1_2", "weather_3", 0, 1.7, false, null, null, [{ x: 128, z: -195 }]),
      mkNaturalTrail("weather_3", "task_anemo_1", 4.0, 1.5, false, null, null),
      mkNaturalTrail("weather_3", "task_anemo_2", 0, 1.6, false, null, null, [{ x: 46, z: -306 }]),
      mkNaturalTrail("task_anemo_2", "relay_3_1", -6.0, 1.6, false, null, null),
      mkNaturalTrail("relay_3_1", "act4_spires", 0, 1.6, false, "relay_3_1", null, [{ x: -74, z: -396 }]),
    ];

    const conduitSegments = [];
    for (const path of paths) {
      if (!path.conduit) continue;
      // Sparse, stride-spaced weathered stepping stones (2.9-4.5m with natural grassy gaps)
      const pts = path.pts;
      let totalLen = 0;
      const cum = [0];
      for (let i = 1; i < pts.length; i++) {
        totalLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
        cum.push(totalLen);
      }
      const startPad = 4.2,
        endPad = totalLen - 4.2;
      let s = startPad,
        stoneIdx = 0;
      while (s <= endPad) {
        let idx = 0;
        while (idx < cum.length - 2 && cum[idx + 1] < s) idx++;
        const segLen = cum[idx + 1] - cum[idx] || 1;
        const u = clamp((s - cum[idx]) / segLen, 0, 1);
        const ddx = pts[idx + 1].x - pts[idx].x;
        const ddz = pts[idx + 1].z - pts[idx].z;
        const dirLen = Math.hypot(ddx, ddz) || 1;
        const latJit = (hash2D(stoneIdx, Math.round(s), 733) - 0.5) * 0.62;
        const sx = lerp(pts[idx].x, pts[idx + 1].x, u) + (-ddz / dirLen) * latJit;
        const sz = lerp(pts[idx].z, pts[idx + 1].z, u) + (ddx / dirLen) * latJit;
        const jStep = 2.9 + hash2D(stoneIdx, Math.round(sx), 739) * 1.65;
        stoneIdx++;
        s += jStep;
        if (hash2D(stoneIdx * 3, Math.round(sz), 751) < 0.22) continue; // Natural grassy skip-gap
        if (getRawHeight(sx, sz) < WATER_LEVEL + 0.15) continue;
        // Guard against slabs climbing sheer cliffs (raw normal avoids recursive getWorldGraph call)
        const e = 0.5;
        const rnx = getRawHeight(sx - e, sz) - getRawHeight(sx + e, sz);
        const rnz = getRawHeight(sx, sz - e) - getRawHeight(sx, sz + e);
        const rny = (2 * e) / Math.hypot(rnx, 2 * e, rnz);
        if (rny < 0.72) continue;
        const yawJit = (hash2D(stoneIdx, Math.round(sz), 743) - 0.5) * 0.95;
        conduitSegments.push({
          x: sx,
          z: sz,
          rot: Math.atan2(-ddx, ddz) + yawJit,
          sc: 0.78 + hash2D(stoneIdx, Math.round(sx), 757) * 0.44,
          relayId: path.relayId,
          hearthId: path.hearthId,
          tAlong: totalLen > 0 ? s / totalLen : 0,
        });
      }
    }

    // Curated Cottages & Door Interaction Points (zero random hillside cottages)
    const curatedCottages = [];
    const cottageDoors = [];
    const th = villages[0];
    const spNode = nodeById.spawn_0;
    const approachAng = Math.atan2(spNode.z - th.z, spNode.x - th.x);
    for (let i = 0; i < 5; i++) {
      const ang = approachAng + Math.PI + lerp(-1.55, 1.55, i / 4);
      const rad = 14.2 + (i % 2) * 1.6;
      const sc = 0.94 + (i % 3) * 0.05;
      const hx = th.x + Math.cos(ang) * rad;
      const hz = th.z + Math.sin(ang) * rad;
      const rot = Math.atan2(-(th.x - hx), th.z - hz);
      curatedCottages.push({
        id: `hamlet_cottage_${i}`,
        villageId: "terrace_hamlet",
        x: hx,
        y: th.y,
        z: hz,
        sc,
        rot,
        seed: hash2D(th.cx, th.cz, 653 + i),
      });
      cottageDoors.push({
        id: `hamlet_door_${i}`,
        cottageIdx: i,
        x: hx - Math.sin(rot) * (1.95 * sc),
        y: th.y,
        z: hz + Math.cos(rot) * (1.95 * sc),
        msgIdx: i % 4,
      });
    }
    const mw = villages[1];
    const ws0Node = nodeById.ws_0;
    curatedCottages.push({
      id: "maren_workshop_cottage",
      villageId: "maren_workshop",
      x: mw.x,
      y: mw.y,
      z: mw.z,
      sc: 1.05,
      rot: Math.atan2(-(ws0Node.x - mw.x), ws0Node.z - mw.z),
      seed: 0.42,
    });

    const pathMask = bakePathMask(paths, villages, curatedCottages);

    // Exact world coordinates for Sera's Blue Marble (on Chalk Wall cairn) & Green Marble (on Lighthouse gallery)
    const r01 = nodeById.relay_0_1;
    const g0 = nodeById.glasshouse_0;
    const v0 = nodeById.village_0;
    const appX = g0.x * 0.65 + v0.x * 0.35;
    const appZ = g0.z * 0.65 + v0.z * 0.35;
    const cwRot = Math.atan2(-(appX - r01.x), appZ - r01.z);
    const blueMarblePos = {
      x: r01.x + Math.cos(cwRot) * 2.42 - Math.sin(cwRot) * 1.08,
      y: r01.y + 0.865,
      z: r01.z + Math.sin(cwRot) * 2.42 + Math.cos(cwRot) * 1.08,
    };
    const lhRoof = nodeById.cache_lighthouse_roof;
    const greenMarblePos = {
      x: lhRoof.x + 1.15,
      y: lhRoof.y + 0.08,
      z: lhRoof.z - 0.85,
    };
    const lighthouseSocketPos = {
      x: lhRoof.x - 1.15,
      y: lhRoof.y + 0.28,
      z: lhRoof.z + 0.85,
    };
    const cliffCache = nodeById.cache_terrace_cliff;
    const reunionCairnPos = {
      x: cliffCache.x,
      y: cliffCache.y + 0.94,
      z: cliffCache.z,
    };

    W.worldGraph = {
      nodes,
      allNodes: nodes,
      act1Nodes: nodes.filter((n) => n.order <= 6),
      padNodes: nodes.filter((n) => n.padR > 0),
      curatedCottages,
      cottageDoors,
      nodeById,
      relays: nodes.filter((n) => n.role === "relay"),
      waystones: nodes.filter((n) => n.role === "waystone"),
      caches: nodes.filter((n) => n.role === "cache"),
      paths,
      conduitSegments,
      pathMask,
      blueMarblePos,
      greenMarblePos,
      lighthouseSocketPos,
      reunionCairnPos,
    };

    poiCache = {
      villages,
      waystones,
      lighthouses,
      docks: [dock],
    };
    return poiCache;
  }

  function bakePathMask(paths, villages = [], cottages = []) {
    const size = PATH_MASK_SIZE;
    const mask = new Uint8Array(size * size);
    const { minX, minZ, invSize } = PATH_MASK_BOUNDS;
    const pxPerMeter = size * invSize;

    if (typeof document !== "undefined") {
      const c = document.createElement("canvas");
      c.width = c.height = size;
      const ctx = c.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, size, size);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";

        // Soft worn-earth courtyard aprons around villages and cottage foundations
        for (const v of villages) {
          const vx = (v.x - minX) * invSize * size;
          const vz = (v.z - minZ) * invSize * size;
          const vr = Math.max(8, (v.id === "terrace_hamlet" ? 13.5 : 8.5) * pxPerMeter);
          const g = ctx.createRadialGradient(vx, vz, vr * 0.2, vx, vz, vr);
          g.addColorStop(0, "rgba(185, 0, 0, 0.72)");
          g.addColorStop(0.65, "rgba(110, 0, 0, 0.42)");
          g.addColorStop(1, "rgba(0, 0, 0, 0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(vx, vz, vr, 0, Math.PI * 2);
          ctx.fill();
        }
        for (const cot of cottages) {
          const cx0 = (cot.x - minX) * invSize * size;
          const cz0 = (cot.z - minZ) * invSize * size;
          const cr = Math.max(4, 5.2 * cot.sc * pxPerMeter);
          const g = ctx.createRadialGradient(cx0, cz0, cr * 0.35, cx0, cz0, cr);
          g.addColorStop(0, "rgba(210, 0, 0, 0.80)");
          g.addColorStop(0.6, "rgba(120, 0, 0, 0.46)");
          g.addColorStop(1, "rgba(0, 0, 0, 0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(cx0, cz0, cr, 0, Math.PI * 2);
          ctx.fill();
        }

        // Draw segmented strokes with subtle width/opacity jitter for natural foot-worn edges
        for (let pass = 0; pass < 2; pass++) {
          for (let pi = 0; pi < paths.length; pi++) {
            const p = paths[pi];
            const pts = p.pts;
            if (!pts || pts.length < 2) continue;
            for (let i = 1; i < pts.length; i++) {
              const ax = (pts[i - 1].x - minX) * invSize * size;
              const az = (pts[i - 1].z - minZ) * invSize * size;
              const bx = (pts[i].x - minX) * invSize * size;
              const bz = (pts[i].z - minZ) * invSize * size;
              const wJit = 0.76 + hash2D(pi * 31 + i, pass, 911) * 0.46;
              const aJit = 0.72 + hash2D(pi * 17 + i, pass, 917) * 0.28;
              if (pass === 0) {
                ctx.strokeStyle = `rgba(112, 0, 0, ${aJit.toFixed(2)})`;
                ctx.shadowColor = "rgb(108, 0, 0)";
                ctx.shadowBlur = 2.8;
                ctx.lineWidth = Math.max(4.4, p.width * 2.05 * pxPerMeter * wJit);
              } else {
                ctx.strokeStyle = `rgba(255, 0, 0, ${aJit.toFixed(2)})`;
                ctx.shadowColor = "rgb(215, 0, 0)";
                ctx.shadowBlur = 1.2;
                ctx.lineWidth = Math.max(2.35, p.width * 1.02 * pxPerMeter * wJit);
              }
              ctx.beginPath();
              ctx.moveTo(ax, az);
              ctx.lineTo(bx, bz);
              ctx.stroke();
            }
          }
        }

        const img = ctx.getImageData(0, 0, size, size).data;
        for (let i = 0, j = 0; i < mask.length; i++, j += 4) {
          mask[i] = img[j];
        }
        return mask;
      }
    }

    // Analytical fallback for headless environments without Canvas 2D
    const mPerPx = 1 / pxPerMeter;
    const paintCircle = (cx0, cz0, rad, peak) => {
      const x0 = Math.max(0, Math.floor((cx0 - rad - minX) * pxPerMeter));
      const x1 = Math.min(size - 1, Math.ceil((cx0 + rad - minX) * pxPerMeter));
      const z0 = Math.max(0, Math.floor((cz0 - rad - minZ) * pxPerMeter));
      const z1 = Math.min(size - 1, Math.ceil((cz0 + rad - minZ) * pxPerMeter));
      for (let pz = z0; pz <= z1; pz++) {
        const wz = minZ + (pz + 0.5) * mPerPx;
        const row = pz * size;
        for (let px = x0; px <= x1; px++) {
          const wx = minX + (px + 0.5) * mPerPx;
          const d = Math.hypot(wx - cx0, wz - cz0);
          if (d >= rad) continue;
          const v = Math.round((1.0 - smoothstep(rad * 0.25, rad, d)) * peak * 255);
          if (v > mask[row + px]) mask[row + px] = v;
        }
      }
    };
    for (const v of villages) paintCircle(v.x, v.z, v.id === "terrace_hamlet" ? 13.5 : 8.5, 0.72);
    for (const cot of cottages) paintCircle(cot.x, cot.z, 5.2 * cot.sc, 0.80);
    for (const p of paths) {
      const pts = p.pts;
      if (!pts || pts.length < 2) continue;
      const shoulderR = p.width * 1.95;
      const centerR = p.width * 0.96;
      for (let i = 1; i < pts.length; i++) {
        const ax = pts[i - 1].x,
          az = pts[i - 1].z;
        const bx = pts[i].x,
          bz = pts[i].z;
        const x0 = Math.max(
          0,
          Math.floor((Math.min(ax, bx) - shoulderR - minX) * pxPerMeter),
        );
        const x1 = Math.min(
          size - 1,
          Math.ceil((Math.max(ax, bx) + shoulderR - minX) * pxPerMeter),
        );
        const z0 = Math.max(
          0,
          Math.floor((Math.min(az, bz) - shoulderR - minZ) * pxPerMeter),
        );
        const z1 = Math.min(
          size - 1,
          Math.ceil((Math.max(az, bz) + shoulderR - minZ) * pxPerMeter),
        );
        for (let pz = z0; pz <= z1; pz++) {
          const wz = minZ + (pz + 0.5) * mPerPx;
          const row = pz * size;
          for (let px = x0; px <= x1; px++) {
            const wx = minX + (px + 0.5) * mPerPx;
            const d = Math.sqrt(distToSegSq(wx, wz, ax, az, bx, bz));
            if (d >= shoulderR) continue;
            const shoulder =
              (1.0 - smoothstep(p.width * 0.55, shoulderR, d)) * 0.36;
            const center = 1.0 - smoothstep(p.width * 0.25, centerR, d);
            const v = Math.round(Math.max(shoulder, center) * 255);
            if (v > mask[row + px]) mask[row + px] = v;
          }
        }
      }
    }
    return mask;
  }

  function uploadPathMaskTex(gl) {
    const mask = getWorldGraph().pathMask;
    const tex = textures.pathMask || gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.R8,
      PATH_MASK_SIZE,
      PATH_MASK_SIZE,
      0,
      gl.RED,
      gl.UNSIGNED_BYTE,
      mask,
    );
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    textures.pathMask = tex;
    return tex;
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
  const getWorldGraph = () => {
    getPOICache();
    return W.worldGraph;
  };

  function distToSegSq(px, pz, ax, az, bx, bz) {
    const vx = bx - ax,
      vz = bz - az;
    const wx = px - ax,
      wz = pz - az;
    const lenSq = vx * vx + vz * vz || 1e-6;
    const t = clamp((wx * vx + wz * vz) / lenSq, 0, 1);
    const dx = px - (ax + vx * t),
      dz = pz - (az + vz * t);
    return dx * dx + dz * dz;
  }

  function getPathMask(x, z) {
    const { minX, minZ, invSize } = PATH_MASK_BOUNDS;
    const u = (x - minX) * invSize;
    const v = (z - minZ) * invSize;
    if (u <= 0 || u >= 1 || v <= 0 || v >= 1) return 0;
    const mask = getWorldGraph().pathMask;
    const fx = clamp(u * PATH_MASK_SIZE - 0.5, 0, PATH_MASK_SIZE - 1);
    const fz = clamp(v * PATH_MASK_SIZE - 0.5, 0, PATH_MASK_SIZE - 1);
    const ix = Math.floor(fx),
      iz = Math.floor(fz);
    const ix1 = Math.min(ix + 1, PATH_MASK_SIZE - 1);
    const iz1 = Math.min(iz + 1, PATH_MASK_SIZE - 1);
    const tx = fx - ix,
      tz = fz - iz;
    const row0 = iz * PATH_MASK_SIZE,
      row1 = iz1 * PATH_MASK_SIZE;
    const a = lerp(mask[row0 + ix], mask[row0 + ix1], tx);
    const b = lerp(mask[row1 + ix], mask[row1 + ix1], tx);
    return lerp(a, b, tz) / 255;
  }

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
  const getNearestRelay = (x, z, onlyUndiscovered = false) =>
    findNearestFromList(
      x,
      z,
      getWorldGraph().relays,
      (r) => !onlyUndiscovered || !attunedRelays.has(r.id),
    );

  function getWaystoneLore(w) {
    return (
      WAYSTONE_LORE[w.id] || {
        title: "Ancient Waystone",
        text: '"Warm limestone hums quietly beneath the sunlit moss."',
      }
    );
  }

  function getTerrainHeight(x, z, cachedClimate) {
    let h = getRawHeight(x, z, cachedClimate);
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
    const padNodes = getWorldGraph().padNodes;
    for (let i = 0; i < padNodes.length; i++) {
      const n = padNodes[i];
      const dx = x - n.x,
        dz = z - n.z;
      if (Math.abs(dx) >= n.padR || Math.abs(dz) >= n.padR) continue;
      const d = Math.hypot(dx, dz);
      if (d < n.padR) {
        const nb = 1.0 - smoothstep(n.padR * 0.45, n.padR, d);
        h = lerp(h, n.y, nb);
      }
    }
    const curatedCottages = getWorldGraph().curatedCottages;
    for (let i = 0; i < curatedCottages.length; i++) {
      const cot = curatedCottages[i];
      const dx = x - cot.x,
        dz = z - cot.z;
      if (Math.abs(dx) >= 7.5 || Math.abs(dz) >= 7.5) continue;
      const d = Math.hypot(dx, dz);
      if (d < 7.5) {
        const cb = 1.0 - smoothstep(3.5, 7.5, d);
        h = lerp(h, cot.y, cb);
      }
    }
    if (h > WATER_LEVEL + 1.2) {
      const pm = getPathMask(x, z);
      if (pm > 0.25) h -= smoothstep(0.25, 0.9, pm) * 0.065;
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
    // Bleed RGB from opaque neighbors into transparent texels to eliminate dark alpha-mipmap fringes
    const img = ctx.getImageData(0, 0, size, size);
    const d = img.data;
    const len = size * size;
    let sumR = 0, sumG = 0, sumB = 0, count = 0;
    for (let p = 0; p < len; p++) {
      const i = p * 4;
      if (d[i + 3] > 24) {
        sumR += d[i];
        sumG += d[i + 1];
        sumB += d[i + 2];
        count++;
      }
    }
    if (count > 0) {
      const meanR = (sumR / count) | 0;
      const meanG = (sumG / count) | 0;
      const meanB = (sumB / count) | 0;
      let tmp = new Uint8ClampedArray(d);
      for (let pass = 0; pass < 2; pass++) {
        const src = pass === 0 ? d : tmp;
        const dst = pass === 0 ? tmp : d;
        for (let y = 0; y < size; y++) {
          const y0 = Math.max(0, y - 1), y1 = Math.min(size - 1, y + 1);
          for (let x = 0; x < size; x++) {
            const i = (y * size + x) * 4;
            if (src[i + 3] > 0) continue;
            const x0 = Math.max(0, x - 1), x1 = Math.min(size - 1, x + 1);
            let r = 0, g = 0, b = 0, n = 0;
            for (let ny = y0; ny <= y1; ny++) {
              for (let nx = x0; nx <= x1; nx++) {
                const j = (ny * size + nx) * 4;
                if (src[j + 3] > 0 || (pass === 0 && src[j + 3] > 16)) {
                  if (src[j + 3] > 0) {
                    r += src[j];
                    g += src[j + 1];
                    b += src[j + 2];
                    n++;
                  }
                }
              }
            }
            if (n > 0) {
              dst[i] = (r / n) | 0;
              dst[i + 1] = (g / n) | 0;
              dst[i + 2] = (b / n) | 0;
            }
          }
        }
        if (pass === 0) {
          for (let p = 0; p < len; p++) {
            const i = p * 4;
            if (d[i + 3] === 0 && (tmp[i] | tmp[i + 1] | tmp[i + 2])) {
              d[i] = tmp[i];
              d[i + 1] = tmp[i + 1];
              d[i + 2] = tmp[i + 2];
            }
          }
        }
      }
      for (let p = 0; p < len; p++) {
        const i = p * 4;
        if (d[i + 3] === 0 && d[i] === 0 && d[i + 1] === 0 && d[i + 2] === 0) {
          d[i] = meanR;
          d[i + 1] = meanG;
          d[i + 2] = meanB;
        }
      }
      ctx.putImageData(img, 0, 0);
    }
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
    textures.soil = genPBRTex(gl, 512, 1.8, (u, v) => {
      const n =
        tileNoise(u, v, 6, 11) * 0.42 +
        tileNoise(u, v, 18, 13) * 0.32 +
        tileNoise(u, v, 54, 17) * 0.26;
      const tuft = tileNoise(u * 2.0, v, 36, 23) * 0.5 + tileNoise(u, v * 2.0, 72, 29) * 0.5;
      const h = n * 0.75 + tuft * 0.25;
      return [
        0.28 + h * 0.16,
        0.33 + h * 0.18,
        0.17 + h * 0.1,
        0.88 - h * 0.12,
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
      const dU = Math.abs(((u * 3) % 1) - 0.5);
      const dV = Math.abs((v % 1) - 0.5);
      const beam = dU > 0.452 || dV > 0.474 ? 0 : 1;
      const weather =
        tileNoise(u, v, 4, 57) * 0.48 +
        tileNoise(u, v, 14, 59) * 0.34 +
        tileNoise(u, v, 42, 61) * 0.18;
      if (!beam) {
        const grain = tileNoise(u, v * 3.0, 64, 67);
        return [
          0.32 + grain * 0.08,
          0.22 + grain * 0.06,
          0.13 + grain * 0.04,
          0.8,
          0.52 + grain * 0.14,
        ];
      }
      const patch = 0.78 + weather * 0.15;
      return [
        patch * 1.04,
        patch * 0.99,
        patch * 0.88,
        0.74 + weather * 0.14,
        0.42 + weather * 0.14,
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
        ctx.fillStyle = `rgba(${Math.round(38 * shade)},${Math.round(82 * shade)},${Math.round(44 * shade)},0.72)`;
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
          const shade = 0.68 + t * 0.30 + nt * 0.24;
          ctx.strokeStyle = `rgb(${Math.round((48 + (i % 18)) * shade)},${Math.round((108 + (i % 32)) * shade)},${Math.round((52 + (i % 16)) * shade)})`;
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
      // Tapered central rachis stem (darker at root, lighter olive toward tip)
      const stemGrad = ctx.createLinearGradient(s * 0.5, s * 0.98, s * 0.5, s * 0.06);
      stemGrad.addColorStop(0, "#27451c");
      stemGrad.addColorStop(1, "#5c8c3a");
      ctx.strokeStyle = stemGrad;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(s * 0.5, s * 0.98);
      ctx.lineTo(s * 0.5, s * 0.06);
      ctx.stroke();
      // ~22 pairs of serrated, pointed pinnae with fine gaps between leaflets
      for (let i = 0; i < 22; i++) {
        const t = i / 21;
        const y = s * (0.92 - t * 0.84);
        const w = (Math.sin(Math.pow(t, 0.72) * Math.PI) * 0.42 + (1 - t) * 0.05) * s;
        const h = (1 - t * 0.48) * 5.2;
        const shade = 0.60 + t * 0.44;
        const rC = Math.round((46 + (i % 14)) * shade);
        const gC = Math.round((96 + (i % 24)) * shade);
        const bC = Math.round((34 + (i % 12)) * shade);
        ctx.fillStyle = `rgb(${rC},${gC},${bC})`;
        for (const dir of [-1, 1]) {
          const tipX = s * 0.5 + dir * w;
          const tipY = y - w * 0.22;
          ctx.beginPath();
          ctx.moveTo(s * 0.5 + dir * 1.5, y - h * 0.65);
          ctx.quadraticCurveTo(s * 0.5 + dir * w * 0.55, tipY - h * 0.45, tipX, tipY);
          ctx.quadraticCurveTo(s * 0.5 + dir * w * 0.48, y + h * 0.35, s * 0.5 + dir * 1.5, y + h * 0.55);
          ctx.closePath();
          ctx.fill();
        }
      }
    });

    textures.grass = genCanvasTex(gl, 256, (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      for (let i = 0; i < 36; i++) {
        const x = s * (0.06 + (i / 36) * 0.88) + ((i % 3) - 1) * 2.5,
          lean = (i % 2 ? 1 : -1) * (10 + (i % 5) * 7),
          h = s * (0.38 + ((i * 7) % 11) * 0.05),
          wBase = 4.4 + (i % 3) * 1.1;
        const grad = ctx.createLinearGradient(x, s, x + lean, s - h);
        grad.addColorStop(
          0,
          `rgb(${44 + (i % 12)},${66 + (i % 14)},${30 + (i % 8)})`,
        );
        grad.addColorStop(
          0.42,
          `rgb(${78 + (i % 18)},${106 + (i % 18)},${42 + (i % 10)})`,
        );
        grad.addColorStop(
          1,
          `rgb(${132 + (i % 24)},${152 + (i % 22)},${62 + (i % 14)})`,
        );
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(x - wBase * 0.5, s);
        ctx.quadraticCurveTo(x + lean * 0.38 - wBase * 0.18, s - h * 0.52, x + lean, s - h);
        ctx.quadraticCurveTo(x + lean * 0.38 + wBase * 0.18, s - h * 0.52, x + wBase * 0.5, s);
        ctx.closePath();
        ctx.fill();
      }
    });

    textures.wildflower = genCanvasTex(gl, 256, (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      // Basal grassy leaves radiating from centered root crown
      for (let i = 0; i < 10; i++) {
        const t = i / 9;
        const bx = s * lerp(0.41, 0.59, t);
        const spread = (t - 0.5) * s * 0.62;
        const h = s * (0.24 + hash2D(i, 17, 701) * 0.22);
        ctx.fillStyle = `rgb(${54 + (i % 18)},${102 + (i % 24)},${42 + (i % 12)})`;
        ctx.beginPath();
        ctx.moveTo(bx - 3.5, s);
        ctx.quadraticCurveTo(bx + spread * 0.45, s - h * 0.55, bx + spread, s - h);
        ctx.quadraticCurveTo(bx + spread * 0.48 + 4, s - h * 0.48, bx + 3.5, s);
        ctx.closePath();
        ctx.fill();
      }
      const palette = [
        ["#fdfcf7", "#f2b830"], // White wildflower (dominant)
        ["#fdfcf7", "#eab308"], // Crisp meadow daisy
        ["#ffe268", "#c88612"], // Sunlit buttercup
        ["#9fd3ff", "#3b76cc"], // Sky alpine bellflower
      ];
      // 7 organically splayed stems with varied heights (0.38..0.90)
      const stems = [
        [0.48, -0.28, 0.52, 0],
        [0.44, -0.18, 0.74, 1],
        [0.50, -0.05, 0.88, 0],
        [0.53, 0.09, 0.80, 2],
        [0.57, 0.22, 0.66, 0],
        [0.42, -0.32, 0.40, 3],
        [0.59, 0.30, 0.46, 1],
      ];
      for (let i = 0; i < stems.length; i++) {
        const [xFrac, splay, hFrac, palIdx] = stems[i];
        const x = s * xFrac;
        const lean = splay * s;
        const h = s * hFrac;
        ctx.strokeStyle = `rgb(${64 + (i * 5) % 18},${114 + (i * 7) % 24},${48 + (i * 3) % 12})`;
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(x, s);
        ctx.quadraticCurveTo(x + lean * 0.42, s - h * 0.52, x + lean, s - h);
        ctx.stroke();
        const bx = x + lean,
          by = s - h;
        const [petal, center] = palette[palIdx];
        const pScale = 0.78 + (i % 3) * 0.16;
        ctx.fillStyle = petal;
        for (let p = 0; p < 5; p++) {
          const a = (p / 5) * Math.PI * 2 + i * 0.65;
          ctx.beginPath();
          ctx.ellipse(
            bx + Math.cos(a) * 6.0 * pScale,
            by + Math.sin(a) * 6.0 * pScale,
            5.2 * pScale,
            3.3 * pScale,
            a,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
        ctx.fillStyle = center;
        ctx.beginPath();
        ctx.arc(bx, by, 3.2 * pScale, 0, Math.PI * 2);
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
        ctx.fillStyle = `rgb(${34 + tier * 4},${78 + tier * 8},${40 + tier * 4})`;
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
      // Forked silver-birch trunk & branches with dark lenticel ticks
      ctx.strokeStyle = "#cfd4cf";
      ctx.lineCap = "round";
      ctx.lineWidth = s * 0.065;
      ctx.beginPath();
      ctx.moveTo(s * 0.5, s);
      ctx.lineTo(s * 0.49, s * 0.46);
      ctx.stroke();
      ctx.lineWidth = s * 0.035;
      ctx.beginPath();
      ctx.moveTo(s * 0.49, s * 0.54);
      ctx.lineTo(s * 0.34, s * 0.34);
      ctx.moveTo(s * 0.49, s * 0.50);
      ctx.lineTo(s * 0.66, s * 0.32);
      ctx.stroke();
      ctx.fillStyle = "#484a48";
      for (let k = 0; k < 6; k++) {
        ctx.fillRect(s * 0.47, s * (0.58 + k * 0.065), s * 0.05, 1.5);
      }
      // ~96 painterly leaf-cluster dabs in 4 organic crown sub-lobes with deeper shadow core
      const lobes = [
        [0.50, 0.23, 0.21, 0.17],
        [0.34, 0.35, 0.19, 0.16],
        [0.66, 0.34, 0.19, 0.16],
        [0.50, 0.39, 0.22, 0.16],
      ];
      const dabs = [];
      for (let i = 0; i < 96; i++) {
        const lobe = lobes[i % lobes.length];
        const a = i * 2.39996;
        const r = Math.sqrt(((i >> 2) + 0.5) / 24);
        const bx = lobe[0] + Math.cos(a) * r * lobe[2];
        const by = lobe[1] + Math.sin(a) * r * lobe[3];
        const rad = s * (0.044 + hash2D(i, 19, 733) * 0.042);
        const coreDist = Math.hypot((bx - 0.5) * 1.1, (by - 0.34) * 1.25);
        const shade = (0.36 - by) * 1.45 + coreDist * 0.35 + (hash2D(i, 37, 739) - 0.5) * 0.28;
        dabs.push({ bx: bx * s, by: by * s, rad, shade, rot: a });
      }
      dabs.sort((u, v) => u.shade - v.shade);
      for (const d of dabs) {
        if (d.shade < -0.04) ctx.fillStyle = "rgba(42, 66, 36, 0.94)";
        else if (d.shade < 0.10) ctx.fillStyle = "rgba(62, 94, 48, 0.92)";
        else if (d.shade < 0.24) ctx.fillStyle = "rgba(86, 118, 60, 0.90)";
        else ctx.fillStyle = "rgba(112, 138, 70, 0.88)";
        ctx.beginPath();
        ctx.ellipse(d.bx, d.by, d.rad * 1.22, d.rad * 0.84, d.rot, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    textures.chalkFace = genCanvasTex(gl, 256, (ctx, s) => {
      // Weathered stone slab base
      ctx.fillStyle = "#6e695d";
      ctx.fillRect(0, 0, s, s);
      // Stone courses & subtle mortar lines
      ctx.strokeStyle = "rgba(42, 39, 34, 0.42)";
      ctx.lineWidth = 2;
      for (let r = 1; r <= 4; r++) {
        const y = (r / 5) * s;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(s, y);
        ctx.stroke();
      }
      for (let i = 0; i < 420; i++) {
        const sx = hash2D(i, 13, 911) * s;
        const sy = hash2D(i, 29, 913) * s;
        const sr = 1.2 + hash2D(i, 41, 917) * 3.2;
        const lum = Math.round(86 + hash2D(i, 53, 919) * 44);
        ctx.fillStyle = `rgba(${lum},${lum - 4},${lum - 11},0.28)`;
        ctx.fillRect(sx, sy, sr, sr);
      }
      // Subtle weathered vignette
      const vig = ctx.createLinearGradient(0, 0, 0, s);
      vig.addColorStop(0, "rgba(32, 38, 28, 0.28)");
      vig.addColorStop(0.15, "rgba(0, 0, 0, 0)");
      vig.addColorStop(0.85, "rgba(0, 0, 0, 0)");
      vig.addColorStop(1, "rgba(28, 34, 24, 0.34)");
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, s, s);

      // Hand-drawn white chalk tally countdown (30 -> 1)
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      const drawTallyGroup = (gx, gy, bars, label) => {
        ctx.save();
        ctx.strokeStyle = "rgba(248, 247, 238, 0.28)";
        ctx.lineWidth = 4.6;
        for (let b = 0; b < Math.min(bars, 4); b++) {
          const bx = gx + b * 10;
          ctx.beginPath();
          ctx.moveTo(bx, gy);
          ctx.lineTo(bx + ((b % 2) - 0.5) * 1.4, gy + 28);
          ctx.stroke();
        }
        if (bars >= 5) {
          ctx.beginPath();
          ctx.moveTo(gx - 5, gy + 24);
          ctx.lineTo(gx + 36, gy + 4);
          ctx.stroke();
        }
        ctx.strokeStyle = "#f5f4ec";
        ctx.lineWidth = 2.6;
        for (let b = 0; b < Math.min(bars, 4); b++) {
          const bx = gx + b * 10;
          ctx.beginPath();
          ctx.moveTo(bx, gy);
          ctx.lineTo(bx + ((b % 2) - 0.5) * 1.4, gy + 28);
          ctx.stroke();
        }
        if (bars >= 5) {
          ctx.beginPath();
          ctx.moveTo(gx - 5, gy + 24);
          ctx.lineTo(gx + 36, gy + 4);
          ctx.stroke();
        }
        ctx.font = "bold 14px ui-monospace, Menlo, sans-serif";
        ctx.fillStyle = "rgba(248, 247, 238, 0.92)";
        ctx.fillText(label, gx + 4, gy + 45);
        ctx.restore();
      };
      drawTallyGroup(24, 34, 5, "30");
      drawTallyGroup(98, 34, 5, "25");
      drawTallyGroup(172, 34, 5, "20");
      drawTallyGroup(24, 108, 5, "15");
      drawTallyGroup(98, 108, 5, "10");
      drawTallyGroup(172, 108, 5, "5");
      // Final countdown marks: 4 -> 1
      ctx.font = "bold 16px ui-monospace, Menlo, sans-serif";
      ctx.fillStyle = "#f5f4ec";
      ctx.fillText("3 · 2 · 1", 26, 206);

      // Small chalk 5-point star & spiral in lower right
      const drawChalkStar = (cx, cy, rOut, rIn) => {
        ctx.save();
        ctx.strokeStyle = "#f5f4ec";
        ctx.lineWidth = 2.3;
        ctx.beginPath();
        for (let p = 0; p < 10; p++) {
          const a = -Math.PI * 0.5 + (p * Math.PI) / 5;
          const r = p % 2 === 0 ? rOut : rIn;
          const px = cx + Math.cos(a) * r;
          const py = cy + Math.sin(a) * r;
          if (p === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
      };
      drawChalkStar(154, 198, 15, 6.5);

      ctx.save();
      ctx.strokeStyle = "#f5f4ec";
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      for (let t = 0; t <= 42; t++) {
        const ang = t * 0.35;
        const rad = 1.5 + t * 0.42;
        const px = 208 + Math.cos(ang) * rad;
        const py = 198 + Math.sin(ang) * rad;
        if (t === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();
    });

    uploadPathMaskTex(gl);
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
      card(cx, cy, cz, w, h, rotY, tilt, aoVal, swVal, aoBase = aoVal * 0.78) {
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
          [-hw, 0, 0, 0, 1, aoBase, 0],
          [hw, 0, 0, 1, 1, aoBase, 0],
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
      angledBox(x0, y0, z0, x1, y1, z1, w, h, ao0, ao1, partId = 0) {
        const dx = x1 - x0,
          dy = y1 - y0,
          dz = z1 - z0;
        const len = Math.hypot(dx, dy, dz);
        if (len < 1e-6) return;
        const fx = dx / len,
          fy = dy / len,
          fz = dz / len;
        // Choose reference axis non-collinear with forward vector F
        const refX = Math.abs(fy) < 0.99 ? 0 : 0;
        const refY = Math.abs(fy) < 0.99 ? 1 : 0;
        const refZ = Math.abs(fy) < 0.99 ? 0 : 1;
        // R = normalize(cross(ref, F))
        let rx = refY * fz - refZ * fy;
        let ry = refZ * fx - refX * fz;
        let rz = refX * fy - refY * fx;
        const rInv = 1 / (Math.hypot(rx, ry, rz) || 1);
        rx *= rInv;
        ry *= rInv;
        rz *= rInv;
        // U = cross(F, R) -> right-handed basis (R x U = +F)
        const ux = fy * rz - fz * ry;
        const uy = fz * rx - fx * rz;
        const uz = fx * ry - fy * rx;
        const hw = w * 0.5,
          hh = h * 0.5;
        const c = (px, py, pz, sr, su) => [
          px + sr * hw * rx + su * hh * ux,
          py + sr * hw * ry + su * hh * uy,
          pz + sr * hw * rz + su * hh * uz,
        ];
        // 8 corners: 0..3 at P0, 4..7 at P1
        const pts = [
          c(x0, y0, z0, -1, -1),
          c(x0, y0, z0, 1, -1),
          c(x0, y0, z0, 1, 1),
          c(x0, y0, z0, -1, 1),
          c(x1, y1, z1, -1, -1),
          c(x1, y1, z1, 1, -1),
          c(x1, y1, z1, 1, 1),
          c(x1, y1, z1, -1, 1),
        ];
        const vLen = Math.max(1, len);
        // 6 outward-facing CCW quads: [n, i0, i1, i2, i3, ao0..3, uvs]
        const quads = [
          [[ux, uy, uz], 3, 2, 6, 7, ao0, ao0, ao1, ao1, [0, 0], [1, 0], [1, vLen], [0, vLen]],
          [[-ux, -uy, -uz], 1, 0, 4, 5, ao0, ao0, ao1, ao1, [0, 0], [1, 0], [1, vLen], [0, vLen]],
          [[rx, ry, rz], 2, 1, 5, 6, ao0, ao0, ao1, ao1, [0, 0], [1, 0], [1, vLen], [0, vLen]],
          [[-rx, -ry, -rz], 0, 3, 7, 4, ao0, ao0, ao1, ao1, [0, 0], [1, 0], [1, vLen], [0, vLen]],
          [[-fx, -fy, -fz], 0, 1, 2, 3, ao0, ao0, ao0, ao0, [0, 1], [1, 1], [1, 0], [0, 0]],
          [[fx, fy, fz], 5, 4, 7, 6, ao1, ao1, ao1, ao1, [0, 1], [1, 1], [1, 0], [0, 0]],
        ];
        for (const q of quads) {
          const base = pos.length / 3;
          const n = q[0];
          for (let i = 0; i < 4; i++) {
            const p = pts[q[1 + i]];
            const uvq = q[9 + i];
            addV(
              p[0],
              p[1],
              p[2],
              n[0],
              n[1],
              n[2],
              uvq[0],
              uvq[1],
              q[5 + i],
              partId,
            );
          }
          idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
      },
      roof(cx, cy, cz, w, h, d, partId = -1, wallW = 0, wallD = 0, gablePartId = 0) {
        const hw = w * 0.5,
          hd = d * 0.5,
          t = 0.14;
        const addTri = (a, b, c, nx, ny, nz, pId = partId, aoBase = 0.8) => {
          const base = pos.length / 3;
          addV(cx + a[0], cy + a[1], cz + a[2], nx, ny, nz, 0, 1, aoBase, pId);
          addV(cx + b[0], cy + b[1], cz + b[2], nx, ny, nz, 1, 1, aoBase, pId);
          addV(
            cx + c[0],
            cy + c[1],
            cz + c[2],
            nx,
            ny,
            nz,
            0.5,
            0,
            Math.min(1.0, aoBase + 0.15),
            pId,
          );
          idx.push(base, base + 1, base + 2);
        };
        const addQ = (a, b, c, d2, nx, ny, nz, pId = partId, aoBot = 0.82, aoTop = 1.0) => {
          const base = pos.length / 3;
          addV(cx + a[0], cy + a[1], cz + a[2], nx, ny, nz, 0, 1, aoBot, pId);
          addV(cx + b[0], cy + b[1], cz + b[2], nx, ny, nz, 1, 1, aoBot, pId);
          addV(cx + c[0], cy + c[1], cz + c[2], nx, ny, nz, 1, 0, aoTop, pId);
          addV(
            cx + d2[0],
            cy + d2[1],
            cz + d2[2],
            nx,
            ny,
            nz,
            0,
            0,
            aoTop,
            pId,
          );
          idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
        };
        // Top roof slopes
        const ny = hd / Math.hypot(h, hd),
          nz = h / Math.hypot(h, hd);
        addQ([-hw, 0, hd], [hw, 0, hd], [hw, h, 0], [-hw, h, 0], 0, ny, nz);
        addQ([hw, 0, -hd], [-hw, 0, -hd], [-hw, h, 0], [hw, h, 0], 0, ny, -nz);
        // Underside soffits (visible from below so overhanging eaves never vanish)
        addQ([hw, -t, hd], [-hw, -t, hd], [-hw, h - t, 0], [hw, h - t, 0], 0, -ny, -nz, -3, 0.55, 0.72);
        addQ([-hw, -t, -hd], [hw, -t, -hd], [hw, h - t, 0], [-hw, h - t, 0], 0, -ny, nz, -3, 0.55, 0.72);
        // Eaves fascia boards (front & back)
        addQ([-hw, -t, hd], [hw, -t, hd], [hw, 0, hd], [-hw, 0, hd], 0, 0, 1, -3, 0.68, 0.85);
        addQ([hw, -t, -hd], [-hw, -t, -hd], [-hw, 0, -hd], [hw, 0, -hd], 0, 0, -1, -3, 0.68, 0.85);
        // Gable bargeboards (left & right roof thickness)
        addQ([-hw, -t, -hd], [-hw, -t, hd], [-hw, 0, hd], [-hw, 0, -hd], -1, 0, 0, -3, 0.65, 0.82);
        addQ([hw, -t, hd], [hw, -t, -hd], [hw, 0, -hd], [hw, 0, hd], 1, 0, 0, -3, 0.65, 0.82);
        addQ([-hw, 0, hd], [-hw, -t, hd], [-hw, h - t, 0], [-hw, h, 0], -1, 0, 0, -3, 0.7, 0.88);
        addQ([-hw, -t, -hd], [-hw, 0, -hd], [-hw, h, 0], [-hw, h - t, 0], -1, 0, 0, -3, 0.7, 0.88);
        addQ([hw, -t, hd], [hw, 0, hd], [hw, h, 0], [hw, h - t, 0], 1, 0, 0, -3, 0.7, 0.88);
        addQ([hw, 0, -hd], [hw, -t, -hd], [hw, h - t, 0], [hw, h, 0], 1, 0, 0, -3, 0.7, 0.88);
        // Solid gable walls flush with building walls
        if (wallW > 0 && wallD > 0) {
          const gx = wallW * 0.5 - 0.01;
          const gz = wallD * 0.5;
          const eaveWallY = h * (1 - gz / hd) - t * 0.45;
          const ridgeY = h - t * 0.45;
          // Left (-X) gable: lower quad + upper triangle
          addQ([-gx, -0.02, -gz], [-gx, -0.02, gz], [-gx, eaveWallY, gz], [-gx, eaveWallY, -gz], -1, 0, 0, gablePartId, 0.78, 0.86);
          addTri([-gx, eaveWallY, -gz], [-gx, eaveWallY, gz], [-gx, ridgeY, 0], -1, 0, 0, gablePartId, 0.84);
          // Right (+X) gable: lower quad + upper triangle
          addQ([gx, -0.02, gz], [gx, -0.02, -gz], [gx, eaveWallY, -gz], [gx, eaveWallY, gz], 1, 0, 0, gablePartId, 0.78, 0.86);
          addTri([gx, eaveWallY, gz], [gx, eaveWallY, -gz], [gx, ridgeY, 0], 1, 0, 0, gablePartId, 0.84);
        }
      },
      // Angular fractured limestone/basalt boulder (subdivided icosahedron + cleavage planes, zero polar pinch)
      facetedRock(r) {
        const phi = (1 + Math.sqrt(5)) * 0.5;
        const rawV = [
          [-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0],
          [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi],
          [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1],
        ].map((v) => {
          const l = Math.hypot(v[0], v[1], v[2]);
          return [v[0] / l, v[1] / l, v[2] / l];
        });
        let tris = [
          [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
          [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
          [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
          [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
        ];
        const midCache = new Map();
        const getMid = (a, b) => {
          const k = a < b ? `${a}_${b}` : `${b}_${a}`;
          if (midCache.has(k)) return midCache.get(k);
          const va = rawV[a], vb = rawV[b];
          const mx = va[0] + vb[0], my = va[1] + vb[1], mz = va[2] + vb[2];
          const ml = Math.hypot(mx, my, mz);
          const id = rawV.length;
          rawV.push([mx / ml, my / ml, mz / ml]);
          midCache.set(k, id);
          return id;
        };
        const sub = [];
        for (const [a, b, c] of tris) {
          const ab = getMid(a, b), bc = getMid(b, c), ca = getMid(c, a);
          sub.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
        }
        tris = sub;

        // 6 deterministic cleavage planes + slight base flattening
        const planes = [
          [0.72, 0.56, 0.41, 0.78],
          [-0.68, 0.48, -0.55, 0.76],
          [0.24, 0.92, -0.31, 0.74],
          [-0.44, -0.26, 0.86, 0.80],
          [0.84, -0.30, -0.45, 0.79],
          [-0.86, 0.22, 0.46, 0.77],
        ];
        const pts = rawV.map(([nx, ny, nz]) => {
          const ridge = 1.0 - Math.abs(Math.sin(nx * 2.9 + nz * 2.1) * Math.cos(ny * 2.4));
          let rad = r * (0.86 + ridge * 0.16);
          let vx = nx * rad, vy = ny * rad * 0.74, vz = nz * rad;
          for (const [px, py, pz, dist] of planes) {
            const d = vx * px + vy * py + vz * pz - dist * r;
            if (d > 0) {
              vx -= px * d * 0.82;
              vy -= py * d * 0.82;
              vz -= pz * d * 0.82;
            }
          }
          if (vy < -r * 0.42) vy = -r * 0.42 + (vy + r * 0.42) * 0.28;
          return [vx, vy + r * 0.34, vz];
        });

        const smoothN = pts.map(() => [0, 0, 0]);
        const faceN = [];
        for (const [ia, ib, ic] of tris) {
          const a = pts[ia], b = pts[ib], c = pts[ic];
          const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
          const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
          const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
          const fl = Math.hypot(nx, ny, nz) || 1;
          faceN.push([nx / fl, ny / fl, nz / fl]);
          for (const k of [ia, ib, ic]) {
            smoothN[k][0] += nx; smoothN[k][1] += ny; smoothN[k][2] += nz;
          }
        }
        for (let t = 0; t < tris.length; t++) {
          const fn = faceN[t];
          const base = pos.length / 3;
          for (const k of tris[t]) {
            const p = pts[k], sn = smoothN[k];
            const sl = Math.hypot(sn[0], sn[1], sn[2]) || 1;
            const nx = lerp(sn[0] / sl, fn[0], 0.72);
            const ny = lerp(sn[1] / sl, fn[1], 0.72);
            const nz = lerp(sn[2] / sl, fn[2], 0.72);
            const nl = Math.hypot(nx, ny, nz) || 1;
            const ax = Math.abs(fn[0]), ay = Math.abs(fn[1]), az = Math.abs(fn[2]);
            const u = ay >= ax && ay >= az ? p[0] * 0.65 : ax > az ? p[2] * 0.65 : p[0] * 0.65;
            const v = ay >= ax && ay >= az ? p[2] * 0.65 : p[1] * 0.65;
            const aoV = 0.45 + 0.55 * clamp((p[1] / (r * 1.1)) * 0.7 + Math.max(0, ny / nl) * 0.3, 0, 1);
            addV(p[0], p[1], p[2], nx / nl, ny / nl, nz / nl, u, v, aoV, 0);
          }
          idx.push(base, base + 1, base + 2);
        }
      },
      facetedRockAt(cx, cy, cz, rx, ry, rz, yaw, seed, partId = 0) {
        const seg = 10,
          rings = 7;
        const pts = [],
          norms = [],
          uvs = [],
          aos = [];
        const cyaw = Math.cos(yaw),
          syaw = Math.sin(yaw);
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
              Math.abs(
                Math.sin(nx * 2.8 + nz * 2.4 + seed * 3.1) *
                  Math.cos(ny * 2.6 + seed * 1.7),
              );
            const ridge2 =
              1.0 -
              Math.abs(Math.cos(nx * 4.7 - ny * 3.5 + nz * 3.2 + seed * 5.3));
            const shape = 0.72 + ridge1 * 0.22 + ridge2 * 0.12;
            const lx = nx * rx * shape,
              ly = ny * ry * shape,
              lz = nz * rz * shape;
            const wx = lx * cyaw - lz * syaw + cx;
            const wy = ly + cy;
            const wz = lx * syaw + lz * cyaw + cz;
            pts.push([wx, wy, wz]);
            norms.push([0, 0, 0]);
            uvs.push([u * 2, v * 2]);
            aos.push(0.45 + 0.55 * Math.max(0, ny));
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
            partId,
          );
        }
      },
      ellipsoid(cx, cy, cz, rx, ry, rz, seg = 10, rings = 7, partId = 0) {
        const base = pos.length / 3;
        const stride = seg + 1;
        for (let j = 0; j <= rings; j++) {
          const v = j / rings;
          const phi = v * Math.PI;
          const sp = Math.sin(phi), cp = Math.cos(phi);
          for (let i = 0; i <= seg; i++) {
            const u = i / seg;
            const th = u * Math.PI * 2;
            const nx = sp * Math.cos(th), ny = cp, nz = sp * Math.sin(th);
            const gnx = nx / (rx || 1), gny = ny / (ry || 1), gnz = nz / (rz || 1);
            const inv = 1 / (Math.hypot(gnx, gny, gnz) || 1);
            addV(
              cx + nx * rx,
              cy + ny * ry,
              cz + nz * rz,
              gnx * inv,
              gny * inv,
              gnz * inv,
              u,
              v,
              0.55 + 0.45 * Math.max(0, ny),
              partId,
            );
          }
        }
        for (let j = 0; j < rings; j++) {
          for (let i = 0; i < seg; i++) {
            const a = base + j * stride + i, b = a + stride;
            if (j > 0) idx.push(a, a + 1, b);
            if (j < rings - 1) idx.push(a + 1, b + 1, b);
          }
        }
      },
      hexCrystal(cx, cy, cz, rBase, rTip, height, tiltX, tiltZ, yaw, partId = 0) {
        const cY = Math.cos(yaw), sY = Math.sin(yaw);
        const cX = Math.cos(tiltX), sX = Math.sin(tiltX);
        const cZ = Math.cos(tiltZ), sZ = Math.sin(tiltZ);
        const xf = (lx, ly, lz) => {
          // Z tilt, X tilt, then Y yaw
          const x1 = lx * cZ - ly * sZ, y1 = lx * sZ + ly * cZ, z1 = lz;
          const x2 = x1, y2 = y1 * cX - z1 * sX, z2 = y1 * sX + z1 * cX;
          return [cx + x2 * cY - z2 * sY, cy + y2, cz + x2 * sY + z2 * cY];
        };
        const shaftH = height * 0.72;
        const bot = [], top = [];
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          bot.push(xf(Math.cos(a) * rBase, 0, Math.sin(a) * rBase));
          top.push(xf(Math.cos(a) * rTip, shaftH, Math.sin(a) * rTip));
        }
        const apex = xf(0, height, 0);
        const addFace = (ptsList, aoVals) => {
          const p0 = ptsList[0], p1 = ptsList[1], p2 = ptsList[2];
          const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
          const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
          const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
          const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
          const base = pos.length / 3;
          for (let k = 0; k < ptsList.length; k++) {
            const p = ptsList[k];
            addV(p[0], p[1], p[2], nx * inv, ny * inv, nz * inv, k / ptsList.length, k < 2 ? 1 : 0, aoVals[k], partId);
          }
          if (ptsList.length === 3) {
            idx.push(base, base + 1, base + 2);
          } else {
            idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
          }
        };
        for (let i = 0; i < 6; i++) {
          const j = (i + 1) % 6;
          addFace([bot[j], bot[i], top[i], top[j]], [0.62, 0.62, 0.88, 0.88]);
          addFace([top[j], top[i], apex], [0.88, 0.88, 1.0]);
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
        rad = 1.75 - tier * 0.14,
        n = 6 - Math.floor(tier * 0.32);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + tier * 0.92;
        b.curvedCard(
          Math.cos(a) * 0.12,
          y,
          Math.sin(a) * 0.12,
          rad * 1.28,
          rad * 1.38,
          a,
          1.12 + tier * 0.022,
          0.34,
          0.22,
          0.54 + tier * 0.05,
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

    // Faceted Granite Boulder & Organic Hearth Ring (10 stones + ash bed + crossed logs)
    b = makeBuilder(gl);
    b.facetedRock(1.18);
    meshes.boulder = b.build();
    b = makeBuilder(gl);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + (hash2D(i, 19, 301) - 0.5) * 0.22;
      const rad = 0.8 + hash2D(i, 31, 307) * 0.12;
      const rx = 0.24 + hash2D(i, 43, 311) * 0.1;
      const ry = 0.14 + hash2D(i, 53, 313) * 0.07;
      const rz = 0.2 + hash2D(i, 61, 317) * 0.1;
      const yaw = a + hash2D(i, 71, 331) * 1.4;
      b.facetedRockAt(
        Math.cos(a) * rad,
        0.04,
        Math.sin(a) * rad,
        rx,
        ry,
        rz,
        yaw,
        i * 1.73 + 0.5,
        0,
      );
    }
    b.facetedRockAt(0, -0.02, 0, 0.78, 0.12, 0.78, 0.4, 41.2, -1); // Cold ash bed
    b.angledBox(-0.46, 0.05, -0.24, 0.48, 0.2, 0.28, 0.12, 0.11, 0.45, 0.78, -2); // Charred log 1
    b.angledBox(-0.34, 0.06, 0.36, 0.38, 0.24, -0.34, 0.11, 0.11, 0.45, 0.78, -2); // Charred log 2
    b.angledBox(0.42, 0.05, -0.32, -0.38, 0.22, 0.24, 0.11, 0.1, 0.45, 0.78, -2); // Charred log 3
    b.angledBox(-0.1, 0.07, -0.44, 0.14, 0.26, 0.42, 0.1, 0.1, 0.48, 0.8, -2); // Charred log 4
    meshes.campfire = b.build();

    // Splayed Fern Fronds (2 concentric arching rings) & Ground-Blended Grass/Wildflower Cards
    b = makeBuilder(gl);
    for (let i = 0; i < 4; i++)
      b.curvedCard(
        0,
        -0.04,
        0,
        0.38,
        0.62,
        (i * Math.PI) / 2 + 0.35,
        0.44,
        0.28,
        0.16,
        0.72,
        0.55,
      );
    for (let i = 0; i < 6; i++)
      b.curvedCard(
        0,
        -0.04,
        0,
        0.48,
        0.84,
        (i * Math.PI) / 3,
        0.62,
        0.34,
        0.18,
        0.82,
        0.65,
      );
    meshes.fern = b.build();
    b = makeBuilder(gl);
    for (let i = 0; i < 4; i++)
      b.curvedCard(
        0,
        0,
        0,
        1.32,
        0.68,
        (i * Math.PI) / 4 + 0.18,
        0.38,
        0.22,
        0.16,
        0.78,
        0.70,
      );
    meshes.grass = b.build();

    b = makeBuilder(gl);
    for (let i = 0; i < 3; i++)
      b.curvedCard(0, 0, 0, 0.96, 0.88, (i * Math.PI) / 3 + 0.2, 0.28, 0.22, 0.14, 0.88, 0.78);
    meshes.wildflower = b.build();

    const buildImpostor = (w, h) => {
      const ib = makeBuilder(gl);
      for (let i = 0; i < 2; i++)
        ib.card(0, 0, 0, w, h, i * Math.PI * 0.5 + 0.3, 0.0, 0.72, 0.35, 0.42);
      return ib.build();
    };
    meshes.coniferImpostor = buildImpostor(3.4, 12.6);
    meshes.decidImpostor = buildImpostor(6.8, 11.4);

    // Cottage Body (Deep Grounded Stone Plinth to y=-3.2, Walls, Corner Timbers, Overhanging Roof, Chimney Cap, Door Frame)
    b = makeBuilder(gl);
    b.box(0, -1.35, 0, 4.95, 3.7, 3.95, 0.42, 0.72, -2); // Deep stone plinth (embeds down to y=-3.2)
    b.box(0, 1.75, 0, 4.6, 2.65, 3.6, 0.65, 0.95, 0); // Plaster walls
    // Corner & center timber posts + wall-plate beam
    for (const sx of [-2.28, 2.28])
      for (const sz of [-1.78, 1.78]) {
        b.box(sx, 1.75, sz, 0.22, 2.68, 0.22, 0.55, 0.82, -3);
      }
    for (const sz of [-1.78, 1.78])
      b.box(0, 2.98, sz, 4.66, 0.16, 0.2, 0.56, 0.84, -3);
    b.roof(0, 3.04, 0, 5.55, 2.28, 4.55, -1, 4.6, 3.6, 0); // Overhanging eaves + solid gables
    b.box(1.35, 4.2, 0.65, 0.76, 2.1, 0.76, 0.48, 0.7, -2); // Chimney
    b.box(1.35, 5.28, 0.65, 0.92, 0.14, 0.92, 0.52, 0.76, -2); // Chimney cap
    b.box(0, 1.18, 1.83, 1.12, 1.88, 0.1, 0.52, 0.76, -3); // Door frame
    b.box(0, 1.14, 1.86, 0.9, 1.72, 0.1, 0.6, 0.82, -3); // Oak door
    // Window frames, mullions & sills
    for (const wx of [-1.35, 1.35]) {
      for (const wz of [1.85, -1.85]) {
        const sgn = wz > 0 ? 1 : -1;
        b.box(wx, 1.85, wz + sgn * 0.015, 0.06, 0.78, 0.05, 0.5, 0.75, -3);
        b.box(wx, 1.85, wz + sgn * 0.015, 0.78, 0.06, 0.05, 0.5, 0.75, -3);
        b.box(wx, 2.26, wz + sgn * 0.01, 0.9, 0.08, 0.1, 0.52, 0.76, -3);
        b.box(wx, 1.44, wz + sgn * 0.01, 0.9, 0.09, 0.13, 0.52, 0.76, -3);
        b.box(wx - 0.42, 1.85, wz + sgn * 0.01, 0.07, 0.84, 0.09, 0.52, 0.76, -3);
        b.box(wx + 0.42, 1.85, wz + sgn * 0.01, 0.07, 0.84, 0.09, 0.52, 0.76, -3);
      }
    }
    // Yard props: grounded low stone bench/wall & stacked firewood pile near door
    b.box(-1.35, -0.15, 2.22, 1.15, 0.96, 0.56, 0.45, 0.68, -2);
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

    // Waystone Sanctuary: Broad Stepped Dais + Tapered Shaft + Twin Cleft Tuning-Fork Pylons + Levitating Crystal
    b = makeBuilder(gl);
    b.box(0, -0.18, 0, 4.4, 0.84, 4.4, 0.46, 0.74, -2); // Grounded stone plaza dais
    b.box(0, 0.36, 0, 2.75, 0.32, 2.6, 0.54, 0.82, -2); // Middle plinth
    b.box(0, 0.66, 0, 1.85, 0.3, 1.75, 0.62, 0.88); // Inner pedestal
    b.taperedBox(0, 2.25, 0, 1.38, 1.15, 1.08, 0.92, 2.9, 0.66, 0.94); // Central monolith shaft
    b.box(0, 3.68, 0, 1.24, 0.24, 1.04, 0.72, 0.92); // Shoulder collar
    // Twin cleft pylons framing the levitating resonance crystal
    b.taperedBox(-0.44, 5.05, 0, 0.42, 0.74, 0.24, 0.5, 2.65, 0.76, 1.0);
    b.taperedBox(0.44, 5.05, 0, 0.42, 0.74, 0.24, 0.5, 2.65, 0.76, 1.0);
    // Corner dais marker stones
    for (const sx of [-1.85, 1.85])
      for (const sz of [-1.85, 1.85])
        b.box(sx, 0.36, sz, 0.42, 0.36, 0.42, 0.52, 0.78, -2);
    meshes.waystoneBody = b.build();

    b = makeBuilder(gl);
    b.box(0, 2.72, 0, 1.28, 0.22, 1.08, 1, 1); // Waist rune band
    b.box(-0.26, 4.75, 0, 0.08, 1.55, 0.22, 1, 1); // Inner left rune channel
    b.box(0.26, 4.75, 0, 0.08, 1.55, 0.22, 1, 1); // Inner right rune channel
    // Floating double-ended resonance crystal inside the cleft (y = 5.25)
    b.hexCrystal(0, 5.2, 0, 0.2, 0.02, 0.58, 0, 0, 0.4);
    b.hexCrystal(0, 5.2, 0, 0.2, 0.02, 0.58, Math.PI, 0, 0.4);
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

    // Act 1: The Arbor Shelter (Open-Front Stone Shed, Deep Foundation, Swung Timber Door & River Stone Prop)
    b = makeBuilder(gl);
    b.box(0, -1.43, 0, 4.1, 3.54, 3.6, 0.4, 0.72, -2); // Deep stone plinth (embeds down to y=-3.2)
    b.box(0, 1.48, -1.65, 3.8, 2.35, 0.28, 0.64, 0.94, 0); // Back wall
    b.box(-1.76, 1.48, 0, 0.28, 2.35, 3.3, 0.64, 0.94, 0); // Left wall
    b.box(1.76, 1.48, 0, 0.28, 2.35, 3.3, 0.64, 0.94, 0); // Right wall
    b.box(-1.05, 1.48, 1.56, 1.45, 2.35, 0.24, 0.64, 0.94, 0); // Front left wall
    b.box(1.18, 1.48, 1.56, 1.18, 2.35, 0.24, 0.64, 0.94, 0); // Front right wall
    b.box(0.06, 2.35, 1.56, 1.35, 0.6, 0.26, 0.64, 0.94, 0); // Door lintel wall
    for (const sx of [-1.8, 1.8])
      for (const sz of [-1.62, 1.62])
        b.box(sx, 1.48, sz, 0.18, 2.4, 0.18, 0.55, 0.82, -3); // Timber corner posts
    b.box(0.08, 1.25, 1.62, 1.12, 1.9, 0.12, 0.52, 0.76, -3); // Door frame
    b.box(0.88, 1.18, 2.02, 0.12, 1.78, 0.95, 0.58, 0.82, -3); // Door swung open outward
    b.box(0.74, 0.22, 2.42, 0.34, 0.26, 0.34, 0.55, 0.78, -2); // Smooth river stone doorstop
    b.roof(0, 2.66, 0, 4.55, 1.45, 4.15, -1, 3.8, 3.3, 0); // Terracotta gable roof
    meshes.arborShelter = b.build();

    // Act 1: The Old Glasshouse (Arched/Pitched Timber Conservatory Ribs, Deep Stone Curbs, Seed-Bed & Brass Tin)
    b = makeBuilder(gl);
    b.box(-2.7, -0.64, 0, 0.36, 2.72, 5.4, 0.42, 0.74, -2); // Left low stone wall
    b.box(2.7, -0.64, 0, 0.36, 2.72, 5.4, 0.42, 0.74, -2); // Right low stone wall
    b.box(0, -0.64, -2.55, 5.4, 2.72, 0.36, 0.42, 0.74, -2); // Back low stone wall
    b.box(-1.6, -0.64, 2.55, 2.2, 2.72, 0.36, 0.42, 0.74, -2); // Front left stone curb
    b.box(1.6, -0.64, 2.55, 2.2, 2.72, 0.36, 0.42, 0.74, -2); // Front right stone curb
    for (let z = -2.4; z <= 2.45; z += 1.2) {
      b.box(-2.7, 1.66, z, 0.16, 2.02, 0.16, 0.56, 0.84, -3); // Left wall post
      b.box(2.7, 1.66, z, 0.16, 2.02, 0.16, 0.56, 0.84, -3); // Right wall post
      b.angledBox(-2.7, 2.18, z, -2.12, 2.68, z, 0.1, 0.12, 0.68, 0.84, -3); // Left knee brace
      b.angledBox(2.7, 2.18, z, 2.12, 2.68, z, 0.1, 0.12, 0.68, 0.84, -3); // Right knee brace
      b.angledBox(-2.7, 2.62, z, -1.52, 3.68, z, 0.14, 0.16, 0.76, 0.9, -3); // Left lower rafter
      b.angledBox(2.7, 2.62, z, 1.52, 3.68, z, 0.14, 0.16, 0.76, 0.9, -3); // Right lower rafter
      b.angledBox(-1.52, 3.68, z, 0.0, 4.35, z, 0.14, 0.16, 0.86, 0.98, -3); // Left upper rafter
      b.angledBox(1.52, 3.68, z, 0.0, 4.35, z, 0.14, 0.16, 0.86, 0.98, -3); // Right upper rafter
      b.angledBox(-1.52, 3.6, z, 1.52, 3.6, z, 0.11, 0.12, 0.82, 0.82, -3); // Collar tie-beam
    }
    b.box(-2.7, 2.64, 0, 0.14, 0.14, 5.05, 0.72, 0.88, -3); // Left eaves purlin
    b.box(2.7, 2.64, 0, 0.14, 0.14, 5.05, 0.72, 0.88, -3); // Right eaves purlin
    b.box(-1.52, 3.68, 0, 0.12, 0.12, 5.05, 0.82, 0.94, -3); // Left mid-arch purlin
    b.box(1.52, 3.68, 0, 0.12, 0.12, 5.05, 0.82, 0.94, -3); // Right mid-arch purlin
    b.box(0, 4.35, 0, 0.18, 0.18, 5.15, 0.88, 1.0, -3); // Ridge beam
    b.box(-0.95, 2.25, -2.52, 0.1, 3.0, 0.1, 0.62, 0.88, -3); // Back gable mullion L
    b.box(0.95, 2.25, -2.52, 0.1, 3.0, 0.1, 0.62, 0.88, -3); // Back gable mullion R
    b.box(0, 0.42, -0.35, 1.8, 0.84, 2.6, 0.52, 0.78, -2); // Central stone seed bed
    b.box(0.28, 0.92, 0.25, 0.44, 0.2, 0.32, 0.82, 0.96, -1); // Waterproof brass tin
    meshes.glasshouse = b.build();

    // Act 1: Relay I — The Chalk Wall (Curved Retaining Wall, Tally Face, Cairn, Blue Marble & Painted Stones)
    b = makeBuilder(gl);
    for (let i = -2; i <= 2; i++) {
      const x = i * 1.42;
      const z = -Math.abs(i) * 0.28;
      b.box(x, 0.92, z, 1.48, 1.85, 0.58, 0.5, 0.82, -2); // Dry-stone retaining wall segment
      b.box(x, 1.88, z, 1.54, 0.16, 0.68, 0.78, 0.94, -2); // Coping cap
    }
    b.box(0, 1.05, 0.32, 3.85, 1.38, 0.08, 0.65, 0.92, 0); // Chalk-marked wall face (+Z)
    // Stacked 4-tier stone cairn beside the wall (3rd flat stone has exposed front-left ledge for Sera's marble)
    for (let tier = 0; tier < 4; tier++) {
      const sz = 0.74 - tier * 0.14;
      const cx = tier === 3 ? 2.61 : 2.55;
      const cz = tier === 3 ? 0.89 : 0.95;
      b.box(cx, 0.18 + tier * 0.25, cz, sz, 0.24, sz * 0.9, 0.55 + tier * 0.1, 0.85, -2);
    }
    // Sera's glossy blue glass marble resting visibly on the 3rd flat stone (tier 2 top = 0.80)
    b.ellipsoid(2.42, 0.865, 1.08, 0.068, 0.068, 0.068, 10, 7, -1);
    // Ring of painted stones around the base
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      b.box(
        Math.cos(a) * 1.55,
        0.1,
        1.55 + Math.sin(a) * 1.15,
        0.28,
        0.18,
        0.24,
        0.55,
        0.75,
        -3,
      );
    }
    meshes.chalkWall = b.build();

    // Act 1: Relay II — The Aqueduct Arch (Elevated Stone Channel Junction Framing Waystone I)
    b = makeBuilder(gl);
    b.box(-2.2, 1.9, 0, 1.1, 3.85, 1.35, 0.48, 0.82, -2); // Left stone pier
    b.box(2.2, 1.9, 0, 1.1, 3.85, 1.35, 0.48, 0.82, -2); // Right stone pier
    b.box(-2.2, 0.22, 0, 1.45, 0.44, 1.7, 0.44, 0.68, -2); // Left pier plinth
    b.box(2.2, 0.22, 0, 1.45, 0.44, 1.7, 0.44, 0.68, -2); // Right pier plinth
    b.box(-1.35, 3.72, 0, 1.25, 0.75, 1.25, 0.72, 0.88, -2); // Left arch haunch
    b.box(1.35, 3.72, 0, 1.25, 0.75, 1.25, 0.72, 0.88, -2); // Right arch haunch
    b.box(0, 4.18, 0, 2.4, 0.78, 1.28, 0.78, 0.94, -2); // Keystone crown
    b.box(0, 4.72, 0, 6.2, 0.32, 1.48, 0.82, 0.96, -2); // Elevated aqueduct floor
    b.box(0, 5.05, -0.58, 6.2, 0.48, 0.28, 0.86, 1.0, -2); // North channel parapet
    b.box(0, 5.05, 0.58, 6.2, 0.48, 0.28, 0.86, 1.0, -2); // South channel parapet
    meshes.aqueductArch = b.build();

    // Singing Stone: Distinct Acoustic Stone Arch / Hollowed Menhir with Suspended Chime Core
    b = makeBuilder(gl);
    b.box(0, 0.05, 0, 1.98, 0.8, 1.15, 0.48, 0.76, -2); // Grounded stone threshold
    b.angledBox(-0.66, 0.42, 0, -0.48, 2.28, 0, 0.42, 0.56, 0.62, 0.9); // Left leaning pillar
    b.angledBox(0.66, 0.42, 0, 0.48, 2.28, 0, 0.42, 0.56, 0.62, 0.9); // Right leaning pillar
    b.taperedBox(0, 2.5, 0, 1.42, 0.66, 0.92, 0.5, 0.56, 0.74, 0.98); // Sculpted acoustic lintel crown
    meshes.relayBody = b.build();

    b = makeBuilder(gl);
    b.box(0, 2.52, 0, 0.72, 0.16, 0.62, 1, 1); // Lintel crest inlay
    b.box(0, 1.48, 0, 0.05, 1.56, 0.05, 1, 1); // Vertical chime suspension rod
    // Suspended diamond resonance chime inside open arch hollow (y = 1.48)
    b.hexCrystal(0, 1.48, 0, 0.22, 0.02, 0.42, 0, 0, 0.25);
    b.hexCrystal(0, 1.48, 0, 0.22, 0.02, 0.42, Math.PI, 0, 0.25);
    meshes.relayRune = b.build();

    // Act 1: Single Irregular Weathered Stepping Stone (natural trail tread, not a boxy rail)
    b = makeBuilder(gl);
    b.taperedBox(0.0, 0.055, 0.0, 0.76, 0.62, 0.56, 0.44, 0.11, 0.5, 0.84, -2);
    b.box(0.02, 0.112, 0.0, 0.12, 0.012, 0.36, 0.55, 0.86, 0);
    meshes.conduit = b.build();

    // Grounded 2-Tier Domed Coastal & Woodland Shrub (lower skirt + upper dome)
    b = makeBuilder(gl);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.4;
      b.curvedCard(
        Math.cos(a) * 0.10,
        -0.08,
        Math.sin(a) * 0.10,
        0.86,
        0.72,
        a,
        0.58,
        0.22,
        0.18,
        0.54 + (i % 2) * 0.10,
        0.24,
      );
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.78;
      b.curvedCard(
        Math.cos(a) * 0.06,
        0.10,
        Math.sin(a) * 0.06,
        0.76,
        0.64,
        a,
        0.36,
        0.20,
        0.16,
        0.74 + (i % 2) * 0.10,
        0.38,
      );
    }
    meshes.shrub = b.build();

    // Mossy Fallen Timber Log + Broken Branch Stub
    b = makeBuilder(gl);
    b.angledBox(-1.45, 0.16, -0.1, 1.55, 0.22, 0.12, 0.26, 0.26, 0.54, 0.88, 0);
    b.angledBox(0.45, 0.22, 0.05, 1.05, 0.56, 0.44, 0.11, 0.11, 0.66, 0.92, 0);
    meshes.fallenLog = b.build();

    // Shoreline Reeds & Cattails (graceful swaying cluster)
    b = makeBuilder(gl);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.25;
      const rad = 0.08 + (i % 2) * 0.14;
      const bx = Math.cos(a) * rad,
        bz = Math.sin(a) * rad;
      const tx = bx * 2.4,
        tz = bz * 2.4;
      const h = 0.95 + (i % 3) * 0.24;
      b.angledBox(bx, 0.0, bz, tx, h, tz, 0.028, 0.028, 0.55, 0.92, -1, 0.65);
      if (i % 2 === 0) {
        b.taperedBox(tx * 0.82, h * 0.78, tz * 0.82, 0.055, 0.05, 0.055, 0.05, 0.22, 0.78, 0.95, -2, 0.52);
      }
    }
    meshes.reeds = b.build();

    // Weathered Dry-Stone Terrace Wall Ruin (~2.9m wide, 0.54-0.74m tall, deeply embedded, tumbled stones)
    b = makeBuilder(gl);
    // Three slightly staggered battered fieldstone wall sections (embedded down to y = -0.16)
    b.taperedBox(-0.88, 0.20, -0.02, 1.06, 0.62, 0.96, 0.48, 0.72, 0.44, 0.78, -2);
    b.taperedBox(0.14, 0.24, 0.03, 1.12, 0.64, 1.02, 0.50, 0.80, 0.46, 0.82, -2);
    b.taperedBox(1.04, 0.14, -0.01, 0.80, 0.56, 0.68, 0.44, 0.58, 0.44, 0.76, -2);
    // Flush, uneven coping stones (never overhanging like a bench)
    b.box(-1.08, 0.58, -0.02, 0.56, 0.11, 0.46, 0.72, 0.90, -2);
    b.box(-0.56, 0.56, 0.00, 0.42, 0.10, 0.44, 0.70, 0.88, -2);
    b.box(-0.08, 0.66, 0.03, 0.58, 0.12, 0.48, 0.74, 0.92, -2);
    b.box(0.46, 0.65, 0.02, 0.46, 0.11, 0.45, 0.72, 0.90, -2);
    b.box(0.96, 0.44, -0.01, 0.48, 0.10, 0.42, 0.68, 0.86, -2);
    // Tumbled rubble stones beside the crumbling end
    b.taperedBox(1.56, 0.08, 0.16, 0.44, 0.36, 0.32, 0.26, 0.24, 0.45, 0.75, -2);
    b.ellipsoid(1.38, 0.06, -0.26, 0.22, 0.14, 0.18, 7, 5, -2);
    meshes.stoneWall = b.build();

    // Alpine Trail Marker Pole & Wind-Whipped Pennant
    b = makeBuilder(gl);
    b.taperedBox(0, 1.55, 0, 0.09, 0.09, 0.06, 0.06, 3.15, 0.48, 0.9, -3);
    b.box(0, 2.95, 0.36, 0.03, 0.26, 0.72, 0.88, 1.0, -4, 0.75);
    b.taperedBox(0, 2.95, 0.96, 0.02, 0.02, 0.24, 0.08, 0.48, 0.9, 1.0, -4, 0.95);
    meshes.pennant = b.build();

    // Act 1: Leaning Wooden Signpost & Silent Wind-Chimes (points along +Z)
    b = makeBuilder(gl);
    b.taperedBox(0, 1.15, 0, 0.18, 0.18, 0.14, 0.14, 2.35, 0.45, 0.9, -3); // Main timber post
    b.box(0, 1.95, 0.25, 0.12, 0.24, 0.95, 0.85, 0.96, -3); // Directional arrow board (+Z)
    b.box(0, 1.72, -0.18, 0.78, 0.08, 0.08, 0.82, 0.92, -3); // Chime crossbeam
    for (const cxOff of [-0.26, -0.09, 0.09, 0.26]) {
      b.box(cxOff, 1.42, -0.18, 0.04, 0.48, 0.04, 0.72, 0.84, -3); // Hanging wooden chime rod
    }
    meshes.signpost = b.build();

    // Trail Breadcrumb Cairn (3-tier stacked weathered trail stones + base wedges)
    b = makeBuilder(gl);
    b.taperedBox(0.0, 0.14, 0.0, 0.76, 0.68, 0.64, 0.56, 0.28, 0.52, 0.76, -2);
    b.taperedBox(0.04, 0.38, -0.02, 0.54, 0.48, 0.44, 0.4, 0.22, 0.62, 0.84, -2);
    b.taperedBox(-0.02, 0.58, 0.03, 0.34, 0.3, 0.22, 0.2, 0.2, 0.74, 0.94, -2);
    b.box(-0.34, 0.09, 0.24, 0.24, 0.16, 0.2, 0.48, 0.68, -2);
    b.box(0.32, 0.08, -0.22, 0.22, 0.14, 0.18, 0.48, 0.68, -2);
    meshes.cairn = b.build();

    // Act 4: Ridge Wind-Vane & Anemometer Mast (~4.2m tall, distinct frost-encased silhouette)
    b = makeBuilder(gl);
    b.box(0, 0.18, 0, 1.48, 1.15, 1.48, 0.46, 0.78, -2); // Grounded stone anchor plinth
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.3;
      b.angledBox(Math.cos(a) * 0.58, 0.72, Math.sin(a) * 0.58, 0, 1.95, 0, 0.09, 0.09, 0.55, 0.82, -3);
    }
    b.taperedBox(0, 2.35, 0, 0.18, 0.18, 0.12, 0.12, 3.25, 0.6, 0.92, -3); // Main iron mast (y=0.72..3.98)
    b.box(0, 3.15, 0, 1.18, 0.07, 0.07, 0.72, 0.9, -3); // E-W cardinal arm
    b.box(0, 3.15, 0, 0.07, 0.07, 1.18, 0.72, 0.9, -3); // N-S cardinal arm
    b.box(0, 3.68, 0, 0.24, 0.18, 0.24, 0.78, 0.94, -4); // Brass bearing collar
    // Rime-ice crystal encasement (hidden in vertex shader once cleared)
    b.hexCrystal(0.1, 2.85, 0.06, 0.22, 0.05, 0.95, 0.55, 0.25, 0.3, -5);
    b.hexCrystal(-0.08, 3.15, -0.05, 0.18, 0.04, 0.88, -0.45, 0.65, 1.8, -5);
    b.hexCrystal(0.04, 3.55, -0.08, 0.2, 0.04, 0.92, 0.35, -0.58, 3.6, -5);
    b.hexCrystal(-0.12, 3.72, 0.1, 0.16, 0.03, 0.76, -0.62, -0.32, 5.1, -5);
    b.hexCrystal(0.32, 3.12, 0.02, 0.13, 0.03, 0.58, 0.15, 0.95, 0.8, -5);
    b.hexCrystal(-0.28, 3.12, -0.04, 0.13, 0.03, 0.58, -0.15, -0.95, 2.4, -5);
    // Rotating wind-vane arrow & 3-cup anemometer head (spins around Y once cleared)
    b.box(0, 3.92, 0, 0.06, 0.07, 1.78, 0.84, 1.0, -6); // Arrow crossbar
    b.taperedBox(0, 3.92, 0.96, 0.28, 0.08, 0.02, 0.02, 0.24, 0.88, 1.0, -6); // Arrow pointer
    b.box(0, 4.02, -0.78, 0.05, 0.42, 0.54, 0.86, 1.0, -6); // Tall tailfin
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const cx = Math.cos(a) * 0.56, cz = Math.sin(a) * 0.56;
      b.angledBox(0, 4.18, 0, cx, 4.18, cz, 0.045, 0.045, 0.86, 0.98, -6);
      b.box(cx, 4.18, cz, 0.18, 0.16, 0.14, 0.88, 1.0, -6);
    }
    meshes.windVane = b.build();

    // Act 2: Brass Sun-Mirror Pedestal (~2.65m tall, distinct brass gimbal & golden mirror disk)
    b = makeBuilder(gl);
    b.box(0, 0.18, 0, 1.44, 0.96, 1.44, 0.48, 0.78, -2); // Grounded travertine base
    b.taperedBox(0, 1.05, 0, 0.92, 0.92, 0.64, 0.64, 0.78, 0.58, 0.88, -2); // Pedestal column
    b.box(0, 1.5, 0, 1.05, 0.12, 0.24, 0.76, 0.94, -3); // Brass gimbal yoke base
    b.box(-0.48, 1.88, 0, 0.1, 0.78, 0.18, 0.78, 0.96, -3); // Left yoke arm
    b.box(0.48, 1.88, 0, 0.1, 0.78, 0.18, 0.78, 0.96, -3); // Right yoke arm
    b.angledBox(0, 1.72, -0.24, 0, 2.26, 0.24, 0.96, 0.1, 0.84, 0.98, -3); // Brass mirror bezel frame
    b.angledBox(0, 1.75, -0.22, 0, 2.29, 0.26, 0.78, 0.08, 0.92, 1.0, -4); // Reflective golden mirror plate
    meshes.sunMirror = b.build();

    // Act 4: Weather Station Alpha (Alpine Stone Refuge + Dry-Stone Windbreak + Rooftop Anemometer Mast)
    b = makeBuilder(gl);
    b.box(0, -1.38, 0, 4.4, 3.64, 3.9, 0.4, 0.72, -2); // Deep stone plinth (to y=-3.2)
    b.box(0, 1.48, -1.72, 4.0, 2.35, 0.3, 0.64, 0.94, 0); // Back wall
    b.box(-1.86, 1.48, 0, 0.3, 2.35, 3.45, 0.64, 0.94, 0); // Left wall
    b.box(1.86, 1.48, 0, 0.3, 2.35, 3.45, 0.64, 0.94, 0); // Right wall
    b.box(-1.1, 1.48, 1.62, 1.55, 2.35, 0.26, 0.64, 0.94, 0); // Front left wall
    b.box(1.22, 1.48, 1.62, 1.28, 2.35, 0.26, 0.64, 0.94, 0); // Front right wall
    b.box(0.06, 2.35, 1.62, 1.38, 0.6, 0.28, 0.64, 0.94, 0); // Lintel
    for (const sx of [-1.92, 1.92])
      for (const sz of [-1.72, 1.72])
        b.box(sx, 1.48, sz, 0.2, 2.4, 0.2, 0.55, 0.82, -3); // Timber corner posts
    b.box(0.08, 1.25, 1.68, 1.12, 1.9, 0.12, 0.52, 0.76, -3); // Door frame
    b.box(0.92, 1.18, 2.08, 0.12, 1.78, 0.95, 0.58, 0.82, -3); // Swung timber door
    b.roof(0, 2.66, 0, 4.85, 1.65, 4.35, -1, 4.0, 3.45, 0); // Steep alpine slate/terracotta roof
    // Low dry-stone windbreak parapet & exterior instrument table
    b.box(-2.45, 0.55, 1.6, 0.38, 0.95, 1.85, 0.5, 0.78, -2);
    b.box(-1.15, 0.55, 2.45, 1.2, 0.72, 0.65, 0.54, 0.8, -3);
    // Tall 6.8m meteorological mast rising prominently above the roof ridge
    b.taperedBox(-1.15, 4.95, -0.45, 0.18, 0.18, 0.1, 0.1, 3.9, 0.7, 0.96, -3);
    b.box(-1.15, 6.25, -0.45, 1.45, 0.08, 0.08, 0.82, 0.96, -3);
    b.box(-1.15, 6.72, -0.45, 0.07, 0.08, 1.25, 0.86, 1.0, -3);
    meshes.weatherStation = b.build();

    // Windswept Dead-Pine Snag (weathered bare trunk & broken limbs)
    b = makeBuilder(gl);
    b.tube(7, 6, 0.24, 0.06, 7.6, 0.35, -0.22, -0.35, 0.14, 1.35);
    b.angledBox(0.04, 3.4, -0.02, 1.15, 4.35, 0.42, 0.12, 0.12, 0.62, 0.85);
    b.angledBox(0.08, 4.55, -0.06, -1.05, 5.25, -0.45, 0.1, 0.1, 0.66, 0.88);
    b.angledBox(0.18, 5.65, -0.11, 0.75, 6.45, -0.78, 0.08, 0.08, 0.72, 0.92);
    b.angledBox(0.24, 6.25, -0.14, -0.52, 7.05, 0.38, 0.07, 0.07, 0.75, 0.94);
    meshes.snag = b.build();

    // 1. Flat River Stone: smooth low-profile flattened oval pebble (scaleY = 0.35, slate-grey)
    b = makeBuilder(gl);
    b.ellipsoid(0, 0.07, 0, 0.32, 0.112, 0.23, 12, 8, -1);
    b.ellipsoid(0.24, 0.04, 0.15, 0.16, 0.056, 0.12, 10, 6, -1);
    meshes.forageRiverStone = b.build();

    // 2. White Aster: 5 slender tapered stems topped with cupped multi-petal white blooms & golden centers
    b = makeBuilder(gl);
    const asterStems = [
      [0.0, 0.0, 0.04, 0.44, 0.03],
      [-0.10, 0.07, -0.14, 0.38, 0.09],
      [0.11, 0.05, 0.15, 0.36, -0.05],
      [-0.05, -0.10, -0.07, 0.33, -0.13],
      [0.06, -0.09, 0.10, 0.30, -0.12],
    ];
    for (let si = 0; si < asterStems.length; si++) {
      const [bx, bz, tx, ty, tz] = asterStems[si];
      const mx = (bx + tx) * 0.5,
        my = ty * 0.52,
        mz = (bz + tz) * 0.5;
      b.angledBox(bx, 0.0, bz, mx, my, mz, 0.015, 0.015, 0.52, 0.78, -2);
      b.angledBox(mx, my, mz, tx, ty, tz, 0.011, 0.011, 0.78, 0.92, -2);
      // Slender basal leaf pair
      b.angledBox(bx, 0.04, bz, bx + 0.065, 0.10, bz + 0.025, 0.032, 0.007, 0.62, 0.85, -2);
      b.angledBox(bx, 0.03, bz, bx - 0.055, 0.08, bz - 0.03, 0.028, 0.007, 0.62, 0.85, -2);
      // Flattened golden flower center disc
      b.ellipsoid(tx, ty + 0.006, tz, 0.032, 0.014, 0.032, 8, 5, -4);
      // 11 slender slightly cupped white ray petals
      for (let p = 0; p < 11; p++) {
        const pa = (p / 11) * Math.PI * 2 + si * 0.72;
        const px = tx + Math.cos(pa) * 0.088;
        const pz = tz + Math.sin(pa) * 0.088;
        b.angledBox(
          tx + Math.cos(pa) * 0.02,
          ty + 0.004,
          tz + Math.sin(pa) * 0.02,
          px,
          ty + 0.018 + (p % 2) * 0.004,
          pz,
          0.018,
          0.005,
          0.88,
          1.0,
          -3,
        );
      }
    }
    meshes.forageWhiteAster = b.build();

    // 3. Malachite Shard: 3 angled, faceted hexagonal prism crystals in rich emerald/teal
    b = makeBuilder(gl);
    b.ellipsoid(0, 0.05, 0, 0.22, 0.08, 0.19, 8, 5, -1); // Dark host rock matrix
    b.hexCrystal(0.0, 0.04, 0.0, 0.105, 0.095, 0.54, 0.1, -0.08, 0.3, -5);
    b.hexCrystal(0.14, 0.03, 0.05, 0.082, 0.074, 0.39, 0.24, 0.38, 1.4, -5);
    b.hexCrystal(-0.12, 0.03, -0.06, 0.074, 0.066, 0.31, -0.3, -0.28, 2.5, -5);
    meshes.forageMalachite = b.build();

    // 4. Tidal Sea Glass: frosted aqua/seafoam beveled wedge with bright rim tint
    b = makeBuilder(gl);
    b.taperedBox(0, 0.09, 0, 0.38, 0.28, 0.24, 0.14, 0.16, 0.78, 1.0, -6);
    b.taperedBox(0.22, 0.065, 0.14, 0.22, 0.16, 0.12, 0.08, 0.11, 0.78, 1.0, -6);
    meshes.forageSeaGlass = b.build();

    // 5. Alpine Thyme: low bushy mound of deep-green leaves dotted with pale lavender blossoms
    b = makeBuilder(gl);
    const thymeMounds = [
      [0.0, 0.09, 0.0, 0.22, 0.14, 0.20],
      [-0.17, 0.07, 0.09, 0.15, 0.11, 0.14],
      [0.16, 0.07, 0.10, 0.15, 0.11, 0.14],
      [0.05, 0.07, -0.16, 0.16, 0.11, 0.15],
      [-0.12, 0.06, -0.11, 0.13, 0.10, 0.13],
      [0.15, 0.06, -0.08, 0.13, 0.10, 0.13],
    ];
    for (const [mx, my, mz, rx, ry, rz] of thymeMounds) {
      b.ellipsoid(mx, my, mz, rx, ry, rz, 8, 6, -7);
    }
    const thymeBlooms = [
      [0.0, 0.23, 0.02],
      [-0.09, 0.21, 0.07],
      [0.09, 0.21, -0.04],
      [-0.17, 0.18, 0.10],
      [0.16, 0.18, 0.09],
      [0.04, 0.18, -0.15],
      [-0.12, 0.16, -0.10],
      [0.14, 0.16, -0.09],
      [-0.04, 0.19, 0.15],
      [0.07, 0.20, 0.13],
    ];
    for (const [bx, by, bz] of thymeBlooms) {
      b.taperedBox(bx, by, bz, 0.045, 0.045, 0.022, 0.022, 0.075, 0.85, 1.0, -8);
    }
    meshes.forageAlpineThyme = b.build();

    // Sera's Glossy Glass Marble (standalone mesh for Lighthouse gallery & Terrace Overlook reunion)
    b = makeBuilder(gl);
    b.ellipsoid(0, 0, 0, 0.082, 0.082, 0.082, 12, 8, -1);
    meshes.glassMarble = b.build();

    // Drifting White Aster Wind-Petal (for [R] directional wind-petal cast)
    b = makeBuilder(gl);
    b.angledBox(0, 0, 0, 0.14, 0.015, 0.03, 0.06, 0.012, 0.92, 1.0, -3);
    meshes.windPetal = b.build();

    // Wildlife: Meadow Butterfly (wings pivot at x=0; -2 left, -3 right)
    b = makeBuilder(gl);
    b.ellipsoid(0, 0, 0, 0.011, 0.011, 0.042, 6, 4, -1);
    b.angledBox(-0.008, 0.0, 0.012, -0.078, 0.006, 0.036, 0.052, 0.004, 0.86, 1.0, -2);
    b.angledBox(-0.008, 0.0, -0.012, -0.058, 0.003, -0.034, 0.040, 0.004, 0.82, 0.96, -2);
    b.angledBox(0.008, 0.0, 0.012, 0.078, 0.006, 0.036, 0.052, 0.004, 0.86, 1.0, -3);
    b.angledBox(0.008, 0.0, -0.012, 0.058, 0.003, -0.034, 0.040, 0.004, 0.82, 0.96, -3);
    meshes.butterfly = b.build();

    // Wildlife: Riparian Dragonfly (-4 body, -5 left wings, -6 right wings)
    b = makeBuilder(gl);
    b.ellipsoid(0, 0, 0.025, 0.014, 0.014, 0.028, 6, 4, -4);
    b.angledBox(0, 0, 0.005, 0, 0, -0.12, 0.011, 0.010, 0.75, 0.95, -4);
    b.angledBox(-0.006, 0.008, 0.024, -0.11, 0.014, 0.032, 0.026, 0.003, 0.85, 1.0, -5);
    b.angledBox(-0.006, 0.006, 0.006, -0.095, 0.010, -0.008, 0.024, 0.003, 0.85, 1.0, -5);
    b.angledBox(0.006, 0.008, 0.024, 0.11, 0.014, 0.032, 0.026, 0.003, 0.85, 1.0, -6);
    b.angledBox(0.006, 0.006, 0.006, 0.095, 0.010, -0.008, 0.024, 0.003, 0.85, 1.0, -6);
    meshes.dragonfly = b.build();

    // Wildlife: Shy Meadow Hare (grounded at y=0, facing +Z)
    b = makeBuilder(gl);
    b.ellipsoid(0, 0.145, -0.02, 0.105, 0.105, 0.195, 8, 6, -1); // Torso
    b.ellipsoid(0, 0.145, -0.225, 0.046, 0.048, 0.048, 6, 5, -2); // Cottontail
    b.ellipsoid(0, 0.235, 0.165, 0.068, 0.066, 0.092, 7, 5, -3); // Head
    b.angledBox(-0.032, 0.275, 0.135, -0.048, 0.415, 0.085, 0.026, 0.016, 0.72, 0.94, -3); // Left ear
    b.angledBox(0.032, 0.275, 0.135, 0.048, 0.415, 0.085, 0.026, 0.016, 0.72, 0.94, -3); // Right ear
    b.ellipsoid(-0.072, 0.095, -0.105, 0.048, 0.088, 0.095, 6, 5, -4); // Hind haunch L
    b.ellipsoid(0.072, 0.095, -0.105, 0.048, 0.088, 0.095, 6, 5, -4); // Hind haunch R
    b.box(-0.072, 0.022, -0.06, 0.044, 0.044, 0.13, 0.55, 0.78, -4); // Hind foot L
    b.box(0.072, 0.022, -0.06, 0.044, 0.044, 0.13, 0.55, 0.78, -4); // Hind foot R
    b.angledBox(-0.052, 0.125, 0.115, -0.054, 0.015, 0.135, 0.036, 0.038, 0.65, 0.52, -5); // Front leg L
    b.angledBox(0.052, 0.125, 0.115, 0.054, 0.015, 0.135, 0.036, 0.038, 0.65, 0.52, -5); // Front leg R
    meshes.hare = b.build();

    // Wildlife: Distant Quiet Deer (grounded at y=0, facing +Z, antlers -6 optional)
    b = makeBuilder(gl);
    b.ellipsoid(0, 0.82, 0.0, 0.21, 0.22, 0.54, 9, 6, -1); // Slender torso
    b.ellipsoid(0, 0.85, -0.51, 0.11, 0.12, 0.08, 6, 5, -2); // Pale rump/tail
    b.angledBox(0, 0.92, 0.32, 0, 1.26, 0.52, 0.13, 0.15, 0.68, 0.9, -3); // Neck
    b.ellipsoid(0, 1.30, 0.58, 0.095, 0.095, 0.175, 7, 5, -3); // Head & muzzle
    b.angledBox(-0.065, 1.37, 0.50, -0.145, 1.50, 0.45, 0.048, 0.022, 0.76, 0.94, -3); // Left ear
    b.angledBox(0.065, 1.37, 0.50, 0.145, 1.50, 0.45, 0.048, 0.022, 0.76, 0.94, -3); // Right ear
    b.angledBox(-0.12, 0.72, 0.32, -0.11, 0.0, 0.33, 0.068, 0.072, 0.72, 0.48, -4); // Front L leg
    b.angledBox(0.12, 0.72, -0.34, 0.11, 0.0, -0.37, 0.074, 0.082, 0.72, 0.48, -4); // Back R leg
    b.angledBox(0.12, 0.72, 0.32, 0.11, 0.0, 0.33, 0.068, 0.072, 0.72, 0.48, -5); // Front R leg
    b.angledBox(-0.12, 0.72, -0.34, -0.11, 0.0, -0.37, 0.074, 0.082, 0.72, 0.48, -5); // Back L leg
    b.angledBox(-0.04, 1.38, 0.53, -0.16, 1.66, 0.44, 0.024, 0.024, 0.84, 0.98, -6); // Antler L main
    b.angledBox(-0.10, 1.52, 0.49, -0.14, 1.64, 0.62, 0.018, 0.018, 0.88, 1.0, -6); // Antler L tine
    b.angledBox(0.04, 1.38, 0.53, 0.16, 1.66, 0.44, 0.024, 0.024, 0.84, 0.98, -6); // Antler R main
    b.angledBox(0.10, 1.52, 0.49, 0.14, 1.64, 0.62, 0.018, 0.018, 0.88, 1.0, -6); // Antler R tine
    meshes.deer = b.build();
  }

  // ─── Ecological Chunk Population ────────────────────────────────────────────
  function populateChunkProps(cx, cz, ox, oz, pushInst, colliders) {
    const inChunk = (x, z) =>
      x >= ox && x < ox + CHUNK_SIZE && z >= oz && z < oz + CHUNK_SIZE;
    const half = CHUNK_SIZE * 0.5;
    const chunkMidX = ox + half;
    const chunkMidZ = oz + half;

    // Pre-filter POIs overlapping this chunk (+ max exclusion margin) once
    const wg = getWorldGraph();
    const chunkVillages = [];
    for (const v of getIslandVillages()) {
      const m = half + v.radius + 16;
      if (Math.abs(v.x - chunkMidX) <= m && Math.abs(v.z - chunkMidZ) <= m) {
        chunkVillages.push(v);
      }
    }
    const chunkWaystones = [];
    for (const w of getIslandWaystones()) {
      const m = half + 10;
      if (Math.abs(w.x - chunkMidX) <= m && Math.abs(w.z - chunkMidZ) <= m) {
        chunkWaystones.push(w);
      }
    }
    const chunkLighthouses = [];
    for (const lh of getIslandLighthouses()) {
      const m = half + 42;
      if (Math.abs(lh.x - chunkMidX) <= m && Math.abs(lh.z - chunkMidZ) <= m) {
        chunkLighthouses.push(lh);
      }
    }
    const chunkLandmarks = [];
    for (const n of wg.allNodes) {
      if (n.role === "cache") continue;
      const m = half + 22;
      if (Math.abs(n.x - chunkMidX) <= m && Math.abs(n.z - chunkMidZ) <= m) {
        chunkLandmarks.push(n);
      }
    }

    const inAnyVillage = (x, z, mul = 1, add = 0) => {
      for (let i = 0; i < chunkVillages.length; i++) {
        const v = chunkVillages[i];
        const r = v.radius * mul + add;
        if (Math.hypot(x - v.x, z - v.z) < r) return true;
      }
      return false;
    };
    const inAnyWaystone = (x, z, r = 6.0) => {
      for (let i = 0; i < chunkWaystones.length; i++) {
        const w = chunkWaystones[i];
        if (Math.hypot(x - w.x, z - w.z) < r) return true;
      }
      return false;
    };
    const inAnyLighthouse = (x, z, r = 8.0) => {
      for (let i = 0; i < chunkLighthouses.length; i++) {
        const lh = chunkLighthouses[i];
        if (Math.hypot(x - lh.x, z - lh.z) < r) return true;
      }
      return false;
    };
    const nearLandmark = (x, z, r = 6.5) => {
      for (let i = 0; i < chunkLandmarks.length; i++) {
        const n = chunkLandmarks[i];
        if (Math.hypot(x - n.x, z - n.z) < r) return true;
      }
      return false;
    };
    const nearChunkCollider = (x, z, pad = 0.35) => {
      for (let i = 0; i < colliders.length; i++) {
        const col = colliders[i];
        const rr = col.r + pad;
        const dx = x - col.x,
          dz = z - col.z;
        if (dx * dx + dz * dz < rr * rr) return true;
      }
      return false;
    };

    // Curated Sanctuary Cottages (Terrace Hamlet semicircle + Maren's Workshop)
    for (const cot of wg.curatedCottages) {
      if (!inChunk(cot.x, cot.z)) continue;
      const hy = getTerrainHeight(cot.x, cot.z);
      const em =
        cot.id === "maren_workshop_cottage" &&
        discoveredJournal.has("maren_workshop")
          ? 1.0
          : 0.0;
      pushInst(
        "cottages",
        cot.x,
        hy,
        cot.z,
        cot.sc,
        cot.rot,
        0,
        cot.seed,
        em,
      );
      colliders.push({ x: cot.x, z: cot.z, r: 2.8 * cot.sc });
    }
    // 3 Courtyard Lampposts around Terrace Hamlet perimeter (kept clear of cottage doors)
    for (const v of chunkVillages) {
      if (v.id !== "terrace_hamlet") continue;
      for (let i = 0; i < 3; i++) {
        const a = i * ((Math.PI * 2) / 3) + 0.55;
        const lx = v.x + Math.cos(a) * 8.2,
          lz = v.z + Math.sin(a) * 8.2;
        if (inChunk(lx, lz)) {
          pushInst(
            "lamps",
            lx,
            getTerrainHeight(lx, lz),
            lz,
            1.0,
            a,
            0,
            0.5,
            -1.0,
          );
          colliders.push({ x: lx, z: lz, r: 0.35 });
        }
      }
    }

    // Act 1-4 Landmarks, Relays, Signposts & Dry-Stone Conduits
    const nSpawn = wg.nodeById.spawn_0,
      nVillage = wg.nodeById.village_0,
      nGlass = wg.nodeById.glasshouse_0,
      nRelay1 = wg.nodeById.relay_0_1,
      nRelay2 = wg.nodeById.relay_0_2,
      nWs0 = wg.nodeById.ws_0;

    if (inChunk(nSpawn.x, nSpawn.z)) {
      const rot = Math.atan2(-(nVillage.x - nSpawn.x), nVillage.z - nSpawn.z);
      pushInst(
        "arbors",
        nSpawn.x,
        getTerrainHeight(nSpawn.x, nSpawn.z),
        nSpawn.z,
        1.0,
        rot,
        0,
        0.31,
      );
      colliders.push({ x: nSpawn.x, z: nSpawn.z, r: 1.9 });
    }

    {
      // Keep signpost clear of the 3 hamlet perimeter lampposts (r=8.2)
      let spX = nVillage.x - 4.0,
        spZ = nVillage.z - 6.2;
      for (let li = 0; li < 3; li++) {
        const la = li * ((Math.PI * 2) / 3) + 0.55;
        const lx = nVillage.x + Math.cos(la) * 8.2;
        const lz = nVillage.z + Math.sin(la) * 8.2;
        const d = Math.hypot(spX - lx, spZ - lz);
        if (d < 3.6) {
          spX = nVillage.x - 2.6;
          spZ = nVillage.z - 5.0;
          break;
        }
      }
      if (inChunk(spX, spZ)) {
        const rot = Math.atan2(-(nGlass.x - spX), nGlass.z - spZ);
        pushInst(
          "signposts",
          spX,
          getTerrainHeight(spX, spZ),
          spZ,
          1.0,
          rot,
          0,
          0.42,
        );
        colliders.push({ x: spX, z: spZ, r: 0.35 });
      }
    }

    if (inChunk(nGlass.x, nGlass.z)) {
      const rot = Math.atan2(-(nRelay1.x - nGlass.x), nRelay1.z - nGlass.z);
      pushInst(
        "glasshouses",
        nGlass.x,
        getTerrainHeight(nGlass.x, nGlass.z),
        nGlass.z,
        1.0,
        rot,
        0,
        0.67,
      );
      colliders.push({ x: nGlass.x - 2.6, z: nGlass.z, r: 0.65 });
      colliders.push({ x: nGlass.x + 2.6, z: nGlass.z, r: 0.65 });
      colliders.push({ x: nGlass.x, z: nGlass.z - 2.4, r: 0.8 });
    }
    // Leaning wooden signpost outside the Seed Conservatory pointing directly toward relay_0_1
    {
      const gx = nRelay1.x - nGlass.x,
        gz = nRelay1.z - nGlass.z;
      const glen = Math.hypot(gx, gz) || 1;
      const dirX = gx / glen,
        dirZ = gz / glen;
      const spX = nGlass.x + dirX * 4.6 - dirZ * 1.9,
        spZ = nGlass.z + dirZ * 4.6 + dirX * 1.9;
      if (inChunk(spX, spZ)) {
        const rot = Math.atan2(-(nRelay1.x - spX), nRelay1.z - spZ);
        pushInst(
          "signposts",
          spX,
          getTerrainHeight(spX, spZ),
          spZ,
          1.0,
          rot,
          0,
          0.53,
        );
        colliders.push({ x: spX, z: spZ, r: 0.35 });
      }
    }
    // Overflowing wildflowers inside & spilling out of the Old Glasshouse
    if (
      Math.abs(nGlass.x - chunkMidX) < CHUNK_SIZE &&
      Math.abs(nGlass.z - chunkMidZ) < CHUNK_SIZE
    ) {
      for (let i = 0; i < 18; i++) {
        const fa = hash2D(i, 77, 613) * Math.PI * 2;
        const fr = 1.2 + hash2D(i, 89, 617) * 4.4;
        const fx = nGlass.x + Math.cos(fa) * fr,
          fz = nGlass.z + Math.sin(fa) * fr;
        if (!inChunk(fx, fz)) continue;
        const kind = i % 3 === 0 ? "ferns" : "wildflowers";
        pushInst(
          kind,
          fx,
          getTerrainHeight(fx, fz),
          fz,
          0.85 + hash2D(i, 91, 619) * 0.45,
          fa,
          0.55,
          hash2D(i, 97, 621),
        );
      }
    }

    if (inChunk(nRelay1.x, nRelay1.z)) {
      const approachX = nGlass.x * 0.65 + nVillage.x * 0.35,
        approachZ = nGlass.z * 0.65 + nVillage.z * 0.35;
      const rot = Math.atan2(-(approachX - nRelay1.x), approachZ - nRelay1.z);
      const ry = getTerrainHeight(nRelay1.x, nRelay1.z);
      const blueTaken = W.marbleState && W.marbleState.hasBlue ? 1.0 : 0.0;
      pushInst("chalkWalls", nRelay1.x, ry, nRelay1.z, 1.0, rot, 0.85, 0.51, blueTaken);
      colliders.push({ x: nRelay1.x, z: nRelay1.z, r: 1.5 });
      const rx = nRelay1.x - Math.cos(rot) * 1.4 - Math.sin(rot) * 1.9,
        rz = nRelay1.z - Math.sin(rot) * 1.4 + Math.cos(rot) * 1.9;
      if (inChunk(rx, rz)) {
        pushInst(
          "relays",
          rx,
          getTerrainHeight(rx, rz),
          rz,
          1.0,
          rot,
          0,
          0.5,
          attunedRelays.has("relay_0_1") ? 1.0 : 0.0,
        );
        colliders.push({ x: rx, z: rz, r: 0.9 });
      }
    }

    if (inChunk(nRelay2.x, nRelay2.z)) {
      const rot = Math.atan2(-(nWs0.x - nRelay2.x), nWs0.z - nRelay2.z);
      const ay = getTerrainHeight(nRelay2.x, nRelay2.z);
      pushInst("aqueductArches", nRelay2.x, ay, nRelay2.z, 1.0, rot, 0, 0.63);
      // Collide only with the two piers so the player can walk straight through the arch!
      const cR = Math.cos(rot),
        sR = Math.sin(rot);
      colliders.push({ x: nRelay2.x - 2.2 * cR, z: nRelay2.z - 2.2 * sR, r: 0.9 });
      colliders.push({ x: nRelay2.x + 2.2 * cR, z: nRelay2.z + 2.2 * sR, r: 0.9 });
      const rx = nRelay2.x + cR * 3.6,
        rz = nRelay2.z + sR * 3.6;
      if (inChunk(rx, rz)) {
        pushInst(
          "relays",
          rx,
          getTerrainHeight(rx, rz),
          rz,
          1.0,
          rot,
          0,
          0.6,
          attunedRelays.has("relay_0_2") ? 1.0 : 0.0,
        );
        colliders.push({ x: rx, z: rz, r: 0.9 });
      }
    }

    // Act 2, 3 & 4 Relays, Weather Station Alpha & Overlook Cairn
    for (const rId of [
      "relay_1_1",
      "relay_1_2",
      "relay_2_1",
      "relay_2_2",
      "relay_3_1",
    ]) {
      const r = wg.nodeById[rId];
      if (!r || !inChunk(r.x, r.z)) continue;
      const target = r.nextId ? wg.nodeById[r.nextId] : null;
      const rot = target
        ? Math.atan2(-(target.x - r.x), target.z - r.z)
        : 0.0;
      pushInst(
        "relays",
        r.x,
        getTerrainHeight(r.x, r.z),
        r.z,
        1.0,
        rot,
        0,
        0.55,
        attunedRelays.has(r.id) ? 1.0 : 0.0,
      );
      colliders.push({ x: r.x, z: r.z, r: 0.9 });
    }

    // Task-gated Act Objective Props (Hearths, Sun-Mirrors, Channel Lanterns, Wind-Vanes)
    for (const tn of wg.nodes) {
      if (tn.role !== "task" || !inChunk(tn.x, tn.z)) continue;
      const ty = getTerrainHeight(tn.x, tn.z);
      const done = !!(W.completedTasks && W.completedTasks.has(tn.id));
      if (tn.propType === "campfires") {
        pushInst(
          "campfires",
          tn.x,
          ty,
          tn.z,
          1.05,
          0,
          0,
          0.5,
          done ? 1.0 : 0.0,
        );
        colliders.push({ x: tn.x, z: tn.z, r: 1.0 });
      } else if (tn.propType === "lamps") {
        pushInst("lamps", tn.x, ty, tn.z, 1.0, 0, 0, 0.5, done ? 1.0 : -1.0);
        colliders.push({ x: tn.x, z: tn.z, r: 0.45 });
      } else if (tn.propType === "windVanes") {
        const rot = Math.atan2(-(tn.x - 18), tn.z + 342) * 0.35 + 0.4;
        pushInst(
          "windVanes",
          tn.x,
          ty,
          tn.z,
          1.0,
          rot,
          0.5,
          hash2D(Math.round(tn.x), Math.round(tn.z), 419),
          done ? 1.0 : 0.0,
        );
        colliders.push({ x: tn.x, z: tn.z, r: 0.75 });
      } else if (tn.propType === "sunMirrors") {
        const tgtId = tn.id === "task_prism_1" ? "relay_1_2" : "relay_1_1";
        const tgt = wg.nodeById[tgtId];
        const rot = tgt ? Math.atan2(-(tgt.x - tn.x), tgt.z - tn.z) : 0.0;
        const alignProg = done
          ? 1.0
          : W.mirrorAlign && W.mirrorAlign.get(tn.id)
            ? W.mirrorAlign.get(tn.id) / (tn.alignSteps || 3)
            : 0.0;
        pushInst(
          "sunMirrors",
          tn.x,
          ty,
          tn.z,
          1.0,
          rot,
          0.5,
          hash2D(Math.round(tn.x), Math.round(tn.z), 421),
          alignProg,
        );
        colliders.push({ x: tn.x, z: tn.z, r: 0.75 });
      } else {
        pushInst(
          "cairns",
          tn.x,
          ty,
          tn.z,
          1.25,
          0,
          0.55,
          0.5,
          done ? 1.0 : 0.0,
        );
        colliders.push({ x: tn.x, z: tn.z, r: 0.65 });
      }
    }

    // Deterministic Ground Forageables (always available across all 4 regions)
    const forageCount = 3;
    for (let i = 0; i < forageCount; i++) {
      const fx = ox + 3 + hash2D(cx, cz, 811 + i) * (CHUNK_SIZE - 6);
      const fz = oz + 3 + hash2D(cx, cz, 823 + i) * (CHUNK_SIZE - 6);
      const fy = getTerrainHeight(fx, fz);
      const fn = getTerrainNormal(fx, fz);
      if (fy <= WATER_LEVEL + 0.25 || fn[1] < 0.78) continue;
      if (inAnyWaystone(fx, fz, 5.0) || inAnyLighthouse(fx, fz, 6.0)) continue;
      const reg = getRegionInfo(fx, fz).id;
      let itemId = "river_stone";
      if (fy < WATER_LEVEL + 2.2 && hash2D(cx, cz, 839 + i) < 0.55) {
        itemId = reg === "bay" ? "sea_glass" : "river_stone";
      } else if (reg === "glade") {
        itemId = hash2D(cx, cz, 853 + i) < 0.6 ? "malachite_shard" : "river_stone";
      } else if (reg === "bay") {
        itemId = hash2D(cx, cz, 857 + i) < 0.6 ? "sea_glass" : "river_stone";
      } else if (reg === "spires") {
        itemId = hash2D(cx, cz, 859 + i) < 0.6 ? "alpine_thyme" : "river_stone";
      } else {
        itemId = hash2D(cx, cz, 863 + i) < 0.55 ? "white_aster" : "river_stone";
      }
      const fKey = `${cx}_${cz}_${i}`;
      if (W.collectedForage && W.collectedForage.has(fKey)) continue;
      const fDef = W.FORAGE_ITEMS[itemId];
      pushInst(
        `forage_${itemId}`,
        fx,
        fy,
        fz,
        0.92 + hash2D(cx, cz, 881 + i) * 0.22,
        hash2D(cx, cz, 877 + i) * 6.28,
        fDef ? fDef.tint : 0.2,
        hash2D(cx, cz, 887 + i),
        i,
      );
    }

    // Guaranteed Bonus Regional Reagent Clusters near each Task Site (prevents softlocks)
    for (const tn of wg.nodes) {
      if (tn.role !== "task" || !tn.requiredItem) continue;
      if (Math.abs(tn.x - chunkMidX) > 46 || Math.abs(tn.z - chunkMidZ) > 46) continue;
      for (let k = 0; k < 3; k++) {
        const ang = hash2D(Math.round(tn.x) + k, Math.round(tn.z), 677) * Math.PI * 2;
        const rad = 11.0 + hash2D(k, Math.round(tn.x), 683) * 19.0;
        const bx = tn.x + Math.cos(ang) * rad;
        const bz = tn.z + Math.sin(ang) * rad;
        if (!inChunk(bx, bz)) continue;
        const by = getTerrainHeight(bx, bz);
        const bn = getTerrainNormal(bx, bz);
        if (by <= WATER_LEVEL + 0.25 || bn[1] < 0.72) continue;
        const slotId = 10 + k + (Math.abs(Math.round(tn.x)) % 7) * 3;
        const fKey = `${cx}_${cz}_${slotId}`;
        if (W.collectedForage && W.collectedForage.has(fKey)) continue;
        const fDef = W.FORAGE_ITEMS[tn.requiredItem];
        pushInst(
          `forage_${tn.requiredItem}`,
          bx,
          by,
          bz,
          0.95 + hash2D(cx + k, cz, 691) * 0.2,
          ang,
          fDef ? fDef.tint : 0.4,
          hash2D(cx, cz + k, 697),
          slotId,
        );
      }
    }

    const nWeather = wg.nodeById.weather_3;
    if (nWeather && inChunk(nWeather.x, nWeather.z)) {
      const nR3 = wg.nodeById.relay_3_1;
      const rot = Math.atan2(-(nR3.x - nWeather.x), nR3.z - nWeather.z);
      const wy = getTerrainHeight(nWeather.x, nWeather.z);
      pushInst("weatherStations", nWeather.x, wy, nWeather.z, 1.0, rot, 0.72, 0.44);
      colliders.push({ x: nWeather.x, z: nWeather.z, r: 2.1 });
    }
    // Trail signposts guiding Act 1 Waystone -> Maren's Workshop -> Warm Springs
    const nMaren = wg.nodeById.maren_workshop;
    const nPrism2 = wg.nodeById.task_prism_2;
    if (nWs0 && nMaren) {
      const dx = nMaren.x - nWs0.x, dz = nMaren.z - nWs0.z;
      const len = Math.hypot(dx, dz) || 1;
      const spX = nWs0.x + (dx / len) * 8.0 - (dz / len) * 2.2;
      const spZ = nWs0.z + (dz / len) * 8.0 + (dx / len) * 2.2;
      if (inChunk(spX, spZ)) {
        const rot = Math.atan2(-(nMaren.x - spX), nMaren.z - spZ);
        pushInst("signposts", spX, getTerrainHeight(spX, spZ), spZ, 1.0, rot, 0, 0.49);
        colliders.push({ x: spX, z: spZ, r: 0.35 });
      }
    }
    if (nMaren && nPrism2) {
      const dx = nPrism2.x - nMaren.x, dz = nPrism2.z - nMaren.z;
      const len = Math.hypot(dx, dz) || 1;
      const spX = nMaren.x + (dx / len) * 5.2 - (dz / len) * 2.0;
      const spZ = nMaren.z + (dz / len) * 5.2 + (dx / len) * 2.0;
      if (inChunk(spX, spZ)) {
        const rot = Math.atan2(-(nPrism2.x - spX), nPrism2.z - spZ);
        pushInst("signposts", spX, getTerrainHeight(spX, spZ), spZ, 1.0, rot, 0, 0.58);
        colliders.push({ x: spX, z: spZ, r: 0.35 });
      }
    }
    if (nWeather) {
      const nVane2 = wg.nodeById.task_anemo_2 || wg.nodeById.relay_3_1;
      const spX = nWeather.x - 3.6,
        spZ = nWeather.z + 2.4;
      if (inChunk(spX, spZ)) {
        const rot = Math.atan2(-(nVane2.x - spX), nVane2.z - spZ);
        pushInst(
          "signposts",
          spX,
          getTerrainHeight(spX, spZ),
          spZ,
          1.0,
          rot,
          0,
          0.61,
        );
        colliders.push({ x: spX, z: spZ, r: 0.35 });
      }
    }

    const nCacheCliff = wg.nodeById.cache_terrace_cliff;
    if (nCacheCliff && inChunk(nCacheCliff.x, nCacheCliff.z)) {
      pushInst(
        "cairns",
        nCacheCliff.x,
        getTerrainHeight(nCacheCliff.x, nCacheCliff.z),
        nCacheCliff.z,
        1.35,
        0.7,
        0.65,
        0.88,
      );
      colliders.push({ x: nCacheCliff.x, z: nCacheCliff.z, r: 0.55 });
    }

    for (const seg of wg.conduitSegments) {
      if (!inChunk(seg.x, seg.z)) continue;
      const em =
        seg.relayId && attunedRelays.has(seg.relayId)
          ? 1.0
          : seg.hearthId && W.completedTasks && W.completedTasks.has(seg.hearthId)
            ? 0.65
            : 0.0;
      const n = getTerrainNormal(seg.x, seg.z);
      pushInst(
        "conduits",
        seg.x,
        getTerrainHeight(seg.x, seg.z) - 0.08,
        seg.z,
        seg.sc || 1.0,
        seg.rot,
        n[0],
        n[2],
        em,
      );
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
        w.tint || 0.5,
        0.5,
        discoveredWaystones.has(w.id) ? 1.0 : 0.0,
      );
      colliders.push({ x: w.x, z: w.z, r: 1.45 });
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
    }

    // Perched Windswept Conifers crowning Offshore PNW Sea Stacks
    for (let si = 0; si < ISLAND.seaStacks.length; si++) {
      const st = ISLAND.seaStacks[si];
      if (
        Math.abs(st.x - chunkMidX) > half + st.r + 4 ||
        Math.abs(st.z - chunkMidZ) > half + st.r + 4
      )
        continue;
      const treeCount = st.trees !== undefined ? st.trees : 3;
      for (let ti = 0; ti < treeCount; ti++) {
        const ang =
          (ti / Math.max(1, treeCount)) * Math.PI * 2 +
          (hash2D(si * 17 + ti, 311, 719) - 0.5) * 0.45;
        const rad = st.r * (0.18 + hash2D(ti * 13, si * 23, 727) * 0.20);
        const tx = st.x + Math.cos(ang) * rad;
        const tz = st.z + Math.sin(ang) * rad;
        if (!inChunk(tx, tz)) continue;
        if (Math.hypot(tx - ISLAND.seaStack.x, tz - ISLAND.seaStack.z) < 36.0)
          continue;
        const th = getTerrainHeight(tx, tz);
        if (th < WATER_LEVEL + 4.5) continue;
        const seed = hash2D(si + 11, ti + 29, 733);
        const sc = 0.56 + seed * 0.34;
        const rot = hash2D(si * 7, ti * 19, 739) * Math.PI * 2;
        pushInst("conifers", tx, th - 0.12, tz, sc, rot, 0.32 + seed * 0.26, seed, 0.0);
      }
    }

    const midClim = getClimate(chunkMidX, chunkMidZ);
    if (midClim.islandMask < 0.03) return;

    // Organic Flora: Stratified 5x5 Jittered Grid (guarantees >= 3.07m trunk separation across chunk edges)
    const TREE_GRID = 5;
    const TREE_CELL = CHUNK_SIZE / TREE_GRID;
    for (let i = 0; i < TREE_GRID * TREE_GRID; i++) {
      const gx = i % TREE_GRID,
        gz = (i / TREE_GRID) | 0;
      const jx = 0.24 + hash2D(cx * 31 + i, cz * 17, 811) * 0.52,
        jz = 0.24 + hash2D(cx * 19, cz * 29 + i, 823) * 0.52;
      const x = ox + (gx + jx) * TREE_CELL,
        z = oz + (gz + jz) * TREE_CELL;
      const c = getClimate(x, z);
      if (c.islandMask < 0.08 || c.poolMask > 0.45) continue;
      const h = getTerrainHeight(x, z, c);
      if (h < WATER_LEVEL + 0.85) continue;
      if (c.wSpires > 0.35 && h > 68.0) continue;
      if (
        inAnyVillage(x, z, 1, 3.5) ||
        inAnyWaystone(x, z, 6.0) ||
        inAnyLighthouse(x, z, 36.0) ||
        nearLandmark(x, z, 7.5) ||
        getPathMask(x, z) > 0.35
      )
        continue;
      const n = getTerrainNormal(x, z);
      if (n[1] < 0.74) continue;

      const rawForest = fbm2D(x * 0.018, z * 0.018, 2, 809);
      const isGlade = c.wGlade > 0.35;
      const isTerrace = c.wTerraces > 0.35;
      const isBay = c.wBay > 0.35;

      let dens;
      if (isGlade) {
        dens = Math.min(0.96, (0.64 + smoothstep(0.26, 0.66, rawForest) * 0.32) * 1.12);
      } else if (isTerrace) {
        // Keep central terrace amphitheater vistas open; cluster light groves near flanks/hamlet
        const sightDist = Math.hypot(x + 82, z - 285);
        const sightClear = smoothstep(48, 115, sightDist);
        dens = smoothstep(0.54, 0.74, rawForest) * 0.46 * sightClear;
      } else if (isBay) {
        // Lush PNW spruce-hemlock headlands rising right off coastal bluffs
        dens = h > 1.8 ? Math.min(0.96, smoothstep(0.28, 0.62, rawForest) * 0.72 * 1.12) : 0.0;
      } else {
        dens =
          smoothstep(0.44, 0.72, rawForest) *
          0.55 *
          (1.0 - smoothstep(48.0, 68.0, h));
      }
      if (hash2D(cx * 7 + i, cz * 13 + i, 839) > dens) continue;

      const seed = hash2D(cx + i * 3, cz + i * 5, 877);
      const rot = hash2D(cx - i, cz + i, 863) * Math.PI * 2;
      const isWindswept =
        (c.wSpires > 0.35 && h > 28.0 && h <= 68.0) || (isBay && h > 7.5);
      if (isWindswept && seed < 0.08) {
        const sc = 0.78 + hash2D(cx + i, cz - i, 853) * 0.45;
        pushInst("snags", x, h, z, sc, rot, -0.5, seed, 0.0);
        colliders.push({ x, z, r: 0.42 * sc });
        continue;
      }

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
          const fh = getTerrainHeight(fx, fz, fc);
          const fn = getTerrainNormal(fx, fz);
          if (
            fc.poolMask <= 0.45 &&
            fh > WATER_LEVEL + 0.45 &&
            fn[1] >= 0.82 &&
            getPathMask(fx, fz) <= 0.35 &&
            !nearChunkCollider(fx, fz, 0.55)
          ) {
            const fsc = 0.78 + seed * 0.48;
            const fernSink = (1.0 - fn[1]) * fsc * 0.65 + 0.04;
            pushInst(
              "ferns",
              fx,
              fh - fernSink,
              fz,
              fsc,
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
      const h = getTerrainHeight(x, z, c);
      if (h < WATER_LEVEL + 0.12) continue;
      if (
        inAnyVillage(x, z, 1, 0) ||
        nearLandmark(x, z, 6.5) ||
        nearChunkCollider(x, z, 1.15) ||
        getPathMask(x, z) > 0.35
      )
        continue;
      const n = getTerrainNormal(x, z);
      if (n[1] < 0.64) continue;
      const isCoastal = h < WATER_LEVEL + 1.8;
      const isSteep = n[1] < 0.88;
      const rockChance = c.wBay > 0.4 || c.wSpires > 0.4 ? 0.48 : 0.26;
      if (!isCoastal && !isSteep && hash2D(cx * 3 + i, cz * 7, 923) > rockChance)
        continue;
      const sc = 0.68 + hash2D(cx + i, cz + i, 929) * 1.08;
      const rockTint = c.wBay > 0.45 ? 0.15 : c.wSpires > 0.4 ? 0.82 : 0.62;
      const rockSink = (1.0 - n[1]) * sc * 0.95 + 0.24 * sc;
      pushInst(
        "boulders",
        x,
        h - rockSink,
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
        const sn = getTerrainNormal(sx, sz);
        if (sn[1] < 0.62) continue;
        const ssc = sc * (0.28 + hash2D(cx - k, cz + i * 5, 949) * 0.28);
        const satSink = (1.0 - sn[1]) * ssc * 0.95 + 0.24 * ssc;
        pushInst(
          "boulders",
          sx,
          sh - satSink,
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
      const h = getTerrainHeight(x, z, c);
      if (h < WATER_LEVEL + 0.35 || h > WATER_LEVEL + 0.65) continue;
      if (inAnyVillage(x, z, 1, 0)) continue;
      const n = getTerrainNormal(x, z);
      if (n[1] < 0.88) continue;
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
    const coverCount = midClim.wTerraces > 0.35 ? 175 : 130;
    for (let i = 0; i < coverCount; i++) {
      const x = ox + hash2D(cx * 23 + i, cz, 953) * CHUNK_SIZE,
        z = oz + hash2D(cx, cz * 29 + i, 967) * CHUNK_SIZE;
      const c = getClimate(x, z);
      if (c.islandMask < 0.08 || c.poolMask > 0.45) continue;
      const h = getTerrainHeight(x, z, c);
      if (h < WATER_LEVEL + 0.55 || h > 56.0) continue;
      const pm = getPathMask(x, z);
      if (
        inAnyVillage(x, z, 0.85, 0) ||
        inAnyWaystone(x, z, 3.6) ||
        nearLandmark(x, z, 5.2) ||
        nearChunkCollider(x, z, 0.35) ||
        pm > 0.64 ||
        (pm > 0.22 && hash2D(cx + i, cz * 3, 974) < (pm - 0.22) * 2.2)
      )
        continue;
      const n = getTerrainNormal(x, z);
      if (n[1] < 0.86) continue;

      const patchN = fbm2D(x * 0.055, z * 0.055, 2, 971);
      if (hash2D(cx * 13 + i, cz * 7 + i, 975) > 0.55 + patchN * 0.55) continue;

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
          sc = 0.78 + hash2D(cx + i, cz, 977) * 0.42;
          tint = 0.72 + seed * 0.24;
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
        const flowerBand = patchN > 0.52 && i % 5 === 0;
        kind = flowerBand ? "wildflowers" : "grasses";
        sc = 0.68 + hash2D(cx + i, cz, 977) * 0.48;
        tint = 0.55 + seed * 0.22;
      } else {
        if (i < 10) kind = "ferns";
        else if (i < 24) kind = "wildflowers";
      }

      if (pm > 0.24) {
        sc *= lerp(1.0, 0.48, smoothstep(0.24, 0.62, pm));
      }
      if (kind === "ferns" && nearChunkCollider(x, z, 0.85)) continue;
      const coverSink =
        kind === "ferns"
          ? (1.0 - n[1]) * sc * 0.65 + 0.04
          : (1.0 - n[1]) * sc * 0.35 + 0.02;

      pushInst(
        kind,
        x,
        h - coverSink,
        z,
        sc,
        hash2D(cx, cz + i, 983) * 6.28,
        tint,
        seed,
      );
    }

    // Sparse Trail Breadcrumb Cairns along Path Shoulders (0.15 < pathMask < 0.35)
    for (let i = 0; i < 6; i++) {
      const x = ox + hash2D(cx * 37 + i, cz + 7, 971) * CHUNK_SIZE,
        z = oz + hash2D(cx + 11, cz * 41 + i, 973) * CHUNK_SIZE;
      const pm = getPathMask(x, z);
      if (pm <= 0.15 || pm >= 0.35) continue;
      const c = getClimate(x, z);
      if (c.islandMask < 0.12 || c.poolMask > 0.35) continue;
      const h = getTerrainHeight(x, z, c);
      if (h <= WATER_LEVEL + 0.45) continue;
      if (inAnyVillage(x, z, 1, 2.0) || nearLandmark(x, z, 5.0)) continue;
      const n = getTerrainNormal(x, z);
      if (n[1] < 0.82) continue;
      const sc = 0.85 + hash2D(cx + i, cz - i, 985) * 0.33;
      const rockTint = c.wBay > 0.45 ? 0.2 : c.wSpires > 0.4 ? 0.82 : 0.62;
      pushInst(
        "cairns",
        x,
        h - 0.04,
        z,
        sc,
        hash2D(cx - i, cz + 3, 989) * Math.PI * 2,
        rockTint,
        hash2D(cx, cz + i, 993),
      );
      colliders.push({ x, z, r: 0.42 * sc });
      break;
    }

    // Low Stylized Shrubs & Heather Clusters across Clearings & Forest Edges
    for (let i = 0; i < 14; i++) {
      const x = ox + hash2D(cx * 41 + i, cz + 5, 1009) * CHUNK_SIZE,
        z = oz + hash2D(cx + 9, cz * 43 + i, 1013) * CHUNK_SIZE;
      const c = getClimate(x, z);
      if (c.islandMask < 0.09 || c.poolMask > 0.42) continue;
      const h = getTerrainHeight(x, z, c);
      if (h < WATER_LEVEL + 0.8 || h > 64.0) continue;
      if (
        inAnyVillage(x, z, 0.92, 1.5) ||
        inAnyWaystone(x, z, 4.5) ||
        inAnyLighthouse(x, z, 14.0) ||
        nearLandmark(x, z, 5.5) ||
        getPathMask(x, z) > 0.26
      )
        continue;
      const n = getTerrainNormal(x, z);
      if (n[1] < 0.84) continue;
      const patch = fbm2D(x * 0.042, z * 0.042, 2, 1019);
      const baseChance = c.wSpires > 0.35 ? 0.28 * (1.0 - smoothstep(40, 64, h)) : c.wBay > 0.35 ? 0.48 : 0.42;
      if (hash2D(cx * 11 + i, cz * 17 + i, 1021) > baseChance * (0.45 + patch * 0.75)) continue;
      const seed = hash2D(cx + i * 3, cz - i, 1031);
      const sc = 0.75 + seed * 0.65;
      if (nearChunkCollider(x, z, 0.95 * sc)) continue;
      const shrubSink = (1.0 - n[1]) * sc * 0.85 + 0.08;
      const tint = c.wSpires > 0.35 ? 0.62 + seed * 0.28 : 0.34 + seed * 0.36;
      pushInst("shrubs", x, h - shrubSink, z, sc, hash2D(cx, cz + i, 1033) * Math.PI * 2, tint, seed);
    }

    // Mossy Fallen Logs inside Glade & Coastal Forests
    for (let i = 0; i < 3; i++) {
      const x = ox + hash2D(cx * 29 + i, cz + 13, 1039) * CHUNK_SIZE,
        z = oz + hash2D(cx + 17, cz * 31 + i, 1049) * CHUNK_SIZE;
      const c = getClimate(x, z);
      if (c.islandMask < 0.12 || c.poolMask > 0.4 || c.wSpires > 0.45) continue;
      const h = getTerrainHeight(x, z, c);
      if (h < WATER_LEVEL + 1.4 || h > 42.0) continue;
      if (
        inAnyVillage(x, z, 1.0, 4.0) ||
        inAnyWaystone(x, z, 6.0) ||
        nearLandmark(x, z, 7.0) ||
        getPathMask(x, z) > 0.22
      )
        continue;
      const n = getTerrainNormal(x, z);
      if (n[1] < 0.86) continue;
      const rawForest = fbm2D(x * 0.018, z * 0.018, 2, 809);
      if (rawForest < 0.46 || hash2D(cx * 7 + i, cz * 19, 1051) > 0.52) continue;
      const seed = hash2D(cx + i, cz + i * 5, 1061);
      const sc = 0.82 + seed * 0.45;
      const rot = hash2D(cx - i, cz + i, 1063) * Math.PI * 2;
      pushInst("fallenLogs", x, h - 0.05, z, sc, rot, -0.5, seed);
      colliders.push({ x, z, r: 0.72 * sc });
    }

    // Riparian Reeds & Cattails along Glade Springs & Sheltered Shorelines
    for (let i = 0; i < 16; i++) {
      const x = ox + hash2D(cx * 19 + i, cz + 23, 1069) * CHUNK_SIZE,
        z = oz + hash2D(cx + 29, cz * 23 + i, 1087) * CHUNK_SIZE;
      const c = getClimate(x, z);
      if (c.islandMask < 0.04) continue;
      const h = getTerrainHeight(x, z, c);
      if (h < WATER_LEVEL - 0.18 || h > WATER_LEVEL + 0.58) continue;
      const n = getTerrainNormal(x, z);
      if (n[1] < 0.90) continue;
      if (inAnyVillage(x, z, 0.85, 0) || nearLandmark(x, z, 5.0) || getPathMask(x, z) > 0.25) continue;
      const sheltered = c.poolMask > 0.15 || c.wGlade > 0.35 || Math.hypot(x - 324, z - 86) < 62 || Math.hypot(x - 304, z - 210) < 58;
      if (!sheltered && hash2D(cx + i, cz * 3, 1091) > 0.35) continue;
      const seed = hash2D(cx * 5 + i, cz + i, 1093);
      pushInst("reeds", x, h - 0.06, z, 0.78 + seed * 0.52, hash2D(cx, cz + i, 1097) * Math.PI * 2, 0.46 + seed * 0.34, seed);
    }

    // Weathered Pastoral Dry-Stone Wall Ruin Segments in Wind-Step Terraces
    if (midClim.wTerraces > 0.35) {
      for (let i = 0; i < 2; i++) {
        const x = ox + 4 + hash2D(cx * 13 + i, cz + 7, 1103) * (CHUNK_SIZE - 8),
          z = oz + 4 + hash2D(cx + 11, cz * 17 + i, 1109) * (CHUNK_SIZE - 8);
        const c = getClimate(x, z);
        if (c.wTerraces < 0.35 || c.islandMask < 0.2) continue;
        const h = getTerrainHeight(x, z, c);
        if (h < WATER_LEVEL + 1.8 || h > 28.0) continue;
        if (inAnyVillage(x, z, 0.78, 2.0) || !inAnyVillage(x, z, 2.2, 65.0)) continue;
        if (inAnyWaystone(x, z, 7.5) || nearLandmark(x, z, 8.0) || nearChunkCollider(x, z, 6.5) || getPathMask(x, z) > 0.14) continue;
        const n = getTerrainNormal(x, z);
        if (n[1] < 0.86) continue;
        if (hash2D(cx * 3 + i, cz * 11, 1117) > 0.26) continue;
        const seed = hash2D(cx + i, cz - i, 1123);
        const sc = 0.82 + seed * 0.32;
        const slopeHoriz = Math.hypot(n[0], n[2]);
        const rot = slopeHoriz > 0.04
          ? Math.atan2(n[2], n[0]) + (seed - 0.5) * 0.28
          : Math.atan2(x + 165, -(z - 290)) + (seed - 0.5) * 0.45;
        pushInst("stoneWalls", x, h - 0.12, z, sc, rot, 0.52 + seed * 0.18, seed);
        colliders.push({ x, z, r: 1.05 * sc });
      }
    }

    // Alpine Wind-Pennants along High Act 4 SPIRES_SPINE Trail Ridges (> 22m)
    if (midClim.wSpires > 0.25) {
      for (let si = 1; si < SPIRES_SPINE.length; si++) {
        const [x0, z0, h0, x1, z1, h1] = SPIRES_SPINE[si];
        const segLen = Math.hypot(x1 - x0, z1 - z0);
        const steps = Math.max(1, Math.floor(segLen / 28));
        for (let k = 1; k <= steps; k++) {
          const t = k / (steps + 1);
          const cx0 = lerp(x0, x1, t),
            cz0 = lerp(z0, z1, t);
          const dx = (x1 - x0) / segLen,
            dz = (z1 - z0) / segLen;
          const side = (si + k) % 2 === 0 ? 1 : -1;
          const px = cx0 - dz * side * 2.5,
            pz = cz0 + dx * side * 2.5;
          if (!inChunk(px, pz)) continue;
          const ph = getTerrainHeight(px, pz);
          if (ph < 22.0) continue;
          const seed = hash2D(si * 13 + k, Math.round(px), 1151);
          pushInst("pennants", px, ph - 0.08, pz, 0.92 + seed * 0.24, Math.atan2(-dz * side, dx * side), seed, seed);
          colliders.push({ x: px, z: pz, r: 0.25 });
        }
      }
    }
  }

  // ─── Zero-Pop World-Wide Distant Forest Instance Cache ──────────────────────
  function buildDistantForestData() {
    const villages = getIslandVillages();
    const waystones = getIslandWaystones();
    const lighthouses = getIslandLighthouses();
    const wg = getWorldGraph();
    const landNodes = wg.allNodes.filter((n) => n.role !== "cache");

    const conArr = [];
    const decArr = [];
    const SECTOR_SIZE = 256;
    const sectorMap = new Map();
    const getSector = (x, z) => {
      const sx = Math.floor(x / SECTOR_SIZE),
        sz = Math.floor(z / SECTOR_SIZE);
      const key = sx + "," + sz;
      let sec = sectorMap.get(key);
      if (!sec) {
        sec = {
          cx: (sx + 0.5) * SECTOR_SIZE,
          cz: (sz + 0.5) * SECTOR_SIZE,
          minY: Infinity,
          maxY: -Infinity,
          con: [],
          dec: [],
        };
        sectorMap.set(key, sec);
      }
      return sec;
    };
    const pushCon = (x, y, z, sc, rot, tint, seed, em) => {
      conArr.push(x, y, z, sc, rot, tint, seed, em);
      const sec = getSector(x, z);
      sec.con.push(x, y, z, sc, rot, tint, seed, em);
      if (y < sec.minY) sec.minY = y;
      if (y + 13 * sc > sec.maxY) sec.maxY = y + 13 * sc;
    };
    const pushDec = (x, y, z, sc, rot, tint, seed, em) => {
      decArr.push(x, y, z, sc, rot, tint, seed, em);
      const sec = getSector(x, z);
      sec.dec.push(x, y, z, sc, rot, tint, seed, em);
      if (y < sec.minY) sec.minY = y;
      if (y + 12 * sc > sec.maxY) sec.maxY = y + 12 * sc;
    };

    const maxC = Math.ceil((ISLAND.radius + 96) / CHUNK_SIZE);
    for (let cz = -maxC; cz <= maxC; cz++) {
      for (let cx = -maxC; cx <= maxC; cx++) {
        const ox = cx * CHUNK_SIZE,
          oz = cz * CHUNK_SIZE;
        const midX = ox + CHUNK_SIZE * 0.5,
          midZ = oz + CHUNK_SIZE * 0.5;
        if (Math.hypot(midX, midZ) > ISLAND.radius + 110) continue;
        const midClim = getClimate(midX, midZ);
        if (midClim.islandMask < 0.03) continue;

        const TREE_GRID = 5;
        const TREE_CELL = CHUNK_SIZE / TREE_GRID;
        for (let i = 0; i < TREE_GRID * TREE_GRID; i++) {
          const gx = i % TREE_GRID,
            gz = (i / TREE_GRID) | 0;
          const jx = 0.24 + hash2D(cx * 31 + i, cz * 17, 811) * 0.52,
            jz = 0.24 + hash2D(cx * 19, cz * 29 + i, 823) * 0.52;
          const x = ox + (gx + jx) * TREE_CELL,
            z = oz + (gz + jz) * TREE_CELL;
          const c = getClimate(x, z);
          if (c.islandMask < 0.08 || c.poolMask > 0.45) continue;
          const h = getTerrainHeight(x, z, c);
          if (h < WATER_LEVEL + 0.85) continue;
          if (c.wSpires > 0.35 && h > 68.0) continue;

          let blocked = getPathMask(x, z) > 0.35;
          if (!blocked) {
            for (let k = 0; k < villages.length; k++) {
              if (Math.hypot(x - villages[k].x, z - villages[k].z) < villages[k].radius + 3.5) {
                blocked = true;
                break;
              }
            }
          }
          if (!blocked) {
            for (let k = 0; k < waystones.length; k++) {
              if (Math.hypot(x - waystones[k].x, z - waystones[k].z) < 6.0) {
                blocked = true;
                break;
              }
            }
          }
          if (!blocked) {
            for (let k = 0; k < lighthouses.length; k++) {
              if (Math.hypot(x - lighthouses[k].x, z - lighthouses[k].z) < 36.0) {
                blocked = true;
                break;
              }
            }
          }
          if (!blocked) {
            for (let k = 0; k < landNodes.length; k++) {
              if (Math.hypot(x - landNodes[k].x, z - landNodes[k].z) < 7.5) {
                blocked = true;
                break;
              }
            }
          }
          if (blocked) continue;

          const n = getTerrainNormal(x, z);
          if (n[1] < 0.74) continue;

          const rawForest = fbm2D(x * 0.018, z * 0.018, 2, 809);
          const isGlade = c.wGlade > 0.35;
          const isTerrace = c.wTerraces > 0.35;
          const isBay = c.wBay > 0.35;

          let dens;
          if (isGlade) {
            dens = Math.min(0.96, (0.64 + smoothstep(0.26, 0.66, rawForest) * 0.32) * 1.12);
          } else if (isTerrace) {
            const sightDist = Math.hypot(x + 82, z - 285);
            const sightClear = smoothstep(48, 115, sightDist);
            dens = smoothstep(0.54, 0.74, rawForest) * 0.46 * sightClear;
          } else if (isBay) {
            dens = h > 1.8 ? Math.min(0.96, smoothstep(0.28, 0.62, rawForest) * 0.72 * 1.12) : 0.0;
          } else {
            dens =
              smoothstep(0.44, 0.72, rawForest) *
              0.55 *
              (1.0 - smoothstep(48.0, 68.0, h));
          }
          if (hash2D(cx * 7 + i, cz * 13 + i, 839) > dens) continue;

          const seed = hash2D(cx + i * 3, cz + i * 5, 877);
          const rot = hash2D(cx - i, cz + i, 863) * Math.PI * 2;
          const isWindswept =
            (c.wSpires > 0.35 && h > 28.0 && h <= 68.0) || (isBay && h > 7.5);
          if (isWindswept && seed < 0.08) continue;

          const isConifer = isGlade
            ? seed > 0.84
            : isBay || c.wSpires > 0.35
              ? seed > 0.18
              : seed > 0.56;

          if (isGlade && !isConifer) {
            const sc = 1.05 + hash2D(cx + i, cz - i, 853) * 0.6;
            pushDec(x, h, z, sc, rot, 0.55 + seed * 0.4, seed, 1.0);
          } else {
            const sc = 0.72 + hash2D(cx + i, cz - i, 853) * 0.68;
            const tint = isConifer ? 0.35 + seed * 0.25 : 0.45 + seed * 0.42;
            if (isConifer) pushCon(x, h, z, sc, rot, tint, seed, 0.0);
            else pushDec(x, h, z, sc, rot, tint, seed, 0.0);
          }
        }
      }
    }

    // Include perched conifers atop offshore PNW sea stacks so they render from all views
    for (let si = 0; si < ISLAND.seaStacks.length; si++) {
      const st = ISLAND.seaStacks[si];
      const treeCount = st.trees !== undefined ? st.trees : 3;
      for (let ti = 0; ti < treeCount; ti++) {
        const ang =
          (ti / Math.max(1, treeCount)) * Math.PI * 2 +
          (hash2D(si * 17 + ti, 311, 719) - 0.5) * 0.45;
        const rad = st.r * (0.18 + hash2D(ti * 13, si * 23, 727) * 0.20);
        const tx = st.x + Math.cos(ang) * rad;
        const tz = st.z + Math.sin(ang) * rad;
        if (Math.hypot(tx - ISLAND.seaStack.x, tz - ISLAND.seaStack.z) < 36.0)
          continue;
        const th = getTerrainHeight(tx, tz);
        if (th < WATER_LEVEL + 4.5) continue;
        const seed = hash2D(si + 11, ti + 29, 733);
        const sc = 0.56 + seed * 0.34;
        const rot = hash2D(si * 7, ti * 19, 739) * Math.PI * 2;
        pushCon(tx, th - 0.12, tz, sc, rot, 0.32 + seed * 0.26, seed, 0.0);
      }
    }

    const sectors = [];
    const halfDiag = SECTOR_SIZE * 0.707107;
    for (const sec of sectorMap.values()) {
      const cy = isFinite(sec.minY) ? (sec.minY + sec.maxY) * 0.5 : 0;
      const halfY = isFinite(sec.minY) ? (sec.maxY - sec.minY) * 0.5 + 8 : 20;
      sectors.push({
        cx: sec.cx,
        cy,
        cz: sec.cz,
        r: Math.hypot(halfDiag, halfY),
        conifers: new Float32Array(sec.con),
        conCount: sec.con.length / 8,
        decids: new Float32Array(sec.dec),
        decCount: sec.dec.length / 8,
      });
    }

    return {
      conifers: new Float32Array(conArr),
      conCount: conArr.length / 8,
      decids: new Float32Array(decArr),
      decCount: decArr.length / 8,
      sectors,
    };
  }

  Object.assign(W, {
    clamp,
    lerp,
    smoothstep,
    WATER_LEVEL,
    CHUNK_SIZE,
    PATH_MASK_BOUNDS,
    ISLAND,
    PROP_TYPES,
    FORAGE_ITEMS: W.FORAGE_ITEMS,
    KEEPSAKE_ITEMS: W.KEEPSAKE_ITEMS,
    discoveredWaystones,
    attunedRelays,
    discoveredJournal,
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
    getWorldGraph,
    getPathMask,
    uploadPathMaskTex,
    getNearestVillage,
    getNearestWaystone,
    getNearestLighthouse,
    getNearestRelay,
    getWaystoneLore,
    getTerrainHeight,
    getTerrainNormal,
    textures,
    meshes,
    generateTextures,
    buildMeshes,
    populateChunkProps,
    buildDistantForestData,
  });
})();
