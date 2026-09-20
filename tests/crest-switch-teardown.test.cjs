'use strict';

// Regression suite for the Tools-pink inventory-close race.
//
// Each case runs the same script against the buggy mirror (flag-only
// OnPaneEnd, InventoryToolCrestList.cs:143-148) and the fixed mirror
// (applyPaneEndTeardown). The buggy variant must strand post-close
// Show/Fade writes; the fixed variant must emit none while keeping
// normal crest/tool behavior. Paths the manager reset already owns
// (late DoEquip completion) are asserted inert in both.

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { createLifecycle } = require('../crest-switch-guard.js');

// Post-close writes capable of resurrecting branch visibility.
function resurrectionWrites(lc) {
  return lc.postCloseWrites().filter((w) =>
    w.op === 'show' || w.op === 'fadeCrest' || w.op === 'fadeTool' ||
    w.op === 'updateEnabled');
}

function openEquipRed(lc) {
  lc.paneStart();
  assert.equal(lc.equip('Red'), true);
}

// NORMAL RED: switch completes, then close -> no post-close switch writes,
// closed fade values hold.
test('normal red: completed switch + close leaves no post-close writes', () => {
  for (const fixed of [false, true]) {
    const lc = createLifecycle({ fixed });
    openEquipRed(lc);
    assert.equal(lc.startSwitching(), true);
    lc.pump(20);
    lc.stopSwitching(true);
    lc.pump(20);
    lc.paneEnd();
    lc.pump(20);
    assert.deepEqual(resurrectionWrites(lc), [], `fixed=${fixed}`);
    const snap = lc.snapshot();
    assert.equal(snap.crestGroupAlpha, 0);
    assert.equal(snap.toolGroupAlpha, 1);
    assert.equal(snap.seqAlive, false);
  }
});

// MID-SWITCH RED: close while the switch sequence is in flight.
// Buggy strands resurrection writes; fixed cancels everything.
test('mid-switch red: close during switch strands only when buggy', () => {
  const buggy = createLifecycle({ fixed: false });
  openEquipRed(buggy);
  buggy.startSwitching();
  buggy.pump(2);
  buggy.paneEnd();
  buggy.pump(20);
  assert.ok(resurrectionWrites(buggy).length > 0, 'buggy must strand writes');
  assert.equal(buggy.snapshot().seqAlive, false); // coroutine drains...

  const fixed = createLifecycle({ fixed: true });
  openEquipRed(fixed);
  fixed.startSwitching();
  fixed.pump(2);
  fixed.paneEnd();
  const snap = fixed.snapshot();
  assert.equal(snap.seqAlive, false);
  assert.equal(snap.moveAlive, false);
  assert.equal(snap.scrollAlive, false);
  assert.equal(snap.fadePending, 1); // fresh fade-to-closed superseder queued
  assert.equal(snap.queuedPaneEnded, false);
  assert.equal(snap.isSwitchingCrests, false);
  fixed.pump(20);
  assert.deepEqual(resurrectionWrites(fixed), []);
  assert.equal(fixed.snapshot().onlyCurrentEnabled, true);
  assert.equal(fixed.snapshot().crestGroupAlpha, 0);
});

// UPDATE GATE: after close, Update() cannot consume the stale flag
// (paneInput disabled -> early return mirrors cs:174-176).
test('update gate: stale close flag is never consumed after close', () => {
  const buggy = createLifecycle({ fixed: false });
  buggy.paneStart();
  buggy.startSwitching();
  buggy.paneEnd();
  assert.equal(buggy.update(), 'gated');
  assert.equal(buggy.snapshot().queuedPaneEnded, true);
});

// STALE FLAG INERT: even when Update CAN run (reopen), a stale flag with
// EquipState None takes the inert branch (EndSwitchingCrest false, cs:218).
test('stale flag is inert on reopen when no switch is logically active', () => {
  const buggy = createLifecycle({ fixed: false });
  buggy.paneStart();
  buggy.paneEnd(); // sets stale queuedPaneEnded, equipState already None
  buggy.paneStart(); // faithful Setup clears nothing
  assert.equal(buggy.snapshot().queuedPaneEnded, true);
  assert.equal(buggy.update(), 'consumed-stale');
  assert.equal(buggy.snapshot().seqAlive, false);
});

