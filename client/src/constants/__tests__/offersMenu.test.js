// The « Offres » slot (specs/plugins/offers-menu.md rules 3, 5, 6): contributions merged and ranked, selection by path.
import { offersMenu, isOffersPath, OFFERS_MENU } from '../offersMenu';

const modules = [
  { id: 'promo-codes', contributes: { 'offers.menu': [{ key: 'promo-codes', path: '/codes-promo', label: 'Codes promo', order: 20 }] } },
  { id: 'other', contributes: {} },
  { id: 'gift-vouchers', contributes: { 'offers.menu': [{ key: 'gift-vouchers', path: '/bons-cadeaux', label: 'Bons cadeaux', order: 10 }] } },
];

test('contributions of every module are merged and ranked by order', () => {
  expect(offersMenu(modules).map((e) => e.key)).toEqual(['gift-vouchers', 'promo-codes']);
  expect(offersMenu(modules)[0].pluginId).toBe('gift-vouchers');
});

test('no contribution → no entry', () => {
  expect(offersMenu([{ id: 'x' }])).toEqual([]);
});

test('the built-in plugins fill the slot: gift vouchers then promo codes', () => {
  expect(OFFERS_MENU.map((e) => e.path)).toEqual(['/bons-cadeaux', '/codes-promo']);
});

test('isOffersPath: an entry path and every path below it, nothing else', () => {
  expect(isOffersPath('/bons-cadeaux')).toBe(true);
  expect(isOffersPath('/bons-cadeaux/campagnes/3')).toBe(true);
  expect(isOffersPath('/codes-promo')).toBe(true);
  expect(isOffersPath('/bons-cadeaux-x')).toBe(false);
  expect(isOffersPath('/settings')).toBe(false);
});
