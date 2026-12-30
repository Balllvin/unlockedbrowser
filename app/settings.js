'use strict';
// app/settings.js — renderer-side logic for app/settings.html.
//
// DESIGN (kept self-contained so the page works with NO Electron at all):
//   - When running inside Electron with the settings-preload.js bridge, it uses
//     window.unlockedSettings to save/load via IPC. See WIRING at the bottom.
//   - When there is no bridge (plain browser, or preload not attached), it
//     gracefully degrades:
//       * reading the allowlist falls back to a localStorage copy;
//       * "Save allowlist" copies the raw text to the clipboard and stashes it
//         in localStorage so nothing is lost.
//
// The page is intentionally dependency-free (no build step). It only touches
// the DOM APIs and the two IPC channel names documented below.

(function () {
  // ----- graceful degradation for missing DOM (should never happen) ---------
  function $(id) { return document.getElementById(id); }

  var LS_ALLOWLIST = 'unlockedbrowser.settings.allowlist';
  var LS_ACCEL = 'unlockedbrowser.settings.companionShortcut';

  function setStatus(el, msg, cls) {
    if (!el) return;
    el.textContent = msg || '';
    el.className = 'status' + (cls ? ' ' + cls : '');
    if (msg) {
      // auto-clear after a few seconds
      setTimeout(function () { if (el) { el.textContent = ''; el.className = 'status'; } }, 4000);
    }
  }

  // The settings-preload.js exposes window.unlockedSettings with:
  //   save(payload), load(), unlockAll()
  // where payload is { allowlist: string, companionShortcut: string }.
  var bridge = (typeof window !== 'undefined') ? window.unlockedSettings : null;
  var hasBridge = !!(bridge && typeof bridge.save === 'function');

  function readLocal(name) {
    try { return window.localStorage.getItem(name) || ''; } catch (_e) { return ''; }
  }
  function writeLocal(name, value) {
    try { window.localStorage.setItem(name, value); return true; } catch (_e) { return false; }
  }

  // ----- boot: populate the fields --------------------------------------
  function hydrate() {
    var allowlistEl = $('allowlist');
    var accelEl = $('accel');

    var storedAllow = readLocal(LS_ALLOWLIST);
    var storedAccel = readLocal(LS_ACCEL) || (accelEl ? accelEl.textContent.trim() : '');

    if (hasBridge && typeof bridge.load === 'function') {
      Promise.resolve(bridge.load())
        .then(function (cfg) {
          cfg = cfg || {};
          if (allowlistEl) {
            allowlistEl.value = (cfg.allowlist != null ? cfg.allowlist : storedAllow);
          }
          if (accelEl) {
            var accel = cfg.companionShortcut || storedAccel;
            accelEl.textContent = accel;
          }
        })
        .catch(function () {
          // Bridge present but load failed — fall back to localStorage.
          if (allowlistEl) allowlistEl.value = storedAllow;
          if (accelEl) accelEl.textContent = storedAccel;
        });
    } else {
      if (allowlistEl) allowlistEl.value = storedAllow;
      if (accelEl) accelEl.textContent = storedAccel;
    }
  }

  // ----- actions -------------------------------------------------------
  function saveAllowlist() {
    var el = $('allowlist');
    var text = el ? el.value : '';
    writeLocal(LS_ALLOWLIST, text);

    if (hasBridge) {
      Promise.resolve(bridge.save({ allowlist: text, companionShortcut: currentAccel() }))
        .then(function (ok) {
          setStatus($('allowlist-status'), ok === false ? 'Save failed' : 'Saved', ok === false ? 'err' : 'ok');
        })
        .catch(function (err) {
          setStatus($('allowlist-status'), 'Saved locally (IPC error: ' + (err && err.message ? err.message : 'unknown') + ')');
        });
    } else {
      // Standalone: copy to clipboard so the user can paste into config.json.
      copyText(text);
      setStatus($('allowlist-status'), 'Saved to browser storage & clipboard', 'ok');
    }
  }

  function currentAccel() {
    var accelEl = $('accel');
    return accelEl ? accelEl.textContent.trim() : '';
  }

  function saveAccel() {
    var accelEl = $('accel');
    var text = accelEl ? accelEl.textContent.trim() : '';
    writeLocal(LS_ACCEL, text);

    if (hasBridge) {
      Promise.resolve(bridge.save({ allowlist: currentAllowlist(), companionShortcut: text }))
        .then(function () { setStatus($('accel-status'), 'Saved', 'ok'); })
        .catch(function () { setStatus($('accel-status'), 'Saved locally', 'ok'); });
    } else {
      copyText(text);
      setStatus($('accel-status'), 'Copied to clipboard', 'ok');
    }
  }

  function currentAllowlist() {
    var el = $('allowlist');
    return el ? el.value : readLocal(LS_ALLOWLIST);
  }

  function unlockAll() {
    var statusEl = $('unlock-status');
    if (hasBridge && typeof bridge.unlockAll === 'function') {
      Promise.resolve(bridge.unlockAll())
        .then(function (ok) {
          setStatus(statusEl, ok === false ? 'Controller not reachable — run manually' : 'Unlocked', ok === false ? 'err' : 'ok');
        })
        .catch(function () { setStatus(statusEl, 'Run: node unlock/controller.js unlock all', 'err'); });
    } else {
      copyText('node unlock/controller.js unlock all');
      setStatus(statusEl, 'Command copied — run it in a terminal', 'ok');
    }
  }

  function copyText(text) {
    try {
      if (navigator && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text);
        return;
      }
    } catch (_e) { /* fall through */ }
    // Very old fallback.
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (_e) { /* nothing more we can do */ }
  }

  // ----- wire up -------------------------------------------------------
  function wire() {
    var saveAllow = $('save-allowlist');
    var copyAllow = $('copy-allowlist');
    var saveAccel = $('save-accel');
    var unlockAllBtn = $('unlock-all');

    if (saveAllow) saveAllow.addEventListener('click', saveAllowlist);
    if (copyAllow) copyAllow.addEventListener('click', function () { copyText(currentAllowlist()); setStatus($('allowlist-status'), 'Copied', 'ok'); });
    if (saveAccel) saveAccel.addEventListener('click', saveAccel);
    if (unlockAllBtn) unlockAllBtn.addEventListener('click', unlockAll);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { hydrate(); wire(); });
  } else {
    hydrate();
    wire();
  }
})();

