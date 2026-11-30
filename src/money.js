'use strict';
// Les prix du catalogue sont saisis en euros (centimes). Le franc CFA (XAF et XOF) a une parité fixe avec l'euro.
const EUR_TO_CFA = 655.957;

const COUNTRIES = [
  // Zone euro et Europe francophone
  ['FR', 'France', 'EUR'], ['BE', 'Belgique', 'EUR'], ['LU', 'Luxembourg', 'EUR'], ['CH', 'Suisse', 'EUR'], ['MC', 'Monaco', 'EUR'],
  // Afrique centrale (CEMAC — XAF)
  ['CM', 'Cameroun', 'XAF'], ['GA', 'Gabon', 'XAF'], ['CG', 'Congo', 'XAF'], ['TD', 'Tchad', 'XAF'], ['CF', 'Centrafrique', 'XAF'], ['GQ', 'Guinée équatoriale', 'XAF'],
  // Afrique de l'Ouest (UEMOA — XOF)
  ['SN', 'Sénégal', 'XOF'], ['CI', "Côte d'Ivoire", 'XOF'], ['BJ', 'Bénin', 'XOF'], ['BF', 'Burkina Faso', 'XOF'], ['ML', 'Mali', 'XOF'], ['NE', 'Niger', 'XOF'], ['TG', 'Togo', 'XOF'], ['GW', 'Guinée-Bissau', 'XOF'],
  // Autres pays francophones : facturés en euros
  ['CD', 'RD Congo', 'EUR'], ['GN', 'Guinée', 'EUR'], ['MG', 'Madagascar', 'EUR'], ['MA', 'Maroc', 'EUR'], ['TN', 'Tunisie', 'EUR'], ['DZ', 'Algérie', 'EUR'],
  ['MU', 'Maurice', 'EUR'], ['DJ', 'Djibouti', 'EUR'], ['KM', 'Comores', 'EUR'], ['RW', 'Rwanda', 'EUR'], ['BI', 'Burundi', 'EUR'], ['HT', 'Haïti', 'EUR'], ['CA', 'Canada', 'EUR'],
];
const COUNTRY = Object.fromEntries(COUNTRIES.map(([code, name, cur]) => [code, { code, name, currency: cur }]));
const currencyFor = (country) => (COUNTRY[country] || {}).currency || 'EUR';

// Convertit un montant catalogue (centimes d'euro) dans la devise du client.
// Pour le franc CFA (sans centimes), on stocke des « centimes » ×100 par cohérence et on arrondit à la centaine de francs.
function convert(eurCents, currency) {
  if (currency === 'EUR') return Math.round(eurCents);
  const fcfa = (eurCents / 100) * EUR_TO_CFA;
  return Math.round(fcfa / 100) * 100 * 100;
}
function format(cents, currency, lang = 'fr') {
  const locale = lang === 'en' ? 'en-GB' : 'fr-FR';
  const n = cents / 100;
  if (currency === 'EUR') return new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' }).format(n);
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(n)} FCFA`;
}
// Montant saisi par l'équipe (« 1 250,50 » ou « 1250.5 ») → centimes
function parseAmount(v) {
  const s = String(v ?? '').replace(/\s| /g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
}
function computeTotals(items, taxRate) {
  const lines = (Array.isArray(items) ? items : []).map((it) => {
    const qty = Math.max(0, Number(it.qty) || 0);
    const unit = Math.max(0, Math.round(Number(it.unit_cents) || 0));
    return { label: String(it.label || '').slice(0, 300), qty, unit_cents: unit, total_cents: Math.round(qty * unit) };
  }).filter((l) => l.label && l.qty > 0);
  const subtotal = lines.reduce((s, l) => s + l.total_cents, 0);
  const rate = Math.max(0, Math.min(50, Number(String(taxRate ?? '').replace(',', '.')) || 0));
  const tax = Math.round(subtotal * rate / 100);
  return { lines, subtotal, tax, total: subtotal + tax };
}

module.exports = { EUR_TO_CFA, COUNTRIES, COUNTRY, currencyFor, convert, format, parseAmount, computeTotals };
