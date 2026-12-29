/**
 * `estateMap` — the screen « Le domaine » (specs/guest-app/guest-app-estate-map.md rules 18-24): the list, the map and the open card, three columns from
 * 1 200 px, the map then the list then the card below. The open card is a local draft the page bar saves or reverts; every other change
 * (`move`, `order`, `publish`, `remove`, import) is written at once. The words are `field.props.texts`.
 */
import {
  useContext, useEffect, useRef, useState,
} from 'react';
import {
  Alert, Box, Button, Menu, MenuItem, Typography, useMediaQuery,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import ConfirmDialog from '@guestflow/components/ConfirmDialog';
import EmptyState from '@guestflow/components/EmptyState';
import ErrorAlert from '@guestflow/components/ErrorAlert';
import CardList from './estate/CardList';
import CardEditor from './estate/CardEditor';
import MapPane from './estate/MapPane';
import PhonePreview from '../PhonePreview';
import { MediaContext } from '../MediaDialog';
import { useDirtyGuard, useGuardedAction } from '../../hooks/useDirtyGuard';
import { usePreviewLang } from '../../hooks/usePreviewLang';
import { api } from '../../services/api';
import {
  NEW_ID, formOf, formOfModel, inputOf, isChanged, isPlaced, refusalsOf, viewOfCamera,
} from '../../utils/estateCard';

const PREVIEW_DELAY_MS = 300;
const NO_ERRORS = Object.freeze({ fields: {}, blocks: {} });

/**
 * A stored card opened: its draft and what the draft is compared with. `session` names this opening: what an editor sends later (an
 * upload that ends) reaches this draft only, kept through its saves, never the card opened since.
 */
const openOf = (card) => {
  const form = formOf(card);
  return { id: card.id, card, form, saved: form };
};

export default function EstateMapField({ field, value, ctx }) {
  const { props } = field;
  const { texts } = props;
  const { library } = useContext(MediaContext);
  const [data, setData] = useState(value);
  useEffect(() => { setData(value); }, [value]);
  const [edit, setEdit] = useState(null);
  // Bumped when the draft is replaced from outside the editors (another card, a save, X): those that keep the text as typed start again.
  const [generation, setGeneration] = useState(0);
  const [framing, setFraming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState(NO_ERRORS);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [importErrors, setImportErrors] = useState([]);
  const [menu, setMenu] = useState(null);
  const [removing, setRemoving] = useState(false);
  const map = useRef(null);
  const mapBox = useRef(null);
  const [dropOver, setDropOver] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const file = useRef(null);
  const addButton = useRef(null);
  const preview = useRef(null);
  const editor = useRef(null);
  const stacked = useMediaQuery((theme) => theme.breakpoints.down('lg'), { noSsr: true });
  const [lang, setLang] = usePreviewLang();
  const [model, setModel] = useState(null);
  const [frozen, setFrozen] = useState(false);
  const [offline, setOffline] = useState(false);
  const guarded = useGuardedAction();

  const dirty = Boolean(edit) && (edit.id === NEW_ID || isChanged(edit.form, edit.saved));
  useDirtyGuard(dirty);
  // Stacked, the opened card is below the list: it comes to the screen.
  const openId = edit ? edit.id : null;
  useEffect(() => { if (stacked && openId !== null) editor.current?.scrollIntoView?.({ block: 'start' }); }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps
  // So does a refusal, drawn there too: a card dropped too far away would come back without a word.
  useEffect(() => { if (stacked && error) editor.current?.scrollIntoView?.({ block: 'start' }); }, [error]); // eslint-disable-line react-hooks/exhaustive-deps
  const placing = Boolean(edit) && !isPlaced(edit.form);

  const clear = () => { setErrors(NO_ERRORS); setError(null); setNotice(null); setImportErrors([]); };
  const sessions = useRef(0);
  const replace = (next) => {
    sessions.current += 1;
    setEdit(next && { ...next, session: sessions.current });
    setGeneration((g) => g + 1);
  };
  const show = (next) => {
    clear();
    setFraming(false);
    setModel(null);
    setFrozen(false);
    replace(next);
  };
  /** `patch` is an object, or a function of the current draft for what arrives after an upload. */
  const change = (patch, session = edit && edit.session) => {
    setErrors(NO_ERRORS);
    setEdit((e) => (!e || e.session !== session ? e : { ...e, form: { ...e.form, ...(typeof patch === 'function' ? patch(e.form) : patch) } }));
  };
  const select = (card) => {
    if (!card || card.id === NEW_ID || (edit && card.id === edit.id)) return;
    const stored = data.cards.find((c) => c.id === card.id);
    if (!stored) return;
    guarded(() => {
      show(openOf(stored));
      if (isPlaced(stored)) map.current?.flyTo(stored);
    });
  };
  const start = (chosen) => {
    setMenu(null);
    guarded(() => {
      const form = formOfModel(chosen, data.defaultView);
      show({ id: NEW_ID, card: null, form, saved: form });
    });
  };

  /** One operation that answers the fresh list; its refusal is shown above the screen. */
  const run = async (op, body) => {
    setBusy(true);
    clear();
    try {
      const result = await ctx.op(field.key, op, body);
      setData(result.value);
      return result;
    } catch (err) {
      setError(err.message);
      // Only the card that is gone closes: another one's draft is kept.
      if (err.code === 'CARD_NOT_FOUND') { setEdit((e) => (e && e.id === body.id ? null : e)); await ctx.refresh(); }
      return null;
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    const { session, form: sent } = edit;
    const { card, keys } = inputOf(sent);
    const creating = edit.id === NEW_ID;
    setBusy(true);
    clear();
    try {
      const result = await ctx.op(field.key, creating ? 'create' : 'update', creating ? { card } : { id: edit.id, card });
      setData(result.value);
      // The draft stays: what was typed or uploaded meanwhile is still to save.
      const { coverMediaId } = result.card;
      setEdit((e) => (!e || e.session !== session ? e : {
        ...e,
        id: result.card.id,
        card: result.card,
        form: e.form.coverMediaId === sent.coverMediaId ? { ...e.form, coverMediaId } : e.form,
        saved: { ...sent, coverMediaId },
      }));
      setNotice(texts.saved);
    } catch (err) {
      if (err.errors) setErrors(refusalsOf(err.errors, keys));
      setError(err.errors ? null : err.message);
    } finally {
      setBusy(false);
    }
  };
  const cancel = () => {
    clear();
    setFraming(false);
    replace(edit.id !== NEW_ID ? openOf(edit.card) : null);
  };

  const move = (id, position) => {
    if (edit && id === edit.id) { change(position); return; }
    run('move', { id, ...position });
  };
  // A card dropped from the list: the map must be what is under the pointer, not the page bar above it.
  const pointAt = (x, y) => {
    if (document.elementFromPoint && !mapBox.current.contains(document.elementFromPoint(x, y))) return null;
    return map.current?.pointAt(x, y) || null;
  };
  const publish = async (published) => {
    const result = await run('publish', { id: edit.id, published });
    if (result) setEdit((e) => (e && e.id === result.card.id ? { ...e, card: result.card } : e));
  };
  const remove = async () => {
    setRemoving(false);
    const result = await run('remove', { id: edit.id });
    if (result) { setEdit(null); setNotice(texts.removed); }
  };
  const importRecipe = async (archive) => {
    if (!archive) return;
    const form = new FormData();
    form.append('file', archive);
    setBusy(true);
    clear();
    try {
      const { card } = await api.importEstateCard(form);
      setData((d) => ({ ...d, cards: [card, ...d.cards] }));
      // The imported photos join the library.
      await ctx.refresh();
      guarded(() => { show(openOf(card)); setNotice(texts.imported); });
    } catch (err) {
      if (Array.isArray(err.errors)) setImportErrors(err.errors);
      else setError(err.message);
    } finally {
      setBusy(false);
      if (file.current) file.current.value = '';
    }
  };
  const keepView = () => {
    const camera = map.current?.camera();
    if (camera) change({ view: viewOfCamera(camera) });
    setFraming(false);
  };

  // ---------------------------------------------------------------- the phone preview (rule 23)
  const input = edit && edit.form.title.fr.trim() ? JSON.stringify(inputOf(edit.form).card) : null;
  useEffect(() => {
    if (!input) return undefined;
    let stale = false;
    const timer = setTimeout(() => {
      ctx.op(field.key, 'preview', { card: JSON.parse(input), lang }).then(
        ({ card }) => {
          if (stale) return;
          setModel({ kind: 'estate', card, tabs: [] });
          setFrozen(false);
          setOffline(false);
        },
        (err) => {
          if (stale) return;
          if (err.status === 422) setFrozen(true);
          else setOffline(true);
        },
      );
    }, PREVIEW_DELAY_MS);
    return () => { stale = true; clearTimeout(timer); };
  }, [input, lang, edit?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- the page bar
  const latest = useRef({});
  latest.current = { save, cancel };
  const open = Boolean(edit);
  useEffect(() => {
    ctx.setBar(open ? {
      title: ctx.screen.title,
      onSave: () => latest.current.save(),
      saveDisabled: !dirty || busy,
      saveBusy: busy,
      onCancel: () => latest.current.cancel(),
      cancelDisabled: !dirty || busy,
      actionsBefore: [{ icon: <VisibilityOutlinedIcon />, tooltip: texts.preview, color: 'info', onClick: () => preview.current?.scrollIntoView({ block: 'start' }) }],
    } : null);
  }, [open, dirty, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => ctx.setBar(null), []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- the map's cards, in the guest's shape
  const coverOf = (id) => library.find((m) => m.id === id) || null;
  const pinOf = (card, form, id) => ({
    id,
    title: form.title.fr || (id === NEW_ID ? texts.newCard : texts.untitled),
    lat: form.lat,
    lng: form.lng,
    view: form.view,
    published: Boolean(card && card.published),
    cover: coverOf(form.coverMediaId) || (card && card.cover),
  });
  const pins = data.cards.map((c) => (edit && edit.id === c.id ? pinOf(edit.card, edit.form, c.id) : {
    ...c, title: c.title.fr,
  }));
  if (edit && edit.id === NEW_ID) pins.push(pinOf(null, edit.form, NEW_ID));

  const stored = edit ? edit.card : null;
  const offlineReason = !edit ? null : (
    (!edit.form.title.fr.trim() && texts.needTitle)
    || (!isPlaced(edit.form) && texts.needPosition)
    || (dirty && texts.saveFirst)
    // The save takes the first photo of the content when no cover was chosen.
    || (!(edit.form.coverMediaId || stored?.coverMediaId) && texts.needCover)
    || null
  );

  return (
    <Box
      sx={{
        display: 'grid',
        gap: 2,
        alignItems: 'start',
        gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: 'minmax(200px,260px) minmax(0,1fr) minmax(320px,390px)' },
        gridTemplateAreas: { xs: '"map" "list" "card"', lg: edit || error || notice || importErrors.length ? '"list map card"' : '"list map map"' },
      }}
    >
      <Box sx={{ gridArea: 'list', display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 1.5, minWidth: 0 }}>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button ref={addButton} variant="outlined" startIcon={<AddIcon />} aria-haspopup="menu" disabled={busy} onClick={(e) => setMenu(e.currentTarget)} sx={{ minHeight: 44 }}>{texts.addLabel}</Button>
          <Button color="inherit" startIcon={<UploadFileIcon />} disabled={busy} onClick={() => file.current && file.current.click()} sx={{ minHeight: 44 }}>{texts.importLabel}</Button>
          <input ref={file} type="file" accept=".zip,application/zip" hidden aria-label={texts.importLabel} onChange={(e) => importRecipe(e.target.files && e.target.files[0])} />
        </Box>
        <Menu anchorEl={menu} open={Boolean(menu)} onClose={() => setMenu(null)}>
          {props.models.map((m) => <MenuItem key={m.key} onClick={() => start(m)} sx={{ minHeight: 44 }}>{m.label}</MenuItem>)}
        </Menu>
        {data.cards.length ? (
          <CardList
            cards={data.cards}
            selectedId={edit ? edit.id : null}
            onSelect={select}
            onOrder={(ids) => run('order', { ids })}
            busy={busy}
            pointAt={mapFailed ? null : pointAt}
            onDropOver={setDropOver}
            onPlace={move}
            texts={texts}
          />
        ) : null}
        {!data.cards.length && !edit ? <EmptyState message={texts.emptyMessage} actionLabel={texts.addLabel} onAction={() => setMenu(addButton.current)} /> : null}
      </Box>

      <Box ref={mapBox} sx={{ gridArea: 'map', minWidth: 0, position: { lg: 'sticky' }, top: { lg: 'var(--gf-page-bar-bottom, 140px)' } }}>
        <MapPane
          mapRef={map}
          cards={pins}
          center={data.center}
          selectedId={edit ? edit.id : null}
          placing={placing}
          framing={framing}
          dropOver={dropOver}
          failed={mapFailed}
          onFail={() => setMapFailed(true)}
          onSelect={select}
          onMove={move}
          onPlace={(position) => change(position)}
          onKeepView={keepView}
          texts={texts}
        />
      </Box>

      <Box ref={editor} sx={{ gridArea: 'card', scrollMarginTop: 'var(--gf-page-bar-bottom, 140px)', display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 2, minWidth: 0 }}>
        {error ? <ErrorAlert message={error} /> : null}
        {notice ? <Alert severity="success" onClose={() => setNotice(null)}>{notice}</Alert> : null}
        {importErrors.length ? (
          <Alert severity="error" onClose={() => setImportErrors([])}>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{texts.importRefused}</Typography>
            <Box component="ul" sx={{ m: 0, pl: 2, overflowWrap: 'anywhere' }}>
              {importErrors.map((e) => <li key={`${e.field}:${e.message}`}>{e.field} : {e.message}</li>)}
            </Box>
          </Alert>
        ) : null}
        {edit ? (
          <>
            <CardEditor
              key={generation}
              form={edit.form}
              stored={stored}
              errors={errors}
              onChange={change}
              onPublish={publish}
              offlineReason={offlineReason}
              onFrame={() => { map.current?.flyTo(edit.form); setFraming(true); }}
              onResetView={() => { change({ view: data.defaultView }); setFraming(false); }}
              onRemove={() => setRemoving(true)}
              props={props}
              busy={busy}
            />
            <Box ref={preview} sx={{ scrollMarginTop: 140, overflow: 'hidden' }}>
              <PhonePreview model={model} title={texts.preview} lang={lang} onLang={setLang} frozen={frozen} offline={offline} />
            </Box>
          </>
        ) : null}
      </Box>

      <ConfirmDialog
        open={removing}
        onClose={() => setRemoving(false)}
        onConfirm={remove}
        title={texts.confirmRemove.title}
        message={texts.confirmRemove.message.replace('{title}', stored ? stored.title.fr : '')}
        confirmLabel={texts.confirmRemove.confirmLabel}
      />
    </Box>
  );
}
