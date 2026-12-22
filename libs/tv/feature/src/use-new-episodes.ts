import { useEffect, useRef, useState } from 'preact/hooks';
import { tvLog } from '@iptvnator/tv/data-access';
import {
    dueSeries,
    followedSeries,
    hasNewEpisodes,
    markSeen,
    recordCount,
    type EpisodeCounts,
    type Media,
} from '@iptvnator/tv/util';
import type { HomeRow } from './home-rows';
import type { TvModel } from './use-tv';

/**
 * Mimet "Yeni bölüm": while Home sits idle, followed series are checked
 * one at a time (at most every six hours each) and a series whose
 * provider lists more episodes than when it was last opened gets a badge
 * and a "Yeni bölümler" row. Nothing runs during playback.
 */
const KEY = 'mimet:episode-counts:';
const EVERY_MS = 6 * 60 * 60 * 1000;
const START_MS = 15000;
const GAP_MS = 2500;

function read(sourceId: string): EpisodeCounts {
    try {
        const value = JSON.parse(localStorage.getItem(KEY + sourceId) ?? '{}');
        return value && typeof value === 'object' ? value : {};
    } catch {
        return {};
    }
}

function write(sourceId: string, counts: EpisodeCounts) {
    try {
        localStorage.setItem(KEY + sourceId, JSON.stringify(counts));
    } catch {
        // A full TV forgets counts; the next check starts again.
    }
    listeners.slice().forEach((listener) => listener());
}

const listeners: (() => void)[] = [];

export function onEpisodeCounts(listener: () => void) {
    listeners.push(listener);
    return () => {
        const index = listeners.indexOf(listener);
        if (index >= 0) listeners.splice(index, 1);
    };
}

export const episodeCountsOf = read;
export const saveEpisodeCounts = write;

export function useNewEpisodes(tv: TvModel) {
    const sourceId = tv.data.activeId;
    const [counts, setCounts] = useState(() => read(sourceId));
    const latest = useRef(tv);
    latest.current = tv;
    const save = (change: (c: EpisodeCounts) => EpisodeCounts) => {
        const next = change(read(sourceId));
        write(sourceId, next);
        setCounts(next);
    };
    useEffect(() => {
        setCounts(read(sourceId));
        // Another device may have seen episodes too (use-watch-sync).
        return onEpisodeCounts(() => setCounts(read(sourceId)));
    }, [sourceId]);
    // Opening a series (or playing its episode) clears its badge.
    const opened =
        tv.route.view === 'detail' && tv.route.item?.kind === 'series'
            ? tv.route.item.id
            : tv.playing?.kind === 'episode'
              ? tv.playing.parentId
              : undefined;
    useEffect(() => {
        if (opened && hasNewEpisodes(read(sourceId)[opened]))
            save((c) => markSeen(c, opened));
    }, [opened]);
    const idle = tv.route.view === 'home' && !tv.playing && !!tv.ready;
    const client = tv.guideClient;
    useEffect(() => {
        if (!idle || !client || !sourceId) return;
        const abort = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        const next = (queue: Media[]) => {
            const series = queue[0];
            if (!series || abort.signal.aborted) return;
            // A saved series carries the episode list of the day it was
            // saved; drop it so the provider is asked again.
            const raw = { ...series.raw };
            delete raw.details;
            client
                .episodes({ ...series, raw }, abort.signal)
                .then((episodes) => {
                    if (abort.signal.aborted || !episodes.length) return;
                    save((c) =>
                        recordCount(c, series.id, episodes.length, Date.now())
                    );
                })
                .catch(() => {
                    if (!abort.signal.aborted)
                        tvLog().warn('home', 'New-episode check failed');
                })
                .then(() => {
                    timer = setTimeout(() => next(queue.slice(1)), GAP_MS);
                });
        };
        timer = setTimeout(() => {
            const data = latest.current.data;
            next(
                dueSeries(
                    followedSeries(data, sourceId),
                    read(sourceId),
                    Date.now(),
                    EVERY_MS
                )
            );
        }, START_MS);
        return () => {
            clearTimeout(timer);
            abort.abort();
        };
    }, [idle, client, sourceId]);
    const fresh = followedSeries(tv.data, sourceId).filter((item) =>
        hasNewEpisodes(counts[item.id])
    );
    const row: HomeRow | undefined = fresh.length
        ? { id: 'new-episodes', title: 'Yeni bölümler', items: fresh }
        : undefined;
    return {
        row,
        badge: (item: Media) =>
            item.kind === 'series' && hasNewEpisodes(counts[item.id])
                ? 'Yeni bölüm'
                : undefined,
    };
}
