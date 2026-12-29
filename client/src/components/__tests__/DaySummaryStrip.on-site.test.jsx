// specs/planning/dashboard-on-site-list-and-phone-scroll.md rules 5-9 — « Sur place » opens the fiche or the list.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import DaySummaryStrip from '../DaySummaryStrip';

const STAYS = [
  { reservationId: 12, clientName: 'Dupont Jean', propertyName: 'Granja', guests: 5 },
  { reservationId: 14, clientName: 'Martin Marie', propertyName: 'Yourte', guests: 0 },
];
const summary = (stays) => [
  { key: 'arrivals', label: 'Arrivées', count: 0, caption: 'aucune' },
  { key: 'departures', label: 'Départs', count: 0, caption: 'aucun' },
  { key: 'inHouse', label: 'Séjours en cours', count: 2, caption: 'sur 4 logements' },
  { key: 'guests', label: 'Sur place', count: 5, caption: 'personnes ce soir', ...(stays && { stays }) },
];
const strip = (props) => <ThemeProvider theme={theme}><DaySummaryStrip {...props} /></ThemeProvider>;

test('no stay, or no `stays` key (reception): every tile is static', () => {
  const { rerender } = render(strip({ summary: summary([]), onOpenStay: vi.fn() }));
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  rerender(strip({ summary: summary(undefined), onOpenStay: vi.fn() }));
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  rerender(strip({ summary: summary(STAYS) }));
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

test('one stay: the tile opens its fiche and unfolds nothing', () => {
  const onOpenStay = vi.fn();
  render(strip({ summary: summary([STAYS[0]]), onOpenStay }));
  const tile = screen.getByRole('button', { name: 'Sur place : ouvrir la réservation' });
  expect(tile).not.toHaveAttribute('aria-expanded');
  expect(screen.getAllByRole('button')).toHaveLength(1);
  fireEvent.click(tile);
  expect(onOpenStay).toHaveBeenCalledWith(12);
  expect(screen.queryByRole('list')).not.toBeInTheDocument();
});

test('several stays: a tap unfolds the list, a row opens its fiche, a second tap folds it', () => {
  const onOpenStay = vi.fn();
  render(strip({ summary: summary(STAYS), onOpenStay }));
  const tile = screen.getByRole('button', { name: 'Sur place : afficher le détail' });
  expect(tile).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(tile);
  expect(tile).toHaveAttribute('aria-expanded', 'true');
  expect(tile).toHaveAccessibleName('Sur place : masquer le détail');
  expect(document.getElementById(tile.getAttribute('aria-controls'))).toContainElement(screen.getByRole('list'));
  expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Dupont JeanGranja5 pers.', 'Martin MarieYourte0 pers.']);
  fireEvent.click(screen.getByRole('button', { name: /Martin Marie/ }));
  expect(onOpenStay).toHaveBeenCalledWith(14);
  fireEvent.click(tile);
  expect(screen.queryByRole('list')).not.toBeInTheDocument();
});

test('a reload leaving one stay folds the list, which stays folded when a second one returns', () => {
  const onOpenStay = vi.fn();
  const { rerender } = render(strip({ summary: summary(STAYS), onOpenStay }));
  fireEvent.click(screen.getByRole('button', { name: 'Sur place : afficher le détail' }));
  rerender(strip({ summary: summary([STAYS[0]]), onOpenStay }));
  expect(screen.queryByRole('list')).not.toBeInTheDocument();
  rerender(strip({ summary: summary(STAYS), onOpenStay }));
  expect(screen.queryByRole('list')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Sur place : afficher le détail' })).toHaveAttribute('aria-expanded', 'false');
});
