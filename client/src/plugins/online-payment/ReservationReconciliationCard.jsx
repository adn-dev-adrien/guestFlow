/**
 * ReservationReconciliationCard — « Rapprochement bancaire » of the fiche, right under the payments
 * ledger (specs/accounting/qonto-bank-reconciliation.md rules 25–27, 39; specs/payments/payment-row-status.md rule 13).
 *
 * It draws `pluginBlocks['online-payment']` as the server shaped it (built from stored credits only, never
 * a Qonto call): only the lines that ask for an action — a proposal to confirm, a gap, a penalty to declare; the
 * state of every other échéance is the colour of its row in the ledger. With no line to act on but a collected échéance still awaited (or a failed read),
 * the block carries no line and the card draws its footer and the read error only. Nothing when the block is absent
 * (nothing to act on, nothing awaited, out of scope, Qonto not connected). Confirming a
 * proposal marks the échéance received on the fiche, so every write reloads the fiche's finance.
 *
 * Props: reservationId, cardSx, contentSx (the fiche's section rhythm), pluginBlocks, reloadFinance, formDirty
 */
import React, { useCallback, useState } from 'react';
import { Box, Button, Card, CardContent, Stack, Typography } from '@mui/material';
import { PlatformPenaltyDialog } from '../sdk';
import ReconciliationLine from './ReconciliationLine';
import LinkTransactionDialog from './LinkTransactionDialog';
import SplitSharesDialog from './SplitSharesDialog';
import useReconciliationActions from './useReconciliationActions';
import { lastReadLabel, readFailureLabel, shareLabels } from './reconciliationShared';

const UNSAVED = 'Enregistrer ou annuler les modifications avant de rapprocher.';

export default function ReservationReconciliationCard({ cardSx, contentSx, pluginBlocks, reloadFinance, formDirty = false }) {
  const block = pluginBlocks ? pluginBlocks['online-payment'] : null;
  const [linking, setLinking] = useState(false);
  const [sharesItem, setSharesItem] = useState(null);
  const [penaltyItem, setPenaltyItem] = useState(null);
  const reload = useCallback(async () => { if (reloadFinance) await reloadFinance(); }, [reloadFinance]);
  const actions = useReconciliationActions({ onChanged: reload });

  if (!block) return null;
  const failure = readFailureLabel(block.lastError);

  const submitLink = async (pairs) => {
    const ok = await actions.linkBatch('manual', pairs);
    if (ok) setLinking(false);
  };

  const submitShares = async ({ pairs, proposalId }) => {
    const ok = await actions.linkBatch(sharesItem.key, pairs, proposalId);
    if (ok) setSharesItem(null);
  };

  return (
    <Card variant="outlined" sx={cardSx}>
      <CardContent sx={contentSx}>
        <Stack direction="row" sx={{ gap: 1, justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <Box>
            <Typography variant="sectionHeader">Rapprochement bancaire</Typography>
            <Typography variant="caption" color="text.secondary" component="div">{failure || lastReadLabel(block.lastReadAt)}</Typography>
          </Box>
        </Stack>

        <Box sx={{ mt: 0.5 }}>
          {(block.lines || []).map((item) => (
            <ReconciliationLine
              key={item.key}
              item={item}
              busy={actions.busy === item.key}
              blocked={formDirty ? UNSAVED : ''}
              onConfirm={actions.confirm}
              onDiscard={actions.discard}
              onUndo={actions.undo}
              onShares={setSharesItem}
              onDeclarePenalty={setPenaltyItem}
            />
          ))}
        </Box>
        <Stack direction={{ xs: 'column', sm: 'row' }} sx={{ gap: 1, borderTop: 1, borderColor: 'divider', mt: 0.5, pt: 1.25, justifyContent: 'space-between', alignItems: { sm: 'center' } }}>
          <Typography variant="body2" color="text.secondary">Un virement manque ou est mal proposé ?</Typography>
          <Button variant="outlined" disabled={formDirty} onClick={() => setLinking(true)} sx={{ minHeight: 44, textTransform: 'none' }}>Rattacher des virements</Button>
        </Stack>
      </CardContent>
      <LinkTransactionDialog
        open={linking} onClose={() => setLinking(false)} reservationId={block.reservationId}
        busy={actions.busy === 'manual'} onSubmit={submitLink}
      />
      {penaltyItem && (
        <PlatformPenaltyDialog
          open onClose={() => setPenaltyItem(null)} reservationId={penaltyItem.reservation.id} source="reconciliation"
          initialAmount={penaltyItem.declarePenalty.amount} onDone={reload}
        />
      )}
      <SplitSharesDialog
        open={Boolean(sharesItem)} onClose={() => setSharesItem(null)} proposal={sharesItem ? sharesItem.proposal : null}
        labels={sharesItem ? shareLabels(sharesItem) : {}} busy={Boolean(sharesItem) && actions.busy === sharesItem.key} onSubmit={submitShares}
      />
    </Card>
  );
}
