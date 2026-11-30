'use strict';
/* Séparation des espaces par sous-domaine (activée quand CLIENT_HOST et ADMIN_HOST sont définis) :
   - site public (PUBLIC_URL)  : vitrine, catalogue, devis, lanceurs de prise en main, webhooks de paiement
   - espace client (CLIENT_HOST) : tableau de bord client, connexion et inscription des clients
   - console (ADMIN_HOST)       : tableau de bord de l'équipe, connexion réservée à l'équipe
   Les cookies de session sont liés à chaque sous-domaine : une session client n'ouvre jamais la console. */
const { CLIENT_HOST, ADMIN_HOST, CLIENT_URL, PUBLIC_URL } = require('./config');

const SPLIT = !!(CLIENT_HOST && ADMIN_HOST);
const COMMON = /^\/(static|health|favicon\.ico|langue|connexion|deconnexion|compte|reinitialisation|mot-de-passe-oublie)(\/|$)/;
const ACCOUNT = /^\/(espace|connexion|inscription|mot-de-passe-oublie|reinitialisation|compte)(\/|$)/;

function areaOf(req) {
  if (!SPLIT) return 'all';
  const h = String(req.hostname || '').toLowerCase();
  if (h === ADMIN_HOST) return 'admin';
  if (h === CLIENT_HOST) return 'client';
  return 'public';
}

function hostRouter(req, res, next) {
  const area = areaOf(req);
  req.hostArea = area;
  res.locals.hostArea = area;
  res.locals.CU = SPLIT ? CLIENT_URL : ''; // préfixe des liens du site public vers l'espace client
  if (!SPLIT) return next();
  const p = req.path;
  const notFound = () => res.status(404).render('error', { code: 404, message: res.locals.t('Page introuvable.') });
  if (area === 'admin') {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    if (p === '/') return res.redirect('/console');
    if (p.startsWith('/console') || COMMON.test(p)) return next();
    return notFound();
  }
  if (area === 'client') {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    if (p === '/') return res.redirect('/espace');
    if (p.startsWith('/espace') || p === '/inscription' || COMMON.test(p)) return next();
    if (p.startsWith('/console')) return notFound();
    return res.redirect(301, PUBLIC_URL + req.originalUrl); // pages publiques : sur le site principal
  }
  // Site public : la console n'y existe pas, les pages de compte renvoient vers l'espace client
  if (p.startsWith('/console')) return notFound();
  if (ACCOUNT.test(p)) return res.redirect(302, CLIENT_URL + req.originalUrl);
  next();
}

module.exports = { SPLIT, hostRouter, areaOf };
