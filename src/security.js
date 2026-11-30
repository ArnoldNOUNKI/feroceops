'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DOCS_KEY, FILES_DIR } = require('./config');

/* ---------- Mots de passe : scrypt (N=2^15), sel aléatoire, comparaison à temps constant ---------- */
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${salt.toString('base64')}$${h.toString('base64')}`;
}
function verifyPassword(pw, stored) {
  try {
    const [algo, n, salt, h] = String(stored).split('$');
    if (algo !== 'scrypt') return false;
    const expected = Buffer.from(h, 'base64');
    const got = crypto.scryptSync(pw, Buffer.from(salt, 'base64'), expected.length, { ...SCRYPT, N: Number(n) });
    return crypto.timingSafeEqual(expected, got);
  } catch { return false; }
}
// Hachage factice pour égaliser le temps de réponse quand l'adresse n'existe pas
const DUMMY_HASH = hashPassword(crypto.randomBytes(12).toString('hex'));

function passwordProblem(pw, lang = 'fr') {
  const fr = lang !== 'en';
  if (typeof pw !== 'string' || pw.length < 12) return fr ? 'Le mot de passe doit contenir au moins 12 caractères.' : 'Password must be at least 12 characters.';
  if (pw.length > 200) return fr ? 'Mot de passe trop long.' : 'Password too long.';
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (kinds < 3) return fr ? 'Mélangez au moins 3 types : minuscules, majuscules, chiffres, symboles.' : 'Mix at least 3 of: lowercase, uppercase, digits, symbols.';
  return null;
}

const token = (n = 32) => crypto.randomBytes(n).toString('base64url');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const safeEqual = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/* ---------- Double authentification TOTP (RFC 6238, 30 s, 6 chiffres) ---------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) { value = (value << 8) | byte; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0; const out = [];
  for (const c of clean) { value = (value << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
function hotp(secret, counter) {
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
const newTotpSecret = () => base32Encode(crypto.randomBytes(20));
function verifyTotp(secret, code) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c) || !secret) return false;
  const t = Math.floor(Date.now() / 30000);
  return [-1, 0, 1].some((d) => safeEqual(hotp(secret, t + d), c));
}
const totpUri = (secret, email, issuer) => `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;

/* ---------- Secret TOTP chiffré au repos ---------- */
function sealText(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', DOCS_KEY, iv);
  const enc = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return `v1.${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${enc.toString('base64')}`;
}
function openText(sealed) {
  if (!sealed) return null;
  const [v, iv, tag, enc] = sealed.split('.');
  if (v !== 'v1') return null;
  const d = crypto.createDecipheriv('aes-256-gcm', DOCS_KEY, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64')), d.final()]).toString('utf8');
}

/* ---------- Coffre de documents : chaque fichier chiffré en AES-256-GCM avec un IV unique ---------- */
function storeEncrypted(buffer) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', DOCS_KEY, iv);
  const enc = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const storage = `${Date.now()}-${token(12)}.bin`;
  fs.writeFileSync(path.join(FILES_DIR, storage), enc, { mode: 0o600 });
  return { storage, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), sha256: crypto.createHash('sha256').update(buffer).digest('hex') };
}
function readDecrypted(doc) {
  const enc = fs.readFileSync(path.join(FILES_DIR, path.basename(doc.storage)));
  const d = crypto.createDecipheriv('aes-256-gcm', DOCS_KEY, Buffer.from(doc.iv, 'base64'));
  d.setAuthTag(Buffer.from(doc.tag, 'base64'));
  return Buffer.concat([d.update(enc), d.final()]);
}
function removeStored(doc) { try { fs.unlinkSync(path.join(FILES_DIR, path.basename(doc.storage))); } catch { /* déjà supprimé */ } }

// Types de fichiers acceptés : documents bureautiques, images, archives, journaux, configurations
const ALLOWED_EXT = /\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|txt|csv|md|log|json|xml|ya?ml|conf|cfg|ini|png|jpe?g|webp|gif|svg|zip|7z|tar|gz|tgz|pcap|pcapng|vsdx|drawio|eml|msg|key|pem|crt|cer|ovpn)$/i;

module.exports = {
  hashPassword, verifyPassword, DUMMY_HASH, passwordProblem, token, sha256, safeEqual,
  newTotpSecret, verifyTotp, totpUri, sealText, openText,
  storeEncrypted, readDecrypted, removeStored, ALLOWED_EXT,
};
