'use strict';
// Traduction : le texte français sert de clé ; en.json fournit l'anglais. Une clé absente retombe sur le français.
const fs = require('fs');
const path = require('path');

const EN = JSON.parse(fs.readFileSync(path.join(__dirname, 'i18n', 'en.json'), 'utf8'));
const LANGS = ['fr', 'en'];

function translator(lang) {
  return (fr, vars) => {
    let s = lang === 'en' ? (EN[fr] || fr) : fr;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
    return s;
  };
}

// Langue : choix explicite (cookie), sinon langue du navigateur, sinon français
function detectLang(req) {
  const c = req.cookies && req.cookies.lang;
  if (LANGS.includes(c)) return c;
  const al = String(req.headers['accept-language'] || '').toLowerCase();
  return /^en/.test(al) ? 'en' : 'fr';
}

module.exports = { translator, detectLang, LANGS, EN };
