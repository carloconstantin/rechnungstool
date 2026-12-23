/* Auswertung und Export: Umsatz, offene Posten, Rechnungsliste (CSV) und ZIP für den Steuerberater.
   Läuft im Browser (window.RBOffice) und in Node (für Tests). Benötigt RBCore. */
(function (root) {
  'use strict';
  const C = root.RBCore || (typeof require !== 'undefined' ? require('./core.js') : null);

  // Festgeschriebene Rechnungsbelege (Rechnung, Abschlag, Storno)
  const isBooked = i => i && i.status === 'final' && !i.docKind && ['380', '326', '381'].includes(i.type || '380');

  /** Umsatzwirksamer Nettobetrag eines Belegs in Cent.
   *  Schlussrechnung: abzüglich des Nettoanteils der verrechneten Abschläge (die zählen schon als Abschlagsrechnung).
   *  Stornorechnung: negativ. */
  function effective(inv) {
    const r = C.calc(inv);
    let net = r.sumNet, tax = r.taxTotal;
    if (r.prepaid && r.gross) {
      net -= Math.round(r.prepaid * r.sumNet / r.gross);
      tax -= Math.round(r.prepaid * r.taxTotal / r.gross);
    }
    const sign = inv.type === '381' ? -1 : 1;
    return { net: sign * net, tax: sign * tax, gross: sign * (net + tax) };
  }

  // Offene Forderung (Rechnung/Abschlag, nicht bezahlt, nicht storniert)
  const isOpen = i => isBooked(i) && i.type !== '381' && !i.cancelled && !i.paidAt;

  function summary(invoices, year, co, today) {
    const months = Array.from({ length: 12 }, () => 0);
    let net = 0, tax = 0, count = 0;
    const byCustomer = {};
    for (const i of invoices.filter(isBooked)) {
      if (String(i.date || '').slice(0, 4) !== String(year)) continue;
      const e = effective(i);
      net += e.net; tax += e.tax; count++;
      months[parseInt(i.date.slice(5, 7), 10) - 1] += e.net;
      const name = (i.customer && i.customer.name) || '–';
      byCustomer[name] = (byCustomer[name] || 0) + e.net;
    }
    let open = 0, openN = 0, late = 0, lateN = 0;
    for (const i of invoices.filter(isOpen)) {
      const due = C.calc(i).due;
      open += due; openN++;
      if (C.dueDateOf(i, co) < today) { late += due; lateN++; }
    }
    const top = Object.entries(byCustomer).filter(e => e[1] !== 0).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, sum]) => ({ name, sum }));
    return { net, tax, gross: net + tax, count, months, top, open, openN, late, lateN };
  }

  // Belege eines Zeitraums (Datum von–bis, jeweils einschließlich), nach Nummer sortiert
  function inPeriod(invoices, from, to) {
    return invoices.filter(i => isBooked(i) && i.date >= from && i.date <= to)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.number).localeCompare(String(b.number), 'de', { numeric: true }));
  }

  // Rechnungsliste als CSV (Semikolon, deutsche Zahlen, UTF-8 mit BOM – öffnet sich direkt in Excel)
  function csv(invoices, co, fileName) {
    const n = c => (c / 100).toFixed(2).replace('.', ',');
    const q = v => { const s = String(v == null ? '' : v); return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const head = ['Belegart', 'Nummer', 'Datum', 'Leistungszeitraum', 'Kunden-Nr.', 'Kunde', 'USt-IdNr. Kunde', 'Netto', 'USt', 'Brutto',
      'Steuersätze', 'abzgl. Abschläge', 'Zahlbetrag', 'Fällig am', 'Bezahlt am', 'Bezug', 'Datei'];
    const rows = invoices.map(i => {
      const r = C.calc(i), s = i.type === '381' ? -1 : 1, c = i.customer || {};
      return [C.TYPES[i.type || '380'], i.number, C.dateDE(i.date), C.periodDE(i.periodStart, i.periodEnd), c.nr, c.name, c.vatId,
        n(s * r.sumNet), n(s * r.taxTotal), n(s * r.gross), r.vatList.map(v => v.rate + ' %').join(', '), n(s * r.prepaid), n(s * r.due),
        i.type === '381' ? '' : C.dateDE(C.dueDateOf(i, co)), C.dateDE(i.paidAt),
        i.type === '381' ? 'Storno zu ' + i.refNumber : i.cancelled ? 'storniert' : '', fileName ? fileName(i) : ''].map(q).join(';');
    });
    return '\uFEFF' + [head.join(';')].concat(rows).join('\r\n') + '\r\n';
  }

  // ---------- ZIP (ohne Kompression, Dateinamen in UTF-8) ----------
  let CRC = null;
  function crc32(b) {
    if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
    let c = 0xFFFFFFFF;
    for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  /** files: [{ name: 'Ordner/Datei.pdf', data: Uint8Array|string }], date: Date → Uint8Array */
  function zip(files, date) {
    const enc = new TextEncoder();
    const d = date || new Date();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosDate = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const local = [], central = [];
    let offset = 0;
    for (const f of files) {
      const name = enc.encode(f.name);
      const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
      const crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, dosTime, true); h.setUint16(12, dosDate, true); h.setUint32(14, crc, true);
      h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      local.push(new Uint8Array(h.buffer), name, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, dosTime, true); c.setUint16(14, dosDate, true); c.setUint32(16, crc, true);
      c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true);
      c.setUint32(42, offset, true);
      central.push(new Uint8Array(c.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((s, a) => s + a.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
    const parts = local.concat(central, [new Uint8Array(e.buffer)]);
    const out = new Uint8Array(parts.reduce((s, a) => s + a.length, 0));
    let p = 0; for (const a of parts) { out.set(a, p); p += a.length; }
    return out;
  }

  // Zeiträume für den Export
  function period(kind, year, n) {
    const pad = x => String(x).padStart(2, '0');
    const last = m => new Date(Date.UTC(year, m, 0)).getUTCDate();
    if (kind === 'month') return { from: year + '-' + pad(n) + '-01', to: year + '-' + pad(n) + '-' + last(n), label: year + '-' + pad(n) };
    if (kind === 'quarter') { const m = (n - 1) * 3 + 1; return { from: year + '-' + pad(m) + '-01', to: year + '-' + pad(m + 2) + '-' + last(m + 2), label: year + '-Q' + n }; }
    return { from: year + '-01-01', to: year + '-12-31', label: String(year) };
  }

  const API = { isBooked, isOpen, effective, summary, inPeriod, csv, zip, crc32, period };
  root.RBOffice = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
