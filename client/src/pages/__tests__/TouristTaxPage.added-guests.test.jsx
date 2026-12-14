// The added guests' row — specs/tourist-tax/platform-added-guests-tourist-tax.md rule 12: same stay as its main
// row, its own « Déclarée » tick, which leaves the main row alone.
import { vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import DialogProvider from '../../components/DialogProvider';

vi.mock('../../services/financeApi', () => ({ __esModule: true, financeApi: { getTouristTaxReport: vi.fn(), setTouristTaxDeclared: vi.fn() } }));

import { financeApi } from '../../services/financeApi';
import TouristTaxPage from '../TouristTaxPage';
import { reportOf } from './touristTaxReportFixtures';

// The legacy-shaped fixtures below, sent as the report payload (specs/tourist-tax/tourist-tax-report-v2.md §4.3).
const asReport = (d) => reportOf(d.reservations);

const STAY = {
  reservationId: 7, propertyId: 1, propertyName: 'Gîte', reservationName: 'Jean Dupont',
  startDate: '2026-06-20', endDate: '2026-06-22', lastNightDate: '2026-06-21', children: 0, nightsCount: 2, taxRate: 1.2,
  declarable: true,
};
const DATA = {
  month: '2026-06', from: '2026-06-01', toExclusive: '2026-07-01',
  byProperty: [{ propertyId: 1, propertyName: 'Gîte', reservationsCount: 1, nightsCount: 2, adultNights: 6, taxAmount: 7.2, accommodationAmount: 500 }],
  reservations: [
    { ...STAY, touristTaxDeclaredAt: '2026-06-22 09:00:00', adults: 2, taxAmount: 4.8, accommodationAmount: 500 },
    { ...STAY, addedGuestsRow: true, touristTaxDeclaredAt: null, adults: 1, taxAmount: 2.4, accommodationAmount: 0 },
  ],
  totals: { reservationsCount: 1, rentedNights: 2, adultNights: 6, taxAmount: 7.2, accommodationAmount: 500 },
};

beforeEach(() => {
  financeApi.getTouristTaxReport.mockReset().mockResolvedValue(asReport(DATA));
  financeApi.setTouristTaxDeclared.mockReset().mockResolvedValue({ declaredAt: '2026-07-01 10:00:00' });
});

const renderPage = () => render(
  <ThemeProvider theme={theme}><DialogProvider><MemoryRouter><TouristTaxPage /></MemoryRouter></DialogProvider></ThemeProvider>,
);

test('the added row ticks alone, and the main row stays as it was', async () => {
  renderPage();
  const added = await screen.findByRole('checkbox', { name: /Jean Dupont · Complément de taxe de séjour/ });
  const main = screen.getByRole('checkbox', { name: 'Déclarée — Jean Dupont' });
  expect(main).toBeChecked();
  expect(added).not.toBeChecked();
  financeApi.getTouristTaxReport.mockResolvedValue(asReport({
    ...DATA,
    reservations: [DATA.reservations[0], { ...DATA.reservations[1], touristTaxDeclaredAt: new Date().toISOString() }],
  }));
  fireEvent.click(added);
  await waitFor(() => expect(financeApi.setTouristTaxDeclared).toHaveBeenCalledWith(7, true, { addedGuests: true }));
  await waitFor(() => expect(added).toBeChecked());
  expect(main).toBeChecked();
});

// Rule 24 (R22-C2) — the server decides which rows exist: a tick can merge or split them.
test('rule 24: after a tick the page takes the rows the server answers, without a loading state', async () => {
  const merged = {
    ...DATA,
    reservations: [{ ...STAY, touristTaxDeclaredAt: null, adults: 3, taxAmount: 7.2, accommodationAmount: 500 }],
  };
  renderPage();
  const main = await screen.findByRole('checkbox', { name: 'Déclarée — Jean Dupont' });
  let answer;
  financeApi.setTouristTaxDeclared.mockResolvedValue({ declaredAt: null });
  financeApi.getTouristTaxReport.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  fireEvent.click(main);
  await waitFor(() => expect(financeApi.getTouristTaxReport).toHaveBeenCalledTimes(2));
  expect(screen.queryByText(/Chargement de l'extraction/)).not.toBeInTheDocument();
  expect(main).not.toBeChecked();
  answer(asReport(merged));
  await waitFor(() => expect(screen.queryByRole('checkbox', { name: /Complément de taxe de séjour/ })).not.toBeInTheDocument());
});

test('rule 24: the answer of a month left behind is dropped', async () => {
  renderPage();
  const main = await screen.findByRole('checkbox', { name: 'Déclarée — Jean Dupont' });
  let oldAnswer;
  financeApi.setTouristTaxDeclared.mockResolvedValue({ declaredAt: null });
  financeApi.getTouristTaxReport.mockReturnValueOnce(new Promise((resolve) => { oldAnswer = resolve; }));
  fireEvent.click(main);
  await waitFor(() => expect(financeApi.getTouristTaxReport).toHaveBeenCalledTimes(2));
  financeApi.getTouristTaxReport.mockResolvedValueOnce(asReport({ ...DATA, reservations: [], byProperty: [] }));
  fireEvent.mouseDown(screen.getAllByRole('combobox')[0]);
  const options = await screen.findAllByRole('option');
  fireEvent.click(options.find((o) => o.getAttribute('aria-selected') !== 'true' && !o.getAttribute('aria-disabled')));
  await screen.findByText('Aucun séjour sur cette période.');
  oldAnswer(asReport(DATA));
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  expect(screen.getByText('Aucun séjour sur cette période.')).toBeInTheDocument();
});

test('rule 24: a failed tick puts the box back, says why and reads the rows again', async () => {
  renderPage();
  const added = await screen.findByRole('checkbox', { name: /Complément de taxe de séjour/ });
  financeApi.setTouristTaxDeclared.mockRejectedValue(new Error('Aucune ligne à déclarer.'));
  fireEvent.click(added);
  await waitFor(() => expect(financeApi.getTouristTaxReport).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByRole('checkbox', { name: /Complément de taxe de séjour/ })).not.toBeChecked());
  await screen.findByText('Aucune ligne à déclarer.');
});

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};
const settle = () => new Promise((resolve) => { setTimeout(resolve, 20); });
const TICKED_AT = new Date().toISOString();
const switchMonth = async () => {
  fireEvent.mouseDown(screen.getAllByRole('combobox')[0]);
  const options = await screen.findAllByRole('option');
  fireEvent.click(options.find((o) => o.getAttribute('aria-selected') !== 'true' && !o.getAttribute('aria-disabled')));
};
const TWO_STAYS = {
  ...DATA,
  reservations: [
    { ...STAY, touristTaxDeclaredAt: null, adults: 2, taxAmount: 4.8, accommodationAmount: 500 },
    { ...STAY, reservationId: 8, reservationName: 'Anne Martin', touristTaxDeclaredAt: null, adults: 2, taxAmount: 4.8, accommodationAmount: 500 },
  ],
};
// Next month's list holds the same stay, unticked: what a stale answer would patch.
const NEXT_MONTH = { ...DATA, reservations: [{ ...STAY, touristTaxDeclaredAt: null, adults: 2, taxAmount: 4.8, accommodationAmount: 500 }] };

test('rule 24: a read older than a tick that has started is dropped, the later read wins', async () => {
  financeApi.getTouristTaxReport.mockResolvedValue(asReport(TWO_STAYS));
  renderPage();
  const first = await screen.findByRole('checkbox', { name: 'Déclarée — Jean Dupont' });
  const second = screen.getByRole('checkbox', { name: 'Déclarée — Anne Martin' });
  const olderRead = deferred();
  financeApi.getTouristTaxReport.mockReturnValueOnce(olderRead.promise);
  fireEvent.click(first);
  await waitFor(() => expect(financeApi.getTouristTaxReport).toHaveBeenCalledTimes(2));

  const secondTick = deferred();
  financeApi.setTouristTaxDeclared.mockReturnValueOnce(secondTick.promise);
  fireEvent.click(second);
  expect(second).toBeChecked();
  olderRead.resolve(asReport(TWO_STAYS));
  await settle();
  expect(second).toBeChecked();

  financeApi.getTouristTaxReport.mockResolvedValue(asReport({
    ...TWO_STAYS,
    reservations: TWO_STAYS.reservations.map((r) => ({ ...r, touristTaxDeclaredAt: TICKED_AT })),
  }));
  secondTick.resolve({ declaredAt: TICKED_AT });
  await waitFor(() => expect(financeApi.getTouristTaxReport).toHaveBeenCalledTimes(3));
  await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Déclarée — Jean Dupont' })).toBeChecked());
  expect(screen.getByRole('checkbox', { name: 'Déclarée — Anne Martin' })).toBeChecked();
});

test('rule 24: a tick answered after the month changed patches nothing on the new month', async () => {
  renderPage();
  const added = await screen.findByRole('checkbox', { name: /Complément de taxe de séjour/ });
  const tick = deferred();
  financeApi.setTouristTaxDeclared.mockReturnValueOnce(tick.promise);
  fireEvent.click(added);
  financeApi.getTouristTaxReport.mockResolvedValueOnce(asReport({
    ...DATA, reservations: [DATA.reservations[0], { ...DATA.reservations[1], touristTaxDeclaredAt: null }],
  }));
  await switchMonth();
  await waitFor(() => expect(financeApi.getTouristTaxReport).toHaveBeenCalledTimes(2));
  const onNewMonth = await screen.findByRole('checkbox', { name: /Complément de taxe de séjour/ });
  expect(onNewMonth).not.toBeChecked();
  financeApi.getTouristTaxReport.mockReturnValue(new Promise(() => {}));
  tick.resolve({ declaredAt: TICKED_AT });
  await settle();
  expect(onNewMonth).not.toBeChecked();
});

test('rule 24: a tick refused after the month changed patches nothing on the new month', async () => {
  renderPage();
  const main = await screen.findByRole('checkbox', { name: 'Déclarée — Jean Dupont' });
  expect(main).toBeChecked();
  const tick = deferred();
  financeApi.setTouristTaxDeclared.mockReturnValueOnce(tick.promise);
  fireEvent.click(main);
  financeApi.getTouristTaxReport.mockResolvedValueOnce(asReport(NEXT_MONTH));
  await switchMonth();
  await waitFor(() => expect(financeApi.getTouristTaxReport).toHaveBeenCalledTimes(2));
  const onNewMonth = await screen.findByRole('checkbox', { name: 'Déclarée — Jean Dupont' });
  expect(onNewMonth).not.toBeChecked();
  financeApi.getTouristTaxReport.mockReturnValue(new Promise(() => {}));
  tick.reject(new Error('Refusé.'));
  await screen.findByText('Refusé.');
  expect(onNewMonth).not.toBeChecked();
});

test('rule 26: the last tick answered reads the month on screen, even if it was ticked on another month', async () => {
  renderPage();
  const added = await screen.findByRole('checkbox', { name: /Complément de taxe de séjour/ });
  const tickOnOldMonth = deferred();
  const tickOnNewMonth = deferred();
  financeApi.setTouristTaxDeclared.mockReturnValueOnce(tickOnOldMonth.promise).mockReturnValueOnce(tickOnNewMonth.promise);
  fireEvent.click(added);
  financeApi.getTouristTaxReport.mockResolvedValueOnce(asReport(NEXT_MONTH));
  await switchMonth();
  await waitFor(() => expect(financeApi.getTouristTaxReport).toHaveBeenCalledTimes(2));
  const shownMonth = financeApi.getTouristTaxReport.mock.calls[1][0];
  const main = await screen.findByRole('checkbox', { name: 'Déclarée — Jean Dupont' });
  fireEvent.click(main);

  tickOnNewMonth.resolve({ declaredAt: TICKED_AT });
  await settle();
  expect(financeApi.getTouristTaxReport).toHaveBeenCalledTimes(2);

  financeApi.getTouristTaxReport.mockResolvedValue(asReport(DATA));
  tickOnOldMonth.resolve({ declaredAt: TICKED_AT });
  await waitFor(() => expect(financeApi.getTouristTaxReport).toHaveBeenCalledTimes(3));
  expect(financeApi.getTouristTaxReport.mock.calls[2][0]).toEqual(shownMonth);
  await screen.findByRole('checkbox', { name: /Complément de taxe de séjour/ });
});

test('rule 21: a gap with nobody added says so on the row and claims no adult', async () => {
  financeApi.getTouristTaxReport.mockResolvedValue(asReport({
    ...DATA,
    reservations: [
      DATA.reservations[0],
      { ...DATA.reservations[1], noGuestAdded: true, adults: null, children: null, adultNights: 0, taxRate: null, taxAmount: 8.04 },
    ],
  }));
  renderPage();
  await screen.findByRole('checkbox', { name: /Complément de taxe de séjour/ });
  expect(screen.getByText('Écart de taxe, aucun voyageur ajouté')).toBeInTheDocument();
  const row = screen.getByText('Écart de taxe, aucun voyageur ajouté').closest('tr');
  const cells = row.querySelectorAll('td');
  expect(cells[4]).toHaveTextContent(/^—$/);
  expect(cells[5]).toHaveTextContent(/^—$/);
  expect(row.textContent).toContain('8,04');
});

test('rule 21: on a phone too the gap claims no adult', async () => {
  window.matchMedia = (query) => ({
    matches: /max-width/.test(query), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  });
  financeApi.getTouristTaxReport.mockResolvedValue(asReport({
    ...DATA,
    reservations: [{ ...DATA.reservations[1], noGuestAdded: true, adults: null, children: null, adultNights: 0, taxRate: null, taxAmount: 8.04 }],
  }));
  renderPage();
  const note = await screen.findByText('Écart de taxe, aucun voyageur ajouté');
  expect(note).toBeInTheDocument();
  expect(screen.queryByText(/\d ad\./)).not.toBeInTheDocument();
  expect(screen.queryByText(/null/)).not.toBeInTheDocument();
  delete window.matchMedia;
});
