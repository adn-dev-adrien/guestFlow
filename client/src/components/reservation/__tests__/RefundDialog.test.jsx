import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RefundDialog from '../RefundDialog';
import { localIsoToday } from '../../../utils/isoDay';
import { vi } from 'vitest';
import { withCaps, answer, echoPreview } from './refundDialogFake';

vi.mock('../../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { previewReservationRefund: vi.fn() } }));
import { reservationsApi } from '../../../services/reservationsApi';

// specs/payments/reservation-refunds.md §6 — la fenêtre « Nouveau remboursement » : sélection des lignes
// facturées, ligne libre, date + moyen, et remontée inline de l'erreur serveur.

const LINES = [
  { key: 'accommodation', label: 'Hébergement', bucket: 'accommodation', quantity: null, unitPrice: null, billedTtc: 380, refundedTtc: 0, refundableTtc: 380, vatRate: 10 },
  { key: 'opt:7', label: 'Petit-déjeuner', bucket: 'options', quantity: 6, unitPrice: 12, billedTtc: 72, refundedTtc: 12, refundableTtc: 60, vatRate: 10 },
  // specs/payments/reservation-refunds.md §3.5 — la taxe de séjour se rembourse à la nuit.
  { key: 'touristTax', label: 'Taxe de séjour', bucket: 'touristTax', quantity: 3, unitPrice: 4.4, unitLabel: 'nuit', billedTtc: 13.2, refundedTtc: 0, refundableTtc: 13.2, vatRate: 0 },
];

const todayIso = () => localIsoToday();

const preview = reservationsApi.previewReservationRefund;
beforeEach(() => {
  vi.clearAllMocks();
  preview.mockImplementation(echoPreview(LINES));
});
const SAVE = { name: 'Enregistrer le remboursement' };
const ready = () => waitFor(() => expect(screen.getByRole('button', SAVE)).toBeEnabled());

function renderDialog(props = {}) {
  const onSubmit = props.onSubmit || vi.fn();
  render(
    <RefundDialog
      open
      onClose={props.onClose || vi.fn()}
      reservationId={7}
      refundableLines={withCaps(props.refundableLines || LINES)}
      onSubmit={onSubmit}
    />,
  );
  return onSubmit;
}

test('les lignes facturées listent le montant facturé et ce qui a déjà été remboursé', () => {
  renderDialog();
  expect(screen.getByText('Petit-déjeuner')).toBeInTheDocument();
  expect(screen.getByText(/Facturé 72,00 € · déjà remboursé 12,00 €/)).toBeInTheDocument();
  expect(screen.getByText('Facturé 380,00 €')).toBeInTheDocument();
});

test('cocher une ligne pré-remplit tout le remboursable et alimente le total', async () => {
  const user = userEvent.setup();
  renderDialog();
  await user.click(screen.getAllByRole('checkbox')[1]); // Petit-déjeuner
  expect(screen.getByLabelText('Montant')).toHaveValue('60,00');
  expect(await screen.findByText('− 60,00 €')).toBeInTheDocument();
  expect(preview).toHaveBeenLastCalledWith(7, expect.objectContaining({ method: 'transfer', lines: [{ key: 'opt:7', amountTtc: 60 }] }));
});

test('le cas déclencheur : 2 petits-déjeuners rendus par virement', async () => {
  const user = userEvent.setup();
  const onSubmit = renderDialog();

  await user.click(screen.getAllByRole('checkbox')[1]);
  const amount = screen.getByLabelText('Montant');
  await user.clear(amount);
  await user.type(amount, '24');
  await user.type(screen.getByLabelText('Motif (optionnel)'), 'Départ anticipé');
  await ready();
  await user.click(screen.getByRole('button', SAVE));

  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  const payload = onSubmit.mock.calls[0][0];
  expect(payload.method).toBe('transfer');
  expect(payload.refundDate).toBe(todayIso());
  expect(payload.reason).toBe('Départ anticipé');
  expect(payload.lines).toEqual([expect.objectContaining({ key: 'opt:7', amountTtc: 24 })]);
});

test('une ligne libre part avec son libellé, sa catégorie et son montant', async () => {
  const user = userEvent.setup();
  const onSubmit = renderDialog();

  await user.click(screen.getByRole('button', { name: '+ Ajouter une ligne libre' }));
  await user.type(screen.getByLabelText('Libellé'), 'Geste commercial');
  await user.type(screen.getByLabelText('Montant'), '15');
  await ready();
  await user.click(screen.getByRole('button', SAVE));

  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  expect(onSubmit.mock.calls[0][0].lines).toEqual([
    { label: 'Geste commercial', bucket: 'options', amountTtc: 15 },
  ]);
});

test('un montant au-dessus du plafond de la ligne : le serveur le refuse, la ligne est en erreur et l’enregistrement bloqué', async () => {
  const user = userEvent.setup();
  preview.mockResolvedValue(answer([['opt:7', 90, null, true]], { refusal: { tone: 'error', code: 'REFUND_EXCEEDS_LINE', text: 'Petit-déjeuner : dépasse le remboursable de 30,00 €.' } }));
  renderDialog();
  await user.click(screen.getAllByRole('checkbox')[1]);
  const amount = screen.getByLabelText('Montant');
  await user.clear(amount);
  await user.type(amount, '90');

  expect(screen.getByText('Max 60,00 €')).toBeInTheDocument();
  expect(await screen.findByRole('alert')).toHaveTextContent('Petit-déjeuner : dépasse le remboursable de 30,00 €.');
  expect(amount).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByRole('button', SAVE)).toBeDisabled();
});

