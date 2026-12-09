/** `checkboxes` (rule 7): a row of checkboxes over `options`; the value is the list of the ticked values. */
import {
  Checkbox, FormControl, FormControlLabel, FormGroup, FormHelperText, FormLabel,
} from '@mui/material';

export default function CheckboxesField({ field, value, onChange, error }) {
  const ticked = value || [];
  const toggle = (key) => onChange(ticked.includes(key) ? ticked.filter((k) => k !== key) : [...ticked, key]);
  return (
    <FormControl error={Boolean(error)}>
      <FormLabel>{field.label}</FormLabel>
      <FormGroup row>
        {(field.options || []).map((o) => <FormControlLabel key={o.value} control={<Checkbox checked={ticked.includes(o.value)} onChange={() => toggle(o.value)} />} label={o.label} />)}
      </FormGroup>
      {error || field.help ? <FormHelperText>{error || field.help}</FormHelperText> : null}
    </FormControl>
  );
}
