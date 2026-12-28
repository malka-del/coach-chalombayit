'use strict';
/**
 * GET /api/cron-sequence  (appelé chaque jour par Vercel Cron, voir vercel.json)
 * Envoie les mails J+3 et J+10 aux prospects du quiz, et le rappel de fin d'essai (J+13) du Coach IA, via le webhook Make.
 *
 * Règles :
 *  - seulement les prospects avec Date_quiz renseignée, Statut_Client = « Prospect »,
 *    non désinscrits, et dont le mail de l'étape n'a pas déjà été envoyé ;
 *  - fenêtre d'envoi : J3 entre 3 et 6 jours, J10 entre 10 et 14 jours (rattrapage si un cron saute) ;
 *  - la case Sequence_J3 / Sequence_J10 est cochée AVANT l'envoi (pas de doublon) et décochée si l'envoi échoue ;
 *  - passer le statut du contact à autre chose que « Prospect » (séance planifiée, client…) arrête la séquence.
 *
 * Test à blanc : /api/cron-sequence?dry=1 (liste ce qui serait envoyé, n'envoie rien).
 */
const core = require('./_lib/core');
const seance = require('./_lib/seance');

const STEPS = [
  { etape: 'J3',  flag: 'Sequence_J3',  min: 3,  max: 6 },
  { etape: 'J10', flag: 'Sequence_J10', min: 10, max: 14 },
  // Fin d'essai du Coach IA (WhatsApp) : « demain votre essai se termine », 13 à 14 jours après le début de l'essai.
  { etape: 'J13', flag: 'Rappel_essai_envoye', min: 13, max: 14, trial: true },
  // Candidatures « couples fondateurs » dont le conjoint n'est pas encore au courant : relance à J+3, puis rappel final le 23 décembre.
  // (uniquement pendant la période de candidature : voir candOpen)
  { etape: 'CAND_R1', flag: 'Relance_cand_1', min: 3, max: 12, cand: true },
  { etape: 'CAND_R2', flag: 'Relance_cand_2', min: 2, max: 30, cand: true, notBefore: '2026-12-23' },
  // Séance offerte non démarrée : rappels après le OUI (date limite = OUI + 14 jours).
  // Le champ Baserow du dernier rappel garde son nom d'origine (J29).
  { etape: 'SO_J3',  flag: 'Seance_offerte_rappel_J3',  min: 3,  max: 6,  seance: true },
  { etape: 'SO_J10', flag: 'Seance_offerte_rappel_J10', min: 10, max: 12, seance: true },
  { etape: 'SO_J13', flag: 'Seance_offerte_rappel_J29', min: 13, max: 13, seance: true },
];
const MAX_PER_RUN = 100;

function pick(f, keys) {
  for (const k of keys) if (f[k] && String(f[k]).trim()) return String(f[k]).trim();
  return '';
}

