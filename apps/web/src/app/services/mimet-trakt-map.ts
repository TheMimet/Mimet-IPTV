import type {
    PlaybackPositionData,
    TraktIndex,
    TraktLookup,
    XtreamSerieDetails,
} from '@iptvnator/shared/interfaces';

/**
 * Mimet: how titles watched on Trakt become "watched" rows in the desktop
 * and mobile apps (see trakt-watched in shared interfaces). Rows are saved
 * once per title: a later "mark unwatched" here stays, even though Trakt
 * still lists the title.
 */

/** A catalog row as the Electron cache (or the phone's session) gives it. */
export interface TraktCatalogRow {
    xtream_id?: number | string;
    stream_id?: number | string;
    series_id?: number | string;
    title?: string;
    name?: string;
    original_title?: string | null;
    o_name?: string;
    tmdb_id?: number | string | null;
    tmdb?: number | string | null;
    release_year?: number | string | null;
    year?: number | string;
    releaseDate?: string;
}

export interface TraktMatch {
    xtreamId: number;
    /** When Trakt says it was watched (this device's clock). */
    at: number;
}

function xtreamId(row: TraktCatalogRow): number {
    const id = Number(row.xtream_id ?? row.stream_id ?? row.series_id);
    return Number.isFinite(id) && id > 0 ? id : 0;
}

export function rowLookup(row: TraktCatalogRow): TraktLookup {
    return {
        tmdb: row.tmdb_id ?? row.tmdb,
        titles: [row.title, row.name, row.original_title, row.o_name],
        year: row.release_year ?? row.year ?? row.releaseDate,
    };
}

/** Films of the catalog that Trakt lists as watched. */
export function traktMovieMatches(
    list: TraktIndex,
    rows: readonly TraktCatalogRow[]
): TraktMatch[] {
    const out: TraktMatch[] = [];
    for (const row of rows) {
        const id = xtreamId(row);
        const at = id ? list.movie(rowLookup(row)) : null;
        if (at !== null) out.push({ xtreamId: id, at });
    }
    return out;
}

export interface TraktSeriesMatch {
    xtreamId: number;
    seasons: Record<string, number[]>;
    /** When the show was last watched on Trakt (this device's clock). */
    at: number;
    /** Changes when Trakt lists another episode of the show. */
    fingerprint: string;
}

/** Series of the catalog with episodes watched on Trakt. */
export function traktSeriesMatches(
    list: TraktIndex,
    rows: readonly TraktCatalogRow[]
): TraktSeriesMatch[] {
    const out: TraktSeriesMatch[] = [];
    for (const row of rows) {
        const id = xtreamId(row);
        if (!id) continue;
        const show = list.show(rowLookup(row));
        if (!show) continue;
        const seasons = show.seasons;
        const count = Object.keys(seasons).reduce(
            (sum, key) => sum + seasons[key].length,
            0
        );
        if (count)
            out.push({
                xtreamId: id,
                seasons,
                at: show.at,
                fingerprint: `${count}`,
            });
    }
    return out;
}

/** A full-progress row, the same shape the manual "watched" toggle saves. */
export function traktWatchedRow(
    kind: 'vod' | 'episode',
    id: number,
    at: number,
    playlistId: string,
    episode?: { series: number; season: number; number: number }
): PlaybackPositionData {
    const when = new Date(at).toISOString();
    const row: PlaybackPositionData = {
        contentXtreamId: id,
        contentType: kind,
        positionSeconds: 1,
        durationSeconds: 1,
        playlistId,
        updatedAt: when,
        nativeCheckpointAt: when,
        activityAction: 'mark-watched',
        watched: true,
    };
    if (episode) {
        row.seriesXtreamId = episode.series;
        row.seasonNumber = episode.season;
        row.episodeNumber = episode.number;
    }
    return row;
}

/** The series' episodes Trakt lists as watched, by provider episode id. */
export function traktEpisodeRows(
    details: Pick<XtreamSerieDetails, 'episodes'> | null | undefined,
    series: TraktSeriesMatch,
    playlistId: string
): PlaybackPositionData[] {
    const out: PlaybackPositionData[] = [];
    const episodes = (details && details.episodes) || {};
    for (const key of Object.keys(episodes)) {
        for (const episode of episodes[key] || []) {
            const season = Number(episode.season ?? key);
            const number = Number(episode.episode_num);
            const id = Number(episode.id);
            const watched = series.seasons[String(season)];
            if (!Number.isFinite(id) || !watched || watched.indexOf(number) < 0)
                continue;
            out.push(
                traktWatchedRow('episode', id, series.at, playlistId, {
                    series: series.xtreamId,
                    season,
                    number,
                })
            );
        }
    }
    return out;
}

/** What this device already took over from Trakt (kept in localStorage). */
export class TraktLedger {
    private readonly done: Record<string, string>;

    constructor(
        private readonly store: Pick<Storage, 'getItem' | 'setItem'>,
        private readonly key: string
    ) {
        let value: Record<string, string> = {};
        try {
            value = JSON.parse(store.getItem(key) || '{}') || {};
        } catch {
            value = {};
        }
        this.done = value;
    }

    has(key: string, version = '1'): boolean {
        return this.done[key] === version;
    }

    mark(key: string, version = '1') {
        this.done[key] = version;
    }

    save() {
        try {
            this.store.setItem(this.key, JSON.stringify(this.done));
        } catch {
            // Full storage: the rows are saved; the next run checks again.
        }
    }
}
