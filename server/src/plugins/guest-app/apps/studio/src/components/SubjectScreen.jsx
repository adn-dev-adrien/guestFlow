/**
 * SubjectScreen — one screen of a Studio subject, drawn entirely from what GuestFlow describes (specs/guest-app/guest-app-studio-subject-interface.md rules 6-14, 17-19).
 * It loads the screen with its values, keeps the draft (`useScreenDraft`), saves it with the page bar (`save: 'bar'`), lets the composite types write at once
 * (`immediate`) or shows it read-only (`none`), draws every refusal under its field by path (rule 11) and the first in an alert, runs the declared actions
 * (the page bar's `actionsBefore`, or under their field, with a confirmation when the server asks for one), guards leaving with unsaved changes (rule 12), and feeds the
 * phone: the draft is posted, debounced by 300 ms, and the preview model GuestFlow answers is handed to `PhonePreview` — the last good one stays while a refused draft
 * freezes it, and « Aperçu hors ligne » when the request fails.
 *
 * Props: `subject` (the entry of `GET /studio/subjects`), `instance` (`{ id, name }`, or null for a singleton), `screenKey`, `sub` (the rest of the address:
 * the booklet's page), `onInstanceChange(subject, id, { enabled, stateLabel })` after a save.
 */
import {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import {
  Alert, Box, Chip, Switch, Typography,
} from '@mui/material';
import PageActionBar from '@guestflow/components/PageActionBar';
import ErrorAlert from '@guestflow/components/ErrorAlert';
import LoadingState from '@guestflow/components/LoadingState';
import EmptyState from '@guestflow/components/EmptyState';
import ConfirmDialog from '@guestflow/components/ConfirmDialog';
import StudioPage from './StudioPage';
import Section from './Section';
import PhonePreview from './PhonePreview';
import FieldRenderer, { RENDERERS, isBare, isCompact, isKnown } from './FieldRenderer';
import { MediaContext } from './MediaDialog';
import { ActionIcon } from './StudioIcon';
import useScreenDraft from '../hooks/useScreenDraft';
import { useLoad } from '../hooks/useLoad';
import { useDirtyGuard, useGuardedNavigate } from '../hooks/useDirtyGuard';
import { usePreviewLang } from '../hooks/usePreviewLang';
import { api } from '../services/api';
import { allFields, isVisible, payloadOfDraft } from '../utils/screenValues';
import { fill } from '../utils/texts';
import {
  MAX_VIDEO_BYTES, VIDEO_TOO_HEAVY, capturePoster, preparePhoto,
} from '../utils/media';

const PREVIEW_DELAY_MS = 300;
export const REFUSED_SUMMARY = 'Corrigez les champs signalés.';
const NOT_FOUND = new Set(['SUBJECT_UNAVAILABLE', 'INSTANCE_NOT_FOUND', 'SCREEN_NOT_FOUND']);

/** The keys of the fields a composite draws itself (the hours' scope and « own hours » switch). */
function claimedKeys(fields) {
  return new Set(fields.filter((f) => f.type === 'weeklyHours').flatMap((f) => [f.props.scopeField, f.props.ownField]));
}

const without = (errors, key) => Object.fromEntries(Object.entries(errors).filter(([path]) => path !== key && !path.startsWith(`${key}.`)));

function ScreenBody({
  subject, subjectRef, initial, sub, onInstanceChange,
}) {
  const d = useScreenDraft(initial);
  const { screen, draft } = d;
  const go = useGuardedNavigate();
  const [lang, setLang] = usePreviewLang();
  const [busy, setBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(null);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [shared, setSharedState] = useState({});
  const [bar, setBar] = useState(null);
  const [barActions, setBarActionsMap] = useState({});
  const [media, setMedia] = useState(initial.media || []);
  const [confirm, setConfirm] = useState(null);
  const [focus, setFocus] = useState(null);
  const [tick, setTick] = useState(0);
  const [model, setModel] = useState(null);
  const [frozen, setFrozen] = useState(false);
  const [offline, setOffline] = useState(false);
  const [previewErrors, setPreviewErrors] = useState({});
  const previewRef = useRef(null);
  const seq = useRef(0);
  const first = useRef(true);

  useDirtyGuard(d.dirty);

  const fields = useMemo(() => allFields(screen), [screen]);
  const claimed = useMemo(() => claimedKeys(fields), [fields]);
  const base = `/${subject.slug}${subject.singleton ? '' : `/${subjectRef.id}`}/${screen.key}`;
  const uploadField = (fields.find((f) => f.type === 'media' || f.type === 'mediaLibrary' || f.type === 'estateMap') || { key: 'heroMediaId' }).key;

  // ---------------------------------------------------------------- preview (rules 19, 20)
  useEffect(() => {
    if (!screen.preview) return undefined;
    const mine = ++seq.current;
    const run = () => api.previewScreen(subjectRef, screen.key, { values: payloadOfDraft(screen, draft), lang, ...(focus ? { focus } : {}) }).then(
      (answer) => {
        if (mine !== seq.current) return;
        setModel(answer.model);
        setFrozen(false);
        setOffline(false);
        setPreviewErrors({});
      },
      (err) => {
        if (mine !== seq.current) return;
        if (err.status === 422) {
          setFrozen(true);
          setOffline(false);
          setPreviewErrors(err.errors || {});
        } else {
          setOffline(true);
        }
      },
    );
    const timer = setTimeout(run, first.current ? 0 : PREVIEW_DELAY_MS);
    first.current = false;
    return () => clearTimeout(timer);
  }, [draft, lang, focus, tick, screen, subjectRef]);

  // ---------------------------------------------------------------- what a field is offered
  const refreshPreview = useCallback(() => setTick((t) => t + 1), []);
  const setBarActions = useCallback((id, actions) => setBarActionsMap((m) => (actions.length ? { ...m, [id]: actions } : Object.fromEntries(Object.entries(m).filter(([k]) => k !== id)))), []);
  const setShared = useCallback((patch) => setSharedState((s) => ({ ...s, ...patch })), []);
  const op = useCallback((fieldKey, name, body) => api.op(subjectRef, fieldKey, name, body), [subjectRef]);

  const refresh = useCallback(async () => {
    const next = await api.screen(subjectRef, screen.key);
    d.adopt(next, { keepDraft: true });
    if (next.media) setMedia(next.media);
  }, [subjectRef, screen.key, d]);

  const sendMedia = useCallback(async (name, file) => {
    const form = new FormData();
    form.append('file', file);
    const { media: created } = await api.op(subjectRef, uploadField, name, form);
    setMedia((list) => [created, ...list.filter((m) => m.id !== created.id)]);
    return created;
  }, [subjectRef, uploadField]);
  const uploadMedia = useCallback(async (file) => sendMedia('upload', await preparePhoto(file)), [sendMedia]);
  // The video first, then the picture of its first second, read from the stored file (guest-app-estate-map rule 26).
  const uploadVideo = useCallback(async (file) => {
    if (file.size > MAX_VIDEO_BYTES) throw new Error(VIDEO_TOO_HEAVY);
    const video = await sendMedia('uploadVideo', file);
    const poster = await capturePoster(video.url);
    const posterId = poster ? await sendMedia('upload', poster).then((m) => m.id, () => null) : null;
    return { video, posterId };
  }, [sendMedia]);

  const runAction = async (key) => {
    setActionBusy(key);
    setError(null);
    setNotice(null);
    try {
      const result = await api.runAction(subjectRef, screen.key, key);
      if (result.screen) { d.adopt(result.screen, { keepDraft: true }); if (result.screen.media) setMedia(result.screen.media); }
      if (result.open) window.open(result.open, '_blank', 'noopener');
      if (result.message) setNotice(result.message);
      refreshPreview();
    } catch (err) {
      setError(err.message);
    } finally {
      setActionBusy(null);
    }
  };

  const ctx = {
    name: screen.chip,
    screen,
    subject: subjectRef,
    base,
    sub,
    draft,
    dirty: d.dirty,
    busy,
    shared,
    media,
    actionBusy,
    previewRef,
    set: (key, value) => { d.set(key, value); setErrors((e) => without(e, key)); },
    rebase: d.rebase,
    getField: (key) => fields.find((f) => f.key === key),
    fieldsOfType: (type) => fields.filter((f) => f.type === type),
    setShared,
    setBusy,
    setBar,
    setBarActions,
    setFocus,
    refreshPreview,
    refresh,
    op,
    uploadMedia,
    runAction,
    navigate: go,
    fail: setError,
    notify: setNotice,
  };

  // ---------------------------------------------------------------- save (rule 10)
  const save = async () => {
    setBusy(true);
    setError(null);
    setErrors({});
    setNotice(null);
    const previous = draft;
    try {
      const answer = await api.saveScreen(subjectRef, screen.key, d.payload());
      d.adopt(answer.screen);
      if (answer.screen.media) setMedia(answer.screen.media);
      onInstanceChange(subject, subjectRef.id, answer.instance);
      if (answer.screen.savedMessage) setNotice(answer.screen.savedMessage);
      await Promise.all(fields.filter((f) => isKnown(f) && RENDERERS[f.type].restoreAfterSave).map((f) => RENDERERS[f.type].restoreAfterSave(f, ctx, previous)));
    } catch (err) {
      setError(err.message);
      setErrors(err.errors || {});
    } finally {
      setBusy(false);
    }
  };
  const cancel = () => {
    d.cancel();
    setErrors({});
    setError(null);
    setNotice(null);
  };

  // ---------------------------------------------------------------- the page bar (rule 13)
  const actions = screen.actions.map((a) => ({
    icon: <ActionIcon name={a.icon} />,
    tooltip: a.tooltip,
    label: a.label,
    color: a.color,
    ariaDisabled: a.disabled || busy || actionBusy === a.key,
    onClick: () => (a.confirm ? setConfirm(a) : runAction(a.key)),
  }));
  const pageBar = bar ? <PageActionBar {...bar} /> : (
    <PageActionBar
      title={screen.title}
      subtitle={screen.chip ? <Chip size="small" label={screen.chip} /> : undefined}
      {...(screen.save === 'bar' ? {
        onSave: save, saveDisabled: !d.dirty || busy, saveBusy: busy, onCancel: cancel, cancelDisabled: !d.dirty || busy,
      } : {})}
      actionsBefore={[...actions, ...Object.values(barActions).flat()]}
    />
  );

  // ---------------------------------------------------------------- what is drawn
  // A room or floor just added has no name yet: its preview is refused, so the missing names are shown at once (guest-app-party-and-beds rule 39).
  const shown = ['smartHome', 'bedPlan'].includes(screen.preview) ? { ...previewErrors, ...errors } : errors;
  const drawn = (path) => fields.some((f) => isVisible(f, draft) && (path === f.key || path.startsWith(`${f.key}.`)));
  const unplaced = Object.entries(errors).filter(([path]) => !drawn(path));
  const refusal = error && (Object.keys(errors).length && !unplaced.length ? REFUSED_SUMMARY : error);

  const render = (field, section, sectionTitle) => (
    <FieldRenderer
      key={field.key}
      field={field}
      value={draft[field.key]}
      onChange={(value) => ctx.set(field.key, value)}
      error={shown[field.key]}
      errors={shown}
      ctx={ctx}
      section={section}
      sectionTitle={sectionTitle}
    />
  );

  const renderSection = (section) => {
    const visible = section.fields.filter((f) => isVisible(f, draft) && !claimed.has(f.key) && f.key !== section.toggle);
    const toggle = section.fields.find((f) => f.key === section.toggle);
    const description = section.description && typeof section.description === 'object' ? (draft[section.toggle] ? section.description.on : section.description.off) : section.description;
    const view = { ...section, description };
    if (!toggle && visible.length === 1 && isBare(visible[0])) return <Box key={section.key} sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'minmax(0,1fr)', minWidth: 0 }}>{render(visible[0], view)}</Box>;
    const row = visible.some((f) => f.type === 'action') ? visible.filter((f) => f.type === 'action' || (f.type === 'readOnly' && f.value && typeof f.value === 'object')) : [];
    const rest = visible.filter((f) => !row.includes(f));
    const twoColumns = rest.filter(isCompact).length >= 2;
    return (
      <Section
        key={section.key}
        id={section.key}
        title={section.title}
        description={description}
        action={toggle ? <Switch checked={Boolean(draft[toggle.key])} onChange={(e) => ctx.set(toggle.key, e.target.checked)} slotProps={{ input: { 'aria-label': toggle.label } }} /> : null}
      >
        {toggle && !draft[toggle.key] && section.offNote ? <Typography variant="body2" sx={{ color: 'text.secondary' }}>{section.offNote}</Typography> : null}
        {row.length ? (
          <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
            {[...row.filter((f) => f.type === 'action'), ...row.filter((f) => f.type !== 'action')].map((f) => render(f, undefined, section.title))}
          </Box>
        ) : null}
        {rest.length ? (
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0,1fr)', md: twoColumns ? 'minmax(0,1fr) minmax(0,1fr)' : 'minmax(0,1fr)' }, alignItems: 'start' }}>
            {rest.map((f, i) => (
              <Box key={f.key} sx={{ gridColumn: { md: twoColumns && pairedAt(rest, i) ? 'auto' : '1 / -1' }, minWidth: 0 }}>{render(f, undefined, section.title)}</Box>
            ))}
          </Box>
        ) : null}
      </Section>
    );
  };

  const phone = screen.preview ? (
    <Box ref={previewRef} sx={{ scrollMarginTop: 140 }}>
      <PhonePreview model={model} title={screen.previewTitle} lang={lang} onLang={setLang} frozen={frozen} offline={offline} />
    </Box>
  ) : null;

  return (
    <MediaContext.Provider value={{ library: media, upload: uploadMedia, uploadVideo }}>
      <StudioPage bar={pageBar} preview={phone} wide={fields.some((f) => f.type === 'estateMap')}>
        {refusal ? <ErrorAlert message={refusal} /> : null}
        {notice ? <Alert severity="success" onClose={() => setNotice(null)}>{notice}</Alert> : null}
        {screen.sections.map(renderSection)}
        <ConfirmDialog
          open={Boolean(confirm)}
          onClose={() => setConfirm(null)}
          onConfirm={() => { const a = confirm; setConfirm(null); runAction(a.key); }}
          title={confirm ? fill(confirm.confirm.title, { name: screen.chip }) : ''}
          message={confirm ? fill(confirm.confirm.message, { name: screen.chip }) : ''}
          confirmLabel={confirm ? confirm.confirm.confirmLabel : 'Confirmer'}
        />
      </StudioPage>
    </MediaContext.Provider>
  );
}

