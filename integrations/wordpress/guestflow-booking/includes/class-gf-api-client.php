<?php
/**
 * Server-side HTTP client to the GuestFlow public API (`/public/v1`). The ONLY place the API key is
 * read and attached (as `Authorization: Bearer`). Relays bytes — it never interprets prices or
 * availability. The key is never logged or returned to the caller.
 *
 * Every method returns ['status' => int, 'body' => array]. Transport failures map to 503/502 with a
 * generic body so nothing leaks to the visitor.
 */

if (!defined('ABSPATH')) {
    exit;
}

final class GF_Api_Client
{
    private const TIMEOUT = 8;
    private static ?GF_Api_Client $instance = null;

    public static function instance(): GF_Api_Client
    {
        if (self::$instance === null) {
            self::$instance = new self();
        }
        return self::$instance;
    }

    public function get(string $path, array $query = []): array
    {
        return $this->request('GET', $path, ['query' => $query]);
    }

    public function post(string $path, array $body = []): array
    {
        return $this->request('POST', $path, ['body' => $body]);
    }

    /**
     * A GET whose answer is a file (the gift voucher PDF), not JSON: `body` is the raw bytes and
     * `type` the upstream content type. A refusal still comes back as the JSON error body.
     */
    public function get_raw(string $path, array $query = []): array
    {
        return $this->request('GET', $path, ['query' => $query, 'raw' => true]);
    }

    /**
     * The visitor's address: REMOTE_ADDR, unless it is a trusted reverse proxy — then the right-most
     * X-Forwarded-For entry that is not itself a trusted proxy (the left part of that header is
     * written by the client and cannot be believed).
     *
     * `$private_trusted` (specs/site/wordpress-plugin.md rule 14): a proxy on the local network or the
     * machine itself (private or loopback address) is trusted without being listed, as a reverse
     * proxy in front of WordPress almost always is. Only a proxy with a public address needs the list.
     */
    public static function visitor_ip(array $trusted, bool $private_trusted = false): string
    {
        $is_trusted = static function (string $ip) use ($trusted, $private_trusted): bool {
            return in_array($ip, $trusted, true) || ($private_trusted && self::is_local_ip($ip));
        };
        $remote = isset($_SERVER['REMOTE_ADDR']) ? trim((string) $_SERVER['REMOTE_ADDR']) : '';
        $forwarded = isset($_SERVER['HTTP_X_FORWARDED_FOR']) ? trim((string) $_SERVER['HTTP_X_FORWARDED_FOR']) : '';
        if ($remote === '' || $forwarded === '' || !$is_trusted($remote)) {
            return filter_var($remote, FILTER_VALIDATE_IP) !== false ? $remote : '';
        }
        $hops = array_values(array_filter(array_map('trim', explode(',', $forwarded)), static function ($hop) {
            return filter_var($hop, FILTER_VALIDATE_IP) !== false;
        }));
        foreach (array_reverse($hops) as $hop) {
            if (!$is_trusted($hop)) {
                return $hop;
            }
        }
        // Every hop is trusted: nothing in the header can be told apart from a forged hop (the
        // left-most one is whatever the client sent), so fall back to the proxy that reached us.
        return filter_var($remote, FILTER_VALIDATE_IP) !== false ? $remote : '';
    }

    /** A private (10/8, 172.16/12, 192.168/16, fc00::/7) or reserved (127/8, ::1, link-local…) address. */
    public static function is_local_ip(string $ip): bool
    {
        if (filter_var($ip, FILTER_VALIDATE_IP) === false) {
            return false;
        }
        return filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false;
    }

    private static function visitor_user_agent(): string
    {
        $ua = isset($_SERVER['HTTP_USER_AGENT']) ? (string) $_SERVER['HTTP_USER_AGENT'] : '';
        return substr(preg_replace('/[\r\n]+/', ' ', $ua), 0, 512);
    }

    private function request(string $method, string $path, array $opts = []): array
    {
        $settings = GF_Settings::instance();
        $base = $settings->get_base_url();
        $key = $settings->get_api_key();

        if ($base === '' || $key === '') {
            return ['status' => 503, 'body' => ['error' => ['code' => 'NOT_CONFIGURED', 'message' => __('Service de réservation indisponible.', 'guestflow-booking')]]];
        }

        $url = $base . '/public/v1' . $path;
        // Every upstream call says which language the page is being read in, so GuestFlow can send
        // back labels, option titles and refusals the visitor can read (specs/site/site-english-version.md
        // rule 22). It is additive: GuestFlow answers exactly as before when it is absent.
        $query = array_merge(['lang' => GF_Language::current()], (array) ($opts['query'] ?? []));
        $url = add_query_arg(array_map('rawurlencode', $query), $url);

        $args = [
            'method'    => $method,
            'timeout'   => self::TIMEOUT,
            // Default true (secure). Operators can turn this off for a trusted local/LAN GuestFlow
            // using a self-signed certificate (see GF_Settings::get_ssl_verify).
            'sslverify' => $settings->get_ssl_verify(),
            // The visitor behind this server-to-server call (specs/reservations/terms-acceptance-record.md §3.6):
            // GuestFlow records it with a CGV acceptance and counts its rate limits per visitor.
            'headers'   => [
                'Authorization'          => 'Bearer ' . $key,
                'Accept'                 => 'application/json',
                'X-GuestFlow-Plugin'     => GF_BOOKING_VERSION,
                'X-GuestFlow-Visitor-IP' => self::visitor_ip($settings->get_trusted_proxies(), $settings->trusts_local_proxies()),
                'X-GuestFlow-Visitor-UA' => self::visitor_user_agent(),
            ],
        ];
        if (isset($opts['body'])) {
            $args['headers']['Content-Type'] = 'application/json';
            // POST /quote and POST /booking-requests read `lang` from the body too; a body that
            // already carries one — the site forcing a language — wins over the page's.
            $body = (array) $opts['body'];
            if (!isset($body['lang'])) {
                $body['lang'] = GF_Language::current();
            }
            $args['body'] = wp_json_encode($body);
        }

        $response = wp_remote_request($url, $args);

        if (is_wp_error($response)) {
            // Transport error (DNS, timeout, refused). Do NOT include the WP_Error message verbatim.
            return ['status' => 502, 'body' => ['error' => ['code' => 'UPSTREAM_UNREACHABLE', 'message' => __('Service de réservation momentanément indisponible.', 'guestflow-booking')]]];
        }

        $status = (int) wp_remote_retrieve_response_code($response);
        $raw = wp_remote_retrieve_body($response);
        $type = strtolower((string) wp_remote_retrieve_header($response, 'content-type'));
        if (!empty($opts['raw']) && $status >= 200 && $status < 300) {
            foreach (['application/pdf', 'image/jpeg', 'image/png'] as $binary) {
                if (strpos($type, $binary) === 0) {
                    return ['status' => $status, 'body' => $raw, 'type' => $binary, 'cache' => (string) wp_remote_retrieve_header($response, 'cache-control')];
                }
            }
        }
        $body = json_decode($raw, true);
        if (!is_array($body)) {
            $body = ['error' => ['code' => 'BAD_UPSTREAM_RESPONSE', 'message' => __('Réponse inattendue du service.', 'guestflow-booking')]];
        }

        return ['status' => $status, 'body' => $body];
    }
}
