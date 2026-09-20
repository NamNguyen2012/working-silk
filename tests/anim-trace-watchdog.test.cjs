'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const source = readFileSync(path.join(__dirname, '..', 'anim-trace.js'), 'utf8');

function boot({ withUnity = true, flushing = false, search = '' } = {}) {
  const intervals = [];
  const calls = [];
  const quiet = () => {};
  const console = { log: quiet, info: quiet, warn: quiet, error: quiet, debug: quiet };
  const localStorage = { setItem: quiet, removeItem: quiet };
  const window = {
    addEventListener: quiet,
    localStorage,
    location: { search },
  };
  if (withUnity) {
    window.unityInstance = {
      Module: { __unityIdbfsMount: { mount: { idbPersistState: flushing } } },
      SendMessage(host, method, event) { calls.push([host, method, event]); },
    };
  }
  const context = {
    window,
    console,
    localStorage,
    performance: { now: () => 0 },
    requestAnimationFrame: quiet,
    setInterval(callback, milliseconds) {
      intervals.push({ callback, milliseconds });
      return intervals.length;
    },
    clearInterval: quiet,
    document: { createElement: () => ({ click: quiet }) },
    URL: { createObjectURL: () => 'blob:test' },
    Blob: class Blob {},
    URLSearchParams,
  };
  context.globalThis = context;
  runInNewContext(source, context, { filename: 'anim-trace.js' });
  return { calls, intervals };
}

test('periodic recovery sends FINISHED only to the HUD and two arena wall hosts', () => {
  const runtime = boot();
  for (const interval of runtime.intervals) interval.callback();
  assert.deepEqual(runtime.calls, [
    ['Spool', 'SendEvent', 'FINISHED'],
    ['Crumble Gate', 'SendEvent', 'FINISHED'],
    ['Crumble Gate (1)', 'SendEvent', 'FINISHED'],
  ]);
  assert.deepEqual(runtime.intervals.map(item => item.milliseconds), [2000, 2000]);
});

test('periodic recovery sends nothing while a save is flushing', () => {
  const runtime = boot({ flushing: true });
  for (const interval of runtime.intervals) interval.callback();
  assert.deepEqual(runtime.calls, []);
});

test('periodic recovery is inert before the Unity bridge exists', () => {
  const runtime = boot({ withUnity: false });
  assert.doesNotThrow(() => {
    for (const interval of runtime.intervals) interval.callback();
  });
  assert.deepEqual(runtime.calls, []);
});

test('noarena query disables only the arena wall watchdog', () => {
  const runtime = boot({ search: '?noarena=1' });
  for (const interval of runtime.intervals) interval.callback();

  assert.deepEqual(runtime.calls, [
    ['Spool', 'SendEvent', 'FINISHED'],
  ]);
  assert.deepEqual(runtime.intervals.map(item => item.milliseconds), [2000]);
});
