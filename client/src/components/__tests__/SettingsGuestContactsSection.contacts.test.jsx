// specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 2 — « Contacts des clients »: the card's words, the five fields of a row, the list reported under `guestContacts`,
// a refusal named by row and field drawn under it.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import SettingsGuestContactsSection from '../SettingsGuestContactsSection';

test('the card, its description, the empty line and the add button', () => {
  render(<SettingsGuestContactsSection values={{ guestContacts: [] }} onChange={() => {}} />);
  expect(screen.getByText('Contacts des clients')).toBeInTheDocument();
  expect(screen.getByText('Affichés dans Mon séjour et Mon bain.')).toBeInTheDocument();
  expect(screen.getByText('Aucun contact.')).toBeInTheDocument();
});

test('adding a contact reports the list under `guestContacts`, a row with its five fields', () => {
  const onChange = vi.fn();
  render(<SettingsGuestContactsSection values={{ guestContacts: [{ name: 'Sophie', role: '', phone: '', whatsapp: '', email: '' }] }} onChange={onChange} />);
  ['Nom', 'Rôle', 'Téléphone', 'WhatsApp', 'E-mail'].forEach((label) => expect(screen.getByLabelText(label)).toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'Ajouter un contact' }));
  expect(onChange).toHaveBeenCalledWith('guestContacts', [{ name: 'Sophie', role: '', phone: '', whatsapp: '', email: '' }, { name: '', role: '', phone: '', whatsapp: '', email: '' }]);
});

test('an invalid e-mail is refused under its own field', () => {
  render(<SettingsGuestContactsSection values={{ guestContacts: [{ name: 'Sophie', email: 'pas-une-adresse' }] }} errors={{ 'guestContacts.0.email': 'E-mail invalide.' }} onChange={() => {}} />);
  expect(screen.getByText('E-mail invalide.')).toBeInTheDocument();
  expect(screen.getByLabelText('E-mail')).toBeInvalid();
});

test('the twentieth contact is the last one that can be added', () => {
  const twenty = Array.from({ length: 20 }, (_, i) => ({ name: `C${i}` }));
  render(<SettingsGuestContactsSection values={{ guestContacts: twenty }} onChange={() => {}} />);
  expect(screen.getByRole('button', { name: 'Ajouter un contact' })).toBeDisabled();
});
