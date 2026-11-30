/**
 * UpdateFailedAlert — a failed or rolled-back self-update, as a subject of the home
 * (specs/hosting/self-update-and-releases.md rule 30c). The server decides it shows (an unacknowledged
 * failure exists) and words it; the log tail comes from the version payload. « Voir le journal » is the
 * primary action and unfolds the tail inline, « Réessayer » reopens the update dialog, « J'ai compris »
 * acknowledges the failure so the card goes away.
 */
import React, { useState } from 'react';
import { Box } from '@mui/material';
import useAppUpdate from '../hooks/useAppUpdate';
import AttentionCard from './AttentionCard';
import UpdateDialog from './UpdateDialog';

export default function UpdateFailedAlert({ attention }) {
  const { info, start, starting, acknowledgeFailure } = useAppUpdate();
  const [logOpen, setLogOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const logTail = (info && info.lastFailure && info.lastFailure.logTail) || [];
  const failure = (info && info.lastFailure) || null;
  // Retry only the version the card is about: a newer release goes through « disponible », with its own notes.
  const canRetry = Boolean(failure && failure.retryLabel && info.latest === failure.to && info.updateAvailable && info.selfUpdateSupported);

  return (
    <>
      <AttentionCard
        attention={attention}
        actions={[
          ...(logTail.length > 0
            ? [{ label: logOpen ? 'Masquer le journal' : 'Voir le journal', primary: true, onClick: () => setLogOpen((open) => !open) }]
            : []),
          ...(canRetry ? [{ label: failure.retryLabel, color: 'inherit', onClick: () => setDialogOpen(true) }] : []),
          { label: 'J’ai compris', color: 'inherit', onClick: acknowledgeFailure },
        ]}
      >
        {logOpen && logTail.length > 0 ? (
          <Box
            component="pre"
            data-testid="update-failed-log"
            sx={{
              m: 0, mt: 1, p: 1.5, borderRadius: 1, bgcolor: 'action.hover',
              fontSize: 12, overflowX: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            }}
          >
            {logTail.join('\n')}
          </Box>
        ) : null}
      </AttentionCard>
      {canRetry ? (
        <UpdateDialog
          open={dialogOpen}
          info={info}
          starting={starting}
          onClose={() => setDialogOpen(false)}
          onConfirm={async () => {
            const ok = await start(info.latest);
            if (ok) setDialogOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
