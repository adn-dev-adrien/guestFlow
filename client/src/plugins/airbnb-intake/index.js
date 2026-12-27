// Saisie Airbnb — client module (specs/platforms/airbnb-mail-intake.md §4.3).
import { lazy } from 'react';

export default {
  id: 'airbnb-intake',
  contributes: {
    'reservation.banners': [{ key: 'airbnb-intake', order: 30, Component: lazy(() => import('./IntakeBanner')) }],
    'dashboard.alerts': [
      { key: 'airbnb-intake', order: 40, Component: lazy(() => import('./IntakeAlert')) },
      { key: 'airbnb-messages', order: 41, Component: lazy(() => import('./MessagesAlert')) },
    ],
    'property.platforms': [{ key: 'airbnb-intake', order: 20, Component: lazy(() => import('./PropertyIdentifierField')) }],
    'settings.integrations': [{ key: 'airbnb-intake', order: 60, tabLabel: 'Airbnb', keywords: ['Airbnb', 'Réservation confirmée'], Component: lazy(() => import('./SettingsSection')) }],
  },
};
