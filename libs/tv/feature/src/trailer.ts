import { pickTmdbTrailer, providerTrailer } from '@iptvnator/shared/interfaces';
import { TmdbApiClient, toTmdbLanguage } from '@iptvnator/shared/tmdb';
import { lunaCall, tvLog } from '@iptvnator/tv/data-access';
import type { Media, UserData } from '@iptvnator/tv/util';

/**
 * Mimet: "▶ Fragman" opens the trailer in the TV's YouTube app (webOS
 * application manager). The provider's link comes first, TMDB's second.
 */
const YOUTUBE_APP = 'youtube.leanback.v4';


async function trailerId(
    item: Media,
    tmdb: UserData['tmdb'],
    signal: AbortSignal
): Promise<string> {
    const own = providerTrailer(item.raw?.details) || providerTrailer(item.raw);
    if (own) return own;
    const id = item.metadata?.tmdbId;
    if (!id || !tmdb.enabled || !tmdb.apiKey.trim()) return '';
    const videos = await new TmdbApiClient(signal).getVideos(
        item.kind === 'movie' ? 'movie' : 'tv',
        id,
        toTmdbLanguage(tmdb.language || 'tr'),
        tmdb.apiKey.trim()
    );
    return pickTmdbTrailer(videos, 'tr');
}

/** Answers an error message for the viewer, or '' when YouTube opened. */
export async function openTrailer(
    item: Media,
    tmdb: UserData['tmdb']
): Promise<string> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 8000);
    try {
        const id = await trailerId(item, tmdb, abort.signal);
        if (!id) return 'Bu yapım için fragman bulunamadı.';
        const reply = await lunaCall(
            'luna://com.webos.applicationManager/launch',
            {
                id: YOUTUBE_APP,
                params: { contentTarget: `https://www.youtube.com/tv?v=${id}` },
            },
            abort.signal,
            5000
        );
        if (reply && reply['returnValue'] === true) {
            tvLog().info('trailer', 'Opened in YouTube');
            return '';
        }
        tvLog().warn('trailer', 'YouTube did not open');
        return 'YouTube uygulaması açılamadı. TV’de YouTube yüklü mü?';
    } catch {
        return 'Fragman aranırken bağlantı kurulamadı.';
    } finally {
        clearTimeout(timer);
    }
}
