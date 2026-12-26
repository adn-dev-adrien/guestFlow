<?php
/**
 * REST proxy — registers `/wp-json/guestflow/v1/*` routes that the blocks call from the browser, and
 * relays them server-side to GuestFlow's `/public/v1` with the API key injected. Reads are cached and
 * fall back to a stale copy on upstream failure; the booking-request write requires a valid WP REST
 * nonce (defense in depth — GuestFlow still enforces honeypot + rate limit). The browser never sees
 * the GuestFlow base URL or key.
 */

if (!defined('ABSPATH')) {
    exit;
}

final class GF_Rest_Proxy
{
    private const NS = 'guestflow/v1';
    // The default of each TTL setting the table names.
    private const TTL_DEFAULTS = ['cache_ttl' => 600, 'availability_cache_ttl' => 300];

    // Every route, one per line: [method, pattern, permission, kind, target, options].
    //   permission  public (no check) or nonce (the wp_rest nonce of the plugin's own frontend: every write).
    //   read  a GET kept as a transient. target = the upstream path ({id}); options: ttl = a TTL setting's name or seconds,
    //         age = seconds the browser may keep the answer (the catalogue: no price, no availability, the language is in the
    //         URL), query = the params forwarded, window = `from`/`to` bounded before they become a cache key (availability_window). Short TTLs (60 s) where a stale copy costs: the CGV (a stale version is
    //         answered 409), the public offer (its `available` flips with the payment provider), the session resources.
    //   live  a GET relayed at once, `no-store` (a challenge is single-use; a status is polled until it changes).
    //         {ref} is 32 hex characters by the pattern.
    //   post  a POST relayed with only the named fields, each cast (fields '*' = the body as received). A fixed list of
    //         upstream paths: an id is an integer, a token base64url; nothing else the browser sends reaches an upstream URL.
    //   own   a dedicated handler, a method of this class (target = its name): it reads or refuses something the table cannot say.
    private const ROUTES = [
        ['GET', '/properties', 'public', 'read', '/properties', ['ttl' => 'cache_ttl', 'age' => 300]],
        ['GET', '/properties/(?P<id>\d+)', 'public', 'read', '/properties/{id}', ['ttl' => 'cache_ttl', 'age' => 300]],
        ['GET', '/properties/(?P<id>\d+)/options', 'public', 'read', '/properties/{id}/options', ['ttl' => 'cache_ttl', 'age' => 300]],
        ['GET', '/properties/(?P<id>\d+)/resources', 'public', 'read', '/properties/{id}/resources', ['ttl' => 'cache_ttl', 'age' => 300]],
        ['GET', '/properties/(?P<id>\d+)/availability', 'public', 'read', '/properties/{id}/availability', ['ttl' => 'availability_cache_ttl', 'query' => ['from', 'to'], 'window' => 1]],
        ['GET', '/terms', 'public', 'read', '/terms', ['ttl' => 60]],
        ['POST', '/quote', 'public', 'post', '/quote', ['fields' => '*']],
        ['GET', '/booking-requests/challenge', 'public', 'live', '/booking-requests/challenge'],
        ['POST', '/booking-requests', 'nonce', 'own', 'post_booking_request'],
        ['POST', '/contact-messages', 'nonce', 'own', 'post_contact_message'],
        ['POST', '/booking-requests/(?P<id>\d+)/pay', 'nonce', 'own', 'post_pay'],
        ['GET', '/booking-requests/(?P<id>\d+)/status', 'public', 'own', 'get_payment_status'],
        ['GET', '/gift-vouchers/offer', 'public', 'read', '/gift-vouchers/offer', ['ttl' => 60]],
        ['POST', '/gift-vouchers/offer/price', 'public', 'post', '/gift-vouchers/offer/price', ['fields' => ['slug' => 'string', 'period' => 'string', 'amountCents' => 'int', 'extraMinutes' => 'int', 'addOns' => 'addons', 'people' => 'int', 'promoCode' => 'string']]],
        ['POST', '/gift-vouchers/use', 'nonce', 'post', '/gift-vouchers/use', ['fields' => ['code' => 'string']]],
        ['POST', '/gift-vouchers/use/slots', 'nonce', 'post', '/gift-vouchers/use/slots', ['fields' => ['code' => 'string', 'from' => 'string', 'to' => 'string', 'extraMinutes' => 'int']]],
        ['POST', '/gift-vouchers/use/quote', 'nonce', 'post', '/gift-vouchers/use/quote', ['fields' => ['code' => 'string', 'start' => 'string', 'extraMinutes' => 'int', 'addOns' => 'addons', 'people' => 'int']]],
        ['POST', '/gift-vouchers/use/confirm', 'nonce', 'post', '/gift-vouchers/use/confirm', ['fields' => ['code' => 'string', 'start' => 'string', 'end' => 'string', 'extraMinutes' => 'int', 'addOns' => 'addons', 'email' => 'string', 'phone' => 'string', 'name' => 'string', 'firstName' => 'string', 'lastName' => 'string', 'people' => 'int', 'termsVersionId' => 'int', 'returnPath' => 'path', 'billing' => 'billing']]],
        ['GET', '/gift-vouchers/use/status/(?P<ref>[0-9a-f]{32})', 'public', 'live', '/gift-vouchers/use/status/{ref}'],
        ['POST', '/gift-vouchers/orders', 'nonce', 'post', '/gift-vouchers/orders', ['fields' => ['slug' => 'string', 'period' => 'string', 'extraMinutes' => 'int', 'addOns' => 'addons', 'amountCents' => 'int', 'people' => 'int', 'recipientFirstName' => 'string', 'recipientLastName' => 'string', 'senderName' => 'string', 'message' => 'string', 'email' => 'string', 'termsVersionId' => 'int', 'language' => 'string', 'promoCode' => 'string', 'billing' => 'billing']]],
        ['POST', '/gift-vouchers/orders/(?P<id>\d+)/pay', 'nonce', 'own', 'post_voucher_pay'],
        ['POST', '/gift-vouchers/orders/(?P<id>\d+)/request', 'nonce', 'own', 'post_voucher_request'],
        ['GET', '/gift-vouchers/orders/(?P<id>\d+)', 'public', 'own', 'get_voucher_order'],
        ['GET', '/gift-vouchers/orders/(?P<id>\d+)/pdf', 'public', 'own', 'get_voucher_pdf'],
        ['GET', '/gift-vouchers/orders/(?P<id>\d+)/front', 'public', 'own', 'get_voucher_front'],
        ['GET', '/gift-vouchers/campaigns/(?P<slug>[a-z0-9]+(?:-[a-z0-9]+)*)/visual', 'public', 'own', 'get_campaign_visual'],
        ['GET', '/gift-vouchers/logo', 'public', 'own', 'get_voucher_logo'],
        ['GET', '/sessions/resources', 'public', 'read', '/sessions/resources', ['ttl' => 60]],
        ['POST', '/sessions/slots', 'nonce', 'post', '/sessions/slots', ['fields' => ['resourceId' => 'int', 'from' => 'string', 'to' => 'string', 'minutes' => 'int']]],
        ['POST', '/sessions/quote', 'nonce', 'post', '/sessions/quote', ['fields' => ['resourceId' => 'int', 'start' => 'string', 'minutes' => 'int', 'addOns' => 'addons', 'people' => 'int', 'promoCode' => 'string']]],
        ['POST', '/sessions/confirm', 'nonce', 'post', '/sessions/confirm', ['fields' => ['resourceId' => 'int', 'start' => 'string', 'minutes' => 'int', 'addOns' => 'addons', 'people' => 'int', 'firstName' => 'string', 'lastName' => 'string', 'email' => 'string', 'phone' => 'string', 'termsVersionId' => 'int', 'returnPath' => 'path', 'promoCode' => 'string', 'billing' => 'billing']]],
        ['GET', '/sessions/status/(?P<ref>[0-9a-f]{32})', 'public', 'live', '/sessions/status/{ref}'],
        ['POST', '/sessions/status/(?P<ref>[0-9a-f]{32})/request', 'nonce', 'own', 'post_session_request'],
    ];