/* ============================ WIRING ====================================
 * app/settings.js talks to main.js only through the settings-preload.js bridge.
 *
 * The coordinator must add these IPC handlers to app/main.js:
 *
 *   ipcMain.handle('settings:save', (_e, payload) => {
 *     // payload: { allowlist: string, companionShortcut: string }
 *     // -> write ~/.config/unlockedbrowser/config.json (userData/config.json),
 *     //    same shape main.js already reads on boot. Return true on success.
 *     return true;
 *   });
 *
 *   ipcMain.handle('settings:load', () => ({
 *     allowlist: (fileConfig.allowlist || []).join('\n'),
 *     companionShortcut: fileConfig.companionShortcut || 'CommandOrControl+Shift+Space',
 *   }));
 *
 *   ipcMain.handle('settings:unlock-all', () => {
 *     // spawn the controller CLI so behavior matches `node unlock/controller.js unlock all`
 *     return true;
 *   });
 *
 * app/settings-preload.js exposes window.unlockedSettings = {
 *   save: (payload) => ipcRenderer.invoke('settings:save', payload),
 *   load: () => ipcRenderer.invoke('settings:load'),
 *   unlockAll: () => ipcRenderer.invoke('settings:unlock-all'),
 * };
 *
 * If the bridge is missing, settings.js falls back to localStorage + clipboard,
 * so the page still works standalone in a plain browser.
 * ========================================================================= */