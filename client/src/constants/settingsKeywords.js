// The words the Paramètres summary's search understands (specs/settings/settings-rationalization.md rules 27, 29). Apart
// from constants/settingsMenu.js, which the shell loads at boot: only the summary page reads them.
import { EMAIL_DISPLAY_NAMES } from './emailNames';
import { PROPERTIES_PATH } from './settingsMenu';

/**
 * Rule 27 — what the summary's search also understands, page by page: the words an owner types
 * (« wifi », « iban », « smtp », « 2fa »), written as the row then shows them (« Contient : Wi-Fi »).
 * The core's pages only: a plugin page brings its words on its `settings.menu` entry (`keywords`), and a
 * plugin adds words to a core page through `settings.keywords` — `{ key, path, keywords }`
 * (specs/platforms/platform-settings-relay-and-review.md rule 10), so the core names no plugin feature.
 */
export const SETTINGS_KEYWORDS = Object.freeze({
  '/settings/etablissement': ['IBAN', 'BIC', 'Banque', 'Titulaire du compte', 'SIRET', 'TVA intracommunautaire', 'Logo', 'Adresse', 'Téléphone', 'Raison sociale', 'Pied de devis', 'Horizon de réservation', 'Réservation en ligne', 'Acompte', 'Devis', 'Validité du devis', 'Paiement en plusieurs fois', 'Position GPS'],
  [PROPERTIES_PATH]: ['Wi-Fi', 'Adresse du logement', 'Code de la boîte à clés', 'Accès', 'Caution', 'Ménage', 'Tarifs', 'Saisons', 'Taxe de séjour', 'Acompte', 'Calendrier iCal', 'Photos', 'Lits'],
  '/settings/plateformes': ['Airbnb', 'Booking', 'Abritel', 'Gîtes de France', 'Commission', 'iCal'],
  '/parametres/conditions-generales': ['CGV', 'CGL', 'Conditions de vente', 'Annulation'],
  '/parametres/options-ressources': ['Options', 'Repas', 'Petit-déjeuner', 'Ressources', 'Traductions', 'Options proposées', 'Proposés à l’arrivée', 'Ajouter à la séance'],
  '/parametres/vacances-fermetures': ['Vacances scolaires', 'Zone A', 'Zone B', 'Zone C', 'Fermeture', 'Absence', 'Congés', 'Vacances'],
  '/settings/tva-exercice': ['TVA', 'Taux', 'Exercice comptable', 'Clôture', 'Objectif de chiffre d’affaires', 'Seuil de franchise', 'Franchise en base'],
  '/settings/emails': ['SMTP', 'Serveur d’envoi', 'Mot de passe d’application', 'Gmail', 'Expéditeur', 'Adresse d’envoi', 'Notifications', 'Push', 'E-mail de test'],
  // Rule 29 — the emails by the names every page gives them (« Accès et arrivée », « Rappel de solde »).
  '/settings/emails/textes': [...new Set([...Object.values(EMAIL_DISPLAY_NAMES), 'Message', 'Phrase', 'Traduction', 'Anglais', 'Variables', 'Modèle'])],
  '/settings/utilisateurs': ['Compte', 'Rôle', 'Comptable', 'Accueil', 'Administrateur', 'Invitation'],
  '/parametres/acces-support': ['Support', 'Assistance', 'Accès temporaire'],
  '/settings/systeme': ['Mise à jour', 'Version', 'URL publique', 'Adresse de l’application', 'Traductions', 'Sauvegarde'],
  '/parametres/plugins': ['Plugin', 'Extension', 'Module', 'Activer', 'Désactiver'],
  '/mon-compte': ['Mot de passe', 'Validation en deux étapes', 'Second code', '2FA', 'Double authentification', 'Code par e-mail', 'Appli d’authentification', 'Prénom', 'E-mail de connexion'],
});

/**
 * The words a summary row is found by: the core's (SETTINGS_KEYWORDS), its plugin entry's own, and those
 * the live plugins add to that page (`contributed` = the `settings.keywords` slot).
 */
export function settingsKeywordsOf(entry, contributed = []) {
  return [...new Set([
    ...(SETTINGS_KEYWORDS[entry.path] || []),
    ...(entry.keywords || []),
    ...contributed.filter((c) => c.path === entry.path).flatMap((c) => c.keywords || []),
  ])];
}
