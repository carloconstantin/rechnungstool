"""Testet die Oberfläche im Windows-Programm-Modus: window.native wird im Browser nachgebildet
(Dateien im Speicher), damit der Ablauf ohne Windows geprüft werden kann."""
import asyncio, os, pathlib, subprocess, sys, time, json
from playwright.async_api import async_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
DIST = ROOT / 'dist-renderer'
OUT = ROOT / 'out' / 'native'; OUT.mkdir(parents=True, exist_ok=True)

# Nachbildung der Electron-Brücke. Startzustand kommt aus window.__mockInit (per Test gesetzt).
MOCK = """
(() => {
  try { if (!window.localStorage || location.protocol !== 'http:') return; } catch (e) { return; }
  const st = JSON.parse(localStorage.getItem('__mock') || 'null') || { folder: '', files: {}, calls: [] };
  const persist = () => localStorage.setItem('__mock', JSON.stringify(st));
  const sug = 'C:\\\\Users\\\\Rainer\\\\Documents\\\\Rechnungen';
  const info = () => ({ version: '1.0.0', folder: st.folder, folderExists: !!st.folder && !st.gone, suggestion: sug,
    suggestionHasData: !!st.files[sug + '|Daten/Rechnungsprogramm-Daten.json'] });
  const key = r => st.folder + '|' + r;
  const enc = d => typeof d === 'string' ? d : '[' + d.length + ' Bytes]';
  window.__mock = st; window.__mockPersist = persist;
  window.native = {
    info: async () => info(),
    useFolder: async f => { st.folder = f; st.gone = false; persist(); return info(); },
    chooseFolder: async () => { st.folder = st.nextChoice || sug; st.gone = false; persist(); return info(); },
    write: async (r, d) => { if (st.gone) return { name: 'NotFoundError', code: 'ENOENT', message: 'weg' }; st.files[key(r)] = enc(d); persist(); return true; },
    read: async r => { const v = st.files[key(r)]; return v === undefined ? null : v; },
    exists: async r => !st.gone && st.files[key(r)] !== undefined,
    open: async r => { st.calls.push(['open', r]); persist(); return ''; },
    show: async r => { st.calls.push(['show', r]); persist(); return true; },
    mail: async m => { st.calls.push(['mail', m]); persist(); return st.mailCode == null ? 0 : st.mailCode; },
    mailTest: async () => { st.calls.push(['mailTest']); persist(); return 0; },
    drag: r => { st.calls.push(['drag', r]); persist(); },
  };
})();
"""

async def import_firma(pg):
    """Erststart: Firmendaten-Datei der fiktiven Musterfirma einlesen."""
    await pg.wait_for_selector('#fImp')
    async with pg.expect_file_chooser() as fc:
        await pg.click('#fImp')
    await (await fc.value).set_files(str(pathlib.Path(__file__).resolve().parents[1] / 'fixtures' / 'muster-firmendaten.json'))
    await pg.wait_for_selector('#tNew')

