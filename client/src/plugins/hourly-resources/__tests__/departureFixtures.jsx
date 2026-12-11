import { screen, fireEvent, waitFor } from '@testing-library/react';

// Shared fixtures of the departure SAS suites (specs/resources/outside-booking-fiche-page.md rule 39): the payload `GET /:id/departure` answers, and a stand-in for the server's quote.
// The stand-in prices only what a suite asks for; the dialog under test renders what it answers and sums nothing.
export const BOOKING = {
  id: 5, resourceId: 3, resourceName: 'Bain nordique', date: '2099-02-13', startTime: '18:00', endTime: '20:00', people: 2,
  displayName: 'Claire Martin', external: true, arrivalSasDone: true, departureSasDone: false,
};

export const OPTIONS = [
  { articleRef: 'option:7', label: 'Bière locale', unitCents: 650, max: 12 },
  { articleRef: 'option:8', label: 'Limonade', unitCents: 400, max: 12 },
];
export const MISSING = [{ id: 31, label: 'Serviette de bain', unitCents: 300 }, { id: 32, label: 'Peignoir', unitCents: 1200 }];

export const departurePayload = (over = {}) => ({
  booking: BOOKING,
  departure: { done: false, departedAt: null, arrived: true, due: false },
  document: { version: 3, id: 77 },
  lines: [],
  buckets: [],
  deferComplementToEnd: false,
  totals: { totalCents: 12000, paidCents: 12000, remainingCents: 0 },
  options: OPTIONS,
  missingItems: MISSING,
  sessionOwedCents: 0,
  collect: {
    sessionCents: 0, arrivalCents: 0, endCents: 0, totalCents: 0,
  },
  paymentLink: null,
  invoice: null,
  history: [],
  ...over,
});

// A stand-in for the server's quote: each option at its catalogue price and each missing item at its tariff, all « end » lines; `collect` follows what is still owed in the base payload.
export function fakeDepartureQuote(base = departurePayload()) {
  return async (id, body) => {
    const lines = [];
    let end = 0;
    (body.options || []).forEach((option) => {
      const found = OPTIONS.find((o) => o.articleRef === option.articleRef);
      const totalCents = option.offered ? 0 : found.unitCents * option.quantity;
      end += totalCents;
      lines.push({
        id: null, ref: `d-${option.articleRef}`, kind: 'extra', fulfilmentRef: null, label: found.label, detail: `${option.quantity} × ${found.unitCents / 100} €`, quantity: option.quantity,
        totalCents, catalogueCents: found.unitCents * option.quantity, offered: Boolean(option.offered), status: 'due', vatRate: 20, draft: true, bucket: 'end',
      });
    });
    (body.missing || []).forEach((item) => {
      const found = MISSING.find((m) => m.id === item.itemId);
      const totalCents = found.unitCents * item.quantity;
      end += totalCents;
      lines.push({
        id: null, ref: `m-${item.itemId}`, kind: 'fulfilment', fulfilmentRef: `hourly-slot:5:missing:${item.itemId}`, label: found.label, quantity: item.quantity, totalCents,
        catalogueCents: totalCents, offered: false, status: 'due', vatRate: 10, draft: true, bucket: 'end',
      });
    });
    const collect = { ...base.collect, endCents: end, totalCents: base.collect.sessionCents + base.collect.arrivalCents + end };
    return {
      departure: {
        ...base, quoted: true, refusals: [], lines: [...base.lines, ...lines], collect, totals: { ...base.totals, totalCents: base.totals.totalCents + end, remainingCents: collect.totalCents },
      },
    };
  };
}

const STEP_ORDER = ['Départ', 'Pendant la séance', 'Serviettes / peignoirs', 'Éléments manquants', 'Récapitulatif'];
export const stepTitle = () => screen.getByTestId('sas-step-title').textContent;
export async function goToStep(title) {
  await screen.findByTestId('sas-step-title');
  for (let guard = 0; guard < 6; guard += 1) {
    const here = stepTitle();
    if (here === title || STEP_ORDER.indexOf(here) > STEP_ORDER.indexOf(title)) break;
    const forward = await screen.findByRole('button', { name: /^(Commencer|Suivant)$/ });
    // « Commencer » waits for the plugin steps' probe (a dynamic import on a cold runner): a click on it disabled is lost.
    await waitFor(() => expect(forward).toBeEnabled(), { timeout: 5000 });
    fireEvent.click(forward);
    await waitFor(() => expect(stepTitle()).not.toBe(here));
  }
  await waitFor(() => expect(screen.queryByTestId('sas-step-loading')).toBeNull());
}
