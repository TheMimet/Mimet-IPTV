/**
 * Mimet: small choices the devices of an account share word for word
 * through the watch sync: the followed teams and the weekly "Senin için"
 * list. Kept in local storage. Plain ES2015: also runs on the LG TV.
 */
import type { WatchSyncEntry, WatchSyncStore } from './watch-sync';

export const SYNC_SETTING_TEAMS = 'p:teams';
export const SYNC_SETTING_FOR_YOU = 'p:foryou';

export type SharedValueKey =
    typeof SYNC_SETTING_TEAMS | typeof SYNC_SETTING_FOR_YOU;

const STORE: Record<SharedValueKey, string> = {
    [SYNC_SETTING_TEAMS]: 'mimet:teams',
    [SYNC_SETTING_FOR_YOU]: 'mimet:foryou',
};
const KEYS = Object.keys(STORE) as SharedValueKey[];
const listeners: ((key: SharedValueKey) => void)[] = [];

export function onSharedValue(listener: (key: SharedValueKey) => void) {
    listeners.push(listener);
    return () => {
        const index = listeners.indexOf(listener);
        if (index >= 0) listeners.splice(index, 1);
    };
}

export function readSharedValue(
    store: WatchSyncStore | undefined,
    key: SharedValueKey
): string {
    try {
        return (store && store.getItem(STORE[key])) || '';
    } catch {
        return '';
    }
}

export function writeSharedValue(
    store: WatchSyncStore | undefined,
    key: SharedValueKey,
    value: string
): boolean {
    if (!store || readSharedValue(store, key) === value) return false;
    try {
        store.setItem(STORE[key], value);
    } catch {
        return false;
    }
    listeners.slice().forEach((listener) => listener(key));
    return true;
}

/** What this device has, for the sync log. */
export function sharedValueTags(
    store: WatchSyncStore | undefined
): { key: string; tag: string }[] {
    return KEYS.map((key) => ({
        key,
        tag: readSharedValue(store, key),
    })).filter((item) => item.tag);
}

/** What another device changed. */
export function applySharedValues(
    store: WatchSyncStore | undefined,
    entries: WatchSyncEntry[]
) {
    for (const entry of entries) {
        const key = KEYS.filter((k) => k === entry.key)[0];
        if (key && entry.tag) writeSharedValue(store, key, entry.tag);
    }
}
