import { channelBaseName } from '@iptvnator/shared/interfaces';
import type { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';

/** Backups tried for one dead channel before giving up. */
const MAX_BACKUPS = 3;
/** A failure after this long starts a new chain. */
const CHAIN_MS = 2 * 60_000;

export function liveChannelName(item: XtreamLiveChannelItem): string {
    return item.name ?? item.title ?? '';
}

/** Other streams of the same channel ("TR: Kanal HD" / "Kanal FHD"), never one in `skip`. */
export function liveBackupCandidates(
    failed: XtreamLiveChannelItem,
    channels: readonly XtreamLiveChannelItem[],
    skip: ReadonlySet<number>
): XtreamLiveChannelItem[] {
    const base = channelBaseName(liveChannelName(failed));
    if (!base) return [];
    const seen = new Set(skip);
    seen.add(failed.xtream_id);
    return channels.filter((item) => {
        if (!item?.xtream_id || seen.has(item.xtream_id)) return false;
        seen.add(item.xtream_id);
        return channelBaseName(liveChannelName(item)) === base;
    });
}

/** Follows one failover chain so a dead channel cannot cycle through backups forever. */
export class LiveBackupChain {
    private tried = new Set<number>();
    private startedAt = 0;

    next(
        failed: XtreamLiveChannelItem,
        channels: readonly XtreamLiveChannelItem[],
        now = Date.now()
    ): XtreamLiveChannelItem | null {
        if (
            !this.tried.has(failed.xtream_id) ||
            now - this.startedAt > CHAIN_MS
        ) {
            this.tried = new Set([failed.xtream_id]);
            this.startedAt = now;
        }
        if (this.tried.size > MAX_BACKUPS) return null;
        const backup = liveBackupCandidates(failed, channels, this.tried)[0];
        if (!backup) return null;
        this.tried.add(backup.xtream_id);
        return backup;
    }
}
