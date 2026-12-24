import { Injectable, inject } from '@angular/core';
import {
    XtreamApiService,
    type XtreamContentItem,
} from '@iptvnator/portal/xtream/data-access';
import {
    isHiddenChannel,
    MatchFinder,
    readHidden,
    sportsChannels,
    type EpgItem,
    type FoundMatch,
    type GuideProgram,
} from '@iptvnator/shared/interfaces';
import { MimetSourceCatalogService } from './mimet-source-catalog.service';

const AT_ONCE = 4;
/** Broadcasts asked per channel: about a day of a sports channel. */
const PROGRAMS = 30;
/** A guide changes little within a match; reading it again takes a while. */
const KEEP_MS = 60 * 60_000;

export interface MimetMatchChannel {
    readonly id: number;
    readonly name: string;
    readonly category: string;
    readonly logo?: string;
}

export interface MimetMatches {
    readonly matches: readonly FoundMatch<MimetMatchChannel>[];
    readonly done: number;
    readonly total: number;
    /** Channels whose guide holds nothing at all. */
    readonly empty: number;
}

export function guidePrograms(items: readonly EpgItem[]): GuideProgram[] {
    const time = (seconds: string, text: string) => {
        const value = Number(seconds) * 1000;
        return value > 0 ? value : Date.parse(text);
    };
    return items.map((item) => ({
        title: item.title,
        start: time(item.start_timestamp, item.start),
        end: time(item.stop_timestamp, item.stop || item.end),
    }));
}

/** Mimet "Bugünkü maçlar": today's matches in the sports channels' guide. */
@Injectable({ providedIn: 'root' })
export class MimetMatchesService {
    private readonly api = inject(XtreamApiService);
    private readonly catalog = inject(MimetSourceCatalogService);
    private kept: { id: string; at: number; result: MimetMatches } | null =
        null;

    keptResult(playlistId: string, now = Date.now()): MimetMatches | null {
        const kept = this.kept;
        return kept?.id === playlistId && now - kept.at < KEEP_MS
            ? kept.result
            : null;
    }

    /** `show` is called as channels answer, so the list fills meanwhile. */
    async load(
        playlistId: string,
        signal: AbortSignal,
        show: (progress: MimetMatches) => void,
        now = Date.now()
    ): Promise<MimetMatches> {
        const credentials = await this.catalog.credentials(playlistId);
        const channels = sportsChannels(await this.channels(playlistId));
        const finder = new MatchFinder<MimetMatchChannel>(now);
        let next = 0;
        let done = 0;
        let empty = 0;
        let failed = 0;
        const progress = (): MimetMatches => ({
            matches: finder.list(),
            done,
            total: channels.length,
            empty,
        });
        const worker = async () => {
            while (credentials && next < channels.length && !signal.aborted) {
                const channel = channels[next++];
                try {
                    const programs = guidePrograms(
                        await this.api.getShortEpg(
                            credentials,
                            channel.id,
                            PROGRAMS,
                            { signal, suppressErrorLog: true }
                        )
                    );
                    if (programs.length === 0) empty++;
                    finder.add(channel, programs, channel.name);
                } catch {
                    failed++;
                }
                if (signal.aborted) return;
                done++;
                show(progress());
            }
        };
        await Promise.all(Array.from({ length: AT_ONCE }, worker));
        signal.throwIfAborted();
        if (channels.length > 0 && failed === channels.length)
            throw new Error('No programme guide');
        const result = progress();
        this.kept = { id: playlistId, at: now, result };
        return result;
    }

    private async channels(playlistId: string): Promise<MimetMatchChannel[]> {
        const categories = await this.catalog.categories(playlistId, 'live');
        const items = await this.catalog.items(playlistId, 'live', categories);
        const hidden = readHidden(window.localStorage, playlistId);
        const idOf = (item: XtreamContentItem) =>
            Number(item.xtream_id ?? item.stream_id);
        return items
            .filter((item) => !isHiddenChannel(hidden, idOf(item)))
            .map((item) => ({
                id: idOf(item),
                name: item.title ?? item.name ?? '',
                category: categories.get(String(item.category_id))?.name ?? '',
                logo: item.poster_url || item.stream_icon || undefined,
            }));
    }
}
