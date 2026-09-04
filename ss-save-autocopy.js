// ss-save-autocopy.js — copy the slot JSON to clipboard as soon as the game
// writes it to IndexedDB (bench save, Save & Quit, auto-save, etc.).
// Silksong persists via IDBFS -> IndexedDB db "/idbfs" store "FILE_DATA"
// key = "/idbfs/<hash>/userN.dat"  value = { timestamp, mode, contents: Uint8Array }.
// We hook IDBObjectStore.put/add so the copy happens in the same turn the bytes
// are written — no polling. Format is the same Team Cherry envelope as HK:
// [22-byte header][varint b64 len][base64(AES-256-ECB(json))][0x0B].
// Exposes window.__ssAutoCopy for testing.
(function () {
  "use strict";
  const HDR = [0,1,0,0,0,255,255,255,255,1,0,0,0,0,0,0,0,6,1,0,0,0];
  const SLOT_RE = /^user\d+(?:_[\d.]+)?\.dat$/i;
  const TWIN_WINDOW_MS = 800;

  const enc = new TextEncoder(), dec = new TextDecoder();
  let lastJson = null, lastSlot = null, lastAt = 0, copyCount = 0;
  let lastCopiedBase = null, lastCopiedAt = 0;
  let toastEl = null;

  // ---- pure-JS AES-256 ECB (same as save-tools.js; WebCrypto has no ECB) ----
  const AES = (function () {
    const S = new Uint8Array(256), IS = new Uint8Array(256);
    const RCON = [0x01,0x02,0x04,0x08,0x10,0x20,0x40,0x80,0x1b,0x36,0x6c,0xd8,0xab,0x4d];
    (function initSbox() {
      let p = 1, q = 1;
      do {
        p = p ^ (p << 1) ^ (p & 0x80 ? 0x11b : 0);
        p &= 0xff;
        q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 0xff;
        if (q & 0x80) q ^= 0x09;
        q &= 0xff;
        const x = q ^ ((q << 1 | q >> 7) & 0xff) ^ ((q << 2 | q >> 6) & 0xff) ^
                  ((q << 3 | q >> 5) & 0xff) ^ ((q << 4 | q >> 4) & 0xff);
        const v = (x ^ 0x63) & 0xff;
        S[p] = v; IS[v] = p;
      } while (p !== 1);
      S[0] = 0x63; IS[0x63] = 0;
    })();
    function xtime(a) { return ((a << 1) ^ ((a & 0x80) ? 0x1b : 0)) & 0xff; }
    function mul(a, b) {
      let r = 0;
      for (let i = 0; i < 8; i++) {
        if (b & 1) r ^= a;
        const hi = a & 0x80; a = (a << 1) & 0xff; if (hi) a ^= 0x1b;
        b >>= 1;
      }
      return r & 0xff;
    }
    function expandKey(key) {
      const Nk = 8, Nr = 14, Nb = 4;
      const w = new Array(Nb * (Nr + 1));
      for (let i = 0; i < Nk; i++) w[i] = (key[4*i] << 24) | (key[4*i+1] << 16) | (key[4*i+2] << 8) | key[4*i+3];
      for (let i = Nk; i < Nb * (Nr + 1); i++) {
        let t = w[i - 1];
        if (i % Nk === 0) {
          t = ((t << 8) | (t >>> 24)) >>> 0;
          t = (S[(t>>>24)&0xff]<<24) ^ (S[(t>>>16)&0xff]<<16) ^ (S[(t>>>8)&0xff]<<8) ^ S[t&0xff];
          t ^= (RCON[(i / Nk) - 1] << 24);
        } else if (i % Nk === 4) {
          t = (S[(t>>>24)&0xff]<<24) ^ (S[(t>>>16)&0xff]<<16) ^ (S[(t>>>8)&0xff]<<8) ^ S[t&0xff];
        }
        w[i] = (w[i - Nk] ^ t) >>> 0;
      }
      return w;
    }
    function addRoundKey(s, w, r) {
      for (let c = 0; c < 4; c++) {
        const k = w[r*4 + c];
        s[c]    ^= (k>>>24)&0xff;
        s[4+c]  ^= (k>>>16)&0xff;
        s[8+c]  ^= (k>>>8)&0xff;
        s[12+c] ^= k&0xff;
      }
    }
    function shiftRows(s) { let t; t=s[4]; s[4]=s[5]; s[5]=s[6]; s[6]=s[7]; s[7]=t; t=s[8]; s[8]=s[10]; s[10]=t; t=s[9]; s[9]=s[11]; s[11]=t; t=s[15]; s[15]=s[14]; s[14]=s[13]; s[13]=s[12]; s[12]=t; }
    function invShiftRows(s) { let t; t=s[7]; s[7]=s[6]; s[6]=s[5]; s[5]=s[4]; s[4]=t; t=s[8]; s[8]=s[10]; s[10]=t; t=s[9]; s[9]=s[11]; s[11]=t; t=s[12]; s[12]=s[13]; s[13]=s[14]; s[14]=s[15]; s[15]=t; }
    function mixColumns(s) {
      for (let c = 0; c < 4; c++) {
        const a0=s[c],a1=s[4+c],a2=s[8+c],a3=s[12+c];
        s[c]    = xtime(a0) ^ (xtime(a1)^a1) ^ a2 ^ a3;
        s[4+c]  = a0 ^ xtime(a1) ^ (xtime(a2)^a2) ^ a3;
        s[8+c]  = a0 ^ a1 ^ xtime(a2) ^ (xtime(a3)^a3);
        s[12+c] = (xtime(a0)^a0) ^ a1 ^ a2 ^ xtime(a3);
      }
    }
    function invMixColumns(s) {
      for (let c = 0; c < 4; c++) {
        const a0=s[c],a1=s[4+c],a2=s[8+c],a3=s[12+c];
        s[c]    = mul(a0,14)^mul(a1,11)^mul(a2,13)^mul(a3,9);
        s[4+c]  = mul(a0,9) ^mul(a1,14)^mul(a2,11)^mul(a3,13);
        s[8+c]  = mul(a0,13)^mul(a1,9) ^mul(a2,14)^mul(a3,11);
        s[12+c] = mul(a0,11)^mul(a1,13)^mul(a2,9) ^mul(a3,14);
      }
    }
    function encryptBlock(input, w) {
      const Nr = 14; const s = new Uint8Array(16);
      for (let i = 0; i < 16; i++) s[(i%4)*4 + Math.floor(i/4)] = input[i];
      addRoundKey(s, w, 0);
      for (let r = 1; r < Nr; r++) { for (let i = 0; i < 16; i++) s[i] = S[s[i]]; shiftRows(s); mixColumns(s); addRoundKey(s, w, r); }
      for (let i = 0; i < 16; i++) s[i] = S[s[i]]; shiftRows(s); addRoundKey(s, w, Nr);
      const out = new Uint8Array(16); for (let i = 0; i < 16; i++) out[i] = s[(i%4)*4 + Math.floor(i/4)]; return out;
    }
    function decryptBlock(input, w) {
      const Nr = 14; const s = new Uint8Array(16);
      for (let i = 0; i < 16; i++) s[(i%4)*4 + Math.floor(i/4)] = input[i];
      addRoundKey(s, w, Nr);
      for (let r = Nr - 1; r >= 1; r--) { invShiftRows(s); for (let i = 0; i < 16; i++) s[i] = IS[s[i]]; addRoundKey(s, w, r); invMixColumns(s); }
      invShiftRows(s); for (let i = 0; i < 16; i++) s[i] = IS[s[i]]; addRoundKey(s, w, 0);
      const out = new Uint8Array(16); for (let i = 0; i < 16; i++) out[i] = s[(i%4)*4 + Math.floor(i/4)]; return out;
    }
    return {
      ecbEncrypt: function (data, key) { const w = expandKey(key); const out = new Uint8Array(data.length); for (let i = 0; i < data.length; i += 16) out.set(encryptBlock(data.subarray(i, i + 16), w), i); return out; },
      ecbDecrypt: function (data, key) { const w = expandKey(key); const out = new Uint8Array(data.length); for (let i = 0; i < data.length; i += 16) out.set(decryptBlock(data.subarray(i, i + 16), w), i); return out; },
    };
  })();
  const KEY = new TextEncoder().encode("UKu52ePUBwetZ9wNX88o54dnfKRu0T1l");

  function b64ToBytes(s) { const b = atob(s), o = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) o[i] = b.charCodeAt(i); return o; }
  function pkcs7Unpad(b) { const pad = b[b.length - 1]; if (pad < 1 || pad > 16) return b; return b.subarray(0, b.length - pad); }
  function looksLikeDat(b) {
    if (!b || b.length < HDR.length + 3 || b[b.length - 1] !== 0x0b) return false;
    for (let i = 0; i < HDR.length; i++) if (b[i] !== HDR[i]) return false;
    return true;
  }
  function decodeSave(bytes) {
    if (!looksLikeDat(bytes)) return null;
    let p = HDR.length;
    for (let i = 0; i < 5; i++, p++) if ((bytes[p] & 0x80) === 0) { p++; break; }
    let cipher;
    try { cipher = b64ToBytes(dec.decode(bytes.subarray(p, bytes.length - 1))); } catch (e) { return null; }
    let plain = null;
    try { plain = pkcs7Unpad(AES.ecbDecrypt(cipher, KEY)); } catch (e) { return null; }
    if (!plain) return null;
    try { return dec.decode(plain); } catch (e) { return null; }
  }
  function rowBytes(v) {
    const c = v && v.contents;
    if (!c) {
      if (v instanceof Uint8Array) return v;
      if (v instanceof ArrayBuffer) return new Uint8Array(v);
      if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
      return null;
    }
    if (c instanceof Uint8Array) return c;
    if (c instanceof ArrayBuffer) return new Uint8Array(c);
    if (ArrayBuffer.isView(c)) return new Uint8Array(c.buffer, c.byteOffset, c.byteLength);
    return null;
  }
  function isSlotKey(k) {
    if (typeof k !== "string") return false;
    const name = k.split("/").pop();
    return SLOT_RE.test(name);
  }
  function ensureToast() {
    if (toastEl) return toastEl;
    toastEl = document.createElement("div");
    toastEl.id = "ss-autocopy-toast";
    toastEl.style.cssText = "position:fixed;left:12px;bottom:12px;z-index:100001;max-width:360px;padding:10px 14px;border-radius:10px;background:#12141aef;color:#dde0e6;border:1px solid rgba(143,227,220,.25);font:12px/1.4 ui-monospace,monospace;box-shadow:0 8px 24px rgba(0,0,0,.5);display:none;white-space:pre-wrap;word-break:break-word";
    document.body.appendChild(toastEl);
    return toastEl;
  }
  function showToast(text, isErr) {
    const el = ensureToast();
    el.textContent = text;
    el.style.borderColor = isErr ? "rgba(255,122,122,.5)" : "rgba(143,227,220,.25)";
    el.style.display = "block";
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.style.display = "none"; }, 4000);
  }

  function doCopy(json, slotKey) {
    lastJson = json; lastSlot = slotKey ? slotKey.split("/").pop() : null; lastAt = Date.now(); copyCount++;
    try { const pb = document.getElementById("ss-paste"); if (pb) pb.value = json; } catch (e) {}
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(json).then(() => {
        console.log("[ss-autocopy] ✓ copied " + lastSlot + " (" + json.length + " chars) to clipboard");
        showToast("✓ auto-copied " + lastSlot + " (" + json.length + " chars)", false);
      }, (err) => {
        console.warn("[ss-autocopy] clipboard.writeText blocked:", err && err.message);
        showToast("auto-copy blocked — save is in paste box / __ssAutoCopy.lastJson (" + lastSlot + ")", true);
      });
    } else {
      try {
        const ta = document.createElement("textarea");
        ta.value = json; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        if (ok) { console.log("[ss-autocopy] ✓ copied via execCommand"); showToast("✓ auto-copied " + lastSlot, false); }
        else showToast("auto-copy: text in paste box (" + lastSlot + ")", true);
      } catch (e) {
        showToast("auto-copy: text in paste box (" + lastSlot + ")", true);
      }
    }
  }

  function baseOf(name) {
    const m = /^user\d+/i.exec(name);
    return m ? m[0].toLowerCase() : null;
  }
  function onSlotWrite(key, value) {
    if (!isSlotKey(key)) return;
    const bytes = rowBytes(value);
    if (!bytes) return;
    if (!looksLikeDat(bytes)) return;
    const json = decodeSave(bytes);
    if (!json || json.indexOf("playerData") < 0) return;
    const name = key.split("/").pop();
    const base = baseOf(name);
    if (base && lastCopiedBase === base && (Date.now() - lastCopiedAt) < TWIN_WINDOW_MS) {
      console.log("[ss-autocopy] skip twin " + name + " (already copied " + base + " " + (Date.now() - lastCopiedAt) + "ms ago)");
      return;
    }
    console.log("[ss-autocopy] IDB put " + name + " (" + bytes.length + " bytes) — copying");
    lastCopiedBase = base; lastCopiedAt = Date.now();
    doCopy(json, key);
  }

  function wrapStoreWrite(name) {
    const orig = IDBObjectStore.prototype[name];
    if (!orig || orig.__ssAutoWrap) return;
    function wrapped() {
      const args = Array.prototype.slice.call(arguments);
      try {
        let key = null, val = null;
        if (args.length >= 2 && typeof args[1] === "string") { val = args[0]; key = args[1]; }
        else if (args.length >= 1 && args[0] && typeof args[0] === "object" && typeof args[0].contents !== "undefined") {
          val = args[0];
          try { key = this.keyPath ? val[this.keyPath] : null; } catch (e) {}
        }
        if (key) onSlotWrite(key, val);
      } catch (e) { /* never break game's write */ }
      return orig.apply(this, args);
    }
    wrapped.__ssAutoWrap = true;
    wrapped.__orig = orig;
    IDBObjectStore.prototype[name] = wrapped;
  }

  wrapStoreWrite("put");
  wrapStoreWrite("add");

  window.__ssAutoCopy = {
    get lastJson() { return lastJson; },
    get lastSlot() { return lastSlot; },
    get lastAt() { return lastAt; },
    get copyCount() { return copyCount; },
    state: () => ({ lastSlot: lastSlot, lastAt: lastAt, copyCount: copyCount, hasJson: !!lastJson, jsonLen: lastJson ? lastJson.length : 0 }),
    copyAgain: () => { if (!lastJson) { console.warn("[ss-autocopy] nothing to copy yet"); return false; } doCopy(lastJson, lastSlot || "user1.dat"); return true; },
    testCopy: async (slot) => {
      slot = slot || "user1.dat";
      try {
        if (window.ssSave && window.ssSave.read) {
          const j = window.ssSave.read(slot);
          doCopy(j, slot);
          return "copied via ssSave.read(" + slot + ")";
        }
      } catch (e) {}
      if (lastJson) { doCopy(lastJson, lastSlot); return "copied lastJson"; }
      return "no save available to test — make a save in-game first";
    },
  };
  console.log("[ss-autocopy] ready — will auto-copy slot JSON on IDB put (bench / Save & Quit). Test: __ssAutoCopy.testCopy()");
})();
