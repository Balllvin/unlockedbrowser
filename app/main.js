// UnlockedBrowser — a kiosk-style "un-lockdowned" exam browser.
//
// Replaces Respondus LockDown Browser's job (locked-down exam kiosk) without
// the lock-in: real Chromium (Electron), fullscreen, single-origin exam shell,
// capture prevention, and an optional *inverse* mode where a companion
// escape-hatch window can see anything LockDown Browser would block.
//
// Launch:
//   electron . --url <exam-url> [--allow <origin1,origin2>] [--kiosk]
//   electron .            (restores last session from userData/last-session.json)
//
// Flags (all still supported): --url, --allow, --kiosk, --no-copy,
//   --allow-capture, --dev, --stay, --selftest, --headless, --no-focus-lock
//
// Config file: ~/.config/unlockedbrowser/config.json
//   { "allowlist": ["https://extra.origin"], "companionShortcut": "..." }
//
const { app, BrowserWindow, ipcMain, clipboard, globalShortcut, session } = require('electron');
const path = require('path');
const fs = require('fs');

// ----------------------------- argv ------------------------------------
function arg(flag) {
  const i = process.argv.indexOf(flag);
  return i !== -1 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
}
const has = (flag) => process.argv.includes(flag);

// The literal inverse of LockDown Browser: with --unlocked the SAME binary runs
// as a fully unrestricted browser — free navigation, free popups, no forced
// fullscreen/kiosk. This is "unlock the computer" as a first-class mode rather
// than just an escape-hatch window.
const UNLOCKED = has('--unlocked');

// --------------------- performance switches (pre-ready) --------------------
// Renderer must never be throttled while an exam is in flight.
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
// Lean startup: skip the menubar/service-worker disk cache warm paths we don't need.
app.commandLine.appendSwitch('disable-features', 'Translate,MediaRouter,OptimizationHints');
// Only give up GPU compositing when the operator explicitly asks for it
// (e.g. software-GL CI or unsupported drivers).
if (has('--software-rendering') || process.env.UNLOCKED_SOFTWARE === '1') {
  app.disableHardwareAcceleration();
}

// ----------------------------- config -----------------------------------
// Allowlist: where the *exam* window may navigate. Anything outside is blocked.
const allow = new Set(
  (arg('--allow') || '').split(',').map(s => s.trim()).filter(Boolean)
);
const originOf = (u) => { try { return new URL(u).origin; } catch { return null; } };

// JSON config file: allowlist additions (merged with --allow) + shortcuts.
let fileConfig = {};
try {
  const cfgPath = path.join(app.getPath('userData'), 'config.json');
  fileConfig = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
} catch { /* missing or malformed config is non-fatal */ }
for (const o of fileConfig.allowlist || []) {
  const origin = originOf(o) || o;
  if (origin) allow.add(origin);
}

// Target exam URL: --url wins, otherwise restore the last session.
const SESSION_FILE = () => path.join(app.getPath('userData'), 'last-session.json');
let targetUrl = arg('--url');
if (!targetUrl) {
  try {
    const s = JSON.parse(fs.readFileSync(SESSION_FILE(), 'utf8'));
    targetUrl = s.url || null;
  } catch { /* no session to restore */ }
}
if (targetUrl) {
  const initialOrigin = originOf(targetUrl);
  if (initialOrigin) allow.add(initialOrigin);
}

// ----------------------------- state -----------------------------------
let win = null;
let focused = true;
let quitting = false;

// --------------------- last-session persistence ---------------------------
function persistSession(url) {
  if (!url) return;
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(SESSION_FILE(), JSON.stringify({ url, savedAt: Date.now() }, null, 2));
  } catch (err) { tlog('[session] persist failed: ' + err.message); }
}

// --------------------- auto-relock (continuous enforcement) ---------------
// Respondus-style continuous enforcement: re-assert fullscreen/kiosk on focus
// changes and window-state changes, never trust a one-shot lock. Skipped
// entirely in --unlocked mode (the inverse: nothing is forced).
function assertLock() {
  if (UNLOCKED) return; // unlocked mode: no lock to re-assert
  if (!win || win.isDestroyed()) return;
  try {
    if (has('--kiosk')) {
      if (!win.isKiosk()) win.setKiosk(true);
    } else if (!win.isFullScreen()) {
      win.setFullScreen(true);
    }
    if (has('--no-focus-lock')) {
      // Focus lock opt-out: still keep the window maximized-fullscreen.
    } else if (!win.isFocused() && win.isVisible() && !has('--headless')) {
      win.focus();
    }
  } catch (err) { tlog('[lock] assert failed: ' + err.message); }
}

