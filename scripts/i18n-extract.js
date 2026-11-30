// Liste les textes passés à t('…') dans les vues et le code, et signale ceux qui n'ont pas encore de traduction anglaise.
// Usage : node scripts/i18n-extract.js [--missing]
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const files = [];
(function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) { if (!/node_modules|data|\.git/.test(f)) walk(p); } else if (/\.(ejs|js)$/.test(f) && !p.includes('scripts')) files.push(p); } })(root);
const keys = new Set();
const re = /\bt\(\s*'((?:[^'\\]|\\.)*)'/g;
for (const f of files) { const s = fs.readFileSync(f, 'utf8'); let m; while ((m = re.exec(s))) keys.add(m[1].replace(/\\'/g, "'")); }
// Libellés de statuts, catégories et SLA passés par variable
const W = fs.readFileSync(path.join(root, 'src/web.js'), 'utf8');
for (const m of W.matchAll(/\['([^']+)', '(?:blue|amber|violet|green|gray|red)'\]/g)) keys.add(m[1]);
for (const m of W.matchAll(/: '([^']+)'(?=[,}])/g)) if (/[A-Za-zÀ-ÿ]/.test(m[1]) && !/^(blue|amber|violet|green|gray|red)$/.test(m[1])) keys.add(m[1]);
const C = fs.readFileSync(path.join(root, 'src/catalog.js'), 'utf8');
for (const m of C.matchAll(/, '(?:forfait|mois|jour|heure|devis|poste|serveur)', '([^']*)'\]/g)) if (m[1]) keys.add(m[1]);
for (const junk of ['&amp;', '&gt;', '&lt;', '&quot;', '2-digit', 'lax', 'short']) keys.delete(junk);
const en = JSON.parse(fs.readFileSync(path.join(root, 'src/i18n/en.json'), 'utf8'));
const list = [...keys].sort();
const missing = list.filter((k) => !en[k]);
if (process.argv.includes('--missing')) console.log(JSON.stringify(missing, null, 1));
else console.log(`${list.length} textes, ${missing.length} sans traduction`);
