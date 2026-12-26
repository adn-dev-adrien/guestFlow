import React, { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, Box, Typography, Stack, Divider, Button,
  Checkbox, FormControlLabel, TextField, MenuItem, RadioGroup, Radio, FormControl, FormLabel,
  Alert, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import DeleteIcon from '@mui/icons-material/Delete';
import DateField from '../DateField';
import QuantityField from '../QuantityField';
import ErrorAlert from '../ErrorAlert';
import FocusKeeper from '../FocusKeeper';
import { formatCurrency } from '../../utils/formatters';
import { localIsoToday } from '../../utils/isoDay';
import { evaluateArithmetic } from '../../utils/arithmetic';
import { reservationsApi } from '../../services/reservationsApi';
import useLatestPreview from '../../hooks/useLatestPreview';
import useMoneyCommit, { MoneyActions, PreviewFailure } from '../../hooks/useMoneyCommit';
import IconAction from '../IconAction';

/**
 * « Nouveau remboursement » — specs/payments/reservation-refunds.md §6.
 *
 * An avoir: the operator ticks the billed prestations being given back (the server ships them, caps
 * included, in `refundableLines`), optionally adds a free line, and closes with a date + a means.
 * Feature-local by design — it reads a reservation's billed register and writes a reversed movement.
 *
 * The client never decides money (specs/payments/refund-and-complement-math-on-the-server.md): the draft is asked to
 * `POST /refunds/preview` (the post's own judge, `useLatestPreview`), and the total, the amounts, the lines over their ceiling and the
 * refusal are what the answer says. The save is enabled only on a fresh answer that allows it (`useMoneyCommit`); the post judges again.
 *
 * Props:
 *  - `open`, `onClose()`, `reservationId` — the stay the preview and the save are asked for
 *  - `refundableLines` — `[{ key, label, bucket, quantity, unitPrice, billedTtc, refundedTtc, requalifiedTtc, refundableTtc, availableTtc }]`
 *    (`requalifiedTtc`: what a cancellation kept as an indemnity, never given back; `acquired`: a cancelled stay's insurance line, kept by the establishment (cancellation-insurance rule 38), tickable by hand; `capByMethod`: the ceiling of the line for each
 *    means, rule 51 — « Max X » reads it)
 *  - `overpaymentTtc` — the server's trop-perçu (rule 34); when > 0 the dialog opens with a free line
 *    « Trop-perçu » set to it, which the operator may change.
 *  - `overpaymentLines` — the same amount split by poste by the server (rule 35,
 *    `[{ bucket, label, amountTtc }]`): one « Trop-perçu » line per poste, so a tax paid too much is
 *    refunded on the tax. Wins over `overpaymentTtc` when present.
 *  - `defaultMethod` — the means the dialog opens on (`transfer` by default; `internal` for a trop-perçu
 *    taken « caisse interne »), which the operator can change.
 *  - `cashPart` — `{ amountTtc, restTtc, lines }` when cash notes took only part of the trop-perçu (pricing-components rule 112):
 *    the dialog opens on that part « Caisse interne » (its lines), and says what is left to refund afterwards by the means it came by.
 *    The announcement shows only while the means stays « Caisse interne » and the lines are the ones it opened with (amount, poste,
 *    no line added, removed or ticked): it describes that proposal, not what the operator typed since.
 *  - `openOverpaymentTtc`, `onUseOverpayment()` — a trop-perçu still open on the stay (the ledger's row, rule 44),
 *    when the dialog was NOT opened on it: a warning with an action that reopens the dialog on the trop-perçu.
 *    A refund of a sold line stays independent of it.
 *  - `onSubmit(payload)` — throws an Error carrying the server message when the API refuses.
 *
 * Amounts are typed as text (« 12,5 » accepted, rule 37) and sent as typed; the stepper sends a quantity. The answer says whether an
 * amount is a whole number of units (the stepper) or « Montant libre » — never a fractional quantity. The ceiling shows under each
 * amount, and a refused total says why right above the save button.
 */

const METHODS = [
  { value: 'transfer', label: 'Virement' },
  { value: 'cash', label: 'Espèces' },
  { value: 'card', label: 'Carte' },
  { value: 'internal', label: 'Caisse interne', caption: 'hors comptabilité' },
];

const FREE_LINE_BUCKETS = [
  { value: 'options', label: 'Prestation complémentaire' },
  { value: 'accommodation', label: 'Hébergement' },
  { value: 'resources', label: 'Activité' },
  { value: 'touristTax', label: 'Taxe de séjour' },
];

// NaN when the text is not an amount, so an unreadable entry blocks the save instead of counting 0.
const parseAmount = (text) => {
  if (String(text ?? '').trim() === '') return 0;
  const v = evaluateArithmetic(text);
  return v == null ? NaN : v;
};
const amountText = (n) => Number(n || 0).toFixed(2).replace('.', ',');
const DECIMAL_INPUT = { htmlInput: { inputMode: 'decimal' } };
const NOTHING_COLLECTED = 'Rien d’encaissé sur cette ligne.';

export default function RefundDialog({
  open, onClose, reservationId, refundableLines = [], overpaymentTtc = 0, overpaymentLines = null, defaultMethod = 'transfer', cashPart = null, openOverpaymentTtc = 0, onUseOverpayment, onSubmit,
}) {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));

  // key → { text } (an amount as typed) or { text, quantity } (driven by the stepper: the field shows the server's amount once answered)
  const [selected, setSelected] = useState({});
  const [freeLines, setFreeLines] = useState([]);
  // The free lines the dialog opened on (rule 112): the cash-part announcement describes them, not what the operator typed since.
  const [openedLines, setOpenedLines] = useState([]);
  const [refundDate, setRefundDate] = useState(localIsoToday());
  const [method, setMethod] = useState('transfer');
  const [providerRefundRef, setProviderRefundRef] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelected({});
    const cashSplit = cashPart && Array.isArray(cashPart.lines) ? cashPart.lines.filter((l) => Number(l.amountTtc) > 0) : [];
    const split = cashSplit.length > 0 ? cashSplit : (Array.isArray(overpaymentLines) ? overpaymentLines.filter((l) => Number(l.amountTtc) > 0) : []);
    const opened = split.length > 0
      ? split.map((l) => ({ label: 'Trop-perçu', bucket: l.bucket, amount: amountText(l.amountTtc) }))
      : (overpaymentTtc > 0 ? [{ label: 'Trop-perçu', bucket: 'accommodation', amount: amountText(overpaymentTtc) }] : []);
    setFreeLines(opened);
    setOpenedLines(opened);
    setRefundDate(localIsoToday());
    setMethod(cashSplit.length > 0 ? 'internal' : defaultMethod);
    setReason('');
    setError('');
    setBusy(false);
  }, [open, overpaymentTtc, overpaymentLines, defaultMethod, cashPart]);

  const capOf = (line) => line.capByMethod[method];

  const toggleLine = (line, checked) => {
    setSelected((prev) => {
      const next = { ...prev };
      if (!checked) delete next[line.key];
      // Ticking a line pre-fills the whole refundable part — the common case is « give it all back ».
      else next[line.key] = { text: amountText(capOf(line)) };
      return next;
    });
  };

  const setLineAmount = (line, text) => setSelected((prev) => ({ ...prev, [line.key]: { text } }));

  const setLineQuantity = (line, rawQuantity) => {
    const quantity = Math.max(0, Math.floor(Number(rawQuantity) || 0));
    setSelected((prev) => ({ ...prev, [line.key]: { text: prev[line.key].text, quantity } }));
  };

  const freeAmounts = freeLines.map((l) => parseAmount(l.amount));
  const unreadable = Object.values(selected).some((l) => l.quantity == null && !Number.isFinite(parseAmount(l.text)))
    || freeAmounts.some((v) => !Number.isFinite(v));
  // A free line with an amount but no label would be dropped by the server's own rule: refused here, never
  // counted in a total that is not the one recorded (specs/payments/reservation-refunds.md rule 41).
  const unlabeledFreeLine = (l, i) => Number.isFinite(freeAmounts[i]) && freeAmounts[i] > 0 && !String(l.label || '').trim();
  const missingLabel = freeLines.some(unlabeledFreeLine);
  const lines = [
    // In the register's order, so the same ticks always make the same draft.
    ...refundableLines.filter((line) => selected[line.key]).map(({ key }) => (selected[key].quantity != null ? { key, quantity: selected[key].quantity } : { key, amountTtc: parseAmount(selected[key].text) })),
    ...freeLines
      .map((l, i) => ({ ...l, amountTtc: freeAmounts[i] }))
      .filter((l) => String(l.label || '').trim() && l.amountTtc > 0)
      .map((l) => ({ label: l.label.trim(), bucket: l.bucket, amountTtc: l.amountTtc })),
  ];
  // Opened on a trop-perçu: the server caps the refund at what is still over-collected (rule 42).
  const draft = { refundDate, method, ...(overpaymentTtc > 0 ? { fromOverpayment: true, overpaymentTtc } : {}), lines };
  const preview = useLatestPreview({
    fetcher: (d) => reservationsApi.previewReservationRefund(reservationId, d.body),
    draft: { body: draft },
    enabled: open && Boolean(reservationId) && !unreadable && !missingLabel && lines.length > 0,
    scope: reservationId,
    resetKey: open ? String(reservationId) : 'closed',
  });
  const shown = preview.data;
  const answerOf = (key) => (shown ? shown.lines.find((l) => l.key === key) : undefined);
  const total = shown ? shown.totalTtc : 0;
  let refusal = null;
  if (unreadable) refusal = { tone: 'error', text: 'Montant illisible.' };
  else if (missingLabel) refusal = { tone: 'error', text: 'Libellé manquant.' };
  else if (shown && shown.refusal) refusal = shown.refusal;
  const commit = useMoneyCommit({ previews: [preview], questions: [Boolean(preview.fresh && shown && shown.canSubmit), !unreadable, !missingLabel] });

  const submit = async () => {
    if (!commit.ready) return;
    setError('');
    setBusy(true);
    try {
      await onSubmit({
        ...draft,
        reason: reason.trim(),
        ...(method === 'card' && providerRefundRef.trim() ? { providerRefundRef: providerRefundRef.trim() } : {}),
      });
      onClose();
    } catch (err) {
      setError(err.message || 'Le remboursement n’a pas pu être enregistré.');
    } finally {
      setBusy(false);
    }
  };

  const cashPartUntouched = Object.keys(selected).length === 0 && freeLines.length === openedLines.length
    && freeLines.every((l, i) => l.amount === openedLines[i].amount && l.bucket === openedLines[i].bucket);

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" fullScreen={isMobile}>
      <DialogTitle>Nouveau remboursement</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          {error && <ErrorAlert message={error} />}
          {/* Rule 112 (loop t8 UI8-4, loop t9 UI9-2) — the announcement holds while the dialog gives the cash part back « Caisse interne »,
              on the lines it opened with: another means, another amount, another line or a ticked line drop it. */}
          {overpaymentTtc > 0 && cashPart && Number(cashPart.amountTtc) > 0 && method === 'internal' && cashPartUntouched && (
            <Alert severity="info">
              {formatCurrency(cashPart.amountTtc)} payés en espèces : rendus en caisse interne. Reste {formatCurrency(cashPart.restTtc)} à rembourser ensuite.
            </Alert>
          )}
          {!(overpaymentTtc > 0) && openOverpaymentTtc > 0 && onUseOverpayment && (
            <Alert
              severity="warning"
              action={<Button color="inherit" size="small" onClick={onUseOverpayment} aria-label="Rembourser le trop-perçu" sx={{ minHeight: 44, whiteSpace: 'nowrap' }}>Rembourser</Button>}
            >
              Un trop-perçu de {formatCurrency(openOverpaymentTtc)} est ouvert.
            </Alert>
          )}

          <Box>
            <Typography variant="subsectionHeader" sx={{ mb: 1 }}>Prestations facturées</Typography>
            {refundableLines.length === 0 && (
              <Typography variant="body2" color="text.secondary">
                Plus rien n’est remboursable sur cette réservation.
              </Typography>
            )}
            <Stack spacing={1}>
              {refundableLines.map((line) => {
                const picked = selected[line.key];
                const cap = capOf(line);
                const answered = answerOf(line.key);
                // The server's amount shows in the field once it answered a stepper move; until then the previous text stays.
                const fieldText = picked && picked.quantity != null && preview.fresh && answered ? amountText(answered.amountTtc) : picked && picked.text;
                const quantity = picked && (picked.quantity != null ? picked.quantity : answered && answered.quantity);
                return (
                  <Box
                    key={line.key}
                    sx={{
                      display: 'flex', gap: 1, alignItems: { xs: 'stretch', sm: 'center' },
                      justifyContent: 'space-between', flexDirection: { xs: 'column', sm: 'row' },
                    }}
                  >
                    <FormControlLabel
                      sx={{ m: 0, flex: 1 }}
                      control={<Checkbox checked={Boolean(picked)} disabled={!picked && cap <= 0} onChange={(e) => toggleLine(line, e.target.checked)} />}
                      label={(
                        <Box>
                          <Typography variant="body2">{line.label}</Typography>
                          <Typography variant="caption" color="text.secondary">
                            Facturé {formatCurrency(line.billedTtc)}
                            {/* La taxe de séjour se rembourse À LA NUIT : le libellé annonce l'unité
                                que le sélecteur manipule (specs/payments/reservation-refunds.md §3.5). */}
                            {line.unitLabel && line.quantity > 0 && line.unitPrice > 0
                              && ` · ${line.quantity} ${line.unitLabel}${line.quantity > 1 ? 's' : ''} à ${formatCurrency(line.unitPrice)}`}
                            {line.refundedTtc > 0 && ` · déjà remboursé ${formatCurrency(line.refundedTtc)}`}
                            {line.requalifiedTtc > 0 && ` · requalifié ${formatCurrency(line.requalifiedTtc)}`}
                            {line.acquired && ' · conservée par l’établissement'}
                            {cap <= 0 && ` · ${NOTHING_COLLECTED}`}
                          </Typography>
                        </Box>
                      )}
                    />
                    {picked && (
                      <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start' }}>
                        {line.unitPrice > 0 && quantity !== undefined && (quantity != null ? (
                          <QuantityField
                            value={quantity}
                            min={0}
                            onCommit={(v) => setLineQuantity(line, v)}
                          />
                        ) : (
                          <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center', whiteSpace: 'nowrap' }}>
                            Montant libre
                          </Typography>
                        ))}
                        <TextField
                          size="small"
                          label="Montant"
                          value={fieldText}
                          onChange={(e) => setLineAmount(line, e.target.value)}
                          error={(picked.quantity == null && !Number.isFinite(parseAmount(picked.text))) || Boolean(answered && answered.refused)}
                          helperText={`Max ${formatCurrency(cap)}`}
                          slotProps={DECIMAL_INPUT}
                          sx={{ width: { xs: '100%', sm: 130 } }}
                        />
                      </Box>
                    )}
                  </Box>
                );
              })}
            </Stack>
          </Box>

          <Box>
            {freeLines.map((line, index) => (
              <Box
                key={index}
                sx={{ display: 'flex', gap: 1, mb: 1, flexDirection: { xs: 'column', sm: 'row' }, alignItems: { xs: 'stretch', sm: 'center' } }}
              >
                <TextField
                  size="small"
                  label="Libellé"
                  value={line.label}
                  error={unlabeledFreeLine(line, index)}
                  onChange={(e) => setFreeLines((prev) => prev.map((l, i) => (i === index ? { ...l, label: e.target.value } : l)))}
                  sx={{ flex: 1 }}
                />
                <TextField
                  size="small"
                  select
                  label="Catégorie"
                  value={line.bucket}
                  onChange={(e) => setFreeLines((prev) => prev.map((l, i) => (i === index ? { ...l, bucket: e.target.value } : l)))}
                  sx={{ width: { xs: '100%', sm: 200 } }}
                >
                  {FREE_LINE_BUCKETS.map((b) => <MenuItem key={b.value} value={b.value}>{b.label}</MenuItem>)}
                </TextField>
                <TextField
                  size="small"
                  label="Montant"
                  value={line.amount}
                  onChange={(e) => setFreeLines((prev) => prev.map((l, i) => (i === index ? { ...l, amount: e.target.value } : l)))}
                  error={!Number.isFinite(freeAmounts[index])}
                  slotProps={DECIMAL_INPUT}
                  sx={{ width: { xs: '100%', sm: 130 } }}
                />
                <IconAction
                  label="Retirer la ligne"
                  onClick={() => setFreeLines((prev) => prev.filter((_, i) => i !== index))}
                >
                  <DeleteIcon fontSize="small" />
                </IconAction>
              </Box>
            ))}
            <Button
              size="small"
              onClick={() => setFreeLines((prev) => [...prev, { label: '', bucket: 'options', amount: '' }])}
              sx={{ textTransform: 'none' }}
            >
              + Ajouter une ligne libre
            </Button>
          </Box>

          <Divider />

          <Box sx={{ display: 'flex', gap: 2, flexDirection: { xs: 'column', sm: 'row' } }}>
            <DateField
              label="Date du remboursement"
              value={refundDate}
              onChange={(e) => setRefundDate(e.target.value)}
              slotProps={{ htmlInput: { max: localIsoToday() } }}
              size="small"
              sx={{ width: { xs: '100%', sm: 220 } }}
            />
            <FormControl>
              <FormLabel sx={{ fontSize: '0.8rem' }}>Moyen</FormLabel>
              <RadioGroup
                value={method}
                onChange={(e) => setMethod(e.target.value)}
                sx={{ flexDirection: { xs: 'column', sm: 'row' } }}
              >
                {METHODS.map((m) => (
                  <FormControlLabel
                    key={m.value}
                    value={m.value}
                    control={<Radio size="small" />}
                    label={(
                      <Typography variant="body2">
                        {m.label}
                        {m.caption && (
                          <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 0.5 }}>
                            ({m.caption})
                          </Typography>
                        )}
                      </Typography>
                    )}
                  />
                ))}
              </RadioGroup>
            </FormControl>
            {method === 'card' && (
              <TextField
                label="Référence du remboursement"
                value={providerRefundRef}
                onChange={(e) => setProviderRefundRef(e.target.value)}
                size="small"
                helperText="Celle de l’espace du prestataire de paiement"
                slotProps={{ htmlInput: { maxLength: 80 } }}
                sx={{ width: { xs: '100%', sm: 320 } }}
              />
            )}
          </Box>

          <TextField
            size="small"
            label="Motif (optionnel)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Départ anticipé — petits-déjeuners non pris"
            fullWidth
          />

          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>Total remboursé</Typography>
            <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
              {total > 0 ? `− ${formatCurrency(total)}` : formatCurrency(0)}
            </Typography>
          </Box>
        </Stack>
        <FocusKeeper><PreviewFailure error={preview.error} onRetry={preview.retry} fallback="Calcul impossible." sx={{ mt: 2 }} /></FocusKeeper>
      </DialogContent>
      <MoneyActions sx={{ flexDirection: { xs: 'column', sm: 'row' }, flexWrap: { sm: 'wrap' }, justifyContent: 'flex-end', gap: 1, '& > :not(style) ~ :not(style)': { ml: { xs: 0, sm: 1 } } }}>
        {refusal && (
          <Typography
            role={refusal.tone === 'error' ? 'alert' : 'status'}
            variant="caption"
            sx={{ width: '100%', textAlign: { xs: 'left', sm: 'right' }, fontWeight: 600, color: `${refusal.tone}.main` }}
          >
            {refusal.text}
          </Typography>
        )}
        <Button onClick={onClose} disabled={busy} fullWidth={isMobile}>Annuler</Button>
        <Button
          variant="contained"
          onClick={submit}
          disabled={busy || !commit.ready}
          fullWidth={isMobile}
        >
          Enregistrer le remboursement
        </Button>
      </MoneyActions>
    </Dialog>
  );
}
