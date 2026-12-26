/**
 * EmailTemplateDialog — the one editor of an email template (specs/emails/guest-email-texts-made-simple.md
 * rule 56). Name (the operator's own only, rule 44), « Quand » (rule 43), send mode with the
 * confirmation of an automatic one (rule 44 bis), FR | EN, subject, body, « Modèle activé ».
 * Used by E-mails › Modèles (« Nouveau modèle », « Modifier le modèle ») and by « Modifier le modèle
 * complet » of « Textes des e-mails ».
 *
 * It holds no rule: the server reads « Quand », validates the text and names a refusal under its field.
 *
 * Props:
 *   open          boolean
 *   templateId    number | null — the template to edit; null creates one
 *   onClose       () => void
 *   onSaved       (savedTemplate) => void — after a successful save; the dialog has closed itself
 *   onDraftChange ({ subject?, body?, subjectEn?, bodyEn? }) => void — the texts typed so far, only those
 *                 that differ from the stored ones ({} when none); lets a page preview the draft
 *   textsLink     boolean — show the link to the template's section of « Textes des e-mails » (default true)
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box, FormControl, FormHelperText, InputLabel, Link, MenuItem, Select, Stack, Switch, TextField, ToggleButton, ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { Link as RouterLink, useLocation } from 'react-router';
import { emailsApi } from '../services/emailsApi';
import FormDialog from './FormDialog';
import TokenTextField from './TokenTextField';
import RelativeDayField from './RelativeDayField';
import LoadingState from './LoadingState';
import ErrorAlert from './ErrorAlert';
import { useAppDialogs } from './DialogProvider';
import withReturnTo from '../utils/withReturnTo';

const TEXT_FIELDS = ['subject', 'body', 'subjectEn', 'bodyEn'];
const WHEN_DELAY_MS = 300;
const NEW_TEMPLATE_WHEN = { editable: true, anchorLabel: 'l’arrivée', days: 7, direction: 'before', sentence: 'Envoyé 7 jours avant l’arrivée' };
const EMPTY = {
  id: null, name: '', subject: '', body: '', subjectEn: '', bodyEn: '', dayOffset: -7, sendMode: 'manual', enabled: true, when: NEW_TEMPLATE_WHEN,
};

// An event-triggered template (« quand le solde est payé en ligne ») is worded by the server's own sentence, never by « à 08:00, à sa date ».
const fixedMoment = (when) => (when && when.event && when.sentence ? when.sentence : null);
const lowerFirst = (text) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
const chipsNone = { variables: [], conditions: [] };

export default function EmailTemplateDialog({ open, templateId = null, onClose, onSaved, onDraftChange, textsLink = true }) {
  const { confirm, alert } = useAppDialogs();
  const location = useLocation();
  const [form, setForm] = useState(EMPTY);
  const [stored, setStored] = useState(null);
  const [state, setState] = useState('ready'); // 'loading' | 'failed' | 'ready'
  const [chips, setChips] = useState(chipsNone);
  const [language, setLanguage] = useState('fr');
  // « Quand ? » as typed, and the server's reading of it (rule 43).
  const [when, setWhen] = useState({ days: '7', direction: 'before', error: '', example: '' });
  // A server refusal { field, message }, shown under the field it names.
  const [fieldError, setFieldError] = useState(null);
  const whenTimer = useRef(null);
  // Only the last reading counts: an earlier answer arriving late is dropped.
  const whenSeq = useRef(0);
  const draftChange = useRef(onDraftChange);
  draftChange.current = onDraftChange;

  const read = useCallback(async (id) => {
    setState('loading');
    try {
      const [template, variables] = await Promise.all([
        emailsApi.getEmailTemplate(id),
        emailsApi.getEmailTemplateVariables(id).catch(() => chipsNone),
      ]);
      setForm({
        ...EMPTY,
        ...template,
        name: template.name || '',
        subject: template.subject || '',
        body: template.body || '',
        subjectEn: template.subjectEn || '',
        bodyEn: template.bodyEn || '',
        dayOffset: Number(template.dayOffset || 0),
        sendMode: template.sendMode || 'manual',
        enabled: template.enabled !== 0 && template.enabled !== false,
      });
      setStored(template);
      setChips(variables);
      setWhen({
        days: String(template.when ? template.when.days : Math.abs(Number(template.dayOffset || 0))),
        direction: template.when ? template.when.direction : 'before',
        error: '',
        example: '',
      });
      setState('ready');
    } catch {
      setState('failed');
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    whenSeq.current += 1;
    clearTimeout(whenTimer.current);
    setFieldError(null);
    setLanguage('fr');
    if (templateId) {
      setForm({ ...EMPTY, id: templateId });
      read(templateId);
    } else {
      setForm(EMPTY);
      setStored(null);
      setWhen({ days: '7', direction: 'before', error: '', example: '' });
      setState('ready');
      emailsApi.getEmailTemplateVariables(null).then(setChips).catch(() => setChips(chipsNone));
    }
  }, [open, templateId, read]);
  useEffect(() => () => clearTimeout(whenTimer.current), []);

  // The texts typed so far, for a page that previews them (only those that changed).
  useEffect(() => {
    if (!open || state !== 'ready' || !draftChange.current) return;
    const base = stored || EMPTY;
    const draft = {};
    TEXT_FIELDS.forEach((f) => { if (String(form[f] || '') !== String(base[f] || '')) draft[f] = form[f]; });
    draftChange.current(draft);
  }, [open, state, form, stored]);

  // Rule 43 — the server reads « Envoyé [n] jours [avant|après] … », answers the example or refuses
  // under the number. « Enregistrer » waits for the reading, and the save sends the sentence itself.
  const changeWhen = (next) => {
    const seq = whenSeq.current + 1;
    whenSeq.current = seq;
    setWhen((w) => ({ ...w, ...next, pending: true, touched: true }));
    clearTimeout(whenTimer.current);
    whenTimer.current = setTimeout(async () => {
      try {
        const r = await emailsApi.describeTemplateWhen({ templateId: form.id || undefined, days: next.days, direction: next.direction });
        if (whenSeq.current !== seq) return;
        setWhen((w) => ({ ...w, pending: false, error: '', example: r.example || r.sentence }));
      } catch (e) {
        if (whenSeq.current !== seq) return;
        setWhen((w) => ({ ...w, pending: false, error: e.message || 'Moment invalide.', example: '' }));
      }
    }, WHEN_DELAY_MS);
  };

  // The owner's rule: no guest email leaves without validation unless it is said, once, explicitly.
  const confirmAuto = () => confirm({
    title: 'Envoi automatique',
    message: fixedMoment(form.when) ? `Cet e-mail partira sans validation. ${fixedMoment(form.when)}.` : 'Cet e-mail partira sans validation, à sa date.',
    confirmLabel: 'Envoyer automatiquement',
    confirmColor: 'warning',
  });

  const close = () => { setFieldError(null); if (onDraftChange) onDraftChange({}); onClose(); };

  const handleSave = async () => {
    const wasAuto = Boolean(form.id) && stored && stored.sendMode === 'auto';
    if (form.sendMode === 'auto' && !form.sendModeLocked && !wasAuto && !(await confirmAuto())) return;
    const editableWhen = !form.when || form.when.editable;
    const payload = {
      name: String(form.name || '').trim(),
      subject: String(form.subject || ''),
      body: String(form.body || ''),
      subjectEn: String(form.subjectEn || ''),
      bodyEn: String(form.bodyEn || ''),
      ...(editableWhen && (when.touched || !form.id)
        ? { when: { days: when.days, direction: when.direction } }
        : (form.id ? {} : { dayOffset: Number(form.dayOffset || 0) })),
      sendMode: form.sendMode || 'manual',
      enabled: !!form.enabled,
    };
    try {
      const saved = form.id ? await emailsApi.updateEmailTemplate(form.id, payload) : await emailsApi.createEmailTemplate(payload);
      close();
      if (onSaved) onSaved(saved);
    } catch (e) {
      // Rules 27, 37 — a broken variable or condition is refused by the server and named under its field,
      // with the closest variable as a fix.
      if (e?.field === 'days' || e?.field === 'direction' || e?.field === 'when') {
        setWhen((w) => ({ ...w, error: e.message, example: '' }));
        return;
      }
      if (e?.field && TEXT_FIELDS.includes(e.field)) {
        setFieldError({ field: e.field, message: e.message, unknown: e.unknown, suggestion: e.suggestion });
        return;
      }
      await alert({ title: 'Erreur', message: e?.message || 'Impossible d’enregistrer le modèle.' });
    }
  };

  const setText = (field) => (lang, value) => {
    setFieldError(null);
    setForm((f) => ({ ...f, [lang === 'fr' ? field : `${field}En`]: value }));
  };
  const ready = state === 'ready';

  return (
    <FormDialog
      open={open}
      onClose={close}
      title={form.id ? (form.displayName || 'Modifier le modèle') : 'Nouveau modèle'}
      onSubmit={handleSave}
      submitDisabled={!form.name || !form.subject || !form.body || !ready || Boolean(when.error) || Boolean(when.pending)}
      maxWidth="md"
    >
      <Stack spacing={2} sx={{ pt: 1 }}>
        {state === 'loading' && <LoadingState variant="skeleton" rows={4} />}
        {state === 'failed' && <ErrorAlert message="Impossible de charger le modèle." onRetry={() => read(templateId)} />}
        {ready && (
          <>
            {/* Rule 44 — a shipped email is named by the server; only the operator's own has a name to type. */}
            {!form.stableKey && (
              <TextField
                label="Nom du modèle"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                fullWidth
                required
              />
            )}
            {/* Rule 43 — « Quand ? » is one sentence; a moment the scheduler does not count from the day
                offset (the sequence, an action) reads as a fixed sentence. */}
            {form.when && !form.when.editable ? (
              <Box>
                <Typography variant="subtitle2">Quand</Typography>
                <Typography>{form.when.sentence}</Typography>
              </Box>
            ) : (
              <RelativeDayField
                days={when.days}
                direction={when.direction}
                anchorLabel={(form.when && form.when.anchorLabel) || 'l’arrivée'}
                onChange={changeWhen}
                error={when.error}
                example={when.example}
              />
            )}
            {form.sendModeLocked ? (
              <Box>
                <Typography variant="subtitle2">Mode d’envoi</Typography>
                <Typography>{form.sendModeLabel}</Typography>
                <FormHelperText>{form.sendModeHint}</FormHelperText>
              </Box>
            ) : (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <FormControl sx={{ flex: 1 }}>
                  <InputLabel>Mode d'envoi</InputLabel>
                  <Select
                    label="Mode d'envoi"
                    value={form.sendMode}
                    onChange={(e) => setForm({ ...form, sendMode: e.target.value })}
                  >
                    <MenuItem value="manual">Manuel : attend ma validation</MenuItem>
                    <MenuItem value="auto">{fixedMoment(form.when) ? `Automatique : ${lowerFirst(fixedMoment(form.when))}` : 'Automatique : part seul à 08:00'}</MenuItem>
                  </Select>
                  {form.sendMode === 'auto' ? (
                    <FormHelperText>
                      {fixedMoment(form.when) ? `Part sans validation. ${fixedMoment(form.when)}.` : 'Part sans validation, à sa date.'}
                    </FormHelperText>
                  ) : null}
                </FormControl>
              </Stack>
            )}

            {/* specs/emails/email-automation.md rule 17 — each variable by its French label, the chips insert it
                at the cursor; the English side is optional (empty: the email leaves in French). */}
            <ToggleButtonGroup size="small" exclusive value={language} onChange={(e, v) => v && setLanguage(v)} aria-label="Langue du modèle" sx={{ alignSelf: 'flex-start' }}>
              <ToggleButton value="fr" sx={{ minWidth: 56, minHeight: 40, '@media (pointer: coarse)': { minHeight: 44 } }}>FR</ToggleButton>
              <ToggleButton value="en" sx={{ minWidth: 56, minHeight: 40, '@media (pointer: coarse)': { minHeight: 44 } }}>EN</ToggleButton>
            </ToggleButtonGroup>
            <TokenTextField
              id="template-subject"
              label="Sujet"
              language={language}
              fr={form.subject}
              en={form.subjectEn || ''}
              onChange={setText('subject')}
              tokens={chips.variables}
              errorFr={fieldError?.field === 'subject' ? fieldError : undefined}
              errorEn={fieldError?.field === 'subjectEn' ? fieldError : undefined}
            />
            <TokenTextField
              id="template-body"
              label="Corps du message"
              language={language}
              fr={form.body}
              en={form.bodyEn || ''}
              onChange={setText('body')}
              tokens={chips.variables}
              flags={chips.conditions}
              minRows={10}
              errorFr={fieldError?.field === 'body' ? fieldError : undefined}
              errorEn={fieldError?.field === 'bodyEn' ? fieldError : undefined}
              helper={(
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                  Anglais vide : l'e-mail part en français. Une seule condition à la fois.
                </Typography>
              )}
            />

            <FormControl>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Switch
                  checked={Boolean(form.enabled)}
                  onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                />
                <Typography variant="body2">{form.enabled ? 'Modèle activé' : 'Modèle désactivé'}</Typography>
              </Box>
              {!form.enabled && form.disabledHint ? <FormHelperText>{form.disabledHint}</FormHelperText> : null}
            </FormControl>

            {/* Rule 12 — the sentences of an email are written on « Textes des e-mails », in its section; the J-7 hook too. */}
            {textsLink && form.textsSection ? (
              <Link component={RouterLink} to={`/settings/emails/textes#${form.textsSection}`} state={withReturnTo(location)}>
                {form.stableKey === 'arrival_reminder_7d' ? 'Accroche par logement et phrases : Textes des e-mails' : 'Phrases de cet e-mail : Textes des e-mails'}
              </Link>
            ) : null}

            {form.stableKey ? (
              <Typography variant="caption" color="text.secondary">
                E-mail livré avec l'application : les modifications sont conservées au prochain démarrage.
              </Typography>
            ) : null}
          </>
        )}
      </Stack>
    </FormDialog>
  );
}
