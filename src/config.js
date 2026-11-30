'use strict';
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(path.join(DATA_DIR, 'files'), { recursive: true });

// Clé de chiffrement des documents (AES-256-GCM). En production, DOCS_KEY (64 caractères hex) est obligatoire :
// sans elle, une clé est générée et conservée dans le volume de données (à sauvegarder à part).
function loadDocsKey() {
  if (process.env.DOCS_KEY) {
    const k = Buffer.from(process.env.DOCS_KEY, 'hex');
    if (k.length !== 32) throw new Error('DOCS_KEY doit faire 64 caractères hexadécimaux (32 octets)');
    return k;
  }
  const f = path.join(DATA_DIR, '.docs.key');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  return Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'hex');
}

const PUBLIC_URL = (process.env.PUBLIC_URL || 'http://localhost:3000').replace(/\/+$/, '');

// Sous-domaines séparés (facultatifs) : espace client et console d'équipe, chacun avec sa propre session
const hostOnly = (v) => String(v || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/:].*$/, '');
const CLIENT_HOST = hostOnly(process.env.CLIENT_HOST);
const ADMIN_HOST = hostOnly(process.env.ADMIN_HOST);
const scheme = PUBLIC_URL.startsWith('https://') ? 'https://' : 'http://';
const CLIENT_URL = CLIENT_HOST ? scheme + CLIENT_HOST : PUBLIC_URL;
const ADMIN_URL = ADMIN_HOST ? scheme + ADMIN_HOST : PUBLIC_URL;

module.exports = {
  CLIENT_HOST, ADMIN_HOST, CLIENT_URL, ADMIN_URL,
  PORT: Number(process.env.PORT || 3000),
  DATA_DIR,
  FILES_DIR: path.join(DATA_DIR, 'files'),
  PUBLIC_URL,
  HTTPS: PUBLIC_URL.startsWith('https://'),
  DOCS_KEY: loadDocsKey(),
  COMPANY: {
    name: process.env.COMPANY_NAME || 'FeroceOps',
    legal: process.env.COMPANY_LEGAL || 'FeroceOps SARL',
    address: process.env.COMPANY_ADDRESS || 'Douala, Cameroun',
    email: process.env.COMPANY_EMAIL || 'contact@feroceops.com',
    phone: process.env.COMPANY_PHONE || '',
    rccm: process.env.COMPANY_RCCM || '',
    niu: process.env.COMPANY_NIU || '',
    bank: process.env.COMPANY_BANK || '',
  },
  MAX_UPLOAD_MB: Number(process.env.MAX_UPLOAD_MB || 25),
  SESSION_HOURS: Number(process.env.SESSION_HOURS || 12),
};
