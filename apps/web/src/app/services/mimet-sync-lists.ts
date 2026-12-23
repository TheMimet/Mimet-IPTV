import {
    applyHiddenEntries,
    applyRemoteReminders,
    applyRemoteWishes,
    hiddenSyncKeys,
    markWishesChecked,
    notifyMimetListsChanged,
    parseHiddenSyncKey,
    readHidden,
    readReminders,
    reminderSyncKey,
    writeHidden,
    type Playlist,
    type WatchSyncEntry,
    type WatchSyncLog,
} from '@iptvnator/shared/interfaces';
import type {
    DbCategoryType,
    IXtreamDataSource,
} from '@iptvnator/portal/xtream/data-access';
import {
    editPwaXtreamVisibility,
    type DatabaseService,
    type UserDataStorage,
} from '@iptvnator/services';

/**
 * Mimet: reminders and hidden categories/channels in the shared sync with
 * the TV and the other apps. Hidden categories live in the app's own
 * category visibility (Kategorileri yönet); hidden channels and reminders
 * in localStorage (keys from shared interfaces).
 */

const TYPES: [DbCategoryType, 'l' | 'v' | 's'][] = [
    ['live', 'l'],
    ['movies', 'v'],
    ['series', 's'],
];

export function reminderEntries(log: WatchSyncLog): WatchSyncEntry[] {
    const list = readReminders(window.localStorage, Date.now());
    const byKey = new Map(list.map((r) => [reminderSyncKey(r), r]));
    const entries = log.observe([...byKey.keys()].map((key) => ({ key })));
    for (const entry of entries) {
        const reminder = byKey.get(entry.key);
        if (entry.watched && reminder) entry.reminder = reminder;
    }
    return entries;
}

export function applyReminderEntries(entries: WatchSyncEntry[]) {
    if (
        entries.length &&
        applyRemoteReminders(window.localStorage, entries, Date.now())
    )
        notifyMimetListsChanged('reminders');
}

export function applyWishEntries(entries: WatchSyncEntry[]) {
    if (entries.length && applyRemoteWishes(window.localStorage, entries)) {
        // Another device's wish is looked for here as well.
        markWishesChecked(window.localStorage, 0);
        notifyMimetListsChanged('wishes');
    }
}

export async function hiddenEntries(
    dataSource: IXtreamDataSource,
    playlists: Playlist[],
    log: WatchSyncLog
): Promise<WatchSyncEntry[]> {
    const keys = new Set<string>();
    for (const playlist of playlists) {
        for (const [type, letter] of TYPES) {
            const rows = await dataSource
                .getAllCategories(playlist._id, type)
                .catch(() => []);
            rows.filter((row) => row.hidden).forEach((row) =>
                keys.add(`h${letter}:${row.xtream_id}`)
            );
        }
        hiddenSyncKeys(readHidden(window.localStorage, playlist._id))
            .filter((key) => key.startsWith('hc:'))
            .forEach((key) => keys.add(key));
    }
    return log.observe([...keys].map((key) => ({ key })));
}

/** Answers whether category visibility changed (lists need a reload). */
export async function applyHiddenToPlaylists(
    deps: {
        dataSource: IXtreamDataSource;
        db: DatabaseService;
        sqlite: boolean;
        storage: UserDataStorage;
    },
    playlists: Playlist[],
    entries: WatchSyncEntry[]
): Promise<boolean> {
    if (!entries.length) return false;
    let categoriesChanged = false;
    const channels = entries.filter((e) => e.key.startsWith('hc:'));
    for (const playlist of playlists) {
        if (channels.length) {
            const before = readHidden(window.localStorage, playlist._id);
            writeHidden(
                window.localStorage,
                playlist._id,
                applyHiddenEntries(before, channels)
            );
        }
        for (const [type] of TYPES) {
            const wanted = new Map<number, boolean>();
            for (const entry of entries) {
                const parsed = parseHiddenSyncKey(entry.key);
                if (
                    !parsed ||
                    parsed.type !== 'category' ||
                    (parsed.kind === 'movie' ? 'movies' : parsed.kind) !== type
                )
                    continue;
                const id = Number(parsed.id);
                if (Number.isFinite(id)) wanted.set(id, entry.watched);
            }
            if (!wanted.size) continue;
            const rows = await deps.dataSource
                .getAllCategories(playlist._id, type)
                .catch(() => []);
            const changes = rows.filter(
                (row) =>
                    wanted.has(row.xtream_id) &&
                    wanted.get(row.xtream_id) !== row.hidden
            );
            if (!changes.length) continue;
            categoriesChanged = true;
            if (!deps.sqlite) {
                editPwaXtreamVisibility(
                    deps.storage,
                    playlist._id,
                    type,
                    new Map(
                        changes.map((row) => [
                            row.xtream_id,
                            !wanted.get(row.xtream_id),
                        ])
                    )
                );
                continue;
            }
            for (const hide of [true, false]) {
                const ids = changes
                    .filter((row) => wanted.get(row.xtream_id) === hide)
                    .map((row) => row.id);
                if (ids.length)
                    await deps.db.updateCategoryVisibility(ids, hide, true);
            }
        }
    }
    if (channels.length) notifyMimetListsChanged('hidden');
    return categoriesChanged;
}
