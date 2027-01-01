import { useEffect, useState } from 'preact/hooks';
import {
    fetchPopularTitles,
    isHiddenCategory,
    PopularTitleMatcher,
    popularTitlesOverride,
    type HiddenContent,
    type PopularTitles,
} from '@iptvnator/shared/interfaces';
import { launch, tvLog } from '@iptvnator/tv/data-access';
import type { Kind, Media, ProviderClient } from '@iptvnator/tv/util';
import { hiddenOf } from './hidden-content';
import type { HomeRow } from './home-rows';
import { soon } from './launch-work';
import { newestRows } from './newest-rows';

/**
 * Mimet: what is popular on Rotten Tomatoes, one Home row of films and one
 * of series, as far as the source has them. The titles are looked for in the
 * list the TV gathers for its search, never in a download of their own, so
 * the rows wait until that list is there. Kept for the session.
 */
const START_DELAY_MS = 9000;
const RETRY_MS = 10000;
const ATTEMPTS = 30;
const ROW_SIZE = 10;
const MIN_ROW = 3;
const cache = new Map<string, HomeRow[]>();
/** Kept apart: a failed Rotten Tomatoes answer is asked again later. */
const newestCache = new Map<string, HomeRow[]>();
const NONE: HomeRow[] = [];

export async function popularRows(
    client: ProviderClient,
    hidden: HiddenContent,
    popular: PopularTitles,
    signal: AbortSignal
): Promise<HomeRow[]> {
    const rows: HomeRow[] = [];
    const kinds: [Kind, keyof PopularTitles, string][] = [
        ['movie', 'movies', "Rotten Tomatoes'ta popüler filmler"],
        ['series', 'series', "Rotten Tomatoes'ta popüler diziler"],
    ];
    for (const [kind, list, title] of kinds) {
        if (!popular[list].length || !client.eachTitle) continue;
        const matcher = new PopularTitleMatcher<Media>(popular[list]);
        await client.eachTitle(kind, signal, (name, year, media) =>
            matcher.visit(name, year, () => {
                const item = media();
                return item.category &&
                    isHiddenCategory(hidden, kind, item.category)
                    ? undefined
                    : item;
            })
        );
        const items = matcher.results(ROW_SIZE);
        if (items.length >= MIN_ROW)
            rows.push({ id: `popular:${kind}`, title, items });
    }
    return rows;
}

/** Rows that arrive above the focused card must not push it away. */
export function keepFocusInPlace(render: () => void) {
    const main = document.querySelector('main');
    const focused = document.activeElement;
    if (!main || !focused || !main.contains(focused)) return render();
    const top = focused.getBoundingClientRect().top;
    render();
    requestAnimationFrame(() => {
        // At the very top the new rows simply appear below.
        if (main.scrollTop > 0 && document.activeElement === focused)
            main.scrollTop += focused.getBoundingClientRect().top - top;
    });
}

/** Whether this week's rows are made, or cannot be (see the launch screen). */
export const popularRowsDone = (sourceId: string) => cache.has(sourceId);

export function usePopularRows(
    client: ProviderClient | undefined,
    sourceId: string,
    active: boolean
): HomeRow[] {
    const [, setRevision] = useState(0);
    useEffect(() => {
        if (!client?.eachTitle || !active || cache.has(sourceId)) return;
        let storage: Storage | null = null;
        try {
            storage = window.localStorage;
        } catch {
            /* no storage: the list is simply not kept */
        }
        // Automated browsers stay off the real service unless pointed at one.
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
            // Mimet: the newest titles first; they need no service at all.
            const hidden = hiddenOf(sourceId);
            const newest = newestCache.has(sourceId)
                ? NONE
                : await newestRows(client, hidden, abort.signal);
            if (abort.signal.aborted) return;
            if (newest.length) {
                newestCache.set(sourceId, newest);
                keepFocusInPlace(() => setRevision((n) => n + 1));
            }
            if (navigator.webdriver && !popularTitlesOverride(storage)) return;
            const popular = await fetchPopularTitles(
                (url) => fetch(url),
                storage
            );
            if (!popular || abort.signal.aborted) return;
            const rows = await popularRows(
                client,
                hidden,
                popular,
                abort.signal
            );
            if (abort.signal.aborted) return;
            cache.set(sourceId, rows);
            tvLog().info(
                'home',
                `Rotten Tomatoes: ${rows.map((r) => `${r.items.length} ${r.id}`).join(', ') || 'no popular title in the source'}`
            );
            keepFocusInPlace(() => setRevision((n) => n + 1));
        };
        timer = setTimeout(start, soon(START_DELAY_MS));
        return () => {
            clearTimeout(timer);
            abort.abort();
        };
    }, [client, sourceId, active]);
    const newest = newestCache.get(sourceId);
    const popular = cache.get(sourceId) ?? NONE;
    return newest ? newest.concat(popular) : popular;
}
