/**
 * PaymentRequestsSection — « Demandes de règlement » (specs/site/payment-failure-fallback.md rule 10): the buyers whose online payment failed and who asked for a payment link, above the
 * vouchers list. Absent when there is none (or while it loads or fails: the vouchers list is the page). « Envoyer un lien de paiement » mails a fresh link; « Écarter » hides the request at once
 * and deletes it when the toast closes without « Annuler » (or when the page is left), so the undo costs no server call.
 */
import React, {
  useCallback, useEffect, useRef, useState,
} from 'react';
import { Box, Button, Stack, Typography } from '@mui/material';
import { AttentionCard, useToast } from '../sdk';
import giftVouchersApi from './giftVouchersApi';
import { formatCents, formatDay } from './giftVoucherFormat';
import { REQUEST_TEXTS as T } from './giftVoucherTexts';

// The toast's own auto-hide (DialogProvider) is 6 s when it carries an action: the delete waits for it.
const UNDO_MS = 6000;

export default function PaymentRequestsSection() {
  const { showSuccess, showError } = useToast();
  const [requests, setRequests] = useState([]);
  const [busyId, setBusyId] = useState(null);
  const pending = useRef(new Map());

  const load = useCallback(() => Promise.resolve()
    .then(() => giftVouchersApi.paymentRequests())
    .then((answer) => setRequests((answer && answer.data) || []))
    .catch(() => setRequests([])), []);

  useEffect(() => { load(); }, [load]);

  // Leaving the page settles every dismissal still waiting.
  useEffect(() => () => {
    pending.current.forEach(({ timer, run }) => { clearTimeout(timer); run(); });
    pending.current.clear();
  }, []);

  const send = async (request) => {
    setBusyId(request.id);
    try {
      const answer = await giftVouchersApi.sendRequestLink(request.id);
      if (answer.data.issued) {
        setRequests((list) => list.filter((r) => r.id !== request.id));
        showSuccess(T.issuedToast);
        return;
      }
      setRequests((list) => list.map((r) => (r.id === request.id ? { ...r, ...answer.data } : r)));
      showSuccess(T.sentToast(request.email));
    } catch (error) {
      showError((error && error.message) || T.sendError);
    } finally {
      setBusyId(null);
    }
  };

  const dismiss = (request) => {
    const index = requests.findIndex((r) => r.id === request.id);
    setRequests((list) => list.filter((r) => r.id !== request.id));
    const run = () => giftVouchersApi.dismissRequest(request.id).catch(() => { showError(T.dismissError); load(); });
    const timer = setTimeout(() => { pending.current.delete(request.id); run(); }, UNDO_MS);
    pending.current.set(request.id, { timer, run });
    showSuccess(T.dismissed, {
      label: T.undo,
      onClick: () => {
        clearTimeout(timer);
        pending.current.delete(request.id);
        setRequests((list) => { const copy = list.slice(); copy.splice(Math.min(index, copy.length), 0, request); return copy; });
      },
    });
  };

  if (!requests.length) return null;
  return (
    <AttentionCard attention={{
      key: 'voucher-payment-requests', severity: 'todo', count: requests.length, title: T.title, detail: T.detail,
    }}
    >
      <Stack spacing={1.5} divider={<Box sx={{ borderTop: '1px solid', borderColor: 'divider' }} />}>
        {requests.map((r) => (
          <Box key={r.id} data-testid={`payment-request-${r.id}`} sx={{ minWidth: 0 }}>
            <Typography variant="body1" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
              {`${r.buyer || r.email} · ${formatCents(r.amountCents)}`}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
              {[r.contentLabel, r.recipient ? `${T.forRecipient} ${r.recipient}` : null].filter(Boolean).join(' · ')}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
              {`${r.email} · ${T.requestedOn} ${formatDay(r.requestedAt)}`}
            </Typography>
            {r.linkSentAt ? <Typography variant="body2" color="success.main">{T.linkSent(formatDay(r.linkSentAt))}</Typography> : null}
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 1 }}>
              <Button
                size="small" variant={r.linkSentAt ? 'text' : 'contained'} disabled={busyId === r.id} onClick={() => send(r)} sx={{ minHeight: 40, whiteSpace: 'nowrap' }}
              >
                {busyId === r.id ? T.sending : (r.linkSentAt ? T.resend : T.send)}
              </Button>
              {r.canDismiss ? (
                <Button size="small" variant="text" color="inherit" disabled={busyId === r.id} onClick={() => dismiss(r)} sx={{ minHeight: 40 }}>{T.dismiss}</Button>
              ) : null}
            </Box>
          </Box>
        ))}
      </Stack>
    </AttentionCard>
  );
}
