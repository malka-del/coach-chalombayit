'use strict';
/**
 * Séance offerte dans WhatsApp. Inactif tant que la variable Vercel SEANCE_OFFERTE_ACTIVE n'est pas « 1 ».
 *
 * Champs Baserow (table Couples & CRM), préfixe Seance_offerte_ :
 *   consentement (date du OUI) · limite (OUI + 14 jours) · choix · statut · demarrage · etape · questionnaire · reponses
 * Étapes avant la séance : ordre -> liste -> pret. Après la séance : fin:<date> puis mail:<date>.
 * L'e-mail est facultatif et demandé à la fin de la séance. Sans e-mail : ni rappels, ni questionnaire.
 *
 * Retour : null (le parcours habituel continue) | { handled:true, reply } | { handled:false, seance, seance_doc }
 */
const crypto = require('crypto');
const core = require('./core');

const SITE = 'https://coach.chalombayitlelab.com';
const LAST_DAY = '2027-01-22'; // dernier jour pour dire OUI (heure de Paris)
const DAYS = 14;

const SESSIONS = [
  { code: 'Bilan', label: 'Bilan de couple', doc: '1yWemRph7nzI_HCC9aEX5u0QlBtbSF1wticaDsCH5uZY', keys: ['bilan'] },
  { code: 'Mise_a_jour', label: 'Mise à jour du couple', doc: '1SNhRaT5dmSi1WiYkEQ3FNwL7yKGjL22AoBiazaHgL7Y', keys: ['mise a jour'] },
  { code: 'Reprogrammation', label: 'Reprogrammation', doc: '17qnStVf6dSizoL8VXq-mNfv0UFosF-znltNnMpxMBkk', keys: ['reprogrammation'] },
  { code: 'Reconnexion', label: 'Reconnexion', doc: '1NJ_bzA0Q4yjBUgsMrivXCA93ra2Tl4Z98PDjlmbX_NM', keys: ['reconnexion'] },
  { code: 'Debugage', label: 'Débugage (les conflits)', doc: '1-MGUWZnDhfQFHYkAMxYYsfYbsi41dqEqANIscyFbGys', keys: ['debugage', 'debogage'] },
  { code: 'Dette_technique', label: 'Traiter la dette technique (les blessures anciennes)', doc: '1QnLW0egnKoxrXdLUakavBbrNxyDBz9F5rRIZIJab6yg', keys: ['dette'] },
];

const QUESTIONS = [
  `Qu'est-ce qui vous a le plus aidés ?`,
  `Qu'est-ce qui vous a gênés ?`,
  `Recommanderiez-vous cette séance à un couple proche, et avec quels mots ?`,
  `Combien seriez-vous prêts à payer pour une séance de coaching animée par l'IA ?\n1. Je ne paierais pas\n2. Moins de 10 €\n3. 10 à 20 €\n4. 21 à 35 €\n5. 36 à 49 €\n6. Plus de 49 €`,
  `Souhaitez-vous poursuivre le coaching ?\n1. Oui, avec le Coach IA\n2. Oui, avec un humain\n3. Oui, avec les deux\n4. Non, une séance nous a suffi\n5. Non, autre (précisez)`,
  `Avez-vous un commentaire libre à nous laisser ?`,
  `Êtes-vous d'accord pour partager votre expérience de manière anonyme, afin d'encourager d'autres couples à faire un coaching de couple ?`,
];

/* Fin de séance : d'abord la visio (réservation sur le site), puis les autres options en contact direct, sans candidature. */
const BOOKING_URL = `${SITE}/#accompagnements`;
const INSTA_URL = 'https://www.instagram.com/chalombayit_lelab/';
const FORM_URL = 'https://form.jotform.com/253446337227358';
const nextSteps = () => `Pour garder l'élan, je vous conseille une prochaine séance dans deux semaines 🌿\n\nEn visio avec Alison Malka, prenez rendez-vous sur le site : ${BOOKING_URL}\n\nPour les autres options :\n• le programme hybride au tarif de lancement de 249 € : 5 séances complémentaires avec le Coach IA et 2 visios avec Alison Malka\n• ou une séance à l'unité avec le Coach IA (payante)\n\nContactez-moi directement :\nInstagram : ${INSTA_URL}\nFormulaire de contact : ${FORM_URL}`;

