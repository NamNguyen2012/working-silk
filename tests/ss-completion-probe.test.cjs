"use strict";
// tests/ss-completion-probe.test.cjs — bounded L3-vs-L6 probe: isolation,
// refusal, exactly-once, no-automation guarantees. No gameplay, no timers.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

const source = readFileSync(path.join(__dirname, "..", "ss-completion-probe.js"), "utf8");
const N = 32;

function boot({ withUnity = true, flushing = false, pixels = null, shotUrl = null } = {}) {
  const calls = [];
  const timers = [];
  let pix = pixels || new Array(N * N * 4).fill(7);
  let url = shotUrl || ("data:image/png;base64," + "x".repeat(200));
  const quiet = () => {};
  const errLines = [];
  const fakeConsole = {
    log: quiet, info: quiet, warn: quiet, debug: quiet,
    error: function () { errLines.push(Array.prototype.join.call(arguments, " ")); },
  };
  const ctx2d = { drawImage: quiet, getImageData: () => ({ data: pix }) };
  const fakeCanvas = { toDataURL: () => url };
  const scratch = { width: 0, height: 0, getContext: () => ctx2d };
  const document = {
    querySelector: (sel) => (sel === "#unity-canvas" ? fakeCanvas : null),
    createElement: () => scratch,
  };
  function FakeImage() {}
  Object.defineProperty(FakeImage.prototype, "src", {
    set(v) { this._src = v; if (this.onload) this.onload(); },
    get() { return this._src; },
  });
  const window = {};
  if (withUnity) {
    window.unityInstance = {
      Module: { __unityIdbfsMount: { mount: { idbPersistState: flushing } } },
      SendMessage(host, method, event) { calls.push([host, method, event]); },
    };
  }
  const context = {
    window, console: fakeConsole, document, Image: FakeImage,
    performance: { now: () => 0 },
    setInterval: (cb, ms) => { timers.push(["interval", ms]); return timers.length; },
    setTimeout: (cb, ms) => { timers.push(["timeout", ms]); return timers.length; },
    clearInterval: quiet, clearTimeout: quiet,
    Promise, URLSearchParams,
  };
  context.globalThis = context;
  runInNewContext(source, context, { filename: "ss-completion-probe.js" });
  return {
    calls, timers, errLines, window,
    berror() { return fakeConsole.error.apply(fakeConsole, arguments); },
    setPixels(p) { pix = p; },
    setUrl(u) { url = u; },
    probe: (h) => window.ssCompletionProbe(h),
    again: () => window.ssCompletionProbeAgain(),
    finish: () => window.ssCompletionFinish(),
    events: () => window.ssCompletionEvents(),
  };
}

test("load defines commands and arms zero timers", () => {
  const r = boot();
  for (const k of ["ssCompletionProbe", "ssCompletionProbeAgain", "ssCompletionFinish", "ssCompletionEvents"]) {
    assert.equal(typeof r.window[k], "function", k);
  }
  assert.deepEqual(r.timers, []);
});

test("finish refuses with no sample pair and sends nothing", () => {
  const r = boot();
  const out = r.finish();
  assert.equal(out.status, "refused");
  assert.equal(out.reason, "no-sample-pair");
  assert.deepEqual(r.calls, []);
});

test("again refuses with no prior sample", async () => {
  const r = boot();
  const out = await r.again();
  assert.equal(out.error, "no-prior-sample");
  assert.deepEqual(r.calls, []);
});

test("identical frames classify SAME (frozen presentation)", async () => {
  const r = boot();
  await r.probe();
  const out = await r.again();
  assert.equal(out.classification.cls, "SAME");
  assert.deepEqual(r.calls, []);
});

test("moved pixels classify CHANGED", async () => {
  const r = boot();
  await r.probe();
  r.setPixels(new Array(N * N * 4).fill(200));
  const out = await r.again();
  assert.equal(out.classification.cls, "CHANGED");
  assert.deepEqual(r.calls, []);
});

test("finish sends exactly one targeted FINISHED after a SAME pair", async () => {
  const r = boot();
  await r.probe();
  await r.again();
  const out = r.finish();
  assert.equal(out.status, "sent");
  assert.deepEqual(r.calls, [["Silk Spool UI", "SendEvent", "FINISHED"]]);
});

