'use strict';
// UnlockedBrowser unlock engine — Linux platform module.
//
// REALITY CHECK (headless server honesty):
// A headless Linux box has no desktop session to unlock by default. There is no desktop session to "unlock" here
// in the GUI sense by default. What IS real:
//   - the state file (~/.local/state/unlockedbrowser/system.json) — the source of
//     truth the controller and `watch` loop share;
//   - `ps`-based detection of the curated "blocked by LDB but allowed here"
//     process list (screen recorders, chat, browsers, terminals);
//   - applyUnlock() / detectDesktopSession() — these DETECT the live desktop
//     session (Hyprland via hyprctl, sway, gnome) and, when one is present, run
//     the real window-manager command to lift a fullscreen/kiosk window. When
//     there is no session they degrade gracefully to a structured {executed, hint}
//     result rather than pretending to touch a display server.
// The kiosk lock itself is done by app/main.js (Electron), not by this module.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

// ---------------------------------------------------------------------------
// State file — the shared "system is unlocked / locked" truth.
// ---------------------------------------------------------------------------

function stateDir() {
  // Respect XDG_STATE_HOME like well-behaved XDG apps, but keep the default.
  return path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'unlockedbrowser');
}

function statePath() {
  return path.join(stateDir(), 'system.json');
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(statePath(), 'utf8'));
  } catch (_e) {
    // No state yet => not yet managed. Controller treats this as "no opinion".
    return null;
  }
}

function writeState(state) {
  const dir = stateDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(statePath(), JSON.stringify(state, null, 2) + '\n');
}

function clearState() {
  try {
    fs.unlinkSync(statePath());
  } catch (_e) {
    /* never existed — fine */
  }
}

// ---------------------------------------------------------------------------
// Curated "blocked by LDB but allowed here" process list.
// The classic Respondus blocklist (chat, recorders, browsers, terminals) —
// the apps we deliberately do NOT block, because UnlockedBrowser's whole
// point is that the machine is yours again.
// ---------------------------------------------------------------------------

const BLOCKED_APPS = [
  { name: 'web browser (firefox)',      pattern: /^firefox/i },
  { name: 'web browser (chromium)',     pattern: /^chromium|^chromium-browser/i },
  { name: 'chat (discord)',             pattern: /^discord/i },
  { name: 'chat (slack)',               pattern: /^slack/i },
  { name: 'chat (telegram)',            pattern: /^telegram|org\.telegram/i },
  { name: 'chat (element/matrix)',      pattern: /^element/i },
  { name: 'screen recorder (obs)',      pattern: /^obs|^obs-studio/i },
  { name: 'screen recorder (kazam)',    pattern: /^kazam/i },
  { name: 'screen recorder (simplescreencast)', pattern: /^simplescreencast/i },
  { name: 'screenshot (flameshot)',     pattern: /^flameshot/i },
  { name: 'screenshot (gnome-screenshot)', pattern: /^gnome-screenshot/i },
  { name: 'videoconferencing (zoom)',  pattern: /^zoom(?:\.mta|\.us)?$/i },
  { name: 'terminal (kitty)',           pattern: /^kitty/i },
  { name: 'terminal (alacritty)',       pattern: /^alacritty/i },
  { name: 'terminal (foot)',            pattern: /^foot(?:server)?$/i },
];

// Real detection via `ps -eo comm=`. Best-effort: a process name that is not
// in `comm` output is simply reported as "not running" — honest, not fatal.
function detectApps() {
  let comms = [];
  try {
    const out = execFileSync('ps', ['-eo', 'comm='], { encoding: 'utf8', timeout: 5000 });
    comms = out.split('\n').map((s) => s.trim()).filter(Boolean);
  } catch (_e) {
    // No `ps` or no permission: degrade gracefully to "all unknown".
    return BLOCKED_APPS.map((a) => ({ ...a, running: false, detected: false }));
  }

  return BLOCKED_APPS.map((app) => {
    const running = comms.some((c) => app.pattern.test(c));
    return { ...app, running, detected: running };
  });
}

// ---------------------------------------------------------------------------
// Desktop-session detection — find the live window manager / compositor.
// Returns { wm: string|'none', available: bool }. Honors XDG_CURRENT_DESKTOP,
// HYPRLAND_INSTANCE_SIGNATURE, WAYLAND_DISPLAY, then falls back to `ps`.
// ---------------------------------------------------------------------------

function detectDesktopSession() {
  // Fast-path: the Hyprland socket signature is only present inside a session.
  if (process.env.HYPRLAND_INSTANCE_SIGNATURE) {
    return { wm: 'hyprland', available: true };
  }

  // XDG_CURRENT_DESKTOP is the spec-blessed answer on most desktops.
  const xdg = (process.env.XDG_CURRENT_DESKTOP || '').toLowerCase();
  if (/hyprland/.test(xdg)) return { wm: 'hyprland', available: true };
  if (/sway/.test(xdg)) return { wm: 'sway', available: true };
  if (/gnome/.test(xdg)) return { wm: 'gnome', available: true };
  if (/kde|plasma/.test(xdg)) return { wm: 'kde', available: true };

  // A live Wayland socket means *some* compositor is present; we can't name it
  // from the env alone, so mark it available but unattributed.
  if (process.env.WAYLAND_DISPLAY) {
    return { wm: 'unknown', available: true };
  }

  // Last resort: sniff the process table for a running compositor.
  try {
    const out = execFileSync('ps', ['-eo', 'comm='], { encoding: 'utf8', timeout: 5000 });
    const comms = out.split('\n').map((s) => s.trim());
    if (comms.some((c) => /^Hyprland$/i.test(c))) return { wm: 'hyprland', available: true };
    if (comms.some((c) => /^sway$/i.test(c))) return { wm: 'sway', available: true };
    if (comms.some((c) => /^gnome-shell$/i.test(c))) return { wm: 'gnome', available: true };
    if (comms.some((c) => /^plasmashell$/i.test(c))) return { wm: 'kde', available: true };
  } catch (_e) {
    /* no ps — fall through to "none" */
  }

  return { wm: 'none', available: false };
}

