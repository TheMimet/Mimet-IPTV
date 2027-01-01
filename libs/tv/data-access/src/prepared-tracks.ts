import { accountFacts } from './account-health';
import { codecs, directTracks, type FileTracks } from './media-tracks';
import { tvLog } from './tv-log';

/** Longest wait for the names; the film opens without them after that. */
export const PREPARE_MS = 3000;

let last: { url: string; tracks?: FileTracks } | undefined;

/** The names read before this title was opened, if they were. */
export const preparedTracks = (url: string) =>
    last && last.url === url ? last.tracks : undefined;

/** Whether the names may only be read while nothing plays. */
export const oneConnection = (sourceId: string) =>
    accountFacts(sourceId)?.maxConnections === 1;

/**
 * Mimet: on an account with one connection the audio and subtitle names are
 * read before the film opens. Read beside it, they were a second stream: on
 * the owner's TV a film stopped 20 s after that and the provider answered no
 * stream for a minute (2027-01-01).
 */
export async function prepareTracks(sourceId: string, url: string) {
    if (!oneConnection(sourceId) || preparedTracks(url)) return;
    last = undefined;
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), PREPARE_MS);
    try {
        const tracks = await directTracks(url, (address, from, limit) =>
            part(address, from, limit, stop.signal)
        );
        last = { url, tracks };
        tvLog().info(
            'player',
            `Track names read before opening: ${tracks.audio.length} audio, ${tracks.text.length} subtitle${codecs(tracks)}`
        );
    } catch {
        tvLog().info('player', 'Track names not read; opening without them');
    } finally {
        clearTimeout(timer);
        stop.abort();
    }
}

/** One part of the file, or an error: never the whole film. */
async function part(
    url: string,
    from: number,
    limit: number,
    signal: AbortSignal
) {
    const response = await fetch(url, {
        headers: { Range: `bytes=${from}-${from + limit - 1}` },
        signal,
    });
    if (response.status !== 206) throw new Error(`HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
}
