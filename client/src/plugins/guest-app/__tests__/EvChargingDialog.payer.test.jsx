// specs/guest-app/guest-app-ev-charging.md rules 4, 7, 11, 13c-13d — the « Prise VE » dialog: one radio list, the « à partir de quand » question,
// a silent house, a flagged close, the fiche's preselection, the unsaved fiche, and reads that must not undo what the operator picked.
import React from 'react';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import guestAppApi from '../guestAppApi';
import EvChargingDialog from '../EvChargingDialog';
import {
  anna, jean, payerOf, renderWith, session, SILENT, view,
} from './evChargingFixtures';

vi.mock('../guestAppApi', () => ({ default: { getEvCharging: vi.fn(), setEvPayer: vi.fn() } }));

const onClose = vi.fn();
const onChanged = vi.fn();
const open = (props = {}) => renderWith(<EvChargingDialog open onClose={onClose} onChanged={onChanged} {...props} />);
const radio = (name) => screen.getByRole('radio', { name });
const loaded = () => screen.findByRole('radiogroup', { name: 'Qui paie la recharge ?' });
const submit = (name) => screen.getByRole('button', { name });

beforeEach(() => {
  vi.clearAllMocks();
  guestAppApi.setEvPayer.mockResolvedValue({ billed: false, notes: [], summary: null, message: null });
});
afterEach(() => vi.useRealTimers());

it('nobody billed: « Votre véhicule » is selected, nothing to submit, then the submit names the guest and sends a plain switch', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view());
  open();
  await loaded();
  expect(radio(/^Votre véhicule/)).toBeChecked();
  expect(submit('Enregistrer')).toBeDisabled();
  expect(screen.getByText('En charge · 7,2 kW · 0,35 € le kWh')).toBeInTheDocument();
  await userEvent.click(radio(/^Jean Martin/));
  expect(screen.queryByRole('radiogroup', { name: 'À partir de quand ?' })).toBeNull();
  await userEvent.click(submit('Facturer à Jean Martin'));
  expect(guestAppApi.setEvPayer).toHaveBeenCalledWith(7, { fromSession: false, expectedPayerId: null });
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(onChanged).toHaveBeenCalled();
  expect(await screen.findByText('La recharge est facturée à Jean Martin')).toBeInTheDocument();
});

it('the current payer is selected with its figures; « Arrêter la facturation » towards the owner toasts the server’s message', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view({ payer: payerOf(jean) }));
  guestAppApi.setEvPayer.mockResolvedValue({ billed: true, notes: [], message: 'Facturé · 12,3 kWh · 4,31 €' });
  open();
  await loaded();
  expect(radio(/^Jean Martin/)).toBeChecked();
  expect(screen.getByText('Le Gîte · 12,3 kWh · 4,31 €')).toBeInTheDocument();
  await userEvent.click(radio(/^Votre véhicule/));
  await userEvent.click(submit('Arrêter la facturation'));
  expect(guestAppApi.setEvPayer).toHaveBeenCalledWith(null, { fromSession: false, expectedPayerId: 7 });
  expect(await screen.findByText('Facturé · 12,3 kWh · 4,31 €')).toBeInTheDocument();
});

it.each([
  [/^Depuis le branchement, 18 h 42/, true],
  [/^À partir de maintenant/, false],
])('a session that can be taken back asks « à partir de quand », nothing preselected: %s sends fromSession %s', async (answer, fromSession) => {
  guestAppApi.getEvCharging.mockResolvedValue(view({ payer: payerOf(jean), session }));
  open();
  await loaded();
  expect(screen.queryByRole('radiogroup', { name: 'À partir de quand ?' })).toBeNull();
  await userEvent.click(radio(/^Anna Roche/));
  expect(radio(/^Depuis le branchement/)).not.toBeChecked();
  expect(radio(/^À partir de maintenant/)).not.toBeChecked();
  expect(screen.getByText('Jean Martin garde ses 12,3 kWh · 4,31 €')).toBeInTheDocument();
  expect(screen.getByText('Jean Martin ne paie rien à partir de là')).toBeInTheDocument();
  expect(submit('Facturer à Anna Roche')).toBeDisabled();
  await userEvent.click(radio(answer));
  await userEvent.click(submit('Facturer à Anna Roche'));
  expect(guestAppApi.setEvPayer).toHaveBeenCalledWith(8, { fromSession, expectedPayerId: 7 });
});

it('picking another payer again forgets the answer, and going back to the current one removes the question', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view({ payer: payerOf(jean), session }));
  open();
  await loaded();
  await userEvent.click(radio(/^Anna Roche/));
  await userEvent.click(radio(/^À partir de maintenant/));
  await userEvent.click(radio(/^Votre véhicule/));
  expect(radio(/^À partir de maintenant/)).not.toBeChecked();
  await userEvent.click(radio(/^Jean Martin/));
  expect(screen.queryByRole('radiogroup', { name: 'À partir de quand ?' })).toBeNull();
  expect(submit('Enregistrer')).toBeDisabled();
});