module.exports = async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ ok: false, error: 'Non autorisé' });
  }
  const dry = req.query && (req.query.dry === '1' || req.query.dry === 'true');
  const summary = { dry: !!dry, sent: [], skipped: [], failed: [] };
  let budget = MAX_PER_RUN;

  for (const step of STEPS) {
    if (step.cand && !core.candOpen()) continue; // hors période de candidature : aucune relance
    if (step.notBefore && core.parisDate() < step.notBefore) continue;
    if (step.seance && !seance.active()) continue;
    const dateField = step.seance ? 'Seance_offerte_consentement' : step.cand ? 'Candidature_date' : step.trial ? 'Date_debut_essai' : 'Date_quiz';
    let records = [];
    try {
      // filtres serveur simples ; les règles fines (statut, délai en jours) sont appliquées ensuite ici
      const base = core.fAnd(core.fFlag('Desinscrit', false), core.fFlag(step.flag, false), core.fFilled(dateField));
      if (step.cand) base.filters.push(core.fFlag('Candidature_fondateur', true));
      const all = await core.couples.all({ filters: base, size: 200 }, 5);
      records = all.filter((r) => {
        const f = r.fields || {};
        const d = core.daysSince(f[dateField]);
        if (d === null || d < step.min || d > step.max) return false;
        if (step.seance) return (!f.Seance_offerte_statut || f.Seance_offerte_statut === 'Choisie') && !!f.Email_contact;
        if (step.cand) return f.Candidature_statut === 'A_confirmer' && !!f.Email_contact;
        if (step.trial) return f.Statut_Coach_IA === 'MODE_SOUTIEN' && !!f.Email_contact;
        return !!f.Profil_Quiz && f.Statut_Client === 'Prospect';
      });
    } catch (e) {
      console.error(`[cron ${step.etape}] Baserow:`, e.message);
      summary.failed.push({ etape: step.etape, error: e.message });
      continue;
    }

    for (const rec of records) {
      if (budget <= 0) break;
      const f = rec.fields || {};
      const email = pick(f, ['Email_contact', 'Email_Femme', 'Email_Mari']).toLowerCase();
      const prenom = pick(f, ['Prenom_contact', 'Prenom_Femme', 'Prenom_Mari']) || 'Bonjour';
      const profile = step.seance ? { code: 'seance', label: 'Séance offerte' } : step.cand ? { code: 'cand', label: 'Candidature' } : step.trial ? { code: 'essai', label: 'Essai Coach IA' } : core.profileFromCrm(f.Profil_Quiz);
      const score = Number(f.Score_quiz);
      if (!email || !profile) { summary.skipped.push({ id: rec.id, etape: step.etape, why: 'email ou profil manquant' }); continue; }
      if (dry) { summary.sent.push({ etape: step.etape, email, profil: profile.code }); continue; }

      budget -= 1;
      try {
        await core.couples.update(rec.id, { [step.flag]: true });
      } catch (e) {
        summary.failed.push({ id: rec.id, etape: step.etape, error: 'marquage: ' + e.message });
        continue; // sans marquage on n'envoie pas (évite les doublons)
      }
      try {
        await core.sendToMake(core.makePayload({
          etape: step.etape, profile, score: Number.isFinite(score) ? score : '',
          prenom, nom: f.Nom_Famille || '', email, telephone: f.Telephone_contact || '',
          cand: step.cand ? { conjoint: 'pas_encore' } : null,
        }));
        summary.sent.push({ etape: step.etape, email, profil: profile.code });
      } catch (e) {
        summary.failed.push({ id: rec.id, etape: step.etape, error: 'envoi: ' + e.message });
        try { await core.couples.update(rec.id, { [step.flag]: false }); } catch (e2) { /* sera réessayé manuellement */ }
      }
    }
  }

  if (seance.active()) await sendQuestionnaires({ dry, summary, budget });

  console.log('[cron-sequence]', JSON.stringify({ sent: summary.sent.length, skipped: summary.skipped.length, failed: summary.failed.length }));
  return res.status(200).json({ ok: true, ...summary });
};

/* Questionnaire 3 jours après la fin d'une séance offerte : étape « fin:<date> » -> « mail:<date> » (marquée avant l'envoi). */
async function sendQuestionnaires({ dry, summary, budget }) {
  let records = [];
  try {
    const all = await core.couples.all({ filters: core.fAnd(core.fFlag('Desinscrit', false), core.fFlag('Seance_offerte_questionnaire', false), core.fFilled('Seance_offerte_etape')), size: 200 }, 5);
    records = all.filter((r) => {
      const f = r.fields || {};
      if (f.Seance_offerte_statut !== 'Terminee' || !f.Email_contact) return false;
      const m = /^fin:(.+)$/.exec(String(f.Seance_offerte_etape || ''));
      const d = m ? core.daysSince(m[1]) : null;
      return d !== null && d >= 3 && d <= 10;
    });
  } catch (e) {
    console.error('[cron SO_Q] Baserow:', e.message);
    summary.failed.push({ etape: 'SO_Q', error: e.message });
    return;
  }
  for (const rec of records.slice(0, Math.max(budget, 0))) {
    const f = rec.fields;
    const email = String(f.Email_contact).trim().toLowerCase();
    if (dry) { summary.sent.push({ etape: 'SO_Q', email, profil: 'seance' }); continue; }
    const before = f.Seance_offerte_etape;
    try { await core.couples.update(rec.id, { Seance_offerte_etape: before.replace(/^fin:/, 'mail:') }); }
    catch (e) { summary.failed.push({ id: rec.id, etape: 'SO_Q', error: 'marquage: ' + e.message }); continue; }
    try {
      await core.sendToMake(core.makePayload({
        etape: 'SO_Q', profile: { code: 'seance', label: 'Séance offerte' }, score: '', prenom: pick(f, ['Prenom_contact', 'Prenom_Femme', 'Prenom_Mari']) || 'Bonjour',
        nom: f.Nom_Famille || '', email, telephone: f.Telephone_contact || '', questionnaire: core.questionnaireUrl(rec.id),
      }));
      summary.sent.push({ etape: 'SO_Q', email, profil: 'seance' });
    } catch (e) {
      summary.failed.push({ id: rec.id, etape: 'SO_Q', error: 'envoi: ' + e.message });
      try { await core.couples.update(rec.id, { Seance_offerte_etape: before }); } catch (e2) { /* à renvoyer à la main */ }
    }
  }
}
