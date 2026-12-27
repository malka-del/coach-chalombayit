'use strict';
/**
 * POST /api/twilio-webhook   (adresse à déclarer dans Twilio pour les messages WhatsApp entrants)
 *
 * Twilio -> ici -> webhook Make « Notre coach de poche » (mêmes champs qu'avant).
 *   1. Signature X-Twilio-Signature vérifiée, sinon 403 : rien n'atteint Make.
 *   2. Filtre d'urgence : numéros d'aide et alerte, rien n'est transmis à l'IA.
 *   3. Limite de messages par numéro (minute et 24 h).
 *   4. Transmission à Make avec la clé API.
 *
 * Variables Vercel :
 *   TWILIO_AUTH_TOKEN          « Auth Token » du compte Twilio
 *   MAKE_WHATSAPP_WEBHOOK_URL  adresse du webhook Make du Coach IA
 *   MAKE_WHATSAPP_API_KEY      clé exigée par ce webhook
 *   TWILIO_WEBHOOK_URL         optionnel : adresse EXACTE saisie dans Twilio
 *   WA_LIMIT_MINUTE / WA_LIMIT_DAY   optionnels (défauts : 10 et 100)
 */
const crypto = require('crypto');
const core = require('./_lib/core');
const urgence = require('./_lib/urgence');

const DEFAULT_URL = 'https://coach-chalombayit.vercel.app/api/twilio-webhook';
const EMPTY = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';
const NOTICE = '<?xml version="1.0" encoding="UTF-8"?><Response><Message>Vous m’avez envoyé beaucoup de messages d’un coup 🌿 Je reprends un peu plus tard.</Message></Response>';
const memory = new Map(); // secours par instance, pour les numéros sans historique

function readRaw(req) {
  if (req.body !== undefined) return Promise.resolve(req.body);
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 100000) reject(new Error('trop gros')); });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function toParams(body) {
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') return Object.fromEntries(new URLSearchParams(body));
  return body && typeof body === 'object' ? body : {};
}

/* Algorithme Twilio : URL + (nom + valeur) des paramètres triés, HMAC-SHA1, base64. */
function signature(token, url, params) {
  const data = Object.keys(params).sort().reduce((s, k) => s + k + params[k], url);
  return crypto.createHmac('sha1', token).update(Buffer.from(data, 'utf8')).digest('base64');
}

function same(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/* Renvoie le nombre de messages de ce numéro (celui-ci compris) sur la dernière minute et les dernières 24 h. */
async function countMessages(phone, now) {
  const recent = (memory.get(phone) || []).filter((t) => now - t < 86400000);
  recent.push(now);
  if (memory.size > 5000) memory.clear();
  memory.set(phone, recent.slice(-200));
  let times = [];
  try {
    const { rows } = await core.listRows(core.BR.HIST(), {
      size: 200,
      orderBy: '-Timestamp',
      filters: { filter_type: 'AND', filters: [{ field: 'Telephone_utilisateur', type: 'equal', value: phone }], groups: [] },
    });
    times = rows.filter((r) => String(r.fields.Qui_a_parle || '') !== 'Coach_IA').map((r) => Date.parse(r.fields.Timestamp)).filter(Boolean);
  } catch (e) {
    console.error('[twilio-webhook] limite, lecture historique :', e.message); // le coach reste disponible
  }
  const count = (ms) => Math.max(recent.filter((t) => now - t < ms).length, times.filter((t) => now - t < ms).length + 1);
  return { minute: count(60000), day: count(86400000) };
}

function xml(res, status, body) {
  res.setHeader('Content-Type', 'text/xml; charset=utf-8');
  return res.status(status).send(body);
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('POST uniquement');
  const { TWILIO_AUTH_TOKEN: token, MAKE_WHATSAPP_WEBHOOK_URL: makeUrl, MAKE_WHATSAPP_API_KEY: makeKey } = process.env;
  if (!token || !makeUrl || !makeKey) {
    console.error('[twilio-webhook] variables manquantes');
    return res.status(503).send('Configuration incomplète');
  }

  let params;
  try { params = toParams(await readRaw(req)); } catch (e) { return res.status(400).send('Requête illisible'); }
  const url = process.env.TWILIO_WEBHOOK_URL || DEFAULT_URL;
  if (!same(req.headers['x-twilio-signature'] || '', signature(token, url, params))) {
    return res.status(403).send('Signature invalide');
  }

  const phone = String(params.From || '').replace(/^whatsapp:/, '').trim();
  if (phone && urgence.isEmergency(params.Body)) {
    await urgence.alert(phone);
    const text = urgence.reply(phone).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return xml(res, 200, `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${text}</Message></Response>`);
  }

  const perMinute = Number(process.env.WA_LIMIT_MINUTE) || 10;
  const perDay = Number(process.env.WA_LIMIT_DAY) || 100;
  if (phone) {
    const n = await countMessages(phone, Date.now());
    if (n.minute > perMinute || n.day > perDay) {
      console.warn('[twilio-webhook] limite atteinte'); // jamais le numéro dans les journaux
      // un seul avertissement au premier dépassement, ensuite silence
      const first = n.minute === perMinute + 1 || n.day === perDay + 1;
      return xml(res, 200, first ? NOTICE : EMPTY);
    }
  }

  try {
    const r = await core.fetchT(makeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'x-make-apikey': makeKey },
      body: new URLSearchParams(params).toString(),
    }, 10000);
    if (!r.ok) throw new Error(`Make ${r.status}`);
  } catch (e) {
    console.error('[twilio-webhook] transmission à Make :', e.message);
    return xml(res, 502, EMPTY);
  }
  return xml(res, 200, EMPTY);
};
module.exports._test = { signature, toParams, memory };
