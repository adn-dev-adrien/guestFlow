// Assurance annulation Meetch — client module (specs/plugins/meetch-cancellation-insurance.md §4.2): its settings card
// on the plugin page, and the subscription state under the fiche's insurance line.
import { lazy } from 'react';

export default {
  id: 'meetch',
  contributes: {
    'settings.integrations': [
      { key: 'meetch', order: 21, tabLabel: 'Meetch', keywords: ['Meetch', 'Assurance Meetch'], Component: lazy(() => import('./SettingsMeetchSection')) },
    ],
    'reservation.optionLine': [{
      key: 'meetch',
      appliesTo: (option) => Boolean(option && option.isCancellationInsurance),
      Component: lazy(() => import('./MeetchInsuranceStatus')),
    }],
  },
};
