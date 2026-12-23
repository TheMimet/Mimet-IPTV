import { artwork, rows, text, type Media } from '@iptvnator/tv/util';
type Row = Record<string, unknown>;

/**
 * Every field the TV reads from an Xtream list row. Providers also send
 * cast, trailers and plot text the TV never shows from a list (a
 * title's details bring its plot), and keeping them made a large provider's
 * three lists outgrow a TV's storage: 135 MB of rows for 304,000 titles.
 */
const LIST_FIELDS = [
    // Identity and playback without details
    'stream_id',
    'id',
    'series_id',
    'container_extension',
    'direct_source',
    // Titles, search, sorting and metadata lookups
    'name',
    'title',
    'o_name',
    'original_name',
    'added',
    'last_modified',
    'category_id',
    'year',
    'releaseDate',
    'releasedate',
    'tmdb_id',
    // Mimet: some panels name it tmdb (Trakt matching)
    'tmdb',
    // Mimet: sorting by score
    'rating',
    // Artwork and detail chips before details arrive
    'stream_icon',
    'cover',
    'backdrop_path',
    'genre',
    'genres_str',
    'country',
    // Mimet: catch-up (live channels that keep past broadcasts)
    'tv_archive',
    'tv_archive_duration',
] as const;

const own = Object.prototype.hasOwnProperty;

/**
 * Keeps only {@link LIST_FIELDS} of each row, replacing the rows in place so
 * each original can be freed as the next is copied. A list of backdrops keeps
 * the first, the only one a list shows.
 */
export function slimXtreamRows(rows: Row[]) {
    for (let index = 0; index < rows.length; index++) {
        const row = rows[index];
        const slim: Row = {};
        for (const field of LIST_FIELDS) {
            if (!own.call(row, field)) continue;
            const value = row[field];
            if (field !== 'backdrop_path' || !Array.isArray(value))
                slim[field] = value;
            else if (value[0] !== undefined) slim[field] = value[0];
        }
        rows[index] = slim;
    }
    return rows;
}

/**
 * Mimet: an episode another device played (watch sync) arrives without its
 * file extension; the series' episode list has it. Empty when unknown.
 * An episode that has its own extension answers it without a request.
 */
export async function episodeExtension(
    provider: {
        episodes(series: Media, signal: AbortSignal): Promise<Media[]>;
    },
    item: Media,
    signal: AbortSignal
): Promise<string> {
    const own = item.raw['container_extension'];
    if (own !== undefined && own !== null && String(own)) return String(own);
    let seriesId = '';
    try {
        seriesId = String(JSON.parse(item.id)[3] || '').split(':')[0];
    } catch {
        return '';
    }
    if (!seriesId) return '';
    const list = await provider.episodes(
        {
            ...item,
            id: item.parentId || item.id,
            providerId: seriesId,
            kind: 'series',
            raw: {},
        },
        signal
    );
    const match = list.find((e) => e.providerId === item.providerId);
    const ext = match ? match.raw['container_extension'] : undefined;
    return ext === undefined || ext === null ? '' : String(ext);
}

/** Categories as a list offers them: id and name only. */
export const categoryChoices = (categories: unknown) =>
    rows(categories).map((r) => ({
        id: text(r.category_id),
        name: text(r.category_name),
    }));

/** Providers send one picture or a list of them; the first is shown. */
export const firstArtwork = (value: unknown) =>
    artwork(Array.isArray(value) ? value[0] : value);
