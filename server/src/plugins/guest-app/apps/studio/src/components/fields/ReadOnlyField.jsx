/**
 * `readOnly` (rule 7): a value GuestFlow shows and nobody edits here, with an optional link to where it is changed (`link: { label, to }`, a GuestFlow
 * address). A value `{ text, ok }` is a status line (the Soliomap synchronisation): its text only, in the error colour when `ok === false`.
 */
import { Box, Link, Typography } from '@mui/material';

export default function ReadOnlyField({ field, value }) {
  if (value && typeof value === 'object') {
    return <Typography variant="body2" sx={{ color: value.ok === false ? 'error.main' : 'text.secondary' }} aria-live="polite">{value.text}</Typography>;
  }
  return (
    <Box>
      <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>{field.label}</Typography>
      <Typography sx={{ fontWeight: 600, mb: 1 }}>{value}</Typography>
      {field.help || field.link ? (
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          {field.help}{field.help && field.link ? ' ' : ''}
          {field.link ? <Link href={field.link.to} target="_blank" rel="noopener">{field.link.label}</Link> : null}
        </Typography>
      ) : null}
    </Box>
  );
}
