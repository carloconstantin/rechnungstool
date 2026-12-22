import asyncio, os, pathlib, subprocess, sys, time
from playwright.async_api import async_playwright
DIST = pathlib.Path(__file__).resolve().parents[2] / 'dist-renderer'; OUT = pathlib.Path(__file__).resolve().parents[2] / 'out' / 'move'; OUT.mkdir(parents=True, exist_ok=True)
# Picker liefert den Ordner, dessen Name in window.__pickName steht (Standard: Rechnungen)
MOCK = """window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(localStorage.getItem('__pick') || 'Rechnungen', {create: true});"""
LIST = """async (name) => { const out = []; async function walk(d, pre) { for await (const [n, h] of d.entries()) { if (h.kind === 'directory') await walk(h, pre + n + '/'); else out.push(pre + n); } }
  try { await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(name), ''); } catch (e) { return 'FEHLT'; } return out.sort(); }"""
MOVE = """async () => { // Ordner "verschieben": Inhalt nach "Rechnungen_neu" kopieren, Original löschen
  const root = await navigator.storage.getDirectory();
  async function copy(src, dst) { for await (const [n, h] of src.entries()) { if (h.kind === 'directory') await copy(h, await dst.getDirectoryHandle(n, {create: true})); else { const f = await h.getFile(); const w = await (await dst.getFileHandle(n, {create: true})).createWritable(); await w.write(await f.arrayBuffer()); await w.close(); } } }
  await copy(await root.getDirectoryHandle('Rechnungen'), await root.getDirectoryHandle('Rechnungen_neu', {create: true}));
  await root.removeEntry('Rechnungen', {recursive: true});
  localStorage.setItem('__pick', 'Rechnungen_neu');
}"""
async def import_firma(pg):
    """Erststart: Firmendaten-Datei der fiktiven Musterfirma einlesen."""
    await pg.wait_for_selector('#fImp')
    async with pg.expect_file_chooser() as fc:
        await pg.click('#fImp')
    await (await fc.value).set_files(str(pathlib.Path(__file__).resolve().parents[1] / 'fixtures' / 'muster-firmendaten.json'))
    await pg.wait_for_selector('#tNew')

async def main():
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8766', '--bind', '127.0.0.1', '-d', str(DIST)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
    errs = []
    try:
        async with async_playwright() as p:
            br = await p.chromium.launch(executable_path=os.environ.get('CHROME_PATH') or None, args=['--no-sandbox'])
            ctx = await br.new_context(viewport={'width': 1366, 'height': 900}); await ctx.add_init_script(MOCK)
            pg = await ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto('http://127.0.0.1:8766/index.html')
            await pg.click('#pick'); await import_firma(pg)
            await pg.click('#tNew'); await pg.click('.ccard'); await pg.fill('#subj', 'Test')
            await pg.click('#next'); await pg.click('.kat:has-text("Arbeitszeit Maler")'); await pg.fill('.lcard:last-child [data-k=qty]', '3')
            await pg.click('#next'); await pg.wait_for_selector('#pv'); await pg.click('#finish'); await pg.click('.modal [data-a="1"]')
            await pg.wait_for_selector('#dHome'); await pg.click('#dHome')
            print('Vorher:', await pg.evaluate(LIST, 'Rechnungen'))
            await pg.evaluate(MOVE)
            # weiterarbeiten: als bezahlt markieren, Kunden ändern -> mehrere Speichervorgänge
            await pg.click('.orow [data-a=paid]'); await pg.wait_for_timeout(1200)
            await pg.click('nav [data-v=settings]'); await pg.click('summary:has-text("Firma")'); await pg.fill('[data-k=phone]', '0 75 02/94 15 64 '); await pg.wait_for_timeout(1200)
            await pg.fill('[data-k=phone]', '0 75 02/94 15 64'); await pg.wait_for_timeout(1200)
            print('Fehlermeldungen sichtbar:', await pg.locator('.toast.bad').count(), '| Status:', await pg.inner_text('#status'))
            await pg.screenshot(path=str(OUT / '1_lost_inapp.png'))
            # Neu laden -> Hinweis-Seite
            await pg.reload(); await pg.wait_for_timeout(1000)
            print('Nach Neuladen:', await pg.inner_text('main h1'))
            await pg.screenshot(path=str(OUT / '2_setup_lost.png'))
            await pg.click('#pick'); await pg.wait_for_selector('#tNew'); await pg.wait_for_timeout(1500)
            print('Nach Neuauswahl Status:', await pg.inner_text('#status'))
            print('Neuer Ordner:', await pg.evaluate(LIST, 'Rechnungen_neu'))
            st = await pg.evaluate("JSON.parse(localStorage.getItem('rb-rechnungen-v1'))")
            inv = [i for i in st['invoices'] if i['status'] == 'final'][0]
            print('Rechnung bezahlt-Vermerk erhalten:', bool(inv.get('paidAt')), '| Telefon:', st['company']['phone'])
            # Fall 2: verschwindet während das Programm offen ist, dann Klick auf Status-Knopf
            await pg.evaluate("""async () => { const root = await navigator.storage.getDirectory(); await root.removeEntry('Rechnungen_neu', {recursive: true}); localStorage.setItem('__pick', 'Rechnungen_neu2'); }""")
            await pg.click('nav [data-v=customers]'); await pg.click('#n'); await pg.fill('[data-k=name]', 'Familie Test'); await pg.fill('[data-k=street]', 'Weg 1'); await pg.fill('[data-k=zip]', '12345'); await pg.fill('[data-k=city]', 'Musterstadt'); await pg.click('[data-c=save]'); await pg.wait_for_timeout(1200)
            print('Status nach Verschwinden:', await pg.inner_text('#status'))
            await pg.click('#reconBtn'); await pg.wait_for_timeout(1500)
            print('Nach Klick auf Status-Knopf:', await pg.inner_text('#status'), '|', await pg.evaluate(LIST, 'Rechnungen_neu2'))
            await br.close()
    finally:
        srv.terminate()
    print('JS-Fehler:', errs or 'keine')
    if [e for e in errs if '404' not in e]: sys.exit(1)
asyncio.run(main())
