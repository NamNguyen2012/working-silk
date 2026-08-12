  // ============================================================================
  // Silksong WebGL save export/import — DEVTOOLS CONSOLE PASTE TOOL
  // ----------------------------------------------------------------------------
  // HOW TO USE (in the game tab, F12 -> Console):
  //   1. Paste this ENTIRE file once. It defines ssSave.* helpers.
  //   2. ssSave.list()                 -> shows the save files it found in the game
  //   3. ssSave.download()             -> downloads the FIRST save as decrypted .json
  //      ssSave.download("user2.dat")  -> downloads a specific slot
  //   4. To import: ssSave.import(jsonStringOrObject)        -> writes to user1.dat
  //      ssSave.import(jsonStringOrObject, "user2.dat")      -> writes a specific slot
  //      (paste the JSON you previously downloaded; it re-encrypts + saves to disk)
  //
  // WHAT IT DOES (matches Team Cherry's format, same as bloodorca/hollow):
  //   file bytes = [22-byte C# header][varint length][base64(AES-256-ECB(json))][0x0B]
  //   key = "UKu52ePUBwetZ9wNX88o54dnfKRu0T1l", PKCS7 padding.
  // Saves live in the browser's IndexedDB (IDBFS) — this reaches them via Module.FS
  // and, on import, flushes back to IndexedDB so the running game can load them.
  // ============================================================================
  (function () {
    "use strict";

    // ---- locate Unity's mounted /idbfs filesystem --------------------------
    // This build does NOT expose Module.FS (only FS_createDataFile/Path). But it
    // exposes Module.__unityIdbfsMount — the live MEMFS root NODE of /idbfs, set by
    // the framework's unityFileSystemInit. We walk that node tree directly:
    //   - dir node:  .contents is a { name: childNode } map
    //   - file node: .contents is a Uint8Array, .usedBytes is its length
    // and .mount.type is the IDBFS object whose syncfs() flushes MEMFS -> IndexedDB
    // (the same path the engine's own _JS_FileSystem_Sync uses).
    function getMount() {
      const M = (window.unityInstance && window.unityInstance.Module) || window.Module;
      if (!M) throw new Error("Unity Module not found — is the game loaded?");
      const root = M.__unityIdbfsMount;
      if (!root || !root.mount || !root.mount.type)
        throw new Error("__unityIdbfsMount not ready — the save filesystem isn't mounted yet. " +
                        "Get into the game (past the title screen) and try again.");
      return root; // the /idbfs root MEMFS node
    }
    function isDirNode(n) {
      return n.contents != null && typeof n.contents === "object" && !ArrayBuffer.isView(n.contents);
    }
    function nodeBytes(n) {
      if (!n.contents) return new Uint8Array(0);
      if (n.contents.subarray) return n.contents.subarray(0, n.usedBytes);
      return new Uint8Array(n.contents);
    }

    // ---- pure-JS AES-256 (ECB) ---------------------------------------------
    // Web Crypto has no ECB mode, so we implement the block cipher directly.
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

      // key: Uint8Array(32). Returns 60 words (Nk=8, Nr=14).
      function expandKey(key) {
        const Nk = 8, Nr = 14, Nb = 4;
        const w = new Array(Nb * (Nr + 1));
        for (let i = 0; i < Nk; i++)
          w[i] = (key[4*i] << 24) | (key[4*i+1] << 16) | (key[4*i+2] << 8) | key[4*i+3];
        for (let i = Nk; i < Nb * (Nr + 1); i++) {
          let t = w[i - 1];
          if (i % Nk === 0) {
            t = ((t << 8) | (t >>> 24)) >>> 0; // rotword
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
      // state stored row-major: s[row*4+col]
      function encryptBlock(input, w) {
        const Nr = 14;
        const s = new Uint8Array(16);
        for (let i = 0; i < 16; i++) s[(i%4)*4 + Math.floor(i/4)] = input[i];
        addRoundKey(s, w, 0);
        for (let r = 1; r < Nr; r++) {
          for (let i = 0; i < 16; i++) s[i] = S[s[i]];           // subbytes
          shiftRows(s);
          mixColumns(s);
          addRoundKey(s, w, r);
        }
        for (let i = 0; i < 16; i++) s[i] = S[s[i]];
        shiftRows(s);
        addRoundKey(s, w, Nr);
        const out = new Uint8Array(16);
        for (let i = 0; i < 16; i++) out[i] = s[(i%4)*4 + Math.floor(i/4)];
        return out;
      }
      function decryptBlock(input, w) {
        const Nr = 14;
        const s = new Uint8Array(16);
        for (let i = 0; i < 16; i++) s[(i%4)*4 + Math.floor(i/4)] = input[i];
        addRoundKey(s, w, Nr);
        for (let r = Nr - 1; r >= 1; r--) {
          invShiftRows(s);
          for (let i = 0; i < 16; i++) s[i] = IS[s[i]];
          addRoundKey(s, w, r);
          invMixColumns(s);
        }
        invShiftRows(s);
        for (let i = 0; i < 16; i++) s[i] = IS[s[i]];
        addRoundKey(s, w, 0);
        const out = new Uint8Array(16);
        for (let i = 0; i < 16; i++) out[i] = s[(i%4)*4 + Math.floor(i/4)];
        return out;
      }
      function shiftRows(s) {
        let t;
        t=s[4];  s[4]=s[5];  s[5]=s[6];  s[6]=s[7];  s[7]=t;
        t=s[8];  s[8]=s[10]; s[10]=t; t=s[9]; s[9]=s[11]; s[11]=t;
        t=s[15]; s[15]=s[14];s[14]=s[13];s[13]=s[12];s[12]=t;
      }
      function invShiftRows(s) {
        let t;
        t=s[7];  s[7]=s[6];  s[6]=s[5];  s[5]=s[4];  s[4]=t;
        t=s[8];  s[8]=s[10]; s[10]=t; t=s[9]; s[9]=s[11]; s[11]=t;
        t=s[12]; s[12]=s[13];s[13]=s[14];s[14]=s[15];s[15]=t;
      }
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

      return {
        ecbEncrypt: function (data, key) {
          const w = expandKey(key);
          const out = new Uint8Array(data.length);
          for (let i = 0; i < data.length; i += 16)
            out.set(encryptBlock(data.subarray(i, i + 16), w), i);
          return out;
        },
        ecbDecrypt: function (data, key) {
          const w = expandKey(key);
          const out = new Uint8Array(data.length);
          for (let i = 0; i < data.length; i += 16)
            out.set(decryptBlock(data.subarray(i, i + 16), w), i);
          return out;
        },
      };
    })();

    // ---- format constants ---------------------------------------------------
    const KEY = new TextEncoder().encode("UKu52ePUBwetZ9wNX88o54dnfKRu0T1l"); // 32 bytes
    const C_HEADER = [0,1,0,0,0,255,255,255,255,1,0,0,0,0,0,0,0,6,1,0,0,0];     // 22 bytes

    // base64 (standard, with '=' padding) over byte arrays
    function b64encodeBytes(bytes) {
      let bin = "";
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin); // returns ASCII string
    }
    function b64decodeToBytes(asciiStr) {
      const bin = atob(asciiStr);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }

    function pkcs7Pad(bytes) {
      const pad = 16 - (bytes.length % 16);
      const out = new Uint8Array(bytes.length + pad);
      out.set(bytes);
      out.fill(pad, bytes.length);
      return out;
    }
    function pkcs7Unpad(bytes) {
      const pad = bytes[bytes.length - 1];
      if (pad < 1 || pad > 16) return bytes; // not padded as expected; return as-is
      return bytes.subarray(0, bytes.length - pad);
    }

    function lengthPrefix(len) {
      len = Math.min(0x7FFFFFFF, len);
      const bytes = [];
      for (let i = 0; i < 4; i++) {
        if (len >> 7 !== 0) { bytes.push((len & 0x7F) | 0x80); len >>= 7; }
        else { bytes.push(len & 0x7F); len >>= 7; return bytes; }
      }
      if (len !== 0) bytes.push(len);
      return bytes;
    }

    // ---- envelope encode / decode ------------------------------------------
    // full file bytes -> decrypted JSON string
    function decodeSave(fileBytes) {
      // strip 22-byte header and trailing 0x0B
      let b = fileBytes.subarray(C_HEADER.length, fileBytes.length - 1);
      // strip varint length prefix (1-5 bytes)
      let n = 0;
      for (let i = 0; i < 5; i++) { n++; if ((b[i] & 0x80) === 0) break; }
      b = b.subarray(n);
      // b is now base64 ASCII bytes
      const asciiStr = new TextDecoder().decode(b);
      const cipher = b64decodeToBytes(asciiStr);
      const plain = pkcs7Unpad(AES.ecbDecrypt(cipher, KEY));
      return new TextDecoder().decode(plain);
    }

    // JSON string -> full file bytes
    function encodeSave(jsonStr) {
      const plain = new TextEncoder().encode(jsonStr);
      const cipher = AES.ecbEncrypt(pkcs7Pad(plain), KEY);
      const b64 = b64encodeBytes(cipher);                 // ASCII string
      const b64bytes = new TextEncoder().encode(b64);     // ASCII bytes
      const lp = lengthPrefix(b64bytes.length);
      const out = new Uint8Array(C_HEADER.length + lp.length + b64bytes.length + 1);
      let o = 0;
      out.set(C_HEADER, o); o += C_HEADER.length;
      out.set(lp, o); o += lp.length;
      out.set(b64bytes, o); o += b64bytes.length;
      out[o] = 0x0B;
      return out;
    }

    // ---- filesystem helpers (walk the MEMFS node tree directly) ------------
    // Recursively find PLAYER SLOT saves under /idbfs. Returns [{path,node,parent,name}].
    // CRITICAL: only real slot files match — "user1.dat", "user2.dat", and their
    // version-twins "user1_1.0.29315.dat". We MUST exclude:
    //   - shared.dat / shared.dat.bak  (global settings, decodes to {"pairs":[]})
    //   - Restore_Points*/NODELrestoreData*.dat  (auto restore points)
    //   - anything under a "Restore_Points" / "Backup" dir, and any *.bak/*.del
    // A prior bug defaulted the import target to findSaves()[0], which was
    // alphabetically "shared.dat" — so imports silently overwrote settings instead
    // of the slot, and the real save never changed. Restricting to user<N>.dat here
    // fixes it for every caller (list/read/download/import default slot).
    const SLOT_RE = /^user\d+(?:_[\d.]+)?\.dat$/i;
    function findSaves() {
      const root = getMount();
      const found = [];
      function walk(node, path, depth) {
        if (depth > 6 || !isDirNode(node)) return;
        for (const name in node.contents) {
          if (name === "." || name === "..") continue;
          const child = node.contents[name];
          const full = path + "/" + name;
          if (isDirNode(child)) {
            if (/restore_?points|backup/i.test(name)) continue; // never descend into restore/backup dirs
            walk(child, full, depth + 1);
          } else if (SLOT_RE.test(name)) {
            found.push({ path: full, node: child, parent: node, name: name });
          }
        }
      }
      walk(root, "/idbfs", 0);
      // stable order: user1 before user2, and the bare "userN.dat" before its version-twin
      found.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      return found;
    }

    function resolveSave(nameOrPath) {
      const all = findSaves();
      if (!all.length) throw new Error("No player-slot saves (userN.dat) found under /idbfs. " +
                                       "Create/enter a save slot in-game first, then retry.");
      if (!nameOrPath) {
        // default to the BARE "userN.dat" of the lowest slot (never a version-twin, never shared.dat)
        const bare = all.find(s => /^user\d+\.dat$/i.test(s.name));
        return bare || all[0];
      }
      const want = nameOrPath.split("/").pop().toLowerCase();
      const hit = all.find(s => s.name.toLowerCase() === want || s.path.toLowerCase().endsWith("/" + want));
      if (!hit) throw new Error("Save '" + nameOrPath + "' not found. Available slots:\n  " +
                                all.map(s => s.path).join("\n  "));
      return hit;
    }

    function downloadBlob(data, filename, mime) {
      const blob = new Blob([data], { type: mime || "application/octet-stream" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }

    // Flush MEMFS -> IndexedDB using the SAME path the engine's _JS_FileSystem_Sync
    // uses: the IDBFS object hangs off __unityIdbfsMount.mount.type.
    function syncToIndexedDB(cb) {
      const root = getMount();
      const mount = root.mount;
      const idbfs = mount.type;
      if (typeof idbfs.syncfs !== "function")
        throw new Error("IDBFS.syncfs not available on mount.type — cannot persist.");
      idbfs.syncfs(mount, /*populate=*/false, function (err) { cb && cb(err); });
    }

    // ---- public API ---------------------------------------------------------
    window.ssSave = {
      // List the save files the tool can see.
      list: function () {
        const all = findSaves();
        if (!all.length) { console.log("[ssSave] no .dat files found under /idbfs"); return all; }
        console.log("[ssSave] found " + all.length + " file(s):");
        all.forEach(s => console.log("   " + s.path + "   (" + (s.node.usedBytes || 0) + " bytes)"));
        return all.map(s => s.path);
      },

      // Read + decrypt a slot, return the JSON string (and log a preview).
      read: function (nameOrPath) {
        const s = resolveSave(nameOrPath);
        const json = decodeSave(nodeBytes(s.node));
        console.log("[ssSave] decoded " + s.path + " (" + json.length + " chars). Preview:");
        console.log(json.slice(0, 300) + (json.length > 300 ? " …" : ""));
        return json;
      },

      // Decrypt a slot and download it as <slot>.json
      download: function (nameOrPath) {
        const s = resolveSave(nameOrPath);
        const json = decodeSave(nodeBytes(s.node));
        const base = s.name.replace(/\.dat$/i, "");
        downloadBlob(json, base + ".json", "application/json");
        console.log("[ssSave] downloaded " + base + ".json (" + json.length + " chars) from " + s.path);
        return json;
      },

      // Also download the raw encrypted .dat (backup before importing).
      downloadRaw: function (nameOrPath) {
        const s = resolveSave(nameOrPath);
        downloadBlob(nodeBytes(s.node).slice(), s.name + ".bak", "application/octet-stream");
        console.log("[ssSave] backed up raw " + s.path + " -> " + s.name + ".bak");
      },

      // Encrypt JSON and write it back into the game, then flush to IndexedDB.
      // Accepts ANY of the three things you might paste:
      //   1. The decrypted inner save JSON (what ssSave.download produced)  -> re-encrypted.
      //   2. A restore-point / raw-save wrapper {"data":"<base64 .dat>", ...}
      //      (what the game's restore points and *.dat-as-json exports look like)
      //      -> the already-encrypted .dat bytes inside `data` are used VERBATIM.
      //   3. A JS object of either of the above.
      // Writes to an EXISTING slot (matched by name), AND to that slot's version-twin
      // (e.g. user1_1.0.29315.dat) so the game doesn't blank the slot on a mismatch.
      import: function (input, nameOrPath) {
        const out = toDatBytes(input); // Uint8Array of final .dat file bytes
        const s = resolveSave(nameOrPath); // throws with a slot list if not found
        // HARD SAFETY NET: never write a player save into shared.dat / restore points /
        // backups, even if a stale caller resolved to one. Only "userN.dat" is a slot.
        if (!/^user\d+(?:_[\d.]+)?\.dat$/i.test(s.name))
          throw new Error("Refusing to write a save into '" + s.name + "' — that is not a player slot " +
                          "(shared.dat / restore points are not slots). Pass an explicit slot, e.g. " +
                          "ssSave.import(json, \"user1.dat\").");

        // every file in the same dir that is this slot + its version twins:
        //   user1.dat  AND  user1_1.0.29315.dat   (base = "user1")
        const base = s.name.replace(/(_[\d.]+)?\.dat$/i, "");
        const twinRe = new RegExp("^" + base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(_[\\d.]+)?\\.dat$", "i");
        const targets = [];
        for (const nm in s.parent.contents) {
          if (twinRe.test(nm)) targets.push({ name: nm, node: s.parent.contents[nm] });
        }
        if (!targets.length) targets.push({ name: s.name, node: s.node });

        targets.forEach(function (t) {
          // overwrite the MEMFS file node in place
          t.node.contents = out.slice();
          t.node.usedBytes = out.length;
          t.node.timestamp = Date.now(); // bump mtime so syncfs/reconcile re-stores it
          if (t.node.mount) t.node.isModified = true;
          console.log("[ssSave] wrote " + out.length + " bytes -> " + t.name);
        });

        // flush MEMFS -> IndexedDB so the game can load it
        syncToIndexedDB(function (err) {
          if (err) console.error("[ssSave] syncfs error:", err);
          else console.log("[ssSave] ✓ flushed to IndexedDB. RELOAD the game (or return to title) to load the imported save.");
        });
        return targets.map(function (t) { return t.name; });
      },
    };

    // Turn whatever the user pasted into the final .dat file bytes (Uint8Array).
    // A genuine user slot decrypts to the SAVE OBJECT directly: {playerData, sceneData, ...}.
    // A restore point / autosave decrypts to a WRAPPER: {saveGameData:{playerData,...}, date,
    // version, autoSaveName}. Writing that wrapper into a slot makes the game NullReference on
    // load. So we always normalize: get the decrypted payload, unwrap saveGameData if present,
    // verify it has playerData, then RE-ENCRYPT into a fresh slot .dat.
    function toDatBytes(input) {
      // 1) get a parsed object from the input (string or object; bytes/ArrayBuffer = a raw .dat)
      let obj = null;
      if (input instanceof Uint8Array)       obj = JSON.parse(decodeSave(input));
      else if (input instanceof ArrayBuffer) obj = JSON.parse(decodeSave(new Uint8Array(input)));
      else if (typeof input === "object" && input !== null) obj = input;
      else if (typeof input === "string") {
        try { obj = JSON.parse(input); }
        catch (e) { throw new Error("Input is not valid JSON: " + e.message); }
      } else {
        throw new Error("Unsupported import input type: " + typeof input);
      }

      // 2) if it's a {data:"<base64 .dat>", ...} wrapper (restore points, *.dat-as-json exports),
      //    decrypt the embedded .dat to get the real payload object.
      if (typeof obj.data === "string" && obj.data.length > 32) {
        let raw = null;
        try { raw = b64decodeToBytes(obj.data); } catch (e) {}
        if (raw && raw.length > C_HEADER.length + 2 && looksLikeDat(raw)) {
          console.log("[ssSave] input is a .dat wrapper — decrypting its embedded save.");
          obj = JSON.parse(decodeSave(raw));
        }
      }

      // 3) unwrap the restore-point/autosave envelope down to the bare save object.
      if (obj.saveGameData && typeof obj.saveGameData === "object" && obj.saveGameData.playerData) {
        console.log("[ssSave] unwrapping saveGameData (restore-point/autosave format) -> bare slot save.");
        obj = obj.saveGameData;
      }

      // 4) sanity: a loadable slot save has playerData.
      if (!obj || typeof obj !== "object" || !obj.playerData) {
        throw new Error("This doesn't look like a Silksong save — expected a {playerData, sceneData} " +
                        "object (optionally wrapped in saveGameData). Got top-level keys: " +
                        Object.keys(obj || {}).join(", "));
      }

      // 5) re-encrypt the normalized save into a fresh slot .dat.
      console.log("[ssSave] re-encrypting normalized save (keys: " + Object.keys(obj).join(", ") + ").");
      return encodeSave(JSON.stringify(obj));
    }

    function looksLikeDat(bytes) {
      for (let i = 0; i < C_HEADER.length; i++) if (bytes[i] !== C_HEADER[i]) return false;
      return bytes[bytes.length - 1] === 0x0B; // trailing C# terminator
    }

    console.log("%c[ssSave] ready.  v2 (slot-safe: never writes shared.dat)", "color:#0f0;font-weight:bold");
    console.log("  ssSave.list()                 — show save files");
    console.log("  ssSave.download()             — export first save as .json (add a name for a slot)");
    console.log("  ssSave.read('user1.dat')      — print decrypted JSON without downloading");
    console.log("  ssSave.import(jsonString)     — re-encrypt + write back + flush");
  })();
