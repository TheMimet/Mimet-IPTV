import { inject, Injectable } from '@angular/core';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { ParentalLockLockStore, ParentalLockService } from './parental-lock';
import { SourceActivityService } from './source-activity.service';
import {
    sameXtreamCatalogConnection,
    XtreamCatalogCommitService,
} from './xtream-catalog-commit.service';
import { XtreamCatalogFetchService } from './xtream-catalog-fetch.service';
import { XtreamPendingRestoreService } from './xtream-pending-restore.service';

/**
 * Mimet: adds the provider's new films or series to the saved desktop
 * catalog. Unlike a refresh it deletes nothing, so a provider that fails or
 * answers with an empty list leaves the saved catalog as it was.
 */
@Injectable({ providedIn: 'root' })
export class XtreamCatalogMergeService {
    private readonly fetcher = inject(XtreamCatalogFetchService);
    private readonly commit = inject(XtreamCatalogCommitService);
    private readonly parentalLock = inject(ParentalLockService);
    private readonly locks = inject(ParentalLockLockStore);
    private readonly pending = inject(XtreamPendingRestoreService);
    private readonly activity = inject(SourceActivityService);

    /** False when the saved catalog could not take new titles yet. */
    async merge(
        source: PlaylistMeta,
        type: 'movie' | 'series'
    ): Promise<boolean> {
        const categories = await this.fetcher.categories(source, type);
        const content = await this.fetcher.content(source, type);
        if (categories.length === 0 || content.length === 0) return false;
        await this.parentalLock.initialize();
        if (!this.parentalLock.locksReadable()) return false;

        const merged = await this.activity.runWhenIdle(source._id, async () => {
            if (this.pending.getOrThrow(source._id)) return false;
            // The source may be removed or edited while the provider answers.
            const current = await this.commit.readCurrentOrNull(source._id);
            if (!current || !sameXtreamCatalogConnection(source, current))
                return false;
            let done = false;
            await this.locks.withXtreamCategoryLocks(
                source._id,
                type === 'movie' ? 'movies' : type,
                async (lockedIds) => {
                    const result = await window.electron.dbMergeXtreamCatalog?.(
                        source._id,
                        type,
                        categories,
                        content as never,
                        lockedIds
                    );
                    done = result?.success === true && !result.skipped;
                }
            );
            return done;
        });
        if (merged) this.activity.notifyCatalogAdditions(source._id);
        return merged;
    }
}
