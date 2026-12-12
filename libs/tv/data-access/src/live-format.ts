/**
 * Live stream format choice for Xtream channels on webOS. Channels come as
 * HLS (.m3u8) and as MPEG-TS (.ts). Some webOS 4 TVs refuse a provider's
 * HLS while the same channel as .ts plays; after .ts worked once, the TV asks
 * for .ts first, and forgets that when a .ts channel never starts.
 */
export function pathOf(url: string) {
    try {
        return new URL(url).pathname;
    } catch {
        return '';
    }
}
/** The .ts form of an Xtream .m3u8 live address, or undefined. */
export function toTs(url: string) {
    try {
        const parsed = new URL(url);
        if (!/\.m3u8$/i.test(parsed.pathname)) return undefined;
        parsed.pathname = parsed.pathname.replace(/\.m3u8$/i, '.ts');
        return parsed.toString();
    } catch {
        return undefined;
    }
}
const LIVE_TS_KEY = 'mimet:live-ts';
export function rememberLiveTs() {
    try {
        localStorage.setItem(LIVE_TS_KEY, '1');
    } catch {
        // Without storage the fallback runs again next time.
    }
}
export function forgetLiveTs() {
    try {
        localStorage.removeItem(LIVE_TS_KEY);
    } catch {
        // Nothing stored.
    }
}
export function liveUrl(url: string) {
    try {
        if (localStorage.getItem(LIVE_TS_KEY) === '1') return toTs(url) ?? url;
    } catch {
        // Storage unavailable: keep the provider's format.
    }
    return url;
}

/** The stream's file type from its path, never the address itself. */
export function mediaType(url: string) {
    try {
        return (
            /\.([a-z0-9]{2,5})$/i
                .exec(new URL(url).pathname)?.[1]
                .toLowerCase() ?? 'no file type'
        );
    } catch {
        return 'unreadable address';
    }
}
