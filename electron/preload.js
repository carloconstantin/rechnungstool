// Schmale, sichere Brücke zwischen Oberfläche und Windows-Funktionen.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('native', {
  info: () => ipcRenderer.invoke('rb:info'),
  useFolder: folder => ipcRenderer.invoke('rb:useFolder', folder),
  chooseFolder: () => ipcRenderer.invoke('rb:chooseFolder'),
  write: (rel, data) => ipcRenderer.invoke('rb:write', rel, data),
  read: rel => ipcRenderer.invoke('rb:read', rel),
  exists: rel => ipcRenderer.invoke('rb:exists', rel),
  open: rel => ipcRenderer.invoke('rb:open', rel),
  show: rel => ipcRenderer.invoke('rb:show', rel),
  mail: m => ipcRenderer.invoke('rb:mail', m),
  mailTest: () => ipcRenderer.invoke('rb:mailTest'),
  drag: rel => ipcRenderer.send('rb:drag', rel),
});
