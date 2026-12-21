// Réservation depuis le site (WordPress) — client module (specs/plugins/plugins-phase-2-hosts.md §3.F).
// The fiche's CGV line and the devis origin badge stay core, behind usePlugin (rule 26).
import { lazy } from 'react';

export default {
  id: 'website-booking',
  contributes: {
    // Last of the plugin alerts: the requests wait for the operator, they do not burn.
    'dashboard.alerts': [{ key: 'site-requests', order: 90, Component: lazy(() => import('./DevisPublicRequestAlert')) }],
    // Paramètres › Conditions générales: the two alerts and the « Réservation en ligne » card.
    'terms.settings': [{ key: 'online-booking', order: 10, Component: lazy(() => import('./OnlineBookingCard')) }],
    // The plugin page (Paramètres › Plugins): what the WordPress plugin is given (specs/plugins/plugins-phase-2-hosts.md rule 30).
    'settings.integrations': [{ key: 'website', order: 5, tabLabel: 'Site', keywords: ['WordPress', 'Site internet', 'Clé API'], Component: lazy(() => import('./SettingsWebsiteSection')) }],
  },
};