// ---------------------------------------------------------------------------
// applyUnlock() — actually lift a window-manager fullscreen/kiosk constraint
// on a live Linux desktop. Degrades gracefully with a structured result when
// there is no session to act on.
//
// Returns { executed: bool, hint: string, wm?: string, output?: string }.
// ---------------------------------------------------------------------------

function runHyprctl(args) {
  return execFileSync('hyprctl', args, { encoding: 'utf8', timeout: 5000 });
}

function applyUnlock() {
  const session = detectDesktopSession();

  if (session.wm === 'hyprland' && process.env.HYPRLAND_INSTANCE_SIGNATURE) {
    // We are inside a real Hyprland session. The one command that actually
    // matters: leave fullscreen on the active window. We deliberately do not
    // touch persistent window rules here — only the transient fullscreen state.
    try {
      const out = runHyprctl(['dispatch', 'fullscreen', '0']);
      return {
        executed: true,
        wm: 'hyprland',
        output: out.trim(),
        hint: 'Hyprland: dispatched fullscreen=0 on the active window (left fullscreen/kiosk).',
      };
    } catch (e) {
      return {
        executed: false,
        wm: 'hyprland',
        hint: 'Hyprland socket detected but hyprctl failed: ' + String(e && e.message ? e.message : e),
      };
    }
  }

  if (session.wm === 'sway') {
    try {
      const out = execFileSync('swaymsg', ['fullscreen', 'toggle'], { encoding: 'utf8', timeout: 5000 });
      return {
        executed: true,
        wm: 'sway',
        output: out.trim(),
        hint: 'sway: toggled fullscreen off for the focused window.',
      };
    } catch (e) {
      return {
        executed: false,
        wm: 'sway',
        hint: 'sway socket detected but swaymsg failed: ' + String(e && e.message ? e.message : e),
      };
    }
  }

  if (session.wm === 'gnome') {
    try {
      // GNOME exposes a "fullscreen" state on windows; toggle it off for the
      // active window via the shell's introspectable API (best-effort).
      const out = execFileSync('gdbus', [
        'call', '--session', '--dest', 'org.gnome.Shell',
        '--object-path', '/org/gnome/Shell',
        '--method', 'org.gnome.Shell.Eval',
        'global.display.get_focus_window().toggle_fullscreen();',
      ], { encoding: 'utf8', timeout: 5000 });
      return {
        executed: true,
        wm: 'gnome',
        output: out.trim(),
        hint: 'GNOME: toggled fullscreen off for the focused window.',
      };
    } catch (e) {
      return {
        executed: false,
        wm: 'gnome',
        hint: 'GNOME session but D-Bus Eval failed: ' + String(e && e.message ? e.message : e),
      };
    }
  }

  if (session.wm === 'unknown') {
    return {
      executed: false,
      wm: 'unknown',
      hint: 'A Wayland compositor is present (WAYLAND_DISPLAY set) but we could not name it; set XDG_CURRENT_DESKTOP or use the compositor\'s own fullscreen toggle.',
    };
  }

  // No desktop session (headless box). The honest answer: there is nothing to
  // unlock at the WM level. The state file is the only lever we truly own here.
  return {
    executed: false,
    wm: 'none',
    hint: 'No desktop session (headless). On Linux the state file IS the unlock switch: node unlock/controller.js unlock all. On a real Hyprland desktop, applyUnlock() runs `hyprctl dispatch fullscreen 0`.',
  };
}

// ---------------------------------------------------------------------------
// Cross-platform hints: the exact commands a user would run on macOS / Windows
// to do the equivalent "system unlocked" work. Printed, never executed here.
// ---------------------------------------------------------------------------

function systemHints() {
  return [
    'On macOS (the closest equivalent of "unlock the machine"):',
    '  defaults write com.apple.dock showAppExposeGestureEnabled -bool true',
    '  killall Dock',
    '  # Quit any fullscreen spaces / Stage Manager kiosk state:',
    '  # System Settings > Desktop & Dock > Stage Manager off; then relaunch Finder.',
    '',
    'On Windows (Respondus-style lockdown is enforced by group policies /',
    'the minifilter service, not by us):',
    '  gpedit.msc > User Configuration > Administrative Templates > System',
    '    > "Custom User Interface" / kiosk restrictions: REMOVE the kiosk',
    '    policies (or set them to "Not Configured"), then:',
    '  gpupdate /force',
    '  # If the LockDown minifilter service is still installed:',
    '  sc stop LockDownService && sc delete LockDownService',
    '',
    'On Linux (this host): applyUnlock() runs `hyprctl dispatch fullscreen 0`',
    'on a live Hyprland session; headless, the state file IS the unlock switch:',
    '  cat ' + statePath(),
    '  # The kiosk re-lock is done by: node unlock/controller.js relock',
  ];
}

module.exports = {
  name: 'linux',
  label: 'Linux — state file + ps detection are real; applyUnlock() drives hyprctl/swaymsg/gdbus when a desktop session exists',
  stateDir,
  statePath,
  readState,
  writeState,
  clearState,
  BLOCKED_APPS,
  detectApps,
  systemHints,
  applyUnlock,
  detectDesktopSession,
};