'use strict';
/**
 * GET /api/cron-digest  (déclenché chaque soir par Vercel Cron, ou à la main avec ?dry=1)
 * Résumé quotidien pour Alison : nouveaux quiz, inscriptions webinaire, essais Coach IA démarrés,
 * candidatures, et nombre de conversations Coach IA actives aujourd'hui.
 * Confidentialité : seuls les prénoms et des compteurs sont lus/écrits ; ni coordonnées ni texte des conversations.
 * Le mail n'est envoyé qu'à Alison (CANDIDATURE_NOTIF_EMAIL), uniquement s'il s'est passé quelque chose.
 */
const core = require('./_lib/core');

const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/* Prénoms des fiches dont le champ date tombe aujourd'hui (calendrier de Paris). Filtre serveur : champ rempli (+ case cochée) ; le jour exact est testé ici. */
async function names(dateField, extraFilters) {
  const filters = core.fAnd(core.fFilled(dateField), ...(extraFilters || []));
  const rows = await core.couples.all({ filters, orderBy: `-${dateField}`, size: 200 }, 3);
  const today = core.parisDate();
  return rows
    .filter((r) => {
      const v = (r.fields || {})[dateField];
      if (!v) return false;
      const s = String(v);
      return (s.length > 10 ? core.parisDate(new Date(s)) : s) === today;
    })
    .map((r) => ({ prenom: String((r.fields || {}).Prenom_contact || 'Anonyme').slice(0, 40), f: r.fields || {} }));
}

async function activeConversations() {
  const today = core.parisDate();
  const ids = new Set();
  for (let page = 1; page <= 5; page++) {
    const { rows, next } = await core.listRows(core.BR.HIST(), { orderBy: '-Timestamp', size: 200, page });
    let stop = false;
    for (const r of rows) {
      const ts = (r.fields || {}).Timestamp;
      if (!ts) continue;
      if (core.parisDate(new Date(ts)) !== today) { stop = true; break; }
      if ((r.fields || {}).Qui_a_parle !== 'Coach_IA') for (const l of ((r.fields || {})['Lien couple'] || [])) ids.add(l.id);
    }
    if (stop || !next) break;
  }
  return ids.size;
}

const list = (arr) => arr.map((a) => `<li>${esc(a.prenom)}${a.note ? ` <span style="color:#64748B">· ${esc(a.note)}</span>` : ''}</li>`).join('');
const block = (title, arr) => (arr.length ? `<h3 style="margin:18px 0 6px;font-size:15px">${esc(title)} (${arr.length})</h3><ul style="margin:0;padding-left:20px">${list(arr)}</ul>` : '');

module.exports = async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ ok: false, error: 'Non autorisé' });
  const dry = req.query && (req.query.dry === '1' || req.query.dry === 'true');

  const out = { quiz: [], web: [], essai: [], cand: [], conv: 0, errors: [] };
  const run = async (key, fn) => { try { out[key] = await fn(); } catch (e) { out.errors.push(`${key}: ${String((e && e.message) || e).slice(0, 120)}`); } };

  await run('quiz', async () => (await names('Date_quiz')).map((r) => ({ prenom: r.prenom, note: r.f.Profil_Quiz || '' })));
  await run('web', async () => (await names('Webinaire_date', [core.fFlag('Webinaire_1dec', true)])).map((r) => ({ prenom: r.prenom })));
  await run('essai', async () => (await names('Date_debut_essai')).map((r) => ({ prenom: r.prenom })));
  await run('cand', async () => (await names('Candidature_date')).map((r) => ({ prenom: r.prenom })));
  await run('conv', activeConversations);

  const activity = out.quiz.length + out.web.length + out.essai.length + out.cand.length + out.conv;
  const summary = { dry: !!dry, quiz: out.quiz.length, web: out.web.length, essai: out.essai.length, cand: out.cand.length, conversations: out.conv, errors: out.errors, sent: false };
  if (!activity && !out.errors.length) return res.status(200).json({ ok: true, ...summary, note: 'rien à signaler, aucun mail' });

  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1E293B;line-height:1.6"><h2 style="margin:0 0 4px">Résumé du jour</h2><p style="margin:0;color:#64748B;font-size:13px">${esc(core.parisDate())}</p>`
    + block('Quiz terminés', out.quiz) + block('Inscriptions au webinaire', out.web) + block('Essais Coach IA démarrés', out.essai) + block('Candidatures', out.cand)
    + (out.conv ? `<h3 style="margin:18px 0 6px;font-size:15px">Conversations Coach IA actives aujourd'hui</h3><p style="margin:0">${out.conv} personne(s) ont écrit au coach.</p>` : '')
    + (out.errors.length ? `<p style="color:#B91C1C;font-size:13px;margin-top:18px">Une partie du résumé n'a pas pu être lue : ${esc(out.errors.join(' · '))}</p>` : '')
    + `<p style="color:#64748B;font-size:12px;margin-top:22px">Prénoms et compteurs uniquement. Les coordonnées et les conversations restent dans Baserow.</p></div>`;

  if (dry) return res.status(200).json({ ok: true, ...summary, note: 'dry : mail non envoyé' });
  try {
    await core.sendToMake({ email: core.candNotifEmail(), subject: `Résumé du jour · ${out.quiz.length} quiz · ${out.web.length} webinaire · ${out.essai.length} essai(s) IA`, html, etape: 'NOTIF_DIGEST', profil: 'digest', profil_label: 'Résumé quotidien', score: '', prenom: 'Alison', nom: '', telephone: '', unsub_url: '' });
    summary.sent = true;
  } catch (e) { summary.errors.push(`mail: ${String((e && e.message) || e).slice(0, 120)}`); }
  return res.status(200).json({ ok: true, ...summary });
};
