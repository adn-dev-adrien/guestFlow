import {
  Box, Chip, Typography, Alert, Button, Link, Tooltip, FormControl, InputLabel, Select, MenuItem, TextField
} from '@mui/material';
import SearchOffIcon from '@mui/icons-material/SearchOff';
import LanguageIcon from '@mui/icons-material/Language';
import PageActionBar from '../components/PageActionBar';
import OriginBadge from '../components/OriginBadge';
import StatusBadge from '../components/StatusBadge';
import LanguageBadge from '../components/LanguageBadge';
import ReservationConflictBadge from '../components/ReservationConflictBadge';
import ConfirmDialog from '../components/ConfirmDialog';
import DatesTakenBadge from '../components/DatesTakenBadge';
import EmailManualSendDialog from '../components/EmailManualSendDialog';
import FicheLayout from '../components/fiche/FicheLayout';
import FicheSectionCard from '../components/fiche/FicheSectionCard';
import ClientSectionCard from '../components/fiche/ClientSectionCard';
import ClientDialog from '../components/fiche/ClientDialog';
import ChoiceDialog from '../components/ChoiceDialog';
import ManualPriceReviewContent, {
  MANUAL_PRICE_REVIEW_TEXT, manualPriceChoices
} from '../components/reservation/ManualPriceReviewContent';
import { ReservationFormProvider } from '../components/reservation/ReservationFormContext';
import StaySection from '../components/reservation/StaySection';
import GuestsBedsSection from '../components/reservation/GuestsBedsSection';
import ExtrasSection from '../components/reservation/ExtrasSection';
import ExtraSalesPanel from '../components/ExtraSalesPanel';
import FinanceSection from '../components/reservation/FinanceSection';
import Slot, { Contribution } from '../plugins/sdk/Slot';
import HistoryPanel from '../components/HistoryPanel';
import TermsAcceptanceLine, { ActivityTermsAcceptanceLines } from '../components/reservation/TermsAcceptanceLine';
import { formatPlatformLabel } from '../constants/platforms';
import PluginGate from '../components/PluginGate';
import { WEBSITE_BOOKING } from '../constants/plugins';
import ReservationCancelDialog from '../components/ReservationCancelDialog';
import { navigateBack, DEFAULT_BACK_PATH } from '../utils/navigation';
import { displayDate } from '../utils/formatters';
import LoadingState from '../components/LoadingState';
import ErrorAlert from '../components/ErrorAlert';
import FocusKeeper from '../components/FocusKeeper';
import EmptyState from '../components/EmptyState';
import {
  MID_STAY_EXTRAS_BANNER, LOCKED_FICHE_BANNER, UNLOCKED_FICHE_BANNER, UNLOCKED_NEW_FICHE_BANNER
} from '../constants/reservationLock';
import { QUOTE_FAILED_MESSAGE, REREAD_FAILED_MESSAGE, SAVE_FIRST_REASON, STAY_PLACEMENT_ANCHOR_ID } from './reservation/reservationPageHelpers';
import { useFicheRoute } from './reservation/useFicheRoute';
import { useFicheState } from './reservation/useFicheState';
import { useFicheDerived } from './reservation/useFicheDerived';
import { useFicheLoad } from './reservation/useFicheLoad';
import { useFicheQuoteEffects } from './reservation/useFicheQuoteEffects';
import { useFicheOptions } from './reservation/useFicheOptions';
import { useFicheLines } from './reservation/useFicheLines';
import { useFicheHandlers } from './reservation/useFicheHandlers';
import { useFicheSave } from './reservation/useFicheSave';
import { useFicheLedger } from './reservation/useFicheLedger';
import { deriveFicheView } from './reservation/deriveFicheView';
import { buildFicheSections } from './reservation/buildFicheSections';

