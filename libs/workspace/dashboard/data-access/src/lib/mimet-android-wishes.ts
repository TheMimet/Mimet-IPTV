import {
    parseWishSeason,
    titleWishes,
    wishLabel,
    type Playlist,
    type Wish,
    type WishFound,
} from '@iptvnator/shared/interfaces';

/** What the app found while it was closed. */
export const ANDROID_WISHES_EVENT = 'iptvnator:android-wishes';

type Source = Pick<
    Playlist,
    '_id' | 'serverUrl' | 'username' | 'password' | 'userAgent' | 'macAddress'
>;

/**
 * Mimet "Gelince haber ver" for the closed Android app: the open wishes and
 * where to look for them. Films and series are looked up in every Xtream
 * source; a season belongs to a series number, so it is asked in the first.
 */
export function androidWishList(
    sources: readonly Source[],
    wishes: readonly Wish[],
    found: Readonly<Record<string, WishFound>>
) {
    const open = wishes.filter((wish) => !found[wish.key]);
    const xtream = sources.filter((row) => row.serverUrl && !row.macAddress);
    const request = (source: Source, query: Record<string, string>) => ({
        url: `${String(source.serverUrl).replace(/\/+$/, '')}/player_api.php?${new URLSearchParams(
            {
                username: source.username ?? '',
                password: source.password ?? '',
                ...query,
            }
        )}`,
        userAgent: source.userAgent?.trim() || undefined,
    });
    const page = (source: Source) => `/workspace/xtreams/${source._id}`;
    const titles = (['movie', 'series'] as const).flatMap((kind) =>
        titleWishes(open, kind)
    );
    return {
        lists: xtream.flatMap((source) =>
            (['movie', 'series'] as const).map((kind) => ({
                kind,
                ...request(source, {
                    action: kind === 'movie' ? 'get_vod_streams' : 'get_series',
                }),
                open: `${page(source)}/${kind === 'movie' ? 'vod' : 'series'}`,
                search: `${page(source)}/search`,
            }))
        ),
        titles: titles.map((wish) => ({
            key: wish.key,
            kind: wish.kind,
            names: wish.titles,
            year: wish.year,
            label: wishLabel(wish),
        })),
        seasons: xtream.slice(0, 1).flatMap((source) =>
            open.flatMap((wish) => {
                const season = parseWishSeason(wish.key);
                return season
                    ? [
                          {
                              key: wish.key,
                              season: season.season,
                              id: season.seriesId,
                              label: wishLabel(wish),
                              ...request(source, {
                                  action: 'get_series_info',
                                  series_id: season.seriesId,
                              }),
                              open: `${page(source)}/search?q=${encodeURIComponent(wish.titles[0])}`,
                          },
                      ]
                    : [];
            })
        ),
    };
}