/* Aucune réponse ne ferme la porte : on propose une suite avec le Coach IA (la première possible) et une suite avec Alison. */
const BILAN_URL = 'https://buy.stripe.com/8x29AU9FG4kK7uobRu6g801';
const ABO_URL = 'https://buy.stripe.com/dRmeVeg4418y3e89Jm6g800';
const seanceOpen = (f, now) => active() && !['Terminee', 'Expiree'].includes(String(f.Seance_offerte_statut || ''))
  && (f.Seance_offerte_consentement ? !(f.Seance_offerte_limite && now > new Date(f.Seance_offerte_limite)) : core.parisDate(now) <= LAST_DAY);
const bilanDone = (f) => f.Seance_offerte_statut === 'Terminee' && f.Seance_offerte_choix === 'Bilan';
/* f : fiche du couple ; other : autre fiche du même couple (même e-mail), si c'est elle qui a utilisé la séance. */
function suite(f = {}, { now = new Date(), other = null } = {}) {
  const soutien = f.Statut_Coach_IA === 'MODE_SOUTIEN';
  const bilan = !bilanDone(f) && !bilanDone(other || {});
  // sans consentement déjà donné, la réponse OUI ESSAI doit valoir accord en connaissance de cause
  const accord = f.Seance_offerte_consentement ? '' : `\nVotre réponse vaut accord pour le traitement de vos données : ${SITE}/politique-confidentialite`;
  let coach;
  if (!other && seanceOpen(f, now)) coach = `votre séance de couple offerte vous attend. Écrivez COUPLE.`;
  else if (!soutien && !f.Date_debut_essai) coach = `je vous offre 14 jours d'essai du mode Soutien, pour m'écrire à toute heure. Répondez OUI ESSAI.${accord}`;
  else if (bilan) coach = `faites votre bilan de couple (49 €).\n${BILAN_URL}`;
  else if (soutien) coach = `le mode Soutien reste ouvert, écrivez-moi ici quand vous en avez besoin.`;
  else coach = `retrouvez le mode Soutien avec l'abonnement.\n${ABO_URL}`;
  return `Pour continuer, vous avez le choix :\n\n• Avec moi, le Coach IA : ${coach}\n\n• Avec Alison Malka, en visio : choisissez votre créneau.\n${BOOKING_URL}\n\nAlison propose aussi un programme hybride, qui associe le Coach IA et des visios avec elle. Écrivez-lui directement sur Instagram :\n${INSTA_URL}`;
}

/* Formulation d'Alison (31/12/2026). Sert aussi à reconnaître, dans l'historique, que l'e-mail a déjà été demandé. */
const EMAIL_WHY = 'pour recueillir votre avis et vous tenir informé(e) des prochaines actualités';

const SHARE_QUESTION = 7; // réponse Oui / Non dans le formulaire

