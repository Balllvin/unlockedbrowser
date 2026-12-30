#!/usr/bin/env node
'use strict';
// UnlockedBrowser unlock controller — the INVERSE of Respondus LockDown Browser.
//
// LDB's contract: "LockDown Browser locks the computer."
// Our contract:   "UnlockedBrowser unlocks it. The controller is the unlock
//                 engine; the kiosk (app/main.js) is the lock."
//
// Subcommands:
//   node unlock/controller.js unlock all      — clear every restriction we manage
//   node unlock/controller.js unlock lock <url> — spawn the kiosk lock (Electron)
//   node unlock/controller.js unlock status   — report locked/unlocked state
//   node unlock/controller.js unlock relock   — re-assert the last kiosk lock
//   node unlock/controller.js unlock apps     — list & detect the curated
//                                               "blocked by LDB, allowed here" set
//   node unlock/controller.js unlock watch [--interval <sec>] — reliability loop:
//                                               re-assert lockdown if the kiosk dies
//
// Pure Node stdlib. No npm deps.

const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

// ---------------------------------------------------------------------------
// Platform module selection — load the module matching the current OS.
// ---------------------------------------------------------------------------
const PLATFORM = require(`./platform-${process.platform}.js`);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const K = (s) => `\x1b[1m${s}\x1b[0m`;   // bold
const G = (s) => `\x1b[32m${s}\x1b[0m`;  // green
const Y = (s) => `\x1b[33m${s}\x1b[0m`;  // yellow
const D = (s) => `\x1b[2m${s}\x1b[0m`;   // dim

function nowTs() {
  return new Date().toISOString();
}

function printHelp() {
  console.log(`UnlockedBrowser unlock controller — the inverse of LockDown Browser.

Usage:
  node unlock/controller.js unlock all             clear every restriction we manage
  node unlock/controller.js unlock apply           execute the real platform unlock (WM command)
  node unlock/controller.js unlock lock <url>      start the kiosk lockdown for <url>
  node unlock/controller.js unlock status          report locked/unlocked state
  node unlock/controller.js unlock relock          re-assert lockdown (last URL)
  node unlock/controller.js unlock apps             list the "allowed here" app set + detect running
  node unlock/controller.js unlock watch [--interval <sec>]
                                                   poll state; re-assert kiosk if it dies

Philosophy: LDB locks the computer; UnlockedBrowser unlocks it.
The controller is the unlock engine; the kiosk (app/main.js) is the lock.`);
}

// ---------------------------------------------------------------------------
// `unlock all` — the inverse lockdown proper.
// ---------------------------------------------------------------------------
function cmdUnlockAll() {
  // 1. Clear any *lock* state we manage (kiosk process is the lock; we can't
  //    kill it from here in a detached-safe way — but we can record intent).
  //    Real behavior on this headless box: write the "unlocked" state file.
  PLATFORM.writeState({
    unlocked: true,
    ts: nowTs(),
    platform: PLATFORM.name,
    note: 'system unlocked by UnlockedBrowser controller',
  });

  console.log(G('✓ System unlocked.'));
  console.log(D('  state file: ' + PLATFORM.statePath()));
  console.log(D('  contents:   { unlocked: true, ts: ' + JSON.stringify(nowTs()) + ' }'));
  console.log('');
  console.log('What this means:');
  console.log('  - The controller no longer asserts a lockdown.');
  console.log('  - The kiosk (app/main.js) is free to run — or not run.');
  console.log('  - The curated "blocked by LDB but allowed here" app list is');
  console.log('    visible via `unlock apps`; nothing is force-killed.');
  console.log('');
  console.log('Platform-specific equivalents (printed, not executed):');
  for (const line of PLATFORM.systemHints()) console.log('  ' + line);
}

