/**
 * `bookletPages` (rule 7): a place's booklet. In `author` mode (a lodging) the pages, their order and visibility, a « Nouvelle page » dialog, and the page being edited
 * (`PageEditor`: blocks, sharing, publishing) under its address `/<slug>/<id>/livret/<pageId>`. In `place` mode (a bath) only the pages of the shared library are placed
 * under the place, ordered, shown or hidden and removed. « Publier » is the screen's bar action (`ctx.runAction('publish')`); every change is an operation that answers the
 * fresh booklet, and refreshes the preview (`ctx.refreshPreview`) which points at the page being edited (`ctx.setFocus`). Every word is `field.props.texts`.
 */
import { useEffect, useState } from 'react';
import {
  Box, Button, IconButton, Switch, TextField, Typography,
} from '@mui/material';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ErrorAlert from '@guestflow/components/ErrorAlert';
import FormDialog from '@guestflow/components/FormDialog';
import Section from '../Section';
import PagesList from '../PagesList';
import PageEditor from '../PageEditor';
import { slugify } from '../../utils/pageDraft';
import { fill } from '../../utils/texts';

function NewPageDialog({ open, texts, onClose, onCreate }) {
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { if (open) { setTitle(''); setSlug(''); setTouched(false); setError(null); } }, [open]);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onCreate({ title: { fr: title.trim() }, slug });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormDialog open={open} onClose={onClose} title={texts.title} submitLabel={texts.submit} onSubmit={submit} submitDisabled={!title.trim() || !slug} submitBusy={busy}>
      <Box sx={{ display: 'grid', gap: 2, pt: 1 }}>
        {error ? <ErrorAlert message={error} /> : null}
        <TextField autoFocus label={texts.titleLabel} required value={title} onChange={(e) => { setTitle(e.target.value); if (!touched) setSlug(slugify(e.target.value)); }} slotProps={{ htmlInput: { maxLength: texts.titleMax } }} />
        <TextField label={texts.slugLabel} required value={slug} onChange={(e) => { setTouched(true); setSlug(e.target.value); }} helperText={texts.slugHelp} slotProps={{ htmlInput: { maxLength: texts.slugMax, autoCapitalize: 'off', spellCheck: false } }} />
      </Box>
    </FormDialog>
  );
}

/** The booklet of a place that only places pages of the library (a bath): the list, « Ajouter une page existante », the state line. */
function PlacedPages({
  field, booklet, current, busy, run, op, ctx, section,
}) {
  const { props } = field;
  const { texts } = props;
  const self = props.targets.find((t) => t.self);
  const { pages } = booklet;
  const placed = new Set(pages.map((p) => p.id));
  const offered = props.library.filter((p) => !placed.has(p.id));
  const save = (list) => run(() => op('reorder', { pages: list.map((p, sortOrder) => ({ pageId: p.id, sortOrder, published: p.published })) }));
  const move = (index, step) => { const next = pages.slice(); const [item] = next.splice(index, 1); next.splice(index + step, 0, item); save(next); };
  const state = !booklet.version ? texts.notPublishedYet : (booklet.upToDate ? texts.publishedUpToDate : texts.publishedStale);
  return (
    <Section id={section ? section.key : 'livret'} title={section ? section.title : null} description={section ? section.description : null}>
      {!pages.length ? <Typography variant="body2" sx={{ color: 'text.secondary' }}>{texts.emptyPlace}</Typography> : null}
      {pages.map((page, index) => (
        <Box key={page.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, borderBottom: 1, borderColor: 'divider', py: 0.5, bgcolor: page.id === current ? 'action.selected' : undefined }}>
          <Button color="inherit" aria-current={page.id === current ? 'page' : undefined} onClick={() => ctx.navigate(`${ctx.base}/${page.id}`)} sx={{ flex: 1, minWidth: 0, minHeight: 44, justifyContent: 'flex-start', textAlign: 'left', fontWeight: 600 }}>
            <Typography component="span" noWrap sx={{ fontWeight: 600 }}>{page.title.fr}</Typography>
          </Button>
          <IconButton aria-label={fill(texts.moveUp, { title: page.title.fr })} disabled={busy || index === 0} onClick={() => move(index, -1)} sx={{ width: 44, height: 44 }}><ArrowUpwardIcon fontSize="small" /></IconButton>
          <IconButton aria-label={fill(texts.moveDown, { title: page.title.fr })} disabled={busy || index === pages.length - 1} onClick={() => move(index, 1)} sx={{ width: 44, height: 44 }}><ArrowDownwardIcon fontSize="small" /></IconButton>
          <Switch checked={page.published} disabled={busy} onChange={(e) => save(pages.map((p) => (p.id === page.id ? { ...p, published: e.target.checked } : p)))} slotProps={{ input: { 'aria-label': fill(texts.displayLabel, { title: page.title.fr }) } }} />
          <Button color="inherit" disabled={busy} onClick={() => run(() => op('unshare', { pageId: page.id, target: self.key }))} sx={{ minHeight: 44 }}>{texts.remove}</Button>
        </Box>
      ))}
      {offered.length ? (
        <TextField select slotProps={{ select: { native: true }, inputLabel: { shrink: true } }} label={texts.addExisting} value="" disabled={busy} onChange={(e) => e.target.value && run(() => op('share', { pageId: Number(e.target.value), target: self.key }))}>
          <option value="">{texts.pickExisting}</option>
          {offered.map((p) => <option key={p.id} value={p.id}>{p.title.fr}</option>)}
        </TextField>
      ) : null}
      <Typography variant="body2" sx={{ color: 'text.secondary' }}>{state}</Typography>
    </Section>
  );
}