    private static ?GF_Rest_Proxy $instance = null;

    public static function instance(): GF_Rest_Proxy
    {
        if (self::$instance === null) {
            self::$instance = new self();
        }
        return self::$instance;
    }

    public function boot(): void
    {
        add_action('rest_api_init', [$this, 'register_routes']);
        // ONE place, before any handler runs, rather than a line repeated in eleven of them: a route
        // added later would otherwise ask GuestFlow in the wrong language and nothing would say so.
        add_filter('rest_pre_dispatch', [$this, 'adopt_request_language'], 10, 3);
        add_filter('rest_pre_serve_request', [$this, 'serve_voucher_pdf'], 10, 3);
    }

    /**
     * Serve this request in the language the page says it is being read in.
     *
     * A REST call carries no page, so Polylang has nothing to read and `GF_Language` would resolve
     * the site's own locale — French. Every upstream call, every cache key and every label would
     * follow it, which is how an English page listed its options and price units in French while the
     * rest of the drawer was translated (specs/site/site-english-version.md rule 56).
     *
     * Only our own namespace, and never a rejection: an absent or unknown `lang` reads as French,
     * exactly as the public API treats it (rule 1).
     *
     * @param mixed            $result  Untouched — this filter reads, it never short-circuits.
     * @param WP_REST_Server   $server
     * @param WP_REST_Request  $request
     * @return mixed
     */
    public function adopt_request_language($result, $server, $request)
    {
        if ($request instanceof WP_REST_Request
            && strpos((string) $request->get_route(), '/' . self::NS . '/') === 0) {
            $lang = $request->get_param('lang');
            if (is_string($lang) && $lang !== '') {
                GF_Language::set($lang);
            }
        }
        return $result;
    }