// REPEATED: open/close repeatedly with red equipped -> no stale routine
// survives in the fixed variant; reopen always reconstructs.
test('repeated: no stale coroutine survives repeated open/close', () => {
  const fixed = createLifecycle({ fixed: true });
  for (let i = 0; i < 3; i++) {
    fixed.paneStart();
    fixed.equip('Red');
    if (i % 2 === 0) {
      fixed.startSwitching();
      fixed.pump(1);
    }
    fixed.paneEnd();
    fixed.pump(10);
    const snap = fixed.snapshot();
    assert.equal(snap.seqAlive, false, `iter ${i}`);
    assert.equal(snap.scrollAlive, false, `iter ${i}`);
    assert.deepEqual(resurrectionWrites(fixed), [], `iter ${i}`);
  }
  fixed.paneStart();
  assert.equal(fixed.snapshot().paneActive, true);
});

// REOPEN: buggy strand survives reopen (faithful Setup stops nothing);
// fixed teardown leaves nothing to survive, and switching works again.
test('reopen: strand survives reopen only when buggy', () => {
  const buggy = createLifecycle({ fixed: false });
  buggy.paneStart();
  buggy.equip('Red');
  buggy.startSwitching();
  buggy.pump(1); // sequence still has Show/fadeCrest steps queued
  buggy.paneEnd();
  buggy.paneStart(); // Setup: clears nothing strand-related
  assert.equal(buggy.snapshot().seqAlive, true);
  const before = buggy.writeCount();
  buggy.pump(20); // stranded steps keep landing across reopen
  const newWrites = buggy.writeLog().slice(before);
  assert.equal(buggy.snapshot().seqAlive, false); // drained, but only by running
  assert.ok(newWrites.some((w) => w.includes('show') || w.includes('fadeCrest')));

  const fixed = createLifecycle({ fixed: true });
  fixed.paneStart();
  fixed.equip('Red');
  fixed.startSwitching();
  fixed.pump(1);
  fixed.paneEnd();
  fixed.pump(10);
  fixed.paneStart();
  const snap = fixed.snapshot();
  assert.equal(snap.seqAlive, false);
  assert.equal(snap.currentCrest, snap.savedCrest);
  assert.deepEqual(snap.crestVisible, { crestA: true, crestB: false });
  assert.equal(snap.onlyCurrentEnabled, true);
  assert.equal(fixed.startSwitching(), true);
  fixed.pump(20);
  assert.equal(fixed.update(), 'idle');
  fixed.stopSwitching(true);
  fixed.pump(20);
  assert.deepEqual(resurrectionWrites(fixed), []);
});

// CANCEL-CLOSE REVERT: closing mid-switch without confirming keeps the
// previously equipped crest (matches StopSwitchingCrests(false), cs:506).
test('cancel-close revert: unconfirmed selection reverts to previous crest', () => {
  const fixed = createLifecycle({ fixed: true });
  fixed.paneStart();
  fixed.startSwitching();
  fixed.pump(20); // sequence drains so selection is allowed (cs:580)
  assert.equal(fixed.switchToCrest('crestB'), true);
  assert.equal(fixed.snapshot().currentCrest, 'crestB');
  fixed.paneEnd(); // close without confirming -> revert, no save
  const snap = fixed.snapshot();
  assert.equal(snap.currentCrest, 'crestA');
  assert.equal(snap.savedCrest, 'crestA');
  fixed.pump(10);
  assert.deepEqual(resurrectionWrites(fixed), []);
});

// APPLY RACE: a DoEquip completion landing after close is inert in BOTH
// variants — ApplyCurrentCrest (cs:240-248) is gated by
// manager.EndSwitchingCrest(), and the manager's own OnPaneEnd already forced
// EquipState to None. The manager reset owns this path; no guard needed.
// Pre-close completion still applies normally.
test('apply race: late DoEquip completion is inert with or without the fix', () => {
  for (const fixed of [false, true]) {
    const lc = createLifecycle({ fixed });
    lc.paneStart();
    lc.startSwitching();
    lc.pump(20);
    assert.equal(lc.beginApply(), true);
    lc.paneEnd(); // close while DoEquip in flight
    assert.equal(lc.snapshot().applyPending, true); // animation un-cancellable
    assert.equal(lc.completeApply(), 'inert', `fixed=${fixed}`);
    assert.equal(lc.snapshot().seqAlive, false, `fixed=${fixed}`);
    lc.pump(20);
    assert.deepEqual(resurrectionWrites(lc), [], `fixed=${fixed}`);
  }
  // Control: completion while open still applies and saves the new crest.
  const lc = createLifecycle({ fixed: true });
  lc.paneStart();
  lc.startSwitching();
  lc.pump(20);
  assert.equal(lc.beginApply(), true);
  assert.equal(lc.completeApply(), 'applied');
  assert.equal(lc.snapshot().seqAlive, true); // teardown sequence starts
  lc.pump(20);
  assert.equal(lc.snapshot().savedCrest, lc.snapshot().currentCrest);
});

