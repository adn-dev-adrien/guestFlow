import React, { useState } from 'react';
import { vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// specs/resources/outside-booking-client-record.md rules 7-8 — opened from an outside session the dialog takes `emailRequired`: « Email * », its helper, « Enregistrer » disabled while the
// e-mail is empty or invalid; `autoFocusEmail` puts the focus on it. Opened from a stay nothing changes.

vi.mock('../../../services/clientsApi', () => ({ __esModule: true, clientsApi: { getClientHistory: vi.fn(), parseClientContact: vi.fn() } }));
vi.mock('../../../hooks/usePostalCodeCities', () => ({ __esModule: true, default: () => [] }));

import ClientDialog from '../ClientDialog';
import { EMPTY_CLIENT } from '../../../utils/clientDraft';

function Harness({ initial = {}, ...props }) {
  const [form, setForm] = useState({ ...EMPTY_CLIENT, firstName: 'Anne', lastName: 'Durand', ...initial });
  return <ClientDialog open mode="create" form={form} setForm={setForm} onClose={() => {}} onSubmit={props.onSubmit || (() => {})} {...props} />;
}
const save = () => screen.getByRole('button', { name: 'Enregistrer' });

test('required: the field reads « Email * » with its helper, and « Enregistrer » waits for a valid address', async () => {
  const onSubmit = vi.fn();
  render(<Harness emailRequired onSubmit={onSubmit} />);
  expect(screen.getByLabelText(/^E-mail \*/)).toBeInTheDocument();
  expect(screen.getByText('Obligatoire pour une séance hors séjour')).toBeInTheDocument();
  expect(save()).toBeDisabled();
  await userEvent.type(screen.getByLabelText(/^E-mail \*/), 'pas-un-mail');
  expect(screen.getByText('Format e-mail invalide')).toBeInTheDocument();
  expect(save()).toBeDisabled();
  await userEvent.clear(screen.getByLabelText(/^E-mail \*/));
  await userEvent.type(screen.getByLabelText(/^E-mail \*/), 'anne@example.test');
  expect(save()).toBeEnabled();
  await userEvent.click(save());
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ email: 'anne@example.test' }));
});

test('not required (a stay, the Clients page): « Email », no helper, an empty e-mail saves', () => {
  render(<Harness />);
  expect(screen.getByLabelText(/^E-mail$/)).toBeInTheDocument();
  expect(screen.queryByText('Obligatoire pour une séance hors séjour')).toBeNull();
  expect(save()).toBeEnabled();
});

test('autoFocusEmail: the e-mail field has the focus when the dialog opens', () => {
  render(<Harness emailRequired autoFocusEmail />);
  expect(screen.getByLabelText(/^E-mail \*/)).toHaveFocus();
});
