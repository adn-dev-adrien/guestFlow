/**
 * PageEditor — one booklet page (rules 16-18, 48-49): its title FR / EN, its address, icon and cover, its sharing
 * with the other lodgings (share, stop sharing, duplicate to diverge), and its blocks — added from the palette,
 * reordered, each edited FR / EN side by side and, on a shared page, restricted to some lodgings.
 *
 * Its bar (spec §6.6), set on the screen's page bar through `ctx.setBar`: Save « Enregistrer le brouillon », Cancel, « Aperçu » and « Publier » before them,
 * « Supprimer la page » after. Saving writes the draft only; guests see it once « Publier » makes it the version of every booklet the page is placed in.
 * Every word is the booklet field's `texts.editor` (and `texts` for the publish line); the operations are the field's (`op`).
 *
 * Props: `pageId`, `field` (the `bookletPages` field), `ctx`, `op(name, body)` (the field's operation, which keeps its list fresh), `bookletPages`,
 *        `upToDate` (the booklet is published as it stands), `list` (the PagesList node, drawn above), `onChanged({ slug })` after a save / share / publish,
 *        `onDeleted()`, `onPublish()` (returns a promise).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert, Box, Button, Chip, IconButton, Menu, MenuItem, Paper, TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import PublicIcon from '@mui/icons-material/Public';
import IosShareIcon from '@mui/icons-material/IosShare';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import LinkOffIcon from '@mui/icons-material/LinkOff';
import ConfirmDialog from '@guestflow/components/ConfirmDialog';
import ErrorAlert from '@guestflow/components/ErrorAlert';
import LoadingState from '@guestflow/components/LoadingState';
import StatusBadge from '@guestflow/components/StatusBadge';
import Section from './Section';
import MediaPicker from './MediaPicker';
import SortableList, { moveItem } from './SortableList';
import BlockEditor, { emptyData } from './BlockEditor';
import { useLoad } from '../hooks/useLoad';
import { useDirtyGuard } from '../hooks/useDirtyGuard';
import {
  draftOf, isDirty, newBlock, saveDraft,
} from '../utils/pageDraft';
import { fill } from '../utils/texts';

const clone = (value) => JSON.parse(JSON.stringify(value));

function restrictionValue(ids) {
  return ids && ids.length === 1 ? String(ids[0]) : 'all';
}

export default function PageEditor({
  pageId, field, ctx, op, bookletPages, upToDate, list, onChanged, onDeleted, onPublish,
}) {
  const { props } = field;
  const texts = props.texts.editor;
  const selfName = ctx.name;
  const lodgings = props.targets.filter((t) => t.scope > 0);
  const self = props.targets.find((t) => t.self);
  const blockTypeLabel = (type) => (props.blockTypes.find((b) => b.type === type) || { label: type }).label;

  const page = useLoad(() => op('pageRead', { pageId }).then((r) => r.page), [pageId]);
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [duplicateAnchor, setDuplicateAnchor] = useState(null);

  // The page read from the server is the baseline and, after a save, the draft too: the server trims and drops an
  // empty English, so the copy written would stay « modified » for ever.
  const adopted = useRef(null);
  // Bumped when the draft is replaced from outside the editors (Annuler, a save): block editors that keep the text
  // as typed start again from the draft.
  const [generation, setGeneration] = useState(0);
  const adopt = (data, keep = null) => {
    adopted.current = data;
    const next = draftOf(data);
    setSaved(next);
    setDraft(keep || clone(next));
  };
  useEffect(() => {
    if (page.data && page.data !== adopted.current) adopt(page.data);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.data]);

  const dirty = isDirty(draft, saved);
  useDirtyGuard(dirty);

  const placements = page.data ? page.data.placements : [];
  const others = placements.filter((p) => p.propertyId !== (self && self.scope));
  const shared = others.length > 0;
  const placedIds = new Set(placements.map((p) => p.propertyId));
  const nameOf = (scope) => (props.targets.find((t) => t.scope === scope) || {}).name || `${scope}`;
  const notPlaced = lodgings.filter((t) => !placedIds.has(t.scope));
  const elsewhere = lodgings.filter((t) => !t.self);
  const otherNames = others.map((o) => o.name);

  const setField = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const setBlock = (key, patch) => setDraft((d) => ({ ...d, blocks: d.blocks.map((b) => (b.key === key ? { ...b, ...patch } : b)) }));

  const run = async (work, message) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await work();
      if (message) setNotice(message);
    } catch (err) {
      setError(err.blockIndex !== undefined ? `${fill(texts.blockLabel, { n: err.blockIndex + 1, type: blockTypeLabel(draft.blocks[err.blockIndex].type) })} : ${err.message}` : err.message);
    } finally {
      setBusy(false);
    }
  };

  const io = {
    savePage: (id, fields) => op('pageUpdate', { pageId: id, ...fields }),
    deleteBlock: (id) => op('blockDelete', { blockId: id }),
    createBlock: (id, block) => op('blockCreate', { pageId: id, ...block }).then((r) => r.block),
    saveBlock: (id, patch) => op('blockUpdate', { blockId: id, ...patch }),
    orderBlocks: (id, ids) => op('blockOrder', { pageId: id, blockIds: ids }),
  };

  // `writing` gets the ids of the blocks it creates. It goes on screen at once, whether or not the page can then be
  // read again: a retry never creates a block twice (spec §4.2). After a save refused half-way it stays the draft,
  // every edit kept; after a full save the page read back replaces it.
  const save = () => run(async () => {
    const writing = clone(draft);
    try {
      await saveDraft(io, pageId, writing, saved);
    } catch (failure) {
      setDraft(writing);
      const fresh = await page.reload();
      if (fresh) adopt(fresh, writing);
      throw failure;
    }
    setDraft(writing);
    const fresh = await page.reload();
    if (fresh) {
      adopt(fresh);
      setGeneration((g) => g + 1);
    }
    onChanged({ slug: writing.slug });
  }, shared ? fill(texts.savedShared, { names: otherNames.join(', ') }) : texts.saved);

  const share = (target) => run(async () => {
    await op('share', { pageId, target: target.key });
    await page.reload();
    onChanged({});
  }, fill(texts.shared, { name: target.name }));

  const unshare = (target) => run(async () => {
    await op('unshare', { pageId, target: target.key });
    await page.reload();
    onChanged({});
  }, fill(texts.unshared, { name: target.name }));

  const duplicate = (target) => run(async () => {
    setDuplicateAnchor(null);
    await op('duplicate', { pageId, target: target.key });
    onChanged({});
  }, fill(texts.duplicated, { name: target.name }));

  const publish = () => run(() => onPublish(), shared
    ? fill(texts.publishedShared, { names: [selfName, ...otherNames].join(' et ') })
    : fill(props.texts.publishedDone, { name: selfName }));

  const remove = () => run(async () => {
    setConfirmDelete(false);
    await op('pageDelete', { pageId });
    onDeleted();
  });

  const publishLabel = shared ? fill(texts.publishShared, { n: placements.length }) : props.texts.publish;
  const here = placements.find((p) => p.propertyId === (self && self.scope));
  const title = draft ? draft.title.fr || texts.untitled : '…';

  // The bar is the screen's; this editor sets it. The handlers read the latest state through a ref, so the bar is set again only when what it shows changes.
  const latest = useRef({});
  latest.current = { save, publish, remove };
  const sharedLabel = fill(texts.sharedLabel, { name: otherNames.join(', ') });
  const hereState = here ? (here.published ? 'published' : 'draft') : null;
  const publishTooltip = dirty ? texts.saveFirstPublish : publishLabel;
  useEffect(() => {
    ctx.setBar({
      title,
      subtitle: page.data ? (
        <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
          {hereState ? <StatusBadge status={hereState === 'published' ? 'success' : 'neutral'} label={hereState === 'published' ? texts.publishedBadge : texts.draftBadge} /> : null}
          {shared ? <StatusBadge status="info" label={sharedLabel} /> : null}
        </Box>
      ) : null,
      onSave: () => latest.current.save(),
      saveTooltip: 'Enregistrer le brouillon',
      saveDisabled: !dirty || busy,
      saveBusy: busy,
      onCancel: () => { setDraft(clone(saved)); setGeneration((g) => g + 1); setError(null); },
      cancelDisabled: !dirty || busy,
      actionsBefore: [
        { icon: <VisibilityOutlinedIcon />, tooltip: 'Aperçu', onClick: () => ctx.previewRef.current && ctx.previewRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' }), color: 'info' },
        {
          icon: <PublicIcon />, label: publishLabel, tooltip: publishTooltip, onClick: () => latest.current.publish(), color: 'success', ariaDisabled: dirty || upToDate || busy,
        },
      ],
      actionsAfter: [{ icon: <DeleteOutlineIcon />, tooltip: texts.deletePage, onClick: () => setConfirmDelete(true), color: 'error', disabled: busy }],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, Boolean(page.data), hereState, shared, sharedLabel, dirty, busy, upToDate, publishLabel, publishTooltip, saved]);
  useEffect(() => () => ctx.setBar(null), []); // eslint-disable-line react-hooks/exhaustive-deps

  const restrictionOptions = useMemo(() => [
    { value: 'all', label: placements.length === 2 ? texts.restrictionBoth : texts.restrictionAll },
    ...placements.map((p) => ({ value: String(p.propertyId), label: fill(texts.restrictionOnly, { name: p.name }) })),
  ], [placements]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!draft) {
    return (
      <>
        {list}
        {page.error ? <ErrorAlert message={page.error.message} onRetry={page.reload} /> : <LoadingState />}
      </>
    );
  }

  return (
    <>
      {list}
      {error ? <ErrorAlert message={error} /> : null}
      {notice ? <Alert severity="success" onClose={() => setNotice(null)}>{notice}</Alert> : null}
      {shared ? <Alert severity="info">{fill(texts.sharedAlert, { names: otherNames.join(' et de ') })}</Alert> : null}
      {page.data.placeholder ? <Alert severity="warning">{texts.placeholderAlert}</Alert> : null}

      <Section id="page">
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
          <TextField label={texts.titleFr} required value={draft.title.fr} onChange={(e) => setField({ title: { ...draft.title, fr: e.target.value } })} slotProps={{ htmlInput: { maxLength: props.texts.newPageDialog.titleMax } }} />
          <TextField label={texts.titleEn} value={draft.title.en} onChange={(e) => setField({ title: { ...draft.title, en: e.target.value } })} helperText={draft.title.fr && !draft.title.en ? texts.untranslated : ' '} slotProps={{ htmlInput: { maxLength: props.texts.newPageDialog.titleMax, lang: 'en' } }} />
          <TextField label={texts.slug} value={draft.slug} onChange={(e) => setField({ slug: e.target.value })} helperText={fill(texts.slugHelp, { slug: draft.slug || '…' })} slotProps={{ htmlInput: { maxLength: props.texts.newPageDialog.slugMax, autoCapitalize: 'off', spellCheck: false } }} />
          <TextField select label={texts.icon} value={draft.icon || ''} onChange={(e) => setField({ icon: e.target.value || null })}>
            <MenuItem value="">{texts.noIcon}</MenuItem>
            {props.pageIcons.map((i) => <MenuItem key={i.value} value={i.value}>{i.label}</MenuItem>)}
          </TextField>
        </Box>
        <MediaPicker label={texts.cover} ratio={texts.coverRatio} mediaId={draft.coverMediaId} onChange={(coverMediaId) => setField({ coverMediaId })} />
        {elsewhere.length ? (
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            {others.map((o) => {
              const target = lodgings.find((t) => t.scope === o.propertyId);
              return target ? (
                <Button key={o.propertyId} variant="outlined" color="inherit" startIcon={<LinkOffIcon />} disabled={busy || dirty} onClick={() => unshare(target)} sx={{ minHeight: 44 }}>
                  {fill(texts.unshare, { name: o.name })}
                </Button>
              ) : null;
            })}
            {notPlaced.map((t) => (
              <Button key={t.key} variant="outlined" startIcon={<IosShareIcon />} disabled={busy || dirty} onClick={() => share(t)} sx={{ minHeight: 44 }}>
                {fill(texts.share, { name: t.name })}
              </Button>
            ))}
            <Button variant="outlined" color="inherit" startIcon={<ContentCopyIcon />} disabled={busy || dirty} onClick={(e) => setDuplicateAnchor(e.currentTarget)} aria-haspopup="menu" sx={{ minHeight: 44 }}>
              {texts.duplicate}
            </Button>
            <Menu anchorEl={duplicateAnchor} open={Boolean(duplicateAnchor)} onClose={() => setDuplicateAnchor(null)}>
              {lodgings.map((t) => <MenuItem key={t.key} onClick={() => duplicate(t)} sx={{ minHeight: 44 }}>{t.name}{t.self ? texts.thisBooklet : ''}</MenuItem>)}
            </Menu>
            {dirty ? <Typography variant="caption" sx={{ color: 'text.secondary', alignSelf: 'center' }}>{texts.saveFirst}</Typography> : null}
          </Box>
        ) : null}
      </Section>

      {draft.blocks.length ? (
        <SortableList
          items={draft.blocks}
          getKey={(b) => b.key}
          label={(b) => blockTypeLabel(b.type)}
          onMove={(from, to) => setDraft((d) => ({ ...d, blocks: moveItem(d.blocks, from, to) }))}
          renderItem={(block, { index, handle, up, down }) => {
            const restricted = block.onlyForPropertyIds && block.onlyForPropertyIds.length === 1 ? nameOf(block.onlyForPropertyIds[0]) : null;
            const blockName = fill(texts.blockLabel, { n: index + 1, type: blockTypeLabel(block.type) });
            return (
              <Paper variant="outlined" component="section" aria-label={blockName} sx={{ p: { xs: 1.5, sm: 2 }, display: 'grid', gap: 1.5 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                  {handle}
                  <Typography variant="body2" sx={{ fontWeight: 600, flex: 1, minWidth: 120 }}>
                    {blockTypeLabel(block.type)}
                    {restricted ? <Box component="span" sx={{ color: 'primary.main', fontWeight: 600 }}>{fill(texts.restrictedTo, { names: restricted })}</Box> : null}
                  </Typography>
                  {shared ? (
                    <TextField
                      select
                      size="small"
                      label={texts.restrictionLabel}
                      value={restrictionValue(block.onlyForPropertyIds)}
                      onChange={(e) => setBlock(block.key, { onlyForPropertyIds: e.target.value === 'all' ? null : [Number(e.target.value)] })}
                      sx={{ minWidth: 190 }}
                    >
                      {restrictionOptions.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
                    </TextField>
                  ) : null}
                  {up}
                  {down}
                  <Tooltip title={texts.removeBlock}>
                    <IconButton aria-label={`${texts.removeBlock} (${blockName})`} color="error" onClick={() => setDraft((d) => ({ ...d, blocks: d.blocks.filter((b) => b.key !== block.key) }))} sx={{ width: 44, height: 44, border: 1, borderColor: 'divider' }}>
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Box>
                <BlockEditor
                  key={generation}
                  type={block.type}
                  data={block.data}
                  onChange={(data) => setBlock(block.key, { data })}
                  pages={bookletPages}
                  items={props.soldItems}
                  placeCategories={props.placeCategories}
                />
              </Paper>
            );
          }}
        />
      ) : (
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>{texts.noBlocks}</Typography>
      )}

      <Section id="palette" title={texts.paletteTitle}>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          {props.blockTypes.map((b) => (
            <Chip
              key={b.type}
              icon={<AddIcon />}
              label={b.label}
              variant="outlined"
              clickable
              onClick={() => setDraft((d) => ({ ...d, blocks: [...d.blocks, newBlock(b.type, emptyData(b.type))] }))}
              sx={{ minHeight: 44, borderRadius: 999, px: 0.5 }}
            />
          ))}
        </Box>
      </Section>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={remove}
        title={texts.confirmDelete.title}
        message={fill(shared ? texts.confirmDelete.messageShared : texts.confirmDelete.message, { title: draft.title.fr, names: [selfName, ...otherNames].join(' et de ') })}
        confirmLabel={texts.confirmDelete.confirmLabel}
      />
    </>
  );
}
