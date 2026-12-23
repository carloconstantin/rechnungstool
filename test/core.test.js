// Tests für Rechnungskern und Dateizugriff (node --test)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { inv, co, assets, core } = require('./gen-sample.js');
const F = require('../electron/files.js');

test('Beträge der Musterrechnung stimmen', () => {
  const r = core.calc(inv);
  assert.strictEqual(r.sumNet, 833250);   // 2320 + 45 + 47,50 + 90 + 2850 + 2600 + 380
  assert.strictEqual(r.taxTotal, 158318); // 19 % von 8332,50 = 1583,175 -> kaufmännisch 1583,18
  assert.strictEqual(r.gross, 991568);
  assert.strictEqual(r.prepaid, 300000);
  assert.strictEqual(r.due, 691568);
});

test('Firmendaten-Datei: Import und Export', () => {
  const FD = require('../src/renderer/defaults.js');
  const firma = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'muster-firmendaten.json'), 'utf8'));
  const st = JSON.parse(JSON.stringify(FD.DEFAULTS));
  const r = FD.importFirmendaten(st, firma);
  assert.strictEqual(r.company, 'Muster Malerbetrieb GmbH');
  assert.strictEqual(st.customers.length, 1);
  assert.strictEqual(st.catalog.length, firma.catalog.length);
  FD.importFirmendaten(st, firma); // zweimal: keine doppelten Kunden
  assert.strictEqual(st.customers.length, 1);
  st.invoices.push({ status: 'final', number: '1500' }); st.company.nextNumber = '1501';
  FD.importFirmendaten(st, firma); // Nummer wird nicht zurückgesetzt
  assert.strictEqual(st.company.nextNumber, '1501');
  assert.throws(() => FD.importFirmendaten(st, { foo: 1 }), /keine Firmendaten-Datei/);
  const ex = FD.exportFirmendaten(st);
  assert.strictEqual(ex.format, 'rechnungstool-firmendaten');
  assert.strictEqual(ex.company.name, 'Muster Malerbetrieb GmbH');
});

test('Startdaten enthalten keine Firmendaten', () => {
  const FD = require('../src/renderer/defaults.js');
  assert.strictEqual(FD.DEFAULTS.company.name, '');
  assert.strictEqual(FD.DEFAULTS.customers.length, 0);
  assert.ok(FD.DEFAULTS.company.banks.every(b => !b.iban));
});

test('Rundung: Steuer kaufmännisch auf Cent', () => {
  const r = core.calc({ lines: [{ qty: 3, price: 0.35, vat: 19 }, { qty: 1, price: 10.01, vat: 7 }] });
  assert.deepStrictEqual(r.vatList.map(v => [v.rate, v.basis, v.tax]), [[19, 105, 20], [7, 1001, 70]]);
});

test('XML enthält Pflichtangaben (EN 16931)', () => {
  const x = core.buildXML(inv, co);
  for (const s of ['urn:cen.eu:en16931:2017', '<ram:ID>1000</ram:ID>', 'schemeID="FC">12345/67890', '<ram:IBANID>DE02120300000000202051</ram:IBANID>',
    '<ram:TotalPrepaidAmount>3000.00</ram:TotalPrepaidAmount>', '<ram:DuePayableAmount>6915.68</ram:DuePayableAmount>', '<ram:StartDateTime>', 'A-2026-0123']) {
    assert.ok(x.includes(s), 'fehlt: ' + s);
  }
});

test('Prüfung meldet fehlende Angaben', () => {
  const e = core.check({ customer: {}, lines: [] }, { banks: [] });
  assert.ok(e.some(m => m.includes('Kunde')));
  assert.ok(e.some(m => m.includes('Leistungsdatum')));
  assert.ok(e.some(m => m.includes('IBAN')));
  assert.deepStrictEqual(core.check(inv, co), []);
});

test('IBAN-Prüfung', () => {
  assert.ok(core.ibanValid('DE02 1203 0000 0000 2020 51'));
  assert.ok(!core.ibanValid('DE02 1203 0000 0000 2020 52'));
});

