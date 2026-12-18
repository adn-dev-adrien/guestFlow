<?php
/**
 * Transient cache for the read proxy routes (specs/site/wordpress-plugin.md §3 rule 5). Keyed by
 * path + query so concurrent block instances on a page share one upstream call within the TTL.
 * Also keeps a copy with no expiry for the stale-while-error grace window (Q3).
 */

if (!defined('ABSPATH')) {
    exit;
}

final class GF_Cache
{
    private const PREFIX = 'gf_cache_';
    private const STALE_PREFIX = 'gf_stale_';
    private const STALE_TTL = HOUR_IN_SECONDS; // bounded grace window for stale-while-error

    /**
     * The cache key for one upstream call.
     *
     * The LANGUAGE is part of the key, and this is not a detail: since the plugin started sending
     * `lang` upstream, the same path answers different labels, option titles and refusals per
     * language. Without it here, whichever visitor arrived first would decide what every later one
     * reads — a French drawer served to an English reader, cached for ten minutes
     * (specs/site/site-english-version.md rule 22).
     */
    public static function key(string $path, array $query = []): string
    {
        ksort($query);
        $lang = class_exists('GF_Language') ? GF_Language::current() : 'fr';
        return self::PREFIX . md5($lang . '|' . $path . '?' . http_build_query($query));
    }

    /**
     * A read-through of one upstream GET: the fresh copy, else GuestFlow's answer (kept for `$ttl`), else the last good copy
     * when GuestFlow fails. `source` says which (`cache`, `live`, `stale`, `error`); `body` is null on `error`, where `res` is GuestFlow's failed answer.
     */
    public static function remember(string $path, array $query, int $ttl): array
    {
        $key = self::key($path, $query);
        $cached = self::get($key);
        if ($cached !== false) {
            return ['source' => 'cache', 'body' => $cached, 'status' => 200];
        }
        $res = GF_Api_Client::instance()->get($path, $query);
        if ($res['status'] >= 200 && $res['status'] < 300) {
            self::set($key, $res['body'], $ttl);
            return ['source' => 'live', 'body' => $res['body'], 'status' => $res['status']];
        }
        $stale = self::get_stale($key);
        if ($stale !== false) {
            return ['source' => 'stale', 'body' => $stale, 'status' => 200];
        }
        return ['source' => 'error', 'body' => null, 'status' => $res['status'], 'res' => $res];
    }

    /** Fresh cached value, or false on miss. */
    public static function get(string $key)
    {
        return get_transient($key);
    }

    public static function set(string $key, $value, int $ttl): void
    {
        if ($ttl > 0) {
            set_transient($key, $value, $ttl);
        }
        // Mirror to a longer-lived stale copy used only if the upstream later fails.
        set_transient(self::stale_key($key), $value, self::STALE_TTL);
    }

    /** Last known value within the stale grace window, or false. */
    public static function get_stale(string $key)
    {
        return get_transient(self::stale_key($key));
    }

    private static function stale_key(string $key): string
    {
        return self::STALE_PREFIX . substr($key, strlen(self::PREFIX));
    }
}
