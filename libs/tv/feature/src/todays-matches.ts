import {
    isGeneralMatchChannel,
    isHiddenCategory,
    isHiddenChannel,
    isSportsName,
    MatchFinder,
    sportsChannels,
    type FoundMatch,
    type HiddenContent,
} from '@iptvnator/shared/interfaces';
import type { Media, ProviderClient } from '@iptvnator/tv/util';

/** Fewer channels than on a PC: each costs the TV a request and its reading. */
const CHANNEL_LIMIT = 45;
const AT_ONCE = 3;
/** Pages read per sports category where the list cannot be walked. */
const PAGES = 2;

export interface SportsChannel {
    name: string;
    category: string;
    media: Media;
}

async function channels(
    client: ProviderClient,
    hidden: HiddenContent,
    signal: AbortSignal
): Promise<SportsChannel[]> {
    const found: SportsChannel[] = [];
    const add = (media: Media, category: string) => {
        if (media.category && isHiddenCategory(hidden, 'live', media.category))
            return;
        if (isHiddenChannel(hidden, media.providerId)) return;
        found.push({ name: media.title, category, media });
    };
    const categories = client.categoryList
        ? await client.categoryList('live', signal)
        : (await client.catalog('live', '', 0, '', signal)).categories;
    if (client.eachTitle) {
        const names = new Map(categories.map((c) => [c.id, c.name]));
        const sports = new Map(
            categories.map((c) => [c.id, isSportsName(c.name)])
        );
        await client.eachTitle('live', signal, (title, _year, media) => {
            if (isSportsName(title) || isGeneralMatchChannel(title)) {
                const item = media();
                add(item, names.get(item.category ?? '') ?? '');
                return;
            }
            const item = media();
            if (sports.get(item.category ?? ''))
                add(item, names.get(item.category ?? '') ?? '');
        });
        return found;
    }
    for (const category of categories.filter((c) => isSportsName(c.name)))
        for (let page = 0; page < PAGES; page++) {
            const result = await client.catalog(
                'live',
                category.id,
                page,
                '',
                signal
            );
            result.items.forEach((item) => add(item, category.name));
            if ((page + 1) * (result.pageSize ?? 60) >= result.total) break;
        }
    return found;
}

export interface MatchProgress {
    matches: FoundMatch<Media>[];
    done: number;
    total: number;
    /** Channels whose guide holds nothing at all. */
    empty: number;
}

/** A guide changes little within a match; reading it again takes a while. */
const KEEP_MS = 90 * 60 * 1000;
let kept: { source: string; at: number; result: MatchProgress } | undefined;

export function keepMatches(source: string, result: MatchProgress) {
    kept = { source, at: Date.now(), result };
}
export function keptMatches(source: string): MatchProgress | undefined {
    return kept && kept.source === source && Date.now() - kept.at < KEEP_MS
        ? kept.result
        : undefined;
}

/**
 * Today's matches on the source's sports channels. `show` is called as the
 * channels answer, so the list fills while the rest is still read.
 */
export async function loadMatches(
    client: ProviderClient,
    hidden: HiddenContent,
    signal: AbortSignal,
    show: (progress: MatchProgress) => void,
    now = Date.now(),
    atOnce = AT_ONCE
): Promise<MatchProgress> {
    const list = sportsChannels(
        await channels(client, hidden, signal),
        CHANNEL_LIMIT
    );
    const finder = new MatchFinder<Media>(now);
    const progress: MatchProgress = {
        matches: [],
        done: 0,
        total: list.length,
        empty: 0,
    };
    let next = 0;
    let failed = 0;
    const worker = async () => {
        while (next < list.length && !signal.aborted) {
            const channel = list[next++].media;
            try {
                const programs = await (client.daySchedule
                    ? client.daySchedule(channel, signal)
                    : client.epg(channel, signal));
                if (!programs.length) progress.empty++;
                finder.add(channel, programs, channel.title);
            } catch {
                failed++;
            }
            if (signal.aborted) return;
            progress.done++;
            progress.matches = finder.list();
            show({ ...progress });
        }
    };
    const workers: Promise<void>[] = [];
    for (let i = 0; i < atOnce; i++) workers.push(worker());
    await Promise.all(workers);
    if (list.length && failed === list.length && !signal.aborted)
        throw new Error('No programme guide');
    return { ...progress };
}