test("second finish without a fresh pair is refused (exactly-once per episode)", async () => {
  const r = boot();
  await r.probe();
  await r.again();
  assert.equal(r.finish().status, "sent");
  const out = r.finish();
  assert.equal(out.status, "refused");
  assert.equal(out.reason, "already-sent-await-reprobe");
  assert.equal(r.calls.length, 1);
});

test("fresh stuck pair re-arms exactly one more send", async () => {
  const r = boot();
  await r.probe();
  await r.again();
  r.finish();
  await r.again();
  const out = r.finish();
  assert.equal(out.status, "sent");
  assert.equal(r.calls.length, 2);
  assert.ok(r.calls.every((c) => c[0] === "Silk Spool UI" && c[1] === "SendEvent" && c[2] === "FINISHED"));
});

test("control host is read-only: finish refuses, observation works", async () => {
  const r = boot();
  await r.probe("Spool");
  const pair = await r.again();
  assert.equal(pair.classification.cls, "SAME");
  assert.equal(pair.sample.host, "Spool");
  const out = r.finish();
  assert.equal(out.status, "refused");
  assert.equal(out.reason, "control-host-readonly");
  assert.deepEqual(r.calls, []);
});

test("CHANGED pair refuses finish as not-stuck", async () => {
  const r = boot();
  await r.probe();
  r.setPixels(new Array(N * N * 4).fill(200));
  await r.again();
  const out = r.finish();
  assert.equal(out.status, "refused");
  assert.equal(out.reason, "not-stuck");
  assert.deepEqual(r.calls, []);
});

test("finish refuses while a save is flushing", async () => {
  const r = boot({ flushing: true });
  await r.probe();
  await r.again();
  const out = r.finish();
  assert.equal(out.status, "refused");
  assert.equal(out.reason, "save-flushing");
  assert.deepEqual(r.calls, []);
});

test("finish refuses with no Unity bridge", async () => {
  const r = boot({ withUnity: false });
  await r.probe();
  await r.again();
  const out = r.finish();
  assert.equal(out.status, "refused");
  assert.equal(out.reason, "no-bridge");
});

test("engine SendMessage miss is tapped, unrelated errors ignored", async () => {
  const r = boot();
  await r.probe(); // arms the console tap
  r.berror("SendMessage: target Silk Spool UI object not found!");
  r.berror("some unrelated engine warning");
  const notes = r.events().filter((e) => e.kind === "engine-note");
  assert.equal(notes.length, 1);
  assert.ok(notes[0].text.indexOf("Silk Spool UI") >= 0);
});

test("samples honestly report delegate non-inspectability", async () => {
  const r = boot();
  const s = await r.probe();
  assert.equal(s.delegateInspectable, false);
  assert.ok(s.delegateNote.length > 10);
});

test("missing canvas yields UNKNOWN, never a false stuck verdict", async () => {
  const r = boot({ shotUrl: "tiny" });
  await r.probe();
  const out = await r.again();
  assert.equal(out.classification.cls, "UNKNOWN");
  const fin = r.finish();
  assert.equal(fin.status, "refused");
  assert.equal(fin.reason, "not-stuck");
});

test("probe source stays isolated: no foreign hosts, timers, or save/playerdata paths", () => {
  for (const banned of ["Crumble Gate", "setInterval", "setTimeout", "PlayerData",
      "Widow", "Crest", "Pink", "localStorage", "indexedDB"]) {
    assert.equal(source.indexOf(banned), -1, "banned token: " + banned);
  }
  assert.ok(source.indexOf("Silk Spool UI") >= 0, "isolated target present");
  assert.ok(source.indexOf("ssSpoolWatchdog(false)") >= 0, "temp-disable hint present");
});

test("event ring only ever contains probe-scoped entries", async () => {
  const r = boot();
  await r.probe();
  await r.again();
  r.finish();
  const kinds = r.events().map((e) => e.kind).sort();
  assert.ok(kinds.length > 0);
  for (const k of kinds) {
    assert.ok(["sample", "finish-sent", "finish-refused", "engine-note"].indexOf(k) >= 0, k);
  }
  assert.ok(r.events().length <= 20, "ring bounded");
});