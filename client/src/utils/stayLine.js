/**
 * Presentational words of a stay's planning line (specs/planning/planning-two-views.md rule 9): the party
 * (« 2 adultes, 1 enfant ») and the grey line (property · platform · party). Plain formatting of figures the
 * server sent; nothing is computed here.
 */
import { formatPlatformLabel } from '../constants/platforms';

const count = (n, one, many) => `${n} ${n > 1 ? many : one}`;

export function partyLabel(stay) {
  const parts = [
    [Number(stay.adults || 0), 'adulte', 'adultes'],
    [Number(stay.teens || 0), 'ado', 'ados'],
    [Number(stay.children || 0), 'enfant', 'enfants'],
    [Number(stay.babies || 0), 'bébé', 'bébés'],
  ];
  return parts.filter(([n]) => n > 0).map(([n, one, many]) => count(n, one, many)).join(', ');
}

export function stayMeta(stay, { party = true } = {}) {
  return [stay.propertyName, stay.platform ? formatPlatformLabel(stay.platform) : '', party ? partyLabel(stay) : '']
    .filter(Boolean)
    .join(' · ');
}

// « 1 double, 2 simples, 1 bébé », or '' when the stay has no bed to prepare.
export function bedsText(stay) {
  return [
    [Number(stay.doubleBeds || 0), 'double', 'doubles'],
    [Number(stay.singleBeds || 0), 'simple', 'simples'],
    [Number(stay.babyBeds || 0), 'bébé', 'bébés'],
  ].filter(([n]) => n > 0).map(([n, one, many]) => count(n, one, many)).join(', ');
}
