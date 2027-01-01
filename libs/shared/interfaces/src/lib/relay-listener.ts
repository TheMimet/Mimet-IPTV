/**
 * Mimet: one live connection to the relay (ntfy), kept alive on home
 * networks that drop it without a word.
 *
 * An EventSource reconnects by itself only when it notices the break. After
 * a Wi-Fi gap, a TV standby or a stalled connect it can stay "open" or
 * "connecting" for good while nothing arrives any more, and the phone's
 * remote finds no TV. The relay sends a keepalive every 45 s, so silence
 * means a dead connection: it is closed and opened anew.
 *
 * Plain ES2015 without DOM types: runs on the LG TV (Chromium 53), in the
 * Angular app, and is compiled by web-backend.
 */

/** The part of the browser's EventSource used here. */
export interface RelaySource {
    // The browser's own handler types are not known without DOM types.
    onopen: unknown;
    onmessage: unknown;
    onerror: unknown;
    readyState: number;
    addEventListener?: unknown;
    close(): void;
}

export interface RelayListenerOptions {
    /** One relay line; `age` is how many seconds old it is. */
    line: (data: string, age: number) => void;
    /** Connected (again). */
    opened?: () => void;
    /** Closed and opened anew, with the reason, for the log. */
    lost?: (reason: 'refused' | 'silent' | 'stalled') => void;
    now?: () => number;
}

export interface RelayListener {
    close(): void;
    /** The app is back on screen: look at the connection at once. */
    wake(): void;
}

/** The relay speaks every 45 s; two missed turns mean a dead line. */
export const RELAY_SILENCE_MS = 110_000;
/** A connect that hangs this long is given up and started anew. */
export const RELAY_CONNECT_MS = 20_000;
const LOOK_EVERY_MS = 10_000;
/** Waits after a refusal; the last one repeats. */
const RETRY_MS = [5_000, 15_000, 30_000, 60_000];

export function listenToRelay(
    url: string,
    open: (url: string) => RelaySource,
    options: RelayListenerOptions
): RelayListener {
    const now = options.now || (() => Date.now());
    let source: RelaySource | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    let connected = false;
    let refusals = 0;
    /** When the connection last showed life, or was started. */
    let life = 0;
    /** The relay's clock minus this device's (ms), known once connected. */
    let skew: number | undefined;

    function drop() {
        if (source) source.close();
        source = undefined;
        connected = false;
    }
    function start() {
        if (retry) clearTimeout(retry);
        retry = undefined;
        if (closed) return;
        drop();
        life = now();
        const events = (source = open(url));
        const alive = () => {
            if (events !== source) return false;
            life = now();
            return true;
        };
        const up = () => {
            if (!alive() || connected) return;
            connected = true;
            refusals = 0;
            if (options.opened) options.opened();
        };
        events.onopen = up;
        events.onmessage = (event: { data: unknown }) => {
            if (!alive()) return;
            const data = String(event.data);
            const sent = relayTime(data);
            const age =
                sent && skew !== undefined ? (now() + skew) / 1000 - sent : 0;
            options.line(data, Math.max(0, age));
        };
        if (events.addEventListener) {
            const on = (
                events.addEventListener as (
                    name: string,
                    run: (event: { data: unknown }) => void
                ) => void
            ).bind(events);
            // Both carry the relay's time; device clocks may be far off.
            const timed = (event: { data: unknown }) => {
                if (!alive()) return;
                const time = relayTime(String(event.data));
                if (time) skew = time * 1000 - now();
            };
            on('open', (event) => {
                // The browser's own "open" has no data, the relay's has.
                if (event.data !== undefined) timed(event);
            });
            on('keepalive', timed);
        }
        events.onerror = () => {
            if (events !== source) return;
            // A dropped connection is retried by the browser itself.
            if (connected) life = now();
            connected = false;
            if (events.readyState !== 2 || retry || closed) return;
            if (options.lost) options.lost('refused');
            retry = setTimeout(
                start,
                RETRY_MS[Math.min(refusals++, RETRY_MS.length - 1)]
            );
        };
    }
    function look(silence: number) {
        if (closed || retry) return;
        const quiet = now() - life;
        if (quiet < (connected ? silence : RELAY_CONNECT_MS)) return;
        if (options.lost) options.lost(connected ? 'silent' : 'stalled');
        start();
    }

    start();
    const timer = setInterval(() => look(RELAY_SILENCE_MS), LOOK_EVERY_MS);
    return {
        close: () => {
            closed = true;
            clearInterval(timer);
            if (retry) clearTimeout(retry);
            drop();
        },
        wake: () => {
            if (closed) return;
            if (retry) start();
            // One missed keepalive is enough here: somebody is waiting.
            else look(50_000);
        },
    };
}

function relayTime(data: string): number {
    try {
        return Number(JSON.parse(data).time) || 0;
    } catch {
        return 0;
    }
}