const list = () => SESSIONS.map((s, i) => `${i + 1}. ${s.label}`).join('\n');
const T = {
  offer: `Bonjour 🌿 Je suis Notre coach de poche, le coach de couple de Chalom Bayit Le LAB.\n\nJe peux vous proposer :\n• un essai offert de 14 jours du mode soutien\n• une séance de couple offerte, que j'anime, à faire à deux dans les 14 jours\n\nRépondez OUI ESSAI, OUI SÉANCE ou OUI LES DEUX.\n\nVotre réponse vaut accord pour le traitement de vos données (échanges, et e-mail si vous me le donnez) selon notre politique de confidentialité : ${SITE}/politique-confidentialite. Une coach humaine supervise. Ceci est un message automatique.`,
  order: `Avec plaisir ✨ Par quoi voulez-vous commencer ? Répondez ESSAI ou SÉANCE.`,
  choose: `Voici les séances. Répondez avec le numéro de votre choix (une seule séance, choisie une fois pour toutes) :\n\n${list()}`,
  askEmail: `Merci pour cette séance 🌿 Si vous le souhaitez, laissez-moi votre adresse e-mail, ${EMAIL_WHY}.\n\nC'est facultatif : écrivez PASSER si vous préférez. Vous pourrez vous désinscrire à tout moment.`,
  emailSaved: `Merci, c'est noté. À bientôt.`,
  emailSkipped: `C'est noté, sans aucun souci. À bientôt.`,
  ready: (s) => `Votre séance offerte : ${s.label}.\n\nElle se fait à deux, en une ou plusieurs fois. Installez-vous ensemble autour d'un même téléphone : toute la séance se fera sur celui-ci. Quand vous y êtes, écrivez PRÊT.\n\nPour faire une pause et revenir au mode Soutien, écrivez SOUTIEN. Pour reprendre, écrivez SÉANCE.`,
  paused: `Votre séance est en pause 🌿 Je repasse en mode Soutien. Quand vous serez de nouveau ensemble, écrivez SÉANCE pour la reprendre.`,
  noSupport: `Votre séance est en pause 🌿 Le mode Soutien se fait avec l'essai offert de 14 jours : répondez OUI ESSAI pour l'activer. Écrivez SÉANCE pour reprendre votre séance.`,
  elsewhere: `Votre séance offerte se déroule sur l'autre téléphone du couple 🌿 Retrouvez-vous ensemble autour de celui-ci pour la continuer.`,
  closed: (next) => `L'offre de séance offerte est terminée 🌿\n\n${next}`,
  used: (next) => `Votre séance offerte a déjà été utilisée. J'espère qu'elle vous a fait du bien 🌿\n\n${next}`,
  expired: (next) => `Le délai de 14 jours pour faire votre séance offerte est passé 🌿\n\n${next}`,
  trialUsed: (next) => `Votre essai offert de 14 jours a déjà été utilisé 🌿\n\n${next}`,
  trialActive: `Le mode Soutien est déjà actif sur ce numéro 🌿 Vous pouvez m'écrire ici, dès maintenant.`,
};

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
/* Jeu « Code Source du Couple » (séance Mise à jour) : le code est créé ici et rangé dans MDP_Jeu, jamais inventé par l'IA. */
const GAME_URL = `${SITE}/code-source.html`;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 6 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');
const gameText = (code) => `Pendant la séance, vous jouerez au Code Source du Couple sur le site : ${GAME_URL}\nVotre code d'accès : ${code}\nChoisissez 5, 10 ou 15 questions, puis revenez ici.`;

/* Parties jouées avec le code du couple depuis le début de la séance, pour que le coach s'appuie sur les vraies réponses. */
async function gameResults(code, since) {
  if (!code) return '';
  try {
    const { rows } = await core.listRows(core.BR.JEU(), { size: 5, orderBy: '-Date', filters: core.fAnd(core.fEq('MDP_Jeu', code)) });
    const from = since ? Date.parse(since) - 60000 : 0;
    return rows.map((r) => r.fields || {}).filter((g) => !from || Date.parse(g.Date) >= from).reverse()
      .map((g) => `Partie du ${String(g.Date).slice(0, 10)} : ${g['Prénom P1']} ${g['Score P1']} pt(s), ${g['Prénom P2']} ${g['Score P2']} pt(s)\n${g['Détails Réponses'] || ''}`)
      .join('\n\n').slice(-12000);
  } catch (e) { console.error('[seance] résultats du jeu:', e.message); return ''; }
}

const active = () => process.env.SEANCE_OFFERTE_ACTIVE === '1';
const isTrigger = (n) => n === 'couple' || n === 'seance offerte' || n === 'seance';
const isPause = (n) => ['soutien', 'mode soutien', 'pause', 'pause seance'].includes(n);
const isResume = (n) => isTrigger(n) || n === 'reprendre' || n === 'reprendre la seance';
const parseOffer = (n) => (n === 'oui les deux' ? 'both' : n === 'oui seance' || n === 'oui la seance' ? 'seance' : n === 'oui essai' || n === 'oui l essai' ? 'trial' : null);
function parseSession(body) {
  const n = norm(body);
  const num = /^([1-6])$/.exec(n);
  if (num) return SESSIONS[Number(num[1]) - 1];
  const hits = SESSIONS.filter((s) => s.keys.some((k) => n.includes(k)));
  return hits.length === 1 ? hits[0] : null;
}
const addDays = (d, n) => new Date(d.getTime() + n * 86400000);

async function ensureCode(rec) {
  const f = rec.fields || (rec.fields = {});
  if (f.MDP_Jeu) return f.MDP_Jeu;
  const code = newCode();
  await core.couples.update(rec.id, { MDP_Jeu: code });
  f.MDP_Jeu = code;
  return code;
}

/* Le coach écrit ce repère au moment du jeu (séance Mise à jour) : il est remplacé ici par le lien et le code. */
const GAME_MARK = /\\?\[\\?\[?\s*LIEN(?:\\?_| )JEU\s*\\?\]\\?\]?/gi;

