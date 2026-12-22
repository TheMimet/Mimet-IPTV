import { text } from '@iptvnator/tv/util';

type Row = Record<string, unknown>;

/**
 * Mimet: artwork addresses in the kept titles. Most of a list shares a few
 * long beginnings, so a stored piece writes each of them once: a later
 * address is `~<number of the beginning>/<the rest>`. That halves the room
 * 32,000 posters take in the TV's web storage.
 */
const beginning = (url: string) => url.slice(0, url.lastIndexOf('/') + 1);

export function artworkWriter() {
    const known: string[] = [];
    return (url: string) => {
        const start = beginning(url);
        const index = known.indexOf(start);
        if (index >= 0) return `~${index}/${url.slice(start.length)}`;
        // A list of unrelated addresses would search a table of its own size.
        if (start && known.length < 20) known.push(start);
        return url;
    };
}

/** Reads what {@link artworkWriter} wrote, line by line in the same order. */
export function artworkReader() {
    const known: string[] = [];
    return (value: string | undefined) => {
        if (!value) return undefined;
        const short = /^~(\d+)\/(.*)$/.exec(value);
        if (short) return (known[Number(short[1])] ?? '') + short[2];
        const start = beginning(value);
        if (start && known.length < 20 && known.indexOf(start) < 0)
            known.push(start);
        return value;
    };
}

/** Titles kept without artwork: the categories of a page bring it, four at most. */
export async function withArtwork(
    type: string,
    shown: Row[],
    signal: AbortSignal,
    category: (id: string) => Promise<Row[]>
) {
    const id = (r: Row) =>
        text(type === 'series' ? r.series_id : (r.stream_id ?? r.id));
    const full = new Map<string, Row>();
    // Titles from the TV service carry their artwork already.
    const bare = shown.filter((r) => !r.stream_icon && !r.cover);
    const wanted = [...new Set(bare.map((r) => text(r.category_id)))];
    // Together, not one after another: each takes about a second on the TV.
    const answers = await Promise.all(
        wanted
            .slice(0, 4)
            .map((one) =>
                signal.aborted
                    ? Promise.resolve([] as Row[])
                    : category(one).catch((): Row[] => [])
            )
    );
    answers.forEach((rows) => rows.forEach((r) => full.set(id(r), r)));
    return shown.map((r) => full.get(id(r)) ?? r);
}
