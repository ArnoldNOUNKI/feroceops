'use strict';
// Console de l'équipe FeroceOps (techniciens et administrateurs). Double authentification obligatoire.
const express = require('express');
const { db, one, all, run, nextRef, audit } = require('../db');
const W = require('../web');
const F = require('../files');
const T = require('../threads');
const S = require('../security');
const mail = require('../mail');
const pay = require('../pay');
const money = require('../money');
const { CATEGORIES, CATEGORY, UNITS } = require('../catalog');
const { PUBLIC_URL, CLIENT_URL, ADMIN_URL } = require('../config');
const R = require('../remote');

const r = express.Router();
r.use(W.requireStaff);
r.use((req, res, next) => { res.locals.area = 'console'; res.locals.counts = navCounts(); next(); });
const clean = (s, max = 200) => String(s ?? '').trim().slice(0, max);
const PRIOS = ['basse', 'normale', 'haute', 'critique'];
const notFound = (res) => res.status(404).render('error', { code: 404, message: res.locals.t('Élément introuvable.') });
const arr = (v) => (Array.isArray(v) ? v : v === undefined ? [] : [v]);
const staffList = () => all("SELECT id,name FROM users WHERE role IN ('tech','admin') AND active=1 ORDER BY name");
const ownersOf = (orgId) => all("SELECT email,name FROM users WHERE org_id=? AND active=1 AND org_role='owner'", orgId);
function navCounts() {
  return {
    requests: one("SELECT COUNT(*) n FROM requests WHERE status IN ('nouvelle','en_etude')").n,
    tickets: one("SELECT COUNT(*) n FROM tickets WHERE status IN ('ouvert','en_cours')").n,
    leads: one("SELECT COUNT(*) n FROM leads WHERE status='nouveau'").n,
    remote: one("SELECT COUNT(*) n FROM remote_sessions WHERE status='demandee'").n,
  };
}

/* ---------- Tableau de bord ---------- */
r.get('/', (req, res) => {
  const byCur = (sql) => all(sql).reduce((o, x) => ({ ...o, [x.currency]: x.s }), {});
  res.render('console/dashboard', {
    title: res.locals.t('Pilotage'),
    k: {
      newReq: one("SELECT COUNT(*) n FROM requests WHERE status='nouvelle'").n,
      openTk: one("SELECT COUNT(*) n FROM tickets WHERE status NOT IN ('resolu','ferme')").n,
      critTk: one("SELECT COUNT(*) n FROM tickets WHERE status NOT IN ('resolu','ferme') AND priority='critique'").n,
      quotesOut: one("SELECT COUNT(*) n FROM quotes WHERE status='envoye'").n,
      clients: one('SELECT COUNT(*) n FROM orgs').n,
      leads: one("SELECT COUNT(*) n FROM leads WHERE status='nouveau'").n,
    remote: one("SELECT COUNT(*) n FROM remote_sessions WHERE status='demandee'").n,
      due: byCur("SELECT currency, SUM(total_cents) s FROM invoices WHERE status='a_payer' GROUP BY currency"),
      mrr: byCur("SELECT currency, SUM(monthly_cents) s FROM contracts WHERE status='actif' GROUP BY currency"),
      paidMonth: byCur("SELECT currency, SUM(total_cents) s FROM invoices WHERE status='payee' AND paid_at >= date('now','start of month') GROUP BY currency"),
    },
    tickets: all("SELECT t.*, o.name org FROM tickets t JOIN orgs o ON o.id=t.org_id WHERE t.status NOT IN ('resolu','ferme') ORDER BY CASE t.priority WHEN 'critique' THEN 0 WHEN 'haute' THEN 1 WHEN 'normale' THEN 2 ELSE 3 END, t.updated_at LIMIT 8"),
    requests: all("SELECT r.*, o.name org FROM requests r JOIN orgs o ON o.id=r.org_id WHERE r.status IN ('nouvelle','en_etude') ORDER BY r.created_at LIMIT 8"),
    overdue: all("SELECT i.*, o.name org FROM invoices i JOIN orgs o ON o.id=i.org_id WHERE i.status='a_payer' AND i.due_date < date('now') ORDER BY i.due_date LIMIT 8"),
  });
});

