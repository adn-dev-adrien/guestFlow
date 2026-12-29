/**
 * SettingsSection — the mailbox card of the « Saisie Abritel » page (specs/platforms/abritel-mail-intake.md §4.2), on the
 * SDK's MailIntakeSettings. The listing number of each property is typed in the property sheet. No Save of its own: the
 * page's bar saves it through the ref.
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
      plugin="abritel-intake"
      intro="Les e-mails de réservation d’Abritel remplissent la fiche iCal correspondante."
      getMailbox={api.getAbritelIntakeMailbox}
      testMailbox={api.testAbritelIntakeMailbox}
      runPass={api.runAbritelIntake}
      onDirtyChange={onDirtyChange}
    />
  );
}

export default forwardRef(SettingsSection);