/* Effets : { rec, phone, profileName, startTrial() } ; startTrial crée ou met à jour l'essai et renvoie le message d'accueil. */
async function handle(body, { rec, phone, profileName, startTrial, now = new Date() }) {
  if (!active()) return null;
  const f = (rec && rec.fields) || {};
  const mode = String(f.Statut_Coach_IA || '');
  if (mode === 'MODE_BILAN' || mode === 'MODE_VIP') return null;
  const n = norm(body);
  const statut = String(f.Seance_offerte_statut || '');
  const etape = String(f.Seance_offerte_etape || '');
  const consent = f.Seance_offerte_consentement;
  const reply = (text) => ({ handled: true, reply: text });
  const set = (fields) => core.couples.update(rec.id, fields);
  const open = core.parisDate(now) <= LAST_DAY;
  const late = !!f.Seance_offerte_limite && now > new Date(f.Seance_offerte_limite);

  const offer = parseOffer(n);

  // juste après la séance : réponse à la demande d'e-mail, facultative
  if (statut === 'Terminee' && etape.startsWith('fin:') && !f.Email_contact) {
    const m = EMAIL_RE.exec(String(body));
    if (m && String(body).trim().length <= 120) { await set({ Email_contact: m[0].toLowerCase() }); return reply(T.emailSaved); }
    if (n === 'passer' || (mode !== 'MODE_SOUTIEN' && (n === 'non' || n === 'non merci'))) return reply(T.emailSkipped);
  }

  // séance terminée : le questionnaire part par e-mail (voir cron-sequence et seance-questionnaire)
  if (statut === 'Terminee' || statut === 'Expiree') {
    if (offer === 'trial') return reply(await startTrial());
    return isTrigger(n) || offer ? reply((statut === 'Terminee' ? T.used : T.expired)(suite(f, { now }))) : null;
  }
  if (consent && late) {
    await set({ Seance_offerte_statut: 'Expiree', Seance_offerte_etape: '' });
    if (offer === 'trial') return reply(await startTrial());
    return reply(T.expired(suite({ ...f, Seance_offerte_statut: 'Expiree' }, { now })));
  }

  // message « séance prête », avec le lien et le code du jeu pour la Mise à jour
  const gameCode = () => ensureCode(rec);
  const ready = async (s) => T.ready(s);

  // séance en cours : Make prend le prompt de la séance choisie
  if (statut === 'En_cours') {
    const s = SESSIONS.find((x) => x.code === f.Seance_offerte_choix);
    if (s && s.code === 'Mise_a_jour' && n === 'code') return reply(gameText(await gameCode()));
    if (!s) return null;
    // « tel:+336… » : la séance a lieu sur un seul téléphone ; l'autre garde sa conversation privée
    // « pause:+336… » : la couple a mis la séance en pause pour revenir au mode Soutien
    const paused = etape.startsWith('pause:');
    const host = paused ? etape.slice(6) : etape.startsWith('tel:') ? etape.slice(4) : '';
    if (host && host !== phone) {
      if (offer === 'trial') return reply(await startTrial());
      return mode === 'MODE_SOUTIEN' && !isTrigger(n) && offer !== 'seance' ? null : reply(T.elsewhere);
    }
    if (isPause(n)) {
      await set({ Seance_offerte_etape: `pause:${phone}` });
      return reply(mode === 'MODE_SOUTIEN' ? T.paused : T.noSupport);
    }
    if (paused) {
      if (offer === 'trial') return reply(await startTrial());
      if (!isResume(n) && offer !== 'seance') return mode === 'MODE_SOUTIEN' ? null : reply(T.noSupport);
      await set({ Seance_offerte_etape: `tel:${phone}` });
    }
    if (!host) await set({ Seance_offerte_etape: `tel:${phone}` });
    const jeu = s.code === 'Mise_a_jour' ? await gameResults(f.MDP_Jeu, f.Seance_offerte_demarrage) : '';
    return { handled: false, seance: s.code, seance_doc: s.doc, jeu };
  }

  if (!consent) {
    if (isTrigger(n)) return reply(open ? T.offer : T.closed(suite(f, { now })));
    if (!offer) return null;
    if (offer === 'trial') return reply(await startTrial());
    if (!open) return reply(T.closed(suite(f, { now })));
    const fields = {
      Seance_offerte_consentement: now.toISOString(), Seance_offerte_limite: addDays(now, DAYS).toISOString(),
      Seance_offerte_etape: offer === 'both' ? 'ordre' : 'liste',
    };
    if (rec) await set(fields);
    else {
      const base = { Telephone_contact: phone, Source: 'Coach_IA', Statut_Client: 'Prospect', Date_premier_contact: core.parisDate(now) };
      if (profileName) base.Prenom_contact = String(profileName).trim().slice(0, 60);
      await core.couples.create({ ...base, ...fields });
    }
    return reply(offer === 'both' ? T.order : T.choose);
  }

  // consentement donné, séance pas encore démarrée
  if (offer === 'trial') return reply(await startTrial());
  if (etape === 'ordre') {
    if (n === 'seance' || n === 'la seance') { await set({ Seance_offerte_etape: 'liste' }); return reply(T.choose); }
    if (n === 'essai' || n === 'l essai') { await set({ Seance_offerte_etape: 'liste_plus_tard' }); return reply(await startTrial()); }
    return reply(T.order);
  }
  if (isTrigger(n) || offer === 'seance') {
    if (!statut) { await set({ Seance_offerte_etape: 'liste' }); return reply(T.choose); }
    const s = SESSIONS.find((x) => x.code === f.Seance_offerte_choix);
    await set({ Seance_offerte_etape: 'pret' }); return reply(await ready(s));
  }
  if (etape === 'liste') {
    const s = parseSession(body);
    if (!s) return mode === 'MODE_SOUTIEN' ? null : reply(T.choose);
    await set({ Seance_offerte_choix: s.code, Seance_offerte_statut: 'Choisie', Seance_offerte_etape: 'pret' });
    return reply(await ready(s));
  }
  const s = SESSIONS.find((x) => x.code === f.Seance_offerte_choix);
  // « email » : ancienne étape bloquante (avant le 31/12/2026), traitée comme « pret »
  if ((etape === 'pret' || etape === 'email') && s) {
    const m = etape === 'email' && EMAIL_RE.exec(String(body));
    if (m) { await set({ Email_contact: m[0].toLowerCase(), Seance_offerte_etape: 'pret' }); return reply(await ready(s)); }
    if (n === 'pret' || n === 'prets' || n === 'nous sommes prets') {
      await set({ Seance_offerte_statut: 'En_cours', Seance_offerte_demarrage: now.toISOString(), Seance_offerte_etape: `tel:${phone}` });
      return { handled: false, seance: s.code, seance_doc: s.doc };
    }
    return mode === 'MODE_SOUTIEN' ? null : reply(await ready(s));
  }
  return null;
}

