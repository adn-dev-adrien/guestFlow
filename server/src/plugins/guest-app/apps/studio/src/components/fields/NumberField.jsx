/** `number` (rule 7): a numeric TextField with its unit; empty is `null`. `constraints`: `min`, `max`, `step`, `unit`, `required`. */
import { InputAdornment, TextField } from '@mui/material';

export default function NumberField({ field, value, onChange, error }) {
  const c = field.constraints || {};
  return (
    <TextField
      label={field.label}
      type="number"
      required={Boolean(c.required)}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
      error={Boolean(error)}
      helperText={error || field.help || undefined}
      fullWidth
      slotProps={{
        htmlInput: { min: c.min, max: c.max, step: c.step, inputMode: 'numeric' },
        input: c.unit ? { endAdornment: <InputAdornment position="end">{c.unit}</InputAdornment> } : undefined,
      }}
    />
  );
}
