'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const { one, all, run } = require('../db');
const { CATEGORIES, CATEGORY } = require('../catalog');
const W = require('../web');
const mail = require('../mail');
const pay = require('../pay');
const { COUNTRY } = require('../money');
const { PUBLIC_URL, ADMIN_URL } = require('../config');

const r = express.Router();
const clean = (s, max = 200) => String(s ?? '').trim().slice(0, max);

// Devise d'affichage des prix publics : celle de l'organisation si connecté, sinon le choix du visiteur
function displayCurrency(req) {
  if (req.user && req.user.org_id) { const o = one('SELECT currency FROM orgs WHERE id=?', req.user.org_id); if (o) return o.currency; }
  const c = String(req.query.devise || req.cookies.cur || '').toUpperCase();
  return ['EUR', 'XAF', 'XOF'].includes(c) ? c : 'EUR';
}
function rememberCurrency(req, res, next) {
  const c = String(req.query.devise || '').toUpperCase();
  if (['EUR', 'XAF', 'XOF'].includes(c)) res.cookie('cur', c, W.cookieOpts({ httpOnly: false, maxAge: 365 * 864e5 }));
  next();
}

r.get('/', rememberCurrency, (req, res) => {
  const featured = all("SELECT * FROM services WHERE active=1 AND slug IN ('infogerance-pme','audit-securite','soc-surveillance','hebergement-gere','assistance-distance','dsi-temps-partage') ORDER BY sort");
  res.render('public/home', { title: res.locals.t('Services informatiques à distance, sécurisés'), categories: CATEGORIES, featured, total: one('SELECT COUNT(*) n FROM services WHERE active=1').n,
    perCat: Object.fromEntries(all('SELECT category, COUNT(*) n FROM services WHERE active=1 GROUP BY category').map((x) => [x.category, x.n])), cur: displayCurrency(req) });
});

r.get('/services', rememberCurrency, (req, res) => {
  const cat = CATEGORY[req.query.categorie] ? req.query.categorie : null;
  const q = clean(req.query.q, 80);
  let rows = all('SELECT * FROM services WHERE active=1 ORDER BY sort, id');
  if (cat) rows = rows.filter((s) => s.category === cat);
  if (q) { const n = q.toLowerCase(); rows = rows.filter((s) => [s.name_fr, s.name_en, s.summary_fr, s.summary_en].join(' ').toLowerCase().includes(n)); }
  res.render('public/services', { title: res.locals.t('Catalogue des services'), categories: CATEGORIES, rows, cat, q, cur: displayCurrency(req) });
});

r.get('/services/:slug', rememberCurrency, (req, res) => {
  const s = one('SELECT * FROM services WHERE slug=? AND active=1', req.params.slug);
  if (!s) return res.status(404).render('error', { code: 404, message: res.locals.t('Ce service n\'existe pas ou n\'est plus proposé.') });
  const related = all('SELECT * FROM services WHERE active=1 AND category=? AND id<>? ORDER BY sort LIMIT 3', s.category, s.id);
  res.render('public/service', { title: res.locals.svcName(s), s, related, cur: displayCurrency(req) });
});

r.get('/comment-ca-marche', (req, res) => res.render('public/how', { title: res.locals.t('Comment ça marche') }));
r.get('/securite', (req, res) => res.render('public/security', { title: res.locals.t('Notre engagement sécurité') }));

const contactLimit = rateLimit({ windowMs: 60 * 60e3, limit: 6, standardHeaders: 'draft-7', legacyHeaders: false,
  handler: (req, res) => res.status(429).render('error', { code: 429, message: res.locals.t('Trop de messages envoyés. Réessayez plus tard.') }) });
