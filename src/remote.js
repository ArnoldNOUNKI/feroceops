'use strict';
/* Prise en main à distance : s'appuie sur un serveur RustDesk auto-hébergé (REMOTE_HOST, REMOTE_KEY).
   La plateforme fournit des lanceurs préconfigurés par système, recueille le consentement du client,
   conserve l'identifiant et le mot de passe temporaire chiffrés le temps de la session, puis les efface. */
const { PUBLIC_URL, CLIENT_URL } = require('./config');

const HOST = (process.env.REMOTE_HOST || '').trim();
const KEY = (process.env.REMOTE_KEY || '').trim();
const enabled = () => !!(HOST && KEY);

// Chaîne de configuration RustDesk : JSON encodé en base64, sans « = », puis inversé
function configString() {
  const json = JSON.stringify({ host: HOST, relay: `${HOST}:21117`, api: '', key: KEY });
  return Buffer.from(json).toString('base64').replace(/=+$/, '').split('').reverse().join('');
}

const PLATFORMS = {
  windows: { label: 'Windows', icon: 'server' },
  macos: { label: 'macOS', icon: 'server' },
  linux: { label: 'Linux', icon: 'server' },
  android: { label: 'Android', icon: 'mobile' },
};
const RELEASES = 'https://github.com/rustdesk/rustdesk/releases/latest';
const API = 'https://api.github.com/repos/rustdesk/rustdesk/releases/latest';

// Windows : lancement sans installation ni droits administrateur. La configuration est portée par le nom du fichier.
function windowsScript() {
  const fileName = KEY.includes('/') ? 'rustdesk.exe' : `rustdesk-host=${HOST},key=${KEY},.exe`;
  return `# FeroceOps — assistance à distance (Windows)
# Télécharge le client officiel RustDesk depuis GitHub et le lance, déjà relié au serveur FeroceOps.
# Aucun accès n'est possible tant que vous ne communiquez pas l'ID et le mot de passe affichés.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'aarch64' } else { 'x86_64' }
Write-Host 'Recherche de la dernière version de RustDesk...'
$rel = Invoke-RestMethod -Uri '${API}' -Headers @{ 'User-Agent' = 'FeroceOps' }
$asset = $rel.assets | Where-Object { $_.name -match "$arch\\.exe$" } | Select-Object -First 1
if (-not $asset) { throw "Version Windows introuvable : téléchargez-la sur ${RELEASES}" }
$dir = Join-Path $env:TEMP 'FeroceOps'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$exe = Join-Path $dir '${fileName}'
Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $exe -UseBasicParsing
$sig = Get-AuthenticodeSignature $exe
if ($sig.Status -ne 'Valid') { Write-Warning "Signature du fichier : $($sig.Status)" }
${KEY.includes('/') ? `& $exe --config '${configString()}'\nStart-Sleep -Seconds 2\n` : ''}Start-Process $exe
Write-Host ''
Write-Host 'RustDesk est ouvert. Recopiez l''ID et le mot de passe affichés dans votre espace FeroceOps :'
Write-Host '${CLIENT_URL}/espace/prise-en-main'
`;
}

// macOS : installation dans /Applications puis application de la configuration
function macosScript() {
  return `#!/bin/bash
# FeroceOps — assistance à distance (macOS)
set -euo pipefail
CFG='${configString()}'
ARCH=$(uname -m); [ "$ARCH" = "arm64" ] && ARCH=aarch64
echo "Recherche de la dernière version de RustDesk..."
URL=$(curl -fsSL -H 'User-Agent: FeroceOps' '${API}' | grep -o "https://[^\\"]*-$ARCH\\.dmg" | head -n1)
[ -n "$URL" ] || { echo "Version introuvable : ${RELEASES}"; exit 1; }
TMP=$(mktemp -d); curl -fL "$URL" -o "$TMP/rustdesk.dmg"
MNT=$(hdiutil attach "$TMP/rustdesk.dmg" -nobrowse | grep -o '/Volumes/.*' | head -n1)
rm -rf /Applications/RustDesk.app && cp -R "$MNT/RustDesk.app" /Applications/
hdiutil detach "$MNT" -quiet; rm -rf "$TMP"
/Applications/RustDesk.app/Contents/MacOS/RustDesk --config "$CFG" || true
open -a RustDesk
echo
echo "Autorisez RustDesk dans Réglages Système > Confidentialité et sécurité :"
echo "  - Enregistrement de l'écran   - Accessibilité"
echo "Puis recopiez l'ID et le mot de passe affichés dans ${CLIENT_URL}/espace/prise-en-main"
`;
}

// Linux : paquet officiel (deb ou rpm) selon la distribution, sinon AppImage
function linuxScript() {
  return `#!/bin/bash
# FeroceOps — assistance à distance (Linux). Lancer avec sudo.
set -euo pipefail
CFG='${configString()}'
[ "$(id -u)" -eq 0 ] || { echo "Relancez avec sudo."; exit 1; }
ARCH=$(uname -m); [ "$ARCH" = "arm64" ] && ARCH=aarch64
JSON=$(curl -fsSL -H 'User-Agent: FeroceOps' '${API}')
pick() { echo "$JSON" | grep -o "https://[^\\"]*$1" | head -n1; }
TMP=$(mktemp -d)
if command -v apt-get >/dev/null; then
  URL=$(pick "$ARCH\\.deb"); curl -fL "$URL" -o "$TMP/rustdesk.deb"; apt-get install -y "$TMP/rustdesk.deb"
elif command -v dnf >/dev/null; then
  URL=$(pick "$ARCH\\.rpm"); curl -fL "$URL" -o "$TMP/rustdesk.rpm"; dnf install -y "$TMP/rustdesk.rpm"
elif command -v zypper >/dev/null; then
  URL=$(pick "$ARCH-suse\\.rpm"); curl -fL "$URL" -o "$TMP/rustdesk.rpm"; zypper --non-interactive install --allow-unsigned-rpm "$TMP/rustdesk.rpm"
else
  URL=$(pick "$ARCH\\.AppImage"); curl -fL "$URL" -o /usr/local/bin/rustdesk; chmod +x /usr/local/bin/rustdesk
fi
rm -rf "$TMP"
rustdesk --config "$CFG" || true
[ -n "\${SUDO_USER:-}" ] && sudo -u "$SUDO_USER" rustdesk --config "$CFG" || true
echo
echo "RustDesk est installé et relié au serveur FeroceOps. Ouvrez-le depuis le menu des applications,"
echo "puis recopiez l'ID et le mot de passe affichés dans ${CLIENT_URL}/espace/prise-en-main"
`;
}

const scripts = { windows: windowsScript, macos: macosScript, linux: linuxScript };
const oneLiners = () => ({
  windows: `irm ${PUBLIC_URL}/prise-en-main/windows.ps1 | iex`,
  macos: `curl -fsSL ${PUBLIC_URL}/prise-en-main/macos.sh | bash`,
  linux: `curl -fsSL ${PUBLIC_URL}/prise-en-main/linux.sh | sudo bash`,
});

module.exports = { HOST, KEY, enabled, configString, PLATFORMS, RELEASES, scripts, oneLiners };
