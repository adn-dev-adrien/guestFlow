/**
 * StayInvoiceSlot — the Qonto invoice of a paid row of a direct stay's « Paiements » ledger (specs/accounting/stay-invoices.md rule 15). Contributed to `ledger.invoice` (prop `row`).
 * Every state is the server's (`row.invoice`: `state`, `number`, `kindLabel`, `error`, `attachment`, `creditNoteDue`, `mailable`, `path`); this renders it and forwards the clicks.
 * An issued invoice is the shared `InvoiceAttachmentBlock`: where the PDF was joined, then « Voir la facture », « Ouvrir dans Qonto » and « Envoyer par mail ».
 */
import React, { useState } from 'react';
import { Alert, Box, Button } from '@mui/material';
import InvoiceAttachmentBlock from '../../components/InvoiceAttachmentBlock';
import { useToast } from '../../components/DialogProvider';
import { pluginsApi } from '../../services/pluginsApi';

const TEXTS = {
  pending: 'Facture en attente.',
  retry: 'Réessayer',
  notCreated: 'Facture non créée :',
  create: 'Créer la facture',
  cancelled: 'Facture annulée.',
  refunded: 'Remboursé : avoir à faire dans Qonto.',
  failed: 'Qonto n’a pas pu créer la facture.',
};

export default function StayInvoiceSlot({ row }) {
  const { showError } = useToast();
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState(null);
  const invoice = fresh || row.invoice;
  if (!invoice) return null;

  async function run(action) {
    setBusy(true);
    try {
      const answer = await action();
      if (answer && answer.invoice) setFresh(answer.invoice);
      else if (answer && answer.attachment) setFresh({ ...invoice, attachment: answer.attachment });
    } catch (err) {
      showError((err && err.message) || TEXTS.failed);
    } finally {
      setBusy(false);
    }
  }
  const post = (suffix) => () => pluginsApi.pluginRequest(`${invoice.path}/${suffix}`, { method: 'POST' });

  let body;
  if (invoice.state === 'pending') {
    body = (
      <Alert severity="warning" action={<Button size="small" onClick={() => run(post('issue'))} disabled={busy} sx={{ minHeight: 44 }}>{TEXTS.retry}</Button>}>
        {`${TEXTS.pending}${invoice.error ? ` ${invoice.error}` : ''}`}
      </Alert>
    );
  } else if (invoice.state === 'failed') {
    body = (
      <Alert severity="error" action={<Button size="small" onClick={() => run(post('issue'))} disabled={busy} sx={{ minHeight: 44 }}>{TEXTS.create}</Button>}>
        {`${TEXTS.notCreated} ${invoice.error || ''}`.trim()}
      </Alert>
    );
  } else if (invoice.state === 'cancelled') {
    body = <Alert severity="warning">{TEXTS.cancelled}</Alert>;
  } else {
    body = (
      <InvoiceAttachmentBlock
        number={invoice.number}
        kindLabel={invoice.kindLabel}
        attachment={invoice.attachment}
        cardDay={invoice.attachment && invoice.attachment.paidLabel}
        onAttach={() => run(post('attach'))}
        busy={busy}
        invoicePath={invoice.path}
        mailable={invoice.mailable}
      >
        {invoice.creditNoteDue ? <Alert severity="warning">{TEXTS.refunded}</Alert> : null}
      </InvoiceAttachmentBlock>
    );
  }
  return <Box sx={{ mt: 1 }} data-testid="stay-invoice">{body}</Box>;
}
