// Privatisation du domaine and several properties on one fiche — client module (specs/reservations/domain-privatization.md §4.2, multi-property-stays.md §4.2).
import { lazy } from 'react';

export default {
  id: 'domain-privatization',
  contributes: {
    // « Logement » of the fiche also offers the two compositions of a stay (multi-property-stays rule 1); `mode` is what the
    // composition card starts.
    'reservation.propertyChoices': [
      { key: 'multi', order: 10, mode: 'multi', label: 'Plusieurs logements' },
      { key: 'privatization', order: 20, mode: 'privatization', label: 'Privatisation du domaine' },
    ],
    // The composition of the stay — party, properties, placement, extra beds — right after « Séjour », in the place of « Voyageurs ».
    'reservation.compositionCard': [{ key: 'composition', order: 1, Component: lazy(() => import('./CompositionCard')) }],
    // Rule 24 / multi rule 5 — the sleeping strip and the bed recap, stuck under the page bar.
    'reservation.stickyStrip': [{ key: 'sleeping-counter', order: 10, Component: lazy(() => import('./PrivatizationSleepingCounter')) }],
    'settings.integrations': [{
      key: 'domain-privatization', order: 70, tabLabel: 'Privatisation', keywords: ['Privatisation', 'Domaine entier', 'Acompte', 'Solde'],
      Component: lazy(() => import('./PrivatizationSettings')),
    }],
  },
};
