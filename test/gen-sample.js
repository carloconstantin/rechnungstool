// Erzeugt eine Musterrechnung der fiktiven Musterfirma mit dem Rechnungskern.
// Aufruf: node test/gen-sample.js [ziel.pdf] [--draft]
const fs = require('fs');
const path = require('path');
const R = p => path.join(__dirname, '..', p);
globalThis.PDFLib = require('pdf-lib');
globalThis.fontkit = require('@pdf-lib/fontkit');
const core = require(R('src/renderer/core.js'));
const { DEFAULTS, footerCols } = require(R('src/renderer/defaults.js'));

const assets = {
  fonts: {
    reg: fs.readFileSync(R('assets/fonts/LiberationSans-Regular.sub.ttf')),
    bold: fs.readFileSync(R('assets/fonts/LiberationSans-Bold.sub.ttf')),
    gReg: fs.readFileSync(R('assets/fonts/Gillius-Regular.sub.ttf')),
    gBold: fs.readFileSync(R('assets/fonts/Gillius-Bold.sub.ttf')),
  },
  logo: null, logoType: 'png',
  icc: fs.readFileSync(R('assets/sRGB.icc')),
};
// Fiktive Musterfirma aus test/fixtures (keine echten Daten im Repo)
const firma = JSON.parse(fs.readFileSync(R('test/fixtures/muster-firmendaten.json'), 'utf8'));
const co = Object.assign({}, DEFAULTS.company, firma.company);
co.footerCols = footerCols(co);

const inv = {
  number: '1000', type: '380', date: '2026-11-26',
  customer: { ...firma.customers[0] },
  orderRef: 'A-2026-0123', buyerRef: 'HV-77',
  periodStart: '2026-10-21', periodEnd: '2026-11-13',
  subject: 'BV: Malerarbeiten in der Wohnung EG links, Beispielweg 12, Beispielstadt',
  introText: 'Für die im Oktober und November 2026 ausgeführten Arbeiten berechnen wir Ihnen:',
  paymentDays: 14,
  lines: [
    { kind: 'title', pos: '1', name: 'Vorarbeiten', desc: 'Tapeten an Decken und Wänden entfernen und entsorgen, Löcher und Unebenheiten verspachteln, Sockelleisten entfernen, Flächen schleifen.' },
    { pos: '1.1', name: 'Arbeitszeit', desc: '21.10.26: Geselle A 8,00 / Geselle B 8,00 Std.\n28.10.26: Geselle A 8,00 / Geselle B 6,00 Std.\n11.11.26: Geselle A 6,00 / Geselle B 4,00 Std.\nSumme: 40,00 Std.', qty: 40, unit: 'HUR', price: 58.00, vat: 19 },
    { pos: '1.2', name: 'Abdeckmaterial', qty: 1, unit: 'LS', price: 45.00, vat: 19 },
    { pos: '1.3', name: 'Spachtelmasse', qty: 25, unit: 'KGM', price: 1.90, vat: 19 },
    { pos: '1.4', name: 'Trockengerät', qty: 5, unit: 'DAY', price: 18.00, vat: 19 },
    { kind: 'subtotal', name: 'Summe Pos. 1' },
    { pos: '2', name: 'Decken und Wände tapezieren', desc: 'Decken und Wände in allen Räumen mit Raufasertapete Körnung grob tapezieren.', qty: 1, unit: 'LS', price: 2850.00, vat: 19 },
    { pos: '3', name: 'Decken und Wände streichen', desc: 'Decken und Wände mit Dispersionsfarbe 2-mal deckend streichen, Anschlüsse mit Acryl ausfugen.', qty: 1, unit: 'LS', price: 2600.00, vat: 19 },
    { pos: '4', name: 'Heizkörper lackieren', desc: 'Abwaschen, anschleifen, rohe Stellen grundieren, deckend weiß lackieren.', qty: 4, unit: 'H87', price: 95.00, vat: 19 },
  ],
  prepayments: [{ label: 'Abschlagsrechnung Nr. 995', amount: 3000 }],
};
module.exports = { inv, co, assets, core };

if (require.main === module) {
  (async () => {
    const draft = process.argv.includes('--draft');
    const out = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : R('out/Musterrechnung.pdf');
    const { bytes, xml } = await core.buildPDF(inv, co, assets, { issued: new Date('2026-11-26T10:00:00+01:00'), draft });
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, bytes);
    fs.writeFileSync(out.replace(/\.pdf$/, '.xml'), xml);
    const r = core.calc(inv);
    console.log(out, '| netto', core.euro(r.sumNet), '| brutto', core.euro(r.gross), '| zu zahlen', core.euro(r.due));
  })().catch(e => { console.error(e); process.exit(1); });
}
