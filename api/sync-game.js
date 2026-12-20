// Passerelle du jeu « Code Source du Couple » : enregistre chaque partie dans la table « Sessions Jeu » de Baserow.
// Durcie : origine contrôlée, taille et forme des données limitées.
// (Aucun secret ne peut être caché dans une page publique : ces garde-fous réduisent les abus, ils ne les suppriment pas.
//  La limite de fréquence est assurée par le pare-feu Vercel.)
const core = require('./_lib/core');

const ALLOWED_ORIGINS = [
  'https://coach.chalombayitlelab.com',
  'https://www.coach.chalombayitlelab.com',
];

function sanitize(v, depth = 0) {
  if (typeof v === 'string') return v.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 20000);
  if (typeof v === 'number' || typeof v === 'boolean' || v === null) return v;
  if (depth > 2) return undefined;
  if (Array.isArray(v)) return v.slice(0, 100).map((x) => sanitize(x, depth + 1));
  if (typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).slice(0, 60)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[String(k).slice(0, 80)] = sanitize(v[k], depth + 1);
    }
    return out;
  }
  return undefined;
}
const num = (x) => { const n = Number(x); return Number.isFinite(n) ? Math.max(0, Math.min(100000, Math.round(n))) : 0; };

module.exports = async function handler(req, res) {
  const origin = req.headers.origin || '';
  const allowed = ALLOWED_ORIGINS.includes(origin);
  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(allowed ? 204 : 403).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });
  if (!allowed) return res.status(403).json({ error: 'Forbidden' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = null; } }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return res.status(400).json({ error: 'Bad Request' });
  if (JSON.stringify(body).length > 40000) return res.status(413).json({ error: 'Payload too large' });

  try {
    const b = sanitize(body);
    const code = String(b.MDP_Jeu || '').trim().slice(0, 100);
    // rattache la partie à la fiche du couple grâce au code d'accès du jeu (si trouvé)
    let idCouple = '';
    if (code) {
      try {
        const { rows } = await core.couples.list({ size: 1, filters: core.fAnd(core.fEq('MDP_Jeu', code)) });
        if (rows[0]) idCouple = String(rows[0].fields.ID_Couple || rows[0].id);
      } catch (e) { console.error('[sync-game] recherche du couple:', e && e.message); }
    }
    const date = b.date && !Number.isNaN(Date.parse(b.date)) ? new Date(b.date).toISOString() : new Date().toISOString();
    await core.createRow(core.BR.JEU(), {
      'Session ID': `${date.slice(0, 19).replace('T', ' ')} ${idCouple || 'anonyme'} ${String(b.status || '')}`.trim(),
      ID_Couple: idCouple,
      MDP_Jeu: code,
      'Prénom P1': String(b.prenom_femme || '').slice(0, 60),
      'Prénom P2': String(b.prenom_mari || '').slice(0, 60),
      'Score P1': num(b.score_femme),
      'Score P2': num(b.score_mari),
      'Total Questions': num(b.total_questions),
      'Détails Réponses': `[${String(b.status || 'completed')}] ${String(b.details_reponses || '')}`.slice(0, 20000),
      Date: date,
    });
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('[sync-game]', error && error.message);
    return res.status(500).json({ error: 'Internal server error' });
  }
};
