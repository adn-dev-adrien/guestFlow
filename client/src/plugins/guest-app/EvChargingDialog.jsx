/**
 * EvChargingDialog — « Prise VE », who pays for the garage socket (specs/guest-app/guest-app-ev-charging.md rules 4, 7, 11, 13c-13d),
 * opened by the home's line and by the fiche's page bar.
 *
 * One radio list, « Votre véhicule » then the stays in residence; « À partir de quand ? » only when the payer changes while a plug-in session
 * can be taken back. Every figure and sentence is the server's (`GET /api/guest-app/ev-charging`, `PUT …/payer`).
 *
 * Props: open, onClose,
 *        reservationId (the fiche's stay, preselected when it may pay),
 *        heldReason (why nothing may be changed now, e.g. an unsaved fiche),
 *        onChanged (called after a successful change).
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Alert, Box, FormControl, FormControlLabel, FormLabel, Radio, RadioGroup, Stack, Typography,
} from '@mui/material';
import { ErrorAlert, FormDialog, LoadingState, useToast } from '../sdk';
import guestAppApi from './guestAppApi';
import useEvCharging from './useEvCharging';

const OWNER_KEY = 'owner';
const rowSx = { alignItems: 'flex-start', m: 0, minHeight: 52, py: 0.5 };
const figures = { fontVariantNumeric: 'tabular-nums' };

function Choice({ value, label, caption }) {
  return (
    <FormControlLabel
      value={value}
      control={<Radio />}
      sx={rowSx}
      label={(
        <Box sx={{ pt: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
          <Typography component="span" sx={{ display: 'block' }}>{label}</Typography>
          {caption && <Typography component="span" variant="body2" color="text.secondary" sx={{ display: 'block', ...figures }}>{caption}</Typography>}
        </Box>
      )}
    />
  );
}

/** The rows of the list: nobody, then the stays that may pay. A silent house keeps only nobody and the current payer (rule 7). */
function choicesOf(view) {
  const { payer } = view;
  const stays = view.refusal ? [] : view.candidates;
  const listed = payer && !stays.some((c) => c.reservationId === payer.reservationId) ? [payer, ...stays] : stays;
  return [
    { key: OWNER_KEY, target: null, label: view.ownerLabel, caption: 'Rien n’est facturé' },
    ...listed.map((c) => ({
      key: String(c.reservationId),
      target: c.reservationId,
      name: c.guestName,
      label: c.guestName,
      caption: payer && c.reservationId === payer.reservationId ? `${c.lodgingName} · ${payer.energyLabel} · ${payer.amountLabel}` : c.lodgingName,
    })),
  ];
}

