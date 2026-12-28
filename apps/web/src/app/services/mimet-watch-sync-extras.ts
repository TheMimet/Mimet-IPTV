import {
    SUBTITLE_SIZE_NORMAL,
    SYNC_SETTING_AUDIO,
    SYNC_SETTING_SUBSIZE,
    SYNC_SETTING_TEXT,
    applySharedValues,
    favoriteSyncKey,
    parseFavoriteSyncKey,
    sharedValueTags,
    syncLanguage,
    type Playlist,
    type WatchSyncEntry,
    type WatchSyncFavoriteMeta,
    type WatchSyncLog,
} from '@iptvnator/shared/interfaces';
import type { IXtreamDataSource } from '@iptvnator/portal/xtream/data-access';
import {
    applyHomeSettings,
    homeSettings,
    type HomeSettings,
} from './mimet-sync-home';
import {
    readSubtitleStyle,
    writeSubtitleStyle,
} from '../settings/subtitle-style.util';

/**
 * Mimet: "Listem" (favorites) and the viewing settings (dub and subtitle
 * language, subtitle size) in the shared sync with the TV and the other
 * apps (watch-sync in shared interfaces).
 */

/** Same keys as the embedded player's remembered languages. */
export const AUDIO_LANGUAGE_KEY = 'mimet.preferredAudioLanguage';
export const SUBTITLE_LANGUAGE_KEY = 'mimet.preferredSubtitleLanguage';
/** Mirror of the subtitle size for the Android built-in player. */
export const SUBTITLE_SIZE_KEY = 'mimet.subtitleSize';

export interface SettingsAccess {
    home: HomeSettings;
    extraOptions(): string | undefined;
    saveExtraOptions(value: string): Promise<void>;
}

function read(storage: Storage, key: string): string {
    try {
        return storage.getItem(key) || '';
    } catch {
        return '';
    }
}

function contentKind(type: unknown): 'movie' | 'series' | 'live' | null {
    return type === 'movie' || type === 'series' || type === 'live'
        ? type
        : null;
}

/** This app's favorites of the account's playlists, with their change times. */
export async function favoriteEntries(
    dataSource: IXtreamDataSource,
    playlists: Playlist[],
    log: WatchSyncLog
): Promise<WatchSyncEntry[]> {
    const metas = new Map<string, WatchSyncFavoriteMeta>();
    for (const playlist of playlists) {
        const rows = await dataSource.getFavorites(playlist._id);
        for (const row of rows) {
            const kind = contentKind(row.type);
            const id = Number(row.xtream_id);
            if (!kind || !Number.isFinite(id) || id <= 0) continue;
            const meta: WatchSyncFavoriteMeta = {
                kind,
                title: row.title || row.name || '',
            };
            const poster = row.poster_url || row.stream_icon;
            if (poster) meta.poster = poster;
            metas.set(favoriteSyncKey(kind, id), meta);
        }
    }
    const entries = log.observe([...metas.keys()].map((key) => ({ key })));
    for (const entry of entries) {
        const meta = metas.get(entry.key);
        if (entry.watched && meta) entry.favorite = meta;
    }
    return entries;
}

/** Dub and subtitle language and subtitle size, as set on this device. */
export function settingEntries(
    storage: Storage,
    settings: SettingsAccess,
    log: WatchSyncLog
): WatchSyncEntry[] {
    const present: { key: string; tag: string }[] = [];
    const audio = syncLanguage(read(storage, AUDIO_LANGUAGE_KEY));
    const text = syncLanguage(read(storage, SUBTITLE_LANGUAGE_KEY));
    if (audio && audio !== 'off')
        present.push({ key: SYNC_SETTING_AUDIO, tag: audio });
    if (text) present.push({ key: SYNC_SETTING_TEXT, tag: text });
    const options = settings.extraOptions();
    const size = readSubtitleStyle(options).size;
    // The phone's built-in player reads it from here (no settings access).
    try {
        storage.setItem(SUBTITLE_SIZE_KEY, String(size));
    } catch {
        // Storage unavailable: the built-in player keeps its own size.
    }
    // The default size writes no line: only a size someone picked travels.
    if (/^\s*sub-font-size\s*=/im.test(options ?? ''))
        present.push({ key: SYNC_SETTING_SUBSIZE, tag: String(size) });
    present.push(...homeSettings(settings.home, log));
    present.push(...sharedValueTags(storage));
    return log.observe(present, false);
}

/** Adds and removes favorites another device changed. */
export async function applyFavorites(
    dataSource: IXtreamDataSource,
    sqlite: boolean,
    playlistId: string,
    entries: WatchSyncEntry[]
): Promise<number> {
    let changed = 0;
    for (const entry of entries) {
        const parsed = parseFavoriteSyncKey(entry.key);
        const id = Number(parsed?.id);
        if (!parsed || !Number.isFinite(id)) continue;
        const content = await dataSource
            .getContentByXtreamId(id, playlistId, parsed.kind)
            .catch(() => null);
        const portable =
            await dataSource.supportsPortableFavorites?.(playlistId);
        const contentId = content?.id ?? (!sqlite || portable ? id : null);
        // The desktop has no row for a title its list does not hold.
        if (contentId == null) continue;
        const ref = { id: contentId, providerId: id, type: parsed.kind };
        const present = await dataSource
            .isFavorite(ref, playlistId)
            .catch(() => entry.watched);
        if (present === entry.watched) continue;
        try {
            if (entry.watched) await dataSource.addFavorite(ref, playlistId);
            else await dataSource.removeFavorite(ref, playlistId);
            changed++;
        } catch {
            // Tried again when the other device changes it next time.
        }
    }
    return changed;
}

/** Settings another device changed, saved as this app's own. */
export async function applySettings(
    storage: Storage,
    settings: SettingsAccess,
    entries: WatchSyncEntry[]
): Promise<void> {
    await applyHomeSettings(settings.home, entries);
    applySharedValues(storage, entries);
    for (const entry of entries) {
        const value = entry.tag || '';
        try {
            if (entry.key === SYNC_SETTING_AUDIO && value)
                storage.setItem(AUDIO_LANGUAGE_KEY, value);
            if (entry.key === SYNC_SETTING_TEXT && value)
                storage.setItem(SUBTITLE_LANGUAGE_KEY, value);
        } catch {
            // Storage unavailable: the choice stays on the other device.
        }
        const size = Number(value);
        if (entry.key === SYNC_SETTING_SUBSIZE && size >= 10 && size <= 120) {
            const options = settings.extraOptions();
            const style = readSubtitleStyle(options);
            if (style.size === Math.round(size)) continue;
            let next = writeSubtitleStyle(options, {
                ...style,
                size: Math.round(size),
            });
            // Keep even the normal size written, so it is known as chosen.
            if (!/^\s*sub-font-size\s*=/im.test(next))
                next = `${next}${next ? '\n' : ''}sub-font-size=${SUBTITLE_SIZE_NORMAL}`;
            await settings.saveExtraOptions(next);
        }
    }
}
