/**
 * MeetchInsuranceStatus — the Meetch subscription state under the cancellation-insurance line of the fiche
 * (specs/plugins/meetch-cancellation-insurance.md §3.4 rule 22, §6.2). A `reservation.optionLine` contribution.
 *
 * Props (from the slot):
 *   block          the server-shaped `pluginBlocks.meetch` of the stay, or null (nothing to show)
 *   onBlockChange  (block) => void — replaces the block with the server's answer
 *   reservationId  the stay
 *   guestName      named in the cancellation confirmation
 *   locked         the fiche is locked: retry and cancel stay disabled
 *   closedActionsHost  where a closed fiche (cancelled stay) puts its actions, outside its disabled fieldset
 */
import React from 'react';
import { createPortal } from 'react-dom';
import {
  Box, Button, Stack, Tooltip, Typography,
} from '@mui/material';
import {
  api, StatusBadge, formatCurrency, useAppDialogs, useToast,
} from '../sdk';

const BADGE = { active: 'success', pending: 'neutral', cancelled: 'neutral' };
const LABEL = {
  active: 'Meetch : souscrite',
  pending: 'Meetch : en attente',
  failed: 'Meetch : en échec',
  cancelled: 'Meetch : annulée',
};
const WARNING = {
  line_removed_active: () => 'Ligne retirée, police Meetch toujours active.',
  dates_not_sent: () => 'Dates non transmises à Meetch.',
  zero_amount: () => 'Assurance à 0 € : non souscrite',
  paid_not_subscribed: () => 'Assurance payée, non souscrite.',
  amount_changed: (b, locked) => `Montant du séjour modifié depuis la souscription (${change(b)}) : ${locked ? 'non transmis, le séjour a commencé.' : 'envoi à Meetch en attente.'}`,
  amount_not_sent: (b) => `Montant non transmis à Meetch (${change(b)}).`,
  amount_line_behind: (b) => `Montant augmenté (${change(b)}) : non transmis, l’assurance facturée au client ne couvre pas la nouvelle prime.`,
  amount_waiting_payment: (b) => `Montant augmenté (${change(b)}) : envoi à Meetch après paiement et rapprochement.`,
};
const change = (b) => `${formatCurrency(b.insuredAmount)} → ${formatCurrency(b.currentInsuredAmount)}`;

const percentText = (n) => `${String(Math.round(n * 100) / 100).replace('.', ',')} %`;

export default function MeetchInsuranceStatus({
  block, onBlockChange, reservationId, guestName, locked = false, closedActionsHost = null,
}) {
  const { confirm, alert } = useAppDialogs();
  const { showSuccess } = useToast();
  if (!block) return null;

  const retry = async () => {
    try {
      const res = await api.retryMeetchSubscription(reservationId);
      onBlockChange(res.meetch || null);
      if (res.meetch && res.meetch.status === 'active' && !res.meetch.warning) showSuccess('Souscription Meetch effectuée.');
    } catch (e) {
      await alert({ title: 'Erreur', message: e.message || 'Nouvelle tentative impossible.' });
    }
  };

  // Cancelling is always a confirmed, manual act (rule 21).
  const cancel = async () => {
    const ok = await confirm({
      title: 'Annuler la police Meetch ?',
      message: `Annuler la police Meetch de ${guestName || 'ce client'} ? Le client ne sera plus couvert.`,
      confirmLabel: 'Annuler la police',
      confirmColor: 'error',
    });
    if (!ok) return;
    try {
      const res = await api.cancelMeetchSubscription(reservationId);
      onBlockChange(res.meetch || null);
      showSuccess('Police Meetch annulée.');
    } catch (e) {
      await alert({ title: 'Erreur', message: e.message || 'Annulation impossible.' });
    }
  };

  // Rule 34 — never automatic: the amount is the server's, sent on this click.
  const sendRefundable = async () => {
    try {
      const res = await api.sendMeetchRefundableAmount(reservationId);
      onBlockChange(res.meetch || null);
      showSuccess('Montant transmis à Meetch.');
    } catch (e) {
      await alert({ title: 'Erreur', message: e.message || 'Transmission impossible.' });
    }
  };

  const cancelledStay = block.refundableAmount != null;
  const active = block.status === 'active';
  const canCancel = active && !cancelledStay;
  const canRetry = block.status === 'failed' || block.warning === 'dates_not_sent' || block.warning === 'amount_not_sent';
  const caption = block.caption || (block.premiumAmount != null
    ? [
      `Prime Meetch ${formatCurrency(block.premiumAmount)}`,
      block.totalPercent != null ? `${percentText(block.totalPercent)} du séjour` : null,
    ].filter(Boolean).join(' · ')
    : null);

  const sent = cancelledStay && block.refundableSentAmount === block.refundableAmount;
  const refundable = cancelledStay ? (
    <Box sx={{ mt: 0.5 }}>
      <Typography variant="caption" sx={{ display: 'block' }}>
        {sent
          ? `Meetch : ${formatCurrency(block.refundableAmount)} à rembourser, transmis.`
          : `Meetch : séjour annulé, ${formatCurrency(block.refundableAmount)} restant à rembourser au client.`}
      </Typography>
      {!sent && (
        <Button size="small" variant="outlined" onClick={sendRefundable} sx={{ minHeight: 44, width: { xs: '100%', sm: 'auto' } }}>
          Transmettre à Meetch
        </Button>
      )}
    </Box>
  ) : null;

  return (
    <Box sx={{ mt: 1 }}>
      {block.status === 'not_subscribed' ? null : block.status === 'failed' ? (
        <Tooltip title={block.lastError || ''} arrow>
          <span><StatusBadge status="error" label={LABEL.failed} /></span>
        </Tooltip>
      ) : (
        <StatusBadge status={BADGE[block.status] || 'neutral'} label={LABEL[block.status] || block.status} />
      )}
      {caption && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{caption}</Typography>}
      {active && block.reference && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{`Référence ${block.reference}`}</Typography>
      )}
      {block.status === 'failed' && block.lastError && (
        <Typography variant="caption" color="error.main" sx={{ display: 'block' }}>{block.lastError}</Typography>
      )}
      {block.warning && WARNING[block.warning] && (
        <Typography variant="caption" color="warning.main" sx={{ display: 'block' }}>{WARNING[block.warning](block, locked)}</Typography>
      )}
      {block.addressWarning && (
        <Typography variant="caption" color="warning.main" sx={{ display: 'block' }}>{block.addressWarning}</Typography>
      )}
      {refundable && (closedActionsHost ? createPortal(refundable, closedActionsHost) : refundable)}
      {(canRetry || canCancel) && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 0.5 }}>
          {canRetry && (
            <Button size="small" variant="outlined" onClick={retry} disabled={locked} sx={{ minHeight: 44 }}>
              Réessayer maintenant
            </Button>
          )}
          {canCancel && (
            <Button size="small" variant="outlined" color="error" onClick={cancel} disabled={locked} sx={{ minHeight: 44 }}>
              Annuler chez Meetch
            </Button>
          )}
        </Stack>
      )}
    </Box>
  );
}
