'use strict';
// Espace client : tout est filtré sur l'organisation de l'utilisateur connecté.
const express = require('express');
const { db, one, all, run, nextRef, audit } = require('../db');
const W = require('../web');
const F = require('../files');
const T = require('../threads');
const S = require('../security');
const mail = require('../mail');
const pay = require('../pay');
const { CATEGORIES } = require('../catalog');
const R = require('../remote');
const { PUBLIC_URL, CLIENT_URL, ADMIN_URL } = require('../config');

const r = express.Router();
r.use(W.requireClient);
const clean = (s, max = 200) => String(s ?? '').trim().slice(0, max);
const PRIOS = ['basse', 'normale', 'haute', 'critique'];
const org = (req) => one('SELECT * FROM orgs WHERE id=?', req.user.org_id);
const notFound = (res) => res.status(404).render('error', { code: 404, message: res.locals.t('Élément introuvable.') });
r.use((req, res, next) => { res.locals.org = org(req); res.locals.area = 'portal'; next(); });

/* ---------- Tableau de bord ---------- */
r.get('/', (req, res) => {
  const o = req.user.org_id;
  const stats = {
    requests: one("SELECT COUNT(*) n FROM requests WHERE org_id=? AND status NOT IN ('terminee','annulee')", o).n,
    tickets: one("SELECT COUNT(*) n FROM tickets WHERE org_id=? AND status NOT IN ('resolu','ferme')", o).n,
    quotes: one("SELECT COUNT(*) n FROM quotes WHERE org_id=? AND status='envoye'", o).n,
    due: one("SELECT COUNT(*) n, COALESCE(SUM(total_cents),0) s FROM invoices WHERE org_id=? AND status='a_payer'", o),
    assets: one("SELECT COUNT(*) n, SUM(status IN ('attention','incident')) bad FROM assets WHERE org_id=?", o),
    contracts: one("SELECT COUNT(*) n, COALESCE(SUM(monthly_cents),0) s FROM contracts WHERE org_id=? AND status='actif'", o),
  };
  const openTickets = all("SELECT * FROM tickets WHERE org_id=? AND status NOT IN ('resolu','ferme') ORDER BY updated_at DESC LIMIT 5", o);
  const activeReq = all("SELECT r.*, s.name_fr, s.name_en FROM requests r LEFT JOIN services s ON s.id=r.service_id WHERE r.org_id=? AND r.status NOT IN ('terminee','annulee') ORDER BY r.updated_at DESC LIMIT 5", o);
  const pendingQuotes = all("SELECT * FROM quotes WHERE org_id=? AND status='envoye' ORDER BY id DESC LIMIT 5", o);
  const unpaid = all("SELECT * FROM invoices WHERE org_id=? AND status='a_payer' ORDER BY due_date LIMIT 5", o);
  res.render('portal/dashboard', { title: res.locals.t('Tableau de bord'), stats, openTickets, activeReq, pendingQuotes, unpaid });
});

