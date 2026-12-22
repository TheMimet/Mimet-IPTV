import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { HorizontalRail } from '@iptvnator/tv/ui';

export interface StagedRow {
    id: string;
    title: string;
    ranked?: boolean;
    cards: () => ComponentChildren;
}

/** Rows built at once; the others follow as the viewer comes near. */
const FIRST_ROWS = 2;

/**
 * Home's rows, built one by one as they come near the screen. Building all
 * of them together, 85 posters, stalled the owner's TV for 1.7 s at start.
 * A row stays built, and one that is not keeps its place and its title. The
 * rows around the focused one are always built, so the remote finds them.
 */
export function HomeRowStages({
    rows,
    restoreKey,
}: {
    rows: StagedRow[];
    restoreKey: string;
}) {
    const root = useRef<HTMLDivElement>(null);
    const [built, setBuilt] = useState<Record<string, true>>({});
    const [height, setHeight] = useState(0);
    const order = rows.map((row) => row.id);
    const latest = useRef(order);
    latest.current = order;
    const build = (ids: string[]) =>
        setBuilt((known) => {
            const fresh = ids.filter((id) => id && !known[id]);
            if (!fresh.length) return known;
            const next = { ...known };
            fresh.forEach((id) => (next[id] = true));
            return next;
        });
    const around = (id: string) => {
        const at = latest.current.indexOf(id);
        if (at >= 0) build(latest.current.slice(Math.max(0, at - 1), at + 3));
    };
    const returning = rowOf(restoreKey);
    const shown = (id: string, index: number) =>
        index < FIRST_ROWS ||
        built[id] ||
        id === returning ||
        typeof IntersectionObserver === 'undefined';
    const waiting = rows.filter((row, n) => !shown(row.id, n));
    // Rows that arrive above others push them down; those stay built.
    const first = order.slice(0, FIRST_ROWS).join('\n');
    useEffect(() => build(first.split('\n')), [first]);
    useEffect(() => {
        if (returning) around(returning);
    }, [returning]);
    useEffect(() => {
        const element = root.current;
        if (!element || !waiting.length) return;
        const example = element.querySelector<HTMLElement>('.rail');
        if (example && !height) setHeight(example.offsetHeight);
        const observer = new IntersectionObserver(
            (entries) =>
                build(
                    entries
                        .filter((entry) => entry.isIntersecting)
                        .map(
                            (entry) =>
                                entry.target.getAttribute('data-row') ?? ''
                        )
                        // One row at a time: the next one is observed after.
                        .slice(0, 1)
                ),
            { root: element.closest('main'), rootMargin: '60% 0px' }
        );
        Array.from(element.querySelectorAll('[data-row-waiting]')).forEach(
            (row) => observer.observe(row)
        );
        return () => observer.disconnect();
    }, [waiting.map((row) => row.id).join('\n')]);
    return (
        <div
            ref={root}
            onFocusCapture={(event) =>
                around(
                    (event.target as Element)
                        .closest('[data-row]')
                        ?.getAttribute('data-row') ?? ''
                )
            }
        >
            {rows.map((row, n) =>
                shown(row.id, n) ? (
                    <section
                        key={row.id}
                        class={row.ranked ? 'ranked-row' : ''}
                        data-row={row.id}
                    >
                        <h2>{row.title}</h2>
                        <HorizontalRail label={row.title}>
                            <div class="rail" data-tv-horizontal>
                                {row.cards()}
                            </div>
                        </HorizontalRail>
                    </section>
                ) : (
                    <section
                        key={row.id}
                        class={row.ranked ? 'ranked-row' : ''}
                        data-row={row.id}
                        data-row-waiting
                    >
                        <h2>{row.title}</h2>
                        <div style={{ height: `${height || 340}px` }} />
                    </section>
                )
            )}
        </div>
    );
}

/** The row of a Home card's focus key, `["home", row, title]`. */
function rowOf(key: string): string | undefined {
    try {
        const parts = JSON.parse(key) as unknown;
        return Array.isArray(parts) && parts[0] === 'home'
            ? String(parts[1])
            : undefined;
    } catch {
        return undefined;
    }
}
