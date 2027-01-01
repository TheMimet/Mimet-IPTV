/**
 * Mimet: a request that can really be stopped, for engines older than
 * Chromium 66. Their fetch has no way to cancel: a request the app had given
 * up kept its connection, and a browser opens six per server at most. On the
 * owner's TV six unanswered requests therefore blocked every later one to
 * the provider, while other IPTV apps on the same TV worked.
 */

/** The part of AbortSignal used here; old engines get it from legacy-runtime. */
export interface StopSignal {
    aborted: boolean;
    reason?: unknown;
    addEventListener(type: 'abort', run: () => void): void;
    removeEventListener(type: 'abort', run: () => void): void;
}

interface Init {
    method?: string;
    headers?: unknown;
    body?: unknown;
    credentials?: string;
    cache?: string;
    redirect?: string;
}

let asked = 0;

/**
 * Two requests for one address wait for each other in the browser's cache,
 * and XMLHttpRequest cannot switch that off as fetch does. Panels ignore
 * the extra parameter; other addresses may be signed and stay as they are.
 */
export function uncached(url: string, cache?: string) {
    return cache === 'no-store' && /\/player_api\.php\?/.test(url)
        ? `${url}&_=${Date.now()}${asked++ % 1000}`
        : url;
}

/** Whether XMLHttpRequest can stand in: it always follows redirects. */
export const canStop = (input: unknown, init: Init) =>
    (typeof input === 'string' || input instanceof URL) &&
    init.redirect !== 'error' &&
    init.redirect !== 'manual' &&
    typeof XMLHttpRequest !== 'undefined';

function parseHeaders(text: string) {
    const headers = new Headers();
    (text || '').split(/\r?\n/).forEach((line) => {
        const at = line.indexOf(':');
        if (at < 1) return;
        try {
            headers.append(line.slice(0, at).trim(), line.slice(at + 1).trim());
        } catch {
            // A header this engine refuses is of no use to the app.
        }
    });
    return headers;
}

/** Like fetch: answers at the headers, and the signal also stops the body. */
export function stoppableFetch(
    input: string | URL,
    init: Init,
    signal: StopSignal
): Promise<Response> {
    return new Promise((resolve, reject) => {
        const request = new XMLHttpRequest();
        let answered = false;
        let bodyDone!: (body: ArrayBuffer) => void;
        let bodyFailed!: (error: unknown) => void;
        const body = new Promise<ArrayBuffer>((done, fail) => {
            bodyDone = done;
            bodyFailed = fail;
        });
        // A body nobody reads must not count as an unhandled failure.
        body.catch(() => undefined);
        const end = () => signal.removeEventListener('abort', stop);
        const fail = (error: unknown) => {
            end();
            reject(error);
            bodyFailed(error);
        };
        const stop = () => {
            fail(signal.reason);
            request.abort();
        };
        request.open(
            init.method || 'GET',
            uncached(String(input), init.cache),
            true
        );
        request.responseType = 'arraybuffer';
        request.withCredentials = init.credentials === 'include';
        new Headers((init.headers as HeadersInit) || {}).forEach(
            (value, name) => request.setRequestHeader(name, value)
        );
        request.onreadystatechange = () => {
            if (request.readyState !== 2 || !request.status || answered) return;
            answered = true;
            resolve(reply(request, body));
        };
        request.onload = () => {
            end();
            bodyDone(request.response as ArrayBuffer);
        };
        request.onerror = request.ontimeout = () =>
            fail(new TypeError('Failed to fetch'));
        signal.addEventListener('abort', stop);
        request.send((init.body as XMLHttpRequestBodyInit) || null);
    });
}

function reply(request: XMLHttpRequest, body: Promise<ArrayBuffer>): Response {
    const status = request.status;
    const whole = () => body.then((bytes) => new Response(bytes));
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText: request.statusText,
        url: request.responseURL,
        headers: parseHeaders(request.getAllResponseHeaders()),
        arrayBuffer: () => body,
        blob: () => whole().then((r) => r.blob()),
        json: () => whole().then((r) => r.json()),
        text: () => whole().then((r) => r.text()),
    } as unknown as Response;
}
