/**
 * Livret of a bath — its own placements (specs/guest-app/guest-app-studio-bath-as-lodging.md rule 3, bath spec rules 12, 20): existing pages of the shared
 * library placed under the bath, ordered, shown or hidden, removed and published like a lodging's, with beside them the phone preview of the chosen page as
 * the bath's guests read it (the saved draft). A page is written from a lodging's booklet; here it is only placed.
 */
import { useState } from 'react';
import { useParams } from 'react-router';
import {
  Box, Button, Chip, IconButton, Switch, TextField, Typography,
} from '@mui/material';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import PageActionBar from '@guestflow/components/PageActionBar';
import ErrorAlert from '@guestflow/components/ErrorAlert';
import LoadingState from '@guestflow/components/LoadingState';
import StudioPage from '../components/StudioPage';
import Section from '../components/Section';
import PhonePreview from '../components/PhonePreview';
import { useLoad } from '../hooks/useLoad';
import { useGuardedNavigate } from '../hooks/useDirtyGuard';
import { usePreviewLang } from '../hooks/usePreviewLang';
import { pageView } from '../utils/previewViews';
import { api } from '../services/api';

export default function BathBookletPage({ bath, lodgings }) {
  const id = bath.resourceId;
  const { pageId } = useParams();
  const go = useGuardedNavigate();
  const currentId = pageId ? Number(pageId) : null;
  const [lang, setLang] = usePreviewLang();
  const data = useLoad(() => api.bathBooklet(id), [id]);
  const preview = useLoad(() => api.bathPreview(id, lang), [id, lang]);
  const library = useLoad(() => Promise.all(lodgings.map((l) => api.booklet(l.propertyId))).then((all) => {
    const byId = new Map();
    all.forEach((b) => b.pages.forEach((p) => { if (!byId.has(p.id)) byId.set(p.id, p); }));
    return [...byId.values()].sort((a, b) => a.title.fr.localeCompare(b.title.fr, 'fr'));
  }), [lodgings.length]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const bar = <PageActionBar title="Livret" subtitle={<Chip size="small" label={bath.name} />} />;
  if (!data.data) return <StudioPage bar={bar}>{data.error ? <ErrorAlert message={data.error.message} onRetry={data.reload} /> : <LoadingState />}</StudioPage>;

  const pages = data.data.pages;
  const placed = new Set(pages.map((p) => p.id));
  const offered = (library.data || []).filter((p) => !placed.has(p.id));
  const run = async (work) => {
    setBusy(true);
    setError(null);
    try { await work(); await Promise.all([data.reload(), preview.reload()]); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const save = (list) => run(() => api.saveBathBooklet(id, list.map((p, sortOrder) => ({ pageId: p.id, sortOrder, published: p.published }))));
  const move = (index, step) => { const next = pages.slice(); const [item] = next.splice(index, 1); next.splice(index + step, 0, item); save(next); };

  const current = pages.find((p) => p.id === currentId) || null;
  const resolved = (preview.data && preview.data.pages) || [];
  const shownSlug = current ? current.slug : (pages[0] && pages[0].slug);
  const at = resolved.findIndex((p) => p.slug === shownSlug);
  const phone = (
    <PhonePreview
      view={pageView({
        lodgingName: bath.name,
        page: at >= 0 ? resolved[at] : null,
        nextTitle: at >= 0 && resolved[at + 1] ? resolved[at + 1].title : null,
        modules: ['booklet', 'shop', 'orders'],
      })}
      title={`Aperçu · ${bath.name}`}
      caption={current && at < 0 ? 'Cette page est cachée dans ce livret : la montrer pour la voir ici.' : 'Le brouillon enregistré, avec les vrais composants de l’app.'}
      lang={lang}
      onLang={setLang}
    />
  );
  return (
    <StudioPage bar={bar} preview={phone}>
      <Section id="livret" title="Infos pratiques" description="Les pages du livret que voient les clients de ce bain : comment venir, stationnement, vestiaire et douche, règles du bain, contacts. Ce sont les pages de la bibliothèque du livret, partagées avec les logements.">
        {error ? <ErrorAlert message={error} /> : null}
        {!pages.length ? <Typography variant="body2" sx={{ color: 'text.secondary' }}>Aucune page pour l’instant : le module « Infos pratiques » n’apparaît pas.</Typography> : null}
        {pages.map((page, index) => (
          <Box key={page.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, borderBottom: 1, borderColor: 'divider', py: 0.5, bgcolor: page.id === currentId ? 'action.selected' : undefined }}>
            <Button color="inherit" aria-current={page.id === currentId ? 'page' : undefined} onClick={() => go(`/bain/${id}/livret/${page.id}`)} sx={{ flex: 1, minWidth: 0, minHeight: 44, justifyContent: 'flex-start', textAlign: 'left', fontWeight: 600 }}>
              <Typography component="span" noWrap sx={{ fontWeight: 600 }}>{page.title.fr}</Typography>
            </Button>
            <IconButton aria-label={`Monter ${page.title.fr}`} disabled={busy || index === 0} onClick={() => move(index, -1)} sx={{ width: 44, height: 44 }}><ArrowUpwardIcon fontSize="small" /></IconButton>
            <IconButton aria-label={`Descendre ${page.title.fr}`} disabled={busy || index === pages.length - 1} onClick={() => move(index, 1)} sx={{ width: 44, height: 44 }}><ArrowDownwardIcon fontSize="small" /></IconButton>
            <Switch checked={page.published} disabled={busy} onChange={(e) => save(pages.map((p) => (p.id === page.id ? { ...p, published: e.target.checked } : p)))} slotProps={{ input: { 'aria-label': `Afficher ${page.title.fr}` } }} />
            <Button color="inherit" disabled={busy} onClick={() => run(() => api.unshareBathPage(page.id, id))} sx={{ minHeight: 44 }}>Retirer</Button>
          </Box>
        ))}
        {offered.length ? (
          <TextField select slotProps={{ select: { native: true }, inputLabel: { shrink: true } }} label="Ajouter une page existante" value="" disabled={busy} onChange={(e) => e.target.value && run(() => api.shareBathPage(Number(e.target.value), id))}>
            <option value="">Choisir une page…</option>
            {offered.map((p) => <option key={p.id} value={p.id}>{p.title.fr}</option>)}
          </TextField>
        ) : null}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
          <Button variant="outlined" disabled={busy || (data.data.upToDate && Boolean(data.data.version))} onClick={() => run(() => api.publishBath(id))} sx={{ minHeight: 44 }}>Publier</Button>
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>{data.data.version ? (data.data.upToDate ? 'Publié : les clients voient ces pages.' : 'Des changements ne sont pas encore publiés.') : 'Jamais publié : rien n’est visible des clients.'}</Typography>
        </Box>
      </Section>
    </StudioPage>
  );
}
