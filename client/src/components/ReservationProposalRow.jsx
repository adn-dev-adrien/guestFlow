/**
 * ReservationProposalRow — one pending iCal proposal on a home approval card: a dismiss cross at the top right, the
 * guest line linking to the reservation (disabled once it is deleted), the proposal's detail lines, and one action
 * button.
 *
 * Props:
 *  - alert: `{ id, reservationId, reservationExists, clientName, propertyName }` written by the server.
 *  - dismissLabel: tooltip and aria-label of the cross.
 *  - busy: true while a request for this alert is in flight (disables both controls).
 *  - onDismiss(), onAction(): the cross and the action button.
 *  - actionLabel, actionColor, actionIcon: the action button (`color` of MUI `Button`, an icon element).
 *  - children: the detail lines shown under the guest line.
 */
import React from 'react';
import {
  Box, Typography, Button, IconButton, Tooltip,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import ReservationLinkLine from './ReservationLinkLine';

export default function ReservationProposalRow({
  alert, dismissLabel, busy, onDismiss, onAction, actionLabel, actionColor, actionIcon, children,
}) {
  return (
    <Box sx={{ position: 'relative', pr: 5 }}>
      <Tooltip title={dismissLabel}>
        <span>
          <IconButton
            size="small"
            onClick={onDismiss}
            disabled={busy}
            sx={{ position: 'absolute', top: 0, right: 0 }}
            aria-label={dismissLabel}
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        </span>
      </Tooltip>
      <ReservationLinkLine reservationId={alert.reservationId} clientName={alert.clientName} disabled={!alert.reservationExists}>
        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
          {alert.clientName}
          {alert.propertyName ? ` · ${alert.propertyName}` : ''}
          {!alert.reservationExists && (
            <Typography component="span" variant="caption" color="error" sx={{ ml: 1 }}>
              (réservation supprimée)
            </Typography>
          )}
        </Typography>
      </ReservationLinkLine>
      {children}
      <Box sx={{ mt: 1, display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 1 }}>
        <Button
          size="small"
          variant="contained"
          color={actionColor}
          startIcon={actionIcon}
          onClick={onAction}
          disabled={busy || !alert.reservationExists}
        >
          {actionLabel}
        </Button>
      </Box>
    </Box>
  );
}