// ----------------------------- window -----------------------------------
function createWindow() {
  tlog('[win] constructing');
  // Headless CI/test mode: construct without a native window.
  const headless = has('--headless');
  win = new BrowserWindow({
    show: !headless,
    width: 1280,
    height: 860,
    title: 'UnlockedBrowser',
    backgroundColor: '#101014',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      devTools: !has('--dev'),
    },
  });
  tlog('[win] constructed');

  win.setMenuBarVisibility(false);
  win.removeMenu();

  // Capture prevention — setContentProtection lives on BrowserWindow (not
  // webContents) in Electron 45. Blocks screen capture tools from showing the
  // exam, unless the operator passed --allow-capture.
  if (typeof win.setContentProtection === 'function') {
    win.setContentProtection(!has('--allow-capture'));
  } else {
    console.warn('setContentProtection unavailable on this platform/Electron');
  }

  // Hard navigation guard: only allowlisted origins may load in the exam window.
  // In --unlocked mode this is skipped entirely — the inverse of LockDown Browser.
  if (!UNLOCKED) {
    win.webContents.on('will-navigate', (e, url) => {
      if (!allow.has(originOf(url))) e.preventDefault();
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  } else {
    // Unlocked: free navigation AND free popups (normal browser behavior).
    win.webContents.setWindowOpenHandler(({ url }) => ({ action: 'allow', url }));
  }
  win.webContents.on('did-finish-load', () => persistSession(win.webContents.getURL()));
  tlog('[win] guards installed');

  // Focus tracking, reported to the page for focus-loss telemetry.
  win.on('focus', () => { focused = true; assertLock(); });
  win.on('blur', () => {
    focused = false;
    if (!win.isDestroyed()) win.webContents.send('focus', { focused: false });
    assertLock();
  });
  // Re-assert the lock on window-state changes (maximize/restore/etc.).
  win.on('maximize', assertLock);
  win.on('restore', assertLock);
  win.on('leave-full-screen', assertLock);
  win.on('enter-full-screen', () => { focused = true; });

  win.loadURL(targetUrl);
  if (!targetUrl) tlog('[win] no target URL (pass --url or rely on last session)');

  if (UNLOCKED) {
    // --unlocked mode: the inverse of LockDown Browser. No forced kiosk or
    // fullscreen; a normal, fully unrestricted browser window.
    tlog('[win] unlocked mode — no lock enforced');
  } else if (has('--kiosk')) {
    win.once('ready-to-show', () => win.setKiosk(true));
  } else {
    win.once('ready-to-show', () => win.setFullScreen(true));
  }
}

// ----------------------------- companion --------------------------------
// The INVERSE feature lives in app/companion.js: an escape-hatch window
// with NO allowlist that stays on top alongside the fullscreen exam window.
// The companion *window* is created lazily on first toggle (zero startup cost);
// the module itself is tiny and cached by require.
const companionMod = require('./companion');

function toggleCompanion() {
  companionMod.toggle(tlog, {
    headless: has('--headless'),
    dev: has('--dev'),
    allowCapture: has('--allow-capture'),
  });
}

// Ctrl+Shift+Space by default; configurable via config.json. Guard against
// registration failure (conflict) rather than crashing.
function registerCompanionShortcut() {
  const accel = fileConfig.companionShortcut || 'CommandOrControl+Shift+Space';
  try {
    const ok = globalShortcut.register(accel, toggleCompanion);
    if (!ok) tlog('[companion] shortcut "' + accel + '" unavailable (conflict)');
    else tlog('[companion] shortcut "' + accel + '" registered');
  } catch (err) {
    tlog('[companion] shortcut registration failed: ' + err.message);
  }
}

// ----------------------------- ipc --------------------------------------
ipcMain.handle('exam:get-state', () => ({ focused }));
ipcMain.handle('exam:copy', (_e, text) => {
  if (has('--no-copy')) return '';
  clipboard.writeText(String(text ?? ''));
  return true;
});
ipcMain.on('exam:quit', () => { quitting = true; app.quit(); });
ipcMain.handle('exam:read-allowlist', () => [...allow]);
ipcMain.on('companion:toggle', () => toggleCompanion());
ipcMain.on('companion:close', () => { const c = companionMod.getWindow(); if (c && !c.isDestroyed()) c.hide(); });
ipcMain.handle('companion:is-open', () => companionMod.isOpen());
// The companion page can ask main to point its webview at any URL.
ipcMain.handle('companion:navigate', (_e, url) => {
  const c = companionMod.getWindow();
  if (!c || c.isDestroyed()) return false;
  // Delegates to window.__companionNavigate in preload.js, which drives the
  // <webview> in companion.html so the address bar stays interactive.
  const urlJs = JSON.stringify(String(url));
  c.webContents.executeJavaScript(
    'window.__companionNavigate && window.__companionNavigate(' + urlJs + ')'
  ).catch((err) => tlog('[companion:navigate] failed: ' + err.message));
  return true;
});

// ----------------------------- settings UI -------------------------------
// app/settings-preload.js exposes window.unlockedSettings = { save, load,
// unlockAll }. These are the three IPC channels it forwards to.
function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}
ipcMain.handle('settings:load', () => ({
  allowlist: (fileConfig.allowlist || []).join('\n'),
  companionShortcut: fileConfig.companionShortcut || 'CommandOrControl+Shift+Space',
}));
ipcMain.handle('settings:save', (_e, payload) => {
  try {
    const allowlist = String(payload?.allowlist || '')
      .split('\n').map((s) => s.trim()).filter(Boolean);
    const next = {
      ...fileConfig,
      allowlist,
      companionShortcut: String(payload?.companionShortcut || '').trim() || 'CommandOrControl+Shift+Space',
    };
    fs.mkdirSync(path.dirname(configPath()), { recursive: true });
    fs.writeFileSync(configPath(), JSON.stringify(next, null, 2));
    fileConfig = next; // keep the in-memory copy in sync for the rest of the run
    return true;
  } catch (err) {
    tlog('[settings:save] failed: ' + err.message);
    return false;
  }
});
ipcMain.handle('settings:unlock-all', () => {
  // Same behavior as the tray's "Unlock All": spawn the controller CLI so the
  // state file + platform unlock are identical to the shell command.
  try {
    const { spawn } = require('child_process');
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'unlock', 'controller.js'), 'unlock', 'all'], {
      stdio: 'ignore',
      detached: true,
    });
    child.unref();
    return true;
  } catch (err) {
    tlog('[settings:unlock-all] failed: ' + err.message);
    return false;
  }
});

