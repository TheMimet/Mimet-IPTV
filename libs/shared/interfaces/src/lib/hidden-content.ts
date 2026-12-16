/**
 * Mimet: categories and channels the viewer removed from the lists
 * (foreign languages, adult content, clutter). Kept per Xtream account and
 * shared through the watch sync as `hl:`/`hv:`/`hs:` (live, film, series
 * category) and `hc:` (live channel) keys without payload. Plain ES2015
 * without DOM globals (LG TV, desktop backend build).
 */
import type { WatchSyncStore } from './watch-sync';

export type HiddenKind = 'live' | 'movie' | 'series';

export interface HiddenContent {
    categories: Record<HiddenKind, string[]>;
    channels: string[];
}

const ID = /^[A-Za-z0-9_.:-]{1,64}$/;
const LIMIT = 2000;

export function emptyHidden(): HiddenContent {
    return { categories: { live: [], movie: [], series: [] }, channels: [] };
}

function ids(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    const seen: Record<string, true> = {};
    for (const item of value) {
        const id = String(item ?? '');
        if (!ID.test(id) || seen[id]) continue;
        seen[id] = true;
        out.push(id);
    }
    return out.slice(0, LIMIT);
}

export function parseHidden(value: unknown): HiddenContent {
    const raw = (value && typeof value === 'object' ? value : {}) as Record<
        string,
        unknown
    >;
    const categories = (
        raw['categories'] && typeof raw['categories'] === 'object'
            ? raw['categories']
            : {}
    ) as Record<string, unknown>;
    return {
        categories: {
            live: ids(categories['live']),
            movie: ids(categories['movie']),
            series: ids(categories['series']),
        },
        channels: ids(raw['channels']),
    };
}

export function hiddenStoreKey(scope: string): string {
    return `mimet:hidden:${scope}`;
}

export function readHidden(
    store: WatchSyncStore | undefined,
    scope: string
): HiddenContent {
    try {
        return parseHidden(
            JSON.parse((store && store.getItem(hiddenStoreKey(scope))) || '{}')
        );
    } catch {
        return emptyHidden();
    }
}

export function writeHidden(
    store: WatchSyncStore | undefined,
    scope: string,
    hidden: HiddenContent
): boolean {
    if (!store) return false;
    try {
        store.setItem(hiddenStoreKey(scope), JSON.stringify(hidden));
        return true;
    } catch {
        return false;
    }
}

export function isHiddenCategory(
    hidden: HiddenContent,
    kind: string,
    id: unknown
): boolean {
    const list =
        kind === 'live' || kind === 'movie' || kind === 'series'
            ? hidden.categories[kind]
            : [];
    return list.indexOf(String(id ?? '')) >= 0;
}

export function isHiddenChannel(hidden: HiddenContent, id: unknown): boolean {
    return hidden.channels.indexOf(String(id ?? '')) >= 0;
}

/** A copy with the category hidden (`hide`) or shown again. */
export function withHiddenCategory(
    hidden: HiddenContent,
    kind: HiddenKind,
    id: string,
    hide: boolean
): HiddenContent {
    const rest = hidden.categories[kind].filter((value) => value !== id);
    return {
        categories: {
            ...hidden.categories,
            [kind]: hide && ID.test(id) ? rest.concat([id]) : rest,
        },
        channels: hidden.channels.slice(),
    };
}

export function withHiddenChannel(
    hidden: HiddenContent,
    id: string,
    hide: boolean
): HiddenContent {
    const rest = hidden.channels.filter((value) => value !== id);
    return {
        categories: {
            live: hidden.categories.live.slice(),
            movie: hidden.categories.movie.slice(),
            series: hidden.categories.series.slice(),
        },
        channels: hide && ID.test(id) ? rest.concat([id]) : rest,
    };
}

export function hiddenCount(hidden: HiddenContent): number {
    return (
        hidden.categories.live.length +
        hidden.categories.movie.length +
        hidden.categories.series.length +
        hidden.channels.length
    );
}

const LETTER: Record<HiddenKind, string> = {
    live: 'l',
    movie: 'v',
    series: 's',
};

/** Sync keys of everything hidden. */
export function hiddenSyncKeys(hidden: HiddenContent): string[] {
    const out: string[] = [];
    (['live', 'movie', 'series'] as HiddenKind[]).forEach((kind) =>
        hidden.categories[kind].forEach((id) =>
            out.push(`h${LETTER[kind]}:${id}`)
        )
    );
    hidden.channels.forEach((id) => out.push(`hc:${id}`));
    return out;
}

export function parseHiddenSyncKey(
    key: string
):
    | { type: 'category'; kind: HiddenKind; id: string }
    | { type: 'channel'; id: string }
    | null {
    const match = /^h([lvsc]):([A-Za-z0-9_.:-]{1,64})$/.exec(String(key || ''));
    if (!match) return null;
    if (match[1] === 'c') return { type: 'channel', id: match[2] };
    const kind: HiddenKind =
        match[1] === 'l' ? 'live' : match[1] === 'v' ? 'movie' : 'series';
    return { type: 'category', kind, id: match[2] };
}

/** Takes over what another device hid or showed again. */
export function applyHiddenEntries(
    hidden: HiddenContent,
    entries: { key: string; watched: boolean }[]
): HiddenContent {
    let next = hidden;
    for (const entry of entries) {
        const parsed = parseHiddenSyncKey(entry.key);
        if (!parsed) continue;
        next =
            parsed.type === 'channel'
                ? withHiddenChannel(next, parsed.id, entry.watched)
                : withHiddenCategory(
                      next,
                      parsed.kind,
                      parsed.id,
                      entry.watched
                  );
    }
    return next;
}
