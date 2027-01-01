import { text } from '@iptvnator/tv/util';

export type Row = Record<string, unknown>;
/** id, name, category, extension, added, artwork */
export type Entry = [string, string, string, string, string, string?];

export const abortError = () => new DOMException('Cancelled', 'AbortError');

/** The answer, unless `signal` gives up waiting first. */
export const whileWanted = <T>(work: Promise<T>, signal: AbortSignal) =>
    new Promise<T>((done, fail) => {
        if (signal.aborted) return fail(abortError());
        const stop = () => fail(abortError());
        signal.addEventListener('abort', stop);
        work.then(done, fail).then(
            () => signal.removeEventListener('abort', stop),
            () => signal.removeEventListener('abort', stop)
        );
    });

export function toEntry(row: Row): Entry {
    return [
        text(row.stream_id ?? row.series_id ?? row.id),
        text(row.name ?? row.title),
        text(row.category_id),
        text(row.container_extension),
        text(row.added ?? row.last_modified),
        text(row.stream_icon ?? row.cover),
    ];
}

export function toRow([
    id,
    name,
    category,
    extension,
    added,
    artwork,
]: Entry): Row {
    const row: Row = {
        stream_id: id,
        series_id: id,
        name,
        category_id: category,
    };
    if (extension) row.container_extension = extension;
    if (added) row.added = added;
    if (artwork) {
        row.stream_icon = artwork;
        row.cover = artwork;
    }
    return row;
}
