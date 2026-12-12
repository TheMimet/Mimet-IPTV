import { httpUrl, type Source } from '@iptvnator/tv/util';
import { useEffect, useRef } from 'preact/hooks';
import type { TvModel } from './use-tv';

/**
 * Mimet: a source sent from a phone, so nothing has to be typed with the
 * remote. The app reads it from its webOS launch parameters, e.g.
 *
 *   ares-launch -d tv com.mimet.iptv -p '{"xtream":{"name":"IPTV",
 *     "url":"http://host:8080","username":"u","password":"p"}}'
 *
 * An M3U playlist uses {"m3u":{"name":"…","url":"…"}}. A get.php link with
 * username and password is turned into an Xtream source.
 */
export function launchSource(params: unknown): Source | null {
    const value =
        typeof params === 'string' ? safeJson(params) : (params as unknown);
    if (!value || typeof value !== 'object') return null;
    const record = value as Record<string, unknown>;
    const xtream = record['xtream'] as Record<string, unknown> | undefined;
    const m3u = record['m3u'] as Record<string, unknown> | undefined;
    const id = `tv-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try {
        if (xtream && typeof xtream === 'object') {
            const username = text(xtream['username']);
            const password = text(xtream['password']);
            const url = text(xtream['url']);
            if (!url || !username || !password) return null;
            return {
                id,
                name: text(xtream['name']) || 'IPTV',
                provider: 'xtream',
                url: httpUrl(url.replace(/\/+$/, '')),
                username,
                password,
            };
        }
        if (m3u && typeof m3u === 'object') {
            const url = text(m3u['url']);
            if (!url) return null;
            const fromGetPhp = xtreamFromGetPhp(url);
            if (fromGetPhp)
                return { id, name: text(m3u['name']) || 'IPTV', ...fromGetPhp };
            return {
                id,
                name: text(m3u['name']) || 'IPTV',
                provider: 'm3u',
                url: httpUrl(url),
            };
        }
    } catch {
        return null;
    }
    return null;
}

/** A TMDB key sent the same way: {"tmdb":"KEY"}, alone or with a source. */
export function launchTmdbKey(params: unknown): string | null {
    const value =
        typeof params === 'string' ? safeJson(params) : (params as unknown);
    if (!value || typeof value !== 'object') return null;
    return text((value as Record<string, unknown>)['tmdb']) || null;
}

/**
 * `{"start":"settings"}` opens Settings instead of Home and skips the launch
 * screen, so Diagnostics can be read when Home has trouble on the TV.
 */
export function launchStartsInSettings(params: unknown): boolean {
    const value =
        typeof params === 'string' ? safeJson(params) : (params as unknown);
    if (!value || typeof value !== 'object') return false;
    return (value as Record<string, unknown>)['start'] === 'settings';
}

/** The launch parameters the TV started the app with, or an empty string. */
export function currentLaunchParams(): string {
    const scope = window as unknown as {
        PalmSystem?: { launchParams?: string };
    };
    return scope.PalmSystem?.launchParams ?? '';
}

function xtreamFromGetPhp(
    link: string
): Pick<Source, 'provider' | 'url' | 'username' | 'password'> | null {
    const match = /^(https?:\/\/[^/?#]+)\/get\.php\?(.*)$/i.exec(link);
    if (!match) return null;
    const query: Record<string, string> = {};
    for (const part of match[2].split('&')) {
        const [key, raw = ''] = part.split('=');
        query[decodeURIComponent(key)] = decodeURIComponent(raw);
    }
    if (!query['username'] || !query['password']) return null;
    return {
        provider: 'xtream',
        url: httpUrl(match[1]),
        username: query['username'],
        password: query['password'],
    };
}

function text(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function safeJson(raw: string): unknown {
    try {
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

/** Saves a source passed at launch or relaunch, once storage has loaded. */
export function useLaunchSource(tv: TvModel): void {
    const pending = useRef<Source | null>(null);
    const pendingKey = useRef<string | null>(null);
    const saveRef = useRef(tv.saveSource);
    saveRef.current = tv.saveSource;
    const updateRef = useRef(tv.update);
    updateRef.current = tv.update;
    const saveKey = (key: string) =>
        void updateRef
            .current((data) => ({
                ...data,
                tmdb: { enabled: true, apiKey: key, language: 'tr' },
            }))
            .catch(() => undefined);
    useEffect(() => {
        const scope = window as unknown as {
            PalmSystem?: { launchParams?: string };
        };
        const params = scope.PalmSystem?.launchParams ?? '';
        pending.current = launchSource(params);
        pendingKey.current = launchTmdbKey(params);
        const relaunch = (event: Event) => {
            const detail =
                (event as CustomEvent).detail ??
                scope.PalmSystem?.launchParams ??
                '';
            const source = launchSource(detail);
            if (source) void saveRef.current(source, '');
            const key = launchTmdbKey(detail);
            if (key) saveKey(key);
        };
        document.addEventListener('webOSRelaunch', relaunch);
        return () => document.removeEventListener('webOSRelaunch', relaunch);
    }, []);
    const navigateRef = useRef(tv.navigate);
    navigateRef.current = tv.navigate;
    useEffect(() => {
        if (!tv.storageReady) return;
        if (launchStartsInSettings(currentLaunchParams()))
            // After the app's own first focus on Home.
            setTimeout(() => navigateRef.current('settings'), 0);
        const key = pendingKey.current;
        pendingKey.current = null;
        if (key) saveKey(key);
        if (!pending.current) return;
        const source = pending.current;
        pending.current = null;
        void tv.saveSource(source, '');
    }, [tv.storageReady]);
}
