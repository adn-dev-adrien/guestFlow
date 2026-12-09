/** `switch` (rule 7): a MUI Switch with its label, and the field's help under it. Props: the renderer contract of `FieldRenderer`. */
import { Box, FormControlLabel, Switch, Typography } from '@mui/material';

export default function SwitchField({ field, value, onChange }) {
  return (
    <Box>
      <FormControlLabel control={<Switch checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} />} label={field.label} />
      {field.help ? <Typography variant="body2" sx={{ color: 'text.secondary' }}>{field.help}</Typography> : null}
    </Box>
  );
}
