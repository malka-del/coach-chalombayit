'use strict';
/**
 * POST /api/whatsapp-intake   (appelé par le scénario Make « Notre coach de poche », pas par le navigateur)
 *
 * Reçoit chaque message WhatsApp entrant { from, body, profile_name } et répond :
 *   { handled: true,  reply: "texte" }  -> Make envoie ce texte et s'arrête (accueil, « oui », questions de fiche)
 *   { handled: false }                  -> Make continue vers le Coach IA comme avant
 *
 * Parcours :
 *   numéro inconnu            -> invitation « voulez-vous démarrer votre essai offert ? (répondez OUI) »
 *   « OUI »                   -> fiche créée OU mise à jour (un seul enregistrement par numéro), Statut_Coach_IA = MODE_SOUTIEN,
 *                                Date_debut_essai = aujourd'hui, puis questions : nom -> principal défi
 *   MODE_SOUTIEN en onboarding-> la réponse est rangée dans la fiche
 *   E-mail                    -> facultatif, demandé une seule fois, quand la personne dit au revoir ou merci après un échange
 *                                (étape « email »). Tout autre message que l'e-mail ou « passer » part au Coach IA.
 *   MODE_BILAN / MODE_VIP     -> rien n'est changé
 * Sécurité : en-tête x-intake-secret = variable Vercel INTAKE_SECRET.
 */
const crypto = require('crypto');
const core = require('./_lib/core');
const seance = require('./_lib/seance');
const urgence = require('./_lib/urgence');

