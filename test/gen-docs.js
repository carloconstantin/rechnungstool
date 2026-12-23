// Erzeugt Musterdokumente der neuen Belegarten zur Prüfung (validate.py / veraPDF):
// Stornorechnung (E-Rechnung Typ 381), Angebot und Mahnung (nur PDF/A-3b, keine E-Rechnung).
// Aufruf: node test/gen-docs.js [ausgabeordner]
const fs = require('fs');
const path = require('path');
const { inv, co, assets, core } = require('./gen-sample.js');

const storno = Object.assign(JSON.parse(JSON.stringify(inv)), {
  number: '1001', type: '381', date: '2026-12-01', refNumber: inv.number, refDate: inv.date, refPaid: false, closingText: 'Mit freundlichen Grüßen',
  introText: 'Hiermit stornieren wir die Rechnung Nr. ' + inv.number + ' vom 26.11.2026 vollständig:',
});
const offer = Object.assign(JSON.parse(JSON.stringify(inv)), {
  docKind: 'offer', number: 'A-1001', date: '2026-10-01', validUntil: '2026-10-31', prepayments: [], periodStart: undefined, periodEnd: undefined,
  introText: 'Vielen Dank für Ihre Anfrage. Gerne bieten wir Ihnen folgende Leistungen an:', closingText: 'Wir würden uns freuen, den Auftrag für Sie ausführen zu dürfen.\n\nMit freundlichen Grüßen',
});
const reminder = {
  docKind: 'reminder', level: 2, number: '', date: '2026-12-20', payBy: '2026-12-27', customer: inv.customer,
  items: [{ title: 'Rechnung', number: inv.number, date: inv.date, dueDate: '2026-12-10', amount: core.calc(inv).due }], fee: 500,
  text: 'Sehr geehrte Damen und Herren,\n\nleider haben wir auf unsere Zahlungserinnerung bisher keinen Zahlungseingang feststellen können.', closingText: 'Mit freundlichen Grüßen',
  lines: [], prepayments: [],
};
const docs = { Stornorechnung: storno, Angebot: offer, Mahnung: reminder };
module.exports = { docs, co, assets, core };

if (require.main === module) {
  (async () => {
    const out = process.argv[2] || path.join(__dirname, '..', 'out');
    fs.mkdirSync(out, { recursive: true });
    for (const [name, d] of Object.entries(docs)) {
      const { bytes, xml } = await core.buildPDF(d, co, assets, { issued: new Date('2026-12-20T10:00:00+01:00') });
      fs.writeFileSync(path.join(out, name + '.pdf'), bytes);
      if (xml) fs.writeFileSync(path.join(out, name + '.xml'), xml);
      console.log(path.join(out, name + '.pdf'), bytes.length, 'Bytes', xml ? '(mit E-Rechnung)' : '(ohne E-Rechnung)');
    }
  })().catch(e => { console.error(e); process.exit(1); });
}