/* ---------- Demandes de service ---------- */
r.get('/demandes', (req, res) => {
  const st = req.query.statut || 'actives';
  const mine = req.query.moi === '1';
  const where = [st === 'actives' ? "r.status NOT IN ('terminee','annulee')" : st === 'toutes' ? '1=1' : 'r.status=?'];
  const args = st === 'actives' || st === 'toutes' ? [] : [st];
  if (mine) { where.push('r.assignee_id=?'); args.push(req.user.id); }
  const rows = all(`SELECT r.*, o.name org, a.name assignee FROM requests r JOIN orgs o ON o.id=r.org_id LEFT JOIN users a ON a.id=r.assignee_id WHERE ${where.join(' AND ')} ORDER BY r.updated_at DESC LIMIT 300`, ...args);
  res.render('console/requests', { title: res.locals.t('Demandes'), rows, st, mine });
});
r.get('/demandes/:id', (req, res) => {
  const rq = one('SELECT r.*, o.name org, o.currency, s.name_fr, s.name_en, u.name author, u.email author_email FROM requests r JOIN orgs o ON o.id=r.org_id LEFT JOIN services s ON s.id=r.service_id LEFT JOIN users u ON u.id=r.user_id WHERE r.id=?', Number(req.params.id));
  if (!rq) return notFound(res);
  res.render('console/request', { title: rq.ref, rq, msgs: T.thread('request', rq.id, { staff: true }), staff: staffList(), quotes: all('SELECT * FROM quotes WHERE request_id=? ORDER BY id DESC', rq.id) });
});
r.post('/demandes/:id', (req, res) => {
  const rq = one('SELECT * FROM requests WHERE id=?', Number(req.params.id));
  if (!rq) return notFound(res);
  const status = W.STATUS.request[req.body.status] ? req.body.status : rq.status;
  const prio = PRIOS.includes(req.body.priority) ? req.body.priority : rq.priority;
  const assignee = Number(req.body.assignee_id) || null;
  run("UPDATE requests SET status=?, priority=?, assignee_id=?, updated_at=datetime('now') WHERE id=?", status, prio, assignee, rq.id);
  if (status !== rq.status) {
    audit(req, 'demande.statut', `${rq.ref} : ${rq.status} → ${status}`, rq.org_id);
    const u = one('SELECT email,name,lang FROM users WHERE id=?', rq.user_id);
    if (u) mail.send(u.email, `Votre demande ${rq.ref} : ${res.locals.t(W.STATUS.request[status][0])}`, [rq.title], { label: 'Suivre ma demande', url: `${CLIENT_URL}/espace/demandes/${rq.id}` });
  }
  W.flash(res, 'ok', res.locals.t('Demande mise à jour.'));
  res.redirect(`/console/demandes/${rq.id}`);
});
r.post('/demandes/:id/messages', F.accept('files'), W.requireCsrfAfterUpload, (req, res) => {
  const rq = one('SELECT * FROM requests WHERE id=?', Number(req.params.id));
  if (!rq) return notFound(res);
  const body = clean(req.body.body, 10000);
  const internal = req.body.internal ? 1 : 0;
  if (!body && !(req.files || []).length) return res.redirect(`/console/demandes/${rq.id}`);
  T.addMessage('request', rq.id, req.user.id, body || res.locals.t('Pièce jointe'), F.saveFiles(req.files, { orgId: rq.org_id, userId: req.user.id, folder: 'demandes', staffOnly: internal }), internal);
  if (!rq.assignee_id) run('UPDATE requests SET assignee_id=? WHERE id=?', req.user.id, rq.id);
  if (rq.status === 'nouvelle' && !internal) run("UPDATE requests SET status='en_etude' WHERE id=?", rq.id);
  if (!internal) { const u = one('SELECT email FROM users WHERE id=?', rq.user_id); if (u) mail.send(u.email, `Nouveau message sur votre demande ${rq.ref}`, [body], { label: 'Lire et répondre', url: `${CLIENT_URL}/espace/demandes/${rq.id}` }); }
  res.redirect(`/console/demandes/${rq.id}#fin`);
});

/* ---------- Tickets ---------- */
r.get('/tickets', (req, res) => {
  const st = req.query.statut || 'ouverts';
  const mine = req.query.moi === '1';
  const where = [st === 'ouverts' ? "t.status NOT IN ('resolu','ferme')" : st === 'tous' ? '1=1' : 't.status=?'];
  const args = st === 'ouverts' || st === 'tous' ? [] : [st];
  if (mine) { where.push('t.assignee_id=?'); args.push(req.user.id); }
  const rows = all(`SELECT t.*, o.name org, a.name assignee FROM tickets t JOIN orgs o ON o.id=t.org_id LEFT JOIN users a ON a.id=t.assignee_id WHERE ${where.join(' AND ')}
    ORDER BY CASE t.priority WHEN 'critique' THEN 0 WHEN 'haute' THEN 1 WHEN 'normale' THEN 2 ELSE 3 END, t.updated_at DESC LIMIT 300`, ...args);
  res.render('console/tickets', { title: res.locals.t('Tickets'), rows, st, mine });
});
r.get('/tickets/:id', (req, res) => {
  const tk = one('SELECT t.*, o.name org, a.name asset_name, a.address asset_address, u.name author, u.email author_email, u.phone author_phone FROM tickets t JOIN orgs o ON o.id=t.org_id LEFT JOIN assets a ON a.id=t.asset_id LEFT JOIN users u ON u.id=t.user_id WHERE t.id=?', Number(req.params.id));
  if (!tk) return notFound(res);
  res.render('console/ticket', { title: tk.ref, tk, msgs: T.thread('ticket', tk.id, { staff: true }), staff: staffList(), assets: all('SELECT id,name FROM assets WHERE org_id=? ORDER BY name', tk.org_id) });
});
r.post('/tickets/:id', (req, res) => {
  const tk = one('SELECT * FROM tickets WHERE id=?', Number(req.params.id));
  if (!tk) return notFound(res);
  const status = W.STATUS.ticket[req.body.status] ? req.body.status : tk.status;
  const assetId = Number(req.body.asset_id) || null;
  run("UPDATE tickets SET status=?, priority=?, assignee_id=?, category=?, asset_id=?, updated_at=datetime('now') WHERE id=?", status, PRIOS.includes(req.body.priority) ? req.body.priority : tk.priority,
    Number(req.body.assignee_id) || null, W.TICKET_CATS[req.body.category] ? req.body.category : tk.category, assetId && one('SELECT 1 FROM assets WHERE id=? AND org_id=?', assetId, tk.org_id) ? assetId : null, tk.id);
  if (status !== tk.status) {
    audit(req, 'ticket.statut', `${tk.ref} : ${tk.status} → ${status}`, tk.org_id);
    const u = one('SELECT email FROM users WHERE id=?', tk.user_id);
    if (u && ['resolu', 'en_attente'].includes(status)) mail.send(u.email, `Ticket ${tk.ref} : ${res.locals.t(W.STATUS.ticket[status][0])}`, [tk.subject], { label: 'Voir le ticket', url: `${CLIENT_URL}/espace/tickets/${tk.id}` });
  }
  W.flash(res, 'ok', res.locals.t('Ticket mis à jour.'));
  res.redirect(`/console/tickets/${tk.id}`);
});
r.post('/tickets/:id/messages', F.accept('files'), W.requireCsrfAfterUpload, (req, res) => {
  const tk = one('SELECT * FROM tickets WHERE id=?', Number(req.params.id));
  if (!tk) return notFound(res);
  const body = clean(req.body.body, 10000);
  const internal = req.body.internal ? 1 : 0;
  if (!body && !(req.files || []).length) return res.redirect(`/console/tickets/${tk.id}`);
  T.addMessage('ticket', tk.id, req.user.id, body || res.locals.t('Pièce jointe'), F.saveFiles(req.files, { orgId: tk.org_id, userId: req.user.id, folder: 'tickets', staffOnly: internal }), internal);
  const next = internal ? tk.status : (W.STATUS.ticket[req.body.then] ? req.body.then : (tk.status === 'ouvert' ? 'en_cours' : tk.status));
  run("UPDATE tickets SET status=?, assignee_id=COALESCE(assignee_id, ?) WHERE id=?", next, req.user.id, tk.id);
  if (!internal) { const u = one('SELECT email FROM users WHERE id=?', tk.user_id); if (u) mail.send(u.email, `Réponse à votre ticket ${tk.ref}`, [body], { label: 'Répondre', url: `${CLIENT_URL}/espace/tickets/${tk.id}` }); }
  res.redirect(`/console/tickets/${tk.id}#fin`);
});

