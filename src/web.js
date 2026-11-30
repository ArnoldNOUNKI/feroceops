'use strict';
// Intergiciels communs : session, protection CSRF, contrôle d'accès, messages flash, aides pour les vues.
const { one, run } = require('./db');
const { sha256, token, safeEqual } = require('./security');
const { translator, detectLang } = require('./i18n');
const money = require('./money');
const { CATEGORY, UNITS } = require('./catalog');
const { HTTPS, PUBLIC_URL, CLIENT_URL, ADMIN_URL, SESSION_HOURS, COMPANY } = require('./config');

const COOKIE = HTTPS ? '__Host-fo_sid' : 'fo_sid';
const CSRF_COOKIE = HTTPS ? '__Host-fo_csrf' : 'fo_csrf';
const cookieOpts = (extra = {}) => ({ httpOnly: true, secure: HTTPS, sameSite: 'lax', path: '/', ...extra });
const IDLE_MINUTES = 120; // déconnexion après 2 h d'inactivité

function createSession(req, res, user, mfaOk) {
  const raw = token(32);
  run("INSERT INTO sessions(id,user_id,csrf,mfa_ok,ip,ua,expires_at) VALUES(?,?,?,?,?,?,datetime('now',?))",
    sha256(raw), user.id, token(24), mfaOk ? 1 : 0, req.ip, String(req.headers['user-agent'] || '').slice(0, 200), `+${SESSION_HOURS} hours`);
  res.cookie(COOKIE, raw, cookieOpts({ maxAge: SESSION_HOURS * 3600e3 }));
  return sha256(raw);
}
function destroySession(req, res) {
  if (req.sessionId) run('DELETE FROM sessions WHERE id=?', req.sessionId);
  res.clearCookie(COOKIE, cookieOpts());
}

function loadSession(req, res, next) {
  const raw = req.cookies[COOKIE];
  if (raw) {
    const id = sha256(raw);
    const s = one(`SELECT * FROM sessions WHERE id=? AND expires_at > datetime('now') AND seen_at > datetime('now', ?)`, id, `-${IDLE_MINUTES} minutes`);
    const u = s && one('SELECT * FROM users WHERE id=? AND active=1', s.user_id);
    if (s && u) {
      req.sessionId = id; req.session = s;
      if (s.mfa_ok || !u.totp_enabled) req.user = u; else req.pendingUser = u;
      run("UPDATE sessions SET seen_at=datetime('now') WHERE id=?", id);
    } else {
      if (s) run('DELETE FROM sessions WHERE id=?', id);
      res.clearCookie(COOKIE, cookieOpts());
    }
  }
  // Jeton CSRF : celui de la session si connecté, sinon un jeton de formulaire lié à un cookie (double soumission)
  let csrf = req.session ? req.session.csrf : req.cookies[CSRF_COOKIE];
  if (!csrf) { csrf = token(24); res.cookie(CSRF_COOKIE, csrf, cookieOpts()); }
  req.csrfToken = csrf;
  next();
}

function csrfOk(req) {
  const sent = (req.body && req.body._csrf) || req.headers['x-csrf-token'];
  return !!sent && safeEqual(sent, req.csrfToken);
}
const ORIGINS = new Set([PUBLIC_URL, CLIENT_URL, ADMIN_URL].map((u) => new URL(u).origin));
// Contrôle de l'origine sur toute requête qui modifie des données, puis du jeton CSRF (les formulaires multipart le vérifient après lecture)
function csrfGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.path.startsWith('/paiement/')) return next(); // webhooks signés : vérifiés à part
  const origin = req.headers.origin;
  if (origin && !ORIGINS.has(origin) && process.env.NODE_ENV === 'production') return res.status(403).send('Origine refusée');
  if (String(req.headers['content-type'] || '').startsWith('multipart/')) return next();
  if (!csrfOk(req)) return res.status(403).render('error', { code: 403, message: res.locals.t('Formulaire expiré. Rechargez la page et recommencez.') });
  next();
}
const requireCsrfAfterUpload = (req, res, next) => (csrfOk(req) ? next() : res.status(403).render('error', { code: 403, message: res.locals.t('Formulaire expiré. Rechargez la page et recommencez.') }));

/* ---------- Contrôle d'accès ---------- */
const isStaff = (u) => !!u && (u.role === 'tech' || u.role === 'admin');
function requireLogin(req, res, next) {
  if (req.user) return next();
  if (req.pendingUser) return res.redirect('/connexion/2fa');
  return res.redirect(`/connexion?suite=${encodeURIComponent(req.originalUrl)}`);
}
function requireClient(req, res, next) {
  if (!req.user) return requireLogin(req, res, next);
  if (isStaff(req.user)) return res.redirect('/console');
  if (!req.user.org_id) return res.status(403).render('error', { code: 403, message: res.locals.t('Compte sans organisation.') });
  next();
}
const requireOwner = (req, res, next) => (req.user.org_role === 'owner' ? next() : res.status(403).render('error', { code: 403, message: res.locals.t('Réservé au responsable du compte.') }));
// L'équipe doit avoir activé la double authentification pour accéder à la console
function requireStaff(req, res, next) {
  if (!req.user) return requireLogin(req, res, next);
  if (!isStaff(req.user)) return res.status(404).render('error', { code: 404, message: res.locals.t('Page introuvable.') });
  if (!req.user.totp_enabled && process.env.STAFF_2FA !== 'off') { flash(res, 'warn', res.locals.t('Activez la double authentification pour accéder à la console.')); return res.redirect('/compte/securite'); }
  next();
}
const requireAdmin = (req, res, next) => (req.user && req.user.role === 'admin' ? next() : res.status(403).render('error', { code: 403, message: res.locals.t('Réservé aux administrateurs.') }));

