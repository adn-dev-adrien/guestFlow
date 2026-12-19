// specs/plugins/plugins-list-detail.md rule 16 — the Booking establishment number is typed in the property sheet, digits only,
// and written through the plugin's identifier route.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

const request = vi.fn();
vi.mock('../../sdk/coreApi', () => ({ api: { pluginRequest: (...args) => request(...args) } }));
vi.mock('../../../components/DialogProvider', () => ({ useToast: () => ({ showSuccess: vi.fn() }) }));

import PropertyIdentifierField from '../PropertyIdentifierField';

test('digits only; the value goes to /booking-intake/properties/<id>/identifier', async () => {
  request.mockResolvedValueOnce({ value: '' }).mockResolvedValueOnce({ value: '1234' });
  render(<PropertyIdentifierField propertyId={2} />);
  const field = await screen.findByLabelText('N° d’établissement Booking');
  await userEvent.type(field, '12ab34');
  expect(field).toHaveValue('1234');
  await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(request).toHaveBeenLastCalledWith('/booking-intake/properties/2/identifier', { method: 'PUT', body: { value: '1234' } });
});
