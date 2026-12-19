// specs/accounting/sale-invoice-billing-address.md rule 13 — an invoice nothing sent to the customer says so, in the server's words.
import React from 'react';
import { render, screen } from '@testing-library/react';
import DialogProvider from '../DialogProvider';
import InvoiceAttachmentBlock from '../InvoiceAttachmentBlock';

const show = (notice) => render(
  <DialogProvider><InvoiceAttachmentBlock number="F-2026-0231" attachment={null} invoicePath="/gift-vouchers/3/invoice" notice={notice} /></DialogProvider>,
);

test('the server\'s notice is drawn under the invoice line, next to « Envoyer par e-mail »', () => {
  show('Facture non envoyée au client');
  expect(screen.getByText('Facture non envoyée au client').closest('[role="alert"]')).toHaveClass('MuiAlert-colorWarning');
  expect(screen.getByRole('button', { name: 'Envoyer par e-mail' })).toBeInTheDocument();
});

test('no notice, no line', () => {
  show(null);
  expect(screen.queryByText('Facture non envoyée au client')).toBeNull();
});
