/**
 * The bed counts a guest's validated bed plan gives the stay (specs/guest-app/guest-app-party-and-beds.md rule 24).
 *
 *   set(reservationId, { singleBeds, doubleBeds }, { label })  → { status, body, changed }
 *
 * The counts are written through the fiche's own save (history, linen and laundry follow), as a sale gesture so that nothing is repriced; the beds guard of `checkCapacity`
 * does not judge them (`bedsFromPlan`), the guest guard still does. A save that re-derives the counts (no bed linen option: they are emptied) is rolled back and refused.
 */
const database = () => require('../../../database');
const reservations = () => require('../models/reservationsModel');
const controller = () => require('../controllers/reservationsController');
const extraSale = () => require('./extraSale');
const { storedBody } = require('./stayOrderLines');

const ROLLBACK = Symbol('bedsFromPlanRollback');
const NOT_WRITABLE = Object.freeze({ status: 409, body: { code: 'BEDS_NOT_WRITABLE' } });

const countOf = (value) => Number(value || 0);

function set(reservationId, { singleBeds, doubleBeds }, { label = null } = {}) {
  const stay = reservations().getByIdWithDetails(Number(reservationId));
  if (!stay || stay.kind !== 'reservation') return NOT_WRITABLE;
  const next = { singleBeds: countOf(singleBeds), doubleBeds: countOf(doubleBeds) };
  if (countOf(stay.singleBeds) === next.singleBeds && countOf(stay.doubleBeds) === next.doubleBeds) return { status: 200, body: {}, changed: false };
  let result = null;
  try {
    database().transaction(() => {
      const base = extraSale().__sale.restatedBase(stay.id, 'fiche');
      if (base.refused) { result = base.refused; throw ROLLBACK; }
      result = controller().performUpdate(stay.id, { ...storedBody(stay.id), ...next }, {
        sale: 'fiche', saleBase: base.row, now: new Date(), keepAutoTypes: ['baby_bed'], bedsFromPlan: true,
      });
      if (result.status !== 200) throw ROLLBACK;
      const stored = reservations().getByIdWithDetails(stay.id);
      if (countOf(stored.singleBeds) !== next.singleBeds || countOf(stored.doubleBeds) !== next.doubleBeds) { result = NOT_WRITABLE; throw ROLLBACK; }
    })();
  } catch (error) {
    if (error !== ROLLBACK) throw error;
    return result;
  }
  if (label) reservations().addHistoryEntry(stay.id, 'update', [{ field: 'source', label: 'Origine', from: null, to: String(label) }]);
  return { ...result, changed: true };
}

module.exports = { set };