/** A short field shares its row only with a short neighbour (wifi network and password); alone, it takes the whole row. */
function pairedAt(fields, index) {
  let run = 0;
  for (let i = 0; i <= index; i += 1) run = isCompact(fields[i]) ? run + 1 : 0;
  if (!isCompact(fields[index])) return false;
  if (run % 2 === 0) return true;
  return index + 1 < fields.length && isCompact(fields[index + 1]);
}

export default function SubjectScreen({
  subject, instance, screenKey, sub, onInstanceChange,
}) {
  const go = useGuardedNavigate();
  const subjectRef = useMemo(() => ({ type: subject.type, id: subject.singleton ? 'main' : instance.id }), [subject.type, subject.singleton, instance]);
  const meta = subject.screens.find((s) => s.key === screenKey);
  const load = useLoad(() => api.screen(subjectRef, screenKey), [subjectRef, screenKey]);
  if (load.error && NOT_FOUND.has(load.error.code)) {
    return (
      <EmptyState
        title={load.error.code === 'SCREEN_NOT_FOUND' ? 'Écran introuvable' : undefined}
        message={load.error.message}
        actionLabel="Retour"
        onAction={() => go('/')}
      />
    );
  }
  if (!load.data) {
    return (
      <StudioPage bar={<PageActionBar title={meta ? meta.title : ''} subtitle={instance ? <Chip size="small" label={instance.name} /> : undefined} />}>
        {load.error ? <ErrorAlert message={load.error.message} onRetry={load.reload} /> : <LoadingState />}
      </StudioPage>
    );
  }
  return <ScreenBody key={`${subjectRef.type}/${subjectRef.id}/${screenKey}`} subject={subject} subjectRef={subjectRef} initial={load.data} sub={sub} onInstanceChange={onInstanceChange} />;
}
