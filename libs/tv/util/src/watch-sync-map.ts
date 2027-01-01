import {
    parseWatchSyncKey,
    watchSyncAccount,
    watchSyncKey,
    type WatchSyncAccount,
    type WatchSyncEntry,
    type WatchSyncMeta,
} from '@iptvnator/shared/interfaces';
import {
    identity,
    recordProgress,
    type Media,
    type Progress,
    type Source,
    type UserData,
} from './index';
import { watchPercent } from './watch-state';

/**
 * Mimet: how the TV's saved positions map to the shared watch sync
 * (libs/shared/interfaces/src/lib/watch-sync.ts) and back. Only Xtream
 * films and episodes take part: their ids are the provider's, so every
 * device on the same account names them the same way.
 */

export interface TvWatchSyncGroup {
    account: WatchSyncAccount;
    sources: Source[];
}

/** One group per Xtream account; two sources of the same account share it. */
export function tvWatchSyncGroups(data: UserData): TvWatchSyncGroup[] {
    const groups: Record<string, TvWatchSyncGroup> = {};
    for (const source of data.sources) {
        if (source.provider !== 'xtream') continue;
        const account = watchSyncAccount(
            source.url,
            source.username,
            source.password
        );
        if (!account) continue;
        const group = groups[account.id] || { account, sources: [] };
        group.sources.push(source);
        groups[account.id] = group;
    }
    return Object.keys(groups).map((id) => groups[id]);
}

function identityParts(id: string | undefined): string[] {
    try {
        const parts = JSON.parse(id || '');
        return Array.isArray(parts) ? parts.map(String) : [];
    } catch {
        return [];
    }
}

const text = (value: unknown) =>
    value === undefined || value === null ? '' : String(value);

function metaFor(item: Media): WatchSyncMeta | undefined {
    const raw = (item.raw || {}) as Record<string, unknown>;
    const ext = text(raw['container_extension']) || undefined;
    if (item.kind === 'movie')
        return {
            kind: 'movie',
            title: item.title,
            poster: item.poster,
            backdrop: item.backdrop,
            ext,
        };
    // Episode identity: [source, provider, 'episode', 'series:season:episode'].
    const path = (identityParts(item.id)[3] || '').split(':');
    if (path.length < 3) return undefined;
    return {
        kind: 'episode',
        title: item.title,
        poster: item.poster,
        backdrop: item.backdrop,
        ext,
        series: path[0],
        seriesTitle: item.seriesTitle,
        season: path[1],
        episode: item.episode,
    };
}

/** The TV's films and episodes of these sources, as sync entries. */
export function tvWatchSyncEntries(
    data: UserData,
    sources: Source[]
): WatchSyncEntry[] {
    const ids: Record<string, true> = {};
    sources.forEach((source) => (ids[source.id] = true));
    const out: Record<string, WatchSyncEntry> = {};
    Object.keys(data.positions).forEach((id) => {
        const progress = data.positions[id];
        const item = progress && progress.item;
        if (!item || !ids[item.sourceId]) return;
        if (item.kind !== 'movie' && item.kind !== 'episode') return;
        if (!item.providerId) return;
        const key = watchSyncKey(item.kind, item.providerId);
        const watched = !progress.reset && watchPercent(progress) >= 90;
        const entry: WatchSyncEntry = {
            key,
            seconds: progress.reset ? 0 : progress.seconds,
            duration: progress.duration,
            watched,
            updated: progress.updated,
            meta: metaFor(item),
        };
        const known = out[key];
        if (!known || known.updated < entry.updated) out[key] = entry;
    });
    return Object.keys(out).map((key) => out[key]);
}

/** A title this TV never opened, built from what the other device sent. */
function mediaFrom(source: Source, entry: WatchSyncEntry): Media | undefined {
    const parsed = parseWatchSyncKey(entry.key);
    const meta = entry.meta;
    // A film needs only its id; its name is looked up (use-missing-titles).
    if (!parsed || (!meta && parsed.kind !== 'movie')) return undefined;
    const raw: Record<string, unknown> = {};
    if (meta && meta.ext) raw['container_extension'] = meta.ext;
    if (parsed.kind === 'movie') {
        raw['stream_id'] = parsed.id;
        return {
            id: identity(source, 'movie', parsed.id),
            sourceId: source.id,
            providerId: parsed.id,
            kind: 'movie',
            title: meta ? meta.title : '',
            poster: meta && meta.poster,
            backdrop: meta && meta.backdrop,
            raw,
        };
    }
    if (!meta || !meta.series || !meta.season) return undefined;
    raw['id'] = parsed.id;
    raw['season'] = meta.season;
    if (meta.episode) raw['episode_num'] = meta.episode;
    return {
        id: identity(
            source,
            'episode',
            `${meta.series}:${meta.season}:${parsed.id}`
        ),
        sourceId: source.id,
        providerId: parsed.id,
        kind: 'episode',
        title: meta.title,
        poster: meta.poster,
        backdrop: meta.backdrop,
        parentId: identity(source, 'series', meta.series),
        seriesTitle: meta.seriesTitle,
        season: Number(meta.season) || undefined,
        episode: meta.episode,
        raw,
    };
}

/** Saves what another device played; never replaces something newer here. */
export function applyTvWatchSync(
    data: UserData,
    sources: Source[],
    entries: WatchSyncEntry[]
): UserData {
    const ids: Record<string, true> = {};
    sources.forEach((source) => (ids[source.id] = true));
    const local: Record<string, Progress> = {};
    Object.keys(data.positions).forEach((id) => {
        const p = data.positions[id];
        if (!p || !p.item || !ids[p.item.sourceId] || !p.item.providerId)
            return;
        if (p.item.kind !== 'movie' && p.item.kind !== 'episode') return;
        const key = watchSyncKey(p.item.kind, p.item.providerId);
        if (!local[key] || local[key].updated < p.updated) local[key] = p;
    });
    let next = data;
    for (const entry of entries) {
        const mine = local[entry.key];
        if (mine && mine.updated >= entry.updated) continue;
        const item =
            (mine && mine.item) || (sources[0] && mediaFrom(sources[0], entry));
        if (!item) continue;
        const duration = entry.duration || (mine ? mine.duration : 0);
        const progress: Progress = {
            item,
            seconds: entry.watched
                ? Math.max(entry.seconds, duration)
                : entry.seconds,
            duration,
            updated: entry.updated,
            revision: mine ? mine.revision : undefined,
        };
        if (entry.watched) progress.watched = true;
        else if (!entry.seconds) progress.reset = true;
        next = recordProgress(next, progress);
    }
    return next;
}