export default function BookletPagesField({ field, value, ctx, section }) {
  const { props } = field;
  const { texts } = props;
  const [booklet, setBooklet] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);
  useEffect(() => { setBooklet(value); }, [value]);

  const current = ctx.sub ? Number(ctx.sub) : null;
  const author = props.mode === 'author';
  const { setFocus, refreshPreview } = ctx;
  useEffect(() => { setFocus(current ? { pageId: current } : null); }, [current, setFocus]);

  // Every operation keeps the list as the server answers it.
  const op = async (name, body) => {
    const result = await ctx.op(field.key, name, body);
    if (result.value) setBooklet(result.value);
    return result;
  };
  const run = async (work) => {
    setBusy(true);
    setError(null);
    try { await work(); refreshPreview(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const writeBooklet = async (pages) => {
    const before = booklet;
    setBooklet({ ...booklet, pages });
    setBusy(true);
    setError(null);
    try {
      await op('reorder', { pages: pages.map((p, sortOrder) => ({ pageId: p.id, sortOrder, published: p.published })) });
      refreshPreview();
    } catch (err) {
      setBooklet(before);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const create = async (page) => {
    const { page: created } = await op('pageCreate', page);
    setCreating(false);
    refreshPreview();
    ctx.navigate(`${ctx.base}/${created.id}`);
  };
  const publish = async () => {
    await op('publish', {});
    refreshPreview();
    await ctx.refresh();
  };

  const alerts = (
    <>
      {error ? <ErrorAlert message={error} /> : null}
    </>
  );

  if (!author) {
    return (
      <>
        {alerts}
        <PlacedPages field={field} booklet={booklet} current={current} busy={busy} run={run} op={op} ctx={ctx} section={section} />
      </>
    );
  }

  const list = (
    <PagesList
      name={ctx.name}
      texts={texts}
      title={section && section.title}
      description={section && section.description}
      pages={booklet.pages}
      currentId={current}
      busy={busy}
      onOpen={(pid) => ctx.navigate(`${ctx.base}/${pid}`)}
      onReorder={writeBooklet}
      onTogglePublished={(page, published) => writeBooklet(booklet.pages.map((p) => (p.id === page.id ? { ...p, published } : p)))}
      onCreate={() => setCreating(true)}
      footer={<Typography variant="body2" sx={{ color: 'text.secondary' }}>{booklet.versionLine}</Typography>}
    />
  );
  const dialog = <NewPageDialog open={creating} texts={texts.newPageDialog} onClose={() => setCreating(false)} onCreate={create} />;

  if (current && booklet.pages.some((p) => p.id === current)) {
    return (
      <>
        <PageEditor
          key={current}
          pageId={current}
          field={field}
          ctx={ctx}
          op={op}
          bookletPages={booklet.pages}
          upToDate={booklet.upToDate}
          list={<>{alerts}{list}</>}
          onChanged={() => { refreshPreview(); }}
          onPublish={publish}
          onDeleted={() => { refreshPreview(); ctx.navigate(ctx.base); }}
        />
        {dialog}
      </>
    );
  }
  return (
    <>
      {alerts}
      {list}
      {booklet.pages.length ? <Typography variant="body2" sx={{ color: 'text.secondary' }}>{texts.pick}</Typography> : null}
      {dialog}
    </>
  );
}
