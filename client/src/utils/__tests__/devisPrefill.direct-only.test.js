// specs/devis/devis-extras-parity-and-price-lock.md rule 23 (owner rule D-L2-4, round 3 finance-devis-d1): « Créer un devis » from a platform fiche creates a direct devis.
import { devisPrefillForm } from '../devisPrefill';

test('a fiche on a platform is carried to the devis as direct, without its platform statement', () => {
  const out = devisPrefillForm({
    platform: 'Booking', platformCommissionAmount: 12, platformGrossAmount: 300, platformPayoutAmount: 250,
    platformTouristTaxAmount: 4, platformOptionsAmount: 0, acompteCommissionAmount: 3, notes: 'x',
  });
  expect(out.platform).toBe('direct');
  expect(out).toMatchObject({
    platformCommissionAmount: '', platformGrossAmount: '', platformPayoutAmount: '',
    platformTouristTaxAmount: '', platformOptionsAmount: '', acompteCommissionAmount: '', notes: 'x',
  });
});

test('a direct fiche stays direct', () => {
  expect(devisPrefillForm({ platform: 'direct' }).platform).toBe('direct');
});

test('a form with no platform reads as direct', () => {
  expect(devisPrefillForm({ notes: 'y' }).platform).toBe('direct');
});

// specs/devis/devis-accept-to-reservation.md rule 11 — « Créer un devis » from a stay fiche keeps the sold hours, drops the placed sessions.
test('specs/devis/devis-accept-to-reservation.md rule 11 — the sold hours go to the devis, the placed sessions do not', () => {
  const form = { notes: 'x', selectedResources: [
    { resourceId: 2, quantity: 2, totalPrice: 60, sessions: [{ date: '2030-01-01', start: '11:00', end: '12:00' }] }, // date-literal-ok: opaque payload, never read as a date
    { resourceId: 3, quantity: 1, totalPrice: 10 },
  ] };
  const out = devisPrefillForm(form);
  expect(out.selectedResources).toEqual([
    { resourceId: 2, quantity: 2, totalPrice: 60, sessions: [] },
    { resourceId: 3, quantity: 1, totalPrice: 10, sessions: [] },
  ]);
  expect(out.notes).toBe('x');
  expect(form.selectedResources[0].sessions).toHaveLength(1);
});

test('specs/devis/devis-accept-to-reservation.md rule 11 — a form with no resource line is carried as is', () => {
  expect(devisPrefillForm({ notes: 'y' })).toEqual({ notes: 'y', platform: 'direct', selectedResources: [] });
});