/* ---------- Devis ---------- */
function itemsFromBody(b) {
  const labels = arr(b.item_label), qtys = arr(b.item_qty), units = arr(b.item_unit);
  return labels.map((l, i) => ({ label: l, qty: String(qtys[i] ?? '').replace(',', '.'), unit_cents: money.parseAmount(units[i]) }));
}
r.get('/devis', (req, res) => {
  const st = W.STATUS.quote[req.query.statut] ? req.query.statut : null;
  res.render('console/quotes', { title: res.locals.t('Devis'), st, rows: all(`SELECT q.*, o.name org FROM quotes q JOIN orgs o ON o.id=q.org_id ${st ? 'WHERE q.status=?' : ''} ORDER BY q.id DESC LIMIT 300`, ...(st ? [st] : [])) });
});
r.get('/devis/nouveau', (req, res) => {
  const rq = req.query.demande ? one('SELECT r.*, s.price_cents, s.unit, s.name_fr FROM requests r LEFT JOIN services s ON s.id=r.service_id WHERE r.id=?', Number(req.query.demande)) : null;
  const orgId = rq ? rq.org_id : Number(req.query.client) || null;
  const o = orgId ? one('SELECT * FROM orgs WHERE id=?', orgId) : null;
  const items = rq && rq.name_fr ? [{ label: rq.name_fr, qty: 1, unit_cents: money.convert(rq.price_cents || 0, o.currency) }] : [{ label: '', qty: 1, unit_cents: 0 }];
  res.render('console/quote-form', { title: res.locals.t('Nouveau devis'), q: { title: rq ? rq.title : '', org_id: orgId, request_id: rq ? rq.id : null, tax_rate: o && o.currency === 'EUR' ? 20 : (o && o.currency !== 'EUR' ? 19.25 : 0), notes: '', valid_until: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10), currency: o ? o.currency : 'EUR' }, items, orgs: all('SELECT id,name,currency FROM orgs ORDER BY name'), services: all('SELECT * FROM services WHERE active=1 ORDER BY sort'), kind: 'devis' });
});
r.post('/devis', (req, res) => {
  const o = one('SELECT * FROM orgs WHERE id=?', Number(req.body.org_id));
  if (!o) { W.flash(res, 'err', res.locals.t('Choisissez un client.')); return res.redirect('/console/devis/nouveau'); }
  const tot = money.computeTotals(itemsFromBody(req.body), req.body.tax_rate);
  const rqId = Number(req.body.request_id) || null;
  const id = run('INSERT INTO quotes(ref,org_id,request_id,title,currency,items,tax_rate,total_cents,notes,valid_until) VALUES(?,?,?,?,?,?,?,?,?,?)',
    nextRef('DEV'), o.id, rqId && one('SELECT 1 FROM requests WHERE id=? AND org_id=?', rqId, o.id) ? rqId : null, clean(req.body.title, 200) || 'Devis', o.currency, JSON.stringify(tot.lines),
    Math.max(0, Math.min(50, Number(String(req.body.tax_rate).replace(',', '.')) || 0)), tot.total, clean(req.body.notes, 4000), clean(req.body.valid_until, 10) || null).lastInsertRowid;
  audit(req, 'devis.cree', `#${id}`, o.id);
  if (req.body.send) return sendQuote(req, res, id);
  W.flash(res, 'ok', res.locals.t('Brouillon enregistré.'));
  res.redirect(`/console/devis/${id}`);
});
r.get('/devis/:id', (req, res) => {
  const q = one('SELECT q.*, o.name org, o.address org_address, o.tax_id org_tax, r.ref req_ref, u.name decider FROM quotes q JOIN orgs o ON o.id=q.org_id LEFT JOIN requests r ON r.id=q.request_id LEFT JOIN users u ON u.id=q.decided_by WHERE q.id=?', Number(req.params.id));
  if (!q) return notFound(res);
  if (q.status === 'brouillon' && req.query.modifier === '1') {
    return res.render('console/quote-form', { title: q.ref, q, items: JSON.parse(q.items), orgs: all('SELECT id,name,currency FROM orgs ORDER BY name'), services: all('SELECT * FROM services WHERE active=1 ORDER BY sort'), kind: 'devis' });
  }
  res.render('console/quote', { title: q.ref, q, items: JSON.parse(q.items), inv: one('SELECT id, ref FROM invoices WHERE quote_id=?', q.id) });
});
r.post('/devis/:id', (req, res) => {
  const q = one("SELECT * FROM quotes WHERE id=? AND status='brouillon'", Number(req.params.id));
  if (!q) return notFound(res);
  const tot = money.computeTotals(itemsFromBody(req.body), req.body.tax_rate);
  run('UPDATE quotes SET title=?, items=?, tax_rate=?, total_cents=?, notes=?, valid_until=? WHERE id=?', clean(req.body.title, 200) || q.title, JSON.stringify(tot.lines),
    Math.max(0, Math.min(50, Number(String(req.body.tax_rate).replace(',', '.')) || 0)), tot.total, clean(req.body.notes, 4000), clean(req.body.valid_until, 10) || null, q.id);
  if (req.body.send) return sendQuote(req, res, q.id);
  W.flash(res, 'ok', res.locals.t('Brouillon enregistré.'));
  res.redirect(`/console/devis/${q.id}`);
});
function sendQuote(req, res, id) {
  const q = one('SELECT * FROM quotes WHERE id=?', id);
  if (!q.total_cents) { W.flash(res, 'err', res.locals.t('Ajoutez au moins une ligne avec un montant avant d\'envoyer.')); return res.redirect(`/console/devis/${id}?modifier=1`); }
  run("UPDATE quotes SET status='envoye' WHERE id=?", id);
  if (q.request_id) run("UPDATE requests SET status='devis_envoye', updated_at=datetime('now') WHERE id=?", q.request_id);
  ownersOf(q.org_id).forEach((u) => mail.send(u.email, `Nouveau devis ${q.ref}`, [`Bonjour ${u.name},`, `Votre devis « ${q.title} » est disponible : ${money.format(q.total_cents, q.currency)} TTC. Vous pouvez le consulter et le valider en ligne.`], { label: 'Consulter le devis', url: `${CLIENT_URL}/espace/devis/${id}` }));
  audit(req, 'devis.envoye', q.ref, q.org_id);
  W.flash(res, 'ok', res.locals.t('Devis envoyé au client.'));
  res.redirect(`/console/devis/${id}`);
}
r.post('/devis/:id/envoyer', (req, res) => {
  const q = one("SELECT * FROM quotes WHERE id=? AND status='brouillon'", Number(req.params.id));
  if (!q) return notFound(res);
  sendQuote(req, res, q.id);
});

