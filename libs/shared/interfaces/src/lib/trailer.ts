/**
 * Mimet: film and series trailers. The provider's own `youtube_trailer`
 * comes first (Xtream get_vod_info / get_series_info); without it TMDB's
 * videos of the title are asked. Plain ES2015, no DOM globals.
 */
const ID = /^[A-Za-z0-9_-]{11}$/;

/** The YouTube video id in an id, a watch/embed/short link, or nothing. */
export function youtubeId(value: unknown): string {
    const text = String(value == null ? '' : value).trim();
    if (!text) return '';
    if (ID.test(text)) return text;
    const match =
        /(?:youtu\.be\/|[?&]v=|\/embed\/|\/shorts\/|\/v\/)([A-Za-z0-9_-]{11})/.exec(
            text
        );
    return match ? match[1] : '';
}

/** The provider trailer of a details payload ({ info: {...} } or the info itself). */
export function providerTrailer(details: unknown): string {
    if (!details || typeof details !== 'object') return '';
    const raw = details as Record<string, unknown>;
    const info = (
        raw['info'] && typeof raw['info'] === 'object' ? raw['info'] : raw
    ) as Record<string, unknown>;
    return youtubeId(info['youtube_trailer'] || info['trailer']);
}

interface TmdbVideo {
    site?: string;
    type?: string;
    key?: string;
    official?: boolean;
    iso_639_1?: string;
}

/** Best trailer among TMDB videos: official trailer in the language first. */
export function pickTmdbTrailer(videos: unknown, language = 'tr'): string {
    const list = (
        videos && typeof videos === 'object'
            ? (videos as { results?: unknown }).results
            : undefined
    ) as TmdbVideo[] | undefined;
    if (!Array.isArray(list)) return '';
    const youtube = list.filter(
        (v) => v && v.site === 'YouTube' && ID.test(String(v.key || ''))
    );
    const score = (v: TmdbVideo) =>
        (v.type === 'Trailer' ? 4 : v.type === 'Teaser' ? 2 : 0) +
        (v.official ? 1 : 0) +
        (v.iso_639_1 === language ? 3 : 0);
    youtube.sort((a, b) => score(b) - score(a));
    return youtube.length ? String(youtube[0].key) : '';
}

export function youtubeWatchUrl(id: string): string {
    return `https://www.youtube.com/watch?v=${id}`;
}
