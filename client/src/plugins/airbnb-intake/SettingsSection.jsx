/**
 * SettingsSection — the « Saisie Airbnb » card of the plugin's page (specs/platforms/airbnb-mail-intake.md
 * §4.3), on the SDK's MailIntakeSettings, then the userscript block (specs/platforms/airbnb-contact-userscript.md rule 21), then the « Messages Airbnb » section (specs/platforms/airbnb-scheduled-messages.md).
 * The listing of each property comes from its Airbnb iCal feed (rule 11) and
 * is corrected in the property sheet (specs/plugins/plugins-list-detail.md rule 16). No Save of its own: the page's bar saves it through the ref.
 *
 * Props:
 *   onDirtyChange  (dirty: boolean) => void
 * Ref:
 *   save()   writes the draft;  reset()  drops it
 */
import React, { forwardRef, useEffect, useState } from 'react';
import { Card, CardContent, Stack } from '@mui/material';
import ScheduledMessagesSection from './ScheduledMessagesSection';
import { api, MailIntakeSettings, UserscriptSettings, useAppDialogs } from '../sdk';

const PLUGIN = 'airbnb-intake';

function SettingsSection({ onDirtyChange }, ref) {
  const { confirm } = useAppDialogs();
  const [keySet, setKeySet] = useState(null);

  useEffect(() => {
    api.getPluginSettings(PLUGIN).then((s) => setKeySet(Boolean(s.keySet))).catch(() => {});
  }, []);

  return (
    <>
      <MailIntakeSettings
        ref={ref}
        plugin={PLUGIN}
        intro="Les e-mails « Réservation confirmée » d’Airbnb remplissent la fiche iCal correspondante."
        getMailbox={api.getAirbnbIntakeMailbox}
        testMailbox={api.testAirbnbIntakeMailbox}
        runPass={api.runAirbnbIntake}
        onDirtyChange={onDirtyChange}
      />
      {keySet !== null && (
        <Card variant="outlined" sx={{ bgcolor: 'background.paper', mb: 3 }}>
          <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
            <Stack spacing={2}>
              <UserscriptSettings
                intro="Un script installé dans le navigateur envoie à GuestFlow la réservation ouverte sur Airbnb : le téléphone, la langue et la ville du client sont ajoutés à la fiche. Airbnb ne donne pas l’e-mail du voyageur. GuestFlow ne connaît aucun identifiant Airbnb."
                scriptUrl="/api/airbnb-intake/userscript.user.js"
                initialKeySet={keySet}
                api={{ createSecret: api.createAirbnbIntakeSecret, regenerateSecret: api.regenerateAirbnbIntakeSecret }}
                confirm={confirm}
              />
            </Stack>
          </CardContent>
        </Card>
      )}
      <ScheduledMessagesSection />
    </>
  );
}

export default forwardRef(SettingsSection);
