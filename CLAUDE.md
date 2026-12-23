# Hinweise für Claude

- Sprache: Deutsch (Code-Kommentare, UI-Texte, Commits). Zielnutzer ist technisch unerfahren → einfache Worte, große Knöpfe, keine Rückfragen ohne Not.
- Vor jeder Änderung `docs/UEBERGABE.md` lesen; nach größeren Änderungen dort den Stand aktualisieren.
- `npm test` muss grün sein. Bei Änderungen an `core.js`: Musterrechnung erzeugen und mit `test/validate.py` prüfen (0 Schematron-Fehler).
- `appId` in `package.json` nie ändern (MSI-UpgradeCode hängt daran). Der Upgrade-Test in `build.yml` installiert die letzte ältere Release-MSI und die neue darüber.
- PDF-Ausgabe muss veraPDF (PDF/A-3b) bestehen: `scripts/verapdf.sh`, läuft in Actions.
- Datenformat (`Daten/Rechnungsprogramm-Daten.json`) nur abwärtskompatibel erweitern – `normalizeState()` in `app.js` füllt fehlende Felder.
- Festgeschriebene Rechnungen dürfen sich beim erneuten Erzeugen nicht ändern (gleiche Daten + `issuedAt` → gleiche PDF). Test „byte-gleich“ in `core.test.js`; die PDF-ID-Formel für Rechnungen in `buildPDF` nicht ändern.
- Belegarten: Rechnungen/Abschläge/Stornos (`type` 380/326/381) in `S.invoices`, Angebote (`docKind: 'offer'`) in `S.offers`, Mahnungen als `reminders[]` an der Rechnung (PDF wird aus `reminderDoc()` erzeugt). Nur Rechnungsbelege sind E-Rechnungen; Angebote und Mahnungen sind PDF/A-3b ohne XML.
- Rechnungsnummern sind fortlaufend und lückenlos: Stornos bekommen die nächste Rechnungsnummer, nichts Festgeschriebenes wird gelöscht.
- Neue Version: `package.json`-Version erhöhen und auf `main` pushen → Actions baut MSI und legt Tag `vX.Y.Z` + Release automatisch an, wenn es dafür noch kein Release gibt. Tag-Push von Hand geht weiterhin. Version nicht erhöhen, solange nicht wirklich veröffentlicht werden soll.
