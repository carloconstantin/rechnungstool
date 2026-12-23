# Rechnungstool

Einfaches Rechnungsprogramm für Handwerksbetriebe mit **E-Rechnung (ZUGFeRD / Factur-X, Profil EN 16931)**.
Läuft als Windows-Programm (Electron), wird als **MSI** gebaut und kann per RMM verteilt werden.

Das Repo enthält **keine Betriebsdaten**. Firma, Bank, Logo, Briefbogen, Leistungskatalog und Kunden kommen aus einer
**Firmendaten-Datei** (siehe [docs/FIRMENDATEN.md](docs/FIRMENDATEN.md), Beispiel: [docs/beispiel-firmendaten.json](docs/beispiel-firmendaten.json)).

- Schritt-für-Schritt-Assistent: Kunde → Was & wann → Leistungen (Katalog) → Prüfen mit Vorschau → fertig
- PDF/A-3 im Briefbogen-Layout mit eingebetteter `factur-x.xml` (EN 16931), geprüft gegen XSD und Schematron
- Alles liegt in **einem Ordner** (Standard: `Dokumente\Rechnungen`): PDFs nach Jahr, Daten + tägliche Sicherung in `Daten\`
- „Per E-Mail senden“ öffnet im Standard-E-Mail-Programm (Thunderbird, Outlook …) einen Entwurf mit der Rechnung im Anhang (Simple MAPI)
- **Angebote** (Kostenvoranschläge) mit eigener Nummer (`A-1001` …) und Gültigkeit; mit einem Klick wird daraus die Rechnung
- **Stornorechnung** als echte E-Rechnung (Typ 381) mit Bezug auf die ursprüngliche Rechnung; danach „Korrigierte Rechnung schreiben“
- **Mahnwesen**: überfällige Rechnungen auf der Startseite, Zahlungserinnerung → 1. Mahnung → 2. Mahnung als Brief (PDF) mit Frist und optionaler Gebühr
- **Übersicht**: Umsatz pro Monat (Abschläge nicht doppelt, Stornos abgezogen), offene und überfällige Beträge, beste Kunden, Angebotsquote
- **Export für den Steuerberater**: Monat/Quartal/Jahr als ZIP mit allen E-Rechnungs-PDFs und Rechnungsliste (CSV für Excel), direkt per E-Mail

## Aufbau

| Pfad | Inhalt |
|---|---|
| `src/renderer/core.js` | Rechenkern, EN16931-XML (CII), PDF/A-3 mit Briefbogen (pdf-lib): Rechnung, Abschlag, Storno (E-Rechnung), Angebot, Mahnung (nur PDF/A) |
| `src/renderer/office.js` | Umsatzauswertung, offene Posten, Rechnungsliste (CSV), ZIP-Export |
| `src/renderer/app.js` | Oberfläche (Assistent, Listen, Kunden, Einstellungen); läuft als Programm (`window.native`) oder im Browser |
| `src/renderer/defaults.js` | Neutrale Startdaten, Fußzeile, Import/Export der Firmendaten-Datei |
| `src/renderer/template.html` | HTML/CSS; `scripts/build-renderer.js` bettet alles zu `dist-renderer/index.html` ein |
| `electron/main.js` | Hauptprozess: Ordner, Dateien, E-Mail, Ziehen, `--smoke-test` |
| `electron/files.js` | Dateizugriff ohne Electron (getestet), Pfade bleiben im Rechnungsordner |
| `electron/mail.ps1` | E-Mail-Entwurf mit Anhang über Simple MAPI (wird als Ressource mitgeliefert) |
| `test/` | Unit-Tests, Musterrechnung + Musterdokumente (`gen-docs.js`: Storno, Angebot, Mahnung), Validator, UI-Tests (Playwright) |
| `.github/workflows/build.yml` | Tests inkl. veraPDF → MSI auf Windows bauen → Upgrade von der letzten Version testen → still installieren → Selbsttest → deinstallieren → Release |

## Entwickeln

```bash
npm ci                      # unter Linux ggf. mit ELECTRON_SKIP_BINARY_DOWNLOAD=1
npm test                    # baut die Oberfläche und führt die Unit-Tests aus
npm run sample              # Musterrechnung nach out/
npm start                   # Programm starten (braucht Electron-Binary)
npm run dist                # MSI bauen (Windows)
```

Validierung und UI-Tests (Python): siehe `docs/UEBERGABE.md`.

## Neue Version veröffentlichen

1. Versionsnummer in `package.json` erhöhen (z. B. `1.0.1`), committen und auf `main` pushen.
2. GitHub Actions baut und testet. Gibt es für `v1.0.1` noch kein Release, legt der Workflow nach erfolgreichem Build Tag `v1.0.1` und das Release mit `Rechnungstool-1.0.1.msi` automatisch an. Weitere Pushes mit derselben Version erzeugen kein neues Release.
3. MSI im RMM-Portal als neue Version hochladen, auf Testrechner verteilen, dann freigeben.

Alternativ geht weiterhin der Weg von Hand: `git tag v1.0.1 && git push origin v1.0.1` (Tag muss zur Version in `package.json` passen).

Stille Installation: `msiexec /i Rechnungstool-1.0.1.msi /qn /norestart` (für alle Benutzer, ersetzt ältere Versionen automatisch).

## Lizenz

Alle Rechte vorbehalten, siehe [LICENSE](LICENSE). Mitgelieferte Schriften: Liberation Sans (SIL OFL 1.1), Gillius ADF (GPL mit Font-Ausnahme).
