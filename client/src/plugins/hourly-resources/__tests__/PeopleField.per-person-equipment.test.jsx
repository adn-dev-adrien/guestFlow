// specs/resources/per-person-equipment.md rule 24 — the people of a visit move its equipment: the field saves when left and reloads, and the server's refusal
// (« Déjà réglé pour 4 personnes. », « Fixé par le bon : 4 personnes. ») stays under the field with the typed number kept.
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import PeopleField from '../PeopleField';
import { reservationsApi } from '../../../services/reservationsApi';

vi.mock('../../../services/reservationsApi', () => ({ reservationsApi: { setResourceBookingPeople: vi.fn() } }));

beforeEach(() => { vi.clearAllMocks(); });

test('rule 24 — a new party is sent, then the host reloads the visit', async () => {
  reservationsApi.setResourceBookingPeople.mockResolvedValue({ ok: true, people: 6 });
  const onSaved = vi.fn();
  render(<PeopleField bookingId={12} people={4} onSaved={onSaved} />);
  const field = screen.getByLabelText('Personnes');
  fireEvent.change(field, { target: { value: '6' } });
  fireEvent.blur(field);
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(reservationsApi.setResourceBookingPeople).toHaveBeenCalledWith(12, '6');
});

test('rule 24 — « Déjà réglé pour 4 personnes. » is shown on the field and the typed number stays', async () => {
  reservationsApi.setResourceBookingPeople.mockRejectedValue(new Error('Déjà réglé pour 4 personnes.'));
  const onSaved = vi.fn();
  render(<PeopleField bookingId={12} people={4} onSaved={onSaved} />);
  const field = screen.getByLabelText('Personnes');
  fireEvent.change(field, { target: { value: '3' } });
  fireEvent.blur(field);
  expect(await screen.findByText('Déjà réglé pour 4 personnes.')).toBeInTheDocument();
  expect(field).toHaveValue('3');
  expect(field).toBeInvalid();
  expect(onSaved).not.toHaveBeenCalled();
});

test('rule 16 — a voucher\'s locked party answers « Fixé par le bon » on the field', async () => {
  reservationsApi.setResourceBookingPeople.mockRejectedValue(new Error('Fixé par le bon : 4 personnes.'));
  render(<PeopleField bookingId={12} people={4} onSaved={vi.fn()} />);
  const field = screen.getByLabelText('Personnes');
  fireEvent.change(field, { target: { value: '5' } });
  fireEvent.blur(field);
  expect(await screen.findByText('Fixé par le bon : 4 personnes.')).toBeInTheDocument();
});
