'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const QRCode = require('qrcode');
const { db, one, run, audit } = require('../db');
const S = require('../security');
const W = require('../web');
const mail = require('../mail');
const { currencyFor, COUNTRY } = require('../money');
const { PUBLIC_URL, CLIENT_URL, ADMIN_URL, COMPANY } = require('../config');
const { SPLIT } = require('../hosts');

const r = express.Router();
const limiter = (max, minutes) => rateLimit({ windowMs: minutes * 60e3, limit: max, standardHeaders: 'draft-7', legacyHeaders: false,
  handler: (req, res) => res.status(429).render('error', { code: 429, message: res.locals.t('Trop de tentatives. Réessayez dans quelques minutes.') }) });
const loginLimit = limiter(10, 15);
const signupLimit = limiter(5, 60);
const resetLimit = limiter(5, 30);

const safeNext = (s) => (typeof s === 'string' && /^\/(?!\/)[\w\-/?=&%.]*$/.test(s) ? s : null);
const home = (u) => (W.isStaff(u) ? '/console' : '/espace');
const clean = (s, max = 200) => String(s ?? '').trim().slice(0, max);
const validEmail = (e) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(e);

/* ---------- Connexion ---------- */
r.get('/connexion', (req, res) => {
  if (req.user) return res.redirect(home(req.user));
  res.render('auth/login', { title: res.locals.t('Connexion'), email: '', error: null, suite: safeNext(req.query.suite) || '' });
});
r.post('/connexion', loginLimit, (req, res) => {
  const t = res.locals.t;
  const email = clean(req.body.email, 254).toLowerCase();
  const suite = safeNext(req.body.suite) || '';
  const u = one('SELECT * FROM users WHERE email=?', email);
  const fail = (msg) => res.status(401).render('auth/login', { title: t('Connexion'), email, error: msg, suite });
  if (u && u.locked_until && new Date(u.locked_until + 'Z') > new Date()) return fail(t('Compte temporairement verrouillé après plusieurs échecs. Réessayez dans 15 minutes.'));
  const ok = S.verifyPassword(String(req.body.password || ''), u ? u.password_hash : S.DUMMY_HASH);
  if (!u || !ok || !u.active) {
    if (u) {
      const n = u.failed_logins + 1;
      run("UPDATE users SET failed_logins=?, locked_until=CASE WHEN ?>=5 THEN datetime('now','+15 minutes') ELSE locked_until END WHERE id=?", n >= 5 ? 0 : n, n, u.id);
      audit({ user: u, ip: req.ip }, 'connexion.echec', n >= 5 ? 'verrouillage 15 min' : `échec ${n}`);
    }
    return fail(t('Adresse e-mail ou mot de passe incorrect.'));
  }
  if (SPLIT && req.hostArea === 'admin' && !W.isStaff(u)) return fail(t('Ce compte est un compte client : connectez-vous sur {url}', { url: CLIENT_URL.replace(/^https?:\/\//, '') }));
  if (SPLIT && req.hostArea === 'client' && W.isStaff(u)) return fail(t('Compte équipe : connectez-vous sur la console.'));
  run("UPDATE users SET failed_logins=0, locked_until=NULL, last_login=datetime('now') WHERE id=?", u.id);
  W.createSession(req, res, u, !u.totp_enabled);
  if (u.totp_enabled) return res.redirect('/connexion/2fa' + (suite ? `?suite=${encodeURIComponent(suite)}` : ''));
  audit({ user: u, ip: req.ip }, 'connexion');
  res.redirect(suite || home(u));
});

r.get('/connexion/2fa', (req, res) => {
  if (req.user) return res.redirect(home(req.user));
  if (!req.pendingUser) return res.redirect('/connexion');
  res.render('auth/mfa', { title: res.locals.t('Vérification en deux étapes'), error: null, suite: safeNext(req.query.suite) || '' });
});
r.post('/connexion/2fa', loginLimit, (req, res) => {
  const u = req.pendingUser;
  if (!u) return res.redirect('/connexion');
  const suite = safeNext(req.body.suite) || '';
  if (!S.verifyTotp(S.openText(u.totp_secret), req.body.code)) {
    audit({ user: u, ip: req.ip }, 'connexion.2fa.echec');
    return res.status(401).render('auth/mfa', { title: res.locals.t('Vérification en deux étapes'), error: res.locals.t('Code incorrect ou expiré.'), suite });
  }
  // Nouvel identifiant de session après la double authentification
  W.destroySession(req, res);
  W.createSession(req, res, u, true);
  audit({ user: u, ip: req.ip }, 'connexion', 'avec 2FA');
  res.redirect(suite || home(u));
});

r.post('/deconnexion', (req, res) => {
  if (req.user) audit(req, 'deconnexion');
  W.destroySession(req, res);
  res.redirect('/');
});

/* ---------- Création de compte client (organisation + responsable) ---------- */
r.get('/inscription', (req, res) => {
  if (req.user) return res.redirect(home(req.user));
  res.render('auth/register', { title: res.locals.t('Créer un compte'), v: { country: req.query.pays || '' }, error: null });
});
r.post('/inscription', signupLimit, (req, res) => {
  const t = res.locals.t;
  const v = { company: clean(req.body.company, 120), country: clean(req.body.country, 2).toUpperCase(), name: clean(req.body.name, 120), email: clean(req.body.email, 254).toLowerCase(), phone: clean(req.body.phone, 40) };
  const err = (m) => res.status(400).render('auth/register', { title: t('Créer un compte'), v, error: m });
  if (!v.company || !v.name) return err(t('Indiquez votre nom et celui de votre organisation.'));
  if (!COUNTRY[v.country]) return err(t('Choisissez votre pays.'));
  if (!validEmail(v.email)) return err(t('Adresse e-mail invalide.'));
  const p = S.passwordProblem(req.body.password, res.locals.lang);
  if (p) return err(p);
  if (req.body.password !== req.body.password2) return err(t('Les deux mots de passe ne correspondent pas.'));
  if (!req.body.terms) return err(t('Vous devez accepter les conditions générales.'));
  if (one('SELECT 1 FROM users WHERE email=?', v.email)) return err(t('Un compte existe déjà avec cette adresse. Connectez-vous ou réinitialisez votre mot de passe.'));
  const user = db.transaction(() => {
    const org = run('INSERT INTO orgs(name,country,currency,phone) VALUES(?,?,?,?)', v.company, v.country, currencyFor(v.country), v.phone);
    const uid = run('INSERT INTO users(email,name,phone,password_hash,role,org_role,org_id,lang) VALUES(?,?,?,?,?,?,?,?)',
      v.email, v.name, v.phone, S.hashPassword(req.body.password), 'client', 'owner', org.lastInsertRowid, res.locals.lang).lastInsertRowid;
    return one('SELECT * FROM users WHERE id=?', uid);
  })();
  audit({ user, ip: req.ip }, 'compte.creation', v.company);
  W.createSession(req, res, user, true);
  mail.send(user.email, t('Bienvenue sur votre espace client'), [
    t('Bonjour {name},', { name: user.name }),
    t('Votre espace client {company} est prêt. Vous pouvez commander un service, ouvrir un ticket et suivre vos devis et factures en ligne.', { company: COMPANY.name }),
    t('Pour protéger votre compte, nous vous recommandons d\'activer la double authentification dans « Sécurité ».'),
  ], { label: t('Ouvrir mon espace'), url: `${CLIENT_URL}/espace` });
  mail.send(mail.TEAM, `Nouveau client : ${v.company}`, [`${v.name} <${v.email}> — ${COUNTRY[v.country].name}`], { label: 'Voir dans la console', url: `${ADMIN_URL}/console/clients` });
  W.flash(res, 'ok', t('Bienvenue ! Votre espace client est prêt.'));
  res.redirect('/espace');
});

/* ---------- Mot de passe oublié / définition du mot de passe (invitation) ---------- */
r.get('/mot-de-passe-oublie', (req, res) => res.render('auth/forgot', { title: res.locals.t('Mot de passe oublié'), sent: false }));
r.post('/mot-de-passe-oublie', resetLimit, (req, res) => {
  const t = res.locals.t;
  const u = one('SELECT * FROM users WHERE email=? AND active=1', clean(req.body.email, 254).toLowerCase());
  if (u) {
    const raw = S.token(32);
    run("UPDATE users SET reset_hash=?, reset_expires=datetime('now','+1 hour') WHERE id=?", S.sha256(raw), u.id);
    mail.send(u.email, t('Réinitialisation de votre mot de passe'), [
      t('Bonjour {name},', { name: u.name }),
      t('Vous avez demandé à réinitialiser votre mot de passe. Ce lien est valable une heure.'),
      t('Si vous n\'êtes pas à l\'origine de cette demande, ignorez ce message : votre mot de passe reste inchangé.'),
    ], { label: t('Choisir un nouveau mot de passe'), url: `${W.isStaff(u) ? ADMIN_URL : CLIENT_URL}/reinitialisation/${raw}` });
    audit({ user: u, ip: req.ip }, 'mdp.demande_reinitialisation');
  }
  // Même réponse que l'adresse existe ou non
  res.render('auth/forgot', { title: t('Mot de passe oublié'), sent: true });
});
function resetUser(tok) { return tok ? one("SELECT * FROM users WHERE reset_hash=? AND reset_expires > datetime('now') AND active=1", S.sha256(tok)) : null; }
r.get('/reinitialisation/:tok', (req, res) => {
  const u = resetUser(req.params.tok);
  res.render('auth/reset', { title: res.locals.t('Nouveau mot de passe'), valid: !!u, tok: req.params.tok, error: null, invite: !!(u && !u.last_login) });
});
r.post('/reinitialisation/:tok', resetLimit, (req, res) => {
  const t = res.locals.t;
  const u = resetUser(req.params.tok);
  const err = (m) => res.status(400).render('auth/reset', { title: t('Nouveau mot de passe'), valid: !!u, tok: req.params.tok, error: m, invite: !!(u && !u.last_login) });
  if (!u) return err(t('Lien invalide ou expiré.'));
  const p = S.passwordProblem(req.body.password, res.locals.lang);
  if (p) return err(p);
  if (req.body.password !== req.body.password2) return err(t('Les deux mots de passe ne correspondent pas.'));
  run('UPDATE users SET password_hash=?, reset_hash=NULL, reset_expires=NULL, failed_logins=0, locked_until=NULL WHERE id=?', S.hashPassword(req.body.password), u.id);
  run('DELETE FROM sessions WHERE user_id=?', u.id); // déconnecte tous les appareils
  audit({ user: u, ip: req.ip }, 'mdp.reinitialise');
  W.flash(res, 'ok', t('Mot de passe enregistré. Vous pouvez vous connecter.'));
  res.redirect('/connexion');
});

/* ---------- Compte : profil, langue, sécurité (commun aux clients et à l'équipe) ---------- */
r.post('/langue', (req, res) => {
  const lang = req.body.lang === 'en' ? 'en' : 'fr';
  res.cookie('lang', lang, W.cookieOpts({ httpOnly: false, maxAge: 365 * 864e5 }));
  if (req.user) run('UPDATE users SET lang=? WHERE id=?', lang, req.user.id);
  const back = safeNext(req.body.back) || '/';
  res.redirect(back);
});

r.get('/compte/securite', W.requireLogin, async (req, res) => {
  const u = req.user;
  let setup = null;
  if (!u.totp_enabled) {
    // Secret provisoire (chiffré en base) tant que l'activation n'est pas confirmée par un code valide
    const row = one('SELECT totp_secret FROM users WHERE id=?', u.id);
    let secret = row.totp_secret ? S.openText(row.totp_secret) : null;
    if (!secret) { secret = S.newTotpSecret(); run('UPDATE users SET totp_secret=? WHERE id=?', S.sealText(secret), u.id); }
    const uri = S.totpUri(secret, u.email, COMPANY.name);
    setup = { secret: secret.replace(/(.{4})/g, '$1 ').trim(), qr: await QRCode.toDataURL(uri, { margin: 1, width: 200 }) };
  }
  const sessions = require('../db').all("SELECT id, ip, ua, created_at, seen_at FROM sessions WHERE user_id=? AND expires_at > datetime('now') ORDER BY seen_at DESC", u.id);
  const log = require('../db').all("SELECT action, detail, ip, created_at FROM audit WHERE user_id=? ORDER BY id DESC LIMIT 15", u.id);
  res.render('account/security', { title: res.locals.t('Sécurité du compte'), setup, sessions, log, current: req.sessionId, org: u.org_id ? one('SELECT * FROM orgs WHERE id=?', u.org_id) : null, layoutArea: W.isStaff(u) ? 'console' : 'portal' });
});
r.post('/compte/2fa/activer', W.requireLogin, (req, res) => {
  const t = res.locals.t;
  const row = one('SELECT totp_secret FROM users WHERE id=?', req.user.id);
  if (!S.verifyTotp(S.openText(row.totp_secret), req.body.code)) { W.flash(res, 'err', t('Code incorrect. Vérifiez l\'heure de votre téléphone et réessayez.')); return res.redirect('/compte/securite'); }
  run('UPDATE users SET totp_enabled=1 WHERE id=?', req.user.id);
  run('UPDATE sessions SET mfa_ok=1 WHERE id=?', req.sessionId);
  run('DELETE FROM sessions WHERE user_id=? AND id<>?', req.user.id, req.sessionId);
  audit(req, '2fa.activee');
  W.flash(res, 'ok', t('Double authentification activée. Les autres appareils ont été déconnectés.'));
  res.redirect('/compte/securite');
});
r.post('/compte/2fa/desactiver', W.requireLogin, (req, res) => {
  const t = res.locals.t;
  if (W.isStaff(req.user) && process.env.STAFF_2FA !== 'off') { W.flash(res, 'err', t('La double authentification est obligatoire pour l\'équipe.')); return res.redirect('/compte/securite'); }
  if (!S.verifyPassword(String(req.body.password || ''), req.user.password_hash)) { W.flash(res, 'err', t('Mot de passe incorrect.')); return res.redirect('/compte/securite'); }
  run('UPDATE users SET totp_enabled=0, totp_secret=NULL WHERE id=?', req.user.id);
  audit(req, '2fa.desactivee');
  W.flash(res, 'warn', t('Double authentification désactivée.'));
  res.redirect('/compte/securite');
});
r.post('/compte/mot-de-passe', W.requireLogin, (req, res) => {
  const t = res.locals.t;
  if (!S.verifyPassword(String(req.body.current || ''), req.user.password_hash)) { W.flash(res, 'err', t('Mot de passe actuel incorrect.')); return res.redirect('/compte/securite'); }
  const p = S.passwordProblem(req.body.password, res.locals.lang);
  if (p) { W.flash(res, 'err', p); return res.redirect('/compte/securite'); }
  if (req.body.password !== req.body.password2) { W.flash(res, 'err', t('Les deux mots de passe ne correspondent pas.')); return res.redirect('/compte/securite'); }
  run('UPDATE users SET password_hash=? WHERE id=?', S.hashPassword(req.body.password), req.user.id);
  run('DELETE FROM sessions WHERE user_id=? AND id<>?', req.user.id, req.sessionId);
  audit(req, 'mdp.modifie');
  W.flash(res, 'ok', t('Mot de passe modifié. Les autres appareils ont été déconnectés.'));
  res.redirect('/compte/securite');
});
r.post('/compte/sessions/revoquer', W.requireLogin, (req, res) => {
  if (req.body.id === 'all') run('DELETE FROM sessions WHERE user_id=? AND id<>?', req.user.id, req.sessionId);
  else run('DELETE FROM sessions WHERE user_id=? AND id=? AND id<>?', req.user.id, String(req.body.id || ''), req.sessionId);
  audit(req, 'sessions.revoquees');
  W.flash(res, 'ok', res.locals.t('Session(s) déconnectée(s).'));
  res.redirect('/compte/securite');
});
r.post('/compte/profil', W.requireLogin, (req, res) => {
  const name = clean(req.body.name, 120);
  if (name) run('UPDATE users SET name=?, phone=? WHERE id=?', name, clean(req.body.phone, 40), req.user.id);
  W.flash(res, 'ok', res.locals.t('Profil mis à jour.'));
  res.redirect('/compte/securite');
});

module.exports = r;
