/**
 * ReservationReconciliationCard — « Rapprochement bancaire » of the fiche, right under the payments
 * ledger (specs/accounting/qonto-bank-reconciliation.md rules 25–27, 33, 39).
 *
 * It draws `pluginBlocks['online-payment']` as the server shaped it (built from stored credits only, never
 * a Qonto call) and nothing when the block is absent (out of scope, Qonto not connected). Confirming a
 * proposal marks the échéance received on the fiche, so every write reloads the fiche's finance.
 *
 * Props: reservationId, cardSx, contentSx (the fiche's section rhythm), pluginBlocks, reloadFinance, formDirty
 */
import React, { useCallback, useState } from 'react';
import { Box, Button, Card, CardContent, Stack, Typography } from '@mui/material';
import { StatusBadge, PlatformPenaltyDialog } from '../sdk';
import ReconciliationLine from './ReconciliationLine';
import LinkTransactionDialog from './LinkTransactionDialog';
import SplitSharesDialog from './SplitSharesDialog';
import useReconciliationActions from './useReconciliationActions';
import { lastReadLabel, readFailureLabel, shareLabels } from './reconciliationShared';

const UNSAVED = 'Enregistrer ou annuler les modifications avant de rapprocher.';

export default function ReservationReconciliationCard({ cardSx, contentSx, pluginBlocks, reloadFinance, formDirty = false }) {
  const block = pluginBlocks ? pluginBlocks['online-payment'] : null;
  const [expanded, setExpanded] = useState(false);
  const [linking, setLinking] = useState(false);
  const [sharesItem, setSharesItem] = useState(null);
  const [penaltyItem, setPenaltyItem] = useState(null);
  const reload = useCallback(async () => { if (reloadFinance) await reloadFinance(); }, [reloadFinance]);
  const actions = useReconciliationActions({ onChanged: reload });

  if (!block || !block.lines || block.lines.length === 0) return null;
  const folded = block.allReconciled && !expanded;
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

        {folded ? (
          <Stack direction="row" sx={{ mt: 1.5, justifyContent: 'space-between', alignItems: 'center' }}>
            <Stack direction="row" sx={{ gap: 1, alignItems: 'center' }}>
              <StatusBadge status="success" label="Rapproché" />
              <Typography variant="body2">Tout est rapproché.</Typography>
            </Stack>
            <Button variant="text" onClick={() => setExpanded(true)} sx={{ minHeight: 44, textTransform: 'none' }}>Voir le détail</Button>
          </Stack>
        ) : (
          <>
            <Box sx={{ mt: 0.5 }}>
              {block.lines.map((item) => (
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
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                {block.allReconciled && <Button variant="text" onClick={() => setExpanded(false)} sx={{ minHeight: 44, textTransform: 'none' }}>Replier</Button>}
                <Button variant="outlined" disabled={formDirty} onClick={() => setLinking(true)} sx={{ minHeight: 44, textTransform: 'none' }}>Rattacher des virements</Button>
              </Stack>
            </Stack>
          </>
        )}
      </CardContent>
      <LinkTransactionDialog
        open={linking} onClose={() => setLinking(false)} reservationId={block.lines[0].reservation.id}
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