it('a session that cannot be moved asks nothing', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view({ payer: payerOf(jean), session: { ...session, movable: false } }));
  open();
  await loaded();
  await userEvent.click(radio(/^Anna Roche/));
  expect(screen.queryByRole('radiogroup', { name: 'À partir de quand ?' })).toBeNull();
  await userEvent.click(submit('Facturer à Anna Roche'));
  expect(guestAppApi.setEvPayer).toHaveBeenCalledWith(8, { fromSession: false, expectedPayerId: 7 });
});

it('a payer whose dates are past stays listed as the current one', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view({ payer: payerOf(jean), candidates: [anna] }));
  open();
  await loaded();
  expect(radio(/^Jean Martin/)).toBeChecked();
});

it('silent house: the server’s refusal, and only « Votre véhicule » and the current payer', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view({ payer: payerOf(jean), refusal: SILENT }));
  open({ reservationId: '8' });
  await loaded();
  expect(screen.getByText(SILENT.message)).toBeInTheDocument();
  expect(screen.getAllByRole('radio')).toHaveLength(2);
  expect(screen.queryByRole('radio', { name: /Anna Roche/ })).toBeNull();
  expect(radio(/^Jean Martin/)).toBeChecked();
  await userEvent.click(radio(/^Votre véhicule/));
  await userEvent.click(submit('Arrêter la facturation'));
  expect(guestAppApi.setEvPayer).toHaveBeenCalledWith(null, { fromSession: false, expectedPayerId: 7 });
});

it('a flagged close stays in the dialog with the server’s sentences and only « Fermer »', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view({ payer: payerOf(jean) }));
  guestAppApi.setEvPayer.mockResolvedValue({
    billed: false, flag: 'meter-reset', notes: ['Compteur incohérent : ligne à saisir à la main'], message: 'Recharge arrêtée',
  });
  open();
  await loaded();
  await userEvent.click(radio(/^Votre véhicule/));
  await userEvent.click(submit('Arrêter la facturation'));
  expect(await screen.findByText('Recharge arrêtée · Compteur incohérent : ligne à saisir à la main')).toBeInTheDocument();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  expect(onChanged).toHaveBeenCalled();
  await userEvent.click(submit('Fermer'));
  expect(onClose).toHaveBeenCalled();
});

it('a refused change stays in the dialog as an alert, and reads again', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view());
  guestAppApi.setEvPayer.mockRejectedValue(new Error('Ce séjour n’est pas en cours.'));
  open();
  await loaded();
  await userEvent.click(radio(/^Jean Martin/));
  await userEvent.click(submit('Facturer à Jean Martin'));
  expect(await screen.findByText('Ce séjour n’est pas en cours.')).toBeInTheDocument();
  expect(onClose).not.toHaveBeenCalled();
  expect(onChanged).not.toHaveBeenCalled();
  expect(guestAppApi.getEvCharging).toHaveBeenCalledTimes(2);
});

it('from a fiche, its stay is preselected and can be billed at once', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view());
  open({ reservationId: '8' });
  await loaded();
  expect(radio(/^Anna Roche/)).toBeChecked();
  expect(submit('Facturer à Anna Roche')).toBeEnabled();
});

it('an unsaved fiche holds the change and says why', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view());
  open({ reservationId: '8', heldReason: 'Enregistrer d’abord les modifications.' });
  await loaded();
  expect(screen.getByText('Enregistrer d’abord les modifications.')).toBeInTheDocument();
  expect(submit('Facturer à Anna Roche')).toBeDisabled();
});

it('a poll keeps what the operator picked; a picked stay that leaves the list cannot be submitted', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  guestAppApi.getEvCharging.mockResolvedValue(view());
  open();
  await loaded();
  await userEvent.click(radio(/^Anna Roche/));
  await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
  expect(guestAppApi.getEvCharging).toHaveBeenCalledTimes(2);
  expect(radio(/^Anna Roche/)).toBeChecked();
  guestAppApi.getEvCharging.mockResolvedValue(view({ candidates: [jean] }));
  await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
  expect(screen.getByText('Ce séjour n’est plus proposé : choisir à nouveau.')).toBeInTheDocument();
  expect(submit('Enregistrer')).toBeDisabled();
});

it('a slower, older read never lands over a newer one', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let late;
  guestAppApi.getEvCharging.mockReturnValueOnce(new Promise((resolve) => { late = resolve; }));
  guestAppApi.getEvCharging.mockResolvedValue(view({ payer: payerOf(anna) }));
  open();
  await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
  await loaded();
  await act(async () => { late(view({ payer: payerOf(jean) })); });
  expect(radio(/^Anna Roche/)).toBeChecked();
});

it('a failed first read offers a retry; a socket that is not set up only says where', async () => {
  guestAppApi.getEvCharging.mockRejectedValueOnce(new Error('réseau'));
  guestAppApi.getEvCharging.mockResolvedValue(view({ configured: false, candidates: [] }));
  open();
  await userEvent.click(await screen.findByRole('button', { name: 'Réessayer' }));
  expect(await screen.findByText(/Aucune prise de recharge n’est choisie/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
});
