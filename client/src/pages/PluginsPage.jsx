/**
 * PluginsPage — Paramètres › Plugins (specs/plugins/plugins-list-detail.md, specs/plugins/plugin-updates-signalled.md §3.B).
 *
 * `/parametres/plugins` lists the installed plugins as tiles, by theme; `/parametres/plugins/<id>` is the page of one
 * plugin (a back arrow to the tiles, at every width); `/parametres/plugins/ajouter` lists those still to install. Every
 * lifecycle action is immediate (no Save): the server answers with the new state, or a refusal the page shows in red.
 * After each change the auth context is refreshed, so the menu and every PluginGate follow without a reload.
 *
 * The settings a plugin contributes to the slot `settings.integrations` are drawn on its page; the bar's single Save
 * writes every plugin page that holds a draft, in the list's order, and stops on the first refusal, which opens its
 * page (rule 13). A page mounts when first opened and stays, so a draft survives a switch of plugin.
 *
 * Updates (`usePluginUpdate`): a tile and the plugin page offer « Mettre à jour », a banner « Tout mettre à jour » from
 * two updates on; « Rechercher des mises à jour » reads the registry again. An update restarts the instance: the page
 * says « Redémarrage en cours » and reloads once the server answers again. An install in a release reloads the page,
 * so the browser loads the new plugin's bundle.
 *
 * specs/plugins/plugins-phase-0-foundation.md rule 33: a successful uninstall says so in a toast whose « Voir »
 * opens « Ajouter un plugin » on that plugin.
 *
 * Props (tests only): onReload(to?), pollMs, restartTimeoutMs — see `usePluginUpdate`.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { Alert, Box, Button, CircularProgress, Typography } from '@mui/material';
import SyncIcon from '@mui/icons-material/Sync';
import PageActionBar from '../components/PageActionBar';
import SettingsFormPage from '../components/SettingsFormPage';
import PluginList from '../components/PluginList';
import PluginDetail from '../components/PluginDetail';
import PluginAvailableList from '../components/PluginAvailableList';
import TabDot from '../components/TabDot';
import ErrorAlert from '../components/ErrorAlert';
import LoadingState from '../components/LoadingState';
import { useToast } from '../components/DialogProvider';
import { useAuth } from '../hooks/useAuth';
import useLatestRequest from '../hooks/useLatestRequest';
import usePluginUpdate from '../hooks/usePluginUpdate';
import { announceUpdate } from '../hooks/useUpdatedToast';
import useSettingsForm from '../hooks/useSettingsForm';
import { useSlot } from '../plugins/sdk/useSlot';
import { BUNDLE_FAILURES } from '../plugins/runtimeModules';
import { pluginsApi } from '../services/pluginsApi';

const ACTIONS = {
  install: 'installPlugin',
  activate: 'activatePlugin',
  deactivate: 'deactivatePlugin',
  uninstall: 'uninstallPlugin',
  rollback: 'rollbackPlugin',
};
const run = (action, id, options) => (options ? pluginsApi[ACTIONS[action]](id, options) : pluginsApi[ACTIONS[action]](id));

const PLUGINS = '/parametres/plugins';
const ADD = 'ajouter';

/** The contributions of the slot `settings.integrations`, by plugin, each in its `order`. */
function sectionsByPlugin(sections) {
  const byPlugin = new Map();
  sections.forEach((section) => {
    if (!byPlugin.has(section.pluginId)) byPlugin.set(section.pluginId, []);
    byPlugin.get(section.pluginId).push(section);
  });
  return byPlugin;
}