const SITE = 'https://coach.chalombayitlelab.com';
const T = {
  invite: `Bonjour 🌿 Je suis Notre coach de poche, le coach de couple de Chalom Bayit Le LAB, disponible 24h/24. Votre numéro n'est pas encore enregistré chez moi.\n\nVoulez-vous démarrer votre essai offert de 14 jours ? Répondez simplement OUI. Je vous demanderai ensuite votre prénom.\n\nEn répondant OUI, vous acceptez que nos échanges soient traités selon la politique de confidentialité : ${SITE}/politique-confidentialite. Ces échanges sont confidentiels et supervisés par une coach humaine.\n\nPour en savoir plus : ${SITE}\n\nCeci est un message automatique.`,
  welcome: `Merci, votre essai de 14 jours démarre maintenant ✨\n\nPour que je m'adresse bien à vous : comment dois-je vous appeler ? (prénom et nom, ou écrivez « passer »)`,
  askEmail: (essai) => `Avec plaisir. Si vous le souhaitez, laissez-moi votre adresse e-mail, ${seance.EMAIL_WHY}.${essai ? ' Elle me servira aussi à vous prévenir de la fin de votre essai.' : ''}\n\nC'est facultatif : vous pouvez écrire PASSER, ou simplement continuer à m'écrire. Vous pourrez vous désinscrire à tout moment.`,
  askDefi: `Merci, c'est noté ✨\n\nDernière question : quel est aujourd'hui le principal défi dans votre couple ? Prenez le temps qu'il vous faut.`,
  consent: `Une dernière étape avant d'échanger ✨\n\nVos messages peuvent parler de votre couple, et parfois de santé, de religion ou d'intimité. Pour vous répondre, ils sont traités par une intelligence artificielle, supervisée par Malka, qui peut les lire.\n\nSi vous êtes d'accord, écrivez J'ACCEPTE. Si vous êtes à deux devant ce téléphone, ne l'écrivez que si vous l'acceptez tous les deux.\n\nVous pourrez retirer cet accord à tout moment en écrivant JE RETIRE.\n${SITE}/politique-confidentialite`,
  consented: `Merci, votre accord est enregistré ✨\n\nVous pouvez m'écrire à nouveau votre message. Si vous étiez en train de démarrer une séance, écrivez PRÊT.`,
  withdrawn: `C'est noté : votre accord est retiré. Vos prochains messages ne seront plus transmis à l'intelligence artificielle. Pour demander l'effacement de vos données, écrivez à malka@chalombayitlelab.com.`,
  error: `Je rencontre un petit souci technique, pouvez-vous réessayer dans quelques minutes ? Merci 🌿`,
};

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
const YES = new Set(['oui', 'ouii', 'ouiii', 'yes', 'ok', 'okay', "d'accord", 'dac', 'daccord', 'je veux bien', 'volontiers', 'avec plaisir', 'oui je veux', 'oui bien sur', 'bien sur', 'oui merci']);
const isYes = (body) => YES.has(norm(body));
const isSkip = (body) => ['passer', 'non', 'non merci', 'plus tard', 'skip', 'pas maintenant'].includes(norm(body));
const consentWord = (body) => {
  const n = norm(body).replace(/'/g, ' ').replace(/\s+/g, ' ');
  if (['j accepte', 'jaccepte', 'oui j accepte'].includes(n)) return 'accept';
  if (['je retire', 'je retire mon accord'].includes(n)) return 'withdraw';
  return null;
};

/* Consentement distinct au traitement par l'IA (CBLL-33), par numéro. La preuve est une ligne datée de l'historique :
   Qui_a_parle = Consentement_IA. La dernière ligne fait foi. À conserver lors de la purge à 6 mois. */
const CONSENT_WHO = 'Consentement_IA';
const CONSENT_YES = "J'ACCEPTE (texte du 27-12-2026)";
async function hasConsent(phone) {
  const { rows } = await core.listRows(core.BR.HIST(), {
    size: 1, orderBy: '-Timestamp',
    filters: core.fAnd({ field: 'Telephone_utilisateur', type: 'equal', value: phone }, { field: 'Qui_a_parle', type: 'equal', value: CONSENT_WHO }),
  });
  return !!rows.length && String(rows[0].fields.Message || '').startsWith("J'ACCEPTE");
}
const saveConsent = (recId, phone, word) => core.createRow(core.BR.HIST(), {
  'Lien couple': [recId], Telephone_utilisateur: phone, Qui_a_parle: CONSENT_WHO,
  Message: word === 'accept' ? CONSENT_YES : 'RETRAIT', Timestamp: new Date().toISOString(),
});

const EMAIL_KEYS = ['Email_contact', 'Email_Femme', 'Email_Mari'];
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const hasEmail = (f) => EMAIL_KEYS.some((k) => String(f[k] || '').trim());

/* Au revoir ou merci, et rien d'autre (« oui merci » ou « non merci » répondent à une question du coach). */
const CLOSING = /\b(merci|au revoir|a bientot|a demain|bonne nuit|bonne soiree|bonne journee|toda)\b/;
const CLOSING_WORDS = new Set('merci toda au revoir a bientot demain bonne nuit soiree journee beaucoup bcp infiniment mille fois grand pour tout ton ta votre vos tes aide ecoute conseils et de m avoir aide aidee ecoute ecoutee c est gentil coach bon chabbat shabbat chalom'.split(' '));
function isClosing(body) {
  const n = norm(body).replace(/'/g, ' ');
  return !String(body).includes('?') && CLOSING.test(n) && n.split(' ').every((w) => CLOSING_WORDS.has(w));
}

/* On ne demande l'e-mail qu'une fois, après un vrai échange avec le coach, et jamais autour d'une alerte de sécurité. */
async function canAskEmail(phone) {
  try {
    const { rows } = await core.listRows(core.BR.HIST(), {
      size: 200, orderBy: '-Timestamp', filters: core.fAnd({ field: 'Telephone_utilisateur', type: 'equal', value: phone }),
    });
    const f = rows.map((r) => r.fields || {});
    const text = (x) => String(x.Message || '');
    if (f.some((x) => text(x).includes(seance.EMAIL_WHY))) return false;
    if (f.some((x) => x.Qui_a_parle === urgence.ALERT_WHO || (x.Qui_a_parle === 'Coach_IA' && /\b(3114|3919|1201)\b/.test(text(x))))) return false;
    const consentAt = f.findIndex((x) => x.Qui_a_parle === CONSENT_WHO);
    const since = consentAt === -1 ? f : f.slice(0, consentAt);
    const auto = [T.consented, T.askDefi, T.consent, T.error];
    return since.filter((x) => x.Qui_a_parle === 'Coach_IA' && !auto.includes(text(x))).length >= 2;
  } catch (e) { console.error('[whatsapp-intake] e-mail facultatif:', e.message); return false; }
}

const cap = (w) => (w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : '');

function parseName(body) {
  const clean = String(body || '').replace(/[^\p{L}\p{M}' -]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const t = clean.split(' ').filter(Boolean);
  if (!t.length || t.length > 4 || clean.length > 60) return null;
  return { prenom: cap(t[0]), nom: t.slice(1).map(cap).join(' ') };
}

/* Les numéros doivent être enregistrés dans Baserow au format international sans espace (ex. +33612345678). */
const PHONE_FIELDS = ['Telephone_contact', 'Telephone_Mari', 'Telephone_Femme'];

/* Écritures possibles d'un même numéro (« +33 6 12… », « 06.12… », « 0033… », « +33 (0)6… », zéro perdu à l'import). Chiffres seuls. */
function phoneForms(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  const m = /^(33|972)(\d{8,9})$/.exec(d);
  return new Set(m ? [d, `00${d}`, `0${m[2]}`, m[2], `${m[1]}0${m[2]}`] : [d]);
}
const samePhone = (stored, forms) => forms.has(String(stored || '').replace(/\D/g, ''));

async function findByPhone(phone) {
  let { rows: recs } = await core.couples.list({
    size: 5,
    filters: core.fOr(...PHONE_FIELDS.map((k) => core.fEq(k, phone))),
  });
  if (!recs.length) {
    // numéro saisi autrement dans la fiche : on présélectionne sur les 2 derniers chiffres (jamais séparés), puis on compare les chiffres
    const forms = phoneForms(phone);
    const tail = String(phone).slice(-2);
    const candidates = await core.couples.all({ filters: core.fOr(...PHONE_FIELDS.map((k) => ({ field: core.FID[k], type: 'contains', value: tail }))) }, 25);
    recs = candidates.filter((r) => PHONE_FIELDS.some((k) => samePhone((r.fields || {})[k], forms)));
    // on réécrit le numéro au format international : Make et le site retrouvent alors la même fiche
    for (const r of recs.slice(0, 5)) {
      const upd = Object.fromEntries(PHONE_FIELDS.filter((k) => samePhone((r.fields || {})[k], forms)).map((k) => [k, phone]));
      await core.couples.update(r.id, upd);
      Object.assign(r.fields, upd);
    }
  }
  const mode = (r) => String((r.fields || {}).Statut_Coach_IA || '');
  return recs.find((r) => /^MODE_/.test(mode(r))) || recs[0] || null;
}
const patch = (id, fields) => core.couples.update(id, fields);

/* Range l'e-mail donné après l'échange. S'il a déjà une fiche sans numéro (quiz), on y réunit l'essai et la conversation. */
async function saveEmail(rec, email, from, ctx) {
  const f = rec.fields || {};
  const note = (t) => ({ 'Questions et commentaires': [String(f['Questions et commentaires'] || '').trim(), t].filter(Boolean).join('\n') });
  const other = await core.findByEmail(email).catch(() => null);
  if (!other || other.id === rec.id) return patch(rec.id, { Etape_onboarding: 'fini', Email_contact: email });
  const of = other.fields || {};
  const phones = PHONE_FIELDS.map((k) => String(of[k] || '').replace(/[\s()-]/g, '')).filter(Boolean);
  if (phones.length && !phones.includes(from)) {
    // sécurité : cet e-mail est rattaché à un AUTRE numéro. On ne fusionne pas (sinon n'importe qui pourrait prendre la fiche de quelqu'un en tapant son e-mail) ; la coach tranchera.
    return patch(rec.id, { Etape_onboarding: 'fini', ...note(`E-mail déjà présent sur la fiche ${other.id} avec un autre numéro : fusion non faite (${email}, numéro ${from}).`) });
  }
  if (f.Seance_offerte_consentement) {
    // une séance offerte est suivie sur cette fiche : on la garde entière, la coach réunira les deux fiches
    return patch(rec.id, { Etape_onboarding: 'fini', Email_contact: email, ...note(`Même e-mail que la fiche ${other.id} : fiches à réunir.`) });
  }
  const upd = { Telephone_contact: from, Statut_Coach_IA: 'MODE_SOUTIEN', Date_debut_essai: f.Date_debut_essai || core.parisDate(), Etape_onboarding: 'fini', Rappel_essai_envoye: !!f.Rappel_essai_envoye };
  for (const k of ['Prenom_contact', 'Nom_Famille', 'Defi_principal']) if (f[k] && !of[k]) upd[k] = f[k];
  await moveHistory(rec.id, other.id, from); // d'abord la conversation : en cas d'échec, l'ancienne fiche reste active
  await patch(other.id, upd);
  await patch(rec.id, { Telephone_contact: '', Statut_Coach_IA: null, Etape_onboarding: 'fini', ...note(`Fiche fusionnée avec la fiche ${other.id} (même e-mail, numéro ${from}).`) });
  ctx.recId = other.id;
}
async function moveHistory(fromId, toId, phone) {
  const rows = await core.listAll(core.BR.HIST(), { size: 200, filters: core.fAnd({ field: 'Telephone_utilisateur', type: 'equal', value: phone }, { field: 'Lien couple', type: 'link_row_has', value: String(fromId) }) });
  for (let i = 0; i < rows.length; i += 200) await core.updateRows(core.BR.HIST(), rows.slice(i, i + 200).map((r) => ({ id: r.id, 'Lien couple': [toId] })));
}

async function runIntake(from, body, profileName, ctx = {}) {
  let rec = await findByPhone(from);
  // Message venant du quiz : « réf. recXXXX-xxxxxxxx » -> on rattache ce numéro à la fiche du quiz
  const refId = core.parseRef(body);
  if (refId && !(rec && /^MODE_/.test(String((rec.fields || {}).Statut_Coach_IA || '')))) {
    try {
      const qrec = await core.couples.get(refId);
      if (qrec && qrec.id && !(qrec.fields || {}).Telephone_contact) {
        await patch(qrec.id, { Telephone_contact: from });
        qrec.fields = { ...(qrec.fields || {}), Telephone_contact: from };
      }
      if (qrec && qrec.id) rec = qrec;
    } catch (e) { console.error('[whatsapp-intake] réf:', e.message); }
  }
  const f = (rec && rec.fields) || {};
  const status = String(f.Statut_Coach_IA || '');
  if (rec && rec.id) { ctx.recId = rec.id; ctx.name = f.Prenom_contact || ''; }

  if (status === 'MODE_BILAN' || status === 'MODE_VIP') return { handled: false };

  // séance offerte (sans effet tant que SEANCE_OFFERTE_ACTIVE n'est pas « 1 »)
  const offered = await seance.handle(body, {
    rec, phone: from, profileName,
    startTrial: () => startTrial(rec, from, profileName, ctx),
  });
  if (offered) {
    if (!ctx.recId) { const made = await findByPhone(from); ctx.recId = made && made.id; ctx.created = !!ctx.recId; }
    return offered;
  }

  if (status === 'MODE_SOUTIEN') {
    const step = String(f.Etape_onboarding || '');
    const text = String(body || '').trim();
    if (!['nom', 'email', 'defi'].includes(step)) {
      if (isClosing(text) && !hasEmail(f) && await canAskEmail(from)) {
        await patch(rec.id, { Etape_onboarding: 'email' });
        const day = core.daysSince(f.Date_debut_essai);
        return { handled: true, reply: T.askEmail(day !== null && day < 13) }; // rappel de fin d'essai : J+13
      }
      return { handled: false };
    }
    const looksFree = text.length > 120 || (step !== 'defi' && text.includes('?'));
    const afterName = async (upd) => {
      await patch(rec.id, { ...upd, Etape_onboarding: 'defi' });
      return { handled: true, reply: T.askDefi };
    };
    // message libre avant l'accord sur l'IA : on ne le range pas dans l'historique
    if (step === 'nom' && looksFree) { ctx.hideBody = true; return afterName({}); }
    if (step === 'defi' && looksFree) { await patch(rec.id, { Etape_onboarding: 'fini' }); return { handled: false }; }

    if (step === 'nom') {
      if (isSkip(text)) return afterName({});
      const n = parseName(text);
      if (!n) { ctx.hideBody = true; return afterName({}); }
      ctx.name = n.prenom;
      const upd = { Prenom_contact: n.prenom };
      if (n.nom) upd.Nom_Famille = n.nom;
      return afterName(upd);
    }
    if (step === 'email') {
      const m = EMAIL_RE.exec(text);
      if (m) {
        await saveEmail(rec, m[0].toLowerCase(), from, ctx);
        return { handled: true, reply: seance.T.emailSaved };
      }
      await patch(rec.id, { Etape_onboarding: 'fini' });
      // facultatif : « passer » est accepté, et tout autre message part normalement au Coach IA
      return isSkip(text) ? { handled: true, reply: seance.T.emailSkipped } : { handled: false };
    }
    // step === 'defi' : on range la réponse, puis le Coach IA répond à son contenu
    if (!(await hasConsent(from))) return { handled: false }; // rien d'intime n'est rangé sans accord
    await patch(rec.id, isSkip(text) ? { Etape_onboarding: 'fini' } : { Etape_onboarding: 'fini', Defi_principal: text.slice(0, 2000) });
    return { handled: false };
  }

  // essai déjà terminé : on propose la suite au lieu de réinviter à un essai qui n'est plus possible
  if (f.Date_debut_essai) return { handled: true, reply: seance.T.trialUsed(seance.suite(f)) };

  // numéro inconnu ou pas encore activé
  if (!isYes(body)) return { handled: true, reply: T.invite };
  return { handled: true, reply: await startTrial(rec, from, profileName, ctx) };
}

/* Démarre l'essai de 14 jours (fiche créée ou mise à jour) et renvoie le message d'accueil. */
async function startTrial(rec, from, profileName, ctx = {}) {
  const f = (rec && rec.fields) || {};
  if (String(f.Statut_Coach_IA || '') === 'MODE_SOUTIEN') return seance.T.trialActive;
  if (f.Date_debut_essai) return seance.T.trialUsed(seance.suite(f));
  const today = core.parisDate();
  const pname = String(profileName || '').trim().slice(0, 60);
  if (rec) {
    const upd = { Statut_Coach_IA: 'MODE_SOUTIEN', Date_debut_essai: today, Etape_onboarding: 'nom', Rappel_essai_envoye: false };
    if (!f.Prenom_contact && pname) upd.Prenom_contact = pname;
    await patch(rec.id, upd);
  } else {
    const fields = {
      Telephone_contact: from, Source: 'Coach_IA', Statut_Client: 'Prospect', Date_premier_contact: today,
      Statut_Coach_IA: 'MODE_SOUTIEN', Date_debut_essai: today, Etape_onboarding: 'nom',
    };
    if (pname) fields.Prenom_contact = pname;
    const made = await core.couples.create(fields);
    ctx.recId = made && made.id;
    ctx.created = !!ctx.recId;
  }
  return T.welcome;
}

/* Avant l'accord, on ne garde que les mots-clés du parcours (COUPLE, OUI ESSAI…), jamais un message libre. */
const HIDDEN = '(message non enregistré : accord pas encore donné)';
const isKeyword = (body) => {
  const n = norm(body);
  return isYes(body) || ['couple', 'seance', 'seance offerte', 'essai', 'pret', 'prets', 'bonjour'].includes(n) || !!seance.parseOffer(n);
};

/* Les tout premiers messages arrivent avant que la fiche existe : on les y rattache dès qu'elle est créée. */
async function linkFirstMessages(recId, phone) {
  try {
    const { rows } = await core.listRows(core.BR.HIST(), {
      size: 50,
      filters: core.fAnd({ field: 'Telephone_utilisateur', type: 'equal', value: phone }, { field: 'Lien couple', type: 'empty', value: '' }),
    });
    await core.updateRows(core.BR.HIST(), rows.map((r) => ({ id: r.id, 'Lien couple': [recId] })));
  } catch (e) { console.error('[whatsapp-intake] rattachement des premiers messages:', e.message); }
}

async function logExchange(recId, userText, reply, name, phone) {
  const now = Date.now();
  const rows = [];
  if (String(userText || '').trim()) rows.push({ 'Lien couple': [recId], Telephone_utilisateur: phone, Message: String(userText).slice(0, 4000), Timestamp: new Date(now - 2000).toISOString(), Qui_a_parle: String(name || 'Utilisateur').slice(0, 60) });
  if (reply) rows.push({ 'Lien couple': [recId], Telephone_utilisateur: phone, Message: String(reply).slice(0, 4000), Timestamp: new Date(now).toISOString(), Qui_a_parle: 'Coach_IA' });
  for (const fields of rows) {
    if (!recId) delete fields['Lien couple']; // numéro sans fiche pour l'instant
    try { await core.createRow(core.BR.HIST(), fields); }
    catch (e) { console.error('[whatsapp-intake] historique:', e.message); }
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ handled: false, error: 'POST uniquement' });
  const secret = process_env('INTAKE_SECRET');
  const got = String(req.headers['x-intake-secret'] || '');
  const ok = secret && got.length === secret.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(secret));
  if (!ok) return res.status(401).json({ handled: false, error: 'Non autorisé' });

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = null; } }
  const from = String((b && b.from) || '').replace(/^whatsapp:/, '').replace(/[\s()-]/g, '');
  if (!/^\+?\d{6,20}$/.test(from)) return res.status(400).json({ handled: false, error: 'from invalide' });
  const body = String((b && b.body) || '').slice(0, 4000);

  try {
    // Make renvoie ici la réponse du coach pendant une séance offerte : nettoyage et détection de fin.
    if (b && b.coach_reply) {
      const done = await seance.finish(b.coach_reply, await findByPhone(from));
      return res.status(200).json({ ...done, action: 'reply' });
    }
    const ctx = {};
    const word = consentWord(body);
    if (word) {
      const rec = await findByPhone(from);
      if (rec) {
        await saveConsent(rec.id, from, word); // si l'écriture échoue, on tombe dans le message d'erreur, sans confirmer
        const step = String((rec.fields || {}).Etape_onboarding || '');
        const reply = word === 'withdraw' ? T.withdrawn : step === 'defi' ? T.askDefi : T.consented;
        await logExchange(rec.id, '', reply, '', from); // le message d'accord lui-même est la ligne Consentement_IA
        return res.status(200).json({ handled: true, reply, action: 'reply' });
      }
    }
    const who = () => ctx.name || (b && b.profile_name);
    let out = await runIntake(from, body, b && b.profile_name, ctx);
    // rien n'atteint l'IA (ni la question intime du défi) sans le second accord
    if ((!out.handled || out.reply === T.askDefi) && !(await hasConsent(from))) {
      // réponse à une question d'accueil ou mot-clé : gardé ; message libre : jamais recopié avant l'accord
      const keep = (out.handled && !ctx.hideBody) || isKeyword(body);
      await logExchange(ctx.recId, keep ? body : HIDDEN, T.consent, who(), from);
      return res.status(200).json({ handled: true, reply: T.consent, action: 'reply' });
    }
    // on garde l'échange d'accueil dans l'historique : le Coach IA a ainsi du contexte (et une conversation à lire) dès le premier vrai message
    if (out.handled) {
      const keep = ctx.recId ? !ctx.hideBody : isKeyword(body);
      if (ctx.created) await linkFirstMessages(ctx.recId, from);
      await logExchange(ctx.recId, keep ? body : HIDDEN, out.reply, who(), from);
    }
    out.action = out.handled ? 'reply' : 'ai';
    return res.status(200).json(out);
  } catch (e) {
    console.error('[whatsapp-intake]', e && e.message);
    // en cas de panne Baserow : on ne laisse pas la personne sans réponse
    return res.status(200).json({ handled: true, action: 'reply', reply: T.error });
  }
};
function process_env(k) { return String((global.process || {}).env[k] || ''); }
module.exports._test = { isClosing, consentWord, T, isYes, isSkip, parseName, findByPhone };