/* ---------- Catalogue et commande ---------- */
r.get('/catalogue', (req, res) => {
  res.render('portal/catalogue', { title: res.locals.t('Commander un service'), categories: CATEGORIES, rows: all('SELECT * FROM services WHERE active=1 ORDER BY sort') });
});
r.get('/demandes/nouvelle', (req, res) => {
  const svc = req.query.service ? one('SELECT * FROM services WHERE slug=? AND active=1', req.query.service) : null;
  res.render('portal/request-new', { title: res.locals.t('Nouvelle demande'), svc, services: all('SELECT * FROM services WHERE active=1 ORDER BY sort'), v: {}, error: null });
});
r.post('/demandes', F.accept('files'), W.requireCsrfAfterUpload, (req, res) => {
  const t = res.locals.t;
  const svc = one('SELECT * FROM services WHERE id=? AND active=1', Number(req.body.service_id) || 0);
  const v = { title: clean(req.body.title, 160), details: clean(req.body.details, 10000), priority: PRIOS.includes(req.body.priority) ? req.body.priority : 'normale' };
  if (!v.title && svc) v.title = res.locals.svcName(svc);
  if (!v.title || v.details.length < 10) {
    return res.status(400).render('portal/request-new', { title: t('Nouvelle demande'), svc, services: all('SELECT * FROM services WHERE active=1 ORDER BY sort'), v, error: t('Décrivez votre besoin en quelques phrases (10 caractères minimum).') });
  }
  const id = db.transaction(() => {
    const ref = nextRef('DEM');
    const rid = run('INSERT INTO requests(ref,org_id,user_id,service_id,title,details,priority) VALUES(?,?,?,?,?,?,?)', ref, req.user.org_id, req.user.id, svc ? svc.id : null, v.title, v.details, v.priority).lastInsertRowid;
    const docs = F.saveFiles(req.files, { orgId: req.user.org_id, userId: req.user.id, folder: 'demandes' });
    if (docs.length) T.addMessage('request', rid, req.user.id, t('Pièces jointes à la demande'), docs);
    return rid;
  })();
  const rq = one('SELECT * FROM requests WHERE id=?', id);
  audit(req, 'demande.creee', rq.ref);
  mail.send(mail.TEAM, `Nouvelle demande ${rq.ref} — ${res.locals.org.name}`, [rq.title, `Priorité : ${rq.priority}`, rq.details], { label: 'Traiter la demande', url: `${ADMIN_URL}/console/demandes/${id}` });
  W.flash(res, 'ok', t('Demande {ref} envoyée. Un expert l\'étudie et revient vers vous rapidement.', { ref: rq.ref }));
  res.redirect(`/espace/demandes/${id}`);
});
r.get('/demandes', (req, res) => {
  const st = req.query.statut;
  const rows = all(`SELECT r.*, s.name_fr, s.name_en FROM requests r LEFT JOIN services s ON s.id=r.service_id WHERE r.org_id=? ${st === 'ouvertes' ? "AND r.status NOT IN ('terminee','annulee')" : ''} ORDER BY r.updated_at DESC`, req.user.org_id);
  res.render('portal/requests', { title: res.locals.t('Mes demandes'), rows, st });
});
r.get('/demandes/:id', (req, res) => {
  const rq = one('SELECT r.*, s.name_fr, s.name_en, s.slug, u.name author, a.name assignee FROM requests r LEFT JOIN services s ON s.id=r.service_id LEFT JOIN users u ON u.id=r.user_id LEFT JOIN users a ON a.id=r.assignee_id WHERE r.id=? AND r.org_id=?', Number(req.params.id), req.user.org_id);
  if (!rq) return notFound(res);
  const quotes = all("SELECT * FROM quotes WHERE request_id=? AND status<>'brouillon' ORDER BY id DESC", rq.id);
  res.render('portal/request', { title: rq.ref, rq, msgs: T.thread('request', rq.id), quotes });
});
r.post('/demandes/:id/messages', F.accept('files'), W.requireCsrfAfterUpload, (req, res) => {
  const rq = one('SELECT * FROM requests WHERE id=? AND org_id=?', Number(req.params.id), req.user.org_id);
  if (!rq) return notFound(res);
  const body = clean(req.body.body, 10000);
  if (!body && !(req.files || []).length) return res.redirect(`/espace/demandes/${rq.id}`);
  const docs = F.saveFiles(req.files, { orgId: rq.org_id, userId: req.user.id, folder: 'demandes' });
  T.addMessage('request', rq.id, req.user.id, body || res.locals.t('Pièce jointe'), docs);
  mail.send(rq.assignee_id ? one('SELECT email FROM users WHERE id=?', rq.assignee_id).email : mail.TEAM, `Message client sur ${rq.ref}`, [body], { label: 'Répondre', url: `${ADMIN_URL}/console/demandes/${rq.id}` });
  res.redirect(`/espace/demandes/${rq.id}#fin`);
});
r.post('/demandes/:id/annuler', (req, res) => {
  const rq = one("SELECT * FROM requests WHERE id=? AND org_id=? AND status IN ('nouvelle','en_etude','devis_envoye')", Number(req.params.id), req.user.org_id);
  if (!rq) return notFound(res);
  run("UPDATE requests SET status='annulee', updated_at=datetime('now') WHERE id=?", rq.id);
  audit(req, 'demande.annulee', rq.ref);
  W.flash(res, 'ok', res.locals.t('Demande annulée.'));
  res.redirect(`/espace/demandes/${rq.id}`);
});

