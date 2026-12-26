/**
 * The views the reservations domain publishes for the other domains and the plugins to read (specs/tech/owner-read-views.md): a plain
 * projection of one table each. Created at the end of `bootstrap` by `db/readViews.js`.
 */

/**
 * The stay and its five child tables expose every column: the readers pass the whole row to the screens, the e-mail graphs, the
 * quote fiche and the finance statements (`SELECT *` or `r.*` reaches a payload). The other views expose the columns their readers
 * name. `departure_line_deletes`, `line_id_sequence`, `repair_amounts` and `reservation_number_retired` have no view: nobody
 * outside the reservations domain reads them.
 */
const views = [
  {
    name: 'read_reservations',
    sql: `SELECT
      id, propertyId, clientId, startDate, endDate, adults, children, teens, babies, singleBeds, doubleBeds, babyBeds,
      checkInTime, checkOutTime, platform, tariffSnapshot, totalPrice, discountPercent, finalPrice, depositAmount,
      depositDueDate, depositPaid, balanceAmount, balanceDueDate, balancePaid, notes, createdAt, updatedAt,
      cautionAmount, cautionReceived, cautionReceivedDate, cautionReturned, cautionReturnedDate, sourceType,
      sourcePlatformKey, sourceIcalSourceId, sourceIcalEventUid, icalSyncLocked, checkInReady, checkInDone,
      checkOutDone, blocksPreviousNight, blocksNextNight, touristTaxRate, touristTaxTotal, customPrice,
      extraGuestSurchargeOffered, icalOriginalSummary, depositPaidDate, balancePaidDate, complementAmount,
      complementPaid, complementPaidDate, clientGrossAmount, platformCommissionAmount, acompteCommissionAmount,
      platformGrossAmount, platformPayoutAmount, platformTouristTaxAmount, kind, devisNumber, devisStatus, validUntil,
      convertedReservationId, depositDisabled, touristTaxInComplement, accommodationAcompteContribTtc,
      accommodationSoldeContribTtc, touristTaxAcompteContribTtc, touristTaxSoldeContribTtc, pdfLanguage, breakfastTime,
      requestOrigin, depositAmountOverride, endOfStayComplementAmount, endOfStayComplementPaid,
      endOfStayComplementPaidDate, endOfStayComplementDetail, arrivalSasDoneAt, departureSasDoneAt, breakfastCoffee,
      breakfastTea, breakfastChocolate, breakfastMilk, breakfastPastries, breakfastCereals, breakfastBread,
      breakfastNotifiedDate, breakfastNote, departureHandoverNote, complementPaidCash, endOfStayComplementPaidCash,
      arrivalNotifiedAt, departureNotifiedAt, extinguisherSealOkAtArrival, extinguisherSealOkAtDeparture,
      bookingConflictAt, touristTaxDeclaredAt, publicToken, attributionChannel, attributionLabel, attribution,
      attributionAt, cancelledAt, cancellationReason, cancelledBy, paymentAlertSnoozedUntil, depositPaidCash,
      balancePaidCash, depositPaidAtArrival, balancePaidAtArrival, arrivalPaymentGroup, complementPaidAtArrival,
      arrivalPaymentReduction, arrivalPaymentTip, endOfStayComplementPaidAtDeparture, touristTaxFrozenAt,
      touristTaxFrozenBaseHt, touristTaxFrozenOccupants, touristTaxFrozenUnitAmount, supersededAt,
      supersededByReservationId, supersededReason, complementCollectedTax, complementPaidSplit, removedLineContribs,
      cautionWaived, earlyArrivalDueTime, lateDepartureDueTime, stayDiscountMode, stayDiscountValue, stayDiscountLabel, stayDiscountAmount,
      stayDiscountShares, reservationNumber, emailLanguage, installmentsPaidAmount, installmentsUnpaidAmount,
      installmentsTarget, installmentsLastPaidDate, installmentsClosed, splitOffBooksAmount, splitWaivedAmount,
      splitWaivedCashAmount, splitShortfallDue, splitSoldeBooksShare, numberRepairedAt, complementDeferredToCheckout,
      complementAmountOverride, endOfStayComplementAmountOverride, complementAllocation, arrivalExtrasBaseline,
      midStaySettledNotes, touristTaxMissingAcknowledgedAt, breakfastComposedAt, platformOptionsAmount,
      platformPenaltyAmount, publicUpdatedAfterSendAt, operatorSeenAt, platformPaidGuests,
      extraGuestComplementSurcharge, extraGuestComplementCount, platformPaidAdults, touristTaxAddedGuestsAmount,
      touristTaxAddedGuestsDeclaredAt, platformPaidOccupants, touristTaxAddedGuestsAdults,
      touristTaxDeclaredWithAddedAmount, touristTaxDeclaredRow, touristTaxModeSnapshot, touristTaxSoldAdults,
      touristTaxSoldOccupants, touristTaxSoldParty, quoteOfferSnapshot, quoteInstallmentsOffered, quoteInstallmentsCount, vatPeriodId, discountTarget,
      discountAmountCents, cancellationKeptCents, cancellationIndemnityCents, readsSaleLines, storedExtraGuests,
      storedTouristTax, complementOfferedGaps
      FROM reservations`,
  },
  {
    name: 'read_reservation_nights',
    sql: `SELECT
      reservationId, date, seasonLabel, pricingMode, price
      FROM reservation_nights`,
  },
  {
    name: 'read_reservation_options',
    sql: `SELECT
      reservationId, optionId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, inComplement,
      acompteContribTtc, soldeContribTtc, cardOccurrences, cardPersons, sasArrivalOrigin, sasSessionUnits, cardNights,
      propertyId, stayWide, countFollowsParty, lineId, source, collectAt, collectAtDefault, soldAt, settlementRef,
      discountCents, stayDiscountShareCents, allowanceUsed, orderRef, vatRate, vatClass, fulfilmentRef, articleRef,
      family, label, components, addedOnReopen, insurancePremiumCents, insuranceMarginVatRate
      FROM reservation_options`,
  },
  {
    name: 'read_reservation_custom_options',
    sql: `SELECT
      id, reservationId, description, amount, offered, sortOrder, createdAt, updatedAt, inComplement,
      acompteContribTtc, soldeContribTtc, sasArrivalOrigin, sasLineKey, quantity, lineId, source, collectAt,
      collectAtDefault, soldAt, settlementRef, discountCents, stayDiscountShareCents, allowanceUsed, orderRef, vatRate,
      vatClass, fulfilmentRef, articleRef, family, label, components, addedOnReopen
      FROM reservation_custom_options`,
  },
  {
    name: 'read_reservation_resources',
    sql: `SELECT
      reservationId, resourceId, quantity, unitPrice, billedUnits, priceType, totalPrice, offered, inComplement,
      acompteContribTtc, soldeContribTtc, sessions, rankAfterMinutes, lineId, source, collectAt, collectAtDefault,
      soldAt, settlementRef, discountCents, stayDiscountShareCents, allowanceUsed, orderRef, vatRate, vatClass,
      fulfilmentRef, articleRef, family, label, components, addedOnReopen
      FROM reservation_resources`,
  },
  {
    name: 'read_reservation_history',
    sql: `SELECT
      id, reservationId, eventType, changedFields, createdAt
      FROM reservation_history`,
  },
  {
    name: 'read_cancellation_compensations',
    sql: `SELECT
      id, reservationId, status, expectedAmount, expectedDate, receivedAmount, receivedDate, origin
      FROM cancellation_compensations`,
  },
  {
    name: 'read_refund_nettings',
    sql: `SELECT
      avoirId, refundId
      FROM refund_nettings`,
  },
  {
    name: 'read_property_arrival_facts',
    sql: `SELECT
      propertyId, address, accessFr, accessCodeEncrypted
      FROM property_arrival_facts`,
  },
];

module.exports = { views };
