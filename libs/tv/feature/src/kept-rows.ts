import { useEffect, useRef, useState } from 'preact/hooks';
import { isHiddenCategory } from '@iptvnator/shared/interfaces';
import type { Media } from '@iptvnator/tv/util';
import { hiddenOf, onHiddenChange } from './hidden-content';
import type { HomeRow } from './home-rows';

/**
 * Mimet: Home shows the rows of the last visit at once. Gathering them anew
 * takes seconds to minutes, as the provider answers slowly, and until then
 * the owner saw an empty screen. Each row gives way to its new version when
 * that arrives. Kept per source in localStorage, about 20 KB.
 */
const PREFIX = 'mimet:home-rows:';
const VERSION = 1;
/** A row that no visit renewed for this long is no longer shown. */
export const KEEP_ROW_MS = 30 * 24 * 60 * 60 * 1000;
const SAVE_AFTER_MS = 5_000;
const MAX_ROWS = 12;
/** What playing and Details need from the provider's own entry. */
const RAW_KEYS = ['stream_id', 'series_id', 'container_extension', 'name'];

export interface KeptRow extends HomeRow {
    at: number;
}

function slim(item: Media): Media {
    const raw = (item.raw ?? {}) as Record<string, unknown>;
    const kept: Record<string, unknown> = {};
    RAW_KEYS.forEach((key) => {
        if (raw[key] !== undefined) kept[key] = raw[key];
    });
    return {
        id: item.id,
        sourceId: item.sourceId,
        providerId: item.providerId,
        kind: item.kind,
        title: item.title,
        poster: item.poster,
        category: item.category,
        year: item.year,
        raw: kept,
    };
}

export function readKeptRows(
    sourceId: string,
    now = Date.now(),
    store: Pick<Storage, 'getItem'> = localStorage
): KeptRow[] {
    try {
        const value = JSON.parse(store.getItem(PREFIX + sourceId) ?? 'null');
        if (!value || value.v !== VERSION || !Array.isArray(value.rows))
            return [];
        const hidden = hiddenOf(sourceId);
        return (value.rows as KeptRow[])
            .filter((row) => row && row.id && now - row.at < KEEP_ROW_MS)
            .map((row) => ({
                ...row,
                items: (row.items ?? []).filter(
                    (item) =>
                        item &&
                        item.sourceId === sourceId &&
                        !(
                            item.category &&
                            isHiddenCategory(hidden, item.kind, item.category)
                        )
                ),
            }))
            .filter((row) => row.items.length > 0);
    } catch {
        return [];
    }
}

/** The kept rows in their place, each replaced by its new version. */
export function mergeKeptRows<T extends HomeRow>(
    kept: T[],
    live: HomeRow[]
): HomeRow[] {
    if (!kept.length) return live;
    const fresh: Record<string, HomeRow> = {};
    live.forEach((row) => (fresh[row.id] = row));
    const known: Record<string, true> = {};
    const out: HomeRow[] = kept.map((row) => {
        known[row.id] = true;
        return fresh[row.id] ?? row;
    });
    // A new row goes after the one it follows among the live rows.
    live.forEach((row, n) => {
        if (known[row.id]) return;
        known[row.id] = true;
        const before = n ? live[n - 1].id : '';
        let at = -1;
        out.forEach((shown, i) => {
            if (shown.id === before) at = i;
        });
        out.splice(at + 1, 0, row);
    });
    return out;
}

export function saveKeptRows(
    sourceId: string,
    rows: HomeRow[],
    live: HomeRow[],
    now = Date.now(),
    store: Pick<Storage, 'setItem'> = localStorage
) {
    const fresh: Record<string, true> = {};
    live.forEach((row) => (fresh[row.id] = true));
    try {
        store.setItem(
            PREFIX + sourceId,
            JSON.stringify({
                v: VERSION,
                rows: rows.slice(0, MAX_ROWS).map((row) => ({
                    id: row.id,
                    title: row.title,
                    ranked: row.ranked,
                    at: fresh[row.id] ? now : ((row as KeptRow).at ?? now),
                    items: row.items.map(slim),
                })),
            })
        );
    } catch {
        // A full TV gathers them anew at the next start, as before.
    }
}

/** Live Home rows over those of the last visit. */
export function useKeptRows(sourceId: string, live: HomeRow[]): HomeRow[] {
    const [, setRevision] = useState(0);
    const held = useRef<{ sourceId: string; rows: KeptRow[] }>({
        sourceId: '',
        rows: [],
    });
    if (held.current.sourceId !== sourceId)
        held.current = {
            sourceId,
            // Automated checks drive a Home without a last visit.
            rows:
                sourceId && !navigator.webdriver ? readKeptRows(sourceId) : [],
        };
    useEffect(
        () =>
            onHiddenChange(() => {
                held.current = {
                    sourceId: held.current.sourceId,
                    rows: readKeptRows(held.current.sourceId),
                };
                setRevision((n) => n + 1);
            }),
        []
    );
    const rows = mergeKeptRows(held.current.rows, live);
    const latest = useRef({ rows, live });
    latest.current = { rows, live };
    const fingerprint = live
        .map((row) => `${row.id}:${row.items.map((i) => i.id).join(',')}`)
        .join('\n');
    useEffect(() => {
        if (!sourceId || !live.length) return;
        const timer = setTimeout(
            () =>
                saveKeptRows(
                    sourceId,
                    latest.current.rows,
                    latest.current.live
                ),
            SAVE_AFTER_MS
        );
        return () => clearTimeout(timer);
    }, [sourceId, fingerprint]);
    return rows;
}
