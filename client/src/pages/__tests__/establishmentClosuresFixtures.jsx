/**
 * Shared fixtures of the EstablishmentClosuresPage suites: a closure ahead of today, the empty conflicts
 * answer, a `window.matchMedia` stub, and `ClosuresSection` — the section with the page bar's « add » button it is
 * normally given by SeasonsClosuresPage. Not a test file.
 */
import React, { useRef } from 'react';
import dayjs from 'dayjs';
import EstablishmentClosuresPage from '../EstablishmentClosuresPage';

export const inDays = (n) => dayjs().add(n, 'day').format('YYYY-MM-DD');
export const CLOSURE = {
  id: 5, propertyId: 1, propertyName: 'Gîte', label: 'Travaux', startDate: inDays(30), endDate: inDays(33), status: 'upcoming', periodLabel: 'du lun. 1 févr. au mer. 3 févr. inclus', nights: 3,
};
export const NONE = { reservations: [], requests: [], devis: [], effects: [] };

import { FULL_WORDING } from './closuresWordingFixtures';

export const media = (matches) => (query) => ({
  matches, media: query, onchange: null,
  addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent() { return false; },
});

export function ClosuresSection() {
  const addRef = useRef(null);
  return (
    <>
      <button type="button" onClick={() => addRef.current()}>Ajouter une fermeture</button>
      <EstablishmentClosuresPage addRef={addRef} onChanged={() => {}} wording={FULL_WORDING.closures} />
    </>
  );
}
