import { useEffect, useRef, useState } from 'preact/hooks';
import {
    forYouRow,
    forYouSource,
    forYouWeek,
    isHiddenCategory,
    onSharedValue,
    SYNC_SETTING_FOR_YOU,
    FOR_YOU_MIN,
    watchSyncAccount,
    type HiddenContent,
} from '@iptvnator/shared/interfaces';
import {
    forYouCandidates,
    TmdbApiClient,
    toTmdbLanguage,
    type ForYouSeed,
} from '@iptvnator/shared/tmdb';
import { launch, tvLog } from '@iptvnator/tv/data-access';
import type {
    Kind,
    Media,
    Progress,
    ProviderClient,
    UserData,
} from '@iptvnator/tv/util';
import { hiddenOf } from './hidden-content';
import type { HomeRow } from './home-rows';
import { soon } from './launch-work';
import { keepFocusInPlace } from './use-popular-rows';

/**
 * Mimet "Bu hafta senin için": ten titles a week after what was watched
 * lately, the same on every device. Like the popular rows it only looks
 * through the list the TV gathers for its search, and starts after them.
 */
const START_DELAY_MS = 20000;
const RETRY_MS = 10000;
const ATTEMPTS = 30;
const cache = new Map<string, { week: string; row: HomeRow | null }>();
/** Another device's list replaces the row the next time Home opens. */
onSharedValue((key) => {
    if (key !== SYNC_SETTING_FOR_YOU) return;
    cache.forEach((kept) => (kept.week = ''));
});

/** What was watched, newest first, as TMDB can look it up. */
export function forYouHistory(history: Progress[]): ForYouSeed[] {
    const seeds: ForYouSeed[] = [];
    for (const { item } of history) {
        if (item.kind === 'movie')
            seeds.push({
                kind: 'movie',
                title: item.title,
                year: item.year,
                tmdbId: item.metadata?.tmdbId,
            });
        else if (item.kind === 'series' || item.seriesTitle)
            seeds.push({
                kind: 'series',
                title: item.seriesTitle || item.title,
                year: item.seriesYear || item.year,
                tmdbId: item.parentSeries?.metadata?.tmdbId,
            });
    }
    return seeds;
}

export async function loadForYou(
    client: ProviderClient,
    hidden: HiddenContent,
    data: Pick<UserData, 'tmdb' | 'history' | 'sources' | 'activeId'>,
    storage: Storage | undefined,
    signal: AbortSignal
): Promise<HomeRow | null> {
    const { tmdb, activeId } = data;
    const source = data.sources.find((s) => s.id === activeId);
    const history = data.history.filter((p) => p.item.sourceId === activeId);
    const found = await forYouRow<Media>(storage, Date.now(), {
        tag: forYouSource(
            source
                ? watchSyncAccount(source.url, source.username, source.password)
                : null
        ),
        place: (item) => ({
            id: item.providerId,
            category: item.category || '',
        }),
        read: (kind, visit) =>
            client.eachTitle!(kind, signal, (name, year, media) =>
                visit(name, year, () => {
                    const item = media();
                    return item.category &&
                        isHiddenCategory(hidden, kind, item.category)
                        ? undefined
                        : item;
                })
            ),
        candidates: () =>
            forYouCandidates(
                new TmdbApiClient(signal),
                forYouHistory(history),
                toTmdbLanguage(tmdb.language || 'tr'),
                tmdb.apiKey.trim()
            ),
    });
    return found.length >= FOR_YOU_MIN
        ? {
              id: 'for-you',
              title: 'Bu hafta senin için',
              items: found.map((match) => match.item),
          }
        : null;
}

export function useForYou(
    client: ProviderClient | undefined,
    active: boolean,
    data: UserData
): HomeRow | undefined {
    const { tmdb, activeId: sourceId } = data;
    const [, setRevision] = useState(0);
    const on = active && tmdb.enabled && !!tmdb.apiKey.trim();
    const latest = useRef(data);
    latest.current = data;
    useEffect(() => {
        const week = forYouWeek(Date.now());
        if (!client?.eachTitle || !on || cache.get(sourceId)?.week === week)
            return;
        let storage: Storage | undefined;
        try {
            storage = window.localStorage;
        } catch {
            /* no storage: made again at every start */
        }
        const abort = new AbortController();
        const ready = (kind: Kind) => client.titlesReady?.(kind) !== false;
        let attempts = 0;
        let timer: ReturnType<typeof setTimeout>;
        // Leaving Home cancels the work, which then rejects: never unhandled.
        const start = () => void run().catch(() => undefined);
        const run = async () => {
            if (!ready('movie') || !ready('series')) {
                if (launch.loading || ++attempts < ATTEMPTS)
                    timer = setTimeout(start, soon(RETRY_MS));
                return;
            }
            const row = await loadForYou(
                client,
                hiddenOf(sourceId),
                latest.current,
                storage,
                abort.signal
            );
            if (abort.signal.aborted) return;
            cache.set(sourceId, { week, row });
            tvLog().info(
                'home',
                row
                    ? `Weekly list: ${row.items.length} title(s)`
                    : 'Weekly list: nothing found in the source'
            );
            if (row) keepFocusInPlace(() => setRevision((n) => n + 1));
        };
        timer = setTimeout(start, soon(START_DELAY_MS));
        return () => {
            clearTimeout(timer);
            abort.abort();
        };
    }, [client, sourceId, on, tmdb.apiKey]);
    return (on && cache.get(sourceId)?.row) || undefined;
}
