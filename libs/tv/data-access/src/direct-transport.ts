import {
    buildXtreamGatewayRequest,
    xtreamGatewayReply,
} from '@iptvnator/shared/interfaces/provider-gateway';
import { createUrlPlaylistImport } from '@iptvnator/shared/m3u-utils/url-playlist';
import { httpUrl, type Source } from '@iptvnator/tv/util';
import {
    providerClientTimeout,
    ProviderGateway,
    ProviderRequestError,
    ProviderRoute,
    ProviderUnavailableError,
    XTREAM_LIST_ACTIONS,
} from './gateway';
import { firstAnswer, RequestQueue } from './steady-requests';

export const STALKER_NEEDS_SERVER =
    'Stalker portals need Mimet-IPTV’s home server on this TV. Add its address in Sources or Settings.';

async function download(
    url: string,
    signal: AbortSignal,
    timeoutMs: number,
    /** Silent requests are asked again; a playlist may take its time. */
    askAgain = false
): Promise<string> {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const deadline = new AbortController();
    const cancel = () => deadline.abort();
    signal.addEventListener('abort', cancel);
    const timer = setTimeout(cancel, timeoutMs);
    try {
        const ask = (own: AbortSignal) =>
            fetch(url, {
                signal: own,
                credentials: 'omit',
                cache: 'no-store',
            });
        // A refusal is a failure of its own try: another may still answer.
        const good = async (own: AbortSignal) => {
            const response = await ask(own);
            if (!response.ok)
                throw new ProviderRequestError(response.status, true);
            return response;
        };
        const response = askAgain
            ? await firstAnswer(good, deadline.signal)
            : await good(deadline.signal);
        return await response.text();
    } catch (error) {
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        if (error instanceof ProviderRequestError) throw error;
        // Network, TLS, cross-origin refusal or the deadline.
        const late = deadline.signal.aborted;
        throw new ProviderRequestError(
            late ? 504 : 502,
            true,
            false,
            false,
            late ? 'ETIMEDOUT' : 'NETWORK'
        );
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
    }
}

const wholeList = (params: Record<string, string | number>) =>
    XTREAM_LIST_ACTIONS.includes(String(params['action'])) &&
    !params['category_id'];

function parseBody(text: string): unknown {
    try {
        return JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch {
        return text;
    }
}

/**
 * Requests sent by the TV app itself, for platforms whose web runtime reads
 * cross-origin provider responses. Browsers cannot send Stalker's MAG cookie
 * and User-Agent or a source's custom User-Agent, so Stalker needs a server.
 */
export class DirectProviderTransport implements ProviderGateway {
    private readonly queue = new RequestQueue();
    assertCarries(route: ProviderRoute) {
        // Only a home server can change this, and that reconnects anyway.
        if (route === 'stalker')
            throw new ProviderUnavailableError(STALKER_NEEDS_SERVER, false);
        // Title lines are made by the TV service; without it, categories are read.
        if (route === 'titles')
            throw new Error('Title lines need the TV service');
    }
    async request(
        source: Source,
        route: ProviderRoute,
        params: Record<string, string | number>,
        signal: AbortSignal,
        endpoint = source.endpoint ?? source.url
    ): Promise<unknown> {
        this.assertCarries(route);
        const target = httpUrl(endpoint);
        if (route === 'parse')
            return createUrlPlaylistImport(
                await download(
                    target,
                    signal,
                    providerClientTimeout(route, params)
                ),
                {
                    url: target,
                    guid: () => Math.random().toString(36).slice(2),
                    now: () => new Date(),
                }
            );
        const query: Record<string, string> = {};
        Object.keys(params).forEach((key) => {
            query[key] = String(params[key]);
        });
        const request = buildXtreamGatewayRequest(target, query);
        const url = new URL(request.url);
        const search = request.params ?? {};
        Object.keys(search).forEach((key) =>
            url.searchParams.set(key, search[key])
        );
        const text = await this.queue.run(signal, () =>
            download(
                url.href,
                signal,
                providerClientTimeout(route, params),
                // A whole list is made slowly and too big to ask for twice.
                !wholeList(params)
            )
        );
        return xtreamGatewayReply(query, parseBody(text)).payload;
    }
    clear() {
        /* Nothing is registered or cached. */
    }
}
