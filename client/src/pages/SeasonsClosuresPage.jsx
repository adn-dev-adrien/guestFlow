/**
 * SeasonsClosuresPage — `/parametres/vacances-fermetures[/:section]`, « Fermetures & absences »
 * (specs/pricing/closures-absences-split.md rules 1-4).
 *
 * One page, several sections told apart by what they stop: « Fermetures » and « Absences » are core; the plugins add
 * theirs through the slot `closures.tabs` (the school holidays). From `md` a sub-menu column sits left of the open
 * section; below, the page opens on the list of sections and a section opens full width with a back arrow.
 * Each section owns its URL; its « add » action sits in the page bar, and the
 * open section hands its handler over through `addRef`.
 *
 * A plugin section is `{ key, label, description, Icon, tone, addLabel, order, Component, fetchCount }`:
 * `Component` receives `{ addRef, onChanged }` (the core sections also their `wording`, rule 19), `fetchCount()` answers the count of its current and upcoming entries.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Box, useMediaQuery } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { Navigate, useNavigate, useParams } from 'react-router';
import PageActionBar from '../components/PageActionBar';
import LoadingState from '../components/LoadingState';
import SectionNav from '../components/SectionNav';
import EstablishmentClosuresPage from './EstablishmentClosuresPage';
import OperatorAbsencesPage from './OperatorAbsencesPage';
import { CLOSURES_PATH, CLOSURES_SECTION, ABSENCES_SECTION } from '../constants/closuresSections';
import { calendarApi } from '../services/calendarApi';
import { useSlot } from '../plugins/sdk/useSlot';
import { Contribution } from '../plugins/sdk/Slot';

const TITLE = 'Fermetures & absences';
const countOf = (rows) => (rows || []).filter((row) => row.status !== 'past').length;

const FALLBACK_WORDING = { closures: { stops: [], goes: [] }, absences: { stops: [], goes: [], emptyMessage: '' } };

const CORE = [
  { ...CLOSURES_SECTION, wordingKey: 'closures', Component: EstablishmentClosuresPage, fetchCount: async () => countOf(await calendarApi.getEstablishmentClosures()) },
  { ...ABSENCES_SECTION, wordingKey: 'absences', Component: OperatorAbsencesPage, fetchCount: async () => countOf(await calendarApi.getAbsences()) },
];

export default function SeasonsClosuresPage() {
  const { section: sectionKey } = useParams();
  const navigate = useNavigate();
  const phone = useMediaQuery(useTheme().breakpoints.down('md'));
  const pluginSections = useSlot('closures.tabs');
  const [wording, setWording] = useState(null);
  useEffect(() => {
    let stale = false;
    // The words only inform: without them the sections open with no line rather than not at all.
    Promise.resolve().then(() => calendarApi.getClosuresWording()).catch(() => null).then((found) => { if (!stale) setWording(found || FALLBACK_WORDING); });
    return () => { stale = true; };
  }, []);
  // « Absences » is listed only when a live plugin answers (rule 19).
  const sections = [...CORE.filter((s) => s.wordingKey !== 'absences' || !wording || wording.absences), ...pluginSections];
  const addRef = useRef(null);
  const [counts, setCounts] = useState({});
  const [countsToken, setCountsToken] = useState(0);
  const onChanged = useCallback(() => setCountsToken((n) => n + 1), []);

  const sectionKeys = sections.map((s) => s.key).join('|');
  useEffect(() => {
    let stale = false;
    sections.forEach((s) => {
      // The count only informs: a section that cannot be counted shows none.
      Promise.resolve().then(() => s.fetchCount()).then((n) => { if (!stale) setCounts((prev) => ({ ...prev, [s.key]: n })); }).catch(() => {});
    });
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sectionKeys, countsToken]);

  if (!wording) {
    return (
      <Box>
        <PageActionBar title={TITLE} backTo="/settings" />
        <LoadingState label="Chargement…" />
      </Box>
    );
  }
  const open = sections.find((s) => s.key === sectionKey);
  if (sectionKey && !open) return <Navigate to={CLOSURES_PATH} replace />;
  const current = open || (phone ? null : sections[0]);
  const go = (key) => navigate(`${CLOSURES_PATH}/${key}`);
  const add = () => { if (addRef.current) addRef.current(); };

  const items = sections.map((s) => ({
    key: s.key, label: s.label, description: s.description, icon: <s.Icon />, tone: s.tone, count: counts[s.key],
  }));
  const nav = <SectionNav items={items} value={phone ? null : current.key} onSelect={go} chevron={phone} ariaLabel="Rubriques" />;

  let content = null;
  if (current) {
    const body = <current.Component key={current.key} addRef={addRef} onChanged={onChanged} wording={wording[current.wordingKey]} />;
    content = current.pluginId
      ? <Contribution pluginId={current.pluginId} fallback={<LoadingState label={`Chargement : ${current.label}…`} />}>{body}</Contribution>
      : body;
  }

  return (
    <Box>
      <PageActionBar
        title={phone && current ? current.label : TITLE}
        backTo="/settings"
        onBack={phone && current ? () => navigate(CLOSURES_PATH) : undefined}
        create={current ? { label: current.addLabel, onClick: add } : undefined}
      />
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 3, px: { xs: 1.5, sm: 2, md: 3 }, py: { xs: 2, md: 3 }, maxWidth: 1240, mx: 'auto' }}>
        {(!phone || !current) && (
          <Box sx={{ width: { xs: '100%', md: 260 }, flex: 'none', position: { md: 'sticky' }, top: { md: 'calc(var(--gf-page-bar-bottom, 64px) + 16px)' } }}>{nav}</Box>
        )}
        {current && <Box sx={{ flex: 1, minWidth: 0, maxWidth: 900 }}>{content}</Box>}
      </Box>
    </Box>
  );
}
