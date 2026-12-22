import asyncio, os, pathlib, base64, subprocess, time, sys
from playwright.async_api import async_playwright

DIST = pathlib.Path(__file__).resolve().parents[2] / 'dist-renderer'
OUT = pathlib.Path(__file__).resolve().parents[2] / 'out' / 'ui'; OUT.mkdir(parents=True, exist_ok=True)
for f in OUT.glob('*'): f.unlink()

# Ordner-Auswahl durch Origin-Private-File-System simulieren
MOCK = """
window.showDirectoryPicker = async () => {
  const root = await navigator.storage.getDirectory();
  const d = await root.getDirectoryHandle('Rechnungen', {create: true});
  return d;
};
"""
READ_FILE = """async (path) => {
  let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('Rechnungen');
  const parts = path.split('/'); const name = parts.pop();
  for (const p of parts) d = await d.getDirectoryHandle(p);
  const f = await (await d.getFileHandle(name)).getFile();
  const b = new Uint8Array(await f.arrayBuffer());
  let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}"""
LIST = """async () => {
  const out = [];
  async function walk(d, pre) { for await (const [n, h] of d.entries()) { if (h.kind === 'directory') await walk(h, pre + n + '/'); else out.push(pre + n); } }
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('Rechnungen'), '');
  return out.sort();
}"""

async def shot(pg, name, full=True):
    await pg.screenshot(path=str(OUT / name), full_page=full)

async def import_firma(pg):
    """Erststart: Firmendaten-Datei der fiktiven Musterfirma einlesen."""
    await pg.wait_for_selector('#fImp')
    async with pg.expect_file_chooser() as fc:
        await pg.click('#fImp')
    await (await fc.value).set_files(str(pathlib.Path(__file__).resolve().parents[1] / 'fixtures' / 'muster-firmendaten.json'))
    await pg.wait_for_selector('#tNew')

