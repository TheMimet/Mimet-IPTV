import {
    applyHiddenEntries,
    applyRemoteReminders,
    applyRemoteWishes,
    hiddenSyncKeys,
    reminderSyncKey,
    wishSyncEntries,
    type WatchSyncEntry,
    type WatchSyncLog,
} from '@iptvnator/shared/interfaces';
import type { Source } from '@iptvnator/tv/util';
import { hiddenOf, saveHidden } from './hidden-content';
import { remindersChanged, tvReminders } from './use-reminders';
import { wishesChanged } from './wishes';

export interface ListLogs {
    reminders: WatchSyncLog;
    hidden: WatchSyncLog;
    wishes: WatchSyncLog;
}

/** Mimet: reminders, hidden content and awaited titles, as they are now. */
export function listEntries(
    sources: Source[],
    logs: ListLogs
): WatchSyncEntry[] {
    const reminders = tvReminders();
    const byKey: Record<string, (typeof reminders)[number]> = {};
    reminders.forEach((r) => (byKey[reminderSyncKey(r)] = r));
    const reminderEntries = logs.reminders.observe(
        Object.keys(byKey).map((key) => ({ key }))
    );
    reminderEntries.forEach((entry) => {
        if (entry.watched && byKey[entry.key])
            entry.reminder = byKey[entry.key];
    });
    const hidden: Record<string, true> = {};
    sources.forEach((source) =>
        hiddenSyncKeys(hiddenOf(source.id)).forEach((k) => (hidden[k] = true))
    );
    return reminderEntries.concat(
        logs.hidden.observe(Object.keys(hidden).map((key) => ({ key }))),
        wishSyncEntries(window.localStorage, logs.wishes)
    );
}

/** Takes over what another device changed in these lists. */
export function applyLists(
    sources: Source[],
    logs: ListLogs,
    changed: Record<keyof ListLogs, WatchSyncEntry[]>
) {
    if (
        changed.reminders.length &&
        applyRemoteReminders(window.localStorage, changed.reminders, Date.now())
    )
        remindersChanged();
    if (changed.hidden.length)
        sources.forEach((source) =>
            saveHidden(
                source.id,
                applyHiddenEntries(hiddenOf(source.id), changed.hidden)
            )
        );
    if (
        changed.wishes.length &&
        applyRemoteWishes(window.localStorage, changed.wishes)
    )
        wishesChanged();
    changed.reminders.forEach((entry) => logs.reminders.accept(entry));
    changed.hidden.forEach((entry) => logs.hidden.accept(entry));
    changed.wishes.forEach((entry) => logs.wishes.accept(entry));
}
