'use strict';
// Familles de services et catalogue initial (modifiable ensuite depuis la console : prix, textes, activation).
const CATEGORIES = [
  { key: 'infogerance', fr: 'Infogérance', en: 'Managed services', icon: 'server', fr_desc: 'Votre parc et vos serveurs supervisés, maintenus et mis à jour par nos équipes, avec un engagement de service.', en_desc: 'Your servers and workstations monitored, maintained and patched by our team, under a service-level agreement.' },
  { key: 'cyber', fr: 'Cybersécurité', en: 'Cybersecurity', icon: 'shield', fr_desc: 'Audits, tests d\'intrusion, durcissement, surveillance et réponse aux incidents.', en_desc: 'Audits, penetration testing, hardening, monitoring and incident response.' },
  { key: 'reseaux', fr: 'Systèmes & réseaux', en: 'Systems & networks', icon: 'network', fr_desc: 'Conception, déploiement et administration de vos serveurs, réseaux, pare-feux et VPN.', en_desc: 'Design, deployment and administration of your servers, networks, firewalls and VPNs.' },
  { key: 'cloud', fr: 'Cloud & DevOps', en: 'Cloud & DevOps', icon: 'cloud', fr_desc: 'Migration, hébergement, conteneurs, intégration et déploiement continus.', en_desc: 'Migration, hosting, containers, continuous integration and delivery.' },
  { key: 'dev', fr: 'Développement', en: 'Software development', icon: 'code', fr_desc: 'Sites, applications web et mobiles, API et outils métier sur mesure.', en_desc: 'Websites, web and mobile apps, APIs and custom business tools.' },
  { key: 'conseil', fr: 'Conseil IT', en: 'IT consulting', icon: 'compass', fr_desc: 'Schéma directeur, choix de solutions, accompagnement de projet et DSI à temps partagé.', en_desc: 'IT roadmap, solution selection, project support and fractional CIO.' },
  { key: 'telecom', fr: 'Télécom & VoIP', en: 'Telecom & VoIP', icon: 'phone', fr_desc: 'Téléphonie IP, standards, centres d\'appels et interconnexions opérateurs.', en_desc: 'IP telephony, PBX, call centres and carrier interconnection.' },
  { key: 'support', fr: 'Support & assistance', en: 'Support & helpdesk', icon: 'lifebuoy', fr_desc: 'Assistance utilisateurs à distance, dépannage et prise en main sécurisée.', en_desc: 'Remote user support, troubleshooting and secure remote access.' },
  { key: 'donnees', fr: 'Sauvegarde & données', en: 'Backup & data', icon: 'database', fr_desc: 'Sauvegardes chiffrées, plan de reprise d\'activité, bases de données et conformité.', en_desc: 'Encrypted backups, disaster recovery, databases and compliance.' },
  { key: 'formation', fr: 'Formation', en: 'Training', icon: 'book', fr_desc: 'Sensibilisation à la cybersécurité et formations techniques à distance.', en_desc: 'Security awareness and remote technical training.' },
];
const CATEGORY = Object.fromEntries(CATEGORIES.map((c) => [c.key, c]));

