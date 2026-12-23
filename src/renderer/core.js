/* Rechnungskern: Berechnung, EN16931-XML (ZUGFeRD/Factur-X), PDF/A-3 mit Briefbogen.
   Läuft im Browser (globale PDFLib/fontkit) und in Node (für Tests). */
(function (root) {
  'use strict';

  // ---------- Hilfsfunktionen ----------
  const UNITS = {
    HUR: { label: 'Std.', name: 'Stunde(n)' },
    H87: { label: 'Stk.', name: 'Stück' },
    MTK: { label: 'm²', name: 'Quadratmeter' },
    MTR: { label: 'lfm', name: 'laufende Meter' },
    KGM: { label: 'kg', name: 'Kilogramm' },
    LTR: { label: 'l', name: 'Liter' },
    DAY: { label: 'Tag(e)', name: 'Tage' },
    LS: { label: 'psch.', name: 'pauschal' },
    C62: { label: 'Einh.', name: 'Einheit' },
  };

  function toCents(x) {
    const v = Number(x) * 100;
    return Math.round(v + (v >= 0 ? 1e-7 : -1e-7));
  }
  function centsStr(c) { // XML-Betrag "1234.56"
    const neg = c < 0; c = Math.abs(c);
    const s = Math.floor(c / 100) + '.' + String(c % 100).padStart(2, '0');
    return neg ? '-' + s : s;
  }
  function euro(c) { // "1.234,56 €"
    const neg = c < 0; c = Math.abs(c);
    const int = String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (neg ? '−' : '') + int + ',' + String(c % 100).padStart(2, '0') + ' €';
  }
  function num(x, maxDec) { // deutsche Zahl ohne unnötige Nullen
    maxDec = maxDec == null ? 4 : maxDec;
    let s = Number(x).toFixed(maxDec).replace(/\.?0+$/, '');
    const parts = s.split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return parts.join(',');
  }
  function priceStr(x) { // Einzelpreis mind. 2 Nachkommastellen
    let s = Number(x).toFixed(4).replace(/(\.\d\d\d*?)0+$/, '$1');
    const [a, b] = s.split('.');
    return a.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + b + ' €';
  }
  function qtyXml(x) { return Number(x).toFixed(4).replace(/\.?0+$/, '') || '0'; }
  function priceXml(x) { return Number(x).toFixed(4).replace(/(\.\d\d\d*?)0+$/, '$1'); }
  function dateDE(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-');
    return d + '.' + m + '.' + y;
  }
  function date102(iso) { return iso.replace(/-/g, ''); }
  function addDays(iso, days) {
    const d = new Date(iso + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + Number(days || 0));
    return d.toISOString().slice(0, 10);
  }
  function periodDE(a, b) {
    if (a && b && a !== b) {
      if (a.slice(0, 4) === b.slice(0, 4)) return dateDE(a).slice(0, 6) + ' – ' + dateDE(b);
      return dateDE(a) + ' – ' + dateDE(b);
    }
    return dateDE(a || b);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function clean(s) { return String(s == null ? '' : s).replace(/\r/g, '').replace(/\t/g, '    '); }
  function ibanCompact(s) { return String(s || '').replace(/\s+/g, '').toUpperCase(); }
  function ibanValid(s) {
    const v = ibanCompact(s);
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(v)) return false;
    const r = v.slice(4) + v.slice(0, 4);
    let m = 0;
    for (const ch of r) {
      const n = parseInt(ch, 36);
      m = (n > 9 ? m * 100 + n : m * 10 + n) % 97;
    }
    return m === 1;
  }

  const TYPES = { '380': 'Rechnung', '326': 'Abschlagsrechnung', '381': 'Stornorechnung' };
  const REMINDER_TITLES = ['Zahlungserinnerung', '1. Mahnung', '2. Mahnung'];
  // Bezeichnung eines Dokuments (Rechnung, Abschlagsrechnung, Stornorechnung, Angebot, Mahnung)
  function docTitle(d) {
    if (d.docKind === 'offer') return 'Angebot';
    if (d.docKind === 'reminder') return REMINDER_TITLES[(d.level || 1) - 1] || 'Mahnung';
    return TYPES[d.type] || 'Rechnung';
  }
  function dueDateOf(inv, co) {
    return inv.dueDate || addDays(inv.date, inv.paymentDays != null && inv.paymentDays !== '' ? inv.paymentDays : (co || {}).paymentDays);
  }
  // Nächste Nummer: letzte Ziffernfolge hochzählen (1009 → 1010, A-1001 → A-1002, R26-099 → R26-100)
  function nextNo(n) {
    const s = String(n == null ? '' : n).trim();
    const m = /^(.*?)(\d+)(\D*)$/.exec(s);
    if (!m) return s ? s + '-1' : '1';
    const inc = String(parseInt(m[2], 10) + 1);
    return m[1] + (inc.length < m[2].length ? inc.padStart(m[2].length, '0') : inc) + m[3];
  }

  // ---------- Berechnung ----------
  function calc(inv) {
    const lines = [];
    let sumNet = 0, groupNet = 0, pos = 0;
    const vat = {};
    for (const l of inv.lines || []) {
      if (l.kind === 'title') { groupNet = 0; lines.push({ ...l }); continue; }
      if (l.kind === 'subtotal') { lines.push({ ...l, amount: groupNet }); continue; }
      const qty = Number(l.qty) || 0, price = Number(l.price) || 0;
      const net = toCents(qty * price);
      pos++;
      const rate = Number(l.vat != null && l.vat !== '' ? l.vat : 19);
      vat[rate] = (vat[rate] || 0) + net;
      sumNet += net; groupNet += net;
      lines.push({ ...l, kind: 'item', qty, price, net, rate, lineId: String(pos) });
    }
    const vatList = Object.keys(vat).map(Number).sort((a, b) => b - a)
      .map(rate => ({ rate, basis: vat[rate], tax: Math.round(vat[rate] * rate / 100) }));
    const taxTotal = vatList.reduce((s, v) => s + v.tax, 0);
    const gross = sumNet + taxTotal;
    const prepaid = (inv.prepayments || []).reduce((s, p) => s + toCents(p.amount || 0), 0);
    return { lines, sumNet, vatList, taxTotal, gross, prepaid, due: gross - prepaid };
  }

  // ---------- Prüfung vor dem Festschreiben ----------
  function check(inv, co) {
    const e = [];
    const c = inv.customer || {};
    if (!c.name) e.push('Kunde: Name fehlt.');
    if (!c.street || !c.zip || !c.city) e.push('Kunde: Anschrift (Straße, PLZ, Ort) unvollständig.');
    if (!inv.date) e.push('Rechnungsdatum fehlt.');
    if (!inv.deliveryDate && !inv.periodStart && !inv.periodEnd) e.push('Leistungsdatum oder Leistungszeitraum fehlt (Pflichtangabe).');
    if (inv.periodStart && inv.periodEnd && inv.periodEnd < inv.periodStart) e.push('Leistungszeitraum: Ende liegt vor dem Beginn.');
    const r = calc(inv);
    const items = r.lines.filter(l => l.kind === 'item');
    if (!items.length) e.push('Es gibt keine Position mit Menge und Preis.');
    items.forEach((l, i) => {
      if (!String(l.name || '').trim()) e.push('Position ' + (i + 1) + ': Bezeichnung fehlt.');
      if (!(l.qty > 0)) e.push('Position ' + (i + 1) + ': Menge muss größer als 0 sein.');
      if (l.price < 0) e.push('Position ' + (i + 1) + ': negativer Preis ist nicht möglich.');
    });
    if (r.due < 0) e.push('Die Abschläge sind höher als der Rechnungsbetrag.');
    if (inv.type === '381' && (!inv.refNumber || !inv.refDate)) e.push('Stornorechnung: Bezug auf die ursprüngliche Rechnung fehlt.');
    if (!co.name) e.push('Einstellungen: Firmenname fehlt.');
    if (!co.street || !co.zip || !co.city) e.push('Einstellungen: Firmenanschrift unvollständig.');
    if (!co.taxNumber && !co.vatId) e.push('Einstellungen: Steuernummer oder USt-IdNr. fehlt.');
    const bank = (co.banks || [])[0];
    if (!bank || !ibanValid(bank.iban)) e.push('Einstellungen: Die IBAN der ersten Bankverbindung fehlt oder ist ungültig.');
    return e;
  }

  // ---------- XML (CII, Profil EN 16931) ----------
  function buildXML(inv, co) {
    const r = calc(inv);
    const c = inv.customer || {};
    const cur = 'EUR';
    const bank = (co.banks || [])[0] || {};
    const dueDate = dueDateOf(inv, co);
    const credit = inv.type === '381';
    const X = [];
    const p = s => X.push(s);
    const dt = iso => '<udt:DateTimeString format="102">' + date102(iso) + '</udt:DateTimeString>';

    p('<?xml version="1.0" encoding="UTF-8"?>');
    p('<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">');
    p('<rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:cen.eu:en16931:2017</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>');
    p('<rsm:ExchangedDocument>');
    p('<ram:ID>' + esc(inv.number) + '</ram:ID>');
    p('<ram:TypeCode>' + esc(inv.type || '380') + '</ram:TypeCode>');
    p('<ram:IssueDateTime>' + dt(inv.date) + '</ram:IssueDateTime>');
    const notes = [inv.subject, inv.introText].map(clean).map(s => s.trim()).filter(Boolean);
    if (notes.length) p('<ram:IncludedNote><ram:Content>' + esc(notes.join('\n\n')) + '</ram:Content></ram:IncludedNote>');
    const legal = [co.name, co.owner ? 'Inhaber: ' + co.owner : '', [co.street, co.zip + ' ' + co.city].join(', ')].filter(Boolean).join(' · ');
    p('<ram:IncludedNote><ram:Content>' + esc(legal) + '</ram:Content><ram:SubjectCode>REG</ram:SubjectCode></ram:IncludedNote>');
    p('</rsm:ExchangedDocument>');

    p('<rsm:SupplyChainTradeTransaction>');
    // Positionen
    let groupTitle = '';
    for (const l of r.lines) {
      if (l.kind === 'title') { groupTitle = clean(l.name).trim(); continue; }
      if (l.kind !== 'item') continue;
      p('<ram:IncludedSupplyChainTradeLineItem>');
      p('<ram:AssociatedDocumentLineDocument><ram:LineID>' + l.lineId + '</ram:LineID></ram:AssociatedDocumentLineDocument>');
      const name = clean(l.name).trim();
      let desc = clean(l.desc).trim();
      if (groupTitle) desc = (groupTitle + (desc ? '\n' + desc : ''));
      p('<ram:SpecifiedTradeProduct>' + (l.pos ? '<ram:SellerAssignedID>' + esc(l.pos) + '</ram:SellerAssignedID>' : '') +
        '<ram:Name>' + esc(name) + '</ram:Name>' + (desc ? '<ram:Description>' + esc(desc) + '</ram:Description>' : '') + '</ram:SpecifiedTradeProduct>');
      p('<ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>' + priceXml(l.price) + '</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement>');
      p('<ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="' + esc(l.unit || 'C62') + '">' + qtyXml(l.qty) + '</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery>');
      p('<ram:SpecifiedLineTradeSettlement><ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>' + l.rate + '</ram:RateApplicablePercent></ram:ApplicableTradeTax>');
      p('<ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>' + centsStr(l.net) + '</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement>');
      p('</ram:IncludedSupplyChainTradeLineItem>');
    }

    // Vereinbarung: Verkäufer / Käufer
    p('<ram:ApplicableHeaderTradeAgreement>');
    if (inv.buyerRef) p('<ram:BuyerReference>' + esc(inv.buyerRef) + '</ram:BuyerReference>');
    p('<ram:SellerTradeParty>');
    // BT-29 Verkäuferkennung (nötig für BR-CO-26, wenn keine USt-IdNr. vorhanden ist)
    if (co.sellerId || co.taxNumber) p('<ram:ID>' + esc(co.sellerId || co.taxNumber) + '</ram:ID>');
    p('<ram:Name>' + esc(co.name) + '</ram:Name>');
    if (co.owner || co.phone || co.email) {
      p('<ram:DefinedTradeContact>' + (co.owner ? '<ram:PersonName>' + esc(co.owner) + '</ram:PersonName>' : '') +
        (co.phone ? '<ram:TelephoneUniversalCommunication><ram:CompleteNumber>' + esc(co.phone) + '</ram:CompleteNumber></ram:TelephoneUniversalCommunication>' : '') +
        (co.email ? '<ram:EmailURIUniversalCommunication><ram:URIID>' + esc(co.email) + '</ram:URIID></ram:EmailURIUniversalCommunication>' : '') +
        '</ram:DefinedTradeContact>');
    }
    p('<ram:PostalTradeAddress><ram:PostcodeCode>' + esc(co.zip) + '</ram:PostcodeCode><ram:LineOne>' + esc(co.street) + '</ram:LineOne><ram:CityName>' + esc(co.city) + '</ram:CityName><ram:CountryID>' + esc(co.country || 'DE') + '</ram:CountryID></ram:PostalTradeAddress>');
    if (co.email) p('<ram:URIUniversalCommunication><ram:URIID schemeID="EM">' + esc(co.email) + '</ram:URIID></ram:URIUniversalCommunication>');
    if (co.taxNumber) p('<ram:SpecifiedTaxRegistration><ram:ID schemeID="FC">' + esc(co.taxNumber) + '</ram:ID></ram:SpecifiedTaxRegistration>');
    if (co.vatId) p('<ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">' + esc(co.vatId.replace(/\s+/g, '')) + '</ram:ID></ram:SpecifiedTaxRegistration>');
    p('</ram:SellerTradeParty>');
    p('<ram:BuyerTradeParty>');
    if (c.nr) p('<ram:ID>' + esc(c.nr) + '</ram:ID>');
    p('<ram:Name>' + esc(c.name) + '</ram:Name>');
    p('<ram:PostalTradeAddress><ram:PostcodeCode>' + esc(c.zip) + '</ram:PostcodeCode><ram:LineOne>' + esc(c.street) + '</ram:LineOne>' +
      (c.addition ? '<ram:LineTwo>' + esc(c.addition) + '</ram:LineTwo>' : '') +
      '<ram:CityName>' + esc(c.city) + '</ram:CityName><ram:CountryID>' + esc(c.country || 'DE') + '</ram:CountryID></ram:PostalTradeAddress>');
    if (c.email) p('<ram:URIUniversalCommunication><ram:URIID schemeID="EM">' + esc(c.email) + '</ram:URIID></ram:URIUniversalCommunication>');
    if (c.vatId) p('<ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">' + esc(c.vatId.replace(/\s+/g, '')) + '</ram:ID></ram:SpecifiedTaxRegistration>');
    p('</ram:BuyerTradeParty>');
    if (inv.orderRef) p('<ram:BuyerOrderReferencedDocument><ram:IssuerAssignedID>' + esc(inv.orderRef) + '</ram:IssuerAssignedID></ram:BuyerOrderReferencedDocument>');
    p('</ram:ApplicableHeaderTradeAgreement>');

    // Lieferung
    if (inv.deliveryDate) {
      p('<ram:ApplicableHeaderTradeDelivery><ram:ActualDeliverySupplyChainEvent><ram:OccurrenceDateTime>' + dt(inv.deliveryDate) + '</ram:OccurrenceDateTime></ram:ActualDeliverySupplyChainEvent></ram:ApplicableHeaderTradeDelivery>');
    } else {
      p('<ram:ApplicableHeaderTradeDelivery/>');
    }

    // Abrechnung
    p('<ram:ApplicableHeaderTradeSettlement>');
    p('<ram:PaymentReference>' + esc((TYPES[inv.type] || 'Rechnung') + ' ' + inv.number) + '</ram:PaymentReference>');
    p('<ram:InvoiceCurrencyCode>' + cur + '</ram:InvoiceCurrencyCode>');
    if (!credit) p('<ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>58</ram:TypeCode><ram:Information>SEPA-Überweisung</ram:Information>' +
      '<ram:PayeePartyCreditorFinancialAccount><ram:IBANID>' + esc(ibanCompact(bank.iban)) + '</ram:IBANID>' +
      (bank.holder || co.name ? '<ram:AccountName>' + esc(bank.holder || co.name) + '</ram:AccountName>' : '') +
      '</ram:PayeePartyCreditorFinancialAccount>' +
      (bank.bic ? '<ram:PayeeSpecifiedCreditorFinancialInstitution><ram:BICID>' + esc(bank.bic.replace(/\s+/g, '')) + '</ram:BICID></ram:PayeeSpecifiedCreditorFinancialInstitution>' : '') +
      '</ram:SpecifiedTradeSettlementPaymentMeans>');
    for (const v of r.vatList) {
      p('<ram:ApplicableTradeTax><ram:CalculatedAmount>' + centsStr(v.tax) + '</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode><ram:BasisAmount>' + centsStr(v.basis) + '</ram:BasisAmount><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>' + v.rate + '</ram:RateApplicablePercent></ram:ApplicableTradeTax>');
    }
    if (!inv.deliveryDate && (inv.periodStart || inv.periodEnd)) {
      p('<ram:BillingSpecifiedPeriod>' + (inv.periodStart ? '<ram:StartDateTime>' + dt(inv.periodStart) + '</ram:StartDateTime>' : '') +
        (inv.periodEnd ? '<ram:EndDateTime>' + dt(inv.periodEnd) + '</ram:EndDateTime>' : '') + '</ram:BillingSpecifiedPeriod>');
    }
    if (credit) p('<ram:SpecifiedTradePaymentTerms><ram:Description>' + esc('Storno der Rechnung ' + inv.refNumber + ' vom ' + dateDE(inv.refDate) + '. Der Betrag wird gutgeschrieben.') + '</ram:Description></ram:SpecifiedTradePaymentTerms>');
    else p('<ram:SpecifiedTradePaymentTerms><ram:Description>' + esc('Zahlbar ohne Abzug bis ' + dateDE(dueDate) + '.') + '</ram:Description><ram:DueDateDateTime>' + dt(dueDate) + '</ram:DueDateDateTime></ram:SpecifiedTradePaymentTerms>');
    p('<ram:SpecifiedTradeSettlementHeaderMonetarySummation>');
    p('<ram:LineTotalAmount>' + centsStr(r.sumNet) + '</ram:LineTotalAmount>');
    p('<ram:TaxBasisTotalAmount>' + centsStr(r.sumNet) + '</ram:TaxBasisTotalAmount>');
    p('<ram:TaxTotalAmount currencyID="' + cur + '">' + centsStr(r.taxTotal) + '</ram:TaxTotalAmount>');
    p('<ram:GrandTotalAmount>' + centsStr(r.gross) + '</ram:GrandTotalAmount>');
    if (r.prepaid) p('<ram:TotalPrepaidAmount>' + centsStr(r.prepaid) + '</ram:TotalPrepaidAmount>');
    p('<ram:DuePayableAmount>' + centsStr(r.due) + '</ram:DuePayableAmount>');
    p('</ram:SpecifiedTradeSettlementHeaderMonetarySummation>');
    // BT-25/26: Bezug auf die stornierte Rechnung
    if (inv.refNumber) p('<ram:InvoiceReferencedDocument><ram:IssuerAssignedID>' + esc(inv.refNumber) + '</ram:IssuerAssignedID>' +
      (inv.refDate ? '<ram:FormattedIssueDateTime><qdt:DateTimeString format="102">' + date102(inv.refDate) + '</qdt:DateTimeString></ram:FormattedIssueDateTime>' : '') + '</ram:InvoiceReferencedDocument>');
    p('</ram:ApplicableHeaderTradeSettlement>');
    p('</rsm:SupplyChainTradeTransaction>');
    p('</rsm:CrossIndustryInvoice>');
    return X.join('\n');
  }

  // ---------- PDF ----------
  const MM = 72 / 25.4;
  const PAGE_W = 595.28, PAGE_H = 841.89;

  function hexColor(rgb, h) {
    const n = parseInt(h.replace('#', ''), 16);
    return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
  }

  function wrap(text, font, size, maxW) {
    const out = [];
    for (const para of clean(text).split('\n')) {
      if (para.trim() === '') { out.push(''); continue; }
      const indent = (para.match(/^ */) || [''])[0];
      const words = para.trim().split(/ +/);
      let line = indent;
      for (const w of words) {
        const test = line.trim() === '' ? indent + w : line + ' ' + w;
        if (font.widthOfTextAtSize(test, size) <= maxW) { line = test; continue; }
        if (line.trim() !== '') out.push(line);
        // sehr lange Wörter hart umbrechen
        let word = w; line = '';
        while (font.widthOfTextAtSize(word, size) > maxW) {
          let i = word.length;
          while (i > 1 && font.widthOfTextAtSize(word.slice(0, i), size) > maxW) i--;
          out.push(word.slice(0, i)); word = word.slice(i);
        }
        line = word;
      }
      out.push(line);
    }
    return out;
  }

  function xmpPacket(meta, fx) {
    const x = s => esc(s);
    return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">
<pdfaid:part>3</pdfaid:part>
<pdfaid:conformance>B</pdfaid:conformance>
</rdf:Description>
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:format>application/pdf</dc:format>
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${x(meta.title)}</rdf:li></rdf:Alt></dc:title>
<dc:creator><rdf:Seq><rdf:li>${x(meta.author)}</rdf:li></rdf:Seq></dc:creator>
<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${x(meta.subject)}</rdf:li></rdf:Alt></dc:description>
</rdf:Description>
<rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
<pdf:Producer>${x(meta.producer)}</pdf:Producer>
</rdf:Description>
<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/">
<xmp:CreatorTool>${x(meta.creator)}</xmp:CreatorTool>
<xmp:CreateDate>${meta.dateIso}</xmp:CreateDate>
<xmp:ModifyDate>${meta.dateIso}</xmp:ModifyDate>
<xmp:MetadataDate>${meta.dateIso}</xmp:MetadataDate>
</rdf:Description>
${fx ? FX_XMP : ''}</rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
  }
  const FX_XMP = `<rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#">
<fx:DocumentType>INVOICE</fx:DocumentType>
<fx:DocumentFileName>factur-x.xml</fx:DocumentFileName>
<fx:Version>1.0</fx:Version>
<fx:ConformanceLevel>EN 16931</fx:ConformanceLevel>
</rdf:Description>
<rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#">
<pdfaExtension:schemas>
<rdf:Bag>
<rdf:li rdf:parseType="Resource">
<pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema>
<pdfaSchema:namespaceURI>urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#</pdfaSchema:namespaceURI>
<pdfaSchema:prefix>fx</pdfaSchema:prefix>
<pdfaSchema:property>
<rdf:Seq>
<rdf:li rdf:parseType="Resource"><pdfaProperty:name>DocumentFileName</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>name of the embedded XML invoice file</pdfaProperty:description></rdf:li>
<rdf:li rdf:parseType="Resource"><pdfaProperty:name>DocumentType</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>INVOICE</pdfaProperty:description></rdf:li>
<rdf:li rdf:parseType="Resource"><pdfaProperty:name>Version</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>The actual version of the Factur-X XML schema</pdfaProperty:description></rdf:li>
<rdf:li rdf:parseType="Resource"><pdfaProperty:name>ConformanceLevel</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>The conformance level of the embedded Factur-X data</pdfaProperty:description></rdf:li>
</rdf:Seq>
</pdfaSchema:property>
</rdf:li>
</rdf:Bag>
</pdfaExtension:schemas>
</rdf:Description>
`;

  function isoWithOffset(d) {
    const pad = n => String(n).padStart(2, '0');
    const off = -d.getTimezoneOffset();
    const sign = off >= 0 ? '+' : '-';
    const oa = Math.abs(off);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' +
      pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + sign + pad(Math.floor(oa / 60)) + ':' + pad(oa % 60);
  }
  function pdfDate(d) {
    const pad = n => String(n).padStart(2, '0');
    const off = -d.getTimezoneOffset();
    const sign = off >= 0 ? '+' : '-';
    const oa = Math.abs(off);
    return 'D:' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + pad(d.getHours()) + pad(d.getMinutes()) +
      pad(d.getSeconds()) + sign + pad(Math.floor(oa / 60)) + "'" + pad(oa % 60) + "'";
  }

  async function md5ish(str) { // 16 Byte ID aus Rechnungsdaten (deterministisch)
    let h1 = 0x811c9dc5, h2 = 0x1b873593, h3 = 0xcc9e2d51, h4 = 0x85ebca6b;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822519);
      h3 = Math.imul(h3 ^ c, 3266489917); h4 = Math.imul(h4 ^ c, 668265263);
    }
    return [h1, h2, h3, h4].map(h => (h >>> 0).toString(16).padStart(8, '0')).join('').toUpperCase();
  }

  /**
   * assets: { fonts: {reg, bold, gReg, gBold} (Uint8Array), logo: Uint8Array|null, logoType: 'png'|'jpg', icc: Uint8Array }
   * opts: { draft: bool, issued: Date }
   */
  async function buildPDF(inv, co, assets, opts) {
    opts = opts || {};
    const { PDFDocument, rgb, degrees, PDFName, PDFHexString, PDFString, AFRelationship, StandardFonts } = root.PDFLib;
    const r = calc(inv);
    const kind = inv.docKind || 'invoice';          // invoice | offer | reminder
    const einv = kind === 'invoice';                // nur Rechnungen sind E-Rechnungen
    const xml = einv ? buildXML(inv, co) : null;
    const issued = opts.issued ? new Date(opts.issued) : new Date();

    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.registerFontkit(root.fontkit);
    const F = {
      reg: await doc.embedFont(assets.fonts.reg, { subset: false }),
      bold: await doc.embedFont(assets.fonts.bold, { subset: false }),
      gReg: await doc.embedFont(assets.fonts.gReg, { subset: false }),
      gBold: await doc.embedFont(assets.fonts.gBold, { subset: false }),
    };
    let logo = null;
    if (assets.logo) {
      logo = assets.logoType === 'jpg' ? await doc.embedJpg(assets.logo) : await doc.embedPng(assets.logo);
    }
    const C = {
      purple: hexColor(rgb, co.colorPrimary || '#2F4A6D'),
      yellow: hexColor(rgb, co.colorAccent || '#E0B12B'),
      text: rgb(0.1, 0.1, 0.12),
      grey: rgb(0.38, 0.38, 0.42),
      light: rgb(0.75, 0.75, 0.78),
      white: rgb(1, 1, 1),
      zebra: rgb(0.965, 0.96, 0.98),
    };
    const Y = mm => PAGE_H - mm * MM; // mm von oben -> PDF-Koordinate
    const X = mm => mm * MM;

    const L = 25, R = 187; // Satzspiegel in mm
    const BOTTOM = 252;    // unterste Textzeile (mm von oben)
    const pages = [];

    function text(pg, s, xmm, ymm, size, font, color, align) {
      s = clean(s);
      let x = X(xmm);
      if (align === 'right') x -= font.widthOfTextAtSize(s, size);
      else if (align === 'center') x -= font.widthOfTextAtSize(s, size) / 2;
      pg.drawText(s, { x, y: Y(ymm), size, font, color: color || C.text });
    }

    function letterhead(pg) {
      // Balken rechts
      const bx = co.barX != null ? co.barX : 192, bw = 13.5, split = 181;
      const bar = clean(co.barText || '').toUpperCase();
      // Balken: eingeschaltet, oder (ohne Angabe) automatisch, sobald ein Balkentext eingetragen ist
      const showBar = co.showBar === true || (co.showBar == null && !!bar);
      if (showBar) {
        pg.drawRectangle({ x: X(bx), y: Y(split), width: bw * MM, height: split * MM, color: C.purple });
        pg.drawRectangle({ x: X(bx), y: 0, width: bw * MM, height: (297 - split) * MM, color: C.yellow });
      }
      if (showBar && bar) {
        const maxLen = 134 * MM;
        let size = 30;
        while (size > 8 && F.gBold.widthOfTextAtSize(bar, size) > maxLen) size -= 0.25;
        const w = F.gBold.widthOfTextAtSize(bar, size);
        const capH = F.gBold.heightAtSize(size, { descender: false }) * 0.72;
        const cx = X(bx + bw / 2) + capH / 2;
        pg.drawText(bar, { x: cx, y: Y(178) + (maxLen - w) / 2, size, font: F.gBold, color: C.white, rotate: degrees(90) });
      }
      // Logo
      if (logo) {
        const k = Math.min(47 * MM / logo.width, 46 * MM / logo.height);
        const w = logo.width * k, h = logo.height * k;
        pg.drawImage(logo, { x: X(showBar ? bx : 190) - w, y: Y(1.5) - h, width: w, height: h });
      }
      // Leistungen oben links
      const rows = [co.header1, co.header2].map(s => clean(s || '').split('|').map(t => t.trim()).filter(Boolean));
      let yy = 15.2;
      if (!logo && !rows[0].length && !rows[1].length && co.name) {
        // Ohne Logo und Leistungszeilen: Firmenname als Kopf
        text(pg, co.name, 10, 20, 20, F.gBold, C.purple);
        pg.drawRectangle({ x: X(10), y: Y(24), width: Math.min(F.gBold.widthOfTextAtSize(clean(co.name), 20), 170 * MM), height: 1.2, color: C.yellow });
      }
      for (const items of rows) {
        let x = 10;
        for (const it of items) {
          pg.drawRectangle({ x: X(x), y: Y(yy + 1.4), width: 0.75, height: 5.4 * MM, color: C.yellow });
          x += 2.2;
          text(pg, it, x, yy, 12.5, F.gReg, C.purple);
          x += F.gReg.widthOfTextAtSize(it, 12.5) / MM + 3.2;
        }
        yy += 7.9;
      }
      // Fußzeile
      const cols = co.footerCols || [];
      const fx = [10, 55, 100, 145];
      cols.slice(0, 4).forEach((col, i) => {
        const lines = clean(col).split('\n');
        let y = 263;
        pg.drawRectangle({ x: X(fx[i] - 1.6), y: Y(263 + (lines.length - 1) * 3.1 + 1), width: 0.75, height: ((lines.length - 1) * 3.1 + 3.6) * MM, color: C.yellow });
        for (const ln of lines) { text(pg, ln, fx[i], y, 7, F.bold, C.purple); y += 3.1; }
      });
      // Falz- und Lochmarken
      for (const m of [105, 210]) pg.drawLine({ start: { x: X(3), y: Y(m) }, end: { x: X(7), y: Y(m) }, thickness: 0.4, color: C.light });
      pg.drawLine({ start: { x: X(3), y: Y(148.5) }, end: { x: X(9), y: Y(148.5) }, thickness: 0.4, color: C.light });
      if (opts.draft) {
        const wm = opts.watermark || 'ENTWURF';
        const ws = Math.min(96, 150 * MM / F.bold.widthOfTextAtSize(wm, 1));
        pg.drawText(wm, { x: X(45), y: Y(200), size: ws, font: F.bold, color: rgb(0.9, 0.9, 0.92), rotate: degrees(35) });
      }
    }

    function newPage() {
      const pg = doc.addPage([PAGE_W, PAGE_H]);
      pages.push(pg);
      letterhead(pg);
      return pg;
    }

    const typeName = docTitle(inv);
    const numberShown = opts.draft && !opts.watermark ? '(Entwurf)' : inv.number;
    const credit = einv && inv.type === '381';
    let pg = newPage();

    // Anschriftfeld (DIN 5008 Form B)
    const sender = [co.name, co.street, (co.zip + ' ' + co.city).trim()].filter(Boolean).join(' · ');
    text(pg, sender, L, 49.5, 7, F.reg, C.grey);
    pg.drawLine({ start: { x: X(L), y: Y(50.4) }, end: { x: X(L) + F.reg.widthOfTextAtSize(sender, 7), y: Y(50.4) }, thickness: 0.3, color: C.grey });
    const c = inv.customer || {};
    const addr = [];
    for (const part of [c.name, c.addition, c.street, ((c.zip || '') + ' ' + (c.city || '')).trim(), (c.country && c.country !== 'DE') ? c.countryName || c.country : '']) {
      if (!part) continue;
      for (const ln of wrap(part, F.reg, 10, 80 * MM)) addr.push(ln);
    }
    let ay = 62;
    for (const ln of addr.slice(0, 7)) { text(pg, ln, L, ay, 10, F.reg); ay += 4.4; }

    // Informationsblock
    const info = kind === 'offer' ? [
      ['Angebot Nr.', numberShown, true],
      ['Datum', dateDE(inv.date)],
      ['Kunden-Nr.', c.nr],
      ['Ihr Zeichen', inv.buyerRef],
      ['Gültig bis', dateDE(inv.validUntil)],
    ] : kind === 'reminder' ? [
      ['Datum', dateDE(inv.date)],
      ['Kunden-Nr.', c.nr],
      ['Rechnung Nr.', (inv.items || []).map(i => i.number).join(', '), true],
    ] : [
      [inv.type === '326' ? 'Abschlagsrg.-Nr.' : credit ? 'Storno-Nr.' : typeName + ' Nr.', numberShown, true],
      ['Datum', dateDE(inv.date)],
      ['zur Rechnung', credit ? inv.refNumber + ' vom ' + dateDE(inv.refDate) : ''],
      ['Kunden-Nr.', c.nr],
      ['Ihr Auftrag', inv.orderRef],
      ['Ihr Zeichen', inv.buyerRef],
      [inv.deliveryDate ? 'Leistungsdatum' : 'Leistungszeitraum', inv.deliveryDate ? dateDE(inv.deliveryDate) : periodDE(inv.periodStart, inv.periodEnd)],
    ];
    info.splice(0, info.length, ...info.filter(a => a[1]));
    let iy = 54;
    for (const [k, v, b] of info) {
      text(pg, k, 125, iy, 8, F.reg, C.grey);
      const vl = wrap(v, b ? F.bold : F.reg, 9, 36 * MM);
      vl.forEach((ln, j) => text(pg, ln, 152, iy + j * 3.9, 9, b ? F.bold : F.reg));
      iy += 4.6 + (vl.length - 1) * 3.9;
    }

    // Titel, Betreff, Einleitung
    let y = Math.max(103, iy + 6);
    text(pg, kind === 'reminder' ? typeName : typeName + ' ' + numberShown, L, y, 15, F.bold, C.purple);
    y += 7.5;
    const subjLines = inv.subject ? wrap(inv.subject, F.bold, 10, (R - L) * MM) : [];
    for (const ln of subjLines) { text(pg, ln, L, y, 10, F.bold); y += 4.5; }
    if (subjLines.length) y += 1.5;
    const introLines = inv.introText ? wrap(inv.introText, F.reg, 10, (R - L) * MM) : [];
    for (const ln of introLines) { text(pg, ln, L, y, 10, F.reg); y += 4.5; }
    if (introLines.length) y += 2;

    if (kind === 'reminder') {
      // Offene Posten
      const RC = { nr: L, date: L + 40, due: L + 72, amt: R };
      y += 1;
      text(pg, 'Rechnung', RC.nr, y, 8, F.bold, C.purple);
      text(pg, 'vom', RC.date, y, 8, F.bold, C.purple);
      text(pg, 'fällig seit', RC.due, y, 8, F.bold, C.purple);
      text(pg, 'offener Betrag', RC.amt, y, 8, F.bold, C.purple, 'right');
      y += 1.8;
      pg.drawLine({ start: { x: X(L), y: Y(y) }, end: { x: X(R), y: Y(y) }, thickness: 0.8, color: C.purple });
      y += 4.6;
      let total = 0;
      for (const it of inv.items || []) {
        text(pg, it.title + ' ' + it.number, RC.nr, y, 9.5, F.reg);
        text(pg, dateDE(it.date), RC.date, y, 9.5, F.reg);
        text(pg, dateDE(it.dueDate), RC.due, y, 9.5, F.reg);
        text(pg, euro(it.amount), RC.amt, y, 9.5, F.reg, C.text, 'right');
        total += it.amount; y += 5;
      }
      if (inv.fee) { text(pg, 'Mahngebühren', RC.nr, y, 9.5, F.reg); text(pg, euro(inv.fee), RC.amt, y, 9.5, F.reg, C.text, 'right'); total += inv.fee; y += 5; }
      pg.drawLine({ start: { x: X(98), y: Y(y - 3.6) }, end: { x: X(R), y: Y(y - 3.6) }, thickness: 0.5, color: C.text });
      y += 0.8;
      text(pg, 'Zu zahlen', 98, y, 10.5, F.bold);
      text(pg, euro(total), R, y, 10.5, F.bold, C.text, 'right');
      y += 9;
      const body = [String(inv.text || '').replace(/\{betrag\}/g, euro(total)).replace(/\{frist\}/g, dateDE(inv.payBy)),
        'Bitte überweisen Sie ' + euro(total) + ' bis zum ' + dateDE(inv.payBy) + ' auf eines der unten genannten Konten. Verwendungszweck: ' +
        (inv.items || []).map(i => i.title + ' ' + i.number).join(', ') + '.',
        'Sollten Sie die Zahlung inzwischen veranlasst haben, betrachten Sie dieses Schreiben bitte als gegenstandslos.',
        inv.closingText].filter(Boolean).join('\n\n');
      for (const ln of wrap(body, F.reg, 10, (R - L) * MM)) { ensureR(4.5); text(pg, ln, L, y, 10, F.reg); y += 4.5; }
    }
    function ensureR(h) { if (y + h > BOTTOM) { text(pg, 'Fortsetzung auf der nächsten Seite', R, BOTTOM + 2, 7.5, F.reg, C.grey, 'right'); pg = newPage(); y = 56; } }

    // Positionstabelle
    if (kind !== 'reminder') {
    const COL = { pos: L, name: L + 11, nameW: 79, qty: 132, unit: 134, price: 163, total: R };
    function tableHead() {
      y += 1;
      text(pg, 'Pos.', COL.pos, y, 8, F.bold, C.purple);
      text(pg, 'Bezeichnung', COL.name, y, 8, F.bold, C.purple);
      text(pg, 'Menge', COL.qty, y, 8, F.bold, C.purple, 'right');
      text(pg, 'Einheit', COL.unit, y, 8, F.bold, C.purple);
      text(pg, 'Einzelpreis', COL.price, y, 8, F.bold, C.purple, 'right');
      text(pg, 'Gesamt', COL.total, y, 8, F.bold, C.purple, 'right');
      y += 1.8;
      pg.drawLine({ start: { x: X(L), y: Y(y) }, end: { x: X(R), y: Y(y) }, thickness: 0.8, color: C.purple });
      y += 4.6;
    }
    function nextPage() {
      text(pg, 'Fortsetzung auf der nächsten Seite', R, BOTTOM + 2, 7.5, F.reg, C.grey, 'right');
      pg = newPage();
      y = 56;
      text(pg, typeName + ' ' + numberShown + ' – Fortsetzung', L, y, 10, F.bold, C.purple);
      y += 6;
      tableHead();
    }
    function ensure(h) { if (y + h > BOTTOM) nextPage(); }

    tableHead();
    let itemNo = 0;
    for (const l of r.lines) {
      if (l.kind === 'title') {
        const tl = wrap(l.name || '', F.bold, 9.5, (R - COL.name) * MM);
        const dl = l.desc ? wrap(l.desc, F.reg, 8.5, (R - COL.name) * MM) : [];
        ensure(6 + tl.length * 4.3 + Math.min(dl.length, 3) * 3.7);
        y += 1.5;
        if (l.pos) text(pg, l.pos, COL.pos, y, 9.5, F.bold);
        tl.forEach((ln, i) => { text(pg, ln, COL.name, y, 9.5, F.bold); y += 4.3; });
        for (const ln of dl) { ensure(3.7); text(pg, ln, COL.name, y, 8.5, F.reg, C.grey); y += 3.7; }
        y += 1.2;
        continue;
      }
      if (l.kind === 'subtotal') {
        ensure(8);
        pg.drawLine({ start: { x: X(COL.price - 20), y: Y(y - 3.4) }, end: { x: X(R), y: Y(y - 3.4) }, thickness: 0.4, color: C.light });
        text(pg, l.name || 'Zwischensumme', COL.price, y, 9, F.bold, C.text, 'right');
        text(pg, euro(l.amount), R, y, 9, F.bold, C.text, 'right');
        y += 6.5;
        continue;
      }
      itemNo++;
      const nl = wrap(l.name || '', F.bold, 9, COL.nameW * MM);
      const dl = l.desc ? wrap(l.desc, F.reg, 8.5, COL.nameW * MM) : [];
      ensure(nl.length * 4 + Math.min(dl.length, 2) * 3.7 + 1);
      const top = y;
      text(pg, l.pos || String(itemNo), COL.pos, y, 9, F.reg);
      text(pg, num(l.qty), COL.qty, y, 9, F.reg, C.text, 'right');
      text(pg, (UNITS[l.unit] || {}).label || l.unit || '', COL.unit, y, 9, F.reg);
      text(pg, priceStr(l.price), COL.price, y, 9, F.reg, C.text, 'right');
      text(pg, euro(l.net), R, y, 9, F.reg, C.text, 'right');
      nl.forEach(ln => { text(pg, ln, COL.name, y, 9, F.bold); y += 4; });
      for (const ln of dl) {
        if (y + 3.7 > BOTTOM) nextPage();
        text(pg, ln, COL.name, y - 0.3, 8.5, F.reg, C.grey); y += 3.7;
      }
      y += 2.2;
      void top;
    }

    // Summenblock
    const sumRows = 3 + r.vatList.length + (r.prepaid ? 2 + (inv.prepayments || []).length : 0);
    ensure(sumRows * 5.2 + 10);
    y += 1;
    pg.drawLine({ start: { x: X(L), y: Y(y - 3.5) }, end: { x: X(R), y: Y(y - 3.5) }, thickness: 0.8, color: C.purple });
    y += 1.5;
    const SL = 98;
    const row = (label, val, bold, size) => {
      text(pg, label, SL, y, size || 9.5, bold ? F.bold : F.reg);
      text(pg, val, R, y, size || 9.5, bold ? F.bold : F.reg, C.text, 'right');
      y += 5;
    };
    row('Summe netto', euro(r.sumNet));
    for (const v of r.vatList) row('zzgl. ' + v.rate + ' % USt. auf ' + euro(v.basis), euro(v.tax));
    pg.drawLine({ start: { x: X(SL), y: Y(y - 3.6) }, end: { x: X(R), y: Y(y - 3.6) }, thickness: 0.5, color: C.text });
    y += 0.8;
    row(kind === 'offer' ? 'Angebotssumme' : credit ? 'Stornobetrag' : typeName === 'Rechnung' ? 'Rechnungsbetrag' : typeName + 'sbetrag', euro(r.gross), true, 10.5);
    if (r.prepaid) {
      for (const pp of inv.prepayments || []) row('abzgl. ' + (pp.label || 'Abschlagszahlung'), '−' + euro(toCents(pp.amount)).replace('−', ''));
      pg.drawLine({ start: { x: X(SL), y: Y(y - 3.6) }, end: { x: X(R), y: Y(y - 3.6) }, thickness: 0.5, color: C.text });
      pg.drawLine({ start: { x: X(SL), y: Y(y - 3.6) - 1.4 }, end: { x: X(R), y: Y(y - 3.6) - 1.4 }, thickness: 0.5, color: C.text });
      y += 0.8;
      row(credit ? 'Gutschrift' : 'Noch zu zahlen', euro(r.due), true, 10.5);
    }
    y += 4;

    // Zahlungs- und Schlusstext
    const dueDate = dueDateOf(inv, co);
    const payText = kind === 'offer'
      ? 'Dieses Angebot gilt bis zum ' + dateDE(inv.validUntil) + '. Alle Preise verstehen sich zuzüglich der gesetzlichen Mehrwertsteuer wie oben ausgewiesen.'
      : credit
      ? 'Diese Stornorechnung hebt die Rechnung Nr. ' + inv.refNumber + ' vom ' + dateDE(inv.refDate) + ' vollständig auf. ' +
        (inv.refPaid ? 'Den bereits gezahlten Betrag erstatten wir Ihnen.' : 'Die Rechnung muss nicht bezahlt werden.')
      : r.due > 0
      ? 'Bitte überweisen Sie ' + euro(r.due) + ' ohne Abzug bis zum ' + dateDE(dueDate) +
        ' auf eines der unten genannten Konten. Verwendungszweck: ' + typeName + ' ' + numberShown + '.'
      : 'Der Betrag ist bereits vollständig beglichen.';
    const tail = [payText, inv.closingText != null ? inv.closingText : co.closingText].filter(Boolean).join('\n\n');
    for (const ln of wrap(tail, F.reg, 10, (R - L) * MM)) { ensure(4.5); text(pg, ln, L, y, 10, F.reg); y += 4.5; }
    y += 2;
    ensure(4);
    if (einv) text(pg, 'Elektronische Rechnung (ZUGFeRD / Factur-X, Profil EN 16931). Die eingebetteten XML-Daten sind maßgeblich.', L, y, 7, F.reg, C.grey);
    } // Ende: kein Mahnschreiben

    // Seitenzahlen
    if (pages.length > 1) pages.forEach((p2, i) => {
      p2.drawText('Seite ' + (i + 1) + ' von ' + pages.length, { x: X(R) - F.reg.widthOfTextAtSize('Seite ' + (i + 1) + ' von ' + pages.length, 7.5), y: Y(BOTTOM + 6), size: 7.5, font: F.reg, color: C.grey });
    });

    // ----- PDF/A-3 + Factur-X -----
    const docNo = kind === 'reminder' ? (inv.items || []).map(i => i.number).join(', ') : inv.number;
    const title = typeName + ' ' + docNo + ' – ' + co.name;
    const meta = { title, author: co.name, subject: typeName + ' ' + docNo + ' an ' + (c.name || ''), producer: 'pdf-lib (Rechnungsprogramm ' + (co.name || '') + ')', creator: 'Rechnungsprogramm ' + (co.name || ''), dateIso: isoWithOffset(issued) };
    doc.setTitle(meta.title);
    doc.setAuthor(meta.author);
    doc.setSubject(meta.subject);
    doc.setCreator(meta.creator);
    doc.setProducer(meta.producer);
    doc.setLanguage('de-DE');
    const info2 = doc.getInfoDict();
    info2.set(PDFName.of('CreationDate'), PDFString.of(pdfDate(issued)));
    info2.set(PDFName.of('ModDate'), PDFString.of(pdfDate(issued)));

    if (einv) {
      const xmlBytes = new TextEncoder().encode(xml);
      await doc.attach(xmlBytes, 'factur-x.xml', {
        mimeType: 'text/xml',
        description: 'Factur-X/ZUGFeRD Rechnungsdaten',
        creationDate: issued,
        modificationDate: issued,
        afRelationship: AFRelationship.Alternative,
      });
    }

    const xmpBytes = new TextEncoder().encode(xmpPacket(meta, einv));
    const metaStream = doc.context.stream(xmpBytes, { Type: 'Metadata', Subtype: 'XML', Length: xmpBytes.length });
    doc.catalog.set(PDFName.of('Metadata'), doc.context.register(metaStream));

    const iccStream = doc.context.flateStream(assets.icc, { N: 3 });
    const iccRef = doc.context.register(iccStream);
    const oi = doc.context.obj({
      Type: 'OutputIntent', S: 'GTS_PDFA1',
      OutputConditionIdentifier: PDFString.of('sRGB IEC61966-2.1'),
      Info: PDFString.of('sRGB IEC61966-2.1'),
      RegistryName: PDFString.of('http://www.color.org'),
      DestOutputProfile: iccRef,
    });
    doc.catalog.set(PDFName.of('OutputIntents'), doc.context.obj([oi]));
    doc.catalog.set(PDFName.of('MarkInfo'), doc.context.obj({ Marked: false }));

    // Rechnungen: unveränderte Formel, damit festgeschriebene Rechnungen byte-gleich neu erzeugt werden
    const id = await md5ish(einv ? inv.number + '|' + meta.dateIso + '|' + co.name : kind + '|' + docNo + '|' + (inv.level || '') + '|' + meta.dateIso + '|' + co.name);
    doc.context.trailerInfo.ID = doc.context.obj([PDFHexString.of(id), PDFHexString.of(id)]);

    const bytes = await doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });
    return { bytes, xml };
  }

  const API = { calc, check, buildXML, buildPDF, euro, num, dateDE, addDays, periodDE, ibanValid, ibanCompact, toCents, UNITS, TYPES, REMINDER_TITLES, docTitle, dueDateOf, nextNo };
  root.RBCore = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
