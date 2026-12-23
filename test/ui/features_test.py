"""Oberflächentest der Erweiterungen: Angebot → Rechnung, Zahlungserinnerung/Mahnung, Stornorechnung,
Übersicht und Export für den Steuerberater (Browser-Modus, Ordner per Origin Private File System)."""
import asyncio, os, pathlib, base64, subprocess, time, sys, io, zipfile, datetime
from playwright.async_api import async_playwright

HERE = pathlib.Path(__file__).resolve()
DIST = HERE.parents[2] / 'dist-renderer'
OUT = HERE.parents[2] / 'out' / 'ui-features'; OUT.mkdir(parents=True, exist_ok=True)
for f in OUT.glob('*'): f.unlink()

MOCK = """
window.showDirectoryPicker = async () => {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle('Rechnungen', {create: true});
};
"""
READ_FILE = """async (path) => {
  let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('Rechnungen');
  const parts = path.split('/'); const name = parts.pop();
  for (const p of parts) d = await d.getDirectoryHandle(p);
  const b = new Uint8Array(await (await (await d.getFileHandle(name)).getFile()).arrayBuffer());
  let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}"""
LIST = """async () => {
  const out = [];
  async function walk(d, pre) { for await (const [n, h] of d.entries()) { if (h.kind === 'directory') await walk(h, pre + n + '/'); else out.push(pre + n); } }
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('Rechnungen'), '');
  return out.sort();
}"""
FAILS = []
def check(cond, msg):
    print(('OK   ' if cond else 'FEHL ') + msg)
    if not cond: FAILS.append(msg)

async def shot(pg, name):
    await pg.screenshot(path=str(OUT / name), full_page=True)

async def confirm(pg):
    await pg.wait_for_selector('.modal [data-a="1"]'); await pg.click('.modal [data-a="1"]')

