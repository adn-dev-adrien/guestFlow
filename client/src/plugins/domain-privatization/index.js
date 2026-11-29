// Privatisation du domaine — client module (specs/reservations/domain-privatization.md §4.2).
import { lazy } from 'react';

export default {
  id: 'domain-privatization',
  contributes: {
    // The composition of the stay: properties, placement, extra beds. Shown only on a fiche whose stay it composes.
    'reservation.cards': [{ key: 'privatization', order: 1, Component: lazy(() => import('./PrivatizationCard')) }],
    // Rule 24 — the sleeping counter, stuck under the page bar.
    'reservation.stickyStrip': [{ key: 'sleeping-counter', order: 10, Component: lazy(() => import('./PrivatizationSleepingCounter')) }],
    // « Nouvelle privatisation » beside « Nouveau devis ».
    'devis.actions': [{ key: 'new-privatization', order: 10, Component: lazy(() => import('./NewPrivatizationButton')) }],
    'settings.integrations': [{
      key: 'domain-privatization', order: 70, tabLabel: 'Privatisation', keywords: ['Privatisation', 'Domaine entier', 'Acompte', 'Solde'],
      Component: lazy(() => import('./PrivatizationSettings')),
    }],
  },
};
