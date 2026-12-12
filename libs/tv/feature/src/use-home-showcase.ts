import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Media, ProviderClient } from '@iptvnator/tv/util';
import type { HomeRow } from './home-rows';

const ROTATE_MS = 10_000;
const PREVIEW_DELAY_MS = 450;
const watchable = (item: Media) =>
    item.kind === 'movie' || item.kind === 'series';

/** Provider details add the backdrop and plot a catalog row lacks. */
function useProviderDetails(
    client: ProviderClient | undefined,
    item: Media | undefined
) {
    const cache = useRef(new Map<string, Media>());
    const merged = useRef(new Map<string, Media>());
    const [, setRevision] = useState(0);
    useEffect(() => {
        if (!client || !item || item.backdrop || cache.current.has(item.id))
            return;
        const controller = new AbortController();
        client
            .details(item, controller.signal)
            .then((detail) => {
                cache.current.set(item.id, detail);
                if (!controller.signal.aborted) setRevision((n) => n + 1);
            })
            .catch(() => undefined);
        return () => controller.abort();
    }, [client, item?.id]);
    if (!item) return undefined;
    const detail = cache.current.get(item.id);
    if (!detail) return item;
    // The same object on every render: metadata lookups key on identity, and
    // a fresh copy each time made them run in an endless loop that froze the
    // TV (v0.27.3 to v0.27.6).
    const key = `${item.id}\n${item.backdrop ?? ''}`;
    const kept = merged.current.get(key);
    if (kept) return kept;
    const value = {
        ...item,
        backdrop: item.backdrop || detail.backdrop,
        description: item.description || detail.description,
        year: item.year || detail.year,
    };
    merged.current.set(key, value);
    return value;
}

/**
 * The Home showcase: the focused title after a short pause, otherwise a
 * featured title that changes every ten seconds. `surprise` picks a random film or series for "Ne izlesem?".
 */
export function useHomeShowcase(
    client: ProviderClient | undefined,
    onHome: boolean,
    rows: HomeRow[],
    home: Media[]
) {
    const [preview, setPreview] = useState<Media>();
    const timer = useRef<ReturnType<typeof setTimeout>>();
    const [slide, setSlide] = useState(0);
    useEffect(() => {
        if (onHome) return;
        clearTimeout(timer.current);
        setPreview(undefined);
    }, [onHome]);
    useEffect(() => () => clearTimeout(timer.current), []);
    const featured = useMemo(() => {
        const seen = new Set<string>();
        return [...(rows[0]?.items ?? []), ...home]
            .filter(watchable)
            .filter((item) => !seen.has(item.id) && !!seen.add(item.id))
            .slice(0, 6);
    }, [rows, home]);
    // Featured titles lead even when something is in progress: that has its
    // own "İzlemeye devam et" row right below, as on streaming apps.
    const rotating = onHome && !preview && featured.length > 1;
    useEffect(() => {
        if (!rotating) return;
        const id = setInterval(
            () => setSlide((n) => (n + 1) % featured.length),
            ROTATE_MS
        );
        return () => clearInterval(id);
    }, [rotating, featured.length]);
    const base =
        preview ??
        (featured.length ? featured[slide % featured.length] : undefined);
    const item = useProviderDetails(client, onHome ? base : undefined);
    return {
        /** Replaces the Home feature while set. */
        item,
        focus: (next: Media) => {
            clearTimeout(timer.current);
            if (!watchable(next)) return;
            timer.current = setTimeout(
                () => setPreview(next),
                PREVIEW_DELAY_MS
            );
        },
        /**
         * A random film or series from the rows, or else from a random page
         * of the film list. Titles in progress are left out: those already
         * have their own button.
         */
        surprise: async (
            inProgress: string[],
            signal: AbortSignal
        ): Promise<Media | undefined> => {
            const skip = new Set(inProgress);
            const pick = (items: Media[]) => {
                const pool = items.filter(
                    (item) => watchable(item) && !skip.has(item.id)
                );
                return pool[Math.floor(Math.random() * pool.length)];
            };
            const fromRows = pick(
                rows
                    .reduce<Media[]>((all, row) => all.concat(row.items), [])
                    .concat(home)
            );
            if (fromRows || !client?.capabilities.movies) return fromRows;
            const first = await client.catalog('movie', '', 0, '', signal);
            const pages = Math.ceil(first.total / 60);
            const page = Math.floor(Math.random() * pages);
            if (page === 0) return pick(first.items);
            return pick(
                (await client.catalog('movie', '', page, '', signal)).items
            );
        },
    };
}
