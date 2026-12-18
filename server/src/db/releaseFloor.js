/**
 * The release floor: every migration a production database of v4.32.0 has recorded (specs/tech/architecture-boundaries.md rule 8,
 * specs/tech/migrations-baseline.md, specs/tech/prune-run-migrations.md rule 7). The boot migrations of the releases up to v4.32.0
 * are pruned, so a database that lacks one of these names was left by an older release, or by a v4.32.0 that never finished
 * booting, and is refused. A database born by this version records them all at creation.
 *
 * Source: the ledger of a fresh database of the tag v4.30.0 (72 names, without the schema floor row), the five names the v4.30.0
 * `index.js` recorded after the boot of the database module, and the two names v4.31.0 added (`quote_transfer_blocks_v1`,
 * `emails_without_wifi_v1`). v4.32.0 added none, so a v4.31.x database is not told apart from v4.32.0 by its ledger.
 */
const RELEASE_MIGRATIONS = Object.freeze([
  'platform_no_deposit_v1',
  'balance_days_before_30_v1',
  'non_card_served_persons_v1',
  'sas_upsell_custom_to_option_v1',
  'breakfast_card_occurrences_v1',
  'platform_names_normalized_v1',
  'ical_feed_marks_stays_closed_v1',
  'force_extras_complement_on_platform_v1',
  'offered_resource_totals_zeroed_v1',
  'platform_empty_to_direct_v1',
  'zero_beds_when_no_bed_linen_option_v1',
  'property_defaults_imply_applicability_v1',
  'backfill_property_default_options_v1',
  'option_categories_v1',
  'option_breakfast_restauration_v1',
  'option_stay_wide_v1',
  'deposit_reminder_anchor_v1',
  'payment_templates_manual_v1',
  'operator_act_templates_manual_v1',
  'installment_template_anchor_v1',
  'dates_unavailable_notice_anchor_v1',
  'meal_portion_quantities_v1',
  'arrival_reminder_j2_overwrite_v2',
  'reservation_number_backfill_v1',
  'reservation_number_drop_hyphens_v1',
  'reservation_number_repair_numberless_v1',
  'sas_custom_line_quantity_v1',
  'push_channel_prefs_v1',
  'frozen_complement_midstay_repair_v1',
  'legacy_net_solde_schedule_repair_v1',
  'tourist_tax_freeze_backfill_v1',
  'guest_email_sequence_v1',
  'j7_stay_app_line_v1',
  'j2_arrival_time_line_v1',
  'j2_custom_arrival_time_line_v1',
  'j2_route_line_v1',
  'social_links_from_instagram_v1',
  'property_own_article_v1',
  'settings_email_identity_v1',
  'settings_auto_send_per_template_v1',
  'remove_lost_items_token_v1',
  'terms_cgv_url_confirmation_v1',
  'cgv_link_condition_v1',
  'plugins_builtin_seed_v1',
  'plugin_settings_from_app_settings_v1',
  'productisation_v1',
  'chore_free_channels_v1',
  'platform_guest_contact_v1',
  'translation_catalogue_v1',
  'created_complement_amount_repaired_v1',
  'zero_deposit_deadline_cleared_v1',
  'stale_links_of_converted_devis_retired_v1',
  'orphan_payment_links_withdrawn_v1',
  'payment_link_validity_backfill_v1',
  'dates_taken_links_withdrawn_v1',
  'dates_taken_notice_backlog_v1',
  'payment_link_valid_until_sentence_v1',
  'payment_link_valid_until_sentence_v2',
  'reservation_history_outlives_reservation_v1',
  'resource_property_price_nullable_v1',
  'pricing_obligations_s9_v1',
  'pricing_sales_links_v1',
  'pricing_sales_email_log_v1',
  'pricing_sales_true_lines_v1',
  'email_log_outside_stay_v1',
  'calendar_parity_superseded_v1',
  'cancellation_notice_kept_sum_v1',
  'cancellation_notice_neutral_opening_v1',
  'session_confirmation_warm_text_v1',
  'session_app_link_v1',
  'session_paid_line_v1',
  'balance_received_amount_v1',
  'pricing_order_refs_v1',
  'pricing_refund_nettings_v1',
  'pricing_stored_sale_figures_v1',
  'platform_host_statement_brut_v1',
  'solde_tax_recapture_v1',
  'quote_transfer_blocks_v1',
  'emails_without_wifi_v1',
]);

/** The names of `RELEASE_MIGRATIONS` that `db` has not recorded (every name when it has no ledger). */
function missingReleaseMigrations(db) {
  const hasLedger = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'migrations'").get();
  if (!hasLedger) return [...RELEASE_MIGRATIONS];
  const recorded = new Set(db.prepare('SELECT name FROM migrations').all().map((row) => row.name));
  return RELEASE_MIGRATIONS.filter((name) => !recorded.has(name));
}

module.exports = { RELEASE_MIGRATIONS, missingReleaseMigrations };