/* ---------- Tickets d'assistance ---------- */
r.get('/tickets', (req, res) => {
  const closed = req.query.statut === 'fermes';
  const rows = all(`SELECT t.*, a.name asset_name FROM tickets t LEFT JOIN assets a ON a.id=t.asset_id WHERE t.org_id=? AND t.status ${closed ? 'IN' : 'NOT IN'} ('resolu','ferme') ORDER BY t.updated_at DESC`, req.user.org_id);
  res.render('portal/tickets', { title: res.locals.t('Assistance'), rows, closed });
});
r.get('/tickets/nouveau', (req, res) => {
  res.render('portal/ticket-new', { title: res.locals.t('Ouvrir un ticket'), assets: all('SELECT * FROM assets WHERE org_id=? ORDER BY name', req.user.org_id), v: { asset_id: Number(req.query.equipement) || '' }, error: null });
});
r.post('/tickets', F.accept('files'), W.requireCsrfAfterUpload, (req, res) => {
  const t = res.locals.t;
  const v = { subject: clean(req.body.subject, 160), body: clean(req.body.body, 10000), category: W.TICKET_CATS[req.body.category] ? req.body.category : 'support', priority: PRIOS.includes(req.body.priority) ? req.body.priority : 'normale', asset_id: Number(req.body.asset_id) || null };
  if (v.asset_id && !one('SELECT 1 FROM assets WHERE id=? AND org_id=?', v.asset_id, req.user.org_id)) v.asset_id = null;
  if (!v.subject || v.body.length < 5) return res.status(400).render('portal/ticket-new', { title: t('Ouvrir un ticket'), assets: all('SELECT * FROM assets WHERE org_id=? ORDER BY name', req.user.org_id), v, error: t('Indiquez un objet et décrivez le problème.') });
  const id = db.transaction(() => {
    const tid = run('INSERT INTO tickets(ref,org_id,user_id,asset_id,subject,category,priority) VALUES(?,?,?,?,?,?,?)', nextRef('TCK'), req.user.org_id, req.user.id, v.asset_id, v.subject, v.category, v.priority).lastInsertRowid;
    T.addMessage('ticket', tid, req.user.id, v.body, F.saveFiles(req.files, { orgId: req.user.org_id, userId: req.user.id, folder: 'tickets' }));
    return tid;
  })();
  const tk = one('SELECT * FROM tickets WHERE id=?', id);
  audit(req, 'ticket.ouvert', tk.ref);
  mail.send(mail.TEAM, `${tk.priority === 'critique' ? '[CRITIQUE] ' : ''}Ticket ${tk.ref} — ${res.locals.org.name}`, [tk.subject, v.body], { label: 'Prendre en charge', url: `${ADMIN_URL}/console/tickets/${id}` });
  W.flash(res, 'ok', t('Ticket {ref} ouvert. Notre équipe vous répond ici même.', { ref: tk.ref }));
  res.redirect(`/espace/tickets/${id}`);
});
r.get('/tickets/:id', (req, res) => {
  const tk = one('SELECT t.*, a.name asset_name, u.name assignee FROM tickets t LEFT JOIN assets a ON a.id=t.asset_id LEFT JOIN users u ON u.id=t.assignee_id WHERE t.id=? AND t.org_id=?', Number(req.params.id), req.user.org_id);
  if (!tk) return notFound(res);
  res.render('portal/ticket', { title: tk.ref, tk, msgs: T.thread('ticket', tk.id) });
});
r.post('/tickets/:id/messages', F.accept('files'), W.requireCsrfAfterUpload, (req, res) => {
  const tk = one('SELECT * FROM tickets WHERE id=? AND org_id=?', Number(req.params.id), req.user.org_id);
  if (!tk) return notFound(res);
  const body = clean(req.body.body, 10000);
  if (!body && !(req.files || []).length) return res.redirect(`/espace/tickets/${tk.id}`);
  T.addMessage('ticket', tk.id, req.user.id, body || res.locals.t('Pièce jointe'), F.saveFiles(req.files, { orgId: tk.org_id, userId: req.user.id, folder: 'tickets' }));
  // Une réponse du client relance le ticket
  if (['en_attente', 'resolu'].includes(tk.status)) run("UPDATE tickets SET status='ouvert' WHERE id=?", tk.id);
  mail.send(tk.assignee_id ? one('SELECT email FROM users WHERE id=?', tk.assignee_id).email : mail.TEAM, `Réponse client sur ${tk.ref}`, [body], { label: 'Voir le ticket', url: `${ADMIN_URL}/console/tickets/${tk.id}` });
  res.redirect(`/espace/tickets/${tk.id}#fin`);
});
r.post('/tickets/:id/statut', (req, res) => {
  const tk = one('SELECT * FROM tickets WHERE id=? AND org_id=?', Number(req.params.id), req.user.org_id);
  if (!tk) return notFound(res);
  const to = req.body.action === 'rouvrir' ? 'ouvert' : 'ferme';
  run("UPDATE tickets SET status=?, updated_at=datetime('now') WHERE id=?", to, tk.id);
  audit(req, to === 'ferme' ? 'ticket.ferme' : 'ticket.rouvert', tk.ref);
  res.redirect(`/espace/tickets/${tk.id}`);
});