// ---------------------------------------------------------------------------
// `unlock status`
// ---------------------------------------------------------------------------
function cmdStatus() {
  const st = PLATFORM.readState();
  if (!st) {
    console.log(Y('No state file found — system is unmanaged (neither locked nor unlocked by us).'));
    console.log(D('  expected path: ' + PLATFORM.statePath()));
    console.log(D('  run `unlock all` to set the unlocked state, or `unlock lock <url>` to lock.'));
    return;
  }
  if (st.unlocked) {
    console.log(G('✓ System is UNLOCKED.'));
    console.log(D('  unlocked at: ' + st.ts));
    console.log(D('  platform:    ' + st.platform));
    if (st.note) console.log(D('  note:        ' + st.note));
    return;
  }
  // Locked branch: state file describes the kiosk lock.
  console.log(Y('● System is LOCKED (kiosk exam shell running).'));
  console.log(D('  locked at: ' + (st.ts || 'unknown')));
  if (st.examUrl) console.log(D('  exam URL:  ' + st.examUrl));
  if (st.pid) console.log(D('  kiosk PID: ' + st.pid));
}

// ---------------------------------------------------------------------------
// `unlock lock <url>` — spawn the Electron kiosk as the lock.
// ---------------------------------------------------------------------------
function startKiosk(url, stateExtra) {
  const repoRoot = path.resolve(__dirname, '..');
  const electronBin = path.join(repoRoot, 'node_modules', '.bin', 'electron');
  const mainJs = path.join(repoRoot, 'app', 'main.js');

  if (!fs.existsSync(electronBin)) {
    console.error(Y('Electron binary not found at ' + electronBin));
    console.error('Run `npm install` in ' + repoRoot + ' first.');
    process.exitCode = 1;
    return;
  }

  const args = [mainJs, '--url', url, '--kiosk'];
  const child = spawn(electronBin, args, {
    cwd: repoRoot,
    detached: true,
    stdio: 'ignore',
  });
  child.unref();

  const state = Object.assign({
    unlocked: false,
    ts: nowTs(),
    platform: PLATFORM.name,
    examUrl: url,
    pid: child.pid,
  }, stateExtra || {});
  PLATFORM.writeState(state);

  console.log(G('✓ Kiosk lockdown started.'));
  console.log('  exam URL: ' + url);
  console.log('  kiosk PID: ' + child.pid);
  console.log(D('  state: ' + PLATFORM.statePath()));
  console.log(D('  (the kiosk is the lock; `unlock all` clears our managed state)'));
}

function cmdLock(url) {
  if (!url) {
    console.error('Usage: node unlock/controller.js unlock lock <url>');
    process.exitCode = 1;
    return;
  }
  startKiosk(url);
}

// ---------------------------------------------------------------------------
// `unlock relock` — re-assert lockdown with the last URL from state.
// ---------------------------------------------------------------------------
function cmdRelock() {
  const st = PLATFORM.readState();
  if (!st || !st.examUrl) {
    console.error(Y('No previous exam URL in state — nothing to relock.'));
    console.error('Run `unlock lock <url>` first.');
    process.exitCode = 1;
    return;
  }
  console.log('Re-asserting lockdown for: ' + st.examUrl);
  startKiosk(st.examUrl, { relockedAt: nowTs() });
}

// ---------------------------------------------------------------------------
// `unlock apps` — the curated "blocked by LDB but allowed here" list.
// ---------------------------------------------------------------------------
function cmdApps() {
  console.log(K('Apps Respondus LDB would block — UnlockedBrowser allows them here:'));
  console.log('');
  const detected = PLATFORM.detectApps();
  let runningCount = 0;
  for (const app of detected) {
    const mark = app.running ? G('● running') : D('○ not running');
    if (app.running) runningCount++;
    console.log('  ' + mark + '  ' + app.name);
  }
  console.log('');
  console.log(D(`Detected ${runningCount} of ${detected.length} currently running (via ps on ${PLATFORM.name}).`));
  console.log(D('This list is the inverse of LDB\'s blocklist: these are the things'));
  console.log(D('you are allowed to run while the machine is "unlocked".'));
}