    public function register_routes(): void
    {
        foreach (self::ROUTES as $route) {
            [$method, $pattern, $permission, $kind, $target] = $route;
            register_rest_route(self::NS, $pattern, [
                'methods'             => $method,
                'permission_callback' => $permission === 'nonce' ? [$this, 'verify_nonce'] : '__return_true',
                'callback'            => $kind === 'own' ? [$this, $target] : (fn (WP_REST_Request $request) => $this->forward($route, $request)),
            ]);
        }
    }

    /** Write protection: only the plugin's own frontend (carrying the wp_rest nonce) may POST here. */
    public function verify_nonce(WP_REST_Request $request): bool
    {
        $nonce = $request->get_header('X-WP-Nonce');
        return is_string($nonce) && $nonce !== '' && (bool) wp_verify_nonce($nonce, 'wp_rest');
    }

    // ----- the routes of the table -----

    /** One handler for every `read`, `live` and `post` route of the table. */
    private function forward(array $route, WP_REST_Request $request): WP_REST_Response
    {
        [, , , $kind, $target] = $route;
        $options = $route[5] ?? [];
        // The URL's own groups, not the merged request parameters: a `?ref=` in the query would win over the route pattern and reach the upstream path.
        $url = $request->get_url_params();
        $path = preg_replace_callback('/\{(id|ref)\}/', fn (array $m) => $m[1] === 'id' ? (string) (int) ($url['id'] ?? 0) : (string) ($url['ref'] ?? ''), $target);

        if ($kind === 'read') {
            $query = [];
            foreach ($options['query'] ?? [] as $name) {
                $value = $request->get_param($name);
                if ($value) {
                    $query[$name] = sanitize_text_field((string) $value);
                }
            }
            if (!empty($options['window'])) {
                $query = $this->availability_window($query);
                if ($query === null) {
                    return new WP_REST_Response(['error' => ['code' => 'VALIDATION_FAILED']], 400);
                }
            }
            $ttl = $options['ttl'];
            $seconds = is_int($ttl) ? $ttl : (int) GF_Settings::instance()->get($ttl, self::TTL_DEFAULTS[$ttl]);
            return $this->proxy_get($path, $query, $seconds, $options['age'] ?? 0);
        }

        if ($kind === 'live') {
            $response = $this->relay(GF_Api_Client::instance()->get($path));
            $response->header('Cache-Control', 'no-store');
            return $response;
        }

        $body = (array) $request->get_json_params();
        return $this->relay(GF_Api_Client::instance()->post($path, $options['fields'] === '*' ? $body : $this->voucher_fields($body, $options['fields'])));
    }

