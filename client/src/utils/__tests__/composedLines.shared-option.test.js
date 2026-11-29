// specs/reservations/multi-property-stays.md rule 17 — on a composed stay one article sold on two properties is two lines: each carries its own « offered », its own
// welcome-pack grant and its own refusal. These cases share ONE article (« Ménage ») between La Granja (1) and Aventura (2).
import { selectedOptionsPayload } from '../ficheQuoteBody';
import { hydrateSelectedOptions, hydrateOfferedOptionIds } from '../bookingFormHydration';
import { applyQuoteToForm } from '../applyQuoteToForm';
import { applyWelcomePack, releaseWelcomePackLine, packKey } from '../welcomePackApply';

const MENAGE = 10;
const JUICE = { id: 21, title: 'Jus', priceType: 'per_stay', showsPlanningCard: 0 };
const CTX = { options: [JUICE], startDate: '2099-08-14', endDate: '2099-08-17', checkInTime: '15:00', checkOutTime: '10:00' };

test('the quote body carries the line\'s own « offered » for a composed line, and none for a one-property line', () => {
  const form = {
    selectedOptions: [
      { optionId: MENAGE, propertyId: 1, quantity: 1, offered: true },
      { optionId: MENAGE, propertyId: 2, quantity: 1, offered: false },
      { optionId: 5, quantity: 1, offered: true },
      { optionId: 6, propertyId: 1, quantity: 1 },
    ],
  };
  const lines = selectedOptionsPayload(form, []);
  expect(lines.map((l) => [l.optionId, l.propertyId, l.offered])).toEqual([[MENAGE, 1, true], [MENAGE, 2, false], [5, undefined, undefined], [6, 1, undefined]]);
});

test('a stored composed line is hydrated with its own « offered » and stays out of the page-wide offered set', () => {
  const stored = [
    { optionId: MENAGE, propertyId: 1, quantity: 1, offered: 1 },
    { optionId: MENAGE, propertyId: 2, quantity: 1, offered: 0 },
    { optionId: 5, quantity: 1, offered: 1 },
  ];
  const lines = hydrateSelectedOptions(stored, { startDate: '2099-08-14', endDate: '2099-08-17' }, [], () => []);
  expect(lines.map((l) => [l.optionId, l.propertyId, l.offered])).toEqual([[MENAGE, 1, true], [MENAGE, 2, false], [5, undefined, true]]);
  expect([...hydrateOfferedOptionIds(stored)]).toEqual([5]);
});

test('the quote\'s answer gives each composed line back its own « offered »', () => {
  const next = applyQuoteToForm(
    { selectedOptions: [{ optionId: MENAGE, propertyId: 1, quantity: 1 }, { optionId: MENAGE, propertyId: 2, quantity: 1 }] },
    { optionLines: [{ optionId: MENAGE, propertyId: 1, quantity: 1, totalPrice: 0, offered: true }, { optionId: MENAGE, propertyId: 2, quantity: 1, totalPrice: 60, offered: false }] },
  );
  expect(next.selectedOptions.map((l) => [l.propertyId, l.offered])).toEqual([[1, true], [2, false]]);
});

test('the welcome pack grants and takes back each property\'s line on its own', () => {
  const packLines = [
    { optionId: 21, propertyId: 1, mode: 'quantity', quantity: 1 },
    { optionId: 21, propertyId: 2, mode: 'quantity', quantity: 2 },
  ];
  const added = applyWelcomePack([], packLines, CTX);
  expect(added.map((l) => [l.optionId, l.propertyId, l.quantity, l.offered])).toEqual([[21, 1, 1, false], [21, 2, 2, false]]);
  const grantMoved = applyWelcomePack(added, [{ optionId: 21, propertyId: 2, mode: 'quantity', quantity: 2 }], CTX);
  expect(grantMoved.map((l) => l.propertyId)).toEqual([2]);
});

test('a pack line the operator refused at one property is not put back there, and is still granted at the other', () => {
  const packLines = [{ optionId: 21, propertyId: 1, mode: 'quantity', quantity: 1 }, { optionId: 21, propertyId: 2, mode: 'quantity', quantity: 1 }];
  const next = applyWelcomePack([], packLines, { ...CTX, excludedOptionIds: new Set([packKey(21, 1)]) });
  expect(next.map((l) => l.propertyId)).toEqual([2]);
});

test('releasing one property\'s pack line leaves the other property\'s line managed by the pack', () => {
  const added = applyWelcomePack([], [{ optionId: 21, propertyId: 1, mode: 'quantity', quantity: 1 }, { optionId: 21, propertyId: 2, mode: 'quantity', quantity: 1 }], CTX);
  const released = releaseWelcomePackLine(added, 21, 1);
  expect(released.map((l) => [l.propertyId, Boolean(l.welcomePack)])).toEqual([[1, false], [2, true]]);
});
