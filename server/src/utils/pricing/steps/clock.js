/**
 * STEP clock — STAY CLOCK (specs/pricing/pricing-components.md §3 rule 52).
 *
 * The clock-derived values the caller injects (the booking day, the stored acompte deadline, the arrival
 * baseline): the engine reads no clock of its own. The resolver's phase is not fed in PR A (the controller
 * derives these with the process time zone).
 * `apply(ctx)` returns a new context and never mutates the one it receives.
 */

const step = {
  id: 'clock',
  requires: ['input'],
  provides: ['clock'],
  apply(ctx) {
    const {
      // specs/sas/mid-stay-extras-to-end-of-stay-complement.md — the extras as they stood when the STAY
      // STARTED (`reservations.arrivalExtrasBaseline`, JSON `{ key → TTC }`). Whatever exceeds it was
      // sold while the guest was in the property: it leaves the pre-arrival + arrival-complement
      // pipeline and is billed in the END-OF-STAY complement instead. NULL / absent (stay not started,
      // devis, public quote) → the split is a no-op and every formula below reduces to its former self.
      arrivalExtrasBaseline,
      // specs/payments/payment-schedule-and-cancellation.md §3.1 — the day the stay was BOOKED (the reservation's
      // `createdAt`, or today for a creation). The engine has no clock, so the caller injects it: it
      // anchors the acompte deadline and clamps the solde one. Absent → both fall back to a stay-relative
      // derivation, which is what a stateless quote (public site preview) wants.
      bookingDate = null,
      // The acompte deadline ALREADY stored on the reservation. Present → it wins, always: the date was
      // promised on the booking day and no later edit may push it around (rule 4).
      existingDepositDueDate = null,
      // specs/payments/quote-full-or-installments.md rule 4 — the single payment already stored on a stay keeps its date, and a devis owes it « never
      // before today »: both are read by the caller (the engine has no clock).
      existingBalanceDueDate = null,
      // The arrival day the stored row was priced for: a stored single-payment date is the promise of THAT arrival.
      existingStartDate = null,
      today = null,
    } = ctx.input;
    const clock = Object.freeze({ bookingDate, existingDepositDueDate, existingBalanceDueDate, existingStartDate, today, arrivalExtrasBaseline });

    return { ...ctx, clock };
  },
};

module.exports = step;
