'use strict';
/**
 * Séance offerte dans WhatsApp. Inactif tant que la variable Vercel SEANCE_OFFERTE_ACTIVE n'est pas « 1 ».
 *
 * Champs Baserow (table Couples & CRM), préfixe Seance_offerte_ :
 *   consentement (date du OUI) · limite (OUI + 30 jours) · choix · statut · demarrage · etape · questionnaire · reponses
 * Étapes avant la séance : ordre -> liste -> email -> pret. Après la séance : q1 à q6.
 *
 * Retour : null (le parcours habituel continue) | { handled:true, reply } | { handled:false, seance, seance_doc }
 */
const crypto = require('crypto');
const core = require('./core');

const SITE = 'https://coach.chalombayitlelab.com';
const LAST_DAY = '2027-01-22'; // dernier jour pour dire OUI (heure de Paris)
const DAYS = 30;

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
  `Recommanderiez-vous cette séance à un couple proche, et avec quels mots ? (rien ne sera publié sans votre accord)`,
  `Combien seriez-vous prêts à payer pour une séance de coaching animée par l'IA ?\n1. Je ne paierais pas\n2. Moins de 10 €\n3. 10 à 20 €\n4. 21 à 35 €\n5. 36 à 49 €\n6. Plus de 49 €`,
  `Souhaitez-vous poursuivre le coaching ?\n1. Oui, avec le Coach IA\n2. Oui, avec un humain\n3. Oui, avec les deux\n4. Non, une séance nous a suffi\n5. Non, autre (précisez)`,
  `Avez-vous un commentaire libre à nous laisser ?`,
];

/* Fin de séance : proposer la suite. L'offre couples fondateurs n'est citée que tant que les candidatures sont ouvertes. */
const nextSteps = (now = Date.now()) => {
  const founders = core.candOpen(now)
    ? `• le programme couples fondateurs, sur candidature jusqu'au 27 décembre : 249 € au tarif de lancement, avec 5 séances complémentaires avec le Coach IA et 2 visios avec Alison Malka\n• ou à la séance`
    : `• à la séance`;
  return `Pour garder l'élan, je vous conseille une prochaine séance dans deux semaines 🌿\n\nAvec le Coach IA (payant) :\n${founders}\n\nOu en visio avec Alison Malka.\n\nPour réserver : en message privé sur Instagram (@ChalomBayit_LeLAB), par le formulaire de contact https://form.jotform.com/253446337227358 ou sur ${SITE}`;
};

