'use strict';
// Notifications e-mail via SMTP (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM).
// Sans configuration SMTP, les messages sont écrits dans les journaux du conteneur.
const nodemailer = require('nodemailer');
const { COMPANY, PUBLIC_URL } = require('./config');

let transport = null;
if (process.env.SMTP_HOST) {
  transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
}
const FROM = process.env.MAIL_FROM || `${COMPANY.name} <${COMPANY.email}>`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function layout(title, lines, cta) {
  const body = lines.map((l) => `<p style="margin:0 0 14px;line-height:1.55">${esc(l)}</p>`).join('');
  const button = cta ? `<p style="margin:22px 0"><a href="${esc(cta.url)}" style="background:#1d5bd6;color:#fff;text-decoration:none;padding:11px 18px;border-radius:6px;font-weight:600;display:inline-block">${esc(cta.label)}</a></p>` : '';
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;background:#f4f5f7;padding:28px 12px">
  <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e3e6ea;border-radius:8px;padding:28px;color:#14171c">
  <div style="font-weight:800;font-size:18px;letter-spacing:-.2px;margin-bottom:18px">${esc(COMPANY.name)}</div>
  <h1 style="font-size:19px;margin:0 0 16px">${esc(title)}</h1>${body}${button}
  <p style="color:#6b7280;font-size:12px;margin-top:26px;border-top:1px solid #eceef1;padding-top:14px">${esc(COMPANY.legal)} · ${esc(COMPANY.address)} · <a href="${PUBLIC_URL}" style="color:#6b7280">${PUBLIC_URL.replace(/^https?:\/\//, '')}</a></p>
  </div></div>`;
}

async function send(to, subject, lines, cta) {
  if (!to) return;
  const text = lines.join('\n\n') + (cta ? `\n\n${cta.label} : ${cta.url}` : '');
  if (!transport) { console.log(`[mail] → ${to} | ${subject}\n${text}\n`); return; }
  try { await transport.sendMail({ from: FROM, to, subject: `${subject} — ${COMPANY.name}`, text, html: layout(subject, lines, cta) }); }
  catch (e) { console.error('[mail] échec d\'envoi :', e.message); }
}

// Adresse de l'équipe pour les alertes internes (nouvelle demande, ticket critique, devis accepté…)
const TEAM = process.env.TEAM_EMAIL || COMPANY.email;

module.exports = { send, TEAM, enabled: () => !!transport };
