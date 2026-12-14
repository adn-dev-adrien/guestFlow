<?php
/**
 * Server-rendered container for the gift voucher tunnel (specs/gift-vouchers/gift-vouchers.md rule 12). Everything
 * else — the offer, the form, the payment, the voucher page — is drawn by view.js from the plugin's
 * REST proxy; this file only provides the mount point.
 *
 * @var array    $attributes
 * @var string   $content
 * @var WP_Block $block
 */

if (!defined('ABSPATH')) {
    exit;
}

// One photo per GuestFlow property, chosen in the editor (specs/gift-vouchers/gift-voucher-night-at-the-domain.md rule 6).
$images = [];
foreach ((array) ($attributes['ideaImages'] ?? []) as $property_id => $image) {
    $url = is_array($image) ? esc_url_raw((string) ($image['url'] ?? '')) : '';
    if ((int) $property_id > 0 && $url !== '') {
        $images[(int) $property_id] = ['url' => $url, 'alt' => sanitize_text_field((string) ($image['alt'] ?? ''))];
    }
}

$wrapper = get_block_wrapper_attributes(['class' => 'gf-block gf-gift-voucher-block']);
?>
<div <?php echo $wrapper; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?> data-gf-gift-voucher<?php echo $images ? ' data-idea-images="' . esc_attr(wp_json_encode($images)) . '"' : ''; ?>>
    <div class="gf-loading"><?php echo esc_html__('Chargement…', 'guestflow-booking'); ?></div>
</div>
