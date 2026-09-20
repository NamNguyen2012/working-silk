'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const source = readFileSync(path.join(__dirname, '..', 'ss-act3-probe.js'), 'utf8');

function boot(ssSave) {
  const logs = [];
  const sandbox = {
    console: { log(...a) { logs.push(a.join(' ')); } },
    window: {},
  };
  if (ssSave !== undefined) sandbox.window.ssSave = ssSave;
  runInNewContext(source, sandbox);
  return { snap: sandbox.window.ssAct3Snapshot, logs, win: sandbox.window };
}

function mockSave(playerData, paths = ['/idbfs/user1.dat']) {
  const calls = { read: 0, list: 0, import: 0 };
  return {
    calls,
    read() { calls.read++; return JSON.stringify({ playerData, sceneData: {} }); },
    list() { calls.list++; return paths.slice(); },
    import() { calls.import++; throw new Error('must never be called'); },
  };
}

const ACT2_SURFACE = {
  respawnScene: 'Song_Tower',
  mapZone: 39,
  blackThreadWorld: false,
  act3_wokeUp: false,
};

test('command exists and is inert until called', () => {
  const { snap, win } = boot();
  assert.equal(typeof snap, 'function');
  assert.deepEqual(Object.keys(win).sort(), ['ssAct3Snapshot']);
});

test('no timers, polling, messaging, storage, or shader writes in source', () => {
  for (const pat of ['setInterval', 'setTimeout', 'requestAnimationFrame',
    'localStorage', 'sessionStorage', 'indexedDB',
    'encodeSave', '.contents =', 'readPixels', 'toDataURL',
    'addEventListener', 'fetch(', 'XMLHttpRequest']) {
    assert.ok(!source.includes(pat), 'forbidden token present: ' + pat);
  }
  // Shader/material/SendMessage/syncfs may be NAMED in reason/provenance strings,
  // but never invoked or written.
  assert.ok(!/[.\w]SendMessage\s*\(/.test(source), 'must never invoke SendMessage');
  assert.ok(!/syncfs\s*\(/.test(source), 'must never invoke syncfs');
  assert.ok(!/Shader\s*\./.test(source), 'must never touch Shader API');
  assert.ok(!/new\s+Material\s*\(/.test(source), 'must never construct Material');
  assert.ok(!/\.material\b/.test(source), 'must never touch .material');
  assert.ok(!/\.import\s*\(/.test(source), 'must never call ssSave.import');
});

test('Act2 SURFACE save: exact values, SURFACE named, ready', () => {
  const ss = mockSave({ ...ACT2_SURFACE });
  const { snap } = boot(ss);
  const s = snap();
  assert.equal(s.sceneName, 'Song_Tower');
  assert.strictEqual(s.mapZone, 39);
  assert.equal(s.mapZoneName, 'SURFACE');
  assert.strictEqual(s.saveBlackThreadWorld, false);
  assert.strictEqual(s.saveAct3WokeUp, false);
  assert.strictEqual(s.saveIsAct3IntroQueued, false);
  assert.equal(s.ready, true);
});

test('booleans preserved exactly (no truthiness coercion)', () => {
  const ss = mockSave({ respawnScene: 'X', mapZone: 2, blackThreadWorld: true, act3_wokeUp: true });
  const s = boot(ss).snap();
  assert.strictEqual(s.saveBlackThreadWorld, true);
  assert.strictEqual(s.saveAct3WokeUp, true);
  assert.strictEqual(s.saveIsAct3IntroQueued, false);
  const ss2 = mockSave({ respawnScene: 'X', mapZone: 2, blackThreadWorld: true, act3_wokeUp: false });
  assert.strictEqual(boot(ss2).snap().saveIsAct3IntroQueued, true);
});

test('mapZone 0 stays 0/NONE (falsy-but-valid)', () => {
  const ss = mockSave({ respawnScene: 'Tut_01', mapZone: 0, blackThreadWorld: false, act3_wokeUp: false });
  const s = boot(ss).snap();
  assert.strictEqual(s.mapZone, 0);
  assert.equal(s.mapZoneName, 'NONE');
  assert.equal(s.ready, true);
});

test('out-of-range mapZone keeps number, name UNKNOWN', () => {
  const ss = mockSave({ respawnScene: 'X', mapZone: 99, blackThreadWorld: false, act3_wokeUp: false });
  const s = boot(ss).snap();
  assert.strictEqual(s.mapZone, 99);
  assert.equal(s.mapZoneName, 'UNKNOWN');
});

test('runtime/C# fields are UNKNOWN with reasons, never false/zero', () => {
  const s = boot(mockSave({ ...ACT2_SURFACE })).snap();
  for (const f of ['runtimeBlackThreadWorld', 'runtimeAct3WokeUp', 'runtimeIsAct3IntroQueued',
    'selectedVariant', 'effectiveSaturation', 'saturationA', 'ambientColorA',
    'ambientIntensityA', 'ambientLight', 'heroDesaturation', 'isGradeOverridden',
    'isOverridingMapZoneColorSettings', 'gradeOverridePresent', 'act3ParticlesActiveSelf']) {
    assert.equal(s[f], 'UNKNOWN', f);
  }
  assert.ok(s.runtimeBlackThreadWorldReason.length > 0);
  assert.ok(s.visualReason.length > 0);
});

test('missing bridge: all UNKNOWN, ready false, no throw', () => {
  const s = boot().snap();
  assert.equal(s.sceneName, 'UNKNOWN');
  assert.equal(s.mapZone, 'UNKNOWN');
  assert.equal(s.saveBlackThreadWorld, 'UNKNOWN');
  assert.equal(s.ready, false);
});

test('missing playerData / malformed JSON: UNKNOWN, no throw', () => {
  const bad = { read() { return JSON.stringify({ sceneData: {} }); }, list() { return []; } };
  const s = boot(bad).snap();
  assert.equal(s.mapZone, 'UNKNOWN');
  assert.equal(s.ready, false);
  const broken = { read() { throw new Error('no slot'); }, list() { throw new Error('no slot'); } };
  const s2 = boot(broken).snap();
  assert.equal(s2.sceneName, 'UNKNOWN');
  assert.equal(s2.slotPath, 'UNKNOWN');
  assert.equal(s2.ready, false);
});

test('repeated calls identical and write-free', () => {
  const ss = mockSave({ ...ACT2_SURFACE });
  const { snap } = boot(ss);
  const a = snap();
  const b = snap();
  assert.deepEqual(a, b);
  assert.equal(ss.calls.import, 0);
  assert.equal(ss.calls.read, 2);
});
