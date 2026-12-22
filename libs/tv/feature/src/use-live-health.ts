import { useEffect, useRef, useState } from 'preact/hooks';
import { tvLog, UNPLAYABLE } from '@iptvnator/tv/data-access';
import {
    backupChannels,
    channelBaseName,
    type Media,
} from '@iptvnator/tv/util';
import type { TvModel } from './use-tv';

/**
 * Mimet stream health: a live channel that still fails after the player's
 * own retries is marked "yanıt vermedi" for six hours, and the same
 * channel from another stream (HD/FHD/backup copy) starts in its place.
 * At most three channels are tried in a row, so nothing loops.
 */
const DEAD_KEY = 'mimet:dead-channels';
const DEAD_MS = 6 * 60 * 60 * 1000;
const SEARCH_MS = 20000;
const MAX_TRIES = 3;

function readDead(): Record<string, number> {
    try {
        const value = JSON.parse(localStorage.getItem(DEAD_KEY) ?? '{}');
        return value && typeof value === 'object' ? value : {};
    } catch {
        return {};
    }
}

function writeDead(change: (dead: Record<string, number>) => void) {
    const dead = readDead();
    const now = Date.now();
    Object.keys(dead).forEach((id) => {
        if (!(now - dead[id] < DEAD_MS)) delete dead[id];
    });
    change(dead);
    try {
        localStorage.setItem(DEAD_KEY, JSON.stringify(dead));
    } catch {
        // A full TV keeps the mark for this session only.
    }
}

const NAMES_KEY = 'mimet:dead-names';

/** Mimet source health: names of the channels marked dead, for Settings. */
function rememberName(item: Media) {
    try {
        const names = JSON.parse(localStorage.getItem(NAMES_KEY) ?? '{}');
        const dead = readDead();
        const kept: Record<string, string> = {};
        Object.keys(names || {}).forEach((id) => {
            if (dead[id]) kept[id] = names[id];
        });
        kept[item.id] = item.title;
        localStorage.setItem(NAMES_KEY, JSON.stringify(kept));
    } catch {
        // Without names Settings shows the count only.
    }
}

/** Channels that failed in the last six hours, newest first. */
export function deadChannels(): { id: string; title: string; at: number }[] {
    const dead = readDead();
    let names: Record<string, string> = {};
    try {
        names = JSON.parse(localStorage.getItem(NAMES_KEY) ?? '{}') || {};
    } catch {
        names = {};
    }
    const now = Date.now();
    return Object.keys(dead)
        .filter((id) => now - dead[id] < DEAD_MS)
        .map((id) => ({ id, title: names[id] || '', at: dead[id] }))
        .sort((a, b) => b.at - a.at);
}

export function isDeadChannel(id: string) {
    const at = readDead()[id];
    return !!at && Date.now() - at < DEAD_MS;
}

/** Errors that mean the stream itself did not play. */
export function isStreamFailure(message: string) {
    return (
        message === UNPLAYABLE ||
        message.indexOf('Playback did not start') === 0 ||
        message.indexOf('Playback could not be resolved') === 0
    );
}

async function findBackup(
    tv: TvModel,
    failed: Media,
    skip: string[],
    signal: AbortSignal
) {
    const nearby = backupChannels(
        failed,
        [...tv.catalog.items, ...tv.data.favorites],
        skip
    );
    if (nearby.length || !tv.guideClient) return nearby[0];
    const query = channelBaseName(failed.title);
    if (query.length < 2) return undefined;
    const found = await tv.guideClient.catalog('live', '', 0, query, signal);
    return backupChannels(failed, found.items, skip)[0];
}

export function useLiveHealth(tv: TvModel) {
    const [notice, setNotice] = useState('');
    const tried = useRef<string[]>([]);
    const busy = useRef(false);
    const playing = tv.playing?.kind === 'live' ? tv.playing : undefined;
    const confirmed = !!tv.player.current?.hasConfirmedPlayback;
    const latest = useRef(tv);
    latest.current = tv;
    useEffect(() => {
        if (!playing || !confirmed) return;
        if (isDeadChannel(playing.id))
            writeDead((dead) => delete dead[playing.id]);
        tried.current = [];
    }, [playing?.id, confirmed]);
    useEffect(() => {
        if (!playing || confirmed || busy.current) return;
        if (!tv.error || !isStreamFailure(tv.error)) return;
        writeDead((dead) => (dead[playing.id] = Date.now()));
        rememberName(playing);
        if (tried.current.length >= MAX_TRIES) return;
        tried.current.push(playing.id);
        busy.current = true;
        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), SEARCH_MS);
        findBackup(tv, playing, tried.current, abort.signal)
            .then((backup) => {
                const now = latest.current;
                if (!backup || now.playing?.id !== playing.id) return;
                tried.current.push(backup.id);
                tvLog().warn('player', 'Live channel failed; trying a backup');
                setNotice(
                    `${playing.title} yanıt vermedi. Yedek yayına geçildi: ${backup.title}`
                );
                now.setError('');
                now.setSelected(backup);
                void now.play(
                    backup,
                    now.playingCategory,
                    now.playbackOrigin ?? ''
                );
            })
            .catch(() => undefined)
            .finally(() => {
                clearTimeout(timer);
                busy.current = false;
            });
    }, [tv.error, playing?.id]);
    useEffect(() => {
        if (!notice) return;
        const timer = setTimeout(() => setNotice(''), 9000);
        return () => clearTimeout(timer);
    }, [notice]);
    return notice;
}
