/**
 * PromoCodeUsesDialog — the uses of a code (specs/site/promo-codes.md rule 16): when, what was bought and by whom, the discount, held / confirmed / released, each linking
 * to the fiche the server names. Props: open, code (`{ id, code }`), onClose, onReleased (a use was given back: the page reads its codes again).
 */
import React, { useEffect, useState } from 'react';
import {
  Button, Link, Stack, Typography,
} from '@mui/material';
import { Link as RouterLink } from 'react-router';
import {
  ConfirmDialog, EmptyState, ErrorAlert, FormDialog, LoadingState, StatusBadge, formatCurrency, useToast,
} from '../sdk';
import promoCodesApi from './promoCodesApi';
import { USE_BADGES } from './promoCodesTexts';

const TEXTS = {
  release: 'Libérer', released: 'Utilisation libérée.', title: 'Libérer ce code ?', keep: 'Garder',
  message: (label) => `L’utilisation réservée par ${label}, pas encore payée, redevient disponible.`,
};

export default function PromoCodeUsesDialog({
  open, code, onClose, onReleased,
}) {
  const [uses, setUses] = useState(null);
  const [failed, setFailed] = useState(false);
  const [releasing, setReleasing] = useState(null);
  const { showSuccess, showError } = useToast();

  const load = () => promoCodesApi.uses(code.id).then((data) => setUses(data.uses)).catch(() => setFailed(true));

  useEffect(() => {
    if (!open || !code) return;
    setUses(null);
    setFailed(false);
    load();
  }, [open, code]); // eslint-disable-line react-hooks/exhaustive-deps

  const release = async () => {
    const use = releasing;
    setReleasing(null);
    try {
      await promoCodesApi.releaseUse(code.id, use.id);
      showSuccess(TEXTS.released);
      onReleased();
    } catch (err) {
      showError((err && err.message) || 'L’action n’a pas abouti.');
    }
    load();
  };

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
              <Stack direction={{ xs: 'column', sm: 'row' }} sx={{ justifyContent: 'space-between', alignItems: { xs: 'flex-start', sm: 'center' } }}>
                <Typography variant="body2">{`−${formatCurrency(use.discountCents / 100)}`}</Typography>
                {use.state === 'held' ? <Button size="small" onClick={() => setReleasing({ ...use, label })} sx={{ minHeight: 44 }}>{TEXTS.release}</Button> : null}
              </Stack>
            </Stack>
          );
        })}
      </Stack>
      <ConfirmDialog
        open={Boolean(releasing)} onClose={() => setReleasing(null)} onConfirm={release} title={TEXTS.title}
        message={releasing ? TEXTS.message(releasing.label) : ''} confirmLabel={TEXTS.release} cancelLabel={TEXTS.keep}
      />
    </FormDialog>
  );
}
