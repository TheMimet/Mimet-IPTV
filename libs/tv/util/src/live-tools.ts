import type { Media, Program } from './index';

/**
 * Mimet live TV helpers: now/next, catch-up windows, favorite channel
 * order and a backup channel for one that stopped answering. Pure, so the
 * owner's TV logic can be tested without a TV.
 */

/** Live category id of the viewer's own favorite channels. */
export const FAVORITE_CHANNELS = 'mimet:favorite-channels';

export interface NowNext {
    now?: Program;
    next?: Program;
    /** 0..1 through the programme on air. */
    progress: number;
}

export function nowNext(programs: Program[], at: number): NowNext {
    const sorted = programs
        .filter((p) => Number.isFinite(p.start) && p.end > p.start)
        .sort((a, b) => a.start - b.start);
    const index = sorted.findIndex((p) => p.start <= at && p.end > at);
    const now = index >= 0 ? sorted[index] : undefined;
    const next =
        index >= 0 ? sorted[index + 1] : sorted.find((p) => p.start > at);
    return {
        now,
        next,
        progress: now
            ? Math.min(1, Math.max(0, (at - now.start) / (now.end - now.start)))
            : 0,
    };
}

/** Days the provider keeps a channel's broadcasts; 0 without catch-up. */
export function archiveDays(channel: Media | undefined) {
    if (!channel || channel.kind !== 'live') return 0;
    const raw = channel.raw ?? {};
    if (String(raw.tv_archive ?? '') !== '1') return 0;
    const days = Number(raw.tv_archive_duration);
    return Number.isFinite(days) && days > 0 ? Math.min(days, 30) : 1;
}

/** A broadcast inside the archive window that has already started. */
export function canCatchUp(
    channel: Media | undefined,
    program: Program,
    at: number
) {
    const days = archiveDays(channel);
    return (
        days > 0 &&
        program.start <= at - 60000 &&
        program.start >= at - days * 86400000
    );
}

export interface CatchupInfo {
    channelId: string;
    streamId: string;
    start: number;
    end: number;
}

/** A catch-up broadcast plays like a film; progress is never saved for it. */
export function catchupMedia(
    channel: Media,
    program: Program,
    at: number
): Media {
    const end = Math.min(program.end, at);
    const catchup: CatchupInfo = {
        channelId: channel.id,
        streamId: channel.providerId,
        start: program.start,
        end: Math.max(end, program.start + 60000),
    };
    return {
        id: `catchup:${channel.id}:${program.start}`,
        sourceId: channel.sourceId,
        providerId: channel.providerId,
        kind: 'movie',
        title: program.title || channel.title,
        description: program.description,
        poster: channel.poster,
        categoryName: channel.title,
        raw: { catchup },
    };
}

export function catchupOf(item: Media | undefined): CatchupInfo | undefined {
    const value = item?.raw?.catchup as CatchupInfo | undefined;
    return value &&
        typeof value.streamId === 'string' &&
        Number.isFinite(value.start) &&
        Number.isFinite(value.end)
        ? value
        : undefined;
}

/** Favorite channels of one source, in the viewer's own order. */
export function orderChannels(channels: Media[], order: string[]) {
    const rank = (item: Media) => {
        const index = order.indexOf(item.id);
        return index < 0 ? order.length : index;
    };
    return channels
        .map((item, index) => ({ item, index }))
        .sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index)
        .map((entry) => entry.item);
}

/** The new order after moving one channel up (-1) or down (+1). */
export function moveChannel(ordered: Media[], id: string, delta: number) {
    const ids = ordered.map((item) => item.id);
    const from = ids.indexOf(id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= ids.length) return ids;
    ids.splice(from, 1);
    ids.splice(to, 0, id);
    return ids;
}

const QUALITY =
    /\b(u?hd|fhd|sd|4k|8k|uhd|hevc|h\.?26[45]|\d{3,4}p|\d{2}fps|raw|yedek|backup|alt|vip|orijinal|original)\b/g;
const FOLD: Record<string, string> = {
    ç: 'c',
    ğ: 'g',
    ı: 'i',
    i̇: 'i',
    ö: 'o',
    ş: 's',
    ü: 'u',
};

/**
 * A channel name without country prefix, quality tags and punctuation,
 * so "TR: Kanal 7 HD" and "Kanal 7 FHD" match. Timeshift (+1) stays.
 */
export function channelBaseName(title: string) {
    return title
        .toLowerCase()
        .replace(/[çğıöşü]|i̇/g, (c) => FOLD[c] ?? c)
        .replace(/^\s*[|[(]?\s*[a-z]{2,3}\s*[|\]):-]\s*/, '')
        .replace(/[[(][^\])]*[\])]/g, ' ')
        .replace(QUALITY, ' ')
        .replace(/[^a-z0-9+]+/g, ' ')
        .trim();
}

/** Other streams of the same channel, best guess first; never the failed one. */
export function backupChannels(
    failed: Media,
    candidates: Media[],
    skip: string[] = []
) {
    const base = channelBaseName(failed.title);
    if (!base) return [];
    const seen = new Set([failed.id, ...skip]);
    return candidates.filter((item) => {
        if (
            item.kind !== 'live' ||
            item.sourceId !== failed.sourceId ||
            seen.has(item.id) ||
            item.providerId === failed.providerId
        )
            return false;
        seen.add(item.id);
        return channelBaseName(item.title) === base;
    });
}