/* ---------- Devis ---------- */
r.get('/devis', (req, res) => {
  res.render('portal/quotes', { title: res.locals.t('Devis'), rows: all("SELECT * FROM quotes WHERE org_id=? AND status<>'brouillon' ORDER BY id DESC", req.user.org_id) });
});
r.get('/devis/:id', (req, res) => {
  const q = one("SELECT q.*, r.ref req_ref, u.name decider FROM quotes q LEFT JOIN requests r ON r.id=q.request_id LEFT JOIN users u ON u.id=q.decided_by WHERE q.id=? AND q.org_id=? AND q.status<>'brouillon'", Number(req.params.id), req.user.org_id);
  if (!q) return notFound(res);
  const inv = one('SELECT id, ref FROM invoices WHERE quote_id=?', q.id);
  res.render('portal/quote', { title: q.ref, q, items: JSON.parse(q.items), inv, print: req.query.imprimer === '1' });
});
r.post('/devis/:id/decision', (req, res) => {
  const t = res.locals.t;
  const q = one("SELECT * FROM quotes WHERE id=? AND org_id=? AND status='envoye'", Number(req.params.id), req.user.org_id);
  if (!q) return notFound(res);
  if (req.user.org_role !== 'owner') { W.flash(res, 'err', t('Seul le responsable du compte peut valider un devis.')); return res.redirect(`/espace/devis/${q.id}`); }
  if (q.valid_until && new Date(q.valid_until) < new Date(new Date().toDateString())) { run("UPDATE quotes SET status='expire' WHERE id=?", q.id); W.flash(res, 'err', t('Ce devis a expiré. Demandez-en une mise à jour.')); return res.redirect(`/espace/devis/${q.id}`); }
  const accept = req.body.decision === 'accepter';
  if (accept && !req.body.bon_pour_accord) { W.flash(res, 'err', t('Cochez « Bon pour accord » pour valider le devis.')); return res.redirect(`/espace/devis/${q.id}`); }
  let invId = null;
  db.transaction(() => {
    run("UPDATE quotes SET status=?, decided_by=?, decided_at=datetime('now') WHERE id=?", accept ? 'accepte' : 'refuse', req.user.id, q.id);
    if (accept) {
      // Le devis accepté génère la facture correspondante, payable en ligne
      invId = run("INSERT INTO invoices(ref,org_id,quote_id,title,currency,items,tax_rate,total_cents,due_date) VALUES(?,?,?,?,?,?,?,?,date('now','+15 days'))",
        nextRef('FAC'), q.org_id, q.id, q.title, q.currency, q.items, q.tax_rate, q.total_cents).lastInsertRowid;
      if (q.request_id) run("UPDATE requests SET status='en_cours', updated_at=datetime('now') WHERE id=?", q.request_id);
    }
  })();
  audit(req, accept ? 'devis.accepte' : 'devis.refuse', `${q.ref} (IP ${req.ip})`);
  mail.send(mail.TEAM, `Devis ${q.ref} ${accept ? 'ACCEPTÉ' : 'refusé'} — ${res.locals.org.name}`, [`${req.user.name} <${req.user.email}>`, clean(req.body.comment, 2000)], { label: 'Ouvrir', url: `${ADMIN_URL}/console/devis/${q.id}` });
  W.flash(res, 'ok', accept ? t('Devis accepté. Votre facture est disponible et l\'intervention est planifiée.') : t('Devis refusé. Nous vous recontactons pour l\'ajuster.'));
  res.redirect(accept ? `/espace/factures/${invId}` : `/espace/devis/${q.id}`);
});

