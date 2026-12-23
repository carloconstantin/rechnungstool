# Firmendaten-Datei – so wird sie gebaut

Alles Betriebsspezifische steckt in **einer JSON-Datei** (UTF-8). Das Programm und dieses Repo enthalten keine Betriebsdaten.

- Vollständiges Beispiel einer fiktiven Firma: [beispiel-firmendaten.json](beispiel-firmendaten.json)
- Am einfachsten: Programm einmal von Hand einrichten und unter **Einstellungen › Firmendaten-Datei › „Firmendaten als Datei speichern“** exportieren. Die Datei ist dann garantiert gültig und kann als Vorlage dienen.

## Einlesen

| Weg | Wann |
|---|---|
| Erststart → „Firmendaten-Datei einlesen“ | Einrichtung von Hand |
| Einstellungen → Firmendaten-Datei → „Einlesen …“ | jederzeit, z. B. neue Preise, neues Logo |
| `C:\ProgramData\Rechnungstool\firmendaten.json` | Verteilung per RMM: wird beim Start automatisch übernommen, wenn noch keine Firmendaten vorhanden sind. Fehlen bei vorhandenen Daten mit **gleichem Firmennamen** Logo/Briefbogen, werden nur diese ergänzt. |

Beim Einlesen gilt:
- Alle Felder unter `company` werden übernommen (fehlende Felder bleiben, wie sie sind).
- `catalog` **ersetzt** den Leistungskatalog (nur wenn mindestens ein Eintrag enthalten ist).
- `customers` werden **ergänzt**; ein Kunde mit gleichem Namen und gleicher PLZ oder gleicher `id` wird nicht doppelt angelegt.
- `nextNumber` wird nie kleiner, wenn schon Rechnungen geschrieben wurden.
- Rechnungen werden **nie** über diese Datei übertragen (dafür gibt es die Datensicherung im Ordner `Daten`).

## Grundgerüst

```json
{
  "format": "rechnungstool-firmendaten",
  "version": 1,
  "created": "2026-12-22",
  "note": "frei wählbarer Hinweis",
  "company":   { … },
  "catalog":   [ … ],
  "customers": [ … ]
}
```

| Feld | Pflicht | Bedeutung |
|---|---|---|
| `format` | ja | immer genau `"rechnungstool-firmendaten"` – sonst lehnt das Programm die Datei ab |
| `version` | ja | `1` |
| `created`, `note` | nein | nur zur Information |
| `company` | ja | Firmenangaben, Bank, Briefbogen (siehe unten) |
| `catalog` | nein | Leistungen zum Antippen |
| `customers` | nein | Kunden |

## `company` – Firma, Bank, Briefbogen

