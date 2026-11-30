'use strict';
/* Test de bout en bout : démarre une instance vierge, parcourt les parcours client et équipe, vérifie les protections.
   Usage : npm test */
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'feroceops-test-'));
const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://localhost:${PORT}`;
const env = { ...process.env, DATA_DIR: DATA, PORT: String(PORT), ADMIN_EMAIL: 'admin@test.local', ADMIN_PASSWORD: 'Admin-Test-2026!x', NODE_ENV: 'test', SMTP_HOST: '', REMOTE_HOST: 'remote.test.local', REMOTE_KEY: 'OeVuKk5nlHiXp+APNn0Y3pC1Iwpwn44JGqrQCsWqmBw=' };
const root = path.join(__dirname, '..');

class Client {
  constructor() { this.jar = {}; }
  cookie() { return Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '); }
  store(res) { for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (v === '' || /Expires=Thu, 01 Jan 1970/i.test(c)) delete this.jar[k]; else this.jar[k] = v; } }
  async get(p) { const r = await fetch(BASE + p, { headers: { cookie: this.cookie() }, redirect: 'manual' }); this.store(r); const body = await r.text(); this.last = body; return { status: r.status, body, location: r.headers.get('location') }; }
  csrf(html = this.last) { const m = /name="_csrf" value="([^"]+)"/.exec(html); return m && m[1]; }
  async post(p, data, { csrf = true, from } = {}) {
    if (from) await this.get(from);
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(data)) for (const x of [].concat(v)) body.append(k, x);
    if (csrf) body.set('_csrf', this.csrf());
    const r = await fetch(BASE + p, { method: 'POST', body, headers: { cookie: this.cookie(), 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
    this.store(r); const text = await r.text(); this.last = text;
    return { status: r.status, body: text, location: r.headers.get('location') };
  }
  async upload(p, fields, files, from) {
    await this.get(from);
    const fd = new FormData();
    fd.set('_csrf', this.csrf());
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    for (const f of files) fd.append('files', new Blob([f.data]), f.name);
    const r = await fetch(BASE + p, { method: 'POST', body: fd, headers: { cookie: this.cookie() }, redirect: 'manual' });
    this.store(r); return { status: r.status, location: r.headers.get('location'), body: await r.text() };
  }
}

let ok = 0;
const step = (name) => { ok++; console.log(`  ✓ ${name}`); };

(async () => {
  execFileSync('node', ['src/seed.js', '--demo'], { cwd: root, env, stdio: 'ignore' });
  const srv = spawn('node', ['src/server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  const { verifyTotp } = require('../src/security'); // eslint-disable-line no-unused-vars
  try {
    /* ---------- Site public ---------- */
    const anon = new Client();
    for (const p of ['/', '/services', '/services/pentest', '/services?categorie=cyber&devise=XAF', '/comment-ca-marche', '/securite', '/contact', '/conditions', '/sitemap.xml', '/robots.txt']) assert.strictEqual((await anon.get(p)).status, 200, p);
    step('pages publiques');
    assert.match((await anon.get('/services?devise=XAF')).body, /FCFA/);
    step('prix convertis en FCFA');
    assert.strictEqual((await anon.post('/contact', { name: 'Paul', email: 'paul@exemple.cm', message: 'Besoin d\'un audit de notre réseau' }, { from: '/contact' })).status, 200);
    step('formulaire de devis public');
    assert.strictEqual((await anon.post('/contact', { name: 'X', email: 'x@y.fr', message: 'aaaaaaaaaaaa' }, { csrf: false })).status, 403);
    step('POST sans jeton CSRF refusé');
    assert.strictEqual((await anon.get('/espace')).status, 302);
    step('espace client protégé');

    /* ---------- Inscription ---------- */
    const neo = new Client();
    let r = await neo.post('/inscription', { company: 'Dakar Data SARL', country: 'SN', name: 'Awa Diop', email: 'awa@dakardata.sn', password: 'court', password2: 'court', terms: '1' }, { from: '/inscription' });
    assert.strictEqual(r.status, 400);
    r = await neo.post('/inscription', { company: 'Dakar Data SARL', country: 'SN', name: 'Awa Diop', email: 'awa@dakardata.sn', password: 'Tres-Solide-2026', password2: 'Tres-Solide-2026', terms: '1' }, { from: '/inscription' });
    assert.strictEqual(r.location, '/espace');
    assert.match((await neo.get('/espace/catalogue')).body, /FCFA/);
    step('inscription Sénégal → devise XOF');

    /* ---------- Parcours client ---------- */
    const cli = new Client();
    r = await cli.post('/connexion', { email: 'demo@client.test', password: 'Demo-Client-2026!' }, { from: '/connexion' });
    assert.strictEqual(r.location, '/espace');
    for (const p of ['/espace', '/espace/catalogue', '/espace/demandes', '/espace/tickets', '/espace/tickets/nouveau', '/espace/devis', '/espace/factures', '/espace/parc', '/espace/documents', '/espace/equipe', '/compte/securite', '/espace/demandes/nouvelle?service=pentest']) {
      const x = await cli.get(p); assert.strictEqual(x.status, 200, `${p} → ${x.status}\n${x.body.slice(0, 400)}`);
    }
    step('toutes les pages de l\'espace client');
    const secret = Buffer.from('mot de passe routeur : Ne-Pas-Divulguer-42');
    r = await cli.upload('/espace/documents', { folder: 'acces' }, [{ name: 'acces-routeur.txt', data: secret }], '/espace/documents');
    assert.strictEqual(r.status, 302);
    const files = fs.readdirSync(path.join(DATA, 'files'));
    assert.ok(files.length >= 1);
    for (const f of files) assert.ok(!fs.readFileSync(path.join(DATA, 'files', f)).includes(secret), 'fichier stocké en clair !');
    step('document chiffré au repos');
    const docId = /\/espace\/documents\/(\d+)"/.exec((await cli.get('/espace/documents')).body)[1];
    const dl = await fetch(`${BASE}/espace/documents/${docId}`, { headers: { cookie: cli.cookie() } });
    assert.strictEqual(dl.headers.get('content-disposition').startsWith('attachment'), true);
    assert.deepStrictEqual(Buffer.from(await dl.arrayBuffer()), secret);
    step('téléchargement déchiffré, en pièce jointe');
    assert.strictEqual((await neo.get(`/espace/documents/${docId}`)).status, 404);
    step('isolation : un autre client ne voit pas le document');
    r = await cli.upload('/espace/documents', { folder: 'general' }, [{ name: 'virus.exe', data: Buffer.from('MZ') }], '/espace/documents');
    assert.strictEqual(r.status, 400);
    step('extension dangereuse refusée');
    r = await cli.upload('/espace/demandes', { service_id: '6', title: 'Pentest du portail clients', details: 'Test d\'intrusion de notre portail web avant mise en production.', priority: 'haute' }, [{ name: 'perimetre.txt', data: Buffer.from('portail.kribi.cm') }], '/espace/demandes/nouvelle');
    assert.match(r.location, /^\/espace\/demandes\/\d+$/);
    const reqId = r.location.split('/').pop();
    assert.match((await cli.get(r.location)).body, /perimetre\.txt/);
    step('commande d\'un service avec pièce jointe');
    r = await cli.upload('/espace/tickets', { subject: 'VPN inaccessible', body: 'Les commerciaux ne peuvent plus se connecter au VPN depuis ce matin.', priority: 'critique', category: 'incident' }, [], '/espace/tickets/nouveau');
    assert.match(r.location, /^\/espace\/tickets\/\d+$/);
    const tkId = r.location.split('/').pop();
    step('ouverture d\'un ticket critique');
    assert.strictEqual((await cli.get('/console')).status, 404);
    step('console invisible pour un client (404)');

    /* ---------- Équipe : 2FA obligatoire ---------- */
    const adm = new Client();
    r = await adm.post('/connexion', { email: 'admin@test.local', password: 'Admin-Test-2026!x' }, { from: '/connexion' });
    assert.strictEqual(r.location, '/console');
    r = await adm.get('/console');
    assert.strictEqual(r.location, '/compte/securite');
    step('console bloquée tant que la 2FA n\'est pas activée');
    const page = (await adm.get('/compte/securite')).body;
    const key = /class="secret">([A-Z2-7 ]+)</.exec(page)[1].replace(/ /g, '');
    const totp = () => { const crypto = require('crypto'); const B = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, val = 0; const out = []; for (const c of key) { val = (val << 5) | B.indexOf(c); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
      const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000))); const h = crypto.createHmac('sha1', Buffer.from(out)).update(b).digest(); const o = h[h.length - 1] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0'); };
    assert.strictEqual((await adm.post('/compte/2fa/activer', { code: '000000' })).location, '/compte/securite');
    await adm.post('/compte/2fa/activer', { code: totp() }, { from: '/compte/securite' });
    assert.strictEqual((await adm.get('/console')).status, 200);
    step('activation de la double authentification');
    await adm.post('/deconnexion', {}, { from: '/console' });
    r = await adm.post('/connexion', { email: 'admin@test.local', password: 'Admin-Test-2026!x' }, { from: '/connexion' });
    assert.strictEqual(r.location, '/connexion/2fa');
    assert.strictEqual((await adm.get('/console')).location, '/connexion/2fa');
    r = await adm.post('/connexion/2fa', { code: totp() }, { from: '/connexion/2fa' });
    assert.strictEqual(r.location, '/console');
    step('connexion en deux étapes');
    for (const p of ['/console', '/console/demandes', `/console/demandes/${reqId}`, '/console/tickets', `/console/tickets/${tkId}`, '/console/devis', `/console/devis/nouveau?demande=${reqId}`, '/console/factures', '/console/factures/nouvelle?client=1', '/console/clients', '/console/clients/1', '/console/prospects', '/console/catalogue', '/console/catalogue/1', '/console/catalogue/nouveau', '/console/equipe', '/console/journal']) {
      const x = await adm.get(p); assert.strictEqual(x.status, 200, `${p} → ${x.status}\n${x.body.slice(0, 600)}`);
    }
    step('toutes les pages de la console');

    /* ---------- Cycle commercial complet ---------- */
    r = await adm.upload(`/console/tickets/${tkId}/messages`, { body: 'Nous redémarrons le service VPN, merci de réessayer dans 5 minutes.', then: 'en_attente' }, [], `/console/tickets/${tkId}`);
    assert.strictEqual(r.status, 302);
    await adm.upload(`/console/tickets/${tkId}/messages`, { body: 'Cause : certificat expiré.', internal: '1' }, [], `/console/tickets/${tkId}`);
    const tkPage = (await cli.get(`/espace/tickets/${tkId}`)).body;
    assert.match(tkPage, /redémarrons le service VPN/);
    assert.doesNotMatch(tkPage, /certificat expiré/);
    step('réponse technicien visible, note interne masquée au client');
    r = await adm.post('/console/devis', { org_id: '1', request_id: reqId, title: 'Test d\'intrusion portail', tax_rate: '19,25', valid_until: '2099-12-31', item_label: ['Pentest applicatif (3 jours)', 'Rapport et restitution'], item_qty: ['3', '1'], item_unit: ['650000', '250000'], notes: '50 % à la commande', send: '1' }, { from: `/console/devis/nouveau?demande=${reqId}` });
    const quoteId = r.location.split('/').pop();
    assert.match((await adm.get(r.location)).body, /2.623.500/);
    step('devis créé et envoyé (calcul des totaux et taxes)');
    r = await cli.post(`/espace/devis/${quoteId}/decision`, { decision: 'accepter' }, { from: `/espace/devis/${quoteId}` });
    assert.strictEqual(r.location, `/espace/devis/${quoteId}`); // « bon pour accord » non coché
    r = await cli.post(`/espace/devis/${quoteId}/decision`, { decision: 'accepter', bon_pour_accord: '1' }, { from: `/espace/devis/${quoteId}` });
    assert.match(r.location, /^\/espace\/factures\/\d+$/);
    const invId = r.location.split('/').pop();
    assert.match((await cli.get(r.location)).body, /Virement bancaire/);
    step('devis accepté en ligne → facture générée');
    r = await adm.post(`/console/factures/${invId}/encaisser`, { method: 'virement', ref: 'VIR-123' }, { from: `/console/factures/${invId}` });
    assert.match((await cli.get(`/espace/factures/${invId}`)).body, /Payée/);
    step('encaissement enregistré, visible par le client');
    r = await adm.post('/console/clients/1/contrats', { label: 'Supervision', monthly: '32 000' }, { from: '/console/clients/1' });
    assert.match((await cli.get('/espace/parc')).body, /Supervision/);
    step('contrat ajouté au client');
    assert.match((await adm.get('/console/journal')).body, /devis\.accepte/);
    step('journal d\'audit alimenté');

    /* ---------- Prise en main à distance ---------- */
    const ps1 = await anon.get('/prise-en-main/windows.ps1');
    assert.match(ps1.body, /rustdesk-host=remote\.test\.local,key=OeVuKk5nlHiXp\+APNn0Y3pC1Iwpwn44JGqrQCsWqmBw=,\.exe/);
    assert.match((await anon.get('/prise-en-main/linux.sh')).body, /rustdesk --config/);
    step('lanceurs préconfigurés Windows / Linux');
    assert.strictEqual((await cli.get('/espace/prise-en-main?appareil=macos')).status, 200);
    r = await cli.post('/espace/prise-en-main', { rd_id: '123 456 789', rd_pw: 'k7Pq2x', platform: 'windows', ticket_id: tkId }, { from: '/espace/prise-en-main' });
    assert.match((await cli.get('/espace/prise-en-main')).body, /Cochez la case/);
    r = await cli.post('/espace/prise-en-main', { rd_id: '123 456 789', rd_pw: 'k7Pq2x', platform: 'windows', ticket_id: tkId, device: 'PC accueil', consent: '1' }, { from: '/espace/prise-en-main' });
    assert.strictEqual(r.location, '/espace/prise-en-main');
    const Database = require('better-sqlite3');
    const tdb = new Database(path.join(DATA, 'feroceops.db'), { readonly: true });
    const rs = tdb.prepare('SELECT * FROM remote_sessions ORDER BY id DESC').get();
    assert.ok(rs.secret && !rs.secret.includes('k7Pq2x') && !rs.secret.includes('123456789'));
    step('autorisation avec consentement, identifiants chiffrés en base');
    assert.match((await adm.get('/console/prises-en-main')).body, /PC accueil/);
    assert.doesNotMatch((await adm.get(`/console/prises-en-main/${rs.id}`)).body, /k7Pq2x/);
    r = await adm.post(`/console/prises-en-main/${rs.id}/prendre`, {}, { from: `/console/prises-en-main/${rs.id}` });
    assert.match(r.body, /k7Pq2x/);
    assert.match(r.body, /123 456 789/);
    step('identifiants révélés au technicien uniquement sur action');
    r = await adm.post(`/console/prises-en-main/${rs.id}/terminer`, { summary: 'Pilote d\'imprimante réinstallé.' }, { from: `/console/prises-en-main/${rs.id}` });
    assert.strictEqual(tdb.prepare('SELECT secret, status FROM remote_sessions WHERE id=?').get(rs.id).secret, null);
    assert.match((await cli.get(`/espace/tickets/${tkId}`)).body, /Pilote d&#39;imprimante réinstallé/);
    assert.match((await adm.get('/console/journal')).body, /prise_en_main\.identifiants_affiches/);
    tdb.close();
    step('fin de session : identifiants effacés, compte rendu sur le ticket, audit');
    r = await cli.post('/espace/prise-en-main', { rd_id: '987654321', rd_pw: 'zz99', platform: 'linux', consent: '1' }, { from: '/espace/prise-en-main' });
    const rid2 = /prise-en-main\/(\d+)\/terminer/.exec((await cli.get('/espace/prise-en-main')).body)[1];
    await cli.post(`/espace/prise-en-main/${rid2}/terminer`, {}, { from: '/espace/prise-en-main' });
    assert.match((await adm.get(`/console/prises-en-main/${rid2}`)).body, /Annulée/);
    step('le client peut retirer son autorisation');

    /* ---------- Protections ---------- */
    const bad = new Client();
    for (let i = 0; i < 5; i++) await bad.post('/connexion', { email: 'demo@client.test', password: 'mauvais' }, { from: '/connexion' });
    r = await bad.post('/connexion', { email: 'demo@client.test', password: 'Demo-Client-2026!' }, { from: '/connexion' });
    assert.match(r.body, /verrouillé/);
    step('verrouillage après 5 échecs');
    const hdr = await fetch(BASE + '/');
    assert.match(hdr.headers.get('content-security-policy'), /script-src 'self'/);
    assert.strictEqual(hdr.headers.get('x-powered-by'), null);
    step('en-têtes de sécurité');

    /* ---------- Anglais ---------- */
    const en = new Client();
    await en.post('/langue', { lang: 'en', back: '/' }, { from: '/' });
    assert.match((await en.get('/')).body, /Open my client portal|Managed services/);
    step('interface en anglais');

    console.log(`\n${ok} vérifications réussies.`);
  } catch (e) {
    console.error('\n✗ ÉCHEC :', e.message);
    console.error(log.slice(-3000));
    process.exitCode = 1;
  } finally {
    srv.kill();
    fs.rmSync(DATA, { recursive: true, force: true });
  }
})();
