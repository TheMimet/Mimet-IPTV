import { useEffect, useRef } from 'preact/hooks';
import {
    mediaTitle,
    text,
    type Media,
    type UserData,
} from '@iptvnator/tv/util';
import type { TvModel } from './use-tv';

/**
 * Mimet: a film or episode another device played can arrive without its
 * name, when that device did not know it either. Home then showed a card
 * with no name and no poster. The provider is asked for both, once.
 */
const START_MS = 4_000;
const MOST = 12;

export const isNameless = (item: Media) =>
    (item.kind === 'movie' || item.kind === 'episode') &&
    !!item.providerId &&
    !mediaTitle(item).trim();

/** Name and artwork in a get_vod_info or get_series_info answer. */
export function namedFrom(item: Media, answer: Media): Media | undefined {
    const details = (answer.raw?.['details'] ?? {}) as Record<string, unknown>;
    const info = (details['info'] ?? {}) as Record<string, unknown>;
    const data = (details['movie_data'] ?? {}) as Record<string, unknown>;
    const name = (text(data['name']) || text(info['name'])).trim();
    if (!name) return undefined;
    const found = {
        ...item,
        poster: item.poster || answer.poster,
        backdrop: item.backdrop || answer.backdrop,
    };
    if (item.kind === 'episode') return { ...found, seriesTitle: name };
    const ext = text(data['container_extension']);
    return {
        ...found,
        title: name,
        raw: ext ? { ...item.raw, container_extension: ext } : item.raw,
    };
}

export function withNames(data: UserData, named: Record<string, Media>) {
    const fill = (item: Media) =>
        named[item.id] && isNameless(item) ? named[item.id] : item;
    const positions: UserData['positions'] = {};
    Object.keys(data.positions).forEach((id) => {
        const p = data.positions[id];
        positions[id] = named[id] ? { ...p, item: fill(p.item) } : p;
    });
    return {
        ...data,
        positions,
        history: data.history.map((p) => {
            const item = fill(p.item);
            return item === p.item ? p : { ...p, item };
        }),
    };
}

export function useMissingTitles(tv: TvModel) {
    const asked = useRef<Record<string, true>>({});
    const client = tv.guideClient;
    const wanted = tv.data.history
        .map((p) => p.item)
        .filter(
            (item) =>
                item.sourceId === tv.data.activeId &&
                isNameless(item) &&
                !asked.current[item.id]
        )
        .slice(0, MOST);
    useEffect(() => {
        if (!client || !wanted.length || tv.playing) return;
        const abort = new AbortController();
        const timer = setTimeout(async () => {
            const named: Record<string, Media> = {};
            for (const item of wanted) {
                if (abort.signal.aborted) return;
                asked.current[item.id] = true;
                const series =
                    item.kind === 'episode' ? seriesId(item) : undefined;
                if (item.kind === 'episode' && !series) continue;
                const answer = await client
                    .details(
                        series
                            ? { ...item, kind: 'series', providerId: series }
                            : item,
                        abort.signal
                    )
                    .catch(() => undefined);
                const found = answer && namedFrom(item, answer);
                if (found) named[item.id] = found;
            }
            if (Object.keys(named).length)
                await tv
                    .update((data) => withNames(data, named))
                    .catch(() => undefined);
        }, START_MS);
        return () => {
            clearTimeout(timer);
            abort.abort();
        };
    }, [client, !!tv.playing, wanted.map((item) => item.id).join('\n')]);
}

/** Episode identity: [source, provider, 'episode', 'series:season:episode']. */
function seriesId(item: Media): string | undefined {
    try {
        const parts = JSON.parse(item.id) as unknown[];
        return String(parts[3]).split(':')[0] || undefined;
    } catch {
        return undefined;
    }
}
