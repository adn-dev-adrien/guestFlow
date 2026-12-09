/**
 * SasLaunchButton — the button that opens a stay's or a session's arrival / departure SAS from a card or a tile
 * (specs/sas/arrival-departure-sas.md rule 1, specs/planning/dashboard-events-fiche-and-sas.md rule 4): a checklist icon, a green check
 * once the SAS is done (still clickable to review it). A click never reaches the card or tile around it.
 * The state is the server's: `done` and `lock` come from the payload; the button compares no date.
 *
 * Props:
 *   side       'arrival' | 'departure'                    picks the words (« Accueil » / « Départ »)
 *   done?      boolean                                    the SAS is done: green check, « Revoir … »
 *   lock?      'done' | 'past' | 'future' | null          the reception lock: the button is disabled and its tooltip gives the reason
 *   lockMode?  key of `sasLockTooltip`                    the wording of the lock reason (default: `side`; 'session' / 'sessionDeparture' for a bath session)
 *   onOpen     () => void                                 opens the SAS
 *   compact?   boolean                                    a 44 px button for a tile body instead of the 56 px card button
 */
import React from 'react';
import { IconButton, Tooltip } from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ChecklistIcon from '@mui/icons-material/Checklist';
import { sasLockTooltip } from '../constants/receptionSasLock';

const LABELS = {
  arrival: { open: 'Accueil', review: 'Revoir l’accueil' },
  departure: { open: 'Départ', review: 'Revoir le départ' },
};

export function sasButtonLabel({ side, done, lock, lockMode }) {
  if (lock) return sasLockTooltip(lockMode || side, lock);
  return (LABELS[side] || LABELS.arrival)[done ? 'review' : 'open'];
}

export default function SasLaunchButton({
  side, done = false, lock = null, lockMode, onOpen, compact = false,
}) {
  const label = sasButtonLabel({ side, done, lock, lockMode });
  const Icon = done ? CheckCircleIcon : ChecklistIcon;
  return (
    <Tooltip title={label}>
      <span data-no-open>
        <IconButton
          color={done ? 'success' : 'primary'}
          disabled={Boolean(lock)}
          onClick={(e) => { e.stopPropagation(); onOpen(); }}
          aria-label={label}
          sx={{ p: compact ? 0.75 : 1 }}
        >
          <Icon sx={{ fontSize: compact ? 32 : 40 }} />
        </IconButton>
      </span>
    </Tooltip>
  );
}
