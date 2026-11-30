<?php
/**
 * [guestflow_contact capacity="…" email="…" phone="…"] — the contact form (GuestFlow specs/site/site-welcome-badges-groups-contact.md
 * rules 20-27, 34). Rendered here, driven by assets/contact-form.js, relayed by GF_Rest_Proxy::post_contact_message.
 *
 * [guestflow_cgv] — the CGV published in GuestFlow (specs/reservations/terms-acceptance-record.md §3.2 rule 8).
 *
 * Renders the current version, or version N when the URL carries ?v=N (the link of the booking
 * checkbox and of the confirmation email), in the FR/EN markup the site's language switch expects
 * (.gf-cgv-entete / .gf-cgv-switch / .gf-cgv-lang). The HTML is produced and frozen by GuestFlow;
 * it still goes through wp_kses_post on the way out.
 */

if (!defined('ABSPATH')) {
    exit;
}

final class GF_Shortcodes
{
    private const CURRENT_TTL = 60;

    private static ?GF_Shortcodes $instance = null;

    public static function instance(): GF_Shortcodes
    {
        if (self::$instance === null) {
            self::$instance = new self();
        }
        return self::$instance;
    }

    public function boot(): void
    {
        add_shortcode('guestflow_cgv', [$this, 'render_cgv']);
        add_shortcode('guestflow_contact', [$this, 'render_contact']);
        add_shortcode('guestflow_gift_voucher', [$this, 'render_gift_voucher']);
        add_shortcode('guestflow_gift_voucher_button', [$this, 'render_gift_voucher_button']);
        add_shortcode('guestflow_gift_voucher_use', [$this, 'render_gift_voucher_use']);
        add_shortcode('guestflow_session_booking', [$this, 'render_session_booking']);
    }

    /** [guestflow_session_booking] — « Réserver une séance », the same block a page can hold (specs/site/site-outside-resource-booking.md rule 1). */
    public function render_session_booking(): string
    {
        return render_block(['blockName' => 'guestflow/session-booking', 'attrs' => [], 'innerBlocks' => [], 'innerHTML' => '', 'innerContent' => []]);
    }

    /** [guestflow_gift_voucher_use] — « Utiliser un bon cadeau », the alias of the session tunnel (specs/site/site-outside-resource-booking.md rule 18). */
    public function render_gift_voucher_use(): string
    {
        return render_block(['blockName' => 'guestflow/gift-voucher-use', 'attrs' => [], 'innerBlocks' => [], 'innerHTML' => '', 'innerContent' => []]);
    }

    /** [guestflow_gift_voucher] — the purchase tunnel, the same block a page can hold (specs/gift-vouchers/gift-vouchers.md rule 12). */
    public function render_gift_voucher(): string
    {
        return render_block(['blockName' => 'guestflow/gift-voucher', 'attrs' => [], 'innerBlocks' => [], 'innerHTML' => '', 'innerContent' => []]);
    }

    /**
     * [guestflow_gift_voucher_button url="…" label="…"] — a link-button with a gift icon, to sit next to « Réserver ».
     * `url` is the page holding the tunnel; without it the page holding the block is used, and with neither
     * nothing is printed (a button to nowhere is worse than none).
     *
     * @param array|string $atts
     */
    public function render_gift_voucher_button($atts = []): string
    {
        $atts = shortcode_atts(['url' => '', 'label' => '', 'class' => ''], (array) $atts, 'guestflow_gift_voucher_button');
        $url = $atts['url'] !== '' ? $atts['url'] : GF_Settings::instance()->get_gift_voucher_page_url();
        if ($url === '') {
            return '';
        }
        $label = $atts['label'] !== '' ? $atts['label'] : __('Bon cadeau', 'guestflow-booking');
        wp_enqueue_style('guestflow-style');
        $icon = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'
            . '<rect x="3.5" y="9" width="17" height="11.5" rx="1"/><path d="M2.5 9h19V6h-19zM12 6v14.5M12 6c-1.2-2.6-5-3-5-.6C7 6.6 9.6 6 12 6zm0 0c1.2-2.6 5-3 5-.6C17 6.6 14.4 6 12 6z"/></svg>';
        return '<a class="gf-gv-button' . ($atts['class'] !== '' ? ' ' . esc_attr($atts['class']) : '') . '" href="' . esc_url($url) . '">'
            . $icon . '<span>' . esc_html($label) . '</span></a>';
    }

