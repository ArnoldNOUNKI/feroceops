'use strict';
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const { PORT, HTTPS } = require('./config');
const { db, run } = require('./db');
const { seedCatalog } = require('./catalog');
const W = require('./web');
const { translator } = require('./i18n');

seedCatalog(db);
require('./seed').ensureAdmin();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // derrière Traefik (Coolify)
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'], fontSrc: ["'self'"],
      connectSrc: ["'self'"], formAction: ["'self'", 'https://checkout.stripe.com', 'https://checkout.cinetpay.com'], frameAncestors: ["'none'"], objectSrc: ["'none'"], baseUri: ["'self'"],
      upgradeInsecureRequests: HTTPS ? [] : null,
    },
  },
  hsts: HTTPS ? { maxAge: 31536000, includeSubDomains: true } : false,
  crossOriginOpenerPolicy: HTTPS ? { policy: 'same-origin' } : false,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
}));
app.use((req, res, next) => { res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()'); next(); });
app.use(compression());
app.use('/static', express.static(path.join(__dirname, '..', 'public'), { maxAge: '7d', index: false }));
app.get('/favicon.ico', (req, res) => res.redirect(301, '/static/img/favicon.svg'));
app.get('/health', (req, res) => { db.prepare('SELECT 1').get(); res.json({ ok: true }); });

app.use(cookieParser());
// Les webhooks de paiement ont besoin du corps brut : ils sont déclarés dans le routeur public, avant tout analyseur JSON
app.use(express.urlencoded({ extended: true, limit: '200kb', parameterLimit: 500 }));
app.use(W.loadSession);
app.use(W.locals);
app.use(require('./hosts').hostRouter);
app.use(W.csrfGuard);
// Les pages connectées ne sont jamais mises en cache
app.use(['/espace', '/console', '/compte'], (req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

app.use('/', require('./routes/auth'));
app.use('/', require('./routes/public'));
app.use('/espace', require('./routes/portal'));
app.use('/console', require('./routes/console'));

app.use((req, res) => res.status(404).render('error', { code: 404, message: res.locals.t ? res.locals.t('Page introuvable.') : 'Page introuvable.' }));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error(err);
  if (!res.locals.t) res.locals.t = translator('fr');
  res.status(err.status || 500).render('error', { code: err.status || 500, message: res.locals.t('Une erreur est survenue. Notre équipe a été prévenue.') });
});

// Nettoyage périodique : sessions expirées, devis échus
setInterval(() => {
  run("DELETE FROM sessions WHERE expires_at < datetime('now') OR seen_at < datetime('now','-1 day')");
  // Prise en main : une autorisation non utilisée expire au bout d'une heure, une session ouverte est close après 8 h
  run("UPDATE remote_sessions SET status='expiree', secret=NULL, ended_at=datetime('now'), ended_by='auto' WHERE status='demandee' AND created_at < datetime('now','-60 minutes')");
  run("UPDATE remote_sessions SET status='terminee', secret=NULL, ended_at=datetime('now'), ended_by='auto' WHERE status='en_cours' AND started_at < datetime('now','-8 hours')");
  run("UPDATE quotes SET status='expire' WHERE status='envoye' AND valid_until IS NOT NULL AND valid_until < date('now')");
}, 5 * 60e3).unref();

if (require.main === module) app.listen(PORT, () => console.log(`FeroceOps en ligne sur :${PORT}`));
module.exports = app;