const list = () => SESSIONS.map((s, i) => `${i + 1}. ${s.label}`).join('\n');
const T = {
  offer: `Bonjour 🌿 Je suis Notre coach de poche, le coach de couple de Chalom Bayit Le LAB.\n\nJe peux vous proposer :\n• un essai offert de 7 jours du mode soutien\n• une séance de couple offerte, que j'anime, à faire à deux dans les 30 jours\n\nRépondez OUI ESSAI, OUI SÉANCE ou OUI LES DEUX.\n\nVotre réponse vaut accord pour le traitement de vos données (échanges, e-mail pour les rappels) selon notre politique de confidentialité : ${SITE}/politique-confidentialite. Une coach humaine supervise. Ceci est un message automatique.`,
  order: `Avec plaisir ✨ Par quoi voulez-vous commencer ? Répondez ESSAI ou SÉANCE.`,
  choose: `Voici les séances. Répondez avec le numéro de votre choix (une seule séance, choisie une fois pour toutes) :\n\n${list()}`,
  email: `C'est noté ✨ Pour vous envoyer les rappels, j'ai besoin de votre adresse e-mail.`,
  badEmail: `Je n'ai pas reconnu une adresse e-mail. Pouvez-vous me l'écrire, par exemple prenom@exemple.com ?`,
  ready: (s) => `Votre séance offerte : ${s.label}.\n\nElle se fait à deux, en une ou plusieurs fois. Installez-vous ensemble autour d'un même téléphone : toute la séance se fera sur celui-ci. Quand vous y êtes, écrivez PRÊT.\n\nPour faire une pause et revenir au mode Soutien, écrivez SOUTIEN. Pour reprendre, écrivez SÉANCE.`,
  paused: `Votre séance est en pause 🌿 Je repasse en mode Soutien. Quand vous serez de nouveau ensemble, écrivez SÉANCE pour la reprendre.`,
  noSupport: `Votre séance est en pause 🌿 Le mode Soutien se fait avec l'essai offert de 7 jours : répondez OUI ESSAI pour l'activer. Écrivez SÉANCE pour reprendre votre séance.`,
  elsewhere: `Votre séance offerte se déroule sur l'autre téléphone du couple 🌿 Retrouvez-vous ensemble autour de celui-ci pour la continuer.`,
  closed: `L'offre de séance offerte est terminée. Vous pouvez écrire à Malka sur Instagram : @ChalomBayit_LeLAB 🌿`,
  used: `Votre séance offerte a déjà été utilisée. Pour la suite, vous pouvez écrire à Malka sur Instagram : @ChalomBayit_LeLAB 🌿`,
  expired: `Le délai de 30 jours pour votre séance offerte est passé. Vous pouvez écrire à Malka sur Instagram : @ChalomBayit_LeLAB 🌿`,
  thanks: `Merci beaucoup à vous deux pour ce retour 🌿 Il m'aide à améliorer le Coach.`,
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

  // questionnaire après la séance
  if (statut === 'Terminee') {
    // « q2@+336… » : le questionnaire reste sur le téléphone de la séance
    const q = /^q([1-6])(?:@(.+))?$/.exec(etape);
    if (q && (!q[2] || q[2] === phone) && !f.Seance_offerte_questionnaire) {
      const at = q[2] ? `@${q[2]}` : '';
      const i = Number(q[1]);
      const answers = [String(f.Seance_offerte_reponses || ''), `Q${i}. ${String(body).trim().slice(0, 800)}`].filter(Boolean).join('\n');
      if (i < QUESTIONS.length) { await set({ Seance_offerte_reponses: answers, Seance_offerte_etape: `q${i + 1}${at}` }); return reply(QUESTIONS[i]); }
      await set({ Seance_offerte_reponses: answers, Seance_offerte_etape: '', Seance_offerte_questionnaire: true });
      return reply(T.thanks);
    }
    return isTrigger(n) || parseOffer(n) === 'seance' ? reply(T.used) : null;
  }
  if (statut === 'Expiree') return isTrigger(n) || parseOffer(n) === 'seance' ? reply(T.expired) : null;
  if (consent && late) {
    await set({ Seance_offerte_statut: 'Expiree', Seance_offerte_etape: '' });
    return reply(T.expired);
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
    if (isTrigger(n)) return reply(open ? T.offer : T.closed);
    if (!offer) return null;
    if (offer === 'trial') return reply(await startTrial());
    if (!open) return reply(T.closed);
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
  if (etape === 'ordre') {
    if (n === 'seance' || n === 'la seance') { await set({ Seance_offerte_etape: 'liste' }); return reply(T.choose); }
    if (n === 'essai' || n === 'l essai') { await set({ Seance_offerte_etape: 'liste_plus_tard' }); return reply(await startTrial()); }
    return reply(T.order);
  }
  if (isTrigger(n) || offer === 'seance') {
    if (!statut) { await set({ Seance_offerte_etape: 'liste' }); return reply(T.choose); }
    const s = SESSIONS.find((x) => x.code === f.Seance_offerte_choix);
    if (!f.Email_contact) { await set({ Seance_offerte_etape: 'email' }); return reply(T.email); }
    await set({ Seance_offerte_etape: 'pret' }); return reply(await ready(s));
  }
  if (etape === 'liste') {
    const s = parseSession(body);
    if (!s) return mode === 'MODE_SOUTIEN' ? null : reply(T.choose);
    await set({ Seance_offerte_choix: s.code, Seance_offerte_statut: 'Choisie', Seance_offerte_etape: f.Email_contact ? 'pret' : 'email' });
    return reply(f.Email_contact ? await ready(s) : T.email);
  }
  const s = SESSIONS.find((x) => x.code === f.Seance_offerte_choix);
  if (etape === 'email' && s) {
    const m = EMAIL_RE.exec(String(body));
    if (!m) return mode === 'MODE_SOUTIEN' ? null : reply(T.badEmail);
    const email = m[0].toLowerCase();
    const other = await core.findByEmail(email).catch(() => null);
    if (other && other.id !== rec.id && ['Terminee', 'Expiree', 'En_cours'].includes((other.fields || {}).Seance_offerte_statut)) return reply(T.used);
    await set({ Email_contact: email, Seance_offerte_etape: 'pret' });
    return reply(await ready(s));
  }
  if (etape === 'pret' && s) {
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
  const step = String(rec.fields.Seance_offerte_etape || '');
  await core.couples.update(rec.id, { Seance_offerte_statut: 'Terminee', Seance_offerte_etape: step.startsWith('tel:') ? `q1@${step.slice(4)}` : 'q1' });
  return { handled: true, reply, question: `${nextSteps()}\n\n———\n\nMerci pour cette séance 🌿 J'ai quelques questions rapides pour améliorer le Coach.\n\n${QUESTIONS[0]}` };
}

module.exports = { nextSteps, finish, handle, active, SESSIONS, QUESTIONS, T, parseSession, parseOffer };