async def main():
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8766', '--bind', '127.0.0.1', '-d', str(DIST)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    errors = []
    year = str(datetime.date.today().year)
    try:
        async with async_playwright() as p:
            br = await p.chromium.launch(executable_path=os.environ.get('CHROME_PATH') or None, args=['--no-sandbox'])
            ctx = await br.new_context(viewport={'width': 1366, 'height': 900}, locale='de-DE', accept_downloads=True)
            await ctx.add_init_script(MOCK)
            pg = await ctx.new_page()
            pg.on('console', lambda m: errors.append('console: ' + m.text) if m.type == 'error' else None)
            pg.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
            await pg.goto('http://127.0.0.1:8766/index.html')
            await pg.wait_for_selector('#pick'); await pg.click('#pick')
            await pg.wait_for_selector('#fImp')
            async with pg.expect_file_chooser() as fc:
                await pg.click('#fImp')
            await (await fc.value).set_files(str(HERE.parents[1] / 'fixtures' / 'muster-firmendaten.json'))
            await pg.wait_for_selector('#tOffer'); await shot(pg, '01_home.png')

            # ---- Leere Seiten: freundlicher Hinweis mit Knopf
            await pg.click('nav [data-v=offers]'); await pg.wait_for_selector('#olist [data-e=newoff]')
            check('Noch keine Angebote' in await pg.inner_text('#olist'), 'Leere Angebotsliste: Hinweis mit Knopf')
            await shot(pg, '01b_offers_empty.png')
            await pg.click('nav [data-v=reports]'); await pg.wait_for_selector('main [data-e=newinv]')
            check('bald Ihre Zahlen' in await pg.inner_text('main'), 'Leere Übersicht: Hinweis mit Knopf')
            await pg.click('nav [data-v=home]'); await pg.wait_for_selector('#tOffer')

            # ---- Angebot schreiben
            await pg.click('#tOffer'); await pg.wait_for_selector('.ccard'); await pg.click('.ccard')
            await pg.wait_for_selector('#vu')
            await pg.fill('#subj', 'Malerarbeiten Treppenhaus, Beispielweg 12')
            await shot(pg, '02_offer_step2.png')
            await pg.click('#next'); await pg.wait_for_selector('.kat')
            await pg.click('.kat:has-text("Arbeitszeit Maler")'); await pg.fill('.lcard:last-child [data-k=qty]', '16')
            await pg.click('#addFree'); await pg.fill('.lcard:last-child [data-k=name]', 'Treppenhaus streichen'); await pg.fill('.lcard:last-child [data-k=price]', '1800')
            await pg.click('#next'); await pg.wait_for_selector('#pv'); await pg.wait_for_timeout(1500)
            check(await pg.locator('[data-pp]').count() == 0, 'Angebot: kein Abschlags-Schritt')
            await shot(pg, '03_offer_step4.png')
            await pg.click('#finish'); await confirm(pg)
            await pg.wait_for_selector('.bigcheck')
            done = await pg.inner_text('.hero')
            check('Angebot A-1001' in done.replace('\n', ' '), 'Angebot A-1001 fertiggestellt')
            await shot(pg, '04_offer_done.png')
            await pg.click('#dHome'); await pg.wait_for_selector('#olist .irow')
            check('offen bis' in await pg.inner_text('#olist'), 'Angebotsliste: Status „offen bis …“')
            check((await pg.inner_text('nav [data-v=offers] .cnt')).strip() == '1', 'Leiste: Zähler für Angebot ohne Antwort')

            # ---- Angebot → Rechnung (Rechnungsdatum in der Vergangenheit, damit sie überfällig ist)
            await pg.click('#olist [data-a=toinv]'); await pg.wait_for_selector('#ps')
            check(await pg.locator('.toast').count() == 1, 'Hinweis-Meldung erscheint')
            await pg.click('.toast .tx')
            check(await pg.locator('.toast').count() == 0, 'Hinweis-Meldung lässt sich schließen')
            await pg.fill('#ps', year + '-10-01'); await pg.fill('#dt', year + '-10-02')
            await pg.click('#next'); await pg.wait_for_selector('.lcard')
            check(await pg.locator('#lines .lcard').count() == 2, 'Leistungen aus dem Angebot übernommen')
            await pg.click('#next'); await pg.wait_for_selector('#pv')
            await pg.click('#finish'); await confirm(pg); await pg.wait_for_selector('.bigcheck')
            st = await pg.evaluate('window.__rb.state')
            inv = [i for i in st['invoices'] if i['status'] == 'final'][0]
            check(inv['offerRef'] == 'A-1001' and 'Angebot Nr. A-1001' in inv['introText'], 'Rechnung verweist auf das Angebot')
            check(st['offers'][0].get('invoiceId') == inv['id'], 'Angebot als angenommen markiert')
            await pg.click('nav [data-v=offers]'); await pg.wait_for_selector('#olist .irow')
            check('angenommen → Rechnung ' + inv['number'] in await pg.inner_text('#olist'), 'Angebotsliste zeigt die Rechnung')
            await shot(pg, '05_offers.png')

            # ---- Mahnwesen
            await pg.click('nav [data-v=home]'); await pg.wait_for_selector('.orow')
            check('überfällig' in await pg.inner_text('.orow'), 'Startseite: Rechnung überfällig')
            check(await pg.locator('nav [data-v=offers] .cnt').count() == 0, 'Leiste: kein Angebotszähler mehr nach Annahme')
            check((await pg.inner_text('nav [data-v=invoices] .cnt.bad')).strip() == '1', 'Leiste: roter Zähler für überfällige Rechnung')
            await pg.click('nav [data-v=invoices]'); await pg.wait_for_selector('.irow')
            check(await pg.locator('.irow .btn.warnb[data-a=remind]').count() == 1, 'Rechnungsliste: Mahn-Knopf direkt sichtbar')
            await pg.click('nav [data-v=home]'); await pg.wait_for_selector('.orow')
            await shot(pg, '06_home_overdue.png')
            async def reminder_flow(title, opener):
                await opener()
                await pg.wait_for_selector('.modal [data-a="1"]')
                check(title in await pg.inner_text('.modal .box'), 'Dialog: ' + title)
                await pg.click('.modal [data-a="1"]')
                await pg.wait_for_selector('.modal [data-x=close]')
                check(title + ' erstellt' in await pg.inner_text('.modal .box'), title + ' erstellt')
                await shot(pg, '07_' + title.replace('. ', '_') + '.png')
                await pg.click('.modal [data-x=close]')
            await reminder_flow('Zahlungserinnerung', lambda: pg.click('.orow [data-a=remind]'))
            check(await pg.locator('.orow [data-a=remind]').count() == 0, 'Während der Mahnfrist kein Mahn-Knopf auf der Startseite')
            check('Frist bis' in await pg.inner_text('.orow'), 'Startseite zeigt die laufende Frist')
            await pg.click('nav [data-v=invoices]'); await pg.wait_for_selector('.irow')
            await pg.click('.irow details.more summary')
            check('1. Mahnung schreiben' in await pg.inner_text('.irow details.more'), 'Rechnungsliste: nächste Stufe von Hand möglich')
            await reminder_flow('1. Mahnung', lambda: pg.click('.irow [data-a=remind]'))
            check('1. Mahnung' in await pg.inner_text('.irow .tag'), 'Rechnungsliste zeigt den Mahnstand')

            # ---- Storno
            await pg.click('nav [data-v=invoices]'); await pg.wait_for_selector('.irow')
            await pg.click('.irow details.more summary'); await pg.click('.irow [data-a=storno]')
            await pg.wait_for_selector('.modal [data-a="1"]')
            check('Stornorechnung Nr.' in await pg.inner_text('.modal .box'), 'Storno-Dialog')
            await pg.click('.modal [data-a="1"]'); await pg.wait_for_selector('#dFix')
            await shot(pg, '08_storno_done.png')
            st = await pg.evaluate('window.__rb.state')
            sto = [i for i in st['invoices'] if i.get('type') == '381'][0]
            orig = [i for i in st['invoices'] if i['id'] == sto['refId']][0]
            check(orig['cancelled'] and orig['cancelledBy'] == sto['id'], 'Originalrechnung als storniert verknüpft')
            check(int(sto['number']) == int(inv['number']) + 1, 'Storno bekommt die nächste Rechnungsnummer')
            await pg.click('nav [data-v=home]'); await pg.wait_for_selector('main h1')
            check(await pg.locator('.orow').count() == 0, 'Stornierte Rechnung nicht mehr offen')
            await pg.click('nav [data-v=invoices]'); await pg.wait_for_selector('.irow.storno'); await shot(pg, '09_invoices.png')

            # ---- Übersicht und Export
            await pg.click('nav [data-v=reports]'); await pg.wait_for_selector('.kpis')
            kp = await pg.inner_text('.kpis')
            check('0,00 €' in kp.split('\n')[1], 'Umsatz nach Storno 0,00 €')
            await shot(pg, '10_reports.png')
            await pg.select_option('#ek', 'year'); await pg.select_option('#ey', year)
            await pg.click('#ex'); await pg.wait_for_selector('.okbox', timeout=30000)
            check('2 Belege' in await pg.inner_text('.okbox'), 'Export: 2 Belege')
            await shot(pg, '11_export.png')
            files = await pg.evaluate(LIST); print('Ordnerinhalt:', files)
            for want in ['Angebote/' + year + '/Angebot_A-1001_Musterbau.pdf', 'Export/Steuerberater_' + year + '.zip']:
                check(want in files, 'Datei vorhanden: ' + want)
            check(sum(1 for f in files if f.startswith('Mahnungen/')) == 2, 'Zwei Mahnschreiben gespeichert')
            check(any(f.startswith(year + '/Stornorechnung_') for f in files), 'Stornorechnung gespeichert')
            z = zipfile.ZipFile(io.BytesIO(base64.b64decode(await pg.evaluate(READ_FILE, 'Export/Steuerberater_' + year + '.zip'))))
            check(z.testzip() is None, 'ZIP lässt sich fehlerfrei lesen')
            names = z.namelist(); print('ZIP:', names)
            check(len([n for n in names if n.endswith('.pdf')]) == 2, 'ZIP enthält 2 PDFs')
            csv = z.read('Rechnungsliste_' + year + '.csv').decode('utf-8-sig')
            check(csv.count('\r\n') == 3 and 'Stornorechnung;' in csv, 'Rechnungsliste mit Rechnung und Storno')
            for n in names:
                if n.endswith('.pdf'): (OUT / pathlib.Path(n).name).write_bytes(z.read(n))
            for f in files:
                if f.startswith('Mahnungen/') or f.startswith('Angebote/'):
                    (OUT / pathlib.Path(f).name).write_bytes(base64.b64decode(await pg.evaluate(READ_FILE, f)))

            # ---- Einstellungen
            await pg.click('nav [data-v=settings]'); await pg.click('summary:has-text("Angebote, Mahnungen")')
            await pg.fill('[data-rf="1"]', '5,00')
            st = await pg.evaluate('window.__rb.state')
            check(st['company']['reminderFees'][1] == 5, 'Mahngebühr einstellbar')
            await shot(pg, '12_settings.png')
            await br.close()
    finally:
        srv.terminate()
    real = [e for e in errors if '404' not in e]
    print('JS-Fehler:', real or 'keine')
    if real or FAILS:
        print('FEHLGESCHLAGEN:', FAILS); sys.exit(1)
    print('ALLES OK')

asyncio.run(main())
