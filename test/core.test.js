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
