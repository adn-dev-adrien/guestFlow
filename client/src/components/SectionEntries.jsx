/**
 * SectionEntries — the list of a section: the current and upcoming entries first, each with the state the server gave (the first badge of its line, at every width),
 * then the past ones folded under « Passées (n) », most recent first (specs/pricing/closures-absences-split.md rules 6, 9).
 * An empty section shows the empty state with its add action. The component computes nothing: states and texts are the server's.
 *
 * Props:
 *   entries:      Array<{ id, label, status: 'current'|'upcoming'|'past', detail (ReactNode: the period…), badges?: [{ label, status }] }>
 *                 in the server's order (soonest first)
 *   onOpen:       (id) => void
 *   onDelete:     (id) => void
 *   emptyIcon:    ReactNode
 *   emptyTitle:   string
 *   emptyMessage: string
 *   addLabel:     string                the empty state's call to action
 *   onAdd:        () => void
 */
import React, { useState } from 'react';
import { Box, ButtonBase, Collapse, IconButton, Paper, Tooltip, Typography } from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import StatusBadge from './StatusBadge';
import EmptyState from './EmptyState';

const STATE_BADGE = { current: { status: 'success', label: 'En cours' }, upcoming: { status: 'neutral', label: 'À venir' } };

function Row({ entry, onOpen, onDelete }) {
  const state = STATE_BADGE[entry.status];
  return (
    <Box
      sx={{
        display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', alignItems: 'center', gap: 1, pl: 2, pr: 0.5, borderTop: 1, borderColor: 'divider',
        transition: 'background-color 150ms ease-out', '&:hover': { bgcolor: 'action.hover' }, '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
      }}
    >
      <ButtonBase
        onClick={() => onOpen(entry.id)}
        aria-label={`Modifier ${entry.label}`}
        sx={{ display: 'block', textAlign: 'left', py: 1.5, minWidth: 0, borderRadius: 1 }}
      >
        <Typography variant="body2" sx={{ fontWeight: entry.status === 'past' ? 500 : 600, color: entry.status === 'past' ? 'text.secondary' : 'text.primary' }}>{entry.label}</Typography>
        <Box sx={{ color: 'text.secondary', fontSize: '0.9rem', fontVariantNumeric: 'tabular-nums' }}>{entry.detail}</Box>
        {(state || (entry.badges && entry.badges.length > 0)) && (
          <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', mt: 0.75 }}>
            {state && <StatusBadge status={state.status} label={state.label} />}
            {(entry.badges || []).map((b) => <StatusBadge key={b.label} status={b.status} label={b.label} />)}
          </Box>
        )}
      </ButtonBase>
      <Tooltip title="Supprimer">
        <IconButton color="error" onClick={() => onDelete(entry.id)} aria-label={`Supprimer ${entry.label}`}>
          <DeleteIcon fontSize="small" />
        </IconButton>
      </Tooltip>
    </Box>
  );
}

export default function SectionEntries({
  entries, onOpen, onDelete, emptyIcon, emptyTitle, emptyMessage, addLabel, onAdd,
}) {
  const [showPast, setShowPast] = useState(false);
  if (entries.length === 0) {
    return (
      <Paper sx={{ borderRadius: '14px' }}>
        <EmptyState icon={emptyIcon} title={emptyTitle} message={emptyMessage} actionLabel={addLabel} onAction={onAdd} py={4} />
      </Paper>
    );
  }
  const live = entries.filter((e) => e.status !== 'past');
  const past = entries.filter((e) => e.status === 'past').reverse();
  return (
    <Paper sx={{ borderRadius: '14px', overflow: 'hidden' }}>
      <Typography variant="subsectionHeader" component="h3" sx={{ px: 2, pt: 1.5, pb: 0.5 }}>En cours et à venir</Typography>
      {live.length === 0
        ? <Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 2 }}>Rien à venir.</Typography>
        : live.map((entry) => <Row key={entry.id} entry={entry} onOpen={onOpen} onDelete={onDelete} />)}
      {past.length > 0 && (
        <>
          <ButtonBase
            onClick={() => setShowPast((v) => !v)}
            aria-expanded={showPast}
            sx={{ width: '100%', justifyContent: 'flex-start', gap: 1, px: 2, minHeight: 48, borderTop: 1, borderColor: 'divider', color: 'text.secondary', fontWeight: 500 }}
          >
            <ChevronRightIcon sx={{ fontSize: 18, transition: 'transform 200ms cubic-bezier(0.2, 0, 0, 1)', transform: showPast ? 'rotate(90deg)' : 'none', '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }} />
            <Typography variant="body2" sx={{ fontWeight: 500 }}>Passées ({past.length})</Typography>
          </ButtonBase>
          <Collapse in={showPast} unmountOnExit>
            {past.map((entry) => <Row key={entry.id} entry={entry} onOpen={onOpen} onDelete={onDelete} />)}
          </Collapse>
        </>
      )}
    </Paper>
  );
}
