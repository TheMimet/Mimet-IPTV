import type {
    WatchSyncAccount,
    WatchSyncEntry,
    WatchSyncStore,
} from './watch-sync';

const LOG_LIMIT = 2500;

/** [in the list / set, value, changed at]. */
type LogRow = [0 | 1, string, number];

/**
 * Remembers when this device's favorites and settings last changed, so the
 * sync can tell a new favorite from an old one and a removed one from one
 * that was never there, without hooking every place that changes them.
 * Each run passes what is there now; whatever differs from last time gets
 * the current time. Things seen the first time count as old, so a newer
 * change from another device still wins.
 */
export class WatchSyncLog {
    private readonly key: string;
    constructor(
        name: string,
        account: WatchSyncAccount,
        private readonly store: WatchSyncStore | undefined,
        private readonly now: () => number = () => Date.now()
    ) {
        this.key = `mimet:sync-log:${name}:${account.id.slice(0, 16)}`;
    }

    private read(): Record<string, LogRow> {
        try {
            const value = JSON.parse(
                (this.store && this.store.getItem(this.key)) || '{}'
            );
            return value && typeof value === 'object' ? value : {};
        } catch {
            return {};
        }
    }

    private write(rows: Record<string, LogRow>) {
        if (!this.store) return;
        const keys = Object.keys(rows);
        if (keys.length > LOG_LIMIT) {
            keys.sort((a, b) => rows[b][2] - rows[a][2]);
            keys.slice(LOG_LIMIT).forEach((key) => delete rows[key]);
        }
        try {
            this.store.setItem(this.key, JSON.stringify(rows));
        } catch {
            // Full storage: the next run simply sees the change again.
        }
    }

    /**
     * Present state → entries with their change times. Keys missing from
     * `present` that were there before come back as removed (watched false).
     */
    observe(
        present: { key: string; tag?: string }[],
        complete = true
    ): WatchSyncEntry[] {
        const rows = this.read();
        const now = this.now();
        const first = !Object.keys(rows).length;
        const seen: Record<string, true> = {};
        let changed = false;
        for (const item of present) {
            seen[item.key] = true;
            const tag = item.tag || '';
            const row = rows[item.key];
            if (row && row[0] === 1 && row[1] === tag) continue;
            rows[item.key] = [1, tag, first ? 1 : now];
            changed = true;
        }
        if (complete)
            Object.keys(rows).forEach((key) => {
                if (seen[key] || rows[key][0] === 0) return;
                rows[key] = [0, '', now];
                changed = true;
            });
        if (changed) this.write(rows);
        return Object.keys(rows).map((key) => {
            const row = rows[key];
            const entry: WatchSyncEntry = {
                key,
                seconds: 0,
                duration: 0,
                watched: row[0] === 1,
                updated: row[2],
            };
            if (row[1]) entry.tag = row[1];
            return entry;
        });
    }

    /** Whether this key was ever here, so that a value set back to normal travels too. */
    knows(key: string): boolean {
        return !!this.read()[key];
    }

    /** What another device changed, now taken over here. */
    accept(entry: WatchSyncEntry) {
        const rows = this.read();
        rows[entry.key] = [
            entry.watched ? 1 : 0,
            entry.tag || '',
            entry.updated,
        ];
        this.write(rows);
    }
}