/* ---------- Factures ---------- */
r.get('/factures', (req, res) => {
  const st = W.STATUS.invoice[req.query.statut] ? req.query.statut : null;
  res.render('console/invoices', { title: res.locals.t('Factures'), st, rows: all(`SELECT i.*, o.name org FROM invoices i JOIN orgs o ON o.id=i.org_id ${st ? 'WHERE i.status=?' : ''} ORDER BY i.id DESC LIMIT 300`, ...(st ? [st] : [])) });
});
r.get('/factures/nouvelle', (req, res) => {
  const orgId = Number(req.query.client) || null;
  const o = orgId ? one('SELECT * FROM orgs WHERE id=?', orgId) : null;
  // Facture de contrat : reprend les abonnements actifs du client
  const contracts = o ? all("SELECT * FROM contracts WHERE org_id=? AND status='actif'", o.id) : [];
  const month = new Date().toLocaleDateString(res.locals.lang === 'en' ? 'en-GB' : 'fr-FR', { month: 'long', year: 'numeric' });
  const items = contracts.length ? contracts.map((c) => ({ label: `${c.label} — ${month}`, qty: 1, unit_cents: c.monthly_cents })) : [{ label: '', qty: 1, unit_cents: 0 }];
  res.render('console/quote-form', { title: res.locals.t('Nouvelle facture'), q: { title: contracts.length ? `Infogérance — ${month}` : '', org_id: orgId, tax_rate: o && o.currency === 'EUR' ? 20 : (o ? 19.25 : 0), notes: '', valid_until: new Date(Date.now() + 15 * 864e5).toISOString().slice(0, 10), currency: o ? o.currency : 'EUR' }, items, orgs: all('SELECT id,name,currency FROM orgs ORDER BY name'), services: all('SELECT * FROM services WHERE active=1 ORDER BY sort'), kind: 'facture' });
});
r.post('/factures', (req, res) => {
  const o = one('SELECT * FROM orgs WHERE id=?', Number(req.body.org_id));
  if (!o) { W.flash(res, 'err', res.locals.t('Choisissez un client.')); return res.redirect('/console/factures/nouvelle'); }
  const tot = money.computeTotals(itemsFromBody(req.body), req.body.tax_rate);
  if (!tot.total) { W.flash(res, 'err', res.locals.t('Ajoutez au moins une ligne avec un montant.')); return res.redirect(`/console/factures/nouvelle?client=${o.id}`); }
  const ref = nextRef('FAC');
  const id = run('INSERT INTO invoices(ref,org_id,title,currency,items,tax_rate,total_cents,due_date) VALUES(?,?,?,?,?,?,?,?)', ref, o.id, clean(req.body.title, 200) || 'Facture', o.currency, JSON.stringify(tot.lines),
    Math.max(0, Math.min(50, Number(String(req.body.tax_rate).replace(',', '.')) || 0)), tot.total, clean(req.body.valid_until, 10) || null).lastInsertRowid;
  ownersOf(o.id).forEach((u) => mail.send(u.email, `Nouvelle facture ${ref}`, [`Bonjour ${u.name},`, `Votre facture « ${clean(req.body.title, 200)} » de ${money.format(tot.total, o.currency)} est disponible et payable en ligne.`], { label: 'Voir et payer', url: `${CLIENT_URL}/espace/factures/${id}` }));
  audit(req, 'facture.emise', ref, o.id);
  W.flash(res, 'ok', res.locals.t('Facture {ref} émise et envoyée au client.', { ref }));
  res.redirect(`/console/factures/${id}`);
});
r.get('/factures/:id', (req, res) => {
  const inv = one('SELECT i.*, o.name org, o.address org_address, o.tax_id org_tax FROM invoices i JOIN orgs o ON o.id=i.org_id WHERE i.id=?', Number(req.params.id));
  if (!inv) return notFound(res);
  res.render('console/invoice', { title: inv.ref, inv, items: JSON.parse(inv.items), payments: all('SELECT * FROM payments WHERE invoice_id=? ORDER BY id DESC', inv.id) });
});
r.post('/factures/:id/encaisser', (req, res) => {
  const inv = one("SELECT * FROM invoices WHERE id=? AND status='a_payer'", Number(req.params.id));
  if (!inv) return notFound(res);
  const method = ['virement', 'especes', 'cheque', 'mobile money', 'carte'].includes(req.body.method) ? req.body.method : 'virement';
  const ref = clean(req.body.ref, 80) || `MANUEL-${Date.now()}`;
  run("UPDATE invoices SET status='payee', paid_at=datetime('now'), payment_method=?, payment_ref=? WHERE id=?", method, ref, inv.id);
  audit(req, 'facture.encaissee', `${inv.ref} — ${method} ${ref}`, inv.org_id);
  W.flash(res, 'ok', res.locals.t('Paiement enregistré.'));
  res.redirect(`/console/factures/${inv.id}`);
});
r.post('/factures/:id/annuler', W.requireAdmin, (req, res) => {
  const inv = one("SELECT * FROM invoices WHERE id=? AND status='a_payer'", Number(req.params.id));
  if (!inv) return notFound(res);
  run("UPDATE invoices SET status='annulee' WHERE id=?", inv.id);
  audit(req, 'facture.annulee', inv.ref, inv.org_id);
  res.redirect(`/console/factures/${inv.id}`);
});

