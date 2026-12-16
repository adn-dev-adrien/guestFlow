/**
 * ExternalSaleFields — the catalogue's « Vendable hors séjour » block (owner Q-C11; specs/sas/outside-booking-sas.md rule 11): the switch, the VAT class, the external customer's rate of the whole class
 * (shown from the server's list, retyped only on purpose), and the server's refusals under their field. The rate of a class changes with the class chosen.
 */
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { vi } from 'vitest';
import ExternalSaleFields from '../ExternalSaleFields';

const CLASSES = [{ vatClass: 'options', label: 'Options', externalRate: 20 }, { vatClass: 'drinks', label: 'Boissons', externalRate: 5.5 }, { vatClass: 'catering', label: 'Restauration', externalRate: null }, { vatClass: 'resources', label: 'Ressources', externalRate: 20 }];
const base = { sellableExternally: false, vatClass: '', externalVatRate: null };

test('the switch and the class go to the parent as patches; choosing a class forgets a rate typed for another', () => {
  const onChange = vi.fn();
  render(<ExternalSaleFields value={base} onChange={onChange} classes={CLASSES} defaultClass="options" />);
  fireEvent.click(screen.getByRole('switch', { name: 'Vendable hors séjour' }));
  expect(onChange).toHaveBeenCalledWith({ sellableExternally: true });
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Classe de TVA' }));
  fireEvent.click(screen.getByRole('option', { name: 'Boissons' }));
  expect(onChange).toHaveBeenCalledWith({ vatClass: 'drinks', externalVatRate: null });
});

test('the rate shown is the class\'s own from the server\'s list, the phrase says it is the whole class\'s, and typing sends the typed text', () => {
  const onChange = vi.fn();
  const { rerender } = render(<ExternalSaleFields value={{ ...base, vatClass: 'drinks' }} onChange={onChange} classes={CLASSES} defaultClass="options" />);
  expect(screen.getByLabelText('Taux client extérieur (%)')).toHaveValue('5,5');
  expect(screen.getByText(/Taux de toute la classe « Boissons » pour une vente sans séjour/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Taux client extérieur (%)'), { target: { value: '10' } });
  expect(onChange).toHaveBeenCalledWith({ externalVatRate: '10' });
  rerender(<ExternalSaleFields value={base} onChange={onChange} classes={CLASSES} defaultClass="resources" />);
  expect(screen.getByRole('combobox', { name: 'Classe de TVA' })).toHaveTextContent('Ressources');
  rerender(<ExternalSaleFields value={{ ...base, vatClass: 'catering' }} onChange={onChange} classes={CLASSES} />);
  expect(screen.getByLabelText('Taux client extérieur (%)')).toHaveValue('');
});

test('the server\'s refusals show under their field, and a disabled block changes nothing', () => {
  const errors = { sellableExternally: 'Le prix « par personne » a besoin d’un séjour : il ne se vend pas seul.', externalVatRate: 'Taux du client extérieur requis pour cette classe.' };
  render(<ExternalSaleFields value={{ ...base, sellableExternally: true }} onChange={() => {}} classes={CLASSES} errors={errors} disabled />);
  expect(screen.getByText('Le prix « par personne » a besoin d’un séjour : il ne se vend pas seul.')).toBeInTheDocument();
  expect(screen.getByText('Taux du client extérieur requis pour cette classe.')).toBeInTheDocument();
  expect(screen.getByRole('switch', { name: 'Vendable hors séjour' })).toBeDisabled();
});

test('UI-6 — the rate can be emptied and retyped: an empty string stays empty, only an untouched field shows the class\'s rate', () => {
  const { rerender } = render(<ExternalSaleFields value={{ ...base, vatClass: 'drinks', externalVatRate: '1' }} onChange={() => {}} classes={CLASSES} />);
  expect(screen.getByLabelText('Taux client extérieur (%)')).toHaveValue('1');
  rerender(<ExternalSaleFields value={{ ...base, vatClass: 'drinks', externalVatRate: '' }} onChange={() => {}} classes={CLASSES} />);
  expect(screen.getByLabelText('Taux client extérieur (%)')).toHaveValue('');
  rerender(<ExternalSaleFields value={{ ...base, vatClass: 'drinks', externalVatRate: null }} onChange={() => {}} classes={CLASSES} />);
  expect(screen.getByLabelText('Taux client extérieur (%)')).toHaveValue('5,5');
});

// specs/sas/outside-booking-sas.md rules 11, 48 (round-1 finding UI-7, §6.0 fat backend) — the VAT classes come from the server: the menu lists the `classes` of `GET /api/standalone-sales/vat-rates`
// with their `label`, and the « Taux de toute la classe … » phrase names the server's label. No client list.
test('the menu holds exactly the server\'s classes, under the server\'s words', () => {
  const classes = [{ vatClass: 'options', label: 'Prestations', externalRate: 20 }, { vatClass: 'drinks', label: 'Boissons fraîches', externalRate: 5.5 }];
  render(<ExternalSaleFields value={{ ...base, sellableExternally: true }} onChange={() => {}} classes={classes} defaultClass="options" />);
  expect(screen.getByRole('combobox', { name: 'Classe de TVA' })).toHaveTextContent('Prestations');
  expect(screen.getByText(/Taux de toute la classe « Prestations »/)).toBeInTheDocument();
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Classe de TVA' }));
  const options = within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent);
  expect(options).toEqual(['Prestations', 'Boissons fraîches']);
});

test('while the classes load, no class and no phrase are drawn (no stale client label)', () => {
  render(<ExternalSaleFields value={{ ...base, sellableExternally: true }} onChange={() => {}} classes={[]} defaultClass="options" />);
  expect(screen.queryByText(/Taux de toute la classe/)).toBeNull();
  expect(screen.getByRole('combobox', { name: 'Classe de TVA' })).not.toHaveTextContent('Options');
});
