import type {
    DashboardDataService,
    DashboardFavoriteItem,
    DashboardRecommendationItem,
    DashboardTrendingItem,
    GlobalRecentItem,
    MimetCatalogRow,
    MimetCatalogRowItem,
} from '@iptvnator/workspace/dashboard/data-access';
import { playbackProgressPercent } from '../../rails/dashboard-playback.utils';
import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import type { DashboardHeroSlide } from '../../rails/dashboard-hero.utils';
import { cinemaCardHue, type CinemaCard } from './cinema-card.model';

type LinkData = Pick<
    DashboardDataService,
    | 'getRecentItemLink'
    | 'getRecentItemDetailNavigationState'
    | 'getRecentItemResumeNavigation'
    | 'getPlaybackPositionForItem'
    | 'getGlobalFavoriteLink'
    | 'getGlobalFavoriteNavigationState'
    | 'getRecentlyAddedLink'
    | 'getRecentlyAddedNavigationState'
>;

export const TOP10_LIMIT = 10;

function yearOf(addedAt: number): string | null {
    if (!addedAt) return null;
    const year = new Date(addedAt * 1000).getFullYear();
    return Number.isFinite(year) && year > 1970 ? String(year) : null;
}

function ratingOf(value: string | null | undefined): string | null {
    const score = Number(value);
    return Number.isFinite(score) && score > 0 ? score.toFixed(1) : null;
}

export function continueCards(
    items: readonly GlobalRecentItem[],
    data: LinkData,
    kindLabel: (type: string) => string
): CinemaCard[] {
    return items.map((item) => {
        const resume = data.getRecentItemResumeNavigation(item);
        return {
            id: `continue:${item.type}:${item.playlist_id}:${item.xtream_id}`,
            title: item.title,
            imageUrl: item.poster_url ?? null,
            meta: kindLabel(item.type),
            rating: null,
            progress:
                playbackProgressPercent(
                    data.getPlaybackPositionForItem(item)
                ) ?? null,
            link: data.getRecentItemLink(item),
            state: data.getRecentItemDetailNavigationState(item),
            playLink: resume?.link,
            playState: resume?.state,
        };
    });
}

export function favoriteCards(
    items: readonly DashboardFavoriteItem[],
    data: LinkData,
    kindLabel: (type: string) => string
): CinemaCard[] {
    return items.map((item) => ({
        id: `favorite:${item.type}:${item.playlist_id}:${item.xtream_id}`,
        title: item.title,
        imageUrl: item.poster_url ?? null,
        meta: kindLabel(item.type),
        rating: null,
        progress: null,
        link: data.getGlobalFavoriteLink(item),
        state: data.getGlobalFavoriteNavigationState(item),
    }));
}

export function catalogRowCards(
    row: MimetCatalogRow,
    playlistId: string,
    data: LinkData,
    kindLabel: (type: string) => string
): CinemaCard[] {
    return row.items.map((item: MimetCatalogRowItem) => {
        const added = {
            id: item.xtreamId,
            title: item.title,
            type: row.kind,
            playlist_id: playlistId,
            category_id: item.categoryId,
            xtream_id: item.xtreamId,
            poster_url: item.posterUrl ?? undefined,
            added_at: String(item.addedAt),
            source: 'xtream' as const,
        };
        return {
            id: `${row.key}:${item.xtreamId}`,
            title: item.title,
            imageUrl: item.posterUrl,
            meta: [kindLabel(row.kind), yearOf(item.addedAt)]
                .filter(Boolean)
                .join(' · '),
            rating: ratingOf(item.rating),
            progress: null,
            link: data.getRecentlyAddedLink(added),
            state: data.getRecentlyAddedNavigationState(added),
        };
    });
}

/** The popular rows with their headings; the weekly list has its own. */
export function popularRowCards(
    rows: readonly MimetCatalogRow[],
    playlistId: string,
    data: LinkData,
    kindLabel: (type: string) => string
) {
    return rows.map((row) => ({
        key: row.key,
        labelKey:
            row.kind === 'movie'
                ? 'MIMET_HOME.POPULAR_MOVIES'
                : 'MIMET_HOME.POPULAR_SERIES',
        cards: catalogRowCards(row, playlistId, data, kindLabel),
    }));
}

/** Trending titles that exist in the active source, best first. */
export function top10Cards(
    items: readonly DashboardTrendingItem[],
    playlistId: string | null,
    kindLabel: (type: string) => string
): CinemaCard[] {
    const matched: { item: DashboardTrendingItem; match: CatalogTitleMatch }[] =
        [];
    for (const item of items) {
        if (item.match && item.match.playlistId === playlistId) {
            matched.push({ item, match: item.match });
        }
    }
    return matched.slice(0, TOP10_LIMIT).map(({ item, match }) => {
        return {
            id: `top10:${item.mediaType}:${item.tmdbId}`,
            title: item.title,
            imageUrl: item.posterUrl ?? null,
            meta: [
                kindLabel(item.mediaType === 'movie' ? 'movie' : 'series'),
                item.year !== null ? String(item.year) : null,
            ]
                .filter(Boolean)
                .join(' · '),
            rating: item.rating ?? null,
            progress: null,
            link: [
                '/workspace/xtreams',
                match.playlistId,
                match.type === 'movie' ? 'vod' : 'series',
                String(match.categoryId),
                String(match.xtreamId),
            ],
        };
    });
}

/** Mimet: "Bunu sevdiysen" cards, the same shape as the top 10 ones. */
export function suggestionCards(
    items: readonly DashboardRecommendationItem[],
    playlistId: string | null,
    kindLabel: (type: string) => string
): CinemaCard[] {
    return top10Cards(
        items.map((item) => ({ ...item, popularity: 0 })),
        playlistId,
        kindLabel
    ).map((card) => ({ ...card, id: card.id.replace('top10:', 'like:') }));
}

const FALLBACK_SLIDE_LIMIT = 5;

/**
 * Billboard slides from the newest catalog titles, for a start screen that
 * has no watch history, favourites or recently-added index yet.
 */
export function fallbackBillboardSlides(
    cards: readonly CinemaCard[],
    kind: 'movie' | 'series',
    source: string
): DashboardHeroSlide[] {
    return cards
        .filter((card) => Boolean(card.imageUrl))
        .slice(0, FALLBACK_SLIDE_LIMIT)
        .map((card) => ({
            id: `fallback:${card.id}`,
            kind: 'added' as const,
            contentType: kind,
            title: card.title,
            typeLabelKey:
                kind === 'movie'
                    ? 'WORKSPACE.DASHBOARD.TYPE_MOVIE'
                    : 'WORKSPACE.DASHBOARD.TYPE_SERIES',
            reasonLabelKey: 'WORKSPACE.DASHBOARD.HERO_RECENTLY_ADDED',
            episodeBadge: null,
            rating: card.rating,
            genres: [],
            year: null,
            source,
            programmeTitle: null,
            category: null,
            timeRange: null,
            description: null,
            progress: null,
            accentHue: cinemaCardHue(card.title),
            backdropUrl: card.imageUrl ?? undefined,
            posterUrl: card.imageUrl ?? undefined,
            backdropSource: 'poster' as const,
            hasBackdrop: false,
            primaryAction: {
                labelKey: 'MIMET_HOME.PLAY',
                icon: 'play_arrow',
                link: card.link,
                state: card.state,
                testId: 'mimet-billboard-primary',
            },
            secondaryAction: {
                labelKey: 'MIMET_HOME.MORE_INFO',
                icon: 'info',
                link: card.link,
                state: card.state,
                testId: 'mimet-billboard-secondary',
            },
        }));
}
