/**
 * Mimet: one stream at a time. The IPTV account allows a single connection
 * and gets blocked when two devices stream at once, so the TV, the PC and
 * the phone ask each other before they open a stream.
 *
 * The devices share one relay topic derived from the account, sealed like
 * the phone remote (remote-link). A device says `on` when it starts and
 * `off` when it stops. Whoever wants to start reads that log; an open `on`
 * is checked with `ask`, because a TV switched off by its remote never says
 * `off`. The panel's own connection count covers devices that say nothing.
 *
 * Messages are few on purpose (the free relay counts them): zapping between
 * channels or episodes sends nothing.
 *
 * Plain ES2015 without DOM types: runs on the LG TV (Chromium 53), in the
 * Angular app, and is compiled by web-backend.
 */
import { openRemote, relayEvent, sealRemote } from './remote-link';
import type { RemoteLinkTopics } from './remote-link';
import { holderOf, parseNote } from './stream-guard-notes';
import type {
    StreamGuardDevice,
    StreamGuardHolder,
    StreamGuardNote,
    StreamGuardUse,
} from './stream-guard-notes';

export type StreamGuardAnswer =
    | { state: 'free' }
    /** Another device answered that it is streaming. */
    | { state: 'busy'; by: StreamGuardHolder }
    /** The account is in use, but nobody answers for it. */
    | { state: 'silent'; by?: StreamGuardHolder };

export interface StreamGuardUsage {
    active: number;
    max: number;
}

interface GuardResponse {
    ok: boolean;
    text(): Promise<string>;
}

export interface StreamGuardOptions {
    topics: RemoteLinkTopics;
    device: StreamGuardDevice;
    relay: string;
    store?: {
        getItem(k: string): string | null;
        setItem(k: string, v: string): void;
    };
    fetch: (
        url: string,
        init?: { method: string; body: string }
    ) => Promise<GuardResponse>;
    /** Opens a live stream of relay lines; answers how to close it. */
    listen: (url: string, line: (data: string) => void) => () => void;
    /** The panel's connection count; null when it does not say. */
    usage?: () => Promise<StreamGuardUsage | null>;
    now?: () => number;
    wait?: (ms: number) => Promise<void>;
}

interface Logged {
    id: string;
    /** Relay clock, ms. */
    at: number;
    note: StreamGuardNote;
}

/** The relay must answer within this, or the panel's count decides alone. */
const LOG_WAIT_MS = 2500;
/** How long a start may wait for the panel once the log is known. */
const USAGE_WAIT_MS = 1500;
/** Looks for an answer after `ask`. */
const ASK_STEPS_MS = [500, 500, 600, 900];
/** Looks for `off` after `stop`. */
const STOP_STEPS_MS = [600, 600, 700, 800, 1000, 1300, 2000];
/** The next episode or channel follows within this; no `off` in between. */
export const STREAM_GUARD_SETTLE_MS = 5000;
/** The panel still counts a stream this long after it closed. */
const GHOST_MS = 90_000;
/** The player needs a moment to close its connection before `off` goes out. */
const CLOSE_MS = 700;
const DEVICE_KEY = 'mimet:guard-device';
const HELD_KEY = 'mimet:guard-held';
const MAX_KEY = 'mimet:guard-max';
export class StreamGuard {
    readonly id: string;
    private readonly now: () => number;
    private readonly wait: (ms: number) => Promise<void>;
    private use?: StreamGuardUse;
    private yielded?: (by: StreamGuardHolder | undefined) => void;
    private closeListener?: () => void;
    private settling?: ReturnType<typeof setTimeout>;
    private retry?: ReturnType<typeof setTimeout>;
    private pulse?: ReturnType<typeof setInterval>;
    /** Every hold has its own number, so late answers of an old one are dropped. */
    private turn = 0;
    private readonly seen: string[] = [];

    constructor(private readonly options: StreamGuardOptions) {
        this.now = options.now || (() => Date.now());
        this.wait =
            options.wait ||
            ((ms) => new Promise((done) => setTimeout(done, ms)));
        let id = this.read(DEVICE_KEY);
        if (!id || !/^[a-z0-9]{4,20}$/.test(id)) {
            id = Math.random().toString(36).slice(2, 12) + 'x000';
            this.write(DEVICE_KEY, id);
        }
        this.id = id;
    }

    /** This device streams (or did a moment ago). */
    get holding(): boolean {
        return !!this.use;
    }

    /** The account is known to allow one connection. */
    get single(): boolean {
        return Number(this.read(MAX_KEY)) === 1;
    }

    /** Kept per account, except the device's own id. */
    private key(name: string): string {
        return name === DEVICE_KEY
            ? name
            : `${name}:${this.options.topics.commands.slice(-8)}`;
    }

    private read(name: string): string {
        try {
            return (
                (this.options.store &&
                    this.options.store.getItem(this.key(name))) ||
                ''
            );
        } catch {
            return '';
        }
    }

    private write(name: string, value: string) {
        try {
            if (this.options.store)
                this.options.store.setItem(this.key(name), value);
        } catch {
            // Without storage the device only gets a new id next time.
        }
    }

