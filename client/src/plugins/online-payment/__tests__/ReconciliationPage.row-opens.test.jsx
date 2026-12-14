// specs/accounting/reconciliation-row-opens-fiche.md rules 10-12 — every row of the Rapprochement table opens what the server names in
// `reservation.opens` (click, Enter), a button inside the row does its own action and never navigates, a row with no target is inert, the
// « N° » column shows the server's `number` (or « — »), and « Ouvrir la fiche » is gone. Fictional data only.
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

import DialogProvider from '../../../components/DialogProvider';
import ReconciliationPage from '../ReconciliationPage';
import ReconciliationLine from '../ReconciliationLine';
import { item, proposed, done, COUNTS, BULK } from './reconciliationFixtures';

const navigate = vi.fn();
vi.mock('react-router', async (importOriginal) => ({ ...(await importOriginal()), useNavigate: () => navigate }));
vi.mock('../../../services/paymentsApi', () => ({
  __esModule: true, paymentsApi: {
    getReconciliation: vi.fn(),
    readReconciliation: vi.fn(),
    confirmReconciliation: vi.fn(),
    discardReconciliation: vi.fn(),
    undoReconciliation: vi.fn(),
    setReconciliationOutside: vi.fn(),
    getReconciliationCandidates: vi.fn(),
  },
}));
import { paymentsApi } from '../../../services/paymentsApi';

const payload = (items) => ({
  // date-literal-ok: fixture data drawn as given; nothing compares it with today
  lastReadAt: '2026-11-10T08:00:00.000Z', lastError: null, startDate: '2026-10-01', counts: COUNTS, view: 'todo', items, credits: [], filter: null, bulk: BULK,
});
const reservation = (over) => ({ id: 7, clientName: 'Luca Rossi', propertyName: 'Estiva', platform: 'direct', platformDisplay: 'Direct', ...over });
const STAY = done({ key: 'stay', clientHeading: 'Luca Rossi', reservation: reservation({ opens: '/reservations/7', number: '1234567890' }) });
const PASSAGE = item({
  key: 'passage', label: 'Vente hors séjour', clientHeading: 'Charlotte Kieffer',
  reservation: reservation({ id: null, saleKey: 'standalone:1:x', clientName: 'Charlotte Kieffer', opens: '/passages/7', number: '23/12' }),
});
const LOOSE = item({
  key: 'loose', label: 'Vente isolée', clientHeading: '', reservation: reservation({ id: null, saleKey: 'standalone:2:x', clientName: 'Vente isolée', opens: null, number: null }),
});
const renderPage = () => render(<MemoryRouter><DialogProvider><ReconciliationPage /></DialogProvider></MemoryRouter>);
const rowOf = (name) => screen.getByRole('link', { name });

beforeEach(() => { vi.clearAllMocks(); window.innerWidth = 1280; paymentsApi.getReconciliation.mockResolvedValue(payload([STAY, PASSAGE, LOOSE])); });

test('rule 10 — a click on a row navigates to the path the server named, a stay and a passage alike', async () => {
  renderPage();
  fireEvent.click(await screen.findByRole('link', { name: 'Ouvrir Luca Rossi' }));
  expect(navigate).toHaveBeenLastCalledWith('/reservations/7');
  fireEvent.click(rowOf('Ouvrir Charlotte Kieffer'));
  expect(navigate).toHaveBeenLastCalledWith('/passages/7');
});

test('rule 10 — Enter and Space on a focused row open it', async () => {
  renderPage();
  const row = await screen.findByRole('link', { name: 'Ouvrir Charlotte Kieffer' });
  expect(row).toHaveAttribute('tabindex', '0');
  fireEvent.keyDown(row, { key: 'Enter' });
  fireEvent.keyDown(row, { key: ' ' });
  expect(navigate).toHaveBeenCalledTimes(2);
  expect(navigate).toHaveBeenCalledWith('/passages/7');
});

test('rule 10 — a click on « Confirmer » confirms and never opens the fiche', async () => {
  const proposal = proposed({ key: 'prop', clientHeading: 'Luca Rossi', reservation: reservation({ opens: '/reservations/7', number: '1234567890' }) });
  paymentsApi.getReconciliation.mockResolvedValue(payload([proposal]));
  paymentsApi.confirmReconciliation.mockResolvedValue({ ok: true });
  renderPage();
  const row = await screen.findByRole('link', { name: 'Ouvrir Luca Rossi' });
  fireEvent.click(within(row).getByRole('button', { name: 'Confirmer' }));
  await waitFor(() => expect(paymentsApi.confirmReconciliation).toHaveBeenCalled());
  expect(navigate).not.toHaveBeenCalled();
});

test('rule 10 — a click that lands on the actions zone (a disabled button lets it through) never opens the fiche', async () => {
  const proposal = proposed({ key: 'prop', clientHeading: 'Luca Rossi', reservation: reservation({ opens: '/reservations/7', number: '1234567890' }) });
  paymentsApi.getReconciliation.mockResolvedValue(payload([proposal]));
  renderPage();
  const row = await screen.findByRole('link', { name: 'Ouvrir Luca Rossi' });
  fireEvent.click(row.querySelector('[data-row-actions]'));
  expect(navigate).not.toHaveBeenCalled();
});

test('rule 10 — a row with no target is not a link and does not navigate', async () => {
  renderPage();
  await screen.findAllByText('Vente isolée');
  expect(screen.getAllByRole('link')).toHaveLength(2);
  fireEvent.click(screen.getAllByText('Vente isolée')[0]);
  expect(navigate).not.toHaveBeenCalled();
});

test('rule 12 — « N° » is the first column: the server\'s number, « — » when it has none', async () => {
  renderPage();
  await screen.findAllByText('Vente isolée');
  const headers = screen.getAllByRole('columnheader');
  expect(headers[0]).toHaveTextContent('N°');
  expect(within(rowOf('Ouvrir Luca Rossi')).getAllByRole('cell')[0]).toHaveTextContent('1234567890');
  expect(within(rowOf('Ouvrir Charlotte Kieffer')).getAllByRole('cell')[0]).toHaveTextContent('23/12');
  expect(within(screen.getAllByText('Vente isolée')[0].closest('tr')).getAllByRole('cell')[0]).toHaveTextContent('—');
});

test('rule 11 — « Ouvrir la fiche » is no longer drawn on any row', async () => {
  paymentsApi.getReconciliation.mockResolvedValue(payload([STAY, { ...PASSAGE, isGap: true }]));
  renderPage();
  await screen.findByRole('link', { name: 'Ouvrir Luca Rossi' });
  expect(screen.queryByRole('button', { name: 'Ouvrir la fiche' })).toBeNull();
});

test('rule 10 — a line given no `onOpen` (the fiche\'s own card) is inert, and one given it opens `opens` with the number leading its title (rule 12)', () => {
  const noop = vi.fn();
  const { unmount } = render(<ReconciliationLine item={PASSAGE} showReservation onConfirm={noop} onDiscard={noop} onUndo={noop} />);
  expect(screen.queryByRole('link')).toBeNull();
  unmount();
  render(<ReconciliationLine item={PASSAGE} showReservation onOpen={navigate} onConfirm={noop} onDiscard={noop} onUndo={noop} />);
  const card = screen.getByRole('link', { name: 'Ouvrir Charlotte Kieffer' });
  expect(card).toHaveTextContent(/^23\/12 · Charlotte Kieffer · Vente hors séjour/);
  fireEvent.click(card);
  expect(navigate).toHaveBeenCalledWith('/passages/7');
});
