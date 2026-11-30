'use strict';
/* Test de la séparation espace client / console par sous-domaine (CLIENT_HOST, ADMIN_HOST). */
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'feroceops-hosts-'));
const PORT = 3800 + Math.floor(Math.random() * 90);
const BASE = `http://localhost:${PORT}`;
const env = { ...process.env, DATA_DIR: DATA, PORT: String(PORT), NODE_ENV: 'test', SMTP_HOST: '', STAFF_2FA: 'off',
  PUBLIC_URL: 'http://www.fo.test', CLIENT_HOST: 'espace.fo.test', ADMIN_HOST: 'admin.fo.test', ADMIN_EMAIL: 'admin@test.local', ADMIN_PASSWORD: 'Admin-Test-2026!x' };
const root = path.join(__dirname, '..');

class Client {
  constructor(host) { this.host = host; this.jar = {}; }
  h() { return { cookie: Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '), 'x-forwarded-host': this.host }; }
  store(r) { for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); const v = kv.slice(i + 1); if (!v) delete this.jar[kv.slice(0, i)]; else this.jar[kv.slice(0, i)] = v; } }
  async get(p) { const r = await fetch(BASE + p, { headers: this.h(), redirect: 'manual' }); this.store(r); this.last = await r.text(); return { status: r.status, location: r.headers.get('location'), body: this.last }; }
  async post(p, data) {
    await this.get(p);
    const b = new URLSearchParams(data); b.set('_csrf', /name="_csrf" value="([^"]+)"/.exec(this.last)[1]);
    const r = await fetch(BASE + p, { method: 'POST', body: b, headers: { ...this.h(), 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
    this.store(r); const body = await r.text(); return { status: r.status, location: r.headers.get('location'), body };
  }
}

(async () => {
  execFileSync('node', ['src/seed.js', '--demo'], { cwd: root, env, stdio: 'ignore' });
  const srv = spawn('node', ['src/server.js'], { cwd: root, env, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/health'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  let n = 0; const ok = (m) => { n++; console.log(`  ✓ ${m}`); };
  try {
    const pub = new Client('www.fo.test');
    assert.strictEqual((await pub.get('/')).status, 200);
    assert.strictEqual((await pub.get('/console')).status, 404);
    assert.strictEqual((await pub.get('/connexion')).location, 'http://espace.fo.test/connexion');
    assert.match((await pub.get('/')).body, /href="http:\/\/espace\.fo\.test\/inscription"/);
    ok('site public : console invisible, comptes renvoyés vers l\'espace client');

    const cli = new Client('espace.fo.test');
    assert.strictEqual((await cli.get('/')).location, '/espace');
    assert.strictEqual((await cli.get('/services')).location, 'http://www.fo.test/services');
    assert.strictEqual((await cli.get('/console')).status, 404);
    let r = await cli.post('/connexion', { email: 'admin@test.local', password: 'Admin-Test-2026!x' });
    assert.match(r.body, /Compte équipe/);
    r = await cli.post('/connexion', { email: 'demo@client.test', password: 'Demo-Client-2026!' });
    assert.strictEqual(r.location, '/espace');
    assert.strictEqual((await cli.get('/espace')).status, 200);
    ok('espace client : connexion client seulement, tableau de bord client');

    const adm = new Client('admin.fo.test');
    assert.strictEqual((await adm.get('/')).location, '/console');
    assert.strictEqual((await adm.get('/espace')).status, 404);
    assert.strictEqual((await adm.get('/inscription')).status, 404);
    assert.doesNotMatch((await adm.get('/connexion')).body, /Ouvrir un compte/);
    r = await adm.post('/connexion', { email: 'demo@client.test', password: 'Demo-Client-2026!' });
    assert.match(r.body, /compte client/);
    r = await adm.post('/connexion', { email: 'admin@test.local', password: 'Admin-Test-2026!x' });
    assert.strictEqual(r.location, '/console');
    assert.strictEqual((await adm.get('/console')).status, 200);
    ok('console : connexion équipe seulement, pas d\'inscription ni d\'espace client');

    const stolen = new Client('admin.fo.test'); stolen.jar = { ...cli.jar };
    assert.notStrictEqual((await stolen.get('/console')).status, 200);
    ok('une session client ne donne pas accès à la console');
    console.log(`\n${n} vérifications réussies.`);
  } catch (e) { console.error('\n✗ ÉCHEC :', e.message); process.exitCode = 1; } finally { srv.kill(); fs.rmSync(DATA, { recursive: true, force: true }); }
})();