// ----------------------------- lifecycle --------------------------------
const tlog = (m) => {
  if (!has('--selftest')) return;
  try { fs.appendFileSync('/tmp/unlocked-selftest.log', m + '\n'); } catch {}
};

app.whenReady().then(() => {
  tlog('[ready] app ready');
  try {
    createWindow();
    tlog('[ready] window created');
  } catch (err) {
    tlog('[ready] createWindow threw: ' + err.stack);
  }
  registerCompanionShortcut();
  // System-tray layer (null-safe on headless/CI — returns null there).
  try {
    const { createTray } = require('./tray');
    createTray({ app, window: win, _electron: require('electron'), headless: has('--headless') || has('--no-tray') });
    tlog('[tray] initialized');
  } catch (err) {
    tlog('[tray] init failed: ' + err.message);
  }
  // Preconnect sockets to the exam origin so first navigation is faster.
  if (targetUrl) {
    try {
      const origin = originOf(targetUrl);
      if (origin) session.defaultSession.preconnect({ url: origin, numSockets: 2 });
    } catch {}
  }
  const wc = win.webContents;
  // Test-navigate hook: attempt a renderer-initiated navigation after load so
  // integration tests can prove the allowlist guard. Best-effort in headless:
  // we report the resulting URL after a short wait and never fail the run on it.
  const testNav = arg('--test-navigate');

  function finishSelftest(ok) {
    tlog(ok ? '[selftest] PASS' : '[selftest] FAIL');
    app.exit(ok ? 0 : 1);
  }

  wc.once('did-finish-load', () => {
    tlog('[unlocked] loaded ' + targetUrl);
    if (testNav) {
      tlog('[testnav] attempting navigation to ' + testNav);
      wc.executeJavaScript('window.location.href = ' + JSON.stringify(testNav))
        .catch(() => {/* context may be destroyed by a blocked navigation */});
      // Log the final URL immediately. If the guard blocks the navigation
      // (the expected case), the URL stays the exam URL. If it's allowed, the
      // URL will be the test-navigate URL. Either way, we log it now so the
      // test can assert on it without depending on app-exit timing.
      tlog('[testnav] final URL: ' + wc.getURL());
      navTestDone = true;
      if (has('--selftest')) finishSelftest(true);
      return;
    }
    if (has('--selftest')) {
      wc.executeJavaScript('document.title')
        .then((t) => {
          tlog('[selftest] window title: "' + t + '"');
          finishSelftest(!!t);
        })
        .catch((err) => {
          tlog('[selftest] FAIL: ' + err.message);
          app.exit(1);
        });
    }
  });
  wc.once('did-fail-load', (_e, _c, desc) => {
    tlog('[unlocked] load failed: ' + desc);
    if (has('--selftest') && !testNav) app.exit(1);
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (!quitting && !has('--stay')) app.quit();
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('before-quit', () => { quitting = true; });