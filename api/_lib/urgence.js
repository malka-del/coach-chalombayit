'use strict';
/**
 * Filtre d'urgence, appliqué AVANT l'IA (CBLL-32). Règles fixes, aucun appel à un modèle.
 * En cas de doute il déclenche : une fausse alerte vaut mieux qu'un danger manqué.
 */
const core = require('./core');

const ALERT_WHO = 'Alerte_securite'; // trace sans le texte du message, pour ne rien demander à la personne ensuite
const ALERT_EMAIL = 'malka@chalombayitlelab.com';

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim();

/* Le message entier : mot-clé volontaire. */
const KEYWORD = /^(sos|urgent|urgence|au secours|a l aide|aidez moi|aide moi)( svp| s il vous plait)?$/;

/* Expressions cherchées dans le message (texte sans accents ni ponctuation). */
const PATTERNS = [
  // suicide, envie de mourir
  /\bsuicid/, /\ben finir(?! avec (ce|cet|cette|ces|les|nos|des|la|le) )/, /\b(envie|veux|voudrais|vais) (de )?mourir\b/,
  /\b(me|m) (tuer|foutre en l air)\b/, /\bplus envie de vivre\b/, /\bmettre fin a (mes jours|ma vie)\b/,
  // violences
  /\b(il|elle|mon mari|ma femme|mon conjoint|ma conjointe) (me |m a |m |nous |les )(a |ont )?(frappe|frapper|tape(?! sur les nerfs| sur le systeme| dans l oeil)|battu|bat\b|cogne|etrangle|gifle|agresse|viole\b|violente|menace)/,
  /\b(me|m a|m) (frappe|tabasse|etrangle|gifle|viole)\b/, /\bme (tape|bat) (dessus|souvent|encore|quand)/,
  /\b(des|les|de) coups\b(?! de (fil|main|coeur|foudre|pouce|soleil))/, /\bcoups? de (poing|pied)\b/,
  /\bviolences? (conjugales?|physiques?|sexuelles?)\b/, /\b(est|devient|devenu|devenue) (tres )?violente?\b/,
  /\b(peur (de lui|d elle|de mon mari|de ma femme|pour ma vie|pour mes enfants|qu (il|elle) me (tue|frappe|fasse du mal)))\b/,
  /\bmenace (de me|de nous|de les) (tuer|frapper)\b/, /\b(va|veut) (me|nous|les) tuer\b/, /\bje vais (le|la|les) tuer\b/,
  // enfants, danger immédiat
  /\b(frappe|tape|bat|maltraite) (les|mes|nos|notre) (enfants?|fils|fille)\b/, /\bmaltraitance\b/,
  /\b(je suis|on est|nous sommes|mes enfants sont) en danger\b/,
];

function isEmergency(body) {
  const t = norm(body);
  if (!t) return false;
  return KEYWORD.test(t) || PATTERNS.some((r) => r.test(t));
}

const FR = '🇫🇷 En France\n• 17 ou 112 : danger immédiat\n• 3114 : idées suicidaires (24h/24)\n• 3919 : violences conjugales\n• 119 : enfant en danger';
const IL = '🇮🇱 En Israël\n• 100 : police\n• 101 : Magen David Adom\n• 1201 : ERAN, soutien émotionnel';

function reply(phone) {
  const p = String(phone || '');
  const numbers = p.startsWith('+33') ? FR : p.startsWith('+972') ? IL
    : `${FR}\n\n${IL}\n\nAilleurs : contactez les services d'urgence locaux.`;
  return `Ce que vous écrivez est important, et votre sécurité passe avant tout. Je suis un coach IA et je ne peux pas vous aider dans une urgence. Contactez maintenant une personne :\n\n${numbers}\n\nSi vous le pouvez, prévenez aussi un proche de confiance. Malka, votre coach, est alertée, mais elle ne répond pas en temps réel : n'attendez pas sa réponse.`;
}

/* Alerte par e-mail, sans le texte du message. Ne bloque jamais la réponse à la personne. */
async function alert(phone, send = core.sendToMake) {
  const tel = String(phone || 'inconnu').replace(/[^+0-9]/g, '');
  const html = `<p><strong>Le filtre d'urgence du Coach IA s'est déclenché.</strong></p><p>Numéro : ${tel}<br>Heure (Paris) : ${new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris' })}</p><p>La personne a reçu les numéros d'urgence. Le message n'est pas recopié ici et n'a pas été transmis à l'IA.</p>`;
  try {
    await send({ email: ALERT_EMAIL, subject: 'URGENT · Coach IA : alerte de sécurité', html });
  } catch (e) {
    console.error('[urgence] alerte non envoyée :', e.message);
  }
  try {
    await core.createRow(core.BR.HIST(), { Telephone_utilisateur: String(phone || ''), Qui_a_parle: ALERT_WHO, Message: "(numéros d'urgence envoyés)", Timestamp: new Date().toISOString() });
  } catch (e) { console.error('[urgence] trace :', e.message); }
}

module.exports = { isEmergency, reply, alert, ALERT_WHO };
