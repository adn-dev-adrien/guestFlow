/**
 * SettingsFormPage — the frame of every Paramètres page that edits settings
 * (specs/settings/settings-rationalization.md rule 4 + §6): sticky PageActionBar with one Save / Cancel for
 * the page, the « unsaved changes » / « Réglages enregistrés le … » subtitle, a single readable column, the
 * load-error alert and the dirty-form guard dialog.
 *
 * Props:
 *   title:         string            — page title in the action bar
 *   form:          object            — the useSettingsForm() result
 *   onSave?:       () => void        — defaults to form.save()
 *   onCancel?:     () => void        — defaults to form.cancel()
 *   dirty?:        boolean           — overrides form.isDirty (a card saving through its own endpoint)
 *   saveBlocked?:  boolean           — a field is invalid client-side: Enregistrer stays disabled
 *   actionsBefore?: Action[]         — PageActionBar extra actions
 *   tabs?:         ReactNode         — a <PageTabs> node for the bar (specs/design-system/ds-tabs.md rule 2)
 *   backTo?:       string            — the back arrow's route (default « Paramètres »)
 *   onBack?:       () => void        — computed back navigation, over `backTo`
 *   maxWidth?:     number            — the column's width (default 900; a master-detail page takes 1240)
 *   children:      ReactNode         — the page's cards
 */
import React from 'react';
import { Box, Typography } from '@mui/material';
import PageActionBar from './PageActionBar';
import ErrorAlert from './ErrorAlert';
import ConfirmDialog from './ConfirmDialog';

export default function SettingsFormPage({
  title, form, onSave, onCancel, dirty, saveBlocked = false, actionsBefore, tabs, backTo = '/settings', onBack, maxWidth = 900, children,
}) {
  const isDirty = dirty === undefined ? form.isDirty : dirty;
  const busy = form.loading || form.saving;
  const subtitle = isDirty ? (
    <Typography variant="caption" color="warning.main" sx={{ fontStyle: 'italic' }}>
      Modifications non enregistrées
    </Typography>
  ) : (form.updatedAtLabel ? (
    <Typography variant="caption" color="text.disabled">
      Réglages enregistrés le {form.updatedAtLabel}
    </Typography>
  ) : null);

  return (
    <Box>
      <PageActionBar
        title={title}
        backTo={backTo}
        onBack={onBack}
        subtitle={subtitle}
        tabs={tabs}
        onSave={onSave || (() => form.save())}
        saveDisabled={!isDirty || busy || saveBlocked}
        saveTooltip={saveBlocked ? 'Champs en rouge à corriger avant d’enregistrer' : undefined}
        saveBusy={form.saving}
        onCancel={onCancel || form.cancel}
        cancelDisabled={!isDirty || busy}
        actionsBefore={actionsBefore}
      />
      <Box sx={{ maxWidth, mx: 'auto', p: { xs: 1.5, sm: 3 } }}>
        {form.loadError && (
          <ErrorAlert
            message="Impossible de charger les paramètres."
            onRetry={() => window.location.reload()}
            sx={{ mb: 2 }}
          />
        )}
        {children}
      </Box>
      <ConfirmDialog
        open={form.guardDialogOpen}
        onClose={form.dismissGuard}
        onConfirm={form.confirmLeave}
        title="Modifications non enregistrées"
        message="Des modifications ne sont pas enregistrées. Quitter sans enregistrer ?"
        confirmLabel="Quitter sans enregistrer"
        cancelLabel="Rester"
        confirmColor="error"
      />
    </Box>
  );
}
