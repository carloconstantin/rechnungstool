// Baut die Oberfläche als eine einzige HTML-Datei (alle Skripte, Schriften, Logo eingebettet).
const fs = require('fs');
const path = require('path');
const R = p => path.join(__dirname, '..', p);
const b64 = p => fs.readFileSync(R(p)).toString('base64');
const nm = p => fs.readFileSync(require.resolve(p), 'utf8');

const assets = 'window.RBAssets={' + [
  ['reg', 'assets/fonts/LiberationSans-Regular.sub.ttf'],
  ['bold', 'assets/fonts/LiberationSans-Bold.sub.ttf'],
  ['gReg', 'assets/fonts/Gillius-Regular.sub.ttf'],
  ['gBold', 'assets/fonts/Gillius-Bold.sub.ttf'],
  ['icc', 'assets/sRGB.icc'],
].map(([k, p]) => k + ':"' + b64(p) + '"').join(',') + '};';

const version = require(R('package.json')).version;
const parts = {
  PDFLIB: nm('pdf-lib/dist/pdf-lib.min.js'),
  FONTKIT: nm('@pdf-lib/fontkit/dist/fontkit.umd.min.js'),
  ASSETS: assets + 'window.RBVersion=' + JSON.stringify(version) + ';',
  DEFAULTS: fs.readFileSync(R('src/renderer/defaults.js'), 'utf8'),
  CORE: fs.readFileSync(R('src/renderer/core.js'), 'utf8'),
  OFFICE: fs.readFileSync(R('src/renderer/office.js'), 'utf8'),
  APP: fs.readFileSync(R('src/renderer/app.js'), 'utf8'),
};
let html = fs.readFileSync(R('src/renderer/template.html'), 'utf8');
for (const [k, v] of Object.entries(parts)) {
  if (/<\/script/i.test(v)) throw new Error('</script in ' + k);
  const marker = '/*' + k + '*/';
  const i = html.indexOf(marker);
  if (i < 0) throw new Error('Marker fehlt: ' + marker);
  html = html.slice(0, i) + v + html.slice(i + marker.length);
}
fs.mkdirSync(R('dist-renderer'), { recursive: true });
fs.writeFileSync(R('dist-renderer/index.html'), html);
fs.copyFileSync(R('assets/drag.png'), R('dist-renderer/drag.png'));
console.log('dist-renderer/index.html', Math.round(html.length / 1024), 'KB, Version', version);
