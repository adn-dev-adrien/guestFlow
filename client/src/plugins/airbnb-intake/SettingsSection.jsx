/**
 * SettingsSection — the mailbox card of the « Saisie Airbnb » page (specs/platforms/airbnb-mail-intake.md
 * §4.3), on the SDK's MailIntakeSettings. The listing of each property comes from its Airbnb iCal feed (rule 11) and
 * is corrected in the property sheet (specs/plugins/plugins-list-detail.md rule 16). No Save of its own: the page's bar saves it through the ref.
 *
 * Props:
 *   onDirtyChange  (dirty: boolean) => void
 * Ref:
 *   save()   writes the draft;  reset()  drops it
 */
import React, { forwardRef } from 'react';
import { api, MailIntakeSettings } from '../sdk';

function SettingsSection({ onDirtyChange }, ref) {
  return (
    <MailIntakeSettings
      ref={ref}
      plugin="airbnb-intake"
      intro="Les e-mails « Réservation confirmée » d’Airbnb remplissent la fiche iCal correspondante."
      getMailbox={api.getAirbnbIntakeMailbox}
      testMailbox={api.testAirbnbIntakeMailbox}
      runPass={api.runAirbnbIntake}
      onDirtyChange={onDirtyChange}
    />
  );
}

export default forwardRef(SettingsSection);
