/**
 * SasRecapFrame — the frame of a SAS recap page (specs/sas/arrival-departure-sas.md, specs/resources/outside-booking-fiche-page.md rule 31): the section title, the page's own
 * content (lines, totals, settlement), then a divider and the optional note field. Every figure inside is the server's; the frame draws none.
 *
 * Props: title, children, and — when the page takes a note — noteLabel, noteValue, onNoteChange, noteHelper (omit `onNoteChange` for no note).
 */
import React from 'react';
import { Divider, Stack, TextField, Typography } from '@mui/material';

export default function SasRecapFrame({
  title, children, noteLabel, noteValue = '', onNoteChange = null, noteHelper,
}) {
  return (
    <Stack spacing={1}>
      <Typography variant="sectionHeader">{title}</Typography>
      {children}
      {onNoteChange && (
        <>
          <Divider />
          <TextField label={noteLabel} value={noteValue} onChange={(e) => onNoteChange(e.target.value)} size="small" multiline minRows={2} fullWidth helperText={noteHelper} />
        </>
      )}
    </Stack>
  );
}
