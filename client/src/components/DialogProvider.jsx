/**
 * DialogProvider — app-wide imperative dialogs + toasts (specs/design-system/ds-components.md §3.2).
 *
 *   const { confirm, alert, openForm } = useAppDialogs();
 *     confirm(options)  → Promise<boolean>   ConfirmDialog (options: title, message, details, confirmLabel,
 *                                            cancelLabel, confirmColor; with `secondaryLabel` a third
 *                                            button resolves the string 'secondary')
 *     alert(options)    → Promise<void>      information dialog (options OBJECT: title, message, details,
 *                                            buttonLabel — never a bare string)
 *   `details` (optional ReactNode) is drawn under the message: the records a refusal names (ConflictList).
 *   `details` and a form's `content` can close their dialog as « Annuler » would (`useDialogDismiss`).
 *     openForm(options) → Promise<boolean>   FormDialog (title, content, onSubmit, submitLabel…)
 *
 *   const { showSuccess, showError } = useToast();
 *     showSuccess(message, action?)  bottom-center Snackbar, auto-hide 4 s; `action` { label, onClick } adds a
 *                           button inside the toast (the toast then stays 6 s) —
 *                           specs/plugins/plugins-phase-0-foundation.md rule 33 (« Voir »)
 *     showWarning(message)  idem, 6 s — a recorded action the operator should double-check
 *     showError(message)    idem, 6 s — the ONE post-action feedback channel (no inline Alerts,
 *                           no window.alert, no success modals).
 *
 * All dialogs are fullScreen under the `sm` breakpoint (CLAUDE.md responsive rule).
 */
