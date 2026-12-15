// specs/accounting/finance-channels-and-stays.md rule 9 — the strip scrolls with a « Précédent » / « Suivant » pair at its right end:
// disabled at each end, hidden when every card fits, the selected card scrolled into view.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import ChoiceCardStrip from '../ChoiceCardStrip';

const ITEMS = [
  { value: null, label: 'Tous les logements', figure: '10 000 €' },
  { value: 1, label: 'Gîte', figure: '4 000 €' },
  { value: 2, label: 'Estiva', figure: '3 000 €' },
  { value: 3, label: 'Bons cadeaux', figure: '500 €' },
];

function layout({ scrollWidth, clientWidth }) {
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => scrollWidth });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => clientWidth });
}
const at = (scrollLeft) => {
  const strip = screen.getByRole('radiogroup', { name: 'Logement' });
  Object.defineProperty(strip, 'scrollLeft', { configurable: true, get: () => scrollLeft });
  fireEvent.scroll(strip);
};
const renderStrip = () => render(<ChoiceCardStrip items={ITEMS} selected={null} onSelect={() => {}} ariaLabel="Logement" />);

afterEach(() => {
  delete HTMLElement.prototype.scrollWidth;
  delete HTMLElement.prototype.clientWidth;
});

test('rule 9 — the pair is hidden when every card fits', () => {
  layout({ scrollWidth: 400, clientWidth: 400 });
  renderStrip();
  expect(screen.queryByRole('button', { name: 'Précédent' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Suivant' })).toBeNull();
});

test('rule 9 — « Précédent » is disabled at the start, « Suivant » at the end', () => {
  layout({ scrollWidth: 1000, clientWidth: 400 });
  renderStrip();
  expect(screen.getByRole('button', { name: 'Précédent' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Suivant' })).toBeEnabled();
  at(300);
  expect(screen.getByRole('button', { name: 'Précédent' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Suivant' })).toBeEnabled();
  at(600);
  expect(screen.getByRole('button', { name: 'Suivant' })).toBeDisabled();
});

test('rule 9 — an arrow scrolls the strip by most of its width', () => {
  layout({ scrollWidth: 1000, clientWidth: 400 });
  const scrollBy = vi.fn();
  Element.prototype.scrollBy = scrollBy;
  renderStrip();
  fireEvent.click(screen.getByRole('button', { name: 'Suivant' }));
  expect(scrollBy).toHaveBeenCalledWith(expect.objectContaining({ left: 320 }));
  at(300);
  fireEvent.click(screen.getByRole('button', { name: 'Précédent' }));
  expect(scrollBy).toHaveBeenLastCalledWith(expect.objectContaining({ left: -320 }));
  delete Element.prototype.scrollBy;
});

test('rule 9 — the arrows are 44 px touch targets', () => {
  layout({ scrollWidth: 1000, clientWidth: 400 });
  renderStrip();
  const style = getComputedStyle(screen.getByRole('button', { name: 'Suivant' }));
  expect(style.width).toBe('44px');
  expect(style.height).toBe('44px');
});
