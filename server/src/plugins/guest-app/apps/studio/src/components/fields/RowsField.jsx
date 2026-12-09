/**
 * `rows` (rule 7): a repeated group of sub-fields — the contacts of a lodging or a bath — « Ajouter » up to `props.max`, each row with its « Retirer ». The sub-fields
 * are `props.fields`; a refused sub-field is the server's sentence at `<key>.<row>.<subfield>`, drawn under it, a refused row at `<key>.<row>`. It draws its own card
 * (title, « Ajouter » in the header).
 */
import {
  Box, Button, IconButton, TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import Section from '../Section';

const blank = (sub) => Object.fromEntries(sub.map((s) => [s.key, '']));

export default function RowsField({
  field, value, onChange, errors = {}, section,
}) {
  const { props } = field;
  const rows = value || [];
  const set = (index, patch) => onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  const [verb] = props.removeLabel.split(' ');
  const n = props.fields.length;
  const body = (
    <>
      {!rows.length && props.emptyNote ? <Typography variant="body2" sx={{ color: 'text.secondary' }}>{props.emptyNote}</Typography> : null}
      {rows.map((row, i) => {
        const first = row[props.fields[0].key];
        const rowError = errors[`${field.key}.${i}`];
        return (
          // eslint-disable-next-line react/no-array-index-key
          <Box key={i} sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 44px', sm: `${'1fr '.repeat(n)}44px` }, alignItems: 'start' }}>
            {props.fields.map((sub, j) => {
              const error = errors[`${field.key}.${i}.${sub.key}`] || (j === 0 ? rowError : null);
              const c = sub.constraints || {};
              return (
                <TextField
                  key={sub.key}
                  label={sub.label}
                  type={sub.props && sub.props.inputMode === 'tel' ? 'tel' : undefined}
                  required={Boolean(c.required)}
                  value={row[sub.key] ?? ''}
                  onChange={(e) => set(i, { [sub.key]: e.target.value })}
                  error={Boolean(error)}
                  helperText={error || sub.help || undefined}
                  slotProps={{ htmlInput: { maxLength: c.maxLength, inputMode: sub.props && sub.props.inputMode } }}
                  sx={{ gridColumn: { xs: '1', sm: 'auto' }, gridRow: { xs: j + 1, sm: 'auto' } }}
                />
              );
            })}
            <Tooltip title={props.removeLabel}>
              <IconButton
                aria-label={first ? `${verb} ${first}` : props.removeLabel}
                color="error"
                onClick={() => onChange(rows.filter((_, j) => j !== i))}
                sx={{ width: 44, height: 44, border: 1, borderColor: 'error.main', mt: 0.5, gridColumn: { xs: 2, sm: 'auto' }, gridRow: { xs: 1, sm: 'auto' } }}
              >
                <DeleteOutlineIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </Box>
        );
      })}
    </>
  );
  if (!section) return body;
  return (
    <Section
      id={section.key}
      title={section.title}
      description={section.description}
      action={(
        <Button variant="outlined" startIcon={<AddIcon />} disabled={rows.length >= props.max} onClick={() => onChange([...rows, blank(props.fields)])} sx={{ minHeight: 44 }}>
          {props.addLabel}
        </Button>
      )}
    >
      {body}
    </Section>
  );
}
