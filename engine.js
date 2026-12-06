(() => {
  "use strict";
  const W = window.WorldApp;
  const $ = (id) => document.getElementById(id);
  const {
    clamp,
    lerp,
    smoothstep,
    WATER_LEVEL,
    CHUNK_SIZE,
    ISLAND,
    PROP_TYPES,
    KEEPSAKE_ITEMS,
    discoveredWaystones,
    attunedRelays,
    discoveredJournal,
    hash2D,
    fbm2D,
    getClimate,
    getRegionInfo,
    getBiomeName,
    getIslandWaystones,
    getIslandDocks,
    getWorldGraph,
    getPathMask,
    getNearestVillage,
    getNearestWaystone,
    getNearestLighthouse,
    getNearestRelay,
    getWaystoneLore,
    getTerrainHeight,
    getRawHeight,
    getTerrainNormal,
    textures,
    meshes,
  } = W;

  const FORAGE_DRAW_DEFS = [
    ["forage_river_stone", "forageRiverStone", "river_stone"],
    ["forage_white_aster", "forageWhiteAster", "white_aster"],
    ["forage_malachite_shard", "forageMalachite", "malachite_shard"],
    ["forage_sea_glass", "forageSeaGlass", "sea_glass"],
    ["forage_alpine_thyme", "forageAlpineThyme", "alpine_thyme"],
  ];

  // ─── Matrix & Frustum Math ──────────────────────────────────────────────
  const M4 = {
    persp(fov, asp, n, f) {
      const t = 1 / Math.tan(fov * 0.5),
        nf = 1 / (n - f);
      return new Float32Array([
        t / asp,
        0,
        0,
        0,
        0,
        t,
        0,
        0,
        0,
        0,
        (f + n) * nf,
        -1,
        0,
        0,
        2 * f * n * nf,
        0,
      ]);
    },
    ortho(l, r, b, t, n, f) {
      return new Float32Array([
        2 / (r - l),
        0,
        0,
        0,
        0,
        2 / (t - b),
        0,
        0,
        0,
        0,
        -2 / (f - n),
        0,
        -(r + l) / (r - l),
        -(t + b) / (t - b),
        -(f + n) / (f - n),
        1,
      ]);
    },
    lookAt(e, c, u) {
      let zx = e[0] - c[0],
        zy = e[1] - c[1],
        zz = e[2] - c[2];
      let rl = 1 / Math.hypot(zx, zy, zz);
      zx *= rl;
      zy *= rl;
      zz *= rl;
      let xx = u[1] * zz - u[2] * zy,
        xy = u[2] * zx - u[0] * zz,
        xz = u[0] * zy - u[1] * zx;
      rl = 1 / (Math.hypot(xx, xy, xz) || 1);
      xx *= rl;
      xy *= rl;
      xz *= rl;
      const yx = zy * xz - zz * xy,
        yy = zz * xx - zx * xz,
        yz = zx * xy - zy * xx;
      return new Float32Array([
        xx,
        yx,
        zx,
        0,
        xy,
        yy,
        zy,
        0,
        xz,
        yz,
        zz,
        0,
        -(xx * e[0] + xy * e[1] + xz * e[2]),
        -(yx * e[0] + yy * e[1] + yz * e[2]),
        -(zx * e[0] + zy * e[1] + zz * e[2]),
        1,
      ]);
    },
    mul(a, b) {
      const o = new Float32Array(16);
      for (let i = 0; i < 4; i++)
        for (let j = 0; j < 4; j++)
          o[j * 4 + i] =
            a[i] * b[j * 4] +
            a[4 + i] * b[j * 4 + 1] +
            a[8 + i] * b[j * 4 + 2] +
            a[12 + i] * b[j * 4 + 3];
      return o;
    },
  };
  function extractFrustum(m) {
    const p = [
      [m[3] + m[0], m[7] + m[4], m[11] + m[8], m[15] + m[12]],
      [m[3] - m[0], m[7] - m[4], m[11] - m[8], m[15] - m[12]],
      [m[3] + m[1], m[7] + m[5], m[11] + m[9], m[15] + m[13]],
      [m[3] - m[1], m[7] - m[5], m[11] - m[9], m[15] - m[13]],
      [m[3] + m[2], m[7] + m[6], m[11] + m[10], m[15] + m[14]],
      [m[3] - m[2], m[7] - m[6], m[11] - m[10], m[15] - m[14]],
    ];
    for (const pl of p) {
      const inv = 1 / Math.hypot(pl[0], pl[1], pl[2]);
      pl[0] *= inv;
      pl[1] *= inv;
      pl[2] *= inv;
      pl[3] *= inv;
    }
    return p;
  }
  function sphereInFrustum(planes, x, y, z, r) {
    for (let i = 0; i < 6; i++) {
      const pl = planes[i];
      if (pl[0] * x + pl[1] * y + pl[2] * z + pl[3] < -r) return false;
    }
    return true;
  }

  // ─── WebGL2 Init & Uniform Cache ────────────────────────────────────────
  const canvas = $("gl");
  const gl = canvas.getContext("webgl2", {
    antialias: false,
    powerPreference: "high-performance",
    preserveDrawingBuffer: false,
  });
  if (!gl) {
    alert("WebGL2 is required to run this procedural world.");
    return;
  }
  const hasFloatRT = !!gl.getExtension("EXT_color_buffer_float");
  gl.getExtension("OES_texture_float_linear");

  const uLoc =
    W.uLoc ||
    (() => {
      const cache = new WeakMap();
      return (prog, name) => {
        let m = cache.get(prog);
        if (!m) {
          m = new Map();
          cache.set(prog, m);
        }
        if (!m.has(name)) m.set(name, gl.getUniformLocation(prog, name));
        return m.get(name);
      };
    })();

  // ─── Presets & State ────────────────────────────────────────────────────
  const ATMOS = {
    quietMorning: {
      sunElev: 0.30,
      sunAz: 1.18,
      sunCol: [2.75, 2.52, 2.18],
      zenith: [0.16, 0.38, 0.72],
      horizon: [0.62, 0.75, 0.88],
      fog: [0.58, 0.70, 0.82],
      fogDensity: 0.0021,
      exp: 1.02,
    },
    golden: {
      sunElev: 0.28,
      sunAz: 0.92,
      sunCol: [2.95, 2.22, 1.38],
      zenith: [0.14, 0.42, 0.84],
      horizon: [0.98, 0.78, 0.56],
      fog: [0.8, 0.76, 0.68],
      fogDensity: 0.0022,
      exp: 1.04,
    },
    morning: {
      sunElev: 0.42,
      sunAz: 1.32,
      sunCol: [2.72, 2.46, 2.08],
      zenith: [0.18, 0.48, 0.88],
      horizon: [0.8, 0.9, 0.98],
      fog: [0.74, 0.84, 0.92],
      fogDensity: 0.0022,
      exp: 1.02,
    },
    noon: {
      sunElev: 1.05,
      sunAz: 0.68,
      sunCol: [2.85, 2.72, 2.48],
      zenith: [0.12, 0.44, 0.9],
      horizon: [0.72, 0.88, 0.98],
      fog: [0.7, 0.82, 0.92],
      fogDensity: 0.0022,
      exp: 0.95,
    },
    overcast: {
      sunElev: 0.58,
      sunAz: 1.15,
      sunCol: [1.52, 1.56, 1.62],
      zenith: [0.38, 0.45, 0.56],
      horizon: [0.68, 0.72, 0.78],
      fog: [0.62, 0.66, 0.72],
      fogDensity: 0.0056,
      exp: 1.06,
    },
    blue: {
      sunElev: 0.05,
      sunAz: 0.55,
      sunCol: [0.88, 0.94, 1.38],
      zenith: [0.05, 0.11, 0.24],
      horizon: [0.22, 0.34, 0.54],
      fog: [0.16, 0.24, 0.38],
      fogDensity: 0.0048,
      exp: 1.16,
    },
    night: {
      sunElev: -0.06,
      sunAz: 0.45,
      sunCol: [0.38, 0.50, 0.82],
      zenith: [0.014, 0.030, 0.072],
      horizon: [0.048, 0.088, 0.162],
      fog: [0.042, 0.074, 0.138],
      fogDensity: 0.0022,
      exp: 1.24,
    },
  };
  const QUALITY = {
    balanced: {
      viewRadius: 3,
      shadowSize: 1024,
      shadowRadius: 42,
      maxDpr: 1.0,
      gridN: 16,
    },
    high: {
      viewRadius: 4,
      shadowSize: 1536,
      shadowRadius: 54,
      maxDpr: 1.15,
      gridN: 20,
    },
    ultra: {
      viewRadius: 5,
      shadowSize: 2048,
      shadowRadius: 64,
      maxDpr: 1.65,
      gridN: 24,
    },
  };

  let targetAtmo = { ...ATMOS.quietMorning };
  let currentAtmo = JSON.parse(JSON.stringify(ATMOS.quietMorning));
  let storyMode = true;
  const subsystems = [0, 0, 0, 0]; // [0]: audioStride, [1]: optical, [2]: telemetry, [3]: flight
  const targetSubsystems = [0, 0, 0, 0];
  const provincePower = [0, 0, 0, 0];
  const targetProvincePower = [0, 0, 0, 0];
  const wildlifeState = {
    ecoInsects: 0,
    ecoBirds: 0,
    ecoHares: 0,
    ecoDeer: 0,
    butterflies: [],
    dragonflies: [],
    hares: [],
    deer: [],
    nextId: 1,
  };
  const PLACE_NAMES = [
    "The Wind-Step Terraces",
    "Sun-Spring Glade",
    "Mirror-Tide Bay",
    "Cloud-Crowned Spires",
  ];
  const REGION_STAGE = { terraces: 0, glade: 1, bay: 2, spires: 3 };
  const REGION_ORDER = ["terraces", "glade", "bay", "spires"];
  const MIST_TOASTS = [
    "The mist ahead is too thick to see the path. Wake the tall stone in the Terraces first.",
    "Sea-fog hides the slope below. Wake the Glade Waystone to clear the air.",
    "Freezing clouds cover the mountain pass. Wake the Bay Waystone first.",
  ];
  const TASK_COMPLETE_TOASTS = [
    "All three hearths lit — the terrace singing stones are ready!",
    "Both sun-mirrors turned — the glade singing stones are ready!",
    "Both channel lanterns lit — the bay singing stones are ready!",
    "Both ridge wind-vanes cleared — the high ridge singing stone is ready!",
  ];
  const STONE_LOCKED_HINTS = [
    "The stone is numb with frost. Warmth from the terrace hearths has not reached it yet.",
    "The singing stone is quiet — turn the two brass sun-mirrors first",
    "The singing stone is dark — light the two channel lanterns first",
    "The singing stone is frosted shut — clear rime ice from the wind-vanes first",
  ];
  const WAYSTONE_LOCKED_PROMPTS = [
    "[E] Touch Tall Stone",
    "The Glade Waystone is quiet — turn the sun-mirrors and wake the singing stones",
    "The Bay Waystone is dark — light the channel lanterns and wake the singing stones",
    "The Spires Waystone is silent — clear the wind-vanes and wake the ridge singing stone",
  ];
  const WAYSTONE_LOCKED_TOASTS = [
    "The hearth channels run warm, though the singing stones along the ridge have yet to answer.",
    "The Glade Waystone is quiet. Turn the two brass sun-mirrors and follow the stone lines to wake the singing stones.",
    "The Bay Waystone is dark. Light the two channel lanterns and follow the stone lines to wake the singing stones.",
    "The Spires Waystone is silent. Clear rime ice from the two wind-vanes and wake the ridge singing stone.",
  ];
  const COTTAGE_DOOR_NOTES = [
    "Latched neatly outside; chairs sit tucked beneath a dusty table.",
    "Barred against frost; a dry copper kettle rests on a cold stove.",
    "Sealed with waxed cord—whoever lived here meant to return.",
    "Shutters bolted tight. Nothing inside is disturbed.",
  ];
  let visualUnlockedStage = 0.0;
  let boundaryMist = 0.0;
  let lastMistToast = -999;
  function getUnlockedStage() {
    if (!storyMode) return 3;
    if (discoveredWaystones.has("act3_bay") || targetSubsystems[2] >= 0.5)
      return 3;
    if (discoveredWaystones.has("act2_glade") || targetSubsystems[1] >= 0.5)
      return 2;
    if (discoveredWaystones.has("act1_terraces") || targetSubsystems[0] >= 0.5)
      return 1;
    return 0;
  }
  function getLockedWeight(x, z, stage = getUnlockedStage()) {
    if (stage >= 3) return 0;
    const c = getClimate(x, z);
    if (stage === 0) return c.wGlade + c.wBay + c.wSpires;
    if (stage === 1) return c.wBay + c.wSpires;
    return c.wSpires;
  }
  function getNearestUnlockedCenter(x, z, stage = getUnlockedStage()) {
    let best = ISLAND.regions.terraces;
    let bestD2 = Infinity;
    for (let i = 0; i <= Math.min(stage, 3); i++) {
      const reg = ISLAND.regions[REGION_ORDER[i]];
      if (!reg) continue;
      const d2 = (reg.x - x) * (reg.x - x) + (reg.z - z) * (reg.z - z);
      if (d2 < bestD2) {
        bestD2 = d2;
        best = reg;
      }
    }
    return best;
  }
  function isRegionUnlocked(regionId) {
    return !storyMode || (REGION_STAGE[regionId] ?? 0) <= getUnlockedStage();
  }
  function isPointUnlocked(x, z) {
    if (!storyMode) return true;
    const st = getUnlockedStage();
    if (st >= 3) return true;
    return getLockedWeight(x, z, st) <= 0.42;
  }
  W.getMistState = () => ({
    storyMode,
    unlockedStage: getUnlockedStage(),
    visualUnlockedStage,
    boundaryMist,
  });
  let userPickedAtmo = false;
  let act2AtmoApplied = false;
  let introBannerTimer = null;
  const completedTasks = new Set();
  const collectedForage = new Set();
  const hearthStates = new Map();
  let unlitChannelPulse = { timer: 0, dur: 2.0, mode: "hearths" };
  let conduitAnimDirty = false;
  const wakeUp = {
    active: false,
    elapsed: 0,
    pitchDur: 1.8,
    windDur: 2.0,
    cancelledPitch: false,
  };
  let playerLookRadians = 0;
  let playerMoveMeters = 0;
  let isPointerLocked = false;
  let touchInteractHeld = false;
  let touchJumpHeld = false;
  let gamepadInteractHeld = false;
  let prevGamepadButtons = [];
  W.completedTasks = completedTasks;
  W.collectedForage = collectedForage;
  const satchel = {
    river_stone: 0,
    white_aster: 0,
    malachite_shard: 0,
    sea_glass: 0,
    alpine_thyme: 0,
  };
  const TOOL_ORDER = [
    "white_aster",
    "malachite_shard",
    "sea_glass",
    "alpine_thyme",
    "river_stone",
  ];
  let activeTool = "white_aster";
  const marbleState = {
    hasBlue: false,
    hasGreen: false,
    pineEchoSeen: false,
    reunited: false,
    reunionSite: "cliff",
  };
  const part2State = {
    unlocked: false,
    lensMode: 0, // 0 = Painter's Eye, 1 = True Sight
  };
  let trueSightMix = 0.0;
  let painterGhostMix = 0.0;
  let revealAnimTimer = 0.0;
  W.part2State = part2State;
  const mirrorAlign = new Map();
  const vaneChips = new Map();
  W.marbleState = marbleState;
  W.mirrorAlign = mirrorAlign;
  const buffs = {
    seaGlassTimer: 0,
    thymeTimer: 0,
    malachitePulseTimer: 0,
  };
  const windPetals = [];
  const gustState = { timer: 4.5, active: 0, dirX: 1, dirZ: 0 };
  const lookBeat = { active: false, yaw: 0, pitch: 0, t: 0, dur: 2.0 };
  let painterFlash = 0.0;
  let pulseWaveColor = [1.55, 1.15, 0.42];
  let ritualHoldTimer = 0;
  const playerCairns = [];
  const infusedFires = new Map();
  const skippingStones = [];
  let bestStoneSkips = 0;
  let waystoneHoldTimer = 0;
  let activeWorldPlay = null;
  let journalTab = "journal";
  const isTelemetryOnline = () => !storyMode || subsystems[2] >= 0.5;
  function syncSubsystemHUD() {
    const offline = !isTelemetryOnline();
    $("compass-wrap").classList.toggle("subsystem-offline", offline);
    $("minimap-wrap").classList.toggle("subsystem-offline", offline);
    if ($("t-fly")) {
      $("t-fly").classList.toggle("touch-hidden", storyMode && subsystems[3] < 0.5);
    }
    updateLensHUD();
  }
  function updateLensHUD() {
    document.body.classList.toggle("part2-unlocked", !!part2State.unlocked);
    const isTS = part2State.unlocked && part2State.lensMode === 1;
    const pill = $("lens-pill");
    if (pill) {
      pill.classList.toggle("true-sight", isTS);
      pill.innerHTML = isTS
        ? `<b>True Sight</b> · [O] Painter's Eye`
        : `<b>Painter's Eye</b> · [O] True Sight`;
    }
    const btn = $("lens-toggle-btn");
    if (btn) {
      btn.textContent = isTS ? "Lens: True Sight (O)" : "Lens: Painter's Eye (O)";
      btn.classList.toggle("active", isTS);
      btn.classList.toggle("cyan-active", !isTS);
    }
    if ($("t-lens")) {
      $("t-lens").classList.toggle("touch-hidden", !part2State.unlocked);
      $("t-lens").textContent = isTS ? "Painter's Eye" : "True Sight";
    }
  }
  let currentAtmoKey = "quietMorning";
  function setAtmoPreset(key, isUser = false) {
    const preset = ATMOS[key];
    if (!preset) return;
    currentAtmoKey = key;
    targetAtmo = { ...preset };
    document.querySelectorAll("[data-atmo]").forEach((b) => {
      b.classList.toggle("active", b.dataset.atmo === key);
    });
    $("sun-slider").value = targetAtmo.sunElev;
    if (isUser) userPickedAtmo = true;
  }
  const pulseWave = { active: false, x: 0, z: 0, radius: 0, intensity: 0 };
  let dayCycleOn = false,
    dayCycleAngle = 0.22,
    manualSunElev = null,
    atmoCloudBoost = 0.0,
    ssaoEnabled = true;
  let weatherMode = "auto";
  const weatherState = {
    rain: 0,
    snow: 0,
    wetness: 0,
    storm: 0,
    lightning: 0,
    nextBolt: 6,
  };
  let qKey = "high",
    qCfg = QUALITY.high,
    adaptiveDpr = Math.min(window.devicePixelRatio || 1, qCfg.maxDpr);
  let fogMultiplier = 1.0,
    windStrength = 1.0;
  let dofAmount = 0.0,
    focusDist = 18.0;
  let lanternOn = false,
    capturePhotoNextFrame = false,
    timeFrozen = false,
    simTime = 0,
    userFov = 62;
  let tourMode = false,
    tourTime = 0;
  const swoop = {
    active: false,
    t: 0,
    dur: 2.5,
    sx: 0,
    sy: 0,
    sz: 0,
    ex: 0,
    ey: 0,
    ez: 0,
    eyaw: 0,
  };

  // ─── Framebuffers ───────────────────────────────────────────────────────
  const fbos = { shadowSize: 1536 };
  function createRTex(w, h, internalFmt, fmt, type, nearest = false) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, w, h, 0, fmt, type, null);
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      nearest ? gl.NEAREST : gl.LINEAR,
    );
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MAG_FILTER,
      nearest ? gl.NEAREST : gl.LINEAR,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  function rebuildShadowFBO(sz) {
    if (fbos.shFBO) {
      gl.deleteFramebuffer(fbos.shFBO);
      gl.deleteTexture(fbos.shTex);
    }
    fbos.shadowSize = sz;
    fbos.shTex = createRTex(
      sz,
      sz,
      gl.DEPTH_COMPONENT24,
      gl.DEPTH_COMPONENT,
      gl.UNSIGNED_INT,
      true,
    );
    fbos.shFBO = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.shFBO);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.DEPTH_ATTACHMENT,
      gl.TEXTURE_2D,
      fbos.shTex,
      0,
    );
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  function rebuildScreenFBOs(w, h) {
    const del = (k) => {
      if (fbos[k]) {
        gl.deleteFramebuffer(fbos[k]);
        fbos[k] = null;
      }
    };
    const delT = (k) => {
      if (fbos[k]) {
        gl.deleteTexture(fbos[k]);
        fbos[k] = null;
      }
    };
    [
      "hdrFBO",
      "reflFBO",
      "ssaoFBO",
      "ssaoBlurFBO",
      "rayFBO",
      "rayBlurFBO",
      "bFBO1",
      "bFBO2",
    ].forEach(del);
    [
      "hdrCol",
      "hdrOcc",
      "hdrDepth",
      "reflCol",
      "reflDepth",
      "ssaoTex",
      "ssaoBlurTex",
      "rayTex",
      "rayBlurTex",
      "bTex1",
      "bTex2",
    ].forEach(delT);

    const iFmt = hasFloatRT ? gl.RGBA16F : gl.RGBA8;
    const tType = hasFloatRT ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    fbos.hdrCol = createRTex(w, h, iFmt, gl.RGBA, tType);
    fbos.hdrOcc = createRTex(w, h, iFmt, gl.RGBA, tType);
    fbos.hdrDepth = createRTex(
      w,
      h,
      gl.DEPTH_COMPONENT24,
      gl.DEPTH_COMPONENT,
      gl.UNSIGNED_INT,
      true,
    );
    fbos.hdrFBO = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.hdrFBO);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      fbos.hdrCol,
      0,
    );
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT1,
      gl.TEXTURE_2D,
      fbos.hdrOcc,
      0,
    );
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.DEPTH_ATTACHMENT,
      gl.TEXTURE_2D,
      fbos.hdrDepth,
      0,
    );
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);

    fbos.reflCol = createRTex(w, h, iFmt, gl.RGBA, tType);
    fbos.reflDepth = createRTex(
      w,
      h,
      gl.DEPTH_COMPONENT24,
      gl.DEPTH_COMPONENT,
      gl.UNSIGNED_INT,
      true,
    );
    fbos.reflFBO = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.reflFBO);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      fbos.reflCol,
      0,
    );
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.DEPTH_ATTACHMENT,
      gl.TEXTURE_2D,
      fbos.reflDepth,
      0,
    );

    const mkSimple = (rw, rh, fk, tk) => {
      fbos[tk] = createRTex(rw, rh, iFmt, gl.RGBA, tType);
      fbos[fk] = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos[fk]);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        fbos[tk],
        0,
      );
    };
    const hw = Math.max(1, w >> 1),
      hh = Math.max(1, h >> 1);
    const qw = Math.max(1, w >> 2),
      qh = Math.max(1, h >> 2);
    mkSimple(qw, qh, "ssaoFBO", "ssaoTex");
    mkSimple(qw, qh, "ssaoBlurFBO", "ssaoBlurTex");
    mkSimple(hw, hh, "rayFBO", "rayTex");
    mkSimple(hw, hh, "rayBlurFBO", "rayBlurTex");
    mkSimple(qw, qh, "bFBO1", "bTex1");
    mkSimple(qw, qh, "bFBO2", "bTex2");
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // ─── Chunk Generation & Per-Chunk Instancing ────────────────────────────
  const chunks = new Map();
  let chunksVersion = 0;
  let gridIBO = null,
    gridIdxCount = 0,
    builtGridN = 0;

  function ensureGridIBO(N) {
    if (builtGridN === N && gridIBO) return;
    if (gridIBO) gl.deleteBuffer(gridIBO);
    const idx = [];
    for (let z = 0; z < N; z++)
      for (let x = 0; x < N; x++) {
        const a = z * (N + 1) + x,
          b = a + N + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    gridIBO = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gridIBO);
    gl.bufferData(
      gl.ELEMENT_ARRAY_BUFFER,
      new Uint16Array(idx),
      gl.STATIC_DRAW,
    );
    gridIdxCount = idx.length;
    builtGridN = N;
  }

  function createChunk(cx, cz) {
    const N = qCfg.gridN;
    ensureGridIBO(N);
    const ox = cx * CHUNK_SIZE,
      oz = cz * CHUNK_SIZE,
      step = CHUNK_SIZE / N;
    const stride = N + 3;
    const hGrid = new Float32Array(stride * stride);
    const cGrid = new Array((N + 1) * (N + 1));
    for (let iz = -1; iz <= N + 1; iz++) {
      const wz = oz + iz * step;
      const inZ = iz >= 0 && iz <= N;
      for (let ix = -1; ix <= N + 1; ix++) {
        const wx = ox + ix * step;
        const c = getClimate(wx, wz);
        if (inZ && ix >= 0 && ix <= N) cGrid[iz * (N + 1) + ix] = c;
        hGrid[(iz + 1) * stride + (ix + 1)] = getTerrainHeight(wx, wz, c);
      }
    }
    const lists = {};
    for (const k of PROP_TYPES) lists[k] = [];
    const colliders = [];
    const pushInst = (k, x, y, z, sc, rot, tint, seed, em = 0) =>
      lists[k].push(x, y, z, sc, rot, tint, seed, em);
    W.populateChunkProps(cx, cz, ox, oz, pushInst, colliders);

    const vCount = (N + 1) * (N + 1);
    const tPos = new Float32Array(vCount * 3),
      tNorm = new Float32Array(vCount * 3),
      tBiome = new Float32Array(vCount * 4),
      tGround = new Float32Array(vCount * 3);
    const wPos = new Float32Array(vCount * 3),
      wDep = new Float32Array(vCount);
    let minY = 999,
      maxY = -999,
      hasWater = false,
      vi = 0;

    const applyPropAO = (arr, wx, wz, baseR, strength, ao) => {
      for (let i = 0; i < arr.length; i += 8) {
        const dx = wx - arr[i],
          dz = wz - arr[i + 2],
          r = baseR * arr[i + 3];
        const d2 = dx * dx + dz * dz;
        if (d2 < r * r) {
          const f = 1 - Math.sqrt(d2) / r;
          ao *= 1 - f * f * strength;
        }
      }
      return ao;
    };

    for (let iz = 0; iz <= N; iz++)
      for (let ix = 0; ix <= N; ix++) {
        const wx = ox + ix * step,
          wz = oz + iz * step;
        const gi = (iz + 1) * stride + (ix + 1);
        const h = hGrid[gi];
        const nx = hGrid[gi - 1] - hGrid[gi + 1],
          ny = 2 * step,
          nz = hGrid[gi - stride] - hGrid[gi + stride];
        const invN = 1 / Math.hypot(nx, ny, nz);
        const nyNorm = ny * invN;
        const c = cGrid[iz * (N + 1) + ix];
        if (h < minY) minY = h;
        if (h > maxY) maxY = h;
        const v = getNearestVillage(wx, wz);
        const vPath =
          v && v.dist < v.radius * 0.92
            ? 1.0 - smoothstep(v.radius * 0.45, v.radius * 0.92, v.dist)
            : 0;
        const snow = clamp(
          smoothstep(82.0, 122.0, h) * smoothstep(0.45, 0.72, nyNorm),
          0,
          1,
        );
        const rawForest = fbm2D(wx * 0.018, wz * 0.018, 2, 809);
        const sparseWeight = clamp(c.wTerraces + c.wSpires, 0, 1);
        const forestMask = lerp(
          smoothstep(0.32, 0.68, rawForest),
          smoothstep(0.56, 0.72, rawForest),
          sparseWeight,
        );
        const canopyZone =
          smoothstep(WATER_LEVEL + 0.85, WATER_LEVEL + 2.5, h) *
          (1.0 - smoothstep(24.0, 28.0, h)) *
          smoothstep(0.72, 0.88, nyNorm) *
          (v && v.dist < v.radius + 4.5
            ? smoothstep(v.radius + 1.5, v.radius + 4.5, v.dist)
            : 1.0);
        let vertAO =
          1.0 -
          clamp(forestMask * (0.55 + c.moisture * 0.45), 0, 1) *
            canopyZone *
            0.22;
        vertAO = applyPropAO(lists.cottages, wx, wz, 4.2, 0.32, vertAO);
        vertAO = applyPropAO(lists.arbors, wx, wz, 3.6, 0.28, vertAO);
        vertAO = applyPropAO(lists.weatherStations, wx, wz, 4.2, 0.28, vertAO);
        vertAO = applyPropAO(lists.glasshouses, wx, wz, 4.4, 0.24, vertAO);
        vertAO = applyPropAO(lists.chalkWalls, wx, wz, 3.2, 0.24, vertAO);
        vertAO = applyPropAO(lists.aqueductArches, wx, wz, 4.2, 0.28, vertAO);
        vertAO = applyPropAO(lists.relays, wx, wz, 2.2, 0.22, vertAO);
        vertAO = applyPropAO(lists.windVanes, wx, wz, 1.8, 0.2, vertAO);
        vertAO = applyPropAO(lists.sunMirrors, wx, wz, 1.8, 0.2, vertAO);
        vertAO = applyPropAO(lists.lighthouses, wx, wz, 5.5, 0.3, vertAO);
        vertAO = applyPropAO(lists.waystones, wx, wz, 2.8, 0.24, vertAO);
        vertAO = applyPropAO(lists.conifers, wx, wz, 2.4, 0.2, vertAO);
        vertAO = applyPropAO(lists.decids, wx, wz, 2.4, 0.2, vertAO);
        vertAO = applyPropAO(lists.snags, wx, wz, 2.0, 0.16, vertAO);
        vertAO = applyPropAO(lists.boulders, wx, wz, 1.8, 0.2, vertAO);
        vertAO = applyPropAO(lists.fallenLogs, wx, wz, 2.0, 0.16, vertAO);
        vertAO = applyPropAO(lists.stoneWalls, wx, wz, 2.4, 0.22, vertAO);

        const i2 = vi * 3,
          i3 = vi * 3,
          i4 = vi * 4;
        tPos[i3] = wx;
        tPos[i3 + 1] = h;
        tPos[i3 + 2] = wz;
        tNorm[i3] = nx * invN;
        tNorm[i3 + 1] = nyNorm;
        tNorm[i3 + 2] = nz * invN;
        tBiome[i4] = c.wTerraces;
        tBiome[i4 + 1] = c.wGlade;
        tBiome[i4 + 2] = snow;
        tBiome[i4 + 3] = vPath;
        tGround[i2] = clamp(vertAO, 0.46, 1.0);
        tGround[i2 + 1] = c.wBay;
        tGround[i2 + 2] = c.wSpires;
        const dep = WATER_LEVEL - h;
        if (dep > -0.35) hasWater = true;
        wPos[i3] = wx;
        wPos[i3 + 1] = WATER_LEVEL;
        wPos[i3 + 2] = wz;
        wDep[vi] = dep > 0 ? dep : 0;
        vi++;
      }

    const tVAO = gl.createVertexArray();
    gl.bindVertexArray(tVAO);
    const bufs = [];
    const addB = (loc, arr, sz) => {
      const b = gl.createBuffer();
      bufs.push(b);
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, 0, 0);
    };
    addB(0, tPos, 3);
    addB(1, tNorm, 3);
    addB(2, tBiome, 4);
    addB(3, tGround, 3);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gridIBO);

    let wVAO = null;
    if (hasWater) {
      wVAO = gl.createVertexArray();
      gl.bindVertexArray(wVAO);
      addB(0, wPos, 3);
      addB(1, wDep, 1);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gridIBO);
    }
    gl.bindVertexArray(null);

    const instBufs = {};
    for (const k of PROP_TYPES) {
      if (!lists[k].length) continue;
      const b = gl.createBuffer();
      bufs.push(b);
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array(lists[k]),
        gl.STATIC_DRAW,
      );
      instBufs[k] = { buf: b, count: lists[k].length / 8 };
    }
    const conduitMeta = [];
    if (lists.conduits.length) {
      const segs = getWorldGraph().conduitSegments;
      for (let j = 0; j < lists.conduits.length; j += 8) {
        const sx = lists.conduits[j],
          sz = lists.conduits[j + 2];
        let bestSeg = null,
          bestD = 0.6;
        for (let k = 0; k < segs.length; k++) {
          const d = Math.hypot(sx - segs[k].x, sz - segs[k].z);
          if (d < bestD) {
            bestD = d;
            bestSeg = segs[k];
          }
        }
        conduitMeta.push({
          idx: j,
          relayId: bestSeg ? bestSeg.relayId : null,
          hearthId: bestSeg ? bestSeg.hearthId : null,
          tAlong: bestSeg ? bestSeg.tAlong : 0,
        });
      }
    }
    return {
      cx,
      cz,
      ox,
      oz,
      minY,
      maxY,
      tVAO,
      wVAO,
      bufs,
      lists,
      instBufs,
      conduitMeta,
      colliders,
    };
  }

  function destroyChunk(ch) {
    gl.deleteVertexArray(ch.tVAO);
    if (ch.wVAO) gl.deleteVertexArray(ch.wVAO);
    for (const b of ch.bufs) gl.deleteBuffer(b);
  }
  function refreshWaystoneVisual(w) {
    const key = `${Math.floor(w.x / CHUNK_SIZE)},${Math.floor(w.z / CHUNK_SIZE)}`;
    const ch = chunks.get(key);
    if (!ch || !ch.lists.waystones.length) return;
    for (let j = 0; j < ch.lists.waystones.length; j += 8) {
      if (
        Math.hypot(
          ch.lists.waystones[j] - w.x,
          ch.lists.waystones[j + 2] - w.z,
        ) < 1.0
      )
        ch.lists.waystones[j + 7] = 1.0;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, ch.instBufs.waystones.buf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(ch.lists.waystones));
  }
  function refreshRelayVisual(r) {
    for (const ch of chunks.values()) {
      if (!ch.lists.relays.length) continue;
      let dirty = false;
      for (let j = 0; j < ch.lists.relays.length; j += 8) {
        if (
          Math.hypot(ch.lists.relays[j] - r.x, ch.lists.relays[j + 2] - r.z) <
          6.0
        ) {
          ch.lists.relays[j + 7] = 1.0;
          dirty = true;
        }
      }
      if (dirty) {
        gl.bindBuffer(gl.ARRAY_BUFFER, ch.instBufs.relays.buf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(ch.lists.relays));
      }
    }
  }
  function refreshTaskVisual(tn) {
    const pType = tn.propType || "cairns";
    const hs = tn.taskKey === "hearths" ? hearthStates.get(tn.id) : null;
    const emVal =
      tn.taskKey === "hearths"
        ? hs && hs.lit
          ? Math.max(0.02, smoothstep(0, 1, hs.igniteT / 0.6))
          : 0.0
        : tn.taskKey === "prisms"
          ? completedTasks.has(tn.id)
            ? 1.0
            : (mirrorAlign.get(tn.id) || 0) / (tn.alignSteps || 3)
          : 1.0;
    for (const ch of chunks.values()) {
      const list = ch.lists[pType];
      const ib = ch.instBufs[pType];
      if (!list || !list.length || !ib) continue;
      let dirty = false;
      for (let j = 0; j < list.length; j += 8) {
        if (Math.hypot(list[j] - tn.x, list[j + 2] - tn.z) < 2.2) {
          list[j + 7] = emVal;
          dirty = true;
        }
      }
      if (dirty) {
        gl.bindBuffer(gl.ARRAY_BUFFER, ib.buf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(list));
      }
    }
  }
  function refreshChalkWallMarble() {
    const em = marbleState.hasBlue ? 1.0 : 0.0;
    for (const ch of chunks.values()) {
      const list = ch.lists.chalkWalls;
      const ib = ch.instBufs.chalkWalls;
      if (!list || !list.length || !ib) continue;
      for (let j = 0; j < list.length; j += 8) list[j + 7] = em;
      gl.bindBuffer(gl.ARRAY_BUFFER, ib.buf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(list));
    }
  }
  function refreshMarenWorkshopVisual() {
    const wg = getWorldGraph();
    const mw = wg.nodeById.maren_workshop;
    if (!mw) return;
    const em = discoveredJournal.has("maren_workshop") ? 1.0 : 0.0;
    for (const ch of chunks.values()) {
      const list = ch.lists.cottages;
      const ib = ch.instBufs.cottages;
      if (!list || !list.length || !ib) continue;
      let dirty = false;
      for (let j = 0; j < list.length; j += 8) {
        if (Math.hypot(list[j] - mw.x, list[j + 2] - mw.z) < 2.0) {
          list[j + 7] = em;
          dirty = true;
        }
      }
      if (dirty) {
        gl.bindBuffer(gl.ARRAY_BUFFER, ib.buf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(list));
      }
    }
  }
  function refreshConduitVisual(relayId) {
    const segs = getWorldGraph().conduitSegments.filter(
      (s) => s.relayId === relayId,
    );
    if (!segs.length) return;
    for (const ch of chunks.values()) {
      if (!ch.lists.conduits.length) continue;
      let dirty = false;
      for (let j = 0; j < ch.lists.conduits.length; j += 8) {
        const cx = ch.lists.conduits[j],
          cz = ch.lists.conduits[j + 2];
        for (let i = 0; i < segs.length; i++) {
          if (Math.hypot(cx - segs[i].x, cz - segs[i].z) < 0.5) {
            ch.lists.conduits[j + 7] = 1.0;
            dirty = true;
            break;
          }
        }
      }
      if (dirty) {
        gl.bindBuffer(gl.ARRAY_BUFFER, ch.instBufs.conduits.buf);
        gl.bufferSubData(
          gl.ARRAY_BUFFER,
          0,
          new Float32Array(ch.lists.conduits),
        );
      }
    }
  }

  function updateChunks(maxChunks = 2, timeBudgetMs = 4.5) {
    const pcx = Math.floor(player.x / CHUNK_SIZE),
      pcz = Math.floor(player.z / CHUNK_SIZE);
    const R = qCfg.viewRadius;
    let changed = false;
    for (const [k, ch] of chunks) {
      if (Math.abs(ch.cx - pcx) > R + 1 || Math.abs(ch.cz - pcz) > R + 1) {
        destroyChunk(ch);
        chunks.delete(k);
        changed = true;
      }
    }
    const missing = [];
    for (let dz = -R; dz <= R; dz++)
      for (let dx = -R; dx <= R; dx++) {
        const cx = pcx + dx,
          cz = pcz + dz,
          key = `${cx},${cz}`;
        if (!chunks.has(key)) missing.push([dx * dx + dz * dz, cx, cz, key]);
      }
    if (!missing.length) {
      if (changed) chunksVersion++;
      return;
    }
    missing.sort((a, b) => a[0] - b[0]);
    const t0 = performance.now();
    const limit = Math.min(maxChunks, missing.length);
    for (let i = 0; i < limit; i++) {
      const [, cx, cz, key] = missing[i];
      chunks.set(key, createChunk(cx, cz));
      changed = true;
      if (i > 0 && performance.now() - t0 >= timeBudgetMs) break;
    }
    if (changed) chunksVersion++;
  }

  let distantForest = null;
  function rebuildDistantForest() {
    if (distantForest) {
      if (distantForest.conBuf) gl.deleteBuffer(distantForest.conBuf);
      if (distantForest.decBuf) gl.deleteBuffer(distantForest.decBuf);
      if (distantForest.sectors) {
        for (const s of distantForest.sectors) {
          if (s.conBuf) gl.deleteBuffer(s.conBuf);
          if (s.decBuf) gl.deleteBuffer(s.decBuf);
        }
      }
      distantForest = null;
    }
    if (!W.buildDistantForestData) return;
    const df = W.buildDistantForestData();
    const sectors = [];
    if (df.sectors && df.sectors.length) {
      for (const s of df.sectors) {
        let conBuf = null;
        if (s.conCount > 0) {
          conBuf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, conBuf);
          gl.bufferData(gl.ARRAY_BUFFER, s.conifers, gl.STATIC_DRAW);
        }
        let decBuf = null;
        if (s.decCount > 0) {
          decBuf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, decBuf);
          gl.bufferData(gl.ARRAY_BUFFER, s.decids, gl.STATIC_DRAW);
        }
        sectors.push({
          cx: s.cx,
          cy: s.cy,
          cz: s.cz,
          r: s.r,
          conBuf,
          conCount: s.conCount,
          decBuf,
          decCount: s.decCount,
        });
      }
    }
    let conBuf = null;
    if (!sectors.length && df.conCount > 0) {
      conBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, conBuf);
      gl.bufferData(gl.ARRAY_BUFFER, df.conifers, gl.STATIC_DRAW);
    }
    let decBuf = null;
    if (!sectors.length && df.decCount > 0) {
      decBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, decBuf);
      gl.bufferData(gl.ARRAY_BUFFER, df.decids, gl.STATIC_DRAW);
    }
    distantForest = {
      conBuf,
      conCount: df.conCount,
      decBuf,
      decCount: df.decCount,
      sectors,
    };
  }

  let distantSkirt = null;
  function destroyDistantSkirt() {
    if (!distantSkirt) return;
    gl.deleteVertexArray(distantSkirt.tVAO);
    if (distantSkirt.wVAO) gl.deleteVertexArray(distantSkirt.wVAO);
    for (const b of distantSkirt.bufs) gl.deleteBuffer(b);
    distantSkirt = null;
  }

  function updateDistantSkirt(pcx, pcz, R) {
    // Stage A: Build static world-space distant skirt once per world seed
    if (!distantSkirt || distantSkirt.seed !== W.seed) {
      destroyDistantSkirt();

      const M = 116;
      const OUTER_N = 14;
      const INNER_HALF = 704; // 44 * 16m = 22 * 32m chunk size
      const INNER_N = 88;
      const OUTER_SPAN = 2400 - INNER_HALF;
      const coordsX = new Float32Array(M + 1);
      const coordsZ = new Float32Array(M + 1);
      for (let i = 0; i <= M; i++) {
        let off;
        if (i < OUTER_N) {
          const t = (OUTER_N - i) / OUTER_N;
          off = -(INNER_HALF + (t * 0.25 + t * t * 0.75) * OUTER_SPAN);
        } else if (i <= OUTER_N + INNER_N) {
          off = -INNER_HALF + (i - OUTER_N) * 16;
        } else {
          const t = (i - (OUTER_N + INNER_N)) / OUTER_N;
          off = INNER_HALF + (t * 0.25 + t * t * 0.75) * OUTER_SPAN;
        }
        coordsX[i] = off;
        coordsZ[i] = off;
      }

      const vCount = (M + 1) * (M + 1);
      const getCoordX = (ix) => {
        if (ix < 0) return coordsX[0] - (coordsX[1] - coordsX[0]);
        if (ix > M) return coordsX[M] + (coordsX[M] - coordsX[M - 1]);
        return coordsX[ix];
      };
      const getCoordZ = (iz) => {
        if (iz < 0) return coordsZ[0] - (coordsZ[1] - coordsZ[0]);
        if (iz > M) return coordsZ[M] + (coordsZ[M] - coordsZ[M - 1]);
        return coordsZ[iz];
      };

      const hGrid = new Float32Array((M + 3) * (M + 3));
      const cGrid = new Array(vCount);
      const gStride = M + 3;
      for (let iz = -1; iz <= M + 1; iz++) {
        const wz = getCoordZ(iz);
        const inZ = Math.abs(wz) < 620;
        const innerZ = iz >= 0 && iz <= M;
        for (let ix = -1; ix <= M + 1; ix++) {
          const wx = getCoordX(ix);
          const c = getClimate(wx, wz);
          if (innerZ && ix >= 0 && ix <= M) {
            cGrid[iz * (M + 1) + ix] = c;
          }
          hGrid[(iz + 1) * gStride + (ix + 1)] =
            inZ && Math.abs(wx) < 620
              ? getTerrainHeight(wx, wz, c)
              : getRawHeight(wx, wz, c);
        }
      }

      const tPos = new Float32Array(vCount * 3),
        tNorm = new Float32Array(vCount * 3),
        tBiome = new Float32Array(vCount * 4),
        tGround = new Float32Array(vCount * 3);
      const wPos = new Float32Array(vCount * 3),
        wDep = new Float32Array(vCount);
      let vi = 0;

      for (let iz = 0; iz <= M; iz++) {
        const wz = coordsZ[iz];
        const dz = getCoordZ(iz + 1) - getCoordZ(iz - 1);
        for (let ix = 0; ix <= M; ix++) {
          const wx = coordsX[ix];
          const dx = getCoordX(ix + 1) - getCoordX(ix - 1);
          const gi = (iz + 1) * gStride + (ix + 1);
          const hRaw = hGrid[gi];
          const nx = (hGrid[gi - 1] - hGrid[gi + 1]) / dx,
            ny = 1.0,
            nz = (hGrid[gi - gStride] - hGrid[gi + gStride]) / dz;
          const invN = 1 / Math.hypot(nx, ny, nz);
          const nyNorm = ny * invN;
          const c = cGrid[vi];
          const snow = clamp(
            smoothstep(82.0, 122.0, hRaw) * smoothstep(0.45, 0.72, nyNorm),
            0,
            1,
          );
          const rawForest = fbm2D(wx * 0.018, wz * 0.018, 2, 809);
          const sparseWeight = clamp(c.wTerraces + c.wSpires, 0, 1);
          const forestMask = lerp(
            smoothstep(0.32, 0.68, rawForest),
            smoothstep(0.56, 0.72, rawForest),
            sparseWeight,
          );
          const canopyZone =
            smoothstep(WATER_LEVEL + 0.85, WATER_LEVEL + 2.5, hRaw) *
            (1.0 - smoothstep(24.0, 28.0, hRaw)) *
            smoothstep(0.72, 0.88, nyNorm);

          const i3 = vi * 3,
            i4 = vi * 4;
          tPos[i3] = wx;
          tPos[i3 + 1] = hRaw;
          tPos[i3 + 2] = wz;
          tNorm[i3] = nx * invN;
          tNorm[i3 + 1] = nyNorm;
          tNorm[i3 + 2] = nz * invN;
          tBiome[i4] = c.wTerraces;
          tBiome[i4 + 1] = c.wGlade;
          tBiome[i4 + 2] = snow;
          tBiome[i4 + 3] = 0;
          tGround[i3] = 1.0 - forestMask * canopyZone * 0.22;
          tGround[i3 + 1] = c.wBay;
          tGround[i3 + 2] = c.wSpires;

          const dep = WATER_LEVEL - hRaw;
          wPos[i3] = wx;
          wPos[i3 + 1] = WATER_LEVEL;
          wPos[i3 + 2] = wz;
          wDep[vi] = dep > 0 ? dep : 0;
          vi++;
        }
      }

      const sectors = [];
      const SEC_CELLS = M / 4; // 29
      for (let sz = 0; sz < 4; sz++) {
        const iz0 = sz * SEC_CELLS,
          iz1 = (sz + 1) * SEC_CELLS;
        const zMin = coordsZ[iz0],
          zMax = coordsZ[iz1];
        for (let sx = 0; sx < 4; sx++) {
          const ix0 = sx * SEC_CELLS,
            ix1 = (sx + 1) * SEC_CELLS;
          const xMin = coordsX[ix0],
            xMax = coordsX[ix1];
          let minY = Infinity,
            maxY = -Infinity,
            hasAnyWater = false;
          for (let iz = iz0; iz <= iz1; iz++) {
            for (let ix = ix0; ix <= ix1; ix++) {
              const idx = iz * (M + 1) + ix;
              const y = tPos[idx * 3 + 1];
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
              if (wDep[idx] > 0) hasAnyWater = true;
            }
          }
          const cx = (xMin + xMax) * 0.5,
            cz = (zMin + zMax) * 0.5;
          const halfX = (xMax - xMin) * 0.5,
            halfZ = (zMax - zMin) * 0.5;
          const cy = (minY + maxY) * 0.5,
            halfY = (maxY - minY) * 0.5 + 2.0;
          sectors.push({
            ix0,
            ix1,
            iz0,
            iz1,
            cx,
            cy,
            cz,
            r: Math.hypot(halfX, halfY, halfZ),
            wCy: WATER_LEVEL,
            wR: Math.hypot(halfX, 2.0, halfZ),
            hasAnyWater,
            tOffset: 0,
            tCount: 0,
            wOffset: 0,
            wCount: 0,
          });
        }
      }

      const bufs = [];
      const addB = (loc, arr, sz) => {
        const b = gl.createBuffer();
        bufs.push(b);
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, 0, 0);
      };

      const tVAO = gl.createVertexArray();
      gl.bindVertexArray(tVAO);
      addB(0, tPos, 3);
      addB(1, tNorm, 3);
      addB(2, tBiome, 4);
      addB(3, tGround, 3);
      const tIBO = gl.createBuffer();
      bufs.push(tIBO);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, tIBO);

      const wVAO = gl.createVertexArray();
      gl.bindVertexArray(wVAO);
      addB(0, wPos, 3);
      addB(1, wDep, 1);
      const wIBO = gl.createBuffer();
      bufs.push(wIBO);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wIBO);
      gl.bindVertexArray(null);

      distantSkirt = {
        seed: W.seed,
        M,
        pcx: null,
        pcz: null,
        R: null,
        chunksVersion: -1,
        coordsX,
        coordsZ,
        wDep,
        sectors,
        tVAO,
        wVAO,
        tIBO,
        wIBO,
        bufs,
        tIdxArr: new Uint16Array(M * M * 6),
        wIdxArr: new Uint16Array(M * M * 6),
        holeMinX: 0,
        holeMaxX: -1,
        holeMinZ: 0,
        holeMaxZ: -1,
      };
    }

    if (
      distantSkirt.pcx === pcx &&
      distantSkirt.pcz === pcz &&
      distantSkirt.R === R &&
      distantSkirt.chunksVersion === chunksVersion
    )
      return;

    // Stage B: Fast dynamic per-sector index rebuild (< 0.5ms)
    const { M, coordsX, coordsZ, wDep, sectors, tIdxArr, wIdxArr } = distantSkirt;
    const inMinX = (pcx - R) * CHUNK_SIZE,
      inMaxX = (pcx + R + 1) * CHUNK_SIZE;
    const inMinZ = (pcz - R) * CHUNK_SIZE,
      inMaxZ = (pcz + R + 1) * CHUNK_SIZE;
    distantSkirt.holeMinX = inMinX + 2;
    distantSkirt.holeMaxX = inMaxX - 2;
    distantSkirt.holeMinZ = inMinZ + 2;
    distantSkirt.holeMaxZ = inMaxZ - 2;

    let tPtr = 0,
      wPtr = 0;
    const stride = M + 1;
    for (let s = 0; s < sectors.length; s++) {
      const sec = sectors[s];
      sec.tOffset = tPtr;
      sec.wOffset = wPtr;
      for (let iz = sec.iz0; iz < sec.iz1; iz++) {
        const z0 = coordsZ[iz],
          z1 = coordsZ[iz + 1];
        const inZBox = z0 >= inMinZ && z1 <= inMaxZ;
        const inZCut = z0 > inMinZ + 4 && z1 < inMaxZ - 4;
        const midCz = inZBox ? Math.floor(((z0 + z1) * 0.5) / CHUNK_SIZE) : 0;
        for (let ix = sec.ix0; ix < sec.ix1; ix++) {
          const x0 = coordsX[ix],
            x1 = coordsX[ix + 1];
          const inXBox = x0 >= inMinX && x1 <= inMaxX;
          let loaded = false;
          if (inXBox && inZBox) {
            const midCx = Math.floor(((x0 + x1) * 0.5) / CHUNK_SIZE);
            loaded = chunks.has(`${midCx},${midCz}`);
          }
          const a = iz * stride + ix,
            b = a + 1,
            c = a + stride,
            d = c + 1;
          if (!(loaded && inZCut && x0 > inMinX + 4 && x1 < inMaxX - 4)) {
            tIdxArr[tPtr++] = a;
            tIdxArr[tPtr++] = c;
            tIdxArr[tPtr++] = b;
            tIdxArr[tPtr++] = b;
            tIdxArr[tPtr++] = c;
            tIdxArr[tPtr++] = d;
          }
          if (
            sec.hasAnyWater &&
            !(loaded && inXBox && inZBox) &&
            (wDep[a] > 0 || wDep[b] > 0 || wDep[c] > 0 || wDep[d] > 0)
          ) {
            wIdxArr[wPtr++] = a;
            wIdxArr[wPtr++] = c;
            wIdxArr[wPtr++] = b;
            wIdxArr[wPtr++] = b;
            wIdxArr[wPtr++] = c;
            wIdxArr[wPtr++] = d;
          }
        }
      }
      sec.tCount = tPtr - sec.tOffset;
      sec.wCount = wPtr - sec.wOffset;
    }

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, distantSkirt.tIBO);
    gl.bufferData(
      gl.ELEMENT_ARRAY_BUFFER,
      tIdxArr.subarray(0, tPtr),
      gl.DYNAMIC_DRAW,
    );
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, distantSkirt.wIBO);
    gl.bufferData(
      gl.ELEMENT_ARRAY_BUFFER,
      wIdxArr.subarray(0, wPtr),
      gl.DYNAMIC_DRAW,
    );

    distantSkirt.pcx = pcx;
    distantSkirt.pcz = pcz;
    distantSkirt.R = R;
    distantSkirt.chunksVersion = chunksVersion;
  }

  // ─── Web Audio Procedural Soundscape & Generative Modal Score ─────────────
  let audioCtx = null,
    audioOn = false,
    musicOn = true,
    windGain = null,
    windFilter = null,
    waterGain = null,
    fireGain = null,
    compassGain = null,
    leavesGain = null,
    leavesFilter = null,
    noiseStepBuf = null,
    musicBus = null,
    musicMasterGain = null,
    musicDelaySend = null;
  let stepDist = 0,
    nearestFireDist = 999,
    nextBirdTime = 3.5;

  // 4 Biome-Specific Modal Chord Progressions (bass, lush mid voicing, upper scale)
  const BIOME_SCORES = {
    terraces: {
      barSec: 6.4,
      scale: [293.66, 329.63, 369.99, 415.30, 440.0, 493.88, 554.37, 587.33, 659.25, 739.99, 880.0],
      chords: [
        { bass: 73.42, pad: [146.83, 220.0, 277.18, 329.63, 369.99] }, // Dmaj9
        { bass: 82.41, pad: [146.83, 207.65, 246.94, 329.63] },        // E6/D
        { bass: 92.50, pad: [185.0, 220.0, 277.18, 329.63, 415.30] },  // F#m11
        { bass: 110.0, pad: [164.81, 220.0, 246.94, 329.63] },         // Asus2
      ],
    },
    glade: {
      barSec: 6.8,
      scale: [277.18, 293.66, 329.63, 369.99, 440.0, 493.88, 554.37, 587.33, 659.25, 739.99, 880.0],
      chords: [
        { bass: 92.50, pad: [185.0, 220.0, 277.18, 329.63, 493.88] },  // F#m11
        { bass: 73.42, pad: [146.83, 220.0, 277.18, 369.99] },         // Dmaj7
        { bass: 110.0, pad: [164.81, 220.0, 277.18, 493.88] },         // Aadd9
        { bass: 82.41, pad: [164.81, 220.0, 246.94, 329.63] },         // Esus4
      ],
    },
    bay: {
      barSec: 7.2,
      scale: [246.94, 293.66, 329.63, 369.99, 392.0, 440.0, 493.88, 587.33, 659.25, 739.99, 783.99],
      chords: [
        { bass: 82.41, pad: [164.81, 196.0, 246.94, 369.99] },         // Em9
        { bass: 98.00, pad: [146.83, 196.0, 246.94, 369.99] },         // Gmaj7
        { bass: 110.0, pad: [164.81, 220.0, 277.18, 369.99] },         // A6
        { bass: 123.47, pad: [146.83, 220.0, 246.94, 329.63] },        // Bm7(11)
      ],
    },
    spires: {
      barSec: 7.4,
      scale: [246.94, 277.18, 293.66, 329.63, 369.99, 392.0, 440.0, 493.88, 587.33, 659.25, 739.99],
      chords: [
        { bass: 61.74, pad: [146.83, 220.0, 277.18, 369.99] },         // Bm9
        { bass: 98.00, pad: [146.83, 196.0, 246.94, 329.63] },         // Gmaj13
        { bass: 82.41, pad: [164.81, 196.0, 246.94, 440.0] },          // Em11
        { bass: 92.50, pad: [164.81, 220.0, 277.18, 369.99] },         // F#m7
      ],
    },
  };
  const scoreDirector = {
    chordIdx: 0,
    barTimer: 0.8,
    silenceTimer: 0,
    barsRemaining: 3,
    phraseTimer: 1.6,
    phraseStep: 0,
    phraseQueue: [],
    lastBiome: "terraces",
  };

  function createReverbIR(ctx, dur = 3.2, decay = 2.8) {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * dur);
    const ir = ctx.createBuffer(2, len, sr);
    const preDelay = Math.floor(sr * 0.026);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      let lp = 0;
      for (let i = preDelay; i < len; i++) {
        const t = (i - preDelay) / (len - preDelay);
        const env = Math.pow(1 - t, decay) * Math.min(1, (i - preDelay) / (sr * 0.04));
        const raw = (Math.random() * 2 - 1) * env;
        lp = lp * 0.68 + raw * 0.32;
        data[i] = lp * 0.65;
      }
    }
    return ir;
  }

  function initAudio() {
    if (audioCtx) return;
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const len = audioCtx.sampleRate * 3,
      buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const data = buf.getChannelData(0);
    let b0 = 0,
      b1 = 0,
      b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + w * 0.029;
      b1 = 0.985 * b1 + w * 0.032;
      b2 = 0.95 * b2 + w * 0.048;
      data[i] = (b0 + b1 + b2 + w * 0.018) * 1.4;
    }
    // Reusable short white-noise buffer for surface-aware footsteps & felt hammer
    const stepLen = Math.floor(audioCtx.sampleRate * 0.16);
    noiseStepBuf = audioCtx.createBuffer(1, stepLen, audioCtx.sampleRate);
    const stepData = noiseStepBuf.getChannelData(0);
    for (let i = 0; i < stepLen; i++) stepData[i] = Math.random() * 2 - 1;

    const mkBed = (type, freq, q) => {
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const flt = audioCtx.createBiquadFilter();
      flt.type = type;
      flt.frequency.value = freq;
      flt.Q.value = q;
      const g = audioCtx.createGain();
      g.gain.value = 0;
      src.connect(flt);
      flt.connect(g);
      g.connect(audioCtx.destination);
      src.start();
      return { flt, g };
    };
    const wind = mkBed("bandpass", 310, 1.3);
    windFilter = wind.flt;
    windGain = wind.g;
    const lfo = audioCtx.createOscillator(),
      lfoG = audioCtx.createGain();
    lfo.frequency.value = 0.14;
    lfoG.gain.value = 95;
    lfo.connect(lfoG);
    lfoG.connect(windFilter.frequency);
    lfo.start();

    // Shore surf water bed with slow LFO wave swell
    const waterSrc = audioCtx.createBufferSource();
    waterSrc.buffer = buf;
    waterSrc.loop = true;
    const waterFlt = audioCtx.createBiquadFilter();
    waterFlt.type = "lowpass";
    waterFlt.frequency.value = 440;
    waterFlt.Q.value = 0.75;
    const waterSurf = audioCtx.createGain();
    waterSurf.gain.value = 0.78;
    const waterLfo = audioCtx.createOscillator(),
      waterLfoG = audioCtx.createGain();
    waterLfo.frequency.value = 0.11;
    waterLfoG.gain.value = 0.22;
    waterLfo.connect(waterLfoG);
    waterLfoG.connect(waterSurf.gain);
    waterLfo.start();
    waterGain = audioCtx.createGain();
    waterGain.gain.value = 0;
    waterSrc.connect(waterFlt);
    waterFlt.connect(waterSurf);
    waterSurf.connect(waterGain);
    waterGain.connect(audioCtx.destination);
    waterSrc.start();

    fireGain = mkBed("highpass", 1450, 0.9).g;

    // Rustling leaves high-bandpass shimmer bed
    const leaves = mkBed("bandpass", 2800, 1.35);
    leavesFilter = leaves.flt;
    leavesGain = leaves.g;
    const leavesLfo = audioCtx.createOscillator(),
      leavesLfoG = audioCtx.createGain();
    leavesLfo.frequency.value = 0.21;
    leavesLfoG.gain.value = 550;
    leavesLfo.connect(leavesLfoG);
    leavesLfoG.connect(leavesFilter.frequency);
    leavesLfo.start();

    // Master Music Bus: Dry + Stereo Convolution Reverb + Dotted-Eighth Tape Delay + Gentle Limiter
    const comp = audioCtx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 18;
    comp.ratio.value = 3.2;
    comp.attack.value = 0.015;
    comp.release.value = 0.25;
    comp.connect(audioCtx.destination);

    musicMasterGain = audioCtx.createGain();
    musicMasterGain.gain.value = musicOn ? 0.92 : 0.0;
    musicMasterGain.connect(comp);

    musicBus = audioCtx.createGain();
    musicBus.gain.value = 1.0;

    const dryGain = audioCtx.createGain();
    dryGain.gain.value = 0.56;
    musicBus.connect(dryGain);
    dryGain.connect(musicMasterGain);

    const reverbNode = audioCtx.createConvolver();
    reverbNode.buffer = createReverbIR(audioCtx, 3.2, 2.8);
    const revWet = audioCtx.createGain();
    revWet.gain.value = 0.62;
    musicBus.connect(reverbNode);
    reverbNode.connect(revWet);
    revWet.connect(musicMasterGain);

    // Stereo tape echo (380ms L / 570ms R) damped at 1750Hz
    musicDelaySend = audioCtx.createGain();
    musicDelaySend.gain.value = 0.34;
    const delayL = audioCtx.createDelay(1.0);
    const delayR = audioCtx.createDelay(1.0);
    delayL.delayTime.value = 0.38;
    delayR.delayTime.value = 0.57;
    const delLP = audioCtx.createBiquadFilter();
    delLP.type = "lowpass";
    delLP.frequency.value = 1750;
    const fbL = audioCtx.createGain();
    const fbR = audioCtx.createGain();
    fbL.gain.value = 0.24;
    fbR.gain.value = 0.22;
    const delMerge = audioCtx.createChannelMerger(2);
    const delOut = audioCtx.createGain();
    delOut.gain.value = 0.38;
    musicDelaySend.connect(delLP);
    delLP.connect(delayL);
    delLP.connect(delayR);
    delayL.connect(fbR);
    fbR.connect(delayR);
    delayR.connect(fbL);
    fbL.connect(delayL);
    delayL.connect(delMerge, 0, 0);
    delayR.connect(delMerge, 0, 1);
    delMerge.connect(delOut);
    delOut.connect(reverbNode);
    delOut.connect(musicMasterGain);

    // Diegetic Audio Compass (soft warm harmonic shimmer, zero beating dissonance)
    const compFlt = audioCtx.createBiquadFilter();
    compFlt.type = "bandpass";
    compFlt.frequency.value = 440;
    compFlt.Q.value = 3.2;
    compassGain = audioCtx.createGain();
    compassGain.gain.value = 0;
    compFlt.connect(compassGain);
    compassGain.connect(reverbNode);
    for (const f of [293.66, 440.0]) {
      const osc = audioCtx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = f;
      osc.connect(compFlt);
      osc.start();
    }
  }
  function ensureAudioStarted() {
    if (!audioCtx) {
      initAudio();
      audioOn = true;
      $("audio-btn").textContent = "Audio: On";
      $("audio-btn").classList.add("cyan-active");
      if ($("music-btn")) {
        $("music-btn").textContent = musicOn ? "Music: On" : "Music: Off";
        $("music-btn").classList.toggle("cyan-active", musicOn);
      }
    }
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
  }
  function makePanDest(pan = 0) {
    if (!audioCtx || !musicBus) return null;
    if (audioCtx.createStereoPanner) {
      const p = audioCtx.createStereoPanner();
      p.pan.value = clamp(pan, -0.85, 0.85);
      p.connect(musicBus);
      return p;
    }
    return musicBus;
  }
  function playTone(freq, dur, vol, type = "sine") {
    if (!audioOn || !audioCtx) return;
    const t = audioCtx.currentTime,
      osc = audioCtx.createOscillator(),
      g = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(musicBus || audioCtx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }
  // 1. Warm Felt Piano (soft hammer thud + fundamental + warm 2nd/3rd harmonics + velocity LP)
  function playFeltPiano(freq, dur = 3.2, vol = 0.045, pan = 0) {
    if (!audioOn || !audioCtx || !musicBus) return;
    const t = audioCtx.currentTime;
    const dest = makePanDest(pan);
    const flt = audioCtx.createBiquadFilter();
    flt.type = "lowpass";
    flt.frequency.setValueAtTime(Math.min(3400, freq * 4.4), t);
    flt.frequency.exponentialRampToValueAtTime(Math.max(240, freq * 1.15), t + dur * 0.72);
    flt.Q.value = 0.65;
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.018);
    g.gain.exponentialRampToValueAtTime(vol * 0.34, t + 0.48);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    flt.connect(g);
    g.connect(dest);
    for (const [mult, amp, tp, det] of [
      [1.0, 1.0, "sine", -2],
      [1.0, 0.42, "triangle", 3],
      [2.0, 0.24, "sine", 1],
      [3.0, 0.07, "sine", -1],
    ]) {
      const osc = audioCtx.createOscillator(),
        og = audioCtx.createGain();
      osc.type = tp;
      osc.frequency.setValueAtTime(freq * mult, t);
      osc.detune.setValueAtTime(det, t);
      og.gain.value = amp;
      osc.connect(og);
      og.connect(flt);
      osc.start(t);
      osc.stop(t + dur + 0.04);
    }
    if (noiseStepBuf) {
      const nSrc = audioCtx.createBufferSource();
      nSrc.buffer = noiseStepBuf;
      const nFlt = audioCtx.createBiquadFilter();
      nFlt.type = "bandpass";
      nFlt.frequency.value = Math.min(1100, freq * 1.4);
      nFlt.Q.value = 1.8;
      const ng = audioCtx.createGain();
      ng.gain.setValueAtTime(vol * 0.28, t);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.032);
      nSrc.connect(nFlt);
      nFlt.connect(ng);
      ng.connect(dest);
      nSrc.start(t);
      nSrc.stop(t + 0.04);
    }
  }
  // 2. Slow-Breathing Warm Bowed Strings / Cello Pad (tracks live chord progression)
  function playStringSwell(freqs, dur = 6.2, vol = 0.022) {
    if (!audioOn || !audioCtx || !musicBus) return;
    const t = audioCtx.currentTime;
    const flt = audioCtx.createBiquadFilter();
    flt.type = "lowpass";
    flt.frequency.setValueAtTime(420, t);
    flt.frequency.linearRampToValueAtTime(980, t + dur * 0.42);
    flt.frequency.linearRampToValueAtTime(380, t + dur);
    flt.Q.value = 0.6;
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + Math.min(2.1, dur * 0.34));
    g.gain.setValueAtTime(vol * 0.9, t + dur * 0.56);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    flt.connect(g);
    g.connect(musicBus);
    for (let i = 0; i < freqs.length; i++) {
      const f = freqs[i];
      for (const det of [-6, 6]) {
        const osc = audioCtx.createOscillator(),
          og = audioCtx.createGain();
        osc.type = i === 0 ? "triangle" : "sawtooth";
        osc.frequency.setValueAtTime(f, t);
        osc.detune.setValueAtTime(det, t);
        og.gain.value = (i === 0 ? 0.55 : 0.22) / freqs.length;
        osc.connect(og);
        og.connect(flt);
        osc.start(t);
        osc.stop(t + dur + 0.05);
      }
    }
  }
  // 3. Nylon Harp / Acoustic Pluck (routed through stereo tape delay & reverb)
  function playHarpPluck(freq, dur = 2.4, vol = 0.036, pan = 0) {
    if (!audioOn || !audioCtx || !musicBus) return;
    const t = audioCtx.currentTime;
    const dest = makePanDest(pan);
    const osc = audioCtx.createOscillator(),
      ov = audioCtx.createOscillator(),
      flt = audioCtx.createBiquadFilter(),
      g = audioCtx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, t);
    ov.type = "sine";
    ov.frequency.setValueAtTime(freq * 2.0, t);
    flt.type = "lowpass";
    flt.frequency.setValueAtTime(freq * 5.8, t);
    flt.frequency.exponentialRampToValueAtTime(Math.max(260, freq * 1.1), t + dur * 0.65);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const ovG = audioCtx.createGain();
    ovG.gain.value = 0.22;
    osc.connect(flt);
    ov.connect(ovG);
    ovG.connect(flt);
    flt.connect(g);
    g.connect(dest);
    if (musicDelaySend) g.connect(musicDelaySend);
    osc.start(t);
    ov.start(t);
    osc.stop(t + dur + 0.03);
    ov.stop(t + dur + 0.03);
  }
  // 4. Expressive Breathy Wooden Flute (delayed vibrato + subtle breath chiff)
  function playAirFlute(freq, dur = 2.6, vol = 0.026, pan = 0) {
    if (!audioOn || !audioCtx || !musicBus) return;
    const t = audioCtx.currentTime;
    const dest = makePanDest(pan);
    const car = audioCtx.createOscillator(),
      h2 = audioCtx.createOscillator(),
      vib = audioCtx.createOscillator(),
      vibG = audioCtx.createGain(),
      g = audioCtx.createGain();
    car.type = "sine";
    car.frequency.setValueAtTime(freq * 0.985, t);
    car.frequency.exponentialRampToValueAtTime(freq, t + 0.14);
    h2.type = "sine";
    h2.frequency.setValueAtTime(freq * 2.0, t);
    vib.frequency.value = 4.8;
    vibG.gain.setValueAtTime(0.0, t);
    vibG.gain.linearRampToValueAtTime(freq * 0.009, t + 0.55);
    vib.connect(vibG);
    vibG.connect(car.frequency);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.24);
    g.gain.setValueAtTime(vol * 0.88, t + dur * 0.65);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const h2G = audioCtx.createGain();
    h2G.gain.value = 0.14;
    car.connect(g);
    h2.connect(h2G);
    h2G.connect(g);
    g.connect(dest);
    if (musicDelaySend) g.connect(musicDelaySend);
    car.start(t);
    h2.start(t);
    vib.start(t);
    car.stop(t + dur + 0.04);
    h2.stop(t + dur + 0.04);
    vib.stop(t + dur + 0.04);
  }
  function updateMusicScore(dt, speed, regId) {
    if (!audioOn || !audioCtx || !musicOn || !musicBus) return;
    const songMix = storyMode ? subsystems[0] : 1.0;
    const opticalMix = storyMode ? subsystems[1] : 1.0;
    const telemMix = storyMode ? subsystems[2] : 1.0;
    const flightMix = storyMode ? subsystems[3] : 1.0;
    const prog = BIOME_SCORES[regId] || BIOME_SCORES.terraces;

    if (scoreDirector.lastBiome !== regId) {
      scoreDirector.lastBiome = regId;
      scoreDirector.chordIdx = 0;
    }

    // Breathing silence between musical passages so nature stays present
    if (scoreDirector.silenceTimer > 0) {
      scoreDirector.silenceTimer -= dt;
      return;
    }

    // Advance harmonic chord progression
    scoreDirector.barTimer -= dt;
    if (scoreDirector.barTimer <= 0) {
      if (scoreDirector.barsRemaining <= 0) {
        scoreDirector.silenceTimer = songMix > 0.3 ? 6.5 + Math.random() * 6.5 : 10.0 + Math.random() * 6.0;
        scoreDirector.barsRemaining = 2 + Math.floor(Math.random() * 3);
        return;
      }
      scoreDirector.barsRemaining--;
      scoreDirector.chordIdx = (scoreDirector.chordIdx + 1) % prog.chords.length;
      const chord = prog.chords[scoreDirector.chordIdx];
      scoreDirector.barTimer = prog.barSec;

      // Grounding bass piano note on bar downbeat
      const baseVol = songMix > 0.3 ? 0.038 : 0.022;
      playFeltPiano(chord.bass * 2.0, prog.barSec * 0.92, baseVol, -0.25);

      // Act 2+: Warm bowed string ensemble swells through live chord voicings
      if (opticalMix > 0.2) {
        playStringSwell(chord.pad, prog.barSec * 0.96, opticalMix * 0.022);
      }

      // Queue a composed 3-to-5 note lyrical motif over this bar
      const scale = prog.scale;
      const rootIdx = Math.floor(Math.random() * Math.max(1, scale.length - 4));
      const shape = Math.random() < 0.5 ? [0, 2, 4, 3] : [0, 1, 3, 5, 4];
      const count = songMix > 0.3 ? shape.length : 2;
      scoreDirector.phraseQueue = [];
      let accum = 0.75 + Math.random() * 0.45;
      for (let k = 0; k < count; k++) {
        const noteFreq = scale[(rootIdx + shape[k]) % scale.length];
        const stepDur = k === count - 1 ? 1.45 : 0.55 + Math.random() * 0.55;
        scoreDirector.phraseQueue.push({
          delay: accum,
          freq: noteFreq,
          pan: (k / Math.max(1, count - 1) - 0.5) * 0.7,
          vel: k === 0 || k === count - 1 ? 1.0 : 0.76,
        });
        accum += stepDur;
      }
      scoreDirector.phraseTimer = 0;
      scoreDirector.phraseStep = 0;
    }

    // Dispatch queued notes in the active lyrical phrase
    if (scoreDirector.phraseStep < scoreDirector.phraseQueue.length) {
      scoreDirector.phraseTimer += dt;
      const nxt = scoreDirector.phraseQueue[scoreDirector.phraseStep];
      if (scoreDirector.phraseTimer >= nxt.delay) {
        scoreDirector.phraseStep++;
        const sprinting = !player.flying && speed > 7.5;
        if (songMix > 0.3) {
          if (Math.random() < 0.55 || telemMix > 0.3) {
            playHarpPluck(
              nxt.freq,
              2.6,
              (0.028 + telemMix * 0.01) * nxt.vel,
              nxt.pan,
            );
          }
          if (scoreDirector.phraseStep % 2 === 1) {
            playFeltPiano(nxt.freq * 0.5, 3.0, 0.032 * nxt.vel, -nxt.pan * 0.6);
          }
          // Act 4 / Flight: soaring wooden flute voice on phrase peaks
          if (
            (flightMix > 0.4 || player.flying || sprinting) &&
            scoreDirector.phraseStep === scoreDirector.phraseQueue.length
          ) {
            playAirFlute(nxt.freq, 2.7, 0.022 * Math.max(0.55, flightMix), nxt.pan);
          }
        } else {
          // Quiet pre-Waystone morning: lonely sparse felt piano notes
          playFeltPiano(nxt.freq, 3.6, 0.024 * nxt.vel, nxt.pan);
        }
      }
    }
  }
  function playWindChimeChord() {
    const notes = [293.66, 369.99, 440.0, 554.37, 659.25, 880.0];
    notes.forEach((f, i) =>
      setTimeout(() => {
        playHarpPluck(f, 2.8, 0.042, (i / 5 - 0.5) * 0.8);
        if (i === 0 || i === 3) playFeltPiano(f * 0.5, 3.6, 0.038, 0);
      }, i * 110),
    );
  }
  function playDiscoveryChime() {
    [440.0, 554.37, 659.25, 880.0].forEach((f, i) =>
      setTimeout(() => playHarpPluck(f, 2.1, 0.04, (i / 3 - 0.5) * 0.6), i * 95),
    );
  }
  function playMarbleChime(reunion = false) {
    if (reunion) {
      const seq = [293.66, 440.0, 554.37, 659.25, 880.0, 1174.66];
      seq.forEach((f, i) =>
        setTimeout(() => {
          playFeltPiano(f * 0.5, 4.2, 0.048, (i / 5 - 0.5) * 0.6);
          playHarpPluck(f, 3.2, 0.044, -(i / 5 - 0.5) * 0.6);
        }, i * 160),
      );
      setTimeout(() => playAirFlute(880.0, 3.4, 0.028, 0.15), 520);
      setTimeout(() => playStringSwell([146.83, 220.0, 277.18, 369.99], 5.5, 0.026), 120);
    } else {
      [587.33, 739.99, 880.0, 1174.66].forEach((f, i) =>
        setTimeout(() => playHarpPluck(f, 2.3, 0.038, (i / 3 - 0.5) * 0.7), i * 85),
      );
    }
  }
  function playSingingStoneChord() {
    [293.66, 440.0, 554.37, 659.25].forEach((f, i) =>
      setTimeout(() => {
        playFeltPiano(f, 3.2, 0.04, (i / 3 - 0.5) * 0.5);
        playHarpPluck(f * 2.0, 2.2, 0.026, -(i / 3 - 0.5) * 0.5);
      }, i * 90),
    );
  }
  function playThunderRumble() {
    if (!audioOn || !audioCtx) return;
    const dur = 3.2,
      buf = audioCtx.createBuffer(
        1,
        audioCtx.sampleRate * dur,
        audioCtx.sampleRate,
      );
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++)
      d[i] =
        (Math.random() * 2 - 1) * Math.exp(-i / (audioCtx.sampleRate * 1.15));
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    const flt = audioCtx.createBiquadFilter();
    flt.type = "lowpass";
    flt.frequency.value = 115;
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.001, audioCtx.currentTime);
    g.gain.linearRampToValueAtTime(0.28, audioCtx.currentTime + 0.18);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
    src.connect(flt);
    flt.connect(g);
    g.connect(audioCtx.destination);
    src.start();
  }
  function playHearthIgniteSound() {
    if (!audioOn || !audioCtx) return;
    const t = audioCtx.currentTime;
    const dur = 0.65;
    const buf = audioCtx.createBuffer(1, Math.floor(audioCtx.sampleRate * dur), audioCtx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) {
      const env = Math.sin(clamp(i / d.length, 0, 1) * Math.PI);
      d[i] = (Math.random() * 2 - 1) * env;
    }
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    const flt = audioCtx.createBiquadFilter();
    flt.type = "bandpass";
    flt.frequency.setValueAtTime(340, t);
    flt.frequency.exponentialRampToValueAtTime(980, t + 0.45);
    flt.Q.value = 1.1;
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.09, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(flt);
    flt.connect(g);
    g.connect(audioCtx.destination);
    src.start(t);
    for (let k = 0; k < 4; k++) {
      setTimeout(() => playTone(1650 + Math.random() * 1400, 0.045, 0.022, "triangle"), 70 + k * 95);
    }
  }
  function playStoneThud() {
    if (!audioOn || !audioCtx) return;
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const flt = audioCtx.createBiquadFilter();
    const g = audioCtx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(92, t);
    osc.frequency.exponentialRampToValueAtTime(46, t + 0.22);
    flt.type = "lowpass";
    flt.frequency.value = 165;
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.14, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    osc.connect(flt);
    flt.connect(g);
    g.connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + 0.25);
  }
  function playDoorLatchRattle() {
    if (!audioOn || !audioCtx) return;
    playTone(190, 0.055, 0.035, "triangle");
    setTimeout(() => playTone(142, 0.065, 0.032, "triangle"), 85);
  }
  function playFootstep(sprinting) {
    if (!audioOn || !audioCtx || !noiseStepBuf) return;
    const t = audioCtx.currentTime;
    const footY = player.y - 1.72;
    const inShallowWater = footY < WATER_LEVEL + 0.35;
    let onStone = false;
    if (!inShallowWater) {
      if (getPathMask(player.x, player.z) > 0.28 || player.y > 48.0) {
        onStone = true;
      } else {
        const nv = getNearestVillage(player.x, player.z);
        if (nv && nv.dist < nv.radius * 0.9) onStone = true;
        else if (getTerrainNormal(player.x, player.z)[1] < 0.84) onStone = true;
        else {
          const wg = getWorldGraph();
          for (const id of ["spawn_0", "glasshouse_0", "relay_0_1", "relay_0_2", "dock_2"]) {
            const n = wg.nodeById[id];
            if (n && Math.hypot(player.x - n.x, player.z - n.z) < 4.5) {
              onStone = true;
              break;
            }
          }
        }
      }
    }
    const jit = Math.random();
    const src = audioCtx.createBufferSource();
    src.buffer = noiseStepBuf;
    const flt = audioCtx.createBiquadFilter();
    flt.type = "bandpass";
    const g = audioCtx.createGain();
    const volMul = sprinting ? 1.18 : 0.92;
    if (inShallowWater) {
      const dur = 0.09;
      flt.frequency.setValueAtTime(950 + jit * 650, t);
      flt.Q.value = 1.6;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.042 * volMul, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(flt);
      flt.connect(g);
      g.connect(audioCtx.destination);
      src.start(t);
      src.stop(t + dur + 0.01);
      playTone(240 + jit * 80, 0.05, 0.016 * volMul, "sine");
    } else if (onStone) {
      const dur = 0.032;
      flt.frequency.setValueAtTime(1400 + jit * 700, t);
      flt.Q.value = 2.8;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.036 * volMul, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(flt);
      flt.connect(g);
      g.connect(audioCtx.destination);
      src.start(t);
      src.stop(t + dur + 0.01);
      const clk = audioCtx.createOscillator(),
        cg = audioCtx.createGain();
      clk.type = "triangle";
      clk.frequency.setValueAtTime(360 + jit * 120, t);
      clk.frequency.exponentialRampToValueAtTime(150, t + 0.024);
      cg.gain.setValueAtTime(0.022 * volMul, t);
      cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.026);
      clk.connect(cg);
      cg.connect(audioCtx.destination);
      clk.start(t);
      clk.stop(t + 0.03);
    } else {
      const dur = 0.055;
      flt.frequency.setValueAtTime(650 + jit * 250, t);
      flt.Q.value = 1.4;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.03 * volMul, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(flt);
      flt.connect(g);
      g.connect(audioCtx.destination);
      src.start(t);
      src.stop(t + dur + 0.01);
      const thump = audioCtx.createOscillator(),
        tg = audioCtx.createGain();
      thump.type = "sine";
      thump.frequency.setValueAtTime(90 + jit * 18, t);
      thump.frequency.exponentialRampToValueAtTime(56, t + 0.035);
      tg.gain.setValueAtTime(0.022 * volMul, t);
      tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.038);
      thump.connect(tg);
      tg.connect(audioCtx.destination);
      thump.start(t);
      thump.stop(t + 0.04);
    }
  }

  function playFMBirdNote(startOff, f0, f1, dur, modFreq, modDepth, vol) {
    if (!audioOn || !audioCtx) return;
    const t = audioCtx.currentTime + startOff;
    const car = audioCtx.createOscillator(),
      mod = audioCtx.createOscillator(),
      modG = audioCtx.createGain(),
      g = audioCtx.createGain();
    car.type = "sine";
    car.frequency.setValueAtTime(f0, t);
    car.frequency.exponentialRampToValueAtTime(Math.max(120, f1), t + dur);
    mod.type = "sine";
    mod.frequency.setValueAtTime(modFreq, t);
    modG.gain.setValueAtTime(modDepth, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + Math.min(0.025, dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    mod.connect(modG);
    modG.connect(car.frequency);
    car.connect(g);
    g.connect(audioCtx.destination);
    mod.start(t);
    car.start(t);
    mod.stop(t + dur + 0.02);
    car.stop(t + dur + 0.02);
  }

  function playBiomeBird(regId) {
    if (regId === "bay") {
      // Distant sea-stack gull call
      const f0 = 2250 + Math.random() * 320;
      playFMBirdNote(0.0, f0, f0 * 0.62, 0.38, 62, 110, 0.015);
      if (Math.random() < 0.55) {
        playFMBirdNote(0.42, f0 * 0.94, f0 * 0.58, 0.32, 58, 95, 0.011);
      }
    } else if (regId === "glade") {
      // Richer woodland FM warble & trill
      const base = 1750 + Math.random() * 750;
      const notes = Math.random() < 0.5 ? 3 : 4;
      for (let i = 0; i < notes; i++) {
        const pitch = base * (i % 2 === 0 ? 1.0 + i * 0.12 : 0.88 + i * 0.08);
        playFMBirdNote(
          i * 0.125,
          pitch,
          pitch * (i === notes - 1 ? 1.18 : 0.92),
          0.11,
          38 + Math.random() * 20,
          120,
          0.018,
        );
      }
    } else {
      // Wind-Step Terraces (or lower slopes): airy two-note meadow chirp
      const base = 1950 + Math.random() * 650;
      playFMBirdNote(0.0, base, base * 1.16, 0.095, 28, 70, 0.014);
      playFMBirdNote(0.13, base * 1.18, base * 1.32, 0.12, 32, 85, 0.013);
    }
  }

  function updateAudio(dt, speed) {
    if (!audioOn || !audioCtx) return;
    const now = audioCtx.currentTime;
    const climAudio = getClimate(player.x, player.z);
    const regId = getRegionInfo(player.x, player.z).id;
    const wakeWind = wakeUp.active
      ? smoothstep(0.0, wakeUp.windDur, wakeUp.elapsed)
      : 1.0;
    const sheltered = clamp(climAudio.wTerraces + climAudio.wGlade, 0, 1);
    const sprinting = !player.flying && speed > 7.0;
    const altSwell = smoothstep(42.0, 82.0, player.y) * 0.075;
    const stormSwell =
      smoothstep(0.2, 1.0, weatherState.storm) * 0.085 +
      weatherState.rain * 0.025;
    const moveSwell = player.flying
      ? clamp(speed * 0.0028, 0, 0.055)
      : sprinting
        ? 0.018
        : speed * 0.0014;
    const baseWind = lerp(0.042, 0.016, sheltered);

    windFilter.frequency.setTargetAtTime(
      lerp(280, 215, sheltered) +
        smoothstep(30, 85, player.y) * 340 +
        speed * 18 +
        weatherState.storm * 280 +
        boundaryMist * 180,
      now,
      0.18,
    );
    windGain.gain.setTargetAtTime(
      clamp(
        (baseWind + altSwell + stormSwell + moveSwell) * windStrength +
          boundaryMist * 0.07,
        0,
        0.22,
      ) * wakeWind,
      now,
      0.18,
    );

    const waterProx =
      1.0 - smoothstep(0.0, 14.0, Math.abs(player.y - WATER_LEVEL));
    waterGain.gain.setTargetAtTime(
      waterProx * (0.065 + climAudio.wBay * 0.035),
      now,
      0.22,
    );

    if (leavesGain) {
      let nearTrees = 0;
      const pCx = Math.floor(player.x / CHUNK_SIZE);
      const pCz = Math.floor(player.z / CHUNK_SIZE);
      const ch = chunks.get(`${pCx},${pCz}`);
      if (ch) {
        for (const tKey of ["conifers", "decids"]) {
          const arr = ch.lists[tKey];
          if (!arr) continue;
          for (let j = 0; j < arr.length; j += 8) {
            if (Math.hypot(player.x - arr[j], player.z - arr[j + 2]) < 14.0) {
              nearTrees++;
              if (nearTrees >= 3) break;
            }
          }
        }
      }
      const treeProx = clamp(nearTrees / 3.0, 0, 1);
      const leafMix = Math.max(
        smoothstep(0.2, 0.7, climAudio.wGlade) * 0.85,
        treeProx * 0.75,
      );
      leavesGain.gain.setTargetAtTime(
        leafMix *
          0.022 *
          clamp(0.45 + windStrength * 0.4 + weatherState.storm * 0.35, 0, 1.3) *
          wakeWind,
        now,
        0.3,
      );
    }

    const fireProx = 1.0 - smoothstep(1.5, 16.0, nearestFireDist);
    fireGain.gain.setTargetAtTime(
      fireProx * (0.045 + Math.random() * 0.02),
      now,
      0.1,
    );

    if (!player.flying && player.onGround && !tourMode && !swoop.active && speed > 0.5) {
      stepDist += speed * dt;
      const stepStride = sprinting ? 2.6 : 1.95;
      if (stepDist >= stepStride) {
        stepDist = 0;
        playFootstep(sprinting);
      }
    }
    const songMix = storyMode ? subsystems[0] : 1.0;

    // Diegetic Audio Compass: soft warm harmonic breath when facing <= 25 deg of nearest active task/stone/waystone within 220m
    if (compassGain) {
      let compTarget = 0;
      if (songMix > 0.05) {
        const fwdX = Math.sin(player.yaw),
          fwdZ = -Math.cos(player.yaw);
        const wg = getWorldGraph();
        const guidance = typeof getActiveStoryGuidance === "function" ? getActiveStoryGuidance() : null;
        let candT = null;
        if (guidance && guidance.kind === "task" && guidance.nodes.length) {
          for (const tn of guidance.nodes) {
            const d = Math.hypot(tn.x - player.x, tn.z - player.z);
            if (d <= 220 && (!candT || d < candT.dist)) candT = { ...tn, dist: d };
          }
        }
        const nr = getNearestRelay(player.x, player.z, true);
        const nw = getNearestWaystone(player.x, player.z, true);
        const candR = nr && nr.dist <= 220 ? nr : null;
        let candW = null;
        if (nw && nw.dist <= 220) {
          const wsNode = wg.nodeById[nw.nodeId || nw.id];
          const reqRelays = wsNode
            ? getProvinceRelays(wg, wsNode.province)
            : [];
          const wsReady = reqRelays.every((r) => attunedRelays.has(r.id));
          candW = { ...nw, score: wsReady ? nw.dist * 0.75 : nw.dist };
        }
        const tgt = candT
          ? candT
          : candR && candW
            ? candW.score < candR.dist
              ? candW
              : candR
            : candR || candW;
        if (tgt && tgt.dist > 3.5) {
          const dot =
            ((tgt.x - player.x) * fwdX + (tgt.z - player.z) * fwdZ) / tgt.dist;
          if (dot >= 0.9063) {
            compTarget =
              songMix *
              smoothstep(0.9063, 0.992, dot) *
              (1.0 - tgt.dist / 220.0) *
              0.022;
          }
        }
      }
      compassGain.gain.setTargetAtTime(compTarget, now, 0.14);
    }

    // Generative Biome-Aware Modal Score (Felt Piano, Bowed Strings, Nylon Harp & Wooden Flute)
    updateMusicScore(dt, speed, regId);

    nextBirdTime -= dt;
    const birdsUnlocked = !storyMode || wildlifeState.ecoBirds >= 0.12;
    if (
      birdsUnlocked &&
      nextBirdTime <= 0 &&
      weatherState.storm < 0.2 &&
      weatherState.rain < 0.35 &&
      currentAtmo.sunElev > 0.08 &&
      !(regId === "spires" && player.y > 148)
    ) {
      const birdDensity = storyMode ? clamp(wildlifeState.ecoBirds, 0.12, 1.0) : 1.0;
      nextBirdTime = lerp(18.0, 4.5, birdDensity) + Math.random() * lerp(10.0, 6.5, birdDensity);
      playBiomeBird(regId);
    }
  }

  // ─── Player, Collisions, Tour, Swoop & Journal ──────────────────────────
  const player = {
    x: 0,
    y: 5,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0.4,
    pitch: -0.06,
    fov: 62,
    roll: 0,
    bobPhase: 0,
    bobOffset: 0,
    flying: false,
    onGround: true,
  };
  const keys = {},
    touchMove = { x: 0, y: 0 };
  const WADE_MAX_DEPTH = 0.45;
  const boat = {
    x: 295,
    z: 126,
    rot: 0,
    speed: 0,
    turnVel: 0,
    sailing: false,
    initialized: false,
  };
  const boatInstBuf = gl.createBuffer();
  const boatInstData = new Float32Array(8);
  function resetBoatToMooring() {
    const docks = getIslandDocks();
    const dk = docks && docks[0];
    if (dk) {
      boat.x =
        dk.boatX !== undefined
          ? dk.boatX
          : dk.x + Math.cos(dk.seaAng) * 14.2 + Math.cos(dk.seaAng + 1.57) * 3.4;
      boat.z =
        dk.boatZ !== undefined
          ? dk.boatZ
          : dk.z + Math.sin(dk.seaAng) * 14.2 + Math.sin(dk.seaAng + 1.57) * 3.4;
      boat.rot = dk.boatRot !== undefined ? dk.boatRot : dk.rot;
    }
    boat.speed = 0;
    boat.turnVel = 0;
    boat.sailing = false;
    boat.initialized = true;
  }
  function getPierSurfaceHeight(x, z) {
    const docks = getIslandDocks();
    for (let i = 0; i < docks.length; i++) {
      const dk = docks[i];
      const dx = x - dk.x;
      const dz = z - dk.z;
      const c = Math.cos(dk.rot);
      const s = Math.sin(dk.rot);
      const localX = dx * c + dz * s;
      const localZ = -dx * s + dz * c;
      if (Math.abs(localX) <= 1.55 && localZ >= -1.0 && localZ <= 12.2) {
        return WATER_LEVEL + 1.06;
      }
    }
    return -Infinity;
  }
  function getWalkableHeight(x, z) {
    return Math.max(getTerrainHeight(x, z), getPierSurfaceHeight(x, z));
  }
  function findBoatLandingSpot(bx, bz) {
    const docks = getIslandDocks();
    for (let i = 0; i < docks.length; i++) {
      const dk = docks[i];
      const px = dk.x - Math.sin(dk.rot) * 10.2;
      const pz = dk.z + Math.cos(dk.rot) * 10.2;
      if (Math.hypot(bx - px, bz - pz) < 10.5) {
        return { x: px, z: pz, y: WATER_LEVEL + 1.06, isPier: true };
      }
    }
    let best = null;
    let bestD = Infinity;
    const radii = [3.4, 5.4, 7.4, 9.6];
    for (let ri = 0; ri < radii.length; ri++) {
      const r = radii[ri];
      for (let ai = 0; ai < 16; ai++) {
        const a = (ai / 16) * Math.PI * 2;
        const sx = bx + Math.cos(a) * r;
        const sz = bz + Math.sin(a) * r;
        const sh = getWalkableHeight(sx, sz);
        if (sh >= WATER_LEVEL + 0.14 && r < bestD) {
          bestD = r;
          best = { x: sx, z: sz, y: sh, isPier: false };
        }
      }
      if (best) return best;
    }
    return null;
  }
  let dragging = false,
    lastMX = 0,
    lastMY = 0,
    activeInteract = null,
    loreTimer = null,
    toastTimer = null,
    diagTimer = null,
    lastGovToast = -999,
    lastWaterToast = -999;

  const CONTROL_PREFS_KEY = "waystone_reach_controls_v1";
  const controlPrefs = {
    lookMode: "lock", // "lock" (Click to Look / Pointer Lock) | "drag" (Click & Drag)
    sensitivity: 1.0,
    invertY: false,
    headBob: true,
  };
  function loadControlPrefs() {
    try {
      const raw = localStorage.getItem(CONTROL_PREFS_KEY);
      if (!raw) return;
      const p = JSON.parse(raw);
      if (!p || typeof p !== "object") return;
      if (p.lookMode === "lock" || p.lookMode === "drag") {
        controlPrefs.lookMode = p.lookMode;
      }
      if (Number.isFinite(p.sensitivity)) {
        controlPrefs.sensitivity = clamp(p.sensitivity, 0.35, 2.5);
      }
      if (typeof p.invertY === "boolean") controlPrefs.invertY = p.invertY;
      if (typeof p.headBob === "boolean") controlPrefs.headBob = p.headBob;
    } catch (_) {}
  }
  function saveControlPrefs() {
    try {
      localStorage.setItem(CONTROL_PREFS_KEY, JSON.stringify(controlPrefs));
    } catch (_) {}
  }
  const isJournalOpen = () => $("journal-modal").classList.contains("open");
  const isTouchUIActive = () => document.body.classList.contains("is-touch");
  function requestCanvasPointerLock() {
    if (
      !loaderDismissed ||
      isJournalOpen() ||
      isTouchUIActive() ||
      controlPrefs.lookMode !== "lock"
    ) {
      return;
    }
    if (canvas.requestPointerLock && document.pointerLockElement !== canvas) {
      try {
        const res = canvas.requestPointerLock();
        if (res && typeof res.catch === "function") res.catch(() => {});
      } catch (_) {}
    }
  }
  function updateControlsPill() {
    const cp = $("controls-pill");
    if (!cp) return;
    if (!loaderDismissed || isTouchUIActive() || isJournalOpen()) {
      cp.classList.remove("emphasize");
      return;
    }
    const learnedLook = playerLookRadians >= 0.7;
    const learnedMove = playerMoveMeters >= 3.0;
    const learnedBoth = learnedLook && learnedMove;
    const lensHint = part2State.unlocked ? " · <b>O</b> Lens" : "";
    if (controlPrefs.lookMode === "lock") {
      if (isPointerLocked) {
        cp.innerHTML =
          `<b>WASD / Arrows</b> Move · <b>Mouse</b> Look · <b>E</b> Interact${lensHint} · <b>Esc</b> Cursor`;
        cp.classList.toggle("emphasize", !learnedBoth);
        cp.classList.toggle("faded", learnedBoth);
      } else {
        cp.innerHTML = learnedLook
          ? `<b>Click Screen</b> to Resume Look · <b>WASD / Arrows</b> Move · <b>E</b> Interact${lensHint}`
          : "<b>Click Screen</b> to Look Around · <b>WASD / Arrows</b> Move · <b>E</b> Interact";
        cp.classList.remove("faded");
        cp.classList.toggle("emphasize", !learnedLook);
      }
    } else {
      cp.innerHTML =
        `<b>WASD / Arrows</b> Move · <b>Click &amp; Drag</b> Look · <b>E</b> Interact${lensHint} · <b>J</b> Journal`;
      cp.classList.toggle("emphasize", !learnedBoth);
      cp.classList.toggle("faded", learnedBoth);
    }
  }
  function syncPointerLockState() {
    isPointerLocked = document.pointerLockElement === canvas;
    document.body.classList.toggle("pointer-locked", isPointerLocked);
    if (!isPointerLocked) dragging = false;
    updateControlsPill();
  }
  function syncControlPrefsUI() {
    const lockBtn = $("lock-btn");
    if (lockBtn) {
      const isLock = controlPrefs.lookMode === "lock";
      lockBtn.textContent = isLock ? "Look: Click" : "Look: Drag";
      lockBtn.classList.toggle("cyan-active", isLock);
    }
    document.body.classList.toggle(
      "drag-look",
      controlPrefs.lookMode === "drag",
    );
    if ($("sens-slider")) $("sens-slider").value = controlPrefs.sensitivity;
    if ($("sens-val")) {
      $("sens-val").textContent = `${controlPrefs.sensitivity.toFixed(2)}×`;
    }
    if ($("invert-y-btn")) {
      $("invert-y-btn").textContent = controlPrefs.invertY
        ? "Invert Y: On"
        : "Invert Y: Off";
      $("invert-y-btn").classList.toggle("active", controlPrefs.invertY);
    }
    if ($("head-bob-btn")) {
      $("head-bob-btn").textContent = controlPrefs.headBob
        ? "Head Bob: On"
        : "Head Bob: Off";
      $("head-bob-btn").classList.toggle("active", controlPrefs.headBob);
    }
    updateControlsPill();
  }
  function pollGamepad(dt) {
    const out = { mx: 0, mz: 0, sprint: false, jump: false, dive: false };
    if (
      !loaderDismissed ||
      isJournalOpen() ||
      !navigator.getGamepads
    ) {
      gamepadInteractHeld = false;
      return out;
    }
    const pads = navigator.getGamepads();
    let pad = null;
    for (let i = 0; i < pads.length; i++) {
      if (pads[i] && pads[i].connected) {
        pad = pads[i];
        break;
      }
    }
    if (!pad) {
      gamepadInteractHeld = false;
      prevGamepadButtons = [];
      return out;
    }
    const dz = 0.16;
    const shapeAxis = (v) => {
      const av = Math.abs(v || 0);
      if (av <= dz) return 0;
      const n = (av - dz) / (1 - dz);
      return Math.sign(v) * n * n;
    };
    out.mx = shapeAxis(pad.axes[0]);
    out.mz = -shapeAxis(pad.axes[1]);
    const rx = shapeAxis(pad.axes[2]);
    const ry = shapeAxis(pad.axes[3]);
    if (rx || ry) {
      if (wakeUp.active && ry) wakeUp.cancelledPitch = true;
      const turnSpd = 2.4 * controlPrefs.sensitivity * dt;
      const ySign = controlPrefs.invertY ? 1 : -1;
      const dyaw = rx * turnSpd;
      const dpitch = ry * turnSpd * ySign;
      player.yaw += dyaw;
      player.pitch = clamp(player.pitch + dpitch, -1.45, 1.45);
      const prevLook = playerLookRadians;
      playerLookRadians += Math.hypot(dyaw, dpitch);
      if (prevLook < 0.7 && playerLookRadians >= 0.7) updateControlsPill();
    }
    const btns = pad.buttons || [];
    const down = (idx) => !!(btns[idx] && btns[idx].pressed);
    const edge = (idx) => down(idx) && !prevGamepadButtons[idx];
    out.jump = down(0);
    out.dive = down(1);
    out.sprint = down(6) || down(7) || down(10);
    gamepadInteractHeld = down(2);
    if (edge(2)) attuneWaystone();
    if (edge(1) && !player.flying) triggerWorldPlay();
    if (edge(3)) toggleJournal();
    if (edge(4)) toggleLantern();
    if (edge(5)) toggleFlight();
    prevGamepadButtons = btns.map((b) => !!(b && b.pressed));
    return out;
  }

  function showToast(msg, durMs = 2600) {
    $("toast").textContent = msg;
    $("toast").classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $("toast").classList.remove("show"), durMs);
  }
  function showDiagFlash(msg, durMs = 400) {
    $("diag-flash").textContent = msg;
    $("diag-flash").classList.add("show");
    clearTimeout(diagTimer);
    diagTimer = setTimeout(
      () => $("diag-flash").classList.remove("show"),
      durMs,
    );
  }
  function showLoreBanner(title, text, author = "") {
    $("lore-title").textContent = title;
    $("lore-author").textContent = author;
    $("lore-author").style.display = author ? "block" : "none";
    $("lore-text").textContent = text;
    $("lore-banner").classList.add("show");
    clearTimeout(loreTimer);
    loreTimer = setTimeout(
      () => $("lore-banner").classList.remove("show"),
      9600,
    );
  }
  function getIslandWaystoneForNode(node) {
    if (!node) return null;
    return (
      getIslandWaystones().find(
        (w) => w.nodeId === node.id || w.id === node.id,
      ) || null
    );
  }
  function getProvinceRelays(wg, province) {
    const relays = wg.relays || wg.nodes.filter((n) => n.role === "relay");
    return relays.filter((r) => r.province === province);
  }
  function getTotalJournalCount() {
    return (
      getWorldGraph().nodes.filter((n) => !!n.journal).length +
      (discoveredJournal.has("marbles_reunited") ? 1 : 0) +
      (discoveredJournal.has("lighthouse_reveal") ? 1 : 0)
    );
  }
  function getSaveKey() {
    return `waystone_reach_save_v4_${W.seed}`;
  }
  function saveProgress() {
    try {
      const payload = {
        v: 3,
        waystones: [...discoveredWaystones.keys()],
        relays: [...attunedRelays],
        journal: [...discoveredJournal.keys()],
        tasks: [...completedTasks],
        forage: [...collectedForage],
        satchel: { ...satchel },
        activeTool,
        marbleState: { ...marbleState },
        part2State: { ...part2State },
        mirrorAlign: [...mirrorAlign.entries()],
        vaneChips: [...vaneChips.entries()],
        cairns: playerCairns.slice(0, 64),
        bestSkips: bestStoneSkips,
        targetSubsystems: [...targetSubsystems],
        targetProvincePower: [...targetProvincePower],
        player: {
          x: player.x,
          y: player.y,
          z: player.z,
          yaw: player.yaw,
        },
        boat: {
          x: boat.x,
          z: boat.z,
          rot: boat.rot,
        },
      };
      localStorage.setItem(getSaveKey(), JSON.stringify(payload));
    } catch (_) {}
  }
  function loadProgress() {
    try {
      const raw = localStorage.getItem(getSaveKey());
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (!data || typeof data !== "object") return false;
      clearTimeout(introBannerTimer);
      introBannerTimer = null;

      const wg = getWorldGraph();
      const islandWs = getIslandWaystones();
      discoveredWaystones.clear();
      if (Array.isArray(data.waystones)) {
        for (const wsId of data.waystones) {
          const w =
            islandWs.find((item) => item.id === wsId || item.nodeId === wsId) ||
            wg.nodeById[wsId];
          if (!w) continue;
          const lore = getWaystoneLore(w);
          const biome = getBiomeName(w.x, w.z, w.y);
          const node = wg.nodeById[w.nodeId || w.id];
          discoveredWaystones.set(w.id, {
            ...w,
            ...lore,
            biome,
            nodeId: node ? node.id : w.nodeId || w.id,
            province: node ? node.province : w.province,
          });
        }
      }

      attunedRelays.clear();
      if (Array.isArray(data.relays)) {
        for (const rId of data.relays) {
          if (wg.nodeById[rId]) attunedRelays.add(rId);
        }
      }

      discoveredJournal.clear();
      if (Array.isArray(data.journal)) {
        for (const jId of data.journal) {
          const n = wg.nodeById[jId];
          if (n && n.journal) {
            discoveredJournal.set(jId, n.journal);
          } else if (jId === "marbles_reunited" && W.JOURNAL_TEMPLATES && W.JOURNAL_TEMPLATES.marbles_reunited) {
            const tpl = W.JOURNAL_TEMPLATES.marbles_reunited;
            const rc = wg.reunionCairnPos || { x: -310, y: 29, z: 378 };
            discoveredJournal.set(jId, {
              id: jId,
              order: 21,
              act: tpl.act,
              province: tpl.province,
              author: tpl.author,
              title: tpl.title,
              diagnostic: tpl.diagnostic || null,
              summary: tpl.summary,
              body: tpl.body,
              x: rc.x,
              y: rc.y,
              z: rc.z,
            });
          } else if (jId === "lighthouse_reveal" && W.JOURNAL_TEMPLATES && W.JOURNAL_TEMPLATES.lighthouse_reveal) {
            const tpl = W.JOURNAL_TEMPLATES.lighthouse_reveal;
            const sock = wg.lighthouseSocketPos || { x: ISLAND.seaStack.x, y: 20, z: ISLAND.seaStack.z };
            discoveredJournal.set(jId, {
              id: jId,
              order: 22,
              act: tpl.act,
              province: tpl.province,
              author: tpl.author,
              title: tpl.title,
              diagnostic: tpl.diagnostic || null,
              summary: tpl.summary,
              body: tpl.body,
              x: sock.x,
              y: sock.y,
              z: sock.z,
            });
          }
        }
      }
      const sp =
        wg.nodes.find((n) => n.role === "spawn") || wg.nodeById.spawn_0;
      if (sp && sp.journal && !discoveredJournal.has(sp.id)) {
        discoveredJournal.set(sp.id, sp.journal);
      }

      if (Array.isArray(data.targetSubsystems)) {
        for (let i = 0; i < 4; i++) {
          const v = clamp(Number(data.targetSubsystems[i]) || 0, 0, 1);
          targetSubsystems[i] = v;
          subsystems[i] = v;
        }
      }
      if (Array.isArray(data.targetProvincePower)) {
        for (let i = 0; i < 4; i++) {
          const v = clamp(Number(data.targetProvincePower[i]) || 0, 0, 1);
          targetProvincePower[i] = v;
          provincePower[i] = v;
        }
      }

      if (
        data.player &&
        Number.isFinite(data.player.x) &&
        Number.isFinite(data.player.z)
      ) {
        player.x = data.player.x;
        player.z = data.player.z;
        const minY =
          Math.max(getWalkableHeight(player.x, player.z), WATER_LEVEL - WADE_MAX_DEPTH) +
          1.72;
        player.y = Number.isFinite(data.player.y)
          ? Math.max(data.player.y, minY)
          : minY;
        if (Number.isFinite(data.player.yaw)) player.yaw = data.player.yaw;
      }
      resetBoatToMooring();
      if (
        data.boat &&
        Number.isFinite(data.boat.x) &&
        Number.isFinite(data.boat.z) &&
        getTerrainHeight(data.boat.x, data.boat.z) < WATER_LEVEL - 0.1
      ) {
        boat.x = data.boat.x;
        boat.z = data.boat.z;
        if (Number.isFinite(data.boat.rot)) boat.rot = data.boat.rot;
      }

      if (storyMode) {
        if (targetSubsystems[1] >= 0.5) {
          act2AtmoApplied = true;
          setAtmoPreset("golden", false);
          currentAtmo = JSON.parse(JSON.stringify(ATMOS.golden));
        } else if (targetSubsystems[0] >= 0.5) {
          targetAtmo = {
            ...ATMOS.quietMorning,
            sunCol: [2.42, 2.34, 2.22],
            fogDensity: 0.0033,
          };
          currentAtmo = JSON.parse(JSON.stringify(targetAtmo));
        }
      }

      marbleState.hasBlue = !!(data.marbleState && data.marbleState.hasBlue);
      marbleState.hasGreen = !!(data.marbleState && data.marbleState.hasGreen);
      marbleState.pineEchoSeen = !!(data.marbleState && data.marbleState.pineEchoSeen);
      marbleState.reunited = !!(data.marbleState && data.marbleState.reunited);
      marbleState.reunionSite =
        (data.marbleState && data.marbleState.reunionSite) || "cliff";
      part2State.unlocked = !!(data.part2State && data.part2State.unlocked);
      part2State.lensMode =
        part2State.unlocked && data.part2State && data.part2State.lensMode === 1 ? 1 : 0;
      trueSightMix = part2State.unlocked && part2State.lensMode === 1 ? 1.0 : 0.0;
      painterGhostMix = part2State.unlocked && part2State.lensMode === 0 ? 1.0 : 0.0;
      revealAnimTimer = 0.0;

      mirrorAlign.clear();
      if (Array.isArray(data.mirrorAlign)) {
        for (const [k, v] of data.mirrorAlign) mirrorAlign.set(k, v);
      }
      vaneChips.clear();
      if (Array.isArray(data.vaneChips)) {
        for (const [k, v] of data.vaneChips) vaneChips.set(k, v);
      }

      for (const w of discoveredWaystones.values()) refreshWaystoneVisual(w);
      for (const rId of attunedRelays) {
        const r = wg.nodeById[rId];
        if (r) refreshRelayVisual(r);
        refreshConduitVisual(rId);
      }

      completedTasks.clear();
      hearthStates.clear();
      if (Array.isArray(data.tasks)) {
        for (const tId of data.tasks) {
          const tn = wg.nodeById[tId];
          if (tn) {
            completedTasks.add(tId);
            if (tn.taskKey === "hearths") {
              hearthStates.set(tId, { lit: true, igniteT: 0.6, channelWaveT: -1 });
            }
            refreshTaskVisual(tn);
          }
        }
      }
      for (const [mId] of mirrorAlign) {
        const tn = wg.nodeById[mId];
        if (tn && !completedTasks.has(mId)) refreshTaskVisual(tn);
      }
      syncWildlifeEco(true, 0);
      collectedForage.clear();
      if (Array.isArray(data.forage)) {
        for (const fKey of data.forage) collectedForage.add(fKey);
      }
      for (const k in satchel) {
        satchel[k] =
          data.satchel && Number.isFinite(data.satchel[k])
            ? Math.max(0, Math.floor(data.satchel[k]))
            : 0;
      }
      if (data.activeTool && TOOL_ORDER.includes(data.activeTool)) {
        activeTool = data.activeTool;
      }
      playerCairns.length = 0;
      if (Array.isArray(data.cairns)) {
        for (const c of data.cairns) {
          if (c && Number.isFinite(c.x) && Number.isFinite(c.z)) {
            playerCairns.push(c);
          }
        }
      }
      bestStoneSkips = Number.isFinite(data.bestSkips) ? data.bestSkips : 0;
      visualUnlockedStage = getUnlockedStage();
      boundaryMist = 0.0;
      updateObjectivePill();
      renderSatchelBar();
      refreshChalkWallMarble();
      refreshMarenWorkshopVisual();

      syncSubsystemHUD();
      updateJournalTelemetry();
      return true;
    } catch (_) {
      return false;
    }
  }
  function updateJournalTelemetry() {
    $("relic-val").textContent =
      `${discoveredJournal.size}/${getTotalJournalCount()}`;
  }
  function recordJournalNode(nodeId, showBanner = true, persist = true) {
    const wg = getWorldGraph();
    let jEntry = null;
    const node = wg.nodeById[nodeId];
    if (node && node.journal) {
      jEntry = node.journal;
    } else if (
      nodeId === "marbles_reunited" &&
      W.JOURNAL_TEMPLATES &&
      W.JOURNAL_TEMPLATES.marbles_reunited
    ) {
      const tpl = W.JOURNAL_TEMPLATES.marbles_reunited;
      const rc = wg.reunionCairnPos || { x: -310, y: 29, z: 378 };
      jEntry = {
        id: nodeId,
        order: 21,
        act: tpl.act,
        province: tpl.province,
        author: tpl.author,
        title: tpl.title,
        diagnostic: tpl.diagnostic || null,
        summary: tpl.summary,
        body: tpl.body,
        x: rc.x,
        y: rc.y,
        z: rc.z,
      };
    } else if (
      nodeId === "lighthouse_reveal" &&
      W.JOURNAL_TEMPLATES &&
      W.JOURNAL_TEMPLATES.lighthouse_reveal
    ) {
      const tpl = W.JOURNAL_TEMPLATES.lighthouse_reveal;
      const sock = wg.lighthouseSocketPos || { x: ISLAND.seaStack.x, y: 20, z: ISLAND.seaStack.z };
      jEntry = {
        id: nodeId,
        order: 22,
        act: tpl.act,
        province: tpl.province,
        author: tpl.author,
        title: tpl.title,
        diagnostic: tpl.diagnostic || null,
        summary: tpl.summary,
        body: tpl.body,
        x: sock.x,
        y: sock.y,
        z: sock.z,
      };
    }
    if (!jEntry) return false;
    const isNew = !discoveredJournal.has(nodeId);
    if (isNew) {
      discoveredJournal.set(nodeId, jEntry);
      updateJournalTelemetry();
      updateObjectivePill();
      if (nodeId === "maren_workshop") {
        refreshMarenWorkshopVisual();
        if (persist) {
          const tPrism2 = wg.nodeById.task_prism_2;
          if (tPrism2) triggerLookBeat(tPrism2.x, tPrism2.y + 3.0, tPrism2.z, 2.0);
        }
      }
      if (jEntry.stamp) showDiagFlash(jEntry.stamp, 2600);
      if (jEntry.anomaly) {
        const anomalyMsg = jEntry.anomaly;
        setTimeout(() => showDiagFlash(anomalyMsg, 400), jEntry.stamp ? 2850 : 400);
      }
      if (persist) saveProgress();
    }
    if (showBanner) {
      showLoreBanner(
        `${String(jEntry.order).padStart(2, "0")}. ${jEntry.title}`,
        jEntry.body || jEntry.summary,
        `Act ${jEntry.act} · ${jEntry.author}`,
      );
    }
    return isNew;
  }
  function triggerLookBeat(tx, ty, tz, dur = 2.0) {
    const dx = tx - player.x,
      dz = tz - player.z;
    const hDist = Math.hypot(dx, dz) || 1;
    lookBeat.active = true;
    lookBeat.t = 0;
    lookBeat.dur = dur;
    lookBeat.yaw = Math.atan2(dx, -dz);
    lookBeat.pitch = clamp(Math.atan2(ty - player.y, hDist), -0.65, 0.55);
  }
  function cycleActiveTool(dir = 1) {
    const available = TOOL_ORDER.filter((id) => (satchel[id] || 0) > 0);
    if (!available.length) {
      showToast("Satchel empty — gather flowers, shards, sea glass, thyme, or river stones");
      return;
    }
    const idx = available.indexOf(activeTool);
    activeTool = available[(idx + dir + available.length) % available.length];
    renderSatchelBar();
    const def = W.FORAGE_ITEMS[activeTool];
    if (def) showToast(`Selected: ${def.name} ([R] to use)`);
  }
  function renderSatchelBar() {
    const bar = $("satchel-bar");
    if (!bar) return;
    const TOOL_SHORT = {
      white_aster: "Aster",
      malachite_shard: "Malachite",
      sea_glass: "Sea Glass",
      alpine_thyme: "Thyme",
      river_stone: "Stone",
    };
    const available = TOOL_ORDER.filter((id) => (satchel[id] || 0) > 0);
    if (!available.includes(activeTool) && available.length > 0) {
      activeTool = available[0];
    }
    bar.innerHTML = "";
    for (const id of available) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "satchel-chip" + (id === activeTool ? " active" : "");
      chip.title = (W.FORAGE_ITEMS[id] && W.FORAGE_ITEMS[id].note) || id;
      chip.innerHTML = `<span>${TOOL_SHORT[id]}</span><b>×${satchel[id]}</b>`;
      chip.onclick = () => {
        activeTool = id;
        renderSatchelBar();
        updateWorldPlay(0);
      };
      bar.appendChild(chip);
    }
    if (marbleState.hasBlue || marbleState.hasGreen) {
      const mChip = document.createElement("span");
      mChip.className = "satchel-chip keepsake";
      mChip.title = marbleState.reunited
        ? "Sera's Twin Marbles reunited"
        : marbleState.hasBlue && marbleState.hasGreen
          ? "Bring both marbles to the Terrace Rim Overlook cairn"
          : "Sera's Blue Marble — follow its glint";
      const dots =
        (marbleState.hasBlue ? '<i class="m-dot blue"></i>' : "") +
        (marbleState.hasGreen ? '<i class="m-dot green"></i>' : "");
      mChip.innerHTML = `${dots}<span>${marbleState.reunited ? "Reunited" : "Marbles"}</span>`;
      bar.appendChild(mChip);
    }
    if (buffs.seaGlassTimer > 0) {
      const b = document.createElement("span");
      b.className = "satchel-chip buff";
      b.textContent = `Prism ${Math.ceil(buffs.seaGlassTimer)}s`;
      bar.appendChild(b);
    }
    if (buffs.thymeTimer > 0) {
      const b = document.createElement("span");
      b.className = "satchel-chip buff";
      b.textContent = `Wind ${Math.ceil(buffs.thymeTimer)}s`;
      bar.appendChild(b);
    }
  }
  function scheduleIntroLoreBanner(delayMs = 1200) {
    clearTimeout(introBannerTimer);
    introBannerTimer = setTimeout(() => {
      showToast(
        "Everything is still. A worn stone path leads down toward the cottages.",
        6200,
      );
      updateObjectivePill();
    }, delayMs);
  }
  function getProvinceTasks(wg, prov) {
    return (wg.nodes || []).filter(
      (n) => n.role === "task" && n.province === prov,
    );
  }
  function isTaskAssigned(taskNode) {
    if (!storyMode) return true;
    return !taskNode.assignBy || discoveredJournal.has(taskNode.assignBy);
  }
  function areProvinceTasksDone(wg, prov) {
    if (!storyMode) return true;
    const tasks = getProvinceTasks(wg, prov);
    return tasks.every((t) => completedTasks.has(t.id));
  }
  function getActiveStoryGuidance() {
    if (!storyMode) return null;
    const wg = getWorldGraph();
    const actOrder = [
      { prov: 0, wsId: "act1_terraces", assignId: "village_0" },
      { prov: 1, wsId: "act2_glade", assignId: "maren_workshop" },
      { prov: 2, wsId: "act3_bay", assignId: "dock_2" },
      { prov: 3, wsId: "act4_spires", assignId: "weather_3" },
    ];
    for (const act of actOrder) {
      if (discoveredWaystones.has(act.wsId)) continue;
      if (!discoveredJournal.has(act.assignId)) {
        const n = wg.nodeById[act.assignId];
        return n ? { kind: "assign", prov: act.prov, nodes: [n] } : null;
      }
      const tasks = getProvinceTasks(wg, act.prov).filter((t) => !completedTasks.has(t.id));
      if (tasks.length > 0) {
        return { kind: "task", prov: act.prov, nodes: tasks };
      }
      const relays = getProvinceRelays(wg, act.prov).filter((r) => !attunedRelays.has(r.id));
      if (relays.length > 0) {
        return { kind: "relay", prov: act.prov, nodes: relays };
      }
      const ws = wg.waystones.find((w) => w.province === act.prov);
      return ws ? { kind: "waystone", prov: act.prov, nodes: [ws] } : null;
    }
    return null;
  }
  function updateObjectivePill() {
    const el = $("objective-pill");
    if (!el) return;
    if (!storyMode) {
      el.innerHTML = `<b>Free Explore:</b> Roam the Reach · Gather &amp; skip stones ([R])`;
      return;
    }
    const wg = getWorldGraph();
    const wsOrder = [
      { prov: 0, wsId: "act1_terraces", assignId: "village_0", assignLabel: "Follow the worn stone path to Terrace Hamlet", taskLabel: "Light the Terrace Hearths", relayLabel: "Touch the Terrace Singing Stones", wsLabel: "Wake the Spire" },
      { prov: 1, wsId: "act2_glade", assignId: "maren_workshop", assignLabel: "Visit Maren's Pigment Workshop in the Glade", taskLabel: "Turn the Brass Sun-Mirrors", relayLabel: "Touch the Glade Singing Stones", wsLabel: "Wake the Glade Waystone" },
      { prov: 2, wsId: "act3_bay", assignId: "dock_2", assignLabel: "Visit the Halcyon Slipway on Mirror-Tide Bay", taskLabel: "Light the Channel Lanterns", relayLabel: "Touch the Bay Singing Stones", wsLabel: "Wake the Bay Waystone" },
      { prov: 3, wsId: "act4_spires", assignId: "weather_3", assignLabel: "Climb to Weather Station Alpha", taskLabel: "Clear Rime Ice from the Wind-Vanes", relayLabel: "Touch the High Ridge Singing Stone", wsLabel: "Wake the Spires Waystone" },
    ];
    for (const act of wsOrder) {
      if (discoveredWaystones.has(act.wsId)) continue;
      const actNum = act.prov + 1;
      if (!discoveredJournal.has(act.assignId)) {
        el.innerHTML = `<b>Act ${actNum}:</b> ${act.assignLabel}`;
        return;
      }
      const tasks = getProvinceTasks(wg, act.prov);
      const doneT = tasks.filter((t) => completedTasks.has(t.id)).length;
      if (doneT < tasks.length) {
        el.innerHTML = `<b>Act ${actNum}:</b> ${act.taskLabel} (${doneT}/${tasks.length})`;
        return;
      }
      const relays = getProvinceRelays(wg, act.prov);
      const doneR = relays.filter((r) => attunedRelays.has(r.id)).length;
      if (doneR < relays.length) {
        el.innerHTML = `<b>Act ${actNum}:</b> ${act.relayLabel} (${doneR}/${relays.length})`;
        return;
      }
      if (act.wsId === "act3_bay" && Math.hypot(player.x - 412, player.z - 134) > 36) {
        el.innerHTML = boat.sailing
          ? `<b>Act 3:</b> Sail east to the ivory sandbar &amp; Wake the Bay Waystone`
          : `<b>Act 3:</b> Board the sailboat at the Halcyon Slipway to reach the Bay Waystone`;
        return;
      }
      el.innerHTML = `<b>Act ${actNum}:</b> Hold [E] to ${act.wsLabel}`;
      return;
    }
    if (part2State.unlocked) {
      const lensTag = part2State.lensMode === 1 ? "True Sight" : "Painter's Eye";
      el.innerHTML = `<b>New Reach (${lensTag}):</b> Press [O] to switch lens · Rebuild the Reach`;
      return;
    }
    if (marbleState.hasBlue && marbleState.hasGreen) {
      el.innerHTML = `<b>Lighthouse Gallery:</b> Fly ([F]) to the Lantern Gallery &amp; slot Sera's marbles`;
      return;
    }
    el.innerHTML = `<b>Flight Unlocked:</b> Fly ([F]) to the Lantern Gallery &amp; Terrace Rim Overlook`;
  }
  function findDrySpawn(scheduleBanner = true) {
    const wg = getWorldGraph();
    const sp = wg.nodes.find((n) => n.role === "spawn") || wg.nodeById.spawn_0;
    const next = (sp.nextId && wg.nodeById[sp.nextId]) || wg.nodes[1] || sp;
    // Place player just outside the open threshold of The Arbor Shelter facing the first waypoint
    const dirX = next.x - sp.x,
      dirZ = next.z - sp.z;
    const inv = 1 / (Math.hypot(dirX, dirZ) || 1);
    const sx = sp.x + dirX * inv * 3.8;
    const sz = sp.z + dirZ * inv * 3.8;
    const sy = getTerrainHeight(sx, sz);
    player.x = sx;
    player.z = sz;
    player.y = Math.max(sy, 1.0) + 1.72;
    player.yaw = Math.atan2(dirX, -dirZ);
    player.pitch = -0.22;
    recordJournalNode(sp.id, false, false);
    clearTimeout(introBannerTimer);
    introBannerTimer = null;
    if (scheduleBanner) {
      wakeUp.active = true;
      wakeUp.elapsed = 0;
      wakeUp.cancelledPitch = false;
      playerLookRadians = 0;
      playerMoveMeters = 0;
      updateControlsPill();
      scheduleIntroLoreBanner(1200);
    }
  }

  function swoopTo(name, tx, ty, tz) {
    if (storyMode && !isPointUnlocked(tx, tz)) {
      showToast(MIST_TOASTS[getUnlockedStage()] || MIST_TOASTS[0]);
      return;
    }
    tourMode = false;
    $("tour-btn").classList.remove("cyan-active");
    const ang = Math.atan2(player.x - tx, player.z - tz);
    swoop.active = true;
    swoop.t = 0;
    swoop.dur = clamp(
      1.8 + Math.hypot(tx - player.x, tz - player.z) / 95,
      1.8,
      3.6,
    );
    swoop.sx = player.x;
    swoop.sy = player.y;
    swoop.sz = player.z;
    swoop.ex = tx + Math.sin(ang) * 14;
    swoop.ez = tz + Math.cos(ang) * 14;
    swoop.ey = Math.max(getTerrainHeight(swoop.ex, swoop.ez) + 4.5, ty);
    swoop.eyaw = Math.atan2(tx - swoop.ex, -(tz - swoop.ez));
    if (!player.flying && (!storyMode || subsystems[3] >= 0.5)) toggleFlight();
    showToast(`Swooping to ${name}...`);
  }
  function startSwoopToLandmark() {
    const cand = [];
    const unlockedWs = getIslandWaystones()
      .filter((w) => !discoveredWaystones.has(w.id) && isPointUnlocked(w.x, w.z))
      .map((w) => ({ ...w, dist: Math.hypot(player.x - w.x, player.z - w.z) }))
      .sort((a, b) => a.dist - b.dist);
    const nw = unlockedWs[0];
    if (nw)
      cand.push({
        name:
          getUnlockedStage() === 0 && nw.id === "act1_terraces"
            ? "Tall Stone Spire"
            : "Waystone",
        x: nw.x,
        z: nw.z,
        y: getTerrainHeight(nw.x, nw.z) + 5.5,
        d: nw.dist * 0.85,
      });
    const nv = getNearestVillage(player.x, player.z);
    if (nv && isPointUnlocked(nv.x, nv.z))
      cand.push({
        name: nv.id === "maren_workshop" ? "Maren's Pigment Workshop" : "Terrace Hamlet",
        x: nv.x,
        z: nv.z,
        y: getTerrainHeight(nv.x, nv.z) + 8.5,
        d: nv.dist,
      });
    const nl = getNearestLighthouse(player.x, player.z);
    if (nl && isPointUnlocked(nl.x, nl.z))
      cand.push({
        name: "Mirror-Tide Lighthouse",
        x: nl.x,
        z: nl.z,
        y: getTerrainHeight(nl.x, nl.z) + 18.0,
        d: nl.dist * 0.9,
      });
    if (!cand.length) {
      showToast("No nearby landmarks in open ground");
      return;
    }
    cand.sort((a, b) => a.d - b.d);
    swoopTo(cand[0].name, cand[0].x, cand[0].y, cand[0].z);
  }
  function startSwoopToRegion() {
    const cur = getRegionInfo(player.x, player.z);
    const unlockedRegions = Object.values(ISLAND.regions).filter((r) =>
      isRegionUnlocked(r.id),
    );
    if (unlockedRegions.length <= 1) {
      showToast(
        "Only Wind-Step Terraces is open right now. Wake the tall stone spire to part the mist.",
      );
      return;
    }
    let target = unlockedRegions.find(
      (r) => r.id !== cur.id && !discoveredRegions.has(r.id),
    );
    if (!target) {
      const idx = unlockedRegions.findIndex((r) => r.id === cur.id);
      target = unlockedRegions[(idx + 1) % unlockedRegions.length];
    }
    swoopTo(
      target.name,
      target.x,
      Math.max(getTerrainHeight(target.x, target.z) + 14.0, 20.0),
      target.z,
    );
  }

  function renderJournal() {
    const list = $("journal-list");
    const status = $("journal-status");
    const wg = getWorldGraph();
    const curReg = getRegionInfo(player.x, player.z);
    const regIdx = REGION_STAGE[curReg.id] ?? 0;
    const regionNotes = (wg.nodes || []).filter(
      (n) => !!n.journal && n.province === regIdx,
    );
    const foundNotes = regionNotes.filter((n) =>
      discoveredJournal.has(n.id),
    ).length;
    const regionStones = getProvinceRelays(wg, regIdx);
    const litStones = regionStones.filter((r) =>
      attunedRelays.has(r.id),
    ).length;
    status.textContent = `${PLACE_NAMES[regIdx]} — ${foundNotes} of ${regionNotes.length} Notes · ${litStones} of ${regionStones.length} Stones Lit`;
    if ($("tab-journal")) $("tab-journal").classList.toggle("active", journalTab === "journal");
    if ($("tab-satchel")) $("tab-satchel").classList.toggle("active", journalTab === "satchel");
    if (journalTab === "satchel") {
      const items = Object.values(W.FORAGE_ITEMS || {});
      const totalCarried = Object.values(satchel).reduce((a, b) => a + b, 0);
      const keepHtml =
        `<div class="journal-meta" style="margin-bottom:6px">Keepsakes</div>` +
        `<div class="satchel-grid" style="margin-bottom:12px">` +
        `<div class="satchel-card"><div class="satchel-card-head"><b>Sera's Blue Marble</b><span class="satchel-count">${marbleState.hasBlue ? "Carried" : "Chalk Wall Cairn"}</span></div><div class="satchel-meta">Act 1 · Keepsake</div><div class="satchel-note">${W.KEEPSAKE_ITEMS.blue_marble.note}</div></div>` +
        `<div class="satchel-card"><div class="satchel-card-head"><b>Sera's Green Marble</b><span class="satchel-count">${marbleState.reunited ? "Reunited" : marbleState.hasGreen ? "Carried" : "Sea-Stack Eaves"}</span></div><div class="satchel-meta">Act 4 · Keepsake</div><div class="satchel-note">${W.KEEPSAKE_ITEMS.green_marble.note}</div></div>` +
        `</div>`;
      list.innerHTML =
        keepHtml +
        `<div class="journal-meta" style="margin-bottom:6px">Carried Reagents: ${totalCarried} · Cairns Stacked: ${playerCairns.length} · Best Stone Skip: ${bestStoneSkips} ${bestStoneSkips === 1 ? "skip" : "skips"}</div>`;
      const grid = document.createElement("div");
      grid.className = "satchel-grid";
      for (const it of items) {
        const count = satchel[it.id] || 0;
        const card = document.createElement("div");
        card.className = "satchel-card";
        card.innerHTML = `<div class="satchel-card-head"><b>${it.name}</b><span class="satchel-count">×${count}</span></div><div class="satchel-meta">${it.region}</div><div class="satchel-note">${it.note}</div>`;
        grid.appendChild(card);
      }
      list.appendChild(grid);
      return;
    }
    if (!discoveredJournal.size && !discoveredWaystones.size) {
      list.innerHTML = `<div class="journal-empty">No notes found yet.<br>Follow the stone paths and press <b>E</b> at notes, singing stones, and Waystones.</div>`;
      return;
    }
    list.innerHTML = "";
    const entries = Array.from(discoveredJournal.values()).sort(
      (a, b) => a.order - b.order,
    );
    for (const j of entries) {
      const el = document.createElement("div");
      el.className = "journal-entry";
      const diagHtml = j.diagnostic
        ? `<div class="journal-diag">${j.diagnostic}</div>`
        : "";
      const placeLabel = PLACE_NAMES[j.province ?? 0] || `Act ${j.act}`;
      el.innerHTML = `<div><div class="journal-meta">${placeLabel} · ${j.author}</div><h3>${String(j.order).padStart(2, "0")}. ${j.title}</h3>${diagHtml}<p>${j.body}</p></div>`;
      const btn = document.createElement("button");
      btn.className = "btn";
      btn.textContent = "Swoop";
      btn.onclick = () => {
        $("journal-modal").classList.remove("open");
        swoopTo(j.title, j.x, getTerrainHeight(j.x, j.z) + 5.5, j.z);
      };
      el.appendChild(btn);
      list.appendChild(el);
    }
    for (const w of discoveredWaystones.values()) {
      if (discoveredJournal.has(w.nodeId || w.id)) continue;
      const el = document.createElement("div");
      el.className = "journal-entry";
      el.innerHTML = `<div><div class="journal-meta">${w.biome}</div><h3>${w.title}</h3><p>${w.text}</p></div>`;
      const btn = document.createElement("button");
      btn.className = "btn";
      btn.textContent = "Swoop";
      btn.onclick = () => {
        $("journal-modal").classList.remove("open");
        swoopTo(w.title, w.x, getTerrainHeight(w.x, w.z) + 5.5, w.z);
      };
      el.appendChild(btn);
      list.appendChild(el);
    }
  }
  function toggleJournal() {
    const m = $("journal-modal");
    const open = !m.classList.contains("open");
    if (open) {
      if (document.pointerLockElement) document.exitPointerLock();
      for (const k in keys) keys[k] = false;
      dragging = false;
      touchInteractHeld = false;
      touchJumpHeld = false;
      renderJournal();
    }
    m.classList.toggle("open", open);
    updateControlsPill();
  }

  function resolveCollisions() {
    const pcx = Math.floor(player.x / CHUNK_SIZE),
      pcz = Math.floor(player.z / CHUNK_SIZE);
    for (let iter = 0; iter < 2; iter++) {
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++) {
          const ch = chunks.get(`${pcx + dx},${pcz + dz}`);
          if (!ch) continue;
          for (const col of ch.colliders) {
            const ddx = player.x - col.x,
              ddz = player.z - col.z;
            const minR = col.r + 0.42,
              d2 = ddx * ddx + ddz * ddz;
            if (d2 < minR * minR && d2 > 1e-6) {
              const d = Math.sqrt(d2),
                nx = ddx / d,
                nz = ddz / d,
                push = minR - d;
              player.x += nx * push;
              player.z += nz * push;
              const vn = player.vx * nx + player.vz * nz;
              if (vn < 0) {
                player.vx -= nx * vn;
                player.vz -= nz * vn;
              }
            }
          }
        }
    }
  }

  function updateConduitPulses(dt) {
    let anyHearthActive = false;
    const wg = getWorldGraph();
    for (const [hId, hs] of hearthStates) {
      if (!hs.lit) continue;
      if (hs.igniteT < 0.6) {
        hs.igniteT = Math.min(0.6, hs.igniteT + dt);
        const tn = wg.nodeById[hId];
        if (tn) refreshTaskVisual(tn);
      }
      if (hs.channelWaveT >= 0) {
        hs.channelWaveT += dt;
        anyHearthActive = true;
        if (hs.channelWaveT >= 1.4) hs.channelWaveT = -1;
      }
    }
    const pulseActive = unlitChannelPulse.timer > 0;
    if (pulseActive) {
      unlitChannelPulse.timer = Math.max(0, unlitChannelPulse.timer - dt);
    }
    if (!anyHearthActive && !pulseActive && !conduitAnimDirty) return;

    const pNorm = pulseActive
      ? 1.0 - unlitChannelPulse.timer / unlitChannelPulse.dur
      : 0;
    const pEnv = pulseActive
      ? Math.sin(clamp(unlitChannelPulse.timer / unlitChannelPulse.dur, 0, 1) * Math.PI)
      : 0;

    for (const ch of chunks.values()) {
      const list = ch.lists.conduits;
      const ib = ch.instBufs.conduits;
      const metaList = ch.conduitMeta;
      if (!list || !list.length || !ib || !metaList) continue;
      let dirty = false;
      for (let i = 0; i < metaList.length; i++) {
        const m = metaList[i];
        let targetEm =
          m.relayId && attunedRelays.has(m.relayId)
            ? 1.0
            : m.hearthId && completedTasks.has(m.hearthId)
              ? 0.65
              : 0.0;
        if (m.hearthId && hearthStates.has(m.hearthId)) {
          const hs = hearthStates.get(m.hearthId);
          if (hs.channelWaveT >= 0) {
            const front = hs.channelWaveT / 1.1;
            const wave =
              Math.exp(-Math.pow((m.tAlong - front) * 5.0, 2.0)) * 0.65;
            targetEm = Math.max(m.tAlong <= front ? 0.65 : 0.0, wave);
          }
        }
        if (pulseActive) {
          if (
            unlitChannelPulse.mode === "hearths" &&
            m.hearthId &&
            !completedTasks.has(m.hearthId)
          ) {
            const wave =
              (0.55 + 0.45 * Math.sin((1 - m.tAlong) * 10.0 - pNorm * 14.0)) *
              pEnv *
              0.95;
            targetEm = Math.max(targetEm, wave);
          } else if (
            unlitChannelPulse.mode === "relays" &&
            m.relayId &&
            !attunedRelays.has(m.relayId)
          ) {
            const wave =
              (0.55 + 0.45 * Math.sin((1 - m.tAlong) * 10.0 - pNorm * 14.0)) *
              pEnv *
              0.95;
            targetEm = Math.max(targetEm, wave);
          }
        }
        if (Math.abs(list[m.idx + 7] - targetEm) > 0.004) {
          list[m.idx + 7] = targetEm;
          dirty = true;
        }
      }
      if (dirty) {
        gl.bindBuffer(gl.ARRAY_BUFFER, ib.buf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(list));
      }
    }
    conduitAnimDirty = anyHearthActive || pulseActive;
  }

  function updatePlayer(dt) {
    const prevYaw = player.yaw;
    if (wakeUp.active) {
      wakeUp.elapsed += dt;
      if (!wakeUp.cancelledPitch && wakeUp.elapsed <= wakeUp.pitchDur) {
        const tPitch = clamp(wakeUp.elapsed / wakeUp.pitchDur, 0, 1);
        const eased = 1 - Math.pow(1 - tPitch, 3);
        player.pitch = lerp(-0.22, -0.04, eased);
      }
      if (wakeUp.elapsed >= Math.max(wakeUp.pitchDur, wakeUp.windDur) + 0.5) {
        wakeUp.active = false;
      }
    }
    updateConduitPulses(dt);
    const wasTelemOnline = isTelemetryOnline();
    const unlockedStage = getUnlockedStage();
    if (visualUnlockedStage < unlockedStage) {
      visualUnlockedStage = Math.min(unlockedStage, visualUnlockedStage + dt / 3.0);
    } else if (visualUnlockedStage > unlockedStage) {
      visualUnlockedStage = Math.max(unlockedStage, visualUnlockedStage - dt / 3.0);
    }
    // Smooth 2.5s lerp for 4-act subsystems & province visual awakening
    const subAlpha = clamp(dt / 2.5, 0, 1);
    for (let i = 0; i < 4; i++) {
      subsystems[i] = lerp(subsystems[i], targetSubsystems[i], subAlpha);
      provincePower[i] = lerp(
        provincePower[i],
        targetProvincePower[i],
        subAlpha,
      );
    }
    syncWildlifeEco(false, dt);
    if (
      storyMode &&
      !userPickedAtmo &&
      !act2AtmoApplied &&
      subsystems[1] >= 0.5
    ) {
      act2AtmoApplied = true;
      setAtmoPreset("golden", false);
    }
    if (isTelemetryOnline() !== wasTelemOnline) {
      syncSubsystemHUD();
      if (isTelemetryOnline()) drawMinimap(true);
    }
    if (pulseWave.active) {
      pulseWave.radius += dt * 125;
      pulseWave.intensity = clamp(1.0 - pulseWave.radius / 420, 0, 1);
      if (pulseWave.radius >= 420) {
        pulseWave.active = false;
        pulseWave.intensity = 0;
      }
    }
    if (painterFlash > 0) painterFlash = Math.max(0, painterFlash - dt * 0.65);
    if (revealAnimTimer > 0) revealAnimTimer = Math.max(0, revealAnimTimer - dt);
    const targetTS = part2State.unlocked && part2State.lensMode === 1 ? 1.0 : 0.0;
    const targetPG = part2State.unlocked && part2State.lensMode === 0 ? 1.0 : 0.0;
    const tsSpeed = revealAnimTimer > 0 ? 1.15 : 3.2;
    trueSightMix += (targetTS - trueSightMix) * Math.min(1, dt * tsSpeed);
    painterGhostMix += (targetPG - painterGhostMix) * Math.min(1, dt * 3.2);
    const prevBuffActive = buffs.seaGlassTimer > 0 || buffs.thymeTimer > 0;
    if (buffs.seaGlassTimer > 0) buffs.seaGlassTimer = Math.max(0, buffs.seaGlassTimer - dt);
    if (buffs.thymeTimer > 0) buffs.thymeTimer = Math.max(0, buffs.thymeTimer - dt);
    if (buffs.malachitePulseTimer > 0) buffs.malachitePulseTimer = Math.max(0, buffs.malachitePulseTimer - dt);
    if (prevBuffActive && buffs.seaGlassTimer <= 0 && buffs.thymeTimer <= 0) renderSatchelBar();
    if (lookBeat.active && !swoop.active && !tourMode) {
      lookBeat.t += dt;
      let dYaw = lookBeat.yaw - player.yaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      player.yaw += dYaw * clamp(dt * 3.2, 0, 1);
      player.pitch = lerp(player.pitch, lookBeat.pitch, clamp(dt * 3.2, 0, 1));
      if (lookBeat.t >= lookBeat.dur) lookBeat.active = false;
    }

    if (swoop.active) {
      swoop.t = Math.min(1, swoop.t + dt / swoop.dur);
      const u = smoothstep(0, 1, swoop.t);
      player.x = lerp(swoop.sx, swoop.ex, u);
      player.z = lerp(swoop.sz, swoop.ez, u);
      player.y = lerp(swoop.sy, swoop.ey, u) + Math.sin(u * Math.PI) * 26.0;
      let dyaw = swoop.eyaw - player.yaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      player.yaw += dyaw * clamp(dt * 4.5, 0, 1);
      player.pitch = lerp(player.pitch, -0.18, clamp(dt * 3.0, 0, 1));
      player.fov = lerp(
        player.fov,
        userFov + Math.sin(u * Math.PI) * 14,
        clamp(dt * 5, 0, 1),
      );
      if (swoop.t >= 1) {
        swoop.active = false;
        player.vx = player.vy = player.vz = 0;
      }
      updateAudio(dt, 24);
      return;
    }

    if (tourMode) {
      tourTime += dt;
      let steer =
        Math.sin(tourTime * 0.14) * 0.28 + Math.cos(tourTime * 0.07) * 0.18;
      if (storyMode && unlockedStage < 3 && getLockedWeight(player.x, player.z, unlockedStage) > 0.32) {
        const ctr = getNearestUnlockedCenter(player.x, player.z, unlockedStage);
        let dYaw = Math.atan2(ctr.x - player.x, -(ctr.z - player.z)) - player.yaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        steer = clamp(dYaw * 2.0, -1.6, 1.6);
      }
      player.yaw += steer * dt;
      const spd = 11.5;
      player.x += Math.sin(player.yaw) * spd * dt;
      player.z -= Math.cos(player.yaw) * spd * dt;
      const gH = Math.max(getTerrainHeight(player.x, player.z), WATER_LEVEL);
      const aheadH = Math.max(
        getTerrainHeight(
          player.x + Math.sin(player.yaw) * 22,
          player.z - Math.cos(player.yaw) * 22,
        ),
        WATER_LEVEL,
      );
      const targetY =
        Math.max(gH, aheadH) + 12.0 + Math.sin(tourTime * 0.25) * 4.5;
      player.y = lerp(player.y, targetY, clamp(dt * 1.4, 0, 1));
      player.pitch = lerp(
        player.pitch,
        -0.14 + Math.sin(tourTime * 0.21) * 0.06,
        clamp(dt * 1.8, 0, 1),
      );
      player.fov = lerp(player.fov, userFov + 4, clamp(dt * 2, 0, 1));
      let tDyaw = player.yaw - prevYaw;
      while (tDyaw > Math.PI) tDyaw -= Math.PI * 2;
      while (tDyaw < -Math.PI) tDyaw += Math.PI * 2;
      player.roll = lerp(
        player.roll,
        clamp((tDyaw / dt) * 0.14, -0.095, 0.095),
        clamp(dt * 4.5, 0, 1),
      );
      player.bobOffset = lerp(player.bobOffset, 0, clamp(dt * 10, 0, 1));
      updateAudio(dt, spd);
      return;
    }

    const gp = pollGamepad(dt);
    let keyTurn = 0;
    if (!boat.sailing) {
      if (keys["ArrowLeft"]) keyTurn -= 1.95 * dt;
      if (keys["ArrowRight"]) keyTurn += 1.95 * dt;
    }
    if (keyTurn !== 0) {
      lookBeat.active = false;
      player.yaw += keyTurn;
      const prevLook = playerLookRadians;
      playerLookRadians += Math.abs(keyTurn);
      if (prevLook < 0.7 && playerLookRadians >= 0.7) updateControlsPill();
    }
    const fwd = [Math.sin(player.yaw), 0, -Math.cos(player.yaw)];
    const right = [Math.cos(player.yaw), 0, Math.sin(player.yaw)];
    let mx = touchMove.x + gp.mx,
      mz = -touchMove.y + gp.mz,
      my = 0;
    if (keys["KeyW"] || keys["ArrowUp"]) mz += 1;
    if (keys["KeyS"] || keys["ArrowDown"]) mz -= 1;
    if (keys["KeyD"]) mx += 1;
    if (keys["KeyA"]) mx -= 1;
    const jumpPressed = keys["Space"] || touchJumpHeld || gp.jump;
    const sprintHeld = keys["ShiftLeft"] || keys["ShiftRight"] || gp.sprint;

    if (!boat.initialized) resetBoatToMooring();
    if (boat.sailing && !player.flying) {
      const steerInput = clamp(mx + (keys["ArrowRight"] ? 1 : 0) - (keys["ArrowLeft"] ? 1 : 0), -1, 1);
      const maxBoatSpd = sprintHeld ? 16.5 : 13.0;
      let targetSpd = boat.speed * Math.exp(-dt * 0.65);
      if (mz > 0.05) {
        targetSpd = lerp(boat.speed, maxBoatSpd * clamp(mz, 0, 1), clamp(dt * 2.1, 0, 1));
      } else if (mz < -0.05) {
        targetSpd = lerp(boat.speed, -4.2 * clamp(-mz, 0, 1), clamp(dt * 3.0, 0, 1));
      }
      boat.speed = clamp(targetSpd, -4.5, maxBoatSpd);
      const turnAuthority = 0.65 + 0.55 * clamp(Math.abs(boat.speed) / 8.0, 0, 1);
      const turnDir = boat.speed < -0.5 ? -1 : 1;
      boat.turnVel = lerp(
        boat.turnVel,
        steerInput * 1.35 * turnAuthority * turnDir,
        clamp(dt * 5.0, 0, 1),
      );
      const dRot = boat.turnVel * dt;
      boat.rot += dRot;
      player.yaw += dRot;

      const bowX = -Math.sin(boat.rot);
      const bowZ = Math.cos(boat.rot);
      const stepX = bowX * boat.speed * dt;
      const stepZ = bowZ * boat.speed * dt;
      const canFloatAt = (tx, tz) => {
        if (Math.hypot(tx, tz) > 640) return false;
        if (getTerrainHeight(tx, tz) >= WATER_LEVEL - 0.18) return false;
        if (getTerrainHeight(tx + bowX * 1.9, tz + bowZ * 1.9) >= WATER_LEVEL - 0.12) return false;
        if (getPierSurfaceHeight(tx, tz) > -100) return false;
        return true;
      };
      if (canFloatAt(boat.x + stepX, boat.z + stepZ)) {
        boat.x += stepX;
        boat.z += stepZ;
      } else if (canFloatAt(boat.x + stepX, boat.z)) {
        boat.x += stepX;
        boat.speed *= 0.72;
      } else if (canFloatAt(boat.x, boat.z + stepZ)) {
        boat.z += stepZ;
        boat.speed *= 0.72;
      } else {
        boat.speed *= 0.22;
      }
      const ph = boat.x * 0.17 + boat.z * 0.13;
      const bobY = Math.sin(simTime * 1.65 + ph) * 0.16;
      player.x = boat.x - bowX * 1.15;
      player.z = boat.z - bowZ * 1.15;
      player.y = WATER_LEVEL + 1.68 + bobY;
      player.vx = bowX * boat.speed;
      player.vz = bowZ * boat.speed;
      player.vy = 0;
      player.onGround = false;
    } else if (player.flying) {
      if (jumpPressed) my += 1;
      if (keys["KeyC"] || keys["ControlLeft"] || gp.dive) my -= 1;
      const spd = sprintHeld ? 36 : 16;
      const cp = Math.cos(player.pitch),
        sp = Math.sin(player.pitch);
      const tx = (fwd[0] * cp * mz + right[0] * mx) * spd;
      const ty = (sp * mz + my) * spd;
      const tz = (fwd[2] * cp * mz + right[2] * mx) * spd;
      player.vx = lerp(player.vx, tx, clamp(dt * 4.5, 0, 1));
      player.vy = lerp(player.vy, ty, clamp(dt * 4.5, 0, 1));
      player.vz = lerp(player.vz, tz, clamp(dt * 4.5, 0, 1));
      player.x += player.vx * dt;
      player.y += player.vy * dt;
      player.z += player.vz * dt;
      const minH = Math.max(getWalkableHeight(player.x, player.z), WATER_LEVEL + 0.25) + 1.5;
      if (player.y < minH) {
        player.y = minH;
        player.vy = Math.max(0, player.vy);
      }
    } else {
      const curFloorH = getWalkableHeight(player.x, player.z);
      const inWater = curFloorH < WATER_LEVEL + 0.08;
      const canSprint = (!storyMode || subsystems[0] >= 0.5) && !inWater;
      if (sprintHeld && !canSprint && !inWater && simTime - lastGovToast > 12) {
        lastGovToast = simTime;
        showToast("Your stride feels heavy in the morning chill. Explore the terraces.");
      }
      const wadeDepth = clamp(WATER_LEVEL - curFloorH, 0, WADE_MAX_DEPTH);
      const wadeSlow = inWater ? lerp(0.82, 0.52, wadeDepth / WADE_MAX_DEPTH) : 1.0;
      const spdMul = (buffs.thymeTimer > 0 ? 1.25 : 1.0) * wadeSlow;
      const spd = (sprintHeld && canSprint ? 12.2 : 6.2) * spdMul;
      const len = Math.max(1, Math.hypot(mx, mz));
      player.vx = lerp(
        player.vx,
        ((fwd[0] * mz + right[0] * mx) / len) * (mx || mz ? spd : 0),
        clamp(dt * 10, 0, 1),
      );
      player.vz = lerp(
        player.vz,
        ((fwd[2] * mz + right[2] * mx) / len) * (mx || mz ? spd : 0),
        clamp(dt * 10, 0, 1),
      );
      // Alpine crosswind gusts on Cloud-Crowned Spires ridge before Waystone IV awakens
      const regNow = getRegionInfo(player.x, player.z);
      if (
        regNow.id === "spires" &&
        player.y > 52 &&
        !discoveredWaystones.has("act4_spires")
      ) {
        gustState.timer -= dt;
        if (gustState.timer <= 0) {
          gustState.active = 1.8;
          gustState.timer = 6.5 + Math.random() * 4.5;
          const ga = Math.random() * Math.PI * 2;
          gustState.dirX = Math.cos(ga);
          gustState.dirZ = Math.sin(ga);
        }
        if (gustState.active > 0) {
          gustState.active -= dt;
          const gustResist = buffs.thymeTimer > 0 ? 0.2 : 1.0;
          const gForce = Math.sin(clamp(gustState.active / 1.8, 0, 1) * Math.PI) * 5.2 * gustResist;
          player.vx += gustState.dirX * gForce * dt * 3.0;
          player.vz += gustState.dirZ * gForce * dt * 3.0;
        }
      }
      if (jumpPressed && player.onGround) {
        player.vy = inWater ? 4.4 : 6.8;
        player.onGround = false;
      }
      player.vy -= 18.0 * dt;
      const nextX = player.x + player.vx * dt;
      const nextZ = player.z + player.vz * dt;
      const nextFloorH = getWalkableHeight(nextX, nextZ);
      if (nextFloorH < WATER_LEVEL - WADE_MAX_DEPTH) {
        const tryX = getWalkableHeight(nextX, player.z) >= WATER_LEVEL - WADE_MAX_DEPTH;
        const tryZ = getWalkableHeight(player.x, nextZ) >= WATER_LEVEL - WADE_MAX_DEPTH;
        if (tryX) {
          player.x = nextX;
          player.vz = 0;
        } else if (tryZ) {
          player.z = nextZ;
          player.vx = 0;
        } else {
          // Gently push back toward shallower ground along terrain gradient
          const gx =
            getWalkableHeight(player.x + 1.0, player.z) -
            getWalkableHeight(player.x - 1.0, player.z);
          const gz =
            getWalkableHeight(player.x, player.z + 1.0) -
            getWalkableHeight(player.x, player.z - 1.0);
          const gLen = Math.hypot(gx, gz) || 1;
          player.vx = (gx / gLen) * 2.2;
          player.vz = (gz / gLen) * 2.2;
          player.x += player.vx * dt;
          player.z += player.vz * dt;
        }
        if (simTime - lastWaterToast > 5.0) {
          lastWaterToast = simTime;
          showToast(
            regNow.id === "bay"
              ? "The bay is too deep to wade — board the sailboat at the Halcyon Slipway."
              : "The water is too deep to wade.",
          );
        }
      } else {
        player.x = nextX;
        player.z = nextZ;
      }
      player.y += player.vy * dt;
      resolveCollisions();
      const gH =
        Math.max(getWalkableHeight(player.x, player.z), WATER_LEVEL - WADE_MAX_DEPTH) +
        1.72;
      if (player.y <= gH) {
        player.y = gH;
        player.vy = 0;
        player.onGround = true;
      }
    }

    if (storyMode && unlockedStage < 3) {
      const lw = getLockedWeight(player.x, player.z, unlockedStage);
      const targetBMist = lw > 0.25 ? smoothstep(0.25, 0.55, lw) : 0.0;
      boundaryMist = lerp(boundaryMist, targetBMist, clamp(dt * 4.0, 0, 1));
      if (lw > 0.42) {
        const ctr = getNearestUnlockedCenter(player.x, player.z, unlockedStage);
        const dx = ctr.x - player.x;
        const dz = ctr.z - player.z;
        const inv = 1 / (Math.hypot(dx, dz) || 1);
        const dirX = dx * inv;
        const dirZ = dz * inv;
        const pushFactor = smoothstep(0.42, 0.72, lw);
        const outVel = -(player.vx * dirX + player.vz * dirZ);
        if (outVel > 0) {
          player.vx += dirX * outVel * (0.65 + 0.35 * pushFactor);
          player.vz += dirZ * outVel * (0.65 + 0.35 * pushFactor);
        }
        const restoreSpd = 6.5 + pushFactor * 12.0;
        if (boat.sailing) {
          boat.x += dirX * restoreSpd * pushFactor * dt * 0.65;
          boat.z += dirZ * restoreSpd * pushFactor * dt * 0.65;
          boat.speed *= 0.6;
          const bowX = -Math.sin(boat.rot);
          const bowZ = Math.cos(boat.rot);
          player.x = boat.x - bowX * 1.15;
          player.z = boat.z - bowZ * 1.15;
        } else {
          player.vx = lerp(player.vx, dirX * restoreSpd, clamp(dt * (3.5 + pushFactor * 5.0), 0, 1));
          player.vz = lerp(player.vz, dirZ * restoreSpd, clamp(dt * (3.5 + pushFactor * 5.0), 0, 1));
          player.x += dirX * restoreSpd * pushFactor * dt * 0.65;
          player.z += dirZ * restoreSpd * pushFactor * dt * 0.65;
          if (!player.flying) {
            resolveCollisions();
            const gH2 =
              Math.max(getWalkableHeight(player.x, player.z), WATER_LEVEL - WADE_MAX_DEPTH) +
              1.72;
            if (player.y < gH2) {
              player.y = gH2;
              player.vy = 0;
              player.onGround = true;
            }
          }
        }
        const nowSec = performance.now() * 0.001;
        if (nowSec - lastMistToast >= 4.5) {
          lastMistToast = nowSec;
          showToast(MIST_TOASTS[unlockedStage] || MIST_TOASTS[0]);
        }
      }
    } else {
      boundaryMist = lerp(boundaryMist, 0.0, clamp(dt * 6.0, 0, 1));
    }

    const totalSpd = Math.hypot(player.vx, player.vy, player.vz);
    const hSpdNow = Math.hypot(player.vx, player.vz);
    if (loaderDismissed && hSpdNow > 0.35 && playerMoveMeters < 3.0) {
      const prevMove = playerMoveMeters;
      playerMoveMeters += hSpdNow * dt;
      if (prevMove < 3.0 && playerMoveMeters >= 3.0) {
        updateControlsPill();
      }
    }
    if (boat.sailing) {
      const ph = boat.x * 0.17 + boat.z * 0.13;
      const targetRoll = clamp(
        -boat.turnVel * 0.045 + Math.sin(simTime * 1.25 + ph * 1.3) * 0.025,
        -0.09,
        0.09,
      );
      player.roll = lerp(player.roll, targetRoll, clamp(dt * 5.5, 0, 1));
      player.bobOffset = lerp(player.bobOffset, 0, clamp(dt * 10, 0, 1));
    } else if (player.flying) {
      let fDyaw = player.yaw - prevYaw;
      while (fDyaw > Math.PI) fDyaw -= Math.PI * 2;
      while (fDyaw < -Math.PI) fDyaw += Math.PI * 2;
      const targetRoll = clamp(
        (fDyaw / dt) * 0.065 + mx * 0.038,
        -0.095,
        0.095,
      );
      player.roll = lerp(player.roll, targetRoll, clamp(dt * 5.0, 0, 1));
      player.bobOffset = lerp(player.bobOffset, 0, clamp(dt * 10, 0, 1));
    } else {
      player.roll = lerp(player.roll, 0, clamp(dt * 8.0, 0, 1));
      const hSpd = hSpdNow;
      if (controlPrefs.headBob && player.onGround && hSpd > 0.3) {
        player.bobPhase += hSpd * dt * 2.15;
        const targetBob =
          Math.sin(player.bobPhase) * 0.03 * clamp(hSpd / 5.4, 0, 1.25);
        player.bobOffset = lerp(
          player.bobOffset,
          targetBob,
          clamp(dt * 14, 0, 1),
        );
      } else {
        player.bobOffset = lerp(player.bobOffset, 0, clamp(dt * 10, 0, 1));
      }
    }
    const sprintingGround =
      !player.flying &&
      (!storyMode || subsystems[0] >= 0.5) &&
      sprintHeld &&
      totalSpd > 6.5;
    player.fov = lerp(
      player.fov,
      player.flying
        ? clamp(userFov + totalSpd * 0.32, 30, 92)
        : sprintingGround
          ? userFov + 3.2
          : userFov,
      clamp(dt * 4.5, 0, 1),
    );
    updateAudio(dt, totalSpd);

    // Data-Driven Proximity Auto-Discover & Interactive Targets Across All 4 Acts
    const wg = getWorldGraph();
    let nextInteract = null;
    let bestDist3 = Infinity;

    for (const node of wg.nodes) {
      const dist = Math.hypot(player.x - node.x, player.z - node.z);
      const dy = Math.abs(player.y - (node.y + 1.2));

      const autoDiscR = node.id === "village_0" ? 14.0 : 10.5;
      if (
        (node.role === "village" ||
          (node.role === "landmark" && node.autoDiscover)) &&
        dist < autoDiscR &&
        dy < 8.0 &&
        node.journal &&
        !discoveredJournal.has(node.id)
      ) {
        recordJournalNode(node.id, true);
        playTone(392.0, 0.25, 0.025, "sine");
      }

      const title =
        (node.journal && node.journal.title) || node.title || node.id;
      const dist3 = Math.hypot(dist, player.y - (node.y + 1.2));

      if (
        (node.role === "landmark" || node.role === "cache") &&
        dist < 6.5 &&
        dy < 6.0
      ) {
        if (dist3 < bestDist3) {
          bestDist3 = dist3;
          const LANDMARK_PROMPTS = {
            maren_workshop: "[E] Read Maren's Ledger",
            dock_2: "[E] Read Halcyon Manifest",
            mirror_lighthouse: "[E] Read Toma's Log",
            weather_3: "[E] Read Station Log",
            glasshouse_0: "[E] Read Conservatory Note",
          };
          nextInteract = {
            kind: node.role,
            node,
            prompt: LANDMARK_PROMPTS[node.id] || "[E] Read Note",
          };
        }
      } else if (
        node.role === "task" &&
        !completedTasks.has(node.id) &&
        dist < 5.2 &&
        dy < 5.0
      ) {
        if (dist3 < bestDist3) {
          bestDist3 = dist3;
          const assigned = isTaskAssigned(node);
          let tPrompt = assigned ? `[E] ${node.actionVerb}` : node.unassignedHint;
          if (assigned) {
            if (node.taskKey === "hearths") {
              tPrompt =
                satchel.white_aster > 0
                  ? `[E] Kindle Hearth (White Aster)`
                  : `Need White Aster (gather nearby)`;
            } else if (node.taskKey === "prisms") {
              const step = mirrorAlign.get(node.id) || 0;
              if (step === 0) {
                tPrompt =
                  satchel.malachite_shard > 0
                    ? `[E] Polish Sun-Mirror (Malachite)`
                    : `Need Malachite Shard (gather nearby)`;
              } else {
                tPrompt = `[E] Align Brass Mirror (${step}/${node.alignSteps || 3})`;
              }
            } else if (node.taskKey === "lanterns") {
              tPrompt =
                satchel.sea_glass > 0
                  ? `Hold [E] Focus Lantern (Sea Glass)`
                  : `Need Tidal Sea Glass (gather nearby)`;
            } else if (node.taskKey === "anemometers") {
              const chips = vaneChips.get(node.id) || 0;
              tPrompt =
                satchel.alpine_thyme > 0
                  ? `[E] Thaw Wind-Vane (Alpine Thyme)`
                  : `[E] Chip Rime Ice (${chips}/3)`;
            }
          }
          nextInteract = {
            kind: "task",
            node,
            assigned,
            prompt: tPrompt,
          };
        }
      } else if (
        node.role === "relay" &&
        !attunedRelays.has(node.id) &&
        dist < 6.2 &&
        dy < 6.0
      ) {
        if (dist3 < bestDist3) {
          bestDist3 = dist3;
          const tasksDone = areProvinceTasksDone(wg, node.province);
          nextInteract = {
            kind: "relay",
            node,
            tasksDone,
            prompt: tasksDone
              ? `Hold [E] Wake Singing Stone`
              : STONE_LOCKED_HINTS[node.province] || STONE_LOCKED_HINTS[0],
          };
        }
      } else if (
        node.id === "relay_1_2" &&
        attunedRelays.has("relay_1_2") &&
        marbleState.hasBlue &&
        !marbleState.pineEchoSeen &&
        dist < 5.0 &&
        dy < 5.0
      ) {
        if (dist3 < bestDist3) {
          bestDist3 = dist3;
          nextInteract = {
            kind: "pine_echo",
            node,
            prompt: `[E] Inspect Pebbles in Mortar`,
          };
        }
      } else if (node.role === "waystone" && dist < 6.2 && dy < 6.0) {
        const islandWs = getIslandWaystoneForNode(node);
        const wsKey = islandWs ? islandWs.id : node.id;
        if (
          !discoveredWaystones.has(wsKey) &&
          !discoveredWaystones.has(node.id) &&
          dist3 < bestDist3
        ) {
          bestDist3 = dist3;
          const reqRelays = getProvinceRelays(wg, node.province);
          const unattuned = reqRelays.filter(
            (r) => !attunedRelays.has(r.id),
          ).length;
          const ready = !storyMode || unattuned === 0;
          const wakeLabel =
            node.province === 0 && !discoveredWaystones.has("act1_terraces")
              ? "Hold [E] Wake the Spire"
              : "Hold [E] Wake Waystone";
          const prompt = ready
            ? wakeLabel
            : WAYSTONE_LOCKED_PROMPTS[node.province] || WAYSTONE_LOCKED_PROMPTS[0];
          nextInteract = { kind: "waystone", node, ready, prompt };
        }
      }
    }

    // Sera's Blue Marble (Chalk Wall cairn), Green Marble (Lighthouse gallery) & Twin Reunion
    if (wg.blueMarblePos && !marbleState.hasBlue) {
      const bm = wg.blueMarblePos;
      const bd = Math.hypot(player.x - bm.x, player.z - bm.z);
      if (bd < 3.6 && Math.abs(player.y - (bm.y + 1.0)) < 3.5) {
        nextInteract = {
          kind: "blue_marble",
          pos: bm,
          prompt: `[E] Take Sera's Blue Marble`,
        };
      }
    }
    if (wg.greenMarblePos && !marbleState.hasGreen) {
      const gm = wg.greenMarblePos;
      const gd = Math.hypot(player.x - gm.x, player.z - gm.z);
      if (gd < 4.4 && Math.abs(player.y - (gm.y + 0.8)) < 4.5) {
        nextInteract = {
          kind: "green_marble",
          pos: gm,
          prompt: `[E] Take Sera's Green Marble`,
        };
      }
    }
    const canUseLighthouseSocket = () =>
      !part2State.unlocked &&
      (discoveredWaystones.has("act4_spires") || targetSubsystems[3] >= 0.5 || !storyMode) &&
      marbleState.hasBlue &&
      marbleState.hasGreen;
    if (canUseLighthouseSocket() && wg.lighthouseSocketPos) {
      const sock = wg.lighthouseSocketPos;
      const sd = Math.hypot(player.x - sock.x, player.z - sock.z);
      if (sd < 4.8 && Math.abs(player.y - (sock.y + 1.0)) < 5.0) {
        nextInteract = {
          kind: "lighthouse_socket",
          pos: sock,
          prompt: "Hold [E] Slot Sera's Marbles into the Prism Lens",
        };
      }
    }
    if (marbleState.hasBlue && marbleState.hasGreen && !marbleState.reunited && !nextInteract) {
      const rc = wg.reunionCairnPos;
      const bm = wg.blueMarblePos;
      const dCliff = rc ? Math.hypot(player.x - rc.x, player.z - rc.z) : 999;
      const dChalk = bm ? Math.hypot(player.x - bm.x, player.z - bm.z) : 999;
      if (dCliff < 4.5 && Math.abs(player.y - (rc.y + 0.8)) < 4.0) {
        nextInteract = {
          kind: "reunite_marbles",
          site: "cliff",
          pos: rc,
          prompt: `[E] Place Sera's Twin Marbles`,
        };
      } else if (dChalk < 3.8 && Math.abs(player.y - (bm.y + 1.0)) < 3.5) {
        nextInteract = {
          kind: "reunite_marbles",
          site: "chalk",
          pos: bm,
          prompt: `[E] Place Sera's Twin Marbles`,
        };
      }
    }

    // Check Terrace Hamlet closed cottage doors
    if (!nextInteract && wg.cottageDoors) {
      for (const door of wg.cottageDoors) {
        const dd = Math.hypot(player.x - door.x, player.z - door.z);
        const dy = Math.abs(player.y - (door.y + 1.4));
        if (dd < 3.2 && dy < 3.5) {
          const d3 = Math.hypot(dd, player.y - (door.y + 1.4));
          if (d3 < bestDist3) {
            bestDist3 = d3;
            nextInteract = {
              kind: "door",
              door,
              prompt: "[E] Check Door",
            };
          }
        }
      }
    }

    // Check nearby ground forageables (always available outside the main story)
    if (!nextInteract) {
      const pCx = Math.floor(player.x / CHUNK_SIZE);
      const pCz = Math.floor(player.z / CHUNK_SIZE);
      let bestFDist = 3.2;
      for (let dcz = -1; dcz <= 1; dcz++) {
        for (let dcx = -1; dcx <= 1; dcx++) {
          const ch = chunks.get(`${pCx + dcx},${pCz + dcz}`);
          if (!ch) continue;
          for (const [listKey, , itemId] of FORAGE_DRAW_DEFS) {
            const list = ch.lists[listKey];
            if (!list || !list.length) continue;
            const fItem = W.FORAGE_ITEMS[itemId];
            if (!fItem) continue;
            for (let j = 0; j < list.length; j += 8) {
              const fd = Math.hypot(player.x - list[j], player.z - list[j + 2]);
              if (fd < bestFDist && Math.abs(player.y - (list[j + 1] + 1.4)) < 3.2) {
                bestFDist = fd;
                nextInteract = {
                  kind: "forage",
                  ch,
                  listKey,
                  idx: j,
                  item: fItem,
                  x: list[j],
                  z: list[j + 2],
                  prompt: `[E] Gather ${fItem.name}`,
                };
              }
            }
          }
        }
      }
    }

    // Sailboat Boarding, Disembarking & Slipway Recall
    if (boat.sailing) {
      const landing = findBoatLandingSpot(boat.x, boat.z);
      nextInteract = landing
        ? {
            kind: "boat_disembark",
            landing,
            prompt: landing.isPier ? "[E] Step onto Pier" : "[E] Disembark Ashore",
          }
        : null;
    } else if (!player.flying) {
      const boatDist = Math.hypot(player.x - boat.x, player.z - boat.z);
      if (boatDist < 7.8 && Math.abs(player.y - (WATER_LEVEL + 1.6)) < 4.8) {
        if (!nextInteract || boatDist < bestDist3) {
          nextInteract = {
            kind: "boat_board",
            prompt: "[E] Board Sailboat",
          };
        }
      } else if (
        !nextInteract &&
        getPierSurfaceHeight(player.x, player.z) > -100 &&
        boatDist > 22.0
      ) {
        nextInteract = {
          kind: "boat_recall",
          prompt: "[E] Recall Sailboat to Slipway",
        };
      }
    }

    activeInteract = nextInteract;
    const promptEl = $("interact-prompt");
    const promptTextEl = $("interact-text");
    const progWrap = $("interact-progress-wrap");
    const progBar = $("interact-progress-bar");
    if (activeInteract) {
      const m = activeInteract.prompt.match(/^(\s*Hold\s+)?\[([A-Z0-9]+)\]\s*(.*)$/i);
      if (m) {
        promptTextEl.textContent = "";
        if (m[1]) promptTextEl.appendChild(document.createTextNode(m[1]));
        const kbd = document.createElement("span");
        kbd.className = "keycap";
        kbd.textContent = m[2];
        promptTextEl.appendChild(kbd);
        if (m[3]) promptTextEl.appendChild(document.createTextNode(m[3]));
      } else {
        promptTextEl.textContent = activeInteract.prompt;
      }
    }
    promptEl.classList.toggle("show", !!activeInteract);

    // Hold [E] / Interact ritual for Waystones (1.35s), Singing Stones (0.85s) & Channel Lanterns (0.75s)
    const isHoldRelay =
      activeInteract &&
      activeInteract.kind === "relay" &&
      (!storyMode || activeInteract.tasksDone);
    const isHoldLantern =
      activeInteract &&
      activeInteract.kind === "task" &&
      activeInteract.assigned &&
      activeInteract.node.taskKey === "lanterns" &&
      satchel.sea_glass > 0;
    const isHoldWaystone =
      activeInteract && activeInteract.kind === "waystone" && activeInteract.ready;
    const isHoldSocket =
      activeInteract && activeInteract.kind === "lighthouse_socket";
    const holdDur = isHoldSocket ? 1.45 : isHoldWaystone ? 1.35 : isHoldRelay ? 0.85 : isHoldLantern ? 0.75 : 0;
    if (
      holdDur > 0 &&
      (keys["KeyE"] || touchInteractHeld || gamepadInteractHeld)
    ) {
      ritualHoldTimer += dt;
      progWrap.classList.add("active");
      progBar.style.width = `${clamp((ritualHoldTimer / holdDur) * 100, 0, 100)}%`;
      if (ritualHoldTimer >= holdDur) {
        ritualHoldTimer = 0;
        progWrap.classList.remove("active");
        progBar.style.width = "0%";
        keys["KeyE"] = false;
        touchInteractHeld = false;
        attuneWaystone(true);
      }
    } else {
      ritualHoldTimer = 0;
      progWrap.classList.remove("active");
      progBar.style.width = "0%";
    }

    updateWorldPlay(dt);
  }

  function updateWorldPlay(dt) {
    // Update skipping & tossed river stones physics (+ check frozen wind-vane ice impact!)
    const wgWp = getWorldGraph();
    for (let i = skippingStones.length - 1; i >= 0; i--) {
      const s = skippingStones[i];
      if (s.settled) {
        s.settleTimer += dt;
        if (s.settleTimer >= 1.2) skippingStones.splice(i, 1);
        continue;
      }
      s.x += s.vx * dt;
      s.z += s.vz * dt;
      s.vy -= 12.5 * dt;
      s.y += s.vy * dt;
      // Check if tossed stone strikes a frozen Act 4 wind-vane mast
      if (!s.landed) {
        let hitVane = false;
        for (const tn of wgWp.nodes) {
          if (tn.role === "task" && tn.taskKey === "anemometers" && !completedTasks.has(tn.id)) {
            const vd = Math.hypot(s.x - tn.x, s.z - tn.z);
            if (vd < 2.1 && Math.abs(s.y - (tn.y + 2.4)) < 2.6) {
              completedTasks.add(tn.id);
              refreshTaskVisual(tn);
              updateObjectivePill();
              saveProgress();
              playHarpPluck(659.25, 1.8, 0.04, 0);
              showToast(`Stone cracked the rime ice off ${tn.title}!`, 3200);
              skippingStones.splice(i, 1);
              hitVane = true;
              break;
            }
          }
        }
        if (hitVane) continue;
      }
      const th = getTerrainHeight(s.x, s.z);
      if (s.y <= WATER_LEVEL + 0.05 && th < WATER_LEVEL - 0.05) {
        const nextVy = Math.abs(s.vy) * 0.42;
        if (
          !s.landed &&
          s.skips < 4 &&
          Math.hypot(s.vx, s.vz) > 3.6 &&
          nextVy >= 0.25
        ) {
          s.y = WATER_LEVEL + 0.06;
          s.vy = Math.min(nextVy, 3.2);
          s.vx *= 0.78;
          s.vz *= 0.78;
          s.skips++;
          bestStoneSkips = Math.max(bestStoneSkips, s.skips);
          playTone(340 + s.skips * 75, 0.14, 0.035, "sine");
          if (s.skips >= 2) showToast(`${s.skips}x Stone Skip!`);
        } else {
          playTone(180, 0.18, 0.03, "sine");
          skippingStones.splice(i, 1);
          saveProgress();
        }
      } else if (s.y <= th + 0.05) {
        s.y = th + 0.04;
        s.vy = 0;
        if (!s.landed) {
          s.landed = true;
          s.vx *= 0.25;
          s.vz *= 0.25;
          playTone(108 + Math.random() * 24, 0.07, 0.028, "triangle");
        } else {
          const damp = Math.pow(0.25, dt * 15);
          s.vx *= damp;
          s.vz *= damp;
          if (Math.hypot(s.vx, s.vz) < 0.25) {
            s.vx = 0;
            s.vz = 0;
            s.settled = true;
            s.settleTimer = 0;
          }
        }
      }
    }

    // Update drifting White Aster Wind-Petals
    for (let i = windPetals.length - 1; i >= 0; i--) {
      const p = windPetals[i];
      p.life -= dt;
      if (p.life <= 0) {
        windPetals.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.y += (p.vy + Math.sin(simTime * 5.0 + p.phase) * 0.45) * dt;
      p.yaw += dt * 3.2;
    }

    // Contextual [R] World Play / Active Satchel Tool prompt
    let nextWP = null;
    const lookX = player.x + Math.sin(player.yaw) * 14;
    const lookZ = player.z - Math.cos(player.yaw) * 14;
    const lookH = getTerrainHeight(lookX, lookZ);
    const nearFire = (() => {
      for (const ch of chunks.values()) {
        for (let j = 0; j < ch.lists.campfires.length; j += 8) {
          if (ch.lists.campfires[j + 7] <= 0.01) continue;
          const d = Math.hypot(player.x - ch.lists.campfires[j], player.z - ch.lists.campfires[j + 2]);
          if (d < 4.5) return { x: ch.lists.campfires[j], z: ch.lists.campfires[j + 2] };
        }
      }
      return null;
    })();
    const alchemyItem = ["malachite_shard", "sea_glass", "alpine_thyme"].find(
      (id) => satchel[id] > 0,
    );
    if (nearFire && alchemyItem) {
      const it = W.FORAGE_ITEMS[alchemyItem];
      nextWP = { kind: "alchemy", itemId: alchemyItem, fire: nearFire, prompt: `[R] Toss ${it.name} into Fire` };
    } else {
      // Fall back to first carried item if selected tool is depleted
      if ((satchel[activeTool] || 0) <= 0) {
        const avail = TOOL_ORDER.find((id) => (satchel[id] || 0) > 0);
        if (avail) activeTool = avail;
      }
      if ((satchel[activeTool] || 0) > 0) {
        if (activeTool === "white_aster") {
          nextWP = { kind: "petals", prompt: `[R] Scatter Wind-Petals (${satchel.white_aster})` };
        } else if (activeTool === "malachite_shard") {
          nextWP = { kind: "pulse", prompt: `[R] Resonance Pulse (${satchel.malachite_shard})` };
        } else if (activeTool === "sea_glass") {
          nextWP = { kind: "prism", prompt: `[R] Raise Sea-Glass Prism (${satchel.sea_glass})` };
        } else if (activeTool === "alpine_thyme") {
          nextWP = { kind: "thyme", prompt: `[R] Crush Thyme: Second-Wind (${satchel.alpine_thyme})` };
        } else if (activeTool === "river_stone") {
          if (satchel.river_stone >= 2 && player.onGround && !player.flying && player.pitch < -0.45 && lookH >= WATER_LEVEL - 0.15) {
            nextWP = { kind: "cairn", prompt: `[R] Stack Wayfinder Cairn (2 Stones)` };
          } else if (!player.flying) {
            const overWater = lookH < WATER_LEVEL - 0.15;
            nextWP = {
              kind: "skip",
              prompt: overWater
                ? `[R] Skip River Stone (${satchel.river_stone})`
                : `[R] Toss River Stone (${satchel.river_stone})`,
            };
          }
        }
      }
    }
    activeWorldPlay = nextWP;
    const wpEl = $("world-play-prompt");
    if (wpEl) {
      if (activeWorldPlay) wpEl.textContent = activeWorldPlay.prompt;
      wpEl.classList.toggle("show", !!activeWorldPlay);
    }
  }

  function triggerWorldPlay() {
    if (!activeWorldPlay) return;
    ensureAudioStarted();
    const kind = activeWorldPlay.kind;
    if (kind === "skip" && satchel.river_stone > 0) {
      satchel.river_stone--;
      const spd = 16.5;
      skippingStones.push({
        x: player.x + Math.sin(player.yaw) * 1.1,
        y: player.y - 0.35,
        z: player.z - Math.cos(player.yaw) * 1.1,
        vx: Math.sin(player.yaw) * spd,
        vy: -0.45,
        vz: -Math.cos(player.yaw) * spd,
        yaw: player.yaw,
        skips: 0,
        landed: false,
        settled: false,
        settleTimer: 0,
      });
      playTone(480, 0.08, 0.025, "triangle");
    } else if (kind === "alchemy") {
      const { itemId, fire } = activeWorldPlay;
      if (satchel[itemId] > 0) {
        satchel[itemId]--;
        const fKey = `${Math.round(fire.x)}_${Math.round(fire.z)}`;
        infusedFires.set(fKey, { itemId, timer: 45 });
        playHarpPluck(587.33, 1.4, 0.035, 0);
        showToast(`Embers shimmer with ${W.FORAGE_ITEMS[itemId].name}!`);
      }
    } else if (kind === "cairn" && satchel.river_stone >= 2) {
      satchel.river_stone -= 2;
      const cx = player.x + Math.sin(player.yaw) * 1.4;
      const cz = player.z - Math.cos(player.yaw) * 1.4;
      const cy = getTerrainHeight(cx, cz);
      playerCairns.push({ x: cx, y: cy, z: cz });
      const ch = chunks.get(`${Math.floor(cx / CHUNK_SIZE)},${Math.floor(cz / CHUNK_SIZE)}`);
      if (ch && ch.lists.cairns && ch.instBufs.cairns) {
        ch.lists.cairns.push(cx, cy, cz, 1.1, Math.random() * 6.28, 0, 0.55, 1.0);
        gl.bindBuffer(gl.ARRAY_BUFFER, ch.instBufs.cairns.buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(ch.lists.cairns), gl.STATIC_DRAW);
        ch.instBufs.cairns.count = ch.lists.cairns.length / 8;
      }
      playTone(329.63, 0.25, 0.03, "sine");
      showToast("Wayfinder Cairn stacked — marked on your compass & chart.");
      drawMinimap(true);
    } else if (kind === "petals" && satchel.white_aster > 0) {
      satchel.white_aster--;
      const guidance = getActiveStoryGuidance();
      let dirX = Math.sin(player.yaw),
        dirZ = -Math.cos(player.yaw);
      if (guidance && guidance.nodes && guidance.nodes.length) {
        let best = null,
          bestD = Infinity;
        for (const n of guidance.nodes) {
          const d = Math.hypot(n.x - player.x, n.z - player.z);
          if (d < bestD) {
            bestD = d;
            best = n;
          }
        }
        if (best && bestD > 1) {
          dirX = (best.x - player.x) / bestD;
          dirZ = (best.z - player.z) / bestD;
        }
      }
      for (let i = 0; i < 14; i++) {
        const spread = (Math.random() - 0.5) * 0.45;
        const cs = Math.cos(spread),
          sn = Math.sin(spread);
        const vx = (dirX * cs - dirZ * sn) * (6.5 + Math.random() * 4.0);
        const vz = (dirX * sn + dirZ * cs) * (6.5 + Math.random() * 4.0);
        windPetals.push({
          x: player.x + (Math.random() - 0.5) * 1.2,
          y: player.y - 0.25 + (Math.random() - 0.5) * 0.4,
          z: player.z + (Math.random() - 0.5) * 1.2,
          vx,
          vy: 0.7 + Math.random() * 0.65,
          vz,
          yaw: Math.random() * 6.28,
          phase: Math.random() * 6.28,
          life: 3.4 + Math.random() * 1.2,
        });
      }
      playHarpPluck(739.99, 1.8, 0.032, 0.2);
      showToast("White aster petals drift into the breeze toward the next spire.");
    } else if (kind === "pulse" && satchel.malachite_shard > 0) {
      satchel.malachite_shard--;
      buffs.malachitePulseTimer = 14.0;
      pulseWave.active = true;
      pulseWave.x = player.x;
      pulseWave.z = player.z;
      pulseWave.radius = 1.0;
      pulseWave.intensity = 1.0;
      pulseWaveColor = [0.22, 1.48, 0.92];
      playSingingStoneChord();
      showToast("Malachite Resonance reveals nearby stones and keepsakes.");
    } else if (kind === "prism" && satchel.sea_glass > 0) {
      satchel.sea_glass--;
      buffs.seaGlassTimer = 45.0;
      if (!lanternOn) toggleLantern();
      playHarpPluck(880.0, 2.2, 0.036, 0);
      showToast("Sea-Glass Prism raised — fog-piercing glow for 45s.");
    } else if (kind === "thyme" && satchel.alpine_thyme > 0) {
      satchel.alpine_thyme--;
      buffs.thymeTimer = 30.0;
      playAirFlute(587.33, 2.2, 0.026, 0);
      showToast("Alpine Second-Wind — +25% stride & steady mountain footing (30s).");
    }
    renderSatchelBar();
    saveProgress();
  }

  function triggerLighthouseReveal(silent = false) {
    const wg = getWorldGraph();
    part2State.unlocked = true;
    part2State.lensMode = 1;
    if (silent) {
      painterFlash = 0.0;
      revealAnimTimer = 0.0;
      trueSightMix = 1.0;
      painterGhostMix = 0.0;
      recordJournalNode("lighthouse_reveal", false, false);
    } else {
      painterFlash = 1.75;
      revealAnimTimer = 4.5;
      const sock = wg.lighthouseSocketPos || { x: ISLAND.seaStack.x, y: 20, z: ISLAND.seaStack.z };
      pulseWave.active = true;
      pulseWave.x = sock.x;
      pulseWave.z = sock.z;
      pulseWave.radius = 1.0;
      pulseWave.intensity = 1.0;
      pulseWaveColor = [0.42, 1.42, 1.85];
      playMarbleChime(true);
      playTone(146.83, 2.2, 0.07, "triangle");
      showDiagFlash("OPTICAL_FILTER: PAINTERLY_04 [SUSPENDED]", 1800);
      setTimeout(() => {
        showDiagFlash("NEW REACH TELEMETRY: ATMOS TOXIC // BIOSPHERE 0.0%", 2600);
      }, 1950);
      recordJournalNode("lighthouse_reveal", true, false);
      triggerLookBeat(0, getTerrainHeight(0, 0) + 12, 0, 2.8);
    }
    updateLensHUD();
    updateObjectivePill();
    updateControlsPill();
    if (!silent) saveProgress();
  }
  function toggleLensMode() {
    if (!part2State.unlocked) return;
    part2State.lensMode = part2State.lensMode === 1 ? 0 : 1;
    painterFlash = 0.42;
    playTone(part2State.lensMode === 1 ? 392.0 : 587.33, 0.32, 0.035, "sine");
    showDiagFlash(
      part2State.lensMode === 1
        ? "OPTICAL_FILTER: OFF // TRUE_SIGHT"
        : "OPTICAL_FILTER: PAINTERLY_04 // MEMORY_BLUEPRINT",
      900,
    );
    updateLensHUD();
    updateObjectivePill();
    saveProgress();
  }
  function jumpToPart2Playtest(autoReveal = false) {
    const wg = getWorldGraph();
    for (const w of getIslandWaystones()) {
      const lore = getWaystoneLore(w);
      const biome = getBiomeName(w.x, w.z, w.y);
      const node = wg.nodeById[w.nodeId || w.id];
      discoveredWaystones.set(w.id, {
        ...w,
        ...lore,
        biome,
        nodeId: node ? node.id : w.nodeId || w.id,
        province: node ? node.province : w.province,
      });
      refreshWaystoneVisual(w);
      if (node) recordJournalNode(node.id, false, false);
    }
    targetSubsystems.fill(1);
    subsystems.fill(1);
    targetProvincePower.fill(1);
    provincePower.fill(1);
    visualUnlockedStage = 3;
    boundaryMist = 0.0;
    marbleState.hasBlue = true;
    marbleState.hasGreen = true;
    refreshChalkWallMarble();
    player.flying = true;
    $("flight-btn").classList.add("active");
    if ($("t-fly")) $("t-fly").classList.add("active");
    if (storyMode && !userPickedAtmo) {
      act2AtmoApplied = true;
      setAtmoPreset("golden", false);
      currentAtmo = JSON.parse(JSON.stringify(ATMOS.golden));
    }
    const sock = wg.lighthouseSocketPos || {
      x: ISLAND.seaStack.x - 1.15,
      y: getTerrainHeight(ISLAND.seaStack.x, ISLAND.seaStack.z) + 19.88,
      z: ISLAND.seaStack.z + 0.85,
    };
    player.x = sock.x - 2.4;
    player.y = sock.y + 1.4;
    player.z = sock.z + 2.2;
    player.vx = player.vy = player.vz = 0;
    if (autoReveal) {
      const dx = -player.x, dz = -player.z;
      player.yaw = Math.atan2(dx, -dz);
      player.pitch = -0.14;
      triggerLighthouseReveal(true);
      showToast("Playtest: Part II (True Sight) — Press [O] to toggle Painter's Eye", 4200);
    } else {
      part2State.unlocked = false;
      part2State.lensMode = 0;
      trueSightMix = 0.0;
      painterGhostMix = 0.0;
      revealAnimTimer = 0.0;
      const dx = sock.x - player.x, dz = sock.z - player.z;
      player.yaw = Math.atan2(dx, -dz);
      player.pitch = clamp(Math.atan2((sock.y + 0.2) - player.y, Math.hypot(dx, dz)), -0.8, 0.5);
      showToast("Playtest: At Lighthouse Gallery — Hold [E] to slot Sera's Marbles", 4600);
    }
    syncSubsystemHUD();
    renderSatchelBar();
    updateJournalTelemetry();
    updateObjectivePill();
    updateControlsPill();
    updateChunks(99, Infinity);
    drawMinimap(true);
  }
  function attuneWaystone(fromHold = false) {
    if (!activeInteract) return;
    ensureAudioStarted();
    const { kind, node } = activeInteract;
    const wg = getWorldGraph();
    if (kind === "boat_board") {
      boat.sailing = true;
      boat.speed = 0;
      boat.turnVel = 0;
      player.flying = false;
      player.vx = player.vy = player.vz = 0;
      player.yaw = boat.rot + Math.PI;
      const bowX = -Math.sin(boat.rot);
      const bowZ = Math.cos(boat.rot);
      player.x = boat.x - bowX * 1.15;
      player.z = boat.z - bowZ * 1.15;
      player.y = WATER_LEVEL + 1.68;
      playTone(329.63, 0.22, 0.03, "sine");
      showToast(
        "Aboard the Day-Boat — [W/S] Trim Sail · [A/D] Steer · [Shift] Full Breeze · [E] Disembark near shore",
        5200,
      );
      updateObjectivePill();
      saveProgress();
      return;
    }
    if (kind === "boat_disembark") {
      const land = activeInteract.landing;
      boat.sailing = false;
      boat.speed = 0;
      boat.turnVel = 0;
      player.vx = player.vy = player.vz = 0;
      if (land) {
        player.x = land.x;
        player.z = land.z;
        player.y = land.y + 1.72;
        player.onGround = true;
      }
      playTone(261.63, 0.18, 0.025, "sine");
      showToast(land && land.isPier ? "Stepped onto the Halcyon Slipway." : "Stepped ashore.", 2600);
      updateObjectivePill();
      saveProgress();
      return;
    }
    if (kind === "boat_recall") {
      resetBoatToMooring();
      playTone(392.0, 0.22, 0.03, "sine");
      showToast("The day-boat drifts back beside the Halcyon Slipway pilings.", 3400);
      saveProgress();
      return;
    }
    if (kind === "door") {
      playDoorLatchRattle();
      showToast(COTTAGE_DOOR_NOTES[activeInteract.door.msgIdx], 4800);
      return;
    }
    if (kind === "blue_marble") {
      marbleState.hasBlue = true;
      refreshChalkWallMarble();
      renderSatchelBar();
      playMarbleChime(false);
      showToast("Picked up Sera's Blue Marble — it hums faintly toward the woods.", 4200);
      saveProgress();
      activeInteract = null;
      $("interact-prompt").classList.remove("show");
      return;
    }
    if (kind === "green_marble") {
      marbleState.hasGreen = true;
      renderSatchelBar();
      recordJournalNode("cache_lighthouse_roof", true);
      playMarbleChime(false);
      showToast("Found Sera's Green Marble beneath the copper eaves!", 4200);
      saveProgress();
      activeInteract = null;
      $("interact-prompt").classList.remove("show");
      return;
    }
    if (kind === "reunite_marbles") {
      marbleState.reunited = true;
      marbleState.reunionSite = activeInteract.site || "cliff";
      renderSatchelBar();
      recordJournalNode("marbles_reunited", true);
      const rc = activeInteract.pos || wg.reunionCairnPos;
      pulseWave.active = true;
      pulseWave.x = rc.x;
      pulseWave.z = rc.z;
      pulseWave.radius = 1.0;
      pulseWave.intensity = 1.0;
      pulseWaveColor = [0.48, 1.45, 1.95];
      playMarbleChime(true);
      saveProgress();
      activeInteract = null;
      $("interact-prompt").classList.remove("show");
      return;
    }
    if (kind === "lighthouse_socket") {
      if (!fromHold) {
        showToast("Hold [E] to slot Sera's marbles into the Prism Lens");
        return;
      }
      triggerLighthouseReveal(false);
      activeInteract = null;
      $("interact-prompt").classList.remove("show");
      return;
    }
    if (kind === "pine_echo") {
      marbleState.pineEchoSeen = true;
      const lh = wg.nodeById.mirror_lighthouse;
      if (lh) triggerLookBeat(lh.x, lh.y + 18, lh.z, 2.4);
      playMarbleChime(false);
      showToast("The blue marble catches a distant emerald glint out on the sea-stack.", 4600);
      saveProgress();
      activeInteract = null;
      $("interact-prompt").classList.remove("show");
      return;
    }
    if (kind === "forage") {
      const { ch, listKey, idx, item } = activeInteract;
      const pCx = ch.cx, pCz = ch.cz;
      const list = ch.lists[listKey];
      const slotIdx = Math.round(list[idx + 7]);
      collectedForage.add(`${pCx}_${pCz}_${slotIdx}`);
      satchel[item.id] = (satchel[item.id] || 0) + 1;
      activeTool = item.id;
      list.splice(idx, 8);
      if (ch.instBufs[listKey]) {
        gl.bindBuffer(gl.ARRAY_BUFFER, ch.instBufs[listKey].buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.STATIC_DRAW);
        ch.instBufs[listKey].count = list.length / 8;
      }
      renderSatchelBar();
      playTone(698.46, 0.18, 0.03, "sine");
      showToast(`Gathered ${item.name} (×${satchel[item.id]})`);
      saveProgress();
      activeInteract = null;
      $("interact-prompt").classList.remove("show");
      return;
    }
    if (kind === "task") {
      if (!activeInteract.assigned) {
        playTone(130.81, 0.2, 0.03, "sine");
        showToast(node.unassignedHint);
        return;
      }
      if (node.taskKey === "hearths") {
        if (satchel.white_aster <= 0) {
          playTone(130.81, 0.2, 0.03, "sine");
          showToast("Gather dried White Aster nearby to kindle this hearth.");
          return;
        }
        satchel.white_aster--;
        completedTasks.add(node.id);
        hearthStates.set(node.id, { lit: true, igniteT: 0, channelWaveT: 0 });
        playHearthIgniteSound();
      } else if (node.taskKey === "prisms") {
        const curStep = mirrorAlign.get(node.id) || 0;
        const maxSteps = node.alignSteps || 3;
        if (curStep === 0) {
          if (satchel.malachite_shard <= 0) {
            playTone(130.81, 0.2, 0.03, "sine");
            showToast("Gather a Malachite Shard nearby to polish this brass mirror.");
            return;
          }
          satchel.malachite_shard--;
        }
        const nextStep = curStep + 1;
        mirrorAlign.set(node.id, nextStep);
        const notes = [293.66, 369.99, 440.0];
        playHarpPluck(notes[Math.min(2, curStep)], 1.6, 0.038, 0);
        if (nextStep < maxSteps) {
          refreshTaskVisual(node);
          renderSatchelBar();
          saveProgress();
          showToast(
            curStep === 0
              ? `Polished brass mirror! Press [E] again to align toward the Singing Stone (${nextStep}/${maxSteps})`
              : `Turning brass gimbal (${nextStep}/${maxSteps})`,
            2800,
          );
          return;
        }
        completedTasks.add(node.id);
        playSingingStoneChord();
      } else if (node.taskKey === "lanterns") {
        if (satchel.sea_glass <= 0) {
          playTone(130.81, 0.2, 0.03, "sine");
          showToast("Gather Tidal Sea Glass along the shore to focus this lantern.");
          return;
        }
        if (!fromHold) {
          showToast("Hold [E] to focus the sea-glass lens and light the lantern.");
          return;
        }
        satchel.sea_glass--;
        completedTasks.add(node.id);
        playSingingStoneChord();
      } else if (node.taskKey === "anemometers") {
        if (satchel.alpine_thyme > 0) {
          satchel.alpine_thyme--;
          completedTasks.add(node.id);
          playSingingStoneChord();
        } else {
          const chips = (vaneChips.get(node.id) || 0) + 1;
          vaneChips.set(node.id, chips);
          playStoneThud();
          if (chips < 3) {
            saveProgress();
            showToast(`Chipped rime ice (${chips}/3) — or gather Alpine Thyme / toss a River Stone!`, 3000);
            return;
          }
          completedTasks.add(node.id);
          playSingingStoneChord();
        }
      } else {
        completedTasks.add(node.id);
      }
      refreshTaskVisual(node);
      renderSatchelBar();
      updateObjectivePill();
      saveProgress();
      const tasks = getProvinceTasks(wg, node.province);
      const doneCount = tasks.filter((t) => completedTasks.has(t.id)).length;
      showToast(
        doneCount >= tasks.length
          ? TASK_COMPLETE_TOASTS[node.province] || TASK_COMPLETE_TOASTS[0]
          : `${node.title} (${doneCount} of ${tasks.length})`,
        3600,
      );
      activeInteract = null;
      $("interact-prompt").classList.remove("show");
      return;
    }
    if (kind === "landmark" || kind === "cache") {
      recordJournalNode(node.id, true);
      playDiscoveryChime();
      return;
    }
    if (kind === "relay") {
      if (storyMode && !activeInteract.tasksDone) {
        playTone(130.81, 0.2, 0.035, "sine");
        showToast(STONE_LOCKED_HINTS[node.province] || STONE_LOCKED_HINTS[0]);
        return;
      }
      if (!fromHold) {
        showToast("Hold [E] to wake the Singing Stone");
        return;
      }
      attunedRelays.add(node.id);
      refreshRelayVisual(node);
      refreshConduitVisual(node.id);
      recordJournalNode(node.id, true);
      updateObjectivePill();
      saveProgress();
      playSingingStoneChord();
      activeInteract = null;
      $("interact-prompt").classList.remove("show");
      return;
    }
    const reqRelays = getProvinceRelays(wg, node.province);
    const unattuned = reqRelays.filter((r) => !attunedRelays.has(r.id));
    if (storyMode && unattuned.length > 0) {
      if (node.province === 0) {
        playStoneThud();
        const hearths = getProvinceTasks(wg, 0);
        const litCount = hearths.filter((h) => completedTasks.has(h.id)).length;
        if (litCount < hearths.length) {
          showToast(
            litCount === 0
              ? "The tall stone is ice-cold. Three stone channels run from its base toward the village hearths—warmth from the fires might thaw them."
              : "Warmth is reaching the stone, but the remaining channels still run cold.",
            5800,
          );
          unlitChannelPulse = { timer: 2.0, dur: 2.0, mode: "hearths" };
        } else {
          showToast(WAYSTONE_LOCKED_TOASTS[0], 5200);
          unlitChannelPulse = { timer: 2.0, dur: 2.0, mode: "relays" };
        }
        return;
      }
      playTone(130.81, 0.22, 0.04, "sine");
      showToast(
        WAYSTONE_LOCKED_TOASTS[node.province] || WAYSTONE_LOCKED_TOASTS[0],
        4500,
      );
      return;
    }
    if (!fromHold) {
      showToast(
        node.province === 0 && !discoveredWaystones.has("act1_terraces")
          ? "Hold [E] to wake the spire"
          : "Hold [E] to wake the Waystone",
      );
      return;
    }
    const islandWs = getIslandWaystoneForNode(node);
    const wsTarget = islandWs || node;
    const lore = getWaystoneLore(wsTarget);
    const biome = getBiomeName(node.x, node.z, node.y);
    discoveredWaystones.set(wsTarget.id, {
      ...wsTarget,
      ...lore,
      biome,
      nodeId: node.id,
      province: node.province,
    });
    refreshWaystoneVisual(wsTarget);
    recordJournalNode(node.id, true);
    updateObjectivePill();
    if (node.journal && node.journal.diagnostic) {
      showDiagFlash(node.journal.diagnostic, 1600);
    }
    if (node.journal && node.journal.anomaly) {
      const anomalyMsg = node.journal.anomaly;
      setTimeout(() => showDiagFlash(anomalyMsg, 400), 1850);
    }
    const prov = clamp(node.province ?? 0, 0, 3);
    targetSubsystems[prov] = 1.0;
    targetProvincePower[prov] = 1.0;
    pulseWave.active = true;
    pulseWave.x = node.x;
    pulseWave.z = node.z;
    pulseWave.radius = 1.0;
    pulseWave.intensity = 1.0;
    pulseWaveColor = [1.55, 1.15, 0.42];
    if (prov === 1) painterFlash = 1.0;
    const nextLookTargets = [
      wg.nodeById.maren_workshop || ISLAND.regions.glade,
      wg.nodeById.dock_2 || ISLAND.regions.bay,
      wg.nodeById.weather_3 || ISLAND.regions.spires,
      wg.nodeById.cache_lighthouse_roof,
    ];
    const lookTgt = nextLookTargets[prov];
    if (lookTgt) {
      triggerLookBeat(
        lookTgt.x,
        getTerrainHeight(lookTgt.x, lookTgt.z) + (prov === 3 ? 18 : 10),
        lookTgt.z,
        2.3,
      );
    }
    if (
      prov === 0 &&
      storyMode &&
      !userPickedAtmo &&
      targetAtmo.fogDensity === ATMOS.quietMorning.fogDensity
    ) {
      targetAtmo = {
        ...ATMOS.quietMorning,
        sunCol: [2.42, 2.34, 2.22],
        fogDensity: 0.0033,
      };
    }
    playWindChimeChord();
    saveProgress();
    activeInteract = null;
    $("interact-prompt").classList.remove("show");
  }

  // ─── Minimap (40x40 Throttled) & Compass ────────────────────────────────
  const mmCanvas = $("minimap"),
    mmCtx = mmCanvas.getContext("2d");
  const mmBuf = document.createElement("canvas");
  mmBuf.width = mmBuf.height = 124;
  const mmBufCtx = mmBuf.getContext("2d");
  const MM_N = 40;
  const mmTmp = document.createElement("canvas");
  mmTmp.width = mmTmp.height = MM_N;
  const mmTmpCtx = mmTmp.getContext("2d"),
    mmImg = mmTmpCtx.createImageData(MM_N, MM_N);
  let lastMmX = 1e9,
    lastMmZ = 1e9,
    lastMmRange = 0,
    lastMmTime = 0;

  function drawMinimap(force = false, now = performance.now()) {
    if (!isTelemetryOnline()) return;
    const range = player.flying ? 260 : 160;
    if (
      force ||
      range !== lastMmRange ||
      (now - lastMmTime >= 250 &&
        Math.hypot(player.x - lastMmX, player.z - lastMmZ) > 6.0)
    ) {
      lastMmX = player.x;
      lastMmZ = player.z;
      lastMmRange = range;
      lastMmTime = now;
      const d = mmImg.data;
      const inv = 1 / (MM_N - 1);
      for (let py = 0; py < MM_N; py++)
        for (let px = 0; px < MM_N; px++) {
          const wx = player.x + (px * inv * 2 - 1) * range;
          const wz = player.z + (py * inv * 2 - 1) * range;
          const c = getClimate(wx, wz);
          const h = getTerrainHeight(wx, wz, c);
          let r, g, b;
          if (h < WATER_LEVEL) {
            if (c.poolMask > 0.2) {
              r = 45;
              g = 212;
              b = 191;
            } else if (c.wBay > 0.35 && h > -0.75) {
              r = 125;
              g = 211;
              b = 252;
            } else {
              r = 22;
              g = 78;
              b = 112;
            }
          } else if (h > 68.0) {
            r = 232;
            g = 238;
            b = 246;
          } else if (c.wBay > 0.45 && h > 1.2) {
            r = 71;
            g = 85;
            b = 105;
          } else if (c.wSpires > 0.45) {
            const k = smoothstep(26.0, 52.0, h);
            r = Math.round(lerp(132, 214, k));
            g = Math.round(lerp(156, 222, k));
            b = Math.round(lerp(116, 232, k));
          } else if (c.wGlade > 0.4) {
            r = 77;
            g = 154;
            b = 100;
          } else if (h < 1.1) {
            r = 216;
            g = 204;
            b = 166;
          } else {
            r = 200;
            g = 169;
            b = 86;
          }
          const idx = (py * MM_N + px) * 4;
          d[idx] = r;
          d[idx + 1] = g;
          d[idx + 2] = b;
          d[idx + 3] = 255;
        }
      mmTmpCtx.putImageData(mmImg, 0, 0);
      mmBufCtx.drawImage(mmTmp, 0, 0, 124, 124);
    }
    mmCtx.drawImage(mmBuf, 0, 0);
    const plot = (wx, wz, col, rad, shape = "circle") => {
      const mx = 62 + ((wx - player.x) / range) * 62,
        my = 62 + ((wz - player.z) / range) * 62;
      if (mx < 4 || mx > 120 || my < 4 || my > 120) return;
      mmCtx.fillStyle = col;
      mmCtx.beginPath();
      if (shape === "diamond") {
        mmCtx.moveTo(mx, my - rad);
        mmCtx.lineTo(mx + rad, my);
        mmCtx.lineTo(mx, my + rad);
        mmCtx.lineTo(mx - rad, my);
        mmCtx.closePath();
      } else {
        mmCtx.arc(mx, my, rad, 0, Math.PI * 2);
      }
      mmCtx.fill();
    };
    const nv = getNearestVillage(player.x, player.z);
    if (nv) plot(nv.x, nv.z, "#f5b851", 4);
    for (const w of getIslandWaystones()) {
      const disc = discoveredWaystones.has(w.id);
      plot(w.x, w.z, disc ? "#fde68a" : "#5eead4", disc ? 2.6 : 3.5);
    }
    const nl = getNearestLighthouse(player.x, player.z);
    if (nl) plot(nl.x, nl.z, "#ff7b72", 4.2);
    for (const c of playerCairns) {
      plot(c.x, c.z, "#e2e8f0", 2.8, "diamond");
    }
    if (!part2State.unlocked && (discoveredWaystones.has("act4_spires") || targetSubsystems[3] >= 0.5 || !storyMode) && marbleState.hasBlue && marbleState.hasGreen) {
      const wgMm = getWorldGraph();
      if (wgMm.lighthouseSocketPos) {
        plot(wgMm.lighthouseSocketPos.x, wgMm.lighthouseSocketPos.z, "#5eead4", 4.6, "diamond");
      }
    } else if (marbleState.hasBlue && !marbleState.reunited) {
      const wgMm = getWorldGraph();
      const mTgt = !marbleState.hasGreen ? wgMm.greenMarblePos : wgMm.reunionCairnPos;
      if (mTgt) plot(mTgt.x, mTgt.z, marbleState.hasGreen ? "#60a5fa" : "#34d399", 3.6);
    }
    const guidance = getActiveStoryGuidance();
    if (guidance && (guidance.kind === "task" || guidance.kind === "relay" || guidance.kind === "assign")) {
      for (const n of guidance.nodes) {
        const col =
          n.taskKey === "anemometers"
            ? "#7dd3fc"
            : guidance.kind === "relay"
              ? "#fcd34d"
              : "#fbbf24";
        plot(n.x, n.z, col, 4.4, "diamond");
      }
    }
    mmCtx.save();
    mmCtx.translate(62, 62);
    mmCtx.rotate(player.yaw);
    mmCtx.fillStyle = "#fff";
    mmCtx.beginPath();
    mmCtx.moveTo(0, -7);
    mmCtx.lineTo(4.5, 5);
    mmCtx.lineTo(0, 2.5);
    mmCtx.lineTo(-4.5, 5);
    mmCtx.closePath();
    mmCtx.fill();
    mmCtx.restore();
  }

  const compCtx = $("compass-canvas").getContext("2d");
  function drawCompass() {
    if (!isTelemetryOnline()) return;
    compCtx.clearRect(0, 0, 300, 34);
    const drawMark = (ang, label, color, isIcon = false, isDiamond = false) => {
      let diff = ang - player.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      if (Math.abs(diff) > 1.35) return;
      const x = 150 + (diff / 1.35) * 145;
      compCtx.fillStyle = color;
      if (isDiamond) {
        compCtx.beginPath();
        compCtx.moveTo(x, 11.5);
        compCtx.lineTo(x + 5.2, 17);
        compCtx.lineTo(x, 22.5);
        compCtx.lineTo(x - 5.2, 17);
        compCtx.closePath();
        compCtx.fill();
      } else if (isIcon) {
        compCtx.beginPath();
        compCtx.arc(x, 17, 4.2, 0, Math.PI * 2);
        compCtx.fill();
      } else {
        compCtx.font = "600 10px Inter, sans-serif";
        compCtx.textAlign = "center";
        compCtx.fillText(label, x, 21);
      }
    };
    drawMark(0, "N", "#f2b866");
    drawMark(Math.PI * 0.5, "E", "#9aa7b8");
    drawMark(Math.PI, "S", "#9aa7b8");
    drawMark(-Math.PI * 0.5, "W", "#9aa7b8");
    const nv = getNearestVillage(player.x, player.z);
    if (nv)
      drawMark(
        Math.atan2(nv.x - player.x, -(nv.z - player.z)),
        "",
        "#f5b851",
        true,
      );
    const nw = getNearestWaystone(player.x, player.z, true);
    if (nw)
      drawMark(
        Math.atan2(nw.x - player.x, -(nw.z - player.z)),
        "",
        "#5eead4",
        true,
      );
    const nl = getNearestLighthouse(player.x, player.z);
    if (nl)
      drawMark(
        Math.atan2(nl.x - player.x, -(nl.z - player.z)),
        "",
        "#ff7b72",
        true,
      );
    for (const c of playerCairns) {
      drawMark(
        Math.atan2(c.x - player.x, -(c.z - player.z)),
        "",
        "#e2e8f0",
        true,
        true,
      );
    }
    if (!part2State.unlocked && (discoveredWaystones.has("act4_spires") || targetSubsystems[3] >= 0.5 || !storyMode) && marbleState.hasBlue && marbleState.hasGreen) {
      const wgC = getWorldGraph();
      if (wgC.lighthouseSocketPos) {
        drawMark(
          Math.atan2(wgC.lighthouseSocketPos.x - player.x, -(wgC.lighthouseSocketPos.z - player.z)),
          "",
          "#5eead4",
          true,
          true,
        );
      }
    } else if (marbleState.hasBlue && !marbleState.reunited) {
      const wgC = getWorldGraph();
      const mTgt = !marbleState.hasGreen ? wgC.greenMarblePos : wgC.reunionCairnPos;
      if (mTgt) {
        drawMark(
          Math.atan2(mTgt.x - player.x, -(mTgt.z - player.z)),
          "",
          marbleState.hasGreen ? "#60a5fa" : "#34d399",
          true,
        );
      }
    }
    const guidance = getActiveStoryGuidance();
    if (guidance && (guidance.kind === "task" || guidance.kind === "relay" || guidance.kind === "assign")) {
      for (const n of guidance.nodes) {
        const col =
          n.taskKey === "anemometers"
            ? "#7dd3fc"
            : guidance.kind === "relay"
              ? "#fcd34d"
              : "#fbbf24";
        drawMark(
          Math.atan2(n.x - player.x, -(n.z - player.z)),
          "",
          col,
          true,
          true,
        );
      }
    }
  }

  // ─── Atmosphere, Weather, Lightning & Adaptive Quality ──────────────────
  function lerpAtmoStop(a, b, t) {
    const out = {
      sunElev: lerp(a.sunElev, b.sunElev, t),
      sunAz: lerp(a.sunAz, b.sunAz, t),
      sunCol: [0, 0, 0],
      zenith: [0, 0, 0],
      horizon: [0, 0, 0],
      fog: [0, 0, 0],
      fogDensity: lerp(a.fogDensity, b.fogDensity, t),
      exp: lerp(a.exp, b.exp, t),
    };
    for (let i = 0; i < 3; i++) {
      out.sunCol[i] = lerp(a.sunCol[i], b.sunCol[i], t);
      out.zenith[i] = lerp(a.zenith[i], b.zenith[i], t);
      out.horizon[i] = lerp(a.horizon[i], b.horizon[i], t);
      out.fog[i] = lerp(a.fog[i], b.fog[i], t);
    }
    return out;
  }

  function blendAtmosphere(dt) {
    if (dayCycleOn && dt > 0) {
      dayCycleAngle += dt * 0.035;
      const elev = Math.sin(dayCycleAngle);
      let p;
      if (elev <= -0.02) {
        p = ATMOS.night;
      } else if (elev < 0.08) {
        p = lerpAtmoStop(ATMOS.night, ATMOS.blue, smoothstep(-0.02, 0.08, elev));
      } else if (elev < 0.26) {
        p = lerpAtmoStop(ATMOS.blue, ATMOS.golden, smoothstep(0.08, 0.26, elev));
      } else if (elev < 0.52) {
        p = lerpAtmoStop(ATMOS.golden, ATMOS.morning, smoothstep(0.26, 0.52, elev));
      } else {
        p = lerpAtmoStop(ATMOS.morning, ATMOS.noon, smoothstep(0.52, 0.92, elev));
      }
      targetAtmo = {
        ...p,
        sunElev: clamp(elev, -0.10, 1.10),
        sunAz: 0.7 + dayCycleAngle * 0.35,
      };
    }
    const targetCloudBoost = !dayCycleOn && currentAtmoKey === "overcast" ? 1.0 : 0.0;
    atmoCloudBoost = lerp(atmoCloudBoost, targetCloudBoost, clamp(dt * 1.6, 0, 1));
    const k = clamp(dt * 2.2, 0, 1);
    const mixV = (a, b) => {
      for (let i = 0; i < 3; i++) a[i] = lerp(a[i], b[i], k);
    };
    currentAtmo.sunElev = lerp(
      currentAtmo.sunElev,
      manualSunElev !== null ? manualSunElev : targetAtmo.sunElev,
      k,
    );
    currentAtmo.sunAz = lerp(currentAtmo.sunAz, targetAtmo.sunAz, k);
    currentAtmo.fogDensity = lerp(
      currentAtmo.fogDensity,
      targetAtmo.fogDensity,
      k,
    );
    currentAtmo.exp = lerp(currentAtmo.exp, targetAtmo.exp, k);
    mixV(currentAtmo.sunCol, targetAtmo.sunCol);
    mixV(currentAtmo.zenith, targetAtmo.zenith);
    mixV(currentAtmo.horizon, targetAtmo.horizon);
    mixV(currentAtmo.fog, targetAtmo.fog);

    const c = getClimate(player.x, player.z),
      h = getTerrainHeight(player.x, player.z);
    let tRain = 0,
      tSnow = 0,
      tStorm = 0;
    if (weatherMode === "rain") tRain = 0.85;
    else if (weatherMode === "storm") {
      tRain = 1.0;
      tStorm = 1.0;
    } else if (weatherMode === "snow") tSnow = 0.9;
    else if (weatherMode === "auto") {
      tSnow = h > 78.0 ? smoothstep(78.0, 96.0, h) * 0.45 : 0;
    }
    weatherState.rain = lerp(weatherState.rain, tRain, clamp(dt * 0.9, 0, 1));
    weatherState.snow = lerp(weatherState.snow, tSnow, clamp(dt * 0.9, 0, 1));
    weatherState.storm = lerp(
      weatherState.storm,
      tStorm,
      clamp(dt * 0.9, 0, 1),
    );
    weatherState.wetness = lerp(
      weatherState.wetness,
      weatherState.rain > 0.08 ? 0.92 : 0.0,
      clamp(dt * 0.25, 0, 1),
    );

    if (weatherState.storm > 0.2 && dt > 0) {
      weatherState.nextBolt -= dt;
      if (weatherState.nextBolt <= 0) {
        weatherState.lightning = 1.0;
        weatherState.nextBolt = 5.5 + Math.random() * 8.5;
        setTimeout(playThunderRumble, 350 + Math.random() * 900);
      }
    }
    weatherState.lightning = Math.max(0, weatherState.lightning - dt * 3.8);
  }

  let fpsFrames = 0,
    fpsAccum = 0,
    smoothFps = 60,
    uiTimer = 0;
  function updateAdaptiveQuality(dt) {
    fpsFrames++;
    fpsAccum += dt;
    if (fpsAccum >= 0.5) {
      const fps = fpsFrames / fpsAccum;
      smoothFps = lerp(smoothFps, fps, 0.35);
      $("fps-val").textContent = Math.round(smoothFps);
      const maxAllowedDpr = Math.min(window.devicePixelRatio || 1, qCfg.maxDpr);
      if (smoothFps < 30) ssaoEnabled = false;
      else if (smoothFps > 44) ssaoEnabled = true;

      if (smoothFps < 43 && (adaptiveDpr > 0.65 || fbos.shadowSize > 1024)) {
        adaptiveDpr = Math.max(0.65, adaptiveDpr - 0.12);
        if (smoothFps < 38 && fbos.shadowSize > 1024) rebuildShadowFBO(1024);
        resizeCanvas();
      } else if (
        smoothFps > 56 &&
        (adaptiveDpr < maxAllowedDpr || fbos.shadowSize < qCfg.shadowSize)
      ) {
        adaptiveDpr = Math.min(maxAllowedDpr, adaptiveDpr + 0.08);
        if (fbos.shadowSize < qCfg.shadowSize)
          rebuildShadowFBO(qCfg.shadowSize);
        resizeCanvas();
      }
      fpsFrames = 0;
      fpsAccum = 0;
    }
    uiTimer += dt;
    if (uiTimer > 0.3) {
      uiTimer = 0;
      updateRegionHUD();
      if (buffs.seaGlassTimer > 0 || buffs.thymeTimer > 0) renderSatchelBar();
      $("biome-val").textContent = getBiomeName(
        player.x,
        player.z,
        getTerrainHeight(player.x, player.z),
      );
      $("alt-val").textContent = `${Math.round(player.y)}m`;
    }
  }

  const discoveredRegions = new Set();
  let lastRegionId = null;
  function updateRegionHUD() {
    const reg = getRegionInfo(player.x, player.z);
    if (reg.id !== lastRegionId) {
      const firstInit = lastRegionId === null;
      lastRegionId = reg.id;
      if (!discoveredRegions.has(reg.id)) {
        discoveredRegions.add(reg.id);
        if (!firstInit) showToast(`Discovered ${reg.name}`);
      } else if (!firstInit) {
        showToast(`Entering ${reg.name}`);
      }
    }
  }
  const emptyVAO = gl.createVertexArray();
  const pointLightBuf = new Float32Array(32),
    chimneyBuf = new Float32Array(64),
    fireBuf = new Float32Array(32),
    beaconBuf = new Float32Array(32),
    beaconMetaBuf = new Float32Array(32),
    lhBuf = new Float32Array(16);

  function gatherDynamicSources(visChunks, camPos, t, glowInt) {
    const lights = [],
      chimneys = [],
      fires = [],
      beacons = [],
      lighthouses = [];
    nearestFireDist = 999;
    if (lanternOn || buffs.seaGlassTimer > 0) {
      const fx = Math.sin(player.yaw) * 0.9 + Math.cos(player.yaw) * 0.35;
      const fz = -Math.cos(player.yaw) * 0.9 + Math.sin(player.yaw) * 0.35;
      const prismBoost = buffs.seaGlassTimer > 0 ? 3.4 : 0.0;
      lights.push([
        0,
        camPos[0] + fx,
        camPos[1] - 0.25,
        camPos[2] + fz,
        3.2 + prismBoost + Math.sin(t * 11.3) * 0.22,
      ]);
    }
    for (const ch of visChunks) {
      for (let j = 0; j < ch.lists.campfires.length; j += 8) {
        const ignite = clamp(ch.lists.campfires[j + 7], 0, 1);
        if (ignite <= 0.01) continue;
        const x = ch.lists.campfires[j],
          y = ch.lists.campfires[j + 1] + 0.65,
          z = ch.lists.campfires[j + 2];
        const d2 = (x - camPos[0]) ** 2 + (z - camPos[2]) ** 2;
        const d = Math.sqrt(d2);
        if (d < nearestFireDist) nearestFireDist = d;
        if (d2 < 10000) {
          const flicker =
            0.85 +
            0.15 * Math.sin(t * 9.3 + x * 0.7) * Math.cos(t * 5.7 + z * 0.7);
          lights.push([d2 * 0.5, x, y, z, 4.6 * ignite * flicker]);
          fires.push([d2, x, ch.lists.campfires[j + 1], z, ignite]);
        }
      }
      for (let j = 0; j < ch.lists.relays.length; j += 8) {
        if (ch.lists.relays[j + 7] < 0.5) {
          const rx = ch.lists.relays[j],
            ry = ch.lists.relays[j + 1],
            rz = ch.lists.relays[j + 2];
          const rd2 = (rx - camPos[0]) ** 2 + (rz - camPos[2]) ** 2;
          if (rd2 < 25600) beacons.push([rd2, rx, ry, rz, 1.48, 13.0, 1.0, 0.62]);
        }
      }
      if (ch.lists.windVanes) {
        for (let j = 0; j < ch.lists.windVanes.length; j += 8) {
          if (ch.lists.windVanes[j + 7] < 0.5) {
            const vx = ch.lists.windVanes[j],
              vy = ch.lists.windVanes[j + 1],
              vz = ch.lists.windVanes[j + 2];
            const vd2 = (vx - camPos[0]) ** 2 + (vz - camPos[2]) ** 2;
            if (vd2 < 7225) lights.push([vd2 * 0.65, vx, vy + 3.4, vz, -1.35]);
            if (vd2 < 28900) beacons.push([vd2, vx, vy, vz, 3.7, 12.0, 2.0, 0.55]);
          }
        }
      }
      if (ch.lists.sunMirrors) {
        for (let j = 0; j < ch.lists.sunMirrors.length; j += 8) {
          const mx = ch.lists.sunMirrors[j],
            my = ch.lists.sunMirrors[j + 1],
            mz = ch.lists.sunMirrors[j + 2];
          const md2 = (mx - camPos[0]) ** 2 + (mz - camPos[2]) ** 2;
          if (ch.lists.sunMirrors[j + 7] < 0.95) {
            if (md2 < 22500) beacons.push([md2, mx, my, mz, 2.0, 9.5, 1.0, 0.45]);
          } else if (md2 < 32400) {
            beacons.push([md2, mx, my, mz, 2.1, 22.0, 1.0, 0.72]);
          }
        }
      }
      for (let j = 0; j < ch.lists.waystones.length; j += 8) {
        const x = ch.lists.waystones[j],
          y = ch.lists.waystones[j + 1] + 3.6,
          z = ch.lists.waystones[j + 2];
        const d2 = (x - camPos[0]) ** 2 + (z - camPos[2]) ** 2;
        if (d2 < 10000)
          lights.push([
            d2 * 0.6,
            x,
            y,
            z,
            ch.lists.waystones[j + 7] > 0.5 ? 2.4 : -1.65,
          ]);
        if (
          ch.lists.waystones[j + 7] < 0.5 &&
          d2 < 48400 &&
          isTelemetryOnline()
        )
          beacons.push([d2, x, ch.lists.waystones[j + 1], z, 5.2, 46.0, 0.0, 1.0]);
      }
      for (let j = 0; j < ch.lists.relays.length; j += 8) {
        const x = ch.lists.relays[j],
          y = ch.lists.relays[j + 1] + 1.8,
          z = ch.lists.relays[j + 2];
        const d2 = (x - camPos[0]) ** 2 + (z - camPos[2]) ** 2;
        if (d2 < 6400)
          lights.push([
            d2 * 0.7,
            x,
            y,
            z,
            ch.lists.relays[j + 7] > 0.5 ? 1.8 : -1.2,
          ]);
      }
      for (let j = 0; j < ch.lists.lighthouses.length; j += 8) {
        const x = ch.lists.lighthouses[j],
          y = ch.lists.lighthouses[j + 1] + 17.8,
          z = ch.lists.lighthouses[j + 2];
        const d2 = (x - camPos[0]) ** 2 + (z - camPos[2]) ** 2;
        if (d2 < 65000) {
          lighthouses.push([d2, x, y, z, ch.lists.lighthouses[j + 4]]);
          lights.push([d2 * 0.7, x, y, z, 6.2 * glowInt]);
        }
      }
      for (let j = 0; j < ch.lists.lamps.length; j += 8) {
        const isHamletLamp = ch.lists.lamps[j + 7] < -0.5;
        if (isHamletLamp && glowInt <= 1.35 && (!storyMode ? false : subsystems[2] < 0.5)) continue;
        const x = ch.lists.lamps[j],
          y = ch.lists.lamps[j + 1] + 3.25,
          z = ch.lists.lamps[j + 2];
        const d2 = (x - camPos[0]) ** 2 + (z - camPos[2]) ** 2;
        if (d2 < 9000) lights.push([d2, x, y, z, (isHamletLamp ? 1.85 : 2.8) * glowInt]);
      }
      for (let j = 0; j < ch.lists.cottages.length; j += 8) {
        const s = ch.lists.cottages[j + 3],
          rot = ch.lists.cottages[j + 4],
          cR = Math.cos(rot),
          sR = Math.sin(rot);
        const x = ch.lists.cottages[j] + s * (1.35 * cR - 0.65 * sR);
        const y = ch.lists.cottages[j + 1] + 5.38 * s;
        const z = ch.lists.cottages[j + 2] + s * (1.35 * sR + 0.65 * cR);
        const d2 = (x - camPos[0]) ** 2 + (z - camPos[2]) ** 2;
        if (d2 < 14400 && (!storyMode || subsystems[3] >= 0.5)) {
          chimneys.push([d2, x, y, z, s]);
        }
        if (glowInt > 0.65 && d2 < 2500) {
          const wy = ch.lists.cottages[j + 1] + 1.55 * s;
          const winInt = (glowInt - 0.55) * 1.55;
          for (const side of [2.35, -2.35]) {
            const wx = ch.lists.cottages[j] - s * side * sR;
            const wz = ch.lists.cottages[j + 2] + s * side * cR;
            const wd2 = (wx - camPos[0]) ** 2 + (wz - camPos[2]) ** 2;
            lights.push([wd2 * 1.15, wx, wy, wz, winInt]);
          }
        }
      }
      if (buffs.malachitePulseTimer > 0) {
        for (const [listKey] of FORAGE_DRAW_DEFS) {
          const flist = ch.lists[listKey];
          if (!flist) continue;
          for (let j = 0; j < flist.length; j += 8) {
            const fx = flist[j],
              fy = flist[j + 1],
              fz = flist[j + 2];
            const fd2 = (fx - camPos[0]) ** 2 + (fz - camPos[2]) ** 2;
            if (fd2 < 7225) beacons.push([fd2, fx, fy, fz, 0.15, 3.6, 3.0, 0.42]);
          }
        }
      }
    }
    // Sera's Blue/Green Marble Glint beacons
    const wgB = getWorldGraph();
    if (!marbleState.hasBlue && wgB.blueMarblePos) {
      const bm = wgB.blueMarblePos;
      const bd2 = (bm.x - camPos[0]) ** 2 + (bm.z - camPos[2]) ** 2;
      if (bd2 < 19600) beacons.push([bd2, bm.x, bm.y, bm.z, 0.05, 4.8, 3.0, 0.46]);
    } else if (marbleState.hasBlue && !marbleState.hasGreen && wgB.greenMarblePos) {
      const gm = wgB.greenMarblePos;
      const gd2 = (gm.x - camPos[0]) ** 2 + (gm.z - camPos[2]) ** 2;
      if (gd2 < 32400) beacons.push([gd2, gm.x, gm.y, gm.z, 0.05, 7.5, 3.0, 0.55]);
    } else if (!part2State.unlocked && (discoveredWaystones.has("act4_spires") || targetSubsystems[3] >= 0.5 || !storyMode) && marbleState.hasBlue && marbleState.hasGreen && wgB.lighthouseSocketPos) {
      const sock = wgB.lighthouseSocketPos;
      const sd2 = (sock.x - camPos[0]) ** 2 + (sock.z - camPos[2]) ** 2;
      if (sd2 < 90000) beacons.push([sd2, sock.x, sock.y, sock.z, 0.12, 11.0, 3.0, 0.72]);
    } else if (marbleState.hasBlue && marbleState.hasGreen && !marbleState.reunited && wgB.reunionCairnPos) {
      const rc = wgB.reunionCairnPos;
      const rd2 = (rc.x - camPos[0]) ** 2 + (rc.z - camPos[2]) ** 2;
      if (rd2 < 32400) beacons.push([rd2, rc.x, rc.y, rc.z, 0.05, 8.0, 3.0, 0.62]);
    }
    lights.sort((a, b) => a[0] - b[0]);
    chimneys.sort((a, b) => a[0] - b[0]);
    fires.sort((a, b) => a[0] - b[0]);
    beacons.sort((a, b) => a[0] - b[0]);
    lighthouses.sort((a, b) => a[0] - b[0]);
    const lC = Math.min(8, lights.length),
      cC = Math.min(16, chimneys.length),
      fC = Math.min(8, fires.length),
      bC = Math.min(8, beacons.length),
      lhC = Math.min(4, lighthouses.length);
    for (let i = 0; i < lC; i++) {
      pointLightBuf[i * 4] = lights[i][1];
      pointLightBuf[i * 4 + 1] = lights[i][2];
      pointLightBuf[i * 4 + 2] = lights[i][3];
      pointLightBuf[i * 4 + 3] = lights[i][4];
    }
    for (let i = 0; i < cC; i++) {
      chimneyBuf[i * 4] = chimneys[i][1];
      chimneyBuf[i * 4 + 1] = chimneys[i][2];
      chimneyBuf[i * 4 + 2] = chimneys[i][3];
      chimneyBuf[i * 4 + 3] = chimneys[i][4];
    }
    for (let i = 0; i < fC; i++) {
      fireBuf[i * 4] = fires[i][1];
      fireBuf[i * 4 + 1] = fires[i][2];
      fireBuf[i * 4 + 2] = fires[i][3];
      fireBuf[i * 4 + 3] = fires[i][4];
    }
    for (let i = 0; i < bC; i++) {
      beaconBuf[i * 4] = beacons[i][1];
      beaconBuf[i * 4 + 1] = beacons[i][2];
      beaconBuf[i * 4 + 2] = beacons[i][3];
      beaconBuf[i * 4 + 3] = 1.0;
      beaconMetaBuf[i * 4] = beacons[i][4];
      beaconMetaBuf[i * 4 + 1] = beacons[i][5];
      beaconMetaBuf[i * 4 + 2] = beacons[i][6];
      beaconMetaBuf[i * 4 + 3] = beacons[i][7];
    }
    for (let i = 0; i < lhC; i++) {
      lhBuf[i * 4] = lighthouses[i][1];
      lhBuf[i * 4 + 1] = lighthouses[i][2];
      lhBuf[i * 4 + 2] = lighthouses[i][3];
      lhBuf[i * 4 + 3] = lighthouses[i][4];
    }
    return { lC, cC, fC, bC, lhC };
  }

  function bindTex(prog, unit, name, tex) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(uLoc(prog, name), unit);
  }
  function useCamProg(prog, vp, camPos, t) {
    gl.useProgram(prog);
    gl.uniformMatrix4fv(uLoc(prog, "uViewProj"), false, vp);
    gl.uniform3fv(uLoc(prog, "uCamPos"), camPos);
    gl.uniform1f(uLoc(prog, "uTime"), t);
  }
  function bindInstAttribs(buf) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 4, gl.FLOAT, false, 32, 0);
    gl.vertexAttribDivisor(5, 1);
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 4, gl.FLOAT, false, 32, 16);
    gl.vertexAttribDivisor(6, 1);
  }
  function drawPropType(
    mesh,
    type,
    visChunks,
    albTex,
    nrTex,
    alphaTest,
    fadeDist,
    leanAmt,
    matType = 0,
    minFadeDist = 0,
    isFlora = 0,
  ) {
    const maxD2 = fadeDist > 1 ? (fadeDist + CHUNK_SIZE * 0.78) ** 2 : 0;
    let bound = false;
    for (let i = 0; i < visChunks.length; i++) {
      const ch = visChunks[i];
      const ib = ch.instBufs[type];
      if (!ib) continue;
      if (maxD2 > 0) {
        const dx = ch.ox + CHUNK_SIZE * 0.5 - player.x,
          dz = ch.oz + CHUNK_SIZE * 0.5 - player.z;
        if (dx * dx + dz * dz > maxD2) continue;
      }
      if (!bound) {
        bound = true;
        gl.bindVertexArray(mesh.vao);
        bindTex(progs.prop, 0, "uAlbTex", albTex);
        if (nrTex) bindTex(progs.prop, 1, "uNRTex", nrTex);
        gl.uniform1i(uLoc(progs.prop, "uHasNR"), nrTex ? 1 : 0);
        gl.uniform1i(uLoc(progs.prop, "uAlphaTest"), alphaTest);
        gl.uniform1f(uLoc(progs.prop, "uFadeDist"), fadeDist);
        gl.uniform1f(uLoc(progs.prop, "uMinFadeDist"), minFadeDist);
        gl.uniform1f(uLoc(progs.prop, "uLeanAmt"), leanAmt);
        gl.uniform1i(uLoc(progs.prop, "uMatType"), matType);
        const locFlora = uLoc(progs.prop, "uPropFlora");
        if (locFlora) gl.uniform1f(locFlora, isFlora ? 1.0 : 0.0);
      }
      bindInstAttribs(ib.buf);
      gl.drawElementsInstanced(
        gl.TRIANGLES,
        mesh.count,
        gl.UNSIGNED_SHORT,
        0,
        ib.count,
      );
    }
  }
  function drawDistantForestSectors(mesh, sectors, isConifer, albTex, minFadeDist, frustumPlanes) {
    if (!mesh) return;
    let bound = false;
    for (let i = 0; i < sectors.length; i++) {
      const s = sectors[i];
      const ibBuf = isConifer ? s.conBuf : s.decBuf;
      const ibCount = isConifer ? s.conCount : s.decCount;
      if (!ibBuf || ibCount <= 0) continue;
      if (!sphereInFrustum(frustumPlanes, s.cx, s.cy, s.cz, s.r)) continue;
      if (!bound) {
        bound = true;
        gl.bindVertexArray(mesh.vao);
        bindTex(progs.prop, 0, "uAlbTex", albTex);
        gl.uniform1i(uLoc(progs.prop, "uHasNR"), 0);
        gl.uniform1i(uLoc(progs.prop, "uAlphaTest"), 1);
        gl.uniform1f(uLoc(progs.prop, "uFadeDist"), 1150.0);
        gl.uniform1f(uLoc(progs.prop, "uMinFadeDist"), minFadeDist);
        gl.uniform1f(uLoc(progs.prop, "uLeanAmt"), 0.08);
        gl.uniform1i(uLoc(progs.prop, "uMatType"), 0);
        const locFlora = uLoc(progs.prop, "uPropFlora");
        if (locFlora) gl.uniform1f(locFlora, 1.0);
      }
      bindInstAttribs(ibBuf);
      gl.drawElementsInstanced(
        gl.TRIANGLES,
        mesh.count,
        gl.UNSIGNED_SHORT,
        0,
        ibCount,
      );
    }
  }
  function drawShadowType(mesh, type, shChunks, albTex, alphaTest, leanAmt, isFlora = 0) {
    let bound = false;
    for (let i = 0; i < shChunks.length; i++) {
      const ib = shChunks[i].instBufs[type];
      if (!ib) continue;
      if (!bound) {
        bound = true;
        gl.bindVertexArray(mesh.vao);
        bindTex(progs.shadow, 0, "uAlbTex", albTex);
        gl.uniform1i(uLoc(progs.shadow, "uAlphaTest"), alphaTest);
        gl.uniform1f(uLoc(progs.shadow, "uLeanAmt"), leanAmt);
        gl.uniform1i(uLoc(progs.shadow, "uIsInst"), 1);
        const locFlora = uLoc(progs.shadow, "uPropFlora");
        if (locFlora) gl.uniform1f(locFlora, isFlora ? 1.0 : 0.0);
      }
      bindInstAttribs(ib.buf);
      gl.drawElementsInstanced(
        gl.TRIANGLES,
        mesh.count,
        gl.UNSIGNED_SHORT,
        0,
        ib.count,
      );
    }
  }

  function resizeCanvas() {
    const w = Math.max(1, Math.floor(window.innerWidth * adaptiveDpr));
    const h = Math.max(1, Math.floor(window.innerHeight * adaptiveDpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      rebuildScreenFBOs(w, h);
    }
  }
  let activeRenderAtmo = null;
  function setAtmoUniforms(prog, camPos, sd, effFog, lC, cloudCover) {
    const a = activeRenderAtmo || currentAtmo;
    gl.uniform3fv(uLoc(prog, "uCamPos"), camPos);
    gl.uniform3fv(uLoc(prog, "uSunDir"), sd);
    gl.uniform3fv(uLoc(prog, "uSunCol"), a.sunCol);
    gl.uniform3fv(uLoc(prog, "uSkyZenith"), a.zenith);
    gl.uniform3fv(uLoc(prog, "uSkyHorizon"), a.horizon);
    gl.uniform3fv(uLoc(prog, "uFogCol"), a.fog);
    gl.uniform1f(uLoc(prog, "uFogDensity"), effFog);
    gl.uniform1f(uLoc(prog, "uLightning"), weatherState.lightning);
    gl.uniform1f(uLoc(prog, "uCloudCover"), cloudCover);
    gl.uniform4fv(uLoc(prog, "uPointLights[0]"), pointLightBuf);
    gl.uniform1i(uLoc(prog, "uPointLightCount"), lC);
    const locStage = uLoc(prog, "uUnlockedStage");
    if (locStage) gl.uniform1f(locStage, visualUnlockedStage);
    const locBMist = uLoc(prog, "uBoundaryMist");
    if (locBMist) gl.uniform1f(locBMist, boundaryMist);
    const locTS = uLoc(prog, "uTrueSight");
    if (locTS) gl.uniform1f(locTS, trueSightMix);
  }

  let lastTime = performance.now();
  const visChunks = [],
    nearChunks = [],
    outerChunks = [],
    shChunks = [],
    visSkirtTerrain = [],
    visSkirtWater = [];
  function computeWildlifeTargets() {
    if (!storyMode) {
      return { insects: 1.0, birds: 1.0, hares: 1.0, deer: 1.0 };
    }
    let litHearths = 0;
    for (const id of completedTasks) {
      if (id.startsWith("task_hearth_")) litHearths++;
    }
    const taskCount = completedTasks.size;
    const relayCount = attunedRelays.size;
    const wsCount = discoveredWaystones.size;
    const anyAwakening =
      litHearths + relayCount + wsCount + (taskCount > litHearths ? 1 : 0);

    const insects =
      wsCount >= 1
        ? 1.0
        : litHearths >= 3 || relayCount >= 2
          ? 0.82
          : litHearths >= 2 || relayCount >= 1
            ? 0.58
            : anyAwakening >= 1
              ? 0.3
              : 0.0;

    const birds =
      wsCount >= 3
        ? 1.0
        : wsCount >= 2
          ? 0.8
          : wsCount >= 1
            ? 0.54
            : litHearths >= 2 || relayCount >= 1
              ? 0.32
              : anyAwakening >= 1
                ? 0.15
                : 0.0;

    const hares =
      wsCount >= 2
        ? 1.0
        : wsCount >= 1
          ? 0.7
          : litHearths >= 2 || relayCount >= 1
            ? 0.35
            : 0.0;

    const deer =
      wsCount >= 3
        ? 1.0
        : wsCount >= 2
          ? 0.75
          : wsCount >= 1 || relayCount >= 3
            ? 0.4
            : 0.0;

    return { insects, birds, hares, deer };
  }

  function syncWildlifeEco(snap = false, dt = 0) {
    const tg = computeWildlifeTargets();
    if (snap) {
      wildlifeState.ecoInsects = tg.insects;
      wildlifeState.ecoBirds = tg.birds;
      wildlifeState.ecoHares = tg.hares;
      wildlifeState.ecoDeer = tg.deer;
      return;
    }
    const a = clamp(dt / 9.0, 0, 1);
    wildlifeState.ecoInsects = lerp(wildlifeState.ecoInsects, tg.insects, a);
    wildlifeState.ecoBirds = lerp(wildlifeState.ecoBirds, tg.birds, a);
    wildlifeState.ecoHares = lerp(wildlifeState.ecoHares, tg.hares, a);
    wildlifeState.ecoDeer = lerp(wildlifeState.ecoDeer, tg.deer, a);
  }

  function isWildlifeSiteClear(x, z, pad = 6.0) {
    const nv = getNearestVillage(x, z);
    if (nv && nv.dist < nv.radius + pad) return false;
    const nw = getNearestWaystone(x, z);
    if (nw && nw.dist < 6.5) return false;
    const nr = getNearestRelay(x, z);
    if (nr && nr.dist < 5.5) return false;
    const nl = getNearestLighthouse(x, z);
    if (nl && nl.dist < 10.0) return false;
    return true;
  }

  function updateWildlife(dt, t, sunY) {
    if (dt <= 0) return;

    const dayVis = smoothstep(0.05, 0.22, sunY);
    const stormDamp = 1.0 - weatherState.storm;
    const rainDamp = 1.0 - weatherState.rain * 0.9;

    // 1. Meadow Butterflies & Riparian Dragonflies
    const targetInsects = Math.round(
      wildlifeState.ecoInsects * dayVis * rainDamp * stormDamp * 26,
    );
    const activeInsects =
      wildlifeState.butterflies.length + wildlifeState.dragonflies.length;
    if (activeInsects < targetInsects) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const ang = Math.random() * Math.PI * 2;
        const r = 10.0 + Math.random() * 20.0;
        const sx = player.x + Math.cos(ang) * r;
        const sz = player.z + Math.sin(ang) * r;
        const c = getClimate(sx, sz);
        if (c.islandMask < 0.08) continue;
        const gh = getTerrainHeight(sx, sz, c);
        if (gh > 38.0) continue;
        const isRiparian =
          c.poolMask > 0.12 ||
          (gh >= WATER_LEVEL - 0.35 && gh <= WATER_LEVEL + 1.4 && c.wSpires < 0.35);
        if (isRiparian) {
          const baseY = Math.max(gh, WATER_LEVEL) + 0.28 + Math.random() * 0.55;
          wildlifeState.dragonflies.push({
            id: wildlifeState.nextId++,
            x: sx,
            y: baseY,
            z: sz,
            homeX: sx,
            homeZ: sz,
            yaw: Math.random() * Math.PI * 2,
            seed: Math.random(),
            tint: Math.random(),
            phase: Math.random() * 6.283,
            dartTimer: 1.0 + Math.random() * 2.5,
            hovering: false,
            life: 0.0,
            dying: false,
          });
          break;
        } else if (gh > WATER_LEVEL + 0.45 && (c.wTerraces > 0.2 || c.wGlade > 0.2)) {
          wildlifeState.butterflies.push({
            id: wildlifeState.nextId++,
            x: sx,
            y: gh + 0.55 + Math.random() * 1.15,
            z: sz,
            yaw: Math.random() * Math.PI * 2,
            seed: Math.random(),
            tint: Math.random(),
            phase: Math.random() * 6.283,
            restTimer: 0,
            nextRestIn: 4.0 + Math.random() * 8.0,
            life: 0.0,
            dying: false,
          });
          break;
        }
      }
    }

    const updateInsectList = (list, isDragonfly, overBudget) => {
      for (let i = list.length - 1; i >= 0; i--) {
        const ins = list[i];
        const dist = Math.hypot(ins.x - player.x, ins.z - player.z);
        if (dist > 34.0 || overBudget > 0) {
          ins.dying = true;
          if (overBudget > 0) overBudget--;
        }
        ins.life = ins.dying
          ? Math.max(0, ins.life - dt * 0.9)
          : Math.min(1, ins.life + dt * 0.8);
        if (ins.dying && ins.life <= 0.001) {
          list.splice(i, 1);
          continue;
        }
        if (isDragonfly) {
          ins.dartTimer -= dt;
          if (ins.dartTimer <= 0) {
            ins.hovering = !ins.hovering;
            ins.dartTimer = ins.hovering
              ? 1.4 + Math.random() * 2.6
              : 0.55 + Math.random() * 0.9;
            if (!ins.hovering) {
              const toHome = Math.atan2(ins.homeZ - ins.z, ins.homeX - ins.x);
              const dHome = Math.hypot(ins.homeX - ins.x, ins.homeZ - ins.z);
              const dirAng =
                dHome > 6.5 ? toHome + (Math.random() - 0.5) * 0.7 : Math.random() * Math.PI * 2;
              ins.yaw = Math.atan2(-Math.cos(dirAng), Math.sin(dirAng));
            }
          }
          const spd = ins.hovering ? 0.12 : 2.35;
          const vx = -Math.sin(ins.yaw) * spd;
          const vz = Math.cos(ins.yaw) * spd;
          ins.x += vx * dt;
          ins.z += vz * dt;
          const gh = Math.max(getTerrainHeight(ins.x, ins.z), WATER_LEVEL);
          const targetY = gh + 0.34 + Math.sin(t * 2.4 + ins.phase) * 0.16;
          ins.y = lerp(ins.y, targetY, clamp(dt * 4.5, 0, 1));
          ins.flap = ins.hovering ? 0.45 : 1.0;
        } else {
          if (ins.restTimer > 0) {
            ins.restTimer -= dt;
            const gh = getTerrainHeight(ins.x, ins.z);
            ins.y = lerp(ins.y, gh + 0.24, clamp(dt * 3.5, 0, 1));
            ins.flap = 0.12;
          } else {
            ins.nextRestIn -= dt;
            if (ins.nextRestIn <= 0) {
              ins.restTimer = 2.0 + Math.random() * 2.6;
              ins.nextRestIn = 5.0 + Math.random() * 9.0;
            }
            ins.yaw +=
              (Math.sin(t * 1.15 + ins.phase) * 1.45 +
                Math.cos(t * 2.3 - ins.phase) * 0.75) *
              dt;
            const spd = 0.92 + Math.sin(t * 2.8 + ins.phase) * 0.26;
            ins.x += -Math.sin(ins.yaw) * spd * dt;
            ins.z += Math.cos(ins.yaw) * spd * dt;
            const gh = getTerrainHeight(ins.x, ins.z);
            const targetY =
              Math.max(gh, WATER_LEVEL + 0.35) +
              0.85 +
              Math.sin(t * 2.6 + ins.phase) * 0.32;
            ins.y = lerp(ins.y, targetY, clamp(dt * 3.0, 0, 1));
            ins.flap = 0.85;
          }
        }
      }
      return overBudget;
    };

    let overInsects = Math.max(0, activeInsects - targetInsects);
    overInsects = updateInsectList(wildlifeState.butterflies, false, overInsects);
    updateInsectList(wildlifeState.dragonflies, true, overInsects);

    // 2. Shy Meadow Hares
    const targetHares = Math.round(wildlifeState.ecoHares * stormDamp * 5);
    if (wildlifeState.hares.length < targetHares) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const ang = Math.random() * Math.PI * 2;
        const r = 20.0 + Math.random() * 26.0;
        const sx = player.x + Math.cos(ang) * r;
        const sz = player.z + Math.sin(ang) * r;
        const c = getClimate(sx, sz);
        if (c.islandMask < 0.16 || c.poolMask > 0.25 || (c.wTerraces < 0.25 && c.wGlade < 0.25))
          continue;
        const gh = getTerrainHeight(sx, sz, c);
        if (gh < WATER_LEVEL + 1.5 || gh > 34.0) continue;
        if (getPathMask(sx, sz) > 0.24 || !isWildlifeSiteClear(sx, sz, 6.0)) continue;
        const n = getTerrainNormal(sx, sz);
        if (n[1] < 0.88) continue;
        wildlifeState.hares.push({
          id: wildlifeState.nextId++,
          x: sx,
          y: gh,
          z: sz,
          yaw: Math.random() * Math.PI * 2,
          seed: Math.random(),
          state: "idle",
          timer: 2.5 + Math.random() * 5.0,
          hopPhase: 0,
          life: 0,
          dying: false,
        });
        break;
      }
    }

    let overHares = Math.max(0, wildlifeState.hares.length - targetHares);
    for (let i = wildlifeState.hares.length - 1; i >= 0; i--) {
      const h = wildlifeState.hares[i];
      const dx = h.x - player.x,
        dz = h.z - player.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 56.0 || overHares > 0) {
        h.dying = true;
        if (overHares > 0) overHares--;
      }
      h.life = h.dying
        ? Math.max(0, h.life - dt * 0.7)
        : Math.min(1, h.life + dt * 0.65);
      if (h.dying && h.life <= 0.001) {
        wildlifeState.hares.splice(i, 1);
        continue;
      }
      if (!h.dying && dist < 12.0 && h.state !== "flee") {
        h.state = "flee";
        h.timer = 2.6 + Math.random() * 1.4;
        h.yaw = Math.atan2(-dx, dz) + (Math.random() - 0.5) * 0.45;
      }
      h.timer -= dt;
      if (h.state === "idle") {
        h.hopPhase = 0;
        if (h.timer <= 0) {
          h.state = "hop";
          h.timer = 1.1 + Math.random() * 1.3;
          h.yaw += (Math.random() - 0.5) * 1.9;
        }
      } else if (h.state === "hop" || h.state === "flee") {
        const spd = h.state === "flee" ? 5.6 : 2.15;
        const nx = h.x - Math.sin(h.yaw) * spd * dt;
        const nz = h.z + Math.cos(h.yaw) * spd * dt;
        const nh = getTerrainHeight(nx, nz);
        if (nh > WATER_LEVEL + 0.6) {
          h.x = nx;
          h.z = nz;
        } else {
          h.yaw += 1.8;
        }
        h.hopPhase += dt * (h.state === "flee" ? 11.5 : 7.5);
        if (h.timer <= 0) {
          h.state = "idle";
          h.timer = 3.5 + Math.random() * 6.0;
          h.hopPhase = 0;
        }
      }
      const gh = getTerrainHeight(h.x, h.z);
      const hopArc =
        h.state === "idle"
          ? 0
          : Math.abs(Math.sin(h.hopPhase)) * (h.state === "flee" ? 0.24 : 0.14);
      h.y = gh + hopArc;
    }

    // 3. Distant Quiet Deer
    const targetDeer = Math.round(wildlifeState.ecoDeer * stormDamp * 3);
    if (wildlifeState.deer.length < targetDeer) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const ang = Math.random() * Math.PI * 2;
        const r = 32.0 + Math.random() * 40.0;
        const sx = player.x + Math.cos(ang) * r;
        const sz = player.z + Math.sin(ang) * r;
        const c = getClimate(sx, sz);
        if (c.islandMask < 0.18 || c.poolMask > 0.25 || (c.wTerraces < 0.22 && c.wGlade < 0.22))
          continue;
        const gh = getTerrainHeight(sx, sz, c);
        if (gh < WATER_LEVEL + 2.0 || gh > 44.0) continue;
        if (getPathMask(sx, sz) > 0.20 || !isWildlifeSiteClear(sx, sz, 9.0)) continue;
        const n = getTerrainNormal(sx, sz);
        if (n[1] < 0.87) continue;
        wildlifeState.deer.push({
          id: wildlifeState.nextId++,
          x: sx,
          y: gh,
          z: sz,
          yaw: Math.random() * Math.PI * 2,
          seed: Math.random(),
          state: "graze",
          timer: 5.0 + Math.random() * 6.0,
          gait: -1.0,
          life: 0,
          dying: false,
        });
        break;
      }
    }

    let overDeer = Math.max(0, wildlifeState.deer.length - targetDeer);
    for (let i = wildlifeState.deer.length - 1; i >= 0; i--) {
      const d = wildlifeState.deer[i];
      const dx = d.x - player.x,
        dz = d.z - player.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 82.0 || overDeer > 0) {
        d.dying = true;
        if (overDeer > 0) overDeer--;
      }
      d.life = d.dying
        ? Math.max(0, d.life - dt * 0.55)
        : Math.min(1, d.life + dt * 0.45);
      if (d.dying && d.life <= 0.001) {
        wildlifeState.deer.splice(i, 1);
        continue;
      }
      if (!d.dying && dist < 24.0 && d.state !== "flee") {
        d.state = "flee";
        d.timer = 4.2 + Math.random() * 2.0;
        d.yaw = Math.atan2(-dx, dz) + (Math.random() - 0.5) * 0.5;
      }
      d.timer -= dt;
      let tgtGait = 0.0;
      if (d.state === "graze") {
        tgtGait = -1.0;
        if (d.timer <= 0) {
          d.state = "look";
          d.timer = 2.5 + Math.random() * 3.0;
        }
      } else if (d.state === "look") {
        tgtGait = 0.0;
        if (d.timer <= 0) {
          d.state = "walk";
          d.timer = 4.5 + Math.random() * 4.5;
          d.yaw += (Math.random() - 0.5) * 1.4;
        }
      } else if (d.state === "walk" || d.state === "flee") {
        const isFlee = d.state === "flee";
        tgtGait = isFlee ? 1.0 : 0.45;
        const spd = isFlee ? 5.2 : 1.35;
        const nx = d.x - Math.sin(d.yaw) * spd * dt;
        const nz = d.z + Math.cos(d.yaw) * spd * dt;
        const nh = getTerrainHeight(nx, nz);
        if (nh > WATER_LEVEL + 0.8) {
          d.x = nx;
          d.z = nz;
        } else {
          d.yaw += 1.6;
        }
        if (d.timer <= 0) {
          d.state = "graze";
          d.timer = 5.0 + Math.random() * 6.0;
        }
      }
      d.gait = lerp(d.gait, tgtGait, clamp(dt * 4.0, 0, 1));
      d.y = getTerrainHeight(d.x, d.z);
    }
  }

  function render(now) {
    const dt = clamp((now - lastTime) * 0.001, 0.001, 0.05);
    lastTime = now;
    if (!timeFrozen) simTime += dt;
    const t = simTime;
    blendAtmosphere(timeFrozen ? 0 : dt);
    updatePlayer(dt);
    updateWildlife(
      timeFrozen ? 0 : dt,
      t,
      Math.sin(currentAtmo.sunElev),
    );
    updateChunks(2, 4.5);
    updateDistantSkirt(
      Math.floor(player.x / CHUNK_SIZE),
      Math.floor(player.z / CHUNK_SIZE),
      qCfg.viewRadius,
    );
    updateAdaptiveQuality(dt);
    drawMinimap(false, now);
    drawCompass();

    const camPos = [player.x, player.y + player.bobOffset, player.z];
    const look = [
      camPos[0] + Math.sin(player.yaw) * Math.cos(player.pitch),
      camPos[1] + Math.sin(player.pitch),
      camPos[2] - Math.cos(player.yaw) * Math.cos(player.pitch),
    ];
    const proj = M4.persp(
      (player.fov * Math.PI) / 180,
      canvas.width / canvas.height,
      0.2,
      2400,
    );
    const camUp = [
      Math.cos(player.yaw) * Math.sin(player.roll),
      Math.cos(player.roll),
      Math.sin(player.yaw) * Math.sin(player.roll),
    ];
    const view = M4.lookAt(camPos, look, camUp);
    const vp = M4.mul(proj, view);
    const planes = extractFrustum(vp);

    // Light-space texel-snapped directional shadow frustum
    const sd = [
      Math.cos(currentAtmo.sunElev) * Math.cos(currentAtmo.sunAz),
      Math.sin(currentAtmo.sunElev),
      Math.cos(currentAtmo.sunElev) * Math.sin(currentAtmo.sunAz),
    ];
    const sR = qCfg.shadowRadius;
    const lightView = M4.lookAt(
      [sd[0] * 75, Math.max(sd[1], 0.14) * 75, sd[2] * 75],
      [0, 0, 0],
      [0, 1, 0],
    );
    const lx =
      lightView[0] * player.x +
      lightView[4] * player.y +
      lightView[8] * player.z +
      lightView[12];
    const ly =
      lightView[1] * player.x +
      lightView[5] * player.y +
      lightView[9] * player.z +
      lightView[13];
    const lz =
      lightView[2] * player.x +
      lightView[6] * player.y +
      lightView[10] * player.z +
      lightView[14];
    const texel = (sR * 2) / fbos.shadowSize;
    const slx = Math.round(lx / texel) * texel;
    const sly = Math.round(ly / texel) * texel;
    const lightVP = M4.mul(
      M4.ortho(slx - sR, slx + sR, sly - sR, sly + sR, -lz - 95, -lz + 95),
      lightView,
    );

    visChunks.length = 0;
    nearChunks.length = 0;
    outerChunks.length = 0;
    shChunks.length = 0;
    visSkirtTerrain.length = 0;
    visSkirtWater.length = 0;
    const pcxNow = Math.floor(player.x / CHUNK_SIZE),
      pczNow = Math.floor(player.z / CHUNK_SIZE);
    const shMaxD2 = (sR + CHUNK_SIZE) * (sR + CHUNK_SIZE);
    let hasVisibleWater = false;
    for (const ch of chunks.values()) {
      const cx = ch.ox + CHUNK_SIZE * 0.5,
        cz = ch.oz + CHUNK_SIZE * 0.5,
        cy = (ch.minY + ch.maxY) * 0.5;
      const rad = Math.hypot(CHUNK_SIZE * 0.75, (ch.maxY - ch.minY) * 0.5 + 14);
      if (sphereInFrustum(planes, cx, cy, cz, rad)) {
        visChunks.push(ch);
        if (
          Math.max(Math.abs(ch.cx - pcxNow), Math.abs(ch.cz - pczNow)) >=
          qCfg.viewRadius
        )
          outerChunks.push(ch);
        else nearChunks.push(ch);
        if (ch.wVAO) hasVisibleWater = true;
      }
      const ddx = cx - player.x,
        ddz = cz - player.z;
      if (ddx * ddx + ddz * ddz < shMaxD2) shChunks.push(ch);
    }
    if (distantSkirt) {
      const secs = distantSkirt.sectors;
      for (let i = 0; i < secs.length; i++) {
        const sec = secs[i];
        if (sec.tCount > 0 && sphereInFrustum(planes, sec.cx, sec.cy, sec.cz, sec.r)) {
          visSkirtTerrain.push(sec);
        }
        if (sec.wCount > 0 && sphereInFrustum(planes, sec.cx, sec.wCy, sec.cz, sec.wR)) {
          visSkirtWater.push(sec);
        }
      }
      if (visSkirtWater.length > 0) hasVisibleWater = true;
    }

    // 1. Shadow Pass
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.shFBO);
    gl.viewport(0, 0, fbos.shadowSize, fbos.shadowSize);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.useProgram(progs.shadow);
    gl.uniformMatrix4fv(uLoc(progs.shadow, "uLightVP"), false, lightVP);
    gl.uniform1f(uLoc(progs.shadow, "uTime"), t);
    gl.uniform1f(uLoc(progs.shadow, "uWind"), windStrength);
    const locShTS = uLoc(progs.shadow, "uTrueSight");
    if (locShTS) gl.uniform1f(locShTS, trueSightMix);
    const locShFlora = uLoc(progs.shadow, "uPropFlora");
    if (locShFlora) gl.uniform1f(locShFlora, 0.0);
    gl.uniform1i(uLoc(progs.shadow, "uIsInst"), 0);
    gl.uniform1i(uLoc(progs.shadow, "uAlphaTest"), 0);
    for (const ch of shChunks) {
      gl.bindVertexArray(ch.tVAO);
      gl.drawElements(gl.TRIANGLES, gridIdxCount, gl.UNSIGNED_SHORT, 0);
    }
    drawShadowType(
      meshes.coniferTrunk,
      "conifers",
      shChunks,
      textures.bark.alb,
      0,
      0.08,
      1,
    );
    drawShadowType(
      meshes.decidTrunk,
      "decids",
      shChunks,
      textures.bark.alb,
      0,
      0.08,
      1,
    );
    drawShadowType(
      meshes.snag,
      "snags",
      shChunks,
      textures.bark.alb,
      0,
      0.08,
    );
    drawShadowType(
      meshes.boulder,
      "boulders",
      shChunks,
      textures.rock.alb,
      0,
      0.15,
    );
    drawShadowType(
      meshes.cottageBody,
      "cottages",
      shChunks,
      textures.cottage.alb,
      0,
      0.0,
    );
    drawShadowType(
      meshes.arborShelter,
      "arbors",
      shChunks,
      textures.cottage.alb,
      0,
      0.0,
    );
    drawShadowType(
      meshes.weatherStation,
      "weatherStations",
      shChunks,
      textures.cottage.alb,
      0,
      0.0,
    );
    if (fbos.shadowSize > 1024) {
      drawShadowType(
        meshes.windVane,
        "windVanes",
        shChunks,
        textures.rock.alb,
        0,
        0.0,
      );
      drawShadowType(
        meshes.sunMirror,
        "sunMirrors",
        shChunks,
        textures.rock.alb,
        0,
        0.0,
      );
    }
    drawShadowType(
      meshes.glasshouse,
      "glasshouses",
      shChunks,
      textures.cottage.alb,
      0,
      0.0,
    );
    drawShadowType(
      meshes.chalkWall,
      "chalkWalls",
      shChunks,
      textures.rock.alb,
      0,
      0.0,
    );
    drawShadowType(
      meshes.aqueductArch,
      "aqueductArches",
      shChunks,
      textures.rock.alb,
      0,
      0.0,
    );
    drawShadowType(
      meshes.relayBody,
      "relays",
      shChunks,
      textures.rock.alb,
      0,
      0.0,
    );
    if (fbos.shadowSize > 1024) {
      drawShadowType(
        meshes.signpost,
        "signposts",
        shChunks,
        textures.bark.alb,
        0,
        0.0,
      );
    }
    drawShadowType(
      meshes.waystoneBody,
      "waystones",
      shChunks,
      textures.rock.alb,
      0,
      0.0,
    );
    drawShadowType(
      meshes.lighthouseBody,
      "lighthouses",
      shChunks,
      textures.rock.alb,
      0,
      0.0,
    );
    drawShadowType(meshes.dock, "docks", shChunks, textures.bark.alb, 0, 0.0);
    if (fbos.shadowSize > 1024 && meshes.fallenLog)
      drawShadowType(
        meshes.fallenLog,
        "fallenLogs",
        shChunks,
        textures.bark.alb,
        0,
        0.0,
        1,
      );
    if (meshes.stoneWall)
      drawShadowType(
        meshes.stoneWall,
        "stoneWalls",
        shChunks,
        textures.rock.alb,
        0,
        0.0,
      );
    gl.disable(gl.CULL_FACE);
    drawShadowType(
      meshes.coniferFoliage,
      "conifers",
      shChunks,
      textures.pine,
      1,
      0.08,
      1,
    );
    drawShadowType(
      meshes.decidFoliage,
      "decids",
      shChunks,
      textures.leaf,
      1,
      0.08,
      1,
    );

    // 2. Main HDR MRT Pass
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.hdrFBO);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const tsMix = trueSightMix;
    activeRenderAtmo = tsMix > 0.001 ? {
      sunCol: [
        lerp(currentAtmo.sunCol[0], 2.45, tsMix),
        lerp(currentAtmo.sunCol[1], 1.52, tsMix),
        lerp(currentAtmo.sunCol[2], 0.76, tsMix),
      ],
      zenith: [
        lerp(currentAtmo.zenith[0], 0.16, tsMix),
        lerp(currentAtmo.zenith[1], 0.14, tsMix),
        lerp(currentAtmo.zenith[2], 0.17, tsMix),
      ],
      horizon: [
        lerp(currentAtmo.horizon[0], 0.54, tsMix),
        lerp(currentAtmo.horizon[1], 0.36, tsMix),
        lerp(currentAtmo.horizon[2], 0.20, tsMix),
      ],
      fog: [
        lerp(currentAtmo.fog[0], 0.42, tsMix),
        lerp(currentAtmo.fog[1], 0.30, tsMix),
        lerp(currentAtmo.fog[2], 0.19, tsMix),
      ],
    } : currentAtmo;

    const effFog =
      currentAtmo.fogDensity *
      0.34 *
      fogMultiplier *
      (buffs.seaGlassTimer > 0 ? 0.62 : 1.0) *
      (1 + weatherState.rain * 0.42 + weatherState.snow * 0.35) *
      (1 + boundaryMist * 1.8) *
      (1 + tsMix * 0.55) *
      clamp(1 - Math.max(0, player.y - 16) * 0.0085, 0.42, 1);
    const glowInt = clamp(1.65 - sd[1] * 1.15, 0.55, 1.9);
    const { lC, cC, fC, bC, lhC } = gatherDynamicSources(
      visChunks,
      camPos,
      t,
      glowInt,
    );
    const fireflyInt =
      smoothstep(0.28, 0.06, sd[1]) *
      (1 - weatherState.rain * 0.85) *
      (1 - weatherState.snow * 0.85) *
      lerp(0.12, 1.0, storyMode ? wildlifeState.ecoInsects : 1.0) *
      (1 - tsMix);
    const climNow = getClimate(player.x, player.z);
    const auroraStr =
      clamp(1.15 - climNow.temp * 0.55, 0.62, 1.0) *
      (1 - weatherState.storm * 0.8);
    const cloudCover = clamp(
      0.32 + atmoCloudBoost * 0.42 + weatherState.rain * 0.45 + weatherState.storm * 0.25,
      0,
      1,
    );

    const effProv = storyMode ? provincePower : [1, 1, 1, 1];
    const effSubs = storyMode ? subsystems : [1, 1, 1, 1];

    // 2b. Terrain
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    useCamProg(progs.terrain, vp, camPos, t);
    gl.uniformMatrix4fv(uLoc(progs.terrain, "uLightVP"), false, lightVP);
    setAtmoUniforms(progs.terrain, camPos, sd, effFog, lC, cloudCover);
    gl.uniform1f(uLoc(progs.terrain, "uWetness"), weatherState.wetness);
    gl.uniform1f(uLoc(progs.terrain, "uRain"), weatherState.rain);
    gl.uniform4fv(uLoc(progs.terrain, "uProvincePower"), effProv);
    const locTerrSubs = uLoc(progs.terrain, "uSubsystems");
    if (locTerrSubs) gl.uniform4fv(locTerrSubs, effSubs);
    gl.uniform4f(
      uLoc(progs.terrain, "uPulseWave"),
      pulseWave.x,
      pulseWave.z,
      pulseWave.radius,
      pulseWave.intensity,
    );
    const locTerrPCol = uLoc(progs.terrain, "uPulseColor");
    if (locTerrPCol) gl.uniform3fv(locTerrPCol, pulseWaveColor);
    bindTex(progs.terrain, 0, "uSoilAlb", textures.soil.alb);
    bindTex(progs.terrain, 1, "uSoilNR", textures.soil.nr);
    bindTex(progs.terrain, 2, "uRockAlb", textures.rock.alb);
    bindTex(progs.terrain, 3, "uRockNR", textures.rock.nr);
    bindTex(progs.terrain, 4, "uShadowMap", fbos.shTex);
    if (textures.pathMask && W.PATH_MASK_BOUNDS) {
      const locMask = uLoc(progs.terrain, "uPathMask");
      if (locMask) bindTex(progs.terrain, 5, "uPathMask", textures.pathMask);
      const locBounds = uLoc(progs.terrain, "uPathBounds");
      if (locBounds) {
        gl.uniform4f(
          locBounds,
          W.PATH_MASK_BOUNDS.minX,
          W.PATH_MASK_BOUNDS.minZ,
          W.PATH_MASK_BOUNDS.invSize,
          1.0,
        );
      }
    }
    const locSkirtHole = uLoc(progs.terrain, "uSkirtHole");
    if (locSkirtHole) gl.uniform4f(locSkirtHole, 0, 0, -1, -1);
    for (const ch of visChunks) {
      gl.bindVertexArray(ch.tVAO);
      gl.drawElements(gl.TRIANGLES, gridIdxCount, gl.UNSIGNED_SHORT, 0);
    }
    if (distantSkirt && visSkirtTerrain.length > 0) {
      if (locSkirtHole) {
        gl.uniform4f(
          locSkirtHole,
          distantSkirt.holeMinX,
          distantSkirt.holeMinZ,
          distantSkirt.holeMaxX,
          distantSkirt.holeMaxZ,
        );
      }
      gl.bindVertexArray(distantSkirt.tVAO);
      for (let i = 0; i < visSkirtTerrain.length; i++) {
        const sec = visSkirtTerrain[i];
        gl.drawElements(
          gl.TRIANGLES,
          sec.tCount,
          gl.UNSIGNED_SHORT,
          sec.tOffset * 2,
        );
      }
    }

    // 2c. Instanced Props
    useCamProg(progs.prop, vp, camPos, t);
    gl.uniformMatrix4fv(uLoc(progs.prop, "uLightVP"), false, lightVP);
    setAtmoUniforms(progs.prop, camPos, sd, effFog, lC, cloudCover);
    gl.uniform3f(
      uLoc(progs.prop, "uPlayerPos"),
      player.x,
      player.y - 1.55,
      player.z,
    );
    gl.uniform1f(uLoc(progs.prop, "uWind"), windStrength);
    gl.uniform1f(uLoc(progs.prop, "uGlowIntensity"), glowInt);
    gl.uniform1f(uLoc(progs.prop, "uWetness"), weatherState.wetness);
    gl.uniform4fv(uLoc(progs.prop, "uProvincePower"), effProv);
    const locPropSubs = uLoc(progs.prop, "uSubsystems");
    if (locPropSubs) gl.uniform4fv(locPropSubs, effSubs);
    gl.uniform4f(
      uLoc(progs.prop, "uPulseWave"),
      pulseWave.x,
      pulseWave.z,
      pulseWave.radius,
      pulseWave.intensity,
    );
    const locPropPCol = uLoc(progs.prop, "uPulseColor");
    if (locPropPCol) gl.uniform3fv(locPropPCol, pulseWaveColor);
    bindTex(progs.prop, 2, "uShadowMap", fbos.shTex);

    const tree3DFade = qCfg.viewRadius * CHUNK_SIZE - 4.0;
    const treeImpMinFade = tree3DFade * 0.72;
    drawPropType(
      meshes.coniferTrunk,
      "conifers",
      visChunks,
      textures.bark.alb,
      textures.bark.nr,
      0,
      tree3DFade,
      0.08,
      0,
      0,
      1,
    );
    drawPropType(
      meshes.decidTrunk,
      "decids",
      visChunks,
      textures.bark.alb,
      textures.bark.nr,
      0,
      tree3DFade,
      0.08,
      0,
      0,
      1,
    );
    if (meshes.fallenLog) {
      drawPropType(
        meshes.fallenLog,
        "fallenLogs",
        visChunks,
        textures.bark.alb,
        textures.bark.nr,
        0,
        110,
        0.0,
        0,
        0,
        1,
      );
    }
    if (meshes.stoneWall) {
      drawPropType(
        meshes.stoneWall,
        "stoneWalls",
        visChunks,
        textures.rock.alb,
        textures.rock.nr,
        0,
        0,
        0.0,
        17,
      );
    }
    if (meshes.pennant) {
      drawPropType(
        meshes.pennant,
        "pennants",
        visChunks,
        textures.rock.alb,
        null,
        0,
        140,
        0.0,
        16,
      );
    }
    drawPropType(
      meshes.snag,
      "snags",
      visChunks,
      textures.bark.alb,
      textures.bark.nr,
      0,
      0,
      0.08,
    );
    drawPropType(
      meshes.driftwood,
      "driftwood",
      visChunks,
      textures.bark.alb,
      textures.bark.nr,
      0,
      0,
      0.0,
    );
    drawPropType(
      meshes.boulder,
      "boulders",
      visChunks,
      textures.rock.alb,
      textures.rock.nr,
      0,
      0,
      0.15,
      8,
    );
    if (skippingStones.length > 0 && meshes.boulder) {
      if (!render._stoneBuf) render._stoneBuf = gl.createBuffer();
      const cnt = Math.min(32, skippingStones.length);
      const arr = new Float32Array(cnt * 8);
      for (let i = 0; i < cnt; i++) {
        const s = skippingStones[i];
        arr[i * 8] = s.x;
        arr[i * 8 + 1] = s.y - 0.03;
        arr[i * 8 + 2] = s.z;
        arr[i * 8 + 3] = 0.11;
        arr[i * 8 + 4] = s.yaw || 0;
        arr[i * 8 + 5] = 0.25;
        arr[i * 8 + 6] = 0.5;
        arr[i * 8 + 7] = 0;
      }
      gl.bindVertexArray(meshes.boulder.vao);
      bindTex(progs.prop, 0, "uAlbTex", textures.rock.alb);
      bindTex(progs.prop, 1, "uNRTex", textures.rock.nr);
      gl.uniform1i(uLoc(progs.prop, "uHasNR"), 1);
      gl.uniform1i(uLoc(progs.prop, "uAlphaTest"), 0);
      gl.uniform1f(uLoc(progs.prop, "uFadeDist"), 0);
      gl.uniform1f(uLoc(progs.prop, "uLeanAmt"), 0);
      gl.uniform1i(uLoc(progs.prop, "uMatType"), 8);
      const locStoneFlora = uLoc(progs.prop, "uPropFlora");
      if (locStoneFlora) gl.uniform1f(locStoneFlora, 0.0);
      gl.bindBuffer(gl.ARRAY_BUFFER, render._stoneBuf);
      gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW);
      bindInstAttribs(render._stoneBuf);
      gl.drawElementsInstanced(
        gl.TRIANGLES,
        meshes.boulder.count,
        gl.UNSIGNED_SHORT,
        0,
        cnt,
      );
    }
    // Sera's Green Marble (on Lighthouse gallery) & Reunited Twin Marbles
    if (meshes.glassMarble) {
      const wgM = getWorldGraph();
      const mInst = [];
      if (!marbleState.hasGreen && wgM.greenMarblePos) {
        const gm = wgM.greenMarblePos;
        mInst.push(gm.x, gm.y, gm.z, 1.0, 0, 0.85, 0.5, 1.0);
      }
      if (marbleState.reunited) {
        const base =
          marbleState.reunionSite === "chalk"
            ? wgM.blueMarblePos
            : wgM.reunionCairnPos;
        if (base) {
          mInst.push(base.x - 0.11, base.y, base.z, 1.0, 0, 0.15, 0.4, 1.0);
          mInst.push(base.x + 0.11, base.y, base.z + 0.04, 1.0, 0, 0.85, 0.5, 1.0);
        }
      }
      if (part2State.unlocked && wgM.lighthouseSocketPos) {
        const sk = wgM.lighthouseSocketPos;
        mInst.push(sk.x - 0.12, sk.y, sk.z, 1.05, 0, 0.15, 0.4, 1.0);
        mInst.push(sk.x + 0.12, sk.y, sk.z + 0.04, 1.05, 0, 0.85, 0.5, 1.0);
      }
      if (mInst.length > 0) {
        if (!render._marbleBuf) render._marbleBuf = gl.createBuffer();
        gl.bindVertexArray(meshes.glassMarble.vao);
        bindTex(progs.prop, 0, "uAlbTex", textures.rock.alb);
        gl.uniform1i(uLoc(progs.prop, "uHasNR"), 0);
        gl.uniform1i(uLoc(progs.prop, "uAlphaTest"), 0);
        gl.uniform1f(uLoc(progs.prop, "uFadeDist"), 0);
        gl.uniform1f(uLoc(progs.prop, "uLeanAmt"), 0);
        gl.uniform1i(uLoc(progs.prop, "uMatType"), 15);
        const locMarbleFlora = uLoc(progs.prop, "uPropFlora");
        if (locMarbleFlora) gl.uniform1f(locMarbleFlora, 0.0);
        gl.bindBuffer(gl.ARRAY_BUFFER, render._marbleBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mInst), gl.DYNAMIC_DRAW);
        bindInstAttribs(render._marbleBuf);
        gl.drawElementsInstanced(
          gl.TRIANGLES,
          meshes.glassMarble.count,
          gl.UNSIGNED_SHORT,
          0,
          mInst.length / 8,
        );
      }
    }
    // Floating White Aster Wind-Petals ([R] directional breeze)
    if (windPetals.length > 0 && meshes.windPetal) {
      if (!render._petalBuf) render._petalBuf = gl.createBuffer();
      const cnt = Math.min(32, windPetals.length);
      const arr = new Float32Array(cnt * 8);
      for (let i = 0; i < cnt; i++) {
        const p = windPetals[i];
        arr[i * 8] = p.x;
        arr[i * 8 + 1] = p.y;
        arr[i * 8 + 2] = p.z;
        arr[i * 8 + 3] = 1.0;
        arr[i * 8 + 4] = p.yaw;
        arr[i * 8 + 5] = 0.2;
        arr[i * 8 + 6] = 0.5;
        arr[i * 8 + 7] = 1.0;
      }
      gl.bindVertexArray(meshes.windPetal.vao);
      bindTex(progs.prop, 0, "uAlbTex", textures.rock.alb);
      gl.uniform1i(uLoc(progs.prop, "uHasNR"), 0);
      gl.uniform1i(uLoc(progs.prop, "uAlphaTest"), 0);
      gl.uniform1f(uLoc(progs.prop, "uFadeDist"), 0);
      gl.uniform1f(uLoc(progs.prop, "uLeanAmt"), 0);
      gl.uniform1i(uLoc(progs.prop, "uMatType"), 15);
      const locPetalFlora = uLoc(progs.prop, "uPropFlora");
      if (locPetalFlora) gl.uniform1f(locPetalFlora, 0.0);
      gl.bindBuffer(gl.ARRAY_BUFFER, render._petalBuf);
      gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW);
      bindInstAttribs(render._petalBuf);
      gl.drawElementsInstanced(
        gl.TRIANGLES,
        meshes.windPetal.count,
        gl.UNSIGNED_SHORT,
        0,
        cnt,
      );
    }
    const drawWildlifeList = (mesh, bufKey, list, matType, fadeDist, getScale, getTint, getAnim, noCull = false) => {
      if (!mesh || !list.length) return;
      if (!render[bufKey]) render[bufKey] = gl.createBuffer();
      const cnt = list.length;
      const arr = new Float32Array(cnt * 8);
      for (let i = 0; i < cnt; i++) {
        const it = list[i];
        arr[i * 8] = it.x;
        arr[i * 8 + 1] = it.y;
        arr[i * 8 + 2] = it.z;
        arr[i * 8 + 3] = getScale(it);
        arr[i * 8 + 4] = it.yaw;
        arr[i * 8 + 5] = getTint(it);
        arr[i * 8 + 6] = it.seed;
        arr[i * 8 + 7] = getAnim(it);
      }
      if (noCull) gl.disable(gl.CULL_FACE);
      gl.bindVertexArray(mesh.vao);
      bindTex(progs.prop, 0, "uAlbTex", textures.rock.alb);
      gl.uniform1i(uLoc(progs.prop, "uHasNR"), 0);
      gl.uniform1i(uLoc(progs.prop, "uAlphaTest"), 0);
      gl.uniform1f(uLoc(progs.prop, "uFadeDist"), fadeDist);
      gl.uniform1f(uLoc(progs.prop, "uMinFadeDist"), 0);
      gl.uniform1f(uLoc(progs.prop, "uLeanAmt"), 0);
      gl.uniform1i(uLoc(progs.prop, "uMatType"), matType);
      const locWFlora = uLoc(progs.prop, "uPropFlora");
      if (locWFlora) gl.uniform1f(locWFlora, 1.0);
      gl.bindBuffer(gl.ARRAY_BUFFER, render[bufKey]);
      gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW);
      bindInstAttribs(render[bufKey]);
      gl.drawElementsInstanced(
        gl.TRIANGLES,
        mesh.count,
        gl.UNSIGNED_SHORT,
        0,
        cnt,
      );
      if (noCull) gl.enable(gl.CULL_FACE);
    };
    drawWildlifeList(
      meshes.hare,
      "_hareBuf",
      wildlifeState.hares,
      18,
      62,
      (h) => (0.88 + h.seed * 0.24) * h.life,
      () => 0.2,
      (h) => (h.state === "idle" ? 0.0 : h.state === "flee" ? 1.0 : 0.55),
    );
    drawWildlifeList(
      meshes.deer,
      "_deerBuf",
      wildlifeState.deer,
      18,
      92,
      (d) => (0.90 + d.seed * 0.20) * d.life,
      () => 0.85,
      (d) => d.gait,
    );
    drawWildlifeList(
      meshes.butterfly,
      "_butterflyBuf",
      wildlifeState.butterflies,
      19,
      32,
      (b) => (0.85 + b.seed * 0.35) * b.life,
      (b) => b.tint,
      (b) => b.flap,
      true,
    );
    drawWildlifeList(
      meshes.dragonfly,
      "_dragonflyBuf",
      wildlifeState.dragonflies,
      19,
      34,
      (d) => (0.90 + d.seed * 0.30) * d.life,
      (d) => d.tint,
      (d) => d.flap,
      true,
    );
    drawPropType(
      meshes.cottageBody,
      "cottages",
      visChunks,
      textures.cottage.alb,
      textures.cottage.nr,
      0,
      0,
      0.0,
      1,
    );
    drawPropType(
      meshes.cottageWin,
      "cottages",
      visChunks,
      textures.cottage.alb,
      null,
      0,
      0,
      0.0,
      2,
    );
    drawPropType(
      meshes.lampPost,
      "lamps",
      visChunks,
      textures.bark.alb,
      textures.bark.nr,
      0,
      0,
      0.0,
    );
    drawPropType(
      meshes.lampGlow,
      "lamps",
      visChunks,
      textures.cottage.alb,
      null,
      0,
      0,
      0.0,
      2,
    );
    drawPropType(
      meshes.campfire,
      "campfires",
      visChunks,
      textures.rock.alb,
      textures.rock.nr,
      0,
      0,
      0.0,
      10,
    );
    drawPropType(
      meshes.waystoneBody,
      "waystones",
      visChunks,
      textures.rock.alb,
      textures.rock.nr,
      0,
      0,
      0.0,
      7,
    );
    drawPropType(
      meshes.waystoneRune,
      "waystones",
      visChunks,
      textures.rock.alb,
      null,
      0,
      0,
      0.0,
      3,
    );
    drawPropType(
      meshes.arborShelter,
      "arbors",
      visChunks,
      textures.cottage.alb,
      textures.cottage.nr,
      0,
      0,
      0.0,
      1,
    );
    drawPropType(
      meshes.weatherStation,
      "weatherStations",
      visChunks,
      textures.cottage.alb,
      textures.cottage.nr,
      0,
      0,
      0.0,
      1,
    );
    drawPropType(
      meshes.windVane,
      "windVanes",
      visChunks,
      textures.rock.alb,
      textures.rock.nr,
      0,
      0,
      0.0,
      13,
    );
    drawPropType(
      meshes.sunMirror,
      "sunMirrors",
      visChunks,
      textures.rock.alb,
      textures.rock.nr,
      0,
      0,
      0.0,
      14,
    );
    drawPropType(
      meshes.glasshouse,
      "glasshouses",
      visChunks,
      textures.cottage.alb,
      textures.cottage.nr,
      0,
      0,
      0.0,
      1,
    );
    if (meshes.cairn) {
      drawPropType(
        meshes.cairn,
        "cairns",
        visChunks,
        textures.rock.alb,
        textures.rock.nr,
        0,
        0,
        0.0,
        8,
      );
    }
    for (const [listKey, meshKey] of FORAGE_DRAW_DEFS) {
      if (meshes[meshKey]) {
        drawPropType(
          meshes[meshKey],
          listKey,
          visChunks,
          textures.rock.alb,
          null,
          0,
          0,
          0.0,
          12,
        );
      }
    }
    drawPropType(
      meshes.aqueductArch,
      "aqueductArches",
      visChunks,
      textures.rock.alb,
      textures.rock.nr,
      0,
      0,
      0.0,
      1,
    );
    drawPropType(
      meshes.signpost,
      "signposts",
      visChunks,
      textures.bark.alb,
      textures.bark.nr,
      0,
      0,
      0.0,
      1,
    );
    drawPropType(
      meshes.chalkWall,
      "chalkWalls",
      visChunks,
      textures.chalkFace,
      textures.rock.nr,
      0,
      0,
      0.0,
      9,
    );
    drawPropType(
      meshes.conduit,
      "conduits",
      visChunks,
      textures.rock.alb,
      textures.rock.nr,
      0,
      0,
      0.0,
      11,
    );
    drawPropType(
      meshes.relayBody,
      "relays",
      visChunks,
      textures.rock.alb,
      textures.rock.nr,
      0,
      0,
      0.0,
      7,
    );
    drawPropType(
      meshes.relayRune,
      "relays",
      visChunks,
      textures.rock.alb,
      null,
      0,
      0,
      0.0,
      3,
    );
    drawPropType(
      meshes.lighthouseBody,
      "lighthouses",
      visChunks,
      textures.rock.alb,
      textures.rock.nr,
      0,
      0,
      0.0,
      4,
    );
    drawPropType(
      meshes.lighthouseLamp,
      "lighthouses",
      visChunks,
      textures.rock.alb,
      null,
      0,
      0,
      0.0,
      5,
    );
    drawPropType(
      meshes.dock,
      "docks",
      visChunks,
      textures.bark.alb,
      textures.bark.nr,
      0,
      0,
      0.0,
      1,
    );

    gl.disable(gl.CULL_FACE);
    if (meshes.boat && boat.initialized) {
      boatInstData[0] = boat.x;
      boatInstData[1] = WATER_LEVEL;
      boatInstData[2] = boat.z;
      boatInstData[3] = 1.05;
      boatInstData[4] = boat.rot;
      boatInstData[5] = 0.0;
      boatInstData[6] = 0.7;
      boatInstData[7] = 0.0;
      gl.bindBuffer(gl.ARRAY_BUFFER, boatInstBuf);
      gl.bufferData(gl.ARRAY_BUFFER, boatInstData, gl.DYNAMIC_DRAW);
      gl.bindVertexArray(meshes.boat.vao);
      bindTex(progs.prop, 0, "uAlbTex", textures.cottage.alb);
      bindTex(progs.prop, 1, "uNRTex", textures.bark.nr);
      gl.uniform1i(uLoc(progs.prop, "uHasNR"), 1);
      gl.uniform1i(uLoc(progs.prop, "uAlphaTest"), 0);
      gl.uniform1f(uLoc(progs.prop, "uFadeDist"), 0);
      gl.uniform1f(uLoc(progs.prop, "uMinFadeDist"), 0);
      gl.uniform1f(uLoc(progs.prop, "uLeanAmt"), 0.0);
      gl.uniform1i(uLoc(progs.prop, "uMatType"), 6);
      const locBoatFlora = uLoc(progs.prop, "uPropFlora");
      if (locBoatFlora) gl.uniform1f(locBoatFlora, 0.0);
      bindInstAttribs(boatInstBuf);
      gl.drawElementsInstanced(
        gl.TRIANGLES,
        meshes.boat.count,
        gl.UNSIGNED_SHORT,
        0,
        1,
      );
    }
    drawPropType(
      meshes.coniferFoliage,
      "conifers",
      visChunks,
      textures.pine,
      null,
      1,
      tree3DFade,
      0.08,
      0,
      0,
      1,
    );
    drawPropType(
      meshes.decidFoliage,
      "decids",
      visChunks,
      textures.leaf,
      null,
      1,
      tree3DFade,
      0.08,
      0,
      0,
      1,
    );
    if (distantForest) {
      if (distantForest.sectors && distantForest.sectors.length) {
        drawDistantForestSectors(
          meshes.coniferImpostor,
          distantForest.sectors,
          true,
          textures.coniferImp,
          treeImpMinFade,
          planes,
        );
        drawDistantForestSectors(
          meshes.decidImpostor,
          distantForest.sectors,
          false,
          textures.decidImp,
          treeImpMinFade,
          planes,
        );
      }
      gl.uniform1f(uLoc(progs.prop, "uMinFadeDist"), 0);
    }
    if (meshes.shrub) {
      drawPropType(
        meshes.shrub,
        "shrubs",
        visChunks,
        textures.leaf,
        null,
        1,
        76,
        0.08,
        0,
        0,
        1,
      );
    }
    if (meshes.reeds) {
      drawPropType(
        meshes.reeds,
        "reeds",
        visChunks,
        textures.grass,
        null,
        0,
        72,
        0.0,
        16,
        0,
        1,
      );
    }
    drawPropType(
      meshes.fern,
      "ferns",
      visChunks,
      textures.fern,
      null,
      1,
      56,
      0.1,
      0,
      0,
      1,
    );
    drawPropType(
      meshes.grass,
      "grasses",
      visChunks,
      textures.grass,
      null,
      1,
      44,
      0.12,
      0,
      0,
      1,
    );
    drawPropType(
      meshes.wildflower,
      "wildflowers",
      visChunks,
      textures.wildflower,
      null,
      1,
      38,
      0.14,
      0,
      0,
      1,
    );

    // 2c-sky. Sky Dome (depth-tested at far plane after opaque terrain & props)
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(progs.sky);
    const invVP = invertM4(vp);
    gl.uniformMatrix4fv(uLoc(progs.sky, "uInvVP"), false, invVP);
    gl.uniform3fv(uLoc(progs.sky, "uSunDir"), sd);
    gl.uniform3fv(uLoc(progs.sky, "uSunCol"), activeRenderAtmo.sunCol);
    gl.uniform3fv(uLoc(progs.sky, "uSkyZenith"), activeRenderAtmo.zenith);
    gl.uniform3fv(uLoc(progs.sky, "uSkyHorizon"), activeRenderAtmo.horizon);
    gl.uniform1f(uLoc(progs.sky, "uTime"), t);
    gl.uniform1f(uLoc(progs.sky, "uCloudCover"), cloudCover);
    gl.uniform1f(uLoc(progs.sky, "uLightning"), weatherState.lightning);
    gl.uniform1f(uLoc(progs.sky, "uAuroraStrength"), auroraStr);
    const locSkyTS = uLoc(progs.sky, "uTrueSight");
    if (locSkyTS) gl.uniform1f(locSkyTS, tsMix);
    gl.bindVertexArray(emptyVAO);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);

    // 2d. Soaring Birds (daylight and dusk only, gradually introduced as hearths/stones awaken)
    const ecoBirdsEff = (storyMode ? wildlifeState.ecoBirds : 1.0) * (1 - tsMix);
    if (sd[1] > 0.05 && ecoBirdsEff > 0.02) {
      const activeBirds = ecoBirdsEff * 24.0 * (1 - weatherState.storm * 0.85);
      const birdCount = Math.min(24, Math.ceil(activeBirds + 1));
      const wT = climNow.wTerraces,
        wG = climNow.wGlade,
        wB = climNow.wBay,
        wS = climNow.wSpires;
      const wSum = wT + wG + wB + wS + 1e-4;
      const birdTint = [
        (wT * 0.95 + wG * 0.58 + wB * 0.92 + wS * 0.24) / wSum,
        (wT * 0.94 + wG * 0.54 + wB * 0.94 + wS * 0.25) / wSum,
        (wT * 0.90 + wG * 0.48 + wB * 0.97 + wS * 0.28) / wSum,
      ];
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      useCamProg(progs.birds, vp, camPos, t);
      gl.uniform1f(uLoc(progs.birds, "uSunY"), sd[1]);
      gl.uniform1f(uLoc(progs.birds, "uActiveBirds"), activeBirds);
      gl.uniform3fv(uLoc(progs.birds, "uRegionTint"), birdTint);
      gl.uniform3fv(uLoc(progs.birds, "uFogCol"), activeRenderAtmo.fog);
      gl.uniform1f(uLoc(progs.birds, "uFogDensity"), effFog);
      gl.bindVertexArray(emptyVAO);
      gl.drawArrays(gl.TRIANGLES, 0, birdCount * 30);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    // 2e. Transparent Water (with Screen-Space Reflections, skipped if no water visible)
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    if (hasVisibleWater) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbos.hdrFBO);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fbos.reflFBO);
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.blitFramebuffer(
        0,
        0,
        canvas.width,
        canvas.height,
        0,
        0,
        canvas.width,
        canvas.height,
        gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT,
        gl.NEAREST,
      );
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.hdrFBO);

      useCamProg(progs.water, vp, camPos, t);
      setAtmoUniforms(progs.water, camPos, sd, effFog, lC, cloudCover);
      gl.uniform1f(uLoc(progs.water, "uRain"), weatherState.rain);
      gl.uniform3f(
        uLoc(progs.water, "uGladeZone"),
        ISLAND.gladeCenter.x,
        ISLAND.gladeCenter.z,
        ISLAND.gladeCenter.r,
      );
      gl.uniform3f(
        uLoc(progs.water, "uBayZone"),
        ISLAND.bayCenter.x,
        ISLAND.bayCenter.z,
        ISLAND.bayCenter.r,
      );
      bindTex(progs.water, 0, "uWaterN", textures.waterN);
      bindTex(progs.water, 1, "uReflCol", fbos.reflCol);
      bindTex(progs.water, 2, "uReflDepth", fbos.reflDepth);
      for (const ch of visChunks) {
        if (!ch.wVAO) continue;
        gl.bindVertexArray(ch.wVAO);
        gl.drawElements(gl.TRIANGLES, gridIdxCount, gl.UNSIGNED_SHORT, 0);
      }
      if (distantSkirt && distantSkirt.wVAO && visSkirtWater.length > 0) {
        gl.bindVertexArray(distantSkirt.wVAO);
        for (let i = 0; i < visSkirtWater.length; i++) {
          const sec = visSkirtWater[i];
          gl.drawElements(
            gl.TRIANGLES,
            sec.wCount,
            gl.UNSIGNED_SHORT,
            sec.wOffset * 2,
          );
        }
      }
    }
    const baseMist =
      smoothstep(0.0, 0.07, sd[1]) *
      (1 - smoothstep(0.18, 0.38, sd[1])) *
      (1 - smoothstep(0.55, 0.9, weatherState.rain));
    const mistStrength = Math.max(
      baseMist,
      climNow.wGlade *
        0.65 *
        smoothstep(0.0, 0.12, sd[1]) *
        (1 - weatherState.rain * 0.7),
      boundaryMist * 0.85,
    );
    if (mistStrength > 0.02) {
      useCamProg(progs.mist, vp, camPos, t);
      setAtmoUniforms(progs.mist, camPos, sd, effFog, lC, cloudCover);
      gl.uniform1f(uLoc(progs.mist, "uMistStrength"), mistStrength);
      gl.bindVertexArray(emptyVAO);
      gl.drawArrays(gl.TRIANGLES, 0, 150);
    }
    if (weatherState.rain > 0.02 || weatherState.snow > 0.02) {
      useCamProg(progs.weather, vp, camPos, t);
      gl.uniform1f(uLoc(progs.weather, "uWind"), windStrength);
      gl.bindVertexArray(emptyVAO);
      if (weatherState.rain > 0.02) {
        gl.uniform1f(uLoc(progs.weather, "uIntensity"), weatherState.rain);
        gl.uniform1i(uLoc(progs.weather, "uMode"), 0);
        gl.drawArrays(gl.LINES, 0, 1800);
      }
      if (weatherState.snow > 0.02) {
        gl.uniform1f(uLoc(progs.weather, "uIntensity"), weatherState.snow);
        gl.uniform1i(uLoc(progs.weather, "uMode"), 1);
        gl.drawArrays(gl.POINTS, 0, 1200);
      }
    }
    const pScale = canvas.height * 0.82;
    if (cC > 0 && tsMix < 0.85) {
      useCamProg(progs.particles, vp, camPos, t);
      gl.uniform1f(uLoc(progs.particles, "uWind"), windStrength);
      gl.uniform1f(uLoc(progs.particles, "uPointScale"), pScale);
      const locPartTS0 = uLoc(progs.particles, "uTrueSight");
      if (locPartTS0) gl.uniform1f(locPartTS0, tsMix);
      gl.uniform4fv(uLoc(progs.particles, "uSources[0]"), chimneyBuf);
      gl.uniform1i(uLoc(progs.particles, "uKind"), 0);
      gl.bindVertexArray(emptyVAO);
      gl.drawArrays(gl.POINTS, 0, cC * 12);
    }
    if (fC > 0) {
      useCamProg(progs.particles, vp, camPos, t);
      gl.uniform1f(uLoc(progs.particles, "uWind"), windStrength);
      gl.uniform1f(uLoc(progs.particles, "uPointScale"), pScale);
      const locPartTS1 = uLoc(progs.particles, "uTrueSight");
      if (locPartTS1) gl.uniform1f(locPartTS1, tsMix);
      gl.uniform4fv(uLoc(progs.particles, "uSources[0]"), fireBuf);
      gl.bindVertexArray(emptyVAO);
      gl.uniform1i(uLoc(progs.particles, "uKind"), 6);
      gl.drawArrays(gl.POINTS, 0, fC * 10);
      gl.uniform1i(uLoc(progs.particles, "uKind"), 1);
      gl.drawArrays(gl.POINTS, 0, fC * 20);
    }
    const autumnStr = 0;
    const spindriftStr =
      smoothstep(52.0, 68.0, player.y) *
      (0.45 + 0.55 * Math.min(1, Math.abs(windStrength)));
    if (autumnStr > 0.02 || spindriftStr > 0.02) {
      useCamProg(progs.particles, vp, camPos, t);
      gl.uniform1f(uLoc(progs.particles, "uWind"), windStrength);
      gl.uniform1f(uLoc(progs.particles, "uPointScale"), pScale);
      const locPartTS2 = uLoc(progs.particles, "uTrueSight");
      if (locPartTS2) gl.uniform1f(locPartTS2, tsMix);
      gl.bindVertexArray(emptyVAO);
      if (autumnStr > 0.02) {
        gl.uniform1f(uLoc(progs.particles, "uStrength"), autumnStr);
        gl.uniform1i(uLoc(progs.particles, "uKind"), 3);
        gl.drawArrays(gl.POINTS, 0, 160);
      }
      if (spindriftStr > 0.02) {
        gl.uniform1f(uLoc(progs.particles, "uStrength"), spindriftStr);
        gl.uniform1i(uLoc(progs.particles, "uKind"), 4);
        gl.drawArrays(gl.POINTS, 0, 240);
      }
    }

    // 2g. Additive Beams, Rising Sparks & Fireflies
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    if (lhC > 0 && isTelemetryOnline()) {
      useCamProg(progs.lighthouseBeam, vp, camPos, t);
      gl.uniform4fv(uLoc(progs.lighthouseBeam, "uLighthouses[0]"), lhBuf);
      gl.uniform1f(
        uLoc(progs.lighthouseBeam, "uStrength"),
        clamp(1.35 - sd[1] * 0.85, 0.45, 1.35),
      );
      gl.bindVertexArray(emptyVAO);
      gl.drawArrays(gl.TRIANGLES, 0, lhC * 12);
    }
    if (bC > 0) {
      useCamProg(progs.beacon, vp, camPos, t);
      gl.uniform4fv(uLoc(progs.beacon, "uBeacons[0]"), beaconBuf);
      gl.uniform4fv(uLoc(progs.beacon, "uBeaconMeta[0]"), beaconMetaBuf);
      gl.bindVertexArray(emptyVAO);
      gl.drawArrays(gl.TRIANGLES, 0, bC * 6);
    }
    const pollenRegion = clamp(
      climNow.wGlade * 1.15 + climNow.wTerraces * 0.72,
      0,
      1,
    );
    const moteStr =
      sd[1] > 0.08 &&
      player.y < 36.0 &&
      pollenRegion > 0.1
        ? smoothstep(0.08, 0.35, sd[1]) *
          (1 - weatherState.storm * 0.8) *
          smoothstep(36.0, 26.0, player.y) *
          pollenRegion *
          (storyMode ? wildlifeState.ecoInsects : 1.0)
        : 0;
    const moteStrEff = Math.max(moteStr, tsMix * 0.65);
    if (fC > 0 || fireflyInt > 0.02 || moteStrEff > 0.02) {
      useCamProg(progs.particles, vp, camPos, t);
      gl.uniform1f(uLoc(progs.particles, "uWind"), windStrength);
      gl.uniform1f(uLoc(progs.particles, "uPointScale"), pScale);
      const locPartTS3 = uLoc(progs.particles, "uTrueSight");
      if (locPartTS3) gl.uniform1f(locPartTS3, tsMix);
      gl.bindVertexArray(emptyVAO);
      if (fC > 0) {
        gl.uniform4fv(uLoc(progs.particles, "uSources[0]"), fireBuf);
        gl.uniform1i(uLoc(progs.particles, "uKind"), 7);
        gl.drawArrays(gl.POINTS, 0, fC * 14);
      }
      if (fireflyInt > 0.02) {
        gl.uniform1f(uLoc(progs.particles, "uStrength"), fireflyInt);
        gl.uniform1i(uLoc(progs.particles, "uKind"), 2);
        gl.drawArrays(gl.POINTS, 0, 200);
      }
      if (moteStrEff > 0.02) {
        gl.uniform1f(uLoc(progs.particles, "uStrength"), moteStrEff);
        gl.uniform1i(uLoc(progs.particles, "uKind"), 5);
        gl.drawArrays(gl.POINTS, 0, 140);
      }
    }
    gl.disable(gl.BLEND);
    gl.depthMask(true);

    // 3. Post-Processing: God Rays, Bloom & Composite
    gl.disable(gl.DEPTH_TEST);
    const hw = Math.max(1, canvas.width >> 1),
      hh = Math.max(1, canvas.height >> 1);
    const qw = Math.max(1, canvas.width >> 2),
      qh = Math.max(1, canvas.height >> 2);

    const sClip = [
      vp[0] * (camPos[0] + sd[0] * 100) +
        vp[4] * (camPos[1] + sd[1] * 100) +
        vp[8] * (camPos[2] + sd[2] * 100) +
        vp[12],
      vp[1] * (camPos[0] + sd[0] * 100) +
        vp[5] * (camPos[1] + sd[1] * 100) +
        vp[9] * (camPos[2] + sd[2] * 100) +
        vp[13],
      vp[3] * (camPos[0] + sd[0] * 100) +
        vp[7] * (camPos[1] + sd[1] * 100) +
        vp[11] * (camPos[2] + sd[2] * 100) +
        vp[15],
    ];
    const sunVis =
      sClip[2] > 0.1
        ? clamp(
            1 - Math.hypot(sClip[0] / sClip[2], sClip[1] / sClip[2]) * 0.45,
            0,
            1,
          )
        : 0;
    const rayStrength = sunVis * (1 - weatherState.storm * 0.7);
    const runRays = rayStrength > 0.005;

    gl.bindVertexArray(emptyVAO);

    // Quarter-Res 8-Sample SSAO + Depth-Aware Blur (auto-skipped under heavy GPU load)
    if (ssaoEnabled) {
      const invProj = invertM4(proj);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.ssaoFBO);
      gl.viewport(0, 0, qw, qh);
      gl.useProgram(progs.ssao);
      bindTex(progs.ssao, 0, "uDepthTex", fbos.hdrDepth);
      gl.uniformMatrix4fv(uLoc(progs.ssao, "uProj"), false, proj);
      gl.uniformMatrix4fv(uLoc(progs.ssao, "uInvProj"), false, invProj);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.ssaoBlurFBO);
      gl.useProgram(progs.ssaoBlur);
      bindTex(progs.ssaoBlur, 0, "uSsaoTex", fbos.ssaoTex);
      bindTex(progs.ssaoBlur, 1, "uDepthTex", fbos.hdrDepth);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    if (runRays) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.rayFBO);
      gl.viewport(0, 0, hw, hh);
      gl.useProgram(progs.godrays);
      bindTex(progs.godrays, 0, "uOccTex", fbos.hdrOcc);
      gl.uniform2f(
        uLoc(progs.godrays, "uSunScreen"),
        (sClip[0] / (sClip[2] || 1)) * 0.5 + 0.5,
        (sClip[1] / (sClip[2] || 1)) * 0.5 + 0.5,
      );
      gl.uniform1f(uLoc(progs.godrays, "uRayStrength"), rayStrength);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.rayBlurFBO);
      gl.useProgram(progs.blur);
      bindTex(progs.blur, 0, "uTex", fbos.rayTex);
      gl.uniform2f(uLoc(progs.blur, "uDir"), 1.5, 1.5);
      gl.uniform1i(uLoc(progs.blur, "uThresh"), 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // Bloom 2-Pass
    gl.useProgram(progs.blur);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.bFBO1);
    gl.viewport(0, 0, qw, qh);
    bindTex(progs.blur, 0, "uTex", fbos.hdrCol);
    gl.uniform2f(uLoc(progs.blur, "uDir"), 1.5, 0.0);
    gl.uniform1i(uLoc(progs.blur, "uThresh"), 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.bFBO2);
    bindTex(progs.blur, 0, "uTex", fbos.bTex1);
    gl.uniform2f(uLoc(progs.blur, "uDir"), 0.0, 1.5);
    gl.uniform1i(uLoc(progs.blur, "uThresh"), 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Final Composite
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(progs.composite);
    bindTex(progs.composite, 0, "uSceneTex", fbos.hdrCol);
    bindTex(progs.composite, 1, "uBloomTex", fbos.bTex2);
    bindTex(progs.composite, 2, "uRayTex", fbos.rayBlurTex);
    bindTex(progs.composite, 3, "uDepthTex", fbos.hdrDepth);
    bindTex(progs.composite, 4, "uSsaoTex", fbos.ssaoBlurTex);
    // Auto-exposure (eye adaptation over ~1.5s)
    const camFwdX = Math.sin(player.yaw) * Math.cos(player.pitch),
      camFwdY = Math.sin(player.pitch),
      camFwdZ = -Math.cos(player.yaw) * Math.cos(player.pitch);
    const sunLook = Math.max(
      0,
      sd[0] * camFwdX + sd[1] * camFwdY + sd[2] * camFwdZ,
    );
    const brightScene =
      (smoothstep(9.0, 14.0, player.y) * 0.6 +
        smoothstep(0.3, 0.9, sunLook) * 0.4) *
      smoothstep(0.0, 0.25, sd[1]);
    const forestShade =
      climNow.moisture > 0.42 && player.y > 1.2 && player.y < 10.0
        ? (1 - sunLook) * 0.75
        : 0;
    const targetExp = clamp(
      currentAtmo.exp * (1.04 - 0.16 * brightScene + 0.14 * forestShade),
      0.72,
      1.48,
    );
    W._adaptedExp =
      (W._adaptedExp ?? targetExp) +
      (targetExp - (W._adaptedExp ?? targetExp)) * Math.min(1, dt * 0.85);
    gl.uniform1f(uLoc(progs.composite, "uExposure"), W._adaptedExp);
    gl.uniform1f(uLoc(progs.composite, "uTime"), t);
    gl.uniform1f(
      uLoc(progs.composite, "uUnderwater"),
      clamp((WATER_LEVEL - player.y) * 2.5, 0, 1),
    );
    gl.uniform1f(uLoc(progs.composite, "uDofAmount"), dofAmount);
    gl.uniform1f(uLoc(progs.composite, "uFocusDist"), focusDist);
    if (sunLook > 0.65 && sd[1] > 0.02) {
      W._sunAdaptation = Math.min(1.0, (W._sunAdaptation ?? 0) + dt * 0.45);
    } else {
      W._sunAdaptation = Math.max(0.0, (W._sunAdaptation ?? 0) - dt * 0.9);
    }
    const sunAdapt = W._sunAdaptation;
    const adaptEase = sunAdapt * sunAdapt * (3.0 - 2.0 * sunAdapt);
    gl.uniform1f(uLoc(progs.composite, "uRayGain"), runRays ? 0.45 : 0.0);
    const sunUvX = sClip[2] > 0.1 ? (sClip[0] / sClip[2]) * 0.5 + 0.5 : -2.0;
    const sunUvY = sClip[2] > 0.1 ? (sClip[1] / sClip[2]) * 0.5 + 0.5 : -2.0;
    gl.uniform2f(uLoc(progs.composite, "uSunUV"), sunUvX, sunUvY);
    gl.uniform1f(
      uLoc(progs.composite, "uSunFlare"),
      sd[1] > 0.02 ? rayStrength * 0.45 * (1.0 - adaptEase * 0.65) : 0.0,
    );
    const locCompSubs = uLoc(progs.composite, "uSubsystems");
    if (locCompSubs) gl.uniform4fv(locCompSubs, effSubs);
    const locPFlash = uLoc(progs.composite, "uPainterFlash");
    if (locPFlash) gl.uniform1f(locPFlash, painterFlash);
    const locCompTS = uLoc(progs.composite, "uTrueSight");
    if (locCompTS) gl.uniform1f(locCompTS, tsMix);
    const locCompPG = uLoc(progs.composite, "uPainterGhost");
    if (locCompPG) gl.uniform1f(locCompPG, painterGhostMix);
    const locSsaoStr = uLoc(progs.composite, "uSsaoStrength");
    if (locSsaoStr) gl.uniform1f(locSsaoStr, ssaoEnabled ? 1.0 : 0.0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    if (capturePhotoNextFrame) {
      capturePhotoNextFrame = false;
      const a = document.createElement("a");
      a.download = `world_${W.seed}_${Date.now()}.png`;
      a.href = canvas.toDataURL("image/png");
      a.click();
      $("flash").style.opacity = "0.75";
      setTimeout(() => ($("flash").style.opacity = "0"), 140);
      playTone(880, 0.05, 0.04, "sine");
      showToast("Postcard Snapshot Saved");
    }
    requestAnimationFrame(render);
  }

  function invertM4(m) {
    const inv = new Float32Array(16);
    inv[0] =
      m[5] * m[10] * m[15] -
      m[5] * m[11] * m[14] -
      m[9] * m[6] * m[15] +
      m[9] * m[7] * m[14] +
      m[13] * m[6] * m[11] -
      m[13] * m[7] * m[10];
    inv[4] =
      -m[4] * m[10] * m[15] +
      m[4] * m[11] * m[14] +
      m[8] * m[6] * m[15] -
      m[8] * m[7] * m[14] -
      m[12] * m[6] * m[11] +
      m[12] * m[7] * m[10];
    inv[8] =
      m[4] * m[9] * m[15] -
      m[4] * m[11] * m[13] -
      m[8] * m[5] * m[15] +
      m[8] * m[7] * m[13] +
      m[12] * m[5] * m[11] -
      m[12] * m[7] * m[9];
    inv[12] =
      -m[4] * m[9] * m[14] +
      m[4] * m[10] * m[13] +
      m[8] * m[5] * m[14] -
      m[8] * m[6] * m[13] -
      m[12] * m[5] * m[10] +
      m[12] * m[6] * m[9];
    inv[1] =
      -m[1] * m[10] * m[15] +
      m[1] * m[11] * m[14] +
      m[9] * m[2] * m[15] -
      m[9] * m[3] * m[14] -
      m[13] * m[2] * m[11] +
      m[13] * m[3] * m[10];
    inv[5] =
      m[0] * m[10] * m[15] -
      m[0] * m[11] * m[14] -
      m[8] * m[2] * m[15] +
      m[8] * m[3] * m[14] +
      m[12] * m[2] * m[11] -
      m[12] * m[3] * m[10];
    inv[9] =
      -m[0] * m[9] * m[15] +
      m[0] * m[11] * m[13] +
      m[8] * m[1] * m[15] -
      m[8] * m[3] * m[13] -
      m[12] * m[1] * m[11] +
      m[12] * m[3] * m[9];
    inv[13] =
      m[0] * m[9] * m[14] -
      m[0] * m[10] * m[13] -
      m[8] * m[1] * m[14] +
      m[8] * m[2] * m[13] +
      m[12] * m[1] * m[10] -
      m[12] * m[2] * m[9];
    inv[2] =
      m[1] * m[6] * m[15] -
      m[1] * m[7] * m[14] -
      m[5] * m[2] * m[15] +
      m[5] * m[3] * m[14] +
      m[13] * m[2] * m[7] -
      m[13] * m[3] * m[6];
    inv[6] =
      -m[0] * m[6] * m[15] +
      m[0] * m[7] * m[14] +
      m[4] * m[2] * m[15] -
      m[4] * m[3] * m[14] -
      m[12] * m[2] * m[7] +
      m[12] * m[3] * m[6];
    inv[10] =
      m[0] * m[5] * m[15] -
      m[0] * m[7] * m[13] -
      m[4] * m[1] * m[15] +
      m[4] * m[3] * m[13] +
      m[12] * m[1] * m[7] -
      m[12] * m[3] * m[5];
    inv[14] =
      -m[0] * m[5] * m[14] +
      m[0] * m[6] * m[13] +
      m[4] * m[1] * m[14] -
      m[4] * m[2] * m[13] -
      m[12] * m[1] * m[6] +
      m[12] * m[2] * m[5];
    inv[3] =
      -m[1] * m[6] * m[11] +
      m[1] * m[7] * m[10] +
      m[5] * m[2] * m[11] -
      m[5] * m[3] * m[10] -
      m[9] * m[2] * m[7] +
      m[9] * m[3] * m[6];
    inv[7] =
      m[0] * m[6] * m[11] -
      m[0] * m[7] * m[10] -
      m[4] * m[2] * m[11] +
      m[4] * m[3] * m[10] +
      m[8] * m[2] * m[7] -
      m[8] * m[3] * m[6];
    inv[11] =
      -m[0] * m[5] * m[11] +
      m[0] * m[7] * m[9] +
      m[4] * m[1] * m[11] -
      m[4] * m[3] * m[9] -
      m[8] * m[1] * m[7] +
      m[8] * m[3] * m[5];
    inv[15] =
      m[0] * m[5] * m[10] -
      m[0] * m[6] * m[9] -
      m[4] * m[1] * m[10] +
      m[4] * m[2] * m[9] +
      m[8] * m[1] * m[6] -
      m[8] * m[2] * m[5];
    let det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
    det = 1.0 / (det || 1);
    for (let i = 0; i < 16; i++) inv[i] *= det;
    return inv;
  }

  // ─── UI & Input Bindings ────────────────────────────────────────────────
  function toggleFlight() {
    if (!player.flying && storyMode && subsystems[3] < 0.5) {
      showToast(
        "Flight is locked — wake the Cloud-Crowned Spires Waystone first",
      );
      return;
    }
    player.flying = !player.flying;
    if (player.flying) {
      if (boat.sailing) {
        boat.sailing = false;
        boat.speed = 0;
        boat.turnVel = 0;
      }
      player.y += 1.2;
    }
    $("flight-btn").classList.toggle("active", player.flying);
    $("t-fly").classList.toggle("active", player.flying);
    showToast(
      player.flying
        ? "Flight Mode Engaged (Space/C to Climb/Dive)"
        : "Walking Mode",
    );
  }
  function toggleLantern() {
    lanternOn = !lanternOn;
    $("lantern-btn").classList.toggle("active", lanternOn);
    $("t-lantern").classList.toggle("active", lanternOn);
    showToast(lanternOn ? "Lantern Lit" : "Lantern Extinguished");
  }
  function toggleTour() {
    tourMode = !tourMode;
    if (tourMode) swoop.active = false;
    else player.vx = player.vy = player.vz = 0;
    $("tour-btn").classList.toggle("cyan-active", tourMode);
    showToast(tourMode ? "Auto Tour Engaged" : "Manual Control");
  }
  function toggleFreeze() {
    timeFrozen = !timeFrozen;
    $("freeze-btn").textContent = timeFrozen
      ? "Time: Frozen (T)"
      : "Time: Live (T)";
    $("freeze-btn").classList.toggle("active", timeFrozen);
    showToast(timeFrozen ? "World Time Frozen" : "World Time Resumed");
  }
  function toggleStoryMode() {
    storyMode = !storyMode;
    visualUnlockedStage = getUnlockedStage();
    boundaryMist = 0.0;
    syncWildlifeEco(true, 0);
    syncSubsystemHUD();
    updateObjectivePill();
    $("story-mode-btn").textContent = storyMode
      ? "Mode: Story"
      : "Mode: Free Explore";
    $("story-mode-btn").classList.toggle("cyan-active", storyMode);
    if (isTelemetryOnline()) drawMinimap(true);
    showToast(
      storyMode
        ? "Story Mode: Explore the island one territory at a time"
        : "Free Explore: Full island open — The Painter's Eye, Compass, Map, Sailboat & Flight enabled",
    );
  }
  function resetWorldSeed(newSeed) {
    try {
      localStorage.removeItem(getSaveKey());
    } catch (_) {}
    const parsed = parseInt(newSeed, 10);
    W.seed = (Number.isFinite(parsed) ? parsed : 4217) & 0x7fffffff;
    $("seed-input").value = W.seed;
    swoop.active = false;
    activeInteract = null;
    resetBoatToMooring();
    $("interact-prompt").classList.remove("show");
    for (const ch of chunks.values()) destroyChunk(ch);
    chunks.clear();
    chunksVersion++;
    destroyDistantSkirt();
    W.clearCaches();
    rebuildDistantForest();
    if (W.uploadPathMaskTex) W.uploadPathMaskTex(gl);
    discoveredWaystones.clear();
    attunedRelays.clear();
    discoveredJournal.clear();
    completedTasks.clear();
    hearthStates.clear();
    unlitChannelPulse = { timer: 0, dur: 2.0, mode: "hearths" };
    conduitAnimDirty = false;
    collectedForage.clear();
    for (const k in satchel) satchel[k] = 0;
    activeTool = "white_aster";
    marbleState.hasBlue = false;
    marbleState.hasGreen = false;
    marbleState.pineEchoSeen = false;
    marbleState.reunited = false;
    marbleState.reunionSite = "cliff";
    part2State.unlocked = false;
    part2State.lensMode = 0;
    trueSightMix = 0.0;
    painterGhostMix = 0.0;
    revealAnimTimer = 0.0;
    mirrorAlign.clear();
    vaneChips.clear();
    buffs.seaGlassTimer = 0;
    buffs.thymeTimer = 0;
    buffs.malachitePulseTimer = 0;
    windPetals.length = 0;
    painterFlash = 0;
    lookBeat.active = false;
    playerCairns.length = 0;
    infusedFires.clear();
    skippingStones.length = 0;
    bestStoneSkips = 0;
    subsystems.fill(0);
    targetSubsystems.fill(0);
    provincePower.fill(0);
    targetProvincePower.fill(0);
    wildlifeState.butterflies.length = 0;
    wildlifeState.dragonflies.length = 0;
    wildlifeState.hares.length = 0;
    wildlifeState.deer.length = 0;
    syncWildlifeEco(true, 0);
    userPickedAtmo = false;
    act2AtmoApplied = false;
    pulseWave.active = false;
    pulseWave.intensity = 0;
    visualUnlockedStage = getUnlockedStage();
    boundaryMist = 0.0;
    if (storyMode) {
      if (player.flying) {
        player.flying = false;
        $("flight-btn").classList.remove("active");
        $("t-fly").classList.remove("active");
      }
      setAtmoPreset("quietMorning", false);
      currentAtmo = JSON.parse(JSON.stringify(ATMOS.quietMorning));
    }
    syncSubsystemHUD();
    updateJournalTelemetry();
    updateObjectivePill();
    renderSatchelBar();
    refreshChalkWallMarble();
    findDrySpawn();
    updateChunks(99, Infinity);
    drawMinimap(true);
    showToast(`World Seed: ${W.seed}`);
  }

  function bindUI() {
    const bindGroup = (sel, onSelect) =>
      document.querySelectorAll(sel).forEach((btn) => {
        btn.onclick = () => {
          document
            .querySelectorAll(sel)
            .forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          onSelect(btn);
        };
      });
    const bindSlider = (id, valId, fmt, onInput) => {
      $(id).oninput = (e) => {
        const v = parseFloat(e.target.value);
        $(valId).textContent = fmt(v);
        onInput(v);
      };
    };

    $("hud-head").onclick = () => {
      const collapsed = $("hud").classList.toggle("collapsed");
      $("hud-toggle").textContent = collapsed ? "+" : "−";
    };
    bindGroup("[data-atmo]", (btn) => {
      dayCycleOn = false;
      $("cycle-btn").textContent = "Day Cycle: Off";
      $("cycle-btn").classList.remove("cyan-active");
      manualSunElev = null;
      $("sun-val").textContent = "Auto";
      setAtmoPreset(btn.dataset.atmo, true);
    });
    $("cycle-btn").onclick = () => {
      dayCycleOn = !dayCycleOn;
      if (dayCycleOn) {
        manualSunElev = null;
        $("sun-val").textContent = "Cycle";
        userPickedAtmo = true;
      }
      $("cycle-btn").textContent = dayCycleOn
        ? "Day Cycle: On"
        : "Day Cycle: Off";
      $("cycle-btn").classList.toggle("cyan-active", dayCycleOn);
    };
    bindGroup("[data-weather]", (btn) => {
      weatherMode = btn.dataset.weather;
    });
    $("audio-btn").onclick = () => {
      initAudio();
      if (audioCtx.state === "suspended") audioCtx.resume();
      audioOn = !audioOn;
      const now = audioCtx ? audioCtx.currentTime : 0;
      if (!audioOn && audioCtx) {
        windGain.gain.setTargetAtTime(0, now, 0.1);
        waterGain.gain.setTargetAtTime(0, now, 0.1);
        fireGain.gain.setTargetAtTime(0, now, 0.1);
        if (compassGain) compassGain.gain.setTargetAtTime(0, now, 0.1);
        if (leavesGain) leavesGain.gain.setTargetAtTime(0, now, 0.1);
        if (musicMasterGain) musicMasterGain.gain.setTargetAtTime(0, now, 0.1);
      } else if (audioOn && audioCtx && musicMasterGain) {
        musicMasterGain.gain.setTargetAtTime(musicOn ? 0.92 : 0.0, now, 0.2);
      }
      $("audio-btn").textContent = audioOn ? "Audio: On" : "Audio: Off";
      $("audio-btn").classList.toggle("cyan-active", audioOn);
    };
    if ($("music-btn")) {
      $("music-btn").onclick = () => {
        ensureAudioStarted();
        musicOn = !musicOn;
        if (audioCtx && musicMasterGain) {
          musicMasterGain.gain.setTargetAtTime(
            musicOn ? 0.92 : 0.0,
            audioCtx.currentTime,
            0.25,
          );
        }
        $("music-btn").textContent = musicOn ? "Music: On" : "Music: Off";
        $("music-btn").classList.toggle("cyan-active", musicOn);
      };
    }

    $("flight-btn").onclick = toggleFlight;
    $("t-fly").onclick = toggleFlight;
    $("lantern-btn").onclick = toggleLantern;
    $("t-lantern").onclick = toggleLantern;
    const tAttune = $("t-attune");
    if (tAttune) {
      tAttune.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        ensureAudioStarted();
        touchInteractHeld = true;
        attuneWaystone();
      });
      const releaseAttune = () => {
        touchInteractHeld = false;
      };
      tAttune.addEventListener("pointerup", releaseAttune);
      tAttune.addEventListener("pointercancel", releaseAttune);
      tAttune.addEventListener("pointerleave", releaseAttune);
    }
    const tJump = $("t-jump");
    if (tJump) {
      tJump.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        ensureAudioStarted();
        touchJumpHeld = true;
      });
      const releaseJump = () => {
        touchJumpHeld = false;
      };
      tJump.addEventListener("pointerup", releaseJump);
      tJump.addEventListener("pointercancel", releaseJump);
      tJump.addEventListener("pointerleave", releaseJump);
    }
    $("swoop-btn").onclick = startSwoopToLandmark;
    $("region-btn").onclick = startSwoopToRegion;
    $("minimap-wrap").onclick = startSwoopToLandmark;
    $("tour-btn").onclick = toggleTour;
    $("journal-btn").onclick = toggleJournal;
    $("story-mode-btn").onclick = toggleStoryMode;
    if ($("tab-journal")) {
      $("tab-journal").onclick = () => {
        journalTab = "journal";
        renderJournal();
      };
    }
    if ($("tab-satchel")) {
      $("tab-satchel").onclick = () => {
        journalTab = "satchel";
        renderJournal();
      };
    }
    $("relic-pill").onclick = toggleJournal;
    $("journal-close").onclick = () => {
      $("journal-modal").classList.remove("open");
      updateControlsPill();
    };
    $("freeze-btn").onclick = toggleFreeze;
    $("photo-btn").onclick = () => {
      capturePhotoNextFrame = true;
    };
    $("lock-btn").onclick = () => {
      controlPrefs.lookMode =
        controlPrefs.lookMode === "lock" ? "drag" : "lock";
      saveControlPrefs();
      syncControlPrefsUI();
      if (controlPrefs.lookMode === "drag") {
        if (document.pointerLockElement) document.exitPointerLock();
        showToast("Drag-to-Look enabled — click and drag to turn");
      } else {
        showToast("Click-to-Look enabled — click the screen to look around (Esc for cursor)");
      }
    };
    bindSlider(
      "sens-slider",
      "sens-val",
      (v) => `${v.toFixed(2)}×`,
      (v) => {
        controlPrefs.sensitivity = clamp(v, 0.35, 2.5);
        saveControlPrefs();
      },
    );
    $("invert-y-btn").onclick = () => {
      controlPrefs.invertY = !controlPrefs.invertY;
      saveControlPrefs();
      syncControlPrefsUI();
    };
    $("head-bob-btn").onclick = () => {
      controlPrefs.headBob = !controlPrefs.headBob;
      saveControlPrefs();
      syncControlPrefsUI();
    };
    syncControlPrefsUI();
    document.addEventListener("pointerlockchange", syncPointerLockState);
    document.addEventListener("pointerlockerror", syncPointerLockState);

    bindSlider(
      "sun-slider",
      "sun-val",
      (v) => `${Math.round(v * 57.3)}°`,
      (v) => {
        dayCycleOn = false;
        $("cycle-btn").textContent = "Day Cycle: Off";
        $("cycle-btn").classList.remove("cyan-active");
        manualSunElev = v;
      },
    );
    bindSlider(
      "fog-slider",
      "fog-val",
      (v) => `${v.toFixed(2)}×`,
      (v) => {
        fogMultiplier = v;
      },
    );
    bindSlider(
      "wind-slider",
      "wind-val",
      (v) => `${v.toFixed(2)}×`,
      (v) => {
        windStrength = v;
      },
    );
    bindSlider(
      "dof-slider",
      "dof-val",
      (v) => (v < 0.02 ? "Off" : `${Math.round(v * 100)}%`),
      (v) => {
        dofAmount = v;
      },
    );
    bindSlider(
      "focus-slider",
      "focus-val",
      (v) => `${Math.round(v)}m`,
      (v) => {
        focusDist = v;
      },
    );
    bindGroup("[data-q]", (btn) => {
      qKey = btn.dataset.q;
      qCfg = QUALITY[qKey];
      adaptiveDpr = Math.min(window.devicePixelRatio || 1, qCfg.maxDpr);
      rebuildShadowFBO(qCfg.shadowSize);
      resizeCanvas();
      for (const ch of chunks.values()) destroyChunk(ch);
      chunks.clear();
      chunksVersion++;
      updateChunks(99, Infinity);
    });
    $("seed-go").onclick = () => resetWorldSeed($("seed-input").value);
    $("seed-rand").onclick = () =>
      resetWorldSeed(Math.floor(1000 + Math.random() * 90000));
    if ($("lens-pill")) $("lens-pill").onclick = toggleLensMode;
    if ($("lens-toggle-btn")) $("lens-toggle-btn").onclick = toggleLensMode;
    if ($("t-lens")) $("t-lens").onclick = toggleLensMode;
    if ($("skip-reveal-btn")) $("skip-reveal-btn").onclick = () => jumpToPart2Playtest(false);
    if ($("skip-part2-btn")) $("skip-part2-btn").onclick = () => jumpToPart2Playtest(true);
    const enterBtn = $("loader-enter-btn");
    if (enterBtn) enterBtn.onclick = dismissLoader;

    window.addEventListener("keydown", (e) => {
      if (!loaderDismissed) {
        if (loaderReady && (e.code === "Enter" || e.code === "Space")) {
          e.preventDefault();
          dismissLoader();
        }
        return;
      }
      if (document.activeElement && document.activeElement.tagName === "INPUT")
        return;
      if (isJournalOpen()) {
        if (e.code === "Escape" || (e.code === "KeyJ" && !e.repeat)) {
          e.preventDefault();
          toggleJournal();
        }
        return;
      }
      if ((e.ctrlKey && e.shiftKey && e.code === "KeyD") || e.code === "F9") {
        e.preventDefault();
        const devOn = document.body.classList.toggle("dev-mode");
        showToast(devOn ? "Developer Controls Unlocked" : "Developer Controls Hidden");
        return;
      }
      ensureAudioStarted();
      if (e.code === "Space" || e.code.startsWith("Arrow")) e.preventDefault();
      keys[e.code] = true;
      if (!e.repeat) {
        if (e.code === "KeyF") toggleFlight();
        else if (e.code === "KeyL") toggleLantern();
        else if (e.code === "KeyE") attuneWaystone();
        else if (e.code === "KeyR") triggerWorldPlay();
        else if (e.code === "KeyQ") cycleActiveTool(1);
        else if (e.code === "KeyO") toggleLensMode();
        else if (e.code === "KeyG") startSwoopToLandmark();
        else if (e.code === "KeyX") startSwoopToRegion();
        else if (e.code === "KeyV") toggleTour();
        else if (e.code === "KeyJ") toggleJournal();
        else if (e.code === "KeyT") toggleFreeze();
        else if (e.code === "KeyP") capturePhotoNextFrame = true;
        else if (e.code === "KeyH") document.body.classList.toggle("hud-hidden");
      }
    });
    window.addEventListener("keyup", (e) => {
      keys[e.code] = false;
    });
    window.addEventListener("blur", () => {
      for (const k in keys) keys[k] = false;
      dragging = false;
      touchInteractHeld = false;
      touchJumpHeld = false;
    });

    canvas.addEventListener("mousedown", (e) => {
      if (!loaderDismissed || isJournalOpen()) return;
      ensureAudioStarted();
      if (
        controlPrefs.lookMode === "lock" &&
        e.button === 0 &&
        document.pointerLockElement !== canvas
      ) {
        requestCanvasPointerLock();
        dragging = true;
        lastMX = e.clientX;
        lastMY = e.clientY;
      } else if (e.button === 0 || e.button === 2) {
        dragging = true;
        lastMX = e.clientX;
        lastMY = e.clientY;
      }
    });
    window.addEventListener("mouseup", () => {
      dragging = false;
    });
    window.addEventListener("mousemove", (e) => {
      if (!loaderDismissed || isJournalOpen()) return;
      const ySign = controlPrefs.invertY ? 1 : -1;
      const prevLook = playerLookRadians;
      if (document.pointerLockElement === canvas) {
        if (wakeUp.active) wakeUp.cancelledPitch = true;
        lookBeat.active = false;
        const dx = clamp(e.movementX || 0, -120, 120);
        const dy = clamp(e.movementY || 0, -120, 120);
        const s = 0.0024 * controlPrefs.sensitivity;
        player.yaw += dx * s;
        player.pitch = clamp(player.pitch + dy * s * ySign, -1.45, 1.45);
        playerLookRadians += Math.hypot(dx, dy) * s;
      } else if (dragging) {
        if (wakeUp.active) wakeUp.cancelledPitch = true;
        lookBeat.active = false;
        const dx = e.clientX - lastMX;
        const dy = e.clientY - lastMY;
        const s = 0.0042 * controlPrefs.sensitivity;
        player.yaw += dx * s;
        player.pitch = clamp(player.pitch + dy * s * ySign, -1.45, 1.45);
        playerLookRadians += Math.hypot(dx, dy) * s;
        lastMX = e.clientX;
        lastMY = e.clientY;
      }
      if (prevLook < 0.7 && playerLookRadians >= 0.7) updateControlsPill();
    });
    canvas.addEventListener(
      "wheel",
      (e) => {
        if (!e.shiftKey) return;
        userFov = clamp(userFov + e.deltaY * 0.03, 32, 90);
      },
      { passive: true },
    );

    const coarsePointer =
      window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
    if (coarsePointer) {
      document.body.classList.add("is-touch");
    }
    if ("ontouchstart" in window || navigator.maxTouchPoints > 0) {
      let stickId = null,
        lookId = null,
        lx = 0,
        ly = 0,
        stickOriginX = 0,
        stickOriginY = 0;
      const stick = $("touch-stick"),
        knob = $("touch-knob");
      const beginStick = (id, cx, cy, centerAtTouch) => {
        stickId = id;
        if (centerAtTouch) {
          stickOriginX = cx;
          stickOriginY = cy;
          stick.classList.add("floating");
          stick.style.left = `${cx - 53}px`;
          stick.style.top = `${cy - 53}px`;
          stick.style.bottom = "auto";
        } else {
          const r = stick.getBoundingClientRect();
          stickOriginX = r.left + r.width * 0.5;
          stickOriginY = r.top + r.height * 0.5;
        }
      };
      const moveStick = (cx, cy) => {
        const dx = clamp((cx - stickOriginX) / 42, -1, 1);
        const dy = clamp((cy - stickOriginY) / 42, -1, 1);
        touchMove.x = dx;
        touchMove.y = dy;
        knob.style.transform = `translate(${dx * 32}px, ${dy * 32}px)`;
      };
      const endStick = (e) => {
        if (e && e.changedTouches) {
          let found = false;
          for (const t of e.changedTouches) {
            if (t.identifier === stickId) found = true;
          }
          if (!found) return;
        }
        stickId = null;
        touchMove.x = 0;
        touchMove.y = 0;
        knob.style.transform = "";
        stick.classList.remove("floating");
        stick.style.left = "";
        stick.style.top = "";
        stick.style.bottom = "";
      };
      stick.addEventListener(
        "touchstart",
        (e) => {
          e.preventDefault();
          ensureAudioStarted();
          if (!document.body.classList.contains("is-touch")) {
            document.body.classList.add("is-touch");
            updateControlsPill();
          }
          if (stickId === null && e.changedTouches.length) {
            const t = e.changedTouches[0];
            beginStick(t.identifier, t.clientX, t.clientY, false);
          }
        },
        { passive: false },
      );
      stick.addEventListener(
        "touchmove",
        (e) => {
          e.preventDefault();
          for (const t of e.changedTouches) {
            if (t.identifier === stickId) moveStick(t.clientX, t.clientY);
          }
        },
        { passive: false },
      );
      stick.addEventListener("touchend", endStick);
      stick.addEventListener("touchcancel", endStick);
      canvas.addEventListener(
        "touchstart",
        (e) => {
          if (!loaderDismissed || isJournalOpen()) return;
          e.preventDefault();
          ensureAudioStarted();
          if (!document.body.classList.contains("is-touch")) {
            document.body.classList.add("is-touch");
            updateControlsPill();
          }
          for (const t of e.changedTouches) {
            if (stickId === null && t.clientX < window.innerWidth * 0.42) {
              beginStick(t.identifier, t.clientX, t.clientY, true);
            } else if (lookId === null) {
              lookId = t.identifier;
              lx = t.clientX;
              ly = t.clientY;
            }
          }
        },
        { passive: false },
      );
      canvas.addEventListener(
        "touchmove",
        (e) => {
          if (!loaderDismissed || isJournalOpen()) return;
          e.preventDefault();
          const ySign = controlPrefs.invertY ? 1 : -1;
          const s = 0.005 * controlPrefs.sensitivity;
          const prevLook = playerLookRadians;
          for (const t of e.changedTouches) {
            if (t.identifier === stickId) {
              moveStick(t.clientX, t.clientY);
            } else if (t.identifier === lookId) {
              if (wakeUp.active) wakeUp.cancelledPitch = true;
              lookBeat.active = false;
              const dx = t.clientX - lx;
              const dy = t.clientY - ly;
              player.yaw += dx * s;
              player.pitch = clamp(player.pitch + dy * s * ySign, -1.45, 1.45);
              playerLookRadians += Math.hypot(dx, dy) * s;
              lx = t.clientX;
              ly = t.clientY;
            }
          }
          if (prevLook < 0.7 && playerLookRadians >= 0.7) updateControlsPill();
        },
        { passive: false },
      );
      const endTouch = (e) => {
        endStick(e);
        for (const t of e.changedTouches) {
          if (t.identifier === lookId) lookId = null;
        }
      };
      canvas.addEventListener("touchend", endTouch);
      canvas.addEventListener("touchcancel", endTouch);
    }

    window.addEventListener("resize", resizeCanvas);
  }

  // ─── Bootstrap ──────────────────────────────────────────────────────────
  let progs = null;
  let loaderReady = false;
  let loaderDismissed = false;
  let hasLoadedSave = false;

  function dismissLoader() {
    if (!loaderReady || loaderDismissed) return;
    loaderDismissed = true;
    ensureAudioStarted();
    const loaderEl = $("loader");
    if (loaderEl) loaderEl.classList.add("done");
    const enterBtn = $("loader-enter-btn");
    if (enterBtn) enterBtn.blur();
    if (!hasLoadedSave) {
      wakeUp.active = true;
      wakeUp.elapsed = 0;
      wakeUp.cancelledPitch = false;
      player.pitch = -0.22;
      playerLookRadians = 0;
      playerMoveMeters = 0;
      scheduleIntroLoreBanner(1200);
    } else {
      player.pitch = -0.04;
      playerLookRadians = 1;
      playerMoveMeters = 5;
    }
    updateControlsPill();
    if (controlPrefs.lookMode === "lock" && !isTouchUIActive()) {
      requestCanvasPointerLock();
    }
  }

  const yieldFrame = () =>
    new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );

  async function bootstrap() {
    const statusEl = $("loader-status");
    const enterBtn = $("loader-enter-btn");
    const setStatus = (msg) => {
      if (statusEl) statusEl.textContent = msg;
    };

    // Stage 1: Procedural textures
    setStatus("Waiting for the frost to lift...");
    await yieldFrame();
    W.generateTextures(gl);

    // Stage 2: Meshes & shaders
    setStatus("Tracing the terrace paths...");
    await yieldFrame();
    W.buildMeshes(gl);
    W.buildShaders(gl);
    progs = W.progs;
    rebuildDistantForest();
    rebuildShadowFBO(qCfg.shadowSize);
    resizeCanvas();

    // Stage 3: Spawn, save restore & initial chunks
    setStatus("Listening to the morning wind...");
    await yieldFrame();
    loadControlPrefs();
    findDrySpawn(false);
    hasLoadedSave = loadProgress();
    updateJournalTelemetry();
    syncSubsystemHUD();
    renderSatchelBar();
    updateChunks(99, Infinity);
    drawMinimap(true);
    bindUI();

    const params = new URLSearchParams(window.location.search);
    if (params.get("part2") === "1") {
      jumpToPart2Playtest(true);
    } else if (params.get("reveal") === "1") {
      jumpToPart2Playtest(false);
    }

    // Render first frame behind the mist before revealing the entry button
    lastTime = performance.now();
    requestAnimationFrame(render);
    await yieldFrame();

    if (enterBtn) {
      enterBtn.textContent = hasLoadedSave
        ? "Continue Journey"
        : "Step Outside";
      enterBtn.disabled = false;
    }
    if (statusEl) statusEl.classList.add("hidden");
    if (enterBtn) enterBtn.classList.add("ready");
    loaderReady = true;
    if (params.get("part2") === "1" || params.get("reveal") === "1") {
      dismissLoader();
    }
  }

  bootstrap();
})();
