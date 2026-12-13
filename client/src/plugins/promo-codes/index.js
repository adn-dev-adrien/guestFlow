// Codes promo — client module (specs/site/promo-codes.md §4.2): one page, one entry of the « Offres » menu group.
import { lazy } from 'react';

// Admin only: the reception role sees nothing of the plugin.
export default {
  id: 'promo-codes',
  contributes: {
    routes: [{ path: '/codes-promo', Component: lazy(() => import('./PromoCodesPage')), roles: ['admin'] }],
    'offers.menu': [{ key: 'promo-codes', path: '/codes-promo', label: 'Codes promo', order: 20 }],
  },
};
