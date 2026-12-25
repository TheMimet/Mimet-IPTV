import { inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { PlaylistsService } from '@iptvnator/services';
import { XtreamCatalogMergeService } from '@iptvnator/services/xtream-catalog-merge';
import {
    isXtreamAccountPlaylist,
    normalizeXtreamContentTypes,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';

const TICK_MS = 15 * 60_000;
/** While the app stays open; every start looks at once. */
const EVERY_MS = 6 * 3600_000;
/** Series first: they change most often. */
const TYPES = ['series', 'movie'] as const;

/**
 * Mimet: the desktop app keeps the film and series lists in its database and
 * used to read them from the provider only once. This looks for new titles at
 * every start and adds them without deleting anything, so a provider that
 * fails leaves the saved lists as they were.
 */
export class MimetCatalogRefresh {
    private readonly playlists = inject(PlaylistsService);
    private readonly catalog = inject(XtreamCatalogMergeService);
    private readonly done = new Map<string, number>();
    private running = false;

    start(window: Window): void {
        void this.tick();
        window.setInterval(() => void this.tick(), TICK_MS);
    }

    async tick(now = Date.now()): Promise<void> {
        if (this.running) return;
        this.running = true;
        try {
            const sources = (await firstValueFrom(
                this.playlists.getAllPlaylists()
            )) as PlaylistMeta[];
            for (const source of sources) {
                if (source.portalUrl || !isXtreamAccountPlaylist(source))
                    continue;
                const enabled = normalizeXtreamContentTypes(
                    source.xtreamContentTypes
                );
                for (const type of TYPES) {
                    const key = `${source._id}:${type}`;
                    if (
                        !enabled.includes(type) ||
                        now - (this.done.get(key) ?? -Infinity) < EVERY_MS
                    )
                        continue;
                    try {
                        if (await this.catalog.merge(source, type))
                            this.done.set(key, now);
                    } catch (error) {
                        // The saved list stays; the next tick tries again.
                        console.warn(
                            `[MimetCatalog] ${type} not refreshed`,
                            (error as Error)?.message
                        );
                    }
                }
            }
        } catch (error) {
            console.warn('[MimetCatalog] skipped', (error as Error)?.message);
        } finally {
            this.running = false;
        }
    }
}
