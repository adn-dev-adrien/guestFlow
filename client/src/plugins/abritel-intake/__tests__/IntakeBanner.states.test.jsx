// specs/platforms/abritel-mail-intake.md rule 8 — applied, proposal, unverified sender, error, nothing.
import React from 'react';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import IntakeBanner from '../IntakeBanner';

const api = vi.hoisted(() => ({ getAbritelIntakeForReservation: vi.fn(), applyAbritelIntake: vi.fn(), dismissAbritelIntake: vi.fn() }));
vi.mock('../../sdk', async () => ({
  api,
  IntakeBanner: (await vi.importActual('../../../components/IntakeBanner')).default,
}));

const BASE = { id: 1, receivedLabel: '29/12', bookingNumber: 'HA-ABC123', error: null, reason: null };
const show = (intake) => {
  api.getAbritelIntakeForReservation.mockResolvedValue({ intake: { ...BASE, ...intake } });
  const onReservationChanged = vi.fn();
  render(<IntakeBanner reservationId={5} onReservationChanged={onReservationChanged} />);
  return onReservationChanged;
};

test('applied', async () => {
  show({ status: 'applied' });
  expect(await screen.findByText(/Rempli depuis l’e-mail Abritel du 29\/12/)).toBeInTheDocument();
});

test('proposed: « Appliquer » writes', async () => {
  api.applyAbritelIntake.mockResolvedValue({ status: 'applied' });
  const changed = show({ status: 'proposed' });
  await userEvent.click(await screen.findByRole('button', { name: 'Appliquer' }));
  expect(api.applyAbritelIntake).toHaveBeenCalledWith(1);
  expect(changed).toHaveBeenCalled();
});

test('« Ignorer » never reloads the fiche: unsaved edits stay', async () => {
  api.dismissAbritelIntake.mockResolvedValue({ ok: true });
  const changed = show({ status: 'proposed' });
  await userEvent.click(await screen.findByRole('button', { name: 'Ignorer' }));
  expect(api.dismissAbritelIntake).toHaveBeenCalledWith(1);
  expect(changed).not.toHaveBeenCalled();
});

test('applied without an address says so', async () => {
  show({ status: 'applied', emailMissing: true });
  expect(await screen.findByText(/E-mail du voyageur absent du mail/)).toBeInTheDocument();
});

test('an unverified sender shows why', async () => {
  show({ status: 'proposed', senderUnverified: true, senderIssue: { title: 'Signature invalide', text: 'Le mail a pu être imité.' } });
  expect(await screen.findByText('Le mail a pu être imité.')).toBeInTheDocument();
});

test('error', async () => {
  show({ status: 'error', error: 'La commission ne retombe pas sur celle d’Abritel' });
  expect(await screen.findByText(/n’a pas pu être appliqué : La commission/)).toBeInTheDocument();
});

test('pending renders nothing', async () => {
  show({ status: 'pending' });
  await act(() => api.getAbritelIntakeForReservation.mock.results.at(-1).value);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
