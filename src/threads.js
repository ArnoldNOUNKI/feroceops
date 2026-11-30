'use strict';
// Fils de discussion des demandes et des tickets (messages + pièces jointes chiffrées)
const { all, run } = require('./db');

function thread(kind, id, { staff = false } = {}) {
  const col = kind === 'ticket' ? 'ticket_id' : 'request_id';
  const rows = all(`SELECT m.*, u.name author, u.role author_role FROM messages m LEFT JOIN users u ON u.id=m.user_id
    WHERE m.${col}=? ${staff ? '' : 'AND m.internal=0'} ORDER BY m.id`, id);
  const ids = [...new Set(rows.flatMap((m) => JSON.parse(m.doc_ids || '[]')))];
  const docs = ids.length ? Object.fromEntries(all(`SELECT id,name,size FROM documents WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids).map((d) => [d.id, d])) : {};
  return rows.map((m) => ({ ...m, docs: JSON.parse(m.doc_ids || '[]').map((i) => docs[i]).filter(Boolean), fromStaff: m.author_role === 'tech' || m.author_role === 'admin' }));
}

function addMessage(kind, id, userId, body, docs = [], internal = 0) {
  const col = kind === 'ticket' ? 'ticket_id' : 'request_id';
  run(`INSERT INTO messages(${col},user_id,body,internal,doc_ids) VALUES(?,?,?,?,?)`, id, userId, body, internal ? 1 : 0, JSON.stringify(docs.map((d) => d.id)));
  run(`UPDATE ${kind === 'ticket' ? 'tickets' : 'requests'} SET updated_at=datetime('now') WHERE id=?`, id);
}

module.exports = { thread, addMessage };