/* ---------- Factures et paiement ---------- */
r.get('/factures', (req, res) => {
  res.render('portal/invoices', { title: res.locals.t('Factures'), rows: all('SELECT * FROM invoices WHERE org_id=? ORDER BY id DESC', req.user.org_id) });
});
r.get('/factures/:id', async (req, res) => {
  let inv = one('SELECT * FROM invoices WHERE id=? AND org_id=?', Number(req.params.id), req.user.org_id);
  if (!inv) return notFound(res);
  // Retour de CinetPay : on vérifie l'état réel du dernier paiement en attente
  if (req.query.paiement === 'verif' && inv.status === 'a_payer') {
    const p = one("SELECT provider_ref FROM payments WHERE invoice_id=? AND provider='cinetpay' AND status='pending' ORDER BY id DESC", inv.id);
    if (p) { try { await pay.cinetpayCheck(p.provider_ref); } catch (e) { console.error(e.message); } inv = one('SELECT * FROM invoices WHERE id=?', inv.id); }
  }
  res.render('portal/invoice', { title: inv.ref, inv, items: JSON.parse(inv.items), methods: pay.methodsFor(inv.currency), back: req.query.paiement || null, print: req.query.imprimer === '1' });
});
r.post('/factures/:id/payer', async (req, res) => {
  const t = res.locals.t;
  const inv = one("SELECT * FROM invoices WHERE id=? AND org_id=? AND status='a_payer'", Number(req.params.id), req.user.org_id);
  if (!inv) return notFound(res);
  const m = pay.methodsFor(inv.currency);
  try {
    if (req.body.method === 'card' && m.card) return res.redirect(303, await pay.stripeCheckout(inv, req.user));
    if (req.body.method === 'mobile' && m.mobile) return res.redirect(303, await pay.cinetpayCheckout(inv, req.user, res.locals.lang));
  } catch (e) {
    console.error('paiement', e.message);
    W.flash(res, 'err', t('Le service de paiement ne répond pas. Réessayez ou payez par virement.'));
    return res.redirect(`/espace/factures/${inv.id}`);
  }
  res.redirect(`/espace/factures/${inv.id}`);
});

