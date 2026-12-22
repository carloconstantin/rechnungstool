# Firmendaten-Datei

Alles Betriebsspezifische steckt in **einer JSON-Datei**. Das Programm selbst (und dieses Repo) enthält keine Betriebsdaten.

## Einlesen

| Weg | Wann |
|---|---|
| Erststart → „Firmendaten-Datei einlesen“ | Einrichtung von Hand |
| Einstellungen → Firmendaten-Datei → „Einlesen …“ | jederzeit, z. B. neue Preise, neues Logo |
| `C:\ProgramData\Rechnungstool\firmendaten.json` | Verteilung per RMM: wird beim ersten Start automatisch übernommen, wenn noch keine Firmendaten vorhanden sind. Fehlen bei vorhandenen Daten mit gleichem Firmennamen Logo/Briefbogen, werden diese ergänzt. |

Beim Einlesen gilt:
- Firmenangaben werden überschrieben, der Leistungskatalog ersetzt.
- Kunden werden ergänzt (gleicher Name + PLZ = schon vorhanden).
- Die Rechnungsnummer wird nie zurückgesetzt, wenn schon Rechnungen geschrieben wurden.

„Firmendaten als Datei speichern“ erzeugt dieselbe Datei aus dem aktuellen Stand (z. B. für einen zweiten PC).

## Aufbau

```json
{
  "format": "rechnungstool-firmendaten",
  "version": 1,
  "company": {
    "name": "Muster Malerbetrieb GmbH", "owner": "Max Mustermann",
    "street": "Musterstraße 1", "zip": "12345", "city": "Musterstadt", "country": "DE",
    "phone": "", "fax": "", "mobile": "", "email": "",
    "taxNumber": "12345/67890", "vatId": "",
    "banks": [{ "name": "Musterbank", "iban": "DE02 1203 0000 0000 2020 51", "bic": "BYLADEM1001" }],
    "header1": "Malerarbeiten | Tapezierarbeiten", "header2": "",
    "barText": "Muster Malerbetrieb", "showBar": true,
    "workshop": "Lagerweg 3\n12345 Musterstadt", "workshopLabel": "Werkstatt:",
    "paymentDays": 14, "nextNumber": "1001",
    "closingText": "Vielen Dank für Ihren Auftrag.\n\nMit freundlichen Grüßen",
    "colorPrimary": "#2F4A6D", "colorAccent": "#E0B12B",
    "logo": "data:image/png;base64,…"
  },
  "catalog": [ { "id": "m1", "group": "Arbeit", "name": "Arbeitszeit", "unit": "HUR", "price": 58, "desc": "" } ],
  "customers": [ { "id": "k1", "nr": "1001", "name": "…", "street": "…", "zip": "…", "city": "…", "country": "DE", "email": "" } ]
}
```

Einheiten (`unit`): `HUR` Stunde, `H87` Stück, `MTK` m², `MTR` lfm, `KGM` kg, `LTR` Liter, `DAY` Tag, `LS` pauschal, `C62` Einheit.

Pflicht für gültige E-Rechnungen: Name, Anschrift, Steuernummer **oder** USt-IdNr., erste Bankverbindung mit gültiger IBAN.

Vollständiges Beispiel: [beispiel-firmendaten.json](beispiel-firmendaten.json) (fiktive Firma).

## Verteilung per RMM

1. MSI installieren (`msiexec /i Rechnungstool-x.y.z.msi /qn /norestart`).
2. Firmendaten-Datei nach `C:\ProgramData\Rechnungstool\firmendaten.json` kopieren (z. B. als ZIP-Paket mit `install.ps1`).
3. Beim ersten Start übernimmt das Programm die Daten automatisch.

Die Firmendaten-Datei enthält vertrauliche Angaben (Bank, Steuernummer) – nicht ins Repo legen.
