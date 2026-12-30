'use strict';
// UnlockedBrowser unit tests — pure-logic checks that don't need Electron.
//
// These document and verify the behavioral contract of the pieces that are
// testable without a display: the allowlist origin-matching rules used by the
// kiosk, and the inverse controller's state-file semantics.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

let passed = 0;
function ok(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.log('  ✗ ' + name + ' — ' + e.message); process.exitCode = 1; }
}

// ---------------------------------------------------------------------------
// 1. Allowlist origin matching — same rule the kiosk uses (app/main.js):
//    navigation is allowed iff new URL(url).origin is in the allow set.
//    We re-implement it here to pin the expected edge-case behavior.
// ---------------------------------------------------------------------------
const originOf = (u) => { try { return new URL(u).origin; } catch { return null; } };

console.log('unit: allowlist origin matching');
ok('exact origin matches', () => assert.strictEqual(originOf('https://exam.edu/x'), 'https://exam.edu'));
ok('different subdomain is a different origin', () => assert.notStrictEqual(originOf('https://quiz.exam.edu'), 'https://exam.edu'));
ok('port changes the origin', () => assert.notStrictEqual(originOf('http://127.0.0.1:8080'), 'http://127.0.0.1'));
ok('scheme changes the origin', () => assert.notStrictEqual(originOf('https://exam.edu'), 'http://exam.edu'));
ok('malformed URL yields null (=> blocked)', () => assert.strictEqual(originOf('not a url'), null));
ok('empty string yields null (=> blocked)', () => assert.strictEqual(originOf(''), null));
ok('path does not affect origin', () => assert.strictEqual(originOf('https://exam.edu/a/b/c'), originOf('https://exam.edu')));

// ---------------------------------------------------------------------------
// 2. Inverse controller state-file semantics — exercised through the real CLI
//    so we test the shipped code, not a copy.
// ---------------------------------------------------------------------------
console.log('unit: unlock controller state semantics');
const CONTROLLER = path.join(__dirname, '..', 'unlock', 'controller.js');
const runCtl = (...args) => execFileSync(process.execPath, [CONTROLLER, ...args], { encoding: 'utf8' });
const statePath = path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'unlockedbrowser', 'system.json');

// Force the controller to use a temp state dir by pointing XDG_STATE_HOME at it.
const tmpState = fs.mkdtempSync(path.join(os.tmpdir(), 'unlocked-state-'));
const env = { ...process.env, XDG_STATE_HOME: tmpState };
const runCtlEnv = (...args) => execFileSync(process.execPath, [CONTROLLER, ...args], { encoding: 'utf8', env });

ok('status with no state reports unmanaged', () => {
  const out = runCtlEnv('status');
  assert.match(out, /unmanaged/i);
});
ok('`unlock all` writes an unlocked state file', () => {
  runCtlEnv('unlock', 'all');
  const st = JSON.parse(fs.readFileSync(path.join(tmpState, 'unlockedbrowser', 'system.json'), 'utf8'));
  assert.strictEqual(st.unlocked, true);
  assert.ok(typeof st.ts === 'string');
});
ok('`status` after unlock all reports UNLOCKED', () => {
  assert.match(runCtlEnv('status'), /UNLOCKED/);
});
ok('`unlock apps` lists the curated blocklist inverse', () => {
  const out = runCtlEnv('apps');
  assert.match(out, /discord/i);
  assert.match(out, /firefox/i);
});

// cleanup
fs.rmSync(tmpState, { recursive: true, force: true });

console.log(`unit: ${passed} assertions passed${process.exitCode ? ' (with failures)' : ''}`);