async def main():
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8765', '--bind', '127.0.0.1', '-d', str(DIST)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    errors = []
    try:
        async with async_playwright() as p:
            br = await p.chromium.launch(executable_path=os.environ.get('CHROME_PATH') or None, args=['--no-sandbox'])
            ctx = await br.new_context(viewport={'width': 1366, 'height': 900}, locale='de-DE', accept_downloads=True)
            await ctx.add_init_script(MOCK)
            pg = await ctx.new_page()
            pg.on('console', lambda m: errors.append('console: ' + m.text) if m.type == 'error' else None)
            pg.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
            await pg.goto('http://127.0.0.1:8765/index.html')
            await pg.wait_for_selector('#pick'); await shot(pg, '01_setup.png', False)
            await pg.click('#pick'); await shot(pg, '01b_firma.png', False); await import_firma(pg); await shot(pg, '02_home.png', False)
            # Schritt 1
            await pg.click('#tNew'); await pg.wait_for_selector('.ccard'); await shot(pg, '03_step1.png', False)
            await pg.click('.ccard')
            # Schritt 2
            await pg.wait_for_selector('#subj')
            await pg.fill('#subj', 'Malerarbeiten Wohnung EG links, Beispielweg 12, Beispielstadt')
            await pg.fill('#ps', '2026-10-21'); await pg.fill('#pe', '2026-11-13'); await pg.fill('#dt', '2026-11-26')
            await pg.check('#hasOrder'); await pg.fill('#ord', 'A-2026-0123')
            await shot(pg, '04_step2.png', False)
            await pg.click('#next')
            # Schritt 3: zuerst ohne Leistungen weiter -> Fehlermeldung
            await pg.wait_for_selector('.kat')
            await pg.click('#next'); await pg.wait_for_selector('.errs')
            await pg.click('.kat:has-text("Arbeitszeit Maler")')
            await pg.fill('.lcard:last-child [data-k=qty]', '62')
            await pg.click('.kat:has-text("Decken und Wände streichen")')
            await pg.fill('.lcard:last-child [data-k=price]', '3420')
            await pg.click('.kat:has-text("Trockengerät")')
            await pg.fill('.lcard:last-child [data-k=qty]', '6'); await pg.click('.lcard:last-child [data-a=plus]')
            await pg.click('#addFree')
            await pg.fill('.lcard:last-child [data-k=name]', 'Heizkörper lackieren (6 Stück)')
            await pg.fill('.lcard:last-child [data-k=price]', '720')
            await pg.click('.lcard:last-child [data-a=desc]')
            await pg.fill('.lcard:last-child textarea', 'Abwaschen, anschleifen, grundieren, deckend weiß lackieren.')
            await pg.wait_for_timeout(300)
            await shot(pg, '05_step3.png', False)
            print('Schritt 3 Summe:', await pg.inner_text('#navsum'))
            await pg.click('#next')
            # Schritt 4
            await pg.wait_for_selector('#pv')
            await pg.click('[data-pp="1"]')
            await pg.fill('.pprow [data-k=label]', 'Abschlagsrechnung Nr. 4780')
            await pg.fill('.pprow [data-k=amount]', '4000')
            await pg.wait_for_timeout(2500)
            await shot(pg, '06_step4.png', False)
            print('Abschlag:', await pg.inner_text('#ppSum'))
            await pg.click('#finish'); await pg.wait_for_selector('.modal')
            print('Dialog:', (await pg.inner_text('.modal .box')).replace('\n', ' | '))
            await pg.click('.modal [data-a="1"]')
            await pg.wait_for_selector('.bigcheck'); await shot(pg, '07_done.png', False)
            print('Fertig-Seite:', (await pg.inner_text('.hero')).replace('\n', ' | ')[:240])
            await pg.click('#dMail'); await pg.wait_for_selector('#maildock .dragfile'); await shot(pg, '07b_mail.png', False)
            dt = await pg.evaluate_handle('new DataTransfer()')
            await pg.dispatch_event('.dragfile', 'dragstart', {'dataTransfer': dt})
            print('Drag-Daten:', (await pg.evaluate("d => d.getData('DownloadURL')", dt))[:70])
            await pg.click('#maildock [data-m=close]')
            files = await pg.evaluate(LIST); print('Ordnerinhalt:', files)
            pdfname = [f for f in files if f.endswith('.pdf')][0]
            (OUT / 'final.pdf').write_bytes(base64.b64decode(await pg.evaluate(READ_FILE, pdfname)))
            # Startseite: offen -> bezahlt
            await pg.click('#dHome'); await pg.wait_for_selector('.orow'); await shot(pg, '08_home_open.png', False)
            await pg.click('.orow [data-a=paid]'); await pg.wait_for_timeout(300)
            # angefangene Rechnung + Liste
            await pg.click('#tNew'); await pg.wait_for_selector('.ccard'); await pg.click('.ccard'); await pg.wait_for_selector('#subj')
            await pg.click('nav [data-v=invoices]'); await pg.wait_for_selector('.irow'); await shot(pg, '09_list.png', False)
            await pg.click('nav [data-v=customers]'); await pg.wait_for_selector('.ccard'); await pg.click('#n'); await shot(pg, '10_customers.png', False)
            await pg.click('nav [data-v=settings]'); await pg.click('summary:has-text("Leistungskatalog")'); await shot(pg, '11_settings.png', False)
            # Neu laden: Daten aus Ordner/Browser noch da?
            await pg.reload(); await pg.wait_for_timeout(800)
            st = await pg.evaluate('window.__rb.state')
            print('Nach Reload: Rechnungen', len(st['invoices']), '| nächste Nr.', st['company']['nextNumber'], '| Ansicht:', await pg.evaluate("document.querySelector('main h1') && document.querySelector('main h1').textContent"))
            # Daten aus dem Ordner laden, wenn Browserspeicher leer ist (neuer PC)
            await pg.evaluate("localStorage.clear()"); await pg.reload(); await pg.wait_for_timeout(800)
            st = await pg.evaluate('window.__rb.state')
            print('Nach Löschen des Browserspeichers: Rechnungen', len(st['invoices']), '| Kunden', len(st['customers']))
            await br.close()
    finally:
        srv.terminate()
    print('JS-Fehler:', errors or 'keine')
    if [e for e in errors if '404' not in e]: sys.exit(1)

asyncio.run(main())