async def main():
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8768', '--bind', '127.0.0.1', '-d', str(DIST)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    errs, fails = [], []
    def check(cond, msg):
        print(('OK   ' if cond else 'FEHL ') + msg)
        if not cond: fails.append(msg)
    try:
        async with async_playwright() as p:
            br = await p.chromium.launch(executable_path=os.environ.get('CHROME_PATH') or None, args=['--no-sandbox'])
            ctx = await br.new_context(viewport={'width': 1366, 'height': 900}, locale='de-DE')
            await ctx.add_init_script(MOCK)
            pg = await ctx.new_page()
            pg.on('pageerror', lambda e: errs.append(str(e)))
            URL = 'http://127.0.0.1:8768/index.html'

            # 1) Erststart ohne vorhandene Daten -> Vorschlag "Dokumente\\Rechnungen"
            await pg.goto(URL); await pg.wait_for_selector('#useSug')
            await pg.screenshot(path=str(OUT / '1_erststart.png'))
            await pg.click('#useSug'); await pg.screenshot(path=str(OUT / '1b_firmendaten.png')); await import_firma(pg)
            st = await pg.evaluate('window.__mock')
            check(st['folder'].endswith('Rechnungen'), 'Ordner eingerichtet: ' + st['folder'])
            await pg.wait_for_timeout(800)
            st = await pg.evaluate('window.__mock')
            check(any(k.endswith('|Daten/Rechnungsprogramm-Daten.json') for k in st['files']), 'Daten im Ordner gespeichert')
            check('Gespeichert in C:' in await pg.inner_text('#status'), 'Status zeigt vollen Pfad')

            # 2) Rechnung schreiben
            await pg.click('nav [data-v=customers]'); await pg.click('.ccard'); await pg.fill('[data-k=email]', 'rechnung@musterbau.example'); await pg.click('[data-c=save]')
            await pg.click('nav [data-v=home]'); await pg.click('#tNew'); await pg.click('.ccard'); await pg.fill('#subj', 'Treppenhaus')
            await pg.click('#next'); await pg.click('.kat:has-text("Arbeitszeit Maler")'); await pg.fill('.lcard:last-child [data-k=qty]', '4')
            await pg.click('#next'); await pg.wait_for_selector('#pv'); await pg.click('#finish'); await pg.click('.modal [data-a="1"]')
            await pg.wait_for_selector('.bigcheck'); await pg.screenshot(path=str(OUT / '2_fertig.png'))
            st = await pg.evaluate('window.__mock')
            check(any(k.endswith('|2026/Rechnung_1001_Musterbau.pdf') for k in st['files']), 'PDF im Ordner 2026 gespeichert')
            check(await pg.locator('#dShow').count() == 1, 'Knopf „Im Ordner zeigen“ vorhanden')
            await pg.click('#dShow'); await pg.click('#dView'); await pg.wait_for_timeout(300)

            # 3) E-Mail: direkt über native.mail
            await pg.click('#dMail'); await pg.wait_for_timeout(800)
            st = await pg.evaluate('window.__mock')
            mails = [c for c in st['calls'] if c[0] == 'mail']
            check(len(mails) == 1 and mails[0][1]['rel'] == '2026/Rechnung_1001_Musterbau.pdf' and mails[0][1]['to'] == 'rechnung@musterbau.example', 'E-Mail mit Anhang angefordert: ' + json.dumps(mails[-1][1] if mails else None, ensure_ascii=False)[:160])
            check(['show', '2026/Rechnung_1001_Musterbau.pdf'] in st['calls'] and ['open', '2026/Rechnung_1001_Musterbau.pdf'] in st['calls'], 'Ansehen/Im Ordner zeigen rufen Windows auf')
            check(await pg.locator('#maildock').count() == 0, 'Kein Zieh-Kasten bei Erfolg')

            # 4) E-Mail-Programm meldet Fehler -> Rückfall auf Ziehen (nativ)
            await pg.evaluate('window.__mock.mailCode = 2; window.__mockPersist()')
            await pg.click('#dMail'); await pg.wait_for_selector('#maildock .dragfile')
            await pg.dispatch_event('#maildock .dragfile', 'dragstart')
            st = await pg.evaluate('window.__mock')
            check(['drag', '2026/Rechnung_1001_Musterbau.pdf'] in st['calls'], 'Rückfall: Datei wird nativ gezogen')
            await pg.screenshot(path=str(OUT / '3_rueckfall.png'))
            await pg.click('#maildock [data-m=close]')

            # 5) Ordner verschwindet -> Hinweis, neu wählen -> PDFs nachgespeichert
            await pg.evaluate("window.__mock.gone = true; window.__mock.nextChoice = 'D:\\\\Neu\\\\Rechnungen'; window.__mock.mailCode = 0; window.__mockPersist()")
            await pg.reload(); await pg.wait_for_selector('#pick')
            check('Wo ist der Rechnungsordner' in await pg.inner_text('main'), 'Hinweis „Ordner nicht gefunden“ beim Start')
            await pg.click('#pick'); await pg.wait_for_selector('#tNew'); await pg.wait_for_timeout(1500)
            st = await pg.evaluate('window.__mock')
            check('D:\\Neu\\Rechnungen|2026/Rechnung_1001_Musterbau.pdf' in st['files'], 'PDF im neuen Ordner nachgespeichert')

            # 6) Neuer PC: Browserspeicher leer, Ordner mit Daten vorhanden -> automatische Übernahme
            await pg.evaluate("""() => { const st = window.__mock; const sug = 'C:\\\\Users\\\\Rainer\\\\Documents\\\\Rechnungen';
                for (const k of Object.keys(st.files)) if (k.startsWith('D:')) st.files[sug + '|' + k.split('|')[1]] = st.files[k];
                st.folder = ''; window.__mockPersist(); localStorage.removeItem('rb-rechnungen-v1'); }""")
            await pg.reload(); await pg.wait_for_selector('#tNew')
            data = await pg.evaluate('window.__rb.state')
            check(len([i for i in data['invoices'] if i['status'] == 'final']) == 1 and data['company']['name'] == 'Muster Malerbetrieb GmbH', 'Vorhandene Rechnungen und Firmendaten automatisch übernommen')
            await pg.click('nav [data-v=settings]')
            check(await pg.locator('#mailTest').count() == 1 and await pg.locator('#mh').count() == 0, 'Einstellungen: E-Mail-Prüfung statt Zusatz')
            await pg.screenshot(path=str(OUT / '4_einstellungen.png'), full_page=True)
            await br.close()
    finally:
        srv.terminate()
    real = [e for e in errs if '404' not in e]
    print('JS-Fehler:', real or 'keine')
    if fails or real: sys.exit(1)

asyncio.run(main())
