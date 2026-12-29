/**
 * The views the catalogue domain publishes for the other domains and the plugins to read (specs/tech/owner-read-views.md): a plain
 * projection of one table each. Created at the end of `bootstrap` by `db/readViews.js`.
 */

/**
 * `read_properties`, `read_options` and `read_resources` expose every column: the readers pass the whole row to the screens, the
 * e-mail graphs and the pricing articles. The other views expose the columns their readers name.
 */
const views = [
  {
    name: 'read_properties',
    sql: `SELECT
      id, name, sortOrder, photo, maxGuests, maxBabies, singleBeds, doubleBeds, depositPercent, depositDueDays,
      balanceDaysBefore, cancelAfterBalanceDueDays, defaultCheckIn, defaultCheckOut, latestCheckIn, earliestCheckIn, latestCheckOut, cleaningHours,
      defaultCautionAmount, touristTaxPerDayPerPerson, createdAt, updatedAt, touristTaxMode, touristTaxPercentage,
      touristTaxFixedAmount, touristTaxDepartmentPercentage, basePriceIncludedGuests, extraGuestPrice, nameArticle,
      depositEnabled, tariffRecipeId, tariffRecipeVersion, extraGuestPriceUnit, welcomePackCost, platformCleaningFees,
      emailHook, emailHookEn, parkingDistanceMeters, nameArticleConfirmed,
      pendingFacts, cleaningIncluded, towelsProvided, bedLinenProvided, poolSeasonStart, poolSeasonEnd
      FROM properties`,
  },
  {
    name: 'read_property_options',
    sql: `SELECT
      propertyId, optionId, alwaysVisible
      FROM property_options`,
  },
  {
    name: 'read_property_option_defaults',
    sql: `SELECT
      propertyId, optionId, offered
      FROM property_option_defaults`,
  },
  {
    name: 'read_property_option_prices',
    sql: `SELECT
      propertyId, optionId, price, freeUnits
      FROM property_option_prices`,
  },
  {
    name: 'read_property_option_bath_mats',
    sql: `SELECT
      propertyId, optionId, quantity
      FROM property_option_bath_mats`,
  },
  {
    name: 'read_property_resource_prices',
    sql: `SELECT
      propertyId, resourceId, price, freeMinutes
      FROM property_resource_prices`,
  },
  {
    name: 'read_options',
    sql: `SELECT
      id, title, description, priceType, price, createdAt, autoOptionType, autoEnabled, autoPricingMode,
      autoFullNightThreshold, optionProgressiveTiers, countsAsBedLinen, countsAsBathroomLinen, linenIncludesSingle,
      linenIncludesDouble, linenIncludesBaby, towelLargePerPerson, towelMediumPerPerson, towelSmallPerPerson,
      breakfastTime, archivedAt, showsPlanningCard, cardRepeat, planningCardDate, planningCardTimes, scopeMigratedV2,
      countsAsBathMat, displayToClient, breakfastNotifyLeadMinutes, category, seedKey, alwaysVisible,
      isCancellationInsurance, countsAsBathrobe, stayWide, vatClass, sellableExternally, momentPricing, momentPrices,
      momentClockResourceId, purchaseReminder
      FROM options`,
  },
  {
    name: 'read_resources',
    sql: `SELECT
      id, name, quantity, price, priceType, propertyId, note, createdAt, updatedAt, isComplex, slotDuration, openTime,
      closeTime, closedDays, openDays, turnoverMinutes, minimumUsageMinutes, showsPlanningCard, hourlyEveningStart,
      hourlyEveningRate, hourlyExternalDayRate, hourlyExternalEveningRate, hourlyNextDayRate,
      hourlyNextEveningRate, hourlyExternalNextDayRate, hourlyExternalNextEveningRate, hourlyExternalWeekendDayRate,
      hourlyExternalWeekendEveningRate, hourlyExternalWeekendNextDayRate, hourlyExternalWeekendNextEveningRate,
      bookingHorizonMonths, sessionMaxPeople, equipmentArticleRef, equipmentIncludedExternal, hourlyWeekendWindow,
      heatUpMinutes, heatRetentionMinutes, ignitionLeadMinutes, bookingNoticeHours, emailBookedText, emailBookedTextEn, vatClass,
      sellableExternally
      FROM resources`,
  },
  {
    name: 'read_resource_properties',
    sql: `SELECT
      resourceId, propertyId
      FROM resource_properties`,
  },
  {
    name: 'read_linen_priced_items',
    sql: `SELECT
      id, label, price
      FROM linen_priced_items`,
  },
  {
    name: 'read_pricing_rules',
    sql: `SELECT
      id, propertyId, label, pricePerNight, pricingMode, progressiveTiers, dateRanges, color, startDate, endDate,
      minNights, seasonKey, seasonRank, netTargetPerNight, extraGuestPrice, extraGuestNetTarget, maxNights,
      changeoverArrival, changeoverDeparture, extraGuestTiers
      FROM pricing_rules`,
  },
];

module.exports = { views };
