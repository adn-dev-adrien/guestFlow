/**
 * SettingsSection — the « Saisie Gîtes de France » card of Paramètres › Intégrations
 * (specs/platforms/gites-de-france-mail-intake.md §4.3), on the SDK's MailIntakeSettings: the property → gîte
 * number map is the plugin's own field. No Save of its own: the page's bar saves it through the ref.
 *
 * Props:
 *   onDirtyChange  (dirty: boolean) => void
 * Ref:
 *   save()   writes the draft;  reset()  drops it
 */
import React, { forwardRef } from 'react';
import { Stack, TextField, Typography } from '@mui/material';
import { api, MailIntakeSettings } from '../sdk';

const renderMapping = ({ map, setEntry, properties }) => (
  <>
    <Typography variant="subtitle2" sx={{ mb: 1 }}>N° de gîte de chaque logement</Typography>
    <Stack spacing={1}>
      {properties.map((p) => (
        <TextField
          key={p.id}
          size="small"
          label={p.name}
          value={map[p.id] || ''}
          onChange={(e) => setEntry(p.id, e.target.value.replace(/\D/g, ''))}
          slotProps={{ htmlInput: { inputMode: 'numeric' } }}
          sx={{ maxWidth: { sm: 320 } }}
        />
      ))}
    </Stack>
  </>
);

function SettingsSection({ onDirtyChange }, ref) {
  return (
    <MailIntakeSettings
      ref={ref}
      plugin="gites-de-france-intake"
      title="Saisie Gîtes de France"
      intro="Les mails « nouvelle réservation » de la centrale remplissent la fiche iCal correspondante."
      mappingKey="giteNumbers"
      getMailbox={api.getGdfIntakeMailbox}
      testMailbox={api.testGdfIntakeMailbox}
      runPass={api.runGdfIntake}
      renderMapping={renderMapping}
      onDirtyChange={onDirtyChange}
    />
  );
}

export default forwardRef(SettingsSection);
