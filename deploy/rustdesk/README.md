# Serveur de prise en main (RustDesk auto-hébergé)

Les sessions passent par **votre** serveur : chiffrement de bout en bout entre le poste du technicien et celui du client, aucun relais tiers.

## Installation sur Coolify

1. DNS : créez `remote.votre-domaine` (enregistrement A) vers l'IP du VPS. Pas de proxy Cloudflare (trafic non HTTP).
2. Coolify → nouvelle ressource **Docker Compose** → collez `docker-compose.yml`, variable `RUSTDESK_HOST=remote.votre-domaine`.
3. Pare-feu du VPS :
   ```bash
   ufw allow 21115:21117/tcp
   ufw allow 21116/udp
   ```
4. Récupérez la clé publique générée au premier démarrage :
   ```bash
   docker exec $(docker ps -qf ancestor=rustdesk/rustdesk-server-s6:latest) cat /data/id_ed25519.pub
   ```
   Si la clé contient un `/`, supprimez `/data/id_ed25519*`, redémarrez le conteneur et recommencez : le lanceur Windows met la clé dans le nom du fichier, où `/` est interdit.
5. Dans l'application FeroceOps, ajoutez :
   ```
   REMOTE_HOST=remote.votre-domaine
   REMOTE_KEY=<contenu de id_ed25519.pub>
   ```
6. Sauvegardez le volume `rustdesk-data` : si la clé change, tous les postes doivent être reconfigurés.

## Ce qui est possible selon l'appareil

| Appareil | Être dépanné (contrôlé) | Dépanner (contrôler) |
|---|---|---|
| Windows | Oui | Oui |
| macOS | Oui (autoriser Enregistrement d'écran + Accessibilité) | Oui |
| Linux | Oui (X11 ; Wayland : partage à accepter à chaque session) | Oui |
| Android | Oui (capture d'écran + service d'accessibilité RustDesk Input) | Oui |
| iPhone / iPad | **Non** : Apple interdit à toute application d'être contrôlée à distance | Oui (application RustDesk de l'App Store) |