export default function PluginsPage(restart) {
  const { user, refresh } = useAuth();
  const navigate = useNavigate();
  const params = useParams();
  const { pathname } = useLocation();
  // The address « ajouter » is its own route in App (it needs the management right), so it names no parameter.
  const pluginId = params.pluginId || (pathname === `${PLUGINS}/${ADD}` ? ADD : undefined);
  const { showSuccess, showError } = useToast();
  const updater = usePluginUpdate(restart);
  const manageable = Boolean(user && user.pluginsManageable);
  const adding = pluginId === ADD && manageable;
  const form = useSettingsForm({ groups: [], navigate, staysWithin: PLUGINS });
  const { setExternalDirty } = form;
  const [plugins, setPlugins] = useState(null);
  const [status, setStatus] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [errors, setErrors] = useState({});
  const [bannerError, setBannerError] = useState(null);
  const [searching, setSearching] = useState(false);
  const [scrollToId, setScrollToId] = useState(null);
  const [opened, setOpened] = useState(() => new Set());
  const [dirtyCards, setDirtyCards] = useState({});
  const [refused, setRefused] = useState(null);
  const cardRefs = useRef({});

  // specs/design-system/ui-review-2026-10-19-operations.md rule 39: the list a « Rechercher » asked for must not land on the state an
  // action wrote meanwhile.
  const beginLoad = useLatestRequest();
  const load = useCallback(async () => {
    const current = beginLoad();
    try {
      const [list, st] = await Promise.all([pluginsApi.getPlugins(), manageable ? pluginsApi.getPluginsStatus() : Promise.resolve(null)]);
      if (!current()) return;
      setPlugins(list);
      setStatus(st);
      setLoadError(null);
    } catch (e) {
      if (current()) setLoadError(e.message || 'Impossible de charger les plugins.');
    }
  }, [beginLoad, manageable]);

  useEffect(() => { load(); }, [load]);

  const installed = useMemo(() => (plugins || []).filter((p) => p.state !== 'available'), [plugins]);
  const available = useMemo(() => (plugins || []).filter((p) => p.state === 'available'), [plugins]);
  const sections = sectionsByPlugin(useSlot('settings.integrations'));
  const known = pluginId && !adding && installed.some((p) => p.id === pluginId) ? pluginId : null;
  const selectedId = adding ? null : known;
  const listing = !adding && !known;
  // Back on the tiles, the reader is where they left them (ScrollToTop has reset the page by the next frame).
  const listScroll = useRef(0);
  useEffect(() => {
    if (!listing || !listScroll.current) return undefined;
    const frame = requestAnimationFrame(() => window.scrollTo(0, listScroll.current));
    return () => cancelAnimationFrame(frame);
  }, [listing]);

  useEffect(() => {
    if (plugins && pluginId && pluginId !== ADD && !known) navigate(PLUGINS, { replace: true });
    if (plugins && user && pluginId === ADD && !manageable) navigate(PLUGINS, { replace: true });
  }, [plugins, user, pluginId, known, manageable, navigate]);

  useEffect(() => {
    if (selectedId && !opened.has(selectedId)) setOpened((prev) => new Set(prev).add(selectedId));
  }, [selectedId, opened]);

  const reloadAll = () => Promise.all([load(), refresh()]);

  // specs/plugins/plugin-updates-signalled.md rules 10, 11 — throws the refusal for the caller to show where it was asked.
  const runUpdate = async (targets, options) => {
    if (await updater.update(targets, options) !== 'done') return;
    await reloadAll();
    await announceUpdate(targets, { showSuccess, showError });
  };

  const handleAction = async (plugin, action, options) => {
    setBusyId(plugin.id);
    setErrors((prev) => ({ ...prev, [plugin.id]: null }));
    try {
      if (action === 'update') {
        const version = options && options.version;
        await runUpdate([{ id: plugin.id, name: plugin.name, version: version || plugin.update.version }], { version });
        return;
      }
      // Rule 15 — an installed plugin is landed on, whether the install reloads the page or restarts the server.
      const to = action === 'install' ? `${PLUGINS}/${plugin.id}` : undefined;
      if (await updater.follow(() => run(action, plugin.id, options), { to, timed: action === 'rollback' })) return;
      await reloadAll();
      if (action === 'install') navigate(`${PLUGINS}/${plugin.id}`);
      if (action === 'uninstall') {
        if (pluginId === plugin.id) navigate(PLUGINS, { replace: true });
        showSuccess(`${plugin.name} désinstallé. Il reste à ajouter.`, {
          label: 'Voir',
          onClick: () => { setScrollToId(plugin.id); navigate(`${PLUGINS}/${ADD}`); },
        });
      }
    } catch (e) {
      // A confirmation the server found stale: show the list as it is now, for the next click.
      if (options && (options.withRequirements || options.withDependents)) load();
      setErrors((prev) => ({ ...prev, [plugin.id]: e.message || 'L’action a échoué.' }));
    } finally {
      setBusyId(null);
    }
  };

  const updateAll = async () => {
    setBannerError(null);
    setBusyId('*');
    try {
      const targets = installed.filter((p) => p.update && p.update.installable)
        .map((p) => ({ id: p.id, name: p.name, version: p.update.version }));
      await runUpdate(targets, { all: true });
    } catch (e) {
      setBannerError(e.message || 'La mise à jour a échoué.');
    } finally {
      setBusyId(null);
    }
  };

  const searchUpdates = async () => {
    setSearching(true);
    setBannerError(null);
    try {
      await pluginsApi.refreshPlugins();
      await load();
    } catch (e) {
      setBannerError(e.message || 'Le registre n’a pas pu être lu.');
    } finally {
      setSearching(false);
    }
  };

  // A plugin that left the slot (switched off during the session) takes its draft with it: the page is
  // « modified » only by the sections still drawn.
  const liveKeys = [...sections.entries()].flatMap(([id, own]) => own.map(({ key }) => `${id}:${key}`)).join('\n');
  useEffect(() => {
    const live = new Set(liveKeys.split('\n'));
    setDirtyCards((prev) => (Object.keys(prev).every((key) => live.has(key))
      ? prev
      : Object.fromEntries(Object.entries(prev).filter(([key]) => live.has(key)))));
  }, [liveKeys]);
  useEffect(() => {
    setExternalDirty(Object.values(dirtyCards).some(Boolean));
  }, [dirtyCards, setExternalDirty]);

  const handleDirty = useCallback((key) => (dirty) => {
    setDirtyCards((prev) => (Boolean(prev[key]) === dirty ? prev : { ...prev, [key]: dirty }));
  }, []);
  const bindCard = (id) => (key) => ({
    ref: (el) => { cardRefs.current[`${id}:${key}`] = el; },
    onDirtyChange: handleDirty(`${id}:${key}`),
  });

  // Rule 13 — every plugin page with a draft, in the list's order; the first refusal stops the run and opens its page.
  const handleSave = async () => {
    setRefused(null);
    await form.save({
      afterSettings: async () => {
        for (const plugin of installed) {
          for (const { key } of sections.get(plugin.id) || []) {
            const card = cardRefs.current[`${plugin.id}:${key}`];
            if (!card || !dirtyCards[`${plugin.id}:${key}`]) continue;
            try {
              await card.save();
            } catch (err) {
              setRefused(plugin.id);
              if (plugin.id !== selectedId) navigate(`${PLUGINS}/${plugin.id}`);
              throw err;
            }
          }
        }
      },
    });
    load();
  };

  const handleCancel = () => {
    form.cancel();
    setRefused(null);
    Object.values(cardRefs.current).forEach((card) => { if (card && card.reset) card.reset(); });
  };

  // Rule 4 — a plugin with a draft shows the « modifié » dot in place of its state, one whose save was refused the « refusé » one.
  const dotOf = (id) => {
    if (refused === id) return <TabDot color="error" label="refusé" />;
    if (Object.entries(dirtyCards).some(([key, dirty]) => dirty && key.startsWith(`${id}:`))) return <TabDot color="primary" label="modifié" />;
    return null;
  };
  const keywordsOf = (id) => (sections.get(id) || []).flatMap((section) => section.keywords || []);

  const registryConfigured = Boolean(status && status.registry && status.registry.configured);
  const actionsBefore = manageable && registryConfigured && !adding
    ? [{ icon: searching ? <CircularProgress size={18} /> : <SyncIcon />, tooltip: 'Rechercher des mises à jour', onClick: searchUpdates, color: 'info', disabled: searching }]
    : [];

  if (loadError) {
    return (
      <Box>
        <PageActionBar title="Plugins" backTo="/settings" />
        <Box sx={{ p: { xs: 1.5, sm: 3 } }}><ErrorAlert message={loadError} onRetry={load} /></Box>
      </Box>
    );
  }
  if (!plugins) {
    return (
      <Box>
        <PageActionBar title="Plugins" backTo="/settings" />
        <LoadingState />
      </Box>
    );
  }

  return (
    <SettingsFormPage
      title={adding ? 'Ajouter un plugin' : 'Plugins'}
      form={form}
      onSave={handleSave}
      onCancel={handleCancel}
      actionsBefore={actionsBefore}
      maxWidth={900}
      backTo={adding ? PLUGINS : '/settings'}
      onBack={known ? () => navigate(PLUGINS) : undefined}
    >
      {listing && manageable && status && status.banner && status.updates > 1 && (
        <Alert
          severity="info"
          sx={{ mb: 2, flexWrap: 'wrap', alignItems: 'center', '& .MuiAlert-message': { flex: 1 } }}
          action={(
            <Button color="inherit" variant="outlined" onClick={updateAll} disabled={busyId !== null} sx={{ minHeight: 44, whiteSpace: 'nowrap' }}>
              Tout mettre à jour
            </Button>
          )}
        >
          {status.banner}
        </Alert>
      )}
      {bannerError && <Alert severity="warning" role="alert" sx={{ mb: 2 }}>{bannerError}</Alert>}

      {adding && (
        <PluginAvailableList plugins={available} busyId={busyId} errors={errors} onAction={handleAction} scrollToId={scrollToId} />
      )}

      <Box hidden={!listing} onClickCapture={() => { listScroll.current = window.scrollY; }} sx={{ display: listing ? 'block' : 'none' }}>
        <PluginList
          plugins={installed}
          dotOf={dotOf}
          keywordsOf={keywordsOf}
          onAdd={manageable ? () => navigate(`${PLUGINS}/${ADD}`) : undefined}
          manageable={manageable}
          busyId={busyId}
          errors={errors}
          onUpdate={(plugin) => handleAction(plugin, 'update')}
        />
        {status && status.registry && status.registry.label && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>{status.registry.label}</Typography>
        )}
      </Box>
      {installed.filter((p) => p.id === selectedId || opened.has(p.id)).map((plugin) => (
        <PluginDetail
          key={plugin.id}
          plugin={plugin}
          hidden={plugin.id !== selectedId}
          busy={busyId === plugin.id || busyId === '*'}
          updateDisabled={busyId !== null}
          error={errors[plugin.id]}
          bundleFailed={BUNDLE_FAILURES.has(plugin.id)}
          manageable={manageable}
          sections={sections.get(plugin.id) || []}
          bindCard={bindCard(plugin.id)}
          onAction={(action, options) => handleAction(plugin, action, options)}
          onUpdate={() => handleAction(plugin, 'update')}
        />
      ))}

      {updater.overlay}
    </SettingsFormPage>
  );
}
