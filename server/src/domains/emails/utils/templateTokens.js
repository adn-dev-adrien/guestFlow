/**
 * The variables and conditions of the guest emails, with their French labels
 * (specs/emails/guest-email-texts-made-simple.md rules 10–11).
 *
 * One catalogue for the whole product: the chips of every editor come from here, per email, and the
 * one validator below refuses an unknown name the same way for a template, a stay text and a mention.
 * Every variable and flag `emailContextBuilder.buildContext` produces has an entry; a test pins it.
 *
 * `in` scopes a name to the emails where it means something (section ids of `SECTIONS`); `null`
 * means every email. A template still validates against the whole catalogue: a name outside its
 * scope renders, it simply gets no chip.
 */

const { unknownToken, structureError, STRUCTURE_MESSAGES } = require('../../../shared/emailTemplateRenderer');
const { OUTSIDE_STAY_TEMPLATE_KEYS } = require('./outsideMailTemplates');

/**
 * The emails of the single page, in send order (rule 9), and the stored templates of each. Each is
 * named by what it is for, with its « Quand » (rule 44, UI/UX review 2026-10-18 decision 12).
 */
const SECTIONS = Object.freeze([
  { id: 'quote', title: 'Devis', when: 'Envoyé 15 minutes après une demande faite sur le site, ou depuis la fiche d’un devis', stableKeys: ['site_quote'] },
  { id: 'confirmation', title: 'Confirmation', when: 'Envoyé à la réservation', stableKeys: ['reservation_confirmation'] },
  { id: 'payment', title: 'Demandes de paiement', when: 'Envoyées à la demande et aux échéances', stableKeys: ['deposit_request', 'deposit_reminder', 'full_request', 'complement_request', 'balance_request', 'balance_reminder', 'installment_request', 'installment_upcoming', 'installment_overdue'] },
  { id: 'dates-taken', title: 'Dates plus disponibles', when: 'Envoyé quand les dates sont prises', stableKeys: ['dates_unavailable_notice'] },
  { id: 'j7', title: 'Préparation du séjour', when: 'Envoyé 7 jours avant l’arrivée', stableKeys: ['arrival_reminder_7d'] },
  { id: 'j2', title: 'Accès et arrivée', when: 'Envoyé 2 jours avant l’arrivée', stableKeys: ['arrival_reminder_1d'] },
  { id: 'j1', title: 'Merci et avis', when: 'Envoyé le lendemain du départ', stableKeys: ['guest_thanks_j1'] },
  { id: 'season', title: 'Bons cadeaux, vœux et dates', when: 'Envoyés le 15 novembre et le 6 janvier', stableKeys: ['season_gift_vouchers', 'season_new_year'] },
  { id: 'app-link', title: 'Lien de l’application', when: 'Envoyé à la demande, depuis le QR de l’application', stableKeys: ['guest_app_link'] },
  { id: 'cancellation', title: 'Avis d’annulation', when: 'Envoyé à l’annulation', stableKeys: ['cancellation_notice'] },
]);

/** The stay-text catalogue's email names (utils/stayTextCatalogue.js MAILS) → section ids. */
const SECTION_OF_MAIL = Object.freeze({ Confirmation: 'confirmation', 'J-7': 'j7', 'J-2': 'j2', 'J+1': 'j1', Novembre: 'season' });

function sectionOfStableKey(stableKey) {
  const found = SECTIONS.find((s) => s.stableKeys.includes(stableKey));
  return found ? found.id : null;
}

/** The id of the section of an email with no fixed section: the operator's own, or a shipped one (rule 55). */
const CUSTOM_SECTION_PREFIX = 'template-';

/**
 * The section of « Textes des emails » that writes a template's sentences (rule 53): the fixed
 * section of its stable key, else `template-<id>` — every email has one, shipped or the operator's own.
 */
function sectionOf(template) {
  if (!template) return null;
  const fixed = template.stableKey ? sectionOfStableKey(template.stableKey) : null;
  if (fixed) return fixed;
  return template.id != null ? `${CUSTOM_SECTION_PREFIX}${template.id}` : null;
}

// specs/emails/outside-stay-email-log.md rules 18, 21 — the e-mails of no stay scope their chips together, under this id (their « Textes des emails »
// section is their own `template-<id>`, rule 55 of guest-email-texts-made-simple), and the page « Modèles » groups them as the moment of the same name (utils/emailTimeline.js).
const OUTSIDE_SECTION = 'outside';
const OUTSIDE_TEMPLATES = OUTSIDE_STAY_TEMPLATE_KEYS;
const chipSectionOf = (stableKey) => (OUTSIDE_TEMPLATES.includes(stableKey) ? OUTSIDE_SECTION : sectionOfStableKey(stableKey));

const STAY = ['quote', 'confirmation', 'payment', 'dates-taken', 'j7', 'j2', 'j1', 'cancellation'];