/* ---------- Contrats et parc informatique ---------- */
r.get('/parc', (req, res) => {
  const o = req.user.org_id;
  res.render('portal/assets', {
    title: res.locals.t('Contrats & parc'),
    contracts: all('SELECT c.*, s.name_fr, s.name_en FROM contracts c LEFT JOIN services s ON s.id=c.service_id WHERE c.org_id=? ORDER BY c.status, c.id DESC', o),
    assets: all("SELECT a.*, (SELECT COUNT(*) FROM tickets t WHERE t.asset_id=a.id AND t.status NOT IN ('resolu','ferme')) open_tickets FROM assets a WHERE a.org_id=? ORDER BY a.kind, a.name", o),
  });
});
r.post('/parc', (req, res) => {
  const name = clean(req.body.name, 120);
  if (!name) return res.redirect('/espace/parc');
  run('INSERT INTO assets(org_id,kind,name,address,os,location,notes,managed) VALUES(?,?,?,?,?,?,?,0)', req.user.org_id,
    W.ASSET_KINDS[req.body.kind] ? req.body.kind : 'autre', name, clean(req.body.address, 200), clean(req.body.os, 120), clean(req.body.location, 120), clean(req.body.notes, 2000));
  audit(req, 'parc.ajout', name);
  W.flash(res, 'ok', res.locals.t('Équipement ajouté. Notre équipe le prendra en compte dans votre inventaire.'));
  res.redirect('/espace/parc');
});

/* ---------- Coffre de documents ---------- */
const FOLDERS = ['general', 'contrats', 'rapports', 'demandes', 'tickets', 'acces'];
r.get('/documents', (req, res) => {
  const folder = FOLDERS.includes(req.query.dossier) ? req.query.dossier : null;
  const rows = all(`SELECT d.*, u.name uploader FROM documents d LEFT JOIN users u ON u.id=d.uploader_id WHERE d.org_id=? AND d.staff_only=0 ${folder ? 'AND d.folder=?' : ''} ORDER BY d.id DESC`, ...(folder ? [req.user.org_id, folder] : [req.user.org_id]));
  const counts = Object.fromEntries(all('SELECT folder, COUNT(*) n FROM documents WHERE org_id=? AND staff_only=0 GROUP BY folder', req.user.org_id).map((x) => [x.folder, x.n]));
  res.render('portal/documents', { title: res.locals.t('Documents'), rows, folder, FOLDERS, counts });
});
r.post('/documents', F.accept('files'), W.requireCsrfAfterUpload, (req, res) => {
  const folder = FOLDERS.includes(req.body.folder) ? req.body.folder : 'general';
  const docs = F.saveFiles(req.files, { orgId: req.user.org_id, userId: req.user.id, folder });
  docs.forEach((d) => audit(req, 'document.depose', d.name));
  W.flash(res, 'ok', res.locals.t('{n} document(s) chiffré(s) et déposé(s).', { n: docs.length }));
  res.redirect(`/espace/documents?dossier=${folder}`);
});
r.get('/documents/:id', (req, res) => {
  const d = one('SELECT * FROM documents WHERE id=? AND org_id=? AND staff_only=0', Number(req.params.id), req.user.org_id);
  if (!d) return notFound(res);
  audit(req, 'document.telecharge', d.name);
  F.sendDoc(res, d);
});
r.post('/documents/:id/supprimer', (req, res) => {
  const d = one('SELECT * FROM documents WHERE id=? AND org_id=? AND staff_only=0', Number(req.params.id), req.user.org_id);
  if (!d) return notFound(res);
  if (d.uploader_id !== req.user.id && req.user.org_role !== 'owner') { W.flash(res, 'err', res.locals.t('Vous ne pouvez supprimer que vos propres documents.')); return res.redirect('/espace/documents'); }
  run('DELETE FROM documents WHERE id=?', d.id);
  S.removeStored(d);
  audit(req, 'document.supprime', d.name);
  W.flash(res, 'ok', res.locals.t('Document supprimé.'));
  res.redirect('/espace/documents');
});

