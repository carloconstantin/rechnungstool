/* Rechnungsprogramm – einfache Oberfläche (Assistent) */
(function () {
  'use strict';
  const C = window.RBCore;
  const O = window.RBOffice;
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
  const isOffer = d => !!d && d.docKind === 'offer';
  const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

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
    d.offers = d.offers || [];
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
    for (const doc of savedDocs()) {
      const path = docPath(doc), name = fileName(doc, 'pdf');
      if (await fileExists(path, name)) continue;
      try { const { bytes } = await makePdf(doc); await writeFile(path, name, bytes); doc.savedTo = savedLabel(path, name); n++; }
      catch (e2) { console.error(e2); }
    }
    if (n) { save(); toast(n === 1 ? '1 Dokument wurde im Ordner nachgespeichert.' : n + ' Dokumente wurden im Ordner nachgespeichert.'); }
  }
  // Alles, was als PDF im Ordner liegen soll: Rechnungen, Mahnungen, Angebote
  function savedDocs() {
    const out = [];
    for (const i of S.invoices.filter(x => x.status === 'final')) { out.push(i); for (const rm of i.reminders || []) out.push(reminderDoc(i, rm)); }
    for (const o of S.offers.filter(x => x.status === 'final')) out.push(o);
    return out;
  }
  // Unterordner: Rechnungen nach Jahr, Angebote und Mahnungen in eigenen Ordnern
  function docPath(d) {
    const year = (d.date || today()).slice(0, 4);
    return d.docKind === 'offer' ? ['Angebote', year] : d.docKind === 'reminder' ? ['Mahnungen', year] : [year];
  }
  const savedLabel = (path, name) => 'Ordner „' + dir.name + '“ › ' + path.join(' › ') + ' › ' + name;
  async function savePdf(inv, bytes) {
    const name = fileName(inv, 'pdf');
    const path = docPath(inv);
    if (dir && dirOk) {
      try { await writeFile(path, name, bytes); return savedLabel(path, name); }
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
    const cust = String((inv.customer && inv.customer.name) || '').split(/\s+/)[0] || '';
    let base;
    if (inv.docKind === 'reminder') base = ['Zahlungserinnerung', '1-Mahnung', '2-Mahnung'][inv.level - 1] + '_zu_' + (inv.items || []).map(i => i.number).join('_') + '_' + inv.date;
    else base = (inv.docKind === 'offer' ? 'Angebot' : inv.type === '326' ? 'Abschlagsrechnung' : inv.type === '381' ? 'Stornorechnung' : 'Rechnung') + '_' + inv.number + (cust ? '_' + cust : '');
    return base.normalize('NFC').replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, '_') + '.' + ext;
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
  const clearToasts = () => $$('.toast').forEach(x => x.remove());
  function toast(msg, bad) {
    clearToasts();
    const t = document.createElement('div');
    t.className = 'toast' + (bad ? ' bad' : '');
    t.innerHTML = '<div class="tmsg">' + msg + '</div><button class="tx" title="Schließen" aria-label="Schließen">✕</button>';
    $('.tx', t).onclick = () => t.remove();
    document.body.appendChild(t);
    const ms = Math.min(bad ? 12000 : 8000, 3500 + String(msg).replace(/<[^>]*>/g, '').length * 45);
    setTimeout(() => t.remove(), ms);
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
    $('.tmsg button', t).onclick = () => { undo(); t.remove(); };
  }

  // Kleine Zähler in der oberen Leiste: überfällige Rechnungen (rot), Angebote ohne Antwort
  function navCounts() {
    if (!S) return;
    const set = (v, n, bad, title) => {
      const b = $('header [data-v="' + v + '"]'); if (!b) return;
      let c = $('.cnt', b);
      if (!n) { if (c) c.remove(); b.removeAttribute('title'); return; }
      if (!c) { c = document.createElement('span'); b.appendChild(c); }
      c.className = 'cnt' + (bad ? ' bad' : ''); c.textContent = n; b.title = title;
    };
    const late = S.invoices.filter(i => i.status === 'final' && isLate(i)).length;
    const waiting = S.offers.filter(o => o.status === 'final' && !o.invoiceId && !o.acceptedAt && !o.rejectedAt && o.validUntil >= today()).length;
    set('invoices', late, true, late + (late === 1 ? ' Rechnung ist' : ' Rechnungen sind') + ' überfällig');
    set('offers', waiting, false, waiting + (waiting === 1 ? ' Angebot wartet' : ' Angebote warten') + ' auf Antwort');
  }

  // ======================= Navigation =======================
  let view = 'home', param = null;
  function go(v, p) { clearToasts(); view = v; param = p == null ? null : p; render(); window.scrollTo(0, 0); }
  function render() {
    const main = $('main');
    $$('header [data-v]').forEach(b => b.classList.toggle('active', b.dataset.v === view));
    navCounts();
    document.body.classList.toggle('noheader', view === 'setup' || view === 'firma');
    const bn = $('#brandName'); if (bn && S) { bn.textContent = S.company.name || 'Rechnungen'; document.title = 'Rechnungen' + (S.company.name ? ' – ' + S.company.name : ''); }
    setStatus();
    ({ firma: vFirma, home: vHome, wizard: vWizard, done: vDone, invoices: vInvoices, offers: vOffers, customers: vCustomers, reports: vReports, settings: vSettings, setup: vSetup }[view] || vHome)(main);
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
    const open = S.invoices.filter(O.isOpen);
    const openSum = open.reduce((s, i) => s + C.calc(i).due, 0);
    const openOffers = S.offers.filter(o => o.status === 'final' && !o.acceptedAt && !o.rejectedAt && !(o.validUntil < today()));
    const dname = d => (d.customer && d.customer.name) || (S.customers.find(c => c.id === d.customerId) || {}).name || 'noch ohne Kunde';
    main.innerHTML = (S.company.name ? '' : '<div class="errs">⚠ Es fehlen noch die Firmendaten (Name, Anschrift, Bank). <button class="btn" id="hFirma">Jetzt einrichten</button></div>') +
      '<div class="hello"><h1>Guten Tag!</h1><div class="muted">' + longDate() + '</div></div>' +
      '<div class="tiles">' +
      '<button class="tile primary" id="tNew"><span class="ico">＋</span><span class="t">Neue Rechnung schreiben</span></button>' +
      '<button class="tile" id="tOffer"><span class="ico">📝</span><span class="t">Neues Angebot</span><span class="s">' + (openOffers.length ? openOffers.length + ' offene Angebote' : 'Kostenvoranschlag schreiben') + '</span></button>' +
      (drafts.length ? '<button class="tile warmt" id="tDraft"><span class="ico">✎</span><span class="t">Angefangene Rechnung weiterschreiben</span><span class="s">' + esc(dname(drafts[0])) + (drafts.length > 1 ? ' (+' + (drafts.length - 1) + ' weitere)' : '') + '</span></button>' : '') +
      '<button class="tile" data-go="invoices"><span class="ico">🗂</span><span class="t">Alle Rechnungen</span><span class="s">' + S.invoices.filter(i => i.status === 'final').length + ' fertige Rechnungen</span></button>' +
      '<button class="tile" data-go="customers"><span class="ico">👥</span><span class="t">Kunden</span><span class="s">' + S.customers.length + ' Kunden</span></button>' +
      '<button class="tile" data-go="reports"><span class="ico">📊</span><span class="t">Übersicht &amp; Export</span><span class="s">Umsatz ' + today().slice(0, 4) + ': ' + C.euro(O.summary(S.invoices, today().slice(0, 4), S.company, today()).net) + ' netto</span></button>' +
      '</div>' +
      '<section class="card"><h2>Noch nicht bezahlt' + (open.length ? ': <span class="big-num">' + C.euro(openSum) + '</span>' : '') + '</h2>' +
      (open.length ? '<div class="olist">' + open.sort((a, b) => String(a.date).localeCompare(String(b.date))).map(i => {
        const due = C.dueDateOf(i, S.company); const late = due < today(); const lr = lastReminder(i); const lvl = nextLevel(i);
        return '<div class="orow" data-id="' + i.id + '"><div><b>' + esc(i.customer.name) + '</b><div class="muted">' + esc(C.docTitle(i)) + ' ' + esc(i.number) + ' vom ' + C.dateDE(i.date) + ' · fällig ' + C.dateDE(due) + (late ? ' <span class="tag late">überfällig</span>' : '') +
          (lr ? ' · ' + esc(C.REMINDER_TITLES[lr.level - 1]) + ' am ' + C.dateDE(lr.date) + (lr.payBy >= today() ? ' (Frist bis ' + C.dateDE(lr.payBy) + ')' : '') : '') + '</div></div><div class="amt">' + C.euro(C.calc(i).due) + '</div><button class="btn" data-a="view">Ansehen</button>' +
          (remindDue(i) ? '<button class="btn warnb" data-a="remind">⚠ ' + esc(C.REMINDER_TITLES[lvl - 1]) + '</button>' : '') + '<button class="btn ok" data-a="paid">✔ Ist bezahlt</button></div>';
      }).join('') + '</div>' : '<p class="muted">Alles bezahlt. 👍</p>') + '</section>';
    $('#tNew').onclick = newInvoice;
    $('#tOffer').onclick = newOffer;
    if ($('#hFirma')) $('#hFirma').onclick = () => go('firma');
    if ($('#tDraft')) $('#tDraft').onclick = () => go('wizard', drafts[0].id);
    $$('[data-go]', main).forEach(b => b.onclick = () => go(b.dataset.go));
    $$('.orow button', main).forEach(b => b.onclick = async () => {
      const inv = S.invoices.find(x => x.id === b.closest('.orow').dataset.id);
      if (b.dataset.a === 'paid') { inv.paidAt = today(); save(); render(); undoToast('Als bezahlt markiert.', () => { inv.paidAt = null; save(); render(); }); }
      else if (b.dataset.a === 'remind') createReminder(inv);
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
  function newOffer() {
    const o = {
      id: uid(), docKind: 'offer', status: 'draft', step: 1, number: '', date: today(), validUntil: C.addDays(today(), S.company.offerDays || 30),
      customerId: '', customer: {}, buyerRef: '', subject: '', introText: S.company.offerIntroText || '', closingText: S.company.offerClosingText || '',
      lines: [], prepayments: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    S.offers.push(o); save(); go('wizard', o.id);
  }
  const findDoc = id => S.invoices.find(x => x.id === id) || S.offers.find(x => x.id === id);
  function removeDoc(d) { S.invoices = S.invoices.filter(x => x.id !== d.id); S.offers = S.offers.filter(x => x.id !== d.id); }
  const STEPS = ['Kunde', 'Was & wann', 'Leistungen', 'Prüfen & fertig'];

  function vWizard(main) {
    const inv = findDoc(param);
    if (!inv || inv.status !== 'draft') return go('home');
    const step = inv.step || 1;
    const offer = isOffer(inv);
    const touch = () => { inv.updatedAt = new Date().toISOString(); save(); };
    main.innerHTML = '<div class="wiz-head"><div class="stepper">' + STEPS.map((s, i) =>
      '<button class="st' + (i + 1 === step ? ' cur' : i + 1 < step ? ' done' : '') + '" data-s="' + (i + 1) + '"><span class="n">' + (i + 1 < step ? '✔' : i + 1) + '</span>' + s + '</button>').join('<span class="sep"></span>') +
      '</div></div><div id="stepBody"></div>' +
      '<div class="navbar"><button class="btn big" id="prev">' + (step === 1 ? '✕ Abbrechen' : '← Zurück') + '</button><div class="navsum" id="navsum"></div>' +
      (step < 4 ? '<button class="btn big primary" id="next">Weiter →</button>' : '<button class="btn big ok" id="finish">✔ ' + (offer ? 'Angebot' : 'Rechnung') + ' fertigstellen</button>') + '</div>';
    const body = $('#stepBody');
    const errBox = msgs => { const e = $('#errs'); if (e) e.innerHTML = msgs.length ? '<div class="errs">' + msgs.map(m => '<div>⚠ ' + esc(m) + '</div>').join('') + '</div>' : ''; };
    function navsum() { const r = C.calc(normalized(inv)); $('#navsum').innerHTML = r.sumNet ? 'Summe: <b>' + C.euro(r.gross) + '</b> <span class="muted">inkl. MwSt.</span>' : ''; }
    function stepCheck(s) {
      const n = normalized(inv); const e = [];
      if (s >= 1 && !inv.customerId) e.push('Bitte einen Kunden antippen.');
      if (s >= 2 && offer) {
        if (!n.date) e.push('Angebotsdatum fehlt.');
        if (!n.validUntil) e.push('Bitte eintragen, bis wann das Angebot gilt.');
        else if (n.date && n.validUntil < n.date) e.push('„Gültig bis“ liegt vor dem Angebotsdatum.');
      } else if (s >= 2) {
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
        if (empty) { removeDoc(inv); save(); return go(offer ? 'offers' : 'home'); }
        const keep = await ask(offer
          ? '<h3>Angebot abbrechen?</h3><p>Das angefangene Angebot kann gespeichert bleiben und später unter „Angebote“ weitergeschrieben werden.</p>'
          : '<h3>Rechnung abbrechen?</h3><p>Die angefangene Rechnung kann gespeichert bleiben und später auf der Startseite weitergeschrieben werden.</p>', 'Behalten', 'Ganz löschen');
        if (!keep) { removeDoc(inv); save(); }
        return go(offer ? 'offers' : 'home');
      }
      inv.step = step - 1; touch(); render();
    };
    if ($('#next')) $('#next').onclick = () => { const e = stepCheck(step); if (e.length) { errBox(e); window.scrollTo(0, 0); return; } inv.step = step + 1; touch(); render(); };

    // ---------- Schritt 1: Kunde
    if (step === 1) {
      body.innerHTML = '<h1>Für wen ist ' + (offer ? 'das Angebot' : 'die Rechnung') + '?</h1><div id="errs"></div>' +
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

    // ---------- Schritt 2 (Angebot): Was & bis wann gültig
    if (step === 2 && offer) {
      const c = S.customers.find(x => x.id === inv.customerId) || {};
      body.innerHTML = '<h1>Was wird angeboten?</h1><div id="errs"></div>' +
        '<div class="card"><div class="who">Angebot an: <b>' + esc(c.name) + '</b>, ' + esc(custLine(c)) + '</div>' +
        '<label class="big">Baustelle / worum geht es?<textarea id="subj" rows="2" placeholder="z. B. Malerarbeiten Treppenhaus, Musterstraße 12, Musterstadt">' + esc(inv.subject) + '</textarea></label>' +
        '<div class="grid3"><label class="big">Angebotsdatum<input type="date" id="dt" value="' + esc(inv.date) + '"></label>' +
        '<label class="big">Gültig bis<input type="date" id="vu" value="' + esc(inv.validUntil) + '"></label>' +
        '<label class="big">Ihr Zeichen <span class="muted">(freiwillig)</span><input id="bref" value="' + esc(inv.buyerRef) + '"></label></div>' +
        '<label class="big">Text vor den Leistungen<textarea id="intro" rows="2">' + esc(inv.introText) + '</textarea></label></div>';
      const bind = (id, k) => { $('#' + id).oninput = e => { inv[k] = e.target.value; touch(); }; };
      bind('subj', 'subject'); bind('dt', 'date'); bind('vu', 'validUntil'); bind('bref', 'buyerRef'); bind('intro', 'introText');
      $('#subj').focus();
    }

    // ---------- Schritt 2: Was & wann
    if (step === 2 && !offer) {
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
        $('#sumcard').innerHTML = r.sumNet ? '<table><tr><td>Summe netto</td><td class="num">' + C.euro(r.sumNet) + '</td></tr>' + r.vatList.map(v => '<tr><td>+ ' + v.rate + ' % Mehrwertsteuer</td><td class="num">' + C.euro(v.tax) + '</td></tr>').join('') + '<tr class="strong"><td>' + (offer ? 'Angebotssumme' : 'Rechnungsbetrag') + '</td><td class="num">' + C.euro(r.gross) + '</td></tr></table>' : '';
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
        (offer ? '<div class="sl">Gültig bis</div><div>' + C.dateDE(n.validUntil) + '</div>' : '<div class="sl">Gearbeitet</div><div>' + C.periodDE(n.periodStart, n.periodEnd) + '</div>') +
        '<div class="sl">Leistungen</div><div>' + n.lines.filter(l => l.kind === 'item').length + ' Positionen</div>' +
        '<div class="sl">Betrag</div><div><span class="big-num">' + C.euro(r.gross) + '</span><br><span class="muted">netto ' + C.euro(r.sumNet) + ' + ' + C.euro(r.taxTotal) + ' MwSt.</span></div></div>' +
        (offer
          ? '<div class="card"><div class="q">Wie lange soll das Angebot gelten?</div><div class="seg">' + [14, 30, 60].map(d => '<button data-v="' + d + '" class="' + (n.validUntil === C.addDays(n.date, d) ? 'on' : '') + '">' + d + ' Tage</button>').join('') + '</div>' +
            '<p class="muted">Gültig bis <b>' + C.dateDE(n.validUntil) + '</b></p></div>'
          : '<div class="card"><div class="q">Hat der Kunde für diesen Auftrag <b>schon etwas bezahlt</b> (Abschlag)?</div>' +
            '<div class="seg"><button data-pp="0" class="' + (!inv.hasPrepay ? 'on' : '') + '">Nein</button><button data-pp="1" class="' + (inv.hasPrepay ? 'on' : '') + '">Ja</button></div>' +
            '<div id="ppBox"></div></div>' +
            '<div class="card"><div class="q">Wie lange hat der Kunde Zeit zum Bezahlen?</div><div class="seg">' + [7, 14, 30].map(d => '<button data-d="' + d + '" class="' + (days === d ? 'on' : '') + '">' + d + ' Tage</button>').join('') + '</div>' +
            '<p class="muted">Zahlbar bis <b>' + C.dateDE(C.addDays(n.date, days)) + '</b></p></div>') +
        '<details class="card"><summary>Text am Ende ' + (offer ? 'des Angebots' : 'der Rechnung') + ' ändern</summary><textarea id="close" rows="5">' + esc(inv.closingText != null ? inv.closingText : offer ? S.company.offerClosingText : S.company.closingText) + '</textarea></details>' +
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
      $$('.seg [data-v]', body).forEach(b => b.onclick = () => { inv.validUntil = C.addDays(inv.date, +b.dataset.v); touch(); render(); });
      $('#close').oninput = e => { inv.closingText = e.target.value; touch(); schedulePv(); };
      if (!offer) drawPp();
      let pvUrl = null, pvTimer = null, lastBytes = null;
      async function pv() {
        try {
          const nn = normalized(inv); nn.number = String(offer ? S.company.nextOfferNumber : S.company.nextNumber);
          const { bytes } = await makePdf(nn, true); lastBytes = bytes;
          if (pvUrl) URL.revokeObjectURL(pvUrl);
          pvUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
          $('#pv').src = pvUrl + '#toolbar=0&navpanes=0&view=FitH';
        } catch (e) { console.error(e); }
      }
      function schedulePv() { clearTimeout(pvTimer); pvTimer = setTimeout(pv, 900); }
      $('#big').onclick = () => lastBytes && showPdf(lastBytes, 'Vorschau');
      pv();
      $('#finish').onclick = () => offer ? finishOffer(inv) : finish(inv);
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
      S.company.nextNumber = C.nextNo(number);
      n.savedTo = await savePdf(n, bytes);
      save();
      go('done', n.id);
    } catch (e) { console.error(e); toast('Fehler beim Erstellen: ' + esc(e.message), true); }
  }

  async function finishOffer(o) {
    const n = normalized(o);
    const errs = C.check(Object.assign({}, n, { periodStart: n.date }), S.company).map(e => e.replace('Rechnungsdatum', 'Angebotsdatum'));
    if (!n.validUntil) errs.push('Gültig bis fehlt.');
    if (errs.length) { await ask('<h3>Da fehlt noch etwas</h3><ul>' + errs.map(e => '<li>' + esc(e) + '</li>').join('') + '</ul>', 'OK', false); return; }
    const number = String(S.company.nextOfferNumber || 'A-1001').trim();
    if (S.offers.some(x => x.status === 'final' && String(x.number) === number)) { toast('Die Angebotsnummer ' + esc(number) + ' gibt es schon. Bitte in den Einstellungen die nächste Angebotsnummer ändern.', true); return; }
    const r = C.calc(n);
    const ok = await ask('<h3>Angebot jetzt fertigstellen?</h3><p class="lead">Angebot Nr. <b>' + esc(number) + '</b> an <b>' + esc(n.customer.name) + '</b> über <b>' + C.euro(r.gross) + '</b>, gültig bis ' + C.dateDE(n.validUntil) + '.</p><p>Danach kann es nicht mehr geändert, aber jederzeit als neues Angebot kopiert werden.</p>', '✔ Ja, fertigstellen', 'Nochmal prüfen');
    if (!ok) return;
    if (dir && !dirOk) await reconnect();
    Object.assign(n, { number, status: 'final', issuedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    delete n.step; delete n.hasPrepay; delete n.periodStart; delete n.periodEnd; delete n.paymentDays;
    n.lines.forEach(l => delete l.showDesc);
    try {
      const { bytes } = await makePdf(n);
      S.offers[S.offers.findIndex(x => x.id === o.id)] = n;
      S.company.nextOfferNumber = C.nextNo(number);
      n.savedTo = await savePdf(n, bytes);
      save();
      go('done', n.id);
    } catch (e) { console.error(e); toast('Fehler beim Erstellen: ' + esc(e.message), true); }
  }

  // ======================= E-Mail mit Anhang =======================
  function mailTexts(inv) {
    const r = C.calc(inv);
    const typ = C.docTitle(inv);
    const eur = c => C.euro(c).replace(' €', ' EUR');
    let subject, text;
    if (inv.docKind === 'offer') {
      subject = 'Angebot ' + inv.number + (inv.subject ? ' – ' + inv.subject : '');
      text = 'vielen Dank für Ihre Anfrage. Anbei erhalten Sie unser Angebot Nr. ' + inv.number + ' über ' + eur(r.gross) + ' (inkl. MwSt.). Das Angebot gilt bis zum ' + C.dateDE(inv.validUntil) + '.\r\n\r\nWir freuen uns auf Ihre Rückmeldung.';
    } else if (inv.docKind === 'reminder') {
      const it = (inv.items || [])[0] || {};
      subject = typ + ' zur ' + it.title + ' ' + it.number;
      text = 'anbei erhalten Sie unsere ' + typ + ' zur ' + it.title + ' Nr. ' + it.number + ' vom ' + C.dateDE(it.date) + '. Wir bitten um Überweisung von ' +
        eur((inv.items || []).reduce((s, x) => s + x.amount, 0) + (inv.fee || 0)) + ' bis zum ' + C.dateDE(inv.payBy) + '.\r\n\r\nSollten Sie die Zahlung inzwischen veranlasst haben, betrachten Sie diese E-Mail bitte als gegenstandslos.';
    } else if (inv.type === '381') {
      subject = 'Stornorechnung ' + inv.number + ' zur Rechnung ' + inv.refNumber;
      text = 'anbei erhalten Sie unsere Stornorechnung Nr. ' + inv.number + ' zur Rechnung Nr. ' + inv.refNumber + ' vom ' + C.dateDE(inv.refDate) + ' als E-Rechnung (PDF mit eingebetteten ZUGFeRD-Daten). Die Rechnung ist damit vollständig aufgehoben.';
    } else {
      subject = typ + ' ' + inv.number + (inv.subject ? ' – ' + inv.subject : '');
      text = 'anbei erhalten Sie unsere ' + typ + ' Nr. ' + inv.number + ' über ' + eur(r.due) + ' als E-Rechnung (PDF mit eingebetteten ZUGFeRD-Daten).';
    }
    const body = 'Sehr geehrte Damen und Herren,\r\n\r\n' + text + '\r\n\r\nMit freundlichen Grüßen\r\n' + (S.company.owner || S.company.name) + '\r\n' + S.company.name +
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
    const path = docPath(inv);
    const { bytes } = await makePdf(inv);
    const where = await savePdf(inv, bytes); // liegt damit auch sicher im Ordner
    const inFolder = !where.startsWith('Downloads');
    const base = inFolder ? folderPath() : '';
    const full = base ? base + '\\' + path.join('\\') + '\\' + fname : '';
    // Windows-Programm: Entwurf mit Anhang direkt im Standard-E-Mail-Programm öffnen (MAPI)
    if (NATIVE && inFolder) {
      const t = toast('✉ Die E-Mail mit der Rechnung im Anhang wird geöffnet …');
      window.native.mail({ to: c.email || '', subject, body, rel: rel(path, fname) }).then(code => {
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
      '<p>Oder in der E-Mail auf <b>📎 Anhang</b> klicken und im Fenster ' + (inFolder ? 'den Ordner <b>„' + esc(dir ? dir.name : 'Rechnungen') + '“ › ' + esc(path.join(' › ')) + '</b>' : '<b>„Downloads“</b>') + ' öffnen, dann die Rechnung doppelt anklicken.</p>' +
      (full ? '<button class="linkbtn" data-m="copy">Speicherort kopieren</button>' : '') + '</details>' +
      '<button class="btn dk-close" data-m="close">✕ Fertig</button>';
    document.body.appendChild(dock);
    const card = $('.dragfile', dock);
    card.addEventListener('dragstart', ev => {
      if (NATIVE && inFolder) { ev.preventDefault(); window.native.drag(rel(path, fname)); return; }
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
      const path = docPath(inv), name = fileName(inv, 'pdf');
      if (!(await fileExists(path, name))) { const { bytes } = await makePdf(inv); await savePdf(inv, bytes); }
      const err = await window.native.open(rel(path, name));
      if (!err) return;
    }
    const { bytes } = await makePdf(inv); showPdf(bytes, C.docTitle(inv) + ' ' + (inv.docKind === 'reminder' ? (inv.items || []).map(i => i.number).join(', ') : inv.number));
  }

  function vDone(main) {
    const inv = findDoc(param); if (!inv) return go('home');
    const c = inv.customer || {};
    const r = C.calc(inv);
    const typ = C.docTitle(inv);
    const orig = inv.type === '381' ? S.invoices.find(x => x.id === inv.refId) : null;
    main.innerHTML = '<div class="center"><div class="hero card done"><div class="bigcheck">✔</div><h1>Fertig!</h1>' +
      '<p class="lead">' + typ + ' <b>' + esc(inv.number) + '</b> an ' + esc(c.name) + ' über <b>' + C.euro(isOffer(inv) ? r.gross : r.due) + '</b>' +
      (orig ? ' – die Rechnung ' + esc(orig.number) + ' ist damit aufgehoben' : '') + '.</p>' +
      '<p>Gespeichert unter:<br><b class="path">' + esc(inv.savedTo || '') + '</b></p>' +
      '<div class="tiles small"><button class="tile" id="dView"><span class="ico">👁</span><span class="t">Ansehen oder drucken</span></button>' +
      (NATIVE && dir && dirOk ? '<button class="tile" id="dShow"><span class="ico">📂</span><span class="t">Im Ordner zeigen</span></button>' : '') +
      '<button class="tile" id="dMail"><span class="ico">✉</span><span class="t">Per E-Mail senden</span><span class="s">mit der Rechnung im Anhang</span></button>' +
      (orig ? '<button class="tile" id="dFix"><span class="ico">✎</span><span class="t">Korrigierte Rechnung schreiben</span><span class="s">als Kopie der alten Rechnung</span></button>' : '') +
      '<button class="tile primary" id="dHome"><span class="ico">⌂</span><span class="t">' + (isOffer(inv) ? 'Zu den Angeboten' : 'Zur Startseite') + '</span></button></div>' +
      (c.email ? '' : '<p class="muted small">Für diesen Kunden ist keine E-Mail-Adresse gespeichert (unter „Kunden“ ergänzen).</p>') + '</div></div>';
    $('#dView').onclick = () => viewInvoice(inv);
    if ($('#dShow')) $('#dShow').onclick = () => window.native.show(rel(docPath(inv), fileName(inv, 'pdf')));
    $('#dMail').onclick = () => emailInvoice(inv);
    if ($('#dFix')) $('#dFix').onclick = () => copyAsDraft(orig);
    $('#dHome').onclick = () => go(isOffer(inv) ? 'offers' : 'home');
  }

  // ======================= Rechnungen =======================
  function vInvoices(main) {
    main.innerHTML = '<div class="head"><h1>Alle Rechnungen</h1><button class="btn big primary" id="n">＋ Neue Rechnung</button></div><input class="search" id="q" placeholder="🔍  Suchen: Kunde, Nummer, Baustelle …"><div id="ilist"></div>';
    $('#n').onclick = newInvoice;
    function draw() {
      const q = $('#q').value.trim().toLowerCase();
      const list = S.invoices.filter(i => !q || [i.number, i.customer && i.customer.name, i.subject, i.refNumber].join(' ').toLowerCase().includes(q))
        .sort((a, b) => (b.status === 'draft') - (a.status === 'draft') || String(b.date).localeCompare(String(a.date)) || String(b.number).localeCompare(String(a.number), 'de', { numeric: true }));
      let year = '';
      $('#ilist').innerHTML = list.map(i => {
        const r = C.calc(normalized(i));
        const y = i.status === 'draft' ? 'Angefangen' : (i.date || '').slice(0, 4);
        const head = y !== year ? '<h3 class="yh">' + esc(y) + '</h3>' : ''; year = y;
        const cname = (i.customer && i.customer.name) || (S.customers.find(c => c.id === i.customerId) || {}).name || 'ohne Kunde';
        const storno = i.type === '381', lr = lastReminder(i), late = isLate(i);
        const st = i.status === 'draft' ? '<span class="tag draft">angefangen</span>' : storno ? '<span class="tag cancel">Storno zu ' + esc(i.refNumber) + '</span>' : i.cancelled ? '<span class="tag cancel">storniert</span>' : i.paidAt ? '<span class="tag paid">bezahlt ' + C.dateDE(i.paidAt) + '</span>' :
          (lr ? '<span class="tag late">' + esc(C.REMINDER_TITLES[lr.level - 1]) + ' ' + C.dateDE(lr.date) + '</span>' : late ? '<span class="tag late">überfällig</span>' : '<span class="tag open">offen</span>');
        const more = [];
        if (!storno) more.push('<button class="linkbtn" data-a="copy">Als neue Rechnung kopieren</button>');
        more.push('<button class="linkbtn" data-a="save">PDF nochmal speichern</button><button class="linkbtn" data-a="xml">E-Rechnungs-Daten (XML) speichern</button>');
        for (const rm of i.reminders || []) more.push('<button class="linkbtn" data-a="rview" data-l="' + rm.level + '">' + esc(C.REMINDER_TITLES[rm.level - 1]) + ' vom ' + C.dateDE(rm.date) + ' ansehen</button>');
        if (late && nextLevel(i) <= 3 && !remindDue(i)) more.push('<button class="linkbtn" data-a="remind">' + esc(C.REMINDER_TITLES[nextLevel(i) - 1]) + ' schreiben …</button>');
        if (!storno && !i.cancelled) more.push('<button class="linkbtn danger" data-a="storno">Stornieren (Stornorechnung) …</button>');
        if (storno) more.push('<button class="linkbtn" data-a="orig">Ursprüngliche Rechnung ' + esc(i.refNumber) + ' ansehen</button>');
        const btns = i.status === 'draft'
          ? '<button class="btn primary" data-a="cont">Weiterschreiben</button><button class="btn" data-a="del">Löschen</button>'
          : (remindDue(i) ? '<button class="btn warnb" data-a="remind">⚠ ' + esc(C.REMINDER_TITLES[nextLevel(i) - 1]) + '</button>' : '') + '<button class="btn" data-a="view">Ansehen</button>' + (i.cancelled ? '' : '<button class="btn" data-a="mail">✉ E-Mail</button>') + (i.cancelled || storno ? '' : i.paidAt ? '<button class="btn" data-a="unpaid">doch nicht bezahlt</button>' : '<button class="btn ok" data-a="paid">✔ Ist bezahlt</button>') +
            '<details class="more"><summary title="Weitere Möglichkeiten: kopieren, stornieren, Mahnungen …">Mehr ▾</summary><div>' + more.join('') + '</div></details>';
        return head + '<div class="irow' + (storno ? ' storno' : '') + '" data-id="' + i.id + '"><div class="inr">' + (i.status === 'draft' ? '–' : esc(i.number)) + '</div><div class="ibody"><b>' + esc(cname) + '</b><div class="muted">' + (i.type && i.type !== '380' ? esc(C.docTitle(i)) + ' · ' : '') + C.dateDE(i.date) + (i.subject ? ' · ' + esc(i.subject) : '') + '</div></div><div class="amt">' + C.euro(storno ? -r.gross : r.gross) + '<div>' + st + '</div></div><div class="ibtn">' + btns + '</div></div>';
      }).join('') || (q ? '<div class="emptyl">Keine Rechnung passt zu „' + esc(q) + '“.</div>' : '<div class="emptyl"><div class="eico">🧾</div><b>Noch keine Rechnungen</b><br>Die erste Rechnung ist in ein paar Minuten geschrieben – der Assistent führt Schritt für Schritt.<br><button class="btn big primary" data-e="newinv">＋ Erste Rechnung schreiben</button></div>');
      const e1 = $('#ilist [data-e=newinv]'); if (e1) e1.onclick = newInvoice;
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
        if (a === 'copy') copyAsDraft(inv);
        if (a === 'storno') createStorno(inv);
        if (a === 'remind') createReminder(inv);
        if (a === 'rview') { const rm = (inv.reminders || []).find(x => x.level === +b.dataset.l); if (rm) viewInvoice(reminderDoc(inv, rm)); }
        if (a === 'orig') { const o = S.invoices.find(x => x.id === inv.refId); if (o) viewInvoice(o); }
      });
    }
    $('#q').oninput = draw; draw();
  }

  function copyAsDraft(inv) {
    const n = clone(inv);
    Object.assign(n, { id: uid(), type: inv.type === '381' ? '380' : inv.type, status: 'draft', step: 3, number: '', issuedAt: null, paidAt: null, cancelled: false, cancelledBy: null, reminders: [], savedTo: null,
      date: today(), periodStart: inv.periodStart || today(), periodEnd: inv.periodEnd || '', prepayments: [], hasPrepay: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    for (const k of ['refNumber', 'refDate', 'refId', 'refPaid']) delete n[k];
    const c = S.customers.find(x => x.id === inv.customerId) || S.customers.find(x => x.name === (inv.customer || {}).name); if (c) n.customerId = c.id;
    S.invoices.push(n); save(); go('wizard', n.id); toast('Kopie angelegt – bitte Datum, Leistungen und Mengen prüfen.');
  }

  // ---------- Storno: eigene Stornorechnung (Typ 381) mit Bezug auf die Rechnung
  async function createStorno(inv) {
    const number = String(S.company.nextNumber).trim();
    if (S.invoices.some(x => x.status === 'final' && String(x.number) === number)) { toast('Die Rechnungsnummer ' + esc(number) + ' gibt es schon. Bitte in den Einstellungen die nächste Nummer ändern.', true); return; }
    const r = C.calc(inv);
    const ok = await ask('<h3>Rechnung ' + esc(inv.number) + ' stornieren?</h3><p class="lead">Es wird eine <b>Stornorechnung Nr. ' + esc(number) + '</b> über <b>' + C.euro(r.gross) + '</b> erstellt. Sie hebt die Rechnung vollständig auf.</p>' +
      '<p>So macht man es richtig, wenn eine verschickte Rechnung falsch war oder der Auftrag entfällt. Danach können Sie die Rechnung korrigiert neu schreiben.</p>' +
      '<p class="muted small">Die Stornorechnung bekommt die nächste Rechnungsnummer und kann nicht mehr geändert werden.</p>', '✔ Stornorechnung erstellen', 'Abbrechen');
    if (!ok) return;
    if (dir && !dirOk) await reconnect();
    const st = clone(inv);
    Object.assign(st, { id: uid(), type: '381', number, date: today(), refNumber: inv.number, refDate: inv.date, refId: inv.id, refPaid: !!inv.paidAt,
      introText: 'Hiermit stornieren wir die Rechnung Nr. ' + inv.number + ' vom ' + C.dateDE(inv.date) + ' vollständig:',
      closingText: 'Mit freundlichen Grüßen', issuedAt: new Date().toISOString(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      paidAt: null, reminders: [], cancelled: false, cancelledBy: null, savedTo: null });
    delete st.dueDate;
    try {
      const { bytes } = await makePdf(st);
      S.invoices.push(st);
      inv.cancelled = true; inv.cancelledBy = st.id;
      S.company.nextNumber = C.nextNo(number);
      st.savedTo = await savePdf(st, bytes);
      save();
      go('done', st.id);
    } catch (e) { console.error(e); toast('Fehler beim Erstellen: ' + esc(e.message), true); }
  }

  // ---------- Mahnwesen: Zahlungserinnerung → 1. Mahnung → 2. Mahnung
  const lastReminder = inv => { const r = inv.reminders || []; return r.length ? r[r.length - 1] : null; };
  const nextLevel = inv => (inv.reminders || []).length + 1;
  const isLate = inv => O.isOpen(inv) && C.dueDateOf(inv, S.company) < today();
  // Nächste Stufe vorschlagen: Rechnung überfällig und die Frist der letzten Mahnung abgelaufen
  const remindDue = inv => { const lr = lastReminder(inv); return isLate(inv) && nextLevel(inv) <= 3 && (!lr || lr.payBy < today()); };
  function reminderDoc(inv, rm) {
    const fee = (inv.reminders || []).filter(x => x.level <= rm.level).reduce((s2, x) => s2 + C.toCents(x.fee || 0), 0);
    return {
      docKind: 'reminder', id: inv.id + '-m' + rm.level, level: rm.level, number: '', date: rm.date, payBy: rm.payBy, customer: inv.customer, buyerRef: inv.buyerRef,
      items: [{ title: C.docTitle(inv), number: inv.number, date: inv.date, dueDate: C.dueDateOf(inv, S.company), amount: C.calc(inv).due }],
      fee, text: 'Sehr geehrte Damen und Herren,\n\n' + (rm.text || ''), closingText: rm.closingText, issuedAt: rm.issuedAt, lines: [], prepayments: [],
    };
  }
  async function createReminder(inv) {
    const level = nextLevel(inv);
    if (level > 3) { toast('Es wurden schon alle drei Stufen verschickt. Bitte jetzt persönlich nachfassen oder ein Inkassobüro einschalten.', true); return; }
    const co = S.company, title = C.REMINDER_TITLES[level - 1];
    const rm = { level, date: today(), payBy: C.addDays(today(), co.reminderDays || 7), fee: parseNum((co.reminderFees || [])[level - 1] || 0),
      text: (co.reminderTexts || [])[level - 1] || '', closingText: co.reminderClosingText || 'Mit freundlichen Grüßen', issuedAt: new Date().toISOString() };
    const all = (inv.reminders || []).concat([rm]);
    const doc = reminderDoc(Object.assign({}, inv, { reminders: all }), rm);
    const total = doc.items[0].amount + doc.fee;
    const ok = await ask('<h3>' + esc(title) + ' schreiben?</h3><p class="lead">' + esc(title) + ' an <b>' + esc(inv.customer.name) + '</b> zur ' + esc(C.docTitle(inv)) + ' Nr. <b>' + esc(inv.number) + '</b> (fällig seit ' + C.dateDE(doc.items[0].dueDate) + ').</p>' +
      '<p>Offener Betrag: <b>' + C.euro(total) + '</b>' + (doc.fee ? ' (inkl. ' + C.euro(doc.fee) + ' Mahngebühren)' : '') + '<br>Neue Zahlungsfrist: <b>' + C.dateDE(rm.payBy) + '</b></p>' +
      '<p class="muted small">Text, Frist und Gebühren lassen sich unter Einstellungen › „Angebote, Mahnungen, Steuerberater“ ändern.</p>', '✔ ' + title + ' erstellen');
    if (!ok) return;
    if (dir && !dirOk) await reconnect();
    try {
      const { bytes } = await makePdf(doc);
      inv.reminders = all;
      const where = await savePdf(doc, bytes);
      save(); render();
      docReady(doc, title + ' erstellt', where);
    } catch (e) { console.error(e); toast('Fehler beim Erstellen: ' + esc(e.message), true); }
  }
  // Kleines Fenster nach dem Erstellen: ansehen, per E-Mail senden
  function docReady(doc, headline, where) {
    const ov = document.createElement('div');
    ov.className = 'modal';
    ov.innerHTML = '<div class="box"><h3>✔ ' + esc(headline) + '</h3><p>Gespeichert unter:<br><b class="path">' + esc(where) + '</b></p>' +
      '<div class="row end"><button class="btn big" data-x="view">👁 Ansehen</button><button class="btn big" data-x="mail">✉ Per E-Mail senden</button><button class="btn big primary" data-x="close">Schließen</button></div></div>';
    ov.onclick = e => {
      const b = e.target.closest('[data-x]'); if (!b) return;
      if (b.dataset.x === 'view') viewInvoice(doc);
      if (b.dataset.x === 'mail') { ov.remove(); emailInvoice(doc); }
      if (b.dataset.x === 'close') ov.remove();
    };
    document.body.appendChild(ov);
  }

  // ======================= Angebote =======================
  function offerState(o) {
    if (o.status === 'draft') return ['draft', 'angefangen'];
    if (o.invoiceId || o.acceptedAt) { const inv = S.invoices.find(x => x.id === o.invoiceId); return ['paid', inv && inv.status === 'final' ? 'angenommen → Rechnung ' + inv.number : 'angenommen']; }
    if (o.rejectedAt) return ['cancel', 'abgelehnt'];
    if (o.validUntil < today()) return ['late', 'abgelaufen'];
    return ['open', 'offen bis ' + C.dateDE(o.validUntil)];
  }
  function vOffers(main) {
    main.innerHTML = '<div class="head"><h1>Angebote</h1><button class="btn big primary" id="n">＋ Neues Angebot</button></div><input class="search" id="q" placeholder="🔍  Suchen: Kunde, Nummer, Baustelle …"><div id="olist"></div>';
    $('#n').onclick = newOffer;
    function draw() {
      const q = $('#q').value.trim().toLowerCase();
      const list = S.offers.filter(o => !q || [o.number, o.customer && o.customer.name, (S.customers.find(c => c.id === o.customerId) || {}).name, o.subject].join(' ').toLowerCase().includes(q))
        .sort((a, b) => (b.status === 'draft') - (a.status === 'draft') || String(b.date).localeCompare(String(a.date)) || String(b.number).localeCompare(String(a.number), 'de', { numeric: true }));
      $('#olist').innerHTML = list.map(o => {
        const r = C.calc(normalized(o));
        const [cls, label] = offerState(o);
        const cname = (o.customer && o.customer.name) || (S.customers.find(c => c.id === o.customerId) || {}).name || 'ohne Kunde';
        const decided = o.invoiceId || o.acceptedAt || o.rejectedAt;
        const btns = o.status === 'draft'
          ? '<button class="btn primary" data-a="cont">Weiterschreiben</button><button class="btn" data-a="del">Löschen</button>'
          : '<button class="btn" data-a="view">Ansehen</button><button class="btn" data-a="mail">✉ E-Mail</button>' + (decided ? '' : '<button class="btn ok" data-a="toinv">→ Rechnung daraus machen</button>') +
            '<details class="more"><summary title="Weitere Möglichkeiten: kopieren, stornieren, Mahnungen …">Mehr ▾</summary><div><button class="linkbtn" data-a="copy">Als neues Angebot kopieren</button><button class="linkbtn" data-a="save">PDF nochmal speichern</button>' +
            (decided ? (o.rejectedAt ? '<button class="linkbtn" data-a="unrej">doch nicht abgelehnt</button>' : '') : '<button class="linkbtn" data-a="rej">Kunde hat abgelehnt</button>') + '</div></details>';
        return '<div class="irow" data-id="' + o.id + '"><div class="inr">' + (o.status === 'draft' ? '–' : esc(o.number)) + '</div><div class="ibody"><b>' + esc(cname) + '</b><div class="muted">' + C.dateDE(o.date) + (o.subject ? ' · ' + esc(o.subject) : '') + '</div></div><div class="amt">' + C.euro(r.gross) + '<div><span class="tag ' + cls + '">' + esc(label) + '</span></div></div><div class="ibtn">' + btns + '</div></div>';
      }).join('') || (q ? '<div class="emptyl">Kein Angebot passt zu „' + esc(q) + '“.</div>' : '<div class="emptyl"><div class="eico">📝</div><b>Noch keine Angebote</b><br>Schreiben Sie einen Kostenvoranschlag. Sagt der Kunde zu, wird daraus mit einem Klick die Rechnung.<br><button class="btn big primary" data-e="newoff">＋ Erstes Angebot schreiben</button></div>');
      const e2 = $('#olist [data-e=newoff]'); if (e2) e2.onclick = newOffer;
      $$('#olist [data-a]').forEach(b => b.onclick = async () => {
        const o = S.offers.find(x => x.id === b.closest('.irow').dataset.id); const a = b.dataset.a;
        if (a === 'cont') go('wizard', o.id);
        if (a === 'del' && await ask('<p class="lead">Angefangenes Angebot löschen?</p>', 'Löschen')) { removeDoc(o); save(); draw(); }
        if (a === 'view') viewInvoice(o);
        if (a === 'mail') emailInvoice(o);
        if (a === 'save') { const { bytes } = await makePdf(o); const w = await savePdf(o, bytes); toast('Gespeichert: ' + esc(w)); }
        if (a === 'toinv') offerToInvoice(o);
        if (a === 'rej') { o.rejectedAt = today(); save(); draw(); undoToast('Als abgelehnt markiert.', () => { o.rejectedAt = null; save(); draw(); }); }
        if (a === 'unrej') { o.rejectedAt = null; save(); draw(); }
        if (a === 'copy') {
          const n = clone(o);
          Object.assign(n, { id: uid(), status: 'draft', step: 3, number: '', issuedAt: null, savedTo: null, acceptedAt: null, rejectedAt: null, invoiceId: null,
            date: today(), validUntil: C.addDays(today(), S.company.offerDays || 30), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
          S.offers.push(n); save(); go('wizard', n.id); toast('Kopie angelegt – bitte Leistungen und Preise prüfen.');
        }
      });
    }
    $('#q').oninput = draw; draw();
  }
  function offerToInvoice(o) {
    const cust = S.customers.find(x => x.id === o.customerId) || S.customers.find(x => x.name === (o.customer || {}).name);
    const inv = {
      id: uid(), status: 'draft', step: cust ? 2 : 1, number: '', type: '380', date: today(), customerId: cust ? cust.id : '', customer: {},
      orderRef: '', buyerRef: o.buyerRef || '', periodStart: today(), periodEnd: '', subject: o.subject || '',
      introText: 'Gemäß unserem Angebot Nr. ' + o.number + ' vom ' + C.dateDE(o.date) + ' berechnen wir Ihnen:',
      paymentDays: S.company.paymentDays, closingText: S.company.closingText, lines: clone(o.lines || []).map(l => { delete l.showDesc; return l; }),
      prepayments: [], hasPrepay: false, offerRef: o.number, offerId: o.id, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    S.invoices.push(inv);
    o.acceptedAt = today(); o.invoiceId = inv.id;
    save(); go('wizard', inv.id);
    toast('Rechnung aus Angebot ' + esc(o.number) + ' angelegt. Bitte noch eintragen, wann gearbeitet wurde, und die Mengen prüfen.');
  }

  // ======================= Übersicht & Export =======================
  function vReports(main) {
    const years = Array.from(new Set(S.invoices.filter(O.isBooked).map(i => String(i.date).slice(0, 4)).concat([today().slice(0, 4)]))).sort().reverse();
    const year = param && years.includes(String(param)) ? String(param) : years[0];
    const sm = O.summary(S.invoices, year, S.company, today());
    const offersY = S.offers.filter(o => o.status === 'final' && String(o.date).slice(0, 4) === year);
    const accepted = offersY.filter(o => o.invoiceId || o.acceptedAt).length;
    const max = Math.max(1, ...sm.months.map(Math.abs));
    const prev = new Date(); prev.setDate(1); prev.setMonth(prev.getMonth() - 1);
    const expYears = Array.from(new Set(years.concat([String(prev.getFullYear())]))).sort().reverse();
    main.innerHTML = '<div class="head"><h1>Übersicht</h1><label class="inline">Jahr <select id="yr">' + years.map(y => '<option' + (y === year ? ' selected' : '') + '>' + y + '</option>').join('') + '</select></label></div>' +
      (S.invoices.some(O.isBooked) ? '' : '<div class="emptyl"><div class="eico">📊</div><b>Hier sehen Sie bald Ihre Zahlen</b><br>Sobald die erste Rechnung fertig ist, erscheinen hier Umsatz pro Monat, offene Beträge und Ihre besten Kunden.<br><button class="btn big primary" data-e="newinv">＋ Erste Rechnung schreiben</button></div>') +
      '<div class="kpis">' +
      '<div class="kpi card"><span>Umsatz ' + year + ' (netto)</span><b>' + C.euro(sm.net) + '</b><small>' + sm.count + ' Belege · ' + C.euro(sm.tax) + ' MwSt.</small></div>' +
      '<div class="kpi card"><span>Noch nicht bezahlt</span><b>' + C.euro(sm.open) + '</b><small>' + sm.openN + ' Rechnungen</small></div>' +
      '<div class="kpi card' + (sm.lateN ? ' bad' : '') + '"><span>Davon überfällig</span><b>' + C.euro(sm.late) + '</b><small>' + (sm.lateN ? sm.lateN + ' Rechnungen – auf der Startseite mahnen' : 'nichts überfällig 👍') + '</small></div>' +
      '<div class="kpi card"><span>Angebote ' + year + '</span><b>' + offersY.length + '</b><small>' + (offersY.length ? accepted + ' angenommen (' + Math.round(accepted * 100 / offersY.length) + ' %)' : 'noch keine') + '</small></div></div>' +
      '<section class="card"><h2>Umsatz pro Monat (netto)</h2><div class="bars">' + sm.months.map((v, i) =>
        '<div class="bar" title="' + MONTHS[i] + ': ' + C.euro(v) + '"><div class="bv">' + (v ? C.euro(v).replace(/,\d\d €$/, ' €') : '') + '</div><div class="bt"><div class="bf' + (v < 0 ? ' neg' : '') + '" style="height:' + Math.round(Math.abs(v) * 100 / max) + '%"></div></div><div class="bl">' + MONTHS[i].slice(0, 3) + '</div></div>').join('') + '</div></section>' +
      '<section class="card"><h2>Beste Kunden ' + year + '</h2>' + (sm.top.length ? '<table class="tbl">' + sm.top.map((t, i) => '<tr><td>' + (i + 1) + '.</td><td>' + esc(t.name) + '</td><td class="num">' + C.euro(t.sum) + '</td></tr>').join('') + '</table>' : '<p class="muted">Noch keine Rechnungen in diesem Jahr.</p>') + '</section>' +
      '<section class="card" id="export"><h2>📦 Export für den Steuerberater</h2><p>Alle Rechnungen eines Zeitraums in einer ZIP-Datei: die E-Rechnungen (PDF mit ZUGFeRD-Daten, z. B. für DATEV Unternehmen online) und eine Rechnungsliste für Excel.</p>' +
      '<div class="grid3"><label>Zeitraum<select id="ek"><option value="month">Monat</option><option value="quarter">Quartal</option><option value="year">ganzes Jahr</option></select></label><label id="enl"><span id="enlt">Monat</span><select id="en"></select></label><label>Jahr<select id="ey">' + expYears.map(y => '<option' + (+y === prev.getFullYear() ? ' selected' : '') + '>' + y + '</option>').join('') + '</select></label></div>' +
      '<label>E-Mail des Steuerberaters <span class="muted">(freiwillig)</span><input id="acc" value="' + esc(S.company.accountantEmail || '') + '" placeholder="z. B. kanzlei@example.com"></label>' +
      '<div class="row"><button class="btn big primary" id="ex">📦 Export erstellen</button><button class="btn" id="exCsv">Nur Rechnungsliste (CSV)</button></div><div id="exRes"></div></section>';
    $('#yr').onchange = e => go('reports', e.target.value);
    const e3 = $('[data-e=newinv]', main); if (e3) e3.onclick = newInvoice;
    function fillN() {
      const k = $('#ek').value;
      $('#enl').style.visibility = k === 'year' ? 'hidden' : '';
      $('#enlt').textContent = k === 'quarter' ? 'Quartal' : 'Monat';
      $('#en').innerHTML = k === 'quarter' ? [1, 2, 3, 4].map(q => '<option value="' + q + '"' + (q === Math.floor(prev.getMonth() / 3) + 1 ? ' selected' : '') + '>' + q + '. Quartal</option>').join('')
        : MONTHS.map((m, i) => '<option value="' + (i + 1) + '"' + (i === prev.getMonth() ? ' selected' : '') + '>' + m + '</option>').join('');
    }
    $('#ek').onchange = fillN; fillN();
    $('#acc').oninput = e => { S.company.accountantEmail = e.target.value.trim(); save(); };
    $('#ex').onclick = () => makeExport(false);
    $('#exCsv').onclick = () => makeExport(true);
    async function makeExport(csvOnly) {
      const k = $('#ek').value, y = +$('#ey').value, n = +$('#en').value;
      const p = O.period(k, y, n);
      const label = k === 'month' ? MONTHS[n - 1] + ' ' + y : k === 'quarter' ? n + '. Quartal ' + y : 'Jahr ' + y;
      const list = O.inPeriod(S.invoices, p.from, p.to);
      if (!list.length) { $('#exRes').innerHTML = '<div class="errs">Im Zeitraum ' + esc(label) + ' gibt es keine fertigen Rechnungen.</div>'; return; }
      const btn = csvOnly ? $('#exCsv') : $('#ex'); btn.disabled = true; const old = btn.textContent; btn.textContent = '⏳ Wird erstellt …';
      try {
        const csv = O.csv(list, S.company, i => 'Rechnungen/' + fileName(i, 'pdf'));
        let data, fname;
        if (csvOnly) { data = new TextEncoder().encode(csv); fname = 'Rechnungsliste_' + p.label + '.csv'; }
        else {
          const files = [{ name: 'Rechnungsliste_' + p.label + '.csv', data: csv }];
          for (const i of list) files.push({ name: 'Rechnungen/' + fileName(i, 'pdf'), data: (await makePdf(i)).bytes });
          data = O.zip(files); fname = 'Steuerberater_' + p.label + '.zip';
        }
        let where = '', inFolder = false;
        if (dir && dirOk) { try { await writeFile(['Export'], fname, data); where = savedLabel(['Export'], fname); inFolder = true; } catch (e) { console.error(e); lostFolder(e); } }
        if (!inFolder) { download(data, fname, csvOnly ? 'text/csv' : 'application/zip'); where = 'Downloads › ' + fname; }
        const net = list.reduce((s2, i) => s2 + O.effective(i).net, 0);
        $('#exRes').innerHTML = '<div class="okbox"><b>✔ Fertig:</b> ' + list.length + ' Belege (' + esc(label) + '), Umsatz netto ' + C.euro(net) + '.<br>Gespeichert unter: <b class="path">' + esc(where) + '</b>' +
          '<div class="row">' + (NATIVE && inFolder ? '<button class="btn" id="exShow">📂 Im Ordner zeigen</button><button class="btn primary" id="exMail">✉ An den Steuerberater senden</button>' : '') + '</div></div>';
        if ($('#exShow')) $('#exShow').onclick = () => window.native.show(rel(['Export'], fname));
        if ($('#exMail')) $('#exMail').onclick = () => {
          const co = S.company;
          const body = 'Sehr geehrte Damen und Herren,\r\n\r\nanbei erhalten Sie unsere Rechnungen für ' + label + ' (' + list.length + ' Belege) mit Rechnungsliste.\r\n\r\nMit freundlichen Grüßen\r\n' + (co.owner || co.name) + '\r\n' + co.name;
          const t = toast('✉ Die E-Mail mit dem Export im Anhang wird geöffnet …');
          window.native.mail({ to: co.accountantEmail || '', subject: 'Rechnungen ' + label + ' – ' + co.name, body, rel: rel(['Export'], fname) }).then(code => {
            if (code !== 0 && code !== 1) { t.remove(); toast('Das E-Mail-Programm hat sich nicht geöffnet. Die Datei liegt im Ordner „Export“ und kann von dort angehängt werden.', true); window.native.show(rel(['Export'], fname)); }
          });
        };
      } catch (e) { console.error(e); toast('Fehler beim Export: ' + esc(e.message), true); }
      finally { btn.disabled = false; btn.textContent = old; }
    }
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
      '<details class="card"' + (param === 'docs' ? ' open' : '') + '><summary>📨 Angebote, Mahnungen, Steuerberater</summary>' +
      '<h3>Angebote</h3><div class="grid3">' + f('nextOfferNumber', 'Nächste Angebotsnummer', 'A-1001') + f('offerDays', 'Angebot gültig (Tage)') + '<div></div></div>' +
      '<label>Text vor den Leistungen<textarea data-k="offerIntroText" rows="2">' + esc(co.offerIntroText) + '</textarea></label>' +
      '<label>Schlusstext im Angebot<textarea data-k="offerClosingText" rows="3">' + esc(co.offerClosingText) + '</textarea></label>' +
      '<h3>Mahnungen</h3><p class="muted small">Die Stufen kommen nacheinander: erst eine freundliche Zahlungserinnerung, dann die 1. und die 2. Mahnung. Mahngebühren nur eintragen, wenn sie mit dem Kunden vereinbart oder angemessen sind (bei Privatkunden nur tatsächliche Kosten).</p>' +
      '<div class="grid3">' + f('reminderDays', 'Neue Zahlungsfrist (Tage)') + '<div></div><div></div></div>' +
      C.REMINDER_TITLES.map((t, i) => '<div class="remset"><b>' + esc(t) + '</b><label>Gebühr in €<div class="eur"><input data-rf="' + i + '" inputmode="decimal" value="' + esc(fmtMoneyIn((co.reminderFees || [])[i] || 0)) + '"><span>€</span></div></label>' +
        '<label>Text (nach „Sehr geehrte Damen und Herren,“)<textarea data-rt="' + i + '" rows="3">' + esc((co.reminderTexts || [])[i] || '') + '</textarea></label></div>').join('') +
      '<label>Gruß unter Mahnungen<textarea data-k="reminderClosingText" rows="2">' + esc(co.reminderClosingText) + '</textarea></label>' +
      '<h3>Steuerberater</h3>' + f('accountantEmail', 'E-Mail des Steuerberaters (für den Export unter „Übersicht“)', 'kanzlei@example.com') + '</details>' +
      '<details class="card"><summary>🎨 Briefbogen</summary>' + f('header1', 'Leistungen Zeile 1 (getrennt mit |)') + f('header2', 'Leistungen Zeile 2 (getrennt mit |)') + f('barText', 'Text im Balken rechts') +
      '<div class="grid3"><label>Hauptfarbe<input type="color" data-k="colorPrimary" value="' + esc(co.colorPrimary || '#2F4A6D') + '"></label><label>Akzentfarbe<input type="color" data-k="colorAccent" value="' + esc(co.colorAccent || '#E0B12B') + '"></label><label class="check" style="margin-top:28px"><input type="checkbox" id="showBar"' + (co.showBar === true || (co.showBar == null && co.barText) ? ' checked' : '') + '> Farbbalken rechts</label></div>' +
      '<div class="row"><label class="btn filebtn">Logo ersetzen …<input type="file" id="logo" accept="image/png,image/jpeg"></label><button class="btn" id="logoReset">Logo entfernen</button><button class="btn" id="test">Probeseite ansehen</button></div></details>' +
      '<p class="muted small">Rechnungstool Version ' + esc(window.RBVersion || '–') + (NATIVE ? ' · Windows-Programm' : ' · Browser-Version') + '</p>';
    $$('[data-k]', main).forEach(el => el.oninput = () => { const k = el.dataset.k; co[k] = ['paymentDays', 'offerDays', 'reminderDays'].includes(k) ? (parseInt(el.value, 10) || 0) : el.value; save(); });
    $$('[data-rf]', main).forEach(el => el.oninput = () => { co.reminderFees = (co.reminderFees || [0, 0, 0]).slice(); co.reminderFees[+el.dataset.rf] = parseNum(el.value); save(); });
    $$('[data-rt]', main).forEach(el => el.oninput = () => { co.reminderTexts = (co.reminderTexts || ['', '', '']).slice(); co.reminderTexts[+el.dataset.rt] = el.value; save(); });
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
