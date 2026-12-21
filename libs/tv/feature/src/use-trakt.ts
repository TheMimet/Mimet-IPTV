import { useEffect, useRef, useState } from 'preact/hooks';
import {
    TraktWatched,
    traktEndpoint,
    type TraktIndex,
} from '@iptvnator/shared/interfaces';
import {
    setTraktLists,
    tvWatchSyncGroups,
    type UserData,
} from '@iptvnator/tv/util';
import { tvLog } from '@iptvnator/tv/data-access';

/** Background read while the app is open (the client keeps its own gap). */
const TICK_MS = 10 * 60_000;

/**
 * Mimet: films and episodes watched on Trakt show as watched here. The
 * service keeps the Trakt connection (one per Xtream account); this hook
 * reads its list now and then and lays it over the TV's positions.
 */
export function useTrakt(data: UserData, storageReady: boolean, view = '') {
    const [revision, setRevision] = useState(0);
    const clients = useRef<Record<string, TraktWatched>>({});
    const latest = useRef(data);
    latest.current = data;
    const running = useRef(false);

    function clientOf(id: string): TraktWatched | null {
        const endpoint = traktEndpoint(window);
        if (!endpoint) return null;
        return (
            clients.current[id] ||
            (clients.current[id] = new TraktWatched(
                id,
                endpoint,
                window.localStorage
            ))
        );
    }

    /** The lists per source id, laid over the positions. */
    function publish() {
        const lists: Record<string, TraktIndex> = {};
        for (const group of tvWatchSyncGroups(latest.current)) {
            const list = clientOf(group.account.id)?.current();
            if (list) group.sources.forEach((s) => (lists[s.id] = list));
        }
        setTraktLists(lists);
        setRevision((r) => r + 1);
    }

    async function refresh(force = false) {
        if (!storageReady || running.current) return;
        running.current = true;
        try {
            publish();
            let changed = false;
            for (const id of Object.keys(clients.current)) {
                const client = clients.current[id];
                // Never connected on this TV: nothing to ask until Settings.
                if (!force && !client.connected()) continue;
                if (await client.refresh(force)) changed = true;
            }
            if (changed) {
                publish();
                tvLog().info('sync', 'Trakt watched list updated');
            }
        } catch (error) {
            tvLog().warn(
                'sync',
                `Trakt list skipped: ${(error as Error)?.message || 'error'}`
            );
        } finally {
            running.current = false;
        }
    }

    const accounts = tvWatchSyncGroups(data)
        .map((group) => group.account.id)
        .join(',');
    useEffect(() => {
        if (!storageReady) return;
        void refresh();
        const timer = setInterval(() => {
            if (!document.hidden) void refresh();
        }, TICK_MS);
        return () => clearInterval(timer);
    }, [storageReady, accounts]);
    useEffect(() => {
        if (storageReady && view === 'home') void refresh();
    }, [view, storageReady]);

    /** The Trakt client of the source's account (Settings uses it). */
    function clientFor(sourceId: string): TraktWatched | null {
        const group = tvWatchSyncGroups(latest.current).find((g) =>
            g.sources.some((s) => s.id === sourceId)
        );
        return group ? clientOf(group.account.id) : null;
    }

    return { revision, refresh, clientFor, publish };
}

export type TraktModel = ReturnType<typeof useTrakt>;