// TWEEN SUPERSEDE: a fade-in tween in flight at close latches alpha 1
// post-close when buggy; the fresh fade-to-closed latches 0 when fixed.
test('tween supersede: in-flight fade-in resurrects only when buggy', () => {
  const buggy = createLifecycle({ fixed: false });
  buggy.paneStart();
  buggy.startSwitching();
  buggy.pump(5); // fadeCrestStart(value=1) issued, tween in flight
  buggy.paneEnd(); // direct AlphaSelf=0, tween NOT superseded
  buggy.pump(10);
  assert.equal(buggy.snapshot().crestGroupAlpha, 1);

  const fixed = createLifecycle({ fixed: true });
  fixed.paneStart();
  fixed.startSwitching();
  fixed.pump(5);
  fixed.paneEnd(); // fresh FadeCrestGroup(false) supersedes
  fixed.pump(10);
  assert.equal(fixed.snapshot().crestGroupAlpha, 0);
  assert.deepEqual(
    resurrectionWrites(fixed).filter((w) => w.op === 'fadeCrest' && w.value === 1),
    []);
});

// MOVE/SCROLL SILENCE: pumped move/scroll completions after close are
// silent when fixed (routines stopped at teardown).
test('move/scroll: pumped post-close completions are silent when fixed', () => {
  const fixed = createLifecycle({ fixed: true });
  fixed.paneStart();
  fixed.armMove('switchOffset');
  fixed.startSwitching();
  fixed.pump(0);
  fixed.paneEnd();
  assert.equal(fixed.snapshot().moveAlive, false);
  assert.equal(fixed.snapshot().listAtHome, true);
  fixed.pump(10);
  assert.deepEqual(
    fixed.postCloseWrites().filter((w) => w.op === 'move' || w.op === 'scrollMove' || w.op === 'scrollEnd'),
    []);
});

// BLUE/YELLOW: equivalent inventory operations -> behavior unchanged;
// teardown touches only switch machinery, never slot-class presentation.
test('blue/yellow: non-attack slots equip and survive teardown unchanged', () => {
  const fixed = createLifecycle({ fixed: true });
  fixed.paneStart();
  assert.equal(fixed.equip('Blue'), true);
  assert.equal(fixed.equip('Yellow'), true);
  fixed.startSwitching();
  fixed.pump(1);
  fixed.paneEnd();
  fixed.pump(10);
  const snap = fixed.snapshot();
  assert.deepEqual(snap.slots.Blue, { equipped: true, shown: true });
  assert.deepEqual(snap.slots.Yellow, { equipped: true, shown: true });
  assert.deepEqual(resurrectionWrites(fixed), []);
  fixed.paneStart();
  for (const t of ['Red', 'Blue', 'Yellow', 'Skill']) {
    assert.equal(fixed.equip(t), true, t);
  }
});

// NO EQUIP: open/close without changing tools -> nothing strands.
test('no equip: plain open/close is a no-op for both variants', () => {
  for (const fixed of [false, true]) {
    const lc = createLifecycle({ fixed });
    lc.paneStart();
    lc.paneEnd();
    lc.pump(10);
    assert.deepEqual(resurrectionWrites(lc), [], `fixed=${fixed}`);
    assert.equal(lc.snapshot().seqAlive, false);
  }
});

// TEARDOWN COMPLETENESS: fixed paneEnd leaves no live handles or stale flags.
// Arms every cancellable arm first (switch + selection scroll + DoEquip),
// so the assertions prove teardown against a fully-loaded race.
test('teardown leaves no live handles or stale flags', () => {
  const fixed = createLifecycle({ fixed: true });
  fixed.paneStart();
  fixed.startSwitching();
  fixed.pump(20); // drain sequence so selection + apply can arm
  assert.equal(fixed.switchToCrest('crestB'), true);
  assert.equal(fixed.beginApply(), true);
  fixed.pump(0);
  fixed.paneEnd();
  const snap = fixed.snapshot();
  assert.equal(snap.seqAlive, false);
  assert.equal(snap.moveAlive, false);
  assert.equal(snap.scrollAlive, false);
  assert.equal(snap.scrollPending, false);
  assert.equal(snap.queuedPaneEnded, false);
  assert.equal(snap.isSwitchingCrests, false);
  assert.equal(snap.isWaitingForApply, false);
  assert.equal(snap.equipState, 'None');
  // The DoEquip animation itself is un-cancellable and stays armed, but its
  // late callback is manager-gated inert (see apply-race test).
  assert.equal(snap.applyPending, true);
  assert.equal(fixed.completeApply(), 'inert');
});