/* ---------- Organisation et équipe ---------- */
r.get('/equipe', (req, res) => {
  res.render('portal/team', { title: res.locals.t('Mon organisation'), members: all('SELECT id,name,email,phone,org_role,active,totp_enabled,last_login FROM users WHERE org_id=? ORDER BY org_role DESC, name', req.user.org_id) });
});
r.post('/equipe/organisation', W.requireOwner, (req, res) => {
  const name = clean(req.body.name, 120);
  if (name) run('UPDATE orgs SET name=?, address=?, tax_id=?, phone=? WHERE id=?', name, clean(req.body.address, 400), clean(req.body.tax_id, 60), clean(req.body.phone, 40), req.user.org_id);
  audit(req, 'organisation.modifiee');
  W.flash(res, 'ok', res.locals.t('Informations enregistrées.'));
  res.redirect('/espace/equipe');
});
r.post('/equipe/inviter', W.requireOwner, (req, res) => {
  const t = res.locals.t;
  const email = clean(req.body.email, 254).toLowerCase();
  const name = clean(req.body.name, 120);
  if (!name || !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) { W.flash(res, 'err', t('Nom et adresse e-mail valides requis.')); return res.redirect('/espace/equipe'); }
  if (one('SELECT 1 FROM users WHERE email=?', email)) { W.flash(res, 'err', t('Cette adresse a déjà un compte.')); return res.redirect('/espace/equipe'); }
  const raw = S.token(32);
  // Compte créé avec un mot de passe aléatoire inutilisable ; le collaborateur choisit le sien via le lien (72 h)
  run("INSERT INTO users(email,name,password_hash,role,org_role,org_id,lang,reset_hash,reset_expires) VALUES(?,?,?,?,?,?,?,?,datetime('now','+72 hours'))",
    email, name, S.hashPassword(S.token(24)), 'client', req.body.org_role === 'owner' ? 'owner' : 'member', req.user.org_id, res.locals.lang, S.sha256(raw));
  mail.send(email, t('Invitation à rejoindre l\'espace {org}', { org: res.locals.org.name }), [
    t('Bonjour {name},', { name }), t('{inviter} vous invite à rejoindre l\'espace client de {org}. Choisissez votre mot de passe pour activer votre accès (lien valable 72 heures).', { inviter: req.user.name, org: res.locals.org.name }),
  ], { label: t('Activer mon accès'), url: `${CLIENT_URL}/reinitialisation/${raw}` });
  audit(req, 'equipe.invitation', email);
  W.flash(res, 'ok', t('Invitation envoyée à {email}.', { email }));
  res.redirect('/espace/equipe');
});
r.post('/equipe/:id/statut', W.requireOwner, (req, res) => {
  const m = one('SELECT * FROM users WHERE id=? AND org_id=?', Number(req.params.id), req.user.org_id);
  if (!m || m.id === req.user.id) return res.redirect('/espace/equipe');
  const active = m.active ? 0 : 1;
  run('UPDATE users SET active=? WHERE id=?', active, m.id);
  if (!active) run('DELETE FROM sessions WHERE user_id=?', m.id);
  audit(req, active ? 'equipe.reactive' : 'equipe.desactive', m.email);
  res.redirect('/espace/equipe');
});

