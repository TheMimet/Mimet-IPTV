/**
 * Mimet watch sync: GET ?a=<account> reads, POST {a, items} merges and
 * reads. One private blob per account (watch/<account>.json). Rules in
 * _watch-core.js; the client is libs/shared/interfaces/src/lib/watch-sync.ts.
 */
import { BlobPreconditionFailedError, get, put } from '@vercel/blob';
import {
    incomingItems,
    mergeItems,
    readDoc,
    reply,
    takeWrite,
    validAccount,
} from './_watch-core.js';

const HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json',
};

function answer(status, body) {
    return new Response(JSON.stringify(body), { status, headers: HEADERS });
}

async function load(pathname, fresh) {
    const result = await get(pathname, { access: 'private', useCache: !fresh });
    if (!result || result.statusCode !== 200) return { doc: readDoc(null) };
    const text = await new Response(result.stream).text();
    let value = null;
    try {
        value = JSON.parse(text);
    } catch {
        value = null;
    }
    return { doc: readDoc(value), etag: result.blob.etag };
}

async function save(pathname, doc, etag) {
    await put(pathname, JSON.stringify(doc), {
        access: 'private',
        contentType: 'application/json',
        cacheControlMaxAge: 60,
        addRandomSuffix: false,
        allowOverwrite: true,
        ...(etag ? { ifMatch: etag } : {}),
    });
}

async function handle(request) {
    if (request.method === 'OPTIONS')
        return new Response(null, { status: 204, headers: HEADERS });
    const url = new URL(request.url);
    if (request.method === 'GET') {
        const account = url.searchParams.get('a');
        if (!validAccount(account)) return answer(400, { error: 'account' });
        // Fresh: a device that just stopped must be seen at once.
        note(request, account, 0);
        const { doc } = await load(`watch/${account}.json`, true);
        return answer(200, reply(doc, Date.now()));
    }
    if (request.method !== 'POST') return answer(405, { error: 'method' });
    let body;
    try {
        body = JSON.parse(await request.text());
    } catch {
        return answer(400, { error: 'body' });
    }
    if (!body || !validAccount(body.a))
        return answer(400, { error: 'account' });
    note(request, body.a, (body.items || []).length);
    const pathname = `watch/${body.a}.json`;
    for (let attempt = 0; attempt < 3; attempt++) {
        const now = Date.now();
        const { doc, etag } = await load(pathname, true);
        if (!mergeItems(doc, incomingItems(body.items, now)))
            return answer(200, reply(doc, now));
        if (!takeWrite(doc, now))
            return answer(200, reply(doc, now, { limited: true }));
        try {
            // Mimet: the last try writes without the etag check. Some blobs
            // refused every conditional write (409 "busy" on each push from
            // the owner's TV, 2026-12-19); the merge above is on the newest
            // read, so at worst a write made in the same second is lost.
            await save(pathname, doc, attempt < 2 ? etag : undefined);
            return answer(200, reply(doc, Date.now()));
        } catch (error) {
            // Another device wrote in between: merge again on top of it.
            if (error instanceof BlobPreconditionFailedError) continue;
            throw error;
        }
    }
    return answer(409, { error: 'busy' });
}

/**
 * Which kind of device asked for which account, for finding devices that do
 * not meet: only the start of the derived id, never an address or a name.
 */
function note(request, account, items) {
    const agent = request.headers.get('user-agent') || '';
    const app = /(?:Electron|IPTVnator)\/[\d.]+/g;
    const device = /Web0S/i.test(agent)
        ? 'tv'
        : /Android/i.test(agent)
          ? 'phone'
          : /Electron/i.test(agent)
            ? 'pc'
            : 'other';
    console.log(
        `sync ${request.method} ${device} ${(agent.match(app) || []).join(' ')} account=${String(account).slice(0, 6)} items=${items}`
    );
}

async function safely(request) {
    try {
        return await handle(request);
    } catch (error) {
        console.error('watch sync failed', error && error.message);
        return answer(503, { error: 'unavailable' });
    }
}

export const GET = safely;
export const POST = safely;
export const OPTIONS = safely;
