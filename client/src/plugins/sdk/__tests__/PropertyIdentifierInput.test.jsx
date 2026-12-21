// specs/plugins/plugins-list-detail.md rule 16 — the identifier field of a property: reads the plugin's route, shows « Enregistrer »
// only while the text differs, writes the trimmed value, and says the server's refusal under the field.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

const request = vi.fn();
vi.mock('../coreApi', () => ({ api: { pluginRequest: (...args) => request(...args) } }));
vi.mock('../../../components/DialogProvider', () => ({ useToast: () => ({ showSuccess: vi.fn() }) }));

import PropertyIdentifierInput from '../PropertyIdentifierInput';

const draw = (props = {}) => render(<PropertyIdentifierInput propertyId={7} base="/booking-intake" label="N° Booking" {...props} />);

beforeEach(() => { request.mockReset(); });

test('reads the stored value; Enregistrer appears only when the text changes, then writes it trimmed', async () => {
  request.mockResolvedValueOnce({ value: '123' }).mockResolvedValueOnce({ value: '456' });
  draw();
  const field = await screen.findByLabelText('N° Booking');
  expect(request).toHaveBeenCalledWith('/booking-intake/properties/7/identifier');
  expect(field).toHaveValue('123');
  expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
  await userEvent.clear(field);
  await userEvent.type(field, ' 456 ');
  await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(request).toHaveBeenLastCalledWith('/booking-intake/properties/7/identifier', { method: 'PUT', body: { value: '456' } });
  expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
});

test('a refusal is said under the field and the text stays', async () => {
  request.mockResolvedValueOnce({ value: '' }).mockRejectedValueOnce(new Error('Numéro déjà utilisé.'));
  draw();
  await userEvent.type(await screen.findByLabelText('N° Booking'), '9');
  await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(await screen.findByText('Numéro déjà utilisé.')).toBeInTheDocument();
  expect(screen.getByLabelText('N° Booking')).toHaveValue('9');
});
