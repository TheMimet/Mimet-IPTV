import { effect, untracked } from '@angular/core';
import type { Router } from '@angular/router';
import type {
    FollowedSeries,
    MimetNewEpisodesService,
} from '@iptvnator/workspace/dashboard/data-access';
import type { CinemaCard } from './cinema/cinema-card.model';

type RowItem = { type: string; xtream_id: string | number };

/** Each series of the rows once, with the page a notification opens. */
export function followedSeries(
    router: Pick<Router, 'createUrlTree' | 'serializeUrl'>,
    rows: readonly (readonly [readonly RowItem[], readonly CinemaCard[]])[]
): FollowedSeries[] {
    const pages = new Map<string, FollowedSeries>();
    for (const [items, cards] of rows)
        items.forEach((item, index) => {
            const id = String(item.xtream_id);
            const card = cards[index];
            if (item.type !== 'series' || !card || pages.has(id)) return;
            const open = router.serializeUrl(router.createUrlTree(card.link));
            pages.set(id, { id, name: card.title, open });
        });
    return [...pages.values()];
}

/** Filters rows down to wanted series; one shown in an earlier row is left out. */
export function pickSeriesOnce(wanted: (id: string) => boolean) {
    const seen = new Set<string>();
    return <T extends RowItem>(items: readonly T[]): T[] =>
        items.filter((item) => {
            const id = String(item.xtream_id);
            if (item.type !== 'series' || seen.has(id)) return false;
            seen.add(id);
            return wanted(id);
        });
}

/** Checks the series of the rows for new episodes whenever they change. */
export function watchFollowedSeries(
    episodes: MimetNewEpisodesService,
    sourceId: () => string | null,
    items: () => readonly RowItem[],
    followed: () => readonly FollowedSeries[]
): void {
    let checked = '';
    effect(() => {
        const id = sourceId();
        const series = items()
            .filter((item) => item.type === 'series')
            .map((item) => String(item.xtream_id));
        const key = `${id}|${series.join(',')}`;
        if (key === checked) return;
        checked = key;
        untracked(() => {
            episodes.check(id, series);
            void episodes.follow(id, followed()).catch(() => undefined);
        });
    });
}
