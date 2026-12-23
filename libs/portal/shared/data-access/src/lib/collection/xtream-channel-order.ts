import { buildXtreamCollectionUid } from '@iptvnator/portal/shared/util';

/** The provider id of one playlist's live channel in a saved order, or null. */
function channelId(uid: string, playlistId: string): string | null {
    const prefix = `xtream::${playlistId}::`;
    if (!uid.startsWith(prefix)) return null;
    // Orders saved by older versions have no content type.
    const match = /^(?:live:)?(\d+)$/.exec(uid.slice(prefix.length));
    return match ? match[1] : null;
}

/** Mimet: one playlist's channels out of the order of all favorites. */
export function xtreamChannelOrder(
    order: readonly string[],
    playlistId: string
): string[] {
    return order
        .map((uid) => channelId(uid, playlistId))
        .filter((id): id is string => id !== null);
}

/**
 * Mimet: puts the order another device made in place of this playlist's own.
 * Channels of other sources keep their places around it.
 */
export function withXtreamChannelOrder(
    order: readonly string[],
    playlistId: string,
    ids: readonly string[]
): string[] {
    const wanted = ids.map((id) =>
        buildXtreamCollectionUid(playlistId, 'live', id)
    );
    const next: string[] = [];
    for (const uid of order) {
        if (channelId(uid, playlistId) === null) next.push(uid);
        else if (wanted.length) next.push(wanted.shift() as string);
    }
    return [...next, ...wanted];
}
