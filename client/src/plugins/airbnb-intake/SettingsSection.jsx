/**
 * SettingsSection — the « Saisie Airbnb » card of Paramètres › Intégrations (specs/platforms/airbnb-mail-intake.md
 * §4.3), on the SDK's MailIntakeSettings. The listing of each property comes from its Airbnb iCal feed
 * (rule 11); the field per property only overrides it. No Save of its own: the page's bar saves it through the ref.
 *
 * Props:
 *   onDirtyChange  (dirty: boolean) => void
 * Ref:
 *   save()   writes the draft;  reset()  drops it
 */
import React, { forwardRef } from 'react';
import { Stack, TextField, Typography } from '@mui/material';
import { api, MailIntakeSettings } from '../sdk';

const renderMapping = ({ map, setEntry, properties, mailbox }) => (
  <>
    <Typography variant="subtitle2">Annonce Airbnb de chaque logement</Typography>
    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
      Reconnue d’après le flux iCal Airbnb du logement : rien à saisir. Ce champ ne sert qu’à la corriger.
    </Typography>
    <Stack spacing={1}>
      {properties.map((p) => (
        <TextField
          key={p.id}
          size="small"
          label={p.name}
          value={map[p.id] || ''}
          onChange={(e) => setEntry(p.id, e.target.value.trim())}
          placeholder={mailbox && mailbox.detected && mailbox.detected[p.id] ? `Reconnue : ${mailbox.detected[p.id]}` : 'Aucun flux iCal Airbnb — coller le lien de l’annonce'}
          sx={{ maxWidth: { sm: 480 } }}
        />
      ))}
    </Stack>
  </>
);

function SettingsSection({ onDirtyChange }, ref) {
  return (
    <MailIntakeSettings
      ref={ref}
      plugin="airbnb-intake"
      title="Saisie Airbnb"
      intro="Les mails « Réservation confirmée » d’Airbnb remplissent la fiche iCal correspondante."
      mappingKey="listings"
      getMailbox={api.getAirbnbIntakeMailbox}
      testMailbox={api.testAirbnbIntakeMailbox}
      runPass={api.runAirbnbIntake}
      renderMapping={renderMapping}
      onDirtyChange={onDirtyChange}
    />
  );
}

export default forwardRef(SettingsSection);
