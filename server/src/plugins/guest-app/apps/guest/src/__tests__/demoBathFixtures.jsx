// Shared fixtures of the demo « Mon bain » suites (specs/guest-app/guest-app-demo-mode.md rules 24-31). Not a test file.
import { LODGING } from './guestFixtures';

export const LODGINGS = [{ propertyId: 1, name: 'La Granja' }, { propertyId: 2, name: 'L’Estiva' }];
export const SPACES = [{ resourceId: 5, name: 'Bain nordique' }];

export const CARD = {
  resourceName: 'Bain nordique',
  dayLabel: 'mar. 7 juil.',
  timeLabel: '15 h–17 h',
  people: 2,
  state: 'running',
  stateLabel: 'En cours',
  extend: { offered: true, label: 'Prolonger d’une heure', until: 'jusqu’à 18 h', priceLabel: '45 €' },
};

/** `/me` of a demo session on the « Bain nordique » space, « Pendant la séance », its gate tile the fictitious one. */
export const demoBathMe = (over = {}) => ({
  kind: 'session',
  mode: 'session',
  appName: 'Domaine Solio',
  lodging: { id: -5, name: 'Bain nordique', slug: '' },
  language: 'fr',
  tiles: [{ key: 'gate', label: 'Portail', order: 0, state: 'demo', code: '1234' }, { key: 'shop', label: 'Boutique', order: 1 }],
  guest: { firstName: 'Camille' },
  session: CARD,
  demo: { moment: 'stay', lodgings: LODGINGS, bathSpaces: SPACES, target: { kind: 'session', id: 5 } },
  ...over,
});

export const BATH_LODGING = {
  ...LODGING,
  name: 'Bain nordique',
  modules: [{ key: 'session', label: 'Ma séance', order: 0 }, { key: 'gate', label: 'Portail', order: 1 }, { key: 'shop', label: 'Boutique', order: 2 }, { key: 'orders', label: 'Commandes', order: 3 }],
  wifi: undefined,
};
