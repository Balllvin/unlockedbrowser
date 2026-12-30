'use strict';
// UnlockedBrowser unlock engine — Windows (win32) platform module.
//
// REAL on a Windows desktop session:
//   - readState/writeState against %LOCALAPPDATA%\UnlockedBrowser\system.json
//   - detectApps via `tasklist /FO CSV /NH`
//   - applyUnlock() runs the real gpupdate / sc commands through execFileSync
//     with a try/catch so it NEVER throws (headless / cross-compile safe).
// On a headless CI box this file is loaded only for structural parity, so every
// command is guarded and degrades to a structured {executed, hint} result.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

function stateDir() {
  return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'UnlockedBrowser');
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

// Real Windows detection via `tasklist /FO CSV /NH`. Best-effort: if tasklist is
// unavailable (cross-compiled build) we degrade to "all unknown" rather than throw.
function detectApps() {
  let names = [];
  try {
    const out = execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8', timeout: 8000 });
    names = out
      .split('\n')
      .map((line) => {
        // CSV rows: "Image Name","PID","Mem Usage",... — strip quotes, take column 1.
        const m = line.match(/^"([^"]+)"/);
        return m ? m[1] : '';
      })
      .filter(Boolean);
  } catch (_e) {
    // No `tasklist` or no permission: degrade gracefully to "all unknown".
    return BLOCKED_APPS.map((a) => ({ ...a, running: false, detected: false }));
  }

  return BLOCKED_APPS.map((app) => {
    const running = names.some((n) => app.pattern.test(n.replace(/\.exe$/i, '')));
    return { ...app, running, detected: running };
  });
}

// Detect whether we are on a real interactive Windows session. There is no clean
// "is a desktop present" env probe, so we rely on tasklist actually answering.
// Returns { wm: 'windows'|'none', available: bool }.
function detectDesktopSession() {
  try {
    execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8', timeout: 8000 });
    return { wm: 'windows', available: true };
  } catch (_e) {
    return { wm: 'none', available: false };
  }
}

function run(cmd, args) {
  try {
    const out = execFileSync(cmd, args, { encoding: 'utf8', timeout: 15000 });
    return { ok: true, output: out.trim() };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

// applyUnlock() — the real Windows "unlock the machine" sequence. Never throws:
// every command is guarded and results are collected into a structured report.
// Returns { executed: bool, hint: string, steps: Array<{cmd, ok}> }.
function applyUnlock() {
  const steps = [];

  // 1. Force-refresh group policies so a just-removed kiosk restriction applies.
  steps.push({
    cmd: 'gpupdate /force',
    ...run('gpupdate', ['/force']),
  });

  // 2. Stop then delete the LockDown minifilter service, if it is installed.
  steps.push({
    cmd: 'sc stop LockDownService',
    ...run('sc', ['stop', 'LockDownService']),
  });
  steps.push({
    cmd: 'sc delete LockDownService',
    ...run('sc', ['delete', 'LockDownService']),
  });

  const executed = steps.some((s) => s.ok);
  const hint = executed
    ? 'Windows: group policies refreshed and LockDownService stop/delete attempted (missing service is fine).'
    : 'Windows: could not run gpupdate/sc (headless / cross-compiled build). Set the kiosk group policies to Not Configured via gpedit.msc manually.';

  return {
    executed,
    wm: detectDesktopSession().wm,
    hint,
    steps,
  };
}

function systemHints() {
  return [
    'Windows equivalent of "system unlocked":',
    '  gpedit.msc > User Configuration > Administrative Templates > System:',
    '  set the kiosk / "Custom User Interface" policies to Not Configured, then:',
    '  gpupdate /force',
    '  sc stop LockDownService && sc delete LockDownService',
    '  # Then relaunch the UnlockedBrowser kiosk if you want the lock back:',
    '  # node unlock/controller.js relock',
  ];
}

module.exports = {
  name: 'win32',
  label: 'Windows — real tasklist detection + guarded gpupdate/sc commands via execFileSync',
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