test('PDF wird erzeugt und enthält factur-x.xml', async () => {
  const { bytes } = await core.buildPDF(inv, co, assets, { issued: new Date('2026-11-26T10:00:00+01:00') });
  const s = Buffer.from(bytes).toString('latin1');
  assert.ok(s.startsWith('%PDF-1.7'));
  assert.ok(s.includes('factur-x.xml'));
  assert.ok(s.includes('/AFRelationship /Alternative'));
  assert.ok(s.includes('GTS_PDFA1'));
});

test('Dateizugriff bleibt im Rechnungsordner', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-'));
  assert.throws(() => F.inside(base, '../x.txt'), /Ungültiger Pfad/);
  assert.throws(() => F.inside(base, '2026/../../x'), /Ungültiger Pfad/);
  assert.throws(() => F.inside('', 'a.txt'), /Kein Rechnungsordner/);
  F.writeAtomic(base, '2026/Rechnung_1.pdf', new Uint8Array([1, 2, 3]));
  assert.deepStrictEqual([...fs.readFileSync(path.join(base, '2026', 'Rechnung_1.pdf'))], [1, 2, 3]);
  F.writeAtomic(base, 'Daten/Rechnungsprogramm-Daten.json', '{"a":1}');
  assert.strictEqual(F.readText(base, 'Daten/Rechnungsprogramm-Daten.json'), '{"a":1}');
  assert.ok(F.hasData(base));
  assert.ok(F.exists(base, '2026/Rechnung_1.pdf'));
  assert.ok(!F.exists(base, '2026/fehlt.pdf'));
  fs.rmSync(base, { recursive: true });
  assert.throws(() => F.writeAtomic(base, 'x.txt', 'x'), /nicht gefunden/);
});