/* ---------- Clients ---------- */
r.get('/clients', (req, res) => {
  const q = clean(req.query.q, 80);
  const rows = all(`SELECT o.*, (SELECT COUNT(*) FROM users u WHERE u.org_id=o.id) users,
    (SELECT COUNT(*) FROM tickets t WHERE t.org_id=o.id AND t.status NOT IN ('resolu','ferme')) open_tk,
    (SELECT COALESCE(SUM(monthly_cents),0) FROM contracts c WHERE c.org_id=o.id AND c.status='actif') mrr,
    (SELECT COALESCE(SUM(total_cents),0) FROM invoices i WHERE i.org_id=o.id AND i.status='a_payer') due
    FROM orgs o ${q ? 'WHERE o.name LIKE ?' : ''} ORDER BY o.name`, ...(q ? [`%${q}%`] : []));
  res.render('console/clients', { title: res.locals.t('Clients'), rows, q });
});
r.post('/clients', (req, res) => {
  const t = res.locals.t;
  const name = clean(req.body.name, 120), country = clean(req.body.country, 2).toUpperCase(), email = clean(req.body.email, 254).toLowerCase(), contact = clean(req.body.contact, 120);
  if (!name || !money.COUNTRY[country]) { W.flash(res, 'err', t('Nom et pays requis.')); return res.redirect('/console/clients'); }
  if (email && one('SELECT 1 FROM users WHERE email=?', email)) { W.flash(res, 'err', t('Cette adresse a déjà un compte.')); return res.redirect('/console/clients'); }
  const id = db.transaction(() => {
    const oid = run('INSERT INTO orgs(name,country,currency,phone) VALUES(?,?,?,?)', name, country, money.currencyFor(country), clean(req.body.phone, 40)).lastInsertRowid;
    if (email && contact) invite(req, res, { email, name: contact, orgId: oid, role: 'client', orgRole: 'owner', orgName: name });
    if (req.body.lead_id) run("UPDATE leads SET status='converti' WHERE id=?", Number(req.body.lead_id));
    return oid;
  })();
  audit(req, 'client.cree', name, id);
  W.flash(res, 'ok', email ? t('Client créé et invitation envoyée.') : t('Client créé.'));
  res.redirect(`/console/clients/${id}`);
});
function invite(req, res, { email, name, orgId, role, orgRole, orgName }) {
  const raw = S.token(32);
  run("INSERT INTO users(email,name,password_hash,role,org_role,org_id,reset_hash,reset_expires) VALUES(?,?,?,?,?,?,?,datetime('now','+72 hours'))", email, name, S.hashPassword(S.token(24)), role, orgRole, orgId, S.sha256(raw));
  mail.send(email, role === 'client' ? `Votre espace client ${orgName}` : 'Votre accès à la console FeroceOps', [`Bonjour ${name},`,
    role === 'client' ? `Votre espace client a été ouvert. Choisissez votre mot de passe pour y accéder (lien valable 72 heures).` : `Un compte équipe a été créé pour vous. Choisissez votre mot de passe puis activez la double authentification (lien valable 72 heures).`],
  { label: 'Activer mon accès', url: `${role === 'client' ? CLIENT_URL : ADMIN_URL}/reinitialisation/${raw}` });
}
r.get('/clients/:id', (req, res) => {
  const o = one('SELECT * FROM orgs WHERE id=?', Number(req.params.id));
  if (!o) return notFound(res);
  res.render('console/client', {
    title: o.name, o,
    members: all('SELECT id,name,email,phone,org_role,active,totp_enabled,last_login FROM users WHERE org_id=? ORDER BY org_role DESC, name', o.id),
    contracts: all('SELECT * FROM contracts WHERE org_id=? ORDER BY status, id DESC', o.id),
    assets: all('SELECT * FROM assets WHERE org_id=? ORDER BY kind, name', o.id),
    docs: all('SELECT d.*, u.name uploader FROM documents d LEFT JOIN users u ON u.id=d.uploader_id WHERE d.org_id=? ORDER BY d.id DESC LIMIT 50', o.id),
    requests: all('SELECT * FROM requests WHERE org_id=? ORDER BY id DESC LIMIT 10', o.id),
    tickets: all('SELECT * FROM tickets WHERE org_id=? ORDER BY id DESC LIMIT 10', o.id),
    invoices: all('SELECT * FROM invoices WHERE org_id=? ORDER BY id DESC LIMIT 10', o.id),
    services: all('SELECT id,name_fr,price_cents,unit,sla FROM services WHERE active=1 ORDER BY sort'),
  });
});
r.post('/clients/:id', (req, res) => {
  const o = one('SELECT * FROM orgs WHERE id=?', Number(req.params.id));
  if (!o) return notFound(res);
  const country = money.COUNTRY[clean(req.body.country, 2).toUpperCase()] ? clean(req.body.country, 2).toUpperCase() : o.country;
  const currency = ['EUR', 'XAF', 'XOF'].includes(req.body.currency) ? req.body.currency : o.currency;
  run('UPDATE orgs SET name=?, country=?, currency=?, address=?, tax_id=?, phone=?, notes=? WHERE id=?', clean(req.body.name, 120) || o.name, country, currency, clean(req.body.address, 400), clean(req.body.tax_id, 60), clean(req.body.phone, 40), clean(req.body.notes, 4000), o.id);
  audit(req, 'client.modifie', o.name, o.id);
  W.flash(res, 'ok', res.locals.t('Fiche client enregistrée.'));
  res.redirect(`/console/clients/${o.id}`);
});
r.post('/clients/:id/contacts', (req, res) => {
  const o = one('SELECT * FROM orgs WHERE id=?', Number(req.params.id));
  const email = clean(req.body.email, 254).toLowerCase(), name = clean(req.body.name, 120);
  if (!o || !name || !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email) || one('SELECT 1 FROM users WHERE email=?', email)) { W.flash(res, 'err', res.locals.t('Adresse invalide ou déjà utilisée.')); return res.redirect(`/console/clients/${req.params.id}`); }
  invite(req, res, { email, name, orgId: o.id, role: 'client', orgRole: req.body.org_role === 'owner' ? 'owner' : 'member', orgName: o.name });
  audit(req, 'client.invitation', email, o.id);
  W.flash(res, 'ok', res.locals.t('Invitation envoyée à {email}.', { email }));
  res.redirect(`/console/clients/${o.id}`);
});
r.post('/clients/:id/contrats', (req, res) => {
  const o = one('SELECT * FROM orgs WHERE id=?', Number(req.params.id));
  if (!o) return notFound(res);
  const svc = one('SELECT * FROM services WHERE id=?', Number(req.body.service_id) || 0);
  const label = clean(req.body.label, 200) || (svc ? svc.name_fr : '');
  if (!label) return res.redirect(`/console/clients/${o.id}`);
  run('INSERT INTO contracts(org_id,service_id,label,monthly_cents,currency,sla,start_date,end_date) VALUES(?,?,?,?,?,?,?,?)', o.id, svc ? svc.id : null, label, money.parseAmount(req.body.monthly), o.currency,
    clean(req.body.sla, 200) || (svc ? svc.sla : ''), clean(req.body.start_date, 10) || new Date().toISOString().slice(0, 10), clean(req.body.end_date, 10) || null);
  audit(req, 'contrat.cree', label, o.id);
  res.redirect(`/console/clients/${o.id}#contrats`);
});
r.post('/contrats/:id', (req, res) => {
  const c = one('SELECT * FROM contracts WHERE id=?', Number(req.params.id));
  if (!c) return notFound(res);
  if (W.STATUS.contract[req.body.status]) run('UPDATE contracts SET status=? WHERE id=?', req.body.status, c.id);
  audit(req, 'contrat.statut', `${c.label} → ${req.body.status}`, c.org_id);
  res.redirect(`/console/clients/${c.org_id}#contrats`);
});
r.post('/clients/:id/parc', (req, res) => {
  const o = one('SELECT * FROM orgs WHERE id=?', Number(req.params.id));
  const name = clean(req.body.name, 120);
  if (!o || !name) return res.redirect(`/console/clients/${req.params.id}`);
  run('INSERT INTO assets(org_id,kind,name,address,os,location,notes,status,managed) VALUES(?,?,?,?,?,?,?,?,1)', o.id, W.ASSET_KINDS[req.body.kind] ? req.body.kind : 'autre', name,
    clean(req.body.address, 200), clean(req.body.os, 120), clean(req.body.location, 120), clean(req.body.notes, 2000), W.STATUS.asset[req.body.status] ? req.body.status : 'ok');
  audit(req, 'parc.ajout', name, o.id);
  res.redirect(`/console/clients/${o.id}#parc`);
});
r.post('/parc/:id', (req, res) => {
  const a = one('SELECT * FROM assets WHERE id=?', Number(req.params.id));
  if (!a) return notFound(res);
  if (req.body.delete) { run('DELETE FROM assets WHERE id=?', a.id); audit(req, 'parc.suppression', a.name, a.org_id); }
  else run('UPDATE assets SET status=?, managed=? WHERE id=?', W.STATUS.asset[req.body.status] ? req.body.status : a.status, req.body.managed ? 1 : 0, a.id);
  res.redirect(`/console/clients/${a.org_id}#parc`);
});
r.post('/clients/:id/documents', F.accept('files'), W.requireCsrfAfterUpload, (req, res) => {
  const o = one('SELECT * FROM orgs WHERE id=?', Number(req.params.id));
  if (!o) return notFound(res);
  const folder = ['general', 'contrats', 'rapports', 'acces'].includes(req.body.folder) ? req.body.folder : 'rapports';
  const docs = F.saveFiles(req.files, { orgId: o.id, userId: req.user.id, folder, staffOnly: req.body.staff_only ? 1 : 0 });
  docs.forEach((d) => audit(req, 'document.depose', d.name, o.id));
  if (docs.length && !req.body.staff_only) ownersOf(o.id).forEach((u) => mail.send(u.email, 'Nouveau document disponible', [`${docs.map((d) => d.name).join(', ')}`], { label: 'Ouvrir mes documents', url: `${CLIENT_URL}/espace/documents` }));
  res.redirect(`/console/clients/${o.id}#documents`);
});
r.get('/documents/:id', (req, res) => {
  const d = one('SELECT * FROM documents WHERE id=?', Number(req.params.id));
  if (!d) return notFound(res);
  audit(req, 'document.telecharge', d.name, d.org_id);
  F.sendDoc(res, d);
});

