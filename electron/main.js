// Rechnungstool – Windows-Programm (Electron-Hauptprozess)
'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const F = require('./files');

const SMOKE = process.argv.indexOf('--smoke-test');
const isSmoke = SMOKE !== -1;

if (!isSmoke && !app.requestSingleInstanceLock()) { app.quit(); }

let win = null;
let cfgFile = null;
let cfg = {};
const folder = () => cfg.folder || '';

// Vorgabe vom Administrator (z. B. per RMM verteilt): C:\ProgramData\Rechnungstool\firmendaten.json
function presetText() {
  try {
    const f = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Rechnungstool', 'firmendaten.json');
    if (fs.existsSync(f) && fs.statSync(f).size < 10 * 1024 * 1024) return fs.readFileSync(f, 'utf8');
  } catch (e) { /* ignorieren */ }
  return null;
}

function info() {
  const suggestion = path.join(app.getPath('documents'), 'Rechnungen');
  return {
    version: app.getVersion(),
    folder: folder(),
    folderExists: !!folder() && fs.existsSync(folder()),
    suggestion,
    suggestionHasData: F.hasData(suggestion),
    preset: presetText(),
  };
}
function setFolder(p) {
  fs.mkdirSync(p, { recursive: true });
  cfg.folder = p;
  F.saveConfig(cfgFile, cfg);
  return info();
}
const err = e => ({ name: e.name || 'Error', code: e.code, message: e.message });

// ---------- E-Mail über das Standard-E-Mail-Programm (Simple MAPI, siehe mail.ps1)
function mailScript() {
  return app.isPackaged ? path.join(process.resourcesPath, 'mail.ps1') : path.join(__dirname, 'mail.ps1');
}
function runMail(link) {
  return new Promise(resolve => {
    if (process.platform !== 'win32') return resolve(99);
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    execFile(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', mailScript(), link],
      { windowsHide: true }, e => resolve(e ? (typeof e.code === 'number' ? e.code : 98) : 0));
  });
}

function registerIpc() {
  ipcMain.handle('rb:info', () => info());
  ipcMain.handle('rb:useFolder', (e, p) => { try { return setFolder(p); } catch (x) { return null; } });
  ipcMain.handle('rb:chooseFolder', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Rechnungsordner auswählen',
      defaultPath: folder() && fs.existsSync(path.dirname(folder())) ? path.dirname(folder()) : app.getPath('documents'),
      buttonLabel: 'Diesen Ordner verwenden',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    return setFolder(r.filePaths[0]);
  });
  ipcMain.handle('rb:write', (e, rel, data) => { try { F.writeAtomic(folder(), rel, data); return true; } catch (x) { return err(x); } });
  ipcMain.handle('rb:read', (e, rel) => F.readText(folder(), rel));
  ipcMain.handle('rb:exists', (e, rel) => F.exists(folder(), rel));
  ipcMain.handle('rb:open', async (e, rel) => { try { return await shell.openPath(F.inside(folder(), rel)); } catch (x) { return x.message; } });
  ipcMain.handle('rb:show', (e, rel) => { try { shell.showItemInFolder(F.inside(folder(), rel)); return true; } catch (x) { return false; } });
  ipcMain.handle('rb:mail', async (e, m) => {
    try {
      const file = F.inside(folder(), m.rel);
      if (!fs.existsSync(file)) return 97;
      return await runMail(F.mailLink({ to: m.to, subject: m.subject, body: m.body, file }));
    } catch (x) { return 96; }
  });
  ipcMain.handle('rb:mailTest', () => runMail('rbrechnung:test'));
  ipcMain.on('rb:drag', (e, rel) => {
    try {
      const file = F.inside(folder(), rel);
      const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'dist-renderer', 'drag.png'));
      e.sender.startDrag({ file, icon: icon.isEmpty() ? nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==') : icon });
    } catch (x) { /* ignorieren */ }
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1366, height: 900, minWidth: 900, minHeight: 640,
    show: false,
    title: 'Rechnungen',
    backgroundColor: '#f6f5f9',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, plugins: true, spellcheck: false },
  });
  win.loadFile(path.join(__dirname, '..', 'dist-renderer', 'index.html'));
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  // Keine fremden Seiten im Programmfenster
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); if (/^(https?|mailto):/.test(url)) shell.openExternal(url); } });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^(https?|mailto):/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
}

// ---------- Selbsttest für den Build: Rechnungstool.exe --smoke-test <Ausgabeordner>
async function smokeTest() {
  const out = process.argv[SMOKE + 1] || app.getPath('temp');
  const timer = setTimeout(() => { console.error('Zeitüberschreitung'); app.exit(2); }, 90000);
  try {
    const w = new BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true } });
    await w.loadFile(path.join(__dirname, '..', 'dist-renderer', 'index.html'), { query: { smoke: '1' } });
    const r = await w.webContents.executeJavaScript('window.__rbSmoke()');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'smoke.pdf'), Buffer.from(r.pdf, 'base64'));
    fs.writeFileSync(path.join(out, 'smoke.xml'), r.xml);
    fs.writeFileSync(path.join(out, 'smoke.json'), JSON.stringify({ ok: true, version: r.version, appVersion: app.getVersion(), mailScript: fs.existsSync(mailScript()) }, null, 2));
    clearTimeout(timer);
    app.exit(0);
  } catch (e) {
    console.error(e);
    try { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'smoke-error.txt'), String(e && e.stack || e)); } catch (x) { /* */ }
    app.exit(1);
  }
}

app.whenReady().then(() => {
  cfgFile = path.join(app.getPath('userData'), 'config.json');
  cfg = F.loadConfig(cfgFile);
  Menu.setApplicationMenu(null);
  registerIpc();
  if (isSmoke) return smokeTest();
  createWindow();
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => { if (!isSmoke) app.quit(); });
