"""Prüft eine ZUGFeRD-PDF (Aufruf: python test/validate.py rechnung.pdf): XML gegen XSD + Schematron (Factur-X 1.09 EN16931 und CEN EN16931),
PDF/A-3-Grundregeln (Metadaten, OutputIntent, Fonts, AF, ID, Widths)."""
import sys, io, re
from lxml import etree
import pikepdf
from saxonche import PySaxonProcessor
from facturx import get_xml_from_pdf

import os, facturx
FX = os.path.join(os.path.dirname(facturx.__file__), 'xsd_and_schematron', 'facturx-en16931') + os.sep
# CEN-Schematron aus https://github.com/ConnectingEurope/eInvoicing-EN16931 (Pfad per Umgebungsvariable EN16931_DIR)
CEN = os.path.join(os.environ.get('EN16931_DIR', '/tmp/tools/en16931'), 'cii', 'xslt', 'EN16931-CII-validation.xslt')

pdf_path = sys.argv[1]
problems = []

# --- XML extrahieren
with open(pdf_path, 'rb') as f:
    fname, xml = get_xml_from_pdf(f, check_xsd=False)
print('Eingebettete Datei:', fname, len(xml), 'Bytes')
if fname != 'factur-x.xml':
    problems.append('Dateiname nicht factur-x.xml')

# --- XSD
schema = etree.XMLSchema(etree.parse(FX + 'Factur-X_EN16931.xsd'))
doc = etree.fromstring(xml)
if not schema.validate(doc):
    for e in schema.error_log:
        problems.append('XSD: ' + e.message)
else:
    print('XSD Factur-X 1.09 EN16931: OK')

# --- Schematron
with PySaxonProcessor(license=False) as proc:
    x = proc.new_xslt30_processor()
    src = proc.parse_xml(xml_text=xml.decode('utf-8'))
    for label, xsl in (('Factur-X EN16931', FX + 'FACTUR-X_EN16931.xslt'), ('CEN EN16931', CEN)):
        ex = x.compile_stylesheet(stylesheet_file=xsl)
        out = ex.transform_to_string(xdm_node=src)
        svrl = etree.fromstring(out.encode('utf-8'))
        ns = {'svrl': 'http://purl.oclc.org/dsdl/svrl'}
        fails = svrl.findall('.//svrl:failed-assert', ns)
        fatal = [f for f in fails if (f.get('flag') or 'fatal') != 'warning']
        warns = [f for f in fails if f.get('flag') == 'warning']
        print(f'Schematron {label}: {len(fatal)} Fehler, {len(warns)} Warnungen')
        for f in fails:
            t = ' '.join(''.join(f.itertext()).split())
            msg = f"{label} [{f.get('id')}] {f.get('flag')}: {t[:220]}"
            if f in warns: print('  Warnung:', msg)
            else: problems.append(msg)

# --- PDF/A-Grundprüfungen
pdf = pikepdf.open(pdf_path)
root = pdf.Root
meta = pdf.open_metadata()
part = meta.get('pdfaid:part'); conf = meta.get('pdfaid:conformance')
raw=root.Metadata.read_bytes().decode('utf-8'); fxl=re.findall(r'<fx:(\w+)>([^<]*)<', raw)
print('XMP pdfaid:', part, conf, '| fx:', fxl)
if ('ConformanceLevel','EN 16931') not in fxl: problems.append('fx:ConformanceLevel fehlt')
if part != '3' or conf != 'B': problems.append('XMP pdfaid fehlt/falsch')
if '/OutputIntents' not in root: problems.append('OutputIntent fehlt')
else:
    oi = root.OutputIntents[0]
    if str(oi.S) != '/GTS_PDFA1' or '/DestOutputProfile' not in oi: problems.append('OutputIntent unvollständig')