    private limit<T>(work: Promise<T>, ms: number): Promise<T | null> {
        return Promise.race([
            work.catch(() => null),
            this.wait(ms).then(() => null),
        ]);
    }

    private async log(since: string): Promise<Logged[] | null> {
        const response = await this.options.fetch(
            `${this.options.relay}/${this.options.topics.commands}/json?poll=1&since=${since}`
        );
        if (!response.ok) return null;
        const out: Logged[] = [];
        for (const line of (await response.text()).split('\n')) {
            const event = line.trim() ? relayEvent(line) : null;
            const opened = event && openRemote(this.options.topics, event.body);
            const note = opened && parseNote(opened.p);
            if (event && note)
                out.push({ id: event.id, at: event.time * 1000, note });
        }
        return out;
    }

    /** The relay's id of the message; null when it was refused. */
    private async post(note: StreamGuardNote): Promise<string | null> {
        try {
            const response = await this.options.fetch(
                `${this.options.relay}/${this.options.topics.commands}`,
                { method: 'POST', body: sealRemote(this.options.topics, note) }
            );
            if (!response.ok) return null;
            return String(JSON.parse(await response.text()).id || '') || null;
        } catch {
            return null;
        }
    }

    /** Whether a stream may start here. Never throws. */
    async check(): Promise<StreamGuardAnswer> {
        if (this.use) return { state: 'free' };
        let used: StreamGuardUsage | null = null;
        const usage = (
            this.options.usage
                ? this.options.usage().catch(() => null)
                : Promise.resolve(null)
        ).then((value) => {
            used = value;
            if (value && value.max > 0) this.write(MAX_KEY, String(value.max));
        });
        // An account known to allow more has nothing to guard; the count
        // read above notices when that changes.
        if (Number(this.read(MAX_KEY)) > 1) return { state: 'free' };
        const log = await this.limit(this.log('12h'), LOG_WAIT_MS);
        const open: Record<string, StreamGuardHolder> = {};
        let closedAt = Number(this.read(HELD_KEY)) || 0;
        for (const { note, at } of log || []) {
            const holder = holderOf(note);
            if (note.d === this.id) continue;
            if (holder) open[note.d] = holder;
            else if (note.t === 'off') {
                delete open[note.d];
                closedAt = Math.max(closedAt, at);
            }
        }
        const holders = Object.keys(open).map((id) => open[id]);
        if (holders.length) {
            const by = await this.ask(holders);
            if (by) return { state: 'busy', by };
            if (by === null) return { state: 'free' };
        }
        await this.limit(usage, USAGE_WAIT_MS);
        const count = used as StreamGuardUsage | null;
        if (count && count.max > 1) return { state: 'free' };
        // A stream that just closed is still counted for a while.
        const ghost = !holders.length && this.now() - closedAt < GHOST_MS;
        const inUse = count
            ? count.max > 0 && count.active >= count.max
            : holders.length > 0;
        return inUse && !ghost
            ? { state: 'silent', by: holders[holders.length - 1] }
            : { state: 'free' };
    }

    /**
     * For background work that waits: whether nothing streams. Goes by the
     * panel's count, so repeated looks cost no relay message.
     */
    async idle(): Promise<boolean> {
        if (Number(this.read(MAX_KEY)) > 1) return true;
        const count = this.options.usage
            ? await this.options.usage().catch(() => null)
            : null;
        return count
            ? count.active === 0
            : (await this.check()).state === 'free';
    }

    /**
     * Asks the devices that seem to stream. Answers who does; null when all
     * said they stopped; undefined when somebody stayed silent.
     */
    private async ask(
        holders: StreamGuardHolder[]
    ): Promise<StreamGuardHolder | null | undefined> {
        const id = await this.limit(
            this.post({ t: 'ask', d: this.id }),
            LOG_WAIT_MS
        );
        if (!id) return undefined;
        const waiting = holders.map((h) => h.id);
        for (const step of ASK_STEPS_MS) {
            await this.wait(step);
            const log = await this.limit(this.log(id), LOG_WAIT_MS);
            for (const { note } of log || []) {
                const at = waiting.indexOf(note.d);
                if (at < 0) continue;
                const holder = holderOf(note);
                if (holder) return holder;
                if (note.t === 'off') waiting.splice(at, 1);
            }
            if (!waiting.length) return null;
        }
        return undefined;
    }

    /** Has the other device stop; false when it did not confirm. */
    async take(from: StreamGuardHolder): Promise<boolean> {
        const id = await this.post({
            t: 'stop',
            d: this.id,
            to: from.id,
            v: this.options.device,
        });
        if (!id) return false;
        for (const step of STOP_STEPS_MS) {
            await this.wait(step);
            const log = await this.limit(this.log(id), LOG_WAIT_MS);
            if (
                log &&
                log.some((l) => l.note.t === 'off' && l.note.d === from.id)
            )
                return true;
        }
        return false;
    }

