/**
 * ResourceDepartureDialog — the departure SAS of an outside session (specs/resources/outside-booking-fiche-page.md rules 39-40): the stay's departure wizard, in its blue « Départ » header,
 * built from the same shared SAS components (SasWizardShell, SasStepBody, SasToggleList, SasAnswerButtons, SasQtyRow, SasSettlementButtons, SasRecapFrame). Steps, in order:
 * Départ (intro) → Pendant la séance (the resource's « Options proposées » + « Autre article », into the end-of-session complement) → Serviettes / peignoirs (« tous rendus ? » Oui / Non)
 * → Éléments manquants (only on « Non ») → Récapitulatif fin de séance (a session or an arrival complement still owed is recalled, the end lines, what is collected, the settlement, « Valider et terminer »).
 *
 * Every figure is the server's (`GET/POST …/departure`, `…/departure/quote`): nothing is priced, summed or rounded here. Props: open, bookingId, onClose, onDone, onOpenFiche.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, Divider, Stack, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import FlightTakeoffIcon from '@mui/icons-material/FlightTakeoff';
import LocalOfferIcon from '@mui/icons-material/LocalOffer';
import DryCleaningIcon from '@mui/icons-material/DryCleaning';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import PeopleIcon from '@mui/icons-material/People';
import {
  api, formatCurrency, LoadingState, ErrorAlert, SuggestedArticlesStep, SalePaymentLink, StatusBadge, useSaleComponentsReady, FocusKeeper, useMoneyCommit, SasWizardShell, SasStepBody,
  SasSettlementButtons, chequeDateOf, isChequeDateRefusal, isChequeNumberRefusal, sasLockTooltip, SasToggleList, SasToggleRow, SasRecapFrame, SasAnswerButtons, SasIntroDateRow, SasQtyRow,
} from '../sdk';
import { paymentBody } from './BookingPaymentFields';
import { reportOf } from './sasSettlement';
import useDepartureQuote from './useDepartureQuote';

const TEXTS = Object.freeze({
  intro: 'Fin de séance',
  outside: 'Hors séjour',
  participants: (n) => `${n} participant${n > 1 ? 's' : ''}`,
  start: 'Commencer',
  next: 'Suivant',
  finish: 'Valider et terminer',
  close: 'Fermer',
  saving: 'Enregistrement…',
  proposed: 'Options proposées',
  otherArticles: 'Articles ajoutés',
  addsHint: 'Ajouté au complément de fin de séance.',
  missingAsk: 'Les serviettes et les peignoirs sont-ils tous rendus ?',
  missingTitle: 'Éléments manquants',
  missingNone: 'Aucun tarif : à saisir dans la Blanchisserie.',
  missingTotal: 'Total manquant',
  unit: (amount) => `${amount} l’unité`,
  recapTitle: 'Récapitulatif fin de séance',
  sessionOwed: 'Séance (non réglée)',
  arrivalOwed: 'Complément d’arrivée (non réglé)',
  endComplement: 'Complément de fin de séance',
  toCollect: 'À percevoir',
  nothingDue: 'Rien à encaisser.',
  nothingToBill: 'Rien à facturer en fin de séance.',
  settlement: 'Règlement de fin de séance',
  later: 'Pas maintenant',
  captions: {
    card: 'Encaissé par CB.',
    cheque: 'Réglé par chèque.',
    cash: 'Encaissé en caisse interne (hors comptabilité).',
    defer: 'Le reste dû reste à percevoir (rien n’est encaissé).',
  },
  linkAction: 'Envoyer un lien de paiement',
  linkWaiting: 'Lien envoyé — en attente du paiement',
  vatRate: (rate) => `TVA ${rate} %`,
  saveFailed: 'Impossible d’enregistrer le départ.',
  notFound: 'Réservation introuvable.',
  done: 'Départ déjà enregistré.',
});

const euros = (cents) => formatCurrency((Number(cents) || 0) / 100);
const dim = (on) => ({ opacity: on ? 0.6 : 1, transition: 'opacity 120ms' });
const NO_REFUSALS = [];
const MAX_COUNT = 999;
const STEP_META = {
  intro: { title: 'Départ', Icon: FlightTakeoffIcon },
  adds: { title: 'Pendant la séance', Icon: LocalOfferIcon },
  missingAsk: { title: 'Serviettes / peignoirs', Icon: DryCleaningIcon },
  missingList: { title: 'Éléments manquants', Icon: DryCleaningIcon },
  recap: { title: 'Récapitulatif', Icon: FactCheckIcon },
};

export default function ResourceDepartureDialog({
  open, bookingId, onClose, onDone, onOpenFiche,
}) {
  const theme = useTheme();
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [stepKey, setStepKey] = useState('intro');
  const [extras, setExtras] = useState([]);
  const [missingAns, setMissingAns] = useState(null);
  const [missingQty, setMissingQty] = useState({});
  const [settle, setSettle] = useState('defer');
  // specs/payments/cheque-planned-bank-date.md rules 3-4 — the planned bank date under « Chèque » (null while untouched: today) and the server's refusal of it.
  const [chequeDate, setChequeDate] = useState(null);
  const [chequeRefusal, setChequeRefusal] = useState('');
  const [chequeNumber, setChequeNumber] = useState('');
  const [chequeNumberRefusal, setChequeNumberRefusal] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [link, setLink] = useState({ busy: false, error: null, sentTo: null });
  const salesReady = useSaleComponentsReady(open);

  const load = useCallback(() => {
    setLoadError(null);
    return api.getResourceDeparture(bookingId).then((res) => { setData(res.departure); return res.departure; }).catch((e) => setLoadError(e.message || TEXTS.notFound));
  }, [bookingId]);
  useEffect(() => {
    if (!open || !bookingId) return;
    setData(null);
    setStepKey('intro');
    setExtras([]);
    setMissingAns(null);
    setMissingQty({});
    setSettle('defer');
    setChequeDate(null);
    setChequeRefusal('');
    setChequeNumber('');
    setChequeNumberRefusal('');
    setError(null);
    setLink({ busy: false, error: null, sentTo: null });
    load();
  }, [open, bookingId]); // eslint-disable-line react-hooks/exhaustive-deps

  const booking = data ? data.booking : null;
  const lock = data && data.departure ? data.departure.lock : null;
  const readOnly = Boolean(lock);
  // Rule 39 — an invoiced visit takes no new line and no payment, but its departure is still recorded: the steps are shown without the adds and the recap offers « Valider et terminer ».
  const access = data ? data.access : null;
  const markOnly = !readOnly && Boolean(access) && !access.writable && access.departureMark === true;

  const missing = useMemo(() => Object.entries(missingQty).filter(([, quantity]) => quantity > 0).map(([itemId, quantity]) => ({ itemId: Number(itemId), quantity })), [missingQty]);
  const dirty = Boolean(data) && !readOnly && (extras.length > 0 || missing.length > 0);
  const draft = useMemo(() => (dirty ? {
    options: extras.map(({ articleRef, quantity, offered }) => ({ articleRef, quantity, offered: Boolean(offered) })),
    missing,
  } : null), [dirty, extras, missing]);
  const quote = useDepartureQuote({ bookingId, draft, enabled: open, version: data ? data.document.version : 0 });
  const view = dirty ? (quote.departure || data) : data;
  const amountsUnknown = dirty && quote.failed;
  const refusals = dirty ? quote.refusals : NO_REFUSALS;

  const dueCents = view && !amountsUnknown ? view.collect.totalCents : 0;
  const payNow = !readOnly && !markOnly && (settle === 'card' || settle === 'cheque' || settle === 'cash') && dueCents > 0;
  const planned = chequeDateOf(chequeDate);
  const payment = useMemo(() => (payNow ? reportOf(settle, dueCents, planned, chequeNumber) : null), [payNow, settle, dueCents, planned, chequeNumber]);
  const quoteReady = !dirty || (!quote.refusal && refusals.length === 0);
  const gate = useMoneyCommit({
    previews: dirty ? [quote] : [],
    dueCents,
    tenders: payment,
    splitting: payNow,
    questions: [quoteReady],
  });
  const paymentNow = payNow ? gate.tendersNow : null;
  const canValidate = Boolean(data) && !busy && !readOnly && gate.ready && !amountsUnknown;

  const priced = useMemo(() => (view ? view.lines.filter((line) => line.kind === 'extra' && line.draft && !(line.fulfilmentRef && line.fulfilmentRef.includes(':missing:'))) : []), [view]);
  const draftLines = useMemo(() => {
    const refused = new Set(refusals.map((r) => r.field));
    const accepted = extras.filter((entry) => !refused.has(entry.articleRef));
    if (priced.length !== accepted.length) return extras.map(() => null);
    let at = 0;
    return extras.map((entry) => (refused.has(entry.articleRef) ? null : priced[at++]));
  }, [priced, extras, refusals]);

  const search = useCallback((q) => api.searchResourceVisitArticles(bookingId, q).then((res) => res.groups || []), [bookingId]);
  const addExtra = (article) => setExtras((prev) => {
    const at = prev.findIndex((entry) => entry.articleRef === article.articleRef && !entry.offered);
    if (at < 0) return [...prev, { articleRef: article.articleRef, label: article.label, max: article.max, quantity: 1, offered: false }];
    return prev.map((entry, i) => (i === at ? { ...entry, quantity: entry.quantity + 1 } : entry));
  });

  // Rule 39 — a link needs the added lines on the document: they are written first, without stamping the departure, then the link is minted on them.
  async function writeAddedLines() {
    if (!dirty) return;
    await api.commitResourceDeparture(booking.id, { ...draft, stamp: false, ...(data.document.id ? { version: data.document.version } : {}) });
    setExtras([]);
    setMissingQty({});
  }

  async function linkAction(work, { write = false } = {}) {
    setLink((state) => ({ ...state, busy: true, error: null }));
    try {
      if (write) await writeAddedLines();
      const res = await work();
      await load();
      setLink((state) => ({ ...state, busy: false, sentTo: res && res.recipientEmail ? res.recipientEmail : null }));
      if (res && res.recipientEmail) setSettle('defer');
    } catch (e) {
      setLink((state) => ({ ...state, busy: false, error: e.message }));
    }
  }

  const activeKeys = useMemo(() => ['intro', ...(readOnly || markOnly ? [] : ['adds', 'missingAsk', ...(missingAns === 'no' ? ['missingList'] : [])]), 'recap'], [readOnly, markOnly, missingAns]);
  const current = activeKeys.includes(stepKey) ? stepKey : activeKeys[activeKeys.length - 1];
  const at = activeKeys.indexOf(current);
  const goNext = () => setStepKey(activeKeys[Math.min(at + 1, activeKeys.length - 1)]);
  const goBack = () => setStepKey(activeKeys[Math.max(at - 1, 0)]);
  const meta = STEP_META[current];
  const modeColor = theme.palette.info.main;

  async function validate() {
    if (!canValidate || (payNow && paymentNow && paymentNow.live && !paymentNow.live())) return;
    setBusy(true);
    setError(null);
    setChequeRefusal(''); setChequeNumberRefusal('');
    try {
      await api.commitResourceDeparture(booking.id, {
        ...(draft || {}),
        acceptedTotalCents: view.totals.totalCents,
        ...(data.document.id ? { version: data.document.version } : {}),
        payment: payNow ? paymentBody(paymentNow) : undefined,
      });
      onDone();
    } catch (e) {
      if (isChequeDateRefusal(e)) setChequeRefusal(e.message);
      else if (isChequeNumberRefusal(e)) setChequeNumberRefusal(e.message);
      else setError(e.message || TEXTS.saveFailed);
    } finally {
      setBusy(false);
    }
  }

  const linkBlock = view && (
    <SalePaymentLink
      link={view.paymentLink}
      busy={link.busy}
      error={link.error}
      sentTo={link.sentTo}
      disabled={markOnly || (dirty && (quote.pending || amountsUnknown || !quoteReady))}
      actionLabel={TEXTS.linkAction}
      waitingNote={TEXTS.linkWaiting}
      emailTypable={false}
      onMint={() => linkAction(() => api.mintVisitPaymentLink(booking.id), { write: true })}
      onSendEmail={(openLink) => linkAction(() => api.emailVisitPaymentLink(booking.id, openLink.id))}
      onWithdraw={(openLink) => linkAction(() => api.withdrawVisitPaymentLink(booking.id, openLink.id))}
    />
  );

  function renderIntro() {
    if (loadError) return <ErrorAlert message={loadError} onRetry={load} />;
    if (!data) return <LoadingState />;
    const people = Number(booking.people) || 0;
    return (
      <Stack spacing={1.5}>
        <Typography variant="sectionHeader" sx={{ textAlign: 'center' }}>{TEXTS.intro}</Typography>
        <Typography variant="pageTitle" component="p" sx={{ textAlign: 'center', color: 'primary.main', fontSize: '1.6rem', lineHeight: 1.15, overflowWrap: 'anywhere' }}>{booking.displayName}</Typography>
        <Box sx={{ display: 'flex', justifyContent: 'center' }}><StatusBadge status="neutral" label={TEXTS.outside} /></Box>
        <Stack spacing={0.75} sx={{ alignItems: 'flex-start' }}>
          <SasIntroDateRow kind="departure" date={booking.date} time={booking.endTime} />
        </Stack>
        {people > 0 && (
          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
            <PeopleIcon sx={{ fontSize: 20, color: 'text.secondary' }} />
            <Typography variant="body1">{TEXTS.participants(people)}</Typography>
          </Stack>
        )}
        {readOnly && <Alert severity="info">{sasLockTooltip('sessionDeparture', lock)}</Alert>}
        {!readOnly && data.departure.done && <Alert severity="info">{TEXTS.done}</Alert>}
      </Stack>
    );
  }

  function renderAdds() {
    const entryOf = (option) => extras.findIndex((entry) => entry.articleRef === option.articleRef && !entry.offered);
    return (
      <Stack spacing={2}>
        <Typography variant="body2" color="text.secondary">{TEXTS.addsHint}</Typography>
        {data.options.length > 0 && (
          <Box sx={{ display: 'grid', gap: 1 }}>
            <Typography variant="subtitle2">{TEXTS.proposed}</Typography>
            <SasToggleList>
              {data.options.map((option) => (
                <SasToggleRow
                  key={option.articleRef}
                  title={option.label}
                  caption={euros(option.unitCents)}
                  checked={entryOf(option) >= 0}
                  onChange={(on) => (on ? addExtra(option) : setExtras((prev) => prev.filter((_, i) => i !== entryOf(option))))}
                />
              ))}
            </SasToggleList>
          </Box>
        )}
        <SuggestedArticlesStep
          title={TEXTS.otherArticles}
          search={search}
          draft={extras}
          draftLines={draftLines}
          refusals={refusals}
          pending={dirty && quote.pending}
          showVatRate
          onAdd={addExtra}
          onDraftChange={(index, patch) => setExtras((prev) => prev.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)))}
          onDraftRemove={(index) => setExtras((prev) => prev.filter((_, i) => i !== index))}
        />
      </Stack>
    );
  }

  function renderMissingAsk() {
    return <Typography variant="body1" sx={{ textAlign: 'center' }}>{TEXTS.missingAsk}</Typography>;
  }

  function renderMissingList() {
    return (
      <Stack spacing={0.5} divider={<Divider />}>
        <Typography variant="body1" sx={{ fontWeight: 600 }}>{TEXTS.missingTitle}</Typography>
        {data.missingItems.length === 0 && <Typography variant="body2" color="text.secondary">{TEXTS.missingNone}</Typography>}
        {data.missingItems.map((item) => (
          <SasQtyRow
            key={item.id}
            label={item.label}
            caption={TEXTS.unit(euros(item.unitCents))}
            value={missingQty[item.id]}
            max={MAX_COUNT}
            onChange={(count) => setMissingQty((prev) => ({ ...prev, [item.id]: count }))}
          />
        ))}
      </Stack>
    );
  }

  function renderRecap() {
    const { collect } = view;
    const endLines = view.lines.filter((line) => line.bucket === 'end' && line.status !== 'cancelled' && !line.legacy);
    const shown = !amountsUnknown;
    const nothingToShow = collect.sessionCents <= 0 && collect.arrivalCents <= 0 && endLines.length === 0;
    return (
      <SasRecapFrame title={TEXTS.recapTitle}>
        {readOnly && <Alert severity="info">{sasLockTooltip('sessionDeparture', lock)}</Alert>}
        {markOnly && <Alert severity="info">{access.reason}</Alert>}
        <Box sx={{ display: 'grid', gap: 0.75, ...dim(dirty && quote.pending) }}>
          {nothingToShow && <Typography variant="body2" color="text.secondary">{TEXTS.nothingToBill}</Typography>}
          {collect.sessionCents > 0 && (
            <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1.5 }}>
              <Typography variant="body2" sx={{ color: 'error.main', fontWeight: 600 }}>{TEXTS.sessionOwed}</Typography>
              <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{shown ? euros(collect.sessionCents) : '—'}</Typography>
            </Box>
          )}
          {collect.arrivalCents > 0 && (
            <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1.5 }}>
              <Typography variant="body2" sx={{ color: 'error.main', fontWeight: 600 }}>{TEXTS.arrivalOwed}</Typography>
              <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{shown ? euros(collect.arrivalCents) : '—'}</Typography>
            </Box>
          )}
          {endLines.map((line) => (
            <Box key={line.ref || line.id} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1.5, alignItems: 'baseline' }}>
              <Typography variant="body2" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                {line.quantity > 1 ? `${line.label} × ${line.quantity}` : line.label}
                {line.vatRate != null && <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 0.75 }}>{TEXTS.vatRate(String(line.vatRate).replace('.', ','))}</Typography>}
              </Typography>
              <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{shown ? euros(line.totalCents) : '—'}</Typography>
            </Box>
          ))}
        </Box>
        <Divider />
        <Box sx={{ display: 'grid', gap: 0.75, ...dim(dirty && quote.pending) }}>
          {collect.endCents > 0 && (collect.sessionCents > 0 || collect.arrivalCents > 0) && (
            <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
              <Typography variant="body2">{TEXTS.endComplement}</Typography>
              <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{shown ? euros(collect.endCents) : '—'}</Typography>
            </Box>
          )}
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <Typography variant="body1" sx={{ fontWeight: 700 }}>{collect.sessionCents > 0 || collect.arrivalCents > 0 ? TEXTS.toCollect : TEXTS.endComplement}</Typography>
            <Typography data-testid="remaining" sx={{ fontFamily: (t) => t.typography.pageTitle?.fontFamily, fontWeight: 700, fontSize: '1.6rem', fontVariantNumeric: 'tabular-nums' }}>
              {shown ? euros(collect.totalCents) : '—'}
            </Typography>
          </Box>
        </Box>
        {!readOnly && !markOnly && (
          <Box sx={{ display: 'grid', gap: 1 }}>
            {amountsUnknown ? (
              <Typography variant="caption" color="text.secondary">—</Typography>
            ) : collect.totalCents <= 0 ? (
              <Typography variant="caption" color="text.secondary">{TEXTS.nothingDue}</Typography>
            ) : (
              <>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{TEXTS.settlement}</Typography>
                <SasSettlementButtons value={settle} onChange={(next) => setSettle(next || 'defer')} cheque={{ value: chequeDate, onChange: setChequeDate, error: chequeRefusal, number: chequeNumber, onNumberChange: setChequeNumber, numberError: chequeNumberRefusal }} showDefer deferLabel={TEXTS.later}>{linkBlock}</SasSettlementButtons>
                <Typography variant="body2" color="text.secondary">{TEXTS.captions[settle] || TEXTS.captions.defer}</Typography>
              </>
            )}
          </Box>
        )}
      </SasRecapFrame>
    );
  }

  function renderBody() {
    if (!data || loadError) return <SasStepBody color={modeColor}>{renderIntro()}</SasStepBody>;
    if (!salesReady) return <Box data-testid="sas-step-loading"><LoadingState /></Box>;
    if (current === 'intro') return <SasStepBody color={modeColor}>{renderIntro()}</SasStepBody>;
    const content = {
      adds: renderAdds, missingAsk: renderMissingAsk, missingList: renderMissingList, recap: renderRecap,
    }[current]();
    return (
      <SasStepBody Icon={meta.Icon} color={modeColor}>
        <FocusKeeper sx={{ display: 'grid', gap: 2 }}>
          {content}
          {quote.refusal && <Alert severity="error">{quote.refusal}</Alert>}
          {refusals.filter((r) => !extras.some((entry) => entry.articleRef === r.field)).map((r) => <Alert key={`${r.field}-${r.code}`} severity="error">{r.error}</Alert>)}
          {quote.error && <ErrorAlert message={quote.error.message} onRetry={quote.retry} />}
        </FocusKeeper>
      </SasStepBody>
    );
  }

  function renderActions() {
    if (loadError) return <Button variant="contained" onClick={onClose}>{TEXTS.close}</Button>;
    if (!data || !salesReady) return null;
    if (current === 'intro') return readOnly ? <Button variant="contained" onClick={onClose}>{TEXTS.close}</Button> : <Button variant="contained" onClick={goNext}>{TEXTS.start}</Button>;
    if (current === 'missingAsk') {
      return (
        <SasAnswerButtons
          goodLabel="Oui"
          onGood={() => { setMissingAns('yes'); setMissingQty({}); setStepKey('recap'); }}
          badLabel="Non"
          onBad={() => { setMissingAns('no'); setStepKey('missingList'); }}
        />
      );
    }
    if (current !== 'recap') return <Button variant="contained" onClick={goNext}>{TEXTS.next}</Button>;
    if (readOnly) return <Button variant="contained" onClick={onClose}>{TEXTS.close}</Button>;
    return <Button variant="contained" onClick={validate} disabled={!canValidate}>{busy ? TEXTS.saving : TEXTS.finish}</Button>;
  }

  return (
    <SasWizardShell
      open={open}
      onClose={onClose}
      closing={busy}
      color={modeColor}
      Icon={meta.Icon}
      title={meta.title}
      stepKey={current}
      subtitle={booking ? `${booking.displayName} · ${booking.resourceName || 'Ressource'}` : null}
      onFiche={onOpenFiche && booking ? () => onOpenFiche(booking.id) : null}
      onBack={at > 0 ? goBack : null}
      showProgress
      progress={{ number: at + 1, total: activeKeys.length }}
      actions={renderActions()}
      error={error}
    >
      {renderBody()}
    </SasWizardShell>
  );
}