/* ---------- Prises en main à distance ---------- */
const remoteRow = (id) => one(`SELECT s.*, o.name org, u.name client, u.email client_email, u.phone client_phone, t.ref ticket_ref, k.name tech
  FROM remote_sessions s JOIN orgs o ON o.id=s.org_id LEFT JOIN users u ON u.id=s.user_id LEFT JOIN tickets t ON t.id=s.ticket_id LEFT JOIN users k ON k.id=s.tech_id WHERE s.id=?`, id);
r.get('/prises-en-main', (req, res) => {
  res.render('console/remote', {
    title: res.locals.t('Prises en main'), enabled: R.enabled(), host: R.HOST,
    active: all(`SELECT s.*, o.name org, k.name tech FROM remote_sessions s JOIN orgs o ON o.id=s.org_id LEFT JOIN users k ON k.id=s.tech_id WHERE s.status IN ('demandee','en_cours') ORDER BY s.status='en_cours', s.id`),
    history: all(`SELECT s.*, o.name org, k.name tech FROM remote_sessions s JOIN orgs o ON o.id=s.org_id LEFT JOIN users k ON k.id=s.tech_id WHERE s.status NOT IN ('demandee','en_cours') ORDER BY s.id DESC LIMIT 100`),
  });
});
r.get('/prises-en-main/:id', (req, res) => {
  const sess = remoteRow(Number(req.params.id));
  if (!sess) return notFound(res);
  res.render('console/remote-session', { title: sess.ref, sess, creds: null });
});
// Les identifiants ne sont déchiffrés qu'à la demande du technicien, et chaque affichage est journalisé
function revealCreds(req, res, sess) {
  const creds = sess.secret ? JSON.parse(S.openText(sess.secret)) : null;
  audit(req, 'prise_en_main.identifiants_affiches', sess.ref, sess.org_id);
  res.set('Cache-Control', 'no-store');
  res.render('console/remote-session', { title: sess.ref, sess: remoteRow(sess.id), creds });
}
r.post('/prises-en-main/:id/prendre', (req, res) => {
  const sess = one("SELECT * FROM remote_sessions WHERE id=? AND status IN ('demandee','en_cours')", Number(req.params.id));
  if (!sess) return notFound(res);
  if (sess.status === 'demandee') {
    run("UPDATE remote_sessions SET status='en_cours', tech_id=?, started_at=datetime('now') WHERE id=?", req.user.id, sess.id);
    audit(req, 'prise_en_main.demarree', sess.ref, sess.org_id);
    const u = one('SELECT email, name FROM users WHERE id=?', sess.user_id);
    if (u) mail.send(u.email, `Un technicien se connecte à votre appareil (${sess.ref})`, [`${req.user.name} va se connecter dans un instant. Acceptez la connexion dans RustDesk.`, 'Vous pouvez retirer votre autorisation à tout moment depuis votre espace ou en fermant RustDesk.'], { label: 'Suivre la session', url: `${CLIENT_URL}/espace/prise-en-main` });
  }
  revealCreds(req, res, sess);
});
r.post('/prises-en-main/:id/terminer', (req, res) => {
  const sess = one("SELECT * FROM remote_sessions WHERE id=? AND status IN ('demandee','en_cours')", Number(req.params.id));
  if (!sess) return notFound(res);
  const summary = clean(req.body.summary, 5000);
  if (!summary) { W.flash(res, 'err', res.locals.t('Rédigez un compte rendu avant de clore la session.')); return res.redirect(`/console/prises-en-main/${sess.id}`); }
  run("UPDATE remote_sessions SET status='terminee', secret=NULL, summary=?, ended_at=datetime('now'), ended_by='technicien', tech_id=COALESCE(tech_id, ?) WHERE id=?", summary, req.user.id, sess.id);
  if (sess.ticket_id) T.addMessage('ticket', sess.ticket_id, req.user.id, `${res.locals.t('Compte rendu de la prise en main')} ${sess.ref} :\n${summary}`);
  audit(req, 'prise_en_main.terminee', sess.ref, sess.org_id);
  const u = one('SELECT email FROM users WHERE id=?', sess.user_id);
  if (u) mail.send(u.email, `Prise en main ${sess.ref} terminée`, [summary, 'Par sécurité, fermez RustDesk : un nouveau mot de passe sera généré à la prochaine ouverture.'], { label: 'Mon espace', url: `${CLIENT_URL}/espace/prise-en-main` });
  W.flash(res, 'ok', res.locals.t('Session close. Les identifiants ont été effacés.'));
  res.redirect('/console/prises-en-main');
});

