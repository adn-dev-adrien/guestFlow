/**
 * EmailTemplatesPage — CRUD UI for the email templates library.
 * See specs/emails/email-automation.md §6.1.
 *
 * The library reads in the order of the stay (specs/emails/guest-email-texts-made-simple.md rule 44 — UI/UX
 * review 2026-10-18, decision 12): one name per email, grouped by moment, its « Quand » under it; the
 * mode shows only when it is « Auto »; a shipped email is switched off, never deleted; a shipped email
 * opens its texts — and so does one of the operator's own (rule 53); « Nouveau modèle » and
 * « ⋯ › Modifier le modèle » open the one editor, EmailTemplateDialog (rule 56). « Quand ? » is one
 * sentence read by the server (rule 43, decision 11).
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Box, ButtonBase, Card, Chip, Divider, IconButton, ListItemText, Menu, Typography, Switch, Button, Stack, MenuItem,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import HistoryIcon from '@mui/icons-material/History';
import { visuallyHidden } from '../utils/visuallyHidden';
import { useLocation, useNavigate } from 'react-router';
import FormDialog from '../components/FormDialog';
import EmailPendingList from '../components/EmailPendingList';
import EmailManualSendDialog from '../components/EmailManualSendDialog';
import EmailComposeDialog from '../components/EmailComposeDialog';
import ClientFormFields from '../components/ClientFormFields';
import { clientsApi } from '../services/clientsApi';
import { emailsApi } from '../services/emailsApi';
import { useAppDialogs, useToast } from '../components/DialogProvider';
import PageActionBar from '../components/PageActionBar';
import ErrorAlert from '../components/ErrorAlert';
import LoadingState from '../components/LoadingState';
import EmailTemplateDialog from '../components/EmailTemplateDialog';
import StatusBadge from '../components/StatusBadge';
import { isValidEmail } from '../utils/validation';
import withReturnTo from '../utils/withReturnTo';

const EMPTY_CLIENT = {
  lastName: '', firstName: '', streetNumber: '', street: '', postalCode: '',
  city: '', address: '', phone: '', email: '', notes: '',
};

// A template's own mode is the only switch for automatic sending (specs/settings/settings-rationalization.md
// rule 17b): « Automatique » leaves by itself at 08:00, « Manuel » waits in « E-mails à envoyer ».
// An event-triggered template (« quand le solde est payé en ligne ») is worded by the server's own sentence, never by « à 08:00, à sa date ».
const fixedMoment = (when) => (when && when.event && when.sentence ? when.sentence : null);

export default function EmailTemplatesPage() {
  const { confirm, alert } = useAppDialogs();
  const navigate = useNavigate();
  const location = useLocation();
  const [groups, setGroups] = useState([]);
  const [menu, setMenu] = useState(null); // { anchorEl, row }
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const { showError } = useToast();
  const [composeOpen, setComposeOpen] = useState(false);
  // The template the editor is open on: `{ id }`, `{ id: null }` for a new one.
  const [editor, setEditor] = useState(null);

  const [pending, setPending] = useState([]);
  const [sending, setSending] = useState(null); // { reservationId, templateId, reservationStartDate }
  // Inline "fix missing email" — edit the client fiche from the pending list (focus the email field).
  const [fixClient, setFixClient] = useState(null);   // form data; non-null = dialog open
  const [fixClientId, setFixClientId] = useState(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const timeline = await emailsApi.getEmailTemplatesTimeline();
      setGroups(timeline.groups || []);
    } catch {
      // Silent before this sweep — a failed load rendered as an innocent empty list.
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  const reloadPending = useCallback(async () => {
    try {
      const rows = await emailsApi.getPendingEmails();
      setPending(rows || []);
    } catch {
      setPending([]);
      showError("Impossible de charger les e-mails à envoyer.");
    }
  }, [showError]);

  useEffect(() => { reload(); }, [reload]);
  useEffect(() => { reloadPending(); }, [reloadPending]);

  const handlePreview = (row) => setSending({
    templateId: row.templateId,
    reservationId: row.reservationId,
    reservationStartDate: row.startDate,
    occurrenceKey: row.occurrenceKey || '',
  });

  // A queued quote of a website request is a devis: its fiche is the devis one.
  const handleOpenReservation = (row) => navigate(row.kind === 'devis'
    ? `/reservations/new?mode=devis&devisId=${row.reservationId}`
    : `/reservations/${row.reservationId}`);

  // Clicking the "Adresse manquante" chip opens the client's fiche focused on the email field, so the
  // operator can add the missing address without leaving the page. Saving refreshes the queue.
  const handleFixEmail = async (row) => {
    if (!row.clientId) {
      await alert({ title: 'Client introuvable', message: "Impossible d'ouvrir la fiche : aucun client rattaché." });
      return;
    }
    setFixClientId(row.clientId);
    try {
      const c = await clientsApi.getClient(row.clientId);
      setFixClient({ ...EMPTY_CLIENT, ...(c || {}) });
    } catch {
      setFixClient({ ...EMPTY_CLIENT });
    }
  };

  const closeFixClient = () => { setFixClient(null); setFixClientId(null); };

  const handleSaveFixClient = async () => {
    if (!fixClient || !isValidEmail(fixClient.email)) {
      await alert({ title: 'E-mail invalide', message: 'Adresse e-mail invalide.' });
      return;
    }
    const payload = {
      ...fixClient,
      address: [fixClient.streetNumber, fixClient.street].filter(Boolean).join(' ').trim(),
      phone: String(fixClient.phone || '').trim(),
    };
    try {
      await clientsApi.updateClient(fixClientId, payload);
      closeFixClient();
      await reloadPending();
    } catch (e) {
      await alert({ title: 'Erreur', message: e?.message || "Impossible d'enregistrer la fiche client." });
    }
  };

  const handleAcknowledge = async (row) => {
    const ok = await confirm({
      title: 'Ignorer cet e-mail',
      message: `Marquer comme géré l'e-mail "${row.templateName}" pour ${row.clientFullName || 'ce client'} ? Il n'apparaîtra plus dans les e-mails à envoyer.`,
      confirmLabel: 'Ignorer',
      confirmColor: 'warning',
    });
    if (!ok) return;
    try {
      await emailsApi.acknowledgePendingEmail({ templateId: row.templateId, reservationId: row.reservationId, occurrenceKey: row.occurrenceKey });
      await reloadPending();
    } catch (e) {
      await alert({ title: 'Erreur', message: e?.message || 'Impossible d\'acquitter l\'e-mail.' });
    }
  };

  const handleMarkSent = async (row) => {
    const ok = await confirm({
      title: 'Marquer comme envoyé',
      message: `Confirmer que l'e-mail "${row.templateName}" a bien été envoyé à ${row.clientFullName || 'ce client'} (par un autre canal, hors GuestFlow) ? Il sera enregistré comme envoyé et quittera la liste.`,
      confirmLabel: 'Marquer comme envoyé',
      confirmColor: 'success',
    });
    if (!ok) return;
    try {
      await emailsApi.markEmailSent({ templateId: row.templateId, reservationId: row.reservationId, occurrenceKey: row.occurrenceKey });
      await reloadPending();
    } catch (e) {
      await alert({ title: 'Erreur', message: e?.message || 'Impossible de marquer l\'e-mail comme envoyé.' });
    }
  };

  // A template change (subject/body/offset/mode/enabled) reshapes the manual queue and its rendered
  // content → refresh both the library and the « E-mails à envoyer » list.
  const handleSaved = () => Promise.all([reload(), reloadPending()]);

  const handleDelete = async (row) => {
    const ok = await confirm({
      title: 'Supprimer le modèle',
      message: `Supprimer « ${row.displayName || row.name} » ? Les envois prévus ne partiront pas.`,
      confirmLabel: 'Supprimer',
      confirmColor: 'error',
    });
    if (!ok) return;
    try {
      await emailsApi.deleteEmailTemplate(row.id);
      await Promise.all([reload(), reloadPending()]);
    } catch (e) {
      await alert({ title: 'Erreur', message: e?.message || 'Impossible de supprimer le modèle.' });
    }
  };

  const handleToggleEnabled = async (row, next) => {
    try {
      await emailsApi.updateEmailTemplate(row.id, { enabled: next });
      // Enabling/disabling a manual template adds/removes its rows from the queue.
      await Promise.all([reload(), reloadPending()]);
    } catch (e) {
      await alert({ title: 'Erreur', message: e?.message || 'Impossible de modifier le modèle.' });
    }
  };

  // The owner's rule: no guest email leaves without validation unless it is said, once, explicitly.
  const confirmAuto = (when) => confirm({
    title: 'Envoi automatique',
    message: fixedMoment(when) ? `Cet e-mail partira sans validation. ${fixedMoment(when)}.` : 'Cet e-mail partira sans validation, à sa date.',
    confirmLabel: 'Envoyer automatiquement',
    confirmColor: 'warning',
  });

  const handleToggleMode = async (row) => {
    if (row.sendMode !== 'auto' && !(await confirmAuto(row.when))) return;
    try {
      await emailsApi.updateEmailTemplate(row.id, { sendMode: row.sendMode === 'auto' ? 'manual' : 'auto' });
      await Promise.all([reload(), reloadPending()]);
    } catch (e) {
      await alert({ title: 'Erreur', message: e?.message || 'Impossible de modifier le mode d’envoi.' });
    }
  };

  // Every email opens its texts, and « Retour » leads back here (rules 53, 57).
  const openTexts = (row) => navigate(`/settings/emails/textes#${row.textsSection}`, { state: withReturnTo(location) });

  const rowOf = (row) => (
    <Stack key={row.id} direction="row" spacing={1} sx={{ alignItems: 'center', px: 2, py: 0.5, opacity: row.enabled ? 1 : 0.6, borderTop: 1, borderColor: 'divider' }}>
      <ButtonBase
        onClick={() => openTexts(row)}
        aria-labelledby={`email-row-${row.id}-verb email-row-${row.id}-content`}
        sx={{ flex: 1, minWidth: 0, justifyContent: 'flex-start', textAlign: 'left', py: 1, minHeight: 44, borderRadius: 1 }}
      >
        {/* The button is named by what it shows, so the « personnalisé » chip, the mode badge and the « Quand » are read out and two rows never sound alike (rule 44). */}
        <Box component="span" id={`email-row-${row.id}-verb`} sx={visuallyHidden}>Modifier les textes :</Box>
        <Box id={`email-row-${row.id}-content`} sx={{ minWidth: 0 }}>
          <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{row.displayName}</Typography>
            {!row.shipped && <Chip label="personnalisé" size="small" variant="outlined" />}
            {row.sendMode === 'auto' && !row.sendModeLocked && <StatusBadge status="info" label="Automatique" />}
            {/* A fixed mode is named (payment-link-lifecycle rule 45; texts-made-simple rule 43 amendment, loop R2). */}
            {row.sendModeLocked && <StatusBadge status="info" label={row.sendModeLabel} />}
            {/* specs/emails/email-language-fr-en.md rule 9 — never sent to an English-speaking guest. */}
            {row.hasEnglish === false && <StatusBadge status="warning" label="EN manquant" />}
          </Stack>
          <Typography variant="body2" color="text.secondary">{row.when ? row.when.label : row.whenLabel}</Typography>
        </Box>
      </ButtonBase>
      <Switch
        checked={Boolean(row.enabled)}
        onChange={(e) => handleToggleEnabled(row, e.target.checked)}
        slotProps={{ input: { 'aria-label': `Envoyer ${row.displayName}` } }}
      />
      <IconButton aria-label={`Plus d’actions : ${row.displayName}`} aria-haspopup="menu" onClick={(e) => setMenu({ anchorEl: e.currentTarget, row })} sx={{ minWidth: 44, minHeight: 44 }}>
        <MoreHorizIcon />
      </IconButton>
    </Stack>
  );

  return (
    <Box>
      {/* Canonical top bar (specs/design-system/ds-sweep-settings.md §3.1) — replaces the hand-rolled h4 header;
          « Nouveau modèle » moves up from the templates-card corner. */}
      <PageActionBar
        title="E-mails"
        actionsBefore={[
          { node: (
            <Button key="compose" startIcon={<AddIcon />} variant="contained" size="small" onClick={() => setComposeOpen(true)}>
              Créer un e-mail
            </Button>
          ) },
          { node: (
            <Button key="new-template" startIcon={<AddIcon />} variant="outlined" size="small" onClick={() => setEditor({ id: null })}>
              Nouveau modèle
            </Button>
          ) },
          { icon: <HistoryIcon />, tooltip: "Voir l'historique", onClick: () => navigate('/emails/historique'), color: 'info' },
        ]}
      />

      {loadError && (
        <ErrorAlert message="Impossible de charger les modèles d'e-mails." onRetry={reload} sx={{ mt: 2, mb: 1 }} />
      )}


      {pending.length > 0 && (
        <Card sx={{ mb: 3 }}>
          <Box sx={{ px: 2, pt: 2 }}>
            <Typography variant="sectionHeader">E-mails à envoyer</Typography>
            <Typography variant="caption" color="text.secondary">
              Modèles en mode manuel dont la date d'envoi est aujourd'hui ou dans les 7 derniers jours, et e-mails ajoutés manuellement.
            </Typography>
          </Box>
          <EmailPendingList
            rows={pending}
            onPreview={handlePreview}
            onOpenReservation={handleOpenReservation}
            onAcknowledge={handleAcknowledge}
            onMarkSent={handleMarkSent}
            onFixEmail={handleFixEmail}
          />
        </Card>
      )}

      <Card>
        <Box sx={{ p: 2, display: 'flex', justifyContent: 'space-between', alignItems: { xs: 'stretch', sm: 'center' }, flexDirection: { xs: 'column', sm: 'row' }, gap: 1.5 }}>
          <Typography variant="sectionHeader">Modèles d'e-mails</Typography>
        </Box>
        {loading ? (
          <Box sx={{ px: 2, pb: 2 }}><LoadingState variant="skeleton" rows={4} /></Box>
        ) : (
          <Box sx={{ pb: 1 }}>
            {groups.length === 0 && <Typography color="text.secondary" sx={{ px: 2, pb: 2 }}>Aucun modèle d'e-mail</Typography>}
            {groups.map((g) => (
              <Box key={g.id} component="section" aria-label={g.label}>
                <Typography variant="overline" color="text.secondary" sx={{ display: 'block', px: 2, pt: 1.5 }}>{g.label}</Typography>
                {g.when && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', px: 2 }}>{g.when}</Typography>}
                {g.templates.map(rowOf)}
              </Box>
            ))}
          </Box>
        )}
        <Menu anchorEl={menu ? menu.anchorEl : null} open={Boolean(menu)} onClose={() => setMenu(null)}>
          {menu && [
            <MenuItem key="edit" onClick={() => { const { row } = menu; setMenu(null); setEditor({ id: row.id }); }}>Modifier le modèle</MenuItem>,
            <MenuItem key="texts" onClick={() => { const { row } = menu; setMenu(null); openTexts(row); }}>Modifier les textes</MenuItem>,
            !menu.row.sendModeLocked && (
              <MenuItem key="mode" onClick={() => { const { row } = menu; setMenu(null); handleToggleMode(row); }}>
                {menu.row.sendMode === 'auto' ? 'Revenir à l’envoi manuel' : 'Envoi automatique…'}
              </MenuItem>
            ),
            <Divider key="d" />,
            menu.row.shipped ? (
              <MenuItem key="del" disabled>
                <ListItemText primary="Supprimer" secondary="E-mail livré : il se coupe seulement" />
              </MenuItem>
            ) : (
              <MenuItem key="del" onClick={() => { const { row } = menu; setMenu(null); handleDelete(row); }} sx={{ color: 'error.main' }}>Supprimer</MenuItem>
            ),
          ]}
        </Menu>
      </Card>

      <EmailManualSendDialog
        open={!!sending}
        reservationId={sending?.reservationId}
        reservationStartDate={sending?.reservationStartDate}
        defaultTemplateId={sending?.templateId}
        occurrenceKey={sending?.occurrenceKey}
        onClose={() => setSending(null)}
        onSent={() => { setSending(null); reloadPending(); }}
      />

      <EmailComposeDialog
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        onQueued={reloadPending}
      />

      {/* Fix a missing client email straight from the pending list — the client fiche opens with the
          cursor on the email field; saving updates the client and refreshes the queue. */}
      <FormDialog
        open={!!fixClient}
        onClose={closeFixClient}
        title="Modifier la fiche client"
        onSubmit={handleSaveFixClient}
        submitDisabled={!fixClient || !fixClient.lastName || !fixClient.firstName || !isValidEmail(fixClient.email)}
        submitLabel="Enregistrer"
        maxWidth="md"
      >
        {fixClient && (
          <ClientFormFields
            form={fixClient}
            setForm={setFixClient}
            cityOptions={[]}
            emailError={Boolean(fixClient.email) && !isValidEmail(fixClient.email)}
            autoFocusEmail
          />
        )}
      </FormDialog>

      <EmailTemplateDialog
        open={Boolean(editor)}
        templateId={editor ? editor.id : null}
        onClose={() => setEditor(null)}
        onSaved={handleSaved}
      />
    </Box>
  );
}
