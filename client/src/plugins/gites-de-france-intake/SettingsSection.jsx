/**
 * SettingsSection — the mailbox card of the « Saisie Gîtes de France » page
 * (specs/platforms/gites-de-france-mail-intake.md §4.3), on the SDK's MailIntakeSettings. The gîte number of each property is typed in
 * the property sheet (specs/plugins/plugins-list-detail.md rule 16). No Save of its own: the page's bar saves it through the ref.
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
      plugin="gites-de-france-intake"
      intro="Les e-mails « nouvelle réservation » de la centrale remplissent la fiche iCal correspondante."
      getMailbox={api.getGdfIntakeMailbox}
      testMailbox={api.testGdfIntakeMailbox}
      runPass={api.runGdfIntake}
      onDirtyChange={onDirtyChange}
    />
  );
}

export default forwardRef(SettingsSection);
