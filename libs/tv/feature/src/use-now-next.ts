import { useEffect, useState } from 'preact/hooks';
import { nowNext, type Media, type Program } from '@iptvnator/tv/util';
import type { TvModel } from './use-tv';

/**
 * Mimet: schedules the TV already fetched, kept for 15 minutes so the
 * channel list and the player can say what is on now without asking the
 * provider again. Only one request at a time, and only for the channel
 * on screen: the owner's TV stays as light as before.
 */
const FRESH_MS = 15 * 60 * 1000;
const MAX = 80;
const guides = new Map<string, { programs: Program[]; at: number }>();
let revision = 0;
const listeners = new Set<() => void>();

export function rememberGuide(id: string, programs: Program[]) {
    if (!id || !programs.length) return;
    guides.delete(id);
    guides.set(id, { programs, at: Date.now() });
    if (guides.size > MAX) guides.delete(guides.keys().next().value as string);
    revision++;
    listeners.forEach((listener) => listener());
}

export function cachedGuide(id: string | undefined) {
    const entry = id ? guides.get(id) : undefined;
    return entry && Date.now() - entry.at < FRESH_MS
        ? entry.programs
        : undefined;
}

export function cachedNowNext(id: string | undefined, at = Date.now()) {
    const programs = cachedGuide(id);
    return programs ? nowNext(programs, at) : undefined;
}

/** Re-renders when any schedule is remembered, and every 30 s. */
export function useGuideRevision() {
    const [, setTick] = useState(0);
    useEffect(() => {
        const listener = () => setTick(revision);
        listeners.add(listener);
        const timer = setInterval(() => setTick((n) => n + 1), 30000);
        return () => {
            listeners.delete(listener);
            clearInterval(timer);
        };
    }, []);
}

/** Feeds the cache from the selected channel and fetches the playing one. */
export function useNowNextFeed(tv: TvModel) {
    const selected = tv.selected;
    useEffect(() => {
        if (selected?.kind === 'live' && tv.epg.length)
            rememberGuide(selected.id, tv.epg);
    }, [tv.epg]);
    const playing: Media | undefined =
        tv.playing?.kind === 'live' ? tv.playing : undefined;
    const client = tv.guideClient;
    const [tick, setTick] = useState(0);
    useEffect(() => {
        if (!playing || !client || !tv.data.epg || !client.capabilities.epg)
            return;
        const known = cachedNowNext(playing.id);
        // Ask again only when nothing is known or the known show ended.
        if (known?.now) {
            const wait = Math.max(5000, known.now.end - Date.now() + 2000);
            const timer = setTimeout(() => setTick((n) => n + 1), wait);
            return () => clearTimeout(timer);
        }
        if (known) return;
        const abort = new AbortController();
        const timer = setTimeout(() => {
            client
                .epg(playing, abort.signal)
                .then((programs) => rememberGuide(playing.id, programs))
                .catch(() => undefined);
        }, 1200);
        return () => {
            clearTimeout(timer);
            abort.abort();
        };
    }, [playing?.id, client, tv.data.epg, tick]);
}