if '/ID' not in pdf.trailer: problems.append('Trailer /ID fehlt')
if '/AF' not in root: problems.append('/AF fehlt im Catalog')
else:
    fs = root.AF[0]
    print('AFRelationship:', fs.get('/AFRelationship'), '| Subtype:', fs.EF.F.get('/Subtype'))
    if str(fs.get('/AFRelationship')) not in ('/Alternative', '/Data', '/Source'): problems.append('AFRelationship ungültig')
    if '/Subtype' not in fs.EF.F: problems.append('EmbeddedFile ohne Subtype')
    if '/Params' not in fs.EF.F or '/ModDate' not in fs.EF.F.Params: problems.append('EmbeddedFile Params/ModDate fehlt')
if pdf.is_encrypted: problems.append('verschlüsselt')
# Info vs XMP
info = pdf.docinfo
def dec(v): return str(v)
for k, xk in (('/Title', 'dc:title'), ('/Author', 'dc:creator'), ('/Producer', 'pdf:Producer'), ('/Creator', 'xmp:CreatorTool')):
    iv = dec(info.get(k, '')); xv = meta.get(xk)
    if isinstance(xv, list): xv = xv[0] if xv else ''
    if xv is None: xv = ''
    if iv != str(xv): problems.append(f'Info {k} != XMP {xk}: {iv!r} vs {xv!r}')
# Fonts eingebettet + Widths
from fontTools.ttLib import TTFont
seen = set()
for pno, page in enumerate(pdf.pages):
    res = page.Resources
    for name, font in (res.get('/Font') or {}).items():
        if font.objgen in seen: continue
        seen.add(font.objgen)
        st = str(font.Subtype)
        if st == '/Type0':
            d = font.DescendantFonts[0]
            fd = d.FontDescriptor
            ff = fd.get('/FontFile2') or fd.get('/FontFile3') or fd.get('/FontFile')
            if ff is None: problems.append(f'Font {font.BaseFont} nicht eingebettet'); continue
            tt = TTFont(io.BytesIO(ff.read_bytes()))
            upm = tt['head'].unitsPerEm; hmtx = tt['hmtx'].metrics; order = tt.getGlyphOrder()
            W = list(d.get('/W', []))
            bad = 0; i = 0
            while i < len(W):
                start = int(W[i]); nxt = W[i + 1]
                if isinstance(nxt, pikepdf.Array):
                    for j, w in enumerate(nxt):
                        gid = start + j
                        if gid < len(order):
                            exp = hmtx[order[gid]][0] * 1000 / upm
                            if abs(float(w) - exp) > 1: bad += 1
                    i += 2
                else:
                    i += 3
            print(f'Font {font.BaseFont}: eingebettet, Widths-Abweichungen: {bad}, CIDToGIDMap={d.get("/CIDToGIDMap")}')
            if bad: problems.append(f'Font {font.BaseFont}: {bad} Widths weichen ab')
        else:
            fd = font.get('/FontDescriptor')
            if fd is None or not any(k in fd for k in ('/FontFile', '/FontFile2', '/FontFile3')):
                problems.append(f'Font {font.get("/BaseFont")} ({st}) nicht eingebettet')
# Transparenz/Bilder
for page in pdf.pages:
    for n, im in (page.Resources.get('/XObject') or {}).items():
        if '/SMask' in im: problems.append('Bild mit SMask (Transparenz)')
        if str(im.get('/ColorSpace')) not in ('/DeviceRGB', '/DeviceGray') and not isinstance(im.get('/ColorSpace'), pikepdf.Array):
            print('Bild-Farbraum:', im.get('/ColorSpace'))
with open(pdf_path, 'rb') as f:
    head = f.read(20)
print('Header:', head[:9], 'Binärkommentar ok:', all(b > 127 for b in head[10:14]))
if not all(b > 127 for b in head[10:14]): problems.append('Binärkommentar nach Header fehlt')

print()
if problems:
    print('PROBLEME:'); [print(' -', p) for p in problems]; sys.exit(1)
print('ALLES OK')
