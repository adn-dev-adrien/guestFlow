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
