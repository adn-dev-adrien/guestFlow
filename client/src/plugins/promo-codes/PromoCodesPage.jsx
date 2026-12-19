/**
 * PromoCodesPage — « Codes promo » (specs/site/promo-codes.md rules 3, 15-17): one card per code — code, value, window, products in words, state, uses and the discount granted,
 * all read from the server; finished codes sit behind « Afficher les terminés (n) ». Create and edit in a `FormDialog` (full screen on `xs`), the uses of a code in another.
 * Admin only (`index.js`).
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  Box, Button, Card, CardContent, Stack, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import {
  ConfirmDialog, DataPageScaffold, EmptyState, StatusBadge, useToast,
} from '../sdk';
import promoCodesApi from './promoCodesApi';
import PromoCodeDialog from './PromoCodeDialog';
import PromoCodeUsesDialog from './PromoCodeUsesDialog';
import {
  FINISHED_STATES, STATE_BADGES, TEXTS, valueText, windowText,
} from './promoCodesTexts';

function CodeCard({ code, onAction }) {
  const action = (sx = {}) => ({ size: 'small', sx: { minHeight: 44, px: 1.5, ...sx } });
  return (
    <Card variant="outlined">
      <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
        <Stack direction="row" spacing={1} sx={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <Box sx={{ minWidth: 0 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Typography variant="h6" component="h2" sx={{ fontWeight: 700, letterSpacing: 0.5, overflowWrap: 'anywhere' }}>{code.code}</Typography>
              <StatusBadge status={STATE_BADGES[code.state] || 'neutral'} label={code.stateLabel} />
            </Stack>
            <Typography variant="body1" sx={{ fontWeight: 600 }}>{valueText(code)}</Typography>
          </Box>
        </Stack>
        <Typography variant="body2" color="text.secondary">{windowText(code)}</Typography>
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{code.targetWords.join(' — ')}</Typography>
        <Stack direction="row" spacing={2} sx={{ mt: 0.5, flexWrap: 'wrap' }}>
          <Typography variant="body2">{TEXTS.uses(code.used, code.maxUses)}</Typography>
          <Typography variant="body2" color="text.secondary">{TEXTS.granted(code.discountCents)}</Typography>
        </Stack>
        {code.note ? <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>{code.note}</Typography> : null}
        <Stack direction="row" sx={{ mt: 1, ml: -1.5, flexWrap: 'wrap', columnGap: 0.5 }}>
          <Button {...action()} onClick={() => onAction('edit', code)}>{TEXTS.menu.edit}</Button>
          <Button {...action()} onClick={() => onAction('uses', code)}>{TEXTS.menu.uses}</Button>
          <Button {...action()} onClick={() => onAction('toggle', code)}>{code.disabled ? TEXTS.menu.enable : TEXTS.menu.disable}</Button>
          {code.deletable ? <Button {...action()} color="error" onClick={() => onAction('remove', code)}>{TEXTS.menu.remove}</Button> : null}
        </Stack>
      </CardContent>
    </Card>
  );
}

export default function PromoCodesPage() {
  const { showError } = useToast();
  const [codes, setCodes] = useState(null);
  const [failed, setFailed] = useState(false);
  const [showEnded, setShowEnded] = useState(false);
  const [editing, setEditing] = useState(undefined);
  const [usesOf, setUsesOf] = useState(null);
  const [removing, setRemoving] = useState(null);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setCodes((await promoCodesApi.list()).codes);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function onAction(action, code) {
    if (action === 'edit') setEditing(code);
    else if (action === 'uses') setUsesOf(code);
    else if (action === 'remove') setRemoving(code);
    else {
      try {
        await promoCodesApi.update(code.id, { disabled: !code.disabled });
        await load();
      } catch (e) {
        showError(e.message);
      }
    }
  }

  async function confirmRemove() {
    try {
      await promoCodesApi.remove(removing.id);
      setRemoving(null);
      await load();
    } catch (e) {
      setRemoving(null);
      showError(e.message);
    }
  }

  const running = (codes || []).filter((c) => !FINISHED_STATES.includes(c.state));
  const finished = (codes || []).filter((c) => FINISHED_STATES.includes(c.state));
  const shown = showEnded ? [...running, ...finished] : running;

  return (
    <>
      <DataPageScaffold
        title={TEXTS.title}
        actionLabel={TEXTS.create}
        actionIcon={<AddIcon />}
        onAction={() => setEditing(null)}
        loading={codes === null && !failed}
        error={failed ? TEXTS.loadError : false}
        onRetry={load}
        hasItems
        body={codes ? (
          <Stack spacing={1.5} sx={{ p: { xs: 1.5, sm: 0 } }}>
            {shown.length === 0 ? <EmptyState message={TEXTS.empty} /> : shown.map((code) => <CodeCard key={code.id} code={code} onAction={onAction} />)}
            {finished.length ? (
              <Button onClick={() => setShowEnded((v) => !v)} sx={{ minHeight: 44, alignSelf: 'center' }}>{showEnded ? TEXTS.hideEnded : TEXTS.showEnded(finished.length)}</Button>
            ) : null}
          </Stack>
        ) : null}
      />
      <PromoCodeDialog
        open={editing !== undefined}
        code={editing || null}
        onClose={() => setEditing(undefined)}
        onSaved={() => { setEditing(undefined); load(); }}
      />
      <PromoCodeUsesDialog open={Boolean(usesOf)} code={usesOf} onClose={() => setUsesOf(null)} onReleased={load} />
      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        onConfirm={confirmRemove}
        title="Supprimer le code"
        message={removing ? TEXTS.confirmRemove(removing.code) : ''}
        confirmLabel="Supprimer"
      />
    </>
  );
}
