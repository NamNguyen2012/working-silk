// ============================================================================
//  Silksong "Weaver's Tools"  —  on-page save + repair panel (no console pasting)
// ----------------------------------------------------------------------------
//  Depends on save-tools.js (window.ssSave) for import/export, and OPTIONALLY on
//  anim-trace.js (window.ssNudge) for the "Unstick" repair button. Include AFTER
//  save-tools.js in local.html.
//
//  A single glass panel flush in the TRUE bottom-right corner (no gaps). It stays
//  hidden during play and slides in whenever the pointer approaches that corner.
//  Sections:
//    • Save slot picker (auto-populated from the live save files)
//        Export  -> downloads the chosen slot as <slot>.json
//        Import  -> file picker OR drag-and-drop a .json/.txt/.dat, re-encrypts,
//                   writes the slot (+ its version twin), flushes to IndexedDB
//        Copy text / Import text -> the same transfer with NO file: Copy puts the
//                   decrypted save JSON on the clipboard (+ a textarea); paste into
//                   the box on another machine and Import text writes the slot
//    • Repair
//        Unstick -> fires a FINISHED nudge (window.ssNudge) to free a stuck
//                   bind / crest animation FSM.
//  All writes are slot-safe: ssSave refuses to touch shared.dat / restore points.
// ============================================================================
(function () {
  "use strict";

  // ── Aesthetic: refined gothic-silk. Deep charcoal glass, bone text, one pale
  //    silk-cyan accent + a warm amber for the repair action. Engraved-caps title
  //    (Cinzel, falling back to Georgia offline); crisp mono body for save data.
  //    Flush to the bottom-right corner — only the inner corner is rounded.
  const CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Cinzel:wght@500;600&display=swap');

  #ss-save-panel{
    --bg:#12141aef; --surface:#1a1d24; --surface-2:#22262f;
    --line:rgba(196,208,220,.10); --line-2:rgba(196,208,220,.18);
    --text:#dde0e6; --muted:#878d99; --dim:#5b616c;
    --silk:#8fe3dc;   --silk-dim:#3a6f6b;   --silk-glow:rgba(143,227,220,.16);
    --amber:#e7b877;  --amber-dim:#7a5c32;

    position:fixed; right:0; bottom:0; z-index:100000; width:296px;
    font:12.5px/1.5 ui-monospace,"Cascadia Code",Consolas,monospace; color:var(--text);
    background:var(--bg);
    -webkit-backdrop-filter:blur(14px) saturate(120%); backdrop-filter:blur(14px) saturate(120%);
    border-top:1px solid var(--line-2); border-left:1px solid var(--line-2);
    border-radius:16px 0 0 0; padding:16px 18px 18px;
    box-shadow:0 -1px 0 rgba(255,255,255,.03) inset,
               -1px 0 0 rgba(255,255,255,.03) inset,
               -18px -18px 48px rgba(0,0,0,.55);
    /* proximity reveal: parked in the corner until the pointer comes near */
    opacity:0; transform:translate(14px,14px); pointer-events:none;
    transition:opacity .32s cubic-bezier(.2,.7,.2,1), transform .32s cubic-bezier(.2,.7,.2,1);
  }
  #ss-save-panel.ss-show{ opacity:1; transform:none; pointer-events:auto; }

  /* ── title: engraved capitals + a silk thread underline ── */
  #ss-save-panel .ss-head{ margin:0 0 2px; }
  #ss-save-panel h3{
    margin:0; font:600 15px/1.1 "Cinzel","Trajan Pro",Georgia,serif;
    letter-spacing:.16em; text-transform:uppercase; color:#eef1f4;
    text-shadow:0 0 12px var(--silk-glow);
  }
  #ss-save-panel .ss-sub{
    margin:5px 0 0; font-size:9.5px; letter-spacing:.34em; text-transform:uppercase;
    color:var(--dim);
  }
  #ss-save-panel .ss-thread{
    height:1px; margin:12px 0 14px;
    background:linear-gradient(90deg,transparent,var(--silk-dim) 18%,var(--silk) 50%,var(--silk-dim) 82%,transparent);
    opacity:.55;
  }

  /* ── section labels ── */
  #ss-save-panel .ss-label{
    font-size:9.5px; letter-spacing:.28em; text-transform:uppercase; color:var(--muted);
    margin:14px 0 7px; display:flex; align-items:center; gap:8px;
  }
  #ss-save-panel .ss-label:first-of-type{ margin-top:0; }
  #ss-save-panel .ss-label::after{ content:""; flex:1; height:1px; background:var(--line); }

  /* ── controls ── */
  #ss-save-panel .ss-row{ display:flex; gap:7px; margin:7px 0; }
  #ss-save-panel select,#ss-save-panel button{
    font:inherit; border-radius:8px; border:1px solid var(--line-2);
    background:var(--surface); color:var(--text); padding:7px 10px; cursor:pointer;
    transition:background .14s, border-color .14s, color .14s, box-shadow .14s, transform .06s;
  }
  #ss-save-panel select{ flex:1; cursor:pointer; }
  #ss-save-panel select:focus{ outline:none; border-color:var(--silk-dim); }
  #ss-save-panel button:hover{ background:var(--surface-2); border-color:var(--line-2); }
  #ss-save-panel button:active{ transform:translateY(1px); }
  #ss-save-panel .ss-icon{ flex:0 0 auto; width:38px; padding:7px 0; text-align:center; color:var(--muted); }
  #ss-save-panel .ss-icon:hover{ color:var(--silk); }

  /* export = silk (primary) */
  #ss-save-panel button.ss-primary{ flex:1; color:#eafbf9; border-color:var(--silk-dim); background:#14312f; }
  #ss-save-panel button.ss-primary:hover{ background:#1a413e; border-color:var(--silk); box-shadow:0 0 0 1px var(--silk-glow),0 0 16px var(--silk-glow); }
  #ss-save-panel button.ss-ghost{ flex:1; color:var(--text); }

  /* repair = amber (full width, quietly distinct) */
  #ss-save-panel button.ss-fix{
    width:100%; margin-top:2px; color:#fbeed7; border-color:var(--amber-dim); background:#2a2114;
    letter-spacing:.05em;
  }
  #ss-save-panel button.ss-fix:hover{ background:#362a17; border-color:var(--amber); box-shadow:0 0 0 1px rgba(231,184,119,.14),0 0 16px rgba(231,184,119,.14); }
  #ss-save-panel .ss-hint{ margin:6px 2px 0; font-size:10px; color:var(--dim); }

  /* drop zone */
  #ss-drop{
    margin-top:9px; border:1.5px dashed var(--line-2); border-radius:10px; padding:15px 8px;
    text-align:center; color:var(--muted); font-size:11px; letter-spacing:.02em;
    transition:.16s;
  }
  #ss-drop.ss-hot{ border-color:var(--silk); background:#12302e; color:#cbf3ee; box-shadow:0 0 22px var(--silk-glow) inset; }

  /* ── copy/paste-text: same silk glass, for keyless transfer ── */
  #ss-save-panel .ss-or{
    margin:11px 0 7px; text-align:center; font-size:9px; letter-spacing:.34em;
    text-transform:uppercase; color:var(--dim);
  }
  #ss-paste{
    width:100%; box-sizing:border-box; resize:vertical; min-height:52px; max-height:150px;
    font:11px/1.5 ui-monospace,"Cascadia Code",Consolas,monospace; color:var(--text);
    background:var(--surface); border:1px solid var(--line-2); border-radius:8px;
    padding:8px 10px; transition:border-color .14s, box-shadow .14s;
  }
  #ss-paste::placeholder{ color:var(--dim); }
  #ss-paste:focus{ outline:none; border-color:var(--silk-dim); box-shadow:0 0 0 1px var(--silk-glow); }

  /* message log */
  #ss-save-msg{
    margin-top:12px; font-size:10.5px; line-height:1.55; white-space:pre-wrap;
    max-height:118px; overflow:auto; color:var(--muted);
    border-top:1px solid var(--line); padding-top:9px;
  }
  #ss-save-msg:empty{ display:none; }
  #ss-save-msg .ok{ color:var(--silk); } #ss-save-msg .err{ color:#ff7a7a; } #ss-save-msg .warn{ color:var(--amber); }
  #ss-save-msg::-webkit-scrollbar{ width:6px; }
  #ss-save-msg::-webkit-scrollbar-thumb{ background:var(--line-2); border-radius:3px; }
  `;

  function el(tag, attrs, kids) {
    const n = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      if (k === "class") n.className = attrs[k];
      else if (k === "text") n.textContent = attrs[k];
      else n.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(c => n.appendChild(c));
    return n;
  }

  let msgEl;
  function msg(text, cls) {
    if (!msgEl) return;
    const line = el("div", { class: cls || "" , text: text });
    msgEl.appendChild(line);
    msgEl.scrollTop = msgEl.scrollHeight;
    console.log("[save-ui] " + text);
  }

  function ssReady() { return !!(window.ssSave && window.ssSave.import); }

  function refreshSlots(sel) {
    sel.innerHTML = "";
    if (!ssReady()) { sel.appendChild(el("option", { text: "(ssSave not loaded)" })); return; }
    let slots = [];
    try { slots = window.ssSave.list() || []; } catch (e) { /* list logs its own */ }
    // ssSave.list() returns paths; show just the bare "userN.dat" names (dedupe twins)
    const names = [];
    slots.forEach(p => {
      const nm = String(p).split("/").pop();
      const base = nm.replace(/(_[\d.]+)?\.dat$/i, ".dat"); // user1_1.0.x.dat -> user1.dat
      if (/^user\d+\.dat$/i.test(base) && names.indexOf(base) < 0) names.push(base);
    });
    if (!names.length) { sel.appendChild(el("option", { text: "(no slots — enter a save in-game)" })); return; }
    names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    names.forEach(n => sel.appendChild(el("option", { value: n, text: n })));
  }

  function doExport(slot) {
    if (!ssReady()) return msg("save-tools.js not loaded yet.", "err");
    try {
      window.ssSave.download(slot);
      msg("✓ exported " + slot + " (check your downloads).", "ok");
    } catch (e) { msg("export failed: " + e.message, "err"); }
  }

  function doImportText(text, filename, slot) {
    if (!ssReady()) return msg("save-tools.js not loaded yet.", "err");
    try {
      msg("importing " + filename + " (" + text.length + " chars) -> " + slot + " …");
      const written = window.ssSave.import(text, slot);
      msg("✓ wrote: " + written.join(", ") + "\nReload the page to load it.", "ok");
    } catch (e) { msg("import failed: " + e.message, "err"); }
  }

  function readFile(file, slot) {
    const rd = new FileReader();
    rd.onload = () => doImportText(rd.result, file.name, slot);
    rd.onerror = () => msg("could not read file.", "err");
    rd.readAsText(file);
  }

  // Copy the decrypted save text to the clipboard (falls back to select-in-textarea
  // when the Clipboard API is unavailable — e.g. an insecure http:// context).
  function doCopy(slot, pasteBox) {
    if (!ssReady()) return msg("save-tools.js not loaded yet.", "err");
    let json;
    try { json = window.ssSave.read(slot); }
    catch (e) { return msg("copy failed: " + e.message, "err"); }
    pasteBox.value = json;
    const done = () => msg("✓ copied " + slot + " text (" + json.length + " chars) to clipboard.", "ok");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(json).then(done, () => {
        pasteBox.focus(); pasteBox.select();
        msg("clipboard blocked — text is in the box, press Ctrl+C to copy.", "warn");
      });
    } else {
      pasteBox.focus(); pasteBox.select();
      msg("text is in the box — press Ctrl+C to copy.", "warn");
    }
  }

  // Unstick: fire the FINISHED nudge (crest/bind repair) via anim-trace's ssNudge.
  function doUnstick() {
    if (typeof window.ssNudge === "function") {
      try { const r = window.ssNudge("FINISHED"); msg("✦ unstick — " + r, "ok"); }
      catch (e) { msg("unstick failed: " + e.message, "err"); }
    } else {
      msg("unstick unavailable (anim-trace.js not loaded).", "warn");
    }
  }

  function build() {
    document.head.appendChild(el("style", { text: CSS }));

    // ── header ──
    const head = el("div", { class: "ss-head" }, [
      el("h3", { text: "Weaver’s Tools" }),
      el("div", { class: "ss-sub", text: "save · restore · unstick" }),
    ]);
    const thread = el("div", { class: "ss-thread" });

    // ── save section ──
    const slotSel = el("select");
    const btnRefresh = el("button", { class: "ss-icon", title: "refresh slot list", text: "↻" });
    const btnExport = el("button", { class: "ss-primary", text: "Export ↓" });
    const btnImport = el("button", { class: "ss-ghost", text: "Import ⭱" });
    const drop = el("div", { id: "ss-drop", text: "drop a save file here" });

    const hidden = el("input", { type: "file", accept: ".json,.txt,.dat,application/json,text/plain" });
    hidden.style.display = "none";

    // ── text transfer (no file needed) ──
    const orLabel = el("div", { class: "ss-or", text: "— or copy / paste text —" });
    const pasteBox = el("textarea", { id: "ss-paste", placeholder: "paste save text here, then Import text ↴", spellcheck: "false" });
    const btnCopy = el("button", { class: "ss-primary", text: "Copy text ⧉" });
    const btnPaste = el("button", { class: "ss-ghost", text: "Import text ↴" });

    // ── repair section ──
    const btnFix = el("button", { class: "ss-fix", text: "✦  Unstick animation" });
    const fixHint = el("div", { class: "ss-hint", text: "use if a bind / crest animation freezes" });

    msgEl = el("div", { id: "ss-save-msg" });

    const panel = el("div", { id: "ss-save-panel" }, [
      head, thread,
      el("div", { class: "ss-label", text: "Save Slot" }),
      el("div", { class: "ss-row" }, [slotSel, btnRefresh]),
      el("div", { class: "ss-row" }, [btnExport, btnImport]),
      drop, hidden,
      orLabel, pasteBox,
      el("div", { class: "ss-row" }, [btnCopy, btnPaste]),
      el("div", { class: "ss-label", text: "Repair" }),
      btnFix, fixHint,
      msgEl,
    ]);
    document.body.appendChild(panel);

    // ── proximity reveal ──────────────────────────────────────────────────────
    // The panel reveals two ways, and stays put whenever you're using it (hover pins it):
    //   • proximity — slides in when the pointer nears the bottom-right corner,
    //   • idle — reappears once the player has NOT pressed a key for IDLE_MS (they've
    //     stopped playing), and hides again on the next key press (back to playing).
    const ZONE_W = 340, ZONE_H = 420;   // trigger box anchored to the bottom-right
    const HIDE_MS = 600;                // grace period after leaving the corner zone
    const IDLE_MS = 2500;               // no key press for this long -> reveal
    let hovering = false, hideTimer = null, idleTimer = null;
    function show() { clearTimeout(hideTimer); panel.classList.add("ss-show"); }
    function scheduleHide() {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => { if (!hovering) panel.classList.remove("ss-show"); }, HIDE_MS);
    }
    // proximity reveal
    window.addEventListener("mousemove", (e) => {
      const near = e.clientX >= window.innerWidth - ZONE_W && e.clientY >= window.innerHeight - ZONE_H;
      if (near) show(); else scheduleHide();
    }, { passive: true });
    // idle-key reveal: a key press hides the panel (unless hovered) and re-arms the timer.
    // Keys typed INTO the panel (e.g. pasting into the textarea) must not hide it.
    function onKey(e) {
      if (panel.contains(e.target)) { show(); return; }
      if (!hovering) panel.classList.remove("ss-show");
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => { if (!hovering) show(); }, IDLE_MS);
    }
    ["keydown", "keyup"].forEach(ev =>
      window.addEventListener(ev, onKey, { passive: true, capture: true }));
    idleTimer = setTimeout(() => { if (!hovering) show(); }, IDLE_MS); // arm on load
    panel.addEventListener("mouseenter", () => { hovering = true; show(); });
    panel.addEventListener("mouseleave", () => { hovering = false; scheduleHide(); });

    // ── wiring ──
    btnRefresh.addEventListener("click", () => { refreshSlots(slotSel); msg("slot list refreshed.", ""); });
    btnExport.addEventListener("click", () => doExport(slotSel.value));
    btnImport.addEventListener("click", () => hidden.click());
    btnCopy.addEventListener("click", () => doCopy(slotSel.value, pasteBox));
    btnPaste.addEventListener("click", () => {
      const text = pasteBox.value.trim();
      if (!text) return msg("paste box is empty.", "warn");
      doImportText(text, "pasted text", slotSel.value);
    });
    btnFix.addEventListener("click", doUnstick);
    hidden.addEventListener("change", () => {
      const f = hidden.files && hidden.files[0];
      if (f) readFile(f, slotSel.value);
      hidden.value = "";
    });

    // drag-and-drop
    ["dragenter", "dragover"].forEach(ev => drop.addEventListener(ev, e => {
      e.preventDefault(); e.stopPropagation(); drop.classList.add("ss-hot");
    }));
    ["dragleave", "drop"].forEach(ev => drop.addEventListener(ev, e => {
      e.preventDefault(); e.stopPropagation(); drop.classList.remove("ss-hot");
    }));
    drop.addEventListener("drop", e => {
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) readFile(f, slotSel.value); else msg("no file in drop.", "warn");
    });

    // Populate slots once ssSave + the save filesystem are ready. The mount only
    // exists after you're past the title screen, so poll until it works.
    let tries = 0;
    (function waitForSaves() {
      tries++;
      let ok = false;
      if (ssReady()) { try { window.ssSave.list(); ok = true; } catch (e) {} }
      if (ok) { refreshSlots(slotSel); msg("ready — pick a slot, then Export or Import.", "ok"); }
      else if (tries < 120) setTimeout(waitForSaves, 1000);
      else msg("save filesystem not mounted yet — enter a save slot in-game, then click ↻.", "warn");
    })();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", build);
  else build();
})();
