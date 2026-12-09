/**
 * `readOnly` (rule 7): a value GuestFlow shows and nobody edits here, with an optional link to where it is changed (`link: { label, to }`, a GuestFlow
 * address). A value `{ text, ok }` is a status line (the Soliomap synchronisation): its text only, in the error colour when `ok === false`. A value given as an array of
 * lines (the estate's contacts, specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 5) is drawn one line each. The label is not printed when it
 * repeats the title of the section the field sits in (`sectionTitle`, studio-subject-interface rule 32): it stays the accessible name.
 */
import { Box, Link, Typography } from '@mui/material';

export default function ReadOnlyField({ field, value, sectionTitle }) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return <Typography variant="body2" sx={{ color: value.ok === false ? 'error.main' : 'text.secondary' }} aria-live="polite">{value.text}</Typography>;
  }
  const repeatsTitle = Boolean(sectionTitle) && sectionTitle === field.label;
  return (
    <Box role={repeatsTitle && !Array.isArray(value) ? 'group' : undefined} aria-label={repeatsTitle && !Array.isArray(value) ? field.label : undefined}>
      {repeatsTitle ? null : <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>{field.label}</Typography>}
      {Array.isArray(value)
        ? <Box component="ul" aria-label={repeatsTitle ? field.label : undefined} sx={{ m: 0, mb: 1, p: 0, listStyle: 'none' }}>{value.map((line, index) => <Typography key={`${index}-${line}`} component="li" sx={{ fontWeight: 600 }}>{line}</Typography>)}</Box>
        : <Typography sx={{ fontWeight: 600, mb: 1 }}>{value}</Typography>}
      {field.help || field.link ? (
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          {field.help}{field.help && field.link ? ' ' : ''}
          {field.link ? <Link href={field.link.to} target="_blank" rel="noopener">{field.link.label}</Link> : null}
        </Typography>
      ) : null}
    </Box>
  );
}
