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
    const saveRef = useRef(tv.saveSource);
    saveRef.current = tv.saveSource;
    useEffect(() => {
        const scope = window as unknown as {
            PalmSystem?: { launchParams?: string };
        };
        pending.current = launchSource(scope.PalmSystem?.launchParams ?? '');
        const relaunch = (event: Event) => {
            const source = launchSource(
                (event as CustomEvent).detail ??
                    scope.PalmSystem?.launchParams ??
                    ''
            );
            if (source) void saveRef.current(source, '');
        };
        document.addEventListener('webOSRelaunch', relaunch);
        return () => document.removeEventListener('webOSRelaunch', relaunch);
    }, []);
    useEffect(() => {
        if (!tv.storageReady || !pending.current) return;
        const source = pending.current;
        pending.current = null;
        void tv.saveSource(source, '');
    }, [tv.storageReady]);
}