// [slug, catégorie, nom FR, nom EN, résumé FR, résumé EN, prix € HT, unité, SLA]
const SEED = [
  ['infogerance-postes', 'infogerance', 'Infogérance des postes de travail', 'Workstation management', 'Supervision, mises à jour, antivirus géré et assistance pour chaque poste.', 'Monitoring, patching, managed antivirus and support for every workstation.', 25, 'poste', 'Prise en charge sous 4 h ouvrées'],
  ['infogerance-serveurs', 'infogerance', 'Infogérance des serveurs', 'Server management', 'Supervision 24/7, correctifs, sauvegardes vérifiées et rapport mensuel.', '24/7 monitoring, patching, verified backups and a monthly report.', 120, 'serveur', 'Incident critique pris en charge sous 1 h'],
  ['infogerance-pme', 'infogerance', 'Pack infogérance PME', 'SMB managed IT bundle', 'Jusqu\'à 15 postes, 2 serveurs, messagerie et réseau gérés pour un forfait mensuel.', 'Up to 15 workstations, 2 servers, email and network managed for a monthly fee.', 690, 'mois', 'Support illimité en heures ouvrées'],
  ['supervision', 'infogerance', 'Supervision & alertes', 'Monitoring & alerting', 'Surveillance de disponibilité, performances et certificats avec alertes en temps réel.', 'Uptime, performance and certificate monitoring with real-time alerts.', 49, 'mois', 'Alerte en moins de 5 minutes'],
  ['audit-securite', 'cyber', 'Audit de sécurité', 'Security audit', 'État des lieux complet : configurations, comptes, exposition, correctifs. Rapport priorisé.', 'Full review of configurations, accounts, exposure and patching. Prioritised report.', 1900, 'forfait', 'Rapport sous 10 jours ouvrés'],
  ['pentest', 'cyber', 'Test d\'intrusion', 'Penetration test', 'Test d\'intrusion externe ou applicatif, preuves d\'exploitation et plan de remédiation.', 'External or web application pentest, proof of exploitation and remediation plan.', 3500, 'forfait', 'Sur devis selon le périmètre'],
  ['soc-surveillance', 'cyber', 'Surveillance de sécurité (SOC)', 'Security monitoring (SOC)', 'Collecte des journaux, détection d\'intrusion et alertes qualifiées par un analyste.', 'Log collection, intrusion detection and analyst-qualified alerts.', 390, 'mois', 'Alerte critique qualifiée sous 30 min'],
  ['reponse-incident', 'cyber', 'Réponse à incident', 'Incident response', 'Intervention d\'urgence : confinement, analyse, éradication et remise en service.', 'Emergency response: containment, analysis, eradication and recovery.', 120, 'heure', 'Mobilisation sous 2 h'],
  ['durcissement', 'cyber', 'Durcissement des systèmes', 'System hardening', 'Application des bonnes pratiques (CIS, ANSSI) sur serveurs, postes et annuaire.', 'CIS / ANSSI best practices applied to servers, workstations and directory.', 650, 'jour', ''],
  ['admin-serveurs', 'reseaux', 'Administration système', 'System administration', 'Installation, configuration et maintenance Linux et Windows Server.', 'Linux and Windows Server installation, configuration and maintenance.', 450, 'jour', ''],
  ['reseau-entreprise', 'reseaux', 'Conception de réseau d\'entreprise', 'Enterprise network design', 'Architecture LAN/Wi-Fi, segmentation, VLAN, pare-feu et documentation.', 'LAN/Wi-Fi architecture, segmentation, VLANs, firewall and documentation.', 0, 'devis', ''],
  ['vpn-acces-distant', 'reseaux', 'VPN & accès distant sécurisé', 'VPN & secure remote access', 'Accès distant chiffré pour vos équipes avec authentification forte.', 'Encrypted remote access for your teams with strong authentication.', 590, 'forfait', 'Mise en service sous 5 jours'],
  ['pare-feu', 'reseaux', 'Pare-feu géré', 'Managed firewall', 'Déploiement et gestion des règles, filtrage, mises à jour et journalisation.', 'Deployment and rule management, filtering, updates and logging.', 89, 'mois', ''],
  ['migration-cloud', 'cloud', 'Migration vers le cloud', 'Cloud migration', 'Audit, plan de migration et bascule de vos applications sans interruption.', 'Assessment, migration plan and cutover of your applications with no downtime.', 0, 'devis', ''],
  ['hebergement-gere', 'cloud', 'Hébergement géré', 'Managed hosting', 'Serveur dédié ou VPS administré, certificats, sauvegardes et supervision inclus.', 'Administered dedicated server or VPS with certificates, backups and monitoring.', 79, 'mois', 'Disponibilité 99,9 %'],
  ['devops-ci', 'cloud', 'Mise en place DevOps', 'DevOps setup', 'Conteneurisation Docker, pipelines CI/CD et déploiements automatisés.', 'Docker containerisation, CI/CD pipelines and automated deployments.', 550, 'jour', ''],
  ['site-vitrine', 'dev', 'Site vitrine professionnel', 'Business website', 'Site rapide, responsive et optimisé pour le référencement, livré clé en main.', 'Fast, responsive, SEO-optimised website delivered turnkey.', 1490, 'forfait', 'Livraison en 3 à 4 semaines'],
  ['application-web', 'dev', 'Application web sur mesure', 'Custom web application', 'Plateformes métier, portails clients, tableaux de bord et back-offices.', 'Business platforms, client portals, dashboards and back offices.', 0, 'devis', ''],
  ['application-mobile', 'dev', 'Application mobile', 'Mobile app', 'Applications Android et iOS, publication sur les stores.', 'Android and iOS apps, published to the stores.', 0, 'devis', ''],
  ['maintenance-applicative', 'dev', 'Maintenance applicative', 'Application maintenance', 'Correctifs, mises à jour de sécurité et petites évolutions chaque mois.', 'Bug fixes, security updates and small enhancements every month.', 290, 'mois', ''],
  ['dsi-temps-partage', 'conseil', 'DSI à temps partagé', 'Fractional CIO', 'Un directeur des systèmes d\'information expérimenté, quelques jours par mois.', 'An experienced CIO for a few days each month.', 1200, 'mois', ''],
  ['schema-directeur', 'conseil', 'Schéma directeur informatique', 'IT master plan', 'Diagnostic, feuille de route sur 3 ans, budget et priorités.', 'Diagnosis, 3-year roadmap, budget and priorities.', 2900, 'forfait', ''],
  ['conseil-heure', 'conseil', 'Consultation d\'expert', 'Expert consultation', 'Une heure en visioconférence avec un expert pour trancher une question technique.', 'One hour on video with an expert to settle a technical question.', 90, 'heure', 'Rendez-vous sous 48 h'],
  ['telephonie-ip', 'telecom', 'Téléphonie IP d\'entreprise', 'Business IP telephony', 'Standard téléphonique Asterisk, numéros, files d\'attente et messagerie vocale.', 'Asterisk PBX, numbers, queues and voicemail.', 15, 'poste', ''],
  ['centre-appels', 'telecom', 'Centre d\'appels', 'Call centre', 'Plateforme d\'appels entrants et sortants, enregistrement et statistiques.', 'Inbound and outbound call platform with recording and statistics.', 0, 'devis', ''],
  ['assistance-distance', 'support', 'Assistance à distance', 'Remote assistance', 'Prise en main sécurisée pour résoudre un problème, à l\'heure.', 'Secure remote session to fix an issue, billed hourly.', 60, 'heure', 'Prise en charge sous 4 h ouvrées'],
  ['helpdesk', 'support', 'Centre de support utilisateurs', 'User helpdesk', 'Point de contact unique pour vos collaborateurs, par ticket, e-mail et téléphone.', 'Single point of contact for your staff via ticket, email and phone.', 9, 'poste', ''],
  ['sauvegarde-chiffree', 'donnees', 'Sauvegarde chiffrée externalisée', 'Encrypted offsite backup', 'Sauvegardes quotidiennes chiffrées, conservées hors site, tests de restauration.', 'Daily encrypted offsite backups with restore testing.', 39, 'serveur', 'Restauration testée chaque trimestre'],
  ['pra', 'donnees', 'Plan de reprise d\'activité', 'Disaster recovery plan', 'Analyse d\'impact, procédures de reprise et exercice de bascule.', 'Impact analysis, recovery procedures and failover exercise.', 0, 'devis', ''],
  ['sensibilisation', 'formation', 'Sensibilisation cybersécurité', 'Security awareness training', 'Session interactive à distance et campagne d\'hameçonnage simulée.', 'Interactive remote session plus a simulated phishing campaign.', 690, 'forfait', 'Jusqu\'à 20 participants'],
  ['formation-technique', 'formation', 'Formation technique', 'Technical training', 'Linux, réseaux, Docker, sécurité : programmes adaptés à vos équipes.', 'Linux, networking, Docker, security: programmes tailored to your teams.', 750, 'jour', ''],
];

function seedCatalog(db) {
  const n = db.prepare('SELECT COUNT(*) c FROM services').get().c;
  if (n > 0) return;
  const ins = db.prepare('INSERT INTO services(slug,category,name_fr,name_en,summary_fr,summary_en,price_cents,unit,sla,sort) VALUES(?,?,?,?,?,?,?,?,?,?)');
  db.transaction(() => SEED.forEach((s, i) => ins.run(s[0], s[1], s[2], s[3], s[4], s[5], Math.round(s[6] * 100), s[7], s[8], i * 10)))();
}

const UNITS = {
  forfait: { fr: 'forfait', en: 'fixed price' }, mois: { fr: '/ mois', en: '/ month' }, jour: { fr: '/ jour', en: '/ day' },
  heure: { fr: '/ heure', en: '/ hour' }, poste: { fr: '/ poste / mois', en: '/ seat / month' }, serveur: { fr: '/ serveur / mois', en: '/ server / month' },
  devis: { fr: 'sur devis', en: 'on quote' },
};

module.exports = { CATEGORIES, CATEGORY, seedCatalog, UNITS };