    /**
     * [guestflow_contact capacity="26" email="…" phone="…"] — the form of rules 21-27, closed and hidden until its script
     * runs: without JavaScript the visitor cannot prove they are not a bot (rule 26), so a <noscript> line replaces it.
     * `capacity` is the number past which the hint of rule 22 appears (none when absent); `email` and `phone` are what the
     * failure message (rule 25) and the <noscript> line offer. The page's own heading and intro are the site's, not this form's.
     *
     * @param array|string $atts
     */
    public function render_contact($atts = []): string
    {
        $atts = shortcode_atts(['capacity' => '', 'email' => '', 'phone' => ''], (array) $atts, 'guestflow_contact');
        $capacity = absint($atts['capacity']);
        $email = sanitize_email((string) $atts['email']);
        $phone = trim((string) preg_replace('/[^0-9+().\- ]/', '', (string) $atts['phone']));
        wp_enqueue_style('gf-contact-form');
        wp_enqueue_script('gf-contact-form');

        $uid = wp_unique_id('gf-contact-');
        $field = function (string $name, string $label, string $control, string $optional = '') use ($uid): string {
            return '<div class="gf-contact-form__field" data-gf-field="' . esc_attr($name) . '">'
                . '<label class="gf-contact-form__label" for="' . esc_attr($uid . '-' . $name) . '">' . esc_html($label)
                . ($optional !== '' ? ' <span class="gf-contact-form__optional">' . esc_html($optional) . '</span>' : '') . '</label>'
                . $control
                . '<p class="gf-contact-form__error" id="' . esc_attr($uid . '-' . $name . '-error') . '" data-gf-error hidden></p>'
                . '</div>';
        };
        $input = function (string $name, string $type, string $extra = '') use ($uid): string {
            return '<input class="gf-contact-form__input" id="' . esc_attr($uid . '-' . $name) . '" name="' . esc_attr($name) . '" type="' . esc_attr($type) . '" ' . $extra . '>';
        };

        $chips = '';
        foreach ([
            'question' => __('Une question', 'guestflow-booking'),
            'group'    => __('Un séjour à plusieurs', 'guestflow-booking'),
            'estate'   => __('Tout le domaine', 'guestflow-booking'),
        ] as $value => $label) {
            $chips .= '<label class="gf-contact-form__chip"><input class="gf-contact-form__chip-input" type="radio" name="subject" value="' . esc_attr($value) . '"'
                . ($value === 'question' ? ' checked' : '') . '><span class="gf-contact-form__chip-label">' . esc_html($label) . '</span></label>';
        }

        $hint = $capacity > 0 ? '<p class="gf-contact-form__hint" data-gf-hint hidden></p>' : '';
        $form = '<form class="gf-contact-form__form" novalidate hidden>'
            . '<fieldset class="gf-contact-form__subject"><legend class="gf-contact-form__label">' . esc_html__('Votre demande', 'guestflow-booking') . '</legend>'
            . '<div class="gf-contact-form__chips">' . $chips . '</div></fieldset>'
            . '<div class="gf-contact-form__row">'
            . $field('firstName', __('Prénom', 'guestflow-booking'), $input('firstName', 'text', 'autocomplete="given-name" maxlength="80"'))
            . $field('lastName', __('Nom', 'guestflow-booking'), $input('lastName', 'text', 'autocomplete="family-name" maxlength="80"'))
            . '</div>'
            . '<div class="gf-contact-form__row">'
            . $field('email', __('E-mail', 'guestflow-booking'), $input('email', 'email', 'inputmode="email" autocomplete="email" maxlength="254"'))
            . $field('phone', __('Téléphone', 'guestflow-booking'), $input('phone', 'tel', 'inputmode="tel" autocomplete="tel" maxlength="20"'), __('(facultatif)', 'guestflow-booking'))
            . '</div>'
            . '<div class="gf-contact-form__more" data-gf-more data-open="0"><div class="gf-contact-form__more-inner">'
            . '<div class="gf-contact-form__row">'
            . $field('arrival', __('Arrivée', 'guestflow-booking'), $input('arrival', 'date'), __('(si vous savez)', 'guestflow-booking'))
            . $field('departure', __('Départ', 'guestflow-booking'), $input('departure', 'date'))
            . '</div>'
            . $field('guests', __('Combien serez-vous ?', 'guestflow-booking'), $input('guests', 'number', 'inputmode="numeric" min="1" max="99" step="1"') . $hint, __('(à peu près)', 'guestflow-booking'))
            . '</div></div>'
            . $field('message', __('Votre message', 'guestflow-booking'), '<textarea class="gf-contact-form__input gf-contact-form__textarea" id="' . esc_attr($uid . '-message') . '" name="message" rows="5" maxlength="2000"></textarea>')
            . '<input class="gf-contact-form__trap" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">'
            . '<p class="gf-contact-form__note">' . esc_html__('Vos coordonnées servent uniquement à vous répondre.', 'guestflow-booking') . '</p>'
            . '<p class="gf-contact-form__status" role="alert" data-gf-status hidden></p>'
            . '<button class="gf-contact-form__submit" type="submit">' . esc_html__('Envoyer', 'guestflow-booking') . '</button>'
            . '</form>';

        $done = '<div class="gf-contact-form__done" data-gf-done role="status" hidden>'
            . '<p class="gf-contact-form__eyebrow">' . esc_html__('Message envoyé', 'guestflow-booking') . '</p>'
            . '<h3 class="gf-contact-form__done-title" tabindex="-1">' . esc_html__('Merci, c’est bien arrivé', 'guestflow-booking') . '</h3>'
            . '<p class="gf-contact-form__done-text" data-gf-done-text></p>'
            . '<button class="gf-contact-form__again" type="button">' . esc_html__('Écrire un autre message', 'guestflow-booking') . '</button>'
            . '</div>';

        $contact = [];
        if ($email !== '') {
            $contact[] = '<a href="mailto:' . esc_attr($email) . '">' . esc_html($email) . '</a>';
        }
        $line = '';
        if ($email !== '' && $phone !== '') {
            /* translators: 1: contact e-mail address, 2: phone number */
            $line = sprintf(esc_html__('Pour nous écrire, utilisez l’adresse %1$s ou appelez le %2$s.', 'guestflow-booking'), $contact[0], esc_html($phone));
        } elseif ($email !== '') {
            /* translators: %s: contact e-mail address */
            $line = sprintf(esc_html__('Pour nous écrire, utilisez l’adresse %s.', 'guestflow-booking'), $contact[0]);
        } elseif ($phone !== '') {
            /* translators: %s: phone number */
            $line = sprintf(esc_html__('Pour nous écrire, appelez le %s.', 'guestflow-booking'), esc_html($phone));
        } else {
            $line = esc_html__('Pour nous écrire, activez JavaScript dans votre navigateur.', 'guestflow-booking');
        }

        return '<div class="gf-block gf-contact-form" data-gf-contact data-capacity="' . esc_attr((string) $capacity) . '"'
            . ' data-email="' . esc_attr($email) . '" data-phone="' . esc_attr($phone) . '">'
            . $form . $done
            . '<noscript><p class="gf-contact-form__noscript">' . $line . '</p></noscript>'
            . '</div>';
    }

