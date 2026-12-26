'use strict';
/**
 * GET  /api/seance-questionnaire?r=<ligne>&t=<signature>  → le questionnaire (7 questions)
 * POST même adresse                                       → enregistre les réponses, une seule fois
 * Servi par api/unsubscribe.js (route dans vercel.json) : l'offre Vercel Hobby limite le site à 12 fonctions.
 * Le lien signé est envoyé par e-mail 3 jours après la séance offerte (cron-sequence).
 */
const core = require('./core');
const seance = require('./seance');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const page = (title, body) => `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${title} · Chalom Bayit Le LAB</title>
<style>
 body{margin:0;background:#0B0C10;color:#F0EDE6;font-family:Inter,system-ui,sans-serif;padding:28px 18px;line-height:1.55}
 main{max-width:560px;margin:0 auto}
 h1{font-family:Georgia,serif;color:#E2C266;font-weight:400;font-size:1.7rem;margin:0 0 12px}
 label{display:block;margin:22px 0 8px;white-space:pre-line}
 textarea{width:100%;box-sizing:border-box;min-height:90px;border-radius:12px;border:1px solid #3a3d4f;background:#15171f;color:#F0EDE6;padding:12px;font:1rem Inter,system-ui,sans-serif}
 p{color:#B7BCD0}
 label.o{display:inline-block;margin:0 24px 0 0}
 button{display:block;margin-top:26px;background:#E845A8;color:#fff;border:0;border-radius:100px;padding:14px 28px;font:700 .95rem Inter,system-ui,sans-serif;cursor:pointer}
 a{color:#E2C266;word-break:break-word}
</style></head><body><main>${body}</main></body></html>`;

const invalid = page('Lien invalide', `<h1>Lien invalide</h1><p>Ce lien n'est pas valide. Vous pouvez m'écrire sur Instagram : @ChalomBayit_LeLAB.</p>`);
const thanks = () => page('Merci', `<h1>Merci à vous deux 🌿</h1><p>Vos réponses sont enregistrées.</p><p style="white-space:pre-line">${esc(seance.nextSteps()).replace(/https:\/\/[^\s]+/g, (u) => `<a href="${u}">${u}</a>`)}</p>`);

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');

  const id = String((req.query && req.query.r) || '');
  const token = String((req.query && req.query.t) || '');
  if (!/^\d{1,9}$/.test(id) || !core.verifyQuestionnaire(id, token)) return res.status(400).send(invalid);

  try {
    const rec = await core.couples.get(id);
    const f = (rec && rec.fields) || {};
    if (!rec || f.Seance_offerte_statut !== 'Terminee') return res.status(400).send(invalid);
    if (f.Seance_offerte_questionnaire) return res.status(200).send(thanks());

    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? Object.fromEntries(new URLSearchParams(req.body)) : req.body || {};
      const answers = seance.QUESTIONS.map((q, i) => [i + 1, core.clean(body[`q${i + 1}`], 800)]).filter(([, v]) => v);
      if (answers.length) {
        await core.couples.update(rec.id, {
          Seance_offerte_reponses: answers.map(([i, v]) => `Q${i}. ${v}`).join('\n'), Seance_offerte_questionnaire: true, Seance_offerte_etape: '',
        });
        return res.status(200).send(thanks());
      }
    }
    return res.status(200).send(page('Votre avis', `<h1>Votre avis sur la séance</h1><p>Sept questions, à remplir à deux ou seul(e). Vous pouvez en laisser de côté. Rien n'est publié sans votre accord.</p>
<form method="POST" action="?r=${id}&t=${encodeURIComponent(token)}">
${seance.QUESTIONS.map((q, i) => (i + 1 === seance.SHARE_QUESTION
  ? `<label>${i + 1}. ${esc(q)}</label>${['Oui', 'Non'].map((v) => `<label class="o"><input type="radio" name="q${i + 1}" value="${v}"> ${v}</label>`).join('')}`
  : `<label for="q${i + 1}">${i + 1}. ${esc(q)}</label><textarea id="q${i + 1}" name="q${i + 1}" maxlength="800"></textarea>`)).join('\n')}
<button type="submit">Envoyer mes réponses</button></form>`));
  } catch (e) {
    console.error('[seance-questionnaire]', e.message);
    return res.status(500).send(page('Erreur', `<h1>Oups</h1><p>Une erreur est survenue. Réessayez dans quelques minutes.</p>`));
  }
};
