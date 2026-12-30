/**
 * The overflow lodging of « Voyageurs » (specs/guest-app/guest-app-party-and-beds.md section D, rules 32-38): what the page offers, the combined quote, and the order's side of the
 * card payment. Every figure is the core's (`reservations.overflowFacts / bookOverflow`: a dry run of the fiche's save for the main supplement and of its create for the overflow lodging);
 * this module judges what only the plugin knows — the Studio's choice of the lodging, the link of the two stays, the push.
 */

const sdk = require('../sdk');
const words = require('./overflowWords');
const partyWords = require('./partyWords');
const bedPlan = require('./bedPlan');

const change = () => sdk.coreModule('arrivalTimeChange');

const parisDay = (date) => date.toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' });

function buildOverflow({
  lodgings, links, orders, stays, push, now, pushChannel, historyLabel, bedsCardOf,
}) {
  /** Rule 32 — the overflow lodging the Studio names for the stay's lodging, with its name, description and capacity; null when none (or deleted). */
  function configOf(stay) {
    const named = lodgings().overflowOf(stay.propertyId);
    const lodging = named && lodgings().get(named.propertyId);
    if (!lodging) return null;
    const capacity = sdk.coreModule('reservationsModel').getPropertyCapacity(named.propertyId) || {};
    const beds = {};
    bedPlan.bedsOf(lodgings().bedPlanOf(named.propertyId)).forEach((bed) => {
      const type = bed.type === 'bunk3' ? 'bunk' : bed.type;
      beds[type] = (beds[type] || 0) + 1;
    });
    return {
      propertyId: named.propertyId, name: lodging.name, description: named.description, maxGuests: Number(capacity.maxGuests || 0), beds,
    };
  }

  /** The offer ends with the arrival day (rule 33), and a stay holds one overflow reservation (rule 36). */
  const openFor = (stay) => parisDay(now()) <= String(stay.startDate) && !links().ofStay(stay.id);

  /** Rule 33 — `GET /party`'s `overflow`: the card of the page. */
  function offerOf(guest, lang) {
    const { stay } = guest;
    const cfg = configOf(stay);
    if (!cfg || !openFor(stay)) return { offered: false };
    const free = stay.demo ? true : Boolean((sdk.core.reservations.overflowFacts(stay.id, { overflowPropertyId: cfg.propertyId }) || {}).free);
    const description = (lang === 'en' ? cfg.description.en : cfg.description.fr) || cfg.description.fr;
    return {
      offered: true,
      free,
      name: cfg.name,
      mainName: (lodgings().get(stay.propertyId) || {}).name || '',
      description,
      maxGuests: cfg.maxGuests,
      sentence: free ? words.sentenceOf({ description, beds: cfg.beds, maxGuests: cfg.maxGuests }, lang) : words.notFreeSentence(cfg.name, lang),
    };
  }

  /** `overflowPersons` of a body: absent or 0 → null (no overflow lodging); else a whole number, or `false` when it is not one. */
  function personsOf(body) {
    const raw = body && body.overflowPersons;
    if (raw === undefined || raw === null || raw === 0) return null;
    return Number.isInteger(raw) && raw > 0 && raw <= 50 ? raw : false;
  }

  /**
   * Rules 33-35 — the combined quote of `add` with `persons` of the added guests at the overflow lodging. → `{ refusal: { code, key, status } }` or `{ quote }` shaped like the party's own
   * (`totalCents`) plus `overflow` (what the view and the order need).
   */
  function judge(guest, add, persons, { guestsLeft }) {
    const { stay } = guest;
    const cfg = configOf(stay);
    const guests = partyWords.guestsOf(add);
    const notFree = { refusal: { status: 409, code: 'ANNEX_NOT_FREE', key: 'annexNotFree' } };
    if (!cfg || !openFor(stay)) return notFree;
    if (persons > Math.min(cfg.maxGuests, guests)) return { refusal: { status: 409, code: 'PARTY_OVER_CAPACITY', key: 'partyOverCapacity' } };
    if (stay.demo) {
      return {
        quote: {
          totalCents: 0, overflow: { persons, name: cfg.name, demo: true, split: null },
        },
      };
    }
    const facts = sdk.core.reservations.overflowFacts(stay.id, { overflowPropertyId: cfg.propertyId, add, persons });
    // Rule 38: an overflow lodging without a price is not offered; the combined total is therefore always owed, never the 0 € path that writes on the main stay alone.
    if (!facts || !facts.free || !facts.overflow || !(facts.overflow.totalCents > 0)) return notFree;
    const mainGuests = partyWords.guestsOf(facts.split.main);
    if ((facts.main && facts.main.refusal) || (guestsLeft !== null && mainGuests > guestsLeft)) return { refusal: { status: 409, code: 'PARTY_OVER_CAPACITY', key: 'partyOverCapacity', refused: facts.main && facts.main.refusal } };
    if (facts.split.mainCount > 0 && !(facts.main && facts.main.quote)) return { refusal: { status: 409, code: 'PARTY_NOT_OFFERED', key: 'partyNotOffered' } };
    const main = facts.main ? facts.main.quote : null;
    return {
      quote: {
        totalCents: (main ? main.totalCents : 0) + facts.overflow.totalCents,
        overflow: {
          persons, name: cfg.name, main, annex: facts.overflow, split: facts.split,
        },
      },
    };
  }

  /** The quote's view (rule 35): lines naming their lodging, one total, the card button. */
  function view(quote, add, lang, mainName) {
    const { overflow } = quote;
    if (overflow.demo) return { ...partyWords.quoteView({ quote, add }, lang), summary: partyWords.kindsLabel(add, lang) };
    return words.combinedView({
      main: overflow.main, mainAdd: overflow.split.main, annex: overflow.annex, persons: overflow.persons, mainName, annexName: overflow.name, totalCents: quote.totalCents, add,
    }, lang);
  }

  /** What an order line keeps of the overflow lodging (rule 36). */
  const lineExtra = (quote) => (quote.overflow && !quote.overflow.demo ? { overflowPersons: quote.overflow.persons } : {});

  /**
   * Rule 36 — the paid card order: the main travellers and the linked reservation written together, the link stored, the order closed. Inside the payment's transaction.
   * → `{ conflict }` | `{ overpaidCents, notify }`.
   */
  function paid(order, line, {
    at, paidCents, paidDate, paidAt,
  }) {
    const stay = stays().byId(order.reservationId);
    const cfg = stay && configOf(stay);
    if (!cfg) return { conflict: 'logement d’appoint plus proposé, voyageurs non ajoutés' };
    if (links().ofStay(stay.id)) return { conflict: 'un logement d’appoint est déjà lié à ce séjour, voyageurs non ajoutés' };
    const result = sdk.core.reservations.bookOverflow(stay.id, {
      overflowPropertyId: cfg.propertyId, add: line.add, persons: line.overflowPersons, label: historyLabel, paid: { amountCents: paidCents, paidDate, ref: order.id },
    });
    if (result.status !== 200) {
      const code = result.body && result.body.code;
      if (code === 'ANNEX_NOT_FREE') return { conflict: `${cfg.name} pris entre-temps, voyageurs non ajoutés` };
      if (code === 'PARTY_OVER_CAPACITY') return { conflict: 'capacité atteinte entre-temps, voyageurs non ajoutés' };
      if (code === 'PRICE_ROSE') return { conflict: 'prix augmenté avant le paiement, voyageurs non ajoutés' };
      return { conflict: 'voyageurs non ajoutés (séjour modifié), à rembourser' };
    }
    links().add(stay.id, result.body.overflowReservationId, at);
    orders().setCollectAt(order.id, 'arrival');
    orders().markPaid(order.id, {
      now: at, paidAt: paidAt || at.toISOString(), deliverAt: null, deliverMoved: false,
    });
    return {
      overpaidCents: result.overpaidCents,
      notify: () => {
        result.emit();
        Promise.resolve().then(() => {
          const text = words.pushOf({
            lodging: change().stayName(stay.id, 'fr') || (lodgings().get(stay.propertyId) || {}).name || '',
            count: partyWords.totalOf(line.add),
            persons: line.overflowPersons,
            annexName: cfg.name,
            totalCents: result.addedCents + result.overflowCents,
            afterClose: Boolean(bedsCardOf && ['closed', 'closedDone'].includes((bedsCardOf({ stay, mode: 'stay' }, 'fr') || {}).state)),
          });
          return push().sendToPref(pushChannel, { ...text, url: `/reservations/${stay.id}` });
        }).catch(() => {});
      },
    };
  }

  return {
    offerOf, personsOf, judge, view, lineExtra, paid, configOf,
  };
}

module.exports = { buildOverflow };