    /**
     * The availability window an anonymous visitor may ask for, or null when it is refused. Each answer is kept as two transients keyed by
     * `from` and `to`, so an unbounded pair would let one visitor fill `wp_options` without end: a real date, `from` no earlier than the
     * month of yesterday (a visitor's clock may trail the site's by a day), `to` no earlier than `from` and clamped to today + 36 months.
     * shortcut: the key space is bounded (about 1 100 × 1 100 pairs), not capped by an index of live keys; add one if it ever matters.
     */
    private function availability_window(array $query): ?array
    {
        $today = new DateTimeImmutable('today', wp_timezone());
        $floor = $today->modify('-1 day')->modify('first day of this month');
        $ceiling = $today->modify('+36 months');
        $dates = [];
        foreach (['from', 'to'] as $name) {
            if (!isset($query[$name])) {
                continue;
            }
            $date = DateTimeImmutable::createFromFormat('!Y-m-d', $query[$name], wp_timezone());
            if ($date === false || $date->format('Y-m-d') !== $query[$name]) {
                return null;
            }
            $dates[$name] = $date;
        }
        if (isset($dates['from']) && ($dates['from'] < $floor || $dates['from'] > $ceiling)) {
            return null;
        }
        if (isset($dates['to'])) {
            if ($dates['to'] < ($dates['from'] ?? $floor)) {
                return null;
            }
            $dates['to'] = min($dates['to'], $ceiling);
        }
        return array_map(fn (DateTimeImmutable $date) => $date->format('Y-m-d'), $dates);
    }

    // ----- dedicated handlers -----

    public function post_booking_request(WP_REST_Request $request): WP_REST_Response
    {
        $body = (array) $request->get_json_params();
        // The browser only says which version was ticked (`termsVersion`). The proof around it — who,
        // from where — is added by GuestFlow from the headers this server sets, never from the body.
        unset($body['termsAcceptance'], $body['acceptedAt']);
        $res = GF_Api_Client::instance()->post('/booking-requests', $body);
        return $this->relay($res);
    }

    /** Only the named fields travel: the visitor's address reaches GuestFlow through the headers of the API client, never the body. */
    public function post_contact_message(WP_REST_Request $request): WP_REST_Response
    {
        $body = (array) $request->get_json_params();
        $forward = $this->voucher_fields($body, [
            'subject'   => 'string',
            'firstName' => 'string',
            'lastName'  => 'string',
            'email'     => 'string',
            'phone'     => 'string',
            'arrival'   => 'string',
            'departure' => 'string',
            'message'   => 'string',
        ]);
        // Relayed as received, whatever their type: GuestFlow refuses a malformed number (422) and treats any
        // filled honeypot as a bot — coercing or dropping them here would hide both (spec rules 28-29).
        foreach (['guests', 'website'] as $raw) {
            if (array_key_exists($raw, $body)) {
                $forward[$raw] = $body[$raw];
            }
        }
        $forward['language'] = GF_Language::current();
        $res = GF_Api_Client::instance()->post('/contact-messages', $forward);
        return $this->relay($res);
    }

    public function post_pay(WP_REST_Request $request): WP_REST_Response
    {
        $id = (int) $request['id'];
        $body = (array) $request->get_json_params();
        // Forward only the same-origin return path (GuestFlow allowlists it against PUBLIC_SITE_ORIGIN)
        // and the per-devis capability token that authorises paying THIS devis.
        $forward = [];
        if (isset($body['returnPath']) && is_string($body['returnPath'])) {
            $forward['returnPath'] = $body['returnPath'];
        }
        if (isset($body['token']) && is_string($body['token'])) {
            $forward['token'] = $body['token'];
        }
        $res = GF_Api_Client::instance()->post("/booking-requests/{$id}/pay", $forward);
        return $this->relay($res);
    }