/* Appelé par Make avec la réponse du coach : retire le bloc d'état et, si la séance est terminée, ouvre le questionnaire. */
async function finish(coachReply, rec) {
  const text = String(coachReply || '');
  let reply = text.replace(/<<<ETAT_DEBUT>>>[\s\S]*?(<<<ETAT_FIN>>>|$)/g, '').trim();
  if (reply.search(GAME_MARK) !== -1) {
    const game = rec && (rec.fields || {}).Seance_offerte_choix === 'Mise_a_jour' ? gameText(await ensureCode(rec)) : '';
    reply = reply.replace(GAME_MARK, () => game).trim();
  }
  const block = /<<<ETAT_DEBUT>>>([\s\S]*?)<<<ETAT_FIN>>>/.exec(text);
  const done = !!block && /Statut\s*=\s*TERMIN[EÉ]E/i.test(block[1]);
  if (!active() || !done || !rec || (rec.fields || {}).Seance_offerte_statut !== 'En_cours') return { handled: true, reply, question: '' };
  // « fin:<date> » : le cron envoie le questionnaire par e-mail 3 jours après cette date
  await core.couples.update(rec.id, { Seance_offerte_statut: 'Terminee', Seance_offerte_etape: `fin:${new Date().toISOString()}` });
  const ask = (rec.fields || {}).Email_contact ? 'Merci pour cette séance 🌿 Dans 3 jours, je vous enverrai par e-mail un court questionnaire pour améliorer le Coach.' : T.askEmail;
  return { handled: true, reply, question: `${nextSteps()}\n\n———\n\n${ask}` };
}

module.exports = { EMAIL_WHY, BOOKING_URL, INSTA_URL, FORM_URL, SHARE_QUESTION, nextSteps, suite, finish, handle, active, SESSIONS, QUESTIONS, T, parseSession, parseOffer };
