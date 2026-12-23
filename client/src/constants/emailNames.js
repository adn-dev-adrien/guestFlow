/**
 * The name of every shipped guest email — client mirror of NAMES in server/src/domains/emails/utils/emailTimeline.js
 * (specs/emails/guest-email-texts-made-simple.md rule 44). The server stays the authority on what each page
 * shows; this copy only lets the settings search understand the names an owner types
 * (specs/settings/settings-rationalization.md rule 29). server/src/tests/email-names-mirror.unit.test.js
 * keeps the two lists identical.
 */
export const EMAIL_DISPLAY_NAMES = Object.freeze({
  reservation_confirmation: 'Confirmation',
  deposit_request: 'Demande d’acompte',
  deposit_reminder: 'Rappel d’acompte',
  full_request: 'Demande de paiement',
  complement_request: 'Demande de complément',
  balance_request: 'Demande de solde',
  balance_reminder: 'Rappel de solde',
  installment_request: 'Demande d’échéance',
  arrival_reminder_7d: 'Préparation du séjour',
  arrival_reminder_1d: 'Accès et arrivée',
  guest_thanks_j1: 'Merci et avis',
  season_gift_vouchers: 'Bons cadeaux',
  season_new_year: 'Vœux et dates',
  cancellation_notice: 'Avis d’annulation',
  dates_unavailable_notice: 'Dates plus disponibles',
  balance_received: 'Solde reçu',
  site_quote: 'Devis',
  session_booking_confirmation: 'Confirmation de séance',
  voucher_use_confirmation: 'Confirmation Mon bain',
  voucher_receipt: 'Bon cadeau',
  voucher_payment_link: 'Lien de paiement du bon',
  voucher_payment_request: 'Demande de règlement du bon',
  session_payment_request: 'Demande de séance',
  visit_payment_request: 'Lien de paiement d’un passage',
  guest_app_link: 'Lien de l’application',
  outside_invoice: 'Facture',
  stay_invoice: 'Facture du séjour',
});