/* ---------- Prise en main à distance ---------- */
r.get('/prise-en-main', (req, res) => {
  const os = R.PLATFORMS[req.query.appareil] ? req.query.appareil : (/Android/i.test(req.headers['user-agent'] || '') ? 'android' : /Mac OS X/i.test(req.headers['user-agent'] || '') && !/iPhone|iPad/i.test(req.headers['user-agent'] || '') ? 'macos' : /Linux/i.test(req.headers['user-agent'] || '') ? 'linux' : 'windows');
  res.render('portal/remote', {
    title: res.locals.t('Prise en main à distance'), enabled: R.enabled(), os, PLATFORMS: R.PLATFORMS, oneLiners: R.oneLiners(), cfg: R.enabled() ? R.configString() : '', host: R.HOST, key: R.KEY, releases: R.RELEASES,
    isIOS: /iPhone|iPad/i.test(req.headers['user-agent'] || ''),
    tickets: all("SELECT id, ref, subject FROM tickets WHERE org_id=? AND status NOT IN ('resolu','ferme') ORDER BY id DESC", req.user.org_id),
    ticketId: Number(req.query.ticket) || null,
    sessions: all('SELECT s.*, t.ref ticket_ref, u.name tech FROM remote_sessions s LEFT JOIN tickets t ON t.id=s.ticket_id LEFT JOIN users u ON u.id=s.tech_id WHERE s.org_id=? ORDER BY s.id DESC LIMIT 20', req.user.org_id),
    error: null, v: {},
  });
});
r.post('/prise-en-main', (req, res) => {
  const t = res.locals.t;
  if (!R.enabled()) return res.redirect('/espace/prise-en-main');
  const v = { platform: R.PLATFORMS[req.body.platform] ? req.body.platform : 'windows', device: clean(req.body.device, 80), rd_id: String(req.body.rd_id || '').replace(/\s/g, ''), rd_pw: String(req.body.rd_pw || '').trim(), reason: clean(req.body.reason, 1000), ticket_id: Number(req.body.ticket_id) || null };
  let error = null;
  if (!/^\d{6,12}$/.test(v.rd_id)) error = t('L\'ID RustDesk est composé de 9 à 10 chiffres.');
  else if (v.rd_pw.length < 4 || v.rd_pw.length > 64) error = t('Recopiez le mot de passe à usage unique affiché sous l\'ID.');
  else if (!req.body.consent) error = t('Cochez la case d\'autorisation pour lancer la prise en main.');
  if (v.ticket_id && !one('SELECT 1 FROM tickets WHERE id=? AND org_id=?', v.ticket_id, req.user.org_id)) v.ticket_id = null;
  if (error) { W.flash(res, 'err', error); return res.redirect('/espace/prise-en-main' + (v.ticket_id ? `?ticket=${v.ticket_id}` : '')); }
  const id = run("INSERT INTO remote_sessions(ref,org_id,user_id,ticket_id,platform,device,reason,secret,consent_at,consent_ip) VALUES(?,?,?,?,?,?,?,?,datetime('now'),?)",
    nextRef('PEM'), req.user.org_id, req.user.id, v.ticket_id, v.platform, v.device, v.reason, S.sealText(JSON.stringify({ id: v.rd_id, pw: v.rd_pw })), req.ip).lastInsertRowid;
  const sess = one('SELECT * FROM remote_sessions WHERE id=?', id);
  audit(req, 'prise_en_main.autorisee', `${sess.ref} (${R.PLATFORMS[v.platform].label}${v.device ? ' — ' + v.device : ''})`);
  mail.send(mail.TEAM, `Prise en main demandée ${sess.ref} — ${res.locals.org.name}`, [`${req.user.name} attend un technicien (${R.PLATFORMS[v.platform].label}${v.device ? ', ' + v.device : ''}).`, v.reason], { label: 'Prendre la main', url: `${ADMIN_URL}/console/prises-en-main/${id}` });
  W.flash(res, 'ok', t('Demande envoyée. Gardez RustDesk ouvert : un technicien va se connecter et vous devrez accepter la connexion à l\'écran.'));
  res.redirect('/espace/prise-en-main');
});
r.post('/prise-en-main/:id/terminer', (req, res) => {
  const sess = one("SELECT * FROM remote_sessions WHERE id=? AND org_id=? AND status IN ('demandee','en_cours')", Number(req.params.id), req.user.org_id);
  if (!sess) return res.redirect('/espace/prise-en-main');
  run("UPDATE remote_sessions SET status=?, secret=NULL, ended_at=datetime('now'), ended_by='client' WHERE id=?", sess.status === 'demandee' ? 'annulee' : 'terminee', sess.id);
  audit(req, 'prise_en_main.revoquee', sess.ref);
  W.flash(res, 'ok', res.locals.t('Autorisation retirée. Pour couper immédiatement une connexion en cours, fermez aussi RustDesk.'));
  res.redirect('/espace/prise-en-main');
});

module.exports = r;
