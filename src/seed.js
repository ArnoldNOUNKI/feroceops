'use strict';
// Premier administrateur : créé au démarrage à partir de ADMIN_EMAIL / ADMIN_PASSWORD s'il n'existe aucun administrateur.
// `npm run seed -- --demo` ajoute en plus un client de démonstration avec des données d'exemple.
const { db, one, run, nextRef } = require('./db');
const S = require('./security');

function ensureAdmin() {
  if (one("SELECT 1 FROM users WHERE role='admin'")) return;
  const email = (process.env.ADMIN_EMAIL || '').toLowerCase().trim();
  const pw = process.env.ADMIN_PASSWORD || '';
  if (!email || !pw) { console.warn('[seed] Aucun administrateur : définissez ADMIN_EMAIL et ADMIN_PASSWORD puis redémarrez.'); return; }
  const p = S.passwordProblem(pw);
  if (p) { console.warn(`[seed] ADMIN_PASSWORD refusé : ${p}`); return; }
  run("INSERT INTO users(email,name,password_hash,role,org_role) VALUES(?,?,?,'admin','owner')", email, process.env.ADMIN_NAME || 'Administrateur', S.hashPassword(pw));
  console.log(`[seed] Administrateur créé : ${email} (activez la double authentification à la première connexion)`);
}

function demo() {
  if (one("SELECT 1 FROM orgs WHERE name='Kribi Logistique SA'")) return console.log('[demo] déjà présent');
  db.transaction(() => {
    const org = run("INSERT INTO orgs(name,country,currency,address,phone,tax_id) VALUES('Kribi Logistique SA','CM','XAF','Rue Joss, Bonanjo, Douala','+237 6 99 00 00 00','M0123456789X')").lastInsertRowid;
    const uid = run("INSERT INTO users(email,name,password_hash,role,org_role,org_id) VALUES('demo@client.test','Aïcha Mbarga',?, 'client','owner',?)", S.hashPassword('Demo-Client-2026!'), org).lastInsertRowid;
    const a1 = run("INSERT INTO assets(org_id,kind,name,address,os,location,status) VALUES(?,'serveur','SRV-ERP-01','10.0.1.10','Ubuntu 24.04','Douala — salle serveur','ok')", org).lastInsertRowid;
    run("INSERT INTO assets(org_id,kind,name,address,os,location,status) VALUES(?,'pare_feu','FW-SIEGE','10.0.0.1','pfSense 2.7','Douala — siège','attention')", org);
    run("INSERT INTO assets(org_id,kind,name,address,os,location,status) VALUES(?,'site_web','kribi-logistique.cm','','WordPress 6.6','Hébergement géré','ok')", org);
    run("INSERT INTO contracts(org_id,service_id,label,monthly_cents,currency,sla,start_date) VALUES(?,(SELECT id FROM services WHERE slug='infogerance-pme'),'Pack infogérance PME',45260000,'XAF','Support illimité en heures ouvrées',date('now','-3 months'))", org);
    run("INSERT INTO contracts(org_id,service_id,label,monthly_cents,currency,sla,start_date) VALUES(?,(SELECT id FROM services WHERE slug='sauvegarde-chiffree'),'Sauvegarde chiffrée — 2 serveurs',5120000,'XAF','Restauration testée chaque trimestre',date('now','-3 months'))", org);
    const rq = run("INSERT INTO requests(ref,org_id,user_id,service_id,title,details,priority,status) VALUES(?,?,?,(SELECT id FROM services WHERE slug='audit-securite'),'Audit de sécurité avant certification','Nous préparons une certification client et souhaitons un audit complet de notre réseau du siège et de l''ERP.','haute','en_etude')", nextRef('DEM'), org, uid).lastInsertRowid;
    run('INSERT INTO messages(request_id,user_id,body) VALUES(?,?,?)', rq, uid, 'Le périmètre comprend environ 25 postes et 2 serveurs.');
    const tk = run("INSERT INTO tickets(ref,org_id,user_id,asset_id,subject,category,priority,status) VALUES(?,?,?,?,'Lenteurs sur l''ERP depuis ce matin','incident','haute','ouvert')", nextRef('TCK'), org, uid, a1).lastInsertRowid;
    run('INSERT INTO messages(ticket_id,user_id,body) VALUES(?,?,?)', tk, uid, 'Les utilisateurs signalent des temps de réponse de plus de 10 secondes sur l\'ERP depuis 8 h.');
    const items = JSON.stringify([{ label: 'Pack infogérance PME — mois en cours', qty: 1, unit_cents: 45260000, total_cents: 45260000 }, { label: 'Sauvegarde chiffrée — 2 serveurs', qty: 2, unit_cents: 2560000, total_cents: 5120000 }]);
    run("INSERT INTO invoices(ref,org_id,title,currency,items,tax_rate,total_cents,due_date) VALUES(?,?,'Infogérance — mois en cours','XAF',?,19.25,60078150,date('now','+10 days'))", nextRef('FAC'), org, items);
  })();
  console.log('[demo] Client de démonstration : demo@client.test / Demo-Client-2026!');
}

if (require.main === module) { require('./catalog').seedCatalog(db); ensureAdmin(); if (process.argv.includes('--demo')) demo(); }
module.exports = { ensureAdmin, demo };
