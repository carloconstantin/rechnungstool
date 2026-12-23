/* Neutrale Startdaten. Betriebsspezifisches (Firma, Bank, Logo, Briefbogen, Katalog, Kunden)
   kommt aus einer Firmendaten-Datei (Format "rechnungstool-firmendaten", siehe docs/FIRMENDATEN.md). */
(function (root) {
  const DEFAULTS = {
    version: 1,
    company: {
      name: '',
      owner: '',
      street: '',
      zip: '',
      city: '',
      country: 'DE',
      phone: '',
      fax: '',
      mobile: '',
      email: '',
      taxNumber: '',
      vatId: '',
      banks: [{ name: '', iban: '', bic: '' }, { name: '', iban: '', bic: '' }],
      header1: '',            // Briefbogen: Leistungen Zeile 1, getrennt mit |
      header2: '',            // Briefbogen: Leistungen Zeile 2
      barText: '',            // Text im Farbbalken rechts
      showBar: null,          // Farbbalken rechts: true/false, null = automatisch (wenn Balkentext)
      workshop: '',           // zweite Adresse in der Fußzeile (z. B. Werkstatt)
      workshopLabel: 'Werkstatt:',
      paymentDays: 14,
      nextNumber: '1',
      closingText: 'Vielen Dank für Ihren Auftrag.\n\nMit freundlichen Grüßen',
      // Angebote
      nextOfferNumber: 'A-1001',
      offerDays: 30,
      offerIntroText: 'Vielen Dank für Ihre Anfrage. Gerne bieten wir Ihnen folgende Leistungen an:',
      offerClosingText: 'Wir würden uns freuen, den Auftrag für Sie ausführen zu dürfen.\n\nMit freundlichen Grüßen',
      // Mahnwesen: Frist in Tagen, Gebühr in Euro und Text je Stufe (Zahlungserinnerung, 1. Mahnung, 2. Mahnung)
      reminderDays: 7,
      reminderFees: [0, 0, 0],
      reminderTexts: [
        'sicher ist es Ihrer Aufmerksamkeit entgangen: Für die unten genannte Rechnung konnten wir noch keinen Zahlungseingang feststellen.',
        'leider haben wir auf unsere Zahlungserinnerung bisher keinen Zahlungseingang feststellen können. Wir bitten Sie, den offenen Betrag nun umgehend zu überweisen.',
        'trotz Zahlungserinnerung und Mahnung ist die unten genannte Rechnung weiterhin offen. Bitte überweisen Sie den Betrag bis zur genannten Frist. Andernfalls müssen wir weitere Schritte einleiten.',
      ],
      reminderClosingText: 'Mit freundlichen Grüßen',
      // Steuerberater (für den Export)
      accountantEmail: '',
      colorPrimary: '#2F4A6D',
      colorAccent: '#E0B12B',
      logo: null,             // Bild als data:-URL (PNG oder JPG)
    },
    customers: [],
    invoices: [],
    offers: [],
    catalog: [
      { id: 'c1', group: 'Arbeit', name: 'Arbeitszeit', unit: 'HUR', price: '', desc: '' },
      { id: 'c2', group: 'Material', name: 'Material', unit: 'LS', price: '', desc: '' },
      { id: 'c3', group: 'Sonstiges', name: 'Anfahrt', unit: 'LS', price: '', desc: '' },
    ],
    savedAt: null,
    lastBackup: null,
  };

  function footerCols(co) {
    const b = (co.banks || []).filter(k => k && (k.iban || k.name));
    const bankCol = k => k ? ['Bankverbindung:', k.name || '', 'IBAN:', k.iban || '', k.bic ? 'BIC: ' + k.bic : ''].filter(Boolean).join('\n') : '';
    const lines = arr => arr.filter(s => s !== undefined && s !== null).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    return [
      lines([co.owner ? 'Inhaber:' : '', co.owner, co.street, ((co.zip || '') + ' ' + (co.city || '')).trim()].filter(Boolean)
        .concat(co.workshop ? [co.workshopLabel || 'Werkstatt:'].concat(String(co.workshop).split('\n')) : [])),
      lines([co.phone ? 'Telefon: ' + co.phone : '', co.fax ? 'Telefax: ' + co.fax : '', co.mobile ? 'Mobil: ' + co.mobile : '',
        co.email ? 'E-Mail:' : '', co.email || '', '', co.taxNumber ? 'Steuer-Nr.: ' + co.taxNumber : '', co.vatId ? 'USt-IdNr.: ' + co.vatId : ''].filter((s, i) => s !== '' || i === 5)),
      bankCol(b[0]),
      bankCol(b[1]),
    ].filter(Boolean);
  }

  /* Firmendaten-Datei: alles Betriebsspezifische zum Weitergeben, Sichern und für die Verteilung per RMM */
  const FORMAT = 'rechnungstool-firmendaten';
  function exportFirmendaten(state) {
    const co = Object.assign({}, state.company);
    return { format: FORMAT, version: 1, created: new Date().toISOString().slice(0, 10), company: co, catalog: state.catalog || [], customers: state.customers || [] };
  }
  /** Übernimmt eine Firmendaten-Datei in den Datenbestand. Gibt eine kurze Zusammenfassung zurück. */
  function importFirmendaten(state, data) {
    if (!data || data.format !== FORMAT || !data.company) throw new Error('Das ist keine Firmendaten-Datei für das Rechnungstool.');
    const finals = (state.invoices || []).filter(i => i.status === 'final');
    const co = Object.assign({}, data.company);
    // Rechnungsnummer nie zurücksetzen, wenn schon Rechnungen geschrieben wurden
    if (finals.length && state.company && state.company.nextNumber) {
      const cur = parseInt(state.company.nextNumber, 10), neu = parseInt(co.nextNumber, 10);
      if (!(neu > cur)) co.nextNumber = state.company.nextNumber;
    }
    // Angebotsnummer ebenso schützen
    const finalOffers = (state.offers || []).filter(o => o.status === 'final');
    if (finalOffers.length && state.company && state.company.nextOfferNumber && co.nextOfferNumber) {
      const num = s => parseInt(String(s).replace(/^\D+/, ''), 10);
      if (!(num(co.nextOfferNumber) > num(state.company.nextOfferNumber))) co.nextOfferNumber = state.company.nextOfferNumber;
    }
    state.company = Object.assign({}, state.company || {}, co);
    let cat = 0, cust = 0;
    if (Array.isArray(data.catalog) && data.catalog.length) { state.catalog = data.catalog.map(k => Object.assign({}, k)); cat = state.catalog.length; }
    state.customers = state.customers || [];
    for (const c of data.customers || []) {
      const key = x => (String(x.name || '') + '|' + String(x.zip || '')).toLowerCase();
      if (!state.customers.some(x => x.id === c.id || key(x) === key(c))) { state.customers.push(Object.assign({}, c)); cust++; }
    }
    return { company: state.company.name, catalog: cat, customers: cust };
  }

  root.RBDefaults = DEFAULTS;
  root.RBFooterCols = footerCols;
  root.RBFirmendaten = { FORMAT, exportFirmendaten, importFirmendaten };
  if (typeof module !== 'undefined' && module.exports) module.exports = { DEFAULTS, footerCols, FORMAT, exportFirmendaten, importFirmendaten };
})(typeof window !== 'undefined' ? window : globalThis);
