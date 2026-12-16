// server-test-isolation.md rule 11 — a « nothing shown » check first waits for the answer that could show it.
/**
 * specs/accounting/reconciliation-assisted-matching.md rules 24–26, 29 — the penalty dialog: amount, motif, date, the
 * before / after choice only when the server needs it, the server's figures and refusals, nothing computed here.
 */
import React from 'react';
import { vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import DialogProvider from '../../DialogProvider';

vi.mock('../../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { listPlatformPenalties: vi.fn(), previewPlatformPenalty: vi.fn(), declarePlatformPenalty: vi.fn() } }));
import { reservationsApi } from '../../../services/reservationsApi';
import PlatformPenaltyDialog from '../PlatformPenaltyDialog';

const FIGURES = { before: { payout: 570.02, commission: 229.98, netReceived: 570.02 }, after: { payout: 610.02, commission: 189.98, netReceived: 570.02 } };
const preview = (over = {}) => ({ valid: true, needsChoice: false, warnings: [], errors: [], ...FIGURES, ...over });
const renderDialog = (props = {}) => render(
  <DialogProvider><PlatformPenaltyDialog open onClose={vi.fn()} reservationId={7} source="fiche" onDone={vi.fn()} {...props} /></DialogProvider>,
);

beforeEach(() => {
  vi.clearAllMocks();
  reservationsApi.listPlatformPenalties.mockResolvedValue({ items: [], suggestions: ['Frais de relogement', 'Non-conformité'] });
  reservationsApi.previewPlatformPenalty.mockResolvedValue(preview());
});

test('rule 24 — opened from a reconciliation gap, the amount is prefilled and the choice is not asked', async () => {
  renderDialog({ source: 'reconciliation', initialAmount: 40 });
  expect(screen.getByLabelText('Montant (€)').value).toBe('40');
  await waitFor(() => expect(reservationsApi.previewPlatformPenalty).toHaveBeenCalled());
  expect(await screen.findByText(/^Commission /)).toBeInTheDocument();
  expect(screen.queryByText(/le montant du relevé/)).toBeNull();
});

test('rule 25 — the before / after choice shows only when the server asks, with the server\'s figures', async () => {
  reservationsApi.previewPlatformPenalty.mockResolvedValue(preview({ valid: false, needsChoice: true, errors: [{ code: 'INVALID_PENALTY', field: 'payoutIncludesPenalty', message: 'Indiquer…' }] }));
  renderDialog({ initialAmount: 40 });
  expect(await screen.findByText('le montant du relevé, avant pénalité')).toBeTruthy();
  expect(screen.getByText('le montant reçu sur le compte, pénalité déjà déduite')).toBeTruthy();
  expect(screen.getByText(/Commission 229,98 € → 189,98 €/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Enregistrer' }).disabled).toBe(true);
});

test('rule 25 — choosing « reçu sur le compte » re-previews with payoutIncludesPenalty', async () => {
  reservationsApi.previewPlatformPenalty.mockResolvedValue(preview({ needsChoice: true }));
  renderDialog({ initialAmount: 40 });
  fireEvent.click(await screen.findByLabelText('le montant reçu sur le compte, pénalité déjà déduite'));
  await waitFor(() => expect(reservationsApi.previewPlatformPenalty).toHaveBeenLastCalledWith(7, expect.objectContaining({ payoutIncludesPenalty: true, source: 'fiche' })));
});

test('rule 26 — a refusal of the server is worded under its field and keeps the button disabled', async () => {
  reservationsApi.previewPlatformPenalty.mockResolvedValue(preview({ valid: false, errors: [{ code: 'PENALTY_EXCEEDS_PAYOUT', field: 'amount', message: 'Les pénalités dépassent le versement de la plateforme (610,02 €).' }] }));
  renderDialog({ source: 'reconciliation', initialAmount: 900 });
  expect(await screen.findByText(/dépassent le versement/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Enregistrer' }).disabled).toBe(true);
});

test('rule 29 — the warning about an already transmitted month is shown before saving', async () => {
  reservationsApi.previewPlatformPenalty.mockResolvedValue(preview({ warnings: ['L’écriture de juin change : si juin est déjà transmis, prévenir le comptable.'] }));
  renderDialog({ source: 'reconciliation', initialAmount: 40 });
  expect(await screen.findByText(/L’écriture de juin change/)).toBeTruthy();
});

test('rule 24 — motif suggestions come from the server; « Enregistrer » sends the typed body and reports', async () => {
  reservationsApi.declarePlatformPenalty.mockResolvedValue({ item: { id: 1 } });
  const onDone = vi.fn();
  const onClose = vi.fn();
  renderDialog({ source: 'reconciliation', initialAmount: 40, onDone, onClose });
  const reason = screen.getByLabelText('Motif');
  fireEvent.mouseDown(reason);
  expect(await screen.findByText('Frais de relogement')).toBeTruthy();
  fireEvent.change(reason, { target: { value: 'Frais de relogement' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' }).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(reservationsApi.declarePlatformPenalty).toHaveBeenCalledWith(7, expect.objectContaining({ amount: 40, reason: 'Frais de relogement', source: 'reconciliation' })));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(onClose).toHaveBeenCalled();
});

test('rule 25 — the choice stays on screen once made, even when the server no longer asks', async () => {
  reservationsApi.previewPlatformPenalty.mockResolvedValueOnce(preview({ needsChoice: true }));
  reservationsApi.previewPlatformPenalty.mockResolvedValue(preview({ needsChoice: false }));
  renderDialog({ initialAmount: 40 });
  fireEvent.click(await screen.findByLabelText('le montant reçu sur le compte, pénalité déjà déduite'));
  await waitFor(() => expect(reservationsApi.previewPlatformPenalty).toHaveBeenCalledTimes(2));
  expect(screen.getByLabelText('le montant reçu sur le compte, pénalité déjà déduite').checked).toBe(true);
});

test('rule 26 — nothing is asked before an amount is typed, and a bad amount is worded without a request', async () => {
  renderDialog({ source: 'reconciliation' });
  await waitFor(() => expect(reservationsApi.listPlatformPenalties).toHaveBeenCalled());
  expect(reservationsApi.previewPlatformPenalty).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Montant (€)'), { target: { value: 'abc' } });
  expect(await screen.findByText(/Montant invalide/)).toBeTruthy();
  expect(reservationsApi.previewPlatformPenalty).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Enregistrer' }).disabled).toBe(true);
});

// Loop t25 verifier (rule 24; plugins-phase-1-sdk rule 54 reading of 2026-11-19) — an amount being typed with its decimal separator last (« 30, ») is that whole amount: the preview is asked
// for it and its figures stay, with no « Montant invalide » and no « — » for that keystroke. Each row waits for the line of its own amount, never a node of the older answer (loop t26 A26-1).
const figuresOf = (amount) => preview({
  before: { payout: 570.02, commission: 229.98, netReceived: 570.02 },
  after: { payout: 570.02, commission: Math.round((229.98 - amount) * 100) / 100, netReceived: 570.02 },
});

test.each([['30,', 30], ['30.', 30], ['100,', 100], ['30,5', 30.5]])('rule 24 — « %s » is %s: asked, figures shown, no refusal', async (typed, amount) => {
  reservationsApi.previewPlatformPenalty.mockImplementation(async (id, body) => figuresOf(body.amount));
  renderDialog({ initialAmount: 3 });
  await screen.findByText(/Commission 229,98 € → 226,98 €/);
  fireEvent.change(screen.getByLabelText('Montant (€)'), { target: { value: typed } });
  expect(screen.queryByText(/Montant invalide/)).toBeNull();
  await waitFor(() => expect(reservationsApi.previewPlatformPenalty).toHaveBeenLastCalledWith(7, expect.objectContaining({ amount })));
  // The line of THE TYPED amount (loop t26 A26-1): the previous answer's line also starts « Commission 229,98 € → » and unmounts when the
  // new answer lands (`key={line}`), so a match on the prefix can catch the older node.
  const after = (Math.round((229.98 - amount) * 100) / 100).toFixed(2).replace('.', ',');
  expect(await screen.findByText(`Commission 229,98 € → ${after} €`)).toBeInTheDocument();
});

// Loop t25 verifier — more than two decimals is refused on the field, as its message says (the server refuses it too:
// platform-penalties.unit.test.js, « deux décimales »), and never asked.
test.each(['30,123', '30.123', '0,001'])('rule 24 — « %s » is refused inline and not asked', async (typed) => {
  reservationsApi.previewPlatformPenalty.mockImplementation(async (id, body) => figuresOf(body.amount));
  renderDialog({ initialAmount: 3 });
  await screen.findByText(/Commission 229,98 € → 226,98 €/);
  const asked = reservationsApi.previewPlatformPenalty.mock.calls.length;
  fireEvent.change(screen.getByLabelText('Montant (€)'), { target: { value: typed } });
  expect(screen.getByText(/Montant invalide : chiffres et virgule, deux décimales au plus/)).toBeInTheDocument();
  await new Promise((resolve) => { setTimeout(resolve, 400); });
  expect(reservationsApi.previewPlatformPenalty.mock.calls.length).toBe(asked);
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
});
