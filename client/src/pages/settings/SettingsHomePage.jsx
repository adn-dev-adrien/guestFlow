/**
 * SettingsHomePage — `/settings`, the summary of Paramètres (specs/settings/settings-rationalization.md rules
 * 24–27; UI/UX review 2026-10-18, proposal 20 and decision 12).
 *
 * The four groups of constants/settingsMenu.js, each page on one row with its state line computed by
 * the server (GET /api/settings/summary), and a search that understands the owner's words (caution,
 * iban, smtp, 2fa…). `/settings#<group>` — what a group of the sidebar opens — scrolls to that group
 * and marks it for a moment. The Plugins row is searched with the words its plugins bring, and a
 * word of one plugin opens that plugin's page (specs/plugins/plugins-list-detail.md rule 2).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router';
import withReturnTo from '../../utils/withReturnTo';
import {
  Box, Card, InputAdornment, List, ListItemButton, ListItemIcon, ListItemText, TextField, Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import PageActionBar from '../../components/PageActionBar';
import EmptyState from '../../components/EmptyState';
import { useAuth } from '../../hooks/useAuth';
import { canSeeRoute } from '../../constants/roles';
import { visibleSettingsGroups, PLUGINS_PATH } from '../../constants/settingsMenu';
import { PluginUpdatesCount } from '../../components/PluginUpdatesAlert';
import { settingsKeywordsOf } from '../../constants/settingsKeywords';
import { useSlot } from '../../plugins/sdk/useSlot';
import { matchSettingsRow } from '../../utils/settingsSearch';
import { settingsApi } from '../../services/settingsApi';

// Short enough for a 390 px phone (specs/settings/settings-rationalization.md rule 31).
const SEARCH_PLACEHOLDER = 'Chercher : iban, smtp, 2fa…';
const SEARCH_HINT = 'Essayer : iban, smtp, 2fa, caution.';

export default function SettingsHomePage() {
  const { user } = useAuth();
  const location = useLocation();
  const { hash } = location;
  const [lines, setLines] = useState({});
  const [query, setQuery] = useState('');
  const focusGroup = String(hash || '').replace(/^#/, '');

  useEffect(() => {
    let live = true;
    // The rows stand without their state lines: a failed read only leaves them out.
    settingsApi.getSettingsSummary().then((data) => { if (live) setLines((data && data.lines) || {}); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const groups = useMemo(
    () => visibleSettingsGroups((path) => canSeeRoute(user, path), { withExtras: true }),
    [user],
  );

  const integrationSections = useSlot('settings.integrations');
  const integrationWords = useMemo(() => new Map(integrationSections
    .flatMap((section) => (section.keywords || []).map((word) => [word, section.pluginId]))), [integrationSections]);
  const contributedWords = useSlot('settings.keywords');
  const keywordsOf = (entry) => (entry.path === PLUGINS_PATH ? [...settingsKeywordsOf(entry, contributedWords), ...integrationWords.keys()] : settingsKeywordsOf(entry, contributedWords));
  const targetOf = (path, keyword) => {
    const owner = path === PLUGINS_PATH && keyword ? integrationWords.get(keyword) : null;
    return owner ? `${path}/${owner}` : path;
  };

  const shown = groups.map((group) => ({
    ...group,
    rows: group.entries.map((entry) => {
      const line = lines[entry.path] || null;
      const hit = matchSettingsRow({ label: entry.label, line: line && line.text, keywords: keywordsOf(entry) }, query);
      return hit ? { entry, line, keyword: hit.keyword, to: targetOf(entry.path, hit.keyword) } : null;
    }).filter(Boolean),
  })).filter((group) => group.rows.length > 0);

  useEffect(() => {
    if (!focusGroup) return;
    const el = document.getElementById(`groupe-${focusGroup}`);
    if (el) el.scrollIntoView({ block: 'start' });
  }, [focusGroup]);

  return (
    <Box>
      <PageActionBar title="Paramètres" />
      <Box sx={{ maxWidth: 1240, mx: 'auto', p: { xs: 1.5, sm: 3 } }}>
        <TextField
          type="search"
          fullWidth
          size="small"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={SEARCH_PLACEHOLDER}
          slotProps={{
            htmlInput: { 'aria-label': 'Chercher un réglage', enterKeyHint: 'search' },
            input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> },
          }}
          sx={{ maxWidth: { md: 520 }, mb: 2.5, '& input': { fontSize: 16 } }}
        />
        {shown.length === 0 ? (
          <EmptyState icon={<SearchIcon />} title={`Aucun réglage pour « ${query.trim()} »`} message={SEARCH_HINT} />
        ) : (
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' }, gap: { xs: 2.5, md: 3 }, alignItems: 'start' }}>
            {shown.map((group) => (
              <Box key={group.id} id={`groupe-${group.id}`} component="section" aria-labelledby={`titre-${group.id}`} sx={{ scrollMarginTop: { xs: 128, sm: 144 } }}>
                <Typography id={`titre-${group.id}`} variant="sectionHeader" component="h2" sx={{ mb: 1, color: 'primary.main' }}>
                  {group.label}
                </Typography>
                <Card
                  variant="outlined"
                  sx={(t) => ({
                    transition: 'box-shadow 600ms ease-out',
                    boxShadow: focusGroup === group.id && !query ? `0 0 0 2px ${t.palette.primary.main}` : 'none',
                  })}
                >
                  <List disablePadding>
                    {group.rows.map(({ entry, line, keyword, to }, i) => (
                      <ListItemButton
                        key={entry.path}
                        component={Link}
                        to={to}
                        state={withReturnTo(location)}
                        divider={i < group.rows.length - 1}
                        sx={{ minHeight: 56, py: 1, gap: 0.5 }}
                      >
                        <ListItemIcon sx={{ minWidth: 36, color: 'text.secondary' }}><entry.Icon fontSize="small" /></ListItemIcon>
                        <ListItemText
                          primary={entry.label}
                          secondary={(
                            <>
                              {line && (
                                <Box component="span" sx={{ display: 'block', color: line.tone === 'warning' ? 'warning.main' : 'text.secondary' }}>
                                  {line.text}
                                </Box>
                              )}
                              {keyword && (
                                <Box component="span" sx={{ display: 'block', color: 'primary.main' }}>{`Contient : ${keyword}`}</Box>
                              )}
                            </>
                          )}
                          slotProps={{ primary: { sx: { fontWeight: 600 } }, secondary: { component: 'span' } }}
                          sx={{ minWidth: 0, my: 0 }}
                        />
                        {entry.path === PLUGINS_PATH && <PluginUpdatesCount />}
                        <ChevronRightIcon fontSize="small" sx={{ color: 'text.disabled', flex: 'none' }} aria-hidden />
                      </ListItemButton>
                    ))}
                  </List>
                </Card>
              </Box>
            ))}
          </Box>
        )}
      </Box>
    </Box>
  );
}