    /**
     * This device streams from now on. `yielded` runs when another device
     * took over: it must close the stream here at once.
     */
    hold(
        use: StreamGuardUse,
        yielded: (by: StreamGuardHolder | undefined) => void
    ) {
        if (this.settling) clearTimeout(this.settling);
        this.settling = undefined;
        this.yielded = yielded;
        const holding = !!this.use;
        this.use = use;
        this.write(HELD_KEY, String(this.now()));
        // Kept fresh, so a crashed app knows why the panel still counts it.
        if (!this.pulse)
            this.pulse = setInterval(
                () => this.write(HELD_KEY, String(this.now())),
                60_000
            );
        if (holding || Number(this.read(MAX_KEY)) > 1) return;
        void this.announce(++this.turn);
    }

    private async announce(turn: number) {
        const use = this.use;
        if (!use || turn !== this.turn) return;
        const id = await this.post(this.present('on', use));
        if (turn !== this.turn || !this.use) return;
        if (!id) {
            this.retry = setTimeout(() => void this.announce(turn), 30_000);
            return;
        }
        this.closeListener = this.options.listen(
            `${this.options.relay}/${this.options.topics.commands}/sse?since=${id}`,
            (line) => turn === this.turn && this.heard(line)
        );
    }

    private present(t: 'on' | 'here', use: StreamGuardUse): StreamGuardNote {
        return {
            t,
            d: this.id,
            v: use.device,
            k: use.kind,
            x: use.title.slice(0, 200),
        };
    }

    private heard(line: string) {
        const event = relayEvent(line);
        const opened = event && openRemote(this.options.topics, event.body);
        const note = opened && parseNote(opened.p);
        if (!event || !note || note.d === this.id || !this.use) return;
        // A dropped connection reads the log again from the start.
        if (this.seen.indexOf(event.id) >= 0) return;
        this.seen.push(event.id);
        if (this.seen.length > 60) this.seen.shift();
        if (note.t === 'ask') {
            if (this.settling) this.finish();
            else void this.post(this.present('here', this.use));
            return;
        }
        // Another device started without us, or asks us to stop.
        const taken =
            note.t === 'stop'
                ? note.to === this.id
                : note.t === 'on' && note.k !== 'download';
        if (!taken) return;
        const by: StreamGuardHolder = holderOf(note) || {
            id: note.d,
            device: note.t === 'stop' ? note.v : 'pc',
            kind: 'movie',
            title: '',
        };
        const yielded = this.yielded;
        const settling = !!this.settling;
        this.drop();
        if (yielded && !settling) yielded(by);
        void this.wait(CLOSE_MS).then(() => {
            if (!this.use) void this.post({ t: 'off', d: this.id });
        });
    }

    /** The stream closed; `off` goes out unless another one follows. */
    release() {
        if (!this.use || this.settling) return;
        this.write(HELD_KEY, String(this.now()));
        this.settling = setTimeout(() => this.finish(), STREAM_GUARD_SETTLE_MS);
    }

    private finish() {
        if (!this.use) return;
        this.drop();
        void this.post({ t: 'off', d: this.id });
    }

    private drop() {
        this.turn++;
        this.write(HELD_KEY, String(this.now()));
        this.use = undefined;
        this.yielded = undefined;
        if (this.settling) clearTimeout(this.settling);
        if (this.retry) clearTimeout(this.retry);
        if (this.pulse) clearInterval(this.pulse);
        this.settling = this.retry = undefined;
        this.pulse = undefined;
        if (this.closeListener) this.closeListener();
        this.closeListener = undefined;
    }

    /** The app closes: the sealed `off` and where to send it, or null. */
    leave(): { url: string; body: string } | null {
        if (!this.use) return null;
        this.drop();
        return {
            url: `${this.options.relay}/${this.options.topics.commands}`,
            body: sealRemote(this.options.topics, { t: 'off', d: this.id }),
        };
    }
}

/** The connection count in the panel's account answer. */
export function streamGuardUsage(answer: unknown): StreamGuardUsage | null {
    const user = (
        (answer as { user_info?: Record<string, unknown> } | null) || {}
    ).user_info;
    const active = parseInt(String(user && user['active_cons']), 10);
    const max = parseInt(String(user && user['max_connections']), 10);
    return isFinite(active) ? { active, max: max > 0 ? max : 1 } : null;
}

/**
 * The browser's EventSource as a guard listener. It reconnects by itself; a
 * relay that refused it for good is tried again after a minute.
 */
export function guardListener(
    open: (url: string) => {
        // The browser's own handler types are not known without DOM types.
        onmessage: unknown;
        onerror: unknown;
        readyState: number;
        close(): void;
    }
): StreamGuardOptions['listen'] {
    return (url, line) => {
        let closed = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let source: ReturnType<typeof open> | undefined;
        const start = () => {
            timer = undefined;
            if (closed) return;
            const events = (source = open(url));
            events.onmessage = (event: { data: unknown }) =>
                line(String(event.data));
            events.onerror = () => {
                if (events.readyState === 2 && !timer && !closed)
                    timer = setTimeout(start, 60_000);
            };
        };
        start();
        return () => {
            closed = true;
            if (timer) clearTimeout(timer);
            if (source) source.close();
        };
    };
}