    public function render_cgv(): string
    {
        // specs/gift-vouchers/gift-voucher-campaigns.md rule 37 — the terms are one document per activity: `?activity=resource` reads
        // the bath's, and nothing (or anything unknown) reads the lodging's, as before.
        $activity = isset($_GET['activity']) ? sanitize_key(wp_unslash($_GET['activity'])) : '';
        $query = $activity !== '' && $activity !== 'lodging' ? ['activity' => $activity] : [];
        $current = $this->fetch('/terms', self::CURRENT_TTL, $query);
        if ($current === null) {
            return '<p class="gf-cgv-indisponible">' . esc_html__('Les conditions générales sont momentanément indisponibles.', 'guestflow-booking') . '</p>';
        }

        $asked = isset($_GET['v']) ? absint(wp_unslash($_GET['v'])) : 0;
        $shown = $current;
        $notice = '';
        if ($asked > 0 && $asked !== (int) $current['version']) {
            $older = $this->fetch("/terms/{$asked}", (int) GF_Settings::instance()->get('cache_ttl', 600), $query);
            if ($older !== null) {
                $shown = $older;
                $notice = sprintf(
                    /* translators: 1: version shown, 2: its date, 3: current version */
                    __('Version %1$d du %2$s — la version en vigueur est la %3$d.', 'guestflow-booking'),
                    (int) $older['version'],
                    $this->date_label($older['publishedAt']),
                    (int) $current['version']
                );
                $notice = esc_html($notice) . ' <a href="' . esc_url(remove_query_arg('v')) . '">'
                    . esc_html__('Lire la version en vigueur', 'guestflow-booking') . '</a>';
            } else {
                $notice = esc_html__('Version introuvable : voici la version en vigueur.', 'guestflow-booking');
            }
        }
        if ($notice === '') {
            $notice = esc_html(sprintf(
                /* translators: 1: version, 2: date */
                __('Version %1$d, en vigueur depuis le %2$s.', 'guestflow-booking'),
                (int) $shown['version'],
                $this->date_label($shown['publishedAt'])
            ));
        }

        $fr = wp_kses_post((string) ($shown['html']['fr'] ?? ''));
        $en = wp_kses_post((string) ($shown['html']['en'] ?? ''));

        // The terms open in the language of the page they are read on
        // (specs/site/site-english-version.md rule 25). The visitor's own click still wins afterwards and
        // is still remembered — this only decides which side is showing when the page loads, so an
        // English reader does not land on a French contract.
        $open = GF_Language::current();

        return '<div class="gf-cgv" data-open-lang="' . esc_attr($open) . '">'
            . '<div class="gf-cgv-entete"><div class="gf-cgv-switch">'
            // Text, not flags: Windows draws a flag emoji as two letters, and a flag names a country,
            // not a language (specs/site/wordpress-plugin.md rule 23).
            . '<button type="button" data-lang="fr" lang="fr" aria-label="Français">FR</button>'
            . '<button type="button" data-lang="en" lang="en" aria-label="English">EN</button>'
            . '</div></div>'
            . '<p class="gf-cgv-version">' . $notice . '</p>'
            . '<div class="gf-cgv-lang" data-lang="fr" data-visible="' . ($open === 'fr' ? '1' : '0') . '" lang="fr">' . $fr . '</div>'
            . '<div class="gf-cgv-lang" data-lang="en" data-visible="' . ($open === 'en' ? '1' : '0') . '" lang="en">' . $en . '</div>'
            . '</div>';
    }

    /** `data` of a successful public call, cached; null when GuestFlow has nothing to show. */
    private function fetch(string $path, int $ttl, array $query = []): ?array
    {
        $key = GF_Cache::key($path, $query);
        $cached = GF_Cache::get($key);
        if ($cached === false) {
            $res = GF_Api_Client::instance()->get($path, $query);
            if ($res['status'] >= 200 && $res['status'] < 300) {
                $cached = $res['body'];
                GF_Cache::set($key, $cached, $ttl);
            } else {
                $cached = GF_Cache::get_stale($key);
            }
        }
        return (is_array($cached) && isset($cached['data']) && is_array($cached['data'])) ? $cached['data'] : null;
    }

    private function date_label(string $iso): string
    {
        $ts = strtotime($iso);
        return $ts ? wp_date('d/m/Y', $ts) : '';
    }
}