/* eslint-disable max-len */
const VARIABLES = Object.freeze([
  // Voyageur
  { name: 'clientFirstName', label: 'Prénom du voyageur', in: null },
  { name: 'clientLastName', label: 'Nom du voyageur', in: null },
  { name: 'clientFullName', label: 'Nom complet du voyageur', in: null },
  { name: 'clientEmail', label: 'Email du voyageur', in: STAY },
  { name: 'clientPhone', label: 'Téléphone du voyageur', in: STAY },
  { name: 'clientAddress', label: 'Adresse du voyageur', in: STAY },
  // Séjour
  { name: 'propertyName', label: 'Logement', in: null },
  { name: 'propertyWithArticle', label: 'Logement avec article', in: null },
  { name: 'propertyAddress', label: 'Adresse du logement', in: STAY },
  { name: 'reservationNumber', label: 'N° de réservation', in: STAY },
  { name: 'startDate', label: 'Date d’arrivée', in: STAY },
  { name: 'endDate', label: 'Date de départ', in: STAY },
  { name: 'arrivalDateLabel', label: 'Jour d’arrivée', in: STAY },
  { name: 'departureDateLabel', label: 'Jour de départ', in: STAY },
  { name: 'arrivalWeekday', label: 'Jour de la semaine d’arrivée', in: STAY },
  { name: 'checkInTime', label: 'Heure d’arrivée', in: STAY },
  { name: 'checkOutTime', label: 'Heure de départ', in: STAY },
  { name: 'checkInLabel', label: 'Heure d’arrivée (texte)', in: STAY },
  { name: 'checkOutLabel', label: 'Heure de départ (texte)', in: STAY },
  { name: 'nights', label: 'Nuits', in: STAY },
  { name: 'adultsCount', label: 'Adultes', in: STAY },
  { name: 'teensCount', label: 'Adolescents', in: STAY },
  { name: 'childrenCount', label: 'Enfants', in: STAY },
  { name: 'babiesCount', label: 'Bébés', in: STAY },
  { name: 'totalGuests', label: 'Voyageurs (nombre)', in: STAY },
  { name: 'guestCount', label: 'Voyageurs', in: STAY },
  { name: 'bedConfig', label: 'Lits', in: STAY },
  { name: 'optionsList', label: 'Options', in: STAY },
  { name: 'reservedOptionsList', label: 'Options réservées', in: STAY },
  { name: 'reservedOptionsLabel', label: 'Options réservées (texte)', in: STAY },
  { name: 'resourcesList', label: 'Ressources', in: STAY },
  { name: 'nordicBathSchedule', label: 'Créneaux réservés', in: STAY },
  { name: 'nordicBathReminder', label: 'Phrase des ressources réservées', in: STAY },
  { name: 'babyBedNotice', label: 'Phrase lit bébé', in: STAY },
  // Paiement
  { name: 'finalPrice', label: 'Montant du séjour', in: STAY },
  { name: 'stayTotalWithTax', label: 'Montant du séjour, taxe de séjour incluse', in: STAY },
  { name: 'depositAmount', label: 'Acompte', in: STAY },
  { name: 'depositDueDate', label: 'Échéance de l’acompte', in: STAY },
  { name: 'balanceAmount', label: 'Solde', in: STAY },
  { name: 'balanceReceivedAmount', label: 'Montant du solde reçu', in: STAY },
  { name: 'balanceDueDate', label: 'Échéance du solde', in: STAY },
  { name: 'validUntil', label: 'Validité du devis', in: ['payment', 'quote'] },
  { name: 'quoteNumber', label: 'Référence du devis', in: ['quote'] },
  { name: 'partyLabel', label: 'Voyageurs (détail)', in: ['quote'] },
  { name: 'cancelOnDate', label: 'Date d’annulation si impayé', in: ['payment', 'cancellation'] },
  { name: 'retainedDepositAmount', label: 'Somme conservée', in: ['payment', 'cancellation'] },
  { name: 'appUrl', label: 'Lien de l’application', in: ['app-link'], templates: ['guest_app_link'] },
  { name: 'appOccasion', label: 'Séjour ou séance concerné(e), avec ses dates', in: ['app-link'], templates: ['guest_app_link'] },
  { name: 'paymentLink', label: 'Lien de paiement', in: ['payment', 'quote', 'outside'], templates: ['voucher_payment_link', 'visit_payment_request'] },
  { name: 'linkValidity', label: 'Durée de validité du lien', in: ['outside'], templates: ['voucher_payment_link'] },
  { name: 'paymentLinkValidUntil', label: 'Fin de validité du lien', in: ['payment', 'quote', 'outside'], templates: ['visit_payment_request'] },
  { name: 'paymentLinkAmount', label: 'Montant du lien', in: ['quote'] },
  { name: 'fullPaymentLink', label: 'Lien « Payer la totalité »', in: ['quote'] },
  { name: 'depositInstallmentLink', label: 'Lien « Payer l’acompte »', in: ['quote'] },
  { name: 'bankIban', label: 'IBAN', in: ['payment', 'quote'] },
  { name: 'bankBic', label: 'BIC', in: ['payment', 'quote'] },
  { name: 'bankAccountName', label: 'Titulaire du compte', in: ['payment', 'quote'] },
  { name: 'transferReference', label: 'Libellé du virement', in: ['payment', 'quote'] },
  { name: 'quoteFullAmount', label: 'Paiement intégral : montant', in: ['quote'] },
  { name: 'quoteFullDueDate', label: 'Paiement intégral : date', in: ['quote'] },
  { name: 'quoteFullReference', label: 'Paiement intégral : libellé', in: ['quote'] },
  { name: 'quoteInstallment1Amount', label: 'Acompte (en plusieurs fois) : montant', in: ['quote'] },
  { name: 'quoteInstallment1DueDate', label: 'Acompte (en plusieurs fois) : date', in: ['quote'] },
  { name: 'quoteInstallment1Reference', label: 'Acompte (en plusieurs fois) : libellé', in: ['quote'] },
  { name: 'quoteInstallment2Amount', label: '2e échéance : montant', in: ['quote'] },
  { name: 'quoteInstallment2DueDate', label: '2e échéance : date', in: ['quote'] },
  { name: 'quoteInstallment2Reference', label: '2e échéance : libellé', in: ['quote'] },
  { name: 'quoteInstallment3Amount', label: '3e échéance (le solde en 3 fois) : montant', in: ['quote'] },
  { name: 'quoteInstallment3DueDate', label: '3e échéance (le solde en 3 fois) : date', in: ['quote'] },
  { name: 'quoteInstallment3Reference', label: '3e échéance (le solde en 3 fois) : libellé', in: ['quote'] },
  { name: 'quoteInstallmentsCount', label: 'Paiement en plusieurs fois : nombre d’échéances', in: ['quote'] },
  { name: 'quoteInstallmentsSchedule', label: 'Paiement en plusieurs fois : toutes les échéances (une ligne chacune)', in: ['quote'] },
  { name: 'datesNotHeldNotice', label: 'Phrase « dates non bloquées tant que l’acompte n’est pas réglé »', in: ['quote'] },
  { name: 'paymentAmount', label: 'Montant demandé', in: ['payment', 'outside'], templates: ['visit_payment_request'] },
  { name: 'installmentNumber', label: 'N° de l’échéance', in: ['payment'] },
  { name: 'installmentLabel', label: 'Nom de l’échéance (« échéance 1 », « solde »)', in: ['payment'] },
  { name: 'installmentCount', label: 'Nombre d’échéances', in: ['payment'] },
  { name: 'installmentAmount', label: 'Montant de l’échéance', in: ['payment'] },
  { name: 'installmentDueDate', label: 'Date de l’échéance', in: ['payment'] },
  { name: 'installmentSchedule', label: 'Échéancier complet', in: ['payment'] },
  { name: 'cautionAmount', label: 'Caution', in: STAY },
  { name: 'complementAmount', label: 'Complément', in: STAY },
  { name: 'complementNotice', label: 'Détail du complément', in: STAY },
  // Entreprise
  { name: 'companyName', label: 'Entreprise', in: null },
  { name: 'companyPhone', label: 'Téléphone de l’entreprise', in: null },
  { name: 'companyEmail', label: 'Email de l’entreprise', in: null },
  { name: 'senderName', label: 'Nom d’expéditeur', in: null },
  { name: 'cgvUrl', label: 'Lien des CGV', in: ['confirmation', 'payment', 'outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  // Paragraphes composés par le serveur
  { name: 'propertyHook', label: 'Accroche du logement', in: ['j7'] },
  { name: 'bathIncluded', label: 'Temps de ressource offert', in: ['j7', 'j2'] },
  { name: 'bedsParagraph', label: 'Paragraphe des lits', in: ['j7'] },
  { name: 'babyParagraph', label: 'Paragraphe lit bébé', in: ['j7'] },
  { name: 'bagList', label: 'Liste « À emporter »', in: ['j7'] },
  { name: 'travelLightParagraph', label: 'Paragraphe parking éloigné', in: ['j7'] },
  { name: 'localProductsParagraph', label: 'Paragraphe des propositions', in: ['j7'] },
  { name: 'kidsParagraph', label: 'Paragraphe enfants', in: ['j7'] },
  { name: 'parkingLine', label: 'Ligne parking', in: ['j2'] },
  { name: 'addressParagraph', label: 'Adresse et carte', in: ['j2'] },
  { name: 'accessParagraph', label: 'Accès au logement', in: ['j2'] },
  { name: 'arrivalTimeParagraph', label: 'Heure d’arrivée, par réponse', in: ['j2'] },
  { name: 'arrivalTimeAppParagraph', label: 'Heure d’arrivée, dans l’application', in: ['j2'] },
  { name: 'stayHoursParagraph', label: 'Horaires modifiables dans l’application', in: ['confirmation'] },
  { name: 'bedPlanParagraph', label: 'Couchages à indiquer dans l’application', in: ['confirmation'] },
  { name: 'routeAppParagraph', label: 'Itinéraire, dans l’application', in: ['j2'] },
  { name: 'complementLine', label: 'Ligne complément', in: ['j2'] },
  { name: 'bookedOptionsParagraph', label: 'Confirmations des options', in: ['j2'] },
  { name: 'coffeeParagraph', label: 'Paragraphe « Dans le logement »', in: ['j2'] },
  { name: 'cleaningParagraph', label: 'Paragraphe ménage', in: ['j2'] },
  { name: 'reviewParagraph', label: 'Paragraphe avis', in: ['j1'] },
  { name: 'instagramParagraph', label: 'Paragraphe réseaux sociaux', in: ['j1'] },
  { name: 'quietSinceDeparture', label: 'Ouverture du lendemain', in: ['j1'] },
  { name: 'giftVoucherOffer', label: 'Offre de bons cadeaux', in: ['season'] },
  { name: 'giftDeadlineLabel', label: 'Date limite de commande', in: ['season'] },
  { name: 'seasonYear', label: 'Année', in: ['season'] },
  { name: 'lastStayLabel', label: 'Dernier séjour', in: ['season'] },
  { name: 'unsubscribeUrl', label: 'Lien de désabonnement', in: ['season'] },
  // Bain et bons cadeaux (specs/emails/outside-stay-email-log.md rule 18) — computed by the plugin, ready to print; each name belongs to its own templates.
  { name: 'resourceName', label: 'Nom de l’activité', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'resourceNameLower', label: 'Nom de l’activité (en minuscules)', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation', 'session_cancellation_notice', 'session_payment_request'] },
  { name: 'sessionDayLabel', label: 'Jour de la séance', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation', 'session_cancellation_notice', 'session_payment_request'] },
  { name: 'sessionDateLong', label: 'Date complète de la séance', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'sessionStartLabel', label: 'Heure de début', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation', 'session_cancellation_notice', 'session_payment_request'] },
  { name: 'sessionEndLabel', label: 'Heure de fin', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation', 'session_cancellation_notice', 'session_payment_request'] },
  { name: 'sessionProvided', label: 'Ce qui est compris', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'sessionResourceText', label: 'Phrase de l’activité une fois réservée', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'sessionPaid', label: 'Montant réglé en ligne', in: ['outside'], templates: ['session_booking_confirmation'] },
  { name: 'sessionAppUrl', label: 'Lien de l’application de la séance', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'routeUrl', label: 'Lien d’itinéraire', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'sessionDate', label: 'Date de la séance', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'sessionWhen', label: 'Jour et heures de la séance', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'sessionPeople', label: 'Nombre de personnes', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation', 'session_payment_request'] },
  { name: 'sessionRecap', label: 'Récapitulatif payé', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'sessionIncluded', label: 'Ce que comprend la séance', in: ['outside'], templates: ['voucher_use_confirmation'] },
  { name: 'companyAddress', label: 'Adresse de l’entreprise', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'voucherTitle', label: 'Titre du bon', in: ['outside'], templates: ['voucher_use_confirmation', 'voucher_receipt'] },
  { name: 'voucherNumber', label: 'N° du bon', in: ['outside'], templates: ['voucher_use_confirmation'] },
  { name: 'voucherParties', label: 'Pour… de la part de…', in: ['outside'], templates: ['voucher_receipt'] },
  { name: 'voucherMessage', label: 'Message du bon', in: ['outside'], templates: ['voucher_receipt'] },
  { name: 'voucherCode', label: 'Code du bon', in: ['outside'], templates: ['voucher_receipt'] },
  { name: 'voucherIncluded', label: 'Ce que comprend le bon', in: ['outside'], templates: ['voucher_receipt'] },
  { name: 'voucherValidUntil', label: 'Validité du bon', in: ['outside'], templates: ['voucher_receipt'] },
  { name: 'voucherLink', label: 'Lien du bon', in: ['outside'], templates: ['voucher_receipt'] },
  { name: 'voucherRecap', label: 'Récapitulatif du paiement', in: ['outside'], templates: ['voucher_receipt'] },
  { name: 'invoiceNumber', label: 'N° de la facture', in: ['outside'], templates: ['outside_invoice', 'stay_invoice'] },
  { name: 'saleLabel', label: 'Ce qui est facturé', in: ['outside'], templates: ['outside_invoice', 'stay_invoice'] },
  { name: 'invoiceAmount', label: 'Montant réglé', in: ['outside'], templates: ['outside_invoice', 'stay_invoice'] },
  { name: 'voucherLabel', label: 'Désignation du bon', in: ['outside'], templates: ['voucher_payment_link', 'voucher_payment_request'] },
  { name: 'termsLink', label: 'Lien des conditions de vente', in: ['outside'], templates: ['voucher_payment_link'] },
]);

const FLAGS = Object.freeze([
  { name: 'hasReservationNumber', label: 'Si n° de réservation', in: STAY },
  { name: 'hasCgvUrl', label: 'Si CGV publiées', in: ['confirmation', 'payment', 'outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'hasCompanyPhone', label: 'Si téléphone de l’entreprise', in: null },
  { name: 'appHasGate', label: 'Si le portail est dans l’application', in: ['app-link'], templates: ['guest_app_link'] },
  { name: 'appHasShop', label: 'Si la boutique est dans l’application', in: ['app-link'], templates: ['guest_app_link'] },
  { name: 'hasRetainedDeposit', label: 'Si somme conservée', in: ['payment', 'cancellation'] },
  { name: 'hasPaymentLink', label: 'Si lien de paiement', in: ['payment', 'quote', 'outside'], templates: ['visit_payment_request'] },
  { name: 'hasPaymentLinkValidUntil', label: 'Si fin de validité du lien', in: ['payment', 'quote', 'outside'], templates: ['visit_payment_request'] },
  { name: 'hasDepositLink', label: 'Si le lien règle l’acompte', in: ['quote'] },
  { name: 'hasFullLink', label: 'Si le lien règle tout le séjour', in: ['quote'] },
  { name: 'asksToReply', label: 'Si le lien est à demander par retour de mail', in: ['quote'] },
  { name: 'isSinglePayment', label: 'Si paiement unique (pas d’acompte)', in: ['quote'] },
  { name: 'offersInstallments', label: 'Si paiement en plusieurs fois proposé', in: ['quote'] },
  { name: 'bankTransfer', label: 'Si coordonnées bancaires renseignées', in: ['payment', 'quote'] },
  { name: 'hasFullPaymentLink', label: 'Si le lien « Payer la totalité » est joint', in: ['quote'] },
  { name: 'hasDepositInstallmentLink', label: 'Si le lien « Payer l’acompte » est joint', in: ['quote'] },
  { name: 'isQuoteUpdate', label: 'Si devis mis à jour', in: ['quote'] },
  { name: 'hasBedLinenOption', label: 'Si linge de lit', in: STAY },
  { name: 'bedLinenProvidedByDefault', label: 'Si linge fourni par défaut', in: STAY },
  { name: 'bedLinenBringYourOwn', label: 'Si linge à apporter', in: STAY },
  { name: 'hasCleaningOption', label: 'Si ménage', in: STAY },
  { name: 'cautionNotBanked', label: 'Si caution non encaissée', in: STAY },
  { name: 'cautionNotReceived', label: 'Si caution non reçue', in: STAY },
  { name: 'complementToCollect', label: 'Si complément à percevoir', in: STAY },
  { name: 'hasOptions', label: 'Si options', in: STAY },
  { name: 'hasReservedOptions', label: 'Si options réservées', in: STAY },
  { name: 'hasReservedOptionsLabel', label: 'Si options réservées (texte)', in: STAY },
  { name: 'hasResources', label: 'Si ressources', in: STAY },
  { name: 'hasNordicBath', label: 'Si ressource avec phrase', in: STAY },
  { name: 'hasBabyBedNotice', label: 'Si bébé', in: STAY },
  { name: 'hasBedsMade', label: 'Si lits faits', in: STAY },
  { name: 'hasTowelsIncluded', label: 'Si serviettes fournies', in: STAY },
  { name: 'hasBathIncluded', label: 'Si temps de ressource offert', in: ['j7', 'j2'] },
  { name: 'stayOverlapsPool', label: 'Si saison piscine', in: ['j7', 'j2'] },
  { name: 'isLastMinute', label: 'Si dernière minute', in: STAY },
  { name: 'isDirectStay', label: 'Si vente directe', in: STAY },
  { name: 'clientHasEmail', label: 'Si email du voyageur', in: null },
  { name: 'hasPropertyHook', label: 'Si accroche', in: ['j7'] },
  { name: 'hasBedsParagraph', label: 'Si paragraphe des lits', in: ['j7'] },
  { name: 'hasBabyParagraph', label: 'Si paragraphe lit bébé', in: ['j7'] },
  { name: 'hasBagList', label: 'Si liste « À emporter »', in: ['j7'] },
  { name: 'hasTravelLight', label: 'Si parking éloigné', in: ['j7'] },
  { name: 'hasLocalProducts', label: 'Si propositions', in: ['j7'] },
  { name: 'hasKidsParagraph', label: 'Si paragraphe enfants', in: ['j7'] },
  { name: 'hasParkingLine', label: 'Si ligne parking', in: ['j2'] },
  { name: 'hasAddressParagraph', label: 'Si adresse', in: ['j2'] },
  { name: 'hasAccessParagraph', label: 'Si accès', in: ['j2'] },
  { name: 'hasArrivalTimeParagraph', label: 'Si heure d’arrivée par réponse', in: ['j2'] },
  { name: 'hasArrivalTimeAppParagraph', label: 'Si heure d’arrivée dans l’application', in: ['j2'] },
  { name: 'hasStayHoursParagraph', label: 'Si horaires modifiables dans l’application', in: ['confirmation'] },
  { name: 'hasBedPlanParagraph', label: 'Si couchages à indiquer dans l’application', in: ['confirmation'] },
  { name: 'hasRouteAppParagraph', label: 'Si itinéraire dans l’application', in: ['j2'] },
  { name: 'hasComplementLine', label: 'Si ligne complément', in: ['j2'] },
  { name: 'hasBookedOptionsParagraph', label: 'Si confirmations', in: ['j2'] },
  { name: 'hasCoffeeParagraph', label: 'Si « Dans le logement »', in: ['j2'] },
  { name: 'hasCleaningParagraph', label: 'Si paragraphe ménage', in: ['j2'] },
  { name: 'hasReviewParagraph', label: 'Si paragraphe avis', in: ['j1'] },
  { name: 'hasInstagram', label: 'Si réseaux sociaux', in: ['j1'] },
  { name: 'hasQuietSinceDeparture', label: 'Si ouverture du lendemain', in: ['j1'] },
  { name: 'hasUnsubscribeUrl', label: 'Si lien de désabonnement', in: ['season'] },
  { name: 'hasCompanyAddress', label: 'Si adresse de l’entreprise', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'hasSessionPeople', label: 'Si nombre de personnes', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation', 'session_payment_request'] },
  // specs/emails/session-confirmation-warm-and-calendar.md rule 5 — the facts of the warm confirmation, one variable each, computed by the plugin.
  { name: 'hasClientFirstName', label: 'Si prénom connu', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation', 'session_cancellation_notice'] },
  { name: 'hasSessionProvided', label: 'Si la séance comprend des articles', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'hasSessionResourceText', label: 'Si l’activité a sa phrase une fois réservée', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'bringsTowel', label: 'Si le visiteur apporte sa serviette', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'providedBoth', label: 'Si peignoirs et serviettes fournis', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'providedRobesOnly', label: 'Si peignoirs seuls fournis', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'providedNone', label: 'Si ni peignoirs ni serviettes fournis', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'providedTowelsOnly', label: 'Si serviettes seules fournies', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'hasSessionPaid', label: 'Si la séance a été réglée en ligne', in: ['outside'], templates: ['session_booking_confirmation'] },
  { name: 'hasSessionApp', label: 'Si l’application de la séance est proposée', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'hasRouteUrl', label: 'Si itinéraire connu', in: ['outside'], templates: ['session_booking_confirmation', 'voucher_use_confirmation'] },
  { name: 'hasVoucherParties', label: 'Si « Pour… de la part de… »', in: ['outside'], templates: ['voucher_receipt'] },
  { name: 'hasVoucherMessage', label: 'Si message', in: ['outside'], templates: ['voucher_receipt'] },
  { name: 'hasVoucherLink', label: 'Si lien du bon', in: ['outside'], templates: ['voucher_receipt'] },
  { name: 'hasVoucherRecap', label: 'Si bon payé (récapitulatif)', in: ['outside'], templates: ['voucher_receipt'] },
  { name: 'hasTermsLink', label: 'Si conditions de vente publiées', in: ['outside'], templates: ['voucher_payment_link'] },
]);

/** Labels of the stay-text and mention tokens (their own, narrower namespace). */
const STAY_TOKEN_LABELS = Object.freeze({
  bedConfig: 'Lits', price: 'Prix', distance: 'Distance (m)', propertyFrom: 'Depuis le logement',
  propertyName: 'Logement', PropertyWith: 'Logement avec article (majuscule)', propertyWith: 'Logement avec article',
  list: 'Liste', date: 'Date', amount: 'Montant', link: 'Lien', platform: 'Plateforme', slots: 'Créneaux',
  address: 'Adresse', mapUrl: 'Lien carte', access: 'Accès', code: 'Code',
  stayAppUrl: 'Lien Mon séjour', stayAppRouteUrl: 'Lien Mon séjour vers l’itinéraire',
});

// specs/emails/guest-email-texts-made-simple.md rule 11, reading of 2026-11-05 — own keys only: `constructor` or `__proto__`
// typed in a text is a name nobody knows, not the label of a native function.
const ownLabel = (labels, name) => (Object.hasOwn(labels, name) ? labels[name] : undefined);
const stayTokenLabel = (name) => ownLabel(STAY_TOKEN_LABELS, name);
const STAY_FLAG_LABELS = Object.freeze({
  linenOffered: 'Si linge proposé', hasPrice: 'Si prix', stayOverlapsPool: 'Si saison piscine',
  hasGoogleReview: 'Si lien d’avis Google',
});
/* eslint-enable max-len */

/**
 * The template variable through which a sentence reaches an email (specs/emails/guest-email-texts-made-simple.md
 * rule 25): a sentence whose variable no stored template of its email uses never leaves.
 */
const VARIABLE_OF_TEXT = Object.freeze([
  ['beds.planAnnounce', 'bedPlanParagraph'], ['beds.', 'bedsParagraph'], ['baby.', 'babyParagraph'], ['bag.', 'bagList'], ['travelLight', 'travelLightParagraph'],
  ['offers.', 'localProductsParagraph'], ['parkingLine', 'parkingLine'], ['house', 'coffeeParagraph'],
  ['cleaning.', 'cleaningParagraph'], ['complement.', 'complementLine'], ['booked.', 'bookedOptionsParagraph'],
  ['review.', 'reviewParagraph'], ['instagram', 'instagramParagraph'], ['quietSinceDeparture', 'quietSinceDeparture'],
  ['gift.', 'giftVoucherOffer'], ['addressParagraph', 'addressParagraph'], ['accessParagraph', 'accessParagraph'],
  ['arrivalTimeParagraph', 'arrivalTimeParagraph'], ['arrivalTimeAppParagraph', 'arrivalTimeAppParagraph'], ['stayHoursParagraph', 'stayHoursParagraph'], ['routeAppParagraph', 'routeAppParagraph'],
]);

function variableOfStayText(key) {
  const found = VARIABLE_OF_TEXT.find(([prefix]) => (prefix.endsWith('.') ? key.startsWith(prefix) : key === prefix));
  return found ? found[1] : null;
}

/** Every name the stored templates use, on both language sides. */
function namesUsedBy(templates) {
  const used = new Set();
  for (const t of templates || []) {
    for (const field of ['subject', 'body', 'subjectEn', 'bodyEn']) namesUsed(t[field]).forEach((n) => used.add(n));
  }
  return used;
}

/**
 * The names a text uses outside the blocks guarded by `flag` (one name or several) — `{{companyPhone}}` inside
 * `{{#if hasCompanyPhone}}…{{/if}}` needs no phone (rule 6, 2026-10-17).
 */
function namesUsedOutside(text, flag) {
  const unguarded = [].concat(flag).reduce((out, name) => out.replace(
    new RegExp(`\\{\\{#if\\s+${name}\\s*\\}\\}[\\s\\S]*?\\{\\{/if\\}\\}`, 'g'), '',
  ), String(text || ''));
  return namesUsed(unguarded);
}

// Rule 18 — the names an e-mail of no stay may read are those it really receives: the house names the renderer always supplies, what its sender adds, and the entries that list it.
// An entry with `in: null` (the stay's guest and property names…) renders empty there, so it is refused — chips and validator alike.
const OUTSIDE_HOUSE = Object.freeze(['companyPhone', 'senderName', 'hasCompanyPhone']);
const OUTSIDE_SUPPLIED = Object.freeze({
  session_booking_confirmation: ['companyName', 'clientFirstName'],
  voucher_use_confirmation: ['companyName', 'clientFirstName'],
  session_cancellation_notice: ['clientFirstName'],
  visit_payment_request: ['clientFirstName'],
  outside_invoice: ['clientFirstName'],
  stay_invoice: ['clientFirstName'],
});
const outsideScope = (entry, stableKey) => OUTSIDE_HOUSE.includes(entry.name)
  || (OUTSIDE_SUPPLIED[stableKey] || []).includes(entry.name)
  || (Array.isArray(entry.in) && entry.in.includes('outside') && (!entry.templates || !stableKey || entry.templates.includes(stableKey)));

// specs/guest-app/guest-app-link-email.md rule 2 — « Lien de l'application » leaves from a stay AND from a bath session, so it reads only what both sends supply: the guest's first name,
// the link, what it is for, the house's name and the house's contact (OUTSIDE_HOUSE). Chips and validator alike; every other name renders empty on one of the two sides.
const SHARED_LINK_TEMPLATES = Object.freeze({
  guest_app_link: ['clientFirstName', 'companyName', 'appUrl', 'appOccasion', 'appHasGate', 'appHasShop', ...OUTSIDE_HOUSE],
});
const inSharedLink = (entry, stableKey) => SHARED_LINK_TEMPLATES[stableKey].includes(entry.name);

const inScope = (entry, section, stableKey = null) => (section === 'outside'
  ? outsideScope(entry, stableKey)
  : (!entry.in || !section || entry.in.includes(section)));

/** The live and registered plugins' names (specs/plugins/plugins-phase-1-sdk.md rule 13). */
function pluginNames() {
  try {
    const registry = require('../../settings/ports/pluginHost').registry;
    const variables = [];
    const conditions = [];
    registry.all().forEach((record) => record.emailProviders.forEach((p) => {
      const live = registry.isLive(record.id);
      // A plugin's name may name the e-mails it belongs to (`in`, like the catalogue's), else it is offered in every one.
      p.tokens.forEach((t) => variables.push({ name: t.name, label: t.label, live, ...(t.in ? { in: t.in } : {}) }));
      (p.flags || []).forEach((f) => conditions.push({ name: f.name, label: f.label, live, ...(f.in ? { in: f.in } : {}) }));
    }));
    return { variables, conditions };
  } catch {
    return { variables: [], conditions: [] };
  }
}

/** Every name a template may use: the catalogue and every registered plugin's. */
function templateAllowed(stableKey = null) {
  const plugins = pluginNames();
  if (OUTSIDE_TEMPLATES.includes(stableKey)) {
    const own = (list) => list.filter((entry) => inScope(entry, OUTSIDE_SECTION, stableKey)).map((entry) => entry.name);
    return { tokens: [...own(VARIABLES), ...own(plugins.variables)], flags: [...own(FLAGS), ...own(plugins.conditions)] };
  }
  if (SHARED_LINK_TEMPLATES[stableKey]) {
    return {
      tokens: VARIABLES.filter((v) => inSharedLink(v, stableKey)).map((v) => v.name),
      flags: FLAGS.filter((f) => inSharedLink(f, stableKey)).map((f) => f.name),
    };
  }
  return {
    tokens: [...VARIABLES.map((v) => v.name), ...plugins.variables.map((v) => v.name)],
    flags: [...FLAGS.map((f) => f.name), ...plugins.conditions.map((f) => f.name)],
  };
}

const NAME_RE = /\{\{\s*(?:#if\s+)?([A-Za-z0-9_]+)\s*\}\}/g;
function namesUsed(text) {
  const out = new Set();
  let m;
  while ((m = NAME_RE.exec(String(text || ''))) !== null) out.add(m[1]);
  return out;
}

/**
 * The chips of one template (rule 10): the names of its email, then any other the stored template
 * already uses, then the live plugins'. `{ variables: [{ name, label }], conditions: [...] }`.
 */
function chipsForTemplate(template) {
  const section = template ? chipSectionOf(template.stableKey) : null;
  const used = new Set();
  if (template) {
    for (const field of ['subject', 'body', 'subjectEn', 'bodyEn']) namesUsed(template[field]).forEach((n) => used.add(n));
  }
  const stableKey = template && template.stableKey;
  const shared = Boolean(stableKey && SHARED_LINK_TEMPLATES[stableKey]);
  const pick = (list) => list.filter((e) => (shared ? inSharedLink(e, stableKey) : inScope(e, section, stableKey)) || used.has(e.name)).map(({ name, label }) => ({ name, label }));
  const plugins = shared ? { variables: [], conditions: [] } : pluginNames();
  return {
    variables: [...pick(VARIABLES), ...plugins.variables.filter((v) => (v.live && inScope(v, section)) || used.has(v.name)).map(({ name, label }) => ({ name, label }))],
    conditions: [...pick(FLAGS), ...plugins.conditions.filter((f) => (f.live && inScope(f, section)) || used.has(f.name)).map(({ name, label }) => ({ name, label }))],
  };
}

/**
 * Chips of a subject line: the variables of every email (guest, property, company), plus any the
 * subject already uses — never the paragraphs or the conditions, which have no place in a subject.
 */
function chipsForSubject(template) {
  const used = new Set([...namesUsed(template && template.subject), ...namesUsed(template && template.subjectEn)]);
  return {
    variables: VARIABLES.filter((v) => !v.in || used.has(v.name)).map(({ name, label }) => ({ name, label })),
    conditions: FLAGS.filter((f) => used.has(f.name)).map(({ name, label }) => ({ name, label })),
  };
}

/** Chips of a stay text or a mention: its own tokens and flags, labelled. */
function chipsForText({ tokens = [], flags = [] } = {}) {
  return {
    variables: tokens.map((name) => ({ name, label: stayTokenLabel(name) || name })),
    conditions: flags.map((name) => ({ name, label: ownLabel(STAY_FLAG_LABELS, name) || name })),
  };
}

/**
 * Rule 26 (2026-10-18) — a known variable inside one pair of braces, « {clientFirstName} »: the
 * renderer leaves it as it is, so the guest would read it. Text in single braces that names no
 * variable stays prose.
 */
function singleBraced(text, { tokens = [], flags = [] } = {}) {
  const known = new Set([...tokens, ...flags, ...VARIABLES.map((v) => v.name), ...FLAGS.map((f) => f.name), ...Object.keys(STAY_TOKEN_LABELS)]);
  const outside = String(text || '').replace(/\{\{[^{}]*\}\}/g, ' ');
  const re = /\{\s*([A-Za-z0-9_]+)\s*\}/g;
  let m;
  while ((m = re.exec(outside)) !== null) if (known.has(m[1])) return true;
  return false;
}

const TAG_CHARACTER_MESSAGE = 'Caractère invisible collé dans le texte : le retirer.';

/**
 * Rule 11 — the one validation of the three editors: a broken variable or condition (rule 26), else
 * the first unknown name of a text, as the 422 body `{ field, message }`, or null.
 */
function tokenError(field, text, allowed) {
  // Rule 26 — a broken variable or condition first: the renderer would print it as it is.
  // Rule 45 — the preview's private tag characters never enter a stored text, so none can be sent.
  if (/[\uE000-\uE002]/.test(String(text || ''))) return { field, message: TAG_CHARACTER_MESSAGE };
  const broken = structureError(text) || (singleBraced(text, allowed) ? 'brace' : null);
  if (broken) return { field, message: STRUCTURE_MESSAGES[broken] };
  const name = unknownToken(text, allowed);
  if (name == null) return null;
  // A known variable used where it means nothing is named by its label (rule 11, 2026-10-17).
  const known = VARIABLES.find((v) => v.name === name) || FLAGS.find((f) => f.name === name);
  const label = known ? known.label : stayTokenLabel(name);
  const message = label ? `Variable non disponible ici : ${label}` : `Variable inconnue : {{${name}}}`;
  // Rule 41 — the closest variable this text may use, offered as a one-tap fix under the field.
  const suggestion = closestVariable(name, allowed);
  return suggestion ? { field, message, unknown: name, suggestion } : { field, message, unknown: name };
}

/** The cap of a stored sentence (email-automation rule 20): past it a text is a paste gone wrong. */
const TEXT_MAX_LENGTH = 20000;

/** → the 422 body `{ field, message }` when `text` is longer than `max`, else null. */
function lengthError(field, text, max = TEXT_MAX_LENGTH) {
  return String(text == null ? '' : text).length > max ? { field, message: `${max} caractères au plus` } : null;
}

const normalised = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const kept = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = kept;
    }
  }
  return row[b.length];
}

const labelOfName = (name) => {
  const known = VARIABLES.find((v) => v.name === name);
  return known ? known.label : (stayTokenLabel(name) || name);
};

/**
 * The variable a mistyped name most likely meant, among those the text may use (rule 41), or null.
 * « prenon » → clientFirstName (« Prénom du voyageur »): a name or a label starting with what was
 * typed wins, else the smallest edit distance on the name or the start of the label, within a third
 * of the typed length (two edits at least).
 */
function closestVariable(typed, { tokens = [] } = {}) {
  const word = normalised(typed);
  if (!word) return null;
  let best = null;
  let score = Infinity;
  for (const name of tokens) {
    const label = labelOfName(name);
    const words = normalised(label);
    for (const candidate of [normalised(name), words, normalised(label.split(' ')[0])]) {
      if (!candidate) continue;
      const d = candidate.startsWith(word) ? 0 : distance(word, candidate.slice(0, Math.max(word.length, 3)));
      if (d < score) { score = d; best = { name, label }; }
    }
  }
  return score <= Math.max(2, Math.floor(word.length / 3)) ? best : null;
}

module.exports = {
  SECTIONS,
  SECTION_OF_MAIL,
  VARIABLES,
  FLAGS,
  STAY_TOKEN_LABELS,
  sectionOfStableKey,
  sectionOf,
  CUSTOM_SECTION_PREFIX,
  OUTSIDE_TEMPLATES,
  templateAllowed,
  chipsForTemplate,
  chipsForSubject,
  chipsForText,
  tokenError,
  lengthError,
  TEXT_MAX_LENGTH,
  closestVariable,
  namesUsed,
  namesUsedBy,
  namesUsedOutside,
  variableOfStayText,
};
