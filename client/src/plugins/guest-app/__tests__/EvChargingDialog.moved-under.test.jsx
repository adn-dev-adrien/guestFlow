// specs/guest-app/guest-app-ev-charging.md rules 6a, 11, 13c, 13d, 13e — what moves while the « Prise VE » dialog is open: the session ends, another device
// changes the payer, the change is still under way. An answer about something gone is never sent as another one.
import React from 'react';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import guestAppApi from '../guestAppApi';
import EvChargingDialog from '../EvChargingDialog';
import {
  anna, jean, payerOf, renderWith, session, view,
} from './evChargingFixtures';

vi.mock('../guestAppApi', () => ({ default: { getEvCharging: vi.fn(), setEvPayer: vi.fn() } }));

const onClose = vi.fn();
const radio = (name) => screen.getByRole('radio', { name });
const poll = (next) => {
  guestAppApi.getEvCharging.mockResolvedValue(next);
  return act(async () => { await vi.advanceTimersByTimeAsync(30000); });
};
const openOnJean = async (props = {}) => {
  guestAppApi.getEvCharging.mockResolvedValue(view({ payer: payerOf(jean), session }));
  renderWith(<EvChargingDialog open onClose={onClose} {...props} />);
  await screen.findByRole('radiogroup', { name: 'Qui paie la recharge ?' });
};

beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => vi.useRealTimers());

it.each([
  ['the session ends', { payer: payerOf(jean), session: null }, /^La recharge est terminée/, /^Jean Martin/],
  ['another session starts', { payer: payerOf(jean), session: { ...session, since: 'y' } }, /^Une autre recharge a commencé/, /^Jean Martin/],
  ['another device moves the payer', { payer: payerOf(anna), session }, /^Le payeur a changé entre-temps/, /^Anna Roche/],
])('rule 13e — %s: the answer is dropped, said, and nothing can be submitted before a new choice', async (_, over, notice, current) => {
  await openOnJean();
  await userEvent.click(radio(/^Votre véhicule/));
  await userEvent.click(radio(/^Depuis le branchement/));
  await poll(view(over));
  expect(screen.getByText(notice)).toBeInTheDocument();
  expect(radio(current)).toBeChecked();
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  await userEvent.click(radio(/^Votre véhicule/));
  expect(screen.queryByText(notice)).toBeNull();
  expect(guestAppApi.setEvPayer).not.toHaveBeenCalled();
});

it('from a fiche too, the preselected stay is not billed on an unanswered question that left', async () => {
  await openOnJean({ reservationId: '8' });
  expect(radio(/^Anna Roche/)).toBeChecked();
  await poll(view({ payer: payerOf(jean), session: null }));
  expect(radio(/^Jean Martin/)).toBeChecked();
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
});

it('an unchanged poll keeps the answer', async () => {
  await openOnJean();
  await userEvent.click(radio(/^Anna Roche/));
  await userEvent.click(radio(/^Depuis le branchement/));
  await poll(view({ payer: payerOf(jean, { energyLabel: '12,9 kWh' }), session }));
  expect(radio(/^Depuis le branchement/)).toBeChecked();
  expect(screen.getByRole('button', { name: 'Facturer à Anna Roche' })).toBeEnabled();
});

it('the dialog cannot be left while the change is under way: a flagged close is always read', async () => {
  let answer;
  guestAppApi.setEvPayer.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  await openOnJean();
  await userEvent.click(radio(/^Votre véhicule/));
  await userEvent.click(radio(/^À partir de maintenant/));
  await userEvent.click(screen.getByRole('button', { name: 'Arrêter la facturation' }));
  await userEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  await userEvent.keyboard('{Escape}');
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => { answer({ billed: false, flag: 'sale-refused', message: 'Recharge arrêtée', notes: ['ligne à saisir à la main'] }); });
  await waitFor(() => expect(screen.getByText('Recharge arrêtée · ligne à saisir à la main')).toBeInTheDocument());
  await userEvent.click(screen.getByRole('button', { name: 'Fermer' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});