test('E-Mail-Link für den Helfer', () => {
  const l = F.mailLink({ to: 'a@b.de', subject: 'Rechnung 1 – Ä', body: 'Text', file: 'C:\\R\\2026\\Rechnung_1.pdf' });
  assert.ok(l.startsWith('rbrechnung:'));
  const j = JSON.parse(Buffer.from(l.slice(11).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  assert.strictEqual(j.subject, 'Rechnung 1 – Ä');
  assert.strictEqual(j.file, 'C:\\R\\2026\\Rechnung_1.pdf');
});

// ---------- Angebote, Storno, Mahnungen, Auswertung, Export
const O = require('../src/renderer/office.js');
const { docs } = require('./gen-docs.js');

test('Nummern hochzählen', () => {
  assert.strictEqual(core.nextNo('1009'), '1010');
  assert.strictEqual(core.nextNo('A-1001'), 'A-1002');
  assert.strictEqual(core.nextNo('R26-099'), 'R26-100');
  assert.strictEqual(core.nextNo('2026/0099'), '2026/0100');
  assert.strictEqual(core.nextNo('X'), 'X-1');
});

test('Stornorechnung: Typ 381 mit Bezug, ohne Zahlungsaufforderung', () => {
  const x = core.buildXML(docs.Stornorechnung, co);
  assert.ok(x.includes('<ram:TypeCode>381</ram:TypeCode>'));
  assert.ok(x.includes('<ram:InvoiceReferencedDocument><ram:IssuerAssignedID>1000</ram:IssuerAssignedID>'));
  assert.ok(x.includes('<qdt:DateTimeString format="102">20261126</qdt:DateTimeString>'));
  assert.ok(!x.includes('SpecifiedTradeSettlementPaymentMeans'));
  assert.ok(!x.includes('DueDateDateTime'));
  assert.deepStrictEqual(core.check(docs.Stornorechnung, co), []);
  assert.ok(core.check(Object.assign({}, docs.Stornorechnung, { refNumber: '' }), co).some(m => m.includes('Bezug')));
});

test('Angebot und Mahnung: PDF/A ohne E-Rechnungs-Anhang', async () => {
  for (const d of [docs.Angebot, docs.Mahnung]) {
    const { bytes, xml } = await core.buildPDF(d, co, assets, { issued: new Date('2026-12-20T10:00:00+01:00') });
    const s = Buffer.from(bytes).toString('latin1');
    assert.strictEqual(xml, null);
    assert.ok(s.includes('GTS_PDFA1') && s.includes('<pdfaid:part>3</pdfaid:part>'));
    assert.ok(!s.includes('factur-x.xml') && !s.includes('/EmbeddedFiles'));
  }
  assert.strictEqual(core.docTitle(docs.Mahnung), '1. Mahnung');
  assert.strictEqual(core.docTitle({ docKind: 'reminder', level: 1 }), 'Zahlungserinnerung');
});

test('Rechnungen bleiben beim erneuten Erzeugen byte-gleich', async () => {
  const opt = { issued: new Date('2026-11-26T10:00:00+01:00') };
  const a = await core.buildPDF(inv, co, assets, opt), b = await core.buildPDF(inv, co, assets, opt);
  assert.ok(Buffer.from(a.bytes).equals(Buffer.from(b.bytes)));
});

test('Umsatz: Abschläge nicht doppelt, Storno abgezogen', () => {
  const fin = x => Object.assign({ status: 'final', customer: { name: 'K' } }, x);
  const line = n => [{ qty: 1, price: n, vat: 19 }];
  const list = [
    fin({ id: 'a', type: '326', number: '1', date: '2026-03-10', lines: line(1000) }),                                          // Abschlag 1.000 netto
    fin({ id: 's', type: '380', number: '2', date: '2026-04-10', lines: line(3000), prepayments: [{ amount: 1190 }], paidAt: '2026-04-20' }), // Schluss 3.000, abzgl. 1.190 brutto
    fin({ id: 'x', type: '380', number: '3', date: '2026-04-15', lines: line(500), cancelled: true }),
    fin({ id: 'y', type: '381', number: '4', date: '2026-04-16', lines: line(500), refNumber: '3', refDate: '2026-04-15' }),
    fin({ id: 'o', type: '380', number: '5', date: '2026-05-01', lines: line(200), paymentDays: 14 }),
    { status: 'draft', type: '380', date: '2026-05-02', lines: line(999) },
  ];
  const sm = O.summary(list, '2026', { paymentDays: 14 }, '2026-12-01');
  assert.strictEqual(sm.net, 100000 + 200000 + 50000 - 50000 + 20000); // 3.200 € netto
  assert.strictEqual(sm.months[3], 200000);                           // April: 2.000 + 500 − 500
  assert.strictEqual(sm.openN, 2);                                     // Abschlag + Nr. 5 (Storno/stornierte/bezahlte nicht)
  assert.strictEqual(sm.lateN, 2);
  const c = O.csv(O.inPeriod(list, '2026-04-01', '2026-04-30'), {}, i => i.number + '.pdf');
  const rows = c.replace('\uFEFF', '').trim().split('\r\n');
  assert.strictEqual(rows.length, 4);
  assert.ok(rows[0].startsWith('Belegart;Nummer;Datum'));
  assert.ok(rows[3].startsWith('Stornorechnung;4;16.04.2026') && rows[3].includes(';-500,00;-95,00;-595,00;'));
  assert.deepStrictEqual(O.period('quarter', 2026, 1), { from: '2026-01-01', to: '2026-03-31', label: '2026-Q1' });
  assert.strictEqual(O.period('month', 2024, 2).to, '2024-02-29');
});

test('ZIP-Datei ist gültig aufgebaut', () => {
  assert.strictEqual(O.crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
  const z = O.zip([{ name: 'Rechnungsliste.csv', data: 'a;b' }, { name: 'Rechnungen/Rechnung_1_Müller.pdf', data: new Uint8Array([1, 2, 3]) }], new Date(2026, 11, 22, 10, 0, 0));
  const v = new DataView(z.buffer);
  assert.strictEqual(v.getUint32(0, true), 0x04034b50);
  const end = z.length - 22;
  assert.strictEqual(v.getUint32(end, true), 0x06054b50);
  assert.strictEqual(v.getUint16(end + 10, true), 2);
  const cd = v.getUint32(end + 16, true);
  assert.strictEqual(v.getUint32(cd, true), 0x02014b50);
  assert.ok(Buffer.from(z).toString('utf8').includes('Rechnungen/Rechnung_1_Müller.pdf'));
});
