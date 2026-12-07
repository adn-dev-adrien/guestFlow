/**
 * GiftVoucherInvoice — the « Facture » row of a voucher's detail (specs/accounting/online-sale-invoices.md rules 5-11, 19, 23). Every state is the server's
 * (`voucher.invoice`: `state`, `number`, `error`, `attachment`, `creditNoteDue`, `billing`); this renders it and forwards the clicks.
 *
 * Nothing is drawn for a voucher sold before the invoices (`invoice` null). An issued invoice is the shared `InvoiceAttachmentBlock`: where the PDF was joined, then « Voir la facture »,
 * « Ouvrir dans Qonto » and « Envoyer par mail ».
 *
 * Props: voucher (the detail payload), onChange(voucher) (the detail read again after an action).
 */
import React, { useState } from 'react';
import {
  Alert, Box, Button, Stack, TextField, Typography,
} from '@mui/material';
import { InvoiceAttachmentBlock, useToast } from '../sdk';
import giftVouchersApi from './giftVouchersApi';
import { TEXTS } from './giftVoucherTexts';

const T = TEXTS.invoice;
const FIELDS = [['street', T.street], ['postcode', T.postcode], ['city', T.city]];

export default function GiftVoucherInvoice({ voucher, onChange }) {
  const { showError } = useToast();
  const [busy, setBusy] = useState(false);
  const [billing, setBilling] = useState({ street: '', postcode: '', city: '' });
  const [tried, setTried] = useState(false);
  const { invoice } = voucher;
  if (!invoice) return null;

  const refresh = () => giftVouchersApi.get(voucher.id).then(onChange).catch(() => {});
  async function run(action) {
    setBusy(true);
    try {
      await action();
      await refresh();
    } catch (err) {
      await refresh();
      showError((err && err.message) || T.failed);
    } finally {
      setBusy(false);
    }
  }
  const issue = (withBilling) => run(() => giftVouchersApi.issueInvoice(voucher.id, withBilling ? { billing } : {}));
  const submitAddress = () => {
    setTried(true);
    if (FIELDS.every(([key]) => billing[key].trim())) issue(true);
  };

  let body;
  if (invoice.state === 'offered') body = <Alert severity="info">{T.offered}</Alert>;
  else if (invoice.state === 'internal') body = <Alert severity="info">{T.internal}</Alert>;
  else if (invoice.state === 'pending') {
    body = (
      <Alert severity="warning" action={<Button size="small" onClick={() => issue(false)} disabled={busy} sx={{ minHeight: 44 }}>{T.retry}</Button>}>
        {`${T.pending} ${invoice.error || T.pendingDefault}`}
      </Alert>
    );
  } else if (invoice.state === 'needs-address') {
    body = (
      <Alert severity="warning">
        {T.needsAddress}
        <Stack spacing={1.5} sx={{ mt: 1.5 }}>
          {FIELDS.map(([key, label]) => (
            <TextField
              key={key}
              size="small"
              label={label}
              value={billing[key]}
              onChange={(e) => setBilling((current) => ({ ...current, [key]: e.target.value }))}
              error={tried && !billing[key].trim()}
              helperText={tried && !billing[key].trim() ? T.required : ' '}
              autoComplete={{ street: 'street-address', postcode: 'postal-code', city: 'address-level2' }[key]}
              fullWidth
            />
          ))}
          <Box>
            <Button variant="contained" size="small" onClick={submitAddress} disabled={busy} sx={{ minHeight: 44, width: { xs: '100%', sm: 'auto' } }}>{T.issue}</Button>
          </Box>
        </Stack>
      </Alert>
    );
  } else if (invoice.state === 'failed') body = <Alert severity="error">{`${T.notCreated} ${invoice.error || ''}`.trim()}</Alert>;
  else if (invoice.state === 'cancelled') {
    body = (
      <InvoiceAttachmentBlock number={invoice.number} attachment={null} invoicePath={`/gift-vouchers/${voucher.id}/invoice`} mailable={false}>
        <Alert severity="warning">{T.cancelledInQonto(invoice.number)}</Alert>
      </InvoiceAttachmentBlock>
    );
  } else {
    body = (
      <InvoiceAttachmentBlock
        number={invoice.number}
        attachment={invoice.attachment}
        cardDay={invoice.attachment && invoice.attachment.paidLabel}
        onAttach={() => run(() => giftVouchersApi.attachInvoice(voucher.id, {}))}
        onPickTransaction={(transactionId) => run(() => giftVouchersApi.attachInvoice(voucher.id, { transactionId }))}
        busy={busy}
        invoicePath={`/gift-vouchers/${voucher.id}/invoice`}
        mailable={invoice.mailable}
      >
        {invoice.creditNoteDue ? <Alert severity="warning">{T.creditNoteDue(invoice.number)}</Alert> : null}
      </InvoiceAttachmentBlock>
    );
  }

  return (
    <Stack spacing={1} data-testid="voucher-invoice">
      <Typography variant="sectionHeader">{T.title}</Typography>
      {body}
    </Stack>
  );
}
