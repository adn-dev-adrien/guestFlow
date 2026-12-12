// Codes promo — client module (specs/site/promo-codes.md §4.2): one page, one entry of the main navigation.
import { lazy } from 'react';
import SellOutlinedIcon from '@mui/icons-material/SellOutlined';

// Admin only: the reception role sees nothing of the plugin.
export default {
  id: 'promo-codes',
  contributes: {
    routes: [{ path: '/codes-promo', Component: lazy(() => import('./PromoCodesPage')), roles: ['admin'] }],
    'nav.items': [{
      path: '/codes-promo', label: 'Codes promo', Icon: SellOutlinedIcon, after: '/bons-cadeaux',
    }],
  },
};
