/* Rechnungsprogramm – einfache Oberfläche (Assistent) */
(function () {
  'use strict';
  const C = window.RBCore;
  const KEY = 'rb-rechnungen-v1';
  const DATA_DIR = 'Daten', DATA_FILE = 'Rechnungsprogramm-Daten.json';
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
  const clone = o => JSON.parse(JSON.stringify(o));
  const b64 = s => { const bin = atob(s); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a; };
  function parseNum(v) {
    if (typeof v === 'number') return v;
    let s = String(v == null ? '' : v).trim().replace(/\s|€/g, '');
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    const n = parseFloat(s);
    return isNaN(n) ? 0 : n;
  }
  const fmtIn = n => (n === '' || n == null) ? '' : String(n).replace('.', ',');
  const fmtMoneyIn = n => (n === '' || n == null) ? '' : (typeof n === 'number' ? n.toFixed(2).replace('.', ',') : String(n));
  const longDate = () => new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  // ======================= Speicher =======================
  // Zwei Betriebsarten: als Windows-Programm (window.native, Electron) oder im Browser (Ordnerzugriff per File System Access API).
  const NATIVE = !!window.native;
  let S = null;
  let dir = null, dirOk = false, folderLost = false; // dir: { name, path? } bzw. Browser-Ordnerhandle
  let nativeInfo = null;
  const fsSupported = NATIVE || typeof window.showDirectoryPicker === 'function';

  // --- Browser: IndexedDB für das Ordnerhandle
  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('rb-ordner', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('h');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  async function idbGet(k) { const db = await idb(); return new Promise(res => { const q = db.transaction('h').objectStore('h').get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }); }
  async function idbSet(k, v) { const db = await idb(); return new Promise(res => { const t = db.transaction('h', 'readwrite'); t.objectStore('h').put(v, k); t.oncomplete = () => res(); t.onerror = () => res(); }); }
  async function subdir(path) { let d = dir; for (const p of path) d = await d.getDirectoryHandle(p, { create: true }); return d; }

  // --- Einheitliche Dateifunktionen
  const rel = (path, name) => path.concat(name ? [name] : []).join('/');
  async function writeFile(path, name, data) {
    if (NATIVE) { const r = await window.native.write(rel(path, name), data); if (r !== true) { const e = new Error(r && r.message || 'Schreiben fehlgeschlagen'); e.name = r && r.name || 'Error'; throw e; } return; }
    const d = await subdir(path);
    const fh = await d.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(data); await w.close();
  }
  async function fileExists(path, name) {
    if (NATIVE) return window.native.exists(rel(path, name));
    try { let d = dir; for (const p of path) d = await d.getDirectoryHandle(p); await d.getFileHandle(name); return true; } catch (e) { return false; }
  }
  async function readDataFromFolder() {
    try {
      if (NATIVE) { const t = await window.native.read(rel([DATA_DIR], DATA_FILE)); return t ? JSON.parse(t) : null; }
      const d = await dir.getDirectoryHandle(DATA_DIR);
      const f = await (await d.getFileHandle(DATA_FILE)).getFile();
      return JSON.parse(await f.text());
    } catch (e) { return null; }
  }
  async function folderAlive() {
    if (NATIVE) { nativeInfo = await window.native.info(); return !!nativeInfo.folderExists; }
    try { for await (const k of dir.keys()) { void k; break; } return true; } catch (e) { return false; }
  }
  function setNativeDir(info) {
    nativeInfo = info;
    dir = info && info.folder ? { name: info.folder.split(/[\\/]/).filter(Boolean).pop(), path: info.folder } : null;
  }
  function lostFolder(e) {
    const wasOk = dirOk;
    dirOk = false;
    if (!e || e.name === 'NotFoundError' || e.name === 'NotAllowedError' || e.name === 'InvalidStateError' || e.code === 'ENOENT') folderLost = e ? (e.name === 'NotFoundError' || e.code === 'ENOENT') : true;
    setStatus();
    if (wasOk) toast(folderLost
      ? 'Der Rechnungsordner wurde nicht gefunden – vermutlich verschoben oder umbenannt. Bitte oben auf <b>„Ordner neu auswählen“</b> klicken.'
      : 'Speichern im Rechnungsordner hat nicht geklappt. Bitte oben auf <b>„Ordner verbinden“</b> klicken.', true);
  }

  function normalizeState(d) {
    const D = window.RBDefaults;
    d = d || clone(D);
    d.company = Object.assign(clone(D.company), d.company || {});
    d.customers = d.customers || [];
    d.invoices = d.invoices || [];
    d.catalog = d.catalog || clone(D.catalog);
    return d;
  }
  function loadLocal() {
    try { const raw = localStorage.getItem(KEY); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }
  let writeTimer = null;
  function save() {
    S.savedAt = new Date().toISOString();
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* Ordner bleibt maßgeblich */ }
    clearTimeout(writeTimer);
    writeTimer = setTimeout(writeDataToFolder, 500);
  }
  async function writeDataToFolder() {
    if (!dir || !dirOk) return;
    try {
      const json = JSON.stringify(S, null, 1);
      await writeFile([DATA_DIR], DATA_FILE, json);
      await writeFile([DATA_DIR, 'Sicherungen'], 'Daten_' + today() + '.json', json);
      if (S.lastBackup !== today()) { S.lastBackup = today(); try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* */ } }
      setStatus();
    } catch (e) {
      console.error(e); lostFolder(e);
    }
  }
  async function connectFolder(path) {
    try {
      if (NATIVE) {
        const info = path ? await window.native.useFolder(path) : await window.native.chooseFolder();
        if (!info) return false;
        setNativeDir(info);
      } else {
        const h = await window.showDirectoryPicker({ id: 'rechnungen', mode: 'readwrite', startIn: 'documents' });
        dir = h; await idbSet('dir', h);
      }
      dirOk = true; folderLost = false;
      await syncWithFolder(true);
      await ensurePdfs();
      return true;
    } catch (e) { if (e.name !== 'AbortError') toast('Ordner konnte nicht verbunden werden: ' + esc(e.message), true); return false; }
  }
  async function syncWithFolder(fresh) {
    const remote = await readDataFromFolder();
    if (remote && remote.company && (!S.savedAt || (remote.savedAt || '') > S.savedAt || (fresh && !S.invoices.length))) {
      S = normalizeState(remote);
      try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* */ }
    } else {
      await writeDataToFolder();
    }
    setStatus();
  }
  async function reconnect() {
    if (!dir || folderLost) return connectFolder();
    if (NATIVE) {
      if (!(await folderAlive())) return connectFolder();
      dirOk = true; folderLost = false; await syncWithFolder(false); await ensurePdfs(); return true;
    }
    try {
      let p = await dir.queryPermission({ mode: 'readwrite' });
      if (p === 'granted' && !(await folderAlive())) return connectFolder(); // Ordner verschoben: neu auswählen
      if (p !== 'granted') p = await dir.requestPermission({ mode: 'readwrite' });
      if (p !== 'granted') return false;
      if (!(await folderAlive())) { folderLost = true; dirOk = false; setStatus(); if (view === 'setup') render(); return false; }
      dirOk = true; folderLost = false;
      await syncWithFolder(false);
      await ensurePdfs();
      return true;
    } catch (e) {
      console.error(e);
      if (e.name === 'NotFoundError' || e.name === 'InvalidStateError') { folderLost = true; dirOk = false; setStatus(); if (view === 'setup') render(); }
      return false;
    }
  }
  // Fehlende Rechnungs-PDFs im Ordner nachspeichern (z. B. nach Verschieben oder Fehlern)
  async function ensurePdfs() {
    if (!dir || !dirOk) return;
    let n = 0;
    for (const inv of S.invoices.filter(i => i.status === 'final')) {
      const year = (inv.date || today()).slice(0, 4), name = fileName(inv, 'pdf');
      if (await fileExists([year], name)) continue;
      try { const { bytes } = await makePdf(inv); await writeFile([year], name, bytes); inv.savedTo = savedLabel(year, name); n++; }
      catch (e2) { console.error(e2); }
    }
    if (n) { save(); toast(n === 1 ? '1 Rechnung wurde im Ordner nachgespeichert.' : n + ' Rechnungen wurden im Ordner nachgespeichert.'); }
  }
  const savedLabel = (year, name) => 'Ordner „' + dir.name + '“ › ' + year + ' › ' + name;
  async function savePdf(inv, bytes) {
    const name = fileName(inv, 'pdf');
    const year = (inv.date || today()).slice(0, 4);
    if (dir && dirOk) {
      try { await writeFile([year], name, bytes); return savedLabel(year, name); }
      catch (e) { console.error(e); lostFolder(e); }
    }
    download(bytes, name, 'application/pdf');
    return 'Downloads › ' + name;
  }
  function setStatus() {
    const el = $('#status'); if (!el) return;
    if (dir && dirOk) el.innerHTML = '<span class="dot ok"></span>Gespeichert in ' + esc(NATIVE && dir.path ? dir.path : 'Ordner „' + dir.name + '“');
    else if (dir && folderLost) el.innerHTML = '<button class="btn warnbtn" id="reconBtn">⚠ Rechnungsordner nicht gefunden – hier klicken und neu auswählen</button>';
    else if (dir) el.innerHTML = '<button class="btn warnbtn" id="reconBtn">⚠ Ordner verbinden (hier klicken)</button>';
    else if (fsSupported) el.innerHTML = '<button class="linkbtn warn" id="reconBtn"><span class="dot bad"></span>Kein Rechnungsordner – jetzt einrichten</button>';
    else el.innerHTML = '<span class="dot bad"></span>Ohne Ordner (bitte Chrome oder Edge verwenden)';
    const b = $('#reconBtn'); if (b) b.onclick = async () => { if (await reconnect()) { toast('Ordner verbunden. Alles wird wieder dort gespeichert.'); render(); } else if (folderLost) render(); };
  }

  // ======================= PDF =======================
  function assets() {
    const A = window.RBAssets;
    let logo = null, logoType = 'png';
    if (S.company.logo) {
      const m = /^data:image\/(png|jpe?g);base64,(.*)$/.exec(S.company.logo);
      if (m) { logo = b64(m[2]); logoType = m[1] === 'png' ? 'png' : 'jpg'; }
    }
    if (S.company.logoOff) logo = null;
    return { fonts: { reg: b64(A.reg), bold: b64(A.bold), gReg: b64(A.gReg), gBold: b64(A.gBold) }, logo, logoType, icc: b64(A.icc) };
  }
  function companyForPdf() { const co = clone(S.company); co.footerCols = window.RBFooterCols(co); return co; }
  function normalized(inv) {
    const n = clone(inv);
    n.lines = (n.lines || []).map(l => (l.kind === 'title' || l.kind === 'subtotal') ? l : Object.assign(l, { kind: 'item', qty: parseNum(l.qty), price: parseNum(l.price), vat: Number(l.vat || 19) }));
    n.prepayments = (n.prepayments || []).filter(p => String(p.amount).trim() !== '' && parseNum(p.amount) !== 0).map(p => ({ label: p.label || 'Abschlagszahlung', amount: parseNum(p.amount) }));
    if (n.periodStart && !n.periodEnd) n.periodEnd = n.periodStart;
    n.deliveryDate = '';
    if (n.paymentDays === '' || n.paymentDays == null) n.paymentDays = S.company.paymentDays;
    const c = S.customers.find(x => x.id === n.customerId);
    if (c && n.status === 'draft') n.customer = { nr: c.nr, name: c.name, addition: c.addition, street: c.street, zip: c.zip, city: c.city, country: c.country || 'DE', email: c.email, vatId: c.vatId };
    return n;
  }
  async function makePdf(inv, preview) {
    return C.buildPDF(inv, companyForPdf(), assets(), preview ? { draft: true, watermark: 'VORSCHAU', issued: new Date() } : { issued: inv.issuedAt });
  }
  function fileName(inv, ext) {
    const typ = inv.type === '326' ? 'Abschlagsrechnung' : 'Rechnung';
    const cust = String((inv.customer && inv.customer.name) || '').split(/\s+/)[0] || '';
    return (typ + '_' + inv.number + (cust ? '_' + cust : '')).normalize('NFC').replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, '_') + '.' + ext;
  }
  function download(bytes, name, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  function showPdf(bytes, title) {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const ov = document.createElement('div');
    ov.className = 'overlay';
    ov.innerHTML = '<div class="ovbar"><b>' + esc(title) + '</b><span class="muted-l">Drucken: Drucker-Symbol oben rechts in der Ansicht</span><button class="btn big">✕ Schließen</button></div><iframe></iframe>';
    $('iframe', ov).src = url;
    $('button', ov).onclick = () => { ov.remove(); URL.revokeObjectURL(url); };
    document.body.appendChild(ov);
  }

  // ======================= UI-Helfer =======================
  function toast(msg, bad) {
    const t = document.createElement('div');
    t.className = 'toast' + (bad ? ' bad' : '');
    t.innerHTML = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), bad ? 9000 : 4000);
    return t;
  }
  function ask(html, ok, cancel) {
    return new Promise(res => {
      const ov = document.createElement('div');
      ov.className = 'modal';
      ov.innerHTML = '<div class="box">' + html + '<div class="row end">' + (cancel === false ? '' : '<button class="btn big" data-a="0">' + esc(cancel || 'Abbrechen') + '</button>') + '<button class="btn big primary" data-a="1">' + esc(ok || 'OK') + '</button></div></div>';
      ov.onclick = e => { const a = e.target.closest('[data-a]'); if (a) { ov.remove(); res(a.dataset.a === '1'); } };
      document.body.appendChild(ov);
      $('[data-a="1"]', ov).focus();
    });
  }
  const unitOpts = sel => Object.keys(C.UNITS).map(k => '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' + esc(C.UNITS[k].label) + '</option>').join('');
  const custLine = c => [c.street, ((c.zip || '') + ' ' + (c.city || '')).trim()].filter(Boolean).join(', ');
  function undoToast(msg, undo) {
    const t = toast(msg + ' <button class="linkbtn light">Rückgängig</button>');
    $('button', t).onclick = () => { undo(); t.remove(); };
  }

  // ======================= Navigation =======================
  let view = 'home', param = null;
  function go(v, p) { view = v; param = p == null ? null : p; render(); window.scrollTo(0, 0); }
  function render() {
    const main = $('main');
    $$('header [data-v]').forEach(b => b.classList.toggle('active', b.dataset.v === view));
    document.body.classList.toggle('noheader', view === 'setup' || view === 'firma');
    const bn = $('#brandName'); if (bn && S) { bn.textContent = S.company.name || 'Rechnungen'; document.title = 'Rechnungen' + (S.company.name ? ' – ' + S.company.name : ''); }
    setStatus();
    ({ firma: vFirma, home: vHome, wizard: vWizard, done: vDone, invoices: vInvoices, customers: vCustomers, settings: vSettings, setup: vSetup }[view] || vHome)(main);
  }

  // ======================= Einrichtung / Start =======================
  function vSetup(main) {
    if (NATIVE) return vSetupNative(main);
    const known = !!dir && !folderLost;
    main.innerHTML = '<div class="center"><div class="hero card">' +
      (dir && folderLost
        ? '<h1>Wo ist der Rechnungsordner?</h1><p class="lead">Der Ordner wurde verschoben oder umbenannt. Das ist kein Problem – er muss nur <b>einmal neu ausgewählt</b> werden.</p>' +
          '<ol class="steps-list"><li>Auf <b>„Ordner auswählen“</b> klicken.</li><li>Den Ordner <b>„Rechnungen“</b> an seinem neuen Platz auswählen.</li><li>Mit <b>„Dateien bearbeiten“ / „Zulassen“</b> bestätigen.</li></ol>' +
          '<button class="btn huge primary" id="pick">📁 Ordner auswählen</button><p class="muted small">Keine Sorge: Alle Rechnungen und Kunden sind noch da.</p>'
        : known
        ? '<h1>Guten Tag!</h1><p class="lead">Ein Klick, dann kann es losgehen.</p><button class="btn huge primary" id="go">▶ Programm starten</button><p class="muted">Falls der Browser fragt, ob der Ordner „' + esc(dir.name) + '“ verwendet werden darf: <b>Zulassen</b> (bzw. „Bei jedem Besuch zulassen“) anklicken.</p>'
        : '<h1>Willkommen!</h1><p class="lead">Einmalige Einrichtung: Wo sollen die Rechnungen gespeichert werden?</p>' +
          '<ol class="steps-list"><li>Auf <b>„Ordner auswählen“</b> klicken.</li><li>Den Ordner <b>„Rechnungen“</b> auswählen – also den Ordner, in dem auch dieses Programm liegt.</li><li>Die Frage des Browsers mit <b>„Dateien bearbeiten“ / „Zulassen“</b> bestätigen.</li></ol>' +
          '<button class="btn huge primary" id="pick">📁 Ordner auswählen</button>' +
          '<p class="muted small">Danach landen alle Rechnungen (PDF) und Daten automatisch in diesem Ordner. Für einen neuen Computer einfach den ganzen Ordner kopieren.</p>' +
          '<p><button class="linkbtn" id="skip">Ohne Ordner weiter (nicht empfohlen)</button></p>') +
      '</div></div>';
    if ($('#go')) $('#go').onclick = async () => { if (await reconnect()) go('home'); else if (!folderLost) toast('Ohne Erlaubnis kann nicht gespeichert werden. Bitte nochmal klicken und „Zulassen“ wählen.', true); };
    if ($('#pick')) $('#pick').onclick = async () => { if (await connectFolder()) { toast('Fertig eingerichtet. Alles wird jetzt automatisch im Ordner gespeichert.'); go((S.company.name ? 'home' : 'firma')); } };
    if ($('#skip')) $('#skip').onclick = () => { sessionStorage.setItem('rb-skip', '1'); go('home'); };
  }

  function vSetupNative(main) {
    const sug = (nativeInfo && nativeInfo.suggestion) || '';
    main.innerHTML = '<div class="center"><div class="hero card">' +
      (dir && folderLost
        ? '<h1>Wo ist der Rechnungsordner?</h1><p class="lead">Der Ordner <span class="path">' + esc(dir.path) + '</span> wurde nicht gefunden – vermutlich verschoben oder umbenannt.</p><p>Das ist kein Problem: Ihn einfach <b>einmal neu auswählen</b>.</p>' +
          '<button class="btn huge primary" id="pick">📁 Ordner auswählen</button><p class="muted small">Keine Sorge: Alle Rechnungen und Kunden sind noch da.</p>'
        : '<h1>Willkommen!</h1><p class="lead">Wo sollen die Rechnungen gespeichert werden?</p>' +
          '<p>Vorschlag:<br><span class="path">' + esc(sug) + '</span></p>' +
          '<button class="btn huge primary" id="useSug">✔ Ja, hier speichern</button>' +
          '<p><button class="btn" id="pick">Anderen Ordner wählen …</button></p>' +
          '<p class="muted small">Gibt es schon einen Ordner „Rechnungen“ mit Rechnungen aus der Browser-Version? Dann über „Anderen Ordner wählen“ genau diesen Ordner auswählen – alles wird übernommen.</p>') +
      '</div></div>';
    if ($('#useSug')) $('#useSug').onclick = async () => { if (await connectFolder(sug)) { if (nativeInfo) applyPreset(nativeInfo.preset); toast('Fertig eingerichtet. Alles wird automatisch im Ordner „Rechnungen“ gespeichert.'); go((S.company.name ? 'home' : 'firma')); } };
    $('#pick').onclick = async () => { if (await connectFolder()) { if (nativeInfo) applyPreset(nativeInfo.preset); toast('Ordner eingerichtet.'); go((S.company.name ? 'home' : 'firma')); } };
  }

  // ======================= Firmendaten-Datei =======================
  function importFirma(data, quiet) {
    const r = window.RBFirmendaten.importFirmendaten(S, data);
    save();
    if (!quiet) toast('Firmendaten übernommen: <b>' + esc(r.company || '') + '</b>' + (r.catalog ? ', ' + r.catalog + ' Leistungen im Katalog' : '') + (r.customers ? ', ' + r.customers + ' Kunden' : '') + '.');
    return r;
  }
  function pickFirmaFile(done) {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json,application/json';
    inp.onchange = () => {
      const f = inp.files[0]; if (!f) return;
      const rd = new FileReader();
      rd.onload = () => {
        try { importFirma(JSON.parse(rd.result)); if (done) done(); }
        catch (e) { toast(esc(e.message.startsWith('Unexpected') ? 'Die Datei konnte nicht gelesen werden.' : e.message), true); }
      };
      rd.readAsText(f);
    };
    inp.click();
  }
  function exportFirma() {
    const d = window.RBFirmendaten.exportFirmendaten(S);
    const name = ('Firmendaten ' + (S.company.name || 'Rechnungstool')).normalize('NFC').replace(/[^\p{L}\p{N} ._-]/gu, '').trim() + '.json';
    download(new TextEncoder().encode(JSON.stringify(d, null, 1)), name, 'application/json');
  }
  // Vorgabe vom Administrator (C:\ProgramData\Rechnungstool\firmendaten.json, z. B. per RMM verteilt)
  function applyPreset(text) {
    if (!text) return;
    let d; try { d = JSON.parse(text); } catch (e) { return; }
    if (!d || d.format !== window.RBFirmendaten.FORMAT || !d.company) return;
    if (!S.company.name) { importFirma(d); return; }
    if (d.company.name === S.company.name && !S.company.logo && d.company.logo) {
      for (const k of ['logo', 'colorPrimary', 'colorAccent', 'header1', 'header2', 'barText', 'showBar', 'workshopLabel']) if (d.company[k] != null) S.company[k] = d.company[k];
      save(); toast('Briefbogen und Logo aus den Firmendaten übernommen.');
    }
  }
  function vFirma(main) {
    main.innerHTML = '<div class="center"><div class="hero card"><h1>Fast fertig: Ihre Firmendaten</h1>' +
      '<p class="lead">Name, Anschrift, Bankverbindung, Logo und Preise erscheinen auf jeder Rechnung.</p>' +
      '<div class="tiles small" style="grid-template-columns:1fr 1fr"><button class="tile primary" id="fImp"><span class="ico">📥</span><span class="t">Firmendaten-Datei einlesen</span><span class="s" style="color:#e9e6f5">Wenn Sie eine Datei bekommen haben</span></button>' +
      '<button class="tile" id="fSelf"><span class="ico">✍</span><span class="t">Selbst eintragen</span><span class="s">unter Einstellungen</span></button></div>' +
      '<p><button class="linkbtn" id="fLater">Später</button></p></div></div>';
    $('#fImp').onclick = () => pickFirmaFile(() => go('home'));
    $('#fSelf').onclick = () => go('settings', 'firma');
    $('#fLater').onclick = () => go('home');
  }

  // ======================= Startseite =======================
  function vHome(main) {
    const drafts = S.invoices.filter(i => i.status === 'draft').sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    const open = S.invoices.filter(i => i.status === 'final' && !i.cancelled && !i.paidAt);
    const openSum = open.reduce((s, i) => s + C.calc(i).due, 0);
    const dname = d => (d.customer && d.customer.name) || (S.customers.find(c => c.id === d.customerId) || {}).name || 'noch ohne Kunde';
    main.innerHTML = (S.company.name ? '' : '<div class="errs">⚠ Es fehlen noch die Firmendaten (Name, Anschrift, Bank). <button class="btn" id="hFirma">Jetzt einrichten</button></div>') +
      '<div class="hello"><h1>Guten Tag!</h1><div class="muted">' + longDate() + '</div></div>' +
      '<div class="tiles">' +
      '<button class="tile primary" id="tNew"><span class="ico">＋</span><span class="t">Neue Rechnung schreiben</span></button>' +
      (drafts.length ? '<button class="tile warmt" id="tDraft"><span class="ico">✎</span><span class="t">Angefangene Rechnung weiterschreiben</span><span class="s">' + esc(dname(drafts[0])) + (drafts.length > 1 ? ' (+' + (drafts.length - 1) + ' weitere)' : '') + '</span></button>' : '') +
      '<button class="tile" data-go="invoices"><span class="ico">🗂</span><span class="t">Alle Rechnungen</span><span class="s">' + S.invoices.filter(i => i.status === 'final').length + ' fertige Rechnungen</span></button>' +
      '<button class="tile" data-go="customers"><span class="ico">👥</span><span class="t">Kunden</span><span class="s">' + S.customers.length + ' Kunden</span></button>' +
      '</div>' +
      '<section class="card"><h2>Noch nicht bezahlt' + (open.length ? ': <span class="big-num">' + C.euro(openSum) + '</span>' : '') + '</h2>' +
      (open.length ? '<div class="olist">' + open.sort((a, b) => String(a.date).localeCompare(String(b.date))).map(i => {
        const due = C.addDays(i.date, i.paymentDays != null ? i.paymentDays : S.company.paymentDays); const late = due < today();
        return '<div class="orow" data-id="' + i.id + '"><div><b>' + esc(i.customer.name) + '</b><div class="muted">Rechnung ' + esc(i.number) + ' vom ' + C.dateDE(i.date) + ' · fällig ' + C.dateDE(due) + (late ? ' <span class="tag late">überfällig</span>' : '') + '</div></div><div class="amt">' + C.euro(C.calc(i).due) + '</div><button class="btn" data-a="view">Ansehen</button><button class="btn ok" data-a="paid">✔ Ist bezahlt</button></div>';
      }).join('') + '</div>' : '<p class="muted">Alles bezahlt. 👍</p>') + '</section>';
    $('#tNew').onclick = newInvoice;
    if ($('#hFirma')) $('#hFirma').onclick = () => go('firma');
    if ($('#tDraft')) $('#tDraft').onclick = () => go('wizard', drafts[0].id);
    $$('[data-go]', main).forEach(b => b.onclick = () => go(b.dataset.go));
    $$('.orow button', main).forEach(b => b.onclick = async () => {
      const inv = S.invoices.find(x => x.id === b.closest('.orow').dataset.id);
      if (b.dataset.a === 'paid') { inv.paidAt = today(); save(); render(); undoToast('Als bezahlt markiert.', () => { inv.paidAt = null; save(); render(); }); }
      else viewInvoice(inv);
    });
  }

  // ======================= Assistent =======================
  function newInvoice() {
    const inv = {
      id: uid(), status: 'draft', step: 1, number: '', type: '380', date: today(), customerId: '', customer: {},
      orderRef: '', buyerRef: '', periodStart: today(), periodEnd: '', subject: '', introText: '',
      paymentDays: S.company.paymentDays, closingText: S.company.closingText, lines: [], prepayments: [], hasPrepay: false,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    S.invoices.push(inv); save(); go('wizard', inv.id);
  }
  const STEPS = ['Kunde', 'Was & wann', 'Leistungen', 'Prüfen & fertig'];

  function vWizard(main) {
    const inv = S.invoices.find(x => x.id === param);
    if (!inv || inv.status !== 'draft') return go('home');
    const step = inv.step || 1;
    const touch = () => { inv.updatedAt = new Date().toISOString(); save(); };
    main.innerHTML = '<div class="wiz-head"><div class="stepper">' + STEPS.map((s, i) =>
      '<button class="st' + (i + 1 === step ? ' cur' : i + 1 < step ? ' done' : '') + '" data-s="' + (i + 1) + '"><span class="n">' + (i + 1 < step ? '✔' : i + 1) + '</span>' + s + '</button>').join('<span class="sep"></span>') +
      '</div></div><div id="stepBody"></div>' +
      '<div class="navbar"><button class="btn big" id="prev">' + (step === 1 ? '✕ Abbrechen' : '← Zurück') + '</button><div class="navsum" id="navsum"></div>' +
      (step < 4 ? '<button class="btn big primary" id="next">Weiter →</button>' : '<button class="btn big ok" id="finish">✔ Rechnung fertigstellen</button>') + '</div>';
    const body = $('#stepBody');
    const errBox = msgs => { const e = $('#errs'); if (e) e.innerHTML = msgs.length ? '<div class="errs">' + msgs.map(m => '<div>⚠ ' + esc(m) + '</div>').join('') + '</div>' : ''; };
    function navsum() { const r = C.calc(normalized(inv)); $('#navsum').innerHTML = r.sumNet ? 'Summe: <b>' + C.euro(r.gross) + '</b> <span class="muted">inkl. MwSt.</span>' : ''; }
    function stepCheck(s) {
      const n = normalized(inv); const e = [];
      if (s >= 1 && !inv.customerId) e.push('Bitte einen Kunden antippen.');
      if (s >= 2) {
        if (!n.periodStart) e.push('Bitte eintragen, wann gearbeitet wurde.');
        if (n.periodEnd && n.periodStart && n.periodEnd < n.periodStart) e.push('Das „bis“-Datum liegt vor dem „von“-Datum.');
        if (!n.date) e.push('Rechnungsdatum fehlt.');
      }
      if (s >= 3) {
        const items = n.lines.filter(l => l.kind === 'item');
        if (!items.length) e.push('Bitte mindestens eine Leistung eintragen.');
        items.forEach((l, i) => {
          if (!String(l.name || '').trim()) e.push('Leistung ' + (i + 1) + ': Was wurde gemacht? (Bezeichnung fehlt)');
          if (!(l.qty > 0)) e.push('Leistung ' + (i + 1) + ' („' + (l.name || '…') + '“): Menge fehlt.');
          if (!(l.price > 0)) e.push('Leistung ' + (i + 1) + ' („' + (l.name || '…') + '“): Preis fehlt.');
        });
      }
      return e;
    }
    $$('.stepper .st', main).forEach(b => b.onclick = () => {
      const target = +b.dataset.s;
      if (target > step) { const e = stepCheck(Math.min(target - 1, 3)); if (e.length) return errBox(e); }
      inv.step = target; touch(); render();
    });
    $('#prev').onclick = async () => {
      if (step === 1) {
        const empty = !inv.customerId && !inv.lines.length;
        if (empty) { S.invoices = S.invoices.filter(x => x.id !== inv.id); save(); return go('home'); }
        const keep = await ask('<h3>Rechnung abbrechen?</h3><p>Die angefangene Rechnung kann gespeichert bleiben und später auf der Startseite weitergeschrieben werden.</p>', 'Behalten', 'Ganz löschen');
        if (!keep) { S.invoices = S.invoices.filter(x => x.id !== inv.id); save(); }
        return go('home');
      }
      inv.step = step - 1; touch(); render();
    };
    if ($('#next')) $('#next').onclick = () => { const e = stepCheck(step); if (e.length) { errBox(e); window.scrollTo(0, 0); return; } inv.step = step + 1; touch(); render(); };

    // ---------- Schritt 1: Kunde
    if (step === 1) {
      body.innerHTML = '<h1>Für wen ist die Rechnung?</h1><div id="errs"></div>' +
        '<input class="search" id="q" placeholder="🔍  Kunden suchen (Name oder Ort) …">' +
        '<div class="cgrid" id="clist"></div>' +
        '<button class="btn big" id="newC">＋ Neuen Kunden anlegen</button><div id="cform"></div>';
      const used = {}; S.invoices.forEach(i => { if (i.customerId) used[i.customerId] = Math.max(used[i.customerId] || 0, Date.parse(i.updatedAt) || 0); });
      function list() {
        const q = $('#q').value.trim().toLowerCase();
        const cs = S.customers.filter(c => !q || (c.name + ' ' + c.city + ' ' + c.nr).toLowerCase().includes(q))
          .sort((a, b) => (used[b.id] || 0) - (used[a.id] || 0) || a.name.localeCompare(b.name, 'de'));
        $('#clist').innerHTML = cs.map(c => '<button class="ccard' + (c.id === inv.customerId ? ' sel' : '') + '" data-id="' + c.id + '"><b>' + esc(c.name) + '</b><span>' + esc(custLine(c)) + '</span>' + (c.id === inv.customerId ? '<i>✔ ausgewählt</i>' : '') + '</button>').join('') ||
          '<p class="muted">Kein Kunde gefunden. Unten einen neuen anlegen.</p>';
        $$('.ccard').forEach(b => b.onclick = () => { inv.customerId = b.dataset.id; const c = S.customers.find(x => x.id === inv.customerId); if (c && c.buyerRef && !inv.buyerRef) inv.buyerRef = c.buyerRef; inv.step = 2; touch(); render(); });
      }
      $('#q').oninput = list; list();
      $('#newC').onclick = () => customerForm($('#cform'), null, c => { inv.customerId = c.id; inv.step = 2; touch(); render(); });
      if (!S.customers.length) $('#newC').click();
    }

    // ---------- Schritt 2: Was & wann
    if (step === 2) {
      const c = S.customers.find(x => x.id === inv.customerId) || {};
      body.innerHTML = '<h1>Was und wann?</h1><div id="errs"></div>' +
        '<div class="card"><div class="who">Rechnung an: <b>' + esc(c.name) + '</b>, ' + esc(custLine(c)) + '</div>' +
        '<label class="big">Baustelle / worum geht es?<textarea id="subj" rows="2" placeholder="z. B. Malerarbeiten Wohnung EG links, Musterstraße 12, Musterstadt">' + esc(inv.subject) + '</textarea></label>' +
        '<div class="grid3"><label class="big">Gearbeitet von<input type="date" id="ps" value="' + esc(inv.periodStart) + '"></label>' +
        '<label class="big">bis <span class="muted">(leer = nur ein Tag)</span><input type="date" id="pe" value="' + esc(inv.periodEnd) + '"></label>' +
        '<label class="big">Rechnungsdatum<input type="date" id="dt" value="' + esc(inv.date) + '"></label></div></div>' +
        '<div class="card"><label class="check"><input type="checkbox" id="hasOrder"' + (inv.orderRef || inv.buyerRef ? ' checked' : '') + '> Der Kunde hat eine <b>Auftragsnummer</b> oder ein Zeichen vorgegeben</label>' +
        '<div id="orderBox" class="grid2"><label class="big">Auftragsnummer<input id="ord" value="' + esc(inv.orderRef) + '" placeholder="z. B. A-2026-0123"></label><label class="big">Ihr Zeichen / Referenz<input id="bref" value="' + esc(inv.buyerRef) + '"></label></div>' +
        '<label class="check"><input type="checkbox" id="isAz"' + (inv.type === '326' ? ' checked' : '') + '> Das ist eine <b>Abschlagsrechnung</b> (Teilbetrag, bevor alles fertig ist)</label></div>';
      const sync = () => { $('#orderBox').style.display = $('#hasOrder').checked ? '' : 'none'; };
      $('#hasOrder').onchange = () => { if (!$('#hasOrder').checked) { inv.orderRef = inv.buyerRef = ''; $('#ord').value = $('#bref').value = ''; touch(); } sync(); };
      sync();
      const bind = (id, k) => { $('#' + id).oninput = e => { inv[k] = e.target.value; touch(); }; };
      bind('subj', 'subject'); bind('ps', 'periodStart'); bind('pe', 'periodEnd'); bind('dt', 'date'); bind('ord', 'orderRef'); bind('bref', 'buyerRef');
      $('#isAz').onchange = e => { inv.type = e.target.checked ? '326' : '380'; touch(); };
      $('#subj').focus();
    }

    // ---------- Schritt 3: Leistungen
    if (step === 3) {
      const groups = {};
      S.catalog.forEach(k => (groups[k.group || 'Sonstiges'] = groups[k.group || 'Sonstiges'] || []).push(k));
      body.innerHTML = '<h1>Was wurde gemacht?</h1><div id="errs"></div>' +
        '<div class="lay3"><div><div id="lines"></div>' +
        '<div class="row"><button class="btn big primary" id="addFree">＋ Eigene Leistung eintippen</button><button class="linkbtn" id="addTitle">Überschrift einfügen</button></div>' +
        '<div class="sumcard" id="sumcard"></div></div>' +
        '<aside class="catalog card"><h2>Schnell hinzufügen</h2><p class="muted small">Antippen – dann nur noch die Menge eintragen.</p>' +
        Object.keys(groups).map(g => '<div class="cg"><div class="cgt">' + esc(g) + '</div>' + groups[g].map(k => '<button class="kat" data-k="' + k.id + '"><span>' + esc(k.name) + '</span><small>' + (parseNum(k.price) ? esc(fmtMoneyIn(k.price)) + ' € / ' + esc((C.UNITS[k.unit] || {}).label || '') : 'Preis selbst eintragen') + '</small></button>').join('') + '</div>').join('') +
        '<p class="muted small">Katalog ändern: Einstellungen › Leistungskatalog</p></aside></div>';
      function lineHtml(l, i) {
        if (l.kind === 'title') return '<div class="lcard title" data-i="' + i + '"><input class="lname" data-k="name" placeholder="Überschrift, z. B. Wohnzimmer" value="' + esc(l.name) + '"><button class="icon del" data-a="del" title="Entfernen">🗑</button></div>';
        const r = C.calc({ lines: [Object.assign({}, l, { qty: parseNum(l.qty), price: parseNum(l.price) })] });
        return '<div class="lcard" data-i="' + i + '">' +
          '<div class="ltop"><span class="lno">' + (l.pos || '') + '</span><input class="lname" data-k="name" placeholder="Was wurde gemacht? z. B. Decken und Wände streichen" value="' + esc(l.name) + '"><button class="icon del" data-a="del" title="Entfernen">🗑</button></div>' +
          (l.desc || l.showDesc ? '<textarea data-k="desc" rows="2" placeholder="Genauere Beschreibung (erscheint klein unter der Leistung)">' + esc(l.desc) + '</textarea>' : '<button class="linkbtn" data-a="desc">＋ Beschreibung dazuschreiben</button>') +
          '<div class="lrow"><div class="qty"><span class="lab">Menge</span><div class="stepper-in"><button class="pm" data-a="minus">−</button><input data-k="qty" inputmode="decimal" value="' + esc(fmtIn(l.qty)) + '"><button class="pm" data-a="plus">＋</button></div></div>' +
          '<label class="unit"><span class="lab">Einheit</span><select data-k="unit">' + unitOpts(l.unit) + '</select></label>' +
          '<label class="price"><span class="lab">Preis je Einheit (netto)</span><div class="eur"><input data-k="price" inputmode="decimal" value="' + esc(fmtMoneyIn(l.price)) + '" placeholder="0,00"><span>€</span></div></label>' +
          '<div class="ltot"><span class="lab">Betrag</span><b data-tot>' + C.euro(r.sumNet) + '</b></div></div>' +
          '<div class="lfoot"><button class="linkbtn" data-a="up">↑ nach oben</button><button class="linkbtn" data-a="down">↓ nach unten</button><button class="linkbtn" data-a="star">★ im Katalog merken</button></div></div>';
      }
      function renum() { let n = 0; inv.lines.forEach(l => { if (l.kind !== 'title' && l.kind !== 'subtotal') l.pos = String(++n); }); }
      function drawLines() {
        renum();
        $('#lines').innerHTML = inv.lines.length ? inv.lines.map(lineHtml).join('') : '<div class="emptyl">Noch keine Leistung.<br>Rechts im Katalog antippen oder „Eigene Leistung eintippen“.</div>';
        $$('#lines .lcard').forEach(card => {
          const i = +card.dataset.i, l = inv.lines[i];
          $$('[data-k]', card).forEach(el => {
            el.oninput = () => { l[el.dataset.k] = el.value; touch(); updTot(card, l); };
            if (el.dataset.k === 'price') el.onblur = () => { if (el.value.trim()) { el.value = fmtMoneyIn(parseNum(el.value)); l.price = el.value; touch(); } };
          });
          $$('[data-a]', card).forEach(b => b.onclick = () => {
            const a = b.dataset.a;
            if (a === 'del') { const removed = inv.lines.splice(i, 1)[0]; touch(); drawLines(); undoToast('Leistung entfernt.', () => { inv.lines.splice(i, 0, removed); touch(); drawLines(); }); return; }
            if (a === 'desc') { l.showDesc = true; drawLines(); $('#lines .lcard[data-i="' + i + '"] textarea').focus(); return; }
            if (a === 'plus' || a === 'minus') { const q = Math.max(0, parseNum(l.qty) + (a === 'plus' ? 1 : -1)); l.qty = fmtIn(q); $('[data-k=qty]', card).value = l.qty; touch(); updTot(card, l); return; }
            if (a === 'up' && i > 0) { [inv.lines[i - 1], inv.lines[i]] = [inv.lines[i], inv.lines[i - 1]]; }
            if (a === 'down' && i < inv.lines.length - 1) { [inv.lines[i + 1], inv.lines[i]] = [inv.lines[i], inv.lines[i + 1]]; }
            if (a === 'star') {
              if (!String(l.name || '').trim()) return toast('Bitte zuerst eintragen, was gemacht wurde.', true);
              const ex = S.catalog.find(k => k.name.toLowerCase() === l.name.trim().toLowerCase());
              const item = { id: ex ? ex.id : uid(), group: ex ? ex.group : 'Eigene', name: l.name.trim(), unit: l.unit, price: parseNum(l.price) || '', desc: l.desc || '' };
              if (ex) Object.assign(ex, item); else S.catalog.push(item);
              save(); toast('„' + esc(item.name) + '“ ist jetzt im Katalog.'); render(); return;
            }
            touch(); drawLines();
          });
        });
        sumcard();
      }
      function updTot(card, l) { const r = C.calc({ lines: [Object.assign({}, l, { qty: parseNum(l.qty), price: parseNum(l.price) })] }); const t = $('[data-tot]', card); if (t) t.textContent = C.euro(r.sumNet); sumcard(); }
      function sumcard() {
        const r = C.calc(normalized(inv));
        $('#sumcard').innerHTML = r.sumNet ? '<table><tr><td>Summe netto</td><td class="num">' + C.euro(r.sumNet) + '</td></tr>' + r.vatList.map(v => '<tr><td>+ ' + v.rate + ' % Mehrwertsteuer</td><td class="num">' + C.euro(v.tax) + '</td></tr>').join('') + '<tr class="strong"><td>Rechnungsbetrag</td><td class="num">' + C.euro(r.gross) + '</td></tr></table>' : '';
        navsum();
      }
      function addLine(l, focusQty) {
        inv.lines.push(Object.assign({ kind: 'item', name: '', desc: '', qty: 1, unit: 'LS', price: '', vat: 19 }, l));
        touch(); drawLines();
        const cards = $$('#lines .lcard'); const last = cards[cards.length - 1];
        last.scrollIntoView({ block: 'center', behavior: 'smooth' });
        last.classList.add('flash');
        const f = focusQty ? $('[data-k=qty]', last) : (l.name ? $('[data-k=price]', last) : $('[data-k=name]', last));
        if (f) { f.focus(); if (f.select) f.select(); }
      }
      $$('.kat', body).forEach(b => b.onclick = () => {
        const k = S.catalog.find(x => x.id === b.dataset.k);
        addLine({ name: k.name, desc: k.desc || '', unit: k.unit, price: k.price === '' ? '' : fmtMoneyIn(k.price), qty: k.unit === 'LS' ? 1 : '' }, !!parseNum(k.price) && k.unit !== 'LS');
      });
      $('#addFree').onclick = () => addLine({}, false);
      $('#addTitle').onclick = () => { inv.lines.push({ kind: 'title', name: '' }); touch(); drawLines(); };
      drawLines();
    }

    // ---------- Schritt 4: Prüfen
    if (step === 4) {
      const n = normalized(inv); const r = C.calc(n); const c = n.customer || {};
      const days = inv.paymentDays === '' || inv.paymentDays == null ? S.company.paymentDays : Number(inv.paymentDays);
      body.innerHTML = '<h1>Bitte kurz prüfen</h1><div id="errs"></div><div class="lay4"><div>' +
        '<div class="card summary"><div class="sl">An</div><div><b>' + esc(c.name) + '</b><br>' + esc(custLine(c)) + '</div>' +
        '<div class="sl">Worum</div><div>' + (esc(n.subject) || '<span class="muted">–</span>') + '</div>' +
        '<div class="sl">Gearbeitet</div><div>' + C.periodDE(n.periodStart, n.periodEnd) + '</div>' +
        '<div class="sl">Leistungen</div><div>' + n.lines.filter(l => l.kind === 'item').length + ' Positionen</div>' +
        '<div class="sl">Betrag</div><div><span class="big-num">' + C.euro(r.gross) + '</span><br><span class="muted">netto ' + C.euro(r.sumNet) + ' + ' + C.euro(r.taxTotal) + ' MwSt.</span></div></div>' +
        '<div class="card"><div class="q">Hat der Kunde für diesen Auftrag <b>schon etwas bezahlt</b> (Abschlag)?</div>' +
        '<div class="seg"><button data-pp="0" class="' + (!inv.hasPrepay ? 'on' : '') + '">Nein</button><button data-pp="1" class="' + (inv.hasPrepay ? 'on' : '') + '">Ja</button></div>' +
        '<div id="ppBox"></div></div>' +
        '<div class="card"><div class="q">Wie lange hat der Kunde Zeit zum Bezahlen?</div><div class="seg">' + [7, 14, 30].map(d => '<button data-d="' + d + '" class="' + (days === d ? 'on' : '') + '">' + d + ' Tage</button>').join('') + '</div>' +
        '<p class="muted">Zahlbar bis <b>' + C.dateDE(C.addDays(n.date, days)) + '</b></p></div>' +
        '<details class="card"><summary>Text am Ende der Rechnung ändern</summary><textarea id="close" rows="5">' + esc(inv.closingText != null ? inv.closingText : S.company.closingText) + '</textarea></details>' +
        '</div><div class="card pv"><div class="pvh"><b>So sieht die Rechnung aus</b><button class="linkbtn" id="big">🔍 groß anzeigen</button></div><iframe id="pv" title="Vorschau"></iframe></div></div>';
      function drawPp() {
        if (!inv.hasPrepay) { $('#ppBox').innerHTML = ''; return; }
        if (!inv.prepayments.length) inv.prepayments.push({ label: '', amount: '' });
        $('#ppBox').innerHTML = inv.prepayments.map((p, i) => '<div class="pprow" data-i="' + i + '"><label>Wofür<input data-k="label" placeholder="z. B. Abschlagsrechnung Nr. 4780" value="' + esc(p.label) + '"></label><label>Bezahlter Betrag (brutto)<div class="eur"><input data-k="amount" inputmode="decimal" value="' + esc(fmtIn(p.amount)) + '"><span>€</span></div></label><button class="icon del" title="Entfernen">🗑</button></div>').join('') + '<button class="linkbtn" id="ppAdd">＋ weiteren Abschlag</button>' +
          '<div id="ppSum" class="lead"></div>';
        $$('.pprow').forEach(row => {
          const p = inv.prepayments[+row.dataset.i];
          $$('[data-k]', row).forEach(el => el.oninput = () => { p[el.dataset.k] = el.value; touch(); ppSum(); schedulePv(); });
          $('button', row).onclick = () => { inv.prepayments.splice(+row.dataset.i, 1); if (!inv.prepayments.length) inv.hasPrepay = false; touch(); render(); };
        });
        $('#ppAdd').onclick = () => { inv.prepayments.push({ label: '', amount: '' }); touch(); drawPp(); };
        ppSum();
      }
      function ppSum() { const rr = C.calc(normalized(inv)); $('#ppSum').innerHTML = rr.prepaid ? 'Es bleiben noch zu zahlen: <b>' + C.euro(rr.due) + '</b>' : ''; }
      $$('[data-pp]', body).forEach(b => b.onclick = () => { inv.hasPrepay = b.dataset.pp === '1'; if (!inv.hasPrepay) inv.prepayments = []; touch(); render(); });
      $$('[data-d]', body).forEach(b => b.onclick = () => { inv.paymentDays = +b.dataset.d; touch(); render(); });
      $('#close').oninput = e => { inv.closingText = e.target.value; touch(); schedulePv(); };
      drawPp();
      let pvUrl = null, pvTimer = null, lastBytes = null;
      async function pv() {
        try {
          const nn = normalized(inv); nn.number = String(S.company.nextNumber);
          const { bytes } = await makePdf(nn, true); lastBytes = bytes;
          if (pvUrl) URL.revokeObjectURL(pvUrl);
          pvUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
          $('#pv').src = pvUrl + '#toolbar=0&navpanes=0&view=FitH';
        } catch (e) { console.error(e); }
      }
      function schedulePv() { clearTimeout(pvTimer); pvTimer = setTimeout(pv, 900); }
      $('#big').onclick = () => lastBytes && showPdf(lastBytes, 'Vorschau');
      pv();
      $('#finish').onclick = () => finish(inv);
    }
    navsum();
  }

  async function finish(inv) {
    const n = normalized(inv);
    const errs = C.check(n, S.company);
    if (errs.length) {
      await ask('<h3>Da fehlt noch etwas</h3><ul>' + errs.map(e => '<li>' + esc(e) + '</li>').join('') + '</ul>', 'OK', false);
      return;
    }
    const number = String(S.company.nextNumber).trim();
    if (S.invoices.some(x => x.status === 'final' && String(x.number) === number)) { toast('Die Rechnungsnummer ' + esc(number) + ' gibt es schon. Bitte in den Einstellungen die nächste Nummer ändern.', true); return; }
    const r = C.calc(n);
    const ok = await ask('<h3>Rechnung jetzt fertigstellen?</h3><p class="lead">Rechnung Nr. <b>' + esc(number) + '</b> an <b>' + esc(n.customer.name) + '</b> über <b>' + C.euro(r.due) + '</b>' + (r.prepaid ? ' (nach Abzug der Abschläge)' : '') + '.</p><p>Danach kann sie <b>nicht mehr geändert</b> werden.</p>', '✔ Ja, fertigstellen', 'Nochmal prüfen');
    if (!ok) return;
    if (dir && !dirOk) await reconnect();
    Object.assign(n, { number, status: 'final', issuedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    delete n.step; delete n.hasPrepay;
    n.lines.forEach(l => delete l.showDesc);
    try {
      const { bytes } = await makePdf(n);
      S.invoices[S.invoices.findIndex(x => x.id === inv.id)] = n;
      S.company.nextNumber = /^\d+$/.test(number) ? String(parseInt(number, 10) + 1) : number + '-1';
      n.savedTo = await savePdf(n, bytes);
      save();
      go('done', n.id);
    } catch (e) { console.error(e); toast('Fehler beim Erstellen: ' + esc(e.message), true); }
  }

  // ======================= E-Mail mit Anhang =======================
  function mailTexts(inv) {
    const r = C.calc(inv);
    const typ = inv.type === '326' ? 'Abschlagsrechnung' : 'Rechnung';
    const subject = typ + ' ' + inv.number + (inv.subject ? ' – ' + inv.subject : '');
    const body = 'Sehr geehrte Damen und Herren,\r\n\r\nanbei erhalten Sie unsere ' + typ + ' Nr. ' + inv.number + ' über ' + C.euro(r.due).replace(' €', ' EUR') +
      ' als E-Rechnung (PDF mit eingebetteten ZUGFeRD-Daten).\r\n\r\nMit freundlichen Grüßen\r\n' + (S.company.owner || S.company.name) + '\r\n' + S.company.name +
      (S.company.phone ? '\r\nTel. ' + S.company.phone : '') + (S.company.email ? '\r\n' + S.company.email : '');
    return { subject, body };
  }
  // Vollständiger Windows-Pfad des Rechnungsordners (aus dem Speicherort dieses Programms)
  function folderPath() {
    if (NATIVE) return dir && dir.path ? dir.path.replace(/[\\/]+$/, '') : '';
    if (S.company.folderPath) return S.company.folderPath.replace(/[\\/]+$/, '');
    if (location.protocol !== 'file:' || !dir) return '';
    let p = decodeURIComponent(location.pathname);
    if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1);
    const parts = p.split('/'); parts.pop();
    if (parts[parts.length - 1] !== dir.name) return '';
    return location.host ? '\\\\' + location.host + '\\' + parts.filter(Boolean).join('\\') : parts.join('\\');
  }
  async function emailInvoice(inv) {
    const c = inv.customer || {};
    const { subject, body } = mailTexts(inv);
    const fname = fileName(inv, 'pdf');
    const year = (inv.date || today()).slice(0, 4);
    const { bytes } = await makePdf(inv);
    const where = await savePdf(inv, bytes); // liegt damit auch sicher im Ordner
    const inFolder = !where.startsWith('Downloads');
    const base = inFolder ? folderPath() : '';
    const full = base ? base + '\\' + year + '\\' + fname : '';
    // Windows-Programm: Entwurf mit Anhang direkt im Standard-E-Mail-Programm öffnen (MAPI)
    if (NATIVE && inFolder) {
      const t = toast('✉ Die E-Mail mit der Rechnung im Anhang wird geöffnet …');
      window.native.mail({ to: c.email || '', subject, body, rel: rel([year], fname) }).then(code => {
        if (code !== 0 && code !== 1) { t.remove(); openDock(); }
      });
      return;
    }
    // Browser mit eingerichtetem E-Mail-Zusatz: Entwurf mit Anhang direkt im E-Mail-Programm öffnen
    if (S.company.mailHelper && full) {
      const payload = JSON.stringify({ v: 1, to: c.email || '', subject, body, file: full });
      const u8 = new TextEncoder().encode(payload); let bin = ''; u8.forEach(x => { bin += String.fromCharCode(x); });
      (window.__rbNav || (u => { window.location.href = u; }))('rbrechnung:' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
      const t = toast('✉ Die E-Mail mit der Rechnung im Anhang wird geöffnet … <button class="linkbtn light">Kommt nichts? Hier klicken</button>');
      $('button', t).onclick = () => { t.remove(); openDock(); };
      return;
    }
    openDock();
    function openDock() {
    const blobUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const mailto = 'mailto:' + encodeURIComponent(c.email || '') + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body.replace(/\r/g, ''));
    const old = $('#maildock'); if (old) old.remove();
    const dock = document.createElement('div');
    dock.id = 'maildock';
    dock.innerHTML =
      '<div class="dk-step"><span class="dk-n">1</span><button class="btn big primary" data-m="open">✉ E-Mail öffnen</button></div>' +
      '<div class="dk-step"><span class="dk-n">2</span><div><b>Diese Rechnung mit der Maus in die E-Mail ziehen:</b></div></div>' +
      '<div class="dragfile" draggable="true" title="Mit gedrückter Maustaste in die E-Mail ziehen"><span class="pdfico">PDF</span><span><b>' + esc(fname) + '</b><small>anfassen &amp; ziehen ➜</small></span></div>' +
      '<div class="dk-step"><span class="dk-n">3</span><div>In der E-Mail auf <b>„Senden“</b> klicken.</div></div>' +
      (c.email ? '' : '<p class="muted small">Für diesen Kunden ist keine E-Mail-Adresse gespeichert – bitte im E-Mail-Programm eintragen.</p>') +
      '<details class="dk-help"><summary>Ziehen klappt nicht?</summary>' +
      '<p>Wenn das E-Mail-Fenster alles verdeckt: Rechnung festhalten und kurz über das Symbol des E-Mail-Programms <b>unten in der Taskleiste</b> fahren – dann kommt es nach vorne.</p>' +
      '<p>Oder in der E-Mail auf <b>📎 Anhang</b> klicken und im Fenster ' + (inFolder ? 'den Ordner <b>„' + esc(dir ? dir.name : 'Rechnungen') + '“ › ' + esc(year) + '</b>' : '<b>„Downloads“</b>') + ' öffnen, dann die Rechnung doppelt anklicken.</p>' +
      (full ? '<button class="linkbtn" data-m="copy">Speicherort kopieren</button>' : '') + '</details>' +
      '<button class="btn dk-close" data-m="close">✕ Fertig</button>';
    document.body.appendChild(dock);
    const card = $('.dragfile', dock);
    card.addEventListener('dragstart', ev => {
      if (NATIVE && inFolder) { ev.preventDefault(); window.native.drag(rel([year], fname)); return; }
      ev.dataTransfer.effectAllowed = 'copy';
      ev.dataTransfer.setData('DownloadURL', 'application/pdf:' + fname + ':' + blobUrl);
      card.classList.add('dragging');
    });
    card.addEventListener('dragend', () => card.classList.remove('dragging'));
    dock.onclick = async ev => {
      const b = ev.target.closest('[data-m]'); if (!b) return;
      const m = b.dataset.m;
      if (m === 'close') { dock.remove(); URL.revokeObjectURL(blobUrl); }
      if (m === 'open') { window.location.href = mailto; b.textContent = '✉ Nochmal öffnen'; b.classList.remove('primary'); card.classList.add('pulse'); }
      if (m === 'copy') { try { await navigator.clipboard.writeText(full); toast('Speicherort kopiert.'); } catch (e) { toast('Kopieren nicht möglich.', true); } }
    };
    }
  }

  async function viewInvoice(inv) {
    if (NATIVE && dir && dirOk) {
      const year = (inv.date || today()).slice(0, 4), name = fileName(inv, 'pdf');
      if (!(await fileExists([year], name))) { const { bytes } = await makePdf(inv); await savePdf(inv, bytes); }
      const err = await window.native.open(rel([year], name));
      if (!err) return;
    }
    const { bytes } = await makePdf(inv); showPdf(bytes, (inv.type === '326' ? 'Abschlagsrechnung ' : 'Rechnung ') + inv.number);
  }

  function vDone(main) {
    const inv = S.invoices.find(x => x.id === param); if (!inv) return go('home');
    const c = inv.customer || {};
    const r = C.calc(inv);
    const typ = inv.type === '326' ? 'Abschlagsrechnung' : 'Rechnung';
    main.innerHTML = '<div class="center"><div class="hero card done"><div class="bigcheck">✔</div><h1>Fertig!</h1>' +
      '<p class="lead">' + typ + ' <b>' + esc(inv.number) + '</b> an ' + esc(c.name) + ' über <b>' + C.euro(r.due) + '</b>.</p>' +
      '<p>Gespeichert unter:<br><b class="path">' + esc(inv.savedTo || '') + '</b></p>' +
      '<div class="tiles small"><button class="tile" id="dView"><span class="ico">👁</span><span class="t">Ansehen oder drucken</span></button>' +
      (NATIVE && dir && dirOk ? '<button class="tile" id="dShow"><span class="ico">📂</span><span class="t">Im Ordner zeigen</span></button>' : '') +
      '<button class="tile" id="dMail"><span class="ico">✉</span><span class="t">Per E-Mail senden</span><span class="s">mit der Rechnung im Anhang</span></button>' +
      '<button class="tile primary" id="dHome"><span class="ico">⌂</span><span class="t">Zur Startseite</span></button></div>' +
      (c.email ? '' : '<p class="muted small">Für diesen Kunden ist keine E-Mail-Adresse gespeichert (unter „Kunden“ ergänzen).</p>') + '</div></div>';
    $('#dView').onclick = () => viewInvoice(inv);
    if ($('#dShow')) $('#dShow').onclick = () => window.native.show(rel([(inv.date || today()).slice(0, 4)], fileName(inv, 'pdf')));
    $('#dMail').onclick = () => emailInvoice(inv);
    $('#dHome').onclick = () => go('home');
  }

  // ======================= Rechnungen =======================
  function vInvoices(main) {
    main.innerHTML = '<div class="head"><h1>Alle Rechnungen</h1><button class="btn big primary" id="n">＋ Neue Rechnung</button></div><input class="search" id="q" placeholder="🔍  Suchen: Kunde, Nummer, Baustelle …"><div id="ilist"></div>';
    $('#n').onclick = newInvoice;
    function draw() {
      const q = $('#q').value.trim().toLowerCase();
      const list = S.invoices.filter(i => !q || [i.number, i.customer && i.customer.name, i.subject].join(' ').toLowerCase().includes(q))
        .sort((a, b) => (b.status === 'draft') - (a.status === 'draft') || String(b.date).localeCompare(String(a.date)) || String(b.number).localeCompare(String(a.number), 'de', { numeric: true }));
      let year = '';
      $('#ilist').innerHTML = list.map(i => {
        const r = C.calc(normalized(i));
        const y = i.status === 'draft' ? 'Angefangen' : (i.date || '').slice(0, 4);
        const head = y !== year ? '<h3 class="yh">' + esc(y) + '</h3>' : ''; year = y;
        const cname = (i.customer && i.customer.name) || (S.customers.find(c => c.id === i.customerId) || {}).name || 'ohne Kunde';
        const st = i.status === 'draft' ? '<span class="tag draft">angefangen</span>' : i.cancelled ? '<span class="tag cancel">storniert</span>' : i.paidAt ? '<span class="tag paid">bezahlt ' + C.dateDE(i.paidAt) + '</span>' : '<span class="tag open">offen</span>';
        const btns = i.status === 'draft'
          ? '<button class="btn primary" data-a="cont">Weiterschreiben</button><button class="btn" data-a="del">Löschen</button>'
          : '<button class="btn" data-a="view">Ansehen</button>' + (i.cancelled ? '' : '<button class="btn" data-a="mail">✉ E-Mail</button>') + (i.cancelled ? '' : i.paidAt ? '<button class="btn" data-a="unpaid">doch nicht bezahlt</button>' : '<button class="btn ok" data-a="paid">✔ Ist bezahlt</button>') +
            '<details class="more"><summary title="Mehr">⋯</summary><div><button class="linkbtn" data-a="copy">Als neue Rechnung kopieren</button><button class="linkbtn" data-a="save">PDF nochmal speichern</button><button class="linkbtn" data-a="xml">E-Rechnungs-Daten (XML) speichern</button>' + (i.cancelled ? '' : '<button class="linkbtn" data-a="cancel">Als storniert markieren</button>') + '</div></details>';
        return head + '<div class="irow" data-id="' + i.id + '"><div class="inr">' + (i.status === 'draft' ? '–' : esc(i.number)) + '</div><div class="ibody"><b>' + esc(cname) + '</b><div class="muted">' + C.dateDE(i.date) + (i.subject ? ' · ' + esc(i.subject) : '') + '</div></div><div class="amt">' + C.euro(r.gross) + '<div>' + st + '</div></div><div class="ibtn">' + btns + '</div></div>';
      }).join('') || '<div class="emptyl">Noch keine Rechnungen.</div>';
      $$('.irow [data-a]').forEach(b => b.onclick = async () => {
        const inv = S.invoices.find(x => x.id === b.closest('.irow').dataset.id); const a = b.dataset.a;
        if (a === 'cont') go('wizard', inv.id);
        if (a === 'del' && await ask('<p class="lead">Angefangene Rechnung löschen?</p>', 'Löschen')) { S.invoices = S.invoices.filter(x => x !== inv); save(); draw(); }
        if (a === 'view') viewInvoice(inv);
        if (a === 'mail') emailInvoice(inv);
        if (a === 'paid') { inv.paidAt = today(); save(); draw(); undoToast('Als bezahlt markiert.', () => { inv.paidAt = null; save(); draw(); }); }
        if (a === 'unpaid') { inv.paidAt = null; save(); draw(); }
        if (a === 'save') { const { bytes } = await makePdf(inv); const w = await savePdf(inv, bytes); toast('Gespeichert: ' + esc(w)); }
        if (a === 'xml') { const xml = new TextEncoder().encode(C.buildXML(inv, companyForPdf())); if (dir && dirOk) { await writeFile([(inv.date || '').slice(0, 4)], fileName(inv, 'xml'), xml); toast('XML im Ordner gespeichert.'); } else download(xml, fileName(inv, 'xml'), 'text/xml'); }
        if (a === 'copy') {
          const n = clone(inv); Object.assign(n, { id: uid(), status: 'draft', step: 3, number: '', issuedAt: null, paidAt: null, cancelled: false, savedTo: null, date: today(), periodStart: today(), periodEnd: '', prepayments: [], hasPrepay: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
          const c = S.customers.find(x => x.name === (inv.customer || {}).name); if (c) n.customerId = c.id;
          S.invoices.push(n); save(); go('wizard', n.id); toast('Kopie angelegt – Datum und Mengen bitte anpassen.');
        }
        if (a === 'cancel' && await ask('<h3>Als storniert markieren?</h3><p>Das ist nur ein Vermerk in dieser Liste. Wurde die Rechnung schon verschickt, braucht es eine Storno- oder Korrekturrechnung – am besten mit dem Steuerberater klären.</p>', 'Markieren')) { inv.cancelled = true; save(); draw(); }
      });
    }
    $('#q').oninput = draw; draw();
  }

  // ======================= Kunden =======================
  function customerForm(box, cust, done) {
    const isNew = !cust;
    const max = S.customers.reduce((m, c) => Math.max(m, parseInt(c.nr, 10) || 1000), 1000);
    const c = cust ? clone(cust) : { id: uid(), nr: String(max + 1), name: '', addition: '', street: '', zip: '', city: '', country: 'DE', email: '', vatId: '', buyerRef: '' };
    const f = (k, label, ph) => '<label class="big">' + label + '<input data-k="' + k + '" value="' + esc(c[k]) + '" placeholder="' + esc(ph || '') + '"></label>';
    box.innerHTML = '<div class="card cform"><h2>' + (isNew ? 'Neuer Kunde' : 'Kunde ändern') + '</h2>' +
      f('name', 'Name oder Firma', 'z. B. Familie Müller oder Muster GmbH') + f('street', 'Straße und Hausnummer') +
      '<div class="grid-zip">' + f('zip', 'PLZ') + f('city', 'Ort') + '</div>' + f('email', 'E-Mail <span class="muted">(freiwillig, für den Rechnungsversand)</span>') +
      '<details><summary>Weitere Angaben (meistens nicht nötig)</summary>' + f('addition', 'Zusatz, z. B. z. Hd. Frau Meier') + '<div class="grid3">' + f('nr', 'Kunden-Nr.') + f('country', 'Land', 'DE') + f('vatId', 'USt-IdNr.') + '</div>' + f('buyerRef', 'Feste Referenz / Leitweg-ID des Kunden') + '</details>' +
      '<div class="cerr"></div><div class="row"><button class="btn big primary" data-c="save">✔ Kunde speichern</button><button class="btn big" data-c="cancel">Abbrechen</button>' + (!isNew && !S.invoices.some(i => i.customerId === c.id) ? '<button class="linkbtn danger" data-c="del">Kunde löschen</button>' : '') + '</div></div>';
    $$('[data-k]', box).forEach(el => el.oninput = () => { c[el.dataset.k] = el.value; });
    $('[data-k=name]', box).focus();
    box.scrollIntoView({ block: 'start', behavior: 'smooth' });
    $('[data-c=cancel]', box).onclick = () => { box.innerHTML = ''; };
    $('[data-c=save]', box).onclick = () => {
      ['name', 'street', 'zip', 'city', 'email', 'nr', 'vatId', 'addition', 'buyerRef'].forEach(k => c[k] = String(c[k] || '').trim());
      const miss = [!c.name && 'Name', !c.street && 'Straße', !c.zip && 'PLZ', !c.city && 'Ort'].filter(Boolean);
      if (miss.length) { $('.cerr', box).innerHTML = '<div class="errs">⚠ Bitte noch eintragen: ' + miss.join(', ') + '</div>'; return; }
      c.country = (c.country || 'DE').toUpperCase();
      const i = S.customers.findIndex(x => x.id === c.id);
      if (i >= 0) S.customers[i] = c; else S.customers.push(c);
      save(); toast('Kunde gespeichert.'); if (done) done(c);
    };
    const del = $('[data-c=del]', box);
    if (del) del.onclick = async () => { if (await ask('<p class="lead">Kunde „' + esc(c.name) + '“ löschen?</p>', 'Löschen')) { S.customers = S.customers.filter(x => x.id !== c.id); save(); render(); } };
  }
  function vCustomers(main) {
    main.innerHTML = '<div class="head"><h1>Kunden</h1><button class="btn big primary" id="n">＋ Neuer Kunde</button></div><div id="cf"></div><input class="search" id="q" placeholder="🔍  Kunden suchen …"><div class="cgrid" id="cl"></div>';
    const draw = () => {
      const q = $('#q').value.trim().toLowerCase();
      $('#cl').innerHTML = S.customers.filter(c => !q || (c.name + ' ' + c.city).toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name, 'de'))
        .map(c => '<button class="ccard" data-id="' + c.id + '"><b>' + esc(c.name) + '</b><span>' + esc(custLine(c)) + '</span><i>' + S.invoices.filter(i => i.customerId === c.id && i.status === 'final').length + ' Rechnungen · antippen zum Ändern</i></button>').join('') || '<p class="muted">Keine Kunden gefunden.</p>';
      $$('.ccard', main).forEach(b => b.onclick = () => customerForm($('#cf'), S.customers.find(x => x.id === b.dataset.id), () => render()));
    };
    $('#q').oninput = draw; draw();
    $('#n').onclick = () => customerForm($('#cf'), null, () => render());
  }

  // ======================= Einstellungen =======================
  function vSettings(main) {
    const co = S.company;
    const f = (k, label, ph) => '<label>' + label + '<input data-k="' + k + '" value="' + esc(co[k]) + '" placeholder="' + esc(ph || '') + '"></label>';
    const bank = i => { const b = co.banks[i] || {}; return '<div class="grid3"><label>Bank ' + (i + 1) + '<input data-b="' + i + '" data-f="name" value="' + esc(b.name) + '"></label><label>IBAN<input data-b="' + i + '" data-f="iban" value="' + esc(b.iban) + '"></label><label>BIC<input data-b="' + i + '" data-f="bic" value="' + esc(b.bic) + '"></label></div>'; };
    main.innerHTML = '<div class="head"><h1>Einstellungen</h1></div><p class="muted">Muss normalerweise nur einmal eingerichtet werden. Änderungen werden sofort gespeichert.</p>' +
      '<details class="card"' + (co.name ? '' : ' open') + '><summary>📦 Firmendaten-Datei</summary><p>Eine Firmendaten-Datei enthält alles Betriebsspezifische: Firma, Bank, Logo, Briefbogen, Leistungskatalog und Kunden. Damit lässt sich das Programm auf einem anderen Computer in einem Schritt einrichten.</p>' +
      '<div class="row"><button class="btn primary" id="fdImp">📥 Firmendaten-Datei einlesen …</button><button class="btn" id="fdExp">Firmendaten als Datei speichern</button></div>' +
      '<p class="muted small">Für Administratoren: Liegt die Datei als <span class="path">C:\\ProgramData\\Rechnungstool\\firmendaten.json</span> auf dem Computer, wird sie beim ersten Start automatisch übernommen.</p></details>' +
      '<details class="card" open><summary>📁 Speicherort</summary><p>' + (dir && folderLost ? '<span class="errs" style="display:block">⚠ Der Ordner „' + esc(dir.name) + '“ wurde nicht gefunden (verschoben oder umbenannt?). Bitte unten auf „Anderen Ordner wählen“ klicken und ihn an seinem neuen Platz auswählen.</span>' : dir ? 'Alles wird im Ordner <b>„' + esc(NATIVE && dir.path ? dir.path : dir.name) + '“</b> gespeichert: die PDFs nach Jahren sortiert, die Daten im Unterordner „Daten“ (mit einer Sicherungskopie pro Tag).' : 'Es ist noch kein Ordner eingerichtet.') + '</p>' +
      (fsSupported ? '<button class="btn" id="pick">' + (dir ? 'Anderen Ordner wählen' : 'Ordner auswählen') + '</button>' : '<div class="errs">Dieser Browser kann nicht direkt in einen Ordner speichern. Bitte Google Chrome oder Microsoft Edge verwenden.</div>') +
      '<div class="row"><button class="btn" id="exp">Sicherungsdatei zusätzlich herunterladen</button><label class="btn filebtn">Sicherung einspielen …<input type="file" id="imp" accept=".json"></label></div></details>' +
      (NATIVE
        ? '<details class="card"><summary>✉ E-Mail-Versand</summary><p>„Per E-Mail senden“ öffnet einen fertigen Entwurf mit der Rechnung im Anhang – im <b>Standard-E-Mail-Programm</b> von Windows (z. B. Thunderbird oder Outlook).</p>' +
          '<div class="row"><button class="btn" id="mailTest">E-Mail-Programm prüfen</button><span class="muted small">Zeigt, welches E-Mail-Programm benutzt wird.</span></div></details>'
        : '<details class="card"' + (S.company.mailHelper ? '' : ' open') + '><summary>✉ E-Mail-Versand</summary>' +
      '<p>Mit dem <b>E-Mail-Zusatz</b> öffnet „Per E-Mail senden“ direkt einen fertigen Entwurf mit der Rechnung im Anhang – im Standard-E-Mail-Programm (z. B. Thunderbird oder Outlook).</p>' +
      '<ol class="steps-list"><li>Den Ordner „E-Mail-Zusatz“ entpacken und darin <b>„E-Mail-Zusatz einrichten.cmd“</b> doppelt anklicken.</li><li>Es erscheint ein Fenster „Der E-Mail-Zusatz ist eingerichtet ✔“.</li><li>Browser einmal ganz schließen und neu öffnen, dann hier das Häkchen setzen.</li></ol>' +
      '<label class="check"><input type="checkbox" id="mh"' + (S.company.mailHelper ? ' checked' : '') + '> Der E-Mail-Zusatz ist auf diesem Computer eingerichtet</label>' +
      '<div class="row"><button class="btn" id="mhTest">Zusatz testen</button>' + (folderPath() ? '' : '<span class="muted small">Hinweis: Der Zusatz funktioniert nur, wenn dieses Programm direkt im Rechnungsordner liegt.</span>') + '</div></details>') +
      '<details class="card"><summary>🧾 Leistungskatalog (Preise zum Antippen)</summary><div id="cat"></div><button class="btn" id="catAdd">＋ Leistung hinzufügen</button></details>' +
      '<details class="card"' + (param === 'firma' || !co.name ? ' open' : '') + '><summary>🏢 Firma, Steuernummer, Bank</summary><div class="grid2">' + f('name', 'Firmenname') + f('owner', 'Inhaber') + '</div><div class="grid3">' + f('street', 'Straße') + f('zip', 'PLZ') + f('city', 'Ort') + '</div>' +
      '<label>Werkstatt-Adresse (Fußzeile)<textarea data-k="workshop" rows="2">' + esc(co.workshop) + '</textarea></label>' +
      '<div class="grid3">' + f('phone', 'Telefon') + f('fax', 'Telefax') + f('mobile', 'Mobil') + '</div><div class="grid3">' + f('email', 'E-Mail') + f('taxNumber', 'Steuernummer') + f('vatId', 'USt-IdNr. (falls vorhanden)', 'DE…') + '</div>' + bank(0) + bank(1) + '<p class="muted small">Die erste Bank steht als Zahlungskonto in der E-Rechnung.</p></details>' +
      '<details class="card"><summary>🔢 Rechnungsnummer, Zahlungsziel, Schlusstext</summary><div class="grid3">' + f('nextNumber', 'Nächste Rechnungsnummer') + f('paymentDays', 'Zahlungsziel in Tagen') + '<div></div></div><label>Standard-Schlusstext<textarea data-k="closingText" rows="4">' + esc(co.closingText) + '</textarea></label></details>' +
      '<details class="card"><summary>🎨 Briefbogen</summary>' + f('header1', 'Leistungen Zeile 1 (getrennt mit |)') + f('header2', 'Leistungen Zeile 2 (getrennt mit |)') + f('barText', 'Text im Balken rechts') +
      '<div class="grid3"><label>Hauptfarbe<input type="color" data-k="colorPrimary" value="' + esc(co.colorPrimary || '#2F4A6D') + '"></label><label>Akzentfarbe<input type="color" data-k="colorAccent" value="' + esc(co.colorAccent || '#E0B12B') + '"></label><label class="check" style="margin-top:28px"><input type="checkbox" id="showBar"' + (co.showBar === true || (co.showBar == null && co.barText) ? ' checked' : '') + '> Farbbalken rechts</label></div>' +
      '<div class="row"><label class="btn filebtn">Logo ersetzen …<input type="file" id="logo" accept="image/png,image/jpeg"></label><button class="btn" id="logoReset">Logo entfernen</button><button class="btn" id="test">Probeseite ansehen</button></div></details>' +
      '<p class="muted small">Rechnungstool Version ' + esc(window.RBVersion || '–') + (NATIVE ? ' · Windows-Programm' : ' · Browser-Version') + '</p>';
    $$('[data-k]', main).forEach(el => el.oninput = () => { const k = el.dataset.k; co[k] = k === 'paymentDays' ? (parseInt(el.value, 10) || 0) : el.value; save(); });
    $$('[data-b]', main).forEach(el => el.oninput = () => { const i = +el.dataset.b; co.banks[i] = co.banks[i] || {}; co.banks[i][el.dataset.f] = el.value.trim(); save(); });
    $$('[data-b][data-f=iban]', main).forEach(el => el.onblur = () => { if (el.value && !C.ibanValid(el.value)) toast('Diese IBAN scheint falsch zu sein: ' + esc(el.value), true); });
    if ($('#pick')) $('#pick').onclick = async () => { if (await connectFolder()) { toast('Ordner verbunden.'); render(); } };
    $('#fdImp').onclick = () => pickFirmaFile(() => render());
    $('#fdExp').onclick = exportFirma;
    if ($('#mailTest')) $('#mailTest').onclick = () => window.native.mailTest();
    if ($('#mh')) $('#mh').onchange = e => { S.company.mailHelper = e.target.checked; save(); toast(e.target.checked ? 'E-Mail-Zusatz eingeschaltet.' : 'E-Mail-Zusatz ausgeschaltet.'); };
    if ($('#mhTest')) $('#mhTest').onclick = () => { window.location.href = 'rbrechnung:test'; toast('Jetzt sollte ein Fenster „Der E-Mail-Zusatz ist eingerichtet ✔“ erscheinen. Kommt nichts, ist der Zusatz noch nicht eingerichtet.'); };
    $('#exp').onclick = () => download(new TextEncoder().encode(JSON.stringify(S, null, 1)), 'Rechnungen_Sicherung_' + today() + '.json', 'application/json');
    $('#imp').onchange = e => {
      const file = e.target.files[0]; if (!file) return;
      const rd = new FileReader();
      rd.onload = async () => {
        try {
          const d = JSON.parse(rd.result); if (!d.company || !Array.isArray(d.invoices)) throw new Error('Das ist keine Sicherungsdatei.');
          if (await ask('<p class="lead">Sicherung mit ' + d.invoices.length + ' Rechnungen und ' + (d.customers || []).length + ' Kunden einspielen?</p><p>Die aktuellen Daten werden ersetzt.</p>', 'Einspielen')) { S = normalizeState(d); save(); toast('Sicherung eingespielt.'); go('home'); }
        } catch (err) { toast('Fehler: ' + esc(err.message), true); }
      };
      rd.readAsText(file);
    };
    function drawCat() {
      $('#cat').innerHTML = '<div class="cattab">' + S.catalog.map((k, i) => '<div class="catrow" data-i="' + i + '"><input data-c="group" value="' + esc(k.group) + '" placeholder="Gruppe"><input data-c="name" value="' + esc(k.name) + '" placeholder="Bezeichnung"><select data-c="unit">' + unitOpts(k.unit) + '</select><div class="eur"><input data-c="price" inputmode="decimal" value="' + esc(fmtMoneyIn(k.price)) + '" placeholder="Preis"><span>€</span></div><button class="icon del" title="Entfernen">🗑</button><textarea data-c="desc" rows="1" placeholder="Beschreibung (optional)">' + esc(k.desc) + '</textarea></div>').join('') + '</div>';
      $$('.catrow').forEach(row => {
        const k = S.catalog[+row.dataset.i];
        $$('[data-c]', row).forEach(el => el.oninput = () => { k[el.dataset.c] = el.dataset.c === 'price' ? (el.value.trim() === '' ? '' : parseNum(el.value)) : el.value; save(); });
        $('button', row).onclick = () => { const i = +row.dataset.i; const rem = S.catalog.splice(i, 1)[0]; save(); drawCat(); undoToast('Entfernt.', () => { S.catalog.splice(i, 0, rem); save(); drawCat(); }); };
      });
    }
    drawCat();
    $('#catAdd').onclick = () => { S.catalog.push({ id: uid(), group: 'Eigene', name: '', unit: 'LS', price: '', desc: '' }); save(); drawCat(); const r = $$('.catrow'); $('[data-c=name]', r[r.length - 1]).focus(); };
    $('#logo').onchange = e => { const file = e.target.files[0]; if (!file) return; const rd = new FileReader(); rd.onload = () => { co.logo = rd.result; co.logoOff = false; save(); toast('Logo übernommen.'); }; rd.readAsDataURL(file); };
    $('#logoReset').onclick = () => { co.logo = null; co.logoOff = false; save(); toast('Logo entfernt.'); };
    $('#showBar').onchange = e => { co.showBar = e.target.checked; save(); };
    $('#test').onclick = async () => {
      const inv = { number: 'MUSTER', type: '380', date: today(), periodStart: today(), periodEnd: today(), customer: { nr: '1000', name: 'Musterkunde GmbH', street: 'Musterstraße 1', zip: '12345', city: 'Musterstadt' }, subject: 'Probeseite', lines: [{ kind: 'item', pos: '1', name: 'Beispielleistung', desc: 'Beschreibung', qty: 2, unit: 'HUR', price: 59.8, vat: 19 }], prepayments: [] };
      try { const { bytes } = await makePdf(inv, true); showPdf(bytes, 'Probeseite'); } catch (e) { toast('Fehler: ' + esc(e.message), true); }
    };
  }

  // ======================= Start =======================
  document.addEventListener('DOMContentLoaded', async () => {
    if (/[?&]smoke=1/.test(location.search)) return;
    S = normalizeState(loadLocal());
    $$('header [data-v]').forEach(b => b.onclick = () => go(b.dataset.v));
    $('#brand').onclick = () => go('home');
    if (NATIVE) {
      const info = await window.native.info();
      setNativeDir(info);
      if (info.folder && info.folderExists) { dirOk = true; await syncWithFolder(false); applyPreset(info.preset); go(S.company.name ? 'home' : 'firma'); ensurePdfs(); return; }
      if (info.folder) { folderLost = true; return go('setup'); }
      if (info.suggestionHasData) { if (await connectFolder(info.suggestion)) { applyPreset(info.preset); toast('Vorhandene Rechnungen aus „' + esc(info.suggestion) + '“ übernommen.'); return go(S.company.name ? 'home' : 'firma'); } }
      return go('setup');
    }
    if (fsSupported) {
      try { dir = await idbGet('dir'); } catch (e) { dir = null; }
      if (dir) {
        try { dirOk = (await dir.queryPermission({ mode: 'readwrite' })) === 'granted'; } catch (e) { dirOk = false; }
        if (dirOk) {
          if (!(await folderAlive())) { dirOk = false; folderLost = true; return go('setup'); }
          await syncWithFolder(false); go('home'); ensurePdfs(); return;
        }
        return go('setup');
      }
      if (!sessionStorage.getItem('rb-skip')) return go('setup');
    }
    go('home');
  });
  window.addEventListener('beforeunload', () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* */ } });
  // Selbsttest für den Build (erzeugt eine Musterrechnung ohne Oberfläche)
  window.__rbSmoke = async () => {
    S = normalizeState(null);
    Object.assign(S.company, { name: 'Muster Malerbetrieb GmbH', owner: 'Max Mustermann', street: 'Musterstraße 1', zip: '12345', city: 'Musterstadt', phone: '01234 56789', email: 'info@example.com', taxNumber: '12345/67890', banks: [{ name: 'Musterbank', iban: 'DE02120300000000202051', bic: 'BYLADEM1001' }], header1: 'Malerarbeiten | Tapezierarbeiten', barText: 'Muster Malerbetrieb' });
    const inv = { number: 'TEST-1', type: '380', date: '2026-11-26', periodStart: '2026-10-21', periodEnd: '2026-11-13', customer: { nr: '1001', name: 'Musterbau Wohnungsgesellschaft mbH', street: 'Beispielweg 5', zip: '54321', city: 'Beispielstadt', country: 'DE' },
      orderRef: 'A-2026-0123', subject: 'Selbsttest', lines: [{ kind: 'item', pos: '1', name: 'Arbeitszeit', qty: 62, unit: 'HUR', price: 59.8, vat: 19 }, { kind: 'item', pos: '2', name: 'Decken und Wände streichen', qty: 1, unit: 'LS', price: 3420, vat: 19 }],
      prepayments: [{ label: 'Abschlagsrechnung Nr. 4780', amount: 4000 }], issuedAt: '2026-11-26T10:00:00+01:00' };
    const { bytes, xml } = await makePdf(inv);
    let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return { pdf: btoa(bin), xml, version: window.RBVersion };
  };
  window.__rb = { get state() { return S; }, folderPath: () => folderPath() }; // für Tests
})();
