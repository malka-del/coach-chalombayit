# Candidatures « couples fondateurs » (branche `candidatures-fondateurs`)

## Parcours
1. **Pendant la période (28 nov. → 27 déc. 22h00, heure de Paris)** : après la 15e question, un écran explique en quelques lignes la candidature (couples fondateurs : 2 coachings offerts, nombre limité au tarif préférentiel de lancement, sans prix).
   - **Je candidate** → 4 questions (conjoint d'accord / pas encore / non ; durée du couple ; dispo 3 à 6 mois ; attentes) + 2 cases (engagement en couple, consentement) → formulaire e-mail habituel → résultat du quiz + **« Votre candidature a bien été prise en compte »** + détail du programme et prix (294 + 100 + 300 + 54 = 748 € ; tarif fondateur 249 €) + lien de réservation de l'appel. Même contenu par e-mail (dans le mail de résultat).
   - **Non merci** → résultat habituel + bloc **« Candidater pour le programme de coaching hybride IA et supervision humaine »** (détail du programme, sans prix) → bouton « Je candidate » → mêmes questions → envoi direct (`/api/submit-candidature`) → bloc de confirmation + e-mail de confirmation.
   - « Conjoint : non » → pas de candidature (le programme se vit en couple), résultat du quiz normal.
   - « Conjoint : pas encore » → statut `A_confirmer` : e-mail avec lien signé « Nous confirmons notre candidature » (`/api/confirm-candidature`), relance à J+3 puis rappel le 23 décembre.
2. **Hors période** : aucun écran de candidature, aucun bloc (le quiz redevient identique à avant). Le serveur refuse aussi les candidatures hors fenêtre.
3. Chaque candidature envoie **une alerte à Alison** (`CANDIDATURE_NOTIF_EMAIL`) avec toutes les réponses.

## Inscription au webinaire du 1er décembre (disponible dès maintenant)
- Sur la carte « Programme complet hybride » du site : bouton **« Je m’inscris au webinaire »** (prénom, e-mail, principal défi et attentes facultatifs, case de consentement). Lien direct : `https://coach.chalombayitlelab.com/webinaire` → `/api/preinscription-webinaire`.
- Jusqu'au **1er décembre 21h30** : webinaire et candidature sont proposés ensemble (accroche du quiz, case facultative dans le formulaire du quiz, page de résultat, carte de l'accueil). Ensuite, le webinaire disparaît tout seul et la candidature reste jusqu'au 27 décembre. Variables : `CANDIDATURE_START` / `CANDIDATURE_END` (serveur) et constantes `CAND_START`, `CAND_END`, `WEB_END` (`index.html`).
- Chaque inscription : fiche Baserow créée ou mise à jour (`Webinaire_1dec` = coché, `Webinaire_date`), **mail de confirmation** à la personne (modèle `WEB_OK`, avec le lien Meet lu dans la variable Vercel `WEBINAIRE_MEET_URL` ; sans elle, le mail annonce que le lien suivra) et **alerte** à Alison. Filtre Airtable des inscrits : `Webinaire_1dec` coché. Source = `Webinaire` pour les nouvelles fiches.
- Dans Baserow : `Webinaire_1dec` (case à cocher) et `Webinaire_date` (date). Le défi est rangé dans `Defi_principal` et les attentes dans `Questions et commentaires` (elles figurent aussi dans le mail d'alerte). Sans eux, l’inscription n'est pas perdue : l'alerte mail part quand même, avec la mention « non enregistré ».
- Variable facultative `WEBINAIRE_END` : fin des inscriptions (défaut 2026-12-01T21:30+01:00).
- Les inscrits n'entrent pas dans la séquence J+3 / J+10 du quiz (elle exige une date et un profil de quiz).

## Champs Baserow (table « Couples & CRM », noms exacts)
`Candidature_fondateur` (case à cocher) · `Candidature_date` (date) · `Candidature_statut` (**liste déroulante** : `A_appeler`, `A_confirmer`, puis à la main `Appel_fait`, `Retenu`, `Offert`, `Refuse`) · `Candidature_conjoint`, `Candidature_duree`, `Candidature_dispo` (texte sur une ligne) · `Candidature_attentes` (texte long) · `Relance_cand_1`, `Relance_cand_2` (cases à cocher).
Si un champ manque, la candidature est quand même conservée dans `Reponses_quiz` (JSON, clé `candidature`) et l'alerte part.

## Présélection (manuelle)
Les candidats ne reçoivent **pas** le lien de réservation à la candidature : le mail et la page disent que tu étudies les candidatures et que, si la leur est présélectionnée, tu leur envoies ton agenda. Le mail de présélection est **envoyé à la main** depuis Gmail (modèle fourni par Claude). Dans Airtable, passe simplement `Candidature_statut` à `Preselectionne` pour garder la trace.

## Variables Vercel
- `CANDIDATURE_RDV_URL` : lien de la page de réservation Google Agenda (créneaux de 30 min, 2 déc. → 10 janv.). Sans lui, les e-mails disent « je vous écris pour fixer l'appel ».
- `CANDIDATURE_NOTIF_EMAIL` (facultatif, défaut malka@chalombayitlelab.com).
- `MAKE_CANDIDATURE_WEBHOOK_URL` (facultatif) : webhook d'un scénario Make dédié (même modèle Webhook → Gmail que le quiz). Sans lui, on utilise `MAKE_QUIZ_WEBHOOK_URL`.
- `CANDIDATURE_FORCE_OPEN=1` : **uniquement sur l'environnement Preview**, pour tester avant le 1er décembre. Aperçu côté navigateur : ajouter `?cand=1` à l'adresse.
- `CANDIDATURE_START` / `CANDIDATURE_END` (facultatif) : changer la fenêtre sans toucher au code (penser aussi aux constantes `CAND_START` / `CAND_END` dans `index.html`).

## Tests sur la préversion
1. `?cand=1` : faire le quiz, candidater (conjoint « oui », puis « pas encore »), vérifier : écran résultat, ligne Baserow, e-mail de résultat avec bloc candidature, alerte reçue.
2. Refaire le quiz sans candidater, puis cliquer « Je candidate » sur la page de résultat.
3. Lien de confirmation d'un e-mail « à confirmer » → statut `A_appeler` + e-mail avec le lien de réservation.
4. `/api/cron-sequence?dry=1` (en-tête `Authorization: Bearer <CRON_SECRET>`) liste les relances (`CAND_R1`, `CAND_R2`).

## Fermeture (après le 27 décembre)
Rien à faire : la fenêtre se referme seule (front et serveur). Les relances s'arrêtent aussi.
