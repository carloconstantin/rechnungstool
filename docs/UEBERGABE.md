# Übergabe / Stand

Stand: 23.12.2026 · Version 1.1.1 (Angebote, Storno, Mahnwesen, Übersicht/Export; Feinschliff Oberfläche)

## Was das Programm macht

Rechnungen für einen Handwerksbetrieb schreiben, als E-Rechnung (ZUGFeRD/Factur-X EN 16931) speichern und per E-Mail verschicken. Zielgruppe: Nutzer, der mit Technik nicht gut zurechtkommt → große Knöpfe, Assistent, möglichst keine Rückfragen.

Das Repo ist neutral: Betriebsdaten kommen ausschließlich aus einer Firmendaten-Datei (`docs/FIRMENDATEN.md`). Echte Firmendaten nie committen.

## Entstehung

1. Browser-Version (einzelne HTML-Datei) mit File System Access API – funktioniert, aber: Ordner-Erlaubnis beim Start, kein E-Mail-Anhang möglich, Ordner-Verschieben problematisch.
2. Deshalb Windows-Programm (Electron). Die Oberfläche ist dieselbe; `app.js` erkennt über `window.native`, ob es als Programm läuft. Die Browser-Version funktioniert weiterhin (für Tests und als Notlösung).

## Neu in 1.1.1 (Oberfläche)

- Hinweis-Meldungen oben rechts, mit ✕ schließbar, verschwinden beim Seitenwechsel und nach Textlänge (max. 8 s, Fehler 12 s); immer nur eine gleichzeitig
- Zähler in der oberen Leiste (`navCounts()`): rot = überfällige Rechnungen, grau = Angebote ohne Antwort
- Rechnungsliste: Mahn-Knopf direkt sichtbar, sobald eine Stufe fällig ist; Menü heißt „Mehr ▾“ statt „⋯“
- Leere Seiten (Rechnungen, Angebote, Übersicht) mit Erklärung und großem Knopf

## Neu in 1.1.0

