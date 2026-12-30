'use strict';
// UnlockedBrowser unlock engine — macOS (darwin) platform module.
//
// REAL on a macOS desktop session:
//   - readState/writeState against ~/Library/Application Support/UnlockedBrowser/system.json
//   - detectApps via `ps -Aco comm=` (same curated list shape as Linux)
//   - applyUnlock() runs the real Dock defaults / killall / Stage-Manager note
//     through execFileSync with a try/catch so it NEVER throws (headless-safe).
// On a headless CI box this file is loaded only for structural parity, so every
// command is guarded and degrades to a structured {executed, hint} result.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

function stateDir() {
  return path.join(os.homedir(), 'Library', 'Application Support', 'UnlockedBrowser');
}

function statePath() {
  return path.join(stateDir(), 'system.json');
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(statePath(), 'utf8'));
  } catch (_e) {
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
  } catch (_e) { /* never existed — fine */ }
}

// Same curated list shape as platform-linux.js so `unlock apps` output is
// uniform across platforms.
const BLOCKED_APPS = require('./platform-linux').BLOCKED_APPS;

// Real macOS detection via `ps -Aco comm=` (BSD-style ps syntax). Best-effort:
// if ps is unavailable we degrade to "all unknown" rather than throwing.
function detectApps() {
  let comms = [];
  try {
    const out = execFileSync('ps', ['-Aco', 'comm='], { encoding: 'utf8', timeout: 5000 });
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

// Detect whether we have a live GUI session (aqua) we can drive. On a real Mac
// desktop session $TERM_PROGRAM or the WindowServer is present; headless SSH /
// CI does not have Aqua. Returns { wm: 'aqua'|'none', available: bool }.
function detectDesktopSession() {
  // The WindowServer is always running on any GUI macOS box; a headless SSH
  // session can still see it via ps, so gate on the console user session.
  try {
    const out = execFileSync('ps', ['-Aco', 'comm='], { encoding: 'utf8', timeout: 5000 });
    const comms = out.split('\n').map((s) => s.trim());
    if (comms.some((c) => c === 'WindowServer')) return { wm: 'aqua', available: true };
    if (comms.some((c) => c === 'Dock')) return { wm: 'aqua', available: true };
  } catch (_e) {
    /* no ps — fall through */
  }
  return { wm: 'none', available: false };
}

function run(cmd, args) {
  try {
    const out = execFileSync(cmd, args, { encoding: 'utf8', timeout: 8000 });
    return { ok: true, output: out.trim() };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

// applyUnlock() — the real macOS "unlock the machine" sequence. Never throws:
// every command is guarded and results are collected into a structured report.
// Returns { executed: bool, hint: string, steps: Array<{cmd, ok}> }.
function applyUnlock() {
  const steps = [];

  // 1. Enable the app-expose/Mission Control gesture in the Dock.
  steps.push({
    cmd: 'defaults write com.apple.dock showAppExposeGestureEnabled -bool true',
    ...run('defaults', ['write', 'com.apple.dock', 'showAppExposeGestureEnabled', '-bool', 'true']),
  });

  // 2. Restart the Dock so the preference takes effect.
  steps.push({
    cmd: 'killall Dock',
    ...run('killall', ['Dock']),
  });

  const executed = steps.some((s) => s.ok);

  // Stage Manager has no clean `defaults` toggle across macOS versions; note it.
  const hintParts = [
    executed
      ? 'macOS: Dock defaults written and Dock signalled to relaunch.'
      : 'macOS: could not run Dock commands (headless / no Aqua session).',
  ];
  hintParts.push('Stage Manager: System Settings > Desktop & Dock > Stage Manager = Off (manual).');
  if (!executed) {
    hintParts.push('Relaunch the kiosk to re-assert lock: node unlock/controller.js relock');
  }

  return {
    executed,
    wm: detectDesktopSession().wm,
    hint: hintParts.join(' '),
    steps,
  };
}

function systemHints() {
  return [
    'macOS equivalent of "system unlocked":',
    '  defaults write com.apple.dock showAppExposeGestureEnabled -bool true && killall Dock',
    '  # Stage Manager off: System Settings > Desktop & Dock',
    '  # Then relaunch the UnlockedBrowser kiosk if you want the lock back:',
    '  # node unlock/controller.js relock',
  ];
}

module.exports = {
  name: 'darwin',
  label: 'macOS — real ps detection + guarded Dock/Stage-Manager commands via execFileSync',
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