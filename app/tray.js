'use strict';
// app/tray.js — Electron system-tray integration for UnlockedBrowser.
//
// This module owns the desktop *tray* layer: it builds a Tray (menu-bar /
// system-tray) icon and wires the four actions the "real desktop app" layer
// exposes:
//
//   • Toggle Lockdown  — flip the main window between kiosk/fullscreen (locked)
//                        and a normal window (unlocked).
//   • Open Settings    — open app/settings.html (the real settings UI).
//   • Unlock All        — spawn the unlock controller CLI (`node
//                        unlock/controller.js unlock all`) so the behavior is
//                        byte-identical to running it from a shell.
//   • Quit              — app.quit().
//
// DESIGN NOTES / WIRING (coordinator owns app/main.js):
//   - Nothing here requires main.js to change to *load*; main.js already
//     constructs the tray indirectly if it calls createTray(). But main.js
//     still needs to handle two IPC channels that the settings page uses, and
//     may pass callbacks. See the WIRING block at the bottom of this file.
//   - createTray(opts) NEVER throws. On a host with no tray support (headless,
//     many Linux/Wayland setups, CI) it returns null and logs a one-line note,
//     so the rest of the app is unaffected.
//
// The icon is a 16x16 RGBA PNG embedded as a base64 string — no binary asset
// is checked in. (Generated programmatically; safe to regenerate any time.)

const path = require('path');

// ---------------------------------------------------------------------------
// 16x16 "unlock" glyph — green padlock-ish mark, transparent background.
// Encoded as a data URI so Tray.setImage() accepts it on every platform.
// ---------------------------------------------------------------------------
const TRAY_ICON_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAKklEQVR4nGNQOhr1nxLMACbIBNQ3QO9a2n9i8KgBowbQ1gBSAfUMoAQDAFMneBSBgqa/AAAAAElFTkSuQmCC';

function trayIconDataURL() {
  return 'data:image/png;base64,' + TRAY_ICON_PNG_BASE64;
}

// Resolve the repo-root unlock controller CLI. This file lives in app/, so the
// controller is at ../unlock/controller.js. We spawn `node` explicitly so we
// never depend on the executable bit or a shell being present.
function controllerCliPath() {
  return path.resolve(__dirname, '..', 'unlock', 'controller.js');
}

function spawnUnlockAll() {
  // Prefer spawning the controller CLI so the tray "Unlock All" produces exactly
  // the same output/state file as `node unlock/controller.js unlock all`.
  try {
    const { spawn } = require('child_process');
    const child = spawn(process.execPath /* node/electron's node */, [controllerCliPath(), 'unlock', 'all'], {
      stdio: 'ignore',
      detached: true,
    });
    child.unref();
    return true;
  } catch (err) {
    // Fallback: never hard-fail. The caller (or coordinator) can still write
    // the state file directly. We surface false so the menu can react if needed.
    return false;
  }
}