- **Angebote** (`S.offers`, Ansicht „Angebote“): gleicher Assistent wie Rechnungen (Schritt 2: Angebotsdatum, gültig bis, Einleitung; kein Abschlag/Zahlungsziel). Nummer `company.nextOfferNumber` (Standard `A-1001`, `C.nextNo()` zählt die letzte Ziffernfolge hoch). PDF ohne E-Rechnung unter `Angebote\JJJJ\`. „→ Rechnung daraus machen“ legt einen Rechnungsentwurf mit den Leistungen an (Einleitung „Gemäß unserem Angebot Nr. …“, `offerRef`), Angebot gilt dann als angenommen. Status: offen / abgelaufen / angenommen / abgelehnt.
- **Stornorechnung**: Rechnungen › ⋯ › „Stornieren“. Erzeugt Typ 381 mit nächster Rechnungsnummer, `InvoiceReferencedDocument` (BT-25/26), ohne Zahlungsmittel, Zahlungsbedingung „wird gutgeschrieben“. Original bekommt `cancelled` + `cancelledBy`. Danach „Korrigierte Rechnung schreiben“ (Kopie als Entwurf). Alte Rechnungen mit `cancelled` ohne Storno (früherer Vermerk) bleiben so.
- **Mahnwesen**: Rechnung überfällig = offen und Fälligkeit (`C.dueDateOf`) vorbei. Startseite zeigt den Knopf für die nächste Stufe (Zahlungserinnerung → 1. Mahnung → 2. Mahnung), sobald die Frist der letzten Stufe abgelaufen ist; von Hand jederzeit über Rechnungen › ⋯. Gespeichert als `invoice.reminders[] = {level, date, payBy, fee, text, closingText, issuedAt}` (Text wird beim Erstellen festgehalten → PDF bleibt gleich). PDF unter `Mahnungen\JJJJ\`. Einstellungen: Frist, Gebühr und Text je Stufe (`reminderDays`, `reminderFees`, `reminderTexts`, `reminderClosingText`). Gebühren standardmäßig 0 €.
- **Übersicht** (`office.js`): Umsatz netto je Jahr/Monat. Schlussrechnungen zählen ohne den Nettoanteil der verrechneten Abschläge (die zählen als Abschlagsrechnung), Stornos negativ. Offen/überfällig, beste Kunden, Angebotsquote.
- **Export für den Steuerberater**: Monat/Quartal/Jahr → `Export\Steuerberater_<Zeitraum>.zip` mit `Rechnungen\*.pdf` (E-Rechnungen, neu erzeugt = byte-gleich) und `Rechnungsliste_<Zeitraum>.csv` (Semikolon, UTF-8 mit BOM, Storno negativ). „An den Steuerberater senden“ öffnet die E-Mail mit der ZIP im Anhang (`company.accountantEmail`). Kein DATEV-Buchungsstapel (EXTF) – DATEV liest die ZUGFeRD-PDFs direkt.

## Daten

- Rechnungsordner (Standard `Dokumente\Rechnungen`, OneDrive-Umleitung wird von Windows aufgelöst):
  - `2026\Rechnung_1001_Kunde.pdf` – fertige Rechnungen (PDF/A-3 + factur-x.xml), ebenso `Abschlagsrechnung_…`, `Stornorechnung_…`
  - `Angebote\2026\Angebot_A-1001_Kunde.pdf`, `Mahnungen\2026\1-Mahnung_zu_1001_2026-12-23.pdf`, `Export\Steuerberater_2026-11.zip`
  - `Daten\Rechnungsprogramm-Daten.json` – Kunden, Rechnungen, Einstellungen, Katalog
  - `Daten\Sicherungen\Daten_JJJJ-MM-TT.json` – eine Kopie pro Tag
- `%APPDATA%\Rechnungstool\config.json` – nur der Pfad zum Rechnungsordner
- Beim ersten Start: Liegen in `Dokumente\Rechnungen` schon Daten (z. B. aus der Browser-Version), werden sie automatisch übernommen.
- Fehlen Firmendaten: Schritt „Firmendaten-Datei einlesen“ bzw. automatische Übernahme aus `C:\ProgramData\Rechnungstool\firmendaten.json`.
- Briefbogen ohne Logo und Kopfzeilen: Firmenname als Kopf. Farbbalken rechts: `showBar` true/false, `null` = automatisch bei Balkentext.
- Ordner verschoben/umbenannt → Programm zeigt „Wo ist der Rechnungsordner?“, nach Neuauswahl werden fehlende PDFs neu erzeugt.

## E-Rechnung

- XML: UN/CEFACT CII D16B, Guideline `urn:cen.eu:en16931:2017`, Typ 380 (Rechnung) oder 326 (Abschlagsrechnung)
- Verkäuferkennung BT-29 = Steuernummer (nötig für BR-CO-26, solange keine USt-IdNr. eingetragen ist)
- Leistungszeitraum als BillingSpecifiedPeriod, Abschläge als TotalPrepaidAmount
- PDF/A-3b mit sRGB-OutputIntent, eingebetteten Schriften, XMP mit Factur-X-Erweiterung, AFRelationship `Alternative`
- Prüfung: `test/validate.py` (XSD Factur-X 1.09, Schematron Factur-X EN16931 + CEN EN16931, PDF/A-Grundregeln). Einzige Meldung: Warnung wegen leerem `ApplicableHeaderTradeDelivery` (harmlos).
- Vollständige PDF/A-3b-Prüfung mit veraPDF (`scripts/verapdf.sh`, Docker-Image `ghcr.io/verapdf/cli`) läuft in GitHub Actions für die Musterrechnung und für die unter Windows erzeugte PDF. Stand 23.12.2026: 146 Regeln bestanden, 0 Fehler.

## E-Mail

`electron/mail.ps1` ruft `MAPISendMailW` (Fallback `MAPISendMail`, Fallback 32-Bit-PowerShell für 32-Bit-Outlook) mit `MAPI_DIALOG` auf → Entwurf im Standard-E-Mail-Programm. Funktioniert mit allen Programmen, die Simple MAPI können (Thunderbird, Outlook classic, eM Client …), nicht mit Webmail. Bei Fehler fällt die Oberfläche auf „Rechnung in die E-Mail ziehen“ zurück (natives `startDrag`).

## Build / Verteilung

- `npm run dist` → `dist/Rechnungstool-<version>.msi` (perMachine, Desktop-Verknüpfung „Rechnungen“ für alle Benutzer)
- UpgradeCode wird von electron-builder aus der `appId` abgeleitet → **appId nie ändern**, sonst kein automatisches Upgrade.
- GitHub Actions (`build.yml`): Linux-Tests inkl. veraPDF → Windows: MSI bauen, Upgrade-Test (letzte ältere Release-MSI installieren, Testdaten in `%APPDATA%\Rechnungstool`, Rechnungsordner und `C:\ProgramData\Rechnungstool` anlegen), neue MSI mit `msiexec /qn` darüber installieren, genau ein Apps-&-Features-Eintrag + Version prüfen, Testdaten unverändert, Apps-&-Features-Eintrag prüfen, `--smoke-test`, mail.ps1 Syntax + MAPI-Compile prüfen, deinstallieren → Release → unter Windows erzeugte PDF validieren (inkl. veraPDF).
- Release: bei Tag-Push `v*` wie bisher; bei Push auf `main` automatisch, wenn es für `v<version aus package.json>` noch kein Release gibt (Schritt „Prüfen, ob ein Release angelegt werden soll“, dann `softprops/action-gh-release` legt Tag + Release auf dem gebauten Commit an). Der so erzeugte Tag löst keinen zweiten Lauf aus (GITHUB_TOKEN).
- Release v1.0.0 am 22.12.2026 per Tag-Push angelegt.
- Verteilung über das eigene RMM-Portal (MSI hochladen, Testrechner, freigeben). Kein eingebauter Updater.
- Unsigniert: SmartScreen-Warnung nur beim manuellen Öffnen einer heruntergeladenen MSI, nicht bei Installation über den Agenten.

## Tests lokal

```bash
npm ci && npm test
node test/gen-sample.js out/Musterrechnung.pdf
pip install factur-x saxonche lxml pikepdf fonttools playwright && python -m playwright install chromium
git clone --depth 1 https://github.com/ConnectingEurope/eInvoicing-EN16931.git /tmp/en16931
EN16931_DIR=/tmp/en16931 python test/validate.py out/Musterrechnung.pdf
bash scripts/verapdf.sh out/Musterrechnung.pdf   # braucht Docker
node test/gen-docs.js out && python test/validate.py out/Stornorechnung.pdf
python test/ui/wizard_test.py && python test/ui/folder_moved_test.py && python test/ui/native_mock_test.py && python test/ui/features_test.py
# Windows-Konsole: vorher $env:PYTHONIOENCODING='utf-8' setzen (sonst Fehler bei ✔ in der Ausgabe)
```

## Offene Punkte / noch nicht auf echtem Windows erprobt

- Neue Funktionen (Angebote, Storno, Mahnungen, Export) am echten PC durchklicken, besonders „An den Steuerberater senden“ (ZIP per MAPI)
- Optional: DATEV-Buchungsstapel (EXTF), Verzugszinsen in Mahnungen, mehrere Rechnungen in einer Mahnung

- E-Mail-Entwurf mit Anhang in Thunderbird (MAPI) – muss am echten PC getestet werden
- Ziehen der Rechnung aus dem Programm in Thunderbird (Rückfall)
- Upgrade über das RMM-Portal (als SYSTEM) einmal echt erproben – technisch wird das Upgrade bei jedem Build in GitHub Actions geprüft
- Optional: Code-Signatur (Azure Artifact Signing nur für Organisationen in der EU)
- Optional: automatischer Upload der MSI ins Portal (nur mit Runner, der portal01 erreicht)