export default function ReservationPage() {
  const ctx = {};
  Object.assign(ctx, useFicheRoute());
  Object.assign(ctx, useFicheState(ctx));
  Object.assign(ctx, useFicheDerived(ctx));
  Object.assign(ctx, useFicheLoad(ctx));
  Object.assign(ctx, useFicheQuoteEffects(ctx));
  Object.assign(ctx, useFicheOptions(ctx));
  Object.assign(ctx, useFicheLines(ctx));
  Object.assign(ctx, useFicheHandlers(ctx));
  Object.assign(ctx, useFicheSave(ctx));
  Object.assign(ctx, useFicheLedger(ctx));
  const {
    notFound, isDevisMode, navigate, initError, loading,
  } = ctx;

  if (notFound) {
    return (
      <Box>
        <PageActionBar title={isDevisMode ? 'Devis' : 'Réservation'} onBack={() => navigateBack(navigate, isDevisMode ? '/devis' : DEFAULT_BACK_PATH)} />
        <EmptyState
          icon={<SearchOffIcon />}
          title={isDevisMode ? 'Devis introuvable.' : 'Réservation introuvable.'}
          message="Le lien est périmé ou la fiche a été supprimée."
          actionLabel={isDevisMode ? 'Retour aux devis' : 'Retour au planning'}
          onAction={() => navigate(isDevisMode ? '/devis' : DEFAULT_BACK_PATH, { replace: true })}
        />
      </Box>
    );
  }

  if (initError) {
    return (
      <Box>
        <PageActionBar title="Réservation" onBack={() => navigateBack(navigate)} />
        <ErrorAlert message="Impossible de charger la réservation." onRetry={() => window.location.reload()} />
      </Box>
    );
  }

  if (loading) {
    return (
      <Box sx={{ minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <LoadingState label="Chargement de la réservation…" />
      </Box>
    );
  }

  Object.assign(ctx, deriveFicheView(ctx));
  Object.assign(ctx, buildFicheSections(ctx));
  const {
    computedTitle, goBackToOrigin, useCurrentPricing, form, devisValidityChip, isCancelledReservation, datesTaken,
    stayIdentity, selectedClient, actionBarBefore, isClosedFiche, handleSaveClick, saving, saveBlocked, isDirty,
    touristTaxRefreshRequested, rereading, switchingProperty, panelWriting, manualPriceReviewAwaited, actionBarAfter,
    barActions, barDialogKey, reservationId, setBarDialogKey, pluginDrafts, shownQuote, stayRefusal, pricingSummary,
    headline, editingReservationId, historyEntries, historyLoading, historyOpen, toggleHistory, setReloadToken,
    isSupersededReservation, isAdmin, restoring, handleRestoreSuperseded, settingAside, setConfirmSetAside,
    confirmSetAside, handleSetAsideAsDuplicate, isReservationLocked, extrasWindowOpen, unlockFiche, rereadFailed,
    rereadFiche, pastUnlocked, pastNewReservation, formReadOnly, formContextValue, formSectionCardSx,
    formSectionContentSx, updateForm, setPluginDraft, properties, compositionRequest, editingDevisId, clients,
    clientSearchOpen, setClientSearchOpen, setClientSearch, setPendingClient, setSelectedClient, openEditClient,
    openCreateClient, cgvBlock, stayComposed, platformOptions, hasExtrasSection, salesPanelLocked, storedSaleDetail,
    setPanelWriting, propertyOptions, quoteFailed, quoteFailure, setQuoteRetry, pluginBlocks, reloadReservationFinance,
    lockedSectionSx, setRefundHost, createClientOpen, clientDialogMode, newClient, setNewClient, closeCreateClient,
    handleSaveClient, manualPriceReview, miniSelectionAnchor, handleManualPriceReviewConfirm,
    handleManualPriceReviewCancel, unsavedDialog, emailSendOpen, setEmailSendOpen, cancelDialogOpen, cancelBusy,
    pricingQuote, heldQuote, setCancelDialogOpen, handleCancelReservation, showSuccess,
  } = ctx;


  return (
    // Below lg the sticky total bar closes the page, flush with the bottom of the screen.
    <Box sx={{ pb: { xs: 0, lg: 4 } }}>
      <PageActionBar
        title={computedTitle}
        onBack={goBackToOrigin}
        subtitle={(useCurrentPricing || form.bookingConflictAt || devisValidityChip || isCancelledReservation || datesTaken)
          ? (
            <>
              {isCancelledReservation && (
                <Chip size="small" color="error" label={`Annulée le ${displayDate(form.cancelledAt)}`} />
              )}
              {useCurrentPricing && <Chip size="small" color="warning" variant="outlined" label="Tarifs actuels appliqués (non sauvegardé)" />}
              {devisValidityChip}
              <DatesTakenBadge datesTaken={datesTaken} />
              <ReservationConflictBadge conflictAt={form.bookingConflictAt} />
            </>
          )
          : null}
        // specs/design-system/review-2026-10-18-reservations.md rule 6 — at tablet width the centred client name
        // overlapped the title: it shows from lg only.
        centerFrom="lg"
        // specs/design-system/ui-review-2026-10-19-operations.md rule 12 — below lg, whose reservation is open.
        identity={stayIdentity}
        identityBelow="lg"
        center={(selectedClient || form.reservationNumber) ? (
          <>
            <Typography variant="body2" sx={{ fontWeight: 600, lineHeight: 1.2, maxWidth: 340, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {`${selectedClient?.firstName || ''} ${selectedClient?.lastName || ''}`.trim() || 'Client'}
            </Typography>
            {form.reservationNumber && (
              <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.2, whiteSpace: 'nowrap' }}>
                N° {form.reservationNumber}
              </Typography>
            )}
          </>
        ) : null}
        actionsBefore={actionBarBefore}
        onSave={isClosedFiche ? undefined : handleSaveClick}
        saveTooltip={isDevisMode ? 'Enregistrer le devis' : 'Enregistrer'}
        saveDisabled={saving || saveBlocked || !(isDirty || touristTaxRefreshRequested)}
        saveBusy={saving || rereading || switchingProperty || panelWriting || manualPriceReviewAwaited}
        onCancel={goBackToOrigin}
        actionsAfter={actionBarAfter}
      />
      {barActions.filter((c) => c.key === barDialogKey).map((c) => (
        <Contribution key={c.key} pluginId={c.pluginId}>
          <c.Dialog open reservationId={reservationId} onClose={() => setBarDialogKey(null)} />
        </Contribution>
      ))}

      {/* specs/reservations/domain-privatization.md rule 24 — a thin strip stuck under the page bar, drawn by the plugin that
          composes the stay (the sleeping counter); nothing is drawn, nor reserved, without one. */}
      <Box sx={{ position: 'sticky', top: 'var(--gf-page-bar-bottom, 64px)', zIndex: (t) => t.zIndex.appBar - 2 }}>
        <Slot
          name="reservation.stickyStrip"
          pluginDrafts={pluginDrafts}
          quote={shownQuote}
          form={form}
          refusal={stayRefusal}
          placementAnchorId={STAY_PLACEMENT_ANCHOR_ID}
        />
      </Box>

      <FicheLayout
        summary={pricingSummary}
        headline={headline}
        history={editingReservationId ? (
          <HistoryPanel
            entries={historyEntries}
            loading={historyLoading}
            open={historyOpen}
            onToggle={toggleHistory}
          />
        ) : null}
      >
        {/* Colonne gauche : Formulaire */}
        <Box>
        {/* Banners of plugin modules, above everything the operator reads first
            (specs/platforms/gites-de-france-mail-intake.md §4.1). A plugin that changed the reservation asks
            for a reload through `onReservationChanged`. */}
        {editingReservationId && (
          <Slot
            name="reservation.banners"
            reservationId={editingReservationId}
            onReservationChanged={() => setReloadToken((token) => token + 1)}
          />
        )}
        {isSupersededReservation && (
          <Alert
            severity="warning"
            sx={{ mb: 1.5 }}
            action={isAdmin ? (
              <Button color="inherit" size="small" disabled={restoring} onClick={handleRestoreSuperseded}>Rétablir</Button>
            ) : undefined}
          >
            Doublon de la réservation{' '}
            {form.supersededByReservationId ? (
              <Link component="button" type="button" onClick={() => navigate(`/reservations/${form.supersededByReservationId}`)} sx={{ verticalAlign: 'baseline' }}>
                {form.supersededByReservationNumber ? `n° ${form.supersededByReservationNumber}` : `#${form.supersededByReservationId}`}
              </Link>
            ) : 'écartée'}
            .
          </Alert>
        )}
        {isAdmin && !isDevisMode && editingReservationId && form.bookingConflictAt && !isClosedFiche && (
          <Alert
            severity="warning"
            sx={{ mb: 1.5 }}
            action={<Button color="inherit" size="small" disabled={settingAside || saveBlocked} onClick={() => setConfirmSetAside(true)}>Écarter comme doublon</Button>}
          >
            Ces dates chevauchent une autre réservation.
          </Alert>
        )}
        <ConfirmDialog
          open={confirmSetAside}
          onClose={() => setConfirmSetAside(false)}
          onConfirm={handleSetAsideAsDuplicate}
          title="Écarter comme doublon"
          message="Ce séjour devient la copie de la réservation qui occupe les mêmes nuits. Il sort du planning, des finances et de la comptabilité, avec les paiements qui y sont enregistrés. « Rétablir » le remet."
          confirmLabel="Écarter"
          confirmColor="warning"
        />
        {isReservationLocked && !isSupersededReservation && (
          <Box sx={{ display: 'flex', alignItems: { xs: 'stretch', sm: 'center' }, gap: 1, mb: 1, flexDirection: { xs: 'column', sm: 'row' } }}>
            <Typography variant="body2" color="warning.main" sx={{ flex: 1 }}>
              {extrasWindowOpen ? MID_STAY_EXTRAS_BANNER : LOCKED_FICHE_BANNER}
            </Typography>
            {isAdmin && (
              <Button size="small" variant="outlined" color="warning" onClick={unlockFiche}>
                Déverrouiller cette fiche
              </Button>
            )}
          </Box>
        )}
        {rereadFailed && (
          <ErrorAlert message={REREAD_FAILED_MESSAGE} onRetry={rereadFiche} sx={{ mb: 1 }} />
        )}
        {pastUnlocked && (
          <Alert severity="warning" sx={{ mb: 1 }}>
            {reservationId ? UNLOCKED_FICHE_BANNER : UNLOCKED_NEW_FICHE_BANNER}
          </Alert>
        )}
        {pastNewReservation && isAdmin && !pastUnlocked && (
          <Box sx={{ display: 'flex', alignItems: { xs: 'stretch', sm: 'center' }, gap: 1, mb: 1, flexDirection: { xs: 'column', sm: 'row' } }}>
            <Typography variant="body2" color="warning.main" sx={{ flex: 1 }}>
              L&apos;arrivée est dans le passé : pour enregistrer une réservation passée, déverrouillez la fiche.
            </Typography>
            <Button size="small" variant="outlined" color="warning" onClick={unlockFiche}>
              Déverrouiller cette fiche
            </Button>
          </Box>
        )}

        {/* A closed fiche is shown, not edited: a disabled fieldset makes every field really read-only
            (keyboard included), not just unclickable. The same holds a fiche being re-read after a sale (rule 101);
            `inert` also covers the clickable non-control boxes (mini-planning days) while re-reading or after a failed re-read. */}
        <Box
          component="fieldset"
          disabled={formReadOnly}
          inert={saveBlocked || undefined}
          aria-busy={rereading || switchingProperty || panelWriting || saving || undefined}
          sx={{
            position: 'relative', border: 0, p: 0, m: 0, minWidth: 0,
          }}
        >

        <ReservationFormProvider value={formContextValue}>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
          <StaySection />

          {/* specs/reservations/multi-property-stays.md rule 2 — the composition of the stay (party, properties, placement) right after « Séjour », in the
              place of « Voyageurs »; the plugin that composes the stay draws it. */}
          <Slot
            name="reservation.compositionCard"
            cardSx={formSectionCardSx}
            contentSx={formSectionContentSx}
            form={form}
            updateForm={updateForm}
            pluginDrafts={pluginDrafts}
            setPluginDraft={setPluginDraft}
            quote={shownQuote}
            refusal={stayRefusal}
            readOnly={Boolean(formReadOnly)}
            properties={properties}
            compositionRequest={compositionRequest}
            placementAnchorId={STAY_PLACEMENT_ANCHOR_ID}
            bookingId={editingReservationId || editingDevisId || null}
          />

          <ClientSectionCard
            client={selectedClient}
            clients={clients}
            clientId={form.clientId}
            searchOpen={clientSearchOpen}
            onSearchOpenChange={setClientSearchOpen}
            onSearchInput={setClientSearch}
            onPick={(val) => { setPendingClient(null); updateForm({ clientId: val.id }); setSelectedClient(val); }}
            onEdit={openEditClient}
            onCreate={openCreateClient}
            badges={(
              <>
                {/* What this guest is written to in, and where the booking came from
                    (specs/site/site-english-version.md §6). Both answer the same question at the
                    moment it is asked: before writing to them. */}
                <LanguageBadge
                  lang={selectedClient?.emailLanguage}
                  origin="fiche client — tous les e-mails partent dans cette langue"
                />
                {form.requestOrigin === 'public' && (
                  <Tooltip title="Demande de réservation reçue depuis le site internet">
                    <span>
                      <StatusBadge status="info" label="Site internet" icon={<LanguageIcon sx={{ fontSize: 14 }} />} />
                    </span>
                  </Tooltip>
                )}
                {/* specs/site/public-request-abuse-and-grouping.md rules 14, 21 — the guest wrote again after it was sent. */}
                {form.publicUpdatedAfterSendAt && (
                  <Tooltip title="Le client a écrit depuis le site après l’envoi du devis : son message est dans les notes">
                    <span><StatusBadge status="warning" label="Message du client après envoi" /></span>
                  </Tooltip>
                )}
                <OriginBadge label={form.originLabel} detail={form.originDetail} />
              </>
            )}
            footer={(
              <>
                <PluginGate id={WEBSITE_BOOKING}><TermsAcceptanceLine block={cgvBlock} /></PluginGate>
                <ActivityTermsAcceptanceLines block={cgvBlock} />
              </>
            )}
            cardSx={formSectionCardSx}
            contentSx={formSectionContentSx}
          />

          {!stayComposed && <GuestsBedsSection />}

          {/* multi-property-stays rule 4 — a composed fiche is a direct stay; devis-extras-parity-and-price-lock rule 23 — so is a devis: no channel to choose. */}
          {!stayComposed && !isDevisMode && (
          <FicheSectionCard title="Plateforme">
              <FormControl fullWidth disabled={formReadOnly}>
                <InputLabel id="reservation-platform-label">Plateforme</InputLabel>
                <Select labelId="reservation-platform-label" value={form.platform} label="Plateforme" onChange={(e) => updateForm({ platform: e.target.value })}>
                  {platformOptions.map(p => <MenuItem key={p} value={p}>{formatPlatformLabel(p)}</MenuItem>)}
                </Select>
              </FormControl>
          </FicheSectionCard>
          )}

          {hasExtrasSection && <ExtrasSection />}

          {editingReservationId && (
            <ExtraSalesPanel
              reservationId={editingReservationId}
              locked={salesPanelLocked}
              heldReason={isDirty ? SAVE_FIRST_REASON : null}
              initialDetail={storedSaleDetail}
              onChanged={rereadFiche}
              onWriting={setPanelWriting}
              articles={propertyOptions
                .filter((option) => Number(option.autoEnabled || 0) !== 1)
                .map((option) => ({ articleRef: `option:${option.id}`, label: option.title }))}
            />
          )}

          <FocusKeeper>
            {quoteFailed && (
              <ErrorAlert
                message={quoteFailure.error && quoteFailure.error.message ? `${QUOTE_FAILED_MESSAGE} ${quoteFailure.error.message}` : QUOTE_FAILED_MESSAGE}
                onRetry={quoteFailure.refused ? undefined : () => setQuoteRetry((n) => n + 1)}
                sx={{ mb: 1 }}
              />
            )}
            <Box data-testid="finance-figures" data-stale={quoteFailed ? "true" : undefined} sx={quoteFailed ? { opacity: 0.55, transition: 'opacity 150ms ease-out' } : { transition: 'opacity 150ms ease-out' }}>
              <FinanceSection />
            </Box>
          </FocusKeeper>

          {/* Cards of plugin modules (specs/plugins/plugins-phase-1-sdk.md rule 13) — e.g. the key Sowel
              reported for this stay (specs/guest-app/gate-access-sowel-connector.md §3.5 rule 26). */}
          <Slot
            name="reservation.cards"
            reservationId={editingReservationId}
            cardSx={formSectionCardSx}
            contentSx={formSectionContentSx}
            pluginBlocks={pluginBlocks}
            reloadFinance={reloadReservationFinance}
            formDirty={isDirty}
            form={form}
            updateForm={updateForm}
            quote={shownQuote}
            readOnly={Boolean(formReadOnly)}
            properties={properties}
          />

          <FicheSectionCard title="Notes" cardSx={lockedSectionSx}>
              <TextField
                label="Notes"
                multiline
                rows={3}
                value={form.notes}
                onChange={(e) => updateForm({ notes: e.target.value })}
                fullWidth
              />
          </FicheSectionCard>
        </Box>
        </ReservationFormProvider>
        </Box>
        {/* Outside the disabled fieldset of a closed fiche: its refunds (cancelled) and rule 56's « Marquer remboursé ». */}
        {isClosedFiche && <Box ref={setRefundHost} sx={{ mt: 1 }} />}
        </Box>

      </FicheLayout>

      {/* Client create / edit dialog (shared fields, mode-driven) */}
      <ClientDialog
        open={createClientOpen}
        mode={clientDialogMode}
        form={newClient}
        setForm={setNewClient}
        onClose={closeCreateClient}
        onSubmit={handleSaveClient}
      />

      <ChoiceDialog
        open={Boolean(manualPriceReview) && !miniSelectionAnchor}
        title={MANUAL_PRICE_REVIEW_TEXT.title}
        ariaLabel={MANUAL_PRICE_REVIEW_TEXT.ariaLabel}
        intro={<ManualPriceReviewContent review={manualPriceReview} />}
        choices={manualPriceChoices(manualPriceReview)}
        defaultValue="keepGap"
        confirmLabel={MANUAL_PRICE_REVIEW_TEXT.confirm}
        cancelLabel={MANUAL_PRICE_REVIEW_TEXT.cancel}
        onConfirm={handleManualPriceReviewConfirm}
        onCancel={handleManualPriceReviewCancel}
      />

      {unsavedDialog}

      <EmailManualSendDialog
        open={emailSendOpen}
        reservationId={(isDevisMode ? editingDevisId : editingReservationId) || null}
        reservationStartDate={form.startDate || null}
        onlyStableKey={isDevisMode ? 'site_quote' : undefined}
        onClose={() => setEmailSendOpen(false)}
        onMoneyChanged={reloadReservationFinance}
        onSent={isDevisMode ? (res, recipient) => { showSuccess(`Devis envoyé à ${recipient}.`); setReloadToken((token) => token + 1); } : undefined}
      />

      <ReservationCancelDialog
        open={cancelDialogOpen}
        busy={cancelBusy}
        row={{
          reservationId: editingReservationId || null,
          reservationNumber: form.reservationNumber || '',
          clientName: `${selectedClient?.firstName || ''} ${selectedClient?.lastName || ''}`.trim(),
          clientEmail: selectedClient?.email || '',
          propertyName: pricingQuote?.composition?.display?.propertyLabel || heldQuote?.composition?.display?.propertyLabel || properties.find((p) => p.id === Number(form.propertyId))?.name || '',
          startDate: form.startDate,
          endDate: form.endDate,
        }}
        onClose={() => setCancelDialogOpen(false)}
        onConfirm={handleCancelReservation}
      />
    </Box>
  );
}