    public function get_payment_status(WP_REST_Request $request): WP_REST_Response
    {
        $id = (int) $request['id'];
        // Never cached — the success page polls this until the payment confirms. The per-devis token
        // (echoed by the success page from the return URL) authorises reading THIS devis's status.
        $query = [];
        $token = $request->get_param('token');
        if (is_string($token) && $token !== '') {
            $query['token'] = sanitize_text_field($token);
        }
        $res = GF_Api_Client::instance()->get("/booking-requests/{$id}/status", $query);
        return $this->relay($res);
    }

    public function post_voucher_pay(WP_REST_Request $request): WP_REST_Response
    {
        $id = (int) $request['id'];
        $body = (array) $request->get_json_params();
        $token = isset($body['token']) && is_string($body['token']) ? $body['token'] : '';
        if (!$this->is_token($token)) {
            return $this->voucher_not_found();
        }
        $forward = ['token' => $token];
        $return = isset($body['returnPath']) && is_string($body['returnPath']) ? $body['returnPath'] : '';
        if ($this->is_site_path($return)) {
            $forward['returnPath'] = $return;
        }
        return $this->relay(GF_Api_Client::instance()->post("/gift-vouchers/orders/{$id}/pay", $forward));
    }

    /** « Envoyer ma demande » (specs/site/payment-failure-fallback.md rules 7-8): the order's own token, nothing else, reaches GuestFlow. */
    public function post_voucher_request(WP_REST_Request $request): WP_REST_Response
    {
        $id = (int) $request['id'];
        $body = (array) $request->get_json_params();
        $token = isset($body['token']) && is_string($body['token']) ? $body['token'] : '';
        if (!$this->is_token($token)) {
            return $this->voucher_not_found();
        }
        return $this->relay(GF_Api_Client::instance()->post("/gift-vouchers/orders/{$id}/request", ['token' => $token]));
    }

    /** Rules 13-14 — the session order's reference (32 hex characters by the route's pattern) is its capability, as for the status read. */
    public function post_session_request(WP_REST_Request $request): WP_REST_Response
    {
        // get_url_params(): the merged request reads the JSON body first, which could replace the 32-hex group the route checked.
        $ref = (string) ($request->get_url_params()['ref'] ?? '');
        return $this->relay(GF_Api_Client::instance()->post("/sessions/status/{$ref}/request"));
    }

    public function get_voucher_order(WP_REST_Request $request): WP_REST_Response
    {
        $id = (int) $request['id'];
        $token = (string) $request->get_param('token');
        if (!$this->is_token($token)) {
            return $this->voucher_not_found();
        }
        $response = $this->relay(GF_Api_Client::instance()->get("/gift-vouchers/orders/{$id}", ['token' => $token]));
        $response->header('Cache-Control', 'no-store');
        return $response;
    }

    public function get_voucher_pdf(WP_REST_Request $request): WP_REST_Response
    {
        $id = (int) $request['id'];
        $token = (string) $request->get_param('token');
        if (!$this->is_token($token)) {
            return $this->voucher_not_found();
        }
        $res = GF_Api_Client::instance()->get_raw("/gift-vouchers/orders/{$id}/pdf", ['token' => $token]);
        if (($res['type'] ?? '') !== 'application/pdf') {
            return $this->relay($res);
        }
        return $this->relay_binary($res, 'application/pdf', ['Content-Disposition' => 'inline; filename="bon-cadeau.pdf"', 'Cache-Control' => 'private, no-store']);
    }