/* ---------- Prospects (formulaire de devis du site) ---------- */
r.get('/prospects', (req, res) => {
  res.render('console/leads', { title: res.locals.t('Prospects'), rows: all('SELECT * FROM leads ORDER BY id DESC LIMIT 300') });
});
r.post('/prospects/:id', (req, res) => {
  if (W.STATUS.lead[req.body.status]) run('UPDATE leads SET status=? WHERE id=?', req.body.status, Number(req.params.id));
  res.redirect('/console/prospects');
});

/* ---------- Catalogue (administrateurs) ---------- */
r.get('/catalogue', W.requireAdmin, (req, res) => {
  res.render('console/catalogue', { title: res.locals.t('Catalogue'), rows: all('SELECT * FROM services ORDER BY category, sort'), CATEGORIES });
});
r.get('/catalogue/:id', W.requireAdmin, (req, res) => {
  const s = req.params.id === 'nouveau' ? { id: null, slug: '', category: 'infogerance', name_fr: '', name_en: '', summary_fr: '', summary_en: '', details_fr: '', details_en: '', price_cents: 0, unit: 'forfait', sla: '', active: 1, sort: 500 } : one('SELECT * FROM services WHERE id=?', Number(req.params.id));
  if (!s) return notFound(res);
  res.render('console/service-form', { title: s.id ? s.name_fr : res.locals.t('Nouveau service'), s, CATEGORIES, UNITS });
});
r.post('/catalogue/:id', W.requireAdmin, (req, res) => {
  const b = req.body;
  const slug = clean(b.slug, 80).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `service-${Date.now()}`;
  const v = [slug, CATEGORY[b.category] ? b.category : 'infogerance', clean(b.name_fr, 160), clean(b.name_en, 160) || clean(b.name_fr, 160), clean(b.summary_fr, 400), clean(b.summary_en, 400),
    clean(b.details_fr, 8000), clean(b.details_en, 8000), money.parseAmount(b.price), UNITS[b.unit] ? b.unit : 'forfait', clean(b.sla, 200), b.active ? 1 : 0, Number(b.sort) || 100];
  if (!v[2]) { W.flash(res, 'err', res.locals.t('Le nom du service est requis.')); return res.redirect(`/console/catalogue/${req.params.id}`); }
  try {
    if (req.params.id === 'nouveau') run('INSERT INTO services(slug,category,name_fr,name_en,summary_fr,summary_en,details_fr,details_en,price_cents,unit,sla,active,sort) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', ...v);
    else run('UPDATE services SET slug=?,category=?,name_fr=?,name_en=?,summary_fr=?,summary_en=?,details_fr=?,details_en=?,price_cents=?,unit=?,sla=?,active=?,sort=? WHERE id=?', ...v, Number(req.params.id));
  } catch (e) { W.flash(res, 'err', res.locals.t('Cet identifiant d\'adresse est déjà utilisé.')); return res.redirect(`/console/catalogue/${req.params.id}`); }
  audit(req, 'catalogue.modifie', v[2]);
  W.flash(res, 'ok', res.locals.t('Service enregistré.'));
  res.redirect('/console/catalogue');
});

