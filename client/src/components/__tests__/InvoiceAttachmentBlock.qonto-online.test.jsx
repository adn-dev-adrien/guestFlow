// specs/accounting/qonto-online-payouts.md rules 12-13 — an invoice waiting for its « Paiements en ligne » credit is an info line, not a warning; the credit label is the server's.
import React from 'react';
import { render, screen } from '@testing-library/react';
import DialogProvider from '../DialogProvider';
import InvoiceAttachmentBlock from '../InvoiceAttachmentBlock';

const show = (attachment) => render(<DialogProvider><InvoiceAttachmentBlock number="F-2026-0231" attachment={attachment} /></DialogProvider>);
const online = (state, over = {}) => ({ state, creditLabel: 'Paiements en ligne', parts: [], error: null, ...over });

test('qonto-online-payouts rule 13 — waiting for the « Paiements en ligne » credit is an info line, never a warning', () => {
  show(online('pending'));
  const line = screen.getByText('Facture F-2026-0231 créée dans Qonto. Elle sera jointe au virement « Paiements en ligne » dès son arrivée.');
  expect(line.closest('[role="alert"]')).toHaveClass('MuiAlert-colorInfo');
  expect(screen.queryByRole('button', { name: 'Réessayer' })).toBeNull();
});

test('qonto-online-payouts rule 13 — a problem the server reports while waiting (a Qonto connection to renew) stays a warning', () => {
  show(online('pending', { error: 'Reconnecter Qonto dans Paramètres › Paiements en ligne pour joindre les factures.' }));
  expect(screen.getByText(/Reconnecter Qonto/).closest('[role="alert"]')).toHaveClass('MuiAlert-colorWarning');
});

test('qonto-online-payouts rule 12 — once joined, the line names « Paiements en ligne » with the day', () => {
  show(online('attached', { parts: [{ part: 'immediate', settledLabel: '01/12', state: 'attached' }] }));
  expect(screen.getByText('Facture F-2026-0231 jointe au virement Paiements en ligne du 01/12 dans Qonto.')).toBeInTheDocument();
});
