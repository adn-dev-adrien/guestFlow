// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 1 and the validated mock — « Heure offerte par logement » sits right under the « Clients logés » grid, « Clients logés »
// and « Prix pour les extérieurs » are headings of the same level with « Semaine » / « Week-end » below the second, the week-end line is the one the server writes from the weekend window
// (specs/resources/hourly-weekend-window.md rules 11-12: nothing is worded here), and on a phone every price field has its own caption (its row, its refusal sentence the full width).
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';

import HourlyPriceGrids from '../HourlyPriceGrids';
import { catalogueApi } from '../../../services/catalogueApi';

vi.mock('../../../services/catalogueApi', () => ({ catalogueApi: { describeResourceWeekendWindow: vi.fn(() => Promise.resolve({ window: null, text: '', error: null })) } }));

const DRAFT = {
  priceType: 'per_hour', price: '50', showsPlanningCard: true, hourlyEveningStart: '20:00', sellableExternally: true,
  hourlyEveningRate: '60', hourlyNextDayRate: '40', hourlyNextEveningRate: '50',
  hourlyExternalDayRate: '50', hourlyExternalNextDayRate: '45', hourlyExternalEveningRate: '70', hourlyExternalNextEveningRate: '65',
  hourlyExternalWeekendDayRate: '70', hourlyExternalWeekendNextDayRate: '60', hourlyExternalWeekendEveningRate: '90', hourlyExternalWeekendNextEveningRate: '80',
};
const show = (draft = DRAFT, lodgingLines = <div data-testid="lodging">Heure offerte par logement</div>) => render(<HourlyPriceGrids draft={draft} onChange={() => {}} lodgingLines={lodgingLines} />);

test('the offered hour per lodging is drawn between the guests\' grid and the outside grid', () => {
  show();
  const lodging = screen.getByTestId('lodging');
  const guests = screen.getByRole('heading', { name: 'Clients logés' });
  const outside = screen.getByRole('heading', { name: 'Prix pour les extérieurs' });
  expect(guests.compareDocumentPosition(lodging) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(lodging.compareDocumentPosition(outside) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('« Clients logés » and « Prix pour les extérieurs » are headings of the same level; « Semaine » and « Week-end » are the groups below the second', () => {
  show();
  const levels = ['Clients logés', 'Prix pour les extérieurs'].map((name) => screen.getByRole('heading', { name }).tagName);
  expect(new Set(levels).size).toBe(1);
  expect(screen.getByRole('group', { name: 'Extérieurs · Semaine' })).toHaveTextContent('Semaine');
  expect(screen.getByRole('group', { name: 'Extérieurs · Week-end' })).toHaveTextContent('Week-end');
});

test('the week-end line is the server\'s sentence for the draft\'s evening switch, never a wording of the client', async () => {
  const bySwitch = {
    '20:00': { window: { startDay: 5, startTime: '20:00', endDay: 0, endTime: '24:00', holidays: true }, text: 'Week-end : du vendredi 20:00 au dimanche soir, et les jours fériés (dès 20:00 la veille).', error: null },
    '': { window: { startDay: 6, startTime: '00:00', endDay: 0, endTime: '24:00', holidays: true }, text: 'Week-end : du samedi au dimanche soir, et les jours fériés.', error: null },
  };
  catalogueApi.describeResourceWeekendWindow.mockImplementation(async ({ hourlyEveningStart }) => bySwitch[hourlyEveningStart || '']);
  const { unmount } = show();
  expect(await screen.findByText(bySwitch['20:00'].text)).toBeInTheDocument();
  unmount();
  show({ ...DRAFT, hourlyEveningStart: '' });
  expect(await screen.findByText(bySwitch[''].text)).toBeInTheDocument();
  expect(screen.queryByText(/vendredi/)).not.toBeInTheDocument();
});

test('every price field carries its own column caption (shown on a phone, where the fields stack one per row)', () => {
  show({ ...DRAFT, sellableExternally: false, hourlyEveningStart: '' });
  expect(screen.getAllByText('1re heure')).toHaveLength(2);
  expect(screen.getAllByText('Heures suivantes')).toHaveLength(2);
});

test('G23 — no « Journée et soirée » caption under « Clients logés »; the group keeps its accessible name', () => {
  show();
  expect(screen.queryByText('Journée et soirée')).not.toBeInTheDocument();
  expect(screen.getByRole('group', { name: 'Clients logés' })).toBeInTheDocument();
});

test('G25 — on a phone a price field takes the whole width of its row', () => {
  show();
  const field = screen.getByLabelText('Extérieurs · Semaine · Journée · 1re heure').closest('.MuiTextField-root');
  const classes = [...field.classList].filter((name) => name.startsWith('css-'));
  const rules = [...document.querySelectorAll('style')].flatMap((node) => (node.sheet ? [...node.sheet.cssRules] : [])).map((rule) => rule.cssText).join('\n');
  // jsdom evaluates no media query: the rule that sets the phone width is read from the sheet, under « min-width: 0px » (xs).
  expect(classes.some((name) => new RegExp(`@media \\(min-width: 0px\\)[^@]*\\.${name}[^}]*width: 100%`).test(rules))).toBe(true);
});
