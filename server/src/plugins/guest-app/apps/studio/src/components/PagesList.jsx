/**
 * PagesList — one place's booklet (rules 16-17): its pages in its own order (drag, or « Monter » / « Descendre »),
 * each published or kept as a draft in this place only, with « Partagée avec L'Estiva » when the page is placed
 * in another booklet too. Order and visibility are saved at once. Every word is the booklet field's `texts`.
 *
 * Props: `name` (the place), `texts`, `title` / `description` (the section's), `pages` (the booklet's `pages`), `currentId`, `onOpen(pageId)`,
 *        `onReorder(pages)`, `onTogglePublished(page, published)`, `onCreate()`, `busy`, `footer` (the booklet's state line).
 */
import {
  Box, Button, ButtonBase, Switch, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import StatusBadge from '@guestflow/components/StatusBadge';
import Section from './Section';
import SortableList, { moveItem } from './SortableList';
import { fill } from '../utils/texts';

export default function PagesList({
  name, texts, title, description, pages, currentId, onOpen, onReorder, onTogglePublished, onCreate, busy, footer,
}) {
  return (
    <Section
      id="pages"
      title={title || fill(texts.listTitle, { name })}
      description={description}
      action={<Button variant="outlined" startIcon={<AddIcon />} onClick={onCreate} sx={{ minHeight: 44 }}>{texts.newPage}</Button>}
    >
      {!pages.length ? <Typography variant="body2" sx={{ color: 'text.secondary' }}>{texts.emptyList}</Typography> : null}
      <SortableList
        items={pages}
        getKey={(p) => p.id}
        label={(p) => p.title.fr}
        disabled={busy}
        onMove={(from, to) => onReorder(moveItem(pages, from, to))}
        renderItem={(p, { handle, up, down }) => {
          const current = p.id === currentId;
          const shared = p.sharedWith.map((s) => s.name).join(', ');
          return (
            <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, p: 0.5, borderRadius: 2, bgcolor: current ? 'action.selected' : 'transparent' }}>
              {handle}
              <ButtonBase onClick={() => onOpen(p.id)} aria-current={current ? 'true' : undefined} sx={{ flex: 1, minWidth: 0, justifyContent: 'flex-start', textAlign: 'left', minHeight: 44, borderRadius: 1, px: 0.5 }}>
                <Box sx={{ minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 600 }} noWrap>{p.title.fr}</Typography>
                  <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mt: 0.25 }}>
                    <StatusBadge status={p.published ? 'success' : 'neutral'} label={p.published ? texts.published : texts.draft} wrap />
                    {shared ? <StatusBadge status="info" label={fill(texts.sharedWith, { names: shared })} wrap /> : null}
                    {p.placeholder ? <StatusBadge status="warning" label={texts.placeholder} wrap /> : null}
                  </Box>
                </Box>
              </ButtonBase>
              <Tooltip title={fill(p.published ? texts.hide : texts.show, { title: p.title.fr, name })}>
                <Switch
                  checked={p.published}
                  disabled={busy}
                  onChange={(e) => onTogglePublished(p, e.target.checked)}
                  slotProps={{ input: { 'aria-label': fill(texts.visibleIn, { title: p.title.fr, name }) } }}
                />
              </Tooltip>
              <Box data-testid="page-moves" sx={{ display: 'flex', gap: { xs: 0.5, sm: 1 }, flexBasis: { xs: '100%', sm: 'auto' }, pl: { xs: 5, sm: 0 } }}>{up}{down}</Box>
            </Box>
          );
        }}
      />
      {footer}
    </Section>
  );
}
