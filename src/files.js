'use strict';
// Réception des fichiers : en mémoire, contrôle de taille et d'extension, puis chiffrement immédiat dans le coffre.
const multer = require('multer');
const path = require('path');
const { run, one } = require('./db');
const S = require('./security');
const { MAX_UPLOAD_MB } = require('./config');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 5, fields: 40 },
  fileFilter: (req, file, cb) => {
    // Les noms de fichiers arrivent en latin1 : on les rétablit en UTF-8
    file.originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
    if (!S.ALLOWED_EXT.test(file.originalname)) { const e = new Error('TYPE'); e.code = 'BAD_TYPE'; return cb(e); }
    cb(null, true);
  },
});

// Enveloppe multer pour afficher un message clair au lieu d'une erreur brute
const accept = (field, max = 5) => (req, res, next) => upload.array(field, max)(req, res, (err) => {
  if (!err) return next();
  const t = res.locals.t;
  const msg = err.code === 'LIMIT_FILE_SIZE' ? t('Fichier trop volumineux ({n} Mo maximum).', { n: MAX_UPLOAD_MB })
    : err.code === 'BAD_TYPE' ? t('Type de fichier non accepté.') : err.code === 'LIMIT_FILE_COUNT' ? t('5 fichiers maximum à la fois.') : t('Envoi du fichier impossible.');
  res.status(400).render('error', { code: 400, message: msg });
});

function saveFiles(files, { orgId, userId, folder = 'general', staffOnly = 0 }) {
  return (files || []).map((f) => {
    const s = S.storeEncrypted(f.buffer);
    const name = path.basename(f.originalname).replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').slice(0, 180) || 'fichier';
    const id = run('INSERT INTO documents(org_id,uploader_id,name,mime,size,storage,iv,tag,sha256,folder,staff_only) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      orgId, userId, name, String(f.mimetype || 'application/octet-stream').slice(0, 120), f.size, s.storage, s.iv, s.tag, s.sha256, folder, staffOnly ? 1 : 0).lastInsertRowid;
    return one('SELECT * FROM documents WHERE id=?', id);
  });
}

// Téléchargement : toujours en pièce jointe, jamais affiché dans le navigateur (évite l'exécution de contenu)
function sendDoc(res, doc) {
  const data = S.readDecrypted(doc);
  res.set({
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${doc.name.replace(/[^\w.\- ]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(doc.name)}`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(data);
}

module.exports = { accept, saveFiles, sendDoc };
