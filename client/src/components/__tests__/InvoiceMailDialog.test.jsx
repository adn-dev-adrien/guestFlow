// specs/accounting/online-sale-invoices.md rules 26-27 — « Envoyer par e-mail »: the address prefilled and judged on the field, the language, the subject and the text read-only, the
// attachment name, the toast once sent.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DialogProvider from '../DialogProvider';
import InvoiceMailDialog from '../InvoiceMailDialog';

const PREVIEW = {
  to: 'camille.durand@example.test', lang: 'fr', subject: 'Votre facture F-2026-0231', text: 'Bonjour Camille,\n\nVous trouverez ci-joint la facture.', attachmentName: 'F-2026-0231.pdf',
};
const setup = (over = {}) => {
  const props = {
    loadPreview: vi.fn().mockResolvedValue(PREVIEW), send: vi.fn().mockResolvedValue({ sent: true, to: 'camille.durand@example.test' }), onSent: vi.fn(), onClose: vi.fn(), ...over,
  };
  render(<DialogProvider><InvoiceMailDialog open number="F-2026-0231" {...props} /></DialogProvider>);
  return props;
};

test('rule 27 — the dialog shows the address, the rendered subject and text read-only, and the attachment', async () => {
  setup();
  expect(await screen.findByDisplayValue('camille.durand@example.test')).toBeInTheDocument();
  expect(screen.getByLabelText('Objet')).toHaveValue('Votre facture F-2026-0231');
  expect(screen.getByLabelText('Objet')).toHaveAttribute('readonly');
  expect(screen.getByLabelText('Texte').value).toMatch(/Bonjour Camille/);
  expect(screen.getByText('Pièce jointe : F-2026-0231.pdf')).toBeInTheDocument();
});

test('rule 27 — an invalid or empty address is refused on the field, and nothing is sent', async () => {
  const { send } = setup({ loadPreview: vi.fn().mockResolvedValue({ ...PREVIEW, to: '' }) });
  await screen.findByText('Pièce jointe : F-2026-0231.pdf');
  await userEvent.click(screen.getByRole('button', { name: 'Envoyer' }));
  expect(screen.getByText('Adresse requise.')).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText('À'), 'pas-une-adresse');
  await userEvent.click(screen.getByRole('button', { name: 'Envoyer' }));
  expect(screen.getByText('Adresse invalide.')).toBeInTheDocument();
  expect(send).not.toHaveBeenCalled();
});

test('rule 27 — changing the language reads the preview again in that language', async () => {
  const { loadPreview } = setup();
  await screen.findByText('Pièce jointe : F-2026-0231.pdf');
  await userEvent.click(screen.getByRole('combobox', { name: 'Langue' }));
  await userEvent.click(await screen.findByRole('option', { name: 'English' }));
  await waitFor(() => expect(loadPreview).toHaveBeenLastCalledWith({ to: 'camille.durand@example.test', lang: 'en' }));
});

test('rule 27 — an English side missing is the server\'s refusal, shown; the preview is not drawn', async () => {
  setup({ loadPreview: vi.fn().mockRejectedValue(new Error('Le modèle n’a pas de version anglaise.')) });
  expect(await screen.findByText('Le modèle n’a pas de version anglaise.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Envoyer' })).toBeDisabled();
});

test('rules 26-27 — « Envoyer » sends the address and the language typed, then tells the caller (the toast « Facture envoyée à … »)', async () => {
  const { send, onSent } = setup();
  await screen.findByText('Pièce jointe : F-2026-0231.pdf');
  await userEvent.click(screen.getByRole('button', { name: 'Envoyer' }));
  await waitFor(() => expect(send).toHaveBeenCalledWith({ to: 'camille.durand@example.test', lang: 'fr' }));
  await waitFor(() => expect(onSent).toHaveBeenCalledWith('camille.durand@example.test'));
});

test('rule 27 — the server\'s own refusal of the address lands on the field', async () => {
  setup({ send: vi.fn().mockRejectedValue(Object.assign(new Error('Adresse invalide.'), { code: 'INVALID_EMAIL' })) });
  await screen.findByText('Pièce jointe : F-2026-0231.pdf');
  await userEvent.click(screen.getByRole('button', { name: 'Envoyer' }));
  expect(await screen.findByText('Adresse invalide.')).toBeInTheDocument();
});
