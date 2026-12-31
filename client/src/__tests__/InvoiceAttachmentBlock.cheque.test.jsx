// specs/accounting/stay-invoices.md rule 11 — the invoice of a payment by cheque names the cheque, not a transfer.
import React from 'react';
import { render, screen } from '@testing-library/react';
import DialogProvider from '../components/DialogProvider';
import InvoiceAttachmentBlock from '../components/InvoiceAttachmentBlock';

const show = (attachment) => render(<DialogProvider><InvoiceAttachmentBlock number="F-2026-041" attachment={{ creditLabel: '', transfer: true, cheque: true, parts: [], ...attachment }} /></DialogProvider>);

test('waiting for the cheque to be reconciled', () => {
  show({ state: 'pending' });
  expect(screen.getByText('Facture F-2026-041 créée dans Qonto. Elle sera jointe à l’encaissement du chèque dès son rapprochement.')).toBeInTheDocument();
});

test('joined to the credit of the cheque', () => {
  show({ state: 'attached', parts: [{ part: 'immediate', settledLabel: '15/01', state: 'attached' }] });
  expect(screen.getByText('Facture F-2026-041 jointe à l’encaissement du chèque du 15/01 dans Qonto.')).toBeInTheDocument();
});
