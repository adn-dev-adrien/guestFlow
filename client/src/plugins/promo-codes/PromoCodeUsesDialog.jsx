/**
 * PromoCodeUsesDialog — the uses of a code (specs/site/promo-codes.md rule 16): when, what was bought and by whom, the discount, held / confirmed / released, each linking
 * to the fiche the server names. Props: open, code (`{ id, code }`), onClose.
 */
import React, { useEffect, useState } from 'react';
import {
  Link, Stack, Typography,
} from '@mui/material';
import { Link as RouterLink } from 'react-router';
import {
  EmptyState, ErrorAlert, FormDialog, LoadingState, StatusBadge, formatCurrency,
} from '../sdk';
import promoCodesApi from './promoCodesApi';
import { USE_BADGES } from './promoCodesTexts';

export default function PromoCodeUsesDialog({ open, code, onClose }) {
  const [uses, setUses] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open || !code) return;
    setUses(null);
    setFailed(false);
    promoCodesApi.uses(code.id).then((data) => setUses(data.uses)).catch(() => setFailed(true));
  }, [open, code]);

  return (
    <FormDialog open={open} onClose={onClose} title={code ? `Utilisations de ${code.code}` : 'Utilisations'} hideSubmit cancelLabel="Fermer">
      {failed ? <ErrorAlert message="Les utilisations n’ont pas pu être chargées." /> : null}
      {!failed && uses === null ? <LoadingState /> : null}
      {uses && uses.length === 0 ? <EmptyState message="Ce code n’a pas encore servi." /> : null}
      <Stack spacing={1.5} sx={{ pt: 1 }}>
        {(uses || []).map((use) => {
          const badge = USE_BADGES[use.state] || USE_BADGES.held;
          const label = use.subject.label || use.ref;
          return (
            <Stack key={use.id} spacing={0.25} sx={{ borderBottom: 1, borderColor: 'divider', pb: 1.5 }}>
              <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center' }} spacing={1}>
                {use.subject.path ? <Link component={RouterLink} to={use.subject.path} sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{label}</Link> : <Typography fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{label}</Typography>}
                <StatusBadge status={badge.status} label={badge.label} />
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                {[new Date(use.at).toLocaleDateString('fr-FR'), use.subject.clientName].filter(Boolean).join(' · ')}
              </Typography>
              <Typography variant="body2">{`−${formatCurrency(use.discountCents / 100)}`}</Typography>
            </Stack>
          );
        })}
      </Stack>
    </FormDialog>
  );
}
