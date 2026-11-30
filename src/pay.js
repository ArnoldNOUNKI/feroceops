'use strict';
/* Paiement des factures en ligne.
   - Carte bancaire : Stripe Checkout (STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET) — EUR, XAF et XOF.
   - Mobile Money (Orange Money, MTN MoMo, Moov, Wave…) : CinetPay (CINETPAY_API_KEY, CINETPAY_SITE_ID) — XAF et XOF.
   - Virement : coordonnées bancaires affichées (COMPANY_BANK) ; l'équipe valide le paiement à réception.
   Une facture n'est marquée payée qu'après confirmation vérifiée côté serveur (webhook signé ou vérification CinetPay). */
const crypto = require('crypto');
const { PUBLIC_URL, CLIENT_URL } = require('./config');
const { one, run, audit } = require('./db');

const stripeOn = () => !!process.env.STRIPE_SECRET_KEY;
const cinetpayOn = () => !!(process.env.CINETPAY_API_KEY && process.env.CINETPAY_SITE_ID);
const methodsFor = (currency) => ({ card: stripeOn(), mobile: cinetpayOn() && currency !== 'EUR', transfer: true });

// Montant attendu par le prestataire : centimes pour l'euro, francs entiers pour le franc CFA
const providerAmount = (cents, currency) => (currency === 'EUR' ? cents : Math.round(cents / 100));

async function stripeCheckout(inv, user) {
  const p = new URLSearchParams({
    mode: 'payment',
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': inv.currency.toLowerCase(),
    'line_items[0][price_data][unit_amount]': String(providerAmount(inv.total_cents, inv.currency)),
    'line_items[0][price_data][product_data][name]': `Facture ${inv.ref}`,
    customer_email: user.email,
    client_reference_id: String(inv.id),
    'metadata[invoice_id]': String(inv.id),
    success_url: `${CLIENT_URL}/espace/factures/${inv.id}?paiement=ok`,
    cancel_url: `${CLIENT_URL}/espace/factures/${inv.id}?paiement=annule`,
  });
  const r = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST', body: p,
    headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ? j.error.message : 'Stripe indisponible');
  run('INSERT INTO payments(invoice_id,provider,provider_ref,amount_cents,currency) VALUES(?,?,?,?,?)', inv.id, 'stripe', j.id, inv.total_cents, inv.currency);
  return j.url;
}

function verifyStripeSignature(raw, header) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !header) return false;
  const parts = Object.fromEntries(String(header).split(',').map((kv) => kv.split('=')));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  const sigs = String(header).split(',').filter((s) => s.startsWith('v1=')).map((s) => s.slice(3));
  return sigs.some((s) => s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
}

function markPaid(invoiceId, method, ref) {
  const inv = one('SELECT * FROM invoices WHERE id=?', invoiceId);
  if (!inv || inv.status !== 'a_payer') return inv;
  run("UPDATE invoices SET status='payee', paid_at=datetime('now'), payment_method=?, payment_ref=? WHERE id=?", method, ref, invoiceId);
  run("UPDATE payments SET status='paid' WHERE provider_ref=?", ref);
  audit(null, 'facture.payee', `${inv.ref} via ${method} (${ref})`, inv.org_id);
  return one('SELECT * FROM invoices WHERE id=?', invoiceId);
}

async function stripeWebhook(raw, sig) {
  if (!verifyStripeSignature(raw, sig)) { const e = new Error('Signature invalide'); e.status = 400; throw e; }
  const evt = JSON.parse(raw);
  if (evt.type === 'checkout.session.completed' && evt.data.object.payment_status === 'paid') {
    const s = evt.data.object;
    const inv = one('SELECT * FROM invoices WHERE id=?', Number(s.metadata && s.metadata.invoice_id));
    if (inv && s.amount_total === providerAmount(inv.total_cents, inv.currency) && s.currency.toUpperCase() === inv.currency) markPaid(inv.id, 'carte', s.id);
  }
  return { received: true };
}

const CP = 'https://api-checkout.cinetpay.com/v2';
async function cinetpayCheckout(inv, user, lang) {
  const tx = `FO${inv.id}-${Date.now()}`;
  const amount = Math.ceil(providerAmount(inv.total_cents, inv.currency) / 5) * 5; // CinetPay : multiple de 5
  const r = await fetch(`${CP}/payment`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      apikey: process.env.CINETPAY_API_KEY, site_id: process.env.CINETPAY_SITE_ID,
      transaction_id: tx, amount, currency: inv.currency, description: `Facture ${inv.ref}`.replace(/[^\w\s-]/g, ''),
      notify_url: `${PUBLIC_URL}/paiement/cinetpay/notify`, return_url: `${CLIENT_URL}/espace/factures/${inv.id}?paiement=verif`,
      channels: 'MOBILE_MONEY', lang: lang === 'en' ? 'en' : 'fr', customer_name: user.name, customer_email: user.email,
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.data || !j.data.payment_url) throw new Error(j.message || 'CinetPay indisponible');
  run('INSERT INTO payments(invoice_id,provider,provider_ref,amount_cents,currency) VALUES(?,?,?,?,?)', inv.id, 'cinetpay', tx, inv.total_cents, inv.currency);
  return j.data.payment_url;
}

// Notification CinetPay : on ne fait jamais confiance au contenu reçu, on interroge l'API pour l'état réel
async function cinetpayCheck(tx) {
  const pay = one("SELECT * FROM payments WHERE provider='cinetpay' AND provider_ref=?", String(tx || ''));
  if (!pay) return null;
  const r = await fetch(`${CP}/payment/check`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apikey: process.env.CINETPAY_API_KEY, site_id: process.env.CINETPAY_SITE_ID, transaction_id: pay.provider_ref }),
  });
  const j = await r.json().catch(() => ({}));
  if (j.code === '00' && j.data && j.data.status === 'ACCEPTED' && j.data.currency === pay.currency) {
    return markPaid(pay.invoice_id, `mobile money (${j.data.payment_method || 'MM'})`, pay.provider_ref);
  }
  if (j.data && j.data.status === 'REFUSED') run("UPDATE payments SET status='failed' WHERE id=?", pay.id);
  return null;
}

module.exports = { methodsFor, stripeCheckout, stripeWebhook, cinetpayCheckout, cinetpayCheck, markPaid, stripeOn, cinetpayOn };
