// specs/accounting/online-sale-invoices.md rule 24 — Qonto's PDF in a dialog from `sm`: the PDF itself, « Télécharger », the wait and a refusal in words; and « Voir la facture » opens a tab on a phone.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DialogProvider from '../DialogProvider';
import InvoicePdfDialog from '../InvoicePdfDialog';
import InvoiceAttachmentBlock from '../InvoiceAttachmentBlock';

const open = (props) => render(<InvoicePdfDialog open onClose={() => {}} number="F-2026-0231" onDownload={() => {}} {...props} />);

test('rule 24 — the PDF is drawn in the dialog and « Télécharger » is offered', async () => {
  const onDownload = vi.fn();
  open({ url: 'blob:facture', onDownload });
  expect(screen.getByTitle('Facture F-2026-0231')).toHaveAttribute('src', 'blob:facture');
  await userEvent.click(screen.getByRole('button', { name: 'Télécharger' }));
  expect(onDownload).toHaveBeenCalled();
});

test('rule 24 — while the PDF is read, nothing can be downloaded; a PDF Qonto has not rendered yet is said in words', () => {
  const { rerender } = open({ loading: true });
  expect(screen.getByRole('button', { name: 'Télécharger' })).toBeDisabled();
  rerender(<InvoicePdfDialog open onClose={() => {}} number="F-2026-0231" error="PDF pas encore prêt chez Qonto. Réessayer dans un instant." />);
  expect(screen.getByText('PDF pas encore prêt chez Qonto. Réessayer dans un instant.')).toBeInTheDocument();
});

describe('« Voir la facture » from the block', () => {
  const originalFetch = global.fetch;
  beforeEach(() => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['%PDF'], { type: 'application/pdf' }) });
    URL.createObjectURL = vi.fn(() => 'blob:facture');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => { global.fetch = originalFetch; });

  test('from `sm` the PDF opens in the dialog, read from the invoice\'s own endpoint', async () => {
    window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    render(<DialogProvider><InvoiceAttachmentBlock number="F-2026-0231" attachment={{ state: null, creditLabel: null, parts: [] }} invoicePath="/resource-bookings/9/invoice" /></DialogProvider>);
    await userEvent.click(screen.getByRole('button', { name: 'Voir la facture' }));
    await waitFor(() => expect(screen.getByTitle('Facture F-2026-0231')).toHaveAttribute('src', 'blob:facture'));
    expect(global.fetch.mock.calls[0][0]).toMatch(/\/resource-bookings\/9\/invoice\/pdf$/);
  });

  test('a refusal of the server is shown in the dialog, in the server\'s words', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: 'PDF pas encore prêt chez Qonto. Réessayer dans un instant.' }) });
    render(<DialogProvider><InvoiceAttachmentBlock number="F-2026-0231" attachment={{ state: null, creditLabel: null, parts: [] }} invoicePath="/resource-bookings/9/invoice" /></DialogProvider>);
    await userEvent.click(screen.getByRole('button', { name: 'Voir la facture' }));
    expect(await screen.findByText('PDF pas encore prêt chez Qonto. Réessayer dans un instant.')).toBeInTheDocument();
  });
});
