/**
 * `choice` (rule 7): a ToggleButtonGroup for three options or fewer, a Select beyond. `props.optionNotes` maps an option's value to the sentence said
 * under the group while it is chosen.
 */
import {
  Box, MenuItem, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';

export default function ChoiceField({ field, value, onChange, error }) {
  const options = field.options || [];
  const note = field.props && field.props.optionNotes && field.props.optionNotes[value];
  if (options.length <= 3) {
    return (
      <Box sx={{ display: 'grid', gap: 1 }}>
        <ToggleButtonGroup exclusive fullWidth value={value} onChange={(e, next) => next !== null && onChange(next)} aria-label={field.label}>
          {options.map((o) => <ToggleButton key={o.value} value={o.value} sx={{ minHeight: 44, textTransform: 'none' }}>{o.label}</ToggleButton>)}
        </ToggleButtonGroup>
        {note ? <Typography variant="body2" sx={{ color: 'text.secondary' }}>{note}</Typography> : null}
        {error ? <Typography variant="body2" color="error">{error}</Typography> : null}
      </Box>
    );
  }
  return (
    <TextField select label={field.label} value={value ?? ''} onChange={(e) => onChange(e.target.value)} error={Boolean(error)} helperText={error || field.help || undefined} fullWidth>
      {options.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
    </TextField>
  );
}