| Feld | Typ | Pflicht* | Beispiel | Wirkung |
|---|---|---|---|---|
| `name` | Text | **ja** | `"Muster Malerbetrieb GmbH"` | Firmenname (Absenderzeile, E-Rechnung, Kopf) |
| `owner` | Text | nein | `"Max Mustermann"` | Inhaber, Fußzeile und Ansprechpartner in der E-Rechnung |
| `street` | Text | **ja** | `"Musterstraße 1"` | Anschrift |
| `zip` | Text | **ja** | `"12345"` | PLZ – als Text, damit führende Nullen bleiben |
| `city` | Text | **ja** | `"Musterstadt"` | Ort |
| `country` | Text | nein | `"DE"` | Ländercode nach ISO 3166 (2 Buchstaben), Standard `DE` |
| `phone`, `fax`, `mobile` | Text | nein | `"01234 567890"` | Fußzeile; `phone` auch in der E-Rechnung |
| `email` | Text | nein | `"info@firma.de"` | Fußzeile, E-Rechnung, Signatur der E-Mail |
| `taxNumber` | Text | **ja**, wenn keine `vatId` | `"12345/67890"` | Steuernummer |
| `vatId` | Text | **ja**, wenn keine `taxNumber` | `"DE123456789"` | USt-IdNr. – wenn vorhanden, unbedingt eintragen |
| `banks` | Liste | **ja** (1. Eintrag) | siehe unten | bis zu 2 Bankverbindungen; die **erste** wird in der E-Rechnung als Zahlungskonto angegeben |
| `paymentDays` | Zahl | nein | `14` | Standard-Zahlungsziel in Tagen |
| `nextNumber` | Text | nein | `"1001"` | nächste Rechnungsnummer (nur Ziffern → wird hochgezählt) |
| `closingText` | Text | nein | `"Vielen Dank …\n\nMit freundlichen Grüßen"` | Text am Ende jeder Rechnung; `\n` = neue Zeile |
| `nextOfferNumber` | Text | nein | `"A-1001"` | nächste Angebotsnummer (letzte Ziffernfolge wird hochgezählt) |
| `offerDays` | Zahl | nein | `30` | Angebot gültig (Tage) |
| `offerIntroText` / `offerClosingText` | Text | nein | | Text vor den Leistungen / am Ende eines Angebots |
| `reminderDays` | Zahl | nein | `7` | neue Zahlungsfrist in Mahnungen (Tage) |
| `reminderFees` | Liste aus 3 Zahlen | nein | `[0, 0, 0]` | Gebühr in Euro für Zahlungserinnerung, 1. und 2. Mahnung |
| `reminderTexts` | Liste aus 3 Texten | nein | | Mahntext je Stufe (nach „Sehr geehrte Damen und Herren,“) |
| `reminderClosingText` | Text | nein | `"Mit freundlichen Grüßen"` | Gruß unter Mahnungen |
| `accountantEmail` | Text | nein | | E-Mail des Steuerberaters für den Export |
| `header1`, `header2` | Text | nein | `"Malerarbeiten \| Tapezierarbeiten"` | Leistungszeilen oben links im Briefbogen, Einträge mit `\|` trennen |
| `barText` | Text | nein | `"Muster Malerbetrieb"` | senkrechter Text im Farbbalken rechts |
| `showBar` | `true` / `false` / `null` | nein | `true` | Farbbalken rechts; `null` = automatisch, sobald `barText` gesetzt ist |
| `workshop` | Text | nein | `"Lagerweg 3\n12345 Musterstadt"` | zweite Adresse in der Fußzeile |
| `workshopLabel` | Text | nein | `"Werkstatt:"` | Überschrift dafür |
| `colorPrimary` | Farbe | nein | `"#2F4A6D"` | Hauptfarbe (Überschriften, Balken oben, Schrift im Kopf) – Format `#RRGGBB` |
| `colorAccent` | Farbe | nein | `"#E0B12B"` | Akzentfarbe (Trennstriche, Balken unten) |
| `logo` | Text | nein | `"data:image/png;base64,iVBOR…"` | Logo als Data-URL (siehe unten); `null` = kein Logo, dann steht der Firmenname als Kopf |

\* „Pflicht“ heißt: ohne diese Angabe lässt sich keine Rechnung fertigstellen (das Programm meldet, was fehlt).

### Bankverbindung (`banks`)

```json
"banks": [
  { "name": "Musterbank", "iban": "DE02 1203 0000 0000 2020 51", "bic": "BYLADEM1001" },
  { "name": "", "iban": "", "bic": "" }
]
```

- IBAN mit oder ohne Leerzeichen. Sie wird beim Fertigstellen auf Gültigkeit (Prüfziffer) geprüft.
- BIC ist freiwillig, wird aber in Fußzeile und E-Rechnung angegeben, wenn vorhanden.
- Kontonummer/BLZ gibt es nicht mehr – nur IBAN.

### Logo als Data-URL

Das Logo steht direkt in der Datei als Text. Empfohlen: PNG ohne Transparenz, etwa 900 px breit, ungefähr quadratisch (es wird oben rechts auf max. 47 × 46 mm eingepasst). JPG geht auch.

Umwandeln unter Windows (PowerShell):

```powershell
$b = [Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\Pfad\logo.png"))
"data:image/png;base64,$b" | Set-Clipboard   # jetzt in die Datei bei "logo" einfügen
```

Unter Linux/macOS: `echo "data:image/png;base64,$(base64 -w0 logo.png)"` (macOS: `base64 -i logo.png`).

Einfacher: Logo im Programm unter Einstellungen › Briefbogen › „Logo ersetzen …“ wählen und danach die Firmendaten exportieren.

## `catalog` – Leistungen zum Antippen

