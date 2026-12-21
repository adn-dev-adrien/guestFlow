// Google Vacation Rentals — client module (specs/site/google-vacation-rentals-feed.md §4.2).
import { lazy } from 'react';

export default {
  id: 'google-vacation-rentals',
  contributes: {
    'property.platforms': [{ key: 'google-vacation-rentals', order: 40, Component: lazy(() => import('./PropertyIdentifierField')) }],
    'settings.integrations': [{
      key: 'google-vacation-rentals',
      order: 70,
      tabLabel: 'Google Vacation Rentals',
      keywords: ['Google Vacation Rentals', 'Hotel Center', 'Locations de vacances'],
      Component: lazy(() => import('./SettingsGoogleVrSection')),
    }],
  },
};
