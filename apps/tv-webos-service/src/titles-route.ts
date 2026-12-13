import { createHash } from 'crypto';
import { readFile, stat, writeFile } from 'fs';
import { join } from 'path';
import {
    buildXtreamGatewayRequest,
    providerQueryValue,
    XTREAM_CLIENT_USER_AGENT,
    xtreamGatewayReply,
} from '@iptvnator/shared/interfaces/provider-gateway';
import { Cancellation } from './cancellation';
import { readProviderBody } from './json-relay';
import type { ProviderRoute, RouteContext } from './routes';
import { TitleLines } from './title-lines';

/**
 * Mimet: `/titles?action=get_vod_streams|get_series` answers a whole list as
 * title lines (see {@link TitleLines}), so the app can search all films from
 * one request without parsing or keeping the whole list itself.
 */
const ACTIONS = ['get_vod_streams', 'get_series'];
/** Lines stay this long here and in the TV's temporary folder. */
export const TITLES_FRESH_MS = 6 * 60 * 60 * 1000;
const MAX_HELD = 4;
const TOO_MANY = 'Too many titles for this service';

interface Held {
    readonly at: number;
    readonly text: Promise<string>;
}
const held = new Map<string, Held>();

/** For tests: forget every answer. */
export function forgetTitles() {
    held.clear();
}

const fileOf = (key: string, folder: string) =>
    join(
        folder,
        `mimet-titles-${createHash('sha1').update(key).digest('hex')}.txt`
    );

function readKept(file: string, now: number): Promise<string | undefined> {
    return new Promise((done) =>
        stat(file, (error, info) => {
            if (error || now - info.mtime.getTime() > TITLES_FRESH_MS)
                return done(undefined);
            readFile(file, 'utf8', (failed, text) =>
                done(failed || !text ? undefined : text)
            );
        })
    );
}

async function download(context: RouteContext, series: boolean) {
    const request = buildXtreamGatewayRequest(context.target, {
        ...context.query,
    });
    const url = new URL(request.url);
    Object.keys(request.params ?? {}).forEach((key) =>
        url.searchParams.append(key, String(request.params?.[key]))
    );
    // Finished even when the app stops waiting: the next search reuses it.
    const cancel = new Cancellation();
    const response = await context.open(url.href, {
        headers: request.headers ?? { 'User-Agent': XTREAM_CLIENT_USER_AGENT },
        timeoutMs: request.timeoutMs,
        maxBytes: context.maxBytes,
        cancel,
    });
    const body = await readProviderBody(response.body, 1024 * 1024);
    if (!body.json) throw new Error('The source sent no list');
    const lines = new TitleLines(series);
    await new Promise<void>((done, fail) => {
        body.stream.on('data', (chunk: Buffer) => {
            lines.push(chunk);
            if (!lines.tooMany) return;
            cancel.cancel();
            fail(new Error(TOO_MANY));
        });
        body.stream.on('end', () => done());
        body.stream.on('error', fail);
    });
    const text = lines.text();
    if (!text) throw new Error('The source sent no titles');
    return text;
}

export function titlesRoute(folder = '/tmp'): ProviderRoute {
    return async (context) => {
        const action = providerQueryValue(context.query, 'action') ?? '';
        if (ACTIONS.indexOf(action) < 0)
            return {
                status: 400,
                body: { message: 'Unknown list', status: 400 },
            };
        const key = `${context.target}\n${action}`;
        const now = Date.now();
        let entry = held.get(key);
        if (!entry || now - entry.at > TITLES_FRESH_MS) {
            const file = fileOf(key, folder);
            const text = readKept(file, now).then(
                (kept) =>
                    kept ??
                    download(context, action === 'get_series').then((fresh) => {
                        // Best effort: a full TV only costs the next start a download.
                        writeFile(file, fresh, () => undefined);
                        return fresh;
                    })
            );
            entry = { at: now, text };
            held.set(key, entry);
            text.catch(() => held.delete(key));
            if (held.size > MAX_HELD)
                held.delete(held.keys().next().value as string);
        }
        try {
            return {
                status: 200,
                body: xtreamGatewayReply(context.query, await entry.text),
            };
        } catch (error) {
            // The app then gathers the titles a category at a time.
            const status =
                error instanceof Error && error.message === TOO_MANY
                    ? 413
                    : 502;
            return { status, body: { message: 'No title lines', status } };
        }
    };
}
