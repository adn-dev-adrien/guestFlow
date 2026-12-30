// Saisie Abritel — client module (specs/platforms/abritel-mail-intake.md §4.2).
import { lazy } from 'react';

export default {
  id: 'abritel-intake',
  contributes: {
    'reservation.banners': [{ key: 'abritel-intake', order: 35, Component: lazy(() => import('./IntakeBanner')) }],
    'dashboard.alerts': [{ key: 'abritel-intake', order: 35, Component: lazy(() => import('./IntakeAlert')) }],
    'property.platforms': [{ key: 'abritel-intake', order: 45, Component: lazy(() => import('./PropertyIdentifierField')) }],
    'settings.integrations': [{ key: 'abritel-intake', order: 65, tabLabel: 'Abritel', keywords: ['Abritel', 'Vrbo'], Component: lazy(() => import('./SettingsSection')) }],
  },
};
