/**
 * SasArrivalOrdersStep — « Commandes Mon séjour », the arrival SAS step (specs/guest-app/guest-app.md rules 71, 87;
 * specs/sas/arrival-sas-rework.md rules 9-11).
 *
 * The orders the stay took in the guest app before its arrival, ready to render by the server (`ordersAtArrival`), always open: one line per
 * order — delivery day and time, the items in one comma-separated line, the amount and a status word (« Payée » / « À régler ») — and an
 * « Annuler » action behind a confirmation (a card order is cancelled without refund, the confirmation says so). Each gesture is one request, then
 * the SAS data is read again (`onRefresh`) so nothing stale remains. The step collects nothing itself: the recap's single payment does.
 *
 * Props: `data` (`pluginData['guest-app']` of the SAS, `{ ordersAtArrival }`), `onRefresh` (reads the SAS data and the recap again).
 */
import React, { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Stack, Typography,
} from '@mui/material';
import { ConfirmDialog } from '../sdk';
import guestAppApi from './guestAppApi';

const TEXT = {
  hint: 'Comprises dans le complément d’arrivée.',
  toCollect: 'Total à percevoir',
  paid: 'Déjà payé par carte',
  cancel: 'Annuler',
  confirmTitle: 'Annuler la commande ?',
  confirmMessage: 'La commande est annulée : elle ne sera ni livrée ni facturée.',
  keep: 'Garder',
  changed: 'Lignes modifiées depuis la commande : le montant à percevoir est celui du récapitulatif.',
  error: 'Annulation impossible.',
  none: 'Plus aucune commande à percevoir.',
};

const figure = { fontVariantNumeric: 'tabular-nums' };

function OrderRow({ order, busy, onCancel }) {
  return (
    <Box component="section" aria-label={order.deliveryLabel || 'Commande'} sx={{ borderTop: 1, borderColor: 'divider', px: { xs: 1.5, sm: 2 }, py: 1.5, '&:first-of-type': { borderTop: 0 } }}>
      <Stack direction="row" useFlexGap sx={{ flexWrap: 'wrap', columnGap: 1, rowGap: 0.5, justifyContent: 'space-between', alignItems: 'baseline' }}>
        <Typography variant="subtitle2" sx={{ overflowWrap: 'anywhere' }}>{order.deliveryLabel || 'Commande'}</Typography>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <Typography variant="subtitle2" sx={figure}>{order.totalLabel}</Typography>
          <Chip size="small" label={order.statusLabel} color={order.paid ? 'success' : 'default'} variant="outlined" />
        </Stack>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{order.itemsLabel}</Typography>
      {order.cancellable ? (
        <Box sx={{ textAlign: 'right' }}>
          <Button color="error" size="small" disabled={busy} onClick={() => onCancel(order)} sx={{ minHeight: 44, textTransform: 'none' }}>{TEXT.cancel}</Button>
        </Box>
      ) : null}
    </Box>
  );
}

export default function SasArrivalOrdersStep({ data, onRefresh }) {
  const served = data ? data.ordersAtArrival : null;
  const [current, setCurrent] = useState(served);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cancelling, setCancelling] = useState(null);
  useEffect(() => { setCurrent(served); }, [served]);
  if (!current) return <Typography variant="body2" color="text.secondary">{TEXT.none}</Typography>;

  const cancel = async (order) => {
    setBusy(true);
    setError('');
    try {
      const out = await guestAppApi.cancelOrder(order.id);
      setCurrent(out.ordersAtArrival);
      if (onRefresh) await onRefresh();
    } catch (err) {
      setError((err && err.message) || TEXT.error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">{TEXT.hint}</Typography>
      <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 2, overflow: 'hidden', bgcolor: 'background.paper' }}>
        {error ? <Alert severity="error" onClose={() => setError('')} sx={{ m: 1.5 }}>{error}</Alert> : null}
        {current.orders.map((order) => <OrderRow key={order.id} order={order} busy={busy} onCancel={setCancelling} />)}
        <Stack spacing={0.5} sx={{ px: { xs: 1.5, sm: 2 }, py: 1.5, borderTop: 1, borderColor: 'divider', bgcolor: 'action.hover', ...figure }}>
          <Stack direction="row" sx={{ justifyContent: 'space-between' }}><Typography variant="subtitle2">{TEXT.toCollect}</Typography><Typography variant="subtitle2">{current.toCollectLabel}</Typography></Stack>
          {current.paidLabel ? <Stack direction="row" sx={{ justifyContent: 'space-between' }}><Typography variant="body2" color="text.secondary">{TEXT.paid}</Typography><Typography variant="body2" color="text.secondary">{current.paidLabel}</Typography></Stack> : null}
        </Stack>
      </Box>
      {current.changed ? <Typography variant="caption" color="text.secondary">{TEXT.changed}</Typography> : null}
      <ConfirmDialog
        open={Boolean(cancelling)}
        onClose={() => setCancelling(null)}
        onConfirm={() => { const order = cancelling; setCancelling(null); cancel(order); }}
        title={TEXT.confirmTitle}
        message={cancelling && cancelling.cancelWarning ? `${TEXT.confirmMessage} ${cancelling.cancelWarning}` : TEXT.confirmMessage}
        confirmLabel={TEXT.cancel}
        cancelLabel={TEXT.keep}
      />
    </Stack>
  );
}
