/**
 * PromoCodeDialog — create or edit a promo code (specs/site/promo-codes.md rules 1-4, 15): the code and « Générer », a percentage or an amount, the window (date and time
 * side by side on `sm+`, stacked on `xs`), the optional cap, the products — each kind chosen with all its items or a selection — and an internal note.
 * The server judges every field and answers with its own sentence, shown under the field; once a code has been used the fields it froze are read-only (rule 4).
 *
 * Props: open, code (the stored code, null on a creation), onClose, onSaved(code).
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Checkbox, FormControl, FormControlLabel, FormHelperText, FormLabel, InputAdornment, Radio, RadioGroup, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import AutoFixHighOutlinedIcon from '@mui/icons-material/AutoFixHighOutlined';
import {
  DateField, FormDialog, TimeField,
} from '../sdk';
import promoCodesApi from './promoCodesApi';

const EMPTY = {
  code: '', mode: 'percent', value: '', startsDate: '', startsTime: '00:00', endsDate: '', endsTime: '23:59', maxUses: '', note: '', targets: [],
};

const split = (wallClock) => { const [date, time] = String(wallClock || '').split(' '); return [date || '', time || '']; };
const join = (date, time) => (date && time ? `${date} ${time}` : '');

function toForm(code) {
  if (!code) return EMPTY;
  const [startsDate, startsTime] = split(code.startsAt);
  const [endsDate, endsTime] = split(code.endsAt);
  return {
    code: code.code,
    mode: code.mode,
    value: String(code.value).replace('.', ','),
    startsDate,
    startsTime,
    endsDate,
    endsTime,
    maxUses: code.maxUses == null ? '' : String(code.maxUses),
    note: code.note || '',
    targets: code.targets,
  };
}

function TargetsPicker({ kinds, value, onChange, disabled, error }) {
  const byKind = (kind) => value.find((t) => t.kind === kind);
  const toggleKind = (kind, on) => onChange(on ? [...value, { kind, items: 'all' }] : value.filter((t) => t.kind !== kind));
  const setScope = (kind, scope, items) => onChange(value.map((t) => (t.kind === kind ? { kind, items: scope === 'all' ? 'all' : items } : t)));
  return (
    <FormControl component="fieldset" error={Boolean(error)} disabled={disabled} sx={{ width: '100%' }}>
      <FormLabel component="legend">Produits concernés</FormLabel>
      {kinds.length === 0 ? <Typography variant="body2" color="text.secondary">Aucun produit n’est en vente sur le site.</Typography> : null}
      {kinds.map((k) => {
        const chosen = byKind(k.kind);
        const selected = chosen && chosen.items !== 'all' ? chosen.items : [];
        return (
          <Box key={k.kind} sx={{ mt: 0.5 }}>
            <FormControlLabel
              control={<Checkbox checked={Boolean(chosen)} onChange={(e) => toggleKind(k.kind, e.target.checked)} />}
              label={k.label}
              sx={{ minHeight: 44 }}
            />
            {chosen ? (
              <Box sx={{ pl: 4 }}>
                <RadioGroup row value={chosen.items === 'all' ? 'all' : 'some'} onChange={(e) => setScope(k.kind, e.target.value, selected.length ? selected : k.items.slice(0, 1).map((i) => i.id))}>
                  <FormControlLabel value="all" control={<Radio />} label="Tous, y compris les futurs" sx={{ minHeight: 44 }} />
                  <FormControlLabel value="some" control={<Radio />} label="Une sélection" sx={{ minHeight: 44 }} />
                </RadioGroup>
                {chosen.items !== 'all' ? (
                  <Stack>
                    {k.items.map((item) => (
                      <FormControlLabel
                        key={item.id}
                        sx={{ minHeight: 44 }}
                        control={(
                          <Checkbox
                            checked={selected.includes(item.id)}
                            onChange={(e) => setScope(k.kind, 'some', e.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id))}
                          />
                        )}
                        label={item.label}
                      />
                    ))}
                  </Stack>
                ) : null}
              </Box>
            ) : null}
          </Box>
        );
      })}
      {error ? <FormHelperText>{error}</FormHelperText> : null}
    </FormControl>
  );
}

export default function PromoCodeDialog({
  open, code, onClose, onSaved,
}) {
  const [form, setForm] = useState(EMPTY);
  const [kinds, setKinds] = useState([]);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const frozen = Boolean(code && !code.deletable);

  useEffect(() => {
    if (!open) return;
    setForm(toForm(code));
    setErrors({});
    promoCodesApi.targets().then((data) => setKinds(data.targets || [])).catch(() => setKinds([]));
  }, [open, code]);

  const set = (field) => (e) => { setForm((f) => ({ ...f, [field]: e.target.value })); setErrors((prev) => ({ ...prev, [field]: undefined })); };
  const payload = useMemo(() => ({
    code: form.code,
    mode: form.mode,
    value: form.value,
    startsAt: join(form.startsDate, form.startsTime),
    endsAt: join(form.endsDate, form.endsTime),
    maxUses: form.maxUses,
    note: form.note,
    targets: form.targets,
  }), [form]);

  async function generate() {
    const data = await promoCodesApi.generate();
    setForm((f) => ({ ...f, code: data.code }));
    setErrors((prev) => ({ ...prev, code: undefined }));
  }

  async function submit() {
    setBusy(true);
    try {
      const saved = code ? await promoCodesApi.update(code.id, payload) : await promoCodesApi.create(payload);
      onSaved(saved.code);
    } catch (e) {
      const next = {};
      (e.errors || []).forEach((entry) => { next[entry.field] = entry.message; });
      setErrors(Object.keys(next).length ? next : { form: e.message });
    } finally {
      setBusy(false);
    }
  }

  const err = (field) => ({ error: Boolean(errors[field]), helperText: errors[field] || undefined });
  const startsError = errors.startsAt;
  const endsError = errors.endsAt;

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={code ? `Modifier le code ${code.code}` : 'Nouveau code promo'}
      submitLabel={code ? 'Enregistrer' : 'Créer le code'}
      onSubmit={submit}
      submitBusy={busy}
    >
      <Stack spacing={2.5} sx={{ pt: 1 }}>
        {frozen ? <Typography variant="body2" color="text.secondary">Ce code a déjà servi : seuls la fin, le nombre d’utilisations et la note se modifient.</Typography> : null}
        {errors.form ? <Typography variant="body2" color="error">{errors.form}</Typography> : null}
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
          <TextField
            label="Code"
            value={form.code}
            onChange={set('code')}
            disabled={frozen}
            fullWidth
            slotProps={{ htmlInput: { maxLength: 20, style: { textTransform: 'uppercase' } } }}
            {...err('code')}
          />
          {!frozen ? (
            <Button variant="outlined" startIcon={<AutoFixHighOutlinedIcon />} onClick={generate} sx={{ minHeight: 44, alignSelf: { sm: 'flex-start' }, mt: { sm: 0.25 }, whiteSpace: 'nowrap' }}>Générer</Button>
          ) : null}
        </Stack>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
          <ToggleButtonGroup
            exclusive
            value={form.mode}
            disabled={frozen}
            onChange={(_, mode) => { if (mode) setForm((f) => ({ ...f, mode })); }}
            aria-label="Type de remise"
            sx={{ '& .MuiToggleButton-root': { minHeight: 44, minWidth: 64 } }}
          >
            <ToggleButton value="percent">%</ToggleButton>
            <ToggleButton value="amount">€</ToggleButton>
          </ToggleButtonGroup>
          <TextField
            label={form.mode === 'percent' ? 'Pourcentage de remise' : 'Montant de la remise'}
            value={form.value}
            onChange={set('value')}
            disabled={frozen}
            fullWidth
            slotProps={{ htmlInput: { inputMode: 'decimal' }, input: { endAdornment: <InputAdornment position="end">{form.mode === 'percent' ? '%' : '€'}</InputAdornment> } }}
            {...err('value')}
          />
        </Stack>
        <Stack spacing={1}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <DateField label="Début" value={form.startsDate} onChange={set('startsDate')} disabled={frozen} fullWidth error={Boolean(startsError)} />
            <TimeField label="Heure de début" value={form.startsTime} onChange={set('startsTime')} disabled={frozen} fullWidth error={Boolean(startsError)} />
          </Stack>
          {startsError ? <FormHelperText error>{startsError}</FormHelperText> : null}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <DateField label="Fin" value={form.endsDate} onChange={set('endsDate')} fullWidth error={Boolean(endsError)} />
            <TimeField label="Heure de fin" value={form.endsTime} onChange={set('endsTime')} fullWidth error={Boolean(endsError)} />
          </Stack>
          {endsError ? <FormHelperText error>{endsError}</FormHelperText> : null}
        </Stack>
        <TextField
          label="Nombre d’utilisations maximal"
          value={form.maxUses}
          onChange={set('maxUses')}
          fullWidth
          placeholder="Illimité"
          slotProps={{ htmlInput: { inputMode: 'numeric' } }}
          {...err('maxUses')}
        />
        <TargetsPicker
          kinds={kinds}
          value={form.targets}
          onChange={(targets) => { setForm((f) => ({ ...f, targets })); setErrors((prev) => ({ ...prev, targets: undefined })); }}
          disabled={frozen}
          error={errors.targets}
        />
        <TextField label="Note interne" value={form.note} onChange={set('note')} fullWidth multiline minRows={2} helperText={errors.note || 'Jamais affichée sur le site.'} error={Boolean(errors.note)} />
      </Stack>
    </FormDialog>
  );
}
