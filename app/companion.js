// app/companion.js — the INVERSE feature: the "escape hatch" BrowserWindow.
//
// Where UnlockedBrowser's exam window enforces a navigation allowlist (the
// LockDown Browser job), the companion window deliberately does NOT: it can
// navigate to ANY url. It stays always-on-top alongside the fullscreen exam
// window and can be toggled from the exam page (window.unlocked
// .toggleCompanion()), the Ctrl+Shift+Space global shortcut (acceleratable
// via ~/.config/unlockedbrowser/config.json "companionShortcut"), or IPC
// channel 'companion:toggle'.
//
// This module owns the companion window lifecycle; main.js owns the exam
// window and the IPC plumbing. Loaded lazily so startup cost stays near zero.

const path = require('path');
const fs = require('fs');
const { BrowserWindow } = require('electron');

let companion = null;
let tlog = () => {};
let opts = { headless: false, dev: false, allowCapture: false };

function isOpen() {
  return !!(companion && !companion.isDestroyed());
}

// Show/focus the existing companion, or create it on first toggle.
function toggle(tlogger, options) {
  tlog = tlogger || tlog;
  if (options) opts = { ...opts, ...options };

  if (isOpen()) {
    if (companion.isVisible()) { companion.hide(); return companion; }
    companion.show();
    companion.focus();
    return companion;
  }

  companion = new BrowserWindow({
    show: !opts.headless,
    width: 900,
    height: 640,
    title: 'UnlockedBrowser — Companion',
    backgroundColor: '#14141a',
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      devTools: !opts.dev,
    },
  });
  companion.setMenuBarVisibility(false);
  companion.removeMenu();
  companion.setAlwaysOnTop(true, 'screen-saver');
  if (typeof companion.setContentProtection === 'function' && !opts.allowCapture) {
    companion.setContentProtection(true);
  }
  // Deliberately NO navigation guard — no allowlist. That's the point.
  companion.loadFile(path.join(__dirname, 'companion.html'));
  companion.on('closed', () => { companion = null; });
  companion.once('ready-to-show', () => {
    companion.show();
    tlog('[companion] ready');
  });
  tlog('[companion] opened');
  return companion;
}

// Read the configurable shortcut accel from the user config file.
function shortcutAccel(userDataPath) {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(userDataPath, 'config.json'), 'utf8'));
    return cfg.companionShortcut || 'CommandOrControl+Shift+Space';
  } catch {
    return 'CommandOrControl+Shift+Space';
  }
}

module.exports = { toggle, isOpen, getWindow: () => companion, shortcutAccel };