/* ---------- Messages flash (cookie à usage unique) ---------- */
function flash(res, kind, text) { res.cookie('fo_flash', JSON.stringify({ kind, text }), cookieOpts({ maxAge: 60e3 })); }

/* ---------- Libellés ---------- */
const STATUS = {
  request: { nouvelle: ['Nouvelle', 'blue'], en_etude: ['En étude', 'amber'], devis_envoye: ['Devis envoyé', 'violet'], en_cours: ['En cours', 'amber'], terminee: ['Terminée', 'green'], annulee: ['Annulée', 'gray'] },
  ticket: { ouvert: ['Ouvert', 'blue'], en_cours: ['En cours', 'amber'], en_attente: ['En attente de votre retour', 'violet'], resolu: ['Résolu', 'green'], ferme: ['Fermé', 'gray'] },
  quote: { brouillon: ['Brouillon', 'gray'], envoye: ['À valider', 'blue'], accepte: ['Accepté', 'green'], refuse: ['Refusé', 'red'], expire: ['Expiré', 'gray'] },
  invoice: { a_payer: ['À payer', 'amber'], payee: ['Payée', 'green'], annulee: ['Annulée', 'gray'] },
  contract: { actif: ['Actif', 'green'], suspendu: ['Suspendu', 'amber'], termine: ['Terminé', 'gray'] },
  asset: { ok: ['Opérationnel', 'green'], attention: ['À surveiller', 'amber'], incident: ['Incident', 'red'], hors_service: ['Hors service', 'gray'] },
  remote: { demandee: ['En attente d\'un technicien', 'blue'], en_cours: ['En cours', 'amber'], terminee: ['Terminée', 'green'], annulee: ['Annulée', 'gray'], expiree: ['Expirée', 'gray'] },
  lead: { nouveau: ['Nouveau', 'blue'], contacte: ['Contacté', 'amber'], converti: ['Converti', 'green'], perdu: ['Perdu', 'gray'] },
  priority: { basse: ['Basse', 'gray'], normale: ['Normale', 'blue'], haute: ['Haute', 'amber'], critique: ['Critique', 'red'] },
};
const ASSET_KINDS = { serveur: 'Serveur', poste: 'Poste de travail', reseau: 'Équipement réseau', pare_feu: 'Pare-feu', site_web: 'Site / application', messagerie: 'Messagerie', telephonie: 'Téléphonie', cloud: 'Service cloud', autre: 'Autre' };
const TICKET_CATS = { support: 'Assistance', incident: 'Incident', securite: 'Sécurité', acces: 'Accès / comptes', changement: 'Demande de changement', facturation: 'Facturation', autre: 'Autre' };

function locals(req, res, next) {
  const lang = req.user ? req.user.lang : detectLang(req);
  const t = translator(lang);
  const fl = req.cookies.fo_flash;
  let flashMsg = null;
  if (fl) { try { flashMsg = JSON.parse(fl); } catch { /* ignoré */ } res.clearCookie('fo_flash', cookieOpts()); }
  const locale = lang === 'en' ? 'en-GB' : 'fr-FR';
  Object.assign(res.locals, {
    CLIENT_URL, ADMIN_URL,
    t, lang, user: req.user || null, csrf: req.csrfToken, path: req.path, flash: flashMsg, COMPANY, PUBLIC_URL, isStaff: isStaff(req.user),
    STATUS, ASSET_KINDS, TICKET_CATS, CATEGORY, UNITS, COUNTRIES: money.COUNTRIES,
    money: (c, cur) => money.format(c, cur, lang),
    date: (s) => (s ? new Date(String(s).replace(' ', 'T') + (String(s).includes('Z') || String(s).length <= 10 ? '' : 'Z')).toLocaleDateString(locale, { day: '2-digit', month: 'short', year: 'numeric' }) : '—'),
    datetime: (s) => (s ? new Date(String(s).replace(' ', 'T') + 'Z').toLocaleString(locale, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'),
    badge: (kind, v) => { const s = (STATUS[kind] || {})[v] || [v, 'gray']; return `<span class="badge b-${s[1]}">${t(s[0])}</span>`; },
    svcName: (s) => (lang === 'en' ? s.name_en : s.name_fr),
    svcSummary: (s) => (lang === 'en' ? s.summary_en : s.summary_fr),
    catName: (k) => (CATEGORY[k] ? CATEGORY[k][lang === 'en' ? 'en' : 'fr'] : k),
    unitLabel: (u) => (UNITS[u] ? UNITS[u][lang === 'en' ? 'en' : 'fr'] : u),
    price: (svc, cur) => (svc.unit === 'devis' || !svc.price_cents ? t('Sur devis') : `${money.format(money.convert(svc.price_cents, cur), cur, lang)} ${t('HT')}`),
    fileSize: (n) => (n < 1024 ? `${n} o` : n < 1048576 ? `${(n / 1024).toFixed(0)} Ko` : `${(n / 1048576).toFixed(1)} Mo`),
    nl2br: (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])).replace(/\n/g, '<br>'),
  });
  next();
}

// Pagination simple
function paginate(req, perPage = 25) {
  const page = Math.max(1, Number(req.query.page) || 1);
  return { page, limit: perPage, offset: (page - 1) * perPage };
}

module.exports = {
  COOKIE, cookieOpts, createSession, destroySession, loadSession, csrfGuard, requireCsrfAfterUpload,
  requireLogin, requireClient, requireOwner, requireStaff, requireAdmin, isStaff, flash, locals, paginate, STATUS, ASSET_KINDS, TICKET_CATS,
};
