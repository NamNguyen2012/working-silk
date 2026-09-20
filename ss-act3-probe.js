// ss-act3-probe.js — minimal READ-ONLY Act3-like world snapshot (SURFACE ordering candidate).
// One command: ssAct3Snapshot(). No timers, no polling, no SendMessage, no save writes,
// no shader/material writes. Reads the current slot via the existing window.ssSave.read()
// decoder only (MEMFS decode, never import/sync). Everything unreachable from JS is
// returned as "UNKNOWN" with a reason — never invented, never defaulted.
(function () {
  "use strict";
  var UNKNOWN = "UNKNOWN";
  // MapZone order mirrors GlobalEnums/MapZone.cs exactly (static reference data, index = enum value).
  var MAP_ZONE = ["NONE", "TEST_AREA", "PATH_OF_BONE", "GREYMOOR", "SHELLWOOD_THICKET",
    "RED_CORAL_GORGE", "CITY_OF_SONG", "THE_SLAB", "GLOOM", "DUSTPENS", "BELLTOWN",
    "HUNTERS_NEST", "BONETOWN", "MOSS_CAVE", "PHARLOOM_BAY", "DOCKS", "WILDS",
    "WEAVER_SHRINE", "BONECHURCH", "MOSSTOWN", "LIBRARY", "CLOVER", "UNDERSTORE",
    "COG_CORE", "PEAK", "DUST_MAZE", "WARD", "HANG", "ARBORIUM", "CRADLE",
    "PILGRIMS_REST", "HALFWAY_HOUSE", "JUDGE_STEPS", "MEMORY", "CRAWLSPACE", "WISP",
    "SWAMP", "ABYSS", "AQUEDUCT", "SURFACE", "FRONT_GATE", "CORAL_CAVERNS"];
  var NO_BRIDGE = "no JS read bridge to C# runtime state " +
    "(unity SendMessage is one-way and this probe never invokes game methods)";
  var root = (typeof window !== "undefined") ? window :
    ((typeof globalThis !== "undefined") ? globalThis : {});
  function isBool(v) { return typeof v === "boolean"; }
  function isNum(v) { return typeof v === "number" && isFinite(v); }
  function isNonEmptyStr(v) { return typeof v === "string" && v.length > 0; }
  function readSavePlayerData() {
    try {
      if (!root.ssSave || typeof root.ssSave.read !== "function") {
        return { ok: false, reason: "window.ssSave.read unavailable (save-tools.js not loaded)" };
      }
      var obj = JSON.parse(root.ssSave.read());
      if (!obj || typeof obj !== "object" || !obj.playerData || typeof obj.playerData !== "object") {
        return { ok: false, reason: "decoded save has no playerData object" };
      }
      return { ok: true, playerData: obj.playerData };
    } catch (e) {
      return { ok: false, reason: "save read/parse failed: " + String((e && e.message) || e) };
    }
  }
  function slotPath() {
    try {
      if (root.ssSave && typeof root.ssSave.list === "function") {
        var paths = root.ssSave.list();
        if (paths && paths.length > 0 && isNonEmptyStr(paths[0])) return paths[0];
      }
    } catch (e) {}
    return UNKNOWN;
  }
  root.ssAct3Snapshot = function () {
    var save = readSavePlayerData();
    var pd = save.ok ? save.playerData : null;
    var respawn = (pd && isNonEmptyStr(pd.respawnScene)) ? pd.respawnScene : null;
    var mz = (pd && isNum(pd.mapZone)) ? pd.mapZone : null;
    var btw = (pd && isBool(pd.blackThreadWorld)) ? pd.blackThreadWorld : null;
    var woke = (pd && isBool(pd.act3_wokeUp)) ? pd.act3_wokeUp : null;
    var snap = {
      ready: false,
      slotPath: slotPath(),
      saveSource: "window.ssSave.read() (MEMFS decode only; no writes, no syncfs)",
      stalenessNote: "save-side values reflect the last save, not guaranteed current runtime " +
        "state; run while the bug is visible, do not reload/change scene first",
      // IDENTITY
      sceneName: (respawn === null) ? UNKNOWN : respawn,
      sceneNameSource: (respawn === null)
        ? "current GameManager.sceneName has no JS read bridge and the save has no respawnScene string"
        : "save-respawnScene-proxy: last bench/death respawn scene from save JSON " +
          "(not guaranteed to be the currently loaded scene)",
      mapZone: (mz === null) ? UNKNOWN : mz,
      mapZoneSource: (mz === null)
        ? "save JSON has no numeric playerData.mapZone"
        : "save playerData.mapZone (exact value preserved; save-time, see stalenessNote)",
      mapZoneName: (mz === null || MAP_ZONE[mz] === undefined) ? UNKNOWN : MAP_ZONE[mz],
      // PROGRESSION (save-side exact values + runtime UNKNOWNs)
      saveBlackThreadWorld: (btw === null) ? UNKNOWN : btw,
      runtimeBlackThreadWorld: UNKNOWN,
      runtimeBlackThreadWorldReason: NO_BRIDGE,
      saveAct3WokeUp: (woke === null) ? UNKNOWN : woke,
      runtimeAct3WokeUp: UNKNOWN,
      runtimeAct3WokeUpReason: NO_BRIDGE,
      // IsAct3IntroQueued = blackThreadWorld && !act3_wokeUp (PlayerData.cs:3118-3128)
      saveIsAct3IntroQueued: (btw === null || woke === null) ? UNKNOWN : (btw && !woke),
      saveIsAct3IntroQueuedDerivation: "blackThreadWorld && !act3_wokeUp per PlayerData.cs:3118-3128",
      runtimeIsAct3IntroQueued: UNKNOWN,
      runtimeIsAct3IntroQueuedReason: NO_BRIDGE,
      // SCENE SETTINGS (selector runs in C# at scene load; effective object not exposed to JS)
      selectedVariant: UNKNOWN,
      selectedVariantReason: "effective SceneDefaultSettings entry is C#-side only; " + NO_BRIDGE,
      // VISUAL STATE (all C#-side; any JS canvas sampling would measure output, not these fields)
      effectiveSaturation: UNKNOWN,
      saturationA: UNKNOWN,
      ambientColorA: UNKNOWN,
      ambientIntensityA: UNKNOWN,
      ambientLight: UNKNOWN,
      heroDesaturation: UNKNOWN,
      visualReason: "GameCameras/SceneColorManager/RenderSettings/Shader globals are C#-side only; " + NO_BRIDGE,
      // OVERRIDES
      isGradeOverridden: UNKNOWN,
      isOverridingMapZoneColorSettings: UNKNOWN,
      gradeOverridePresent: UNKNOWN,
      overrideReason: "CustomSceneManager flags and GradeOverride/appearance-region presence are C#-side only; " + NO_BRIDGE,
      // ACT3 PARTICLES
      act3ParticlesActiveSelf: UNKNOWN,
      act3ParticlesReason: "act3Particles GameObject is not addressable from JS without executing game code; " + NO_BRIDGE
    };
    snap.ready = (snap.sceneName !== UNKNOWN && snap.mapZone !== UNKNOWN &&
      snap.saveBlackThreadWorld !== UNKNOWN);
    return snap;
  };
  try {
    if (root.console && root.console.log) {
      root.console.log("[ss-act3] loaded. Command: ssAct3Snapshot(). Read-only; inert until called.");
    }
  } catch (e) {}
})();
