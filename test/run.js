'use strict';
// UnlockedBrowser test runner — runs every test file in test/ and reports.
// Exit 0 only if every suite passes.
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');

const TESTS = ['smoke.js', 'unit.js', 'integration.js'];
let failed = 0;

for (const t of TESTS) {
  const file = path.join(__dirname, t);
  if (!fs.existsSync(file)) {
    console.log(`\n=== ${t}: MISSING ===`);
    failed++;
    continue;
  }
  console.log(`\n=== ${t} ===`);
  const r = spawnSync(process.execPath, [file], { stdio: 'inherit' });
  if (r.status !== 0) failed++;
}

console.log(`\n=== SUMMARY: ${TESTS.length - failed}/${TESTS.length} suites passed ===`);
process.exit(failed ? 1 : 0);