// Open the settings page in a fresh BrowserWindow. If Electron's BrowserWindow
// isn't reachable (shouldn't happen when a tray exists, but be defensive), we
// fall back to opening the file via the OS default handler through `openExternal`
// if the app exposes it, and otherwise no-op.
function openSettings(opts) {
  const file = path.join(__dirname, 'settings.html');
  try {
    // Try to reuse the electron module the tray was created from, if provided.
    const electron = opts && opts._electron;
    const BrowserWindow = (electron && electron.BrowserWindow) ||
      (() => { try { return require('electron').BrowserWindow; } catch { return null; } })();
    if (BrowserWindow && typeof BrowserWindow === 'function') {
      const settingsWin = new BrowserWindow({
        width: 760,
        height: 640,
        title: 'UnlockedBrowser — Settings',
        backgroundColor: '#101014',
        autoHideMenuBar: true,
        webPreferences: {
          preload: path.join(__dirname, 'settings-preload.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
          spellcheck: false,
        },
      });
      settingsWin.removeMenu();
      settingsWin.setMenuBarVisibility(false);
      settingsWin.loadFile(file);
      settingsWin.on('closed', () => {});
      return true;
    }
  } catch (_err) { /* fall through */ }
  return false;
}

/**
 * createTray(opts) -> Electron Tray | null
 *
 * @param {object} [opts]
 * @param {object}   [opts.app]           Electron `app` module reference. Used
 *                                            for quit() and to source BrowserWindow.
 * @param {object}   [opts.window]         The main BrowserWindow (exam/kiosk window).
 *                                            Required for "Toggle Lockdown".
 * @param {function} [opts.onToggleLockdown] Optional custom toggle handler.
 * @param {function} [opts.onOpenSettings]  Optional custom settings opener.
 * @param {function} [opts.onQuit]          Optional custom quit handler.
 * @param {boolean}  [opts.headless]        Force-skip tray creation (CI).
 * @param {boolean}  [opts.noTray]          Force-skip tray creation.
 * @param {object}   [opts._electron]      Optional electron module (for BrowserWindow).
 */
function createTray(opts) {
  opts = opts || {};

  // --- Graceful degradation ---------------------------------------------
  if (opts.headless || opts.noTray) return null;

  let electron;
  try {
    electron = opts._electron || require('electron');
  } catch (_err) {
    // Not running inside Electron at all (plain node). Degrade.
    return null;
  }

  const Tray = electron.Tray;
  if (!Tray || typeof Tray !== 'function') {
    // No tray support compiled into this Electron build / platform.
    return null;
  }

  let tray;
  try {
    tray = new Tray(trayIconDataURL());
  } catch (_err) {
    return null;
  }

  const app = opts.app || electron.app;

  // Toggle the main window between locked (kiosk/fullscreen) and unlocked.
  const toggleLockdown = () => {
    try {
      if (typeof opts.onToggleLockdown === 'function') {
        opts.onToggleLockdown();
        return;
      }
      const win = opts.window;
      if (!win || win.isDestroyed()) return;
      // If currently locked -> unlock (normal windowed), else -> lock.
      if (typeof win.isKiosk === 'function' && win.isKiosk()) {
        win.setKiosk(false);
        win.unfullscreen();
      } else if (typeof win.isFullScreen === 'function' && win.isFullScreen()) {
        win.setFullScreen(false);
      } else if (typeof win.setKiosk === 'function' && win.isKiosk) {
        // Never been locked: put it into kiosk/fullscreen.
        win.setKiosk(true);
      } else if (typeof win.setFullScreen === 'function') {
        win.setFullScreen(true);
      }
    } catch (_err) { /* never throw out of a menu action */ }
  };

  const openSettingsFn = () => {
    try {
      if (typeof opts.onOpenSettings === 'function') { opts.onOpenSettings(); return; }
      if (!openSettings(opts)) {
        // Last-resort: try Electron shell.openPath on the html file.
        if (app && typeof app.showItemInFolder === 'function') {
          app.showItemInFolder(path.join(__dirname, 'settings.html'));
        }
      }
    } catch (_err) { /* noop */ }
  };

  const unlockAll = () => { spawnUnlockAll(); };

  const quit = () => {
    try {
      if (typeof opts.onQuit === 'function') { opts.onQuit(); return; }
      if (app && typeof app.quit === 'function') app.quit();
    } catch (_err) { /* noop */ }
  };

  // Build a native context menu. Use Electron Menu if available, else fall back
  // to a trivial menu via tray.setContextMenu on a Menu constructed from items.
  try {
    const Menu = electron.Menu;
    if (Menu && typeof Menu.buildFromTemplate === 'function') {
      const menu = Menu.buildFromTemplate([
        { label: 'Toggle Lockdown', click: toggleLockdown },
        { label: 'Open Settings', click: openSettingsFn },
        { type: 'separator' },
        { label: 'Unlock All', click: unlockAll },
        { type: 'separator' },
        { label: 'Quit', click: quit },
      ]);
      tray.setToolTip('UnlockedBrowser');
      tray.setContextMenu(menu);
      tray.on('click', toggleLockdown);
    } else {
      // Minimal fallback: no Menu API — expose actions via a context menu of
      // native items if the platform supports it, otherwise just a tooltip.
      tray.setToolTip('UnlockedBrowser — use right-click for actions');
    }
  } catch (_err) {
    // Tray construction succeeded but menu failed; keep the tray alive.
  }

  // Electron Tray emits 'context-menu' on some platforms; make sure a click does
  // something useful even without a menu.
  try {
    tray.on('right-click', () => { /* handled via setContextMenu above */ });
  } catch (_err) { /* noop */ }

  return tray;
}

module.exports = {
  createTray,
  trayIconDataURL,
  controllerCliPath,
  spawnUnlockAll,
};

/* ============================ WIRING ====================================
 * Coordinator, app/main.js already exists and is NOT owned here. To finish the
 * desktop-app layer, add the following to main.js:
 *
 *   const { createTray } = require('./tray');
 *
 *   // inside app.whenReady(), after createWindow():
 *   const tray = createTray({
 *     app,                       // Electron app
 *     window: win,               // the main exam/kiosk window
 *     _electron: require('electron'),
 *   });
 *
 *   // main.js must also handle these IPC channels for app/settings.js:
 *   //   ipcMain.handle('settings:save', (e, payload) => { ... })
 *   //     payload: { allowlist: string, companionShortcut: string }
 *   //     -> merge allowlist into config.json (userData/config.json), same
 *   //        shape main.js already reads on boot.
 *   //   ipcMain.handle('settings:load', () => ({ allowlist, companionShortcut }))
 *   //   ipcMain.handle('settings:unlock-all', () => spawn controller 'unlock all')
 *   //
 * NOTE: app/settings.js falls back to localStorage when the IPC bridge is absent,
 * so the settings page renders and works standalone in a plain browser too.
 * ========================================================================= */