/* ---------- Équipe interne (administrateurs) ---------- */
r.get('/equipe', W.requireAdmin, (req, res) => {
  res.render('console/staff', { title: res.locals.t('Équipe'), rows: all("SELECT id,name,email,role,active,totp_enabled,last_login FROM users WHERE role IN ('tech','admin') ORDER BY role, name") });
});
r.post('/equipe', W.requireAdmin, (req, res) => {
  const email = clean(req.body.email, 254).toLowerCase(), name = clean(req.body.name, 120);
  if (!name || !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email) || one('SELECT 1 FROM users WHERE email=?', email)) { W.flash(res, 'err', res.locals.t('Adresse invalide ou déjà utilisée.')); return res.redirect('/console/equipe'); }
  invite(req, res, { email, name, orgId: null, role: req.body.role === 'admin' ? 'admin' : 'tech', orgRole: 'owner', orgName: '' });
  audit(req, 'equipe.creation', `${email} (${req.body.role})`);
  W.flash(res, 'ok', res.locals.t('Invitation envoyée à {email}.', { email }));
  res.redirect('/console/equipe');
});
r.post('/equipe/:id', W.requireAdmin, (req, res) => {
  const u = one("SELECT * FROM users WHERE id=? AND role IN ('tech','admin')", Number(req.params.id));
  if (!u || u.id === req.user.id) return res.redirect('/console/equipe');
  if (req.body.action === 'toggle') { run('UPDATE users SET active=? WHERE id=?', u.active ? 0 : 1, u.id); if (u.active) run('DELETE FROM sessions WHERE user_id=?', u.id); }
  if (req.body.action === 'role') run('UPDATE users SET role=? WHERE id=?', u.role === 'admin' ? 'tech' : 'admin', u.id);
  if (req.body.action === 'reset2fa') { run('UPDATE users SET totp_enabled=0, totp_secret=NULL WHERE id=?', u.id); run('DELETE FROM sessions WHERE user_id=?', u.id); }
  audit(req, `equipe.${req.body.action}`, u.email);
  res.redirect('/console/equipe');
});

/* ---------- Journal d'audit (administrateurs) ---------- */
r.get('/journal', W.requireAdmin, (req, res) => {
  const p = W.paginate(req, 50);
  const q = clean(req.query.q, 80);
  const where = q ? 'WHERE a.action LIKE ? OR a.detail LIKE ? OR u.email LIKE ?' : '';
  const args = q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [];
  const rows = all(`SELECT a.*, u.name, u.email, o.name org FROM audit a LEFT JOIN users u ON u.id=a.user_id LEFT JOIN orgs o ON o.id=a.org_id ${where} ORDER BY a.id DESC LIMIT ? OFFSET ?`, ...args, p.limit + 1, p.offset);
  res.render('console/audit', { title: res.locals.t('Journal d\'audit'), rows: rows.slice(0, p.limit), more: rows.length > p.limit, page: p.page, q });
});

module.exports = r;
