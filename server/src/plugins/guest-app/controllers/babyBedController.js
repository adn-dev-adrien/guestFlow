/**
 * The cot a guest books from « Mon séjour » (specs/guest-app/guest-app-baby-bed-offer.md).
 *
 *   `/me`'s `babyBedOffer`                   → `offerOf(guest, lang)`: the card, or null
 *   POST /public/v1/guest/baby-bed { count } → 200 { booked, babyBeds, confirmation, babyBedOffer } · 409 COTS_UNAVAILABLE { left } | OFFER_CLOSED · 400 INVALID_INPUT
 *
 * The core judges the stock and writes the cots through the fiche's own save (`reservations.addBabyBeds`); this controller re-judges every condition of the offer at write time and
 * says it in the guest's words. A demo stay counts no baby: it never gets the offer and nothing is written. No push, no mail to the staff (rule 5).
 */

const sdk = require('../../sdk');
const babyBedOffer = require('../babyBedOffer');
const { languageOf } = require('../language');
const { fail, refusal } = require('../refusals');
const { isObject, positiveInt, invalid } = require('./inputShape');

const publicHttp = sdk.coreModule('publicHttp');

const HISTORY_LABEL = 'Lit bébé réservé dans l’application séjour';

function buildBabyBedController() {
  const factsOf = (guest) => {
    const { stay } = guest;
    if (!stay || stay.demo || stay.kind !== 'reservation' || !['stay', 'preArrival'].includes(guest.mode)) return null;
    return sdk.core.reservations.babyBedFacts(stay.id);
  };

  /** `/me`'s field — the card of the stay, or null. */
  function offerOf(guest, lang) {
    return babyBedOffer.offerOf(factsOf(guest), lang);
  }

  /** specs/emails/pre-arrival-app-entries.md rule 3 — the app offers a cot to this stay now (the home card's own rule). */
  const offeredTo = (stay) => Boolean(babyBedOffer.ceilingOf(factsOf({ stay, mode: 'preArrival' })));

  const closed = (res) => fail(res, refusal(409, 'OFFER_CLOSED', 'stayNotWritable'));

  function book(req, res) {
    const { guest } = req;
    const lang = languageOf(req, guest.stay);
    const { body } = req;
    if (!isObject(body) || Object.keys(body).some((key) => key !== 'count') || !positiveInt(body.count)) return fail(res, invalid('invalidRequest'));
    const facts = factsOf(guest);
    if (!babyBedOffer.ceilingOf(facts)) return closed(res);
    const { count } = body;
    const refusedStock = (left) => fail(res, { ...refusal(409, 'COTS_UNAVAILABLE', 'stayNotWritable'), message: babyBedOffer.stockRefusalOf(left, lang) }, { left });
    if (count > facts.cotsFree) return refusedStock(facts.cotsFree);
    const result = sdk.core.reservations.addBabyBeds(guest.stay.id, count, HISTORY_LABEL);
    if (result.status === 409 && result.body && result.body.code === 'COTS_UNAVAILABLE') return refusedStock(result.body.left);
    if (result.status !== 200) return closed(res);
    const after = factsOf(guest);
    return publicHttp.ok(res, {
      booked: count,
      babyBeds: facts.babyBeds + count,
      confirmation: babyBedOffer.confirmationOf(count, result.addedCents, lang),
      babyBedOffer: babyBedOffer.offerOf(after, lang),
    });
  }

  return { offerOf, offeredTo, book };
}

module.exports = { buildBabyBedController, HISTORY_LABEL };