    /** The voucher's frozen front (rule 66): a JPEG by order id and token, never kept; anything else is a 404 and the card draws a plain front. */
    public function get_voucher_front(WP_REST_Request $request): WP_REST_Response
    {
        $id = (int) $request['id'];
        $token = (string) $request->get_param('token');
        if (!$this->is_token($token)) {
            return $this->voucher_not_found();
        }
        $res = GF_Api_Client::instance()->get_raw("/gift-vouchers/orders/{$id}/front", ['token' => $token]);
        if (($res['type'] ?? '') !== 'image/jpeg') {
            return $this->voucher_not_found();
        }
        return $this->relay_binary($res, 'image/jpeg', ['Cache-Control' => 'private, no-store']);
    }

    /**
     * A campaign's front for the purchase page (rule 62): the bytes and GuestFlow's cache header as they come — a year
     * at the version on sale, never kept for an older one. Only digits reach the version parameter.
     */
    public function get_campaign_visual(WP_REST_Request $request): WP_REST_Response
    {
        $slug = (string) $request['slug'];
        $version = (string) $request->get_param('v');
        $query = preg_match('/^\d{1,12}$/', $version) ? ['v' => $version] : [];
        return $this->relay_image(GF_Api_Client::instance()->get_raw('/gift-vouchers/campaigns/' . rawurlencode($slug) . '/visual', $query), 'image/jpeg', 'VISUAL_NOT_FOUND');
    }

    /** The company's logo for the voucher's back (rule 66): the PNG and GuestFlow's cache header as they come; only hex reaches the hash parameter. */
    public function get_voucher_logo(WP_REST_Request $request): WP_REST_Response
    {
        $hash = (string) $request->get_param('v');
        $query = preg_match('/^[0-9a-f]{8,64}$/', $hash) ? ['v' => $hash] : [];
        return $this->relay_image(GF_Api_Client::instance()->get_raw('/gift-vouchers/logo', $query), 'image/png', 'LOGO_NOT_FOUND');
    }

    /** Sends the PDF and picture bytes as they are: the REST server would otherwise JSON-encode them. */
    public function serve_voucher_pdf($served, $result, $request)
    {
        if ($served || !($result instanceof WP_REST_Response) || !($request instanceof WP_REST_Request)) {
            return $served;
        }
        $headers = $result->get_headers();
        $route = (string) $request->get_route();
        $type = $headers['Content-Type'] ?? '';
        $binary = (($type === 'application/pdf' || $type === 'image/jpeg') && strpos($route, '/' . self::NS . '/gift-vouchers/orders/') === 0)
            || ($type === 'image/jpeg' && strpos($route, '/' . self::NS . '/gift-vouchers/campaigns/') === 0)
            || ($type === 'image/png' && $route === '/' . self::NS . '/gift-vouchers/logo');
        if ($result->get_status() === 200 && is_string($result->get_data()) && $binary) {
            echo $result->get_data(); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- a PDF file or a JPEG, not markup
            return true;
        }
        return $served;
    }

    /** Picks the named fields of a body, each cast to its type: nothing else is forwarded. */
    private function voucher_fields(array $body, array $types): array
    {
        $out = [];
        foreach ($types as $name => $type) {
            if (!array_key_exists($name, $body)) {
                continue;
            }
            if ($type === 'int' && is_numeric($body[$name])) {
                $out[$name] = (int) $body[$name];
            } elseif ($type === 'string' && is_string($body[$name])) {
                $out[$name] = $body[$name];
            } elseif ($type === 'path' && is_string($body[$name]) && $this->is_site_path($body[$name])) {
                $out[$name] = $body[$name];
            } elseif ($type === 'addons' && is_array($body[$name])) {
                $out[$name] = $this->voucher_add_ons($body[$name]);
            } elseif ($type === 'billing' && is_array($body[$name])) {
                // specs/accounting/sale-invoice-billing-address.md rule 2: the billing details, strings only, judged by GuestFlow.
                $out[$name] = array_intersect_key(array_filter($body[$name], 'is_string'), array_flip(['name', 'street', 'postcode', 'city', 'country']));
            }
        }
        // The proof of work of the request, relayed untouched: GuestFlow verifies it.
        if (isset($body['challenge']) && is_array($body['challenge'])) {
            $out['challenge'] = $body['challenge'];
        }
        if (isset($body['nonce']) && is_string($body['nonce'])) {
            $out['nonce'] = $body['nonce'];
        }
        return $out;
    }