import React, { createContext, useContext, useMemo, useState } from 'react';
import {
  Box, Dialog, DialogActions, DialogContent, DialogTitle, Button, Typography,
  Snackbar, Alert, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import ConfirmDialog from './ConfirmDialog';
import FormDialog from './FormDialog';
import { DialogDismissContext } from './dialogDismissContext';

const DialogContext = createContext(null);

export function useAppDialogs() {
  const ctx = useContext(DialogContext);
  if (!ctx) throw new Error('useAppDialogs must be used inside DialogProvider');
  return ctx;
}

export function useToast() {
  const ctx = useContext(DialogContext);
  if (!ctx) throw new Error('useToast must be used inside DialogProvider');
  return { showSuccess: ctx.showSuccess, showError: ctx.showError, showWarning: ctx.showWarning };
}

export default function DialogProvider({ children }) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  const [confirmState, setConfirmState] = useState(null);
  const [alertState, setAlertState] = useState(null);
  const [formState, setFormState] = useState(null);
  const [toast, setToast] = useState(null); // { key, severity, message }

  const confirm = (options) => new Promise((resolve) => {
    setConfirmState({
      title: 'Confirmer',
      message: '',
      confirmLabel: 'Confirmer',
      cancelLabel: 'Annuler',
      confirmColor: 'error',
      ...options,
      resolve,
    });
  });

  const alert = (options) => new Promise((resolve) => {
    setAlertState({
      title: 'Information',
      message: '',
      buttonLabel: 'Compris',
      ...options,
      resolve,
    });
  });

  const openForm = (options) => new Promise((resolve) => {
    setFormState({
      title: 'Formulaire',
      submitLabel: 'Enregistrer',
      cancelLabel: 'Annuler',
      submitDisabled: false,
      maxWidth: 'sm',
      fullWidth: true,
      onSubmit: null,
      content: null,
      ...options,
      resolve,
    });
  });

  // One toast at a time; a new message replaces the current one (key remount restarts the timer).
  const showSuccess = (message, action = null) => setToast({ key: `s-${message}`, severity: 'success', message, action });
  const showError = (message) => setToast({ key: `e-${message}`, severity: 'error', message });
  const showWarning = (message) => setToast({ key: `w-${message}`, severity: 'warning', message });

  const closeConfirm = () => {
    if (confirmState?.resolve) confirmState.resolve(false);
    setConfirmState(null);
  };

  const acceptConfirm = () => {
    if (confirmState?.resolve) confirmState.resolve(true);
    setConfirmState(null);
  };

  const secondaryConfirm = () => {
    if (confirmState?.resolve) confirmState.resolve('secondary');
    setConfirmState(null);
  };

  const closeAlert = () => {
    if (alertState?.resolve) alertState.resolve();
    setAlertState(null);
  };

  const closeForm = () => {
    if (formState?.resolve) formState.resolve(false);
    setFormState(null);
  };

  const submitForm = async () => {
    if (!formState) return;
    if (formState.onSubmit) {
      await formState.onSubmit();
    }
    if (formState.resolve) formState.resolve(true);
    setFormState(null);
  };

  const closeToast = (_e, reason) => {
    if (reason === 'clickaway') return;
    setToast(null);
  };

  const value = useMemo(() => ({ confirm, alert, openForm, showSuccess, showError, showWarning }), []);

  return (
    <DialogContext.Provider value={value}>
      {children}

      <ConfirmDialog
        open={!!confirmState}
        onClose={closeConfirm}
        onConfirm={acceptConfirm}
        title={confirmState?.title || 'Confirmer'}
        message={confirmState?.message || ''}
        details={confirmState?.details ? <DialogDismissContext.Provider value={closeConfirm}>{confirmState.details}</DialogDismissContext.Provider> : null}
        confirmLabel={confirmState?.confirmLabel || 'Confirmer'}
        cancelLabel={confirmState?.cancelLabel || 'Annuler'}
        confirmColor={confirmState?.confirmColor || 'error'}
        secondaryLabel={confirmState?.secondaryLabel || null}
        onSecondary={secondaryConfirm}
      />

      <Dialog open={!!alertState} onClose={closeAlert} maxWidth="sm" fullWidth fullScreen={fullScreen}>
        <DialogTitle>{alertState?.title || 'Information'}</DialogTitle>
        <DialogContent>
          <Typography>{alertState?.message || ''}</Typography>
          {alertState?.details && <Box sx={{ mt: 2 }}><DialogDismissContext.Provider value={closeAlert}>{alertState.details}</DialogDismissContext.Provider></Box>}
        </DialogContent>
        <DialogActions>
          <Button variant="contained" onClick={closeAlert}>{alertState?.buttonLabel || 'Compris'}</Button>
        </DialogActions>
      </Dialog>

      <FormDialog
        open={!!formState}
        onClose={closeForm}
        title={formState?.title || 'Formulaire'}
        onSubmit={submitForm}
        submitDisabled={!!formState?.submitDisabled}
        submitLabel={formState?.submitLabel || 'Enregistrer'}
        cancelLabel={formState?.cancelLabel || 'Annuler'}
        maxWidth={formState?.maxWidth || 'sm'}
        fullWidth={formState?.fullWidth !== false}
      >
        <DialogDismissContext.Provider value={closeForm}>{formState?.content}</DialogDismissContext.Provider>
      </FormDialog>

      <Snackbar
        key={toast?.key}
        open={!!toast}
        onClose={closeToast}
        autoHideDuration={toast?.severity === 'success' && !toast.action ? 4000 : 6000}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        // xs: full-width bar (16px gutters, no centering transform). sm+: rebuild MUI's own
        // bottom-center anchoring — the previous `left: { xs: 16 }` applied to EVERY width
        // (mobile-first) while the -50% translate stayed, pushing long toasts off-screen left.
        sx={{
          bottom: 16,
          left: { xs: 16, sm: '50%' },
          right: { xs: 16, sm: 'auto' },
          transform: { xs: 'none', sm: 'translateX(-50%)' },
        }}
      >
        <Alert
          severity={toast?.severity || 'success'}
          onClose={closeToast}
          action={toast?.action ? (
            <Button color="inherit" size="small" onClick={() => { toast.action.onClick(); setToast(null); }} sx={{ minHeight: 44, fontWeight: 700 }}>
              {toast.action.label}
            </Button>
          ) : undefined}
          sx={(t) => ({
            width: '100%',
            fontWeight: 600,
            bgcolor: t.palette[toast?.severity || 'success'].soft,
            color: t.palette[toast?.severity || 'success'].main,
            '& .MuiAlert-icon': { color: 'inherit' },
          })}
        >
          {toast?.message || ''}
        </Alert>
      </Snackbar>
    </DialogContext.Provider>
  );
}
