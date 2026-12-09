/**
 * The refusals of the guest API, in the guest's language (specs/guest-app/guest-app.md rules 19 and 56, audit R36-PUB-L1): the
 * `code` never moves — the app branches on it — and the `message` follows the request's language, as the public API's
 * own envelope does (`publicHttp`, specs/site/site-english-version.md rule 8). A refusal is `{ status, code, key, params }`;
 * its words are looked up here when it is answered.
 */

const sdk = require('../sdk');
const { languageOf } = require('./language');

const publicHttp = sdk.coreModule('publicHttp');

const TEXTS = Object.freeze({
  fr: Object.freeze({
    unknownCode: 'Ce code n’est pas reconnu.',
    stayNotFound: 'Nous n’avons pas trouvé ce séjour. Vérifiez le nom et le numéro.',
    sessionExpired: 'Votre session a expiré.',
    stayRequired: 'Cette action demande un séjour en cours.',
    moduleOff: 'Ce service n’est pas proposé dans ce logement.',
    pageNotFound: 'Cette page n’existe pas dans ce livret.',
    searchRequired: 'Saisissez une recherche.',
    searchLength: ({ min, max }) => `La recherche fait de ${min} à ${max} caractères.`,
    invalidId: 'Identifiant invalide.',
    invalidDate: 'Date invalide.',
    itemNotFound: 'Cet article n’est pas proposé.',
    invalidRequest: 'Requête invalide.',
    invalidCart: 'Le panier est invalide.',
    emptyCart: 'Le panier est vide.',
    invalidLine: 'Un article du panier est invalide.',
    invalidMornings: 'Les matins choisis sont invalides.',
    invalidTime: 'L’heure choisie est invalide.',
    invalidPersons: 'Le nombre de personnes est invalide.',
    invalidSlot: 'Un créneau est invalide.',
    invalidEquipment: 'Le nombre demandé est invalide.',
    slotNoQuantity: 'Un créneau ne prend pas de quantité.',
    invalidQuantity: 'Une quantité est invalide.',
    duplicateLine: 'Un article apparaît deux fois dans le panier.',
    invalidDeliverAt: 'L’heure de livraison est invalide.',
    invalidPayment: 'Le mode de paiement est invalide.',
    maxSessions: ({ max }) => `${max} créneaux au plus par article.`,
    maxLines: ({ max }) => `${max} articles au plus par commande.`,
    maxQuantity: ({ max, title }) => `${max} au plus pour « ${title} ».`,
    maxTotal: ({ amount }) => `Une commande ne dépasse pas ${amount}.`,
    personsOverParty: 'Le nombre de personnes dépasse celui du séjour.',
    personsLeft: ({ left, title }) => `${left} personne${left > 1 ? 's' : ''} au plus pour « ${title} ».`,
    personsNone: ({ title }) => `« ${title} » sert déjà toutes les personnes du séjour.`,
    breakfastComposition: 'La composition du petit déjeuner est invalide : au plus une par personne.',
    breakfastPersons: ({ left }) => `Le petit-déjeuner du séjour est prévu pour ${left} personne${left > 1 ? 's' : ''}.`,
    chooseSlot: 'Choisissez un créneau.',
    notOnSlot: 'Cet article ne se réserve pas sur un créneau.',
    shopClosed: 'La boutique est fermée pour ce séjour.',
    slotJustTaken: 'Ce créneau vient d’être pris.',
    slotUnavailable: 'Ce créneau n’est pas proposé.',
    stayNotWritable: 'Commande impossible pour ce séjour : contactez l’équipe.',
    priceChanged: 'Le prix a changé : vérifiez votre panier.',
    orderInProgress: 'Cette commande est en cours d’enregistrement.',
    orderKeySpent: 'Cette commande n’est plus en attente de paiement : recommencez la commande.',
    cardUnavailable: 'Le paiement par carte est indisponible.',
    nothingDue: 'Il n’y a rien à régler pour le moment.',
    slotGone: 'Un créneau n’est plus disponible.',
    arrivalDone: 'Votre arrivée est déjà enregistrée.',
    arrivalClosed: 'L’heure d’arrivée ne peut plus être changée dans l’application.',
    arrivalCurrentChanged: 'L’heure d’arrivée a été modifiée entre-temps : vérifiez-la.',
    arrivalTimeGone: 'Cette heure n’est plus disponible.',
    arrivalPaymentRequired: 'Cette heure demande un paiement : choisissez comment le régler.',
    arrivalOverridden: 'Ce supplément ne peut pas être ajouté depuis l’application : contactez-nous.',
    arrivalPriceRose: 'Le prix a augmenté : vérifiez le montant.',
    arrivalSessionLocked: 'Le bain est déjà en chauffe : l’heure ne peut plus être changée.',
    arrivalSessionGone: 'Cette séance n’est plus sur votre séjour.',
    arrivalNoShift: 'Cette séance ne peut pas être décalée à cette heure.',
    arrivalNotChanged: 'Rien à changer.',
    tooManyArrival: 'Trop de demandes pour cette heure d’arrivée, réessayez plus tard.',
    itemGone: 'Un article n’est plus disponible.',
    itemNotBillable: ({ title }) => `« ${title} » ne se commande pas dans l’application pour ce séjour : contactez l’équipe.`,
    sessionItemNotBillable: ({ title }) => `« ${title} » ne se commande pas dans l’application pour cette séance : contactez l’équipe.`,
    deliveryGone: 'Cette heure de livraison n’est plus possible.',
    sessionOutside: ({ range }) => `Hors de votre séance (${range}).`,
    nextHourTaken: 'L’heure suivante est déjà réservée.',
    closedHour: 'Il n’est pas possible de prolonger : le bain ferme à la fin de votre séance.',
    tooLate: 'Il est trop tard pour prolonger.',
    sessionEnded: 'Votre séance est terminée.',
    extendFailed: 'La séance ne peut pas être prolongée.',
    extensionStale: 'La séance a changé : voici la nouvelle proposition.',
    sessionOrdersClosed: 'Les commandes sont closes pour cette séance.',
    cardToOnSite: 'Le paiement par carte est indisponible : choisissez « Régler sur place ».',
    chooseDelivery: 'Choisissez une heure de livraison.',
    choosePayment: 'Choisissez un mode de paiement.',
    cardToNote: 'Le paiement par carte est indisponible : ajoutez la commande à votre note.',
    orderNotFound: 'Commande introuvable.',
    orderNotPending: 'Cette commande n’attend plus de paiement.',
    tooManyRequests: 'Trop de requêtes, réessayez plus tard.',
    tooManyAttempts: 'Trop de tentatives, réessayez plus tard.',
    tooManyOrders: 'Trop de commandes en une heure, réessayez plus tard.',
    tooManyCardOrders: 'Trop de paiements par carte pour ce séjour en une heure : ajoutez la commande à votre note.',
    // specs/guest-app/guest-app-home-automation.md rules 7, 10, 22.
    lightNotPilotable: 'Cette lumière ne se commande pas depuis l’application.',
    commandNotFound: 'Demande introuvable.',
    tooManyLightCommands: 'Trop de demandes. Réessayer dans quelques minutes.',
    // specs/guest-app/guest-app-heating-control.md rules 1, 8.
    roomNotPilotable: 'Ce chauffage ne se commande pas pour le moment.',
    roomNotEditable: 'Le chauffage de cette pièce est verrouillé pour le moment.',
    setpointNumber: 'Saisir un nombre',
    setpointRange: 'Entre 17 et 22 °C',
    setpointStep: 'Par pas de 0,5 °C',
    // specs/gift-vouchers/gift-voucher-campaigns.md rules 37-38 — the terms of an activity the cart holds.
    termsNotAccepted: 'Acceptez les conditions générales pour commander.',
    termsOutdated: 'Les conditions générales ont changé : relisez-les et acceptez-les pour commander.',
    termsNotFound: 'Ces conditions n’existent pas.',
    // specs/guest-app/guest-app-demo-mode.md rules 4, 7, 14.
    noLodging: 'Aucun logement n’est ouvert dans l’application.',
    notADemo: 'Cette session n’est pas une démonstration.',
    invalidDemoChoice: 'Choisissez un logement et un moment du séjour.',
  }),
  en: Object.freeze({
    unknownCode: 'This code is not recognised.',
    stayNotFound: 'We could not find this stay. Check the name and the number.',
    sessionExpired: 'Your session has expired.',
    stayRequired: 'This needs a stay in progress.',
    moduleOff: 'This service is not offered in this lodging.',
    pageNotFound: 'This page is not in this booklet.',
    searchRequired: 'Type something to search.',
    searchLength: ({ min, max }) => `A search is ${min} to ${max} characters long.`,
    invalidId: 'Invalid id.',
    invalidDate: 'Invalid date.',
    itemNotFound: 'This item is not offered.',
    invalidRequest: 'Invalid request.',
    invalidCart: 'The basket is invalid.',
    emptyCart: 'The basket is empty.',
    invalidLine: 'An item of the basket is invalid.',
    invalidMornings: 'The mornings chosen are invalid.',
    invalidTime: 'The time chosen is invalid.',
    invalidPersons: 'The number of people is invalid.',
    invalidSlot: 'A slot is invalid.',
    invalidEquipment: 'The number asked is invalid.',
    slotNoQuantity: 'A slot takes no quantity.',
    invalidQuantity: 'A quantity is invalid.',
    duplicateLine: 'An item appears twice in the basket.',
    invalidDeliverAt: 'The delivery time is invalid.',
    invalidPayment: 'The payment method is invalid.',
    maxSessions: ({ max }) => `At most ${max} slots per item.`,
    maxLines: ({ max }) => `At most ${max} items per order.`,
    maxQuantity: ({ max, title }) => `At most ${max} for “${title}”.`,
    maxTotal: ({ amount }) => `An order is at most ${amount}.`,
    personsOverParty: 'The number of people is above the stay’s.',
    personsLeft: ({ left, title }) => `At most ${left} ${left > 1 ? 'people' : 'person'} for “${title}”.`,
    personsNone: ({ title }) => `“${title}” already serves everyone in the stay.`,
    breakfastComposition: 'The breakfast composition is invalid: one of each per person at most.',
    breakfastPersons: ({ left }) => `The stay’s breakfast is planned for ${left} ${left > 1 ? 'people' : 'person'}.`,
    chooseSlot: 'Choose a slot.',
    notOnSlot: 'This item is not booked on a slot.',
    shopClosed: 'The shop is closed for this stay.',
    slotJustTaken: 'This slot was just taken.',
    slotUnavailable: 'This slot is not offered.',
    stayNotWritable: 'This stay cannot take an order: contact the team.',
    priceChanged: 'The price has changed: check your cart.',
    orderInProgress: 'This order is being recorded.',
    orderKeySpent: 'This order no longer awaits its payment: start the order again.',
    cardUnavailable: 'Card payment is unavailable.',
    nothingDue: 'There is nothing to pay right now.',
    slotGone: 'A slot is no longer available.',
    arrivalDone: 'Your arrival is already recorded.',
    arrivalClosed: 'The arrival time can no longer be changed in the app.',
    arrivalCurrentChanged: 'The arrival time was changed meanwhile: please check it.',
    arrivalTimeGone: 'This time is no longer available.',
    arrivalPaymentRequired: 'This time needs a payment: choose how to pay it.',
    arrivalOverridden: 'This surcharge cannot be added from the app: contact us.',
    arrivalPriceRose: 'The price has gone up: check the amount.',
    arrivalSessionLocked: 'The bath is already heating: the time can no longer be changed.',
    arrivalSessionGone: 'This session is no longer on your stay.',
    arrivalNoShift: 'This session cannot be moved to that time.',
    arrivalNotChanged: 'Nothing to change.',
    tooManyArrival: 'Too many requests for this arrival time, try again later.',
    itemGone: 'An item is no longer available.',
    itemNotBillable: ({ title }) => `“${title}” cannot be ordered in the app for this stay: contact the team.`,
    sessionItemNotBillable: ({ title }) => `“${title}” cannot be ordered in the app for this session: contact the team.`,
    deliveryGone: 'This delivery time is no longer possible.',
    sessionOutside: ({ range }) => `Outside your session (${range}).`,
    nextHourTaken: 'The next hour is already booked.',
    closedHour: 'It cannot be extended: the bath closes when your session ends.',
    tooLate: 'It is too late to extend.',
    sessionEnded: 'Your session is over.',
    extendFailed: 'The session cannot be extended.',
    extensionStale: 'The session has changed: here is the new offer.',
    sessionOrdersClosed: 'Orders are closed for this session.',
    cardToOnSite: 'Card payment is unavailable: choose « Pay on site ».',
    chooseDelivery: 'Choose a delivery time.',
    choosePayment: 'Choose a payment method.',
    cardToNote: 'Card payment is unavailable: add the order to your bill.',
    orderNotFound: 'Order not found.',
    orderNotPending: 'This order no longer awaits a payment.',
    tooManyRequests: 'Too many requests, try again later.',
    tooManyAttempts: 'Too many attempts, try again later.',
    tooManyOrders: 'Too many orders in an hour, try again later.',
    tooManyCardOrders: 'Too many card payments for this stay in an hour: add the order to your bill.',
    lightNotPilotable: 'This light cannot be switched from the app.',
    commandNotFound: 'Request not found.',
    tooManyLightCommands: 'Too many requests. Try again in a few minutes.',
    roomNotPilotable: 'This heating cannot be controlled right now.',
    roomNotEditable: 'This room’s heating is locked for now.',
    setpointNumber: 'Enter a number',
    setpointRange: 'Between 17 and 22 °C',
    setpointStep: 'In steps of 0.5 °C',
    termsNotAccepted: 'Accept the general terms to order.',
    termsOutdated: 'The general terms have changed: read them again and accept them to order.',
    termsNotFound: 'These terms do not exist.',
    noLodging: 'No lodging is open in the app.',
    notADemo: 'This session is not a demonstration.',
    invalidDemoChoice: 'Choose a lodging and a moment of the stay.',
  }),
});

const refusal = (status, code, key, params) => ({
  status, code, key, ...(params ? { params } : {}),
});

/** The words of a refusal key in a language; a key no table holds is a programming error, said loudly. */
function textOf(key, lang, params = {}) {
  const table = TEXTS[lang] || TEXTS.fr;
  const entry = table[key];
  if (entry === undefined) throw new Error(`guest-app refusal without words: ${key}`);
  return typeof entry === 'function' ? entry(params) : entry;
}

/** The language of the request a response answers. */
const langOfResponse = (res) => {
  const req = res.req;
  return languageOf(req, req && req.guest && req.guest.stay);
};

/** A refusal answered in the request's language. `details`: a list of field errors, or an object (the units left, a quote). */
function fail(res, { status, code, key, params, message }, details) {
  const text = message || textOf(key, langOfResponse(res), params);
  if (details && !Array.isArray(details)) return res.status(status).json({ error: { code, message: text, details } });
  return publicHttp.fail(res, status, code, text, details);
}

module.exports = {
  TEXTS, fail, refusal, textOf,
};