```json
{ "id": "m1", "group": "Arbeit", "name": "Arbeitszeit Maler", "unit": "HUR", "price": 58, "desc": "" }
```

| Feld | Typ | Bedeutung |
|---|---|---|
| `id` | Text | eindeutige Kennung innerhalb der Datei (beliebig, z. B. `m1`, `m2` …) |
| `group` | Text | Überschrift im Katalog, z. B. `Arbeit`, `Material`, `Geräte` |
| `name` | Text | Bezeichnung, erscheint so auf der Rechnung |
| `unit` | Code | Einheit, siehe Tabelle |
| `price` | Zahl oder `""` | Einzelpreis **netto** in Euro mit Punkt als Dezimalzeichen (`1.9` = 1,90 €). `""` = Preis wird jedes Mal eingetragen (z. B. für Pauschalen) |
| `desc` | Text | optionale Beschreibung, erscheint klein unter der Leistung |

**Einheiten** (UN/ECE-Codes, so verlangt es die E-Rechnung):

| Code | Anzeige | Bedeutung |
|---|---|---|
| `HUR` | Std. | Stunde |
| `H87` | Stk. | Stück |
| `MTK` | m² | Quadratmeter |
| `MTR` | lfm | laufende Meter |
| `KGM` | kg | Kilogramm |
| `LTR` | l | Liter |
| `DAY` | Tag(e) | Tag |
| `LS` | psch. | pauschal |
| `C62` | Einh. | Einheit (allgemein) |

Alle Leistungen werden mit 19 % Mehrwertsteuer berechnet.

## `customers` – Kunden

```json
{ "id": "k1", "nr": "1001", "name": "Musterbau Wohnungsgesellschaft mbH", "addition": "z. Hd. Frau Meier",
  "street": "Beispielweg 5", "zip": "54321", "city": "Beispielstadt", "country": "DE",
  "email": "rechnung@musterbau.example", "vatId": "", "buyerRef": "" }
```

| Feld | Pflicht | Bedeutung |
|---|---|---|
| `id` | ja | eindeutige Kennung (beliebiger Text) |
| `nr` | nein | Kunden-Nr., erscheint auf der Rechnung |
| `name` | ja | Name oder Firma |
| `addition` | nein | Zusatzzeile in der Anschrift |
| `street`, `zip`, `city` | ja | Anschrift |
| `country` | nein | Ländercode, Standard `DE` |
| `email` | nein | wird beim Versand als Empfänger eingetragen |
| `vatId` | nein | USt-IdNr. des Kunden |
| `buyerRef` | nein | feste Referenz/Leitweg-ID, wird bei neuen Rechnungen vorbelegt (für Behörden: Leitweg-ID) |

## Checkliste vor dem Verteilen

- [ ] Datei ist UTF-8 und gültiges JSON (z. B. in VS Code öffnen – rote Markierungen = Fehler; keine Kommentare, keine Kommas am Ende von Listen)
- [ ] `"format": "rechnungstool-firmendaten"` und `"version": 1`
- [ ] Name, Anschrift, Steuernummer oder USt-IdNr., erste IBAN vorhanden
- [ ] Preise mit **Punkt** als Dezimalzeichen, ohne €-Zeichen
- [ ] Einheiten nur aus der Tabelle oben
- [ ] Einmal im Programm einlesen und unter Einstellungen › Briefbogen › „Probeseite ansehen“ prüfen

## Verteilung per RMM

1. MSI installieren (`msiexec /i Rechnungstool-x.y.z.msi /qn /norestart`).
2. Firmendaten-Datei nach `C:\ProgramData\Rechnungstool\firmendaten.json` kopieren (z. B. als ZIP-Paket mit `install.ps1`):
   ```powershell
   New-Item -ItemType Directory -Force "$env:ProgramData\Rechnungstool" | Out-Null
   Copy-Item "$PSScriptRoot\firmendaten.json" "$env:ProgramData\Rechnungstool\firmendaten.json" -Force
   ```
3. Beim nächsten Start übernimmt das Programm die Daten automatisch.

**Vertraulich:** Die Firmendaten-Datei enthält Bankverbindung und Steuernummer – nicht ins Repo legen (`.gitignore` schließt `firmendaten*.json` aus).
