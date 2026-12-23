import {
    markWishesChecked,
    nextSeason,
    parseWishSeason,
    readWishes,
    removeWish,
    takeNewFinds,
    titleWishes,
    wishesDue,
    WishTitleMatcher,
    addWish,
    type Wish,
    type WishCandidate,
    type WishFound,
} from '@iptvnator/shared/interfaces';
import { tvLog } from '@iptvnator/tv/data-access';
import {
    tvMediaFor,
    type Media,
    type ProviderClient,
    type Source,
} from '@iptvnator/tv/util';

/**
 * Mimet "Gelince haber ver" on the TV: the list of awaited films, series and
 * seasons, and the look for them in the source's own titles. The titles are
 * the ones the search keeps, so no list is downloaded for this.
 */
const listeners: (() => void)[] = [];

export function onWishesChange(listener: () => void) {
    listeners.push(listener);
    return () => {
        const index = listeners.indexOf(listener);
        if (index >= 0) listeners.splice(index, 1);
    };
}
export function wishesChanged() {
    listeners.slice().forEach((listener) => listener());
}

export const tvWishes = (): Wish[] => readWishes(window.localStorage);

export function saveWish(wish: Wish): boolean {
    const saved = addWish(window.localStorage, wish);
    if (saved) {
        // Look again soon: the source may already have it.
        markWishesChecked(window.localStorage, 0);
        wishesChanged();
    }
    return saved;
}

export function dropWish(key: string) {
    removeWish(window.localStorage, key);
    wishesChanged();
}

export const tvWishesDue = (now: number): boolean =>
    wishesDue(window.localStorage, now);

/** Looks the whole list up in the source; the result is what is new. */
export async function checkWishes(
    client: ProviderClient,
    source: Source,
    signal: AbortSignal,
    now = Date.now()
): Promise<{ wish: Wish; found: WishFound }[]> {
    const wishes = tvWishes();
    const finds: Record<string, WishCandidate> = {};
    for (const kind of ['movie', 'series'] as const) {
        const wanted = titleWishes(wishes, kind);
        if (!wanted.length || !client.eachTitle) continue;
        const matcher = new WishTitleMatcher(wanted);
        await client.eachTitle(kind, signal, (title, year, media) =>
            matcher.visit(title, year, () => {
                const item = media();
                return {
                    id: item.providerId,
                    category: item.category,
                    title: item.title,
                };
            })
        );
        Object.assign(finds, matcher.results());
    }
    for (const wish of wishes) {
        const season = parseWishSeason(wish.key);
        if (!season || signal.aborted) continue;
        const series = tvMediaFor(source, {
            kind: 'series',
            id: season.seriesId,
            title: wish.titles[0],
            poster: wish.poster,
        });
        if (!series) continue;
        try {
            const episodes = await client.episodes(series, signal);
            if (episodes.some((e) => (e.season ?? 1) >= season.season))
                finds[wish.key] = {
                    id: season.seriesId,
                    title: wish.titles[0],
                };
        } catch {
            // Asked again at the next look.
        }
    }
    if (signal.aborted) return [];
    markWishesChecked(window.localStorage, now);
    const news = takeNewFinds(window.localStorage, finds, now);
    tvLog().info(
        'wishes',
        `${wishes.length} awaited, ${Object.keys(finds).length} in the source, ${news.length} new`
    );
    return news;
}

/** The film or series a wish turned into. */
export function wishMedia(
    source: Source | undefined,
    wish: Wish,
    found: WishFound
): Media | undefined {
    return source
        ? tvMediaFor(source, {
              kind: wish.kind,
              id: found.id,
              title: found.title,
              poster: wish.poster,
          })
        : undefined;
}

/** The season after the ones listed, for the series page's button. */
export function awaitedSeason(episodes: Media[]): number {
    return nextSeason(episodes.map((e) => e.season ?? 1));
}