// ---------------------------------------------------------------------------
// `unlock watch` — reliability loop.
// Poll the state file; if we're in a locked state and the kiosk PID is dead,
// respawn it. Honors --interval <sec>.
// ---------------------------------------------------------------------------
function cmdWatch(argv) {
  let intervalSec = 5;
  const i = argv.indexOf('--interval');
  if (i !== -1 && i + 1 < argv.length) intervalSec = parseInt(argv[i + 1], 10) || 5;

  console.log('Watching state file every ' + intervalSec + 's. Ctrl-C to stop.');
  console.log(D('  path: ' + PLATFORM.statePath()));

  const tick = () => {
    const st = PLATFORM.readState();
    if (!st) return; // unmanaged — nothing to do
    if (st.unlocked) return; // unlocked — nothing to do

    // Locked state: check whether the kiosk process is still alive.
    if (!st.pid) return;
    let alive = false;
    try {
      process.kill(st.pid, 0); // signal 0 = existence check
      alive = true;
    } catch (_e) {
      alive = false;
    }
    if (!alive && st.examUrl) {
      console.log(Y('Kiosk PID ' + st.pid + ' is dead — re-asserting lockdown for ' + st.examUrl));
      try {
        startKiosk(st.examUrl, { relockedAt: nowTs(), reason: 'watch: previous kiosk died' });
      } catch (e) {
        console.error('relock failed: ' + e.message);
      }
    }
  };

  tick();
  const t = setInterval(tick, intervalSec * 1000);
  process.on('SIGINT', () => { clearInterval(t); process.exit(0); });
  process.on('SIGTERM', () => { clearInterval(t); process.exit(0); });
}

// ---------------------------------------------------------------------------
// `unlock apply` — actually execute the platform unlock (real WM command where
// available), not just write the state file. This is the real inverse of
// "LockDown Browser locks the computer."
// ---------------------------------------------------------------------------
function cmdApply() {
  console.log(D('Detecting desktop session…'));
  const sess = PLATFORM.detectDesktopSession();
  if (!sess || !sess.available) {
    console.log(Y('No usable desktop session detected on this host (headless).'));
    console.log(D('  The state file is still written so `status`/`watch` behave correctly.'));
  } else {
    console.log(D('  Desktop session: ' + sess.wm));
  }
  const res = PLATFORM.applyUnlock();
  if (res.executed) {
    console.log(G('✓ Unlock applied to the live desktop session (' + res.wm + ').'));
    if (res.output) console.log(D('  ' + String(res.output).trim().split('\n').join('\n  ')));
  } else {
    console.log(Y('Unlock not executed (no desktop session).'));
  }
  if (res.hint) console.log(D('  hint: ' + res.hint));
  // Always record the unlocked state so the rest of the CLI is consistent.
  PLATFORM.writeState({
    unlocked: true,
    ts: nowTs(),
    platform: PLATFORM.name,
    note: 'system unlocked via applyUnlock',
  });
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------
function main() {
  const argv = process.argv.slice(2);
  // Accept both `unlock <cmd>` and bare `<cmd>` forms.
  if (argv[0] === 'unlock') argv.shift();
  const cmd = argv[0];
  const rest = argv.slice(1);

  switch (cmd) {
    case 'all':    cmdUnlockAll(); break;
    case 'apply':  cmdApply(); break;
    case 'lock':   cmdLock(rest[0]); break;
    case 'status': cmdStatus(); break;
    case 'relock': cmdRelock(); break;
    case 'apps':   cmdApps(); break;
    case 'watch':  cmdWatch(rest); break;
    case 'help':
    case '--help':
    case '-h':
    case undefined:
      printHelp();
      break;
    default:
      console.error('Unknown command: ' + cmd);
      printHelp();
      process.exitCode = 1;
  }
}

main();