test('l’enregistrement reste bloqué tant que la réponse du serveur n’est pas arrivée', async () => {
  const user = userEvent.setup();
  let release;
  preview.mockImplementation(() => new Promise((resolve) => { release = () => resolve(answer([['opt:7', 60]])); }));
  renderDialog();
  await user.click(screen.getAllByRole('checkbox')[1]);
  expect(screen.getByRole('button', SAVE)).toBeDisabled();
  await waitFor(() => expect(preview).toHaveBeenCalled());
  release();
  await ready();
});

test('rien de coché → le bouton reste désactivé', () => {
  renderDialog();
  expect(screen.getByRole('button', { name: 'Enregistrer le remboursement' })).toBeDisabled();
});

test('un dépassement de l’encaissé annoncé par le serveur bloque le virement (règle 50, D10)', async () => {
  const user = userEvent.setup();
  preview.mockResolvedValue(answer([['opt:7', 60]], { refusal: { tone: 'error', code: 'REFUND_EXCEEDS_COLLECTED', text: 'Dépasse l’encaissé de 10,00 €.' } }));
  renderDialog();
  await user.click(screen.getAllByRole('checkbox')[1]);

  expect(await screen.findByRole('alert')).toHaveTextContent('Dépasse l’encaissé de 10,00 €.');
  expect(screen.getByRole('button', SAVE)).toBeDisabled();
});

test('en caisse interne, hors comptabilité, le dépassement annoncé reste un avertissement', async () => {
  const user = userEvent.setup();
  preview.mockResolvedValue(answer([['opt:7', 60]], { refusal: { tone: 'warning', code: 'REFUND_ABOVE_COLLECTED_OFF_BOOKS', text: 'Dépasse l’encaissé de 10,00 €.' } }));
  renderDialog();
  await user.click(screen.getAllByRole('checkbox')[1]);
  await user.click(screen.getByRole('radio', { name: /Caisse interne/ }));

  expect(await screen.findByRole('status')).toHaveTextContent('Dépasse l’encaissé de 10,00 €.');
  await ready();
  expect(preview).toHaveBeenLastCalledWith(7, expect.objectContaining({ method: 'internal' }));
});

test('un calcul en échec le dit, propose de réessayer et laisse l’enregistrement bloqué', async () => {
  const user = userEvent.setup();
  preview.mockRejectedValueOnce(new Error('Calcul impossible.'));
  renderDialog();
  await user.click(screen.getAllByRole('checkbox')[1]);
  expect(await screen.findByText('Calcul impossible.')).toBeInTheDocument();
  expect(screen.getByRole('button', SAVE)).toBeDisabled();
  await user.click(screen.getByRole('button', { name: /Réessayer/ }));
  await ready();
});

test('une erreur serveur s’affiche dans la fenêtre, qui reste ouverte', async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  const onSubmit = vi.fn().mockRejectedValue(new Error('Le total remboursé dépasserait le montant du séjour (480,00 €)'));
  renderDialog({ onSubmit, onClose });

  await user.click(screen.getAllByRole('checkbox')[1]);
  await ready();
  await user.click(screen.getByRole('button', SAVE));

  expect(await screen.findByText('Le total remboursé dépasserait le montant du séjour (480,00 €)')).toBeInTheDocument();
  expect(onClose).not.toHaveBeenCalled();
});

test('la date ne peut pas être choisie dans le futur', () => {
  renderDialog();
  expect(screen.getByLabelText('Date du remboursement')).toHaveAttribute('max', todayIso());
});

test('la taxe de séjour annonce son unité et se rembourse par nuit', async () => {
  const user = userEvent.setup();
  const onSubmit = renderDialog();

  expect(screen.getByText(/Facturé 13,20 € · 3 nuits à 4,40 €/)).toBeInTheDocument();

  await user.click(screen.getAllByRole('checkbox')[2]); // Taxe de séjour → 3 nuits pré-remplies
  const stepper = await screen.findByRole('button', { name: /Diminuer/ });
  await user.click(stepper); // 3 → 2 nuits
  await user.click(stepper); // 2 → 1 nuit
  // Le pas du sélecteur part au serveur en quantité ; le montant affiché est celui de sa réponse.
  await waitFor(() => expect(preview).toHaveBeenLastCalledWith(7, expect.objectContaining({ lines: [{ key: 'touristTax', quantity: 1 }] })));
  await waitFor(() => expect(screen.getByLabelText('Montant')).toHaveValue('4,40'));
  await ready();
  await user.click(screen.getByRole('button', SAVE));

  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  expect(onSubmit.mock.calls[0][0].lines).toEqual([{ key: 'touristTax', quantity: 1 }]);
});

