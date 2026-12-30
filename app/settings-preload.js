'use strict';
// app/settings-preload.js — context-isolated bridge for app/settings.html.
//
// Exposes a minimal `unlockedSettings` API to the settings renderer. The actual
// persistence lives in app/main.js behind the IPC channels documented at the
// bottom of app/settings.js. This file only forwards across the context bridge.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('unlockedSettings', {
  // payload: { allowlist: string, companionShortcut: string }
  save: (payload) => ipcRenderer.invoke('settings:save', payload),
  load: () => ipcRenderer.invoke('settings:load'),
  unlockAll: () => ipcRenderer.invoke('settings:unlock-all'),
});