export default function EvChargingDialog({
  open, onClose, reservationId, heldReason, onChanged,
}) {
  const { view, error, reload } = useEvCharging();
  const { showSuccess } = useToast();
  const [picked, setPicked] = useState(null);
  const [from, setFrom] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState(null);
  const [notice, setNotice] = useState(null);
  const [flagged, setFlagged] = useState(null);

  const payer = view && view.payer;
  const current = payer ? String(payer.reservationId) : OWNER_KEY;
  const usable = Boolean(view && view.configured);
  const choices = usable ? choicesOf(view) : [];
  const preset = choices.some((c) => c.key === String(reservationId)) ? String(reservationId) : current;
  const choice = picked ?? preset;
  const selected = choices.find((c) => c.key === choice);
  const changed = Boolean(selected) && selected.key !== current;
  const session = payer && view.session && view.session.movable ? view.session : null;
  const asksWhen = changed && Boolean(session);

  // Rule 13c — the question on screen was about this payer and this session. When either moves, nothing is assumed: back to the
  // current payer, and the operator chooses again (« depuis le branchement » never becomes « maintenant »).
  const since = session ? session.since : null;
  const asked = useRef(null);
  useEffect(() => {
    const before = asked.current;
    asked.current = asksWhen ? { current, since } : null;
    if (!before || (before.current === current && before.since === since)) return;
    asked.current = null;
    setPicked(current);
    setFrom('');
    if (before.current !== current) setNotice('Le payeur a changé entre-temps : choisir à nouveau.');
    else setNotice(since ? 'Une autre recharge a commencé : choisir à nouveau.' : 'La recharge est terminée, elle ne peut plus être reprise : choisir à nouveau.');
  }, [asksWhen, current, since]);

  if (flagged) {
    return (
      <FormDialog open={open} onClose={onClose} title="Prise VE" hideSubmit cancelLabel="Fermer" maxWidth="xs">
        <Alert severity="warning" sx={figures}>{[flagged.message, ...flagged.notes].filter(Boolean).join(' · ')}</Alert>
      </FormDialog>
    );
  }

  let submitLabel = 'Enregistrer';
  if (changed) submitLabel = selected.target === null ? 'Arrêter la facturation' : `Facturer à ${selected.name}`;

  const submit = async () => {
    setBusy(true);
    setRefusal(null);
    try {
      const out = await guestAppApi.setEvPayer(selected.target, { fromSession: asksWhen && from === 'plug', expectedPayerId: payer ? payer.reservationId : null });
      if (onChanged) onChanged();
      if (out && out.flag) {
        setFlagged({ message: out.message, notes: out.notes || [] });
      } else {
        showSuccess((out && out.message) || (selected.target === null ? 'Facturation arrêtée' : `La recharge est facturée à ${selected.name}`));
        onClose();
      }
    } catch (err) {
      setRefusal(err.message || 'Le changement n’a pas pu être enregistré.');
      reload();
    } finally {
      setBusy(false);
    }
  };

  let body;
  if (!view) body = error ? <ErrorAlert message="Impossible de lire la prise VE." onRetry={reload} /> : <LoadingState variant="skeleton" rows={3} />;
  else if (!usable) body = <Typography color="text.secondary">Aucune prise de recharge n’est choisie : Studio › Établissement › Recharge VE.</Typography>;
  else {
    body = (
      <Stack spacing={2}>
        <Typography variant="body2" color="text.secondary" sx={figures}>
          {[view.socket.stateLabel, view.price.label].filter(Boolean).join(' · ')}
        </Typography>
        {view.refusal && <Alert severity="warning">{view.refusal.message}</Alert>}
        {heldReason && <Alert severity="info">{heldReason}</Alert>}
        {refusal && <Alert severity="error">{refusal}</Alert>}
        {notice && !refusal && <Alert severity="warning">{notice}</Alert>}
        {picked && !selected && <Alert severity="warning">Ce séjour n’est plus proposé : choisir à nouveau.</Alert>}
        <FormControl>
          <FormLabel id="ev-payer-label">Qui paie la recharge ?</FormLabel>
          <RadioGroup
            aria-labelledby="ev-payer-label"
            value={selected ? choice : ''}
            onChange={(event) => { setPicked(event.target.value); setFrom(''); setRefusal(null); setNotice(null); }}
          >
            {choices.map((c) => <Choice key={c.key} value={c.key} label={c.label} caption={c.caption} />)}
          </RadioGroup>
        </FormControl>
        {asksWhen && (
          <FormControl>
            <FormLabel id="ev-from-label">À partir de quand ?</FormLabel>
            <RadioGroup aria-labelledby="ev-from-label" value={from} onChange={(event) => setFrom(event.target.value)}>
              <Choice value="plug" label={session.fromLabel} caption={`${payer.guestName} ne paie rien à partir de là`} />
              <Choice value="now" label="À partir de maintenant" caption={`${payer.guestName} garde ses ${payer.energyLabel} · ${payer.amountLabel}`} />
            </RadioGroup>
          </FormControl>
        )}
      </Stack>
    );
  }

  return (
    <FormDialog
      open={open}
      // The answer of a change under way must be read: a flagged close asks for a line by hand.
      onClose={busy ? undefined : onClose}
      title="Prise VE"
      maxWidth="xs"
      submitLabel={submitLabel}
      onSubmit={submit}
      submitBusy={busy}
      submitDisabled={!changed || (asksWhen && !from) || Boolean(heldReason)}
      hideSubmit={!usable}
      cancelLabel={usable ? 'Annuler' : 'Fermer'}
    >
      {body}
    </FormDialog>
  );
}
