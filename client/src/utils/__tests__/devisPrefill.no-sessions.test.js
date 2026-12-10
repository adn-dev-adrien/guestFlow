// specs/devis/devis-accept-to-reservation.md rule 11 — « Créer un devis » from a stay fiche keeps the sold hours, drops the placed sessions.
import { devisPrefillForm } from '../devisPrefill';

test('the sold hours go to the devis, the placed sessions do not', () => {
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

test('a form with no resource line is carried as is', () => {
  expect(devisPrefillForm({ notes: 'y' })).toEqual({ notes: 'y', platform: 'direct', selectedResources: [] });
});