// specs/payments/reservation-refunds.md rule 34 — le trop-perçu calculé par le serveur : la fenêtre de remboursement pré-remplie sur ce montant.
test('rule 34 — la fenêtre ouverte sur un trop-perçu porte une ligne libre « Trop-perçu » à ce montant', () => {
  render(<RefundDialog open onClose={vi.fn()} reservationId={7} refundableLines={[]} overpaymentTtc={133.2} onSubmit={vi.fn()} />);
  expect(screen.getByDisplayValue('Trop-perçu')).toBeInTheDocument();
  expect(screen.getByDisplayValue('133,20')).toBeInTheDocument();
});

test('rule 34 — ouverte sans trop-perçu, la fenêtre n’a aucune ligne libre', () => {
  render(<RefundDialog open onClose={vi.fn()} reservationId={7} refundableLines={[]} onSubmit={vi.fn()} />);
  expect(screen.queryByDisplayValue('Trop-perçu')).not.toBeInTheDocument();
});

test('rule 34 — le moyen par défaut est le virement ; un trop-perçu pris « caisse interne » ouvre sur ce moyen, modifiable (2026-10-29)', async () => {
  const props = { open: true, onClose: vi.fn(), reservationId: 7, refundableLines: [], overpaymentTtc: 21, onSubmit: vi.fn() };
  const { unmount } = render(<RefundDialog {...props} />);
  expect(screen.getByRole('radio', { name: /Virement/ })).toBeChecked();
  unmount();
  render(<RefundDialog {...props} defaultMethod="internal" />);
  expect(screen.getByRole('radio', { name: /Caisse interne/ })).toBeChecked();
  await userEvent.click(screen.getByRole('radio', { name: /Virement/ }));
  expect(screen.getByRole('radio', { name: /Virement/ })).toBeChecked();
});

// specs/payments/reservation-refunds.md rule 35 — le trop-perçu réparti par poste par le serveur : la fenêtre de remboursement ouvre une ligne par poste.
const TAX_ONLY = [{ bucket: 'touristTax', label: 'Taxe de séjour', amountTtc: 14.4, collectedTtc: 21.6, dueTtc: 7.2 }];

test('rule 35 — un trop-perçu venu de la taxe s’ouvre sur une ligne « Taxe de séjour », pas « Hébergement »', async () => {
  const onSubmit = vi.fn().mockResolvedValue();
  render(<RefundDialog open onClose={vi.fn()} reservationId={7} refundableLines={[]} overpaymentTtc={14.4} overpaymentLines={TAX_ONLY} onSubmit={onSubmit} />);
  expect(screen.getByText('Taxe de séjour')).toBeInTheDocument();
  expect(screen.queryByText('Hébergement')).not.toBeInTheDocument();
  await ready();
  await userEvent.click(screen.getByRole('button', SAVE));
  expect(onSubmit.mock.calls[0][0].lines).toEqual([{ label: 'Trop-perçu', bucket: 'touristTax', amountTtc: 14.4 }]);
});

test('rule 35 — plusieurs postes en excès : une ligne chacun', () => {
  render(
    <RefundDialog
      open
      onClose={vi.fn()}
      reservationId={7}
      refundableLines={[]}
            overpaymentTtc={50}
      overpaymentLines={[
        { bucket: 'options', label: 'Prestations complémentaires', amountTtc: 40, collectedTtc: 60, dueTtc: 20 },
        { bucket: 'touristTax', label: 'Taxe de séjour', amountTtc: 10, collectedTtc: 15, dueTtc: 5 },
      ]}
      onSubmit={vi.fn()}
    />,
  );
  expect(screen.getAllByDisplayValue('Trop-perçu')).toHaveLength(2);
  expect(screen.getByDisplayValue('40,00')).toBeInTheDocument();
  expect(screen.getByDisplayValue('10,00')).toBeInTheDocument();
});

// specs/payments/reservation-refunds.md rule 44 — a dialog already opened on the trop-perçu does not warn.
test('rule 44 — no warning without an open trop-perçu, nor when the dialog is opened on it', () => {
  const { rerender } = render(<RefundDialog open onClose={vi.fn()} reservationId={7} refundableLines={withCaps(LINES)} onUseOverpayment={vi.fn()} onSubmit={vi.fn()} />);
  expect(screen.queryByText(/est ouvert/)).not.toBeInTheDocument();
  rerender(<RefundDialog open onClose={vi.fn()} reservationId={7} refundableLines={withCaps(LINES)} overpaymentTtc={176.3} openOverpaymentTtc={176.3} onUseOverpayment={vi.fn()} onSubmit={vi.fn()} />);
  expect(screen.queryByText(/est ouvert/)).not.toBeInTheDocument();
});
