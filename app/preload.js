// Preload bridge for the exam shell page AND the companion window.
const { contextBridge, ipcRenderer } = require('electron');

const isCompanion = /companion\.html$/.test(location.pathname);

function companionNavigate(url) {
  // Pure DOM: drives the <webview> in companion.html. NO allowlist is
  // enforced for the companion — this is the escape hatch.
  const wv = document.querySelector('webview');
  if (wv) wv.src = String(url);
}

if (isCompanion) {
  // Companion window: address bar drives a <webview>; it navigates anywhere.
  contextBridge.exposeInMainWorld('unlocked', {
    isCompanion: true,
    navigate: companionNavigate,
    close: () => ipcRenderer.send('companion:close'),
  });
  // Hook used by main.js (companion:navigate IPC) to drive the webview.
  window.__companionNavigate = companionNavigate;
} else {
  // Exam shell page.
  contextBridge.exposeInMainWorld('unlocked', {
    getState: () => ipcRenderer.invoke('exam:get-state'),
    copy: (text) => ipcRenderer.invoke('exam:copy', text),
    getAllowlist: () => ipcRenderer.invoke('exam:read-allowlist'),
    quit: () => ipcRenderer.send('exam:quit'),
    onFocusChange: (cb) => ipcRenderer.on('focus', (_e, s) => cb(s)),
    // INVERSE feature: toggle the always-on-top escape-hatch window.
    toggleCompanion: () => ipcRenderer.send('companion:toggle'),
    companionOpen: () => ipcRenderer.invoke('companion:is-open'),
  });
}