r.get('/contact', (req, res) => {
  const svc = req.query.service ? one('SELECT * FROM services WHERE slug=?', req.query.service) : null;
  res.render('public/contact', { title: res.locals.t('Demander un devis'), v: { service: svc ? res.locals.svcName(svc) : '' }, sent: false, error: null, services: all('SELECT * FROM services WHERE active=1 ORDER BY sort') });
});
r.post('/contact', contactLimit, (req, res) => {
  const t = res.locals.t;
  const v = { name: clean(req.body.name, 120), email: clean(req.body.email, 254), phone: clean(req.body.phone, 40), company: clean(req.body.company, 120), country: clean(req.body.country, 2).toUpperCase(), service: clean(req.body.service, 160), budget: clean(req.body.budget, 60), message: clean(req.body.message, 5000) };
  const services = all('SELECT * FROM services WHERE active=1 ORDER BY sort');
  // Champ piège invisible : les robots le remplissent
  if (req.body.website) return res.render('public/contact', { title: t('Demander un devis'), v: {}, sent: true, error: null, services });
  if (!v.name || !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v.email) || v.message.length < 10) {
    return res.status(400).render('public/contact', { title: t('Demander un devis'), v, sent: false, error: t('Indiquez votre nom, une adresse e-mail valide et décrivez votre besoin (10 caractères minimum).'), services });
  }
  run('INSERT INTO leads(name,email,phone,company,country,service,budget,message) VALUES(?,?,?,?,?,?,?,?)', v.name, v.email, v.phone, v.company, v.country, v.service, v.budget, v.message);
  mail.send(mail.TEAM, `Nouvelle demande de devis : ${v.company || v.name}`, [
    `${v.name} <${v.email}> ${v.phone} — ${(COUNTRY[v.country] || {}).name || v.country}`, `Service : ${v.service || '—'} · Budget : ${v.budget || '—'}`, v.message,
  ], { label: 'Ouvrir dans la console', url: `${ADMIN_URL}/console/prospects` });
  mail.send(v.email, t('Nous avons bien reçu votre demande'), [t('Bonjour {name},', { name: v.name }), t('Merci pour votre message. Un expert vous répond sous un jour ouvré avec une première estimation.')]);
  res.render('public/contact', { title: t('Demander un devis'), v: {}, sent: true, error: null, services });
});

r.get('/mentions-legales', (req, res) => res.render('public/legal', { title: res.locals.t('Mentions légales'), page: 'mentions' }));
r.get('/confidentialite', (req, res) => res.render('public/legal', { title: res.locals.t('Politique de confidentialité'), page: 'confidentialite' }));
r.get('/conditions', (req, res) => res.render('public/legal', { title: res.locals.t('Conditions générales'), page: 'cgv' }));

r.get('/robots.txt', (req, res) => res.type('text').send(`User-agent: *\nAllow: /\nDisallow: /espace\nDisallow: /console\nDisallow: /compte\nDisallow: /connexion\nDisallow: /reinitialisation\n\nSitemap: ${PUBLIC_URL}/sitemap.xml\n`));
r.get('/sitemap.xml', (req, res) => {
  const pages = ['/', '/services', '/comment-ca-marche', '/securite', '/contact', '/mentions-legales', '/confidentialite', '/conditions']
    .concat(CATEGORIES.map((c) => `/services?categorie=${c.key}`))
    .concat(all('SELECT slug FROM services WHERE active=1').map((s) => `/services/${s.slug}`));
  const esc = (s) => s.replace(/&/g, '&amp;');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map((p) => `  <url><loc>${esc(PUBLIC_URL + p)}</loc></url>`).join('\n')}\n</urlset>\n`);
});

/* ---------- Lanceurs de prise en main préconfigurés (ne contiennent que l'adresse et la clé publique du serveur) ---------- */
const R = require('../remote');
r.get(['/prise-en-main/windows.ps1', '/prise-en-main/macos.sh', '/prise-en-main/linux.sh'], (req, res) => {
  if (!R.enabled()) return res.status(404).type('text').send('# Prise en main non configurée\n');
  const os = req.path.split('/').pop().split('.')[0];
  res.set({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache', 'Content-Disposition': `inline; filename="feroceops-${os}.${os === 'windows' ? 'ps1' : 'sh'}"` });
  res.send(R.scripts[os]());
});

/* ---------- Retours des prestataires de paiement ---------- */
r.post('/paiement/stripe/webhook', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  try { res.json(await pay.stripeWebhook(req.body.toString('utf8'), req.headers['stripe-signature'])); }
  catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
r.post('/paiement/cinetpay/notify', express.urlencoded({ extended: false }), async (req, res) => {
  try { await pay.cinetpayCheck(req.body.cpm_trans_id || req.body.transaction_id); } catch (e) { console.error('cinetpay', e.message); }
  res.send('OK');
});
r.get('/paiement/cinetpay/notify', (req, res) => res.send('OK')); // CinetPay teste parfois l'URL en GET

module.exports = r;
