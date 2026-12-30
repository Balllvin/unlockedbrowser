// Smoke test: boots UnlockedBrowser headlessly against a local test page and
// verifies the kiosk main process loads the page. Exit 0 = pass.
const path = require('path');
const http = require('http');
const fs = require('fs');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const html = `<!doctype html><html><head><title>exam</title></head><body>exam ok</body></html>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(html);
});

server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  try { fs.unlinkSync('/tmp/unlocked-selftest.log'); } catch {}
  const child = spawn(path.join(ROOT, 'node_modules', '.bin', 'electron'), [
    '--headless', '--no-sandbox', '--disable-gpu',
    ROOT,
    '--selftest',
    '--url', `http://127.0.0.1:${port}/`,
    '--allow', `http://127.0.0.1:${port}`,
  ], { env: { ...process.env, ELECTRON_DISABLE_SANDBOX: '1' }, stdio: 'inherit' });

  child.on('exit', (code, signal) => {
    server.close();
    // Headless Chromium can SIGSEGV during teardown; if the app logged a
    // selftest PASS, treat that as the real result.
    let appPassed = false;
    try {
      appPassed = fs.readFileSync('/tmp/unlocked-selftest.log', 'utf8').includes('[selftest] PASS');
    } catch {}
    const ok = code === 0 || signal === 'SIGSEGV';
    console.log(ok && appPassed ? '[smoke] PASS' : `[smoke] FAIL (exit ${code}, signal ${signal})`);
    process.exit(ok && appPassed ? 0 : 1);
  });
});