    /** The options a giver or a recipient adds: only `{ articleRef, qty }` entries are forwarded, GuestFlow judges them. */
    private function voucher_add_ons(array $entries): array
    {
        $list = [];
        foreach ($entries as $entry) {
            if (is_array($entry) && isset($entry['articleRef']) && is_string($entry['articleRef']) && isset($entry['qty']) && is_numeric($entry['qty'])) {
                $list[] = ['articleRef' => $entry['articleRef'], 'qty' => (int) $entry['qty']];
            }
        }
        return $list;
    }

    /** Only a path of this very site: GuestFlow builds the address from its own site origin and allowlists it again. */
    private function is_site_path(string $path): bool
    {
        return $path !== '' && $path[0] === '/' && strpos($path, '//') !== 0 && strlen($path) <= 200;
    }

    /** The capability token of an order: 24 random bytes as base64url, so 32 characters; bounds leave room. */
    private function is_token(string $token): bool
    {
        return (bool) preg_match('/^[A-Za-z0-9_-]{16,128}$/', $token);
    }

    private function voucher_not_found(): WP_REST_Response
    {
        return new WP_REST_Response(
            ['error' => ['code' => 'VOUCHER_ORDER_NOT_FOUND', 'message' => __('Bon introuvable.', 'guestflow-booking')]],
            404
        );
    }

    // ----- helpers -----

    /** A cached read; `$browserAge` > 0 lets the visitor's browser keep it that many seconds (never a stale or failed answer). */
    private function read_response($body, int $status, int $browserAge): WP_REST_Response
    {
        $response = new WP_REST_Response($body, $status);
        if ($browserAge > 0) {
            $response->header('Cache-Control', 'private, max-age=' . $browserAge);
        }
        return $response;
    }

    private function proxy_get(string $path, array $query, int $ttl, int $browserAge = 0): WP_REST_Response
    {
        $read = GF_Cache::remember($path, $query, $ttl);
        if ($read['source'] === 'error') {
            return $this->relay($read['res']);
        }
        // A stale copy answers the visitor now, but the browser never keeps it.
        return $this->read_response($read['body'], $read['status'], $read['source'] === 'stale' ? 0 : $browserAge);
    }

    /** Relay an upstream {status, body}; never expose that the key is wrong (401 → 503). */
    private function relay(array $res): WP_REST_Response
    {
        if ((int) $res['status'] === 401) {
            return new WP_REST_Response(
                ['error' => ['code' => 'SERVICE_UNAVAILABLE', 'message' => __('Service de réservation indisponible.', 'guestflow-booking')]],
                503
            );
        }
        return new WP_REST_Response($res['body'], (int) $res['status']);
    }

    /** A file as it comes (PDF, JPEG, PNG), its headers named by the caller; the REST server's JSON encoding is bypassed by serve_voucher_pdf(). */
    private function relay_binary(array $res, string $type, array $headers): WP_REST_Response
    {
        $response = new WP_REST_Response($res['body'], 200);
        $response->header('Content-Type', $type);
        foreach ($headers as $name => $value) {
            $response->header($name, $value);
        }
        $response->header('X-Content-Type-Options', 'nosniff');
        return $response;
    }

    /** A picture GuestFlow serves at a versioned address: a year in the cache only when GuestFlow says `immutable`; any other type is a 404. */
    private function relay_image(array $res, string $type, string $missingCode): WP_REST_Response
    {
        if (($res['type'] ?? '') !== $type) {
            $response = new WP_REST_Response(['error' => ['code' => $missingCode]], 404);
            $response->header('Cache-Control', 'no-store');
            return $response;
        }
        $immutable = strpos((string) ($res['cache'] ?? ''), 'immutable') !== false;
        return $this->relay_binary($res, $type, ['Cache-Control' => $immutable ? 'public, max-age=31536000, immutable' : 'no-store']);
    }
}
