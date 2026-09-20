// crest-switch-guard.js — executable lifecycle mirror for the Tools-pink close race.
//
// Mirrors InventoryToolCrestList (InventoryToolCrestList.cs) + the Tools-pane
// half of InventoryItemToolManager.OnPaneEnd (InventoryItemToolManager.cs:303-327)
// as a deterministic, timer-free state machine so the close/switch race can be
// regression-tested in Node. Coroutines AND fade tweens are explicit step
// queues advanced by pump(); there are no timers, no DOM access, no pixels,
// no color detection.
//
// PATCH POINT (authoritative C# location this mirrors):
//   1. InventoryToolCrestList.Awake(), pane.OnPaneEnd delegate (cs:143-148).
//      Buggy: three flags only; crestSwitchSequenceRoutine /
//      crestSwitchMoveRoutine / scrollRoutine survive close, and Update()'s
//      queuedPaneEnded consumer (cs:211-238) is gated off by the Update
//      early-return (cs:174-176, paneInput disabled after close), so the
//      in-flight ModeSwitchSequence keeps issuing Show/Fade writes post-close.
//   2. InventoryToolCrestList.ApplyCurrentCrest (cs:240-248): checked and
//      cleared — its completion is gated by manager.EndSwitchingCrest(), and
//      the manager's own OnPaneEnd already forced EquipState to None at
//      close, so a late DoEquip callback is inert with no guard needed.
//      The mirror proves this (both variants return 'inert' post-close).
//
// Fixed behavior (sole patch point: the OnPaneEnd delegate, cs:143-148):
//   - applyPaneEndTeardown: stop all three routines, null handles, complete a
//     pending scroll end, revert an unconfirmed crest selection (matches the
//     cancel-close revert of StopSwitchingCrests(false), cs:506, minus the new
//     coroutine/audio/save-write), clear all switch flags, hide non-current
//     crests instantly + UpdateEnabledCrests(false) (mirrors Setup cs:325-331),
//     restore list home, and re-issue manager.FadeCrestGroup(false) so a fresh
//     fade-to-closed supersedes any in-flight fade-in tween. Starts no
//     coroutine; post-close tween completions can only latch closed values
//     (the stale tween started pre-close with the same duration, so the fresh
//     one completes last even under queue-instead-of-kill semantics).
// Reopen reconstructs via Setup() (OnPaneStart, cs:149,302-337), mirrored
// faithfully in paneStart(): real Setup() does NOT reset switch flags or stop
// seq/move routines, so the mirror does not either.
//
// This module is inert when loaded in a browser (no top-level side effects,
// no timers, no SendMessage); it exports pure logic for tests.
(function () {
  'use strict';

  // Slot classes on a crest. Red/Skill tools equip only into Attack slots;
  // Blue->Explore, Yellow->Defend. Tracked so tests prove non-attack
  // behavior is unchanged by teardown (teardown never touches slots).
  const SLOT_CLASS = {
    Red: 'Attack',
    Skill: 'Attack',
    Blue: 'Explore',
    Yellow: 'Defend',
  };

  function makeRoutine(steps) {
    return { steps: steps.slice(), alive: true };
  }

  // Visible-write script for ModeSwitchSequence(isSwitching) (cs:519-563).
  function sequenceSteps(isSwitching, current, unlocked) {
    const others = unlocked.filter((c) => c !== current);
    if (isSwitching) {
      return [
        { op: 'wait', what: 'fadeToolOut' },
        { op: 'refresh' },
        { op: 'move', to: 'switchOffset' },
        ...others.map((c) => ({ op: 'show', crest: c, value: true })),
        { op: 'fadeCrest', value: true },
      ];
    }
    return [
      { op: 'fadeCrest', value: false },
      ...others.map((c) => ({ op: 'show', crest: c, value: false })),
      { op: 'wait', what: 'hideTime' },
      { op: 'updateEnabled', value: false },
      { op: 'getEquipped' },
      { op: 'move', to: 'home' },
      { op: 'fadeTool', value: true },
      { op: 'refresh' },
    ];
  }

  function createLifecycle(options) {
    const fixed = !!(options && options.fixed);
    const state = {
      fixed,
      paneActive: false,
      paneInputEnabled: false,
      isBlocked: false,
      actionsBlocked: false,
      equipState: 'None', // manager.EquipState mirror (None|SwitchCrest)
      // --- InventoryToolCrestList fields (cs:85-107) ---
      isSwitchingCrests: false,
      isWaitingForApply: false,
      applyPending: false, // DoEquip in flight (cs:226-232)
      queuedPaneEnded: false,
      previousEquippedCrest: null,
      currentCrest: 'crestA',
      savedCrest: 'crestA', // playerData.CurrentCrestID mirror
      unlocked: ['crestA', 'crestB'],
      seqRoutine: null,
      moveRoutine: null,
      scrollRoutine: null,
      onScrollEnd: null,
      listAtHome: true,
      scrollParentAtTarget: true,
      // --- presentation/fade state ---
      crestsOnlyCurrentEnabled: true,
      crestVisible: { crestA: true, crestB: false },
      crestGroupAlpha: 0,
      toolGroupAlpha: 1,
      fadeTweens: [], // {target:'crest'|'tool', value, ticksLeft, alive}
      slots: { Red: null, Blue: null, Yellow: null, Skill: null },
      writes: [], // {afterClose, op, ...}
    };

    function log(op) {
      state.writes.push(Object.assign({ afterClose: !state.paneActive }, op));
    }

    function stopRoutine(handle) {
      if (handle) handle.alive = false;
      return null;
    }

    function killFadeTweens(target) {
      state.fadeTweens.forEach((t) => {
        if (t.target === target) t.alive = false;
      });
    }

    function startFade(target, value, ticks) {
      // Mirrors NestedFadeGroup.FadeTo: a fresh fade supersedes in-flight
      // tweens on the same target.
      killFadeTweens(target);
      state.fadeTweens.push({ target, value, ticksLeft: ticks, alive: true });
      log({ op: target === 'crest' ? 'fadeCrestStart' : 'fadeToolStart', value });
    }

    // --- user/inventory operations ---------------------------------------

    function paneStart() {
      // Faithful mirror of Setup() (cs:302-337): reconstructs selection
      // display from the SAVED crest, stops the scroll routine, and hides
      // non-current crests. Deliberately does NOT reset switch flags and
      // does NOT stop seq/move routines (real Setup touches neither).
      state.paneActive = true;
      state.paneInputEnabled = true;
      state.currentCrest = state.savedCrest;
      state.scrollRoutine = stopRoutine(state.scrollRoutine);
      if (state.onScrollEnd) {
        const end = state.onScrollEnd;
        state.onScrollEnd = null;
        end();
      }
      state.listAtHome = true;
      state.scrollParentAtTarget = true;
      state.unlocked.forEach((c) => {
        state.crestVisible[c] = (c === state.currentCrest);
      });
      state.crestsOnlyCurrentEnabled = true;
      log({ op: 'setup' });
    }

    function startSwitching() {
      // Mirrors manager.BeginSwitchingCrest (cs:889-899) + crestList
      // StartSwitchingCrests (cs:475-494).
      if (!state.paneActive || state.equipState !== 'None') return false;
      state.equipState = 'SwitchCrest';
      state.isSwitchingCrests = true;
      state.previousEquippedCrest = state.currentCrest;
      state.crestsOnlyCurrentEnabled = false;
      log({ op: 'updateEnabled', value: true });
      state.seqRoutine = stopRoutine(state.seqRoutine);
      state.seqRoutine = makeRoutine(
        sequenceSteps(true, state.currentCrest, state.unlocked)
      );
      return true;
    }

    function switchToCrest(name) {
      // Mirrors SwitchSelectedCrest (cs:578-597): blocked while a sequence
      // routine runs (cs:580); selection is unsaved (doSave:false, cs:595).
      if (!state.isSwitchingCrests || state.seqRoutine) return false;
      if (!state.unlocked.includes(name)) return false;
      state.currentCrest = name;
      state.unlocked.forEach((c) => {
        state.crestVisible[c] = (c === name);
      });
      log({ op: 'select', crest: name });
      state.scrollRoutine = stopRoutine(state.scrollRoutine);
      state.scrollRoutine = makeRoutine([{ op: 'scrollMove' }]);
      state.scrollParentAtTarget = false;
      state.onScrollEnd = () => {
        state.scrollParentAtTarget = true;
        log({ op: 'scrollEnd' });
      };
      return true;
    }

    function beginApply() {
      // Mirrors Update cs:223-233: confirm path sets isWaitingForApply and
      // calls CurrentCrest.DoEquip(ApplyCurrentCrest) (cs:228).
      if (!state.isSwitchingCrests) return false;
      state.isWaitingForApply = true;
      state.applyPending = true;
      log({ op: 'doEquipStart' });
      return true;
    }

    function completeApply() {
      // Mirrors ApplyCurrentCrest (cs:240-248): the DoEquip animation always
      // calls back once armed, even after close. The completion is gated by
      // manager.EndSwitchingCrest(), which returns false unless EquipState is
      // SwitchCrest; the manager's own OnPaneEnd (cs:303-327) already forced
      // EquipState to None at close, so a late callback is INERT in both
      // variants (no new sequence). This path needs no guard; the manager
      // reset owns it.
      if (!state.applyPending) return 'none';
      state.applyPending = false;
      state.isWaitingForApply = false;
      if (state.equipState !== 'SwitchCrest') {
        log({ op: 'applyInert' });
        return 'inert';
      }
      // StopSwitchingCrests(keepNewSelection:true) (cs:500-516): keep the
      // new crest, save it, start ModeSwitchSequence(false).
      state.savedCrest = state.currentCrest;
      state.isSwitchingCrests = false;
      state.previousEquippedCrest = null;
      state.equipState = 'None';
      state.seqRoutine = stopRoutine(state.seqRoutine);
      state.seqRoutine = makeRoutine(
        sequenceSteps(false, state.currentCrest, state.unlocked)
      );
      log({ op: 'applyDone', crest: state.currentCrest });
      return 'applied';
    }

    function stopSwitching(keepNewSelection) {
      // Mirrors StopSwitchingCrests (cs:496-517), minus audio (cs:507):
      // close/revert path only; the coroutine it starts is modeled.
      if (state.isSwitchingCrests) {
        if (keepNewSelection) {
          state.savedCrest = state.currentCrest;
        } else {
          state.currentCrest = state.previousEquippedCrest || state.currentCrest;
        }
      }
      state.isSwitchingCrests = false;
      state.previousEquippedCrest = null;
      if (state.equipState === 'SwitchCrest') state.equipState = 'None';
      state.seqRoutine = stopRoutine(state.seqRoutine);
      state.seqRoutine = makeRoutine(
        sequenceSteps(false, state.currentCrest, state.unlocked)
      );
    }

    function equip(type) {
      if (!SLOT_CLASS[type]) return false;
      state.slots[type] = { equipped: true, shown: true };
      log({ op: 'equip', toolType: type, slotClass: SLOT_CLASS[type] });
      return true;
    }

    // --- close path -------------------------------------------------------

    function managerPaneEnd() {
      // Mirrors InventoryItemToolManager pane.OnPaneEnd (cs:303-327):
      // tweenTool.Cancel + HideEquipMsgsInstant + EndSwitchingCrest
      // (EquipState None) + closed fade values (direct sets, kill nothing).
      if (state.equipState === 'SwitchCrest') state.equipState = 'None';
      state.crestGroupAlpha = 0;
      state.toolGroupAlpha = 1;
      log({ op: 'managerTeardown' });
    }

    function buggyCrestListPaneEnd() {
      // Verbatim mirror of InventoryToolCrestList.cs:143-148.
      state.queuedPaneEnded = true;
      state.isSwitchingCrests = false;
      state.isWaitingForApply = false;
    }

    function applyPaneEndTeardown() {
      // THE FIX (mirrors the C# patch at cs:143-148).
      const wasSwitching = state.isSwitchingCrests;
      const revertTo = state.previousEquippedCrest;
      state.seqRoutine = stopRoutine(state.seqRoutine);
      state.moveRoutine = stopRoutine(state.moveRoutine);
      state.scrollRoutine = stopRoutine(state.scrollRoutine);
      // A pending DoEquip animation cannot be un-fired; its callback stays
      // armed but is inert: ApplyCurrentCrest is gated by
      // manager.EndSwitchingCrest(), and EquipState is already None.
      // Only the flag is cleared.
      state.isWaitingForApply = false;
      state.isSwitchingCrests = false;
      state.queuedPaneEnded = false;
      // Cancel-close revert (matches StopSwitchingCrests(false), cs:506,
      // minus coroutine/audio/save-write; reopen Setup rebuilds the rest).
      if (wasSwitching && revertTo) state.currentCrest = revertTo;
      state.previousEquippedCrest = null;
      // Closed visibility (mirrors Setup cs:325-331 show loop + enable).
      state.unlocked.forEach((c) => {
        state.crestVisible[c] = (c === state.currentCrest);
      });
      state.crestsOnlyCurrentEnabled = true;
      if (state.onScrollEnd) {
        const end = state.onScrollEnd;
        state.onScrollEnd = null;
        end();
      }
      state.listAtHome = true;
      state.crestGroupAlpha = 0;
      // Fresh fade-to-closed supersedes any in-flight fade-in tween on the
      // crest group; its post-close completion can only latch alpha 0.
      startFade('crest', 0, 2);
      log({ op: 'teardown' });
    }

    function paneEnd() {
      // Faithful order per InventoryPaneBase.cs:52-63: IsPaneActive=false
      // BEFORE the OnPaneEnd delegates fire.
      state.paneActive = false;
      state.paneInputEnabled = false;
      managerPaneEnd();
      if (fixed) applyPaneEndTeardown();
      else buggyCrestListPaneEnd();
    }

    // --- frame-edge mirrors ------------------------------------------------

    function update() {
      // Mirrors Update (cs:172-238). 'gated' = early return (cs:174-176);
      // 'consumed-stale' = flag seen but EndSwitchingCrest false (cs:218).
      if (
        state.isBlocked || !state.paneActive || state.actionsBlocked ||
        state.isWaitingForApply || !state.paneInputEnabled
      ) {
        return 'gated';
      }
      if (!state.queuedPaneEnded) return 'idle';
      state.queuedPaneEnded = false;
      if (state.equipState !== 'SwitchCrest') return 'consumed-stale';
      stopSwitching(false);
      return 'consumed';
    }

    function pumpOnce() {
      let advanced = false;
      const seq = state.seqRoutine;
      if (seq && seq.alive && seq.steps.length > 0) {
        const step = seq.steps.shift();
        if (step.op === 'show') {
          state.crestVisible[step.crest] = step.value;
          if (step.value) state.crestsOnlyCurrentEnabled = false;
        } else if (step.op === 'fadeCrest') {
          startFade('crest', step.value ? 1 : 0, 2);
        } else if (step.op === 'fadeTool') {
          startFade('tool', step.value ? 1 : 0, 2);
        } else if (step.op === 'updateEnabled') {
          state.crestsOnlyCurrentEnabled = step.value;
        } else if (step.op === 'move') {
          state.listAtHome = (step.to === 'home');
        }
        log({ op: step.op, crest: step.crest, value: step.value });
        advanced = true;
        if (seq.steps.length === 0) {
          seq.alive = false;
          if (state.seqRoutine === seq) state.seqRoutine = null;
        }
      }
      const mv = state.moveRoutine;
      if (mv && mv.alive && mv.steps.length > 0) {
        const step = mv.steps.shift();
        if (step.op === 'move') state.listAtHome = (step.to === 'home');
        log({ op: step.op, value: step.value });
        advanced = true;
        if (mv.steps.length === 0) {
          mv.alive = false;
          if (state.moveRoutine === mv) state.moveRoutine = null;
        }
      }
      const sc = state.scrollRoutine;
      if (sc && sc.alive && sc.steps.length > 0) {
        sc.steps.shift();
        log({ op: 'scrollMove' });
        advanced = true;
        sc.alive = false;
        if (state.scrollRoutine === sc) state.scrollRoutine = null;
        if (state.onScrollEnd) {
          const end = state.onScrollEnd;
          state.onScrollEnd = null;
          end();
        }
      }
      state.fadeTweens.forEach((t) => {
        if (!t.alive) return;
        t.ticksLeft -= 1;
        if (t.ticksLeft <= 0) {
          t.alive = false;
          if (t.target === 'crest') state.crestGroupAlpha = t.value;
          else state.toolGroupAlpha = t.value;
          log({ op: t.target === 'crest' ? 'fadeCrest' : 'fadeTool', value: t.value });
          advanced = true;
        }
      });
      state.fadeTweens = state.fadeTweens.filter((t) => t.alive);
      return advanced;
    }

    function pump(maxSteps) {
      let n = maxSteps == null ? 1 : maxSteps;
      while (n-- > 0) {
        if (!pumpOnce()) return;
      }
    }

    function postCloseWrites() {
      return state.writes.filter((w) => w.afterClose);
    }

    function snapshot() {
      return {
        fixed: state.fixed,
        paneActive: state.paneActive,
        equipState: state.equipState,
        isSwitchingCrests: state.isSwitchingCrests,
        isWaitingForApply: state.isWaitingForApply,
        applyPending: state.applyPending,
        queuedPaneEnded: state.queuedPaneEnded,
        seqAlive: !!(state.seqRoutine && state.seqRoutine.alive && state.seqRoutine.steps.length),
        moveAlive: !!(state.moveRoutine && state.moveRoutine.alive && state.moveRoutine.steps.length),
        scrollAlive: !!(state.scrollRoutine && state.scrollRoutine.alive && state.scrollRoutine.steps.length),
        scrollPending: !!state.onScrollEnd,
        fadePending: state.fadeTweens.filter((t) => t.alive).length,
        listAtHome: state.listAtHome,
        currentCrest: state.currentCrest,
        savedCrest: state.savedCrest,
        onlyCurrentEnabled: state.crestsOnlyCurrentEnabled,
        crestVisible: Object.assign({}, state.crestVisible),
        crestGroupAlpha: state.crestGroupAlpha,
        toolGroupAlpha: state.toolGroupAlpha,
        slots: JSON.parse(JSON.stringify(state.slots)),
        postCloseWrites: postCloseWrites().map((w) =>
          w.op + (w.crest ? ':' + w.crest : '') + (w.value !== undefined ? '=' + w.value : '')),
      };
    }

    return {
      paneStart, paneEnd, startSwitching, switchToCrest, stopSwitching,
      beginApply, completeApply, equip, update, pump, snapshot, postCloseWrites,
      writeCount: () => state.writes.length,
      writeLog: () => state.writes.map((w) =>
        (w.afterClose ? 'closed:' : 'open:') + w.op +
        (w.crest ? ':' + w.crest : '') + (w.value !== undefined ? '=' + w.value : '')),
      setActionsBlocked: (b) => { state.actionsBlocked = !!b; },
      setPaneInputEnabled: (b) => { state.paneInputEnabled = !!b; },
      // Test-only seam: arm a CrestListMove-style routine (cs:655-664).
      armMove: (to) => {
        state.moveRoutine = makeRoutine([{ op: 'move', to }]);
        state.listAtHome = false;
      },
    };
  }

  const api = { createLifecycle, SLOT_CLASS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (typeof window !== 'undefined') window.ssCrestSwitchGuard = api;
})();
