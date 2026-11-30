# FeroceOps — plateforme de services IT dématérialisés

Site public, espace client et console d'équipe pour l'ESN FeroceOps : infogérance, cybersécurité, systèmes et réseaux, cloud, développement, conseil, télécom, support, sauvegarde et formation.

## Fonctionnalités

**Site public** (FR / EN) : catalogue de 70 services en 12 familles avec prix en EUR, XAF ou XOF, pages service, « Comment ça marche », engagement sécurité, formulaire de devis, mentions légales, sitemap et robots.txt.

**Espace client** (`/espace`)
- Tableau de bord : demandes, tickets, devis à valider, reste à payer, parc
- Commande de services au catalogue ou besoin sur mesure, avec pièces jointes
- Tickets d'assistance (priorité, catégorie, équipement concerné, réouverture)
- Devis validés en ligne (« Bon pour accord » horodaté avec IP) → facture générée automatiquement
- Factures payables par carte (Stripe), Mobile Money (CinetPay : Orange, MTN, Moov, Wave) ou virement
- Contrats d'infogérance et inventaire du parc (serveurs, postes, pare-feux, sites…)
- Coffre de documents chiffré (dossiers contrats, rapports, accès…)
- Gestion de l'organisation : invitation de collaborateurs, responsable / collaborateur

**Prise en main à distance** (`/espace/prise-en-main`, `/console/prises-en-main`)
- Serveur RustDesk auto-hébergé (`deploy/rustdesk`), connexions chiffrées uniquement
- Lanceurs préconfigurés : une ligne PowerShell (Windows, sans installation), Terminal (macOS), sudo (Linux) ; configuration à importer sur Android
- Le client autorise explicitement la session (consentement horodaté avec IP) et accepte la connexion à l'écran
- ID et mot de passe à usage unique chiffrés en base, affichés au technicien sur action (journalisé), effacés à la fin
- Expiration automatique : 1 h sans connexion, 8 h maximum par session ; le client peut retirer son autorisation à tout moment
- Compte rendu ajouté au ticket et envoyé au client
- iPhone / iPad : contrôle impossible (restriction Apple, valable pour tous les outils) ; ils peuvent servir de poste technicien

**Console équipe** (`/console`, double authentification obligatoire)
- Pilotage : files de tickets et de demandes, récurrent mensuel, encaissements, retards
- Demandes et tickets : assignation, statuts, réponses, notes internes invisibles du client
- Devis et factures avec éditeur de lignes, taxes (20 %, 19,25 %, 18 %…), facturation des contrats
- Fiches clients : contrats, parc, documents (dont internes), utilisateurs
- Prospects du site → conversion en client en un clic
- Catalogue modifiable (prix, textes FR/EN, visibilité) — administrateurs
- Équipe (techniciens / administrateurs) et journal d'audit — administrateurs

## Espaces séparés (sous-domaines)

Définissez **les deux** variables pour séparer complètement les tableaux de bord :

| Adresse | Contenu | Connexion |
|---|---|---|
| `PUBLIC_URL` (ex. `feroceops.com`) | Site vitrine, catalogue, devis, lanceurs de prise en main | — (renvoie vers l'espace client) |
| `CLIENT_HOST` (ex. `espace.feroceops.com`) | Tableau de bord client | Comptes clients uniquement, inscription |
| `ADMIN_HOST` (ex. `admin.feroceops.com`) | Console d'équipe | Comptes équipe uniquement, 2FA obligatoire |

Chaque sous-domaine a sa propre session (cookie lié au domaine) : se connecter à l'espace client n'ouvre jamais la console, et la console n'existe pas sur le site public ni sur l'espace client (404). Dans Coolify, ajoutez les trois domaines à la même application. Sans ces variables, tout reste servi sur `PUBLIC_URL` (`/espace` et `/console`).

## Sécurité

- Mots de passe scrypt (12 caractères min.), verrouillage après 5 échecs, limitation de débit
- Double authentification TOTP (secret chiffré en base), obligatoire pour l'équipe
- Sessions : cookie `__Host-` HttpOnly/Secure/SameSite, jeton haché en base, expiration après 2 h d'inactivité, liste des appareils et révocation
- CSRF sur chaque formulaire + contrôle d'origine
- Documents chiffrés en AES-256-GCM (IV unique, empreinte SHA-256), toujours servis en pièce jointe, extensions filtrées
- CSP stricte sans script tiers, HSTS, en-têtes Helmet, aucune page connectée en cache
- Isolation stricte par organisation, journal d'audit des actions sensibles
- Paiements confirmés uniquement par webhook signé (Stripe) ou vérification serveur (CinetPay)

## Déploiement sur Coolify

1. Nouvelle ressource → dépôt GitHub `ArnoldNOUNKI/feroceops`, build pack **Dockerfile**, port **3000**.
2. Volume persistant monté sur **`/data`** (base SQLite + fichiers chiffrés).
3. Variables d'environnement : voir `.env.example`. Indispensables :
   - `PUBLIC_URL=https://votre-domaine`
   - `DOCS_KEY` : `openssl rand -hex 32` — **à sauvegarder hors du serveur**, sans elle les documents sont irrécupérables
   - `ADMIN_EMAIL` / `ADMIN_PASSWORD` : premier administrateur
   - `SMTP_*` pour les e-mails (sinon ils sont écrits dans les journaux)
4. Déployez, connectez-vous, activez la double authentification (exigée pour la console).
5. Prise en main : déployez `deploy/rustdesk` (voir son README), puis renseignez `REMOTE_HOST` et `REMOTE_KEY`.
6. Paiements (facultatif) : Stripe → webhook `https://votre-domaine/paiement/stripe/webhook` sur `checkout.session.completed` ; CinetPay → clés API, l'URL de notification est transmise automatiquement.

Sauvegarde : le volume `/data` suffit (avec `DOCS_KEY` conservée à part).

## Développement

```bash
npm install
ADMIN_EMAIL=admin@local.test ADMIN_PASSWORD='Admin-Local-2026!' npm run dev
npm run seed -- --demo     # client de démo : demo@client.test / Demo-Client-2026!
npm test                   # 36 vérifications de bout en bout (dont séparation des sous-domaines)
node scripts/i18n-extract.js   # textes sans traduction anglaise
```

`STAFF_2FA=off` désactive l'obligation de 2FA pour l'équipe (développement uniquement).

## Structure

```
src/server.js        application Express, en-têtes de sécurité
src/routes/          public.js · auth.js · portal.js (espace client) · console.js
src/security.js      mots de passe, TOTP, chiffrement
src/web.js           sessions, CSRF, contrôle d'accès, aides de vue
src/pay.js           Stripe, CinetPay
src/catalog.js       familles de services et catalogue initial
src/i18n/en.json     traductions anglaises (le français sert de clé)
views/               gabarits EJS
public/              CSS et JS (aucune dépendance front)
```

## À vérifier avant la mise en ligne

- Faire relire les pages légales (mentions, confidentialité, CGV) selon la forme sociale et les pays de facturation.
- Ajuster les prix du catalogue depuis la console (`/console/catalogue`).
- Tester un paiement réel en mode test Stripe et CinetPay.
