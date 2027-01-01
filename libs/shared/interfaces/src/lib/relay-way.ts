/**
 * Mimet: how a device reaches the relay (ntfy). The relay may refuse every
 * message from a home network while it still lets that network listen: on
 * 2027-01-01 it answered each one from the owner's TV and phone with 403.
 * What it does not take then goes through Mimet's own service (`/api/relay`,
 * see remoteDetour), with the same sealed body.
 *
 * Plain ES2015 without DOM types, as relay-listener.
 */
export interface RelayReply {
    ok: boolean;
    status?: number;
    text(): Promise<string>;
}
export type RelayFetch = (
    url: string,
    init?: { method: string; body: string }
) => Promise<RelayReply>;

/** An address that does not answer a message by then is passed over... */
const ANSWER_MS = 6_000;
/** ...and after a refusal the detour is taken at once for this long. */
const REST_MS = 5 * 60_000;

export interface RelayWay {
    /** As `fetch`, for `<relay>/<topic>` and `<relay>/<topic>/json?...`. */
    fetch: RelayFetch;
    /** Where a last message goes that nobody can wait for (sendBeacon). */
    beacon(url: string): string;
}

export function relayWay(
    relay: string,
    detour: string | null,
    ask: RelayFetch,
    now: () => number = () => Date.now()
): RelayWay {
    // Listening may work where sending does not, so each rests on its own.
    const rests = { read: 0, send: 0 };
    const why = { read: '0', send: '0' };

    function around(url: string, kind: 'read' | 'send'): string {
        const [path, query] = url.slice(relay.length + 1).split('?');
        const since = /(?:^|&)since=([^&]*)/.exec(query || '');
        return `${detour}?t=${path.split('/')[0]}${since ? `&since=${since[1]}` : ''}&why=direct-${why[kind]}`;
    }
    function direct(
        url: string,
        init?: { method: string; body: string }
    ): Promise<RelayReply> {
        if (!detour) return ask(url, init);
        return new Promise((done, fail) => {
            const timer = setTimeout(
                () => fail(new Error('No answer')),
                ANSWER_MS
            );
            ask(url, init).then(
                (reply) => {
                    clearTimeout(timer);
                    done(reply);
                },
                (error) => {
                    clearTimeout(timer);
                    fail(error);
                }
            );
        });
    }
    return {
        fetch: (url, init) => {
            const kind = init && init.method === 'POST' ? 'send' : 'read';
            if (!detour || url.indexOf(`${relay}/`) !== 0)
                return direct(url, init);
            const detoured = () => ask(around(url, kind), init);
            if (now() < rests[kind]) return detoured();
            const refused = (status: number) => {
                rests[kind] = now() + REST_MS;
                why[kind] = String(status);
                return detoured();
            };
            return direct(url, init).then(
                (reply) => (reply.ok ? reply : refused(reply.status || 0)),
                () => refused(0)
            );
        },
        beacon: (url) =>
            detour && now() < rests.send ? around(url, 'send') : url,
    };
}
