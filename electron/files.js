// Dateizugriff für das Rechnungstool – ohne Electron-Abhängigkeit, damit es mit Node getestet werden kann.
'use strict';
const fs = require('fs');
const path = require('path');

const DATA_REL = path.join('Daten', 'Rechnungsprogramm-Daten.json');

/** Löst einen relativen Pfad (mit / getrennt) sicher innerhalb des Rechnungsordners auf. */
function inside(base, rel) {
  if (!base) { const e = new Error('Kein Rechnungsordner eingerichtet'); e.name = 'NotFoundError'; throw e; }
  const parts = String(rel || '').split(/[\\/]+/).filter(Boolean);
  if (!parts.length || parts.some(p => p === '..' || p === '.' || /[<>:"|?*\x00-\x1f]/.test(p))) {
    const e = new Error('Ungültiger Pfad: ' + rel); e.name = 'SecurityError'; throw e;
  }
  const abs = path.resolve(base, ...parts);
  const root = path.resolve(base);
  if (abs !== root && !abs.startsWith(root + path.sep)) { const e = new Error('Pfad außerhalb des Ordners'); e.name = 'SecurityError'; throw e; }
  return abs;
}

/** Schreibt erst in eine Hilfsdatei und benennt dann um – so entsteht nie eine halbe Datei. */
function writeAtomic(base, rel, data) {
  if (!fs.existsSync(base)) { const e = new Error('Rechnungsordner nicht gefunden: ' + base); e.name = 'NotFoundError'; e.code = 'ENOENT'; throw e; }
  const abs = inside(base, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = abs + '.tmp-' + process.pid;
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data.buffer ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : data);
  fs.writeFileSync(tmp, buf);
  try { fs.renameSync(tmp, abs); }
  catch (e) {
    // Windows: Ziel kann kurz gesperrt sein (z. B. OneDrive, PDF-Ansicht) – dann direkt überschreiben
    try { fs.copyFileSync(tmp, abs); } finally { try { fs.unlinkSync(tmp); } catch (e2) { /* */ } }
  }
  return abs;
}

function readText(base, rel) {
  try { return fs.readFileSync(inside(base, rel), 'utf8'); } catch (e) { return null; }
}
function exists(base, rel) {
  try { return fs.existsSync(inside(base, rel)); } catch (e) { return false; }
}
function hasData(folder) {
  try { return !!folder && fs.existsSync(path.join(folder, DATA_REL)); } catch (e) { return false; }
}
function loadConfig(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch (e) { return {}; }
}
function saveConfig(file, cfg) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2));
}

/** Daten für den E-Mail-Helfer: rbrechnung:<Base64url(JSON)> */
function mailLink(m) {
  const json = JSON.stringify({ v: 1, to: m.to || '', subject: m.subject || '', body: m.body || '', file: m.file });
  return 'rbrechnung:' + Buffer.from(json, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

module.exports = { inside, writeAtomic, readText, exists, hasData, loadConfig, saveConfig, mailLink, DATA_REL };
